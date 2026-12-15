import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { CorpFlatsIcon } from "@/components/brand-logo";
import { useToast } from "@/hooks/use-toast";
import { cleanWhatsAppPhone, buildDirectWaWebUrl } from "@/hooks/use-quick-messages";
import { formatSmartPhone } from "@/lib/phone-mask";
import { cn } from "@/lib/utils";
import {
  Layers,
  Search,
  Sparkles,
  CheckCircle2,
  Check,
  Copy,
  MessageCircle,
  ExternalLink,
  AlertTriangle,
  ShieldCheck,
  User,
  Phone,
  Mail,
  Building2,
  CalendarDays,
  Plus,
  X,
  Package,
  RefreshCw,
} from "lucide-react";

export interface PackageMergeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialReservationIds: number[];
  allReservations: any[];
  onMerged?: (result: {
    packageCode: string;
    requesterPortalUrl: string;
    requesterPortalPath: string;
    mergedReservationIds: number[];
    whatsappSent?: boolean;
  }) => void;
}

interface NormalizedActiveReservation {
  id: number;
  code: string;
  externalOrderId: string;
  packageCode: string;
  packageIndex: number | null;
  flatNumber: string;
  checkinDate: string;
  checkoutDate: string;
  nights: number;
  guestCount: number;
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string;
  requesterDocument: string;
  companyName: string;
  agencyName: string;
  channel: string;
  status: string;
  paymentStatus: string;
  totalAmount: number;
  paidAmount: number;
  raw: any;
}

interface RequesterCandidate {
  key: string;
  name: string;
  phone: string;
  email: string;
  sourceLabel: string;
}

interface MergeSuccessState {
  packageCode: string;
  createdNewPackage: boolean;
  requesterPortalUrl: string;
  requesterPortalPath: string;
  mergedReservationIds: number[];
  whatsappSent: boolean;
  mergedItems: NormalizedActiveReservation[];
  requesterName: string;
  requesterPhone: string;
  totalAmount: number;
}

const EXCLUDED_STATUSES = new Set([
  "cancelada",
  "cancelled",
  "cancelado",
  "expirada",
  "expired",
  "no_show",
  "quarantine",
]);

const PLACEHOLDER_NAMES = new Set([
  "a definir",
  "a definir (aguardando solicitante)",
  "hospede ota",
  "hóspede ota",
  "hospede",
  "hóspede",
  "guest",
  "solicitante",
  "aguardando solicitante",
  "nao informado",
  "não informado",
]);

function stripAccentsLower(str: string): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isPlaceholderName(name: string): boolean {
  const norm = stripAccentsLower(name);
  if (!norm || norm.length < 3) return true;
  if (PLACEHOLDER_NAMES.has(norm)) return true;
  if (norm.includes("a definir") || norm.includes("aguardando solicitante")) return true;
  return false;
}

function getPhoneTail8(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 8) return "";
  return digits.slice(-8);
}

function isRealEmail(email: string): boolean {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean || !clean.includes("@")) return false;
  const relayDomains = [
    "@guest.booking.com",
    "@mchat.booking.com",
    "@reply.airbnb.com",
    "@airbnb.com",
    "@booking.com",
    "@expedia.com",
    "@expediapartnercentral.com",
  ];
  return !relayDomains.some((dom) => clean.endsWith(dom));
}

function formatDateBrShort(iso?: string): string {
  if (!iso || iso.length < 10) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y.slice(2)}`;
}

function formatDateBrFull(iso?: string): string {
  if (!iso || iso.length < 10) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function formatBrl(val: number): string {
  return (Number(val) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatChannelLabel(raw: string): string {
  const low = String(raw || "").toLowerCase();
  if (low.includes("booking")) return "Booking.com";
  if (low.includes("airbnb")) return "Airbnb";
  if (low.includes("b2b") || low.includes("agenc") || low.includes("corp")) return "B2B";
  if (low.includes("site") || low.includes("motor") || low.includes("web")) return "Site";
  return "WhatsApp / Direto";
}

function normalizeReservationItem(input: any): NormalizedActiveReservation | null {
  if (!input || typeof input !== "object") return null;
  if (input.sourceType === "quarantine") return null;
  const raw = input.rawReservation && typeof input.rawReservation === "object"
    ? { ...input.rawReservation, ...input }
    : input;

  if (raw.isRoomMoveHistoricalSegment) return null;

  const st = String(raw.status || "").trim().toLowerCase();
  const cst = String(raw.canonicalStatus || "").trim().toLowerCase();
  if (EXCLUDED_STATUSES.has(st) || EXCLUDED_STATUSES.has(cst)) return null;

  const numId = Number(raw.id);
  if (!Number.isFinite(numId) || numId <= 0) return null;

  const packageCode = String(raw.packageCode || raw.packageId || "").trim();
  const flatNumber = String(raw.flatNumber || raw.flat?.number || raw.flatId || "").trim();

  const requesterName = String(
    raw.requesterName || raw.requesterInfo?.name || raw.otaBookerName || ""
  ).trim();
  const requesterPhone = String(
    raw.requesterPhone || raw.requesterInfo?.phone || ""
  ).trim();
  const requesterEmail = String(
    raw.requesterEmail || raw.requesterInfo?.email || ""
  ).trim();
  const requesterDocument = String(
    raw.requesterDocument || raw.requesterInfo?.document || ""
  ).trim();

  const companyName = String(
    raw.companyName || raw.requesterInfo?.companyName || ""
  ).trim();
  const agencyName = String(
    raw.agencyName || raw.agencyTradeName || raw.requesterInfo?.agencyName || ""
  ).trim();

  return {
    id: numId,
    code: String(raw.code || `RES-${numId}`).trim(),
    externalOrderId: String(raw.externalOrderId || raw.otaBookingId || "").trim(),
    packageCode,
    packageIndex: raw.packageIndex ? Number(raw.packageIndex) : null,
    flatNumber,
    checkinDate: String(raw.checkinDate || "").slice(0, 10),
    checkoutDate: String(raw.checkoutDate || "").slice(0, 10),
    nights: Number(raw.nights) || 1,
    guestCount: Number(raw.guestCount || raw.adults || 1),
    guestName: String(raw.guestName || "").trim(),
    guestPhone: String(raw.guestPhone || "").trim(),
    guestEmail: String(raw.guestEmail || "").trim(),
    requesterName,
    requesterPhone,
    requesterEmail,
    requesterDocument,
    companyName,
    agencyName,
    channel: String(raw.channel || raw.rawChannel || "whatsapp").trim(),
    status: st || cst || "confirmada",
    paymentStatus: String(raw.paymentStatus || "").trim().toLowerCase(),
    totalAmount: Number(raw.totalAmount) || 0,
    paidAmount: Number(raw.paidAmount) || 0,
    raw,
  };
}

export const PackageMergeModal: React.FC<PackageMergeModalProps> = ({
  open,
  onOpenChange,
  initialReservationIds,
  allReservations,
  onMerged,
}) => {
  const { toast } = useToast();

  // Normaliza e filtra todas as reservas ativas elegíveis
  const activeReservations = useMemo<NormalizedActiveReservation[]>(() => {
    const map = new Map<number, NormalizedActiveReservation>();
    for (const item of allReservations || []) {
      const norm = normalizeReservationItem(item);
      if (norm && !map.has(norm.id)) {
        map.set(norm.id, norm);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const cmp = (a.checkinDate || "").localeCompare(b.checkinDate || "");
      if (cmp !== 0) return cmp;
      return a.flatNumber.localeCompare(b.flatNumber, undefined, { numeric: true });
    });
  }, [allReservations]);

  const activeById = useMemo(() => {
    const m = new Map<number, NormalizedActiveReservation>();
    for (const r of activeReservations) m.set(r.id, r);
    return m;
  }, [activeReservations]);

  const packageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of activeReservations) {
      if (r.packageCode) {
        counts.set(r.packageCode, (counts.get(r.packageCode) || 0) + 1);
      }
    }
    return counts;
  }, [activeReservations]);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [requesterPhone, setRequesterPhone] = useState("");
  const [requesterEmail, setRequesterEmail] = useState("");
  const [requesterManuallyEdited, setRequesterManuallyEdited] = useState(false);
  const [sendWhatsApp, setSendWhatsApp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successState, setSuccessState] = useState<MergeSuccessState | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const prevOpenRef = useRef(false);

  // Reinicializa estado exclusivamente na transição fechado -> aberto
  // (não reseta quando allReservations atualiza após onMerged, preservando a tela de sucesso)
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open || wasOpen) return;
    const validInit = Array.from(
      new Set(
        (initialReservationIds || [])
          .map((id) => Number(id))
          .filter((id) => Number.isFinite(id) && activeById.has(id))
      )
    );
    setSelectedIds(validInit);
    setSearchQuery("");
    setRequesterManuallyEdited(false);
    setSendWhatsApp(false);
    setSubmitting(false);
    setErrorMessage(null);
    setSuccessState(null);
    setCopiedLink(false);
  }, [open, initialReservationIds, activeById]);

  // Pacotes distintos presentes na seleção explícita
  const selectedPackageCodes = useMemo(() => {
    const set = new Set<string>();
    for (const id of selectedIds) {
      const r = activeById.get(id);
      if (r?.packageCode) set.add(r.packageCode);
    }
    return Array.from(set);
  }, [selectedIds, activeById]);

  const hasPackageConflict = selectedPackageCodes.length >= 2;
  const targetPackageCode = selectedPackageCodes.length === 1 ? selectedPackageCodes[0] : null;

  // Lista efetiva de reservas que farão parte do pacote (incluindo irmãs ativas do pacote alvo)
  const effectiveIncludedList = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    const items: Array<{ res: NormalizedActiveReservation; isImplicitSibling: boolean }> = [];
    const seen = new Set<number>();

    for (const id of selectedIds) {
      const r = activeById.get(id);
      if (r && !seen.has(r.id)) {
        seen.add(r.id);
        items.push({ res: r, isImplicitSibling: false });
      }
    }

    if (targetPackageCode) {
      for (const r of activeReservations) {
        if (r.packageCode === targetPackageCode && !seen.has(r.id)) {
          seen.add(r.id);
          items.push({ res: r, isImplicitSibling: !selectedSet.has(r.id) });
        }
      }
    }

    return items.sort((a, b) => {
      // Pacote destino primeiro, depois novas reservas soltas
      const aInPkg = targetPackageCode && a.res.packageCode === targetPackageCode ? 0 : 1;
      const bInPkg = targetPackageCode && b.res.packageCode === targetPackageCode ? 0 : 1;
      if (aInPkg !== bInPkg) return aInPkg - bInPkg;
      const cmp = (a.res.checkinDate || "").localeCompare(b.res.checkinDate || "");
      if (cmp !== 0) return cmp;
      return a.res.flatNumber.localeCompare(b.res.flatNumber, undefined, { numeric: true });
    });
  }, [selectedIds, activeById, targetPackageCode, activeReservations]);

  const effectiveIncludedIdSet = useMemo(
    () => new Set(effectiveIncludedList.map((i) => i.res.id)),
    [effectiveIncludedList]
  );

  const newStandaloneCount = useMemo(() => {
    if (!targetPackageCode) return effectiveIncludedList.length;
    return effectiveIncludedList.filter((i) => i.res.packageCode !== targetPackageCode).length;
  }, [effectiveIncludedList, targetPackageCode]);

  const totalCombinedAmount = useMemo(
    () => effectiveIncludedList.reduce((acc, item) => acc + (Number(item.res.totalAmount) || 0), 0),
    [effectiveIncludedList]
  );

  // Candidatos a Solicitante extraídos das reservas incluídas
  const requesterCandidates = useMemo<RequesterCandidate[]>(() => {
    const list: RequesterCandidate[] = [];
    const seen = new Set<string>();

    const pushCandidate = (
      name: string,
      phone: string,
      email: string,
      sourceLabel: string
    ) => {
      const cleanName = String(name || "").trim();
      const cleanPhone = formatSmartPhone(phone || "");
      const cleanEmail = isRealEmail(email) ? String(email).trim() : "";
      if (isPlaceholderName(cleanName) && !cleanPhone) return;
      const key = `${stripAccentsLower(cleanName)}|${getPhoneTail8(cleanPhone)}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        key,
        name: isPlaceholderName(cleanName) ? "" : cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        sourceLabel,
      });
    };

    // Prioridade 1: Solicitante do pacote destino / reservas incluídas
    for (const { res } of effectiveIncludedList) {
      if (res.requesterName || res.requesterPhone) {
        pushCandidate(
          res.requesterName,
          res.requesterPhone,
          res.requesterEmail,
          res.packageCode ? `Solicitante ${res.packageCode}` : `Solicitante Flat ${res.flatNumber || res.code}`
        );
      }
    }
    // Prioridade 2: Hóspede titular das reservas incluídas
    for (const { res } of effectiveIncludedList) {
      if (!isPlaceholderName(res.guestName) || res.guestPhone) {
        pushCandidate(
          res.guestName,
          res.guestPhone,
          res.guestEmail,
          `Flat ${res.flatNumber || res.code}`
        );
      }
    }

    return list;
  }, [effectiveIncludedList]);

  // Pré-preenche Solicitante automaticamente enquanto o admin não editou manualmente
  useEffect(() => {
    if (!open || requesterManuallyEdited) return;
    const primary = requesterCandidates[0];
    if (primary) {
      setRequesterName(primary.name);
      setRequesterPhone(primary.phone);
      setRequesterEmail(primary.email);
    } else if (effectiveIncludedList.length === 0) {
      setRequesterName("");
      setRequesterPhone("");
      setRequesterEmail("");
    }
  }, [open, requesterCandidates, requesterManuallyEdited, effectiveIncludedList.length]);

  // Sugestões inteligentes (mesmo telefone, e-mail, empresa/agência ou nome normalizado)
  const smartSuggestions = useMemo(() => {
    if (effectiveIncludedList.length === 0) return [];

    const phones = new Set<string>();
    const emails = new Set<string>();
    const companies = new Set<string>();
    const names = new Set<string>();

    for (const { res } of effectiveIncludedList) {
      const p1 = getPhoneTail8(res.guestPhone);
      const p2 = getPhoneTail8(res.requesterPhone);
      if (p1) phones.add(p1);
      if (p2) phones.add(p2);

      if (isRealEmail(res.guestEmail)) emails.add(res.guestEmail.toLowerCase());
      if (isRealEmail(res.requesterEmail)) emails.add(res.requesterEmail.toLowerCase());

      const c1 = stripAccentsLower(res.companyName);
      const c2 = stripAccentsLower(res.agencyName);
      if (c1.length >= 3) companies.add(c1);
      if (c2.length >= 3) companies.add(c2);

      if (!isPlaceholderName(res.guestName)) {
        const n1 = stripAccentsLower(res.guestName);
        if (n1.length >= 4) names.add(n1);
      }
      if (!isPlaceholderName(res.requesterName)) {
        const n2 = stripAccentsLower(res.requesterName);
        if (n2.length >= 4) names.add(n2);
      }
    }

    const matches: Array<{
      res: NormalizedActiveReservation;
      reasons: string[];
      score: number;
    }> = [];

    for (const candidate of activeReservations) {
      if (effectiveIncludedIdSet.has(candidate.id)) continue;

      const reasons: string[] = [];
      let score = 0;

      const cp1 = getPhoneTail8(candidate.guestPhone);
      const cp2 = getPhoneTail8(candidate.requesterPhone);
      if ((cp1 && phones.has(cp1)) || (cp2 && phones.has(cp2))) {
        reasons.push("Mesmo telefone");
        score += 40;
      }

      const ce1 = isRealEmail(candidate.guestEmail) ? candidate.guestEmail.toLowerCase() : "";
      const ce2 = isRealEmail(candidate.requesterEmail) ? candidate.requesterEmail.toLowerCase() : "";
      if ((ce1 && emails.has(ce1)) || (ce2 && emails.has(ce2))) {
        reasons.push("Mesmo e-mail");
        score += 35;
      }

      const cc1 = stripAccentsLower(candidate.companyName);
      const cc2 = stripAccentsLower(candidate.agencyName);
      if ((cc1.length >= 3 && companies.has(cc1)) || (cc2.length >= 3 && companies.has(cc2))) {
        reasons.push("Mesma empresa/agência");
        score += 25;
      }

      const cn1 = !isPlaceholderName(candidate.guestName) ? stripAccentsLower(candidate.guestName) : "";
      const cn2 = !isPlaceholderName(candidate.requesterName) ? stripAccentsLower(candidate.requesterName) : "";
      if ((cn1.length >= 4 && names.has(cn1)) || (cn2.length >= 4 && names.has(cn2))) {
        reasons.push("Mesmo nome");
        score += 20;
      }

      if (reasons.length > 0) {
        // Pequeno bônus se tiver datas sobrepostas com alguma reserva selecionada
        const overlaps = effectiveIncludedList.some(
          ({ res }) =>
            res.checkinDate &&
            res.checkoutDate &&
            candidate.checkinDate &&
            candidate.checkoutDate &&
            res.checkinDate < candidate.checkoutDate &&
            res.checkoutDate > candidate.checkinDate
        );
        if (overlaps) score += 10;
        matches.push({ res: candidate, reasons, score });
      }
    }

    return matches.sort((a, b) => b.score - a.score).slice(0, 20);
  }, [activeReservations, effectiveIncludedList, effectiveIncludedIdSet]);

  // Busca livre em todas as reservas ativas
  const searchResults = useMemo(() => {
    const q = stripAccentsLower(searchQuery);
    const qDigits = searchQuery.replace(/\D/g, "");
    if (!q && qDigits.length < 2) return [];

    return activeReservations
      .filter((r) => {
        const hay = stripAccentsLower(
          [
            r.code,
            r.packageCode,
            r.externalOrderId,
            r.flatNumber ? `flat ${r.flatNumber}` : "",
            r.flatNumber,
            r.guestName,
            r.requesterName,
            r.companyName,
            r.agencyName,
            r.guestEmail,
            r.requesterEmail,
          ]
            .filter(Boolean)
            .join(" ")
        );
        if (q && hay.includes(q)) return true;
        if (qDigits.length >= 3) {
          const gDigits = r.guestPhone.replace(/\D/g, "");
          const rDigits = r.requesterPhone.replace(/\D/g, "");
          if (gDigits.includes(qDigits) || rDigits.includes(qDigits)) return true;
        }
        return false;
      })
      .slice(0, 25);
  }, [activeReservations, searchQuery]);

  const handleAddReservation = (res: NormalizedActiveReservation) => {
    setErrorMessage(null);
    setSelectedIds((prev) => (prev.includes(res.id) ? prev : [...prev, res.id]));
  };

  const handleRemoveReservation = (res: NormalizedActiveReservation) => {
    setErrorMessage(null);
    setSelectedIds((prev) => {
      // Se pertencer a um pacote (ex.: para resolver conflito entre 2 pacotes), remove os itens daquele pacote da seleção
      if (res.packageCode) {
        return prev.filter((id) => activeById.get(id)?.packageCode !== res.packageCode);
      }
      return prev.filter((id) => id !== res.id);
    });
  };

  const canSubmit = useMemo(() => {
    if (submitting) return false;
    if (hasPackageConflict) return false;
    if (effectiveIncludedList.length < 2) return false;
    if (targetPackageCode && newStandaloneCount < 1) return false;
    return true;
  }, [submitting, hasPackageConflict, effectiveIncludedList.length, targetPackageCode, newStandaloneCount]);

  const resolvedCompanyName = useMemo(() => {
    return effectiveIncludedList.find((i) => i.res.companyName)?.res.companyName || "";
  }, [effectiveIncludedList]);

  const resolvedAgencyName = useMemo(() => {
    return effectiveIncludedList.find((i) => i.res.agencyName)?.res.agencyName || "";
  }, [effectiveIncludedList]);

  const handleSubmitMerge = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMessage(null);

    const reservationIdsPayload = Array.from(
      new Set(effectiveIncludedList.map((item) => item.res.id))
    );

    try {
      const response = await fetch("/api/pms/packages/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          reservationIds: reservationIdsPayload,
          targetPackageCode: targetPackageCode || undefined,
          requesterInfo: {
            name: requesterName.trim() || undefined,
            phone: requesterPhone.trim() || undefined,
            email: requesterEmail.trim() || undefined,
            companyName: resolvedCompanyName || undefined,
            agencyName: resolvedAgencyName || undefined,
          },
          sendWhatsApp,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.ok === false) {
        const msg = data?.error || "Não foi possível unir as reservas no pacote.";
        setErrorMessage(msg);
        toast({
          title: "Erro ao unir reservas",
          description: msg,
          variant: "destructive",
        });
        return;
      }

      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://corpflats.com.br";
      const pkgCode = String(data.packageCode || targetPackageCode || "");
      const reqToken = String(data.requesterPortalToken || "").trim();
      const portalPath = String(
        data.requesterPortalPath ||
          `/solicitante/${encodeURIComponent(pkgCode)}${reqToken ? `?t=${encodeURIComponent(reqToken)}` : ""}`
      );
      const portalUrl = String(
        data.requesterPortalUrl ||
          (portalPath.startsWith("http") ? portalPath : `${origin}${portalPath}`)
      );
      const mergedIds: number[] = Array.isArray(data.mergedReservationIds)
        ? data.mergedReservationIds.map((x: any) => Number(x)).filter(Number.isFinite)
        : reservationIdsPayload;
      const waSent = Boolean(data.whatsappSent);

      const resultPayload = {
        packageCode: pkgCode,
        requesterPortalUrl: portalUrl,
        requesterPortalPath: portalPath,
        mergedReservationIds: mergedIds,
        whatsappSent: waSent,
      };

      setSuccessState({
        packageCode: pkgCode,
        createdNewPackage: Boolean(data.createdNewPackage ?? !targetPackageCode),
        requesterPortalUrl: portalUrl,
        requesterPortalPath: portalPath,
        mergedReservationIds: mergedIds,
        whatsappSent: waSent,
        mergedItems: effectiveIncludedList.map((i) => i.res),
        requesterName: requesterName.trim() || "Solicitante",
        requesterPhone: requesterPhone.trim(),
        totalAmount: totalCombinedAmount,
      });

      toast({
        title: targetPackageCode
          ? `Reserva(s) unida(s) ao pacote ${pkgCode}!`
          : `Pacote ${pkgCode} criado com sucesso!`,
        description: waSent
          ? "Link do Portal do Solicitante enviado automaticamente no WhatsApp."
          : `${mergedIds.length} flats vinculados com todos os dados preservados.`,
      });

      onMerged?.(resultPayload);
    } catch (err: any) {
      const msg = err?.message || "Erro de conexão ao tentar unir as reservas.";
      setErrorMessage(msg);
      toast({
        title: "Erro de comunicação",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPortalLink = async () => {
    if (!successState?.requesterPortalUrl) return;
    try {
      await navigator.clipboard.writeText(successState.requesterPortalUrl);
      setCopiedLink(true);
      toast({
        title: "Link do Portal do Solicitante copiado!",
        description: successState.requesterPortalUrl,
      });
      setTimeout(() => setCopiedLink(false), 2600);
    } catch {
      toast({
        title: "Copie o link manualmente:",
        description: successState.requesterPortalUrl,
      });
    }
  };

  const handleOpenWhatsAppShare = () => {
    if (!successState) return;
    const firstName =
      String(successState.requesterName || "Cliente").trim().split(/\s+/)[0] || "Cliente";
    const flatsText = successState.mergedItems
      .map(
        (r) =>
          `• Flat ${r.flatNumber || r.code}: ${formatDateBrFull(r.checkinDate)} a ${formatDateBrFull(r.checkoutDate)}`
      )
      .join("\n");
    const msg = [
      `Olá, *${firstName}*! 👋`,
      `Organizamos suas reservas na *CorpFlats* no pacote *${successState.packageCode}* (${successState.mergedItems.length} flats):`,
      "",
      flatsText,
      "",
      `Acesse o *Portal do Solicitante* abaixo para informar ou atualizar os hóspedes de cada flat e acompanhar sua hospedagem:`,
      successState.requesterPortalUrl,
    ].join("\n");

    const cleanPhone = cleanWhatsAppPhone(successState.requesterPhone);
    const waUrl = cleanPhone
      ? buildDirectWaWebUrl(cleanPhone, msg)
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto p-0 rounded-2xl border border-[#C5A059]/40 bg-background shadow-2xl">
        {/* Cabeçalho Executivo CorpFlats */}
        <div className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] px-5 py-4 text-white border-b border-[#C5A059]/40">
          <DialogHeader className="text-left space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap pr-6">
              <CorpFlatsIcon className="w-8 h-8 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#E5C98B]">
                    Gestão de Pacotes Multi-Flat
                  </span>
                  {successState ? (
                    <Badge className="bg-[#C5A059] text-[#091E26] font-mono font-black text-[10.5px] hover:bg-[#C5A059]">
                      {successState.packageCode}
                    </Badge>
                  ) : targetPackageCode ? (
                    <Badge className="bg-[#C5A059] text-[#091E26] font-mono font-black text-[10.5px] hover:bg-[#C5A059]">
                      Unir ao {targetPackageCode}
                    </Badge>
                  ) : (
                    <Badge className="bg-[#C5A059]/20 text-[#E5C98B] border border-[#C5A059]/45 font-bold text-[10px] hover:bg-[#C5A059]/25">
                      Novo Pacote PKG-
                    </Badge>
                  )}
                </div>
                <DialogTitle className="text-base sm:text-lg font-extrabold text-white mt-0.5 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#E5C98B] shrink-0" />
                  <span>
                    {successState
                      ? successState.createdNewPackage
                        ? `Pacote ${successState.packageCode} criado com sucesso`
                        : `Reserva unida ao pacote ${successState.packageCode}`
                      : targetPackageCode
                        ? `Unir ao Pacote Existente (${targetPackageCode})`
                        : "Juntar Reservas em Pacote"}
                  </span>
                </DialogTitle>
              </div>
            </div>
            <DialogDescription className="text-xs text-slate-300">
              {successState
                ? "Todas as reservas agora compartilham um único Portal do Solicitante para cadastro de hóspedes e acompanhamento."
                : "Agrupe reservas ativas em um único código de pacote (PKG-) com Portal do Solicitante unificado."}
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* CONTEÚDO PRINCIPAL */}
        {successState ? (
          <div className="p-5 space-y-4" role="status" aria-live="polite">
            {/* Resumo de Sucesso */}
            <div className="rounded-2xl border border-[#C5A059]/45 bg-[#091E26] text-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#C5A059]/15 border border-[#C5A059]/50 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5 text-[#E5C98B]" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge className="bg-[#C5A059] text-[#091E26] font-mono font-black text-xs hover:bg-[#C5A059]">
                        {successState.packageCode}
                      </Badge>
                      <span className="text-xs font-bold text-emerald-300">
                        {successState.mergedReservationIds.length} flats vinculados
                      </span>
                    </div>
                    <div className="text-sm font-extrabold text-white mt-0.5">
                      Solicitante: {successState.requesterName}
                      {successState.requesterPhone ? ` • ${successState.requesterPhone}` : ""}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase tracking-wider text-slate-300 block font-bold">
                    Total Consolidado
                  </span>
                  <span className="text-base font-black text-[#E5C98B]">
                    {formatBrl(successState.totalAmount)}
                  </span>
                </div>
              </div>

              <div
                className={cn(
                  "rounded-xl px-3 py-2 text-xs font-semibold flex items-center gap-2 border",
                  successState.whatsappSent
                    ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-200"
                    : "bg-white/5 border-white/15 text-slate-200"
                )}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>
                  {successState.whatsappSent
                    ? "Link do Portal do Solicitante enviado automaticamente no WhatsApp via Z-API."
                    : "Envio automático não acionado — copie o link ou abra diretamente no WhatsApp abaixo."}
                </span>
              </div>
            </div>

            {/* Flats do Pacote */}
            <div className="rounded-2xl border border-border bg-[#F8FAFC] dark:bg-slate-900/50 p-3 space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F3D4C] dark:text-[#E5C98B] flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-[#C5A059]" />
                <span>Flats no Pacote ({successState.mergedItems.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-0.5">
                {successState.mergedItems.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-border bg-background p-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge className="bg-[#0F3D4C] text-white font-black text-[10px] px-1.5 py-0 hover:bg-[#0F3D4C]">
                          Flat {item.flatNumber || "—"}
                        </Badge>
                        <span className="font-mono text-[10.5px] font-bold text-muted-foreground">
                          {item.code}
                        </span>
                      </div>
                      <div className="font-bold text-foreground truncate mt-0.5">
                        {item.guestName || "Hóspede a definir"}
                      </div>
                      <div className="text-[10.5px] text-muted-foreground">
                        {formatDateBrShort(item.checkinDate)} → {formatDateBrShort(item.checkoutDate)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-black text-[#0F3D4C] dark:text-[#E5C98B]">
                      {formatBrl(item.totalAmount)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Ações Pós-União */}
            <div className="rounded-2xl border border-[#C5A059]/40 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/60 p-3.5 space-y-2.5">
              <div className="text-[11px] font-mono text-muted-foreground bg-background border border-border rounded-xl px-3 py-2 truncate">
                {successState.requesterPortalUrl}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  type="button"
                  onClick={handleCopyPortalLink}
                  className="h-10 rounded-xl font-extrabold text-xs bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/40 gap-1.5 cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <Copy className="w-4 h-4 text-[#E5C98B]" />
                  )}
                  <span>
                    {copiedLink ? "Link Copiado!" : "Copiar Link do Portal do Solicitante"}
                  </span>
                </Button>

                <Button
                  type="button"
                  onClick={handleOpenWhatsAppShare}
                  className="h-10 rounded-xl font-extrabold text-xs bg-[#008069] hover:bg-[#006b58] text-white gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Abrir no WhatsApp</span>
                </Button>
              </div>
            </div>

            <DialogFooter className="flex flex-row items-center justify-between gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  window.open(successState.requesterPortalUrl, "_blank", "noopener,noreferrer")
                }
                className="h-9 rounded-xl text-xs font-bold border-[#0F3D4C]/35 text-[#0F3D4C] dark:text-[#E5C98B] gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir Portal</span>
              </Button>
              <Button
                type="button"
                onClick={() => onOpenChange(false)}
                className="h-9 px-5 rounded-xl text-xs font-extrabold bg-[#0F3D4C] hover:bg-[#091E26] text-white cursor-pointer"
              >
                Concluir / Fechar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            {/* Alerta de Conflito: 2 Pacotes Distintos Selecionados */}
            {hasPackageConflict && (
              <div className="rounded-2xl border-2 border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 p-3.5 flex items-start gap-2.5 text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-extrabold text-rose-900 dark:text-rose-200">
                    Conflito: reservas de {selectedPackageCodes.length} pacotes diferentes selecionadas (
                    {selectedPackageCodes.join(" e ")})
                  </div>
                  <p className="text-rose-800 dark:text-rose-300 leading-relaxed">
                    Não é permitido unir dois pacotes distintos diretamente. Remova um dos pacotes da lista
                    abaixo (ou desvincule o flat desejado antes) para manter apenas 1 pacote destino.
                  </p>
                </div>
              </div>
            )}

            {/* 1. RESERVAS SELECIONADAS / PACOTE DESTINO */}
            <div className="rounded-2xl border border-[#C5A059]/45 bg-[#F8FAFC] dark:bg-slate-900/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B]" />
                  <span className="text-xs font-extrabold text-[#091E26] dark:text-white">
                    Reservas incluídas ({effectiveIncludedList.length})
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground font-semibold">Total somado:</span>
                  <span className="font-black text-[#0F3D4C] dark:text-[#E5C98B]">
                    {formatBrl(totalCombinedAmount)}
                  </span>
                </div>
              </div>

              {effectiveIncludedList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-background p-4 text-center text-xs text-muted-foreground">
                  Nenhuma reserva selecionada ainda. Use a busca abaixo para incluir pelo menos 2 reservas ativas.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                  {effectiveIncludedList.map(({ res, isImplicitSibling }) => {
                    const isExistingInTarget =
                      Boolean(targetPackageCode) && res.packageCode === targetPackageCode;
                    return (
                      <div
                        key={res.id}
                        className={cn(
                          "rounded-xl border p-2.5 flex items-center justify-between gap-2 text-xs bg-background",
                          isExistingInTarget
                            ? "border-[#C5A059]/55 bg-[#0F3D4C]/[0.03] dark:bg-[#091E26]/40"
                            : "border-border"
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge className="bg-[#0F3D4C] text-white font-black text-[10px] px-1.5 py-0 hover:bg-[#0F3D4C]">
                              Flat {res.flatNumber || "—"}
                            </Badge>
                            <span className="font-mono font-bold text-[11px] text-foreground">
                              {res.code}
                            </span>
                            {res.packageCode && (
                              <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 font-mono font-bold text-[9.5px] px-1.5 py-0 hover:bg-[#091E26]">
                                {res.packageCode}
                                {isImplicitSibling ? " • irmã ativa" : ""}
                              </Badge>
                            )}
                            {!res.packageCode && targetPackageCode && (
                              <Badge
                                variant="outline"
                                className="border-emerald-500/50 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 text-[9.5px] font-bold px-1.5 py-0"
                              >
                                + Será anexada
                              </Badge>
                            )}
                            <span className="text-[10.5px] text-muted-foreground">
                              {formatChannelLabel(res.channel)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap text-[11px]">
                            <span className="font-bold text-foreground truncate">
                              {res.guestName || "Hóspede a definir"}
                            </span>
                            {res.requesterName &&
                              stripAccentsLower(res.requesterName) !==
                                stripAccentsLower(res.guestName) && (
                                <span className="text-muted-foreground truncate">
                                  (Sol.: {res.requesterName})
                                </span>
                              )}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground flex items-center gap-1.5">
                            <CalendarDays className="w-3 h-3 shrink-0" />
                            <span>
                              {formatDateBrShort(res.checkinDate)} →{" "}
                              {formatDateBrShort(res.checkoutDate)} ({res.nights}n)
                            </span>
                            <span>•</span>
                            <span className="font-bold text-foreground">
                              {formatBrl(res.totalAmount)}
                            </span>
                          </div>
                        </div>

                        {!isImplicitSibling && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleRemoveReservation(res)}
                            className="h-7 w-7 rounded-lg text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 cursor-pointer"
                            title={
                              res.packageCode
                                ? `Remover pacote ${res.packageCode} da seleção`
                                : `Remover ${res.code} da seleção`
                            }
                          >
                            <X className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!hasPackageConflict && targetPackageCode && newStandaloneCount < 1 && (
                <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-800 rounded-xl px-3 py-2">
                  Selecione pelo menos 1 reserva avulsa nas sugestões ou na busca abaixo para anexar ao pacote{" "}
                  <strong className="font-mono">{targetPackageCode}</strong>.
                </div>
              )}

              {!hasPackageConflict && !targetPackageCode && effectiveIncludedList.length < 2 && (
                <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-800 rounded-xl px-3 py-2">
                  Selecione pelo menos <strong>2 reservas ativas</strong> para formar um pacote.
                </div>
              )}
            </div>

            {/* 2. SUGESTÕES INTELIGENTES DO MESMO SOLICITANTE / HÓSPEDE */}
            {smartSuggestions.length > 0 && (
              <div className="rounded-2xl border border-emerald-500/35 bg-emerald-50/40 dark:bg-emerald-950/15 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Sugestões do mesmo solicitante / hóspede ({smartSuggestions.length})</span>
                  </div>
                  <span className="text-[10.5px] text-emerald-700 dark:text-emerald-300 font-semibold">
                    1 clique para incluir
                  </span>
                </div>

                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {smartSuggestions.map(({ res, reasons }) => {
                    const siblingCount = res.packageCode
                      ? packageCounts.get(res.packageCode) || 1
                      : 0;
                    const wouldConflict =
                      Boolean(targetPackageCode) &&
                      Boolean(res.packageCode) &&
                      res.packageCode !== targetPackageCode;
                    return (
                      <div
                        key={res.id}
                        className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/60 bg-background p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge className="bg-[#0F3D4C] text-white font-black text-[10px] px-1.5 py-0 hover:bg-[#0F3D4C]">
                              Flat {res.flatNumber || "—"}
                            </Badge>
                            <span className="font-mono font-bold text-[11px]">{res.code}</span>
                            {res.packageCode && (
                              <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/50 font-mono font-bold text-[9.5px] px-1.5 py-0 hover:bg-[#091E26]">
                                {res.packageCode} ({siblingCount} flats)
                              </Badge>
                            )}
                            {reasons.slice(0, 2).map((reason) => (
                              <Badge
                                key={reason}
                                variant="outline"
                                className="text-[9.5px] font-bold px-1.5 py-0 border-emerald-400/70 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30"
                              >
                                {reason}
                              </Badge>
                            ))}
                          </div>
                          <div className="text-[11px] font-semibold text-foreground truncate">
                            {res.guestName || "Hóspede a definir"}
                            {res.companyName ? ` • ${res.companyName}` : ""}
                          </div>
                          <div className="text-[10.5px] text-muted-foreground">
                            {formatDateBrShort(res.checkinDate)} →{" "}
                            {formatDateBrShort(res.checkoutDate)} • {formatBrl(res.totalAmount)}
                          </div>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant={wouldConflict ? "outline" : "default"}
                          onClick={() => handleAddReservation(res)}
                          className={cn(
                            "h-8 px-2.5 rounded-xl text-[11px] font-bold gap-1 shrink-0 cursor-pointer",
                            wouldConflict
                              ? "border-rose-300 text-rose-700 dark:text-rose-300"
                              : "bg-[#0F3D4C] hover:bg-[#091E26] text-white"
                          )}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{res.packageCode ? "Unir a este PKG" : "Incluir"}</span>
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. BUSCA LIVRE DE RESERVAS ATIVAS */}
            <div className="space-y-2">
              <Label
                htmlFor="pkg-merge-search"
                className="text-xs font-extrabold text-[#091E26] dark:text-slate-100 flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5 text-[#0F3D4C] dark:text-[#E5C98B]" />
                <span>Buscar outra reserva ativa (mesmo se o nome estiver diferente)</span>
              </Label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  id="pkg-merge-search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Digite código RES-/PKG-, número do flat, nome do hóspede/solicitante, telefone ou empresa..."
                  className="pl-9 h-9 text-xs rounded-xl border-border focus-visible:ring-[#0F3D4C]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    aria-label="Limpar busca"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {searchQuery.trim().length > 0 && (
                <div className="rounded-2xl border border-border bg-card p-2 space-y-1.5 max-h-48 overflow-y-auto">
                  {searchResults.length === 0 ? (
                    <div className="py-4 text-center text-xs text-muted-foreground">
                      Nenhuma reserva ativa encontrada para &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  ) : (
                    searchResults.map((res) => {
                      const isIncluded = effectiveIncludedIdSet.has(res.id);
                      const siblingCount = res.packageCode
                        ? packageCounts.get(res.packageCode) || 1
                        : 0;
                      return (
                        <div
                          key={res.id}
                          className="rounded-xl border border-border/70 p-2 flex items-center justify-between gap-2 text-xs hover:bg-muted/40 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge className="bg-[#0F3D4C] text-white font-black text-[10px] px-1.5 py-0 hover:bg-[#0F3D4C]">
                                Flat {res.flatNumber || "—"}
                              </Badge>
                              <span className="font-mono font-bold text-[11px]">{res.code}</span>
                              {res.packageCode && (
                                <Badge className="bg-[#091E26] text-[#E5C98B] border border-[#C5A059]/45 font-mono text-[9.5px] px-1.5 py-0 hover:bg-[#091E26]">
                                  {res.packageCode} ({siblingCount})
                                </Badge>
                              )}
                              <span className="text-[10.5px] text-muted-foreground">
                                {formatDateBrShort(res.checkinDate)} →{" "}
                                {formatDateBrShort(res.checkoutDate)}
                              </span>
                            </div>
                            <div className="text-[11px] font-semibold text-foreground truncate mt-0.5">
                              {res.guestName || "Hóspede a definir"}
                              {res.guestPhone ? ` • ${res.guestPhone}` : ""}
                              {res.companyName ? ` • ${res.companyName}` : ""}
                            </div>
                          </div>

                          {isIncluded ? (
                            <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 text-[10.5px] font-bold shrink-0">
                              <Check className="w-3 h-3 mr-1" />
                              Incluída
                            </Badge>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleAddReservation(res)}
                              className="h-7 px-2.5 rounded-lg text-[11px] font-bold border-[#0F3D4C]/40 text-[#0F3D4C] dark:text-[#E5C98B] hover:bg-[#0F3D4C] hover:text-white gap-1 shrink-0 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Incluir</span>
                            </Button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* 4. CONFIRMAÇÃO DO SOLICITANTE DO PACOTE */}
            <div className="rounded-2xl border border-border bg-card p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#091E26] dark:text-white">
                  <User className="w-4 h-4 text-[#C5A059]" />
                  <span>Solicitante Responsável pelo Pacote</span>
                </div>
                {resolvedCompanyName && (
                  <Badge
                    variant="outline"
                    className="text-[10px] font-bold border-[#C5A059]/50 text-[#0F3D4C] dark:text-[#E5C98B] gap-1"
                  >
                    <Building2 className="w-3 h-3" />
                    {resolvedCompanyName}
                  </Badge>
                )}
              </div>

              {requesterCandidates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold text-muted-foreground">
                    Usar contato de:
                  </span>
                  {requesterCandidates.slice(0, 5).map((cand) => {
                    const isActive =
                      stripAccentsLower(requesterName) === stripAccentsLower(cand.name) &&
                      getPhoneTail8(requesterPhone) === getPhoneTail8(cand.phone);
                    return (
                      <button
                        key={cand.key}
                        type="button"
                        onClick={() => {
                          setRequesterManuallyEdited(true);
                          setRequesterName(cand.name);
                          setRequesterPhone(cand.phone);
                          if (cand.email) setRequesterEmail(cand.email);
                        }}
                        className={cn(
                          "px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer",
                          isActive
                            ? "bg-[#0F3D4C] text-white border-[#C5A059]"
                            : "bg-[#F8FAFC] dark:bg-slate-900 text-[#1E293B] dark:text-slate-200 border-border hover:border-[#0F3D4C]"
                        )}
                      >
                        {cand.name || cand.phone}
                        {cand.name && cand.phone ? ` • ${cand.phone}` : ""}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <Label htmlFor="pkg-req-name" className="text-[11px] font-bold flex items-center gap-1">
                    <User className="w-3 h-3 text-muted-foreground" />
                    Nome do Solicitante
                  </Label>
                  <Input
                    id="pkg-req-name"
                    value={requesterName}
                    onChange={(e) => {
                      setRequesterManuallyEdited(true);
                      setRequesterName(e.target.value);
                    }}
                    placeholder="Ex.: Maria Oliveira"
                    className="h-9 text-xs rounded-xl"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="pkg-req-phone" className="text-[11px] font-bold flex items-center gap-1">
                    <Phone className="w-3 h-3 text-muted-foreground" />
                    WhatsApp
                  </Label>
                  <Input
                    id="pkg-req-phone"
                    value={requesterPhone}
                    onChange={(e) => {
                      setRequesterManuallyEdited(true);
                      setRequesterPhone(formatSmartPhone(e.target.value));
                    }}
                    placeholder="(22) 99999-9999"
                    className="h-9 text-xs rounded-xl"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="pkg-req-email" className="text-[11px] font-bold flex items-center gap-1">
                    <Mail className="w-3 h-3 text-muted-foreground" />
                    E-mail (opcional)
                  </Label>
                  <Input
                    id="pkg-req-email"
                    type="email"
                    value={requesterEmail}
                    onChange={(e) => {
                      setRequesterManuallyEdited(true);
                      setRequesterEmail(e.target.value);
                    }}
                    placeholder="solicitante@empresa.com"
                    className="h-9 text-xs rounded-xl"
                  />
                </div>
              </div>
            </div>

            {/* 5. BANNER DE SEGURANÇA DOS DADOS */}
            <div className="rounded-2xl border border-[#C5A059]/45 bg-[#0F3D4C]/[0.05] dark:bg-[#091E26]/70 px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
              <ShieldCheck className="w-4 h-4 text-[#0F3D4C] dark:text-[#E5C98B] shrink-0" />
              <span className="font-semibold text-[#1E293B] dark:text-slate-200">
                Valores, status de pagamento e hóspedes já preenchidos em cada reserva serão mantidos intactos.
              </span>
            </div>

            {/* 6. OPÇÃO DE ENVIO WHATSAPP (DESMARCADA POR PADRÃO) */}
            <label
              htmlFor="pkg-merge-send-wa"
              className="rounded-2xl border border-border bg-card px-3.5 py-3 flex items-start gap-3 cursor-pointer hover:border-[#0F3D4C]/40 transition-colors"
            >
              <Checkbox
                id="pkg-merge-send-wa"
                checked={sendWhatsApp}
                onCheckedChange={(checked) => setSendWhatsApp(Boolean(checked))}
                className="mt-0.5"
              />
              <div className="space-y-0.5 text-xs">
                <div className="font-bold text-foreground">
                  Enviar link do Portal do Solicitante no WhatsApp agora
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Desmarcado por padrão. Se preferir, você poderá copiar o link ou enviar manualmente após confirmar.
                </div>
              </div>
            </label>

            {errorMessage && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <DialogFooter className="flex flex-row items-center justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => onOpenChange(false)}
                className="h-10 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={!canSubmit}
                onClick={handleSubmitMerge}
                className="h-10 px-5 rounded-xl text-xs font-extrabold bg-[#0F3D4C] hover:bg-[#091E26] text-white border border-[#C5A059]/45 gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Layers className="w-4 h-4 text-[#E5C98B]" />
                )}
                <span>
                  {submitting
                    ? "Vinculando reservas..."
                    : targetPackageCode
                      ? `Unir ao Pacote ${targetPackageCode}`
                      : `Criar Pacote (${effectiveIncludedList.length} flats)`}
                </span>
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
