import { useState, useRef, useEffect } from "react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  CheckCircle2,
  AlertCircle,
  History,
  Clock,
  Loader2,
  ShieldCheck,
  UserCheck,
  Zap,
  RotateCcw,
  KeyRound
} from "lucide-react"
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo"

interface RecentCheckout {
  flatNumber: string
  guestName?: string
  time: string
}

interface PendingConfirmContext {
  flatNumber: string
  firstName: string
  maskedGuestName: string
  checkinDate?: string | null
  checkoutDate?: string | null
  checkoutTime?: string | null
  isEarlyCheckout: boolean
  isAlreadyCheckedOut: boolean
}

function formatDateBrShort(isoDate?: string | null): string {
  if (!isoDate) return ""
  const m = String(isoDate).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return String(isoDate)
  return `${m[3]}/${m[2]}`
}

export default function ReceptionCheckout() {
  const [flatNumber, setFlatNumber] = useState("")
  const [loadingLookup, setLoadingLookup] = useState(false)
  const [loadingConfirm, setLoadingConfirm] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const [lastSuccess, setLastSuccess] = useState<string | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmContext | null>(null)
  const [recentList, setRecentList] = useState<RecentCheckout[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const confirmBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (pendingConfirm) {
      const t = setTimeout(() => confirmBtnRef.current?.focus(), 40)
      return () => clearTimeout(t)
    }
  }, [pendingConfirm])

  const resetToInput = (clearNumber = false) => {
    setPendingConfirm(null)
    setErrorMsg("")
    if (clearNumber) setFlatNumber("")
    setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 40)
  }

  // Etapa 1: Valida hospedagem ativa no flat antes de liberar a governança (#INS-110)
  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg("")
    setLastSuccess(null)
    const cleanNumber = flatNumber.replace(/\D/g, "").trim()

    if (!cleanNumber) {
      setErrorMsg("Digite o número do apartamento.")
      inputRef.current?.focus()
      return
    }

    setLoadingLookup(true)
    try {
      const res = await fetch(`/api/public/checkout/context?flatNumber=${encodeURIComponent(cleanNumber)}`)
      const data = await res.json()

      if (!res.ok || !data?.reservation) {
        setPendingConfirm(null)
        setErrorMsg(data?.error || `Não há hospedagem ativa ou saída prevista hoje para o Flat ${cleanNumber}.`)
        setTimeout(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        }, 40)
        return
      }

      if (data.reservation.isAlreadyCheckedOut) {
        setPendingConfirm(null)
        setErrorMsg(`O check-out do Flat ${data.reservation.flatNumber} (${data.reservation.maskedGuestName}) já foi registrado hoje.`)
        setTimeout(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        }, 40)
        return
      }

      setPendingConfirm({
        flatNumber: data.reservation.flatNumber || cleanNumber,
        firstName: data.reservation.firstName || "Hóspede",
        maskedGuestName: data.reservation.maskedGuestName || data.reservation.firstName || "Hóspede",
        checkinDate: data.reservation.checkinDate,
        checkoutDate: data.reservation.checkoutDate,
        checkoutTime: data.reservation.checkoutTime || "12:00",
        isEarlyCheckout: Boolean(data.reservation.isEarlyCheckout),
        isAlreadyCheckedOut: false
      })
    } catch {
      setErrorMsg("Erro de conexão com o servidor ao consultar o apartamento.")
    } finally {
      setLoadingLookup(false)
    }
  }

  // Etapa 2: Efetiva o check-out após conferência do flat e hóspede
  const handleConfirmCheckout = async () => {
    if (!pendingConfirm || loadingConfirm) return
    setErrorMsg("")
    setLoadingConfirm(true)
    try {
      const res = await fetch("/api/public/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flatNumber: pendingConfirm.flatNumber })
      })
      const data = await res.json()

      if (!res.ok) {
        setErrorMsg(data?.error || "Erro ao registrar check-out.")
        setPendingConfirm(null)
        setTimeout(() => inputRef.current?.focus(), 40)
      } else {
        const flatRegistered = data.flatNumber || pendingConfirm.flatNumber
        const guestShown = pendingConfirm.maskedGuestName
        const timeNow = new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        })

        setLastSuccess(`Check-out do Flat ${flatRegistered} (${guestShown}) registrado com sucesso!`)
        setRecentList(prev => [
          { flatNumber: flatRegistered, guestName: guestShown, time: timeNow },
          ...prev.slice(0, 7)
        ])
        setPendingConfirm(null)
        setFlatNumber("")
        setTimeout(() => {
          inputRef.current?.focus()
        }, 50)
      }
    } catch {
      setErrorMsg("Erro de conexão com o servidor.")
    } finally {
      setLoadingConfirm(false)
    }
  }

  const handleConfirmKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      resetToInput(false)
    }
  }

  return (
    <div
      className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#091E26] text-[#F8FAFC] p-4 sm:p-6 relative overflow-hidden"
      style={{
        backgroundImage:
          "radial-gradient(circle at 50% 0%, rgba(15, 61, 76, 0.45) 0%, rgba(9, 30, 38, 0.96) 62%)"
      }}
    >
      <div className="w-full max-w-lg space-y-5 relative z-10">
        {/* Cabeçalho Oficial CorpFlats */}
        <div className="flex items-center justify-center gap-3 pb-1">
          <CorpFlatsIcon className="w-10 h-10 shrink-0" />
          <div className="flex flex-col text-left">
            <CorpFlatsWordmark className="text-xl text-white leading-tight" />
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#C5A059] leading-tight">
              Recepção • Check-out Expresso
            </span>
          </div>
        </div>

        <Card className="border-[#C5A059]/25 shadow-2xl rounded-3xl overflow-hidden bg-[#0D2731]/95 text-[#F8FAFC] border">
          <div className="h-1 w-full bg-gradient-to-r from-[#0F3D4C] via-[#C5A059] to-[#0F3D4C]" />

          <CardHeader className="text-center pb-4 pt-6 bg-[#091E26]/65 border-b border-white/10">
            <div className="mx-auto w-12 h-12 bg-[#0F3D4C] border border-[#C5A059]/35 text-[#E5C98B] rounded-2xl flex items-center justify-center mb-2 shadow-sm">
              <KeyRound className="w-6 h-6" />
            </div>
            <CardTitle
              className="text-xl sm:text-2xl font-extrabold tracking-tight text-white flex flex-wrap items-center justify-center gap-2"
              style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
            >
              Baixa de Check-out
            </CardTitle>
            <CardDescription className="text-xs text-slate-300/80">
              Digite o número do flat e pressione{" "}
              <kbd className="px-1.5 py-0.5 bg-[#091E26] border border-[#C5A059]/35 rounded text-[#E5C98B] font-mono text-[10px]">
                Enter
              </kbd>{" "}
              para conferir a hospedagem antes de liberar a governança.
            </CardDescription>
          </CardHeader>

          <CardContent className="p-5 sm:p-8 space-y-5">
            {lastSuccess && (
              <div className="p-4 bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 rounded-2xl flex items-center gap-3 animate-in fade-in zoom-in-95 duration-200">
                <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                <span className="font-bold text-sm sm:text-base">{lastSuccess}</span>
              </div>
            )}

            {!pendingConfirm ? (
              <form onSubmit={handleLookupSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="recFlatNum"
                    className="text-xs font-bold uppercase tracking-wider text-[#E5C98B]"
                  >
                    Número do Flat
                  </Label>
                  <Input
                    ref={inputRef}
                    id="recFlatNum"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={flatNumber}
                    onChange={(e) => {
                      setFlatNumber(e.target.value.replace(/\D/g, ""))
                      if (errorMsg) setErrorMsg("")
                    }}
                    placeholder="Ex: 509"
                    className="h-16 text-center text-3xl font-black tracking-wider rounded-2xl bg-[#091E26] border-[#C5A059]/30 text-white placeholder:text-slate-500 focus-visible:ring-[#C5A059] shadow-inner"
                    autoFocus
                    required
                  />
                </div>

                {errorMsg && (
                  <div className="text-xs text-rose-200 bg-rose-950/80 p-3.5 rounded-xl border border-rose-500/50 flex items-center gap-2.5 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={loadingLookup || !flatNumber.trim()}
                  className="w-full h-auto min-h-12 py-3 text-sm font-bold rounded-2xl bg-[#0F3D4C] hover:bg-[#144E61] text-white border border-[#C5A059]/40 shadow-lg transition-all flex items-center justify-center gap-2"
                >
                  {loadingLookup ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verificando hospedagem...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 text-[#E5C98B]" />
                      <span>Verificar Flat (Enter ↵)</span>
                    </>
                  )}
                </Button>
              </form>
            ) : (
              <div
                onKeyDown={handleConfirmKeyDown}
                className="space-y-4 animate-in fade-in zoom-in-95 duration-200"
              >
                <div className="p-4 sm:p-5 rounded-2xl bg-[#091E26] border border-[#C5A059]/45 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-[#0F3D4C] border border-[#C5A059]/35 flex items-center justify-center text-[#E5C98B]">
                        <UserCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest text-[#C5A059]">
                          Confirmar Saída
                        </div>
                        <div
                          className="text-xl font-extrabold text-white leading-tight"
                          style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
                        >
                          Flat {pendingConfirm.flatNumber} • {pendingConfirm.maskedGuestName}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {pendingConfirm.isEarlyCheckout ? (
                      <Badge className="bg-amber-500/20 text-amber-200 border border-amber-400/40 font-bold text-xs px-2.5 py-1 flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5 text-amber-300" />
                        Check-out Antecipado (previsto {formatDateBrShort(pendingConfirm.checkoutDate)})
                      </Badge>
                    ) : (
                      <Badge className="bg-emerald-500/15 text-emerald-200 border border-emerald-400/35 font-bold text-xs px-2.5 py-1 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-emerald-300" />
                        Saída prevista hoje (até {pendingConfirm.checkoutTime || "12:00"})
                      </Badge>
                    )}
                  </div>
                </div>

                {errorMsg && (
                  <div className="text-xs text-rose-200 bg-rose-950/80 p-3.5 rounded-xl border border-rose-500/50 flex items-center gap-2.5 font-medium">
                    <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => resetToInput(false)}
                    disabled={loadingConfirm}
                    className="h-12 rounded-2xl bg-[#091E26] border-white/15 text-slate-200 hover:bg-white/10 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Corrigir (Esc)</span>
                  </Button>
                  <Button
                    ref={confirmBtnRef}
                    type="button"
                    onClick={handleConfirmCheckout}
                    disabled={loadingConfirm}
                    className="sm:col-span-2 h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm shadow-lg transition-all flex items-center justify-center gap-2"
                  >
                    {loadingConfirm ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Registrando saída...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Confirmar Saída (Enter ↵)</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Histórico Recente da Sessão */}
            {recentList.length > 0 && (
              <div className="pt-3 border-t border-white/10 space-y-2">
                <div className="text-xs font-bold text-[#E5C98B]/85 flex items-center gap-1.5 uppercase tracking-wider">
                  <History className="w-3.5 h-3.5 text-[#C5A059]" />
                  <span>Últimos Check-outs Registrados Agora:</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {recentList.map((item, idx) => (
                    <Badge
                      key={idx}
                      variant="outline"
                      className="bg-[#091E26] border-[#C5A059]/30 text-slate-200 py-1 px-2.5 text-xs flex items-center gap-1.5 font-semibold"
                    >
                      <span className="text-emerald-400 font-bold">Flat {item.flatNumber}</span>
                      {item.guestName && (
                        <span className="text-slate-300 font-medium">• {item.guestName}</span>
                      )}
                      <span className="text-slate-400 font-mono text-[10px] flex items-center gap-0.5">
                        <Clock className="w-2.5 h-2.5" /> {item.time}
                      </span>
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="text-center text-[11px] text-slate-400/80">
          CorpFlats • Edifício Soho Residence Service — Portaria 24h
        </div>
      </div>
    </div>
  )
}
