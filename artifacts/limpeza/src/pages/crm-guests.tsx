import { useState, useEffect, useRef, useMemo, Suspense, lazy } from "react"
import { useLocation } from "wouter"
import { useGetMe } from "@workspace/api-client-react"
import { compressImage } from "@/lib/image-compression"
import { FrozenSlot } from "@/lib/render-freeze"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { 
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription 
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { 
  Users, Search, Plus, Phone, Mail, User, MessageCircle, 
  Calendar, BedDouble, DollarSign, History, Star, Edit2, ShieldCheck, Tag, 
  FileText, Building2, Building, ExternalLink, Download, Send, MapPin, 
  CheckCircle2, UserCheck, Eye, Sparkles, RefreshCw, Trash2, Heart, Award, 
  Car, Coffee, Filter, ZoomIn, Camera, PenTool, Maximize2, AlertTriangle,
  BarChart3, TrendingUp, Target, Lock, Globe, CopyPlus, Link2, Receipt
} from "lucide-react"

import { AccessDenied } from "@/components/access-denied"
import { PdfViewerDialog } from "@/components/pdf-preview"
import { DuplicateReservationModal } from "@/components/duplicate-reservation-modal"
import {
  AdminFinancialHubLinkActions,
  type FinancialHubQuickRecipient,
} from "@/components/admin-financial-hub-link-actions"
import type { DuplicateHandoffDraft } from "@/lib/duplicate-reservation"
import { useToast } from "@/hooks/use-toast"
import { useBackLayer, useBackTabState } from "@/lib/back-navigation"
import { sendDirectZapiWithFallback, bindZapiClickOrHoldWaWeb, buildDirectWaWebUrl } from "@/hooks/use-quick-messages"
import { formatSmartPhone } from "@/lib/phone-mask"
import { parseEmailList, validateEmailList, formatEmailList } from "@/lib/email-utils"
import {
  formatEntityTariffBadge,
  normalizeFixedDurationTiers,
  resolveEntityFixedRateMode,
  resolveEntityFixedTariff,
  type FixedRateMode,
} from "@/lib/simplified-reservation-pricing"
import {
  buildIndexedCrmGuests,
  searchIndexedCrmList,
  normalizeCrmSearchText,
} from "@/lib/crm-guest-search"

function parsePhoneListUI(raw: string): string[] {
  const parts = String(raw || "")
    .split(/[;,\n/]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of parts) {
    const digits = p.replace(/\D/g, "")
    const key = digits.length >= 8 ? digits.slice(-8) : digits || p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out
}

const PmsCalendarLazy = lazy(() => import("@/pages/pms-calendar"))

export default function CrmGuests() {
  const [, setLocation] = useLocation()
  const { data: user, isLoading: loadingUser } = useGetMe()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState<"guests" | "companies" | "agencies" | "analytics">(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      const t = sp.get("tab")
      if (t === "agencies" || t === "companies" || t === "analytics") return t
    }
    return "guests"
  })
  const [guests, setGuests] = useState<any[]>([])
  const [companies, setCompanies] = useState<any[]>([])
  const [agencies, setAgencies] = useState<any[]>([])
  const [analyticsData, setAnalyticsData] = useState<any | null>(null)
  const [loadingAnalytics, setLoadingAnalytics] = useState(false)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [selectedTagFilter, setSelectedTagFilter] = useState<string>("all")

  // Lightbox de Mídias (Selfie, Documento, Assinatura) — <Dialog> já registra useBackLayer automaticamente
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; title: string; subtitle?: string } | null>(null)
  useBackTabState(activeTab, setActiveTab, { id: "crm-main-tabs" })
  const [customerMatchModalOpen, setCustomerMatchModalOpen] = useState(false)
  const [cmPlatform, setCmPlatform] = useState<"meta" | "google">("meta")
  const [cmSegment, setCmSegment] = useState<"ota_only" | "all" | "corporate" | "weekend_leisure" | "vip_ltv">("ota_only")
  const [cmHashed, setCmHashed] = useState<boolean>(false)
  useBackLayer(customerMatchModalOpen, () => setCustomerMatchModalOpen(false), "crm-customer-match")
  // Visualizador de PDF (PDF.js) — funciona também no celular
  const [pdfViewer, setPdfViewer] = useState<{ url: string; title: string } | null>(null)

  // Modal Detail 360º
  const [detailModalOpen, setDetailModalOpen] = useState(false)
  const [activeGuest, setActiveGuest] = useState<any | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [duplicateTarget, setDuplicateTarget] = useState<any | null>(null)
  const [duplicateFullDraft, setDuplicateFullDraft] = useState<DuplicateHandoffDraft | null>(null)

  // Modal Create / Edit Guest
  const [guestModalOpen, setGuestModalOpen] = useState(false)
  const [editingGuest, setEditingGuest] = useState<any | null>(null)
  const [formName, setFormName] = useState("")
  const [formPhone, setFormPhone] = useState("")
  const [formEmail, setFormEmail] = useState("")
  const [formDocument, setFormDocument] = useState("")
  const [formCity, setFormCity] = useState("")
  const [formState, setFormState] = useState("")
  const [formCep, setFormCep] = useState("")
  const [formAddress, setFormAddress] = useState("")
  const [formNumber, setFormNumber] = useState("")
  const [formComplement, setFormComplement] = useState("")
  const [formNeighborhood, setFormNeighborhood] = useState("")
  const [formIbgeCode, setFormIbgeCode] = useState("")
  const [loadingGuestCep, setLoadingGuestCep] = useState(false)
  const [formCompanyId, setFormCompanyId] = useState("")
  const [formNotes, setFormNotes] = useState("")
  const [formPreferences, setFormPreferences] = useState({
    bedType: "casal",
    floorPreference: "alto",
    hasPet: false,
    vehiclePlate: "",
    breakfastNotes: ""
  })
  const [formIsMonthlyGuest, setFormIsMonthlyGuest] = useState(false)
  const [formAutoInvoice, setFormAutoInvoice] = useState(false)
  const [savingGuest, setSavingGuest] = useState(false)

  // Documento Oficial do Hóspede (Imagem ou PDF)
  const [formDocPhotoUrl, setFormDocPhotoUrl] = useState("")
  const [formDocFileName, setFormDocFileName] = useState("")
  const [uploadingGuestDoc, setUploadingGuestDoc] = useState(false)
  const guestDocInputRef = useRef<HTMLInputElement>(null)
  const detailDocInputRef = useRef<HTMLInputElement>(null)

  const handleGuestDocSelect = async (e: React.ChangeEvent<HTMLInputElement>, isForDetail = false) => {
    const file = e.target.files?.[0]
    if (!file) return

    setUploadingGuestDoc(true)
    try {
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
      let base64String = ""
      if (isPdf) {
        base64String = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result as string)
          reader.onerror = reject
          reader.readAsDataURL(file)
        })
      } else {
        const compressed = await compressImage(file, {
          maxWidth: 1400,
          maxHeight: 1400,
          quality: 0.82,
          preferredFormat: "image/webp"
        })
        base64String = compressed.base64
      }

      if (isForDetail && activeGuest) {
        const res = await fetch(`/api/pms/guests/${activeGuest.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docPhotoBase64: base64String }),
          credentials: "include"
        })
        if (res.ok) {
          const updated = await res.json()
          setActiveGuest((prev: any) => ({ ...prev, docPhotoUrl: updated.docPhotoUrl || base64String }))
          fetchGuests()
          alert("Documento oficial anexado com sucesso ao cadastro do hóspede!")
        }
      } else {
        setFormDocPhotoUrl(base64String)
        setFormDocFileName(file.name)
      }
    } catch (err: any) {
      alert("Erro ao processar documento: " + err.message)
    } finally {
      setUploadingGuestDoc(false)
    }
  }

  // Modal de Exclusão Definitiva de Hóspede e Todos os Dados
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [guestToDelete, setGuestToDelete] = useState<any | null>(null)
  const [isDeletingGuest, setIsDeletingGuest] = useState(false)

  const promptDeleteGuest = (guest: any) => {
    setGuestToDelete(guest)
    setDeleteDialogOpen(true)
  }

  const handleConfirmDeleteGuest = async () => {
    if (!guestToDelete) return
    setIsDeletingGuest(true)
    try {
      const res = await fetch(`/api/pms/guests/${guestToDelete.id}`, {
        method: "DELETE",
        credentials: "include"
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || "Falha ao excluir cliente")
      }

      setGuests(prev => prev.filter(g => g.id !== guestToDelete.id))

      if (activeGuest?.id === guestToDelete.id) {
        setDetailModalOpen(false)
        setActiveGuest(null)
      }

      setDeleteDialogOpen(false)
      const name = guestToDelete.fullName || guestToDelete.name || "Cliente"
      setGuestToDelete(null)
      alert(`Cliente "${name}" e todos os seus dados vinculados foram excluídos com sucesso do sistema.`)
    } catch (err: any) {
      alert("Erro ao excluir cliente: " + err.message)
    } finally {
      setIsDeletingGuest(false)
    }
  }

  // Modal de Exclusão de Cadastro de Empresa (PJ)
  const [deleteCompanyDialogOpen, setDeleteCompanyDialogOpen] = useState(false)
  const [companyToDelete, setCompanyToDelete] = useState<any | null>(null)
  const [isDeletingCompany, setIsDeletingCompany] = useState(false)

  const promptDeleteCompany = (company: any) => {
    setCompanyToDelete(company)
    setDeleteCompanyDialogOpen(true)
  }

  const handleConfirmDeleteCompany = async () => {
    if (!companyToDelete?.id) return
    setIsDeletingCompany(true)
    try {
      const res = await fetch(`/api/companies/${companyToDelete.id}`, {
        method: "DELETE",
        credentials: "include"
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Falha ao excluir empresa")
      }

      const deletedId = companyToDelete.id
      const companyLabel = companyToDelete.tradeName || companyToDelete.corporateName || "Empresa"
      setCompanies(prev => prev.filter(c => Number(c.id) !== Number(deletedId)))

      if (activeCompanyDetail && Number(activeCompanyDetail.id) === Number(deletedId)) {
        setCompanyDetailModalOpen(false)
        setActiveCompanyDetail(null)
      }
      if (editingCompany && Number(editingCompany.id) === Number(deletedId)) {
        setCompanyModalOpen(false)
        setEditingCompany(null)
      }

      setDeleteCompanyDialogOpen(false)
      setCompanyToDelete(null)

      fetchCompanies()
      fetchGuests()

      const detailsParts: string[] = []
      if (Number(data.unlinkedGuests || 0) > 0) {
        detailsParts.push(`${data.unlinkedGuests} hóspede(s) desvinculado(s)`)
      }
      if (Number(data.unlinkedReservations || 0) > 0) {
        detailsParts.push(`${data.unlinkedReservations} reserva(s) mantida(s) no histórico`)
      }
      toast({
        title: `Empresa "${companyLabel}" excluída do CRM`,
        description: detailsParts.length > 0
          ? `${detailsParts.join(" • ")}. Boletos e notas fiscais emitidos foram preservados.`
          : "Cadastro removido com sucesso. Histórico de reservas, boletos e notas fiscais preservado."
      })
    } catch (err: any) {
      toast({
        title: "Erro ao excluir empresa",
        description: err?.message || "Não foi possível excluir o cadastro da empresa.",
        variant: "destructive"
      })
    } finally {
      setIsDeletingCompany(false)
    }
  }

  // Modal Create / Edit Company
  const [companyModalOpen, setCompanyModalOpen] = useState(false)
  const [editingCompany, setEditingCompany] = useState<any | null>(null)
  const [compCnpj, setCompCnpj] = useState("")
  const [compCorporateName, setCompCorporateName] = useState("")
  const [compTradeName, setCompTradeName] = useState("")
  const [compCep, setCompCep] = useState("")
  const [compAddress, setCompAddress] = useState("")
  const [compNumber, setCompNumber] = useState("")
  const [compComplement, setCompComplement] = useState("")
  const [compNeighborhood, setCompNeighborhood] = useState("")
  const [compCity, setCompCity] = useState("Campos dos Goytacazes")
  const [compState, setCompState] = useState("RJ")
  const [compIbgeCode, setCompIbgeCode] = useState("3301009")
  const [compStateReg, setCompStateReg] = useState("")
  const [compMunReg, setCompMunReg] = useState("")
  const [compFinancialEmail, setCompFinancialEmail] = useState("")
  const [compPhone, setCompPhone] = useState("")
  const [compContactPerson, setCompContactPerson] = useState("")
  const [compRequesters, setCompRequesters] = useState<Array<{ id?: string; name: string; phone: string; email: string; role: string; isDefault?: boolean }>>([])
  const [detailNewReqName, setDetailNewReqName] = useState("")
  const [detailNewReqPhone, setDetailNewReqPhone] = useState("")
  const [detailNewReqEmail, setDetailNewReqEmail] = useState("")
  const [detailNewReqRole, setDetailNewReqRole] = useState("")
  const [savingDetailReq, setSavingDetailReq] = useState(false)
  const [compBillingTerms, setCompBillingTerms] = useState("")
  const [compAllowsDirectReservations, setCompAllowsDirectReservations] = useState(true)
  const [compBillingEnabled, setCompBillingEnabled] = useState(false)
  const [compConsumptionSamePayer, setCompConsumptionSamePayer] = useState(true)
  const [compConsumptionPayerType, setCompConsumptionPayerType] = useState<"company" | "guest">("guest")
  const [compConsumptionTermDays, setCompConsumptionTermDays] = useState("15")
  const [formPreferredInvoiceRecipient, setFormPreferredInvoiceRecipient] = useState<"guest" | "company">("guest")
  const [compNotes, setCompNotes] = useState("")
  const [loadingCnpj, setLoadingCnpj] = useState(false)
  const [loadingCompanyCep, setLoadingCompanyCep] = useState(false)
  const [savingCompany, setSavingCompany] = useState(false)

  // Modal Create / Edit Agency (B2B)
  const [agencyModalOpen, setAgencyModalOpen] = useState(false)
  const [editingAgency, setEditingAgency] = useState<any | null>(null)
  const [agencyCnpj, setAgencyCnpj] = useState("")
  const [agencyCorporateName, setAgencyCorporateName] = useState("")
  const [agencyTradeName, setAgencyTradeName] = useState("")
  const [agencyStateReg, setAgencyStateReg] = useState("")
  const [agencyMunReg, setAgencyMunReg] = useState("")
  const [agencyFinancialEmail, setAgencyFinancialEmail] = useState("")
  const [agencyPhone, setAgencyPhone] = useState("")
  const [agencyContactPerson, setAgencyContactPerson] = useState("")
  const [agencyBillingTerms, setAgencyBillingTerms] = useState("Cartão Virtual VCN / 15 dias")
  const [agencyDefaultRatePolicy, setAgencyDefaultRatePolicy] = useState<"COMISSIONADA" | "NET">("COMISSIONADA")
  const [agencyDefaultCommissionPct, setAgencyDefaultCommissionPct] = useState<number>(12)
  const [agencyDefaultInvoiceRecipient, setAgencyDefaultInvoiceRecipient] = useState<"agency" | "company" | "guest">("company")
  const [agencyCep, setAgencyCep] = useState("")
  const [agencyAddress, setAgencyAddress] = useState("")
  const [agencyNumber, setAgencyNumber] = useState("")
  const [agencyComplement, setAgencyComplement] = useState("")
  const [agencyNeighborhood, setAgencyNeighborhood] = useState("")
  const [agencyCity, setAgencyCity] = useState("São Paulo")
  const [agencyState, setAgencyState] = useState("SP")
  const [agencyIbgeCode, setAgencyIbgeCode] = useState("3550308")
  const [agencyNotes, setAgencyNotes] = useState("")
  const [agencyPosUnits, setAgencyPosUnits] = useState<Array<{ name: string; email: string; phone: string }>>([])
  const [agencyAgents, setAgencyAgents] = useState<Array<{ name: string; email: string; phone: string; posUnit: string }>>([])
  const [loadingAgencyCnpj, setLoadingAgencyCnpj] = useState(false)
  const [loadingAgencyCep, setLoadingAgencyCep] = useState(false)

  // ── Faturamento Pré-Definido, Tarifa Fixa, Responsável Financeiro & Destinatários Padrão ──
  const [formDefaultPaymentMode, setFormDefaultPaymentMode] = useState<"pix_antecipado" | "faturado_boleto" | "collect_at_checkin">("pix_antecipado")
  const [formBoletoTermDays, setFormBoletoTermDays] = useState("30")
  const [formBoletoConsumptionMode, setFormBoletoConsumptionMode] = useState<"not_billed" | "single" | "separate">("not_billed")
  const [formFinRespName, setFormFinRespName] = useState("")
  const [formFinRespEmail, setFormFinRespEmail] = useState("")
  const [formFinRespPhone, setFormFinRespPhone] = useState("")
  const [formRecGuest, setFormRecGuest] = useState(true)
  const [formRecRequester, setFormRecRequester] = useState(false)
  const [formRecCompany, setFormRecCompany] = useState(false)
  const [formRecFinResp, setFormRecFinResp] = useState(true)
  const [formHasFixedRate, setFormHasFixedRate] = useState(false)
  const [formFixedDailyRate, setFormFixedDailyRate] = useState("")
  const [formFixedCleaningFee, setFormFixedCleaningFee] = useState("")
  const [formFixedDailyRateDouble, setFormFixedDailyRateDouble] = useState("")
  const [formFixedBreakfastAddon, setFormFixedBreakfastAddon] = useState("")

  const [compDefaultPaymentMode, setCompDefaultPaymentMode] = useState<"pix_antecipado" | "faturado_boleto" | "collect_at_checkin">("pix_antecipado")
  const [compBoletoTermDays, setCompBoletoTermDays] = useState("30")
  const [compBoletoConsumptionMode, setCompBoletoConsumptionMode] = useState<"not_billed" | "single" | "separate">("not_billed")
  const [compFinRespName, setCompFinRespName] = useState("")
  const [compFinRespEmail, setCompFinRespEmail] = useState("")
  const [compFinRespPhone, setCompFinRespPhone] = useState("")
  const [compFinancialPhonesList, setCompFinancialPhonesList] = useState<string[]>([""])
  const [compRecGuest, setCompRecGuest] = useState(false)
  const [compRecRequester, setCompRecRequester] = useState(true)
  const [compRecCompany, setCompRecCompany] = useState(true)
  const [compRecFinResp, setCompRecFinResp] = useState(true)
  const [compHideFinancialForGuest, setCompHideFinancialForGuest] = useState(false)
  const [compAutoEmitInvoice, setCompAutoEmitInvoice] = useState(false)
  const [compHasFixedRate, setCompHasFixedRate] = useState(false)
  const [compFixedRateMode, setCompFixedRateMode] = useState<FixedRateMode>("flat")
  const [compFixedDailyRate, setCompFixedDailyRate] = useState("")
  const [compFixedAdditionalDailyRate, setCompFixedAdditionalDailyRate] = useState("")
  const [compFixedDurationTiers, setCompFixedDurationTiers] = useState<Array<{ minNights: string; rate: string }>>([
    { minNights: "1", rate: "200" },
    { minNights: "2", rate: "190" },
  ])
  const [compFixedCleaningFee, setCompFixedCleaningFee] = useState("")
  const [compFixedDailyRateDouble, setCompFixedDailyRateDouble] = useState("")
  const [compFixedBreakfastAddon, setCompFixedBreakfastAddon] = useState("")
  const [sendingCentralToReqId, setSendingCentralToReqId] = useState<string | null>(null)

  const [agencyBoletoTermDays, setAgencyBoletoTermDays] = useState("15")
  const [agencyBoletoConsumptionMode, setAgencyBoletoConsumptionMode] = useState<"not_billed" | "single" | "separate">("not_billed")
  const [agencyFinRespName, setAgencyFinRespName] = useState("")
  const [agencyFinRespEmail, setAgencyFinRespEmail] = useState("")
  const [agencyFinRespPhone, setAgencyFinRespPhone] = useState("")
  const [agencyRecGuest, setAgencyRecGuest] = useState(false)
  const [agencyRecRequester, setAgencyRecRequester] = useState(true)
  const [agencyRecCompany, setAgencyRecCompany] = useState(true)
  const [agencyRecFinResp, setAgencyRecFinResp] = useState(true)

  // Modal Visão 360º da Empresa (PJ)
  const [companyDetailModalOpen, setCompanyDetailModalOpen] = useState(false)
  const [activeCompanyDetail, setActiveCompanyDetail] = useState<any | null>(null)
  const [loadingCompanyDetail, setLoadingCompanyDetail] = useState(false)
  const [savingAgency, setSavingAgency] = useState(false)

  // Modal 360º Agência B2B
  const [agencyDetailModalOpen, setAgencyDetailModalOpen] = useState(false)
  const [activeAgencyDetail, setActiveAgencyDetail] = useState<any | null>(null)
  const [loadingAgencyDetail, setLoadingAgencyDetail] = useState(false)

  // ── Integração Google Contatos (Caller ID & WhatsApp) ──
  const [googleContactsModalOpen, setGoogleContactsModalOpen] = useState(false)
  const [googleModalTab, setGoogleModalTab] = useState<"sync" | "internals" | "advanced">("sync")
  const [googleStatus, setGoogleStatus] = useState<any | null>(null)
  const [loadingGoogleStatus, setLoadingGoogleStatus] = useState(false)
  const [auditingGoogle, setAuditingGoogle] = useState(false)
  const [googleAuditReport, setGoogleAuditReport] = useState<any | null>(null)
  const [lastSyncSummary, setLastSyncSummary] = useState<any | null>(null)
  const [syncingAllGoogle, setSyncingAllGoogle] = useState(false)
  const [syncingGuestId, setSyncingGuestId] = useState<number | null>(null)
  const [showAdvancedGoogleConfig, setShowAdvancedGoogleConfig] = useState(false)
  const [googleClientIdInput, setGoogleClientIdInput] = useState("")
  const [googleClientSecretInput, setGoogleClientSecretInput] = useState("")
  const [googleManualTokenInput, setGoogleManualTokenInput] = useState("")
  const [savingGoogleConfig, setSavingGoogleConfig] = useState(false)
  const [protectedInternalsDraft, setProtectedInternalsDraft] = useState<Array<{
    id: string
    name: string
    phonesText: string
    orgName: string
    role: string
    syncToGoogle: boolean
    isSystemDefault?: boolean
  }>>([])
  const [savingInternals, setSavingInternals] = useState(false)
  const [newInternalName, setNewInternalName] = useState("")
  const [newInternalPhones, setNewInternalPhones] = useState("")
  const [newInternalRole, setNewInternalRole] = useState("Recepção / Garagem")
  const [newInternalOrg, setNewInternalOrg] = useState("CorpFlats • Edifício Soho")
  const [unknownOsNames, setUnknownOsNames] = useState<Record<string, string>>({})
  const [resolvingOsResource, setResolvingOsResource] = useState<string | null>(null)

  const mapInternalsToDraft = (items: any[]) =>
    (Array.isArray(items) ? items : []).map((item: any, idx: number) => ({
      id: String(item.id || `internal_${idx}`),
      name: String(item.name || ""),
      phonesText: Array.isArray(item.phones) ? item.phones.join(", ") : String(item.phone || ""),
      orgName: String(item.orgName || "CorpFlats • Operação Interna"),
      role: String(item.role || "Contato Interno"),
      syncToGoogle: item.syncToGoogle !== false,
      isSystemDefault: Boolean(item.isSystemDefault)
    }))

  const fetchGoogleContactsStatus = async () => {
    setLoadingGoogleStatus(true)
    try {
      const res = await fetch("/api/pms/guests/google-contacts/status", { credentials: "include" })
      if (res.ok) {
        const data = await res.json()
        setGoogleStatus(data)
        if (data.clientId && !googleClientIdInput) {
          setGoogleClientIdInput(data.clientId)
        }
        if (Array.isArray(data.protectedInternalContacts)) {
          setProtectedInternalsDraft(mapInternalsToDraft(data.protectedInternalContacts))
        }
      }
    } catch (err) {
      console.error("Erro ao consultar status do Google Contatos:", err)
    } finally {
      setLoadingGoogleStatus(false)
    }
  }

  const handleAuditGoogleContacts = async () => {
    setAuditingGoogle(true)
    try {
      const res = await fetch("/api/pms/guests/google-contacts/audit", {
        method: "POST",
        credentials: "include"
      })
      const data = await res.json()
      await fetchGoogleContactsStatus()
      if (data.success) {
        setGoogleAuditReport(data)
        setLastSyncSummary(null)
        const prefill: Record<string, string> = {}
        for (const u of (data.unknownServiceOrderContacts || [])) {
          if (u?.resourceName) prefill[u.resourceName] = u.suggestedName || "Recepção Soho"
        }
        setUnknownOsNames(prev => ({ ...prefill, ...prev }))
        const s = data.summary || {}
        toast({
          title: s.totalPendingChanges > 0
            ? `🔍 Auditoria concluída: ${s.totalPendingChanges} ajustes encontrados`
            : "✅ Auditoria concluída: Agenda 100% alinhada ao CRM!",
          description: `Nomes errados: ${s.wrongNameCount || 0} • Faltando no Google: ${s.missingInGoogleCount || 0} • Internos: ${s.internalFixesCount || 0} • Duplicatas: ${s.duplicatesToDeleteCount || 0}`
        })
      } else if (data.tokenExpired || String(data.error || "").includes("401")) {
        toast({
          title: "Sessão Google expirada",
          description: "Reconecte sua conta Google para executar a auditoria da agenda.",
          variant: "destructive"
        })
        handleConnectGoogleOAuthPopup()
      } else {
        toast({
          title: "Falha na auditoria",
          description: data.error || "Não foi possível consultar o Google Contatos.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({
        title: "Erro ao auditar Google Contatos",
        description: err.message,
        variant: "destructive"
      })
    } finally {
      setAuditingGoogle(false)
    }
  }

  const handleResolveUnknownOs = async (item: any, action: "promote_internal" | "delete") => {
    if (!item?.resourceName) return
    const targetName = (unknownOsNames[item.resourceName] || item.suggestedName || "").trim()
    if (action === "promote_internal" && !targetName) {
      toast({
        title: "Informe o nome correto",
        description: "Digite o nome do setor ou pessoa (ex.: Garagem / Estacionamento Soho ou Recepção Soho).",
        variant: "destructive"
      })
      return
    }
    setResolvingOsResource(item.resourceName)
    try {
      const res = await fetch("/api/pms/guests/google-contacts/resolve-unknown-os", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action,
          resourceName: item.resourceName,
          etag: item.etag,
          name: targetName,
          phones: item.phones || [],
          orgName: "CorpFlats • Edifício Soho",
          role: /garagem|estacionamento/i.test(targetName) ? "Garagem / Estacionamento" : /recep|portaria/i.test(targetName) ? "Recepção" : "Operação Interna"
        })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setGoogleAuditReport((prev: any) => prev ? {
          ...prev,
          unknownServiceOrderContacts: (prev.unknownServiceOrderContacts || []).filter((x: any) => x.resourceName !== item.resourceName)
        } : prev)
        setLastSyncSummary((prev: any) => prev ? {
          ...prev,
          unknownServiceOrderContacts: (prev.unknownServiceOrderContacts || []).filter((x: any) => x.resourceName !== item.resourceName)
        } : prev)
        if (Array.isArray(data.protectedInternalContacts)) {
          setProtectedInternalsDraft(mapInternalsToDraft(data.protectedInternalContacts))
        }
        await fetchGoogleContactsStatus()
        toast({
          title: action === "promote_internal" ? `✅ Renomeado para "${targetName}" e protegido!` : "🗑️ Contato excluído do Google Contatos",
          description: action === "promote_internal"
            ? "Adicionado aos Contatos Internos Protegidos e corrigido imediatamente na agenda Google."
            : "O registro contaminado foi removido com segurança."
        })
      } else {
        toast({
          title: "Não foi possível concluir a ação",
          description: data.error || "Tente reconectar sua conta Google.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({
        title: "Erro ao resolver contato",
        description: err.message,
        variant: "destructive"
      })
    } finally {
      setResolvingOsResource(null)
    }
  }

  const handleSaveProtectedInternals = async (applyNow = false, resetDefaults = false) => {
    setSavingInternals(true)
    try {
      const payloadItems = protectedInternalsDraft
        .map(item => ({
          id: item.id,
          name: item.name.trim(),
          phones: item.phonesText.split(/[,;\/]+/).map(s => s.trim()).filter(Boolean),
          orgName: item.orgName.trim() || "CorpFlats • Operação Interna",
          role: item.role.trim() || "Contato Interno",
          syncToGoogle: item.syncToGoogle,
          isSystemDefault: item.isSystemDefault
        }))
        .filter(item => item.name && item.phones.length > 0)

      const res = await fetch("/api/pms/guests/google-contacts/protected-internals", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(resetDefaults ? { resetDefaults: true, applyNow } : { items: payloadItems, applyNow })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setProtectedInternalsDraft(mapInternalsToDraft(data.items || []))
        await fetchGoogleContactsStatus()
        if (data.syncResult) setLastSyncSummary(data.syncResult)
        toast({
          title: resetDefaults
            ? "Contatos internos padrão restaurados!"
            : applyNow
              ? "✅ Internos protegidos salvos e aplicados no Google!"
              : "✅ Lista de Contatos Internos Protegidos salva!",
          description: applyNow && data.syncResult
            ? `Atualizados: ${data.syncResult.updatedCount || 0} • Criados: ${data.syncResult.createdCount || 0} • Duplicados removidos: ${data.syncResult.deletedCount || 0}`
            : `${(data.items || []).length} contato(s) protegidos contra sobrescrita pelo CRM.`
        })
      } else {
        toast({
          title: "Erro ao salvar contatos internos",
          description: data.error || "Verifique os dados informados.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({
        title: "Erro ao salvar lista protegida",
        description: err.message,
        variant: "destructive"
      })
    } finally {
      setSavingInternals(false)
    }
  }

  const handleAddProtectedInternalDraft = () => {
    const cleanName = newInternalName.trim()
    const cleanPhones = newInternalPhones.trim()
    if (!cleanName || cleanPhones.replace(/\D/g, "").length < 8) {
      toast({
        title: "Dados incompletos",
        description: "Informe o nome do setor/contato e pelo menos um telefone válido com DDD.",
        variant: "destructive"
      })
      return
    }
    setProtectedInternalsDraft(prev => [
      ...prev,
      {
        id: `custom_${Date.now()}`,
        name: cleanName,
        phonesText: cleanPhones,
        orgName: newInternalOrg.trim() || "CorpFlats • Edifício Soho",
        role: newInternalRole.trim() || "Operação Interna",
        syncToGoogle: true,
        isSystemDefault: false
      }
    ])
    setNewInternalName("")
    setNewInternalPhones("")
    toast({
      title: `"${cleanName}" adicionado à lista`,
      description: 'Clique em "Salvar e Aplicar no Google" para gravar e atualizar a agenda.'
    })
  }

  const handleToggleGoogleAutoSync = async (checked: boolean) => {
    try {
      const res = await fetch("/api/pms/guests/google-contacts/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: checked }),
        credentials: "include"
      })
      if (res.ok) {
        setGoogleStatus((prev: any) => (prev ? { ...prev, enabled: checked } : prev))
        toast({
          title: checked ? "Sincronização Automática Ativada" : "Sincronização Automática Pausada",
          description: checked
            ? "Todo hóspede cadastrado ou editado no CRM será enviado automaticamente ao Google Contatos."
            : "A sincronização automática em segundo plano foi pausada."
        })
      }
    } catch {}
  }

  const handleConnectGoogleOAuthPopup = async () => {
    try {
      const qs = googleClientIdInput.trim() ? `?clientId=${encodeURIComponent(googleClientIdInput.trim())}` : ""
      const res = await fetch(`/api/pms/guests/google-contacts/oauth-url${qs}`, { credentials: "include" })
      const data = await res.json()
      if (data.authUrl) {
        const w = 540
        const h = 660
        const left = window.screenX + (window.outerWidth - w) / 2
        const top = window.screenY + (window.outerHeight - h) / 2
        window.open(
          data.authUrl,
          "GoogleContactsOAuthPopup",
          `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
        )
      }
    } catch (err: any) {
      toast({
        title: "Erro ao iniciar conexão com Google",
        description: err.message || "Tente novamente.",
        variant: "destructive"
      })
    }
  }

  const handleSaveGoogleAdvancedConfig = async () => {
    setSavingGoogleConfig(true)
    try {
      const res = await fetch("/api/pms/guests/google-contacts/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: googleClientIdInput.trim() || undefined,
          clientSecret: googleClientSecretInput.trim() || undefined,
          accessToken: googleManualTokenInput.trim() || undefined,
          enabled: true
        }),
        credentials: "include"
      })
      if (res.ok) {
        setGoogleManualTokenInput("")
        await fetchGoogleContactsStatus()
        toast({
          title: "Configuração Google Contatos salva!",
          description: "Credenciais atualizadas com sucesso."
        })
      }
    } finally {
      setSavingGoogleConfig(false)
    }
  }

  const handleDisconnectGoogle = async () => {
    try {
      await fetch("/api/pms/guests/google-contacts/disconnect", {
        method: "POST",
        credentials: "include"
      })
      setGoogleAuditReport(null)
      setLastSyncSummary(null)
      await fetchGoogleContactsStatus()
      toast({
        title: "Conta Google desconectada",
        description: "A conexão OAuth2 com o Google Contatos foi removida."
      })
    } catch {}
  }

  const handleSyncAllGoogleContacts = async () => {
    setSyncingAllGoogle(true)
    try {
      const res = await fetch("/api/pms/guests/google-contacts/sync-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
        credentials: "include"
      })
      const data = await res.json()
      await fetchGoogleContactsStatus()
      fetchGuests()
      if (data.success) {
        setLastSyncSummary(data)
        setGoogleAuditReport(null)
        const prefill: Record<string, string> = {}
        for (const u of (data.unknownServiceOrderContacts || [])) {
          if (u?.resourceName) prefill[u.resourceName] = u.suggestedName || "Recepção Soho"
        }
        setUnknownOsNames(prev => ({ ...prefill, ...prev }))
        toast({
          title: `✅ Reparo e sincronização concluídos!`,
          description: `Atualizados: ${data.updatedCount || 0} (nomes corrigidos: ${data.wrongNameFixedCount || 0}) • Criados: ${data.createdCount || 0} • Duplicados removidos: ${data.deletedCount || 0} • Já em dia: ${data.alreadyUpToDateCount || 0}`
        })
      } else if (data.tokenExpired || String(data.firstError || "").includes("401") || !googleStatus?.connected) {
        toast({
          title: "Reconectando ao Google Contatos...",
          description: "Sua sessão OAuth do Google expirou. Confirme sua conta na janela que se abriu para continuar."
        })
        handleConnectGoogleOAuthPopup()
      } else {
        toast({
          title: "Sincronização concluída com avisos",
          description: data.firstError || `Processados: ${data.totalProcessed} hóspedes.`,
          variant: data.errorCount > 0 ? "destructive" : "default"
        })
      }
    } catch (err: any) {
      toast({
        title: "Erro na sincronização em lote",
        description: err.message,
        variant: "destructive"
      })
    } finally {
      setSyncingAllGoogle(false)
    }
  }

  const handleSyncSingleGuestGoogle = async (guest: any) => {
    if (!guest?.id) return
    setSyncingGuestId(guest.id)
    try {
      const res = await fetch(`/api/pms/guests/${guest.id}/google-contacts/sync`, {
        method: "POST",
        credentials: "include"
      })
      const data = await res.json()
      if (data.success) {
        toast({
          title: "✅ Sincronizado com Google Contatos!",
          description: `Salvo como: ${data.displayName}`
        })
        fetchGuests()
        fetchGoogleContactsStatus()
      } else if (data.sharedPhoneConflict || data.skipped) {
        toast({
          title: "Aviso na sincronização",
          description: data.reason || "Hóspede não elegível ou telefone compartilhado no CRM."
        })
      } else {
        window.open(`/api/pms/guests/${guest.id}/google-contacts/export.vcf`, "_blank")
        toast({
          title: `📱 Cartão de Contato (.vcf) gerado!`,
          description: `Identificador: ${data.contactData?.displayName || guest.fullName || guest.name}`
        })
      }
    } catch {
      window.open(`/api/pms/guests/${guest.id}/google-contacts/export.vcf`, "_blank")
    } finally {
      setSyncingGuestId(null)
    }
  }

  const handleExportAllVCard = () => {
    window.open("/api/pms/guests/google-contacts/export.vcf", "_blank")
    toast({
      title: "📱 Arquivo vCard (.vcf) gerado com sucesso!",
      description: "Abra o arquivo no celular ou importe em contacts.google.com/import para identificar todas as ligações."
    })
  }

  const fetchGuests = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/pms/guests", { credentials: "include" })
      const data = await res.json()
      setGuests(Array.isArray(data) ? data : [])
    } finally {
      setLoading(false)
    }
  }

  const fetchCompanies = async () => {
    try {
      const res = await fetch("/api/companies", { credentials: "include" })
      const data = await res.json()
      setCompanies(Array.isArray(data) ? data : [])
    } catch {}
  }

  const fetchAgencies = async () => {
    try {
      const res = await fetch("/api/agencies", { credentials: "include" })
      const data = await res.json()
      setAgencies(Array.isArray(data) ? data : [])
    } catch {}
  }

  const fetchAnalytics = async () => {
    setLoadingAnalytics(true)
    try {
      const res = await fetch("/api/minibar/analytics/demographics", { credentials: "include" })
      const data = await res.json()
      if (data && (data.success || data.summary)) {
        setAnalyticsData(data)
      }
    } catch (err) {
      console.error("Erro ao carregar analytics demográfico:", err)
    } finally {
      setLoadingAnalytics(false)
    }
  }

  useEffect(() => {
    fetchGuests()
    fetchCompanies()
    fetchAgencies()
    fetchAnalytics()
    fetchGoogleContactsStatus()

    const handlePopupMsg = (ev: MessageEvent) => {
      if (ev.data?.type === "GOOGLE_CONTACTS_CONNECTED") {
        fetchGoogleContactsStatus()
        toast({
          title: "✅ Conta Google Conectada! Auditando divergências...",
          description: "Analisando sua agenda sem alterar nada ainda para mostrar exatamente o que precisa ser corrigido."
        })
        handleAuditGoogleContacts()
      }
    }
    const handleCalendarUpdated = () => {
      fetchGuests()
    }
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === "pms_calendar_sync_trigger") {
        fetchGuests()
      }
    }
    window.addEventListener("message", handlePopupMsg)
    window.addEventListener("pms_calendar_updated", handleCalendarUpdated)
    window.addEventListener("storage", handleStorageChange)
    return () => {
      window.removeEventListener("message", handlePopupMsg)
      window.removeEventListener("pms_calendar_updated", handleCalendarUpdated)
      window.removeEventListener("storage", handleStorageChange)
    }
  }, [])

  const calculateGuestAge = (birthDate?: string) => {
    if (!birthDate) return null
    const bDate = new Date(String(birthDate).substring(0, 10) + "T12:00:00")
    if (isNaN(bDate.getTime())) return null
    const diffMs = new Date().getTime() - bDate.getTime()
    return Math.max(0, Math.floor(diffMs / (365.25 * 24 * 60 * 60 * 1000)))
  }

  const handleOpenDetail = async (guest: any) => {
    setLoadingDetail(true)
    setDetailModalOpen(true)
    try {
      const res = await fetch(`/api/pms/guests/${guest.id}`, { credentials: "include" })
      const data = await res.json()
      setActiveGuest(data)
    } finally {
      setLoadingDetail(false)
    }
  }

  const handleLookupCompanyCep = async (cepVal: string) => {
    const clean = cepVal.replace(/\D/g, "")
    if (clean.length === 8) {
      setLoadingCompanyCep(true)
      try {
        const res = await fetch(`/api/invoices/lookup-cep/${clean}`)
        if (res.ok) {
          const data = await res.json()
          if (data.logradouro) setCompAddress(data.logradouro)
          if (data.bairro) setCompNeighborhood(data.bairro)
          if (data.cidade || data.localidade || data.municipio) setCompCity(data.cidade || data.localidade || data.municipio)
          if (data.uf) setCompState(data.uf)
          if (data.ibge || data.ibgeCode || data.codigoMunicipio) setCompIbgeCode(data.ibge || data.ibgeCode || data.codigoMunicipio)
        }
      } catch {}
      finally {
        setLoadingCompanyCep(false)
      }
    }
  }

  const handleLookupGuestCep = async (cepVal: string) => {
    const clean = cepVal.replace(/\D/g, "")
    if (clean.length === 8) {
      setLoadingGuestCep(true)
      try {
        const res = await fetch(`/api/invoices/lookup-cep/${clean}`)
        if (res.ok) {
          const data = await res.json()
          if (data.logradouro) setFormAddress(data.logradouro)
          if (data.bairro) setFormNeighborhood(data.bairro)
          if (data.cidade || data.localidade || data.municipio) setFormCity(data.cidade || data.localidade || data.municipio)
          if (data.uf) setFormState(data.uf)
          if (data.ibge || data.ibgeCode || data.codigoMunicipio) setFormIbgeCode(data.ibge || data.ibgeCode || data.codigoMunicipio)
        }
      } catch {}
      finally {
        setLoadingGuestCep(false)
      }
    }
  }

  const isCrmCompanyBillingActive = (c: any): boolean => {
    if (!c) return false
    if (c.billingEnabled !== undefined) return Boolean(c.billingEnabled)
    if (c.isInvoiceOnly === true || c.companyRole === "invoice_only") return false
    const terms = String(c.billingTerms || "").trim().toLowerCase()
    if (!terms || terms === "b2b" || terms === "sem faturamento" || terms === "à vista" || terms === "a vista" || terms === "faturamento check-out") {
      return Boolean(c.defaultBoletoTermDays)
    }
    return true
  }

  const handleLookupCnpj = async (val: string) => {
    const clean = val.replace(/\D/g, "")
    if (clean.length === 14) {
      setLoadingCnpj(true)
      try {
        const res = await fetch(`/api/invoices/lookup-cnpj/${clean}`)
        if (res.ok) {
          const data = await res.json()
          if (data.razaoSocial) setCompCorporateName(data.razaoSocial)
          if (data.nomeFantasia) setCompTradeName(data.nomeFantasia)
          if (data.fromCrmOrDirectory) {
            if (data.email) {
              const normalized = formatEmailList(data.email)
              setCompFinancialEmail(normalized || String(data.email).trim())
            }
            if (data.telefone) setCompPhone(data.telefone)
          }
          if (data.cep) setCompCep(data.cep)
          if (data.logradouro) setCompAddress(data.logradouro)
          if (data.numero) setCompNumber(data.numero)
          if (data.complemento) setCompComplement(data.complemento)
          if (data.bairro) setCompNeighborhood(data.bairro)
          if (data.cidade || data.municipio) setCompCity(data.cidade || data.municipio)
          if (data.uf) setCompState(data.uf)
          if (data.ibgeCode || data.codigoMunicipio || data.codigoIbge) setCompIbgeCode(data.ibgeCode || data.codigoMunicipio || data.codigoIbge)
        }
      } catch {}
      finally {
        setLoadingCnpj(false)
      }
    }
  }

  const handleOpenNewGuest = () => {
    setEditingGuest(null)
    setFormName("")
    setFormPhone("")
    setFormEmail("")
    setFormDocument("")
    setFormCity("")
    setFormState("")
    setFormCep("")
    setFormAddress("")
    setFormNumber("")
    setFormComplement("")
    setFormNeighborhood("")
    setFormIbgeCode("")
    setFormCompanyId("")
    setFormPreferredInvoiceRecipient("guest")
    setFormDocPhotoUrl("")
    setFormDocFileName("")
    setFormIsMonthlyGuest(false)
    setFormAutoInvoice(false)
    setFormNotes("")
    setFormPreferences({
      bedType: "casal",
      floorPreference: "alto",
      hasPet: false,
      vehiclePlate: "",
      breakfastNotes: ""
    })
    setFormDefaultPaymentMode("pix_antecipado")
    setFormBoletoTermDays("30")
    setFormBoletoConsumptionMode("not_billed")
    setFormFinRespName("")
    setFormFinRespEmail("")
    setFormFinRespPhone("")
    setFormRecGuest(true)
    setFormRecRequester(false)
    setFormRecCompany(false)
    setFormRecFinResp(true)
    setFormHasFixedRate(false)
    setFormFixedDailyRate("")
    setFormFixedCleaningFee("")
    setFormFixedDailyRateDouble("")
    setFormFixedBreakfastAddon("")
    setGuestModalOpen(true)
  }

  const isGenericPelincaFallback = (g: any) => {
    const st = String(g?.address || g?.street || g?.logradouro || "").trim()
    const num = String(g?.number || g?.streetNumber || g?.numero || "").trim()
    const cep = String(g?.cep || g?.guestCep || g?.zipCode || "").replace(/\D/g, "")
    const bairro = String(g?.neighborhood || g?.bairro || "").trim()
    const isPelincaSt = /^(av\.?\s*pelinca|avenida\s*pelinca)(\s*,\s*100)?(\s*-\s*pelinca)?$/i.test(st)
    if (isPelincaSt && (!num || num === "100")) return true
    if (!st && cep === "28035000") return true
    if (!st && /^pelinca$/i.test(bairro)) return true
    return false
  }

  const handleEditGuest = (g: any) => {
    const isFakePelinca = isGenericPelincaFallback(g)
    setEditingGuest(g)
    setFormName(g.fullName || g.name || "")
    setFormPhone(g.phone || "")
    setFormEmail(g.email || "")
    setFormDocument(g.documentNumber || g.document || "")
    const cleanCity = String(g.city || g.cidade || "").replace(/\s*\/\s*[A-Za-z]{2}\s*$/, "").trim()
    setFormCity(isFakePelinca && /^campos(\s+dos\s+go[yi]tacazes)?$/i.test(cleanCity) ? "" : cleanCity)
    setFormState(isFakePelinca && /^campos(\s+dos\s+go[yi]tacazes)?$/i.test(cleanCity) ? "" : (g.state || g.uf || ""))
    const rawCep = isFakePelinca ? "" : String(g.cep || g.guestCep || g.zipCode || "").replace(/\D/g, "").slice(0, 8)
    setFormCep(rawCep.length > 5 ? `${rawCep.slice(0, 5)}-${rawCep.slice(5)}` : rawCep)
    setFormAddress(isFakePelinca ? "" : (g.address || g.logradouro || g.street || ""))
    setFormNumber(isFakePelinca ? "" : (g.number || g.numero || g.streetNumber || ""))
    setFormComplement(g.complement || g.complemento || "")
    setFormNeighborhood(isFakePelinca ? "" : (g.neighborhood || g.bairro || ""))
    setFormIbgeCode(isFakePelinca ? "" : (g.ibgeCode || g.codigoMunicipio || ""))
    setFormCompanyId(g.companyId ? String(g.companyId) : "")
    setFormPreferredInvoiceRecipient(g.preferredInvoiceRecipient === "company" ? "company" : "guest")
    setFormDocPhotoUrl(g.docPhotoUrl || "")
    setFormDocFileName(g.docPhotoUrl ? "documento_anexado" : "")
    setFormIsMonthlyGuest(Boolean(g.isMonthlyGuest || g.clientType === "mensalista"))
    setFormAutoInvoice(Boolean(g.autoEmitInvoice))
    setFormNotes(g.notes || "")
    setFormPreferences({
      bedType: g.preferences?.bedType || "casal",
      floorPreference: g.preferences?.floorPreference || "alto",
      hasPet: Boolean(g.preferences?.hasPet || g.hasPet),
      vehiclePlate: g.vehiclePlate || g.vehicle?.plate || g.preferences?.vehiclePlate || "",
      breakfastNotes: g.preferences?.breakfastNotes || ""
    })
    const guestPayMode: "pix_antecipado" | "faturado_boleto" | "collect_at_checkin" =
      g.defaultPaymentMode === "faturado_boleto" || g.billingEnabled === true
        ? "faturado_boleto"
        : g.defaultPaymentMode === "collect_at_checkin"
        ? "collect_at_checkin"
        : "pix_antecipado"
    setFormDefaultPaymentMode(guestPayMode)
    setFormBoletoTermDays(String(g.defaultBoletoTermDays ?? 30))
    setFormBoletoConsumptionMode(
      g.defaultBoletoConsumptionMode === "not_billed"
        ? "not_billed"
        : g.defaultBoletoConsumptionMode === "separate" || g.defaultBoletoConsumptionMode === "separate_boletos"
        ? "separate"
        : "single"
    )
    const fr = g.financialResponsible || {}
    setFormFinRespName(fr.name || "")
    const rawFrEmail = fr.email || g.financialResponsibleEmail || ""
    setFormFinRespEmail(formatEmailList(rawFrEmail) || rawFrEmail)
    setFormFinRespPhone(fr.phone || "")
    const dr = g.defaultBillingRecipients || {}
    setFormRecGuest(dr.guest !== false)
    setFormRecRequester(Boolean(dr.requester))
    setFormRecCompany(Boolean(dr.company))
    setFormRecFinResp(dr.financialResponsible !== false)
    setFormHasFixedRate(Boolean(g.hasFixedRate))
    setFormFixedDailyRate(g.fixedDailyRate !== undefined && g.fixedDailyRate !== null ? String(g.fixedDailyRate) : "")
    setFormFixedCleaningFee(g.fixedCleaningFee !== undefined && g.fixedCleaningFee !== null ? String(g.fixedCleaningFee) : "")
    setFormFixedDailyRateDouble(g.fixedDailyRateDouble !== undefined && g.fixedDailyRateDouble !== null ? String(g.fixedDailyRateDouble) : "")
    setFormFixedBreakfastAddon(g.fixedBreakfastAddon !== undefined && g.fixedBreakfastAddon !== null ? String(g.fixedBreakfastAddon) : "")
    setGuestModalOpen(true)
  }

  const handleSaveGuest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formName.trim()) return

    const finRespEmailCheck = validateEmailList(formFinRespEmail)
    if (!finRespEmailCheck.valid) {
      toast({
        title: "E-mail do Responsável Financeiro inválido",
        description: `Corrija: ${finRespEmailCheck.invalidTokens.join(", ")}. Separe múltiplos e-mails por ";".`,
        variant: "destructive"
      })
      return
    }

    setSavingGuest(true)
    try {
      const payload: any = {
        fullName: formName.trim(),
        name: formName.trim(),
        phone: formPhone.trim(),
        email: formEmail.trim(),
        documentNumber: formDocument.trim(),
        document: formDocument.trim(),
        city: formCity.trim(),
        cidade: formCity.trim(),
        companyId: formCompanyId ? Number(formCompanyId) : null,
        preferredInvoiceRecipient: formCompanyId ? formPreferredInvoiceRecipient : "guest",
        isMonthlyGuest: Boolean(formIsMonthlyGuest),
        clientType: formIsMonthlyGuest ? "mensalista" : "avulso",
        autoEmitInvoice: Boolean(formAutoInvoice),
        notes: formNotes.trim(),
        preferences: formPreferences,
        vehiclePlate: (formPreferences.vehiclePlate || "").trim().toUpperCase(),
        cep: formCep.trim().replace(/\D/g, ""),
        address: formAddress.trim(),
        logradouro: formAddress.trim(),
        number: formNumber.trim(),
        numero: formNumber.trim(),
        complement: formComplement.trim(),
        complemento: formComplement.trim(),
        neighborhood: formNeighborhood.trim(),
        bairro: formNeighborhood.trim(),
        state: formState.trim().toUpperCase(),
        uf: formState.trim().toUpperCase(),
        ibgeCode: formIbgeCode.trim() || (/campos\s+dos\s+go[yi]tacazes/i.test(formCity.trim()) ? "3301009" : ""),
        codigoMunicipio: formIbgeCode.trim() || (/campos\s+dos\s+go[yi]tacazes/i.test(formCity.trim()) ? "3301009" : ""),
        defaultPaymentMode: formDefaultPaymentMode,
        billingEnabled: formDefaultPaymentMode === "faturado_boleto",
        defaultBoletoTermDays: Number(formBoletoTermDays) || 30,
        defaultBoletoConsumptionMode: formBoletoConsumptionMode,
        hasFixedRate: Boolean(formHasFixedRate),
        fixedDailyRate: formHasFixedRate && formFixedDailyRate.trim() !== "" ? Number(formFixedDailyRate.replace(",", ".")) : null,
        fixedCleaningFee: formHasFixedRate ? (formFixedCleaningFee.trim() !== "" ? Number(formFixedCleaningFee.replace(",", ".")) : 0) : null,
        fixedDailyRateDouble: formHasFixedRate && formFixedDailyRateDouble.trim() !== "" ? Number(formFixedDailyRateDouble.replace(",", ".")) : null,
        fixedBreakfastAddon: formHasFixedRate && formFixedBreakfastAddon.trim() !== "" ? Number(formFixedBreakfastAddon.replace(",", ".")) : null,
        financialResponsible: {
          name: formFinRespName.trim(),
          email: formatEmailList(formFinRespEmail),
          phone: formFinRespPhone.trim()
        },
        defaultBillingRecipients: {
          guest: formRecGuest,
          requester: formRecRequester,
          company: formRecCompany,
          financialResponsible: formRecFinResp,
          sendEmail: true,
          sendWhatsApp: true
        }
      }

      if (formDocPhotoUrl) {
        payload.docPhotoUrl = formDocPhotoUrl;
        if (formDocPhotoUrl.startsWith("data:")) {
          payload.docPhotoBase64 = formDocPhotoUrl;
        }
      }

      const res = editingGuest
        ? await fetch(`/api/pms/guests/${editingGuest.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
        : await fetch("/api/pms/guests", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        toast({
          title: "Erro ao salvar hóspede",
          description: errData.error || "Não foi possível salvar os dados do hóspede.",
          variant: "destructive"
        })
        return
      }
      setGuestModalOpen(false); if (editingGuest && activeGuest && activeGuest.id === editingGuest.id) { handleOpenDetail({ ...activeGuest, ...payload }) }
      fetchGuests()
    } finally {
      setSavingGuest(false)
    }
  }

  const handleOpenNewCompany = () => {
    setEditingCompany(null)
    setCompCorporateName("")
    setCompTradeName("")
    setCompCnpj("")
    setCompStateReg("")
    setCompMunReg("")
    setCompFinancialEmail("")
    setCompPhone("")
    setCompContactPerson("")
    setCompRequesters([])
    setCompAllowsDirectReservations(true)
    setCompBillingEnabled(false)
    setCompDefaultPaymentMode("pix_antecipado")
    setCompBillingTerms("")
    setCompNotes("")
    setCompCep("")
    setCompAddress("")
    setCompNumber("")
    setCompComplement("")
    setCompNeighborhood("")
    setCompCity("Campos dos Goytacazes")
    setCompState("RJ")
    setCompIbgeCode("3301009")
    setCompBoletoTermDays("30")
    setCompBoletoConsumptionMode("not_billed")
    setCompConsumptionSamePayer(true)
    setCompConsumptionPayerType("guest")
    setCompConsumptionTermDays("15")
    setCompFinRespName("")
    setCompFinRespEmail("")
    setCompFinRespPhone("")
    setCompFinancialPhonesList([""])
    setCompRecGuest(false)
    setCompRecRequester(true)
    setCompRecCompany(true)
    setCompRecFinResp(true)
    setCompHideFinancialForGuest(false)
    setCompAutoEmitInvoice(false)
    setCompHasFixedRate(false)
    setCompFixedRateMode("flat")
    setCompFixedDailyRate("")
    setCompFixedAdditionalDailyRate("")
    setCompFixedDurationTiers([
      { minNights: "1", rate: "200" },
      { minNights: "2", rate: "190" },
    ])
    setCompFixedCleaningFee("")
    setCompFixedDailyRateDouble("")
    setCompFixedBreakfastAddon("")
    setCompanyModalOpen(true)
  }

  const handleEditCompany = (c: any) => {
    const isInvOnly = c.allowsDirectReservations === false || c.isInvoiceOnly === true || c.companyRole === "invoice_only"
    const hasBill = isCrmCompanyBillingActive(c)
    const compPayMode: "pix_antecipado" | "faturado_boleto" | "collect_at_checkin" = hasBill
      ? "faturado_boleto"
      : c.defaultPaymentMode === "collect_at_checkin"
      ? "collect_at_checkin"
      : "pix_antecipado"
    setEditingCompany(c)
    setCompCorporateName(c.corporateName || c.razaoSocial || "")
    setCompTradeName(c.tradeName || c.nomeFantasia || "")
    setCompCnpj(c.cnpj || "")
    setCompStateReg(c.stateRegistration || c.inscricaoEstadual || "")
    setCompMunReg(c.municipalRegistration || c.inscricaoMunicipal || "")
    const fr = c.financialResponsible || {}
    const mergedFinEmails = Array.from(
      new Set([
        ...parseEmailList(c.financialEmail || c.emailFinanceiro || ""),
        ...parseEmailList(fr.email || c.financialResponsibleEmail || ""),
      ])
    ).join("; ")
    setCompFinancialEmail(mergedFinEmails)
    setCompPhone(c.phone || c.telefone || "")
    setCompContactPerson(c.contactPerson || c.contato || "")
    setCompRequesters(
      Array.isArray(c.requesters)
        ? c.requesters.map((r: any) => ({
            id: r.id,
            name: String(r.name || ""),
            phone: String(r.phone || r.whatsapp || ""),
            email: String(r.email || ""),
            role: String(r.role || r.department || ""),
            isDefault: Boolean(r.isDefault),
          }))
        : (c.contactPerson
            ? [{ name: String(c.contactPerson), phone: String(c.phone || c.telefone || ""), email: String(c.email || ""), role: "", isDefault: true }]
            : [])
    )
    setCompAllowsDirectReservations(!isInvOnly)
    setCompBillingEnabled(hasBill)
    setCompDefaultPaymentMode(compPayMode)
    setCompBillingTerms(hasBill ? (c.billingTerms || c.condicaoFaturamento || `${c.defaultBoletoTermDays ?? 30} dias`) : "")
    setCompNotes(c.notes || c.observacoes || "")
    setCompCep(c.cep || "")
    setCompAddress(c.address || c.logradouro || c.endereco || "")
    setCompNumber(c.number || c.numero || "")
    setCompComplement(c.complement || c.complemento || "")
    setCompNeighborhood(c.neighborhood || c.bairro || "")
    setCompCity(c.city || c.cidade || c.municipio || "Campos dos Goytacazes")
    setCompState(c.state || c.uf || c.estado || "RJ")
    setCompIbgeCode(c.ibgeCode || c.codigoMunicipio || c.codigoIbge || "3301009")
    setCompBoletoTermDays(String(c.defaultBoletoTermDays ?? 30))
    setCompBoletoConsumptionMode(
      c.defaultBoletoConsumptionMode === "not_billed"
        ? "not_billed"
        : c.defaultBoletoConsumptionMode === "separate" || c.defaultBoletoConsumptionMode === "separate_boletos"
        ? "separate"
        : "single"
    )
    setCompConsumptionSamePayer(c.defaultConsumptionSamePayerAndDue !== false)
    setCompConsumptionPayerType(c.defaultConsumptionPayerType === "company" ? "company" : "guest")
    setCompConsumptionTermDays(String(c.defaultConsumptionTermDays ?? 15))
    setCompFinRespName(fr.name || "")
    setCompFinRespEmail(mergedFinEmails)
    const mergedFinPhones = parsePhoneListUI(
      [c.financialPhones, fr.phone, c.financialResponsiblePhone].filter(Boolean).join("; ")
    )
    setCompFinRespPhone(mergedFinPhones[0] || "")
    setCompFinancialPhonesList(mergedFinPhones.length > 0 ? mergedFinPhones : [""])
    const dr = c.defaultBillingRecipients || {}
    const hasPrivacy = Boolean(c.defaultHideFinancialForGuest || c.hideFinancialForGuest || c.nfHideFromGuest)
    setCompHideFinancialForGuest(hasPrivacy)
    setCompAutoEmitInvoice(Boolean(c.autoEmitInvoice))
    setCompRecGuest(hasPrivacy ? false : Boolean(dr.guest))
    setCompRecRequester(dr.requester !== false)
    setCompRecCompany(dr.company !== false)
    setCompRecFinResp(dr.financialResponsible !== false)
    setCompHasFixedRate(Boolean(c.hasFixedRate))
    const resolvedMode = resolveEntityFixedRateMode(c)
    setCompFixedRateMode(resolvedMode)
    setCompFixedDailyRate(c.fixedDailyRate !== undefined && c.fixedDailyRate !== null ? String(c.fixedDailyRate) : "")
    setCompFixedAdditionalDailyRate(
      c.fixedAdditionalDailyRate !== undefined && c.fixedAdditionalDailyRate !== null
        ? String(c.fixedAdditionalDailyRate)
        : ""
    )
    const normTiers = normalizeFixedDurationTiers(c.fixedDurationTiers)
    setCompFixedDurationTiers(
      normTiers.length > 0
        ? normTiers.map((t) => ({ minNights: String(t.minNights), rate: String(t.rate) }))
        : [
            { minNights: "1", rate: c.fixedDailyRate !== undefined && c.fixedDailyRate !== null ? String(c.fixedDailyRate) : "200" },
            { minNights: "2", rate: c.fixedAdditionalDailyRate !== undefined && c.fixedAdditionalDailyRate !== null ? String(c.fixedAdditionalDailyRate) : "190" },
          ]
    )
    setCompFixedCleaningFee(c.fixedCleaningFee !== undefined && c.fixedCleaningFee !== null ? String(c.fixedCleaningFee) : "")
    setCompFixedDailyRateDouble(c.fixedDailyRateDouble !== undefined && c.fixedDailyRateDouble !== null ? String(c.fixedDailyRateDouble) : "")
    setCompFixedBreakfastAddon(c.fixedBreakfastAddon !== undefined && c.fixedBreakfastAddon !== null ? String(c.fixedBreakfastAddon) : "")
    setCompanyModalOpen(true)
  }

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!compCorporateName.trim() || !compCnpj.trim()) return

    const compEmailCheck = validateEmailList(compFinancialEmail)
    if (!compEmailCheck.valid) {
      toast({
        title: "E-mail financeiro inválido",
        description: `Corrija: ${compEmailCheck.invalidTokens.join(", ")}. Use endereços válidos separados por ";".`,
        variant: "destructive"
      })
      return
    }
    const cleanFinPhones = parsePhoneListUI(compFinancialPhonesList.join("; "))
    const unifiedFinEmails = formatEmailList(compFinancialEmail)

    let parsedTiers: Array<{ minNights: number; rate: number }> = []
    let effectiveDailyRate: number | null = null
    let effectiveAdditionalDailyRate: number | null = null
    if (compHasFixedRate) {
      if (compFixedRateMode === "duration_tiers") {
        parsedTiers = compFixedDurationTiers
          .map((t) => ({
            minNights: Math.max(1, Math.round(Number(String(t.minNights || "").replace(",", ".")))),
            rate: Number(String(t.rate || "").replace(",", ".")),
          }))
          .filter((t) => Number.isFinite(t.minNights) && t.minNights >= 1 && Number.isFinite(t.rate) && t.rate >= 0)
          .sort((a, b) => a.minNights - b.minNights)
        if (parsedTiers.length === 0) {
          toast({
            title: "Configure ao menos uma faixa de duração",
            description: "Informe o mínimo de diárias e o valor (R$) em pelo menos uma faixa.",
            variant: "destructive",
          })
          return
        }
        effectiveDailyRate = parsedTiers[0].rate
        effectiveAdditionalDailyRate = parsedTiers.length > 1 ? parsedTiers[1].rate : parsedTiers[0].rate
      } else if (compFixedRateMode === "first_night_extra") {
        const firstVal = Number(String(compFixedDailyRate || "").replace(",", "."))
        const addVal = Number(String(compFixedAdditionalDailyRate || "").replace(",", "."))
        if (!compFixedDailyRate.trim() || !Number.isFinite(firstVal) || firstVal < 0 || !compFixedAdditionalDailyRate.trim() || !Number.isFinite(addVal) || addVal < 0) {
          toast({
            title: "Informe a 1ª diária e as demais diárias",
            description: "Preencha valores válidos para a 1ª diária e da 2ª diária em diante.",
            variant: "destructive",
          })
          return
        }
        effectiveDailyRate = firstVal
        effectiveAdditionalDailyRate = addVal
      } else {
        effectiveDailyRate = compFixedDailyRate.trim() !== "" ? Number(compFixedDailyRate.replace(",", ".")) : null
        effectiveAdditionalDailyRate = null
      }
    }

    const cleanedRequesters = compRequesters
      .map(r => ({
        ...(r.id ? { id: r.id } : {}),
        name: r.name.trim(),
        phone: r.phone.trim(),
        email: formatEmailList(r.email) || r.email.trim(),
        role: r.role.trim(),
        isDefault: Boolean(r.isDefault),
      }))
      .filter(r => r.name.length > 0)
    for (const rq of cleanedRequesters) {
      if (rq.email) {
        const rqCheck = validateEmailList(rq.email)
        if (!rqCheck.valid) {
          toast({
            title: `E-mail do solicitante "${rq.name}" inválido`,
            description: `Corrija: ${rqCheck.invalidTokens.join(", ")}. Use endereços válidos separados por ";".`,
            variant: "destructive"
          })
          return
        }
      }
    }

    setSavingCompany(true)
    try {
      const termDaysNum = Number(compBoletoTermDays) || 30
      const effectiveCompBilling = compAllowsDirectReservations && compDefaultPaymentMode === "faturado_boleto"
      const primaryReqObj = cleanedRequesters.find(r => r.isDefault) || cleanedRequesters[0] || null
      const payload = {
        corporateName: compCorporateName.trim(),
        razaoSocial: compCorporateName.trim(),
        tradeName: compTradeName.trim() || compCorporateName.trim(),
        nomeFantasia: compTradeName.trim() || compCorporateName.trim(),
        cnpj: compCnpj.trim(),
        stateRegistration: compStateReg.trim(),
        municipalRegistration: compMunReg.trim(),
        financialEmail: unifiedFinEmails,
        financialPhones: cleanFinPhones.join("; "),
        phone: compPhone.trim() || primaryReqObj?.phone || "",
        contactPerson: primaryReqObj?.name || compContactPerson.trim(),
        requesters: cleanedRequesters,
        companyRole: compAllowsDirectReservations ? "booking_partner" : "invoice_only",
        allowsDirectReservations: compAllowsDirectReservations,
        isInvoiceOnly: !compAllowsDirectReservations,
        defaultPaymentMode: compAllowsDirectReservations ? compDefaultPaymentMode : "pix_antecipado",
        billingEnabled: effectiveCompBilling,
        billingTerms: effectiveCompBilling ? (compBillingTerms.trim() || `${termDaysNum} dias`) : "",
        hasFixedRate: Boolean(compHasFixedRate),
        fixedRateMode: compHasFixedRate ? compFixedRateMode : "flat",
        fixedDailyRate: compHasFixedRate ? effectiveDailyRate : null,
        fixedAdditionalDailyRate: compHasFixedRate ? effectiveAdditionalDailyRate : null,
        fixedDurationTiers: compHasFixedRate && compFixedRateMode === "duration_tiers" ? parsedTiers : [],
        fixedCleaningFee: compHasFixedRate ? (compFixedCleaningFee.trim() !== "" ? Number(compFixedCleaningFee.replace(",", ".")) : 0) : null,
        fixedDailyRateDouble: compHasFixedRate && compFixedDailyRateDouble.trim() !== "" ? Number(compFixedDailyRateDouble.replace(",", ".")) : null,
        fixedBreakfastAddon: compHasFixedRate && compFixedBreakfastAddon.trim() !== "" ? Number(compFixedBreakfastAddon.replace(",", ".")) : null,
        notes: compNotes.trim(),
        cep: compCep.trim().replace(/\D/g, ""),
        address: compAddress.trim(),
        logradouro: compAddress.trim(),
        number: compNumber.trim(),
        numero: compNumber.trim(),
        complement: compComplement.trim(),
        complemento: compComplement.trim(),
        neighborhood: compNeighborhood.trim(),
        bairro: compNeighborhood.trim(),
        city: compCity.trim(),
        cidade: compCity.trim(),
        state: compState.trim().toUpperCase(),
        uf: compState.trim().toUpperCase(),
        ibgeCode: compIbgeCode.trim() || "3301009",
        codigoMunicipio: compIbgeCode.trim() || "3301009",
        defaultBoletoTermDays: termDaysNum,
        defaultBoletoConsumptionMode: compBoletoConsumptionMode,
        defaultConsumptionSamePayerAndDue: compBoletoConsumptionMode === "separate" ? compConsumptionSamePayer : true,
        defaultConsumptionPayerType: compBoletoConsumptionMode === "separate" && !compConsumptionSamePayer ? compConsumptionPayerType : "company",
        defaultConsumptionTermDays: Number(compConsumptionTermDays) || termDaysNum,
        financialResponsible: {
          name: compFinRespName.trim(),
          email: unifiedFinEmails,
          phone: cleanFinPhones[0] || ""
        },
        defaultHideFinancialForGuest: compHideFinancialForGuest,
        hideFinancialForGuest: compHideFinancialForGuest,
        nfHideFromGuest: compHideFinancialForGuest,
        autoEmitInvoice: compAutoEmitInvoice,
        defaultAutoEmitInvoice: compAutoEmitInvoice,
        defaultBillingRecipients: {
          guest: compHideFinancialForGuest ? false : compRecGuest,
          requester: compRecRequester,
          company: compRecCompany,
          financialResponsible: compRecFinResp,
          sendEmail: true,
          sendWhatsApp: true
        }
      }

      const res = editingCompany
        ? await fetch(`/api/companies/${editingCompany.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
        : await fetch("/api/companies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        toast({
          title: "Erro ao salvar empresa",
          description: errData.error || "Verifique os dados informados.",
          variant: "destructive"
        })
        return
      }
      setCompanyModalOpen(false)
      fetchCompanies()
      if (editingCompany && activeCompanyDetail?.id === editingCompany.id) {
        handleOpenCompanyDetail(editingCompany)
      }
    } finally {
      setSavingCompany(false)
    }
  }

  const handleOpenCompanyDetail = async (c: any) => {
    setLoadingCompanyDetail(true)
    setCompanyDetailModalOpen(true)
    setDetailNewReqName("")
    setDetailNewReqPhone("")
    setDetailNewReqEmail("")
    setDetailNewReqRole("")
    try {
      const res = await fetch(`/api/companies/${c.id}`, { credentials: "include" })
      const data = await res.json()
      setActiveCompanyDetail(data)
    } finally {
      setLoadingCompanyDetail(false)
    }
  }

  const handleAddDetailCompanyRequester = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeCompanyDetail?.id || !detailNewReqName.trim()) return
    const rawMail = detailNewReqEmail.trim()
    if (rawMail) {
      const check = validateEmailList(rawMail)
      if (!check.valid) {
        toast({
          title: "E-mail do solicitante inválido",
          description: `Corrija: ${check.invalidTokens.join(", ")}.`,
          variant: "destructive"
        })
        return
      }
    }
    setSavingDetailReq(true)
    try {
      const res = await fetch(`/api/companies/${activeCompanyDetail.id}/requesters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: detailNewReqName.trim(),
          phone: detailNewReqPhone.trim(),
          email: formatEmailList(rawMail) || rawMail,
          role: detailNewReqRole.trim(),
        }),
        credentials: "include"
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: "Erro ao adicionar solicitante", description: json.error || "Verifique os dados.", variant: "destructive" })
        return
      }
      setDetailNewReqName("")
      setDetailNewReqPhone("")
      setDetailNewReqEmail("")
      setDetailNewReqRole("")
      toast({ title: "Solicitante adicionado!", description: `${json.requester?.name || "Funcionário"} salvo na empresa.` })
      fetchCompanies()
      handleOpenCompanyDetail(activeCompanyDetail)
    } finally {
      setSavingDetailReq(false)
    }
  }

  const handleDeleteDetailCompanyRequester = async (reqId: string, reqName: string) => {
    if (!activeCompanyDetail?.id) return
    const res = await fetch(`/api/companies/${activeCompanyDetail.id}/requesters/${encodeURIComponent(reqId)}`, {
      method: "DELETE",
      credentials: "include"
    })
    if (res.ok) {
      toast({ title: "Solicitante removido", description: `${reqName} foi removido(a) da lista da empresa.` })
      fetchCompanies()
      handleOpenCompanyDetail(activeCompanyDetail)
    }
  }

  const handleSendCentralToRequester = async (rq: any) => {
    if (!activeCompanyDetail?.id) return
    const phone = String(rq.phone || rq.whatsapp || "").trim()
    const email = String(rq.email || "").trim()
    if (!phone && !email) {
      toast({
        title: "Sem WhatsApp ou e-mail cadastrado",
        description: `Cadastre o WhatsApp ou e-mail de ${rq.name} para enviar o link da Central da Empresa.`,
        variant: "destructive",
      })
      return
    }
    const key = String(rq.id || rq.name)
    setSendingCentralToReqId(key)
    try {
      const res = await fetch("/api/admin/financial-hub-link/send", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "company",
          companyId: activeCompanyDetail.id,
          label: activeCompanyDetail.tradeName || activeCompanyDetail.corporateName,
          document: activeCompanyDetail.cnpj || "",
          recipientName: rq.name,
          targetPhone: phone,
          targetEmail: email,
          sendWhatsapp: Boolean(phone),
          sendEmail: Boolean(email),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || "Falha ao enviar acesso à Central.")
      toast({
        title: `Acesso à Central enviado para ${rq.name}!`,
        description:
          [
            json.whatsappSent ? "WhatsApp enviado" : null,
            json.emailSent ? "E-mail enviado" : null,
          ]
            .filter(Boolean)
            .join(" • ") || "Link da Central da Empresa gerado com sucesso.",
      })
    } catch (err: any) {
      toast({
        title: "Erro ao enviar Central",
        description: err?.message || "Não foi possível disparar o link.",
        variant: "destructive",
      })
    } finally {
      setSendingCentralToReqId(null)
    }
  }

  // ── Agências de Viagens (B2B): Busca CNPJ/CEP, CRUD e Visão 360º ──────────
  const handleLookupAgencyCep = async (cepVal: string) => {
    const clean = cepVal.replace(/\D/g, "")
    if (clean.length === 8) {
      setLoadingAgencyCep(true)
      try {
        const res = await fetch(`/api/invoices/lookup-cep/${clean}`)
        if (res.ok) {
          const data = await res.json()
          if (data.logradouro) setAgencyAddress(data.logradouro)
          if (data.bairro) setAgencyNeighborhood(data.bairro)
          if (data.cidade || data.localidade || data.municipio) setAgencyCity(data.cidade || data.localidade || data.municipio)
          if (data.uf) setAgencyState(data.uf)
          if (data.ibge || data.ibgeCode || data.codigoMunicipio) setAgencyIbgeCode(data.ibge || data.ibgeCode || data.codigoMunicipio)
        }
      } catch {}
      finally {
        setLoadingAgencyCep(false)
      }
    }
  }

  const handleLookupAgencyCnpj = async (val: string) => {
    const clean = val.replace(/\D/g, "")
    if (clean.length === 14) {
      setLoadingAgencyCnpj(true)
      try {
        const res = await fetch(`/api/nfse/lookup-cnpj/${clean}`)
        if (res.ok) {
          const data = await res.json()
          if (data.razaoSocial) setAgencyCorporateName(data.razaoSocial)
          if (data.nomeFantasia) setAgencyTradeName(data.nomeFantasia)
          if (data.email) {
            const normalized = formatEmailList(data.email)
            setAgencyFinancialEmail(normalized || String(data.email).trim())
          }
          if (data.telefone) setAgencyPhone(data.telefone)
          if (data.cep) setAgencyCep(data.cep)
          if (data.logradouro) setAgencyAddress(data.logradouro)
          if (data.numero) setAgencyNumber(data.numero)
          if (data.complemento) setAgencyComplement(data.complemento)
          if (data.bairro) setAgencyNeighborhood(data.bairro)
          if (data.cidade || data.municipio) setAgencyCity(data.cidade || data.municipio)
          if (data.uf) setAgencyState(data.uf)
          if (data.ibgeCode || data.codigoMunicipio || data.codigoIbge) setAgencyIbgeCode(data.ibgeCode || data.codigoMunicipio || data.codigoIbge)
        }
      } catch {}
      finally {
        setLoadingAgencyCnpj(false)
      }
    }
  }

  const handleOpenNewAgency = () => {
    setEditingAgency(null)
    setAgencyCorporateName("")
    setAgencyTradeName("")
    setAgencyCnpj("")
    setAgencyStateReg("")
    setAgencyMunReg("")
    setAgencyFinancialEmail("")
    setAgencyPhone("")
    setAgencyContactPerson("")
    setAgencyBillingTerms("Cartão Virtual VCN / 15 dias")
    setAgencyDefaultRatePolicy("COMISSIONADA")
    setAgencyDefaultCommissionPct(12)
    setAgencyDefaultInvoiceRecipient("company")
    setAgencyCep("")
    setAgencyAddress("")
    setAgencyNumber("")
    setAgencyComplement("")
    setAgencyNeighborhood("")
    setAgencyCity("São Paulo")
    setAgencyState("SP")
    setAgencyIbgeCode("3550308")
    setAgencyNotes("")
    setAgencyPosUnits([{ name: "Corporativo Nacional", email: "", phone: "" }])
    setAgencyAgents([])
    setAgencyBoletoTermDays("15")
    setAgencyBoletoConsumptionMode("not_billed")
    setAgencyFinRespName("")
    setAgencyFinRespEmail("")
    setAgencyFinRespPhone("")
    setAgencyRecGuest(false)
    setAgencyRecRequester(true)
    setAgencyRecCompany(true)
    setAgencyRecFinResp(true)
    setAgencyModalOpen(true)
  }

  const handleEditAgency = (ag: any) => {
    setEditingAgency(ag)
    setAgencyCorporateName(ag.corporateName || ag.razaoSocial || "")
    setAgencyTradeName(ag.tradeName || ag.nomeFantasia || "")
    setAgencyCnpj(ag.cnpj || "")
    setAgencyStateReg(ag.stateRegistration || "")
    setAgencyMunReg(ag.municipalRegistration || "")
    const rawAgEmail = ag.financialEmail || ag.emailFinanceiro || ""
    setAgencyFinancialEmail(formatEmailList(rawAgEmail) || rawAgEmail)
    setAgencyPhone(ag.phone || "")
    setAgencyContactPerson(ag.contactPerson || "")
    setAgencyBillingTerms(ag.billingTerms || "Cartão Virtual VCN / 15 dias")
    setAgencyDefaultRatePolicy(ag.defaultRatePolicy === "NET" ? "NET" : "COMISSIONADA")
    setAgencyDefaultCommissionPct(ag.defaultRatePolicy === "NET" ? 0 : Number(ag.defaultCommissionPct ?? 12))
    setAgencyDefaultInvoiceRecipient(ag.defaultInvoiceRecipient || "company")
    setAgencyCep(ag.cep || "")
    setAgencyAddress(ag.address || ag.logradouro || "")
    setAgencyNumber(ag.number || ag.numero || "")
    setAgencyComplement(ag.complement || ag.complemento || "")
    setAgencyNeighborhood(ag.neighborhood || ag.bairro || "")
    setAgencyCity(ag.city || ag.cidade || "São Paulo")
    setAgencyState(ag.state || ag.uf || "SP")
    setAgencyIbgeCode(ag.ibgeCode || ag.codigoMunicipio || "3550308")
    setAgencyNotes(ag.notes || "")
    setAgencyPosUnits(Array.isArray(ag.posUnits) ? ag.posUnits.map((u: any) => ({ name: u.name || "", email: u.email || "", phone: u.phone || "" })) : [])
    setAgencyAgents(Array.isArray(ag.agents) ? ag.agents.map((a: any) => ({ name: a.name || "", email: a.email || "", phone: a.phone || "", posUnit: a.posUnit || "" })) : [])
    setAgencyBoletoTermDays(String(ag.defaultBoletoTermDays ?? 15))
    setAgencyBoletoConsumptionMode(
      ag.defaultBoletoConsumptionMode === "not_billed"
        ? "not_billed"
        : ag.defaultBoletoConsumptionMode === "separate" || ag.defaultBoletoConsumptionMode === "separate_boletos"
        ? "separate"
        : "single"
    )
    const fr = ag.financialResponsible || {}
    setAgencyFinRespName(fr.name || "")
    const rawAgFrEmail = fr.email || ag.financialResponsibleEmail || ""
    setAgencyFinRespEmail(formatEmailList(rawAgFrEmail) || rawAgFrEmail)
    setAgencyFinRespPhone(fr.phone || "")
    const dr = ag.defaultBillingRecipients || {}
    setAgencyRecGuest(Boolean(dr.guest))
    setAgencyRecRequester(dr.requester !== false)
    setAgencyRecCompany(dr.company !== false)
    setAgencyRecFinResp(dr.financialResponsible !== false)
    setAgencyModalOpen(true)
  }

  const handleSaveAgency = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!agencyCorporateName.trim() || !agencyCnpj.trim()) return

    const agEmailCheck = validateEmailList(agencyFinancialEmail)
    if (!agEmailCheck.valid) {
      toast({
        title: "E-mail financeiro da agência inválido",
        description: `Corrija: ${agEmailCheck.invalidTokens.join(", ")}. Use endereços válidos separados por ";".`,
        variant: "destructive"
      })
      return
    }
    const agFrEmailCheck = validateEmailList(agencyFinRespEmail)
    if (!agFrEmailCheck.valid) {
      toast({
        title: "E-mail do Responsável Financeiro inválido",
        description: `Corrija: ${agFrEmailCheck.invalidTokens.join(", ")}. Use endereços válidos separados por ";".`,
        variant: "destructive"
      })
      return
    }

    setSavingAgency(true)
    try {
      const payload = {
        corporateName: agencyCorporateName.trim(),
        razaoSocial: agencyCorporateName.trim(),
        tradeName: agencyTradeName.trim() || agencyCorporateName.trim(),
        nomeFantasia: agencyTradeName.trim() || agencyCorporateName.trim(),
        cnpj: agencyCnpj.trim(),
        stateRegistration: agencyStateReg.trim(),
        municipalRegistration: agencyMunReg.trim(),
        financialEmail: formatEmailList(agencyFinancialEmail),
        phone: agencyPhone.trim(),
        contactPerson: agencyContactPerson.trim(),
        billingTerms: agencyBillingTerms.trim(),
        defaultRatePolicy: agencyDefaultRatePolicy,
        defaultCommissionPct: agencyDefaultRatePolicy === "NET" ? 0 : Number(agencyDefaultCommissionPct || 12),
        defaultInvoiceRecipient: agencyDefaultInvoiceRecipient,
        cep: agencyCep.trim().replace(/\D/g, ""),
        address: agencyAddress.trim(),
        logradouro: agencyAddress.trim(),
        number: agencyNumber.trim(),
        numero: agencyNumber.trim(),
        complement: agencyComplement.trim(),
        complemento: agencyComplement.trim(),
        neighborhood: agencyNeighborhood.trim(),
        bairro: agencyNeighborhood.trim(),
        city: agencyCity.trim(),
        cidade: agencyCity.trim(),
        state: agencyState.trim().toUpperCase(),
        uf: agencyState.trim().toUpperCase(),
        ibgeCode: agencyIbgeCode.trim() || "3550308",
        codigoMunicipio: agencyIbgeCode.trim() || "3550308",
        notes: agencyNotes.trim(),
        posUnits: agencyPosUnits.filter(u => u.name.trim()),
        agents: agencyAgents.filter(a => a.name.trim() || a.email.trim()),
        defaultBoletoTermDays: Number(agencyBoletoTermDays) || 15,
        defaultBoletoConsumptionMode: agencyBoletoConsumptionMode,
        financialResponsible: {
          name: agencyFinRespName.trim(),
          email: formatEmailList(agencyFinRespEmail),
          phone: agencyFinRespPhone.trim()
        },
        defaultBillingRecipients: {
          guest: agencyRecGuest,
          requester: agencyRecRequester,
          company: agencyRecCompany,
          financialResponsible: agencyRecFinResp,
          sendEmail: true,
          sendWhatsApp: true
        }
      }

      const res = editingAgency
        ? await fetch(`/api/agencies/${editingAgency.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
        : await fetch("/api/agencies", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            credentials: "include"
          })
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        toast({
          title: "Erro ao salvar agência",
          description: errData.error || "Verifique os dados informados.",
          variant: "destructive"
        })
        return
      }
      setAgencyModalOpen(false)
      fetchAgencies()
      if (editingAgency && activeAgencyDetail?.id === editingAgency.id) {
        handleOpenAgencyDetail(editingAgency)
      }
    } finally {
      setSavingAgency(false)
    }
  }

  const handleOpenAgencyDetail = async (ag: any) => {
    setLoadingAgencyDetail(true)
    setAgencyDetailModalOpen(true)
    try {
      const res = await fetch(`/api/agencies/${ag.id}`, { credentials: "include" })
      const data = await res.json()
      setActiveAgencyDetail(data)
    } finally {
      setLoadingAgencyDetail(false)
    }
  }

  // ── Central de WhatsApp com Templates Prontos ──────────────────────────────
  const buildCrmTemplateData = (type: "welcome" | "room_ready" | "review" | "pix" | "invoice", guest: any) => {
    const cleanPhone = (guest?.phone || "").replace(/\D/g, "")
    const phoneWithDDI = cleanPhone ? (cleanPhone.startsWith("55") ? cleanPhone : `55${cleanPhone}`) : ""
    const fullName = guest?.fullName || guest?.name || "Hóspede"
    const firstName = fullName.split(" ")[0]

    let msg = ""
    let label = "Mensagem CRM"
    switch (type) {
      case "welcome":
        msg = `Olá, ${firstName}! Tudo bem? Seja muito bem-vindo ao CorpFlats. Para agilizar sua entrada na portaria, preencha seu pré-check-in rápido aqui: https://corpflats.com.br/pre-checkin`
        label = "Boas-vindas + Pré-Check-in"
        break
      case "room_ready":
        msg = `Olá, ${firstName}! Boas notícias: o seu flat já está 100% limpo, higienizado e liberado para entrada antecipada. Tenha uma excelente estadia!`
        label = "Flat Liberado"
        break
      case "review":
        msg = `Olá, *${firstName}*! ⭐\nAgradecemos imensamente pela sua estadia no *CorpFlats*. Sua opinião é muito importante para nós!\n\nPoderia nos avaliar no Google com 5 estrelas? Leva apenas 30 segundos. Muito obrigado e até a próxima! 🙏\n\nhttps://search.google.com/local/writereview?placeid=ChIJV6u4FRTVvQARAKQO7n-p-BA`
        label = "Avaliação Google"
        break
      case "pix":
        msg = `Olá, ${firstName}! Segue a chave PIX oficial do CorpFlats (CNPJ): 47.964.813/0001-65 (Rental Miller's LTDA). Assim que efetuar o pagamento, nos envie o comprovante por aqui. Obrigado!`
        label = "Chave PIX Oficial"
        break
      case "invoice":
        msg = `Olá, ${firstName}! Sua Nota Fiscal de Serviço (NFS-e) relativa à sua hospedagem no CorpFlats foi emitida com sucesso pela Prefeitura de Campos. Qualquer dúvida estamos à disposição!`
        label = "Aviso de NFS-e"
        break
    }
    return { phoneWithDDI, fullName, msg, label }
  }

  const handleSendWhatsAppTemplate = async (type: "welcome" | "room_ready" | "review" | "pix" | "invoice", guest: any) => {
    if (!guest?.phone) {
      toast({
        title: "Sem telefone cadastrado",
        description: "Este hóspede não possui telefone cadastrado.",
        variant: "destructive"
      })
      return
    }
    const { phoneWithDDI, fullName, msg, label } = buildCrmTemplateData(type, guest)

    await sendDirectZapiWithFallback({
      phone: phoneWithDDI,
      message: msg,
      recipientName: fullName,
      triggerEvent: `crm_${type}`,
      label,
      toast
    })
  }

  // Exportar Base de Contatos em CSV
  const handleExportCsv = () => {
    window.open("/api/pms/guests/export/csv", "_blank")
  }

  const indexedCrmGuests = useMemo(() => buildIndexedCrmGuests(guests), [guests])

  // Filtragem de Hóspedes (insensível a acentos, suporta nomes do meio e múltiplos campos)
  const filteredGuests = useMemo(() => {
    const trimmedSearch = search.trim()
    const baseCandidates = trimmedSearch
      ? searchIndexedCrmList(indexedCrmGuests, trimmedSearch, true, undefined, true)
      : guests

    return baseCandidates.filter(g => {
      if (selectedTagFilter === "all") return true
      if (selectedTagFilter === "ota_only") {
        const chs = Array.isArray(g.channelsUsed) ? g.channelsUsed.map((c: string) => String(c || "").toLowerCase()) : []
        const hasOta = chs.some((c: string) => c.includes("booking") || c.includes("airbnb") || c.includes("expedia") || c.includes("decolar") || c.includes("ota"))
        const hasDirect = chs.some((c: string) => c.includes("site") || c.includes("diret") || c.includes("whats") || c.includes("balc"))
        return Boolean(g.isOtaOriginOnly || (g.tags || []).includes("Origem OTA") || (hasOta && !hasDirect))
      }
      if (selectedTagFilter === "vip") return (g.tags || []).includes("VIP")
      if (selectedTagFilter === "recurrent") return (g.tags || []).includes("Recorrente")
      if (selectedTagFilter === "corporate") return Boolean(g.companyId || (g.tags || []).includes("Corporativo"))
      if (selectedTagFilter === "pet") return Boolean(g.hasPet || (g.tags || []).includes("Pet"))
      if (selectedTagFilter === "nespresso") return (g.tags || []).includes("Consumidor Nespresso")
      if (selectedTagFilter === "cerveja") return (g.tags || []).includes("Apreciador Cerveja")
      if (selectedTagFilter === "snacks") return (g.tags || []).includes("Prefere Snacks")
      if (selectedTagFilter === "alto_consumo") return (g.tags || []).includes("Consumo Alto")

      return true
    })
  }, [guests, indexedCrmGuests, search, selectedTagFilter])

  // Filtragem de Empresas
  const filteredCompanies = useMemo(() => {
    const rawTrimmed = search.trim()
    if (!rawTrimmed) return companies
    const termNorm = normalizeCrmSearchText(rawTrimmed)
    const tokens = termNorm ? termNorm.split(" ").filter(Boolean) : []
    const digits = rawTrimmed.replace(/\D/g, "")
    const rawLower = rawTrimmed.toLowerCase()
    return companies.filter(c => {
      const reqStr = (Array.isArray(c.requesters) ? c.requesters : [])
        .map((rq: any) => `${rq.name || ""} ${rq.role || ""} ${rq.email || ""} ${rq.phone || ""}`)
        .join(" ")
      const hayNorm = normalizeCrmSearchText(
        `${c.corporateName || ""} ${c.razaoSocial || ""} ${c.tradeName || ""} ${c.nomeFantasia || ""} ${c.contactPerson || ""} ${reqStr}`
      )
      const cnpjDigits = String(c.cnpj || "").replace(/\D/g, "")
      const reqPhonesDigits = (Array.isArray(c.requesters) ? c.requesters : [])
        .map((rq: any) => String(rq.phone || "").replace(/\D/g, ""))
        .join(" ")
      const emailHay = `${c.financialEmail || c.emailFinanceiro || ""} ${c.financialResponsible?.email || c.financialResponsibleEmail || ""} ${reqStr}`.toLowerCase()
      return (
        (termNorm && (hayNorm.includes(termNorm) || (tokens.length > 1 && tokens.every(t => hayNorm.includes(t))))) ||
        (digits.length >= 2 && (cnpjDigits.includes(digits) || reqPhonesDigits.includes(digits))) ||
        emailHay.includes(rawLower)
      )
    })
  }, [companies, search])

  // Filtragem de Agências B2B
  const filteredAgencies = useMemo(() => {
    const rawTrimmed = search.trim()
    if (!rawTrimmed) return agencies
    const termNorm = normalizeCrmSearchText(rawTrimmed)
    const tokens = termNorm ? termNorm.split(" ").filter(Boolean) : []
    const digits = rawTrimmed.replace(/\D/g, "")
    const rawLower = rawTrimmed.toLowerCase()
    return agencies.filter(a => {
      const posStr = (a.posUnits || []).map((u: any) => `${u.name || ""} ${u.email || ""}`).join(" ")
      const agentsStr = (a.agents || []).map((ag: any) => `${ag.name || ""} ${ag.email || ""}`).join(" ")
      const hayNorm = normalizeCrmSearchText(
        `${a.corporateName || ""} ${a.tradeName || ""} ${a.contactPerson || ""} ${posStr} ${agentsStr}`
      )
      const cnpjDigits = String(a.cnpj || "").replace(/\D/g, "")
      const emailHay = `${a.financialEmail || ""} ${a.financialResponsible?.email || a.financialResponsibleEmail || ""} ${posStr} ${agentsStr}`.toLowerCase()
      return (
        (termNorm && (hayNorm.includes(termNorm) || (tokens.length > 1 && tokens.every(t => hayNorm.includes(t))))) ||
        (digits.length >= 2 && cnpjDigits.includes(digits)) ||
        emailHay.includes(rawLower)
      )
    })
  }, [agencies, search])

  // Estatísticas do CRM
  const totalGuests = guests.length
  const totalLtv = useMemo(() => guests.reduce((acc, g) => acc + (g.totalSpent || 0), 0), [guests])
  const vipCount = useMemo(() => guests.filter(g => (g.tags || []).includes("VIP")).length, [guests])
  const customerMatchCounts = useMemo(() => {
    const withContact = guests.filter(g => Boolean((g.email || "").trim() || (g.phone || "").trim()))
    const otaOnly = withContact.filter(g => {
      const chs = Array.isArray(g.channelsUsed) ? g.channelsUsed.map((c: string) => String(c || "").toLowerCase()) : []
      const hasOta = chs.some((c: string) => c.includes("booking") || c.includes("airbnb") || c.includes("expedia") || c.includes("decolar") || c.includes("ota"))
      const hasDirect = chs.some((c: string) => c.includes("site") || c.includes("diret") || c.includes("whats") || c.includes("balc"))
      return Boolean(g.isOtaOriginOnly || (g.tags || []).includes("Origem OTA") || (hasOta && !hasDirect))
    }).length
    const corporate = withContact.filter(g => Boolean(g.companyId || g.companyName || (g.tags || []).includes("Corporativo"))).length
    const vipLtv = withContact.filter(g => Boolean((g.tags || []).includes("VIP") || (g.tags || []).includes("Recorrente") || Number(g.totalSpent || 0) >= 800 || Number(g.totalStays || 0) >= 2)).length
    return {
      all: withContact.length,
      ota_only: otaOnly,
      corporate,
      weekend_leisure: Math.max(0, withContact.length - corporate),
      vip_ltv: vipLtv,
    }
  }, [guests])
  const totalCompanies = companies.length
  const totalAgencies = agencies.length

  if (!loadingUser && user?.role !== "admin" && user?.role !== "dev") {
    return <Shell><AccessDenied /></Shell>
  }

  const isCrmModalOpen =
    detailModalOpen ||
    guestModalOpen ||
    companyModalOpen ||
    agencyModalOpen ||
    companyDetailModalOpen ||
    agencyDetailModalOpen ||
    Boolean(lightboxMedia) ||
    Boolean(pdfViewer) ||
    deleteDialogOpen ||
    deleteCompanyDialogOpen ||
    googleContactsModalOpen ||
    customerMatchModalOpen

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-6 space-y-5 sm:space-y-6 pb-20 max-w-7xl mx-auto">
        <FrozenSlot
          freeze={isCrmModalOpen}
          deps={[
            activeTab,
            loading,
            loadingAnalytics,
            analyticsData,
            search,
            selectedTagFilter,
            guests,
            companies,
            agencies,
            filteredGuests,
            filteredCompanies,
            filteredAgencies,
            totalLtv,
            vipCount,
            googleStatus,
            syncingAllGoogle,
            syncingGuestId,
          ]}
          render={() => (
            <>
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card border border-border p-4 sm:p-5 rounded-3xl shadow-sm min-w-0">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Users className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-black text-foreground flex flex-wrap items-center gap-2 leading-tight">
                <span>CRM 360º • Hóspedes, Empresas & Agências B2B</span>
                <Badge className="bg-primary/20 text-primary hover:bg-primary/30 border-0 text-[10px]">
                  LTV & Histórico Unificado
                </Badge>
              </h1>
              <p className="text-xs text-muted-foreground">
                Gestão de relacionamento PF, empresas clientes PJ e agências corporativas B2B (unidades POS, emissores e comissões)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setGoogleContactsModalOpen(true)
                fetchGoogleContactsStatus()
              }}
              className={`h-10 px-3.5 rounded-2xl text-xs font-bold gap-1.5 ${
                googleStatus?.tokenExpired || googleStatus?.needsReconnect
                  ? "border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300"
                  : "border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {googleStatus?.tokenExpired || googleStatus?.needsReconnect ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>Google Contatos (Caller ID)</span>
              {googleStatus?.tokenExpired || googleStatus?.needsReconnect ? (
                <Badge className="bg-amber-600 text-white text-[9px] px-1.5 py-0 h-4">Reconectar</Badge>
              ) : googleStatus?.connected ? (
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              ) : null}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setCustomerMatchModalOpen(true)}
              className="h-10 px-3.5 rounded-2xl text-xs font-bold gap-1.5 border-sky-500/40 bg-sky-500/5 hover:bg-sky-500/15 text-sky-700 dark:text-sky-300"
            >
              <Target className="w-3.5 h-3.5 text-sky-600" />
              <span>Exportar p/ Ads (Customer Match)</span>
            </Button>

            <Button 
              variant="outline"
              size="sm" 
              onClick={handleExportCsv}
              className="h-10 px-3.5 rounded-2xl text-xs font-bold gap-1.5 border-border"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar Base (CSV)</span>
            </Button>

            {activeTab === "guests" ? (
              <Button 
                onClick={handleOpenNewGuest} 
                size="sm" 
                className="h-10 px-4 rounded-2xl font-black text-xs gap-1.5 bg-primary text-primary-foreground shadow-sm"
              >
                <Plus className="w-4 h-4" />
                <span>Novo Hóspede (PF)</span>
              </Button>
            ) : activeTab === "companies" ? (
              <Button 
                onClick={handleOpenNewCompany} 
                size="sm" 
                className="h-10 px-4 rounded-2xl font-black text-xs gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"
              >
                <Building2 className="w-4 h-4" />
                <span>Nova Empresa (PJ)</span>
              </Button>
            ) : activeTab === "agencies" ? (
              <Button 
                onClick={handleOpenNewAgency} 
                size="sm" 
                className="h-10 px-4 rounded-2xl font-black text-xs gap-1.5 bg-violet-600 hover:bg-violet-700 text-white shadow-sm"
              >
                <Building className="w-4 h-4" />
                <span>Nova Agência B2B</span>
              </Button>
            ) : (
              <Button 
                onClick={fetchAnalytics} 
                variant="outline"
                size="sm" 
                className="h-10 px-4 rounded-2xl font-black text-xs gap-1.5 border-border shadow-sm"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalytics ? "animate-spin" : ""}`} />
                <span>Atualizar Analytics</span>
              </Button>
            )}
          </div>
        </div>

        {/* ── CARDS DE MÉTRICAS CRM & LTV ── */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
          <Card className="rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Hóspedes PF</div>
                <div className="text-xl font-black text-foreground">{totalGuests}</div>
              </div>
            </div>
          </Card>

          <Card className="rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                <DollarSign className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">LTV Total Gerado</div>
                <div className="text-xl font-black text-emerald-600">R$ {totalLtv.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
              </div>
            </div>
          </Card>

          <Card className="rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0">
                <Star className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold text-amber-600 uppercase tracking-wider">VIPs & Frequentes</div>
                <div className="text-xl font-black text-amber-600">{vipCount}</div>
              </div>
            </div>
          </Card>

          <Card className="rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">Empresas (PJ)</div>
                <div className="text-xl font-black text-indigo-600">{totalCompanies}</div>
              </div>
            </div>
          </Card>

          <Card className="rounded-2xl border border-border p-4 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-violet-500/10 text-violet-600 flex items-center justify-center shrink-0">
                <Building className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-bold text-violet-600 uppercase tracking-wider">Agências (B2B)</div>
                <div className="text-xl font-black text-violet-600">{totalAgencies}</div>
              </div>
            </div>
          </Card>
        </div>

        {/* ── NAVEGAÇÃO PF vs PJ vs AGÊNCIAS vs ANALYTICS ── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 bg-muted/60 rounded-2xl border border-border">
          <button
            type="button"
            onClick={() => { setActiveTab("guests"); setSearch(""); }}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all ${
              activeTab === "guests"
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Users className="w-4 h-4 text-primary" />
            <span>Hóspedes PF ({totalGuests})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab("companies"); setSearch(""); }}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all ${
              activeTab === "companies"
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Building2 className="w-4 h-4 text-indigo-600" />
            <span>Empresas PJ ({totalCompanies})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab("agencies"); setSearch(""); fetchAgencies(); }}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all ${
              activeTab === "agencies"
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Building className="w-4 h-4 text-violet-600" />
            <span>Agências B2B ({totalAgencies})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab("analytics"); setSearch(""); fetchAnalytics(); }}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all ${
              activeTab === "analytics"
                ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BarChart3 className="w-4 h-4 text-amber-500" />
            <span>Analytics & Frigobar</span>
          </button>
        </div>

        {/* ── BARRA DE BUSCA E FILTRO DE TAGS ── */}
        {activeTab !== "analytics" && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card border border-border p-3 rounded-2xl">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
              <Input 
                value={search} 
                onChange={e => setSearch(e.target.value)} 
                placeholder={
                  activeTab === "guests"
                    ? "Buscar por nome, CPF, celular, e-mail, cidade ou empresa..."
                    : activeTab === "companies"
                    ? "Buscar por Razão Social, Nome Fantasia, CNPJ ou Gestor..."
                    : "Buscar por Agência (Opus, Copastur, Avipam, Tripservice), CNPJ, Unidade POS ou Emissor..."
                } 
                className="pl-9.5 text-xs h-10 rounded-xl bg-background"
              />
            </div>

            {activeTab === "guests" && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                {[
                  { id: "all", label: "Todos" },
                  { id: "ota_only", label: "🌐 Ex-OTA (Booking/Airbnb)" },
                  { id: "vip", label: "⭐ VIPs" },
                  { id: "recurrent", label: "🔁 Recorrentes" },
                  { id: "corporate", label: "🏢 Corporativo" },
                  { id: "pet", label: "🐾 Pet" },
                  { id: "nespresso", label: "☕ Nespresso" },
                  { id: "cerveja", label: "🍺 Cerveja" },
                  { id: "snacks", label: "🥨 Snacks" },
                  { id: "alto_consumo", label: "🔥 Alto Consumo" }
                ].map(f => (
                  <Button
                    key={f.id}
                    variant={selectedTagFilter === f.id ? "default" : "outline"}
                    size="sm"
                    onClick={() => setSelectedTagFilter(f.id)}
                    className="h-8.5 px-3 text-[11px] font-bold rounded-xl shrink-0"
                  >
                    {f.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── LISTAGEM DE HÓSPEDES (PF) ── */}
        {activeTab === "guests" && (
          <Card className="rounded-3xl border border-border shadow-sm overflow-hidden">
            <CardContent className="p-0">
              {loading ? (
                <div className="p-16 text-center text-xs text-muted-foreground">Carregando hóspedes e histórico...</div>
              ) : filteredGuests.length === 0 ? (
                <div className="p-16 text-center text-xs text-muted-foreground">Nenhum hóspede encontrado para os filtros aplicados.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                      <tr>
                        <th className="p-3.5">Hóspede</th>
                        <th className="p-3.5">Documento / Contato</th>
                        <th className="p-3.5">Cidade / Empresa</th>
                        <th className="p-3.5">LTV (Total Gasto)</th>
                        <th className="p-3.5">Estadias / Flat Mais Frequente</th>
                        <th className="p-3.5">Tags</th>
                        <th className="p-3.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredGuests.map(g => (
                        <tr key={g.id} className="hover:bg-muted/20 transition-colors">
                          <td className="p-3.5">
                            <div className="flex items-center gap-2.5">
                              {g.photoUrl ? (
                                <img
                                  src={g.photoUrl}
                                  alt={g.fullName || g.name}
                                  onClick={() => setLightboxMedia({ 
                                    url: g.photoUrl, 
                                    title: `Selfie Biométrica - ${g.fullName || g.name}`,
                                    subtitle: `Hóspede: ${g.guestCode || `HOSP-${String(g.id).padStart(5, '0')}`} • CPF: ${g.documentNumber || g.document || 'Não informado'}`
                                  })}
                                  className="w-10 h-10 rounded-xl object-cover border border-primary/30 shadow-xs cursor-pointer hover:scale-105 hover:border-primary transition-all shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-black text-xs shrink-0">
                                  {(g.fullName || g.name || "H").substring(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-foreground block">{g.fullName || g.name}</span>
                                  {g.guestCode && (
                                    <span className="font-mono text-[9px] text-muted-foreground bg-muted/60 border border-border px-1.5 py-0.2 rounded">
                                      {g.guestCode}
                                    </span>
                                  )}
                                  {g.fnhrCompleted ? (
                                    <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 gap-1 font-bold px-1.5 py-0">
                                      <CheckCircle2 className="w-2.5 h-2.5" /> FNHR OK
                                    </Badge>
                                  ) : (
                                    <Badge variant="outline" className="text-[9px] text-amber-600 border-amber-400/40 px-1.5 py-0">
                                      Pendente FNHR
                                    </Badge>
                                  )}
                                  {(g.isMonthlyGuest || g.clientType === "mensalista") && (
                                    <Badge className="text-[9px] bg-purple-600 text-white font-black px-1.5 py-0.2 rounded-md">
                                      🏢 Mensalista
                                    </Badge>
                                  )}
                                  {Boolean(g.hasFixedRate && g.fixedDailyRate !== undefined && g.fixedDailyRate !== null) && (
                                    <Badge className="text-[9px] bg-amber-600 text-white font-black px-1.5 py-0.2 rounded-md">
                                      💎 R$ {Number(g.fixedDailyRate).toFixed(0)}/d + R$ {Number(g.fixedCleaningFee ?? 0).toFixed(0)} limp.
                                    </Badge>
                                  )}
                                  {Boolean(g.billingEnabled || g.defaultPaymentMode === "faturado_boleto") && (
                                    <Badge className="text-[9px] bg-indigo-600 text-white font-black px-1.5 py-0.2 rounded-md">
                                      🏦 Faturado {g.defaultBoletoTermDays || 30}d
                                    </Badge>
                                  )}
                                  {g.defaultPaymentMode === "collect_at_checkin" && !g.billingEnabled && (
                                    <Badge variant="outline" className="text-[9px] text-amber-700 dark:text-amber-300 border-amber-400 font-bold px-1.5 py-0.2 rounded-md">
                                      🏨 Pgto Check-in
                                    </Badge>
                                  )}
                                  {(g.isSmoker || g.smokedInRoom || (g.tags || []).includes("Fumante")) && (
                                    <Badge className="text-[9px] bg-rose-600 text-white font-black px-1.5 py-0.2 rounded-md">
                                      🚬 Fumante
                                    </Badge>
                                  )}
                                  {Boolean(
                                    g.minibarRestriction?.active ||
                                    (g.tags || []).includes("Restrição Cadastral — Frigobar") ||
                                    (g.tags || []).includes("Encaminhado Jurídico/Protesto")
                                  ) && (
                                    <a
                                      href="/frigobar?tab=cobrancas"
                                      onClick={(e) => e.stopPropagation()}
                                      title="Hóspede com Restrição Cadastral Ativa por inadimplência de frigobar — clique para abrir o painel de cobranças"
                                      className="inline-flex items-center gap-1 text-[9px] bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/60 font-black px-1.5 py-0.5 rounded-md hover:brightness-110"
                                    >
                                      <span>🔒 Restrição Frigobar</span>
                                      {Number(g.minibarRestriction?.totalWithCharges || 0) > 0 && (
                                        <span className="font-mono">
                                          (R$ {Number(g.minibarRestriction.totalWithCharges).toFixed(2)})
                                        </span>
                                      )}
                                    </a>
                                  )}
                                </div>
                                {g.lastStayDate && (
                                  <span className="text-[10px] text-muted-foreground">
                                    Última visita: {new Date(g.lastStayDate).toLocaleDateString("pt-BR")}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="p-3.5">
                            <div className="font-mono text-muted-foreground">{g.documentNumber || g.document || "Sem CPF"}</div>
                            {g.phone && <div className="text-[11px] text-foreground font-semibold">{g.phone}</div>}
                            {g.email && <div className="text-[10px] text-muted-foreground truncate max-w-[180px]">{g.email}</div>}
                            {g.phone && g.callerIdPreview && (
                              <div className="mt-1 flex items-center gap-1 flex-wrap">
                                <span
                                  title="Como o nome aparece no identificador de chamadas (Google Contatos)"
                                  className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20 max-w-[220px] truncate"
                                >
                                  <Phone className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{g.callerIdPreview}</span>
                                </span>
                                {g.googleContactSyncedAt && (
                                  <Badge className="text-[8px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-1 py-0">
                                    ✓ Google
                                  </Badge>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="p-3.5">
                            {g.city && <div className="text-foreground">{g.city}</div>}
                            {g.companyName && (
                              <Badge variant="outline" className="text-[10px] text-indigo-600 border-indigo-200 mt-0.5">
                                🏢 {g.companyName}
                              </Badge>
                            )}
                          </td>

                          <td className="p-3.5">
                            <div className="font-black text-emerald-600 text-sm">
                              R$ {(g.totalSpent || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                            </div>
                            {g.averageTicket > 0 && (
                              <div className="text-[10px] text-muted-foreground">Méd: R$ {g.averageTicket.toFixed(2)}</div>
                            )}
                            {Number(g.minibarSpent || 0) > 0 && (
                              <div className="text-[10px] text-amber-600 font-semibold flex items-center gap-1 mt-0.5">
                                <span>Frigobar: R$ {Number(g.minibarSpent).toFixed(2)}</span>
                              </div>
                            )}
                          </td>

                          <td className="p-3.5">
                            <div className="font-bold text-foreground">
                              {g.totalStays || 1} {g.totalStays === 1 ? "estadia" : "estadias"} • {g.totalNights || 1} noites
                            </div>
                            {g.favoriteFlat && (
                              <div className="text-[10px] text-muted-foreground">Flat mais frequente: <strong>Apt {g.favoriteFlat}</strong></div>
                            )}
                          </td>

                          <td className="p-3.5">
                            <div className="flex flex-wrap gap-1">
                              {Boolean(g.isOtaOriginOnly && !(g.tags || []).includes("Origem OTA")) && (
                                <Badge className="text-[9px] px-1.5 py-0 bg-sky-600 text-white">
                                  Origem OTA
                                </Badge>
                              )}
                              {(g.tags || []).map((t: string) => (
                                <Badge 
                                  key={t} 
                                  className={`text-[9px] px-1.5 py-0 ${
                                    t === 'VIP' ? 'bg-amber-500 text-white' :
                                    t === 'Origem OTA' ? 'bg-sky-600 text-white' :
                                    t === 'Recorrente' ? 'bg-emerald-600 text-white' :
                                    t === 'Corporativo' ? 'bg-indigo-600 text-white' :
                                    t === 'Consumidor Nespresso' ? 'bg-amber-800 text-white' :
                                    t === 'Apreciador Cerveja' ? 'bg-amber-600 text-white' :
                                    t === 'Prefere Snacks' ? 'bg-orange-500 text-white' :
                                    t === 'Consumo Alto' ? 'bg-rose-600 text-white' :
                                    t === 'Restrição Cadastral — Frigobar' ? 'bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/60 font-bold' :
                                    t === 'Encaminhado Jurídico/Protesto' ? 'bg-rose-700 text-white font-bold' :
                                    t === 'Pendência Frigobar' ? 'bg-amber-600 text-white font-bold' : 'bg-muted text-muted-foreground'
                                  }`}
                                >
                                  {t}
                                </Badge>
                              ))}
                            </div>
                          </td>

                          <td className="p-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {g.phone && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleSyncSingleGuestGoogle(g)}
                                  disabled={syncingGuestId === g.id}
                                  title={`Salvar no Google Contatos (${g.callerIdPreview || g.fullName})`}
                                  className="h-8 w-8 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-xl"
                                >
                                  {syncingGuestId === g.id ? (
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Phone className="w-3.5 h-3.5" />
                                  )}
                                </Button>
                              )}

                              {g.phone && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleSendWhatsAppTemplate("welcome", g)}
                                  title="WhatsApp"
                                  className="h-8 w-8 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-xl"
                                >
                                  <MessageCircle className="w-4 h-4" />
                                </Button>
                              )}

                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => handleEditGuest(g)}
                                title="Editar Cadastro"
                                className="h-8 w-8 text-muted-foreground hover:text-foreground rounded-xl"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                onClick={() => handleOpenDetail(g)}
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 bg-primary/10 text-primary hover:bg-primary/20"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Ver 360º</span>
                              </Button>

                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => promptDeleteGuest(g)}
                                title="Excluir Cliente e Todos os Dados"
                                className="h-8 w-8 text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── LISTAGEM DE EMPRESAS (PJ) ── */}
        {activeTab === "companies" && (
          <Card className="rounded-3xl border border-border shadow-sm overflow-hidden">
            <CardContent className="p-0">
              {filteredCompanies.length === 0 ? (
                <div className="p-16 text-center text-xs text-muted-foreground">Nenhuma empresa parceira cadastrada.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                      <tr>
                        <th className="p-3.5">Empresa / Razão Social</th>
                        <th className="p-3.5">CNPJ / Inscrições</th>
                        <th className="p-3.5">Contato / E-mail</th>
                        <th className="p-3.5">Papel & Faturamento</th>
                        <th className="p-3.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredCompanies.map(c => {
                        const hasBill = isCrmCompanyBillingActive(c)
                        const isInvOnly = c.allowsDirectReservations === false || c.isInvoiceOnly === true || c.companyRole === "invoice_only"
                        return (
                        <tr key={c.id} className="hover:bg-muted/20 transition-colors">
                          <td className="p-3.5">
                            <div className="font-bold text-foreground">{c.tradeName || c.corporateName}</div>
                            <div className="text-[10px] text-muted-foreground">{c.corporateName}</div>
                          </td>

                          <td className="p-3.5 font-mono">
                            <div>{c.cnpj}</div>
                            {c.municipalRegistration && <div className="text-[10px] text-muted-foreground">IM: {c.municipalRegistration}</div>}
                          </td>

                          <td className="p-3.5">
                            {(() => {
                              const reqList = Array.isArray(c.requesters) ? c.requesters.filter((r: any) => r?.name) : []
                              const primaryReq = reqList.find((r: any) => r.isDefault) || reqList[0] || null
                              const displayContact = primaryReq?.name || c.contactPerson || "—"
                              return (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-foreground">{displayContact}</span>
                                  {reqList.length >= 2 && (
                                    <Badge
                                      variant="outline"
                                      title={reqList.map((r: any) => `${r.name}${r.role ? ` (${r.role})` : ""}`).join(" • ")}
                                      className="text-[9.5px] font-bold px-1.5 py-0 border-[#C5A059]/60 text-[#0F3D4C] dark:text-[#E5C98B] bg-[#C5A059]/10"
                                    >
                                      <UserCheck className="w-2.5 h-2.5 mr-0.5" />
                                      {reqList.length} solicitantes
                                    </Badge>
                                  )}
                                </div>
                              )
                            })()}
                            {(() => {
                              const rawFin = c.financialEmail || c.emailFinanceiro || ""
                              const finEmails = parseEmailList(rawFin)
                              const respEmails = parseEmailList(c.financialResponsible?.email || c.financialResponsibleEmail || "").filter(em => !finEmails.includes(em))
                              const allEmails = [...finEmails, ...respEmails]
                              if (allEmails.length > 0) {
                                return (
                                  <div className="flex flex-wrap gap-1 mt-0.5 max-w-[280px]">
                                    {allEmails.map(em => (
                                      <Badge
                                        key={em}
                                        variant="outline"
                                        title={em}
                                        className="text-[10px] font-normal px-1.5 py-0 max-w-[260px] truncate"
                                      >
                                        {em}
                                      </Badge>
                                    ))}
                                  </div>
                                )
                              }
                              if (rawFin) {
                                return <div className="text-[10px] text-muted-foreground break-all">{rawFin}</div>
                              }
                              return <div className="text-[10px] text-muted-foreground/70 italic">NFS-e enviada ao hóspede</div>
                            })()}
                            {c.phone && <div className="text-[10px] text-muted-foreground mt-0.5">{c.phone}</div>}
                          </td>

                          <td className="p-3.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {isInvOnly ? (
                                <Badge variant="outline" className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30">
                                  🧾 Só Tomadora NFS-e
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800">
                                  🏢 Faz Reservas
                                </Badge>
                              )}
                              {hasBill ? (
                                <Badge className="text-[10px] font-bold bg-indigo-600 text-white">
                                  🏦 Faturado • {c.defaultBoletoTermDays ? `${c.defaultBoletoTermDays} dias` : (c.billingTerms || "30 dias")}
                                  {c.defaultBoletoConsumptionMode === "not_billed"
                                    ? " (Só Hosp.)"
                                    : c.defaultBoletoConsumptionMode === "separate"
                                    ? " (2 Boletos)"
                                    : ""}
                                </Badge>
                              ) : c.defaultPaymentMode === "collect_at_checkin" ? (
                                <Badge variant="outline" className="text-[10px] font-bold text-amber-700 dark:text-amber-300 border-amber-400">
                                  🏨 Cobrar no Check-in
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="text-[10px] font-semibold text-muted-foreground">
                                  À Vista / Sem Faturamento
                                </Badge>
                              )}
                              {(() => {
                                const tariffBadge = formatEntityTariffBadge(c)
                                if (!tariffBadge) return null
                                return (
                                  <Badge className="text-[10px] font-bold bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50">
                                    💎 {tariffBadge}
                                  </Badge>
                                )
                              })()}
                            </div>
                          </td>

                          <td className="p-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                onClick={() => handleOpenCompanyDetail(c)}
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 bg-indigo-500/15 text-indigo-600 hover:bg-indigo-500/25"
                                title="Ver Visão 360º da Empresa, Boletos Pagos/Pendentes/Cancelados e Notas Fiscais"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Ver 360º / Boletos</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setLocation(`/notas?doc=${encodeURIComponent(c.cnpj || "")}&nome=${encodeURIComponent(c.corporateName || c.tradeName || "")}&companyId=${c.id}`)}
                                title="Emitir Nota Fiscal (NFS-e) para esta empresa"
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Emitir NFS-e</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleEditCompany(c)}
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 text-primary hover:bg-primary/10"
                              >
                                <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Editar</span>
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => promptDeleteCompany(c)}
                                title="Excluir Cadastro da Empresa"
                                aria-label={`Excluir cadastro da empresa ${c.tradeName || c.corporateName || `#${c.id}`}`}
                                className="h-8 w-8 text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── LISTAGEM DE AGÊNCIAS CORPORATIVAS (B2B) ── */}
        {activeTab === "agencies" && (
          <Card className="rounded-3xl border border-border shadow-sm overflow-hidden">
            <CardContent className="p-0">
              {filteredAgencies.length === 0 ? (
                <div className="p-16 text-center text-xs text-muted-foreground">Nenhuma agência corporativa B2B cadastrada.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                      <tr>
                        <th className="p-3.5">Agência B2B / CNPJ</th>
                        <th className="p-3.5">Política Tarifária & Tomador NF</th>
                        <th className="p-3.5">Unidades POS & Emissores</th>
                        <th className="p-3.5">Empresas Clientes Atendidas</th>
                        <th className="p-3.5">Performance B2B</th>
                        <th className="p-3.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {filteredAgencies.map(ag => (
                        <tr key={ag.id} className="hover:bg-muted/20 transition-colors">
                          <td className="p-3.5">
                            <div className="flex items-center gap-2.5">
                              <div className="w-9 h-9 rounded-xl bg-violet-500/10 text-violet-600 flex items-center justify-center font-black text-xs shrink-0">
                                {(ag.tradeName || ag.corporateName || "AG").substring(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="font-bold text-foreground flex items-center gap-1.5">
                                  <span>{ag.tradeName || ag.corporateName}</span>
                                  <Badge className="text-[9px] bg-violet-500/15 text-violet-700 dark:text-violet-300 border-0 px-1.5 py-0">
                                    AG-{String(ag.id).padStart(3, "0")}
                                  </Badge>
                                </div>
                                <div className="text-[10px] text-muted-foreground">{ag.corporateName}</div>
                                <div className="text-[10px] font-mono text-muted-foreground mt-0.5">{ag.cnpj}</div>
                              </div>
                            </div>
                          </td>

                          <td className="p-3.5">
                            <div className="flex flex-col gap-1">
                              <Badge
                                className={`w-fit text-[10px] font-bold px-2 py-0.5 ${
                                  ag.defaultRatePolicy === "NET"
                                    ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                                }`}
                              >
                                {ag.defaultRatePolicy === "NET"
                                  ? "Tarifa NET (0% Comissão)"
                                  : `Comissionada (${ag.defaultCommissionPct ?? 12}%)`}
                              </Badge>
                              <span className="text-[10px] text-muted-foreground">
                                Tomador NF Padrão:{" "}
                                <strong className="text-foreground">
                                  {ag.defaultInvoiceRecipient === "agency"
                                    ? "Agência (PJ)"
                                    : ag.defaultInvoiceRecipient === "guest"
                                    ? "Hóspede (PF)"
                                    : "Empresa Cliente (PJ)"}
                                </strong>
                              </span>
                            </div>
                          </td>

                          <td className="p-3.5">
                            <div className="flex flex-wrap gap-1 mb-1">
                              {(ag.posUnits || []).slice(0, 3).map((u: any, idx: number) => (
                                <Badge key={idx} variant="outline" className="text-[9px] border-violet-300 text-violet-700 dark:text-violet-300">
                                  📍 {u.name}
                                </Badge>
                              ))}
                              {(ag.posUnits || []).length > 3 && (
                                <Badge variant="outline" className="text-[9px]">+{(ag.posUnits || []).length - 3}</Badge>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {(ag.agents || []).length} {(ag.agents || []).length === 1 ? "emissor cadastrado" : "emissores cadastrados"}
                              {ag.financialEmail ? ` • ${ag.financialEmail}` : ""}
                            </div>
                          </td>

                          <td className="p-3.5">
                            <div className="flex flex-wrap gap-1">
                              {(ag.clientCompanies || []).length === 0 ? (
                                <span className="text-[10px] text-muted-foreground">Sem empresas vinculadas</span>
                              ) : (
                                (ag.clientCompanies || []).slice(0, 3).map((cc: any, idx: number) => (
                                  <Badge key={cc?.id || idx} variant="outline" className="text-[9px] text-indigo-600 border-indigo-200">
                                    🏢 {typeof cc === "string" ? cc : (cc.name || cc.tradeName || cc.corporateName)}
                                  </Badge>
                                ))
                              )}
                            </div>
                          </td>

                          <td className="p-3.5">
                            <div className="font-black text-emerald-600 text-sm">
                              R$ {(ag.totalRevenue || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              <strong>{ag.totalReservations ?? ag.reservationsCount ?? 0}</strong> reservas • Comissão: R$ {(ag.totalCommission || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                            </div>
                          </td>

                          <td className="p-3.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setLocation(`/notas?doc=${encodeURIComponent(ag.cnpj || "")}&nome=${encodeURIComponent(ag.corporateName || ag.tradeName || "")}&agencyId=${ag.id}&recipientType=agency`)}
                                title="Emitir Nota Fiscal (NFS-e) para esta Agência"
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Emitir NFS-e</span>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleEditAgency(ag)}
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 text-muted-foreground hover:text-foreground"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Editar</span>
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => handleOpenAgencyDetail(ag)}
                                className="h-8 px-2.5 text-[11px] font-bold rounded-xl gap-1 bg-violet-600/10 text-violet-700 dark:text-violet-300 hover:bg-violet-600/20"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Ver 360º</span>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── PAINEL DE ANALYTICS DEMOGRÁFICO & CONSUMO FRIGOBAR (F30) ── */}
        {activeTab === "analytics" && (
          <div className="space-y-6">
            {/* Header / Subtitle */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card border border-border p-4 rounded-3xl">
              <div>
                <h2 className="text-base font-black text-foreground flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-amber-500" />
                  <span>Inteligência de Consumo & Demografia de Hóspedes</span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Cruzamento em tempo real de pedidos liquidados de frigobar com origem geográfica (FNHR / cadastro)
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={fetchAnalytics}
                disabled={loadingAnalytics}
                className="h-9 px-3.5 rounded-xl font-bold text-xs gap-1.5 border-border shrink-0 self-start sm:self-auto"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalytics ? "animate-spin" : ""}`} />
                <span>Recarregar Dados</span>
              </Button>
            </div>

            {loadingAnalytics && !analyticsData ? (
              <div className="p-16 text-center text-xs text-muted-foreground bg-card border border-border rounded-3xl">
                Carregando dados demográficos e histórico de consumo...
              </div>
            ) : !analyticsData?.summary || analyticsData.summary.totalOrders === 0 ? (
              <div className="p-16 text-center text-xs text-muted-foreground bg-card border border-border rounded-3xl">
                Nenhum pedido de frigobar computado para geração de analytics.
              </div>
            ) : (
              <>
                {/* ── CARDS DE KPIS DEMOGRÁFICOS ── */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                  <Card className="rounded-2xl border border-border p-4 shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                        <DollarSign className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Faturamento Frigobar</div>
                        <div className="text-xl font-black text-emerald-600">
                          R$ {(analyticsData.summary.totalRevenue || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          {analyticsData.summary.totalOrders} pedidos • {analyticsData.summary.totalItems} itens
                        </div>
                      </div>
                    </div>
                  </Card>

                  <Card className="rounded-2xl border border-border p-4 shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0">
                        <TrendingUp className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[10px] font-bold text-amber-600 uppercase tracking-wider">Ticket Médio</div>
                        <div className="text-xl font-black text-amber-600">
                          R$ {(analyticsData.summary.averageTicket || 0).toFixed(2)}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">por pedido pago</div>
                      </div>
                    </div>
                  </Card>

                  <Card className="rounded-2xl border border-border p-4 shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <MapPin className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Estado Líder</div>
                        <div className="text-xl font-black text-foreground">
                          {analyticsData.summary.leadingState || "—"}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">maior volume de consumo</div>
                      </div>
                    </div>
                  </Card>

                  <Card className="rounded-2xl border border-border p-4 shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center shrink-0">
                        <Coffee className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider">Categoria Top</div>
                        <div className="text-xl font-black text-indigo-600 truncate max-w-[140px]">
                          {analyticsData.summary.leadingCategory || "—"}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">mais consumida</div>
                      </div>
                    </div>
                  </Card>
                </div>

                {/* ── SEÇÃO 1: DESEMPENHO POR CATEGORIA DE PRODUTO ── */}
                <div className="space-y-3">
                  <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                    <Tag className="w-4 h-4 text-primary" />
                    <span>Desempenho por Categoria de Produto</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                    {(analyticsData.byCategory || []).map((cat: any) => (
                      <Card key={cat.category} className="p-3.5 rounded-2xl border border-border space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs text-foreground truncate">{cat.category}</span>
                          <Badge variant="outline" className="text-[9px] font-mono px-1.5 py-0">
                            {cat.percentage}%
                          </Badge>
                        </div>
                        <div>
                          <div className="text-base font-black text-emerald-600">
                            R$ {(cat.revenue || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {cat.units} {cat.units === 1 ? "unidade" : "unidades"}
                          </div>
                        </div>
                        <div className="w-full bg-muted/60 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-primary h-full rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(100, Math.max(5, cat.percentage || 0))}%` }}
                          />
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>

                {/* ── SEÇÃO 2: RANKING E MATRIZ DEMOGRÁFICA POR ESTADO ── */}
                <Card className="rounded-3xl border border-border shadow-sm overflow-hidden">
                  <CardHeader className="p-4 sm:p-5 border-b border-border bg-muted/20">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-sm font-black flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-primary" />
                          <span>Matriz Demográfica de Consumo: Origem do Hóspede vs Categorias</span>
                        </CardTitle>
                        <CardDescription className="text-xs mt-0.5">
                          Faturamento discriminado por Unidade Federativa (UF) do hóspede e preferências por produto
                        </CardDescription>
                      </div>
                      <Badge className="bg-primary/20 text-primary border-0 text-[10px] self-start sm:self-auto font-bold">
                        {(analyticsData.byState || []).length} Estados Identificados
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                          <tr>
                            <th className="p-3.5">Estado (UF)</th>
                            <th className="p-3.5">Top Cidade</th>
                            <th className="p-3.5 text-center">Pedidos</th>
                            <th className="p-3.5 text-center">Itens</th>
                            <th className="p-3.5">Cervejas</th>
                            <th className="p-3.5">Refrigerantes</th>
                            <th className="p-3.5">Águas</th>
                            <th className="p-3.5">Snacks</th>
                            <th className="p-3.5">Cafés</th>
                            <th className="p-3.5 text-right">Total Faturado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {(analyticsData.byState || []).map((s: any) => {
                            const cats = s.categories || {};
                            return (
                              <tr key={s.state} className="hover:bg-muted/20 transition-colors">
                                <td className="p-3.5">
                                  <div className="flex items-center gap-2">
                                    <Badge className="font-mono text-xs font-black bg-primary/15 text-primary border-primary/30">
                                      {s.state}
                                    </Badge>
                                    <span className="font-bold text-foreground">
                                      {s.state === "RJ" ? "Rio de Janeiro" :
                                       s.state === "SP" ? "São Paulo" :
                                       s.state === "MG" ? "Minas Gerais" :
                                       s.state === "ES" ? "Espírito Santo" :
                                       s.state === "PR" ? "Paraná" :
                                       s.state === "SC" ? "Santa Catarina" :
                                       s.state === "RS" ? "Rio Grande do Sul" :
                                       s.state === "BA" ? "Bahia" :
                                       s.state === "Outros" ? "Outras Regiões" : s.state}
                                    </span>
                                  </div>
                                </td>
                                <td className="p-3.5 text-muted-foreground">
                                  {s.topCity || "—"}
                                </td>
                                <td className="p-3.5 text-center font-semibold">
                                  {s.ordersCount}
                                </td>
                                <td className="p-3.5 text-center font-semibold">
                                  {s.totalUnits}
                                </td>
                                <td className="p-3.5 font-mono text-[11px]">
                                  R$ {(cats["Cervejas"]?.revenue || 0).toFixed(2)}
                                </td>
                                <td className="p-3.5 font-mono text-[11px]">
                                  R$ {(cats["Refrigerantes"]?.revenue || 0).toFixed(2)}
                                </td>
                                <td className="p-3.5 font-mono text-[11px]">
                                  R$ {(cats["Águas"]?.revenue || 0).toFixed(2)}
                                </td>
                                <td className="p-3.5 font-mono text-[11px]">
                                  R$ {(cats["Snacks"]?.revenue || 0).toFixed(2)}
                                </td>
                                <td className="p-3.5 font-mono text-[11px]">
                                  R$ {(cats["Cafés / Especiais"]?.revenue || 0).toFixed(2)}
                                </td>
                                <td className="p-3.5 text-right font-black text-emerald-600 text-sm">
                                  R$ {(s.totalAmount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="bg-muted/30 border-t-2 border-border font-bold">
                          <tr>
                            <td colSpan={2} className="p-3.5 font-black text-foreground">
                              Totais Consolidados ({analyticsData.byState?.length || 0} Estados)
                            </td>
                            <td className="p-3.5 text-center font-black">
                              {analyticsData.summary.totalOrders}
                            </td>
                            <td className="p-3.5 text-center font-black">
                              {analyticsData.summary.totalItems}
                            </td>
                            <td colSpan={5} className="p-3.5 text-muted-foreground text-[11px]">
                              Ticket Médio: R$ {analyticsData.summary.averageTicket?.toFixed(2)}
                            </td>
                            <td className="p-3.5 text-right font-black text-emerald-600 text-sm">
                              R$ {analyticsData.summary.totalRevenue?.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        )}
            </>
          )}
        />
        {/* ── MODAL FICHA 360º DO HÓSPEDE COM MÍDIAS E FNHR UNIFICADA ── */}
        <Dialog open={detailModalOpen} onOpenChange={setDetailModalOpen}>
          <DialogContent className="sm:max-w-4xl bg-card border border-border rounded-3xl max-h-[88vh] overflow-y-auto p-6">
            <DialogHeader className="border-b border-border pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  {activeGuest?.photoUrl ? (
                    <div 
                      onClick={() => setLightboxMedia({ 
                        url: activeGuest.photoUrl, 
                        title: `Foto / Biometria Facial - ${activeGuest.fullName || activeGuest.name}`,
                        subtitle: `${activeGuest.guestCode || ''} • CPF: ${activeGuest.documentNumber || activeGuest.document || '-'}`
                      })}
                      className="relative group cursor-pointer shrink-0"
                    >
                      <img
                        src={activeGuest.photoUrl}
                        alt={activeGuest.fullName || activeGuest.name}
                        className="w-16 h-16 rounded-2xl object-cover border-2 border-primary/40 shadow-md group-hover:brightness-90 transition-all"
                      />
                      <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 bg-black/40 rounded-2xl transition-opacity">
                        <ZoomIn className="w-5 h-5 text-white" />
                      </div>
                    </div>
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-black text-xl shrink-0 border border-primary/20">
                      {(activeGuest?.fullName || activeGuest?.name || "H").substring(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div>
                    <DialogTitle className="text-xl font-black text-foreground flex items-center gap-2 flex-wrap">
                      <span>{activeGuest?.fullName || activeGuest?.name}</span>
                      {activeGuest?.guestCode && (
                        <span className="font-mono text-xs font-bold bg-primary/10 text-primary px-2 py-0.5 rounded-lg border border-primary/20">
                          {activeGuest.guestCode}
                        </span>
                      )}
                      {activeGuest?.fnhrCompleted ? (
                        <Badge className="text-[10px] bg-emerald-600 text-white font-black gap-1 py-0.5 px-2">
                          <CheckCircle2 className="w-3 h-3" /> FNHR OK
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-400/50 py-0.5 px-2">
                          Pendente FNHR
                        </Badge>
                      )}
                      {(activeGuest?.isSmoker || activeGuest?.smokedInRoom || (activeGuest?.tags || []).includes("Fumante")) && (
                        <Badge className="text-[10px] bg-rose-600 text-white font-bold gap-1 py-0.5 px-2">
                          🚬 Hóspede Fumante
                        </Badge>
                      )}
                      {(activeGuest?.tags || []).map((t: string) => (
                        <Badge 
                          key={t} 
                          className={`text-[10px] ${
                            t === 'VIP' ? 'bg-amber-500 text-white font-bold' :
                            t === 'Recorrente' ? 'bg-emerald-600 text-white font-bold' :
                            'bg-muted text-muted-foreground'
                          }`}
                        >
                          {t}
                        </Badge>
                      ))}
                    </DialogTitle>
                    <DialogDescription className="text-xs text-muted-foreground mt-1 flex flex-wrap items-center gap-2">
                      <span>CPF: <strong>{activeGuest?.documentNumber || activeGuest?.document || "—"}</strong></span>
                      <span>•</span>
                      <span>Tel: <strong>{activeGuest?.phone || "Não informado"}</strong></span>
                      <span>•</span>
                      <span>Email: <strong>{activeGuest?.email || "Não informado"}</strong></span>
                    </DialogDescription>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeGuest?.phone && (
                    <Button
                      size="sm"
                      {...bindZapiClickOrHoldWaWeb({
                        toast,
                        onClickZapi: async () => {
                          const cleanP = String(activeGuest.phone).replace(/\D/g, '').replace(/^55/, '');
                          const fullName = activeGuest.fullName || activeGuest.name || "Hóspede";
                          await sendDirectZapiWithFallback({
                            phone: `55${cleanP}`,
                            message: `Olá, ${fullName}! Falamos da CorpFlats.`,
                            recipientName: fullName,
                            triggerEvent: "crm_profile_greeting",
                            label: "Saudação CRM",
                            toast
                          });
                        },
                        getWaUrl: () => {
                          const fullName = activeGuest.fullName || activeGuest.name || "Hóspede";
                          return buildDirectWaWebUrl(activeGuest.phone, `Olá, ${fullName}! Falamos da CorpFlats.`);
                        }
                      })}
                      title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                      className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 shadow-xs"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>WhatsApp (Z-API)</span>
                    </Button>
                  )}
                  {activeGuest?.fnhrCompleted && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const resCode = activeGuest.reservations?.[0]?.code || activeGuest.stays?.[0]?.code || 'view';
                        window.open(`/pre-checkin/${resCode}?readonly=true&guestId=${activeGuest.id}`, '_blank');
                      }}
                      className="h-9 px-3 rounded-xl border-primary/30 text-primary hover:bg-primary/10 text-xs font-bold gap-1.5"
                    >
                      <FileText className="w-4 h-4" />
                      <span>Ficha FNHR</span>
                    </Button>
                  )}
                </div>
              </div>
            </DialogHeader>

            {loadingDetail ? (
              <div className="p-16 text-center text-xs text-muted-foreground flex flex-col items-center justify-center gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-primary" />
                <span>Carregando dados 360º e mídias de check-in...</span>
              </div>
            ) : activeGuest && (
              <div className="space-y-6 pt-3 text-xs">
                {/* ── GALERIA DE MÍDIAS E DOCUMENTOS BIOMÉTRICOS ── */}
                <div className="space-y-2.5">
                  <div className="font-bold text-foreground flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-primary" />
                      <span className="text-sm font-black">Galeria de Identificação & Biometria Digital</span>
                    </div>
                    {activeGuest.fnhrCompleted && (
                      <span className="text-[11px] text-emerald-600 font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Ficha FNHR Concluída {activeGuest.fnhrCompletedAt ? `(${new Date(activeGuest.fnhrCompletedAt).toLocaleDateString("pt-BR")})` : ''}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Card 1: Selfie Biométrica */}
                    <div className="p-3.5 rounded-2xl bg-muted/30 border border-border flex flex-col justify-between space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-foreground text-[11px] flex items-center gap-1">
                          <UserCheck className="w-3.5 h-3.5 text-primary" /> Selfie Facial
                        </span>
                        {activeGuest.photoUrl ? (
                          <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30">Anexada</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[9px] text-muted-foreground">Pendente</Badge>
                        )}
                      </div>

                      {activeGuest.photoUrl ? (
                        <div 
                          onClick={() => setLightboxMedia({ 
                            url: activeGuest.photoUrl, 
                            title: `Selfie Biométrica - ${activeGuest.fullName || activeGuest.name}`,
                            subtitle: "Reconhecimento facial conferido no Check-in Digital"
                          })}
                          className="relative group cursor-pointer rounded-xl overflow-hidden bg-background border border-border h-36 flex items-center justify-center shadow-inner"
                        >
                          <img
                            src={activeGuest.photoUrl}
                            alt="Selfie"
                            className="w-full h-full object-contain p-1 group-hover:scale-105 transition-transform"
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white font-bold text-xs transition-opacity">
                            <ZoomIn className="w-4 h-4" /> Ampliar
                          </div>
                        </div>
                      ) : (
                        <div className="h-36 rounded-xl border border-dashed border-border bg-muted/20 flex flex-col items-center justify-center text-muted-foreground text-center p-3">
                          <Camera className="w-6 h-6 mb-1 opacity-40" />
                          <span className="text-[11px]">Nenhuma foto anexada</span>
                        </div>
                      )}
                    </div>

                    {/* Card 2: Foto do Documento */}
                    <div className="p-3.5 rounded-2xl bg-muted/30 border border-border flex flex-col justify-between space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-foreground text-[11px] flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-primary" /> Documento (RG / CNH)
                        </span>
                        {activeGuest.docPhotoUrl ? (
                          <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30">Validado</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[9px] text-muted-foreground">Pendente</Badge>
                        )}
                      </div>

                      {activeGuest.docPhotoUrl ? (
                        (() => {
                          const isPdf = activeGuest.docPhotoUrl.toLowerCase().includes(".pdf") || activeGuest.docPhotoUrl.startsWith("data:application/pdf");
                          if (isPdf) {
                            return (
                              <div className="relative rounded-xl overflow-hidden bg-background border border-border h-36 flex flex-col items-center justify-center p-3 gap-2 shadow-inner text-center">
                                <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-950/60 flex items-center justify-center text-red-600 font-bold shrink-0">
                                  <FileText className="w-5 h-5" />
                                </div>
                                <span className="text-[11px] font-bold text-foreground">Documento PDF Oficial</span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setPdfViewer({
                                      url: activeGuest.docPhotoUrl,
                                      title: `Documento de Identidade - ${activeGuest.fullName || activeGuest.name || "Hóspede"}`,
                                    });
                                  }}
                                  className="text-xs h-7 px-2.5 rounded-lg flex items-center gap-1 font-bold"
                                >
                                  <ExternalLink className="w-3 h-3" /> Visualizar PDF
                                </Button>
                              </div>
                            );
                          }
                          return (
                            <div 
                              onClick={() => setLightboxMedia({ 
                                url: activeGuest.docPhotoUrl, 
                                title: `Documento de Identidade Oficial - ${activeGuest.fullName || activeGuest.name}`,
                                subtitle: `CPF: ${activeGuest.documentNumber || activeGuest.document || 'Oficial'}`
                              })}
                              className="relative group cursor-pointer rounded-xl overflow-hidden bg-background border border-border h-36 flex items-center justify-center shadow-inner"
                            >
                              <img
                                src={activeGuest.docPhotoUrl}
                                alt="Documento"
                                className="w-full h-full object-contain p-1 group-hover:scale-105 transition-transform"
                              />
                              <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white font-bold text-xs transition-opacity">
                                <ZoomIn className="w-4 h-4" /> Ampliar Foto
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="h-36 rounded-xl border border-dashed border-border bg-muted/20 flex flex-col items-center justify-center text-muted-foreground text-center p-3">
                          <FileText className="w-6 h-6 mb-1 opacity-40" />
                          <span className="text-[11px]">Documento não anexado</span>
                        </div>
                      )}

                      <input
                        ref={detailDocInputRef}
                        type="file"
                        accept="application/pdf,image/png,image/jpeg,image/webp,image/jpg"
                        onChange={(e) => handleGuestDocSelect(e, true)}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={uploadingGuestDoc}
                        onClick={() => detailDocInputRef.current?.click()}
                        className="w-full text-xs h-7 rounded-xl font-bold flex items-center justify-center gap-1.5 mt-1"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>{uploadingGuestDoc ? "Enviando..." : (activeGuest.docPhotoUrl ? "Substituir Documento" : "Anexar Documento")}</span>
                      </Button>
                    </div>

                    {/* Card 3: Assinatura Digital */}
                    <div className="p-3.5 rounded-2xl bg-muted/30 border border-border flex flex-col justify-between space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-foreground text-[11px] flex items-center gap-1">
                          <PenTool className="w-3.5 h-3.5 text-primary" /> Assinatura Digital
                        </span>
                        {activeGuest.signatureUrl ? (
                          <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30">Assinado</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[9px] text-muted-foreground">Pendente</Badge>
                        )}
                      </div>

                      {activeGuest.signatureUrl ? (
                        <div 
                          onClick={() => setLightboxMedia({ 
                            url: activeGuest.signatureUrl, 
                            title: `Termo de Estadia Assinado Digitalmente - ${activeGuest.fullName || activeGuest.name}`,
                            subtitle: "Assinatura digitalizada e vinculada ao CPF com carimbo de tempo"
                          })}
                          className="relative group cursor-pointer rounded-xl overflow-hidden bg-white border border-border h-36 flex items-center justify-center shadow-inner p-2"
                        >
                          <img
                            src={activeGuest.signatureUrl}
                            alt="Assinatura"
                            className="w-full h-full object-contain group-hover:scale-105 transition-transform"
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white font-bold text-xs transition-opacity">
                            <ZoomIn className="w-4 h-4" /> Ampliar
                          </div>
                        </div>
                      ) : (
                        <div className="h-36 rounded-xl border border-dashed border-border bg-muted/20 flex flex-col items-center justify-center text-muted-foreground text-center p-3">
                          <PenTool className="w-6 h-6 mb-1 opacity-40" />
                          <span className="text-[11px]">Assinatura pendente</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Alertas de Menor ou Auditoria de IA */}
                  {activeGuest.isMinor && (
                    <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                        <span>
                          <strong>Hóspede Menor de Idade ({activeGuest.minorAge || calculateGuestAge(activeGuest.birthDate)} anos).</strong> Parentesco declarado: {activeGuest.minorKinship || 'Não especificado'}.
                        </span>
                      </div>
                      {activeGuest.minorAuthDocUrl && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setLightboxMedia({
                            url: activeGuest.minorAuthDocUrl,
                            title: `Autorização de Hospedagem de Menor - ${activeGuest.fullName || activeGuest.name}`,
                            subtitle: "Documento de autorização dos pais/responsáveis legais (ECA)"
                          })}
                          className="h-7 text-[11px] font-bold rounded-lg border-amber-400 text-amber-900 dark:text-amber-100"
                        >
                          Ver Autorização ECA
                        </Button>
                      )}
                    </div>
                  )}

                  {activeGuest.aiVerification && (
                    <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-800 dark:text-sky-200 text-[11px] flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                        <span>Auditoria IA: <strong>{activeGuest.aiVerification.status === 'approved' ? 'Aprovado' : 'Em análise'}</strong> • {activeGuest.aiVerification.facialMatch || 'Biometria compatível'} • {activeGuest.aiVerification.documentValidity || 'Documento autêntico'}</span>
                      </div>
                      <Badge className="bg-sky-600 text-white text-[9px]">Confiança {activeGuest.aiVerification.confidence || 99}%</Badge>
                    </div>
                  )}
                </div>

                {/* ── GRID DE DADOS MINISTERIAIS (FNHR) & PESSOAIS ── */}
                <div className="space-y-2">
                  <div className="font-bold text-foreground flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-primary" />
                    <span className="text-sm font-black">Ficha Cadastral e Ministerial (FNHR)</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-4 rounded-2xl bg-muted/20 border border-border">
                    <div>
                      <div className="text-[10px] uppercase font-bold text-muted-foreground">CPF / Documento</div>
                      <div className="text-xs font-bold text-foreground mt-0.5 font-mono">{activeGuest.documentNumber || activeGuest.document || "Não informado"}</div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-bold text-muted-foreground">Nascimento & Idade</div>
                      <div className="text-xs font-bold text-foreground mt-0.5">
                        {activeGuest.birthDate ? `${activeGuest.birthDate} (${calculateGuestAge(activeGuest.birthDate) || '-'} anos)` : "Não informada"}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-bold text-muted-foreground">Gênero / Sexo</div>
                      <div className="text-xs font-bold text-foreground mt-0.5 capitalize">{activeGuest.gender || "Não informado"}</div>
                    </div>

                    <div>
                      <div className="text-[10px] uppercase font-bold text-muted-foreground">Veículo Registrado</div>
                      <div className="text-xs font-bold text-foreground mt-0.5 flex items-center gap-1">
                        <Car className="w-3 h-3 text-muted-foreground" />
                        <span>{activeGuest.vehiclePlate ? `${activeGuest.vehiclePlate} (${activeGuest.vehicleModel || activeGuest.vehicleBrand || 'Veículo'})` : "Sem carro"}</span>
                      </div>
                    </div>

                    <div className="col-span-2">
                      <div className="text-[10px] uppercase font-bold text-muted-foreground">Endereço Residencial Completo</div>
                      <div className="text-xs font-semibold text-foreground mt-0.5">
                        {isGenericPelincaFallback(activeGuest)
                          ? "Endereço não cadastrado"
                          : (activeGuest.address || (activeGuest.street ? [activeGuest.street, activeGuest.streetNumber || activeGuest.number, activeGuest.complement, activeGuest.neighborhood].filter(Boolean).join(", ") : "Endereço não cadastrado"))}
                      </div>
                    </div>

                    <div className="col-span-2">
                      <div className="grid grid-cols-2 gap-2.5"><div><div className="text-[10px] uppercase font-bold text-muted-foreground">CEP</div><div className="text-xs font-bold text-foreground mt-0.5 font-mono">{(() => { if (isGenericPelincaFallback(activeGuest)) return "Não informado"; const rawCep = String(activeGuest.cep || activeGuest.guestCep || activeGuest.zipCode || "").replace(/\D/g, ""); return rawCep.length === 8 ? `${rawCep.slice(0, 5)}-${rawCep.slice(5)}` : (rawCep || "Não informado"); })()}</div></div><div><div className="text-[10px] uppercase font-bold text-muted-foreground">Cidade / Estado / País</div>
                      <div className="text-xs font-semibold text-foreground mt-0.5">
                        {(() => { const cleanCity = String(activeGuest.city || activeGuest.cidade || "").replace(/\s*\/\s*[A-Za-z]{2}\s*$/, "").trim(); if (isGenericPelincaFallback(activeGuest) && /^campos(\s+dos\s+go[yi]tacazes)?$/i.test(cleanCity)) return `Não informada • ${activeGuest.country || "Brasil"}`; const cleanState = String(activeGuest.state || activeGuest.uf || "RJ").trim().toUpperCase(); return `${cleanCity ? `${cleanCity}/${cleanState}` : "Não informada"} • ${activeGuest.country || "Brasil"}`; })()}</div></div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── MÉTRICAS DE HOSPEDAGEM E PREFERÊNCIAS ── */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-2xl bg-muted/40 border border-border">
                    <div className="text-[10px] font-bold text-muted-foreground uppercase">LTV Total</div>
                    <div className="text-base font-black text-emerald-600 mt-0.5">
                      R$ {(activeGuest.totalSpent || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                    </div>
                  </div>

                  <div className="p-3 rounded-2xl bg-muted/40 border border-border">
                    <div className="text-[10px] font-bold text-muted-foreground uppercase">Total Estadias</div>
                    <div className="text-base font-black text-foreground mt-0.5">{activeGuest.totalStays || 1} visitas</div>
                  </div>

                  <div className="p-3 rounded-2xl bg-muted/40 border border-border">
                    <div className="text-[10px] font-bold text-muted-foreground uppercase">Cama Preferida</div>
                    <div className="text-sm font-bold text-foreground mt-0.5 capitalize">{activeGuest.preferences?.bedType || "Casal"}</div>
                  </div>

                  <div className="p-3 rounded-2xl bg-muted/40 border border-border">
                    <div className="text-[10px] font-bold text-muted-foreground uppercase">Flat Frequente</div>
                    <div className="text-sm font-bold text-foreground mt-0.5">
                      {activeGuest.favoriteFlat ? `Apto ${activeGuest.favoriteFlat}` : "Variado"}
                    </div>
                  </div>
                </div>

                {/* Central de Templates WhatsApp */}
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4" /> Disparar Mensagem Rápida no WhatsApp
                    </div>
                    <span className="text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300/80">
                      ⚡ Clique: Z-API • Segure 2s: WhatsApp Web
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button 
                      size="sm" 
                      {...bindZapiClickOrHoldWaWeb({
                        toast,
                        onClickZapi: () => handleSendWhatsAppTemplate("welcome", activeGuest),
                        getWaUrl: () => {
                          const { phoneWithDDI, msg } = buildCrmTemplateData("welcome", activeGuest)
                          return buildDirectWaWebUrl(phoneWithDDI, msg)
                        }
                      })}
                      title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                      className="h-8 text-[11px] font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      👋 Boas-vindas & Pré-Checkin
                    </Button>
                    <Button 
                      size="sm" 
                      {...bindZapiClickOrHoldWaWeb({
                        toast,
                        onClickZapi: () => handleSendWhatsAppTemplate("room_ready", activeGuest),
                        getWaUrl: () => {
                          const { phoneWithDDI, msg } = buildCrmTemplateData("room_ready", activeGuest)
                          return buildDirectWaWebUrl(phoneWithDDI, msg)
                        }
                      })}
                      title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                      className="h-8 text-[11px] font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      ✨ Quarto Liberado
                    </Button>
                    <Button 
                      size="sm" 
                      {...bindZapiClickOrHoldWaWeb({
                        toast,
                        onClickZapi: () => handleSendWhatsAppTemplate("review", activeGuest),
                        getWaUrl: () => {
                          const { phoneWithDDI, msg } = buildCrmTemplateData("review", activeGuest)
                          return buildDirectWaWebUrl(phoneWithDDI, msg)
                        }
                      })}
                      title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                      className="h-8 text-[11px] font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      ⭐ Pedir Avaliação Google
                    </Button>
                    <Button 
                      size="sm" 
                      {...bindZapiClickOrHoldWaWeb({
                        toast,
                        onClickZapi: () => handleSendWhatsAppTemplate("pix", activeGuest),
                        getWaUrl: () => {
                          const { phoneWithDDI, msg } = buildCrmTemplateData("pix", activeGuest)
                          return buildDirectWaWebUrl(phoneWithDDI, msg)
                        }
                      })}
                      title="Clique: enviar via Z-API | Segure 2s: abrir no WhatsApp Web"
                      className="h-8 text-[11px] font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      ⚡ Enviar Chave PIX
                    </Button>
                  </div>
                </div>

                {/* Histórico de Reservas */}
                <div className="space-y-2">
                  <div className="font-bold text-foreground flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-primary" /> Histórico de Estadias & Reservas ({activeGuest.reservations?.length || 0})
                  </div>
                  {(!activeGuest.reservations || activeGuest.reservations.length === 0) ? (
                    <div className="p-4 text-center text-muted-foreground bg-muted/20 rounded-2xl">Nenhuma reserva registrada no histórico.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {activeGuest.reservations.map((r: any) => (
                        <div key={r.id} className="p-2.5 rounded-xl bg-muted/40 border border-border flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span className="font-bold text-foreground">Flat {r.flatNumber || "—"}</span>
                            <span className="text-muted-foreground text-[11px]">
                              {r.checkinDate} a {r.checkoutDate} ({r.nightsCount || 1} noites)
                            </span>
                            {r.status === "expirada" && (
                              <Badge className="text-[9px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                ⏳ Pré-Reserva Expirada
                              </Badge>
                            )}
                            {r.status === "pre_reserva" && (
                              <Badge className="text-[9px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                ⏳ Pré-Reserva
                              </Badge>
                            )}
                            {r.fnhrCompleted && (
                              <Badge className="text-[9px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">FNHR OK</Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setDuplicateTarget({
                                  ...r,
                                  guestId: r.guestId ?? activeGuest?.id,
                                  guestName: r.guestName || activeGuest?.fullName || activeGuest?.name,
                                  guestPhone: r.guestPhone || activeGuest?.phone,
                                  guestEmail: r.guestEmail || activeGuest?.email,
                                  guestDocument: r.guestDocument || activeGuest?.documentNumber || activeGuest?.document,
                                })
                              }}
                              aria-label={`Duplicar reserva ${r.code || r.id}`}
                              title="Duplicar esta reserva para outra data"
                              className="h-6 px-2 text-[10px] font-bold rounded-lg border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 gap-1 cursor-pointer"
                            >
                              <CopyPlus className="w-3 h-3" aria-hidden="true" />
                              <span>Duplicar</span>
                            </Button>
                            {r.status === "expirada" && (r.code || r.id) && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                  setDetailModalOpen(false)
                                  setLocation(`/reservas?reactivateCode=${encodeURIComponent(r.code || r.id)}`)
                                }}
                                className="h-6 px-2 text-[10px] font-bold rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
                              >
                                🔄 Reativar
                              </Button>
                            )}
                            <div className="font-black text-emerald-600">
                              R$ {Number(r.totalAmount || r.totalPrice || 0).toFixed(2)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Histórico de Consumo de Frigobar */}
                <div className="space-y-2">
                  <div className="font-bold text-foreground flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Coffee className="w-4 h-4 text-amber-600" />
                      <span className="text-xs sm:text-sm font-black">Histórico de Consumo de Frigobar ({activeGuest.minibarOrders?.length || 0})</span>
                    </div>
                    {Number(activeGuest.minibarSpent || 0) > 0 && (
                      <span className="text-xs font-black text-amber-600">
                        Total Pago: R$ {Number(activeGuest.minibarSpent).toFixed(2)}
                      </span>
                    )}
                  </div>
                  {(!activeGuest.minibarOrders || activeGuest.minibarOrders.length === 0) ? (
                    <div className="p-4 text-center text-muted-foreground bg-muted/20 rounded-2xl text-xs">
                      Nenhum consumo de frigobar registrado para este hóspede.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {activeGuest.minibarOrders.map((o: any) => {
                        const invUrl = o.invoice?.invoiceFileUrl || o.invoiceFileUrl || "";
                        const invName = o.invoice?.invoiceFileName || o.invoiceFileName || "Nota_Fiscal_Frigobar.pdf";
                        const isPaid = o.paymentStatus === "pago" || o.paymentStatus === "lancamento_quitado" || Boolean(invUrl);
                        const isCancelled = o.paymentStatus === "cancelado" || o.status === "cancelado";
                        const isCourtesy = !isCancelled && (o.paymentMethod === "cortesia" || o.totalAmount === 0);
                        return (
                          <div key={o.id} className="p-2.5 rounded-xl bg-muted/40 border border-border flex flex-col gap-1.5">
                            <div className="flex items-center justify-between text-xs gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-foreground">Flat {o.flatNumber || "—"}</span>
                                <span className="text-muted-foreground text-[10px] font-mono">#{o.id}</span>
                                <Badge className={`text-[9px] px-1.5 py-0 ${
                                  isCancelled ? "bg-muted text-muted-foreground border border-border" :
                                  isPaid ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30" :
                                  isCourtesy ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30" :
                                  "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                                }`}>
                                  {isCancelled ? "Cancelado" : isPaid ? "Pago" : isCourtesy ? "Cortesia" : "Pendente"}
                                </Badge>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {invUrl && (
                                  <a
                                    href={invUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    download={invName}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30 font-bold text-[10px] transition-all"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>Baixar NF</span>
                                  </a>
                                )}
                                <span className="font-black text-emerald-600">
                                  R$ {Number(o.totalAmount || 0).toFixed(2)}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                              <div className="truncate max-w-[320px]">
                                {Array.isArray(o.items) && o.items.length > 0 ? (
                                  o.items.map((it: any) => `${it.quantity || 1}x ${it.name || it.itemName || it.productName || "Item"}`).join(", ")
                                ) : "Sem itens detalhados"}
                              </div>
                              <span className="text-[10px] shrink-0">
                                {o.createdAt ? new Date(o.createdAt).toLocaleDateString("pt-BR") : "—"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Histórico de Notas Fiscais */}
                <div className="space-y-2">
                  <div className="font-bold text-foreground flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-primary" /> Notas Fiscais Emitidas ({activeGuest.invoices?.length || 0})
                  </div>
                  {(!activeGuest.invoices || activeGuest.invoices.length === 0) ? (
                    <div className="p-4 text-center text-muted-foreground bg-muted/20 rounded-2xl">Nenhuma nota fiscal emitida ainda.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {activeGuest.invoices.map((inv: any) => (
                        <div key={inv.id} className="p-2.5 rounded-xl bg-muted/40 border border-border flex items-center justify-between">
                          <div>
                            <span className="font-bold text-primary font-mono">{inv.numeroNfse || `#${inv.id}`}</span>
                            <span className="text-muted-foreground text-[11px] ml-2">
                              {inv.dataEmissao ? new Date(inv.dataEmissao).toLocaleDateString("pt-BR") : "—"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-foreground">R$ {Number(inv.valorServico || 0).toFixed(2)}</span>
                            {inv.danfseUrl && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => window.open(inv.danfseUrl, "_blank")}
                                className="h-6 px-2 text-[10px] font-bold rounded-lg text-primary border-primary/40"
                              >
                                DANFSE
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Histórico de Boletos Bancários & Faturado a Prazo */}
                <div className="space-y-2">
                  <div className="font-bold text-foreground flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <Building2 className="w-4 h-4 text-indigo-600" />
                      <span>🏦 Boletos Bancários & Faturado a Prazo ({activeGuest.boletos?.length || 0})</span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <AdminFinancialHubLinkActions
                        key={`hub-guest-${activeGuest.id}`}
                        kind="guest"
                        guestId={activeGuest.id}
                        label={activeGuest.fullName || activeGuest.name}
                        email={activeGuest.financialResponsible?.email || activeGuest.email || ""}
                        phone={activeGuest.financialResponsible?.phone || activeGuest.phone || ""}
                        document={activeGuest.documentNumber || activeGuest.document || ""}
                        compact
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDetailModalOpen(false)
                          setLocation("/pagamentos?tab=boletos")
                        }}
                        className="h-6 px-2 text-[10px] font-bold rounded-lg text-indigo-600 border-indigo-500/30"
                      >
                        Gerenciar Boletos
                      </Button>
                    </div>
                  </div>
                  {(!activeGuest.boletos || activeGuest.boletos.length === 0) ? (
                    <div className="p-4 text-center text-muted-foreground bg-muted/20 rounded-2xl text-xs">
                      Nenhum boleto bancário vinculado a este cliente.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                      {activeGuest.boletos.map((b: any) => {
                        const isOverdue = b.status === "vencido" || ((b.status === "aberto" || b.status === "em_aberto") && Boolean(b.dueDate && b.dueDate < new Date().toISOString().slice(0, 10)))
                        return (
                          <div key={b.id} className="p-2.5 rounded-xl bg-muted/40 border border-border flex items-center justify-between gap-2 flex-wrap text-xs">
                            <div>
                              <div className="font-bold text-foreground flex items-center gap-1.5">
                                <span>Boleto #{b.id} ({b.boletoKind === "accommodation" ? "1/2 Hosp" : b.boletoKind === "consumption" ? "2/2 Consumo" : "Unificado"})</span>
                                <Badge className={`text-[9px] px-1.5 py-0 ${
                                  b.status === "pago" ? "bg-emerald-600 text-white" :
                                  b.status === "cancelado" ? "bg-slate-500 text-white" :
                                  isOverdue ? "bg-rose-600 text-white" : "bg-amber-600 text-white"
                                }`}>
                                  {b.status === "pago" ? "✓ Pago" : b.status === "cancelado" ? "Cancelado" : isOverdue ? "Vencido" : "Em Aberto"}
                                </Badge>
                              </div>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                Venc.: {b.dueDate} • Nosso Nº: {b.nossoNumero || "—"} • Reserva: {b.reservationCode || `#${b.reservationId}`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-black text-indigo-600 font-mono">R$ {Number(b.amount || 0).toFixed(2)}</span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => window.open(`/api/boletos/${b.id}/pdf`, "_blank")}
                                className="h-6 px-2 text-[10px] font-bold rounded-lg"
                              >
                                PDF
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 pt-4 border-t border-border flex-wrap sm:flex-nowrap">
              <Button
                variant="ghost"
                onClick={() => promptDeleteGuest(activeGuest)}
                className="rounded-xl h-10 text-xs font-bold text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1.5 sm:mr-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir Cliente e Dados</span>
              </Button>
              <Button
                onClick={() => {
                  setDetailModalOpen(false)
                  setLocation(`/notas?doc=${activeGuest?.documentNumber || activeGuest?.document || ''}&nome=${encodeURIComponent(activeGuest?.fullName || activeGuest?.name || '')}`)
                }}
                className="rounded-xl h-10 text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Emitir NFS-e para este Hóspede</span>
              </Button>
              <Button 
                variant="outline" 
                onClick={() => setDetailModalOpen(false)}
                className="rounded-xl h-10 text-xs font-bold"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── MODAL CADASTRO/EDIÇÃO DE HÓSPEDE ── */}
        <Dialog open={guestModalOpen} onOpenChange={setGuestModalOpen}>
          <DialogContent className="sm:max-w-md bg-card border border-border rounded-3xl">
            <DialogHeader>
              <DialogTitle className="text-base font-black">{editingGuest ? "Editar Hóspede" : "Novo Hóspede"}</DialogTitle>
              <DialogDescription className="text-xs">Dados de contato, documento e preferências</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveGuest} className="space-y-3 pt-2 text-xs">
              <div className="space-y-1">
                <Label className="font-bold">Nome Completo *</Label>
                <Input value={formName} onChange={e => setFormName(e.target.value)} required className="h-9 text-xs rounded-xl font-medium" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="font-bold">CPF / Documento</Label>
                  <Input value={formDocument} onChange={e => setFormDocument(e.target.value)} className="h-9 text-xs rounded-xl font-mono" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">WhatsApp / Celular</Label>
                  <Input type="tel" inputMode="tel" value={formPhone} onChange={e => setFormPhone(formatSmartPhone(e.target.value))} placeholder="(22) 99999-9999" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="font-bold">E-mail</Label>
                  <Input type="email" value={formEmail} onChange={e => setFormEmail(e.target.value)} className="h-9 text-xs rounded-xl" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Empresa Vinculada (Opcional)</Label>
                  <select 
                    value={formCompanyId} 
                    onChange={e => {
                      const val = e.target.value
                      setFormCompanyId(val)
                      if (val) {
                        setFormPreferredInvoiceRecipient("company")
                      } else {
                        setFormPreferredInvoiceRecipient("guest")
                      }
                    }}
                    className="w-full h-9 rounded-xl border border-border bg-background px-3 text-xs"
                  >
                    <option value="">Nenhuma (Pessoa Física Avulsa)</option>
                    {companies.map(c => (
                      <option key={c.id} value={String(c.id)}>{c.tradeName || c.corporateName}</option>
                    ))}
                  </select>
                </div>
              </div>

              {formCompanyId && (
                <div className="p-3 bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200 dark:border-indigo-800/60 rounded-2xl space-y-1.5">
                  <Label className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300 block">
                    Padrão de Emissão da Nota Fiscal (NFS-e) nas Próximas Reservas
                  </Label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFormPreferredInvoiceRecipient("company")}
                      className={`py-1.5 px-2.5 rounded-xl border text-[11px] font-bold text-left transition-all cursor-pointer ${
                        formPreferredInvoiceRecipient === "company"
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                          : "bg-background border-border text-slate-700 dark:text-slate-300 hover:border-indigo-500/60"
                      }`}
                    >
                      🏢 Sempre p/ Empresa (CNPJ)
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormPreferredInvoiceRecipient("guest")}
                      className={`py-1.5 px-2.5 rounded-xl border text-[11px] font-bold text-left transition-all cursor-pointer ${
                        formPreferredInvoiceRecipient === "guest"
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                          : "bg-background border-border text-slate-700 dark:text-slate-300 hover:border-emerald-500/60"
                      }`}
                    >
                      👤 Hóspede Titular (CPF)
                    </button>
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-snug">
                    Pré-selecionado automaticamente em novas reservas manuais, Site, WhatsApp e OTAs (Booking/Airbnb), podendo ser trocado pontualmente na reserva.
                  </p>
                </div>
              )}

              {/* Endereço Residencial / Fiscal */}
              <div className="p-3 bg-muted/20 border border-border rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="font-bold flex items-center gap-1.5 text-xs text-foreground">
                    <MapPin className="w-3.5 h-3.5 text-primary" />
                    <span>Endereço Residencial / Fiscal</span>
                  </Label>
                  {loadingGuestCep && <RefreshCw className="w-3.5 h-3.5 animate-spin text-primary" />}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">CEP</Label>
                    <Input 
                      value={formCep} 
                      onChange={e => {
                        setFormCep(e.target.value)
                        handleLookupGuestCep(e.target.value)
                      }} 
                      placeholder="00000-000" 
                      className="h-8.5 text-xs rounded-xl font-mono" 
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Logradouro / Rua</Label>
                    <Input value={formAddress} onChange={e => setFormAddress(e.target.value)} placeholder="Rua / Av..." className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Número</Label>
                    <Input value={formNumber} onChange={e => setFormNumber(e.target.value)} placeholder="Nº" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Complemento</Label>
                    <Input value={formComplement} onChange={e => setFormComplement(e.target.value)} placeholder="Apto, Bloco..." className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Bairro</Label>
                    <Input value={formNeighborhood} onChange={e => setFormNeighborhood(e.target.value)} placeholder="Bairro" className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cidade</Label>
                    <Input value={formCity} onChange={e => setFormCity(e.target.value)} placeholder="Cidade" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">UF</Label>
                    <Input value={formState} onChange={e => setFormState(e.target.value.toUpperCase())} maxLength={2} placeholder="UF" className="h-8.5 text-xs rounded-xl uppercase font-mono" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cód. IBGE</Label>
                    <Input value={formIbgeCode} onChange={e => setFormIbgeCode(e.target.value)} placeholder="3301009" className="h-8.5 text-xs rounded-xl font-mono" />
                  </div>
                </div>
              </div>


              {/* Switch: Mensalista / Contrato Long Stay */}
              <div className="p-3 bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/60 rounded-2xl flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">Cliente Mensalista / Contrato Long Stay</span>
                    <span className="text-[11px] text-muted-foreground">Reservas deste cliente ganham destaque no Livro de Reservas</span>
                  </div>
                </div>
                <Switch checked={formIsMonthlyGuest} onCheckedChange={setFormIsMonthlyGuest} />
              </div>

              {/* Switch: Auto-Emitir Nota Fiscal (NFS-e) */}
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100 block">Auto-Emitir Nota Fiscal (NFS-e) no Check-out</span>
                    <span className="text-[11px] text-muted-foreground">Emite e envia NFS-e no WhatsApp deste hóspede no check-out</span>
                  </div>
                </div>
                <Switch checked={formAutoInvoice} onCheckedChange={setFormAutoInvoice} />
              </div>

              {/* Tarifa Fixa Acordada (Hóspede PF — Ignora Mapa de Tarifas no PMS e na Sofia) */}
              <div className="p-3.5 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/75 border border-[#C5A059]/45 rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-extrabold text-[#091E26] dark:text-[#E5C98B] block">
                      💎 Tarifa Fixa Acordada (PMS + Assistente de Reservas Sofia)
                    </span>
                    <span className="text-[10px] text-muted-foreground block">
                      Ignora o Mapa de Tarifas tanto no PMS quanto nas cotações/pré-reservas da Sofia pelo WhatsApp (diária e limpeza integradas a Pagamentos e NFS-e).
                    </span>
                  </div>
                  <Switch checked={formHasFixedRate} onCheckedChange={setFormHasFixedRate} />
                </div>

                {formHasFixedRate && (
                  <div className="pt-2 border-t border-[#C5A059]/25 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Diária Fixa (R$) *</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={formFixedDailyRate}
                          onChange={e => setFormFixedDailyRate(e.target.value)}
                          placeholder="Ex: 200"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] font-bold">Taxa de Limpeza Fixa (R$)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={formFixedCleaningFee}
                          onChange={e => setFormFixedCleaningFee(e.target.value)}
                          placeholder="Vazio ou 0 = isento (não cobra)"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Diária p/ 2+ Hóspedes (Opcional)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={formFixedDailyRateDouble}
                          onChange={e => setFormFixedDailyRateDouble(e.target.value)}
                          placeholder="Vazio = mesmo valor"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Adicional Café / noite (Opcional)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={formFixedBreakfastAddon}
                          onChange={e => setFormFixedBreakfastAddon(e.target.value)}
                          placeholder="Vazio = padrão sistema (0 = incluso)"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Opção de Faturamento / Pagamento Pré-definida (Hóspede PF) */}
              <div className="p-3 bg-indigo-500/5 border border-indigo-500/20 rounded-2xl space-y-2.5">
                <div className="font-bold text-indigo-700 dark:text-indigo-300 text-xs flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>🏦 Opção de Faturamento / Pagamento Pré-Definida</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: "pix_antecipado", label: "⚡ À Vista (PIX / Padrão)", sub: "Pagamento normal" },
                    { id: "faturado_boleto", label: "🏦 Boleto Faturado", sub: `${formBoletoTermDays || 30} dias pós check-out` },
                    { id: "collect_at_checkin", label: "🏨 Cobrar no Check-in", sub: "Pagamento no balcão" }
                  ].map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setFormDefaultPaymentMode(opt.id as any)
                        if (opt.id === "faturado_boleto") setFormAutoInvoice(true)
                      }}
                      className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                        formDefaultPaymentMode === opt.id
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                          : "bg-background border-border text-foreground hover:border-indigo-400"
                      }`}
                    >
                      <span className="text-[11px] font-bold block">{opt.label}</span>
                      <span className={`text-[9.5px] block ${formDefaultPaymentMode === opt.id ? "text-indigo-100" : "text-muted-foreground"}`}>
                        {opt.sub}
                      </span>
                    </button>
                  ))}
                </div>

                {formDefaultPaymentMode === "faturado_boleto" && (
                  <div className="pt-2 border-t border-indigo-500/20 space-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px] font-semibold">Prazo Padrão Boleto (Dias após Check-out)</Label>
                        <div className="flex items-center gap-1">
                          {["7", "15", "28", "30"].map(d => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setFormBoletoTermDays(d)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                                formBoletoTermDays === d
                                  ? "bg-indigo-600 text-white border-indigo-600"
                                  : "bg-background border-border text-muted-foreground hover:border-indigo-400"
                              }`}
                            >
                              {d}d
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          type="number"
                          min={1}
                          value={formBoletoTermDays}
                          onChange={e => setFormBoletoTermDays(e.target.value)}
                          placeholder="Ex: 30"
                          className="h-8 text-xs rounded-xl font-mono"
                        />
                        <select
                          value={formBoletoConsumptionMode}
                          onChange={e =>
                            setFormBoletoConsumptionMode(
                              e.target.value === "separate"
                                ? "separate"
                                : e.target.value === "single"
                                ? "single"
                                : "not_billed"
                            )
                          }
                          className="w-full h-8 px-2 text-xs rounded-xl border border-border bg-background font-semibold"
                        >
                          <option value="not_billed">Consumo: Hóspede paga (PIX/Cartão)</option>
                          <option value="single">Consumo: 1 Boleto Unificado</option>
                          <option value="separate">Consumo: 2 Boletos Separados</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <Input
                    value={formFinRespName}
                    onChange={e => setFormFinRespName(e.target.value)}
                    placeholder="Nome Resp. Financeiro"
                    className="h-8 text-xs rounded-xl"
                  />
                  <Input
                    value={formFinRespEmail}
                    onChange={e => setFormFinRespEmail(e.target.value)}
                    placeholder="E-mails Notas/Boletos (separe por ;)"
                    className="h-8 text-xs rounded-xl"
                  />
                  <Input
                    type="tel"
                    inputMode="tel"
                    value={formFinRespPhone}
                    onChange={e => setFormFinRespPhone(formatSmartPhone(e.target.value))}
                    placeholder="WhatsApp Resp. Fin."
                    className="h-8 text-xs rounded-xl font-mono"
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-semibold pt-0.5">
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={formRecGuest} onChange={e => setFormRecGuest(e.target.checked)} /> 👤 Hóspede</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={formRecRequester} onChange={e => setFormRecRequester(e.target.checked)} /> 📋 Solicitante</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={formRecCompany} onChange={e => setFormRecCompany(e.target.checked)} /> 🏢 Empresa</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={formRecFinResp} onChange={e => setFormRecFinResp(e.target.checked)} /> 💼 Resp. Financeiro</label>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="font-bold">Observações / Preferências</Label>
                <Textarea value={formNotes} onChange={e => setFormNotes(e.target.value)} rows={2} className="text-xs rounded-xl" />
              </div>

              {/* Anexo de Documento Oficial */}
              <div className="p-3 bg-muted/20 border border-border rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="font-bold flex items-center gap-1.5 text-xs">
                    <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                    <span>Documento Oficial (RG, CNH, Passaporte)</span>
                  </Label>
                  {formDocPhotoUrl && (
                    <Badge className="bg-emerald-600 text-white text-[9px] py-0 px-1 font-bold">
                      ✓ Anexado
                    </Badge>
                  )}
                </div>

                <input
                  ref={guestDocInputRef}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp,image/jpg"
                  onChange={(e) => handleGuestDocSelect(e, false)}
                  className="hidden"
                />

                {!formDocPhotoUrl ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={uploadingGuestDoc}
                    onClick={() => guestDocInputRef.current?.click()}
                    className="w-full text-xs h-8 rounded-xl font-bold flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{uploadingGuestDoc ? "Processando..." : "Anexar Foto ou PDF do Documento"}</span>
                  </Button>
                ) : (
                  <div className="flex items-center justify-between p-2 bg-background border border-border rounded-xl text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-primary shrink-0" />
                      <span className="truncate text-[11px] font-medium">{formDocFileName || "documento_anexado"}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => guestDocInputRef.current?.click()}
                        className="text-[10px] h-6 px-1.5"
                      >
                        Trocar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setFormDocPhotoUrl("");
                          setFormDocFileName("");
                        }}
                        className="text-[10px] h-6 px-1.5 text-rose-600 hover:text-rose-700"
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setGuestModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingGuest} className="rounded-xl h-9 text-xs font-bold bg-primary text-primary-foreground">
                  {savingGuest ? "Salvando..." : "Salvar Hóspede"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── MODAL CADASTRO/EDIÇÃO DE EMPRESA ── */}
        <Dialog open={companyModalOpen} onOpenChange={setCompanyModalOpen}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-3xl max-h-[90vh] overflow-y-auto p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Building2 className="w-5 h-5 text-indigo-600" />
                <span>{editingCompany ? "Editar Empresa (PJ)" : "Nova Empresa (PJ)"}</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Cadastro único corporativo: defina se a empresa apenas recebe NFS-e ou também faz reservas e faturamento a prazo.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveCompany} className="space-y-3 pt-2 text-xs">
              {/* Papel da Empresa */}
              <div className="p-2.5 bg-muted/30 border border-border rounded-2xl space-y-1.5">
                <Label className="font-bold text-[11px] block">Como esta empresa atua no hotel?</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCompAllowsDirectReservations(false)
                      setCompBillingEnabled(false)
                      setCompDefaultPaymentMode("pix_antecipado")
                    }}
                    className={`p-2 rounded-xl border text-[11px] font-bold text-left transition-all cursor-pointer ${
                      !compAllowsDirectReservations
                        ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                        : "bg-background border-border text-slate-700 dark:text-slate-300 hover:border-emerald-500/60"
                    }`}
                  >
                    <span className="block">🧾 Só Tomadora de Nota (NFS-e)</span>
                    <span className={`text-[9.5px] font-normal block ${!compAllowsDirectReservations ? "text-emerald-50" : "text-muted-foreground"}`}>
                      Hóspede reserva/paga, CNPJ sai na nota
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompAllowsDirectReservations(true)}
                    className={`p-2 rounded-xl border text-[11px] font-bold text-left transition-all cursor-pointer ${
                      compAllowsDirectReservations
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                        : "bg-background border-border text-slate-700 dark:text-slate-300 hover:border-indigo-500/60"
                    }`}
                  >
                    <span className="block">🏢 Também Solicita Reservas</span>
                    <span className={`text-[9.5px] font-normal block ${compAllowsDirectReservations ? "text-indigo-100" : "text-muted-foreground"}`}>
                      Parceira corporativa / reservas diretas
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="font-bold">CNPJ *</Label>
                  <div className="flex gap-1.5">
                    <Input 
                      value={compCnpj} 
                      onChange={e => {
                        setCompCnpj(e.target.value)
                        handleLookupCnpj(e.target.value)
                      }} 
                      required 
                      placeholder="00.000.000/0000-00"
                      className="h-9 text-xs rounded-xl font-mono" 
                    />
                    {loadingCnpj && <RefreshCw className="w-4 h-4 animate-spin text-primary self-center" />}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Telefone / WhatsApp (Opcional)</Label>
                  <Input type="tel" inputMode="tel" value={compPhone} onChange={e => setCompPhone(formatSmartPhone(e.target.value))} placeholder="(00) 0000-0000" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="font-bold">Razão Social *</Label>
                <Input value={compCorporateName} onChange={e => setCompCorporateName(e.target.value)} required className="h-9 text-xs rounded-xl" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="font-bold">Nome Fantasia</Label>
                  <Input value={compTradeName} onChange={e => setCompTradeName(e.target.value)} className="h-9 text-xs rounded-xl" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Contato / Responsável (Opcional)</Label>
                  <Input value={compContactPerson} onChange={e => setCompContactPerson(e.target.value)} placeholder="Ex: Gestor de RH" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="font-bold">Inscrição Estadual (IE)</Label>
                  <Input value={compStateReg} onChange={e => setCompStateReg(e.target.value)} placeholder="Isento / Nº" className="h-9 text-xs rounded-xl" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Inscrição Municipal (IM)</Label>
                  <Input value={compMunReg} onChange={e => setCompMunReg(e.target.value)} placeholder="Nº de Inscrição" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              {/* Setor Financeiro — Boletos e Notas Fiscais (Separado dos Solicitantes) */}
              <div className="p-3.5 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/80 border border-[#0F3D4C]/30 dark:border-[#C5A059]/35 rounded-2xl space-y-2.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div>
                    <Label className="font-extrabold text-xs text-[#091E26] dark:text-[#E5C98B] flex items-center gap-1.5">
                      <Receipt className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#C5A059]" />
                      <span>Setor Financeiro — Boletos e Notas Fiscais (NFS-e)</span>
                    </Label>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      E-mails e WhatsApps do financeiro/contas a pagar. Recebem <strong>exclusivamente boletos e notas fiscais</strong> (não recebem confirmações operacionais de reserva).
                    </p>
                  </div>
                  <div className="flex items-center gap-1 flex-wrap">
                    <Badge className="text-[9.5px] font-bold bg-[#0F3D4C] text-white border-0 px-1.5 py-0.5">
                      ✓ Boletos &amp; NFS-e
                    </Badge>
                    <Badge variant="outline" className="text-[9.5px] font-semibold border-border text-muted-foreground px-1.5 py-0.5">
                      ✗ Sem confirmação de reserva
                    </Badge>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">Responsável / Setor Financeiro (Opcional)</Label>
                    <Input
                      value={compFinRespName}
                      onChange={e => setCompFinRespName(e.target.value)}
                      placeholder="Ex: Contas a Pagar / Maria Financeiro"
                      className="h-8.5 text-xs rounded-xl bg-background"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">
                      E-mails para Boletos e Notas {compBillingEnabled ? "" : "(Opcional)"}
                    </Label>
                    <Input
                      type="text"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={compFinancialEmail}
                      onChange={e => {
                        setCompFinancialEmail(e.target.value)
                        setCompFinRespEmail(e.target.value)
                      }}
                      placeholder="financeiro@empresa.com; fiscal@empresa.com"
                      className="h-8.5 text-xs rounded-xl bg-background"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Separe múltiplos e-mails por ponto e vírgula (<code className="font-mono">;</code>).
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[11px] font-bold">
                      Telefones / WhatsApp Financeiro (Boletos e Notas)
                    </Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCompFinancialPhonesList(prev => [...prev, ""])}
                      className="h-6.5 px-2 text-[10px] font-bold rounded-lg border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10 gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Adicionar WhatsApp</span>
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {compFinancialPhonesList.map((finPhone, fIdx) => (
                      <div key={`fin_phone_${fIdx}`} className="flex items-center gap-1">
                        <Input
                          type="tel"
                          inputMode="tel"
                          value={finPhone}
                          onChange={e => {
                            const formatted = formatSmartPhone(e.target.value)
                            setCompFinancialPhonesList(prev => {
                              const next = prev.map((it, i) => (i === fIdx ? formatted : it))
                              setCompFinRespPhone(next.find(p => p.trim()) || "")
                              return next
                            })
                          }}
                          placeholder={`WhatsApp Financeiro ${fIdx + 1} — (22) 99999-9999`}
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                        {compFinancialPhonesList.length > 1 && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() =>
                              setCompFinancialPhonesList(prev => {
                                const next = prev.filter((_, i) => i !== fIdx)
                                setCompFinRespPhone(next.find(p => p.trim()) || "")
                                return next.length > 0 ? next : [""]
                              })
                            }
                            className="h-8 w-8 text-rose-500 hover:bg-rose-500/10 rounded-lg shrink-0 cursor-pointer"
                            aria-label="Remover telefone financeiro"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Funcionários Solicitantes da Empresa (Quem solicita reservas — separado de hóspedes e do financeiro) */}
              <div className="p-3.5 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/70 border border-[#C5A059]/45 rounded-2xl space-y-2.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div>
                    <Label className="font-extrabold text-xs text-[#091E26] dark:text-[#E5C98B] flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#C5A059]" />
                      <span>Funcionários Solicitantes da Empresa ({compRequesters.length})</span>
                    </Label>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      Quem solicita reservas pela empresa (RH, Logística, Compras etc.). Recebem <strong>Confirmação de Reserva + Boletos/NFS-e</strong> e têm <strong>acesso à Central da Empresa</strong> (status, 2ª via e notas). Não se mistura com hóspedes.
                    </p>
                    <div className="flex items-center gap-1 flex-wrap mt-1.5">
                      <Badge className="text-[9.5px] font-bold bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 px-1.5 py-0">
                        ✓ Confirmação de Reserva
                      </Badge>
                      <Badge className="text-[9.5px] font-bold bg-[#0F3D4C] text-white border-0 px-1.5 py-0">
                        ✓ Boletos &amp; NFS-e
                      </Badge>
                      <Badge variant="outline" className="text-[9.5px] font-bold border-[#C5A059]/60 text-[#0F3D4C] dark:text-[#E5C98B] px-1.5 py-0">
                        ✓ Acesso à Central da Empresa
                      </Badge>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setCompRequesters(prev => [
                        ...prev,
                        { name: "", phone: "", email: "", role: "", isDefault: prev.length === 0 }
                      ])
                    }
                    className="h-7 px-2.5 text-[11px] font-bold rounded-xl border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10 gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Adicionar Solicitante</span>
                  </Button>
                </div>

                {compRequesters.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground italic">
                    Nenhum solicitante cadastrado ainda. Clique em "+ Adicionar Solicitante" ou cadastre direto ao criar uma reserva.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {compRequesters.map((reqItem, idx) => (
                      <div key={reqItem.id || `req_row_${idx}`} className="p-2 rounded-xl bg-background border border-border/80 space-y-1.5">
                        <div className="grid grid-cols-12 gap-1.5 items-center">
                          <Input
                            value={reqItem.name}
                            onChange={e => {
                              const val = e.target.value
                              setCompRequesters(prev => prev.map((it, i) => i === idx ? { ...it, name: val } : it))
                            }}
                            placeholder="Nome do Solicitante *"
                            className="col-span-5 h-8 text-xs rounded-xl"
                          />
                          <Input
                            value={reqItem.role}
                            onChange={e => {
                              const val = e.target.value
                              setCompRequesters(prev => prev.map((it, i) => i === idx ? { ...it, role: val } : it))
                            }}
                            placeholder="Cargo / Setor (ex: RH)"
                            className="col-span-4 h-8 text-xs rounded-xl"
                          />
                          <div className="col-span-3 flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant={reqItem.isDefault ? "default" : "outline"}
                              onClick={() =>
                                setCompRequesters(prev => prev.map((it, i) => ({ ...it, isDefault: i === idx })))
                              }
                              title="Marcar como contato principal da empresa"
                              className={`h-7 px-2 text-[10px] font-bold rounded-lg gap-1 cursor-pointer ${
                                reqItem.isDefault
                                  ? "bg-[#0F3D4C] hover:bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40"
                                  : "text-muted-foreground"
                              }`}
                            >
                              <Star className={`w-3 h-3 ${reqItem.isDefault ? "fill-[#C5A059] text-[#C5A059]" : ""}`} />
                              <span className="hidden sm:inline">{reqItem.isDefault ? "Principal" : "Padrão"}</span>
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() => setCompRequesters(prev => prev.filter((_, i) => i !== idx))}
                              className="h-7 w-7 text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                              aria-label="Remover solicitante"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          <Input
                            type="tel"
                            inputMode="tel"
                            value={reqItem.phone}
                            onChange={e => {
                              const val = formatSmartPhone(e.target.value)
                              setCompRequesters(prev => prev.map((it, i) => i === idx ? { ...it, phone: val } : it))
                            }}
                            placeholder="WhatsApp (22) 99999-9999"
                            className="h-8 text-xs rounded-xl"
                          />
                          <Input
                            type="text"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            value={reqItem.email}
                            onChange={e => {
                              const val = e.target.value
                              setCompRequesters(prev => prev.map((it, i) => i === idx ? { ...it, email: val } : it))
                            }}
                            placeholder="E-mail do solicitante (opcional)"
                            className="h-8 text-xs rounded-xl"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Endereço Fiscal da Empresa */}
              <div className="p-3 bg-muted/20 border border-border rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="font-bold flex items-center gap-1.5 text-xs text-foreground">
                    <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Endereço Fiscal para NFS-e</span>
                  </Label>
                  {loadingCompanyCep && <RefreshCw className="w-3.5 h-3.5 animate-spin text-primary" />}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">CEP</Label>
                    <Input 
                      value={compCep} 
                      onChange={e => {
                        setCompCep(e.target.value)
                        handleLookupCompanyCep(e.target.value)
                      }} 
                      placeholder="00000-000" 
                      className="h-8.5 text-xs rounded-xl font-mono" 
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Logradouro / Endereço</Label>
                    <Input value={compAddress} onChange={e => setCompAddress(e.target.value)} placeholder="Av. / Rua..." className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Número</Label>
                    <Input value={compNumber} onChange={e => setCompNumber(e.target.value)} placeholder="Nº" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Complemento</Label>
                    <Input value={compComplement} onChange={e => setCompComplement(e.target.value)} placeholder="Sala, Andar..." className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Bairro</Label>
                    <Input value={compNeighborhood} onChange={e => setCompNeighborhood(e.target.value)} placeholder="Bairro" className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cidade</Label>
                    <Input value={compCity} onChange={e => setCompCity(e.target.value)} placeholder="Cidade" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">UF</Label>
                    <Input value={compState} onChange={e => setCompState(e.target.value.toUpperCase())} maxLength={2} placeholder="UF" className="h-8.5 text-xs rounded-xl uppercase font-mono" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cód. IBGE</Label>
                    <Input value={compIbgeCode} onChange={e => setCompIbgeCode(e.target.value)} placeholder="3301009" className="h-8.5 text-xs rounded-xl font-mono" />
                  </div>
                </div>
              </div>

              {/* Tarifa Corporativa Acordada (Flexível por Duração — Ignora Mapa de Tarifas) */}
              <div className="p-3.5 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/75 border border-[#C5A059]/45 rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-[#091E26] dark:text-[#E5C98B] text-xs">
                      💎 Tarifa Corporativa Acordada (PMS + Assistente de Reservas Sofia)
                    </div>
                    <span className="text-[10px] text-muted-foreground block">
                      Ignora o Mapa de Tarifas no PMS e nas cotações da Sofia pelo WhatsApp (inclui solicitantes cadastrados na empresa). Configure valor fixo único, faixas por duração ou 1ª diária + demais; deixe limpeza vazia ou 0 para isentar.
                    </span>
                  </div>
                  <Switch checked={compHasFixedRate} onCheckedChange={setCompHasFixedRate} />
                </div>

                {compHasFixedRate && (
                  <div className="pt-2.5 border-t border-[#C5A059]/25 space-y-3">
                    {/* Seletor do modelo de precificação (3 radio cards) */}
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold text-[#091E26] dark:text-[#E5C98B]">
                        Modelo de Tarifa Corporativa
                      </Label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5" role="radiogroup" aria-label="Modelo de tarifa corporativa">
                        {[
                          {
                            id: "flat" as FixedRateMode,
                            title: "Valor Fixo Único",
                            desc: "Mesma diária em qualquer estadia",
                          },
                          {
                            id: "duration_tiers" as FixedRateMode,
                            title: "Faixas por Duração",
                            desc: "Ex: 1d = R$ 200 • 2+d = R$ 190 todas",
                          },
                          {
                            id: "first_night_extra" as FixedRateMode,
                            title: "1ª Diária + Demais",
                            desc: "Ex: 1ª R$ 200 • 2ª em diante R$ 190",
                          },
                        ].map((modeOpt) => {
                          const active = compFixedRateMode === modeOpt.id
                          return (
                            <button
                              key={modeOpt.id}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                setCompFixedRateMode(modeOpt.id)
                                if (modeOpt.id === "duration_tiers" && compFixedDurationTiers.length === 0) {
                                  setCompFixedDurationTiers([
                                    { minNights: "1", rate: compFixedDailyRate || "200" },
                                    { minNights: "2", rate: compFixedAdditionalDailyRate || "190" },
                                  ])
                                }
                                if (modeOpt.id === "first_night_extra") {
                                  if (!compFixedDailyRate) setCompFixedDailyRate(compFixedDurationTiers[0]?.rate || "200")
                                  if (!compFixedAdditionalDailyRate) setCompFixedAdditionalDailyRate(compFixedDurationTiers[1]?.rate || "190")
                                }
                              }}
                              className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                active
                                  ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059] shadow-xs"
                                  : "bg-background border-border text-foreground hover:border-[#C5A059]/60"
                              }`}
                            >
                              <span className="text-[11px] font-extrabold block">{modeOpt.title}</span>
                              <span className={`text-[9.5px] block mt-0.5 ${active ? "text-[#E5C98B]/80" : "text-muted-foreground"}`}>
                                {modeOpt.desc}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Campos específicos por modelo */}
                    {compFixedRateMode === "flat" && (
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">Diária Fixa (R$) *</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={compFixedDailyRate}
                            onChange={e => setCompFixedDailyRate(e.target.value)}
                            placeholder="Ex: 200"
                            className="h-8 text-xs rounded-xl font-mono bg-background"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">Taxa de Limpeza Fixa (R$)</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={compFixedCleaningFee}
                            onChange={e => setCompFixedCleaningFee(e.target.value)}
                            placeholder="Ex: 20 (0 = isento)"
                            className="h-8 text-xs rounded-xl font-mono bg-background"
                          />
                        </div>
                      </div>
                    )}

                    {compFixedRateMode === "duration_tiers" && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <Label className="text-[11px] font-bold">
                            Faixas por Quantidade de Diárias (aplica o valor da faixa em todas as noites)
                          </Label>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setCompFixedDurationTiers([
                                  { minNights: "1", rate: "200" },
                                  { minNights: "2", rate: "190" },
                                ])
                              }
                              className="h-6.5 px-2 text-[10px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10 rounded-lg cursor-pointer"
                            >
                              Padrão 200 / 190
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                const lastMin = compFixedDurationTiers.reduce(
                                  (max, t) => Math.max(max, Number(t.minNights) || 0),
                                  0
                                )
                                const lastRate = compFixedDurationTiers[compFixedDurationTiers.length - 1]?.rate || "180"
                                setCompFixedDurationTiers(prev => [
                                  ...prev,
                                  { minNights: String(Math.max(1, lastMin + 1)), rate: String(Math.max(0, Number(lastRate) - 10)) },
                                ])
                              }}
                              className="h-6.5 px-2 text-[10px] font-bold rounded-lg border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Adicionar Faixa</span>
                            </Button>
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          {compFixedDurationTiers.map((tier, tIdx) => (
                            <div key={`tier_${tIdx}`} className="grid grid-cols-12 gap-1.5 items-center bg-background p-1.5 rounded-xl border border-border">
                              <div className="col-span-5 flex items-center gap-1.5">
                                <span className="text-[10.5px] font-semibold text-muted-foreground whitespace-nowrap">
                                  A partir de
                                </span>
                                <Input
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={tier.minNights}
                                  onChange={e =>
                                    setCompFixedDurationTiers(prev =>
                                      prev.map((it, i) => (i === tIdx ? { ...it, minNights: e.target.value } : it))
                                    )
                                  }
                                  className="h-7.5 w-16 text-xs rounded-lg font-mono text-center"
                                />
                                <span className="text-[10.5px] font-semibold text-muted-foreground">
                                  {Number(tier.minNights) === 1 ? "diária" : "diárias"}
                                </span>
                              </div>
                              <div className="col-span-5 flex items-center gap-1.5">
                                <span className="text-[10.5px] font-bold text-muted-foreground">R$</span>
                                <Input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={tier.rate}
                                  onChange={e =>
                                    setCompFixedDurationTiers(prev =>
                                      prev.map((it, i) => (i === tIdx ? { ...it, rate: e.target.value } : it))
                                    )
                                  }
                                  placeholder="190"
                                  className="h-7.5 text-xs rounded-lg font-mono"
                                />
                                <span className="text-[10px] text-muted-foreground whitespace-nowrap">/noite</span>
                              </div>
                              <div className="col-span-2 flex justify-end">
                                {compFixedDurationTiers.length > 1 && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() =>
                                      setCompFixedDurationTiers(prev => prev.filter((_, i) => i !== tIdx))
                                    }
                                    className="h-7 w-7 text-rose-500 hover:bg-rose-500/10 rounded-lg cursor-pointer"
                                    aria-label="Remover faixa"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                          <div className="space-y-1">
                            <Label className="text-[11px] font-bold">Taxa de Limpeza Fixa (R$)</Label>
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              value={compFixedCleaningFee}
                              onChange={e => setCompFixedCleaningFee(e.target.value)}
                              placeholder="Ex: 20 (0 = isento)"
                              className="h-8 text-xs rounded-xl font-mono bg-background"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {compFixedRateMode === "first_night_extra" && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">1ª Diária (R$) *</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={compFixedDailyRate}
                            onChange={e => setCompFixedDailyRate(e.target.value)}
                            placeholder="Ex: 200"
                            className="h-8 text-xs rounded-xl font-mono bg-background"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">Demais Diárias — 2ª+ (R$) *</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={compFixedAdditionalDailyRate}
                            onChange={e => setCompFixedAdditionalDailyRate(e.target.value)}
                            placeholder="Ex: 190"
                            className="h-8 text-xs rounded-xl font-mono bg-background"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold">Taxa de Limpeza Fixa (R$)</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={compFixedCleaningFee}
                            onChange={e => setCompFixedCleaningFee(e.target.value)}
                            placeholder="Ex: 20 (0 = isento)"
                            className="h-8 text-xs rounded-xl font-mono bg-background"
                          />
                        </div>
                      </div>
                    )}

                    {/* Simulação ao vivo (1, 2 e 3 noites) */}
                    {(() => {
                      const draftEntity = {
                        hasFixedRate: true,
                        fixedRateMode: compFixedRateMode,
                        fixedDailyRate:
                          compFixedRateMode === "duration_tiers"
                            ? Number(compFixedDurationTiers[0]?.rate || 0)
                            : Number(String(compFixedDailyRate || "").replace(",", ".")),
                        fixedAdditionalDailyRate:
                          compFixedRateMode === "first_night_extra"
                            ? Number(String(compFixedAdditionalDailyRate || "").replace(",", "."))
                            : null,
                        fixedDurationTiers:
                          compFixedRateMode === "duration_tiers"
                            ? compFixedDurationTiers
                                .map((t) => ({
                                  minNights: Math.max(1, Math.round(Number(t.minNights || 1))),
                                  rate: Number(String(t.rate || "").replace(",", ".")),
                                }))
                                .filter((t) => Number.isFinite(t.rate) && t.rate >= 0)
                            : [],
                        fixedCleaningFee: Number(String(compFixedCleaningFee || "0").replace(",", ".")) || 0,
                      }
                      const sim1 = resolveEntityFixedTariff(draftEntity, "company", { nights: 1 })
                      const sim2 = resolveEntityFixedTariff(draftEntity, "company", { nights: 2 })
                      const sim3 = resolveEntityFixedTariff(draftEntity, "company", { nights: 3 })
                      if (!sim1 || !sim2 || !sim3) return null
                      const sumArr = (arr: number[]) => arr.reduce((a, b) => a + b, 0)
                      const fmtBRL = (v: number) => `R$ ${v.toFixed(0)}`
                      return (
                        <div className="p-2 rounded-xl bg-[#091E26] text-[#F8FAFC] border border-[#C5A059]/45 text-[10.5px] space-y-0.5">
                          <div className="font-bold text-[#E5C98B]">
                            Prévia automática ao criar reserva (sem contar limpeza de {fmtBRL(sim1.cleaningFee)}):
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[#F8FAFC]/90 font-mono">
                            <span>1 noite = <strong>{fmtBRL(sumArr(sim1.nightRates))}</strong></span>
                            <span>• 2 noites = <strong>{fmtBRL(sumArr(sim2.nightRates))}</strong> ({sim2.nightRates.map(r => r.toFixed(0)).join(" + ")})</span>
                            <span>• 3 noites = <strong>{fmtBRL(sumArr(sim3.nightRates))}</strong> ({sim3.nightRates.map(r => r.toFixed(0)).join(" + ")})</span>
                          </div>
                        </div>
                      )
                    })()}

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Diária p/ 2+ Hóspedes (Opcional)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={compFixedDailyRateDouble}
                          onChange={e => setCompFixedDailyRateDouble(e.target.value)}
                          placeholder="Vazio = mesmo valor"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px] text-muted-foreground">Adicional Café / noite (Opcional)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={compFixedBreakfastAddon}
                          onChange={e => setCompFixedBreakfastAddon(e.target.value)}
                          placeholder="Vazio = sem acréscimo"
                          className="h-8 text-xs rounded-xl font-mono bg-background"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Opção de Faturamento Pré-definida da Empresa (Boleto Inter / À Vista / Check-in) */}
              <div className="p-3 bg-indigo-500/5 border border-indigo-500/20 rounded-2xl space-y-2.5">
                <div>
                  <div className="font-bold text-indigo-700 dark:text-indigo-300 text-xs">
                    🏦 Opção de Faturamento Pré-Definida da Empresa
                  </div>
                  <span className="text-[10px] text-muted-foreground block">
                    Já vem selecionada automaticamente toda vez que esta empresa for escolhida na reserva
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: "pix_antecipado", label: "⚡ À Vista (PIX / Padrão)", sub: "Sem boleto a prazo" },
                    { id: "faturado_boleto", label: "🏦 Boleto Faturado", sub: `${compBoletoTermDays || 30} dias pós check-out` },
                    { id: "collect_at_checkin", label: "🏨 Cobrar no Check-in", sub: "Pagamento no balcão" }
                  ].map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        const mode = opt.id as "pix_antecipado" | "faturado_boleto" | "collect_at_checkin"
                        setCompDefaultPaymentMode(mode)
                        const isFat = mode === "faturado_boleto"
                        setCompBillingEnabled(isFat)
                        if (mode !== "pix_antecipado") {
                          setCompAllowsDirectReservations(true)
                        }
                        if (isFat && !compBillingTerms) {
                          setCompBillingTerms(`${Number(compBoletoTermDays) || 30} dias`)
                        }
                      }}
                      className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                        compDefaultPaymentMode === opt.id
                          ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                          : "bg-background border-border text-foreground hover:border-indigo-400"
                      }`}
                    >
                      <span className="text-[11px] font-bold block">{opt.label}</span>
                      <span className={`text-[9.5px] block ${compDefaultPaymentMode === opt.id ? "text-indigo-100" : "text-muted-foreground"}`}>
                        {opt.sub}
                      </span>
                    </button>
                  ))}
                </div>

                {compDefaultPaymentMode === "faturado_boleto" && (
                  <div className="pt-2 border-t border-indigo-500/20 space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px] font-semibold">Prazo Padrão (Dias após Check-out)</Label>
                        <div className="flex items-center gap-1">
                          {["7", "15", "28", "30"].map(d => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => {
                                setCompBoletoTermDays(d)
                                setCompBillingTerms(`${d} dias`)
                              }}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border cursor-pointer transition-colors ${
                                compBoletoTermDays === d
                                  ? "bg-indigo-600 text-white border-indigo-600"
                                  : "bg-background border-border text-muted-foreground hover:border-indigo-400"
                              }`}
                            >
                              {d}d
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          type="number"
                          min={1}
                          value={compBoletoTermDays}
                          onChange={e => {
                            setCompBoletoTermDays(e.target.value)
                            if (e.target.value) setCompBillingTerms(`${e.target.value} dias`)
                          }}
                          placeholder="Ex: 30"
                          className="h-8 text-xs rounded-xl font-mono"
                        />
                        <Input
                          value={compBillingTerms}
                          onChange={e => setCompBillingTerms(e.target.value)}
                          placeholder="Condição (Ex: 30 dias)"
                          className="h-8 text-xs rounded-xl"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold">Consumo (Frigobar) também é faturado?</Label>
                      <select
                        value={compBoletoConsumptionMode}
                        onChange={e =>
                          setCompBoletoConsumptionMode(
                            e.target.value === "separate"
                              ? "separate"
                              : e.target.value === "single"
                              ? "single"
                              : "not_billed"
                          )
                        }
                        className="w-full h-8 px-2 text-xs rounded-xl border border-border bg-background font-semibold"
                      >
                        <option value="not_billed">Não — Hóspede paga consumo via PIX/Cartão pós-check-out</option>
                        <option value="single">Sim — 1 Boleto Unificado (Hospedagem + Consumo juntos)</option>
                        <option value="separate">Sim — 2 Boletos Separados (1 Hospedagem + 1 Consumo)</option>
                      </select>
                    </div>

                    {compBoletoConsumptionMode === "separate" && (
                      <div className="p-2 rounded-xl bg-background border border-border space-y-1.5">
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={compConsumptionSamePayer}
                            onChange={e => setCompConsumptionSamePayer(e.target.checked)}
                          />
                          <span>Mesma empresa e mesmo vencimento nos 2 boletos</span>
                        </label>
                        {!compConsumptionSamePayer && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <div className="space-y-0.5">
                              <Label className="text-[10px] text-muted-foreground">Quem paga o Consumo?</Label>
                              <select
                                value={compConsumptionPayerType}
                                onChange={e => setCompConsumptionPayerType(e.target.value === "company" ? "company" : "guest")}
                                className="w-full h-8 px-2 text-[11px] rounded-lg border border-border bg-background font-semibold"
                              >
                                <option value="guest">👤 Hóspede (PF)</option>
                                <option value="company">🏢 Empresa (PJ)</option>
                              </select>
                            </div>
                            <div className="space-y-0.5">
                              <Label className="text-[10px] text-muted-foreground">Prazo 2º Boleto (dias)</Label>
                              <Input
                                type="number"
                                min={1}
                                value={compConsumptionTermDays}
                                onChange={e => setCompConsumptionTermDays(e.target.value)}
                                className="h-8 text-[11px] rounded-lg font-mono"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                  </div>
                )}

                {/* Regras de Entrega de NFS-e / Boletos & Sigilo Tarifário (Sempre visível para qualquer empresa) */}
                <div className="pt-2.5 mt-2 border-t border-[#0F3D4C]/15 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className={`flex items-start gap-2 p-2.5 rounded-xl border cursor-pointer transition-colors ${compHideFinancialForGuest ? "bg-amber-500/10 border-amber-500/40" : "bg-background border-border hover:border-[#0F3D4C]/40"}`}>
                      <input
                        type="checkbox"
                        checked={compHideFinancialForGuest}
                        onChange={e => {
                          const enabled = e.target.checked
                          setCompHideFinancialForGuest(enabled)
                          if (enabled) setCompRecGuest(false)
                        }}
                        className="mt-0.5 accent-[#0F3D4C]"
                      />
                      <span className="text-[11px] leading-tight">
                        <strong className="block text-foreground">🔒 Sigilo Tarifário para Hóspede</strong>
                        <span className="text-[10px] text-muted-foreground">
                          Oculta valores, boletos e impede envio de NFS-e ao hóspede
                        </span>
                      </span>
                    </label>

                    <label className={`flex items-start gap-2 p-2.5 rounded-xl border cursor-pointer transition-colors ${compAutoEmitInvoice ? "bg-[#0F3D4C]/10 border-[#0F3D4C]/40" : "bg-background border-border hover:border-[#0F3D4C]/40"}`}>
                      <input
                        type="checkbox"
                        checked={compAutoEmitInvoice}
                        onChange={e => setCompAutoEmitInvoice(e.target.checked)}
                        className="mt-0.5 accent-[#0F3D4C]"
                      />
                      <span className="text-[11px] leading-tight">
                        <strong className="block text-foreground">⚡ Auto-emitir NFS-e no Check-out</strong>
                        <span className="text-[10px] text-muted-foreground">
                          Emite e envia automaticamente a nota ao confirmar saída
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-bold text-[#0F3D4C] dark:text-[#E5C98B]">
                      Quem recebe Notas Fiscais (NFS-e) e Boletos (WhatsApp + E-mail):
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
                      <label
                        className={`flex items-center gap-1.5 ${compHideFinancialForGuest ? "opacity-55 cursor-not-allowed" : "cursor-pointer"}`}
                        title={compHideFinancialForGuest ? "Bloqueado: Sigilo tarifário ativo para o hóspede" : "Enviar NFS-e também para o hóspede da estadia"}
                      >
                        <input
                          type="checkbox"
                          checked={compHideFinancialForGuest ? false : compRecGuest}
                          disabled={compHideFinancialForGuest}
                          onChange={e => {
                            if (compHideFinancialForGuest) return
                            setCompRecGuest(e.target.checked)
                          }}
                          className="accent-[#0F3D4C]"
                        />
                        <span>👤 Hóspede</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={compRecRequester}
                          onChange={e => setCompRecRequester(e.target.checked)}
                          className="accent-[#0F3D4C]"
                        />
                        <span>📋 Solicitante da Reserva</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={compRecCompany}
                          onChange={e => setCompRecCompany(e.target.checked)}
                          className="accent-[#0F3D4C]"
                        />
                        <span>🏢 Setor Financeiro (E-mails/WhatsApps)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={compRecFinResp}
                          onChange={e => setCompRecFinResp(e.target.checked)}
                          className="accent-[#0F3D4C]"
                        />
                        <span>💼 Resp. Financeiro</span>
                      </label>
                    </div>
                    {compHideFinancialForGuest && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300">
                        🔒 Sigilo tarifário ativo para hóspede — a opção <strong>Hóspede</strong> está bloqueada e as notas/boletos irão somente para os destinatários corporativos marcados.
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="font-bold">Observações Internas</Label>
                <Textarea value={compNotes} onChange={e => setCompNotes(e.target.value)} rows={2} className="text-xs rounded-xl" placeholder="Anotações de faturamento..." />
              </div>

              <DialogFooter className="gap-2 pt-2 flex-wrap sm:flex-nowrap">
                {editingCompany && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => promptDeleteCompany(editingCompany)}
                    disabled={savingCompany}
                    className="rounded-xl h-9 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1.5 sm:mr-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Excluir Empresa</span>
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => setCompanyModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingCompany} className="rounded-xl h-9 text-xs font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40">
                  {savingCompany ? "Salvando..." : "Salvar Empresa"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── MODAL CADASTRO/EDIÇÃO DE AGÊNCIA B2B ── */}
        <Dialog open={agencyModalOpen} onOpenChange={setAgencyModalOpen}>
          <DialogContent className="sm:max-w-2xl bg-card border border-border rounded-3xl max-h-[92vh] overflow-y-auto p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center gap-2">
                <Building className="w-5 h-5 text-violet-600" />
                <span>{editingAgency ? "Editar Agência Corporativa B2B" : "Nova Agência Corporativa B2B"}</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Cadastro único por CNPJ com Unidades POS, Agentes Emissores, Política Tarifária (NET / Comissionada) e Tomador NF padrão
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSaveAgency} className="space-y-4 pt-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label className="font-bold">CNPJ da Agência *</Label>
                  <div className="flex gap-1.5">
                    <Input
                      value={agencyCnpj}
                      onChange={e => {
                        setAgencyCnpj(e.target.value)
                        handleLookupAgencyCnpj(e.target.value)
                      }}
                      required
                      placeholder="00.000.000/0000-00"
                      className="h-9 text-xs rounded-xl font-mono"
                    />
                    {loadingAgencyCnpj && <RefreshCw className="w-4 h-4 animate-spin text-violet-600 self-center" />}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Telefone Geral / Plantão</Label>
                  <Input type="tel" inputMode="tel" value={agencyPhone} onChange={e => setAgencyPhone(formatSmartPhone(e.target.value))} placeholder="(11) 0000-0000" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label className="font-bold">Razão Social *</Label>
                  <Input value={agencyCorporateName} onChange={e => setAgencyCorporateName(e.target.value)} required className="h-9 text-xs rounded-xl" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Nome Fantasia (Ex: Copastur, Avipam)</Label>
                  <Input value={agencyTradeName} onChange={e => setAgencyTradeName(e.target.value)} className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <Label className="font-bold">E-mail Faturamento / Conciliação</Label>
                  <Input value={agencyFinancialEmail} onChange={e => setAgencyFinancialEmail(e.target.value)} placeholder="faturamento@agencia.com.br; fiscal@agencia.com.br" className="h-9 text-xs rounded-xl" />
                  <p className="text-[10px] text-muted-foreground">Separe múltiplos por <code className="font-mono">;</code>.</p>
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Responsável / Gestor</Label>
                  <Input value={agencyContactPerson} onChange={e => setAgencyContactPerson(e.target.value)} placeholder="Ex: Mesa Corporativa" className="h-9 text-xs rounded-xl" />
                </div>
                <div className="space-y-1">
                  <Label className="font-bold">Condição de Pagamento</Label>
                  <Input value={agencyBillingTerms} onChange={e => setAgencyBillingTerms(e.target.value)} placeholder="Cartão Virtual VCN / 15 dias" className="h-9 text-xs rounded-xl" />
                </div>
              </div>

              {/* Política Tarifária & Regra de Tomador NF Padrão */}
              <div className="p-3.5 bg-violet-500/5 border border-violet-500/20 rounded-2xl space-y-2.5">
                <Label className="font-black text-violet-700 dark:text-violet-300 flex items-center gap-1.5 text-xs">
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>Política Comercial B2B & Tomador Padrão da NFS-e</span>
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Política Tarifária Padrão</Label>
                    <select
                      value={agencyDefaultRatePolicy}
                      onChange={e => {
                        const pol = e.target.value === "NET" ? "NET" : "COMISSIONADA"
                        setAgencyDefaultRatePolicy(pol)
                        if (pol === "NET") setAgencyDefaultCommissionPct(0)
                        else if (agencyDefaultCommissionPct === 0) setAgencyDefaultCommissionPct(12)
                      }}
                      className="w-full h-9 px-2.5 text-xs rounded-xl border border-border bg-background font-semibold"
                    >
                      <option value="COMISSIONADA">Comissionada (Comissão %)</option>
                      <option value="NET">Tarifa NET (0% Comissão)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Comissão Padrão (%)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      disabled={agencyDefaultRatePolicy === "NET"}
                      value={agencyDefaultRatePolicy === "NET" ? 0 : agencyDefaultCommissionPct}
                      onChange={e => setAgencyDefaultCommissionPct(Number(e.target.value) || 0)}
                      className="h-9 text-xs rounded-xl font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Tomador Padrão da NFS-e</Label>
                    <select
                      value={agencyDefaultInvoiceRecipient}
                      onChange={e => setAgencyDefaultInvoiceRecipient(e.target.value as any)}
                      className="w-full h-9 px-2.5 text-xs rounded-xl border border-border bg-background font-semibold"
                    >
                      <option value="company">Empresa Cliente (PJ)</option>
                      <option value="agency">Agência de Viagens (PJ)</option>
                      <option value="guest">Hóspede (PF)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Boleto Faturado, Responsável Financeiro & Destinatários Padrão (Agência B2B) */}
              <div className="p-3.5 bg-indigo-500/5 border border-indigo-500/20 rounded-2xl space-y-2">
                <div className="font-bold text-indigo-700 dark:text-indigo-300 text-xs">
                  🏦 Boleto Faturado a Prazo, Responsável Financeiro & Destinatários Padrão
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Prazo Padrão Boleto (Dias após Check-out)</Label>
                    <Input type="number" value={agencyBoletoTermDays} onChange={e => setAgencyBoletoTermDays(e.target.value)} className="h-8 text-xs rounded-xl font-mono" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold">Consumo (Frigobar) também é faturado?</Label>
                    <select
                      value={agencyBoletoConsumptionMode}
                      onChange={e =>
                        setAgencyBoletoConsumptionMode(
                          e.target.value === "separate"
                            ? "separate"
                            : e.target.value === "single"
                            ? "single"
                            : "not_billed"
                        )
                      }
                      className="w-full h-8 px-2 text-xs rounded-xl border border-border bg-background font-semibold"
                    >
                      <option value="not_billed">Não faturar (Hóspede paga via PIX/Cartão)</option>
                      <option value="single">Sim — 1 Boleto Unificado (Hosp + Consumo)</option>
                      <option value="separate">Sim — 2 Boletos Separados (1 Hosp + 1 Consumo)</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input value={agencyFinRespName} onChange={e => setAgencyFinRespName(e.target.value)} placeholder="Nome Resp. Financeiro" className="h-8 text-xs rounded-xl" />
                  <Input value={agencyFinRespEmail} onChange={e => setAgencyFinRespEmail(e.target.value)} placeholder="E-mails Notas/Boletos (separe por ;)" className="h-8 text-xs rounded-xl" />
                  <Input type="tel" inputMode="tel" value={agencyFinRespPhone} onChange={e => setAgencyFinRespPhone(formatSmartPhone(e.target.value))} placeholder="WhatsApp Resp. Fin." className="h-8 text-xs rounded-xl font-mono" />
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-semibold pt-0.5">
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={agencyRecGuest} onChange={e => setAgencyRecGuest(e.target.checked)} /> 👤 Hóspede</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={agencyRecRequester} onChange={e => setAgencyRecRequester(e.target.checked)} /> 📋 Solicitante</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={agencyRecCompany} onChange={e => setAgencyRecCompany(e.target.checked)} /> 🏢 Empresa/Agência</label>
                  <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={agencyRecFinResp} onChange={e => setAgencyRecFinResp(e.target.checked)} /> 💼 Resp. Financeiro</label>
                </div>
              </div>

              {/* Unidades POS / Células de Atendimento */}
              <div className="p-3.5 bg-muted/20 border border-border rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="font-bold text-xs text-foreground">
                    📍 Unidades POS / Células de Atendimento (Ex: Curitiba, Rio de Janeiro, São Paulo)
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAgencyPosUnits(prev => [...prev, { name: "", email: "", phone: "" }])}
                    className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Adicionar POS</span>
                  </Button>
                </div>
                {agencyPosUnits.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">Nenhuma unidade POS cadastrada.</p>
                ) : (
                  <div className="space-y-2">
                    {agencyPosUnits.map((pos, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <Input
                          value={pos.name}
                          onChange={e => {
                            const val = e.target.value
                            setAgencyPosUnits(prev => prev.map((item, i) => i === idx ? { ...item, name: val } : item))
                          }}
                          placeholder="Nome da Unidade (Ex: Rio de Janeiro)"
                          className="col-span-4 h-8 text-xs rounded-xl"
                        />
                        <Input
                          value={pos.email}
                          onChange={e => {
                            const val = e.target.value
                            setAgencyPosUnits(prev => prev.map((item, i) => i === idx ? { ...item, email: val } : item))
                          }}
                          placeholder="E-mail da Unidade POS"
                          className="col-span-4 h-8 text-xs rounded-xl"
                        />
                        <Input
                          type="tel"
                          inputMode="tel"
                          value={pos.phone}
                          onChange={e => {
                            const val = formatSmartPhone(e.target.value)
                            setAgencyPosUnits(prev => prev.map((item, i) => i === idx ? { ...item, phone: val } : item))
                          }}
                          placeholder="Telefone"
                          className="col-span-3 h-8 text-xs rounded-xl"
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setAgencyPosUnits(prev => prev.filter((_, i) => i !== idx))}
                          className="col-span-1 h-8 w-8 text-rose-500 hover:bg-rose-500/10 rounded-xl"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Agentes Emissores */}
              <div className="p-3.5 bg-muted/20 border border-border rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="font-bold text-xs text-foreground">
                    👤 Agentes Emissores Vinculados
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAgencyAgents(prev => [...prev, { name: "", email: "", phone: "", posUnit: agencyPosUnits[0]?.name || "" }])}
                    className="h-7 px-2.5 text-[11px] font-bold rounded-xl gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Adicionar Emissor</span>
                  </Button>
                </div>
                {agencyAgents.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">Nenhum agente emissor cadastrado.</p>
                ) : (
                  <div className="space-y-2">
                    {agencyAgents.map((agent, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <Input
                          value={agent.name}
                          onChange={e => {
                            const val = e.target.value
                            setAgencyAgents(prev => prev.map((item, i) => i === idx ? { ...item, name: val } : item))
                          }}
                          placeholder="Nome do Emissor"
                          className="col-span-3 h-8 text-xs rounded-xl"
                        />
                        <Input
                          value={agent.email}
                          onChange={e => {
                            const val = e.target.value
                            setAgencyAgents(prev => prev.map((item, i) => i === idx ? { ...item, email: val } : item))
                          }}
                          placeholder="E-mail do Emissor"
                          className="col-span-4 h-8 text-xs rounded-xl"
                        />
                        <Input
                          type="tel"
                          inputMode="tel"
                          value={agent.phone}
                          onChange={e => {
                            const val = formatSmartPhone(e.target.value)
                            setAgencyAgents(prev => prev.map((item, i) => i === idx ? { ...item, phone: val } : item))
                          }}
                          placeholder="Telefone"
                          className="col-span-2 h-8 text-xs rounded-xl"
                        />
                        <Input
                          value={agent.posUnit}
                          onChange={e => {
                            const val = e.target.value
                            setAgencyAgents(prev => prev.map((item, i) => i === idx ? { ...item, posUnit: val } : item))
                          }}
                          placeholder="Unidade POS"
                          className="col-span-2 h-8 text-xs rounded-xl"
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          onClick={() => setAgencyAgents(prev => prev.filter((_, i) => i !== idx))}
                          className="col-span-1 h-8 w-8 text-rose-500 hover:bg-rose-500/10 rounded-xl"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Endereço Fiscal da Agência */}
              <div className="p-3 bg-muted/20 border border-border rounded-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="font-bold flex items-center gap-1.5 text-xs text-foreground">
                    <MapPin className="w-3.5 h-3.5 text-violet-600" />
                    <span>Endereço Fiscal da Agência (para Emissão de NFS-e)</span>
                  </Label>
                  {loadingAgencyCep && <RefreshCw className="w-3.5 h-3.5 animate-spin text-violet-600" />}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">CEP</Label>
                    <Input
                      value={agencyCep}
                      onChange={e => {
                        setAgencyCep(e.target.value)
                        handleLookupAgencyCep(e.target.value)
                      }}
                      placeholder="00000-000"
                      className="h-8.5 text-xs rounded-xl font-mono"
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Logradouro</Label>
                    <Input value={agencyAddress} onChange={e => setAgencyAddress(e.target.value)} placeholder="Av. / Rua..." className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Número</Label>
                    <Input value={agencyNumber} onChange={e => setAgencyNumber(e.target.value)} placeholder="Nº" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Complemento</Label>
                    <Input value={agencyComplement} onChange={e => setAgencyComplement(e.target.value)} placeholder="Andar / Sala" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Bairro</Label>
                    <Input value={agencyNeighborhood} onChange={e => setAgencyNeighborhood(e.target.value)} placeholder="Bairro" className="h-8.5 text-xs rounded-xl" />
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cidade</Label>
                    <Input value={agencyCity} onChange={e => setAgencyCity(e.target.value)} placeholder="Cidade" className="h-8.5 text-xs rounded-xl" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">UF</Label>
                    <Input value={agencyState} onChange={e => setAgencyState(e.target.value.toUpperCase())} maxLength={2} className="h-8.5 text-xs rounded-xl uppercase font-mono" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-muted-foreground">Cód. IBGE</Label>
                    <Input value={agencyIbgeCode} onChange={e => setAgencyIbgeCode(e.target.value)} placeholder="3550308" className="h-8.5 text-xs rounded-xl font-mono" />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="font-bold">Observações & Acordos B2B</Label>
                <Textarea value={agencyNotes} onChange={e => setAgencyNotes(e.target.value)} rows={2} className="text-xs rounded-xl" placeholder="Acordos de comissão, portal B2B Reservas, regras de faturamento..." />
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setAgencyModalOpen(false)} className="rounded-xl h-9 text-xs font-bold">Cancelar</Button>
                <Button type="submit" disabled={savingAgency} className="rounded-xl h-9 text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white">
                  {savingAgency ? "Salvando..." : "Salvar Agência B2B"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ── MODAL VISÃO 360º DA AGÊNCIA B2B ── */}
        <Dialog open={agencyDetailModalOpen} onOpenChange={setAgencyDetailModalOpen}>
          <DialogContent className="sm:max-w-4xl bg-card border border-border rounded-3xl max-h-[92vh] overflow-y-auto p-6">
            {loadingAgencyDetail || !activeAgencyDetail ? (
              <div className="p-12 text-center text-xs text-muted-foreground">Carregando visão 360º da Agência B2B...</div>
            ) : (
              <div className="space-y-5 text-xs">
                <DialogHeader className="border-b border-border pb-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-violet-500/15 text-violet-600 flex items-center justify-center font-black text-base">
                        {(activeAgencyDetail.tradeName || activeAgencyDetail.corporateName || "AG").substring(0, 2).toUpperCase()}
                      </div>
                      <div>
                        <DialogTitle className="text-lg font-black text-foreground flex items-center gap-2">
                          <span>{activeAgencyDetail.tradeName || activeAgencyDetail.corporateName}</span>
                          <Badge className="bg-violet-500/15 text-violet-700 dark:text-violet-300 border-0 text-[10px]">
                            CNPJ: {activeAgencyDetail.cnpj}
                          </Badge>
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                          {activeAgencyDetail.corporateName} • {activeAgencyDetail.city}/{activeAgencyDetail.state}
                        </DialogDescription>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAgencyDetailModalOpen(false)
                          handleEditAgency(activeAgencyDetail)
                        }}
                        className="h-8 px-3 text-xs font-bold rounded-xl gap-1.5"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Editar Agência</span>
                      </Button>
                      <AdminFinancialHubLinkActions
                        key={`hub-agency-${activeAgencyDetail.id}`}
                        kind="agency"
                        agencyId={activeAgencyDetail.id}
                        label={activeAgencyDetail.tradeName || activeAgencyDetail.corporateName}
                        email={activeAgencyDetail.financialResponsible?.email || activeAgencyDetail.financialEmail || activeAgencyDetail.email || ""}
                        phone={activeAgencyDetail.financialResponsible?.phone || activeAgencyDetail.phone || activeAgencyDetail.telefone || ""}
                        document={activeAgencyDetail.cnpj || ""}
                      />
                      <Button
                        size="sm"
                        onClick={() => {
                          setAgencyDetailModalOpen(false)
                          setLocation(`/notas?doc=${encodeURIComponent(activeAgencyDetail.cnpj || "")}&nome=${encodeURIComponent(activeAgencyDetail.corporateName || "")}&agencyId=${activeAgencyDetail.id}&recipientType=agency`)
                        }}
                        className="h-8 px-3 text-xs font-bold rounded-xl gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Emitir NFS-e para Agência</span>
                      </Button>
                    </div>
                  </div>
                </DialogHeader>

                {/* KPIs 360º */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Card className="p-3.5 rounded-2xl border border-border">
                    <div className="text-[10px] font-bold text-muted-foreground uppercase">Reservas Intermediadas</div>
                    <div className="text-xl font-black text-foreground mt-0.5">{activeAgencyDetail.metrics?.totalReservations || 0}</div>
                    <div className="text-[10px] text-muted-foreground">{activeAgencyDetail.metrics?.totalNights || 0} diárias geradas</div>
                  </Card>
                  <Card className="p-3.5 rounded-2xl border border-border">
                    <div className="text-[10px] font-bold text-emerald-600 uppercase">Receita Bruta</div>
                    <div className="text-xl font-black text-emerald-600 mt-0.5">
                      R$ {(activeAgencyDetail.metrics?.totalRevenue || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Líquido NET: R$ {(activeAgencyDetail.metrics?.totalNetRevenue || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </div>
                  </Card>
                  <Card className="p-3.5 rounded-2xl border border-border">
                    <div className="text-[10px] font-bold text-amber-600 uppercase">Comissão B2B</div>
                    <div className="text-xl font-black text-amber-600 mt-0.5">
                      R$ {(activeAgencyDetail.metrics?.totalCommission || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Política padrão: {activeAgencyDetail.defaultRatePolicy} ({activeAgencyDetail.defaultCommissionPct ?? 0}%)
                    </div>
                  </Card>
                  <Card className="p-3.5 rounded-2xl border border-border">
                    <div className="text-[10px] font-bold text-indigo-600 uppercase">Empresas & Hóspedes</div>
                    <div className="text-xl font-black text-indigo-600 mt-0.5">
                      {activeAgencyDetail.metrics?.companiesServedCount || 0} empresas
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {activeAgencyDetail.metrics?.guestsServedCount || 0} hóspedes • {activeAgencyDetail.metrics?.invoicesIssuedCount || 0} NFS-e
                    </div>
                  </Card>
                </div>

                {/* Unidades POS & Emissores */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-2xl border border-border bg-muted/20 space-y-2">
                    <div className="font-black text-foreground flex items-center justify-between">
                      <span>📍 Unidades POS Cadastradas ({(activeAgencyDetail.posUnits || []).length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {(activeAgencyDetail.posUnits || []).map((u: any, idx: number) => (
                        <div key={idx} className="p-2 rounded-xl bg-card border border-border flex items-center justify-between">
                          <div>
                            <div className="font-bold text-foreground">{u.name}</div>
                            {u.email && <div className="text-[10px] text-muted-foreground">{u.email}</div>}
                          </div>
                          {u.phone && <span className="text-[10px] font-mono text-muted-foreground">{u.phone}</span>}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl border border-border bg-muted/20 space-y-2">
                    <div className="font-black text-foreground flex items-center justify-between">
                      <span>👤 Emissores / Agentes ({(activeAgencyDetail.agents || []).length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {(activeAgencyDetail.agents || []).map((a: any, idx: number) => (
                        <div key={idx} className="p-2 rounded-xl bg-card border border-border flex items-center justify-between">
                          <div>
                            <div className="font-bold text-foreground">{a.name}</div>
                            <div className="text-[10px] text-muted-foreground">{a.email} {a.posUnit ? `• POS: ${a.posUnit}` : ""}</div>
                          </div>
                          {a.phone && <span className="text-[10px] font-mono text-muted-foreground">{a.phone}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Empresas Clientes Vinculadas & Hóspedes Atendidos */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="font-black text-foreground">🏢 Empresas Clientes Atendidas ({(activeAgencyDetail.companiesServed || activeAgencyDetail.companies || []).length})</div>
                    <div className="flex flex-wrap gap-2">
                      {(activeAgencyDetail.companiesServed || activeAgencyDetail.companies || []).map((comp: any) => (
                        <div key={comp.id} className="px-3 py-2 rounded-xl bg-indigo-500/5 border border-indigo-500/20 flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-indigo-600" />
                          <div>
                            <div className="font-bold text-foreground">{comp.tradeName || comp.corporateName || comp.name}</div>
                            <div className="text-[10px] font-mono text-muted-foreground">{comp.cnpj || "CNPJ pendente"}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="font-black text-foreground">👤 Hóspedes Corporativos Atendidos ({(activeAgencyDetail.guestsServed || activeAgencyDetail.guests || []).length})</div>
                    <div className="flex flex-wrap gap-2">
                      {(activeAgencyDetail.guestsServed || activeAgencyDetail.guests || []).map((g: any) => (
                        <div key={g.id} className="px-3 py-2 rounded-xl bg-emerald-500/5 border border-emerald-500/20 flex items-center gap-2">
                          <div>
                            <div className="font-bold text-foreground">{g.fullName || g.name}</div>
                            <div className="text-[10px] text-muted-foreground">
                              {g.companyName ? `${g.companyName} • ` : ""}{g.phone || g.cpf || "Aguardando credenciamento"}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Histórico de Reservas B2B Intermediadas */}
                <div className="space-y-2">
                  <div className="font-black text-foreground">📅 Reservas Corporativas Intermediadas ({(activeAgencyDetail.reservations || []).length})</div>
                  <div className="overflow-x-auto rounded-2xl border border-border">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-muted/40 text-muted-foreground border-b border-border font-bold">
                        <tr>
                          <th className="p-2.5">Nº B2B / RLOC</th>
                          <th className="p-2.5">Hóspede / Flat</th>
                          <th className="p-2.5">Empresa Cliente</th>
                          <th className="p-2.5">Check-in / Out</th>
                          <th className="p-2.5">Tarifa & Comissão</th>
                          <th className="p-2.5">Tomador NF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(activeAgencyDetail.reservations || []).map((r: any) => (
                          <tr key={r.id} className="hover:bg-muted/20">
                            <td className="p-2.5 font-mono">
                              <div className="font-bold text-violet-600">{r.b2bReservationNumber || r.code || r.reservationCode}</div>
                              {r.b2bLocatorRloc && <div className="text-[10px] text-muted-foreground">RLOC: {r.b2bLocatorRloc}</div>}
                            </td>
                            <td className="p-2.5">
                              <div className="font-bold text-foreground">{r.guestName}</div>
                              <div className="text-[10px] text-muted-foreground">Flat {r.flatNumber} • POS: {r.agencyPosUnit || "—"}</div>
                            </td>
                            <td className="p-2.5">
                              <div className="font-semibold text-indigo-600">{r.companyName || "—"}</div>
                              {r.costCenter && <div className="text-[10px] text-muted-foreground">CC: {r.costCenter}</div>}
                            </td>
                            <td className="p-2.5 font-mono text-[11px]">
                              {r.checkInDate || r.checkinDate} → {r.checkOutDate || r.checkoutDate} ({r.nights || 1}n)
                            </td>
                            <td className="p-2.5">
                              <div className="font-bold text-emerald-600">R$ {Number(r.totalAmount || 0).toFixed(2)}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {r.b2bRatePolicy === "NET" ? "NET (0%)" : `Comiss. ${r.b2bCommissionPct || 12}% (R$ ${Number(r.b2bCommissionAmount || 0).toFixed(2)})`}
                              </div>
                            </td>
                            <td className="p-2.5">
                              <Badge variant="outline" className="text-[10px]">
                                {r.invoiceRecipientType === "agency" ? "Agência PJ" : r.invoiceRecipientType === "guest" ? "Hóspede PF" : "Empresa PJ"}
                              </Badge>
                              {r.nfHideFromGuest && (
                                <div className="text-[9px] text-amber-600 font-bold mt-0.5">🔒 Ocultar NF no Balcão</div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Notas Fiscais Emitidas / Vinculadas */}
                <div className="space-y-2">
                  <div className="font-black text-foreground flex items-center justify-between">
                    <span>🧾 Notas Fiscais de Serviço (NFS-e) Vinculadas ({(activeAgencyDetail.invoices || []).length})</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAgencyDetailModalOpen(false)
                        setLocation(`/notas?doc=${encodeURIComponent(activeAgencyDetail.cnpj || "")}&nome=${encodeURIComponent(activeAgencyDetail.corporateName || activeAgencyDetail.tradeName || "")}&agencyId=${activeAgencyDetail.id}&recipientType=agency`)
                      }}
                      className="h-7 px-2.5 text-[10px] font-bold rounded-xl gap-1 text-violet-600 border-violet-300"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Ir para Notas Fiscais</span>
                    </Button>
                  </div>
                  {(activeAgencyDetail.invoices || []).length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-border text-xs text-muted-foreground text-center">
                      Nenhuma NFS-e emitida ainda para as reservas desta agência.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {(activeAgencyDetail.invoices || []).map((inv: any) => (
                        <div key={inv.id} className="p-2.5 rounded-xl bg-muted/20 border border-border flex items-center justify-between text-xs">
                          <div>
                            <div className="font-bold text-foreground">
                              NFS-e #{inv.numeroNfse || inv.number || inv.id} • {inv.tomadorNome}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              Doc: {inv.tomadorCpfCnpj} • Reserva: {inv.reservationCode || `#${inv.reservationId}`}
                            </div>
                          </div>
                          <div className="font-mono font-bold text-emerald-600">
                            R$ {Number(inv.valorServicos || inv.amount || 0).toFixed(2)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Boletos Bancários Faturados da Agência */}
                <div className="space-y-2">
                  <div className="font-black text-foreground flex items-center justify-between">
                    <span>🏦 Boletos Bancários & Faturado a Prazo ({(activeAgencyDetail.boletos || []).length})</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAgencyDetailModalOpen(false)
                        setLocation("/pagamentos?tab=boletos")
                      }}
                      className="h-7 px-2.5 text-[10px] font-bold rounded-xl gap-1 text-indigo-600 border-indigo-300"
                    >
                      <span>Gerenciar Boletos</span>
                    </Button>
                  </div>
                  {(activeAgencyDetail.boletos || []).length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-border text-xs text-muted-foreground text-center">
                      Nenhum boleto bancário emitido para esta agência.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {(activeAgencyDetail.boletos || []).map((b: any) => {
                        const isOverdue = b.status === "vencido" || ((b.status === "aberto" || b.status === "em_aberto") && Boolean(b.dueDate && b.dueDate < new Date().toISOString().slice(0, 10)))
                        return (
                          <div key={b.id} className="p-2.5 rounded-xl bg-muted/20 border border-border flex items-center justify-between text-xs">
                            <div>
                              <div className="font-bold text-foreground flex items-center gap-1.5">
                                <span>Boleto #{b.id} • {b.payerName}</span>
                                <Badge className={`text-[9px] px-1.5 py-0 ${
                                  b.status === "pago" ? "bg-emerald-600 text-white" :
                                  b.status === "cancelado" ? "bg-slate-500 text-white" :
                                  isOverdue ? "bg-rose-600 text-white" : "bg-amber-600 text-white"
                                }`}>
                                  {b.status === "pago" ? "✓ Pago" : b.status === "cancelado" ? "Cancelado" : isOverdue ? "Vencido" : "Em Aberto"}
                                </Badge>
                              </div>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                Venc.: {b.dueDate} • Nosso Nº: {b.nossoNumero || "—"} • Reserva: {b.reservationCode || `#${b.reservationId}`}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-indigo-600">R$ {Number(b.amount || 0).toFixed(2)}</span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => window.open(`/api/boletos/${b.id}/pdf`, "_blank")}
                                className="h-6 px-2 text-[10px] font-bold rounded-lg"
                              >
                                PDF
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* ── MODAL VISÃO 360º DA EMPRESA (PJ) — BOLETOS, NOTAS E RESERVAS ── */}
        <Dialog open={companyDetailModalOpen} onOpenChange={setCompanyDetailModalOpen}>
          <DialogContent className="sm:max-w-4xl bg-card border border-border rounded-3xl max-h-[90vh] overflow-y-auto p-6">
            <DialogHeader>
              <DialogTitle className="text-base font-black flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#0F3D4C] dark:text-[#C5A059]" />
                  <span>Visão 360º da Empresa • {activeCompanyDetail?.tradeName || activeCompanyDetail?.corporateName || "Empresa PJ"}</span>
                </div>
                {activeCompanyDetail && (() => {
                  const finEmailsJoined = Array.from(
                    new Set([
                      ...parseEmailList(activeCompanyDetail.financialEmail || activeCompanyDetail.emailFinanceiro || ""),
                      ...parseEmailList(activeCompanyDetail.financialResponsible?.email || activeCompanyDetail.financialResponsibleEmail || ""),
                    ])
                  ).join("; ")
                  const finPhonesJoined = parsePhoneListUI(
                    [
                      activeCompanyDetail.financialPhones,
                      activeCompanyDetail.financialResponsible?.phone,
                      activeCompanyDetail.financialResponsiblePhone,
                    ]
                      .filter(Boolean)
                      .join("; ")
                  ).join("; ")
                  const quickRecipients: FinancialHubQuickRecipient[] = []
                  if (finEmailsJoined || finPhonesJoined) {
                    quickRecipients.push({
                      id: "fin_sector",
                      label: activeCompanyDetail.financialResponsible?.name || "Setor Financeiro",
                      roleLabel: "Financeiro",
                      phone: finPhonesJoined,
                      email: finEmailsJoined,
                    })
                  }
                  for (const rq of activeCompanyDetail.requesters || []) {
                    if (!rq?.name) continue
                    quickRecipients.push({
                      id: rq.id || `rq_${rq.name}`,
                      label: rq.name,
                      roleLabel: rq.role ? `Solicitante • ${rq.role}` : "Solicitante",
                      phone: String(rq.phone || rq.whatsapp || "").trim(),
                      email: String(rq.email || "").trim(),
                    })
                  }
                  return (
                    <div className="flex items-center gap-2 flex-wrap">
                      <AdminFinancialHubLinkActions
                        key={`hub-company-${activeCompanyDetail.id}`}
                        kind="company"
                        companyId={activeCompanyDetail.id}
                        label={activeCompanyDetail.tradeName || activeCompanyDetail.corporateName}
                        email={finEmailsJoined || activeCompanyDetail.email || ""}
                        phone={finPhonesJoined || activeCompanyDetail.phone || activeCompanyDetail.telefone || ""}
                        document={activeCompanyDetail.cnpj || ""}
                        quickRecipients={quickRecipients}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCompanyDetailModalOpen(false)
                          handleEditCompany(activeCompanyDetail)
                        }}
                        className="h-8 px-3 text-xs font-bold rounded-xl gap-1"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        <span>Editar Cadastro / Tarifa</span>
                      </Button>
                    </div>
                  )
                })()}
              </DialogTitle>
              <DialogDescription className="text-xs flex items-center gap-2 flex-wrap">
                <span>
                  CNPJ: {activeCompanyDetail?.cnpj || "—"} • Prazo padrão boleto: {activeCompanyDetail?.defaultBoletoTermDays ?? 28} dias após check-out
                </span>
                {activeCompanyDetail && formatEntityTariffBadge(activeCompanyDetail) && (
                  <Badge className="text-[10px] font-bold bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50">
                    💎 {formatEntityTariffBadge(activeCompanyDetail)}
                  </Badge>
                )}
              </DialogDescription>
            </DialogHeader>

            {loadingCompanyDetail ? (
              <div className="p-8 text-center text-xs text-muted-foreground">Carregando histórico 360º da empresa...</div>
            ) : activeCompanyDetail && (
              <div className="space-y-4 text-xs pt-2">
                {/* KPIs de Boletos da Empresa */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Card className="p-3 rounded-2xl border border-[#0F3D4C]/30 bg-[#0F3D4C]/5">
                    <div className="text-[10px] font-bold uppercase text-[#0F3D4C] dark:text-[#E5C98B]">Em Aberto</div>
                    <div className="text-lg font-black text-[#0F3D4C] dark:text-[#E5C98B] mt-0.5">
                      R$ {Number(activeCompanyDetail.boletosSummary?.openAmount || 0).toFixed(2)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{activeCompanyDetail.boletosSummary?.openCount || 0} boleto(s)</div>
                  </Card>

                  <Card className="p-3 rounded-2xl border border-rose-500/30 bg-rose-500/5">
                    <div className="text-[10px] font-bold uppercase text-rose-600">Vencidos</div>
                    <div className="text-lg font-black text-rose-600 mt-0.5">
                      R$ {Number(activeCompanyDetail.boletosSummary?.overdueAmount || 0).toFixed(2)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{activeCompanyDetail.boletosSummary?.overdueCount || 0} boleto(s)</div>
                  </Card>

                  <Card className="p-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5">
                    <div className="text-[10px] font-bold uppercase text-emerald-600">Pagos / Quitados</div>
                    <div className="text-lg font-black text-emerald-600 mt-0.5">
                      R$ {Number(activeCompanyDetail.boletosSummary?.paidAmount || 0).toFixed(2)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{activeCompanyDetail.boletosSummary?.paidCount || 0} boleto(s)</div>
                  </Card>

                  <Card className="p-3 rounded-2xl border border-[#C5A059]/40 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/60">
                    <div className="text-[10px] font-bold uppercase text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1">
                      <Receipt className="w-3 h-3" />
                      <span>Setor Financeiro (Boletos/NFS-e)</span>
                    </div>
                    <div className="text-xs font-bold text-foreground mt-0.5 truncate">
                      {activeCompanyDetail.financialResponsible?.name || "Contas a Pagar / Financeiro"}
                    </div>
                    {(() => {
                      const rawResp = activeCompanyDetail.financialResponsible?.email || activeCompanyDetail.financialResponsibleEmail || ""
                      const rawComp = activeCompanyDetail.financialEmail || activeCompanyDetail.emailFinanceiro || ""
                      const respEmails = parseEmailList(rawResp)
                      const compEmails = parseEmailList(rawComp).filter(em => !respEmails.includes(em))
                      const allEmails = [...respEmails, ...compEmails]
                      const allFinPhones = parsePhoneListUI(
                        [
                          activeCompanyDetail.financialPhones,
                          activeCompanyDetail.financialResponsible?.phone,
                          activeCompanyDetail.financialResponsiblePhone,
                        ]
                          .filter(Boolean)
                          .join("; ")
                      )
                      return (
                        <div className="space-y-1 mt-1">
                          {allEmails.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {allEmails.map(em => (
                                <Badge
                                  key={em}
                                  variant="outline"
                                  title={em}
                                  className="text-[9.5px] font-normal px-1.5 py-0 max-w-full break-all"
                                >
                                  <Mail className="w-2.5 h-2.5 mr-1 shrink-0" />
                                  {em}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[10px] text-muted-foreground">Sem e-mail financeiro</div>
                          )}
                          {allFinPhones.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {allFinPhones.map(ph => (
                                <Badge
                                  key={ph}
                                  variant="outline"
                                  className="text-[9.5px] font-mono px-1.5 py-0 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                                >
                                  <Phone className="w-2.5 h-2.5 mr-1 shrink-0" />
                                  {ph}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })()}
                  </Card>
                </div>

                {/* Funcionários Solicitantes da Empresa (Quem pede reservas) */}
                <div className="p-3.5 rounded-2xl border border-[#C5A059]/40 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/70 space-y-2.5">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div>
                      <div className="font-black text-[#091E26] dark:text-[#E5C98B] flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059]" />
                        <span>Funcionários Solicitantes da Empresa ({(activeCompanyDetail.requesters || []).length})</span>
                      </div>
                      <span className="text-[10px] text-muted-foreground block mt-0.5">
                        Recebem Confirmação de Reserva + Boletos/NFS-e e podem acessar a Central da Empresa (ver boletos, status, 2ª via e notas) usando seu próprio e-mail/WhatsApp ou pelo link direto.
                      </span>
                    </div>
                    <div className="flex items-center gap-1 flex-wrap">
                      <Badge className="text-[9px] font-bold bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40">
                        ✓ Confirmação + Boletos/NFS-e + Central
                      </Badge>
                    </div>
                  </div>

                  {(activeCompanyDetail.requesters || []).length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-border text-center text-muted-foreground text-[11px]">
                      Nenhum funcionário solicitante cadastrado nesta empresa ainda.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(activeCompanyDetail.requesters || []).map((rq: any) => {
                        const reqKey = String(rq.id || rq.name)
                        const isSendingThis = sendingCentralToReqId === reqKey
                        const hasContact = Boolean((rq.phone || rq.whatsapp || "").trim() || (rq.email || "").trim())
                        return (
                        <div
                          key={reqKey}
                          className="p-2.5 rounded-xl bg-background border border-border flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-bold text-foreground flex items-center gap-1.5 flex-wrap">
                              <span className="truncate">{rq.name}</span>
                              {rq.role && (
                                <Badge variant="outline" className="text-[9.5px] px-1.5 py-0 border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">
                                  {rq.role}
                                </Badge>
                              )}
                              {rq.isDefault && (
                                <Badge className="text-[9px] px-1.5 py-0 bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40">
                                  Principal
                                </Badge>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              {rq.phone && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Phone className="w-2.5 h-2.5" /> {rq.phone}
                                </span>
                              )}
                              {rq.email && (
                                <span className="inline-flex items-center gap-0.5 break-all">
                                  <Mail className="w-2.5 h-2.5" /> {rq.email}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-semibold text-[#0F3D4C] dark:text-[#E5C98B]">
                              {Number(rq.reservationsCount || 0)} {Number(rq.reservationsCount || 0) === 1 ? "reserva solicitada" : "reservas solicitadas"}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!hasContact || isSendingThis}
                              onClick={() => handleSendCentralToRequester(rq)}
                              className="h-7 px-2 text-[10px] font-bold rounded-lg border-[#C5A059]/60 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10 gap-1 cursor-pointer"
                              title={`Enviar link da Central Financeira da Empresa para ${rq.name}`}
                            >
                              <Link2 className="w-3 h-3" />
                              <span>{isSendingThis ? "Enviando..." : "Enviar Central"}</span>
                            </Button>
                            {rq.id && (
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() => handleDeleteDetailCompanyRequester(rq.id, rq.name)}
                                className="h-7 w-7 text-rose-500 hover:bg-rose-500/10 rounded-lg shrink-0 cursor-pointer"
                                title={`Remover ${rq.name}`}
                                aria-label={`Remover ${rq.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Adição rápida de solicitante direto na Visão 360º */}
                  <form onSubmit={handleAddDetailCompanyRequester} className="pt-2 border-t border-[#C5A059]/25 grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                    <Input
                      value={detailNewReqName}
                      onChange={e => setDetailNewReqName(e.target.value)}
                      placeholder="Nome do novo solicitante *"
                      required
                      className="sm:col-span-3 h-8 text-xs rounded-xl bg-background"
                    />
                    <Input
                      type="tel"
                      inputMode="tel"
                      value={detailNewReqPhone}
                      onChange={e => setDetailNewReqPhone(formatSmartPhone(e.target.value))}
                      placeholder="WhatsApp"
                      className="sm:col-span-3 h-8 text-xs rounded-xl bg-background"
                    />
                    <Input
                      type="text"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={detailNewReqEmail}
                      onChange={e => setDetailNewReqEmail(e.target.value)}
                      placeholder="E-mail (opcional)"
                      className="sm:col-span-2 h-8 text-xs rounded-xl bg-background"
                    />
                    <Input
                      value={detailNewReqRole}
                      onChange={e => setDetailNewReqRole(e.target.value)}
                      placeholder="Cargo/Setor"
                      className="sm:col-span-2 h-8 text-xs rounded-xl bg-background"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={savingDetailReq || !detailNewReqName.trim()}
                      className="sm:col-span-2 h-8 text-[11px] font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{savingDetailReq ? "Salvando..." : "Adicionar"}</span>
                    </Button>
                  </form>
                </div>

                {/* Reservas da Empresa com destaque para quem solicitou */}
                {(activeCompanyDetail.reservations || []).length > 0 && (
                  <div className="space-y-2">
                    <div className="font-black text-foreground flex items-center justify-between">
                      <span>📅 Reservas da Empresa ({(activeCompanyDetail.reservations || []).length})</span>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {[...(activeCompanyDetail.reservations || [])]
                        .sort((a: any, b: any) => String(b.checkinDate || "").localeCompare(String(a.checkinDate || "")))
                        .slice(0, 20)
                        .map((r: any) => {
                          const reqNm = String(r.requesterInfo?.name || r.requesterName || "").trim()
                          const reqRl = String(r.requesterInfo?.role || "").trim()
                          return (
                            <div key={r.id || r.code} className="p-2.5 rounded-xl bg-muted/20 border border-border flex items-center justify-between gap-2 flex-wrap">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold font-mono text-[#0F3D4C] dark:text-[#E5C98B]">{r.code || `#${r.id}`}</span>
                                  <span className="text-foreground font-semibold">{r.guestName || "Hóspede"}</span>
                                  <span className="text-[10px] text-muted-foreground">
                                    • Flat {r.flatNumber || "-"} • {r.checkinDate} → {r.checkoutDate}
                                  </span>
                                </div>
                                {reqNm && (
                                  <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                                    <UserCheck className="w-3 h-3 text-[#C5A059] shrink-0" />
                                    <span>Solicitante: <strong className="text-foreground">{reqNm}</strong>{reqRl ? ` (${reqRl})` : ""}</span>
                                  </div>
                                )}
                              </div>
                              <span className="font-mono font-bold text-foreground">
                                R$ {Number(r.totalAmount || 0).toFixed(2)}
                              </span>
                            </div>
                          )
                        })}
                    </div>
                  </div>
                )}

                {/* Lista de Boletos da Empresa */}
                <div className="space-y-2">
                  <div className="font-black text-foreground flex items-center justify-between">
                    <span>🏦 Todos os Boletos da Empresa (Pagos, Pendentes, Vencidos, Cancelados) ({(activeCompanyDetail.boletos || []).length})</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCompanyDetailModalOpen(false)
                        setLocation("/pagamentos?tab=boletos")
                      }}
                      className="h-7 px-2.5 text-[10px] font-bold rounded-xl text-indigo-600 border-indigo-300"
                    >
                      Abrir Painel de Boletos
                    </Button>
                  </div>
                  {(activeCompanyDetail.boletos || []).length === 0 ? (
                    <div className="p-4 rounded-2xl border border-dashed border-border text-center text-muted-foreground">
                      Nenhum boleto emitido para esta empresa até o momento.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {(activeCompanyDetail.boletos || []).map((b: any) => {
                        const isOverdue = b.status === "vencido" || ((b.status === "aberto" || b.status === "em_aberto") && Boolean(b.dueDate && b.dueDate < new Date().toISOString().slice(0, 10)))
                        return (
                          <div key={b.id} className="p-2.5 rounded-xl bg-muted/30 border border-border flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <div className="font-bold text-foreground flex items-center gap-1.5">
                                <span>Boleto #{b.id} ({b.boletoKind === "accommodation" ? "1/2 Hospedagem" : b.boletoKind === "consumption" ? "2/2 Consumo" : "Unificado"})</span>
                                <Badge className={`text-[9px] px-1.5 py-0 ${
                                  b.status === "pago" ? "bg-emerald-600 text-white" :
                                  b.status === "cancelado" ? "bg-slate-500 text-white" :
                                  isOverdue ? "bg-rose-600 text-white" : "bg-amber-600 text-white"
                                }`}>
                                  {b.status === "pago" ? "✓ Pago" : b.status === "cancelado" ? "Cancelado" : isOverdue ? "Vencido" : "Em Aberto"}
                                </Badge>
                              </div>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                Venc.: {b.dueDate} • Nosso Nº: {b.nossoNumero || "—"} • Hóspede: {b.guestName || "—"} ({b.reservationCode || `#${b.reservationId}`})
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-black text-indigo-600">R$ {Number(b.amount || 0).toFixed(2)}</span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => window.open(`/api/boletos/${b.id}/pdf`, "_blank")}
                                className="h-6 px-2 text-[10px] font-bold rounded-lg"
                              >
                                PDF
                              </Button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Notas Fiscais da Empresa */}
                <div className="space-y-2">
                  <div className="font-black text-foreground">🧾 Notas Fiscais Emitidas ({(activeCompanyDetail.invoices || []).length})</div>
                  {(activeCompanyDetail.invoices || []).length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-border text-center text-muted-foreground">
                      Nenhuma NFS-e emitida para esta empresa.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {(activeCompanyDetail.invoices || []).map((inv: any) => (
                        <div key={inv.id} className="p-2.5 rounded-xl bg-muted/20 border border-border flex items-center justify-between">
                          <div>
                            <span className="font-bold font-mono text-primary">NFS-e #{inv.numeroNfse || inv.id}</span>
                            <span className="text-[10px] text-muted-foreground ml-2">{inv.reservationCode || ""}</span>
                          </div>
                          <span className="font-mono font-bold text-emerald-600">R$ {Number(inv.valorServico || inv.valorServicos || 0).toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 pt-4 border-t border-border flex-wrap sm:flex-nowrap">
              {activeCompanyDetail && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => promptDeleteCompany(activeCompanyDetail)}
                  className="rounded-xl h-10 text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 gap-1.5 sm:mr-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Excluir Cadastro da Empresa</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => setCompanyDetailModalOpen(false)}
                className="rounded-xl h-10 text-xs font-bold"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── VISUALIZADOR DE PDF (PDF.js, funciona no celular) ── */}
        {pdfViewer && (
          <PdfViewerDialog
            open={!!pdfViewer}
            onOpenChange={(open) => !open && setPdfViewer(null)}
            url={pdfViewer.url}
            title={pdfViewer.title}
          />
        )}

        {/* ── LIGHTBOX ZOOM MODAL (EM TELA CHEIA) ── */}
        {lightboxMedia && (
          <Dialog open={!!lightboxMedia} onOpenChange={(open) => !open && setLightboxMedia(null)}>
            <DialogContent className="sm:max-w-4xl bg-card/95 backdrop-blur-md border border-border rounded-3xl p-5 shadow-2xl">
              <DialogHeader className="border-b border-border pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <DialogTitle className="text-base font-black text-foreground flex items-center gap-2">
                      <Maximize2 className="w-4 h-4 text-primary" />
                      <span>{lightboxMedia.title}</span>
                    </DialogTitle>
                    {lightboxMedia.subtitle && (
                      <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                        {lightboxMedia.subtitle}
                      </DialogDescription>
                    )}
                  </div>
                </div>
              </DialogHeader>

              <div className="flex items-center justify-center p-4 bg-muted/20 rounded-2xl max-h-[72vh] overflow-hidden my-2">
                <img
                  src={lightboxMedia.url}
                  alt={lightboxMedia.title}
                  className="max-h-[68vh] max-w-full object-contain rounded-xl shadow-lg border border-border"
                />
              </div>

              <DialogFooter className="flex items-center justify-between pt-2 border-t border-border">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(lightboxMedia.url, "_blank")}
                  className="text-xs font-bold rounded-xl gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir em Nova Aba</span>
                </Button>
                <Button
                  size="sm"
                  onClick={() => setLightboxMedia(null)}
                  className="text-xs font-bold rounded-xl"
                >
                  Fechar
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {/* ── MODAL DE CONFIRMAÇÃO DE EXCLUSÃO TOTAL DE CLIENTE ── */}
        <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-3xl p-6 shadow-2xl">
            <DialogHeader className="space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <DialogTitle className="text-lg font-black text-foreground">
                  Excluir Cliente e TODOS os Dados?
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground leading-relaxed mt-1">
                  Esta ação é <strong className="text-rose-600 dark:text-rose-400 font-bold">permanente e irreversível</strong>. Todos os registros vinculados a este cliente serão totalmente apagados do sistema CorpFlats.
                </DialogDescription>
              </div>
            </DialogHeader>

            {guestToDelete && (
              <div className="my-2 space-y-3">
                <div className="p-3.5 bg-muted/40 rounded-2xl border border-border">
                  <div className="font-bold text-foreground text-sm">
                    {guestToDelete.fullName || guestToDelete.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-muted-foreground">
                    {guestToDelete.guestCode && (
                      <span className="font-mono bg-muted px-1.5 py-0.5 rounded border border-border">
                        {guestToDelete.guestCode}
                      </span>
                    )}
                    <span>CPF/Doc: <strong>{guestToDelete.documentNumber || guestToDelete.document || "Não informado"}</strong></span>
                    {guestToDelete.phone && <span>• Tel: {guestToDelete.phone}</span>}
                    {guestToDelete.email && <span>• Email: {guestToDelete.email}</span>}
                  </div>
                </div>

                <div className="space-y-1.5 text-xs p-3.5 bg-rose-500/5 border border-rose-500/20 rounded-2xl">
                  <p className="font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 text-xs">
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    O que será apagado permanentemente:
                  </p>
                  <ul className="list-disc list-inside space-y-1 text-[11px] text-muted-foreground pl-1">
                    <li>Ficha cadastral no CRM CorpFlats</li>
                    <li>Todas as reservas (titular e acompanhante)</li>
                    <li>Arquivos físicos: selfies, fotos de documentos e assinaturas</li>
                    <li>Fichas digitais FNRH e tokens de assinatura</li>
                    <li>Pedidos e preferências de café da manhã</li>
                    <li>Histórico de mensagens no WhatsApp</li>
                    <li>Notas fiscais e faturas associadas</li>
                    <li>Conta de acesso ao Portal do Hóspede (login desativado)</li>
                  </ul>
                </div>
              </div>
            )}

            <DialogFooter className="gap-2 pt-3 border-t border-border flex flex-col-reverse sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteDialogOpen(false)}
                disabled={isDeletingGuest}
                className="rounded-xl h-10 text-xs font-bold"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleConfirmDeleteGuest}
                disabled={isDeletingGuest}
                className="rounded-xl h-10 text-xs font-black bg-rose-600 hover:bg-rose-700 text-white gap-2 shadow-sm"
              >
                {isDeletingGuest ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Excluindo tudo...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Sim, Excluir Todos os Dados</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE EMPRESA (PJ) ── */}
        <Dialog open={deleteCompanyDialogOpen} onOpenChange={(open) => {
          if (!isDeletingCompany) {
            setDeleteCompanyDialogOpen(open)
            if (!open) setCompanyToDelete(null)
          }
        }}>
          <DialogContent className="sm:max-w-lg bg-card border border-border rounded-3xl p-6 shadow-2xl">
            <DialogHeader className="space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" aria-hidden="true" />
              </div>
              <div>
                <DialogTitle className="text-lg font-black text-foreground">
                  Excluir Cadastro da Empresa?
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground leading-relaxed mt-1">
                  O cadastro corporativo será removido permanentemente do CRM CorpFlats. O histórico de reservas, boletos e notas fiscais emitidos será preservado.
                </DialogDescription>
              </div>
            </DialogHeader>

            {companyToDelete && (() => {
              const linkedGuestsCount = Number(
                companyToDelete.guestsCount ?? (Array.isArray(companyToDelete.guests) ? companyToDelete.guests.length : 0)
              )
              const linkedResCount = Number(
                companyToDelete.reservationsCount ?? companyToDelete.metrics?.totalReservations ?? (Array.isArray(companyToDelete.reservations) ? companyToDelete.reservations.length : 0)
              )
              const linkedBoletosCount = Number(
                companyToDelete.boletosCount ?? companyToDelete.metrics?.boletosCount ?? (Array.isArray(companyToDelete.boletos) ? companyToDelete.boletos.length : 0)
              )
              const openBoletosCount = Number(
                companyToDelete.openBoletosCount ?? companyToDelete.metrics?.openBoletosCount ?? companyToDelete.boletosSummary?.openCount ?? 0
              )
              const openBoletosAmount = Number(
                companyToDelete.openBoletosAmount ?? companyToDelete.metrics?.openBoletosAmount ?? companyToDelete.boletosSummary?.openAmount ?? 0
              )
              const linkedInvoicesCount = Number(
                companyToDelete.invoicesCount ?? companyToDelete.metrics?.invoicesCount ?? (Array.isArray(companyToDelete.invoices) ? companyToDelete.invoices.length : 0)
              )
              const requestersCount = Array.isArray(companyToDelete.requesters) ? companyToDelete.requesters.length : 0

              return (
                <div className="my-2 space-y-3">
                  <div className="p-3.5 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/70 rounded-2xl border border-[#C5A059]/35">
                    <div className="font-bold text-foreground text-sm">
                      {companyToDelete.tradeName || companyToDelete.corporateName}
                    </div>
                    {companyToDelete.corporateName && companyToDelete.tradeName && companyToDelete.corporateName !== companyToDelete.tradeName && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {companyToDelete.corporateName}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] text-muted-foreground">
                      <span className="font-mono bg-background/80 px-1.5 py-0.5 rounded border border-border text-foreground">
                        CNPJ: {companyToDelete.cnpj || "Não informado"}
                      </span>
                      {requestersCount > 0 && <span>• {requestersCount} solicitante(s)</span>}
                      {linkedGuestsCount > 0 && <span>• {linkedGuestsCount} hóspede(s)</span>}
                      {linkedResCount > 0 && <span>• {linkedResCount} reserva(s)</span>}
                      {linkedBoletosCount > 0 && <span>• {linkedBoletosCount} boleto(s)</span>}
                      {linkedInvoicesCount > 0 && <span>• {linkedInvoicesCount} NFS-e</span>}
                    </div>
                  </div>

                  {openBoletosCount > 0 && (
                    <div className="p-3 bg-amber-500/10 border border-amber-500/35 rounded-2xl text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      <div>
                        <strong>Atenção financeira:</strong> esta empresa possui{" "}
                        <strong>{openBoletosCount} boleto(s) em aberto/vencido(s)</strong> (R${" "}
                        {openBoletosAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}). Eles continuarão ativos no painel financeiro mesmo após excluir o cadastro no CRM.
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 text-xs p-3.5 bg-rose-500/5 border border-rose-500/20 rounded-2xl">
                    <p className="font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 text-xs">
                      <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      O que acontece ao confirmar:
                    </p>
                    <ul className="list-disc list-inside space-y-1 text-[11px] text-muted-foreground pl-1">
                      <li>A empresa, seus acordos tarifários e lista de solicitantes serão removidos do CRM</li>
                      <li>Links anteriores da Central Financeira vinculados ao cadastro serão revogados</li>
                      <li>Hóspedes vinculados terão apenas o vínculo de empresa removido</li>
                      <li>Reservas, boletos e notas fiscais (NFS-e) já emitidos <strong>permanecem intactos</strong></li>
                    </ul>
                  </div>
                </div>
              )
            })()}

            <DialogFooter className="gap-2 pt-3 border-t border-border flex flex-col-reverse sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                autoFocus
                onClick={() => {
                  setDeleteCompanyDialogOpen(false)
                  setCompanyToDelete(null)
                }}
                disabled={isDeletingCompany}
                className="rounded-xl min-h-[44px] sm:min-h-[40px] h-10 text-xs font-bold"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={handleConfirmDeleteCompany}
                disabled={isDeletingCompany}
                className="rounded-xl min-h-[44px] sm:min-h-[40px] h-10 text-xs font-black bg-rose-600 hover:bg-rose-700 text-white gap-2 shadow-sm"
              >
                {isDeletingCompany ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Excluindo...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sim, Excluir Empresa</span>
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── MODAL CENTRAL DE INTEGRAÇÃO GOOGLE CONTATOS (CALLER ID, AUDITORIA & INTERNOS PROTEGIDOS) ── */}
        <Dialog open={googleContactsModalOpen} onOpenChange={setGoogleContactsModalOpen}>
          <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto bg-card border border-border rounded-3xl p-6 shadow-2xl">
            <DialogHeader className="border-b border-border pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 flex items-center justify-center shrink-0">
                    <Phone className="w-6 h-6" />
                  </div>
                  <div>
                    <DialogTitle className="text-lg font-black text-foreground flex items-center gap-2 flex-wrap">
                      <span>Google Contatos • CRM Fonte Única da Verdade</span>
                      {googleStatus?.tokenExpired || googleStatus?.needsReconnect ? (
                        <Badge className="bg-amber-600 text-white text-[10px]">
                          ⚠️ Sessão Expirada — Reconectar
                        </Badge>
                      ) : googleStatus?.connected ? (
                        <Badge className="bg-emerald-600 text-white text-[10px]">
                          ✓ Conta Google Conectada
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] border-blue-500/40 text-blue-600">
                          Pronto para Conectar
                        </Badge>
                      )}
                    </DialogTitle>
                    <DialogDescription className="text-xs text-muted-foreground mt-1">
                      Corrige nomes errados/trocados na agenda usando o CRM como referência por telefone, protege Recepção/Garagem/Equipe e exibe [UH] somente em estadias ativas ou confirmadas.
                    </DialogDescription>
                  </div>
                </div>
              </div>
            </DialogHeader>

            {/* Alerta Visível de Expiração OAuth2 ou Ausência de Refresh Token */}
            {(googleStatus?.tokenExpired || googleStatus?.needsReconnect) && (
              <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-amber-900 dark:text-amber-200">
                      Sessão OAuth2 expirada — Auto-Sync pausado até reconectar
                    </div>
                    <div className="text-[11px] text-amber-800/90 dark:text-amber-300/90 mt-0.5">
                      {googleStatus?.lastAuthError || "Sua credencial do Google Contatos venceu. Clique ao lado para reconectar em 1 clique."}
                      {!googleStatus?.hasClientSecret && " Dica: informe o Client Secret na aba Credenciais para renovação automática permanente (sem expirar em 1h)."}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={handleConnectGoogleOAuthPopup}
                  className="rounded-xl text-xs font-black gap-1.5 bg-amber-600 hover:bg-amber-700 text-white shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Reconectar Agora</span>
                </Button>
              </div>
            )}

            {googleStatus?.connected && !googleStatus?.hasRefreshToken && !googleStatus?.tokenExpired && (
              <div className="px-3.5 py-2 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-800 dark:text-sky-200 flex items-center justify-between gap-2">
                <span>
                  ℹ️ Conectado via token temporário (expira em ~1 hora). Para manter o auto-sync 24h sem reconectar, adicione o <strong>Client Secret</strong> na aba <em>Credenciais</em>.
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => { setGoogleModalTab("advanced"); setShowAdvancedGoogleConfig(true) }}
                  className="h-7 text-[11px] font-bold text-sky-700 dark:text-sky-300 shrink-0"
                >
                  Configurar
                </Button>
              </div>
            )}

            {/* Abas do Modal */}
            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
              <Button
                size="sm"
                variant={googleModalTab === "sync" ? "default" : "outline"}
                onClick={() => setGoogleModalTab("sync")}
                className="rounded-xl text-xs font-bold gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Sincronizar & Auditar</span>
                {googleAuditReport?.summary?.totalPendingChanges > 0 && (
                  <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0 h-4">
                    {googleAuditReport.summary.totalPendingChanges}
                  </Badge>
                )}
              </Button>
              <Button
                size="sm"
                variant={googleModalTab === "internals" ? "default" : "outline"}
                onClick={() => setGoogleModalTab("internals")}
                className="rounded-xl text-xs font-bold gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Internos Protegidos ({protectedInternalsDraft.length})</span>
              </Button>
              <Button
                size="sm"
                variant={googleModalTab === "advanced" ? "default" : "outline"}
                onClick={() => setGoogleModalTab("advanced")}
                className="rounded-xl text-xs font-bold gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Credenciais, vCard & Logs</span>
              </Button>
            </div>

            {googleModalTab === "sync" && (
              <div className="space-y-4 py-1">
                {/* Resumo de Métricas */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-2xl bg-muted/40 border border-border">
                    <div className="text-[10px] font-bold uppercase text-muted-foreground">Elegíveis no CRM</div>
                    <div className="text-xl font-black text-foreground mt-0.5">
                      {googleStatus?.guestsWithPhoneCount ?? guests.filter(g => g.phone).length}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                    <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">Sincronizados</div>
                    <div className="text-xl font-black text-emerald-600 mt-0.5">
                      {googleStatus?.syncedGuestsCount ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20">
                    <div className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">Telefones Compartilhados</div>
                    <div className="text-xl font-black text-amber-600 mt-0.5">
                      {googleStatus?.sharedPhoneConflictsCount ?? 0}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20">
                    <div className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-300">Formato no Visor</div>
                    <div className="text-[11px] font-black text-blue-600 mt-1 leading-tight">
                      Nome • Empresa [UH ativa]
                    </div>
                  </div>
                </div>

                {/* Painel de Conexão + Botões Principais (Auditar + Aplicar Reparo) */}
                <div className="p-4 rounded-2xl border border-border bg-card space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-black text-foreground">
                        Auditoria Segura e Sincronização com Google People API
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Use <strong>Auditar Divergências</strong> para inspecionar nomes errados, duplicatas e contatos "Ordem de Serviço" antes de aplicar.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Label className="text-xs font-bold">Auto-Sync</Label>
                      <Switch
                        checked={Boolean(googleStatus?.enabled ?? true)}
                        onCheckedChange={handleToggleGoogleAutoSync}
                      />
                    </div>
                  </div>

                  {googleStatus?.connected ? (
                    <div className="flex flex-col gap-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div>
                            <div className="text-xs font-black text-foreground">
                              Conectado: {googleStatus.connectedEmail || "Conta Google Ativa"}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {googleStatus.lastSyncAt
                                ? `Última sincronização: ${new Date(googleStatus.lastSyncAt).toLocaleString("pt-BR")}`
                                : "Pronto para auditar e reparar sua agenda."}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleDisconnectGoogle}
                          className="rounded-xl text-xs font-bold text-rose-600 border-rose-200 self-start sm:self-auto"
                        >
                          Desconectar
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleAuditGoogleContacts}
                          disabled={auditingGoogle || syncingAllGoogle}
                          className="rounded-xl text-xs font-black gap-1.5 border-blue-500/50 bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300"
                        >
                          <Search className={`w-3.5 h-3.5 ${auditingGoogle ? "animate-spin" : ""}`} />
                          <span>{auditingGoogle ? "Auditando agenda..." : "1º Auditar Divergências (Prévia Segura)"}</span>
                        </Button>
                        <Button
                          size="sm"
                          onClick={handleSyncAllGoogleContacts}
                          disabled={syncingAllGoogle || auditingGoogle}
                          className="rounded-xl text-xs font-black gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingAllGoogle ? "animate-spin" : ""}`} />
                          <span>{syncingAllGoogle ? "Aplicando reparo..." : "2º Aplicar Reparo e Sincronizar Tudo"}</span>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-muted/40 border border-border">
                      <div className="text-xs text-muted-foreground">
                        Conecte sua conta Google para auditar divergências e sincronizar todos os hóspedes do CRM automaticamente.
                      </div>
                      <Button
                        size="sm"
                        onClick={handleConnectGoogleOAuthPopup}
                        className="rounded-xl text-xs font-black gap-1.5 bg-primary text-primary-foreground shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Conectar Conta Google (OAuth2)</span>
                      </Button>
                    </div>
                  )}
                </div>

                {/* Resumo Pós-Sincronização */}
                {lastSyncSummary && (
                  <div className="p-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-black uppercase tracking-wide text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Relatório do Reparo Aplicado
                      </h4>
                      <span className="text-[11px] text-muted-foreground">
                        {lastSyncSummary.lastSyncAt ? new Date(lastSyncSummary.lastSyncAt).toLocaleTimeString("pt-BR") : ""}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] text-muted-foreground font-bold">Atualizados</div>
                        <div className="text-base font-black text-emerald-600">{lastSyncSummary.updatedCount || 0}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] text-muted-foreground font-bold">Nomes Corrigidos</div>
                        <div className="text-base font-black text-blue-600">{lastSyncSummary.wrongNameFixedCount || 0}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] text-muted-foreground font-bold">Criados</div>
                        <div className="text-base font-black text-indigo-600">{lastSyncSummary.createdCount || 0}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] text-muted-foreground font-bold">Duplicatas Remov.</div>
                        <div className="text-base font-black text-rose-600">{lastSyncSummary.deletedCount || 0}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] text-muted-foreground font-bold">Já em Dia</div>
                        <div className="text-base font-black text-muted-foreground">{lastSyncSummary.alreadyUpToDateCount || 0}</div>
                      </div>
                    </div>
                    {lastSyncSummary.firstError && (
                      <div className="text-xs text-rose-600 font-semibold">
                        ⚠️ Aviso ({lastSyncSummary.errorCount || 1} erro(s)): {lastSyncSummary.firstError}
                      </div>
                    )}
                  </div>
                )}

                {/* Contatos "Ordem de Serviço(s)" Não Reconhecidos — Resolução em 1 Clique (tanto na Auditoria quanto pós-Sync) */}
                {(() => {
                  const unknownList = googleAuditReport?.unknownServiceOrderContacts || lastSyncSummary?.unknownServiceOrderContacts || []
                  if (unknownList.length === 0) return null
                  return (
                    <div className="p-4 rounded-2xl border-2 border-amber-500/50 bg-amber-500/10 space-y-3">
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wide text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4" />
                          Contatos "Ordem de Serviço(s)" Não Reconhecidos ({unknownList.length}) — Ação Necessária
                        </h4>
                        <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80 mt-0.5">
                          Por segurança, o sistema não apaga esses números no escuro. Informe o nome correto (ex.: Recepção ou Garagem) para proteger e renomear na hora, ou exclua se for lixo.
                        </p>
                      </div>
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                        {unknownList.map((item: any) => (
                          <div key={item.resourceName} className="p-3 rounded-xl bg-card border border-amber-500/30 flex flex-col sm:flex-row sm:items-center gap-2.5">
                            <div className="flex-1 min-w-0">
                              <div className="text-xs font-black text-rose-600 truncate">
                                Atual no Google: {item.currentName}
                              </div>
                              <div className="text-[11px] font-mono text-muted-foreground">
                                Telefone(s): {(item.phones || []).join(" / ") || "Sem número"}
                              </div>
                            </div>
                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                              <Input
                                value={unknownOsNames[item.resourceName] ?? item.suggestedName ?? ""}
                                onChange={e => setUnknownOsNames(prev => ({ ...prev, [item.resourceName]: e.target.value }))}
                                placeholder="Ex.: Garagem / Estacionamento"
                                className="h-8 text-xs rounded-lg w-48"
                              />
                              <Button
                                size="sm"
                                disabled={resolvingOsResource === item.resourceName}
                                onClick={() => handleResolveUnknownOs(item, "promote_internal")}
                                className="h-8 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                              >
                                <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                                Salvar Interno
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={resolvingOsResource === item.resourceName}
                                onClick={() => handleResolveUnknownOs(item, "delete")}
                                className="h-8 rounded-lg text-[11px] font-bold text-rose-600 border-rose-300 shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}

                {/* Painel Detalhado da Auditoria Prévia (Dry-Run) */}
                {googleAuditReport?.summary && (
                  <div className="p-4 rounded-2xl border border-blue-500/40 bg-blue-500/5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wide text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                          <Search className="w-4 h-4" />
                          Prévia da Auditoria (Nada foi alterado no Google ainda)
                        </h4>
                        <p className="text-[11px] text-muted-foreground">
                          Analisados {googleAuditReport.summary.totalGoogleContacts} contatos no Google × {googleAuditReport.summary.totalEligibleGuests} hóspedes elegíveis no CRM ({googleAuditReport.summary.alreadyUpToDateCount} já idênticos).
                        </p>
                      </div>
                      {googleAuditReport.summary.totalPendingChanges > 0 && (
                        <Button
                          size="sm"
                          onClick={handleSyncAllGoogleContacts}
                          disabled={syncingAllGoogle}
                          className="rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          Aplicar {googleAuditReport.summary.totalPendingChanges} Ajuste(s) Agora
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] font-bold text-rose-600">Nomes Errados</div>
                        <div className="text-base font-black">{googleAuditReport.summary.wrongNameCount}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] font-bold text-amber-600">Internos/OS</div>
                        <div className="text-base font-black">{googleAuditReport.summary.internalFixesCount}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] font-bold text-blue-600">Faltando Google</div>
                        <div className="text-base font-black">{googleAuditReport.summary.missingInGoogleCount}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] font-bold text-purple-600">Duplicatas</div>
                        <div className="text-base font-black">{googleAuditReport.summary.duplicatesToDeleteCount}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <div className="text-[10px] font-bold text-emerald-600">Já em Dia</div>
                        <div className="text-base font-black">{googleAuditReport.summary.alreadyUpToDateCount}</div>
                      </div>
                    </div>

                    {/* Lista de Internos a Restaurar */}
                    {(googleAuditReport.internalFixes || []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-black text-amber-700 dark:text-amber-300">
                          🛡️ Recepção, Garagem & Contatos Internos a Restaurar ({googleAuditReport.internalFixes.length})
                        </div>
                        <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                          {googleAuditReport.internalFixes.map((fix: any, idx: number) => (
                            <div key={idx} className="text-[11px] p-2 rounded-lg bg-card border border-border flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="line-through text-rose-600 mr-1.5">{fix.currentName}</span>
                                <span className="text-muted-foreground mr-1.5">→</span>
                                <span className="font-bold text-emerald-700 dark:text-emerald-300">{fix.expectedName}</span>
                                {fix.autoDiscovered && (
                                  <Badge variant="outline" className="ml-1.5 text-[9px] border-sky-500/40 text-sky-600">Auto-descoberto</Badge>
                                )}
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground">{fix.phone}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Lista de Nomes Errados / Trocados */}
                    {(googleAuditReport.wrongNameFixes || []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-black text-rose-700 dark:text-rose-300">
                          🔴 Nomes Errados / Divergentes do CRM ({googleAuditReport.summary.wrongNameCount})
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                          {googleAuditReport.wrongNameFixes.map((fix: any, idx: number) => (
                            <div key={idx} className="text-[11px] p-2 rounded-lg bg-card border border-border flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="line-through text-rose-600 mr-1.5">{fix.currentName}</span>
                                <span className="text-muted-foreground mr-1.5">→</span>
                                <span className="font-bold text-emerald-700 dark:text-emerald-300">{fix.expectedName}</span>
                                {fix.isDifferentPerson && (
                                  <Badge className="ml-1.5 bg-rose-600 text-white text-[9px] px-1.5 py-0 h-4">Nome trocado</Badge>
                                )}
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground">{fix.phone}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Lista de Hóspedes Faltando no Google */}
                    {(googleAuditReport.missingGuests || []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-black text-blue-700 dark:text-blue-300">
                          ➕ Hóspedes do CRM Ausentes no Google Contatos ({googleAuditReport.summary.missingInGoogleCount})
                        </div>
                        <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                          {googleAuditReport.missingGuests.map((m: any) => (
                            <div key={m.guestId} className="text-[11px] p-2 rounded-lg bg-card border border-border flex items-center justify-between gap-2">
                              <span className="font-semibold truncate">{m.displayName}</span>
                              <span className="font-mono text-[10px] text-muted-foreground shrink-0">{m.phone}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Lista de Duplicatas a Remover */}
                    {(googleAuditReport.duplicatesToDelete || []).length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-black text-purple-700 dark:text-purple-300">
                          🗑️ Contatos Duplicados a Remover ({googleAuditReport.summary.duplicatesToDeleteCount})
                        </div>
                        <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                          {googleAuditReport.duplicatesToDelete.map((d: any, idx: number) => (
                            <div key={idx} className="text-[11px] p-2 rounded-lg bg-card border border-border flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-rose-600">{d.currentName}</span>
                                {d.keptName && <span className="text-muted-foreground"> (mantido: <strong>{d.keptName}</strong>)</span>}
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground">{d.phone}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Conflitos de Telefone Compartilhado no CRM */}
                {(() => {
                  const conflicts = googleAuditReport?.sharedPhoneConflicts || lastSyncSummary?.sharedPhoneConflicts || googleStatus?.sharedPhoneConflicts || []
                  if (conflicts.length === 0) return null
                  return (
                    <div className="p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                      <div className="text-xs font-black text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                        <Users className="w-4 h-4" />
                        Telefones Compartilhados entre 2+ Hóspedes no CRM ({conflicts.length})
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        O sistema priorizou automaticamente o hóspede com estadia ativa/mais recente para o Google Contatos (sem excluir ambos). Revise no CRM se quiser separar os telefones.
                      </p>
                      <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                        {conflicts.map((c: any, idx: number) => (
                          <div key={idx} className="text-[11px] p-2 rounded-lg bg-card border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                            <div>
                              <span className="font-bold text-emerald-700 dark:text-emerald-300">✓ {c.winner?.name}</span>
                              <span className="text-[10px] text-muted-foreground ml-1">({c.winner?.reason})</span>
                              <span className="text-muted-foreground mx-1.5">•</span>
                              <span className="text-amber-700 dark:text-amber-300">
                                Também usa: {(c.others || []).map((o: any) => o.name).join(", ")}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-muted-foreground shrink-0">{c.phone}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}

                {/* Simulação do Visor do Celular */}
                {(() => {
                  const sample = googleStatus?.previewContacts?.[0] || {
                    displayName: "João Silva • Petrobras [UH 204]",
                    organizationName: "Petrobras • CorpFlats",
                    jobTitle: "Mensalista • UH 204 • RES-605",
                    e164Phone: "+5522999887766",
                    notesText: "📋 Código CRM: HOSP-00001 | Perfil: Mensalista\n🏢 Empresa: Petrobras\n🏨 Estadia Ativa: UH 204 • Reserva RES-605"
                  }
                  return (
                    <div className="p-4 rounded-2xl bg-slate-900 text-slate-100 border border-slate-800 shadow-inner space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                          Prévia no Celular / WhatsApp (Caller ID)
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">{sample.e164Phone || "+55 22 99999-9999"}</span>
                      </div>
                      <div className="text-base font-black text-white tracking-tight">{sample.displayName}</div>
                      <div className="text-xs text-emerald-300 font-semibold">{sample.organizationName} — {sample.jobTitle}</div>
                    </div>
                  )
                })()}
              </div>
            )}

            {googleModalTab === "internals" && (
              <div className="space-y-4 py-1">
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-900 dark:text-emerald-200">
                  <strong>🛡️ Blindagem de Recepção, Garagem, Equipe e Prestadores:</strong> todo número listado abaixo é restaurado com o nome exato no Google Contatos e blindado para nunca ser sobrescrito por hóspedes do CRM ou Ordens de Serviço.
                </div>

                {/* Formulário para Adicionar Novo Interno Protegido */}
                <div className="p-3.5 rounded-2xl border border-border bg-muted/30 space-y-2.5">
                  <div className="text-xs font-black text-foreground">Adicionar Contato Interno Protegido</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      value={newInternalName}
                      onChange={e => setNewInternalName(e.target.value)}
                      placeholder="Nome (ex.: Garagem / Estacionamento PFB)"
                      className="h-9 text-xs rounded-xl"
                    />
                    <Input
                      value={newInternalPhones}
                      onChange={e => setNewInternalPhones(e.target.value)}
                      placeholder="Telefone(s) c/ DDD (ex.: 22 99999-0000)"
                      className="h-9 text-xs rounded-xl"
                    />
                    <div className="flex gap-2">
                      <Input
                        value={newInternalRole}
                        onChange={e => setNewInternalRole(e.target.value)}
                        placeholder="Setor / Cargo"
                        className="h-9 text-xs rounded-xl flex-1"
                      />
                      <Button
                        size="sm"
                        onClick={handleAddProtectedInternalDraft}
                        className="h-9 rounded-xl text-xs font-bold gap-1 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Lista Editável */}
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                  {protectedInternalsDraft.map((item, idx) => (
                    <div key={item.id} className="p-3 rounded-xl border border-border bg-card grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-4">
                        <Label className="text-[10px] text-muted-foreground">Nome no Google Contatos</Label>
                        <Input
                          value={item.name}
                          onChange={e => setProtectedInternalsDraft(prev => prev.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))}
                          className="h-8 text-xs rounded-lg mt-0.5 font-semibold"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <Label className="text-[10px] text-muted-foreground">Telefone(s) (separe por vírgula)</Label>
                        <Input
                          value={item.phonesText}
                          onChange={e => setProtectedInternalsDraft(prev => prev.map((x, i) => i === idx ? { ...x, phonesText: e.target.value } : x))}
                          className="h-8 text-xs rounded-lg mt-0.5 font-mono"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Label className="text-[10px] text-muted-foreground">Setor / Cargo</Label>
                        <Input
                          value={item.role}
                          onChange={e => setProtectedInternalsDraft(prev => prev.map((x, i) => i === idx ? { ...x, role: e.target.value } : x))}
                          className="h-8 text-xs rounded-lg mt-0.5"
                        />
                      </div>
                      <div className="sm:col-span-1 flex items-end justify-end pt-3">
                        <Button
                          size="icon"
                          variant="ghost"
                          title="Remover da lista protegida"
                          onClick={() => setProtectedInternalsDraft(prev => prev.filter((_, i) => i !== idx))}
                          className="h-8 w-8 text-rose-600 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={savingInternals}
                    onClick={() => handleSaveProtectedInternals(false, true)}
                    className="rounded-xl text-xs font-bold"
                  >
                    Restaurar Padrões
                  </Button>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={savingInternals}
                      onClick={() => handleSaveProtectedInternals(false, false)}
                      className="rounded-xl text-xs font-bold"
                    >
                      Salvar Lista
                    </Button>
                    <Button
                      size="sm"
                      disabled={savingInternals}
                      onClick={() => handleSaveProtectedInternals(true, false)}
                      className="rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{savingInternals ? "Aplicando..." : "Salvar e Aplicar no Google Agora"}</span>
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {googleModalTab === "advanced" && (
              <div className="space-y-4 py-1">
                {/* Credenciais OAuth2 */}
                <div className="p-4 rounded-2xl border border-border bg-muted/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black text-foreground">Credenciais Google OAuth2 (People API)</h4>
                    <Badge variant="outline" className="text-[10px]">
                      {googleStatus?.hasRefreshToken ? "✓ Refresh Automático Ativo" : "Sem Refresh Token"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Google OAuth Client ID</Label>
                      <Input
                        value={googleClientIdInput}
                        onChange={e => setGoogleClientIdInput(e.target.value)}
                        placeholder="xxx.apps.googleusercontent.com"
                        className="h-9 text-xs rounded-xl"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold">Google OAuth Client Secret (Recomendado p/ Refresh 24h)</Label>
                      <Input
                        type="password"
                        value={googleClientSecretInput}
                        onChange={e => setGoogleClientSecretInput(e.target.value)}
                        placeholder={googleStatus?.hasClientSecret ? "•••••••• (salvo — digite para trocar)" : "GOCSPX-..."}
                        className="h-9 text-xs rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-bold">
                      Access Token Direto Google People API (Opcional)
                    </Label>
                    <div className="flex gap-2">
                      <Input
                        value={googleManualTokenInput}
                        onChange={e => setGoogleManualTokenInput(e.target.value)}
                        placeholder="ya29.a0..."
                        className="h-9 text-xs rounded-xl flex-1 font-mono"
                      />
                      <Button
                        size="sm"
                        onClick={handleSaveGoogleAdvancedConfig}
                        disabled={savingGoogleConfig}
                        className="h-9 rounded-xl text-xs font-bold"
                      >
                        {savingGoogleConfig ? "Salvando..." : "Salvar"}
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Exportação vCard (.vcf) */}
                <div className="p-4 rounded-2xl border border-blue-500/30 bg-blue-500/5 space-y-3">
                  <div>
                    <h4 className="text-xs font-black text-foreground flex items-center gap-2">
                      <span>Exportação Instantânea via vCard (.vcf)</span>
                      <Badge className="bg-blue-600 text-white text-[9px]">Sem OAuth</Badge>
                    </h4>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Gera o arquivo <code className="font-mono">.vcf</code> formatado com todos os hóspedes do CRM para importar em <strong>contacts.google.com</strong>.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      onClick={handleExportAllVCard}
                      className="rounded-xl text-xs font-black gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Baixar Todos os Hóspedes (.vcf)</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => window.open("https://contacts.google.com/import", "_blank")}
                      className="rounded-xl text-xs font-bold gap-1.5 border-blue-500/40 text-blue-700 dark:text-blue-300"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir Google Contatos</span>
                    </Button>
                  </div>
                </div>

                {/* Histórico Recente de Sincronizações */}
                {Array.isArray(googleStatus?.syncLogs) && googleStatus.syncLogs.length > 0 && (
                  <div className="p-3.5 rounded-2xl border border-border bg-card space-y-2">
                    <div className="text-xs font-black flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" />
                      Últimos Eventos de Sincronização ({googleStatus.syncLogs.length})
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {googleStatus.syncLogs.slice(0, 20).map((log: any, idx: number) => (
                        <div key={idx} className="text-[11px] p-1.5 rounded-lg bg-muted/30 flex items-center justify-between gap-2">
                          <div className="min-w-0 truncate">
                            <span className={`font-bold mr-1.5 ${log.status === "error" ? "text-rose-600" : "text-emerald-600"}`}>
                              [{log.action}]
                            </span>
                            <span className="font-semibold">{log.displayName || log.guestName}</span>
                            {log.error && <span className="text-rose-600 ml-1">— {log.error}</span>}
                          </div>
                          <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                            {log.timestamp ? new Date(log.timestamp).toLocaleTimeString("pt-BR") : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="border-t border-border pt-3 flex items-center justify-between">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setGoogleContactsModalOpen(false)}
                className="rounded-xl text-xs font-bold"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── MODAL: EXPORTAÇÃO CUSTOMER MATCH (META ADS & GOOGLE ADS — 100% ZERO SPAM) ── */}
        <Dialog open={customerMatchModalOpen} onOpenChange={setCustomerMatchModalOpen}>
          <DialogContent className="max-w-2xl rounded-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-lg font-black flex items-center gap-2">
                <Target className="w-5 h-5 text-sky-600 shrink-0" />
                <span>Exportar Público p/ Anúncios (Customer Match)</span>
                <Badge className="bg-emerald-600 text-white text-[10px] border-0">
                  100% Zero Spam Z-API
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-xs">
                Reative ex-hóspedes da Booking.com e Airbnb exibindo anúncios silenciosos no Instagram, Facebook e Google — sem disparar nenhuma mensagem fria no WhatsApp.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-1">
              {/* Banner Anti-Spam */}
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5 text-xs">
                  <div className="font-black text-emerald-800 dark:text-emerald-300">
                    Proteção Total do Número Oficial de WhatsApp (Zero Disparo em Massa)
                  </div>
                  <p className="text-emerald-700/90 dark:text-emerald-200/80 text-[11px] leading-relaxed">
                    Esta ferramenta gera apenas a planilha oficial criptografável para upload no Gerenciador de Anúncios. Nenhuma mensagem é enviada via Z-API ou e-mail.
                  </p>
                </div>
              </div>

              {/* Passo 1: Plataforma */}
              <div className="space-y-2">
                <Label className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                  1. Escolha a Plataforma de Destino
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCmPlatform("meta")}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      cmPlatform === "meta"
                        ? "border-sky-600 bg-sky-500/10 ring-1 ring-sky-600/30"
                        : "border-border bg-card hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-black text-xs text-foreground flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5 text-sky-600" />
                        <span>Meta Ads (Instagram & Facebook)</span>
                      </span>
                      {cmPlatform === "meta" && (
                        <Badge className="bg-sky-600 text-white text-[9px] px-1.5 py-0">Selecionado</Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Colunas oficiais <code className="font-mono">email, phone, fn, ln, ct, st, country, value</code> (com LTV em R$ p/ Público Semelhante Lookalike 1%).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCmPlatform("google")}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                      cmPlatform === "google"
                        ? "border-sky-600 bg-sky-500/10 ring-1 ring-sky-600/30"
                        : "border-border bg-card hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-black text-xs text-foreground flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-amber-600" />
                        <span>Google Ads (Busca, YouTube & Maps)</span>
                      </span>
                      {cmPlatform === "google" && (
                        <Badge className="bg-sky-600 text-white text-[9px] px-1.5 py-0">Selecionado</Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Cabeçalhos oficiais <code className="font-mono">Email, Phone, First Name, Last Name, Country, Zip</code> no padrão E.164 (<code className="font-mono">+55...</code>).
                    </p>
                  </button>
                </div>
              </div>

              {/* Passo 2: Segmento Estratégico */}
              <div className="space-y-2">
                <Label className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                  2. Escolha o Segmento de Hóspedes
                </Label>
                <div className="grid grid-cols-1 gap-2">
                  {[
                    {
                      id: "ota_only" as const,
                      title: "🌐 Ex-Hóspedes de OTAs (Booking.com / Airbnb)",
                      desc: "Ideal para campanha 'Na próxima vez em Campos, reserve em corpflats.com.br com 5% OFF no PIX e sem taxas'.",
                      count: customerMatchCounts.ota_only,
                      recommended: true,
                    },
                    {
                      id: "vip_ltv" as const,
                      title: "⭐ Campeões de LTV & Recorrentes (Semente p/ Lookalike 1%)",
                      desc: "Hóspedes VIP, recorrentes ou maior faturamento — ideal para a Meta encontrar novos clientes com perfil idêntico.",
                      count: customerMatchCounts.vip_ltv,
                      recommended: false,
                    },
                    {
                      id: "corporate" as const,
                      title: "🏢 Público Executivo & Corporativo (Seg–Qui)",
                      desc: "Hóspedes vinculados a empresas/CNPJ para anúncios focados em NFS-e Nacional automática, Wi-Fi fibra e garagem.",
                      count: customerMatchCounts.corporate,
                      recommended: false,
                    },
                    {
                      id: "weekend_leisure" as const,
                      title: "🥂 Lazer, Casais & Fim de Semana",
                      desc: "Hóspedes PF sem vínculo PJ — ideal para campanhas de sexta a domingo no Soho Residence.",
                      count: customerMatchCounts.weekend_leisure,
                      recommended: false,
                    },
                    {
                      id: "all" as const,
                      title: "📋 Base Completa Qualificada (Todos os Hóspedes com E-mail/Telefone)",
                      desc: "Exporta toda a base higienizada deduplicada (exceto reservas confidenciais de agências B2B).",
                      count: customerMatchCounts.all,
                      recommended: false,
                    },
                  ].map((seg) => (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => setCmSegment(seg.id)}
                      className={`p-3 rounded-2xl border text-left transition-all flex items-center justify-between gap-3 cursor-pointer ${
                        cmSegment === seg.id
                          ? "border-primary bg-primary/8 ring-1 ring-primary/25"
                          : "border-border bg-card hover:bg-muted/30"
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-xs text-foreground">{seg.title}</span>
                          {seg.recommended && (
                            <Badge className="bg-amber-500 text-white text-[9px] px-1.5 py-0 border-0">
                              Recomendado
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-snug">{seg.desc}</p>
                      </div>
                      <Badge variant="outline" className="shrink-0 font-mono text-[10px] px-2 py-0.5">
                        ~{seg.count} contatos
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>

              {/* Passo 3: Criptografia SHA-256 LGPD */}
              <div className="p-3.5 rounded-2xl border border-border bg-muted/25 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-foreground">
                      Pré-criptografar dados em SHA-256 no servidor (Modo LGPD Estrito)
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">
                      Quando ativado, e-mails, telefones e nomes já saem hasheados em SHA-256 (padrão oficial Meta/Google). Desativado exporta normalizado em E.164 para hash automático no navegador do Ads Manager.
                    </p>
                  </div>
                </div>
                <Switch checked={cmHashed} onCheckedChange={setCmHashed} />
              </div>

              {/* Instrução Rápida de Uso */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-border text-[11px] text-muted-foreground space-y-1">
                <div className="font-bold text-foreground">Como subir em 1 minuto:</div>
                {cmPlatform === "meta" ? (
                  <p>
                    Abra <strong>Gerenciador de Negócios Meta → Públicos → Criar Público → Público Personalizado → Lista de Clientes</strong>, marque <em>&quot;Inclui coluna de valor do cliente (LTV)&quot;</em> e envie o CSV baixado.
                  </p>
                ) : (
                  <p>
                    Abra <strong>Google Ads → Ferramentas → Gerenciador de Públicos-Alvo → Segmentos de Dados → + Lista de Clientes</strong> e faça o upload do arquivo CSV gerado.
                  </p>
                )}
              </div>
            </div>

            <DialogFooter className="border-t border-border pt-3 flex flex-col sm:flex-row items-center justify-between gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCustomerMatchModalOpen(false)}
                className="rounded-xl text-xs font-bold w-full sm:w-auto"
              >
                Cancelar
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const url = `/api/pms/guests/export/customer-match?platform=${encodeURIComponent(
                      cmPlatform
                    )}&segment=${encodeURIComponent(cmSegment)}&hashed=${cmHashed ? "1" : "0"}`
                    const res = await fetch(url, { credentials: "include" })
                    if (!res.ok) {
                      const errData = await res.json().catch(() => ({}))
                      throw new Error(errData.error || "Não foi possível exportar o arquivo Customer Match.")
                    }
                    const blob = await res.blob()
                    const disp = res.headers.get("Content-Disposition") || ""
                    const matchName = disp.match(/filename="?([^";]+)"?/i)
                    const fileName =
                      matchName?.[1] ||
                      `corpflats_customer_match_${cmPlatform}_${cmSegment}_${new Date()
                        .toISOString()
                        .slice(0, 10)}.csv`
                    const dlUrl = URL.createObjectURL(blob)
                    const a = document.createElement("a")
                    a.href = dlUrl
                    a.download = fileName
                    document.body.appendChild(a)
                    a.click()
                    document.body.removeChild(a)
                    URL.revokeObjectURL(dlUrl)
                    toast({
                      title: "Lista Customer Match exportada!",
                      description: `Arquivo ${fileName} pronto para upload no ${
                        cmPlatform === "meta" ? "Meta Ads" : "Google Ads"
                      } (Zero Spam).`,
                    })
                  } catch (err: any) {
                    toast({
                      title: "Erro ao exportar Customer Match",
                      description: err?.message || "Tente novamente em instantes.",
                      variant: "destructive",
                    })
                  }
                }}
                className="rounded-xl text-xs font-black gap-1.5 bg-sky-600 hover:bg-sky-700 text-white w-full sm:w-auto px-4 h-9"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Baixar CSV {cmPlatform === "meta" ? "Meta Ads (+ LTV)" : "Google Ads"}
                </span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <DuplicateReservationModal
          open={Boolean(duplicateTarget)}
          onOpenChange={(open) => {
            if (!open) setDuplicateTarget(null)
          }}
          sourceReservation={duplicateTarget}
          onDuplicated={async () => {
            fetchGuests()
            if (activeGuest?.id) {
              try {
                const res = await fetch(`/api/pms/guests/${activeGuest.id}`, { credentials: "include" })
                if (res.ok) {
                  const updated = await res.json()
                  setActiveGuest(updated)
                }
              } catch {}
            }
          }}
          onOpenFullEditor={(draft) => {
            setDuplicateTarget(null)
            setDetailModalOpen(false)
            setDuplicateFullDraft(draft)
          }}
          onOpenEditCreated={(createdRes) => {
            setDuplicateTarget(null)
            setDetailModalOpen(false)
            setLocation(`/reservas?editCode=${encodeURIComponent(createdRes.code || createdRes.id)}`)
          }}
          onFocusInMap={(checkinDate, flatNumber) => {
            setDuplicateTarget(null)
            setDetailModalOpen(false)
            setLocation(`/reservas?focusDate=${encodeURIComponent(checkinDate)}&focusFlat=${encodeURIComponent(flatNumber)}`)
          }}
        />

        {duplicateFullDraft && (
          <Suspense fallback={null}>
            <PmsCalendarLazy
              modalOnly
              duplicateDraft={duplicateFullDraft}
              onModalClosed={async () => {
                setDuplicateFullDraft(null)
                fetchGuests()
                if (activeGuest?.id) {
                  try {
                    const res = await fetch(`/api/pms/guests/${activeGuest.id}`, { credentials: "include" })
                    if (res.ok) {
                      const updated = await res.json()
                      setActiveGuest(updated)
                    }
                  } catch {}
                }
              }}
            />
          </Suspense>
        )}
      </div>
    </Shell>
  )
}
