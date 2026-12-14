import { useState, useEffect, useRef, useMemo, useCallback, useId } from "react"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import {
  Send,
  Filter,
  RotateCcw,
  Users,
  Search,
  Plus,
  Check,
  X,
  Clock,
  Calendar,
  CalendarClock,
  MapPin,
  Building2,
  Sparkles,
  MessageSquare,
  CheckCircle2,
  AlertTriangle,
  Pause,
  Play,
  Square,
  History,
  Eye,
  Phone,
  UserPlus,
  UserMinus,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  ShieldCheck,
  RefreshCw,
  Layers,
  Info,
  Zap
} from "lucide-react"
import { PowerOutageMonitorPanel } from "@/components/power-outage-monitor-panel"

interface BroadcastGuest {
  guestKey: string
  guestId?: number | string | null
  reservationId?: number | string | null
  reservationCode?: string | null
  name: string
  firstName: string
  fullName: string
  phone: string
  formattedPhone: string
  isValidWhatsapp: boolean
  document?: string
  email?: string
  city: string
  state: string
  localityKey: string
  localityLabel: string
  channel: string
  channelLabel: string
  flatNumber: string
  unitsLabel: string
  checkinDate: string
  checkinTime: string
  checkoutDate: string
  checkoutTime: string
  moment: "pre_checkin" | "in_house" | "post_checkout"
  checkinStatus: "completed" | "pending"
  totalStays: number
  recurrence: "first_stay" | "recurring"
  companyName?: string
  deduplicatedCount?: number
  groupedReservationCodes?: string[]
  originType: "filter" | "manual"
}

interface LocalityOption {
  key: string
  city: string
  state: string
  label: string
  count: number
}

interface StateOption {
  state: string
  count: number
}

interface ChannelOption {
  id: string
  label: string
  count: number
}

interface FlatOption {
  id: number | string
  number: string
  label: string
  colName?: string
}

interface BroadcastCampaignRecipient extends BroadcastGuest {
  status: "pending" | "sending" | "sent" | "failed"
  sentAt?: string | null
  processedAt?: string | null
  error?: string | null
  renderedMessage?: string
}

interface BroadcastCampaign {
  id: string
  name: string
  messageTemplate: string
  minDelaySeconds: number
  maxDelaySeconds: number
  status: "scheduled" | "running" | "paused" | "completed" | "cancelled"
  scheduleMode?: "now" | "scheduled"
  scheduledAt?: string | null
  scheduledDate?: string | null
  scheduledTime?: string | null
  scheduledTimeZone?: string | null
  startedAt?: string | null
  triggeredByScheduler?: boolean
  startedManuallyEarly?: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
  completedAt?: string | null
  totalCount: number
  sentCount: number
  failedCount: number
  pendingCount: number
  filtersSnapshot?: {
    filteredCount: number
    excludedCount: number
    manualCount: number
    finalCount: number
  }
  recipients?: BroadcastCampaignRecipient[]
}

interface BroadcastFilters {
  moments: string[]
  // Pré-check-in
  preCheckinMode: "all" | "next_hours" | "next_days" | "custom_dates"
  preCheckinHours: number
  preCheckinDays: number
  preCheckinStartDate: string
  preCheckinEndDate: string
  // In-house
  inHouseMode: "all" | "entered_last_hours" | "entered_last_days" | "leaving_next_hours" | "leaving_next_days"
  inHouseHours: number
  inHouseDays: number
  inHouseLeavingHours: number
  inHouseLeavingDays: number
  // Pós-check-out
  postCheckoutMode: "all" | "last_hours" | "last_days" | "custom_dates"
  postCheckoutHours: number
  postCheckoutDays: number
  postCheckoutStartDate: string
  postCheckoutEndDate: string
  // Categorias adicionais
  channels: string[]
  cities: string[]
  states: string[]
  flats: string[]
  checkinStatus: "all" | "completed" | "pending"
  recurrence: "all" | "first_stay" | "recurring"
  onlyValidWhatsapp: boolean
}

const DEFAULT_FILTERS: BroadcastFilters = {
  moments: ["in_house"],
  preCheckinMode: "all",
  preCheckinHours: 24,
  preCheckinDays: 7,
  preCheckinStartDate: "",
  preCheckinEndDate: "",
  inHouseMode: "all",
  inHouseHours: 24,
  inHouseDays: 3,
  inHouseLeavingHours: 24,
  inHouseLeavingDays: 3,
  postCheckoutMode: "last_days",
  postCheckoutHours: 24,
  postCheckoutDays: 30,
  postCheckoutStartDate: "",
  postCheckoutEndDate: "",
  channels: [],
  cities: [],
  states: [],
  flats: [],
  checkinStatus: "all",
  recurrence: "all",
  onlyValidWhatsapp: true
}

const DYNAMIC_VARIABLES = [
  { tag: "{{primeiro_nome}}", label: "Primeiro Nome", sample: "Carlos" },
  { tag: "{{nome_completo}}", label: "Nome Completo", sample: "Carlos Eduardo Mendes" },
  { tag: "{{unidade}}", label: "Unidade / Flat", sample: "509" },
  { tag: "{{data_checkin}}", label: "Data Check-in", sample: "10/11/2026" },
  { tag: "{{data_checkout}}", label: "Data Check-out", sample: "14/11/2026" },
  { tag: "{{canal}}", label: "Canal de Origem", sample: "Site Próprio" }
]

const QUICK_BROADCAST_TEMPLATES = [
  {
    id: "aviso_manutencao",
    label: "🔧 Aviso Operacional / Manutenção no Condomínio",
    text: `Olá, *{{primeiro_nome}}*! Tudo bem?\n\nPassando para informar um aviso operacional importante referente à sua estadia no *Flat {{unidade}}*:\n\n📍 *[Descreva aqui o aviso ou manutenção programada]*\n\nQualquer dúvida ou necessidade, nossa equipe está à disposição por aqui!`
  },
  {
    id: "pre_checkin_boas_vindas",
    label: "🔑 Boas-vindas & Preparação de Chegada (Pré-Check-in)",
    text: `Olá, *{{primeiro_nome}}*! Estamos ansiosos para receber você na *CorpFlats*!\n\nSua reserva para o *Flat {{unidade}}* com entrada em *{{data_checkin}}* e saída em *{{data_checkout}}* (via *{{canal}}*) já está sendo preparada com todo carinho.\n\nCaso precise de alguma orientação para a chegada, basta responder esta mensagem!`
  },
  {
    id: "pos_checkout_satisfacao",
    label: "⭐ Pós-Check-out: Agradecimento & Itens Esquecidos",
    text: `Olá, *{{primeiro_nome}}*! Foi um prazer receber você no *Flat {{unidade}}* até *{{data_checkout}}*.\n\nEsperamos que tenha feito uma excelente viagem de retorno! Passando para saber se correu tudo bem na sua estadia e se ficou algum pertence no apartamento.\n\nSerá uma alegria receber você novamente em breve!`
  },
  {
    id: "remarketing_retorno",
    label: "🎁 Remarketing / Condição Especial de Retorno",
    text: `Olá, *{{primeiro_nome}}*! Tudo bem?\n\nSentimos sua falta aqui na *CorpFlats*! Vimos que sua última hospedagem conosco foi no *Flat {{unidade}}* e preparamos uma condição especial para sua próxima vinda a Campos dos Goytacazes.\n\nSe já tiver novas datas planejadas, me chame aqui para garantirmos sua tarifa direta exclusiva!`
  }
]

const BROADCAST_TIMEZONE = "America/Sao_Paulo"

function formatDateBrShort(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || ""
  const [y, m, d] = isoDate.split("-")
  return `${d}/${m}/${y}`
}

function getZonedDateTimeParts(epochMs: number, timeZone: string = BROADCAST_TIMEZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(epochMs))
  const readPart = (type: string) => Number(parts.find(p => p.type === type)?.value || 0)
  const year = readPart("year")
  const month = readPart("month")
  const day = readPart("day")
  const rawHour = readPart("hour")
  const hour = rawHour === 24 ? 0 : rawHour
  const minute = readPart("minute")
  const second = readPart("second")
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    timeStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
  }
}

function resolveScheduleInTimeZone(
  dateStr: string,
  timeStr: string,
  timeZone: string = BROADCAST_TIMEZONE
): { epochMs: number; iso: string; dstAdjusted: boolean } | null {
  const cleanDate = dateStr.trim()
  const cleanTime = timeStr.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate) || !/^\d{2}:\d{2}(:\d{2})?$/.test(cleanTime)) {
    return null
  }
  const [y, m, d] = cleanDate.split("-").map(Number)
  const [hh, mm, ss = 0] = cleanTime.split(":").map(Number)
  const calendarCheck = new Date(Date.UTC(y, m - 1, d))
  if (
    calendarCheck.getUTCFullYear() !== y ||
    calendarCheck.getUTCMonth() + 1 !== m ||
    calendarCheck.getUTCDate() !== d ||
    hh < 0 || hh > 23 || mm < 0 || mm > 59
  ) {
    return null
  }

  const temporalApi = (globalThis as any).Temporal
  if (temporalApi?.ZonedDateTime) {
    const inputStr = `${cleanDate}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}[${timeZone}]`
    let dstAdjusted = false
    try {
      temporalApi.ZonedDateTime.from(inputStr, { disambiguation: "reject" })
    } catch (err) {
      if (err instanceof RangeError) dstAdjusted = true
    }
    const resolved = temporalApi.ZonedDateTime.from(inputStr, { disambiguation: "compatible" })
    const epochMs = Number(resolved.epochMilliseconds)
    return { epochMs, iso: new Date(epochMs).toISOString(), dstAdjusted }
  }

  const desiredUtcGuess = Date.UTC(y, m - 1, d, hh, mm, ss)
  let candidate = desiredUtcGuess
  for (let iter = 0; iter < 3; iter++) {
    const zoned = getZonedDateTimeParts(candidate, timeZone)
    const zonedAsUtc = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second)
    const diffMs = desiredUtcGuess - zonedAsUtc
    if (diffMs === 0) break
    candidate += diffMs
  }
  return { epochMs: candidate, iso: new Date(candidate).toISOString(), dstAdjusted: false }
}

function getDefaultScheduleSlot(offsetMinutes: number = 60, timeZone: string = BROADCAST_TIMEZONE) {
  const futureMs = Date.now() + offsetMinutes * 60 * 1000
  const roundedMs = Math.ceil(futureMs / (5 * 60 * 1000)) * (5 * 60 * 1000)
  const parts = getZonedDateTimeParts(roundedMs, timeZone)
  return { date: parts.dateStr, time: parts.timeStr }
}

function getTomorrowScheduleSlot(timeStr: string, timeZone: string = BROADCAST_TIMEZONE) {
  const nowParts = getZonedDateTimeParts(Date.now(), timeZone)
  const tomorrowNoon = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1, 15, 0, 0)
  const tomorrowParts = getZonedDateTimeParts(tomorrowNoon, timeZone)
  return { date: tomorrowParts.dateStr, time: timeStr }
}

function formatScheduledDateTimePtBr(isoStr?: string | null, timeZone: string = BROADCAST_TIMEZONE): string {
  if (!isoStr) return ""
  const parsed = new Date(isoStr)
  if (Number.isNaN(parsed.getTime())) return ""
  return parsed.toLocaleString("pt-BR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  })
}

function formatRelativeCountdown(targetMs: number, nowMs: number): string {
  const diffMs = targetMs - nowMs
  if (diffMs <= 0) return "Pronto para iniciar"
  const totalMinutes = Math.ceil(diffMs / 60000)
  if (totalMinutes < 2) return "Em ~1 min"
  if (totalMinutes < 60) return `Em ${totalMinutes} min`
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (hours < 24) {
    return mins > 0 ? `Em ${hours}h ${mins}min` : `Em ${hours}h`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `Em ${days}d ${remHours}h` : `Em ${days} dia${days === 1 ? "" : "s"}`
}

function renderClientPreview(templateText: string, guest: BroadcastGuest | null): string {
  if (!templateText) return ""
  const g = guest || {
    firstName: "Carlos",
    fullName: "Carlos Eduardo Mendes",
    name: "Carlos Eduardo Mendes",
    unitsLabel: "509",
    flatNumber: "509",
    checkinDate: new Date().toISOString().slice(0, 10),
    checkoutDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
    channelLabel: "Site Próprio"
  }
  const firstName = (g.firstName || (g.name || "Hóspede").trim().split(/\s+/)[0] || "Hóspede").trim()
  const fullName = (g.fullName || g.name || "Hóspede").trim()
  const unit = (g.unitsLabel || g.flatNumber || "").trim()
  const checkin = formatDateBrShort(g.checkinDate).trim()
  const checkout = formatDateBrShort(g.checkoutDate).trim()
  const canal = (g.channelLabel || "Site Próprio").trim()

  return templateText
    .split("{{primeiro_nome}}").join(firstName)
    .split("{{nome_completo}}").join(fullName)
    .split("{{unidade}}").join(unit)
    .split("{{quarto}}").join(unit)
    .split("{{data_checkin}}").join(checkin)
    .split("{{data_checkout}}").join(checkout)
    .split("{{canal}}").join(canal)
    .split("{{canal_reserva}}").join(canal)
}

interface WhatsAppFormatSpan {
  type: "*" | "_" | "~"
  start: number
  end: number
  content: string
}

interface ProtectedRange {
  start: number
  end: number
}

function stripUrlTrailingChars(rawUrl: string): { cleanUrl: string; trailing: string } {
  const trailingMatch = rawUrl.match(/[.,;:!?)*_~]+$/)
  if (!trailingMatch) {
    return { cleanUrl: rawUrl, trailing: "" }
  }
  return {
    cleanUrl: rawUrl.slice(0, -trailingMatch[0].length),
    trailing: trailingMatch[0]
  }
}

function getProtectedRanges(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = []
  const tokenRegex = /(`[^`\n]+`|https?:\/\/[^\s<]+)/g
  let match: RegExpExecArray | null
  while ((match = tokenRegex.exec(text)) !== null) {
    const token = match[0]
    if (token.startsWith("`")) {
      ranges.push({ start: match.index, end: match.index + token.length })
    } else {
      const { cleanUrl } = stripUrlTrailingChars(token)
      if (cleanUrl.length > 0) {
        ranges.push({ start: match.index, end: match.index + cleanUrl.length })
      }
    }
  }
  return ranges
}

function isIndexProtected(idx: number, ranges: ProtectedRange[]): boolean {
  for (let k = 0; k < ranges.length; k++) {
    if (idx >= ranges[k].start && idx < ranges[k].end) return true
  }
  return false
}

function findNextWhatsAppFormatSpan(text: string): WhatsAppFormatSpan | null {
  const protectedRanges = getProtectedRanges(text)

  for (let i = 0; i < text.length - 1; i++) {
    if (isIndexProtected(i, protectedRanges)) continue

    const ch = text[i]
    if (ch !== "*" && ch !== "_" && ch !== "~") continue

    const prevChar = i > 0 ? text[i - 1] : ""
    if (prevChar && (prevChar === ch || /[\p{L}\p{N}]/u.test(prevChar))) continue

    const nextChar = text[i + 1]
    if (!nextChar || /\s/.test(nextChar) || nextChar === ch) continue

    for (let j = i + 2; j < text.length; j++) {
      if (text[j] === "\n" && text[j + 1] === "\n") break
      if (isIndexProtected(j, protectedRanges)) continue

      if (text[j] === ch) {
        const beforeClose = text[j - 1]
        const afterClose = j + 1 < text.length ? text[j + 1] : ""

        const isValidCloser =
          !/\s/.test(beforeClose) &&
          beforeClose !== ch &&
          (!afterClose || (afterClose !== ch && !/[\p{L}\p{N}]/u.test(afterClose)))

        if (isValidCloser) {
          return {
            type: ch,
            start: i,
            end: j,
            content: text.slice(i + 1, j)
          }
        }

        const isNewValidOpener =
          beforeClose !== ch &&
          !/[\p{L}\p{N}]/u.test(beforeClose) &&
          Boolean(afterClose) &&
          !/\s/.test(afterClose) &&
          afterClose !== ch

        if (isNewValidOpener) {
          break
        }

        continue
      }
    }
  }
  return null
}

function renderLeafTokens(text: string, keyPrefix: string): React.ReactNode[] {
  if (!text) return []
  const tokenRegex = /(`[^`\n]+`|https?:\/\/[^\s<]+)/g
  const result: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let tokenIdx = 0

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push(text.slice(lastIndex, match.index))
    }

    const token = match[0]
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      result.push(
        <code
          key={`${keyPrefix}-code-${tokenIdx++}`}
          className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/15 font-mono text-[11px]"
        >
          {token.slice(1, -1)}
        </code>
      )
    } else {
      const { cleanUrl, trailing } = stripUrlTrailingChars(token)
      result.push(
        <a
          key={`${keyPrefix}-url-${tokenIdx++}`}
          href={cleanUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-700 dark:text-sky-400 underline hover:opacity-80 break-all font-medium"
        >
          {cleanUrl}
        </a>
      )
      if (trailing) {
        result.push(trailing)
      }
    }

    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    result.push(text.slice(lastIndex))
  }

  return result
}

function renderInlineFormatting(text: string, keyPrefix: string): React.ReactNode[] {
  if (!text) return []
  const nodes: React.ReactNode[] = []
  let remaining = text
  let idx = 0

  while (remaining.length > 0) {
    const span = findNextWhatsAppFormatSpan(remaining)
    if (!span) {
      nodes.push(...renderLeafTokens(remaining, `${keyPrefix}-leaf-${idx++}`))
      break
    }

    if (span.start > 0) {
      nodes.push(...renderLeafTokens(remaining.slice(0, span.start), `${keyPrefix}-pre-${idx}`))
    }

    const innerKey = `${keyPrefix}-f${idx++}`
    const innerNodes = renderInlineFormatting(span.content, innerKey)

    if (span.type === "*") {
      nodes.push(
        <strong key={innerKey} className="font-bold text-slate-950 dark:text-white">
          {innerNodes}
        </strong>
      )
    } else if (span.type === "_") {
      nodes.push(
        <em key={innerKey} className="italic">
          {innerNodes}
        </em>
      )
    } else {
      nodes.push(
        <del key={innerKey} className="line-through opacity-85">
          {innerNodes}
        </del>
      )
    }

    remaining = remaining.slice(span.end + 1)
  }

  return nodes
}

export function renderWhatsAppFormattedText(text: string): React.ReactNode {
  if (!text) return null
  const blockRegex = /```([\s\S]+?)```/g
  const output: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let blockIdx = 0

  while ((match = blockRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      output.push(...renderInlineFormatting(text.slice(lastIndex, match.index), `seg-${blockIdx}`))
    }
    output.push(
      <code
        key={`block-${blockIdx++}`}
        className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/15 font-mono text-[11px]"
      >
        {match[1]}
      </code>
    )
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    output.push(...renderInlineFormatting(text.slice(lastIndex), `seg-end`))
  }

  return output
}

export default function WhatsappBroadcastPage() {
  const { toast } = useToast()
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  // Aba ativa do módulo (/disparo-inteligente vs ?tab=energia)
  const [activePageTab, setActivePageTab] = useState<"broadcast" | "energia">(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      return params.get("tab") === "energia" ? "energia" : "broadcast"
    } catch {
      return "broadcast"
    }
  })
  const [powerOutageLiveStatus, setPowerOutageLiveStatus] = useState<string>("normal")

  useEffect(() => {
    let mounted = true
    const checkPowerStatus = async () => {
      try {
        const res = await fetch("/api/power-outage/status")
        if (!res.ok) return
        const d = await res.json()
        if (mounted && d?.state?.status) {
          setPowerOutageLiveStatus(d.state.status)
        }
      } catch {}
    }
    checkPowerStatus()
    return () => {
      mounted = false
    }
  }, [])

  // Metadados carregados do backend (Cidades DISTINCT, Estados, Canais, Flats)
  const [localities, setLocalities] = useState<LocalityOption[]>([])
  const [states, setStates] = useState<StateOption[]>([])
  const [channelsMeta, setChannelsMeta] = useState<ChannelOption[]>([
    { id: "b2b", label: "B2B / Corporativo", count: 0 },
    { id: "airbnb", label: "Airbnb", count: 0 },
    { id: "booking", label: "Booking.com", count: 0 },
    { id: "whatsapp", label: "WhatsApp", count: 0 },
    { id: "site_proprio", label: "Site Próprio (Reserva Direta)", count: 0 },
    { id: "outros", label: "Balcão / Outros", count: 0 }
  ])
  const [flatsMeta, setFlatsMeta] = useState<FlatOption[]>([])
  const [zapiConfigured, setZapiConfigured] = useState<boolean>(false)
  const [testModeOnly, setTestModeOnly] = useState<boolean>(false)

  // Estado dos Filtros Combináveis
  const [filters, setFilters] = useState<BroadcastFilters>(DEFAULT_FILTERS)
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    moment: true,
    channels: true,
    locality: true,
    operational: true
  })
  const [citySearchQuery, setCitySearchQuery] = useState<string>("")

  // Gerenciamento de Estado da Lista Final (Regra das 3 Coleções Reativas)
  const [filteredGuests, setFilteredGuests] = useState<BroadcastGuest[]>([])
  const [excludedGuestIds, setExcludedGuestIds] = useState<Set<string>>(new Set())
  const [manuallyAddedGuests, setManuallyAddedGuests] = useState<BroadcastGuest[]>([])
  const [isLoadingSegment, setIsLoadingSegment] = useState<boolean>(false)
  const [showExcludedInTable, setShowExcludedInTable] = useState<boolean>(true)
  const [recipientListSearch, setRecipientListSearch] = useState<string>("")

  // Autocomplete de Inclusão Manual (Fora do Filtro)
  const [manualSearchQuery, setManualSearchQuery] = useState<string>("")
  const [manualSearchResults, setManualSearchResults] = useState<BroadcastGuest[]>([])
  const [isSearchingManual, setIsSearchingManual] = useState<boolean>(false)
  const [manualDropdownOpen, setManualDropdownOpen] = useState<boolean>(false)
  const manualSearchContainerRef = useRef<HTMLDivElement | null>(null)

  // Compositor, Preview, Agendamento e Fila de Disparo
  const scheduleModeNowId = useId()
  const scheduleModeLaterId = useId()
  const scheduleDateInputId = useId()
  const scheduleTimeInputId = useId()
  const scheduleHintId = useId()
  const rescheduleDateInputId = useId()
  const rescheduleTimeInputId = useId()
  const rescheduleErrorId = useId()
  const scheduleDateInputRef = useRef<HTMLInputElement | null>(null)
  const rescheduleDateInputRef = useRef<HTMLInputElement | null>(null)

  const [campaignName, setCampaignName] = useState<string>("")
  const [messageTemplate, setMessageTemplate] = useState<string>(QUICK_BROADCAST_TEMPLATES[0].text)
  const [selectedPreviewGuestKey, setSelectedPreviewGuestKey] = useState<string | null>(null)
  const [serverPreviewText, setServerPreviewText] = useState<string | null>(null)
  const [minDelaySeconds, setMinDelaySeconds] = useState<number>(3)
  const [maxDelaySeconds, setMaxDelaySeconds] = useState<number>(8)
  const [minDelayInput, setMinDelayInput] = useState<string>("3")
  const [maxDelayInput, setMaxDelayInput] = useState<string>("8")
  const [filterDrafts, setFilterDrafts] = useState<Record<string, string>>({})
  const [scheduleMode, setScheduleMode] = useState<"now" | "scheduled">("now")
  const [scheduledDate, setScheduledDate] = useState<string>(() => getDefaultScheduleSlot(60).date)
  const [scheduledTime, setScheduledTime] = useState<string>(() => getDefaultScheduleSlot(60).time)
  const [scheduleTouched, setScheduleTouched] = useState<boolean>(false)
  const [confirmSendOpen, setConfirmSendOpen] = useState<boolean>(false)
  const [isStartingCampaign, setIsStartingCampaign] = useState<boolean>(false)

  // Teste individual
  const [testModalOpen, setTestModalOpen] = useState<boolean>(false)
  const [testPhoneInput, setTestPhoneInput] = useState<string>("")
  const [isSendingTest, setIsSendingTest] = useState<boolean>(false)

  // Campanha em Execução, Campanhas Agendadas, Histórico e Log Detalhado por Destinatário
  const [activeCampaign, setActiveCampaign] = useState<BroadcastCampaign | null>(null)
  const [scheduledCampaigns, setScheduledCampaigns] = useState<BroadcastCampaign[]>([])
  const [controllingCampaignId, setControllingCampaignId] = useState<string | null>(null)
  const [rescheduleTarget, setRescheduleTarget] = useState<BroadcastCampaign | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState<string>("")
  const [rescheduleTime, setRescheduleTime] = useState<string>("")
  const [rescheduleTouched, setRescheduleTouched] = useState<boolean>(false)
  const [isRescheduling, setIsRescheduling] = useState<boolean>(false)
  const [cancelScheduledTarget, setCancelScheduledTarget] = useState<BroadcastCampaign | null>(null)
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now())
  const [campaignsHistory, setCampaignsHistory] = useState<BroadcastCampaign[]>([])
  const [historyModalOpen, setHistoryModalOpen] = useState<boolean>(false)
  const [inspectedCampaign, setInspectedCampaign] = useState<BroadcastCampaign | null>(null)
  const [campaignDetailModalOpen, setCampaignDetailModalOpen] = useState<boolean>(false)
  const prevScheduledIdsRef = useRef<Set<string>>(new Set())

  // Carrega metadados iniciais (incluindo campanha ativa e lista de agendamentos)
  const fetchMetadata = useCallback(async (opts?: { silentAutoStartToast?: boolean }) => {
    try {
      const res = await fetch("/api/whatsapp/broadcast/metadata")
      if (!res.ok) return
      const data = await res.json()
      if (Array.isArray(data.localities)) setLocalities(data.localities)
      if (Array.isArray(data.states)) setStates(data.states)
      if (Array.isArray(data.channels)) setChannelsMeta(data.channels)
      if (Array.isArray(data.flats)) setFlatsMeta(data.flats)
      setZapiConfigured(Boolean(data.zapiConfigured))
      setTestModeOnly(Boolean(data.testModeOnly))

      const incomingScheduled: BroadcastCampaign[] = Array.isArray(data.scheduledCampaigns)
        ? data.scheduledCampaigns
        : []
      setScheduledCampaigns(incomingScheduled)

      if (data.activeCampaign) {
        const wasScheduledBefore = prevScheduledIdsRef.current.has(data.activeCampaign.id)
        setActiveCampaign(data.activeCampaign)
        if (wasScheduledBefore && data.activeCampaign.status === "running" && !opts?.silentAutoStartToast) {
          toast({
            title: "Disparo agendado iniciado!",
            description: `A campanha "${data.activeCampaign.name}" entrou em execução automática (${data.activeCampaign.totalCount} destinatários).`
          })
        }
      }
      prevScheduledIdsRef.current = new Set(incomingScheduled.map(c => c.id))
    } catch (err) {
      console.error("Erro ao carregar metadados de broadcast:", err)
    }
  }, [toast])

  useEffect(() => {
    fetchMetadata({ silentAutoStartToast: true })
  }, [fetchMetadata])

  // Atualiza relógio de contagem regressiva enquanto houver agendamentos ou seletor de agendamento aberto
  useEffect(() => {
    if (scheduleMode !== "scheduled" && scheduledCampaigns.length === 0 && !rescheduleTarget) {
      return
    }
    const earliestMs = scheduledCampaigns.reduce((min, c) => {
      const t = c.scheduledAt ? Date.parse(c.scheduledAt) : Infinity
      return Number.isFinite(t) && t < min ? t : min
    }, Infinity)
    const tickMs = Number.isFinite(earliestMs) && earliestMs - Date.now() <= 60000 ? 1000 : 5000
    setClockNowMs(Date.now())
    const timer = setInterval(() => {
      setClockNowMs(Date.now())
    }, tickMs)
    return () => clearInterval(timer)
  }, [scheduleMode, scheduledCampaigns, rescheduleTarget])

  // Polling periódico das campanhas agendadas (a cada 10s; acelera para 2s quando alguma estiver a <= 25s de iniciar)
  useEffect(() => {
    if (scheduledCampaigns.length === 0) return
    const earliestMs = scheduledCampaigns.reduce((min, c) => {
      const t = c.scheduledAt ? Date.parse(c.scheduledAt) : Infinity
      return Number.isFinite(t) && t < min ? t : min
    }, Infinity)
    const isImminent = Number.isFinite(earliestMs) && earliestMs - Date.now() <= 25000
    const intervalMs = isImminent ? 2000 : 10000
    const timer = setInterval(() => {
      fetchMetadata()
    }, intervalMs)
    return () => clearInterval(timer)
  }, [scheduledCampaigns, fetchMetadata])

  // Reação em tempo real aos filtros (com debounce de 250ms)
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      setIsLoadingSegment(true)
      try {
        const res = await fetch("/api/whatsapp/broadcast/segment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filters })
        })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && Array.isArray(data.guests)) {
          setFilteredGuests(data.guests)
        }
      } catch (err) {
        console.error("Erro ao segmentar hóspedes:", err)
      } finally {
        if (!cancelled) setIsLoadingSegment(false)
      }
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [filters])

  // Busca com debounce para Adicionar Hóspede Manualmente (Fora do filtro)
  useEffect(() => {
    if (!manualDropdownOpen) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setIsSearchingManual(true)
      try {
        const res = await fetch(`/api/whatsapp/broadcast/search-guests?q=${encodeURIComponent(manualSearchQuery)}`)
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && Array.isArray(data.guests)) {
          setManualSearchResults(data.guests)
        }
      } catch {} finally {
        if (!cancelled) setIsSearchingManual(false)
      }
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [manualSearchQuery, manualDropdownOpen])

  // Fecha dropdown manual ao clicar fora
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (manualSearchContainerRef.current && !manualSearchContainerRef.current.contains(e.target as Node)) {
        setManualDropdownOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  // Polling da campanha ativa em background (a cada 1.5s enquanto running/paused)
  useEffect(() => {
    if (!activeCampaign || (activeCampaign.status !== "running" && activeCampaign.status !== "paused")) {
      return
    }
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/whatsapp/broadcast/campaigns/${activeCampaign.id}`)
        if (!res.ok) return
        const data = await res.json()
        if (data.campaign) {
          setActiveCampaign(data.campaign)
          setInspectedCampaign(prev => (prev && prev.id === data.campaign.id ? data.campaign : prev))
          if (data.campaign.status === "completed") {
            toast({
              title: "Disparo concluído!",
              description: `${data.campaign.sentCount} mensagens enviadas com sucesso (${data.campaign.failedCount} falhas).`
            })
          }
        }
      } catch {}
    }, 1500)
    return () => clearInterval(interval)
  }, [activeCampaign?.id, activeCampaign?.status, toast])

  // Cálculos Matemáticos da Lista Final:
  // Total filtrado (X) - Excluídos manualmente (Y) + Incluídos manualmente (Z) = Total para envio (W)
  const {
    totalFilteredCount,
    activeExcludedCount,
    effectiveManualGuests,
    finalRecipients,
    displayTableRows
  } = useMemo(() => {
    const filteredKeysSet = new Set(filteredGuests.map(g => g.guestKey))
    const filteredPhonesSet = new Set(filteredGuests.map(g => g.phone).filter(Boolean))

    // Quantos dos hóspedes ATUALMENTE retornados pelo filtro estão desmarcados em excludedGuestIds
    const activeExcluded = filteredGuests.filter(g => excludedGuestIds.has(g.guestKey))

    // Hóspedes do filtro que estão marcados para envio
    const activeFiltered = filteredGuests.filter(g => !excludedGuestIds.has(g.guestKey))

    // Hóspedes incluídos manualmente que não estão duplicados nos filtrados ativos
    const manualUnique = manuallyAddedGuests.filter(
      m => !filteredKeysSet.has(m.guestKey) && (!m.phone || !filteredPhonesSet.has(m.phone))
    )

    // Lista final deduplicada para envio (W)
    const finalSendList: BroadcastGuest[] = [...manualUnique, ...activeFiltered]

    // Linhas exibidas na tabela central
    const rows: Array<{ guest: BroadcastGuest; isIncluded: boolean; isExcludedFromFilter: boolean }> = [
      ...manualUnique.map(g => ({
        guest: { ...g, originType: "manual" as const },
        isIncluded: true,
        isExcludedFromFilter: false
      })),
      ...filteredGuests.map(g => {
        const isExcl = excludedGuestIds.has(g.guestKey)
        return {
          guest: { ...g, originType: "filter" as const },
          isIncluded: !isExcl,
          isExcludedFromFilter: isExcl
        }
      })
    ]

    const filteredRows = rows.filter(r => {
      if (!showExcludedInTable && r.isExcludedFromFilter) return false
      if (!recipientListSearch.trim()) return true
      const q = recipientListSearch.toLowerCase().trim()
      return (
        r.guest.name.toLowerCase().includes(q) ||
        r.guest.phone.includes(q) ||
        r.guest.formattedPhone.toLowerCase().includes(q) ||
        r.guest.city.toLowerCase().includes(q) ||
        r.guest.flatNumber.toLowerCase().includes(q) ||
        r.guest.channelLabel.toLowerCase().includes(q)
      )
    })

    return {
      totalFilteredCount: filteredGuests.length,
      activeExcludedCount: activeExcluded.length,
      effectiveManualGuests: manualUnique,
      finalRecipients: finalSendList,
      displayTableRows: filteredRows
    }
  }, [filteredGuests, excludedGuestIds, manuallyAddedGuests, showExcludedInTable, recipientListSearch])

  // Hóspede selecionado para o Preview real da mensagem (padrão: 1º hóspede da lista final)
  const previewGuest = useMemo(() => {
    if (selectedPreviewGuestKey) {
      const found = finalRecipients.find(g => g.guestKey === selectedPreviewGuestKey) ||
                    filteredGuests.find(g => g.guestKey === selectedPreviewGuestKey)
      if (found) return found
    }
    return finalRecipients[0] || filteredGuests[0] || null
  }, [selectedPreviewGuestKey, finalRecipients, filteredGuests])

  const localPreviewText = useMemo(
    () => renderClientPreview(messageTemplate, previewGuest),
    [messageTemplate, previewGuest]
  )

  // Se ainda restar alguma tag {{...}} do sistema após o preview local, resolve no backend com debounce
  useEffect(() => {
    if (!localPreviewText.includes("{{")) {
      setServerPreviewText(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/whatsapp/broadcast/preview-message", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messageTemplate,
            recipient: previewGuest
          })
        })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && typeof data.renderedMessage === "string") {
          setServerPreviewText(data.renderedMessage)
        }
      } catch {}
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [localPreviewText, messageTemplate, previewGuest])

  const renderedPreviewText = serverPreviewText ?? localPreviewText

  // Cidades filtradas pela busca rápida e/ou UFs no dropdown
  const visibleLocalities = useMemo(() => {
    const q = citySearchQuery.toLowerCase().trim()
    return localities.filter(loc => {
      if (!q) return true
      return loc.label.toLowerCase().includes(q) || loc.city.toLowerCase().includes(q) || loc.state.toLowerCase().includes(q)
    })
  }, [localities, citySearchQuery])

  // Manipuladores de Filtro
  const toggleSection = (key: string) => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const toggleMoment = (momentId: string) => {
    setFilters(prev => {
      const exists = prev.moments.includes(momentId)
      const next = exists ? prev.moments.filter(m => m !== momentId) : [...prev.moments, momentId]
      return { ...prev, moments: next }
    })
  }

  const toggleArrayFilter = (field: "channels" | "cities" | "states" | "flats", value: string) => {
    setFilters(prev => {
      const arr = prev[field]
      const exists = arr.includes(value)
      const next = exists ? arr.filter(v => v !== value) : [...arr, value]
      return { ...prev, [field]: next }
    })
  }

  const setNumericFilterPreset = (field: keyof BroadcastFilters, value: number) => {
    setFilterDrafts(prev => {
      if (!(field in prev)) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
    setFilters(prev => ({ ...prev, [field]: value }))
  }

  const handleNumericFilterChange = (field: keyof BroadcastFilters, rawValue: string, maxVal: number) => {
    const raw = rawValue.replace(/\D/g, "")
    setFilterDrafts(prev => ({ ...prev, [field]: raw }))
    const parsed = parseInt(raw, 10)
    if (Number.isFinite(parsed) && parsed >= 1) {
      setFilters(prev => ({ ...prev, [field]: Math.min(maxVal, parsed) }))
    }
  }

  const handleNumericFilterBlur = (field: keyof BroadcastFilters, defaultVal: number, maxVal: number) => {
    const draft = filterDrafts[field]
    const parsed = draft !== undefined ? parseInt(draft.trim(), 10) : Number(filters[field])
    const safeVal = Number.isFinite(parsed) && parsed >= 1 ? Math.min(maxVal, parsed) : defaultVal
    setFilters(prev => ({ ...prev, [field]: safeVal }))
    setFilterDrafts(prev => {
      if (!(field in prev)) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  const handleResetFilters = () => {
    setFilters({
      ...DEFAULT_FILTERS,
      moments: []
    })
    setFilterDrafts({})
    setCitySearchQuery("")
    toast({
      title: "Filtros limpos",
      description: "Todos os filtros foram redefinidos. As exceções manuais foram preservadas."
    })
  }

  // Manipuladores de Inclusão / Exclusão Manual
  const toggleRecipientCheckbox = (guest: BroadcastGuest) => {
    if (guest.originType === "manual") {
      setManuallyAddedGuests(prev =>
        prev.filter(g => g.guestKey !== guest.guestKey && (!guest.phone || g.phone !== guest.phone))
      )
      return
    }
    setExcludedGuestIds(prev => {
      const next = new Set(prev)
      if (next.has(guest.guestKey)) {
        next.delete(guest.guestKey)
      } else {
        next.add(guest.guestKey)
        // Se o hóspede também havia sido adicionado manualmente antes de entrar no filtro, remove de manuallyAddedGuests
        setManuallyAddedGuests(mPrev =>
          mPrev.filter(g => g.guestKey !== guest.guestKey && (!guest.phone || g.phone !== guest.phone))
        )
      }
      return next
    })
  }

  const handleAddManualGuest = (guest: BroadcastGuest) => {
    if (!guest.isValidWhatsapp || !guest.phone || guest.phone.length < 10) {
      toast({
        title: "Sem WhatsApp válido",
        description: `${guest.name} não possui um número de celular WhatsApp válido cadastrado para receber disparos.`,
        variant: "destructive"
      })
      return
    }

    const isCurrentlyInFiltered = filteredGuests.some(g => g.guestKey === guest.guestKey)
    // Se o hóspede estava na lista de excluídos do filtro, remove a exclusão
    if (excludedGuestIds.has(guest.guestKey)) {
      setExcludedGuestIds(prev => {
        const next = new Set(prev)
        next.delete(guest.guestKey)
        return next
      })
      if (isCurrentlyInFiltered) {
        setManualDropdownOpen(false)
        setManualSearchQuery("")
        toast({
          title: "Hóspede reativado na lista",
          description: `${guest.name} estava desmarcado como exceção e foi reativado.`
        })
        return
      }
    }

    // Verifica se já está nos destinatários finais
    const alreadyInFinal = finalRecipients.some(
      r => r.guestKey === guest.guestKey || (r.phone && guest.phone && r.phone === guest.phone)
    )
    if (alreadyInFinal) {
      toast({
        title: "Hóspede já está na lista",
        description: `${guest.name} (${guest.formattedPhone}) já faz parte dos destinatários para envio.`
      })
      setManualDropdownOpen(false)
      return
    }

    setManuallyAddedGuests(prev => [{ ...guest, originType: "manual" }, ...prev])
    setManualDropdownOpen(false)
    setManualSearchQuery("")
    toast({
      title: "Incluído manualmente",
      description: `${guest.name} foi adicionado à lista final de envio.`
    })
  }

  const handleClearExceptions = () => {
    setExcludedGuestIds(new Set())
    toast({
      title: "Exceções restauradas",
      description: "Todos os hóspedes desmarcados manualmente voltaram a ficar ativos no filtro."
    })
  }

  const handleExcludeAllFiltered = () => {
    setExcludedGuestIds(prev => {
      const next = new Set(prev)
      filteredGuests.forEach(g => next.add(g.guestKey))
      return next
    })
  }

  // Inserção de variável dinâmica na posição do cursor no Textarea
  const insertVariableAtCursor = (tag: string) => {
    const el = textareaRef.current
    if (!el) {
      setMessageTemplate(prev => `${prev}${tag}`)
      return
    }
    const start = el.selectionStart ?? messageTemplate.length
    const end = el.selectionEnd ?? messageTemplate.length
    const nextText = messageTemplate.slice(0, start) + tag + messageTemplate.slice(end)
    setMessageTemplate(nextText)
    setTimeout(() => {
      el.focus()
      const cursor = start + tag.length
      el.setSelectionRange(cursor, cursor)
    }, 10)
  }

  // Aplica formatação do WhatsApp (*negrito*, _itálico_, ~tachado~, `código`) na seleção ou cursor
  const applyWhatsAppFormatting = (delimiter: "*" | "_" | "~" | "`") => {
    const el = textareaRef.current
    const placeholder = delimiter === "`" ? "código" : "texto"
    if (!el) {
      setMessageTemplate(prev => `${prev}${delimiter}${placeholder}${delimiter}`)
      return
    }
    const start = el.selectionStart ?? messageTemplate.length
    const end = el.selectionEnd ?? messageTemplate.length

    if (start === end) {
      const inserted = `${delimiter}${placeholder}${delimiter}`
      const nextText = messageTemplate.slice(0, start) + inserted + messageTemplate.slice(end)
      setMessageTemplate(nextText)
      setTimeout(() => {
        el.focus()
        el.setSelectionRange(start + delimiter.length, start + delimiter.length + placeholder.length)
      }, 10)
      return
    }

    const rawSelection = messageTemplate.slice(start, end)

    // Seleção com múltiplas linhas: aplica/remove o delimitador linha a linha (compatível com WhatsApp real e preview)
    if (rawSelection.includes("\n")) {
      const lines = rawSelection.split("\n")
      const nonEmptyLines = lines.filter(l => l.trim().length > 0)
      if (nonEmptyLines.length === 0) return

      const allWrapped = nonEmptyLines.every(l => {
        const t = l.trim()
        return t.length > delimiter.length * 2 && t.startsWith(delimiter) && t.endsWith(delimiter)
      })

      const transformedLines = lines.map(line => {
        const lLead = line.match(/^\s*/)?.[0] || ""
        const lTrail = line.match(/\s*$/)?.[0] || ""
        const lTrim = line.slice(lLead.length, line.length - lTrail.length)
        if (!lTrim) return line
        if (allWrapped) {
          return `${lLead}${lTrim.slice(delimiter.length, -delimiter.length)}${lTrail}`
        }
        if (lTrim.length > delimiter.length * 2 && lTrim.startsWith(delimiter) && lTrim.endsWith(delimiter)) {
          return line
        }
        return `${lLead}${delimiter}${lTrim}${delimiter}${lTrail}`
      })

      const replacement = transformedLines.join("\n")
      const nextText = messageTemplate.slice(0, start) + replacement + messageTemplate.slice(end)
      setMessageTemplate(nextText)
      setTimeout(() => {
        el.focus()
        el.setSelectionRange(start, start + replacement.length)
      }, 10)
      return
    }

    const leadingSpaces = rawSelection.match(/^\s*/)?.[0] || ""
    const trailingSpaces = rawSelection.match(/\s*$/)?.[0] || ""
    const trimmed = rawSelection.slice(leadingSpaces.length, rawSelection.length - trailingSpaces.length)

    if (!trimmed) {
      return
    }

    // Caso 1: A seleção está imediatamente entre delimitadores (ex.: usuário clicou B uma vez e clicou B novamente para remover)
    const innerStart = start + leadingSpaces.length
    const innerEnd = end - trailingSpaces.length
    if (
      innerStart >= delimiter.length &&
      messageTemplate.slice(innerStart - delimiter.length, innerStart) === delimiter &&
      messageTemplate.slice(innerEnd, innerEnd + delimiter.length) === delimiter
    ) {
      const nextText =
        messageTemplate.slice(0, innerStart - delimiter.length) +
        trimmed +
        messageTemplate.slice(innerEnd + delimiter.length)
      setMessageTemplate(nextText)
      setTimeout(() => {
        el.focus()
        el.setSelectionRange(
          innerStart - delimiter.length,
          innerStart - delimiter.length + trimmed.length
        )
      }, 10)
      return
    }

    // Caso 2: A própria seleção já inclui os delimitadores nas pontas (ex.: selecionou *texto*)
    if (
      trimmed.length > delimiter.length * 2 &&
      trimmed.startsWith(delimiter) &&
      trimmed.endsWith(delimiter)
    ) {
      const unwrapped = trimmed.slice(delimiter.length, -delimiter.length)
      const replacement = `${leadingSpaces}${unwrapped}${trailingSpaces}`
      const nextText = messageTemplate.slice(0, start) + replacement + messageTemplate.slice(end)
      setMessageTemplate(nextText)
      setTimeout(() => {
        el.focus()
        el.setSelectionRange(
          start + leadingSpaces.length,
          start + leadingSpaces.length + unwrapped.length
        )
      }, 10)
      return
    }

    const wrapped = `${leadingSpaces}${delimiter}${trimmed}${delimiter}${trailingSpaces}`
    const nextText = messageTemplate.slice(0, start) + wrapped + messageTemplate.slice(end)
    setMessageTemplate(nextText)
    setTimeout(() => {
      el.focus()
      el.setSelectionRange(
        start + leadingSpaces.length + delimiter.length,
        start + leadingSpaces.length + delimiter.length + trimmed.length
      )
    }, 10)
  }

  // Envio de Teste
  const handleSendTest = async () => {
    if (!messageTemplate.trim()) {
      toast({ title: "Mensagem vazia", description: "Escreva a mensagem antes de enviar um teste.", variant: "destructive" })
      return
    }
    setIsSendingTest(true)
    try {
      const res = await fetch("/api/whatsapp/broadcast/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          testPhone: testPhoneInput.trim() || undefined,
          messageTemplate,
          sampleRecipient: previewGuest
        })
      })
      const data = await res.json()
      if (res.ok && data.success) {
        toast({
          title: "Teste enviado com sucesso!",
          description: `Mensagem de teste disparada para ${data.phone}${data.simulated ? " (Simulado)" : ""}.`
        })
        setTestModalOpen(false)
      } else {
        toast({
          title: "Falha ao enviar teste",
          description: data.error || "Não foi possível enviar a mensagem de teste.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de comunicação", description: err.message, variant: "destructive" })
    } finally {
      setIsSendingTest(false)
    }
  }

  const normalizeDelayInputs = () => {
    const parsedMin = parseInt(minDelayInput.trim(), 10)
    const rawMin = Number.isFinite(parsedMin) && parsedMin >= 1 ? Math.min(3600, parsedMin) : 3
    const parsedMax = parseInt(maxDelayInput.trim(), 10)
    const rawMax = Number.isFinite(parsedMax) && parsedMax >= 1 ? Math.min(3600, parsedMax) : Math.max(rawMin, 8)
    const safeMin = Math.min(rawMin, rawMax)
    const safeMax = Math.max(rawMin, rawMax)
    setMinDelaySeconds(safeMin)
    setMaxDelaySeconds(safeMax)
    setMinDelayInput(String(safeMin))
    setMaxDelayInput(String(safeMax))
    return { safeMin, safeMax }
  }

  const todayBrasiliaStr = useMemo(
    () => getZonedDateTimeParts(clockNowMs, BROADCAST_TIMEZONE).dateStr,
    [clockNowMs]
  )

  const resolvedSchedulePreview = useMemo(() => {
    if (scheduleMode !== "scheduled") {
      return { valid: true, error: null as string | null, epochMs: null as number | null, iso: null as string | null, formatted: "", countdown: "", dstAdjusted: false }
    }
    if (!scheduledDate || !scheduledTime) {
      return { valid: false, error: "Informe a data e o horário para programar o envio.", epochMs: null, iso: null, formatted: "", countdown: "", dstAdjusted: false }
    }
    const resolved = resolveScheduleInTimeZone(scheduledDate, scheduledTime, BROADCAST_TIMEZONE)
    if (!resolved) {
      return { valid: false, error: "Data ou horário inválido.", epochMs: null, iso: null, formatted: "", countdown: "", dstAdjusted: false }
    }
    if (resolved.epochMs < clockNowMs + 30 * 1000) {
      return {
        valid: false,
        error: "Escolha uma data e hora no futuro (pelo menos 1 minuto à frente do horário atual de Brasília).",
        epochMs: resolved.epochMs,
        iso: resolved.iso,
        formatted: formatScheduledDateTimePtBr(resolved.iso, BROADCAST_TIMEZONE),
        countdown: "",
        dstAdjusted: resolved.dstAdjusted
      }
    }
    return {
      valid: true,
      error: null,
      epochMs: resolved.epochMs,
      iso: resolved.iso,
      formatted: formatScheduledDateTimePtBr(resolved.iso, BROADCAST_TIMEZONE),
      countdown: formatRelativeCountdown(resolved.epochMs, clockNowMs),
      dstAdjusted: resolved.dstAdjusted
    }
  }, [scheduleMode, scheduledDate, scheduledTime, clockNowMs])

  const resolvedReschedulePreview = useMemo(() => {
    if (!rescheduleTarget) {
      return { valid: false, error: null as string | null, epochMs: null as number | null, iso: null as string | null, formatted: "", countdown: "" }
    }
    if (!rescheduleDate || !rescheduleTime) {
      return { valid: false, error: "Informe a nova data e horário do disparo.", epochMs: null, iso: null, formatted: "", countdown: "" }
    }
    const resolved = resolveScheduleInTimeZone(rescheduleDate, rescheduleTime, BROADCAST_TIMEZONE)
    if (!resolved) {
      return { valid: false, error: "Data ou horário inválido.", epochMs: null, iso: null, formatted: "", countdown: "" }
    }
    if (resolved.epochMs < clockNowMs + 30 * 1000) {
      return {
        valid: false,
        error: "Escolha um horário no futuro (ao menos 1 minuto à frente de agora).",
        epochMs: resolved.epochMs,
        iso: resolved.iso,
        formatted: formatScheduledDateTimePtBr(resolved.iso, BROADCAST_TIMEZONE),
        countdown: ""
      }
    }
    return {
      valid: true,
      error: null,
      epochMs: resolved.epochMs,
      iso: resolved.iso,
      formatted: formatScheduledDateTimePtBr(resolved.iso, BROADCAST_TIMEZONE),
      countdown: formatRelativeCountdown(resolved.epochMs, clockNowMs)
    }
  }, [rescheduleTarget, rescheduleDate, rescheduleTime, clockNowMs])

  const applySchedulePreset = (preset: "plus_30m" | "plus_1h" | "today_18" | "tomorrow_09" | "tomorrow_14") => {
    let slot: { date: string; time: string }
    if (preset === "plus_30m") {
      slot = getDefaultScheduleSlot(30)
    } else if (preset === "plus_1h") {
      slot = getDefaultScheduleSlot(60)
    } else if (preset === "today_18") {
      slot = { date: todayBrasiliaStr, time: "18:00" }
    } else if (preset === "tomorrow_09") {
      slot = getTomorrowScheduleSlot("09:00")
    } else {
      slot = getTomorrowScheduleSlot("14:00")
    }
    setScheduledDate(slot.date)
    setScheduledTime(slot.time)
    setScheduleTouched(true)
    setClockNowMs(Date.now())
  }

  const isToday18Future = useMemo(() => {
    const resolved = resolveScheduleInTimeZone(todayBrasiliaStr, "18:00", BROADCAST_TIMEZONE)
    return Boolean(resolved && resolved.epochMs > clockNowMs + 5 * 60 * 1000)
  }, [todayBrasiliaStr, clockNowMs])

  const handleOpenConfirmSend = () => {
    if (finalRecipients.length === 0) {
      toast({ title: "Sem destinatários", description: "Selecione ao menos 1 hóspede para enviar.", variant: "destructive" })
      return
    }
    if (!messageTemplate.trim()) {
      toast({ title: "Mensagem vazia", description: "Digite a mensagem a ser enviada.", variant: "destructive" })
      return
    }
    if (scheduleMode === "scheduled") {
      setScheduleTouched(true)
      setClockNowMs(Date.now())
      if (!resolvedSchedulePreview.valid) {
        toast({
          title: "Data/hora do agendamento inválida",
          description: resolvedSchedulePreview.error || "Revise a data e a hora escolhidas.",
          variant: "destructive"
        })
        scheduleDateInputRef.current?.focus()
        return
      }
    }
    normalizeDelayInputs()
    setConfirmSendOpen(true)
  }

  // Iniciar Disparo Imediato ou Agendar Campanha em Fila Background
  const handleStartBroadcast = async () => {
    if (finalRecipients.length === 0) {
      toast({ title: "Sem destinatários", description: "Selecione ao menos 1 hóspede para enviar.", variant: "destructive" })
      return
    }
    if (!messageTemplate.trim()) {
      toast({ title: "Mensagem vazia", description: "Digite a mensagem a ser enviada.", variant: "destructive" })
      return
    }
    if (scheduleMode === "scheduled") {
      setScheduleTouched(true)
      if (!resolvedSchedulePreview.valid) {
        toast({
          title: "Data/hora do agendamento inválida",
          description: resolvedSchedulePreview.error || "Informe uma data e horário futuros.",
          variant: "destructive"
        })
        return
      }
    }

    const { safeMin, safeMax } = normalizeDelayInputs()
    setIsStartingCampaign(true)
    try {
      const payload: Record<string, any> = {
        name: campaignName.trim() || undefined,
        messageTemplate,
        minDelaySeconds: safeMin,
        maxDelaySeconds: safeMax,
        recipients: finalRecipients,
        scheduleMode,
        filtersSnapshot: {
          filteredCount: totalFilteredCount,
          excludedCount: activeExcludedCount,
          manualCount: effectiveManualGuests.length,
          finalCount: finalRecipients.length
        }
      }
      if (scheduleMode === "scheduled") {
        payload.scheduledDate = scheduledDate
        payload.scheduledTime = scheduledTime
        payload.scheduledTimeZone = BROADCAST_TIMEZONE
        if (resolvedSchedulePreview.iso) {
          payload.scheduledAt = resolvedSchedulePreview.iso
        }
      }

      const res = await fetch("/api/whatsapp/broadcast/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      const data = await res.json()
      if (res.ok && data.campaign) {
        setConfirmSendOpen(false)
        if (data.campaign.status === "scheduled") {
          setScheduledCampaigns(prev => {
            const next = [...prev.filter(c => c.id !== data.campaign.id), data.campaign]
            next.sort((a, b) => String(a.scheduledAt || "").localeCompare(String(b.scheduledAt || "")))
            prevScheduledIdsRef.current = new Set(next.map(c => c.id))
            return next
          })
          setCampaignName("")
          toast({
            title: "Disparo agendado com sucesso!",
            description: `Programado para ${formatScheduledDateTimePtBr(data.campaign.scheduledAt, data.campaign.scheduledTimeZone || BROADCAST_TIMEZONE)} (${data.campaign.totalCount} destinatários).`
          })
        } else {
          setActiveCampaign(data.campaign)
          toast({
            title: "Fila de disparo iniciada!",
            description: `Processando ${data.campaign.totalCount} envios em background com delay de ${safeMin}s a ${safeMax}s.`
          })
        }
      } else {
        toast({
          title: scheduleMode === "scheduled" ? "Erro ao agendar disparo" : "Erro ao iniciar disparo",
          description: data.error || "Falha ao criar campanha.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de rede", description: err.message, variant: "destructive" })
    } finally {
      setIsStartingCampaign(false)
    }
  }

  // Controles de Pausa / Retomada / Disparo Antecipado / Cancelamento para qualquer campanha
  const handleControlSpecificCampaign = async (
    campaignId: string,
    action: "pause" | "resume" | "cancel" | "start_now"
  ) => {
    setControllingCampaignId(campaignId)
    try {
      const res = await fetch(`/api/whatsapp/broadcast/campaigns/${campaignId}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action })
      })
      const data = await res.json()
      if (res.ok && data.campaign) {
        const updated: BroadcastCampaign = data.campaign
        if (updated.status === "running" || updated.status === "paused") {
          setActiveCampaign(updated)
          setScheduledCampaigns(prev => {
            const next = prev.filter(c => c.id !== updated.id)
            prevScheduledIdsRef.current = new Set(next.map(c => c.id))
            return next
          })
        } else if (updated.status === "cancelled" || updated.status === "completed") {
          setActiveCampaign(prev => (prev && prev.id === updated.id ? updated : prev))
          setScheduledCampaigns(prev => {
            const next = prev.filter(c => c.id !== updated.id)
            prevScheduledIdsRef.current = new Set(next.map(c => c.id))
            return next
          })
        }
        setInspectedCampaign(prev => (prev && prev.id === updated.id ? updated : prev))
        setCampaignsHistory(prev => prev.map(c => (c.id === updated.id ? { ...c, ...updated } : c)))
        const labels: Record<typeof action, string> = {
          pause: "Disparo pausado.",
          resume: "Disparo retomado!",
          start_now: "Disparo agendado iniciado agora!",
          cancel: "Campanha cancelada."
        }
        toast({ title: labels[action] })
      } else {
        toast({
          title: "Não foi possível atualizar a campanha",
          description: data.error || "Tente novamente.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de rede", description: err.message, variant: "destructive" })
    } finally {
      setControllingCampaignId(null)
    }
  }

  const handleControlCampaign = async (action: "pause" | "resume" | "cancel") => {
    if (!activeCampaign) return
    await handleControlSpecificCampaign(activeCampaign.id, action)
  }

  const openRescheduleDialog = (camp: BroadcastCampaign) => {
    const fallbackSlot = getDefaultScheduleSlot(60)
    const tz = camp.scheduledTimeZone || BROADCAST_TIMEZONE
    let initialDate = camp.scheduledDate || fallbackSlot.date
    let initialTime = camp.scheduledTime || fallbackSlot.time
    if (camp.scheduledAt) {
      const parsed = Date.parse(camp.scheduledAt)
      if (Number.isFinite(parsed) && parsed > Date.now() + 60_000) {
        const parts = getZonedDateTimeParts(parsed, tz)
        initialDate = parts.dateStr
        initialTime = parts.timeStr
      } else {
        initialDate = fallbackSlot.date
        initialTime = fallbackSlot.time
      }
    }
    setRescheduleTarget(camp)
    setRescheduleDate(initialDate)
    setRescheduleTime(initialTime)
    setRescheduleTouched(false)
    setClockNowMs(Date.now())
  }

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rescheduleTarget) return
    setRescheduleTouched(true)
    setClockNowMs(Date.now())
    if (!resolvedReschedulePreview.valid) {
      rescheduleDateInputRef.current?.focus()
      return
    }
    setIsRescheduling(true)
    try {
      const res = await fetch(`/api/whatsapp/broadcast/campaigns/${rescheduleTarget.id}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reschedule",
          scheduledDate: rescheduleDate,
          scheduledTime: rescheduleTime,
          scheduledAt: resolvedReschedulePreview.iso,
          scheduledTimeZone: BROADCAST_TIMEZONE
        })
      })
      const data = await res.json()
      if (res.ok && data.campaign) {
        const updated: BroadcastCampaign = data.campaign
        setScheduledCampaigns(prev => {
          const next = [...prev.filter(c => c.id !== updated.id), updated]
          next.sort((a, b) => String(a.scheduledAt || "").localeCompare(String(b.scheduledAt || "")))
          prevScheduledIdsRef.current = new Set(next.map(c => c.id))
          return next
        })
        setActiveCampaign(prev => (prev && prev.id === updated.id ? null : prev))
        setInspectedCampaign(prev => (prev && prev.id === updated.id ? updated : prev))
        setCampaignsHistory(prev => prev.map(c => (c.id === updated.id ? { ...c, ...updated } : c)))
        setRescheduleTarget(null)
        fetchMetadata({ silentAutoStartToast: true })
        toast({
          title: "Agendamento atualizado!",
          description: `Nova data/hora: ${formatScheduledDateTimePtBr(updated.scheduledAt, updated.scheduledTimeZone || BROADCAST_TIMEZONE)} (Brasília).`
        })
      } else {
        toast({
          title: "Erro ao reagendar",
          description: data.error || "Não foi possível salvar a nova data e hora.",
          variant: "destructive"
        })
      }
    } catch (err: any) {
      toast({ title: "Erro de rede", description: err.message, variant: "destructive" })
    } finally {
      setIsRescheduling(false)
    }
  }

  const openCampaignsHistory = async () => {
    setHistoryModalOpen(true)
    try {
      const res = await fetch("/api/whatsapp/broadcast/campaigns")
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.campaigns)) setCampaignsHistory(data.campaigns)
      }
    } catch {}
  }

  const openCampaignDetails = async (campaignId: string) => {
    try {
      const res = await fetch(`/api/whatsapp/broadcast/campaigns/${campaignId}`)
      if (res.ok) {
        const data = await res.json()
        if (data.campaign) {
          setInspectedCampaign(data.campaign)
          setCampaignDetailModalOpen(true)
        }
      }
    } catch {}
  }

  // Contagem de filtros ativos para feedback visual
  const activeFilterBadgesCount = useMemo(() => {
    let count = 0
    if (filters.moments.length > 0) count++
    if (filters.channels.length > 0) count++
    if (filters.cities.length > 0 || filters.states.length > 0) count++
    if (filters.flats.length > 0) count++
    if (filters.checkinStatus !== "all") count++
    if (filters.recurrence !== "all") count++
    return count
  }, [filters])

  const estimatedDurationLabel = useMemo(() => {
    const count = finalRecipients.length
    if (count <= 1) return "Envio imediato"
    const avgDelay = (minDelaySeconds + maxDelaySeconds) / 2
    const totalSec = Math.round(count * avgDelay)
    if (totalSec < 60) return `~${totalSec} seg`
    const mins = Math.ceil(totalSec / 60)
    return `~${mins} min`
  }, [finalRecipients.length, minDelaySeconds, maxDelaySeconds])

  return (
    <Shell>
      <div className="w-full min-w-0 flex flex-col min-h-[calc(100dvh-2rem)] p-3 md:p-5 gap-4 max-w-[1920px] mx-auto">
        {/* Cabeçalho do Módulo */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-card border border-border rounded-2xl p-4 shadow-xs">
          <div className="flex items-start md:items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-600/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg md:text-xl font-black tracking-tight text-foreground">
                  Disparo Inteligente de Mensagens (Broadcast & Segmentação)
                </h1>
                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[11px] font-bold">
                  CRM + PMS em Tempo Real
                </Badge>
                {testModeOnly && (
                  <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[11px] font-bold">
                    Modo Sandbox Ativo
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Combine filtros operacionais e de CRM (AND entre categorias • OR na mesma categoria), gerencie exceções manuais e dispare com fila anti-bloqueio.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {scheduledCampaigns.length > 0 && (
              <Badge className="h-9 px-3 rounded-xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-xs font-extrabold gap-1.5 flex items-center">
                <CalendarClock className="w-3.5 h-3.5 text-[#C5A059]" />
                {scheduledCampaigns.length} agendado{scheduledCampaigns.length === 1 ? "" : "s"}
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={openCampaignsHistory}
              className="h-9 gap-1.5 text-xs font-bold rounded-xl"
            >
              <History className="w-4 h-4" />
              Histórico de Disparos
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTestModalOpen(true)}
              className="h-9 gap-1.5 text-xs font-bold rounded-xl border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] dark:border-[#C5A059]/40 hover:bg-[#0F3D4C]/10"
            >
              <Phone className="w-3.5 h-3.5" />
              Testar Mensagem
            </Button>
          </div>
        </div>

        {/* Barra de Progresso ao Vivo se houver campanha em andamento/pausada */}
        {activeCampaign && (
          <Card className="border-emerald-500/40 bg-emerald-950/5 dark:bg-emerald-950/20 shadow-sm">
            <CardContent className="p-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      {activeCampaign.status === "running" && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                      {activeCampaign.status === "running"
                        ? "Disparo em Execução (Background)"
                        : activeCampaign.status === "paused"
                        ? "Disparo Pausado"
                        : activeCampaign.status === "completed"
                        ? "Disparo Concluído"
                        : "Disparo Cancelado"}
                    </span>
                    <span className="text-xs font-bold text-foreground">• {activeCampaign.name}</span>
                    <Badge variant="outline" className="text-[10px]">
                      Delay: {activeCampaign.minDelaySeconds}s a {activeCampaign.maxDelaySeconds}s
                    </Badge>
                  </div>

                  {/* Barra de progresso */}
                  <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden flex">
                    <div
                      className="bg-emerald-600 transition-all duration-500"
                      style={{
                        width: `${activeCampaign.totalCount > 0 ? (activeCampaign.sentCount / activeCampaign.totalCount) * 100 : 0}%`
                      }}
                    />
                    <div
                      className="bg-rose-500 transition-all duration-500"
                      style={{
                        width: `${activeCampaign.totalCount > 0 ? (activeCampaign.failedCount / activeCampaign.totalCount) * 100 : 0}%`
                      }}
                    />
                  </div>

                  <div className="flex items-center gap-4 text-xs pt-0.5 flex-wrap">
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      ✓ Enviados: {activeCampaign.sentCount}
                    </span>
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      ✕ Falhas: {activeCampaign.failedCount}
                    </span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      ⏳ Pendentes: {activeCampaign.pendingCount}
                    </span>
                    <span className="text-muted-foreground">
                      Total: {activeCampaign.totalCount} destinatários
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openCampaignDetails(activeCampaign.id)}
                    className="h-8 gap-1.5 text-xs font-bold"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Ver Log de Envios
                  </Button>
                  {activeCampaign.status === "running" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleControlCampaign("pause")}
                      className="h-8 gap-1.5 text-xs font-bold border-amber-500/40 text-amber-600"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      Pausar
                    </Button>
                  )}
                  {activeCampaign.status === "paused" && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => handleControlCampaign("resume")}
                        disabled={controllingCampaignId === activeCampaign.id}
                        className="h-8 gap-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Retomar Fila
                      </Button>
                      {activeCampaign.pendingCount > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openRescheduleDialog(activeCampaign)}
                          className="h-8 gap-1.5 text-xs font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10"
                        >
                          <CalendarClock className="w-3.5 h-3.5 text-[#C5A059]" />
                          Reagendar Restante
                        </Button>
                      )}
                    </>
                  )}
                  {(activeCampaign.status === "running" || activeCampaign.status === "paused") && (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={controllingCampaignId === activeCampaign.id}
                      onClick={() => handleControlCampaign("cancel")}
                      className="h-8 gap-1.5 text-xs font-bold"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Cancelar
                    </Button>
                  )}
                  {(activeCampaign.status === "completed" || activeCampaign.status === "cancelled") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setActiveCampaign(null)}
                      className="h-8 text-xs"
                    >
                      Fechar Barra
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Painel de Disparos Programados (Agendados) */}
        {scheduledCampaigns.length > 0 && (
          <Card className="border-[#C5A059]/45 bg-gradient-to-r from-[#0F3D4C]/[0.04] via-card to-[#C5A059]/[0.05] dark:from-[#091E26] dark:via-[#0D2B36] dark:to-[#091E26] rounded-2xl shadow-sm">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="w-8 h-8 rounded-xl bg-[#091E26] border border-[#C5A059]/45 flex items-center justify-center text-[#E5C98B] shrink-0">
                    <CalendarClock className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-xs font-black uppercase tracking-wider text-foreground">
                      Disparos Programados na Fila ({scheduledCampaigns.length})
                    </h2>
                    <p className="text-[11px] text-muted-foreground">
                      Envio automático pelo servidor no horário marcado — funciona mesmo com esta página fechada.
                    </p>
                  </div>
                </div>
                <Badge variant="outline" className="text-[10px] font-bold border-[#C5A059]/40 text-[#0F3D4C] dark:text-[#E5C98B]">
                  Fuso: Horário de Brasília (America/Sao_Paulo)
                </Badge>
              </div>

              <div className="space-y-2">
                {scheduledCampaigns.map(camp => {
                  const schedMs = camp.scheduledAt ? Date.parse(camp.scheduledAt) : NaN
                  const isDueWaitingQueue =
                    Number.isFinite(schedMs) && schedMs <= clockNowMs && activeCampaign?.status === "running"
                  const formattedSched = formatScheduledDateTimePtBr(
                    camp.scheduledAt,
                    camp.scheduledTimeZone || BROADCAST_TIMEZONE
                  )
                  const countdownText = Number.isFinite(schedMs)
                    ? isDueWaitingQueue
                      ? "Aguardando término da fila em andamento"
                      : formatRelativeCountdown(schedMs, clockNowMs)
                    : ""
                  const isBusy = controllingCampaignId === camp.id

                  return (
                    <div
                      key={camp.id}
                      className="p-3 rounded-xl border border-[#C5A059]/30 bg-background/85 dark:bg-[#091E26]/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 text-[10px] font-extrabold gap-1 px-2 py-0.5">
                            <Clock className="w-3 h-3 text-[#C5A059]" />
                            {formattedSched}
                          </Badge>
                          {countdownText && (
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold ${
                                isDueWaitingQueue
                                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                  : "border-[#0F3D4C]/30 bg-[#0F3D4C]/5 text-[#0F3D4C] dark:text-[#E5C98B] dark:border-[#C5A059]/30"
                              }`}
                            >
                              {countdownText}
                            </Badge>
                          )}
                          <span className="text-xs font-black text-foreground truncate">{camp.name}</span>
                        </div>

                        <div className="flex items-center gap-3 flex-wrap text-[11px] text-muted-foreground">
                          <span className="font-bold text-foreground">
                            {camp.pendingCount ?? camp.totalCount} destinatário{(camp.pendingCount ?? camp.totalCount) === 1 ? "" : "s"}
                          </span>
                          <span>• Delay: {camp.minDelaySeconds}s a {camp.maxDelaySeconds}s</span>
                          <span>• Por {camp.createdBy}</span>
                        </div>

                        <p className="text-[11px] text-muted-foreground line-clamp-1 italic">
                          “{camp.messageTemplate.replace(/\s+/g, " ").trim()}”
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openCampaignDetails(camp.id)}
                          className="h-8 gap-1 text-[11px] font-bold rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Ver Fila
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => openRescheduleDialog(camp)}
                          className="h-8 gap-1 text-[11px] font-bold rounded-lg border-[#C5A059]/45 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C]/10"
                        >
                          <CalendarClock className="w-3.5 h-3.5 text-[#C5A059]" />
                          Reagendar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isBusy || activeCampaign?.status === "running"}
                          title={
                            activeCampaign?.status === "running"
                              ? "Aguarde ou pause a campanha em execução para disparar agora"
                              : "Iniciar esta campanha imediatamente"
                          }
                          onClick={() => handleControlSpecificCampaign(camp.id, "start_now")}
                          className="h-8 gap-1 text-[11px] font-bold rounded-lg bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/30"
                        >
                          {isBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                          Disparar Agora
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => setCancelScheduledTarget(camp)}
                          className="h-8 gap-1 text-[11px] font-bold rounded-lg border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                        >
                          <X className="w-3.5 h-3.5" />
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Barra de Abas do Módulo (Disparo Segmentado | Monitor de Energia) */}
        <div className="flex items-center gap-2 flex-wrap bg-card border border-border rounded-2xl p-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setActivePageTab("broadcast")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
              activePageTab === "broadcast"
                ? "bg-[#0F3D4C] text-white border border-[#C5A059]/40 shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            Disparo Segmentado (CRM &amp; PMS)
          </button>

          <button
            type="button"
            onClick={() => setActivePageTab("energia")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
              activePageTab === "energia"
                ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/60 shadow-sm"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
            }`}
          >
            <Zap
              className={`w-3.5 h-3.5 ${
                powerOutageLiveStatus === "outage_active" || powerOutageLiveStatus === "recovery_pending_debounce"
                  ? "text-rose-400 animate-pulse"
                  : powerOutageLiveStatus === "outage_pending_debounce"
                    ? "text-amber-400 animate-pulse"
                    : "text-[#C5A059]"
              }`}
            />
            Monitor de Energia
            {(powerOutageLiveStatus === "outage_active" || powerOutageLiveStatus === "recovery_pending_debounce") && (
              <Badge className="bg-rose-600 text-white border-0 text-[9px] font-black px-1.5 py-0 animate-pulse">
                SEM ENERGIA
              </Badge>
            )}
            {powerOutageLiveStatus === "outage_pending_debounce" && (
              <Badge className="bg-amber-500 text-slate-950 border-0 text-[9px] font-black px-1.5 py-0">
                VALIDANDO
              </Badge>
            )}
          </button>
        </div>

        {/* Layout Principal: Monitor de Energia OU Disparo Segmentado em 3 Colunas */}
        {activePageTab === "energia" ? (
          <PowerOutageMonitorPanel
            onInspectCampaign={(campaignId) => openCampaignDetails(campaignId)}
            onStatusChange={(st) => setPowerOutageLiveStatus(st)}
          />
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* ══════════════════════════════════════════════════════════════════
              COLUNA 1 (ESQUERDA): CONSTRUTOR DE FILTROS COMBINÁVEIS (3 cols)
             ══════════════════════════════════════════════════════════════════ */}
          <div className="lg:col-span-3 bg-card border border-border rounded-2xl shadow-xs overflow-hidden flex flex-col">
            <div className="p-3.5 border-b border-border flex items-center justify-between bg-muted/30">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-primary" />
                <span className="font-black text-xs uppercase tracking-wider text-foreground">
                  1. Construtor de Filtros
                </span>
                {activeFilterBadgesCount > 0 && (
                  <Badge className="h-5 px-1.5 text-[10px] font-black bg-primary text-primary-foreground">
                    {activeFilterBadgesCount}
                  </Badge>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleResetFilters}
                className="h-7 px-2 text-[11px] font-bold text-muted-foreground hover:text-foreground gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                Limpar filtros
              </Button>
            </div>

            <div className="divide-y divide-border max-h-[calc(100dvh-12rem)] overflow-y-auto">
              {/* 1.1. Status da Reserva / Momento do Hóspede */}
              <div className="p-3.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => toggleSection("moment")}
                  className="w-full flex items-center justify-between text-left"
                >
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-emerald-600" />
                    <span className="font-bold text-xs text-foreground">
                      Momento do Hóspede
                    </span>
                  </div>
                  {openSections.moment ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                </button>

                {openSections.moment && (
                  <div className="space-y-2.5 pt-1">
                    {/* Opção A: Vão entrar (Pré-check-in) */}
                    <div className={`rounded-xl border p-2.5 transition-all ${filters.moments.includes("pre_checkin") ? "border-sky-500/50 bg-sky-500/5" : "border-border bg-background/50"}`}>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={filters.moments.includes("pre_checkin")}
                          onChange={() => toggleMoment("pre_checkin")}
                          className="rounded border-border text-sky-600 focus:ring-sky-500 w-4 h-4"
                        />
                        <div className="flex-1">
                          <span className="text-xs font-bold text-foreground block">
                            Vão entrar (Pré-check-in)
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            Reservas confirmadas com entrada futura ou hoje
                          </span>
                        </div>
                      </label>

                      {filters.moments.includes("pre_checkin") && (
                        <div className="mt-2.5 pt-2.5 border-t border-border/60 space-y-2 text-xs">
                          <div className="grid grid-cols-2 gap-1">
                            {[
                              { id: "all", label: "Todas futuras" },
                              { id: "next_hours", label: "Próximas X horas" },
                              { id: "next_days", label: "Próximos X dias" },
                              { id: "custom_dates", label: "Período exato" }
                            ].map(opt => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setFilters(prev => ({ ...prev, preCheckinMode: opt.id as any }))}
                                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border text-left transition-all ${
                                  filters.preCheckinMode === opt.id
                                    ? "bg-sky-600 text-white border-sky-600"
                                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {filters.preCheckinMode === "next_hours" && (
                            <div className="space-y-1.5 pt-1">
                              <span className="text-[10px] font-bold text-muted-foreground block">
                                Entram nas próximas horas:
                              </span>
                              <div className="flex items-center gap-1 flex-wrap">
                                {[6, 12, 24, 48].map(h => (
                                  <button
                                    key={h}
                                    type="button"
                                    onClick={() => setNumericFilterPreset("preCheckinHours", h)}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                      filters.preCheckinHours === h && filterDrafts.preCheckinHours === undefined
                                        ? "bg-sky-600 text-white border-sky-600"
                                        : "bg-background border-border text-muted-foreground"
                                    }`}
                                  >
                                    {h}h
                                  </button>
                                ))}
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={filterDrafts.preCheckinHours ?? String(filters.preCheckinHours)}
                                  onChange={e => handleNumericFilterChange("preCheckinHours", e.target.value, 720)}
                                  onBlur={() => handleNumericFilterBlur("preCheckinHours", 24, 720)}
                                  className="h-6 w-16 text-[11px] px-1.5"
                                />
                                <span className="text-[10px] text-muted-foreground">horas</span>
                              </div>
                            </div>
                          )}

                          {filters.preCheckinMode === "next_days" && (
                            <div className="space-y-1.5 pt-1">
                              <span className="text-[10px] font-bold text-muted-foreground block">
                                Entram nos próximos dias:
                              </span>
                              <div className="flex items-center gap-1 flex-wrap">
                                {[3, 7, 15, 30].map(d => (
                                  <button
                                    key={d}
                                    type="button"
                                    onClick={() => setNumericFilterPreset("preCheckinDays", d)}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                      filters.preCheckinDays === d && filterDrafts.preCheckinDays === undefined
                                        ? "bg-sky-600 text-white border-sky-600"
                                        : "bg-background border-border text-muted-foreground"
                                    }`}
                                  >
                                    {d}d
                                  </button>
                                ))}
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={filterDrafts.preCheckinDays ?? String(filters.preCheckinDays)}
                                  onChange={e => handleNumericFilterChange("preCheckinDays", e.target.value, 365)}
                                  onBlur={() => handleNumericFilterBlur("preCheckinDays", 7, 365)}
                                  className="h-6 w-16 text-[11px] px-1.5"
                                />
                                <span className="text-[10px] text-muted-foreground">dias</span>
                              </div>
                            </div>
                          )}

                          {filters.preCheckinMode === "custom_dates" && (
                            <div className="grid grid-cols-2 gap-1.5 pt-1">
                              <div>
                                <Label className="text-[10px] text-muted-foreground">De (Check-in)</Label>
                                <Input
                                  type="date"
                                  value={filters.preCheckinStartDate}
                                  onChange={e => setFilters(prev => ({ ...prev, preCheckinStartDate: e.target.value }))}
                                  className="h-7 text-[11px] px-1.5"
                                />
                              </div>
                              <div>
                                <Label className="text-[10px] text-muted-foreground">Até (Check-in)</Label>
                                <Input
                                  type="date"
                                  value={filters.preCheckinEndDate}
                                  onChange={e => setFilters(prev => ({ ...prev, preCheckinEndDate: e.target.value }))}
                                  className="h-7 text-[11px] px-1.5"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Opção B: Já entraram (In-house / Hospedados no momento) */}
                    <div className={`rounded-xl border p-2.5 transition-all ${filters.moments.includes("in_house") ? "border-emerald-500/50 bg-emerald-500/5" : "border-border bg-background/50"}`}>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={filters.moments.includes("in_house")}
                          onChange={() => toggleMoment("in_house")}
                          className="rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                        />
                        <div className="flex-1">
                          <span className="text-xs font-bold text-foreground block">
                            Já entraram (In-house / Hospedados)
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            Hóspedes com check-in ativo no momento
                          </span>
                        </div>
                      </label>

                      {filters.moments.includes("in_house") && (
                        <div className="mt-2.5 pt-2.5 border-t border-border/60 space-y-2 text-xs">
                          <div className="grid grid-cols-1 gap-1">
                            {[
                              { id: "all", label: "Todos hospedados agora" },
                              { id: "entered_last_hours", label: "Entraram nas últimas X horas" },
                              { id: "entered_last_days", label: "Entraram nos últimos X dias" },
                              { id: "leaving_next_hours", label: "Saem nas próximas X horas" },
                              { id: "leaving_next_days", label: "Saem nos próximos X dias" }
                            ].map(opt => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setFilters(prev => ({ ...prev, inHouseMode: opt.id as any }))}
                                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border text-left transition-all ${
                                  filters.inHouseMode === opt.id
                                    ? "bg-emerald-600 text-white border-emerald-600"
                                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {filters.inHouseMode === "entered_last_hours" && (
                            <div className="flex items-center gap-1 flex-wrap pt-1">
                              {[6, 12, 24, 48].map(h => (
                                <button
                                  key={h}
                                  type="button"
                                  onClick={() => setNumericFilterPreset("inHouseHours", h)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                    filters.inHouseHours === h && filterDrafts.inHouseHours === undefined ? "bg-emerald-600 text-white border-emerald-600" : "bg-background border-border text-muted-foreground"
                                  }`}
                                >
                                  {h}h
                                </button>
                              ))}
                              <Input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={filterDrafts.inHouseHours ?? String(filters.inHouseHours)}
                                onChange={e => handleNumericFilterChange("inHouseHours", e.target.value, 720)}
                                onBlur={() => handleNumericFilterBlur("inHouseHours", 24, 720)}
                                className="h-6 w-16 text-[11px] px-1.5"
                              />
                              <span className="text-[10px] text-muted-foreground">horas</span>
                            </div>
                          )}

                          {filters.inHouseMode === "entered_last_days" && (
                            <div className="flex items-center gap-1 flex-wrap pt-1">
                              {[1, 3, 7, 15].map(d => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => setNumericFilterPreset("inHouseDays", d)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                    filters.inHouseDays === d && filterDrafts.inHouseDays === undefined ? "bg-emerald-600 text-white border-emerald-600" : "bg-background border-border text-muted-foreground"
                                  }`}
                                >
                                  {d}d
                                </button>
                              ))}
                              <Input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={filterDrafts.inHouseDays ?? String(filters.inHouseDays)}
                                onChange={e => handleNumericFilterChange("inHouseDays", e.target.value, 180)}
                                onBlur={() => handleNumericFilterBlur("inHouseDays", 3, 180)}
                                className="h-6 w-16 text-[11px] px-1.5"
                              />
                              <span className="text-[10px] text-muted-foreground">dias</span>
                            </div>
                          )}

                          {filters.inHouseMode === "leaving_next_hours" && (
                            <div className="flex items-center gap-1 flex-wrap pt-1">
                              {[6, 12, 24, 48].map(h => (
                                <button
                                  key={h}
                                  type="button"
                                  onClick={() => setNumericFilterPreset("inHouseLeavingHours", h)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                    filters.inHouseLeavingHours === h && filterDrafts.inHouseLeavingHours === undefined ? "bg-emerald-600 text-white border-emerald-600" : "bg-background border-border text-muted-foreground"
                                  }`}
                                >
                                  {h}h
                                </button>
                              ))}
                              <Input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={filterDrafts.inHouseLeavingHours ?? String(filters.inHouseLeavingHours)}
                                onChange={e => handleNumericFilterChange("inHouseLeavingHours", e.target.value, 720)}
                                onBlur={() => handleNumericFilterBlur("inHouseLeavingHours", 24, 720)}
                                className="h-6 w-16 text-[11px] px-1.5"
                              />
                              <span className="text-[10px] text-muted-foreground">horas</span>
                            </div>
                          )}

                          {filters.inHouseMode === "leaving_next_days" && (
                            <div className="flex items-center gap-1 flex-wrap pt-1">
                              {[1, 2, 3, 7].map(d => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => setNumericFilterPreset("inHouseLeavingDays", d)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                    filters.inHouseLeavingDays === d && filterDrafts.inHouseLeavingDays === undefined ? "bg-emerald-600 text-white border-emerald-600" : "bg-background border-border text-muted-foreground"
                                  }`}
                                >
                                  {d}d
                                </button>
                              ))}
                              <Input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={filterDrafts.inHouseLeavingDays ?? String(filters.inHouseLeavingDays)}
                                onChange={e => handleNumericFilterChange("inHouseLeavingDays", e.target.value, 180)}
                                onBlur={() => handleNumericFilterBlur("inHouseLeavingDays", 3, 180)}
                                className="h-6 w-16 text-[11px] px-1.5"
                              />
                              <span className="text-[10px] text-muted-foreground">dias</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Opção C: Já saíram (Pós-check-out) */}
                    <div className={`rounded-xl border p-2.5 transition-all ${filters.moments.includes("post_checkout") ? "border-violet-500/50 bg-violet-500/5" : "border-border bg-background/50"}`}>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={filters.moments.includes("post_checkout")}
                          onChange={() => toggleMoment("post_checkout")}
                          className="rounded border-border text-violet-600 focus:ring-violet-500 w-4 h-4"
                        />
                        <div className="flex-1">
                          <span className="text-xs font-bold text-foreground block">
                            Já saíram (Pós-check-out)
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            Pesquisa de satisfação, achados ou remarketing
                          </span>
                        </div>
                      </label>

                      {filters.moments.includes("post_checkout") && (
                        <div className="mt-2.5 pt-2.5 border-t border-border/60 space-y-2 text-xs">
                          <div className="grid grid-cols-2 gap-1">
                            {[
                              { id: "last_hours", label: "Últimas X horas" },
                              { id: "last_days", label: "Últimos X dias" },
                              { id: "custom_dates", label: "Período exato" },
                              { id: "all", label: "Todo o histórico" }
                            ].map(opt => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setFilters(prev => ({ ...prev, postCheckoutMode: opt.id as any }))}
                                className={`px-2 py-1 rounded-lg text-[11px] font-semibold border text-left transition-all ${
                                  filters.postCheckoutMode === opt.id
                                    ? "bg-violet-600 text-white border-violet-600"
                                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>

                          {filters.postCheckoutMode === "last_hours" && (
                            <div className="space-y-1.5 pt-1">
                              <span className="text-[10px] font-bold text-muted-foreground block">
                                Saíram nas últimas horas:
                              </span>
                              <div className="flex items-center gap-1 flex-wrap">
                                {[2, 6, 12, 24].map(h => (
                                  <button
                                    key={h}
                                    type="button"
                                    onClick={() => setNumericFilterPreset("postCheckoutHours", h)}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                      filters.postCheckoutHours === h && filterDrafts.postCheckoutHours === undefined ? "bg-violet-600 text-white border-violet-600" : "bg-background border-border text-muted-foreground"
                                    }`}
                                  >
                                    {h}h
                                  </button>
                                ))}
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={filterDrafts.postCheckoutHours ?? String(filters.postCheckoutHours)}
                                  onChange={e => handleNumericFilterChange("postCheckoutHours", e.target.value, 720)}
                                  onBlur={() => handleNumericFilterBlur("postCheckoutHours", 24, 720)}
                                  className="h-6 w-16 text-[11px] px-1.5"
                                />
                                <span className="text-[10px] text-muted-foreground">horas</span>
                              </div>
                            </div>
                          )}

                          {filters.postCheckoutMode === "last_days" && (
                            <div className="space-y-1.5 pt-1">
                              <span className="text-[10px] font-bold text-muted-foreground block">
                                Saíram nos últimos dias:
                              </span>
                              <div className="flex items-center gap-1 flex-wrap">
                                {[7, 30, 90, 180].map(d => (
                                  <button
                                    key={d}
                                    type="button"
                                    onClick={() => setNumericFilterPreset("postCheckoutDays", d)}
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                      filters.postCheckoutDays === d && filterDrafts.postCheckoutDays === undefined ? "bg-violet-600 text-white border-violet-600" : "bg-background border-border text-muted-foreground"
                                    }`}
                                  >
                                    {d}d
                                  </button>
                                ))}
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={filterDrafts.postCheckoutDays ?? String(filters.postCheckoutDays)}
                                  onChange={e => handleNumericFilterChange("postCheckoutDays", e.target.value, 1095)}
                                  onBlur={() => handleNumericFilterBlur("postCheckoutDays", 30, 1095)}
                                  className="h-6 w-16 text-[11px] px-1.5"
                                />
                                <span className="text-[10px] text-muted-foreground">dias</span>
                              </div>
                            </div>
                          )}

                          {filters.postCheckoutMode === "custom_dates" && (
                            <div className="grid grid-cols-2 gap-1.5 pt-1">
                              <div>
                                <Label className="text-[10px] text-muted-foreground">De (Check-out)</Label>
                                <Input
                                  type="date"
                                  value={filters.postCheckoutStartDate}
                                  onChange={e => setFilters(prev => ({ ...prev, postCheckoutStartDate: e.target.value }))}
                                  className="h-7 text-[11px] px-1.5"
                                />
                              </div>
                              <div>
                                <Label className="text-[10px] text-muted-foreground">Até (Check-out)</Label>
                                <Input
                                  type="date"
                                  value={filters.postCheckoutEndDate}
                                  onChange={e => setFilters(prev => ({ ...prev, postCheckoutEndDate: e.target.value }))}
                                  className="h-7 text-[11px] px-1.5"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 1.2. Canal de Origem (Multi-select) */}
              <div className="p-3.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => toggleSection("channels")}
                  className="w-full flex items-center justify-between text-left"
                >
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span className="font-bold text-xs text-foreground">
                      Canal de Origem
                    </span>
                    {filters.channels.length > 0 && (
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                        {filters.channels.length}
                      </Badge>
                    )}
                  </div>
                  {openSections.channels ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                </button>

                {openSections.channels && (
                  <div className="space-y-1.5 pt-1">
                    {channelsMeta.map(ch => {
                      const checked = filters.channels.includes(ch.id)
                      return (
                        <label
                          key={ch.id}
                          className={`flex items-center justify-between p-2 rounded-xl border text-xs cursor-pointer transition-all ${
                            checked ? "border-indigo-500/50 bg-indigo-500/10 font-bold" : "border-border/60 hover:bg-muted/40"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleArrayFilter("channels", ch.id)}
                              className="rounded border-border text-indigo-600 w-3.5 h-3.5"
                            />
                            <span>{ch.label}</span>
                          </div>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {ch.count}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* 1.3. Localidade do Hóspede (Multi-select dinâmico com busca) */}
              <div className="p-3.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => toggleSection("locality")}
                  className="w-full flex items-center justify-between text-left"
                >
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-amber-600" />
                    <span className="font-bold text-xs text-foreground">
                      Localidade (Cidade / UF)
                    </span>
                    {(filters.cities.length + filters.states.length) > 0 && (
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                        {filters.cities.length + filters.states.length}
                      </Badge>
                    )}
                  </div>
                  {openSections.locality ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                </button>

                {openSections.locality && (
                  <div className="space-y-2.5 pt-1">
                    {/* Filtro rápido por UF / Estado */}
                    {states.length > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Filtro Rápido por UF
                          </span>
                          {(filters.states.length > 0 || filters.cities.length > 0) && (
                            <button
                              type="button"
                              onClick={() => setFilters(prev => ({ ...prev, states: [], cities: [] }))}
                              className="text-[10px] text-primary hover:underline font-semibold"
                            >
                              Limpar localidade
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1 flex-wrap">
                          {states.map(st => {
                            const active = filters.states.includes(st.state)
                            return (
                              <button
                                key={st.state}
                                type="button"
                                onClick={() => toggleArrayFilter("states", st.state)}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-all ${
                                  active
                                    ? "bg-amber-600 text-white border-amber-600"
                                    : "bg-background border-border text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {st.state} <span className="opacity-70 text-[9px]">({st.count})</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Busca rápida de Cidades (SELECT DISTINCT do CRM) */}
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <Input
                          placeholder="Buscar cidade no CRM..."
                          value={citySearchQuery}
                          onChange={e => setCitySearchQuery(e.target.value)}
                          className="h-8 pl-8 text-xs rounded-xl"
                        />
                      </div>

                      <div className="max-h-44 overflow-y-auto border border-border/70 rounded-xl p-1.5 space-y-1 bg-background/40">
                        {visibleLocalities.length === 0 ? (
                          <div className="text-center py-4 text-[11px] text-muted-foreground">
                            Nenhuma cidade encontrada para "{citySearchQuery}".
                          </div>
                        ) : (
                          visibleLocalities.map(loc => {
                            const checked = filters.cities.includes(loc.key)
                            return (
                              <label
                                key={loc.key}
                                className={`flex items-center justify-between px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                                  checked ? "bg-amber-500/15 font-bold text-foreground" : "hover:bg-muted/50 text-muted-foreground"
                                }`}
                              >
                                <div className="flex items-center gap-2 truncate">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleArrayFilter("cities", loc.key)}
                                    className="rounded border-border text-amber-600 w-3.5 h-3.5 shrink-0"
                                  />
                                  <span className="truncate">{loc.label}</span>
                                </div>
                                <span className="text-[10px] font-mono opacity-75 shrink-0 ml-1">
                                  {loc.count}
                                </span>
                              </label>
                            )
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 1.4. Filtros Operacionais e de CRM Adicionais */}
              <div className="p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => toggleSection("operational")}
                  className="w-full flex items-center justify-between text-left"
                >
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-primary" />
                    <span className="font-bold text-xs text-foreground">
                      Operacional & CRM
                    </span>
                  </div>
                  {openSections.operational ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                </button>

                {openSections.operational && (
                  <div className="space-y-3 pt-1">
                    {/* Unidades / Flats Multi-select */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
                          Unidade / Flat ({filters.flats.length > 0 ? `${filters.flats.length} selecionados` : "Todos"})
                        </Label>
                        {filters.flats.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setFilters(prev => ({ ...prev, flats: [] }))}
                            className="text-[10px] text-primary hover:underline font-semibold"
                          >
                            Limpar
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {flatsMeta.map(f => {
                          const selected = filters.flats.includes(f.number)
                          return (
                            <button
                              key={f.number}
                              type="button"
                              onClick={() => toggleArrayFilter("flats", f.number)}
                              className={`py-1 px-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                                selected
                                  ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                                  : "bg-background text-muted-foreground border-border hover:text-foreground"
                              }`}
                            >
                              {f.number}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Status de Check-in / Cadastro */}
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold text-foreground">
                        Status de Check-in / Cadastro
                      </Label>
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { id: "all", label: "Todos" },
                          { id: "completed", label: "Concluído" },
                          { id: "pending", label: "Pendente" }
                        ].map(st => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => setFilters(prev => ({ ...prev, checkinStatus: st.id as any }))}
                            className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-all ${
                              filters.checkinStatus === st.id
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background text-muted-foreground border-border hover:text-foreground"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Recorrência no CRM */}
                    <div className="space-y-1">
                      <Label className="text-[11px] font-bold text-foreground">
                        Recorrência no Histórico
                      </Label>
                      <div className="grid grid-cols-3 gap-1">
                        {[
                          { id: "all", label: "Todos" },
                          { id: "first_stay", label: "1ª Estadia" },
                          { id: "recurring", label: "Recorrentes" }
                        ].map(rec => (
                          <button
                            key={rec.id}
                            type="button"
                            onClick={() => setFilters(prev => ({ ...prev, recurrence: rec.id as any }))}
                            className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-all ${
                              filters.recurrence === rec.id
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background text-muted-foreground border-border hover:text-foreground"
                            }`}
                          >
                            {rec.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Toggle Apenas com WhatsApp válido */}
                    <div className="flex items-center justify-between pt-1 border-t border-border/60">
                      <div>
                        <span className="text-xs font-bold text-foreground block">
                          Apenas com WhatsApp válido
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Oculta cadastros sem telefone celular
                        </span>
                      </div>
                      <Switch
                        checked={filters.onlyValidWhatsapp}
                        onCheckedChange={val => setFilters(prev => ({ ...prev, onlyValidWhatsapp: val }))}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
              COLUNA 2 (CENTRAL): PREVIEW EM TEMPO REAL E EXCEÇÕES (5 cols)
             ══════════════════════════════════════════════════════════════════ */}
          <div className="lg:col-span-5 bg-card border border-border rounded-2xl shadow-xs flex flex-col overflow-hidden">
            {/* Cabeçalho Central + Equação de Destinatários */}
            <div className="p-3.5 border-b border-border space-y-3 bg-muted/20">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-600" />
                  <span className="font-black text-xs uppercase tracking-wider text-foreground">
                    2. Destinatários em Tempo Real & Exceções
                  </span>
                  {isLoadingSegment && (
                    <RefreshCw className="w-3.5 h-3.5 text-muted-foreground animate-spin" />
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {excludedGuestIds.size > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleClearExceptions}
                      className="h-7 px-2 text-[11px] font-bold text-amber-600 border-amber-500/30 hover:bg-amber-500/10"
                    >
                      Restaurar {excludedGuestIds.size} exceç{excludedGuestIds.size === 1 ? "ão" : "ões"}
                    </Button>
                  )}
                  {filteredGuests.length > 0 && activeExcludedCount < filteredGuests.length && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleExcludeAllFiltered}
                      className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Desmarcar todos
                    </Button>
                  )}
                </div>
              </div>

              {/* Contador Matemático Obrigatório:
                  Total filtrado (X) - Excluídos manualmente (Y) + Incluídos manualmente (Z) = Total para envio (W) */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-background border border-border rounded-xl p-2 text-center">
                  <div className="p-1.5 rounded-lg bg-muted/40">
                    <span className="text-[10px] font-semibold text-muted-foreground block">
                      Total filtrado
                    </span>
                    <span className="text-sm font-black text-foreground">
                      {totalFilteredCount}
                    </span>
                  </div>

                  <div className="p-1.5 rounded-lg bg-rose-500/5 border border-rose-500/20">
                    <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 block">
                      - Excluídos man.
                    </span>
                    <span className="text-sm font-black text-rose-600 dark:text-rose-400">
                      {activeExcludedCount}
                    </span>
                  </div>

                  <div className="p-1.5 rounded-lg bg-indigo-500/5 border border-indigo-500/20">
                    <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 block">
                      + Incluídos man.
                    </span>
                    <span className="text-sm font-black text-indigo-600 dark:text-indigo-400">
                      {effectiveManualGuests.length}
                    </span>
                  </div>

                  <div className="p-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                    <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 block">
                      = Total p/ Envio
                    </span>
                    <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
                      {finalRecipients.length}
                    </span>
                  </div>
                </div>
                <div className="px-2 py-1 rounded-lg bg-muted/40 border border-border/60 text-[10px] text-center font-semibold text-muted-foreground">
                  Total filtrado (<strong className="text-foreground">{totalFilteredCount}</strong>) - Excluídos manualmente (<strong className="text-rose-600 dark:text-rose-400">{activeExcludedCount}</strong>) + Incluídos manualmente (<strong className="text-indigo-600 dark:text-indigo-400">{effectiveManualGuests.length}</strong>) = Total para envio (<strong className="text-emerald-600 dark:text-emerald-400">{finalRecipients.length}</strong>)
                </div>
              </div>

              {/* Busca "Adicionar hóspede manualmente (Fora do filtro)" com Autocomplete */}
              <div className="relative" ref={manualSearchContainerRef}>
                <div className="relative">
                  <UserPlus className="w-3.5 h-3.5 text-indigo-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    placeholder="Adicionar hóspede manualmente (Fora do filtro): nome, telefone, CPF ou flat..."
                    value={manualSearchQuery}
                    onFocus={() => setManualDropdownOpen(true)}
                    onChange={e => {
                      setManualSearchQuery(e.target.value)
                      setManualDropdownOpen(true)
                    }}
                    className="h-9 pl-8 pr-8 text-xs rounded-xl border-indigo-500/30 focus-visible:ring-indigo-500"
                  />
                  {manualSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setManualSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {manualDropdownOpen && (
                  <div className="absolute left-0 right-0 mt-1 bg-card border border-border rounded-xl shadow-xl z-30 max-h-64 overflow-y-auto divide-y divide-border/60">
                    <div className="px-3 py-1.5 bg-muted/50 flex items-center justify-between text-[10px] font-bold text-muted-foreground">
                      <span>Busca em toda a base do CRM (Inclusão de Exceção)</span>
                      {isSearchingManual && <RefreshCw className="w-3 h-3 animate-spin" />}
                    </div>
                    {manualSearchResults.length === 0 ? (
                      <div className="p-4 text-center text-xs text-muted-foreground">
                        Nenhum hóspede encontrado no CRM.
                      </div>
                    ) : (
                      manualSearchResults.map(candidate => {
                        const alreadyIncluded = finalRecipients.some(
                          r => r.guestKey === candidate.guestKey || (r.phone && candidate.phone && r.phone === candidate.phone)
                        )
                        const hasValidPhone = Boolean(candidate.isValidWhatsapp && candidate.phone && candidate.phone.length >= 10)
                        return (
                          <div
                            key={candidate.guestKey}
                            onClick={() => handleAddManualGuest(candidate)}
                            className={`px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                              hasValidPhone ? "hover:bg-muted/60 cursor-pointer" : "opacity-60 cursor-not-allowed bg-muted/20"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-foreground truncate">{candidate.name}</span>
                                {candidate.flatNumber && (
                                  <Badge variant="outline" className="text-[10px] h-4 px-1">
                                    Flat {candidate.flatNumber}
                                  </Badge>
                                )}
                                <Badge variant="secondary" className="text-[9px] h-4 px-1">
                                  {candidate.channelLabel}
                                </Badge>
                              </div>
                              <div className="text-[10px] text-muted-foreground flex items-center gap-2 mt-0.5">
                                <span className={!hasValidPhone ? "text-rose-600 font-semibold" : ""}>
                                  {candidate.formattedPhone || "Sem WhatsApp válido"}
                                </span>
                                {candidate.localityLabel && <span>• {candidate.localityLabel}</span>}
                                {candidate.checkinDate && (
                                  <span>• {formatDateBrShort(candidate.checkinDate)} a {formatDateBrShort(candidate.checkoutDate)}</span>
                                )}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              disabled={!hasValidPhone}
                              variant={alreadyIncluded ? "secondary" : !hasValidPhone ? "outline" : "default"}
                              className="h-7 px-2.5 text-[11px] font-bold shrink-0"
                            >
                              {!hasValidPhone ? "Sem WhatsApp" : alreadyIncluded ? "Já na lista" : "+ Incluir"}
                            </Button>
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Barra secundária de filtro local na tabela e toggle de desmarcados */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    placeholder="Filtrar rapidamente na listagem abaixo..."
                    value={recipientListSearch}
                    onChange={e => setRecipientListSearch(e.target.value)}
                    className="h-7 pl-8 text-[11px] rounded-lg bg-background"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none shrink-0">
                  <input
                    type="checkbox"
                    checked={showExcludedInTable}
                    onChange={e => setShowExcludedInTable(e.target.checked)}
                    className="rounded border-border w-3.5 h-3.5"
                  />
                  Mostrar desmarcados ({activeExcludedCount})
                </label>
              </div>
            </div>

            {/* Listagem Reativa de Destinatários */}
            <div className="divide-y divide-border max-h-[calc(100dvh-23rem)] overflow-y-auto">
              {displayTableRows.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Users className="w-8 h-8 text-muted-foreground/50 mx-auto" />
                  <p className="text-sm font-bold text-foreground">
                    Nenhum hóspede encontrado para a combinação atual de filtros
                  </p>
                  <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                    Ajuste os filtros no painel esquerdo ou utilize a busca acima para adicionar hóspedes manualmente fora do filtro.
                  </p>
                </div>
              ) : (
                displayTableRows.map(({ guest, isIncluded, isExcludedFromFilter }) => {
                  const isPreviewSelected = previewGuest?.guestKey === guest.guestKey
                  const momentBadge =
                    guest.moment === "in_house"
                      ? { label: "Hospedado", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" }
                      : guest.moment === "pre_checkin"
                      ? { label: "Vão entrar", cls: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30" }
                      : { label: "Pós-check-out", cls: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30" }

                  return (
                    <div
                      key={guest.guestKey}
                      className={`p-3 transition-all flex items-start gap-2.5 ${
                        !isIncluded
                          ? "bg-muted/30 opacity-60"
                          : isPreviewSelected
                          ? "bg-emerald-500/5 border-l-2 border-l-emerald-600"
                          : "hover:bg-muted/20"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isIncluded}
                        onChange={() => toggleRecipientCheckbox(guest)}
                        title={isIncluded ? "Desmarcar destinatário (adicionar às exceções)" : "Remarcar destinatário"}
                        className="mt-1 rounded border-border text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer shrink-0"
                      />

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span className={`text-xs font-black truncate ${!isIncluded ? "line-through text-muted-foreground" : "text-foreground"}`}>
                              {guest.name}
                            </span>

                            {/* Badge de Origem: Filtro vs Inclusão Manual */}
                            {guest.originType === "manual" ? (
                              <Badge className="h-4 px-1.5 text-[9px] font-black bg-indigo-600 text-white">
                                Inclusão Manual
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="h-4 px-1.5 text-[9px] font-bold border-border text-muted-foreground">
                                Filtro
                              </Badge>
                            )}

                            {isExcludedFromFilter && (
                              <Badge variant="destructive" className="h-4 px-1.5 text-[9px] font-bold">
                                Exceção (Desmarcado)
                              </Badge>
                            )}

                            {guest.deduplicatedCount && guest.deduplicatedCount > 1 && (
                              <Badge variant="secondary" className="h-4 px-1.5 text-[9px] font-bold" title={`Agrupado automaticamente a partir de ${guest.deduplicatedCount} reservas no mesmo telefone`}>
                                {guest.deduplicatedCount} reservas agrupadas
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSelectedPreviewGuestKey(guest.guestKey)}
                              title="Visualizar preview da mensagem com os dados deste hóspede"
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border flex items-center gap-1 transition-colors ${
                                isPreviewSelected
                                  ? "bg-emerald-600 text-white border-emerald-600"
                                  : "bg-background border-border text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              <Eye className="w-3 h-3" />
                              Preview
                            </button>
                          </div>
                        </div>

                        {/* Linha 2: Telefone, Cidade/UF, Canal e Flat */}
                        <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                          <span className="font-mono font-semibold text-foreground/90 flex items-center gap-1">
                            <Phone className="w-3 h-3 text-emerald-600" />
                            {guest.formattedPhone || "Sem WhatsApp"}
                          </span>

                          {guest.unitsLabel && (
                            <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-bold bg-primary/5 border-primary/20 text-foreground">
                              Flat {guest.unitsLabel}
                            </Badge>
                          )}

                          <Badge variant="outline" className={`h-4 px-1.5 text-[10px] font-bold ${momentBadge.cls}`}>
                            {momentBadge.label}
                          </Badge>

                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
                            {guest.channelLabel}
                          </Badge>

                          {guest.localityLabel && (
                            <span className="flex items-center gap-0.5 text-[10px]">
                              <MapPin className="w-3 h-3 text-amber-600" />
                              {guest.localityLabel}
                            </span>
                          )}
                        </div>

                        {/* Linha 3: Datas e horários de Check-in e Check-out + Recorrência */}
                        <div className="flex items-center gap-3 flex-wrap text-[10px] text-muted-foreground pt-0.5">
                          {guest.checkinDate && (
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-sky-600" />
                              <strong>Entrada:</strong> {formatDateBrShort(guest.checkinDate)} às {guest.checkinTime || "14:00"}
                            </span>
                          )}
                          {guest.checkoutDate && (
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-violet-600" />
                              <strong>Saída:</strong> {formatDateBrShort(guest.checkoutDate)} às {guest.checkoutTime || "12:00"}
                            </span>
                          )}
                          <span>
                            • {guest.totalStays > 1 ? `Recorrente (${guest.totalStays} estadias)` : "1ª estadia"}
                          </span>
                          <span>
                            • Cadastro: {guest.checkinStatus === "completed" ? "Concluído ✓" : "Pendente"}
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
              COLUNA 3 (DIREITA): COMPOSITOR DE MENSAGEM E DISPARO (4 cols)
             ══════════════════════════════════════════════════════════════════ */}
          <div className="lg:col-span-4 bg-card border border-border rounded-2xl shadow-xs flex flex-col overflow-hidden">
            <div className="p-3.5 border-b border-border flex items-center justify-between bg-muted/30">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span className="font-black text-xs uppercase tracking-wider text-foreground">
                  3. Compositor & Disparo em Fila
                </span>
              </div>
              <Badge variant="outline" className="text-[10px] font-bold">
                {finalRecipients.length} destinatário{finalRecipients.length === 1 ? "" : "s"}
              </Badge>
            </div>

            <div className="p-3.5 space-y-3.5">
              {/* Nome da Campanha e Modelos Rápidos */}
              <div className="grid grid-cols-1 gap-2">
                <div>
                  <Label className="text-[11px] font-bold text-foreground">
                    Identificação do Disparo / Campanha (Opcional)
                  </Label>
                  <Input
                    placeholder="Ex: Aviso Manutenção Hidráulica • Flats Hospedados"
                    value={campaignName}
                    onChange={e => setCampaignName(e.target.value)}
                    className="h-8 text-xs mt-1 rounded-xl"
                  />
                </div>

                <div>
                  <Label className="text-[11px] font-bold text-foreground">
                    Modelos Prontos de Mensagem
                  </Label>
                  <div className="grid grid-cols-2 gap-1 mt-1">
                    {QUICK_BROADCAST_TEMPLATES.map(tpl => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => setMessageTemplate(tpl.text)}
                        className="px-2 py-1.5 rounded-lg border border-border bg-background hover:bg-muted/60 text-[10px] font-bold text-left truncate transition-colors"
                        title={tpl.label}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Atalhos de Variáveis Dinâmicas */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] font-bold text-foreground flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    Inserir Variável Dinâmica no Cursor
                  </Label>
                  <span className="text-[10px] text-muted-foreground">
                    Clique para inserir
                  </span>
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {DYNAMIC_VARIABLES.map(v => (
                    <button
                      key={v.tag}
                      type="button"
                      onClick={() => insertVariableAtCursor(v.tag)}
                      className="px-2 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-mono font-bold transition-all"
                      title={`Insere ${v.tag} (Ex: ${v.sample})`}
                    >
                      {v.tag}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editor da Mensagem */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <Label className="text-[11px] font-bold text-foreground">
                    Mensagem do WhatsApp
                  </Label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => applyWhatsAppFormatting("*")}
                      title="Negrito (*texto*)"
                      className="h-6 px-2 rounded-md border border-border bg-background hover:bg-muted text-[11px] font-black text-foreground transition-colors"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      onClick={() => applyWhatsAppFormatting("_")}
                      title="Itálico (_texto_)"
                      className="h-6 px-2 rounded-md border border-border bg-background hover:bg-muted text-[11px] italic font-serif font-semibold text-foreground transition-colors"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      onClick={() => applyWhatsAppFormatting("~")}
                      title="Tachado (~texto~)"
                      className="h-6 px-2 rounded-md border border-border bg-background hover:bg-muted text-[11px] line-through font-semibold text-foreground transition-colors"
                    >
                      S
                    </button>
                    <button
                      type="button"
                      onClick={() => applyWhatsAppFormatting("`")}
                      title="Monoespaçado (`código`)"
                      className="h-6 px-2 rounded-md border border-border bg-background hover:bg-muted text-[10px] font-mono font-bold text-foreground transition-colors"
                    >
                      {"</>"}
                    </button>
                    <span className="text-[10px] text-muted-foreground ml-1">
                      {messageTemplate.length} caracteres
                    </span>
                  </div>
                </div>
                <Textarea
                  ref={textareaRef}
                  rows={6}
                  value={messageTemplate}
                  onChange={e => setMessageTemplate(e.target.value)}
                  placeholder="Digite sua mensagem aqui usando {{primeiro_nome}}, {{unidade}}, {{data_checkin}}..."
                  className="text-xs font-sans leading-relaxed rounded-xl resize-y"
                />
              </div>

              {/* Preview Real da Mensagem (Bolha estilo WhatsApp) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-emerald-600" />
                    Preview Real da Mensagem
                  </span>
                  {previewGuest ? (
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold truncate max-w-[210px]">
                      Dados de: {previewGuest.name} {previewGuest.flatNumber ? `(Flat ${previewGuest.flatNumber})` : ""}
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground">
                      Dados de exemplo
                    </span>
                  )}
                </div>

                <div className="rounded-2xl bg-[#efeae2] dark:bg-slate-900 border border-border p-3 shadow-inner">
                  <div className="bg-[#d9fdd3] dark:bg-emerald-950/80 text-slate-900 dark:text-slate-100 rounded-2xl rounded-tr-xs p-3 text-xs whitespace-pre-wrap break-words leading-relaxed shadow-xs border border-emerald-500/20">
                    {renderedPreviewText ? (
                      renderWhatsAppFormattedText(renderedPreviewText)
                    ) : (
                      <span className="italic opacity-60">A pré-visualização aparecerá aqui...</span>
                    )}
                    <div className="text-[9px] text-right text-slate-500 dark:text-slate-400 mt-1 font-mono">
                      {new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} ✓✓
                    </div>
                  </div>
                </div>
              </div>

              {/* Configuração de Intervalo Anti-Bloqueio (Delay) */}
              <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Fila Segura Anti-Bloqueio (Delay Aleatório)
                  </span>
                  <span className="text-[10px] font-bold text-muted-foreground">
                    Tempo est.: {estimatedDurationLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[10px] text-muted-foreground">Intervalo Mínimo (seg)</Label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="3"
                      value={minDelayInput}
                      onChange={e => {
                        const raw = e.target.value.replace(/\D/g, "")
                        setMinDelayInput(raw)
                        const parsed = parseInt(raw, 10)
                        if (Number.isFinite(parsed) && parsed >= 1) {
                          setMinDelaySeconds(Math.min(3600, parsed))
                        }
                      }}
                      onBlur={() => {
                        const parsed = parseInt(minDelayInput.trim(), 10)
                        const safeMin = Number.isFinite(parsed) && parsed >= 1 ? Math.min(3600, parsed) : 3
                        setMinDelaySeconds(safeMin)
                        setMinDelayInput(String(safeMin))
                      }}
                      className="h-7 text-xs mt-0.5"
                    />
                  </div>
                  <div>
                    <Label className="text-[10px] text-muted-foreground">Intervalo Máximo (seg)</Label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="8"
                      value={maxDelayInput}
                      onChange={e => {
                        const raw = e.target.value.replace(/\D/g, "")
                        setMaxDelayInput(raw)
                        const parsed = parseInt(raw, 10)
                        if (Number.isFinite(parsed) && parsed >= 1) {
                          setMaxDelaySeconds(Math.min(3600, parsed))
                        }
                      }}
                      onBlur={() => {
                        const parsed = parseInt(maxDelayInput.trim(), 10)
                        const safeMax = Number.isFinite(parsed) && parsed >= 1 ? Math.min(3600, parsed) : 8
                        setMaxDelaySeconds(safeMax)
                        setMaxDelayInput(String(safeMax))
                      }}
                      className="h-7 text-xs mt-0.5"
                    />
                  </div>
                </div>
              </div>

              {/* Programação de Envio (Imediato vs Agendado com Data e Hora) */}
              <fieldset className="p-3 rounded-xl border border-[#C5A059]/35 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/65 space-y-2.5">
                <legend className="px-1.5 text-[11px] font-black text-foreground flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-[#C5A059]" />
                  Quando Disparar a Campanha
                </legend>

                <div className="grid grid-cols-2 gap-2">
                  <label
                    htmlFor={scheduleModeNowId}
                    className={`flex items-start gap-2 p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      scheduleMode === "now"
                        ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.07] dark:border-[#C5A059]/60 dark:bg-[#0F3D4C]/35 ring-1 ring-[#C5A059]/30"
                        : "border-border bg-background/70 hover:bg-muted/40"
                    }`}
                  >
                    <input
                      id={scheduleModeNowId}
                      type="radio"
                      name="broadcast_schedule_mode"
                      value="now"
                      checked={scheduleMode === "now"}
                      onChange={() => {
                        setScheduleMode("now")
                        setScheduleTouched(false)
                      }}
                      className="mt-0.5 w-3.5 h-3.5 accent-[#0F3D4C] dark:accent-[#C5A059] shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="text-[11px] font-extrabold text-foreground block leading-tight">
                        Disparar agora
                      </span>
                      <span className="text-[10px] text-muted-foreground block mt-0.5 leading-tight">
                        Inicia imediatamente na fila
                      </span>
                    </div>
                  </label>

                  <label
                    htmlFor={scheduleModeLaterId}
                    className={`flex items-start gap-2 p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      scheduleMode === "scheduled"
                        ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.07] dark:border-[#C5A059]/60 dark:bg-[#0F3D4C]/35 ring-1 ring-[#C5A059]/30"
                        : "border-border bg-background/70 hover:bg-muted/40"
                    }`}
                  >
                    <input
                      id={scheduleModeLaterId}
                      type="radio"
                      name="broadcast_schedule_mode"
                      value="scheduled"
                      checked={scheduleMode === "scheduled"}
                      onChange={() => {
                        setScheduleMode("scheduled")
                        setClockNowMs(Date.now())
                        const cur = resolveScheduleInTimeZone(scheduledDate, scheduledTime, BROADCAST_TIMEZONE)
                        if (!cur || cur.epochMs < Date.now() + 60_000) {
                          const fresh = getDefaultScheduleSlot(60)
                          setScheduledDate(fresh.date)
                          setScheduledTime(fresh.time)
                        }
                      }}
                      className="mt-0.5 w-3.5 h-3.5 accent-[#0F3D4C] dark:accent-[#C5A059] shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="text-[11px] font-extrabold text-foreground block leading-tight">
                        Agendar data e hora
                      </span>
                      <span className="text-[10px] text-muted-foreground block mt-0.5 leading-tight">
                        Programar envio automático
                      </span>
                    </div>
                  </label>
                </div>

                {scheduleMode === "scheduled" && (
                  <div className="space-y-2.5 pt-1 border-t border-border/60">
                    {/* Atalhos rápidos de agendamento */}
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-[10px] font-bold text-muted-foreground mr-0.5">Atalhos:</span>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("plus_30m")}
                        className="px-2 py-0.5 rounded-md border border-border bg-background hover:bg-[#0F3D4C]/10 hover:border-[#0F3D4C]/40 text-[10px] font-bold text-foreground transition-colors"
                      >
                        +30 min
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("plus_1h")}
                        className="px-2 py-0.5 rounded-md border border-border bg-background hover:bg-[#0F3D4C]/10 hover:border-[#0F3D4C]/40 text-[10px] font-bold text-foreground transition-colors"
                      >
                        +1 hora
                      </button>
                      {isToday18Future && (
                        <button
                          type="button"
                          onClick={() => applySchedulePreset("today_18")}
                          className="px-2 py-0.5 rounded-md border border-border bg-background hover:bg-[#0F3D4C]/10 hover:border-[#0F3D4C]/40 text-[10px] font-bold text-foreground transition-colors"
                        >
                          Hoje 18:00
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("tomorrow_09")}
                        className="px-2 py-0.5 rounded-md border border-border bg-background hover:bg-[#0F3D4C]/10 hover:border-[#0F3D4C]/40 text-[10px] font-bold text-foreground transition-colors"
                      >
                        Amanhã 09:00
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset("tomorrow_14")}
                        className="px-2 py-0.5 rounded-md border border-border bg-background hover:bg-[#0F3D4C]/10 hover:border-[#0F3D4C]/40 text-[10px] font-bold text-foreground transition-colors"
                      >
                        Amanhã 14:00
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label htmlFor={scheduleDateInputId} className="text-[10px] font-bold text-foreground block mb-1">
                          Data do envio <span aria-hidden="true" className="text-rose-500">*</span>
                        </Label>
                        <Input
                          ref={scheduleDateInputRef}
                          id={scheduleDateInputId}
                          name="scheduled_date"
                          type="date"
                          required
                          min={todayBrasiliaStr}
                          value={scheduledDate}
                          aria-invalid={scheduleTouched && !resolvedSchedulePreview.valid}
                          aria-describedby={scheduleHintId}
                          onChange={e => {
                            setScheduledDate(e.target.value)
                            setClockNowMs(Date.now())
                          }}
                          onBlur={() => setScheduleTouched(true)}
                          className="h-8 text-xs rounded-lg"
                        />
                      </div>
                      <div>
                        <Label htmlFor={scheduleTimeInputId} className="text-[10px] font-bold text-foreground block mb-1">
                          Hora (Brasília) <span aria-hidden="true" className="text-rose-500">*</span>
                        </Label>
                        <Input
                          id={scheduleTimeInputId}
                          name="scheduled_time"
                          type="time"
                          required
                          value={scheduledTime}
                          aria-invalid={scheduleTouched && !resolvedSchedulePreview.valid}
                          aria-describedby={scheduleHintId}
                          onChange={e => {
                            setScheduledTime(e.target.value)
                            setClockNowMs(Date.now())
                          }}
                          onBlur={() => setScheduleTouched(true)}
                          className="h-8 text-xs rounded-lg"
                        />
                      </div>
                    </div>

                    <div id={scheduleHintId} aria-live="polite">
                      {scheduleTouched && !resolvedSchedulePreview.valid ? (
                        <div
                          role="alert"
                          className="flex items-start gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{resolvedSchedulePreview.error}</span>
                        </div>
                      ) : resolvedSchedulePreview.valid && resolvedSchedulePreview.formatted ? (
                        <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] rounded-lg px-2.5 py-1.5 bg-[#091E26] text-[#F8FAFC] border border-[#C5A059]/40">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <Clock className="w-3.5 h-3.5 text-[#E5C98B] shrink-0" />
                            <span>
                              Previsto: <strong className="text-[#E5C98B]">{resolvedSchedulePreview.formatted}</strong> (BRT)
                            </span>
                          </span>
                          <span className="text-[10px] font-bold text-[#E5C98B]">
                            {resolvedSchedulePreview.countdown}
                          </span>
                        </div>
                      ) : (
                        <p className="text-[10px] text-muted-foreground">
                          Horário de referência: Brasília (America/Sao_Paulo). Você poderá editar ou cancelar antes do disparo.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </fieldset>

              {/* Botão Principal de Disparo ou Agendamento */}
              <Button
                type="button"
                size="lg"
                disabled={
                  finalRecipients.length === 0 ||
                  !messageTemplate.trim() ||
                  (scheduleMode === "now" && activeCampaign?.status === "running")
                }
                onClick={handleOpenConfirmSend}
                className={`w-full h-11 rounded-xl font-black text-xs uppercase tracking-wider text-white shadow-md gap-2 ${
                  scheduleMode === "scheduled"
                    ? "bg-[#0F3D4C] hover:bg-[#091E26] border border-[#C5A059]/50"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {scheduleMode === "scheduled" ? (
                  <>
                    <CalendarClock className="w-4 h-4 text-[#E5C98B]" />
                    {`Agendar para ${finalRecipients.length} Hóspede${finalRecipients.length === 1 ? "" : "s"}`}
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    {activeCampaign?.status === "running"
                      ? "Disparo em Andamento..."
                      : `Disparar para ${finalRecipients.length} Hóspede${finalRecipients.length === 1 ? "" : "s"}`}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Modal de Confirmação de Disparo ou Agendamento em Lote */}
      <Dialog open={confirmSendOpen} onOpenChange={setConfirmSendOpen}>
        <DialogContent className="max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-black">
              {scheduleMode === "scheduled" ? (
                <>
                  <CalendarClock className="w-5 h-5 text-[#C5A059]" />
                  Confirmar Agendamento de Disparo via WhatsApp
                </>
              ) : (
                <>
                  <Send className="w-5 h-5 text-emerald-600" />
                  Confirmar Disparo Inteligente via WhatsApp
                </>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {scheduleMode === "scheduled"
                ? "Revise o horário programado, a segmentação e o preview antes de salvar a campanha na fila agendada."
                : "Revise o resumo matemático da segmentação e o preview antes de iniciar a fila de envio."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            {scheduleMode === "scheduled" && resolvedSchedulePreview.formatted && (
              <div className="p-3 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/50 text-white flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#C5A059]/15 border border-[#C5A059]/40 flex items-center justify-center text-[#E5C98B] shrink-0">
                    <CalendarClock className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-[#E5C98B] block">
                      Envio Programado (Horário de Brasília)
                    </span>
                    <strong className="text-sm font-black text-white">
                      {resolvedSchedulePreview.formatted}
                    </strong>
                  </div>
                </div>
                <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/45 text-[11px] font-bold">
                  {resolvedSchedulePreview.countdown}
                </Badge>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-xl bg-muted/50 border border-border text-center">
              <div>
                <span className="text-[10px] text-muted-foreground block">Filtrados</span>
                <strong className="text-sm">{totalFilteredCount}</strong>
              </div>
              <div>
                <span className="text-[10px] text-rose-600 block">Excluídos</span>
                <strong className="text-sm text-rose-600">-{activeExcludedCount}</strong>
              </div>
              <div>
                <span className="text-[10px] text-[#0F3D4C] dark:text-[#E5C98B] block">Manuais</span>
                <strong className="text-sm text-[#0F3D4C] dark:text-[#E5C98B]">+{effectiveManualGuests.length}</strong>
              </div>
              <div className="bg-emerald-500/10 rounded-lg py-0.5">
                <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold block">Total Final</span>
                <strong className="text-sm text-emerald-600">{finalRecipients.length}</strong>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-border bg-[#efeae2] dark:bg-slate-900 space-y-1.5">
              <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-400 block">
                Exemplo renderizado ({previewGuest?.name || "1º Destinatário"}):
              </span>
              <div className="bg-[#d9fdd3] dark:bg-emerald-950/80 text-slate-900 dark:text-slate-100 rounded-xl rounded-tr-xs p-2.5 text-xs whitespace-pre-wrap break-words leading-relaxed border border-emerald-500/20">
                {renderWhatsAppFormattedText(renderedPreviewText)}
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-muted-foreground bg-emerald-500/5 border border-emerald-500/20 p-2.5 rounded-xl">
              <Info className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {scheduleMode === "scheduled" ? (
                  <>
                    A campanha ficará salva no servidor e iniciará automaticamente em <strong>{resolvedSchedulePreview.formatted}</strong> com intervalo aleatório de <strong>{minDelaySeconds}s a {maxDelaySeconds}s</strong> ({estimatedDurationLabel}). Você poderá reagendar, disparar antes ou cancelar a qualquer momento.
                  </>
                ) : (
                  <>
                    O envio será processado em background com intervalo aleatório de <strong>{minDelaySeconds}s a {maxDelaySeconds}s</strong> entre cada mensagem ({estimatedDurationLabel}) e ficará registrado no histórico e no chat.
                  </>
                )}
              </span>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmSendOpen(false)}>
              Voltar e Revisar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isStartingCampaign}
              onClick={handleStartBroadcast}
              className={
                scheduleMode === "scheduled"
                  ? "bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold gap-1.5"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              }
            >
              {isStartingCampaign ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : scheduleMode === "scheduled" ? (
                <CalendarClock className="w-3.5 h-3.5 text-[#E5C98B]" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {scheduleMode === "scheduled"
                ? `Confirmar Agendamento (${finalRecipients.length})`
                : `Confirmar e Iniciar Fila (${finalRecipients.length})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Envio de Teste */}
      <Dialog open={testModalOpen} onOpenChange={setTestModalOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <Phone className="w-4 h-4 text-indigo-600" />
              Enviar Mensagem de Teste
            </DialogTitle>
            <DialogDescription className="text-xs">
              Envie uma prévia renderizada com os dados do hóspede atual ({previewGuest?.name || "Exemplo"}) para validar a formatação no seu WhatsApp.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div>
              <Label className="text-xs font-bold">WhatsApp de Destino do Teste</Label>
              <Input
                placeholder="Ex: (22) 99712-4021 (vazio = WhatsApp da Administração)"
                value={testPhoneInput}
                onChange={e => setTestPhoneInput(e.target.value)}
                className="h-9 text-xs mt-1"
              />
            </div>

            <div className="p-3 rounded-xl bg-[#efeae2] dark:bg-slate-900 border border-border">
              <div className="bg-[#d9fdd3] dark:bg-emerald-950/80 text-slate-900 dark:text-slate-100 rounded-xl rounded-tr-xs p-2.5 text-xs whitespace-pre-wrap break-words leading-relaxed border border-emerald-500/20">
                {renderWhatsAppFormattedText(renderedPreviewText)}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setTestModalOpen(false)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={isSendingTest}
              onClick={handleSendTest}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold gap-1.5"
            >
              {isSendingTest ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Disparar Teste Agora
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Histórico de Campanhas */}
      <Dialog open={historyModalOpen} onOpenChange={setHistoryModalOpen}>
        <DialogContent className="max-w-2xl rounded-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <History className="w-4 h-4 text-primary" />
              Histórico de Campanhas & Disparos Inteligentes
            </DialogTitle>
            <DialogDescription className="text-xs">
              Registro auditável dos lotes enviados, métricas de entrega e status.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2.5 py-2">
            {campaignsHistory.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">
                Nenhuma campanha de disparo inteligente registrada até o momento.
              </div>
            ) : (
              campaignsHistory.map(camp => (
                <div
                  key={camp.id}
                  className="p-3 rounded-xl border border-border bg-background/60 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <span className="font-black text-foreground">{camp.name}</span>
                      <span className="text-[10px] text-muted-foreground block">
                        Criado por {camp.createdBy} em {new Date(camp.createdAt).toLocaleString("pt-BR")}
                      </span>
                      {camp.scheduledAt && (
                        <span className="text-[10px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1 mt-0.5">
                          <CalendarClock className="w-3 h-3 text-[#C5A059]" />
                          Programado para {formatScheduledDateTimePtBr(camp.scheduledAt, camp.scheduledTimeZone || BROADCAST_TIMEZONE)} (Brasília)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        variant={camp.status === "completed" ? "default" : camp.status === "running" ? "secondary" : "outline"}
                        className={`text-[10px] font-bold ${
                          camp.status === "scheduled"
                            ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]/50"
                            : ""
                        }`}
                      >
                        {camp.status === "scheduled"
                          ? "Agendado"
                          : camp.status === "completed"
                          ? "Concluído"
                          : camp.status === "running"
                          ? "Em andamento"
                          : camp.status === "paused"
                          ? "Pausado"
                          : "Cancelado"}
                      </Badge>
                      {(camp.status === "scheduled" || (camp.status === "paused" && camp.pendingCount > 0)) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[10px] font-bold gap-1 border-[#C5A059]/45 text-[#0F3D4C] dark:text-[#E5C98B]"
                          onClick={() => openRescheduleDialog(camp)}
                        >
                          <CalendarClock className="w-3 h-3 text-[#C5A059]" />
                          Reagendar
                        </Button>
                      )}
                      {camp.status === "scheduled" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={controllingCampaignId === camp.id || activeCampaign?.status === "running"}
                            className="h-7 px-2 text-[10px] font-bold gap-1 bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                            onClick={() => handleControlSpecificCampaign(camp.id, "start_now")}
                          >
                            <Play className="w-3 h-3" />
                            Disparar Agora
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={controllingCampaignId === camp.id}
                            className="h-7 px-2 text-[10px] font-bold gap-1 border-rose-500/35 text-rose-600 dark:text-rose-400"
                            onClick={() => setCancelScheduledTarget(camp)}
                          >
                            <X className="w-3 h-3" />
                            Cancelar
                          </Button>
                        </>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[10px] font-bold gap-1"
                        onClick={() => openCampaignDetails(camp.id)}
                      >
                        <Eye className="w-3 h-3" />
                        Ver Detalhes & Log
                      </Button>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 text-[11px]">
                    <span className="text-emerald-600 font-bold">Enviados: {camp.sentCount}</span>
                    <span className="text-rose-600 font-bold">Falhas: {camp.failedCount}</span>
                    <span className="text-amber-600 font-bold">Pendentes: {camp.pendingCount}</span>
                    <span className="text-muted-foreground">Total: {camp.totalCount}</span>
                  </div>

                  <div className="text-[11px] text-muted-foreground line-clamp-2 bg-muted/40 p-2 rounded-lg font-sans">
                    {renderWhatsAppFormattedText(camp.messageTemplate)}
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal de Detalhes e Log Individual de Envios da Campanha */}
      <Dialog open={campaignDetailModalOpen} onOpenChange={setCampaignDetailModalOpen}>
        <DialogContent className="max-w-3xl rounded-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Log Detalhado de Disparo • {inspectedCampaign?.name || "Campanha"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Auditoria individual por destinatário, status de entrega na Z-API, horário de processamento e mensagem personalizada enviada.
            </DialogDescription>
          </DialogHeader>

          {inspectedCampaign && (
            <div className="space-y-3 py-1 text-xs">
              {inspectedCampaign.scheduledAt && (
                <div className="px-3 py-2 rounded-xl bg-[#091E26] text-white border border-[#C5A059]/45 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-[#E5C98B] shrink-0" />
                    <span>
                      Disparo programado para{" "}
                      <strong className="text-[#E5C98B]">
                        {formatScheduledDateTimePtBr(
                          inspectedCampaign.scheduledAt,
                          inspectedCampaign.scheduledTimeZone || BROADCAST_TIMEZONE
                        )}
                      </strong>{" "}
                      (Brasília)
                    </span>
                  </div>
                  {inspectedCampaign.status === "scheduled" && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openRescheduleDialog(inspectedCampaign)}
                        className="h-7 px-2 text-[10px] font-bold bg-transparent border-[#C5A059]/50 text-[#E5C98B] hover:bg-[#C5A059]/15"
                      >
                        Reagendar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={controllingCampaignId === inspectedCampaign.id || activeCampaign?.status === "running"}
                        onClick={() => handleControlSpecificCampaign(inspectedCampaign.id, "start_now")}
                        className="h-7 px-2 text-[10px] font-bold bg-[#C5A059] hover:bg-[#E5C98B] text-[#091E26]"
                      >
                        Disparar Agora
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-xl bg-muted/40 border border-border text-center">
                <div>
                  <span className="text-[10px] text-muted-foreground block">Total na Fila</span>
                  <strong className="text-sm">{inspectedCampaign.totalCount}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-emerald-600 block">✓ Enviados</span>
                  <strong className="text-sm text-emerald-600">{inspectedCampaign.sentCount}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-rose-600 block">✕ Falhas</span>
                  <strong className="text-sm text-rose-600">{inspectedCampaign.failedCount}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-amber-600 block">⏳ Pendentes</span>
                  <strong className="text-sm text-amber-600">{inspectedCampaign.pendingCount}</strong>
                </div>
              </div>

              {inspectedCampaign.filtersSnapshot && (
                <div className="px-3 py-1.5 rounded-xl bg-background border border-border text-[11px] flex items-center justify-between flex-wrap gap-2">
                  <span className="text-muted-foreground">
                    Equação registrada no disparo:{" "}
                    <strong>Total filtrado ({inspectedCampaign.filtersSnapshot.filteredCount})</strong>{" "}
                    - <span className="text-rose-600 font-bold">Excluídos ({inspectedCampaign.filtersSnapshot.excludedCount})</span>{" "}
                    + <span className="text-indigo-600 font-bold">Manuais ({inspectedCampaign.filtersSnapshot.manualCount})</span>{" "}
                    = <span className="text-emerald-600 font-black">Total ({inspectedCampaign.filtersSnapshot.finalCount})</span>
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    Delay: {inspectedCampaign.minDelaySeconds}s–{inspectedCampaign.maxDelaySeconds}s
                  </Badge>
                </div>
              )}

              <div className="border border-border rounded-xl overflow-hidden divide-y divide-border max-h-[48vh] overflow-y-auto">
                {(inspectedCampaign.recipients || []).length === 0 ? (
                  <div className="p-6 text-center text-muted-foreground">
                    Nenhum destinatário registrado nesta campanha.
                  </div>
                ) : (
                  (inspectedCampaign.recipients || []).map((rec, idx) => {
                    const statusBadge =
                      rec.status === "sent"
                        ? { label: "✓ Enviado", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" }
                        : rec.status === "failed"
                        ? { label: "✕ Falha", cls: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30" }
                        : rec.status === "sending"
                        ? { label: "🔄 Enviando...", cls: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30" }
                        : { label: "⏳ Na fila", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30" }

                    return (
                      <div key={rec.guestKey || idx} className="p-2.5 bg-background/60 space-y-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-foreground">{rec.name}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ({rec.formattedPhone || rec.phone})
                            </span>
                            {rec.flatNumber && (
                              <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                                Flat {rec.flatNumber}
                              </Badge>
                            )}
                            {rec.originType === "manual" ? (
                              <Badge className="h-4 px-1.5 text-[9px] bg-indigo-600 text-white">
                                Inclusão Manual
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="h-4 px-1.5 text-[9px] text-muted-foreground">
                                Filtro
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {rec.sentAt && (
                              <span className="text-[10px] text-muted-foreground font-mono">
                                {new Date(rec.sentAt).toLocaleTimeString("pt-BR")}
                              </span>
                            )}
                            <Badge variant="outline" className={`h-5 px-2 text-[10px] font-bold ${statusBadge.cls}`}>
                              {statusBadge.label}
                            </Badge>
                          </div>
                        </div>

                        {rec.error && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1 font-medium">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{rec.error}</span>
                          </div>
                        )}

                        {rec.renderedMessage && (
                          <details className="text-[11px] text-muted-foreground pt-0.5">
                            <summary className="cursor-pointer hover:text-foreground font-semibold select-none">
                              Ver mensagem personalizada enviada
                            </summary>
                            <div className="mt-1 p-2.5 rounded-xl bg-[#d9fdd3] dark:bg-emerald-950/80 border border-emerald-500/20 whitespace-pre-wrap break-words text-slate-900 dark:text-slate-100 font-sans leading-relaxed">
                              {renderWhatsAppFormattedText(rec.renderedMessage)}
                            </div>
                          </details>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCampaignDetailModalOpen(false)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Reagendamento de Campanha */}
      <Dialog open={Boolean(rescheduleTarget)} onOpenChange={open => { if (!open) setRescheduleTarget(null) }}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-[#C5A059]" />
              Reagendar Disparo
            </DialogTitle>
            <DialogDescription className="text-xs">
              Defina a nova data e horário de Brasília para iniciar{" "}
              <strong className="text-foreground">{rescheduleTarget?.name}</strong> (
              {rescheduleTarget?.pendingCount ?? rescheduleTarget?.totalCount ?? 0} pendentes).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmReschedule} noValidate className="space-y-3 py-1 text-xs">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[10px] font-bold text-muted-foreground mr-0.5">Atalhos:</span>
              {[
                { label: "+30 min", getSlot: () => getDefaultScheduleSlot(30) },
                { label: "+1 hora", getSlot: () => getDefaultScheduleSlot(60) },
                { label: "Amanhã 09:00", getSlot: () => getTomorrowScheduleSlot("09:00") },
                { label: "Amanhã 14:00", getSlot: () => getTomorrowScheduleSlot("14:00") }
              ].map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const slot = preset.getSlot()
                    setRescheduleDate(slot.date)
                    setRescheduleTime(slot.time)
                    setRescheduleTouched(true)
                    setClockNowMs(Date.now())
                  }}
                  className="px-2 py-1 rounded-lg border border-border bg-background hover:bg-[#0F3D4C]/10 text-[10px] font-bold text-foreground transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label htmlFor={rescheduleDateInputId} className="text-[11px] font-bold text-foreground block mb-1">
                  Nova Data <span aria-hidden="true" className="text-rose-500">*</span>
                </Label>
                <Input
                  ref={rescheduleDateInputRef}
                  id={rescheduleDateInputId}
                  name="reschedule_date"
                  type="date"
                  required
                  min={todayBrasiliaStr}
                  value={rescheduleDate}
                  aria-invalid={rescheduleTouched && !resolvedReschedulePreview.valid}
                  aria-describedby={rescheduleErrorId}
                  onChange={e => {
                    setRescheduleDate(e.target.value)
                    setClockNowMs(Date.now())
                  }}
                  onBlur={() => setRescheduleTouched(true)}
                  className="h-9 text-xs rounded-xl"
                />
              </div>
              <div>
                <Label htmlFor={rescheduleTimeInputId} className="text-[11px] font-bold text-foreground block mb-1">
                  Nova Hora (Brasília) <span aria-hidden="true" className="text-rose-500">*</span>
                </Label>
                <Input
                  id={rescheduleTimeInputId}
                  name="reschedule_time"
                  type="time"
                  required
                  value={rescheduleTime}
                  aria-invalid={rescheduleTouched && !resolvedReschedulePreview.valid}
                  aria-describedby={rescheduleErrorId}
                  onChange={e => {
                    setRescheduleTime(e.target.value)
                    setClockNowMs(Date.now())
                  }}
                  onBlur={() => setRescheduleTouched(true)}
                  className="h-9 text-xs rounded-xl"
                />
              </div>
            </div>

            <div id={rescheduleErrorId} aria-live="polite">
              {rescheduleTouched && !resolvedReschedulePreview.valid ? (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-2.5 py-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{resolvedReschedulePreview.error}</span>
                </div>
              ) : resolvedReschedulePreview.valid && resolvedReschedulePreview.formatted ? (
                <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 bg-[#091E26] text-white border border-[#C5A059]/45">
                  <span className="font-semibold">
                    Novo envio: <strong className="text-[#E5C98B]">{resolvedReschedulePreview.formatted}</strong>
                  </span>
                  <span className="text-[10px] font-bold text-[#E5C98B]">{resolvedReschedulePreview.countdown}</span>
                </div>
              ) : null}
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setRescheduleTarget(null)}>
                Cancelar
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isRescheduling}
                className="bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold gap-1.5"
              >
                {isRescheduling ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CalendarClock className="w-3.5 h-3.5 text-[#E5C98B]" />}
                Salvar Novo Horário
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal de Confirmação de Cancelamento de Disparo Agendado */}
      <Dialog open={Boolean(cancelScheduledTarget)} onOpenChange={open => { if (!open) setCancelScheduledTarget(null) }}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-black flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5" />
              Cancelar Disparo Programado?
            </DialogTitle>
            <DialogDescription className="text-xs">
              A campanha <strong className="text-foreground">{cancelScheduledTarget?.name}</strong> programada para{" "}
              <strong className="text-foreground">
                {formatScheduledDateTimePtBr(
                  cancelScheduledTarget?.scheduledAt,
                  cancelScheduledTarget?.scheduledTimeZone || BROADCAST_TIMEZONE
                )}
              </strong>{" "}
              não será enviada e ficará marcada como cancelada no histórico.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCancelScheduledTarget(null)}>
              Manter Agendamento
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={!cancelScheduledTarget || controllingCampaignId === cancelScheduledTarget.id}
              onClick={async () => {
                if (!cancelScheduledTarget) return
                const id = cancelScheduledTarget.id
                setCancelScheduledTarget(null)
                await handleControlSpecificCampaign(id, "cancel")
              }}
              className="font-bold gap-1.5"
            >
              <X className="w-3.5 h-3.5" />
              Confirmar Cancelamento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  )
}
