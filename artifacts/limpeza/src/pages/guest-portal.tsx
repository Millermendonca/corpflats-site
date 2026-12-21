import { memo, useState, useEffect, useMemo, useRef } from "react"
import { useRoute, useLocation } from "wouter"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { 
  Building2, Star, RotateCcw, Calendar, Users, User, Coffee, ShieldCheck, 
  Sparkles, CheckCircle2, ArrowRight, Clock, KeyRound, 
  MessageCircle, FileText, Ban, AlertTriangle, ChevronRight, ChevronDown,
  Wifi, HelpCircle, Check, Copy, Phone, UserCheck, ShieldAlert,
  MapPin, Navigation, ExternalLink, Car, ArrowLeft, Search,
  CreditCard, QrCode, RefreshCw, AlertCircle, DoorOpen, MoreVertical,
  Download, Printer, PenTool, Refrigerator, BedDouble, Bell, BellOff,
  Gift, Receipt
} from "lucide-react"
import { format, parseISO, differenceInDays } from "date-fns"
import { ptBR } from "date-fns/locale"
import { AddToCalendar } from "@/components/add-to-calendar"
import { CorpFlatsIcon, CorpFlatsWordmark, CorpFlatsSplashScreen } from "@/components/brand-logo"
import { PortalHeroPicture } from "@/components/portal-hero-picture"
import { CorpFlatsLocationExplorer, CorpFlatsWeatherWidget } from "@/components/corpflats-maps-suite"
import { DirectBookingPerkCard } from "@/components/direct-booking-perk-card"
import { FinancialDocumentsSection } from "@/components/financial-documents-section"
import { CheckoutNfseRequestCard } from "@/components/checkout-nfse-request-card"
import { ConvertToRequesterBanner, ConvertToRequesterModal } from "@/components/convert-to-requester-modal"
import { getRequesterDeviceToken, shouldBypassRequesterAutoRedirect } from "@/lib/requester-portal-memory"
import { generateLodgingJsonLd } from "@/lib/calendar-helper"
import { calculateCancellationPolicy } from "@/lib/cancellation-helper"
import { resolveReservationCardPricing } from "@/lib/card-pricing"
import { FrozenSlot, useStableCallback } from "@/lib/render-freeze"

function formatHonestGuestRefundText(resObj: any): string {
  if (!resObj) return "Cancelamento efetuado sem estorno conforme as políticas contratadas."
  if (typeof resObj.refundMessage === "string" && resObj.refundMessage.trim()) {
    return resObj.refundMessage.trim()
  }
  const st = String(resObj.refundStatus || "").toLowerCase().trim()
  const amt = Number(resObj.refundedAmount || resObj.refundAmount || 0)
  const amtFmt = amt.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const receipt = resObj.refundReceiptId ? ` (Protocolo: ${resObj.refundReceiptId})` : ""
  const gw = resObj.refundGateway === "mercadopago"
    ? "Cartão de Crédito (Mercado Pago)"
    : (resObj.refundGateway === "inter_pix" || resObj.refundGateway === "inter_pix_cashout" ? "PIX (Banco Inter)" : "financeiro")

  if (st === "estornado" || st === "estorno_concluido") {
    return `Estorno de R$ ${amtFmt} concluído via ${gw}${receipt}.`
  }
  if (st === "processando") {
    return `Estorno de R$ ${amtFmt} enviado ao ${gw} e em processamento bancário${receipt}. Avisaremos assim que compensar.`
  }
  if (st === "aguardando_aprovacao") {
    return `Solicitação de estorno de R$ ${amtFmt} registrada e em conferência prioritária pela administração financeira.`
  }
  if (st === "pendente_manual" || st === "falhou" || st === "estorno_100%_solicitado" || st === "estorno_parcial_solicitado") {
    return amt > 0
      ? `Solicitação de estorno de R$ ${amtFmt} registrada e encaminhada ao setor financeiro para conclusão.`
      : "Cancelamento registrado sem valores pendentes de estorno."
  }
  if (st === "credito_gerado") {
    return `Crédito de R$ ${amtFmt} gerado para uso em futuras hospedagens.`
  }
  if (st === "cancelado_sem_cobranca" || st === "nao_aplicavel") {
    return "Cancelamento gratuito efetuado sem cobrança."
  }
  return "Cancelamento efetuado sem estorno conforme as políticas contratadas."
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
    <Badge variant="outline" className="bg-white border-[#C5A059] font-mono font-bold text-sm px-2.5 py-1 text-[#0F3D4C] shrink-0">
      ⏳ {timeStr}
    </Badge>
  )
})

function resolvePortalBedConfigLabel(resObj: any): string {
  if (resObj?.bedConfigLabel && String(resObj.bedConfigLabel).trim()) {
    return String(resObj.bedConfigLabel).trim()
  }
  const pref = String(resObj?.bedPreference || "").toLowerCase().trim()
  const bt = String(resObj?.bedType || "").toLowerCase().trim()
  const isTwin = Boolean(
    resObj?.twoSingleBeds === true ||
    resObj?.twinBeds === true ||
    pref === "two_single" ||
    pref === "twin" ||
    pref === "solteiro_duplo" ||
    pref === "2_solteiro" ||
    pref.includes("solteiro") ||
    bt === "solteiro_duplo" ||
    bt === "twin" ||
    bt === "two_single" ||
    bt === "2 solteiro" ||
    bt === "2 camas de solteiro" ||
    bt.includes("solteiro") ||
    bt.includes("twin")
  )
  const gCount = Math.max(1, Number(resObj?.guestCount || resObj?.adults) || 1)
  const hasExtra = Boolean(resObj?.extraMattress || resObj?.extraBed || resObj?.hasExtraBed || gCount >= 3)
  const base = isTwin ? "2 Camas de Solteiro" : "Cama de Casal"
  return hasExtra ? `${base} + Colchão Extra` : base
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return "—"
  const parts = String(dateStr).substring(0, 10).split("-")
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`
  }
  return String(dateStr)
}

function formatPhoneDisplay(phone: string): string {
  if (!phone) return "(22) 99712-4021"
  const digits = phone.replace(/\D/g, "")
  if (digits.length === 13 && digits.startsWith("55")) {
    return `(${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  }
  return phone
}

function WhatsAppIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}

function formatChannelName(channel?: string): string {
  const c = String(channel || "").toLowerCase()
  if (c.includes("booking")) return "Booking.com"
  if (c.includes("airbnb")) return "Airbnb"
  if (c.includes("whatsapp")) return "WhatsApp"
  if (c.includes("site") || c.includes("direto")) return "Canal Direto"
  if (c.includes("b2b") || c.includes("corp")) return "Corporativo B2B"
  return channel ? (channel.charAt(0).toUpperCase() + channel.slice(1)) : "Canal Direto"
}

function formatPaymentMethodDisplay(method?: string, notes?: string): string {
  const m = String(method || "").toLowerCase()
  const n = String(notes || "").toLowerCase()
  if (m === "booking") return "🌐 Booking.com (Canal Parceiro)"
  if (m === "airbnb") return "🔴 Airbnb (Canal Parceiro)"
  if (m.includes("pix")) return "⚡ PIX Instantâneo (Banco Inter)"
  if (m.includes("cartao") || m.includes("card") || m.includes("credito")) {
    if (m.includes("debito")) return "💳 Cartão de Débito"
    if (n.includes("mercado pago") || m.includes("mercadopago")) return "💳 Cartão de Crédito (Mercado Pago)"
    return "💳 Cartão de Crédito"
  }
  if (m.includes("debito")) return "💳 Cartão de Débito"
  if (m.includes("whatsapp")) return "💬 WhatsApp / CorpFlats"
  if (m.includes("faturado") || m.includes("b2b")) return "🏢 Faturado Corporativo (B2B)"
  if (m.includes("dinheiro") || m.includes("cash")) return "💵 Dinheiro / Espécie"
  return method ? (method.charAt(0).toUpperCase() + method.slice(1)) : "Pagamento Confirmado"
}

function formatPaymentDateTime(dateStr?: string): string {
  if (!dateStr) return ""
  try {
    const normalized = String(dateStr).trim().replace(" ", "T")
    const d = parseISO(normalized)
    if (!isNaN(d.getTime())) {
      const hasSeconds = normalized.length >= 19 && normalized.includes(":")
      return format(d, hasSeconds ? "dd/MM/yyyy 'às' HH:mm:ss" : "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    }
  } catch {}
  return String(dateStr)
}

interface StayPackageGroup {
  id: string
  title: string
  channel: string
  channelLabel: string
  startDate: string
  endDate: string
  nightsCount: number
  ratesSum: number
  charges: Array<{ id?: string; type?: string; title: string; amount: number }>
  chargesSum: number
  chargesDescription: string
  totalAmount: number
  rates: Array<{ date: string; rate: number; channel?: string; notes?: string }>
  isExtra: boolean
}

function computeStayPackages(
  dailyRates: any[] = [],
  charges: any[] = [],
  fallbackCleaningFee = 0,
  fallbackChannel = "site",
  checkinDate = "",
  checkoutDate = "",
  totalAmount = 0
): StayPackageGroup[] {
  const resolvedCharges = (Array.isArray(charges) && charges.length > 0)
    ? charges.map(c => ({
        id: c.id,
        type: c.type || "other",
        title: c.title || "Taxa",
        amount: Number(c.amount) || 0
      }))
    : (fallbackCleaningFee > 0
        ? [{ id: "cleaning", type: "cleaning", title: "Taxa de Limpeza", amount: Number(fallbackCleaningFee) }]
        : [])

  const chargesTotal = resolvedCharges.reduce((acc, c) => acc + c.amount, 0)

  if (!Array.isArray(dailyRates) || dailyRates.length === 0) {
    const nights = (checkinDate && checkoutDate)
      ? Math.max(1, differenceInDays(parseISO(checkoutDate), parseISO(checkinDate)))
      : 1
    const channelLabel = formatChannelName(fallbackChannel)
    let chargesDescription = ""
    if (chargesTotal > 0) {
      chargesDescription = resolvedCharges.length === 1
        ? (resolvedCharges[0].title || "Taxa de Limpeza")
        : resolvedCharges.map(c => c.title || "Taxa").join(", ")
    }
    return [
      {
        id: "pkg_0",
        title: `Pacote Reserva Inicial (${channelLabel})`,
        channel: fallbackChannel,
        channelLabel,
        startDate: checkinDate,
        endDate: checkoutDate,
        nightsCount: nights,
        ratesSum: Math.max(0, totalAmount - chargesTotal),
        charges: resolvedCharges,
        chargesSum: chargesTotal,
        chargesDescription,
        totalAmount: totalAmount || (Math.max(0, totalAmount - chargesTotal) + chargesTotal),
        rates: [],
        isExtra: false
      }
    ]
  }

  const sortedRates = [...dailyRates].sort((a, b) => (a.date || "").localeCompare(b.date || ""))
  const groups: Array<{ rates: any[]; channel: string; isExtra: boolean }> = []
  let currentGroup: { rates: any[]; channel: string; isExtra: boolean } | null = null

  for (const dr of sortedRates) {
    const ch = (dr.channel || fallbackChannel || "site").toLowerCase()
    const isExtraNote = Boolean(dr.notes && /extra|prorroga/i.test(dr.notes))
    const isWhatsappExtra = ch.includes("whatsapp")

    if (!currentGroup) {
      currentGroup = {
        rates: [dr],
        channel: ch,
        isExtra: isExtraNote || isWhatsappExtra
      }
    } else {
      const sameChannel = currentGroup.channel === ch
      const sameExtra = currentGroup.isExtra === (isExtraNote || isWhatsappExtra)
      if (sameChannel && sameExtra) {
        currentGroup.rates.push(dr)
      } else {
        groups.push(currentGroup)
        currentGroup = {
          rates: [dr],
          channel: ch,
          isExtra: isExtraNote || isWhatsappExtra
        }
      }
    }
  }
  if (currentGroup) {
    groups.push(currentGroup)
  }

  return groups.map((g, idx) => {
    const isFirst = idx === 0
    const ratesSum = g.rates.reduce((acc, r) => acc + (Number(r.rate) || 0), 0)
    const groupCharges = isFirst ? resolvedCharges : []
    const groupChargesSum = groupCharges.reduce((acc, c) => acc + c.amount, 0)
    const pkgTotal = Math.round((ratesSum + groupChargesSum) * 100) / 100

    let chargesDescription = ""
    if (groupChargesSum > 0) {
      chargesDescription = groupCharges.length === 1
        ? (groupCharges[0].title || "Taxa de Limpeza")
        : groupCharges.map(c => c.title || "Taxa").join(", ")
    }

    const channelLabel = formatChannelName(g.channel)
    const startDate = g.rates[0]?.date || checkinDate
    const lastRateDate = g.rates[g.rates.length - 1]?.date || startDate
    let endDate = checkoutDate
    try {
      const d = parseISO(lastRateDate)
      d.setDate(d.getDate() + 1)
      endDate = format(d, "yyyy-MM-dd")
    } catch {}

    const nightsCount = g.rates.length
    let title = ""
    if (isFirst) {
      title = `Pacote Reserva Inicial (${channelLabel})`
    } else {
      const isExtra = g.isExtra || g.channel.includes("whatsapp")
      title = `${isExtra ? "Diária Extra / Prorrogação" : "Extensão de Estadia"} (Solicitada via ${channelLabel})`
    }

    return {
      id: `pkg_${idx}`,
      title,
      channel: g.channel,
      channelLabel,
      startDate,
      endDate,
      nightsCount,
      ratesSum,
      charges: groupCharges,
      chargesSum: groupChargesSum,
      chargesDescription,
      totalAmount: pkgTotal,
      rates: g.rates,
      isExtra: !isFirst && g.isExtra
    }
  })
}

function getPaymentTitle(
  payment: any,
  index: number,
  totalPayments: number,
  packages: StayPackageGroup[],
  allPayments?: any[]
): string {
  const prefix = totalPayments > 1 ? `${index + 1}º Pagamento • ` : ""
  const paymentsList = Array.isArray(allPayments) && allPayments.length > 0 ? allPayments : [payment]

  // Casamento global determinístico entre pagamentos e pacotes de estadia
  const claimedPackageIds = new Set<string>()
  const matchedPackages: (StayPackageGroup | null)[] = new Array(paymentsList.length).fill(null)

  // Passagem 1: Prioriza índice correspondente se os valores baterem
  for (let i = 0; i < paymentsList.length; i++) {
    const p = paymentsList[i]
    const amt = Number(p?.amount || 0)
    const pkg = packages[i]
    if (pkg && !claimedPackageIds.has(pkg.id) && Math.abs(pkg.totalAmount - amt) < 0.5) {
      matchedPackages[i] = pkg
      claimedPackageIds.add(pkg.id)
    }
  }

  // Passagem 2: Casa qualquer pagamento remanescente com pacote não reivindicado de mesmo valor
  for (let i = 0; i < paymentsList.length; i++) {
    if (matchedPackages[i]) continue
    const p = paymentsList[i]
    const amt = Number(p?.amount || 0)
    const pkg = packages.find(pk => !claimedPackageIds.has(pk.id) && Math.abs(pk.totalAmount - amt) < 0.5)
    if (pkg) {
      matchedPackages[i] = pkg
      claimedPackageIds.add(pkg.id)
    }
  }

  // Passagem 3: Quando a contagem de pacotes for igual à de pagamentos, associa com o pacote restante não reivindicado
  if (packages.length === paymentsList.length) {
    for (let i = 0; i < paymentsList.length; i++) {
      if (matchedPackages[i]) continue
      const pkg = packages.find(pk => !claimedPackageIds.has(pk.id))
      if (pkg) {
        matchedPackages[i] = pkg
        claimedPackageIds.add(pkg.id)
      }
    }
  }

  const matchedPkg = (index >= 0 && index < matchedPackages.length) ? matchedPackages[index] : null

  if (matchedPkg) {
    if (matchedPkg.id === "pkg_0") {
      const chargeText = matchedPkg.chargesSum > 0
        ? ` + ${matchedPkg.chargesDescription || "Taxa de Limpeza"}`
        : ""
      return `${prefix}Reserva Inicial (${matchedPkg.nightsCount} diária${matchedPkg.nightsCount > 1 ? "s" : ""}${chargeText} — ${matchedPkg.channelLabel})`
    } else {
      const extraLabel = matchedPkg.nightsCount > 1
        ? `${matchedPkg.nightsCount} Diárias Extras`
        : "1 Diária Extra"
      const requestLabel = matchedPkg.nightsCount > 1 ? "Solicitadas via" : "Solicitada via"
      return `${prefix}${extraLabel} (${requestLabel} ${matchedPkg.channelLabel})`
    }
  }

  // Se houver apenas 1 pagamento cobrindo múltiplos pacotes
  if (totalPayments === 1 && packages.length > 1) {
    const extraNights = packages.slice(1).reduce((acc, p) => acc + p.nightsCount, 0)
    const extraText = extraNights > 1 ? `${extraNights} Diárias Extras` : "1 Diária Extra"
    return `Estadia Completa (Reserva Inicial + ${extraText})`
  }

  // Parcelamento ou pagamentos parciais de pacote único
  if (packages.length === 1 && totalPayments > 1) {
    const pkg0 = packages[0]
    const noteLower = String(payment?.notes || "").toLowerCase()
    if (noteLower.includes("sinal") || noteLower.includes("entrada")) {
      return `${prefix}Sinal / Entrada (${pkg0.channelLabel})`
    }
    if (noteLower.includes("complemento") || noteLower.includes("saldo")) {
      return `${prefix}Complemento de Saldo (${pkg0.channelLabel})`
    }
    return `${prefix}Parcela ${index + 1} de ${totalPayments} (${pkg0.channelLabel})`
  }

  if (index === 0) {
    return `${prefix}Reserva Inicial`
  }
  return `${prefix}Pagamento Adicional / Complemento`
}

export default function GuestPortal() {
  const [, params] = useRoute("/minha-reserva/:code")
  const [, paramsAlt] = useRoute("/portal-hospede/:code")
  const [, paramsGuest] = useRoute("/guest-portal/:code")
  const [, setLocation] = useLocation()
  
  const getInitialQuery = () => {
    if (params?.code) return params.code
    if (paramsAlt?.code) return paramsAlt.code
    if (paramsGuest?.code) return paramsGuest.code
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      return sp.get("whatsapp") || sp.get("phone") || sp.get("tel") || sp.get("code") || sp.get("q") || sp.get("reserva") || ""
    }
    return ""
  }

  const rawCode = getInitialQuery()
  const [searchCode, setSearchCode] = useState(rawCode)
  const [searchQuery, setSearchQuery] = useState(rawCode)
  const [code, setCode] = useState(rawCode)

  const getInitialGuestIndex = () => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      const g = sp.get("guest") || sp.get("guestIndex") || sp.get("hospede")
      if (g && !isNaN(Number(g))) return Number(g)
      const targetCode = rawCode || ""
      const saved = sessionStorage.getItem(`cf_active_guest_${targetCode}`) || localStorage.getItem(`cf_active_guest_${targetCode}`)
      if (saved && !isNaN(Number(saved))) return Number(saved)
    }
    return 1
  }

  const [activeGuestIndex, setActiveGuestIndex] = useState<number>(getInitialGuestIndex)
  
  const [data, setData] = useState<any | null>(null)
  const [loading, setLoading] = useState(Boolean(rawCode))
  const [error, setError] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)
  const [copiedWifi, setCopiedWifi] = useState(false)
  const [copiedSsid, setCopiedSsid] = useState(false)
  const [copiedPix, setCopiedPix] = useState(false)
  const [copiedCafeLink, setCopiedCafeLink] = useState(false)
  const [checkingPayment, setCheckingPayment] = useState(false)
  const [paymentMethodTab, setPaymentMethodTab] = useState<"pix" | "card">("pix")
  const [changingMethod, setChangingMethod] = useState(false)
  const [paymentSuccessNotice, setPaymentSuccessNotice] = useState(false)
  const [paymentPendingFeedback, setPaymentPendingFeedback] = useState(false)
  const [sendingWaVoucher, setSendingWaVoucher] = useState(false)
  const [waVoucherSent, setWaVoucherSent] = useState(false)
  
  // Modals & Action States
  const [receiptModalOpen, setReceiptModalOpen] = useState(false)
  const [copiedReceipt, setCopiedReceipt] = useState(false)
  const [termsModalOpen, setTermsModalOpen] = useState(false)
  const [termsModalTab, setTermsModalTab] = useState<"rules" | "contract">("rules")
  const [convertToRequesterOpen, setConvertToRequesterOpen] = useState(false)
  const [claimingEarly, setClaimingEarly] = useState(false)
  const [reminderSaved, setReminderSaved] = useState(false)

  // Pure UI accordion disclosure states (closed by default for compact mobile navigation)
  const [openFinanceSection, setOpenFinanceSection] = useState(false)
  const [openRulesSection, setOpenRulesSection] = useState(false)
  const [openCancelSection, setOpenCancelSection] = useState(false)

  const jumpToPortalSection = (sectionId: string) => {
    if (typeof document === "undefined") return
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  // ── Governança Diária & Enxoval B2B + Não Perturbe Anserve States (M3) ───
  const [dndLoading, setDndLoading] = useState(false)
  const [pendingDndConfirm, setPendingDndConfirm] = useState<{
    mode: "today" | "stay"
    forceAnserveOnly: boolean
  } | null>(null)
  const [linenRequestType, setLinenRequestType] = useState<"bedding" | "towels" | "both">("both")
  const [linenRequestNotes, setLinenRequestNotes] = useState("")
  const [requestingLinen, setRequestingLinen] = useState(false)
  const [cancellingLinenId, setCancellingLinenId] = useState<string | null>(null)
  const [dndSuccessNotice, setDndSuccessNotice] = useState<string | null>(null)
  const [linenSuccessNotice, setLinenSuccessNotice] = useState<string | null>(null)

  // ── Modificar Reserva Multi-Step States (M3) ────────────────────────
  const [modifyModalOpen, setModifyModalOpen] = useState(false)
  const [modTargetFlat, setModTargetFlat] = useState<{
    code: string
    flatNumber: string
    checkinDate: string
    checkoutDate: string
    guestCount: number
  } | null>(null)
  const [modStep, setModStep] = useState<"preview" | "checkout" | "success">("preview")
  const [modCheckinDate, setModCheckinDate] = useState("")
  const [modCheckoutDate, setModCheckoutDate] = useState("")
  const [modGuestCount, setModGuestCount] = useState(1)
  const [modReason, setModReason] = useState("")

  // Etapa 1: Simulação & Preview
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewData, setPreviewData] = useState<any | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  // Etapa 2: Checkout & Hold
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutData, setCheckoutData] = useState<any | null>(null)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [modPaymentMethod, setModPaymentMethod] = useState<"pix" | "card">("pix")
  const [modCopiedPix, setModCopiedPix] = useState(false)
  const [modPollingActive, setModPollingActive] = useState(false)
  const [cancellingHold, setCancellingHold] = useState(false)

  // Etapa 3: Sucesso & Re-assinatura
  const [modifySuccessInfo, setModifySuccessInfo] = useState<{
    message: string
    newCheckinDate: string
    newCheckoutDate: string
    newFlatNumber: string
    needsReSignature: boolean
    reSignatureUrl: string
  } | null>(null)

  const handleHoldExpire = useStableCallback(() => {
    setCheckoutError("O prazo de 30 minutos para pagamento desta alteração expirou. Por favor, reinicie a simulação.")
    setModPollingActive(false)
  })

  const getRequesterTokenFromUrl = () => {
    if (typeof window === "undefined") return ""
    const sp = new URLSearchParams(window.location.search)
    return (sp.get("t") || sp.get("token") || "").trim()
  }

  const buildPortalAuthQuery = (extra?: Record<string, string>) => {
    const sp = new URLSearchParams()
    const tParam = getRequesterTokenFromUrl()
    if (tParam) sp.set("t", tParam)
    if (typeof window !== "undefined") {
      const urlSp = new URLSearchParams(window.location.search)
      if (urlSp.get("requester") === "1" || urlSp.get("view") === "requester") {
        sp.set("requester", "1")
      }
      const gParam = urlSp.get("guest") || urlSp.get("guestIndex") || urlSp.get("hospede")
      if (gParam) {
        sp.set("guest", gParam)
      }
    }
    if (extra) {
      Object.entries(extra).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") sp.set(k, v)
      })
    }
    const str = sp.toString()
    return str ? `?${str}` : ""
  }

  // Polling em segundo plano para detecção automática de pagamento (/modify-status)
  useEffect(() => {
    if (!modPollingActive || !checkoutData?.pendingId || !modifyModalOpen) return

    const pendingId = checkoutData.pendingId
    const targetModCode =
      modTargetFlat?.code ||
      data?.reservation?.primaryReservationCode ||
      data?.reservation?.code ||
      code
    const portalReloadCode =
      code || data?.reservation?.code || targetModCode
    const statusQs = buildPortalAuthQuery({ pendingId: String(pendingId) })

    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify-status${statusQs}`
        )
        if (!res.ok) return
        const json = await res.json()

        if (json.paid || json.status === "paid" || json.committed) {
          clearInterval(pollInterval)
          setModPollingActive(false)
          setModifySuccessInfo({
            message: json.message || "Pagamento confirmado! As datas da sua estadia foram atualizadas com sucesso.",
            newCheckinDate: json.newCheckinDate || checkoutData.newDates?.checkinDate,
            newCheckoutDate: json.newCheckoutDate || checkoutData.newDates?.checkoutDate,
            newFlatNumber: json.flatNumber || checkoutData.newFlatNumber || modTargetFlat?.flatNumber || data?.reservation?.flatNumber,
            needsReSignature: Boolean(json.needsReSignature),
            reSignatureUrl: json.reSignatureUrl || `/pre-checkin/${encodeURIComponent(targetModCode)}?resign=1`
          })
          setModStep("success")
          fetchPortalData(portalReloadCode, true)
        } else if (json.status === "expired") {
          clearInterval(pollInterval)
          setModPollingActive(false)
          setCheckoutError("O prazo de 30 minutos para pagamento expirou. Por favor, reinicie a alteração.")
        }
      } catch (err) {
        console.warn("[Modify Status Polling] Erro:", err)
      }
    }, 2500)

    return () => clearInterval(pollInterval)
  }, [
    modPollingActive,
    checkoutData?.pendingId,
    modifyModalOpen,
    modTargetFlat?.code,
    modTargetFlat?.flatNumber,
    data?.reservation?.primaryReservationCode,
    data?.reservation?.code,
    code,
  ])


  // Cancelamento Self-Service States
  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [cancelling, setCancelling] = useState(false)

  // Breakfast Repeat & Favorite States
  const [repeatModalOpen, setRepeatModalOpen] = useState(false)
  const [selectedOrderToRepeat, setSelectedOrderToRepeat] = useState<any | null>(null)
  const [repeatDeliveryDate, setRepeatDeliveryDate] = useState("")
  const [repeatDeliveryTime, setRepeatDeliveryTime] = useState("08:00")
  const [isRepeatingOrder, setIsRepeatingOrder] = useState(false)
  const [favoriteTogglingId, setFavoriteTogglingId] = useState<number | null>(null)

  // Previsão de Chegada no Dia do Check-in
  const [selectedArrivalTime, setSelectedArrivalTime] = useState("")
  const [customArrivalTime, setCustomArrivalTime] = useState("")
  const [savingArrival, setSavingArrival] = useState(false)
  const [editingArrival, setEditingArrival] = useState(false)
  const [arrivalSuccessNotice, setArrivalSuccessNotice] = useState(false)
  const [selfCheckinNotice, setSelfCheckinNotice] = useState(false)
  const [selfCheckinPendingMessage, setSelfCheckinPendingMessage] = useState<string | null>(null)
  const [confirmingSelfCheckin, setConfirmingSelfCheckin] = useState(false)
  const [copiedGuestLinkIndex, setCopiedGuestLinkIndex] = useState<number | null>(null)

  const handleSaveEstimatedArrival = async () => {
    const timeVal = selectedArrivalTime || customArrivalTime.trim()
    const targetStayCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!timeVal || !targetStayCode) return
    setSavingArrival(true)
    try {
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetStayCode)}/estimated-arrival`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimatedArrivalTime: timeVal })
      })
      if (res.ok) {
        setArrivalSuccessNotice(true)
        setEditingArrival(false)
        fetchPortalData(code || data?.reservation?.code || targetStayCode, true)
        setTimeout(() => setArrivalSuccessNotice(false), 5000)
      }
    } catch {}
    finally {
      setSavingArrival(false)
    }
  }

  const handleToggleFavorite = async (orderId: number) => {
    try {
      setFavoriteTogglingId(orderId)
      const res = await fetch(`/api/breakfast/orders/${orderId}/favorite`, { method: "POST" })
      if (res.ok) {
        fetchPortalData(code, true)
      }
    } catch {}
    finally {
      setFavoriteTogglingId(null)
    }
  }

  const handleOpenRepeatModal = (order: any) => {
    setSelectedOrderToRepeat(order)
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    setRepeatDeliveryDate(tomorrow.toISOString().substring(0, 10))
    setRepeatDeliveryTime(order.deliveryTime || "08:00")
    setRepeatModalOpen(true)
  }

  const handleConfirmRepeatOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderToRepeat) return
    setIsRepeatingOrder(true)
    try {
      const res = await fetch("/api/breakfast/orders/repeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: selectedOrderToRepeat.id,
          targetDate: repeatDeliveryDate,
          deliveryTime: repeatDeliveryTime
        })
      })
      if (res.ok) {
        setRepeatModalOpen(false)
        fetchPortalData(code, true)
      }
    } catch {}
    finally {
      setIsRepeatingOrder(false)
    }
  }

  const fetchPortalData = async (targetCode = code, silent = false) => {
    const q = (targetCode || "").trim()
    if (!q) {
      setLoading(false)
      return
    }
    try {
      if (!silent) setLoading(true)
      setError(null)
      const qsParams = new URLSearchParams()
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search)
        const tParam = sp.get("t") || sp.get("token")
        if (tParam) {
          qsParams.set("t", tParam.trim())
        }
        if (sp.get("requester") === "1" || sp.get("view") === "requester") {
          qsParams.set("requester", "1")
        }
        const gParam = sp.get("guest") || sp.get("guestIndex") || sp.get("hospede")
        if (gParam) {
          qsParams.set("guest", gParam)
        }
      }
      const qsSuffix = qsParams.toString() ? `?${qsParams.toString()}` : ""
      const reqHeaders: Record<string, string> = {}
      try {
        const guestTok = localStorage.getItem("corpflats_guest_token")
        if (guestTok) reqHeaders.Authorization = `Bearer ${guestTok}`
      } catch {}
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(q)}${qsSuffix}`, {
        credentials: "include",
        headers: reqHeaders,
      })
      if (!res.ok) {
        const err = await res.json()
        setError(err.error || "Reserva não encontrada.")
        return
      }
      const json = await res.json()
      const effectiveCode = json.reservation?.code || q
      if (
        json.isSeparateRequester &&
        !json.reservation?.requesterIsGuest1 &&
        !shouldBypassRequesterAutoRedirect()
      ) {
        const savedReqTok = getRequesterDeviceToken(effectiveCode) || getRequesterDeviceToken(q)
        if (savedReqTok) {
          setLocation(`/solicitante/${encodeURIComponent(effectiveCode)}?t=${encodeURIComponent(savedReqTok)}`, { replace: true })
          return
        }
      }
      setData(json)
      try {
        localStorage.setItem("corpflats_guest_session", effectiveCode)
      } catch {}
      setError(null)
    } catch (e: any) {
      setError(e.message || "Erro ao carregar dados da reserva.")
    } finally {
      setLoading(false)
    }
  }

  // Sincronização inteligente de hóspede ativo (URL query, storage ou correspondência de nome)
  useEffect(() => {
    if (!data?.reservation) return
    const res = data.reservation
    const guests = res.guests
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      const gParam = sp.get("guest") || sp.get("guestIndex") || sp.get("hospede")
      if (gParam && !isNaN(Number(gParam))) {
        setActiveGuestIndex(Number(gParam))
        return
      }
      const targetCode = res.code || code || ""
      const savedIndex = sessionStorage.getItem(`cf_active_guest_${targetCode}`) || 
                         localStorage.getItem(`cf_active_guest_${targetCode}`)
      if (savedIndex && !isNaN(Number(savedIndex))) {
        setActiveGuestIndex(Number(savedIndex))
        return
      }
      if (Array.isArray(guests) && guests.length > 1) {
        const savedName = (localStorage.getItem("corpflats_guest_name") || "").toLowerCase().trim()
        if (savedName) {
          const matched = guests.find((g: any) => {
            const n = (g.name || "").toLowerCase().trim()
            return n && (n === savedName || n.includes(savedName) || savedName.includes(n))
          })
          if (matched && matched.index) {
            setActiveGuestIndex(Number(matched.index))
          }
        }
      }
    }
  }, [data, code])

  useEffect(() => {
    if (rawCode) {
      setCode(rawCode)
      setSearchQuery(rawCode)
      fetchPortalData(rawCode)

      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search)
        if (sp.get("self_checkin") === "pending_release") {
          const reasonParam = sp.get("reason") || ""
          const msg = reasonParam === "future_checkin_date"
            ? "Sua data de check-in ainda não chegou. Lembramos que no dia da chegada nosso check-in oficial é a partir das 14:00, e o check-in antecipado é uma cortesia mediante disponibilidade (não é uma regra fixa)."
            : reasonParam === "before_release_time"
              ? "Recebemos sua sinalização! Lembramos que nosso check-in oficial é a partir das 14:00, e o check-in antecipado é uma cortesia mediante disponibilidade (não é uma regra fixa). Assim que o horário de liberação iniciar, avisaremos você no WhatsApp!"
              : "Recebemos sua sinalização e já priorizamos a preparação do seu flat! Lembramos que nosso check-in oficial é a partir das 14:00 — o check-in antecipado é uma cortesia mediante disponibilidade (não é uma regra fixa, pois dependemos da saída do hóspede anterior e da limpeza completa). Assim que a camareira finalizar, avisaremos você imediatamente no WhatsApp!"
          setSelfCheckinPendingMessage(msg)
        } else if (sp.get("self_checkin") === "success") {
          setSelfCheckinNotice(true)
          setTimeout(() => setSelfCheckinNotice(false), 10000)
        } else if (sp.get("action") === "self_checkin") {
          fetch(`/api/pms/guest-portal/${encodeURIComponent(rawCode)}/self-checkin`, { method: "POST" })
            .then(res => res.json())
            .then(json => {
              if (json?.pendingRelease) {
                setSelfCheckinPendingMessage(
                  json.message ||
                  "Seu flat ainda está em preparação! Lembramos que nosso check-in oficial é a partir das 14:00 e o check-in antecipado é uma cortesia mediante disponibilidade (não é uma regra). Avisaremos você no WhatsApp assim que a camareira finalizar!"
                )
              } else if (json?.success) {
                setSelfCheckinNotice(true)
                setTimeout(() => setSelfCheckinNotice(false), 10000)
              }
              return fetchPortalData(rawCode)
            })
            .catch(() => {})
        }
      }
    } else {
      const spEmpty = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
      const forceSwitch = spEmpty?.get("trocar") === "1" || spEmpty?.get("buscar") === "1"
      if (forceSwitch) {
        try {
          localStorage.removeItem("corpflats_guest_session")
        } catch {}
        setData(null)
        setCode("")
        setSearchQuery("")
        setError(null)
        setLoading(false)
      } else {
        const savedCode = localStorage.getItem("corpflats_guest_session")
        if (savedCode) {
          setLocation(`/minha-reserva/${savedCode}`)
        } else {
          setLoading(false)
        }
      }
    }
  }, [rawCode])

  const handleSwitchReservation = () => {
    try {
      localStorage.removeItem("corpflats_guest_session")
    } catch {}
    setData(null)
    setCode("")
    setSearchQuery("")
    setError(null)
    setLoading(false)
    setLocation("/minha-reserva?trocar=1")
  }

  const combinedRequesterPortals = useMemo(() => {
    const map = new Map<string, any>()
    const serverList = Array.isArray(data?.linkedRequesterPortals) ? data.linkedRequesterPortals : []
    for (const p of serverList) {
      if (!p?.locatorCode || !p?.portalUrl) continue
      map.set(String(p.locatorCode).trim().toUpperCase(), p)
    }
    if (typeof window !== "undefined") {
      try {
        const rawRet = sessionStorage.getItem("cf_requester_portal_return")
        if (rawRet) {
          const parsed = JSON.parse(rawRet)
          const isFresh = Number(parsed?.savedAt || 0) > Date.now() - 12 * 3600 * 1000
          const loc = String(parsed?.locatorCode || "").trim()
          const pUrl = String(parsed?.portalUrl || "").trim()
          if (isFresh && loc && pUrl.startsWith("/solicitante/") && !map.has(loc.toUpperCase())) {
            map.set(loc.toUpperCase(), {
              locatorCode: loc,
              isPackage: Boolean(parsed?.isPackage),
              flatsCount: Number(parsed?.flatsCount || 1),
              portalUrl: pUrl,
              fromReturnHandle: true,
            })
          }
        }
      } catch {}
    }
    return Array.from(map.values())
  }, [data?.linkedRequesterPortals])

  const otherOwnStays = useMemo(
    () => (Array.isArray(data?.otherOwnStays) ? data.otherOwnStays : []),
    [data?.otherOwnStays]
  )

  const hasSavedGuestAccount = useMemo(() => {
    if (typeof window === "undefined") return false
    try {
      return Boolean(localStorage.getItem("corpflats_guest_token") || localStorage.getItem("corpflats_guest_profile"))
    } catch {
      return false
    }
  }, [data])

  const handleConfirmSelfCheckin = async (targetCode?: string) => {
    const resolvedCode =
      targetCode ||
      data?.reservation?.primaryReservationCode ||
      data?.reservation?.code ||
      code
    if (!resolvedCode) return
    try {
      setConfirmingSelfCheckin(true)
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(resolvedCode)}/self-checkin`, { method: "POST" })
      const json = await res.json().catch(() => ({}))
      if (json?.pendingRelease) {
        setSelfCheckinNotice(false)
        setSelfCheckinPendingMessage(
          json.message ||
          "Seu flat ainda está em preparação! Lembramos que nosso check-in oficial é a partir das 14:00 e o check-in antecipado é uma cortesia mediante disponibilidade (não é uma regra). Avisaremos você no WhatsApp assim que a camareira finalizar!"
        )
      } else if (res.ok && json?.success !== false) {
        setSelfCheckinPendingMessage(null)
        setSelfCheckinNotice(true)
      }
      await fetchPortalData(code || data?.reservation?.code || resolvedCode, true)
    } catch {}
    finally {
      setConfirmingSelfCheckin(false)
    }
  }

  const handleClaimEarlyCheckin = async () => {
    const targetStayCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!targetStayCode) return
    try {
      setClaimingEarly(true)
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetStayCode)}/claim-early-checkin`, {
        method: "POST"
      })
      if (res.ok) {
        fetchPortalData(code || data?.reservation?.code || targetStayCode, true)
      }
    } catch {}
    finally {
      setClaimingEarly(false)
    }
  }

  // Abertura do Modal e Inicialização (escopo estritamente individual da estadia)
  const handleOpenModifyModal = () => {
    if (!data?.reservation) return
    const r = data.reservation
    const initTarget = {
      code: String(r.primaryReservationCode || r.code || code || ""),
      flatNumber: String(r.flatNumber || ""),
      checkinDate: String(r.checkinDate || ""),
      checkoutDate: String(r.checkoutDate || ""),
      guestCount: Math.max(1, Number(r.guestCount) || 1),
    }

    setModTargetFlat(initTarget)
    setModStep("preview")
    setModCheckinDate(initTarget.checkinDate)
    setModCheckoutDate(initTarget.checkoutDate)
    setModGuestCount(initTarget.guestCount)
    setModReason("")
    setPreviewData(null)
    setPreviewError(null)
    setCheckoutData(null)
    setCheckoutError(null)
    setModPollingActive(false)
    setModifySuccessInfo(null)
    setModifyModalOpen(true)

    if (initTarget.checkinDate && initTarget.checkoutDate) {
      handleRunPreview(initTarget.checkinDate, initTarget.checkoutDate, initTarget.guestCount, initTarget.code)
    }
  }

  // Executa Simulação no /modify-preview
  const handleRunPreview = async (
    checkin = modCheckinDate,
    checkout = modCheckoutDate,
    guests = modGuestCount,
    overrideFlatCode?: string
  ) => {
    if (!data?.reservation || !checkin || !checkout) return
    const targetModCode =
      overrideFlatCode ||
      modTargetFlat?.code ||
      data.reservation.primaryReservationCode ||
      data.reservation.code ||
      code
    const modAuthQs = buildPortalAuthQuery()

    if (checkout <= checkin) {
      setPreviewError("A data de check-out deve ser posterior à data de check-in.")
      setPreviewData(null)
      return
    }

    setPreviewLoading(true)
    setPreviewError(null)

    try {
      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify-preview${modAuthQs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            newCheckinDate: checkin,
            newCheckoutDate: checkout,
            newGuestCount: guests,
            reason: modReason,
          })
        }
      )

      const json = await res.json()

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
      setPreviewError(err.message || "Erro de conexão com o servidor.")
      setPreviewData(null)
    } finally {
      setPreviewLoading(false)
    }
  }

  // Avançar para Etapa 2 (Checkout com Hold de 30 Minutos)
  const handleProceedToCheckout = async () => {
    if (!data?.reservation || !previewData?.available) return
    const targetModCode =
      modTargetFlat?.code ||
      data.reservation.primaryReservationCode ||
      data.reservation.code ||
      code
    const modAuthQs = buildPortalAuthQuery()

    setCheckoutLoading(true)
    setCheckoutError(null)

    try {
      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify-checkout${modAuthQs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            newCheckinDate: modCheckinDate,
            newCheckoutDate: modCheckoutDate,
            newGuestCount: modGuestCount,
            paymentMethod: modPaymentMethod === "card" ? "credit_card" : "pix",
            reason: modReason,
          })
        }
      )

      const json = await res.json()

      if (!res.ok) {
        setCheckoutError(json.message || json.error || "Erro ao gerar cobrança de alteração.")
      } else {
        setCheckoutData(json)
        setModStep("checkout")
        setModPollingActive(true)
      }
    } catch (err: any) {
      setCheckoutError(err.message || "Erro ao conectar com o servidor.")
    } finally {
      setCheckoutLoading(false)
    }
  }

  // Cancelar Hold Provisório e Restaurar Datas Originais
  const handleCancelHold = async () => {
    if (!data?.reservation || !checkoutData?.pendingId) return
    const targetModCode =
      modTargetFlat?.code ||
      data.reservation.primaryReservationCode ||
      data.reservation.code ||
      code
    const modAuthQs = buildPortalAuthQuery()
    const portalReloadCode = code || data.reservation.code

    setCancellingHold(true)
    try {
      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify-cancel-pending${modAuthQs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pendingId: checkoutData.pendingId,
          })
        }
      )
      if (res.ok) {
        setModPollingActive(false)
        setCheckoutData(null)
        setModifyModalOpen(false)
        fetchPortalData(portalReloadCode, true)
      }
    } catch (err) {
      console.error("Erro ao cancelar hold:", err)
    } finally {
      setCancellingHold(false)
    }
  }

  // Confirmar Alteração com Custo Zero (Sem Pagamento)
  const handleConfirmZeroCostModify = async () => {
    if (!data?.reservation) return
    const targetModCode =
      modTargetFlat?.code ||
      data.reservation.primaryReservationCode ||
      data.reservation.code ||
      code
    const modAuthQs = buildPortalAuthQuery()
    const portalReloadCode = code || data.reservation.code

    setCheckoutLoading(true)
    setPreviewError(null)

    try {
      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(targetModCode)}/modify${modAuthQs}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            newCheckinDate: modCheckinDate,
            newCheckoutDate: modCheckoutDate,
            newGuestCount: modGuestCount,
            reason: modReason,
          })
        }
      )

      const json = await res.json()

      if (res.ok) {
        setModifySuccessInfo({
          message: json.message || "Reserva modificada com sucesso!",
          newCheckinDate: json.newCheckinDate || modCheckinDate,
          newCheckoutDate: json.newCheckoutDate || modCheckoutDate,
          newFlatNumber: json.reservation?.flatNumber || modTargetFlat?.flatNumber || data.reservation.flatNumber,
          needsReSignature: Boolean(json.needsReSignature),
          reSignatureUrl: json.reSignatureUrl || `/pre-checkin/${encodeURIComponent(targetModCode)}?resign=1`
        })
        setModStep("success")
        fetchPortalData(portalReloadCode, true)
      } else {
        setPreviewError(json.error || json.message || "Não foi possível confirmar a alteração.")
      }
    } catch (err: any) {
      setPreviewError(err.message || "Erro de conexão com o servidor.")
    } finally {
      setCheckoutLoading(false)
    }
  }

  // Vehicle & Garage States
  const [portalPlate, setPortalPlate] = useState("")
  const [portalBrand, setPortalBrand] = useState("")
  const [portalModel, setPortalModel] = useState("")
  const [portalColor, setPortalColor] = useState("")
  const [portalCarEditing, setPortalCarEditing] = useState(false)
  const [savingCar, setSavingCar] = useState(false)
  const [portalCarSuccess, setPortalCarSuccess] = useState(false)

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault()
    const targetStayCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!portalPlate.trim() || !targetStayCode) return

    setSavingCar(true)
    try {
      const res = await fetch(`/api/pms/reservations/${encodeURIComponent(targetStayCode)}/vehicle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plate: portalPlate.trim().toUpperCase(),
          brand: portalBrand.trim(),
          model: portalModel.trim(),
          color: portalColor.trim()
        })
      })
      if (res.ok) {
        setPortalCarSuccess(true)
        setPortalCarEditing(false)
        fetchPortalData(code || data?.reservation?.code || targetStayCode, true)
        setTimeout(() => setPortalCarSuccess(false), 5000)
      }
    } catch {}
    finally {
      setSavingCar(false)
    }
  }

  // ── Governança Diária & Enxoval B2B + Não Perturbe Anserve Handlers (M3) ──
  const handleToggleDnd = async (
    newDnd: boolean,
    chosenMode: "today" | "stay" = "today",
    forceAnserveOnlyEndpoint = false
  ) => {
    const targetCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!targetCode) return
    setDndLoading(true)
    setDndSuccessNotice(null)
    const isB2bRes = Boolean(data?.reservation?.isB2b || data?.b2bHousekeeping?.isB2b)
    const endpoint =
      isB2bRes && !forceAnserveOnlyEndpoint
        ? `/api/pms/guest-portal/${encodeURIComponent(targetCode)}/do-not-disturb`
        : `/api/pms/guest-portal/${encodeURIComponent(targetCode)}/anserve-do-not-disturb`
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doNotDisturb: newDnd, mode: chosenMode })
      })
      const json = await res.json()
      if (res.ok) {
        setDndSuccessNotice(json.message || (newDnd ? "Modo Não Perturbe ativado." : "Modo Não Perturbe desativado."))
        await fetchPortalData(code || data?.reservation?.code || targetCode, true)
        setTimeout(() => setDndSuccessNotice(null), 5000)
      } else {
        alert(json.error || "Erro ao atualizar Não Perturbe.")
      }
    } catch {
      alert("Erro de conexão ao atualizar Não Perturbe.")
    } finally {
      setDndLoading(false)
    }
  }

  const handleRequestLinen = async () => {
    const targetCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!targetCode) return
    setRequestingLinen(true)
    setLinenSuccessNotice(null)
    try {
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetCode)}/linen-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: linenRequestType,
          notes: linenRequestNotes
        })
      })
      const json = await res.json()
      if (res.ok) {
        setLinenSuccessNotice(json.message || "Solicitação de troca agendada para amanhã com sucesso! 🎉")
        setLinenRequestNotes("")
        await fetchPortalData(code || data?.reservation?.code || targetCode, true)
        setTimeout(() => setLinenSuccessNotice(null), 6000)
      } else {
        alert(json.error || "Erro ao solicitar troca de enxoval.")
      }
    } catch {
      alert("Erro de conexão ao solicitar troca de enxoval.")
    } finally {
      setRequestingLinen(false)
    }
  }

  const handleCancelLinenRequest = async (requestId: string) => {
    const targetCode = data?.reservation?.primaryReservationCode || data?.reservation?.code || code
    if (!targetCode || !requestId) return
    setCancellingLinenId(requestId)
    try {
      const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(targetCode)}/linen-request/${encodeURIComponent(requestId)}/cancel`, {
        method: "POST"
      })
      const json = await res.json()
      if (res.ok) {
        setLinenSuccessNotice("Solicitação de troca de enxoval cancelada.")
        await fetchPortalData(code || data?.reservation?.code || targetCode, true)
        setTimeout(() => setLinenSuccessNotice(null), 5000)
      } else {
        alert(json.error || "Erro ao cancelar solicitação.")
      }
    } catch {
      alert("Erro de conexão com o servidor.")
    } finally {
      setCancellingLinenId(null)
    }
  }

  const reservation = data?.reservation
  const individualStayCode = String(
    reservation?.primaryReservationCode ||
    data?.packageSummary?.primaryReservationCode ||
    reservation?.code ||
    code ||
    ""
  ).trim()
  const channelLower = String(reservation?.channel || "").toLowerCase()
  const isB2b = Boolean(channelLower === "b2b" || channelLower.includes("b2b") || reservation?.agencyId || reservation?.b2bReservationNumber || reservation?.b2bLocatorRloc)
  const isOta = channelLower.includes("booking") || channelLower.includes("airbnb") || isB2b
  const rawPayMethod = String(reservation?.paymentMethod || "").toLowerCase()
  const isFaturadoBoleto = Boolean(
    reservation?.isFaturadoBoleto ||
    rawPayMethod === "boleto_faturado" ||
    rawPayMethod === "faturado_boleto" ||
    rawPayMethod === "boleto" ||
    rawPayMethod === "faturado_pj" ||
    rawPayMethod === "faturado_b2b"
  )
  const isCardPayment = Boolean(
    rawPayMethod.includes("cartao") ||
    rawPayMethod.includes("cartão") ||
    rawPayMethod.includes("card") ||
    rawPayMethod.includes("credito") ||
    rawPayMethod.includes("crédito") ||
    rawPayMethod.includes("debito") ||
    rawPayMethod.includes("débito") ||
    rawPayMethod.includes("mercadopago") ||
    rawPayMethod.includes("infinite") ||
    (reservation?.mpPaymentId && !reservation?.pixEndToEndId)
  )
  const isDebitCard = rawPayMethod.includes("debito") || rawPayMethod.includes("débito") || rawPayMethod.includes("debit")
  const isCancelled = Boolean(
    reservation?.status === "cancelada" || 
    reservation?.status === "cancelled" || 
    reservation?.status === "CANCELLED" || 
    reservation?.isCancelled
  )
  const isExpiredPreReservation = Boolean(
    reservation?.status === "expirada" ||
    reservation?.isExpiredPreReservation ||
    data?.isExpiredPreReservation
  )
  const hasPartialPendingBalance = Boolean(
    !isB2b &&
    (
      reservation?.pendingStayExtension?.status === "pending_payment" ||
      reservation?.paymentStatus === "sinal_pago" ||
      reservation?.paymentStatus === "parcial" ||
      reservation?.paymentStatus === "pendente" ||
      reservation?.paymentStatus === "aguardando_pix" ||
      reservation?.paymentStatus === "aguardando_cartao" ||
      reservation?.paymentStatus === "aguardando_pagamento"
    ) &&
    Number(reservation?.totalAmount || 0) > 0 &&
    Number(reservation?.paidAmount || 0) < Number(reservation?.totalAmount || 0) - 0.01
  )
  const isPaid = !isCancelled && !isExpiredPreReservation && !hasPartialPendingBalance && Boolean(
    isOta || 
    reservation?.isPaid ||
    reservation?.paymentStatus === "pago_total" || 
    reservation?.paymentStatus === "pago" || 
    (Number(reservation?.paidAmount) >= Number(reservation?.totalAmount) && Number(reservation?.totalAmount) > 0)
  )

  const hasEnteredFlat = Boolean(
    reservation?.guestSelfCheckin ||
    reservation?.actualCheckinAt ||
    reservation?.status === "in_house" ||
    (reservation?.status === "checkin" && reservation?.guestSelfCheckin)
  )

  const guestsList: any[] = useMemo(() => {
    if (Array.isArray(reservation?.guests) && reservation.guests.length > 0) {
      return reservation.guests
    }
    if (reservation?.guestName) {
      return [
        {
          index: 1,
          name: reservation.guestName,
          phone: reservation.guestPhone || "",
          email: reservation.guestEmail || "",
          hasCompletedCheckin: Boolean(reservation.fnhrCompleted || reservation.preCheckinCompleted)
        }
      ]
    }
    return []
  }, [reservation])

  const currentGuest = useMemo(() => {
    return guestsList.find((g: any) => Number(g.index) === Number(activeGuestIndex)) 
      || guestsList[activeGuestIndex - 1] 
      || guestsList[0] 
      || {}
  }, [guestsList, activeGuestIndex])

  const isCurrentGuestTitular = Number(currentGuest?.index || activeGuestIndex) === 1

  const isCollectAtCheckin = Boolean((reservation as any)?.collectAtCheckin)

  const isPreReservaUnpaid = !isPaid && Boolean(
    reservation?.status === "pre_reserva" ||
    reservation?.status === "pendente" ||
    data?.preCheckinBlocked
  )

  const isConfirmedUnpaid = Boolean(
    !isCancelled &&
    !isExpiredPreReservation &&
    !isPaid &&
    !isFaturadoBoleto &&
    !isPreReservaUnpaid
  )

  // Avaliação estritamente individual e coletiva da re-assinatura (apenas quando não é pré-reserva não paga, a estadia ainda está ativa e houve assinatura nesta reserva)
  const isStayAlreadyClosed = Boolean(
    reservation?.checkoutDone ||
    reservation?.earlyCheckout ||
    reservation?.status === "completed" ||
    reservation?.status === "checked_out" ||
    reservation?.status === "cancelada" ||
    reservation?.status === "cancelled"
  )

  const isBareB2bCredWithoutSig = Boolean(
    (reservation?.b2bCredentialCompletedAt || (reservation as any)?.credentialStatus === "completed") &&
    !reservation?.fnhrCompleted &&
    !reservation?.checkedInAt &&
    !reservation?.fnrhSignedAt &&
    !reservation?.fnrhDocumentUuid &&
    !reservation?.fnrhPdfUrl &&
    !(reservation as any)?.previousCheckinSignedAt &&
    !(Array.isArray(guestsList) && guestsList.some((g: any) => Boolean(
      g?.checkinCompletedAt ||
      g?.fnrhSignedAt ||
      g?.fnrhDocumentUuid ||
      g?.fnrhPdfUrl ||
      g?.previousCheckinSignedAt
    )))
  )

  const hasEverDoneCheckin = !isBareB2bCredWithoutSig && Boolean(
    reservation?.hasPreCheckin ||
    reservation?.hadCompletedCheckinBefore ||
    (reservation as any)?.previousCheckinSignedAt ||
    reservation?.fnhrCompleted ||
    reservation?.preCheckinCompleted ||
    reservation?.checkedInAt ||
    reservation?.fnrhSignedAt ||
    reservation?.fnrhDocumentUuid ||
    (Array.isArray(guestsList) && guestsList.some((g: any) => Boolean(
      g?.hasCompletedCheckin ||
      g?.hadCompletedCheckinBefore ||
      g?.previousCheckinSignedAt ||
      g?.checkinCompletedAt ||
      g?.fnrhSignedAt ||
      g?.fnrhDocumentUuid
    )))
  )

  const reservationNeedsReSignature = !isPreReservaUnpaid && !isStayAlreadyClosed && hasEverDoneCheckin && Boolean(
    reservation?.needsReSignature ||
    (Array.isArray(guestsList) && guestsList.some((g: any) => Boolean(g.needsReSignature)))
  )

  const hasPerGuestReSigInfo = Array.isArray(guestsList) && guestsList.some((g: any) => g && typeof g.needsReSignature === "boolean")
  const currentGuestNeedsReSignature = !isPreReservaUnpaid && !isStayAlreadyClosed && hasEverDoneCheckin && Boolean(
    currentGuest?.needsReSignature !== undefined
      ? currentGuest.needsReSignature
      : (!hasPerGuestReSigInfo && Number(activeGuestIndex) === 1 && reservationNeedsReSignature && !currentGuest?.hasCompletedCheckin)
  )

  // Status de re-assinatura por grupo de ocupantes
  const pendingReSignGuests = useMemo(() => {
    if (isPreReservaUnpaid || isStayAlreadyClosed || !hasEverDoneCheckin) return []
    return guestsList.filter((g: any) => Boolean(g.needsReSignature))
  }, [guestsList, isPreReservaUnpaid, isStayAlreadyClosed, hasEverDoneCheckin])

  const completedReSignGuests = useMemo(() => {
    return guestsList.filter((g: any) => Boolean(g.hasCompletedCheckin && !g.needsReSignature))
  }, [guestsList])

  const otherPendingReSignGuests = useMemo(() => {
    if (isPreReservaUnpaid || isStayAlreadyClosed || !hasEverDoneCheckin) return []
    return guestsList.filter((g: any) => Number(g.index) !== Number(activeGuestIndex) && Boolean(g.needsReSignature))
  }, [guestsList, activeGuestIndex, isPreReservaUnpaid, isStayAlreadyClosed, hasEverDoneCheckin])

  const activeMinibarOrders = useMemo(() => {
    if (!Array.isArray(data?.minibarOrders)) return []
    return data.minibarOrders.filter((o: any) => o && o.paymentStatus !== "cancelado")
  }, [data?.minibarOrders])

  const portalFinancialSummary = useMemo(() => {
    const isCompanionView =
      activeGuestIndex > 1 ||
      (typeof window !== "undefined" &&
        ["2", "3"].includes(
          String(
            new URLSearchParams(window.location.search).get("guest") ||
              new URLSearchParams(window.location.search).get("guestIndex") ||
              new URLSearchParams(window.location.search).get("hospede") ||
              ""
          ).trim()
        ))
    const isRequesterView =
      !isCompanionView &&
      !isB2b &&
      Boolean(data?.isRequesterView && !data?.hideFinancialForGuest)
    const hideFinancial = Boolean(
      isB2b ||
      isCompanionView ||
      data?.hideFinancialForGuest ||
      (!isRequesterView &&
        (reservation?.hideFinancialForGuest ||
          reservation?.nfHideFromGuest))
    )
    const pkgSum = null as any
    const dailyRatesArr = (reservation as any)?.dailyRates
    const ratesSub = pkgSum
      ? 0
      : (Array.isArray(dailyRatesArr) && dailyRatesArr.length > 0
          ? dailyRatesArr.reduce((acc: number, d: any) => acc + (Number(d?.rate ?? d?.amount) || 0), 0)
          : 0)
    const chargesArr = (reservation as any)?.charges
    const chargesSub = pkgSum
      ? 0
      : (Array.isArray(chargesArr) && chargesArr.length > 0
          ? chargesArr.reduce((acc: number, c: any) => acc + (Number(c?.amount) || 0), 0)
          : (Number((reservation as any)?.cleaningFee) || 0))
    const rawTot = pkgSum ? Number(pkgSum.totalAmount) || 0 : (Number(reservation?.totalAmount) || 0)
    const resolvedTot = (!pkgSum && !(reservation as any)?.earlyCheckout && chargesSub > 0 && ratesSub > 0 && Math.abs(rawTot - ratesSub) < 0.05)
      ? Math.round((ratesSub + chargesSub) * 100) / 100
      : rawTot
    const totAmt = hideFinancial ? 0 : resolvedTot
    const rawPaid = hideFinancial ? 0 : (pkgSum ? Number(pkgSum.paidAmount) || 0 : (Number(reservation?.paidAmount) || 0))
    const hasAmt = totAmt > 0 || (!isOta && rawPaid > 0)
    const paidAmt = isPaid ? (totAmt > 0 ? totAmt : (isOta ? 0 : rawPaid)) : rawPaid
    const pendingAmt = Math.max(0, totAmt - paidAmt)
    const cardPricingSource: any = pkgSum || reservation
    const computedCardPricing = resolveReservationCardPricing(cardPricingSource, {
      totalAmount: totAmt,
      paidAmount: paidAmt,
      pendingAmount: pendingAmt,
    })
    const canUseServerCardValues = Boolean(pkgSum || totAmt === rawTot)
    const cardTot = hideFinancial
      ? 0
      : (canUseServerCardValues && Number(cardPricingSource?.cardTotalAmount) > 0
          ? Number(cardPricingSource.cardTotalAmount)
          : computedCardPricing.cardTotalAmount)
    const cardPend = hideFinancial
      ? 0
      : (canUseServerCardValues && cardPricingSource?.cardPendingAmount !== undefined && cardPricingSource?.cardPendingAmount !== null
          ? Number(cardPricingSource.cardPendingAmount)
          : computedCardPricing.cardPendingAmount)
    const hasPixDiscount = hideFinancial
      ? false
      : (canUseServerCardValues && typeof cardPricingSource?.hasPixDiscount === "boolean"
          ? cardPricingSource.hasPixDiscount
          : computedCardPricing.hasPixDiscount)
    const isStandardMarkup = hideFinancial
      ? true
      : (canUseServerCardValues && typeof cardPricingSource?.isStandardMarkup === "boolean"
          ? cardPricingSource.isStandardMarkup
          : computedCardPricing.isStandardMarkup)

    const packages: StayPackageGroup[] = pkgSum
      ? pkgSum.items
          .filter((it: any) => it && !it.isCancelled)
          .map((it: any, idx: number) => {
            const itNights = it.checkinDate && it.checkoutDate
              ? Math.max(1, differenceInDays(parseISO(it.checkoutDate), parseISO(it.checkinDate)))
              : 1
            const chLbl = formatChannelName(reservation?.channel || "direto")
            return {
              id: `pkg_flat_${it.id || idx}`,
              title: `Flat ${it.flatNumber} (${it.code}) • ${it.guestCount || 1} pax • ${it.includeBreakfast ? "Com Café" : "Sem Café"}`,
              channel: reservation?.channel || "direto",
              channelLabel: chLbl,
              startDate: it.checkinDate || reservation?.checkinDate || "",
              endDate: it.checkoutDate || reservation?.checkoutDate || "",
              nightsCount: itNights,
              ratesSum: Number(it.totalAmount) || 0,
              charges: [],
              chargesSum: 0,
              chargesDescription: "",
              totalAmount: Number(it.totalAmount) || 0,
              rates: [],
              isExtra: false
            }
          })
      : (reservation
          ? computeStayPackages(
              dailyRatesArr,
              chargesArr,
              (reservation as any)?.cleaningFee,
              reservation?.channel,
              reservation?.checkinDate,
              reservation?.checkoutDate,
              totAmt
            )
          : [])

    const rawPayments = (reservation as any)?.payments
    const payments = pkgSum
      ? [
          {
            id: `pay_pkg_unified_${pkgSum.packageCode}`,
            amount: paidAmt,
            method: pkgSum.paymentMethod || reservation?.paymentMethod || "pix",
            date: reservation?.paidAt || "",
            endToEndId: reservation?.pixEndToEndId,
            txId: pkgSum.pixTxId || reservation?.pixTxId,
            mpPaymentId: reservation?.mpPaymentId,
            notes: `Pagamento Único Consolidado — Pacote ${pkgSum.packageCode} (${pkgSum.activeFlatsCount} Flats)`
          }
        ]
      : (Array.isArray(rawPayments) && rawPayments.length > 0
          ? rawPayments
          : (() => {
              const fallbackMethod = String(reservation?.paymentMethod || reservation?.channel || "").toLowerCase()
              const isFallbackOta = fallbackMethod === "booking" || fallbackMethod === "airbnb"
              return [
                {
                  id: "pay_fallback",
                  amount: paidAmt,
                  method: reservation?.paymentMethod || reservation?.channel,
                  date: reservation?.paidAt || "",
                  endToEndId: isFallbackOta ? undefined : reservation?.pixEndToEndId,
                  txId: isFallbackOta ? undefined : reservation?.pixTxId,
                  mpPaymentId: isFallbackOta ? undefined : reservation?.mpPaymentId,
                  notes: "Pagamento integral"
                }
              ]
            })())

    return {
      isRequesterPortalView: isRequesterView,
      hideFinancialForGuest: hideFinancial,
      ratesSubtotalInPortal: ratesSub,
      chargesSubtotalInPortal: chargesSub,
      rawTotalInPortal: rawTot,
      resolvedTotalInPortal: resolvedTot,
      totalAmount: totAmt,
      rawPaidAmount: rawPaid,
      hasAmount: hasAmt,
      paidAmount: paidAmt,
      pendingAmount: pendingAmt,
      cardTotalAmount: cardTot,
      cardPendingAmount: cardPend,
      hasPixDiscount,
      isStandardMarkup,
      stayPackages: packages,
      resolvedPayments: payments,
    }
  }, [data?.hideFinancialForGuest, data?.isRequesterView, data?.isPackageView, data?.packageSummary, activeGuestIndex, reservation, isB2b, isOta, isPaid])

  // Preserva needsReSignature apontando para a obrigação do hóspede atual
  const needsReSignature = currentGuestNeedsReSignature

  const reSignatureReason = reservation?.reSignatureReason || 
    "Sua reserva teve as datas ou acomodação alteradas. É obrigatório assinar a declaração atualizada para liberar o acesso ao condomínio."

  const isCurrentGuestPreCheckinDone = !currentGuestNeedsReSignature && Boolean(
    currentGuest?.hasCompletedCheckin ||
    currentGuest?.status === "CHECKED_IN" ||
    currentGuest?.fnrhSignedAt ||
    (guestsList.length === 1 && (
      reservation?.fnhrCompleted ||
      reservation?.preCheckinCompleted ||
      reservation?.hasPreCheckin
    ))
  )

  const isPreCheckinDone = guestsList.length > 1
    ? isCurrentGuestPreCheckinDone
    : (!currentGuestNeedsReSignature && Boolean(
        data?.preCheckinStatus?.completed ||
        data?.preCheckinStatus?.isFullyCompleted ||
        reservation?.fnhrCompleted ||
        reservation?.preCheckinCompleted ||
        reservation?.hasPreCheckin ||
        (Array.isArray(reservation?.guests) && reservation.guests.length > 0 && reservation.guests.some((g: any) => g.hasCompletedCheckin))
      ))

  const getCheckinPath = (readonly = false, targetIdx?: number) => {
    const c = individualStayCode || code || reservation?.code || ""
    const idx = targetIdx ?? activeGuestIndex
    const targetG = guestsList.find((g: any) => Number(g.index) === Number(idx)) || (idx === 1 ? currentGuest : null)
    const targetNeedsResign = targetG?.needsReSignature !== undefined
      ? Boolean(targetG.needsReSignature)
      : (!hasPerGuestReSigInfo && Number(idx) === 1 && Boolean(reservationNeedsReSignature) && !targetG?.hasCompletedCheckin)
    const gParam = idx > 1 ? `guest=${idx}` : ""
    const roParam = readonly ? "readonly=true" : ""
    const resignParam = targetNeedsResign ? "resign=1" : ""
    const parts = [gParam, roParam, resignParam].filter(Boolean).join("&")
    return `/pre-checkin/${encodeURIComponent(c)}${parts ? `?${parts}` : ""}`
  }

  // Polling automático de status de pagamento a cada 6 segundos quando pendente
  useEffect(() => {
    if (!reservation?.code || portalFinancialSummary.hideFinancialForGuest || isPaid || isFaturadoBoleto || isCancelled || isExpiredPreReservation) return
    const interval = setInterval(async () => {
      try {
        const pollQs = buildPortalAuthQuery()
        const res = await fetch(`/api/pms/reservations/${encodeURIComponent(reservation.code)}/payment-status${pollQs}`)
        if (res.ok) {
          const json = await res.json()
          if (json.isExpiredPreReservation || json.status === "expirada") {
            setData((prev: any) => prev ? ({
              ...prev,
              isExpiredPreReservation: true,
              packageSummary: json.packageSummary ?? prev.packageSummary,
              reservation: {
                ...prev.reservation,
                status: "expirada",
                isExpiredPreReservation: true,
                expiredAt: json.expiredAt || new Date().toISOString(),
                pixCopiaECola: null,
                mpInitPoint: null
              }
            }) : null)
            return
          }
          if (json.stayExtensionExpired) {
            setData((prev: any) => prev ? ({
              ...prev,
              packageSummary: json.packageSummary ?? prev.packageSummary,
              reservation: {
                ...prev.reservation,
                checkinDate: json.checkinDate || prev.reservation.checkinDate,
                checkoutDate: json.checkoutDate || prev.reservation.checkoutDate,
                dailyRates: Array.isArray(json.dailyRates) ? json.dailyRates : prev.reservation.dailyRates,
                paymentStatus: "pago_total",
                paidAmount: json.paidAmount ?? prev.reservation.paidAmount,
                totalAmount: json.totalAmount ?? prev.reservation.totalAmount,
                pendingStayExtension: null,
                expiredStayExtension: json.expiredStayExtension || prev.reservation.expiredStayExtension || null,
                pixCopiaECola: null,
                mpInitPoint: null
              }
            }) : null)
            return
          }
          if (json.paid) {
            setPaymentSuccessNotice(true)
            setData((prev: any) => prev ? ({
              ...prev,
              preCheckinBlocked: false,
              packageSummary: json.packageSummary ?? prev.packageSummary,
              reservation: {
                ...prev.reservation,
                status:
                  prev.reservation.status === "pre_reserva" || prev.reservation.status === "pendente"
                    ? "confirmada"
                    : prev.reservation.status,
                isPaid: true,
                checkinDate: json.checkinDate || prev.reservation.checkinDate,
                checkoutDate: json.checkoutDate || prev.reservation.checkoutDate,
                dailyRates: Array.isArray(json.dailyRates) ? json.dailyRates : prev.reservation.dailyRates,
                paymentStatus: "pago_total",
                paymentMethod: json.paymentMethod || (json.mpPaymentId ? "cartao_credito" : prev.reservation.paymentMethod),
                paidAmount: json.paidAmount ?? prev.reservation.totalAmount,
                totalAmount: json.totalAmount || prev.reservation.totalAmount,
                paidAt: json.paidAt || prev.reservation.paidAt || new Date().toISOString(),
                pendingStayExtension: null,
                expiredStayExtension: null,
                pixCopiaECola: null,
                mpInitPoint: null,
                pixTxId: (json.paymentMethod === "cartao_credito" || json.mpPaymentId) ? null : (json.pixTxId || prev.reservation.pixTxId),
                pixEndToEndId: json.pixEndToEndId || prev.reservation.pixEndToEndId,
                mpPaymentId: json.mpPaymentId || prev.reservation.mpPaymentId
              }
            }) : null)
            fetchPortalData(code || reservation.code, true)
          } else if (json.pixCopiaECola || json.totalAmount || json.pendingStayExtension || json.packageSummary) {
            setData((prev: any) => {
              if (!prev?.reservation) return prev
              if (
                prev.reservation.pixCopiaECola === json.pixCopiaECola &&
                Number(prev.reservation.totalAmount) === Number(json.totalAmount) &&
                Number(prev.reservation.cardTotalAmount || 0) === Number(json.cardTotalAmount ?? prev.reservation.cardTotalAmount ?? 0) &&
                Number(prev.reservation.cardPendingAmount || 0) === Number(json.cardPendingAmount ?? prev.reservation.cardPendingAmount ?? 0) &&
                String(prev.reservation.cardPricingMode || "auto") === String(json.cardPricingMode ?? prev.reservation.cardPricingMode ?? "auto") &&
                prev.reservation.mpInitPoint === json.mpInitPoint &&
                prev.reservation.pendingStayExtension?.expiresAt === json.pendingStayExtension?.expiresAt &&
                prev.packageSummary?.activeFlatsCount === json.packageSummary?.activeFlatsCount &&
                prev.packageSummary?.pendingAmount === json.packageSummary?.pendingAmount &&
                prev.packageSummary?.cardPendingAmount === json.packageSummary?.cardPendingAmount &&
                prev.packageSummary?.cardPricingMode === json.packageSummary?.cardPricingMode &&
                prev.packageSummary?.isPaid === json.packageSummary?.isPaid
              ) {
                return prev
              }
              return {
                ...prev,
                packageSummary: json.packageSummary ?? prev.packageSummary,
                reservation: {
                  ...prev.reservation,
                  checkinDate: json.checkinDate || prev.reservation.checkinDate,
                  checkoutDate: json.checkoutDate || prev.reservation.checkoutDate,
                  dailyRates: Array.isArray(json.dailyRates) ? json.dailyRates : prev.reservation.dailyRates,
                  pendingStayExtension: json.pendingStayExtension !== undefined ? json.pendingStayExtension : prev.reservation.pendingStayExtension,
                  totalAmount: json.totalAmount ?? prev.reservation.totalAmount,
                  cardPricingMode: json.cardPricingMode ?? prev.reservation.cardPricingMode,
                  customCardAmount: json.customCardAmount !== undefined ? json.customCardAmount : prev.reservation.customCardAmount,
                  hasPixDiscount: typeof json.hasPixDiscount === "boolean" ? json.hasPixDiscount : prev.reservation.hasPixDiscount,
                  isStandardMarkup: typeof json.isStandardMarkup === "boolean" ? json.isStandardMarkup : prev.reservation.isStandardMarkup,
                  cardTotalAmount: json.cardTotalAmount ?? prev.reservation.cardTotalAmount,
                  cardPendingAmount: json.cardPendingAmount ?? prev.reservation.cardPendingAmount,
                  pixCopiaECola: json.pixCopiaECola ?? prev.reservation.pixCopiaECola,
                  pixTxId: json.pixTxId ?? prev.reservation.pixTxId,
                  mpInitPoint: json.mpInitPoint !== undefined ? json.mpInitPoint : prev.reservation.mpInitPoint,
                  mpPreferenceId: json.mpPreferenceId !== undefined ? json.mpPreferenceId : prev.reservation.mpPreferenceId
                }
              }
            })
          }
        }
      } catch {}
    }, 6000)
    return () => clearInterval(interval)
  }, [code, reservation?.code, portalFinancialSummary.hideFinancialForGuest, portalFinancialSummary.isRequesterPortalView, isPaid, isFaturadoBoleto, isCancelled, isExpiredPreReservation])

  useEffect(() => {
    if (isCardPayment) {
      setPaymentMethodTab("card")
    } else {
      setPaymentMethodTab("pix")
    }
  }, [isCardPayment])

  useEffect(() => {
    if (reservation?.pixCopiaECola && typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get("action") === "copiar_pix" || sp.get("action") === "pix" || sp.get("pix") === "1" || window.location.hash === "#pix") {
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(reservation.pixCopiaECola)
            .then(() => {
              setCopiedPix(true)
              setTimeout(() => setCopiedPix(false), 4000)
            })
            .catch(() => {})
        }
        setTimeout(() => {
          const pixEl = document.getElementById("secao-pix-pagamento")
          if (pixEl) {
            pixEl.scrollIntoView({ behavior: "smooth", block: "center" })
          }
        }, 300)
      }
    }
  }, [reservation?.pixCopiaECola])

  if (loading) {
    return <CorpFlatsSplashScreen label="Carregando detalhes da sua reserva..." />
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white pb-16">
        {/* Header Clean CorpFlats */}
        <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
            <div 
              onClick={() => setLocation("/reservar")}
              className="flex items-center gap-2.5 cursor-pointer hover:opacity-90 transition-opacity shrink-0"
              translate="no"
            >
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
              <CorpFlatsWordmark className="text-base sm:text-lg text-[#0F3D4C]" />
            </div>

            <a
              href="https://wa.me/5522997124021?text=Ol%C3%A1!%20Gostaria%20de%20ajuda%20para%20localizar%20minha%20reserva."
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-2xs shrink-0"
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              <span>WhatsApp<span className="hidden sm:inline"> Administração</span></span>
            </a>
          </div>
        </nav>

        {/* Content */}
        <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 max-w-md mx-auto w-full">
          <Card className="w-full bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 shadow-xl shadow-[#091E26]/8 space-y-6">
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center mx-auto shadow-md">
                <KeyRound className="w-7 h-7" />
              </div>
              <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
                Área do Hóspede • Edifício Soho
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#091E26] tracking-tight">
                Consultar Minha Reserva
              </h1>
              <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                Acesse chave de entrada, Wi-Fi, Café da Manhã, Frigobar e garagem com rapidez.
              </p>
            </div>

            {error && (
              <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200/90 text-rose-800 flex items-start gap-3 text-xs leading-relaxed text-left">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-bold text-rose-900">Reserva não localizada</strong>
                  <span>{error}</span>
                </div>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                const q = searchQuery.trim()
                if (!q) return
                setLocation(`/minha-reserva/${encodeURIComponent(q)}`)
                fetchPortalData(q)
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5 text-left">
                <Label htmlFor="searchQuery" className="text-xs font-bold text-[#091E26]">
                  Localizador da Reserva, CPF ou WhatsApp:
                </Label>
                <div className="relative">
                  <Input
                    id="searchQuery"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Ex: RES-211-0045, CPF ou 22997124021"
                    className="pl-10 h-12 text-xs sm:text-sm rounded-xl bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] font-bold focus-visible:ring-[#0F3D4C]"
                    autoFocus
                  />
                  <Search className="w-4 h-4 text-[#8C6D32] absolute left-3.5 top-4" />
                </div>
              </div>

              <Button
                type="submit"
                disabled={!searchQuery.trim()}
                className="w-full h-12 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm rounded-xl shadow-md gap-2"
              >
                <Search className="w-4 h-4 text-[#E5C98B]" />
                <span>Localizar Minha Reserva</span>
              </Button>
            </form>

            <div className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setLocation("/minha-conta")}
                className="w-full min-h-11 rounded-xl border-[#C5A059]/60 bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] font-bold text-xs gap-2"
              >
                <User className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                <span>Tem mais de uma reserva ou pacote? Acessar Minha Conta</span>
              </Button>
            </div>

            <div className="pt-4 border-t border-[#EFEAE2] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setLocation("/reservar")}
                className="text-[#5B6673] hover:text-[#091E26] text-xs font-semibold p-0 h-auto"
              >
                ← Fazer uma nova reserva
              </Button>

              <a
                href="https://wa.me/5522997124021?text=Ol%C3%A1!%20Preciso%20de%20ajuda%20para%20encontrar%20minha%20reserva%20na%20CorpFlats."
                target="_blank"
                rel="noreferrer"
                className="text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1 text-xs"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Falar com a Administração</span>
              </a>
            </div>
          </Card>
        </div>
      </div>
    )
  }

  const { isFlatClean, isMinibarInspected, isMinibarPendingForEarlyCheckin, isFlatReady, flatCleaningStatus, canDoEarlyCheckin, hasEarlyCheckinBenefit, canClaimFreeEarlyCheckin, breakfastOrder, preCheckinStatus, termsAndRules, adminWhatsApp } = data
  const isActivelyCleaning = flatCleaningStatus === "cleaning_now"

  const currentHour = data?.currentHour ?? data?.brasilia?.hour ?? (typeof window !== "undefined" ? new Date().getHours() : 14)
  const isPastOrExact14h = Boolean(data?.isPastOrExact14h ?? (currentHour >= 14))
  const isMinibarPendingEarly = Boolean(isMinibarPendingForEarlyCheckin && !isPastOrExact14h)
  const isFlatReadyEffective = Boolean(
    isFlatReady !== undefined ? isFlatReady : (isFlatClean && (isPastOrExact14h || !isMinibarPendingEarly))
  )
  const canConfirmSelfCheckin = Boolean(
    data?.canConfirmSelfCheckin !== undefined
      ? data.canConfirmSelfCheckin
      : (data?.isCheckinToday && isFlatReadyEffective && (canDoEarlyCheckin || isPastOrExact14h))
  )

  const checkinFormatted = reservation.checkinDate ? format(parseISO(reservation.checkinDate), "dd 'de' MMMM 'de' yyyy", { locale: ptBR }) : ""
  const checkoutFormatted = reservation.checkoutDate ? format(parseISO(reservation.checkoutDate), "dd 'de' MMMM 'de' yyyy", { locale: ptBR }) : ""
  const nights = reservation.checkinDate && reservation.checkoutDate ? Math.max(1, differenceInDays(parseISO(reservation.checkoutDate), parseISO(reservation.checkinDate))) : 1
  const guestCountDisplay = Math.max(1, Number(reservation.guestCount || reservation.adults) || 1)
  const guestCountLabel = `${guestCountDisplay} ${guestCountDisplay === 1 ? "pessoa" : "pessoas"}`
  const bedConfigLabel = resolvePortalBedConfigLabel(reservation)

  const guestName = (currentGuest?.name && !currentGuest.name.startsWith("Hóspede ") 
    ? currentGuest.name 
    : (isCurrentGuestTitular ? (reservation.guestName || currentGuest?.name || "Hóspede") : (currentGuest?.name || `Hóspede ${activeGuestIndex}`)))
  const rawAdminPhone = (adminWhatsApp || "5522997124021").replace(/\D/g, "")
  const finalWaNumber = rawAdminPhone.length === 10 || rawAdminPhone.length === 11 ? `55${rawAdminPhone}` : rawAdminPhone
  const whatsappUrl = `https://wa.me/${finalWaNumber}?text=${encodeURIComponent(`Olá! Tenho uma reserva (${reservation.code}) no Flat ${reservation.flatNumber} e gostaria de tirar uma dúvida.`)}`
  const accessCode = isCancelled ? "" : (reservation.doorPassword || reservation.accessCode || "")
  const hasBreakfast = reservation.includeBreakfast !== undefined
    ? Boolean(reservation.includeBreakfast)
    : (data.hasBreakfast !== undefined ? Boolean(data.hasBreakfast) : Boolean(reservation.hasBreakfast))

  const handleCopyKey = () => {
    if (!accessCode) return
    navigator.clipboard.writeText(accessCode)
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2500)
  }

  const wifiNetwork = `apto${reservation.flatNumber || ""}`
  const wifiPassword = "1234567890123"

  const handleCopyWifi = () => {
    navigator.clipboard.writeText(wifiPassword)
    setCopiedWifi(true)
    setTimeout(() => setCopiedWifi(false), 2500)
  }

  const handleCopySsid = () => {
    navigator.clipboard.writeText(wifiNetwork)
    setCopiedSsid(true)
    setTimeout(() => setCopiedSsid(false), 2500)
  }

  const requesterName = data?.requesterName || reservation?.requesterName || null
  const computeCardAmount = (pixAmt: number) => Math.round((Number(pixAmt) || 0) * 1.05 * 100) / 100
  const {
    isRequesterPortalView,
    hideFinancialForGuest,
    ratesSubtotalInPortal,
    chargesSubtotalInPortal,
    rawTotalInPortal,
    resolvedTotalInPortal,
    totalAmount,
    rawPaidAmount,
    hasAmount,
    paidAmount,
    pendingAmount,
    cardTotalAmount,
    cardPendingAmount,
    hasPixDiscount,
    isStandardMarkup,
    stayPackages,
    resolvedPayments,
  } = portalFinancialSummary

  const handleCopyPix = () => {
    if (!reservation.pixCopiaECola) return
    navigator.clipboard.writeText(reservation.pixCopiaECola)
    setCopiedPix(true)
    setTimeout(() => setCopiedPix(false), 3500)
  }

  const handleCopyCafeLink = () => {
    const url = `${window.location.origin}/minha-reserva/${encodeURIComponent(individualStayCode)}/cafe`
    navigator.clipboard.writeText(url)
    setCopiedCafeLink(true)
    setTimeout(() => setCopiedCafeLink(false), 2500)
  }

  const pkgReceiptSummary: any = null
  const pkgActiveReceiptItems: any[] = []
  const receiptLocatorCode = reservation.code
  const receiptHolderLabel = "Hóspede Titular"
  const receiptHolderName = guestName
  const receiptHolderDoc = reservation.guestDocument || ""
  const receiptHolderPhone = reservation.guestPhone || ""
  const receiptUnitsLabel = `Apartamento ${reservation.flatNumber} (${reservation.roomCategory || "Studio Executivo"})`

  const handleCopyReceipt = () => {
    const packages = stayPackages
    const paymentsList = resolvedPayments

    const textLines = [
      `📄 RECIBO DE PAGAMENTO • CORPFLATS HOSPEDAGEM`,
      `Localizador: ${receiptLocatorCode}`,
      `${receiptHolderLabel}: ${receiptHolderName}`,
      receiptHolderDoc ? `CPF / CNPJ: ${receiptHolderDoc}` : "",
      receiptHolderPhone ? `Telefone / WhatsApp: ${formatPhoneDisplay(receiptHolderPhone)}` : "",
      `Acomodação: ${receiptUnitsLabel}`,
      `Hóspedes: ${guestCountLabel} • Configuração de Cama: ${bedConfigLabel}`,
      pkgActiveReceiptItems.length > 1
        ? `Quantidade de Unidades: ${pkgActiveReceiptItems.length} flats confirmados`
        : `Período Contratado: ${checkinFormatted} até ${checkoutFormatted} (${nights} diária${nights > 1 ? "s" : ""})`,
      "",
      `📋 COMPOSIÇÃO DOS SERVIÇOS & DIÁRIAS:`
    ]

    packages.forEach(pkg => {
      const chargeDesc = pkg.chargesSum > 0 ? ` + ${pkg.chargesDescription || "Taxa de Limpeza"} (R$ ${pkg.chargesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })})` : ""
      textLines.push(`• ${pkg.title}: ${pkg.nightsCount} diária${pkg.nightsCount > 1 ? "s" : ""} (${formatDate(pkg.startDate)} a ${formatDate(pkg.endDate)} — R$ ${pkg.ratesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}${chargeDesc}) = R$ ${pkg.totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)
    })

    if (!pkgReceiptSummary && Array.isArray((reservation as any)?.dailyRates) && (reservation as any).dailyRates.length > 0) {
      textLines.push("")
      textLines.push(`🗓️ DETALHAMENTO DIA A DIA DAS DIÁRIAS & TAXAS:`)
      ;(reservation as any).dailyRates.forEach((dr: any) => {
        const chLabel = formatChannelName(dr.channel)
        const note = dr.notes ? ` (${dr.notes})` : ""
        textLines.push(`• ${formatDate(dr.date)}: R$ ${Number(dr.rate || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} • ${chLabel}${note}`)
      })
      if (Array.isArray((reservation as any)?.charges) && (reservation as any).charges.length > 0) {
        ;(reservation as any).charges.forEach((c: any) => {
          textLines.push(`• ${c.title || "Taxa"}: R$ ${Number(c.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)
        })
      } else if (Number((reservation as any)?.cleaningFee) > 0) {
        textLines.push(`• Taxa de Limpeza: R$ ${Number((reservation as any).cleaningFee).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)
      }
    }

    textLines.push("")
    textLines.push(`💳 DETALHAMENTO FINANCEIRO & LIQUIDAÇÃO:`)
    paymentsList.forEach((p: any, idx: number) => {
      const title = getPaymentTitle(p, idx, paymentsList.length, packages, paymentsList)
      const method = formatPaymentMethodDisplay(p.method, p.notes)
      const dateStr = formatPaymentDateTime(p.date)
      const isOtaPayment = /booking|airbnb/i.test(p.method || "")

      textLines.push(`[${title}]`)
      textLines.push(`  Meio: ${method}`)
      textLines.push(`  Valor: R$ ${Number(p.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`)
      if (dateStr) textLines.push(`  Data/Hora: ${dateStr}`)
      if (!isOtaPayment && p.endToEndId) {
        textLines.push(`  End-to-End ID: ${p.endToEndId}`)
      }
      if (!isOtaPayment && p.txId) {
        textLines.push(`  TxID: ${p.txId}`)
      }
      if (!isOtaPayment && p.mpPaymentId) {
        textLines.push(`  ID Mercado Pago: ${p.mpPaymentId}`)
      }
    })

    textLines.push("")
    textLines.push(`💰 TOTAL LIQUIDADO: R$ ${paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} (Saldo Restante: R$ 0,00 • PAGO & QUITADO ✓)`)
    textLines.push(`CorpFlats Hospedagens Ltda • CNPJ 47.964.813/0001-65 • Campos dos Goytacazes - RJ`)

    navigator.clipboard.writeText(textLines.filter(line => line !== null && line !== undefined).join("\n"))
    setCopiedReceipt(true)
    setTimeout(() => setCopiedReceipt(false), 2500)
  }

  const handlePrintReceipt = () => {
    const emissionDate = format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    const packages = stayPackages
    const paymentsList = resolvedPayments

    const receiptHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>Comprovante de Quitação - CorpFlats - ${reservation?.code || ""}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm 15mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      background-color: #f1f5f9;
      padding: 24px;
      line-height: 1.4;
      font-size: 13px;
    }
    .print-actions {
      max-width: 720px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .btn-action {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 10px 18px;
      font-size: 13px;
      font-weight: 700;
      border-radius: 8px;
      cursor: pointer;
      border: none;
      transition: all 0.15s ease;
    }
    .btn-print {
      background: #0f172a;
      color: #ffffff;
    }
    .btn-print:hover {
      background: #1e293b;
    }
    .btn-close {
      background: #e2e8f0;
      color: #334155;
    }
    .btn-close:hover {
      background: #cbd5e1;
    }
    .receipt-container {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 12px;
      padding: 32px 36px;
      box-shadow: 0 4px 15px rgba(0,0,0,0.05);
    }
    .receipt-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0284c7;
      padding-bottom: 18px;
      margin-bottom: 22px;
    }
    .brand-title {
      font-size: 24px;
      font-weight: 900;
      letter-spacing: -0.5px;
      color: #0369a1;
      text-transform: uppercase;
    }
    .brand-subtitle {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1.2px;
      color: #64748b;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .brand-meta {
      font-size: 11px;
      color: #64748b;
      margin-top: 6px;
      line-height: 1.4;
    }
    .receipt-info {
      text-align: right;
    }
    .status-badge {
      display: inline-block;
      background: #ecfdf5;
      color: #047857;
      border: 1.5px solid #10b981;
      border-radius: 9999px;
      font-size: 11px;
      font-weight: 800;
      padding: 5px 14px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 8px;
    }
    .receipt-code-label {
      font-size: 10.5px;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 600;
    }
    .receipt-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 15px;
      font-weight: 900;
      color: #0f172a;
    }
    .receipt-date {
      font-size: 10.5px;
      color: #94a3b8;
      margin-top: 3px;
    }
    .section-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 14px 16px;
      margin-bottom: 14px;
    }
    .section-heading {
      font-size: 10.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0369a1;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 5px;
      margin-bottom: 10px;
    }
    .info-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px 16px;
    }
    .info-item {
      font-size: 12px;
    }
    .info-label {
      font-size: 11px;
      color: #64748b;
      font-weight: 500;
      margin-bottom: 1px;
      display: block;
    }
    .info-value {
      color: #0f172a;
      font-weight: 700;
    }
    .font-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      overflow: hidden;
      font-size: 12px;
    }
    .items-table th {
      background: #f1f5f9;
      color: #475569;
      font-weight: 800;
      font-size: 10.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 10px 14px;
      border-bottom: 1px solid #cbd5e1;
      text-align: left;
    }
    .items-table td {
      padding: 10px 14px;
      border-bottom: 1px solid #f1f5f9;
      color: #1e293b;
    }
    .items-table tr:last-child td {
      border-bottom: none;
    }
    .text-right {
      text-align: right;
    }
    .total-card {
      background: #ecfdf5;
      border: 1.5px solid #6ee7b7;
      border-radius: 10px;
      padding: 14px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }
    .total-title {
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #065f46;
    }
    .total-sub {
      font-size: 11.5px;
      font-weight: 600;
      color: #047857;
      margin-top: 2px;
    }
    .total-amount {
      font-size: 24px;
      font-weight: 900;
      color: #047857;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .audit-box {
      background: #ffffff;
      border: 1px dashed #cbd5e1;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 14px;
    }
    .audit-label {
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
      margin-bottom: 4px;
      display: block;
    }
    .audit-hash {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      font-weight: 700;
      color: #047857;
      word-break: break-all;
      margin-top: 3px;
    }
    .declaration {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 11px;
      color: #64748b;
      text-align: center;
      line-height: 1.45;
      margin-bottom: 18px;
    }
    .receipt-footer {
      border-top: 1px solid #e2e8f0;
      padding-top: 14px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      font-size: 10.5px;
      color: #94a3b8;
    }
    .footer-signer {
      text-align: right;
    }
    .signer-name {
      font-weight: 800;
      color: #334155;
      font-size: 11px;
    }
    .signer-role {
      color: #64748b;
      font-size: 10px;
    }
    @media print {
      body {
        background: #ffffff !important;
        padding: 0 !important;
      }
      .no-print {
        display: none !important;
      }
      .receipt-container {
        border: none !important;
        box-shadow: none !important;
        padding: 0 !important;
        max-width: 100% !important;
        width: 100% !important;
      }
    }
  </style>
</head>
<body>
  <div class="print-actions no-print">
    <button type="button" class="btn-action btn-print" onclick="window.print()">
      🖨️ Imprimir / Salvar em PDF
    </button>
    <button type="button" class="btn-action btn-close" onclick="window.close()">
      ✕ Fechar Janela
    </button>
  </div>

  <div class="receipt-container">
    <div class="receipt-header">
      <div class="brand-left">
        <div class="brand-title">CorpFlats</div>
        <div class="brand-subtitle">Hospedagem & Gestão Imobiliária</div>
        <div class="brand-meta">
          <strong>CorpFlats Hospedagens Ltda</strong><br>
          CNPJ: 47.964.813/0001-65<br>
          Campos dos Goytacazes - RJ
        </div>
      </div>
      <div class="receipt-info">
        <div class="status-badge">✓ PAGO & QUITADO</div>
        <div class="receipt-code-label">Recibo Oficial</div>
        <div class="receipt-code">REC-${receiptLocatorCode}</div>
        <div class="receipt-date">Emissão: ${emissionDate}</div>
      </div>
    </div>

    <div class="section-card">
      <div class="section-heading">1. Identificação do Hóspede & Reserva</div>
      <div class="info-grid">
        <div class="info-item">
          <span class="info-label">${receiptHolderLabel}</span>
          <span class="info-value">${receiptHolderName}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Localizador da Reserva</span>
          <span class="info-value font-mono" style="color: #0369a1;">${receiptLocatorCode}</span>
        </div>
        ${receiptHolderDoc ? `
        <div class="info-item">
          <span class="info-label">CPF / CNPJ</span>
          <span class="info-value font-mono">${receiptHolderDoc}</span>
        </div>
        ` : ""}
        ${receiptHolderPhone ? `
        <div class="info-item">
          <span class="info-label">Telefone / WhatsApp</span>
          <span class="info-value">${formatPhoneDisplay(receiptHolderPhone)}</span>
        </div>
        ` : ""}
        <div class="info-item">
          <span class="info-label">Canal da Reserva</span>
          <span class="info-value">${reservation?.channel || (isOta ? (channelLower.includes("booking") ? "Booking.com" : "Airbnb") : "CorpFlats Direto")}</span>
        </div>
      </div>
    </div>

    <div class="section-card">
      <div class="section-heading">2. Acomodação & Detalhes da Estadia</div>
      <div class="info-grid">
        <div class="info-item">
          <span class="info-label">Unidade / Apartamento</span>
          <span class="info-value">${receiptUnitsLabel}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Período Contratado</span>
          <span class="info-value">${pkgActiveReceiptItems.length > 1 ? `${pkgActiveReceiptItems.length} flats confirmados no pacote` : `${nights} diária${nights > 1 ? "s" : ""} • ${guestCountLabel}`}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Configuração de Cama</span>
          <span class="info-value">${bedConfigLabel}</span>
        </div>
        <div class="info-item">
          <span class="info-label">Check-in</span>
          <span class="info-value">${checkinFormatted} (a partir das 14:00)</span>
        </div>
        <div class="info-item">
          <span class="info-label">Check-out</span>
          <span class="info-value">${checkoutFormatted} (até as 12:00)</span>
        </div>
      </div>
    </div>

    <div class="section-card">
      <div class="section-heading">3. Demonstrativo da Composição da Estadia & Taxas</div>

      <!-- Resumo dos Pacotes por Origem / Período -->
      <div style="margin-bottom: 12px; display: grid; gap: 8px;">
        ${packages.map(pkg => `
          <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center;">
            <div>
              <strong style="color: #0f172a; font-size: 12.5px;">${pkg.title}</strong>
              <div style="font-size: 11px; color: #64748b; margin-top: 2px;">
                ${pkg.nightsCount} diária${pkg.nightsCount > 1 ? "s" : ""} (${formatDate(pkg.startDate)} a ${formatDate(pkg.endDate)} — R$ ${pkg.ratesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })})
                ${pkg.chargesSum > 0 ? ` + ${pkg.chargesDescription || "Taxa de Limpeza"} (R$ ${pkg.chargesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })})` : ""}
              </div>
            </div>
            <div style="font-family: ui-monospace, SFMono-Regular, monospace; font-weight: 800; font-size: 13px; color: #0f172a;">
              R$ ${pkg.totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
            </div>
          </div>
        `).join("")}
      </div>

      <!-- Detalhamento dia a dia das diárias e taxas -->
      ${!pkgReceiptSummary && Array.isArray((reservation as any)?.dailyRates) && (reservation as any).dailyRates.length > 0 ? `
      <table class="items-table">
        <thead>
          <tr>
            <th>Data / Item</th>
            <th style="width: 140px;">Origem / Canal</th>
            <th>Observação</th>
            <th style="width: 110px;" class="text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          ${(reservation as any).dailyRates.map((dr: any) => `
            <tr>
              <td><strong>${formatDate(dr.date)}</strong> • Diária de Hospedagem</td>
              <td>${formatChannelName(dr.channel)}</td>
              <td style="color: #64748b; font-size: 11px;">${dr.notes || "—"}</td>
              <td class="text-right font-mono"><strong>R$ ${Number(dr.rate || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></td>
            </tr>
          `).join("")}
          ${Array.isArray((reservation as any)?.charges) && (reservation as any).charges.length > 0 ? (reservation as any).charges.map((c: any) => `
            <tr style="background: #f8fafc;">
              <td colspan="3"><strong>${c.title || "Taxa"}</strong></td>
              <td class="text-right font-mono"><strong>R$ ${Number(c.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></td>
            </tr>
          `).join("") : (Number((reservation as any)?.cleaningFee) > 0 ? `
            <tr style="background: #f8fafc;">
              <td colspan="3"><strong>Taxa de Limpeza</strong></td>
              <td class="text-right font-mono"><strong>R$ ${Number((reservation as any).cleaningFee).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong></td>
            </tr>
          ` : "")}
        </tbody>
      </table>
      ` : `
      <table class="items-table">
        <thead>
          <tr>
            <th>Descrição do Serviço</th>
            <th style="width: 110px; text-align: center;">Período / Qtd</th>
            <th style="width: 130px;" class="text-right">Valor Total</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong>Diárias de Hospedagem - Flat ${reservation?.flatNumber || ""}</strong><br>
              <span style="font-size: 11px; color: #64748b;">${checkinFormatted} até ${checkoutFormatted}</span>
            </td>
            <td style="text-align: center;">${nights} diária${nights > 1 ? "s" : ""}</td>
            <td class="text-right font-mono">
              <strong>R$ ${paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      `}
    </div>

    <div class="total-card">
      <div>
        <div class="total-title">Total Liquidado & Quitado</div>
        <div class="total-sub">✓ Saldo Residual a Pagar: R$ 0,00 (Quitação Integral)</div>
      </div>
      <div class="total-amount">
        R$ ${paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
      </div>
    </div>

    <div class="section-card">
      <div class="section-heading">4. Detalhamento Financeiro & Liquidação (${paymentsList.length} ${paymentsList.length > 1 ? "Transações Liquidadas" : "Transação Liquidada"})</div>
      <div style="display: grid; gap: 10px;">
        ${paymentsList.map((p: any, idx: number) => {
          const title = getPaymentTitle(p, idx, paymentsList.length, packages, paymentsList)
          const method = formatPaymentMethodDisplay(p.method, p.notes)
          const dateStr = formatPaymentDateTime(p.date)
          const isOtaPayment = /booking|airbnb/i.test(p.method || "")

          return `
          <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; margin-bottom: 8px;">
              <strong style="color: #0f172a; font-size: 12px;">${title}</strong>
              <span style="font-family: ui-monospace, SFMono-Regular, monospace; font-weight: 800; font-size: 13px; color: #047857;">
                R$ ${Number(p.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div class="info-grid">
              <div class="info-item">
                <span class="info-label">Meio de Liquidação</span>
                <span class="info-value">${method}</span>
              </div>
              ${dateStr ? `
              <div class="info-item">
                <span class="info-label">Data e Hora do Pagamento</span>
                <span class="info-value">${dateStr}</span>
              </div>
              ` : ""}
            </div>
            ${!isOtaPayment && p.endToEndId ? `
            <div style="margin-top: 8px;">
              <span class="audit-label">End-to-End ID (Banco Central do Brasil - SPI):</span>
              <div class="audit-hash">${p.endToEndId}</div>
            </div>
            ` : ""}
            ${!isOtaPayment && p.txId ? `
            <div style="margin-top: 8px;">
              <span class="audit-label">Identificador de Transação (TxID Banco Inter):</span>
              <div class="audit-hash">${p.txId}</div>
            </div>
            ` : ""}
            ${!isOtaPayment && p.mpPaymentId ? `
            <div style="margin-top: 8px;">
              <span class="audit-label">Identificador de Transação (Mercado Pago):</span>
              <div class="audit-hash">${p.mpPaymentId}</div>
            </div>
            ` : ""}
          </div>
          `
        }).join("")}
      </div>
    </div>

    <div class="declaration">
      Declaramos para os devidos fins de direito que os valores referentes à estadia especificada foram devidamente quitados, inexistindo quaisquer pendências financeiras relativas à reserva descrita. Este documento possui validade para comprovação de despesa e prestação de contas.
    </div>

    <div class="receipt-footer">
      <div>
        <strong>CorpFlats Hospedagens Ltda</strong> • CNPJ 47.964.813/0001-65<br>
        Sistema Guest Flow Manager • Autenticação Eletrônica
      </div>
      <div class="footer-signer">
        <div class="signer-name">Departamento Financeiro</div>
        <div class="signer-role">CorpFlats Hospedagens</div>
      </div>
    </div>
  </div>

  <script>
    window.addEventListener('load', function() {
      setTimeout(function() {
        window.focus();
        window.print();
      }, 350);
    });
  </script>
</body>
</html>`

    const printWindow = window.open("", "_blank", "width=850,height=950")
    if (printWindow) {
      printWindow.document.open()
      printWindow.document.write(receiptHtml)
      printWindow.document.close()
    } else {
      const iframe = document.createElement("iframe")
      iframe.style.position = "fixed"
      iframe.style.right = "0"
      iframe.style.bottom = "0"
      iframe.style.width = "0"
      iframe.style.height = "0"
      iframe.style.border = "0"
      document.body.appendChild(iframe)
      const iframeDoc = iframe.contentWindow?.document
      if (iframeDoc) {
        iframeDoc.open()
        iframeDoc.write(receiptHtml)
        iframeDoc.close()
        iframe.contentWindow?.focus()
        setTimeout(() => {
          iframe.contentWindow?.print()
          setTimeout(() => {
            try { document.body.removeChild(iframe) } catch {}
          }, 1500)
        }, 400)
      }
    }
  }

  const handleChangePaymentMethod = async (newMethod: "pix" | "card") => {
    if (hideFinancialForGuest) return
    setPaymentMethodTab(newMethod)
    setChangingMethod(true)
    try {
      const methodQs = buildPortalAuthQuery()
      const res = await fetch(`/api/pms/reservations/${encodeURIComponent(reservation.code)}/change-payment-method${methodQs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: newMethod,
        })
      })
      const json = await res.json()
      if (json.success && json.reservation) {
        setData((prev: any) => prev ? ({
          ...prev,
          packageSummary: json.packageSummary ?? prev.packageSummary,
          reservation: {
            ...prev.reservation,
            ...json.reservation,
            isPaid: Boolean(json.isPaid)
          }
        }) : null)
      }
    } catch (e) {
      console.error("Erro ao alterar forma de pagamento:", e)
    } finally {
      setChangingMethod(false)
    }
  }

  const handleCheckPaymentStatus = async () => {
    if (hideFinancialForGuest) return
    setCheckingPayment(true)
    setPaymentPendingFeedback(false)
    try {
      const targetLocator = code || reservation.code
      const statusQs = buildPortalAuthQuery()
      const res = await fetch(`/api/pms/reservations/${encodeURIComponent(targetLocator)}/payment-status${statusQs}`)
      if (res.ok) {
        const json = await res.json()
        if (json.paid) {
          setPaymentSuccessNotice(true)
          setPaymentPendingFeedback(false)
          setData((prev: any) => prev ? ({
            ...prev,
            preCheckinBlocked: false,
            packageSummary: json.packageSummary ?? prev.packageSummary,
            reservation: {
              ...prev.reservation,
              status:
                prev.reservation.status === "pre_reserva" || prev.reservation.status === "pendente"
                  ? "confirmada"
                  : prev.reservation.status,
              isPaid: true,
              paymentStatus: "pago_total",
              paymentMethod: json.paymentMethod || (json.mpPaymentId ? "cartao_credito" : prev.reservation.paymentMethod),
              paidAmount: json.paidAmount ?? reservation.totalAmount,
              totalAmount: json.totalAmount || prev.reservation.totalAmount,
              paidAt: json.paidAt || prev.reservation.paidAt || new Date().toISOString(),
              pixCopiaECola: null,
              mpInitPoint: null,
              pixTxId: (json.paymentMethod === "cartao_credito" || json.mpPaymentId) ? null : (json.pixTxId || prev.reservation.pixTxId),
              pixEndToEndId: json.pixEndToEndId || prev.reservation.pixEndToEndId,
              mpPaymentId: json.mpPaymentId || prev.reservation.mpPaymentId
            }
          }) : null)
          // Atualiza dados completos da reserva imediatamente preservando o localizador da rota (ex: PKG-...)
          setTimeout(() => fetchPortalData(targetLocator, true), 300)
        } else {
          if (json.pixCopiaECola || json.totalAmount !== undefined || json.cardPendingAmount !== undefined || json.cardPricingMode !== undefined || json.mpInitPoint !== undefined || json.packageSummary) {
            setData((prev: any) => prev ? ({
              ...prev,
              packageSummary: json.packageSummary ?? prev.packageSummary,
              reservation: {
                ...prev.reservation,
                ...(json.pixCopiaECola ? { pixCopiaECola: json.pixCopiaECola } : {}),
                ...(json.totalAmount !== undefined ? { totalAmount: json.totalAmount } : {}),
                ...(json.cardPricingMode !== undefined ? { cardPricingMode: json.cardPricingMode } : {}),
                ...(json.customCardAmount !== undefined ? { customCardAmount: json.customCardAmount } : {}),
                ...(typeof json.hasPixDiscount === "boolean" ? { hasPixDiscount: json.hasPixDiscount } : {}),
                ...(typeof json.isStandardMarkup === "boolean" ? { isStandardMarkup: json.isStandardMarkup } : {}),
                ...(json.cardTotalAmount !== undefined ? { cardTotalAmount: json.cardTotalAmount } : {}),
                ...(json.cardPendingAmount !== undefined ? { cardPendingAmount: json.cardPendingAmount } : {}),
                ...(json.mpInitPoint !== undefined ? { mpInitPoint: json.mpInitPoint } : {})
              }
            }) : null)
          }
          setPaymentPendingFeedback(true)
          setTimeout(() => setPaymentPendingFeedback(false), 8000)
        }
      } else {
        setPaymentPendingFeedback(true)
      }
    } catch (e) {
      console.error("Erro ao verificar status de pagamento:", e)
      setPaymentPendingFeedback(true)
    } finally {
      setCheckingPayment(false)
    }
  }

  const handleSendWhatsAppVoucher = async () => {
    if (!reservation?.code || hideFinancialForGuest) return
    setSendingWaVoucher(true)
    try {
      const res = await fetch("/api/whatsapp/dispatch-reservation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: "tpl_payment_confirmed",
          reservationCode: reservation.code
        })
      })
      const json = await res.json()
      if (json.success) {
        setWaVoucherSent(true)
        setTimeout(() => setWaVoucherSent(false), 6000)
      } else {
        alert(json.error || "Não foi possível enviar a mensagem no WhatsApp. Verifique se o telefone informado possui WhatsApp cadastrado.")
      }
    } catch (e) {
      console.error("Erro ao enviar confirmação por WhatsApp:", e)
      alert("Erro ao conectar com o serviço de WhatsApp.")
    } finally {
      setSendingWaVoucher(false)
    }
  }

  const canConvertToRequester = Boolean(
    (data?.canConvertToRequester ?? reservation?.canConvertToRequester) &&
    !isCancelled &&
    !isExpiredPreReservation &&
    !isPreCheckinDone &&
    !hasEnteredFlat &&
    activeGuestIndex === 1
  )

  const isPortalModalOpen = modifyModalOpen || cancelModalOpen || receiptModalOpen || termsModalOpen || convertToRequesterOpen

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
      <FrozenSlot
        freeze={isPortalModalOpen}
        deps={[
          data,
          activeGuestIndex,
          copiedKey,
          copiedWifi,
          copiedSsid,
          copiedPix,
          copiedCafeLink,
          checkingPayment,
          paymentMethodTab,
          changingMethod,
          paymentSuccessNotice,
          paymentPendingFeedback,
          sendingWaVoucher,
          waVoucherSent,
          claimingEarly,
          reminderSaved,
          dndLoading,
          linenRequestType,
          linenRequestNotes,
          requestingLinen,
          cancellingLinenId,
          dndSuccessNotice,
          linenSuccessNotice,
          favoriteTogglingId,
          selectedArrivalTime,
          customArrivalTime,
          savingArrival,
          editingArrival,
          arrivalSuccessNotice,
          selfCheckinNotice,
          selfCheckinPendingMessage,
          confirmingSelfCheckin,
          copiedGuestLinkIndex,
          portalPlate,
          portalBrand,
          portalModel,
          portalColor,
          portalCarEditing,
          savingCar,
          portalCarSuccess,
          openFinanceSection,
          openRulesSection,
          openCancelSection,
        ]}
        render={() => (
          <>
      {/* ── Top Navigation Bar (Header Clean CorpFlats & 100% Responsivo) ──────────────── */}
      <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <span translate="no" className="shrink-0">
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span translate="no" className="shrink-0">
                  <CorpFlatsWordmark className="text-sm sm:text-base md:text-lg text-[#0F3D4C] leading-none shrink-0" />
                </span>
                {isCancelled ? (
                  <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap">
                    ✕ <span className="hidden sm:inline">Reserva Cancelada</span>
                    <span className="sm:hidden">Cancelada</span>
                  </Badge>
                ) : isExpiredPreReservation ? (
                  <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap">
                    ⏳ <span className="hidden sm:inline">Pré-Reserva Expirada</span>
                    <span className="sm:hidden">Expirada</span>
                  </Badge>
                ) : isPaid ? (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap">
                    ✓ <span className="hidden sm:inline">{hideFinancialForGuest ? "Reserva Confirmada" : (isOta ? (channelLower.includes("booking") ? "Pago via Booking" : "Pago via Airbnb") : "Confirmada & Paga")}</span>
                    <span className="sm:hidden">{hideFinancialForGuest ? "Confirmada" : "Pago"}</span>
                  </Badge>
                ) : isFaturadoBoleto ? (
                  <Badge variant="outline" className={hideFinancialForGuest ? "bg-emerald-50 text-emerald-800 border-emerald-200 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap" : "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap"}>
                    ✓ <span className="hidden sm:inline">{hideFinancialForGuest ? "Reserva Confirmada" : "Confirmada • Faturada"}</span>
                    <span className="sm:hidden">{hideFinancialForGuest ? "Confirmada" : "Faturada"}</span>
                  </Badge>
                ) : isConfirmedUnpaid ? (
                  <Badge variant="outline" className={hideFinancialForGuest ? "bg-emerald-50 text-emerald-800 border-emerald-200 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap" : "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full shrink-0 whitespace-nowrap"}>
                    ✓ <span className="hidden sm:inline">{hideFinancialForGuest ? "Reserva Confirmada" : (isCollectAtCheckin ? "Confirmada • Pgto Check-in" : "Confirmada • Pgto Pendente")}</span>
                    <span className="sm:hidden">Confirmada</span>
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-amber-50 text-amber-900 border-amber-300 text-[9.5px] sm:text-[10px] font-bold py-0.5 px-2 rounded-full animate-pulse shrink-0 whitespace-nowrap">
                    ⏳ <span className="hidden sm:inline">{hideFinancialForGuest ? "Em Confirmação" : "Aguardando Pagamento"}</span>
                    <span className="sm:hidden">{hideFinancialForGuest ? "Em Confirmação" : "Pendente"}</span>
                  </Badge>
                )}
              </div>
              <span className="text-[10.5px] sm:text-[11px] text-[#5B6673] font-mono font-medium block mt-0.5 truncate">
                <span className="hidden sm:inline">Localizador: </span>
                <span className="sm:hidden">Loc: </span>
                <strong className="text-[#091E26] font-bold">{reservation.code}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Atalhos para Tablet e Desktop (>= md) */}
            {!hasEnteredFlat && currentGuestNeedsReSignature && (
              <Button
                type="button"
                size="sm"
                onClick={() => setLocation(getCheckinPath(false))}
                className="hidden md:inline-flex h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs items-center gap-2 shadow-sm animate-pulse"
              >
                <PenTool className="w-4 h-4 shrink-0" />
                <span>Assinar Termo Atualizado</span>
              </Button>
            )}
            {!hasEnteredFlat && !currentGuestNeedsReSignature && otherPendingReSignGuests.length > 0 && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  const targetG = otherPendingReSignGuests[0]
                  setActiveGuestIndex(targetG.index)
                  setLocation(getCheckinPath(false, targetG.index))
                }}
                className="hidden md:inline-flex h-9 px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs items-center gap-2 shadow-2xs"
              >
                <PenTool className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Assinar por {otherPendingReSignGuests[0].name?.split(" ")[0] || "Acompanhante"}</span>
              </Button>
            )}
            {!hasEnteredFlat && !currentGuestNeedsReSignature && otherPendingReSignGuests.length === 0 && !isPreCheckinDone && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLocation(getCheckinPath(false))}
                className="hidden md:inline-flex h-9 px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs items-center gap-2 shadow-2xs"
              >
                <FileText className="w-4 h-4 text-[#C5A059] shrink-0" />
                <span>Pré-Check-in</span>
              </Button>
            )}
            {!hasEnteredFlat && isPreCheckinDone && canConfirmSelfCheckin && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={confirmingSelfCheckin}
                onClick={() => handleConfirmSelfCheckin(individualStayCode)}
                className="hidden md:inline-flex h-9 px-3 rounded-xl border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs items-center gap-2 shadow-2xs"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{confirmingSelfCheckin ? "Confirmando..." : "📍 Já Cheguei"}</span>
              </Button>
            )}
            {hasEnteredFlat && (
              <div className="hidden md:inline-flex h-9 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>✓ Entrada Confirmada</span>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLocation(`/checkout/${encodeURIComponent(individualStayCode)}`)}
              className="hidden md:inline-flex min-h-9 px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs items-center gap-2 shadow-2xs"
            >
              <DoorOpen className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
              <span>Check-out</span>
            </Button>
            {(hasSavedGuestAccount || combinedRequesterPortals.length > 0 || otherOwnStays.length > 0) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLocation("/minha-conta")}
                className="hidden lg:inline-flex min-h-9 px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs items-center gap-1.5 shadow-2xs"
              >
                <User className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                <span>Minha Conta</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSwitchReservation}
                className="hidden lg:inline-flex min-h-9 px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs items-center gap-1.5 shadow-2xs"
              >
                <Search className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                <span>Trocar Reserva</span>
              </Button>
            )}

            {/* Ação Direta WhatsApp (Sempre visível e acessível em qualquer tela) */}
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs hover:shadow-sm active:scale-95 transition-all shrink-0"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>

            {/* Menu Dropdown Mobile (< md) para Atalhos Rápidos */}
            <div className="md:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 w-8 p-0 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] shadow-2xs flex items-center justify-center shrink-0"
                    aria-label="Atalhos e Opções da Reserva"
                  >
                    <MoreVertical className="w-4 h-4 text-[#0F3D4C]" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-white border-[#E7E0D5] rounded-2xl shadow-xl p-1.5 text-[#091E26]">
                  {!hasEnteredFlat && currentGuestNeedsReSignature && (
                    <DropdownMenuItem
                      onClick={() => setLocation(getCheckinPath(false))}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-amber-50 text-amber-900"
                    >
                      <PenTool className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Assinar Termo Atualizado</span>
                    </DropdownMenuItem>
                  )}
                  {!hasEnteredFlat && !currentGuestNeedsReSignature && otherPendingReSignGuests.length > 0 && (
                    <DropdownMenuItem
                      onClick={() => {
                        const targetG = otherPendingReSignGuests[0]
                        setActiveGuestIndex(targetG.index)
                        setLocation(getCheckinPath(false, targetG.index))
                      }}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-amber-50 text-amber-900"
                    >
                      <PenTool className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Assinar por {otherPendingReSignGuests[0].name?.split(" ")[0] || "Acompanhante"}</span>
                    </DropdownMenuItem>
                  )}
                  {!hasEnteredFlat && !currentGuestNeedsReSignature && otherPendingReSignGuests.length === 0 && !isPreCheckinDone && (
                    <DropdownMenuItem
                      onClick={() => setLocation(getCheckinPath(false))}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2] text-[#0F3D4C]"
                    >
                      <FileText className="w-4 h-4 text-[#C5A059] shrink-0" />
                      <span>Pré-Check-in Digital</span>
                    </DropdownMenuItem>
                  )}
                  {!hasEnteredFlat && isPreCheckinDone && canConfirmSelfCheckin && (
                    <DropdownMenuItem
                      onClick={() => handleConfirmSelfCheckin(individualStayCode)}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-emerald-50 text-emerald-800"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>📍 Já Cheguei no Flat</span>
                    </DropdownMenuItem>
                  )}
                  {isPreCheckinDone && (
                    <DropdownMenuItem
                      onClick={() => setLocation(getCheckinPath(true))}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-xl cursor-pointer hover:bg-[#FAF7F2] text-[#5B6673]"
                    >
                      <FileText className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                      <span>Ver Ficha do Check-in</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={() => setLocation(`/checkout/${encodeURIComponent(individualStayCode)}`)}
                    className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2]"
                  >
                    <DoorOpen className="w-4 h-4 text-[#C5A059] shrink-0" />
                    <span>Check-out Expresso</span>
                  </DropdownMenuItem>
                  {hasBreakfast && !isPreReservaUnpaid && !isExpiredPreReservation && !isCancelled && (
                    <DropdownMenuItem
                      onClick={() => setLocation(`/minha-reserva/${encodeURIComponent(individualStayCode)}/cafe`)}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2]"
                    >
                      <Coffee className="w-4 h-4 text-[#8C6D32] shrink-0" />
                      <span>Cardápio do Café</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={() => setLocation(`/minha-reserva/${encodeURIComponent(individualStayCode)}/frigobar`)}
                    className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2]"
                  >
                    <Refrigerator className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                    <span>Frigobar & Bebidas</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setTermsModalTab("rules")
                      setTermsModalOpen(true)
                    }}
                    className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2]"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                    <span>Regras & Contrato</span>
                  </DropdownMenuItem>
                  {combinedRequesterPortals.length > 0 && (
                    <DropdownMenuItem
                      onClick={() => setLocation(combinedRequesterPortals[0].portalUrl)}
                      className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-extrabold rounded-xl cursor-pointer bg-[#091E26]/5 hover:bg-[#091E26]/10 text-[#091E26]"
                    >
                      <Building2 className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                      <span>Gestor de Viagem ({combinedRequesterPortals[0].locatorCode})</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={() => setLocation("/minha-conta")}
                    className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold rounded-xl cursor-pointer hover:bg-[#FAF7F2] text-[#0F3D4C]"
                  >
                    <User className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                    <span>Minha Conta (Todas as Reservas)</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={handleSwitchReservation}
                    className="flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium rounded-xl cursor-pointer hover:bg-[#FAF7F2] text-[#5B6673]"
                  >
                    <Search className="w-4 h-4 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                    <span>Trocar / Buscar Outra Reserva</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
      </nav>

      {/* ── Hero Editorial do Flat Soho (Harmonizado com Café & Frigobar) ─────────────── */}
      <header className="relative min-h-[215px] sm:min-h-[265px] flex items-end justify-center px-4 sm:px-8 pt-7 pb-12 sm:pb-14 text-center overflow-hidden">
        <div className="absolute inset-0 z-0">
          <PortalHeroPicture />
          <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/40 via-[#091E26]/58 to-[#091E26]/88" />
        </div>

        <div className="relative z-10 max-w-2xl mx-auto space-y-2.5 text-white">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#091E26]/68 border border-[#C5A059]/55 backdrop-blur-sm text-[10px] font-bold uppercase tracking-[0.16em] text-[#E5C98B]">
            <Building2 className="w-3 h-3 shrink-0" />
            <span>Edifício Soho Residence • Campos - RJ</span>
          </div>
          <h1 className="text-[26px] sm:text-4xl font-extrabold tracking-tight drop-shadow-md text-white leading-tight">
            Olá, {guestName}!
          </h1>
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
            {isCancelled && (
              <span className="px-2.5 py-1 rounded-full bg-rose-600/90 border border-rose-300/50 text-white text-[11px] font-extrabold">
                ✕ Cancelada
              </span>
            )}
            <span className="px-2.5 py-1 rounded-full bg-[#091E26]/80 border border-[#C5A059]/60 text-[#E5C98B] text-[11px] font-extrabold">
              Flat {reservation.flatNumber}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 text-white text-[11px] font-semibold">
              {nights} {nights === 1 ? "diária" : "diárias"}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 text-white text-[11px] font-semibold">
              <Users className="w-3 h-3 text-[#E5C98B] shrink-0" aria-hidden="true" />
              <span>{guestCountLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 text-white text-[11px] font-semibold">
              <BedDouble className="w-3 h-3 text-[#E5C98B] shrink-0" aria-hidden="true" />
              <span>{bedConfigLabel}</span>
            </span>
            {!isCancelled && hasBreakfast && (
              <span className="px-2.5 py-1 rounded-full bg-emerald-500/25 backdrop-blur-xs border border-emerald-300/40 text-emerald-100 text-[11px] font-bold">
                ☕ Café Incluso
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ── Main Container ──────────────────────────────────────────────── */}
      <main className="max-w-3xl w-full mx-auto px-3.5 sm:px-5 -mt-6 sm:-mt-7 z-20 space-y-4 sm:space-y-5 pb-16">
        {/* ── Atalho Direto para Central Financeira do Solicitante (Boletos, Notas & Histórico) ── */}
        {isRequesterPortalView && !hideFinancialForGuest && (data?.financialHubUrl || data?.requesterPortalUrl) && (
          <section
            aria-label="Central do Solicitante — Boletos, Notas e Histórico"
            className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white border border-[#C5A059]/45 rounded-[22px] p-4 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="min-w-0 space-y-0.5">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#E5C98B] block">
                Central do Solicitante • Boletos, Notas e Histórico
              </span>
              <p className="text-xs text-slate-200/90 leading-snug">
                Consulte todas as reservas da empresa, boletos (Pago, Em Aberto, Em Atraso) e Notas Fiscais (NFS-e) em um só lugar.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {data?.financialHubUrl && (
                <button
                  type="button"
                  onClick={() => setLocation(data.financialHubUrl)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-[#091E26] font-extrabold text-xs shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B]"
                >
                  <Receipt className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                  <span>Ver Todas as Reservas &amp; Financeiro</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </button>
              )}
              {data?.requesterPortalUrl && (
                <button
                  type="button"
                  onClick={() => setLocation(data.requesterPortalUrl)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B]"
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Abrir Portal do Solicitante</span>
                </button>
              )}
            </div>
          </section>
        )}

        {/* ── Barra Executiva de Navegação Cruzada (Gestor de Viagem / Outras Estadias) ── */}
        {(combinedRequesterPortals.length > 0 || otherOwnStays.length > 0) && (
          <section
            aria-label="Acesso rápido ao Gestor de Viagem e outras reservas"
            className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white border border-[#C5A059]/45 rounded-[22px] p-3.5 sm:p-4 shadow-md space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#E5C98B] block">
                  {combinedRequesterPortals.length > 0 ? "Acesso Simultâneo • Gestor de Viagem" : "Suas Outras Hospedagens"}
                </span>
                <p className="text-xs text-slate-200/90 leading-snug">
                  {combinedRequesterPortals.length > 0
                    ? "Você também gerencia pacotes ou reservas corporativas vinculadas à sua conta."
                    : "Alterne rapidamente entre suas hospedagens ativas ou futuras."}
                </p>
              </div>
              {hasSavedGuestAccount && (
                <button
                  type="button"
                  onClick={() => setLocation("/minha-conta")}
                  className="text-[11px] font-bold text-[#E5C98B] hover:text-white underline underline-offset-4 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B] rounded"
                >
                  Ver todas na Minha Conta
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {combinedRequesterPortals.map((portal: any) => {
                const label = `Gestor de Viagem (${portal.locatorCode}${portal.isPackage && Number(portal.flatsCount) > 1 ? ` • ${portal.flatsCount} flats` : ""})`
                return (
                  <button
                    key={portal.locatorCode}
                    type="button"
                    onClick={() => setLocation(portal.portalUrl)}
                    aria-label={`${label} — abrir painel do solicitante`}
                    className="inline-flex items-center gap-1.5 min-h-10 px-3.5 py-2 rounded-xl bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </button>
                )
              })}

              {otherOwnStays.map((stay: any) => {
                const label = `Flat ${stay.flatNumber}${stay.isToday ? " • Hoje" : ""}`
                return (
                  <button
                    key={stay.code || stay.id}
                    type="button"
                    onClick={() => setLocation(stay.guestPortalUrl || `/minha-reserva/${encodeURIComponent(stay.code)}`)}
                    aria-label={`${label} — abrir reserva ${stay.code}`}
                    className="inline-flex items-center gap-1.5 min-h-10 px-3.5 py-2 rounded-xl bg-white/12 hover:bg-white/20 text-white border border-white/25 font-bold text-xs transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B]"
                  >
                    <Building2 className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* ── Barra de Acesso Rápido 1-Toque ("Atalhos da Estadia") ── */}
        <section
          aria-label="Atalhos rápidos da estadia"
          className="bg-white border border-[#E7E0D5] rounded-[22px] p-2.5 sm:p-3 shadow-md shadow-[#091E26]/8"
        >
          <div className={`grid ${hasBreakfast ? "grid-cols-3 sm:grid-cols-6" : "grid-cols-3 sm:grid-cols-5"} gap-1.5 sm:gap-2`}>
            {[
              { id: "secao-chave", label: "Chave", icon: KeyRound },
              { id: "secao-wifi", label: "Wi-Fi", icon: Wifi },
              ...(hasBreakfast ? [{ id: "secao-cafe", label: "Café", icon: Coffee }] : []),
              { id: "secao-frigobar", label: "Frigobar", icon: Refrigerator },
              { id: "secao-garagem", label: "Garagem", icon: Car },
              { id: "secao-mapa", label: "Mapa", icon: MapPin },
            ].map((shortcut) => {
              const Icon = shortcut.icon
              return (
                <button
                  key={shortcut.id}
                  type="button"
                  onClick={() => jumpToPortalSection(shortcut.id)}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1.5 rounded-2xl bg-[#FAF7F2] hover:bg-[#F4EFE7] border border-transparent hover:border-[#C5A059]/60 transition-all min-h-[58px] group cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-xl bg-white border border-[#E7E0D5] group-hover:border-[#C5A059] flex items-center justify-center text-[#0F3D4C] shadow-2xs transition-colors">
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="text-[11px] font-bold text-[#091E26] leading-none">
                    {shortcut.label}
                  </span>
                </button>
              )
            })}
          </div>
        </section>

        {/* ── Banner de Confirmação PIX (quando pago agora) ── */}
        {paymentSuccessNotice && isPaid && !isCancelled && (
          <div className="p-4 rounded-[22px] bg-emerald-50 border border-emerald-300 text-emerald-950 shadow-sm flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div className="text-xs sm:text-sm">
                <strong className="font-extrabold block">Pagamento Confirmado!</strong>
                <span className="text-emerald-800">Seu pagamento foi identificado com sucesso e sua hospedagem está 100% confirmada.</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPaymentSuccessNotice(false)}
              className="text-emerald-700 hover:text-emerald-950 text-xs font-bold px-2 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* ── Banner de Alerta: Re-assinatura Obrigatória para o Hóspede Atual ── */}
        {!isCancelled && currentGuestNeedsReSignature && (
          <div className="rounded-[22px] border-2 border-amber-400 bg-amber-50 p-4 sm:p-6 shadow-sm space-y-3 animate-in fade-in slide-in-from-top-2">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-amber-600 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                  <PenTool className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-amber-700 text-white text-[10px] font-bold px-2 py-0.5">
                      ⚠️ ASSINATURA PENDENTE • ATUALIZAÇÃO OBRIGATÓRIA
                    </Badge>
                    <span className="text-[11px] text-amber-900 font-semibold font-mono">
                      Flat {reservation.flatNumber} • {reservation.code}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-lg font-extrabold text-amber-950 mt-1">
                    Declaração de Check-in Requer Sua Assinatura
                  </h2>
                  <p className="text-xs sm:text-sm text-amber-900/90 mt-0.5 leading-relaxed max-w-2xl">
                    Olá, <strong>{currentGuest?.name || reservation.guestName}</strong>! Sua reserva teve as datas ou acomodação alteradas. É obrigatório assinar a declaração atualizada para liberar o acesso ao condomínio.
                  </p>
                </div>
              </div>

              <div className="shrink-0 w-full sm:w-auto">
                <Button
                  type="button"
                  onClick={() => setLocation(getCheckinPath(false))}
                  className="w-full sm:w-auto h-auto min-h-11 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 active:scale-95 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 whitespace-normal leading-tight text-center shadow-sm transition-all cursor-pointer"
                >
                  <PenTool className="w-4 h-4 shrink-0" />
                  <span>Assinar Termo Atualizado</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </div>

            <div className="p-3 bg-white/85 rounded-xl border border-amber-200/80 text-xs text-amber-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Seus dados e documentos estão salvos:</strong> você só precisará conferir as novas informações da estadia e assinar digitalmente.
              </span>
            </div>

            {guestsList.length > 1 && (
              <div className="pt-2 border-t border-amber-200/60 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-amber-900">Status dos Ocupantes:</span>
                {guestsList.map((g: any) => {
                  const gNeedsReSign = Boolean(g.needsReSignature)
                  const gDone = !gNeedsReSign && Boolean(g.hasCompletedCheckin)
                  return (
                    <span
                      key={g.index}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                        gNeedsReSign
                          ? "bg-amber-200/90 text-amber-950 border border-amber-300"
                          : gDone
                          ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                          : "bg-white/90 text-[#1E293B] border border-[#E7E0D5]"
                      }`}
                    >
                      {gDone ? "✓" : "⏳"} {g.name || `Hóspede ${g.index}`}:{" "}
                      <strong>{gNeedsReSign ? "Re-assinatura Pendente" : gDone ? "Assinatura Ok" : "Pendente"}</strong>
                    </span>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Banner Informativo: Assinatura do Hóspede Atual Concluída, Aguardando Acompanhante ── */}
        {!isCancelled && !currentGuestNeedsReSignature && reservationNeedsReSignature && otherPendingReSignGuests.length > 0 && (
          <div className="rounded-[22px] border-2 border-emerald-300 bg-white p-4 sm:p-6 shadow-sm space-y-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5">
                      ✓ SUA ASSINATURA ESTÁ ATUALIZADA
                    </Badge>
                    <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold px-2 py-0.5 animate-pulse">
                      ⏳ FALTA ACOMPANHANTE ({otherPendingReSignGuests.length})
                    </Badge>
                    <span className="text-[11px] text-[#5B6673] font-semibold font-mono">
                      Flat {reservation.flatNumber} • {reservation.code}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] mt-1">
                    Sua Assinatura foi Atualizada com Sucesso!
                  </h2>
                  <p className="text-xs sm:text-sm text-[#5B6673] mt-0.5 leading-relaxed max-w-2xl">
                    Olá, <strong className="text-[#091E26]">{currentGuest?.name || reservation.guestName}</strong>! Sua declaração de check-in para o <strong className="text-[#091E26]">Flat {reservation.flatNumber}</strong> já está assinada e registrada. Para a liberação completa do grupo na portaria, falta apenas o preenchimento de:{" "}
                    <strong className="text-[#091E26]">{otherPendingReSignGuests.map((g: any) => g.name || `Hóspede ${g.index}`).join(", ")}</strong>.
                  </p>
                </div>
              </div>

              <div className="shrink-0 w-full sm:w-auto flex flex-col sm:flex-row gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    const firstPending = otherPendingReSignGuests[0]
                    setActiveGuestIndex(firstPending.index)
                    setLocation(getCheckinPath(false, firstPending.index))
                  }}
                  className="h-auto min-h-11 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 active:scale-95 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 whitespace-normal leading-tight text-center shadow-sm transition-all cursor-pointer"
                >
                  <PenTool className="w-4 h-4 shrink-0" />
                  <span>Preencher por {otherPendingReSignGuests[0].name?.split(" ")[0] || "Acompanhante"}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLocation(getCheckinPath(true, activeGuestIndex))}
                  className="h-auto min-h-11 py-2.5 px-4 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs flex items-center justify-center gap-1.5 whitespace-normal leading-tight text-center cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Ver Minha Ficha</span>
                </Button>
              </div>
            </div>

            {/* Lista detalhada dos ocupantes com status visual isolado */}
            <div className="bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] p-3.5 space-y-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#8C6D32] block">
                Status Individual dos Hóspedes:
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {guestsList.map((g: any) => {
                  const gNeedsReSign = Boolean(g.needsReSignature)
                  const gDone = !gNeedsReSign && Boolean(g.hasCompletedCheckin)
                  const isCur = Number(g.index) === Number(activeGuestIndex)
                  const isCopied = copiedGuestLinkIndex === g.index

                  return (
                    <div
                      key={g.index}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                        gDone
                          ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                          : "bg-amber-50/80 border-amber-200 text-amber-950"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-xs truncate">
                            {g.name || `Hóspede ${g.index}`}
                          </span>
                          {Number(g.index) === 1 && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] font-semibold">
                              Titular
                            </span>
                          )}
                          {isCur && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#091E26] text-[#E5C98B] font-semibold">
                              Você
                            </span>
                          )}
                        </div>
                        <span className="text-[10.5px] flex items-center gap-1 mt-0.5 font-medium">
                          {gDone ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span className="text-emerald-700 font-semibold">Assinatura Atualizada ✓</span>
                            </>
                          ) : (
                            <>
                              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span className="text-amber-800 font-semibold">Re-assinatura Pendente</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="shrink-0 flex items-center gap-1">
                        {gNeedsReSign ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => {
                                setActiveGuestIndex(g.index)
                                setLocation(getCheckinPath(false, g.index))
                              }}
                              className="h-8 px-2.5 text-[11px] font-bold rounded-lg bg-amber-700 hover:bg-amber-800 text-white shadow-2xs cursor-pointer"
                            >
                              Assinar
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                const origin = typeof window !== "undefined" ? window.location.origin : ""
                                const url = `${origin}/pre-checkin/${encodeURIComponent(individualStayCode)}?guest=${g.index}&resign=1`
                                if (navigator.clipboard?.writeText) {
                                  navigator.clipboard.writeText(url)
                                  setCopiedGuestLinkIndex(g.index)
                                  setTimeout(() => setCopiedGuestLinkIndex(null), 2500)
                                }
                              }}
                              className="h-8 px-2 text-[11px] font-medium rounded-lg border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer"
                              title="Copiar link para enviar ao acompanhante"
                            >
                              {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                              <span className="hidden sm:inline ml-1">{isCopied ? "Copiado!" : "Copiar"}</span>
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setLocation(getCheckinPath(true, g.index))}
                            className="h-8 px-2 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100/70 cursor-pointer"
                          >
                            Ver Ficha
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ── Banner de Confirmação: Re-assinatura Concluída com Sucesso ─────────── */}
        {typeof window !== "undefined" && new URLSearchParams(window.location.search).get("resign_success") === "1" && !currentGuestNeedsReSignature && (
          <div className="p-4 sm:p-5 rounded-[22px] bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-emerald-800 text-white border border-[#C5A059]/45 shadow-md flex items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/15 border border-[#C5A059]/45 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-[#E5C98B]" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
                  ✓ Ficha de Check-in Re-assinada com Sucesso!
                </h3>
                <p className="text-xs text-white/85 leading-relaxed mt-0.5">
                  Todas as declarações atualizadas com as novas datas e acomodação foram autenticadas e enviadas para a portaria. O acesso ao condomínio está 100% liberado!
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ── Banner de Alerta: Reserva Cancelada ───────────────────────── */}
        {isCancelled && (
          <div className="rounded-[22px] border-2 border-rose-300 bg-rose-50/90 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-rose-600 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-rose-600 text-white text-[10px] font-bold px-2 py-0.5">
                      ✕ Reserva Cancelada
                    </Badge>
                    {reservation.cancelledAt && (
                      <span className="text-[11px] text-rose-700 font-medium">
                        Cancelada em {format(parseISO(reservation.cancelledAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-extrabold text-rose-950 mt-1">
                    Esta reserva foi cancelada
                  </h2>
                  <p className="text-xs sm:text-sm text-rose-800/90 mt-0.5">
                    Localizador: <strong className="font-mono font-bold text-rose-950">{reservation.code}</strong> • Flat {reservation.flatNumber}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors w-full sm:w-auto"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  <span>Falar no WhatsApp</span>
                </a>
                <a
                  href="https://corpflats.com.br"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-rose-300 hover:bg-rose-50 text-rose-900 text-xs font-bold shadow-2xs transition-colors w-full sm:w-auto"
                >
                  <span>Reservar Novas Datas</span>
                </a>
              </div>
            </div>

            <div className={`grid grid-cols-1 ${!hideFinancialForGuest ? "sm:grid-cols-2" : ""} gap-3 pt-1 text-xs`}>
              <div className="p-3.5 rounded-2xl bg-white/90 border border-rose-100 shadow-2xs space-y-1">
                <span className="text-[10px] font-bold text-rose-500 uppercase tracking-wider block">
                  Motivo do Cancelamento
                </span>
                <p className="font-semibold text-[#1E293B]">
                  {reservation.cancellationReason || "Cancelamento solicitado pelo responsável da reserva"}
                </p>
              </div>
              {!hideFinancialForGuest && (
                <div className="p-3.5 rounded-2xl bg-white/90 border border-rose-100 shadow-2xs space-y-1">
                  <span className="text-[10px] font-bold text-rose-500 uppercase tracking-wider block">
                    Reembolso & Estorno
                  </span>
                  <p className="font-semibold text-[#1E293B]">
                    {formatHonestGuestRefundText(reservation)}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Banner de Alerta: Pré-Reserva Expirada ────────────────────── */}
        {isExpiredPreReservation && !isCancelled && (
          <div className="rounded-[22px] border-2 border-amber-400 bg-amber-50 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-amber-600 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-amber-700 text-white text-[10px] font-bold px-2 py-0.5">
                      ⏳ Pré-Reserva Expirada
                    </Badge>
                    {(reservation.expiredAt || reservation.expiresAt) && (
                      <span className="text-[11px] text-amber-900 font-medium">
                        Expirou em {format(new Date(reservation.expiredAt || reservation.expiresAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-extrabold text-amber-950 mt-1">
                    O prazo desta pré-reserva expirou
                  </h2>
                  <p className="text-xs sm:text-sm text-amber-900/90 mt-0.5 leading-relaxed max-w-xl">
                    {hideFinancialForGuest ? (
                      <>A validade desta pré-reserva encerrou e o <strong>Flat {reservation.flatNumber}</strong> foi liberado automaticamente no calendário. Entre em contato com o solicitante responsável ou fale conosco no WhatsApp.</>
                    ) : (
                      <>Como o pagamento não foi confirmado dentro do tempo de validade estipulado, o <strong>Flat {reservation.flatNumber}</strong> foi liberado automaticamente no calendário.</>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                <a
                  href={`https://wa.me/${finalWaNumber}?text=${encodeURIComponent(
                    hideFinancialForGuest
                      ? `Olá! Minha pré-reserva (${reservation.code}) para o Flat ${reservation.flatNumber} (${checkinFormatted} a ${checkoutFormatted}) expirou. Poderiam me ajudar?`
                      : `Olá! Minha pré-reserva (${reservation.code}) para o Flat ${reservation.flatNumber} (${checkinFormatted} a ${checkoutFormatted}) expirou, mas ainda tenho interesse. Poderiam verificar a disponibilidade e valores novamente?`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors w-full sm:w-auto"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                  <span>Consultar Disponibilidade no WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Banner de Boas-vindas / Entrada Confirmada */}
        {selfCheckinNotice && (
          <div className="p-4 sm:p-5 rounded-[22px] bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-emerald-800 text-white border border-[#C5A059]/45 shadow-md flex items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-white/15 border border-[#C5A059]/45 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-[#E5C98B]" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold tracking-tight">
                  🎉 Entrada no Flat Confirmada com Sucesso!
                </h3>
                <p className="text-xs text-white/85 leading-relaxed mt-0.5">
                  Seja muito bem-vindo(a) ao Flat {reservation?.flatNumber}! A portaria e nossa equipe de atendimento já foram notificadas da sua chegada.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelfCheckinNotice(false)}
              className="text-white/80 hover:text-white text-xs font-bold px-2 py-1 rounded-lg bg-black/15 hover:bg-black/25 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* Banner de Aviso quando o Flat ainda está em preparação / antes do horário */}
        {selfCheckinPendingMessage && (
          <div className="p-4 sm:p-5 rounded-[22px] bg-amber-50 border border-amber-300 text-amber-950 shadow-sm flex items-start justify-between gap-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0 mt-0.5">
                <Clock className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold tracking-tight text-amber-950">
                  ⏳ Acomodação ainda em preparação
                </h3>
                <p className="text-xs sm:text-sm text-amber-900 leading-relaxed mt-1">
                  {selfCheckinPendingMessage}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelfCheckinPendingMessage(null)}
              className="text-amber-700 hover:text-amber-950 text-xs font-bold px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* ── Opção "Não sou eu o hóspede" (conversão direta para Portal do Solicitante) ── */}
        {canConvertToRequester && (
          <ConvertToRequesterBanner onClick={() => setConvertToRequesterOpen(true)} />
        )}

        {/* ── 1. Resumo da Estadia (Ocupantes, Check-in / Check-out, Modificar) ─────────── */}
        <Card className="bg-white rounded-[22px] border border-[#E7E0D5] shadow-sm shadow-[#091E26]/5 p-4 sm:p-6 space-y-4">
          {/* Alternância de Hóspede para reservas com múltiplos ocupantes */}
          {guestsList.length > 1 && (
            <div className="pb-3.5 border-b border-[#EFEAE2]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#5B6673] flex items-center gap-1.5 shrink-0">
                  <User className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                  Visualizando como:
                </span>
                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-[#F4EFE7] border border-[#E7E0D5] w-full sm:w-auto">
                  {guestsList.map((g: any, idx: number) => {
                    const gIdx = Number(g.index) || (idx + 1)
                    const isSelected = gIdx === activeGuestIndex
                    const isTitular = gIdx === 1
                    const gDisplayName = g.name && !g.name.startsWith("Hóspede ") 
                      ? g.name 
                      : (isTitular ? (reservation.guestName || `Hóspede ${gIdx}`) : `Hóspede ${gIdx}`)
                    const gNeedsReSign = Boolean(g.needsReSignature)
                    const gCheckinDone = !gNeedsReSign && Boolean(
                      g.hasCompletedCheckin || 
                      g.status === "CHECKED_IN" || 
                      g.fnrhSignedAt || 
                      (isTitular && guestsList.length === 1 && (reservation.fnhrCompleted || reservation.preCheckinCompleted))
                    )

                    return (
                      <button
                        key={gIdx}
                        type="button"
                        onClick={() => {
                          setActiveGuestIndex(gIdx)
                          try {
                            sessionStorage.setItem(`cf_active_guest_${reservation.code || code}`, String(gIdx))
                            localStorage.setItem(`cf_active_guest_${reservation.code || code}`, String(gIdx))
                            localStorage.setItem("corpflats_guest_name", gDisplayName)
                            const url = new URL(window.location.href)
                            url.searchParams.set("guest", String(gIdx))
                            window.history.replaceState({}, "", url.toString())
                          } catch {}
                        }}
                        className={`inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer max-w-full ${
                          isSelected
                            ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                            : gNeedsReSign
                            ? "bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300"
                            : gCheckinDone
                            ? "bg-white hover:bg-emerald-50 text-[#091E26] border border-[#E7E0D5]"
                            : "bg-white hover:bg-[#FAF7F2] text-[#5B6673] border border-[#E7E0D5]"
                        }`}
                      >
                        <span className="truncate max-w-[160px] sm:max-w-[220px]">{gDisplayName}</span>
                        {isTitular && (
                          <span className={`text-[9.5px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                            isSelected ? "bg-white/15 text-white" : "bg-[#FAF7F2] text-[#5B6673] border border-[#E7E0D5]"
                          }`}>
                            Titular
                          </span>
                        )}
                        {gNeedsReSign ? (
                          <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 shrink-0 ${
                            isSelected ? "bg-amber-400 text-amber-950 font-black" : "bg-amber-100 text-amber-900"
                          }`}>
                            ⚠️ Re-assinar
                          </span>
                        ) : gCheckinDone ? (
                          <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 shrink-0 ${
                            isSelected ? "bg-emerald-500/30 text-emerald-100" : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          }`}>
                            ✓ Assinado
                          </span>
                        ) : (
                          <span className={`text-[9.5px] font-medium px-1.5 py-0.5 rounded shrink-0 ${
                            isSelected ? "bg-white/10 text-white/85" : "bg-[#FAF7F2] text-[#5B6673]"
                          }`}>
                            Pendente
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Resumo Rápido: Quantidade de Pessoas & Configuração de Cama */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="px-3.5 py-2.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white border border-[#C5A059]/35 text-[#0F3D4C] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <span className="block text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-[#8C6D32]">
                  Hóspedes
                </span>
                <span className="block text-xs sm:text-sm font-extrabold text-[#091E26] truncate">
                  {guestCountLabel}
                </span>
              </div>
            </div>
            <div className="px-3.5 py-2.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white border border-[#C5A059]/35 text-[#0F3D4C] flex items-center justify-center shrink-0">
                <BedDouble className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <span className="block text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-[#8C6D32]">
                  Tipo de Cama
                </span>
                <span className="block text-xs sm:text-sm font-extrabold text-[#091E26] leading-tight">
                  {bedConfigLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Grid de Entrada e Saída */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-2 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[#8C6D32] font-extrabold uppercase text-[10px] tracking-[0.12em] block">
                    Check-in (Entrada)
                  </span>
                  {hasEnteredFlat ? (
                    <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 font-bold text-[10px] rounded-full">
                      ✓ Entrada Confirmada
                    </Badge>
                  ) : currentGuestNeedsReSignature ? (
                    <Badge variant="outline" className="bg-amber-100 text-amber-900 border-amber-300 font-bold text-[10px] rounded-full animate-pulse">
                      ⚠️ Re-assinatura Obrigatória
                    </Badge>
                  ) : otherPendingReSignGuests.length > 0 ? (
                    <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 font-bold text-[10px] rounded-full whitespace-normal text-left">
                      ✓ Seu Check-in Ok • Acompanhante Pendente
                    </Badge>
                  ) : isCurrentGuestPreCheckinDone ? (
                    <Badge variant="outline" className="bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45 font-bold text-[10px] rounded-full">
                      ✓ Dados Enviados
                    </Badge>
                  ) : (
                    <span className="text-[10px] font-bold text-[#0F3D4C] bg-white border border-[#E7E0D5] px-2 py-0.5 rounded-full">
                      Autoatendimento
                    </span>
                  )}
                </div>
                <span className="text-sm sm:text-base font-extrabold text-[#091E26] block mt-1">
                  {checkinFormatted}
                </span>
                <span className="text-[11px] text-[#5B6673] font-medium flex items-center gap-1 mt-0.5">
                  <Clock className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>A partir das {data?.checkinTime || "14:00"} (antecipado por cortesia mediante disponibilidade)</span>
                </span>
              </div>

              {currentGuestNeedsReSignature ? (
                <div className="space-y-2 mt-1">
                  <div className="p-2.5 rounded-xl bg-amber-100/90 border border-amber-300 text-amber-950 text-xs font-medium leading-snug">
                    <span className="font-bold block text-amber-900 mb-0.5">⚠️ Assinatura Atualizada Obrigatória</span>
                    Sua reserva teve as datas ou acomodação alteradas. É obrigatório assinar a declaração atualizada para liberar o acesso ao condomínio.
                  </div>
                  <Button
                    type="button"
                    onClick={() => setLocation(getCheckinPath(false))}
                    className="w-full h-auto min-h-10 py-2 px-3 whitespace-normal leading-tight text-xs sm:text-sm font-bold rounded-xl bg-amber-700 hover:bg-amber-800 text-white shadow-xs transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <PenTool className="w-4 h-4 shrink-0" />
                    <span>Assinar Termo Atualizado</span>
                  </Button>
                </div>
              ) : otherPendingReSignGuests.length > 0 ? (
                <div className="space-y-2 mt-1">
                  <div className="p-2.5 rounded-xl bg-emerald-50/90 border border-emerald-200 text-emerald-950 text-xs font-medium leading-snug">
                    <span className="font-bold block text-emerald-900 mb-0.5">✓ Sua Assinatura está Atualizada</span>
                    Aguardando preenchimento de <strong>{otherPendingReSignGuests.map((g: any) => g.name || `Hóspede ${g.index}`).join(", ")}</strong> para liberação na portaria.
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={() => {
                        const targetG = otherPendingReSignGuests[0]
                        setActiveGuestIndex(targetG.index)
                        setLocation(getCheckinPath(false, targetG.index))
                      }}
                      className="flex-1 min-w-[140px] h-auto min-h-9 py-2 px-3 whitespace-normal leading-tight text-center text-xs font-bold rounded-xl bg-amber-700 hover:bg-amber-800 text-white shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                      <span>Preencher por {otherPendingReSignGuests[0].name?.split(" ")[0] || "Acompanhante"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setLocation(getCheckinPath(true))}
                      className="flex-1 sm:flex-initial h-auto min-h-9 py-2 px-3 whitespace-normal leading-tight text-center text-xs font-bold rounded-xl border-[#E7E0D5] bg-white text-[#0F3D4C] hover:border-[#C5A059] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>Ver Minha Ficha</span>
                    </Button>
                  </div>
                </div>
              ) : hasEnteredFlat ? (
                <div className="space-y-1.5 mt-1">
                  <div className="w-full h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Entrada Realizada no Flat</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLocation(getCheckinPath(true))}
                    className="text-[11px] font-semibold text-[#0F3D4C] hover:underline text-center w-full"
                  >
                    Ver Dados do Check-in
                  </button>
                </div>
              ) : isPreCheckinDone ? (
                <div className="space-y-1.5 mt-1">
                  {canConfirmSelfCheckin ? (
                    <Button
                      type="button"
                      disabled={confirmingSelfCheckin}
                      onClick={() => handleConfirmSelfCheckin(individualStayCode)}
                      className="w-full h-auto min-h-10 py-2 px-3 whitespace-normal leading-tight text-center text-xs sm:text-sm font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-all active:scale-95 flex items-center justify-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{confirmingSelfCheckin ? "Confirmando..." : "📍 Já Cheguei no Flat (Confirmar Entrada)"}</span>
                    </Button>
                  ) : data?.isCheckinToday ? (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] leading-snug">
                      <strong className="block font-bold text-amber-950 mb-0.5">🧹 Aguardando Liberação do Flat</strong>
                      Seu pré-check-in já está concluído! Lembramos que nosso check-in oficial é <strong>a partir das {data?.checkinTime || "14:00"}</strong> — o check-in antecipado é uma <strong>cortesia mediante disponibilidade</strong> (não é uma regra fixa). Assim que a camareira finalizar a limpeza, você receberá o aviso no WhatsApp!
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-white border border-[#E7E0D5] text-[#1E293B] text-[11px] leading-snug">
                      <strong className="block font-bold text-[#091E26] mb-0.5">✓ Pré-Check-in Digital Concluído</strong>
                      Seus dados já estão prontos para a recepção! No dia da chegada, nosso check-in oficial é <strong>a partir das {data?.checkinTime || "14:00"}</strong> (com check-in antecipado como cortesia mediante disponibilidade).
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setLocation(getCheckinPath(true))}
                    className="text-[11px] font-semibold text-[#0F3D4C] hover:underline text-center w-full"
                  >
                    Ver Dados do Check-in
                  </button>
                </div>
              ) : isPreReservaUnpaid ? (
                <div className="space-y-2 mt-1">
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] leading-snug">
                    <strong className="block font-bold text-amber-950 mb-0.5">🔒 Check-in Digital Aguardando Pagamento</strong>
                    Apenas após a confirmação do pagamento sua reserva estará confirmada para liberar o check-in digital e o envio para a recepção/portaria.
                  </div>
                  <Button
                    type="button"
                    disabled
                    className="w-full h-auto min-h-10 py-2 px-3 whitespace-normal leading-tight text-xs font-bold rounded-xl bg-[#E7E0D5] text-[#5B6673] cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4 shrink-0" />
                    <span>Pré-Check-in Digital (Aguardando Pagamento)</span>
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  onClick={() => setLocation(getCheckinPath(false))}
                  className="w-full h-auto min-h-10 py-2 px-3 whitespace-normal leading-tight text-xs sm:text-sm font-bold rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 shadow-xs transition-all active:scale-95 flex items-center justify-center gap-2 mt-1"
                >
                  <FileText className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  <span>Pré-Check-in Digital</span>
                </Button>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-2 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[#8C6D32] font-extrabold uppercase text-[10px] tracking-[0.12em] block">
                    Check-out (Saída)
                  </span>
                  {reservation.status === "completed" || reservation.actualCheckoutAt ? (
                    <Badge variant="outline" className="bg-[#F4EFE7] text-[#5B6673] border-[#E7E0D5] font-bold text-[10px] rounded-full">
                      ✓ Saída Realizada
                    </Badge>
                  ) : (
                    <span className="text-[10px] font-bold text-[#0F3D4C] bg-white border border-[#E7E0D5] px-2 py-0.5 rounded-full">
                      Autoatendimento
                    </span>
                  )}
                </div>
                <span className="text-sm sm:text-base font-extrabold text-[#091E26] block mt-1">
                  {checkoutFormatted}
                </span>
                <span className="text-[11px] text-[#5B6673] font-medium flex items-center gap-1 mt-0.5">
                  <Clock className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>Até as {data?.checkoutTime || "12:00"}</span>
                </span>
              </div>

              <Button
                type="button"
                onClick={() => setLocation(`/checkout/${encodeURIComponent(individualStayCode)}`)}
                className="w-full h-10 text-xs sm:text-sm font-bold rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 shadow-xs transition-all active:scale-95 flex items-center justify-center gap-2 mt-1"
              >
                <DoorOpen className="w-4 h-4 text-[#E5C98B] shrink-0" />
                <span>{reservation.status === "completed" || reservation.actualCheckoutAt ? "Ver Confirmação de Saída" : "Check-out Expresso"}</span>
              </Button>
            </div>
          </div>

          {/* Autoatendimento de Nota Fiscal (NFS-e) após Check-out direto no Portal do Hóspede */}
          {isStayAlreadyClosed && !isCancelled && !hideFinancialForGuest && individualStayCode && (
            <CheckoutNfseRequestCard
              code={individualStayCode}
              onInvoiceEmitted={() => fetchPortalData(code, true)}
            />
          )}

          {/* Ações da Reserva (Modificação de Datas e Hóspedes) */}
          {(() => {
            const directChannels = ["whatsapp", "site", "site_direto", "site_proprio", "direta", "direto", "direct", "balcao"]
            const channelRawLower = String(reservation.channel || "").trim().toLowerCase()
            const isDirect = directChannels.includes(channelRawLower)
            const isCancelledLocal = reservation.status === "cancelada" || reservation.status === "CANCELLED"
            const canModify = isDirect && !isCancelledLocal && !hideFinancialForGuest

            if (!canModify) return null

            const channelDisplayName =
              ["whatsapp", "direta", "direto", "direct", "whats", "zapi"].includes(channelRawLower)
                ? "WhatsApp"
                : channelRawLower === "balcao"
                  ? "Recepção / Balcão"
                  : "Site CorpFlats"

            return (
              <div className="pt-3 border-t border-[#EFEAE2] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="text-xs text-[#5B6673] flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                  <span>
                    {isPreReservaUnpaid ? "Pré-reserva via" : "Reserva confirmada via"} <strong className="text-[#091E26]">{channelDisplayName}</strong> • Precisa ajustar sua estadia?
                  </span>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleOpenModifyModal()}
                  className="h-9 px-3.5 rounded-xl border border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs transition-all active:scale-95 shrink-0"
                >
                  <Calendar className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>Modificar Reserva</span>
                </Button>
              </div>
            )
          })()}
        </Card>

        {/* ── 1.5 Card Financeiro em Destaque (Zona 1: APENAS quando Cancelada, Expirada ou Pendente de Pagamento) ── */}
        {isCancelled ? (
          <Card className="bg-white rounded-[22px] border border-rose-200/90 shadow-sm p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center font-black text-sm shadow-2xs shrink-0">
                  <Ban className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[#091E26]">
                    {hideFinancialForGuest ? "Reserva Cancelada" : "Encerramento Financeiro"}
                  </h2>
                  <span className="text-xs text-[#5B6673]">
                    Reserva cancelada • Serviços e acessos suspensos
                  </span>
                </div>
              </div>
              <Badge className="bg-rose-600 text-white font-bold text-xs py-1 px-3">
                ✕ Cancelada
              </Badge>
            </div>
            <div className="p-4 bg-rose-50/70 rounded-2xl border border-rose-200 text-xs text-rose-900 space-y-1">
              <p className="font-bold">
                {hideFinancialForGuest
                  ? "Esta hospedagem foi cancelada. Para mais informações, contate o solicitante responsável pela reserva."
                  : formatHonestGuestRefundText(reservation)}
              </p>
              {reservation.cancellationReason && (
                <p className="text-rose-700 text-[11px]">
                  Motivo registrado: {reservation.cancellationReason}
                </p>
              )}
            </div>
          </Card>
        ) : isExpiredPreReservation ? (
          <Card className="bg-white rounded-[22px] border border-amber-300 shadow-sm p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 border border-amber-300 flex items-center justify-center font-black text-sm shadow-2xs shrink-0">
                  <Clock className="w-5 h-5 text-amber-600" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-[#091E26]">
                    {hideFinancialForGuest ? "Pré-Reserva Expirada" : "Prazo de Pagamento Expirado"}
                  </h2>
                  <span className="text-xs text-[#5B6673]">
                    {hideFinancialForGuest
                      ? "A validade desta pré-reserva encerrou."
                      : "A validade desta pré-reserva encerrou e o link de pagamento foi suspenso"}
                  </span>
                </div>
              </div>
              <Badge className="bg-amber-600 text-white font-bold text-xs py-1 px-3">
                ⏳ Expirada
              </Badge>
            </div>
            <div className="p-4 bg-amber-50/80 rounded-2xl border border-amber-200 text-xs text-amber-950 space-y-3">
              <p className="leading-relaxed">
                {hideFinancialForGuest
                  ? "A validade desta pré-reserva encerrou. Caso precise de novas datas, entre em contato com o solicitante responsável ou fale conosco no WhatsApp."
                  : <>Caso você ainda deseje se hospedar conosco neste período, clique no botão abaixo para falar com nossa equipe no WhatsApp. Vamos <strong>consultar a disponibilidade e os valores novamente</strong> e reativar sua pré-reserva em instantes!</>}
              </p>
              <a
                href={`https://wa.me/${finalWaNumber}?text=${encodeURIComponent(`Olá! Minha pré-reserva (${reservation.code}) para o Flat ${reservation.flatNumber} expirou, mas ainda tenho interesse.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors"
              >
                <WhatsAppIcon className="w-4 h-4" />
                <span>Falar no WhatsApp</span>
              </a>
            </div>
          </Card>
        ) : (!isPaid && !isFaturadoBoleto) ? (
          <Card className="bg-white rounded-[22px] border-2 border-[#C5A059] shadow-md shadow-[#091E26]/8 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 flex items-center justify-center shrink-0">
                  <QrCode className="w-4.5 h-4.5" />
                </div>
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                    {hideFinancialForGuest
                      ? "Status da Reserva"
                      : isConfirmedUnpaid
                        ? (isCollectAtCheckin ? "Pagamento no Check-in" : "Reserva Confirmada • Pagamento Pendente")
                        : "Confirmação Imediata"}
                  </span>
                  <h2 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                    {hideFinancialForGuest
                      ? (isConfirmedUnpaid ? "Reserva Confirmada" : "Reserva Gerenciada pelo Solicitante")
                      : isConfirmedUnpaid
                        ? (isCollectAtCheckin ? "Pagamento Previsto no Check-in" : "Concluir Pagamento da Estadia")
                        : "Concluir Pagamento da Reserva"}
                  </h2>
                </div>
              </div>

              <span className={`px-2.5 py-1 rounded-full border text-[10.5px] font-bold ${
                isConfirmedUnpaid
                  ? (hideFinancialForGuest
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/50")
                  : "bg-amber-50 text-amber-900 border-amber-300"
              }`}>
                {hideFinancialForGuest
                  ? (isConfirmedUnpaid ? "✓ Confirmada" : "⏳ Em Confirmação")
                  : isConfirmedUnpaid
                    ? (isCollectAtCheckin ? "✓ Confirmada • Check-in" : "✓ Confirmada • Saldo Pendente")
                    : "⏳ Aguardando Pagamento"}
              </span>
            </div>

            {hideFinancialForGuest ? (
              isConfirmedUnpaid ? (
                <div className="p-4 rounded-2xl border bg-emerald-50 border-emerald-200 text-emerald-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <span className="font-bold block text-sm">Reserva Confirmada</span>
                      <span className="text-xs text-emerald-800">
                        {requesterName ? `Reserva confirmada e gerenciada por ${requesterName}.` : "Reserva confirmada e gerenciada pelo solicitante responsável."}
                      </span>
                    </div>
                  </div>
                  <Badge className="bg-emerald-600 text-white font-bold text-xs py-1 px-3 shrink-0">
                    ✓ Confirmada
                  </Badge>
                </div>
              ) : (
                <div className="p-4 rounded-2xl border bg-amber-50 border-amber-200 text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                    <div>
                      <span className="font-bold block text-sm">Aguardando Confirmação</span>
                      <span className="text-xs text-amber-800">
                        {requesterName ? `Reserva gerenciada por ${requesterName}.` : "Reserva gerenciada pelo solicitante responsável."}
                      </span>
                    </div>
                  </div>
                  <Badge className="bg-amber-600 text-white font-bold text-xs py-1 px-3 shrink-0">
                    ⏳ Em Confirmação
                  </Badge>
                </div>
              )
            ) : (
              <>
                <div className={`grid grid-cols-1 ${paidAmount > 0 ? "sm:grid-cols-3" : "sm:grid-cols-2"} gap-2.5 text-xs`}>
                  <div className="p-3 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
                    <span className="text-[#5B6673] font-bold uppercase text-[10px] block">Valor no Cartão de Crédito</span>
                    <span className="text-sm sm:text-base font-extrabold font-mono text-[#091E26] block mt-0.5">
                      R$ {cardPendingAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </span>
                  </div>

                  {paidAmount > 0 && (
                    <div className="p-3 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
                      <span className="text-[#5B6673] font-bold uppercase text-[10px] block">Valor Recebido</span>
                      <span className="text-sm sm:text-base font-extrabold font-mono block mt-0.5 text-[#5B6673]">
                        R$ {paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  )}

                  <div className="p-3 bg-emerald-50/85 rounded-2xl border border-emerald-200">
                    <span className="text-emerald-800 font-bold uppercase text-[10px] block">
                      {hasPixDiscount
                        ? (isStandardMarkup ? "Valor com Desconto no PIX (-5%)" : "Valor com Desconto no PIX")
                        : "Valor no PIX"}
                    </span>
                    <span className="text-sm sm:text-base font-extrabold font-mono text-emerald-700 block mt-0.5">
                      R$ {pendingAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </span>
                    {chargesSubtotalInPortal > 0 && ratesSubtotalInPortal > 0 && (
                      <span className="text-[10.5px] font-medium text-emerald-800/80 block mt-0.5">
                        Diárias: R$ {ratesSubtotalInPortal.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} + Taxa de Limpeza: R$ {chargesSubtotalInPortal.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="space-y-4 pt-1">
                  {reservation.status === "pre_reserva" && reservation.expiresAt && (
                    <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2.5">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <span className="font-bold block">
                          ⏳ Validade desta Pré-Reserva: até {format(new Date(reservation.expiresAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                        </span>
                        <span className="text-[11px] text-amber-800 block">
                          Conclua o pagamento dentro deste prazo para confirmar sua reserva. Após esse horário sem confirmação de pagamento, a pré-reserva expira automaticamente e o flat é liberado.
                        </span>
                      </div>
                    </div>
                  )}

                  {reservation.status !== "pre_reserva" &&
                    reservation.pendingStayExtension?.isPreReservationHold &&
                    reservation.pendingStayExtension?.status === "pending_payment" &&
                    reservation.pendingStayExtension?.expiresAt && (
                      <div className="p-3.5 rounded-2xl bg-amber-50 border border-dashed border-amber-400 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="font-bold block">
                              ⏳ Pré-Reserva de +{reservation.pendingStayExtension.extraNights || 1} Diária(s) Extra(s): até {format(new Date(reservation.pendingStayExtension.expiresAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                            </span>
                            <span className="text-[11px] text-amber-800 block leading-relaxed">
                              Conclua o pagamento do saldo adicional dentro deste prazo para confirmar a prorrogação. Caso o tempo expire, apenas a(s) diária(s) extra(s) será(ão) cancelada(s) e sua reserva original permanecerá 100% confirmada.
                            </span>
                          </div>
                        </div>
                        <HoldCountdownBadge
                          expiresAt={reservation.pendingStayExtension.expiresAt}
                          onExpire={() => fetchPortalData()}
                        />
                      </div>
                    )}

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-[#091E26] block">
                      Selecione ou altere a forma de pagamento:
                    </Label>
                    <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#F4EFE7] border border-[#E7E0D5] rounded-2xl">
                      <button
                        type="button"
                        onClick={() => handleChangePaymentMethod("pix")}
                        disabled={changingMethod}
                        className={`p-2.5 rounded-xl text-left transition-all flex items-center justify-center sm:justify-start gap-2 ${
                          paymentMethodTab === "pix"
                            ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                            : "text-[#5B6673] hover:text-[#091E26]"
                        }`}
                      >
                        <QrCode className="w-4 h-4 shrink-0" />
                        <div>
                          <span className="font-extrabold text-xs block leading-tight">
                            {hasPixDiscount
                              ? (isStandardMarkup ? "PIX (-5% OFF)" : "PIX (Com Desconto)")
                              : "PIX Instantâneo"}
                          </span>
                          <span className={`text-[10px] hidden sm:block ${paymentMethodTab === "pix" ? "text-white/75" : "text-[#5B6673]"}`}>
                            R$ {pendingAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} • Baixa Imediata
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleChangePaymentMethod("card")}
                        disabled={changingMethod}
                        className={`p-2.5 rounded-xl text-left transition-all flex items-center justify-center sm:justify-start gap-2 ${
                          paymentMethodTab === "card"
                            ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                            : "text-[#5B6673] hover:text-[#091E26]"
                        }`}
                      >
                        <CreditCard className="w-4 h-4 shrink-0" />
                        <div>
                          <span className="font-extrabold text-xs block leading-tight">Cartão de Crédito</span>
                          <span className={`text-[10px] hidden sm:block ${paymentMethodTab === "card" ? "text-white/75" : "text-[#5B6673]"}`}>
                            R$ {cardPendingAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} • Mercado Pago
                          </span>
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Aba PIX */}
                  {paymentMethodTab === "pix" && (
                    <div id="secao-pix-pagamento" className="p-4 sm:p-6 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-4 text-center">
                      {copiedPix && (
                        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 animate-in fade-in slide-in-from-top-1 shadow-sm">
                          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Código PIX copiado com sucesso! Abra o app do seu banco e cole para pagar.</span>
                        </div>
                      )}

                      <div className="space-y-1">
                        <span className="text-sm font-extrabold text-[#091E26] block">
                          Pague via PIX com Baixa Automática
                        </span>
                        <span className="text-xs text-[#5B6673] block max-w-md mx-auto">
                          Abra o aplicativo do seu banco, escolha <strong>Pagar com PIX</strong> e escaneie o QR Code abaixo ou copie o código:
                        </span>
                      </div>

                      {/* QR Code */}
                      {reservation.pixCopiaECola ? (
                        <div className="inline-block p-3 bg-white rounded-2xl border border-[#E7E0D5] shadow-sm">
                          <img
                            src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(reservation.pixCopiaECola)}`}
                            alt="QR Code PIX Banco Inter"
                            className="w-44 h-44 sm:w-48 sm:h-48 mx-auto"
                          />
                        </div>
                      ) : (
                        <div className="p-6 bg-white rounded-2xl border border-[#E7E0D5] text-xs text-[#5B6673]">
                          Gerando cobrança PIX oficial...
                        </div>
                      )}

                      {/* Código Copia e Cola */}
                      {reservation.pixCopiaECola && (
                        <div className="space-y-2 max-w-lg mx-auto">
                          <div className="flex flex-wrap items-center gap-1.5 p-2 bg-white rounded-xl border border-[#E7E0D5] text-left">
                            <span className="font-mono text-[11px] text-[#5B6673] truncate flex-1 min-w-[140px] px-1 select-all">
                              {reservation.pixCopiaECola}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              onClick={handleCopyPix}
                              className={`w-full sm:w-auto h-9 px-3.5 rounded-lg text-xs font-extrabold gap-1.5 shrink-0 transition-all ${
                                copiedPix
                                  ? "bg-emerald-600 text-white"
                                  : "bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50"
                              }`}
                            >
                              {copiedPix ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />}
                              <span>{copiedPix ? "Copiado!" : "Copiar Código PIX"}</span>
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* Ações e Polling */}
                      <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleCheckPaymentStatus}
                          disabled={checkingPayment}
                          className="w-full sm:w-auto h-auto min-h-10 py-2 px-4 rounded-xl text-xs font-bold bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] gap-2 whitespace-normal leading-tight text-center shadow-2xs active:scale-95 transition-all"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-[#C5A059] shrink-0 ${checkingPayment ? "animate-spin" : ""}`} />
                          <span>{checkingPayment ? "Consultando Banco Inter..." : "Já fiz o PIX • Verificar Pagamento"}</span>
                        </Button>
                      </div>

                      {paymentPendingFeedback && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2.5 text-left max-w-md mx-auto animate-in fade-in">
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="font-bold block">Aguardando registro no Banco Inter</span>
                            <p className="text-[11.5px] text-amber-800 leading-relaxed">
                              Se você acabou de pagar no app do seu banco, pode levar de 15 a 30 segundos para o sistema bancário registrar a compensação. Aguarde alguns instantes e clique novamente em <strong>Verificar Pagamento</strong>.
                            </p>
                          </div>
                        </div>
                      )}

                      {paymentSuccessNotice && (
                        <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-xs text-emerald-900 flex items-center gap-2.5 text-left max-w-md mx-auto animate-in fade-in shadow-xs">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div>
                            <span className="font-bold block text-sm">Pagamento Confirmado!</span>
                            <span className="text-[11.5px] text-emerald-800">Seu PIX foi identificado com sucesso no Banco Inter. Sua reserva está confirmada!</span>
                          </div>
                        </div>
                      )}

                      <div className="text-[11px] text-emerald-700 flex items-center justify-center gap-1.5 font-medium">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping shrink-0" />
                        <span>Verificação automática ativa em tempo real. Assim que pagar, sua página será atualizada!</span>
                      </div>
                    </div>
                  )}

                  {/* Aba Cartão de Crédito (Mercado Pago) */}
                  {paymentMethodTab === "card" && (
                    <div className="p-4 sm:p-6 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-4 text-center">
                      <div className="space-y-1">
                        <span className="text-sm font-extrabold text-[#091E26] block">
                          Pagamento no Cartão de Crédito
                        </span>
                        <span className="text-xs text-[#5B6673] block max-w-md mx-auto">
                          Pagamento 100% seguro processado pelo <strong>Mercado Pago Checkout Pro</strong> com todas as bandeiras.
                        </span>
                      </div>

                      <div className="max-w-md mx-auto p-4 bg-white rounded-2xl border border-[#E7E0D5] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs border-b border-[#EFEAE2] pb-2">
                          <span className="text-[#5B6673]">Valor no Cartão de Crédito:</span>
                          <strong className="text-[#091E26] text-sm font-mono">
                            R$ {cardPendingAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </strong>
                        </div>

                        {reservation.mpInitPoint ? (
                          <a
                            href={reservation.mpInitPoint}
                            target="_blank"
                            rel="noreferrer"
                            className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm whitespace-normal leading-tight text-center shadow-md active:scale-95 transition-all"
                          >
                            <CreditCard className="w-4 h-4 text-[#E5C98B] shrink-0" />
                            <span>Pagar no Cartão (Mercado Pago)</span>
                            <ExternalLink className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                          </a>
                        ) : (
                          <Button
                            type="button"
                            onClick={() => handleChangePaymentMethod("card")}
                            disabled={changingMethod}
                            className="w-full h-auto min-h-11 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm whitespace-normal leading-tight text-center shadow-md gap-2"
                          >
                            <CreditCard className="w-4 h-4 text-[#E5C98B] shrink-0" />
                            <span>{changingMethod ? "Gerando link de pagamento..." : "Gerar Link de Pagamento no Cartão"}</span>
                          </Button>
                        )}

                        <div className="pt-2 border-t border-[#EFEAE2]">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleCheckPaymentStatus}
                            disabled={checkingPayment}
                            className="w-full h-auto py-1.5 px-2 text-xs text-[#0F3D4C] hover:bg-[#FAF7F2] font-semibold gap-1.5 whitespace-normal leading-tight text-center"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 text-[#C5A059] shrink-0 ${checkingPayment ? "animate-spin" : ""}`} />
                            <span>Já realizei o pagamento no cartão (Verificar)</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Boletos / Notas Fiscais vinculados se existirem em reserva pendente */}
                <FinancialDocumentsSection
                  boletos={Array.isArray(data?.boletos) ? data.boletos : []}
                  preBoletos={Array.isArray(data?.preBoletos) ? data.preBoletos : []}
                  nfseInvoices={Array.isArray(data?.nfseInvoices) ? data.nfseInvoices : []}
                  title="Boletos & Notas Fiscais (NFS-e) desta Reserva"
                />
              </>
            )}
          </Card>
        ) : null}

        {/* ── 2. Card: Acomodação & Chave de Acesso / Portaria 24h ───────────── */}
        <Card
          id="secao-chave"
          className="scroll-mt-24 bg-white rounded-[22px] border border-[#E7E0D5] shadow-sm shadow-[#091E26]/5 p-4 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                  Acesso & Portaria 24h
                </span>
                <h2 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                  {reservation.roomCategory || "Flat Studio Executivo Soho"}
                </h2>
              </div>
            </div>

            <Badge className={
              isCancelled
                ? "bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10.5px] rounded-full"
                : data.isCheckinToday 
                  ? (isFlatReadyEffective ? "bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10.5px] rounded-full" : (isActivelyCleaning || !isPastOrExact14h ? "bg-amber-50 text-amber-900 border border-amber-200 font-bold text-[10.5px] rounded-full" : "bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10.5px] rounded-full"))
                  : "bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10.5px] rounded-full"
            }>
              {isCancelled
                ? "✕ Reserva Cancelada"
                : data.isCheckinToday 
                  ? (isFlatReadyEffective
                      ? "✨ Flat Pronto e Limpo"
                      : (isFlatClean && isMinibarPendingEarly
                          ? "🧊 Conferência de Frigobar"
                          : (isActivelyCleaning ? "🧹 Em Higienização" : (isPastOrExact14h ? "🔑 Check-in Liberado" : "🧹 Em Higienização"))))
                  : "✨ Flat Confirmado & Preparado"
              }
            </Badge>
          </div>

          <div className="p-4 sm:p-5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#091E26] border border-[#C5A059]/55 text-[#E5C98B] flex items-center justify-center font-extrabold text-lg font-mono shadow-xs shrink-0">
                  {reservation.flatNumber}
                </div>
                <div>
                  <span className="text-sm sm:text-base font-extrabold text-[#091E26] block">
                    Apartamento {reservation.flatNumber}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] font-bold text-[#0F3D4C] mt-0.5 mb-1">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                      <span>{guestCountLabel}</span>
                    </span>
                    <span className="text-[#C5A059]" aria-hidden="true">•</span>
                    <span className="inline-flex items-center gap-1">
                      <BedDouble className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                      <span>{bedConfigLabel}</span>
                    </span>
                  </div>
                  <span className="text-xs text-[#5B6673]">
                    Dirija-se à <strong className="text-[#091E26]">portaria 24h</strong> e informe seu <strong className="text-[#091E26]">nome</strong> e o número do flat.
                  </span>
                </div>
              </div>

              {Boolean(accessCode && !isCancelled && !isExpiredPreReservation && (isPaid || isB2b || isFaturadoBoleto || !isPreReservaUnpaid) && ((data.isCheckinToday && (isPastOrExact14h || isFlatReadyEffective)) || reservation.status === "in_house" || reservation.status === "checkin")) && (
                <div className="p-2.5 px-3 bg-white rounded-xl border border-[#E7E0D5] flex flex-wrap items-center justify-between gap-3 shadow-2xs shrink-0">
                  <div>
                    <span className="text-[9.5px] text-[#8C6D32] uppercase font-bold tracking-wider block">
                      Código Portaria 24h
                    </span>
                    <span className="font-mono text-sm sm:text-base font-extrabold text-[#091E26]">
                      {accessCode}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleCopyKey}
                    className="h-8 px-2.5 rounded-lg text-xs font-bold border-[#E7E0D5] hover:border-[#C5A059] bg-white text-[#0F3D4C] flex items-center gap-1.5"
                  >
                    {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />}
                    <span>{copiedKey ? "Copiada!" : "Copiar"}</span>
                  </Button>
                </div>
              )}
            </div>

            {/* Aviso de Retenção Automática da Senha da Porta por Restrição Cadastral de Frigobar */}
            {Boolean((reservation as any).minibarRestrictionHold?.active) && !isCancelled && (
              <div className="p-4 rounded-2xl bg-[#091E26] text-white border border-[#C5A059]/50 space-y-2.5 shadow-md">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-[#C5A059] shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0 flex-1">
                    <span className="text-xs font-extrabold text-[#E5C98B] block">
                      Liberação da Senha Aguardando Regularização de Frigobar
                    </span>
                    <p className="text-[11.5px] text-slate-200 leading-relaxed">
                      {(reservation as any).minibarRestrictionHold.message}
                      {Number((reservation as any).minibarRestrictionHold.totalWithCharges || 0) > 0 && (
                        <>
                          {" "}Saldo atualizado:{" "}
                          <strong className="text-[#E5C98B] font-mono">
                            R${" "}
                            {Number((reservation as any).minibarRestrictionHold.totalWithCharges).toLocaleString("pt-BR", {
                              minimumFractionDigits: 2
                            })}
                          </strong>{" "}
                          (Reserva {(reservation as any).minibarRestrictionHold.originReservationCode}).
                        </>
                      )}
                    </p>
                  </div>
                </div>
                {(reservation as any).minibarRestrictionHold.paymentUrl && (
                  <a
                    href={(reservation as any).minibarRestrictionHold.paymentUrl}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#134D5F] text-white border border-[#C5A059]/60 font-extrabold text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <span>Regularizar Agora e Liberar Senha Automaticamente</span>
                  </a>
                )}
              </div>
            )}

            {/* Status de Check-in e Governança no Dia da Chegada */}
            {data.isCheckinToday && !isCancelled && (
              <>
                {!isFlatReadyEffective && (isActivelyCleaning || !isPastOrExact14h) ? (
                  <div className="space-y-3">
                    {isFlatClean && isMinibarPendingEarly ? (
                      <div className="p-3.5 bg-amber-50/90 border border-amber-200/80 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <span className="font-bold block text-amber-950">Apartamento Higienizado • Aguardando Conferência de Frigobar 🧊</span>
                          <p className="leading-relaxed">
                            A limpeza do seu flat já foi concluída! Para liberar o <strong>check-in antecipado</strong>, nossa equipe de abastecimento está realizando a conferência de frigobar. O horário oficial de check-in é a partir das <strong>14:00</strong>.
                          </p>
                          <p className="text-[11px] text-amber-800/90 pt-1 border-t border-amber-200/70 font-medium leading-relaxed">
                            ℹ️ Assim que a conferência de frigobar for concluída (ou pontualmente às 14:00), você receberá a confirmação no WhatsApp e sua entrada estará liberada na portaria 24h.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3.5 bg-amber-50/90 border border-amber-200/80 rounded-xl flex items-start gap-2.5 text-xs text-amber-900">
                        <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <span className="font-bold block text-amber-950">Apartamento em Preparação & Higienização 🧹</span>
                          <p className="leading-relaxed">
                            Nossa equipe de governança está higienizando e preparando o flat para a sua estada. O horário oficial de check-in é a partir das <strong>14:00</strong>.
                          </p>
                          <p className="text-[11px] text-amber-800/90 pt-1 border-t border-amber-200/70 font-medium leading-relaxed">
                            ℹ️ O check-in antecipado (para reservas com benefício) é <strong>estritamente mediante disponibilidade</strong> após a conclusão da limpeza e conferência de frigobar. Assim que finalizado, a entrada é liberada na portaria 24h.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Bloco de Previsão de Chegada: Prioriza a Limpeza */}
                    {reservation.estimatedArrivalTime && !editingArrival ? (
                      <div className="p-3.5 bg-emerald-50/90 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-emerald-900">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <div>
                            <span className="font-bold block text-emerald-950">
                              Previsão de Chegada: {reservation.estimatedArrivalTime}
                            </span>
                            <span className="text-[11px] text-emerald-700">
                              ✓ Sua acomodação foi sinalizada como prioridade para a equipe de governança!
                            </span>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setCustomArrivalTime(reservation.estimatedArrivalTime || "")
                            setEditingArrival(true)
                          }}
                          className="h-7 px-3 text-xs font-bold border-emerald-300 text-emerald-800 hover:bg-emerald-100 rounded-lg shrink-0 self-start sm:self-auto"
                        >
                          Alterar Horário
                        </Button>
                      </div>
                    ) : (
                      <div className="p-3.5 bg-amber-50/90 border border-amber-300/80 rounded-xl space-y-2.5 text-xs text-amber-950">
                        <div className="flex items-start gap-2">
                          <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          <div>
                            <strong className="block font-bold">Que horas você pretende chegar hoje? ⏰</strong>
                            <p className="text-[11px] text-amber-900 leading-relaxed mt-0.5">
                              Se você já souber o seu horário, nos avise para priorizarmos a finalização do seu flat ou verificarmos a liberação de uma acomodação pronta para entrada imediata!
                            </p>
                          </div>
                        </div>

                        {arrivalSuccessNotice && (
                          <div className="p-2 bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-lg text-xs font-bold flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span>Previsão salva com sucesso! Priorizamos seu apartamento na governança.</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {["14:30", "15:00", "16:00", "17:00", "18:00", "19:00+"].map(t => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => {
                                setSelectedArrivalTime(t)
                                setCustomArrivalTime("")
                              }}
                              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-all ${
                                selectedArrivalTime === t 
                                  ? "bg-[#091E26] text-[#E5C98B] border-[#091E26] shadow-xs" 
                                  : "bg-white border-amber-300 text-[#091E26] hover:border-[#091E26]"
                              }`}
                            >
                              {t}
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Input
                            value={customArrivalTime}
                            onChange={e => {
                              setCustomArrivalTime(e.target.value)
                              setSelectedArrivalTime("")
                            }}
                            placeholder="Ou digite o horário (ex: 16:30)"
                            className="h-8 text-xs bg-white border-amber-200 min-w-[160px] flex-1"
                          />
                          <Button
                            type="button"
                            size="sm"
                            disabled={savingArrival || (!selectedArrivalTime && !customArrivalTime.trim())}
                            onClick={handleSaveEstimatedArrival}
                            className="h-8 px-3 text-xs bg-[#091E26] hover:bg-[#0F3D4C] text-[#E5C98B] border border-[#C5A059]/45 font-bold rounded-lg shrink-0 gap-1.5"
                          >
                            {savingArrival ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                            <span>Salvar Previsão</span>
                          </Button>
                          {editingArrival && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingArrival(false)}
                              className="h-8 px-2 text-xs text-[#5B6673] hover:text-[#091E26] shrink-0"
                            >
                              Cancelar
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  (data.canDoEarlyCheckin && !isPastOrExact14h) ? (
                    <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs text-emerald-800">
                      <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <span className="font-bold block text-emerald-950">Check-in Antecipado Liberado! 🎉</span>
                        <p className="leading-relaxed">
                          Seu apartamento já foi limpo e inspecionado com sucesso. O benefício de <strong>Early Check-in de cortesia</strong> (concedido mediante disponibilidade) está disponível! Você já pode se dirigir à portaria 24h e retirar seu acesso.
                        </p>
                        <p className="text-[11px] text-emerald-700/90 pt-1 border-t border-emerald-200/70 font-medium leading-relaxed">
                          ✨ Para garantir esse benefício em suas próximas viagens (sempre mediante disponibilidade), reserve diretamente pelo site:{" "}
                          <a
                            href="/reservar"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline font-bold text-emerald-900 hover:text-emerald-950 transition-colors"
                          >
                            corpflats.com.br
                          </a>
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs text-emerald-900">
                      <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <span className="font-bold block text-emerald-950">
                          {isFlatClean ? "Apartamento Limpo & Liberado! 🔑✨" : "Check-in Liberado na Portaria 24h! 🔑✨"}
                        </span>
                        <p className="leading-relaxed">
                          {isFlatClean
                            ? "A governança já concluiu a higienização da unidade. Seu apartamento já está 100% preparado e liberado na portaria 24h."
                            : "O horário oficial de check-in (a partir das 14:00) foi iniciado. Seu acesso à portaria 24h e ao flat está liberado."}
                        </p>
                      </div>
                    </div>
                  )
                )}
              </>
            )}
          </div>
        </Card>

        {/* ── 3. Vitrine de Serviços no Flat: Café da Manhã & Frigobar (Fotos AVIF do Soho) ── */}
        <section className={hasBreakfast ? "grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch" : "space-y-4"}>
          {/* Card Café da Manhã (Exibido apenas quando contratado) */}
          {hasBreakfast && (
            <Card
              id="secao-cafe"
              className="scroll-mt-24 bg-white border border-[#E7E0D5] rounded-[22px] overflow-hidden shadow-sm shadow-[#091E26]/5 flex flex-col justify-between p-0"
            >
              <div>
                <div className="relative h-28 sm:h-32 overflow-hidden">
                  <picture className="contents">
                    <source
                      type="image/avif"
                      srcSet="/photos/soho/cafe-mesa-quarto-640w.avif 640w, /photos/soho/cafe-mesa-quarto-1024w.avif 1024w"
                      sizes="(max-width: 768px) 100vw, 380px"
                    />
                    <source type="image/webp" srcSet="/photos/soho/cafe-mesa-quarto-640w.webp" />
                    <img
                      src="/photos/soho/cafe-mesa-quarto.jpg"
                      alt="Café da Manhã servido no Flat Soho"
                      width={640}
                      height={427}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  </picture>
                  <div className="absolute inset-0 bg-gradient-to-t from-[#091E26]/85 via-[#091E26]/30 to-transparent" />
                  <div className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-[#091E26]/80 border border-[#C5A059]/60 text-[#E5C98B] text-[10px] font-bold backdrop-blur-xs">
                    ☕ Incluso na Diária
                  </div>
                  <div className="absolute bottom-2.5 left-3.5 right-3.5 text-white">
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[#E5C98B] font-bold block">
                      05h00 às 09h30 no flat
                    </span>
                    <h2 className="text-base font-extrabold leading-tight">Café da Manhã</h2>
                  </div>
                </div>

                <div className="p-4 space-y-3">
                  {!breakfastOrder && (
                    <p className="text-xs text-[#5B6673] leading-relaxed">
                      Monte seu pedido escolhendo frutas frescas, pães, bebidas quentes e geladas, e o horário exato de entrega no flat.
                    </p>
                  )}

                  {/* Se houver pedido já agendado para a data */}
                  {breakfastOrder && (
                    <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-extrabold text-[#091E26]">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            Agendado ({(breakfastOrder.date || breakfastOrder.deliveryDate) === format(new Date(), "yyyy-MM-dd") ? "Hoje" : format(parseISO(breakfastOrder.date || breakfastOrder.deliveryDate), "dd/MM", { locale: ptBR })})
                          </span>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white border border-[#E7E0D5] text-[#0F3D4C] text-[10.5px] font-bold">
                          ⏰ {breakfastOrder.deliveryTime || "08:00"}
                        </span>
                      </div>

                      {breakfastOrder.items && Array.isArray(breakfastOrder.items) && (
                        <div className="flex flex-wrap gap-1.5">
                          {breakfastOrder.items.map((it: any, idx: number) => (
                            <span key={idx} className="inline-block bg-white border border-[#E7E0D5] text-[#1E293B] px-2 py-0.5 rounded-lg text-[10.5px] font-medium">
                              {it.quantity > 1 ? `${it.quantity}x ` : ""}{it.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#EFEAE2]">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            const targetDt = breakfastOrder.date || breakfastOrder.deliveryDate || ""
                            const dtQuery = targetDt ? `?date=${encodeURIComponent(targetDt)}` : ""
                            setLocation(`/minha-reserva/${encodeURIComponent(individualStayCode)}/cafe${dtQuery}`)
                          }}
                          className="h-auto min-h-7 py-1 px-2.5 text-[11px] bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] flex items-center gap-1 rounded-lg font-bold"
                        >
                          <PenTool className="w-3 h-3 text-[#C5A059] shrink-0" />
                          <span>Editar</span>
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleToggleFavorite(breakfastOrder.id)}
                          disabled={favoriteTogglingId === breakfastOrder.id}
                          className="h-auto min-h-7 py-1 px-2.5 text-[11px] bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#5B6673] flex items-center gap-1 rounded-lg font-bold"
                        >
                          <Star className={`w-3 h-3 shrink-0 ${breakfastOrder.isFavorite ? "fill-[#C5A059] text-[#C5A059]" : "text-[#C5A059]"}`} />
                          <span>{breakfastOrder.isFavorite ? "Favoritado" : "Favoritar"}</span>
                        </Button>

                        {(reservation.lastBreakfastOrder || breakfastOrder) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenRepeatModal(reservation.lastBreakfastOrder || breakfastOrder)}
                            className="h-auto min-h-7 py-1 px-2.5 text-[11px] bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#5B6673] flex items-center gap-1 rounded-lg font-bold"
                          >
                            <RotateCcw className="w-3 h-3 text-[#0F3D4C] shrink-0" />
                            <span>Repetir</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Aviso de Recolhimento de Louças (a partir das 10:00) quando Não Perturbe NÃO está ativo */}
                  {!(isB2b ? Boolean(data?.b2bHousekeeping?.doNotDisturb ?? (data as any)?.anserveDnd?.active) : Boolean((data as any)?.anserveDnd?.active)) && (
                    <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/35 text-[11px] text-[#1E293B] leading-relaxed flex items-start gap-2">
                      <Clock className="w-3.5 h-3.5 text-[#C5A059] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        <strong>Recolhimento das louças:</strong> a partir das <strong>10:00</strong> em diante. Caso queira guardar algum alimento ou bebida para consumir depois, <strong>coloque dentro do frigobar</strong> para não ser recolhido.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Botões de Ação do Café */}
              <div className="p-4 pt-0 space-y-2">
                {isPreReservaUnpaid || isExpiredPreReservation || isCancelled ? (
                  <div className="p-3 rounded-2xl bg-amber-50/90 border border-amber-200/90 text-amber-900 text-[11px] leading-relaxed flex items-start gap-2">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold block text-amber-950">
                        {isExpiredPreReservation ? "Pré-reserva expirada" : "Aguardando confirmação da reserva"}
                      </strong>
                      <span>
                        O link para personalizar o cardápio é liberado exclusivamente após a confirmação do pagamento.
                      </span>
                    </div>
                  </div>
                ) : (
                  <>
                    <Button
                      onClick={() => setLocation(`/minha-reserva/${encodeURIComponent(individualStayCode)}/cafe`)}
                      className="w-full h-auto min-h-11 py-2.5 px-4 whitespace-normal leading-tight text-center bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 active:scale-[0.99] text-white border border-[#C5A059]/50 font-extrabold text-xs rounded-xl shadow-sm inline-flex items-center justify-center gap-2 transition-all"
                    >
                      <Coffee className="w-4 h-4 text-[#E5C98B] shrink-0" />
                      <span>{breakfastOrder ? "Alterar ou Agendar Outros Dias" : "Personalizar Cardápio do Café"}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                    </Button>

                    <button
                      type="button"
                      onClick={handleCopyCafeLink}
                      className="w-full py-1.5 text-[11px] font-bold text-[#5B6673] hover:text-[#0F3D4C] inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      {copiedCafeLink ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                          <span className="text-emerald-700">Link do Café Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 shrink-0" />
                          <span>Copiar link do café para acompanhante</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            </Card>
          )}

          {/* Card: Cardápio Digital & Extrato do Frigobar no Flat */}
          <Card
            id="secao-frigobar"
            className="scroll-mt-24 bg-white border border-[#E7E0D5] rounded-[22px] overflow-hidden shadow-sm shadow-[#091E26]/5 flex flex-col justify-between p-0"
          >
            <div>
              <div className="relative h-28 sm:h-32 overflow-hidden">
                <picture className="contents">
                  <source
                    type="image/avif"
                    srcSet="/images/frigobar/hero-frigobar-a-640w.avif 640w, /images/frigobar/hero-frigobar-a-1024w.avif 1024w"
                    sizes="(max-width: 768px) 100vw, 380px"
                  />
                  <source type="image/webp" srcSet="/images/frigobar/hero-frigobar-a-640w.webp" />
                  <img
                    src="/images/frigobar/hero-frigobar-a.jpg"
                    alt="Frigobar e Bebidas no Flat Soho"
                    width={640}
                    height={427}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </picture>
                <div className="absolute inset-0 bg-gradient-to-t from-[#091E26]/85 via-[#091E26]/30 to-transparent" />
                <div className="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-[#091E26]/80 border border-[#C5A059]/60 text-[#E5C98B] text-[10px] font-bold backdrop-blur-xs">
                  Extrato ao Vivo
                </div>
                <div className="absolute bottom-2.5 left-3.5 right-3.5 text-white">
                  <span className="text-[10px] uppercase tracking-[0.14em] text-[#E5C98B] font-bold block">
                    Bebidas, snacks & cortesias
                  </span>
                  <h2 className="text-base font-extrabold leading-tight">Frigobar no Flat</h2>
                </div>
              </div>

              <div className="p-4 space-y-2.5">
                {/* Sub-bloco Segregado: Kit de Boas-Vindas Consumido (Cortesia R$ 0,00) */}
                {(() => {
                  const welcomeKit = reservation?.welcomeKitConsumption || data?.welcomeKitConsumption || (data as any)?.minibarStatement?.welcomeKitSummary;
                  const courtesyWater = Number(welcomeKit?.waterCups ?? welcomeKit?.waterCupsConsumed) || 0;
                  const courtesyPeanuts = Number(welcomeKit?.mendoratoPeanuts ?? welcomeKit?.peanutsConsumed) || 0;
                  if (courtesyWater <= 0 && courtesyPeanuts <= 0) return null;
                  return (
                    <div className="p-3 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                          <Gift className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>Kit de Boas-Vindas</span>
                        </div>
                        <Badge variant="outline" className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-bold">
                          Cortesia
                        </Badge>
                      </div>
                      <div className="space-y-1 text-emerald-900 font-medium text-[11px]">
                        {courtesyWater > 0 && (
                          <div className="flex items-center justify-between">
                            <span>💧 {courtesyWater}x Copo d'Água Mineral 200ml</span>
                            <span className="font-bold text-emerald-700 font-mono">R$ 0,00</span>
                          </div>
                        )}
                        {courtesyPeanuts > 0 && (
                          <div className="flex items-center justify-between">
                            <span>🥜 {courtesyPeanuts}x Amendoim Mendorato 27g</span>
                            <span className="font-bold text-emerald-700 font-mono">R$ 0,00</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {activeMinibarOrders.length > 0 ? (
                  <div className="space-y-2">
                    {activeMinibarOrders.map((ord: any) => {
                      const invUrl = ord.invoice?.invoiceFileUrl || ord.invoice?.fileUrl || ord.invoiceFileUrl || "";
                      const invName = ord.invoice?.invoiceFileName || ord.invoiceFileName || "Nota_Fiscal_Frigobar.pdf";
                      const invNum = ord.invoice?.invoiceNumber || ord.invoiceNumber || "";
                      const isOrdPaid = ord.paymentStatus === "pago" || ord.paymentStatus === "lancamento_quitado" || Boolean(invUrl);
                      return (
                        <div
                          key={ord.id}
                          className="flex flex-col gap-2 p-3 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-extrabold text-[#091E26]">
                                Consumo ({ord.guestName || reservation.guestName})
                              </span>
                              <Badge
                                variant="outline"
                                className={
                                  isOrdPaid
                                    ? "bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px] font-bold"
                                    : "bg-amber-50 text-amber-800 border-amber-200 text-[10px] font-bold"
                                }
                              >
                                {isOrdPaid ? "✓ Pago" : "Pendente"} • R$ {Number(ord.totalAmount || 0).toFixed(2).replace(".", ",")}
                              </Badge>
                              {invNum && (
                                <Badge variant="outline" className="bg-white text-[#0F3D4C] border-[#C5A059]/45 text-[10px] font-bold">
                                  NF #{invNum}
                                </Badge>
                              )}
                            </div>
                            {Array.isArray(ord.items) && ord.items.length > 0 && (
                              <p className="text-[11px] text-[#5B6673]">
                                {ord.items.map((it: any) => `${it.quantity}x ${it.productName || it.name}`).join(", ")}
                              </p>
                            )}
                          </div>

                          {invUrl ? (
                            <a
                              href={invUrl}
                              target="_blank"
                              rel="noreferrer"
                              download={invName}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-[11px] shadow-2xs transition-all self-start"
                            >
                              <FileText className="w-3.5 h-3.5 text-[#E5C98B]" />
                              <span>Baixar Nota Fiscal</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : isOrdPaid ? (
                            <Badge variant="outline" className="bg-white text-[#5B6673] border-[#E7E0D5] text-[10px] self-start">
                              NF em emissão
                            </Badge>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-[#5B6673] leading-relaxed">
                    Consulte preços, lançamentos diários, cortesias, pagamentos e Notas Fiscais do frigobar.
                  </p>
                )}
              </div>
            </div>

            <div className="p-4 pt-0">
              <Button
                onClick={() => setLocation(`/minha-reserva/${encodeURIComponent(individualStayCode)}/frigobar`)}
                className="w-full h-auto min-h-11 py-2.5 px-4 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 active:scale-[0.99] text-white border border-[#C5A059]/50 font-extrabold text-xs rounded-xl shadow-sm inline-flex items-center justify-center gap-2 transition-all"
              >
                <Refrigerator className="w-4 h-4 text-[#E5C98B] shrink-0" />
                <span>Abrir Frigobar (Flat {reservation.flatNumber})</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
              </Button>
            </div>
          </Card>
        </section>

        {/* ── 4 & 5. Conforto no Flat: Rede Wi-Fi & Garagem Coberta ──────────────── */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          {/* Card: Rede Wi-Fi */}
          <Card
            id="secao-wifi"
            className="scroll-mt-24 bg-white rounded-[22px] border border-[#E7E0D5] shadow-sm shadow-[#091E26]/5 p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center shrink-0">
                  <Wifi className="w-4 h-4" />
                </div>
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                    Internet Privativa
                  </span>
                  <h2 className="text-sm font-extrabold text-[#091E26]">Rede Wi-Fi do Flat</h2>
                </div>
              </div>
              <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px] font-bold rounded-full">
                ✓ Liberado
              </Badge>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-3 bg-[#FAF7F2] rounded-xl border border-[#E7E0D5] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[9.5px] text-[#5B6673] uppercase font-bold tracking-wider block">Rede Wi-Fi (SSID)</span>
                  <span className="font-mono font-extrabold text-[#091E26] text-sm block truncate">{wifiNetwork}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopySsid}
                  className="h-8 px-2.5 rounded-lg text-xs font-bold bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] flex items-center gap-1 shrink-0"
                >
                  {copiedSsid ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />}
                  <span>{copiedSsid ? "Copiada!" : "Copiar"}</span>
                </Button>
              </div>

              <div className="p-3 bg-[#FAF7F2] rounded-xl border border-[#E7E0D5] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[9.5px] text-[#5B6673] uppercase font-bold tracking-wider block">Senha de Acesso</span>
                  <span className="font-mono font-extrabold text-[#091E26] text-sm block truncate">{wifiPassword}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyWifi}
                  className="h-8 px-2.5 rounded-lg text-xs font-bold bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] flex items-center gap-1 shrink-0"
                >
                  {copiedWifi ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />}
                  <span>{copiedWifi ? "Copiada!" : "Copiar"}</span>
                </Button>
              </div>
            </div>
          </Card>

          {/* Card: Estacionamento & Garagem Rotativa Gratuita */}
          <Card
            id="secao-garagem"
            className="scroll-mt-24 bg-white rounded-[22px] border border-[#E7E0D5] shadow-sm shadow-[#091E26]/5 p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-2.5">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center shrink-0">
                  <Car className="w-4 h-4" />
                </div>
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                    Estacionamento
                  </span>
                  <h2 className="text-sm font-extrabold text-[#091E26]">Garagem Rotativa Gratuita</h2>
                </div>
              </div>
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                reservation.vehicle?.plate 
                  ? "bg-emerald-50 text-emerald-800 border border-emerald-200" 
                  : "bg-[#F4EFE7] text-[#0F3D4C] border border-[#C5A059]/45"
              }`}>
                {reservation.vehicle?.plate ? "✓ Veículo Liberado" : "Gratuito"}
              </span>
            </div>

            {portalCarSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-bold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>✓ Veículo salvo e liberado para acesso ao estacionamento na portaria 24h!</span>
              </div>
            )}

            {reservation.vehicle?.plate && !portalCarEditing ? (
              <div className="p-3.5 bg-[#FAF7F2] rounded-xl border border-[#E7E0D5] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-[9.5px] text-[#8C6D32] font-bold uppercase tracking-wider block">Veículo Liberado na Portaria</span>
                  <span className="text-base font-extrabold font-mono text-[#091E26] tracking-wider">
                    {reservation.vehicle.plate}
                  </span>
                  <span className="text-xs text-[#5B6673] block mt-0.5">
                    {reservation.vehicle.brand} {reservation.vehicle.model} {reservation.vehicle.color ? `• ${reservation.vehicle.color}` : ""}
                  </span>
                  <span className="text-[11px] text-[#5B6673] block mt-1">
                    Estacionamento rotativo coberto: estacione em qualquer vaga livre.
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPortalPlate(reservation.vehicle?.plate || "")
                    setPortalBrand(reservation.vehicle?.brand || "")
                    setPortalModel(reservation.vehicle?.model || "")
                    setPortalColor(reservation.vehicle?.color || "")
                    setPortalCarEditing(true)
                  }}
                  className="text-xs font-bold bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] rounded-xl self-start sm:self-auto shrink-0"
                >
                  Alterar Carro
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSaveVehicle} className="space-y-2.5 text-xs">
                <p className="text-[#5B6673] leading-relaxed text-[11.5px]">
                  Cadastre a placa para a portaria 24h liberar a entrada na garagem rotativa gratuita (estacione em qualquer vaga livre):
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[#091E26] font-bold text-[11px]">Placa do Veículo *</Label>
                    <Input
                      value={portalPlate}
                      onChange={e => setPortalPlate(e.target.value.toUpperCase())}
                      required
                      placeholder="ABC1D23"
                      className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] font-mono font-bold uppercase text-xs rounded-xl h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[#091E26] text-[11px]">Modelo</Label>
                    <Input
                      value={portalModel}
                      onChange={e => setPortalModel(e.target.value)}
                      placeholder="Ex: Corolla"
                      className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] text-xs rounded-xl h-9"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[#091E26] text-[11px]">Marca</Label>
                    <Input
                      value={portalBrand}
                      onChange={e => setPortalBrand(e.target.value)}
                      placeholder="Ex: Toyota"
                      className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] text-xs rounded-xl h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[#091E26] text-[11px]">Cor</Label>
                    <Input
                      value={portalColor}
                      onChange={e => setPortalColor(e.target.value)}
                      placeholder="Ex: Prata"
                      className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] text-xs rounded-xl h-9"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  {portalCarEditing && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPortalCarEditing(false)}
                      className="border-[#E7E0D5] text-[#5B6673] text-xs rounded-xl"
                    >
                      Cancelar
                    </Button>
                  )}
                  <Button
                    type="submit"
                    disabled={savingCar}
                    className="flex-1 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-bold text-xs rounded-xl h-auto min-h-9 py-2 whitespace-normal leading-tight"
                  >
                    {savingCar ? "Salvando..." : "Salvar e Liberar Estacionamento"}
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </section>

        {/* ── Card Unificado: Privacidade & Modo Não Perturbe (B2B + Demais Canais com > 1 diária) ── */}
        {(() => {
          const anserveDnd = (data as any)?.anserveDnd || null
          const b2bHk = data?.b2bHousekeeping || null
          const stayNightsCount = Number(anserveDnd?.stayNights || nights || 1)
          const isDndEligible =
            !isCancelled &&
            !isExpiredPreReservation &&
            !isPreReservaUnpaid &&
            (isB2b
              ? Boolean(b2bHk || anserveDnd?.eligible !== false)
              : Boolean(anserveDnd?.eligible) && stayNightsCount > 1)

          if (!isDndEligible) return null

          const isDndActive = isB2b
            ? Boolean(b2bHk?.doNotDisturb ?? anserveDnd?.active)
            : Boolean(anserveDnd?.active)
          const activeMode: "today" | "stay" = isB2b
            ? ((b2bHk?.doNotDisturbMode || anserveDnd?.mode || "stay") as "today" | "stay")
            : ((anserveDnd?.mode || "today") as "today" | "stay")
          const includesBreakfastDishes = Boolean(!isB2b && (anserveDnd?.includesBreakfastDishes ?? hasBreakfast))

          const scopeSubtitle = isB2b
            ? "Controle de privacidade para arrumação diária (governança) e reposição de frigobar"
            : includesBreakfastDishes
              ? "Controle de privacidade para recolhimento de louças do café e reposição de frigobar"
              : "Controle de privacidade para reposição diária do frigobar"

          const inactiveDescription = isB2b
            ? "Ative o modo Não Perturbe caso prefira que a equipe de governança (arrumação diária) e a equipe de reposição do frigobar não entrem no seu flat. Enquanto estiver desativado, entendemos que o acesso da equipe (sempre anunciado na porta) está autorizado."
            : includesBreakfastDishes
              ? "Ative o modo Não Perturbe caso prefira que ninguém entre no seu flat para recolher as louças do café da manhã nem para conferência/reposição diária do frigobar. Enquanto estiver desativado, entendemos que o acesso da equipe (sempre anunciado na porta) está autorizado."
              : "Sua reserva não possui entrada diária de camareira — apenas a equipe de reposição passa diariamente para conferir o frigobar. Ative abaixo caso prefira que ninguém bata ou entre no seu flat; enquanto estiver desativado, entendemos que a entrada para conferência (sempre anunciada na porta) está autorizada."

          const activeDescription =
            activeMode === "today"
              ? isB2b
                ? "Camareira e equipe do frigobar foram avisadas para não entrar no seu flat hoje. O modo desativa automaticamente à meia-noite."
                : includesBreakfastDishes
                  ? "Camareiras (louça do café) e equipe do frigobar foram avisadas para não entrar no seu flat hoje. O modo desativa automaticamente à meia-noite."
                  : "A equipe de reposição do frigobar foi avisada para não entrar no seu flat hoje. O modo desativa automaticamente à meia-noite."
              : isB2b
                ? "Camareira e equipe do frigobar não entrarão no seu flat até você desativar (conferência final somente após seu check-out)."
                : includesBreakfastDishes
                  ? "Recolhimento de louças do café e reposição do frigobar estão suspensos até você desativar (conferência final somente após seu check-out)."
                  : "A equipe de reposição do frigobar não entrará no seu flat até você desativar (conferência final somente após seu check-out)."

          return (
            <Card
              className={`rounded-[22px] p-4 sm:p-6 shadow-sm space-y-4 border transition-colors ${
                isDndActive
                  ? "bg-rose-50/85 border-rose-300"
                  : "bg-white border-[#E7E0D5] shadow-[#091E26]/5"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFEAE2] pb-3.5">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      isDndActive
                        ? "bg-rose-100 text-rose-700 border-rose-300"
                        : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/35"
                    }`}
                  >
                    {isDndActive ? (
                      <BellOff className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <Bell className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm sm:text-base font-extrabold tracking-tight text-[#091E26] leading-snug">
                        Privacidade &amp; Não Perturbe
                      </h2>
                      {isDndActive ? (
                        <Badge className="bg-rose-600 text-white border-none text-[10px] font-bold">
                          {activeMode === "today" ? "🔕 Ativo Hoje" : "🔕 Toda a Estadia"}
                        </Badge>
                      ) : (
                        <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-[10px] font-bold">
                          Atendimento Liberado
                        </Badge>
                      )}
                    </div>
                    <span className="text-xs text-[#5B6673] font-medium block mt-0.5">
                      {scopeSubtitle}
                    </span>
                  </div>
                </div>
              </div>

              {/* Serviços cobertos pelo Não Perturbe nesta reserva */}
              <div className="flex flex-wrap items-center gap-2">
                {isB2b && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-[#0F3D4C] text-[11px] font-bold">
                    <BedDouble className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                    <span>Arrumação Diária (Governança)</span>
                  </span>
                )}
                {includesBreakfastDishes && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 border border-amber-200/90 text-amber-950 text-[11px] font-bold">
                    <Coffee className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>Recolhimento de Louça do Café</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#FAF7F2] border border-[#E7E0D5] text-[#1E293B] text-[11px] font-bold">
                  <Refrigerator className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                  <span>Reposição Diária do Frigobar</span>
                </span>
              </div>

              <p className="text-xs text-[#5B6673] leading-relaxed">
                {inactiveDescription}
              </p>

              {(includesBreakfastDishes || (isB2b && hasBreakfast)) && (
                <div className="p-3 rounded-2xl bg-amber-50/75 border border-amber-200/80 text-[11px] text-amber-950 flex items-start gap-2 leading-relaxed">
                  <Coffee className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    <strong>Sobre o Café da Manhã:</strong> o modo Não Perturbe suspende apenas o recolhimento de louças e visitas de reposição/arrumação. Se você tiver um café agendado, a <strong>entrega no horário escolhido continua normalmente</strong>.
                  </span>
                </div>
              )}

              {isDndActive ? (
                <div className="p-4 rounded-2xl bg-rose-100/70 border border-rose-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-rose-950 space-y-0.5">
                    <strong className="font-extrabold block text-rose-900">
                      {activeMode === "today"
                        ? "🔕 Não Perturbe ativado para hoje!"
                        : "🔕 Não Perturbe ativado para toda a sua estadia!"}
                    </strong>
                    <span className="text-[11px] text-rose-800 block leading-relaxed">
                      {activeDescription}
                    </span>
                  </div>

                  <Button
                    type="button"
                    variant="destructive"
                    disabled={dndLoading}
                    onClick={() => handleToggleDnd(false, activeMode, !isB2b)}
                    className="min-h-[42px] px-4 rounded-xl text-xs font-bold shrink-0 gap-1.5"
                  >
                    {dndLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Bell className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>Desativar Não Perturbe</span>
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Button
                    type="button"
                    disabled={dndLoading}
                    onClick={() => {
                      if (hasBreakfast) {
                        setPendingDndConfirm({ mode: "today", forceAnserveOnly: !isB2b })
                      } else {
                        handleToggleDnd(true, "today", !isB2b)
                      }
                    }}
                    className="min-h-[44px] rounded-xl text-xs font-bold gap-2 bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 shadow-xs"
                  >
                    {dndLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <BellOff className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
                    )}
                    <span>Não Perturbe Apenas Hoje</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={dndLoading}
                    onClick={() => {
                      if (hasBreakfast) {
                        setPendingDndConfirm({ mode: "stay", forceAnserveOnly: !isB2b })
                      } else {
                        handleToggleDnd(true, "stay", !isB2b)
                      }
                    }}
                    className="min-h-[44px] rounded-xl text-xs font-bold gap-2 bg-[#FAF7F2] hover:bg-[#F4EFE7] border-[#E7E0D5] hover:border-[#C5A059] text-[#091E26]"
                  >
                    {dndLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <BellOff className="w-4 h-4 text-[#0F3D4C]" aria-hidden="true" />
                    )}
                    <span>Durante Toda a Estadia</span>
                  </Button>
                </div>
              )}

              <div role="status" aria-live="polite" aria-atomic="true">
                {dndSuccessNotice && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 font-medium">
                    {dndSuccessNotice}
                  </p>
                )}
              </div>
            </Card>
          )
        })()}

        {/* ── Card: Governança Diária & Roupas de Cama (Exclusivo Reservas B2B) ── */}
        {isB2b && data?.b2bHousekeeping && (() => {
          const b2bHk = data.b2bHousekeeping
          const tracking = b2bHk.linenTracking
          const pendingList = b2bHk.pendingLinenRequests || []

          return (
            <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#EFEAE2] pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center shrink-0">
                    <BedDouble className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                      Benefício Corporativo B2B
                    </span>
                    <h2 className="text-sm sm:text-base font-extrabold text-[#091E26] leading-snug">
                      Governança Diária & Enxoval
                    </h2>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F4EFE7] border border-[#C5A059]/45 text-[#0F3D4C] text-[11px] font-bold self-start sm:self-auto shrink-0">
                  🏢 Incluso B2B
                </span>
              </div>

              {/* Status da Estadia */}
              {tracking && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] text-xs">
                  <span className="font-bold text-[#091E26] flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-[#C5A059]" />
                    <span>Estadia: Dia {tracking.stayDayNumber || 1} de {tracking.totalStayNights || 1}</span>
                  </span>
                  <div className="flex items-center gap-3 text-[#5B6673] font-medium">
                    <span>Cama: há <strong className="text-[#091E26]">{tracking.daysSinceBeddingChange ?? 0}d</strong></span>
                    <span>•</span>
                    <span>Toalhas: há <strong className="text-[#091E26]">{tracking.daysSinceTowelsChange ?? 0}d</strong></span>
                  </div>
                </div>
              )}

              {/* Alerta de 3 dias sem troca de cama */}
              {tracking?.needsBeddingChangeAlert && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-bold text-amber-950">Sugestão de Troca de Roupa de Cama 🛏️</strong>
                    <span>Sua roupa de cama já completou {tracking.daysSinceBeddingChange} dias sem troca. Que tal agendar a troca para a limpeza de amanhã?</span>
                  </div>
                </div>
              )}

              {/* Seção Solicitação de Troca de Enxoval */}
              <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-3.5">
                <div>
                  <h3 className="text-xs sm:text-sm font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#C5A059]" />
                    <span>Solicitar Troca de Enxoval</span>
                  </h3>
                  <p className="text-[11px] text-[#5B6673] mt-0.5">
                    As trocas solicitadas são executadas pela governança sempre no <strong className="text-[#091E26]">dia seguinte</strong> durante o horário matinal de arrumação.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setLinenRequestType("towels")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-center transition-all ${
                      linenRequestType === "towels"
                        ? "bg-[#091E26] text-[#E5C98B] border-[#091E26] shadow-xs"
                        : "bg-white border-[#E7E0D5] text-[#5B6673] hover:border-[#C5A059] hover:text-[#091E26]"
                    }`}
                  >
                    Toalhas
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinenRequestType("bedding")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-center transition-all ${
                      linenRequestType === "bedding"
                        ? "bg-[#091E26] text-[#E5C98B] border-[#091E26] shadow-xs"
                        : "bg-white border-[#E7E0D5] text-[#5B6673] hover:border-[#C5A059] hover:text-[#091E26]"
                    }`}
                  >
                    Cama
                  </button>
                  <button
                    type="button"
                    onClick={() => setLinenRequestType("both")}
                    className={`p-2.5 rounded-xl border text-xs font-bold text-center transition-all ${
                      linenRequestType === "both"
                        ? "bg-[#091E26] text-[#E5C98B] border-[#091E26] shadow-xs"
                        : "bg-white border-[#E7E0D5] text-[#5B6673] hover:border-[#C5A059] hover:text-[#091E26]"
                    }`}
                  >
                    Ambos
                  </button>
                </div>

                <div className="space-y-1.5">
                  <Input
                    placeholder="Observações opcionais para a camareira..."
                    value={linenRequestNotes}
                    onChange={e => setLinenRequestNotes(e.target.value)}
                    className="h-9 text-xs bg-white border-[#E7E0D5] rounded-xl text-[#091E26]"
                  />
                </div>

                <Button
                  type="button"
                  disabled={requestingLinen}
                  onClick={handleRequestLinen}
                  className="w-full h-10 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 text-xs font-bold gap-1.5 shadow-xs"
                >
                  {requestingLinen ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-[#E5C98B]" />
                  )}
                  <span>
                    Agendar Troca ({linenRequestType === "towels" ? "Toalhas" : linenRequestType === "bedding" ? "Roupa de Cama" : "Cama e Toalhas"}) para Amanhã
                  </span>
                </Button>

                {linenSuccessNotice && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-2 font-medium">
                    {linenSuccessNotice}
                  </p>
                )}

                {/* Solicitações Pendentes */}
                {pendingList.length > 0 && (
                  <div className="pt-2 border-t border-[#EFEAE2] space-y-2">
                    <span className="text-[10.5px] font-extrabold text-[#8C6D32] block uppercase tracking-wider">
                      Solicitações Agendadas
                    </span>
                    <div className="space-y-1.5">
                      {pendingList.map((req: any) => {
                        const typeLabel = req.type === "towels" ? "Toalhas de Banho" : req.type === "bedding" ? "Roupa de Cama" : "Cama & Toalhas"
                        return (
                          <div key={req.id} className="p-2.5 rounded-xl bg-white border border-[#E7E0D5] flex items-center justify-between gap-2 text-xs">
                            <div>
                              <div className="font-bold text-[#091E26] flex items-center gap-1.5 flex-wrap">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{typeLabel}</span>
                                <Badge variant="outline" className="bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/45 text-[10px] font-bold">
                                  Amanhã ({formatDate(req.targetDate)})
                                </Badge>
                              </div>
                              {req.notes && (
                                <p className="text-[11px] text-[#5B6673] mt-0.5 italic">"{req.notes}"</p>
                              )}
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={cancellingLinenId === req.id}
                              onClick={() => handleCancelLinenRequest(req.id)}
                              className="h-7 px-2 text-[11px] text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg shrink-0 font-semibold"
                            >
                              {cancellingLinenId === req.id ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                "Cancelar"
                              )}
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            </Card>
          )
        })()}

        {/* ── 6. Card: Adicionar ao Calendário ────────────────────────────── */}
        <AddToCalendar
          reservation={{
            id: reservation.id || reservation.code,
            reservationCode: reservation.code,
            guestName: guestName,
            guestEmail: reservation.guestEmail,
            guestPhone: reservation.guestPhone,
            flatNumber: reservation.flatNumber,
            flatName: reservation.roomCategory,
            checkinDate: reservation.checkinDate,
            checkoutDate: reservation.checkoutDate,
            numGuests: reservation.guestCount || 2,
            accessCode: accessCode,
            manageUrl: `https://corpflats.com.br/minha-reserva/${reservation.code}`
          }}
        />

        {/* Script JSON-LD Schema.org LodgingReservation para Google */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(generateLodgingJsonLd({
              id: reservation.id || reservation.code,
              reservationCode: reservation.code,
              guestName: guestName,
              guestEmail: reservation.guestEmail,
              guestPhone: reservation.guestPhone,
              flatNumber: reservation.flatNumber,
              checkinDate: reservation.checkinDate,
              checkoutDate: reservation.checkoutDate,
              numGuests: reservation.guestCount || 2,
              manageUrl: `https://corpflats.com.br/minha-reserva/${reservation.code}`
            }))
          }}
        />

        {/* ── 6.5 Clima em Campos dos Goytacazes (Google Weather API • Estética Boutique) ── */}
        <CorpFlatsWeatherWidget variant="portal" />

        {/* ── 7. Card: Localização, Mapa Interativo, Rotas & Guia do Entorno (Estética Boutique) ── */}
        <div id="secao-mapa" className="scroll-mt-24">
          <CorpFlatsLocationExplorer
            variant="portal"
            googleMapsUrlFallback={data?.googleMapsUrl || "https://share.google/LHu3541d5lhkdvbL2"}
            hotelAddressFallback={data?.hotelAddress || "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ"}
          />
        </div>

        {/* ── ZONA 3: ACORDEÕES RECOLHÍVEIS (DETALHES FINANCEIROS, REGRAS & POLÍTICAS) ── */}
        <section className="space-y-2.5">
          <span className="block text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-[#8C6D32] px-1">
            {hideFinancialForGuest ? "Confirmação, Regras & Políticas" : "Detalhes Financeiros, Regras & Políticas"}
          </span>

          {/* Acordeão 1: Financeiro Quitado / Faturado (Apenas quando pago ou faturado; pendente fica aberto na Zona 1) */}
          {(isPaid || isFaturadoBoleto) && !isCancelled && !isExpiredPreReservation && (() => {
            const hasExpiredExtensionAlert = Boolean(isPaid && reservation?.expiredStayExtension && !reservation?.pendingStayExtension && !hideFinancialForGuest)
            const hasVisibleFaturadoDocsForRequester = Boolean(
              isRequesterPortalView &&
              !hideFinancialForGuest &&
              (isFaturadoBoleto || (Array.isArray(data?.boletos) && data.boletos.length > 0) || (Array.isArray(data?.nfseInvoices) && data.nfseInvoices.length > 0))
            )
            const isFinanceExpanded = openFinanceSection || paymentSuccessNotice || hasExpiredExtensionAlert || hasVisibleFaturadoDocsForRequester

            return (
              <div className="bg-white border border-[#E7E0D5] rounded-[20px] overflow-hidden shadow-2xs">
                <button
                  type="button"
                  aria-expanded={isFinanceExpanded}
                  onClick={() => setOpenFinanceSection((v) => !v)}
                  className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7F2]/70 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                      isPaid
                        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                        : "bg-[#FAF7F2] border-[#C5A059]/40 text-[#0F3D4C]"
                    }`}>
                      <Receipt className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-extrabold text-[#091E26]">
                          {hideFinancialForGuest
                            ? "Confirmação da Reserva"
                            : (isPaid ? "Pagamento & Recibo Oficial" : "Faturamento via Boleto")}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                          isPaid || hideFinancialForGuest
                            ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                            : "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/45"
                        }`}>
                          {hideFinancialForGuest
                            ? "✓ Confirmada"
                            : isPaid
                              ? (hasAmount ? `✓ Quitado • R$ ${paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : "✓ Pago")
                              : "🏦 Faturado"}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#5B6673] block truncate mt-0.5">
                        {hideFinancialForGuest
                          ? (requesterName ? `Gerenciada por ${requesterName}` : "Gerenciada pelo solicitante responsável")
                          : (isPaid
                              ? "Toque para ver recibo, comprovante e Notas Fiscais (NFS-e)"
                              : "Toque para ver boletos e Notas Fiscais (NFS-e) desta reserva")}
                      </span>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[#C5A059] shrink-0 transition-transform ${isFinanceExpanded ? "rotate-180" : ""}`}
                  />
                </button>

                {isFinanceExpanded && (
                  <div className="px-4 pb-4 pt-3.5 border-t border-[#EFEAE2] space-y-4">
                    {!isPaid && isFaturadoBoleto && !hideFinancialForGuest && (
                      <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#C5A059]/45 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#091E26]">
                        <div>
                          <span className="font-extrabold block text-sm">Hospedagem Confirmada • Faturamento via Boleto Banco Inter</span>
                          <span className="text-[#5B6673] text-xs">
                            O pagamento desta reserva ({hasAmount ? `R$ ${totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : "a faturar"}) está programado para faturamento via boleto bancário conforme condições acordadas.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Se PAGO mas SEM VALOR PREENCHIDO (ou em modo sigilo): Mostra somente status não-financeiro */}
                    {((isPaid && !hasAmount) || hideFinancialForGuest) && (
                      <div className="p-4 rounded-2xl border bg-emerald-50/80 border-emerald-200 text-emerald-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div>
                            <span className="font-bold block text-sm">
                              {hideFinancialForGuest ? "Reserva 100% Confirmada" : "Status: Pago"}
                            </span>
                            <span className="text-xs text-emerald-800">
                              {hideFinancialForGuest
                                ? (requesterName ? `Reserva gerenciada por ${requesterName}.` : "Reserva gerenciada pelo solicitante responsável.")
                                : channelLower.includes("booking")
                                  ? "Reserva e pagamento confirmados via Booking.com."
                                  : channelLower.includes("airbnb")
                                    ? "Reserva e pagamento confirmados via Airbnb."
                                    : "Pagamento registrado e confirmado pela administração CorpFlats."}
                            </span>
                          </div>
                        </div>
                        <Badge className="bg-emerald-600 text-white font-bold text-xs py-1 px-3 shrink-0">
                          {hideFinancialForGuest ? "✓ Confirmada" : "✓ Pago"}
                        </Badge>
                      </div>
                    )}

                    {/* Se PAGO COM VALOR PREENCHIDO (e sem sigilo): Exibe os valores normalmente */}
                    {isPaid && hasAmount && !hideFinancialForGuest && (
                      <>
                        <div className="grid grid-cols-2 gap-2.5 text-xs">
                          <div className="p-3 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
                            <span className="text-[#8C6D32] font-bold uppercase text-[10px] block">Valor Total da Estadia</span>
                            <span className="text-sm sm:text-base font-extrabold font-mono text-[#091E26] block mt-0.5">
                              R$ {totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                            </span>
                          </div>

                          <div className="p-3 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
                            <span className="text-[#8C6D32] font-bold uppercase text-[10px] block">Valor Pago</span>
                            <span className="text-sm sm:text-base font-extrabold font-mono block mt-0.5 text-emerald-700">
                              R$ {paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                        </div>

                        {stayPackages.length > 1 || resolvedPayments.length > 1 ? (
                          <div className="p-4 bg-emerald-50/75 rounded-2xl border border-emerald-200 flex flex-col items-start gap-3 text-xs text-emerald-900">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 w-full">
                              <div className="flex items-center gap-2">
                                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                                <div>
                                  <span className="font-bold block text-sm">Reserva 100% Confirmada & Liquidada!</span>
                                  <span className="text-emerald-800 text-xs">
                                    {stayPackages.length > 1
                                      ? (resolvedPayments.length > 1
                                          ? `Liquidado em ${resolvedPayments.length} pagamentos (${stayPackages.map(p => `${p.channelLabel}: R$ ${p.totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`).join(" + ")})`
                                          : `Liquidado em 1 pagamento (${stayPackages.map(p => `${p.channelLabel}: R$ ${p.totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`).join(" + ")})`)
                                      : `Liquidado em ${resolvedPayments.length} pagamentos (${resolvedPayments.map((p: any, i: number) => `${i + 1}º: R$ ${Number(p.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`).join(" + ")})`}
                                  </span>
                                </div>
                              </div>
                              {reservation.paidAt && (
                                <span className="text-[11px] font-medium text-emerald-700 bg-white/85 px-2.5 py-1 rounded-xl border border-emerald-200 shrink-0">
                                  Última baixa: {formatPaymentDateTime(reservation.paidAt)}
                                </span>
                              )}
                            </div>

                            <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-emerald-200/60">
                              {resolvedPayments.map((p: any, idx: number) => {
                                const title = getPaymentTitle(p, idx, resolvedPayments.length, stayPackages, resolvedPayments)
                                const method = formatPaymentMethodDisplay(p.method, p.notes)
                                const dateStr = formatPaymentDateTime(p.date)
                                return (
                                  <div key={p.id || idx} className="p-2.5 bg-white/95 rounded-xl border border-emerald-200/80 text-[11px] space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-bold text-[#091E26] line-clamp-1">{title}</span>
                                      <span className="font-mono font-bold text-emerald-700 shrink-0">
                                        R$ {Number(p.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[#5B6673] text-[10.5px]">
                                      <span>{method}</span>
                                      {dateStr && <span>{dateStr}</span>}
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="p-4 bg-emerald-50/75 rounded-2xl border border-emerald-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-emerald-900">
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                              <div>
                                <span className="font-bold block text-sm">Reserva 100% Confirmada!</span>
                                <span className="text-emerald-800 text-xs">
                                  {isOta 
                                    ? (channelLower.includes("booking") 
                                        ? "Liquidado diretamente via Booking.com." 
                                        : "Liquidado diretamente via Airbnb.")
                                    : (isCardPayment 
                                        ? (isDebitCard ? "Liquidado via Cartão de Débito." : (reservation.mpPaymentId ? "Liquidado via Cartão de Crédito (Mercado Pago)." : "Liquidado via Cartão de Crédito."))
                                        : (channelLower.includes("whatsapp") && !reservation.pixEndToEndId && !reservation.pixTxId
                                            ? "Liquidado e confirmado via WhatsApp (CorpFlats)." 
                                            : "Liquidado via PIX Banco Inter."))}
                                </span>
                              </div>
                            </div>
                            {reservation.paidAt && (
                              <span className="text-[11px] font-medium text-emerald-700 bg-white/85 px-2.5 py-1 rounded-xl border border-emerald-200">
                                {formatPaymentDateTime(reservation.paidAt)}
                              </span>
                            )}
                          </div>
                        )}
                      </>
                    )}

                    {/* Botão de Ver e Baixar Recibo de Pagamento e Receber no WhatsApp */}
                    {isPaid && !hideFinancialForGuest && (
                      <div className="pt-2 border-t border-[#EFEAE2] grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Button
                          type="button"
                          onClick={() => setReceiptModalOpen(true)}
                          className="w-full h-auto min-h-10 py-2.5 px-4 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] active:scale-[0.99] text-white border border-[#C5A059]/45 font-bold text-xs whitespace-normal leading-tight text-center shadow-2xs inline-flex items-center justify-center gap-2 transition-all"
                        >
                          <FileText className="w-4 h-4 text-[#E5C98B] shrink-0" />
                          <span>Ver / Baixar Recibo</span>
                        </Button>

                        <Button
                          type="button"
                          onClick={handleSendWhatsAppVoucher}
                          disabled={sendingWaVoucher}
                          className="w-full h-auto min-h-10 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-xs whitespace-normal leading-tight text-center shadow-sm inline-flex items-center justify-center gap-2 transition-all disabled:opacity-75"
                        >
                          <WhatsAppIcon className={`w-4 h-4 shrink-0 ${sendingWaVoucher ? "animate-spin" : ""}`} />
                          <span>{waVoucherSent ? "✓ Enviado pro seu WhatsApp!" : (sendingWaVoucher ? "Enviando..." : "Receber no WhatsApp")}</span>
                        </Button>
                      </div>
                    )}

                    {/* Boletos Faturados & Notas Fiscais Emitidas (NFS-e) */}
                    {!hideFinancialForGuest && (
                      <FinancialDocumentsSection
                        boletos={Array.isArray(data?.boletos) ? data.boletos : []}
                        preBoletos={Array.isArray(data?.preBoletos) ? data.preBoletos : []}
                        nfseInvoices={Array.isArray(data?.nfseInvoices) ? data.nfseInvoices : []}
                        title="Boletos & Notas Fiscais (NFS-e) desta Reserva"
                      />
                    )}

                    {hasExpiredExtensionAlert && (
                      <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-300 text-xs text-amber-950 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="font-bold block">
                              ⏳ O prazo da diária extra adicional expirou sem confirmação de pagamento
                            </span>
                            <span className="text-[11px] text-amber-900 block leading-relaxed">
                              Fique tranquilo(a): sua reserva principal de <strong>{formatDate(reservation.checkinDate)}</strong> a <strong>{formatDate(reservation.checkoutDate)}</strong> permanece <strong>100% confirmada e quitada</strong>. Caso ainda deseje prorrogar até {formatDate(reservation.expiredStayExtension.attemptedCheckoutDate)}, fale conosco pelo WhatsApp para verificarmos a disponibilidade.
                            </span>
                          </div>
                        </div>
                        <a
                          href={`https://wa.me/${finalWaNumber}?text=${encodeURIComponent(`Olá! Gostaria de reativar a diária extra da minha reserva ${reservation.code} (saída em ${formatDate(reservation.expiredStayExtension.attemptedCheckoutDate)}).`)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs transition-all"
                        >
                          <WhatsAppIcon className="w-3.5 h-3.5" />
                          <span>Solicitar Reativação da Diária Extra</span>
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Acordeão 2: Regras de Convivência & Contrato */}
          <div className="bg-white border border-[#E7E0D5] rounded-[20px] overflow-hidden shadow-2xs">
            <button
              type="button"
              aria-expanded={openRulesSection}
              onClick={() => setOpenRulesSection((v) => !v)}
              className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7F2]/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/35 text-[#0F3D4C] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs sm:text-sm font-extrabold text-[#091E26] block">
                    Regras dos Flats & Contrato
                  </span>
                  <span className="text-[11px] text-[#5B6673] block truncate mt-0.5">
                    🚭 Não fumante • 🚪 Acesso/Não Perturbe • 🐾 Pet até 10 kg • 👥 Capacidade: {reservation.guestCount || 1} {(reservation.guestCount || 1) === 1 ? "hóspede" : "hóspedes"}
                  </span>
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#C5A059] shrink-0 transition-transform ${openRulesSection ? "rotate-180" : ""}`}
              />
            </button>

            {openRulesSection && (
              <div className="px-4 pb-4 pt-3 border-t border-[#EFEAE2] space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[#5B6673]">
                  <div className="p-3 bg-rose-50/75 border border-rose-200/80 rounded-xl">
                    <span className="font-extrabold text-rose-900 block mb-0.5">🚭 100% Não Fumante</span>
                    <span className="text-[11px] text-rose-800">Proibido fumar nos quartos e sacadas. Sujeito a taxa de higienização.</span>
                  </div>
                  <div className="p-3 bg-[#FAF7F2] border border-[#C5A059]/40 rounded-xl">
                    <span className="font-extrabold text-[#091E26] block mb-0.5">🚪 Acesso da Equipe &amp; Não Perturbe</span>
                    <span className="text-[11px]">
                      Nossa equipe entra (com anúncio na porta) para conferência de frigobar, limpeza (quando contratada) e remoção de louças do café. Caso não queira a entrada, ative o <strong className="text-[#091E26]">Não Perturbe</strong> — se não estiver ativo, entendemos que está autorizado.
                    </span>
                  </div>
                  <div className="p-3 bg-[#FAF7F2] border border-[#E7E0D5] rounded-xl">
                    <span className="font-extrabold text-[#091E26] block mb-0.5">🐾 Pet de Pequeno Porte</span>
                    <span className="text-[11px]">Até 10 kg, taxa fixa, transporte pelo elevador de serviço e no colo.</span>
                  </div>
                  <div className="p-3 bg-[#FAF7F2] border border-[#E7E0D5] rounded-xl">
                    <span className="font-extrabold text-[#091E26] block mb-0.5">👥 Capacidade Máxima</span>
                    <span className="text-[11px]">
                      {reservation.guestCount || 1} {reservation.guestCount === 1 ? "pessoa autorizada (conforme contratado)" : "pessoas autorizadas (conforme contratado)"}.
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button 
                    type="button"
                    variant="outline" 
                    size="sm" 
                    onClick={() => { setTermsModalTab("rules"); setTermsModalOpen(true); }}
                    className="h-8 px-3 text-xs font-bold bg-[#FAF7F2] border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] rounded-xl"
                  >
                    🏡 Ler Regras Completas
                  </Button>
                  <Button 
                    type="button"
                    variant="outline" 
                    size="sm" 
                    onClick={() => { setTermsModalTab("contract"); setTermsModalOpen(true); }}
                    className="h-8 px-3 text-xs font-bold bg-[#FAF7F2] border-[#E7E0D5] hover:border-[#C5A059] text-[#0F3D4C] rounded-xl"
                  >
                    📜 Contrato Completo
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Acordeão 3: Política de Cancelamento & Estorno */}
          {(() => {
            const isPaidConfirmedCard = !hideFinancialForGuest && (Number(reservation.paidAmount) > 0 || reservation.paymentStatus === "pago_total" || reservation.paymentStatus === "pago")
            const effectivePaidCard = hideFinancialForGuest
              ? 0
              : Number(reservation.paidAmount) > 0
                ? Number(reservation.paidAmount)
                : (isPaidConfirmedCard ? Number(reservation.totalAmount || 0) : 0)
            const cancelPol = calculateCancellationPolicy(
              reservation.createdAt || reservation.checkinDate,
              reservation.checkinDate,
              effectivePaidCard,
              reservation.checkinTime || "14:00"
            )
            const isCancelledRes = isCancelled || reservation.status === "cancelada" || reservation.status === "CANCELLED" || reservation.isCancelled

            return (
              <div className="bg-white border border-[#E7E0D5] rounded-[20px] overflow-hidden shadow-2xs">
                <button
                  type="button"
                  aria-expanded={openCancelSection}
                  onClick={() => setOpenCancelSection((v) => !v)}
                  className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7F2]/70 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/35 text-[#0F3D4C] flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-extrabold text-[#091E26]">
                          {hideFinancialForGuest ? "Alterações & Cancelamento" : "Política de Cancelamento & Estorno"}
                        </span>
                        <Badge variant="outline" className={isCancelledRes ? "bg-rose-50 text-rose-700 border-rose-200 text-[10px] font-bold rounded-full" : hideFinancialForGuest ? "bg-[#F4EFE7] text-[#5B6673] border-[#E7E0D5] text-[10px] font-bold rounded-full" : cancelPol.policyType === "flexivel" ? "bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px] font-bold rounded-full" : "bg-amber-50 text-amber-800 border-amber-200 text-[10px] font-bold rounded-full"}>
                          {isCancelledRes ? "✕ Reserva Cancelada" : hideFinancialForGuest ? "Gestão pelo Solicitante" : cancelPol.badgeText}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-[#5B6673] block truncate mt-0.5">
                        {isCancelledRes
                          ? (hideFinancialForGuest ? "Toque para revisar detalhes do cancelamento" : "Toque para revisar detalhes do cancelamento e estorno")
                          : hideFinancialForGuest
                            ? "Alterações gerenciadas pelo solicitante / empresa responsável"
                            : "Toque para consultar prazos, modificar ou cancelar a reserva"}
                      </span>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-[#C5A059] shrink-0 transition-transform ${openCancelSection ? "rotate-180" : ""}`}
                  />
                </button>

                {openCancelSection && (
                  <div className="px-4 pb-4 pt-3 border-t border-[#EFEAE2] space-y-3 text-xs">
                    <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-3">
                      {isCancelledRes ? (
                        <div className="space-y-2">
                          <p className="text-rose-700 font-bold">Esta reserva foi cancelada.</p>
                          {!hideFinancialForGuest && (
                            <p className="text-[#5B6673] text-[11px] font-medium">
                              {formatHonestGuestRefundText(reservation)}
                            </p>
                          )}
                        </div>
                      ) : hideFinancialForGuest ? (
                        <div className="space-y-1">
                          <p className="text-[#5B6673] font-medium leading-relaxed">
                            Alterações de datas, ocupação ou cancelamento desta acomodação são gerenciados diretamente pelo solicitante / empresa responsável pela reserva.
                          </p>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                          <div className="space-y-1">
                            <p className="text-[#5B6673] font-medium leading-relaxed">
                              {cancelPol.explanation}
                            </p>
                            {cancelPol.isEligibleForRefund && (
                              <p className="text-emerald-700 font-bold text-[11px]">
                                {effectivePaidCard > 0
                                  ? `✓ Elegível a 100% de estorno integral (R$ ${effectivePaidCard.toFixed(2)})`
                                  : "✓ Cancelamento gratuito sem cobrança dentro do prazo oficial"}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                            {["whatsapp", "site", "site_direto", "site_proprio", "direta", "direto", "direct", "balcao"].includes((reservation.channel || "").toLowerCase()) && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenModifyModal()}
                                className="w-full sm:w-auto justify-center text-xs font-bold rounded-xl h-9 px-3.5 border-[#E7E0D5] bg-white hover:border-[#C5A059] text-[#0F3D4C] flex items-center gap-1.5 shadow-2xs"
                              >
                                <Calendar className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                                <span>Modificar Reserva</span>
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              onClick={() => setCancelModalOpen(true)}
                              className="w-full sm:w-auto justify-center text-xs font-bold rounded-xl h-9 px-3.5 flex items-center gap-1.5"
                            >
                              <Ban className="w-3.5 h-3.5 shrink-0" />
                              <span>Cancelar Reserva</span>
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}
        </section>

        {/* ── Card: Benefício Reserva Direta Zero-Spam (Próxima Estadia) ───── */}
        {!isCancelled &&
          reservation.status !== "cancelada" &&
          reservation.status !== "CANCELLED" &&
          !reservation.isCancelled && (
            <DirectBookingPerkCard
              portalSource="guest_portal"
              channel={reservation.channel}
              isB2b={isB2b}
              variant="light"
            />
          )}

        {/* ── Card: Central de Atendimento & Concierge 24h (Hotel Boutique Matinal) ── */}
        <Card className="bg-gradient-to-br from-white via-[#FAF7F2]/60 to-[#F4EFE7]/45 text-[#091E26] rounded-[22px] p-5 sm:p-6 shadow-sm shadow-[#091E26]/5 border border-[#E7E0D5] overflow-hidden relative">
          <div className="relative z-10 flex flex-col sm:flex-row items-center justify-between gap-4 sm:gap-5 text-center sm:text-left">
            <div className="flex flex-col sm:flex-row items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 text-emerald-700 flex items-center justify-center shrink-0 shadow-2xs">
                <WhatsAppIcon className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-extrabold uppercase tracking-[0.14em]">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Atendimento & Concierge 24h</span>
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight">
                  Dúvidas ou solicitações na estadia?
                </h3>
                <p className="text-xs sm:text-sm text-[#5B6673] max-w-md leading-relaxed">
                  Fale diretamente com nossa equipe de hospitalidade pelo WhatsApp para qualquer suporte ou comodidade no Flat {reservation.flatNumber}.
                </p>
              </div>
            </div>

            <div className="flex flex-col items-center sm:items-end gap-1.5 shrink-0 w-full sm:w-auto">
              <a 
                href={whatsappUrl} 
                target="_blank" 
                rel="noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm shadow-xs active:scale-[0.98] transition-all shrink-0"
              >
                <WhatsAppIcon className="w-4 h-4 shrink-0" />
                <span>Conversar no WhatsApp</span>
              </a>
              <span className="text-[11px] text-[#8C6D32] font-mono font-semibold">
                {formatPhoneDisplay(adminWhatsApp)}
              </span>
            </div>
          </div>
        </Card>
      </main>

      {/* Rodapé institucional CorpFlats */}
      <footer className="bg-white border-t border-[#E7E0D5] py-6 px-4 text-center text-xs text-[#5B6673] space-y-1.5 mt-auto">
        <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
          <CorpFlatsIcon className="w-6 h-6" />
          <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
          <span className="text-[#D6CCBD]">•</span>
          <span className="text-[#5B6673] font-semibold text-xs">Portal do Hóspede</span>
        </div>
        <p className="text-[10.5px] text-[#5B6673]/80">
          Edifício Soho Residence Service • Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ • Portaria 24 horas
        </p>
      </footer>
          </>
        )}
      />

      {/* ── Modal Multi-Etapas: Modificar Reserva (Milestone 3) ──────────── */}
      <Dialog 
        open={modifyModalOpen} 
        onOpenChange={(open) => {
          if (!open && modStep === "checkout" && checkoutData?.pendingId) {
            if (confirm("Você possui um hold provisório ativo para estas datas. Deseja cancelar o bloqueio e manter suas datas originais?")) {
              handleCancelHold()
            }
            return
          }
          setModifyModalOpen(open)
        }}
      >
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-7 shadow-2xl">
          <DialogHeader className="border-b border-[#EFEAE2] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/40 flex items-center justify-center font-bold shadow-2xs shrink-0">
                  <Calendar className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-base sm:text-lg font-extrabold text-[#091E26] leading-snug">
                    {modStep === "preview" && "Modificar Estadia & Hóspedes"}
                    {modStep === "checkout" && "Pagamento da Alteração"}
                    {modStep === "success" && "Alteração Confirmada!"}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-[#5B6673]">
                    Flat {modTargetFlat?.flatNumber || reservation?.flatNumber} • Localizador: <strong className="font-mono text-[#091E26]">{modTargetFlat?.code || individualStayCode}</strong>
                  </DialogDescription>
                </div>
              </div>

              {/* Indicador de Etapa */}
              <div className="flex items-center gap-1 shrink-0">
                <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  modStep === "preview" ? "bg-[#091E26] text-[#E5C98B]" : "bg-emerald-100 text-emerald-700"
                }`}>
                  1
                </span>
                <span className="w-3 h-0.5 bg-[#E7E0D5]" />
                <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  modStep === "checkout" ? "bg-[#091E26] text-[#E5C98B]" : (modStep === "success" ? "bg-emerald-100 text-emerald-700" : "bg-[#F4EFE7] text-[#5B6673]")
                }`}>
                  2
                </span>
                <span className="w-3 h-0.5 bg-[#E7E0D5]" />
                <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  modStep === "success" ? "bg-emerald-600 text-white" : "bg-[#F4EFE7] text-[#5B6673]"
                }`}>
                  3
                </span>
              </div>
            </div>
          </DialogHeader>

          {/* ══════════════════════════════════════════════════════════════════
              ETAPA 1: SIMULAÇÃO & PREVIEW
          ══════════════════════════════════════════════════════════════════ */}
          {modStep === "preview" && (
            <div className="space-y-4 py-2 text-xs">
              {previewError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <strong className="block font-bold">Aviso de Disponibilidade</strong>
                    <span>{previewError}</span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[#091E26] font-bold text-[11px]">Nova Data de Check-in (Entrada)</Label>
                  <Input
                    type="date"
                    value={modCheckinDate}
                    onChange={(e) => {
                      const val = e.target.value
                      setModCheckinDate(val)
                      if (val && modCheckoutDate) handleRunPreview(val, modCheckoutDate, modGuestCount)
                    }}
                    required
                    className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] rounded-xl text-xs h-10"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[#091E26] font-bold text-[11px]">Nova Data de Check-out (Saída)</Label>
                  <Input
                    type="date"
                    value={modCheckoutDate}
                    onChange={(e) => {
                      const val = e.target.value
                      setModCheckoutDate(val)
                      if (modCheckinDate && val) handleRunPreview(modCheckinDate, val, modGuestCount)
                    }}
                    required
                    min={modCheckinDate || undefined}
                    className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] rounded-xl text-xs h-10"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[#091E26] font-bold text-[11px]">Quantidade de Hóspedes</Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[1, 2, 3, 4].map(num => (
                    <Button
                      key={num}
                      type="button"
                      variant={modGuestCount === num ? "default" : "outline"}
                      onClick={() => {
                        setModGuestCount(num)
                        if (modCheckinDate && modCheckoutDate) handleRunPreview(modCheckinDate, modCheckoutDate, num)
                      }}
                      className={`h-9 rounded-xl text-xs font-bold ${
                        modGuestCount === num 
                          ? "bg-[#091E26] text-[#E5C98B] border-[#091E26] shadow-xs" 
                          : "bg-[#FAF7F2] border-[#E7E0D5] text-[#0F3D4C] hover:bg-[#F4EFE7] hover:border-[#C5A059]"
                      }`}
                    >
                      <Users className="w-3.5 h-3.5 mr-1 shrink-0" />
                      <span>{num} {num === 1 ? "Pessoa" : "Pessoas"}</span>
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[#091E26] text-[11px]">Motivo da alteração (opcional):</Label>
                <Input
                  value={modReason}
                  onChange={e => setModReason(e.target.value)}
                  placeholder="Ex: Extensão a trabalho, reagendamento..."
                  className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-xs h-9 rounded-xl text-[#091E26]"
                />
              </div>

              {/* Status de Disponibilidade & Feedback */}
              {previewLoading && (
                <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] flex items-center justify-center gap-2 text-[#5B6673] font-semibold">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#C5A059]" />
                  <span>Consultando disponibilidade e calculando valores...</span>
                </div>
              )}

              {previewData && !previewLoading && (
                <div className="space-y-3 pt-1">
                  {/* Badge de Disponibilidade */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#8C6D32]">
                      Status do Calendário
                    </span>
                    {previewData.available ? (
                      <Badge className="bg-emerald-600 text-white font-bold text-xs py-1 px-3 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Disponível para o Período</span>
                      </Badge>
                    ) : (
                      <Badge className="bg-rose-600 text-white font-bold text-xs py-1 px-3 flex items-center gap-1.5">
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        <span>Indisponível / Conflito</span>
                      </Badge>
                    )}
                  </div>

                  {/* Detalhamento de Custos */}
                  <div className="p-4 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl space-y-2.5">
                    <div className="flex flex-wrap justify-between items-center gap-1 text-[#5B6673]">
                      <span>Duração da Estadia:</span>
                      <span className="font-bold text-[#091E26]">
                        {previewData.originalDates?.nights} diárias → {previewData.newDates?.nights} diárias
                        {previewData.extraNights > 0 && (
                          <span className="text-[#0F3D4C] font-bold ml-1">(+{previewData.extraNights})</span>
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap justify-between items-center gap-1 text-[#5B6673]">
                      <span>Valor da Diária Base:</span>
                      <span className="font-bold text-[#091E26] font-mono">
                        R$ {Number(previewData.dailyRate).toFixed(2)}
                      </span>
                    </div>

                    {previewData.recalculatesPackagePix && (
                      <div className="space-y-1.5 pt-2 border-t border-[#C5A059]/35">
                        {previewData.newDates?.totalAmount !== undefined && (
                          <div className="flex flex-wrap justify-between items-center gap-1 text-[#1E293B] font-semibold">
                            <span>Novo Valor deste Flat:</span>
                            <span className="font-mono text-[#091E26] font-bold">
                              R$ {Number(previewData.newDates.totalAmount).toFixed(2)}
                            </span>
                          </div>
                        )}
                        <div className="flex flex-wrap justify-between items-center gap-1 font-bold text-[#091E26]">
                          <span>Novo Total PIX Único do Pacote:</span>
                          <span className="text-base text-[#0F3D4C] font-mono">
                            R$ {Number(previewData.projectedPackagePixTotal ?? data?.packageSummary?.pendingAmount ?? 0).toFixed(2)} (recalculado automaticamente)
                          </span>
                        </div>
                        <p className="text-[11px] text-[#5B6673] leading-relaxed">
                          {previewData.policyNotice || "Ao confirmar, o QR Code PIX único do pacote será atualizado automaticamente com o novo período."}
                        </p>
                      </div>
                    )}

                    {!previewData.recalculatesPackagePix && previewData.extraNights > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-[#EFEAE2]">
                        <div className="flex flex-wrap justify-between items-center gap-1 font-bold text-[#1E293B]">
                          <span>Acréscimo no Cartão de Crédito:</span>
                          <span className="text-sm text-[#091E26] font-mono">
                            + R$ {Number(previewData.additionalCardAmountToPay || computeCardAmount(previewData.additionalAmountToPay)).toFixed(2)}
                          </span>
                        </div>
                        <div className="flex flex-wrap justify-between items-center gap-1 font-bold text-emerald-950">
                          <span>Acréscimo com Desconto no PIX (-5%):</span>
                          <span className="text-base text-emerald-700 font-mono">
                            + R$ {Number(previewData.additionalAmountToPay).toFixed(2)}
                          </span>
                        </div>
                      </div>
                    )}

                    {!previewData.recalculatesPackagePix && previewData.refundAmount > 0 && (
                      <div className="flex flex-wrap justify-between items-center gap-1 pt-2 border-t border-[#EFEAE2] font-bold text-emerald-950">
                        <span>Estorno / Crédito Elegível:</span>
                        <span className="text-base text-emerald-700 font-mono">
                          - R$ {Number(previewData.refundAmount).toFixed(2)}
                        </span>
                      </div>
                    )}

                    {!previewData.requiresPayment &&
                      previewData.refundAmount <= 0 &&
                      !previewData.recalculatesPackagePix &&
                      !(previewData.extraNights > 0) && (
                        <div className="flex flex-wrap justify-between items-center gap-1 pt-2 border-t border-[#EFEAE2] font-bold text-[#1E293B]">
                          <span>Acréscimo Financeiro:</span>
                          <span className="text-emerald-700 font-bold">R$ 0,00 (Sem custo adicional)</span>
                        </div>
                      )}
                  </div>

                  {/* Aviso da Regra de 24h */}
                  {previewData.isUnder24h && previewData.nonRefundableReduction && (
                    <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
                      <AlertTriangle className="w-4.5 h-4.5 text-amber-700 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <strong className="block font-bold">Regra de Cancelamento / Redução (Menos de 24h)</strong>
                        <p className="text-[11px] leading-relaxed text-amber-800">
                          A redução de diárias ou hóspedes com menos de 24h do início da estadia não confere direito a estorno ou reembolso conforme as condições contratuais.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <DialogFooter className="gap-2 sm:gap-0 pt-3 border-t border-[#EFEAE2]">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setModifyModalOpen(false)}
                  className="rounded-xl border-[#E7E0D5] text-[#5B6673] hover:text-[#091E26]"
                >
                  Cancelar
                </Button>

                {previewData?.available && previewData?.requiresPayment && (
                  <Button
                    type="button"
                    disabled={checkoutLoading}
                    onClick={handleProceedToCheckout}
                    className="h-auto min-h-10 py-2 px-4 font-extrabold text-xs rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 whitespace-normal leading-tight text-center shadow-xs gap-1.5"
                  >
                    <span>{checkoutLoading ? "Gerando Cobrança..." : `Continuar para Pagamento (PIX R$ ${Number(previewData.additionalAmountToPay).toFixed(2)})`}</span>
                    <ArrowRight className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  </Button>
                )}

                {previewData?.available && !previewData?.requiresPayment && (
                  <Button
                    type="button"
                    disabled={checkoutLoading}
                    onClick={handleConfirmZeroCostModify}
                    className="h-auto min-h-10 py-2 px-4 font-bold text-xs rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white whitespace-normal leading-tight text-center shadow-xs gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {checkoutLoading
                        ? "Confirmando..."
                        : previewData?.recalculatesPackagePix
                          ? "Confirmar e Recalcular PIX Único"
                          : "Confirmar Alteração de Datas"}
                    </span>
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════
              ETAPA 2: CHECKOUT COM HOLD DE 30 MINUTOS
          ══════════════════════════════════════════════════════════════════ */}
          {modStep === "checkout" && checkoutData && (
            <div className="space-y-4 py-2 text-xs">
              {checkoutError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{checkoutError}</span>
                </div>
              )}

              {/* Banner de Hold Provisório com Cronômetro */}
              <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#C5A059]/50 flex flex-wrap items-center justify-between gap-3 text-[#091E26]">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Clock className="w-5 h-5 text-[#C5A059] shrink-0" />
                  <div className="min-w-0">
                    <span className="font-bold block text-xs">Bloqueio Provisório de 30 Minutos</span>
                    <span className="text-[11px] text-[#5B6673]">Suas datas estão reservadas enquanto conclui o pagamento.</span>
                  </div>
                </div>
                <HoldCountdownBadge
                  expiresAt={checkoutData.expiresAt}
                  onExpire={handleHoldExpire}
                />
              </div>

              {/* Caixa de Valor Adicional */}
              <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2.5">
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#8C6D32] block">
                    Valor Adicional a Liquidar
                  </span>
                  <span className="text-xs text-[#5B6673]">
                    Novas datas: {checkoutData.newDates?.checkinDate} até {checkoutData.newDates?.checkoutDate}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div className="p-2.5 bg-white rounded-xl border border-[#E7E0D5]">
                    <span className="text-[10px] font-bold uppercase text-[#5B6673] block">Valor no Cartão de Crédito</span>
                    <span className="text-base font-extrabold text-[#091E26] font-mono">
                      R$ {Number(checkoutData.additionalCardAmountToPay || computeCardAmount(checkoutData.additionalAmountToPay)).toFixed(2)}
                    </span>
                  </div>
                  <div className="p-2.5 bg-emerald-50 rounded-xl border border-emerald-200">
                    <span className="text-[10px] font-bold uppercase text-emerald-800 block">Valor com Desconto no PIX (-5%)</span>
                    <span className="text-base font-extrabold text-emerald-700 font-mono">
                      R$ {Number(checkoutData.additionalAmountToPay).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Seletor de Método de Pagamento */}
              <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#F4EFE7] border border-[#E7E0D5] rounded-2xl">
                <button
                  type="button"
                  onClick={() => setModPaymentMethod("pix")}
                  className={`p-2.5 rounded-xl text-center font-extrabold text-xs flex items-center justify-center gap-2 transition-all ${
                    modPaymentMethod === "pix"
                      ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                      : "text-[#5B6673] hover:text-[#091E26]"
                  }`}
                >
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>PIX Instantâneo (-5%)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setModPaymentMethod("card")}
                  className={`p-2.5 rounded-xl text-center font-extrabold text-xs flex items-center justify-center gap-2 transition-all ${
                    modPaymentMethod === "card"
                      ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                      : "text-[#5B6673] hover:text-[#091E26]"
                  }`}
                >
                  <CreditCard className="w-4 h-4 shrink-0" />
                  <span>Cartão de Crédito</span>
                </button>
              </div>

              {/* ABA PIX */}
              {modPaymentMethod === "pix" && (
                <div className="space-y-3.5 p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5]">
                  {checkoutData.pixQrCodeUrl && (
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <div className="p-2.5 bg-white border border-[#E7E0D5] rounded-2xl shadow-xs">
                        <img
                          src={checkoutData.pixQrCodeUrl}
                          alt="QR Code PIX para Alteração"
                          className="w-44 h-44 rounded-xl"
                        />
                      </div>
                      <span className="text-[11px] text-[#5B6673] font-medium text-center">
                        Abra o app do seu banco e aponte a câmera para o QR Code.
                      </span>
                    </div>
                  )}

                  {checkoutData.pixCopiaECola && (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap justify-between items-center gap-1">
                        <span className="text-[11px] font-bold text-[#091E26]">PIX Copia e Cola:</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(checkoutData.pixCopiaECola)
                            setModCopiedPix(true)
                            setTimeout(() => setModCopiedPix(false), 3000)
                          }}
                          className="text-xs font-bold text-[#0F3D4C] hover:text-[#091E26] flex items-center gap-1"
                        >
                          {modCopiedPix ? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />}
                          <span>{modCopiedPix ? "Código Copiado!" : "Copiar Código PIX"}</span>
                        </button>
                      </div>

                      <div className="p-2.5 bg-white rounded-xl border border-[#E7E0D5] font-mono text-[11px] text-[#5B6673] break-all select-all max-h-16 overflow-y-auto">
                        {checkoutData.pixCopiaECola}
                      </div>

                      <Button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(checkoutData.pixCopiaECola)
                          setModCopiedPix(true)
                          setTimeout(() => setModCopiedPix(false), 3000)
                        }}
                        className="w-full h-auto min-h-10 py-2 px-4 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold text-xs flex items-center justify-center gap-2 whitespace-normal leading-tight text-center mt-2 shadow-xs"
                      >
                        {modCopiedPix ? <Check className="w-4 h-4 text-emerald-400 shrink-0" /> : <Copy className="w-4 h-4 text-[#E5C98B] shrink-0" />}
                        <span>{modCopiedPix ? "Código PIX Copiado com Sucesso!" : "Copiar Código PIX"}</span>
                      </Button>
                    </div>
                  )}

                  {/* Feedback de Polling Ativo */}
                  <div className="p-3 bg-emerald-50/75 border border-emerald-200 rounded-xl flex items-center justify-center gap-2 text-emerald-800 font-semibold text-xs text-center">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                    <span>Aguardando confirmação bancária em tempo real...</span>
                  </div>
                </div>
              )}

              {/* ABA CARTÃO DE CRÉDITO */}
              {modPaymentMethod === "card" && (
                <div className="space-y-3.5 p-4 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5]">
                  <div className="text-center space-y-2 py-2">
                    <CreditCard className="w-10 h-10 text-[#0F3D4C] mx-auto" />
                    <h4 className="font-extrabold text-[#091E26] text-sm">Checkout Seguro Mercado Pago</h4>
                    <p className="text-xs text-[#5B6673] max-w-sm mx-auto leading-relaxed">
                      Você será redirecionado para o ambiente protegido do Mercado Pago para efetuar o pagamento com cartão de crédito.
                    </p>
                  </div>

                  {checkoutData.mpCheckoutUrl && (
                    <a
                      href={checkoutData.mpCheckoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full h-auto min-h-11 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold text-xs flex items-center justify-center gap-2 whitespace-normal leading-tight text-center shadow-xs transition-all"
                    >
                      <CreditCard className="w-4 h-4 text-[#E5C98B] shrink-0" />
                      <span>Pagar no Mercado Pago ↗</span>
                    </a>
                  )}

                  {/* Feedback de Polling Ativo */}
                  <div className="p-3 bg-white border border-[#E7E0D5] rounded-xl flex items-center justify-center gap-2 text-[#5B6673] font-semibold text-xs text-center">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#C5A059] shrink-0" />
                    <span>Após concluir o pagamento, esta tela atualizará automaticamente.</span>
                  </div>
                </div>
              )}

              <DialogFooter className="flex flex-col sm:flex-row justify-between gap-2 pt-3 border-t border-[#EFEAE2]">
                <Button
                  type="button"
                  variant="outline"
                  disabled={cancellingHold}
                  onClick={handleCancelHold}
                  className="h-auto min-h-10 py-2 px-4 rounded-xl border-rose-200 bg-rose-50/60 hover:bg-rose-100 text-rose-800 text-xs font-bold whitespace-normal leading-tight text-center"
                >
                  {cancellingHold ? "Cancelando Bloqueio..." : "Cancelar e Manter Datas Originais"}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setModStep("preview")}
                  className="h-auto min-h-10 py-2 px-4 rounded-xl text-[#5B6673] hover:text-[#091E26] text-xs font-semibold whitespace-normal leading-tight text-center"
                >
                  ← Voltar à Simulação
                </Button>
              </DialogFooter>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════
              ETAPA 3: SUCESSO & PROMPT DE RE-ASSINATURA OBRIGATÓRIA (R3)
          ══════════════════════════════════════════════════════════════════ */}
          {modStep === "success" && modifySuccessInfo && (
            <div className="space-y-4 py-3 text-xs">
              <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-200 flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-emerald-950">
                    Estadia Alterada com Sucesso!
                  </h3>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    {modifySuccessInfo.message}
                  </p>
                </div>
              </div>

              {/* Demonstrativo das Novas Datas */}
              <div className="p-4 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl space-y-2 text-[#5B6673]">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#8C6D32] block border-b border-[#EFEAE2] pb-1">
                  Resumo da Hospedagem Atualizada
                </span>
                <div className="flex flex-wrap justify-between gap-1">
                  <span>Novo Período:</span>
                  <strong className="text-[#091E26] font-bold">
                    {modifySuccessInfo.newCheckinDate} até {modifySuccessInfo.newCheckoutDate}
                  </strong>
                </div>
                <div className="flex flex-wrap justify-between gap-1">
                  <span>Acomodação:</span>
                  <strong className="text-[#091E26] font-bold">
                    Flat {modifySuccessInfo.newFlatNumber}
                  </strong>
                </div>
              </div>

              {/* ALERTA CRÍTICO: RE-ASSINATURA OBRIGATÓRIA DA FICHA DE CHECK-IN */}
              {modifySuccessInfo.needsReSignature && (
                <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border-2 border-amber-300 shadow-xs space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-2xs mt-0.5">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div>
                      <strong className="block text-amber-950 font-bold text-sm">
                        Assinatura da Ficha de Check-in Necessária
                      </strong>
                      <p className="text-xs text-amber-900 mt-1 leading-relaxed">
                        Como as datas ou a acomodação da sua reserva foram alteradas, sua assinatura digital anterior foi invalidada. É obrigatório assinar a nova Ficha Nacional de Registro de Hóspedes (FNRH) com as informações atualizadas.
                      </p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    onClick={() => {
                      setModifyModalOpen(false)
                      setLocation(modifySuccessInfo.reSignatureUrl || `/pre-checkin/${encodeURIComponent(modTargetFlat?.code || individualStayCode)}?resign=1`)
                    }}
                    className="w-full h-auto min-h-11 py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-extrabold text-xs sm:text-sm whitespace-normal leading-tight text-center shadow-sm flex items-center justify-center gap-2 transition-all active:scale-95"
                  >
                    <FileText className="w-4.5 h-4.5 shrink-0" />
                    <span>Assinar Nova Ficha de Check-in Agora →</span>
                  </Button>
                </div>
              )}

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setModifyModalOpen(false)}
                  className="w-full h-auto min-h-10 py-2 px-4 rounded-xl border-[#E7E0D5] text-[#0F3D4C] hover:border-[#C5A059] font-bold text-xs whitespace-normal leading-tight text-center"
                >
                  Concluir e Voltar ao Painel
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Modal: Confirmação de Não Perturbe (Reservas com Café da Manhã) ── */}
      <Dialog open={Boolean(pendingDndConfirm)} onOpenChange={(open) => { if (!open) setPendingDndConfirm(null) }}>
        <DialogContent className="sm:max-w-md bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-base sm:text-lg font-extrabold text-[#091E26] flex items-center gap-2">
              <BellOff className="w-5 h-5 text-rose-600 shrink-0" aria-hidden="true" />
              <span>Confirmar Modo Não Perturbe?</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5B6673]">
              {pendingDndConfirm?.mode === "stay"
                ? "Você selecionou ativar o Modo Não Perturbe durante toda a sua estadia."
                : "Você selecionou ativar o Modo Não Perturbe apenas para hoje."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="p-4 rounded-2xl bg-rose-50/90 border-2 border-rose-200 text-xs text-rose-950 space-y-1.5 leading-relaxed">
              <div className="flex items-center gap-1.5 font-extrabold text-rose-900 text-xs sm:text-sm">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
                <span>Atenção: as louças do café NÃO serão recolhidas</span>
              </div>
              <p className="text-xs text-rose-900/90">
                Com o Modo Não Perturbe ativado, nossa equipe não entrará no apartamento — portanto{" "}
                <strong>as louças, garrafas e bandejas do café da manhã NÃO serão recolhidas</strong>{" "}
                {pendingDndConfirm?.mode === "stay" ? "durante a estadia" : "hoje"}
                {isB2b
                  ? " (nem será feita a arrumação diária nem a reposição do frigobar)."
                  : " (e também não haverá reposição diária do frigobar)."}
              </p>
            </div>

            <div className="p-3 rounded-2xl bg-amber-50/75 border border-amber-200/80 text-[11px] text-amber-950 flex items-start gap-2 leading-relaxed">
              <Coffee className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                A entrega do seu café da manhã agendado continua normalmente no horário escolhido. Você poderá desativar o Não Perturbe a qualquer momento pelo Portal.
              </span>
            </div>

            <p className="text-xs font-bold text-[#091E26] pt-0.5">
              Deseja confirmar e ativar o Modo Não Perturbe?
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              autoFocus
              disabled={dndLoading}
              onClick={() => setPendingDndConfirm(null)}
              className="min-h-[44px] rounded-xl text-xs font-bold border-[#E7E0D5] text-[#1E293B] hover:bg-[#FAF7F2]"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={dndLoading}
              onClick={async () => {
                if (!pendingDndConfirm) return
                const { mode, forceAnserveOnly } = pendingDndConfirm
                setPendingDndConfirm(null)
                await handleToggleDnd(true, mode, forceAnserveOnly)
              }}
              className="min-h-[44px] rounded-xl text-xs font-bold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 gap-1.5"
            >
              {dndLoading ? (
                <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <BellOff className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
              )}
              <span>Confirmar e Ativar</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Modal: Confirmação de Cancelamento ──────────────────────────── */}
      <Dialog open={cancelModalOpen} onOpenChange={setCancelModalOpen}>
        <DialogContent className="sm:max-w-md bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-extrabold text-rose-600 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              Confirmar Cancelamento da Reserva
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5B6673]">
              Revise o valor do estorno calculado pelo sistema de acordo com a política vigente.
            </DialogDescription>
          </DialogHeader>

          {(() => {
            const isPaidConfirmedModal = Number(reservation.paidAmount) > 0 || reservation.paymentStatus === "pago_total" || reservation.paymentStatus === "pago"
            const effectivePaidModal = Number(reservation.paidAmount) > 0
              ? Number(reservation.paidAmount)
              : (isPaidConfirmedModal ? Number(reservation.totalAmount || 0) : 0)
            const cancelPol = calculateCancellationPolicy(
              reservation.createdAt || reservation.checkinDate,
              reservation.checkinDate,
              effectivePaidModal,
              reservation.checkinTime || "14:00"
            )

            return (
              <div className="space-y-4 py-2">
                <div className={`p-4 rounded-2xl border text-xs space-y-2 ${
                  cancelPol.policyType === "flexivel"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900" 
                    : "bg-rose-50 border-rose-200 text-rose-900"
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-1 font-bold text-sm">
                    <span>Reembolso Estimado:</span>
                    <span className="text-base font-extrabold font-mono">
                      {cancelPol.policyType === "flexivel"
                        ? (effectivePaidModal > 0
                            ? `R$ ${effectivePaidModal.toFixed(2)} (100%)`
                            : "Sem Cobrança (R$ 0,00 pago)")
                        : "R$ 0,00 (Sem Reembolso)"}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#5B6673]">
                    {cancelPol.explanation}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold text-[#091E26]">Motivo do cancelamento (opcional):</Label>
                  <Input
                    value={cancelReason}
                    onChange={e => setCancelReason(e.target.value)}
                    placeholder="Ex: Imprevisto de trabalho, remarcação..."
                    className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-xs h-9 rounded-xl text-[#091E26]"
                  />
                </div>

                <DialogFooter className="gap-2 sm:gap-0 pt-2">
                  <Button variant="outline" onClick={() => setCancelModalOpen(false)} className="rounded-xl border-[#E7E0D5] text-[#0F3D4C]">
                    Manter Reserva
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={cancelling}
                    onClick={async () => {
                      setCancelling(true)
                      try {
                        const cancelLocator = reservation.primaryReservationCode || reservation.code || code
                        const cancelQs = buildPortalAuthQuery()
                        const res = await fetch(`/api/pms/guest-portal/${encodeURIComponent(cancelLocator)}/cancel${cancelQs}`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            reason: cancelReason,
                            cancelWholePackage: false,
                          })
                        })
                        const json = await res.json()
                        if (res.ok) {
                          setCancelModalOpen(false)
                          setData((prev: any) => prev ? ({
                            ...prev,
                            packageSummary: json.packageSummary ?? prev.packageSummary,
                            reservation: {
                              ...prev.reservation,
                              status: "cancelada",
                              isCancelled: true,
                              cancelledAt: json.reservation?.cancelledAt || new Date().toISOString(),
                              cancellationReason: cancelReason || "Cancelamento pelo hóspede via autoatendimento",
                              refundStatus: json.refundStatus || "sem_reembolso",
                              refundAmount: json.refundAmount || 0,
                              refundedAmount: json.refundedAmount || 0,
                              refundGateway: json.refundGateway || null,
                              refundReceiptId: json.refundReceiptId || null,
                              refundMessage: json.refundMessage || null,
                              doorPassword: null,
                              accessCode: null
                            }
                          }) : null)
                          await fetchPortalData(code || reservation?.code, true)
                        } else {
                          alert(json.error || "Erro ao cancelar")
                        }
                      } catch {
                        alert("Erro de conexão com o servidor")
                      } finally {
                        setCancelling(false)
                      }
                    }}
                    className="font-bold text-xs rounded-xl"
                  >
                    {cancelling ? "Cancelando..." : "Sim, Cancelar Agora"}
                  </Button>
                </DialogFooter>
              </div>
            )
          })()}
        </DialogContent>
      </Dialog>

      {/* ── Modal: Recibo Oficial de Pagamento & Quitação ─────────────── */}
      <Dialog open={receiptModalOpen && !hideFinancialForGuest} onOpenChange={setReceiptModalOpen}>
        <DialogContent className="sm:max-w-xl max-h-[92vh] overflow-y-auto bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-7 shadow-2xl">
          <DialogHeader className="border-b border-[#EFEAE2] pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/80 flex items-center justify-center font-bold shadow-2xs shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-base sm:text-lg font-extrabold text-[#091E26] leading-snug">
                    Recibo Oficial de Pagamento
                  </DialogTitle>
                  <DialogDescription className="text-xs text-[#5B6673]">
                    Comprovante de quitação e confirmação de reserva
                  </DialogDescription>
                </div>
              </div>
              <Badge className="bg-emerald-600 text-white font-bold text-xs py-1 px-3 shrink-0">
                ✓ PAGO & QUITADO
              </Badge>
            </div>
          </DialogHeader>

          {/* Área Formatada para Impressão e Visualização */}
          <div id="corpflats-receipt-content" className="space-y-3.5 pt-2">
            {/* Cabeçalho do Recibo */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
              <div>
                <span className="text-xs font-extrabold text-[#091E26] tracking-tight block">
                  CORPFLATS HOSPEDAGENS LTDA
                </span>
                <span className="text-[11px] text-[#5B6673] block">
                  CNPJ: 47.964.813/0001-65 • Campos dos Goytacazes - RJ
                </span>
              </div>
              <div className="text-left sm:text-right">
                <span className="text-[10px] text-[#8C6D32] uppercase font-bold tracking-wider block">Recibo Nº</span>
                <span className="font-mono text-xs font-extrabold text-[#091E26]">
                  REC-{receiptLocatorCode}
                </span>
              </div>
            </div>

            {/* Dados do Hóspede e Reserva */}
            <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2 text-xs">
              <span className="text-[10.5px] font-extrabold text-[#8C6D32] uppercase tracking-wider block border-b border-[#EFEAE2] pb-1">
                Identificação da Reserva
              </span>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">{receiptHolderLabel}:</span>
                <span className="font-bold text-[#091E26]">{receiptHolderName}</span>
              </div>
              {receiptHolderDoc && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-[#5B6673]">CPF / CNPJ:</span>
                  <span className="font-mono font-semibold text-[#091E26]">{receiptHolderDoc}</span>
                </div>
              )}
              {receiptHolderPhone && (
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-[#5B6673]">Telefone / WhatsApp:</span>
                  <span className="font-semibold text-[#091E26]">{formatPhoneDisplay(receiptHolderPhone)}</span>
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Código Localizador:</span>
                <span className="font-mono font-extrabold text-[#0F3D4C]">{receiptLocatorCode}</span>
              </div>
            </div>

            {/* Detalhes da Acomodação */}
            <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2 text-xs">
              <span className="text-[10.5px] font-extrabold text-[#8C6D32] uppercase tracking-wider block border-b border-[#EFEAE2] pb-1">
                Acomodação & Estadia
              </span>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Unidade:</span>
                <span className="font-bold text-[#091E26]">{receiptUnitsLabel}</span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Check-in:</span>
                <span className="font-semibold text-[#091E26]">{checkinFormatted} (a partir das 14:00)</span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Check-out:</span>
                <span className="font-semibold text-[#091E26]">{checkoutFormatted} (até as 12:00)</span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Período Contratado:</span>
                <span className="font-semibold text-[#091E26]">
                  {pkgActiveReceiptItems.length > 1
                    ? `${pkgActiveReceiptItems.length} flats confirmados no pacote`
                    : `${nights} diária${nights > 1 ? "s" : ""} • ${guestCountLabel}`}
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-1">
                <span className="text-[#5B6673]">Configuração de Cama:</span>
                <span className="font-semibold text-[#091E26]">{bedConfigLabel}</span>
              </div>
            </div>

            {/* Composição da Estadia & Taxas por Origem / Período */}
            <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-3 text-xs">
              <span className="text-[10.5px] font-extrabold text-[#8C6D32] uppercase tracking-wider block border-b border-[#EFEAE2] pb-1">
                Composição da Estadia & Taxas
              </span>

              {/* 1. Agrupamento por origem / período */}
              <div className="space-y-2">
                {stayPackages.map((pkg, idx) => (
                  <div key={pkg.id || idx} className="p-2.5 bg-white rounded-xl border border-[#E7E0D5] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#091E26] text-xs">
                        {pkg.title}
                      </span>
                      <span className="font-mono font-bold text-[#091E26] text-xs shrink-0">
                        R$ {pkg.totalAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#5B6673] leading-snug">
                      {pkg.nightsCount} diária{pkg.nightsCount > 1 ? "s" : ""} ({formatDate(pkg.startDate)} a {formatDate(pkg.endDate)} — R$ {pkg.ratesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })})
                      {pkg.chargesSum > 0 && ` + ${pkg.chargesDescription || "Taxa de Limpeza"} (R$ ${pkg.chargesSum.toLocaleString("pt-BR", { minimumFractionDigits: 2 })})`}
                    </div>
                  </div>
                ))}
              </div>

              {/* 2. Detalhamento dia a dia das diárias e taxas */}
              {!pkgReceiptSummary && Array.isArray((reservation as any)?.dailyRates) && (reservation as any).dailyRates.length > 0 && (
                <div className="pt-2 border-t border-[#EFEAE2] space-y-1.5">
                  <span className="text-[10px] font-extrabold text-[#8C6D32] uppercase tracking-wider block">
                    Detalhamento Dia a Dia ({(reservation as any).dailyRates.length} diárias + taxas)
                  </span>
                  <div className="divide-y divide-[#EFEAE2] rounded-xl bg-white border border-[#E7E0D5] overflow-hidden">
                    {(reservation as any).dailyRates.map((dr: any, idx: number) => {
                      const chLabel = formatChannelName(dr.channel)
                      return (
                        <div key={idx} className="flex items-center justify-between px-3 py-1.5 text-[11px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono font-semibold text-[#091E26]">{formatDate(dr.date)}:</span>
                            <span className="text-[#5B6673] truncate">
                              {chLabel}{dr.notes ? ` • ${dr.notes}` : ""}
                            </span>
                          </div>
                          <span className="font-mono font-bold text-[#091E26] shrink-0 ml-2">
                            R$ {Number(dr.rate || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      )
                    })}
                    {Array.isArray((reservation as any)?.charges) && (reservation as any).charges.length > 0 ? (
                      (reservation as any).charges.map((c: any, idx: number) => (
                        <div key={`charge_${idx}`} className="flex items-center justify-between px-3 py-1.5 text-[11px] bg-[#FAF7F2]/60">
                          <span className="text-[#5B6673] font-medium">{c.title || "Taxa"}</span>
                          <span className="font-mono font-bold text-[#091E26] shrink-0 ml-2">
                            R$ {Number(c.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      ))
                    ) : (
                      Number((reservation as any)?.cleaningFee) > 0 ? (
                        <div className="flex items-center justify-between px-3 py-1.5 text-[11px] bg-[#FAF7F2]/60">
                          <span className="text-[#5B6673] font-medium">Taxa de Limpeza</span>
                          <span className="font-mono font-bold text-[#091E26] shrink-0 ml-2">
                            R$ {Number((reservation as any).cleaningFee).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      ) : null
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Detalhamento Financeiro & Liquidação em Cards Numerados */}
            <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-[#EFEAE2] pb-1">
                <span className="text-[10.5px] font-extrabold text-[#8C6D32] uppercase tracking-wider block">
                  Detalhamento Financeiro & Liquidação
                </span>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                  {resolvedPayments.length} {resolvedPayments.length > 1 ? "Transações Liquidadas" : "Transação Liquidada"}
                </span>
              </div>

              <div className="space-y-2.5">
                {resolvedPayments.map((p: any, idx: number) => {
                  const title = getPaymentTitle(p, idx, resolvedPayments.length, stayPackages, resolvedPayments)
                  const method = formatPaymentMethodDisplay(p.method, p.notes)
                  const dateStr = formatPaymentDateTime(p.date)
                  const isOtaPayment = /booking|airbnb/i.test(p.method || "")

                  return (
                    <div key={p.id || idx} className="p-3 bg-white rounded-xl border border-[#E7E0D5] shadow-2xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[#EFEAE2] pb-1.5">
                        <span className="font-bold text-[#091E26] text-xs">
                          {title}
                        </span>
                        <span className="font-mono font-extrabold text-emerald-700 text-xs">
                          R$ {Number(p.amount || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-[10px] text-[#5B6673] font-medium block">Meio de Liquidação:</span>
                          <span className="font-semibold text-[#091E26]">{method}</span>
                        </div>
                        {dateStr && (
                          <div>
                            <span className="text-[10px] text-[#5B6673] font-medium block">Data e Hora do Pagamento:</span>
                            <span className="font-semibold text-[#091E26]">{dateStr}</span>
                          </div>
                        )}
                      </div>

                      {/* Identificadores específicos deste pagamento */}
                      {!isOtaPayment && p.endToEndId && (
                        <div className="space-y-0.5 pt-1">
                          <span className="text-[10px] text-[#5B6673] font-medium block">End-to-End ID (Banco Central - SPI):</span>
                          <span className="font-mono text-[10.5px] text-emerald-800 font-bold break-all block bg-[#FAF7F2] p-1.5 rounded-lg border border-[#E7E0D5] select-all">
                            {p.endToEndId}
                          </span>
                        </div>
                      )}

                      {!isOtaPayment && p.txId && (
                        <div className="space-y-0.5 pt-1">
                          <span className="text-[10px] text-[#5B6673] font-medium block">Identificador TxID (Banco Inter):</span>
                          <span className="font-mono text-[10.5px] text-[#091E26] font-bold break-all block bg-[#FAF7F2] p-1.5 rounded-lg border border-[#E7E0D5] select-all">
                            {p.txId}
                          </span>
                        </div>
                      )}

                      {!isOtaPayment && p.mpPaymentId && (
                        <div className="space-y-0.5 pt-1">
                          <span className="text-[10px] text-[#5B6673] font-medium block">Identificador da Transação (Mercado Pago):</span>
                          <span className="font-mono text-[10.5px] text-[#0F3D4C] font-bold break-all block bg-[#FAF7F2] p-1.5 rounded-lg border border-[#E7E0D5] select-all">
                            {p.mpPaymentId}
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Caixa de Valor Total Quitado */}
            <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 block">
                  Total Liquidado
                </span>
                <span className="text-xs text-emerald-700 font-medium">
                  Saldo Restante: R$ 0,00
                </span>
              </div>
              <span className="text-xl sm:text-2xl font-extrabold text-emerald-800 font-mono">
                R$ {paidAmount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
              </span>
            </div>

            <div className="p-2.5 bg-[#FAF7F2] rounded-xl border border-dashed border-[#E7E0D5] text-center text-[10.5px] text-[#5B6673] leading-relaxed">
              Este documento comprova a quitação integral dos valores descritos e garante o acesso à unidade nas datas e horários estipulados.
            </div>
          </div>

          <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#EFEAE2]">
            <Button
              type="button"
              variant="outline"
              onClick={handleCopyReceipt}
              className="h-auto min-h-11 py-2.5 px-4 rounded-xl text-xs font-bold border-[#E7E0D5] bg-[#FAF7F2] hover:border-[#C5A059] text-[#0F3D4C] flex items-center justify-center gap-1.5 whitespace-normal leading-tight text-center flex-1"
            >
              {copiedReceipt ? <Check className="w-4 h-4 text-emerald-600 shrink-0" /> : <Copy className="w-4 h-4 text-[#C5A059] shrink-0" />}
              <span>{copiedReceipt ? "Comprovante Copiado!" : "Copiar Dados"}</span>
            </Button>

            <Button
              type="button"
              onClick={handlePrintReceipt}
              className="h-auto min-h-11 py-2.5 px-4 rounded-xl text-xs font-extrabold bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 flex items-center justify-center gap-1.5 whitespace-normal leading-tight text-center shadow-sm flex-1"
            >
              <Download className="w-4 h-4 text-[#E5C98B] shrink-0" />
              <span>Imprimir / Salvar em PDF</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Modal: Regras da Casa & Contrato ────────────────────────────── */}
      <Dialog open={termsModalOpen} onOpenChange={setTermsModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-extrabold text-[#091E26]">
              <ShieldCheck className="w-5 h-5 text-[#0F3D4C] shrink-0" />
              Regras dos Flats & Contrato de Hospedagem
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5B6673]">
              Termos aceitos no momento da reserva para a garantia de uma excelente estadia.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1.5 bg-[#F4EFE7] border border-[#E7E0D5] rounded-2xl">
            <button
              type="button"
              onClick={() => setTermsModalTab("rules")}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold transition-colors leading-snug ${
                termsModalTab === "rules"
                  ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                  : "text-[#5B6673] hover:text-[#091E26]"
              }`}
            >
              🏡 1. Regras do Imóvel e Convivência
            </button>
            <button
              type="button"
              onClick={() => setTermsModalTab("contract")}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold transition-colors leading-snug ${
                termsModalTab === "contract"
                  ? "bg-[#091E26] text-[#E5C98B] shadow-2xs"
                  : "text-[#5B6673] hover:text-[#091E26]"
              }`}
            >
              📜 2. Termos e Condições Contratuais
            </button>
          </div>

          <div className="py-3 text-xs leading-relaxed text-[#1E293B] whitespace-pre-line bg-[#FAF7F2] p-4 rounded-2xl border border-[#E7E0D5] font-sans max-h-96 overflow-y-auto">
            {termsModalTab === "rules" ? (
              data?.houseRules || termsAndRules
            ) : (
              data?.contractTerms || termsAndRules
            )}
          </div>

          <DialogFooter>
            <Button onClick={() => setTermsModalOpen(false)} className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold text-xs rounded-xl h-10">
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConvertToRequesterModal
        open={convertToRequesterOpen}
        onOpenChange={setConvertToRequesterOpen}
        reservationCode={individualStayCode || reservation.code}
        flatNumber={reservation.flatNumber}
        guestCount={reservation.guestCount || reservation.adults || 1}
        channelLabel={formatChannelName(reservation.channel)}
        initialRequesterName={reservation.guestName || ""}
        initialRequesterPhone={reservation.guestPhone || ""}
        initialRequesterEmail={reservation.guestEmail || ""}
        onConverted={(result) => {
          setLocation(result.requesterPortalUrl, { replace: true })
        }}
      />
    </div>
  )
}
