export interface CompanyRequester {
  id: string;
  name: string;
  phone: string;
  email: string;
  role?: string;
  isDefault?: boolean;
  reservationsCount?: number;
}

export const NEW_COMPANY_REQUESTER_VALUE = "__NEW__";

export function normalizeCompanyRequesterText(value: unknown): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function isInvalidRequesterName(name: string, company?: any): boolean {
  const norm = normalizeCompanyRequesterText(name);
  if (!norm || norm.length < 2) return true;
  if (/^(h[oó]spede|solicitante|cliente|empresa|a definir|aguardando|sem nome|whatsapp|webservice|nao informado|n\/a|\d+)$/i.test(norm)) {
    return true;
  }
  if (/^webservice\b/i.test(norm)) return true;
  if (company) {
    const compNames = [company.corporateName, company.razaoSocial, company.tradeName, company.nomeFantasia]
      .map(normalizeCompanyRequesterText)
      .filter(Boolean);
    if (compNames.includes(norm)) return true;
  }
  return false;
}

export function getCompanyRequestersList(company: any): CompanyRequester[] {
  if (!company) return [];
  if (Array.isArray(company.requesters)) {
    return company.requesters
      .filter((r: any) => r && String(r.name || "").trim().length > 0)
      .map((r: any, idx: number) => ({
        id: String(r.id || `creq_${company.id || "0"}_${idx}`),
        name: String(r.name || "").trim(),
        phone: String(r.phone || r.whatsapp || "").trim(),
        email: String(r.email || "").trim(),
        role: String(r.role || r.department || r.cargo || "").trim(),
        isDefault: Boolean(r.isDefault || r.primary),
        reservationsCount: typeof r.reservationsCount === "number" ? r.reservationsCount : undefined,
      }));
  }
  // Fallback legado apenas se o objeto ainda não trouxe o array requesters do backend
  const rawContact = String(company.contactPerson || company.contato || "").trim();
  if (rawContact && !isInvalidRequesterName(rawContact, company)) {
    return [
      {
        id: `legacy_${company.id || "0"}`,
        name: rawContact,
        phone: String(company.whatsapp || company.phone || company.telefone || "").trim(),
        email: String(company.email || "").trim(),
        role: "",
        isDefault: true,
      },
    ];
  }
  return [];
}

export interface InitialCompanyRequesterResolution {
  mode: "selected" | "pending_pick" | "new";
  selectedId: string;
  requester: CompanyRequester | null;
  requiresExplicitPick: boolean;
}

/**
 * Regra de seleção ao escolher uma empresa na Nova Reserva:
 * - 1 solicitante cadastrado -> pré-seleciona automaticamente (zero atrito)
 * - 2+ solicitantes cadastrados -> deixa em destaque exigindo escolha explícita
 * - 0 solicitantes cadastrados -> entra no modo de novo solicitante
 */
export function resolveInitialCompanyRequesterSelection(company: any): InitialCompanyRequesterResolution {
  const list = getCompanyRequestersList(company);
  if (list.length === 1) {
    return {
      mode: "selected",
      selectedId: list[0].id,
      requester: list[0],
      requiresExplicitPick: false,
    };
  }
  if (list.length >= 2) {
    return {
      mode: "pending_pick",
      selectedId: "",
      requester: null,
      requiresExplicitPick: true,
    };
  }
  return {
    mode: "new",
    selectedId: NEW_COMPANY_REQUESTER_VALUE,
    requester: null,
    requiresExplicitPick: false,
  };
}

export function matchReservationCompanyRequester(company: any, reservation: any): string {
  const list = getCompanyRequestersList(company);
  if (list.length === 0) {
    return NEW_COMPANY_REQUESTER_VALUE;
  }
  const explicitId = String(reservation?.companyRequesterId || reservation?.requesterInfo?.companyRequesterId || "").trim();
  if (explicitId) {
    const byId = list.find((r) => r.id === explicitId);
    if (byId) return byId.id;
  }
  const resNameNorm = normalizeCompanyRequesterText(reservation?.requesterInfo?.name || reservation?.requesterName);
  if (resNameNorm) {
    const byName = list.find((r) => normalizeCompanyRequesterText(r.name) === resNameNorm);
    if (byName) return byName.id;
  }
  const resDigits = String(reservation?.requesterInfo?.whatsapp || reservation?.requesterInfo?.phone || reservation?.requesterPhone || "").replace(/\D/g, "");
  if (resDigits.length >= 8) {
    const byPhone = list.find((r) => {
      const rDigits = String(r.phone || "").replace(/\D/g, "");
      return rDigits.length >= 8 && (rDigits === resDigits || rDigits.slice(-8) === resDigits.slice(-8));
    });
    if (byPhone) return byPhone.id;
  }
  // Reserva antiga com nome de solicitante avulso fora da lista cadastrada
  if (resNameNorm && !isInvalidRequesterName(resNameNorm, company)) {
    return NEW_COMPANY_REQUESTER_VALUE;
  }
  return list.length === 1 ? list[0].id : "";
}

export function hasCompanyRequesterFieldsChanged(
  selected: CompanyRequester | null | undefined,
  current: { name: string; phone: string; email: string; role?: string }
): boolean {
  if (!selected) return false;
  const norm = (s: string) => String(s || "").trim();
  const digits = (s: string) => String(s || "").replace(/\D/g, "");
  if (norm(current.name) !== norm(selected.name)) return true;
  if (digits(current.phone) !== digits(selected.phone)) return true;
  if (norm(current.email).toLowerCase() !== norm(selected.email).toLowerCase()) return true;
  if (current.role !== undefined && norm(current.role) !== norm(selected.role || "")) return true;
  return false;
}

export function validateCompanyRequesterSelection({
  requesterType,
  company,
  selectedRequesterId,
  requesterName,
}: {
  requesterType?: string;
  company: any;
  selectedRequesterId: string;
  requesterName: string;
}): { valid: boolean; reason: "pick_from_list" | "enter_new_name" | null; message: string } {
  if (requesterType !== "company" || !company) {
    return { valid: true, reason: null, message: "" };
  }
  const list = getCompanyRequestersList(company);
  if (list.length >= 2) {
    if (!selectedRequesterId) {
      return {
        valid: false,
        reason: "pick_from_list",
        message: `Escolha qual funcionário de ${company.tradeName || company.corporateName || "a empresa"} está solicitando esta reserva (ou clique em "+ Novo solicitante").`,
      };
    }
    if (selectedRequesterId === NEW_COMPANY_REQUESTER_VALUE && !String(requesterName || "").trim()) {
      return {
        valid: false,
        reason: "enter_new_name",
        message: "Informe o nome do novo solicitante da empresa para continuar.",
      };
    }
  }
  return { valid: true, reason: null, message: "" };
}
