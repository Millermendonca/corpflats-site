import { memo, useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useRoute } from "wouter"
import { format, parseISO, differenceInDays } from "date-fns"
import { ptBR } from "date-fns/locale"
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  BedDouble,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Layers,
  Loader2,
  Phone,
  QrCode,
  Receipt,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
} from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { resolveReservationCardPricing } from "@/lib/card-pricing"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { CorpFlatsIcon, CorpFlatsSplashScreen, CorpFlatsWordmark } from "@/components/brand-logo"
import { FinancialDocumentsSection } from "@/components/financial-documents-section"
import { useToast } from "@/hooks/use-toast"
import { formatPhoneForWhatsAppCheck, formatSmartPhone } from "@/lib/phone-mask"
import { getPrimaryEmail, parseEmailList, validateEmailList } from "@/lib/email-utils"
import { clearRequesterDeviceToken, saveRequesterDeviceToken } from "@/lib/requester-portal-memory"
import {
  doStayDatesOverlap,
  inspectSlotDuplicates,
  type GuestSlotCandidate,
  type SlotDuplicateInspection,
} from "@/lib/duplicate-guest-guard"

const PLACEHOLDER_GUEST_RE =
  /^(a\s*definir.*|informar\s*depois.*|pendente.*|sem\s+nome|h[óo]spede(\s+(ota|\d+))?|acompanhante(\s+\d+)?|guest(\s+\d+)?)$/i

function cleanPlaceholderName(raw?: string | null): string {
  const s = String(raw || "").trim()
  if (!s || PLACEHOLDER_GUEST_RE.test(s)) return ""
  return s
}

function phonesMatchBrLocal(phoneA?: string | null, phoneB?: string | null): boolean {
  const cleanDigits = (raw?: string | null) => {
    let d = String(raw || "").replace(/\D/g, "")
    while (d.startsWith("0")) d = d.slice(1)
    return d
  }
  const a = cleanDigits(phoneA)
  const b = cleanDigits(phoneB)
  if (a.length < 8 || b.length < 8) return false
  if (a === b) return true
  if (a.slice(-8) !== b.slice(-8)) return false
  const getDdd = (d: string) => {
    if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d.slice(2, 4)
    if (d.length === 10 || d.length === 11) return d.slice(0, 2)
    return null
  }
  const dddA = getDdd(a)
  const dddB = getDdd(b)
  if (dddA && dddB && dddA !== dddB) return false
  return true
}

function normalizePhoneForPost(raw: string) {
  const trimmed = String(raw || "").trim()
  const digits = trimmed.replace(/\D/g, "")
  const isIntl = trimmed.startsWith("+") && !digits.startsWith("55")
  return {
    isIntl,
    digits,
    payload: isIntl ? `+${digits}` : digits,
  }
}

function isCompleteGuestName(name: string): boolean {
  const clean = cleanPlaceholderName(name)
  return clean.split(/\s+/).filter(Boolean).length >= 2
}

function isCompleteGuestPhone(phone: string): boolean {
  const p = normalizePhoneForPost(phone)
  return p.digits.length >= (p.isIntl ? 8 : 10)
}

const HoldCountdownBadge = memo(function HoldCountdownBadge({
  expiresAt,
  onExpire,
}: {
  expiresAt: string
  onExpire: () => void
}) {
  const computeLabel = () => {
    const diff = new Date(expiresAt).getTime() - Date.now()
    if (diff <= 0) return "00:00"
    const totalSecs = Math.floor(diff / 1000)
    const mins = Math.floor(totalSecs / 60)
    const secs = totalSecs % 60
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
  }

  const [timeStr, setTimeStr] = useState<string>(computeLabel)
  const expiredNotifiedRef = useRef(false)

  useEffect(() => {
    expiredNotifiedRef.current = false
    const tick = () => {
      const diff = new Date(expiresAt).getTime() - Date.now()
      if (diff <= 0) {
        setTimeStr("00:00")
        if (!expiredNotifiedRef.current) {
          expiredNotifiedRef.current = true
          onExpire()
        }
      } else {
        const totalSecs = Math.floor(diff / 1000)
        const mins = Math.floor(totalSecs / 60)
        const secs = totalSecs % 60
        setTimeStr(`${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`)
      }
    }
    tick()
    const interval = setInterval(tick, 1000)
    return () => clearInterval(interval)
  }, [expiresAt, onExpire])

  return (
    <Badge
      variant="outline"
      className="bg-white border-amber-300 font-mono font-bold text-sm px-2.5 py-1 text-amber-800 shrink-0"
    >
      ⏳ {timeStr}
    </Badge>
  )
})

function WhatsAppIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}

function formatDateBr(dateStr?: string): string {
  if (!dateStr) return "—"
  const parts = String(dateStr).slice(0, 10).split("-")
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`
  return String(dateStr)
}

function formatMoney(val?: number | string | null): string {
  return Number(val || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function formatDateTimeBr(dateStr?: string): string {
  if (!dateStr) return ""
  try {
    const d = new Date(dateStr)
    if (!isNaN(d.getTime())) {
      return format(d, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    }
  } catch {}
  return String(dateStr)
}

function computeCardAmount(pixAmt: number): number {
  return Math.round((Number(pixAmt) || 0) * 1.05 * 100) / 100
}

interface NormalizedGuestSlot {
  index: number
  name: string
  phone: string
  hasCompletedCheckin: boolean
  informLater: boolean
}

function getNormalizedFlatGuests(item: any): NormalizedGuestSlot[] {
  const gCount = Math.min(3, Math.max(1, Number(item?.guestCount) || 1))
  const rawArr = Array.isArray(item?.guests) ? item.guests : []
  const result: NormalizedGuestSlot[] = []

  for (let i = 1; i <= gCount; i++) {
    const fromArr = rawArr.find((g: any) => Number(g?.index) === i) || rawArr[i - 1] || {}
    if (i === 1) {
      const name = cleanPlaceholderName(fromArr?.name || item?.guestName || "")
      const rawPhone = String(fromArr?.phone || fromArr?.whatsapp || item?.guestPhone || "").trim()
      result.push({
        index: 1,
        name,
        phone: name || !item?.informGuestsLater ? rawPhone : "",
        hasCompletedCheckin: Boolean(fromArr?.hasCompletedCheckin || item?.preCheckinCompleted),
        informLater: Boolean(item?.informGuestsLater && !name),
      })
    } else if (i === 2) {
      const name = cleanPlaceholderName(fromArr?.name || item?.guest2Name || "")
      const rawPhone = String(fromArr?.phone || fromArr?.whatsapp || item?.guest2Phone || "").trim()
      result.push({
        index: 2,
        name,
        phone: rawPhone,
        hasCompletedCheckin: Boolean(fromArr?.hasCompletedCheckin),
        informLater: Boolean((item?.guest2InformLater || fromArr?.informLater) && !name),
      })
    } else {
      const name = cleanPlaceholderName(fromArr?.name || item?.guest3Name || "")
      const rawPhone = String(fromArr?.phone || fromArr?.whatsapp || item?.guest3Phone || "").trim()
      result.push({
        index: 3,
        name,
        phone: rawPhone,
        hasCompletedCheckin: Boolean(fromArr?.hasCompletedCheckin),
        informLater: Boolean((item?.guest3InformLater || fromArr?.informLater) && !name),
      })
    }
  }

  return result
}

function isFlatInactive(item: any): boolean {
  const st = String(item?.status || "").toLowerCase()
  return Boolean(item?.isCancelled || item?.isExpired || st === "cancelada" || st === "cancelled" || st === "expirada")
}

function getFlatKey(item: any, idx: number): string {
  return String(item?.code || item?.id || `flat-${idx}`)
}

interface GuestSlotDraft {
  name: string
  phone: string
  waStatus: "idle" | "checking" | "valid" | "invalid"
}

interface FlatInlineDraft {
  flatKey: string
  code: string
  guestCount: number
  requesterIsGuest1: boolean
  guests: [GuestSlotDraft, GuestSlotDraft, GuestSlotDraft]
  dirty: boolean
  saving: boolean
  justSaved: boolean
  lastError: string | null
}

function buildDraftFromItem(item: any, idx: number): FlatInlineDraft {
  const normalized = getNormalizedFlatGuests(item)
  const gCount = Math.min(3, Math.max(1, Number(item?.guestCount) || 1))
  const mkSlot = (i: number): GuestSlotDraft => {
    const g = normalized[i]
    return {
      name: g?.name || "",
      phone: g?.phone ? formatSmartPhone(g.phone) : "",
      waStatus: "idle",
    }
  }
  return {
    flatKey: getFlatKey(item, idx),
    code: String(item?.code || ""),
    guestCount: gCount,
    requesterIsGuest1: Boolean(item?.requesterIsGuest1),
    guests: [mkSlot(0), mkSlot(1), mkSlot(2)],
    dirty: false,
    saving: false,
    justSaved: false,
    lastError: null,
  }
}

function getFlatCompletionBadge(item: any): {
  label: string
  className: string
  state: "cancelled" | "expired" | "complete" | "partial" | "pending"
} {
  const st = String(item?.status || "").toLowerCase()
  if (item?.isCancelled || st === "cancelada" || st === "cancelled") {
    return {
      label: "Cancelado",
      className: "bg-rose-50 text-rose-700 border-rose-200",
      state: "cancelled",
    }
  }
  if (item?.isExpired || st === "expirada") {
    return {
      label: "Expirado",
      className: "bg-amber-50 text-amber-800 border-amber-300",
      state: "expired",
    }
  }
  const guests = getNormalizedFlatGuests(item)
  const g1 = guests[0]
  const g1Complete = Boolean(g1 && isCompleteGuestName(g1.name) && isCompleteGuestPhone(g1.phone) && !item?.guestPhoneInvalid)
  if (!g1Complete) {
    return {
      label: "Pendente",
      className: "bg-amber-50 text-amber-800 border-amber-200",
      state: "pending",
    }
  }
  const missingCompanion = guests.slice(1).some((g) => !isCompleteGuestName(g.name) || !isCompleteGuestPhone(g.phone))
  if (missingCompanion) {
    return {
      label: "⏳ Falta acompanhante",
      className: "bg-amber-50 text-amber-800 border-amber-200",
      state: "partial",
    }
  }
  return {
    label: guests.length > 1 ? "✓ Hóspedes cadastrados" : "✓ Hóspede cadastrado",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
    state: "complete",
  }
}

export default function RequesterPortal() {
  const [, setLocation] = useLocation()
  const [, paramsSol] = useRoute("/solicitante/:code")
  const [, paramsMin] = useRoute("/minha-reserva/:code")
  const [, paramsAlt] = useRoute("/portal-hospede/:code")
  const [, paramsGuest] = useRoute("/guest-portal/:code")
  const [, paramsPix] = useRoute("/copiar-pix/:code")
  const [, paramsPixShort] = useRoute("/pix/:code")
  const [, paramsCred] = useRoute("/credenciamento/:code")
  const [, paramsCredHosp] = useRoute("/credenciamento-hospede/:code")
  const [, paramsIdent] = useRoute("/identificar-reserva/:code")
  const [, paramsCad] = useRoute("/cadastro-hospede/:code")
  const { toast } = useToast()

  const getInitialCode = () => {
    const routeCode =
      paramsSol?.code ||
      paramsMin?.code ||
      paramsAlt?.code ||
      paramsGuest?.code ||
      paramsPix?.code ||
      paramsPixShort?.code ||
      paramsCred?.code ||
      paramsCredHosp?.code ||
      paramsIdent?.code ||
      paramsCad?.code
    if (routeCode) return decodeURIComponent(routeCode).trim()
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      return (sp.get("code") || sp.get("q") || sp.get("reserva") || "").trim()
    }
    return ""
  }

  const getInitialBatchCodes = () => {
    if (typeof window === "undefined") return [] as string[]
    const raw = (new URLSearchParams(window.location.search).get("codes") || "").trim()
    if (!raw) return [] as string[]
    return raw
      .split(/[,;|]+/)
      .map((c) => c.trim())
      .filter(Boolean)
  }

  const getUrlToken = () => {
    if (typeof window === "undefined") return ""
    const sp = new URLSearchParams(window.location.search)
    return (sp.get("t") || sp.get("token") || "").trim()
  }

  const parseLocatorAndToken = (input: string, fallbackToken = "") => {
    const trimmed = String(input || "").trim()
    if (!trimmed) return { locator: "", token: fallbackToken, codes: [] as string[] }
    if (
      /^https?:\/\//i.test(trimmed) ||
      trimmed.includes("/solicitante/") ||
      trimmed.includes("/credenciamento") ||
      trimmed.includes("/minha-reserva/") ||
      trimmed.includes("?t=") ||
      trimmed.includes("&t=") ||
      trimmed.includes("?codes=")
    ) {
      try {
        const normalized = /^https?:\/\//i.test(trimmed)
          ? trimmed
          : `https://corpflats.com.br${trimmed.startsWith("/") ? "" : "/"}${trimmed}`
        const parsed = new URL(normalized)
        const pathMatch = parsed.pathname.match(
          /\/(?:solicitante|credenciamento-hospede|credenciamento|identificar-reserva|identificar|cadastro-hospede|minha-reserva|portal-hospede|guest-portal|copiar-pix|pix)\/([^/?#]+)/i
        )
        const extractedLoc = pathMatch?.[1]
          ? decodeURIComponent(pathMatch[1]).trim().toUpperCase()
          : (parsed.searchParams.get("code") || parsed.searchParams.get("reserva") || "").trim().toUpperCase()
        const extractedTok = (parsed.searchParams.get("t") || parsed.searchParams.get("token") || "").trim()
        const extractedCodes = (parsed.searchParams.get("codes") || "")
          .split(/[,;|]+/)
          .map((c) => c.trim())
          .filter(Boolean)
        if (extractedLoc || extractedCodes.length > 0) {
          return {
            locator: extractedLoc,
            token: extractedTok || fallbackToken,
            codes: extractedCodes,
          }
        }
      } catch {}
    }
    return { locator: trimmed.toUpperCase(), token: fallbackToken, codes: [] as string[] }
  }

  const formatRequesterPortalError = (json: any, status?: number) => {
    const rawCode = String(json?.error || "").trim()
    const rawMsg = String(json?.message || "").trim()
    if (rawCode === "REQUESTER_TOKEN_REQUIRED") {
      return (
        rawMsg ||
        "Este link não contém o código de segurança exclusivo do solicitante. Solicite o reenvio abaixo ou fale com nossa equipe."
      )
    }
    if (rawMsg && (/^[A-Z0-9_]{3,}$/.test(rawCode) || status === 401 || status === 403)) {
      return rawMsg
    }
    if (rawCode && !/^[A-Z0-9_]{3,}$/.test(rawCode)) {
      return rawCode
    }
    if (status === 404) {
      return rawMsg || "Reserva ou pacote não encontrado. Confira o localizador informado."
    }
    return rawMsg || "Não foi possível localizar o pacote ou reserva."
  }

  const rawCode = getInitialCode()
  const initialBatchCodes = getInitialBatchCodes()
  const rawBatchKey = initialBatchCodes.join(",")

  const [code, setCode] = useState(rawCode)
  const [batchCodes, setBatchCodes] = useState<string[]>(initialBatchCodes)
  const [searchQuery, setSearchQuery] = useState(rawCode || initialBatchCodes.join(","))
  const [urlToken, setUrlToken] = useState<string>(getUrlToken)

  const [data, setData] = useState<any | null>(null)
  const [loading, setLoading] = useState<boolean>(Boolean(rawCode || initialBatchCodes.length > 0))
  const [error, setError] = useState<string | null>(null)
  const [accessRestricted, setAccessRestricted] = useState<boolean>(false)
  const [sendingAccessLink, setSendingAccessLink] = useState<boolean>(false)
  const [accessLinkFeedback, setAccessLinkFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null)
  const [accessLinkCooldown, setAccessLinkCooldown] = useState<number>(0)

  // Inline flat guest drafts
  const [flatDrafts, setFlatDrafts] = useState<Record<string, FlatInlineDraft>>({})
  const [savingAllFlats, setSavingAllFlats] = useState<boolean>(false)
  const lastLoadedLocatorKeyRef = useRef<string>("")

  // Copy states
  const [copiedPix, setCopiedPix] = useState(false)
  const [copiedReceipt, setCopiedReceipt] = useState(false)

  // Financial states (full access only)
  const [paymentMethodTab, setPaymentMethodTab] = useState<"pix" | "card">("pix")
  const [changingMethod, setChangingMethod] = useState(false)
  const [checkingPayment, setCheckingPayment] = useState(false)
  const [paymentPendingFeedback, setPaymentPendingFeedback] = useState(false)
  const [paymentSuccessNotice, setPaymentSuccessNotice] = useState(false)
  const [receiptModalOpen, setReceiptModalOpen] = useState(false)

  // Consolidated NFS-e states
  const [nfseOpen, setNfseOpen] = useState(false)
  const [nfseDoc, setNfseDoc] = useState("")
  const [nfseName, setNfseName] = useState("")
  const [nfseEmail, setNfseEmail] = useState("")
  const [emittingNfse, setEmittingNfse] = useState(false)
  const [nfseMessage, setNfseMessage] = useState<string | null>(null)

  // Modify dates modal state (inside collapsed accordion)
  const [modifyModalOpen, setModifyModalOpen] = useState(false)
  const [modTargetFlat, setModTargetFlat] = useState<any | null>(null)
  const [modStep, setModStep] = useState<"preview" | "checkout" | "success">("preview")
  const [modCheckinDate, setModCheckinDate] = useState("")
  const [modCheckoutDate, setModCheckoutDate] = useState("")
  const [modGuestCount, setModGuestCount] = useState(1)
  const [modReason, setModReason] = useState("")
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewData, setPreviewData] = useState<any | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutData, setCheckoutData] = useState<any | null>(null)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [modPaymentMethod, setModPaymentMethod] = useState<"pix" | "card">("pix")
  const [modCopiedPix, setModCopiedPix] = useState(false)
  const [modPollingActive, setModPollingActive] = useState(false)
  const [cancellingHold, setCancellingHold] = useState(false)
  const [confirmCancelHoldInline, setConfirmCancelHoldInline] = useState(false)
  const [modifySuccessInfo, setModifySuccessInfo] = useState<any | null>(null)

  // Cancel flat / whole package dialog state (NO window.confirm)
  const [cancelDialogTarget, setCancelDialogTarget] = useState<{
    mode: "single" | "whole"
    item?: any
  } | null>(null)
  const [cancelQuote, setCancelQuote] = useState<any | null>(null)
  const [loadingCancelQuote, setLoadingCancelQuote] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [cancelWholeConfirmChecked, setCancelWholeConfirmChecked] = useState(false)
  const [cancellingReservation, setCancellingReservation] = useState(false)

  const effectiveToken = useMemo(() => {
    return (urlToken || data?.requesterPortalToken || "").trim()
  }, [urlToken, data?.requesterPortalToken])

  const buildAuthQueryString = (extra?: Record<string, string>) => {
    const sp = new URLSearchParams()
    if (effectiveToken) sp.set("t", effectiveToken)
    if (extra) {
      Object.entries(extra).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") sp.set(k, v)
      })
    }
    const str = sp.toString()
    return str ? `?${str}` : ""
  }

  const fetchPortalData = async (
    targetCode = code,
    silent = false,
    tokenOverride?: string,
    batchCodesOverride?: string[]
  ) => {
    const q = String(targetCode || "").trim()
    const activeBatch = batchCodesOverride !== undefined ? batchCodesOverride : batchCodes
    if (!q && activeBatch.length === 0) {
      setLoading(false)
      return
    }
    try {
      if (!silent) setLoading(true)
      setError(null)
      setAccessRestricted(false)
      const freshUrlTok = getUrlToken()
      const tok = String(
        tokenOverride !== undefined ? tokenOverride : freshUrlTok || urlToken || data?.requesterPortalToken || ""
      ).trim()
      if (tok && tok !== urlToken) {
        setUrlToken(tok)
      }

      const sp = new URLSearchParams()
      if (tok) sp.set("t", tok)
      if (activeBatch.length > 0) sp.set("codes", activeBatch.join(","))
      const qs = sp.toString() ? `?${sp.toString()}` : ""

      const endpoint =
        !q && activeBatch.length > 0
          ? `/api/pms/requester-portal-batch${qs}`
          : `/api/pms/requester-portal/${encodeURIComponent(q)}${qs}`

      const res = await fetch(endpoint, { credentials: "include" })
      const json = await res.json().catch(() => ({}))
      if (res.status === 401 || res.status === 403) {
        if (q) clearRequesterDeviceToken(q)
        setAccessRestricted(true)
        setError(formatRequesterPortalError(json, res.status))
        setData(null)
        return
      }
      if (!res.ok || json.success === false) {
        setError(formatRequesterPortalError(json, res.status))
        return
      }
      setData(json)
      if (json?.requesterPortalToken && !json?.requester?.requesterIsGuest1) {
        const locToSave = String(json?.locatorCode || json?.reservation?.code || q || "").trim()
        if (locToSave) {
          saveRequesterDeviceToken(locToSave, json.requesterPortalToken)
        }
      }
      setAccessLinkFeedback(null)
      const resolvedMethod = String(json?.packageSummary?.paymentMethod || "").toLowerCase()
      if (resolvedMethod.includes("card") || resolvedMethod.includes("cartao")) {
        setPaymentMethodTab("card")
      }
    } catch (err: any) {
      if (!silent) {
        setError(err?.message || "Erro de conexão ao carregar o Portal do Solicitante.")
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (accessLinkCooldown <= 0) return
    const timer = setInterval(() => {
      setAccessLinkCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [accessLinkCooldown])

  useEffect(() => {
    const freshTok = getUrlToken()
    const freshBatch = getInitialBatchCodes()
    if (freshTok !== urlToken) setUrlToken(freshTok)
    setBatchCodes(freshBatch)
    if (rawCode || freshBatch.length > 0) {
      setCode(rawCode)
      setSearchQuery(rawCode || freshBatch.join(","))
      fetchPortalData(rawCode, false, freshTok, freshBatch)
    } else {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawCode, rawBatchKey])

  const handleRequestAccessLink = async () => {
    const targetLocator = String(code || searchQuery || "").trim().toUpperCase()
    if (!targetLocator || sendingAccessLink || accessLinkCooldown > 0) return
    setSendingAccessLink(true)
    setAccessLinkFeedback(null)
    try {
      const res = await fetch(
        `/api/pms/requester-portal/${encodeURIComponent(targetLocator)}/request-access-link`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ code: targetLocator }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (res.status === 429) {
        setAccessLinkFeedback({
          type: "error",
          message: json.message || "Aguarde alguns segundos antes de solicitar um novo envio.",
        })
        setAccessLinkCooldown(Number(json.retryAfterSeconds) || 60)
        return
      }
      if (!res.ok || json.success === false) {
        setAccessLinkFeedback({
          type: "error",
          message: json.message || "Não foi possível reenviar agora. Fale com nosso atendimento no WhatsApp.",
        })
        return
      }
      setAccessLinkFeedback({
        type: "success",
        message:
          json.message ||
          "Enviamos o link autenticado para o WhatsApp e/ou e-mail registrado na reserva.",
      })
      setAccessLinkCooldown(60)
    } catch {
      setAccessLinkFeedback({
        type: "error",
        message: "Erro de conexão ao solicitar o reenvio. Fale conosco no WhatsApp.",
      })
    } finally {
      setSendingAccessLink(false)
    }
  }

  const requester = data?.requester || {}
  const accessScope: "full" | "guests_only" = useMemo(() => {
    if (data?.accessScope === "guests_only") return "guests_only"
    if (data?.accessScope === "full") return "full"
    if (data?.requesterPortalToken || data?.financialHubUrl) return "full"
    if (data?.packageSummary && data.packageSummary.totalAmount !== undefined) return "full"
    if (data?.reservation && data.reservation.totalAmount !== undefined) return "full"
    return "guests_only"
  }, [data])
  const isFullAccess = accessScope === "full"

  const summary = useMemo(() => {
    if (data?.packageSummary) return data.packageSummary
    const r = data?.reservation
    if (!r) return null
    const stLower = String(r.status || "").toLowerCase()
    const pendingVal = r.pendingAmount ?? Math.max(0, (Number(r.totalAmount) || 0) - (Number(r.paidAmount) || 0))
    const resolvedCard = resolveReservationCardPricing(r, {
      totalAmount: Number(r.totalAmount) || 0,
      paidAmount: Number(r.paidAmount) || 0,
      pendingAmount: pendingVal,
    })
    return {
      packageCode: r.code,
      requesterName: data?.requester?.name || "",
      requesterEmail: data?.requester?.email || "",
      requesterPhone: data?.requester?.phone || "",
      requesterDocument: data?.requester?.document || "",
      totalAmount: r.totalAmount || 0,
      paidAmount: r.paidAmount || 0,
      pendingAmount: pendingVal,
      cardPricingMode: r.cardPricingMode ?? resolvedCard.cardPricingMode,
      customCardAmount: r.customCardAmount ?? resolvedCard.customCardAmount,
      hasPixDiscount: typeof r.hasPixDiscount === "boolean" ? r.hasPixDiscount : resolvedCard.hasPixDiscount,
      isStandardMarkup: typeof r.isStandardMarkup === "boolean" ? r.isStandardMarkup : resolvedCard.isStandardMarkup,
      cardTotalAmount: Number(r.cardTotalAmount) > 0 ? Number(r.cardTotalAmount) : resolvedCard.cardTotalAmount,
      cardPendingAmount:
        r.cardPendingAmount !== undefined && r.cardPendingAmount !== null
          ? Number(r.cardPendingAmount)
          : resolvedCard.cardPendingAmount,
      isPaid: Boolean(r.isPaid),
      isFaturadoBoleto: Boolean(r.isFaturadoBoleto),
      channel: r.channel || "direto",
      isOtaPackage: Boolean(r.isOtaPackage ?? r.isOta),
      isOtaPayAtProperty: Boolean(r.isOtaPayAtProperty),
      isAllCancelled: stLower === "cancelada" || stLower === "cancelled",
      isAllExpired: stLower === "expirada",
      paymentMethod: r.paymentMethod || "pix",
      pixCopiaECola: r.pixCopiaECola || null,
      pixTxId: r.pixTxId || null,
      mpInitPoint: r.mpInitPoint || null,
      expiresAt: r.expiresAt || null,
      items: [r],
    }
  }, [data?.packageSummary, data?.reservation, data?.requester])

  const items: any[] = useMemo(() => {
    if (Array.isArray(data?.items) && data.items.length > 0) return data.items
    if (Array.isArray(summary?.items) && summary.items.length > 0) return summary.items
    if (data?.reservation) return [data.reservation]
    return []
  }, [data?.items, summary?.items, data?.reservation])

  const activeItems = useMemo(() => items.filter((it) => it && !isFlatInactive(it)), [items])
  const isPackage = Boolean(data?.isPackage ?? items.length > 1)
  const locatorCode = String(
    data?.locatorCode || summary?.packageCode || code || (items.length === 1 ? items[0]?.code : "") || ""
  ).trim()

  const rawRequesterName = String(requester?.name || summary?.requesterName || "").trim()
  const companyOrAgencyName = String(requester?.companyName || requester?.agencyName || "").trim()
  const requesterName = rawRequesterName || companyOrAgencyName || "Solicitante"
  const requesterPhone = String(requester?.whatsapp || requester?.phone || summary?.requesterPhone || "").trim()
  const requesterHasOwnIdentity = Boolean(
    isFullAccess &&
      rawRequesterName &&
      !/^solicitante$/i.test(rawRequesterName) &&
      rawRequesterName.split(/\s+/).filter(Boolean).length >= 2 &&
      requesterPhone.replace(/\D/g, "").length >= 8
  )

  // Synchronize inline flat drafts with server items without losing unsaved edits in other flats
  useEffect(() => {
    if (!items.length) {
      setFlatDrafts({})
      return
    }
    const datasetKey = `${locatorCode}|${items.map((it, idx) => getFlatKey(it, idx)).join(",")}`
    const isFreshDataset = lastLoadedLocatorKeyRef.current !== datasetKey
    lastLoadedLocatorKeyRef.current = datasetKey

    setFlatDrafts((prev) => {
      const next: Record<string, FlatInlineDraft> = {}
      items.forEach((it, idx) => {
        const key = getFlatKey(it, idx)
        const existing = prev[key]
        if (!isFreshDataset && existing && existing.dirty) {
          next[key] = existing
        } else {
          const fresh = buildDraftFromItem(it, idx)
          if (!isFreshDataset && existing?.justSaved) {
            fresh.justSaved = true
          }
          next[key] = fresh
        }
      })
      return next
    })
  }, [items, locatorCode])

  const totalAmount = Number(summary?.totalAmount || 0)
  const paidAmount = Number(summary?.paidAmount || 0)
  const pendingAmount = Math.max(0, Number(summary?.pendingAmount ?? totalAmount - paidAmount))
  const resolvedSummaryCard = resolveReservationCardPricing(summary, {
    totalAmount,
    paidAmount,
    pendingAmount,
  })
  const cardPendingAmount =
    summary?.cardPendingAmount !== undefined && summary?.cardPendingAmount !== null
      ? Number(summary.cardPendingAmount)
      : resolvedSummaryCard.cardPendingAmount
  const hasPixDiscount =
    typeof summary?.hasPixDiscount === "boolean" ? summary.hasPixDiscount : resolvedSummaryCard.hasPixDiscount
  const isStandardMarkup =
    typeof summary?.isStandardMarkup === "boolean" ? summary.isStandardMarkup : resolvedSummaryCard.isStandardMarkup
  const isAllCancelled = Boolean(
    summary?.isAllCancelled || (items.length > 0 && items.every((it) => it.isCancelled || it.status === "cancelada"))
  )
  const isAllExpired = Boolean(
    summary?.isAllExpired || (items.length > 0 && items.every((it) => it.isExpired || it.status === "expirada"))
  )
  const isFaturadoBoleto = Boolean(summary?.isFaturadoBoleto)
  const isOtaPackage = Boolean(summary?.isOtaPackage)
  const isOtaPayAtProperty = Boolean(summary?.isOtaPayAtProperty)
  const otaChannelLabel = String(summary?.channel || "").toLowerCase().includes("airbnb")
    ? "Airbnb"
    : String(summary?.channel || "").toLowerCase().includes("expedia")
      ? "Expedia"
      : "Booking.com"
  const isPaid = Boolean(
    isFullAccess && !isAllCancelled && !isAllExpired && (summary?.isPaid || (totalAmount > 0 && pendingAmount <= 0.01))
  )
  const hasUnpaidPreReservation = Boolean(
    isFullAccess &&
      !isPaid &&
      !isFaturadoBoleto &&
      !isOtaPayAtProperty &&
      !isAllCancelled &&
      !isAllExpired &&
      activeItems.some(
        (it) => String(it.status || "").toLowerCase() === "pre_reserva" || it.operationalStatus === "aguardando_pagamento"
      )
  )
  const holdExpiresAt = summary?.expiresAt || activeItems.find((it) => it.expiresAt)?.expiresAt || null
  const myGuestFlats = useMemo(
    () => (isFullAccess ? activeItems.filter((it) => Boolean(it?.requesterIsGuest1)) : []),
    [isFullAccess, activeItems]
  )
  const separateOwnStays: any[] = useMemo(
    () => (isFullAccess && Array.isArray(data?.requesterOwnStays) ? data.requesterOwnStays : []),
    [isFullAccess, data?.requesterOwnStays]
  )
  const hasSavedGuestAccount = useMemo(() => {
    if (typeof window === "undefined") return false
    try {
      return Boolean(localStorage.getItem("corpflats_guest_token") || localStorage.getItem("corpflats_guest_profile"))
    } catch {
      return false
    }
  }, [data])

  const openGuestStayWithReturn = (targetUrl: string) => {
    try {
      const effectiveTok = String(data?.requesterPortalToken || urlToken || "").trim()
      const currentReturnPath = `/solicitante/${encodeURIComponent(locatorCode)}${effectiveTok ? `?t=${encodeURIComponent(effectiveTok)}` : ""}`
      sessionStorage.setItem(
        "cf_requester_portal_return",
        JSON.stringify({
          locatorCode,
          portalUrl: currentReturnPath,
          isPackage,
          flatsCount: activeItems.length || items.length || 1,
          savedAt: Date.now(),
        })
      )
    } catch {}
    const navUrl = targetUrl.includes("view=guest")
      ? targetUrl
      : `${targetUrl}${targetUrl.includes("?") ? "&" : "?"}view=guest`
    setLocation(navUrl)
  }

  const adminWhatsApp = String(data?.adminWhatsApp || "5522997124021")
  const rawAdminDigits = adminWhatsApp.replace(/\D/g, "")
  const finalWaNumber =
    rawAdminDigits.length === 10 || rawAdminDigits.length === 11 ? `55${rawAdminDigits}` : rawAdminDigits
  const whatsappUrl = `https://wa.me/${finalWaNumber}?text=${encodeURIComponent(
    `Olá! Sou ${requesterName} (Solicitante) e preciso de apoio com o localizador ${locatorCode || batchCodes.join(", ")}.`
  )}`

  // Real-time duplicate guest inspection across all active flats & guest slots
  const duplicateMap = useMemo(() => {
    const emptyInsp: SlotDuplicateInspection = {
      hasConflict: false,
      firstConflict: null,
      byField: {},
    }
    const allSlots: GuestSlotCandidate[] = []
    items.forEach((it, idx) => {
      if (!it || isFlatInactive(it)) return
      const key = getFlatKey(it, idx)
      const draft = flatDrafts[key] || buildDraftFromItem(it, idx)
      const flatLabel = it.flatNumber ? `Flat ${it.flatNumber}` : `Flat #${idx + 1}`
      for (let s = 0; s < draft.guestCount; s++) {
        const slot = draft.guests[s]
        const isOptionalBlank = s >= 1 && !slot.name.trim() && !slot.phone.trim()
        allSlots.push({
          flatIndex: idx,
          flatLabel,
          guestIndex: s + 1,
          name: slot.name,
          phone: slot.phone,
          informLater: isOptionalBlank,
          checkinDate: it.checkinDate || "",
          checkoutDate: it.checkoutDate || "",
        })
      }
    })

    const map = new Map<string, [SlotDuplicateInspection, SlotDuplicateInspection, SlotDuplicateInspection]>()
    items.forEach((it, idx) => {
      const key = getFlatKey(it, idx)
      if (!it || isFlatInactive(it)) {
        map.set(key, [emptyInsp, emptyInsp, emptyInsp])
        return
      }
      const draft = flatDrafts[key] || buildDraftFromItem(it, idx)
      const flatLabel = it.flatNumber ? `Flat ${it.flatNumber}` : `Flat #${idx + 1}`
      const tuple: [SlotDuplicateInspection, SlotDuplicateInspection, SlotDuplicateInspection] = [
        emptyInsp,
        emptyInsp,
        emptyInsp,
      ]
      for (let s = 0; s < draft.guestCount; s++) {
        const slot = draft.guests[s]
        const isOptionalBlank = s >= 1 && !slot.name.trim() && !slot.phone.trim()
        if (isOptionalBlank) continue
        const candidate: GuestSlotCandidate = {
          flatIndex: idx,
          flatLabel,
          guestIndex: s + 1,
          name: slot.name,
          phone: slot.phone,
          informLater: false,
          checkinDate: it.checkinDate || "",
          checkoutDate: it.checkoutDate || "",
        }
        tuple[s] = inspectSlotDuplicates(candidate, allSlots)
      }
      map.set(key, tuple)
    })
    return map
  }, [items, flatDrafts])

  const reqPhoneCandidates = useMemo(() => {
    if (!isFullAccess) return [] as string[]
    const list = [requester?.whatsapp, requester?.phone, summary?.requesterPhone].filter(Boolean) as string[]
    return Array.from(new Set(list.filter((p) => String(p).replace(/\D/g, "").length >= 8)))
  }, [isFullAccess, requester?.whatsapp, requester?.phone, summary?.requesterPhone])

  const dirtyActiveFlats = useMemo(() => {
    return items
      .map((it, idx) => ({ item: it, idx, key: getFlatKey(it, idx) }))
      .filter(({ item, key }) => !isFlatInactive(item) && Boolean(flatDrafts[key]?.dirty))
  }, [items, flatDrafts])

  useEffect(() => {
    if (typeof document === "undefined") return
    const activeLoc = String(locatorCode || code || "").trim().toUpperCase()
    if (data && activeLoc) {
      document.title = `Portal do Solicitante (${activeLoc}) | CorpFlats`
    } else {
      document.title = "Portal do Solicitante | CorpFlats"
    }
  }, [data, locatorCode, code])

  // Auto scroll to #hospedes when hash is present
  useEffect(() => {
    if (typeof window === "undefined" || !data || window.location.hash !== "#hospedes") return
    const timer = setTimeout(() => {
      const el = document.getElementById("hospedes")
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" })
    }, 220)
    return () => clearTimeout(timer)
  }, [data])

  // Auto polling for pending payment (full access only)
  useEffect(() => {
    if (
      !isFullAccess ||
      !locatorCode ||
      isPaid ||
      isFaturadoBoleto ||
      isOtaPayAtProperty ||
      isAllCancelled ||
      isAllExpired
    ) {
      return
    }
    const timer = setInterval(async () => {
      try {
        const qs = buildAuthQueryString()
        const res = await fetch(`/api/pms/reservations/${encodeURIComponent(locatorCode)}/payment-status${qs}`)
        if (!res.ok) return
        const json = await res.json()
        if (json.paid || json.isExpiredPreReservation || json.status === "expirada") {
          if (json.paid) setPaymentSuccessNotice(true)
          await fetchPortalData(locatorCode, true)
        } else if (json.packageSummary) {
          setData((prev: any) => (prev ? { ...prev, packageSummary: json.packageSummary } : prev))
        } else if (
          json.totalAmount !== undefined ||
          json.cardPendingAmount !== undefined ||
          json.cardPricingMode !== undefined ||
          json.pixCopiaECola ||
          json.mpInitPoint !== undefined
        ) {
          setData((prev: any) =>
            prev?.reservation
              ? {
                  ...prev,
                  reservation: {
                    ...prev.reservation,
                    ...(json.totalAmount !== undefined ? { totalAmount: json.totalAmount } : {}),
                    ...(json.cardPricingMode !== undefined ? { cardPricingMode: json.cardPricingMode } : {}),
                    ...(json.customCardAmount !== undefined ? { customCardAmount: json.customCardAmount } : {}),
                    ...(typeof json.hasPixDiscount === "boolean" ? { hasPixDiscount: json.hasPixDiscount } : {}),
                    ...(typeof json.isStandardMarkup === "boolean" ? { isStandardMarkup: json.isStandardMarkup } : {}),
                    ...(json.cardTotalAmount !== undefined ? { cardTotalAmount: json.cardTotalAmount } : {}),
                    ...(json.cardPendingAmount !== undefined ? { cardPendingAmount: json.cardPendingAmount } : {}),
                    ...(json.pixCopiaECola ? { pixCopiaECola: json.pixCopiaECola } : {}),
                    ...(json.mpInitPoint !== undefined ? { mpInitPoint: json.mpInitPoint } : {}),
                  },
                }
              : prev
          )
        }
      } catch {}
    }, 6000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullAccess, locatorCode, effectiveToken, isPaid, isFaturadoBoleto, isOtaPayAtProperty, isAllCancelled, isAllExpired])

  // Modify Checkout Status Polling
  useEffect(() => {
    if (!isFullAccess || !modPollingActive || !checkoutData?.pendingId || !modifyModalOpen || !modTargetFlat?.code) {
      return
    }
    const pendingId = checkoutData.pendingId
    const targetModCode = modTargetFlat.code
    const qs = buildAuthQueryString({
      pendingId: String(pendingId),
      ...(isPackage ? { packageCode: locatorCode } : {}),
    })
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify-status${qs}`)
        if (!res.ok) return
        const json = await res.json()
        if (json.paid || json.status === "paid" || json.committed) {
          clearInterval(interval)
          setModPollingActive(false)
          setModifySuccessInfo({
            message: json.message || "Pagamento confirmado! As datas da acomodação foram atualizadas.",
            newCheckinDate: json.newCheckinDate || checkoutData.newDates?.checkinDate,
            newCheckoutDate: json.newCheckoutDate || checkoutData.newDates?.checkoutDate,
            newFlatNumber: json.flatNumber || checkoutData.newFlatNumber || modTargetFlat.flatNumber,
          })
          setModStep("success")
          fetchPortalData(locatorCode, true)
        } else if (json.status === "expired") {
          clearInterval(interval)
          setModPollingActive(false)
          setCheckoutError("O prazo de 30 minutos para pagamento expirou. Reinicie a alteração.")
        }
      } catch {}
    }, 2500)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullAccess, modPollingActive, checkoutData?.pendingId, modifyModalOpen, modTargetFlat?.code])

  // Inline Guest Form Handlers
  const updateFlatGuestField = (
    flatKey: string,
    slotIndex: 0 | 1 | 2,
    field: "name" | "phone",
    rawValue: string
  ) => {
    setFlatDrafts((prev) => {
      const cur = prev[flatKey]
      if (!cur) return prev
      const nextGuests: [GuestSlotDraft, GuestSlotDraft, GuestSlotDraft] = [
        { ...cur.guests[0] },
        { ...cur.guests[1] },
        { ...cur.guests[2] },
      ]
      if (field === "phone") {
        nextGuests[slotIndex] = {
          ...nextGuests[slotIndex],
          phone: formatSmartPhone(rawValue),
          waStatus: "idle",
        }
      } else {
        nextGuests[slotIndex] = {
          ...nextGuests[slotIndex],
          name: rawValue,
        }
      }
      let nextReqIsG1 = cur.requesterIsGuest1
      if (slotIndex === 0 && cur.requesterIsGuest1 && field === "phone") {
        if (requesterPhone && rawValue.replace(/\D/g, "").length >= 8 && !phonesMatchBrLocal(rawValue, requesterPhone)) {
          nextReqIsG1 = false
        }
      }
      return {
        ...prev,
        [flatKey]: {
          ...cur,
          requesterIsGuest1: nextReqIsG1,
          guests: nextGuests,
          dirty: true,
          justSaved: false,
          lastError: null,
        },
      }
    })
  }

  const handleToggleRequesterAsGuest1 = (flatKey: string, checked: boolean) => {
    setFlatDrafts((prev) => {
      const cur = prev[flatKey]
      if (!cur) return prev
      const nextGuests: [GuestSlotDraft, GuestSlotDraft, GuestSlotDraft] = [
        { ...cur.guests[0] },
        { ...cur.guests[1] },
        { ...cur.guests[2] },
      ]
      if (checked) {
        nextGuests[0] = {
          name: rawRequesterName || nextGuests[0].name,
          phone: requesterPhone ? formatSmartPhone(requesterPhone) : nextGuests[0].phone,
          waStatus: "idle",
        }
      } else {
        const matchesReq =
          (!nextGuests[0].name || nextGuests[0].name.trim().toLowerCase() === rawRequesterName.toLowerCase()) &&
          (!nextGuests[0].phone || phonesMatchBrLocal(nextGuests[0].phone, requesterPhone))
        if (matchesReq) {
          nextGuests[0] = { name: "", phone: "", waStatus: "idle" }
        }
      }
      return {
        ...prev,
        [flatKey]: {
          ...cur,
          requesterIsGuest1: checked,
          guests: nextGuests,
          dirty: true,
          justSaved: false,
          lastError: null,
        },
      }
    })
  }

  const checkWhatsAppForFlatSlot = async (
    flatKey: string,
    slotIndex: 0 | 1 | 2,
    rawPhone: string
  ): Promise<boolean> => {
    const queryPhone = formatPhoneForWhatsAppCheck(rawPhone)
    const setStatus = (status: GuestSlotDraft["waStatus"]) => {
      setFlatDrafts((prev) => {
        const cur = prev[flatKey]
        if (!cur) return prev
        const nextGuests: [GuestSlotDraft, GuestSlotDraft, GuestSlotDraft] = [
          { ...cur.guests[0] },
          { ...cur.guests[1] },
          { ...cur.guests[2] },
        ]
        nextGuests[slotIndex] = { ...nextGuests[slotIndex], waStatus: status }
        return { ...prev, [flatKey]: { ...cur, guests: nextGuests } }
      })
    }

    if (!queryPhone) {
      setStatus("idle")
      return false
    }
    setStatus("checking")
    try {
      const res = await fetch(`/api/whatsapp/phone-exists/${encodeURIComponent(queryPhone)}`)
      const json = await res.json().catch(() => ({}))
      if (json && json.checked && json.exists === false) {
        setStatus("invalid")
        return false
      }
      setStatus("valid")
      return true
    } catch {
      setStatus("valid")
      return true
    }
  }

  const saveSingleFlat = async (item: any, idx: number, skipRefresh = false): Promise<boolean> => {
    const flatKey = getFlatKey(item, idx)
    const draft = flatDrafts[flatKey]
    if (!draft) return false

    const setFlatError = (msg: string) => {
      setFlatDrafts((prev) =>
        prev[flatKey] ? { ...prev, [flatKey]: { ...prev[flatKey], saving: false, lastError: msg } } : prev
      )
    }

    // Validate Guest 1 (always required)
    const g1Name = draft.guests[0].name.trim()
    const g1PhoneRaw = draft.guests[0].phone.trim()
    if (!isCompleteGuestName(g1Name)) {
      const msg = "Informe o nome completo (nome e sobrenome) do Hóspede 1."
      setFlatError(msg)
      toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
      return false
    }
    const p1 = normalizePhoneForPost(g1PhoneRaw)
    if (p1.digits.length < (p1.isIntl ? 8 : 10)) {
      const msg = "Informe o telefone / WhatsApp com DDD do Hóspede 1."
      setFlatError(msg)
      toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
      return false
    }

    // Validate Guest 2 (partial save allowed when BOTH blank)
    let g2Blank = true
    let g2Name = ""
    let p2Payload = ""
    if (draft.guestCount >= 2) {
      g2Name = draft.guests[1].name.trim()
      const g2PhoneRaw = draft.guests[1].phone.trim()
      g2Blank = !g2Name && !g2PhoneRaw
      if (!g2Blank) {
        if (!isCompleteGuestName(g2Name)) {
          const msg = "Complete nome e sobrenome do Hóspede 2 (ou deixe nome e WhatsApp em branco para informar depois)."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
        const p2 = normalizePhoneForPost(g2PhoneRaw)
        if (p2.digits.length < (p2.isIntl ? 8 : 10)) {
          const msg = "Complete o WhatsApp com DDD do Hóspede 2 (ou deixe nome e WhatsApp em branco para informar depois)."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
        p2Payload = p2.payload
      }
    }

    // Validate Guest 3 (partial save allowed when BOTH blank)
    let g3Blank = true
    let g3Name = ""
    let p3Payload = ""
    if (draft.guestCount >= 3) {
      g3Name = draft.guests[2].name.trim()
      const g3PhoneRaw = draft.guests[2].phone.trim()
      g3Blank = !g3Name && !g3PhoneRaw
      if (!g3Blank) {
        if (!isCompleteGuestName(g3Name)) {
          const msg = "Complete nome e sobrenome do Hóspede 3 (ou deixe nome e WhatsApp em branco para informar depois)."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
        const p3 = normalizePhoneForPost(g3PhoneRaw)
        if (p3.digits.length < (p3.isIntl ? 8 : 10)) {
          const msg = "Complete o WhatsApp com DDD do Hóspede 3 (ou deixe nome e WhatsApp em branco para informar depois)."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
        p3Payload = p3.payload
      }
    }

    // Duplicate check across slots & overlapping flats
    const flatDupes = duplicateMap.get(flatKey)
    if (flatDupes) {
      for (let s = 0; s < draft.guestCount; s++) {
        if (s === 1 && g2Blank) continue
        if (s === 2 && g3Blank) continue
        const insp = flatDupes[s]
        if (insp?.hasConflict && insp.firstConflict) {
          setFlatError(insp.firstConflict.message)
          toast({
            title: `Flat ${item.flatNumber} — ${insp.firstConflict.title}`,
            description: insp.firstConflict.message,
            variant: "destructive",
          })
          return false
        }
      }
    }

    // Requester phone guard (when full access knows requester phone)
    if (reqPhoneCandidates.length > 0) {
      if (!draft.requesterIsGuest1 && reqPhoneCandidates.some((rp) => phonesMatchBrLocal(p1.payload, rp))) {
        const msg =
          "Você informou o WhatsApp do solicitante no Hóspede 1. Marque 'Eu mesmo(a) vou me hospedar neste flat' ou informe o WhatsApp real do hóspede."
        setFlatError(msg)
        toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
        return false
      }
      if (!g2Blank && p2Payload && reqPhoneCandidates.some((rp) => phonesMatchBrLocal(p2Payload, rp))) {
        const msg = "O WhatsApp do Hóspede 2 não pode ser o número do solicitante. Informe o WhatsApp individual do acompanhante."
        setFlatError(msg)
        toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
        return false
      }
      if (!g3Blank && p3Payload && reqPhoneCandidates.some((rp) => phonesMatchBrLocal(p3Payload, rp))) {
        const msg = "O WhatsApp do Hóspede 3 não pode ser o número do solicitante. Informe o WhatsApp individual do acompanhante."
        setFlatError(msg)
        toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
        return false
      }
    }

    // Mark saving
    setFlatDrafts((prev) =>
      prev[flatKey] ? { ...prev, [flatKey]: { ...prev[flatKey], saving: true, lastError: null } } : prev
    )

    try {
      // Verify active WhatsApp accounts
      const ok1 = draft.guests[0].waStatus === "valid" ? true : await checkWhatsAppForFlatSlot(flatKey, 0, p1.payload)
      if (!ok1) {
        const msg = "O número do Hóspede 1 não possui conta ativa no WhatsApp. Verifique e tente novamente."
        setFlatError(msg)
        toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
        return false
      }
      if (draft.guestCount >= 2 && !g2Blank && p2Payload) {
        const ok2 = draft.guests[1].waStatus === "valid" ? true : await checkWhatsAppForFlatSlot(flatKey, 1, p2Payload)
        if (!ok2) {
          const msg = "O número do Hóspede 2 não possui conta ativa no WhatsApp. Verifique e tente novamente."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
      }
      if (draft.guestCount >= 3 && !g3Blank && p3Payload) {
        const ok3 = draft.guests[2].waStatus === "valid" ? true : await checkWhatsAppForFlatSlot(flatKey, 2, p3Payload)
        if (!ok3) {
          const msg = "O número do Hóspede 3 não possui conta ativa no WhatsApp. Verifique e tente novamente."
          setFlatError(msg)
          toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
          return false
        }
      }

      const res = await fetch(`/api/pms/agency-guest-credential/${encodeURIComponent(item.code)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestCount: draft.guestCount,
          requesterIsGuest1: Boolean(draft.requesterIsGuest1),
          guestName: g1Name,
          guestPhone: p1.payload,
          guest2InformLater: draft.guestCount >= 2 ? g2Blank : false,
          guest2: draft.guestCount >= 2 && !g2Blank ? { name: g2Name, phone: p2Payload } : null,
          guest2Name: draft.guestCount >= 2 && !g2Blank ? g2Name : "",
          guest2Phone: draft.guestCount >= 2 && !g2Blank ? p2Payload : "",
          guest3InformLater: draft.guestCount >= 3 ? g3Blank : false,
          guest3: draft.guestCount >= 3 && !g3Blank ? { name: g3Name, phone: p3Payload } : null,
          guest3Name: draft.guestCount >= 3 && !g3Blank ? g3Name : "",
          guest3Phone: draft.guestCount >= 3 && !g3Blank ? p3Payload : "",
          sourceMode: "requester_portal",
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const errMsg = json.error || "Não foi possível salvar os hóspedes deste flat."
        setFlatError(errMsg)
        toast({ title: `Flat ${item.flatNumber}`, description: errMsg, variant: "destructive" })
        return false
      }

      if (draft.requesterIsGuest1) {
        clearRequesterDeviceToken(item.code)
      } else if (effectiveToken) {
        saveRequesterDeviceToken(item.code, effectiveToken)
      }

      setFlatDrafts((prev) =>
        prev[flatKey]
          ? {
              ...prev,
              [flatKey]: {
                ...prev[flatKey],
                dirty: false,
                saving: false,
                justSaved: true,
                lastError: null,
              },
            }
          : prev
      )
      if (!skipRefresh) {
        toast({
          title: `Flat ${item.flatNumber} salvo!`,
          description: "Os hóspedes cadastrados recebem automaticamente o link da reserva e instruções no WhatsApp.",
        })
        await fetchPortalData(code, true)
      }
      return true
    } catch {
      const msg = "Erro de conexão ao salvar. Verifique sua internet e tente novamente."
      setFlatError(msg)
      toast({ title: `Flat ${item.flatNumber}`, description: msg, variant: "destructive" })
      return false
    }
  }

  const handleSaveAllDirtyFlats = async () => {
    if (savingAllFlats || dirtyActiveFlats.length === 0) return
    setSavingAllFlats(true)
    let savedCount = 0
    try {
      for (const entry of dirtyActiveFlats) {
        const ok = await saveSingleFlat(entry.item, entry.idx, true)
        if (ok) savedCount++
      }
      if (savedCount > 0) {
        toast({
          title: savedCount === 1 ? "1 flat atualizado!" : `${savedCount} flats atualizados!`,
          description: "As instruções e links de check-in foram enviados automaticamente no WhatsApp dos hóspedes.",
        })
        await fetchPortalData(code, true)
      }
    } finally {
      setSavingAllFlats(false)
    }
  }

  // Financial & Secondary Actions (full access only)
  const handleCopyText = (text: string, title: string, description?: string) => {
    if (!text) return
    navigator.clipboard?.writeText(text)
    toast({ title, description })
  }

  const handleCopyPix = () => {
    if (!summary?.pixCopiaECola) return
    navigator.clipboard?.writeText(summary.pixCopiaECola)
    setCopiedPix(true)
    setTimeout(() => setCopiedPix(false), 3000)
    toast({ title: "Código PIX copiado!", description: "Cole no aplicativo do seu banco para finalizar." })
  }

  const handleChangePaymentMethod = async (method: "pix" | "card") => {
    setPaymentMethodTab(method)
    if (!locatorCode) return
    setChangingMethod(true)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/reservations/${encodeURIComponent(locatorCode)}/change-payment-method${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method,
          ...(isPackage ? { packageCode: locatorCode } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && (json.packageSummary || json.reservation)) {
        setData((prev: any) =>
          prev
            ? {
                ...prev,
                ...(json.packageSummary ? { packageSummary: json.packageSummary } : {}),
                ...(json.reservation ? { reservation: { ...(prev.reservation || {}), ...json.reservation } } : {}),
              }
            : prev
        )
      } else if (!res.ok) {
        toast({
          title: "Não foi possível alterar a forma de pagamento",
          description: json.error || "Tente novamente em instantes.",
          variant: "destructive",
        })
      }
    } catch {
      toast({ title: "Erro de conexão", variant: "destructive" })
    } finally {
      setChangingMethod(false)
    }
  }

  const handleCheckPaymentStatus = async () => {
    if (!locatorCode) return
    setCheckingPayment(true)
    setPaymentPendingFeedback(false)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/reservations/${encodeURIComponent(locatorCode)}/payment-status${qs}`)
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.paid) {
        setPaymentSuccessNotice(true)
        await fetchPortalData(locatorCode, true)
      } else {
        if (json.packageSummary) {
          setData((prev: any) => (prev ? { ...prev, packageSummary: json.packageSummary } : prev))
        }
        setPaymentPendingFeedback(true)
        setTimeout(() => setPaymentPendingFeedback(false), 7000)
      }
    } catch {
      setPaymentPendingFeedback(true)
    } finally {
      setCheckingPayment(false)
    }
  }

  const handleEmitConsolidatedNfse = async () => {
    const cleanDoc = nfseDoc.replace(/\D/g, "")
    if (cleanDoc.length !== 11 && cleanDoc.length !== 14) {
      setNfseMessage("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para emitir a NFS-e.")
      return
    }
    const emailValidation = validateEmailList(nfseEmail)
    if (!emailValidation.valid) {
      setNfseMessage(
        `E-mail inválido (${emailValidation.invalidTokens.join(", ")}). Separe múltiplos endereços com ";".`
      )
      return
    }
    const primaryEmail = getPrimaryEmail(nfseEmail)
    const deliveryEmails = parseEmailList(nfseEmail)
    setEmittingNfse(true)
    setNfseMessage(null)
    try {
      const res = await fetch("/api/nfse/emit-consolidated", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isPackage ? { packageId: locatorCode } : { reservationIds: activeItems.map((it) => it.id) }),
          tomadorCpfCnpj: cleanDoc,
          tomadorNome: nfseName.trim() || undefined,
          tomadorEmail: primaryEmail || undefined,
          nfDeliveryEmails: deliveryEmails.length > 0 ? deliveryEmails : undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setNfseMessage(json.error || "Não foi possível emitir a NFS-e consolidada.")
      } else {
        setNfseMessage(`✓ NFS-e Nº ${json.numeroNfse} emitida com sucesso!`)
        setNfseOpen(false)
        await fetchPortalData(locatorCode, true)
      }
    } catch {
      setNfseMessage("Erro de conexão ao emitir a NFS-e.")
    } finally {
      setEmittingNfse(false)
    }
  }

  // Modify dates handlers
  const handleRunPreview = async (
    checkin = modCheckinDate,
    checkout = modCheckoutDate,
    guests = modGuestCount,
    overrideCode?: string
  ) => {
    const targetCode = overrideCode || modTargetFlat?.code
    if (!targetCode || !checkin || !checkout) return
    if (checkout <= checkin) {
      setPreviewError("A data de check-out deve ser posterior à data de check-in.")
      setPreviewData(null)
      return
    }
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetCode)}/modify-preview${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newCheckinDate: checkin,
          newCheckoutDate: checkout,
          newGuestCount: guests,
          reason: modReason,
          ...(isPackage ? { packageCode: locatorCode } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 409) {
        setPreviewData({ available: false, conflictMessage: json.conflictMessage || json.message })
        setPreviewError(json.conflictMessage || json.message)
      } else if (!res.ok) {
        setPreviewError(json.message || json.error || "Erro ao consultar disponibilidade.")
        setPreviewData(null)
      } else {
        setPreviewData(json)
        setPreviewError(null)
      }
    } catch (err: any) {
      setPreviewError(err?.message || "Erro de conexão.")
      setPreviewData(null)
    } finally {
      setPreviewLoading(false)
    }
  }

  const openModifyModalForFlat = (item: any) => {
    setModTargetFlat(item)
    setModStep("preview")
    setModCheckinDate(String(item.checkinDate || ""))
    setModCheckoutDate(String(item.checkoutDate || ""))
    setModGuestCount(Math.max(1, Number(item.guestCount) || 1))
    setModReason("")
    setPreviewData(null)
    setPreviewError(null)
    setCheckoutData(null)
    setCheckoutError(null)
    setModPollingActive(false)
    setConfirmCancelHoldInline(false)
    setModifySuccessInfo(null)
    setModifyModalOpen(true)
    if (item.checkinDate && item.checkoutDate) {
      handleRunPreview(item.checkinDate, item.checkoutDate, Math.max(1, Number(item.guestCount) || 1), item.code)
    }
  }

  const handleProceedToCheckout = async () => {
    if (!modTargetFlat?.code || !previewData?.available) return
    setCheckoutLoading(true)
    setCheckoutError(null)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(modTargetFlat.code)}/modify-checkout${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newCheckinDate: modCheckinDate,
          newCheckoutDate: modCheckoutDate,
          newGuestCount: modGuestCount,
          paymentMethod: modPaymentMethod === "card" ? "credit_card" : "pix",
          reason: modReason,
          ...(isPackage ? { packageCode: locatorCode } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setCheckoutError(json.message || json.error || "Erro ao gerar cobrança de alteração.")
      } else {
        setCheckoutData(json)
        setModStep("checkout")
        setModPollingActive(true)
      }
    } catch (err: any) {
      setCheckoutError(err?.message || "Erro de conexão.")
    } finally {
      setCheckoutLoading(false)
    }
  }

  const handleCancelHold = async () => {
    if (!modTargetFlat?.code || !checkoutData?.pendingId) return
    setCancellingHold(true)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(modTargetFlat.code)}/modify-cancel-pending${qs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pendingId: checkoutData.pendingId,
            ...(isPackage ? { packageCode: locatorCode } : {}),
          }),
        }
      )
      if (res.ok) {
        setModPollingActive(false)
        setCheckoutData(null)
        setConfirmCancelHoldInline(false)
        setModifyModalOpen(false)
        await fetchPortalData(locatorCode, true)
      }
    } catch {
    } finally {
      setCancellingHold(false)
    }
  }

  const handleConfirmZeroCostModify = async () => {
    if (!modTargetFlat?.code) return
    setCheckoutLoading(true)
    setPreviewError(null)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(modTargetFlat.code)}/modify${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          newCheckinDate: modCheckinDate,
          newCheckoutDate: modCheckoutDate,
          newGuestCount: modGuestCount,
          reason: modReason,
          ...(isPackage ? { packageCode: locatorCode } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok) {
        setModifySuccessInfo({
          message: json.message || "Datas da acomodação alteradas com sucesso!",
          newCheckinDate: json.newCheckinDate || modCheckinDate,
          newCheckoutDate: json.newCheckoutDate || modCheckoutDate,
          newFlatNumber: json.reservation?.flatNumber || modTargetFlat.flatNumber,
        })
        setModStep("success")
        await fetchPortalData(locatorCode, true)
      } else {
        setPreviewError(json.error || json.message || "Não foi possível confirmar a alteração.")
      }
    } catch (err: any) {
      setPreviewError(err?.message || "Erro de conexão.")
    } finally {
      setCheckoutLoading(false)
    }
  }

  // Cancellation modal handlers (NO window.confirm)
  const openCancelDialog = async (mode: "single" | "whole", item?: any) => {
    setCancelDialogTarget({ mode, item })
    setCancelReason("")
    setCancelWholeConfirmChecked(false)
    setCancelQuote(null)
    const quoteCode = item?.code || activeItems[0]?.code || locatorCode
    if (!quoteCode) return
    setLoadingCancelQuote(true)
    try {
      const qs = buildAuthQueryString()
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(quoteCode)}/cancellation-quote${qs}`)
      if (res.ok) {
        const json = await res.json().catch(() => null)
        setCancelQuote(json)
      }
    } catch {
    } finally {
      setLoadingCancelQuote(false)
    }
  }

  const handleConfirmCancelDialog = async () => {
    if (!cancelDialogTarget) return
    const isWhole = cancelDialogTarget.mode === "whole"
    if (isWhole && isPackage && activeItems.length > 1 && !cancelWholeConfirmChecked) {
      toast({
        title: "Confirmação obrigatória",
        description: "Marque a caixa de ciência para confirmar o cancelamento do pacote inteiro.",
        variant: "destructive",
      })
      return
    }
    setCancellingReservation(true)
    try {
      const qs = buildAuthQueryString()
      const targetLocator = locatorCode || cancelDialogTarget.item?.code
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetLocator)}/cancel${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cancelWholePackage: isWhole,
          ...(isPackage ? { packageCode: locatorCode } : {}),
          ...(!isWhole && cancelDialogTarget.item?.id ? { reservationId: cancelDialogTarget.item.id } : {}),
          reason:
            cancelReason.trim() ||
            (isWhole
              ? "Cancelamento integral solicitado pelo responsável no Portal do Solicitante"
              : `Cancelamento do Flat ${cancelDialogTarget.item?.flatNumber || ""} solicitado pelo responsável`),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: "Não foi possível cancelar",
          description: json.error || "Tente novamente ou fale com a administração.",
          variant: "destructive",
        })
      } else {
        toast({
          title: isWhole ? "Pacote cancelado" : `Flat ${cancelDialogTarget.item?.flatNumber} cancelado`,
          description: json.message || "Cancelamento registrado com sucesso.",
        })
        setCancelDialogTarget(null)
        await fetchPortalData(locatorCode, true)
      }
    } catch {
      toast({ title: "Erro de conexão", variant: "destructive" })
    } finally {
      setCancellingReservation(false)
    }
  }

  // Receipt Copy & Print
  const handleCopyUnifiedReceipt = () => {
    const lines = [
      `📄 RECIBO UNIFICADO • PORTAL DO SOLICITANTE • CORPFLATS`,
      `Localizador: ${locatorCode}`,
      `Solicitante / Responsável: ${requesterName}`,
      requester?.document ? `CPF / CNPJ: ${requester.document}` : "",
      requester?.companyName ? `Empresa: ${requester.companyName}` : "",
      `Unidades Ativas: ${activeItems.map((it) => `Flat ${it.flatNumber} (${it.code})`).join(", ")}`,
      "",
      `📋 DETALHAMENTO POR ACOMODAÇÃO:`,
      ...activeItems.map((it) => {
        const n =
          it.nights ||
          (it.checkinDate && it.checkoutDate
            ? Math.max(1, differenceInDays(parseISO(it.checkoutDate), parseISO(it.checkinDate)))
            : 1)
        const gQty = Math.max(1, Number(it.guestCount) || 1)
        const bedLbl = it.bedConfigLabel || ((it.twinBeds || it.twoSingleBeds || String(it.bedType || "").toLowerCase().includes("solteiro") || String(it.bedType || "").toLowerCase().includes("twin")) ? "2 Camas de Solteiro" : "Cama de Casal") + (Boolean(it.extraMattress || gQty >= 3) ? " + Colchão Extra" : "")
        return `• Flat ${it.flatNumber} (${it.code}): ${formatDateBr(it.checkinDate)} a ${formatDateBr(it.checkoutDate)} (${n} diária${n > 1 ? "s" : ""} • ${gQty} ${gQty === 1 ? "pessoa" : "pessoas"} • ${bedLbl}) • Hóspede: ${cleanPlaceholderName(it.guestName) || "A informar"} • R$ ${formatMoney(it.totalAmount)}`
      }),
      "",
      `💰 TOTAL DO PACOTE: R$ ${formatMoney(totalAmount)}`,
      `✅ TOTAL PAGO / LIQUIDADO: R$ ${formatMoney(paidAmount)}`,
      pendingAmount > 0.01 ? `⏳ SALDO PENDENTE: R$ ${formatMoney(pendingAmount)}` : `✓ QUITADO INTEGRALMENTE`,
      `CorpFlats Hospedagem Ltda • CNPJ 47.964.813/0001-65 • Campos dos Goytacazes - RJ`,
    ]
    handleCopyText(
      lines.filter(Boolean).join("\n"),
      "Recibo copiado!",
      "O demonstrativo unificado foi copiado para a área de transferência."
    )
    setCopiedReceipt(true)
    setTimeout(() => setCopiedReceipt(false), 2500)
  }

  const handlePrintUnifiedReceipt = () => {
    const emissionDate = format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Recibo Unificado - CorpFlats - ${locatorCode}</title>
  <style>
    @page { size: A4 portrait; margin: 16mm; }
    body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #1E293B; background: #F8FAFC; padding: 24px; font-size: 13px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .container { max-width: 740px; margin: 0 auto; background: #fff; border: 1px solid #E2E8F0; border-radius: 12px; padding: 28px 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #091E26; padding-bottom: 14px; margin-bottom: 18px; }
    .brand { font-family: 'Plus Jakarta Sans', sans-serif; font-size: 22px; font-weight: 800; color: #0F3D4C; letter-spacing: 0.04em; }
    .brand span { color: #C5A059; }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; background: #ecfdf5; color: #047857; border: 1px solid #10b981; font-weight: 800; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; }
    th, td { border-bottom: 1px solid #E2E8F0; padding: 8px 10px; text-align: left; }
    th { background: #F8FAFC; font-size: 11px; text-transform: uppercase; color: #475569; }
    .right { text-align: right; font-family: monospace; }
    .total-box { background: #F8FAFC; border: 1px solid #C5A059; border-radius: 10px; padding: 14px; display: flex; justify-content: space-between; align-items: center; margin-top: 14px; }
    @media print { .no-print { display: none !important; } body { background: #fff; padding: 0; } .container { border: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="max-width:740px;margin:0 auto 12px;text-align:right;">
    <button onclick="window.print()" style="padding:8px 16px;background:#0F3D4C;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">Imprimir / PDF</button>
  </div>
  <div class="container">
    <div class="header">
      <div>
        <div class="brand">CORP FL<span>Λ</span>TS</div>
        <div style="font-size:11px;color:#64748B;">CORP FLATS HOSPEDAGEM LTDA • CNPJ 47.964.813/0001-65<br/>Edifício Soho Residence Service • Campos dos Goytacazes - RJ</div>
      </div>
      <div style="text-align:right;">
        <div class="badge">${isPaid ? "✓ PAGO & QUITADO" : "COMPROVANTE"}</div>
        <div style="font-family:monospace;font-weight:900;font-size:14px;margin-top:6px;color:#091E26;">${locatorCode}</div>
        <div style="font-size:11px;color:#64748B;">Emissão: ${emissionDate}</div>
      </div>
    </div>
    <p><strong>Solicitante:</strong> ${requesterName}${requester?.companyName ? ` • ${requester.companyName}` : ""}${requester?.document ? ` • Doc: ${requester.document}` : ""}</p>
    <table>
      <thead>
        <tr>
          <th>Flat</th>
          <th>Período</th>
          <th>Hóspede Titular</th>
          <th class="right">Valor</th>
        </tr>
      </thead>
      <tbody>
        ${activeItems
          .map(
            (it) => `<tr>
          <td><strong>Flat ${it.flatNumber}</strong><br/><span style="font-size:11px;color:#64748B;">${it.code}</span></td>
          <td>${formatDateBr(it.checkinDate)} a ${formatDateBr(it.checkoutDate)}</td>
          <td>${cleanPlaceholderName(it.guestName) || "A informar"}</td>
          <td class="right">R$ ${formatMoney(it.totalAmount)}</td>
        </tr>`
          )
          .join("")}
      </tbody>
    </table>
    <div class="total-box">
      <div>
        <div style="font-size:11px;font-weight:800;color:#0F3D4C;text-transform:uppercase;">Total Liquidado</div>
        <div style="font-size:12px;color:#475569;">Total contratado: R$ ${formatMoney(totalAmount)}</div>
      </div>
      <div style="font-size:22px;font-weight:900;color:#091E26;font-family:monospace;">R$ ${formatMoney(paidAmount)}</div>
    </div>
  </div>
</body>
</html>`
    const w = window.open("", "_blank", "width=850,height=900")
    if (w) {
      w.document.open()
      w.document.write(html)
      w.document.close()
    }
  }

  // Render Direct Payment Panel (reused in top banner for pre-reservation and in collapsed accordion if partial balance)
  const renderDirectPaymentPanel = () => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={changingMethod}
          onClick={() => handleChangePaymentMethod("pix")}
          className={`p-3.5 rounded-2xl border text-left transition-all flex items-center gap-3 cursor-pointer ${
            paymentMethodTab === "pix"
              ? "border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/20"
              : "border-[#E7E0D5] bg-[#FAF7F2]/60 hover:bg-[#FAF7F2]"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
              paymentMethodTab === "pix" ? "bg-emerald-600 text-white" : "bg-white border border-[#E7E0D5] text-[#0F3D4C]"
            }`}
          >
            <QrCode className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-xs sm:text-sm block text-[#091E26]">
              {hasPixDiscount
                ? isStandardMarkup
                  ? "PIX Instantâneo (-5%)"
                  : "PIX com Desconto"
                : "PIX Instantâneo"}
            </span>
            <span className="text-[11px] text-[#5B6673] font-mono">
              R$ {formatMoney(pendingAmount)} • Baixa Automática
            </span>
          </div>
        </button>

        <button
          type="button"
          disabled={changingMethod}
          onClick={() => handleChangePaymentMethod("card")}
          className={`p-3.5 rounded-2xl border text-left transition-all flex items-center gap-3 cursor-pointer ${
            paymentMethodTab === "card"
              ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.05] ring-2 ring-[#C5A059]/30"
              : "border-[#E7E0D5] bg-[#FAF7F2]/60 hover:bg-[#FAF7F2]"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold shrink-0 ${
              paymentMethodTab === "card" ? "bg-[#0F3D4C] text-[#E5C98B]" : "bg-white border border-[#E7E0D5] text-[#0F3D4C]"
            }`}
          >
            <CreditCard className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-xs sm:text-sm block text-[#091E26]">
              Cartão de Crédito (Mercado Pago)
            </span>
            <span className="text-[11px] text-[#5B6673] font-mono">
              R$ {formatMoney(cardPendingAmount)} • Parcelamento
            </span>
          </div>
        </button>
      </div>

      {paymentMethodTab === "pix" && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-center space-y-4">
          {summary?.pixCopiaECola ? (
            <>
              <div className="inline-block p-3 bg-white rounded-2xl border border-[#E7E0D5] shadow-2xs">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(
                    summary.pixCopiaECola
                  )}`}
                  alt="QR Code PIX Banco Inter"
                  className="w-44 h-44 mx-auto"
                />
              </div>
              <div className="max-w-xl mx-auto space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 p-2 bg-white rounded-xl border border-[#E7E0D5] text-left">
                  <span className="font-mono text-[11px] text-[#5B6673] truncate flex-1 min-w-[160px] px-1 select-all">
                    {summary.pixCopiaECola}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleCopyPix}
                    className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold gap-1.5 ${
                      copiedPix ? "bg-emerald-600 text-white" : "bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                    }`}
                  >
                    {copiedPix ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedPix ? "Copiado!" : "Copiar Código PIX"}</span>
                  </Button>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <a
                    href={`/copiar-pix/${encodeURIComponent(locatorCode)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E7E0D5] bg-white hover:bg-[#F4EFE7] text-[#0F3D4C] font-bold text-xs transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#C5A059]" />
                    <span>Abrir Página PIX</span>
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCheckPaymentStatus}
                    disabled={checkingPayment}
                    className="min-h-[40px] px-4 rounded-xl text-xs font-bold border-[#E7E0D5] bg-white hover:bg-[#F4EFE7] text-[#091E26] gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingPayment ? "animate-spin text-[#0F3D4C]" : ""}`} />
                    <span>{checkingPayment ? "Consultando..." : "Já fiz o PIX • Verificar"}</span>
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="p-4 text-xs text-[#5B6673]">
              Gerando cobrança PIX unificada...{" "}
              <Button
                type="button"
                variant="link"
                onClick={() => handleChangePaymentMethod("pix")}
                className="text-xs font-bold text-[#0F3D4C] p-0 h-auto"
              >
                Gerar agora
              </Button>
            </div>
          )}
        </div>
      )}

      {paymentMethodTab === "card" && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-center space-y-3">
          <div className="text-xs text-[#5B6673]">
            Valor no Cartão de Crédito:{" "}
            <strong className="text-[#091E26] font-mono text-sm">R$ {formatMoney(cardPendingAmount)}</strong>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {summary?.mpInitPoint ? (
              <a
                href={summary.mpInitPoint}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 min-h-[42px] py-2.5 px-5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs shadow-sm transition-colors"
              >
                <CreditCard className="w-4 h-4 text-[#E5C98B]" />
                <span>Pagar no Cartão (Mercado Pago)</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : (
              <Button
                type="button"
                onClick={() => handleChangePaymentMethod("card")}
                disabled={changingMethod}
                className="min-h-[42px] rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs gap-2"
              >
                <CreditCard className="w-4 h-4 text-[#E5C98B]" />
                <span>{changingMethod ? "Gerando link..." : "Gerar Link Mercado Pago"}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={handleCheckPaymentStatus}
              disabled={checkingPayment}
              className="min-h-[42px] rounded-xl text-xs font-bold border-[#E7E0D5] bg-white hover:bg-[#F4EFE7] text-[#091E26] gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingPayment ? "animate-spin" : ""}`} />
              <span>Verificar Pagamento</span>
            </Button>
          </div>
        </div>
      )}

      {paymentPendingFeedback && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Pagamento ainda não compensado pelo banco. Se acabou de pagar, aguarde alguns segundos e clique em verificar novamente.
          </span>
        </div>
      )}
    </div>
  )

  if (loading) {
    return <CorpFlatsSplashScreen label="Carregando Portal do Solicitante..." />
  }

  // ── Manual Locator Search / Error Screen (Light Executive CorpFlats) ──
  if (!data || error) {
    const activeLocatorLabel = String(code || searchQuery || "").trim().toUpperCase()
    const isRestrictedWithCode = Boolean(accessRestricted && activeLocatorLabel)
    const supportWaHref = `https://wa.me/${finalWaNumber}?text=${encodeURIComponent(
      activeLocatorLabel
        ? `Olá! Preciso de ajuda com o Portal do Solicitante para o localizador ${activeLocatorLabel}.`
        : "Olá! Preciso de ajuda para acessar o Portal do Solicitante da CorpFlats."
    )}`

    const handleSubmitLocatorForm = (e: React.FormEvent) => {
      e.preventDefault()
      const { locator, token, codes } = parseLocatorAndToken(searchQuery, "")
      if (!locator && codes.length === 0) return
      setCode(locator)
      setBatchCodes(codes)
      setSearchQuery(locator || codes.join(","))
      setUrlToken(token)
      const sp = new URLSearchParams()
      if (token) sp.set("t", token)
      if (codes.length > 0) sp.set("codes", codes.join(","))
      const qs = sp.toString() ? `?${sp.toString()}` : ""
      const targetUrl = locator ? `/solicitante/${encodeURIComponent(locator)}${qs}` : `/solicitante${qs}`
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", targetUrl)
      }
      setLocation(targetUrl)
      fetchPortalData(locator, false, token, codes)
    }

    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white pb-16">
        <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs">
          <nav aria-label="Navegação principal" className="max-w-4xl mx-auto flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setLocation("/reservar")}
              className="flex items-center gap-2.5 cursor-pointer rounded-xl hover:opacity-90 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
              aria-label="Ir para o site oficial da CorpFlats"
              translate="no"
            >
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
              <CorpFlatsWordmark className="text-base sm:text-lg text-[#0F3D4C]" />
            </button>
            <a
              href={supportWaHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white transition-colors text-xs font-bold shadow-2xs"
            >
              <WhatsAppIcon className="w-3.5 h-3.5" />
              <span>WhatsApp</span>
            </a>
          </nav>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <Card className="w-full max-w-md bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 shadow-xl shadow-[#091E26]/8 space-y-5">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center mx-auto shadow-md">
                {accessRestricted ? (
                  <ShieldAlert className="w-7 h-7 text-[#C5A059]" aria-hidden="true" />
                ) : (
                  <KeyRound className="w-7 h-7 text-[#E5C98B]" aria-hidden="true" />
                )}
              </div>
              <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
                Portal do Solicitante • Edifício Soho
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#091E26]">
                {accessRestricted ? "Acesso Exclusivo do Solicitante" : "Identificar Hóspedes da Reserva"}
              </h1>
              <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                {accessRestricted
                  ? "Solicite abaixo o reenvio do link exclusivo do solicitante ou informe o código localizador."
                  : "Informe o código localizador da reserva ou pacote (ex.: PKG-..., RES-... ou código B2B) para informar os hóspedes de cada flat."}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5 leading-relaxed"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {isRestrictedWithCode && (
              <div className="space-y-3">
                <Button
                  type="button"
                  onClick={handleRequestAccessLink}
                  disabled={sendingAccessLink || accessLinkCooldown > 0}
                  className="w-full min-h-[48px] rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-bold text-sm gap-2 shadow-sm cursor-pointer"
                >
                  {sendingAccessLink ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Enviando link autenticado...</span>
                    </>
                  ) : accessLinkCooldown > 0 ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-300" aria-hidden="true" />
                      <span>Link enviado • Aguarde {accessLinkCooldown}s</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
                      <span>Receber link no WhatsApp / E-mail</span>
                    </>
                  )}
                </Button>

                {accessLinkFeedback && (
                  <div
                    role={accessLinkFeedback.type === "error" ? "alert" : "status"}
                    className={
                      accessLinkFeedback.type === "success"
                        ? "p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2"
                        : "p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2"
                    }
                  >
                    {accessLinkFeedback.type === "success" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <span>{accessLinkFeedback.message}</span>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSubmitLocatorForm} className="space-y-4">
              <div className="space-y-1.5 text-left">
                <Label htmlFor="requester-locator-input" className="text-xs font-bold text-[#091E26]">
                  Localizador da Reserva, Pacote ou Link:
                </Label>
                <div className="relative">
                  <Input
                    id="requester-locator-input"
                    name="locator"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Ex: PKG-965508 ou RES-211-0045"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="go"
                    required
                    className="pl-10 min-h-[48px] text-sm rounded-xl bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] font-mono font-bold focus-visible:ring-[#0F3D4C]"
                    autoFocus
                  />
                  <Search className="w-4 h-4 text-[#8C6D32] absolute left-3.5 top-3.5" aria-hidden="true" />
                </div>
              </div>

              <Button
                type="submit"
                disabled={!searchQuery.trim()}
                className="w-full min-h-[48px] bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-sm rounded-xl shadow-md gap-2 cursor-pointer"
              >
                <Search className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
                <span>Abrir Portal do Solicitante</span>
              </Button>
            </form>

            {code && !code.toUpperCase().startsWith("PKG-") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setLocation(`/minha-reserva/${encodeURIComponent(code)}`)}
                className="w-full min-h-[44px] rounded-xl text-xs font-bold border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] cursor-pointer"
              >
                Sou o próprio hóspede • Ir para Minha Reserva ({code})
              </Button>
            )}
          </Card>
        </main>
      </div>
    )
  }

  // Status badge for collapsed secondary Accordion trigger (full access only)
  const secondaryFinancialStatusBadge = isAllCancelled
    ? { label: "Cancelado", cls: "bg-rose-50 text-rose-700 border-rose-200" }
    : isAllExpired
      ? { label: "Expirado", cls: "bg-amber-50 text-amber-800 border-amber-200" }
      : isPaid
        ? { label: isOtaPackage ? `✓ Pago (${otaChannelLabel})` : "✓ Quitado", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" }
        : isOtaPayAtProperty
          ? { label: "Acerto no Check-in", cls: "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45" }
          : isFaturadoBoleto
            ? { label: "Faturado", cls: "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45" }
            : { label: "Pagamento Pendente", cls: "bg-amber-50 text-amber-800 border-amber-200" }

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans pb-24 selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
      {/* ── Clean Sticky Light Navbar (CorpFlats Light Executive) ── */}
      <nav className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span translate="no" className="shrink-0">
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span translate="no" className="shrink-0">
                  <CorpFlatsWordmark className="text-sm sm:text-base md:text-lg text-[#0F3D4C] leading-none" />
                </span>
              </div>
              {locatorCode && (
                <span className="text-[10.5px] sm:text-[11px] text-[#5B6673] font-mono font-medium block mt-0.5 truncate">
                  <span className="hidden sm:inline">Localizador: </span>
                  <strong className="text-[#091E26] font-bold">{locatorCode}</strong>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasSavedGuestAccount && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLocation("/minha-conta")}
                className="hidden sm:inline-flex min-h-9 px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs items-center gap-1.5"
              >
                <User className="w-3.5 h-3.5 text-[#C5A059]" aria-hidden="true" />
                <span>Minha Conta</span>
              </Button>
            )}
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 min-h-9 py-2 px-3 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-2xs shrink-0 transition-colors"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>
      </nav>

      <main className="max-w-4xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* ── 1. Compact Dark Executive Hero Banner ── */}
        <section className="rounded-[24px] bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/45 text-white p-5 sm:p-7 shadow-lg space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#E5C98B] bg-[#C5A059]/15 border border-[#C5A059]/35 px-3 py-1 rounded-full">
                <ShieldCheck className="w-3.5 h-3.5 text-[#C5A059]" aria-hidden="true" />
                Portal do Solicitante
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                Olá, {requesterName}!
              </h1>
              <p className="text-xs sm:text-sm text-slate-200/90 leading-relaxed max-w-xl">
                {companyOrAgencyName && companyOrAgencyName.toLowerCase() !== requesterName.toLowerCase() ? (
                  <>
                    <strong className="text-white">{companyOrAgencyName}</strong> •{" "}
                  </>
                ) : null}
                Informe o nome e o WhatsApp de cada hóspede nos flats abaixo. Você pode salvar parcialmente e editar sempre que precisar.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {locatorCode && (
                <div className="px-3.5 py-2 rounded-2xl bg-white/10 border border-white/15 text-xs">
                  <span className="text-[10px] uppercase tracking-wider text-[#E5C98B] block font-bold">
                    Localizador
                  </span>
                  <span className="font-mono font-extrabold text-sm text-white">{locatorCode}</span>
                </div>
              )}
              <div className="px-3.5 py-2 rounded-2xl bg-white/10 border border-white/15 text-xs">
                <span className="text-[10px] uppercase tracking-wider text-[#E5C98B] block font-bold">
                  Acomodações
                </span>
                <span className="font-extrabold text-sm text-white">
                  {activeItems.length > 0 ? activeItems.length : items.length}{" "}
                  {(activeItems.length > 0 ? activeItems.length : items.length) === 1 ? "Flat" : "Flats"}
                </span>
              </div>
            </div>
          </div>

          {isAllExpired && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <strong className="font-extrabold block text-sm">⏳ Pré-Reserva Expirada</strong>
                <span>O prazo de pagamento encerrou. Fale com nossa equipe no WhatsApp para verificar disponibilidade e reativar.</span>
              </div>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shrink-0"
              >
                <WhatsAppIcon className="w-4 h-4" />
                <span>Reativar no WhatsApp</span>
              </a>
            </div>
          )}

          {isAllCancelled && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs">
              <strong className="font-extrabold block text-sm">✕ Reservas Canceladas</strong>
              <span>Todas as acomodações deste localizador foram canceladas.</span>
            </div>
          )}

          {/* Atalho "Acessar minha hospedagem" — apenas quando accessScope === "full" e o solicitante está hospedado */}
          {isFullAccess && (myGuestFlats.length > 0 || separateOwnStays.length > 0) && (
            <div className="pt-3 border-t border-white/15 space-y-2.5">
              {myGuestFlats.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-xs text-[#E5C98B] font-medium">
                    Você também está hospedado(a) nesta reserva:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {myGuestFlats.map((it) => {
                      const btnLabel = `Acessar minha hospedagem (Flat ${it.flatNumber})`
                      return (
                        <Button
                          key={it.code}
                          type="button"
                          onClick={() => openGuestStayWithReturn(`/minha-reserva/${encodeURIComponent(it.code)}`)}
                          className="bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs rounded-xl min-h-[40px] px-4 py-2 gap-1.5 shadow-md"
                        >
                          <User className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{btnLabel}</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}

              {separateOwnStays.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span className="text-xs text-[#E5C98B] font-medium">
                    Você também possui {separateOwnStays.length === 1 ? "outra hospedagem pessoal" : "outras hospedagens pessoais"}:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {separateOwnStays.map((stay) => {
                      const periodTag =
                        stay.isToday || stay.isInHouse ? "Hoje" : stay.checkinDate ? formatDateBr(stay.checkinDate) : ""
                      const btnLabel = `Acessar minha hospedagem (Flat ${stay.flatNumber}${periodTag ? ` • ${periodTag}` : ""})`
                      return (
                        <Button
                          key={stay.code || stay.id}
                          type="button"
                          onClick={() =>
                            openGuestStayWithReturn(
                              stay.guestPortalUrl || `/minha-reserva/${encodeURIComponent(stay.code)}`
                            )
                          }
                          className="bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs rounded-xl min-h-[40px] px-4 py-2 gap-1.5 shadow-md"
                        >
                          <User className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{btnLabel}</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── 2. Pending Direct Payment Banner (ONLY if accessScope === "full" AND hasUnpaidPreReservation) ── */}
        {isFullAccess && hasUnpaidPreReservation && (
          <Card className="rounded-[24px] bg-white border border-[#C5A059]/60 p-5 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#EFEAE2]">
              <div className="flex items-start gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                    Pagamento Pendente para Confirmar {isPackage ? "o Pacote" : "a Reserva"}
                  </h2>
                  <p className="text-xs text-[#5B6673]">
                    {holdExpiresAt
                      ? `Pré-reserva garantida até ${formatDateTimeBr(holdExpiresAt)}. Conclua abaixo para confirmar.`
                      : "Conclua o pagamento abaixo para confirmar as acomodações e liberar os check-ins."}
                  </p>
                </div>
              </div>
              {holdExpiresAt && (
                <HoldCountdownBadge expiresAt={holdExpiresAt} onExpire={() => fetchPortalData(locatorCode, true)} />
              )}
            </div>

            {paymentSuccessNotice && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <div>
                  <strong className="block text-sm">Pagamento Confirmado!</strong>
                  <span>Todas as acomodações ativas foram confirmadas.</span>
                </div>
              </div>
            )}

            {renderDirectPaymentPanel()}
          </Card>
        )}

        {/* ── 3. Main Focus at the Top: Ultra-Clean Flats List + Direct Inline Guest Forms ── */}
        <section id="hospedes" className="space-y-4 scroll-mt-20">
          <div className="flex items-center justify-between gap-2 px-1">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] flex items-center gap-2">
                <Layers className="w-4.5 h-4.5 text-[#0F3D4C]" aria-hidden="true" />
                <span>Hóspedes por Flat ({items.length})</span>
              </h2>
              <p className="text-xs text-[#5B6673]">
                Preencha nome completo e WhatsApp de quem vai se hospedar em cada apartamento.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            {items.map((it, idx) => {
              const flatKey = getFlatKey(it, idx)
              const draft = flatDrafts[flatKey] || buildDraftFromItem(it, idx)
              const inactive = isFlatInactive(it)
              const completionBadge = getFlatCompletionBadge(it)
              const serverGuests = getNormalizedFlatGuests(it)
              const flatDupes = duplicateMap.get(flatKey)

              // Check if requester is already checked in another OVERLAPPING active flat
              const requesterCheckedElsewhereOverlapping = items.some((other, otherIdx) => {
                if (!other || otherIdx === idx || isFlatInactive(other)) return false
                const otherKey = getFlatKey(other, otherIdx)
                const otherDraft = flatDrafts[otherKey]
                const otherChecked = otherDraft ? otherDraft.requesterIsGuest1 : Boolean(other.requesterIsGuest1)
                if (!otherChecked) return false
                return doStayDatesOverlap(it.checkinDate, it.checkoutDate, other.checkinDate, other.checkoutDate)
              })

              const showRequesterSelfCheckbox = Boolean(
                !inactive &&
                  requesterHasOwnIdentity &&
                  (draft.requesterIsGuest1 || !requesterCheckedElsewhereOverlapping)
              )

              const serverAlreadyHasGuest1 = Boolean(
                serverGuests[0] &&
                  isCompleteGuestName(serverGuests[0].name) &&
                  isCompleteGuestPhone(serverGuests[0].phone) &&
                  !it.guestPhoneInvalid
              )

              const g1Draft = draft.guests[0]
              const g1NameTyped = g1Draft.name.trim()
              const g1PhoneMatchesRequester =
                reqPhoneCandidates.length > 0 &&
                !draft.requesterIsGuest1 &&
                g1Draft.phone.replace(/\D/g, "").length >= 8 &&
                reqPhoneCandidates.some((rp) => phonesMatchBrLocal(g1Draft.phone, rp))

              return (
                <Card
                  key={flatKey}
                  className={`rounded-[24px] border p-5 sm:p-6 shadow-sm space-y-4 transition-colors ${
                    inactive
                      ? "bg-[#F4EFE7]/60 border-[#E7E0D5] opacity-80"
                      : "bg-white border-[#E7E0D5]"
                  }`}
                >
                  {/* ── Flat Header (STRICTLY SIMPLE: Flat + Code + Dates + Occupancy + Status) ── */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3.5 border-b border-[#EFEAE2]">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight">
                          Flat {it.flatNumber}
                        </h3>
                        {it.code && (
                          <span className="font-mono text-[11px] font-semibold text-[#5B6673] bg-[#FAF7F2] border border-[#E7E0D5] px-2 py-0.5 rounded-lg">
                            {it.code}
                          </span>
                        )}
                        {it.b2bReservationNumber && (
                          <span className="font-mono text-[11px] font-semibold text-[#0F3D4C] bg-[#F4EFE7] border border-[#C5A059]/35 px-2 py-0.5 rounded-lg">
                            #{it.b2bReservationNumber}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Calendar className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                          <strong className="text-[#091E26]">{formatDateBr(it.checkinDate)}</strong>
                          <span className="text-[#8C6D32]">→</span>
                          <strong className="text-[#091E26]">{formatDateBr(it.checkoutDate)}</strong>
                        </span>
                        <span className="text-[#CBD5E1]">•</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0F3D4C]">
                          <Users className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                          <span>
                            {draft.guestCount} {draft.guestCount === 1 ? "pessoa" : "pessoas"}
                          </span>
                        </span>
                        <span className="text-[#CBD5E1]">•</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0F3D4C]">
                          <BedDouble className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                          <span>
                            {it.bedConfigLabel || (
                              ((it.twinBeds || it.twoSingleBeds || String(it.bedType || "").toLowerCase().includes("solteiro") || String(it.bedType || "").toLowerCase().includes("twin"))
                                ? "2 Camas de Solteiro"
                                : "Cama de Casal") +
                              (Boolean(it.extraMattress || draft.guestCount >= 3) ? " + Colchão Extra" : "")
                            )}
                          </span>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${completionBadge.className}`}
                      >
                        {completionBadge.label}
                      </Badge>
                    </div>
                  </div>

                  {/* Inactive flat notice */}
                  {inactive ? (
                    <p className="text-xs text-[#5B6673]">
                      Esta acomodação está {completionBadge.state === "cancelled" ? "cancelada" : "expirada"} e não necessita cadastro de hóspedes.
                    </p>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        saveSingleFlat(it, idx, false)
                      }}
                      className="space-y-4"
                    >
                      {/* Invalid WhatsApp warning banner */}
                      {it.guestPhoneInvalid && (
                        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2.5">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <strong className="font-bold block">WhatsApp inválido / sem conta ativa</strong>
                            <span>
                              Corrija o número abaixo e clique em Salvar para reenviarmos o link da reserva e instruções de check-in.
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Optional checkbox: Requester is Guest 1 (works on ANY eligible flat in the package!) */}
                      {showRequesterSelfCheckbox && (
                        <label className="flex items-center gap-2.5 rounded-2xl bg-[#FAF7F2] hover:bg-[#F4EFE7] border border-[#E7E0D5] px-3.5 py-2.5 cursor-pointer transition-colors">
                          <input
                            type="checkbox"
                            checked={draft.requesterIsGuest1}
                            onChange={(e) => handleToggleRequesterAsGuest1(flatKey, e.target.checked)}
                            className="w-4 h-4 rounded accent-[#0F3D4C] shrink-0"
                          />
                          <span className="text-xs font-bold text-[#0F3D4C]">
                            Eu mesmo(a) vou me hospedar neste flat
                          </span>
                        </label>
                      )}

                      {/* Inline Guest Blocks (exact guestCount: 1, 2 or 3 — ONLY Name + WhatsApp) */}
                      <div className="space-y-3">
                        {Array.from({ length: draft.guestCount }, (_, slotIdx) => {
                          const sIdx = slotIdx as 0 | 1 | 2
                          const slot = draft.guests[sIdx]
                          const srvGuest = serverGuests[sIdx]
                          const dupeInsp = flatDupes?.[sIdx]
                          const nameConflict = dupeInsp?.byField.name
                          const phoneConflict = dupeInsp?.byField.phone

                          const trimmedName = slot.name.trim()
                          const trimmedPhone = slot.phone.trim()
                          const isOptionalSlot = sIdx >= 1
                          const isBothBlank = !trimmedName && !trimmedPhone
                          const isHalfFilled = isOptionalSlot && ((Boolean(trimmedName) && !trimmedPhone) || (!trimmedName && Boolean(trimmedPhone)))
                          const nameIncomplete = Boolean(trimmedName) && !isCompleteGuestName(trimmedName)
                          const isPhoneReqConflict =
                            reqPhoneCandidates.length > 0 &&
                            trimmedPhone.replace(/\D/g, "").length >= 8 &&
                            reqPhoneCandidates.some((rp) => phonesMatchBrLocal(trimmedPhone, rp)) &&
                            (sIdx > 0 || !draft.requesterIsGuest1)

                          const slotSavedClean = Boolean(
                            !draft.dirty &&
                              srvGuest &&
                              isCompleteGuestName(srvGuest.name) &&
                              isCompleteGuestPhone(srvGuest.phone) &&
                              !(sIdx === 0 && it.guestPhoneInvalid)
                          )

                          const slotLabel =
                            draft.guestCount === 1
                              ? "Hóspede"
                              : sIdx === 0
                                ? "Hóspede 1 (Titular)"
                                : `Hóspede ${sIdx + 1} (Acompanhante)`

                          return (
                            <div
                              key={sIdx}
                              className="rounded-2xl bg-[#FAF7F2]/85 border border-[#E7E0D5] p-3.5 sm:p-4 space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#0F3D4C]">
                                  {slotLabel}
                                </span>

                                <div className="flex items-center gap-1.5">
                                  {srvGuest?.hasCompletedCheckin && (
                                    <span className="text-[10.5px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                      ✓ Pré-check-in concluído
                                    </span>
                                  )}
                                  {!srvGuest?.hasCompletedCheckin && slotSavedClean && (
                                    <span className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                      ✓ Salvo
                                    </span>
                                  )}
                                  {isOptionalSlot && isBothBlank && (
                                    <span className="text-[10.5px] font-semibold text-[#5B6673] bg-white border border-[#E7E0D5] px-2 py-0.5 rounded-full">
                                      Pode informar depois
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {/* Input 1: Nome completo */}
                                <div className="space-y-1">
                                  <Label
                                    htmlFor={`guest-name-${flatKey}-${sIdx}`}
                                    className="text-xs font-bold text-[#091E26]"
                                  >
                                    Nome completo{sIdx === 0 ? " *" : ""}
                                  </Label>
                                  <Input
                                    id={`guest-name-${flatKey}-${sIdx}`}
                                    type="text"
                                    value={slot.name}
                                    onChange={(e) => updateFlatGuestField(flatKey, sIdx, "name", e.target.value)}
                                    placeholder={sIdx === 0 ? "Nome e sobrenome do hóspede" : "Nome e sobrenome (opcional agora)"}
                                    autoComplete="name"
                                    className={`bg-white min-h-[44px] rounded-xl text-sm text-[#091E26] border-[#E7E0D5] focus-visible:ring-[#0F3D4C] ${
                                      nameConflict ? "border-rose-400 focus-visible:ring-rose-500" : ""
                                    }`}
                                  />
                                  {nameConflict && (
                                    <p className="text-[11px] font-semibold text-rose-700 leading-snug">
                                      {nameConflict.message}
                                    </p>
                                  )}
                                  {!nameConflict && nameIncomplete && (
                                    <p className="text-[11px] font-medium text-amber-700">
                                      Informe nome e sobrenome.
                                    </p>
                                  )}
                                </div>

                                {/* Input 2: Telefone (WhatsApp) */}
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <Label
                                      htmlFor={`guest-phone-${flatKey}-${sIdx}`}
                                      className="text-xs font-bold text-[#091E26] flex items-center gap-1"
                                    >
                                      <Phone className="w-3 h-3 text-[#C5A059]" aria-hidden="true" />
                                      <span>Telefone (WhatsApp){sIdx === 0 ? " *" : ""}</span>
                                    </Label>
                                    {slot.waStatus === "checking" && (
                                      <span className="text-[10.5px] font-semibold text-[#0F3D4C]">Verificando...</span>
                                    )}
                                    {slot.waStatus === "valid" && (
                                      <span className="text-[10.5px] font-bold text-emerald-700">✓ WhatsApp ativo</span>
                                    )}
                                    {slot.waStatus === "invalid" && (
                                      <span className="text-[10.5px] font-bold text-rose-600">✕ Sem WhatsApp</span>
                                    )}
                                  </div>
                                  <Input
                                    id={`guest-phone-${flatKey}-${sIdx}`}
                                    type="tel"
                                    value={slot.phone}
                                    onChange={(e) => updateFlatGuestField(flatKey, sIdx, "phone", e.target.value)}
                                    onBlur={() => {
                                      if (slot.phone.replace(/\D/g, "").length >= 8) {
                                        checkWhatsAppForFlatSlot(flatKey, sIdx, slot.phone)
                                      }
                                    }}
                                    placeholder="(22) 99999-9999"
                                    autoComplete="tel"
                                    className={`bg-white min-h-[44px] rounded-xl text-sm text-[#091E26] border-[#E7E0D5] focus-visible:ring-[#0F3D4C] ${
                                      phoneConflict || slot.waStatus === "invalid" || isPhoneReqConflict
                                        ? "border-rose-400 focus-visible:ring-rose-500"
                                        : ""
                                    }`}
                                  />
                                  {phoneConflict && (
                                    <p className="text-[11px] font-semibold text-rose-700 leading-snug">
                                      {phoneConflict.message}
                                    </p>
                                  )}
                                  {!phoneConflict && isPhoneReqConflict && (
                                    <p className="text-[11px] font-semibold text-amber-800 leading-snug">
                                      {sIdx === 0 && showRequesterSelfCheckbox
                                        ? "Este é o WhatsApp do solicitante. Marque 'Eu mesmo(a) vou me hospedar neste flat' ou informe o WhatsApp do hóspede."
                                        : "Informe o WhatsApp individual do hóspede (diferente do solicitante)."}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {isHalfFilled && (
                                <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                                  Para cadastrar o Hóspede {sIdx + 1}, preencha nome completo e WhatsApp — ou deixe os dois campos em branco para informar depois.
                                </p>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      {/* Inline flat error feedback */}
                      {draft.lastError && (
                        <div
                          role="alert"
                          className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
                        >
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{draft.lastError}</span>
                        </div>
                      )}

                      {/* Footer hint + Per-flat Save button */}
                      <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-[11.5px] text-[#5B6673] leading-relaxed">
                          Ao salvar, cada hóspede recebe automaticamente no WhatsApp o link da reserva, manual e check-in conforme nossa régua.
                        </p>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                          {(draft.justSaved || (serverAlreadyHasGuest1 && !draft.dirty)) && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-xl">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Salvo</span>
                            </span>
                          )}

                          <Button
                            type="submit"
                            disabled={
                              draft.saving ||
                              savingAllFlats ||
                              (!g1NameTyped && !draft.guests[0].phone.trim()) ||
                              g1PhoneMatchesRequester
                            }
                            className={`min-h-[44px] px-5 rounded-xl font-bold text-xs sm:text-sm gap-2 cursor-pointer transition-all ${
                              draft.dirty || !serverAlreadyHasGuest1
                                ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 shadow-sm"
                                : "bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5]"
                            }`}
                          >
                            {draft.saving ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                <span>Salvando...</span>
                              </>
                            ) : (
                              <>
                                <Save className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                                <span>{serverAlreadyHasGuest1 ? "Salvar alterações" : "Salvar hóspedes"}</span>
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    </form>
                  )}
                </Card>
              )
            })}
          </div>
        </section>

        {/* ── 4. Discrete Collapsed Secondary Section at the Bottom (ONLY when accessScope === "full") ── */}
        {isFullAccess && (
          <section className="pt-2">
            <Accordion
              type="single"
              collapsible
              className="rounded-[24px] bg-white border border-[#E7E0D5] shadow-sm px-5 sm:px-6"
            >
              <AccordionItem value="secondary-financial-manage" className="border-b-0">
                <AccordionTrigger className="py-4 sm:py-5 text-left hover:no-underline cursor-pointer">
                  <div className="flex flex-wrap items-center justify-between gap-2 w-full pr-2">
                    <span className="flex items-center gap-2.5 text-sm font-extrabold text-[#0F3D4C]">
                      <span className="w-8 h-8 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] flex items-center justify-center shrink-0">
                        <Receipt className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                      </span>
                      <span>
                        {isOtaPackage
                          ? "Financeiro, Recibo e Nota Fiscal (NFS-e)"
                          : "Financeiro, Recibo, Nota Fiscal (NFS-e) e Alterações"}
                      </span>
                    </span>
                    <Badge
                      variant="outline"
                      className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full ${secondaryFinancialStatusBadge.cls}`}
                    >
                      {secondaryFinancialStatusBadge.label}
                    </Badge>
                  </div>
                </AccordionTrigger>

                <AccordionContent className="space-y-6 pb-6 pt-1">
                  {/* A. Financial Summary & Documents */}
                  {!isAllCancelled && !isAllExpired && (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5]">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#5B6673] block">
                            Valor Total {isPackage ? "do Pacote" : "da Reserva"}{" "}
                            {isOtaPackage
                              ? `(${otaChannelLabel})`
                              : hasPixDiscount
                                ? isStandardMarkup
                                  ? "(PIX -5%)"
                                  : "(PIX)"
                                : "(PIX)"}
                          </span>
                          <span className="text-lg font-extrabold text-[#091E26] font-mono block mt-0.5">
                            R$ {formatMoney(totalAmount)}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 block">
                            Valor Pago
                          </span>
                          <span className="text-lg font-extrabold text-emerald-700 font-mono block mt-0.5">
                            R$ {formatMoney(paidAmount)}
                          </span>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5]">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#5B6673] block">
                            {pendingAmount > 0.01
                              ? isOtaPackage
                                ? `Acerto no Check-in (${otaChannelLabel})`
                                : "Saldo Pendente"
                              : "Saldo Restante"}
                          </span>
                          <span className="text-lg font-extrabold text-[#091E26] font-mono block mt-0.5">
                            {pendingAmount > 0.01
                              ? isOtaPackage
                                ? `R$ ${formatMoney(pendingAmount)}`
                                : `R$ ${formatMoney(pendingAmount)} (Cartão R$ ${formatMoney(cardPendingAmount)})`
                              : "R$ 0,00"}
                          </span>
                        </div>
                      </div>

                      {paymentSuccessNotice && (
                        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2.5">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div>
                            <strong className="block text-sm">Pagamento Confirmado!</strong>
                            <span>A compensação foi identificada e todas as acomodações ativas estão confirmadas.</span>
                          </div>
                        </div>
                      )}

                      {!isPaid && isFaturadoBoleto && (
                        <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-xs text-[#1E293B] space-y-1">
                          <div className="font-bold text-sm text-[#091E26] flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-[#0F3D4C]" />
                            <span>Reserva Confirmada • Faturamento Corporativo (Boleto a Prazo)</span>
                          </div>
                          <p className="text-[#5B6673] leading-relaxed">
                            Valor total programado para faturamento:{" "}
                            <strong className="text-[#091E26]">R$ {formatMoney(totalAmount)}</strong> conforme condições comerciais acordadas.
                          </p>
                        </div>
                      )}

                      {!isPaid && isOtaPayAtProperty && (
                        <div className="p-4 rounded-2xl bg-[#091E26] border border-[#C5A059]/45 text-xs text-slate-100 space-y-1.5">
                          <div className="font-bold text-sm flex items-center gap-2 text-[#E5C98B]">
                            <Building2 className="w-4 h-4 text-[#C5A059]" />
                            <span>Reserva Confirmada ({otaChannelLabel}) • Pagamento no Check-in</span>
                          </div>
                          <p className="text-slate-200 leading-relaxed">
                            Valor total da reserva: <strong className="text-white">R$ {formatMoney(totalAmount)}</strong> (acerto diretamente na hospedagem conforme condições da plataforma).
                          </p>
                        </div>
                      )}

                      {/* Direct payment controls when balance pending outside pre_reserva */}
                      {!isPaid && !isFaturadoBoleto && !isOtaPayAtProperty && !hasUnpaidPreReservation && pendingAmount > 0.01 && (
                        renderDirectPaymentPanel()
                      )}

                      {/* Boletos Faturados, Pré-Boletos & NFS-e Emitidas */}
                      <FinancialDocumentsSection
                        boletos={Array.isArray(data?.boletos) ? data.boletos : []}
                        preBoletos={Array.isArray(data?.preBoletos) ? data.preBoletos : []}
                        nfseInvoices={Array.isArray(data?.nfseInvoices) ? data.nfseInvoices : []}
                        title="Boletos & Notas Fiscais (NFS-e)"
                      />

                      {/* Recibo Unificado, NFS-e Consolidada & Central Financeira */}
                      <div className="pt-3 border-t border-[#EFEAE2] space-y-3">
                        <div className="flex flex-wrap gap-2.5">
                          {(isPaid || paidAmount > 0 || isFaturadoBoleto) && (
                            <Button
                              type="button"
                              onClick={() => setReceiptModalOpen(true)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl min-h-[40px] px-4 gap-2 cursor-pointer"
                            >
                              <FileText className="w-4 h-4" />
                              <span>Ver / Baixar Recibo Unificado</span>
                            </Button>
                          )}

                          {(isPaid || paidAmount > 0 || isFaturadoBoleto) &&
                            (summary?.consolidatedNfseNumber && summary?.consolidatedInvoiceId ? (
                              <a
                                href={`/api/nfse/danfse/${encodeURIComponent(summary.consolidatedInvoiceId)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center px-4 min-h-[40px] rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs gap-2"
                              >
                                <Download className="w-4 h-4 text-[#E5C98B]" />
                                <span>Baixar NFS-e Consolidada Nº {summary.consolidatedNfseNumber}</span>
                              </a>
                            ) : !hasUnpaidPreReservation ? (
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => {
                                  setNfseDoc(String(requester?.document || summary?.requesterDocument || ""))
                                  setNfseName(String(requester?.companyName || requesterName || ""))
                                  setNfseEmail(String(requester?.email || summary?.requesterEmail || ""))
                                  setNfseMessage(null)
                                  setNfseOpen((prev) => !prev)
                                }}
                                className="border-[#C5A059]/60 bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] font-bold text-xs rounded-xl min-h-[40px] px-4 gap-2 cursor-pointer"
                              >
                                <Receipt className="w-4 h-4 text-[#C5A059]" />
                                <span>Emitir NFS-e Consolidada (CPF ou CNPJ)</span>
                              </Button>
                            ) : null)}

                          {data?.financialHubUrl && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setLocation(data.financialHubUrl)}
                              className="border-[#E7E0D5] bg-white hover:bg-[#FAF7F2] text-[#091E26] font-bold text-xs rounded-xl min-h-[40px] px-4 gap-1.5 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-[#0F3D4C]" />
                              <span>Central Financeira &amp; Histórico</span>
                            </Button>
                          )}
                        </div>

                        {nfseMessage && (
                          <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-xs font-semibold text-[#091E26]">
                            {nfseMessage}
                          </div>
                        )}

                        {nfseOpen && (
                          <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/50 space-y-3">
                            <div className="text-xs font-bold text-[#091E26]">
                              Emitir 1 NFS-e Consolidada (CPF 11 dígitos ou CNPJ 14 dígitos) para todas as diárias ativas:
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <Input
                                value={nfseDoc}
                                onChange={(e) => {
                                  setNfseDoc(e.target.value)
                                  setNfseMessage(null)
                                }}
                                placeholder="CPF (11 díg.) ou CNPJ (14 díg.)"
                                className="bg-white border-[#E7E0D5] text-xs h-10 font-mono rounded-xl"
                              />
                              <Input
                                value={nfseName}
                                onChange={(e) => setNfseName(e.target.value)}
                                placeholder="Nome Completo ou Razão Social"
                                className="bg-white border-[#E7E0D5] text-xs h-10 rounded-xl"
                              />
                              <Input
                                value={nfseEmail}
                                onChange={(e) => {
                                  setNfseEmail(e.target.value)
                                  setNfseMessage(null)
                                }}
                                placeholder="E-mail(s) para envio (separe com ;)"
                                className="bg-white border-[#E7E0D5] text-xs h-10 rounded-xl"
                              />
                            </div>
                            <Button
                              type="button"
                              disabled={emittingNfse}
                              onClick={handleEmitConsolidatedNfse}
                              className="bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs min-h-[40px] px-4 rounded-xl gap-1.5 cursor-pointer"
                            >
                              {emittingNfse && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>{emittingNfse ? "Emitindo NFS-e..." : "Confirmar e Emitir NFS-e Consolidada"}</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* B. Alterações de Datas & Cancelamento */}
                  {activeItems.length > 0 && isOtaPackage && (
                    <div className="pt-5 border-t border-[#EFEAE2]">
                      <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-xs text-[#1E293B] space-y-1.5">
                        <div className="flex items-center gap-2 font-extrabold text-sm text-[#091E26]">
                          <Calendar className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                          <span>Alterações de datas e cancelamento ({otaChannelLabel})</span>
                        </div>
                        <p className="text-[#475569] leading-relaxed">
                          Para reservas feitas pelo <strong className="text-[#091E26]">{otaChannelLabel}</strong>, solicitações de alteração de datas, ocupação ou cancelamento são realizadas diretamente pela plataforma {otaChannelLabel}. Recibo, emissão de NFS-e e gestão dos hóspedes seguem disponíveis normalmente aqui.
                        </p>
                      </div>
                    </div>
                  )}

                  {activeItems.length > 0 && !isOtaPackage && (
                    <div className="pt-5 border-t border-[#EFEAE2] space-y-4">
                      <div className="flex items-center gap-2">
                        <Settings2 className="w-4 h-4 text-[#0F3D4C]" aria-hidden="true" />
                        <h3 className="text-sm font-extrabold text-[#091E26]">
                          Alterar Datas ou Cancelar Acomodação
                        </h3>
                      </div>

                      <div className="space-y-2.5">
                        {activeItems.map((it) => (
                          <div
                            key={it.code}
                            className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <strong className="text-[#091E26] font-bold text-sm">
                                Flat {it.flatNumber} ({it.code})
                              </strong>
                              <div className="text-[#5B6673]">
                                {formatDateBr(it.checkinDate)} a {formatDateBr(it.checkoutDate)} •{" "}
                                {cleanPlaceholderName(it.guestName) || "Hóspede a definir"}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => openModifyModalForFlat(it)}
                                className="min-h-[38px] px-3 rounded-xl border-[#C5A059]/60 bg-white hover:bg-[#F4EFE7] text-[#0F3D4C] font-bold text-xs gap-1.5 cursor-pointer"
                              >
                                <Calendar className="w-3.5 h-3.5 text-[#C5A059]" />
                                <span>Alterar Datas</span>
                              </Button>
                              {activeItems.length > 1 && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openCancelDialog("single", it)}
                                  className="min-h-[38px] px-3 rounded-xl border-rose-200 bg-white text-rose-700 hover:bg-rose-50 font-bold text-xs gap-1.5 cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  <span>Cancelar Flat {it.flatNumber}</span>
                                </Button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="pt-3 border-t border-[#EFEAE2] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="text-xs text-[#5B6673]">
                          <strong className="block text-rose-800">
                            {isPackage && activeItems.length > 1 ? "Cancelamento Integral do Pacote" : "Cancelar Reserva"}
                          </strong>
                          <span>
                            {isPackage && activeItems.length > 1
                              ? `Cancela todos os ${activeItems.length} flats ativos do pacote ${locatorCode} de uma só vez.`
                              : "Cancela a reserva ativa conforme a política de cancelamento."}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="destructive"
                          onClick={() =>
                            openCancelDialog(
                              isPackage && activeItems.length > 1 ? "whole" : "single",
                              activeItems[0]
                            )
                          }
                          className="rounded-xl font-bold text-xs min-h-[40px] px-4 gap-1.5 shrink-0 cursor-pointer"
                        >
                          <Ban className="w-4 h-4" />
                          <span>
                            {isPackage && activeItems.length > 1 ? "Cancelar Pacote Inteiro" : "Cancelar Acomodação"}
                          </span>
                        </Button>
                      </div>
                    </div>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </section>
        )}

        <footer className="text-center pt-3 pb-4 text-[11px] text-[#5B6673]">
          CorpFlats Hospedagem • Edifício Soho Residence Service • Centro, Campos dos Goytacazes - RJ
        </footer>
      </main>

      {/* ── Sticky Save All Bar when 2+ flats have unsaved edits ── */}
      {dirtyActiveFlats.length >= 2 && (
        <div className="fixed bottom-4 inset-x-3.5 z-30 flex justify-center pointer-events-none">
          <div className="pointer-events-auto max-w-xl w-full rounded-2xl bg-[#091E26]/95 backdrop-blur-md text-white border border-[#C5A059]/55 px-4 py-3 shadow-2xl flex items-center justify-between gap-3">
            <div className="text-xs">
              <strong className="block font-extrabold text-[#E5C98B]">
                {dirtyActiveFlats.length} flats com alterações pendentes
              </strong>
              <span className="text-slate-200/85">Salve todos de uma vez para disparar as instruções.</span>
            </div>
            <Button
              type="button"
              disabled={savingAllFlats}
              onClick={handleSaveAllDirtyFlats}
              className="bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs rounded-xl min-h-[42px] px-4 gap-1.5 shrink-0 cursor-pointer"
            >
              {savingAllFlats ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Salvar todas as alterações ({dirtyActiveFlats.length} flats)</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* ── Modals (ONLY rendered when accessScope === "full") ── */}
      {isFullAccess && (
        <>
          {/* Modal: Alterar Datas do Flat */}
          <Dialog
            open={modifyModalOpen}
            onOpenChange={(open) => {
              if (!open && modStep === "checkout" && checkoutData?.pendingId) {
                setConfirmCancelHoldInline(true)
                return
              }
              setModifyModalOpen(open)
            }}
          >
            <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-[#E7E0D5] rounded-3xl p-6">
              <DialogHeader>
                <DialogTitle className="text-base font-extrabold text-[#091E26]">
                  {modStep === "preview" && `Alterar Datas • Flat ${modTargetFlat?.flatNumber}`}
                  {modStep === "checkout" && "Pagamento da Alteração"}
                  {modStep === "success" && "Alteração Confirmada!"}
                </DialogTitle>
                <DialogDescription className="text-xs text-[#5B6673]">
                  Localizador do Flat: <strong className="font-mono text-[#091E26]">{modTargetFlat?.code}</strong>
                </DialogDescription>
              </DialogHeader>

              {confirmCancelHoldInline && modStep === "checkout" && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
                  <strong className="block">Você possui um bloqueio provisório ativo para estas datas.</strong>
                  <p>Deseja cancelar o bloqueio provisório e manter as datas originais?</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={cancellingHold}
                      onClick={handleCancelHold}
                      className="rounded-xl text-xs font-bold"
                    >
                      {cancellingHold ? "Cancelando..." : "Sim, cancelar bloqueio"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirmCancelHoldInline(false)}
                      className="rounded-xl text-xs font-bold"
                    >
                      Continuar no pagamento
                    </Button>
                  </div>
                </div>
              )}

              {modStep === "preview" && (
                <div className="space-y-4 text-xs">
                  {previewError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{previewError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-[#091E26]">Novo Check-in</Label>
                      <Input
                        type="date"
                        value={modCheckinDate}
                        onChange={(e) => {
                          const val = e.target.value
                          setModCheckinDate(val)
                          if (val && modCheckoutDate) handleRunPreview(val, modCheckoutDate, modGuestCount)
                        }}
                        className="h-10 rounded-xl border-[#E7E0D5]"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-[#091E26]">Novo Check-out</Label>
                      <Input
                        type="date"
                        value={modCheckoutDate}
                        min={modCheckinDate || undefined}
                        onChange={(e) => {
                          const val = e.target.value
                          setModCheckoutDate(val)
                          if (modCheckinDate && val) handleRunPreview(modCheckinDate, val, modGuestCount)
                        }}
                        className="h-10 rounded-xl border-[#E7E0D5]"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-[#091E26]">Hóspedes no Flat</Label>
                    <div className="grid grid-cols-3 gap-2">
                      {[1, 2, 3].map((n) => (
                        <Button
                          key={n}
                          type="button"
                          variant={modGuestCount === n ? "default" : "outline"}
                          onClick={() => {
                            setModGuestCount(n)
                            if (modCheckinDate && modCheckoutDate) handleRunPreview(modCheckinDate, modCheckoutDate, n)
                          }}
                          className={`h-9 rounded-xl text-xs font-bold ${
                            modGuestCount === n
                              ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                              : "border-[#E7E0D5] text-[#091E26]"
                          }`}
                        >
                          {n} {n === 1 ? "Hóspede" : "Hóspedes"}
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-[#091E26]">Motivo (opcional)</Label>
                    <Input
                      value={modReason}
                      onChange={(e) => setModReason(e.target.value)}
                      placeholder="Ex: Reagendamento corporativo"
                      className="h-9 rounded-xl text-xs border-[#E7E0D5]"
                    />
                  </div>

                  {previewLoading && (
                    <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-center text-[#5B6673] font-semibold flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-[#0F3D4C]" />
                      <span>Calculando disponibilidade e valores...</span>
                    </div>
                  )}

                  {previewData && !previewLoading && (
                    <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#5B6673]">Disponibilidade:</span>
                        <Badge className={previewData.available ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"}>
                          {previewData.available ? "Disponível" : "Indisponível"}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#5B6673]">Noites:</span>
                        <span className="font-bold text-[#091E26]">
                          {previewData.originalDates?.nights} → {previewData.newDates?.nights} diárias
                        </span>
                      </div>
                      {previewData.requiresPayment && (
                        <div className="flex items-center justify-between pt-2 border-t border-[#E7E0D5] font-bold text-emerald-800">
                          <span>Diferença (PIX -5%):</span>
                          <span className="font-mono">+ R$ {formatMoney(previewData.additionalAmountToPay)}</span>
                        </div>
                      )}
                      {previewData.recalculatesPackagePix && (
                        <div className="flex items-center justify-between pt-2 border-t border-[#E7E0D5] font-bold text-[#0F3D4C]">
                          <span>Novo Total PIX do Pacote:</span>
                          <span className="font-mono">
                            R$ {formatMoney(previewData.projectedPackagePixTotal ?? pendingAmount)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <DialogFooter className="gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setModifyModalOpen(false)}
                      className="rounded-xl border-[#E7E0D5]"
                    >
                      Fechar
                    </Button>
                    {previewData?.available && previewData?.requiresPayment && (
                      <Button
                        type="button"
                        disabled={checkoutLoading}
                        onClick={handleProceedToCheckout}
                        className="rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs gap-1.5"
                      >
                        <span>
                          {checkoutLoading
                            ? "Gerando cobrança..."
                            : `Pagar Diferença (R$ ${formatMoney(previewData.additionalAmountToPay)})`}
                        </span>
                        <ArrowRight className="w-4 h-4 text-[#E5C98B]" />
                      </Button>
                    )}
                    {previewData?.available && !previewData?.requiresPayment && (
                      <Button
                        type="button"
                        disabled={checkoutLoading}
                        onClick={handleConfirmZeroCostModify}
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{checkoutLoading ? "Confirmando..." : "Confirmar Alteração"}</span>
                      </Button>
                    )}
                  </DialogFooter>
                </div>
              )}

              {modStep === "checkout" && checkoutData && (
                <div className="space-y-4 text-xs">
                  {checkoutError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">{checkoutError}</div>
                  )}
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0F3D4C]">Bloqueio provisório de 30 minutos</span>
                    {checkoutData.expiresAt && (
                      <HoldCountdownBadge
                        expiresAt={checkoutData.expiresAt}
                        onExpire={() => setCheckoutError("Tempo expirado.")}
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setModPaymentMethod("pix")}
                      className={`p-2.5 rounded-xl border font-bold cursor-pointer ${
                        modPaymentMethod === "pix"
                          ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                          : "bg-white border-[#E7E0D5] text-[#091E26]"
                      }`}
                    >
                      PIX (R$ {formatMoney(checkoutData.additionalAmountToPay)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setModPaymentMethod("card")}
                      className={`p-2.5 rounded-xl border font-bold cursor-pointer ${
                        modPaymentMethod === "card"
                          ? "bg-[#0F3D4C] text-white border-[#0F3D4C]"
                          : "bg-white border-[#E7E0D5] text-[#091E26]"
                      }`}
                    >
                      Cartão (R${" "}
                      {formatMoney(
                        checkoutData.additionalCardAmountToPay || computeCardAmount(checkoutData.additionalAmountToPay)
                      )}
                      )
                    </button>
                  </div>

                  {modPaymentMethod === "pix" && checkoutData.pixCopiaECola && (
                    <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-center space-y-3">
                      {checkoutData.pixQrCodeUrl && (
                        <img
                          src={checkoutData.pixQrCodeUrl}
                          alt="QR Code Alteração"
                          className="w-40 h-40 mx-auto rounded-xl"
                        />
                      )}
                      <Button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(checkoutData.pixCopiaECola)
                          setModCopiedPix(true)
                          setTimeout(() => setModCopiedPix(false), 3000)
                        }}
                        className="w-full rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold gap-1.5"
                      >
                        {modCopiedPix ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        <span>{modCopiedPix ? "PIX Copiado!" : "Copiar Código PIX"}</span>
                      </Button>
                    </div>
                  )}

                  {modPaymentMethod === "card" && checkoutData.mpCheckoutUrl && (
                    <a
                      href={checkoutData.mpCheckoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full inline-flex items-center justify-center py-3 px-4 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold gap-2"
                    >
                      <CreditCard className="w-4 h-4 text-[#E5C98B]" />
                      <span>Pagar no Mercado Pago ↗</span>
                    </a>
                  )}

                  <DialogFooter className="pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={cancellingHold}
                      onClick={handleCancelHold}
                      className="rounded-xl border-rose-200 text-rose-700 font-bold"
                    >
                      {cancellingHold ? "Cancelando..." : "Cancelar Alteração"}
                    </Button>
                  </DialogFooter>
                </div>
              )}

              {modStep === "success" && (
                <div className="space-y-4 text-center py-2">
                  <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
                  <div className="text-sm font-bold text-[#091E26]">
                    {modifySuccessInfo?.message || "Alteração concluída com sucesso!"}
                  </div>
                  <Button
                    type="button"
                    onClick={() => setModifyModalOpen(false)}
                    className="w-full rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold"
                  >
                    Concluir
                  </Button>
                </div>
              )}
            </DialogContent>
          </Dialog>

          {/* Modal: Confirmação de Cancelamento (NO window.confirm) */}
          <Dialog open={Boolean(cancelDialogTarget)} onOpenChange={(open) => !open && setCancelDialogTarget(null)}>
            <DialogContent className="sm:max-w-md bg-white border border-[#E7E0D5] rounded-3xl p-6">
              <DialogHeader>
                <DialogTitle className="text-base font-extrabold text-rose-700 flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                  <span>
                    {cancelDialogTarget?.mode === "whole"
                      ? "Confirmar Cancelamento do Pacote Inteiro"
                      : `Confirmar Cancelamento • Flat ${cancelDialogTarget?.item?.flatNumber || ""}`}
                  </span>
                </DialogTitle>
                <DialogDescription className="text-xs text-[#5B6673]">
                  {cancelDialogTarget?.mode === "whole"
                    ? `Esta ação cancelará todas as ${activeItems.length} acomodações ativas do pacote ${locatorCode}.`
                    : `Esta ação cancelará apenas o Flat ${cancelDialogTarget?.item?.flatNumber} (${cancelDialogTarget?.item?.code}), mantendo os demais ativos.`}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs pt-1">
                {cancelDialogTarget?.mode === "whole" && activeItems.length > 1 && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 space-y-1 text-rose-900">
                    <strong className="block">Acomodações incluídas no cancelamento:</strong>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {activeItems.map((it) => (
                        <li key={it.code}>
                          Flat {it.flatNumber} ({it.code}) — {cleanPlaceholderName(it.guestName) || "A informar"}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {loadingCancelQuote ? (
                  <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-[#5B6673] flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Consultando política de cancelamento...</span>
                  </div>
                ) : cancelQuote ? (
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-1">
                    <div className="font-bold text-[#091E26]">Política Aplicável</div>
                    <p className="text-[#5B6673] leading-relaxed">{cancelQuote.explanation}</p>
                  </div>
                ) : null}

                <div className="space-y-1">
                  <Label className="text-xs font-bold text-[#091E26]">Motivo do cancelamento (opcional)</Label>
                  <Input
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Ex: Alteração na agenda da equipe"
                    className="h-9 rounded-xl text-xs border-[#E7E0D5]"
                  />
                </div>

                {cancelDialogTarget?.mode === "whole" && isPackage && activeItems.length > 1 && (
                  <label className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cancelWholeConfirmChecked}
                      onChange={(e) => setCancelWholeConfirmChecked(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-rose-600 shrink-0"
                    />
                    <span className="text-amber-950 font-semibold leading-snug">
                      Confirmo que desejo cancelar TODOS os {activeItems.length} flats do pacote {locatorCode}.
                    </span>
                  </label>
                )}
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCancelDialogTarget(null)}
                  className="rounded-xl border-[#E7E0D5]"
                >
                  Manter Acomodação
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={
                    cancellingReservation ||
                    (cancelDialogTarget?.mode === "whole" &&
                      isPackage &&
                      activeItems.length > 1 &&
                      !cancelWholeConfirmChecked)
                  }
                  onClick={handleConfirmCancelDialog}
                  className="rounded-xl font-bold text-xs gap-1.5"
                >
                  {cancellingReservation && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {cancellingReservation
                      ? "Cancelando..."
                      : cancelDialogTarget?.mode === "whole"
                        ? "Sim, Cancelar Pacote Inteiro"
                        : "Sim, Cancelar Flat"}
                  </span>
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Modal: Recibo Unificado */}
          <Dialog open={receiptModalOpen} onOpenChange={setReceiptModalOpen}>
            <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-[#E7E0D5] rounded-3xl p-6">
              <DialogHeader>
                <DialogTitle className="text-base font-extrabold text-[#091E26]">
                  Recibo Unificado • {locatorCode}
                </DialogTitle>
                <DialogDescription className="text-xs text-[#5B6673]">
                  Demonstrativo financeiro exclusivo do Solicitante ({requesterName})
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-1">
                  <div>
                    <strong>Solicitante:</strong> {requesterName}
                  </div>
                  {requester?.companyName && (
                    <div>
                      <strong>Empresa:</strong> {requester.companyName}
                    </div>
                  )}
                  {requester?.document && (
                    <div>
                      <strong>CPF / CNPJ:</strong> <span className="font-mono">{requester.document}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {activeItems.map((it) => (
                    <div
                      key={it.code}
                      className="p-3 rounded-xl border border-[#E7E0D5] flex items-center justify-between gap-2"
                    >
                      <div>
                        <strong className="text-[#091E26]">
                          Flat {it.flatNumber} ({it.code})
                        </strong>
                        <div className="text-[#5B6673]">
                          {formatDateBr(it.checkinDate)} a {formatDateBr(it.checkoutDate)} •{" "}
                          {cleanPlaceholderName(it.guestName) || "Hóspede a informar"}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-[#091E26]">R$ {formatMoney(it.totalAmount)}</span>
                    </div>
                  ))}
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-extrabold uppercase text-emerald-800 block">Total Liquidado</span>
                    <span className="text-emerald-700 font-semibold">Contratado: R$ {formatMoney(totalAmount)}</span>
                  </div>
                  <span className="font-mono text-xl font-extrabold text-emerald-800">R$ {formatMoney(paidAmount)}</span>
                </div>
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleCopyUnifiedReceipt}
                  className="rounded-xl border-[#E7E0D5] gap-1.5"
                >
                  {copiedReceipt ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedReceipt ? "Copiado!" : "Copiar Dados"}</span>
                </Button>
                <Button
                  type="button"
                  onClick={handlePrintUnifiedReceipt}
                  className="rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold gap-1.5"
                >
                  <Download className="w-4 h-4 text-[#E5C98B]" />
                  <span>Imprimir / PDF</span>
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  )
}
