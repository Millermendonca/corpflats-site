import React, { useId, useState, useRef } from "react";
import { CreditCard, Check, Send, RefreshCw, Sparkles, Info } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  type CardPricingMode,
  computeCardAmountFromPix,
  resolveReservationCardPricing,
  round2Card,
} from "@/lib/card-pricing";

export interface CardPricingControlProps {
  mode: CardPricingMode;
  /** Valor total exato no cartão (quando mode === "custom"). Em reservas com pagamento parcial, o componente converte automaticamente de/para o saldo restante. */
  customCardAmount: number | null;
  pixTotalAmount: number;
  paidAmount?: number;
  pendingAmount?: number;
  cardMarkupPercent?: number;
  isExistingReservation?: boolean;
  isPackage?: boolean;
  hasUnsavedCardChanges?: boolean;
  savingAndResending?: boolean;
  onChangeMode: (nextMode: CardPricingMode) => void;
  onChangeCustomCardAmount: (nextTotalCardAmount: number | null) => void;
  onSaveAndResendPaymentLink?: () => void;
  compact?: boolean;
}

function formatBrl(v: number): string {
  return (Number(v) || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCentsMask(val: number | string | undefined | null): string {
  if (val === "" || val === undefined || val === null) return "";
  const num = Number(val);
  if (isNaN(num) || num === 0) return "";
  const cents = Math.round(Math.abs(num) * 100);
  if (cents === 0) return "";
  return (cents / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function parseCentsMask(raw: string): number {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return 0;
  const cents = parseInt(digits, 10);
  if (isNaN(cents) || cents === 0) return 0;
  return Number((cents / 100).toFixed(2));
}

function keepCursorAtEnd(e: React.SyntheticEvent<HTMLInputElement>) {
  const target = e.currentTarget;
  requestAnimationFrame(() => {
    try {
      if (target.selectionStart === target.selectionEnd) {
        const len = target.value.length;
        target.setSelectionRange(len, len);
      }
    } catch {}
  });
}

export function CardPricingControl({
  mode,
  customCardAmount,
  pixTotalAmount,
  paidAmount = 0,
  pendingAmount,
  cardMarkupPercent = 5,
  isExistingReservation = false,
  isPackage = false,
  hasUnsavedCardChanges = false,
  savingAndResending = false,
  onChangeMode,
  onChangeCustomCardAmount,
  onSaveAndResendPaymentLink,
  compact = false,
}: CardPricingControlProps) {
  const uid = useId();
  const radioName = `${uid}-card-pricing-mode`;
  const autoId = `${uid}-mode-auto`;
  const sameId = `${uid}-mode-same`;
  const customId = `${uid}-mode-custom`;
  const inputId = `${uid}-custom-card-amount`;
  const helpId = `${uid}-custom-card-help`;
  const errorId = `${uid}-custom-card-error`;

  const customInputRef = useRef<HTMLInputElement | null>(null);
  const [customBlurred, setCustomBlurred] = useState(false);

  const safePixTotal = Math.max(0, round2Card(pixTotalAmount));
  const safePaid = Math.max(0, round2Card(paidAmount));
  const safePending =
    pendingAmount !== undefined
      ? Math.max(0, round2Card(pendingAmount))
      : Math.max(0, round2Card(safePixTotal - safePaid));

  const isPartialScope = safePaid > 0.01 && safePending > 0.01;
  const targetPixBase = isPartialScope ? safePending : safePixTotal;
  const autoCardValue = computeCardAmountFromPix(targetPixBase, cardMarkupPercent);

  const resolved = resolveReservationCardPricing(
    {
      totalAmount: safePixTotal,
      paidAmount: safePaid,
      cardPricingMode: mode,
      customCardAmount: mode === "custom" ? customCardAmount : null,
      ignoreCardSurcharge: mode === "same_as_pix",
    },
    {
      totalAmount: safePixTotal,
      paidAmount: safePaid,
      pendingAmount: safePending,
      cardMarkupPercent,
      fallbackToTotalWhenZeroPending: true,
    }
  );

  const effectiveCardCharge = isPartialScope ? resolved.cardPendingAmount : resolved.cardTotalAmount;

  const displayedCustomCharge =
    mode === "custom"
      ? customCardAmount !== null && customCardAmount > 0
        ? isPartialScope
          ? round2Card(customCardAmount - safePaid) > 0.01
            ? round2Card(customCardAmount - safePaid)
            : customCardAmount
          : customCardAmount
        : 0
      : 0;

  const showCustomInvalid = mode === "custom" && customBlurred && !(displayedCustomCharge > 0);
  const diffFromPix = round2Card(effectiveCardCharge - targetPixBase);
  const diffPct = targetPixBase > 0 ? Math.round((diffFromPix / targetPixBase) * 1000) / 10 : 0;

  const handleSelectMode = (next: CardPricingMode) => {
    setCustomBlurred(false);
    onChangeMode(next);
    if (next === "custom") {
      if (!(customCardAmount && customCardAmount > 0) && targetPixBase > 0) {
        onChangeCustomCardAmount(isPartialScope ? round2Card(safePaid + targetPixBase) : targetPixBase);
      }
      requestAnimationFrame(() => {
        customInputRef.current?.focus();
      });
    } else {
      onChangeCustomCardAmount(null);
    }
  };

  const handleCustomInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setCustomBlurred(false);
    const parsed = parseCentsMask(e.target.value);
    if (parsed <= 0) {
      onChangeCustomCardAmount(null);
      return;
    }
    onChangeCustomCardAmount(isPartialScope ? round2Card(safePaid + parsed) : parsed);
  };

  return (
    <fieldset
      className={cn(
        "rounded-2xl border transition-all space-y-2.5",
        mode !== "auto"
          ? "border-[#C5A059]/75 bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/75 shadow-2xs"
          : "border-border bg-background/85 dark:bg-slate-900/45",
        compact ? "p-2.5" : "p-3.5"
      )}
    >
      <legend className="sr-only">
        Regra de valor no Cartão de Crédito para link de pagamento
      </legend>

      {/* Cabeçalho */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#091E26] border border-[#C5A059]/50 text-[#E5C98B] flex items-center justify-center shrink-0">
            <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <span className="text-xs font-extrabold text-foreground block leading-tight">
              Valor no Cartão de Crédito {isPartialScope ? "(Saldo Restante)" : isPackage ? "(Pacote)" : ""}
            </span>
            <span className="text-[10.5px] text-muted-foreground block leading-tight">
              Defina o valor cobrado no link do Mercado Pago independente do acréscimo automático
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {mode === "same_as_pix" ? (
            <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[10px] font-bold hover:bg-[#091E26]">
              Sem acréscimo (= PIX)
            </Badge>
          ) : mode === "custom" ? (
            <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 text-[10px] font-bold hover:bg-[#091E26]">
              <Sparkles className="w-2.5 h-2.5 mr-1 text-[#C5A059]" aria-hidden="true" />
              Valor Exato Personalizado
            </Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] font-bold bg-background">
              Padrão (+{cardMarkupPercent}%)
            </Badge>
          )}
        </div>
      </div>

      {/* 3 Opções Exclusivas (Radio Buttons acessíveis) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {/* Opção 1: Automático (+5%) */}
        <label
          htmlFor={autoId}
          className={cn(
            "relative flex items-center justify-between gap-2 px-3 py-2 min-h-[46px] rounded-xl border-2 cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#0F3D4C] focus-within:ring-offset-1",
            mode === "auto"
              ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.07] dark:bg-[#091E26] text-foreground shadow-2xs"
              : "border-border bg-background hover:border-[#0F3D4C]/50 text-foreground"
          )}
        >
          <input
            id={autoId}
            type="radio"
            name={radioName}
            value="auto"
            checked={mode === "auto"}
            onChange={() => handleSelectMode("auto")}
            className="sr-only"
          />
          <div className="min-w-0">
            <span className="font-extrabold text-xs block leading-tight">
              Padrão (+{cardMarkupPercent}%)
            </span>
            <span className="text-[10.5px] font-mono text-muted-foreground block mt-0.5">
              R$ {formatBrl(autoCardValue)}
            </span>
          </div>
          {mode === "auto" && (
            <span className="w-4.5 h-4.5 rounded-full bg-[#0F3D4C] text-white flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
            </span>
          )}
        </label>

        {/* Opção 2: Sem Acréscimo (Igual ao PIX) */}
        <label
          htmlFor={sameId}
          className={cn(
            "relative flex items-center justify-between gap-2 px-3 py-2 min-h-[46px] rounded-xl border-2 cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#C5A059] focus-within:ring-offset-1",
            mode === "same_as_pix"
              ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.08] dark:bg-[#091E26] ring-2 ring-[#C5A059]/30 text-foreground shadow-2xs"
              : "border-border bg-background hover:border-[#C5A059]/70 text-foreground"
          )}
        >
          <input
            id={sameId}
            type="radio"
            name={radioName}
            value="same_as_pix"
            checked={mode === "same_as_pix"}
            onChange={() => handleSelectMode("same_as_pix")}
            className="sr-only"
          />
          <div className="min-w-0">
            <span className="font-extrabold text-xs block leading-tight text-[#0F3D4C] dark:text-[#E5C98B]">
              Sem Acréscimo
            </span>
            <span className="text-[10.5px] font-mono text-muted-foreground block mt-0.5">
              R$ {formatBrl(targetPixBase)} (= PIX)
            </span>
          </div>
          {mode === "same_as_pix" && (
            <span className="w-4.5 h-4.5 rounded-full bg-[#091E26] border border-[#C5A059] text-[#E5C98B] flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
            </span>
          )}
        </label>

        {/* Opção 3: Valor Exato */}
        <label
          htmlFor={customId}
          className={cn(
            "relative flex items-center justify-between gap-2 px-3 py-2 min-h-[46px] rounded-xl border-2 cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#C5A059] focus-within:ring-offset-1",
            mode === "custom"
              ? "border-[#C5A059] bg-[#091E26] text-white shadow-xs ring-2 ring-[#C5A059]/30"
              : "border-border bg-background hover:border-[#C5A059]/70 text-foreground"
          )}
        >
          <input
            id={customId}
            type="radio"
            name={radioName}
            value="custom"
            checked={mode === "custom"}
            onChange={() => handleSelectMode("custom")}
            className="sr-only"
          />
          <div className="min-w-0">
            <span className={cn("font-extrabold text-xs block leading-tight", mode === "custom" ? "text-[#E5C98B]" : "text-foreground")}>
              Valor Exato (R$)
            </span>
            <span className={cn("text-[10.5px] font-mono block mt-0.5", mode === "custom" ? "text-slate-200" : "text-muted-foreground")}>
              {mode === "custom" && displayedCustomCharge > 0
                ? `R$ ${formatBrl(displayedCustomCharge)}`
                : "Digitar valor livre"}
            </span>
          </div>
          {mode === "custom" && (
            <span className="w-4.5 h-4.5 rounded-full bg-[#C5A059] text-[#091E26] flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
            </span>
          )}
        </label>
      </div>

      {/* Campo de Entrada do Valor Exato no Cartão */}
      {mode === "custom" && (
        <div className="p-2.5 rounded-xl bg-background border border-[#C5A059]/50 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div className="space-y-1 flex-1 min-w-0">
              <Label htmlFor={inputId} className="text-xs font-bold text-[#0F3D4C] dark:text-[#E5C98B] block">
                {isPartialScope
                  ? "Valor Exato no Cartão p/ Saldo Restante (R$)"
                  : "Valor Exato para Pagamento no Cartão (R$)"}
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-extrabold text-[#0F3D4C] dark:text-[#E5C98B] pointer-events-none">
                  R$
                </span>
                <Input
                  ref={customInputRef}
                  id={inputId}
                  name="custom_card_amount"
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="done"
                  placeholder="0,00"
                  value={formatCentsMask(displayedCustomCharge)}
                  aria-invalid={showCustomInvalid ? "true" : "false"}
                  aria-describedby={showCustomInvalid ? `${helpId} ${errorId}` : helpId}
                  onFocus={keepCursorAtEnd}
                  onClick={keepCursorAtEnd}
                  onBlur={() => setCustomBlurred(true)}
                  onChange={handleCustomInputChange}
                  className={cn(
                    "text-base sm:text-sm h-11 sm:h-9 pl-9 pr-3 font-black text-right bg-background border-[#0F3D4C]/45 dark:border-[#C5A059]/60 text-[#091E26] dark:text-white",
                    showCustomInvalid && "border-rose-500 focus-visible:ring-rose-500"
                  )}
                />
              </div>
            </div>

            {/* Atalhos rápidos */}
            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCustomBlurred(false);
                  if (targetPixBase > 0) {
                    onChangeCustomCardAmount(isPartialScope ? round2Card(safePaid + targetPixBase) : targetPixBase);
                  }
                }}
                className="h-9 sm:h-9 px-2.5 rounded-xl border border-[#0F3D4C]/35 dark:border-[#C5A059]/45 bg-[#0F3D4C]/[0.05] dark:bg-[#091E26] hover:bg-[#0F3D4C] hover:text-white text-[11px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] transition-colors cursor-pointer"
                title="Preencher com o mesmo valor do PIX"
              >
                Igual ao PIX (R$ {formatBrl(targetPixBase)})
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomBlurred(false);
                  if (autoCardValue > 0) {
                    onChangeCustomCardAmount(isPartialScope ? round2Card(safePaid + autoCardValue) : autoCardValue);
                  }
                }}
                className="h-9 sm:h-9 px-2.5 rounded-xl border border-border bg-background hover:border-[#0F3D4C] text-[11px] font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title={`Preencher com o valor padrão (+${cardMarkupPercent}%)`}
              >
                +{cardMarkupPercent}% (R$ {formatBrl(autoCardValue)})
              </button>
            </div>
          </div>

          {showCustomInvalid && (
            <p id={errorId} role="alert" className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              Informe um valor maior que R$ 0,00 ou selecione &quot;Padrão&quot; / &quot;Sem Acréscimo&quot;.
            </p>
          )}
        </div>
      )}

      {/* Resumo Comparativo PIX × Cartão + Ação de Salvar & Reenviar Link */}
      <div
        id={helpId}
        role="status"
        aria-live="polite"
        className="pt-2 border-t border-border/60 flex items-center justify-between gap-2.5 flex-wrap text-[11px]"
      >
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-muted-foreground">
            PIX:{" "}
            <strong className="font-mono text-emerald-700 dark:text-emerald-400">
              R$ {formatBrl(targetPixBase)}
            </strong>
          </span>
          <span className="text-muted-foreground/50">•</span>
          <span className="text-muted-foreground">
            Cartão (Link):{" "}
            <strong className="font-mono text-[#0F3D4C] dark:text-[#E5C98B]">
              R$ {formatBrl(effectiveCardCharge)}
            </strong>
          </span>
          <span
            className={cn(
              "px-1.5 py-0.5 rounded-md font-bold text-[10px]",
              Math.abs(diffFromPix) <= 0.01
                ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                : diffFromPix > 0
                  ? "bg-[#0F3D4C]/10 text-[#0F3D4C] dark:bg-[#C5A059]/15 dark:text-[#E5C98B]"
                  : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
            )}
          >
            {Math.abs(diffFromPix) <= 0.01
              ? "0% acréscimo"
              : diffFromPix > 0
                ? `+R$ ${formatBrl(diffFromPix)} (+${diffPct}%)`
                : `−R$ ${formatBrl(Math.abs(diffFromPix))} (${diffPct}%)`}
          </span>
        </div>

        {isExistingReservation && targetPixBase > 0.01 && onSaveAndResendPaymentLink && (
          <Button
            type="button"
            size="sm"
            disabled={savingAndResending || (mode === "custom" && !(displayedCustomCharge > 0))}
            onClick={onSaveAndResendPaymentLink}
            className="h-8 px-3 rounded-xl bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/50 font-bold text-[11px] gap-1.5 shadow-xs cursor-pointer"
            title="Salva os novos valores no servidor, invalida link antigo do Mercado Pago e abre o envio do link atualizado no WhatsApp"
          >
            {savingAndResending ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#E5C98B]" aria-hidden="true" />
            ) : (
              <Send className="w-3.5 h-3.5 text-[#E5C98B]" aria-hidden="true" />
            )}
            <span>
              {savingAndResending ? "Atualizando link..." : "Salvar e Reenviar Link de Pagamento"}
            </span>
          </Button>
        )}
      </div>

      {isExistingReservation && hasUnsavedCardChanges && (
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
          <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Alteração pendente: salve a reserva (ou clique em <strong>Salvar e Reenviar Link de Pagamento</strong>) para atualizar o portal e invalidar o link antigo do Mercado Pago.
          </span>
        </div>
      )}
    </fieldset>
  );
}
