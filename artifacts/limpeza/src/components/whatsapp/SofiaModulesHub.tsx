import React, { useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { CorpFlatsIcon } from "@/components/brand-logo"
import {
  Bot,
  CalendarCheck,
  Car,
  Check,
  ChevronRight,
  Clock,
  FileText,
  Info,
  Link2,
  Mail,
  Moon,
  Phone,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
} from "lucide-react"

export interface IsolatedModulesConfig {
  emailCorrection: boolean
  guestPhoneCapture: boolean
  vehicleCapture: boolean
  otaAutoLink: boolean
  fiscalMissingDoc: boolean
  npsAutoResponse: boolean
  arrivalEstimateCapture: boolean
  offlineNightTriage: boolean
  offlineNightTriageStart: string
  offlineNightTriageEnd: string
}

interface SofiaModulesHubProps {
  reservationAssistantCfg: any
  setReservationAssistantCfg: React.Dispatch<React.SetStateAction<any>>
  resAssistantWhitelistInput: string
  setResAssistantWhitelistInput: (val: string) => void
  resAssistantBlacklistInput: string
  setResAssistantBlacklistInput: (val: string) => void
  savingResAssistant: boolean
  onSaveReservationAssistant: (overridePatch?: Record<string, any>) => Promise<void>
  isolatedModules: IsolatedModulesConfig
  savingIsolatedModuleKey: string | null
  onUpdateIsolatedModules: (patch: Partial<IsolatedModulesConfig>, keyLabel?: string) => Promise<void>
  aiConfig: any
  setAiConfig: React.Dispatch<React.SetStateAction<any>>
  aiChannel: any
  savingAiConfig: boolean
  onToggleGeneralSofiaEnabled: (enabled: boolean) => Promise<void>
  onSaveAiConfig: () => Promise<void>
  rawAutomationNumInputs: Record<string, string>
  setRawAutomationNumInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>
  onOpenSimulator: (mode: "reservation_assistant" | "general", sampleMsg?: string) => void
  onGoToChannels: () => void
}

const MICRO_MODULES_META: Array<{
  key: keyof IsolatedModulesConfig
  title: string
  description: string
  scopeTag: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    key: "emailCorrection",
    title: "Correção Automática de E-mail",
    description: "Lê a resposta do hóspede quando um e-mail volta inválido, corrige o cadastro na reserva e reenvia os avisos pendentes.",
    scopeTag: "Opera com Sofia Geral OFF",
    icon: Mail,
  },
  {
    key: "guestPhoneCapture",
    title: "Captura de Telefone do Hóspede",
    description: "Identifica o WhatsApp real do hóspede informado pelo solicitante/empresa e libera a régua automática.",
    scopeTag: "Opera com Sofia Geral OFF",
    icon: Phone,
  },
  {
    key: "npsAutoResponse",
    title: "Avaliação & Respostas NPS",
    description: "Processa notas 1 a 5 pós-checkout, envia link do Google para nota 5 e abre recuperação automática para notas ≤ 4.",
    scopeTag: "Pós-checkout automático",
    icon: Star,
  },
  {
    key: "vehicleCapture",
    title: "Cadastro de Veículo / Garagem",
    description: "Detecta placa, modelo e cor enviados no WhatsApp, vincula na reserva e notifica a portaria 24h.",
    scopeTag: "Opera com Sofia Geral OFF",
    icon: Car,
  },
  {
    key: "otaAutoLink",
    title: "Vínculo Automático de Reserva OTA",
    description: "Reconhece códigos Booking.com / Airbnb enviados no chat, vincula o telefone e envia o Pré-Check-in Digital.",
    scopeTag: "Opera com Sofia Geral OFF",
    icon: Link2,
  },
  {
    key: "fiscalMissingDoc",
    title: "Coleta Fiscal Pós-Checkout (CPF/CNPJ)",
    description: "Recebe o CPF/CNPJ pendente após o check-out para concluir a emissão automática da NFS-e.",
    scopeTag: "Opera com Sofia Geral OFF",
    icon: FileText,
  },
  {
    key: "arrivalEstimateCapture",
    title: "Previsão de Chegada (Limpeza)",
    description: "Lê o horário de chegada informado no dia do check-in e marca prioridade na governança se chegar até 15h.",
    scopeTag: "Dia do check-in",
    icon: CalendarCheck,
  },
  {
    key: "offlineNightTriage",
    title: "Triagem Noturna Offline (0 tokens)",
    description: "Acolhimento determinístico fora do expediente quando a Sofia Geral está desligada (nunca interfere no Assistente de Reservas).",
    scopeTag: "Fora do expediente",
    icon: Moon,
  },
]

const HOLD_POLICY_FIELDS: Array<{ key: string; label: string }> = [
  { key: "scarcityMaxFlats", label: "Escassez (até N flats)" },
  { key: "scarcityMinutes", label: "Prazo Escassez (min)" },
  { key: "mediumMaxFlats", label: "Disp. Média (até N flats)" },
  { key: "mediumSameDayMinutes", label: "Média Hoje (min)" },
  { key: "mediumFutureMinutes", label: "Média Futuro (min)" },
  { key: "highSameDayMinutes", label: "5+ Flats Hoje (min)" },
  { key: "shortAdvanceMaxDays", label: "Curto Prazo 23:59 (até N dias)" },
  { key: "shortAdvanceMinHours", label: "Piso 23:59 (mín. horas)" },
  { key: "midAdvanceMaxDays", label: "Médio Prazo (até N dias)" },
  { key: "midAdvanceHours", label: "Prazo Médio (horas)" },
  { key: "longAdvanceHours", label: "Longo Prazo 21+d (horas)" },
]

export const SofiaModulesHub: React.FC<SofiaModulesHubProps> = ({
  reservationAssistantCfg,
  setReservationAssistantCfg,
  resAssistantWhitelistInput,
  setResAssistantWhitelistInput,
  resAssistantBlacklistInput,
  setResAssistantBlacklistInput,
  savingResAssistant,
  onSaveReservationAssistant,
  isolatedModules,
  savingIsolatedModuleKey,
  onUpdateIsolatedModules,
  aiConfig,
  setAiConfig,
  aiChannel,
  savingAiConfig,
  onToggleGeneralSofiaEnabled,
  onSaveAiConfig,
  rawAutomationNumInputs,
  setRawAutomationNumInputs,
  onOpenSimulator,
  onGoToChannels,
}) => {
  const [triageStartDraft, setTriageStartDraft] = useState(isolatedModules.offlineNightTriageStart || "20:00")
  const [triageEndDraft, setTriageEndDraft] = useState(isolatedModules.offlineNightTriageEnd || "08:00")

  const activeMicroCount = MICRO_MODULES_META.filter(m => Boolean(isolatedModules[m.key])).length
  const generalSofiaEnabled = Boolean(aiConfig?.enabled) && aiChannel?.enabled !== false
  const generalSofiaTestMode = aiChannel?.testMode !== undefined ? Boolean(aiChannel.testMode) : Boolean(aiConfig?.testModeOnly)
  const generalWhitelistLabel = Array.isArray(aiChannel?.whitelist) && aiChannel.whitelist.length > 0
    ? aiChannel.whitelist.join(", ")
    : "22998505276"

  const hp = reservationAssistantCfg.holdPolicy || {}

  return (
    <div className="space-y-6 animate-in fade-in-50 duration-200">
      {/* 1. Disclosure Compacto: Como os módulos interagem no WhatsApp */}
      <details className="group rounded-2xl border border-[#C5A059]/35 bg-[#F8FAFC] dark:bg-[#091E26]/65 px-4 py-3 shadow-2xs">
        <summary className="list-none flex items-center justify-between gap-2 cursor-pointer select-none text-xs font-bold text-[#091E26] dark:text-[#E5C98B]">
          <span className="flex items-center gap-2">
            <ChevronRight className="w-4 h-4 text-[#C5A059] transition-transform duration-200 group-open:rotate-90 shrink-0" />
            <Info className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#C5A059] shrink-0" />
            <span>Como os módulos da Sofia interagem ao receber uma mensagem (Ordem Real de Execução)</span>
          </span>
          <span className="text-[10px] font-semibold text-muted-foreground hidden sm:inline">
            Clique para ver o fluxo completo
          </span>
        </summary>

        <div className="mt-3 pt-3 border-t border-[#C5A059]/25 grid grid-cols-1 md:grid-cols-4 gap-2.5 text-[11px]">
          <div className="p-3 rounded-xl bg-white dark:bg-[#091E26] border border-border space-y-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#C5A059]">
              Etapa 1 • Imediato
            </span>
            <p className="font-bold text-foreground">OTP, NPS, Chegada & Correções</p>
            <p className="text-muted-foreground leading-snug">
              Código OTP, resposta de nota NPS, previsão de chegada e respostas pendentes de e-mail ou telefone do hóspede.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#0F3D4C]/8 dark:bg-[#0F3D4C]/35 border border-[#C5A059]/45 space-y-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#0F3D4C] dark:text-[#E5C98B]">
              Etapa 2 • Prioridade Reservas
            </span>
            <p className="font-bold text-foreground">Assistente de Reservas (Isolado)</p>
            <p className="text-muted-foreground leading-snug">
              Se ligado, assume <strong>antes</strong> da Sofia Geral qualquer pedido de nova reserva/cotação. Bloqueia late check-out e assuntos operacionais.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white dark:bg-[#091E26] border border-border space-y-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#C5A059]">
              Etapa 3 • Micro-Módulos
            </span>
            <p className="font-bold text-foreground">Operacionais Silenciosos</p>
            <p className="text-muted-foreground leading-snug">
              Vínculo OTA, placa/garagem, CPF fiscal pós-checkout e triagem noturna (0 tokens) rodam mesmo com a Sofia Geral desligada.
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white dark:bg-[#091E26] border border-border space-y-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">
              Etapa 4 • Concierge Completo
            </span>
            <p className="font-bold text-foreground">Sofia Geral (Canal #2)</p>
            <p className="text-muted-foreground leading-snug">
              Só responde se estiver ligada (e liberada na Whitelist/Modo Teste do Canal #2) para dúvidas gerais de estadia.
            </p>
          </div>
        </div>
      </details>

      {/* 2. CARD PRINCIPAL EM DESTAQUE: ASSISTENTE DE RESERVAS (SOFIA RESERVAS — UPGRADE OFICIAL) */}
      <Card className="border border-[#C5A059]/50 shadow-md rounded-2xl overflow-hidden bg-card">
        <CardHeader className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white border-b border-[#C5A059]/35 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="shrink-0 mt-0.5">
                <CorpFlatsIcon className="w-9 h-9" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#E5C98B] bg-[#C5A059]/15 border border-[#C5A059]/40 px-2 py-0.5 rounded-full">
                    Módulo Oficial de Pré-Reservas • Isolado
                  </span>
                  <Badge
                    variant="outline"
                    className={
                      reservationAssistantCfg.enabled
                        ? reservationAssistantCfg.testMode
                          ? "bg-amber-500/20 text-amber-200 border-amber-400/45 text-[10px] font-bold"
                          : "bg-emerald-500/20 text-emerald-200 border-emerald-400/45 text-[10px] font-bold"
                        : "bg-white/10 text-slate-200 border-white/20 text-[10px] font-bold"
                    }
                  >
                    {reservationAssistantCfg.enabled
                      ? reservationAssistantCfg.testMode
                        ? "ATIVO • Modo Teste"
                        : "ATIVO • Produção"
                      : "DESLIGADO"}
                  </Badge>
                  {savingResAssistant && (
                    <span className="text-[10px] text-[#E5C98B] inline-flex items-center gap-1">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Salvando...
                    </span>
                  )}
                </div>
                <CardTitle className="text-base font-extrabold tracking-tight text-white">
                  Assistente de Reservas (Sofia Reservas)
                </CardTitle>
                <CardDescription className="text-xs text-slate-200/85 leading-relaxed">
                  Substituição oficial do fluxo antigo de pré-reservas. Tem prioridade sobre a Sofia Geral para novas reservas, coleta os 4 itens obrigatórios, consulta o Raio-X sob demanda com trava automática de flat, aplica Tarifa Fixa do CRM e ignora late check-out / assuntos de estadia.
                </CardDescription>
              </div>
            </div>

            <div className="flex items-center gap-2.5 bg-[#091E26]/85 px-3.5 py-2 rounded-xl border border-[#C5A059]/45 shrink-0 self-start sm:self-center">
              <Label
                htmlFor="res-assistant-toggle"
                className="text-xs font-extrabold text-[#E5C98B] cursor-pointer whitespace-nowrap"
              >
                {reservationAssistantCfg.enabled ? "LIGADO" : "DESLIGADO"}
              </Label>
              <Switch
                id="res-assistant-toggle"
                checked={Boolean(reservationAssistantCfg.enabled)}
                disabled={savingResAssistant}
                onCheckedChange={checked => {
                  setReservationAssistantCfg((prev: any) => ({ ...prev, enabled: checked }))
                  onSaveReservationAssistant({ enabled: checked })
                }}
                className="data-[state=checked]:bg-emerald-500"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Controles com Auto-Save */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="p-3.5 rounded-xl border border-[#C5A059]/30 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/60 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <Label htmlFor="res-assistant-testmode" className="text-xs font-bold text-[#091E26] dark:text-[#E5C98B] cursor-pointer">
                    Modo Teste Próprio (Whitelist Independente)
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Restringe o Assistente de Reservas apenas aos telefones da lista abaixo (salva na hora).
                  </p>
                </div>
                <Switch
                  id="res-assistant-testmode"
                  checked={Boolean(reservationAssistantCfg.testMode)}
                  disabled={savingResAssistant}
                  onCheckedChange={checked => {
                    setReservationAssistantCfg((prev: any) => ({ ...prev, testMode: checked }))
                    onSaveReservationAssistant({ testMode: checked })
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="res-assistant-whitelist" className="text-[11px] font-semibold text-muted-foreground">
                    Whitelist (autorizados no teste)
                  </Label>
                  <Input
                    id="res-assistant-whitelist"
                    value={resAssistantWhitelistInput}
                    onChange={e => setResAssistantWhitelistInput(e.target.value)}
                    placeholder="Ex: 22998505276"
                    className="h-9 text-xs font-mono rounded-xl"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="res-assistant-blacklist" className="text-[11px] font-semibold text-muted-foreground">
                    Blacklist (nunca responder)
                  </Label>
                  <Input
                    id="res-assistant-blacklist"
                    value={resAssistantBlacklistInput}
                    onChange={e => setResAssistantBlacklistInput(e.target.value)}
                    placeholder="Opcional: 22999990000"
                    className="h-9 text-xs font-mono rounded-xl"
                  />
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-border bg-muted/20 space-y-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <Label htmlFor="res-assistant-24h" className="text-xs font-bold text-foreground cursor-pointer">
                    Operação 24h (Prioridade sobre Triagem Noturna)
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Ativo: atende reservas a qualquer hora. Desligado: atua apenas das 08h às 20h.
                  </p>
                </div>
                <Switch
                  id="res-assistant-24h"
                  checked={reservationAssistantCfg.operate24h !== false}
                  disabled={savingResAssistant}
                  onCheckedChange={checked => {
                    setReservationAssistantCfg((prev: any) => ({ ...prev, operate24h: checked }))
                    onSaveReservationAssistant({ operate24h: checked })
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-border/60">
                <div>
                  <Label htmlFor="res-assistant-admin-alert" className="text-xs font-bold text-foreground cursor-pointer">
                    Alertar WhatsApp do Gestor ao gerar Pré-Reserva
                  </Label>
                  <p className="text-[11px] text-muted-foreground">
                    Opcional — a notificação interna no painel do sistema fica sempre ativa.
                  </p>
                </div>
                <Switch
                  id="res-assistant-admin-alert"
                  checked={Boolean(reservationAssistantCfg.notifyAdminOnPreReservation)}
                  disabled={savingResAssistant}
                  onCheckedChange={checked => {
                    setReservationAssistantCfg((prev: any) => ({ ...prev, notifyAdminOnPreReservation: checked }))
                    onSaveReservationAssistant({ notifyAdminOnPreReservation: checked })
                  }}
                />
              </div>
            </div>
          </div>

          {/* Régua Dinâmica de Validade (Native <details>, sem heading dentro de <summary>) */}
          <details className="group rounded-xl border border-[#C5A059]/35 bg-[#F8FAFC] dark:bg-[#091E26]/55 p-3.5">
            <summary className="list-none flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none">
              <div className="flex items-center gap-2 min-w-0">
                <ChevronRight className="w-4 h-4 text-[#C5A059] transition-transform duration-200 group-open:rotate-90 shrink-0" />
                <Clock className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059] shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs font-extrabold text-[#091E26] dark:text-[#E5C98B] block">
                    Régua Dinâmica de Validade da Pré-Reserva (Única Fonte Oficial)
                  </span>
                  <span className="text-[11px] text-muted-foreground block">
                    1–{hp.scarcityMaxFlats ?? 2} flats: <strong>{hp.scarcityMinutes ?? 30}m</strong> • 3–{hp.mediumMaxFlats ?? 4} flats: <strong>{hp.mediumSameDayMinutes ?? 60}m/{hp.mediumFutureMinutes ?? 120}m</strong> • 5+ hoje: <strong>{hp.highSameDayMinutes ?? 120}m</strong> • 1–{hp.shortAdvanceMaxDays ?? 6}d: <strong>23:59</strong> • 7–{hp.midAdvanceMaxDays ?? 20}d: <strong>{hp.midAdvanceHours ?? 48}h</strong> • 21+d: <strong>{hp.longAdvanceHours ?? 72}h</strong>
                  </span>
                </div>
              </div>
              <span className="text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] px-2.5 py-1 rounded-lg border border-[#C5A059]/40 bg-white dark:bg-[#091E26]">
                Editar Faixas
              </span>
            </summary>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 pt-3 mt-3 border-t border-[#C5A059]/25">
              {HOLD_POLICY_FIELDS.map(item => (
                <div key={item.key} className="space-y-1">
                  <Label className="text-[10px] font-semibold text-muted-foreground">{item.label}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={hp[item.key] ?? ""}
                    onChange={e =>
                      setReservationAssistantCfg((prev: any) => ({
                        ...prev,
                        holdPolicy: {
                          ...(prev.holdPolicy || {}),
                          [item.key]: Number(e.target.value),
                        },
                      }))
                    }
                    className="h-8 text-xs font-mono rounded-xl bg-background"
                  />
                </div>
              ))}
            </div>
          </details>

          {/* Garantias Ativas + Ações */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              <span className="px-2 py-1 rounded-lg bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B] font-semibold">
                ✓ 4 Perguntas Obrigatórias
              </span>
              <span className="px-2 py-1 rounded-lg bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B] font-semibold">
                ✓ Sem pergunta ativa de cama inteira
              </span>
              <span className="px-2 py-1 rounded-lg bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B] font-semibold">
                ✓ Bloqueia Late Check-out / Operacional
              </span>
              <span className="px-2 py-1 rounded-lg bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B] font-semibold">
                ✓ Raio-X + Trava de Flat + Tarifa Fixa CRM
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onOpenSimulator(
                    "reservation_assistant",
                    "Quero reservar de 20 a 22 para 2 pessoas, algum flat tem micro-ondas?"
                  )
                }
                className="h-9 text-xs font-bold rounded-xl border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]"
              >
                <Play className="w-3.5 h-3.5 mr-1.5" />
                Testar no Simulador
              </Button>
              <Button
                type="button"
                onClick={() => onSaveReservationAssistant()}
                disabled={savingResAssistant}
                className="h-9 px-4 text-xs font-bold rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5"
              >
                {savingResAssistant ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Salvar Listas & Faixas
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 3. CENTRAL DE MICRO-MÓDULOS ISOLADOS DA SOFIA (LIBERAÇÃO GRADUAL) */}
      <Card className="border border-border rounded-2xl shadow-xs overflow-hidden">
        <CardHeader className="pb-3 border-b bg-[#F8FAFC] dark:bg-[#091E26]/40">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold text-[#091E26] dark:text-[#E5C98B] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C5A059]" />
                Central de Micro-Módulos Isolados da Sofia
              </CardTitle>
              <CardDescription className="text-xs">
                Funcionalidades cirúrgicas que podem ficar ligadas individualmente mesmo com a Sofia Geral 100% desligada (auto-save imediato).
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="text-[11px] font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] bg-[#C5A059]/10 shrink-0 self-start sm:self-center"
            >
              {activeMicroCount} de {MICRO_MODULES_META.length} ativos
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {MICRO_MODULES_META.map(mod => {
              const Icon = mod.icon
              const isOn = Boolean(isolatedModules[mod.key])
              const isSaving = savingIsolatedModuleKey === mod.key

              return (
                <div
                  key={mod.key}
                  className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                    isOn
                      ? "bg-card border-[#0F3D4C]/30 dark:border-[#C5A059]/35 shadow-2xs"
                      : "bg-muted/35 border-dashed border-border opacity-80"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div
                        className={`p-2 rounded-xl shrink-0 ${
                          isOn
                            ? "bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B]"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <Switch
                        id={`micro-mod-${mod.key}`}
                        checked={isOn}
                        disabled={isSaving}
                        onCheckedChange={checked =>
                          onUpdateIsolatedModules({ [mod.key]: checked } as Partial<IsolatedModulesConfig>, mod.key)
                        }
                        className="data-[state=checked]:bg-emerald-600 scale-90"
                      />
                    </div>
                    <div>
                      <Label
                        htmlFor={`micro-mod-${mod.key}`}
                        className="text-xs font-extrabold text-foreground leading-snug block cursor-pointer"
                      >
                        {mod.title}
                      </Label>
                      <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                        {mod.description}
                      </p>
                    </div>

                    {mod.key === "offlineNightTriage" && isOn && (
                      <div className="pt-2 border-t border-border/60 space-y-1.5">
                        <span className="text-[10px] font-bold text-muted-foreground block">
                          Janela Noturna (Brasília):
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Input
                            type="time"
                            value={triageStartDraft}
                            onChange={e => setTriageStartDraft(e.target.value)}
                            className="h-7 text-[11px] font-mono px-1.5"
                          />
                          <span className="text-[10px] text-muted-foreground">às</span>
                          <Input
                            type="time"
                            value={triageEndDraft}
                            onChange={e => setTriageEndDraft(e.target.value)}
                            className="h-7 text-[11px] font-mono px-1.5"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={savingIsolatedModuleKey === "offlineNightTriageSchedule"}
                            onClick={() =>
                              onUpdateIsolatedModules(
                                {
                                  offlineNightTriageStart: triageStartDraft,
                                  offlineNightTriageEnd: triageEndDraft,
                                },
                                "offlineNightTriageSchedule"
                              )
                            }
                            className="h-7 px-2 text-[10px] font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0"
                          >
                            OK
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-border/60 flex items-center justify-between text-[10px]">
                    <span className="text-muted-foreground font-medium truncate">{mod.scopeTag}</span>
                    <Badge
                      variant="outline"
                      className={`text-[9px] px-1.5 py-0 font-bold shrink-0 ${
                        isOn
                          ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-900 dark:text-slate-400"
                      }`}
                    >
                      {isSaving ? "..." : isOn ? "Ativo" : "Pausado"}
                    </Badge>
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* 4. SOFIA GERAL COMPLETA (CONCIERGE — SEM DUPLICAR WHITELIST/BLACKLIST DE CANAIS) */}
      <Card className="border border-border rounded-2xl shadow-xs overflow-hidden">
        <CardHeader className="pb-3 border-b bg-[#F8FAFC] dark:bg-[#091E26]/40">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <CardTitle className="text-base font-extrabold text-[#091E26] dark:text-[#E5C98B] flex items-center gap-2">
                  <Bot className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059]" />
                  Sofia Geral Completa (Concierge — Canal #2)
                </CardTitle>
                <Badge
                  variant="outline"
                  className={
                    !generalSofiaEnabled
                      ? "bg-slate-100 text-slate-700 border-slate-300 text-[10px] font-bold"
                      : generalSofiaTestMode
                      ? "bg-amber-50 text-amber-800 border-amber-300 text-[10px] font-bold"
                      : "bg-emerald-50 text-emerald-800 border-emerald-300 text-[10px] font-bold"
                  }
                >
                  {!generalSofiaEnabled
                    ? "DESLIGADA (Apenas Micro-Módulos Ativos)"
                    : generalSofiaTestMode
                    ? "Ativa • Modo Teste (Canal #2)"
                    : "Ativa • Produção (Canal #2)"}
                </Badge>
              </div>
              <CardDescription className="text-xs">
                Atendimento conversacional completo para dúvidas de estadia (Wi-Fi, garagem, café, check-out, manutenção). Pode ficar desligada enquanto os micro-módulos acima trabalham.
              </CardDescription>
            </div>

            <div className="flex items-center gap-2.5 bg-background px-3.5 py-2 rounded-xl border border-border shrink-0 self-start sm:self-center">
              <Label htmlFor="general-sofia-master-switch" className="text-xs font-extrabold cursor-pointer">
                {generalSofiaEnabled ? "LIGADA" : "DESLIGADA"}
              </Label>
              <Switch
                id="general-sofia-master-switch"
                checked={generalSofiaEnabled}
                onCheckedChange={checked => onToggleGeneralSofiaEnabled(checked)}
                className="data-[state=checked]:bg-emerald-600"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Vínculo Limpo com Canais & Segurança (Fonte Única da Verdade para Whitelist/Modo Teste) */}
          <div className="p-3 rounded-xl border border-[#C5A059]/35 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 text-xs">
              <ShieldCheck className="w-4 h-4 text-[#0F3D4C] dark:text-[#C5A059] shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-foreground block">
                  Segurança, Modo Teste & Whitelist do Canal #2 ({generalSofiaTestMode ? `Modo Teste: ${generalWhitelistLabel}` : "Produção liberada"})
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Para evitar controles duplicados, Modo Teste, Redirecionamento, Whitelist e Blacklist do Canal #2 ficam centralizados exclusivamente na aba <strong>Canais & Segurança</strong>.
                </span>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onGoToChannels}
              className="h-8 text-xs font-bold rounded-xl border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0 gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5" />
              Abrir Canais & Segurança
            </Button>
          </div>

          {/* Motor LLM (Usado pelo Assistente de Reservas e Sofia Geral) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <Label className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#C5A059]" />
                Modelo Gemini Principal (Sofia Geral & Reservas)
              </Label>
              <Badge variant="outline" className="text-[10px] font-bold border-emerald-400 text-emerald-700 dark:text-emerald-300">
                Roteamento Econômico + Cache Implícito
              </Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                {
                  id: "gemini-3.8-flash",
                  title: "Gemini 3.8 Flash",
                  badge: "Recomendado • Econômico",
                  desc: "Rápido, preciso com Tool Calling e Cache Implícito. Classificações leves usam 3.5 Flash-Lite.",
                },
                {
                  id: "gemini-4-argon",
                  title: "Gemini 4 Argon",
                  badge: "Opcional • Raciocínio Pesado",
                  desc: "Modelo flagship (maior custo por token). Use apenas se precisar de raciocínio máximo.",
                },
              ].map(m => {
                const currentModel = aiConfig.preferredModel === "gemini-4-argon" ? "gemini-4-argon" : "gemini-3.8-flash"
                const selected = currentModel === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAiConfig((prev: any) => ({ ...prev, preferredModel: m.id }))}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      selected
                        ? "border-[#0F3D4C] bg-[#0F3D4C]/8 dark:border-[#C5A059] dark:bg-[#0F3D4C]/30 ring-1 ring-[#0F3D4C]/40 dark:ring-[#C5A059]/50"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-extrabold text-foreground">{m.title}</span>
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B]">
                        {m.badge}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">{m.desc}</p>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Modo de Operação + Delay + Identidade */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              {
                id: "autonomous",
                title: "Autônomo",
                desc: "Responde sozinho e pausa automaticamente se um atendente humano intervir.",
              },
              {
                id: "copilot",
                title: "Copiloto",
                desc: "Nunca envia sozinho na Sofia Geral — gera sugestões de 1 clique no Chat Ao Vivo.",
              },
              {
                id: "off_hours",
                title: "Fora do Expediente",
                desc: "Autônomo à noite e fins de semana; copiloto durante o horário comercial.",
              },
            ].map(op => {
              const selected = (aiConfig.mode || "autonomous") === op.id
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => setAiConfig((prev: any) => ({ ...prev, mode: op.id }))}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    selected
                      ? "border-[#0F3D4C] bg-[#0F3D4C]/8 dark:border-[#C5A059] dark:bg-[#0F3D4C]/30 ring-1 ring-[#0F3D4C]/40 dark:ring-[#C5A059]/50"
                      : "border-border bg-background hover:bg-muted/40"
                  }`}
                >
                  <span className="text-xs font-extrabold text-foreground block mb-1">{op.title}</span>
                  <p className="text-[11px] text-muted-foreground leading-snug">{op.desc}</p>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Nome do Agente</Label>
              <Input
                value={aiConfig.agentName || ""}
                onChange={e => setAiConfig((prev: any) => ({ ...prev, agentName: e.target.value }))}
                placeholder="Ex: Sofia"
                className="h-9 text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Cargo / Papel</Label>
              <Input
                value={aiConfig.agentRole || ""}
                onChange={e => setAiConfig((prev: any) => ({ ...prev, agentRole: e.target.value }))}
                placeholder="Ex: Concierge Virtual CorpFlats"
                className="h-9 text-xs rounded-xl"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="response-delay" className="text-xs font-semibold">
                Delay Humanizado (segundos)
              </Label>
              <Input
                id="response-delay"
                type="number"
                min="1"
                max="15"
                value={rawAutomationNumInputs.responseDelay ?? (aiConfig.responseDelaySeconds || 3)}
                onChange={e => {
                  const raw = e.target.value
                  setRawAutomationNumInputs(prev => ({ ...prev, responseDelay: raw }))
                  if (raw.trim() === "") return
                  const parsed = Number(raw)
                  if (!Number.isNaN(parsed)) {
                    setAiConfig((prev: any) => ({ ...prev, responseDelaySeconds: Math.min(15, Math.max(1, Math.round(parsed))) }))
                  }
                }}
                onBlur={() => {
                  const raw = rawAutomationNumInputs.responseDelay
                  if (raw !== undefined) {
                    const parsed = raw.trim() === "" ? 3 : Number(raw)
                    const clamped = Number.isNaN(parsed) ? 3 : Math.min(15, Math.max(1, Math.round(parsed)))
                    setAiConfig((prev: any) => ({ ...prev, responseDelaySeconds: clamped }))
                    setRawAutomationNumInputs(prev => {
                      const n = { ...prev }
                      delete n.responseDelay
                      return n
                    })
                  }
                }}
                className="h-9 text-xs font-mono rounded-xl"
              />
            </div>
          </div>

          {/* Prompt Base recolhido em <details> (evita poluição visual na tela principal) */}
          <details className="group rounded-xl border border-border bg-muted/20 p-3">
            <summary className="list-none flex items-center justify-between gap-2 cursor-pointer select-none text-xs font-bold text-foreground">
              <span className="flex items-center gap-2">
                <ChevronRight className="w-3.5 h-3.5 text-[#C5A059] transition-transform duration-200 group-open:rotate-90" />
                <span>Avançado: Prompt Base da Sofia Geral (não afeta o Assistente de Reservas)</span>
              </span>
              <span className="text-[10px] text-muted-foreground font-normal">Expandir / Editar</span>
            </summary>
            <div className="mt-3 pt-3 border-t border-border/60 space-y-2">
              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setAiConfig((prev: any) => ({
                      ...prev,
                      systemPrompt:
                        "Você é a Sofia, concierge virtual inteligente e acolhedora dos flats executivos da CorpFlats no Edifício Soho Residence Service (Campos dos Goytacazes/RJ).\nSeu objetivo é responder dúvidas de estadia com precisão usando as ferramentas do sistema.\n\nDIRETRIZES:\n1. Português brasileiro acolhedor, natural e objetivo.\n2. Nunca invente números de apartamentos, códigos, valores ou comodidades inexistentes (o prédio não possui piscina nem varanda).\n3. Consulte sempre valores reais via calcular_orcamento — nunca cite tabelas fixas antigas.\n4. Se o hóspede pedir atendente humano, transfira com simpatia.",
                    }))
                  }
                  className="h-7 text-[11px] text-muted-foreground hover:text-foreground gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restaurar Prompt Limpo
                </Button>
              </div>
              <Textarea
                rows={6}
                value={aiConfig.systemPrompt || ""}
                onChange={e => setAiConfig((prev: any) => ({ ...prev, systemPrompt: e.target.value }))}
                className="text-xs font-mono leading-relaxed bg-background"
                placeholder="Instruções base da Sofia Geral..."
              />
            </div>
          </details>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenSimulator("general", "Qual a senha do wifi?")}
              className="h-9 text-xs font-bold rounded-xl border-border"
            >
              <Play className="w-3.5 h-3.5 mr-1.5" />
              Testar Sofia Geral
            </Button>
            <Button
              type="button"
              onClick={onSaveAiConfig}
              disabled={savingAiConfig}
              className="h-9 px-4 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 font-bold text-xs gap-1.5"
            >
              {savingAiConfig ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Salvar Ajustes da Sofia Geral
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
