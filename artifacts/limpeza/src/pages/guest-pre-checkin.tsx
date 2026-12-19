import { memo, useState, useEffect, useRef, useMemo } from "react"
import { useRoute, useLocation } from "wouter"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { PdfPreview } from "@/components/pdf-preview"
import { 
  Building2, User, Phone, Mail, Camera, Upload, FileText, CheckCircle2, 
  MapPin, ShieldCheck, ArrowRight, ArrowLeft, PenTool, AlertCircle, AlertTriangle, Zap, Car,
  Printer, Edit3, Share2, Eye, ZoomIn, Download, ExternalLink, MessageCircle, Clock, Calendar, Check, Ban, Lock, Award, KeyRound, Search, RefreshCw, Copy, Globe
} from "lucide-react"
import { getCurrentSession, saveSessionLocally } from "@/lib/auth-client"
import { compressImage } from "@/lib/image-compression"
import { isValidBrazilianCpf } from "./agency-guest-credential"
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo"
import { PortalHeroPicture } from "@/components/portal-hero-picture"
import { ConvertToRequesterBanner, ConvertToRequesterModal } from "@/components/convert-to-requester-modal"
import { getRequesterDeviceToken, shouldBypassRequesterAutoRedirect } from "@/lib/requester-portal-memory"
import { formatSmartPhone, formatCpfOrPassport, formatPassport, formatPhoneForWhatsAppCheck, isPlausibleCpfOrPassport, isValidPassportNumber } from "@/lib/phone-mask"
import {
  inspectSlotDuplicates,
  normalizeGuestDocumentForDuplicateCheck,
  normalizeGuestFullNameForDuplicateCheck,
  type GuestSlotCandidate,
} from "@/lib/duplicate-guest-guard"
import { useStableCallback } from "@/lib/render-freeze"

const COMMON_COUNTRIES = [
  "Reino Unido",
  "Estados Unidos",
  "Portugal",
  "Argentina",
  "Chile",
  "Uruguai",
  "Colômbia",
  "Espanha",
  "França",
  "Itália",
  "Alemanha",
  "Países Baixos (Holanda)",
  "Noruega",
  "Canadá",
  "México",
  "Peru",
  "Paraguai",
  "Suíça",
  "Bélgica",
  "Irlanda",
  "Japão",
  "China",
  "Índia",
  "Austrália",
  "África do Sul",
  "Brasil"
]

const toDisplayDate = (val?: string | null): string => {
  if (!val) return ""
  const s = String(val).trim()
  if (s.includes("/")) return s
  if (s.includes("-")) {
    const parts = s.substring(0, 10).split("-")
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2].padStart(2, "0")}/${parts[1].padStart(2, "0")}/${parts[0]}`
    }
  }
  return s
}

function formatChannelName(channel?: string): string {
  const c = String(channel || "").toLowerCase()
  if (c.includes("booking")) return "Booking.com"
  if (c.includes("airbnb")) return "Airbnb"
  if (c.includes("whatsapp")) return "WhatsApp"
  if (c.includes("site") || c.includes("direto")) return "Canal Direto"
  if (c.includes("b2b") || c.includes("corp")) return "Corporativo B2B"
  return channel ? (channel.charAt(0).toUpperCase() + channel.slice(1)) : "Reserva Confirmada"
}

function WhatsAppIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
    </svg>
  )
}

const toIsoDate = (val?: string | null): string => {
  if (!val) return ""
  const s = String(val).trim()
  if (s.includes("-") && s.split("-")[0].length === 4) {
    return s.substring(0, 10)
  }
  if (s.includes("/")) {
    const parts = s.split("/")
    if (parts.length === 3 && parts[2].length === 4) {
      return `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`
    }
  }
  return s
}

const isValidBirthDate = (day: number, month: number, year: number): boolean => {
  const currentYear = new Date().getFullYear()
  if (year < 1900 || year > currentYear) return false
  if (month < 1 || month > 12) return false
  if (day < 1 || day > 31) return false
  const d = new Date(year, month - 1, day)
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
}

const formatRemainingTime = (totalSeconds: number | null) => {
  if (totalSeconds === null) return "--:--"
  if (totalSeconds <= 0) return "00:00 (Expirado)"
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`
  }
  return `${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`
}

const SignatureTokenCountdownBadge = memo(function SignatureTokenCountdownBadge({
  expiresAt,
  onExpire,
}: {
  expiresAt: string | null
  onExpire: () => void
}) {
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(() => {
    if (!expiresAt) return null
    const diff = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
    return diff > 0 ? diff : 0
  })
  const expiredNotifiedRef = useRef(false)

  useEffect(() => {
    expiredNotifiedRef.current = false
    if (!expiresAt) {
      setSecondsRemaining(null)
      return
    }
    const tick = () => {
      const diff = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)
      if (diff <= 0) {
        setSecondsRemaining(0)
        if (!expiredNotifiedRef.current) {
          expiredNotifiedRef.current = true
          onExpire()
        }
      } else {
        setSecondsRemaining(diff)
      }
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [expiresAt, onExpire])

  return (
    <Badge className={`text-xs font-mono font-bold py-1 px-2.5 flex items-center gap-1.5 shadow-none ${
      secondsRemaining !== null && secondsRemaining <= 900
        ? "bg-amber-100 text-amber-900 border-amber-300 animate-pulse"
        : "bg-emerald-100 text-emerald-800 border-emerald-300"
    }`}>
      <Clock className="w-3.5 h-3.5" />
      <span>Validade: {formatRemainingTime(secondsRemaining)}</span>
    </Badge>
  )
})

const OtpResendButton = memo(function OtpResendButton({
  cooldownUntilMs,
  otpSent,
  otpLoading,
  onResend,
}: {
  cooldownUntilMs: number
  otpSent: boolean
  otpLoading: boolean
  onResend: () => void
}) {
  const [secondsLeft, setSecondsLeft] = useState(() => {
    if (!cooldownUntilMs) return 0
    const diff = Math.ceil((cooldownUntilMs - Date.now()) / 1000)
    return diff > 0 ? diff : 0
  })

  useEffect(() => {
    if (!cooldownUntilMs) {
      setSecondsLeft(0)
      return
    }
    const initialDiff = Math.ceil((cooldownUntilMs - Date.now()) / 1000)
    setSecondsLeft(initialDiff > 0 ? initialDiff : 0)
    if (initialDiff <= 0) return

    const timer = setInterval(() => {
      const diff = Math.ceil((cooldownUntilMs - Date.now()) / 1000)
      if (diff <= 0) {
        setSecondsLeft(0)
        clearInterval(timer)
      } else {
        setSecondsLeft(diff)
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownUntilMs])

  return (
    <Button
      type="button"
      variant={otpSent ? "outline" : "default"}
      size="sm"
      disabled={secondsLeft > 0 || otpLoading}
      onClick={onResend}
      className={
        otpSent
          ? "text-xs font-bold text-[#0F3D4C] bg-[#FAF7F2] hover:bg-[#F4EFE7] border-[#E7E0D5] hover:border-[#C5A059] rounded-xl h-auto min-h-12 py-2 px-3 whitespace-normal leading-tight gap-1.5 flex-1 sm:flex-none"
          : "text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 border-emerald-600 rounded-xl h-auto min-h-12 py-2 px-4 whitespace-normal leading-tight gap-1.5 flex-1 sm:flex-none shadow-sm"
      }
    >
      {otpSent ? (
        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${otpLoading ? "animate-spin" : ""}`} />
      ) : (
        <MessageCircle className={`w-4 h-4 shrink-0 ${otpLoading ? "animate-pulse" : ""}`} />
      )}
      <span>
        {otpLoading
          ? "Enviando..."
          : secondsLeft > 0
          ? `Reenviar (${secondsLeft}s)`
          : otpSent
          ? "Reenviar no WhatsApp"
          : "📲 Enviar Código no WhatsApp"}
      </span>
    </Button>
  )
})

export default function GuestPreCheckin() {
  const [, params] = useRoute("/pre-checkin/:code")
  const [, setLocation] = useLocation()

  const getQueryCode = () => {
    if (params?.code) return params.code
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      return sp.get("code") || sp.get("res") || sp.get("reserva") || sp.get("q") || ""
    }
    return ""
  }

  const code = getQueryCode()
  const [searchCodeInput, setSearchCodeInput] = useState("")

  const isResignParam = useMemo(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      return sp.get("resign") === "1"
    }
    return false
  }, [])

  const [step, setStep] = useState(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get("resign") === "1" && !sp.get("step")) return 3
      const st = parseInt(sp.get("step") || "1", 10)
      if (st >= 1 && st <= 3) return st
    }
    return 1
  })

  // Synchronize browser history and popstate for out-of-order Back button navigation
  useEffect(() => {
    const handlePopState = () => {
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search)
        const st = parseInt(sp.get("step") || "1", 10)
        if (st >= 1 && st <= 3) {
          setStep(st)
        }
      }
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href)
        const currentUrlStep = parseInt(url.searchParams.get("step") || "1", 10)
        if (currentUrlStep !== step) {
          url.searchParams.set("step", String(step))
          window.history.pushState({ step }, "", url.toString())
        }
      } catch {}
    }
  }, [step])
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [isCompleted, setIsCompleted] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [compressing, setCompressing] = useState(false)
  const [canConvertToRequester, setCanConvertToRequester] = useState(false)
  const [convertToRequesterOpen, setConvertToRequesterOpen] = useState(false)

  // Minor of age (ECA Art. 82)
  const [minorKinship, setMinorKinship] = useState("filho")
  const [minorAuthDocPhoto, setMinorAuthDocPhoto] = useState<string | null>(null)

  // Read-only / Immutable document mode (tablet / print)
  const isReadOnlyDocument = useMemo(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search)
      return sp.get("view") === "document" || sp.get("readonly") === "true"
    }
    return false
  }, [])

  // Zoom / Lightbox State
  const [zoomedPhoto, setZoomedPhoto] = useState<{ url: string, title: string } | null>(null)

  // Reservation & Guest info
  const [reservation, setReservation] = useState<any | null>(null)
  const [guestList, setGuestList] = useState<any[]>([])
  const [selectedGuestIndex, setSelectedGuestIndex] = useState(() => {
    if (typeof window !== "undefined") {
      const gParam = new URLSearchParams(window.location.search).get("guest")
      if (gParam) return Number(gParam) || 1
    }
    return 1
  })
  const [completedTimestamp, setCompletedTimestamp] = useState<string | null>(null)
  const [guestCode, setGuestCode] = useState<string>("")
  const [isReturningGuest, setIsReturningGuest] = useState<boolean>(false)

  const [fullName, setFullName] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [docType, setDocType] = useState<"CPF" | "Passaporte">("CPF")
  const [country, setCountry] = useState("Brasil")
  const isPassportDoc = docType === "Passaporte"
  const [document, setDocument] = useState("")
  const [birthDate, setBirthDate] = useState("")
  const [birthDateInput, setBirthDateInput] = useState("")
  const datePickerRef = useRef<HTMLInputElement>(null)
  const [gender, setGender] = useState("masculino")
  const [cep, setCep] = useState("")
  const [loadingCep, setLoadingCep] = useState(false)
  const [address, setAddress] = useState("")
  const [street, setStreet] = useState("")
  const [streetNumber, setStreetNumber] = useState("")
  const [complement, setComplement] = useState("")
  const [neighborhood, setNeighborhood] = useState("")
  const numberInputRef = useRef<HTMLInputElement>(null)
  const [city, setCity] = useState("")
  const [state, setState] = useState("RJ")
  const [stepError, setStepError] = useState<{ step: 1 | 2 | 3; message: string; field?: string } | null>(null)
  const [checkingStep1, setCheckingStep1] = useState(false)

  // Refs para rolagem suave e roteamento acessível de foco em caso de pendência/erro
  const step1FullNameRef = useRef<HTMLInputElement>(null)
  const step1DocRef = useRef<HTMLInputElement>(null)
  const step1CountryRef = useRef<HTMLInputElement>(null)
  const step1BirthRef = useRef<HTMLInputElement>(null)
  const step1PhoneRef = useRef<HTMLInputElement>(null)
  const step1EmailRef = useRef<HTMLInputElement>(null)
  const step1StreetRef = useRef<HTMLInputElement>(null)
  const step1OriginCityRef = useRef<HTMLInputElement>(null)
  const step1DestCityRef = useRef<HTMLInputElement>(null)
  const step1PlateRef = useRef<HTMLInputElement>(null)
  const step1TravelSectionRef = useRef<HTMLDivElement>(null)
  const step1MinorSectionRef = useRef<HTMLDivElement>(null)
  const step2UploadSectionRef = useRef<HTMLDivElement>(null)
  const step3SessionSectionRef = useRef<HTMLDivElement>(null)
  const step3OtpSectionRef = useRef<HTMLDivElement>(null)
  const step3OtpInputRef = useRef<HTMLInputElement>(null)
  const step3SignatureSectionRef = useRef<HTMLDivElement>(null)
  const step3LegalSectionRef = useRef<HTMLDivElement>(null)
  const step3LegalCheckboxRef = useRef<HTMLInputElement>(null)
  const stepErrorBannerRef = useRef<HTMLDivElement>(null)
  const tokenRequestInFlightRef = useRef<Promise<string | null> | null>(null)

  const reportStepError = (
    targetStep: 1 | 2 | 3,
    message: string,
    targetEl?: HTMLElement | null,
    field?: string
  ) => {
    setStepError({ step: targetStep, message, field })
    if (typeof window === "undefined") return
    window.requestAnimationFrame(() => {
      const el = targetEl || stepErrorBannerRef.current
      if (!el) return
      try {
        el.scrollIntoView({ behavior: "smooth", block: "center" })
      } catch {}
      try {
        if (typeof (el as HTMLElement).focus === "function") {
          ;(el as HTMLElement).focus({ preventScroll: true })
        }
      } catch {}
    })
  }

  const clearStepError = (field?: string) => {
    setStepError((prev) => {
      if (!prev) return null
      if (!field || !prev.field || prev.field === field) return null
      return prev
    })
  }

  const handleSelectDocType = (nextType: "CPF" | "Passaporte") => {
    setDocType(nextType)
    clearStepError("document")
    clearStepError("country")
    if (nextType === "Passaporte") {
      setDocument((prev) => formatPassport(prev))
      setCountry((prev) => (prev === "Brasil" ? "" : prev))
      setOriginCountry((prev) => (prev === "Brasil" ? "" : prev))
      if (state === "RJ" && !cep.trim() && !city.trim()) {
        setState("")
      }
      if (originState === "RJ" && !originCity.trim()) {
        setOriginState("")
      }
    } else {
      setDocument((prev) => formatCpfOrPassport(prev))
      setCountry("Brasil")
      setOriginCountry("Brasil")
      setDestinationCountry("Brasil")
      if (!state) setState("RJ")
      if (!originState) setOriginState("RJ")
      if (!destinationState) setDestinationState("RJ")
    }
  }
  const [transportMethod, setTransportMethod] = useState("")
  // Qualquer opção de carro ou moto (inclui os valores legados "carro" / "moto") habilita o cadastro completo do veículo
  const isMotoTransport = ["moto", "Moto", "Moto própria", "Moto alugada"].includes(transportMethod)
  const isCarTransport = ["carro", "Carro próprio", "Carro alugado", "moto", "Moto", "Moto própria", "Moto alugada"].includes(transportMethod)
  const [travelReason, setTravelReason] = useState("")
  const [originCity, setOriginCity] = useState("")
  const [originState, setOriginState] = useState("RJ")
  const [originCountry, setOriginCountry] = useState("Brasil")
  const [destinationCity, setDestinationCity] = useState("Campos dos Goytacazes")
  const [destinationState, setDestinationState] = useState("RJ")
  const [destinationCountry, setDestinationCountry] = useState("Brasil")
  const [optInMarketing, setOptInMarketing] = useState(false)
  const [geolocationData, setGeolocationData] = useState<{
    latitude?: number
    longitude?: number
    accuracy?: number
    status: "granted" | "denied" | "unavailable" | "prompt"
  }>({ status: "prompt" })

  // Photos, Signature, Terms & Vehicle
  const [docPhoto, setDocPhoto] = useState<string | null>(null)
  const [isSavedDocFromProfile, setIsSavedDocFromProfile] = useState(false)
  const [aiInspectingDoc, setAiInspectingDoc] = useState(false)
  const [aiDocResult, setAiDocResult] = useState<{
    isOfficialDocument?: boolean
    documentType?: string
    detectedDocumentType?: string | null
    invalidDocumentReason?: string | null
    isLegible?: boolean
    legibilityReason?: string
    isCamposResident?: boolean
    isMinor?: boolean
    calculatedAge?: number | null
    extractedName?: string
    extractedCpf?: string
    extractedDocumentNumber?: string
    documentNumberMatches?: boolean | null
    extractedCountry?: string
    extractedCity?: string
    extractedState?: string
    extractedBirthDate?: string
    nameMatches?: boolean | null
    providedNameMatches?: boolean | null
    reservationName?: string
    reservationNameMatches?: boolean | null
    cpfMatches?: boolean | null
    reservationCpfMatches?: boolean | null
    birthDateMatches?: boolean | null
    identityMatches?: boolean
    canonicalGuestName?: string
    nameAutoCorrected?: boolean
    duplicateReservationGuest?: boolean
    belongsToOtherSlotIndex?: number
    duplicateGuestReason?: string | null
    mismatchReasons?: string[]
    summary?: string
  } | null>(null)
  const [selfiePhoto, setSelfiePhoto] = useState<string | null>(null)
  const [signatureData, setSignatureData] = useState<string | null>(null)
  const [acceptedHouseRules, setAcceptedHouseRules] = useState(false)
  const [acceptedContract, setAcceptedContract] = useState(false)
  const [legalDeclarationAccepted, setLegalDeclarationAccepted] = useState(false)
  const [generatedPdfInfo, setGeneratedPdfInfo] = useState<any | null>(null)
  const [tokenInfo, setTokenInfo] = useState<{ valid: boolean, message?: string } | null>(null)
  // Token temporário de assinatura de 2 horas (MP 2.200-2/2001 e Lei 14.063/2020)
  const [signatureToken, setSignatureToken] = useState<string>("")
  const [tokenExpiresAt, setTokenExpiresAt] = useState<string | null>(null)
  const [isTokenClockExpired, setIsTokenClockExpired] = useState<boolean>(false)
  const isTokenSessionExpired = Boolean(
    isTokenClockExpired ||
    (tokenInfo && !tokenInfo.valid)
  )
  const handleSignatureTokenExpire = useStableCallback(() => {
    setIsTokenClockExpired(true)
    setTokenInfo({
      valid: false,
      message: "Sua sessão de assinatura de 2 horas expirou por motivos de segurança jurídica."
    })
  })
  const [autosaveStatus, setAutosaveStatus] = useState<"idle" | "saving" | "saved" | "offline">("idle")
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  const [preCheckinBlockedByServer, setPreCheckinBlockedByServer] = useState(false)
  const clientSessionIdRef = useRef<string>(`pre_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
  const clientSeqRef = useRef<number>(0)
  const isHydratingRef = useRef<boolean>(true)
  const hydratedKeyRef = useRef<string | null>(null)
  const lastSavedHashRef = useRef<string>("")
  const needsImmediateServerSyncRef = useRef<boolean>(false)
  const inFlightAutosaveRef = useRef<Promise<any> | null>(null)
  const submittingRef = useRef<boolean>(false)
  const prevDiscreteKeyRef = useRef<string>("")
  const docUploadGenRef = useRef<number>(0)
  const minorAuthUploadGenRef = useRef<number>(0)
  const lastInspectedDocGenRef = useRef<number>(-1)

  const draftDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const serverAutosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingTextDraftRef = useRef<{ key: string; payload: Record<string, any> } | null>(null)
  const pendingServerPayloadRef = useRef<{ code: string; guestIndex: number; payload: Record<string, any> } | null>(null)
  const prevDraftStepRef = useRef<{ key: string; step: number } | null>(null)

  const isPreReservationRecordBlocked = (resObj: any): boolean => {
    if (!resObj) return false
    const chan = String(resObj.channel || "").toLowerCase()
    const isOtaChan =
      chan.includes("booking") ||
      chan.includes("airbnb") ||
      chan.includes("b2b") ||
      Boolean(resObj.agencyId || resObj.b2bReservationNumber)
    if (isOtaChan) return false
    const st = String(resObj.status || "").toLowerCase()
    return st === "pre_reserva" || st === "pendente"
  }

  const sendAutosaveToServer = useStableCallback(
    async (
      targetCode: string,
      targetGuestIndex: number,
      payload: Record<string, any>,
      opts?: { keepalive?: boolean; priorityLow?: boolean }
    ) => {
      const cleanCode = String(targetCode || "").trim()
      if (!cleanCode) return null

      const seq = ++clientSeqRef.current
      const bodyObj: Record<string, any> = {
        guestIndex: targetGuestIndex,
        reservationId: reservation?.id,
        clientSessionId: clientSessionIdRef.current,
        clientSeq: seq,
        ...payload
      }
      const url = `/api/pms/pre-checkin/${encodeURIComponent(cleanCode)}/autosave`

      if (opts?.keepalive) {
        try {
          const json = JSON.stringify(bodyObj)
          if (json.length < 60_000) {
            fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: json,
              keepalive: true
            }).catch(() => {
              try {
                if (typeof navigator !== "undefined" && navigator.sendBeacon) {
                  navigator.sendBeacon(url, new Blob([json], { type: "application/json" }))
                }
              } catch {}
            })
            return null
          }
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: json
          }).catch(() => {})
        } catch {}
        return null
      }

      setAutosaveStatus("saving")
      let reqPromise: Promise<any> | null = null
      reqPromise = (async () => {
        try {
          const fetchOpts: RequestInit & { priority?: string } = {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyObj)
          }
          if (opts?.priorityLow) {
            fetchOpts.priority = "low"
          }
          const res = await fetch(url, fetchOpts)
          if (!res.ok) {
            if (res.status >= 500) {
              pendingServerPayloadRef.current = { code: cleanCode, guestIndex: targetGuestIndex, payload }
              setAutosaveStatus("offline")
            }
            return null
          }
          const data = await res.json().catch(() => null)
          if (data?.ok) {
            if (data.guestCode && !guestCode) {
              setGuestCode(data.guestCode)
            }
            if (data.savedAtMs && typeof window !== "undefined") {
              try {
                const draftKey = `cf_precheckin_draft_${cleanCode.toUpperCase()}_g${targetGuestIndex}`
                const raw = localStorage.getItem(draftKey)
                if (raw) {
                  const parsed = JSON.parse(raw)
                  parsed.updatedAt = data.savedAtMs
                  localStorage.setItem(draftKey, JSON.stringify(parsed))
                }
              } catch {}
            }
            setAutosaveStatus("saved")
            setLastSavedAt(Date.now())
          }
          return data
        } catch {
          pendingServerPayloadRef.current = { code: cleanCode, guestIndex: targetGuestIndex, payload }
          setAutosaveStatus("offline")
          return null
        } finally {
          if (inFlightAutosaveRef.current === reqPromise) {
            inFlightAutosaveRef.current = null
          }
        }
      })()

      inFlightAutosaveRef.current = reqPromise
      return reqPromise
    }
  )

  const flushPendingTextDraft = useStableCallback((opts?: { keepalive?: boolean }) => {
    if (draftDebounceTimerRef.current !== null) {
      clearTimeout(draftDebounceTimerRef.current)
      draftDebounceTimerRef.current = null
    }
    if (serverAutosaveTimerRef.current !== null) {
      clearTimeout(serverAutosaveTimerRef.current)
      serverAutosaveTimerRef.current = null
    }
    const pending = pendingTextDraftRef.current
    if (pending && typeof window !== "undefined") {
      pendingTextDraftRef.current = null
      try {
        localStorage.setItem(
          pending.key,
          JSON.stringify({ ...pending.payload, updatedAt: Date.now() })
        )
      } catch {}
    }
    const pendingServer = pendingServerPayloadRef.current
    if (pendingServer) {
      pendingServerPayloadRef.current = null
      const payloadToSend = opts?.keepalive
        ? { ...pendingServer.payload, vehicleReadyForGarage: true }
        : pendingServer.payload
      void sendAutosaveToServer(pendingServer.code, pendingServer.guestIndex, payloadToSend, {
        keepalive: Boolean(opts?.keepalive)
      })
    }
  })

  const cancelPendingTextDraft = useStableCallback(() => {
    if (draftDebounceTimerRef.current !== null) {
      clearTimeout(draftDebounceTimerRef.current)
      draftDebounceTimerRef.current = null
    }
    if (serverAutosaveTimerRef.current !== null) {
      clearTimeout(serverAutosaveTimerRef.current)
      serverAutosaveTimerRef.current = null
    }
    pendingTextDraftRef.current = null
    pendingServerPayloadRef.current = null
  })
  const [isRefreshingToken, setIsRefreshingToken] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [termsModalOpen, setTermsModalOpen] = useState(false)
  const [termsModalTab, setTermsModalTab] = useState<"rules" | "contract">("rules")
  const [settings, setSettings] = useState<any>(null)
  const [siteConfig, setSiteConfig] = useState<any>(null)
  const [checkinProvider, setCheckinProvider] = useState<string>("proprio")
  const [serproPrecheckinUrl, setSerproPrecheckinUrl] = useState<string | null>(null)
  const resolvedSerproUrl = serproPrecheckinUrl || reservation?.serproPrecheckinUrl || reservation?.link_precheckin || null
  const isGovTriagemMode = Boolean(
    (checkinProvider === "gov_fnrh" || settings?.checkinProvider === "gov_fnrh") &&
    resolvedSerproUrl
  )

  // Token OTP via WhatsApp / E-mail (2FA - Duplo Fator de Autenticação)
  const [whatsappOtpInput, setWhatsappOtpInput] = useState("")
  const [otpSent, setOtpSent] = useState(false)
  const [otpLoading, setOtpLoading] = useState(false)
  const [otpCooldownUntilMs, setOtpCooldownUntilMs] = useState(0)
  const startOtpCooldown = (seconds: number) => {
    const secs = Number(seconds) || 0
    setOtpCooldownUntilMs(secs > 0 ? Date.now() + secs * 1000 : 0)
  }
  const [otpMaskedPhone, setOtpMaskedPhone] = useState("")
  const [otpMaskedEmail, setOtpMaskedEmail] = useState("")
  const [otpChannel, setOtpChannel] = useState<"whatsapp" | "email">("whatsapp")
  const [otpVerified, setOtpVerified] = useState(false)
  const [otpError, setOtpError] = useState<string | null>(null)
  const [otpSuccessMessage, setOtpSuccessMessage] = useState<string | null>(null)

  // Veículo para Garagem & Previsão de Chegada (ETA)
  const [vehiclePlate, setVehiclePlate] = useState("")
  const [vehicleModel, setVehicleModel] = useState("")
  const [vehicleBrand, setVehicleBrand] = useState("")
  const [vehicleColor, setVehicleColor] = useState("")
  const [estimatedArrivalTime, setEstimatedArrivalTime] = useState("")

  // Cálculo de idade e detecção de menor de idade (ECA Art. 82)
  const calculatedAge = useMemo(() => {
    if (!birthDate) return null
    let y: number, m: number, d: number
    if (birthDate.includes("-")) {
      const parts = birthDate.split("-")
      if (parts.length < 3) return null
      y = parseInt(parts[0], 10)
      m = parseInt(parts[1], 10) - 1
      d = parseInt(parts[2], 10)
    } else if (birthDate.includes("/")) {
      const parts = birthDate.split("/")
      if (parts.length < 3) return null
      d = parseInt(parts[0], 10)
      m = parseInt(parts[1], 10) - 1
      y = parseInt(parts[2], 10)
    } else {
      return null
    }
    if (isNaN(y) || isNaN(m) || isNaN(d)) return null
    const bDate = new Date(y, m, d)
    const now = new Date()
    let age = now.getFullYear() - bDate.getFullYear()
    const monthDiff = now.getMonth() - bDate.getMonth()
    if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < bDate.getDate())) {
      age--
    }
    return age >= 0 ? age : null
  }, [birthDate])

  const isMinorGuest = calculatedAge !== null && calculatedAge < 18

  const preCheckinOtherSlots = useMemo<GuestSlotCandidate[]>(() => {
    const slotsByIdx = new Map<number, GuestSlotCandidate>()
    const calcAgeIso = (val?: string | null): number | null => {
      if (!val) return null
      const iso = toIsoDate(val)
      const parts = iso.split("-")
      if (parts.length < 3) return null
      const y = parseInt(parts[0], 10)
      const m = parseInt(parts[1], 10) - 1
      const d = parseInt(parts[2], 10)
      if (isNaN(y) || isNaN(m) || isNaN(d)) return null
      const dt = new Date(y, m, d)
      const now = new Date()
      let age = now.getFullYear() - dt.getFullYear()
      const md = now.getMonth() - dt.getMonth()
      if (md < 0 || (md === 0 && now.getDate() < dt.getDate())) age--
      return age >= 0 ? age : null
    }

    if (Array.isArray(guestList)) {
      for (let arrIdx = 0; arrIdx < guestList.length; arrIdx++) {
        const g = guestList[arrIdx]
        const idx = Number(g?.index || g?.order || arrIdx + 1) || 0
        if (!idx || idx === Number(selectedGuestIndex)) continue
        const gAge = calcAgeIso(g?.birthDate)
        slotsByIdx.set(idx, {
          flatIndex: 0,
          guestIndex: idx,
          name: g?.name || (idx === 1 ? reservation?.guestName : ""),
          document: g?.cpf || g?.document || (idx === 1 ? reservation?.guestDocument : ""),
          phone: g?.phone || (idx === 1 ? reservation?.guestPhone : ""),
          isMinor: Boolean(g?.isMinor || (gAge !== null && gAge < 18)),
          informLater: Boolean(g?.informLater && !g?.name && !g?.cpf && !g?.document && !g?.phone),
        })
      }
    }

    if (Number(selectedGuestIndex) > 1 && !slotsByIdx.has(1) && reservation) {
      const titAge = calcAgeIso(reservation.birthDate)
      slotsByIdx.set(1, {
        flatIndex: 0,
        guestIndex: 1,
        name: reservation.guestName || "",
        document: reservation.guestDocument || "",
        phone: reservation.guestPhone || "",
        isMinor: Boolean(titAge !== null && titAge < 18),
        informLater: Boolean(reservation.guestPending || reservation.informGuestsLater),
      })
    }

    return Array.from(slotsByIdx.values())
  }, [guestList, selectedGuestIndex, reservation])

  const preCheckinDuplicateCheck = useMemo(() => {
    return inspectSlotDuplicates(
      {
        flatIndex: 0,
        guestIndex: Number(selectedGuestIndex) || 1,
        name: fullName,
        document,
        phone,
        isMinor: isMinorGuest,
      },
      preCheckinOtherSlots
    )
  }, [selectedGuestIndex, fullName, document, phone, isMinorGuest, preCheckinOtherSlots])

  const preCheckinDocAiDuplicateSlotIndex = useMemo<number | null>(() => {
    if (!aiDocResult) return null
    if (aiDocResult.belongsToOtherSlotIndex && Number(aiDocResult.belongsToOtherSlotIndex) !== Number(selectedGuestIndex)) {
      return Number(aiDocResult.belongsToOtherSlotIndex)
    }
    const extDoc = normalizeGuestDocumentForDuplicateCheck(aiDocResult.extractedCpf)
    const extName = normalizeGuestFullNameForDuplicateCheck(
      aiDocResult.canonicalGuestName || aiDocResult.extractedName
    )
    if (!extDoc && !extName) return null
    for (const other of preCheckinOtherSlots) {
      if (other.informLater) continue
      const otherDoc = normalizeGuestDocumentForDuplicateCheck(other.document)
      const otherName = normalizeGuestFullNameForDuplicateCheck(other.name)
      if ((extDoc && otherDoc && extDoc === otherDoc) || (extName && otherName && extName === otherName)) {
        return Number(other.guestIndex)
      }
    }
    return null
  }, [aiDocResult, preCheckinOtherSlots, selectedGuestIndex])

  const preCheckinDocAiDuplicateConflict = useMemo<string | null>(() => {
    if (!aiDocResult) return null
    if (aiDocResult.duplicateReservationGuest && aiDocResult.duplicateGuestReason) {
      return aiDocResult.duplicateGuestReason
    }
    const extDoc = normalizeGuestDocumentForDuplicateCheck(aiDocResult.extractedCpf)
    const extName = normalizeGuestFullNameForDuplicateCheck(
      aiDocResult.canonicalGuestName || aiDocResult.extractedName
    )
    if (!extDoc && !extName) return null

    for (const other of preCheckinOtherSlots) {
      if (other.informLater) continue
      const otherDoc = normalizeGuestDocumentForDuplicateCheck(other.document)
      const otherName = normalizeGuestFullNameForDuplicateCheck(other.name)
      const matchedByDoc = Boolean(extDoc && otherDoc && extDoc === otherDoc)
      const matchedByName = Boolean(extName && otherName && extName === otherName)
      if (matchedByDoc || matchedByName) {
        const otherRole =
          other.guestIndex === 1
            ? "Hóspede Principal (Hóspede 1)"
            : `Acompanhante (Hóspede ${other.guestIndex})`
        const whoStr = other.name && !/^h[oó]spede/i.test(other.name) ? `${other.name} (${otherRole})` : otherRole
        return `Este documento pertence a ${whoStr}, que já está informado nesta reserva. Por favor, anexe o documento pessoal deste hóspede.`
      }
    }
    return null
  }, [aiDocResult, preCheckinOtherSlots])

  const handleBirthDateInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/\D/g, "").slice(0, 8)
    let masked = raw
    if (raw.length > 2 && raw.length <= 4) {
      masked = `${raw.slice(0, 2)}/${raw.slice(2)}`
    } else if (raw.length > 4) {
      masked = `${raw.slice(0, 2)}/${raw.slice(2, 4)}/${raw.slice(4, 8)}`
    }
    setBirthDateInput(masked)

    if (raw.length === 8) {
      const day = parseInt(raw.slice(0, 2), 10)
      const month = parseInt(raw.slice(2, 4), 10)
      const year = parseInt(raw.slice(4, 8), 10)
      if (isValidBirthDate(day, month, year)) {
        const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        setBirthDate(iso)
      } else {
        setBirthDate("")
      }
    } else {
      setBirthDate("")
    }
  }

  const handleNativeDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const iso = e.target.value
    setBirthDate(iso)
    if (iso) {
      setBirthDateInput(toDisplayDate(iso))
    } else {
      setBirthDateInput("")
    }
  }

  const handleSendOtp = async (channel: "whatsapp" | "email" = "whatsapp", forceNew = false) => {
    setOtpLoading(true)
    setOtpError(null)
    setOtpSuccessMessage(null)
    try {
      const isTitular = selectedGuestIndex === 1
      const targetPhone = phone || (isTitular ? reservation?.guestPhone : "") || ""
      const targetEmail = email || (isTitular ? reservation?.guestEmail : "") || ""

      if (channel === "whatsapp" && !targetPhone) {
        setOtpError(
          isTitular 
            ? "Telefone não informado para envio via WhatsApp."
            : "Telefone do acompanhante não informado. Por favor, volte ao Passo 1 e preencha seu celular com DDD."
        )
        setOtpLoading(false)
        return
      }
      if (channel === "email" && !targetEmail) {
        setOtpError("E-mail não informado para envio.")
        setOtpLoading(false)
        return
      }

      const resCode = code || reservation?.code
      const res = await fetch(`/api/pms/pre-checkin/${resCode}/whatsapp-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestIndex: selectedGuestIndex,
          phone: targetPhone,
          email: targetEmail,
          fullName,
          channel,
          forceNew
        })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        setOtpSent(true)
        setOtpVerified(false)
        setOtpChannel(channel)
        startOtpCooldown(data.cooldownSeconds || 60)
        if (data.maskedPhone) setOtpMaskedPhone(data.maskedPhone)
        if (data.maskedEmail) setOtpMaskedEmail(data.maskedEmail)
        setOtpSuccessMessage(data.message || (channel === "whatsapp" ? "Código enviado no WhatsApp!" : "Código enviado por e-mail!"))
      } else {
        if (data.cooldownRemaining) {
          startOtpCooldown(data.cooldownRemaining)
        }
        setOtpError(data.error || "Não foi possível enviar o código agora.")
      }
    } catch (err: any) {
      setOtpError("Erro de conexão ao solicitar código de confirmação.")
    } finally {
      setOtpLoading(false)
    }
  }

  const handleResendWhatsappOtp = useStableCallback(() => {
    handleSendOtp("whatsapp", otpSent)
  })

  // Opção A: Polling em tempo real para detectar confirmação 1-toque ou resposta direto no WhatsApp
  useEffect(() => {
    if (step !== 3 || !otpSent || otpVerified || isCompleted || isGovTriagemMode || isReadOnlyDocument) return
    const resCode = code || reservation?.code
    if (!resCode) return

    const pollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/pms/pre-checkin/${encodeURIComponent(resCode)}/otp-status?guestIndex=${selectedGuestIndex}`)
        if (!res.ok) return
        const data = await res.json()
        if (data.verified && data.otpCode) {
          setWhatsappOtpInput(String(data.otpCode))
          setOtpVerified(true)
          setOtpError(null)
          setOtpSuccessMessage("✓ Código preenchido e autenticado automaticamente via WhatsApp!")
        }
      } catch {}
    }, 2500)

    return () => clearInterval(pollTimer)
  }, [step, otpSent, otpVerified, isCompleted, isGovTriagemMode, isReadOnlyDocument, code, reservation?.code, selectedGuestIndex])

  // Opção B: Auto-colar código ao voltar do WhatsApp para a aba do navegador (visibilitychange / focus)
  useEffect(() => {
    if (step !== 3 || otpVerified || isCompleted || isGovTriagemMode || isReadOnlyDocument) return
    if (typeof window === "undefined" || !window.document) return
    const domDoc = window.document

    const tryAutoReadClipboard = async () => {
      if (domDoc.visibilityState && domDoc.visibilityState !== "visible") return
      if (whatsappOtpInput.length === 6) return
      try {
        if (!navigator.clipboard?.readText) return
        const text = await navigator.clipboard.readText()
        const clean = String(text || "").trim()
        if (/^\d{6}$/.test(clean)) {
          setWhatsappOtpInput(clean)
          setOtpError(null)
        }
      } catch {
        // Silencioso caso o navegador exija gesto explícito para área de transferência
      }
    }

    const handleVisibility = () => {
      if (domDoc.visibilityState === "visible") {
        tryAutoReadClipboard()
      }
    }

    window.addEventListener("focus", tryAutoReadClipboard)
    domDoc.addEventListener("visibilitychange", handleVisibility)
    return () => {
      window.removeEventListener("focus", tryAutoReadClipboard)
      domDoc.removeEventListener("visibilitychange", handleVisibility)
    }
  }, [step, otpVerified, isCompleted, isGovTriagemMode, isReadOnlyDocument, whatsappOtpInput.length])

  // Opção C: Validação instantânea no servidor assim que o 6º dígito for preenchido
  useEffect(() => {
    if (step !== 3 || isCompleted || isGovTriagemMode || isReadOnlyDocument) return
    if (whatsappOtpInput.length !== 6 || otpVerified) return
    const resCode = code || reservation?.code
    if (!resCode) return

    let cancelled = false
    fetch(`/api/pms/pre-checkin/${encodeURIComponent(resCode)}/verify-whatsapp-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestIndex: selectedGuestIndex,
        otp: whatsappOtpInput
      })
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (res.ok && data.verified) {
          setOtpVerified(true)
          setOtpError(null)
          setOtpSuccessMessage("✓ Código de 6 dígitos autenticado com sucesso!")
        } else if (!res.ok && data.error) {
          setOtpVerified(false)
          setOtpError(data.error)
          setOtpSuccessMessage(null)
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [whatsappOtpInput, otpVerified, step, isCompleted, isGovTriagemMode, isReadOnlyDocument, code, reservation?.code, selectedGuestIndex])

  // Canvas for signature

  useEffect(() => {
    if (typeof window !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGeolocationData({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            status: "granted"
          })
        },
        (err) => {
          setGeolocationData({
            status: err.code === 1 ? "denied" : "unavailable"
          })
        },
        { timeout: 8000, maximumAge: 60000 }
      )
    }
  }, [])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [isDrawing, setIsDrawing] = useState(false)

  const syncAddress = (st: string, num: string, comp: string, neigh: string) => {
    const parts: string[] = []
    const cleanSt = st.trim()
    const cleanNum = num.trim()
    const cleanComp = comp.trim()
    const cleanNeigh = neigh.trim()

    let line1 = cleanSt
    if (cleanNum) {
      line1 = line1 ? `${line1}, ${cleanNum}` : cleanNum
    }
    if (cleanComp) {
      line1 = line1 ? `${line1} - ${cleanComp}` : cleanComp
    }
    if (line1) parts.push(line1)
    if (cleanNeigh) parts.push(cleanNeigh)

    const finalAddr = parts.join(" - ")
    setAddress(finalAddr)
    return finalAddr
  }

  const formatCep = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 8)
    if (digits.length > 5) {
      return `${digits.slice(0, 5)}-${digits.slice(5)}`
    }
    return digits
  }

  const handleLookupPreCheckinCep = async (val: string) => {
    const clean = val.replace(/\D/g, "")
    if (clean.length === 8) {
      setLoadingCep(true)
      try {
        const res = await fetch(`/api/lookup-cep/${clean}`)
        if (res.ok) {
          const data = await res.json()
          const logradouro = data.logradouro || ""
          const bairro = data.bairro || ""
          const cidade = data.cidade || ""
          const uf = data.uf || ""

          if (logradouro) setStreet(logradouro)
          if (bairro) setNeighborhood(bairro)
          if (cidade && uf) {
            setCity(`${cidade} / ${uf}`)
            setState(uf)
          }
          syncAddress(logradouro, streetNumber, complement, bairro)
          setTimeout(() => {
            numberInputRef.current?.focus()
          }, 150)
        }
      } catch {}
      finally {
        setLoadingCep(false)
      }
    }
  }

  // URL query param ?guest=1,2,3
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    const gParam = urlParams.get("guest")
    if (gParam) {
      setSelectedGuestIndex(Number(gParam) || 1)
    }
  }, [])

  const navigateToPortal = () => {
    const targetCode = reservation?.code || code
    if (!targetCode) {
      setLocation("/minha-reserva")
      return
    }
    const gParam = selectedGuestIndex > 1 ? `?guest=${selectedGuestIndex}` : ""
    try {
      sessionStorage.setItem(`cf_active_guest_${targetCode}`, String(selectedGuestIndex))
      localStorage.setItem(`cf_active_guest_${targetCode}`, String(selectedGuestIndex))
      if (fullName) localStorage.setItem("corpflats_guest_name", fullName)
    } catch {}
    setLocation(`/minha-reserva/${targetCode}${gParam}`)
  }

  const getTitularData = () => {
    const titularGuest = (guestList || []).find((g: any) => Number(g.index) === 1)
    const res = reservation || {}
    const guestObj = (res as any)?.guest || {}
    return {
      cep: titularGuest?.cep || res.guestCep || guestObj.cep || "",
      street: titularGuest?.street || res.guestStreet || res.guestAddress || guestObj.street || guestObj.address || "",
      streetNumber: titularGuest?.streetNumber || res.guestStreetNumber || titularGuest?.number || guestObj.streetNumber || "",
      complement: titularGuest?.complement || res.guestComplement || guestObj.complement || "",
      neighborhood: titularGuest?.neighborhood || res.guestNeighborhood || titularGuest?.bairro || guestObj.neighborhood || "",
      city: titularGuest?.city || res.guestCity || guestObj.city || "",
      state: titularGuest?.state || res.guestState || guestObj.state || "RJ",
      address: titularGuest?.address || res.guestAddress || guestObj.address || "",
      vehicle: titularGuest?.vehicle || res.vehicle || guestObj.vehicle || (guestObj.vehiclePlate ? {
        plate: guestObj.vehiclePlate,
        brand: guestObj.vehicleBrand || "",
        model: guestObj.vehicleModel || "",
        color: guestObj.vehicleColor || ""
      } : null),
      transportMethod: titularGuest?.transportMethod || res.transportMethod || guestObj.transportMethod || "Carro próprio",
      travelReason: titularGuest?.travelReason || res.travelReason || guestObj.travelReason || "Lazer / Férias",
      originCity: titularGuest?.originCity || res.originCity || guestObj.originCity || "",
      originState: titularGuest?.originState || res.originState || guestObj.originState || "RJ",
      destinationCity: titularGuest?.destinationCity || res.destinationCity || guestObj.destinationCity || "Campos dos Goytacazes",
      destinationState: titularGuest?.destinationState || res.destinationState || guestObj.destinationState || "RJ"
    }
  }

  const handleCopyTitularAddress = () => {
    const tit = getTitularData()
    if (tit.cep) setCep(tit.cep)
    if (tit.street) setStreet(tit.street)
    if (tit.streetNumber) setStreetNumber(tit.streetNumber)
    if (tit.complement) setComplement(tit.complement)
    if (tit.neighborhood) setNeighborhood(tit.neighborhood)
    if (tit.city) setCity(tit.city)
    if (tit.state) setState(tit.state)
    if (tit.address) {
      setAddress(tit.address)
    } else if (tit.street) {
      syncAddress(tit.street, tit.streetNumber, tit.complement, tit.neighborhood)
    }
  }

  const handleCopyTitularVehicle = () => {
    const tit = getTitularData()
    if (tit.transportMethod) setTransportMethod(tit.transportMethod)
    if (tit.vehicle) {
      setVehiclePlate(tit.vehicle.plate || "")
      setVehicleModel(tit.vehicle.model || "")
      setVehicleBrand(tit.vehicle.brand || "")
      setVehicleColor(tit.vehicle.color || "")
    }
    if (tit.originCity) setOriginCity(tit.originCity)
    if (tit.originState) setOriginState(tit.originState)
    if (tit.destinationCity) setDestinationCity(tit.destinationCity)
    if (tit.destinationState) setDestinationState(tit.destinationState)
    if (tit.travelReason) setTravelReason(tit.travelReason)
  }

  const buildCurrentDraftPayload = useStableCallback((overrideStep?: number) => ({
    step: overrideStep ?? step,
    fullName,
    phone,
    email,
    docType,
    nationality: country,
    country,
    document,
    birthDate,
    birthDateInput,
    gender,
    cep,
    street,
    streetNumber,
    complement,
    neighborhood,
    city,
    state,
    address,
    travelReason,
    transportMethod,
    estimatedArrivalTime,
    originCity,
    originState,
    originCountry,
    destinationCity,
    destinationState,
    destinationCountry,
    vehiclePlate,
    vehicleModel,
    vehicleBrand,
    vehicleColor,
    minorKinship,
    optInMarketing,
    acceptedHouseRules,
    acceptedContract,
    legalDeclarationAccepted,
    ...(aiDocResult ? { aiDocResult } : {})
  }))

  const handleSwitchGuest = useStableCallback((targetIdx: number) => {
    flushPendingTextDraft()
    setSelectedGuestIndex(targetIdx)
    setStep(1)
  })

  const loadGuestData = (resData: any, gIdx: number) => {
    flushPendingTextDraft()
    isHydratingRef.current = true
    hydratedKeyRef.current = null
    docUploadGenRef.current += 1
    minorAuthUploadGenRef.current += 1
    lastInspectedDocGenRef.current = -1

    const rawGList = Array.isArray(resData.guests) ? resData.guests : []
    const gList = rawGList.map((g: any, idx: number) => ({
      ...g,
      index: Number(g?.index || g?.order || idx + 1)
    }))
    setGuestList(gList)
    const currentG = gList.find((g: any) => Number(g.index) === Number(gIdx)) || (Number(gIdx) === 1 ? gList[0] : null)
    const res = resData.reservation || {}
    const guest = resData.guest || {}

    setGeneratedPdfInfo(null)

    // Isolamento estrito de 2FA / OTP entre titular e acompanhantes (preserva status de OTP ativo se gerado nos últimos 10 min)
    const activeOtp = currentG?.activeOtpStatus || (gIdx === 1 ? resData.activeOtpStatus : null) || null
    const urlOtp = typeof window !== "undefined"
      ? (new URLSearchParams(window.location.search).get("otp") || "").replace(/\D/g, "").slice(0, 6)
      : ""
    const initialOtp = urlOtp.length === 6 ? urlOtp : (activeOtp?.verifiedOtpCode || "")
    const isInitialOtpVerified = Boolean(activeOtp?.verified && initialOtp.length === 6)
    setWhatsappOtpInput(initialOtp)
    setOtpSent(Boolean(activeOtp?.hasActiveOtp || initialOtp))
    setOtpLoading(false)
    startOtpCooldown(activeOtp?.cooldownRemaining || 0)
    setOtpMaskedPhone(activeOtp?.maskedPhone || "")
    setOtpMaskedEmail(activeOtp?.maskedEmail || "")
    setOtpChannel(activeOtp?.channel === "email" ? "email" : "whatsapp")
    setOtpVerified(isInitialOtpVerified)
    setOtpError(null)
    setOtpSuccessMessage(isInitialOtpVerified ? "✓ Código confirmado e preenchido automaticamente via WhatsApp!" : null)

    const isTitular = gIdx === 1
    const gCode = currentG?.guestCode || (isTitular ? (res.guestCode || guest.guestCode || "") : "")
    setGuestCode(gCode)

    const gName = currentG?.name && !currentG.name.startsWith("Hóspede")
      ? currentG.name
      : (isTitular ? (res.guestName || guest.fullName || guest.name || "") : "")

    const gPhone = currentG?.phone
      ? currentG.phone
      : (isTitular ? (res.guestPhone || guest.phone || "") : "")

    const gEmail = currentG?.email
      ? currentG.email
      : (isTitular ? (res.guestEmail || guest.email || "") : "")

    const gDoc = currentG?.cpf || currentG?.document
      ? (currentG.cpf || currentG.document)
      : (isTitular ? (res.guestDocument || res.document || guest.document || guest.documentNumber || "") : "")

    try {
      const activeCode = res.code || code
      if (activeCode && gIdx) {
        sessionStorage.setItem(`cf_active_guest_${activeCode}`, String(gIdx))
        localStorage.setItem(`cf_active_guest_${activeCode}`, String(gIdx))
        if (gName) localStorage.setItem("corpflats_guest_name", gName)
      }
    } catch {}

    const cleanGDoc = String(gDoc || "").replace(/\D/g, "")
    const normGName = String(gName || "").toLowerCase()
    const isMillerSlot = cleanGDoc === "12585736792" || (normGName.includes("miller") && normGName.includes("pessanha"))
    const isAndreSlot = cleanGDoc === "00269599762" || (normGName.includes("andre") && (normGName.includes("goncalves") || normGName.includes("senra")))
    const isForeignContaminatedDocUrl = (url: string | null | undefined) => {
      if (!url || typeof url !== "string") return false
      if (url.includes("doc_g262_") && !isAndreSlot) return true
      if (url.includes("doc_g33_") && !isMillerSlot) return true
      if (isMillerSlot && /\bdoc_g(?!33_)\d+_/i.test(url)) return true
      return false
    }

    // Avaliação estritamente individual da necessidade de re-assinatura
    const stLowerPre = String(res.status || "").toLowerCase()
    const isStayClosedPre = Boolean(res.checkoutDone || res.earlyCheckout || ["completed", "checked_out", "checkout", "cancelada", "cancelled"].includes(stLowerPre))
    const effectiveGuests = gList.length > 0 ? gList : (Array.isArray(res.guests) ? res.guests : [])
    const isBareB2bCredPre = Boolean(
      (res.b2bCredentialCompletedAt || res.credentialStatus === "completed") &&
      !res.previousCheckinSignedAt &&
      !res.fnrhSignedAt &&
      !res.checkedInAt &&
      !res.fnrhDocumentUuid &&
      !res.fnrhPdfUrl &&
      !effectiveGuests.some((g: any) => g?.previousCheckinSignedAt || g?.fnrhSignedAt || (g?.checkinCompletedAt && g?.signatureUrl) || g?.fnrhDocumentUuid)
    )
    const hasPerGuestReSigInfoPre = Array.isArray(effectiveGuests) && effectiveGuests.some((g: any) => g && typeof g.needsReSignature === "boolean")
    const isGuestPendingReSign = !isStayClosedPre && !isBareB2bCredPre && (
      currentG?.needsReSignature !== undefined
        ? Boolean(currentG.needsReSignature)
        : (!hasPerGuestReSigInfoPre && Number(gIdx) === 1 && Boolean(res.needsReSignature) && !currentG?.hasCompletedCheckin)
    )

    const isReSignatureNeeded = isGuestPendingReSign
    const sig = isReSignatureNeeded ? null : (currentG?.signatureUrl || (isTitular ? res.signatureUrl : null))

    let rawBirth = currentG?.birthDate || (isTitular ? (guest.birthDate || res.birthDate || "") : "")
    if (isMillerSlot && (!rawBirth || rawBirth === "1970-01-19" || rawBirth === "19/01/1970")) {
      rawBirth = "1990-10-09"
    }

    const rawSavedDocType = String(
      currentG?.docType || (isTitular ? (res.guestDocType || guest.docType || "") : "")
    ).trim()
    const rawSavedCountry = String(
      currentG?.country || currentG?.nationality || (isTitular ? (res.guestCountry || res.guestNationality || guest.country || guest.nationality || "") : "")
    ).trim()
    const cleanGPhoneDigits = String(gPhone || "").replace(/\D/g, "")
    const isForeignPhoneHint = Boolean(
      String(gPhone || "").trim().startsWith("+") && !cleanGPhoneDigits.startsWith("55")
    )
    const rawGDocTrim = String(gDoc || "").trim()
    const rawGDocDigits = rawGDocTrim.replace(/\D/g, "")
    const detectedPassportFromServer = Boolean(
      rawSavedDocType.toLowerCase() === "passaporte" ||
      rawSavedDocType.toLowerCase() === "passport" ||
      (rawSavedCountry && !["brasil", "brazil", "br"].includes(rawSavedCountry.toLowerCase())) ||
      /[A-Za-z]/.test(rawGDocTrim) ||
      (rawGDocDigits.length >= 6 && rawGDocDigits.length <= 10 && !/^(\d)\1+$/.test(rawGDocDigits)) ||
      (!rawGDocTrim && isForeignPhoneHint)
    )

    let nextDocType: "CPF" | "Passaporte" = detectedPassportFromServer ? "Passaporte" : "CPF"
    let nextCountry = rawSavedCountry || (detectedPassportFromServer ? "" : "Brasil")
    let nextFullName = gName
    let nextPhone = formatSmartPhone(gPhone)
    let nextEmail = gEmail
    let nextDocument = detectedPassportFromServer ? formatPassport(gDoc) : formatCpfOrPassport(gDoc)
    let nextBirthDate = toIsoDate(rawBirth)
    let nextBirthDateInput = toDisplayDate(rawBirth)
    let nextGender = currentG?.gender || (isTitular ? (guest.gender || res.gender || "masculino") : "masculino")
    let nextAddress = currentG?.address || (isTitular ? (guest.address || res.guestAddress || "") : "")
    let nextStreet = currentG?.street || (isTitular ? (guest.street || res.guestStreet || "") : "") || nextAddress || ""
    let nextStreetNumber = currentG?.streetNumber || (isTitular ? (guest.streetNumber || res.guestStreetNumber || "") : "") || currentG?.number || ""
    let nextComplement = currentG?.complement || (isTitular ? (guest.complement || res.guestComplement || "") : "") || ""
    let nextNeighborhood = currentG?.neighborhood || (isTitular ? (guest.neighborhood || res.guestNeighborhood || "") : "") || currentG?.bairro || ""
    let nextCity = currentG?.city || (isTitular ? (guest.city || res.guestCity || "") : "")
    let nextState = currentG?.state ?? (isTitular ? (guest.state ?? res.guestState ?? (detectedPassportFromServer ? "" : "RJ")) : (detectedPassportFromServer ? "" : "RJ"))
    let nextCep = currentG?.cep || (isTitular ? (guest.cep || res.guestCep || "") : "")

    // Dados da Viagem MTur (isolamento estrito: acompanhante não herda dados de estadia do titular automaticamente)
    let nextTravelReason = currentG?.travelReason || (isTitular ? (guest.travelReason || res.travelReason || "") : "") || ""
    let nextTransportMethod = currentG?.transportMethod || (isTitular ? (guest.transportMethod || res.transportMethod || "") : "") || ""
    let nextEstimatedArrivalTime = currentG?.estimatedArrivalTime || (isTitular ? (res.estimatedArrivalTime || "") : "") || ""
    let nextOriginCity = currentG?.originCity || (isTitular ? (guest.originCity || res.originCity || "") : "") || ""
    let nextOriginState = currentG?.originState ?? (isTitular ? (guest.originState ?? res.originState ?? (detectedPassportFromServer ? "" : "RJ")) : (detectedPassportFromServer ? "" : "RJ"))
    let nextOriginCountry = currentG?.originCountry || (isTitular ? (guest.originCountry || res.originCountry || (detectedPassportFromServer ? nextCountry : "Brasil")) : (detectedPassportFromServer ? nextCountry : "Brasil"))
    let nextDestinationCity = currentG?.destinationCity || (isTitular ? (guest.destinationCity || res.destinationCity || "") : "") || ""
    let nextDestinationState = currentG?.destinationState ?? (isTitular ? (guest.destinationState ?? res.destinationState ?? (detectedPassportFromServer ? "" : "RJ")) : (detectedPassportFromServer ? "" : "RJ"))
    let nextDestinationCountry = currentG?.destinationCountry || (isTitular ? (guest.destinationCountry || res.destinationCountry || "Brasil") : "Brasil")

    let nextMinorKinship = currentG?.minorKinship || "filho"
    let nextMinorAuthDocPhoto: string | null = currentG?.minorAuthDocUrl || null
    let nextOptInMarketing = Boolean(currentG?.optInMarketing ?? (isTitular ? guest.optInMarketing : false))
    let nextAcceptedHouseRules = false
    let nextAcceptedContract = false
    let nextLegalDeclarationAccepted = false

    // Isolamento estrito de veículo: titular lê da reserva; acompanhante lê SOMENTE de currentG.vehicle
    const v = isTitular
      ? (res.vehicle || guest.vehicle || (guest.vehiclePlate ? {
          plate: guest.vehiclePlate,
          brand: guest.vehicleBrand || "",
          model: guest.vehicleModel || "",
          color: guest.vehicleColor || ""
        } : null))
      : (currentG?.vehicle || null)

    let nextVehiclePlate = ""
    let nextVehicleModel = ""
    let nextVehicleBrand = ""
    let nextVehicleColor = ""
    if (v && (v.plate || v.model || v.brand || v.color)) {
      nextVehiclePlate = v.plate || ""
      nextVehicleModel = v.model || ""
      nextVehicleBrand = v.brand || ""
      nextVehicleColor = v.color || ""
      if (!nextTransportMethod && v.plate) {
        nextTransportMethod = "Carro próprio"
      }
    }

    // Isolamento estrito de fotos e biometria:
    let nextSelfie: string | null = currentG?.selfieUrl || (isTitular ? (res.selfieUrl || guest.photoUrl || null) : null)
    const rawCandidateDocs = isTitular
      ? [currentG?.docPhotoUrl, res.docPhotoUrl, res.documentPhotoUrl, guest.docPhotoUrl, guest.documentPhotoUrl]
      : [currentG?.docPhotoUrl]
    let nextDoc: string | null = rawCandidateDocs.find((u) => u && !isForeignContaminatedDocUrl(u)) || null
    let nextAiDocResult: any = currentG?.aiDocInspection || (isTitular ? (res.aiDocInspection || guest.aiDocInspection || null) : null)
    let nextSigData: string | null = sig || null

    if (!nextDoc && isTitular && typeof window !== "undefined") {
      try {
        const rawProf = localStorage.getItem("corpflats_guest_profile")
        if (rawProf) {
          const prof = JSON.parse(rawProf)
          const profCpf = String(prof?.document || "").replace(/\D/g, "")
          const resCpf = String(gDoc || "").replace(/\D/g, "")
          const profEmail = String(prof?.email || "").trim().toLowerCase()
          const resEmail = String(gEmail || "").trim().toLowerCase()
          const profPhone = String(prof?.phone || "").replace(/\D/g, "")
          const resPhone = String(gPhone || "").replace(/\D/g, "")
          const profName = String(prof?.name || prof?.fullName || "").trim().toLowerCase()
          const resName = String(gName || "").trim().toLowerCase()
          const namesClearlyCompatible =
            !profName ||
            !resName ||
            /^h[oó]spede\s*\d*$/i.test(resName) ||
            profName === resName ||
            resName.split(/[\s/|&+;]+/).some((tok) => tok.length >= 3 && profName.includes(tok)) ||
            profName.split(/[\s/|&+;]+/).some((tok) => tok.length >= 3 && resName.includes(tok))
          const isSamePersonCache = Boolean(
            namesClearlyCompatible && (
              (profCpf.length >= 8 && resCpf.length >= 8 && profCpf === resCpf) ||
              (profEmail.includes("@") && resEmail.includes("@") && profEmail === resEmail) ||
              (profPhone.length >= 8 && resPhone.length >= 8 && profPhone === resPhone) ||
              (profName.length >= 5 && resName.length >= 5 && profName === resName)
            )
          )
          if (isSamePersonCache && prof?.docPhotoUrl && !isForeignContaminatedDocUrl(prof.docPhotoUrl)) {
            nextDoc = prof.docPhotoUrl
          } else if (prof?.docPhotoUrl && isForeignContaminatedDocUrl(prof.docPhotoUrl)) {
            delete prof.docPhotoUrl
            localStorage.setItem("corpflats_guest_profile", JSON.stringify(prof))
          }
          if (isSamePersonCache && !nextSelfie && prof?.photoUrl) {
            nextSelfie = prof.photoUrl
          }
        }
      } catch {}
    }

    // O Hóspede só é considerado concluído se ELE MESMO (currentG) tiver check-in feito nesta reserva e não precisar re-assinar!
    const fnhrDone = Boolean(
      !isReSignatureNeeded && (
        currentG?.hasCompletedCheckin ||
        currentG?.status === "CHECKED_IN" ||
        Boolean(currentG?.fnrhSignedAt) ||
        Boolean(currentG?.fnrhDocumentUuid) ||
        (isTitular && (res.fnhrCompleted || res.preCheckinCompleted) && (sig || res.signatureUrl || res.fnrhDocumentUuid) && nextSelfie)
      )
    )

    const hasDraftKey = (obj: any, k: string) => Boolean(obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined)
    const serverDraft = (!fnhrDone && !isReadOnlyDocument && currentG?.preCheckinDraft && typeof currentG.preCheckinDraft === "object")
      ? currentG.preCheckinDraft
      : null
    const serverDraftMs = Number(
      serverDraft?.updatedAtMs || (serverDraft?.updatedAt ? new Date(serverDraft.updatedAt).getTime() : 0)
    ) || 0

    let restoredDraftStep: number | null = null
    let docCameFromCurrentDraft = false
    let hasNewerLocalEdits = false

    // 1. Reconciliação Server-First: aplica campos do rascunho persistido no servidor (cross-device / pós-reload)
    if (serverDraft) {
      if (hasDraftKey(serverDraft, "docType")) {
        nextDocType = String(serverDraft.docType).toLowerCase() === "passaporte" ? "Passaporte" : "CPF"
      }
      if (hasDraftKey(serverDraft, "country")) nextCountry = String(serverDraft.country ?? "")
      else if (hasDraftKey(serverDraft, "nationality")) nextCountry = String(serverDraft.nationality ?? "")
      if (hasDraftKey(serverDraft, "fullName")) nextFullName = String(serverDraft.fullName ?? "")
      if (hasDraftKey(serverDraft, "phone")) nextPhone = String(serverDraft.phone ?? "")
      if (hasDraftKey(serverDraft, "email")) nextEmail = String(serverDraft.email ?? "")
      if (hasDraftKey(serverDraft, "document")) nextDocument = String(serverDraft.document ?? "")
      if (hasDraftKey(serverDraft, "birthDate")) nextBirthDate = String(serverDraft.birthDate ?? "")
      if (hasDraftKey(serverDraft, "birthDateInput")) {
        nextBirthDateInput = String(serverDraft.birthDateInput ?? "")
      } else if (nextBirthDate) {
        nextBirthDateInput = toDisplayDate(nextBirthDate)
      }
      if (hasDraftKey(serverDraft, "gender") && serverDraft.gender) nextGender = String(serverDraft.gender)
      if (hasDraftKey(serverDraft, "cep")) nextCep = String(serverDraft.cep ?? "")
      if (hasDraftKey(serverDraft, "street")) nextStreet = String(serverDraft.street ?? "")
      if (hasDraftKey(serverDraft, "streetNumber")) nextStreetNumber = String(serverDraft.streetNumber ?? "")
      if (hasDraftKey(serverDraft, "complement")) nextComplement = String(serverDraft.complement ?? "")
      if (hasDraftKey(serverDraft, "neighborhood")) nextNeighborhood = String(serverDraft.neighborhood ?? "")
      if (hasDraftKey(serverDraft, "city")) nextCity = String(serverDraft.city ?? "")
      if (hasDraftKey(serverDraft, "state")) nextState = String(serverDraft.state ?? "")
      if (hasDraftKey(serverDraft, "address")) nextAddress = String(serverDraft.address ?? "")
      if (hasDraftKey(serverDraft, "travelReason")) nextTravelReason = String(serverDraft.travelReason ?? "")
      if (hasDraftKey(serverDraft, "transportMethod")) nextTransportMethod = String(serverDraft.transportMethod ?? "")
      if (hasDraftKey(serverDraft, "estimatedArrivalTime")) nextEstimatedArrivalTime = String(serverDraft.estimatedArrivalTime ?? "")
      if (hasDraftKey(serverDraft, "originCity")) nextOriginCity = String(serverDraft.originCity ?? "")
      if (hasDraftKey(serverDraft, "originState")) nextOriginState = String(serverDraft.originState ?? "")
      if (hasDraftKey(serverDraft, "originCountry")) nextOriginCountry = String(serverDraft.originCountry ?? "")
      if (hasDraftKey(serverDraft, "destinationCity")) nextDestinationCity = String(serverDraft.destinationCity ?? "")
      if (hasDraftKey(serverDraft, "destinationState")) nextDestinationState = String(serverDraft.destinationState ?? "")
      if (hasDraftKey(serverDraft, "destinationCountry")) nextDestinationCountry = String(serverDraft.destinationCountry ?? "")
      if (hasDraftKey(serverDraft, "vehiclePlate")) nextVehiclePlate = String(serverDraft.vehiclePlate ?? "")
      if (hasDraftKey(serverDraft, "vehicleModel")) nextVehicleModel = String(serverDraft.vehicleModel ?? "")
      if (hasDraftKey(serverDraft, "vehicleBrand")) nextVehicleBrand = String(serverDraft.vehicleBrand ?? "")
      if (hasDraftKey(serverDraft, "vehicleColor")) nextVehicleColor = String(serverDraft.vehicleColor ?? "")
      if (hasDraftKey(serverDraft, "minorKinship") && serverDraft.minorKinship) nextMinorKinship = String(serverDraft.minorKinship)
      if (hasDraftKey(serverDraft, "optInMarketing")) nextOptInMarketing = Boolean(serverDraft.optInMarketing)
      if (hasDraftKey(serverDraft, "acceptedHouseRules")) nextAcceptedHouseRules = Boolean(serverDraft.acceptedHouseRules)
      if (hasDraftKey(serverDraft, "acceptedContract")) nextAcceptedContract = Boolean(serverDraft.acceptedContract)
      if (hasDraftKey(serverDraft, "legalDeclarationAccepted")) nextLegalDeclarationAccepted = Boolean(serverDraft.legalDeclarationAccepted)
      if (typeof serverDraft.step === "number" && serverDraft.step >= 1 && serverDraft.step <= 3) {
        restoredDraftStep = serverDraft.step
      }

      if (serverDraft.docPhotoCleared) {
        nextDoc = null
        nextAiDocResult = null
      } else if (serverDraft.docPhotoUrl && !isForeignContaminatedDocUrl(serverDraft.docPhotoUrl)) {
        nextDoc = serverDraft.docPhotoUrl
        docCameFromCurrentDraft = true
      }

      if (serverDraft.minorAuthDocCleared) {
        nextMinorAuthDocPhoto = null
      } else if (serverDraft.minorAuthDocUrl) {
        nextMinorAuthDocPhoto = serverDraft.minorAuthDocUrl
      }

      if (serverDraft.aiDocResult && !serverDraft.docPhotoCleared) {
        nextAiDocResult = serverDraft.aiDocResult
      }
      if (!isReSignatureNeeded && !sig && serverDraft.signatureBase64) {
        nextSigData = serverDraft.signatureBase64
      }
    }

    // 2. Fallback / Anti-race com rascunho local (somente se for estritamente mais recente que o servidor)
    if (!fnhrDone && !isReadOnlyDocument && typeof window !== "undefined") {
      try {
        const activeCode = String(res.code || code || "").trim().toUpperCase()
        if (activeCode) {
          const rawDraft = localStorage.getItem(`cf_precheckin_draft_${activeCode}_g${gIdx}`)
          const rawMediaDraft = localStorage.getItem(`cf_precheckin_draft_media_${activeCode}_g${gIdx}`)
          let validTextDraft: any = null
          if (rawDraft) {
            try {
              const draft = JSON.parse(rawDraft)
              const draftAgeMs = draft?.updatedAt ? (Date.now() - Number(draft.updatedAt)) : 0
              if (draft && draftAgeMs < 24 * 3600 * 1000) {
                validTextDraft = draft
              }
            } catch {}
          }
          let validMediaDraft: any = null
          if (rawMediaDraft) {
            try {
              const mediaDraft = JSON.parse(rawMediaDraft)
              const mediaAgeMs = mediaDraft?.updatedAt ? (Date.now() - Number(mediaDraft.updatedAt)) : 0
              if (mediaDraft && mediaAgeMs < 24 * 3600 * 1000) {
                validMediaDraft = mediaDraft
              }
            } catch {}
          }

          // Migra mídia inline legada (se presente no rascunho de texto) para a chave dedicada
          const hasLegacyInlineMedia = Boolean(
            validTextDraft &&
              ("docPhoto" in validTextDraft ||
                "aiDocResult" in validTextDraft ||
                "signatureData" in validTextDraft)
          )
          if (hasLegacyInlineMedia && validTextDraft) {
            const legacyDoc =
              validTextDraft.docPhoto && String(validTextDraft.docPhoto).length < 2_500_000
                ? validTextDraft.docPhoto
                : null
            const legacySig =
              validTextDraft.signatureData && String(validTextDraft.signatureData).length < 500_000
                ? validTextDraft.signatureData
                : null
            const legacyAi = validTextDraft.aiDocResult ?? null
            if (!validMediaDraft && (legacyDoc || legacyAi || legacySig)) {
              validMediaDraft = {
                updatedAt: validTextDraft.updatedAt || Date.now(),
                docPhoto: legacyDoc,
                aiDocResult: legacyAi,
                signatureData: legacySig
              }
              try {
                localStorage.setItem(
                  `cf_precheckin_draft_media_${activeCode}_g${gIdx}`,
                  JSON.stringify(validMediaDraft)
                )
              } catch {}
            }
            const { docPhoto: _dp, aiDocResult: _ai, signatureData: _sg, ...cleanTextDraft } = validTextDraft
            validTextDraft = cleanTextDraft
            try {
              localStorage.setItem(
                `cf_precheckin_draft_${activeCode}_g${gIdx}`,
                JSON.stringify(cleanTextDraft)
              )
            } catch {}
          }

          const localTextMs = Number(validTextDraft?.updatedAt || 0)
          const localMediaMs = Number(validMediaDraft?.updatedAt || 0)
          const shouldApplyLocalText = Boolean(validTextDraft && (!serverDraft || localTextMs > serverDraftMs))
          const shouldApplyLocalMedia = Boolean(validMediaDraft && (!serverDraft || localMediaMs > serverDraftMs))

          if (shouldApplyLocalText && validTextDraft) {
            hasNewerLocalEdits = true
            const draft = validTextDraft
            if (hasDraftKey(draft, "docType")) {
              nextDocType = String(draft.docType).toLowerCase() === "passaporte" ? "Passaporte" : "CPF"
            }
            if (hasDraftKey(draft, "country")) nextCountry = String(draft.country ?? "")
            else if (hasDraftKey(draft, "nationality")) nextCountry = String(draft.nationality ?? "")
            if (hasDraftKey(draft, "fullName")) nextFullName = String(draft.fullName ?? "")
            if (hasDraftKey(draft, "phone")) nextPhone = String(draft.phone ?? "")
            if (hasDraftKey(draft, "email")) nextEmail = String(draft.email ?? "")
            if (hasDraftKey(draft, "document")) nextDocument = String(draft.document ?? "")
            if (draft.birthDate && !(isMillerSlot && (draft.birthDate === "1970-01-19" || draft.birthDate === "19/01/1970"))) {
              nextBirthDate = draft.birthDate
              nextBirthDateInput = draft.birthDateInput || toDisplayDate(draft.birthDate)
            } else if (hasDraftKey(draft, "birthDateInput") && !(isMillerSlot && (draft.birthDateInput === "19/01/1970" || draft.birthDateInput === "1970-01-19"))) {
              nextBirthDateInput = String(draft.birthDateInput ?? "")
            }
            if (draft.gender) nextGender = draft.gender
            if (hasDraftKey(draft, "cep")) nextCep = String(draft.cep ?? "")
            if (hasDraftKey(draft, "street")) nextStreet = String(draft.street ?? "")
            if (hasDraftKey(draft, "streetNumber")) nextStreetNumber = String(draft.streetNumber ?? "")
            if (hasDraftKey(draft, "complement")) nextComplement = String(draft.complement ?? "")
            if (hasDraftKey(draft, "neighborhood")) nextNeighborhood = String(draft.neighborhood ?? "")
            if (hasDraftKey(draft, "city")) nextCity = String(draft.city ?? "")
            if (hasDraftKey(draft, "state")) nextState = String(draft.state ?? "")
            if (hasDraftKey(draft, "address")) nextAddress = String(draft.address ?? "")
            if (hasDraftKey(draft, "travelReason")) nextTravelReason = String(draft.travelReason ?? "")
            if (hasDraftKey(draft, "transportMethod")) nextTransportMethod = String(draft.transportMethod ?? "")
            if (hasDraftKey(draft, "estimatedArrivalTime")) nextEstimatedArrivalTime = String(draft.estimatedArrivalTime ?? "")
            if (hasDraftKey(draft, "originCity")) nextOriginCity = String(draft.originCity ?? "")
            if (hasDraftKey(draft, "originState")) nextOriginState = String(draft.originState ?? "")
            if (hasDraftKey(draft, "originCountry")) nextOriginCountry = String(draft.originCountry ?? "")
            if (hasDraftKey(draft, "destinationCity")) nextDestinationCity = String(draft.destinationCity ?? "")
            if (hasDraftKey(draft, "destinationState")) nextDestinationState = String(draft.destinationState ?? "")
            if (hasDraftKey(draft, "destinationCountry")) nextDestinationCountry = String(draft.destinationCountry ?? "")
            if (hasDraftKey(draft, "vehiclePlate")) nextVehiclePlate = String(draft.vehiclePlate ?? "")
            if (hasDraftKey(draft, "vehicleModel")) nextVehicleModel = String(draft.vehicleModel ?? "")
            if (hasDraftKey(draft, "vehicleBrand")) nextVehicleBrand = String(draft.vehicleBrand ?? "")
            if (hasDraftKey(draft, "vehicleColor")) nextVehicleColor = String(draft.vehicleColor ?? "")
            if (draft.minorKinship) nextMinorKinship = draft.minorKinship
            if (hasDraftKey(draft, "optInMarketing")) nextOptInMarketing = Boolean(draft.optInMarketing)
            if (hasDraftKey(draft, "acceptedHouseRules")) nextAcceptedHouseRules = Boolean(draft.acceptedHouseRules)
            if (hasDraftKey(draft, "acceptedContract")) nextAcceptedContract = Boolean(draft.acceptedContract)
            if (hasDraftKey(draft, "legalDeclarationAccepted")) nextLegalDeclarationAccepted = Boolean(draft.legalDeclarationAccepted)
            if (typeof draft.step === "number" && draft.step >= 1 && draft.step <= 3) {
              restoredDraftStep = draft.step
            }
          }

          if (shouldApplyLocalMedia && validMediaDraft) {
            const restoredDocPhoto = validMediaDraft.docPhoto ?? null
            const restoredAiDocResult = validMediaDraft.aiDocResult ?? null
            const restoredSigData = validMediaDraft.signatureData ?? null
            if (restoredDocPhoto && !isForeignContaminatedDocUrl(restoredDocPhoto)) {
              nextDoc = restoredDocPhoto
              docCameFromCurrentDraft = true
              hasNewerLocalEdits = true
              if (restoredAiDocResult) nextAiDocResult = restoredAiDocResult
            }
            if (!isReSignatureNeeded && !sig && restoredSigData) {
              nextSigData = restoredSigData
              hasNewerLocalEdits = true
            }
          } else if (serverDraft && serverDraftMs >= localTextMs && serverDraftMs > 0) {
            // Alinha o timestamp local ao do servidor quando o servidor é mais recente
            try {
              localStorage.setItem(
                `cf_precheckin_draft_${activeCode}_g${gIdx}`,
                JSON.stringify({
                  updatedAt: serverDraftMs,
                  step: restoredDraftStep || 1,
                  fullName: nextFullName,
                  phone: nextPhone,
                  email: nextEmail,
                  docType: nextDocType,
                  nationality: nextCountry,
                  country: nextCountry,
                  document: nextDocument,
                  birthDate: nextBirthDate,
                  birthDateInput: nextBirthDateInput,
                  gender: nextGender,
                  cep: nextCep,
                  street: nextStreet,
                  streetNumber: nextStreetNumber,
                  complement: nextComplement,
                  neighborhood: nextNeighborhood,
                  city: nextCity,
                  state: nextState,
                  address: nextAddress,
                  travelReason: nextTravelReason,
                  transportMethod: nextTransportMethod,
                  estimatedArrivalTime: nextEstimatedArrivalTime,
                  originCity: nextOriginCity,
                  originState: nextOriginState,
                  originCountry: nextOriginCountry,
                  destinationCity: nextDestinationCity,
                  destinationState: nextDestinationState,
                  destinationCountry: nextDestinationCountry,
                  vehiclePlate: nextVehiclePlate,
                  vehicleModel: nextVehicleModel,
                  vehicleBrand: nextVehicleBrand,
                  vehicleColor: nextVehicleColor,
                  minorKinship: nextMinorKinship,
                  optInMarketing: nextOptInMarketing,
                  acceptedHouseRules: nextAcceptedHouseRules,
                  acceptedContract: nextAcceptedContract,
                  legalDeclarationAccepted: nextLegalDeclarationAccepted
                })
              )
            } catch {}
          }
        }
      } catch {}
    }

    const hasRestoredDoc = Boolean(nextDoc)
    const urlStepParam = typeof window !== "undefined" ? Number(new URLSearchParams(window.location.search).get("step") || 0) : 0
    const hasUrlOtpParam = Boolean(urlOtp && urlOtp.length === 6)

    let nextFinalStep = 1
    if (isReadOnlyDocument) {
      setIsCompleted(true)
      setIsEditing(false)
      nextFinalStep = 1
    } else if (isReSignatureNeeded) {
      setIsCompleted(false)
      setIsEditing(true)
      const hasBaseData = Boolean(nextFullName && nextDocument && nextPhone)
      if ((hasBaseData && !urlStepParam) || urlStepParam === 3 || hasUrlOtpParam) {
        nextFinalStep = 3
      } else if (restoredDraftStep && (restoredDraftStep === 2 || (restoredDraftStep === 3 && hasRestoredDoc))) {
        nextFinalStep = restoredDraftStep
      } else {
        nextFinalStep = 1
      }
    } else {
      setIsCompleted(fnhrDone)
      setIsEditing(!fnhrDone)
      if (!fnhrDone && (urlStepParam === 3 || hasUrlOtpParam)) {
        nextFinalStep = 3
      } else if (!fnhrDone && restoredDraftStep && (restoredDraftStep === 2 || (restoredDraftStep === 3 && hasRestoredDoc))) {
        nextFinalStep = restoredDraftStep
      } else {
        nextFinalStep = 1
      }
      if (fnhrDone && typeof window !== "undefined") {
        try {
          const url = new URL(window.location.href)
          if (url.searchParams.has("resign") || url.searchParams.get("step") === "3") {
            url.searchParams.delete("resign")
            url.searchParams.delete("step")
            window.history.replaceState({}, "", url.toString())
          }
        } catch {}
      }
    }

    setDocType(nextDocType)
    setCountry(nextCountry)
    setFullName(nextFullName)
    setPhone(nextPhone)
    setEmail(nextEmail)
    setDocument(nextDocument)
    setBirthDate(nextBirthDate)
    setBirthDateInput(nextBirthDateInput)
    setGender(nextGender)
    setAddress(nextAddress)
    setStreet(nextStreet)
    setStreetNumber(nextStreetNumber)
    setComplement(nextComplement)
    setNeighborhood(nextNeighborhood)
    setCity(nextCity)
    setState(nextState)
    setCep(nextCep)
    setTravelReason(nextTravelReason)
    setTransportMethod(nextTransportMethod)
    setEstimatedArrivalTime(nextEstimatedArrivalTime)
    setOriginCity(nextOriginCity)
    setOriginState(nextOriginState)
    setOriginCountry(nextOriginCountry)
    setDestinationCity(nextDestinationCity)
    setDestinationState(nextDestinationState)
    setDestinationCountry(nextDestinationCountry)
    setStepError(null)
    hasDrawnStrokeRef.current = Boolean(nextSigData)
    setMinorKinship(nextMinorKinship)
    setMinorAuthDocPhoto(nextMinorAuthDocPhoto)
    setOptInMarketing(nextOptInMarketing)
    setAcceptedHouseRules(nextAcceptedHouseRules)
    setAcceptedContract(nextAcceptedContract)
    setLegalDeclarationAccepted(nextLegalDeclarationAccepted)
    setVehiclePlate(nextVehiclePlate)
    setVehicleModel(nextVehicleModel)
    setVehicleBrand(nextVehicleBrand)
    setVehicleColor(nextVehicleColor)
    if (
      !fnhrDone &&
      nextDoc &&
      nextAiDocResult &&
      nextAiDocResult.isOfficialDocument !== false &&
      nextAiDocResult.isLegible !== false &&
      (nextAiDocResult.identityMatches === false ||
        nextAiDocResult.nameMatches === false ||
        nextAiDocResult.reservationNameMatches === false ||
        nextAiDocResult.cpfMatches === false ||
        nextAiDocResult.reservationCpfMatches === false)
    ) {
      nextAiDocResult = null
    }

    setSelfiePhoto(nextSelfie)
    setDocPhoto(nextDoc)
    setIsSavedDocFromProfile(Boolean(nextDoc && !docCameFromCurrentDraft))
    setAiDocResult(nextAiDocResult)
    setSignatureData(nextSigData)
    setStep(nextFinalStep)

    needsImmediateServerSyncRef.current = hasNewerLocalEdits
    if (serverDraftMs > 0 && !hasNewerLocalEdits) {
      setAutosaveStatus("saved")
      setLastSavedAt(serverDraftMs)
    } else {
      setAutosaveStatus("idle")
      setLastSavedAt(null)
    }

    // Sincronização direta com perfil permanente do hóspede autenticado (nunca sobrescreve dados já hidratados do rascunho)
    if (isTitular) {
      const hasDraftComplement = Boolean(serverDraft && hasDraftKey(serverDraft, "complement"))
      const wasDocCleared = Boolean(serverDraft?.docPhotoCleared)
      getCurrentSession().then((sessionUser) => {
        if (!sessionUser) return
        const sessCpf = String(sessionUser.document || "").replace(/\D/g, "")
        const resCpf = String(gDoc || "").replace(/\D/g, "")
        const sessEmail = String(sessionUser.email || "").trim().toLowerCase()
        const resEmail = String(gEmail || "").trim().toLowerCase()
        const sessPhone = String(sessionUser.phone || "").replace(/\D/g, "")
        const resPhone = String(gPhone || "").replace(/\D/g, "")
        const sessName = String(sessionUser.name || (sessionUser as any).fullName || "").trim().toLowerCase()
        const resName = String(gName || "").trim().toLowerCase()
        const isGenericResName = !resName || /^h[oó]spede\s*\d*$/i.test(resName)
        const sessNamesCompatible =
          !sessName ||
          isGenericResName ||
          sessName === resName ||
          resName.split(/[\s/|&+;]+/).some((tok) => tok.length >= 3 && sessName.includes(tok)) ||
          sessName.split(/[\s/|&+;]+/).some((tok) => tok.length >= 3 && resName.includes(tok))
        const isSameSess = Boolean(
          sessNamesCompatible && (
            (sessCpf.length >= 8 && resCpf.length >= 8 && sessCpf === resCpf) ||
            (sessEmail.includes("@") && resEmail.includes("@") && sessEmail === resEmail) ||
            (sessPhone.length >= 8 && resPhone.length >= 8 && sessPhone === resPhone) ||
            (sessName.length >= 5 && resName.length >= 5 && sessName === resName) ||
            (!resCpf && !resEmail && !resPhone && isGenericResName)
          )
        )
        if (!isSameSess) return

        const sessNameVal = sessionUser.name || ""
        const sessEmailVal = sessionUser.email || ""
        const sessPhoneVal = sessionUser.phone || ""
        const sessDocVal = sessionUser.document || ""
        const sessBirthVal = sessionUser.birthDate || ""
        const sessAddrVal = sessionUser.address || ""
        const sessStreetVal = sessionUser.street || sessAddrVal
        const sessNumVal = sessionUser.streetNumber || ""
        const sessCompVal = sessionUser.complement || ""
        const sessNeighVal = sessionUser.neighborhood || ""
        const sessCityVal = sessionUser.city || ""
        const sessStateVal = sessionUser.state || ""
        const sessCepVal = sessionUser.cep || ""
        const sessVeh = sessionUser.vehicle
        const sessDocPhotoVal = sessionUser.docPhotoUrl || ""
        const sessPhotoVal = sessionUser.photoUrl || ""

        if (sessNameVal) setFullName(prev => prev || sessNameVal)
        if (sessEmailVal) setEmail(prev => prev || sessEmailVal)
        if (sessPhoneVal) setPhone(prev => prev || formatSmartPhone(sessPhoneVal))
        if (sessDocVal) setDocument(prev => prev || formatCpfOrPassport(sessDocVal))
        if (sessBirthVal) {
          setBirthDate(prev => prev || toIsoDate(sessBirthVal))
          setBirthDateInput(prev => prev || toDisplayDate(sessBirthVal))
        }
        if (sessAddrVal) {
          setAddress(prev => prev || sessAddrVal)
          setStreet(prev => prev || sessStreetVal)
          if (sessNumVal) setStreetNumber(prev => prev || sessNumVal)
          if (sessCompVal && !hasDraftComplement) setComplement(prev => prev || sessCompVal)
          if (sessNeighVal) setNeighborhood(prev => prev || sessNeighVal)
        }
        if (sessCityVal) setCity(prev => prev || sessCityVal)
        if (sessStateVal) setState(prev => prev || sessStateVal)
        const sessCleanCep = String(sessCepVal).replace(/\D/g, "")
        if (sessCleanCep && sessCleanCep !== "28035000") {
          setCep(prev => prev || sessCepVal)
        }
        if (sessVeh?.plate && !nextVehiclePlate) {
          const vPlate = sessVeh.plate
          const vModel = sessVeh.model || ""
          const vBrand = sessVeh.brand || ""
          const vColor = sessVeh.color || ""
          setVehiclePlate(prev => prev || vPlate)
          setVehicleModel(prev => prev || vModel)
          setVehicleBrand(prev => prev || vBrand)
          setVehicleColor(prev => prev || vColor)
          setTransportMethod(prev => prev || "Carro próprio")
        }
        if (!wasDocCleared && sessDocPhotoVal && !isForeignContaminatedDocUrl(sessDocPhotoVal)) {
          setDocPhoto(prev => {
            if (prev) return prev
            setIsSavedDocFromProfile(true)
            return sessDocPhotoVal
          })
        }
        if (sessPhotoVal) {
          setSelfiePhoto(prev => prev || sessPhotoVal)
        }
      }).catch(() => {})
    }

    // Detecção de cadastro prévio / hóspede frequente salvo
    const hasPreviousProfile = Boolean(
      (isTitular && (guest.fnhrCompleted || guest.id)) ||
      (nextDoc && gName && gDoc) ||
      currentG?.hasCompletedCheckin
    )
    setIsReturningGuest(hasPreviousProfile)

    if (currentG?.checkinCompletedAt || (isTitular && res.updatedAt)) {
      setCompletedTimestamp(currentG?.checkinCompletedAt || res.updatedAt)
    } else {
      setCompletedTimestamp(null)
    }
  }

  // Flush imediato ao ocultar aba (ex: alternar para o WhatsApp no celular para copiar o OTP), fechar/recarregar ou voltar a ficar online
  useEffect(() => {
    if (typeof window === "undefined") return
    const handleVisibilityChange = () => {
      if (window.document.visibilityState === "hidden") {
        flushPendingTextDraft({ keepalive: true })
      }
    }
    const handlePageHide = () => flushPendingTextDraft({ keepalive: true })
    const handleBeforeUnload = () => flushPendingTextDraft({ keepalive: true })
    const handleOnline = () => {
      if (pendingServerPayloadRef.current || autosaveStatus === "offline") {
        flushPendingTextDraft()
      }
    }
    window.document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("pagehide", handlePageHide)
    window.addEventListener("beforeunload", handleBeforeUnload)
    window.addEventListener("online", handleOnline)
    return () => {
      window.document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("pagehide", handlePageHide)
      window.removeEventListener("beforeunload", handleBeforeUnload)
      window.removeEventListener("online", handleOnline)
      flushPendingTextDraft({ keepalive: true })
    }
  }, [flushPendingTextDraft, autosaveStatus])

  // Auto-save imediato no cadastro do hóspede (local + servidor: 0ms em seletores/etapas, 350ms em digitação contínua)
  useEffect(() => {
    if (
      loading ||
      isCompleted ||
      !isEditing ||
      isReadOnlyDocument ||
      preCheckinBlockedByServer ||
      preCheckinDuplicateCheck.hasConflict ||
      isPreReservationRecordBlocked(reservation) ||
      typeof window === "undefined"
    ) {
      return
    }
    const activeCode = String(reservation?.code || code || "").trim().toUpperCase()
    const rawCodeForApi = String(reservation?.code || code || "").trim()
    if (!activeCode || !rawCodeForApi || !selectedGuestIndex) return

    const draftKey = `cf_precheckin_draft_${activeCode}_g${selectedGuestIndex}`
    const payload = buildCurrentDraftPayload()
    const payloadHash = JSON.stringify(payload)
    const discreteKey = JSON.stringify({
      step,
      docType,
      gender,
      minorKinship,
      travelReason,
      transportMethod,
      estimatedArrivalTime,
      optInMarketing,
      acceptedHouseRules,
      acceptedContract,
      legalDeclarationAccepted,
      hasAiDoc: Boolean(aiDocResult),
      aiSummary: aiDocResult?.summary || ""
    })

    if (hydratedKeyRef.current !== draftKey) {
      hydratedKeyRef.current = draftKey
      prevDraftStepRef.current = { key: draftKey, step }
      lastSavedHashRef.current = payloadHash
      prevDiscreteKeyRef.current = discreteKey
      isHydratingRef.current = false

      if (needsImmediateServerSyncRef.current) {
        needsImmediateServerSyncRef.current = false
        const syncPayload: Record<string, any> = {
          ...payload,
          ...(docPhoto && docPhoto.startsWith("data:") ? { docPhotoBase64: docPhoto } : {}),
          ...(signatureData && signatureData.startsWith("data:image/") ? { signatureDraftBase64: signatureData } : {})
        }
        const syncGen = docUploadGenRef.current
        void sendAutosaveToServer(rawCodeForApi, selectedGuestIndex, syncPayload).then((saved) => {
          if (saved?.docPhotoUrl && docUploadGenRef.current === syncGen && docPhoto?.startsWith("data:")) {
            setDocPhoto(saved.docPhotoUrl)
          }
        })
      }
      return
    }

    if (isHydratingRef.current) return
    if (payloadHash === lastSavedHashRef.current) return

    lastSavedHashRef.current = payloadHash
    pendingTextDraftRef.current = { key: draftKey, payload }
    pendingServerPayloadRef.current = { code: rawCodeForApi, guestIndex: selectedGuestIndex, payload }

    const discreteChanged = prevDiscreteKeyRef.current !== discreteKey
    prevDiscreteKeyRef.current = discreteKey

    if (prevDraftStepRef.current?.step !== step || discreteChanged) {
      const advancedFromStep1 = prevDraftStepRef.current?.step === 1 && step === 2
      prevDraftStepRef.current = { key: draftKey, step }
      if (advancedFromStep1 && pendingServerPayloadRef.current) {
        pendingServerPayloadRef.current = {
          ...pendingServerPayloadRef.current,
          payload: {
            ...pendingServerPayloadRef.current.payload,
            step1Completed: true
          }
        }
      }
      flushPendingTextDraft()
      return
    }

    if (draftDebounceTimerRef.current !== null) {
      clearTimeout(draftDebounceTimerRef.current)
    }
    draftDebounceTimerRef.current = setTimeout(() => {
      draftDebounceTimerRef.current = null
      const pending = pendingTextDraftRef.current
      if (pending) {
        pendingTextDraftRef.current = null
        try {
          localStorage.setItem(
            pending.key,
            JSON.stringify({ ...pending.payload, updatedAt: Date.now() })
          )
        } catch {}
      }
    }, 180)

    if (serverAutosaveTimerRef.current !== null) {
      clearTimeout(serverAutosaveTimerRef.current)
    }
    serverAutosaveTimerRef.current = setTimeout(() => {
      serverAutosaveTimerRef.current = null
      const pendingSrv = pendingServerPayloadRef.current
      if (pendingSrv) {
        pendingServerPayloadRef.current = null
        void sendAutosaveToServer(pendingSrv.code, pendingSrv.guestIndex, pendingSrv.payload, {
          priorityLow: true
        })
      }
    }, 350)
  }, [
    loading, isCompleted, isEditing, isReadOnlyDocument, preCheckinBlockedByServer, reservation, code, selectedGuestIndex, step,
    docType, country, fullName, phone, email, document, birthDate, birthDateInput, gender,
    cep, street, streetNumber, complement, neighborhood, city, state, address,
    travelReason, transportMethod, estimatedArrivalTime, originCity, originState, originCountry,
    destinationCity, destinationState, destinationCountry, vehiclePlate, vehicleModel, vehicleBrand, vehicleColor,
    minorKinship, optInMarketing, acceptedHouseRules, acceptedContract, legalDeclarationAccepted, aiDocResult,
    preCheckinDuplicateCheck.hasConflict,
    buildCurrentDraftPayload, flushPendingTextDraft, sendAutosaveToServer
  ])

  // Auto-save isolado de mídia pesada (foto do documento até 2.5MB e assinatura até 500KB) APENAS quando a mídia muda
  useEffect(() => {
    if (loading || isCompleted || !isEditing || typeof window === "undefined") return
    const activeCode = String(reservation?.code || code || "").trim().toUpperCase()
    if (!activeCode || !selectedGuestIndex) return
    const mediaKey = `cf_precheckin_draft_media_${activeCode}_g${selectedGuestIndex}`
    try {
      const safeDocPhoto = docPhoto && docPhoto.length < 2_500_000 ? docPhoto : null
      const safeSigData = signatureData && signatureData.length < 500_000 ? signatureData : null
      if (!safeDocPhoto && !aiDocResult && !safeSigData) {
        localStorage.removeItem(mediaKey)
      } else {
        localStorage.setItem(
          mediaKey,
          JSON.stringify({
            updatedAt: Date.now(),
            docPhoto: safeDocPhoto,
            aiDocResult,
            signatureData: safeSigData
          })
        )
      }
    } catch {}
  }, [
    loading, isCompleted, isEditing, reservation?.code, code, selectedGuestIndex,
    docPhoto, aiDocResult, signatureData
  ])

  useEffect(() => {
    let cancelled = false
    const loadReservation = async () => {
      if (!code) return
      const targetGuestIndex = selectedGuestIndex
      const activeWait = inFlightAutosaveRef.current
      if (activeWait) {
        await Promise.race([activeWait, new Promise(r => setTimeout(r, 1500))])
      }
      if (cancelled) return

      const sp = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams()
      const queryToken = sp.get("token") || ""
      const params = new URLSearchParams()
      if (queryToken) {
        setSignatureToken(queryToken)
        params.set("token", queryToken)
      }
      params.set("guest", String(targetGuestIndex))
      const qs = params.toString()
      const url = `/api/pms/pre-checkin/${encodeURIComponent(code)}${qs ? `?${qs}` : ""}`

      try {
        const r = await fetch(url)
        const data = await r.json()
        if (cancelled) return
        setPreCheckinBlockedByServer(Boolean(data.preCheckinBlocked))
        if (data.tokenStatus) {
          setTokenInfo(data.tokenStatus)
          if (data.tokenStatus.valid && data.tokenStatus.expiresAt) {
            setTokenExpiresAt(data.tokenStatus.expiresAt)
            const diff = Math.floor((new Date(data.tokenStatus.expiresAt).getTime() - Date.now()) / 1000)
            setIsTokenClockExpired(diff <= 0)
          } else if (!data.tokenStatus.valid) {
            setIsTokenClockExpired(true)
          }
        }
        if (data.checkinProvider) {
          setCheckinProvider(data.checkinProvider)
        }
        if (data.serproPrecheckinUrl) {
          setSerproPrecheckinUrl(data.serproPrecheckinUrl)
        }
        if (data.reservation) {
          const effectivePreCode = data.reservation.code || code
          const isSepReq = Boolean(data.isSeparateRequester ?? data.reservation?.isSeparateRequester)
          const isReqG1 = Boolean(data.requesterIsGuest1 ?? data.reservation?.requesterIsGuest1)
          if (isSepReq && !isReqG1 && !shouldBypassRequesterAutoRedirect()) {
            const savedReqTok = getRequesterDeviceToken(effectivePreCode) || getRequesterDeviceToken(code)
            if (savedReqTok) {
              setLocation(`/solicitante/${encodeURIComponent(effectivePreCode)}?t=${encodeURIComponent(savedReqTok)}`, { replace: true })
              return
            }
          }
          setCanConvertToRequester(Boolean(data.canConvertToRequester ?? data.reservation?.canConvertToRequester))
          setReservation(data.reservation)
          loadGuestData(data, targetGuestIndex)
        }
      } catch {
        if (!cancelled && reservation) {
          loadGuestData({ reservation, guests: guestList }, targetGuestIndex)
        }
      }
    }
    void loadReservation()

    fetch("/api/settings")
      .then(r => r.json())
      .then(data => { if (!cancelled) setSettings(data) })
      .catch(() => {})

    fetch("/api/site-content")
      .then(r => r.json())
      .then(data => { if (!cancelled) setSiteConfig(data) })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [code, selectedGuestIndex])

  // Expiração determinística da sessão de assinatura (sem re-renderizar a página inteira a cada 1s)
  useEffect(() => {
    if (!tokenExpiresAt) {
      setIsTokenClockExpired(false)
      return
    }

    let expireTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleOrExpire = () => {
      if (expireTimer !== null) {
        clearTimeout(expireTimer)
        expireTimer = null
      }
      const msRemaining = new Date(tokenExpiresAt).getTime() - Date.now()
      if (msRemaining <= 0) {
        handleSignatureTokenExpire()
      } else {
        setIsTokenClockExpired(false)
        expireTimer = setTimeout(handleSignatureTokenExpire, Math.min(msRemaining + 50, 2_147_483_647))
      }
    }

    scheduleOrExpire()
    const onVisibility = () => {
      if (typeof window !== "undefined" && window.document.visibilityState === "visible") {
        scheduleOrExpire()
      }
    }
    if (typeof window !== "undefined") {
      window.document.addEventListener("visibilitychange", onVisibility)
    }
    return () => {
      if (expireTimer !== null) clearTimeout(expireTimer)
      if (typeof window !== "undefined") {
        window.document.removeEventListener("visibilitychange", onVisibility)
      }
    }
  }, [tokenExpiresAt, handleSignatureTokenExpire])

  // Função para garantir ou renovar o token temporário de 2 horas (com trava anti-corrida)
  const ensureOrRefreshToken = async (forceNew = false) => {
    const activeCode = code || reservation?.code
    if (!activeCode) return null

    if (!forceNew && signatureToken && tokenExpiresAt) {
      const diff = Math.floor((new Date(tokenExpiresAt).getTime() - Date.now()) / 1000)
      if (diff > 60) {
        return signatureToken
      }
    }

    if (!forceNew && tokenRequestInFlightRef.current) {
      return tokenRequestInFlightRef.current
    }

    setIsRefreshingToken(true)
    let reqPromise: Promise<string | null> | null = null
    reqPromise = (async () => {
      try {
        const res = await fetch(`/api/pms/pre-checkin/${activeCode}/signature-token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            guestIndex: selectedGuestIndex,
            phone,
            email
          })
        })
        if (res.ok) {
          const data = await res.json()
          if (data.token) {
            setSignatureToken(data.token)
            setTokenExpiresAt(data.expiresAt)
            setTokenInfo({ valid: true })
            setIsTokenClockExpired(false)
            clearStepError("session")

            if (typeof window !== "undefined") {
              const currentUrl = new URL(window.location.href)
              currentUrl.searchParams.set("token", data.token)
              window.history.replaceState(null, "", currentUrl.toString())
            }
            return data.token
          }
        }
      } catch (err) {
        console.warn("Erro ao gerar/renovar token de assinatura:", err)
      } finally {
        setIsRefreshingToken(false)
        if (tokenRequestInFlightRef.current === reqPromise) {
          tokenRequestInFlightRef.current = null
        }
      }
      return null
    })()

    tokenRequestInFlightRef.current = reqPromise
    return reqPromise
  }

  // Ao entrar no Passo 3, se não houver token ativo ou se expirado, assegura novo token de 2h
  useEffect(() => {
    if (step === 3 && !isCompleted) {
      const expiredByClock = tokenExpiresAt ? new Date(tokenExpiresAt).getTime() <= Date.now() : false
      if (!signatureToken || isTokenClockExpired || expiredByClock || (tokenInfo && !tokenInfo.valid)) {
        ensureOrRefreshToken()
      }
    }
  }, [step, isCompleted])

  const handleCopyLink = () => {
    if (typeof window !== "undefined") {
      const url = window.location.href
      navigator.clipboard.writeText(url)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 3000)
    }
  }

  // Branding & Contacts
  const brandName = siteConfig?.branding?.brandName && !siteConfig.branding.brandName.includes("Macaé") 
    ? siteConfig.branding.brandName 
    : "CorpFlats"
  const whatsappNumber = siteConfig?.branding?.whatsapp || settings?.adminWhatsApp || "5522997124021"
  const whatsappUrl = `https://wa.me/${whatsappNumber.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(`Olá! Gostaria de ajuda com o pré-check-in digital${reservation?.code ? ` da reserva ${reservation.code}` : ''}.`)}`

  // Signature canvas handlers (Pointer Events com setPointerCapture e escala exata CSS -> canvas)
  const isDrawingRef = useRef(false)
  const hasDrawnStrokeRef = useRef(false)
  const activePointerIdRef = useRef<number | null>(null)

  const getCanvasPoint = (canvas: HTMLCanvasElement, e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvas.getBoundingClientRect()
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    }
  }

  const commitCanvasSignature = () => {
    const canvas = canvasRef.current
    if (!canvas || !hasDrawnStrokeRef.current) return
    try {
      const dataUrl = canvas.toDataURL("image/png")
      setSignatureData(dataUrl)
      clearStepError("signature")
      const activeCode = String(reservation?.code || code || "").trim()
      if (activeCode && !isCompleted && isEditing && !isReadOnlyDocument && !isPreReservationRecordBlocked(reservation)) {
        void sendAutosaveToServer(activeCode, selectedGuestIndex, { signatureDraftBase64: dataUrl })
      }
    } catch {}
  }

  const startDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isTokenSessionExpired) return
    if (e.pointerType === "mouse" && e.button !== 0) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    try {
      e.preventDefault()
    } catch {}
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {}
    activePointerIdRef.current = e.pointerId
    setIsDrawing(true)
    isDrawingRef.current = true
    hasDrawnStrokeRef.current = true
    const { x, y } = getCanvasPoint(canvas, e)
    ctx.lineWidth = 4
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.strokeStyle = "#091E26"
    ctx.beginPath()
    ctx.moveTo(x, y)
    // Registra um traço mínimo imediato para toques rápidos / pontos na assinatura
    ctx.lineTo(x + 0.5, y + 0.5)
    ctx.stroke()
  }

  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    try {
      e.preventDefault()
    } catch {}
    const { x, y } = getCanvasPoint(canvas, e)
    ctx.lineWidth = 4
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.strokeStyle = "#091E26"
    ctx.lineTo(x, y)
    ctx.stroke()
    hasDrawnStrokeRef.current = true
  }

  const stopDrawing = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return
    if (e && activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return
    if (e && canvasRef.current) {
      try {
        if (canvasRef.current.hasPointerCapture(e.pointerId)) {
          canvasRef.current.releasePointerCapture(e.pointerId)
        }
      } catch {}
    }
    activePointerIdRef.current = null
    setIsDrawing(false)
    isDrawingRef.current = false
    commitCanvasSignature()
  }

  const clearCanvas = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      hasDrawnStrokeRef.current = false
      setSignatureData(null)
      const activeCode = String(reservation?.code || code || "").trim()
      if (activeCode && !isCompleted && isEditing && !isReadOnlyDocument && !isPreReservationRecordBlocked(reservation)) {
        void sendAutosaveToServer(activeCode, selectedGuestIndex, { clearSignatureDraft: true })
      }
    }
  }

  // Redesenha a assinatura restaurada no canvas ao voltar para a Etapa 3 após recarregar
  useEffect(() => {
    if (step !== 3 || !signatureData || isDrawingRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const img = new Image()
    if (signatureData.startsWith("http://") || signatureData.startsWith("https://")) {
      img.crossOrigin = "anonymous"
    }
    img.onload = () => {
      if (isDrawingRef.current || !canvasRef.current) return
      const c = canvasRef.current
      const ctx = c.getContext("2d")
      if (!ctx) return
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      hasDrawnStrokeRef.current = true
    }
    img.src = signatureData
  }, [step, signatureData])

  const runAiDocInspection = async (base64String: string, fileNameStr: string) => {
    setAiInspectingDoc(true)
    try {
      const currentGuestSlot = (guestList || []).find((g: any, idx: number) => Number(g?.index || idx + 1) === Number(selectedGuestIndex))
      const trimmedStep1Name = fullName.trim()
      const trimmedStep1Doc = document.trim()
      const expectedResName = selectedGuestIndex === 1
        ? Array.from(
            new Set(
              [reservation?.guestName, currentGuestSlot?.name, trimmedStep1Name]
                .map((s) => String(s || "").trim())
                .filter((s) => s && !/^h[oó]spede(\s*\d+)?$/i.test(s))
            )
          ).join(" / ")
        : (trimmedStep1Name || (currentGuestSlot?.name && !String(currentGuestSlot.name).startsWith("Hóspede") ? currentGuestSlot.name : ""))
      const expectedResCpf = selectedGuestIndex === 1
        ? (trimmedStep1Doc || currentGuestSlot?.cpf || currentGuestSlot?.document || reservation?.guestDocument || "")
        : (trimmedStep1Doc || currentGuestSlot?.cpf || currentGuestSlot?.document || "")

      const res = await fetch("/api/ai/inspect-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileBase64: base64String,
          fileName: fileNameStr,
          providedName: fullName,
          providedCpf: document,
          docType,
          nationality: country,
          country,
          reservationName: expectedResName,
          reservationCpf: expectedResCpf,
          reservationCode: code || reservation?.code || "",
          reservationId: reservation?.id || null,
          guestIndex: selectedGuestIndex,
          providedCity: city,
          providedAddress: address,
          providedBirthDate: birthDate,
          providedOriginCity: originCity,
          providedOriginState: originState,
          providedState: state,
          providedCep: cep,
          originCity,
          originState,
          state,
          cep
        })
      })
      if (res.ok) {
        const data = await res.json()
        setAiDocResult(data)
        if (data.isCamposResident) {
          if (!city || city.trim() === "") setCity("Campos dos Goytacazes")
          if (!originCity || originCity.trim() === "" || originCity === "Não informada") setOriginCity("Campos dos Goytacazes")
          if (!state || state.trim() === "") setState("RJ")
          if (!originState || originState.trim() === "") setOriginState("RJ")
        } else if (data.extractedCity && (!city || city.trim() === "")) {
          setCity(data.extractedCity)
        }
        const officialDocName = (data.canonicalGuestName || data.extractedName || "").trim()
        const extDocNorm = normalizeGuestDocumentForDuplicateCheck(data.extractedCpf)
        const extNameNorm = normalizeGuestFullNameForDuplicateCheck(officialDocName)
        const matchesOtherReservationSlot = Boolean(
          data.duplicateReservationGuest ||
          preCheckinOtherSlots.some((other) => {
            if (other.informLater) return false
            const oDoc = normalizeGuestDocumentForDuplicateCheck(other.document)
            const oName = normalizeGuestFullNameForDuplicateCheck(other.name)
            return Boolean(
              (extDocNorm && oDoc && extDocNorm === oDoc) ||
              (extNameNorm && oName && extNameNorm === oName)
            )
          })
        )
        if (!matchesOtherReservationSlot && officialDocName && data.identityMatches !== false && data.nameMatches !== false && data.reservationNameMatches !== false) {
          const shouldAutoUpdateName = Boolean(
            data.nameAutoCorrected ||
            !fullName ||
            fullName.trim() === "" ||
            fullName.startsWith("Hóspede") ||
            fullName.trim().split(/\s+/).length < officialDocName.split(/\s+/).length
          )
          if (shouldAutoUpdateName) {
            setFullName(officialDocName)
            if (selectedGuestIndex === 1) {
              setReservation((prev: any) => prev ? { ...prev, guestName: officialDocName } : prev)
              setGuestList((prev: any[]) => Array.isArray(prev) ? prev.map((g: any) => Number(g.index) === 1 ? { ...g, name: officialDocName } : g) : prev)
            }
          }
        }
        if (!matchesOtherReservationSlot && data.extractedCpf && (!document || document.trim() === "")) {
          setDocument(formatCpfOrPassport(data.extractedCpf))
        }
        if (!matchesOtherReservationSlot && data.extractedBirthDate && (!birthDate || birthDate.trim() === "")) {
          setBirthDate(toIsoDate(data.extractedBirthDate))
          setBirthDateInput(toDisplayDate(data.extractedBirthDate))
        }
      }
    } catch (err) {
      console.warn("Falha ao analisar documento com IA:", err)
    } finally {
      setAiInspectingDoc(false)
    }
  }

  // Disparo automático da inspeção do documento ao navegar para a etapa de documento se a foto já existir
  useEffect(() => {
    if (step === 2 && docPhoto && !aiDocResult && !aiInspectingDoc && lastInspectedDocGenRef.current !== docUploadGenRef.current) {
      lastInspectedDocGenRef.current = docUploadGenRef.current
      runAiDocInspection(docPhoto, "documento_hospede")
    }
  }, [step, docPhoto, aiDocResult, aiInspectingDoc])

  const persistUploadedMediaNow = useStableCallback(
    async (type: "doc" | "selfie" | "auth", base64Val: string) => {
      const activeCode = String(reservation?.code || code || "").trim()
      const canAutosaveNow = Boolean(
        activeCode &&
        !isCompleted &&
        isEditing &&
        !isReadOnlyDocument &&
        !preCheckinBlockedByServer &&
        !isPreReservationRecordBlocked(reservation)
      )
      if (!canAutosaveNow) return

      const extraField: Record<string, any> =
        type === "doc"
          ? { docPhotoBase64: base64Val }
          : type === "auth"
          ? { minorAuthDocBase64: base64Val }
          : { selfieBase64: base64Val }

      const myDocGen = type === "doc" ? docUploadGenRef.current : -1
      const myAuthGen = type === "auth" ? minorAuthUploadGenRef.current : -1

      const saved = await sendAutosaveToServer(activeCode, selectedGuestIndex, {
        ...buildCurrentDraftPayload(),
        ...extraField
      })

      if (type === "doc" && saved?.docPhotoUrl && docUploadGenRef.current === myDocGen) {
        setDocPhoto(saved.docPhotoUrl)
      } else if (type === "auth" && saved?.minorAuthDocUrl && minorAuthUploadGenRef.current === myAuthGen) {
        setMinorAuthDocPhoto(saved.minorAuthDocUrl)
      }
    }
  )

  // Handle file uploads with automatic client-side WebP compression
  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>, 
    setter: (val: string) => void,
    type: "doc" | "selfie" | "auth"
  ) => {
    const file = e.target.files?.[0]
    if (!file) return

    // Limite estrito de 5 MB
    if (file.size > 5 * 1024 * 1024) {
      const targetStepNum: 1 | 2 = type === "auth" ? 1 : 2
      reportStepError(
        targetStepNum,
        "O arquivo selecionado possui " + (file.size / (1024 * 1024)).toFixed(1) + " MB e excede o limite máximo permitido de 5 MB. Por favor, envie um arquivo de até 5 MB.",
        type === "auth" ? step1MinorSectionRef.current : step2UploadSectionRef.current,
        type === "auth" ? "minorAuth" : "docPhoto"
      )
      return
    }
    clearStepError(type === "auth" ? "minorAuth" : "docPhoto")

    if (type === "doc") {
      docUploadGenRef.current += 1
      lastInspectedDocGenRef.current = docUploadGenRef.current
      setIsSavedDocFromProfile(false)
      setAiDocResult(null)
    } else if (type === "auth") {
      minorAuthUploadGenRef.current += 1
    }

    setCompressing(true)
    let payloadBase64 = ""
    try {
      const isPdfFile = file.type === "application/pdf" || file.name?.toLowerCase().endsWith(".pdf")
      if (isPdfFile) {
        const reader = new FileReader()
        reader.onload = async () => {
          let b64 = reader.result as string
          if (b64.startsWith("data:application/octet-stream;base64,")) {
            b64 = b64.replace("data:application/octet-stream;base64,", "data:application/pdf;base64,")
          }
          setter(b64)
          setCompressing(false)
          void persistUploadedMediaNow(type, b64)
          if (type === "doc") {
            await runAiDocInspection(b64, file.name)
          }
        }
        reader.readAsDataURL(file)
        return
      } else {
        const result = await compressImage(file, {
          maxWidth: 1400,
          maxHeight: 1400,
          quality: 0.8,
          preferredFormat: "image/webp"
        })
        payloadBase64 = result.base64
        setter(payloadBase64)
        void persistUploadedMediaNow(type, payloadBase64)
      }
    } catch (err) {
      console.warn("Erro ao processar imagem, usando fallback FileReader:", err)
      const reader = new FileReader()
      reader.onload = async () => {
        const b64 = reader.result as string
        setter(b64)
        setCompressing(false)
        void persistUploadedMediaNow(type, b64)
        if (type === "doc") {
          await runAiDocInspection(b64, file.name)
        }
      }
      reader.readAsDataURL(file)
      return
    } finally {
      setCompressing(false)
    }

    if (type === "doc" && payloadBase64) {
      await runAiDocInspection(payloadBase64, file.name)
    }
  }

  const handleSubmit = async () => {
    if (submittingRef.current) return
    setStepError(null)
    if (preCheckinDuplicateCheck.firstConflict) {
      setStep(1)
      reportStepError(1, preCheckinDuplicateCheck.firstConflict.message, step1FullNameRef.current, "duplicate")
      return
    }
    if (preCheckinDocAiDuplicateConflict) {
      setStep(2)
      reportStepError(2, preCheckinDocAiDuplicateConflict, step2UploadSectionRef.current, "docPhoto")
      return
    }

    // Extrai assinatura diretamente do canvas caso o hóspede tenha desenhado traço sem disparar pointerup
    let effectiveSignatureData = signatureData
    if (!effectiveSignatureData && hasDrawnStrokeRef.current && canvasRef.current) {
      try {
        const extracted = canvasRef.current.toDataURL("image/png")
        if (extracted) {
          effectiveSignatureData = extracted
          setSignatureData(extracted)
        }
      } catch {}
    }

    if (!isGovTriagemMode) {
      if (isTokenSessionExpired) {
        reportStepError(
          3,
          "Sua sessão de assinatura de 2 horas expirou. Clique em 'Renovar Sessão / Gerar Mais 2 Horas' acima para continuar.",
          step3SessionSectionRef.current,
          "session"
        )
        return
      }
      if (whatsappOtpInput.trim().length !== 6) {
        reportStepError(
          3,
          "Falta confirmar o Código de Segurança no WhatsApp (6 dígitos). Clique em 'Enviar Código no WhatsApp' e informe o código recebido.",
          step3OtpInputRef.current || step3OtpSectionRef.current,
          "otp"
        )
        return
      }
      if (!effectiveSignatureData) {
        reportStepError(
          3,
          "Falta sua assinatura eletrônica. Desenhe sua assinatura com o dedo ou mouse no quadro abaixo do código de segurança.",
          step3SignatureSectionRef.current,
          "signature"
        )
        return
      }
    }

    if (!legalDeclarationAccepted) {
      reportStepError(
        3,
        "Marque a caixa 'Declaração Obrigatória de Veracidade e LGPD' para confirmar e gerar sua ficha.",
        step3LegalCheckboxRef.current || step3LegalSectionRef.current,
        "legal"
      )
      return
    }

    submittingRef.current = true
    setLoading(true)
    const abortController = new AbortController()
    const timeoutId = setTimeout(() => abortController.abort(), 45000)

    try {
      const cleanPlateRaw = isCarTransport ? vehiclePlate.trim().toUpperCase() : ""
      const cleanPlateAlnum = cleanPlateRaw.replace(/[^A-Z0-9]/g, "")
      const isValidPlateFormat = /^[A-Z]{3}\d{4}$/.test(cleanPlateAlnum) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(cleanPlateAlnum)
      if (isCarTransport && cleanPlateRaw && !isValidPlateFormat) {
        setStep(1)
        reportStepError(
          1,
          "Placa do veículo inválida. Informe uma placa brasileira válida no padrão antigo (ex.: ABC-1234) ou Mercosul (ex.: ABC1D23).",
          step1PlateRef.current,
          "vehiclePlate"
        )
        submittingRef.current = false
        setLoading(false)
        clearTimeout(timeoutId)
        return
      }
      const cleanPlate = isCarTransport ? cleanPlateAlnum : ""
      const cleanBrand = isCarTransport ? vehicleBrand.trim() : ""
      const cleanModel = isCarTransport ? vehicleModel.trim() : ""
      const cleanColor = isCarTransport ? vehicleColor.trim() : ""

      const currentGuestItem = guestList.find((g: any) => g.index === selectedGuestIndex) || guestList[selectedGuestIndex - 1]
      const hasPerGuestReSigSubmit = Array.isArray(guestList) && guestList.some((g: any) => g && typeof g.needsReSignature === "boolean")
      const isReSignatureNeeded = currentGuestItem?.needsReSignature !== undefined
        ? Boolean(currentGuestItem.needsReSignature)
        : (!hasPerGuestReSigSubmit && Number(selectedGuestIndex) === 1 && Boolean(reservation?.needsReSignature) && !currentGuestItem?.hasCompletedCheckin)

      const resolvedCountrySubmit = isPassportDoc ? (country.trim() || "Exterior") : "Brasil"
      const resolvedOriginCountrySubmit = isPassportDoc
        ? (originCountry.trim() || resolvedCountrySubmit)
        : (originCountry.trim() || "Brasil")

      const res = await fetch("/api/pms/pre-checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortController.signal,
        body: JSON.stringify({
          code: code || reservation?.code,
          reservationId: reservation?.id,
          guestIndex: selectedGuestIndex,
          token: signatureToken || (typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("token") || "") : ""),
          whatsappOtp: whatsappOtpInput.trim(),
          govTriagemMode: isGovTriagemMode,
          resign: isReSignatureNeeded ? "1" : undefined,
          isReSignature: isReSignatureNeeded,
          fullName,
          phone,
          email,
          docType,
          nationality: resolvedCountrySubmit,
          country: resolvedCountrySubmit,
          document,
          birthDate,
          gender,
          cep,
          address,
          street,
          streetNumber,
          complement,
          neighborhood,
          city,
          state: isPassportDoc ? state : (state || "RJ"),
          transportMethod: transportMethod || "Carro próprio",
          travelReason: travelReason || "Lazer / Férias",
          originCity: originCity || "Não informada",
          originState: isPassportDoc ? originState : (originState || "RJ"),
          originCountry: resolvedOriginCountrySubmit,
          destinationCity: destinationCity || "Campos dos Goytacazes",
          destinationState: isPassportDoc ? destinationState : (destinationState || "RJ"),
          destinationCountry: destinationCountry || "Brasil",
          optInMarketing,
          legalDeclarationAccepted,
          geolocation: geolocationData,
          clientTimezone: typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "America/Sao_Paulo",
          clientLocalTime: new Date().toISOString(),
          selfieBase64: selfiePhoto,
          docPhotoBase64: docPhoto,
          signatureBase64: effectiveSignatureData,
          legalTermsAccepted: legalDeclarationAccepted || acceptedHouseRules,
          isMinor: calculatedAge !== null && calculatedAge < 18,
          minorAge: calculatedAge,
          minorKinship: (calculatedAge !== null && calculatedAge < 18) ? minorKinship : null,
          minorAuthDocBase64: (calculatedAge !== null && calculatedAge < 18 && minorKinship !== "filho") ? minorAuthDocPhoto : null,
          aiDocResult: aiDocResult || null,
          isCamposResident: (() => {
            const isCamposCityStr = (s?: string) => {
              if (!s) return false
              const l = s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s*\/\s*[a-z]{2}\s*$/, "").trim()
              if (!l) return false
              if (
                l.includes("sao jose dos campos") ||
                l.includes("campos do jordao") ||
                l.includes("campos novos") ||
                l.includes("campos belos") ||
                l.includes("campos altos") ||
                l.includes("campos gerais") ||
                l.includes("campos sales") ||
                l.includes("campos lindos") ||
                l.includes("siqueira campos")
              ) return false
              return (
                l.includes("goytacazes") ||
                l.includes("goitacazes") ||
                l === "campos" ||
                l === "campos rj" ||
                l === "campos-rj" ||
                /^campos\s*[-/,]\s*rj$/.test(l) ||
                l.startsWith("campos dos goytacazes") ||
                l.startsWith("campos dos goitacazes")
              )
            }
            const cleanSubCep = String(cep || "").replace(/\D/g, "")
            const isValidCamposCep = (cleanSubCep.startsWith("280") || cleanSubCep.startsWith("281")) && cleanSubCep !== "28035000"
            const hasExplicitOtherCity = Boolean(city && city.trim() !== "" && !isCamposCityStr(city) && !isCamposCityStr(originCity))
            return Boolean(
              aiDocResult?.isCamposResident ||
              isCamposCityStr(city) ||
              isCamposCityStr(originCity) ||
              (!hasExplicitOtherCity && (
                (address && (address.toLowerCase().includes("goytacazes") || address.toLowerCase().includes("goitacazes"))) ||
                isValidCamposCep
              ))
            )
          })(),
          vehiclePlate: cleanPlate,
          vehicleBrand: cleanBrand,
          vehicleModel: cleanModel,
          vehicleColor: cleanColor,
          estimatedArrivalTime: estimatedArrivalTime || undefined
        })
      })

      let resData: any = null
      try {
        resData = await res.json()
      } catch (parseErr) {
        if (!res.ok) {
          throw new Error(`Falha no servidor (HTTP ${res.status}). Por favor, tente novamente.`)
        }
      }

      // Fallback defensivo: somente aciona /vehicle se o POST /api/pms/pre-checkin não tiver persistido a placa na reserva (#INS-086)
      if (res.ok && resData && isCarTransport && cleanPlate && !resData?.reservation?.vehicle?.plate) {
        const resCode = code || reservation?.code
        if (resCode) {
          fetch(`/api/pms/reservations/${resCode}/vehicle`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              plate: cleanPlate,
              brand: cleanBrand,
              model: cleanModel,
              color: cleanColor
            })
          }).catch(() => {})
        }
      }

      if (res.ok && resData) {
        // Atualiza perfil permanente local em cache para sincronização imediata (incluindo documento e foto para próximos check-ins)
        try {
          if (typeof window !== "undefined" && selectedGuestIndex === 1) {
            const rawProfile = localStorage.getItem("corpflats_guest_profile")
            const currentProf = rawProfile ? JSON.parse(rawProfile) : {}
            saveSessionLocally({
              ...currentProf,
              id: currentProf.id || resData.guest?.guestCode || resData.reservation?.id,
              name: fullName || currentProf.name,
              email: email || currentProf.email,
              phone: phone || currentProf.phone,
              document: document || currentProf.document,
              birthDate: birthDate || currentProf.birthDate,
              address: address || currentProf.address,
              street: street || currentProf.street,
              streetNumber: streetNumber || currentProf.streetNumber,
              complement: complement || currentProf.complement,
              neighborhood: neighborhood || currentProf.neighborhood,
              city: city || currentProf.city,
              state: state || currentProf.state,
              cep: cep || currentProf.cep,
              docPhotoUrl: resData.guest?.docPhotoUrl || resData.reservation?.docPhotoUrl || docPhoto || currentProf.docPhotoUrl || null,
              photoUrl: resData.guest?.photoUrl || resData.reservation?.selfieUrl || selfiePhoto || currentProf.photoUrl || null,
              vehicle: cleanPlate ? {
                plate: cleanPlate,
                brand: cleanBrand,
                model: cleanModel,
                color: cleanColor
              } : currentProf.vehicle
            })
          }
        } catch {}
        try {
          cancelPendingTextDraft()
          const activeCode = resData.reservation?.code || code
          if (activeCode && selectedGuestIndex) {
            const cleanDraftCode = String(activeCode).trim().toUpperCase()
            sessionStorage.setItem(`cf_active_guest_${activeCode}`, String(selectedGuestIndex))
            localStorage.setItem(`cf_active_guest_${activeCode}`, String(selectedGuestIndex))
            localStorage.removeItem(`cf_precheckin_draft_${cleanDraftCode}_g${selectedGuestIndex}`)
            localStorage.removeItem(`cf_precheckin_draft_media_${cleanDraftCode}_g${selectedGuestIndex}`)
            if (fullName) localStorage.setItem("corpflats_guest_name", fullName)
          }
        } catch {}
        if (resData.fnrhDocument) {
          setGeneratedPdfInfo(resData.fnrhDocument)
        }
        if (resData.reservation) {
          setReservation(resData.reservation)
          if (Array.isArray(resData.reservation.guests) && resData.reservation.guests.length > 0) {
            setGuestList(resData.reservation.guests)
          }
        }
        if (resData.guest?.guestCode) {
          setGuestCode(resData.guest.guestCode)
        } else if (resData.reservation?.guestCode) {
          setGuestCode(resData.reservation.guestCode)
        }
        if (resData.serproPrecheckinUrl) {
          setSerproPrecheckinUrl(resData.serproPrecheckinUrl)
        }
        if (resData.checkinProvider) {
          setCheckinProvider(resData.checkinProvider)
        }
        setIsCompleted(true)
        setIsEditing(false)
        setSuccess(true)

        const targetGovUrl = resData.serproPrecheckinUrl || resolvedSerproUrl
        if (isGovTriagemMode && targetGovUrl && typeof window !== "undefined") {
          try {
            const win = window.open(targetGovUrl, "_blank")
            if (!win) {
              setTimeout(() => {
                window.location.href = targetGovUrl
              }, 1200)
            }
          } catch {}
        } else if (isReSignatureNeeded || resData.wasReSignature) {
          // Fast-track: Redireciona com confirmação de sucesso de volta ao Portal do Hóspede
          const targetCode = resData.reservation?.code || reservation?.code || code
          setTimeout(() => {
            setLocation(`/minha-reserva/${encodeURIComponent(targetCode)}?resign_success=1${selectedGuestIndex > 1 ? `&guest=${selectedGuestIndex}` : ""}`)
          }, 1500)
        }
      } else {
        const serverErrMsg = resData?.error || "Erro ao registrar check-in. Por favor, tente novamente."
        if (resData?.otpAlreadyConsumed || /c[oó]digo|otp|whatsapp/i.test(serverErrMsg)) {
          setOtpVerified(false)
          setOtpError(serverErrMsg)
          setOtpSuccessMessage(null)
          reportStepError(3, serverErrMsg, step3OtpSectionRef.current, "otp")
        } else if (/2 horas|expirou|revogado/i.test(serverErrMsg)) {
          setIsTokenClockExpired(true)
          setTokenInfo({ valid: false, message: serverErrMsg })
          reportStepError(3, serverErrMsg, step3SessionSectionRef.current, "session")
        } else {
          reportStepError(3, serverErrMsg, stepErrorBannerRef.current, "submit")
        }
      }
    } catch (err: any) {
      console.error("[Check-in Digital Error]", err)
      if (err.name === "AbortError") {
        reportStepError(
          3,
          "O envio demorou mais que o esperado devido à conexão. Por favor, toque novamente em 'Confirmar Check-in e Gerar Ficha'.",
          stepErrorBannerRef.current,
          "submit"
        )
      } else {
        reportStepError(
          3,
          err.message || "Erro de conexão ao registrar check-in. Por favor, verifique sua internet e tente novamente.",
          stepErrorBannerRef.current,
          "submit"
        )
      }
    } finally {
      clearTimeout(timeoutId)
      submittingRef.current = false
      setLoading(false)
    }
  }

  const renderAutosaveStatusBadge = () => {
    if (isCompleted || !isEditing || isReadOnlyDocument || autosaveStatus === "idle") return null
    const savedTimeTitle = lastSavedAt
      ? `Último salvamento às ${new Date(lastSavedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
      : undefined
    return (
      <span
        role="status"
        aria-live="polite"
        title={savedTimeTitle}
        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border transition-colors shrink-0 ${
          autosaveStatus === "saving"
            ? "bg-[#F4EFE7] text-[#0F3D4C] border-[#C5A059]/50"
            : autosaveStatus === "offline"
            ? "bg-amber-50 text-amber-800 border-amber-200"
            : "bg-emerald-50 text-emerald-700 border-emerald-200"
        }`}
      >
        {autosaveStatus === "saving" ? (
          <>
            <RefreshCw className="w-2.5 h-2.5 animate-spin shrink-0" />
            <span>Salvando...</span>
          </>
        ) : autosaveStatus === "offline" ? (
          <>
            <Clock className="w-2.5 h-2.5 shrink-0" />
            <span>Salvo localmente • sincronizando...</span>
          </>
        ) : (
          <>
            <Check className="w-2.5 h-2.5 shrink-0" />
            <span>Salvo no seu cadastro</span>
          </>
        )}
      </span>
    )
  }

  const isPreReservationBlocked = useMemo(() => {
    if (!reservation) return false
    const chan = String(reservation.channel || "").toLowerCase()
    const isOtaChan = chan.includes("booking") || chan.includes("airbnb") || chan.includes("b2b") || Boolean(reservation.agencyId || reservation.b2bReservationNumber)
    if (isOtaChan) return false
    const st = String(reservation.status || "").toLowerCase()
    if (st === "pre_reserva" || st === "pendente") return true
    return false
  }, [reservation])

  // ══════════════════════════════════════════════════════════════════════════════
  // MODO 0: BUSCA DE RESERVA SE NÃO HOUVER CÓDIGO
  // ══════════════════════════════════════════════════════════════════════════════
  if (!code && !reservation) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
        {/* Top Navbar (Header Clean CorpFlats) */}
        <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
            <div 
              onClick={() => setLocation("/reservar")}
              className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group min-w-0 flex-1"
              translate="no"
            >
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
              <CorpFlatsWordmark className="text-base sm:text-lg text-[#0F3D4C] group-hover:text-[#091E26] transition-colors block leading-none truncate" />
            </div>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 py-1.5 sm:py-2 px-3 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs hover:shadow-sm active:scale-95 transition-all shrink-0"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>
          </div>
        </nav>

        {/* Hero Editorial do Flat Soho (Harmonizado com Área do Hóspede) */}
        <header className="relative min-h-[195px] sm:min-h-[240px] flex items-end justify-center px-4 sm:px-8 pt-6 pb-11 sm:pb-14 text-center overflow-hidden">
          <div className="absolute inset-0 z-0">
            <PortalHeroPicture />
            <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/40 via-[#091E26]/58 to-[#091E26]/88" />
          </div>

          <div className="relative z-10 max-w-xl mx-auto space-y-2 text-white">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#091E26]/68 border border-[#C5A059]/55 backdrop-blur-sm text-[10px] font-bold uppercase tracking-[0.16em] text-[#E5C98B] max-w-full">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" aria-hidden="true" />
              <span className="leading-snug">Ficha de Hospedagem (FNRH) • Soho Residence</span>
            </div>
            <h1 className="text-[24px] sm:text-4xl font-extrabold tracking-tight drop-shadow-md text-white leading-tight">
              Check-in Digital
            </h1>
            <p className="text-xs sm:text-sm font-medium text-white/90 drop-shadow-sm">
              Localize sua reserva e confirme seus dados cadastrais para liberação do acesso
            </p>
          </div>
        </header>

        {/* Search Card */}
        <main className="max-w-lg w-full mx-auto px-3.5 sm:px-5 -mt-6 sm:-mt-7 z-20 space-y-4 pb-16 flex-1">
          <Card className="bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 shadow-xl shadow-[#091E26]/8 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center mx-auto shadow-md">
              <FileText className="w-7 h-7" aria-hidden="true" />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
                Autoatendimento • Edifício Soho
              </span>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#091E26] tracking-tight">Localizar Pré-Check-in</h2>
              <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                Informe o código da sua reserva, CPF ou WhatsApp cadastrado para iniciar seu pré-check-in digital.
              </p>
            </div>

            <search>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const q = searchCodeInput.trim()
                  if (!q) return
                  setLocation(`/pre-checkin/${encodeURIComponent(q)}`)
                }}
                className="space-y-4 text-left"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="preCheckinSearch" className="text-xs font-bold text-[#091E26]">
                    Localizador, CPF ou Telefone:
                  </Label>
                  <div className="relative">
                    <Input
                      id="preCheckinSearch"
                      name="q"
                      value={searchCodeInput}
                      onChange={(e) => setSearchCodeInput(e.target.value)}
                      placeholder="Ex: RES-211-0045, CPF ou 22997124021"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="search"
                      className="pl-10 h-12 text-xs sm:text-sm rounded-xl bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] font-bold focus-visible:ring-[#0F3D4C]"
                      autoFocus
                    />
                    <Search className="w-4 h-4 text-[#8C6D32] absolute left-3.5 top-4" aria-hidden="true" />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={!searchCodeInput.trim()}
                  className="w-full h-12 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm rounded-xl shadow-md gap-2"
                >
                  <span>Acessar Pré-Check-in</span>
                  <ArrowRight className="w-4 h-4 text-[#E5C98B]" aria-hidden="true" />
                </Button>
              </form>
            </search>

            <div className="pt-4 border-t border-[#EFEAE2] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setLocation("/reservar")}
                className="text-[#5B6673] hover:text-[#091E26] text-xs font-semibold p-0 h-auto"
              >
                ← Ir para Site de Reservas
              </Button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="text-emerald-700 hover:text-emerald-800 font-bold flex items-center gap-1.5 text-xs"
              >
                <WhatsAppIcon className="w-3.5 h-3.5" />
                <span>Falar com a Administração</span>
              </a>
            </div>
          </Card>
        </main>

        {/* Rodapé institucional CorpFlats */}
        <footer className="bg-white border-t border-[#E7E0D5] py-6 px-4 text-center text-xs text-[#5B6673] space-y-1.5 mt-auto">
          <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
            <CorpFlatsIcon className="w-6 h-6" />
            <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
            <span className="text-[#D6CCBD]">•</span>
            <span className="text-[#5B6673] font-semibold text-xs">Check-in Digital</span>
          </div>
          <p className="text-[10.5px] text-[#5B6673]/80">
            Edifício Soho Residence Service • Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ • Portaria 24 horas
          </p>
        </footer>
      </div>
    )
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // MODO 0.5: PRÉ-RESERVA AGUARDANDO PAGAMENTO (CHECK-IN DIGITAL BLOQUEADO)
  // ══════════════════════════════════════════════════════════════════════════════
  if (reservation && isPreReservationBlocked) {
    const portalPath = `/minha-reserva/${encodeURIComponent(reservation.code || code)}`
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
        <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
            <div
              onClick={() => setLocation(portalPath)}
              className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group min-w-0 flex-1"
              translate="no"
            >
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
              <CorpFlatsWordmark className="text-base sm:text-lg text-[#0F3D4C] group-hover:text-[#091E26] transition-colors block leading-none truncate" />
            </div>

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 py-1.5 sm:py-2 px-3 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs hover:shadow-sm active:scale-95 transition-all shrink-0"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>
          </div>
        </nav>

        <main className="max-w-lg w-full mx-auto px-4 py-10 sm:py-16 space-y-4 flex-1">
          <Card className="bg-white border-2 border-amber-300 rounded-[26px] p-6 sm:p-8 shadow-xl shadow-[#091E26]/8 text-center space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center mx-auto shadow-2xs">
              <AlertTriangle className="w-8 h-8" aria-hidden="true" />
            </div>

            <div className="space-y-2">
              <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-bold text-xs px-3 py-1 rounded-full">
                ⏳ Pré-Reserva • Aguardando Pagamento
              </Badge>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#091E26] tracking-tight">
                Check-in Digital Aguardando Confirmação
              </h1>
              <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                Olá, <strong className="text-[#091E26]">{reservation.guestName || "Hóspede"}</strong>! Sua reserva <strong className="text-[#091E26] font-mono">{reservation.code}</strong> encontra-se atualmente como <strong className="text-[#091E26]">Pré-Reserva</strong>.
              </p>
              <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                O preenchimento do <strong className="text-[#091E26]">Check-in Digital (FNRH)</strong> e o envio da autorização de entrada para a <strong className="text-[#091E26]">recepção/portaria 24h</strong> são liberados automaticamente assim que o pagamento for confirmado.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-left text-xs text-amber-950 space-y-1.5">
              <span className="font-bold block">Como confirmar sua reserva agora:</span>
              <p className="leading-relaxed text-amber-900">
                Acesse o Portal da sua Reserva abaixo para concluir o pagamento via <strong>PIX com baixa imediata</strong> ou <strong>Cartão de Crédito</strong>. Assim que quitada, o check-in digital será desbloqueado na mesma hora!
              </p>
            </div>

            <div className="space-y-2.5 pt-1">
              <Button
                type="button"
                onClick={() => setLocation(portalPath)}
                className="w-full h-12 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm rounded-xl shadow-md gap-2"
              >
                <span>Ir para Minha Reserva & Efetuar Pagamento</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Button>

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="w-full h-11 rounded-xl border border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <WhatsAppIcon className="w-4 h-4 text-emerald-600" />
                <span>Já paguei / Falar com o Atendimento</span>
              </a>
            </div>
          </Card>
        </main>

        {/* Rodapé institucional CorpFlats */}
        <footer className="bg-white border-t border-[#E7E0D5] py-6 px-4 text-center text-xs text-[#5B6673] space-y-1.5 mt-auto">
          <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
            <CorpFlatsIcon className="w-6 h-6" />
            <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
            <span className="text-[#D6CCBD]">•</span>
            <span className="text-[#5B6673] font-semibold text-xs">Check-in Digital</span>
          </div>
          <p className="text-[10.5px] text-[#5B6673]/80">
            Edifício Soho Residence Service • Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ • Portaria 24 horas
          </p>
        </footer>
      </div>
    )
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // MODO 1: FICHA DIGITAL DE HOSPEDAGEM (FNHR) CONCLUÍDA & CERTIFICADA
  // ══════════════════════════════════════════════════════════════════════════════
  if (isCompleted && !isEditing) {
    const isCurrentTitular = selectedGuestIndex === 1
    const currentGuestRecord = guestList.find((g: any) => Number(g.index) === Number(selectedGuestIndex)) || guestList[selectedGuestIndex - 1] || (isCurrentTitular ? guestList[0] : {}) || {}
    const targetUuid = generatedPdfInfo?.documentUuid || currentGuestRecord?.fnrhDocumentUuid || (isCurrentTitular ? reservation?.fnrhDocumentUuid : "")
    const resCodeParam = encodeURIComponent(reservation?.code || code || "")

    let targetViewUrl = generatedPdfInfo?.fileUrl || currentGuestRecord?.fnrhPdfUrl || (isCurrentTitular ? reservation?.fnrhPdfUrl : "") || ""
    if (targetViewUrl) {
      if (!targetViewUrl.includes("code=")) {
        targetViewUrl += (targetViewUrl.includes("?") ? "&" : "?") + `code=${resCodeParam}`
      }
    } else if (targetUuid) {
      targetViewUrl = `/api/pms/fnrh/${targetUuid}/view?code=${resCodeParam}`
    }

    let targetDownloadUrl = generatedPdfInfo?.downloadUrl || currentGuestRecord?.fnrhDownloadUrl || (isCurrentTitular ? reservation?.fnrhDownloadUrl : "") || ""
    if (targetDownloadUrl) {
      if (!targetDownloadUrl.includes("code=")) {
        targetDownloadUrl += (targetDownloadUrl.includes("?") ? "&" : "?") + `code=${resCodeParam}`
      }
    } else if (targetUuid) {
      targetDownloadUrl = `/api/pms/fnrh/${targetUuid}/download?code=${resCodeParam}`
    } else if (targetViewUrl) {
      targetDownloadUrl = targetViewUrl.replace("/view", "/download")
    }

    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
        {/* Top Navigation Bar (Header Clean CorpFlats) */}
        <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full print:hidden">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
            <div 
              onClick={navigateToPortal}
              className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group min-w-0 flex-1"
            >
              <span translate="no" className="shrink-0">
                <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
              </span>
              <div className="min-w-0">
                <span translate="no" className="block">
                  <CorpFlatsWordmark className="text-sm sm:text-base md:text-lg text-[#0F3D4C] group-hover:text-[#091E26] transition-colors block leading-none truncate" />
                </span>
                <span className="text-[10.5px] sm:text-[11px] text-[#5B6673] font-medium block mt-0.5 leading-tight truncate">
                  Check-in Digital Registrado • <strong className="whitespace-nowrap font-mono font-bold text-[#091E26]">Flat {reservation?.flatNumber}</strong>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {reservation?.code && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={navigateToPortal}
                  className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-colors shrink-0"
                  aria-label="Voltar para o Portal do Hóspede"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Portal do Hóspede</span>
                </Button>
              )}

              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs hover:shadow-sm active:scale-95 transition-all shrink-0"
              >
                <WhatsAppIcon className="w-4 h-4 shrink-0" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>
        </nav>

        {/* Hero Editorial do Flat Soho (Harmonizado com Área do Hóspede) */}
        <header className="relative min-h-[195px] sm:min-h-[240px] flex items-end justify-center px-4 sm:px-8 pt-6 pb-11 sm:pb-14 text-center overflow-hidden print:hidden">
          <div className="absolute inset-0 z-0">
            <PortalHeroPicture />
            <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/40 via-[#091E26]/58 to-[#091E26]/88" />
          </div>

          <div className="relative z-10 max-w-2xl mx-auto space-y-2 text-white">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#091E26]/78 backdrop-blur-sm border border-emerald-400/55 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-200 max-w-full">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
              <span className="leading-snug">Check-in Digital Concluído & Autenticado</span>
            </div>
            <h1 className="text-[24px] sm:text-4xl font-extrabold tracking-tight drop-shadow-md text-white leading-tight">
              Ficha de Hospedagem <span className="whitespace-nowrap">(FNRH)</span>
            </h1>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
              {reservation?.flatNumber && (
                <span className="px-2.5 py-1 rounded-full bg-[#091E26]/80 border border-[#C5A059]/60 text-[#E5C98B] text-[11px] font-extrabold">
                  Flat {reservation.flatNumber}
                </span>
              )}
              <span className="px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 text-white text-[11px] font-semibold">
                Edifício Soho Residence Service
              </span>
            </div>
          </div>
        </header>

        {/* Main Certificate Container */}
        <main className="max-w-3xl w-full mx-auto px-3.5 sm:px-5 -mt-6 sm:-mt-7 z-20 space-y-4 sm:space-y-5 pb-16 flex-1">
          {isGovTriagemMode && resolvedSerproUrl && (
            <div className="p-4 sm:p-5 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-emerald-900 text-white rounded-[22px] border border-[#C5A059]/55 shadow-lg space-y-3 print:hidden">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="space-y-1">
                  <Badge className="bg-emerald-400/20 text-emerald-200 border border-emerald-400/40 text-[10px] font-bold">
                    ✓ Etapa 1 Concluída (Portaria Soho & Garagem)
                  </Badge>
                  <h3 className="text-sm sm:text-base font-extrabold text-white">
                    Etapa 2 Obrigatória: Finalizar FNRH Digital no Portal Gov.br
                  </h3>
                  <p className="text-xs text-slate-200/90 leading-relaxed">
                    Seus dados de acesso ao condomínio e veículo já foram liberados para a recepção. Agora clique abaixo para assinar a Ficha Oficial do Ministério do Turismo com sua conta Gov.br:
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={() => window.open(resolvedSerproUrl, "_blank")}
                  className="w-full sm:w-auto bg-[#C5A059] hover:bg-[#b58e45] text-[#091E26] font-extrabold text-xs sm:text-sm h-11 px-5 rounded-xl shadow-md gap-2 shrink-0"
                >
                  <ShieldCheck className="w-4 h-4 text-[#091E26] shrink-0" />
                  <span>Acessar FNRH Oficial no Gov.br</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </Button>
              </div>
            </div>
          )}

          {/* Top Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white border border-[#E7E0D5] p-3.5 sm:p-4 rounded-[22px] shadow-sm shadow-[#091E26]/5 print:hidden">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <Badge className="bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold py-1 px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 shadow-none">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Documento Registrado</span>
              </Badge>
              {(guestCode || reservation?.guestCode) && (
                <Badge className="bg-[#F4EFE7] text-[#0F3D4C] border border-[#C5A059]/50 text-xs font-mono font-bold py-1 px-2.5 rounded-full flex items-center gap-1 shadow-none">
                  <Award className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>{guestCode || reservation?.guestCode}</span>
                </Badge>
              )}
              {isReadOnlyDocument && (
                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-xs font-bold py-1 px-2.5 sm:px-3 rounded-full flex items-center gap-1.5 shadow-xs whitespace-normal h-auto">
                  <Lock className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>Documento Oficial Imutável</span>
                </Badge>
              )}
              <span className="text-xs text-[#5B6673] font-medium hidden sm:inline">
                Reserva <strong className="text-[#091E26] font-mono">#{reservation?.code || code}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-stretch gap-2 w-full sm:w-auto">
              {targetDownloadUrl && (
                <Button
                  size="sm"
                  onClick={() => window.open(targetDownloadUrl, "_blank")}
                  className="flex-1 basis-[130px] sm:basis-auto sm:flex-initial h-auto min-h-9 py-2 px-3.5 whitespace-normal text-center leading-tight text-xs bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold gap-1.5 rounded-xl shadow-xs"
                >
                  <Download className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                  <span>Baixar PDF Assinado</span>
                </Button>
              )}

              {targetUuid && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(`/verificar-ficha/${targetUuid}`, "_blank")}
                  className="flex-1 basis-[130px] sm:basis-auto sm:flex-initial h-auto min-h-9 py-2 px-3 whitespace-normal text-center leading-tight text-xs bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/55 hover:bg-[#F4EFE7] font-bold gap-1.5 rounded-xl shadow-2xs"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>Selo de Autenticidade (QR Code)</span>
                </Button>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={() => window.print()}
                className="flex-1 basis-[110px] sm:basis-auto sm:flex-initial h-auto min-h-9 py-2 px-3 text-xs bg-white border-[#E7E0D5] hover:bg-[#FAF7F2] hover:border-[#C5A059] text-[#0F3D4C] font-bold gap-1.5 rounded-xl shadow-2xs"
              >
                <Printer className="w-3.5 h-3.5 text-[#5B6673] shrink-0" />
                <span>Imprimir</span>
              </Button>

              {!isReadOnlyDocument && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditing(true)}
                  className="flex-1 basis-[120px] sm:basis-auto sm:flex-initial h-auto min-h-9 py-2 px-3 whitespace-normal text-center leading-tight text-xs bg-amber-50/75 border-amber-200 hover:bg-amber-100/80 text-amber-900 font-bold gap-1.5 rounded-xl shadow-2xs"
                >
                  <Edit3 className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>Editar Dados</span>
                </Button>
              )}

              <Button
                size="sm"
                onClick={() => {
                  const phoneClean = (phone || reservation?.guestPhone || "").replace(/\D/g, "")
                  const url = window.location.href
                  const msg = encodeURIComponent(
                    `Olá, ${fullName}! 🏨 Sua Ficha Digital de Hospedagem do Apt ${reservation?.flatNumber} está confirmada e assinada:\n${url}`
                  )
                  window.open(phoneClean ? `https://wa.me/55${phoneClean}?text=${msg}` : `https://wa.me/?text=${msg}`, "_blank")
                }}
                className="flex-1 basis-[130px] sm:basis-auto sm:flex-initial h-auto min-h-9 py-2 px-3 whitespace-normal text-center leading-tight text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5 rounded-xl shadow-xs"
              >
                <WhatsAppIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Compartilhar WhatsApp</span>
              </Button>
            </div>
          </div>

          {/* Multi-Guest Selector (se houver mais de 1 pessoa) */}
          {guestList.length > 1 && (
            <div className="bg-white border border-[#E7E0D5] rounded-[22px] p-3.5 sm:p-4 shadow-sm shadow-[#091E26]/5 space-y-2.5 print:hidden">
              <span className="text-[10.5px] uppercase font-extrabold text-[#8C6D32] block tracking-[0.12em]">
                Hóspedes Cadastrados na Reserva ({guestList.length} Pessoas):
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {guestList.map((g: any) => {
                  const isCurrent = selectedGuestIndex === g.index
                  const gNeedsReSign = Boolean(g.needsReSignature)
                  const gDone = !gNeedsReSign && Boolean(g.hasCompletedCheckin)
                  return (
                    <button
                      key={g.index}
                      type="button"
                      onClick={() => handleSwitchGuest(g.index)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all text-left flex items-center justify-between gap-2 border cursor-pointer min-w-0 ${
                        isCurrent
                          ? "bg-[#091E26] text-white border-[#091E26] ring-1 ring-[#C5A059]/50 shadow-sm"
                          : gNeedsReSign
                          ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                          : gDone
                          ? "bg-emerald-50/75 border-emerald-200 text-emerald-900 hover:bg-emerald-100/75"
                          : "bg-[#FAF7F2] border-[#E7E0D5] text-[#091E26] hover:bg-[#F4EFE7] hover:border-[#C5A059]/60"
                      }`}
                    >
                      <span className="break-words leading-tight min-w-0">{g.name || `Hóspede ${g.index}`}</span>
                      {gNeedsReSign ? (
                        <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 ml-1 ${
                          isCurrent ? "bg-amber-400 text-amber-950 font-black" : "bg-amber-100 text-amber-900 border border-amber-300"
                        }`}>
                          ⚠️ Re-assinar
                        </span>
                      ) : gDone ? (
                        <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 ml-1 ${
                          isCurrent ? "bg-emerald-500/25 text-emerald-100 border border-emerald-400/30" : "bg-emerald-100 text-emerald-800"
                        }`}>
                          ✓ Assinado
                        </span>
                      ) : (
                        <span className={`text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ml-1 ${
                          isCurrent ? "bg-white/12 text-[#E5C98B] border border-[#C5A059]/35" : "bg-white border border-[#E7E0D5] text-[#5B6673]"
                        }`}>
                          Pendente
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              {guestList.some((g: any) => Boolean(g.needsReSignature)) && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-1.5 print:hidden animate-in fade-in">
                  <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Reserva Atualizada • Assinatura de Acompanhante Pendente</span>
                  </span>
                  <p className="text-xs text-amber-900 leading-snug">
                    Esta ficha já foi assinada. Para liberação na portaria, o(s) acompanhante(s) abaixo ainda precisa(m) assinar a declaração atualizada:
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {guestList.filter((g: any) => Boolean(g.needsReSignature)).map((pg: any) => (
                      <Button
                        key={pg.index}
                        type="button"
                        size="sm"
                        onClick={() => handleSwitchGuest(pg.index)}
                        className="w-full sm:w-auto max-w-full whitespace-normal h-auto min-h-9 py-2 px-3 text-left leading-snug bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs gap-1.5 rounded-xl shadow-xs cursor-pointer"
                      >
                        <PenTool className="w-3.5 h-3.5 shrink-0" />
                        <span className="break-words">Assinar por {pg.name || `Hóspede ${pg.index}`}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {!guestList.some((g: any) => Boolean(g.needsReSignature)) && guestList.some((g: any) => !g.hasCompletedCheckin) && (
                <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#C5A059]/50 space-y-1.5 print:hidden animate-in fade-in">
                  <span className="text-xs font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>O seu check-in já está concluído e assinado!</span>
                  </span>
                  <p className="text-xs text-[#5B6673] leading-snug">
                    Caso deseje preencher agora os dados do(s) acompanhante(s) pendente(s), selecione abaixo:
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {guestList.filter((g: any) => !g.hasCompletedCheckin).map((pg: any) => (
                      <Button
                        key={pg.index}
                        type="button"
                        size="sm"
                        onClick={() => handleSwitchGuest(pg.index)}
                        className="w-full sm:w-auto max-w-full whitespace-normal h-auto min-h-9 py-2 px-3.5 text-left leading-snug bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold text-xs gap-1.5 rounded-xl shadow-xs cursor-pointer"
                      >
                        <User className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                        <span className="break-words">Preencher Check-in de {pg.name || `Hóspede ${pg.index}`}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Visualizador Oficial do PDF da Ficha Assinada */}
          {targetViewUrl && (
            <Card className="bg-white border border-[#E7E0D5] text-[#091E26] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE2] pb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center font-black text-xs shadow-xs shrink-0">
                    PDF
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight leading-tight">
                      Ficha de Hospedagem <span className="whitespace-nowrap">(Check-in Digital)</span>
                    </h2>
                    <span className="text-[10.5px] text-emerald-700 font-bold uppercase tracking-[0.1em] block">
                      Documento Oficial Registrado • Studio Flat {reservation?.flatNumber}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <Button
                    size="sm"
                    onClick={() => window.open(targetDownloadUrl, "_blank")}
                    className="flex-1 sm:flex-initial h-9 text-xs bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold gap-1.5 rounded-xl shadow-xs"
                  >
                    <Download className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                    <span>Baixar PDF</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => window.open(targetViewUrl, "_blank")}
                    className="flex-1 sm:flex-initial h-9 text-xs bg-[#FAF7F2] border-[#E7E0D5] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold gap-1.5 rounded-xl shadow-2xs"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                    <span>Nova Aba</span>
                  </Button>
                </div>
              </div>

              {/* Preview do PDF renderizado via PDF.js (iframe de PDF não funciona em navegadores mobile) */}
              <PdfPreview url={targetViewUrl} title="Ficha de Hospedagem (Check-in Digital)" />

              <div className="text-center pt-2 text-[11px] text-[#5B6673] border-t border-[#EFEAE2]">
                {brandName} • Edifício Soho Residence Service • Centro, Campos dos Goytacazes - RJ
              </div>
            </Card>
          )}

          {/* Resumo Cadastral */}
          <details className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-7 shadow-sm shadow-[#091E26]/5 space-y-6 text-[#091E26] group" open={!targetViewUrl}>
            <summary className="font-extrabold text-[#091E26] cursor-pointer list-none flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EFEAE2]">
              <span className="flex items-center gap-2 text-sm sm:text-base">
                <FileText className="w-4 h-4 text-[#C5A059] shrink-0" />
                <span>Resumo dos Dados Cadastrais Digitados</span>
              </span>
              <span className="text-xs text-[#0F3D4C] font-bold bg-[#FAF7F2] border border-[#E7E0D5] px-2.5 py-1 rounded-lg">
                {targetViewUrl ? "Alternar Visualização" : "Dados Registrados"}
              </span>
            </summary>
            <div className="mt-4 space-y-6">
            {/* Cabeçalho da Ficha */}
            <div className="border-b border-[#EFEAE2] pb-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span translate="no" className="shrink-0">
                    <CorpFlatsIcon className="w-11 h-11" />
                  </span>
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight leading-tight">
                      Ficha Nacional de Registro de Hóspedes (FNHR)
                    </h2>
                    <span className="text-[10.5px] text-[#8C6D32] font-bold uppercase tracking-[0.12em] block">
                      {brandName} • Edifício Soho Residence Service
                    </span>
                  </div>
                </div>

                <Badge className="bg-emerald-50 hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold py-1 px-3 rounded-full flex items-center gap-1.5 shadow-none">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Check-in Digital Concluído</span>
                </Badge>
              </div>

              <div className="flex flex-wrap items-center justify-between text-xs text-[#5B6673] pt-2 border-t border-[#EFEAE2] gap-y-1 gap-x-3">
                <span>Apartamento: <strong className="text-[#091E26] font-bold">Studio Flat {reservation?.flatNumber}</strong></span>
                <span>Localizador: <strong className="text-[#0F3D4C] font-mono font-bold">{reservation?.code || code}</strong></span>
                {(guestCode || reservation?.guestCode) && (
                  <span>Cadastro CorpFlats: <strong className="text-emerald-700 font-mono font-bold">{guestCode || reservation?.guestCode}</strong></span>
                )}
                {completedTimestamp && (
                  <span>Registro: <strong className="text-[#091E26]">{new Date(completedTimestamp).toLocaleString("pt-BR")}</strong></span>
                )}
              </div>
            </div>

            {/* 1. Dados Pessoais do Hóspede */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#091E26] uppercase tracking-[0.1em]">
                <User className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>1. Dados de Identificação do Hóspede</span>
              </div>
              <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Nome Completo</span>
                  <span className="font-bold text-[#091E26] text-sm">{fullName || "Não informado"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">CPF / Documento</span>
                  <span className="font-semibold text-[#091E26] font-mono">{document || "Não informado"}</span>
                </div>
                {(guestCode || reservation?.guestCode) && (
                  <div>
                    <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Código do Hóspede</span>
                    <span className="font-bold text-[#0F3D4C] font-mono text-sm">{guestCode || reservation?.guestCode}</span>
                  </div>
                )}
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">WhatsApp / Telefone</span>
                  <span className="font-semibold text-[#091E26]">{phone || "Não informado"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">E-mail</span>
                  <span className="font-medium text-[#1E293B] truncate block">{email || "Não informado"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Data de Nascimento</span>
                  <span className="font-medium text-[#1E293B]">{toDisplayDate(birthDate) || "Não informada"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Gênero</span>
                  <span className="font-medium text-[#1E293B] capitalize">{gender || "Não informado"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">CEP</span>
                  <span className="font-semibold text-[#091E26] font-mono">{cep ? formatCep(cep) : "Não informado"}</span>
                </div>
                <div className="sm:col-span-3 pt-2 border-t border-[#E7E0D5]">
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Endereço Residencial</span>
                  <span className="font-medium text-[#091E26]">
                    {(() => {
                      const cleanCity = String(city || "").replace(/\s*\/\s*[A-Za-z]{2}\s*$/, "").trim()
                      const cleanState = String(state || "RJ").trim().toUpperCase()
                      const formattedCep = cep ? formatCep(cep) : ""
                      if (!address) return `Campos dos Goytacazes - RJ${formattedCep ? ` • CEP ${formattedCep}` : ""}`
                      return `${address}${cleanCity ? ` • ${cleanCity} - ${cleanState}` : ""}${formattedCep ? ` • CEP ${formattedCep}` : ""}`
                    })()}
                  </span>
                </div>
              </div>
            </div>

            {/* 2. Dados da Estadia & Acomodação */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#091E26] uppercase tracking-[0.1em]">
                <Calendar className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>2. Dados da Hospedagem & Período</span>
              </div>
              <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Data de Check-in</span>
                  <span className="font-bold text-[#091E26]">{toDisplayDate(reservation?.checkinDate) || "-"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Data de Check-out</span>
                  <span className="font-bold text-[#091E26]">{toDisplayDate(reservation?.checkoutDate) || "-"}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Canal de Origem</span>
                  <span className="font-bold text-[#0F3D4C]">{formatChannelName(reservation?.channel)}</span>
                </div>
                <div>
                  <span className="text-[#8C6D32] block text-[10px] uppercase font-extrabold tracking-wider">Motivo da Viagem</span>
                  <span className="font-medium text-[#1E293B] capitalize">{travelReason || "Lazer / Turismo"}</span>
                </div>
              </div>
            </div>

            {/* 3. Veículo & Garagem Soho (se cadastrado) */}
            {vehiclePlate && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#091E26] uppercase tracking-[0.1em]">
                  <Car className="w-3.5 h-3.5 text-[#C5A059]" />
                  <span>3. Veículo Cadastrado para Garagem</span>
                </div>
                <div className="p-4 bg-[#0F3D4C]/[0.04] rounded-2xl border border-[#0F3D4C]/20 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    <div className="px-3 py-1.5 bg-white border-2 border-[#091E26] rounded-lg text-center font-mono shadow-xs">
                      <span className="text-[8px] block text-[#0F3D4C] font-bold uppercase leading-none">BRASIL</span>
                      <span className="text-sm font-black text-[#091E26] tracking-widest leading-none">{vehiclePlate}</span>
                    </div>
                    <div>
                      <span className="font-bold text-[#091E26] block">{vehicleBrand} {vehicleModel}</span>
                      <span className="text-[11px] text-[#5B6673]">
                        {vehicleColor ? `Cor: ${vehicleColor} • ` : ""}Estacionamento Rotativo no Soho (Gratuito)
                      </span>
                    </div>
                  </div>
                  <Badge className="bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold rounded-full">
                    ✓ Garagem Autorizada na Portaria
                  </Badge>
                </div>
              </div>
            )}

            {/* 4. Documentos & Biometria Anexados */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-extrabold text-[#091E26] uppercase tracking-[0.1em]">
                <div className="flex items-center gap-2">
                  <Camera className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                  <span>4. Documentação & Biometria Facial</span>
                </div>
                <span className="text-[11px] text-[#5B6673] font-normal normal-case tracking-normal">Toque na foto para ampliar</span>
              </div>

              {/* Aviso de Menor de Idade se aplicável */}
              {minorKinship && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-rose-900 space-y-0.5">
                    <span className="font-bold block">
                      Hóspede Menor de Idade • ECA (Lei Federal nº 8.069/1990)
                    </span>
                    <p className="text-rose-700 text-[11px] leading-relaxed">
                      Parentesco declarado: <strong>
                        {minorKinship === "filho" ? "Filho(a) do responsável acompanhante" : minorKinship === "neto" ? "Neto(a)" : minorKinship === "sobrinho" ? "Sobrinho(a)" : minorKinship === "irmao" ? "Irmão / Irmã" : "Acompanhante Autorizado"}
                      </strong>
                      {minorAuthDocPhoto ? " • Autorização de Cartório Anexada com Sucesso" : minorKinship === "filho" ? " • Acompanhado diretamente pelos pais" : ""}
                    </p>
                  </div>
                </div>
              )}

              <div className={`grid grid-cols-1 ${minorAuthDocPhoto ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3`}>
                {/* Selfie do Hóspede */}
                <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-extrabold tracking-wider text-[#8C6D32]">Selfie com Documento</span>
                    {selfiePhoto && (
                      <span className="text-[10px] text-[#0F3D4C] font-bold flex items-center gap-0.5">
                        <ZoomIn className="w-3 h-3" /> Ampliar
                      </span>
                    )}
                  </div>
                  <div
                    onClick={() => {
                      if (selfiePhoto) setZoomedPhoto({ url: selfiePhoto, title: `Selfie com Documento - ${fullName}` })
                    }}
                    className={`h-40 bg-white rounded-xl border border-[#E7E0D5] flex items-center justify-center overflow-hidden relative group shadow-2xs ${
                      selfiePhoto ? "cursor-pointer hover:border-[#C5A059]" : ""
                    }`}
                  >
                    {selfiePhoto ? (
                      <>
                        <img src={selfiePhoto} alt="Selfie" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                        <div className="absolute inset-0 bg-[#091E26]/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs font-bold gap-1 transition-opacity">
                          <ZoomIn className="w-4 h-4 text-[#E5C98B]" /> <span>Ampliar Foto</span>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-[#5B6673]">Selfie não anexada</span>
                    )}
                  </div>
                </div>

                {/* Foto do Documento */}
                <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-extrabold tracking-wider text-[#8C6D32]">Foto do Documento (RG / CNH)</span>
                    {docPhoto && (
                      <span className="text-[10px] text-[#0F3D4C] font-bold flex items-center gap-0.5">
                        <ZoomIn className="w-3 h-3" /> Ampliar
                      </span>
                    )}
                  </div>
                  <div
                    onClick={() => {
                      if (docPhoto) setZoomedPhoto({ url: docPhoto, title: `Documento de Identidade - ${fullName}` })
                    }}
                    className={`h-40 bg-white rounded-xl border border-[#E7E0D5] flex items-center justify-center overflow-hidden relative group shadow-2xs ${
                      docPhoto ? "cursor-pointer hover:border-[#C5A059]" : ""
                    }`}
                  >
                    {docPhoto ? (
                      <>
                        <img src={docPhoto} alt="Documento" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                        <div className="absolute inset-0 bg-[#091E26]/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs font-bold gap-1 transition-opacity">
                          <ZoomIn className="w-4 h-4 text-[#E5C98B]" /> <span>Ampliar Foto</span>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-[#5B6673]">Documento não anexado</span>
                    )}
                  </div>
                </div>

                {/* Foto da Autorização de Cartório (se houver) */}
                {minorAuthDocPhoto && (
                  <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-rose-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase font-bold text-rose-800">Autorização Cartório (ECA)</span>
                      <span className="text-[10px] text-rose-600 font-bold flex items-center gap-0.5">
                        <ZoomIn className="w-3 h-3" /> Ampliar
                      </span>
                    </div>
                    <div
                      onClick={() => {
                        setZoomedPhoto({ url: minorAuthDocPhoto, title: `Autorização em Cartório - ${fullName}` })
                      }}
                      className="h-40 bg-white rounded-xl border border-rose-200 flex items-center justify-center overflow-hidden relative group shadow-2xs cursor-pointer hover:border-rose-400"
                    >
                      <img src={minorAuthDocPhoto} alt="Autorização em Cartório" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      <div className="absolute inset-0 bg-[#091E26]/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs font-bold gap-1 transition-opacity">
                        <ZoomIn className="w-4 h-4 text-[#E5C98B]" /> <span>Ampliar Foto</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 5. Assinatura Digital & Termo de Aceite */}
            <div className="space-y-2 pt-2 border-t border-[#EFEAE2]">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#091E26] uppercase tracking-[0.1em]">
                <PenTool className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>5. Assinatura Digital & Termos Aceitos</span>
              </div>
              <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-3">
                {signatureData ? (
                  <div 
                    onClick={() => setZoomedPhoto({ url: signatureData, title: `Assinatura Digital - ${fullName}` })}
                    className="bg-white rounded-xl p-2 h-28 flex items-center justify-center overflow-hidden cursor-pointer hover:border-[#C5A059] transition-colors relative group border border-[#E7E0D5] shadow-2xs"
                  >
                    <img src={signatureData} alt="Assinatura Digital" className="max-h-full object-contain" />
                    <div className="absolute top-1.5 right-2 text-[9px] bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 px-2 py-0.5 rounded-full font-bold shadow-xs">
                      ✓ Assinado Eletronicamente
                    </div>
                  </div>
                ) : (
                  <div className="h-20 bg-white rounded-xl border border-[#E7E0D5] flex items-center justify-center text-[#5B6673] text-xs">
                    Assinatura não registrada
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#1E293B]">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Regras do Imóvel & Conveniência Aceitas</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Contrato de Locação por Temporada Aceito</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Ban className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Flats 100% Não Fumantes (Ciente da Multa)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                    <span>Dados protegidos conforme LGPD (Lei 13.709)</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Rodapé Oficial da Ficha */}
            <div className="text-center pt-3 text-[11px] text-[#5B6673] border-t border-[#EFEAE2]">
              {brandName} • Edifício Soho Residence Service • Centro, Campos dos Goytacazes - RJ
            </div>
            </div>
          </details>
        </main>

        {/* Rodapé institucional CorpFlats */}
        <footer className="bg-white border-t border-[#E7E0D5] py-6 px-4 text-center text-xs text-[#5B6673] space-y-1.5 mt-auto print:hidden">
          <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
            <CorpFlatsIcon className="w-6 h-6" />
            <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
            <span className="text-[#D6CCBD]">•</span>
            <span className="text-[#5B6673] font-semibold text-xs">Check-in Digital</span>
          </div>
          <p className="text-[10.5px] text-[#5B6673]/80">
            Edifício Soho Residence Service • Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ • Portaria 24 horas
          </p>
        </footer>

        {/* Modal: Lightbox Zoom de Fotos */}
        <Dialog open={Boolean(zoomedPhoto)} onOpenChange={(open) => !open && setZoomedPhoto(null)}>
          <DialogContent className="sm:max-w-2xl max-h-[92vh] p-4 sm:p-5 bg-white border border-[#E7E0D5] text-[#091E26] flex flex-col justify-between rounded-[26px] shadow-2xl">
            <DialogHeader className="pb-2 border-b border-[#EFEAE2]">
              <DialogTitle className="flex items-center gap-2 text-sm font-extrabold text-[#091E26]">
                <Eye className="w-4 h-4 text-[#C5A059]" />
                <span>{zoomedPhoto?.title || "Visualização da Foto"}</span>
              </DialogTitle>
            </DialogHeader>

            {zoomedPhoto?.url && (
              <div className="flex-1 flex items-center justify-center p-2 min-h-[300px] max-h-[65vh] overflow-hidden bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5]">
                <img 
                  src={zoomedPhoto.url} 
                  alt="Foto Ampliada" 
                  className="max-w-full max-h-[60vh] object-contain rounded-xl shadow-md border border-[#E7E0D5]" 
                />
              </div>
            )}

            <DialogFooter className="gap-2 sm:justify-between flex-row pt-2 border-t border-[#EFEAE2]">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (zoomedPhoto?.url) window.open(zoomedPhoto.url, "_blank")
                }}
                className="text-xs bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] border-[#E7E0D5] hover:border-[#C5A059] font-bold gap-1.5 rounded-xl"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>Abrir Original</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setZoomedPhoto(null)}
                className="text-xs bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-extrabold rounded-xl px-4"
              >
                Fechar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // MODO 2: FORMULÁRIO DE PREENCHIMENTO PASSO-A-PASSO (PASSOS 1 A 3)
  // ══════════════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
      {/* Top Navigation Bar (Header Clean CorpFlats) */}
      <nav className="sticky top-0 z-40 bg-white/94 backdrop-blur-md border-b border-[#E7E0D5] px-3.5 sm:px-8 py-2.5 sm:py-3 shadow-2xs w-full max-w-full">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div 
            onClick={navigateToPortal}
            className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group min-w-0 flex-1"
          >
            <span translate="no" className="shrink-0">
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
            </span>
            <div className="min-w-0">
              <span translate="no" className="block">
                <CorpFlatsWordmark className="text-sm sm:text-base md:text-lg text-[#0F3D4C] group-hover:text-[#091E26] transition-colors block leading-none truncate" />
              </span>
              <span className="text-[10.5px] sm:text-[11px] text-[#5B6673] font-medium block mt-0.5 leading-tight truncate">
                {reservation?.flatNumber ? (
                  <>
                    <strong className="font-mono font-bold text-[#091E26] whitespace-nowrap">Flat {reservation.flatNumber}</strong> • <span className="whitespace-nowrap">Pré-Check-in Digital</span>
                  </>
                ) : (
                  "Pré-Check-in Digital"
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {reservation?.code && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={navigateToPortal}
                className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border-[#E7E0D5] bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] text-[#0F3D4C] font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-colors shrink-0"
                aria-label="Voltar para o Portal do Hóspede"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Portal do Hóspede</span>
              </Button>
            )}

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs hover:shadow-sm active:scale-95 transition-all shrink-0"
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>
      </nav>

      {/* Hero Editorial do Flat Soho (Harmonizado com Área do Hóspede) */}
      <header className="relative min-h-[205px] sm:min-h-[250px] flex items-end justify-center px-4 sm:px-8 pt-6 pb-11 sm:pb-14 text-center overflow-hidden">
        <div className="absolute inset-0 z-0">
          <PortalHeroPicture />
          <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/40 via-[#091E26]/58 to-[#091E26]/88" />
        </div>

        <div className="relative z-10 max-w-2xl mx-auto space-y-2 text-white">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#091E26]/68 border border-[#C5A059]/55 backdrop-blur-sm text-[10px] font-bold uppercase tracking-[0.16em] text-[#E5C98B] max-w-full">
            <ShieldCheck className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" aria-hidden="true" />
            <span className="leading-snug">Ficha de Hospedagem (FNRH)</span>
          </div>
          <h1 className="text-[24px] sm:text-4xl font-extrabold tracking-tight drop-shadow-md text-white leading-tight">
            Check-in Digital
          </h1>
          <p className="text-xs sm:text-sm font-medium text-white/90 drop-shadow-sm max-w-lg mx-auto">
            Confirme seus dados cadastrais e assine para liberação do acesso
          </p>
          {reservation?.flatNumber && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
              <span className="px-2.5 py-1 rounded-full bg-[#091E26]/80 border border-[#C5A059]/60 text-[#E5C98B] text-[11px] font-extrabold">
                Flat {reservation.flatNumber}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs border border-white/20 text-white text-[11px] font-semibold">
                Edifício Soho Residence • Campos - RJ
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Main Form Container */}
      <main className="max-w-3xl w-full mx-auto px-3.5 sm:px-5 -mt-6 sm:-mt-7 z-20 space-y-4 sm:space-y-5 pb-16 flex-1">
        
        {/* Card de Identificação da Estada */}
        {reservation && (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8C6D32] block">
                  Resumo da Hospedagem
                </span>
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#091E26] tracking-tight">
                  Olá, {(fullName || reservation?.guestName || "Hóspede").trim().split(" ")[0]}!
                </h2>
              </div>

              {isCompleted && isEditing && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditing(false)}
                  className="text-xs border-[#E7E0D5] bg-[#FAF7F2] text-[#0F3D4C] hover:bg-[#F4EFE7] hover:border-[#C5A059] font-bold rounded-xl"
                >
                  ✕ Voltar à Ficha Concluída
                </Button>
              )}
            </div>

            {/* Dados da Reserva (Somente Leitura) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-0.5">
              <div className="bg-[#FAF7F2] border border-[#E7E0D5] p-3 rounded-2xl">
                <span className="text-[10px] font-extrabold text-[#8C6D32] uppercase tracking-[0.12em] block">Acomodação</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#091E26] block mt-0.5">Flat {reservation.flatNumber || reservation.flatId}</span>
                <span className="text-[10px] text-[#0F3D4C] font-semibold block mt-0.5">
                  {(() => {
                    if ((reservation as any)?.bedConfigLabel) return String((reservation as any).bedConfigLabel)
                    const pref = String((reservation as any)?.bedPreference || "").toLowerCase()
                    const bt = String((reservation as any)?.bedType || "").toLowerCase()
                    const isTwin = Boolean((reservation as any)?.twoSingleBeds || (reservation as any)?.twinBeds || pref.includes("solteiro") || pref === "two_single" || pref === "twin" || bt.includes("solteiro") || bt.includes("twin"))
                    const gNum = Math.max(1, Number(reservation.guestCount || reservation.adults) || 1)
                    const base = isTwin ? "2 Camas de Solteiro" : "Cama de Casal"
                    return Boolean((reservation as any)?.extraMattress || gNum >= 3) ? `${base} + Colchão Extra` : base
                  })()}
                </span>
              </div>
              <div className="bg-[#FAF7F2] border border-[#E7E0D5] p-3 rounded-2xl">
                <span className="text-[10px] font-extrabold text-[#8C6D32] uppercase tracking-[0.12em] block">Check-in</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#091E26] block mt-0.5">{toDisplayDate(reservation.checkinDate) || "-"}</span>
                <span className="text-[10px] text-emerald-700 font-semibold block mt-0.5">a partir das {reservation.checkinTime || "14:00"}</span>
              </div>
              <div className="bg-[#FAF7F2] border border-[#E7E0D5] p-3 rounded-2xl">
                <span className="text-[10px] font-extrabold text-[#8C6D32] uppercase tracking-[0.12em] block">Check-out</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#091E26] block mt-0.5">{toDisplayDate(reservation.checkoutDate) || "-"}</span>
                <span className="text-[10px] text-amber-800 font-semibold block mt-0.5">até as {reservation.checkoutTime || "12:00"}</span>
              </div>
              <div className="bg-[#FAF7F2] border border-[#E7E0D5] p-3 rounded-2xl">
                <span className="text-[10px] font-extrabold text-[#8C6D32] uppercase tracking-[0.12em] block">Hóspedes</span>
                <span className="text-xs sm:text-sm font-extrabold text-[#091E26] block mt-0.5">
                  {(() => {
                    const gNum = Math.max(1, Number(reservation.guestCount || reservation.adults) || 1)
                    return `${gNum} ${gNum === 1 ? "Pessoa" : "Pessoas"}`
                  })()}
                </span>
                <span className="text-[10px] text-[#0F3D4C] font-semibold block mt-0.5">{formatChannelName(reservation.channel)}</span>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-[#5B6673] font-normal leading-relaxed">
              Confirme seus dados cadastrais obrigatórios pela legislação brasileira para agilizar a liberação das chaves e autorização na portaria do condomínio.
            </p>
          </Card>
        )}

        {/* Opção "Não sou eu o hóspede" antes do preenchimento do Pré-Check-in */}
        {reservation && canConvertToRequester && !isCompleted && !isReadOnlyDocument && selectedGuestIndex === 1 && (
          <ConvertToRequesterBanner compact onClick={() => setConvertToRequesterOpen(true)} />
        )}

        {/* Banner de Re-assinatura: Individualizado por Hóspede Selecionado */}
        {(() => {
          const currentG = guestList.find((g: any) => g.index === selectedGuestIndex) || guestList[selectedGuestIndex - 1]
          const stLowerBanner = String(reservation?.status || "").toLowerCase()
          const isStayClosedBanner = Boolean(reservation?.checkoutDone || reservation?.earlyCheckout || ["completed", "checked_out", "checkout", "cancelada", "cancelled"].includes(stLowerBanner))
          const isBareB2bCredBanner = Boolean(
            (reservation?.b2bCredentialCompletedAt || (reservation as any)?.credentialStatus === "completed") &&
            !(reservation as any)?.previousCheckinSignedAt &&
            !reservation?.fnrhSignedAt &&
            !reservation?.checkedInAt &&
            !reservation?.fnrhDocumentUuid &&
            !reservation?.fnrhPdfUrl &&
            !(Array.isArray(guestList) && guestList.some((g: any) => g?.previousCheckinSignedAt || g?.fnrhSignedAt || g?.checkinCompletedAt || g?.fnrhDocumentUuid))
          )
          const isCurrentPendingReSign = !isStayClosedBanner && !isBareB2bCredBanner && (
            currentG?.needsReSignature !== undefined
              ? Boolean(currentG.needsReSignature)
              : (Boolean(reservation?.needsReSignature) && !currentG?.hasCompletedCheckin)
          )
          const otherPending = (!isStayClosedBanner && !isBareB2bCredBanner)
            ? guestList.filter((g: any) => g.index !== selectedGuestIndex && Boolean(g.needsReSignature))
            : []

          if (isCurrentPendingReSign) {
            return (
              <div className="p-4 sm:p-5 bg-amber-50 border-2 border-amber-300 rounded-[22px] space-y-2.5 shadow-sm animate-in fade-in">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 text-amber-900 rounded-2xl text-xs font-bold max-w-full">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    <span className="leading-snug break-words">Reserva Atualizada • Nova Assinatura Obrigatória para {currentG?.name || `Hóspede ${selectedGuestIndex}`}</span>
                  </div>
                  {step < 3 && (
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="text-xs font-bold text-amber-900 hover:text-amber-950 underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>Ir direto para assinatura (Passo 3)</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  )}
                </div>
                <h3 className="text-sm sm:text-base font-bold text-amber-950">
                  {reservation?.reSignatureReason || "Sua reserva teve as datas ou acomodação alteradas. É obrigatório assinar a declaração atualizada para liberar o acesso ao condomínio."}
                </h3>
                <p className="text-xs text-amber-800 leading-relaxed">
                  ⚡ <strong>Fluxo Expresso:</strong> Todos os seus dados cadastrais (Nome, CPF, Telefone, Endereço e Foto do Documento) foram preservados com segurança. Confira os novos dados do flat e período acima e assine ao final para confirmar sua nova Ficha de Hospedagem.
                </p>
              </div>
            )
          }

          if (currentG?.hasCompletedCheckin && !isCurrentPendingReSign && otherPending.length > 0) {
            return (
              <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-50 via-[#FAF7F2] to-emerald-50 border-2 border-emerald-300 rounded-[22px] space-y-2 shadow-sm animate-in fade-in">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-100 text-emerald-800 rounded-2xl text-xs font-bold max-w-full">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="leading-snug break-words">Assinatura de {currentG?.name || `Hóspede ${selectedGuestIndex}`} Atualizada com Sucesso!</span>
                  </div>
                </div>
                <p className="text-xs text-emerald-950 font-medium leading-relaxed">
                  A declaração deste hóspede já foi assinada e atualizada. Para concluir a autorização na portaria, preencha o check-in de:{" "}
                  <strong>{otherPending.map((g: any) => g.name || `Hóspede ${g.index}`).join(", ")}</strong>.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {otherPending.map((og: any) => (
                    <Button
                      key={og.index}
                      type="button"
                      size="sm"
                      onClick={() => handleSwitchGuest(og.index)}
                      className="w-full sm:w-auto max-w-full whitespace-normal h-auto min-h-9 py-2 px-3 text-left leading-snug bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold gap-1.5 rounded-xl shadow-xs cursor-pointer"
                    >
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                      <span className="break-words">Assinar por {og.name || `Hóspede ${og.index}`}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )
          }

          return null
        })()}

        {/* Alerta de Token Expirado (Link de 2 horas) com Botão de Renovação */}
        {tokenInfo && !tokenInfo.valid && (
          <div className="p-4 sm:p-5 bg-rose-50 border-2 border-rose-300 rounded-[22px] text-center space-y-2.5 shadow-sm">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-rose-100 text-rose-800 rounded-full text-xs font-bold">
              <Clock className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span>Link Temporário de Assinatura Expirado</span>
            </div>
            <h3 className="text-sm sm:text-base font-bold text-rose-950">
              {tokenInfo.message || "Sua sessão de assinatura expirou (validade máxima de 2 horas)."}
            </h3>
            <p className="text-xs text-rose-700 max-w-md mx-auto leading-relaxed">
              Por motivos de conformidade jurídica e segurança (MP 2.200-2/2001 e Lei 14.063/2020), o link expira após 2 horas. Fique tranquilo: você pode renovar sua sessão agora com 1 clique e manter todos os seus dados e fotos intactos!
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                onClick={() => ensureOrRefreshToken(true)}
                disabled={isRefreshingToken}
                className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 text-xs font-extrabold gap-1.5 rounded-xl h-auto min-h-10 py-2 px-4 whitespace-normal shadow-sm"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#E5C98B] shrink-0 ${isRefreshingToken ? 'animate-spin' : ''}`} />
                <span>{isRefreshingToken ? "Renovando Sessão..." : "Renovar Link Agora (+2 Horas)"}</span>
              </Button>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs h-10"
              >
                <WhatsAppIcon className="w-4 h-4 shrink-0" />
                <span>Falar no WhatsApp</span>
              </a>
            </div>
          </div>
        )}

        {/* Multi-Guest Selector (se a reserva for para mais de 1 pessoa) */}
        {guestList.length > 1 && (
          <div className="bg-white border border-[#E7E0D5] rounded-[22px] p-3.5 sm:p-4 shadow-sm shadow-[#091E26]/5 space-y-2.5">
            <span className="text-[10.5px] uppercase font-extrabold text-[#8C6D32] block tracking-[0.12em]">
              Selecione o Hóspede para Preenchimento ({guestList.length} Pessoas):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {guestList.map((g: any) => {
                const isCurrent = selectedGuestIndex === g.index
                const gNeedsReSign = Boolean(g.needsReSignature)
                const gDone = !gNeedsReSign && Boolean(g.hasCompletedCheckin)
                return (
                  <button
                    key={g.index}
                    type="button"
                    onClick={() => handleSwitchGuest(g.index)}
                    className={`py-2.5 px-3.5 rounded-xl text-xs font-bold transition-all text-left flex items-center justify-between gap-2 border cursor-pointer min-w-0 min-h-[44px] ${
                      isCurrent
                        ? "bg-[#091E26] text-white border-[#091E26] ring-1 ring-[#C5A059]/50 shadow-sm"
                        : gNeedsReSign
                        ? "bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100"
                        : gDone
                        ? "bg-emerald-50/75 border-emerald-200 text-emerald-900 hover:bg-emerald-100/75"
                        : "bg-[#FAF7F2] border-[#E7E0D5] text-[#091E26] hover:bg-[#F4EFE7] hover:border-[#C5A059]/60"
                    }`}
                  >
                    <span className="break-words leading-tight min-w-0">{g.name || `Hóspede ${g.index}`}</span>
                    {gNeedsReSign ? (
                      <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 ml-1 ${
                        isCurrent ? "bg-amber-400 text-amber-950 font-black" : "bg-amber-100 text-amber-900 border border-amber-300"
                      }`}>
                        ⚠️ Re-assinar
                      </span>
                    ) : gDone ? (
                      <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 ml-1 ${
                        isCurrent ? "bg-emerald-500/25 text-emerald-100 border border-emerald-400/30" : "bg-emerald-100 text-emerald-800"
                      }`}>
                        ✓ Assinado
                      </span>
                    ) : (
                      <span className={`text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ml-1 ${
                        isCurrent ? "bg-white/12 text-[#E5C98B] border border-[#C5A059]/35" : "bg-white border border-[#E7E0D5] text-[#5B6673]"
                      }`}>
                        Pendente
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Stepper Progress Bar */}
        <nav aria-label="Progresso do check-in" className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-5 shadow-sm shadow-[#091E26]/5">
          <ol className="flex items-center justify-between max-w-md mx-auto">
            {[
              { num: 1, label: "Dados" },
              { num: 2, label: "Documento" },
              { num: 3, label: "Assinatura" }
            ].map((s, idx) => (
              <li
                key={s.num}
                aria-current={step === s.num ? "step" : undefined}
                className="flex items-center gap-2"
              >
                <div className="flex flex-col items-center">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-extrabold text-xs transition-all ${
                    step === s.num 
                      ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/60 ring-4 ring-[#C5A059]/20 shadow-xs" 
                      : step > s.num 
                      ? "bg-emerald-600 text-white shadow-2xs" 
                      : "bg-[#FAF7F2] text-[#8C6D32]/65 border border-[#E7E0D5]"
                  }`}>
                    {step > s.num ? "✓" : s.num}
                  </div>
                  <span className={`text-[10.5px] mt-1.5 ${
                    step === s.num
                      ? "text-[#091E26] font-extrabold"
                      : step > s.num
                      ? "text-emerald-700 font-bold"
                      : "text-[#5B6673]/75 font-semibold"
                  }`}>
                    {s.label}
                  </span>
                </div>
                {idx < 2 && (
                  <div className={`w-12 sm:w-24 h-1 rounded-full -mt-4 ${step > s.num ? "bg-emerald-600" : "bg-[#EFEAE2]"}`} />
                )}
              </li>
            ))}
          </ol>
        </nav>

        {/* Form Container */}
        <Card
          onBlurCapture={() => flushPendingTextDraft()}
          className="bg-white border border-[#E7E0D5] rounded-[24px] p-4 sm:p-7 shadow-md shadow-[#091E26]/8"
        >
          {/* ── Passo 1: Dados Pessoais & Endereço ────────────────────────── */}
          {step === 1 && (
            <div className="space-y-4 sm:space-y-5">
              <div className="border-b border-[#EFEAE2] pb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold text-base text-[#091E26] flex items-center gap-2">
                  <User className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>{isGovTriagemMode ? "1. Triagem Rápida da Portaria Soho & Garagem" : "1. Dados Cadastrais do Hóspede"}</span>
                </h3>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {renderAutosaveStatusBadge()}
                  {(guestCode || reservation?.guestCode) && (
                    <Badge className="bg-[#F4EFE7] text-[#0F3D4C] border border-[#C5A059]/45 text-[10px] font-mono font-bold rounded-full">
                      {guestCode || reservation?.guestCode}
                    </Badge>
                  )}
                </div>
              </div>

              {isGovTriagemMode && (
                <div className="p-3.5 sm:p-4 bg-emerald-50/90 border border-emerald-300 rounded-2xl space-y-1.5 text-emerald-950 shadow-2xs">
                  <div className="flex items-center gap-2 font-bold text-xs text-emerald-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Modo Check-in Oficial Gov.br Ativo (Fluxo Simplificado)</span>
                  </div>
                  <p className="text-[11px] text-emerald-800 leading-relaxed">
                    Aqui você preenche <strong>apenas os dados operacionais para liberação na portaria 24h do Edifício Soho e da garagem</strong> (nome, CPF, veículo e foto do documento). Os dados de endereço e viagem serão validados diretamente com sua conta <strong>Gov.br</strong> no final.
                  </p>
                </div>
              )}

              <div className="space-y-3 sm:space-y-4">
                {preCheckinDuplicateCheck.firstConflict && (
                  <div role="alert" className="p-3.5 sm:p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 space-y-2.5 shadow-2xs animate-in fade-in">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <span className="font-bold text-xs sm:text-sm text-rose-900 block">
                          {preCheckinDuplicateCheck.firstConflict.title}
                        </span>
                        <p className="text-xs text-rose-800 leading-relaxed">
                          {preCheckinDuplicateCheck.firstConflict.message}
                          {preCheckinDuplicateCheck.firstConflict.matchedField === "phone" && !birthDate && selectedGuestIndex > 1
                            ? " (Se o acompanhante for menor de 18 anos sem celular próprio, informe primeiro a data de nascimento dele abaixo)."
                            : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 pl-7">
                      {selectedGuestIndex > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleSwitchGuest(1)}
                          className="h-8 px-3 text-xs font-bold border-rose-300 bg-white text-rose-900 hover:bg-rose-100 rounded-xl"
                        >
                          ← Voltar para a ficha do Hóspede Principal
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setFullName("")
                          setDocument("")
                          setPhone("")
                          setEmail("")
                        }}
                        className="h-8 px-3 text-xs font-bold border-[#E7E0D5] bg-white text-[#091E26] hover:bg-[#FAF7F2] rounded-xl"
                      >
                        Limpar campos para preencher outro hóspede
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="precheckin-fullname" className="text-xs font-bold text-[#091E26]">Nome Completo *</Label>
                  <Input 
                    id="precheckin-fullname"
                    ref={step1FullNameRef}
                    autoComplete="name"
                    value={fullName} 
                    onChange={e => {
                      setFullName(e.target.value)
                      clearStepError("fullName")
                    }} 
                    aria-invalid={preCheckinDuplicateCheck.byField.name || (stepError?.step === 1 && stepError.field === "fullName") ? "true" : "false"}
                    required 
                    placeholder="Seu nome completo como no documento" 
                    className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 ${
                      preCheckinDuplicateCheck.byField.name || (stepError?.step === 1 && stepError.field === "fullName")
                        ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                        : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                    }`} 
                  />
                  {preCheckinDuplicateCheck.byField.name && (
                    <p className="text-[11px] font-semibold text-rose-600">
                      {preCheckinDuplicateCheck.byField.name.message}
                    </p>
                  )}
                </div>

                {/* Seletor explícito de Nacionalidade / Documento: Brasileiro (CPF) vs Estrangeiro (Passaporte) */}
                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-bold text-[#091E26] mb-1.5">Tipo de Documento / Nacionalidade *</legend>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-[#F4EFE7] border border-[#E7E0D5] rounded-2xl">
                    <label
                      className={`cursor-pointer min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-center gap-2 text-xs font-extrabold transition-all select-none ${
                        !isPassportDoc
                          ? "bg-[#091E26] text-[#E5C98B] shadow-sm ring-1 ring-[#C5A059]/60"
                          : "text-[#0F3D4C] hover:bg-white/70"
                      }`}
                    >
                      <input
                        type="radio"
                        name="precheckin-doc-type"
                        value="CPF"
                        checked={!isPassportDoc}
                        onChange={() => handleSelectDocType("CPF")}
                        className="sr-only"
                      />
                      <span aria-hidden="true">🇧🇷</span>
                      <span>Brasileiro (CPF)</span>
                    </label>
                    <label
                      className={`cursor-pointer min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-center gap-2 text-xs font-extrabold transition-all select-none ${
                        isPassportDoc
                          ? "bg-[#091E26] text-[#E5C98B] shadow-sm ring-1 ring-[#C5A059]/60"
                          : "text-[#0F3D4C] hover:bg-white/70"
                      }`}
                    >
                      <input
                        type="radio"
                        name="precheckin-doc-type"
                        value="Passaporte"
                        checked={isPassportDoc}
                        onChange={() => handleSelectDocType("Passaporte")}
                        className="sr-only"
                      />
                      <Globe className={`w-3.5 h-3.5 shrink-0 ${isPassportDoc ? "text-[#C5A059]" : "text-[#0F3D4C]"}`} aria-hidden="true" />
                      <span>Estrangeiro (Passaporte)</span>
                    </label>
                  </div>
                </fieldset>

                <datalist id="precheckin-countries-list">
                  {COMMON_COUNTRIES.map((cName) => (
                    <option key={cName} value={cName} />
                  ))}
                </datalist>

                {isPassportDoc && (
                  <div className="space-y-1.5 animate-in fade-in">
                    <Label htmlFor="precheckin-country" className="text-xs font-bold text-[#091E26]">País / Nacionalidade *</Label>
                    <Input
                      id="precheckin-country"
                      ref={step1CountryRef}
                      list="precheckin-countries-list"
                      autoComplete="country-name"
                      value={country}
                      onChange={e => {
                        const val = e.target.value
                        setCountry(val)
                        if (!originCountry || originCountry === country || originCountry === "Brasil") {
                          setOriginCountry(val)
                        }
                        clearStepError("country")
                      }}
                      aria-invalid={stepError?.step === 1 && stepError.field === "country" ? "true" : "false"}
                      required
                      placeholder="Ex: Reino Unido, Estados Unidos, Portugal, Argentina..."
                      className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 ${
                        stepError?.step === 1 && stepError.field === "country"
                          ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                          : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                      }`}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="precheckin-document" className="text-xs font-bold text-[#091E26]">
                      {isPassportDoc ? "Número do Passaporte *" : "CPF *"}
                    </Label>
                    <Input 
                      id="precheckin-document"
                      ref={step1DocRef}
                      value={document} 
                      onChange={e => {
                        const rawVal = e.target.value
                        if (!isPassportDoc && /[a-zA-Z]/.test(rawVal)) {
                          setDocType("Passaporte")
                          setCountry((prev) => (prev === "Brasil" ? "" : prev))
                          setDocument(formatPassport(rawVal))
                        } else {
                          setDocument(isPassportDoc ? formatPassport(rawVal) : formatCpfOrPassport(rawVal))
                        }
                        clearStepError("document")
                      }} 
                      inputMode={isPassportDoc ? "text" : "numeric"}
                      autoCorrect="off"
                      autoCapitalize={isPassportDoc ? "characters" : "none"}
                      spellCheck={false}
                      aria-invalid={preCheckinDuplicateCheck.byField.document || (stepError?.step === 1 && stepError.field === "document") ? "true" : "false"}
                      aria-describedby="precheckin-doc-help"
                      required 
                      placeholder={isPassportDoc ? "Ex: 532849102 ou AB123456" : "000.000.000-00"} 
                      className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-mono font-medium rounded-xl h-11 ${
                        preCheckinDuplicateCheck.byField.document || (stepError?.step === 1 && stepError.field === "document")
                          ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                          : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                      }`} 
                    />
                    <span id="precheckin-doc-help" className="text-[10.5px] text-[#5B6673] block leading-tight">
                      {isPassportDoc
                        ? "Aceita passaporte numérico (6–15 dígitos) ou alfanumérico, sem pontuação."
                        : "Informe os 11 dígitos do seu CPF."}
                    </span>
                    {preCheckinDuplicateCheck.byField.document && (
                      <p className="text-[11px] font-semibold text-rose-600">
                        {preCheckinDuplicateCheck.byField.document.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Label htmlFor="precheckin-birthdate" className="text-xs font-bold text-[#091E26]">Data de Nascimento *</Label>
                      <span className="text-[10px] text-[#5B6673] font-medium">Digite ou use o calendário</span>
                    </div>
                    <div className="relative flex items-center">
                      <Input 
                        id="precheckin-birthdate"
                        ref={step1BirthRef}
                        type="text" 
                        inputMode="numeric"
                        autoComplete="bday"
                        placeholder="DD/MM/AAAA"
                        value={birthDateInput} 
                        onChange={e => {
                          handleBirthDateInputChange(e)
                          clearStepError("birthDate")
                        }} 
                        aria-invalid={stepError?.step === 1 && stepError.field === "birthDate" ? "true" : "false"}
                        maxLength={10}
                        required 
                        className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-semibold rounded-xl h-11 pr-11 font-mono ${
                          stepError?.step === 1 && stepError.field === "birthDate"
                            ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                            : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                        }`} 
                      />
                      <div className="absolute right-1 top-1 bottom-1 flex items-center">
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              datePickerRef.current?.showPicker?.()
                            } catch {
                              datePickerRef.current?.focus()
                            }
                          }}
                          className="relative w-9 h-9 flex items-center justify-center rounded-lg text-[#0F3D4C] hover:bg-[#F4EFE7] transition-colors"
                          title="Abrir calendário"
                          aria-label="Abrir calendário"
                        >
                          <Calendar className="w-4 h-4 pointer-events-none text-[#C5A059]" />
                          <input 
                            ref={datePickerRef}
                            type="date" 
                            value={birthDate || ""} 
                            onChange={handleNativeDateChange} 
                            max={new Date().toISOString().split("T")[0]}
                            min="1900-01-01"
                            tabIndex={-1}
                            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full" 
                            title="Selecionar data no calendário"
                            aria-label="Selecionar data no calendário"
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bloco Obrigatório do Estatuto da Criança e do Adolescente (ECA - Art. 82) */}
                {isMinorGuest && (
                  <div ref={step1MinorSectionRef} tabIndex={-1} className="p-4 bg-rose-50/90 border border-rose-200 rounded-2xl space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-xs text-rose-900 block">
                          Hóspede Menor de Idade ({calculatedAge} {calculatedAge === 1 ? 'ano' : 'anos'}) • Estatuto da Criança e do Adolescente (ECA)
                        </span>
                        <p className="text-[11px] text-rose-700 leading-relaxed mt-0.5">
                          De acordo com o <strong>Art. 82 da Lei Federal nº 8.069/1990 (ECA)</strong>, é proibida a hospedagem de criança ou adolescente desacompanhado dos pais ou responsáveis legais sem expressa autorização formal.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-1 border-t border-rose-200/60">
                      <Label className="text-xs font-bold text-rose-950">
                        Qual o grau de parentesco com o responsável acompanhante? *
                      </Label>
                      <Select value={minorKinship} onValueChange={setMinorKinship}>
                        <SelectTrigger className="bg-white border-rose-300 text-[#091E26] text-xs sm:text-sm rounded-xl h-11 focus:ring-rose-500">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-white border-[#E7E0D5] text-[#091E26] rounded-xl">
                          <SelectItem value="filho">Filho(a) do responsável acompanhante</SelectItem>
                          <SelectItem value="neto">Neto(a)</SelectItem>
                          <SelectItem value="sobrinho">Sobrinho(a)</SelectItem>
                          <SelectItem value="irmao">Irmão / Irmã</SelectItem>
                          <SelectItem value="outro">Outro parentesco / Sem parentesco direto</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {minorKinship !== "filho" && (
                      <div className="p-3.5 bg-white border border-rose-300 rounded-xl space-y-2">
                        <span className="font-bold text-xs text-rose-900 block">
                          📜 Autorização dos Pais com Firma Reconhecida em Cartório (Obrigatório) *
                        </span>
                        <p className="text-[11px] text-[#5B6673] leading-relaxed">
                          Como o menor não está acompanhado diretamente de pai ou mãe, a legislação exige autorização por escrito dos pais com <strong>firma reconhecida em cartório</strong>. Por favor, anexe uma foto legível do documento.
                        </p>

                        {minorAuthDocPhoto ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-rose-50 border border-rose-200 rounded-xl">
                            <span className="text-xs font-semibold text-rose-800 flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              Autorização de cartório anexada com sucesso
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                minorAuthUploadGenRef.current += 1
                                setMinorAuthDocPhoto(null)
                                const activeCode = String(reservation?.code || code || "").trim()
                                if (activeCode && !isCompleted && isEditing && !isReadOnlyDocument && !isPreReservationRecordBlocked(reservation)) {
                                  void sendAutosaveToServer(activeCode, selectedGuestIndex, { clearMinorAuthDoc: true })
                                }
                              }}
                              className="text-[11px] h-7 px-2.5 border-rose-300 text-rose-800 hover:bg-rose-100 font-bold rounded-lg shrink-0"
                            >
                              Trocar Foto
                            </Button>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <label className="cursor-pointer flex items-center justify-center gap-2 p-3 border-2 border-dashed border-rose-300 hover:border-rose-500 rounded-xl bg-rose-50/70 text-rose-900 text-xs font-bold transition-colors">
                              <Upload className="w-4 h-4 shrink-0" />
                              <span>📁 Escolher da Galeria ou PDF</span>
                              <input
                                type="file"
                                accept="image/*,application/pdf,.pdf"
                                onChange={e => handleFileUpload(e, setMinorAuthDocPhoto, "auth")}
                                className="hidden"
                                disabled={compressing}
                              />
                            </label>
                            <label className="cursor-pointer flex items-center justify-center gap-2 p-3 border-2 border-dashed border-rose-300 hover:border-rose-500 rounded-xl bg-white hover:bg-rose-50/50 text-rose-800 text-xs font-bold transition-colors">
                              <Camera className="w-4 h-4 shrink-0" />
                              <span>📷 Tirar Foto Agora</span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                onChange={e => handleFileUpload(e, setMinorAuthDocPhoto, "auth")}
                                className="hidden"
                                disabled={compressing}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="precheckin-phone" className="text-xs font-bold text-[#091E26]">WhatsApp / Celular *</Label>
                    <Input 
                      id="precheckin-phone"
                      ref={step1PhoneRef}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phone} 
                      onChange={e => {
                        setPhone(formatSmartPhone(e.target.value))
                        clearStepError("phone")
                      }} 
                      aria-invalid={preCheckinDuplicateCheck.byField.phone || (stepError?.step === 1 && stepError.field === "phone") ? "true" : "false"}
                      placeholder={isPassportDoc ? "+44 7700 900123" : "(22) 99999-9999"} 
                      className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 ${
                        preCheckinDuplicateCheck.byField.phone || (stepError?.step === 1 && stepError.field === "phone")
                          ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                          : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                      }`} 
                    />
                    {isPassportDoc && !preCheckinDuplicateCheck.byField.phone && (
                      <span className="text-[10.5px] text-[#5B6673] block leading-tight">
                        Inclua o código do país com + (ex.: +44, +1, +351) de um número com WhatsApp ativo.
                      </span>
                    )}
                    {preCheckinDuplicateCheck.byField.phone && (
                      <p className="text-[11px] font-semibold text-rose-600">
                        {preCheckinDuplicateCheck.byField.phone.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold text-[#091E26]">Gênero</Label>
                    <Select value={gender} onValueChange={setGender}>
                      <SelectTrigger className="bg-[#FAF7F2]/60 focus:bg-white border-[#E7E0D5] text-[#091E26] text-xs sm:text-sm rounded-xl h-11 focus:ring-[#0F3D4C]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-white border-[#E7E0D5] text-[#091E26] rounded-xl">
                        <SelectItem value="masculino">Masculino</SelectItem>
                        <SelectItem value="feminino">Feminino</SelectItem>
                        <SelectItem value="outro">Outro / Prefere não informar</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="precheckin-email" className="text-xs font-bold text-[#091E26]">E-mail *</Label>
                  <Input 
                    id="precheckin-email"
                    ref={step1EmailRef}
                    type="email"
                    autoComplete="email"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={email} 
                    onChange={e => {
                      setEmail(e.target.value)
                      clearStepError("email")
                    }} 
                    aria-invalid={stepError?.step === 1 && stepError.field === "email" ? "true" : "false"}
                    placeholder="seuemail@exemplo.com" 
                    className={`bg-[#FAF7F2]/60 focus:bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 ${
                      stepError?.step === 1 && stepError.field === "email"
                        ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                        : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                    }`} 
                  />
                </div>

                {/* Endereço Residencial com Auto-Preenchimento e Campos Estruturados */}
                {!isGovTriagemMode && (
                <div className="space-y-3 p-4 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-extrabold text-[#091E26] flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
                      <span>Endereço Residencial *</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedGuestIndex > 1 && (
                        <button
                          type="button"
                          onClick={handleCopyTitularAddress}
                          className="text-[11px] text-[#0F3D4C] hover:text-[#091E26] font-bold bg-white hover:bg-[#F4EFE7] border border-[#C5A059]/55 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 shadow-2xs"
                        >
                          <Copy className="w-3 h-3 text-[#C5A059]" />
                          Copiar endereço do titular
                        </button>
                      )}
                      {loadingCep && <span className="text-[10px] text-[#0F3D4C] animate-pulse font-bold">Buscando CEP...</span>}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div className="space-y-1.5 sm:col-span-1">
                      <Label htmlFor="precheckin-cep" className="text-xs font-bold text-[#091E26]">
                        {isPassportDoc ? "Código Postal (opcional)" : "CEP"}
                      </Label>
                      <Input 
                        id="precheckin-cep"
                        autoComplete="postal-code"
                        value={cep} 
                        onChange={e => {
                          if (isPassportDoc) {
                            setCep(e.target.value.toUpperCase().slice(0, 15))
                          } else {
                            const v = formatCep(e.target.value)
                            setCep(v)
                            handleLookupPreCheckinCep(v)
                          }
                        }} 
                        onBlur={e => {
                          if (!isPassportDoc) handleLookupPreCheckinCep(e.target.value)
                        }}
                        placeholder={isPassportDoc ? "Ex: HR1 2AA" : "00000-000"} 
                        maxLength={isPassportDoc ? 15 : 9}
                        inputMode={isPassportDoc ? "text" : "numeric"}
                        className="bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-mono rounded-xl h-11 focus-visible:ring-[#0F3D4C]" 
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-3">
                      <Label htmlFor="precheckin-street" className="text-xs font-bold text-[#091E26]">Rua / Logradouro *</Label>
                      <Input 
                        id="precheckin-street"
                        ref={step1StreetRef}
                        autoComplete="street-address"
                        value={street} 
                        onChange={e => {
                          setStreet(e.target.value)
                          syncAddress(e.target.value, streetNumber, complement, neighborhood)
                          clearStepError("street")
                        }} 
                        aria-invalid={stepError?.step === 1 && stepError.field === "street" ? "true" : "false"}
                        placeholder={isPassportDoc ? "Ex: 14 High Street" : "Ex: Av. Pelinca"} 
                        className={`bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 ${
                          stepError?.step === 1 && stepError.field === "street"
                            ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                            : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                        }`} 
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="space-y-1.5 sm:col-span-1">
                      <Label htmlFor="precheckin-street-number" className="text-xs font-bold text-[#091E26]">
                        {isPassportDoc ? "Número (se separado)" : "Número *"}
                      </Label>
                      <Input 
                        id="precheckin-street-number"
                        ref={numberInputRef}
                        value={streetNumber} 
                        onChange={e => {
                          setStreetNumber(e.target.value)
                          syncAddress(street, e.target.value, complement, neighborhood)
                          clearStepError("streetNumber")
                        }} 
                        aria-invalid={stepError?.step === 1 && stepError.field === "streetNumber" ? "true" : "false"}
                        placeholder="Ex: 100 ou S/N" 
                        className={`bg-white text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-bold rounded-xl h-11 font-mono ${
                          stepError?.step === 1 && stepError.field === "streetNumber"
                            ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                            : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                        }`} 
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-1">
                      <Label className="text-xs font-bold text-[#091E26]">Complemento</Label>
                      <Input 
                        value={complement} 
                        onChange={e => {
                          setComplement(e.target.value)
                          syncAddress(street, streetNumber, e.target.value, neighborhood)
                        }} 
                        placeholder="Ex: Apto 402, Bl. B" 
                        className="bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 focus-visible:ring-[#0F3D4C]" 
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-1">
                      <Label className="text-xs font-bold text-[#091E26]">Bairro</Label>
                      <Input 
                        value={neighborhood} 
                        onChange={e => {
                          setNeighborhood(e.target.value)
                          syncAddress(street, streetNumber, complement, e.target.value)
                        }} 
                        placeholder={isPassportDoc ? "Opcional" : "Ex: Centro"} 
                        className="bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 focus-visible:ring-[#0F3D4C]" 
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-1">
                      <Label className="text-xs font-bold text-[#091E26]">
                        {isPassportDoc ? "Cidade / Região" : "Cidade / Estado"}
                      </Label>
                      <Input 
                        value={city} 
                        onChange={e => setCity(e.target.value)} 
                        placeholder={isPassportDoc ? "Ex: Hereford / London" : "Ex: Campos / RJ"} 
                        className="bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/65 text-base sm:text-sm font-medium rounded-xl h-11 focus-visible:ring-[#0F3D4C]" 
                      />
                    </div>
                  </div>
                </div>
                )}

                {/* ── Seção Obrigatória MTur / Transporte & Chegada ── */}
                <div ref={step1TravelSectionRef} tabIndex={-1} className="p-4 sm:p-5 bg-gradient-to-br from-[#FAF7F2] via-white to-[#F4EFE7]/85 border border-[#C5A059]/45 rounded-2xl space-y-3.5 shadow-2xs">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-extrabold text-[#091E26] flex items-center gap-2">
                      <MapPin className="w-4 h-4 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                      <span>{isGovTriagemMode ? "Transporte & Previsão de Chegada (Garagem Soho) *" : "Informações da Estadia Atual (Exigência MTur - Lei 11.771/2008) *"}</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedGuestIndex > 1 && (
                        <button
                          type="button"
                          onClick={handleCopyTitularVehicle}
                          className="text-[11px] text-[#0F3D4C] hover:text-[#091E26] font-bold bg-white hover:bg-[#F4EFE7] border border-[#C5A059]/55 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 shadow-2xs text-left"
                        >
                          <Car className="w-3.5 h-3.5 text-[#C5A059] shrink-0" />
                          <span>Viajando no mesmo veículo do titular</span>
                        </button>
                      )}
                      <Badge className="bg-[#091E26] text-[#E5C98B] text-[10px] font-bold border border-[#C5A059]/45 rounded-full">Obrigatório</Badge>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#5B6673] leading-relaxed">
                    {isGovTriagemMode
                      ? "Informe se você virá de veículo para cadastrarmos sua placa na portaria e garagem privativa do Edifício Soho:"
                      : "Por exigência do Ministério do Turismo, informe os dados específicos desta viagem para emissão da FNRH:"}
                  </p>

                  <div className={`grid grid-cols-1 ${isGovTriagemMode ? "sm:grid-cols-2" : "sm:grid-cols-3"} gap-3`}>
                    {!isGovTriagemMode && (
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-[#091E26]">Motivo da Viagem *</Label>
                      <Select value={travelReason} onValueChange={setTravelReason}>
                        <SelectTrigger className="bg-white border-[#E7E0D5] text-[#091E26] text-xs sm:text-sm rounded-xl h-11 focus:ring-[#0F3D4C]">
                          <SelectValue placeholder="Selecione o motivo da viagem *" />
                        </SelectTrigger>
                        <SelectContent className="bg-white border-[#E7E0D5] text-[#091E26] rounded-xl">
                          <SelectItem value="Lazer / Férias">🏖️ Lazer / Férias</SelectItem>
                          <SelectItem value="Negócios / Trabalho">💼 Negócios / Trabalho</SelectItem>
                          <SelectItem value="Congresso / Feira">🏛️ Congresso / Feira</SelectItem>
                          <SelectItem value="Saúde">🏥 Saúde</SelectItem>
                          <SelectItem value="Estudos">📚 Estudos</SelectItem>
                          <SelectItem value="Outro">Outro</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    )}

                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-[#091E26]">Meio de Transporte *</Label>
                      <Select value={transportMethod} onValueChange={setTransportMethod}>
                        <SelectTrigger className="bg-white border-[#E7E0D5] text-[#091E26] text-xs sm:text-sm rounded-xl h-11 focus:ring-[#0F3D4C]">
                          <SelectValue placeholder="Selecione o meio de transporte *" />
                        </SelectTrigger>
                        <SelectContent className="bg-white border-[#E7E0D5] text-[#091E26] rounded-xl">
                          <SelectItem value="Carro próprio">🚗 Carro próprio</SelectItem>
                          <SelectItem value="Carro alugado">🚙 Carro alugado</SelectItem>
                          <SelectItem value="Moto">🏍️ Moto</SelectItem>
                          <SelectItem value="Avião">✈️ Avião</SelectItem>
                          <SelectItem value="Ônibus">🚌 Ônibus</SelectItem>
                          <SelectItem value="Aplicativo / Táxi">🚕 Aplicativo / Táxi</SelectItem>
                          <SelectItem value="Outro">Outro</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-[#091E26]">Previsão de Chegada (ETA)</Label>
                      <Select value={estimatedArrivalTime} onValueChange={setEstimatedArrivalTime}>
                        <SelectTrigger className="bg-white border-[#E7E0D5] text-[#091E26] text-xs sm:text-sm rounded-xl h-11 focus:ring-[#0F3D4C]">
                          <SelectValue placeholder="Horário previsto (opcional)" />
                        </SelectTrigger>
                        <SelectContent className="bg-white border-[#E7E0D5] text-[#091E26] rounded-xl">
                          <SelectItem value="14:00">🕑 14:00 (Horário padrão de check-in)</SelectItem>
                          <SelectItem value="15:00">🕒 15:00 às 16:00</SelectItem>
                          <SelectItem value="16:00">🕓 16:00 às 18:00</SelectItem>
                          <SelectItem value="18:00">🕕 18:00 às 20:00</SelectItem>
                          <SelectItem value="20:00">🕗 20:00 às 22:00</SelectItem>
                          <SelectItem value="22:00">🕙 Após 22:00 (Madrugada)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* Procedência e Destino */}
                  {!isGovTriagemMode && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <Label htmlFor="precheckin-origin-city" className="text-xs font-bold text-[#091E26]">Última Procedência (De onde você veio?) *</Label>
                      <div className="grid grid-cols-3 gap-1.5">
                        <Input
                          id="precheckin-origin-city"
                          ref={step1OriginCityRef}
                          value={originCity}
                          onChange={e => {
                            setOriginCity(e.target.value)
                            clearStepError("origin")
                          }}
                          aria-invalid={stepError?.step === 1 && stepError.field === "origin" ? "true" : "false"}
                          placeholder={isPassportDoc ? "Cidade (ex: London / Rio)" : "Cidade (ex: Rio de Janeiro)"}
                          className={`col-span-2 bg-white text-[#091E26] text-base sm:text-sm rounded-xl h-11 ${
                            stepError?.step === 1 && stepError.field === "origin"
                              ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                              : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                          }`}
                        />
                        {isPassportDoc ? (
                          <Input
                            list="precheckin-countries-list"
                            value={originCountry}
                            onChange={e => {
                              setOriginCountry(e.target.value)
                              clearStepError("origin")
                            }}
                            placeholder="País"
                            aria-label="País de procedência"
                            className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-xs font-semibold rounded-xl h-11 px-2"
                          />
                        ) : (
                          <Input
                            value={originState}
                            onChange={e => {
                              setOriginState(e.target.value.toUpperCase())
                              clearStepError("origin")
                            }}
                            placeholder="UF"
                            aria-label="Estado (UF) de procedência"
                            maxLength={2}
                            className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-base sm:text-sm font-bold uppercase rounded-xl h-11 text-center"
                          />
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="precheckin-dest-city" className="text-xs font-bold text-[#091E26]">Próximo Destino (Para onde você vai?) *</Label>
                      <div className="grid grid-cols-3 gap-1.5">
                        <Input
                          id="precheckin-dest-city"
                          ref={step1DestCityRef}
                          value={destinationCity}
                          onChange={e => {
                            setDestinationCity(e.target.value)
                            clearStepError("destination")
                          }}
                          aria-invalid={stepError?.step === 1 && stepError.field === "destination" ? "true" : "false"}
                          placeholder="Cidade (ex: Campos dos Goytacazes)"
                          className={`col-span-2 bg-white text-[#091E26] text-base sm:text-sm rounded-xl h-11 ${
                            stepError?.step === 1 && stepError.field === "destination"
                              ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                              : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                          }`}
                        />
                        <Input
                          value={destinationState}
                          onChange={e => {
                            setDestinationState(e.target.value.toUpperCase())
                            clearStepError("destination")
                          }}
                          placeholder={isPassportDoc ? "UF (opc.)" : "UF"}
                          aria-label="Estado (UF) de destino"
                          maxLength={2}
                          className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-base sm:text-sm font-bold uppercase rounded-xl h-11 text-center"
                        />
                      </div>
                    </div>
                  </div>
                  )}
                </div>

                {/* 🚗 Garagem & Veículo Soho */}
                {isCarTransport && (
                  <div className="p-4 bg-[#0F3D4C]/[0.04] border border-[#0F3D4C]/20 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-extrabold text-[#091E26] flex items-center gap-1.5">
                        <Car className="w-4 h-4 text-[#0F3D4C] shrink-0" aria-hidden="true" />
                        <span>Estacionamento Privativo • Edifício Soho Residence</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedGuestIndex > 1 && (
                          <button
                            type="button"
                            onClick={handleCopyTitularVehicle}
                            className="text-[10px] text-[#0F3D4C] hover:text-[#091E26] font-bold bg-white hover:bg-[#F4EFE7] border border-[#C5A059]/55 px-2 py-0.5 rounded-lg transition-colors flex items-center gap-1 shadow-2xs"
                          >
                            <Copy className="w-3 h-3 text-[#C5A059] shrink-0" />
                            <span>Copiar veículo do titular</span>
                          </button>
                        )}
                        <Badge className="bg-[#F4EFE7] text-[#0F3D4C] text-[10px] font-bold border border-[#C5A059]/50 rounded-full">1 Vaga Inclusa</Badge>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label htmlFor="precheckin-plate" className="text-[11px] text-[#091E26] font-bold">Placa do Veículo *</Label>
                        <Input 
                          id="precheckin-plate"
                          ref={step1PlateRef}
                          value={vehiclePlate} 
                          maxLength={8}
                          onChange={e => {
                            setVehiclePlate(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 8))
                            clearStepError("vehiclePlate")
                          }} 
                          aria-invalid={stepError?.step === 1 && stepError.field === "vehiclePlate" ? "true" : "false"}
                          placeholder="ABC1D23" 
                          className={`bg-white text-[#091E26] text-base sm:text-sm font-mono font-bold uppercase rounded-xl h-11 ${
                            stepError?.step === 1 && stepError.field === "vehiclePlate"
                              ? "border-rose-500 ring-2 ring-rose-500/25 focus-visible:ring-rose-500"
                              : "border-[#E7E0D5] focus-visible:ring-[#0F3D4C]"
                          }`} 
                        />
                        {vehiclePlate.trim().length > 0 && !(/^[A-Z]{3}\d{4}$/.test(vehiclePlate.replace(/[^A-Z0-9]/g, "")) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(vehiclePlate.replace(/[^A-Z0-9]/g, ""))) && (
                          <p className="text-[10px] text-amber-700 font-medium leading-tight">
                            Formato esperado: ABC1D23 (Mercosul) ou ABC-1234.
                          </p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#091E26] font-medium">{isMotoTransport ? "Modelo da Moto" : "Modelo do Carro"}</Label>
                        <Input 
                          value={vehicleModel} 
                          onChange={e => setVehicleModel(e.target.value)} 
                          placeholder={isMotoTransport ? "Ex: CG 160, PCX, Fazer 250" : "Ex: Corolla, Civic, T-Cross"} 
                          className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-xs sm:text-sm rounded-xl h-10" 
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#091E26] font-medium">Marca / Fabricante</Label>
                        <Input 
                          value={vehicleBrand} 
                          onChange={e => setVehicleBrand(e.target.value)} 
                          placeholder={isMotoTransport ? "Ex: Honda, Yamaha, BMW" : "Ex: Toyota, Honda, VW"} 
                          className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-xs sm:text-sm rounded-xl h-10" 
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-[#091E26] font-medium">Cor do Veículo</Label>
                        <Input 
                          value={vehicleColor} 
                          onChange={e => setVehicleColor(e.target.value)} 
                          placeholder="Ex: Prata, Preto, Branco" 
                          className="bg-white border-[#E7E0D5] text-[#091E26] focus-visible:ring-[#0F3D4C] text-xs sm:text-sm rounded-xl h-10" 
                        />
                      </div>
                    </div>

                    <span className="text-[11px] text-[#0F3D4C] font-medium block leading-tight">
                      Sua placa será cadastrada automaticamente no sistema da portaria para entrada liberada na garagem.
                    </span>
                  </div>
                )}

                {stepError?.step === 1 && (
                  <div
                    ref={stepErrorBannerRef}
                    role="alert"
                    aria-live="assertive"
                    tabIndex={-1}
                    className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl flex items-start gap-2.5 text-xs text-rose-950 shadow-2xs animate-in fade-in"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="font-semibold leading-relaxed">{stepError.message}</span>
                  </div>
                )}

                <Button 
                  type="button"
                  disabled={checkingStep1}
                  onClick={async () => {
                    setStepError(null)
                    if (preCheckinDuplicateCheck.firstConflict) {
                      reportStepError(1, preCheckinDuplicateCheck.firstConflict.message, step1FullNameRef.current, "duplicate")
                      return
                    }
                    if (!fullName.trim()) {
                      reportStepError(1, "Por favor, informe seu Nome Completo exatamente como consta no documento.", step1FullNameRef.current, "fullName")
                      return
                    }
                    if (isPassportDoc && !country.trim()) {
                      reportStepError(1, "Por favor, informe seu País / Nacionalidade.", step1CountryRef.current, "country")
                      return
                    }
                    if (!document.trim()) {
                      reportStepError(
                        1,
                        isPassportDoc
                          ? "Por favor, informe o número do seu Passaporte."
                          : "Por favor, informe o número do seu CPF.",
                        step1DocRef.current,
                        "document"
                      )
                      return
                    }
                    const rawDocTrim = document.trim()
                    const hasDocLetters = /[a-zA-Z]/.test(rawDocTrim)
                    const cleanDocDigits = rawDocTrim.replace(/\D/g, "")
                    const isForeignPassport = isPassportDoc || hasDocLetters
                    if (isForeignPassport) {
                      if (!isValidPassportNumber(rawDocTrim)) {
                        reportStepError(
                          1,
                          "O número do Passaporte informado é inválido. Informe de 6 a 15 dígitos ou código alfanumérico com mínimo de 5 caracteres.",
                          step1DocRef.current,
                          "document"
                        )
                        return
                      }
                    } else if (!isValidBrazilianCpf(cleanDocDigits)) {
                      reportStepError(
                        1,
                        "O CPF informado é inválido. Verifique os 11 dígitos ou selecione 'Estrangeiro (Passaporte)' acima.",
                        step1DocRef.current,
                        "document"
                      )
                      return
                    }
                    if (!birthDate) {
                      reportStepError(1, "Por favor, informe uma data de nascimento válida (DD/MM/AAAA) ou selecione no calendário.", step1BirthRef.current, "birthDate")
                      return
                    }
                    if (!phone.trim()) {
                      reportStepError(1, "Por favor, informe seu telefone / WhatsApp.", step1PhoneRef.current, "phone")
                      return
                    }
                    const queryPhone = formatPhoneForWhatsAppCheck(phone)
                    if (!queryPhone) {
                      reportStepError(1, "Por favor, informe um telefone / WhatsApp válido com DDD (ou DDI internacional com +, ex.: +44...).", step1PhoneRef.current, "phone")
                      return
                    }
                    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
                      reportStepError(1, "Por favor, informe um endereço de e-mail válido.", step1EmailRef.current, "email")
                      return
                    }
                    setCheckingStep1(true)
                    try {
                      const waRes = await fetch(`/api/whatsapp/phone-exists/${encodeURIComponent(queryPhone)}`)
                      const waData = await waRes.json()
                      if (waData && waData.checked && waData.exists === false) {
                        reportStepError(
                          1,
                          "O telefone informado não possui conta ativa no WhatsApp. Por favor, informe um número com WhatsApp ativo (para números estrangeiros, inclua o código do país com +, ex.: +44...) para receber o código de verificação e a liberação da recepção 24h.",
                          step1PhoneRef.current,
                          "phone"
                        )
                        return
                      }
                    } catch {} finally {
                      setCheckingStep1(false)
                    }
                    if (!isGovTriagemMode && (!address.trim() && !street.trim())) {
                      reportStepError(1, "Por favor, preencha seu Endereço Residencial.", step1StreetRef.current, "street")
                      return
                    }
                    if (!isGovTriagemMode && !streetNumber.trim() && !address.includes(",") && !(isPassportDoc && /\d/.test(street))) {
                      reportStepError(1, "Por favor, informe o Número do endereço residencial (ou S/N se não houver).", numberInputRef.current, "streetNumber")
                      return
                    }
                    if (!isGovTriagemMode && !travelReason) {
                      reportStepError(1, "Por favor, selecione o Motivo da Viagem (exigência legal do Ministério do Turismo).", step1TravelSectionRef.current, "travelReason")
                      return
                    }
                    if (!transportMethod) {
                      reportStepError(1, "Por favor, selecione o Meio de Transporte utilizado.", step1TravelSectionRef.current, "transportMethod")
                      return
                    }
                    if (isCarTransport && !vehiclePlate.trim()) {
                      reportStepError(1, "Por favor, informe a Placa do Veículo para liberarmos sua entrada na garagem.", step1PlateRef.current, "vehiclePlate")
                      return
                    }
                    if (isCarTransport) {
                      const cleanStep1Plate = vehiclePlate.replace(/[^A-Z0-9]/g, "").toUpperCase()
                      if (!(/^[A-Z]{3}\d{4}$/.test(cleanStep1Plate) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(cleanStep1Plate))) {
                        reportStepError(1, "Placa do veículo inválida. Informe uma placa válida no padrão antigo (ex.: ABC-1234) ou Mercosul (ex.: ABC1D23).", step1PlateRef.current, "vehiclePlate")
                        return
                      }
                    }
                    if (!isGovTriagemMode && (!originCity.trim() || (!isPassportDoc && !originState.trim()))) {
                      reportStepError(
                        1,
                        isPassportDoc
                          ? "Por favor, informe a Cidade de Última Procedência (de onde você veio)."
                          : "Por favor, informe a Última Procedência (Cidade e UF de onde veio).",
                        step1OriginCityRef.current,
                        "origin"
                      )
                      return
                    }
                    if (!isGovTriagemMode && (!destinationCity.trim() || (!isPassportDoc && !destinationState.trim()))) {
                      reportStepError(
                        1,
                        isPassportDoc
                          ? "Por favor, informe a Cidade do Próximo Destino."
                          : "Por favor, informe o Próximo Destino (Cidade e UF para onde irá).",
                        step1DestCityRef.current,
                        "destination"
                      )
                      return
                    }
                    if (isMinorGuest) {
                      if (!minorKinship) {
                        reportStepError(1, "Por favor, selecione o grau de parentesco do menor acompanhado.", step1MinorSectionRef.current, "minorKinship")
                        return
                      }
                      if (minorKinship !== "filho" && !minorAuthDocPhoto) {
                        reportStepError(1, "Atenção: Para hóspede menor de idade desacompanhado dos pais, é obrigatório anexar a autorização com firma reconhecida em cartório (Art. 82 do ECA).", step1MinorSectionRef.current, "minorAuth")
                        return
                      }
                    }
                    const cleanStep1Name = fullName.trim()
                    const cleanStep1Doc = document.trim()
                    if (cleanStep1Name) {
                      setGuestList((prev: any[]) =>
                        Array.isArray(prev)
                          ? prev.map((g: any, idx: number) =>
                              Number(g?.index || idx + 1) === Number(selectedGuestIndex)
                                ? { ...g, name: cleanStep1Name, cpf: cleanStep1Doc || g.cpf, docType }
                                : g
                            )
                          : prev
                      )
                      if (selectedGuestIndex === 1) {
                        setReservation((prev: any) => {
                          if (!prev) return prev
                          const prevResN = String(prev.guestName || "").trim()
                          // Preserva nome duplo "Elisangela/Rosana" se já existir, senão sincroniza com o titular confirmado no Passo 1
                          const keepComposite = /[\/|&+;]/.test(prevResN)
                          return {
                            ...prev,
                            guestName: keepComposite ? prevResN : cleanStep1Name,
                            guestDocument: cleanStep1Doc || prev.guestDocument,
                            guestDocType: docType
                          }
                        })
                      }
                    }
                    if (
                      !docPhoto ||
                      !aiDocResult ||
                      aiDocResult.identityMatches === false ||
                      aiDocResult.nameMatches === false ||
                      aiDocResult.reservationNameMatches === false ||
                      aiDocResult.cpfMatches === false ||
                      aiDocResult.reservationCpfMatches === false ||
                      aiDocResult.birthDateMatches === false
                    ) {
                      setAiDocResult(null)
                      lastInspectedDocGenRef.current = -1
                    }
                    setStepError(null)
                    setStep(2)
                  }}
                  className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm h-auto min-h-12 py-2.5 px-4 whitespace-normal leading-tight text-center rounded-xl mt-4 gap-2 shadow-md"
                >
                  {checkingStep1 ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-[#E5C98B] shrink-0" aria-hidden="true" />
                      <span>Verificando WhatsApp...</span>
                    </>
                  ) : (
                    <>
                      <span>{isPassportDoc ? "Avançar para Foto do Passaporte / Documento" : "Avançar para Documento Pessoal (RG / CNH / Passaporte)"}</span>
                      <ArrowRight className="w-4 h-4 text-[#E5C98B] shrink-0" aria-hidden="true" />
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* ── Passo 2: Foto do Documento ─────────────────────────────────── */}
          {step === 2 && (
            <div className="space-y-4 sm:space-y-5">
              <div className="border-b border-[#EFEAE2] pb-3 flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-extrabold text-base sm:text-lg text-[#091E26] flex items-center gap-2">
                  <FileText className="w-5 h-5 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>2. Documento Pessoal (RG, CNH, Passaporte ou RNE)</span>
                </h3>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {renderAutosaveStatusBadge()}
                  {docPhoto && isSavedDocFromProfile && (
                    <Badge className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[10px] py-0.5 px-2.5 rounded-full shadow-none">
                      ✓ Recuperado do seu cadastro
                    </Badge>
                  )}
                </div>
              </div>

              {docPhoto && isSavedDocFromProfile ? (
                <p className="text-xs sm:text-sm text-[#5B6673] leading-relaxed">
                  Seu documento enviado anteriormente já foi recuperado automaticamente do seu cadastro. Confira abaixo ou substitua se desejar.
                </p>
              ) : (
                <div className="p-3.5 sm:p-4 rounded-2xl bg-[#FAF7F2] border border-[#C5A059]/45 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                    <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5 text-left">
                    <div className="font-extrabold text-xs sm:text-sm text-[#091E26]">
                      Envie seu documento pessoal: RG, CNH, Passaporte, RNE ou CNH Estrangeira
                    </div>
                    <p className="text-xs text-[#5B6673] leading-relaxed">
                      Tire uma foto agora pela câmera ou anexe uma foto/PDF do celular (como CNH Digital, Passaporte ou ID internacional). <strong className="text-[#091E26]">Não envie documento do veículo (CRLV).</strong>
                    </p>
                  </div>
                </div>
              )}

              <div ref={step2UploadSectionRef} tabIndex={-1} className="border-2 border-dashed border-[#E7E0D5] hover:border-[#C5A059] rounded-2xl p-4 sm:p-8 text-center bg-[#FAF7F2]/60 relative overflow-hidden transition-colors">
                {docPhoto ? (
                  <div className="space-y-3">
                    {isSavedDocFromProfile && (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl sm:rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold leading-tight text-left sm:text-center">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Documento salvo em estadias anteriores carregado automaticamente</span>
                      </div>
                    )}

                    {(docPhoto.startsWith("data:application/pdf") || docPhoto.toLowerCase().includes(".pdf")) ? (
                      <div className="max-w-xs mx-auto p-4 rounded-xl border border-[#E7E0D5] bg-white shadow-sm flex items-center justify-between gap-3 text-left">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                            <FileText className="w-6 h-6" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-[#091E26] truncate">CNH / Documento Oficial (PDF)</div>
                            <div className="text-[11px] text-emerald-700 font-medium">✓ Arquivo digital anexado</div>
                          </div>
                        </div>
                        {docPhoto.startsWith("http") && (
                          <a
                            href={docPhoto}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#F4EFE7] border border-[#E7E0D5] text-[#0F3D4C] font-bold text-[11px] transition-colors"
                          >
                            Ver PDF
                          </a>
                        )}
                      </div>
                    ) : (
                      <img src={docPhoto} alt="Documento" className="max-h-52 mx-auto rounded-xl object-contain border border-[#E7E0D5] shadow-sm bg-white" />
                    )}

                    <div className="flex items-center justify-center gap-2">
                      <Button 
                        type="button" 
                        variant="outline" 
                        size="sm" 
                        onClick={() => {
                          docUploadGenRef.current += 1
                          lastInspectedDocGenRef.current = -1
                          setDocPhoto(null)
                          setIsSavedDocFromProfile(false)
                          setAiDocResult(null)
                          const activeCode = String(reservation?.code || code || "").trim()
                          if (activeCode && !isCompleted && isEditing && !isReadOnlyDocument && !isPreReservationRecordBlocked(reservation)) {
                            void sendAutosaveToServer(activeCode, selectedGuestIndex, { clearDocPhoto: true })
                          }
                        }}
                        className="border-[#E7E0D5] text-xs font-bold text-[#0F3D4C] bg-white hover:bg-[#FAF7F2] hover:border-[#C5A059] rounded-xl"
                      >
                        Trocar Documento
                      </Button>
                      {!aiInspectingDoc && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => runAiDocInspection(docPhoto, "documento_hospede")}
                          className="text-xs font-bold text-[#0F3D4C] hover:bg-[#F4EFE7] rounded-xl gap-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#C5A059]" />
                          <span>Revalidar</span>
                        </Button>
                      )}
                    </div>

                    {/* Feedback e Análise por Inteligência Artificial (Robô Pericial) */}
                    {aiInspectingDoc && (
                      <div className="p-3 bg-[#F4EFE7] border border-[#C5A059]/50 rounded-xl flex items-center justify-center gap-2 text-xs text-[#091E26] animate-pulse">
                        <RefreshCw className="w-4 h-4 animate-spin text-[#0F3D4C] shrink-0" />
                        <span className="font-semibold">Robô pericial CorpFlats conferindo titularidade (mesma pessoa), CPF, nascimento e cidade...</span>
                      </div>
                    )}

                    {aiDocResult && !aiInspectingDoc && (
                      <div className="space-y-2.5 text-left pt-1">
                        {aiDocResult.isOfficialDocument === false ? (
                          <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl space-y-1.5 text-xs text-rose-950 shadow-2xs">
                            <div className="font-bold text-sm flex items-center gap-1.5 text-rose-800">
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                              <span>
                                🚫 {aiDocResult.detectedDocumentType
                                  ? `${aiDocResult.detectedDocumentType} Não Aceito`
                                  : "Documento Inválido Detectado"}
                              </span>
                            </div>
                            <p className="text-xs text-rose-900 font-medium leading-relaxed">
                              {aiDocResult.invalidDocumentReason ||
                                aiDocResult.mismatchReasons?.[0] ||
                                "O arquivo anexado não é um documento pessoal de identificação. Por favor, insira um documento seu (RG, CNH ou Passaporte)."}
                            </p>
                          </div>
                        ) : (
                          <>
                            {aiDocResult.isLegible === false && (
                              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-900">
                                <div className="font-bold flex items-center gap-1.5 text-rose-800">
                                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                  <span>Atenção à Legibilidade</span>
                                </div>
                                <p className="text-[11px] leading-relaxed">
                                  {aiDocResult.legibilityReason || "Documento com pouca nitidez ou dados cortados. Se preferir, envie outra foto bem iluminada ou o arquivo original em PDF."}
                                </p>
                              </div>
                            )}

                            {preCheckinDocAiDuplicateConflict && (
                              <div role="alert" className="p-3.5 bg-rose-50 border-2 border-rose-400 rounded-xl space-y-2 text-xs text-rose-950 shadow-2xs">
                                <div className="font-bold flex items-center gap-1.5 text-rose-800">
                                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                                  <span>🚫 Documento de Outro Hóspede da Reserva</span>
                                </div>
                                <p className="text-[11px] text-rose-900 font-medium leading-relaxed">
                                  {preCheckinDocAiDuplicateConflict}
                                </p>
                                {(selectedGuestIndex > 1 || (preCheckinDocAiDuplicateSlotIndex && preCheckinDocAiDuplicateSlotIndex > 1)) && (
                                  <div className="pt-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        handleSwitchGuest(
                                          selectedGuestIndex > 1 ? 1 : Number(preCheckinDocAiDuplicateSlotIndex)
                                        )
                                      }
                                      className="h-7 px-2.5 text-[11px] font-bold border-rose-300 bg-white text-rose-900 hover:bg-rose-100 rounded-lg"
                                    >
                                      {selectedGuestIndex > 1
                                        ? "← Voltar para a ficha do Hóspede Principal"
                                        : `Ir para a ficha do ${preCheckinDocAiDuplicateSlotIndex}º Hóspede →`}
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}

                            {(aiDocResult.identityMatches === false ||
                              aiDocResult.nameMatches === false ||
                              aiDocResult.reservationNameMatches === false ||
                              aiDocResult.cpfMatches === false ||
                              aiDocResult.reservationCpfMatches === false ||
                              aiDocResult.birthDateMatches === false) && (
                              <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl space-y-2 text-xs text-rose-950 shadow-2xs">
                                <div className="font-bold flex items-center gap-1.5 text-rose-800">
                                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                  <span>
                                    {(aiDocResult.nameMatches === false ||
                                      aiDocResult.reservationNameMatches === false ||
                                      aiDocResult.cpfMatches === false ||
                                      aiDocResult.reservationCpfMatches === false)
                                      ? "⚠️ Alerta Pericial: Divergência de Titularidade (Pessoa Diferente)"
                                      : "⚠️ Alerta Pericial: Divergência na Data de Nascimento"}
                                  </span>
                                </div>
                                {Array.isArray(aiDocResult.mismatchReasons) && aiDocResult.mismatchReasons.length > 0 ? (
                                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-rose-900 font-medium">
                                    {aiDocResult.mismatchReasons.map((reason, idx) => (
                                      <li key={idx}>{reason}</li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="text-[11px] text-rose-900 leading-relaxed">
                                    Os dados identificados no documento ({aiDocResult.extractedName || "Nome divergente"}) não correspondem ao hóspede titular desta ficha ({aiDocResult.reservationName || fullName}).
                                  </p>
                                )}
                                <p className="text-[11px] text-rose-800 font-semibold pt-0.5">
                                  Por segurança, o documento anexado deve pertencer à mesma pessoa da reserva. Clique em "Trocar Documento" para anexar o documento correto ou volte ao Passo 1 para corrigir os dados digitados.
                                </p>
                              </div>
                            )}

                            {/* Checklist Completo do Robô Pericial */}
                            <div className="p-3 bg-white border border-[#E7E0D5] rounded-xl space-y-2 text-xs shadow-2xs">
                              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#EFEAE2] pb-1.5">
                                <span className="font-extrabold text-[#091E26] flex items-center gap-1.5">
                                  <ShieldCheck className="w-4 h-4 text-[#C5A059] shrink-0" />
                                  <span>Laudo do Robô Pericial CorpFlats</span>
                                </span>
                                {aiDocResult.documentType && aiDocResult.documentType !== "desconhecido" && (
                                  <Badge variant="outline" className="text-[10px] uppercase font-bold border-[#E7E0D5] bg-[#FAF7F2] text-[#0F3D4C]">
                                    {aiDocResult.documentType}
                                  </Badge>
                                )}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                                {/* 1. Titularidade / Mesma Pessoa */}
                                <div className={`p-2 rounded-lg border ${
                                  aiDocResult.nameMatches === false || aiDocResult.reservationNameMatches === false
                                    ? "bg-rose-50/70 border-rose-200 text-rose-900"
                                    : "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                                }`}>
                                  <div className="text-[10px] uppercase font-bold opacity-75">Titularidade / Mesma Pessoa</div>
                                  <div className="font-bold text-[11px] mt-0.5 flex items-center gap-1">
                                    {aiDocResult.nameMatches === false || aiDocResult.reservationNameMatches === false ? (
                                      <span>❌ Divergente ({aiDocResult.extractedName || "Outro titular"})</span>
                                    ) : (
                                      <span>✓ {aiDocResult.extractedName || fullName || "Confirmada"}</span>
                                    )}
                                  </div>
                                </div>

                                {/* 2. CPF / Passaporte */}
                                <div className={`p-2 rounded-lg border ${
                                  aiDocResult.cpfMatches === false || aiDocResult.reservationCpfMatches === false || aiDocResult.documentNumberMatches === false
                                    ? "bg-rose-50/70 border-rose-200 text-rose-900"
                                    : "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                                }`}>
                                  <div className="text-[10px] uppercase font-bold opacity-75">
                                    {isPassportDoc ? "Conferência de Passaporte / Doc" : "Conferência de CPF"}
                                  </div>
                                  <div className="font-bold text-[11px] mt-0.5">
                                    {aiDocResult.cpfMatches === false || aiDocResult.reservationCpfMatches === false || aiDocResult.documentNumberMatches === false
                                      ? `❌ Divergente (${aiDocResult.extractedDocumentNumber || aiDocResult.extractedCpf || "Documento diferente"})`
                                      : `✓ ${aiDocResult.extractedDocumentNumber || aiDocResult.extractedCpf || document || "Compatível"}`}
                                  </div>
                                </div>

                                {/* 3. Data de Nascimento / Idade */}
                                <div className={`p-2 rounded-lg border ${
                                  aiDocResult.birthDateMatches === false
                                    ? "bg-amber-50 border-amber-200 text-amber-900"
                                    : "bg-[#FAF7F2] border-[#E7E0D5] text-[#091E26]"
                                }`}>
                                  <div className="text-[10px] uppercase font-bold opacity-75">Nascimento / Faixa Etária</div>
                                  <div className="font-bold text-[11px] mt-0.5">
                                    {aiDocResult.birthDateMatches === false
                                      ? `⚠️ Divergente (${aiDocResult.extractedBirthDate || "Verificar"})`
                                      : (aiDocResult.calculatedAge !== null && aiDocResult.calculatedAge !== undefined
                                          ? `${aiDocResult.isMinor ? "👶 Menor" : "✓ Maior"} (${aiDocResult.calculatedAge} anos)`
                                          : `✓ ${birthDateInput || "Validada"}`)}
                                  </div>
                                </div>

                                {/* 4. Cidade / Origem */}
                                <div className={`p-2 rounded-lg border ${
                                  aiDocResult.isCamposResident
                                    ? "bg-[#F4EFE7] border-[#C5A059]/50 text-[#091E26]"
                                    : "bg-[#FAF7F2] border-[#E7E0D5] text-[#091E26]"
                                }`}>
                                  <div className="text-[10px] uppercase font-bold opacity-75">Cidade / Naturalidade</div>
                                  <div className="font-bold text-[11px] mt-0.5">
                                    {aiDocResult.isCamposResident
                                      ? "📍 Campos dos Goytacazes/RJ"
                                      : `✓ ${aiDocResult.extractedCity ? `${aiDocResult.extractedCity}${aiDocResult.extractedState ? `/${aiDocResult.extractedState}` : ""}` : (city ? `${city}/${state}` : "Verificada")}`}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {aiDocResult.isCamposResident && (
                              <div className="p-3 bg-[#F4EFE7] border border-[#C5A059]/50 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-[#091E26] shadow-2xs">
                                <div className="flex items-center gap-2.5">
                                  <span className="text-base shrink-0">📍</span>
                                  <div>
                                    <div className="font-bold">Residência / Documento de Campos dos Goytacazes/RJ</div>
                                    <div className="text-[11px] text-[#5B6673]">Origem local confirmada e sincronizada com seu cadastro.</div>
                                  </div>
                                </div>
                                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 font-bold text-[10px] shrink-0 rounded-full">Campos/RJ</Badge>
                              </div>
                            )}

                            {aiDocResult.isMinor && (
                              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2.5 text-xs text-amber-900">
                                <span className="text-base shrink-0">👶</span>
                                <div>
                                  <div className="font-bold">Hóspede Menor de 18 Anos</div>
                                  <div className="text-[11px] text-amber-700">Lembre-se da autorização em cartório conforme o ECA Art. 82.</div>
                                </div>
                              </div>
                            )}

                            {aiDocResult.isLegible !== false &&
                              aiDocResult.identityMatches !== false &&
                              aiDocResult.nameMatches !== false &&
                              aiDocResult.reservationNameMatches !== false &&
                              aiDocResult.cpfMatches !== false && (
                              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2 text-xs text-emerald-800">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span className="font-medium">
                                  {aiDocResult.summary || "Identidade, titularidade da reserva e documento oficial validados com sucesso pela Inteligência Artificial."}
                                </span>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg mx-auto">
                      {/* Opção 1: Galeria ou PDF (Sem capture para liberar seletor de arquivos/PDF e Galeria no celular) */}
                      <label className="cursor-pointer flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border-2 border-dashed border-[#C5A059]/70 bg-white hover:bg-[#F4EFE7] transition-colors shadow-2xs">
                        <div className="w-11 h-11 rounded-xl bg-[#091E26] border border-[#C5A059]/50 flex items-center justify-center text-[#E5C98B] shadow-2xs">
                          {compressing ? <RefreshCw className="w-5 h-5 animate-spin text-[#E5C98B]" /> : <Upload className="w-5 h-5" />}
                        </div>
                        <span className="font-extrabold text-xs sm:text-sm text-[#091E26]">
                          📁 Anexar Foto ou PDF
                        </span>
                        <span className="text-[11px] text-[#5B6673]">
                          RG, CNH, Passaporte ou PDF digital
                        </span>
                        <input
                          type="file"
                          accept="image/*,application/pdf,.pdf"
                          onChange={e => handleFileUpload(e, setDocPhoto, "doc")}
                          className="hidden"
                          disabled={compressing}
                        />
                      </label>

                      {/* Opção 2: Tirar Foto com a Câmera */}
                      <label className="cursor-pointer flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border-2 border-dashed border-[#0F3D4C]/35 bg-white hover:bg-[#FAF7F2] transition-colors shadow-2xs">
                        <div className="w-11 h-11 rounded-xl bg-[#F4EFE7] border border-[#E7E0D5] flex items-center justify-center text-[#0F3D4C] shadow-2xs">
                          {compressing ? <RefreshCw className="w-5 h-5 animate-spin text-[#0F3D4C]" /> : <Camera className="w-5 h-5" />}
                        </div>
                        <span className="font-extrabold text-xs sm:text-sm text-[#091E26]">
                          📷 Tirar Foto com a Câmera
                        </span>
                        <span className="text-[11px] text-[#5B6673]">
                          Fotografar RG, CNH ou Passaporte agora
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={e => handleFileUpload(e, setDocPhoto, "doc")}
                          className="hidden"
                          disabled={compressing}
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {stepError?.step === 2 && (
                <div
                  ref={stepErrorBannerRef}
                  role="alert"
                  aria-live="assertive"
                  tabIndex={-1}
                  className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl flex items-start gap-2.5 text-xs text-rose-950 shadow-2xs animate-in fade-in"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="font-semibold leading-relaxed whitespace-pre-line">{stepError.message}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
                <Button 
                  type="button"
                  variant="outline" 
                  onClick={() => {
                    setStepError(null)
                    setStep(1)
                  }} 
                  className="border-[#E7E0D5] text-[#0F3D4C] font-bold text-xs h-11 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] w-full sm:w-auto"
                >
                  <ArrowLeft className="w-4 h-4 mr-1 text-[#C5A059] shrink-0" /> Voltar
                </Button>
                <Button 
                  type="button"
                  onClick={() => {
                    setStepError(null)
                    if (!docPhoto) {
                      reportStepError(
                        2,
                        "Por favor, anexe a foto ou PDF do seu documento pessoal de identificação (RG, CNH, Passaporte, RNE ou CNH Estrangeira) para continuar.",
                        step2UploadSectionRef.current,
                        "docPhoto"
                      )
                      return
                    }
                    if (aiInspectingDoc) {
                      reportStepError(
                        2,
                        "Aguarde alguns instantes enquanto o robô pericial conclui a conferência do seu documento.",
                        step2UploadSectionRef.current,
                        "docPhoto"
                      )
                      return
                    }
                    if (preCheckinDocAiDuplicateConflict) {
                      reportStepError(2, `Documento Duplicado: ${preCheckinDocAiDuplicateConflict}`, step2UploadSectionRef.current, "docPhoto")
                      return
                    }
                    if (aiDocResult?.isOfficialDocument === false) {
                      reportStepError(
                        2,
                        aiDocResult.invalidDocumentReason ||
                          aiDocResult.mismatchReasons?.[0] ||
                          "O arquivo enviado não foi reconhecido como documento pessoal de identificação (RG, CNH, Passaporte, RNE ou CNH Estrangeira). Por favor, insira um documento seu.",
                        step2UploadSectionRef.current,
                        "docPhoto"
                      )
                      return
                    }
                    if (aiDocResult?.isLegible === false) {
                      reportStepError(
                        2,
                        aiDocResult.legibilityReason || "O documento anexado está ilegível. Por favor, envie outra foto mais nítida ou o PDF original.",
                        step2UploadSectionRef.current,
                        "docPhoto"
                      )
                      return
                    }
                    if (
                      aiDocResult?.identityMatches === false ||
                      aiDocResult?.nameMatches === false ||
                      aiDocResult?.reservationNameMatches === false ||
                      aiDocResult?.cpfMatches === false ||
                      aiDocResult?.reservationCpfMatches === false ||
                      aiDocResult?.documentNumberMatches === false
                    ) {
                      const reasons = Array.isArray(aiDocResult?.mismatchReasons) && aiDocResult.mismatchReasons.length > 0
                        ? aiDocResult.mismatchReasons.join("\n• ")
                        : "O nome ou documento constante na foto não corresponde ao titular desta reserva."
                      reportStepError(
                        2,
                        `Bloqueio Pericial de Titularidade:\n• ${reasons}\nO documento anexado deve pertencer à mesma pessoa titular da ficha. Clique em "Trocar Documento" ou volte ao Passo 1 para corrigir seus dados.`,
                        step2UploadSectionRef.current,
                        "docPhoto"
                      )
                      return
                    }
                    setStepError(null)
                    setStep(3)
                  }} 
                  disabled={isRefreshingToken || aiInspectingDoc}
                  className="w-full sm:w-auto sm:flex-1 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm h-auto min-h-12 py-2.5 px-4 whitespace-normal leading-tight text-center rounded-xl gap-2 shadow-md"
                >
                  <span>
                    {isRefreshingToken
                      ? "Preparando..."
                      : isGovTriagemMode
                      ? "Avançar para Aceite das Regras & Gov.br"
                      : "Avançar para Assinatura Eletrônica"}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#E5C98B] shrink-0" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* ── Passo 3: Assinatura Digital & Validade Jurídica de 2 Horas ── */}
          {step === 3 && (
            <div className="space-y-4 sm:space-y-5">
              <div className="border-b border-[#EFEAE2] pb-3 flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-extrabold text-base text-[#091E26] flex items-center gap-2">
                  <PenTool className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>{isGovTriagemMode ? "3. Regras do Condomínio Soho & Prosseguir para o Gov.br" : "3. Assinatura Digital com Validade Jurídica"}</span>
                </h3>
                {renderAutosaveStatusBadge()}
              </div>

              {isGovTriagemMode ? (
                <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-50 via-[#FAF7F2] to-emerald-50/70 border-2 border-emerald-300 rounded-2xl space-y-2.5 shadow-2xs">
                  <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-xs sm:text-sm">
                    <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>Assinatura Oficial via Gov.br (Sem Dupla Assinatura)</span>
                  </div>
                  <p className="text-xs text-[#1E293B] leading-relaxed">
                    Como o modo <strong>FNRH Digital Oficial (Gov.br)</strong> está ativo, você <strong>não precisa desenhar assinatura na tela nem aguardar código no WhatsApp</strong> nesta etapa.
                  </p>
                  <p className="text-xs text-emerald-900 font-medium leading-relaxed">
                    Basta marcar abaixo a ciência das Regras do Edifício Soho Residence para liberarmos imediatamente sua portaria 24h e garagem, e você será direcionado para concluir a Ficha Nacional no portal <strong>fnrh.turismo.gov.br</strong>.
                  </p>
                </div>
              ) : (
                <>
              {/* CARD DE SESSÃO SEGURA & VALIDADE DE 2 HORAS */}
              <div ref={step3SessionSectionRef} tabIndex={-1}>
              {isTokenSessionExpired ? (
                <div className="p-4 sm:p-5 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-rose-100 text-rose-800 rounded-full text-xs font-bold">
                      <Clock className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <span>Sessão de Assinatura Expirada (2 Horas)</span>
                    </span>
                    <Badge variant="outline" className="bg-white border-rose-300 text-rose-700 text-[10px] font-bold">
                      Tempo Esgotado
                    </Badge>
                  </div>
                  <p className="text-xs text-rose-900 leading-relaxed">
                    Por exigência jurídica da <strong>MP nº 2.200-2/2001</strong> e <strong>Lei 14.063/2020</strong>, esta sessão de assinatura expirou após 2 horas para garantir que é você mesmo no seu dispositivo.
                  </p>
                  <div className="p-3 bg-white/90 rounded-xl border border-rose-200 text-xs text-[#1E293B] flex items-center justify-between gap-3">
                    <span className="font-medium text-[#091E26]">
                      💡 <strong>Fique tranquilo!</strong> Seus dados cadastrais e o documento anexado continuam 100% salvos. Basta renovar por mais 2 horas abaixo:
                    </span>
                  </div>
                  <Button
                    type="button"
                    onClick={() => ensureOrRefreshToken(true)}
                    disabled={isRefreshingToken}
                    className="w-full h-auto min-h-11 py-2.5 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm rounded-xl gap-2 shadow-md"
                  >
                    <RefreshCw className={`w-4 h-4 text-[#E5C98B] shrink-0 ${isRefreshingToken ? 'animate-spin' : ''}`} />
                    <span>{isRefreshingToken ? "Gerando Novo Link..." : "Renovar Sessão / Gerar Mais 2 Horas"}</span>
                  </Button>
                </div>
              ) : (
                <div className="p-4 bg-gradient-to-r from-[#FAF7F2] via-white to-[#F4EFE7] border border-[#C5A059]/45 rounded-2xl space-y-3 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#0F3D4C]" />
                      <span className="font-extrabold text-xs sm:text-sm text-[#091E26]">
                        Sessão de Assinatura Eletrônica Ativa
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <SignatureTokenCountdownBadge
                        expiresAt={tokenExpiresAt}
                        onExpire={handleSignatureTokenExpire}
                      />
                    </div>
                  </div>

                  <p className="text-xs text-[#5B6673] leading-relaxed">
                    Esta sessão possui <strong className="text-[#091E26]">validade máxima de 2 horas</strong> nos termos da <strong className="text-[#091E26]">MP nº 2.200-2/2001</strong> e <strong className="text-[#091E26]">Lei nº 14.063/2020</strong>. Seus metadados forenses de IP, dispositivo e carimbo de tempo serão vinculados ao hash criptográfico SHA-256 da FNRH.
                  </p>

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E0D5] text-xs">
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0F3D4C] hover:text-[#091E26] bg-white hover:bg-[#FAF7F2] px-3 py-1.5 rounded-lg border border-[#C5A059]/50 transition-colors shadow-2xs"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#C5A059]" />
                      <span>{copiedLink ? "✓ Link Copiado!" : "Copiar Link para Celular"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => ensureOrRefreshToken(true)}
                      disabled={isRefreshingToken}
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#5B6673] hover:text-[#091E26] hover:bg-[#F4EFE7] px-2.5 py-1.5 rounded-lg transition-colors"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshingToken ? 'animate-spin' : ''}`} />
                      <span>Reiniciar 2 Horas</span>
                    </button>
                  </div>
                </div>
              )}
              </div>

              {/* 1º PASSO DA ETAPA 3: Autenticação de Posse via WhatsApp (2FA) */}
              <div
                ref={step3OtpSectionRef}
                tabIndex={-1}
                className={`p-4 sm:p-5 bg-gradient-to-r from-emerald-50/85 via-[#FAF7F2] to-emerald-50/50 border rounded-2xl space-y-3.5 shadow-2xs transition-colors ${
                  stepError?.step === 3 && stepError.field === "otp"
                    ? "border-rose-400 ring-2 ring-rose-500/20"
                    : "border-emerald-300/80"
                }`}
              >
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
                      <WhatsAppIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="font-extrabold text-xs sm:text-sm text-[#091E26] block leading-tight">
                        1º Código de Segurança no WhatsApp (2FA)
                      </span>
                      <span className="text-[11px] text-[#5B6673] block mt-0.5">
                        {otpSent
                          ? (otpChannel === "whatsapp" 
                              ? `Enviado para o WhatsApp de ${fullName ? fullName.split(" ")[0] : `Hóspede ${selectedGuestIndex}`}: ${otpMaskedPhone || phone || ""}` 
                              : `Enviado para o e-mail de ${fullName ? fullName.split(" ")[0] : `Hóspede ${selectedGuestIndex}`}: ${otpMaskedEmail || email || ""}`)
                          : `Será enviado para o WhatsApp de ${fullName ? fullName.split(" ")[0] : `Hóspede ${selectedGuestIndex}`}: ${phone || "não informado"}`}
                        {" "}
                        <button
                          type="button"
                          onClick={() => {
                            setStepError(null)
                            setStep(1)
                          }}
                          className="underline font-semibold text-emerald-800 hover:text-emerald-950 ml-1"
                        >
                          (alterar celular)
                        </button>
                      </span>
                    </div>
                  </div>
                  {otpVerified && whatsappOtpInput.length === 6 ? (
                    <Badge className="bg-emerald-600 text-white border-emerald-600 text-[10px] font-bold py-0.5 px-2.5 rounded-full flex items-center gap-1 shadow-2xs">
                      <CheckCircle2 className="w-3 h-3 text-white" />
                      ✓ Código Autenticado
                    </Badge>
                  ) : whatsappOtpInput.length === 6 ? (
                    <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px] font-bold py-0.5 px-2 rounded-full flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      Código Preenchido
                    </Badge>
                  ) : otpSent ? (
                    <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] font-bold py-0.5 px-2 rounded-full flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-600" />
                      Aguardando Código
                    </Badge>
                  ) : (
                    <Badge className="bg-[#FAF7F2] text-[#5B6673] border border-[#E7E0D5] text-[10px] font-bold py-0.5 px-2 rounded-full">
                      Passo 1 • Pendente
                    </Badge>
                  )}
                </div>

                <p className="text-xs text-[#5B6673] leading-relaxed">
                  {otpSent
                    ? "Primeiro confirme o código de 6 dígitos enviado (toque em 'Preencher na Tela' no WhatsApp ou digite abaixo). Em seguida, basta assinar no quadro logo abaixo:"
                    : "Primeiro clique em 'Enviar Código no WhatsApp' abaixo (ou digite o código caso já tenha recebido nos últimos 10 minutos). Assim você volta do WhatsApp antes de assinar:"}
                </p>

                {/* Mensagens de Sucesso ou Erro do OTP */}
                {otpSuccessMessage && (
                  <div role="status" aria-live="polite" className="text-xs font-semibold text-emerald-800 bg-emerald-100/90 border border-emerald-300 rounded-xl p-2.5 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{otpSuccessMessage}</span>
                  </div>
                )}

                {otpError && (
                  <div id="precheckin-otp-error" role="alert" className="text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-xl p-2.5 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{otpError}</span>
                  </div>
                )}

                {/* Input de Código OTP de 6 Dígitos & Botões de Ação */}
                <div className="flex flex-col sm:flex-row items-center gap-3">
                  <div className="relative w-full sm:w-60">
                    <Input
                      ref={step3OtpInputRef}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="done"
                      maxLength={6}
                      value={whatsappOtpInput}
                      onChange={e => {
                        const val = e.target.value.replace(/\D/g, "").slice(0, 6)
                        setWhatsappOtpInput(val)
                        if (val.length < 6) setOtpVerified(false)
                        setOtpError(null)
                        clearStepError("otp")
                      }}
                      aria-label="Código de segurança de 6 dígitos"
                      aria-invalid={otpError || (stepError?.step === 3 && stepError.field === "otp") ? "true" : "false"}
                      aria-describedby={otpError ? "precheckin-otp-error" : undefined}
                      placeholder="000000"
                      className={`text-center font-mono text-xl sm:text-2xl tracking-[0.4em] font-black h-12 bg-white border-2 rounded-xl shadow-inner text-[#091E26] ${
                        otpError || (stepError?.step === 3 && stepError.field === "otp")
                          ? "border-rose-400 focus:border-rose-600 focus:ring-rose-500"
                          : "border-emerald-300 focus:border-emerald-600 focus:ring-emerald-500"
                      }`}
                    />
                    {whatsappOtpInput.length === 6 && (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 absolute right-3 top-3.5" />
                    )}
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText()
                          const digits = (text || "").replace(/\D/g, "").slice(0, 6)
                          if (digits) {
                            setWhatsappOtpInput(digits)
                            setOtpError(null)
                            clearStepError("otp")
                          } else {
                            setOtpError("Nenhum código numérico encontrado na área de transferência.")
                          }
                        } catch {
                          setOtpError("Toque e segure no campo 000000 e selecione 'Colar'.")
                        }
                      }}
                      className="text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-300 rounded-xl h-auto min-h-12 py-2 px-3.5 whitespace-normal leading-tight gap-1.5 flex-1 sm:flex-none shadow-2xs"
                    >
                      <Copy className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>📋 Colar</span>
                    </Button>

                    <OtpResendButton
                      cooldownUntilMs={otpCooldownUntilMs}
                      otpSent={otpSent}
                      otpLoading={otpLoading}
                      onResend={handleResendWhatsappOtp}
                    />
                  </div>
                </div>

                {/* Link de Contingência: Receber por E-mail */}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] pt-2 border-t border-emerald-200/60 text-[#5B6673]">
                  <span>Não recebeu o código no WhatsApp?</span>
                  <button
                    type="button"
                    onClick={() => handleSendOtp("email", true)}
                    disabled={otpLoading}
                    className="text-[#0F3D4C] hover:text-[#091E26] font-bold hover:underline"
                  >
                    Receber código por E-mail →
                  </button>
                </div>
              </div>

              {/* 2º PASSO DA ETAPA 3: CANVAS DE ASSINATURA ELETRÔNICA */}
              <div
                ref={step3SignatureSectionRef}
                tabIndex={-1}
                className="space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-xs sm:text-sm text-[#091E26] flex items-center gap-1.5">
                      <PenTool className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
                      <span>2º Assinatura Eletrônica na Tela *</span>
                    </span>
                    <p className="text-xs text-[#5B6673] leading-relaxed mt-0.5">
                      Assine com o dedo ou mouse na área abaixo confirmando a exatidão dos seus dados:
                    </p>
                  </div>
                  {signatureData ? (
                    <Badge className="bg-emerald-600 text-white border-emerald-600 text-[10px] font-bold py-0.5 px-2.5 rounded-full flex items-center gap-1 shadow-2xs">
                      <CheckCircle2 className="w-3 h-3 text-white" />
                      ✓ Assinatura Registrada
                    </Badge>
                  ) : (
                    <Badge className="bg-[#FAF7F2] text-[#5B6673] border border-[#E7E0D5] text-[10px] font-bold py-0.5 px-2 rounded-full">
                      Passo 2 • Pendente
                    </Badge>
                  )}
                </div>

                <div className={`bg-white rounded-2xl p-2 border-2 overflow-hidden relative touch-none shadow-inner transition-colors ${
                  stepError?.step === 3 && stepError.field === "signature"
                    ? "border-rose-400 ring-2 ring-rose-500/20"
                    : signatureData
                    ? "border-emerald-300 focus-within:border-[#C5A059]"
                    : "border-[#E7E0D5] focus-within:border-[#C5A059]"
                }`}>
                  {isTokenSessionExpired && (
                    <div className="absolute inset-0 bg-[#091E26]/75 backdrop-blur-2xs z-10 flex flex-col items-center justify-center text-center p-4 space-y-2">
                      <Clock className="w-6 h-6 text-[#E5C98B]" />
                      <span className="text-xs font-bold text-white max-w-xs">
                        Sessão de assinatura de 2 horas expirada.
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => ensureOrRefreshToken(true)}
                        disabled={isRefreshingToken}
                        className="bg-[#C5A059] text-[#091E26] hover:bg-[#b58e45] text-xs font-extrabold rounded-xl h-8 px-3"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingToken ? 'animate-spin' : ''}`} />
                        <span>Renovar Sessão (+2h)</span>
                      </Button>
                    </div>
                  )}

                  {!signatureData && !isDrawing && !isTokenSessionExpired && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <span className="text-xs font-semibold text-[#5B6673]/55 select-none">
                        ✍️ Desenhe sua assinatura aqui
                      </span>
                    </div>
                  )}

                  <canvas 
                    ref={canvasRef}
                    width={680}
                    height={260}
                    onPointerDown={startDrawing}
                    onPointerMove={draw}
                    onPointerUp={stopDrawing}
                    onPointerCancel={stopDrawing}
                    onLostPointerCapture={stopDrawing}
                    style={{ touchAction: "none" }}
                    aria-label="Área para assinatura eletrônica com dedo ou mouse"
                    className="w-full h-40 cursor-crosshair bg-white touch-none select-none block"
                  />
                  <button
                    type="button"
                    onClick={clearCanvas}
                    disabled={isTokenSessionExpired}
                    className="absolute bottom-2 right-2 min-h-[34px] text-[11px] bg-[#FAF7F2] hover:bg-[#F4EFE7] border border-[#E7E0D5] text-[#0F3D4C] font-bold px-3 py-1 rounded-lg transition-colors disabled:opacity-30"
                  >
                    Limpar Assinatura
                  </button>
                </div>
              </div>
              </>
              )}

              {/* 🔒 Card de Segurança da Informação & Conformidade LGPD */}
              <div className="p-4 sm:p-5 bg-gradient-to-br from-[#091E26] via-[#0D2B36] to-[#091E26] border border-[#C5A059]/45 rounded-2xl text-slate-200 space-y-3 shadow-lg">
                <div className="flex items-center gap-2 text-[#E5C98B] font-extrabold text-sm">
                  <Lock className="w-5 h-5 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>Seus dados e documentos estão protegidos</span>
                </div>
                <p className="text-xs text-slate-200/90 leading-relaxed">
                  Suas informações são coletadas para cumprimento de obrigação legal regulatória (FNRH - Lei Geral do Turismo nº 11.771/2008 e Decreto nº 7.381/2010) e execução do contrato de hospedagem (Art. 7º, II e V da LGPD).
                </p>
                <div className="space-y-1.5 text-[11px] text-slate-200/90 bg-[#07161D]/75 p-3 rounded-xl border border-[#C5A059]/25">
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-[#E5C98B]">• Segurança:</span>
                    <span>O tráfego e o armazenamento são protegidos por criptografia de ponta a ponta.</span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-[#E5C98B]">• Uso restrito:</span>
                    <span>Acesso limitado exclusivamente à gestão da hospedagem e autoridades competentes conforme exigido em lei. Seus dados nunca são comercializados.</span>
                  </div>
                  <div className="flex items-start gap-1.5">
                    <span className="font-bold text-[#E5C98B]">• Seus direitos:</span>
                    <span>Você pode revisar ou atualizar seus dados cadastrais a qualquer momento.</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="text-[11px] text-[#E5C98B] hover:text-white cursor-pointer hover:underline flex items-center gap-1.5 font-semibold"
                  onClick={() => { setTermsModalTab("rules"); setTermsModalOpen(true); }}
                >
                  <FileText className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                  <span>Acesse nossa Política de Privacidade para mais detalhes</span>
                </button>
              </div>

              {/* 📜 3º PASSO DA ETAPA 3: Checkboxes Regulatórios e LGPD */}
              <div
                ref={step3LegalSectionRef}
                tabIndex={-1}
                className={`space-y-2.5 p-4 bg-[#FAF7F2] rounded-2xl border transition-colors ${
                  stepError?.step === 3 && stepError.field === "legal"
                    ? "border-rose-400 ring-2 ring-rose-500/20"
                    : "border-[#E7E0D5]"
                }`}
              >
                {/* Checkbox 1: Obrigatório */}
                <label className={`flex items-start gap-3 p-3.5 rounded-xl border transition-all cursor-pointer select-none ${
                  legalDeclarationAccepted
                    ? "bg-emerald-50/85 border-emerald-300 text-emerald-950 ring-2 ring-emerald-500/20"
                    : stepError?.step === 3 && stepError.field === "legal"
                    ? "bg-rose-50/60 border-rose-300"
                    : "bg-white border-[#E7E0D5] hover:border-[#C5A059]/70"
                }`}>
                  <input 
                    ref={step3LegalCheckboxRef}
                    type="checkbox" 
                    checked={legalDeclarationAccepted} 
                    onChange={e => {
                      setLegalDeclarationAccepted(e.target.checked)
                      setAcceptedHouseRules(e.target.checked)
                      setAcceptedContract(e.target.checked)
                      if (e.target.checked) clearStepError("legal")
                    }}
                    aria-invalid={stepError?.step === 3 && stepError.field === "legal" ? "true" : "false"}
                    required
                    className="w-5 h-5 rounded border-[#C5A059] accent-emerald-600 text-emerald-600 focus:ring-emerald-500 mt-0.5 shrink-0"
                  />
                  <div className="text-xs text-[#1E293B] leading-relaxed">
                    <span className="font-extrabold text-[#091E26] block mb-0.5">
                      {isGovTriagemMode ? "Declaração Obrigatória de Veracidade e LGPD *" : "3º Declaração Obrigatória de Veracidade e LGPD *"}
                    </span>
                    <p className="text-[#1E293B] font-medium">
                      Declaro que as informações prestadas são verdadeiras e estou ciente dos termos de hospedagem e política de privacidade/LGPD.
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-3 text-[11px]">
                      <button 
                        type="button" 
                        onClick={(e) => { e.preventDefault(); setTermsModalTab("rules"); setTermsModalOpen(true); }}
                        className="text-[#0F3D4C] hover:text-[#091E26] underline decoration-[#C5A059] underline-offset-2 font-bold inline cursor-pointer"
                      >
                        [Regras do Edifício]
                      </button>
                      <button 
                        type="button" 
                        onClick={(e) => { e.preventDefault(); setTermsModalTab("contract"); setTermsModalOpen(true); }}
                        className="text-[#0F3D4C] hover:text-[#091E26] underline decoration-[#C5A059] underline-offset-2 font-bold inline cursor-pointer"
                      >
                        [Termos de Hospedagem]
                      </button>
                    </div>
                  </div>
                </label>

                {/* Checkbox 2: Opcional (Opt-in Marketing) */}
                <label className={`flex items-start gap-3 p-3.5 rounded-xl border transition-all cursor-pointer select-none ${
                  optInMarketing ? "bg-[#F4EFE7] border-[#C5A059]/70 text-[#091E26] ring-2 ring-[#C5A059]/20" : "bg-white border-[#E7E0D5] hover:border-[#C5A059]/70"
                }`}>
                  <input 
                    type="checkbox" 
                    checked={optInMarketing} 
                    onChange={e => setOptInMarketing(e.target.checked)}
                    className="w-4 h-4 rounded border-[#C5A059] accent-[#0F3D4C] text-[#0F3D4C] focus:ring-[#0F3D4C] mt-0.5 shrink-0"
                  />
                  <div className="text-xs text-[#1E293B] leading-relaxed">
                    <span className="font-extrabold text-[#091E26] block mb-0.5">
                      Comunicações e Benefícios Exclusivos (Opcional)
                    </span>
                    <p className="text-[#5B6673]">
                      Aceito receber novidades, benefícios e comunicações sobre futuras estadias via WhatsApp ou E-mail.
                    </p>
                  </div>
                </label>
              </div>

              {/* Checklist discreto de itens da Etapa 3 (clicável para rolar até qualquer pendência) */}
              {(() => {
                const otpDone = whatsappOtpInput.trim().length === 6 && !otpError
                const sigDone = Boolean(signatureData)
                const legalDone = Boolean(legalDeclarationAccepted)
                const items = isGovTriagemMode
                  ? [{ key: "legal", label: "Declaração LGPD", done: legalDone, ref: step3LegalSectionRef }]
                  : [
                      { key: "otp", label: "1. Código WhatsApp", done: otpDone, ref: step3OtpSectionRef },
                      { key: "sig", label: "2. Assinatura na tela", done: sigDone, ref: step3SignatureSectionRef },
                      { key: "legal", label: "3. Declaração LGPD", done: legalDone, ref: step3LegalSectionRef }
                    ]
                const hasAnyPending = items.some((it) => !it.done) || (!isGovTriagemMode && isTokenSessionExpired)
                if (!hasAnyPending) return null
                return (
                  <div className="p-3 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl space-y-2">
                    <span className="text-[11px] font-bold text-[#0F3D4C] block">
                      Itens necessários para finalizar (toque em um item pendente para ir até ele):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {!isGovTriagemMode && isTokenSessionExpired && (
                        <button
                          type="button"
                          onClick={() => step3SessionSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-800 border border-rose-300 hover:bg-rose-100 transition-colors"
                        >
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Renovar sessão (2h)</span>
                        </button>
                      )}
                      {items.map((it) => (
                        <button
                          key={it.key}
                          type="button"
                          onClick={() => it.ref.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                            it.done
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : "bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100"
                          }`}
                        >
                          {it.done ? (
                            <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                          )}
                          <span>{it.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })()}

              {stepError?.step === 3 && (
                <div
                  ref={stepErrorBannerRef}
                  role="alert"
                  aria-live="assertive"
                  tabIndex={-1}
                  className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-2xl flex items-start gap-2.5 text-xs text-rose-950 shadow-2xs animate-in fade-in"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="font-semibold leading-relaxed whitespace-pre-line">{stepError.message}</span>
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
                <Button 
                  type="button"
                  variant="outline" 
                  onClick={() => {
                    setStepError(null)
                    setStep(2)
                  }} 
                  className="border-[#E7E0D5] text-[#0F3D4C] font-bold text-xs h-11 sm:h-12 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] hover:border-[#C5A059] w-full sm:w-auto"
                >
                  <ArrowLeft className="w-4 h-4 mr-1 text-[#C5A059] shrink-0" /> Voltar
                </Button>
                <Button 
                  type="button"
                  disabled={loading}
                  onClick={handleSubmit} 
                  className="w-full sm:w-auto sm:flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm h-auto min-h-12 py-2.5 px-4 whitespace-normal leading-tight text-center rounded-xl gap-2 shadow-md shadow-emerald-600/20 disabled:opacity-60 disabled:cursor-wait"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    {loading 
                      ? (isGovTriagemMode ? "Salvando Portaria e Abrindo Gov.br..." : "Gerando Ficha e Auditoria...")
                      : (!isGovTriagemMode && isTokenSessionExpired)
                      ? "Sessão Expirada - Renove Acima para Concluir" 
                      : isGovTriagemMode
                      ? "Confirmar Dados da Portaria e Prosseguir para o Gov.br (FNRH)"
                      : "Confirmar Check-in e Gerar Ficha"}
                  </span>
                </Button>
              </div>
            </div>
          )}
        </Card>
      </main>

      {/* Rodapé institucional CorpFlats */}
      <footer className="bg-white border-t border-[#E7E0D5] py-6 px-4 text-center text-xs text-[#5B6673] space-y-1.5 mt-auto">
        <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
          <CorpFlatsIcon className="w-6 h-6" />
          <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
          <span className="text-[#D6CCBD]">•</span>
          <span className="text-[#5B6673] font-semibold text-xs">Check-in Digital</span>
        </div>
        <p className="text-[10.5px] text-[#5B6673]/80">
          Edifício Soho Residence Service • Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ • Portaria 24 horas
        </p>
      </footer>

      {/* Modal: Regras da Casa & Termos Contratuais (Com Abas — Harmonizado com Área do Hóspede) */}
      <Dialog open={termsModalOpen} onOpenChange={setTermsModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto bg-white border border-[#E7E0D5] text-[#091E26] rounded-[26px] p-5 sm:p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-extrabold text-[#091E26]">
              <ShieldCheck className="w-5 h-5 text-[#0F3D4C] shrink-0" />
              Regras da Casa & Termos Contratuais
            </DialogTitle>
            <DialogDescription className="text-xs text-[#5B6673]">
              Consulte as regras de convivência do imóvel e as cláusulas contratuais da sua estadia na {brandName}.
            </DialogDescription>
          </DialogHeader>

          {/* Abas de Navegação */}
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
              settings?.houseRules || "Regras de Convivência:\n• Check-in a partir das 14h / Check-out até 12h.\n• Acesso da Equipe & Não Perturbe: Nossa equipe pode entrar (com anúncio na porta) para conferência de frigobar, limpeza (quando contratada) e remoção de louças do café (a partir das 10h). Caso não deseje a entrada, ative o Modo Não Perturbe no Portal do Hóspede ou na TV do flat — se desativado, entendemos que está autorizado.\n• Silêncio após às 22h.\n• Proibido fumar dentro dos apartamentos e nas áreas comuns fechadas.\n• Utilização do estacionamento rotativo em vagas disponíveis."
            ) : (
              settings?.contractTerms || "Termos e Condições de Locação por Temporada:\n• A locação tem finalidade estritamente residencial por temporada (Lei 8.245/91).\n• O hóspede se compromete a zelar pelo imóvel e seus equipamentos."
            )}
          </div>

          <DialogFooter className="flex flex-col sm:flex-row gap-2 pt-2">
            <Button 
              type="button" 
              onClick={() => {
                setAcceptedHouseRules(true)
                setAcceptedContract(true)
                setTermsModalOpen(false)
              }} 
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs h-11 rounded-xl shadow-md"
            >
              ✓ Li e Aceito Ambos os Termos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {reservation && (
        <ConvertToRequesterModal
          open={convertToRequesterOpen}
          onOpenChange={setConvertToRequesterOpen}
          reservationCode={reservation.code || code}
          flatNumber={reservation.flatNumber || reservation.flatId}
          guestCount={reservation.guestCount || reservation.adults || 1}
          channelLabel={formatChannelName(reservation.channel)}
          initialRequesterName={reservation.guestName || fullName || ""}
          initialRequesterPhone={reservation.guestPhone || phone || ""}
          initialRequesterEmail={reservation.guestEmail || email || ""}
          onConverted={(result) => {
            setLocation(result.requesterPortalUrl, { replace: true })
          }}
        />
      )}
    </div>
  )
}
