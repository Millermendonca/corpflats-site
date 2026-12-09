import { useState, useEffect, useRef, useId } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  FileText,
  Building2,
  User,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Search,
  Pencil,
  Sparkles,
  Check
} from "lucide-react"

export interface CheckoutPublicNfseInvoice {
  id: number | string
  numeroNfse: string
  chaveAcesso?: string
  codigoVerificacao?: string
  dataEmissao?: string
  valorServico: number
  tomadorNome?: string
  tomadorCpfCnpj?: string
  pdfUrl: string
  danfseUrl?: string
  xmlUrl?: string
  isConsolidated?: boolean
}

interface CpfProfile {
  hasValidCpf: boolean
  cpf: string
  name: string
  email: string
  phone: string
}

interface CnpjProfile {
  hasValidCnpj: boolean
  cnpj: string
  razaoSocial: string
  nomeFantasia: string
  email: string
  phone?: string
  companyId: number | null
}

interface CheckoutNfseContext {
  eligible: boolean
  hiddenByPrivacy?: boolean
  canEmitNow: boolean
  blockedReason?: string | null
  reservationCode: string
  flatNumber: string
  isCheckedOut: boolean
  accommodationAmount: number
  preferredRecipientType: "guest" | "company"
  autoEmitInvoice: boolean
  existingInvoice: CheckoutPublicNfseInvoice | null
  cpfProfile: CpfProfile
  cnpjProfile: CnpjProfile
}

interface CheckoutNfseRequestCardProps {
  code: string
  /** Callback opcional para o portal do hóspede recarregar a lista de documentos após emissão */
  onInvoiceEmitted?: (invoice: CheckoutPublicNfseInvoice) => void
  /** Quando true, exibe a visualização da nota automaticamente se já estiver emitida */
  autoOpenPreviewIfEmitted?: boolean
  /** Variante visual (padrão light executivo CorpFlats) */
  className?: string
}

function onlyDigits(val: string): string {
  return String(val || "").replace(/\D/g, "")
}

function formatCpfMask(raw: string): string {
  const d = onlyDigits(raw).slice(0, 11)
  if (d.length <= 3) return d
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
}

function formatCnpjMask(raw: string): string {
  const d = onlyDigits(raw).slice(0, 14)
  if (d.length <= 2) return d
  if (d.length <= 5) return `${d.slice(0, 2)}.${d.slice(2)}`
  if (d.length <= 8) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`
  if (d.length <= 12) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

function formatDocDisplay(raw?: string): string {
  const d = onlyDigits(raw || "")
  if (d.length === 11) return formatCpfMask(d)
  if (d.length === 14) return formatCnpjMask(d)
  return raw || ""
}

function isValidCpfClient(raw: string): boolean {
  const cpf = onlyDigits(raw)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false
  let sum = 0
  for (let i = 0; i < 9; i++) sum += parseInt(cpf.charAt(i), 10) * (10 - i)
  let rev = 11 - (sum % 11)
  if (rev === 10 || rev === 11) rev = 0
  if (rev !== parseInt(cpf.charAt(9), 10)) return false
  sum = 0
  for (let i = 0; i < 10; i++) sum += parseInt(cpf.charAt(i), 10) * (11 - i)
  rev = 11 - (sum % 11)
  if (rev === 10 || rev === 11) rev = 0
  return rev === parseInt(cpf.charAt(10), 10)
}

function isValidCnpjClient(raw: string): boolean {
  const cnpj = onlyDigits(raw)
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false
  const calc = (base: string, weights: number[]) => {
    let sum = 0
    for (let i = 0; i < weights.length; i++) {
      sum += parseInt(base.charAt(i), 10) * weights[i]
    }
    const rem = sum % 11
    return rem < 2 ? 0 : 11 - rem
  }
  const d1 = calc(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  if (d1 !== parseInt(cnpj.charAt(12), 10)) return false
  const d2 = calc(cnpj.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  return d2 === parseInt(cnpj.charAt(13), 10)
}

function formatMoneyBr(val: number): string {
  return Number(val || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })
}

export function CheckoutNfseRequestCard({
  code,
  onInvoiceEmitted,
  autoOpenPreviewIfEmitted = false,
  className = ""
}: CheckoutNfseRequestCardProps) {
  const uid = useId()
  const panelId = `${uid}-nfse-panel`
  const headingId = `${uid}-nfse-heading`
  const radioGuestId = `${uid}-recipient-guest`
  const radioCompanyId = `${uid}-recipient-company`
  const cpfInputId = `${uid}-cpf`
  const cpfHintId = `${uid}-cpf-hint`
  const cpfErrorId = `${uid}-cpf-error`
  const nameInputId = `${uid}-fullname`
  const nameErrorId = `${uid}-fullname-error`
  const cnpjInputId = `${uid}-cnpj`
  const cnpjHintId = `${uid}-cnpj-hint`
  const cnpjErrorId = `${uid}-cnpj-error`
  const razaoInputId = `${uid}-razao`
  const razaoErrorId = `${uid}-razao-error`
  const emailInputId = `${uid}-email`
  const emailErrorId = `${uid}-email-error`
  const autoEmitCheckboxId = `${uid}-auto-emit`
  const previewContainerId = `${uid}-danfse-preview`

  const cpfInputRef = useRef<HTMLInputElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const cnpjInputRef = useRef<HTMLInputElement | null>(null)
  const razaoInputRef = useRef<HTMLInputElement | null>(null)
  const emailInputRef = useRef<HTMLInputElement | null>(null)
  const lastLookedUpCnpjRef = useRef<string>("")

  const [loadingContext, setLoadingContext] = useState(true)
  const [ctx, setCtx] = useState<CheckoutNfseContext | null>(null)

  const [isExpanded, setIsExpanded] = useState(false)
  const [recipientType, setRecipientType] = useState<"guest" | "company">("guest")

  // Edição / preenchimento CPF
  const [editingCpf, setEditingCpf] = useState(false)
  const [cpfValue, setCpfValue] = useState("")
  const [fullNameValue, setFullNameValue] = useState("")
  const [guestEmailValue, setGuestEmailValue] = useState("")

  // Edição / preenchimento CNPJ
  const [editingCnpj, setEditingCnpj] = useState(false)
  const [cnpjValue, setCnpjValue] = useState("")
  const [razaoSocialValue, setRazaoSocialValue] = useState("")
  const [companyEmailValue, setCompanyEmailValue] = useState("")
  const [companyAddrExtras, setCompanyAddrExtras] = useState<Record<string, string>>({})
  const [lookingUpCnpj, setLookingUpCnpj] = useState(false)
  const [cnpjLookupNotice, setCnpjLookupNotice] = useState<{ kind: "success" | "info"; text: string } | null>(null)

  // Validação após interação (blur / submit) — nunca mostra erro prematuro ao digitar
  const [fieldErrors, setFieldErrors] = useState<{
    cpf?: string
    fullName?: string
    cnpj?: string
    razaoSocial?: string
    email?: string
  }>({})

  // Submissão & resultado
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitRetryNotice, setSubmitRetryNotice] = useState(false)
  const [emittedInvoice, setEmittedInvoice] = useState<CheckoutPublicNfseInvoice | null>(null)
  const [justEmittedMeta, setJustEmittedMeta] = useState<{
    whatsappSent: boolean
    emailSent: boolean
    crmSaved: boolean
    alreadyEmitted: boolean
  } | null>(null)
  const [showInlinePreview, setShowInlinePreview] = useState(false)

  // Preferência de auto-emissão para futuras hospedagens
  const [autoEmitFuture, setAutoEmitFuture] = useState(false)
  const [savingAutoEmit, setSavingAutoEmit] = useState(false)
  const [autoEmitFeedback, setAutoEmitFeedback] = useState<string | null>(null)

  // Região live única e educada para leitores de tela
  const [liveAnnouncement, setLiveAnnouncement] = useState("")

  useEffect(() => {
    if (!code) {
      setLoadingContext(false)
      return
    }
    let mounted = true
    setLoadingContext(true)

    fetch(`/api/public/checkout/nfse-context?code=${encodeURIComponent(code)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (!mounted) return
        if (!res.ok || !data?.success || !data.eligible) {
          setCtx(null)
          return
        }
        const loaded: CheckoutNfseContext = data
        setCtx(loaded)
        setRecipientType(loaded.preferredRecipientType === "company" ? "company" : "guest")
        setAutoEmitFuture(Boolean(loaded.autoEmitInvoice))

        // Pré-popula campos com o que já existir no CRM
        setCpfValue(loaded.cpfProfile?.cpf ? formatCpfMask(loaded.cpfProfile.cpf) : "")
        setFullNameValue(loaded.cpfProfile?.name || "")
        setGuestEmailValue(loaded.cpfProfile?.email || "")
        setEditingCpf(!(loaded.cpfProfile?.hasValidCpf && loaded.cpfProfile?.name))

        setCnpjValue(loaded.cnpjProfile?.cnpj ? formatCnpjMask(loaded.cnpjProfile.cnpj) : "")
        setRazaoSocialValue(loaded.cnpjProfile?.razaoSocial || "")
        setCompanyEmailValue(loaded.cnpjProfile?.email || "")
        setEditingCnpj(!(loaded.cnpjProfile?.hasValidCnpj && loaded.cnpjProfile?.razaoSocial))

        if (loaded.existingInvoice) {
          setEmittedInvoice(loaded.existingInvoice)
          const invDocLen = onlyDigits(loaded.existingInvoice.tomadorCpfCnpj || "").length
          if (invDocLen === 14) setRecipientType("company")
          else if (invDocLen === 11) setRecipientType("guest")
          setIsExpanded(true)
          if (autoOpenPreviewIfEmitted) {
            setShowInlinePreview(true)
          }
        }
      })
      .catch(() => {
        if (mounted) setCtx(null)
      })
      .finally(() => {
        if (mounted) setLoadingContext(false)
      })

    return () => {
      mounted = false
    }
  }, [code, autoOpenPreviewIfEmitted])

  const announce = (msg: string) => {
    setLiveAnnouncement("")
    setTimeout(() => setLiveAnnouncement(msg), 60)
  }

  const performCnpjLookup = async (rawCnpj: string) => {
    const clean = onlyDigits(rawCnpj)
    if (clean.length !== 14 || !isValidCnpjClient(clean)) return
    if (lastLookedUpCnpjRef.current === clean && razaoSocialValue.trim()) return
    lastLookedUpCnpjRef.current = clean

    setLookingUpCnpj(true)
    setCnpjLookupNotice(null)
    try {
      const res = await fetch(
        `/api/public/checkout/lookup-cnpj/${encodeURIComponent(clean)}?code=${encodeURIComponent(code)}`
      )
      const data = await res.json().catch(() => null)
      if (res.ok && data?.success && data.razaoSocial) {
        setRazaoSocialValue(data.razaoSocial)
        if (data.email && !companyEmailValue.trim()) {
          setCompanyEmailValue(data.email)
        }
        setCompanyAddrExtras({
          logradouro: data.logradouro || "",
          numero: data.numero || "",
          complemento: data.complemento || "",
          bairro: data.bairro || "",
          cep: data.cep || "",
          cidade: data.cidade || "",
          uf: data.uf || "",
          codigoMunicipio: data.codigoMunicipio || ""
        })
        setFieldErrors((prev) => ({ ...prev, cnpj: undefined, razaoSocial: undefined }))
        setCnpjLookupNotice({
          kind: "success",
          text: `Empresa localizada: ${data.razaoSocial}`
        })
        announce(`Empresa localizada: ${data.razaoSocial}`)
      } else {
        setCnpjLookupNotice({
          kind: "info",
          text: data?.error || "CNPJ não localizado automaticamente. Informe a Razão Social abaixo."
        })
      }
    } catch {
      setCnpjLookupNotice({
        kind: "info",
        text: "Não foi possível consultar a Receita agora. Informe a Razão Social abaixo."
      })
    } finally {
      setLookingUpCnpj(false)
    }
  }

  const handleCnpjChange = (val: string) => {
    const masked = formatCnpjMask(val)
    setCnpjValue(masked)
    setSubmitError(null)
    const clean = onlyDigits(masked)
    if (fieldErrors.cnpj && clean.length === 14 && isValidCnpjClient(clean)) {
      setFieldErrors((prev) => ({ ...prev, cnpj: undefined }))
    }
    if (clean.length < 14) {
      lastLookedUpCnpjRef.current = ""
      setCnpjLookupNotice(null)
    }
    if (clean.length === 14 && isValidCnpjClient(clean)) {
      performCnpjLookup(clean)
    }
  }

  const handleCpfBlur = () => {
    const clean = onlyDigits(cpfValue)
    if (!clean) return
    if (clean.length !== 11 || !isValidCpfClient(clean)) {
      const msg = "CPF inválido. Informe os 11 dígitos corretamente (ex.: 000.000.000-00)."
      setFieldErrors((prev) => ({ ...prev, cpf: msg }))
      announce(`CPF: ${msg}`)
    } else {
      setFieldErrors((prev) => ({ ...prev, cpf: undefined }))
    }
  }

  const handleCnpjBlur = () => {
    const clean = onlyDigits(cnpjValue)
    if (!clean) return
    if (clean.length !== 14 || !isValidCnpjClient(clean)) {
      const msg = "CNPJ inválido. Informe os 14 dígitos corretamente (ex.: 00.000.000/0001-00)."
      setFieldErrors((prev) => ({ ...prev, cnpj: msg }))
      announce(`CNPJ: ${msg}`)
    } else {
      setFieldErrors((prev) => ({ ...prev, cnpj: undefined }))
      if (!razaoSocialValue.trim()) {
        performCnpjLookup(clean)
      }
    }
  }

  const handleEmailBlur = (val: string) => {
    const trimmed = val.trim()
    if (!trimmed) {
      setFieldErrors((prev) => ({ ...prev, email: undefined }))
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      const msg = "Informe um e-mail válido no formato nome@dominio.com ou deixe em branco."
      setFieldErrors((prev) => ({ ...prev, email: msg }))
      announce(`E-mail: ${msg}`)
    } else {
      setFieldErrors((prev) => ({ ...prev, email: undefined }))
    }
  }

  const handleSubmitEmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting || !ctx) return

    setSubmitError(null)
    setSubmitRetryNotice(false)

    const nextErrors: typeof fieldErrors = {}
    let firstInvalidRef: React.RefObject<HTMLInputElement | null> | null = null

    if (recipientType === "guest") {
      const needsForm = editingCpf || !(ctx.cpfProfile?.hasValidCpf && ctx.cpfProfile?.name)
      const effectiveCpf = onlyDigits(needsForm ? cpfValue : ctx.cpfProfile.cpf)
      const effectiveName = String(needsForm ? fullNameValue : ctx.cpfProfile.name).trim()
      const effectiveEmail = String(needsForm ? guestEmailValue : ctx.cpfProfile.email).trim()

      if (effectiveCpf.length !== 11 || !isValidCpfClient(effectiveCpf)) {
        nextErrors.cpf = "Informe um CPF válido com 11 dígitos (ex.: 000.000.000-00)."
        firstInvalidRef = firstInvalidRef || cpfInputRef
        setEditingCpf(true)
      }
      if (!effectiveName || effectiveName.length < 3 || /^h[óo]spede(\s+\d+)?$/i.test(effectiveName)) {
        nextErrors.fullName = "Informe seu nome completo como consta no documento."
        firstInvalidRef = firstInvalidRef || nameInputRef
        setEditingCpf(true)
      }
      if (effectiveEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
        nextErrors.email = "Informe um e-mail válido (ex.: nome@dominio.com) ou deixe em branco."
        firstInvalidRef = firstInvalidRef || emailInputRef
        setEditingCpf(true)
      }
    } else {
      const needsForm = editingCnpj || !(ctx.cnpjProfile?.hasValidCnpj && ctx.cnpjProfile?.razaoSocial)
      const effectiveCnpj = onlyDigits(needsForm ? cnpjValue : ctx.cnpjProfile.cnpj)
      const effectiveRazao = String(needsForm ? razaoSocialValue : ctx.cnpjProfile.razaoSocial).trim()
      const effectiveEmail = String(needsForm ? companyEmailValue : ctx.cnpjProfile.email).trim()

      if (effectiveCnpj.length !== 14 || !isValidCnpjClient(effectiveCnpj)) {
        nextErrors.cnpj = "Informe um CNPJ válido com 14 dígitos (ex.: 00.000.000/0001-00)."
        firstInvalidRef = firstInvalidRef || cnpjInputRef
        setEditingCnpj(true)
      }
      if (!effectiveRazao || effectiveRazao.length < 2) {
        nextErrors.razaoSocial = "Informe a Razão Social da empresa."
        firstInvalidRef = firstInvalidRef || razaoInputRef
        setEditingCnpj(true)
      }
      if (effectiveEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
        nextErrors.email = "Informe um e-mail válido (ex.: financeiro@empresa.com) ou deixe em branco."
        firstInvalidRef = firstInvalidRef || emailInputRef
        setEditingCnpj(true)
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      setTimeout(() => firstInvalidRef?.current?.focus(), 30)
      return
    }

    setFieldErrors({})
    setSubmitting(true)
    announce("Emitindo sua Nota Fiscal de hospedagem...")

    try {
      const payload =
        recipientType === "guest"
          ? {
              code,
              recipientType: "guest",
              cpf: onlyDigits(editingCpf || !ctx.cpfProfile?.hasValidCpf ? cpfValue : ctx.cpfProfile.cpf),
              fullName: String(editingCpf || !ctx.cpfProfile?.name ? fullNameValue : ctx.cpfProfile.name).trim(),
              email: String(editingCpf ? guestEmailValue : (guestEmailValue || ctx.cpfProfile.email || "")).trim(),
              autoEmitFuture: Boolean(autoEmitFuture)
            }
          : {
              code,
              recipientType: "company",
              cnpj: onlyDigits(editingCnpj || !ctx.cnpjProfile?.hasValidCnpj ? cnpjValue : ctx.cnpjProfile.cnpj),
              razaoSocial: String(editingCnpj || !ctx.cnpjProfile?.razaoSocial ? razaoSocialValue : ctx.cnpjProfile.razaoSocial).trim(),
              email: String(editingCnpj ? companyEmailValue : (companyEmailValue || ctx.cnpjProfile.email || "")).trim(),
              ...companyAddrExtras,
              autoEmitFuture: Boolean(autoEmitFuture)
            }

      const res = await fetch("/api/public/checkout/request-nfse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      })
      const data = await res.json().catch(() => ({}))

      if (!res.ok || !data?.success || !data.invoice) {
        setSubmitError(
          data?.error || "Não foi possível emitir a Nota Fiscal agora. Por favor, tente novamente."
        )
        if (data?.retryQueued) {
          setSubmitRetryNotice(true)
        }
        announce(data?.error || "Erro ao emitir Nota Fiscal.")
        return
      }

      setEmittedInvoice(data.invoice)
      setJustEmittedMeta({
        whatsappSent: Boolean(data.whatsappSent),
        emailSent: Boolean(data.emailSent),
        crmSaved: Boolean(data.crmSaved),
        alreadyEmitted: Boolean(data.alreadyEmitted)
      })
      setAutoEmitFuture(Boolean(data.autoEmitInvoice))
      setShowInlinePreview(true)
      announce(`Nota Fiscal número ${data.invoice.numeroNfse} emitida com sucesso e disponível na tela.`)
      onInvoiceEmitted?.(data.invoice)
    } catch {
      setSubmitError("Erro de conexão ao emitir a Nota Fiscal. Verifique sua internet e tente novamente.")
      announce("Erro de conexão ao emitir a Nota Fiscal.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleToggleAutoEmit = async (nextChecked: boolean) => {
    setAutoEmitFuture(nextChecked)
    setSavingAutoEmit(true)
    setAutoEmitFeedback(null)

    try {
      const res = await fetch("/api/public/checkout/nfse-auto-emit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          autoEmitInvoice: nextChecked,
          recipientType
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.success) {
        setAutoEmitFuture(!nextChecked)
        setAutoEmitFeedback("Não foi possível salvar sua preferência agora. Tente novamente.")
        return
      }
      const msg = nextChecked
        ? "Emissão automática ativada para suas próximas hospedagens!"
        : "Emissão automática desativada (você poderá solicitar quando precisar)."
      setAutoEmitFeedback(msg)
      announce(msg)
    } catch {
      setAutoEmitFuture(!nextChecked)
      setAutoEmitFeedback("Falha de conexão ao salvar preferência.")
    } finally {
      setSavingAutoEmit(false)
    }
  }

  if (loadingContext || !ctx || !ctx.eligible) {
    return null
  }

  const hasSavedCpf = Boolean(ctx.cpfProfile?.hasValidCpf && ctx.cpfProfile?.name)
  const hasSavedCnpj = Boolean(ctx.cnpjProfile?.hasValidCnpj && ctx.cnpjProfile?.razaoSocial)

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-2xl border border-[#C5A059]/45 bg-[#FAF7F2] dark:bg-slate-800/75 text-left shadow-xs overflow-hidden transition-all ${className}`}
    >
      {/* Região live acessível única */}
      <div role="status" aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* ── ESTADO FINAL: NOTA FISCAL EMITIDA (NA TELA + DOWNLOAD + CHECKBOX FUTURO) ── */}
      {emittedInvoice ? (
        <div className="p-4 sm:p-5 space-y-4 animate-in fade-in duration-300">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 id={headingId} className="text-sm sm:text-base font-extrabold text-[#091E26] dark:text-slate-100">
                    NFS-e Nº {emittedInvoice.numeroNfse}
                  </h3>
                  <Badge className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5">
                    <CheckCircle2 className="w-3 h-3 mr-1" />
                    Emitida
                  </Badge>
                </div>
                <p className="text-xs text-[#475569] dark:text-slate-300 mt-0.5 break-words">
                  {emittedInvoice.tomadorNome ? (
                    <>
                      <strong>{emittedInvoice.tomadorNome}</strong>
                      {emittedInvoice.tomadorCpfCnpj ? ` • ${formatDocDisplay(emittedInvoice.tomadorCpfCnpj)}` : ""}
                    </>
                  ) : (
                    "Nota Fiscal de Hospedagem autorizada"
                  )}
                </p>
                <p className="text-xs font-mono font-bold text-[#0F3D4C] dark:text-[#E5C98B] mt-0.5">
                  Valor: R$ {formatMoneyBr(emittedInvoice.valorServico)}
                </p>
              </div>
            </div>
          </div>

          {/* Avisos de envio automático WhatsApp / E-mail / CRM */}
          {justEmittedMeta && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {justEmittedMeta.alreadyEmitted
                    ? "Esta hospedagem já possuía Nota Fiscal emitida!"
                    : "Nota Fiscal emitida com sucesso!"}
                </span>
              </div>
              {justEmittedMeta.whatsappSent && (
                <p className="text-[11px] leading-relaxed pl-5.5">
                  Enviamos uma cópia em PDF automaticamente para o seu <strong>WhatsApp</strong>
                  {justEmittedMeta.emailSent ? " e para o seu e-mail." : "."}
                </p>
              )}
              {!justEmittedMeta.whatsappSent && justEmittedMeta.emailSent && (
                <p className="text-[11px] leading-relaxed pl-5.5">
                  Enviamos uma cópia em PDF automaticamente para o seu <strong>e-mail</strong>.
                </p>
              )}
              {justEmittedMeta.crmSaved && (
                <p className="text-[11px] leading-relaxed pl-5.5 text-emerald-800/90 dark:text-emerald-300">
                  Seus dados fiscais também foram salvos no seu cadastro da CorpFlats.
                </p>
              )}
            </div>
          )}

          {/* Botões de Baixar / Abrir / Visualizar na Tela */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={`${emittedInvoice.pdfUrl}${emittedInvoice.pdfUrl.includes("?") ? "&" : "?"}download=1`}
              download={`NFSe_${emittedInvoice.numeroNfse}_CorpFlats.pdf`}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold text-xs sm:text-sm shadow-xs transition-colors"
            >
              <Download className="w-4 h-4 text-[#E5C98B] shrink-0" />
              <span>Baixar PDF Oficial</span>
            </a>

            <a
              href={emittedInvoice.pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 text-[#0F3D4C] dark:text-slate-100 border border-[#C5A059]/50 font-bold text-xs sm:text-sm transition-colors"
            >
              <ExternalLink className="w-4 h-4 text-[#C5A059] shrink-0" />
              <span>Abrir PDF em Nova Aba</span>
            </a>
          </div>

          <Button
            type="button"
            variant="outline"
            aria-expanded={showInlinePreview}
            aria-controls={previewContainerId}
            onClick={() => setShowInlinePreview((prev) => !prev)}
            className="w-full min-h-[44px] rounded-xl border-[#CBD5E1] dark:border-slate-700 bg-white/90 dark:bg-slate-900/70 hover:bg-white text-[#0F3D4C] dark:text-slate-200 font-bold text-xs gap-2"
          >
            {showInlinePreview ? (
              <>
                <EyeOff className="w-4 h-4 text-[#C5A059] shrink-0" />
                <span>Ocultar visualização da nota na tela</span>
              </>
            ) : (
              <>
                <Eye className="w-4 h-4 text-[#C5A059] shrink-0" />
                <span>Visualizar Nota Fiscal na tela</span>
              </>
            )}
          </Button>

          {/* Visualizador embutido do DANFSe diretamente na tela */}
          {showInlinePreview && (
            <div
              id={previewContainerId}
              className="rounded-xl border border-[#CBD5E1] dark:border-slate-700 bg-white overflow-hidden shadow-inner animate-in fade-in duration-200"
            >
              <div className="px-3 py-2 bg-[#091E26] text-white flex items-center justify-between gap-2 text-[11px] font-bold">
                <span className="flex items-center gap-1.5 text-[#E5C98B]">
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  DANFSe • Nota Fiscal Nº {emittedInvoice.numeroNfse}
                </span>
                {emittedInvoice.xmlUrl && (
                  <a
                    href={emittedInvoice.xmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-white/85 hover:text-[#E5C98B] underline underline-offset-2 text-[11px]"
                  >
                    Baixar XML
                  </a>
                )}
              </div>
              <iframe
                title={`Visualização da Nota Fiscal Nº ${emittedInvoice.numeroNfse}`}
                src={emittedInvoice.danfseUrl || emittedInvoice.pdfUrl}
                className="w-full h-[460px] sm:h-[520px] bg-white border-0"
              />
            </div>
          )}

          {/* Checkbox: Auto-emitir em futuras hospedagens */}
          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900/80 border border-[#C5A059]/45 space-y-1.5">
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                id={autoEmitCheckboxId}
                name="autoEmitFuture"
                checked={autoEmitFuture}
                disabled={savingAutoEmit}
                onChange={(e) => handleToggleAutoEmit(e.target.checked)}
                className="mt-0.5 h-5 w-5 rounded border-slate-400 accent-[#0F3D4C] cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
              />
              <label
                htmlFor={autoEmitCheckboxId}
                className="text-xs sm:text-sm font-bold text-[#091E26] dark:text-slate-100 leading-snug cursor-pointer select-none"
              >
                Emitir Nota Fiscal automaticamente nas minhas próximas hospedagens
                <span className="block text-[11px] font-normal text-[#475569] dark:text-slate-400 mt-0.5 leading-relaxed">
                  Ao marcar esta opção, nas próximas estadias sua NFS-e será emitida e enviada automaticamente no WhatsApp assim que você fizer check-out.
                </span>
              </label>
            </div>
            {(savingAutoEmit || autoEmitFeedback) && (
              <p className="text-[11px] font-semibold text-[#0F3D4C] dark:text-[#E5C98B] pl-8 flex items-center gap-1.5">
                {savingAutoEmit ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Salvando sua preferência...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{autoEmitFeedback}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      ) : !isExpanded ? (
        /* ── ESTADO INICIAL COLAPSADO: CONVITE DISCRETO E EXECUTIVO ── */
        <div className="p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#091E26] border border-[#C5A059]/45 text-[#E5C98B] flex items-center justify-center shrink-0 mt-0.5">
              <FileText className="w-5 h-5" />
            </div>
            <div className="space-y-0.5">
              <h3 id={headingId} className="text-sm sm:text-base font-extrabold text-[#091E26] dark:text-slate-100 leading-snug">
                Precisa da Nota Fiscal da hospedagem?
              </h3>
              <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
                Caso precise da nota fiscal (NFS-e) em seu CPF ou no CNPJ da sua empresa, clique abaixo para emitir na hora e receber no WhatsApp.
              </p>
            </div>
          </div>

          <Button
            type="button"
            aria-expanded={false}
            aria-controls={panelId}
            onClick={() => setIsExpanded(true)}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-bold text-xs sm:text-sm shadow-xs transition-all flex items-center justify-center gap-2 whitespace-normal leading-tight text-center"
          >
            <Sparkles className="w-4 h-4 text-[#E5C98B] shrink-0" />
            <span>Caso precise da Nota Fiscal, clique aqui</span>
          </Button>
        </div>
      ) : (
        /* ── ESTADO EXPANDIDO: ESCOLHA CPF/CNPJ + CONFERÊNCIA CRM + EMISSÃO ── */
        <div id={panelId} className="p-4 sm:p-5 space-y-4 animate-in fade-in duration-200">
          <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E7E0D5] dark:border-slate-700">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#091E26] border border-[#C5A059]/45 text-[#E5C98B] flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <div>
                <h3 id={headingId} className="text-sm sm:text-base font-extrabold text-[#091E26] dark:text-slate-100 leading-tight">
                  Emitir Nota Fiscal (NFS-e)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-slate-400">
                  Hospedagem • Valor: <strong className="font-mono text-[#0F3D4C] dark:text-slate-200">R$ {formatMoneyBr(ctx.accommodationAmount)}</strong>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="text-xs font-bold text-[#64748B] hover:text-[#091E26] dark:text-slate-400 px-2.5 py-1.5 rounded-lg hover:bg-white/70 transition-colors"
            >
              Fechar
            </button>
          </div>

          {!ctx.canEmitNow ? (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed font-medium">
                {ctx.blockedReason || "A emissão imediata da Nota Fiscal está indisponível para esta reserva no momento."}
              </p>
            </div>
          ) : (
            <form
              onSubmit={handleSubmitEmit}
              aria-labelledby={headingId}
              noValidate
              className="space-y-4"
            >
              {/* Escolha CPF vs CNPJ — Radio semântico em fieldset + legend */}
              <fieldset className="space-y-2">
                <legend className="text-xs font-extrabold uppercase tracking-wider text-[#0F3D4C] dark:text-slate-200 mb-2">
                  Em nome de quem deseja emitir?
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label
                    htmlFor={radioGuestId}
                    className={`flex items-start gap-2.5 p-3.5 rounded-xl border-2 cursor-pointer transition-all min-h-[56px] ${
                      recipientType === "guest"
                        ? "border-[#0F3D4C] bg-white dark:bg-slate-900 ring-2 ring-[#C5A059]/30 shadow-2xs"
                        : "border-[#E2E8F0] dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 hover:border-[#C5A059]/60"
                    }`}
                  >
                    <input
                      type="radio"
                      id={radioGuestId}
                      name="recipientType"
                      value="guest"
                      checked={recipientType === "guest"}
                      onChange={() => {
                        setRecipientType("guest")
                        setFieldErrors({})
                        setSubmitError(null)
                      }}
                      className="mt-0.5 h-4 w-4 accent-[#0F3D4C] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-[#091E26] dark:text-slate-100">
                        <User className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" />
                        <span>Em meu nome (CPF)</span>
                      </div>
                      <span className="block text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                        {hasSavedCpf ? "✓ CPF já cadastrado" : "Pessoa Física"}
                      </span>
                    </div>
                  </label>

                  <label
                    htmlFor={radioCompanyId}
                    className={`flex items-start gap-2.5 p-3.5 rounded-xl border-2 cursor-pointer transition-all min-h-[56px] ${
                      recipientType === "company"
                        ? "border-[#0F3D4C] bg-white dark:bg-slate-900 ring-2 ring-[#C5A059]/30 shadow-2xs"
                        : "border-[#E2E8F0] dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 hover:border-[#C5A059]/60"
                    }`}
                  >
                    <input
                      type="radio"
                      id={radioCompanyId}
                      name="recipientType"
                      value="company"
                      checked={recipientType === "company"}
                      onChange={() => {
                        setRecipientType("company")
                        setFieldErrors({})
                        setSubmitError(null)
                      }}
                      className="mt-0.5 h-4 w-4 accent-[#0F3D4C] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-[#091E26] dark:text-slate-100">
                        <Building2 className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" />
                        <span>Empresa (CNPJ)</span>
                      </div>
                      <span className="block text-[11px] text-[#475569] dark:text-slate-400 mt-0.5">
                        {hasSavedCnpj ? "✓ CNPJ já cadastrado" : "Pessoa Jurídica"}
                      </span>
                    </div>
                  </label>
                </div>
              </fieldset>

              {/* ── CONTEÚDO PARA CPF (PESSOA FÍSICA) ── */}
              {recipientType === "guest" && (
                hasSavedCpf && !editingCpf ? (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Dados localizados no seu cadastro
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingCpf(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline"
                      >
                        <Pencil className="w-3 h-3" />
                        Alterar
                      </button>
                    </div>
                    <div className="text-xs text-[#1E293B] dark:text-slate-200 space-y-0.5">
                      <div>
                        <span className="text-[#64748B]">Nome:</span>{" "}
                        <strong>{ctx.cpfProfile.name}</strong>
                      </div>
                      <div>
                        <span className="text-[#64748B]">CPF:</span>{" "}
                        <strong className="font-mono">{formatCpfMask(ctx.cpfProfile.cpf)}</strong>
                      </div>
                      {ctx.cpfProfile.email && (
                        <div>
                          <span className="text-[#64748B]">E-mail:</span>{" "}
                          <span>{ctx.cpfProfile.email}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700 space-y-3.5">
                    {hasSavedCpf ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0F3D4C] dark:text-slate-200">
                          Atualizar dados de CPF
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCpfValue(formatCpfMask(ctx.cpfProfile.cpf))
                            setFullNameValue(ctx.cpfProfile.name)
                            setGuestEmailValue(ctx.cpfProfile.email || "")
                            setFieldErrors({})
                            setEditingCpf(false)
                          }}
                          className="text-[11px] font-bold text-[#64748B] hover:text-[#091E26] underline"
                        >
                          Usar dados salvos
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
                        Não encontramos seu CPF no cadastro. Preencha abaixo — usaremos para emitir a nota agora e já deixaremos salvo no seu perfil.
                      </p>
                    )}

                    <div className="space-y-1">
                      <Label htmlFor={cpfInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        CPF <span aria-hidden="true" className="text-rose-600">*</span>
                      </Label>
                      <span id={cpfHintId} className="block text-[11px] text-[#64748B]">
                        Formato: 000.000.000-00 (11 dígitos)
                      </span>
                      <Input
                        ref={cpfInputRef}
                        id={cpfInputId}
                        name="cpf"
                        type="text"
                        inputMode="numeric"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        required
                        aria-invalid={fieldErrors.cpf ? "true" : "false"}
                        aria-describedby={fieldErrors.cpf ? `${cpfHintId} ${cpfErrorId}` : cpfHintId}
                        value={cpfValue}
                        onChange={(e) => {
                          const masked = formatCpfMask(e.target.value)
                          setCpfValue(masked)
                          setSubmitError(null)
                          if (fieldErrors.cpf && isValidCpfClient(masked)) {
                            setFieldErrors((prev) => ({ ...prev, cpf: undefined }))
                          }
                        }}
                        onBlur={handleCpfBlur}
                        placeholder="000.000.000-00"
                        className={`min-h-[48px] text-base font-mono rounded-xl ${
                          fieldErrors.cpf
                            ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                            : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                        }`}
                      />
                      {fieldErrors.cpf && (
                        <p id={cpfErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.cpf}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={nameInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        Nome completo <span aria-hidden="true" className="text-rose-600">*</span>
                      </Label>
                      <Input
                        ref={nameInputRef}
                        id={nameInputId}
                        name="fullName"
                        type="text"
                        autoComplete="name"
                        enterKeyHint="next"
                        required
                        aria-invalid={fieldErrors.fullName ? "true" : "false"}
                        aria-describedby={fieldErrors.fullName ? nameErrorId : undefined}
                        value={fullNameValue}
                        onChange={(e) => {
                          setFullNameValue(e.target.value)
                          setSubmitError(null)
                          if (fieldErrors.fullName && e.target.value.trim().length >= 3) {
                            setFieldErrors((prev) => ({ ...prev, fullName: undefined }))
                          }
                        }}
                        placeholder="Seu nome completo"
                        className={`min-h-[48px] text-base rounded-xl ${
                          fieldErrors.fullName
                            ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                            : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                        }`}
                      />
                      {fieldErrors.fullName && (
                        <p id={nameErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.fullName}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={emailInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        E-mail para cópia da nota <span className="font-normal text-[#64748B]">(opcional)</span>
                      </Label>
                      <Input
                        ref={emailInputRef}
                        id={emailInputId}
                        name="email"
                        type="email"
                        autoComplete="email"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="done"
                        aria-invalid={fieldErrors.email ? "true" : "false"}
                        aria-describedby={fieldErrors.email ? emailErrorId : undefined}
                        value={guestEmailValue}
                        onChange={(e) => {
                          setGuestEmailValue(e.target.value)
                          if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
                        }}
                        onBlur={(e) => handleEmailBlur(e.target.value)}
                        placeholder="seuemail@exemplo.com"
                        className={`min-h-[48px] text-base rounded-xl ${
                          fieldErrors.email
                            ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                            : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                        }`}
                      />
                      {fieldErrors.email && (
                        <p id={emailErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.email}</span>
                        </p>
                      )}
                    </div>
                  </div>
                )
              )}

              {/* ── CONTEÚDO PARA CNPJ (EMPRESA) ── */}
              {recipientType === "company" && (
                hasSavedCnpj && !editingCnpj ? (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Empresa localizada no seu cadastro
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCnpj(true)
                          setCnpjValue("")
                          setRazaoSocialValue("")
                          setCompanyEmailValue("")
                          setCompanyAddrExtras({})
                          lastLookedUpCnpjRef.current = ""
                          setCnpjLookupNotice(null)
                          setFieldErrors({})
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline"
                      >
                        <Pencil className="w-3 h-3" />
                        Usar outro CNPJ
                      </button>
                    </div>
                    <div className="text-xs text-[#1E293B] dark:text-slate-200 space-y-0.5">
                      <div>
                        <span className="text-[#64748B]">Razão Social:</span>{" "}
                        <strong>{ctx.cnpjProfile.razaoSocial}</strong>
                      </div>
                      <div>
                        <span className="text-[#64748B]">CNPJ:</span>{" "}
                        <strong className="font-mono">{formatCnpjMask(ctx.cnpjProfile.cnpj)}</strong>
                      </div>
                      {ctx.cnpjProfile.email && (
                        <div>
                          <span className="text-[#64748B]">E-mail:</span>{" "}
                          <span>{ctx.cnpjProfile.email}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700 space-y-3.5">
                    {hasSavedCnpj ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0F3D4C] dark:text-slate-200">
                          Informar outro CNPJ
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCnpjValue(formatCnpjMask(ctx.cnpjProfile.cnpj))
                            setRazaoSocialValue(ctx.cnpjProfile.razaoSocial)
                            setCompanyEmailValue(ctx.cnpjProfile.email || "")
                            setCompanyAddrExtras({})
                            setCnpjLookupNotice(null)
                            setFieldErrors({})
                            setEditingCnpj(false)
                          }}
                          className="text-[11px] font-bold text-[#64748B] hover:text-[#091E26] underline"
                        >
                          Usar empresa salva
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
                        Não encontramos uma empresa vinculada ao seu cadastro. Digite o CNPJ — buscamos a Razão Social automaticamente e salvamos para futuras hospedagens.
                      </p>
                    )}

                    <div className="space-y-1">
                      <Label htmlFor={cnpjInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        CNPJ da Empresa <span aria-hidden="true" className="text-rose-600">*</span>
                      </Label>
                      <span id={cnpjHintId} className="block text-[11px] text-[#64748B]">
                        Formato: 00.000.000/0001-00 (14 dígitos)
                      </span>
                      <div className="flex gap-2">
                        <Input
                          ref={cnpjInputRef}
                          id={cnpjInputId}
                          name="cnpj"
                          type="text"
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          enterKeyHint="next"
                          required
                          aria-invalid={fieldErrors.cnpj ? "true" : "false"}
                          aria-describedby={fieldErrors.cnpj ? `${cnpjHintId} ${cnpjErrorId}` : cnpjHintId}
                          value={cnpjValue}
                          onChange={(e) => handleCnpjChange(e.target.value)}
                          onBlur={handleCnpjBlur}
                          placeholder="00.000.000/0001-00"
                          className={`min-h-[48px] text-base font-mono rounded-xl flex-1 ${
                            fieldErrors.cnpj
                              ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                              : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                          }`}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={lookingUpCnpj || onlyDigits(cnpjValue).length !== 14}
                          onClick={() => performCnpjLookup(cnpjValue)}
                          className="min-h-[48px] px-3 rounded-xl border-slate-300 dark:border-slate-700 text-[#0F3D4C] dark:text-slate-200 font-bold text-xs shrink-0"
                          title="Consultar CNPJ na Receita Federal"
                        >
                          {lookingUpCnpj ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Search className="w-4 h-4" />
                          )}
                        </Button>
                      </div>
                      {fieldErrors.cnpj && (
                        <p id={cnpjErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.cnpj}</span>
                        </p>
                      )}
                      {lookingUpCnpj && (
                        <p className="text-[11px] text-[#0F3D4C] font-semibold flex items-center gap-1.5 pt-0.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>Consultando dados da empresa...</span>
                        </p>
                      )}
                      {!lookingUpCnpj && cnpjLookupNotice && (
                        <p
                          className={`text-[11px] font-semibold pt-0.5 ${
                            cnpjLookupNotice.kind === "success"
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {cnpjLookupNotice.text}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={razaoInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        Razão Social <span aria-hidden="true" className="text-rose-600">*</span>
                      </Label>
                      <Input
                        ref={razaoInputRef}
                        id={razaoInputId}
                        name="razaoSocial"
                        type="text"
                        autoComplete="organization"
                        enterKeyHint="next"
                        required
                        aria-invalid={fieldErrors.razaoSocial ? "true" : "false"}
                        aria-describedby={fieldErrors.razaoSocial ? razaoErrorId : undefined}
                        value={razaoSocialValue}
                        onChange={(e) => {
                          setRazaoSocialValue(e.target.value)
                          setSubmitError(null)
                          if (fieldErrors.razaoSocial && e.target.value.trim().length >= 2) {
                            setFieldErrors((prev) => ({ ...prev, razaoSocial: undefined }))
                          }
                        }}
                        placeholder="Nome empresarial / Razão Social"
                        className={`min-h-[48px] text-base rounded-xl ${
                          fieldErrors.razaoSocial
                            ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                            : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                        }`}
                      />
                      {fieldErrors.razaoSocial && (
                        <p id={razaoErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.razaoSocial}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor={emailInputId} className="text-xs font-bold text-[#1E293B] dark:text-slate-200">
                        E-mail da empresa / financeiro <span className="font-normal text-[#64748B]">(opcional)</span>
                      </Label>
                      <Input
                        ref={emailInputRef}
                        id={emailInputId}
                        name="companyEmail"
                        type="email"
                        autoComplete="email"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="done"
                        aria-invalid={fieldErrors.email ? "true" : "false"}
                        aria-describedby={fieldErrors.email ? emailErrorId : undefined}
                        value={companyEmailValue}
                        onChange={(e) => {
                          setCompanyEmailValue(e.target.value)
                          if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
                        }}
                        onBlur={(e) => handleEmailBlur(e.target.value)}
                        placeholder="financeiro@empresa.com.br"
                        className={`min-h-[48px] text-base rounded-xl ${
                          fieldErrors.email
                            ? "border-rose-500 bg-rose-50/40 focus-visible:ring-rose-500"
                            : "border-slate-300 dark:border-slate-700 focus-visible:ring-[#0F3D4C]"
                        }`}
                      />
                      {fieldErrors.email && (
                        <p id={emailErrorId} className="text-xs text-rose-600 font-semibold flex items-start gap-1.5 pt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{fieldErrors.email}</span>
                        </p>
                      )}
                    </div>
                  </div>
                )
              )}

              {submitError && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p>{submitError}</p>
                    {submitRetryNotice && (
                      <p className="text-[11px] text-rose-700/90 dark:text-rose-300">
                        Seus dados já foram salvos no cadastro e o sistema tentará autorizar automaticamente com a Prefeitura.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <Button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 font-extrabold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#E5C98B] shrink-0" />
                    <span>Emitindo Nota Fiscal...</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-4 h-4 text-[#E5C98B] shrink-0" />
                    <span>Emitir Nota Fiscal agora</span>
                  </>
                )}
              </Button>
            </form>
          )}
        </div>
      )}
    </section>
  )
}
