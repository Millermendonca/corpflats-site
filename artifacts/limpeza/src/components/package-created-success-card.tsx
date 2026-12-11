import React, { useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import {
  CheckCircle2,
  Copy,
  Check,
  CreditCard,
  Users,
  ExternalLink,
  MessageCircle,
  Package,
  Clock,
  Building2,
  Edit3,
  QrCode,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { cleanWhatsAppPhone, buildDirectWaWebUrl, sendDirectZapiWithFallback } from "@/hooks/use-quick-messages";
import { resolveReservationCardPricing } from "@/lib/card-pricing";
import { useToast } from "@/hooks/use-toast";

export interface CreatedPackageSuccessData {
  packageCode: string;
  packageSummary: any;
  reservations: any[];
  requesterName: string;
  requesterPhone: string;
  totalAmount: number;
  paidAmount: number;
  pendingAmount: number;
  isFaturadoBoleto: boolean;
  isPaid: boolean;
  status: string;
  pixCopiaECola?: string | null;
  pixTxId?: string | null;
  packagePortalUrl: string;
  batchCredentialUrl: string;
  packageCopyPixUrl: string;
  sendWhatsappWasAuto: boolean;
}

interface PackageCreatedSuccessCardProps {
  data: CreatedPackageSuccessData;
  onClose: () => void;
  onOpenPackageEdit?: (primaryRes: any) => void;
}

function fmtMoney(v: number): string {
  return (Number(v) || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtIsoShort(iso?: string): string {
  if (!iso) return "—";
  try {
    return format(parseISO(iso), "dd/MM/yyyy");
  } catch {
    return iso;
  }
}

export function PackageCreatedSuccessCard({
  data,
  onClose,
  onOpenPackageEdit,
}: PackageCreatedSuccessCardProps) {
  const { toast } = useToast();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sendingWa, setSendingWa] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, [data.packageCode]);

  const copyWithFeedback = async (key: string, text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast({ title: `${label} copiado!`, description: text.length > 90 ? `${text.slice(0, 90)}…` : text });
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      toast({ title: "Não foi possível copiar", description: "Copie manualmente o link.", variant: "destructive" });
    }
  };

  const activeFlats = (data.reservations || []).filter(
    (r) => r && !["cancelada", "cancelled", "expirada"].includes(String(r.status || "").toLowerCase())
  );

  const flatsSummaryLines = activeFlats
    .map((r, idx) => {
      const gName =
        r.guestPending || r.informGuestsLater || /a definir/i.test(String(r.guestName || ""))
          ? "Hóspede a definir"
          : r.guestName || "Hóspede";
      return `• Flat ${r.flatNumber || idx + 1}: ${fmtIsoShort(r.checkinDate)} a ${fmtIsoShort(r.checkoutDate)} (${gName}) — R$ ${fmtMoney(Number(r.totalAmount) || 0)}`;
    })
    .join("\n");

  const hasPendingPix = !data.isPaid && !data.isFaturadoBoleto && data.pendingAmount > 0.01;
  const reqFirstName = String(data.requesterName || "Cliente").trim().split(/\s+/)[0] || "Cliente";
  const pkgCardPricing = resolveReservationCardPricing(
    data.packageSummary || data.reservations?.[0] || null,
    {
      totalAmount: data.totalAmount,
      paidAmount: data.paidAmount,
      pendingAmount: data.pendingAmount,
      fallbackToTotalWhenZeroPending: true,
    }
  );
  const cardPendingAmount =
    data.packageSummary?.cardPendingAmount !== undefined && data.packageSummary?.cardPendingAmount !== null
      ? Number(data.packageSummary.cardPendingAmount)
      : pkgCardPricing.cardPendingAmount;
  const pixSummaryLabel =
    pkgCardPricing.hasPixDiscount && pkgCardPricing.isStandardMarkup ? "Saldo PIX (-5%)" : "Saldo PIX";

  const whatsappSummaryMessage = [
    `Olá, *${reqFirstName}*! ${hasPendingPix ? "⏳" : "✅"}`,
    hasPendingPix
      ? `Sua *Pré-Reserva* de *${activeFlats.length} flats* (*${data.packageCode}*) na *CorpFlats* está *Aguardando Pagamento*.`
      : `Seu pacote de *${activeFlats.length} flats* (*${data.packageCode}*) na *CorpFlats* foi registrado:`,
    "",
    `📋 *Flats:*`,
    flatsSummaryLines,
    "",
    `💰 *Total do Pacote:* *R$ ${fmtMoney(data.totalAmount)}*`,
    data.isFaturadoBoleto
      ? `*Condição:* Faturado (Boleto a Prazo)`
      : data.isPaid
        ? `*Status:* Confirmado e Quitado`
        : `*${pixSummaryLabel}:* *R$ ${fmtMoney(data.pendingAmount)}*\n*Saldo Cartão:* *R$ ${fmtMoney(cardPendingAmount)}*`,
    "",
    hasPendingPix
      ? `Toque nos botões abaixo para pagar ou copiar o PIX:`
      : `Use os botões abaixo para acessar o pacote:`,
  ].join("\n");

  const whatsappWebMessage = [
    whatsappSummaryMessage.replace(/Toque nos botões abaixo.*|Use os botões abaixo.*/, "").trim(),
    "",
    hasPendingPix ? `💳 *Copiar PIX / Pagar:* ${data.packageCopyPixUrl}` : null,
    `📋 *Portal do Solicitante:* ${data.packagePortalUrl}`,
    `👥 *Credenciamento dos Hóspedes:* ${data.batchCredentialUrl}`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  const whatsappButtons = hasPendingPix
    ? [
        { id: "btn_portal", type: "URL" as const, label: "💳 Ver Pacote & Pagar", url: data.packagePortalUrl },
        { id: "btn_pix", type: "COPY" as const, label: "📋 Copiar Código PIX", url: data.packageCopyPixUrl, copyCode: data.pixCopiaECola || undefined },
      ]
    : [
        { id: "btn_portal", type: "URL" as const, label: "🏨 Portal do Solicitante", url: data.packagePortalUrl },
        { id: "btn_guests", type: "URL" as const, label: "👥 Cadastrar Hóspedes", url: `${data.packagePortalUrl}#hospedes` },
      ];

  const handleSendWhatsApp = async () => {
    const cleanPhone = cleanWhatsAppPhone(data.requesterPhone || "");
    if (!cleanPhone) {
      await copyWithFeedback("wa_msg", whatsappWebMessage, "Mensagem do Pacote");
      toast({
        title: "Sem WhatsApp do solicitante cadastrado",
        description: "A mensagem completa com todos os links foi copiada para você colar no WhatsApp.",
      });
      return;
    }
    setSendingWa(true);
    try {
      await sendDirectZapiWithFallback({
        phone: cleanPhone,
        message: whatsappSummaryMessage,
        footer: "CorpFlats • Hospedagem Contemporânea",
        buttons: whatsappButtons,
        recipientName: data.requesterName || "Solicitante",
        reservationCode: data.packageCode,
        flatNumber: activeFlats.map((r) => r.flatNumber).filter(Boolean).join(", "),
        triggerEvent: "package_created_manual_share",
        label: `Resumo do Pacote ${data.packageCode}`,
        toast,
      });
    } finally {
      setSendingWa(false);
    }
  };

  return (
    <div className="space-y-4 py-1" role="status" aria-live="polite">
      {/* Header Executivo CorpFlats */}
      <div className="rounded-2xl bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] border border-[#C5A059]/45 p-4 text-white shadow-lg space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#C5A059]/15 border border-[#C5A059]/50 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6 text-[#E5C98B]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-widest text-[#E5C98B]">
                  Pacote Multi-Flat Criado
                </span>
                <Badge className="bg-[#C5A059] text-[#091E26] font-mono font-black text-[11px] hover:bg-[#C5A059]">
                  {data.packageCode}
                </Badge>
              </div>
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="text-base sm:text-lg font-extrabold text-white outline-none mt-0.5 truncate"
              >
                {activeFlats.length} Flats Vinculados • R$ {fmtMoney(data.totalAmount)}
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Solicitante: <strong className="text-white">{data.requesterName || "Não informado"}</strong>
                {data.requesterPhone ? ` • ${data.requesterPhone}` : ""}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1 shrink-0">
            {data.isFaturadoBoleto ? (
              <Badge className="bg-amber-500 text-[#091E26] font-black text-[11px]">
                🏦 Confirmada • Faturado Boleto
              </Badge>
            ) : data.isPaid ? (
              <Badge className="bg-emerald-500 text-white font-black text-[11px]">
                ✓ Confirmada • Quitado
              </Badge>
            ) : data.status === "pre_reserva" ? (
              <Badge className="bg-amber-500 text-[#091E26] font-black text-[11px] gap-1">
                <Clock className="w-3 h-3" aria-hidden="true" />
                Pré-Reserva • PIX Pendente
              </Badge>
            ) : (
              <Badge className="bg-amber-500/90 text-[#091E26] font-black text-[11px]">
                Confirmada • Saldo Pendente
              </Badge>
            )}
            <span className="text-[10.5px] text-slate-300">
              {data.sendWhatsappWasAuto
                ? "✓ Disparo automático de WhatsApp acionado"
                : "Disparo automático desativado — envie abaixo"}
            </span>
          </div>
        </div>

        {/* Barra Financeira Resumida */}
        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/15 text-xs">
          <div className="rounded-xl bg-white/5 px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-300 block font-bold">Total Pacote</span>
            <span className="text-sm sm:text-base font-black text-white">R$ {fmtMoney(data.totalAmount)}</span>
          </div>
          <div className="rounded-xl bg-white/5 px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-300 block font-bold">Recebido</span>
            <span className="text-sm sm:text-base font-black text-emerald-300">R$ {fmtMoney(data.paidAmount)}</span>
          </div>
          <div className="rounded-xl bg-white/5 px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider text-slate-300 block font-bold">Saldo Aberto</span>
            <span className={cn("text-sm sm:text-base font-black", data.pendingAmount > 0.01 ? "text-[#E5C98B]" : "text-emerald-300")}>
              R$ {fmtMoney(data.isFaturadoBoleto ? 0 : data.pendingAmount)}
            </span>
            {hasPendingPix && (
              <span className="text-[10px] font-semibold text-slate-300 block">
                Cartão: R$ {fmtMoney(cardPendingAmount)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Lista Compacta dos Flats Criados */}
      <div className="rounded-2xl border border-border bg-slate-50/80 dark:bg-slate-900/50 p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-extrabold text-foreground">
          <span className="flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" aria-hidden="true" />
            <span>Flats do Pacote ({activeFlats.length})</span>
          </span>
          <span className="text-[11px] font-semibold text-muted-foreground">Localizadores individuais gerados</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-0.5">
          {activeFlats.map((r, idx) => {
            const isPendingGuest = Boolean(r.guestPending || r.informGuestsLater || /a definir/i.test(String(r.guestName || "")));
            return (
              <div
                key={r.id || r.code || idx}
                className="p-2.5 rounded-xl bg-background border border-border flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge className="bg-[#0F3D4C] text-white font-black text-[10px] px-1.5 py-0 hover:bg-[#0F3D4C]">
                      Flat {r.flatNumber || r.flatId}
                    </Badge>
                    <span className="font-mono text-[10.5px] font-bold text-muted-foreground">{r.code}</span>
                  </div>
                  <div className="text-[11px] font-semibold text-foreground truncate mt-0.5">
                    {isPendingGuest ? "👤 Hóspede a definir (via link)" : r.guestName}
                  </div>
                  <div className="text-[10.5px] text-muted-foreground">
                    {fmtIsoShort(r.checkinDate)} → {fmtIsoShort(r.checkoutDate)}
                    {r.twinBeds ? " • 2 Solteiro" : ""}
                    {r.includeBreakfast ? " • ☕ Café" : ""}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-black text-xs text-[#0F3D4C] dark:text-[#E5C98B] block">
                    R$ {fmtMoney(Number(r.totalAmount) || 0)}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {r.guestCount || 1} hósp.
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Ações Rápidas de 1 Clique */}
      <div className="rounded-2xl border border-[#C5A059]/40 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/60 p-3.5 space-y-2.5">
        <div className="text-xs font-extrabold text-foreground flex items-center gap-1.5">
          <Package className="w-4 h-4 text-[#C5A059]" aria-hidden="true" />
          <span>Ações Rápidas do Pacote</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {hasPendingPix && (
            <Button
              type="button"
              onClick={() =>
                copyWithFeedback(
                  "pix",
                  data.pixCopiaECola || data.packageCopyPixUrl,
                  data.pixCopiaECola ? "PIX Copia e Cola Único" : "Link de Pagamento PIX"
                )
              }
              className="h-10 rounded-xl font-extrabold text-xs bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5 cursor-pointer"
            >
              {copiedKey === "pix" ? <Check className="w-4 h-4 text-emerald-300" /> : <QrCode className="w-4 h-4 text-[#E5C98B]" />}
              <span>{copiedKey === "pix" ? "PIX Único Copiado!" : "Copiar PIX Único"}</span>
            </Button>
          )}

          <Button
            type="button"
            onClick={handleSendWhatsApp}
            disabled={sendingWa}
            className="h-10 rounded-xl font-extrabold text-xs bg-[#008069] hover:bg-[#006b58] text-white gap-1.5 cursor-pointer"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{sendingWa ? "Enviando..." : "Enviar via WhatsApp"}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => copyWithFeedback("portal", data.packagePortalUrl, "Link do Portal do Solicitante")}
            className="h-10 rounded-xl font-bold text-xs border-[#0F3D4C]/35 hover:border-[#0F3D4C] gap-1.5 cursor-pointer"
          >
            {copiedKey === "portal" ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === "portal" ? "Portal Copiado!" : "Copiar Portal Solicitante"}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => copyWithFeedback("cred", data.batchCredentialUrl, "Link Único de Credenciamento")}
            className="h-10 rounded-xl font-bold text-xs border-[#0F3D4C]/35 hover:border-[#0F3D4C] gap-1.5 cursor-pointer"
          >
            {copiedKey === "cred" ? <Check className="w-4 h-4 text-emerald-600" /> : <Users className="w-3.5 h-3.5" />}
            <span>{copiedKey === "cred" ? "Link Hóspedes Copiado!" : "Copiar Link de Credenciamento"}</span>
          </Button>

          {hasPendingPix && data.pixCopiaECola && (
            <Button
              type="button"
              variant="outline"
              onClick={() => copyWithFeedback("pix_link", data.packageCopyPixUrl, "Link Página Copiar PIX")}
              className="h-9 rounded-xl font-bold text-xs sm:col-span-2 border-dashed gap-1.5 cursor-pointer"
            >
              {copiedKey === "pix_link" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <CreditCard className="w-3.5 h-3.5" />}
              <span>{copiedKey === "pix_link" ? "Link Copiado!" : `Copiar Link Direto de PIX (${data.packageCopyPixUrl.replace(/^https?:\/\//, "")})`}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Rodapé */}
      <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
        <div className="flex items-center gap-2">
          {onOpenPackageEdit && activeFlats[0] && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenPackageEdit(activeFlats[0])}
              className="h-9 px-3 text-xs font-bold text-muted-foreground hover:text-foreground gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Editar Pacote</span>
            </Button>
          )}
          {data.requesterPhone && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => window.open(buildDirectWaWebUrl(data.requesterPhone, whatsappWebMessage), "_blank", "noopener,noreferrer")}
              className="h-9 px-3 text-xs font-bold text-muted-foreground hover:text-foreground gap-1 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Abrir WhatsApp Web</span>
            </Button>
          )}
        </div>

        <Button
          type="button"
          onClick={onClose}
          className="h-9 px-5 rounded-xl font-extrabold text-xs bg-[#0F3D4C] hover:bg-[#091E26] text-white cursor-pointer"
        >
          Concluir / Fechar
        </Button>
      </div>
    </div>
  );
}
