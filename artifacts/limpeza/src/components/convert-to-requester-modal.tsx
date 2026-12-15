import { useEffect, useId, useRef, useState } from "react"
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatPhoneForWhatsAppCheck, formatSmartPhone } from "@/lib/phone-mask"
import { phonesMatchBr } from "@/pages/agency-guest-credential"
import { saveRequesterDeviceToken } from "@/lib/requester-portal-memory"

export interface ConvertToRequesterResult {
  ok: boolean
  success: boolean
  locatorCode: string
  requesterPortalToken: string
  requesterPortalUrl: string
  guestPortalUrl: string
  preCheckinUrl: string
  dispatchedGuestStages?: string[]
  requesterNotified?: boolean
  message?: string
}

interface ConvertToRequesterModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  reservationCode: string
  flatNumber?: string | number
  guestCount?: number
  channelLabel?: string
  initialRequesterName?: string
  initialRequesterPhone?: string
  initialRequesterEmail?: string
  onConverted: (result: ConvertToRequesterResult) => void
}

type FieldKey =
  | "guestName"
  | "guestPhone"
  | "guest2Name"
  | "guest2Phone"
  | "guest3Name"
  | "guest3Phone"
  | "requesterName"
  | "requesterPhone"
  | "requesterEmail"

type WaCheckState = "idle" | "checking" | "valid" | "invalid"

function normalizePhonePayload(raw: string): { payload: string; digits: string; isIntl: boolean } {
  const s = String(raw || "").trim()
  if (!s) return { payload: "", digits: "", isIntl: false }
  const isIntl = s.startsWith("+") && !s.slice(1).replace(/\D/g, "").startsWith("55")
  const payload = isIntl ? `+${s.slice(1).replace(/\D/g, "")}` : s.replace(/\D/g, "")
  return { payload, digits: payload.replace(/\D/g, ""), isIntl }
}

function isFullNameValid(raw: string): boolean {
  const clean = String(raw || "").trim()
  if (!clean) return false
  const parts = clean.split(/\s+/).filter(Boolean)
  return parts.length >= 2 && clean.length >= 4
}

export function ConvertToRequesterBanner({
  onClick,
  compact = false,
}: {
  onClick: () => void
  compact?: boolean
}) {
  return (
    <section
      aria-label="Reserva feita para outra pessoa"
      className={`rounded-[22px] bg-[#FAF7F2] border border-[#C5A059]/55 shadow-sm shadow-[#091E26]/5 ${
        compact ? "p-3.5 sm:p-4" : "p-4 sm:p-5"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0 shadow-xs">
            <UserPlus className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#8C6D32] block">
              Reservou para outra pessoa?
            </span>
            <h2 className="text-sm sm:text-[15px] font-extrabold text-[#091E26] leading-snug">
              Não é você quem vai se hospedar nesta reserva?
            </h2>
            <p className="text-xs text-[#475569] leading-relaxed">
              Informe o nome e o WhatsApp do hóspede real. Seu painel se torna o{" "}
              <strong className="text-[#0F3D4C]">Portal do Solicitante</strong> e enviamos o acesso do flat diretamente para ele.
            </p>
          </div>
        </div>

        <Button
          type="button"
          onClick={onClick}
          className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] active:scale-[0.99] text-white border border-[#C5A059]/45 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shrink-0 shadow-sm cursor-pointer transition-all"
        >
          <Users className="w-4 h-4 text-[#E5C98B] shrink-0" aria-hidden="true" />
          <span>Não sou eu o hóspede</span>
          <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
        </Button>
      </div>
    </section>
  )
}

export function ConvertToRequesterModal({
  open,
  onOpenChange,
  reservationCode,
  flatNumber,
  guestCount = 1,
  channelLabel,
  initialRequesterName = "",
  initialRequesterPhone = "",
  initialRequesterEmail = "",
  onConverted,
}: ConvertToRequesterModalProps) {
  const uid = useId()
  const titleId = `${uid}-title`
  const descId = `${uid}-desc`
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const fieldRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | null>>>({})

  const effectiveGuestCount = Math.min(3, Math.max(1, Number(guestCount) || 1))

  // Form values
  const [guestName, setGuestName] = useState("")
  const [guestPhone, setGuestPhone] = useState("")
  const [g1WaStatus, setG1WaStatus] = useState<WaCheckState>("idle")

  const [guest2InformLater, setGuest2InformLater] = useState(true)
  const [guest2Name, setGuest2Name] = useState("")
  const [guest2Phone, setGuest2Phone] = useState("")
  const [g2WaStatus, setG2WaStatus] = useState<WaCheckState>("idle")

  const [guest3InformLater, setGuest3InformLater] = useState(true)
  const [guest3Name, setGuest3Name] = useState("")
  const [guest3Phone, setGuest3Phone] = useState("")
  const [g3WaStatus, setG3WaStatus] = useState<WaCheckState>("idle")

  const [requesterName, setRequesterName] = useState("")
  const [requesterPhone, setRequesterPhone] = useState("")
  const [requesterEmail, setRequesterEmail] = useState("")
  const [showRequesterEdit, setShowRequesterEdit] = useState(false)

  // Validation & submission state (errors appear only after blur or submit)
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({})
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [liveStatus, setLiveStatus] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Synchronize native <dialog> showModal() / close() with React `open` prop
  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return

    if (open) {
      // Reset fields cleanly each time modal opens
      setGuestName("")
      setGuestPhone("")
      setG1WaStatus("idle")
      setGuest2InformLater(true)
      setGuest2Name("")
      setGuest2Phone("")
      setG2WaStatus("idle")
      setGuest3InformLater(true)
      setGuest3Name("")
      setGuest3Phone("")
      setG3WaStatus("idle")

      const initName = String(initialRequesterName || "").trim()
      const initPhone = initialRequesterPhone ? formatSmartPhone(initialRequesterPhone) : ""
      const initEmail = String(initialRequesterEmail || "").trim()
      setRequesterName(initName)
      setRequesterPhone(initPhone)
      setRequesterEmail(initEmail)
      // Open requester section automatically if name looks single-word / incomplete or phone is missing
      const needsRequesterReview = !initName || initName.split(/\s+/).filter(Boolean).length < 2 || !initPhone
      setShowRequesterEdit(needsRequesterReview)

      setTouched({})
      setErrors({})
      setFormError(null)
      setLiveStatus("")
      setSubmitting(false)

      if (!dlg.open) {
        dlg.showModal()
      }
      // Focus the first required input right after top-layer promotion
      requestAnimationFrame(() => {
        fieldRefs.current.guestName?.focus()
      })
    } else if (dlg.open) {
      dlg.close()
    }
  }, [open, initialRequesterName, initialRequesterPhone, initialRequesterEmail])

  const handleNativeClose = () => {
    const dlg = dialogRef.current
    if (dlg) {
      dlg.returnValue = ""
    }
    if (open) {
      onOpenChange(false)
    }
  }

  const handleRequestClose = () => {
    if (submitting) return
    const dlg = dialogRef.current
    if (dlg && dlg.open) {
      dlg.close("cancel")
    } else {
      onOpenChange(false)
    }
  }

  const setFieldError = (key: FieldKey, msg?: string) => {
    setErrors((prev) => {
      if (!msg) {
        if (!(key in prev)) return prev
        const next = { ...prev }
        delete next[key]
        return next
      }
      return { ...prev, [key]: msg }
    })
  }

  const clearFieldErrorOnInput = (key: FieldKey) => {
    if (errors[key]) {
      setFieldError(key, undefined)
    }
    if (formError) setFormError(null)
  }

  const validateSingleField = (
    key: FieldKey,
    overrides?: Partial<{
      guestName: string
      guestPhone: string
      guest2Name: string
      guest2Phone: string
      guest2InformLater: boolean
      guest3Name: string
      guest3Phone: string
      guest3InformLater: boolean
      requesterName: string
      requesterPhone: string
      requesterEmail: string
    }>
  ): string | undefined => {
    const vals = {
      guestName,
      guestPhone,
      guest2Name,
      guest2Phone,
      guest2InformLater,
      guest3Name,
      guest3Phone,
      guest3InformLater,
      requesterName,
      requesterPhone,
      requesterEmail,
      ...overrides,
    }
    const reqP = normalizePhonePayload(vals.requesterPhone || initialRequesterPhone)
    const g1P = normalizePhonePayload(vals.guestPhone)
    const g2P = normalizePhonePayload(vals.guest2Phone)
    const g3P = normalizePhonePayload(vals.guest3Phone)

    switch (key) {
      case "guestName":
        if (!isFullNameValid(vals.guestName)) {
          return "Informe o nome completo (nome e sobrenome) do hóspede."
        }
        return undefined

      case "guestPhone":
        if (!g1P.digits || g1P.digits.length < (g1P.isIntl ? 8 : 10)) {
          return "Informe um WhatsApp válido com DDD (ex.: (22) 99999-9999)."
        }
        if (
          (reqP.digits.length >= 8 && phonesMatchBr(g1P.payload, reqP.payload)) ||
          (initialRequesterPhone && phonesMatchBr(g1P.payload, initialRequesterPhone))
        ) {
          return "Este número é o seu de solicitante. Informe o WhatsApp real de quem vai se hospedar."
        }
        return undefined

      case "guest2Name":
        if (effectiveGuestCount >= 2 && !vals.guest2InformLater && !isFullNameValid(vals.guest2Name)) {
          return "Informe nome e sobrenome do Hóspede 2 ou marque 'Informar depois'."
        }
        return undefined

      case "guest2Phone":
        if (effectiveGuestCount >= 2 && !vals.guest2InformLater) {
          if (!g2P.digits || g2P.digits.length < (g2P.isIntl ? 8 : 10)) {
            return "Informe o WhatsApp com DDD do Hóspede 2 ou marque 'Informar depois'."
          }
          if (g1P.digits.length >= 8 && phonesMatchBr(g2P.payload, g1P.payload)) {
            return "O WhatsApp do Hóspede 2 precisa ser diferente do Hóspede 1."
          }
          if (reqP.digits.length >= 8 && phonesMatchBr(g2P.payload, reqP.payload)) {
            return "O WhatsApp do Hóspede 2 não pode ser o número do solicitante."
          }
        }
        return undefined

      case "guest3Name":
        if (effectiveGuestCount >= 3 && !vals.guest3InformLater && !isFullNameValid(vals.guest3Name)) {
          return "Informe nome e sobrenome do Hóspede 3 ou marque 'Informar depois'."
        }
        return undefined

      case "guest3Phone":
        if (effectiveGuestCount >= 3 && !vals.guest3InformLater) {
          if (!g3P.digits || g3P.digits.length < (g3P.isIntl ? 8 : 10)) {
            return "Informe o WhatsApp com DDD do Hóspede 3 ou marque 'Informar depois'."
          }
          if (
            (g1P.digits.length >= 8 && phonesMatchBr(g3P.payload, g1P.payload)) ||
            (!vals.guest2InformLater && g2P.digits.length >= 8 && phonesMatchBr(g3P.payload, g2P.payload))
          ) {
            return "O WhatsApp do Hóspede 3 deve ser exclusivo deste acompanhante."
          }
          if (reqP.digits.length >= 8 && phonesMatchBr(g3P.payload, reqP.payload)) {
            return "O WhatsApp do Hóspede 3 não pode ser o número do solicitante."
          }
        }
        return undefined

      case "requesterName":
        if (!vals.requesterName.trim() || vals.requesterName.trim().length < 2) {
          return "Informe o seu nome como solicitante da reserva."
        }
        return undefined

      case "requesterPhone":
        if (reqP.digits && reqP.digits.length < (reqP.isIntl ? 8 : 10)) {
          return "Informe o seu WhatsApp completo com DDD."
        }
        return undefined

      case "requesterEmail": {
        const em = vals.requesterEmail.trim()
        if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
          return "Informe um endereço de e-mail válido ou deixe em branco."
        }
        return undefined
      }
    }
  }

  const verifyWhatsAppPhone = async (rawPhone: string, slot: 1 | 2 | 3) => {
    const parsed = normalizePhonePayload(rawPhone)
    const setSt = slot === 1 ? setG1WaStatus : slot === 2 ? setG2WaStatus : setG3WaStatus
    const fieldKey: FieldKey = slot === 1 ? "guestPhone" : slot === 2 ? "guest2Phone" : "guest3Phone"

    if (!parsed.digits || parsed.digits.length < (parsed.isIntl ? 8 : 10)) {
      setSt("idle")
      return
    }
    const localErr = validateSingleField(fieldKey)
    if (localErr) {
      setSt("idle")
      return
    }

    const queryPhone = formatPhoneForWhatsAppCheck(rawPhone)
    if (!queryPhone || queryPhone.length < 8) {
      setSt("idle")
      return
    }

    setSt("checking")
    try {
      const res = await fetch(`/api/whatsapp/phone-exists/${encodeURIComponent(queryPhone)}`)
      const json = await res.json().catch(() => null)
      if (json && json.checked) {
        if (json.exists === false) {
          setSt("invalid")
          const errMsg = "Este número não possui conta ativa no WhatsApp. Verifique os dígitos para enviarmos o acesso ao hóspede."
          setFieldError(fieldKey, errMsg)
          setLiveStatus(errMsg)
        } else {
          setSt("valid")
        }
      } else {
        setSt("idle")
      }
    } catch {
      setSt("idle")
    }
  }

  const handleFieldBlur = (key: FieldKey) => {
    setTouched((prev) => ({ ...prev, [key]: true }))
    const msg = validateSingleField(key)
    setFieldError(key, msg)
    if (msg) {
      setLiveStatus(msg)
    } else if (key === "guestPhone") {
      void verifyWhatsAppPhone(guestPhone, 1)
    } else if (key === "guest2Phone" && !guest2InformLater) {
      void verifyWhatsAppPhone(guest2Phone, 2)
    } else if (key === "guest3Phone" && !guest3InformLater) {
      void verifyWhatsAppPhone(guest3Phone, 3)
    }
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (submitting) return

    const keysToValidate: FieldKey[] = ["guestName", "guestPhone"]
    if (effectiveGuestCount >= 2 && !guest2InformLater) {
      keysToValidate.push("guest2Name", "guest2Phone")
    }
    if (effectiveGuestCount >= 3 && !guest3InformLater) {
      keysToValidate.push("guest3Name", "guest3Phone")
    }
    keysToValidate.push("requesterName", "requesterPhone", "requesterEmail")

    const nextErrors: Partial<Record<FieldKey, string>> = {}
    const nextTouched: Partial<Record<FieldKey, boolean>> = { ...touched }
    let firstInvalidKey: FieldKey | null = null

    for (const k of keysToValidate) {
      nextTouched[k] = true
      const err = validateSingleField(k)
      if (err) {
        nextErrors[k] = err
        if (!firstInvalidKey) firstInvalidKey = k
      }
    }

    if (g1WaStatus === "invalid" && !nextErrors.guestPhone) {
      nextErrors.guestPhone = "Este número não possui conta ativa no WhatsApp."
      if (!firstInvalidKey) firstInvalidKey = "guestPhone"
    }
    if (effectiveGuestCount >= 2 && !guest2InformLater && g2WaStatus === "invalid" && !nextErrors.guest2Phone) {
      nextErrors.guest2Phone = "O WhatsApp do Hóspede 2 não possui conta ativa."
      if (!firstInvalidKey) firstInvalidKey = "guest2Phone"
    }
    if (effectiveGuestCount >= 3 && !guest3InformLater && g3WaStatus === "invalid" && !nextErrors.guest3Phone) {
      nextErrors.guest3Phone = "O WhatsApp do Hóspede 3 não possui conta ativa."
      if (!firstInvalidKey) firstInvalidKey = "guest3Phone"
    }

    setTouched(nextTouched)
    setErrors(nextErrors)

    if (firstInvalidKey) {
      if (firstInvalidKey.startsWith("requester") && !showRequesterEdit) {
        setShowRequesterEdit(true)
      }
      const errSummary = nextErrors[firstInvalidKey] || "Confira os campos destacados antes de continuar."
      setFormError(errSummary)
      setLiveStatus(errSummary)
      requestAnimationFrame(() => {
        fieldRefs.current[firstInvalidKey!]?.focus()
      })
      return
    }

    setSubmitting(true)
    setFormError(null)
    setLiveStatus("Salvando hóspede e preparando o Portal do Solicitante...")

    try {
      const g1P = normalizePhonePayload(guestPhone)
      const g2P = normalizePhonePayload(guest2Phone)
      const g3P = normalizePhonePayload(guest3Phone)
      const reqP = normalizePhonePayload(requesterPhone)

      const res = await fetch(
        `/api/pms/guest-portal/${encodeURIComponent(reservationCode)}/convert-to-requester`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requesterName: requesterName.trim(),
            requesterPhone: reqP.payload || undefined,
            requesterEmail: requesterEmail.trim() || "",
            guestName: guestName.trim(),
            guestPhone: g1P.payload,
            ...(effectiveGuestCount >= 2
              ? {
                  guest2InformLater,
                  guest2Name: guest2InformLater ? "" : guest2Name.trim(),
                  guest2Phone: guest2InformLater ? "" : g2P.payload,
                }
              : {}),
            ...(effectiveGuestCount >= 3
              ? {
                  guest3InformLater,
                  guest3Name: guest3InformLater ? "" : guest3Name.trim(),
                  guest3Phone: guest3InformLater ? "" : g3P.payload,
                }
              : {}),
          }),
        }
      )

      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        const msg = json?.error || "Não foi possível concluir a conversão agora. Tente novamente."
        setFormError(msg)
        setLiveStatus(msg)
        const serverField = json?.field as FieldKey | undefined
        if (serverField) {
          if (serverField.startsWith("requester")) setShowRequesterEdit(true)
          setErrors((prev) => ({ ...prev, [serverField]: msg }))
          requestAnimationFrame(() => {
            fieldRefs.current[serverField]?.focus()
          })
        }
        setSubmitting(false)
        return
      }

      if (json.requesterPortalToken) {
        saveRequesterDeviceToken(json.locatorCode || reservationCode, json.requesterPortalToken)
      }

      setLiveStatus("Conversão concluída! Abrindo seu Portal do Solicitante...")
      const dlg = dialogRef.current
      if (dlg && dlg.open) {
        dlg.close("submitted")
      }
      onOpenChange(false)
      onConverted(json as ConvertToRequesterResult)
    } catch {
      const msg = "Erro de conexão ao salvar os dados. Verifique sua internet e tente novamente."
      setFormError(msg)
      setLiveStatus(msg)
      setSubmitting(false)
    }
  }

  const renderWaIndicator = (status: WaCheckState) => {
    if (status === "checking") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F3D4C] mt-1">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
          <span>Verificando WhatsApp...</span>
        </span>
      )
    }
    if (status === "valid") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 mt-1">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>WhatsApp verificado</span>
        </span>
      )
    }
    return null
  }

  const getFieldDescribedBy = (hintId: string | null, errorKey: FieldKey, errorId: string): string | undefined => {
    const ids: string[] = []
    if (hintId) ids.push(hintId)
    if (errors[errorKey]) ids.push(errorId)
    return ids.length ? ids.join(" ") : undefined
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClose={handleNativeClose}
      {...({ closedby: "closerequest" } as Record<string, string>)}
      className="cf-native-modal m-auto w-[calc(100%-1.5rem)] max-w-lg max-h-[90dvh] rounded-[24px] p-0 border border-[#C5A059]/45 bg-white text-[#1E293B] shadow-2xl overflow-hidden"
    >
      {/* Single polite live region for dynamic validation & status updates */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* Header Executivo Dark Petróleo */}
      <div className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white px-5 py-4 sm:px-6 sm:py-5 border-b border-[#C5A059]/40 flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[#E5C98B]">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Reserva para Terceiro{flatNumber ? ` • Flat ${flatNumber}` : ""}
              {channelLabel ? ` • ${channelLabel}` : ""}
            </span>
          </span>
          <h1 id={titleId} className="text-lg sm:text-xl font-extrabold tracking-tight text-white leading-tight">
            Informar o hóspede real
          </h1>
          <p id={descId} className="text-xs text-slate-200/90 leading-relaxed">
            Você passa a ser o <strong className="text-white">Solicitante</strong> (com acesso exclusivo ao financeiro, recibo e acompanhamento) e o hóspede recebe o link direto no WhatsApp.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRequestClose}
          disabled={submitting}
          aria-label="Fechar janela"
          className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5C98B] disabled:opacity-50"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Scrollable Form Body */}
      <form
        method="POST"
        onSubmit={handleSubmit}
        noValidate
        className="overflow-y-auto max-h-[calc(90dvh-132px)] px-5 py-5 sm:px-6 space-y-5"
      >
        {formError && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        {/* Grupo 1: Dados do Hóspede Principal */}
        <fieldset className="space-y-3.5 border-0 p-0 m-0">
          <legend className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#0F3D4C] flex items-center gap-1.5 mb-2">
            <UserCheck className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
            <span>Quem vai se hospedar {effectiveGuestCount > 1 ? "(Hóspede 1 • Titular)" : ""}</span>
          </legend>

          <div className="space-y-1">
            <label htmlFor={`${uid}-g1-name`} className="block text-xs font-bold text-[#091E26]">
              Nome completo do hóspede <span className="text-rose-600" aria-hidden="true">*</span>
            </label>
            <span id={`${uid}-g1-name-hint`} className="block text-[11px] text-[#475569]">
              Nome e sobrenome conforme documento de identificação.
            </span>
            <input
              ref={(el) => {
                fieldRefs.current.guestName = el
              }}
              id={`${uid}-g1-name`}
              name="guestName"
              type="text"
              autoComplete="off"
              enterKeyHint="next"
              required
              value={guestName}
              onChange={(e) => {
                setGuestName(e.target.value)
                clearFieldErrorOnInput("guestName")
              }}
              onBlur={() => handleFieldBlur("guestName")}
              aria-invalid={errors.guestName ? "true" : "false"}
              aria-describedby={getFieldDescribedBy(`${uid}-g1-name-hint`, "guestName", `${uid}-g1-name-err`)}
              placeholder="Ex.: João Carlos da Silva"
              className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] transition-colors ${
                errors.guestName ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1] hover:border-[#0F3D4C]/60"
              }`}
            />
            {errors.guestName && (
              <p id={`${uid}-g1-name-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errors.guestName}</span>
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label htmlFor={`${uid}-g1-phone`} className="block text-xs font-bold text-[#091E26]">
              WhatsApp do hóspede (com DDD) <span className="text-rose-600" aria-hidden="true">*</span>
            </label>
            <span id={`${uid}-g1-phone-hint`} className="block text-[11px] text-[#475569]">
              Enviaremos as instruções do flat e o link do Pré-Check-in neste WhatsApp.
            </span>
            <input
              ref={(el) => {
                fieldRefs.current.guestPhone = el
              }}
              id={`${uid}-g1-phone`}
              name="guestPhone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint={effectiveGuestCount > 1 ? "next" : "done"}
              required
              value={guestPhone}
              onChange={(e) => {
                setGuestPhone(formatSmartPhone(e.target.value))
                setG1WaStatus("idle")
                clearFieldErrorOnInput("guestPhone")
              }}
              onBlur={() => handleFieldBlur("guestPhone")}
              aria-invalid={errors.guestPhone ? "true" : "false"}
              aria-describedby={getFieldDescribedBy(`${uid}-g1-phone-hint`, "guestPhone", `${uid}-g1-phone-err`)}
              placeholder="(22) 99999-9999"
              className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] transition-colors ${
                errors.guestPhone ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1] hover:border-[#0F3D4C]/60"
              }`}
            />
            {renderWaIndicator(g1WaStatus)}
            {errors.guestPhone && (
              <p id={`${uid}-g1-phone-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errors.guestPhone}</span>
              </p>
            )}
          </div>
        </fieldset>

        {/* Grupo 2: Acompanhantes (quando reserva tem 2 ou 3 hóspedes) */}
        {effectiveGuestCount >= 2 && (
          <fieldset className="space-y-3 border-t border-[#E7E0D5] pt-4 m-0 px-0 pb-0">
            <legend className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#0F3D4C] flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#C5A059] shrink-0" aria-hidden="true" />
              <span>Acompanhantes ({effectiveGuestCount} hóspedes na reserva)</span>
            </legend>

            {/* Hóspede 2 */}
            <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#091E26]">Hóspede 2 (Acompanhante)</span>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F3D4C] cursor-pointer select-none min-h-[32px]">
                  <input
                    type="checkbox"
                    checked={guest2InformLater}
                    onChange={(e) => {
                      setGuest2InformLater(e.target.checked)
                      if (e.target.checked) {
                        setFieldError("guest2Name", undefined)
                        setFieldError("guest2Phone", undefined)
                      }
                    }}
                    className="w-4 h-4 rounded accent-[#0F3D4C]"
                  />
                  <span>Informar depois no Portal</span>
                </label>
              </div>

              {!guest2InformLater && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor={`${uid}-g2-name`} className="block text-xs font-bold text-[#091E26]">
                      Nome completo do Hóspede 2 <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={(el) => {
                        fieldRefs.current.guest2Name = el
                      }}
                      id={`${uid}-g2-name`}
                      name="guest2Name"
                      type="text"
                      autoComplete="off"
                      enterKeyHint="next"
                      required
                      value={guest2Name}
                      onChange={(e) => {
                        setGuest2Name(e.target.value)
                        clearFieldErrorOnInput("guest2Name")
                      }}
                      onBlur={() => handleFieldBlur("guest2Name")}
                      aria-invalid={errors.guest2Name ? "true" : "false"}
                      aria-describedby={getFieldDescribedBy(null, "guest2Name", `${uid}-g2-name-err`)}
                      placeholder="Ex.: Maria Oliveira"
                      className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                        errors.guest2Name ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                      }`}
                    />
                    {errors.guest2Name && (
                      <p id={`${uid}-g2-name-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{errors.guest2Name}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label htmlFor={`${uid}-g2-phone`} className="block text-xs font-bold text-[#091E26]">
                      WhatsApp do Hóspede 2 (com DDD) <span className="text-rose-600" aria-hidden="true">*</span>
                    </label>
                    <input
                      ref={(el) => {
                        fieldRefs.current.guest2Phone = el
                      }}
                      id={`${uid}-g2-phone`}
                      name="guest2Phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="next"
                      required
                      value={guest2Phone}
                      onChange={(e) => {
                        setGuest2Phone(formatSmartPhone(e.target.value))
                        setG2WaStatus("idle")
                        clearFieldErrorOnInput("guest2Phone")
                      }}
                      onBlur={() => handleFieldBlur("guest2Phone")}
                      aria-invalid={errors.guest2Phone ? "true" : "false"}
                      aria-describedby={getFieldDescribedBy(null, "guest2Phone", `${uid}-g2-phone-err`)}
                      placeholder="(22) 99999-9999"
                      className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                        errors.guest2Phone ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                      }`}
                    />
                    {renderWaIndicator(g2WaStatus)}
                    {errors.guest2Phone && (
                      <p id={`${uid}-g2-phone-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{errors.guest2Phone}</span>
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Hóspede 3 */}
            {effectiveGuestCount >= 3 && (
              <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E7E0D5] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#091E26]">Hóspede 3 (Acompanhante)</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F3D4C] cursor-pointer select-none min-h-[32px]">
                    <input
                      type="checkbox"
                      checked={guest3InformLater}
                      onChange={(e) => {
                        setGuest3InformLater(e.target.checked)
                        if (e.target.checked) {
                          setFieldError("guest3Name", undefined)
                          setFieldError("guest3Phone", undefined)
                        }
                      }}
                      className="w-4 h-4 rounded accent-[#0F3D4C]"
                    />
                    <span>Informar depois no Portal</span>
                  </label>
                </div>

                {!guest3InformLater && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label htmlFor={`${uid}-g3-name`} className="block text-xs font-bold text-[#091E26]">
                        Nome completo do Hóspede 3 <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <input
                        ref={(el) => {
                          fieldRefs.current.guest3Name = el
                        }}
                        id={`${uid}-g3-name`}
                        name="guest3Name"
                        type="text"
                        autoComplete="off"
                        enterKeyHint="next"
                        required
                        value={guest3Name}
                        onChange={(e) => {
                          setGuest3Name(e.target.value)
                          clearFieldErrorOnInput("guest3Name")
                        }}
                        onBlur={() => handleFieldBlur("guest3Name")}
                        aria-invalid={errors.guest3Name ? "true" : "false"}
                        aria-describedby={getFieldDescribedBy(null, "guest3Name", `${uid}-g3-name-err`)}
                        placeholder="Ex.: Pedro Henrique Lima"
                        className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                          errors.guest3Name ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                        }`}
                      />
                      {errors.guest3Name && (
                        <p id={`${uid}-g3-name-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{errors.guest3Name}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label htmlFor={`${uid}-g3-phone`} className="block text-xs font-bold text-[#091E26]">
                        WhatsApp do Hóspede 3 (com DDD) <span className="text-rose-600" aria-hidden="true">*</span>
                      </label>
                      <input
                        ref={(el) => {
                          fieldRefs.current.guest3Phone = el
                        }}
                        id={`${uid}-g3-phone`}
                        name="guest3Phone"
                        type="tel"
                        inputMode="tel"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        required
                        value={guest3Phone}
                        onChange={(e) => {
                          setGuest3Phone(formatSmartPhone(e.target.value))
                          setG3WaStatus("idle")
                          clearFieldErrorOnInput("guest3Phone")
                        }}
                        onBlur={() => handleFieldBlur("guest3Phone")}
                        aria-invalid={errors.guest3Phone ? "true" : "false"}
                        aria-describedby={getFieldDescribedBy(null, "guest3Phone", `${uid}-g3-phone-err`)}
                        placeholder="(22) 99999-9999"
                        className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                          errors.guest3Phone ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                        }`}
                      />
                      {renderWaIndicator(g3WaStatus)}
                      {errors.guest3Phone && (
                        <p id={`${uid}-g3-phone-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{errors.guest3Phone}</span>
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </fieldset>
        )}

        {/* Grupo 3: Seus Dados como Solicitante (herdados da reserva, editáveis se necessário) */}
        <fieldset className="border-t border-[#E7E0D5] pt-4 m-0 px-0 pb-0 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <legend className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#475569]">
              Seus dados como Solicitante
            </legend>
            <button
              type="button"
              aria-expanded={showRequesterEdit}
              aria-controls={`${uid}-req-fields`}
              onClick={() => setShowRequesterEdit((prev) => !prev)}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#0F3D4C] hover:text-[#091E26] px-2 py-1 rounded-lg hover:bg-[#FAF7F2] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
            >
              <span>{showRequesterEdit ? "Ocultar campos" : "Conferir / editar"}</span>
              {showRequesterEdit ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {!showRequesterEdit && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="text-[#091E26]">{requesterName || "Solicitante"}</strong>
              {requesterPhone && <span>• {requesterPhone}</span>}
              {requesterEmail && <span className="truncate">• {requesterEmail}</span>}
            </div>
          )}

          {showRequesterEdit && (
            <div id={`${uid}-req-fields`} className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
              <div className="space-y-1">
                <label htmlFor={`${uid}-req-name`} className="block text-xs font-bold text-[#091E26]">
                  Seu nome (Solicitante) <span className="text-rose-600" aria-hidden="true">*</span>
                </label>
                <input
                  ref={(el) => {
                    fieldRefs.current.requesterName = el
                  }}
                  id={`${uid}-req-name`}
                  name="requesterName"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  required
                  value={requesterName}
                  onChange={(e) => {
                    setRequesterName(e.target.value)
                    clearFieldErrorOnInput("requesterName")
                  }}
                  onBlur={() => handleFieldBlur("requesterName")}
                  aria-invalid={errors.requesterName ? "true" : "false"}
                  aria-describedby={getFieldDescribedBy(null, "requesterName", `${uid}-req-name-err`)}
                  placeholder="Seu nome completo"
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                    errors.requesterName ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                  }`}
                />
                {errors.requesterName && (
                  <p id={`${uid}-req-name-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errors.requesterName}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor={`${uid}-req-phone`} className="block text-xs font-bold text-[#091E26]">
                  Seu WhatsApp (para receber o link do Portal do Solicitante)
                </label>
                <input
                  ref={(el) => {
                    fieldRefs.current.requesterPhone = el
                  }}
                  id={`${uid}-req-phone`}
                  name="requesterPhone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  value={requesterPhone}
                  onChange={(e) => {
                    setRequesterPhone(formatSmartPhone(e.target.value))
                    clearFieldErrorOnInput("requesterPhone")
                  }}
                  onBlur={() => handleFieldBlur("requesterPhone")}
                  aria-invalid={errors.requesterPhone ? "true" : "false"}
                  aria-describedby={getFieldDescribedBy(null, "requesterPhone", `${uid}-req-phone-err`)}
                  placeholder="(22) 99999-9999"
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                    errors.requesterPhone ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                  }`}
                />
                {errors.requesterPhone && (
                  <p id={`${uid}-req-phone-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errors.requesterPhone}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor={`${uid}-req-email`} className="block text-xs font-bold text-[#091E26]">
                  Seu e-mail <span className="text-[#64748B] font-normal">(opcional — para recibo/NFS-e)</span>
                </label>
                <input
                  ref={(el) => {
                    fieldRefs.current.requesterEmail = el
                  }}
                  id={`${uid}-req-email`}
                  name="requesterEmail"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  value={requesterEmail}
                  onChange={(e) => {
                    setRequesterEmail(e.target.value)
                    clearFieldErrorOnInput("requesterEmail")
                  }}
                  onBlur={() => handleFieldBlur("requesterEmail")}
                  aria-invalid={errors.requesterEmail ? "true" : "false"}
                  aria-describedby={getFieldDescribedBy(null, "requesterEmail", `${uid}-req-email-err`)}
                  placeholder="seuemail@exemplo.com"
                  className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-base text-[#091E26] bg-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C] ${
                    errors.requesterEmail ? "border-rose-500 bg-rose-50/40" : "border-[#CBD5E1]"
                  }`}
                />
                {errors.requesterEmail && (
                  <p id={`${uid}-req-email-err`} className="text-xs font-semibold text-rose-700 flex items-start gap-1.5 pt-0.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{errors.requesterEmail}</span>
                  </p>
                )}
              </div>
            </div>
          )}
        </fieldset>

        {/* Rodapé de Ação */}
        <div className="pt-2 border-t border-[#EFEAE2] flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={handleRequestClose}
            className="w-full sm:w-auto min-h-[48px] px-4 rounded-xl border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#1E293B] font-bold text-sm cursor-pointer"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold text-sm inline-flex items-center justify-center gap-2 shadow-md cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                <span>Salvando e enviando acesso...</span>
              </>
            ) : (
              <>
                <span>Confirmar e virar Solicitante</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
