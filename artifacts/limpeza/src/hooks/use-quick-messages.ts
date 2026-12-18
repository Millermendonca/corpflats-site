import { useState, useEffect, useCallback } from "react"
import { format, parseISO, differenceInDays } from "date-fns"
import { useToast } from "@/hooks/use-toast"
import { getCheckinUrl } from "@/lib/checkin-url"
import { formatEmailList } from "@/lib/email-utils"
import { resolveReservationCardPricing, sanitizeCardDiscountLabelsInText } from "@/lib/card-pricing"

export interface ButtonAction {
  id: string
  type: "URL" | "CALL" | "REPLY"
  label: string
  url?: string
  phone?: string
}

export interface WhatsAppQuickMessage {
  id: string
  title: string
  shortLabel: string
  icon: string
  description?: string
  category?: string
  enabled: boolean
  recipientTarget?: "guest" | "requester" | "both"
  message: string
  footer?: string
  buttons?: ButtonAction[]
  hasAttachment?: boolean
  documentUrl?: string
  documentName?: string
  documentCaption?: string
}

export interface ReservationCompanion {
  key: string
  index: number
  type: string
  name: string
  firstName: string
  phone: string
  cleanDigits: string
  email?: string
}

export interface ReservationRecipients {
  guest: {
    name: string
    firstName: string
    phone: string
    cleanDigits: string
    email?: string
  }
  companions: ReservationCompanion[]
  requester: {
    name: string
    firstName: string
    phone: string
    cleanDigits: string
    email?: string
    type: "guest" | "other_person" | "company"
    company: string
    hasOwnPhone?: boolean
    hasOwnEmail?: boolean
    hasOwnContact?: boolean
    isDifferentFromGuest: boolean
  }
}

export function cleanWhatsAppPhone(rawPhone?: string | null): string {
  if (!rawPhone) return ""
  const str = String(rawPhone).trim()
  const hasExplicitPlus = str.startsWith("+")
  let digits = str.replace(/\D/g, "")
  if (!digits) return ""

  const hadInternationalDoubleZero = digits.startsWith("00")
  while (digits.startsWith("0")) {
    digits = digits.substring(1)
  }
  if (!digits) return ""

  // Auto-correção de número EUA/Canadá (+1) de 11 dígitos que recebeu prefixo "55" indevidamente (ex: 5518323619294 -> 18323619294)
  if (digits.length === 13 && digits.startsWith("551") && digits[4] !== "9") {
    digits = digits.substring(2)
  }

  // Se o número veio explicitamente com '+' ou '00' internacional e não começa com 55, preserva o DDI estrangeiro
  if ((hasExplicitPlus || hadInternationalDoubleZero) && !digits.startsWith("55")) {
    return digits
  }

  // Se tem 10 dígitos (DDD [1-9][1-9] + 8 dígitos no Brasil), adiciona 55
  if (digits.length === 10 && /^[1-9][1-9]\d{8}$/.test(digits)) {
    return "55" + digits
  }

  // Se tem 11 dígitos: no Brasil é obrigatoriamente DDD ([1-9][1-9]) + 9º dígito ('9') + 8 dígitos
  if (digits.length === 11 && /^[1-9][1-9]9\d{8}$/.test(digits)) {
    return "55" + digits
  }

  return digits
}

export function isPureBillingQuickMessage(qm?: Partial<WhatsAppQuickMessage> | null): boolean {
  if (!qm) return false
  const id = String(qm.id || "").toLowerCase()
  const cat = String(qm.category || "").toLowerCase()
  return (
    id === "qm_payment_pending" ||
    id === "qm_payment_confirmed" ||
    id === "tpl_pre_reserva" ||
    id === "tpl_payment_pending" ||
    id === "tpl_additional_daily_pending" ||
    cat === "financeiro"
  )
}

function normalizeRecipientEmailString(raw?: string | null): string {
  const trimmed = String(raw || "").trim()
  if (!trimmed) return ""
  return formatEmailList(trimmed) || trimmed.toLowerCase()
}

export function getReservationRecipients(resItem: any, companies: any[] = []): ReservationRecipients {
  const guestName = (resItem?.guestName || resItem?.guests?.[0]?.name || "Hóspede").trim()
  const guestFirstName = guestName.split(" ")[0] || guestName
  const rawGuestPhone = resItem?.guestPhone || resItem?.guests?.[0]?.phone || ""
  const cleanGuestDigits = String(rawGuestPhone).replace(/\D/g, "")
  const guestEmail = normalizeRecipientEmailString(resItem?.guestEmail || resItem?.guests?.[0]?.email)

  let requesterName = ""
  let requesterPhone = ""
  let requesterEmail = ""
  let rawReqType = String(resItem?.requesterType || "guest")
  if (rawReqType === "agency_b2b" || rawReqType === "agency") rawReqType = "company"
  if (rawReqType === "third_party") rawReqType = "other_person"
  let requesterType: "guest" | "other_person" | "company" = (
    rawReqType === "other_person" || rawReqType === "company" ? rawReqType : "guest"
  )
  const isB2bOrAgency = Boolean(
    resItem?.agencyId ||
    resItem?.agencyName ||
    resItem?.agencyTradeName ||
    String(resItem?.channel || "").toLowerCase() === "b2b" ||
    resItem?.requesterType === "agency" ||
    resItem?.requesterType === "agency_b2b"
  )
  if (requesterType === "guest") {
    if (isB2bOrAgency || resItem?.companyId || resItem?.companyName) {
      requesterType = "company"
    } else if (
      (resItem?.requesterInfo &&
        (resItem.requesterInfo.name || resItem.requesterInfo.phone || resItem.requesterInfo.email)) ||
      resItem?.requesterName ||
      resItem?.requesterPhone ||
      resItem?.requesterEmail
    ) {
      requesterType = "other_person"
    }
  }
  let requesterCompany = ""

  if (requesterType === "other_person") {
    requesterName = (resItem?.requesterInfo?.name || resItem?.requesterName || "").trim()
    requesterPhone = (resItem?.requesterInfo?.phone || resItem?.requesterPhone || "").trim()
    requesterEmail = normalizeRecipientEmailString(resItem?.requesterInfo?.email || resItem?.requesterEmail)
  } else if (requesterType === "company") {
    if (isB2bOrAgency) {
      const rawAgent = String(resItem?.agencyAgentName || "").trim()
      const validAgent = rawAgent && !/^webservice$/i.test(rawAgent) ? rawAgent : ""
      const rawReqInfo = String(resItem?.requesterInfo?.name || resItem?.requesterName || "").trim()
      const validReqInfo = rawReqInfo && !/^webservice$/i.test(rawReqInfo) ? rawReqInfo : ""
      requesterCompany = (resItem?.agencyTradeName || resItem?.agencyName || resItem?.companyName || "Agência B2B").trim()
      requesterName = (validAgent || validReqInfo || requesterCompany || "Agência B2B").trim()
      requesterPhone = (resItem?.agencyAgentPhone || resItem?.requesterInfo?.phone || resItem?.requesterPhone || "").trim()
      requesterEmail = normalizeRecipientEmailString(resItem?.agencyAgentEmail || resItem?.requesterInfo?.email || resItem?.requesterEmail)
    } else {
      requesterCompany = resItem?.companyName || ""
      let companyObj = null
      if (resItem.companyId && companies.length > 0) {
        companyObj = companies.find(c => String(c.id) === String(resItem.companyId))
      }
      if (!companyObj && resItem.companyName && companies.length > 0) {
        companyObj = companies.find(c => 
          c.tradeName?.toLowerCase() === resItem.companyName?.toLowerCase() ||
          c.corporateName?.toLowerCase() === resItem.companyName?.toLowerCase()
        )
      }
      const explicitReqName = (resItem?.requesterInfo?.name || resItem?.requesterName || "").trim()
      const explicitReqPhone = (resItem?.requesterInfo?.phone || resItem?.requesterPhone || "").trim()
      const explicitReqEmail = normalizeRecipientEmailString(resItem?.requesterInfo?.email || resItem?.requesterEmail)
      if (companyObj) {
        requesterName = (explicitReqName || companyObj.contactPerson || companyObj.tradeName || resItem.companyName || "Solicitante Corporativo").trim()
        requesterPhone = (explicitReqPhone || companyObj.phone || "").trim()
        const companyEmailRaw =
          String(companyObj.email || "").trim() ||
          String(companyObj.financialEmail || "").trim() ||
          String(companyObj.emailFinanceiro || "").trim()
        requesterEmail = explicitReqEmail || normalizeRecipientEmailString(companyEmailRaw)
        requesterCompany = companyObj.tradeName || companyObj.corporateName || requesterCompany
      } else {
        requesterName = (explicitReqName || resItem.companyName || "Solicitante Corporativo").trim()
        requesterPhone = explicitReqPhone
        requesterEmail = explicitReqEmail
      }
    }
  }

  const requesterHasOwnPhone = Boolean(requesterPhone)
  const requesterHasOwnEmail = Boolean(requesterEmail)
  const requesterHasOwnContact = requesterHasOwnPhone || requesterHasOwnEmail

  if (!requesterName) {
    requesterName = guestName
  }
  if (!requesterHasOwnContact) {
    if (!requesterPhone) {
      requesterPhone = rawGuestPhone
    }
    if (!requesterEmail) {
      requesterEmail = guestEmail
    }
  }

  const requesterFirstName = requesterName.split(" ")[0] || requesterName
  const cleanRequesterDigits = String(requesterPhone).replace(/\D/g, "")
  const isDifferentFromGuest = Boolean(
    (cleanRequesterDigits && cleanGuestDigits && cleanRequesterDigits !== cleanGuestDigits) ||
    (requesterEmail && guestEmail && requesterEmail !== guestEmail) ||
    (requesterType !== "guest" && requesterHasOwnContact) ||
    (requesterType !== "guest" && requesterName && requesterName.toLowerCase() !== guestName.toLowerCase())
  )

  const companions: ReservationCompanion[] = []
  if (Array.isArray(resItem?.guests)) {
    resItem.guests.forEach((g: any, idx: number) => {
      if (!g || idx === 0) return
      const guestIndex = Number(g.index) > 1 ? Number(g.index) : idx + 1
      const rawP = String(g.phone || g.whatsapp || "").trim()
      const digits = rawP.replace(/\D/g, "")
      const email = normalizeRecipientEmailString(g.email)
      if (!digits && !email) return
      const rawName = String(g.name || "").trim()
      const isPlaceholder = !rawName || /^h[óo]spede\s*\d*$/i.test(rawName)
      const name = isPlaceholder ? `Acompanhante ${guestIndex}` : rawName
      const firstName = name.split(" ")[0] || name
      companions.push({
        key: `guest_${guestIndex}`,
        index: guestIndex,
        type: `guest_${guestIndex}`,
        name,
        firstName,
        phone: rawP,
        cleanDigits: digits,
        email,
      })
    })
  }

  return {
    guest: {
      name: guestName,
      firstName: guestFirstName,
      phone: rawGuestPhone,
      cleanDigits: cleanGuestDigits,
      email: guestEmail
    },
    companions,
    requester: {
      name: requesterName,
      firstName: requesterFirstName,
      phone: requesterPhone,
      cleanDigits: cleanRequesterDigits,
      email: requesterEmail,
      type: requesterType,
      company: requesterCompany,
      hasOwnPhone: requesterHasOwnPhone,
      hasOwnEmail: requesterHasOwnEmail,
      hasOwnContact: requesterHasOwnContact,
      isDifferentFromGuest
    }
  }
}

export function resolveReservationGuestCount(resItem: any): number {
  if (!resItem || typeof resItem !== "object") return 1
  const explicit =
    Number(resItem.guestCount) ||
    Number(resItem.guestsCount) ||
    Number(resItem.numGuests) ||
    Number(resItem.adults) ||
    0
  const fromArray = Array.isArray(resItem.guests) ? resItem.guests.filter(Boolean).length : 0
  const count = explicit > 0 ? explicit : (fromArray > 0 ? fromArray : 1)
  return Math.max(1, Math.round(count))
}

export function formatReservationChannelLabel(reservationOrChannel: any): string {
  const isObj = reservationOrChannel && typeof reservationOrChannel === "object"
  const rawChannel = isObj
    ? String(reservationOrChannel.channel || reservationOrChannel.source || reservationOrChannel.origin || "").trim()
    : String(reservationOrChannel || "").trim()

  if (
    isObj &&
    (reservationOrChannel.agencyId ||
      reservationOrChannel.b2bReservationNumber ||
      reservationOrChannel.b2bLocatorRloc ||
      reservationOrChannel.requesterType === "agency" ||
      reservationOrChannel.requesterType === "agency_b2b" ||
      String(rawChannel).toLowerCase() === "b2b")
  ) {
    return "B2B / Corporativo"
  }

  const lower = rawChannel.toLowerCase()
  if (!lower || lower === "site" || lower === "site_direto" || lower === "website" || lower === "motor" || lower === "corpflats" || lower === "site_proprio" || lower === "site próprio") {
    return "Site CorpFlats"
  }
  if (lower === "whatsapp" || lower === "direta" || lower === "direct" || lower === "zapi" || lower === "whats") {
    return "WhatsApp"
  }
  if (lower.includes("booking")) return "Booking.com"
  if (lower.includes("airbnb")) return "Airbnb"
  if (lower === "b2b" || lower.includes("corporat") || lower.includes("agencia") || lower.includes("agência")) {
    return "B2B / Corporativo"
  }
  if (lower.includes("expedia")) return "Expedia"
  if (lower.includes("decolar")) return "Decolar"
  if (lower === "balcao" || lower === "balcão" || lower === "recepcao" || lower === "recepção" || lower === "walkin" || lower === "walk-in") {
    return "Recepção / Balcão"
  }
  if (lower === "outros" || lower === "other") return "Outros"
  return rawChannel
}

export const DEFAULT_QUICK_MESSAGES: WhatsAppQuickMessage[] = [
  {
    id: "qm_payment_pending",
    title: "Cobrança / Link Pagamento",
    shortLabel: "Cobrança",
    icon: "💳",
    description: "Link para pagamento via PIX ou Cartão de Crédito.",
    category: "Financeiro",
    recipientTarget: "requester",
    enabled: true,
    message: `Olá, *{{primeiro_nome}}*! ⏳
Sua reserva *{{numero_reserva}}* (*Flat {{quarto}}* • *{{data_checkin}} a {{data_checkout}}*) está *Aguardando Pagamento*.

💰 *Valores:*
• PIX (-5%): *{{valor_pix}}*
• Cartão de Crédito: *{{valor_cartao}}*

Use os botões abaixo para pagar ou copiar o PIX:`,
    footer: "CorpFlats • Pagamento Seguro",
    buttons: [
      { id: "btn_pagar", type: "URL", label: "💳 Ver Reserva & Pagar", url: "{{link_portal_hospede}}" },
      { id: "btn_pix", type: "COPY", label: "📋 Copiar Código PIX", url: "{{link_copiar_pix}}" }
    ]
  },
  {
    id: "qm_payment_confirmed",
    title: "Confirmação de Pagamento",
    shortLabel: "Pgto Confirmado",
    icon: "✅",
    description: "Confirmação de pagamento recebido e reserva garantida.",
    category: "Financeiro",
    recipientTarget: "requester",
    enabled: true,
    message: `Olá, *{{primeiro_nome_destinatario}}*! 💚🎉
Confirmamos o recebimento do pagamento da sua reserva no *{{nome_hotel}}*!

Sua estadia agora está *100% Confirmada & Garantida*!

📋 *Resumo da Reserva:*
• Código: *{{numero_reserva}}*
• Acomodação: *Flat {{quarto}}*
• Período: *{{data_checkin}} a {{data_checkout}}*
• Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • *{{tipo_cama}}*
• Canal da Reserva: *{{canal_reserva}}*
• Valor Pago: *{{valor_pago}}*

Você pode acompanhar todos os detalhes e fazer o Pré-Check-in Digital pelo link:
{{link_portal_hospede}}`,
    footer: "CorpFlats • Reserva Confirmada",
    buttons: [
      { id: "btn_chk", type: "URL", label: "📝 Fazer Check-in Online", url: "{{link_checkin_digital}}" },
      { id: "btn_portal", type: "URL", label: "🏨 Ver Reserva", url: "{{link_portal_hospede}}" }
    ]
  },
  {
    id: "qm_summary_checkin",
    title: "Enviar Resumo + Check-in",
    shortLabel: "Check-in",
    icon: "📝",
    description: "Resumo da estadia e link para Pré-Check-in Digital.",
    category: "Recepção",
    recipientTarget: "guest",
    enabled: true,
    message: `Olá, *{{primeiro_nome}}*! 🌟
Aqui está o resumo da sua estadia confirmada no *{{nome_hotel}}*:

🏨 *Flat {{quarto}}*
📅 Entrada: *{{data_checkin}}* a partir das *{{horario_checkin}}*
📅 Saída: *{{data_checkout}}* até às *{{horario_checkout}}*
👥 Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • 🛏️ *{{tipo_cama}}*
📌 Canal da Reserva: *{{canal_reserva}}*

Para agilizar sua entrada na portaria sem filas, preencha o *Pré-Check-in Digital*:
{{link_checkin_digital}}`,
    footer: "CorpFlats • Soho Residence",
    buttons: [
      { id: "btn_chk", type: "URL", label: "📝 Fazer Check-in Online", url: "{{link_checkin_digital}}" },
      { id: "btn_portal", type: "URL", label: "🏨 Ver Reserva", url: "{{link_portal_hospede}}" }
    ]
  },
  {
    id: "qm_breakfast",
    title: "Link do Café",
    shortLabel: "Link do Café",
    icon: "🥐",
    description: "Cardápio e montagem da bandeja de café no quarto.",
    category: "Serviços",
    recipientTarget: "guest",
    enabled: true,
    message: `Olá, *{{primeiro_nome}}*! ☕🥐
Para agendar o café da manhã no *Flat {{quarto}}*, você pode montar a sua bandeja diretamente pelo link abaixo:

{{link_cafe_manha}}

_(Lembrando: nosso café da manhã é servido exclusivamente com entrega no seu flat, não servido no restaurante do condomínio)._

Escolha seus itens favoritos e o horário desejado!`,
    footer: "CorpFlats • Café no Flat",
    buttons: [
      { id: "btn_cafe", type: "URL", label: "🥐 Escolher Itens do Café", url: "{{link_cafe_manha}}" },
      { id: "btn_portal", type: "URL", label: "🏨 Ver Reserva", url: "{{link_portal_hospede}}" }
    ]
  },
  {
    id: "qm_access_wifi",
    title: "Acesso & Wi-Fi",
    shortLabel: "Acesso & Wi-Fi",
    icon: "📍",
    description: "Instruções de portaria, localização e senha da rede Wi-Fi.",
    category: "Recepção",
    recipientTarget: "guest",
    enabled: true,
    message: `Olá, *{{primeiro_nome}}*! 🔑📶
Seguem as instruções de chegada e acesso ao *{{nome_hotel}}*:

📍 *Endereço:* {{endereco_hotel}}
🗺️ *Localização no Maps:* {{link_maps}}
🚪 *Portaria:* 24 horas (basta se identificar com seu nome e Flat {{quarto}})

📶 *Wi-Fi do Flat:*
• Rede: *{{wifi_rede}}*
• Senha: *{{wifi_senha}}*

Desejamos uma ótima estadia! Se precisar de algo, estamos à disposição.`,
    footer: "CorpFlats • Hospedagem Inteligente",
    buttons: [
      { id: "btn_maps", type: "URL", label: "📍 Ver no Google Maps", url: "{{link_maps}}" },
      { id: "btn_portal", type: "URL", label: "🏨 Central do Hóspede", url: "{{link_portal_hospede}}" }
    ]
  },
  {
    id: "qm_checkout_reminder",
    title: "Lembrete Check-out",
    shortLabel: "Check-out",
    icon: "🚪",
    description: "Instruções e lembrete do horário limite de saída.",
    category: "Saída",
    recipientTarget: "guest",
    enabled: true,
    message: `Bom dia, *{{primeiro_nome}}*! ☀️

Esperamos que sua estadia no *Flat {{quarto}}* tenha sido excelente! Lembramos que hoje seu check-out é até às *{{horario_checkout}}*.

⚠️🔑 *ATENÇÃO — CARTÃO DE ACESSO:*
Na saída, *entregue o cartão na RECEPÇÃO* — *NÃO deixe o cartão dentro do flat!*

Antes de sair, pedimos também a gentileza de:
• Conferir seus pertences e carregadores;
• Desligar luzes e ar-condicionado.

🚪 *Quando desocupar o flat, clique no botão abaixo para informar seu check-out ou nos informe por aqui mesmo!* Caso precise estender o horário ou a estadia, é só nos chamar por aqui para verificar disponibilidade e valores.`,
    footer: "CorpFlats • Agradecemos a visita",
    buttons: [
      { id: "btn_out", type: "URL", label: "🚪 Informar Check-out", url: "{{link_checkout}}" }
    ]
  },
  {
    id: "qm_review_request",
    title: "Avaliação Google",
    shortLabel: "Avaliação",
    icon: "⭐",
    description: "Pedido de avaliação 5 estrelas no Google Maps.",
    category: "Pós-Estadia",
    recipientTarget: "guest",
    enabled: true,
    message: `Olá, *{{primeiro_nome}}*! ⭐
Esperamos que sua experiência no *{{nome_hotel}}* tenha sido fantástica!

Poderia nos dedicar 30 segundos deixando sua avaliação 5 estrelas no Google? Muito obrigado e até a próxima! 🙏

{{link_avaliacao_google}}`,
    footer: "",
    buttons: []
  },
  {
    id: "qm_guest_manual",
    title: "Guia / Manual do Hóspede (PDF)",
    shortLabel: "Guia / Manual",
    icon: "📖",
    description: "Manual com regras do flat, Wi-Fi, lazer, dicas da cidade e anexo PDF.",
    category: "Estadia",
    recipientTarget: "guest",
    enabled: true,
    hasAttachment: true,
    documentUrl: "/api/storage/files/documents/Manual_do_Hospede_CorpFlats.pdf",
    documentName: "Manual_do_Hospede_CorpFlats.pdf",
    documentCaption: "Segue o Manual e Guia Completo do Hóspede em PDF para sua estadia! 📖✨",
    message: `Olá, *{{primeiro_nome}}*! 📖✨
Preparamos um *Manual e Guia do Hóspede Completo* com tudo o que você precisa saber sobre o seu *Flat {{quarto}}* e as facilidades do condomínio:

📶 Conexão e Senha do Wi-Fi
🏊‍♂️ Horários da Piscina e Sauna
🚗 Estacionamento e Portaria
🏖️ Dicas de praias e melhores restaurantes da região

Segue o PDF oficial anexo logo abaixo. Você também pode consultar o guia online a qualquer momento:
{{link_guia_hospede}}

Desejamos uma estadia memorável!`,
    footer: "CorpFlats • Guia do Hóspede",
    buttons: [
      { id: "btn_guia", type: "URL", label: "📖 Abrir Guia Digital", url: "{{link_guia_hospede}}" },
      { id: "btn_portal", type: "URL", label: "🏨 Minha Reserva", url: "{{link_portal_hospede}}" },
      { id: "btn_adm", type: "CALL", label: "📞 Recepção / Adm", phone: "5522997124021" }
    ]
  }
]

const STORAGE_KEY = "gfm_whatsapp_quick_messages_v1"

function formatDateSafe(val: any, pattern = "dd/MM/yyyy") {
  if (!val) return ""
  try {
    if (typeof val === "string" && val.includes("T")) {
      return format(parseISO(val), pattern)
    }
    if (typeof val === "string" && val.match(/^\d{4}-\d{2}-\d{2}$/)) {
      return format(parseISO(val), pattern)
    }
    const d = new Date(val)
    if (!isNaN(d.getTime())) return format(d, pattern)
  } catch {}
  return String(val)
}

export function renderQuickMessage(
  templateText: string, 
  resItem: any, 
  appOrigin?: string,
  targetRecipient: "guest" | "requester" | string = "guest",
  companies: any[] = []
): string {
  if (!templateText) return ""
  if (!resItem) return templateText

  const origin = appOrigin || (typeof window !== "undefined" ? window.location.origin : "https://corpflats.com.br")

  const recipients = getReservationRecipients(resItem, companies)
  const guest = recipients.guest
  const requester = recipients.requester

  const compMatch = /^(?:guest|companion)_(\d+)$/.exec(String(targetRecipient || ""))
  const companion = compMatch
    ? recipients.companions.find(
        c =>
          c.key === targetRecipient ||
          c.index === (String(targetRecipient).startsWith("companion_") ? Number(compMatch[1]) + 1 : Number(compMatch[1]))
      )
    : null
  const recipientGuestIndex = companion ? companion.index : 1

  const recipientIsRequester = targetRecipient === "requester"
  const isB2b = String(resItem.channel || "").toLowerCase() === "b2b" || Boolean(resItem.agencyId || resItem.b2bReservationNumber || resItem.b2bLocatorRloc)
  const hideFinancialForGuest = Boolean((isB2b || requester.isDifferentFromGuest || resItem.nfHideFromGuest || resItem.hideFinancialForGuest) && !recipientIsRequester)
  const primaryRecipientName = companion ? companion.name : (recipientIsRequester ? requester.name : guest.name)
  const primaryRecipientFirstName = companion ? companion.firstName : (recipientIsRequester ? requester.firstName : guest.firstName)
  const primaryRecipientPhone = companion ? companion.phone : (recipientIsRequester ? requester.phone : guest.phone)

  const guestName = companion ? companion.name : guest.name
  const firstName = primaryRecipientFirstName
  const phone = companion ? companion.phone : guest.phone
  const flatNumber = String(resItem.flatNumber || resItem.flat?.number || "Flat")
  const resCode = String(resItem.code || resItem.reservationCode || `RES-${flatNumber}-${resItem.id || "001"}`)

  const checkinBr = formatDateSafe(resItem.checkinDate, "dd/MM/yyyy")
  const checkoutBr = formatDateSafe(resItem.checkoutDate, "dd/MM/yyyy")
  const checkinTime = resItem.checkinTime || "14:00"
  const checkoutTime = resItem.checkoutTime || "12:00"

  let totalNights = 1
  try {
    if (resItem.checkinDate && resItem.checkoutDate) {
      const d1 = parseISO(String(resItem.checkinDate).substring(0, 10))
      const d2 = parseISO(String(resItem.checkoutDate).substring(0, 10))
      const diff = differenceInDays(d2, d1)
      if (diff > 0) totalNights = diff
    }
  } catch {}

  const guestCount = resolveReservationGuestCount(resItem)
  const ratesSum = Array.isArray(resItem.dailyRates) && resItem.dailyRates.length > 0
    ? resItem.dailyRates.reduce((acc: number, d: any) => acc + (Number(d?.rate ?? d?.amount) || 0), 0)
    : 0
  const chargesSum = Array.isArray(resItem.charges) && resItem.charges.length > 0
    ? resItem.charges.reduce((acc: number, c: any) => acc + (Number(c?.amount) || 0), 0)
    : (Number(resItem.cleaningFee) || 0)
  const rawTotal = Number(resItem.totalAmount ?? resItem.amount ?? 0)
  const totalAmount = (!resItem.earlyCheckout && chargesSum > 0 && ratesSum > 0 && Math.abs(rawTotal - ratesSum) < 0.05)
    ? Math.round((ratesSum + chargesSum) * 100) / 100
    : rawTotal
  const paymentsSum = Array.isArray(resItem.payments) && resItem.payments.length > 0
    ? resItem.payments.reduce((acc: number, p: any) => acc + (Number(p?.amount) || 0), 0)
    : 0
  const explicitPaid = resItem.paidAmount !== undefined && resItem.paidAmount !== null
    ? Number(resItem.paidAmount)
    : (resItem.paymentStatus === "pago" || resItem.paymentStatus === "pago_total" ? totalAmount : 0)
  const paidAmount = Math.round(Math.max(explicitPaid || 0, Number(resItem.amountPaid) || 0, paymentsSum) * 100) / 100
  const pendingAmount = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100)
  const pixBaseAmount = pendingAmount > 0 ? pendingAmount : totalAmount
  const cardPricing = resolveReservationCardPricing(resItem, {
    totalAmount,
    paidAmount,
    pendingAmount,
    fallbackToTotalWhenZeroPending: true,
  })
  const cardBaseAmount = cardPricing.cardPendingAmount

  const fmtBRL = (val: number) => val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  const formattedTotal = totalAmount > 0 ? fmtBRL(totalAmount) : "R$ 0,00"
  const formattedPaid = fmtBRL(paidAmount)
  const formattedPending = fmtBRL(pendingAmount)
  const formattedPix = fmtBRL(pixBaseAmount)
  const formattedCard = fmtBRL(cardBaseAmount)

  const chanLower = String(resItem.channel || "").toLowerCase()
  const isOta = chanLower.includes("booking") || chanLower.includes("airbnb")
  const extHold = resItem.pendingStayExtension && resItem.pendingStayExtension.status === "pending_payment"
    ? resItem.pendingStayExtension
    : null
  const hasPartialExtensionBalance = Boolean(
    extHold ||
    resItem.paymentStatus === "sinal_pago" ||
    resItem.paymentStatus === "parcial" ||
    (paidAmount > 0.01 && pendingAmount > 0.01)
  )
  const isPaid = !hasPartialExtensionBalance && (
    (pendingAmount <= 0.01 && totalAmount > 0) ||
    isOta ||
    resItem.paymentStatus === "pago" ||
    resItem.paymentStatus === "pago_total"
  )
  const paymentStatus = isPaid
    ? "Confirmado / Pago"
    : (hasPartialExtensionBalance ? "Pago Parcialmente (Saldo de Extensão em Aberto)" : "Aguardando Pagamento")
  const statusConfirmacao = resItem.status === "pre_reserva"
    ? "Pré-Reserva"
    : (extHold?.isPreReservationHold ? "Pré-Reserva de Extensão" : "Confirmada")

  const reqToken = String(resItem.requesterPortalToken || "").trim()
  const pkgCodeForQuick = String(
    resItem.packageCode ||
    resItem.packageId ||
    (/^PKG-[A-Z0-9]{4,12}$/i.test(String(resCode || "").trim()) ? resCode : "")
  ).trim().toUpperCase()
  const usePkgPortalQuick = Boolean(
    pkgCodeForQuick &&
    (recipientIsRequester || resItem.status === "pre_reserva" || /^PKG-[A-Z0-9]{4,12}$/i.test(String(resCode || "").trim()))
  )
  const linkPortal = usePkgPortalQuick
    ? `${origin}/solicitante/${encodeURIComponent(pkgCodeForQuick)}${reqToken ? `?t=${encodeURIComponent(reqToken)}` : ""}`
    : ((recipientIsRequester && requester.isDifferentFromGuest)
        ? `${origin}/minha-reserva/${resCode}?requester=1${reqToken ? `&t=${encodeURIComponent(reqToken)}` : ""}`
        : (recipientGuestIndex > 1
            ? `${origin}/minha-reserva/${resCode}?guest=${recipientGuestIndex}`
            : `${origin}/minha-reserva/${resCode}`))
  const linkCheckin = getCheckinUrl(resItem, recipientGuestIndex, origin)
  const linkCafe = `${origin}/minha-reserva/${resCode}/cafe`
  const linkCheckout = `${origin}/checkout/${resCode}`
  const linkMaps = "https://share.google/LHu3541d5lhkdvbL2"
  const linkAvaliacao = "https://search.google.com/local/writereview?placeid=ChIJV6u4FRTVvQARAKQO7n-p-BA"

  const tagMap: Record<string, string> = {
    "{{nome_hospede}}": guestName,
    "{{primeiro_nome}}": firstName,
    "{{telefone_hospede}}": phone,
    "{{nome_solicitante}}": requester.name,
    "{{primeiro_nome_solicitante}}": requester.firstName,
    "{{telefone_solicitante}}": requester.phone,
    "{{empresa_solicitante}}": requester.company,
    "{{nome_destinatario}}": primaryRecipientName,
    "{{primeiro_nome_destinatario}}": primaryRecipientFirstName,
    "{{numero_reserva}}": resCode,
    "{{quarto}}": flatNumber,
    "{{data_checkin}}": checkinBr,
    "{{data_checkout}}": checkoutBr,
    "{{horario_checkin}}": checkinTime,
    "{{horario_checkout}}": checkoutTime,
    "{{num_hospedes}}": String(guestCount),
    "{{rotulo_pessoas}}": guestCount === 1 ? "pessoa" : "pessoas",
    "{{qtd_pessoas}}": `${guestCount} ${guestCount === 1 ? "pessoa" : "pessoas"}`,
    "{{tipo_cama}}": (() => {
      if (resItem?.bedConfigLabel && String(resItem.bedConfigLabel).trim()) return String(resItem.bedConfigLabel).trim()
      const pref = String(resItem?.bedPreference || "").toLowerCase().trim()
      const bt = String(resItem?.bedType || "").toLowerCase().trim()
      const isTwin = Boolean(
        resItem?.twoSingleBeds === true ||
        resItem?.twinBeds === true ||
        pref === "two_single" ||
        pref === "twin" ||
        pref.includes("solteiro") ||
        bt === "solteiro_duplo" ||
        bt === "twin" ||
        bt === "two_single" ||
        bt.includes("solteiro") ||
        bt.includes("twin")
      )
      const base = isTwin ? "2 Camas de Solteiro" : "Cama de Casal"
      return Boolean(resItem?.extraMattress || guestCount >= 3) ? `${base} + Colchão Extra` : base
    })(),
    "{{configuracao_cama}}": (() => {
      if (resItem?.bedConfigLabel && String(resItem.bedConfigLabel).trim()) return String(resItem.bedConfigLabel).trim()
      const pref = String(resItem?.bedPreference || "").toLowerCase().trim()
      const bt = String(resItem?.bedType || "").toLowerCase().trim()
      const isTwin = Boolean(
        resItem?.twoSingleBeds === true ||
        resItem?.twinBeds === true ||
        pref === "two_single" ||
        pref === "twin" ||
        pref.includes("solteiro") ||
        bt === "solteiro_duplo" ||
        bt === "twin" ||
        bt === "two_single" ||
        bt.includes("solteiro") ||
        bt.includes("twin")
      )
      const base = isTwin ? "2 Camas de Solteiro" : "Cama de Casal"
      return Boolean(resItem?.extraMattress || guestCount >= 3) ? `${base} + Colchão Extra` : base
    })(),
    "{{num_diarias}}": String(totalNights),
    "{{valor_total}}": hideFinancialForGuest ? "" : formattedTotal,
    "{{valor_pago}}": hideFinancialForGuest ? "" : formattedPaid,
    "{{quanto_falta}}": hideFinancialForGuest ? "" : formattedPending,
    "{{saldo_restante}}": hideFinancialForGuest ? "" : formattedPending,
    "{{valor_pix}}": hideFinancialForGuest ? "" : formattedPix,
    "{{valor_cartao}}": hideFinancialForGuest ? "" : formattedCard,
    "{{status_confirmacao}}": statusConfirmacao,
    "{{status_pagamento}}": hideFinancialForGuest ? "" : paymentStatus,
    "{{chave_pix}}": hideFinancialForGuest ? "" : "47.964.813/0001-65",
    "{{titular_pix}}": hideFinancialForGuest ? "" : "CorpFlats Hospedagem",
    "{{instrucao_saldo}}": hideFinancialForGuest ? "" : (pendingAmount > 0 ? `ℹ️ *Saldo pendente:* *${formattedPending}* — pague pelos botões abaixo.` : "Reserva quitada."),
    "{{instrucao_pagamento}}": hideFinancialForGuest ? "" : (pendingAmount > 0 ? `Toque nos botões abaixo para pagar pelo portal ou copiar o PIX:` : "Reserva 100% quitada! Nenhuma pendência financeira."),
    "{{canal_reserva}}": formatReservationChannelLabel(resItem),
    "{{nome_hotel}}": "CorpFlats",
    "{{endereco_hotel}}": "Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ",
    "{{link_maps}}": linkMaps,
    "{{wifi_rede}}": "CorpFlats-Hospedes",
    "{{wifi_senha}}": "corpflats2026",
    "{{telefone_hotel}}": "5522997124021",
    "{{link_checkin_digital}}": linkCheckin,
    "{{link_portal_hospede}}": linkPortal,
    "{{link_pagamento}}": hideFinancialForGuest ? "" : linkPortal,
    "{{link_copiar_pix}}": hideFinancialForGuest ? "" : `${origin}/copiar-pix/${encodeURIComponent(resCode)}`,
    "{{link_cafe_manha}}": linkCafe,
    "{{link_checkout}}": linkCheckout,
    "{{link_avaliacao_google}}": linkAvaliacao,
    "{{link_guia_hospede}}": `${origin}/guia-hospede`,
    "{{link_manual_hospede}}": `${origin}/guia-hospede`
  }

  let text = templateText
  if (
    hasPartialExtensionBalance &&
    String(resItem.status || "").toLowerCase() !== "pre_reserva" &&
    /Sua pr[eé]-reserva no \*\{\{nome_hotel\}\}\*/i.test(text)
  ) {
    const extLines: string[] = []
    if (extHold) {
      const oldCin = formatDateSafe(extHold.oldCheckinDate || resItem.checkinDate, "dd/MM/yyyy")
      const oldCout = formatDateSafe(extHold.oldCheckoutDate || resItem.previousCheckoutDate, "dd/MM/yyyy")
      const newCout = formatDateSafe(extHold.newCheckoutDate || resItem.checkoutDate, "dd/MM/yyyy")
      const addedNights = Number(extHold.extraNights) || (Array.isArray(extHold.addedDates) ? extHold.addedDates.length : 0)
      const addedRatesAmt = Number(extHold.addedRatesTotal) || (
        Array.isArray(extHold.addedDailyRates)
          ? extHold.addedDailyRates.reduce((acc: number, d: any) => acc + (Number(d?.rate ?? d?.amount) || 0), 0)
          : 0
      )
      if (addedNights > 0 && oldCout && newCout && oldCout !== newCout) {
        extLines.push(`• Diárias Extras (+${addedNights} ${addedNights === 1 ? "noite" : "noites"} • ${oldCout} a ${newCout}): *${fmtBRL(addedRatesAmt > 0 ? addedRatesAmt : pendingAmount)}*`)
      }
      if (Array.isArray(extHold.addedCharges) && extHold.addedCharges.length > 0) {
        for (const ch of extHold.addedCharges) {
          const chAmt = Number(ch?.amount) || 0
          if (chAmt > 0.01) {
            const chTitle = String(ch?.title || ch?.label || (ch?.type === "cleaning" ? "Taxa de Limpeza" : "Taxa Adicional"))
            extLines.push(`• ${chTitle}${/limpeza/i.test(chTitle) && Number(extHold.oldCleaningFee) > 0 ? " Adicional" : ""}: *${fmtBRL(chAmt)}*`)
          }
        }
      } else if (Number(extHold.addedCleaningFee) > 0.01) {
        extLines.push(`• Taxa de Limpeza Adicional: *${fmtBRL(Number(extHold.addedCleaningFee))}*`)
      }
      const origStayNote = oldCin && oldCout
        ? `\n_(Sua hospedagem original de *${oldCin} a ${oldCout}* permanece 100% confirmada e garantida.)_`
        : ""
      const breakdownSection = extLines.length > 0
        ? `\n\n🧾 *Composição da Extensão:*\n${extLines.join("\n")}`
        : ""
      const pixExtLabel = cardPricing.hasPixDiscount && cardPricing.isStandardMarkup ? "PIX (-5%)" : "PIX"
      const cardExtLabel = cardPricing.isStandardMarkup ? "Cartão (+5%)" : "Cartão"
      text = `Olá, *{{primeiro_nome}}*! ⏳
Registramos a *Pré-Reserva de Extensão* (*{{numero_reserva}} • Flat {{quarto}}*), aguardando pagamento para confirmação automática.${origStayNote}${breakdownSection}

📋 *Período atualizado:* *{{data_checkin}} a {{data_checkout}}* ({{num_diarias}} diária(s))
• Total: *{{valor_total}}* • Pago: *{{valor_pago}}*

💰 *Saldo da extensão:*
• ${pixExtLabel}: *{{valor_pix}}*
• ${cardExtLabel}: *{{valor_cartao}}*

Use os botões abaixo para pagar ou copiar o PIX:`
    } else {
      const pixExtLabel = cardPricing.hasPixDiscount && cardPricing.isStandardMarkup ? "PIX (-5%)" : "PIX"
      const cardExtLabel = cardPricing.isStandardMarkup ? "Cartão (+5%)" : "Cartão"
      text = `Olá, *{{primeiro_nome}}*! ⏳
Sua reserva *{{numero_reserva}}* (*Flat {{quarto}}* • *{{data_checkin}} a {{data_checkout}}*) possui saldo complementar pendente.

• Total: *{{valor_total}}* • Pago: *{{valor_pago}}*
• ${pixExtLabel}: *{{valor_pix}}* • ${cardExtLabel}: *{{valor_cartao}}*

Use os botões abaixo para pagar ou copiar o PIX:`
    }
  }
  if (hideFinancialForGuest) {
    text = text
      .replace(/💰\s*\*Situação Financeira:\*[\s\S]*?(?=\n\n|$)/gi, "")
      .replace(/^[ \t]*•[ \t]*\*?(Pagamento|Valor|Valor Total[^\n:]*|Valor no Cartão[^\n:]*|Valor com Desconto[^\n:]*|Quanto foi Pago|Valor Pago|Saldo a Quitar|Saldo Restante|Quanto Falta[^\n:]*)\*?:[^\n]*\n?/gim, "")
  }
  for (const [tag, val] of Object.entries(tagMap)) {
    text = text.split(tag).join(val)
  }
  if (!hideFinancialForGuest && !cardPricing.isStandardMarkup) {
    text = sanitizeCardDiscountLabelsInText(text, cardPricing)
  }
  if (hideFinancialForGuest) {
    text = text.replace(/^[ \t]*•[^:\n]+:[ \t]*(\*\*[ \t]*)?(\([ \t]*\))?[ \t]*\n?/gm, "")
  }
  return text.replace(/\n{3,}/g, "\n\n").trim()
}

export function buildFullWhatsAppTextMessage(
  renderedBody: string, 
  footer?: string, 
  buttons?: ButtonAction[], 
  resItem?: any, 
  originUrl?: string,
  targetRecipient: string = "guest"
): string {
  let full = renderedBody.trim()

  if (buttons && buttons.length > 0) {
    const lowerBody = full.toLowerCase()
    const isCheckoutOrEndStay = lowerBody.includes("check-out") || 
                                lowerBody.includes("checkout") || 
                                lowerBody.includes("encerramento da sua estadia") || 
                                lowerBody.includes("horário limite de saída")
    const isCancellation = lowerBody.includes("cancelamento") || 
                           lowerBody.includes("cancelada") || 
                           lowerBody.includes("cancelado")
    const isReview = lowerBody.includes("avaliação") || 
                     lowerBody.includes("satisfação")

    let safeButtons = buttons
    if (isCheckoutOrEndStay || isCancellation || isReview) {
      safeButtons = buttons.filter(b => b.id !== "btn_cafe" && (!b.url || (!b.url.includes("link_cafe") && !b.url.includes("/cafe/"))))
    }

    const linkItems = safeButtons
      .filter(b => b.url || b.phone)
      .map(b => {
        const resolvedUrl = b.url ? renderQuickMessage(b.url, resItem, originUrl, targetRecipient).trim() : ""
        const resolvedPhone = b.phone ? renderQuickMessage(b.phone, resItem, originUrl, targetRecipient).trim() : ""
        if (resolvedUrl) {
          const normUrl = resolvedUrl.replace(/\/+$/, "")
          if (full.includes(resolvedUrl) || (normUrl && full.includes(normUrl))) return ""
          return `👉 *${b.label}:* ${resolvedUrl}`
        }
        if (resolvedPhone) {
          const cleanPhone = resolvedPhone.replace(/\D/g, "")
          if (full.includes(resolvedPhone) || (cleanPhone && full.includes(cleanPhone))) return ""
          return `📞 *${b.label}:* tel:+${cleanPhone}`
        }
        return ""
      })
      .filter(Boolean)

    if (linkItems.length > 0) {
      full += "\n\n" + linkItems.join("\n")
    }
  }

  if (footer) {
    full += `\n\n_${footer.trim()}_`
  }

  return full
}

let sharedQuickMessagesCache: WhatsAppQuickMessage[] | null = null
let sharedQuickMessagesLastFetch = 0
let sharedQuickMessagesInFlight: Promise<WhatsAppQuickMessage[] | null> | null = null
const sharedQuickMessagesListeners = new Set<(msgs: WhatsAppQuickMessage[]) => void>()
const QUICK_MESSAGES_CACHE_TTL_MS = 60000

function normalizeQuickMessagesList(list: any[]): WhatsAppQuickMessage[] {
  return list.map(m => {
    let next = m
    if (m.id === "qm_payment_pending" || m.id === "qm_payment_confirmed") {
      next = { ...next, recipientTarget: "requester" }
    }
    if (next.id === "qm_payment_pending") {
      const defPay = DEFAULT_QUICK_MESSAGES.find(q => q.id === "qm_payment_pending")
      if (
        defPay &&
        (next.message?.includes("12x") ||
          next.message?.includes("Desconto no PIX (-5%)") ||
          !next.message?.includes("{{valor_cartao}}") ||
          !next.message?.includes("{{num_hospedes}}") ||
          !next.message?.includes("{{canal_reserva}}"))
      ) {
        next = {
          ...next,
          message: defPay.message
        }
      }
    }
    if (next.id === "qm_payment_confirmed") {
      const defConf = DEFAULT_QUICK_MESSAGES.find(q => q.id === "qm_payment_confirmed")
      if (
        defConf &&
        (!next.message?.includes("{{num_hospedes}}") || !next.message?.includes("{{canal_reserva}}") || !next.message?.includes("{{tipo_cama}}"))
      ) {
        next = {
          ...next,
          message: defConf.message
        }
      }
    }
    if (next.id === "qm_summary_checkin") {
      const defSum = DEFAULT_QUICK_MESSAGES.find(q => q.id === "qm_summary_checkin")
      if (
        defSum &&
        (!next.message?.includes("{{num_hospedes}}") || !next.message?.includes("{{canal_reserva}}") || !next.message?.includes("{{tipo_cama}}"))
      ) {
        next = {
          ...next,
          message: defSum.message
        }
      }
    }
    if (next.id === "qm_breakfast" && (!next.buttons || next.buttons.length === 0)) {
      return {
        ...next,
        buttons: [
          { id: "btn_cafe", type: "URL", label: "🥐 Escolher Itens do Café", url: "{{link_cafe_manha}}" },
          { id: "btn_portal", type: "URL", label: "🏨 Ver Reserva", url: "{{link_portal_hospede}}" }
        ]
      }
    }
    if (next.id === "qm_review_request") {
      const defRev = DEFAULT_QUICK_MESSAGES.find(q => q.id === "qm_review_request")
      if (defRev && (!next.message?.trim().endsWith("{{link_avaliacao_google}}") || next.footer || (next.buttons && next.buttons.length > 0))) {
        next = {
          ...next,
          message: defRev.message,
          footer: "",
          buttons: []
        }
      }
    }
    return next
  })
}

function updateSharedQuickMessages(updated: WhatsAppQuickMessage[]) {
  sharedQuickMessagesCache = updated
  sharedQuickMessagesLastFetch = Date.now()
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
  } catch {}
  for (const listener of sharedQuickMessagesListeners) {
    try {
      listener(updated)
    } catch {}
  }
}

export function useQuickMessages() {
  const { toast } = useToast()

  const [quickMessages, setQuickMessages] = useState<WhatsAppQuickMessage[]>(() => {
    if (sharedQuickMessagesCache && sharedQuickMessagesCache.length > 0) {
      return sharedQuickMessagesCache
    }
    try {
      const local = localStorage.getItem(STORAGE_KEY)
      if (local) {
        const parsed = JSON.parse(local)
        if (Array.isArray(parsed) && parsed.length > 0) {
          const normalized = normalizeQuickMessagesList(parsed)
          sharedQuickMessagesCache = normalized
          return normalized
        }
      }
    } catch {}
    return DEFAULT_QUICK_MESSAGES
  })
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const listener = (msgs: WhatsAppQuickMessage[]) => {
      setQuickMessages(msgs)
    }
    sharedQuickMessagesListeners.add(listener)
    return () => {
      sharedQuickMessagesListeners.delete(listener)
    }
  }, [])

  const fetchQuickMessages = useCallback(async (force = false) => {
    const now = Date.now()
    if (!force && sharedQuickMessagesCache && (now - sharedQuickMessagesLastFetch) < QUICK_MESSAGES_CACHE_TTL_MS) {
      setQuickMessages(sharedQuickMessagesCache)
      return
    }

    if (sharedQuickMessagesInFlight) {
      setLoading(true)
      try {
        const result = await sharedQuickMessagesInFlight
        if (result) setQuickMessages(result)
      } finally {
        setLoading(false)
      }
      return
    }

    setLoading(true)
    sharedQuickMessagesInFlight = (async () => {
      try {
        const res = await fetch("/api/whatsapp/quick-messages")
        if (res.ok) {
          const data = await res.json()
          if (Array.isArray(data) && data.length > 0) {
            const normalized = normalizeQuickMessagesList(data)
            updateSharedQuickMessages(normalized)
            return normalized
          }
        }
      } catch (e) {
        console.warn("Falha ao buscar quick messages da API, usando cache local:", e)
      } finally {
        sharedQuickMessagesInFlight = null
      }
      return null
    })()

    try {
      const result = await sharedQuickMessagesInFlight
      if (result) setQuickMessages(result)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchQuickMessages(false)
  }, [fetchQuickMessages])

  const toggleQuickMessage = async (id: string, enabled: boolean) => {
    const updated = quickMessages.map(m => m.id === id ? { ...m, enabled } : m)
    updateSharedQuickMessages(updated)

    const target = updated.find(m => m.id === id)
    try {
      if (target) {
        await fetch("/api/whatsapp/quick-messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(target)
        })
      }
      toast({
        title: enabled ? "✓ Atalho ativado!" : "Atalho desativado",
        description: enabled 
          ? `O botão "${target?.shortLabel || target?.title}" agora aparece na janelinha flutuante da reserva.`
          : `O botão "${target?.shortLabel || target?.title}" foi ocultado da janelinha flutuante.`
      })
    } catch (e: any) {
      toast({ title: "Salvo localmente", description: e.message })
    }
  }

  const saveQuickMessage = async (item: WhatsAppQuickMessage) => {
    const exists = quickMessages.some(m => m.id === item.id)
    const updated = exists 
      ? quickMessages.map(m => m.id === item.id ? item : m)
      : [...quickMessages, item]

    updateSharedQuickMessages(updated)

    try {
      const res = await fetch("/api/whatsapp/quick-messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item)
      })
      if (res.ok) {
        toast({ title: "✓ Mensagem rápida salva!", description: `"${item.title}" atualizada com sucesso.` })
      }
    } catch (e: any) {
      toast({ title: "Salvo localmente", description: "Configuração guardada no navegador.", variant: "default" })
    }
  }

  const deleteQuickMessage = async (id: string) => {
    const target = quickMessages.find(m => m.id === id)
    const updated = quickMessages.filter(m => m.id !== id)
    updateSharedQuickMessages(updated)

    try {
      await fetch(`/api/whatsapp/quick-messages/${id}`, { method: "DELETE" })
      toast({ title: "Mensagem removida", description: `"${target?.title || id}" foi excluída.` })
    } catch (e: any) {
      toast({ title: "Removida localmente", description: e.message })
    }
  }

  const resetQuickMessages = async () => {
    try {
      const res = await fetch("/api/whatsapp/reset-quick-messages", { method: "POST" })
      if (res.ok) {
        const data = await res.json()
        if (data.quickMessages) {
          const normalized = normalizeQuickMessagesList(data.quickMessages)
          updateSharedQuickMessages(normalized)
          toast({ title: "✓ Mensagens restauradas!", description: "Modelos originais redefinidos com sucesso." })
          return
        }
      }
    } catch {}

    updateSharedQuickMessages(DEFAULT_QUICK_MESSAGES)
    toast({ title: "✓ Mensagens restauradas", description: "Padrões de fábrica reaplicados." })
  }

  const dispatchQuickMessage = async (
    qm: WhatsAppQuickMessage, 
    resItem: any, 
    appOrigin?: string,
    overrideOrOptions?: "guest" | "requester" | "both" | "all_guests" | "all" | "custom" | string | {
      overrideTarget?: "guest" | "requester" | "both" | "all_guests" | "all" | "custom" | string;
      guestIndex?: number;
      customPhone?: string;
      customName?: string;
      customMessage?: string;
    }
  ): Promise<{ success: boolean; method: "zapi" | "wa_web"; fallback?: boolean }> => {
    const opts = typeof overrideOrOptions === "string"
      ? { overrideTarget: overrideOrOptions }
      : (overrideOrOptions || {})
    const recipients = getReservationRecipients(resItem)
    const isPureBilling = isPureBillingQuickMessage(qm)
    let targetMode = opts.overrideTarget || qm.recipientTarget || "guest"
    if (recipients.requester.isDifferentFromGuest && isPureBilling && targetMode !== "custom" && !String(targetMode).startsWith("guest_")) {
      targetMode = "requester"
    }
    const resCode = resItem.code || resItem.reservationCode || String(resItem.id || "")

    // Fallback phones
    const guestPhone = cleanWhatsAppPhone(recipients.guest.phone || recipients.guest.cleanDigits)
    const requesterPhone = cleanWhatsAppPhone(recipients.requester.phone || recipients.requester.cleanDigits)

    const matchedCompanion = recipients.companions.find(
      c => c.key === targetMode || (opts.guestIndex && c.index === Number(opts.guestIndex))
    )
    const companionPhone = cleanWhatsAppPhone(matchedCompanion?.phone || matchedCompanion?.cleanDigits || "")

    const formattedCustomPhone = cleanWhatsAppPhone(opts.customPhone || "")

    const isMultiGuestMode = targetMode === "all_guests" || targetMode === "all"
    const allowRequesterFallbackToGuest = !recipients.requester.isDifferentFromGuest || !recipients.requester.hasOwnContact
    const effectiveTargetPhone = isMultiGuestMode
      ? guestPhone
      : (formattedCustomPhone
          || companionPhone
          || (targetMode === "requester" ? (requesterPhone || (allowRequesterFallbackToGuest ? guestPhone : "")) : guestPhone))

    const previewTarget = matchedCompanion ? matchedCompanion.key : (targetMode === "requester" ? "requester" : "guest")
    const baseRenderedBody = opts.customMessage?.trim()
      ? opts.customMessage
      : renderQuickMessage(qm.message, resItem, appOrigin, previewTarget)
    const fullFallbackText = buildFullWhatsAppTextMessage(baseRenderedBody, qm.footer, qm.buttons, resItem, appOrigin, previewTarget)
    const waWebUrl = effectiveTargetPhone
      ? `https://wa.me/${effectiveTargetPhone}?text=${encodeURIComponent(fullFallbackText)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(fullFallbackText)}`

    try {
      const res = await fetch("/api/whatsapp/dispatch-reservation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          templateId: qm.id,
          reservationCode: resCode,
          reservationId: resItem?.id,
          recipientTarget: targetMode,
          guestIndex: opts.guestIndex || matchedCompanion?.index || undefined,
          reservation: resItem,
          template: qm,
          phone: isMultiGuestMode ? undefined : effectiveTargetPhone,
          customPhone: isMultiGuestMode ? undefined : (formattedCustomPhone || companionPhone || undefined),
          customName: opts.customName || matchedCompanion?.name || undefined,
          customMessage: opts.customMessage || undefined,
          bypassTestMode: true
        })
      })

      const data = await res.json().catch(() => ({}))
      const isSimulated = Boolean(data.simulated || (Array.isArray(data.results) && data.results.length > 0 && data.results.every((r: any) => r.simulated)))

      if (res.ok && data.success && !isSimulated) {
        let recipientSummary = opts.customName || matchedCompanion?.name || recipients.guest.name
        if (Array.isArray(data.results) && data.results.length > 1) {
          const sentNames = data.results.filter((r: any) => r.success).map((r: any) => r.recipientName).filter(Boolean)
          if (sentNames.length > 0) {
            recipientSummary = sentNames.join(" e ")
          }
        } else if (targetMode === "all_guests") {
          const names = [recipients.guest.firstName, ...recipients.companions.map(c => c.firstName)].filter(Boolean)
          recipientSummary = names.join(" e ")
        } else if (targetMode === "all") {
          const names = [
            recipients.guest.firstName,
            ...recipients.companions.map(c => c.firstName),
            ...(recipients.requester.isDifferentFromGuest ? [recipients.requester.firstName] : [])
          ].filter(Boolean)
          recipientSummary = names.join(" e ")
        } else if (targetMode === "both") {
          if (recipients.requester.isDifferentFromGuest && recipients.requester.phone) {
            recipientSummary = `Hóspede (${recipients.guest.firstName}) e Solicitante (${recipients.requester.firstName})`
          } else {
            recipientSummary = `${recipients.guest.name} (Hóspede/Solicitante)`
          }
        } else if (targetMode === "requester") {
          recipientSummary = `Solicitante ${recipients.requester.name}`
        }

        toast({
          title: "✓ WhatsApp enviado com sucesso!",
          description: `"${qm.title}" entregue via Z-API para ${recipientSummary} (${data.method === "buttons" ? "com botões" : "texto formatado"}).`
        })
        return { success: true, method: "zapi" }
      } else {
        const errorDetail = isSimulated
          ? "Z-API desconectada/em modo simulação"
          : (data.error || (data.results && data.results[0]?.error) || "Z-API indisponível no momento")
        console.warn("[dispatchQuickMessage] Acionando redundância WhatsApp Web:", errorDetail)
        toast({
          title: "↪ Redirecionado para WhatsApp Web (Redundância)",
          description: `${errorDetail}. Abrindo WhatsApp Web automaticamente para concluir o envio.`
        })
        if (typeof window !== "undefined") {
          window.open(waWebUrl, "_blank")
        }
        return { success: true, method: "wa_web", fallback: true }
      }
    } catch (err: any) {
      console.error("[dispatchQuickMessage] Erro na requisição Z-API, acionando redundância WhatsApp Web:", err)
      toast({
        title: "↪ Redirecionado para WhatsApp Web (Redundância)",
        description: "Sem comunicação com a Z-API — abrindo WhatsApp Web automaticamente para concluir o envio."
      })
      if (typeof window !== "undefined") {
        window.open(waWebUrl, "_blank")
      }
      return { success: true, method: "wa_web", fallback: true }
    }
  }

  const activeQuickMessages = quickMessages.filter(m => m.enabled !== false)

  return {
    quickMessages,
    activeQuickMessages,
    loading,
    fetchQuickMessages,
    toggleQuickMessage,
    saveQuickMessage,
    deleteQuickMessage,
    resetQuickMessages,
    dispatchQuickMessage
  }
}

export async function sendDirectZapiWithFallback(options: {
  phone?: string | null;
  message: string;
  title?: string;
  footer?: string;
  buttons?: QuickMessageButton[];
  recipientName?: string;
  reservationCode?: string;
  flatNumber?: string;
  triggerEvent?: string;
  toast?: (opts: { title: string; description?: string; variant?: "default" | "destructive" }) => void;
  label?: string;
}): Promise<{ success: boolean; method: "zapi" | "wa_web"; fallback?: boolean }> {
  const cleanPhone = cleanWhatsAppPhone(options.phone)

  const waWebUrl = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(options.message)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(options.message)}`

  if (!cleanPhone) {
    options.toast?.({
      title: "↪ Abrindo WhatsApp Web",
      description: "Destinatário sem telefone cadastrado — escolha o contato no WhatsApp Web."
    })
    if (typeof window !== "undefined") {
      window.open(waWebUrl, "_blank")
    }
    return { success: true, method: "wa_web", fallback: true }
  }

  try {
    const hasExplicitButtons = Array.isArray(options.buttons) && options.buttons.length > 0
    const res = await fetch("/api/whatsapp/send-test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: cleanPhone,
        message: options.message,
        title: options.title,
        footer: options.footer,
        buttons: hasExplicitButtons ? options.buttons : [],
        sendMode: hasExplicitButtons ? "buttons" : "text",
        recipientName: options.recipientName,
        reservationCode: options.reservationCode,
        flatNumber: options.flatNumber,
        triggerEvent: options.triggerEvent || "manual_button_dispatch",
        bypassTestMode: true
      })
    })
    const data = await res.json().catch(() => ({}))
    const isSimulated = Boolean(data.simulated || data.result?.simulated)
    if (res.ok && data.success && !isSimulated) {
      options.toast?.({
        title: "✓ WhatsApp enviado via Z-API!",
        description: options.label
          ? `${options.label} enviado diretamente para ${options.recipientName || `+${cleanPhone}`}.`
          : `Mensagem entregue diretamente via Z-API para ${options.recipientName || `+${cleanPhone}`}.`
      })
      return { success: true, method: "zapi" }
    } else {
      const reason = isSimulated
        ? "Z-API desconectada/em modo simulação"
        : (data.error || data.result?.error || "Z-API indisponível no momento")
      options.toast?.({
        title: "↪ Redirecionado para WhatsApp Web (Redundância)",
        description: `${reason}. Abrindo WhatsApp Web automaticamente para envio.`
      })
      if (typeof window !== "undefined") {
        window.open(waWebUrl, "_blank")
      }
      return { success: true, method: "wa_web", fallback: true }
    }
  } catch (err: any) {
    options.toast?.({
      title: "↪ Redirecionado para WhatsApp Web (Redundância)",
      description: "Sem comunicação com a Z-API — abrindo WhatsApp Web automaticamente para envio."
    })
    if (typeof window !== "undefined") {
      window.open(waWebUrl, "_blank")
    }
    return { success: true, method: "wa_web", fallback: true }
  }
}

export function buildDirectWaWebUrl(phone?: string | null, message: string = ""): string {
  const cleanPhone = cleanWhatsAppPhone(phone)
  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`
}

export function buildQuickMessageWaWebUrl(
  qm: WhatsAppQuickMessage,
  resItem: any,
  appOrigin?: string,
  overrideOrOptions?: "guest" | "requester" | "both" | "all_guests" | "all" | "custom" | string | {
    overrideTarget?: "guest" | "requester" | "both" | "all_guests" | "all" | "custom" | string;
    guestIndex?: number;
    customPhone?: string;
    customName?: string;
    customMessage?: string;
  }
): string {
  const opts = typeof overrideOrOptions === "string"
    ? { overrideTarget: overrideOrOptions }
    : (overrideOrOptions || {})
  const recipients = getReservationRecipients(resItem)
  const isPureBilling = isPureBillingQuickMessage(qm)
  let targetMode = opts.overrideTarget || qm.recipientTarget || "guest"
  if (recipients.requester.isDifferentFromGuest && isPureBilling && targetMode !== "custom" && !String(targetMode).startsWith("guest_")) {
    targetMode = "requester"
  }

  const guestPhone = cleanWhatsAppPhone(recipients.guest.phone || recipients.guest.cleanDigits)
  const requesterPhone = cleanWhatsAppPhone(recipients.requester.phone || recipients.requester.cleanDigits)

  const matchedCompanion = recipients.companions.find(
    c => c.key === targetMode || (opts.guestIndex && c.index === Number(opts.guestIndex))
  )
  const companionPhone = cleanWhatsAppPhone(matchedCompanion?.phone || matchedCompanion?.cleanDigits || "")

  const formattedCustomPhone = cleanWhatsAppPhone(opts.customPhone || "")

  const allowRequesterFallbackToGuest = !recipients.requester.isDifferentFromGuest || !recipients.requester.hasOwnContact
  const effectiveTargetPhone = formattedCustomPhone
    || companionPhone
    || (targetMode === "requester" ? (requesterPhone || (allowRequesterFallbackToGuest ? guestPhone : "")) : guestPhone)

  const previewTarget = matchedCompanion ? matchedCompanion.key : (targetMode === "requester" ? "requester" : "guest")
  const baseRenderedBody = opts.customMessage?.trim()
    ? opts.customMessage
    : renderQuickMessage(qm.message, resItem, appOrigin, previewTarget)
  const fullFallbackText = buildFullWhatsAppTextMessage(baseRenderedBody, qm.footer, qm.buttons, resItem, appOrigin, previewTarget)

  return effectiveTargetPhone
    ? `https://wa.me/${effectiveTargetPhone}?text=${encodeURIComponent(fullFallbackText)}`
    : `https://api.whatsapp.com/send?text=${encodeURIComponent(fullFallbackText)}`
}

export function bindZapiClickOrHoldWaWeb(options: {
  onClickZapi: (e: any) => void;
  getWaUrl?: () => string | null | undefined;
  onHoldWaWeb?: () => void;
  holdDurationMs?: number;
  stopPropagation?: boolean;
  toast?: (opts: { title: string; description?: string; variant?: "default" | "destructive" }) => void;
}) {
  const holdMs = options.holdDurationMs ?? 2000

  const resetVisuals = (el: any) => {
    if (!el || !el.style) return
    el.style.transition = ""
    el.style.transform = ""
    el.style.boxShadow = ""
  }

  const clearHoldTimer = (el: any) => {
    if (el && el.__waHoldTimer) {
      clearTimeout(el.__waHoldTimer)
      el.__waHoldTimer = null
    }
    resetVisuals(el)
  }

  return {
    onPointerDown: (e: any) => {
      if (e.button !== undefined && e.button !== 0) return
      if (options.stopPropagation !== false) {
        e.stopPropagation()
      }
      const el = e.currentTarget as any
      if (!el || el.disabled) return

      clearHoldTimer(el)
      el.__waHoldTriggered = false
      el.__waPendingUrl = null

      if (el.style) {
        el.style.transition = `transform ${holdMs}ms linear, box-shadow ${holdMs}ms ease`
        el.style.transform = "scale(0.95)"
        el.style.boxShadow = "0 0 0 3px rgba(16, 185, 129, 0.65)"
      }

      el.__waHoldTimer = setTimeout(() => {
        el.__waHoldTimer = null
        el.__waHoldTriggered = true
        resetVisuals(el)

        if (typeof navigator !== "undefined" && navigator.vibrate) {
          try {
            navigator.vibrate(60)
          } catch {}
        }

        options.toast?.({
          title: "🌐 Abrindo WhatsApp Web (Segurado 2s)",
          description: "Atalho de 2 segundos ativado — redirecionando para o WhatsApp Web."
        })

        if (options.onHoldWaWeb) {
          options.onHoldWaWeb()
          return
        }

        const url = options.getWaUrl?.()
        if (url && typeof window !== "undefined") {
          const win = window.open(url, "_blank")
          if (!win) {
            el.__waPendingUrl = url
          }
        }
      }, holdMs)
    },
    onPointerUp: (e: any) => {
      if (options.stopPropagation !== false) {
        e.stopPropagation()
      }
      const el = e.currentTarget as any
      clearHoldTimer(el)
      if (el && el.__waPendingUrl && typeof window !== "undefined") {
        const url = el.__waPendingUrl
        el.__waPendingUrl = null
        window.open(url, "_blank")
      }
    },
    onPointerLeave: (e: any) => {
      clearHoldTimer(e.currentTarget)
    },
    onPointerCancel: (e: any) => {
      clearHoldTimer(e.currentTarget)
    },
    onContextMenu: (e: any) => {
      const el = e.currentTarget as any
      if (el && (el.__waHoldTimer || el.__waHoldTriggered)) {
        e.preventDefault()
      }
    },
    onClick: (e: any) => {
      if (options.stopPropagation !== false) {
        e.stopPropagation()
      }
      const el = e.currentTarget as any
      clearHoldTimer(el)
      if (el && el.__waHoldTriggered) {
        e.preventDefault()
        el.__waHoldTriggered = false
        if (el.__waPendingUrl && typeof window !== "undefined") {
          const url = el.__waPendingUrl
          el.__waPendingUrl = null
          window.open(url, "_blank")
        }
        return
      }
      options.onClickZapi(e)
    }
  }
}


