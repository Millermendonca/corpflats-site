import { useState, useEffect } from "react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { 
  Coffee, Clock, Home as HomeIcon, CheckCircle2, 
  Sparkles, ChevronRight, Utensils, Copy, Apple, Cookie, Milk, User, Users,
  AlertTriangle, Layers, MessageCircle, ArrowLeft, Check, Calendar, Pencil, ZoomIn, BellOff
} from "lucide-react"
import { format, addDays, parseISO } from "date-fns"
import { ptBR } from "date-fns/locale"
import { useLocation, useRoute } from "wouter"
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo"
import { DirectBookingPerkCard } from "@/components/direct-booking-perk-card"
import {
  BREAKFAST_ACCOMPANIMENT_ITEMS,
  BREAKFAST_BREAD_ITEMS,
  BREAKFAST_COFFEE_ITEMS,
  BREAKFAST_COMPLEMENT_ITEMS,
  BREAKFAST_CUSTOM_MOSAIC_SLUGS,
  BREAKFAST_FRUIT_ITEMS,
  BREAKFAST_OTHER_BEVERAGE_ITEMS,
  BREAKFAST_SWEETENER_OPTIONS,
  BREAKFAST_SWEET_ITEMS,
} from "@/components/breakfast-catalog"
import {
  BreakfastHeroPicture,
  BreakfastItemPicture,
  BreakfastStandardPicture,
} from "@/components/breakfast-picture"
import {
  BreakfastCategoryJumpBar,
  BreakfastFoodCard,
  BreakfastHourSlotPicker,
  BreakfastStandardLightbox,
} from "@/components/breakfast-ui"

interface GuestPreference {
  coffee: string
  otherBeverage: string
  breads: string[]
  accompaniments: string[]
  complements: string[]
  sweets: string[]
  fruit: string
  fruitHoney?: boolean
  fruitSaladOption?: string
  sweetener: string
}

const defaultGuestPref: GuestPreference = {
  coffee: "Café com leite",
  otherBeverage: "Suco de laranja",
  breads: ["Pão francês", "Pão de queijo"],
  accompaniments: ["Queijo mussarela", "Presunto", "Ovos mexidos"],
  complements: ["Manteiga"],
  sweets: ["Bolo do dia"],
  fruit: "Banana",
  fruitHoney: false,
  fruitSaladOption: "Salada pura",
  sweetener: "Açúcar"
}

export default function GuestBreakfast() {
  const [, setLocation] = useLocation()
  const [, paramsMinhaReserva] = useRoute("/minha-reserva/:code/cafe")
  const [, paramsMinhaReservaAlt] = useRoute("/minha-reserva/:code/room-service")
  const [, paramsPortal] = useRoute("/portal-hospede/:code/cafe")
  const [, paramsGuest] = useRoute("/guest-portal/:code/cafe")
  const [, paramsCafeCode] = useRoute("/cafe/:code")
  const [, paramsCafeDaManhaCode] = useRoute("/cafe-da-manha/:code")
  const [, paramsBreakfastCode] = useRoute("/breakfast/:code")
  const [availableSlots, setAvailableSlots] = useState<string[]>([])
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [stdConfig, setStdConfig] = useState<any>(null)
  const [stdFruitOption, setStdFruitOption] = useState("Fruta do dia")
  const [siteConfig, setSiteConfig] = useState<any>(null)
  const [settings, setSettings] = useState<any>(null)
  const [stdLightboxOpen, setStdLightboxOpen] = useState(false)

  // Step 1: Identificação do Quarto e Agendamento Geral
  const [roomNumber, setRoomNumber] = useState("")
  const [phone, setPhone] = useState("")
  const [guestCount, setGuestCount] = useState<1 | 2 | 3>(1)
  const [deliveryDate, setDeliveryDate] = useState(format(addDays(new Date(), 1), "yyyy-MM-dd"))
  const [deliveryTime, setDeliveryTime] = useState("08:00")
  const [notes, setNotes] = useState("")

  // Tipo de Pedido quando unificado / mesmo para todos: "standard" (Café Padrão) | "custom" (Personalizado)
  const [breakfastType, setBreakfastType] = useState<"standard" | "custom">("standard")

  // Distribuição do pedido quando guestCount > 1: "same_for_all" (o mesmo para todos) | "individual" (personalizar por hóspede)
  const [orderDistribution, setOrderDistribution] = useState<"same_for_all" | "individual">("same_for_all")

  // Tipo individual quando no modo personalizado por hóspede ("standard" ou "custom")
  const [guest1Type, setGuest1Type] = useState<"standard" | "custom">("standard")
  const [guest2Type, setGuest2Type] = useState<"standard" | "custom">("standard")
  const [guest3Type, setGuest3Type] = useState<"standard" | "custom">("standard")

  // Nomes individuais de cada hóspede
  const [guest1Name, setGuest1Name] = useState("")
  const [guest2Name, setGuest2Name] = useState("")
  const [guest3Name, setGuest3Name] = useState("")

  // Preferências por hóspede
  const [guest1Pref, setGuest1Pref] = useState<GuestPreference>({ ...defaultGuestPref })
  const [guest2Pref, setGuest2Pref] = useState<GuestPreference>({ ...defaultGuestPref })
  const [guest3Pref, setGuest3Pref] = useState<GuestPreference>({ ...defaultGuestPref })

  // Controle da Aba Ativa no modo individual (1, 2 ou 3)
  const [activeGuestTab, setActiveGuestTab] = useState<1 | 2 | 3>(1)

  const sanitizeResCode = (val?: string | null): string => {
    if (!val) return ""
    let decoded = String(val).trim()
    try {
      decoded = decodeURIComponent(decoded).trim()
    } catch {}
    if (
      !decoded ||
      ["undefined", "null", "none", "cafe", "cafe-da-manha", "breakfast", "room-service"].includes(decoded.toLowerCase())
    ) {
      return ""
    }
    return decoded
  }

  const resolveCurrentResCode = (): string => {
    const fromRoutes =
      sanitizeResCode(paramsMinhaReserva?.code) ||
      sanitizeResCode(paramsMinhaReservaAlt?.code) ||
      sanitizeResCode(paramsPortal?.code) ||
      sanitizeResCode(paramsGuest?.code) ||
      sanitizeResCode(paramsCafeCode?.code) ||
      sanitizeResCode(paramsCafeDaManhaCode?.code) ||
      sanitizeResCode(paramsBreakfastCode?.code)
    if (fromRoutes) return fromRoutes

    if (typeof window !== "undefined") {
      const pathname = window.location.pathname || ""
      const nestedMatch = pathname.match(/(?:minha-reserva|portal-hospede|guest-portal)\/([^/?#]+)\/(?:cafe|room-service)/i)
      if (nestedMatch?.[1]) {
        const cleanNested = sanitizeResCode(nestedMatch[1])
        if (cleanNested) return cleanNested
      }
      const directMatch = pathname.match(/(?:cafe-da-manha|cafe|breakfast)\/([^/?#]+)/i)
      if (directMatch?.[1]) {
        const cleanDirect = sanitizeResCode(directMatch[1])
        if (cleanDirect) return cleanDirect
      }

      const params = new URLSearchParams(window.location.search)
      const fromQuery =
        sanitizeResCode(params.get("res")) ||
        sanitizeResCode(params.get("code")) ||
        sanitizeResCode(params.get("token")) ||
        sanitizeResCode(params.get("reserva")) ||
        sanitizeResCode(params.get("r")) ||
        sanitizeResCode(params.get("id")) ||
        sanitizeResCode(params.get("reservation")) ||
        sanitizeResCode(params.get("reservationCode"))
      if (fromQuery) return fromQuery
    }

    return ""
  }

  const [submitting, setSubmitting] = useState(false)
  const [orderSuccess, setOrderSuccess] = useState<any | null>(null)
  const [loadedFromReservation, setLoadedFromReservation] = useState(false)
  const [reservationData, setReservationData] = useState<any | null>(null)
  const [packageFlats, setPackageFlats] = useState<any[]>([])
  const [packageCodeContext, setPackageCodeContext] = useState<string>("")
  const [manualLookupStatus, setManualLookupStatus] = useState<"idle" | "loading" | "matched" | "not_found">("idle")
  const [manualAutoFilled, setManualAutoFilled] = useState<{ guestName: string; phone: string }>({ guestName: "", phone: "" })
  const [breakfastDays, setBreakfastDays] = useState<any[]>([])
  const [nowBrasilia, setNowBrasilia] = useState<any>(null)
  const [selectedRepeatDates, setSelectedRepeatDates] = useState<string[]>([])
  const [repeatAllDays, setRepeatAllDays] = useState(false)
  const [loadingContext, setLoadingContext] = useState(() => Boolean(resolveCurrentResCode()))
  const [contextError, setContextError] = useState<string | null>(null)

  const maxAllowedGuests: 1 | 2 | 3 | null = (() => {
    const raw = Number(reservationData?.guestCount || 0)
    if (!Number.isFinite(raw) || raw < 1) return null
    return Math.min(3, Math.max(1, raw)) as 1 | 2 | 3
  })()

  const formatDateDisplay = (dateStr: string) => {
    try {
      const d = parseISO(dateStr)
      return format(d, "dd/MM (EEE)", { locale: ptBR })
    } catch {
      return dateStr
    }
  }

  const normalizeSavedPref = (raw?: any, fallbackItems?: any[]): GuestPreference => {
    if (raw && typeof raw === "object" && (raw.coffee || raw.otherBeverage || Array.isArray(raw.breads) || raw.fruit)) {
      const mappedCoffee =
        raw.coffee === "Café, Leite"
          ? "Café com leite"
          : ["Café", "Café com leite", "Não quero café"].includes(raw.coffee)
            ? raw.coffee
            : defaultGuestPref.coffee

      return {
        coffee: mappedCoffee,
        otherBeverage: raw.otherBeverage || defaultGuestPref.otherBeverage,
        breads: Array.isArray(raw.breads) ? raw.breads : [...defaultGuestPref.breads],
        accompaniments: Array.isArray(raw.accompaniments) ? raw.accompaniments : [...defaultGuestPref.accompaniments],
        complements: Array.isArray(raw.complements) ? raw.complements : [...defaultGuestPref.complements],
        sweets: Array.isArray(raw.sweets) ? raw.sweets : [...defaultGuestPref.sweets],
        fruit: raw.fruit && raw.fruit !== "Fruta do dia" ? raw.fruit : defaultGuestPref.fruit,
        fruitHoney: Boolean(raw.fruitHoney),
        fruitSaladOption: raw.fruitSaladOption || "Salada pura",
        sweetener: raw.sweetener || defaultGuestPref.sweetener
      }
    }

    if (Array.isArray(fallbackItems) && fallbackItems.length > 0) {
      const names = new Set(fallbackItems.map((i: any) => (typeof i === "string" ? i : i?.name)).filter(Boolean))
      const hasCoffee = names.has("Café") || names.has("Café duplo")
      const hasMilk = names.has("Leite") || names.has("Leite duplo")
      const coffee = hasCoffee && hasMilk ? "Café com leite" : hasCoffee ? "Café" : "Não quero café"
      const otherBeverage =
        ["Achocolatado gelado", "Água", "Suco de laranja", "Vitamina de banana com iogurte de morango"].find(b => names.has(b)) ||
        "Nenhuma outra bebida"
      const breads = ["Pão francês", "Pão de queijo"].filter(b => names.has(b))
      const accompaniments = [
        "Queijo prato",
        "Queijo mussarela",
        "Queijo Minas frescal",
        "Peito de Peru",
        "Presunto",
        "Ovos mexidos"
      ].filter(a => names.has(a))
      const complements = ["Manteiga", "Requeijão"].filter(c => names.has(c))
      const matchedSweets = ["Bolo do dia", "Torradas amanteigadas", "Casadinho (biscoito com goiabada)"].filter(s => names.has(s))
      const sweets = matchedSweets.length > 0 ? matchedSweets : ["Não quero nenhum desses"]
      const fruit = ["Maçã", "Banana", "Mamão", "Salada de frutas"].find(f => names.has(f)) || "Nenhuma fruta"
      const fruitHoney = fruit === "Mamão" && names.has("Mel")
      const fruitSaladOption = names.has("Leite condensado") ? "Leite condensado" : names.has("Mel") ? "Mel" : "Salada pura"
      const sweetener =
        names.has("Açúcar") && names.has("Adoçante")
          ? "Ambos"
          : names.has("Adoçante")
            ? "Adoçante"
            : names.has("Açúcar")
              ? "Açúcar"
              : "Nenhum"

      return {
        coffee,
        otherBeverage,
        breads,
        accompaniments,
        complements,
        sweets,
        fruit,
        fruitHoney,
        fruitSaladOption,
        sweetener
      }
    }

    return { ...defaultGuestPref }
  }

  const applyExistingOrderToForm = (order: any, maxGuestsOverride?: number) => {
    if (!order || order.status === "cancelled") return

    if (order.deliveryTime) {
      setDeliveryTime(order.deliveryTime)
    }
    setNotes(order.notes || "")

    const cap = maxGuestsOverride
      ?? (reservationData?.guestCount ? (Math.min(3, Math.max(1, Number(reservationData.guestCount) || 1)) as 1 | 2 | 3) : 3)
    const rawOrderCount = Number(order.guestCount || guestCount || 1)
    const clampedCount = Math.min(cap, Math.max(1, Number.isFinite(rawOrderCount) ? rawOrderCount : 1)) as 1 | 2 | 3
    setGuestCount(clampedCount)

    const isInd = order.orderMode === "individual" && clampedCount > 1
    setOrderDistribution(isInd ? "individual" : "same_for_all")

    const isStdOrder = Boolean(order.isStandard || order.orderType === "standard")
    setBreakfastType(isStdOrder ? "standard" : "custom")

    const choices = Array.isArray(order.guestChoices) && order.guestChoices.length > 0 ? order.guestChoices : null
    if (choices) {
      const c1 = choices[0]
      if (c1) {
        if (c1.guestName) setGuest1Name(c1.guestName)
        const c1Std = isInd ? Boolean(c1.isStandard) : isStdOrder
        setGuest1Type(c1Std ? "standard" : "custom")
        if (!c1Std) setGuest1Pref(normalizeSavedPref(c1, order.items))
      }
      const c2 = clampedCount >= 2 ? choices[1] : null
      if (c2) {
        if (c2.guestName) setGuest2Name(c2.guestName)
        const c2Std = isInd ? Boolean(c2.isStandard) : isStdOrder
        setGuest2Type(c2Std ? "standard" : "custom")
        if (!c2Std) setGuest2Pref(normalizeSavedPref(c2, order.items))
      }
      const c3 = clampedCount >= 3 ? choices[2] : null
      if (c3) {
        if (c3.guestName) setGuest3Name(c3.guestName)
        const c3Std = isInd ? Boolean(c3.isStandard) : isStdOrder
        setGuest3Type(c3Std ? "standard" : "custom")
        if (!c3Std) setGuest3Pref(normalizeSavedPref(c3, order.items))
      }
    } else {
      if (order.clientName) setGuest1Name(order.clientName)
      setGuest1Type(isStdOrder ? "standard" : "custom")
      setGuest2Type(isStdOrder ? "standard" : "custom")
      setGuest3Type(isStdOrder ? "standard" : "custom")
      if (!isStdOrder) {
        const reconstructed = normalizeSavedPref(order.preferences, order.items)
        setGuest1Pref(reconstructed)
        setGuest2Pref({ ...reconstructed })
        setGuest3Pref({ ...reconstructed })
      }
    }

    setActiveGuestTab(1)
  }

  const loadReservationContext = async (codeOrRoom: string, preferredDate?: string, isRoomQuery = false) => {
    setLoadingContext(true)
    setContextError(null)
    try {
      const queryKey = isRoomQuery ? "room" : "res"
      const res = await fetch(`/api/breakfast/reservation-context?${queryKey}=${encodeURIComponent(codeOrRoom)}`)
      const data = await res.json()

      const rawEligibleFlats = Array.isArray(data?.eligibleFlats)
        ? data.eligibleFlats
        : Array.isArray(data?.flats)
          ? data.flats
          : Array.isArray(data?.packageFlats)
            ? data.packageFlats
            : Array.isArray(data?.items)
              ? data.items
              : Array.isArray(data?.packageSummary?.items)
                ? data.packageSummary.items
                : []
      const eligibleFlats = Array.isArray(data?.eligibleFlats)
        ? data.eligibleFlats
        : rawEligibleFlats.filter((it: any) => it && it.status !== "cancelada" && it.includeBreakfast !== false)

      const isPkgResponse = Boolean(
        !isRoomQuery &&
        (data?.isPackage || String(codeOrRoom || "").trim().toUpperCase().startsWith("PKG-"))
      )

      if (res.ok && isPkgResponse) {
        const pkgLabel = String(data?.packageCode || data?.locatorCode || codeOrRoom || "").trim()
        if (pkgLabel) setPackageCodeContext(pkgLabel)

        if (eligibleFlats.length > 1) {
          setPackageFlats(eligibleFlats)
          setReservationData(null)
          setLoadedFromReservation(false)
          setBreakfastDays([])
          return
        }

        if (eligibleFlats.length === 1 && !data?.reservation) {
          setPackageFlats(eligibleFlats)
          const singleCode = String(eligibleFlats[0]?.code || eligibleFlats[0]?.reservationCode || "").trim()
          if (singleCode) {
            await loadReservationContext(singleCode, preferredDate, false)
            return
          }
        }

        if (eligibleFlats.length === 0 && !data?.reservation) {
          setPackageFlats([])
          setReservationData(null)
          setLoadedFromReservation(false)
          setBreakfastDays([])
          setContextError(data?.error || data?.message || "Nenhuma hospedagem deste pacote possui café da manhã ativo no momento.")
          return
        }
      }

      if (res.ok && data?.reservation) {
        const r = data.reservation
        const clampedGuests = Math.min(3, Math.max(1, Number(r.guestCount || 1))) as 1 | 2 | 3
        setReservationData({ ...r, guestCount: clampedGuests })
        setLoadedFromReservation(true)
        setBreakfastDays(data.breakfastDates || [])
        setNowBrasilia(data.nowBrasilia || null)
        setGuestCount(clampedGuests)
        if (clampedGuests === 1) {
          setOrderDistribution("same_for_all")
          setActiveGuestTab(1)
        }

        if (r.flatNumber || r.flatId) setRoomNumber(String(r.flatNumber || r.flatId))
        if (r.guestName) setGuest1Name(r.guestName)
        if (r.guestPhone) setPhone(r.guestPhone)
        if (r.guests && Array.isArray(r.guests)) {
          if (r.guests[0]?.name) setGuest1Name(r.guests[0].name)
          if (clampedGuests >= 2 && r.guests[1]?.name) setGuest2Name(r.guests[1].name)
          if (clampedGuests >= 3 && r.guests[2]?.name) setGuest3Name(r.guests[2].name)
        }

        const dates: any[] = data.breakfastDates || []
        const urlDateParam = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("date") : null
        const requestedDate = preferredDate || (urlDateParam ? urlDateParam.trim() : "")
        const matchedRequested = requestedDate ? dates.find(d => d.date === requestedDate) : null
        const pendingOpen = dates.find(d => d.status === "pending" && d.isOpen)
        const firstOpen = dates.find(d => d.isOpen)
        const chosenDay = matchedRequested || pendingOpen || firstOpen || dates[0]
        if (chosenDay?.date) {
          setDeliveryDate(chosenDay.date)
          if (chosenDay.status === "scheduled" && chosenDay.existingOrder) {
            applyExistingOrderToForm(chosenDay.existingOrder, clampedGuests)
          }
        }
      } else if (data?.error) {
        setContextError(data.error)
      }
    } catch (err) {
      console.error("Falha ao carregar contexto da reserva:", err)
    } finally {
      setLoadingContext(false)
    }
  }

  const lookupManualRoomContext = async (rawRoom: string) => {
    const trimmed = String(rawRoom || "").trim()
    if (!trimmed) {
      setReservationData(null)
      setBreakfastDays([])
      setManualLookupStatus("idle")
      return
    }
    setManualLookupStatus("loading")
    try {
      const dateQuery = deliveryDate ? `&date=${encodeURIComponent(deliveryDate)}` : ""
      const res = await fetch(`/api/breakfast/reservation-context?room=${encodeURIComponent(trimmed)}${dateQuery}`)
      const data = await res.json().catch(() => null)
      if (res.ok && data?.reservation) {
        const r = data.reservation
        const maxGuests = Math.min(3, Math.max(1, Number(r.guestCount || 1))) as 1 | 2 | 3
        setReservationData({ ...r, guestCount: maxGuests })
        setBreakfastDays(data.breakfastDates || [])
        setNowBrasilia(data.nowBrasilia || null)
        setGuestCount(maxGuests)
        if (maxGuests === 1) {
          setOrderDistribution("same_for_all")
          setActiveGuestTab(1)
        }

        const nextAutoName = String(r.guests?.[0]?.name || r.guestName || "").trim()
        if (nextAutoName && (!guest1Name.trim() || guest1Name === manualAutoFilled.guestName)) {
          setGuest1Name(nextAutoName)
          setManualAutoFilled(prev => ({ ...prev, guestName: nextAutoName }))
        }
        if (maxGuests >= 2 && r.guests?.[1]?.name) setGuest2Name(r.guests[1].name)
        if (maxGuests >= 3 && r.guests?.[2]?.name) setGuest3Name(r.guests[2].name)

        const nextAutoPhone = String(r.guestPhone || "").trim()
        if (nextAutoPhone && (!phone.trim() || phone === manualAutoFilled.phone)) {
          setPhone(nextAutoPhone)
          setManualAutoFilled(prev => ({ ...prev, phone: nextAutoPhone }))
        }

        const dates: any[] = data.breakfastDates || []
        const matchedDay = dates.find(d => d.date === deliveryDate)
        if (matchedDay?.status === "scheduled" && matchedDay.existingOrder) {
          applyExistingOrderToForm(matchedDay.existingOrder, maxGuests)
        }
        setManualLookupStatus("matched")
      } else {
        setReservationData(null)
        setBreakfastDays([])
        setManualLookupStatus("not_found")
      }
    } catch {
      setManualLookupStatus("not_found")
    }
  }

  // Branding & Configurações Oficiais
  useEffect(() => {
    fetch("/api/settings")
      .then(r => r.json())
      .then(d => setSettings(d))
      .catch(() => {})

    fetch("/api/site-content")
      .then(r => r.json())
      .then(d => setSiteConfig(d))
      .catch(() => {})
  }, [])

  const brandName = siteConfig?.branding?.brandName && !siteConfig.branding.brandName.includes("Macaé") 
    ? siteConfig.branding.brandName 
    : "CorpFlats"
  const whatsappNumber = siteConfig?.branding?.whatsapp || settings?.adminWhatsApp || "5522997124021"
  const whatsappUrl = `https://wa.me/${whatsappNumber.replace(/[^0-9]/g, "")}?text=${encodeURIComponent("Olá! Gostaria de falar sobre o café da manhã no flat.")}`

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const resCode = resolveCurrentResCode()
    const roomParam = sanitizeResCode(params.get("room") || params.get("quarto"))
    const nameParam = params.get("nome") || params.get("name")

    if (resCode) {
      loadReservationContext(resCode)
    } else if (roomParam) {
      setRoomNumber(roomParam)
      if (nameParam) setGuest1Name(nameParam)
      loadReservationContext(roomParam, undefined, true)
    } else {
      if (nameParam) setGuest1Name(nameParam)
    }
  }, [paramsMinhaReserva?.code, paramsMinhaReservaAlt?.code, paramsPortal?.code, paramsGuest?.code, paramsCafeCode?.code, paramsCafeDaManhaCode?.code, paramsBreakfastCode?.code])

  useEffect(() => {
    if (maxAllowedGuests === null) return
    if (guestCount > maxAllowedGuests) {
      setGuestCount(maxAllowedGuests)
    }
    if (maxAllowedGuests === 1) {
      if (orderDistribution !== "same_for_all") setOrderDistribution("same_for_all")
      if (activeGuestTab !== 1) setActiveGuestTab(1)
    } else if (activeGuestTab > maxAllowedGuests) {
      setActiveGuestTab(1)
    }
  }, [maxAllowedGuests, guestCount, orderDistribution, activeGuestTab])

  useEffect(() => {
    if (loadedFromReservation || packageFlats.length > 0) return
    const trimmed = roomNumber.trim()
    if (!trimmed) {
      setReservationData(null)
      setBreakfastDays([])
      setManualLookupStatus("idle")
      return
    }
    const timer = window.setTimeout(() => {
      lookupManualRoomContext(trimmed)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [roomNumber, loadedFromReservation, packageFlats.length])

  // Gera horários padrão das 05:00 às 09:30 a cada 7 minutos
  const generateDefaultSlots = () => {
    const arr: string[] = []
    for (let m = 5 * 60; m <= 9 * 60 + 30; m += 7) {
      const h = Math.floor(m / 60)
      const min = m % 60
      arr.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`)
    }
    return arr
  }

  // Fetch slots livres e configuração padrão na data (mantendo o horário atual do próprio quarto liberado ao editar)
  useEffect(() => {
    setLoadingSlots(true)
    const slotParams = new URLSearchParams({ date: deliveryDate })
    if (roomNumber.trim()) slotParams.set("roomNumber", roomNumber.trim())
    const activeCode = reservationData?.code || resolveCurrentResCode()
    if (activeCode) slotParams.set("res", activeCode)

    fetch(`/api/breakfast/available-slots?${slotParams.toString()}`)
      .then(res => res.json())
      .then(data => {
        let slotsList: string[] = []
        if (Array.isArray(data?.availableSlots) && data.availableSlots.length > 0) {
          slotsList = data.availableSlots
        } else if (Array.isArray(data?.slots) && data.slots.length > 0) {
          slotsList = data.slots.filter((s: any) => s.isAvailable !== false).map((s: any) => s.time || s)
        } else {
          slotsList = generateDefaultSlots()
        }

        setAvailableSlots(slotsList)
        setDeliveryTime(prev => (slotsList.length > 0 && !slotsList.includes(prev) ? slotsList[0] : prev))
      })
      .catch(() => {
        const fallback = generateDefaultSlots()
        setAvailableSlots(fallback)
      })
      .finally(() => setLoadingSlots(false))

    fetch("/api/breakfast/standard-config")
      .then(res => res.json())
      .then(cfg => {
        if (cfg) {
          setStdConfig(cfg)
          if (cfg.fruitSelected) setStdFruitOption(cfg.fruitSelected)
        }
      })
      .catch(() => {})
  }, [deliveryDate, roomNumber, reservationData?.code])

  const g1Label = guest1Name.trim() ? guest1Name.trim().split(" ")[0] : "1º Hóspede"
  const g2Label = guest2Name.trim() ? guest2Name.trim().split(" ")[0] : "2º Hóspede"
  const g3Label = guest3Name.trim() ? guest3Name.trim().split(" ")[0] : "3º Hóspede"

  const getCurrentGuestName = () => {
    if (activeGuestTab === 1) return guest1Name
    if (activeGuestTab === 2) return guest2Name
    return guest3Name
  }

  const setCurrentGuestName = (val: string) => {
    if (activeGuestTab === 1) setGuest1Name(val)
    else if (activeGuestTab === 2) setGuest2Name(val)
    else setGuest3Name(val)
  }

  const getCurrentType = () => {
    if (orderDistribution === "same_for_all" || guestCount === 1) return breakfastType
    if (activeGuestTab === 1) return guest1Type
    if (activeGuestTab === 2) return guest2Type
    return guest3Type
  }

  const setCurrentType = (type: "standard" | "custom") => {
    if (orderDistribution === "same_for_all" || guestCount === 1) {
      setBreakfastType(type)
    } else {
      if (activeGuestTab === 1) setGuest1Type(type)
      else if (activeGuestTab === 2) setGuest2Type(type)
      else setGuest3Type(type)
    }
  }

  const getCurrentPref = () => {
    if (activeGuestTab === 1) return guest1Pref
    if (activeGuestTab === 2) return guest2Pref
    return guest3Pref
  }

  const updateCurrentPref = (updates: Partial<GuestPreference>) => {
    if (activeGuestTab === 1) setGuest1Pref(prev => ({ ...prev, ...updates }))
    else if (activeGuestTab === 2) setGuest2Pref(prev => ({ ...prev, ...updates }))
    else setGuest3Pref(prev => ({ ...prev, ...updates }))
  }

  const toggleArrayItem = (key: "breads" | "accompaniments" | "complements" | "sweets", item: string, max: number) => {
    const current = getCurrentPref()[key]

    if (item === "Não quero nenhum desses") {
      updateCurrentPref({ [key]: current.includes(item) ? [] : ["Não quero nenhum desses"] })
      return
    }

    const cleanedCurrent = current.filter(i => i !== "Não quero nenhum desses")

    if (cleanedCurrent.includes(item)) {
      updateCurrentPref({ [key]: cleanedCurrent.filter(i => i !== item) })
    } else {
      if (cleanedCurrent.length < max) {
        updateCurrentPref({ [key]: [...cleanedCurrent, item] })
      } else {
        alert(`Você pode escolher no máximo ${max} opções nesta categoria.`)
      }
    }
  }

  const handleCopyGuest1To2 = () => {
    setGuest2Type(guest1Type)
    setGuest2Pref({ ...guest1Pref })
    alert(`As escolhas de ${g1Label} foram copiadas para ${g2Label}!`)
  }

  // Executa o envio final consolidado
  const executeSubmit = async (g1: string, g2: string, g3: string, isStd: boolean, p1: GuestPreference, p2: GuestPreference, p3: GuestPreference) => {
    setSubmitting(true)
    try {
      const stdItemPref: GuestPreference = { 
        ...defaultGuestPref, 
        coffee: "Café, Leite", 
        fruit: "Fruta do dia" 
      }

      const maxAllowed = reservationData?.guestCount
        ? (Math.min(3, Math.max(1, Number(reservationData.guestCount) || 1)) as 1 | 2 | 3)
        : 3
      const effectiveGuestCount = Math.min(maxAllowed, Math.max(1, Number(guestCount) || 1)) as 1 | 2 | 3
      const isUnified = orderDistribution === "same_for_all" || effectiveGuestCount === 1

      const rawChoices = [
        { 
          guestIndex: 1, 
          guestName: g1, 
          deliveryTime,
          isStandard: isUnified ? isStd : guest1Type === "standard",
          ...(isUnified ? (isStd ? stdItemPref : p1) : (guest1Type === "standard" ? stdItemPref : p1))
        }
      ]

      if (effectiveGuestCount >= 2) {
        rawChoices.push({ 
          guestIndex: 2, 
          guestName: g2 || "2º Hóspede", 
          deliveryTime,
          isStandard: isUnified ? isStd : guest2Type === "standard",
          ...(isUnified ? (isStd ? stdItemPref : p2) : (guest2Type === "standard" ? stdItemPref : p2))
        })
      }

      if (effectiveGuestCount === 3) {
        rawChoices.push({ 
          guestIndex: 3, 
          guestName: g3 || "Hóspede 3", 
          deliveryTime,
          isStandard: isUnified ? isStd : guest3Type === "standard",
          ...(isUnified ? (isStd ? stdItemPref : p3) : (guest3Type === "standard" ? stdItemPref : p3))
        })
      }

      const guestChoices = rawChoices.slice(0, effectiveGuestCount)
      const allDatesToSubmit = Array.from(new Set([deliveryDate, ...selectedRepeatDates])).filter(Boolean)

      const res = await fetch("/api/breakfast/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomNumber,
          clientName: g1,
          phone,
          reservationCode: reservationData?.code || undefined,
          guestCount: effectiveGuestCount,
          deliveryDates: allDatesToSubmit,
          deliveryDate,
          deliveryTime,
          isStandard: isStd,
          fruitSelected: isStd ? "Fruta do dia" : undefined,
          orderType: isStd ? "standard" : "custom",
          orderMode: isUnified ? "unified" : "individual",
          preferences: isStd ? stdItemPref : p1,
          guestChoices,
          notes
        })
      })
      const json = await res.json()
      if (res.ok) {
        const wasEditingCurrent = Boolean(breakfastDays.find(d => d.date === deliveryDate)?.status === "scheduled")
        if (loadedFromReservation && reservationData?.code) {
          loadReservationContext(reservationData.code, deliveryDate)
        } else if (roomNumber.trim()) {
          lookupManualRoomContext(roomNumber)
        }
        setOrderSuccess({
          roomNumber,
          clientName: g1,
          guestCount: effectiveGuestCount,
          deliveryDates: allDatesToSubmit,
          deliveryDate,
          deliveryTime,
          isStandard: isStd,
          wasEditing: wasEditingCurrent
        })
      } else {
        alert(json.error || "Erro ao registrar o pedido de café.")
      }
    } catch (err) {
      alert("Falha de conexão ao enviar o pedido. Tente novamente.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmitOrder = async () => {
    if (!roomNumber.trim()) {
      alert("Por favor, informe o número do seu apartamento.")
      return
    }
    if (!guest1Name.trim()) {
      alert("Por favor, informe seu nome completo.")
      return
    }
    if (!deliveryTime) {
      alert("Por favor, selecione o horário de entrega.")
      return
    }

    const effectiveCount = maxAllowedGuests
      ? (Math.min(maxAllowedGuests, Math.max(1, Number(guestCount) || 1)) as 1 | 2 | 3)
      : guestCount
    const g1 = guest1Name.trim()
    const g2 = effectiveCount >= 2 ? (guest2Name.trim() || "2º Hóspede") : ""
    const g3 = effectiveCount === 3 ? (guest3Name.trim() || "3º Hóspede") : ""

    const stdItemPref: GuestPreference = { 
      ...defaultGuestPref, 
      coffee: "Café, Leite", 
      fruit: "Fruta do dia" 
    }

    const sanitizePref = (p: GuestPreference): GuestPreference => ({
      ...p,
      fruitSaladOption: p.fruit === "Salada de frutas" ? (p.fruitSaladOption || "Salada pura") : undefined,
      fruitHoney: p.fruit === "Mamão" ? Boolean(p.fruitHoney) : false
    })

    let isOverallStandard = false
    let p1 = sanitizePref(guest1Pref)
    let p2 = sanitizePref(guest2Pref)
    let p3 = sanitizePref(guest3Pref)

    if (orderDistribution === "same_for_all" || effectiveCount === 1) {
      if (breakfastType === "standard") {
        isOverallStandard = true
        p1 = stdItemPref
        p2 = stdItemPref
        p3 = stdItemPref
      } else {
        isOverallStandard = false
        p1 = sanitizePref(guest1Pref)
        p2 = sanitizePref(guest1Pref)
        p3 = sanitizePref(guest1Pref)
      }
    } else {
      isOverallStandard = (guest1Type === "standard" && guest2Type === "standard" && (effectiveCount < 3 || guest3Type === "standard"))
      p1 = guest1Type === "standard" ? stdItemPref : sanitizePref(guest1Pref)
      p2 = guest2Type === "standard" ? stdItemPref : sanitizePref(guest2Pref)
      p3 = guest3Type === "standard" ? stdItemPref : sanitizePref(guest3Pref)
    }

    await executeSubmit(g1, g2, g3, isOverallStandard, p1, p2, p3)
  }

  // Tela de Bloqueio se a Reserva foi Cancelada
  if (loadedFromReservation && reservationData && (reservationData.isCancelled || reservationData.status === "cancelada" || reservationData.status === "cancelado")) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex items-center justify-center p-4 font-sans">
        <Card className="w-full max-w-md bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 text-center space-y-5 shadow-xl shadow-[#091E26]/8">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
              Room Service • CorpFlats
            </span>
            <h2 className="text-xl font-extrabold text-[#091E26] tracking-tight">Reserva Cancelada</h2>
            <p className="text-xs text-[#5B6673] leading-relaxed pt-1">
              A reserva do <strong className="text-[#091E26]">Apt {reservationData.flatNumber}</strong> em nome de <strong className="text-[#091E26]">{reservationData.guestName}</strong> consta como cancelada. O agendamento de café da manhã está indisponível.
            </p>
          </div>
          <div className="pt-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full inline-flex items-center justify-center gap-1.5 h-11 rounded-xl bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/45 font-bold text-xs transition-all shadow-md"
            >
              <MessageCircle className="w-4 h-4 text-[#E5C98B]" />
              <span>Falar com a Recepção no WhatsApp</span>
            </a>
          </div>
        </Card>
      </div>
    )
  }

  // Tela de Bloqueio se a Reserva ainda estiver como Pré-Reserva (não confirmada/não paga) ou Expirada
  if (
    loadedFromReservation &&
    reservationData &&
    (
      reservationData.isPreReservation ||
      reservationData.preReservationBlocked ||
      reservationData.isExpiredPreReservation ||
      reservationData.status === "pre_reserva" ||
      reservationData.status === "pendente" ||
      reservationData.status === "pending_payment" ||
      reservationData.status === "expirada"
    )
  ) {
    const isExpired = reservationData.isExpiredPreReservation || reservationData.status === "expirada"
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex items-center justify-center p-4 font-sans">
        <Card className="w-full max-w-md bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 text-center space-y-5 shadow-xl shadow-[#091E26]/8">
          <div className="w-14 h-14 rounded-2xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center mx-auto shadow-sm">
            <Clock className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
              Room Service • CorpFlats
            </span>
            <h2 className="text-xl font-extrabold text-[#091E26] tracking-tight">
              {isExpired ? "Pré-Reserva Expirada" : "Aguardando Confirmação da Reserva"}
            </h2>
            <p className="text-xs text-[#5B6673] leading-relaxed pt-1">
              {isExpired ? (
                <>
                  O prazo de validade da pré-reserva do <strong className="text-[#091E26]">Apt {reservationData.flatNumber}</strong> expirou sem confirmação de pagamento.
                </>
              ) : (
                <>
                  A reserva do <strong className="text-[#091E26]">Apt {reservationData.flatNumber}</strong> ainda aguarda confirmação de pagamento para liberar o agendamento do café da manhã.
                </>
              )}
            </p>
          </div>
          <div className="pt-2 space-y-2.5">
            {!isExpired && reservationData.code && (
              <Button
                onClick={() => setLocation(`/minha-reserva/${reservationData.code}`)}
                className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/45 font-bold text-xs h-11 rounded-xl shadow-md"
              >
                Acessar Minha Reserva
              </Button>
            )}
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="w-full inline-flex items-center justify-center gap-1.5 h-11 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] font-bold text-xs transition-colors"
            >
              <MessageCircle className="w-4 h-4 text-[#0F3D4C]" />
              <span>Falar no WhatsApp</span>
            </a>
          </div>
        </Card>
      </div>
    )
  }

  // Tela de Bloqueio se a Reserva NÃO tiver Café da Manhã Incluso
  const resHasBreakfastFlag = reservationData
    ? (reservationData.includeBreakfast !== undefined ? Boolean(reservationData.includeBreakfast) : Boolean(reservationData.hasBreakfast))
    : false
  if (loadedFromReservation && reservationData && !resHasBreakfastFlag) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex items-center justify-center p-4 font-sans">
        <Card className="w-full max-w-md bg-white border border-[#E7E0D5] rounded-[26px] p-6 sm:p-8 text-center space-y-5 shadow-xl shadow-[#091E26]/8">
          <div className="w-14 h-14 rounded-2xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center mx-auto shadow-sm">
            <Coffee className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
              Room Service • CorpFlats
            </span>
            <h2 className="text-xl font-extrabold text-[#091E26] tracking-tight">Café da Manhã não incluso</h2>
            <p className="text-xs text-[#5B6673] leading-relaxed pt-1">
              A reserva do <strong className="text-[#091E26]">Apt {reservationData.flatNumber}</strong> foi contratada na modalidade sem café da manhã.
            </p>
          </div>
          <div className="pt-2">
            <Button
              onClick={() => setLocation(`/minha-reserva/${reservationData.code}`)}
              className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/45 font-bold text-xs h-11 rounded-xl shadow-md"
            >
              Voltar aos Detalhes da Reserva
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  // Tela de Confirmação e Sucesso (Harmonizada — Hotel Boutique Matinal)
  if (orderSuccess) {
    const nextPending = breakfastDays.find(d => 
      d.status === "pending" && d.isOpen && !orderSuccess.deliveryDates?.includes(d.date) && d.date !== orderSuccess.deliveryDate
    )

    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex items-center justify-center p-4 py-8 selection:bg-[#0F3D4C] selection:text-white font-sans">
        <Card className="w-full max-w-lg bg-white border border-[#E7E0D5] rounded-[26px] text-center shadow-xl shadow-[#091E26]/8 relative overflow-hidden">
          <div className="relative h-32 overflow-hidden">
            <BreakfastStandardPicture
              sizes="(max-width: 640px) 94vw, 512px"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/25 to-[#091E26]/80" />
          </div>

          <div className="relative z-10 -mt-7 w-14 h-14 rounded-2xl bg-[#091E26] border-2 border-[#C5A059] text-[#E5C98B] flex items-center justify-center mx-auto shadow-lg">
            <CheckCircle2 className="w-7 h-7" />
          </div>

          <div className="p-5 sm:p-7 pt-4 space-y-5">
            <div className="space-y-1">
              <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-[#8C6D32]">
                Confirmação de Room Service
              </span>
              <h1 className="text-2xl font-extrabold text-[#091E26] tracking-tight">
                {orderSuccess.wasEditing ? "Pedido de Café Atualizado!" : "Café da Manhã Agendado!"}
              </h1>
              <p className="text-xs sm:text-sm text-[#5B6673] max-w-sm mx-auto leading-relaxed">
                Pedido {orderSuccess.isStandard ? 'Padrão CorpFlats' : 'Personalizado'} {orderSuccess.wasEditing ? 'atualizado' : 'registrado'} para {orderSuccess.guestCount} {orderSuccess.guestCount === 1 ? 'hóspede' : 'hóspedes'}.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 p-4 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] text-xs text-left">
              <div>
                <span className="text-[#5B6673] block text-[10px] uppercase font-bold tracking-wider">Apartamento</span>
                <span className="font-extrabold text-base text-[#091E26]">Flat {orderSuccess.roomNumber}</span>
              </div>
              <div>
                <span className="text-[#5B6673] block text-[10px] uppercase font-bold tracking-wider">Data e Horário</span>
                <span className="font-extrabold text-sm text-[#0F3D4C] flex items-center gap-1.5 mt-0.5">
                  <Clock className="w-3.5 h-3.5 shrink-0 text-[#C5A059]" />
                  <span>
                    {orderSuccess.deliveryDates && orderSuccess.deliveryDates.length > 1
                      ? `${orderSuccess.deliveryDates.length} dias às ${orderSuccess.deliveryTime}`
                      : `${formatDateDisplay(orderSuccess.deliveryDate)} às ${orderSuccess.deliveryTime}`}
                  </span>
                </span>
              </div>
              <div className="pt-2.5 border-t border-[#E7E0D5]">
                <span className="text-[#5B6673] block text-[10px] uppercase font-bold tracking-wider">Hóspede Titular</span>
                <span className="font-bold text-[#091E26] truncate block mt-0.5">{orderSuccess.clientName}</span>
              </div>
              <div className="pt-2.5 border-t border-[#E7E0D5]">
                <span className="text-[#5B6673] block text-[10px] uppercase font-bold tracking-wider">Modalidade</span>
                <span className="font-bold text-[#0F3D4C] block mt-0.5">
                  {orderSuccess.isStandard ? 'Café Padrão' : 'Personalizado'}
                </span>
              </div>
            </div>

            {orderSuccess.deliveryDates && orderSuccess.deliveryDates.length > 1 && (
              <div className="p-3.5 bg-[#0F3D4C]/[0.04] border border-[#C5A059]/35 rounded-2xl text-left text-xs text-[#091E26]">
                <span className="font-bold block">Entregas programadas:</span>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {orderSuccess.deliveryDates.map((d: string) => (
                    <Badge key={d} variant="outline" className="bg-white border-[#E7E0D5] text-[#0F3D4C] font-mono text-[10px]">
                      ✓ {formatDateDisplay(d)} às {orderSuccess.deliveryTime}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Aviso se ainda há dias pendentes na estadia */}
            {nextPending && (
              <div className="p-4 bg-[#0F3D4C]/[0.05] border border-[#C5A059]/45 rounded-2xl text-left space-y-2.5 shadow-2xs">
                <div className="flex items-center gap-2 text-[#091E26] font-extrabold text-xs">
                  <Calendar className="w-4 h-4 text-[#0F3D4C]" />
                  <span>Agendar próximo dia ({formatDateDisplay(nextPending.date)})</span>
                </div>
                <Button
                  onClick={() => {
                    setDeliveryDate(nextPending.date)
                    setSelectedRepeatDates([])
                    setRepeatAllDays(false)
                    setOrderSuccess(null)
                    setActiveGuestTab(1)
                  }}
                  className="w-full bg-[#0F3D4C] hover:bg-[#091E26] text-white font-bold text-xs h-10 rounded-xl shadow-xs"
                >
                  Montar Pedido para {formatDateDisplay(nextPending.date)} →
                </Button>
              </div>
            )}

            {/* Aviso das Louças & Porcelanas + Recolhimento a partir das 10:00 */}
            {(() => {
              const orderedDates: string[] = Array.isArray(orderSuccess.deliveryDates) && orderSuccess.deliveryDates.length > 0
                ? orderSuccess.deliveryDates
                : (orderSuccess.deliveryDate ? [orderSuccess.deliveryDate] : [])
              const allOrderedHaveDnd = orderedDates.length > 0 && orderedDates.every((d) => {
                const matchDay = breakfastDates.find((bd: any) => bd.date === d)
                if (matchDay && typeof matchDay.isDndActiveForDate === "boolean") {
                  return matchDay.isDndActiveForDate
                }
                return Boolean(reservationData?.anserveDnd?.active && reservationData?.anserveDnd?.mode === "stay")
              })

              if (allOrderedHaveDnd) {
                return (
                  <div className="p-3.5 bg-rose-50/90 border border-rose-200 rounded-2xl text-left space-y-1">
                    <div className="flex items-center gap-1.5 text-rose-900 font-bold text-xs">
                      <BellOff className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                      <span>🔕 Modo Não Perturbe Ativo — Louças do Café</span>
                    </div>
                    <p className="text-[11px] text-rose-900/90 leading-relaxed">
                      Seu café será entregue normalmente no horário agendado, mas <strong>as louças não serão recolhidas enquanto o Modo Não Perturbe estiver ativo</strong>. Mantenha-as dentro do apartamento (não entregue no restaurante nem deixe no corredor).
                    </p>
                  </div>
                )
              }

              return (
                <div className="p-3.5 bg-[#0F3D4C]/[0.04] border border-[#C5A059]/45 rounded-2xl text-left space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[#091E26] font-bold text-xs">
                    <Clock className="w-3.5 h-3.5 text-[#C5A059] shrink-0" aria-hidden="true" />
                    <span>Recolhimento das Louças (a partir das 10:00)</span>
                  </div>
                  <p className="text-[11px] text-[#1E293B] leading-relaxed">
                    A partir das <strong>10:00 em diante</strong>, nossa equipe passará para recolher as louças, garrafas e bandejas do café da manhã.{" "}
                    <strong>Caso queira manter algum alimento ou bebida no flat e não queira que seja recolhido, guarde-o dentro do frigobar.</strong>
                  </p>
                  <p className="text-[10.5px] text-[#5B6673] leading-relaxed">
                    Mantenha as louças dentro do apartamento (não entregue no restaurante do prédio nem deixe no corredor).
                  </p>
                </div>
              )
            })()}

            {/* Benefício Reserva Direta Zero-Spam (Compacto) */}
            <DirectBookingPerkCard
              portalSource="guest_breakfast"
              channel={reservationData?.channel}
              isB2b={Boolean(reservationData?.isB2b || reservationData?.agencyId)}
              compact={true}
              variant="light"
            />

            <div className="space-y-2 pt-1">
              {loadedFromReservation && reservationData?.code ? (
                <Button 
                  onClick={() => setLocation(`/minha-reserva/${reservationData.code}`)}
                  className="w-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/50 font-bold h-11 rounded-xl text-xs shadow-md transition-all"
                >
                  Voltar à Minha Reserva
                </Button>
              ) : null}

              <Button 
                variant="outline"
                onClick={() => {
                  setOrderSuccess(null)
                  setActiveGuestTab(1)
                }}
                className="w-full bg-white hover:bg-[#FAF7F2] border-[#E7E0D5] text-[#1E293B] font-bold h-10 rounded-xl text-xs"
              >
                Ver ou Alterar Pedido
              </Button>
            </div>
          </div>
        </Card>
      </div>
    )
  }

  const currentPref = getCurrentPref()
  const currentDayInfo = breakfastDays.find(d => d.date === deliveryDate)
  const eligibleOtherDays = breakfastDays.filter(d => d.date !== deliveryDate && d.isOpen)
  const isWaitingFlatSelection =
    (loadingContext && !loadedFromReservation) || (packageFlats.length > 0 && !reservationData)

  const summaryModeLabel = (() => {
    if (guestCount > 1 && orderDistribution === "individual") {
      return `${guestCount} hóspedes (individual)`
    }
    return getCurrentType() === "standard" ? "Café Padrão CorpFlats" : "Cardápio Personalizado"
  })()

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1E293B] flex flex-col font-sans selection:bg-[#0F3D4C] selection:text-white w-full max-w-full overflow-x-hidden">
      {/* ── Top Navigation Bar (Header Clean & Sofisticado CorpFlats) ──────────────── */}
      <nav className="sticky top-0 z-40 bg-white/92 backdrop-blur-md border-b border-[#E7E0D5] px-4 sm:px-8 py-2.5 shadow-2xs w-full max-w-full">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          <div 
            onClick={() => setLocation(loadedFromReservation && reservationData?.code ? `/minha-reserva/${reservationData.code}` : "/minha-reserva")}
            translate="no"
            className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group shrink-0"
          >
            {siteConfig?.branding?.logoImage ? (
              <img 
                src={siteConfig.branding.logoImage} 
                alt={brandName} 
                className="w-8 h-8 sm:w-9 sm:h-9 object-contain rounded-xl"
              />
            ) : (
              <CorpFlatsIcon className="w-8 h-8 sm:w-9 sm:h-9" />
            )}
            <div>
              <CorpFlatsWordmark className="text-sm sm:text-lg text-[#0F3D4C] group-hover:text-[#091E26] transition-colors block leading-none whitespace-nowrap" />
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {loadedFromReservation && reservationData?.code && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLocation(`/minha-reserva/${reservationData.code}`)}
                className="h-8 sm:h-9 px-2 sm:px-3 text-[#5B6673] hover:text-[#091E26] hover:bg-[#F4EFE7] font-semibold text-xs rounded-xl inline-flex items-center gap-1 transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Voltar</span>
              </Button>
            )}

            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 py-1.5 sm:py-2 px-2.5 sm:px-3.5 rounded-xl bg-[#FAF7F2] hover:bg-[#F4EFE7] text-[#0F3D4C] font-bold text-xs border border-[#E7E0D5] hover:border-[#C5A059] transition-colors shrink-0 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
              <span>WhatsApp</span>
            </a>
          </div>
        </div>
      </nav>

      {/* ── Hero Section Editorial (Foto Real Soho em AVIF/WebP + LCP High) ────────────────────── */}
      <header className="relative min-h-[210px] sm:min-h-[260px] flex items-end justify-center px-4 sm:px-8 pt-7 pb-11 sm:pb-14 text-center overflow-hidden">
        <div className="absolute inset-0 z-0">
          <BreakfastHeroPicture />
          <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/35 via-[#091E26]/55 to-[#091E26]/85" />
        </div>

        <div className="relative z-10 max-w-xl mx-auto space-y-2 text-white">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#091E26]/60 border border-[#C5A059]/50 backdrop-blur-sm text-[10px] font-bold uppercase tracking-[0.16em] text-[#E5C98B]">
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>Room Service • Edifício Soho</span>
          </div>
          <h1 className="text-[26px] sm:text-4xl font-extrabold tracking-tight drop-shadow-md text-white leading-tight">
            Café da Manhã no Flat
          </h1>
          <p className="text-xs sm:text-sm font-normal text-white/90 drop-shadow-sm flex items-center justify-center gap-2 whitespace-nowrap">
            <span>Entregas das 05h às 09h30</span>
            <span className="text-[#E5C98B]">•</span>
            <span>Servido em porcelana</span>
          </p>
        </div>
      </header>

      {/* ── Main Form Container ─────────────────────────────────────────── */}
      <main className="max-w-3xl w-full mx-auto px-3.5 sm:px-5 -mt-6 sm:-mt-7 z-20 space-y-4 sm:space-y-5 pb-28">
        
        {contextError && !loadedFromReservation && packageFlats.length === 0 && (
          <Card className="bg-amber-50 border border-amber-200 rounded-2xl p-4 shadow-sm flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{contextError}</span>
          </Card>
        )}

        {/* Quando acessado com link de reserva: Card de Identificação + Datas Integrados */}
        {loadingContext && !loadedFromReservation ? (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-6 sm:p-8 shadow-sm shadow-[#091E26]/5 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 flex items-center justify-center mx-auto animate-pulse">
              <Coffee className="w-5 h-5" />
            </div>
            <p className="text-sm font-bold text-[#091E26]">Carregando dados da reserva...</p>
          </Card>
        ) : packageFlats.length > 0 && !reservationData ? (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EFEAE2]">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 font-bold text-[10px] tracking-wider uppercase">
                    <Layers className="w-3 h-3 mr-1" />
                    Pacote {packageCodeContext || "Multi-Flat"}
                  </Badge>
                </div>
                <h2 className="text-base sm:text-lg font-extrabold text-[#091E26] tracking-tight">
                  Escolha o apartamento para pedir o café
                </h2>
                <p className="text-xs text-[#5B6673]">
                  Este pacote possui {packageFlats.length} flats com café da manhã liberado. Selecione um flat abaixo.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {packageFlats.map((flat: any, idx: number) => {
                const flatCode = String(flat?.code || flat?.reservationCode || `flat-${idx}`)
                const flatLabel = flat?.flatNumber || flat?.flatId || idx + 1
                const guestLabel = flat?.guests?.[0]?.name || flat?.guestName || "Hóspede"
                const flatGuests = Math.min(3, Math.max(1, Number(flat?.guestCount || 1)))
                const fmtDate = (v?: string) => (v ? String(v).slice(0, 10).split("-").reverse().join("/") : "")
                const ci = fmtDate(flat?.checkinDate)
                const co = fmtDate(flat?.checkoutDate)
                return (
                  <button
                    key={flatCode}
                    type="button"
                    onClick={() => {
                      setContextError(null)
                      loadReservationContext(flatCode)
                    }}
                    className="p-4 rounded-2xl border-[1.5px] border-[#E7E0D5] bg-[#FAF7F2] hover:bg-white hover:border-[#0F3D4C] transition-all text-left flex items-center justify-between gap-3 group"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/40 text-xs font-bold">
                          Flat {flatLabel}
                        </span>
                        <span className="text-[11px] font-semibold text-[#5B6673]">
                          {flatGuests} {flatGuests === 1 ? "Hóspede" : "Hóspedes"}
                        </span>
                      </div>
                      <p className="text-xs font-extrabold text-[#091E26] truncate">{guestLabel}</p>
                      {ci && co && (
                        <p className="text-[11px] text-[#5B6673]">
                          {ci} → {co}
                        </p>
                      )}
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#C5A059] group-hover:translate-x-0.5 transition-transform shrink-0" />
                  </button>
                )
              })}
            </div>
          </Card>
        ) : loadedFromReservation && reservationData ? (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            {/* Cabeçalho enxuto do hóspede */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-[#EFEAE2]">
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                  Sua Hospedagem
                </span>
                <h2 className="text-lg sm:text-xl font-extrabold text-[#091E26] tracking-tight">
                  Olá, {(guest1Name || reservationData?.guestName || "Hóspede").trim().split(" ")[0]}!
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {packageFlats.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoadedFromReservation(false)
                      setReservationData(null)
                      setBreakfastDays([])
                      setContextError(null)
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F4EFE7] hover:bg-[#E7E0D5] text-[#091E26] font-semibold text-xs transition-colors"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>Trocar Flat</span>
                  </button>
                )}
                <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 font-bold text-xs">
                  Flat {roomNumber}
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] font-bold text-xs">
                  {guestCount} {guestCount === 1 ? 'Hóspede' : 'Hóspedes'}
                </span>
              </div>
            </div>

            {/* Seleção do Dia da Entrega */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase text-[#0F3D4C] tracking-[0.08em] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[#C5A059] shrink-0" />
                  <span>Data da Entrega</span>
                </span>
                <span className="text-[11px] text-[#5B6673]">Alterações até 05:00 do dia</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {breakfastDays.map((d: any) => {
                  const isSelected = deliveryDate === d.date
                  const isScheduled = d.status === "scheduled"
                  const isClosed = d.status === "closed" || d.isClosedTodayAfter5am
                  const isCancelled = d.status === "cancelled"

                  return (
                    <button
                      key={d.date}
                      type="button"
                      onClick={() => {
                        setDeliveryDate(d.date)
                        setSelectedRepeatDates(selectedRepeatDates.filter(x => x !== d.date))
                        if (d.status === "scheduled" && d.existingOrder) {
                          applyExistingOrderToForm(d.existingOrder, maxAllowedGuests ?? undefined)
                        }
                      }}
                      className={`p-3.5 rounded-2xl border-[1.5px] text-left transition-all relative flex flex-col justify-between gap-1.5 ${
                        isSelected
                          ? "bg-gradient-to-b from-[#0F3D4C]/[0.05] to-[#C5A059]/[0.07] border-[#0F3D4C] ring-2 ring-[#C5A059]/25 shadow-2xs"
                          : isScheduled
                            ? "bg-[#FAF7F2] border-[#D6CCBD] hover:border-[#0F3D4C]"
                            : isClosed
                              ? "bg-[#FAF7F2]/60 border-[#E7E0D5] opacity-60 cursor-not-allowed"
                              : "bg-white border-[#E7E0D5] hover:border-[#C5A059]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5 w-full">
                        <span className="font-extrabold text-xs text-[#091E26]">
                          {formatDateDisplay(d.date)}
                        </span>
                        {isScheduled ? (
                          <Badge className="bg-[#0F3D4C] text-white text-[9.5px] font-bold px-2 py-0.5 rounded-full">
                            ✓ {d.existingOrder?.deliveryTime || '08:00'}
                          </Badge>
                        ) : isCancelled ? (
                          <Badge variant="destructive" className="text-[9.5px] font-bold px-2 py-0.5 rounded-full">
                            Cancelado
                          </Badge>
                        ) : isClosed ? (
                          <Badge className="bg-slate-200 text-slate-600 text-[9.5px] font-bold px-2 py-0.5 rounded-full">
                            Encerrado
                          </Badge>
                        ) : d.isOpen ? (
                          <Badge className="bg-[#C5A059]/20 text-[#6E5119] border border-[#C5A059]/40 text-[9.5px] font-bold px-2 py-0.5 rounded-full">
                            Pendente
                          </Badge>
                        ) : null}
                      </div>

                      <span className="text-[11px] text-[#5B6673] font-medium">
                        {isScheduled && d.isOpen
                          ? (isSelected ? "Editando pedido agendado" : "Agendado • Toque p/ editar")
                          : d.isToday 
                            ? (d.isClosedTodayAfter5am ? "Pedidos encerrados às 05:00" : "Hoje (pedir até 05:00)")
                            : d.isTomorrow
                              ? "Amanhã (alterar até 05:00)"
                              : d.isPast ? "Finalizado" : "Disponível"}
                      </span>
                    </button>
                  )
                })}
              </div>

              {currentDayInfo?.isClosedTodayAfter5am && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>O horário limite para pedidos de hoje encerrou às 05:00. Selecione o próximo dia disponível acima.</span>
                </div>
              )}

              {currentDayInfo?.status === "scheduled" && currentDayInfo?.isOpen && (
                <div className="p-3 bg-[#0F3D4C]/[0.05] border border-[#C5A059]/45 rounded-xl text-xs text-[#1E293B] flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-[#0F3D4C] shrink-0" />
                  <span>
                    Você está visualizando o pedido de <strong>{formatDateDisplay(currentDayInfo.date)}</strong> (agendado às <strong>{currentDayInfo.existingOrder?.deliveryTime}</strong>). Seus itens já foram carregados abaixo — altere o que desejar e toque em <strong>Salvar Alterações</strong> no final.
                  </span>
                </div>
              )}

              {/* Repetição em Múltiplos Dias */}
              {eligibleOtherDays.length > 0 && currentDayInfo?.isOpen && (
                <div className="p-3.5 bg-[#FAF7F2] border border-[#E7E0D5] rounded-2xl space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#091E26] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#C5A059]" />
                      Repetir este mesmo pedido nos outros dias?
                    </span>

                    <label className="flex items-center gap-2 cursor-pointer bg-white px-3 py-1.5 rounded-xl border border-[#E7E0D5] hover:border-[#0F3D4C] transition-colors">
                      <input
                        type="checkbox"
                        checked={repeatAllDays}
                        onChange={(e) => {
                          const checked = e.target.checked
                          setRepeatAllDays(checked)
                          if (checked) {
                            setSelectedRepeatDates(eligibleOtherDays.map((d: any) => d.date))
                          } else {
                            setSelectedRepeatDates([])
                          }
                        }}
                        className="rounded text-[#0F3D4C] accent-[#0F3D4C] w-4 h-4"
                      />
                      <span className="text-xs font-bold text-[#0F3D4C]">Repetir em todos</span>
                    </label>
                  </div>

                  {!repeatAllDays && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                      {eligibleOtherDays.map((d: any) => {
                        const isChecked = selectedRepeatDates.includes(d.date)
                        return (
                          <label 
                            key={d.date} 
                            className={`flex items-center justify-between p-2.5 rounded-xl border text-xs font-bold cursor-pointer transition-all ${
                              isChecked ? 'bg-[#0F3D4C]/[0.06] border-[#0F3D4C] text-[#091E26]' : 'bg-white border-[#E7E0D5] text-[#1E293B] hover:border-[#C5A059]'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedRepeatDates([...selectedRepeatDates, d.date])
                                  } else {
                                    setSelectedRepeatDates(selectedRepeatDates.filter(x => x !== d.date))
                                  }
                                }}
                                className="rounded text-[#0F3D4C] accent-[#0F3D4C] w-4 h-4"
                              />
                              <span>{formatDateDisplay(d.date)}</span>
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        ) : (
          /* Card 1: Identificação Manual (Fallback para pedidos avulsos sem reserva vinculada) */
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-[#EFEAE2] pb-3">
              <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center font-bold shrink-0">
                <HomeIcon className="w-4 h-4" />
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                  Pedido Avulso
                </span>
                <h2 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                  Identificação do Apartamento
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-[#091E26]">
                  Número do Apartamento *
                </Label>
                <Input 
                  value={roomNumber} 
                  onChange={e => setRoomNumber(e.target.value)}
                  onBlur={() => {
                    if (roomNumber.trim()) lookupManualRoomContext(roomNumber)
                  }}
                  placeholder="Ex: 1304" 
                  required 
                  className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/60 text-sm font-bold h-10 rounded-xl" 
                />
                {manualLookupStatus === "matched" && reservationData && (
                  <p className="text-[11px] font-semibold text-[#0F3D4C]">
                    Reserva localizada ({reservationData.code}) • {maxAllowedGuests} {maxAllowedGuests === 1 ? "hóspede" : "hóspedes"}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-[#091E26]">
                  Quantidade de Pessoas *
                </Label>
                {(() => {
                  const allowedOptions = ([1, 2, 3] as const).filter(n => !maxAllowedGuests || n <= maxAllowedGuests)
                  const gridCols = allowedOptions.length === 1 ? "grid-cols-1" : allowedOptions.length === 2 ? "grid-cols-2" : "grid-cols-3"
                  return (
                    <>
                      <div className={`grid ${gridCols} gap-1.5`}>
                        {allowedOptions.map(n => (
                          <button
                            type="button"
                            key={n}
                            onClick={() => {
                              const clamped = (maxAllowedGuests ? Math.min(maxAllowedGuests, n) : n) as 1 | 2 | 3
                              setGuestCount(clamped)
                              if (clamped === 1) {
                                setOrderDistribution("same_for_all")
                                setActiveGuestTab(1)
                              } else if (activeGuestTab > clamped) {
                                setActiveGuestTab(1)
                              }
                            }}
                            className={`h-10 rounded-xl font-bold text-xs border-[1.5px] transition-all flex items-center justify-center ${
                              guestCount === n 
                                ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs" 
                                : "bg-[#FAF7F2] border-[#E7E0D5] text-[#1E293B] hover:border-[#C5A059]"
                            }`}
                          >
                            <span>{n} {n === 1 ? 'Pessoa' : 'Pessoas'}</span>
                          </button>
                        ))}
                      </div>
                      {maxAllowedGuests !== null && (
                        <p className="text-[11px] font-medium text-[#5B6673]">
                          Reserva para no máximo {maxAllowedGuests} {maxAllowedGuests === 1 ? "pessoa" : "pessoas"}.
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-[#091E26]">
                  Nome do Hóspede Titular *
                </Label>
                <Input 
                  value={guest1Name} 
                  onChange={e => setGuest1Name(e.target.value)} 
                  placeholder="Seu nome completo" 
                  required 
                  className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/60 text-xs font-bold h-10 rounded-xl" 
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-[#091E26]">
                  Data da Entrega *
                </Label>
                <Input 
                  type="date"
                  value={deliveryDate} 
                  onChange={e => setDeliveryDate(e.target.value)} 
                  required 
                  className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-[#091E26] text-xs font-bold h-10 rounded-xl" 
                />
              </div>
            </div>
          </Card>
        )}

        {/* ── Distribuição do Pedido (Apenas quando a reserva for para mais de 1 pessoa) ── */}
        {guestCount > 1 && !isWaitingFlatSelection && (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-[#EFEAE2] pb-3">
              <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center font-bold shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                  Para {guestCount} Hóspedes
                </span>
                <h3 className="text-sm sm:text-base font-extrabold text-[#091E26]">Formato do Pedido</h3>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Opção A: O mesmo pedido para todos */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setOrderDistribution("same_for_all")
                  setActiveGuestTab(1)
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setOrderDistribution("same_for_all")
                    setActiveGuestTab(1)
                  }
                }}
                className={`cursor-pointer p-3.5 sm:p-4 rounded-2xl border-[1.5px] transition-all flex items-start gap-3 relative ${
                  orderDistribution === "same_for_all"
                    ? "border-[#0F3D4C] bg-gradient-to-b from-[#0F3D4C]/[0.05] to-[#C5A059]/[0.06] text-[#091E26] ring-2 ring-[#C5A059]/25 shadow-2xs"
                    : "border-[#E7E0D5] hover:border-[#C5A059] bg-white text-[#1E293B]"
                }`}
              >
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold ${
                  orderDistribution === "same_for_all" ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45" : "bg-[#F4EFE7] text-[#5B6673]"
                }`}>
                  <Copy className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-extrabold text-xs sm:text-sm text-[#091E26] block">
                    O mesmo pedido para os {guestCount}
                  </span>
                  <p className="text-[11px] text-[#5B6673] leading-snug mt-0.5 font-medium">
                    Monte uma única vez para todos os hóspedes do flat.
                  </p>
                </div>
              </div>

              {/* Opção B: Personalizar por hóspede */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setOrderDistribution("individual")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setOrderDistribution("individual")
                  }
                }}
                className={`cursor-pointer p-3.5 sm:p-4 rounded-2xl border-[1.5px] transition-all flex items-start gap-3 relative ${
                  orderDistribution === "individual"
                    ? "border-[#0F3D4C] bg-gradient-to-b from-[#0F3D4C]/[0.05] to-[#C5A059]/[0.06] text-[#091E26] ring-2 ring-[#C5A059]/25 shadow-2xs"
                    : "border-[#E7E0D5] hover:border-[#C5A059] bg-white text-[#1E293B]"
                }`}
              >
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 font-bold ${
                  orderDistribution === "individual" ? "bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45" : "bg-[#F4EFE7] text-[#5B6673]"
                }`}>
                  <User className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="font-extrabold text-xs sm:text-sm text-[#091E26] block">
                    Individual por hóspede
                  </span>
                  <p className="text-[11px] text-[#5B6673] leading-snug mt-0.5 font-medium">
                    Escolha os itens separadamente para cada pessoa.
                  </p>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* ── Opções de Café da Manhã & Cardápio ───────── */}
        {!isWaitingFlatSelection && (
          <Card id="breakfast-options-section" className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-[#EFEAE2] pb-3">
              <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center font-bold shrink-0">
                <Coffee className="w-4 h-4" />
              </div>
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                  Cardápio Matinal
                </span>
                <h3 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                  Como prefere seu café?
                </h3>
              </div>
            </div>

            {/* Abas para alternar entre os hóspedes quando modo individual */}
            {guestCount > 1 && orderDistribution === "individual" && (
              <div className="space-y-2.5">
                <div className="p-1.5 bg-[#F4EFE7] border border-[#E7E0D5] rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {Array.from({ length: guestCount }).map((_, i) => {
                    const idx = (i + 1) as 1 | 2 | 3
                    const isActive = activeGuestTab === idx
                    const curType = idx === 1 ? guest1Type : idx === 2 ? guest2Type : guest3Type
                    const nameLabel = idx === 1 ? g1Label : idx === 2 ? g2Label : g3Label
                    
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActiveGuestTab(idx)}
                        className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-between sm:justify-center gap-1.5 min-w-0 ${
                          isActive
                            ? "bg-white text-[#091E26] shadow-xs border border-[#0F3D4C]/25 font-extrabold ring-2 ring-[#C5A059]/25"
                            : "text-[#5B6673] hover:text-[#091E26] hover:bg-white/60"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0 text-left">
                          <User className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                          <span className="break-words leading-tight min-w-0">{nameLabel}</span>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 bg-[#FAF7F2] text-[#0F3D4C] border border-[#E7E0D5]">
                          {curType === 'standard' ? 'Padrão' : 'Personalizado'}
                        </span>
                      </button>
                    )
                  })}
                </div>

                {activeGuestTab > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-[#FAF7F2] border border-[#E7E0D5] rounded-xl text-xs">
                    <span className="text-[#5B6673] font-medium text-[11px]">
                      Deseja repetir a mesma escolha de <strong className="text-[#091E26]">{g1Label}</strong>?
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleCopyGuest1To2}
                      className="text-[#0F3D4C] hover:text-white hover:bg-[#0F3D4C] bg-white border border-[#0F3D4C]/25 font-bold text-xs h-7 px-2.5 rounded-lg flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3 h-3 shrink-0" />
                      <span>Copiar de {g1Label}</span>
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Escolha entre Café Padrão CorpFlats (Foto Real + Zoom) vs Personalizado */}
            <div className="grid grid-cols-1 sm:grid-cols-[1.15fr_0.85fr] gap-3.5">
              {/* Opção 1: Café Padrão CorpFlats */}
              <div 
                role="button"
                tabIndex={0}
                onClick={() => setCurrentType("standard")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setCurrentType("standard")
                  }
                }}
                className={`group cursor-pointer rounded-[20px] border-[1.5px] bg-white overflow-hidden transition-all flex flex-col relative text-left ${
                  getCurrentType() === "standard"
                    ? "border-[#0F3D4C] ring-[3px] ring-[#C5A059]/30 shadow-lg shadow-[#091E26]/10"
                    : "border-[#E7E0D5] hover:border-[#C5A059]"
                }`}
              >
                <div className="relative aspect-[16/9] bg-[#EAE4DA] overflow-hidden">
                  <BreakfastStandardPicture className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                  <div className="absolute inset-0 bg-gradient-to-b from-[#091E26]/15 via-transparent to-[#091E26]/55 pointer-events-none" />
                  <span className="absolute top-2.5 left-2.5 bg-gradient-to-r from-[#C5A059] to-[#E5C98B] text-[#091E26] font-extrabold text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full shadow-sm">
                    ★ Recomendado
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute top-2.5 right-2.5 w-7 h-7 rounded-full flex items-center justify-center border-2 transition-all ${
                      getCurrentType() === "standard"
                        ? "bg-[#0F3D4C] border-[#E5C98B] text-[#E5C98B] opacity-100 scale-100 shadow-sm"
                        : "opacity-0 scale-75"
                    }`}
                  >
                    <Check className="w-4 h-4 stroke-[3]" />
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setStdLightboxOpen(true)
                    }}
                    className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#091E26]/75 hover:bg-[#091E26] text-white border border-white/30 hover:border-[#C5A059] text-[11px] font-bold backdrop-blur-sm transition-colors"
                  >
                    <ZoomIn className="w-3.5 h-3.5 text-[#E5C98B]" />
                    <span>Ver mesa completa</span>
                  </button>
                </div>

                <div className="p-4 flex flex-col gap-1 flex-1">
                  <span className="font-extrabold text-sm sm:text-[15px] text-[#091E26] leading-snug">
                    Café Padrão CorpFlats
                  </span>
                  <p className="text-[11.5px] text-[#5B6673] leading-relaxed">
                    {stdConfig?.description || "Café, Leite, Suco de laranja, Pão francês, Pão de queijo, Queijo mussarela, Presunto, Ovos mexidos, Manteiga, Bolo do dia e Fruta do dia."}
                  </p>
                </div>
              </div>

              {/* Opção 2: Personalizar Itens */}
              <div 
                role="button"
                tabIndex={0}
                onClick={() => {
                  setCurrentType("custom")
                  window.setTimeout(() => {
                    document.getElementById("menu-section")?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }, 60)
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setCurrentType("custom")
                    window.setTimeout(() => {
                      document.getElementById("menu-section")?.scrollIntoView({ behavior: "smooth", block: "start" })
                    }, 60)
                  }
                }}
                className={`group cursor-pointer rounded-[20px] border-[1.5px] bg-white overflow-hidden transition-all flex flex-col relative text-left ${
                  getCurrentType() === "custom"
                    ? "border-[#0F3D4C] ring-[3px] ring-[#C5A059]/30 shadow-lg shadow-[#091E26]/10"
                    : "border-[#E7E0D5] hover:border-[#C5A059]"
                }`}
              >
                <div className="grid grid-cols-4 gap-1 p-2.5 pb-0 bg-gradient-to-b from-[#F4EFE7] to-white">
                  {BREAKFAST_CUSTOM_MOSAIC_SLUGS.map((slug) => (
                    <div
                      key={slug}
                      className="aspect-[4/3] rounded-lg overflow-hidden border border-[#C5A059]/25 bg-[#F3EDE3]"
                    >
                      <BreakfastItemPicture
                        slug={slug}
                        alt=""
                        sizes="90px"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ))}
                </div>
                <span
                  aria-hidden="true"
                  className={`absolute top-2.5 right-2.5 w-7 h-7 rounded-full flex items-center justify-center border-2 transition-all ${
                    getCurrentType() === "custom"
                      ? "bg-[#0F3D4C] border-[#E5C98B] text-[#E5C98B] opacity-100 scale-100 shadow-sm"
                      : "opacity-0 scale-75"
                  }`}
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                </span>
                <div className="p-4 flex flex-col gap-1.5 flex-1 justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-sm sm:text-[15px] text-[#091E26] leading-snug">
                        Montar / Personalizar
                      </span>
                      <span className="shrink-0 whitespace-nowrap px-2.5 py-0.5 rounded-full bg-[#F4EFE7] text-[#0F3D4C] border border-[#E7E0D5] font-bold text-[10px]">
                        Sob Medida
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#5B6673] leading-relaxed">
                      Escolha individualmente as bebidas, pães, frios, ovos, bolos e frutas frescas.
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-[#0F3D4C] inline-flex items-center gap-1 pt-1">
                    <span>Ver cardápio visual com 23 itens</span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#C5A059]" />
                  </span>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* Bloco quando selecionado: Café Personalizado */}
        {!isWaitingFlatSelection && getCurrentType() === "custom" && (() => {
          const breadsCount = currentPref.breads.length
          const acompCount = currentPref.accompaniments.length
          const compCount = currentPref.complements.length
          const sweetsCount = currentPref.sweets.filter(s => s !== "Não quero nenhum desses").length

          return (
            <Card id="menu-section" className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-5">
              <div className="flex items-center gap-2.5 pb-1">
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center font-bold shrink-0">
                  <Utensils className="w-4 h-4" />
                </div>
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                    Seleção Sob Medida
                  </span>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                    Itens do Cardápio {guestCount > 1 && orderDistribution === "individual" ? `(${activeGuestTab}º Hóspede)` : ''}
                  </h3>
                </div>
              </div>

              <BreakfastCategoryJumpBar topOffsetClass="top-[57px] sm:top-[61px]" />

              {guestCount > 1 && orderDistribution === "individual" && (
                <div className="p-3.5 bg-[#FAF7F2] rounded-2xl border border-[#E7E0D5] space-y-1.5">
                  <Label className="text-xs font-bold text-[#091E26] flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#0F3D4C] shrink-0" />
                    Nome do {activeGuestTab}º Hóspede *
                  </Label>
                  <Input 
                    value={getCurrentGuestName()} 
                    onChange={e => setCurrentGuestName(e.target.value)} 
                    placeholder={activeGuestTab === 1 ? "Nome do titular" : `Nome do ${activeGuestTab}º hóspede`} 
                    required 
                    className="bg-white border-[#E7E0D5] text-[#091E26] placeholder:text-[#5B6673]/60 text-xs font-bold h-10 rounded-xl" 
                  />
                </div>
              )}

              {/* 1. Café (1 opção) */}
              <div id="cat-cafe" className="scroll-mt-32 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-sm font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <Coffee className="w-4 h-4 text-[#0F3D4C] shrink-0" /> Café
                  </Label>
                  <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/45">
                    Escolha 1
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_COFFEE_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.coffee === item.value}
                      onClick={() => updateCurrentPref({ coffee: item.value })}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => updateCurrentPref({ coffee: "Não quero café" })}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold border-[1.5px] transition-all text-left min-h-[42px] ${
                    currentPref.coffee === "Não quero café"
                      ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                      : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] text-[#5B6673]"
                  }`}
                >
                  {currentPref.coffee === "Não quero café" ? "✓ " : "○ "}Não quero café
                </button>
              </div>

              {/* 2. Outras Bebidas (1 opção) */}
              <div id="cat-bebidas" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-sm font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <Milk className="w-4 h-4 text-[#0F3D4C] shrink-0" /> Outras Bebidas
                  </Label>
                  <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/45">
                    Escolha 1
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_OTHER_BEVERAGE_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.otherBeverage === item.value}
                      onClick={() => updateCurrentPref({ otherBeverage: item.value })}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => updateCurrentPref({ otherBeverage: "Nenhuma outra bebida" })}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold border-[1.5px] transition-all text-left min-h-[42px] ${
                    currentPref.otherBeverage === "Nenhuma outra bebida"
                      ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                      : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] text-[#5B6673]"
                  }`}
                >
                  {currentPref.otherBeverage === "Nenhuma outra bebida" ? "✓ " : "○ "}Nenhuma outra bebida
                </button>
              </div>

              {/* 3. Pães (até 2 opções) */}
              <div id="cat-paes" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label className="text-sm font-extrabold text-[#091E26]">
                    Pães
                  </Label>
                  <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${
                    breadsCount >= 2
                      ? "bg-[#0F3D4C] text-[#E5C98B] border-[#0F3D4C]"
                      : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/45"
                  }`}>
                    {breadsCount}/2 selecionados
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_BREAD_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.breads.includes(item.value)}
                      limitDimmed={breadsCount >= 2}
                      onClick={() => toggleArrayItem("breads", item.value, 2)}
                    />
                  ))}
                </div>
              </div>

              {/* 4. Acompanhamentos (até 4 opções) */}
              <div id="cat-acomp" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label className="text-sm font-extrabold text-[#091E26]">
                    Acompanhamentos
                  </Label>
                  <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${
                    acompCount >= 4
                      ? "bg-[#0F3D4C] text-[#E5C98B] border-[#0F3D4C]"
                      : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/45"
                  }`}>
                    {acompCount}/4 selecionados
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_ACCOMPANIMENT_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.accompaniments.includes(item.value)}
                      limitDimmed={acompCount >= 4}
                      onClick={() => toggleArrayItem("accompaniments", item.value, 4)}
                    />
                  ))}
                </div>
              </div>

              {/* 5. Complementos (até 2 opções) */}
              <div id="cat-comp" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label className="text-sm font-extrabold text-[#091E26]">
                    Complementos
                  </Label>
                  <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${
                    compCount >= 2
                      ? "bg-[#0F3D4C] text-[#E5C98B] border-[#0F3D4C]"
                      : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/45"
                  }`}>
                    {compCount}/2 selecionados
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_COMPLEMENT_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.complements.includes(item.value)}
                      limitDimmed={compCount >= 2}
                      onClick={() => toggleArrayItem("complements", item.value, 2)}
                    />
                  ))}
                </div>
              </div>

              {/* 6. Doces e Biscoitos (até 2 opções) */}
              <div id="cat-doces" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label className="text-sm font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <Cookie className="w-4 h-4 text-[#0F3D4C] shrink-0" /> Doces e Biscoitos
                  </Label>
                  <span className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border ${
                    sweetsCount >= 2
                      ? "bg-[#0F3D4C] text-[#E5C98B] border-[#0F3D4C]"
                      : "bg-[#FAF7F2] text-[#0F3D4C] border-[#C5A059]/45"
                  }`}>
                    {sweetsCount}/2 selecionados
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_SWEET_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.sweets.includes(item.value)}
                      limitDimmed={sweetsCount >= 2}
                      onClick={() => toggleArrayItem("sweets", item.value, 2)}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => toggleArrayItem("sweets", "Não quero nenhum desses", 2)}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold border-[1.5px] transition-all text-left min-h-[42px] ${
                    currentPref.sweets.includes("Não quero nenhum desses")
                      ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                      : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] text-[#5B6673]"
                  }`}
                >
                  {currentPref.sweets.includes("Não quero nenhum desses") ? "✓ " : "○ "}Não quero nenhum desses
                </button>
              </div>

              {/* 7. Frutas (1 opção + Condicionais) */}
              <div id="cat-frutas" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-sm font-extrabold text-[#091E26] flex items-center gap-1.5">
                    <Apple className="w-4 h-4 text-[#0F3D4C] shrink-0" /> Frutas
                  </Label>
                  <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/45">
                    Escolha 1
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  {BREAKFAST_FRUIT_ITEMS.map(item => (
                    <BreakfastFoodCard
                      key={item.value}
                      item={item}
                      selected={currentPref.fruit === item.value}
                      onClick={() => updateCurrentPref({
                        fruit: item.value,
                        ...(item.value === "Salada de frutas" && !currentPref.fruitSaladOption ? { fruitSaladOption: "Salada pura" } : {})
                      })}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => updateCurrentPref({ fruit: "Nenhuma fruta" })}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold border-[1.5px] transition-all text-left min-h-[42px] ${
                    currentPref.fruit === "Nenhuma fruta"
                      ? "bg-[#0F3D4C] text-white border-[#0F3D4C] ring-2 ring-[#C5A059]/30"
                      : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] text-[#5B6673]"
                  }`}
                >
                  {currentPref.fruit === "Nenhuma fruta" ? "✓ " : "○ "}Nenhuma fruta
                </button>

                {/* Condicional Mamão: Deseja Mel? */}
                {currentPref.fruit === "Mamão" && (
                  <div className="p-3.5 bg-[#FAF7F2] border border-[#C5A059]/45 rounded-2xl space-y-2.5 animate-in fade-in">
                    <span className="text-xs font-extrabold text-[#091E26] block">Deseja mel no Mamão?</span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => updateCurrentPref({ fruitHoney: true })}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold border-[1.5px] transition-all min-h-[40px] ${
                          currentPref.fruitHoney 
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs" 
                            : "bg-white border-[#E7E0D5] text-[#1E293B] hover:border-[#C5A059]"
                        }`}
                      >
                        {currentPref.fruitHoney ? "✓ " : ""}Sim, com mel
                      </button>
                      <button
                        type="button"
                        onClick={() => updateCurrentPref({ fruitHoney: false })}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold border-[1.5px] transition-all min-h-[40px] ${
                          !currentPref.fruitHoney 
                            ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs" 
                            : "bg-white border-[#E7E0D5] text-[#1E293B] hover:border-[#C5A059]"
                        }`}
                      >
                        {!currentPref.fruitHoney ? "✓ " : ""}Sem mel
                      </button>
                    </div>
                  </div>
                )}

                {/* Condicional Salada de Frutas: Opções */}
                {currentPref.fruit === "Salada de frutas" && (
                  <div className="p-3.5 bg-[#FAF7F2] border border-[#C5A059]/45 rounded-2xl space-y-2.5 animate-in fade-in">
                    <span className="text-xs font-extrabold text-[#091E26] block">Acompanhamento da Salada de Frutas:</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        { id: "Salada pura", label: "Pura" },
                        { id: "Mel", label: "Com Mel" },
                        { id: "Leite condensado", label: "Com Leite Condensado" }
                      ].map(item => {
                        const isSelected = (currentPref.fruitSaladOption || "Salada pura") === item.id
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => updateCurrentPref({ fruitSaladOption: item.id })}
                            className={`p-2.5 rounded-xl text-xs font-bold border-[1.5px] whitespace-normal leading-snug transition-all flex items-center justify-center gap-1.5 min-h-[40px] ${
                              isSelected 
                                ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs" 
                                : "bg-white border-[#E7E0D5] text-[#1E293B] hover:border-[#C5A059]"
                            }`}
                          >
                            <span>{isSelected ? "✓ " : ""}{item.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* 8. Açúcar ou Adoçante */}
              <div id="cat-adocante" className="cf-breakfast-deferred-cat scroll-mt-32 space-y-3 pt-5 border-t border-[#EFEAE2]">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-sm font-extrabold text-[#091E26]">Açúcar ou Adoçante</Label>
                  <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/45">
                    Escolha 1
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {BREAKFAST_SWEETENER_OPTIONS.map(opt => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => updateCurrentPref({ sweetener: opt })}
                      className={`p-3 rounded-xl text-xs font-bold border-[1.5px] transition-all text-center whitespace-normal leading-snug break-words min-h-[42px] ${
                        currentPref.sweetener === opt
                          ? "bg-[#0F3D4C] text-white border-[#0F3D4C] shadow-xs ring-2 ring-[#C5A059]/30 font-bold"
                          : "bg-[#FAF7F2] hover:bg-white border-[#E7E0D5] hover:border-[#C5A059] text-[#1E293B]"
                      }`}
                    >
                      {currentPref.sweetener === opt ? "✓ " : ""}{opt}
                    </button>
                  ))}
                </div>
              </div>
            </Card>
          )
        })()}

        {/* Card Horário de Entrega (Agrupado por Hora — Zero Scroll Interno) */}
        {!isWaitingFlatSelection && (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#FAF7F2] text-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center font-bold shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[#8C6D32]">
                    Agendamento
                  </span>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#091E26]">
                    Horário de Entrega
                  </h3>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0F3D4C]/[0.07] border border-[#C5A059]/45 text-[#0F3D4C] font-extrabold text-xs">
                <Check className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>{deliveryTime}</span>
              </span>
            </div>

            <BreakfastHourSlotPicker
              availableSlots={availableSlots}
              deliveryTime={deliveryTime}
              loadingSlots={loadingSlots}
              onSelectTime={setDeliveryTime}
            />
          </Card>
        )}

        {/* Card Observações Gerais */}
        {!isWaitingFlatSelection && (
          <Card className="bg-white border border-[#E7E0D5] rounded-[22px] p-4 sm:p-6 shadow-sm shadow-[#091E26]/5 space-y-2.5">
            <Label className="text-xs font-extrabold text-[#091E26] block">
              Observações <span className="font-normal text-[#5B6673]">(Opcional)</span>
            </Label>
            <Textarea 
              value={notes} 
              onChange={e => setNotes(e.target.value)} 
              placeholder="Alguma restrição alimentar ou observação?" 
              className="bg-[#FAF7F2] focus:bg-white border-[#E7E0D5] text-xs font-medium text-[#091E26] placeholder:text-[#5B6673]/70 resize-none h-20 rounded-xl focus-visible:ring-[#0F3D4C]" 
            />
          </Card>
        )}

        {/* Card Aviso de Louças & Porcelanas + Recolhimento a partir das 10:00 */}
        {!isWaitingFlatSelection && (() => {
          const isDndActiveForSelectedDate =
            typeof (currentDayInfo as any)?.isDndActiveForDate === "boolean"
              ? Boolean((currentDayInfo as any).isDndActiveForDate)
              : Boolean(reservationData?.anserveDnd?.active && reservationData?.anserveDnd?.mode === "stay")

          if (isDndActiveForSelectedDate) {
            return (
              <Card className="bg-rose-50/90 border border-rose-200 rounded-[20px] p-4 sm:p-5 shadow-2xs flex items-start gap-3">
                <BellOff className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <div className="text-rose-950 font-extrabold text-xs uppercase tracking-wider">
                    🔕 Modo Não Perturbe Ativo — Louças do Café
                  </div>
                  <p className="text-xs text-rose-900/90 leading-relaxed font-medium">
                    Seu café da manhã será entregue normalmente no horário escolhido, porém{" "}
                    <strong>as louças e bandejas não serão recolhidas</strong> enquanto o Modo Não Perturbe estiver ativo. Mantenha-as dentro do apartamento (não entregue no restaurante do prédio nem deixe no corredor).
                  </p>
                </div>
              </Card>
            )
          }

          return (
            <Card className="bg-gradient-to-br from-[#0F3D4C]/[0.05] to-[#C5A059]/[0.08] border border-[#C5A059]/45 rounded-[20px] p-4 sm:p-5 shadow-2xs flex items-start gap-3">
              <Clock className="w-4 h-4 text-[#C5A059] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <div className="text-[#091E26] font-extrabold text-xs uppercase tracking-wider">
                  Recolhimento das Louças (a partir das 10:00)
                </div>
                <p className="text-xs text-[#1E293B] leading-relaxed font-medium">
                  A partir das <strong>10:00 em diante</strong>, nossa equipe passará para recolher as louças, garrafas e bandejas do café da manhã.{" "}
                  <strong>Caso não queira que algum alimento ou bebida seja recolhido, guarde-o dentro do frigobar</strong> — o que permanecer sobre a mesa/bandeja será recolhido.
                </p>
                <p className="text-[11px] text-[#5B6673] leading-relaxed">
                  Ao finalizar, mantenha todas as louças dentro do apartamento (não entregue no restaurante do prédio nem deixe no corredor).
                </p>
              </div>
            </Card>
          )
        })()}
      </main>

      {/* ── Barra Fixa Discreta no Rodapé (Resumo Vivo + Botão de Envio Consolidado) ── */}
      {!isWaitingFlatSelection && (
        <div className="fixed bottom-0 inset-x-0 z-40 bg-white/94 backdrop-blur-md border-t border-[#E7E0D5] shadow-[0_-8px_28px_rgba(9,30,38,0.08)] px-3.5 sm:px-6 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))]">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="block font-extrabold text-xs sm:text-sm text-[#091E26] truncate">
                {formatDateDisplay(deliveryDate)} às {deliveryTime}
              </span>
              <span className="block text-[11px] text-[#5B6673] truncate">
                {roomNumber ? `Flat ${roomNumber} • ` : ""}
                {summaryModeLabel}
              </span>
            </div>

            <Button 
              type="button" 
              onClick={handleSubmitOrder}
              disabled={submitting || Boolean(loadedFromReservation && currentDayInfo && !currentDayInfo.isOpen)}
              className="bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] hover:brightness-110 text-white border border-[#C5A059]/55 font-extrabold text-xs sm:text-sm h-11 sm:h-12 px-4 sm:px-6 rounded-xl shadow-lg shadow-[#091E26]/20 gap-2 tracking-wide transition-all shrink-0"
            >
              {submitting ? (
                <span>{currentDayInfo?.status === "scheduled" ? "Salvando..." : "Agendando..."}</span>
              ) : currentDayInfo?.status === "scheduled" ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  <span>Salvar Alterações</span>
                </>
              ) : (
                <>
                  <Coffee className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  <span>Confirmar Pedido</span>
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* ── Footer Corporativo / Hospitalidade ────────────────────────── */}
      <footer className="bg-white border-t border-[#E7E0D5] py-6 pb-24 px-4 text-center text-xs text-[#5B6673] space-y-2 mt-auto">
        <div className="flex items-center justify-center gap-2 font-bold text-sm text-[#091E26]" translate="no">
          <CorpFlatsIcon className="w-6 h-6" />
          <CorpFlatsWordmark className="text-xs text-[#0F3D4C]" />
          <span className="text-[#D6CCBD]">•</span>
          <span className="text-[#5B6673] font-semibold text-xs">Room Service</span>
        </div>
        <div>
          <a
            href="https://corpflats.com.br/?utm_source=guest_breakfast&utm_medium=portal_footer&utm_campaign=ota_to_direct"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F3D4C] hover:underline"
          >
            <span>✨ Próxima estadia com Menor Preço + 5% OFF no PIX em corpflats.com.br</span>
          </a>
        </div>
        <p className="text-[10px] text-[#5B6673]/80">
          © {new Date().getFullYear()} {brandName}. Todos os direitos reservados.
        </p>
      </footer>

      <BreakfastStandardLightbox
        open={stdLightboxOpen}
        onClose={() => setStdLightboxOpen(false)}
        description={stdConfig?.description}
      />
    </div>
  )
}
