import React from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { CorpFlatsIcon } from "@/components/brand-logo"
import { Bot, Play, RefreshCw, ShieldAlert, ShieldCheck, Trash2, Wrench } from "lucide-react"

export interface SimHistoryTurn {
  fromMe: boolean
  text: string
  meta?: {
    activeResponder?: string
    blockedByGate?: boolean
    gateReason?: string
    toolName?: string | null
    modelUsed?: string
  }
}

interface SofiaSimulatorPanelProps {
  simMode: "reservation_assistant" | "general"
  setSimMode: (mode: "reservation_assistant" | "general") => void
  simPhone: string
  setSimPhone: (val: string) => void
  simMessage: string
  setSimMessage: (val: string) => void
  simulatingAi: boolean
  simResult: any
  simHistory: SimHistoryTurn[]
  onSimulate: () => Promise<void>
  onClearHistory: () => void
}

const RESERVATION_QUICK_TESTS = [
  { label: "🚫 Late check-out (deve bloquear)", text: "Posso fazer late check-out hoje até as 15h?" },
  { label: "📅 Reserva 2 pessoas (4 itens)", text: "Quero reservar de 20 a 22 para 2 pessoas" },
  { label: "🍲 Flat com micro-ondas", text: "Tem algum flat com micro-ondas disponível semana que vem?" },
  { label: "🛏️ Pergunta sobre cama inteira", text: "A cama de casal é inteira ou 2 de solteiro unidas?" },
  { label: "💰 Quanto tá a diária?", text: "Quanto tá a diária?" },
  { label: "🚫 Varanda / piscina", text: "Vocês têm varanda ou piscina?" },
]

const GENERAL_QUICK_TESTS = [
  { label: "📶 Senha do Wi-Fi", text: "Qual a senha do wifi?" },
  { label: "🧹 Quarto pronto?", text: "Meu quarto já está pronto?" },
  { label: "🕒 Horário check-out", text: "Qual o horário de check-out?" },
  { label: "🚗 Garagem", text: "Tem vaga de garagem?" },
  { label: "👤 Atendente humano", text: "Quero falar com uma pessoa" },
]

export const SofiaSimulatorPanel: React.FC<SofiaSimulatorPanelProps> = ({
  simMode,
  setSimMode,
  simPhone,
  setSimPhone,
  simMessage,
  setSimMessage,
  simulatingAi,
  simResult,
  simHistory,
  onSimulate,
  onClearHistory,
}) => {
  const quickList = simMode === "reservation_assistant" ? RESERVATION_QUICK_TESTS : GENERAL_QUICK_TESTS

  return (
    <div className="space-y-5 animate-in fade-in-50 duration-200 max-w-4xl mx-auto">
      <Card className="border border-[#C5A059]/45 shadow-sm rounded-2xl overflow-hidden">
        <CardHeader className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white border-b border-[#C5A059]/35 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CorpFlatsIcon className="w-8 h-8 shrink-0" />
              <div>
                <CardTitle className="text-base font-extrabold text-white">
                  Simulador & Diagnóstico da Sofia
                </CardTitle>
                <CardDescription className="text-xs text-slate-200/85">
                  Valide multi-turn, ferramentas acionadas e o filtro do Gate (como bloqueio de late check-out) antes de liberar em produção.
                </CardDescription>
              </div>
            </div>

            {simHistory.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onClearHistory}
                className="h-8 text-xs font-bold rounded-xl bg-white/10 hover:bg-white/20 text-white border-white/25 gap-1.5 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar Conversa ({Math.ceil(simHistory.length / 2)})
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-4">
          {/* Seletor de Módulo */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#091E26]/70 border border-[#C5A059]/35">
            <div>
              <span className="text-xs font-extrabold text-[#091E26] dark:text-[#E5C98B] block">
                Módulo em Teste
              </span>
              <span className="text-[11px] text-muted-foreground block">
                O simulador testa o Gate real + prompt + ferramentas do módulo escolhido.
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSimMode("reservation_assistant")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  simMode === "reservation_assistant"
                    ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]"
                    : "bg-background text-foreground border-border hover:border-[#C5A059]/60"
                }`}
              >
                Assistente de Reservas (Isolado)
              </button>
              <button
                type="button"
                onClick={() => setSimMode("general")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  simMode === "general"
                    ? "bg-[#091E26] text-[#E5C98B] border-[#C5A059]"
                    : "bg-background text-foreground border-border hover:border-[#C5A059]/60"
                }`}
              >
                Sofia Geral
              </button>
            </div>
          </div>

          {/* Testes Rápidos */}
          <div className="space-y-1.5">
            <Label className="text-[11px] font-bold text-muted-foreground">Cenários Rápidos de Validação:</Label>
            <div className="flex flex-wrap gap-1.5">
              {quickList.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSimMessage(q.text)}
                  className="text-[11px] px-2.5 py-1 rounded-xl bg-muted/60 hover:bg-[#0F3D4C]/10 hover:text-[#0F3D4C] dark:hover:text-[#E5C98B] text-foreground border border-border transition-colors cursor-pointer font-medium"
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          {/* Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="sim-phone-input" className="text-xs font-semibold">
                Telefone Simulado
              </Label>
              <Input
                id="sim-phone-input"
                value={simPhone}
                onChange={e => setSimPhone(e.target.value)}
                placeholder="Ex: 22999990001 (lead) ou 22998505276"
                className="h-9 text-xs font-mono rounded-xl"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="sim-message-input" className="text-xs font-semibold">
                Mensagem do Cliente
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="sim-message-input"
                  value={simMessage}
                  onChange={e => setSimMessage(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && !simulatingAi && simMessage.trim()) {
                      e.preventDefault()
                      onSimulate()
                    }
                  }}
                  placeholder="Digite o que o cliente enviaria no WhatsApp..."
                  className="h-9 text-xs rounded-xl flex-1"
                />
                <Button
                  type="button"
                  onClick={onSimulate}
                  disabled={simulatingAi || !simMessage.trim()}
                  className="h-9 px-4 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-bold text-xs gap-1.5 shrink-0"
                >
                  {simulatingAi ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  Enviar
                </Button>
              </div>
            </div>
          </div>

          {/* Histórico Multi-Turn da Simulação */}
          {simHistory.length > 0 && (
            <div className="space-y-2.5 pt-3 border-t max-h-[420px] overflow-y-auto pr-1">
              {simHistory.map((turn, idx) => (
                <div key={idx} className={`flex flex-col ${turn.fromMe ? "items-start" : "items-end"}`}>
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap shadow-2xs ${
                      !turn.fromMe
                        ? "bg-[#0F3D4C] text-white rounded-br-sm"
                        : turn.meta?.blockedByGate
                        ? "bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100 rounded-bl-sm"
                        : "bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-slate-900 dark:text-slate-100 rounded-bl-sm"
                    }`}
                  >
                    {turn.fromMe && turn.meta && (
                      <div className="flex items-center gap-1.5 flex-wrap mb-1.5 pb-1.5 border-b border-black/10 dark:border-white/10">
                        <span className="font-extrabold text-[10px] flex items-center gap-1">
                          {turn.meta.blockedByGate ? (
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                          ) : (
                            <Bot className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" />
                          )}
                          {turn.meta.activeResponder || "Sofia"}
                        </span>
                        {turn.meta.gateReason && (
                          <Badge variant="outline" className="text-[9px] py-0 px-1.5 font-mono">
                            Gate: {turn.meta.gateReason}
                          </Badge>
                        )}
                        {turn.meta.toolName && (
                          <Badge variant="secondary" className="text-[9px] py-0 px-1.5 font-mono gap-1">
                            <Wrench className="w-2.5 h-2.5" />
                            {turn.meta.toolName}
                          </Badge>
                        )}
                        {turn.meta.modelUsed && (
                          <Badge variant="outline" className="text-[9px] py-0 px-1.5">
                            {turn.meta.modelUsed}
                          </Badge>
                        )}
                      </div>
                    )}
                    {turn.text}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Diagnóstico do Último Turno */}
          {simResult?.guestContext && (
            <div className="p-3 rounded-xl bg-[#F8FAFC] dark:bg-[#091E26]/60 border border-border text-[11px] space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold text-[#091E26] dark:text-[#E5C98B] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#C5A059]" />
                  Diagnóstico de Contexto & Roteamento
                </span>
                {simResult.shouldHandover && (
                  <Badge variant="destructive" className="text-[10px] py-0">
                    Transbordo Humano Acionado
                  </Badge>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-muted-foreground">
                <div>
                  Contato: <strong className="text-foreground">{simResult.guestContext.guestName || "Lead / Sem Reserva"}</strong>
                </div>
                <div>
                  Estadia: <strong className="text-foreground">{simResult.guestContext.stayStatus}</strong>
                </div>
                {simResult.guestContext.flatNumber && (
                  <div>
                    Flat: <strong className="text-foreground">{simResult.guestContext.flatNumber}</strong>
                  </div>
                )}
                <div>
                  Decisão:{" "}
                  <strong className="text-foreground">
                    {simResult.blockedByGate ? "Silencioso (Gate)" : simResult.functionCall?.name || "Resposta Direta"}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
