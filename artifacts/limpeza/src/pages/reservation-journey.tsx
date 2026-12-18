import { useState, useEffect, useMemo } from "react"
import { useLocation } from "wouter"
import { useGetMe } from "@workspace/api-client-react"
import { Shell } from "@/components/layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { 
  GitFork, 
  Workflow, 
  Clock, 
  Send, 
  CheckCircle2, 
  AlertCircle, 
  Calendar, 
  User, 
  Mail, 
  MessageSquare, 
  Car, 
  Coffee, 
  Star, 
  FileText, 
  Smartphone, 
  Sparkles, 
  ShieldCheck, 
  Check, 
  ArrowRight, 
  ChevronRight, 
  ExternalLink, 
  Eye, 
  RefreshCw, 
  Play, 
  CheckCheck, 
  Key, 
  Building2, 
  Layers, 
  Info,
  DollarSign,
  Compass,
  Zap,
  Globe,
  HelpCircle,
  QrCode,
  Paperclip,
  Share2
} from "lucide-react"

// ── Tipos de Dados da Jornada ──────────────────────────────────────────────────

export interface JourneyNode {
  id: string
  stageNumber: number
  stageName: string
  title: string
  subtitle: string
  triggerEvent: string
  channelType: "whatsapp" | "email" | "both" | "internal"
  recipients: Array<"hospede" | "recepcao" | "garagem" | "camareira" | "solicitante">
  timingLabel: string
  condition?: string
  channelsAllowed: string[] // 'site', 'whatsapp', 'booking', 'airbnb', 'outros'
  description: string
  messagePreview: string
  buttons?: Array<{ label: string; type: string; url?: string }>
  hasAttachment?: boolean
  attachmentName?: string
  badgeVariant?: "default" | "secondary" | "outline" | "destructive"
  editUrl: string
  category: "reserva" | "pagamento" | "pre_estadia" | "checkin" | "estadia" | "checkout" | "pos_estadia" | "excecao"
}

// ── Base de Conhecimento: Todos os Nós da Jornada Cadastrados no Sistema ───────

export const JOURNEY_NODES: JourneyNode[] = [
  // ── ETAPA 1: CRIAÇÃO & PRÉ-RESERVA ─────────────────────────────────────────
  {
    id: "node_pre_reserva",
    stageNumber: 1,
    stageName: "1. Criação de Reserva",
    title: "Pré-Reserva • Aguardando Pagamento para Confirmação",
    subtitle: "Enviado exclusivamente ao Solicitante (ou Hóspede 1 se sem solicitante)",
    triggerEvent: "pre_reservation_created",
    channelType: "whatsapp",
    recipients: ["solicitante"],
    timingLabel: "Imediato ao registrar",
    condition: "Reserva sem pagamento ou com sinal pendente",
    channelsAllowed: ["site", "whatsapp", "outros"],
    description: "Disparado para reservas que entram como pré-reserva (não pagas). Acrescenta a informação explícita de que a reserva está aguardando pagamento para confirmação definitiva. Enviada apenas para o Solicitante (se não houver solicitante cadastrado, é enviada para o Hóspede 1).",
    messagePreview: `Olá, *{{nome_destinatario}}*! ⏳
Recebemos o pedido de *Pré-Reserva* no *{{nome_hotel}}*!

⚠️ *Importante:* Esta reserva está *Aguardando Pagamento para Confirmação Definitiva*.

📋 *Resumo da Estadia:*
• Código da Reserva: *{{numero_reserva}}*
• Acomodação: *Flat {{quarto}}*
• Entrada (Check-in): *{{data_checkin}} a partir das 14:00*
• Saída (Check-out): *{{data_checkout}} até às 12:00*
• Total de Hóspedes: *{{num_hospedes}}*
• Canal da Reserva: *{{canal_reserva}}*

💰 *Situação Financeira:*
• Valor no Cartão de Crédito: *{{valor_cartao}}*
• Valor com Desconto no PIX (-5%): *{{valor_pix}}*

{{instrucao_pagamento}}`,
    buttons: [
      { label: "💳 Ver Reserva & Pagar", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📋 Copiar Código PIX", type: "COPY", url: "{{link_copiar_pix}}" },
      { label: "📞 Falar com Atendimento", type: "CALL", url: "{{telefone_hotel}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_pre_reserva",
    category: "pagamento"
  },
  {
    id: "node_payment_pending",
    stageNumber: 1,
    stageName: "1. Criação de Reserva",
    title: "Cobrança • Lembrete 1h Pós Pré-Reserva",
    subtitle: "Disparado 1 hora após a criação se ainda não paga",
    triggerEvent: "payment_pending",
    channelType: "whatsapp",
    recipients: ["solicitante"],
    timingLabel: "1 hora após criação da pré-reserva",
    condition: "Status 'pre_reserva' ou saldo pendente após 60 minutos",
    channelsAllowed: ["site", "whatsapp"],
    description: "Enviado pontualmente 1 hora após a criação da pré-reserva, apenas se em 1 hora ela ainda não tiver sido paga ou o status ainda estiver como pré-reserva. Enviada exclusivamente para o Solicitante (ou Hóspede 1 se não houver solicitante).",
    messagePreview: `Olá, *{{nome_destinatario}}*! ⏳
Sua pré-reserva no *{{nome_hotel}}* (*Flat {{quarto}}*) foi gerada há 1 hora e permanece *Aguardando Pagamento* para confirmação definitiva.

📋 *Detalhes da Estadia:*
• Código: *{{numero_reserva}}*
• Período: *{{data_checkin}} a {{data_checkout}}*
• Total de Hóspedes: *{{num_hospedes}}*
• Canal da Reserva: *{{canal_reserva}}*
• Valor no Cartão de Crédito: *{{valor_cartao}}*
• Valor com Desconto no PIX (-5%): *{{valor_pix}}*

Para garantir sua acomodação antes que as datas sejam liberadas, efetue o pagamento via PIX ou Cartão de Crédito pelo portal seguro:
👉 {{link_portal_hospede}}`,
    buttons: [
      { label: "💳 Ver Reserva & Pagar", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📋 Copiar Código PIX", type: "COPY", url: "{{link_copiar_pix}}" },
      { label: "🏨 Ver Minha Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_payment_pending",
    category: "pagamento"
  },

  // ── ETAPA 2: CONFIRMAÇÃO & PAGAMENTO ───────────────────────────────────────
  {
    id: "node_additional_daily_pending",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Diária Extra / Alteração • Cobrança Pendente",
    subtitle: "Disparado para qualquer canal (inclusive Booking e Airbnb)",
    triggerEvent: "additional_daily_pending",
    channelType: "whatsapp",
    recipients: ["hospede", "solicitante"],
    timingLabel: "Imediato à inclusão da diária extra/saldo",
    condition: "Acréscimo de diária ou saldo pendente em reserva existente",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Se uma reserva de qualquer origem (inclusive Booking ou Airbnb) solicita mais 1 diária pelo WhatsApp ou altera a estadia com saldo a pagar, dispara mensagem informando a alteração, período atualizado, valor pendente, botão de copiar código PIX e link seguro para quitação.",
    messagePreview: `Olá, *{{nome_destinatario}}*! 🔄✨
Confirmamos a solicitação de alteração/extensão da sua estadia no *{{nome_hotel}}* (*Flat {{quarto}}*)!

📋 *Resumo Atualizado da Hospedagem:*
• Código da Reserva: *{{numero_reserva}}*
• Período: *{{data_checkin}} até {{data_checkout}}*
• Total de Noites: *{{num_diarias}}*
• Total de Hóspedes: *{{num_hospedes}}*
• Canal da Reserva: *{{canal_reserva}}*

💰 *Saldo Pendente da Alteração:*
• Valor a Quitar: *{{quanto_falta}}*

Você também pode consultar o extrato detalhado e efetuar o pagamento via PIX ou cartão em seu portal seguro:
👉 {{link_portal_hospede}}`,
    buttons: [
      { label: "💳 Ver Detalhes & Pagar", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📋 Copiar Código PIX", type: "COPY", url: "{{link_copiar_pix}}" },
      { label: "🏨 Ver Reserva Atualizada", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_additional_daily_pending",
    category: "pagamento"
  },
  {
    id: "node_additional_daily_expiring_soon",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Lembrete • Pré-Reserva de Diária Extra Expira em Breve",
    subtitle: "Enviado antes de vencer o prazo da diária extra não quitada",
    triggerEvent: "additional_daily_expiring_soon",
    channelType: "whatsapp",
    recipients: ["solicitante"],
    timingLabel: "Faltando 10 min / 30 min / 2h para expirar",
    condition: "Diária extra em pré-reserva ainda aguardando pagamento",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Disparado automaticamente antes do vencimento da Pré-Reserva da Diária Extra com código PIX Copia e Cola e link do portal, informando que caso não seja pago apenas o período extra expira e a reserva original permanece confirmada.",
    messagePreview: `Olá, *{{nome_destinatario}}*! ⏰
Passando para lembrar que a *Pré-Reserva de Diária Extra ({{diarias_extras_expiradas}})* da sua reserva *{{numero_reserva}}* (*Flat {{quarto}}*) *expira em {{tempo_restante_pre_reserva}}* (limite: *{{validade_pre_reserva}}*).

⚠️ _Caso o pagamento da diária extra não seja confirmado até o horário limite, apenas o período adicional expira e sua reserva original ({{data_checkin_original}} a {{data_checkout_original}}) permanece 100% confirmada._`,
    buttons: [
      { label: "💳 Ver Detalhes & Pagar", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📋 Copiar Código PIX", type: "COPY", url: "{{link_copiar_pix}}" },
      { label: "📞 Falar com Atendimento", type: "CALL", url: "{{telefone_hotel}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_additional_daily_expiring_soon",
    category: "pagamento"
  },
  {
    id: "node_additional_daily_expired",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Diária Extra Expirada • Reserva Original Mantida",
    subtitle: "Reverte apenas as diárias extras não pagas e tranquiliza o hóspede",
    triggerEvent: "additional_daily_expired",
    channelType: "whatsapp",
    recipients: ["solicitante"],
    timingLabel: "Imediato ao fim do prazo da diária extra",
    condition: "Prazo de validade da diária extra encerrado sem pagamento",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Enviado automaticamente quando a diária extra pendente expira: libera apenas as datas adicionais no calendário, restaura a reserva original paga e avisa com clareza que a hospedagem principal continua 100% confirmada.",
    messagePreview: `Olá, *{{nome_destinatario}}*! ⏳
Informamos que o prazo de pagamento da *Pré-Reserva de Diária Extra ({{diarias_extras_expiradas}})* vinculada à reserva *{{numero_reserva}}* *expirou*.

✅ *Fique tranquilo(a):* Sua reserva principal de *{{data_checkin_original}} a {{data_checkout_original}}* (*Flat {{quarto}}*) permanece *100% confirmada e garantida*!`,
    buttons: [
      { label: "📞 Falar com Atendimento", type: "CALL", url: "{{telefone_hotel}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_additional_daily_expired",
    category: "pagamento"
  },
  {
    id: "node_payment_confirmed",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Pagamento Confirmado • Pré-Reserva Convertida (Site / WhatsApp)",
    subtitle: "Apenas canais diretos e somente na transição de pré para confirmada",
    triggerEvent: "payment_confirmed",
    channelType: "whatsapp",
    recipients: ["hospede", "solicitante"],
    timingLabel: "Imediato à compensação do pagamento",
    condition: "Reserva direta que muda de status 'pre_reserva' para 'confirmada'",
    channelsAllowed: ["site", "whatsapp"],
    hasAttachment: true,
    attachmentName: "Manual_do_Hospede_CorpFlats.pdf",
    description: "Enviada para o solicitante e o hóspede exclusivamente em reservas do Site ou WhatsApp quando o status for convertido de pré-reserva para confirmada. Reservas do Booking/Airbnb NUNCA recebem esta mensagem nem menções a valores ou contas bancárias.",
    messagePreview: `Olá, *{{primeiro_nome}}*! 💚🎉
Confirmamos o recebimento do seu pagamento de *{{valor_pago}}* via *{{forma_pagamento}}*!

Sua pré-reserva no *{{nome_hotel}}* agora está *Confirmada & Garantida*!

📋 *Resumo da Estadia:*
• Código da Reserva: *{{numero_reserva}}*
• Acomodação: *Flat {{quarto}}*
• Entrada: *{{data_checkin}}* • Saída: *{{data_checkout}}*
• Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • *{{tipo_cama}}*
• Canal da Reserva: *{{canal_reserva}}*

Realize agora seu pré-checkin digital para liberação rápida na portaria:`,
    buttons: [
      { label: "📝 Fazer Check-in Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "🏨 Portal do Hóspede", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "🥐 Escolher Itens do Café", type: "URL", url: "{{link_cafe_manha}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_payment_confirmed",
    category: "pagamento"
  },
  {
    id: "node_res_created_direct",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Nova Reserva Direta (Site / WhatsApp) • Early Check-in às 10:00",
    subtitle: "Criada antes do dia da chegada com flat já definido",
    triggerEvent: "reservation_created",
    channelType: "whatsapp",
    recipients: ["hospede", "solicitante"],
    timingLabel: "Imediato (feita até 23:59 da véspera)",
    condition: "Origem Site ou WhatsApp confirmada",
    channelsAllowed: ["site", "whatsapp"],
    hasAttachment: true,
    attachmentName: "Manual_do_Hospede_CorpFlats.pdf",
    description: "Confirma a reserva com número do flat, status do café da manhã e benefício exclusivo de Early Check-in a partir das 10:00 estritamente mediante disponibilidade.",
    messagePreview: `Olá, *{{nome_hospede}}*! 🌟✨
Sua reserva no *{{nome_hotel}}* está *Confirmada*!

📋 *Resumo da sua Estadia:*
• Código da Reserva: *{{numero_reserva}}*
• Acomodação: *Flat {{quarto}}*
• Entrada (Check-in): *{{data_checkin}} a partir das 14:00*
• Saída (Check-out): *{{data_checkout}} até às 12:00*
• Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • *{{tipo_cama}}*
• Café da Manhã: *{{status_cafe}}*
• Canal da Reserva: *{{canal_reserva}}*

💰 *Situação Financeira:*
• Valor Total: *{{valor_total}}*
• Quanto foi Pago: *{{valor_pago}}*
• Saldo a Quitar: *{{quanto_falta}}*

🎁 *Benefício Exclusivo — Early Check-in a partir das 10:00:*
Como você reservou diretamente conosco, você tem direito à entrada antecipada a partir das 10:00, *ESTRITAMENTE MEDIANTE DISPONIBILIDADE* (depende da desocupação do hóspede anterior e da conclusão da limpeza). Assim que o flat estiver pronto pela governança, você receberá a notificação por aqui!

📍 *Endereço:*
Edifício Soho Residence Service, Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ

Para agilizar sua entrada na portaria, realize com antecedência o seu *Pré-Check-in Digital* pelo botão abaixo:`,
    buttons: [
      { label: "📝 Fazer Check-in Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "🏨 Ver Detalhes da Reserva", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "🥐 Escolher Itens do Café", type: "URL", url: "{{link_cafe_manha}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_new_reservation_direct",
    category: "reserva"
  },
  {
    id: "node_res_created_ota",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Nova Reserva OTA (Booking / Airbnb) • Sem Valores & Flat Oculto",
    subtitle: "Check-in 14:00, checkout 12:00, flat liberado a partir das 12:00 se limpo",
    triggerEvent: "reservation_created",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato à confirmação da OTA",
    condition: "Origem Booking.com ou Airbnb",
    channelsAllowed: ["booking", "airbnb"],
    hasAttachment: true,
    attachmentName: "Manual_do_Hospede_CorpFlats.pdf",
    description: "Reserva confirmada via OTA sem menção a pagamentos nem valores. Comunica check-in às 14:00 e check-out às 12:00, avisa que o flat será liberado a partir das 12:00 se limpo e promove o benefício de Early Check-in às 10:00 em reservas diretas futuras.",
    messagePreview: `Olá, *{{nome_hospede}}*! 🌟
Sua reserva no *{{nome_hotel}}* está *Confirmada*!

📋 *Resumo da sua Estadia:*
• Código da Reserva: *{{numero_reserva}}*
• Entrada (Check-in): *{{data_checkin}} a partir das 14:00*
• Saída (Check-out): *{{data_checkout}} até às 12:00*
• Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • *{{tipo_cama}}*
• Canal da Reserva: *{{canal_reserva}}*

🔑 *Sobre o seu apartamento e liberação de entrada:*
O número do seu flat e instruções de acesso serão enviados no dia da sua chegada *a partir das 12:00*, assim que preparado pela nossa governança.

💡 *Dica CorpFlats:* Em suas próximas viagens, ao reservar diretamente pelo nosso site ou WhatsApp você ganha *Early Check-in gratuito a partir das 10:00*!`,
    buttons: [
      { label: "📝 Fazer Check-in Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "🏨 Ver Minha Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_new_reservation_ota",
    category: "reserva"
  },
  {
    id: "node_sameday_reservation",
    stageNumber: 2,
    stageName: "2. Confirmação & Pagamento",
    title: "Reserva no Mesmo Dia (após 07:01) • Disparo Único Consolidado",
    subtitle: "Unifica confirmação + instruções de chegada em 1 mensagem",
    triggerEvent: "sameday_reservation",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato para reservas criadas hoje após as 07:01",
    condition: "Reserva criada na própria data de check-in a partir das 07:01",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    hasAttachment: true,
    attachmentName: "Manual_do_Hospede_CorpFlats.pdf",
    description: "Para reservas criadas no próprio dia do check-in após as 07:01, o sistema unifica a confirmação e as instruções de chegada numa única mensagem consolidada para evitar spam no WhatsApp do hóspede.",
    messagePreview: `Olá, *{{primeiro_nome}}*! 🌟🔑
Sua reserva no *{{nome_hotel}}* para *HOJE* está *Confirmada*!

📋 *Sua Hospedagem:*
• Código da Reserva: *{{numero_reserva}}*
• Acomodação: *Flat {{quarto}}*
• Entrada (Check-in): *Hoje a partir das {{horario_checkin}}*
• Saída (Check-out): *{{data_checkout}} até às {{horario_checkout}}*
• Hóspedes: *{{num_hospedes}} {{rotulo_pessoas}}* • *{{tipo_cama}}*
• Café da Manhã: *{{status_cafe}}*
• Canal da Reserva: *{{canal_reserva}}*

📍 *Endereço:* {{endereco_hotel}}
🗺️ *Localização no Maps:* {{link_maps}}
🚪 *Portaria:* 24 horas (basta se identificar com seu nome e o número do Flat *{{quarto}}*)

📶 *Wi-Fi do Flat:*
• Rede: *{{wifi_rede}}*
• Senha: *{{wifi_senha}}*

{{mensagem_cafe_incluso}}

{{instrucao_checkin_ou_chegada}}`,
    buttons: [
      { label: "📝 Fazer Check-in Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "📍 Já Cheguei no Flat", type: "URL", url: "{{link_autocheckin}}" },
      { label: "🏨 Portal da Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_sameday_reservation_instructions",
    category: "reserva"
  },

  // ── ETAPA 3: PRÉ-ESTADIA & PRÉ-CHECK-IN DIGITAL ────────────────────────────
  {
    id: "node_pre_checkin_reminder",
    stageNumber: 3,
    stageName: "3. Pré-Estadia (Véspera)",
    title: "Lembrete 24h • Ficha FNRH (Tratativa Hóspede 1 vs 2 & Hóspede Único)",
    subtitle: "Disparado 24h antes apenas para quem ainda não concluiu a ficha digital",
    triggerEvent: "pre_checkin_reminder",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "24 horas antes do check-in",
    condition: "Ficha incompleta. Trata 1 ou 2 hóspedes com opção de confirmar viagem individual",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Disparado apenas se a ficha digital estiver pendente. Se a reserva for para 2 hóspedes e o 1º já preencheu, o texto explica que o titular já completou e envia link para o 2º hóspede, além de oferecer botão/link para auto-declarar que viaja sozinho (ajustando a reserva para 1 hóspede).",
    messagePreview: `Olá, *{{primeiro_nome}}*! Tudo bem? ⏳
Sua chegada ao *{{nome_hotel}}* está próxima (*{{data_checkin}}*)!

{{mensagem_pendencia_hospedes}}

Para que a portaria libere sua entrada imediatamente na chegada sem filas, acesse o link seguro:`,
    buttons: [
      { label: "📝 Ficha Digital de Check-in", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "🏨 Ver Minha Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_pre_checkin_reminder",
    category: "pre_estadia"
  },
  {
    id: "node_pre_checkin_completed",
    stageNumber: 3,
    stageName: "3. Pré-Estadia (Véspera)",
    title: "Check-in Online Concluído • Confirmação & Instruções na Recepção",
    subtitle: "Disparado imediatamente após o hóspede assinar a Ficha Digital (FNRH)",
    triggerEvent: "pre_checkin_completed",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato à conclusão do Check-in Online",
    condition: "Hóspede (Titular ou Acompanhante) conclui o preenchimento da ficha digital",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Confirma que o Check-in Online já está pronto e orienta o hóspede a se identificar na recepção 24h informando que fez o check-in online, que reservou pela CorpFlats e dizendo seu nome ou número do Flat. Se for o titular e houver 2º hóspede pendente, inclui automaticamente o link para o acompanhante preencher a ficha dele.",
    messagePreview: `Olá, *{{primeiro_nome}}*! ✅🎉
Seu *Check-in Online* foi concluído com sucesso e já está *tudo pronto* para a sua chegada!

🏨 *Como funciona na Recepção 24h:*
Ao chegar no edifício, basta seguir estas orientações simples na recepção:
• Identifique-se na recepção;
• Diga que já fez o *Check-in Online*;
• Informe que fez a reserva pela *CorpFlats*;
• Informe o seu nome (*{{nome_destinatario}}*) ou o número do *Flat {{quarto}}*.

📋 *Resumo da sua Hospedagem:*
• Acomodação: *Flat {{quarto}}*
• Entrada (Check-in): *{{data_checkin}} a partir das {{horario_checkin}}*
• Saída (Check-out): *{{data_checkout}} até às {{horario_checkout}}*
• Total de Hóspedes: *{{num_hospedes}}*
• Canal da Reserva: *{{canal_reserva}}*
• Endereço: {{endereco_hotel}}
• Localização no Maps: {{link_maps}}

📶 *Wi-Fi do Flat:*
• Rede: *{{wifi_rede}}*
• Senha: *{{wifi_senha}}*

{{aviso_acompanhante_pendente_pos_checkin}}

Desejamos uma excelente viagem e uma ótima estadia! Qualquer dúvida, estamos à disposição.`,
    buttons: [
      { label: "🏨 Portal do Hóspede", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📍 Abrir no Google Maps", type: "URL", url: "{{link_maps}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_pre_checkin_completed",
    category: "pre_estadia"
  },
  {
    id: "node_pre_checkin_enter_prompt",
    stageNumber: 3,
    stageName: "3. Pré-Estadia (Véspera)",
    title: "Pós Check-in Online • Botão Rápido: Informar que Entrei",
    subtitle: "Enviado logo na sequência da confirmação com 1 linha curta e botão único",
    triggerEvent: "pre_checkin_enter_prompt",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Na sequência imediata (+1,5s) do Check-in Online",
    condition: "Hóspede concluiu o Check-in Online e ainda não registrou entrada no flat",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Bolha ultra-enxuta enviada logo após as instruções de recepção do Check-in Online, contendo apenas 1 frase curta e o botão único '🚪 Informar que Entrei' para o hóspede clicar assim que entrar no flat.",
    messagePreview: `🚪 *Quando entrar no Flat {{quarto}}, toque abaixo:*`,
    buttons: [
      { label: "🚪 Informar que Entrei", type: "URL", url: "{{link_autocheckin}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_pre_checkin_enter_prompt",
    category: "pre_estadia"
  },

  // ── ETAPA 4: DIA DO CHECK-IN & ENTRADA ─────────────────────────────────────
  {
    id: "node_morning_checkin_email",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Manhã)",
    title: "Rotina Matinal 07:00 • E-mail Recepção + Garagem com PDF da FNRH",
    subtitle: "Envio individual com FNRH assinada, fotos, veículo e banner /portaria",
    triggerEvent: "morning_checkin_07h",
    channelType: "email",
    recipients: ["recepcao", "garagem"],
    timingLabel: "Pontualmente às 07:00 (ou imediato se preenchido após 07:00)",
    condition: "Check-ins ativos do dia",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    hasAttachment: true,
    attachmentName: "FNRH_Assinada_Com_Auditoria.pdf",
    description: "Disparado às 07:00 da manhã para cada check-in do dia, enviado conjuntamente para a Recepção e Garagem. Anexa o PDF da FNRH assinada digitalmente com auditoria e QR Code, foto, veículo, alerta destacado informando que apenas o 1º hóspede está liberado e que o 2º acompanhante está bloqueado até preenchimento da ficha, e link chamativo para o Terminal da Portaria (/portaria). Se o pré-checkin for preenchido após as 07:00, é enviado imediatamente.",
    messagePreview: `Assunto: Flat {{quarto}} - {{nome_hospede}} ({{data_checkin}} a {{data_checkout}})

🖥️ Painel da Recepção & Portaria 24h:
Consulte detalhes no Terminal da Portaria: https://corpflats.com.br/portaria

{{aviso_pendencia_segundo_hospede}}

Olá, Equipe de Recepção & Portaria e Garagem!
Segue o informativo cadastral da reserva referente ao Flat {{quarto}}:
• Total de Hóspedes: {{num_hospedes}} (Titular + Acompanhantes)
• Canal da Reserva: {{canal_reserva}}
• Veículo Cadastrado: Placa {{placa}} • {{modelo}}
• Documento Anexo: FNRH_{{codigo}}_Assinada.pdf com assinatura digital e auditoria forense.`,
    editUrl: "/emails",
    category: "checkin"
  },
  {
    id: "node_garagem_autorizacao",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Manhã)",
    title: "Liberação de Garagem • Atualização Pós-07:00",
    subtitle: "Disparado se dados de veículo forem preenchidos/alterados após as 07:00",
    triggerEvent: "garage_authorized",
    channelType: "email",
    recipients: ["garagem"],
    timingLabel: "Imediato se placa adicionada após a rotina das 07:00",
    condition: "Veículo cadastrado ou placa alterada após as 07:00",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "E-mail com autorização de vaga rotativa para o estacionamento Soho/PFB, acionado exclusivamente se o veículo for preenchido ou alterado após a rotina matinal das 07:00.",
    messagePreview: `Assunto: Flat {{quarto}} - {{nome_hospede}} ({{data_checkin}} a {{data_checkout}})

Solicitamos a liberação de entrada e acesso à vaga rotativa para o veículo cadastrado:
🚗 Placa: {{placa}} | Modelo: {{modelo}} | Cor: {{cor}}
🏨 Flat: {{quarto}} • Período: {{data_checkin}} até {{data_checkout}}`,
    buttons: [
      { label: "🚗 Ver Controle de Garagem", type: "URL", url: "https://.../garagem" }
    ],
    editUrl: "/garagem",
    category: "checkin"
  },
  {
    id: "node_checkin_day_instructions",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Manhã)",
    title: "Dia do Check-in (07:00) • Instruções de Chegada & Auto Check-in",
    subtitle: "Enviado às 07:00 com botão 'Já cheguei' e link de café (se incluso)",
    triggerEvent: "checkin_day_instructions",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Dia do Check-in às 07:00",
    condition: "Reserva confirmada antes das 07:00 com check-in hoje",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Enviado pontualmente às 07:00 para reservas feitas antes desse horário. Fornece endereço, portaria, Wi-Fi, botão 'Já cheguei / Estou no Flat' para auto check-in e link de café da manhã SOMENTE se o café estiver incluso no plano contratado.",
    messagePreview: `Bom dia, *{{primeiro_nome}}*! ☀️
Hoje é o dia da sua chegada ao *{{nome_hotel}}*!

🔑 *Seu Flat:* {{quarto}}
⏰ *Horário de Check-in:* A partir das {{horario_checkin}}
📍 *Endereço:* {{endereco_hotel}}
🗺️ *Localização no Maps:* {{link_maps}}

Ao chegar, dirija-se à portaria 24h e informe seu nome e o número do seu flat (*{{quarto}}*).

📶 *Wi-Fi do Flat:*
• Rede: *{{wifi_rede}}*
• Senha: *{{wifi_senha}}*

{{mensagem_cafe_incluso}}

{{instrucao_checkin_ou_chegada}}

Desejamos uma ótima viagem até aqui! Se precisar de suporte, estamos à disposição.`,
    buttons: [
      { label: "📝 Fazer Check-in Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "📍 Já Cheguei no Flat", type: "URL", url: "{{link_autocheckin}}" },
      { label: "🏨 Portal da Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkin_day_instructions",
    category: "checkin"
  },
  {
    id: "node_room_ready_direct",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Manhã)",
    title: "Quarto Liberado • Early Check-in a partir das 10:00 (Direto)",
    subtitle: "Se limpo e com frigobar conferido antes das 10:00, aguarda as 10:00 para envio",
    triggerEvent: "room_ready",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "A partir das 10:00 após limpeza + frigobar",
    condition: "Reserva Direta (Site/WhatsApp) com limpeza concluída e conferência de frigobar feita hoje (antes das 14:00)",
    channelsAllowed: ["site", "whatsapp"],
    description: "Disparado assim que limpeza E conferência de frigobar forem concluídas (a partir das 10:00 para reservas diretas; a partir das 14:00 basta a limpeza). É CONDICIONAL: se o hóspede já tiver feito o Check-in Online, informa que basta ir à recepção e informar o nome; se ainda não tiver feito, avisa que o quarto já está limpo e pronto, aguardando apenas concluir o Check-in Online para liberar a entrada.",
    messagePreview: `*{{primeiro_nome}}*, uma ótima notícia! 🎉🔑
Seu *Flat {{quarto}}* no *{{nome_hotel}}* já está *Limpo e Pronto* para receber você!

{{instrucao_acesso_quarto_pronto_direct}}
📶 Wi-Fi: *{{wifi_rede}}* | Senha: *{{wifi_senha}}*`,
    buttons: [
      { label: "📝 Fazer Check-in Online (se pendente)", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "📍 Abrir no Google Maps", type: "URL", url: "{{link_maps}}" },
      { label: "🏨 Portal do Hóspede", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_room_ready_direct",
    category: "checkin"
  },
  {
    id: "node_room_ready_ota",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Manhã)",
    title: "Quarto Liberado • Liberação de Flat às 12:00 / 14:00 (OTA)",
    subtitle: "Disparado às 12:00 se limpo e com frigobar conferido (ou 14:00 padrão) — Condicional ao Check-in Online",
    triggerEvent: "room_ready_ota",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Às 12:00 (limpeza + frigobar) ou 14:00 (padrão)",
    condition: "Reserva OTA (Booking / Airbnb)",
    channelsAllowed: ["booking", "airbnb"],
    description: "Disparado às 12:00 assim que limpeza E conferência de frigobar estiverem concluídas (ou às 14:00 padrão apenas com limpeza concluída), revelando o número do flat. É CONDICIONAL: se o hóspede já tiver feito o Check-in Online, orienta ir à recepção; se ainda não tiver feito, explica que o quarto está limpo e pronto, aguardando concluir o Check-in Online.",
    messagePreview: `*{{primeiro_nome}}*, uma ótima notícia! 🔑🏡
Seu apartamento no *{{nome_hotel}}* já foi definido:

🏠 *Flat {{quarto}}*
{{instrucao_acesso_quarto_pronto_ota}}
📶 Wi-Fi: *{{wifi_rede}}* | Senha: *{{wifi_senha}}*

💡 _Na próxima vez, reserve pelo nosso site ou WhatsApp e ganhe early check-in às 10:00 sem custo adicional!_`,
    buttons: [
      { label: "📝 Fazer Check-in Online (se pendente)", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "📍 Abrir no Google Maps", type: "URL", url: "{{link_maps}}" },
      { label: "🏨 Portal do Hóspede", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_room_ready_ota",
    category: "checkin"
  },
  {
    id: "node_room_ready_regular",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Tarde - Regular)",
    title: "Quarto Liberado • Entrada Regular (A partir das 14:00)",
    subtitle: "Se limpo após as 14:00 — Condicional ao Check-in Online",
    triggerEvent: "room_ready_regular",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "A partir das 14:00 assim que higienizado",
    condition: "Reserva Direta ou OTA quando o flat é liberado a partir das 14:00",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Enviado quando o flat fica pronto a partir das 14:00. É CONDICIONAL: se já fez o Check-in Online, informa que basta se identificar na portaria; se ainda não fez, avisa que o quarto está limpo e pronto, aguardando apenas realizar o Check-in Online.",
    messagePreview: `*{{primeiro_nome}}*, seu flat está pronto! 🔑✨
{{instrucao_acesso_quarto_pronto_regular}}
📶 Wi-Fi: *{{wifi_rede}}* | Senha: *{{wifi_senha}}*`,
    buttons: [
      { label: "📝 Fazer Check-in Online (se pendente)", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "📍 Abrir no Google Maps", type: "URL", url: "{{link_maps}}" },
      { label: "🏨 Portal do Hóspede", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_room_ready_regular",
    category: "checkin"
  },
  {
    id: "node_checkin_cleaning_delay",
    stageNumber: 4,
    stageName: "4. Dia do Check-in (Tarde - Regular)",
    title: "Check-in 13:45 • Limpeza em Andamento & Previsão de Chegada",
    subtitle: "Se der 13:45 e o flat ainda estiver sendo limpo, consulta horário para priorizar na governança",
    triggerEvent: "checkin_cleaning_delay",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Pontualmente às 13:45 (apenas se flat ainda sendo limpo)",
    condition: "Check-in previsto para hoje, hóspede ainda não entrou e flat ainda sendo limpo às 13:45",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Disparado proativamente às 13:45 exclusivamente caso o flat ainda esteja sendo limpo e o hóspede ainda não tenha entrado. Avisa que a equipe está finalizando os preparativos e solicita a previsão de chegada para priorizar o card de limpeza ou remanejar acomodação.",
    messagePreview: `Olá, *{{primeiro_nome}}*! Tudo bem? 🌟
Hoje é o dia da sua chegada ao *{{nome_hotel}}*!

Nossa equipe está finalizando os últimos preparativos do seu *Flat {{quarto}}* para que você encontre tudo impecável.

⏰ *Você já tem uma previsão de que horas pretende chegar hoje?*
Se puder nos informar por aqui ou pelo portal, podemos priorizar a finalização do seu flat na limpeza ou até mesmo verificar a liberação imediata de uma acomodação pronta para sua entrada sem espera!`,
    buttons: [
      { label: "🏨 Informar no Portal", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📞 Falar no WhatsApp", type: "CALL", phone: "{{telefone_hotel}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkin_cleaning_delay",
    category: "checkin"
  },

  // ── ETAPA 5: ENTRADA REALIZADA ─────────────────────────────────────────────
  {
    id: "node_checkin_completed",
    stageNumber: 5,
    stageName: "5. Entrada Realizada (Check-in)",
    title: "Check-in Realizado • Boas-vindas ao Quarto",
    subtitle: "Disparado via auto check-in ('Já cheguei') ou baixa da portaria",
    triggerEvent: "checkin_completed",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato à confirmação de entrada",
    condition: "Hóspede clica em 'Já cheguei' ou portaria confirma entrada no tablet",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Mensagem calorosa de acolhimento ao quarto com verificação de conforto e expectativas, além do link da central digital do hóspede.",
    messagePreview: `Olá, *{{primeiro_nome}}*! Seja muito bem-vindo(a) ao *Flat {{quarto}}*! 🏡✨

Desejamos que você tenha uma estadia incrível e revigorante conosco!

🌿 *Como está tudo por aí?* O flat está fresquinho, limpo e conforme todas as suas expectativas?

Se você notar qualquer detalhe que precise de atenção, desejar solicitar travesseiro extra ou precisar de qualquer auxílio no flat, estamos à sua total disposição por aqui no WhatsApp a qualquer momento!

📱 *Central do Hóspede & Manual:* No link abaixo você confere senhas de acesso, comodidades e regras do condomínio:
{{link_portal_hospede}}`,
    buttons: [
      { label: "🌐 Abrir Portal do Flat", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "📞 Ligar Administração", type: "CALL", url: "{{telefone_hotel}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkin_completed",
    category: "estadia"
  },

  // ── ETAPA 6: CAFÉ DA MANHÃ ─────────────────────────────────────────────────
  {
    id: "node_breakfast_reminder",
    stageNumber: 6,
    stageName: "6. Durante a Estadia (Noite)",
    title: "Café da Manhã • Montagem da Bandeja (18:00)",
    subtitle: "Enviado às 18:00 APENAS se ainda não enviou o pedido de amanhã",
    triggerEvent: "breakfast_reminder",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Véspera às 18:00",
    condition: "Reserva com café incluso E sem pedido registrado para a manhã seguinte",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Disparado às 18:00 da véspera exclusivamente para hóspedes que possuem café incluso e que ainda não preencheram a bandeja para amanhã.",
    messagePreview: `Olá, *{{primeiro_nome}}*! ☕🥐
Está na hora de agendar a sua bandeja de café da manhã para amanhã no *Flat {{quarto}}*!

Preparamos tudo fresquinho e entregamos diretamente no seu flat (o serviço é exclusivo no quarto, não servido no restaurante do condomínio).

Escolha seus itens favoritos clicando no botão abaixo:`,
    buttons: [
      { label: "🥐 Montar Café da Manhã", type: "URL", url: "{{link_cafe_manha}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_breakfast_reminder",
    category: "estadia"
  },

  // ── ETAPA 7 & 8: CHECK-OUT & GOVERNANÇA ─────────────────────────────────────
  {
    id: "node_checkout_reminder",
    stageNumber: 7,
    stageName: "7. Dia do Check-out (Manhã)",
    title: "Lembrete de Saída • Orientações & Botão de Check-out (09:30)",
    subtitle: "Disparado pontualmente às 09:30 do dia do checkout",
    triggerEvent: "checkout_reminder",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Dia do Check-out às 09:30",
    condition: "Reserva com saída hoje (ainda sem check-out informado)",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "b2b", "outros"],
    description: "Relembra o horário limite da reserva, orienta a conferir pertences, desligar luzes/ar-condicionado, devolver o cartão na recepção e clicar no botão para informar o check-out.",
    messagePreview: `Bom dia, *{{primeiro_nome}}*! ☀️

Esperamos que sua estadia no *Flat {{quarto}}* tenha sido excelente! Lembramos que hoje seu check-out é até às *{{horario_checkout}}*.

⚠️🔑 *ATENÇÃO — CARTÃO DE ACESSO:*
Na saída, *entregue o cartão na RECEPÇÃO* — *NÃO deixe o cartão dentro do flat!*

Antes de sair, pedimos também a gentileza de:
• Conferir seus pertences e carregadores;
• Desligar luzes e ar-condicionado.

🚪 *Quando desocupar o flat, clique no botão abaixo para informar seu check-out ou nos informe por aqui mesmo!* Caso precise estender o horário ou a estadia, é só nos chamar por aqui para verificar disponibilidade e valores.`,
    buttons: [
      { label: "🚪 Informar Check-out", type: "URL", url: "{{link_checkout}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkout_reminder",
    category: "checkout"
  },
  {
    id: "node_checkout_not_detected",
    stageNumber: 7,
    stageName: "7. Dia do Check-out (Manhã)",
    title: "Check-out Não Detectado • Solicitação de Confirmação (12:00)",
    subtitle: "Disparado às 12:00 (ou no horário aprovado de Late Check-out) se a saída ainda não foi registrada",
    triggerEvent: "checkout_not_detected",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Dia do Check-out às 12:00 (ou Late Check-out)",
    condition: "Check-out ainda não informado por nenhum canal até o horário limite",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "b2b", "outros"],
    description: "Avisa educadamente que o check-out ainda não foi detectado por nenhum canal, destaca para entregar o cartão na recepção (e não deixar dentro do flat) e pede confirmação no botão.",
    messagePreview: `Olá, *{{primeiro_nome}}*! Tudo bem?

Já são *{{horario_checkout}}* e ainda *não detectamos o registro do seu check-out* no *Flat {{quarto}}*.

⚠️🔑 *ATENÇÃO — CARTÃO DE ACESSO:*
Na saída, *entregue o cartão na RECEPÇÃO* — *NÃO deixe o cartão dentro do flat!*

👇 *Se você já saiu* (ou assim que sair), por favor clique no botão abaixo para confirmar sua saída e liberarmos o flat para a limpeza.

Caso ainda esteja no apartamento ou precise de algum suporte, responda esta mensagem!`,
    buttons: [
      { label: "🚪 Informar Check-out", type: "URL", url: "{{link_checkout}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkout_not_detected",
    category: "checkout"
  },
  {
    id: "node_checkout_completed",
    stageNumber: 8,
    stageName: "8. Saída Confirmada (Check-out)",
    title: "Check-out Confirmado • Agradecimento & Encerramento",
    subtitle: "Disparo no momento em que a saída é confirmada",
    triggerEvent: "checkout_completed",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato à saída",
    condition: "Check-out confirmado no sistema ou pelo hóspede",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Agradece a preferência e cuidado com o flat, convida a reservar novamente e dispara internamente o status de Quarto Sujo para a Governança.",
    messagePreview: `Olá, *{{primeiro_nome}}*! 🚪✨
Confirmamos o seu check-out no *Flat {{quarto}}* do *{{nome_hotel}}*.

Agradecemos imensamente pela sua estadia e por todo o cuidado com o nosso espaço! Desejamos um excelente retorno para casa e uma ótima viagem.

Esperamos recebê-lo(a) novamente em breve! 💙`,
    buttons: [
      { label: "🏨 Ver Minha Reserva", type: "URL", url: "{{link_portal_hospede}}" },
      { label: "🌐 Reservar Novamente", type: "URL", url: "https://corpflats.com.br" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_checkout_completed",
    category: "checkout"
  },
  {
    id: "node_maid_cleaning_trigger",
    stageNumber: 8,
    stageName: "8. Saída Confirmada (Check-out)",
    title: "Governança • Quarto Liberado para Limpeza & Alertas",
    subtitle: "Notificação interna para a equipe de camareiras",
    triggerEvent: "maid_cleaning_queue",
    channelType: "internal",
    recipients: ["camareira"],
    timingLabel: "Imediato após o check-out",
    condition: "Quarto passa a status 'Sujo'",
    channelsAllowed: ["all"],
    description: "Coloca o apartamento na fila de higienização. Monitora o tempo de limpeza e dispara alerta via WhatsApp se ultrapassar 40 minutos.",
    messagePreview: `⚠️ *Lembrete de Limpeza CorpFlats* 🧹
Olá, *{{nome_camareira}}*!
Notamos que o *Flat {{quarto}}* já está em limpeza há *{{tempo_limpeza}} minutos*. Se já finalizou, lembre-se de concluir no sistema para liberar o apartamento!`,
    editUrl: "/automacoes-camareiras",
    category: "checkout"
  },

  // ── ETAPA 9: PÓS-CHECK-OUT & REPUTAÇÃO (+24H) ──────────────────────────────
  {
    id: "node_post_checkout_review",
    stageNumber: 9,
    stageName: "9. Pós Check-out (Reputação)",
    title: "Pós Check-out (+24h) • Pesquisa de Satisfação WhatsApp (1 a 5)",
    subtitle: "Disparado 24 horas após o check-out (filtro prévio de satisfação)",
    triggerEvent: "post_checkout_review",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "24 horas após o horário de check-out (12:00)",
    condition: "24 horas decorridas a partir das 12:00 da data de saída (independente de baixa manual)",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Enviado pontualmente 24 horas após o horário de check-out previsto das 12:00 (dia seguinte às 12:00). Não depende de baixa manual de checkout no sistema, garantindo envio infalível para 100% dos hóspedes. Apenas quem responder nota 5 recebe o convite 5 estrelas do Google!",
    messagePreview: `Olá, {{primeiro_nome}}! 😊

Sua estadia conosco no CorpFlats chegou ao fim e adoraríamos saber como foi! De 1 a 5 (sendo 5 perfeito), que nota você daria para a sua experiência?

Basta responder apenas com o número! 💙`,
    buttons: [],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_nps_satisfaction_check",
    category: "pos_estadia"
  },
  {
    id: "node_nps_approved",
    stageNumber: 9,
    stageName: "9. Pós Check-out (Reputação)",
    title: "Avaliação Google Maps 5 Estrelas • Filtro NPS Aprovado ⭐",
    subtitle: "Disparado automaticamente SOMENTE para notas 5",
    triggerEvent: "nps_approved",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "2 minutos após resposta com nota 5 (delay humanizado + digitando...)",
    condition: "Hóspede respondeu nota 5 na pesquisa de satisfação",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Filtro de proteção de reputação: direciona com exclusividade hóspedes 100% satisfeitos (nota 5) para o Google Maps, blindando contra notas baixas.",
    messagePreview: `Que alegria ler isso, {{primeiro_nome}}! Muito obrigado pela nota máxima. 🌟

Posso te pedir um favor de 5 segundos? É só tocar nas 5 estrelinhas neste link do Google e clicar em postar (não precisa nem escrever texto se estiver na correria!):

https://search.google.com/local/writereview?placeid=ChIJV6u4FRTVvQARAKQO7n-p-BA`,
    buttons: [],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_post_checkout_review",
    category: "pos_estadia"
  },
  {
    id: "node_nps_score_below_5",
    stageNumber: 9,
    stageName: "9. Pós Check-out (Reputação)",
    title: "Retorno Automático Notas 1 a 4 • Coleta de Melhorias & Alerta Gestão 📋",
    subtitle: "Mensagens personalizadas por nota (4, 3, 2 e 1) + Resumo de Melhorias + Alerta 22998505276",
    triggerEvent: "nps_score_4",
    channelType: "whatsapp",
    recipients: ["hospede"],
    timingLabel: "Imediato após resposta com nota 1, 2, 3 ou 4",
    condition: "Hóspede respondeu com nota 4, 3, 2 ou 1 na pesquisa pós-checkout",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Para cada nota abaixo de 5 (4, 3, 2 ou 1), envia um template específico convidando o hóspede a digitar o que podemos melhorar. Quando ele responde, envia agradecimento automático, atualiza o Resumo de Melhorias a Fazer em /avaliacoes-ia e dispara alerta no WhatsApp do gestor (22998505276).",
    messagePreview: `Muito obrigado pela sua avaliação, *{{primeiro_nome}}*! 😊⭐⭐⭐⭐

Como buscamos sempre a excelência nota 5, conta pra gente rapidinho: *o que você sentiu falta ou o que poderíamos ter feito melhor na sua hospedagem?*

Pode digitar sua sugestão aqui mesmo no WhatsApp. Sua resposta vai direto para o meu resumo de melhorias da gestão! 💙`,
    buttons: [],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_nps_score_4",
    category: "pos_estadia"
  },

  // ── ETAPA 10: EVENTOS DE EXCEÇÃO & ATUALIZAÇÕES ─────────────────────────────
  {
    id: "node_reservation_updated",
    stageNumber: 10,
    stageName: "Exceções & Alterações",
    title: "Modificação de Reserva • Resumo De ➔ Para",
    subtitle: "Disparo automático quando datas, quarto ou valores mudam",
    triggerEvent: "reservation_updated",
    channelType: "both",
    recipients: ["hospede", "recepcao", "solicitante"],
    timingLabel: "Imediato à edição no PMS",
    condition: "Qualquer alteração em datas, quarto, valores ou hóspedes (e-mail à portaria somente se já tiverem recebido a reserva)",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Informa com precisão cirúrgica apenas os campos alterados para o hóspede. Para a portaria/recepção, o e-mail de alteração só é enviado caso já tenham recebido os dados da reserva anteriormente (rotina 07h ou pré-check-in do dia). Se a alteração ocorrer antes do envio à portaria, o e-mail a eles é suprimido pois receberão as informações atualizadas no momento programado.",
    messagePreview: `Olá, *{{primeiro_nome}}*! 🔄
Sua reserva no *{{nome_hotel}}* (*Flat {{quarto}}* • *{{numero_reserva}}*) foi atualizada:

{{resumo_alteracoes}}`,
    buttons: [
      { label: "📝 Assinar Ficha Online", type: "URL", url: "{{link_checkin_digital}}" },
      { label: "🏨 Ver Minha Reserva", type: "URL", url: "{{link_portal_hospede}}" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_reservation_updated",
    category: "excecao"
  },
  {
    id: "node_reservation_cancelled",
    stageNumber: 10,
    stageName: "Exceções & Alterações",
    title: "Cancelamento de Reserva • Notificação & Bloqueio Portaria",
    subtitle: "Disparo automático quando a reserva é cancelada",
    triggerEvent: "reservation_cancelled",
    channelType: "both",
    recipients: ["hospede", "recepcao", "solicitante"],
    timingLabel: "Imediato ao cancelamento",
    condition: "Status alterado para 'Cancelada' (e-mail à portaria somente se já tiverem recebido a reserva)",
    channelsAllowed: ["site", "whatsapp", "booking", "airbnb", "outros"],
    description: "Confirma o cancelamento para o hóspede e convida para futuras estadias. Para a recepção/portaria, o e-mail de cancelamento só é enviado caso já tenham recebido a reserva previamente; caso contrário, a notificação a eles é suprimida para evitar confusão com reservas desconhecidas.",
    messagePreview: `Olá, *{{nome_hospede}}*.
Confirmamos o cancelamento da sua reserva *{{numero_reserva}}* no *{{nome_hotel}}*.

Lamentamos que não possa se hospedar conosco nesta ocasião e estaremos de braços abertos para recebê-lo em suas próximas viagens a Campos!`,
    buttons: [
      { label: "🌐 Reservar Novas Datas", type: "URL", url: "https://corpflats.com.br" }
    ],
    editUrl: "/whatsapp?tab=rules&tpl=tpl_reservation_cancelled",
    category: "excecao"
  }
]

// ── Cenários Predefinidos para Simulação / Auditoria ──────────────────────────

interface Scenario {
  id: string
  title: string
  subtitle: string
  channel: "site" | "whatsapp" | "booking" | "airbnb"
  isPaid: boolean
  hasCar: boolean
  hasBreakfast: boolean
  currentStage: string
  activeNodeIds: string[]
  description: string
}

const SIMULATION_SCENARIOS: Scenario[] = [
  {
    id: "site_unpaid",
    title: "1. Reserva no Site • Pré-Reserva Aguardando Pagamento",
    subtitle: "Criada no site, mensagem imediata + lembrete de cobrança 1h após",
    channel: "site",
    isPaid: false,
    hasCar: false,
    hasBreakfast: false,
    currentStage: "Pré-Reserva",
    activeNodeIds: ["node_pre_reserva", "node_payment_pending"],
    description: "Reserva entra como 'Pré-Reserva'. Envia imediatamente mensagem informando que aguarda pagamento para confirmação definitiva (apenas para o solicitante). Se em 1h não for paga, dispara cobrança pendente."
  },
  {
    id: "site_paid",
    title: "2. Reserva no Site • Paga via PIX (Fluxo Direto Completo)",
    subtitle: "Conversão pré-reserva ➔ confirmada + Early Check-in às 10:00",
    channel: "site",
    isPaid: true,
    hasCar: true,
    hasBreakfast: true,
    currentStage: "Confirmada",
    activeNodeIds: [
      "node_payment_confirmed",
      "node_res_created_direct",
      "node_pre_checkin_reminder",
      "node_morning_checkin_email",
      "node_checkin_day_instructions",
      "node_room_ready_direct",
      "node_checkin_completed",
      "node_breakfast_reminder",
      "node_checkout_reminder",
      "node_checkout_not_detected",
      "node_checkout_completed",
      "node_maid_cleaning_trigger",
      "node_post_checkout_review",
      "node_nps_approved",
      "node_nps_score_below_5"
    ],
    description: "Jornada direta perfeita: Confirmação com Manual em anexo e link do café + Early Check-in a partir das 10h + FNRH digital + Rotina 07h para Recepção e Garagem com PDF + Reforço de pré-checkin às 07h se pendente + Acolhimento caloroso + Lembrete de café às 18h apenas se ainda não pediu + Pesquisa NPS 24h pós 12:00 de checkout + Google Review 5 estrelas."
  },
  {
    id: "booking_standard",
    title: "3. Reserva Booking.com / Airbnb (OTA)",
    subtitle: "Sem valores/pagamento, flat oculto até 12h, rotina 07h e promo 10h",
    channel: "booking",
    isPaid: true,
    hasCar: true,
    hasBreakfast: false,
    currentStage: "Confirmada (OTA)",
    activeNodeIds: [
      "node_res_created_ota",
      "node_pre_checkin_reminder",
      "node_morning_checkin_email",
      "node_checkin_day_instructions",
      "node_room_ready_ota",
      "node_checkin_completed",
      "node_checkout_reminder",
      "node_checkout_not_detected",
      "node_checkout_completed",
      "node_maid_cleaning_trigger",
      "node_post_checkout_review",
      "node_nps_approved",
      "node_nps_score_below_5"
    ],
    description: "Nunca menciona valores ou pagamento. Oculta o número do flat até a liberação no dia (às 12:00 se limpo ou 14:00 padrão). Regra Estrita da Garagem: caso o hóspede chegue sem ter cadastrado a placa, a entrada na garagem não é autorizada até que ele preencha a ficha digital no próprio celular, disparando na hora o e-mail de autorização para a guarita."
  },
  {
    id: "sameday_reservation",
    title: "4. Reserva Criada no Mesmo Dia (após 07:01)",
    subtitle: "Disparo único consolidado com confirmação e instruções de acesso",
    channel: "site",
    isPaid: true,
    hasCar: true,
    hasBreakfast: false,
    currentStage: "Chegada Hoje",
    activeNodeIds: [
      "node_sameday_reservation",
      "node_morning_checkin_email",
      "node_checkin_completed",
      "node_checkout_reminder",
      "node_checkout_not_detected",
      "node_checkout_completed",
      "node_post_checkout_review"
    ],
    description: "Para reservas criadas no dia do check-in após 07:01, o sistema unifica confirmação e instruções em uma mensagem única e elegante (sameday_reservation), enviando de imediato a FNRH com PDF para a portaria e garagem."
  },
  {
    id: "extra_daily_charge",
    title: "5. Diária Extra / Alteração com Saldo Pendente",
    subtitle: "Aplicável a qualquer canal (Booking, Airbnb, Site ou WhatsApp)",
    channel: "booking",
    isPaid: false,
    hasCar: false,
    hasBreakfast: false,
    currentStage: "Alteração Pendente",
    activeNodeIds: [
      "node_additional_daily_pending",
      "node_additional_daily_expiring_soon",
      "node_additional_daily_expired",
      "node_reservation_updated"
    ],
    description: "Hóspede de qualquer canal (inclusive Booking/Airbnb) solicita mais 1 diária pelo WhatsApp. Ao lançar a alteração com saldo a pagar, dispara mensagem com resumo, noites atualizadas, valor pendente, botão de copiar código PIX e link seguro para quitação."
  },
  {
    id: "precheckin_two_guests",
    title: "6. Lembrete Pré-Checkin (1 de 2 Hóspedes Preenchido)",
    subtitle: "Diferencia quem já preencheu e oferece opção de 'Viajo Sozinho'",
    channel: "whatsapp",
    isPaid: true,
    hasCar: false,
    hasBreakfast: false,
    currentStage: "Pré-Checkin Pendente",
    activeNodeIds: [
      "node_pre_checkin_reminder",
      "node_morning_checkin_email"
    ],
    description: "Se a reserva for para 2 hóspedes e apenas o 1º preencheu, o lembrete de 24h esclarece que o 1º já concluiu e envia link para o 2º, com botão de auto-declaração caso viaje sozinho. Na rotina das 07:00, o e-mail alerta explicitamente a portaria que APENAS o Hóspede 1 está liberado, e que o 2º hóspede continua bloqueado até que preencha a ficha digital."
  },
  {
    id: "checkout_nps_flow",
    title: "7. Pós Check-out (+24h) • Pesquisa NPS e Avaliação Google",
    subtitle: "Filtro de satisfação de 1 a 5: apenas nota 5 recebe link do Google",
    channel: "site",
    isPaid: true,
    hasCar: false,
    hasBreakfast: false,
    currentStage: "Pós-Estadia",
    activeNodeIds: [
      "node_checkout_reminder",
      "node_checkout_not_detected",
      "node_checkout_completed",
      "node_maid_cleaning_trigger",
      "node_post_checkout_review",
      "node_nps_approved",
      "node_nps_score_below_5"
    ],
    description: "Disparado pontualmente 24h após as 12:00 da data de check-out, independente de baixa manual no sistema. Solicita nota de 1 a 5. Se o hóspede responder com nota 5, o sistema dispara imediatamente o convite com link oficial do Google Maps para avaliação 5 estrelas. Se a nota for inferior a 5, preserva a reputação pública."
  }
]

// ── Componente Principal ──────────────────────────────────────────────────────

export default function ReservationJourney() {
  const [, setLocation] = useLocation()
  const { data: user } = useGetMe()

  // Aba selecionada
  const [activeTab, setActiveTab] = useState<string>("timeline")

  // Filtro por destinatário
  const [recipientFilter, setRecipientFilter] = useState<string>("all")

  // Filtro por canal de envio
  const [channelFilter, setChannelFilter] = useState<string>("all")

  // Cenário selecionado no Simulador
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("site_paid")

  // Nó selecionado para o modal de prévia detalhada
  const [selectedNode, setSelectedNode] = useState<JourneyNode | null>(null)
  const [previewModalOpen, setPreviewModalOpen] = useState<boolean>(false)

  // Dados reais carregados do servidor
  const [systemTemplates, setSystemTemplates] = useState<any[]>([])
  const [loadingTemplates, setLoadingTemplates] = useState<boolean>(false)
  const [zapiStatus, setZapiStatus] = useState<any>(null)
  const [smtpStatus, setSmtpStatus] = useState<any>(null)

  // Carrega templates reais para checar status (habilitado/desabilitado)
  useEffect(() => {
    fetchSystemStatus()
  }, [])

  const fetchSystemStatus = async () => {
    setLoadingTemplates(true)
    try {
      const [resTpl, resZapi, resSmtp] = await Promise.allSettled([
        fetch("/api/whatsapp/templates"),
        fetch("/api/whatsapp/status"),
        fetch("/api/emails/config")
      ])

      if (resTpl.status === "fulfilled" && resTpl.value.ok) {
        const d = await resTpl.value.json()
        setSystemTemplates(Array.isArray(d) ? d : [])
      }

      if (resZapi.status === "fulfilled" && resZapi.value.ok) {
        const d = await resZapi.value.json()
        setZapiStatus(d)
      }

      if (resSmtp.status === "fulfilled" && resSmtp.value.ok) {
        const d = await resSmtp.value.json()
        setSmtpStatus(d)
      }
    } catch (e) {
      console.warn("Erro ao buscar status do sistema:", e)
    } finally {
      setLoadingTemplates(false)
    }
  }

  // Verifica se um nó está habilitado no sistema real
  const isNodeEnabledInSystem = (node: JourneyNode): boolean => {
    if (node.channelType === "internal") return true
    if (node.channelType === "email") return smtpStatus?.enabled ?? true
    const found = systemTemplates.find(t => t.id === node.id.replace("node_", "tpl_") || t.triggerEvent === node.triggerEvent)
    if (found) return found.enabled !== false
    return true
  }

  // Cenário ativo no simulador
  const currentScenario = useMemo(() => {
    return SIMULATION_SCENARIOS.find(s => s.id === selectedScenarioId) || SIMULATION_SCENARIOS[0]
  }, [selectedScenarioId])

  // Nós filtrados na aba de Timeline
  const filteredTimelineNodes = useMemo(() => {
    return JOURNEY_NODES.filter(node => {
      if (recipientFilter !== "all" && !node.recipients.includes(recipientFilter as any)) {
        return false
      }
      if (channelFilter !== "all") {
        if (channelFilter === "whatsapp" && node.channelType !== "whatsapp" && node.channelType !== "both") return false
        if (channelFilter === "email" && node.channelType !== "email" && node.channelType !== "both") return false
        if (channelFilter === "internal" && node.channelType !== "internal") return false
      }
      return true
    })
  }, [recipientFilter, channelFilter])

  // Agrupa os nós por etapa cronológica
  const stagesGrouped = useMemo(() => {
    const groups: { [key: string]: JourneyNode[] } = {}
    filteredTimelineNodes.forEach(node => {
      if (!groups[node.stageName]) groups[node.stageName] = []
      groups[node.stageName].push(node)
    })
    return groups
  }, [filteredTimelineNodes])

  // Destinatários para visualização departamental
  const RECIPIENT_SECTORS = [
    {
      id: "hospede",
      name: "👤 Hóspede Titular & Solicitante",
      badgeClass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300",
      description: "Mensagens enviadas para o WhatsApp e E-mail do hóspede ou empresa contratante",
      nodes: JOURNEY_NODES.filter(n => n.recipients.includes("hospede") || n.recipients.includes("solicitante"))
    },
    {
      id: "recepcao",
      name: "🛎️ Portaria & Recepção 24h",
      badgeClass: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-300",
      description: "E-mails formais com dados de FNRH digital, lista de acompanhantes, alterações e cancelamentos",
      nodes: JOURNEY_NODES.filter(n => n.recipients.includes("recepcao"))
    },
    {
      id: "garagem",
      name: "🚗 Garagem & Estacionamento",
      badgeClass: "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300",
      description: "Liberação formal de vaga rotativa gratuita com placa, modelo, cor, apartamento e período",
      nodes: JOURNEY_NODES.filter(n => n.recipients.includes("garagem"))
    },
    {
      id: "camareira",
      name: "🧹 Governança & Camareiras",
      badgeClass: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300",
      description: "Alertas de quartos sujos pós-checkout, quartos em limpeza prolongada (>40 min) e fechamentos",
      nodes: JOURNEY_NODES.filter(n => n.recipients.includes("camareira"))
    }
  ]

  // Canais de Venda para Comparativo
  const SALES_CHANNELS = [
    {
      id: "site",
      name: "🌐 Site Oficial (Direto)",
      icon: Globe,
      color: "border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20",
      summary: "Canal mais rentável. Permite pré-reserva com PIX automático (-5%) ou confirmação com Cartão de Crédito. Concede Early Check-in cortesia às 10:00 e acesso imediato ao portal.",
      earlyCheckinRule: "✅ Incluso gratuitamente a partir das 10:00 após conclusão da limpeza e conferência de frigobar.",
      flatNumberRule: "✅ Revelado imediatamente na confirmação.",
      breakfastRule: "🥐 Notificação de montagem às 18:00 se contratado e ainda não solicitado.",
      allowedNodeIds: [
        "node_pre_reserva",
        "node_payment_pending",
        "node_additional_daily_pending",
        "node_additional_daily_expiring_soon",
        "node_additional_daily_expired",
        "node_payment_confirmed",
        "node_res_created_direct",
        "node_sameday_reservation",
        "node_pre_checkin_reminder",
        "node_morning_checkin_email",
        "node_garagem_autorizacao",
        "node_checkin_day_instructions",
        "node_room_ready_direct",
        "node_room_ready_regular",
        "node_checkin_cleaning_delay",
        "node_checkin_completed",
        "node_breakfast_reminder",
        "node_checkout_reminder",
        "node_checkout_not_detected",
        "node_checkout_completed",
        "node_maid_cleaning_trigger",
        "node_post_checkout_review",
        "node_nps_approved",
        "node_nps_score_below_5"
      ]
    },
    {
      id: "whatsapp",
      name: "💬 WhatsApp Direto / Balcão",
      icon: MessageSquare,
      color: "border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20",
      summary: "Fechado diretamente pelo atendente no WhatsApp ou presencialmente. Suporte a faturamento PJ para empresas e solicitantes com envio de PIX personalizado.",
      earlyCheckinRule: "✅ Incluso gratuitamente a partir das 10:00 mediante limpeza e conferência de frigobar.",
      flatNumberRule: "✅ Revelado imediatamente na confirmação.",
      breakfastRule: "🥐 Notificação de montagem às 18:00 se contratado e ainda não solicitado.",
      allowedNodeIds: [
        "node_pre_reserva",
        "node_payment_pending",
        "node_additional_daily_pending",
        "node_additional_daily_expiring_soon",
        "node_additional_daily_expired",
        "node_payment_confirmed",
        "node_res_created_direct",
        "node_sameday_reservation",
        "node_pre_checkin_reminder",
        "node_morning_checkin_email",
        "node_garagem_autorizacao",
        "node_checkin_day_instructions",
        "node_room_ready_direct",
        "node_room_ready_regular",
        "node_checkin_cleaning_delay",
        "node_checkin_completed",
        "node_breakfast_reminder",
        "node_checkout_reminder",
        "node_checkout_not_detected",
        "node_checkout_completed",
        "node_maid_cleaning_trigger",
        "node_post_checkout_review",
        "node_nps_approved",
        "node_nps_score_below_5"
      ]
    },
    {
      id: "ota",
      name: "🏨 Booking.com & Airbnb (OTAs)",
      icon: Building2,
      color: "border-sky-500 bg-sky-50/40 dark:bg-sky-950/20",
      summary: "Reservas importadas das OTAs. Estratégia inteligente de ocultar o número do apartamento até o dia da entrada e incentivar o hóspede a reservar direto da próxima vez. Sem menção a pagamentos.",
      earlyCheckinRule: "⏰ Entrada padrão às 14:00 (ou às 12:00 após limpeza e conferência de frigobar). Promove Early check-in às 10:00 para canais diretos.",
      flatNumberRule: "🔒 Ocultado na confirmação; atribuído e revelado no dia do check-in às 12h ou 14h.",
      breakfastRule: "☕ Geralmente sem café incluso (ou adquirido à parte).",
      allowedNodeIds: [
        "node_additional_daily_pending",
        "node_additional_daily_expiring_soon",
        "node_additional_daily_expired",
        "node_res_created_ota",
        "node_sameday_reservation",
        "node_pre_checkin_reminder",
        "node_morning_checkin_email",
        "node_garagem_autorizacao",
        "node_checkin_day_instructions",
        "node_room_ready_ota",
        "node_room_ready_regular",
        "node_checkin_cleaning_delay",
        "node_checkin_completed",
        "node_checkout_reminder",
        "node_checkout_not_detected",
        "node_checkout_completed",
        "node_maid_cleaning_trigger",
        "node_post_checkout_review",
        "node_nps_approved",
        "node_nps_score_below_5"
      ]
    }
  ]

  // Renderiza ícone do canal
  const renderChannelIcon = (type: JourneyNode["channelType"]) => {
    switch (type) {
      case "whatsapp":
        return <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold text-xs"><Smartphone className="w-3.5 h-3.5" /> WhatsApp</span>
      case "email":
        return <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold text-xs"><Mail className="w-3.5 h-3.5" /> E-mail</span>
      case "both":
        return <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-semibold text-xs"><Share2 className="w-3.5 h-3.5" /> WhatsApp + E-mail</span>
      case "internal":
        return <span className="inline-flex items-center gap-1 text-purple-600 dark:text-purple-400 font-semibold text-xs"><Layers className="w-3.5 h-3.5" /> Sistema Interno</span>
    }
  }

  // Renderiza badges dos destinatários
  const renderRecipientBadges = (recipients: JourneyNode["recipients"]) => {
    return (
      <div className="flex flex-wrap gap-1">
        {recipients.map(r => {
          switch (r) {
            case "hospede":
              return <Badge key={r} variant="outline" className="text-[10px] px-1.5 py-0 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200">Hóspede</Badge>
            case "solicitante":
              return <Badge key={r} variant="outline" className="text-[10px] px-1.5 py-0 bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300 border-teal-200">Solicitante</Badge>
            case "recepcao":
              return <Badge key={r} variant="outline" className="text-[10px] px-1.5 py-0 bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300 border-purple-200">Portaria</Badge>
            case "garagem":
              return <Badge key={r} variant="outline" className="text-[10px] px-1.5 py-0 bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 border-sky-200">Garagem</Badge>
            case "camareira":
              return <Badge key={r} variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200">Camareiras</Badge>
            default:
              return null
          }
        })}
      </div>
    )
  }

  // Abre modal de inspeção
  const openNodeDetails = (node: JourneyNode) => {
    setSelectedNode(node)
    setPreviewModalOpen(true)
  }

  return (
    <Shell>
      <div className="w-full min-w-0 px-3 py-4 sm:p-6 space-y-5 sm:space-y-6 pb-20 max-w-7xl mx-auto">
        {/* ── Cabeçalho Principal ─────────────────────────────────────────── */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white p-4 sm:p-6 rounded-2xl shadow-xl border border-[#C5A059]/35 min-w-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/40">
                Auditoria & Governança 360°
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                Z-API & SMTP Integrados
              </span>
            </div>
            <h1 className="text-lg sm:text-2xl md:text-3xl font-black tracking-tight flex items-center gap-2.5 flex-wrap leading-tight">
              <Workflow className="w-6 h-6 sm:w-7 sm:h-7 text-[#C5A059] shrink-0" />
              <span>Mapa da Jornada de Comunicação das Reservas</span>
            </h1>
            <p className="text-slate-300 text-sm mt-1 max-w-3xl">
              Visualize, confira e audite todas as mensagens e e-mails disparados em cada etapa da estadia — abrangendo o Hóspede, a Recepção/Portaria, a Garagem e a Governança.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button 
              variant="outline" 
              size="sm" 
              className="bg-slate-800/80 border-slate-600 text-slate-200 hover:bg-slate-700 hover:text-white"
              onClick={fetchSystemStatus}
              disabled={loadingTemplates}
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loadingTemplates ? 'animate-spin' : ''}`} />
              Atualizar Status
            </Button>
            <Button 
              size="sm" 
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
              onClick={() => setLocation("/whatsapp")}
            >
              <Smartphone className="w-3.5 h-3.5 mr-1.5" />
              Editar WhatsApp
            </Button>
            <Button 
              size="sm" 
              className="bg-amber-600 hover:bg-amber-500 text-white font-semibold"
              onClick={() => setLocation("/emails")}
            >
              <Mail className="w-3.5 h-3.5 mr-1.5" />
              Gerenciar E-mails
            </Button>
          </div>
        </div>

        {/* ── Cards de Status e Resumo ────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground font-medium uppercase">Gatilhos Mapeados</p>
                <p className="text-2xl font-black text-slate-800 dark:text-slate-100">{JOURNEY_NODES.length}</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                <Workflow className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground font-medium uppercase">Destinatários</p>
                <p className="text-2xl font-black text-slate-800 dark:text-slate-100">4 Setores</p>
                <p className="text-[11px] text-muted-foreground">Hóspede, Portaria, Garagem, Camareiras</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center font-bold">
                <Building2 className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground font-medium uppercase">Motor WhatsApp</p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${zapiStatus?.connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}></span>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {zapiStatus?.connected ? "Conectado" : "Instância Ativa"}
                  </p>
                </div>
                <p className="text-[11px] text-muted-foreground">Z-API WhatsApp Cloud</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
                <Smartphone className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground font-medium uppercase">Motor SMTP (E-mail)</p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${smtpStatus?.enabled !== false ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`}></span>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {smtpStatus?.enabled !== false ? "Operacional" : "Pausado"}
                  </p>
                </div>
                <p className="text-[11px] text-muted-foreground">Zoho Mail Corporativo</p>
              </div>
              <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold">
                <Mail className="w-5 h-5" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* ── Navegação por Abas (Para não embolar) ────────────────────────── */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full min-w-0 space-y-5 sm:space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3 min-w-0">
            <div className="w-full sm:w-auto max-w-full overflow-x-auto no-scrollbar scroll-fade-x snap-x snap-proximity">
              <TabsList className="bg-slate-100 dark:bg-slate-900 p-1 rounded-xl h-auto inline-flex flex-nowrap w-max sm:w-auto gap-1">
                <TabsTrigger value="timeline" className="shrink-0 snap-start data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 font-semibold text-xs px-3 py-2 rounded-lg">
                  <Clock className="w-3.5 h-3.5 mr-1.5 text-blue-500 shrink-0" />
                  Linha do Tempo
                </TabsTrigger>
                <TabsTrigger value="sectors" className="shrink-0 snap-start data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 font-semibold text-xs px-3 py-2 rounded-lg">
                  <Building2 className="w-3.5 h-3.5 mr-1.5 text-purple-500 shrink-0" />
                  Por Setores
                </TabsTrigger>
                <TabsTrigger value="channels" className="shrink-0 snap-start data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 font-semibold text-xs px-3 py-2 rounded-lg">
                  <Globe className="w-3.5 h-3.5 mr-1.5 text-emerald-500 shrink-0" />
                  Por Canais
                </TabsTrigger>
                <TabsTrigger value="simulator" className="shrink-0 snap-start data-[state=active]:bg-white dark:data-[state=active]:bg-slate-800 font-semibold text-xs px-3 py-2 rounded-lg text-amber-600 dark:text-amber-400">
                  <Zap className="w-3.5 h-3.5 mr-1.5 text-amber-500 shrink-0" />
                  Simulador
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Filtros Rápidos (quando estiver na timeline) */}
            {activeTab === "timeline" && (
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <Select value={recipientFilter} onValueChange={setRecipientFilter}>
                  <SelectTrigger className="w-full sm:w-[170px] h-9 text-xs">
                    <SelectValue placeholder="Destinatário" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">👥 Todos Destinatários</SelectItem>
                    <SelectItem value="hospede">👤 Hóspede</SelectItem>
                    <SelectItem value="recepcao">🛎️ Portaria</SelectItem>
                    <SelectItem value="garagem">🚗 Garagem</SelectItem>
                    <SelectItem value="camareira">🧹 Camareiras</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={channelFilter} onValueChange={setChannelFilter}>
                  <SelectTrigger className="w-[150px] h-9 text-xs">
                    <SelectValue placeholder="Canal" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">📡 Todos Canais</SelectItem>
                    <SelectItem value="whatsapp">💬 Apenas WhatsApp</SelectItem>
                    <SelectItem value="email">✉️ Apenas E-mails</SelectItem>
                    <SelectItem value="internal">⚙️ Interno</SelectItem>
                  </SelectContent>
                </Select>

                {(recipientFilter !== "all" || channelFilter !== "all") && (
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    className="h-9 px-2 text-xs text-muted-foreground"
                    onClick={() => { setRecipientFilter("all"); setChannelFilter("all") }}
                  >
                    Limpar
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* ═════════════════════════════════════════════════════════════════════
              ABA 1: LINHA DO TEMPO CRONOLÓGICA (FLUXOGRAMA VERTICAL)
          ═════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="timeline" className="space-y-6 m-0">
            <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-blue-500 shrink-0" />
                <span>
                  Clique em qualquer cartão para ver a <strong>mensagem completa</strong> com botões, links de ação e anexo em PDF.
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Ativo no Hotel</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-slate-700"></span> Desativado</span>
              </div>
            </div>

            <div className="relative pl-6 sm:pl-8 border-l-2 border-slate-200 dark:border-slate-800 space-y-10 my-4">
              {Object.entries(stagesGrouped).map(([stageName, nodes], stageIdx) => (
                <div key={stageName} className="relative space-y-4">
                  {/* Marcador da Etapa na Linha do Tempo */}
                  <div className="absolute -left-[31px] sm:-left-[39px] top-0 flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-slate-900 text-amber-400 font-bold text-xs shadow-md border-2 border-background">
                    {stageIdx + 1}
                  </div>

                  {/* Título da Etapa */}
                  <div className="pl-2">
                    <h2 className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                      {stageName}
                      <Badge variant="outline" className="text-[11px] font-normal text-muted-foreground">
                        {nodes.length} disparo(s)
                      </Badge>
                    </h2>
                  </div>

                  {/* Nós da Etapa */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {nodes.map(node => {
                      const enabled = isNodeEnabledInSystem(node)
                      return (
                        <Card 
                          key={node.id} 
                          onClick={() => openNodeDetails(node)}
                          className={`cursor-pointer transition-all hover:shadow-md hover:border-amber-400/80 group relative overflow-hidden ${
                            enabled 
                              ? 'border-slate-200 dark:border-slate-800 bg-card' 
                              : 'opacity-60 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/30'
                          }`}
                        >
                          <div className={`h-1 w-full absolute top-0 left-0 ${
                            node.channelType === 'whatsapp' ? 'bg-emerald-500' :
                            node.channelType === 'email' ? 'bg-amber-500' :
                            node.channelType === 'both' ? 'bg-blue-500' : 'bg-purple-500'
                          }`} />

                          <CardHeader className="p-4 pb-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  {renderChannelIcon(node.channelType)}
                                  <span className="text-slate-300 dark:text-slate-700">•</span>
                                  <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
                                    <Clock className="w-3 h-3" /> {node.timingLabel}
                                  </span>
                                </div>
                                <CardTitle className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                                  {node.title}
                                </CardTitle>
                              </div>
                              <Badge 
                                variant={enabled ? "default" : "outline"} 
                                className={`shrink-0 text-[10px] ${enabled ? 'bg-emerald-600 hover:bg-emerald-600 text-white' : 'text-slate-400'}`}
                              >
                                {enabled ? "Ativo" : "Pausado"}
                              </Badge>
                            </div>
                            <CardDescription className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-1">
                              {node.description}
                            </CardDescription>
                          </CardHeader>

                          <CardContent className="p-4 pt-2 space-y-3">
                            {/* Destinatários e Gatilho */}
                            <div className="flex items-center justify-between gap-2 pt-2 border-t text-xs">
                              <div>
                                <span className="text-[10px] text-muted-foreground uppercase font-medium block mb-1">Destinatários:</span>
                                {renderRecipientBadges(node.recipients)}
                              </div>

                              <div className="text-right">
                                <span className="text-[10px] text-muted-foreground uppercase font-medium block mb-0.5">Evento:</span>
                                <code className="text-[10px] bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono text-slate-600 dark:text-slate-300">
                                  {node.triggerEvent}
                                </code>
                              </div>
                            </div>

                            {/* Detalhes extras (Anexo ou Botões) */}
                            {(node.hasAttachment || (node.buttons && node.buttons.length > 0)) && (
                              <div className="flex items-center gap-2 text-[11px] text-muted-foreground bg-slate-50 dark:bg-slate-900/60 p-2 rounded-lg">
                                {node.hasAttachment && (
                                  <span className="flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                                    <Paperclip className="w-3 h-3" /> Anexo PDF
                                  </span>
                                )}
                                {node.buttons && node.buttons.length > 0 && (
                                  <span className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                                    <QrCode className="w-3 h-3" /> {node.buttons.length} Botão(ões) Interativo(s)
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Botão de abrir prévia */}
                            <div className="flex items-center justify-between text-xs font-semibold text-amber-600 dark:text-amber-400 pt-1 group-hover:underline">
                              <span>Visualizar mensagem completa</span>
                              <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                            </div>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          {/* ═════════════════════════════════════════════════════════════════════
              ABA 2: POR DESTINATÁRIO (SETORES: HÓSPEDE, PORTARIA, GARAGEM, ETC)
          ═════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="sectors" className="space-y-8 m-0">
            <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-muted-foreground flex items-center gap-2">
              <Building2 className="w-4 h-4 text-purple-500 shrink-0" />
              <span>
                Visão departamental organizada: confira com precisão tudo o que cada setor ou participante recebe ao longo da estadia.
              </span>
            </div>

            <div className="space-y-8">
              {RECIPIENT_SECTORS.map(sector => (
                <Card key={sector.id} className="border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                  <CardHeader className="bg-slate-100/70 dark:bg-slate-900/70 p-4 sm:p-5 border-b">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          {sector.name}
                        </CardTitle>
                        <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {sector.description}
                        </CardDescription>
                      </div>
                      <Badge className={sector.badgeClass}>
                        {sector.nodes.length} mensagem(ns) mapeada(s)
                      </Badge>
                    </div>
                  </CardHeader>

                  <CardContent className="p-4 sm:p-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      {sector.nodes.map(node => (
                        <div 
                          key={node.id} 
                          onClick={() => openNodeDetails(node)}
                          className="cursor-pointer p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-amber-400 hover:shadow-sm transition-all bg-card space-y-2 group"
                        >
                          <div className="flex items-center justify-between gap-1 text-[11px]">
                            {renderChannelIcon(node.channelType)}
                            <span className="text-slate-400 text-[10px]">{node.timingLabel}</span>
                          </div>

                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400">
                            {node.title}
                          </h4>

                          <p className="text-[11px] text-muted-foreground line-clamp-2">
                            {node.description}
                          </p>

                          <div className="pt-2 border-t flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>{node.stageName}</span>
                            <span className="font-semibold text-amber-600 dark:text-amber-400 group-hover:underline flex items-center gap-0.5">
                              Ver <ChevronRight className="w-3 h-3" />
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* ═════════════════════════════════════════════════════════════════════
              ABA 3: COMPARATIVO POR CANAIS DE VENDA
          ═════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="channels" className="space-y-6 m-0">
            <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-muted-foreground flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>
                Cada canal possui regras específicas para proteger o inventário e maximizar o faturamento direto. Compare abaixo as diretrizes de cada um.
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {SALES_CHANNELS.map(ch => {
                const IconComponent = ch.icon
                return (
                  <Card key={ch.id} className={`border-2 ${ch.color} shadow-sm space-y-4`}>
                    <CardHeader className="p-5 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-white dark:bg-slate-800 shadow-sm flex items-center justify-center font-bold text-slate-800 dark:text-slate-100">
                          <IconComponent className="w-5 h-5 text-amber-500" />
                        </div>
                        <div>
                          <CardTitle className="text-base font-bold">{ch.name}</CardTitle>
                          <Badge variant="outline" className="text-[10px] mt-0.5">
                            {ch.allowedNodeIds.length} gatilhos ativos
                          </Badge>
                        </div>
                      </div>
                      <CardDescription className="text-xs text-slate-600 dark:text-slate-300 mt-2">
                        {ch.summary}
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="p-5 pt-0 space-y-3.5 text-xs">
                      <div className="bg-white/80 dark:bg-slate-900/80 p-3 rounded-xl border space-y-2">
                        <div>
                          <span className="font-bold text-slate-700 dark:text-slate-200 block text-[11px]">Número do Quarto:</span>
                          <span className="text-slate-600 dark:text-slate-300 text-[11px]">{ch.flatNumberRule}</span>
                        </div>
                        <div className="pt-1.5 border-t">
                          <span className="font-bold text-slate-700 dark:text-slate-200 block text-[11px]">Early Check-in Cortesia:</span>
                          <span className="text-slate-600 dark:text-slate-300 text-[11px]">{ch.earlyCheckinRule}</span>
                        </div>
                        <div className="pt-1.5 border-t">
                          <span className="font-bold text-slate-700 dark:text-slate-200 block text-[11px]">Café da Manhã no Quarto:</span>
                          <span className="text-slate-600 dark:text-slate-300 text-[11px]">{ch.breakfastRule}</span>
                        </div>
                      </div>

                      <div>
                        <p className="text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-2 uppercase tracking-wide">
                          Gatilhos Disparados neste Canal:
                        </p>
                        <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1">
                          {JOURNEY_NODES.filter(n => ch.allowedNodeIds.includes(n.id)).map(node => (
                            <div 
                              key={node.id} 
                              onClick={() => openNodeDetails(node)}
                              className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900 border text-[11px] cursor-pointer flex items-center justify-between gap-2 transition-colors"
                            >
                              <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {node.title}
                              </div>
                              <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />
                            </div>
                          ))}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </TabsContent>

          {/* ═════════════════════════════════════════════════════════════════════
              ABA 4: SIMULADOR & AUDITOR DE CENÁRIOS EM TEMPO REAL
          ═════════════════════════════════════════════════════════════════════ */}
          <TabsContent value="simulator" className="space-y-6 m-0">
            <Card className="border-amber-300 dark:border-amber-800/60 bg-amber-50/20 dark:bg-amber-950/10">
              <CardHeader className="p-4 sm:p-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500 text-slate-950">
                        Ferramenta de Auditoria
                      </span>
                      <CardTitle className="text-base sm:text-lg font-bold flex items-center gap-2">
                        <Zap className="w-4 h-4 text-amber-500" />
                        Simulador Interativo da Jornada da Reserva
                      </CardTitle>
                    </div>
                    <CardDescription className="text-xs text-muted-foreground mt-1">
                      Escolha um caso de uso abaixo para verificar e auditar instantaneamente o caminho percorrido, quais mensagens são disparadas e o texto renderizado.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-4 sm:p-5 pt-0 space-y-4">
                {/* Seletor de Cenários em Botões Rápidos */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {SIMULATION_SCENARIOS.map(sc => {
                    const isSelected = sc.id === selectedScenarioId
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => setSelectedScenarioId(sc.id)}
                        className={`text-left p-3 rounded-xl border transition-all ${
                          isSelected 
                            ? 'border-amber-500 bg-amber-100/50 dark:bg-amber-950/40 shadow-sm' 
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-card'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">{sc.title}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">
                          {sc.subtitle}
                        </p>
                      </button>
                    )
                  })}
                </div>

                {/* Painel do Cenário Selecionado */}
                <div className="bg-card p-4 sm:p-5 rounded-xl border shadow-sm space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3">
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                        Resultado da Auditoria: {currentScenario.title}
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {currentScenario.description}
                      </p>
                    </div>
                    <Badge variant="outline" className="text-xs px-2.5 py-1 bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border-amber-300 shrink-0">
                      {currentScenario.activeNodeIds.length} Mensagens Disparadas
                    </Badge>
                  </div>

                  {/* Caminho dos Nós Ativados no Cenário */}
                  <div className="space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Trilha de Disparos Ativada (Sequência Cronológica):
                    </p>

                    <div className="space-y-2.5">
                      {currentScenario.activeNodeIds.map((nodeId, idx) => {
                        const node = JOURNEY_NODES.find(n => n.id === nodeId)
                        if (!node) return null
                        const isEnabled = isNodeEnabledInSystem(node)

                        return (
                          <div 
                            key={node.id} 
                            onClick={() => openNodeDetails(node)}
                            className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-xl border bg-slate-50/50 dark:bg-slate-900/30 hover:border-amber-400 hover:bg-card cursor-pointer transition-all gap-2 group"
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-6 h-6 rounded-full bg-slate-900 text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                    {node.title}
                                  </h4>
                                  <Badge variant={isEnabled ? "default" : "outline"} className={`text-[9px] px-1 py-0 ${isEnabled ? 'bg-emerald-600 text-white' : 'text-slate-400'}`}>
                                    {isEnabled ? "Ativo" : "Pausado"}
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                                  <span>{node.stageName}</span>
                                  <span>•</span>
                                  <span className="text-amber-600 dark:text-amber-400 font-medium">{node.timingLabel}</span>
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 self-end sm:self-center">
                              {renderChannelIcon(node.channelType)}
                              {renderRecipientBadges(node.recipients)}
                              <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:translate-x-1 transition-transform" />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* ── Modal: Prévia Completa da Mensagem & Ações ──────────────────── */}
        <Dialog open={previewModalOpen} onOpenChange={setPreviewModalOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            {selectedNode && (
              <>
                <DialogHeader>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-900 text-amber-400">
                      {selectedNode.stageName}
                    </span>
                    {renderChannelIcon(selectedNode.channelType)}
                  </div>
                  <DialogTitle className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                    {selectedNode.title}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">
                    Gatilho: <code className="font-mono text-slate-800 dark:text-slate-200 font-semibold">{selectedNode.triggerEvent}</code> • Disparo: {selectedNode.timingLabel}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 my-2 text-xs">
                  {/* Meta Informações */}
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-900/50 p-3 rounded-xl border">
                    <div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">Destinatários:</span>
                      {renderRecipientBadges(selectedNode.recipients)}
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">Canais Autorizados:</span>
                      <span className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                        {selectedNode.channelsAllowed.join(", ").toUpperCase()}
                      </span>
                    </div>
                  </div>

                  {/* Descrição de Funcionamento */}
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-1">Como Funciona este Disparo:</h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {selectedNode.description}
                    </p>
                  </div>

                  {/* Prévia da Mensagem (Estilo Balão WhatsApp ou E-mail) */}
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 mb-1 flex items-center justify-between">
                      <span>Conteúdo da Mensagem:</span>
                      <span className="text-[10px] text-muted-foreground font-normal">Variáveis substituídas em tempo de envio</span>
                    </h4>

                    <div className="bg-emerald-950/10 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800/60 p-4 rounded-2xl text-slate-800 dark:text-slate-100 font-sans text-xs leading-relaxed space-y-3 shadow-inner">
                      <div className="whitespace-pre-wrap font-sans">
                        {selectedNode.messagePreview}
                      </div>

                      {/* Anexo se houver */}
                      {selectedNode.hasAttachment && (
                        <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border flex items-center gap-2.5 text-xs text-blue-600 dark:text-blue-400 font-medium">
                          <Paperclip className="w-4 h-4 shrink-0" />
                          <div className="truncate">
                            <span className="font-bold block text-slate-800 dark:text-slate-200">Arquivo PDF Anexo</span>
                            <span className="text-[11px] text-muted-foreground">{selectedNode.attachmentName || "Manual_do_Hospede_CorpFlats.pdf"}</span>
                          </div>
                        </div>
                      )}

                      {/* Botões Interativos se houver */}
                      {selectedNode.buttons && selectedNode.buttons.length > 0 && (
                        <div className="pt-2 border-t border-emerald-200 dark:border-emerald-800/60 space-y-1.5">
                          <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-300 uppercase block">Botões Interativos no WhatsApp:</span>
                          {selectedNode.buttons.map((btn, bIdx) => (
                            <div key={bIdx} className="w-full text-center py-2 px-3 rounded-xl bg-white dark:bg-slate-800 shadow-sm border text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center justify-center gap-1.5">
                              {btn.type === "URL" ? <ExternalLink className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
                              {btn.label}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <DialogFooter className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t">
                  <Button variant="outline" size="sm" onClick={() => setPreviewModalOpen(false)}>
                    Fechar
                  </Button>
                  <Button 
                    size="sm" 
                    className="bg-amber-600 hover:bg-amber-500 text-white font-semibold flex items-center gap-1.5"
                    onClick={() => {
                      setPreviewModalOpen(false)
                      setLocation(selectedNode.editUrl)
                    }}
                  >
                    <span>Editar este Modelo no Módulo</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </Shell>
  )
}
