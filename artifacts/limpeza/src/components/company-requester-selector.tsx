import React, { useId, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  UserCheck,
  UserPlus,
  Phone,
  Mail,
  Briefcase,
  Check,
  AlertCircle,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatSmartPhone } from "@/lib/phone-mask";
import {
  CompanyRequester,
  NEW_COMPANY_REQUESTER_VALUE,
  getCompanyRequestersList,
  hasCompanyRequesterFieldsChanged,
} from "@/lib/company-requesters";

export interface CompanyRequesterPhoneVerification {
  checking?: boolean;
  checked?: boolean;
  exists?: boolean | null;
}

export interface CompanyRequesterSelectorProps {
  company: any | null;
  selectedRequesterId: string;
  onSelectRequesterId: (id: string, matched?: CompanyRequester | null) => void;
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string;
  requesterRole: string;
  onChangeRequesterName: (val: string) => void;
  onChangeRequesterPhone: (val: string) => void;
  onChangeRequesterEmail?: (val: string) => void;
  onChangeRequesterRole?: (val: string) => void;
  saveToCrm: boolean;
  onChangeSaveToCrm: (checked: boolean) => void;
  updateInCrm: boolean;
  onChangeUpdateInCrm: (checked: boolean) => void;
  onQuickSaveRequesterNow?: () => Promise<void> | void;
  savingQuickRequester?: boolean;
  onVerifyPhone?: (phone: string) => void;
  phoneVerification?: CompanyRequesterPhoneVerification;
  showValidationError?: boolean;
  validationErrorMessage?: string;
  compact?: boolean;
  containerRef?: React.RefObject<HTMLFieldSetElement | null>;
}

export function CompanyRequesterSelector({
  company,
  selectedRequesterId,
  onSelectRequesterId,
  requesterName,
  requesterPhone,
  requesterEmail,
  requesterRole,
  onChangeRequesterName,
  onChangeRequesterPhone,
  onChangeRequesterEmail,
  onChangeRequesterRole,
  saveToCrm,
  onChangeSaveToCrm,
  updateInCrm,
  onChangeUpdateInCrm,
  onQuickSaveRequesterNow,
  savingQuickRequester = false,
  onVerifyPhone,
  phoneVerification,
  showValidationError = false,
  validationErrorMessage,
  compact = false,
  containerRef,
}: CompanyRequesterSelectorProps) {
  const baseId = useId();
  const radioName = `${baseId}-company-requester-choice`;
  const errorId = `${baseId}-company-requester-error`;
  const [showExtraDetailsOnCompact, setShowExtraDetailsOnCompact] = useState(false);

  const requesters = useMemo(() => getCompanyRequestersList(company), [company]);
  const isNewMode = selectedRequesterId === NEW_COMPANY_REQUESTER_VALUE || requesters.length === 0;
  const selectedObj = useMemo(
    () => (!isNewMode && selectedRequesterId ? requesters.find((r) => r.id === selectedRequesterId) || null : null),
    [isNewMode, requesters, selectedRequesterId]
  );

  const isPendingExplicitPick = requesters.length >= 2 && !selectedRequesterId;
  const hasEditedSelected = useMemo(
    () =>
      selectedObj
        ? hasCompanyRequesterFieldsChanged(selectedObj, {
            name: requesterName,
            phone: requesterPhone,
            email: requesterEmail,
            role: requesterRole,
          })
        : false,
    [selectedObj, requesterName, requesterPhone, requesterEmail, requesterRole]
  );

  const useRadioCards = requesters.length >= 2 && requesters.length <= 5;
  const useDropdown = requesters.length >= 6;
  const showInputs = isNewMode || Boolean(selectedObj);
  const showEmailAndRole = !compact || isNewMode || showExtraDetailsOnCompact || Boolean(requesterEmail || requesterRole);

  const handleChooseOption = (nextId: string) => {
    if (nextId === NEW_COMPANY_REQUESTER_VALUE) {
      onSelectRequesterId(NEW_COMPANY_REQUESTER_VALUE, null);
      return;
    }
    const found = requesters.find((r) => r.id === nextId) || null;
    onSelectRequesterId(nextId, found);
  };

  return (
    <fieldset
      ref={containerRef}
      tabIndex={-1}
      aria-invalid={showValidationError ? "true" : "false"}
      aria-describedby={showValidationError ? errorId : undefined}
      className={cn(
        "pt-2 border-t space-y-2 rounded-xl transition-colors focus:outline-none",
        showValidationError
          ? "border-rose-400 bg-rose-50/40 dark:bg-rose-950/20 p-2 border"
          : isPendingExplicitPick
          ? "border-amber-400/80 bg-amber-50/40 dark:bg-amber-950/20 p-2 border"
          : "border-[#0F3D4C]/20 dark:border-[#C5A059]/25"
      )}
    >
      <legend className="sr-only">Funcionário Solicitante da Empresa</legend>

      {/* Cabeçalho do seletor */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <UserCheck className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" aria-hidden="true" />
          <span className="text-[10.5px] uppercase tracking-wider font-extrabold text-[#091E26] dark:text-[#E5C98B]">
            Quem está solicitando na empresa?
          </span>
          {requesters.length > 0 && (
            <Badge
              variant="outline"
              className="text-[9.5px] font-bold px-1.5 py-0 border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] bg-[#C5A059]/10"
            >
              {requesters.length} {requesters.length === 1 ? "cadastrado" : "cadastrados"}
            </Badge>
          )}
          {isPendingExplicitPick && (
            <Badge className="text-[9.5px] font-extrabold px-1.5 py-0 bg-amber-600 text-white border-0 gap-1">
              <AlertCircle className="w-2.5 h-2.5" aria-hidden="true" />
              Escolha obrigatório
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {requesters.length === 1 && !isNewMode && (
            <button
              type="button"
              onClick={() => handleChooseOption(NEW_COMPANY_REQUESTER_VALUE)}
              className="text-[10.5px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <UserPlus className="w-3 h-3" aria-hidden="true" />
              <span>Outra pessoa da empresa</span>
            </button>
          )}
          {requesters.length >= 1 && isNewMode && (
            <button
              type="button"
              onClick={() => {
                if (requesters.length === 1) {
                  handleChooseOption(requesters[0].id);
                } else {
                  onSelectRequesterId("", null);
                }
              }}
              className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
            >
              ← Voltar à lista ({requesters.length})
            </button>
          )}
        </div>
      </div>

      {/* Caso 1: Empresa com apenas 1 solicitante cadastrado (pré-selecionado automaticamente) */}
      {requesters.length === 1 && selectedObj && !isNewMode && (
        <div className="flex items-center justify-between gap-2 flex-wrap px-2.5 py-1.5 rounded-xl border border-[#0F3D4C]/35 bg-[#0F3D4C]/[0.05] dark:border-[#C5A059]/40 dark:bg-[#091E26]/80">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-5 h-5 rounded-full bg-[#0F3D4C] dark:bg-[#C5A059] text-white dark:text-[#091E26] flex items-center justify-center shrink-0">
              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-foreground truncate flex items-center gap-1.5">
                <span>{selectedObj.name}</span>
                {selectedObj.role && (
                  <span className="text-[10px] font-semibold px-1.5 py-0 rounded bg-[#C5A059]/15 text-[#0F3D4C] dark:text-[#E5C98B] border border-[#C5A059]/35">
                    {selectedObj.role}
                  </span>
                )}
              </div>
              <div className="text-[10px] text-muted-foreground truncate">
                {[selectedObj.phone, selectedObj.email].filter(Boolean).join(" • ") || "Solicitante único cadastrado"}
              </div>
            </div>
          </div>
          {compact && !showExtraDetailsOnCompact && (
            <button
              type="button"
              onClick={() => setShowExtraDetailsOnCompact(true)}
              className="text-[10px] font-bold text-[#0F3D4C] dark:text-[#E5C98B] hover:underline cursor-pointer"
            >
              Editar e-mail/cargo
            </button>
          )}
        </div>
      )}

      {/* Caso 2: 2 a 5 solicitantes — Radio cards visíveis (zero-click scanning) */}
      {useRadioCards && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5" role="radiogroup" aria-label="Solicitantes da empresa">
          {requesters.map((reqItem) => {
            const isChecked = selectedRequesterId === reqItem.id;
            const optionId = `${baseId}-opt-${reqItem.id}`;
            return (
              <label
                key={reqItem.id}
                htmlFor={optionId}
                className={cn(
                  "relative flex items-start justify-between gap-2 px-2.5 py-2 min-h-[46px] rounded-xl border-2 cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#C5A059] focus-within:ring-offset-1",
                  isChecked
                    ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.06] dark:border-[#C5A059] dark:bg-[#091E26] shadow-2xs ring-2 ring-[#C5A059]/25"
                    : "border-border bg-background hover:border-[#0F3D4C]/50 dark:hover:border-[#C5A059]/50"
                )}
              >
                <input
                  id={optionId}
                  type="radio"
                  name={radioName}
                  value={reqItem.id}
                  checked={isChecked}
                  onChange={() => handleChooseOption(reqItem.id)}
                  className="sr-only peer"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-extrabold text-foreground leading-tight flex items-center gap-1.5 flex-wrap">
                    <span className="truncate">{reqItem.name}</span>
                    {reqItem.role && (
                      <span className="text-[9.5px] font-bold px-1.5 py-0 rounded bg-[#C5A059]/15 text-[#0F3D4C] dark:text-[#E5C98B] border border-[#C5A059]/35 shrink-0">
                        {reqItem.role}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-muted-foreground truncate flex items-center gap-1.5">
                    {reqItem.phone ? (
                      <span className="inline-flex items-center gap-0.5 truncate">
                        <Phone className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                        {reqItem.phone}
                      </span>
                    ) : null}
                    {reqItem.email ? (
                      <span className="inline-flex items-center gap-0.5 truncate">
                        <Mail className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                        {reqItem.email}
                      </span>
                    ) : null}
                    {!reqItem.phone && !reqItem.email && <span>Sem WhatsApp/e-mail salvo</span>}
                  </div>
                </div>
                <span
                  className={cn(
                    "w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0 mt-0.5 border transition-colors",
                    isChecked
                      ? "bg-[#0F3D4C] border-[#0F3D4C] text-white dark:bg-[#C5A059] dark:border-[#C5A059] dark:text-[#091E26]"
                      : "border-slate-300 dark:border-slate-600 bg-background"
                  )}
                  aria-hidden="true"
                >
                  {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
              </label>
            );
          })}

          {/* Opção "+ Novo solicitante" */}
          {(() => {
            const newOptId = `${baseId}-opt-new`;
            const isChecked = isNewMode;
            return (
              <label
                htmlFor={newOptId}
                className={cn(
                  "relative flex items-center justify-between gap-2 px-2.5 py-2 min-h-[46px] rounded-xl border-2 border-dashed cursor-pointer transition-all select-none focus-within:ring-2 focus-within:ring-[#C5A059] focus-within:ring-offset-1",
                  isChecked
                    ? "border-[#0F3D4C] bg-[#0F3D4C]/[0.06] dark:border-[#C5A059] dark:bg-[#091E26] ring-2 ring-[#C5A059]/25"
                    : "border-[#C5A059]/60 bg-background hover:border-[#0F3D4C] dark:hover:border-[#C5A059]"
                )}
              >
                <input
                  id={newOptId}
                  type="radio"
                  name={radioName}
                  value={NEW_COMPANY_REQUESTER_VALUE}
                  checked={isChecked}
                  onChange={() => handleChooseOption(NEW_COMPANY_REQUESTER_VALUE)}
                  className="sr-only peer"
                />
                <div className="flex items-center gap-2">
                  <UserPlus className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" aria-hidden="true" />
                  <div>
                    <div className="text-xs font-extrabold text-[#0F3D4C] dark:text-[#E5C98B]">
                      + Novo solicitante
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Outra pessoa desta empresa
                    </div>
                  </div>
                </div>
                {isChecked && (
                  <span className="w-4.5 h-4.5 rounded-full bg-[#0F3D4C] dark:bg-[#C5A059] text-white dark:text-[#091E26] flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                  </span>
                )}
              </label>
            );
          })()}
        </div>
      )}

      {/* Caso 3: 6+ solicitantes — Select compacto para preservar espaço vertical */}
      {useDropdown && (
        <div className="space-y-1">
          <Select value={selectedRequesterId || ""} onValueChange={handleChooseOption}>
            <SelectTrigger
              aria-invalid={showValidationError ? "true" : "false"}
              className={cn(
                "h-9 text-xs font-bold bg-background",
                isPendingExplicitPick && "border-amber-500 ring-1 ring-amber-400/50",
                showValidationError && "border-rose-500 ring-1 ring-rose-500/40"
              )}
            >
              <SelectValue placeholder="Selecione quem está solicitando na empresa..." />
            </SelectTrigger>
            <SelectContent className="max-h-64">
              <SelectItem value={NEW_COMPANY_REQUESTER_VALUE} className="text-[#0F3D4C] dark:text-[#E5C98B] font-extrabold">
                ➕ Cadastrar Novo Solicitante na Empresa...
              </SelectItem>
              {requesters.map((reqItem) => (
                <SelectItem key={reqItem.id} value={reqItem.id}>
                  <span className="font-bold">{reqItem.name}</span>
                  {reqItem.role ? <span className="text-[10px] opacity-80"> ({reqItem.role})</span> : null}
                  {reqItem.phone ? <span className="text-[10px] opacity-75"> • {reqItem.phone}</span> : null}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Mensagem explicativa quando há 2+ solicitantes e nenhum escolhido ainda */}
      {isPendingExplicitPick && !showValidationError && (
        <div className="text-[10.5px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            Esta empresa tem {requesters.length} solicitantes cadastrados. Escolha quem pediu esta reserva para enviar o WhatsApp e o link de credenciamento à pessoa certa.
          </span>
        </div>
      )}

      {/* Erro de validação acessível (somente quando exibido) */}
      {showValidationError && (
        <div
          id={errorId}
          role="alert"
          className="text-[11px] font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>
            {validationErrorMessage ||
              "Selecione qual funcionário da empresa está solicitando (ou escolha + Novo solicitante e informe o nome)."}
          </span>
        </div>
      )}

      {/* Campos de dados do solicitante (exibidos quando selecionado ou no modo "+ Novo solicitante") */}
      {showInputs && (
        <div className="space-y-2 pt-1">
          {isNewMode && requesters.length === 0 && (
            <div className="text-[10.5px] text-muted-foreground flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-[#C5A059] shrink-0" aria-hidden="true" />
              <span>Nenhum solicitante cadastrado ainda nesta empresa. Preencha abaixo para já deixar salvo.</span>
            </div>
          )}

          <div className={cn("grid grid-cols-1 gap-2 items-start", showEmailAndRole ? "sm:grid-cols-2" : "sm:grid-cols-2")}>
            {/* Nome do Solicitante */}
            <div className="space-y-1">
              <Label
                htmlFor={`${baseId}-req-name`}
                className="text-[10.5px] font-bold text-foreground block"
              >
                {isNewMode ? "Nome do Novo Solicitante" : "Nome do Solicitante"}
                {isNewMode && <span className="text-rose-600 ml-0.5" aria-hidden="true">*</span>}
              </Label>
              <Input
                id={`${baseId}-req-name`}
                name="company_requester_name"
                type="text"
                autoComplete="name"
                value={requesterName}
                onChange={(e) => onChangeRequesterName(e.target.value)}
                placeholder="Ex: Maria Oliveira"
                aria-invalid={showValidationError && isNewMode && !requesterName.trim() ? "true" : "false"}
                className="h-8 text-xs bg-background"
              />
            </div>

            {/* WhatsApp do Solicitante */}
            <div className="space-y-1">
              <Label
                htmlFor={`${baseId}-req-phone`}
                className="text-[10.5px] font-bold text-foreground block"
              >
                WhatsApp do Solicitante (Confirmação / Link)
              </Label>
              <div className="relative">
                <Input
                  id={`${baseId}-req-phone`}
                  name="company_requester_phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={requesterPhone}
                  onChange={(e) => onChangeRequesterPhone(formatSmartPhone(e.target.value))}
                  onBlur={() => {
                    if (onVerifyPhone && String(requesterPhone || "").replace(/\D/g, "").length >= 10) {
                      onVerifyPhone(requesterPhone);
                    }
                  }}
                  placeholder="(22) 99999-9999"
                  className={cn(
                    "h-8 text-xs bg-background pr-7",
                    phoneVerification?.checked && phoneVerification.exists === false
                      ? "border-amber-500 bg-amber-500/5 focus-visible:ring-amber-500"
                      : phoneVerification?.checked && phoneVerification.exists === true
                      ? "border-emerald-500/80 bg-emerald-500/5"
                      : ""
                  )}
                />
                {phoneVerification?.checking && (
                  <span className="absolute right-2 top-2 text-[10px] text-muted-foreground">
                    <RefreshCw className="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
                  </span>
                )}
              </div>
              {phoneVerification?.checked && phoneVerification.exists === false && (
                <div className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded flex items-center gap-1 leading-tight">
                  <span>⚠️</span>
                  <span>Número sem WhatsApp ativo (verifique digitação).</span>
                </div>
              )}
              {phoneVerification?.checked && phoneVerification.exists === true && (
                <div className="text-[10px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded flex items-center gap-1 leading-tight">
                  <span>✓</span>
                  <span>WhatsApp verificado e ativo.</span>
                </div>
              )}
            </div>
          </div>

          {showEmailAndRole && (onChangeRequesterEmail || onChangeRequesterRole) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-start">
              {onChangeRequesterEmail && (
                <div className="space-y-1">
                  <Label
                    htmlFor={`${baseId}-req-email`}
                    className="text-[10.5px] font-bold text-foreground block"
                  >
                    E-mail do Solicitante (Opcional)
                  </Label>
                  <Input
                    id={`${baseId}-req-email`}
                    name="company_requester_email"
                    type="text"
                    autoComplete="email"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={requesterEmail}
                    onChange={(e) => onChangeRequesterEmail(e.target.value)}
                    placeholder="maria@empresa.com.br"
                    className="h-8 text-xs bg-background"
                  />
                </div>
              )}
              {onChangeRequesterRole && (
                <div className="space-y-1">
                  <Label
                    htmlFor={`${baseId}-req-role`}
                    className="text-[10.5px] font-bold text-foreground flex items-center gap-1"
                  >
                    <Briefcase className="w-3 h-3 text-[#C5A059]" aria-hidden="true" />
                    <span>Cargo / Setor (Opcional)</span>
                  </Label>
                  <Input
                    id={`${baseId}-req-role`}
                    name="company_requester_role"
                    type="text"
                    value={requesterRole}
                    onChange={(e) => onChangeRequesterRole(e.target.value)}
                    placeholder="Ex: RH, Compras, Logística"
                    className="h-8 text-xs bg-background"
                  />
                </div>
              )}
            </div>
          )}

          {/* Checkbox: Salvar novo solicitante no cadastro da empresa */}
          {isNewMode && company?.id && (
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1 px-2 py-1.5 rounded-lg bg-[#0F3D4C]/[0.04] dark:bg-[#091E26]/70 border border-[#C5A059]/30">
              <div className="flex items-center gap-2">
                <input
                  id={`${baseId}-save-new-req`}
                  type="checkbox"
                  checked={saveToCrm}
                  onChange={(e) => onChangeSaveToCrm(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#0F3D4C] dark:accent-[#C5A059] cursor-pointer"
                />
                <label
                  htmlFor={`${baseId}-save-new-req`}
                  className="text-[10.5px] font-bold text-foreground cursor-pointer select-none"
                >
                  Salvar este solicitante na lista da empresa para próximas reservas
                </label>
              </div>
              {onQuickSaveRequesterNow && requesterName.trim().length >= 2 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={savingQuickRequester}
                  onClick={() => onQuickSaveRequesterNow()}
                  className="h-6.5 px-2 text-[10px] font-bold rounded-lg bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1 cursor-pointer"
                >
                  {savingQuickRequester ? (
                    <RefreshCw className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>Salvar agora</span>
                </Button>
              )}
            </div>
          )}

          {/* Checkbox: Atualizar solicitante existente quando editou dados dele na reserva */}
          {!isNewMode && selectedObj && hasEditedSelected && company?.id && (
            <div className="flex items-center gap-2 pt-1 px-2 py-1.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-400/50">
              <input
                id={`${baseId}-update-existing-req`}
                type="checkbox"
                checked={updateInCrm}
                onChange={(e) => onChangeUpdateInCrm(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#0F3D4C] dark:accent-[#C5A059] cursor-pointer"
              />
              <label
                htmlFor={`${baseId}-update-existing-req`}
                className="text-[10.5px] font-bold text-amber-950 dark:text-amber-200 cursor-pointer select-none"
              >
                Atualizar também os dados de <strong>{selectedObj.name}</strong> no cadastro da empresa
              </label>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}
