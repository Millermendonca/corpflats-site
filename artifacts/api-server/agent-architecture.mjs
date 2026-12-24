/**
 * Runtime ESM compilado de `src/agent/` (Constituição Arquitetural AGENTS.md)
 * Contém:
 * - Contratos e validação de Retorno Instrucional (`AgentToolResponse` / `instrucao_para_ia`)
 * - Middleware Pré-LLM (`injectSessionContext`, `buildContextoSessaoJson`)
 * - Roteador de Estado (`COMERCIAL_VENDAS`, `PRE_CHECKIN`, `IN_STAY_CONCIERGE`) e Prompts Modulares
 * - Serviço de Transbordo Inteligente (`notifyAdminWhatsApp`)
 * - Catálogo Completo de Tools Semânticas:
 *   1. `consultar_disponibilidade`
 *   2. `calcular_orcamento`
 *   3. `gerar_link_reserva`
 *   4. `consultar_detalhes_reserva`
 *   5. `atualizar_dados_hospede`
 *   6. `solicitar_early_checkin`
 *   7. `solicitar_late_checkout`
 *   8. `alterar_datas_reserva`
 *   9. `estender_estadia`
 *  10. `solicitar_limpeza_extra`
 *  11. `abrir_chamado_manutencao`
 *  12. `gerenciar_nota_fiscal_nfse`
 *  13. `notificar_administrador`
 */

import {
  triggerImmediateWhatsApp,
  generateStaticPixPayload,
  formatReservationChannelLabel,
  resolveReservationGuestCount,
  resolveReservationBedConfigLabel,
  computeCardAmountFromPix,
  resolveReservationCardPricing,
  sendZapiMessage,
  sendZapiDocument,
  appendMessageToConversation,
  checkZapiPhoneExists,
  dispatchCatchUpGuestRulerMessages,
  scheduleUpcomingReservationTriggers,
  hasPdfAlreadyBeenSentOrInFlight,
  evaluateSelfCheckinEligibility,
  evaluateFlatCheckinReadiness,
} from './zapi-service.mjs';
import { validateGuestEmailAddress, updateGuestEmailAndResendRecentPending } from './mail-service.mjs';
import { resolveReservationFiscalValue } from './chat-service.mjs';
import { buildSofiaPowerOutageContext } from './power-outage-service.mjs';
import { syncBreakfastOrdersForRoomMove } from './room-move-service.mjs';
import { WbpPricingManager, calculateSebraeRate, STANDARD_SEBRAE_SEASONALITY_FACTORS } from './wbp/pricing.mjs';
import { evaluateStayPlanStopSell } from './wbp/ari-sync.mjs';
import {
  generatePackageCode,
  computePackageSummary,
  syncPackagePixAndPaymentLinks,
  cancelSinglePackageFlat,
  getPackageReservations,
  isPackageItemActive,
  isReservationSettledInPackage,
  ensureRequesterPortalToken,
  verifyWhatsAppPhoneActive,
  updateGuestPhoneAndResendInstructions,
} from './package-reservations-service.mjs';
import {
  PROPERTY_STANDARD_AMENITIES,
  buildPublicFlatProfile,
  normalizeFlatRequirements,
  findAvailableFlatsWithRequirements,
  resolveCrmFixedTariffForContact,
  computeDynamicPreReservationHold,
  getReservationAssistantConfig,
  isFullPersonName,
  resolveKnownFullNameForPhone,
} from './reservation-assistant-service.mjs';

function round2Local(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D+/g, '');
}

function phonesMatch(phoneA, phoneB) {
  const a = normalizePhoneDigits(phoneA);
  const b = normalizePhoneDigits(phoneB);
  if (!a || !b || a.length < 8 || b.length < 8) return false;
  return a.endsWith(b.slice(-8)) || b.endsWith(a.slice(-8));
}

function isPlaceholderGuestName(nm) {
  const s = String(nm || '').trim();
  return !s || /a definir|informar depois|pendente|^h[oó]spede\s*\d*$/i.test(s);
}

const ENDED_RESERVATION_STATUSES = new Set([
  'cancelada',
  'cancelado',
  'cancelled',
  'expirada',
  'expired',
  'no_show',
  'concluida',
  'concluída',
  'checked_out',
  'checkout',
  'checkout_concluido',
  'completed',
  'finalizada',
  'encerrada',
]);

export function isReservationActiveOrFuture(r, todayIso = '', nowMs = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0)) {
  if (!r || typeof r !== 'object') return false;
  const refToday = String(todayIso || getBrasiliaIsoAndDate(new Date(nowMs)).todayStr).slice(0, 10);
  if (r.isRoomMoveHistoricalSegment && String(r.checkoutDate || '').slice(0, 10) <= refToday) return false;
  const st = String(r.status || '').toLowerCase().trim();
  if (ENDED_RESERVATION_STATUSES.has(st)) return false;
  if (
    r.checkoutCompleted ||
    r.checkoutDone ||
    r.checkedOut ||
    r.checkoutConfirmed ||
    r.earlyCheckout ||
    r.actualCheckoutAt ||
    r.checkedOutAt
  ) {
    return false;
  }
  const co = String(r.checkoutDate || '').slice(0, 10);
  if (co && refToday && co < refToday) return false;
  const paySt = String(r.paymentStatus || '').toLowerCase().trim();
  const isPaidIt = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(paySt);
  const holdExp = r.expiresAt || r.holdExpiresAt;
  if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && !isPaidIt && holdExp) {
    const expMs = new Date(holdExp).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) return false;
  }
  return true;
}

function normalizeGuestFullNameForLookup(raw) {
  const CONN = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
  const toks = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => Boolean(t) && !CONN.has(t));
  if (toks.length < 2) return '';
  const joined = toks.join(' ');
  return joined.length >= 5 ? joined : '';
}

function findGuestRecordInDb(db, rawPhone = '', candidateNames = []) {
  const guests = Array.isArray(db?.guests) ? db.guests : [];
  if (guests.length === 0) return null;
  const cleanDigits = normalizePhoneDigits(rawPhone);
  if (cleanDigits && cleanDigits.length >= 8) {
    const byPhone = guests.find((g) => {
      if (!g) return false;
      const cands = [g.phone, g.whatsapp, g.phoneNumber, g.whatsappPhone];
      return cands.some((p) => phonesMatch(p, cleanDigits));
    });
    if (byPhone) return byPhone;
  }
  const namesArr = Array.isArray(candidateNames) ? candidateNames : [candidateNames];
  for (const rawName of namesArr) {
    if (!rawName || isPlaceholderGuestName(rawName)) continue;
    const normTarget = normalizeGuestFullNameForLookup(rawName);
    if (!normTarget) continue;
    const matches = guests.filter((g) => {
      if (!g) return false;
      const gNorm = normalizeGuestFullNameForLookup(g.fullName || g.name || '');
      return Boolean(gNorm && gNorm === normTarget);
    });
    if (matches.length === 1) return matches[0];
  }
  return null;
}

export function evaluateReservationFinancialPrivacy(sourceRes, senderPhone, guestContext = null) {
  if (!sourceRes) {
    return {
      isSenderRequester: false,
      isCompanionSender: false,
      matchedCompanionIdx: -1,
      matchedCompanionGuestNumber: 1,
      isSeparateRequester: false,
      ocultarFinanceiro: false,
    };
  }
  const cleanPhone = normalizePhoneDigits(senderPhone);
  const reqPhoneCandidate =
    sourceRes.requesterInfo?.whatsapp ||
    sourceRes.requesterInfo?.phone ||
    sourceRes.requesterPhone ||
    '';
  const matchesReqPhone = Boolean(cleanPhone && phonesMatch(reqPhoneCandidate, cleanPhone));
  const matchesMainGuestPhone = Boolean(
    cleanPhone &&
      (phonesMatch(sourceRes.whatsappPhone || sourceRes.guestPhone || sourceRes.phone, cleanPhone) ||
        phonesMatch(sourceRes.guestPhone || sourceRes.phone, cleanPhone) ||
        (Array.isArray(sourceRes.guests) &&
          sourceRes.guests[0] &&
          phonesMatch(sourceRes.guests[0]?.whatsappPhone || sourceRes.guests[0]?.phone || sourceRes.guests[0]?.whatsapp, cleanPhone)))
  );

  const matchedCompanionIdx = Array.isArray(sourceRes.guests)
    ? sourceRes.guests.findIndex(
        (g, idx) =>
          (idx >= 1 || Number(g?.index) >= 2 || g?.isMain === false) &&
          phonesMatch(g?.whatsappPhone || g?.phone || g?.whatsapp, cleanPhone)
      )
    : -1;

  const isCompanionSender = matchedCompanionIdx >= 0 && !matchesReqPhone && !matchesMainGuestPhone;
  const compObj = isCompanionSender ? sourceRes.guests[matchedCompanionIdx] : null;
  const matchedCompanionGuestNumber = isCompanionSender
    ? (Number(compObj?.index) >= 2 ? Number(compObj.index) : Math.max(2, matchedCompanionIdx + 1))
    : 1;

  const isExplicitPrivacyHidden = Boolean(sourceRes.hideFinancialForGuest || sourceRes.nfHideFromGuest);
  const isDistinctRequesterPhone = Boolean(
    matchesReqPhone &&
      (!matchesMainGuestPhone || !isExplicitPrivacyHidden)
  );
  const isSenderRequester = Boolean(
    isDistinctRequesterPhone ||
      (sourceRes.requesterIsGuest1 && !isExplicitPrivacyHidden && !isCompanionSender && matchesMainGuestPhone)
  );

  const isB2bRes =
    String(sourceRes.channel || '').toLowerCase().includes('b2b') ||
    Boolean(sourceRes.agencyId || sourceRes.b2bReservationNumber);

  const isSeparateRequester = Boolean(
    isB2bRes ||
      (sourceRes.requesterType && sourceRes.requesterType !== 'guest' && !sourceRes.requesterIsGuest1) ||
      (reqPhoneCandidate && !phonesMatch(reqPhoneCandidate, sourceRes.guestPhone || sourceRes.phone || '')) ||
      ((sourceRes.packageId || sourceRes.packageCode) && !sourceRes.requesterIsGuest1) ||
      guestContext?.hideFinancialForGuest
  );

  const ocultarFinanceiro = Boolean(
    isCompanionSender || ((isExplicitPrivacyHidden || isSeparateRequester) && !isSenderRequester)
  );

  return {
    isSenderRequester,
    isCompanionSender,
    matchedCompanionIdx,
    matchedCompanionGuestNumber,
    isSeparateRequester,
    ocultarFinanceiro,
  };
}

function getBrasiliaIsoAndDate(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }
    const todayStr = `${map.year}-${map.month}-${map.day}`;
    const timeStr = `${map.hour}:${map.minute}:${map.second}`;
    return {
      isoNow: `${todayStr}T${timeStr}-03:00`,
      todayStr,
      timeStr: `${map.hour}:${map.minute}`,
    };
  } catch {
    const iso = now.toISOString();
    return {
      isoNow: iso,
      todayStr: iso.slice(0, 10),
      timeStr: iso.slice(11, 16),
    };
  }
}

export function injectSessionContext(params = {}) {
  const simOffset = Number(globalThis.__simulatedTimeOffsetMs || 0);
  const { db, phone, now = new Date(Date.now() + simOffset), guestContext, runtime } = params;
  const cleanPhone = normalizePhoneDigits(phone);
  const { isoNow, todayStr } = getBrasiliaIsoAndDate(now);

  const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
  const guests = Array.isArray(db?.guests) ? db.guests : [];

  const isDevSender = cleanPhone && cleanPhone.endsWith('998505276');
  const nowMs = now instanceof Date ? now.getTime() : Date.now() + simOffset;

  const matchingReservations = reservations
    .filter((r) => {
      if (!r) return false;
      const st = String(r.status || '').toLowerCase().trim();
      if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show'].includes(st)) return false;
      if (r.isRoomMoveHistoricalSegment && String(r.checkoutDate || '').slice(0, 10) <= todayStr) {
        return false;
      }
      const paySt = String(r.paymentStatus || '').toLowerCase().trim();
      const isPaid = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(paySt);
      const holdExp = r.expiresAt || r.holdExpiresAt;
      if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && !isPaid && holdExp) {
        const expMs = new Date(holdExp).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) return false;
      }
      const matchesCompanion =
        Array.isArray(r.guests) &&
        r.guests.some((g) => phonesMatch(g?.whatsappPhone || g?.phone || g?.whatsapp, cleanPhone));
      return (
        phonesMatch(r.guestPhone || r.phone, cleanPhone) ||
        phonesMatch(r.whatsappPhone, cleanPhone) ||
        phonesMatch(r.emailCorrectionRequest?.phone, cleanPhone) ||
        phonesMatch(r.requesterInfo?.phone || r.requesterInfo?.whatsapp || r.requesterPhone, cleanPhone) ||
        matchesCompanion
      );
    })
    .sort((a, b) => {
      const scoreMatch = (r) => {
        let s = 0;
        if (phonesMatch(r.whatsappPhone || r.guestPhone || r.phone, cleanPhone) || phonesMatch(r.guestPhone || r.phone, cleanPhone)) s += 10;
        if (Array.isArray(r.guests) && r.guests.some((g) => phonesMatch(g?.whatsappPhone || g?.phone || g?.whatsapp, cleanPhone))) s += 8;
        if (r.emailCorrectionRequest?.status === 'awaiting_reply' || r.guestEmailInvalid) s += 6;
        if (r.requesterIsGuest1) s += 4;
        if (r.isPackagePrimary) s += 2;
        return s;
      };
      const diffScore = scoreMatch(b) - scoreMatch(a);
      if (diffScore !== 0) return diffScore;
      const idxA = Number(a?.packageIndex) || 999;
      const idxB = Number(b?.packageIndex) || 999;
      if (idxA !== idxB) return idxA - idxB;
      return 0;
    });

  const activeRes = matchingReservations.find((r) => {
    const ci = String(r.checkinDate || '').slice(0, 10);
    const co = String(r.checkoutDate || '').slice(0, 10);
    const st = String(r.status || '').toLowerCase().trim();
    const completed = Boolean(
      r.checkoutCompleted ||
        r.checkoutDone ||
        r.checkedOut ||
        r.checkoutConfirmed ||
        r.earlyCheckout ||
        r.actualCheckoutAt ||
        r.checkedOutAt ||
        ENDED_RESERVATION_STATUSES.has(st) ||
        guestContext?.isCheckoutCompleted
    );
    return !completed && ci <= todayStr && co >= todayStr;
  });

  let futureRes = null;
  if (!activeRes) {
    const futureCandidates = matchingReservations
      .filter((r) => String(r.checkinDate || '').slice(0, 10) > todayStr && isReservationActiveOrFuture(r, todayStr, nowMs))
      .sort((a, b) => {
        const cmp = String(a.checkinDate || '').localeCompare(String(b.checkinDate || ''));
        if (cmp !== 0) return cmp;
        const idxA = Number(a?.packageIndex) || 999;
        const idxB = Number(b?.packageIndex) || 999;
        return idxA - idxB;
      });
    if (futureCandidates.length > 0) {
      futureRes = futureCandidates[0];
    }
  }

  let pastRes = null;
  if (!activeRes && !futureRes && !isDevSender) {
    const pastCandidates = matchingReservations
      .filter((r) => {
        const co = String(r.checkoutDate || '').slice(0, 10);
        const st = String(r.status || '').toLowerCase().trim();
        return (
          co < todayStr ||
          r.checkoutCompleted ||
          r.checkoutDone ||
          r.checkedOut ||
          r.checkoutConfirmed ||
          ENDED_RESERVATION_STATUSES.has(st)
        );
      })
      .sort((a, b) => String(b.checkoutDate || '').localeCompare(String(a.checkoutDate || '')));
    if (pastCandidates.length > 0) {
      pastRes = pastCandidates[0];
    }
  }

  const chosenRes = activeRes || futureRes || pastRes || null;

  let estado_atual = 'COMERCIAL_VENDAS';
  let modo_roteamento = 'MODO_COMERCIAL_LEAD';
  let perfil_remetente = 'LEAD_DESCONHECIDO';

  if (activeRes) {
    estado_atual = 'IN_STAY_CONCIERGE';
    modo_roteamento = 'MODO_CONCIERGE_INSTAY';
    perfil_remetente = 'HOSPEDE_ATIVO';
  } else if (futureRes) {
    estado_atual = 'PRE_CHECKIN';
    modo_roteamento = 'MODO_PRE_CHECKIN';
    perfil_remetente = 'HOSPEDE_ATIVO';
  } else if (pastRes || guestContext?.isCheckoutCompleted) {
    estado_atual = 'POS_CHECKOUT';
    modo_roteamento = 'MODO_POS_CHECKOUT';
    perfil_remetente = 'EX_HOSPEDE_POS_CHECKOUT';
  } else if (guestContext?.hasReservation && !guestContext?.isCheckoutCompleted) {
    if (guestContext.stayStatus === 'reserva_futura') {
      estado_atual = 'PRE_CHECKIN';
      modo_roteamento = 'MODO_PRE_CHECKIN';
      perfil_remetente = 'HOSPEDE_ATIVO';
    } else if (
      guestContext.stayStatus === 'em_estadia' ||
      guestContext.stayStatus === 'checkout_hoje' ||
      guestContext.stayStatus === 'checkin_hoje'
    ) {
      estado_atual = 'IN_STAY_CONCIERGE';
      modo_roteamento = 'MODO_CONCIERGE_INSTAY';
      perfil_remetente = 'HOSPEDE_ATIVO';
    }
  }

  const matchedGuest = findGuestRecordInDb(db, cleanPhone, [
    guestContext?.guestName,
    runtime?.conversation?.name,
    chosenRes?.guestName,
  ]);
  const sourceRes = chosenRes || (guestContext?.hasReservation ? guestContext.reservation : null);
  const isPastOrCompletedSourceRes = Boolean(
    estado_atual === 'POS_CHECKOUT' ||
    (!activeRes && !futureRes && (pastRes || guestContext?.isCheckoutCompleted)) ||
    (sourceRes && !isReservationActiveOrFuture(sourceRes, todayStr, nowMs))
  );

  const privacyEval = evaluateReservationFinancialPrivacy(sourceRes, cleanPhone, guestContext);
  const {
    isSenderRequester,
    isCompanionSender,
    matchedCompanionIdx,
    matchedCompanionGuestNumber,
    ocultarFinanceiro,
  } = privacyEval;

  const companionObj =
    isCompanionSender && sourceRes && Array.isArray(sourceRes.guests)
      ? sourceRes.guests[matchedCompanionIdx]
      : null;
  const companionRealName =
    companionObj?.name && !isPlaceholderGuestName(companionObj.name)
      ? String(companionObj.name).trim()
      : '';
  const rawChosenGuestName = String(chosenRes?.guestName || '').trim();
  const isChosenPendingName = isPlaceholderGuestName(rawChosenGuestName);
  const requesterExplicitName =
    isSenderRequester && (isChosenPendingName || !phonesMatch(sourceRes?.guestPhone || sourceRes?.phone, cleanPhone))
      ? String(sourceRes?.requesterInfo?.name || sourceRes?.requesterName || '').trim()
      : '';
  const knownPhoneIdentity = resolveKnownFullNameForPhone(db, cleanPhone, [
    companionRealName,
    requesterExplicitName,
    !isChosenPendingName ? rawChosenGuestName : '',
    matchedGuest?.fullName,
    matchedGuest?.name,
    guestContext?.guestName,
  ]);
  const guestName =
    (companionRealName && isFullPersonName(companionRealName) ? companionRealName : '') ||
    (requesterExplicitName && isFullPersonName(requesterExplicitName) ? requesterExplicitName : '') ||
    (!isChosenPendingName && isFullPersonName(rawChosenGuestName) ? rawChosenGuestName : '') ||
    (knownPhoneIdentity.hasFullName ? knownPhoneIdentity.fullName : '') ||
    companionRealName ||
    requesterExplicitName ||
    (!isChosenPendingName ? rawChosenGuestName : '') ||
    matchedGuest?.fullName ||
    matchedGuest?.name ||
    guestContext?.guestName ||
    undefined;

  const dadosHospede = guestName
    ? {
        id: String(matchedGuest?.id || chosenRes?.guestId || `usr_${cleanPhone.slice(-6) || 'guest'}`),
        nome: String(guestName),
        telefone: cleanPhone ? `+${cleanPhone}` : String(phone || ''),
        nome_completo_conhecido: Boolean(knownPhoneIdentity.hasFullName || isFullPersonName(guestName)),
      }
    : undefined;

  let reservaSessao;

  if (sourceRes) {
    const flatNum = String(sourceRes.flatNumber || guestContext?.flatNumber || 'S/N');
    const resCode = String(
      sourceRes.code ||
        sourceRes.reservationCode ||
        guestContext?.reservationCode ||
        (sourceRes.id != null ? `RES-${flatNum}-${String(sourceRes.id).padStart(4, '0')}` : `RES-${flatNum}`)
    );
    const checkinDate = String(sourceRes.checkinDate || '').slice(0, 10);
    const checkoutDate = String(sourceRes.checkoutDate || '').slice(0, 10);
    const rawPay = String(sourceRes.paymentStatus || '').toLowerCase();
    const rawStatus = String(sourceRes.status || '').toLowerCase();
    const isPaid =
      rawPay === 'paid' ||
      rawPay === 'pago' ||
      rawPay === 'pago_total' ||
      rawPay === 'pago_integralmente' ||
      rawPay === 'confirmado';
    const isUnconfirmedPreRes =
      rawStatus === 'pre_reserva' ||
      rawStatus === 'pendente' ||
      rawStatus === 'pending_payment' ||
      rawStatus === 'expirada';

    const includeBreakfast =
      typeof sourceRes.includeBreakfast === 'boolean'
        ? sourceRes.includeBreakfast
        : typeof sourceRes.hasBreakfast === 'boolean'
          ? sourceRes.hasBreakfast
          : typeof sourceRes.breakfastIncluded === 'boolean'
            ? sourceRes.breakfastIncluded
            : sourceRes.ratePlan === 'with_breakfast' || sourceRes.ratePlan === 'com_cafe';
    const preCheckinDone = isCompanionSender
      ? Boolean(companionObj?.hasCompletedCheckin || companionObj?.status === 'CHECKED_IN')
      : Boolean(
          sourceRes.preCheckinCompleted ||
            sourceRes.preCheckinCompletedAt ||
            sourceRes.fnrhCompleted ||
            sourceRes.checkinCompletedAt
        );

    const wifiPassword =
      db?.whatsappAiSettings?.knowledgeBase?.wifiPassword || '1234567890123';
    const baseUrl = String(
      db?.settings?.baseUrl ||
      (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
      'https://corpflats.com.br'
    ).replace(/\/+$/, '');

    const guestIdxQuery = isCompanionSender ? `?guest=${matchedCompanionGuestNumber}` : '';
    const linkPreCheckinResolved = (isUnconfirmedPreRes || isPastOrCompletedSourceRes)
      ? null
      : `${baseUrl}/pre-checkin/${resCode}${guestIdxQuery}`;
    const linkPortalHospedeIndividual = `${baseUrl}/minha-reserva/${resCode}${guestIdxQuery}`;

    const pkgSummaryCtx =
      !ocultarFinanceiro && isSenderRequester && (sourceRes.packageId || sourceRes.packageCode) && db
        ? computePackageSummary(db, sourceRes.packageId || sourceRes.packageCode, {
            baseUrl,
            computeCardAmountFromPix,
          })
        : null;

    let roomMoveGroupSummary = null;
    if (sourceRes.roomMoveGroupId && Array.isArray(db?.reservations)) {
      const grpId = String(sourceRes.roomMoveGroupId).trim();
      const grpSegments = db.reservations
        .filter((seg) => {
          if (!seg || String(seg.roomMoveGroupId || '').trim() !== grpId) return false;
          const sst = String(seg.status || '').toLowerCase().trim();
          return !['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show'].includes(sst);
        })
        .sort((a, b) => {
          const ciCmp = String(a?.checkinDate || '').slice(0, 10).localeCompare(String(b?.checkinDate || '').slice(0, 10));
          if (ciCmp !== 0) return ciCmp;
          const idxDiff = (Number(a?.roomMoveIndex) || 0) - (Number(b?.roomMoveIndex) || 0);
          if (idxDiff !== 0) return idxDiff;
          return (Number(a?.id) || 0) - (Number(b?.id) || 0);
        });

      if (grpSegments.length > 0) {
        let grpTotal = 0;
        let grpPaid = 0;
        let minCi = String(sourceRes.originalStayCheckinDate || grpSegments[0]?.checkinDate || '').slice(0, 10);
        const trailFlats = [];

        for (const seg of grpSegments) {
          const segCi = String(seg.checkinDate || '').slice(0, 10);
          if (segCi && (!minCi || segCi < minCi)) minCi = segCi;
          const segFlat = String(seg.flatNumber || '');
          if (segFlat) trailFlats.push(segFlat);

          const segTot = round2Local(Number(seg.totalAmount) || 0);
          const segPaySt = String(seg.paymentStatus || '').toLowerCase().trim();
          const segSettled =
            ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(segPaySt) ||
            (segTot > 0 && (Number(seg.paidAmount) || 0) >= segTot - 0.01);
          const segPaid =
            seg.paidAmount != null
              ? round2Local(Number(seg.paidAmount) || 0)
              : (segSettled ? segTot : 0);

          grpTotal = round2Local(grpTotal + segTot);
          grpPaid = round2Local(grpPaid + segPaid);
        }

        const grpPending = round2Local(Math.max(0, grpTotal - grpPaid));
        roomMoveGroupSummary = {
          roomMoveGroupId: grpId,
          originalCheckinDate: minCi,
          totalAmount: grpTotal,
          paidAmount: grpPaid,
          pendingAmount: grpPending,
          isFullyPaid: grpTotal > 0 ? grpPending <= 0.01 : isPaid,
          flatTrailNumbers: trailFlats,
        };
      }
    }

    const effectiveIsPaid = roomMoveGroupSummary ? roomMoveGroupSummary.isFullyPaid : isPaid;
    const effectiveTotalAmount = pkgSummaryCtx
      ? Number(pkgSummaryCtx.totalAmount || 0)
      : (roomMoveGroupSummary ? roomMoveGroupSummary.totalAmount : round2Local(Number(sourceRes.totalAmount || 0)));
    const effectivePaidAmount = pkgSummaryCtx
      ? Number(pkgSummaryCtx.paidAmount || 0)
      : (roomMoveGroupSummary ? roomMoveGroupSummary.paidAmount : round2Local(Number(sourceRes.paidAmount || 0)));
    const effectivePendingAmount = pkgSummaryCtx
      ? Number(pkgSummaryCtx.pendingAmount || 0)
      : (roomMoveGroupSummary
          ? roomMoveGroupSummary.pendingAmount
          : round2Local(Math.max(0, effectiveTotalAmount - effectivePaidAmount)));

    reservaSessao = {
      id: resCode,
      reserva_id: resCode,
      raw_id: sourceRes.id ?? null,
      imovel_id: String(sourceRes.flatId || `flat_${flatNum}`),
      nome_imovel: `Flat ${flatNum}`,
      data_checkin: checkinDate,
      data_checkout: checkoutDate,
      check_in: `${checkinDate}T${sourceRes.checkinTime || '14:00'}:00`,
      check_out: `${checkoutDate}T${sourceRes.lateCheckoutTime || sourceRes.checkoutTime || '12:00'}:00`,
      ...(ocultarFinanceiro ? {} : { status_pagamento: effectiveIsPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE' }),
      status_reserva: isPastOrCompletedSourceRes
        ? 'ENCERRADA_CHECKOUT_CONCLUIDO'
        : (isUnconfirmedPreRes ? 'PRE_RESERVA' : 'CONFIRMADA'),
      estadia_encerrada: isPastOrCompletedSourceRes,
      plano_tarifa: includeBreakfast ? 'COM_CAFE_DA_MANHA' : 'SOMENTE_HOSPEDAGEM',
      cafe_incluso: includeBreakfast,
      status_pre_checkin_fnrh: preCheckinDone ? 'CONCLUIDO' : 'PENDENTE',
      canal_reserva: String(sourceRes.channel || 'whatsapp').toLowerCase(),
      canal_reserva_nome: formatReservationChannelLabel(sourceRes),
      ocultar_financeiro: ocultarFinanceiro,
      papel_remetente: isSenderRequester
        ? (pkgSummaryCtx ? 'SOLICITANTE_PACOTE' : 'SOLICITANTE')
        : isCompanionSender
          ? 'ACOMPANHANTE'
          : 'HOSPEDE_TITULAR',
      indice_hospede: isCompanionSender ? matchedCompanionGuestNumber : 1,
      ...(roomMoveGroupSummary
        ? {
            possui_troca_flat: true,
            roomMoveGroupId: roomMoveGroupSummary.roomMoveGroupId,
            flat_anterior: sourceRes.transferredFromFlatNumber || null,
            data_corte_troca: sourceRes.roomMoveCutDate || null,
            data_checkin_estadia_original: roomMoveGroupSummary.originalCheckinDate,
            trilha_flats: roomMoveGroupSummary.flatTrailNumbers,
          }
        : {}),
      ...(ocultarFinanceiro
        ? {}
        : (() => {
            const ctxCardInfo = resolveReservationCardPricing(sourceRes, {
              db,
              totalAmount: effectiveTotalAmount,
              paidAmount: effectivePaidAmount,
              pendingAmount: effectivePendingAmount,
            });
            return {
              valor_diaria: Number(sourceRes.dailyRate || 237),
              valor_total: effectiveTotalAmount,
              valor_pago: effectivePaidAmount,
              saldo_pendente: effectivePendingAmount,
              valor_cartao_total: ctxCardInfo.cardTotalAmount,
              valor_cartao_pendente: ctxCardInfo.cardPendingAmount,
              regra_valor_cartao: ctxCardInfo.cardPricingMode,
            };
          })()),
      quantidade_hospedes: resolveReservationGuestCount(sourceRes),
      acesso_imovel: 'Cartão NFC retirado na recepção 24h',
      wifi_rede: `apto ${flatNum}`,
      wifi_senha: wifiPassword,
      email_cadastrado: isCompanionSender
        ? (companionObj?.email || null)
        : (sourceRes.guestEmail || matchedGuest?.email || null),
      alerta_email_incorreto: (() => {
        const hasAlert = Boolean(
          sourceRes.emailCorrectionRequest?.status === 'awaiting_reply' || sourceRes.guestEmailInvalid
        );
        if (!hasAlert) return null;
        const reqGuestIdx = Number(sourceRes.emailCorrectionRequest?.guestIndex) || 1;
        const appliesToSender = isCompanionSender
          ? (sourceRes.emailCorrectionRequest?.status === 'awaiting_reply' && reqGuestIdx === matchedCompanionGuestNumber)
          : (!sourceRes.emailCorrectionRequest?.guestIndex || reqGuestIdx === 1);
        if (!appliesToSender) return null;
        return {
          status: 'AGUARDANDO_CORRECAO',
          email_invalido: String(
            sourceRes.emailCorrectionRequest?.invalidEmail ||
              (isCompanionSender ? companionObj?.email : sourceRes.guestEmail) ||
              ''
          ),
          email_sugerido: sourceRes.emailCorrectionRequest?.suggestedEmail || null,
          indice_hospede: reqGuestIdx,
          solicitado_em: sourceRes.emailCorrectionRequest?.notifiedAt || null,
        };
      })(),
      veiculo: sourceRes.vehicle || null,
      veiculo_rascunho:
        sourceRes.pendingVehicleDraft ||
        runtime?.conversation?.pendingVehicleDraft ||
        matchedGuest?.pendingVehicleDraft ||
        null,
      link_pre_checkin: linkPreCheckinResolved,
      link_portal_hospede: linkPortalHospedeIndividual,
      ...(ocultarFinanceiro
        ? {}
        : {
            link_comprovante_pagamento: pkgSummaryCtx
              ? pkgSummaryCtx.packagePortalUrl
              : `${baseUrl}/minha-reserva/${resCode}`,
          }),
      link_agendamento_cafe: (!isUnconfirmedPreRes && !isPastOrCompletedSourceRes && includeBreakfast) ? `${baseUrl}/minha-reserva/${resCode}/cafe` : null,
      ...(pkgSummaryCtx
        ? {
            pacote_multi_flat: {
              packageCode: pkgSummaryCtx.packageCode,
              package_code: pkgSummaryCtx.packageCode,
              codigo_pacote: pkgSummaryCtx.packageCode,
              quantidade_flats_ativos: pkgSummaryCtx.activeFlatsCount,
              activeFlatsCount: pkgSummaryCtx.activeFlatsCount,
              totalAmount: pkgSummaryCtx.totalAmount,
              paidAmount: pkgSummaryCtx.paidAmount,
              pendingAmount: pkgSummaryCtx.pendingAmount,
              valor_total_pacote: pkgSummaryCtx.totalAmount,
              valor_pago_pacote: pkgSummaryCtx.paidAmount,
              valor_pendente_pacote: pkgSummaryCtx.pendingAmount,
              valor_cartao_pendente: pkgSummaryCtx.cardPendingAmount,
              status_pagamento_pacote: pkgSummaryCtx.isPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
              precisa_cadastrar_hospedes: pkgSummaryCtx.needsGuestCredentials,
              chave_pix_unica: pkgSummaryCtx.pixCopiaECola || null,
              packagePortalUrl: pkgSummaryCtx.packagePortalUrl,
              batchCredentialUrl: pkgSummaryCtx.batchCredentialUrl,
              link_pacote: pkgSummaryCtx.packagePortalUrl,
              link_credenciamento: pkgSummaryCtx.batchCredentialUrl,
              flats: pkgSummaryCtx.items
                .filter((it) => it.isActive)
                .map((it) => ({
                  codigo_reserva: it.code,
                  code: it.code,
                  flat: it.flatNumber,
                  flatNumber: it.flatNumber,
                  data_checkin: it.checkinDate,
                  data_checkout: it.checkoutDate,
                  checkinDate: it.checkinDate,
                  checkoutDate: it.checkoutDate,
                  quantidade_hospedes: it.guestCount,
                  guestCount: it.guestCount,
                  incluir_cafe: it.includeBreakfast,
                  hospede_titular: it.informGuestsLater ? 'A informar após pagamento' : it.guestName,
                  hospede_2: it.guest2Name || (it.guestCount >= 2 && it.guest2InformLater ? 'A informar' : null),
                  veiculo: it.vehicle || null,
                  valor_flat: it.totalAmount,
                })),
            },
          }
        : {}),
    };

    if (!ocultarFinanceiro && (sourceRes.pendingSundayUpsell || sourceRes.sundayUpsellOffer)) {
      const offer = sourceRes.pendingSundayUpsell || sourceRes.sundayUpsellOffer;
      const holdExp = offer.expiresAt || offer.holdExpiresAt ? new Date(offer.expiresAt || offer.holdExpiresAt).getTime() : 0;
      const isExpired = holdExp > 0 && Date.now() > holdExp;
      const isPaid = offer.status === 'paid' || offer.status === 'confirmed_paid' || sourceRes.hasSundayUpsell === true || sourceRes.sundayUpsellPaid === true;
      const discountPct = Number(offer.discountPercent ?? db?.sundayUpsellConfig?.sundayUpsellDiscountPercent ?? 50);
      const normalRate = Number(offer.normalDailyRate || offer.normalRate || sourceRes.dailyRate || 200.0);
      const promoPrice = Number(offer.promotionalPrice || offer.sundayUpsellPrice || Number((normalRate * (1 - discountPct / 100)).toFixed(2)));
      const economia = Math.max(0, Number((normalRate - promoPrice).toFixed(2)));

      reservaSessao.oferta_domingo_sem_pressa = {
        ofertada: true,
        status: isPaid ? 'CONFIRMADA_PAGA' : (isExpired ? 'HOLD_EXPIRADO' : 'PENDENTE_PAGAMENTO'),
        data_envio: offer.createdAt || offer.offeredAt || offer.sentAt,
        percentual_desconto: discountPct,
        valor_promocional: promoPrice,
        valor_normal: normalRate,
        economia,
        bonus_segunda_ate: offer.bonusUntil || offer.targetCheckoutTime || '12:00',
        hold_expirado: isExpired && !isPaid,
        hold_expira_em: offer.expiresAt || offer.holdExpiresAt,
        codigo_pix_copia_e_cola: isExpired && !isPaid ? undefined : (offer.pixCopiaECola || offer.pix_copia_e_cola),
      };
    }
  }

  // Varre TODAS as reservas ativas não expiradas onde o remetente é Solicitante para expor alertas de WhatsApp inválido de hóspedes (inclusive Flats 2..N)
  const alertasTelefoneHospedeInvalido = [];
  const seenPhoneAlertKeys = new Set();
  if (cleanPhone && cleanPhone.length >= 8) {
    for (const r of reservations) {
      if (!r) continue;
      if (r.isRoomMoveHistoricalSegment) continue;
      const st = String(r.status || '').toLowerCase().trim();
      if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show', 'concluida', 'checked_out'].includes(st)) continue;
      if (r.checkoutCompleted) continue;
      const paySt = String(r.paymentStatus || '').toLowerCase().trim();
      const isPaidItem = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(paySt);
      const holdExp = r.expiresAt || r.holdExpiresAt;
      if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && !isPaidItem && holdExp) {
        const expMs = new Date(holdExp).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) continue;
      }

      const reqPhoneCand = r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.requesterPhone || '';
      const isReqMatch = Boolean(
        phonesMatch(reqPhoneCand, cleanPhone) ||
        (r.requesterIsGuest1 && phonesMatch(r.guestPhone || r.phone, cleanPhone))
      );
      if (!isReqMatch) continue;

      const reqList = Array.isArray(r.guestPhoneCorrectionRequests) ? r.guestPhoneCorrectionRequests : [];
      for (const reqItem of reqList) {
        if (!reqItem || reqItem.status !== 'awaiting_reply') continue;
        const gIdx = Math.max(1, Number(reqItem.guestIndex) || 1);
        const rCodeItem = String(r.code || r.reservationCode || `RES-${r.flatNumber}-${r.id}`).trim();
        const dedupKey = `${rCodeItem}:${gIdx}`;
        if (seenPhoneAlertKeys.has(dedupKey)) continue;
        seenPhoneAlertKeys.add(dedupKey);

        const gName = String(
          reqItem.guestName ||
          (gIdx === 1 ? r.guestName : r.guests?.[gIdx - 1]?.name) ||
          `Hóspede ${gIdx}`
        ).trim();

        alertasTelefoneHospedeInvalido.push({
          codigo_reserva: rCodeItem,
          codigo_pacote: r.packageCode || r.packageId || null,
          flat: String(r.flatNumber || ''),
          indice_hospede: gIdx,
          nome_hospede: gName,
          telefone_invalido: String(reqItem.invalidPhone || ''),
          motivo: String(reqItem.reason || 'no_whatsapp_account'),
          solicitado_em: reqItem.notifiedAt || null,
          status: 'AGUARDANDO_CORRECAO',
        });
      }
    }
  }

  if (reservaSessao && alertasTelefoneHospedeInvalido.length > 0) {
    reservaSessao.alertas_telefone_hospede_invalido = alertasTelefoneHospedeInvalido;
  }

  // Expõe pacotes multi-flat e outras reservas ativas/futuras simultâneas do mesmo telefone
  // (ex.: reserva individual de hoje como reserva_atual + pacote PKG-* simultâneo como solicitante).
  const baseUrlGlobal = String(
    db?.settings?.baseUrl ||
    (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
    'https://corpflats.com.br'
  ).replace(/\/+$/, '');
  const pacotesVinculadosSolicitante = [];
  const outrasReservasAtivasOuFuturas = [];
  const seenPkgCodesConcurrent = new Set();
  if (reservaSessao?.pacote_multi_flat?.packageCode) {
    seenPkgCodesConcurrent.add(String(reservaSessao.pacote_multi_flat.packageCode).trim().toUpperCase());
  }
  const sourceResIdNum = sourceRes?.id != null ? Number(sourceRes.id) : null;
  const sourceResCodeUpper = String(sourceRes?.code || sourceRes?.reservationCode || reservaSessao?.id || '')
    .trim()
    .toUpperCase();

  for (const cand of matchingReservations) {
    if (!cand || cand.isRoomMoveHistoricalSegment) continue;
    if (!isReservationActiveOrFuture(cand, todayStr, nowMs)) continue;

    const candPkgCode = String(cand.packageCode || cand.packageId || '').trim();
    const candPriv = evaluateReservationFinancialPrivacy(cand, cleanPhone, guestContext);

    if (candPkgCode && candPriv.isSenderRequester && !candPriv.ocultarFinanceiro && db) {
      const pkgKeyUpper = candPkgCode.toUpperCase();
      if (!seenPkgCodesConcurrent.has(pkgKeyUpper)) {
        seenPkgCodesConcurrent.add(pkgKeyUpper);
        const s = computePackageSummary(db, candPkgCode, {
          baseUrl: baseUrlGlobal,
          computeCardAmountFromPix,
        });
        if (s && s.activeFlatsCount > 0) {
          pacotesVinculadosSolicitante.push({
            packageCode: s.packageCode,
            codigo_pacote: s.packageCode,
            quantidade_flats_ativos: s.activeFlatsCount,
            status_pagamento_pacote: s.isPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
            valor_total_pacote: s.totalAmount,
            valor_pago_pacote: s.paidAmount,
            valor_pendente_pacote: s.pendingAmount,
            precisa_cadastrar_hospedes: s.needsGuestCredentials,
            packagePortalUrl: s.packagePortalUrl,
            batchCredentialUrl: s.batchCredentialUrl,
            link_pacote: s.packagePortalUrl,
            link_credenciamento: s.batchCredentialUrl,
            flats: s.items
              .filter((it) => it.isActive)
              .map((it) => ({
                codigo_reserva: it.code,
                flat: it.flatNumber,
                data_checkin: it.checkinDate,
                data_checkout: it.checkoutDate,
                quantidade_hospedes: it.guestCount,
                hospede_titular: it.informGuestsLater ? 'A informar após pagamento' : it.guestName,
                valor_flat: it.totalAmount,
              })),
          });
        }
      }
      continue;
    }

    const candFlat = String(cand.flatNumber || 'S/N');
    const candCode = String(
      cand.code ||
      cand.reservationCode ||
      (cand.id != null ? `RES-${candFlat}-${String(cand.id).padStart(4, '0')}` : `RES-${candFlat}`)
    ).trim();
    const isSameAsSource =
      (sourceResIdNum != null && cand.id != null && Number(cand.id) === sourceResIdNum) ||
      (sourceResCodeUpper && candCode.toUpperCase() === sourceResCodeUpper);
    if (isSameAsSource) continue;
    if (candPkgCode && seenPkgCodesConcurrent.has(candPkgCode.toUpperCase())) continue;

    const candGuestQ = candPriv.isCompanionSender ? `?guest=${candPriv.matchedCompanionGuestNumber}` : '';
    const candStL = String(cand.status || '').toLowerCase().trim();
    const candPayL = String(cand.paymentStatus || '').toLowerCase().trim();
    const candUnpaidPre = ['pre_reserva', 'pendente', 'pending_payment'].includes(candStL);
    const candIsPaid = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(candPayL);

    outrasReservasAtivasOuFuturas.push({
      reserva_id: candCode,
      nome_imovel: `Flat ${candFlat}`,
      data_checkin: String(cand.checkinDate || '').slice(0, 10),
      data_checkout: String(cand.checkoutDate || '').slice(0, 10),
      status_reserva: candUnpaidPre ? 'PRE_RESERVA' : 'CONFIRMADA',
      papel_remetente: candPriv.isSenderRequester
        ? 'SOLICITANTE'
        : candPriv.isCompanionSender
          ? 'ACOMPANHANTE'
          : 'HOSPEDE_TITULAR',
      ocultar_financeiro: candPriv.ocultarFinanceiro,
      ...(candPriv.ocultarFinanceiro
        ? {}
        : {
            status_pagamento: candIsPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
            valor_total: round2Local(Number(cand.totalAmount || 0)),
          }),
      link_portal_hospede: `${baseUrlGlobal}/minha-reserva/${candCode}${candGuestQ}`,
      link_pre_checkin: candUnpaidPre ? null : `${baseUrlGlobal}/pre-checkin/${candCode}${candGuestQ}`,
    });
  }

  const veiculoPendente =
    runtime?.conversation?.pendingVehicle ||
    matchedGuest?.pendingVehicle ||
    null;

  const veiculoRascunho =
    reservaSessao?.veiculo_rascunho ||
    runtime?.conversation?.pendingVehicleDraft ||
    matchedGuest?.pendingVehicleDraft ||
    null;

  const alertaOperacionalEnergia = buildSofiaPowerOutageContext(db);
  const possuiReservaAtivaOuFutura = Boolean(reservaSessao && !isPastOrCompletedSourceRes);
  const veiculoCadastroCrm = matchedGuest?.vehicle?.plate
    ? matchedGuest.vehicle
    : matchedGuest?.vehiclePlate
      ? {
          plate: String(matchedGuest.vehiclePlate).toUpperCase().trim(),
          brand: String(matchedGuest.vehicleBrand || '').trim(),
          model: String(matchedGuest.vehicleModel || '').trim(),
          color: String(matchedGuest.vehicleColor || '').trim(),
        }
      : null;

  const sessionCtx = {
    data_hora_atual: isoNow,
    telefone_remetente: cleanPhone ? `+${cleanPhone}` : String(phone || ''),
    perfil_remetente,
    estado_atual,
    modo_roteamento,
    possui_reserva_ativa_ou_futura: possuiReservaAtivaOuFutura,
    cadastro_hospede_existente: Boolean(matchedGuest),
    hospede: dadosHospede,
    dados_hospede: dadosHospede,
    reserva_ativa: reservaSessao,
    reserva_atual: reservaSessao,
    ...(pacotesVinculadosSolicitante.length > 0
      ? { pacotes_vinculados_solicitante: pacotesVinculadosSolicitante }
      : {}),
    ...(outrasReservasAtivasOuFuturas.length > 0
      ? { outras_reservas_ativas_ou_futuras: outrasReservasAtivasOuFuturas.slice(0, 6) }
      : {}),
    ...(isPastOrCompletedSourceRes && reservaSessao ? { ultima_reserva_encerrada: reservaSessao } : {}),
    ...(veiculoCadastroCrm ? { veiculo_cadastro_crm: veiculoCadastroCrm } : {}),
    ...(alertaOperacionalEnergia ? { alerta_operacional_energia: alertaOperacionalEnergia } : {}),
    ...(alertasTelefoneHospedeInvalido.length > 0 ? { alertas_telefone_hospede_invalido: alertasTelefoneHospedeInvalido } : {}),
    veiculo_pendente: veiculoPendente,
    veiculo_rascunho: veiculoRascunho,
  };

  Object.defineProperty(sessionCtx, 'runtime', {
    value: {
      db,
      ...runtime,
    },
    enumerable: false,
    writable: true,
    configurable: true,
  });

  return sessionCtx;
}

export function buildContextoSessaoJson(context) {
  const isoNow = context?.data_hora_atual || new Date().toISOString();
  const todayIso = String(isoNow).slice(0, 10);
  const tomorrowIso = addDaysIso(todayIso, 1);
  const dayAfterTomorrowIso = addDaysIso(todayIso, 2);
  const rawRes = context?.reserva_atual || context?.reserva_ativa || null;
  const isEndedStay = Boolean(
    context?.estado_atual === 'POS_CHECKOUT' ||
    rawRes?.estadia_encerrada === true ||
    context?.possui_reserva_ativa_ou_futura === false
  );
  const sanitizedRes =
    rawRes && rawRes.ocultar_financeiro
      ? (() => {
          const clone = { ...rawRes };
          delete clone.valor_diaria;
          delete clone.valor_total;
          delete clone.valor_pago;
          delete clone.saldo_pendente;
          delete clone.status_pagamento;
          delete clone.link_comprovante_pagamento;
          delete clone.oferta_domingo_sem_pressa;
          delete clone.pacote_multi_flat;
          return clone;
        })()
      : rawRes;
  const payload = {
    contexto_sessao: {
      data_hora_atual: isoNow,
      data_hoje_iso: todayIso,
      data_amanha_iso: tomorrowIso,
      data_depois_de_amanha_iso: dayAfterTomorrowIso,
      perfil_remetente:
        context?.perfil_remetente ||
        (context?.reserva_ativa && !isEndedStay ? 'HOSPEDE_ATIVO' : 'LEAD_DESCONHECIDO'),
      estado_atual: context?.estado_atual || 'COMERCIAL_VENDAS',
      possui_reserva_ativa_ou_futura: Boolean(!isEndedStay && sanitizedRes),
      cadastro_hospede_existente: Boolean(context?.cadastro_hospede_existente || context?.dados_hospede || context?.hospede),
      dados_hospede: context?.dados_hospede || context?.hospede || null,
      reserva_atual: isEndedStay ? null : sanitizedRes,
      ...(Array.isArray(context?.pacotes_vinculados_solicitante) && context.pacotes_vinculados_solicitante.length > 0
        ? { pacotes_vinculados_solicitante: context.pacotes_vinculados_solicitante }
        : {}),
      ...(Array.isArray(context?.outras_reservas_ativas_ou_futuras) && context.outras_reservas_ativas_ou_futuras.length > 0
        ? { outras_reservas_ativas_ou_futuras: context.outras_reservas_ativas_ou_futuras }
        : {}),
      ...(isEndedStay && sanitizedRes ? { ultima_reserva_encerrada: sanitizedRes } : {}),
      ...(context?.veiculo_cadastro_crm ? { veiculo_cadastro_crm: context.veiculo_cadastro_crm } : {}),
      ...(context?.alerta_operacional_energia
        ? { alerta_operacional_energia: context.alerta_operacional_energia }
        : {}),
      ...(context?.veiculo_pendente ? { veiculo_pendente: context.veiculo_pendente } : {}),
      ...(context?.veiculo_rascunho ? { veiculo_rascunho: context.veiculo_rascunho } : {}),
      ...(Array.isArray(context?.alertas_telefone_hospede_invalido) && context.alertas_telefone_hospede_invalido.length > 0
        ? { alertas_telefone_hospede_invalido: context.alertas_telefone_hospede_invalido }
        : {}),
    },
  };
  return JSON.stringify(payload);
}

export function formatAdminAlertMessage(payload) {
  const urgenciaLabel = payload.nivel_urgencia === 'CRITICA' ? 'CRÍTICA' : payload.nivel_urgencia;
  const imovelSuffix = payload.imovel ? ` (${payload.imovel})` : '';
  const baseUrl =
    payload.context?.runtime?.db?.settings?.baseUrl ||
    (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
    'https://corpflats.com.br';
  const cleanDigits = String(payload.telefone || '').replace(/\D+/g, '');
  const chatLink = payload.link_conversa || `${baseUrl}/whatsapp?phone=${cleanDigits}`;

  return [
    `🚨 *Alerta do Agente IA [URGÊNCIA: ${urgenciaLabel}]*`,
    `*Hóspede:* ${payload.hospede_nome || 'Desconhecido'}${imovelSuffix}`,
    `*Telefone:* ${payload.telefone || 'Não informado'}`,
    `*Categoria:* ${payload.categoria}`,
    `*Resumo:* ${payload.resumo}`,
    `*Link da conversa:* ${chatLink}`,
  ].join('\n');
}

export function matchesSessionReservation(r, reserva) {
  if (!r || !reserva) return false;
  const targetId = String(reserva.id || reserva.reserva_id || '').trim();
  const rawId = r.id != null ? String(r.id).trim() : '';
  const flatNum = String(
    r.flatNumber ||
      String(reserva.nome_imovel || '')
        .replace(/^Flat\s+/i, '')
        .trim() ||
      'S/N'
  );
  const synthCode = rawId ? `RES-${flatNum}-${rawId.padStart(4, '0')}` : '';
  const synthShort = rawId ? `RES-${rawId}` : '';
  return Boolean(
    (r.code && String(r.code).trim() === targetId) ||
      (r.reservationCode && String(r.reservationCode).trim() === targetId) ||
      (rawId && rawId === targetId) ||
      (synthCode && synthCode === targetId) ||
      (synthShort && synthShort === targetId) ||
      (reserva.raw_id != null && rawId === String(reserva.raw_id).trim())
  );
}

export async function notifyAdminWhatsApp(payload) {
  const formattedMessage = formatAdminAlertMessage(payload);
  const runtime = payload.context?.runtime;
  const db = runtime?.db;

  const adminPhone = String(
    db?.settings?.adminWhatsapp ||
      db?.whatsappAiSettings?.adminPhone ||
      db?.zapiConfig?.adminPhone ||
      (typeof process !== 'undefined' && process.env?.ADMIN_WHATSAPP_PHONE) ||
      '5522998505276'
  ).replace(/\D+/g, '');

  const timestamp = new Date().toISOString();
  let sent = false;

  try {
    if (db) {
      if (!Array.isArray(db.adminAiAlerts)) {
        db.adminAiAlerts = [];
      }
      db.adminAiAlerts.unshift({
        id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        nivel_urgencia: payload.nivel_urgencia,
        categoria: payload.categoria,
        hospede_nome: payload.hospede_nome,
        telefone: payload.telefone,
        imovel: payload.imovel || payload.context?.reserva_ativa?.nome_imovel || null,
        resumo: payload.resumo,
        formattedMessage,
        createdAt: timestamp,
      });
    }

    if (typeof runtime?.createNotification === 'function') {
      await runtime.createNotification({
        type: 'ai_admin_alert',
        title: `Alerta Sofia IA [${payload.nivel_urgencia}] - ${payload.categoria}`,
        message: `${payload.hospede_nome}: ${payload.resumo}`,
        phone: payload.telefone,
        urgency: payload.nivel_urgencia,
        createdAt: timestamp,
      });
    }

    if (typeof runtime?.sendZapiMessage === 'function' && adminPhone) {
      const zapiRes = await runtime.sendZapiMessage(adminPhone, formattedMessage, {
        channel: 'ai_agent',
        channelId: 'ai_agent',
        recipientRole: 'developer',
        bypassTestMode: true,
        isAdminAlert: true,
        db,
      });
      sent = zapiRes?.success !== false;
    }

    if (db && adminPhone && Array.isArray(db.whatsappConversations)) {
      const targetLast8 = adminPhone.slice(-8);
      let adminConv = db.whatsappConversations.find((c) => {
        const cp = String(c?.phone || '').replace(/\D+/g, '');
        return cp && targetLast8 && (cp.endsWith(targetLast8) || adminPhone.endsWith(cp.slice(-8)));
      });
      if (!adminConv) {
        adminConv = {
          id: `conv_admin_${Date.now()}`,
          phone: adminPhone,
          name: 'Gestor CorpFlats',
          messages: [],
          unreadCount: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        db.whatsappConversations.push(adminConv);
      }
      if (!Array.isArray(adminConv.messages)) adminConv.messages = [];
      adminConv.messages.push({
        id: `msg_admin_alert_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        fromMe: true,
        senderName: 'Sofia (Alerta Gestor)',
        text: formattedMessage,
        type: 'text',
        status: 'delivered',
        isAdminAlert: true,
        timestamp,
      });
      adminConv.lastMessage = formattedMessage.slice(0, 140);
      adminConv.lastMessageAt = timestamp;
      adminConv.updatedAt = timestamp;
    }

    if (typeof runtime?.saveDatabase === 'function') {
      await runtime.saveDatabase();
    }
  } catch (err) {
    console.warn('[AdminNotifier] Aviso ao disparar alerta para o administrador:', err?.message || err);
  }

  return {
    sent,
    adminPhone,
    formattedMessage,
    timestamp,
  };
}

function normalizeTimeHHMM(raw, fallback = '12:00') {
  const clean = String(raw || '').trim();
  const match = clean.match(/(\d{1,2})(?:[:h](\d{2}))?/i);
  if (!match) return fallback;
  const hh = String(Math.min(23, Math.max(0, parseInt(match[1], 10)))).padStart(2, '0');
  const mm = String(Math.min(59, Math.max(0, parseInt(match[2] || '00', 10)))).padStart(2, '0');
  return `${hh}:${mm}`;
}

function diffDays(dateA, dateB) {
  const a = new Date(`${dateA}T00:00:00Z`).getTime();
  const b = new Date(`${dateB}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function addDaysIso(baseDateStr, days = 1) {
  const clean = String(baseDateStr || '').slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) {
    const dt = new Date(Date.now() + days * 86400000);
    return dt.toISOString().slice(0, 10);
  }
  const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + days * 86400000);
  return utc.toISOString().slice(0, 10);
}

export function resolveNaturalDateInput(rawInput, nowIso = null, currentCheckoutIso = null) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const isoPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];

  const todayIso = String(nowIso || getBrasiliaIsoAndDate().isoNow).slice(0, 10);
  const refCheckout = currentCheckoutIso && currentCheckoutIso > todayIso ? currentCheckoutIso : todayIso;
  const norm = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (/\bdepois\s+de\s+amanh[aã?]?\b/.test(norm)) {
    return addDaysIso(todayIso, 2);
  }
  if (/\bamanh[aã?]?\b/.test(norm)) {
    return addDaysIso(todayIso, 1);
  }
  if (/\bhoje\b/.test(norm)) {
    return todayIso;
  }

  const extraDaysMatch = norm.match(/\b(?:mais\s+)?(\d{1,2})\s*(?:dias?|diarias?|noites?)\b/);
  if (extraDaysMatch) {
    const extra = Math.max(1, parseInt(extraDaysMatch[1], 10));
    return addDaysIso(refCheckout, extra);
  }

  const brFull = norm.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (brFull) {
    const dd = String(brFull[1]).padStart(2, '0');
    const mm = String(brFull[2]).padStart(2, '0');
    const yyyy = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  const brShort = norm.match(/\b(\d{1,2})[\/\-](\d{1,2})\b/);
  if (brShort) {
    const dd = String(brShort[1]).padStart(2, '0');
    const mm = String(brShort[2]).padStart(2, '0');
    const yyyy = todayIso.slice(0, 4) || '2026';
    return `${yyyy}-${mm}-${dd}`;
  }

  return '';
}

function formatGuestListPtBr(names) {
  const clean = (Array.isArray(names) ? names : []).map((n) => String(n || '').trim()).filter(Boolean);
  if (clean.length === 0) return 'Hóspede';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} e ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} e ${clean[clean.length - 1]}`;
}

async function generatePixChargeForService({ amount, description, debtorName, debtorDocument, reservationCode, context }) {
  const valor = Number(Number(amount || 0).toFixed(2));
  const db = context?.runtime?.db || null;
  const cleanCode = String(reservationCode || 'EXT').replace(/[^a-zA-Z0-9]/g, '').slice(0, 14);
  const defaultTxId = `${cleanCode}${Date.now().toString(36).toUpperCase()}`.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25);
  const baseUrl = String(db?.settings?.baseUrl || (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) || 'https://corpflats.com.br').replace(/\/$/, '');
  const isPkgPayCode = /^PKG-[A-Z0-9]{4,12}$/i.test(String(reservationCode || '').trim());
  const pkgPayTok = isPkgPayCode && db ? ensureRequesterPortalToken(db, String(reservationCode).trim()) : '';
  const paymentUrl = reservationCode
    ? (isPkgPayCode
        ? `${baseUrl}/solicitante/${encodeURIComponent(String(reservationCode).trim().toUpperCase())}${pkgPayTok ? `?t=${encodeURIComponent(pkgPayTok)}` : ''}`
        : `${baseUrl}/minha-reserva/${encodeURIComponent(reservationCode)}`)
    : `${baseUrl}/reservar`;

  const createCobFn = context?.runtime?.createInterPixCob || globalThis.createInterPixCob;
  if (typeof createCobFn === 'function') {
    try {
      let res = null;
      if (createCobFn.length >= 3) {
        res = await createCobFn(
          db?.settings?.interConfig,
          defaultTxId,
          valor,
          debtorName || 'Hospede CorpFlats',
          debtorDocument || '',
          description || `Cobranca ${reservationCode || 'CorpFlats'}`
        );
      } else {
        res = await createCobFn({
          amount: valor,
          description,
          debtorName: debtorName || 'Hospede CorpFlats',
          debtorDocument: debtorDocument || '',
          reservationCode: reservationCode || '',
          txid: defaultTxId,
        });
      }
      if (res && res.pixCopiaECola) {
        return {
          txid: res.txid || defaultTxId,
          pixCopiaECola: res.pixCopiaECola,
          chavePix: res.pixCopiaECola,
          paymentUrl,
          valor,
        };
      }
    } catch (err) {
      console.warn('[Sofia PIX Service] Fallback para PIX EMV integrado:', err?.message || err);
    }
  }
  const emvPayload = generateStaticPixPayload({
    pixKey: db?.settings?.interConfig?.pixKey || '47964813000165',
    amount: valor,
    merchantName: 'CORPFLATS LTDA',
    merchantCity: 'CAMPOS DOS GOYTACAZES',
    txid: defaultTxId,
  });
  return {
    txid: defaultTxId,
    pixCopiaECola: emvPayload,
    chavePix: emvPayload,
    paymentUrl,
    valor,
  };
}

export function buildStandardStayDescription(params) {
  const diarias = Math.max(1, diffDays(params.checkinDate, params.checkoutDate));
  const hospedesStr = formatGuestListPtBr(params.guestNames);
  const lines = [
    `Nota relativa à hospedagem de ${hospedesStr}, no Flat ${params.flatNumber}.`,
    `Local: CorpFlats.`,
    `Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ (Soho Residence Service)`,
    `Quantidade de diárias: ${diarias}`,
    `Check-in: ${params.checkinDate}`,
    `Check-out: ${params.checkoutDate}`,
  ];
  if (params.extraNotes && String(params.extraNotes).trim()) {
    lines.push(String(params.extraNotes).trim());
  }
  return lines.join('\n');
}

export function buildConsolidatedPackageStayDescription(params) {
  const items = Array.isArray(params.items) ? params.items : [];
  const lines = [
    `Nota consolidada relativa ao Pacote ${params.packageCode} (${items.length} flats) na CorpFlats.`,
    `Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ (Soho Residence Service)`,
  ];
  items.forEach((r, idx) => {
    const ci = String(r.checkinDate || '').slice(0, 10);
    const co = String(r.checkoutDate || '').slice(0, 10);
    const diarias = Math.max(1, diffDays(ci, co));
    const gArr = Array.isArray(r.guests) ? r.guests : [];
    const gNames = [
      r.guestName && !isPlaceholderGuestName(r.guestName) ? r.guestName : '',
      ...gArr.slice(1).map((g) => (g?.name && !isPlaceholderGuestName(g.name) ? g.name : '')),
    ].filter(Boolean);
    const gStr = gNames.length > 0 ? formatGuestListPtBr(gNames) : 'Hóspede designado';
    const itemFiscalVal = resolveReservationFiscalValue(r, { diarias, respectManagerApproved: false });
    lines.push(
      `${idx + 1}. Flat ${r.flatNumber} (${r.code || r.id}): ${ci} a ${co} (${diarias} diária(s)) — ${gStr} — R$ ${Number(itemFiscalVal || r.totalAmount || 0).toFixed(2)}`
    );
  });
  if (params.extraNotes && String(params.extraNotes).trim()) {
    lines.push(String(params.extraNotes).trim());
  }
  return lines.join('\n');
}

function selectFairShareFlatHelper(db, checkinDate, checkoutDate, excludeFlatNumber = null) {
  if (!db) return null;
  if (typeof globalThis.selectFairShareFlat === 'function') {
    try {
      const res = globalThis.selectFairShareFlat(db, checkinDate, checkoutDate);
      if (res?.recommendedFlat && String(res.recommendedFlat.number) !== String(excludeFlatNumber)) {
        return res.recommendedFlat;
      }
      if (Array.isArray(res?.availableFlats)) {
        const alt = res.availableFlats.find((f) => String(f.number) !== String(excludeFlatNumber));
        if (alt) return alt;
      }
    } catch (_) {}
  }

  const activeFlats = (Array.isArray(db.flats) ? db.flats : []).filter(
    (f) => f && f.isActive !== false && String(f.number) !== String(excludeFlatNumber)
  );
  if (activeFlats.length === 0) return null;

  const reservations = Array.isArray(db.reservations) ? db.reservations : [];
  const nowMs = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
  const available = activeFlats.filter((flat) => {
    const fNum = String(flat.number);
    const hasConflict = reservations.some((r) => {
      if (!r || r.checkoutCompleted) return false;
      const st = String(r.status || '').toLowerCase().trim();
      if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show'].includes(st)) return false;
      const holdExp = r.expiresAt || r.holdExpiresAt;
      if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && holdExp && new Date(holdExp).getTime() < nowMs && r.paymentStatus !== 'pago_total' && r.paymentStatus !== 'pago') return false;
      const sameFlat = String(r.flatNumber) === fNum || String(r.flatId) === String(flat.id);
      if (!sameFlat) return false;
      const rIn = String(r.checkinDate || '').slice(0, 10);
      const rOut = String(r.checkoutDate || '').slice(0, 10);
      return checkinDate < rOut && checkoutDate > rIn;
    });
    return !hasConflict;
  });

  if (available.length === 0) return null;

  const monthPrefix = String(checkinDate || '').slice(0, 7);
  available.sort((a, b) => {
    const countNights = (f) =>
      reservations
        .filter(
          (r) =>
            r &&
            r.status !== 'cancelada' &&
            r.status !== 'cancelled' &&
            String(r.flatNumber) === String(f.number) &&
            String(r.checkinDate || '').startsWith(monthPrefix)
        )
        .reduce(
          (acc, r) =>
            acc + Math.max(1, diffDays(String(r.checkinDate).slice(0, 10), String(r.checkoutDate).slice(0, 10))),
          0
        );
    return countNights(a) - countNights(b);
  });

  return available[0];
}

async function sendReceptionEmailHelper({
  db,
  context,
  reservationId,
  flatNumber,
  guestName,
  subject,
  bodyText,
  bodyHtml,
  trigger,
}) {
  const recipient =
    db?.settings?.receptionEmail ||
    db?.settings?.buildingEmail ||
    (typeof process !== 'undefined' && process.env?.RECEPTION_EMAIL) ||
    'soho@promenade.com.br';

  const html =
    bodyHtml ||
    `<div style="font-family: Arial, sans-serif; color: #1e293b; line-height: 1.6;">
      <p>${String(bodyText || '').replace(/\n/g, '<br/>')}</p>
    </div>`;

  const sendFn =
    context?.runtime?.sendReceptionOperationalEmail ||
    context?.runtime?.sendEmailAsync ||
    globalThis.sendReceptionOperationalEmail ||
    globalThis.sendEmailAsync;

  const emailRecord = {
    id: `email_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    to: recipient,
    recipient,
    subject,
    bodyText,
    bodyHtml: html,
    reservationId: reservationId || null,
    flatNumber: String(flatNumber || ''),
    guestName: guestName || 'Hóspede CorpFlats',
    trigger: trigger || 'sofia_reception_operational',
    sentAt: new Date().toISOString(),
  };

  if (db) {
    if (!Array.isArray(db.receptionOperationalEmails)) {
      db.receptionOperationalEmails = [];
    }
    db.receptionOperationalEmails.unshift(emailRecord);
  }

  if (typeof sendFn === 'function') {
    try {
      await sendFn({
        db,
        saveDatabase: context?.runtime?.saveDatabase,
        reservationId,
        recipient,
        subject,
        bodyText,
        bodyHtml: html,
        type: 'email',
        direction: 'outbound',
        metadata: {
          trigger: trigger || 'sofia_reception_operational',
          flatNumber: String(flatNumber || ''),
          guestName: guestName || 'Hóspede CorpFlats',
          receptionEmail: recipient,
        },
      });
    } catch (err) {
      console.warn('[Sofia Reception Email] Aviso ao disparar e-mail para portaria:', err?.message || err);
    }
  }

  return emailRecord;
}

function evaluateReservationIntakeCompleteness(args = {}, options = {}) {
  const missing = [];
  const hasCheckin = Boolean(String(args.data_checkin || '').slice(0, 10));
  const hasCheckout = Boolean(String(args.data_checkout || '').slice(0, 10));
  if (!hasCheckin || !hasCheckout) {
    missing.push('datas de entrada (check-in) e saída (check-out)');
  }
  const hasGuests =
    args.quantidade_hospedes !== undefined &&
    args.quantidade_hospedes !== null &&
    String(args.quantidade_hospedes).trim() !== '' &&
    Number(args.quantidade_hospedes) >= 1;
  const pax = hasGuests ? Number(args.quantidade_hospedes) : null;
  if (!hasGuests) {
    missing.push('quantidade de pessoas (1 ou 2 pessoas)');
  }
  const hasBreakfast = typeof args.incluir_cafe === 'boolean';
  if (!hasBreakfast && options.requireBreakfast !== false) {
    missing.push('se prefere com ou sem café da manhã');
  }
  const hasBedPref = Boolean(
    String(args.preferencia_cama || '').trim() ||
    args.cama_inteira === true
  );
  // Regra acordada: pergunta tipo de cama sempre que houver 2+ pessoas OU quando ainda não souber quantas pessoas são.
  // Se o cliente já informou 1 pessoa, assume cama Queen automaticamente sem perguntar cama.
  if (!hasBedPref && (pax === null || pax >= 2)) {
    missing.push('tipo de cama (cama Queen ou 2 camas de solteiro)');
  }
  return {
    complete: missing.length === 0,
    missing,
    hasGuests,
    pax: pax ?? 1,
    hasBreakfast,
    hasBedPref,
    effectiveBedPreference: hasBedPref
      ? (args.cama_inteira === true && !args.preferencia_cama ? 'cama_inteira' : String(args.preferencia_cama))
      : 'casal',
  };
}

export const consultarFlatsCaracteristicasTool = {
  name: 'consultar_flats_caracteristicas',
  description:
    'Consulta características detalhadas e comodidades dos flats da CorpFlats (Camada 1 padrão de todos os flats + Camada 2 Raio-X público em tempo real: micro-ondas, liquidificador, ar Split/Janela, cama Queen inteira vs 2 solteiro unidas/separadas, andar, flat específico, ficha técnica e disponibilidade opcional no período). Use SEMPRE que o cliente perguntar se um flat tem algum item ou pedir característica específica.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      flat_especifico: { type: 'STRING', description: 'Número do flat específico perguntado pelo cliente (ex: "712", "1304").' },
      andar_especifico: { type: 'NUMBER', description: 'Número do andar desejado (ex: 7, 10, 13).' },
      preferencia_andar: { type: 'STRING', description: 'Preferência de altura do andar: alto, medio ou baixo.' },
      precisa_microondas: { type: 'BOOLEAN', description: 'true se o cliente perguntou ou pediu flat com micro-ondas.' },
      precisa_liquidificador: { type: 'BOOLEAN', description: 'true se o cliente perguntou ou pediu flat com liquidificador.' },
      tipo_ar_condicionado: { type: 'STRING', description: 'split ou janela.' },
      cama_inteira: { type: 'BOOLEAN', description: 'SOMENTE true se o cliente perguntou ou exigiu espontaneamente cama Queen inteira (sem união). NUNCA pergunte proativamente ao cliente se quer cama inteira.' },
      preferencia_cama: { type: 'STRING', description: 'queen (cama Queen/casal padrão) ou solteiro (2 camas de solteiro). Só use cama_inteira se o cliente exigir espontaneamente.' },
      caracteristica_extra: { type: 'STRING', description: 'Qualquer outro item ou dúvida perguntada (ex: "varanda", "piscina", "fogao", "geladeira", "air fryer", "forno", "maquina de lavar", "ferro", "secador", "tv", "silencioso").' },
      data_checkin: { type: 'STRING', description: 'Data opcional de check-in (YYYY-MM-DD) para verificar disponibilidade real.' },
      data_checkout: { type: 'STRING', description: 'Data opcional de check-out (YYYY-MM-DD) para verificar disponibilidade real.' },
    },
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const req = normalizeFlatRequirements(args || {});
      const qNorm = String(args.caracteristica_extra || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

      // 1. Checa itens garantidamente INEXISTENTES em todos os flats (Camada 1)
      const unavailableMap = [
        { rx: /\b(varanda|sacada)\b/i, item: 'varanda/sacada', alt: 'Nenhum dos nossos flats possui varanda ou sacada, mas todos contam com acesso ao terraço panorâmico da cobertura (06h às 22h).' },
        { rx: /\bpiscina\b/i, item: 'piscina', alt: 'O edifício não possui piscina, mas oferece cobertura com jacuzzi aquecida, vista panorâmica, saunas seca e a vapor, academia e sala de jogos (06h às 22h).' },
        { rx: /\b(maquina\s+de\s+lavar|lavadora|tanquinho|lava\s+roupa)\b/i, item: 'máquina de lavar roupa', alt: 'Nenhum dos nossos flats possui máquina de lavar roupa.' },
        { rx: /\b(geladeira\s+grande|geladeira\s+duplex|frost\s+free|freezer\s+grande)\b/i, item: 'geladeira grande', alt: 'Os flats não possuem geladeira grande — todos são equipados com frigobar abastecido (parceria Anserve).' },
        { rx: /\b(air\s*fryer|airfryer|fritadeira)\b/i, item: 'air fryer', alt: 'Nenhum dos nossos flats possui air fryer; todos têm cozinha compacta com fogão cooktop 2 bocas, sanduicheira e cafeteira elétrica.' },
        { rx: /\b(forno\s+eletrico|forno\s+a\s+gas|\bforno\b)\b/i, item: 'forno', alt: 'Nenhum dos nossos flats possui forno elétrico ou a gás; todos têm fogão cooktop 2 bocas, sanduicheira e cafeteira elétrica.' },
      ];
      for (const u of unavailableMap) {
        if (qNorm && u.rx.test(qNorm)) {
          const msg =
            `Responda com clareza e empatia: ${u.alt} ` +
            `Caso o cliente ainda queira reservar, pergunte os dados faltantes (datas de entrada/saída, 1 ou 2 pessoas, com ou sem café e tipo de cama para 2 pessoas).`;
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              possui_item: false,
              item_consultado: u.item,
              padrao_propriedade: PROPERTY_STANDARD_AMENITIES.notAvailableInAnyFlat,
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      // 2. Checa itens garantidamente PRESENTES em TODOS os flats (Camada 1)
      const standardMap = [
        { rx: /\b(fogao|cooktop|panela|prato|talher|copo|taca|utensilio|cozinha)\b/i, desc: 'Sim! TODOS os nossos flats contam com cozinha compacta equipada com fogão cooktop 2 bocas, cafeteira elétrica, sanduicheira, frigobar e utensílios básicos (pratos, talheres, copos, taças, panelas e saca-rolhas).' },
        { rx: /\b(frigobar|geladeira)\b/i, desc: 'Sim! TODOS os nossos flats possuem frigobar abastecido em parceria com a Anserve (autoatendimento + 1 kit cortesia por estadia). Não há geladeira grande.' },
        { rx: /\b(cafeteira|sanduicheira|grill)\b/i, desc: 'Sim! TODOS os nossos flats possuem cafeteira elétrica e sanduicheira/grill.' },
        { rx: /\b(ferro\s+de\s+passar|passar\s+roupa|\bferro\b)\b/i, desc: 'Sim! TODOS os nossos flats possuem ferro de passar roupa (não dispomos de tábua de passar).' },
        { rx: /\b(secador|cabelo)\b/i, desc: 'Sim! TODOS os nossos flats possuem secador de cabelo.' },
        { rx: /\b(smart\s*tv|televisao|\btv\b|wi-?fi|internet|bancada|home\s+office|sofa|guarda[-\s]?roupa|blackout|blecaute|127v|110v|tomada|voltagem)\b/i, desc: 'Sim! TODOS os nossos flats têm Smart TV, Wi-Fi individual exclusivo, bancada de trabalho, sofá, guarda-roupa, cortina blackout e tomadas 127V.' },
        { rx: /\b(garagem|estacionamento|vaga|nfc|cartao|portaria|recepcao|jacuzzi|sauna|academia|sala\s+de\s+jogos)\b/i, desc: 'Sim! Todos os flats ficam no Edifício Soho Residence Service, com portaria/recepção 24h, acesso por Cartão NFC, 1 vaga de garagem coberta rotativa gratuita e cobertura (06h–22h) com jacuzzi aquecida, saunas seca e a vapor, academia e sala de jogos.' },
      ];
      const hasVariableFilter = Boolean(
        req.flatNumber ||
        req.floor != null ||
        req.floorPreference ||
        req.wantsMicrowave ||
        req.wantsBlender ||
        req.airConditionerType ||
        req.wantsWholeQueenBed ||
        req.wantsTwin
      );
      if (!hasVariableFilter && qNorm) {
        for (const s of standardMap) {
          if (s.rx.test(qNorm)) {
            const msg =
              `Confirme diretamente ao cliente: ${s.desc} ` +
              `Não despeje outras comodidades que ele não perguntou. Se estiver cotando/reservando, pergunte os dados faltantes (datas de entrada/saída, 1 ou 2 pessoas, com ou sem café e cama Queen ou 2 solteiro se forem 2 pessoas).`;
            return {
              status: 'SUCESSO_EXECUTADO',
              dados: {
                possui_item: true,
                padrao_todos_flats: true,
                descricao: s.desc,
              },
              instrucao_para_ia: msg,
              instrucao_resposta_ia: msg,
            };
          }
        }
      }

      // 3. Consulta dinâmica no Raio-X (Camada 2) — com ou sem datas
      const checkin = String(args.data_checkin || '').slice(0, 10);
      const checkout = String(args.data_checkout || '').slice(0, 10);
      const hasValidDates = Boolean(checkin && checkout && diffDays(checkin, checkout) > 0);

      const activeFlats = (Array.isArray(db?.flats) ? db.flats : []).filter(
        (f) => f && f.isActive !== false && f.status !== 'maintenance' && f.status !== 'manutencao_bloqueada'
      );
      const allProfiles = activeFlats.map((f) => buildPublicFlatProfile(f, db)).filter(Boolean);

      if (hasValidDates) {
        const searchRes = findAvailableFlatsWithRequirements(db, { checkin, checkout, requirements: req });
        const matched = searchRes.matchingAvailable.map((e) => e.profile);
        const allowRevealNumber = Boolean(req.flatNumber);

        if (matched.length > 0) {
          const sample = matched[0];
          const detalheFlatEspecifico = allowRevealNumber
            ? `O Flat ${sample.number} (${sample.floorLabel}) está disponível de ${checkin} a ${checkout}! Ele possui ${sample.bedSummary}, ${sample.airConditionerLabel}${sample.hasMicrowave ? ', micro-ondas' : ''}${sample.hasBlender ? ', liquidificador' : ''}.`
            : `Sim! Temos ${matched.length} flat(s) disponível(is) de ${checkin} a ${checkout} que atende(m) exatamente ao que você pediu (${req.reasons.join(', ') || 'padrão solicitado'}).`;
          const msg =
            `${detalheFlatEspecifico} ` +
            (allowRevealNumber
              ? `Você pode confirmar o número do Flat ${sample.number} porque o cliente pediu especificamente por ele.`
              : `REGRA OBRIGATÓRIA: NÃO revele o número específico do flat antes do pagamento; apenas confirme que temos unidade livre com a característica solicitada e que ela ficará travada na pré-reserva.`) +
            ` Pergunte apenas os dados ainda faltantes (1 ou 2 pessoas, com ou sem café, e cama Queen ou 2 solteiro se forem 2 pessoas) para passar o orçamento exato e gerar a pré-reserva.`;

          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              com_datas: true,
              data_checkin: checkin,
              data_checkout: checkout,
              atende_requisito: true,
              quantidade_atendem_disponiveis: matched.length,
              total_flats_disponiveis_periodo: searchRes.allAvailable.length,
              pode_revelar_numero: allowRevealNumber,
              ...(allowRevealNumber ? { flat_solicitado: sample } : {}),
              requisitos: req.reasons,
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }

        const altText = searchRes.alternatives.map((a) => a.descricao).join(' ');
        const msg =
          searchRes.allAvailable.length > 0
            ? `Informe com total transparência que para o período de ${checkin} a ${checkout} não temos nenhum flat disponível com o requisito solicitado (${req.reasons.join(', ')}). ${altText} Pergunte se alguma dessas alternativas disponíveis atende para seguirmos com o orçamento.`
            : `Informe com empatia que estamos sem disponibilidade para ${checkin} a ${checkout} e pergunte se o cliente tem flexibilidade de datas.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: searchRes.allAvailable.length > 0 ? 'REQUISITO_FLAT_INDISPONIVEL' : 'SEM_DISPONIBILIDADE_NO_PERIODO',
          dados: {
            com_datas: true,
            atende_requisito: false,
            total_flats_disponiveis_periodo: searchRes.allAvailable.length,
            alternativas: searchRes.alternatives.map((a) => a.descricao),
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // Sem datas: responde pelo catálogo real do Raio-X e solicita datas + itens faltantes para checar disponibilidade
      const matchedCatalog = allProfiles.filter((p) => {
        if (req.flatNumber && p.number !== req.flatNumber) return false;
        if (req.floor != null && p.floor !== req.floor) return false;
        if (req.floorPreference && p.floorCategory !== req.floorPreference) return false;
        if (req.wantsMicrowave && !p.hasMicrowave) return false;
        if (req.wantsBlender && !p.hasBlender) return false;
        if (req.airConditionerType && p.airConditionerType !== req.airConditionerType) return false;
        if (req.wantsWholeQueenBed && !p.isWholeQueenBed) return false;
        if (req.wantsTwin && !p.supportsTwinBeds) return false;
        if (req.extraQuery) {
          const q = req.extraQuery.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          if (!p.searchableText.includes(q)) return false;
        }
        return true;
      });

      const allowRevealNumber = Boolean(req.flatNumber);
      if (allowRevealNumber && matchedCatalog.length > 0) {
        const f = matchedCatalog[0];
        const msg =
          `Responda objetivamente sobre o *Flat ${f.number}* (${f.floorLabel}): ${f.bedSummary}, ${f.airConditionerLabel}, ` +
          `${f.hasMicrowave ? 'possui micro-ondas' : 'não possui micro-ondas'}${f.hasBlender ? ', possui liquidificador' : ''}` +
          `${f.publicSpecs.bedDetails ? `, detalhe da cama: ${f.publicSpecs.bedDetails}` : ''}` +
          `${f.publicSpecs.tvModel ? `, TV: ${f.publicSpecs.tvModel}` : ''}. ` +
          `Pergunte para quais datas (entrada e saída), quantas pessoas (1 ou 2) e se prefere com ou sem café (e cama Queen ou 2 solteiro se forem 2 pessoas) para verificar se o Flat ${f.number} está livre nesse período.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: { com_datas: false, flat_consultado: f, total_no_catalogo: 1 },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (matchedCatalog.length > 0) {
        const wholeCount = allProfiles.filter((p) => p.isWholeQueenBed).length;
        const joinedCount = allProfiles.filter((p) => p.isJoinedSingleBeds).length;
        const askedAboutWholeOrJoinedBed = Boolean(
          req.wantsWholeQueenBed ||
          /\b(inteir[ao]|unid[ao]s?|junt[ao]s?|divis[aã]o|emenda|colch[aã]o)\b/i.test(qNorm)
        );
        const bedDetailNote = askedAboutWholeOrJoinedBed
          ? ` Sobre camas: temos ${wholeCount} unidade(s) com cama Queen inteira de fábrica e ${joinedCount} unidade(s) com 2 camas de solteiro que ficam unidas (ou podem ser separadas).`
          : '';
        const msg =
          `Confirme com clareza que temos ${matchedCatalog.length} unidade(s) no nosso catálogo que atendem ao requisito (${req.reasons.join(', ') || 'consultado'}), sujeitas à disponibilidade nas datas desejadas.${bedDetailNote} ` +
          `REGRA: NÃO revele números específicos de flats e NUNCA pergunte proativamente se o cliente quer cama Queen inteira vs 2 solteiro unidas. Peça as datas de entrada e saída (e os demais itens faltantes entre 1 ou 2 pessoas, com ou sem café, e cama Queen ou 2 camas de solteiro se forem 2 pessoas) para checar se há unidade com essa característica livre e já passar o orçamento exato.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            com_datas: false,
            possui_no_catalogo: true,
            quantidade_no_catalogo: matchedCatalog.length,
            requisitos: req.reasons,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const msgNone =
        `Informe com total transparência que no momento nenhum dos nossos flats possui "${req.reasons.join(', ') || args.caracteristica_extra || 'essa característica específica'}" cadastrado. ` +
        `Destaque brevemente o que oferecemos no padrão (apenas o que tiver relação com a pergunta, sem despejar lista inteira) e pergunte se gostaria de consultar disponibilidade mesmo assim informando datas, quantidade de pessoas (1 ou 2) e se prefere com ou sem café.`;
      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          com_datas: false,
          possui_no_catalogo: false,
          quantidade_no_catalogo: 0,
          requisitos: req.reasons,
        },
        instrucao_para_ia: msgNone,
        instrucao_resposta_ia: msgNone,
      };
    } catch (error) {
      const msg = 'Informe ao cliente que você vai confirmar esse detalhe específico do flat com a administração e retorne em instantes.';
      return { status: 'ERRO_REQUER_HUMANO', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
    }
  },
};

export const consultarDisponibilidadeTool = {
  name: 'consultar_disponibilidade',
  description:
    'Consulta a disponibilidade real de 1 ou múltiplos flats na CorpFlats considerando o Raio-X real de cada unidade (micro-ondas, liquidificador, ar Split/Janela, cama Queen inteira vs 2 solteiro, andar, flat específico). ' +
    'Deve ser chamada sempre que um cliente perguntar se há vaga para 1 ou vários flats ou quiser cotar datas.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      data_checkin: { type: 'STRING', description: 'Data desejada de check-in no formato YYYY-MM-DD.' },
      data_checkout: { type: 'STRING', description: 'Data desejada de check-out no formato YYYY-MM-DD.' },
      quantidade_hospedes: { type: 'NUMBER', description: 'Quantidade de hóspedes informada pelo cliente (1 ou 2 por flat).' },
      quantidade_flats: { type: 'NUMBER', description: 'Quantidade de flats desejados no pacote (padrão: 1).' },
      incluir_cafe: { type: 'BOOLEAN', description: 'Preferência de café da manhã se já informada pelo cliente (true=com café, false=sem café).' },
      preferencia_cama: { type: 'STRING', description: 'Preferência de cama: queen (padrão) ou solteiro (2 camas de solteiro). NUNCA pergunte proativamente por cama inteira vs unidas.' },
      flat_especifico: { type: 'STRING', description: 'Número do flat específico solicitado (ex: "712").' },
      andar_especifico: { type: 'NUMBER', description: 'Andar específico solicitado (ex: 10).' },
      preferencia_andar: { type: 'STRING', description: 'Preferência de andar: alto, medio ou baixo.' },
      precisa_microondas: { type: 'BOOLEAN', description: 'true se o cliente pediu flat com micro-ondas.' },
      precisa_liquidificador: { type: 'BOOLEAN', description: 'true se o cliente pediu flat com liquidificador.' },
      tipo_ar_condicionado: { type: 'STRING', description: 'split ou janela.' },
      cama_inteira: { type: 'BOOLEAN', description: 'SOMENTE true se o cliente espontaneamente exigiu cama Queen inteira (sem união). NUNCA pergunte proativamente ao cliente.' },
      caracteristica_extra: { type: 'STRING', description: 'Outra característica específica do Raio-X solicitada pelo cliente.' },
      flats: {
        type: 'ARRAY',
        description: 'Lista opcional quando o cliente pedir múltiplos flats com datas, ocupação, camas ou requisitos diferentes por flat.',
        items: {
          type: 'OBJECT',
          properties: {
            data_checkin: { type: 'STRING' },
            data_checkout: { type: 'STRING' },
            quantidade_hospedes: { type: 'NUMBER' },
            incluir_cafe: { type: 'BOOLEAN' },
            preferencia_cama: { type: 'STRING' },
            flat_especifico: { type: 'STRING' },
            andar_especifico: { type: 'NUMBER' },
            preferencia_andar: { type: 'STRING' },
            precisa_microondas: { type: 'BOOLEAN' },
            precisa_liquidificador: { type: 'BOOLEAN' },
            tipo_ar_condicionado: { type: 'STRING' },
            cama_inteira: { type: 'BOOLEAN' },
            caracteristica_extra: { type: 'STRING' },
          },
        },
      },
    },
    required: ['data_checkin', 'data_checkout'],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const extraBedEnabled = Boolean(db?.siteConfig?.extraBedConfig?.enabled);
      const maxGuestsPerFlat = extraBedEnabled ? 3 : 2;
      const requestedFlatsCount = Array.isArray(args.flats) && args.flats.length >= 2
        ? args.flats.length
        : Math.max(1, Number(args.quantidade_flats || 1));

      if (requestedFlatsCount >= 2) {
        const defaultIn = String(args.data_checkin || '').slice(0, 10);
        const defaultOut = String(args.data_checkout || '').slice(0, 10);
        const items = Array.isArray(args.flats) && args.flats.length >= 2
          ? args.flats
          : Array.from({ length: requestedFlatsCount }, (_, i) => {
              const totalPax = Math.max(requestedFlatsCount, Number(args.quantidade_hospedes || requestedFlatsCount));
              const basePax = Math.floor(totalPax / requestedFlatsCount);
              const rem = totalPax % requestedFlatsCount;
              return {
                data_checkin: defaultIn,
                data_checkout: defaultOut,
                quantidade_hospedes: Math.min(maxGuestsPerFlat, basePax + (i < rem ? 1 : 0)),
                preferencia_cama: args.preferencia_cama || 'casal',
                precisa_microondas: args.precisa_microondas,
                tipo_ar_condicionado: args.tipo_ar_condicionado,
                cama_inteira: args.cama_inteira,
              };
            });

        const nowMsMulti = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
        const bedCfgMulti = db?.siteConfig?.bedConfig || {};
        const allocatedBatch = [];

        for (let idx = 0; idx < items.length; idx++) {
          const it = items[idx] || {};
          const fIn = String(it.data_checkin || defaultIn).slice(0, 10);
          const fOut = String(it.data_checkout || defaultOut).slice(0, 10);
          const fDiarias = diffDays(fIn, fOut);
          const fPax = Math.max(1, Number(it.quantidade_hospedes || 1));
          if (!fIn || !fOut || fDiarias <= 0) {
            const msg = `Peça ao cliente para confirmar as datas válidas de entrada e saída do Flat ${idx + 1}.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'DATAS_INVALIDAS', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          if (fPax > maxGuestsPerFlat) {
            const msg = `Explique ao cliente que cada flat comporta até ${maxGuestsPerFlat} hóspedes (Flat ${idx + 1} solicitado para ${fPax}). Sugira redistribuir ou acrescentar mais 1 flat ao pacote.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'CAPACIDADE_MAXIMA_EXCEDIDA', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          const itemReq = normalizeFlatRequirements({ ...it, preferencia_cama: it.preferencia_cama || args.preferencia_cama });
          if (itemReq.wantsTwin && bedCfgMulti.allowTwinBeds === false) {
            const msgTwinOff =
              'Informe ao cliente que no momento todos os flats estão configurados com cama Queen de casal (a montagem com 2 camas de solteiro está indisponível). Pergunte se a cama Queen atende.';
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'CAMAS_SOLTEIRO_INDISPONIVEIS', instrucao_para_ia: msgTwinOff, instrucao_resposta_ia: msgTwinOff };
          }

          const itemStopSell = evaluateStayPlanStopSell(db, fIn, fOut);
          if (itemStopSell.allPlansClosed) {
            const msgClosed = `Informe com empatia ao cliente que as vendas estão temporariamente fechadas para o período ${fIn} a ${fOut} (Flat ${idx + 1}). Pergunte se há flexibilidade nas datas.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'PERIODO_FECHADO_STOP_SELL',
              dados: { data_checkin: fIn, data_checkout: fOut, flat_ordem: idx + 1 },
              instrucao_para_ia: msgClosed,
              instrucao_resposta_ia: msgClosed,
            };
          }
          const explicitItemCafe = it.incluir_cafe !== undefined ? it.incluir_cafe : args.incluir_cafe;
          if (explicitItemCafe === true && itemStopSell.comCafeClosed) {
            const msgBfOff = itemStopSell.semCafeAvailable
              ? `Informe com transparência ao cliente que para o Flat ${idx + 1} (${fIn} a ${fOut}) o plano Com Café da Manhã está fechado/indisponível nestas datas, mas temos disponibilidade no plano Somente Hospedagem (Sem Café). Pergunte se podemos cotar Sem Café.`
              : `Informe com empatia que as vendas estão fechadas para o período ${fIn} a ${fOut} (Flat ${idx + 1}).`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'PLANO_COM_CAFE_FECHADO_STOP_SELL',
              dados: { data_checkin: fIn, data_checkout: fOut, plano_bloqueado: 'com_cafe', plano_alternativo_disponivel: itemStopSell.semCafeAvailable ? 'sem_cafe' : null, datas_bloqueadas: itemStopSell.comCafeBlockedDates },
              instrucao_para_ia: msgBfOff,
              instrucao_resposta_ia: msgBfOff,
            };
          }
          if (explicitItemCafe === false && itemStopSell.semCafeClosed) {
            const msgRoOff = itemStopSell.comCafeAvailable
              ? `Informe com transparência ao cliente que para o Flat ${idx + 1} (${fIn} a ${fOut}) o plano Sem Café está fechado/indisponível nestas datas, mas temos disponibilidade no plano Com Café da Manhã. Pergunte se podemos cotar Com Café.`
              : `Informe com empatia que as vendas estão fechadas para o período ${fIn} a ${fOut} (Flat ${idx + 1}).`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'PLANO_SEM_CAFE_FECHADO_STOP_SELL',
              dados: { data_checkin: fIn, data_checkout: fOut, plano_bloqueado: 'sem_cafe', plano_alternativo_disponivel: itemStopSell.comCafeAvailable ? 'com_cafe' : null, datas_bloqueadas: itemStopSell.semCafeBlockedDates },
              instrucao_para_ia: msgRoOff,
              instrucao_resposta_ia: msgRoOff,
            };
          }

          const overlappingAllocated = allocatedBatch
            .filter((prev) => fIn < prev.checkout && fOut > prev.checkin)
            .map((prev) => prev.flatNumber);

          const searchMulti = findAvailableFlatsWithRequirements(db, {
            checkin: fIn,
            checkout: fOut,
            requirements: itemReq,
            excludeFlatNumbers: overlappingAllocated,
            nowMs: nowMsMulti,
          });

          if (searchMulti.matchingAvailable.length === 0) {
            const altDesc = searchMulti.alternatives.map((a) => a.descricao).join(' ');
            const msg = itemReq.hasSpecificRequirement && searchMulti.allAvailable.length > 0
              ? `Informe com transparência que para o Flat ${idx + 1} (${fIn} a ${fOut}) não há unidade livre com o requisito solicitado (${itemReq.reasons.join(', ')}). ${altDesc}`
              : `Informe com empatia que não há disponibilidade simultânea para o Flat ${idx + 1} no período ${fIn} a ${fOut} (temos ${allocatedBatch.length} flat(s) livres nesse intervalo).`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: itemReq.hasSpecificRequirement && searchMulti.allAvailable.length > 0 ? 'REQUISITO_FLAT_INDISPONIVEL' : 'SEM_DISPONIBILIDADE_MULTI_FLAT',
              dados: { flats_solicitados: items.length, flats_atendidos: allocatedBatch.length, alternativas: searchMulti.alternatives.map((a) => a.descricao) },
              instrucao_para_ia: msg,
              instrucao_resposta_ia: msg,
            };
          }

          const chosen = searchMulti.matchingAvailable[0];
          allocatedBatch.push({
            flatNumber: chosen.profile.number,
            checkin: fIn,
            checkout: fOut,
            hospedes: fPax,
            cama: itemReq.wantsTwin ? 'solteiro' : 'casal',
            requisitos: itemReq.reasons,
          });
        }

        const resumo = allocatedBatch
          .map((a, i) => `Flat ${i + 1} (${a.checkin} a ${a.checkout}, ${a.hospedes} pax, cama ${a.cama}${a.requisitos.length ? `, com ${a.requisitos.join(', ')}` : ''})`)
          .join('; ');
        const msg =
          `Confirme com entusiasmo que temos disponibilidade para os *${allocatedBatch.length} flats* em pacote unificado (pagamento único para o solicitante): ${resumo}. ` +
          `REGRA: NÃO informe números específicos de flats antes do pagamento (exceto se o cliente pediu um número específico). ` +
          `Pergunte os dados faltantes (se prefere com ou sem café da manhã e confirmação de cama Queen ou 2 solteiro nos flats com 2 pessoas) para calcular o orçamento exato.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: { quantidade_flats: allocatedBatch.length, alocacao_sugerida: allocatedBatch },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const checkin = String(args.data_checkin || '').slice(0, 10);
      const checkout = String(args.data_checkout || '').slice(0, 10);
      const intake = evaluateReservationIntakeCompleteness(args, { requireBreakfast: true });
      const hospedes = intake.pax;
      const diarias = diffDays(checkin, checkout);

      if (!checkin || !checkout || diarias <= 0) {
        const msg =
          'Explique educadamente ao cliente que a data de saída precisa ser posterior à data de entrada e peça para confirmar as datas desejadas de check-in e check-out.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DATAS_INVALIDAS',
          dados: { data_checkin: checkin, data_checkout: checkout },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (hospedes > maxGuestsPerFlat) {
        const flatsSug = Math.ceil(hospedes / maxGuestsPerFlat);
        const msg =
          hospedes === 3 && !extraBedEnabled
            ? 'Explique educadamente ao cliente que o padrão oficial dos nossos flats comporta até 2 hóspedes. Pergunte se ele prefere que você cote um pacote unificado de 2 apartamentos (com 1 único PIX) ou consulte a gerência para verificar exceção.'
            : `Explique ao cliente que cada flat comporta até ${maxGuestsPerFlat} hóspedes com conforto. ` +
              `Para ${hospedes} pessoas, ofereça montar um pacote unificado de *${flatsSug} flats* com pagamento único e pergunte se pode cotar dessa forma.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: hospedes === 3 && !extraBedEnabled ? 'TERCEIRO_HOSPEDE_REQUER_EXCECAO' : 'CAPACIDADE_MAXIMA_EXCEDIDA',
          dados: { quantidade_solicitada: hospedes, capacidade_maxima_por_flat: maxGuestsPerFlat, flats_sugeridos_pacote: flatsSug },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const nowEffective = new Date(Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0));
      const nowMs = nowEffective.getTime();
      const brtDateStr = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(nowEffective);
      const brtTimeParts = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(nowEffective);
      const brtHhMm = `${String(brtTimeParts.find((p) => p.type === 'hour')?.value || '00').padStart(2, '0')}:${String(brtTimeParts.find((p) => p.type === 'minute')?.value || '00').padStart(2, '0')}`;

      if (extraBedEnabled && hospedes >= 3 && checkin === brtDateStr) {
        const extraCutoffTime = `${String(Number(db?.siteConfig?.extraBedConfig?.cutoffHour) || 12).padStart(2, '0')}:00`;
        if (brtHhMm >= extraCutoffTime) {
          const msg = `Explique educadamente ao cliente que para reservas com check-in hoje após as ${extraCutoffTime}, a lotação é limitada a até 2 hóspedes por flat.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'CORTE_TERCEIRO_HOSPEDE_MESMO_DIA',
            dados: { data_checkin: checkin, horario_corte: extraCutoffTime },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      const req = normalizeFlatRequirements(args);
      const bedCfg = db?.siteConfig?.bedConfig || {};
      const twinCutoffTime = String(bedCfg.twinSameDayCutoffTime || '12:00');
      const hasCanonTwin = db?.tariffSettings?.twinSurchargePerNight !== undefined && Number.isFinite(Number(db.tariffSettings.twinSurchargePerNight));
      const twinFeeAmount = hasCanonTwin ? Math.max(0, Number(db.tariffSettings.twinSurchargePerNight)) : Number(bedCfg.twinFeeAmount ?? 20);
      const twinFeeType = hasCanonTwin ? 'per_night' : (bedCfg.twinFeeType || 'per_night');

      if (req.wantsTwin) {
        if (bedCfg.allowTwinBeds === false) {
          const msg =
            'Informe ao cliente que no momento todos os flats estão configurados com cama Queen de casal (a montagem com 2 camas de solteiro está indisponível). Pergunte se a cama Queen atende.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'CAMAS_SOLTEIRO_INDISPONIVEIS',
            dados: { data_checkin: checkin, data_checkout: checkout },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
        if (checkin === brtDateStr && brtHhMm >= twinCutoffTime) {
          const msg =
            `Explique educadamente ao cliente que, para reservas com check-in no mesmo dia, a montagem com 2 camas de solteiro precisa ser solicitada até as ${twinCutoffTime} por conta do preparo da governança. ` +
            `Informe que temos disponibilidade imediata com cama Queen de casal para hoje e pergunte se podemos seguir assim.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'CORTE_CAMAS_SOLTEIRO_MESMO_DIA',
            dados: { data_checkin: checkin, horario_corte: twinCutoffTime },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      const singleStopSell = evaluateStayPlanStopSell(db, checkin, checkout);
      if (singleStopSell.allPlansClosed) {
        const msgClosed =
          `Informe ao cliente com empatia que as vendas estão temporariamente fechadas para o período de ${checkin} a ${checkout}. ` +
          `Pergunte se ele possui flexibilidade de datas para verificarmos disponibilidade.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PERIODO_FECHADO_STOP_SELL',
          dados: { data_checkin: checkin, data_checkout: checkout, unidades_disponiveis: 0 },
          instrucao_para_ia: msgClosed,
          instrucao_resposta_ia: msgClosed,
        };
      }
      if (args.incluir_cafe === true && singleStopSell.comCafeClosed) {
        const msgBfClosed = singleStopSell.semCafeAvailable
          ? `Informe com transparência ao cliente que o plano *Com Café da Manhã* não está disponível para o período de ${checkin} a ${checkout}, mas temos disponibilidade no plano *Somente Hospedagem (Sem Café)*. Pergunte se ele deseja seguir com a cotação Sem Café.`
          : `Informe com empatia que o período de ${checkin} a ${checkout} está fechado para reservas no momento.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PLANO_COM_CAFE_FECHADO_STOP_SELL',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            plano_bloqueado: 'com_cafe',
            datas_bloqueadas: singleStopSell.comCafeBlockedDates,
            plano_alternativo_disponivel: singleStopSell.semCafeAvailable ? 'sem_cafe' : null,
          },
          instrucao_para_ia: msgBfClosed,
          instrucao_resposta_ia: msgBfClosed,
        };
      }
      if (args.incluir_cafe === false && singleStopSell.semCafeClosed) {
        const msgRoClosed = singleStopSell.comCafeAvailable
          ? `Informe com transparência ao cliente que o plano *Sem Café* não está disponível para o período de ${checkin} a ${checkout}, mas temos disponibilidade no plano *Com Café da Manhã Incluso*. Pergunte se ele deseja cotar Com Café.`
          : `Informe com empatia que o período de ${checkin} a ${checkout} está fechado para reservas no momento.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PLANO_SEM_CAFE_FECHADO_STOP_SELL',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            plano_bloqueado: 'sem_cafe',
            datas_bloqueadas: singleStopSell.semCafeBlockedDates,
            plano_alternativo_disponivel: singleStopSell.comCafeAvailable ? 'com_cafe' : null,
          },
          instrucao_para_ia: msgRoClosed,
          instrucao_resposta_ia: msgRoClosed,
        };
      }

      const searchSingle = findAvailableFlatsWithRequirements(db, {
        checkin,
        checkout,
        requirements: req,
        nowMs,
      });
      const availableAllFlats = searchSingle.allAvailable;
      const availableFlats = searchSingle.matchingAvailable;

      if (availableFlats.length === 0) {
        if (req.wantsTwin && availableAllFlats.length > 0 && !req.hasSpecificRequirement) {
          const msgTwinEsgotado =
            `Informe ao cliente que para o período de ${checkin} a ${checkout} as unidades que comportam 2 camas de solteiro já estão ocupadas, ` +
            `mas temos flats disponíveis com cama Queen de casal. Pergunte se ele deseja cotar na configuração Queen.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'SEM_DISPONIBILIDADE_CAMAS_SOLTEIRO',
            dados: { data_checkin: checkin, data_checkout: checkout, unidades_queen_disponiveis: availableAllFlats.length },
            instrucao_para_ia: msgTwinEsgotado,
            instrucao_resposta_ia: msgTwinEsgotado,
          };
        }
        if (req.hasSpecificRequirement && availableAllFlats.length > 0) {
          const altDesc = searchSingle.alternatives.map((a) => a.descricao).join(' ');
          const msgReqIndisp =
            `Informe com transparência ao cliente que para ${checkin} a ${checkout} não temos unidade disponível que atenda ao pedido (${req.reasons.join(', ')}). ` +
            `${altDesc || `Porém temos ${availableAllFlats.length} outra(s) unidade(s) livre(s) nessas datas.`} Pergunte se ele deseja seguir com uma das alternativas disponíveis ou verificar outras datas.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'REQUISITO_FLAT_INDISPONIVEL',
            dados: {
              data_checkin: checkin,
              data_checkout: checkout,
              requisitos_solicitados: req.reasons,
              unidades_disponiveis_outras: availableAllFlats.length,
              alternativas_disponiveis: searchSingle.alternatives.map((a) => a.descricao),
            },
            instrucao_para_ia: msgReqIndisp,
            instrucao_resposta_ia: msgReqIndisp,
          };
        }
        const msg =
          `Informe ao cliente com empatia que estamos com 100% de ocupação para o período de ${checkin} a ${checkout}. ` +
          `Pergunte se ele possui flexibilidade nas datas ou se deseja deixar o contato na lista de prioridade caso surja desistência.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_DISPONIBILIDADE_NO_PERIODO',
          dados: { data_checkin: checkin, data_checkout: checkout, unidades_disponiveis: 0 },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const listaFlats = availableFlats.slice(0, 5).map((e) => e.profile.number);
      const allowRevealFlat = Boolean(req.flatNumber);

      // Guarda de Reserva Existente (PRE_CHECKIN / IN_STAY): se o hóspede JÁ possui reserva ativa/futura
      // exatamente para estas datas e pediu um flat específico (ex: "Gostaria do flat 907"),
      // NUNCA abrir fluxo de nova reserva nem perguntar 1/2/3 (pessoas/café/cama) — orientar realocação direta!
      const existingActiveRes = context?.reserva_ativa || context?.reserva_atual || null;
      const isSameDatesAsExistingReservation = Boolean(
        !context?.runtime?.isReservationAssistantMode &&
        existingActiveRes &&
        (context?.estado_atual === 'PRE_CHECKIN' || context?.estado_atual === 'IN_STAY_CONCIERGE') &&
        String(existingActiveRes.data_checkin || '').slice(0, 10) === checkin &&
        String(existingActiveRes.data_checkout || '').slice(0, 10) === checkout
      );
      if (isSameDatesAsExistingReservation && allowRevealFlat) {
        const currentFlatLabel = existingActiveRes.nome_imovel || `Flat ${existingActiveRes.imovel_id || ''}`;
        const existingCode = existingActiveRes.id || existingActiveRes.codigo || '';
        const preCheckinDoneExisting = existingActiveRes.status_pre_checkin_fnrh === 'CONCLUIDO';
        const msgReallocGuide =
          `ATENÇÃO: Este hóspede JÁ possui a reserva confirmada *${existingCode}* exatamente para ${checkin} a ${checkout} (atualmente alocada no ${currentFlatLabel}). ` +
          `O *Flat ${req.flatNumber}* está LIVRE nesse período! ` +
          `NÃO abra fluxo de nova reserva, NÃO diga que "deixou reservado para garantir" e NÃO pergunte quantidade de hóspedes, café da manhã ou configuração de cama. ` +
          `Se o hóspede solicitou ficar ou trocar para o Flat ${req.flatNumber}, chame IMEDIATAMENTE \`reallocateReservationFlat\` (reservationId: "${existingCode}", targetFlatNumber: "${req.flatNumber}") para efetivar a troca na reserva existente.` +
          (preCheckinDoneExisting
            ? ` (Lembrete: o Pré-Check-in Digital desta reserva JÁ ESTÁ CONCLUÍDO — não peça para preencher/adiantar novamente.)`
            : '') +
          ` Só inicie uma nova reserva se o cliente pedir explicitamente um segundo flat ou outra reserva adicional.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            diarias,
            unidades_disponiveis: availableFlats.length,
            flat_solicitado_disponivel: true,
            flat_solicitado: String(req.flatNumber),
            reserva_existente_mesmas_datas: existingCode,
            acao_recomendada: 'reallocateReservationFlat',
          },
          instrucao_para_ia: msgReallocGuide,
          instrucao_resposta_ia: msgReallocGuide,
        };
      }

      const notaTwin = req.wantsTwin && twinFeeAmount > 0
        ? ` Informe que a montagem com 2 camas de solteiro está disponível mediante adicional de R$ ${twinFeeAmount.toFixed(2)} (${twinFeeType === 'per_night' ? 'por diária' : 'por estadia'}).`
        : '';
      const notaReq = req.hasSpecificRequirement
        ? (allowRevealFlat
            ? ` Confirme que o *Flat ${req.flatNumber}* está disponível e será travado na pré-reserva!`
            : ` Confirme que temos unidade disponível atendendo ao requisito (${req.reasons.join(', ')}) e que o quarto ficará travado na reserva — NÃO informe o número específico do flat antes do pagamento.`)
        : ` NÃO informe números específicos de flats antes do pagamento.`;

      const onlySemCafeOpen = singleStopSell.comCafeClosed && singleStopSell.semCafeAvailable;
      const onlyComCafeOpen = singleStopSell.semCafeClosed && singleStopSell.comCafeAvailable;
      const notaPlanoRestrito = onlySemCafeOpen
        ? ' ATENÇÃO OBRIGATÓRIA: O plano *Com Café da Manhã* está FECHADO (Stop-Sell) nestas datas; SOMENTE o plano *Somente Hospedagem (Sem Café)* está disponível — NÃO ofereça nem pergunte sobre café da manhã para este período e avise claramente que nestas datas a hospedagem está disponível apenas Sem Café.'
        : onlyComCafeOpen
          ? ' ATENÇÃO OBRIGATÓRIA: O plano *Sem Café* está FECHADO (Stop-Sell) nestas datas; SOMENTE o plano *Com Café da Manhã* está disponível — NÃO ofereça Sem Café para este período.'
          : '';

      const faltantesSemDatas = intake.missing.filter((m) => {
        if (m.includes('datas')) return false;
        if ((onlySemCafeOpen || onlyComCafeOpen) && /caf[eé]/i.test(m)) return false;
        return true;
      });
      const perguntaFaltantes = faltantesSemDatas.length > 0
        ? ` Pergunte de forma natural APENAS os dados que ainda faltam para calcular o orçamento exato: ${faltantesSemDatas.join(', ')}.`
        : ` Todos os dados já estão completos — chame imediatamente \`calcular_orcamento\`${onlySemCafeOpen ? ' (com incluir_cafe=false)' : onlyComCafeOpen ? ' (com incluir_cafe=true)' : ''} para informar o valor exato!`;

      const msg =
        `Confirme com entusiasmo que temos disponibilidade para o período de ${checkin} a ${checkout} (${diarias} diária(s))` +
        `${intake.hasGuests ? ` para ${hospedes} pessoa(s)` : ''}.${notaReq}${notaTwin}${notaPlanoRestrito}${perguntaFaltantes} (Nunca mencione isenção de taxa de limpeza).`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          data_checkin: checkin,
          data_checkout: checkout,
          diarias,
          quantidade_hospedes: hospedes,
          unidades_disponiveis: availableFlats.length,
          total_unidades_livres_periodo: availableAllFlats.length,
          planos_disponiveis: [
            ...(singleStopSell.comCafeAvailable ? ['com_cafe'] : []),
            ...(singleStopSell.semCafeAvailable ? ['sem_cafe'] : []),
          ],
          planos_fechados: [
            ...(singleStopSell.comCafeClosed ? ['com_cafe'] : []),
            ...(singleStopSell.semCafeClosed ? ['sem_cafe'] : []),
          ],
          flats_sugeridos: listaFlats,
          atende_requisitos: req.reasons,
          flat_sera_travado: req.shouldLockFlat,
          dados_faltantes_orcamento: faltantesSemDatas,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Lead Comercial',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar consultar_disponibilidade: ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao cliente informando que o calendário apresentou uma instabilidade rápida e que a recepção já foi acionada para confirmar a disponibilidade em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

function resolveAgentLivePricingQuote(db, checkin, checkout, hospedes, preferenciaCama = 'casal', crmOpts = null) {
  const diarias = Math.max(1, diffDays(checkin, checkout));
  const wbpState = db ? WbpPricingManager.getPricingState(db) : null;
  const wbpSettings = wbpState?.settings || {};
  const tarSettings = db?.tariffSettings || {};
  const siteCfg = db?.siteConfig || {};
  const bedCfg = siteCfg.bedConfig || {};

  const prefNorm = String(preferenciaCama || '').trim().toLowerCase();
  const wantsTwin =
    prefNorm === 'solteiro' ||
    prefNorm.includes('solteiro') ||
    prefNorm.includes('twin') ||
    prefNorm.includes('duas');
  const hasCanonicalTwinPerNight =
    tarSettings.twinSurchargePerNight !== undefined && Number.isFinite(Number(tarSettings.twinSurchargePerNight));
  const twinFeeUnit = hasCanonicalTwinPerNight
    ? Math.max(0, Number(tarSettings.twinSurchargePerNight))
    : Number(bedCfg.twinFeeAmount ?? bedCfg.twinPreparationFeeAmount ?? 20);
  const twinFeeType = hasCanonicalTwinPerNight
    ? 'per_night'
    : (bedCfg.twinFeeType || bedCfg.twinPreparationFeeType || 'per_night');
  const twinFee =
    wantsTwin && twinFeeUnit > 0
      ? Number((twinFeeType === 'per_night' ? twinFeeUnit * diarias : twinFeeUnit).toFixed(2))
      : 0.0;

  const valorCafeInternoPorPessoaDia = Number(
    tarSettings.breakfastSurchargePerGuest ??
    siteCfg.pricing?.breakfastSurchargePerGuest ??
    wbpSettings.breakfastSurchargePerGuest ??
    20.0
  );
  const extraBedUnit = Number(
    wbpSettings.extraBedFee ??
    siteCfg.extraBedConfig?.feeAmount ??
    60.0
  );
  const cardMarkupPercent = Number(
    siteCfg.pricing?.cardMarkupPercent ??
    tarSettings.cardMarkupPercent ??
    5.0
  );

  // ── PRIORIDADE ABSOLUTA: Tarifa Fixa Acordada no CRM (Hóspede PF ou Empresa PJ / Solicitante) ──
  let crmFixedTariff = null;
  if (db && crmOpts && (crmOpts.phone || crmOpts.guestId || crmOpts.companyId || crmOpts.guestName)) {
    crmFixedTariff = resolveCrmFixedTariffForContact(db, {
      phone: crmOpts.phone || '',
      guestId: crmOpts.guestId ?? null,
      guestName: crmOpts.guestName || '',
      companyId: crmOpts.companyId ?? null,
      checkin,
      checkout,
      nights: diarias,
      guestCount: hospedes,
      includeBreakfast: Boolean(crmOpts.includeBreakfast),
      wantsTwin,
      defaultBreakfastPerGuestPerDay: valorCafeInternoPorPessoaDia,
      defaultExtraBedFee: extraBedUnit,
      cardMarkupPercent,
      twinFee,
    });
  }

  if (crmFixedTariff?.hasFixedRate) {
    const totalComCafePix = crmFixedTariff.totalComCafePix;
    const totalSemCafePix = crmFixedTariff.totalSemCafePix;
    const totalComCafeCartao = computeCardAmountFromPix(totalComCafePix, cardMarkupPercent);
    const totalSemCafeCartao = computeCardAmountFromPix(totalSemCafePix, cardMarkupPercent);
    return {
      diarias,
      wantsTwin,
      twinFee: crmFixedTariff.twinFee,
      valorCafeInternoPorPessoaDia,
      adicionalTerceiroHospedeTotal: 0,
      taxaLimpezaSemCafe: crmFixedTariff.cleaningFee,
      taxaLimpezaComCafe: crmFixedTariff.cleaningFee,
      cardMarkupPercent,
      descontoDuracaoPct: 0,
      faixaDescontoLabel: null,
      economiaDesconto: 0,
      diariaMediaSemCafe: crmFixedTariff.diariaMediaSemCafe,
      diariaMediaComCafe: crmFixedTariff.diariaMediaComCafe,
      discountedNightlyRates: crmFixedTariff.semCafeNightlyRates,
      comCafeNightlyRates: crmFixedTariff.comCafeNightlyRates,
      totalComCafePix,
      totalComCafeCartao,
      descontoPixComCafe: Number((totalComCafeCartao - totalComCafePix).toFixed(2)),
      totalSemCafePix,
      totalSemCafeCartao,
      descontoPixSemCafe: Number((totalSemCafeCartao - totalSemCafePix).toFixed(2)),
      crmFixedTariff,
      isCrmFixedRate: true,
      requiresManagerPaymentValidation: Boolean(crmFixedTariff.requiresManagerPaymentValidation),
      defaultPaymentMode: crmFixedTariff.defaultPaymentMode || 'pix_antecipado',
    };
  }

  const comCafeExtraGuestNet = Number(
    tarSettings.comCafeExtraGuestNet ??
    wbpSettings.comCafeExtraGuestNet ??
    valorCafeInternoPorPessoaDia ??
    20.0
  );
  const independentComCafeBase = Number(
    tarSettings.comCafeBaseRate ??
    wbpSettings.comCafeBaseRate ??
    0
  );
  const hasIndependentComCafeRate = Number.isFinite(independentComCafeBase) && independentComCafeBase > 0;
  const comCafeOverridesMap =
    tarSettings.comCafeOverrides && typeof tarSettings.comCafeOverrides === 'object'
      ? tarSettings.comCafeOverrides
      : {};
  const extraBedType = siteCfg.extraBedConfig?.feeType || 'per_stay';
  const adicionalTerceiroHospedeTotal = hospedes >= 3
    ? (extraBedType === 'per_night' ? Number((extraBedUnit * diarias).toFixed(2)) : extraBedUnit)
    : 0.0;

  const roomOnlyPlanCfg = siteCfg.ratePlans?.room_only || {};
  const semCafeCleanNet = Number(tarSettings.cleaningFeeNet ?? roomOnlyPlanCfg.cleaningFeeAmount ?? 50.0);
  const taxaLimpezaSemCafe = roomOnlyPlanCfg.cleaningFeeEnabled === false
    ? 0.0
    : Math.max(0, semCafeCleanNet);

  const stayDiscounts = tarSettings.stayDiscounts || {
    weeklyPct: 0.1,
    biweeklyPct: 0.15,
    monthlyPct: 0.25,
  };

  let descontoDuracaoPct = 0;
  let faixaDescontoLabel = null;
  if (diarias >= 30) {
    descontoDuracaoPct = Number(stayDiscounts.monthlyPct ?? 0.25);
    faixaDescontoLabel = 'Pacote Mensal (30+ diárias)';
  } else if (diarias >= 15) {
    descontoDuracaoPct = Number(stayDiscounts.biweeklyPct ?? 0.15);
    faixaDescontoLabel = 'Pacote Quinzenal (15+ diárias)';
  } else if (diarias >= 7) {
    descontoDuracaoPct = Number(stayDiscounts.weeklyPct ?? 0.1);
    faixaDescontoLabel = 'Pacote Semanal (7+ diárias)';
  }

  const sebraeCalc = wbpState ? calculateSebraeRate(wbpSettings) : { tarifaMinima: 216.49 };
  const overrides = Array.isArray(db?.tariffOverrides) ? db.tariffOverrides : [];
  const weekendPct = Number(tarSettings.weekendMarkupPct ?? wbpSettings.weekendMarkupPct ?? 0.15);

  const baseNightlyRates = [];
  const baseComCafe1HNightlyRates = [];
  const startObj = new Date(`${checkin}T12:00:00Z`);
  for (let i = 0; i < diarias; i++) {
    const curObj = new Date(startObj.getTime() + i * 86400000);
    const dStr = curObj.toISOString().slice(0, 10);

    const matchedOverride = overrides.find(
      (o) =>
        o &&
        o.date === dStr &&
        String(o.planId || '').toLowerCase().trim() !== 'com_cafe' &&
        (!o.flatId || String(o.flatId).toLowerCase() === 'all') &&
        (!o.channel || ['all', 'direct', 'whatsapp', 'site'].includes(String(o.channel).toLowerCase()))
    );

    let semCafeNight;
    if (matchedOverride && matchedOverride.rate != null) {
      semCafeNight = Number(Number(matchedOverride.rate).toFixed(2));
    } else {
      let baseNight = 216.49;
      if (tarSettings.mode === 'manual' && tarSettings.baseDailyRate != null) {
        baseNight = Number(tarSettings.baseDailyRate);
      } else if (wbpState) {
        const mIdx = curObj.getUTCMonth();
        const customSeason = wbpState.seasonalityOverrides?.[mIdx] ?? wbpState.seasonalityOverrides?.[String(mIdx)];
        const factor = typeof customSeason === 'number'
          ? customSeason
          : (customSeason?.factor != null ? Number(customSeason.factor) : (STANDARD_SEBRAE_SEASONALITY_FACTORS[mIdx]?.factor ?? 1.0));
        baseNight = Number((sebraeCalc.tarifaMinima * factor).toFixed(2));
      }

      const dow = curObj.getUTCDay();
      const isWeekend = dow === 5 || dow === 6;
      const withWeekend = isWeekend ? baseNight * (1 + weekendPct) : baseNight;
      semCafeNight = Number(withWeekend.toFixed(2));
    }
    baseNightlyRates.push(semCafeNight);

    // #INS-122: Tarifário V2.0 Com Café independente (espelha calculateCanonicalDirectStayQuote)
    const directComCafeOv =
      overrides.find(
        (o) =>
          o &&
          o.date === dStr &&
          String(o.planId || '').toLowerCase().trim() === 'com_cafe' &&
          (!o.flatId || String(o.flatId).toLowerCase() === 'all') &&
          ['direct', 'whatsapp', 'site'].includes(String(o.channel || '').toLowerCase()) &&
          Number(o.rate) > 0
      ) ||
      overrides.find(
        (o) =>
          o &&
          o.date === dStr &&
          String(o.planId || '').toLowerCase().trim() === 'com_cafe' &&
          (!o.flatId || String(o.flatId).toLowerCase() === 'all') &&
          (!o.channel || String(o.channel).toLowerCase() === 'all') &&
          Number(o.rate) > 0
      );
    const globalComCafeOv = comCafeOverridesMap[dStr];
    if (directComCafeOv && Number(directComCafeOv.rate) > 0) {
      baseComCafe1HNightlyRates.push({ rate1H: Number(Number(directComCafeOv.rate).toFixed(2)), independent: true });
    } else if (globalComCafeOv !== undefined && globalComCafeOv !== null && Number(globalComCafeOv) > 0) {
      baseComCafe1HNightlyRates.push({ rate1H: Number(Number(globalComCafeOv).toFixed(2)), independent: true });
    } else if (hasIndependentComCafeRate) {
      const dowCc = curObj.getUTCDay();
      const wkndFracCc = Number.isFinite(weekendPct) && weekendPct > 0 ? (weekendPct > 1 ? weekendPct / 100 : weekendPct) : 0;
      const ccWithWknd = (dowCc === 5 || dowCc === 6) ? independentComCafeBase * (1 + wkndFracCc) : independentComCafeBase;
      baseComCafe1HNightlyRates.push({ rate1H: Number(ccWithWknd.toFixed(2)), independent: true });
    } else {
      baseComCafe1HNightlyRates.push({ rate1H: null, independent: false });
    }
  }

  const somaBrutaSemCafe = Number(baseNightlyRates.reduce((acc, r) => acc + r, 0).toFixed(2));
  const discountedNightlyRates = baseNightlyRates.map((r) =>
    descontoDuracaoPct > 0 ? Number((r * (1 - descontoDuracaoPct)).toFixed(2)) : r
  );
  const somaHospedagemSemCafe = Number(discountedNightlyRates.reduce((acc, r) => acc + r, 0).toFixed(2));
  const diariaMediaSemCafe = Number((somaHospedagemSemCafe / diarias).toFixed(2));

  const comCafeNightlyRates = discountedNightlyRates.map((r, idx) => {
    const ccMeta = baseComCafe1HNightlyRates[idx];
    if (ccMeta?.independent && ccMeta.rate1H != null) {
      const rate1HDiscounted =
        descontoDuracaoPct > 0 ? Number((ccMeta.rate1H * (1 - descontoDuracaoPct)).toFixed(2)) : ccMeta.rate1H;
      const extraGuestsAdd = Math.max(0, hospedes - 1) * comCafeExtraGuestNet;
      return Number((rate1HDiscounted + extraGuestsAdd).toFixed(2));
    }
    return Number((r + hospedes * valorCafeInternoPorPessoaDia).toFixed(2));
  });
  const somaHospedagemComCafe = Number(comCafeNightlyRates.reduce((acc, r) => acc + r, 0).toFixed(2));
  const diariaMediaComCafe = Number((somaHospedagemComCafe / diarias).toFixed(2));

  const totalComCafePix = Number((somaHospedagemComCafe + adicionalTerceiroHospedeTotal + twinFee).toFixed(2));
  const totalSemCafePix = Number((somaHospedagemSemCafe + adicionalTerceiroHospedeTotal + taxaLimpezaSemCafe + twinFee).toFixed(2));

  const totalComCafeCartao = computeCardAmountFromPix(totalComCafePix, cardMarkupPercent);
  const totalSemCafeCartao = computeCardAmountFromPix(totalSemCafePix, cardMarkupPercent);

  const economiaDesconto = descontoDuracaoPct > 0
    ? Number((somaBrutaSemCafe - somaHospedagemSemCafe).toFixed(2))
    : 0;

  return {
    diarias,
    wantsTwin,
    twinFee,
    valorCafeInternoPorPessoaDia,
    adicionalTerceiroHospedeTotal,
    taxaLimpezaSemCafe,
    taxaLimpezaComCafe: 0,
    cardMarkupPercent,
    descontoDuracaoPct,
    faixaDescontoLabel,
    economiaDesconto,
    diariaMediaSemCafe,
    diariaMediaComCafe,
    discountedNightlyRates,
    comCafeNightlyRates,
    totalComCafePix,
    totalComCafeCartao,
    descontoPixComCafe: Number((totalComCafeCartao - totalComCafePix).toFixed(2)),
    totalSemCafePix,
    totalSemCafeCartao,
    descontoPixSemCafe: Number((totalSemCafeCartao - totalSemCafePix).toFixed(2)),
    crmFixedTariff: crmFixedTariff || null,
    isCrmFixedRate: false,
    requiresManagerPaymentValidation: Boolean(crmFixedTariff?.requiresManagerPaymentValidation),
    defaultPaymentMode: crmFixedTariff?.defaultPaymentMode || 'pix_antecipado',
  };
}

export const calcularOrcamentoTool = {
  name: 'calcular_orcamento',
  description:
    'Calcula o orçamento oficial completo e detalhado para 1 ou múltiplos flats (suportando datas de check-in/out, ocupação, configuração de cama e café da manhã independentes por flat, consolidando em 1 pagamento único).',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      data_checkin: { type: 'STRING', description: 'Data de check-in no formato YYYY-MM-DD.' },
      data_checkout: { type: 'STRING', description: 'Data de check-out no formato YYYY-MM-DD.' },
      quantidade_hospedes: { type: 'NUMBER', description: 'Quantidade de hóspedes (padrão: 1).' },
      quantidade_flats: { type: 'NUMBER', description: 'Quantidade de flats no pacote (padrão: 1).' },
      incluir_cafe: { type: 'BOOLEAN', description: 'Se deve priorizar o plano com café da manhã servido no quarto.' },
      preferencia_cama: { type: 'STRING', description: 'Preferência opcional de configuração de cama (casal, solteiro, indiferente).' },
      flats: {
        type: 'ARRAY',
        description: 'Configuração opcional por flat quando o pacote tiver 2 ou mais flats.',
        items: {
          type: 'OBJECT',
          properties: {
            data_checkin: { type: 'STRING' },
            data_checkout: { type: 'STRING' },
            quantidade_hospedes: { type: 'NUMBER' },
            incluir_cafe: { type: 'BOOLEAN' },
            preferencia_cama: { type: 'STRING' },
          },
        },
      },
    },
    required: ['data_checkin', 'data_checkout'],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const extraBedEnabled = Boolean(db?.siteConfig?.extraBedConfig?.enabled);
      const maxGuestsPerFlat = extraBedEnabled ? 3 : 2;
      const cardMarkupPct = Number(db?.siteConfig?.pricing?.cardMarkupPercent ?? db?.tariffSettings?.cardMarkupPercent ?? 5.0);
      const requestedFlatsCount = Array.isArray(args.flats) && args.flats.length >= 2
        ? args.flats.length
        : Math.max(1, Number(args.quantidade_flats || 1));

      if (requestedFlatsCount >= 2) {
        const defaultIn = String(args.data_checkin || '').slice(0, 10);
        const defaultOut = String(args.data_checkout || '').slice(0, 10);
        const items = Array.isArray(args.flats) && args.flats.length >= 2
          ? args.flats
          : Array.from({ length: requestedFlatsCount }, (_, i) => {
              const totalPax = Math.max(requestedFlatsCount, Number(args.quantidade_hospedes || requestedFlatsCount));
              const basePax = Math.floor(totalPax / requestedFlatsCount);
              const rem = totalPax % requestedFlatsCount;
              return {
                data_checkin: defaultIn,
                data_checkout: defaultOut,
                quantidade_hospedes: Math.min(maxGuestsPerFlat, basePax + (i < rem ? 1 : 0)),
                incluir_cafe: args.incluir_cafe !== false,
                preferencia_cama: args.preferencia_cama || 'casal',
              };
            });

        let somaEscolhidaPix = 0;
        let somaTodosComCafePix = 0;
        let somaTodosSemCafePix = 0;
        const detalhamento = [];

        for (let idx = 0; idx < items.length; idx++) {
          const it = items[idx] || {};
          const fIn = String(it.data_checkin || defaultIn).slice(0, 10);
          const fOut = String(it.data_checkout || defaultOut).slice(0, 10);
          const fDiarias = diffDays(fIn, fOut);
          const fPax = Math.max(1, Number(it.quantidade_hospedes || 1));
          if (!fIn || !fOut || fDiarias <= 0) {
            const msg = `Peça ao cliente datas válidas de entrada e saída para o Flat ${idx + 1}.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'PERIODO_ORCAMENTO_INVALIDO', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          if (fPax > maxGuestsPerFlat) {
            const msg = `Explique que o Flat ${idx + 1} excede o limite de ${maxGuestsPerFlat} hóspedes por flat e sugira acrescentar mais 1 flat ao pacote.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'CAPACIDADE_POR_FLAT_EXCEDIDA', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          const itemQuoteStopSell = evaluateStayPlanStopSell(db, fIn, fOut);
          if (itemQuoteStopSell.allPlansClosed) {
            const msgClosedQ = `Informe ao cliente que as vendas estão fechadas para o período ${fIn} a ${fOut} (Flat ${idx + 1}).`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'PERIODO_FECHADO_STOP_SELL', instrucao_para_ia: msgClosedQ, instrucao_resposta_ia: msgClosedQ };
          }
          const rawUsaCafe = it.incluir_cafe !== undefined ? Boolean(it.incluir_cafe) : (args.incluir_cafe !== undefined ? Boolean(args.incluir_cafe) : !itemQuoteStopSell.comCafeClosed);
          if (rawUsaCafe && itemQuoteStopSell.comCafeClosed) {
            const msgBfQ = `Informe ao cliente que o plano *Com Café da Manhã* está fechado (indisponível) no período ${fIn} a ${fOut} (Flat ${idx + 1}), mas o plano *Sem Café* está disponível. Pergunte se podemos cotar Sem Café.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'PLANO_COM_CAFE_FECHADO_STOP_SELL', dados: { flat_ordem: idx + 1, datas_bloqueadas: itemQuoteStopSell.comCafeBlockedDates, plano_alternativo_disponivel: 'sem_cafe' }, instrucao_para_ia: msgBfQ, instrucao_resposta_ia: msgBfQ };
          }
          if (!rawUsaCafe && itemQuoteStopSell.semCafeClosed) {
            const msgRoQ = `Informe ao cliente que o plano *Sem Café* está fechado (indisponível) no período ${fIn} a ${fOut} (Flat ${idx + 1}), mas o plano *Com Café da Manhã* está disponível. Pergunte se podemos cotar Com Café.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'PLANO_SEM_CAFE_FECHADO_STOP_SELL', dados: { flat_ordem: idx + 1, datas_bloqueadas: itemQuoteStopSell.semCafeBlockedDates, plano_alternativo_disponivel: 'com_cafe' }, instrucao_para_ia: msgRoQ, instrucao_resposta_ia: msgRoQ };
          }
          const qItem = resolveAgentLivePricingQuote(db, fIn, fOut, fPax, it.preferencia_cama || args.preferencia_cama, {
            phone: context.telefone_remetente,
            guestId: context.hospede?.id,
            guestName: context.hospede?.nome,
            includeBreakfast: rawUsaCafe,
          });
          const usaCafe = rawUsaCafe;
          const unitPix = usaCafe ? qItem.totalComCafePix : qItem.totalSemCafePix;
          const unitCard = usaCafe ? qItem.totalComCafeCartao : qItem.totalSemCafeCartao;

          somaEscolhidaPix = Number((somaEscolhidaPix + unitPix).toFixed(2));
          somaTodosComCafePix = Number((somaTodosComCafePix + qItem.totalComCafePix).toFixed(2));
          somaTodosSemCafePix = Number((somaTodosSemCafePix + qItem.totalSemCafePix).toFixed(2));

          const unitMediaPix = round2Local(unitPix / Math.max(1, fDiarias));
          const unitMediaCard = round2Local(unitCard / Math.max(1, fDiarias));

          detalhamento.push({
            flat_ordem: idx + 1,
            data_checkin: fIn,
            data_checkout: fOut,
            diarias: fDiarias,
            quantidade_hospedes: fPax,
            incluir_cafe: usaCafe,
            preferencia_cama: qItem.wantsTwin ? 'solteiro' : 'casal',
            taxa_camas_solteiro: qItem.twinFee,
            valor_pix: unitPix,
            media_diaria_pix: unitMediaPix,
            valor_cartao: unitCard,
            media_diaria_cartao: unitMediaCard,
          });
        }

        const somaEscolhidaCartao = computeCardAmountFromPix(somaEscolhidaPix, cardMarkupPct);
        const totalDiariasPacote = detalhamento.reduce((acc, d) => acc + Math.max(1, d.diarias), 0);
        const mediaConsolidadaPix = round2Local(somaEscolhidaPix / Math.max(1, totalDiariasPacote));
        const mediaConsolidadaCartao = round2Local(somaEscolhidaCartao / Math.max(1, totalDiariasPacote));
        const knownIdPkgQuote = resolveKnownFullNameForPhone(db, context.telefone_remetente, [context.hospede?.nome]);

        const linhas = detalhamento
          .map((d) => `• Flat ${d.flat_ordem} (${d.data_checkin} a ${d.data_checkout}, ${d.diarias} diária(s), ${d.quantidade_hospedes} pax, ${d.incluir_cafe ? 'Com Café' : 'Sem Café'}, ${d.preferencia_cama === 'solteiro' ? '2 Solteiros' : 'Casal'}): *R$ ${d.valor_pix.toFixed(2)}* no PIX (média de R$ ${d.media_diaria_pix.toFixed(2)}/diária)`)
          .join('\n');
        const msg =
          `Apresente com clareza o orçamento do *Pacote com ${detalhamento.length} Flats (Pagamento Único)*:\n${linhas}\n` +
          `💎 *Total Consolidado no PIX (com desconto): R$ ${somaEscolhidaPix.toFixed(2)}* (média de R$ ${mediaConsolidadaPix.toFixed(2)}/diária por flat) | *Cartão: R$ ${somaEscolhidaCartao.toFixed(2)}* (média de R$ ${mediaConsolidadaCartao.toFixed(2)}/diária por flat).\n` +
          `REGRAS DE APRESENTAÇÃO OBRIGATÓRIAS: NUNCA especifique, discrimine ou mencione "taxa de limpeza" — mostre APENAS o valor total e a média por diária (já com tudo incluso). ` +
          `Destaque que o solicitante paga 1 única vez e pode informar o Hóspede 1 e 2 de cada flat já agora ou depois pelo link único pós-pagamento. ` +
          (knownIdPkgQuote.hasFullName
            ? `O solicitante já está identificado pelo telefone como *${knownIdPkgQuote.fullName}* — NÃO peça o nome completo; apenas pergunte se podemos gerar a pré-reserva unificada em nome de *${knownIdPkgQuote.fullName}*.`
            : `Pergunte se podemos gerar a pré-reserva unificada (pedindo o nome completo do solicitante).`);

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            quantidade_flats: detalhamento.length,
            flats: detalhamento,
            valor_total_pacote_pix: somaEscolhidaPix,
            media_diaria_pacote_pix: mediaConsolidadaPix,
            valor_total_pacote_cartao: somaEscolhidaCartao,
            media_diaria_pacote_cartao: mediaConsolidadaCartao,
            todos_com_cafe_pix: somaTodosComCafePix,
            todos_sem_cafe_pix: somaTodosSemCafePix,
            nome_completo_conhecido: knownIdPkgQuote.fullName || null,
            moeda: 'BRL',
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const checkin = String(args.data_checkin || '').slice(0, 10);
      const checkout = String(args.data_checkout || '').slice(0, 10);
      const enforceIntake = Boolean(context.runtime?.enforceReservationAssistantIntake);
      const intake = evaluateReservationIntakeCompleteness(args, { requireBreakfast: true });
      const hospedes = intake.pax;
      const diarias = diffDays(checkin, checkout);

      if (!checkin || !checkout || diarias <= 0) {
        const msg =
          'Explique ao cliente que para calcular o orçamento exato precisamos das datas válidas de entrada e saída (com saída posterior à entrada).';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PERIODO_ORCAMENTO_INVALIDO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const quoteStopSell = evaluateStayPlanStopSell(db, checkin, checkout);
      if (quoteStopSell.allPlansClosed) {
        const msgClosedSingleQ =
          `Informe ao cliente com empatia que as vendas estão fechadas para o período de ${checkin} a ${checkout}. Pergunte se há flexibilidade nas datas.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PERIODO_FECHADO_STOP_SELL',
          dados: { data_checkin: checkin, data_checkout: checkout },
          instrucao_para_ia: msgClosedSingleQ,
          instrucao_resposta_ia: msgClosedSingleQ,
        };
      }

      const missingFilteredQuote = intake.missing.filter((m) => {
        if ((quoteStopSell.comCafeClosed || quoteStopSell.semCafeClosed) && /caf[eé]/i.test(m)) return false;
        return true;
      });
      if (enforceIntake && missingFilteredQuote.length > 0) {
        const msgFalta =
          `ANTES de informar o orçamento final, pergunte de forma acolhedora e objetiva APENAS os dados que ainda faltam: ${missingFilteredQuote.join(', ')}. (NUNCA pergunte se quer "cama Queen inteira" ou "2 solteiro unidas" — sobre cama, pergunte apenas "cama Queen ou 2 camas de solteiro".)`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DADOS_OBRIGATORIOS_FALTANTES',
          dados: { campos_faltantes: missingFilteredQuote },
          instrucao_para_ia: msgFalta,
          instrucao_resposta_ia: msgFalta,
        };
      }

      if (hospedes > maxGuestsPerFlat) {
        const flatsSug = Math.ceil(hospedes / maxGuestsPerFlat);
        const msg =
          hospedes === 3 && !extraBedEnabled
            ? 'Explique educadamente ao cliente que o padrão oficial dos nossos flats comporta até 2 hóspedes. Pergunte se ele prefere cotar um pacote de 2 apartamentos (pagamento único) ou se deseja que você acione a gerência para avaliar uma exceção.'
            : `Explique ao cliente que nossos flats comportam até ${maxGuestsPerFlat} hóspedes por unidade e sugira cotar um pacote unificado de *${flatsSug} flats* com pagamento único.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: hospedes === 3 && !extraBedEnabled ? 'TERCEIRO_HOSPEDE_REQUER_EXCECAO' : 'CAPACIDADE_POR_FLAT_EXCEDIDA',
          dados: { flats_sugeridos_pacote: flatsSug },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const q = resolveAgentLivePricingQuote(db, checkin, checkout, hospedes, intake.effectiveBedPreference, {
        phone: context.telefone_remetente,
        guestId: context.hospede?.id,
        guestName: context.hospede?.nome,
        includeBreakfast: args.incluir_cafe === true,
      });

      const textoDesconto =
        q.descontoDuracaoPct > 0
          ? `\n🎁 *Desconto Especial Aplicado (${q.faixaDescontoLabel} - ${Math.round(q.descontoDuracaoPct * 100)}% OFF na hospedagem):* Economia de R$ ${q.economiaDesconto.toFixed(2)} já calculada nos valores!`
          : '';

      const textoExtra3 =
        q.adicionalTerceiroHospedeTotal > 0
          ? ` (já inclui colchonete extra para 3º hóspede: R$ ${q.adicionalTerceiroHospedeTotal.toFixed(2)})`
          : '';
      const textoTwin =
        q.wantsTwin && q.twinFee > 0
          ? ` (já inclui R$ ${q.twinFee.toFixed(2)} da montagem de 2 camas de solteiro)`
          : '';
      const textoTarifaFixa = q.isCrmFixedRate
        ? ` [💎 Tarifa Fixa Acordada no CRM — ${q.crmFixedTariff.entityName}]`
        : '';
      const notaPagamentoEspecial = q.requiresManagerPaymentValidation
        ? `\n🏦 *Condição Especial Cadastrada (${q.defaultPaymentMode === 'faturado_boleto' ? 'Boleto Faturado' : 'Pagamento no Check-in'}):* Quando o cliente confirmar que deseja fechar, NÃO gere PIX antecipado — acione \`gerar_link_reserva\` ou \`notificar_administrador\` para o gestor confirmar o faturamento.`
        : '';

      const mediaDiariaComCafePix = round2Local(q.totalComCafePix / Math.max(1, diarias));
      const mediaDiariaComCafeCartao = round2Local(q.totalComCafeCartao / Math.max(1, diarias));
      const mediaDiariaSemCafePix = round2Local(q.totalSemCafePix / Math.max(1, diarias));
      const mediaDiariaSemCafeCartao = round2Local(q.totalSemCafeCartao / Math.max(1, diarias));
      const knownIdQuote = resolveKnownFullNameForPhone(db, context.telefone_remetente, [context.hospede?.nome]);
      const instrucaoNomeProximoPasso = knownIdQuote.hasFullName
        ? `O cliente já está identificado pelo telefone como *${knownIdQuote.fullName}* — NÃO peça o nome completo! Pergunte apenas se deseja gerar a pré-reserva em nome de *${knownIdQuote.fullName}* (ou se será para outra pessoa/empresa).`
        : `Pergunte se deseja seguir para gerar a pré-reserva (pedindo o nome completo do titular ou do solicitante, se for para terceiros).`;

      if (args.incluir_cafe === true && quoteStopSell.comCafeClosed) {
        const msgBfBlockedQuote =
          `NÃO informe valores de café da manhã. Explique com transparência ao cliente que o plano *Com Café da Manhã* não está disponível para o período de ${checkin} a ${checkout}, ` +
          `mas temos disponibilidade imediata no plano *Somente Hospedagem (Sem Café)* por *R$ ${q.totalSemCafePix.toFixed(2)}* no PIX (média de R$ ${mediaDiariaSemCafePix.toFixed(2)}/diária) | Cartão: R$ ${q.totalSemCafeCartao.toFixed(2)} (média de R$ ${mediaDiariaSemCafeCartao.toFixed(2)}/diária).${textoDesconto} ` +
          `REGRAS: NUNCA mencione taxa de limpeza. Pergunte se podemos seguir com a reserva Sem Café.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PLANO_COM_CAFE_FECHADO_STOP_SELL',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            plano_bloqueado: 'com_cafe',
            datas_bloqueadas: quoteStopSell.comCafeBlockedDates,
            plano_alternativo_disponivel: 'sem_cafe',
            opcao_sem_cafe: {
              media_diaria_pix: mediaDiariaSemCafePix,
              media_diaria_cartao: mediaDiariaSemCafeCartao,
              valor_pix: q.totalSemCafePix,
              valor_cartao: q.totalSemCafeCartao,
            },
          },
          instrucao_para_ia: msgBfBlockedQuote,
          instrucao_resposta_ia: msgBfBlockedQuote,
        };
      }
      if (args.incluir_cafe === false && quoteStopSell.semCafeClosed) {
        const msgRoBlockedQuote =
          `NÃO informe valores Sem Café. Explique com transparência ao cliente que o plano *Sem Café* não está disponível para o período de ${checkin} a ${checkout}, ` +
          `mas temos disponibilidade imediata no plano *Com Café da Manhã Incluso* por *R$ ${q.totalComCafePix.toFixed(2)}* no PIX (média de R$ ${mediaDiariaComCafePix.toFixed(2)}/diária) | Cartão: R$ ${q.totalComCafeCartao.toFixed(2)} (média de R$ ${mediaDiariaComCafeCartao.toFixed(2)}/diária).${textoDesconto} ` +
          `REGRAS: NUNCA mencione taxa de limpeza. Pergunte se podemos seguir com a reserva Com Café.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PLANO_SEM_CAFE_FECHADO_STOP_SELL',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            plano_bloqueado: 'sem_cafe',
            datas_bloqueadas: quoteStopSell.semCafeBlockedDates,
            plano_alternativo_disponivel: 'com_cafe',
            opcao_com_cafe: {
              media_diaria_pix: mediaDiariaComCafePix,
              media_diaria_cartao: mediaDiariaComCafeCartao,
              valor_pix: q.totalComCafePix,
              valor_cartao: q.totalComCafeCartao,
            },
          },
          instrucao_para_ia: msgRoBlockedQuote,
          instrucao_resposta_ia: msgRoBlockedQuote,
        };
      }

      let msg;
      const effectiveCafeSelection =
        typeof args.incluir_cafe === 'boolean'
          ? args.incluir_cafe
          : quoteStopSell.comCafeClosed
            ? false
            : quoteStopSell.semCafeClosed
              ? true
              : null;

      if (typeof effectiveCafeSelection === 'boolean') {
        const usaCafe = effectiveCafeSelection;
        const pixEscolhido = usaCafe ? q.totalComCafePix : q.totalSemCafePix;
        const cartaoEscolhido = usaCafe ? q.totalComCafeCartao : q.totalSemCafeCartao;
        const mediaPixEscolhida = usaCafe ? mediaDiariaComCafePix : mediaDiariaSemCafePix;
        const mediaCartaoEscolhida = usaCafe ? mediaDiariaComCafeCartao : mediaDiariaSemCafeCartao;
        const planoLabel = usaCafe ? 'Com Café da Manhã Incluso no Flat' : 'Somente Hospedagem (Sem Café)';
        const notaUnicoPlano = quoteStopSell.comCafeClosed
          ? ' (Avise com naturalidade que para estas datas apenas o plano Sem Café está disponível — o plano Com Café está fechado.)'
          : quoteStopSell.semCafeClosed
            ? ' (Avise com naturalidade que para estas datas apenas o plano Com Café está disponível.)'
            : '';
        msg =
          `Apresente ao cliente com clareza o orçamento oficial${textoTarifaFixa} para ${diarias} diária(s) (${checkin} a ${checkout}), ${hospedes} pessoa(s), cama ${q.wantsTwin ? '2 de solteiro' : 'Queen'}${textoExtra3}${textoTwin}:\n` +
          `• *${planoLabel}:* *No PIX (com desconto): R$ ${pixEscolhido.toFixed(2)}* (média de R$ ${mediaPixEscolhida.toFixed(2)}/diária) | *Cartão: R$ ${cartaoEscolhido.toFixed(2)}* (média de R$ ${mediaCartaoEscolhida.toFixed(2)}/diária).${textoDesconto}${notaPagamentoEspecial}${notaUnicoPlano}\n` +
          `REGRAS DE APRESENTAÇÃO OBRIGATÓRIAS: NUNCA especifique, discrimine ou mencione "taxa de limpeza" (nem "taxa única de limpeza", "isento de taxa de limpeza", "sem taxa de limpeza" ou "acréscimo no cartão") — mostre APENAS o Valor Total e a Média por Diária (já com tudo incluso sobre o total), apresentando o Cartão como preço padrão e o PIX como preço com Desconto no PIX. ${instrucaoNomeProximoPasso}`;
      } else {
        msg =
          `Apresente ao cliente com clareza as duas opções oficiais${textoTarifaFixa} para ${diarias} diária(s) (${checkin} a ${checkout}) para ${hospedes} pessoa(s)${textoExtra3}${textoTwin}:\n` +
          `1) *Plano com Café da Manhã Incluso no Flat (Recomendado):* *No PIX (com desconto): R$ ${q.totalComCafePix.toFixed(2)}* (média de R$ ${mediaDiariaComCafePix.toFixed(2)}/diária) | *Cartão: R$ ${q.totalComCafeCartao.toFixed(2)}* (média de R$ ${mediaDiariaComCafeCartao.toFixed(2)}/diária).\n` +
          `2) *Plano Somente Hospedagem (Sem Café):* *No PIX (com desconto): R$ ${q.totalSemCafePix.toFixed(2)}* (média de R$ ${mediaDiariaSemCafePix.toFixed(2)}/diária) | *Cartão: R$ ${q.totalSemCafeCartao.toFixed(2)}* (média de R$ ${mediaDiariaSemCafeCartao.toFixed(2)}/diária).${textoDesconto}${notaPagamentoEspecial}\n` +
          `REGRAS DE APRESENTAÇÃO OBRIGATÓRIAS: NUNCA especifique, discrimine ou mencione "taxa de limpeza" nem valor unitário de café separado (e nunca use "isento de taxa de limpeza", "sem taxa de limpeza" ou "acréscimo no cartão") — mostre APENAS o Valor Total e a Média por Diária (já com tudo incluso sobre o total), apresentando o Cartão como preço padrão e o PIX como preço com Desconto no PIX. Pergunte qual opção ele prefere para já gerar a pré-reserva${knownIdQuote.hasFullName ? ` em nome de *${knownIdQuote.fullName}* (NÃO peça o nome completo, pois já é conhecido pelo telefone)` : ''}.`;
      }

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          data_checkin: checkin,
          data_checkout: checkout,
          diarias,
          quantidade_hospedes: hospedes,
          preferencia_cama: q.wantsTwin ? 'solteiro' : 'casal',
          taxa_camas_solteiro: q.twinFee,
          tarifa_fixa_crm: Boolean(q.isCrmFixedRate),
          tarifa_fixa_entidade: q.crmFixedTariff?.entityName || null,
          modo_pagamento_crm: q.defaultPaymentMode,
          requer_validacao_gestor_pagamento: Boolean(q.requiresManagerPaymentValidation),
          desconto_duracao_pct: Math.round(q.descontoDuracaoPct * 100),
          faixa_desconto: q.faixaDescontoLabel,
          valor_desconto_aplicado: q.economiaDesconto,
          nome_completo_conhecido: knownIdQuote.fullName || null,
          opcao_com_cafe: {
            media_diaria_pix: mediaDiariaComCafePix,
            media_diaria_cartao: mediaDiariaComCafeCartao,
            taxa_camas_solteiro: q.twinFee,
            valor_total: q.totalComCafePix,
            valor_pix: q.totalComCafePix,
            valor_cartao: q.totalComCafeCartao,
            desconto_pix: q.descontoPixComCafe,
          },
          opcao_sem_cafe: {
            media_diaria_pix: mediaDiariaSemCafePix,
            media_diaria_cartao: mediaDiariaSemCafeCartao,
            taxa_camas_solteiro: q.twinFee,
            valor_total: q.totalSemCafePix,
            valor_pix: q.totalSemCafePix,
            valor_cartao: q.totalSemCafeCartao,
            desconto_pix: q.descontoPixSemCafe,
          },
          moeda: 'BRL',
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Lead Comercial',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar calcular_orcamento: ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao cliente informando que houve uma oscilação ao calcular a tarifa e que a recepção já enviará o orçamento completo em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const gerarLinkReservaTool = {
  name: 'gerar_link_reserva',
  description:
    'Gera pré-reserva de 1 ou mais flats (pacote com PIX único). Exige 2 etapas: confirmacao_hospede=false para simular/resumo e true após o cliente confirmar.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      data_checkin: { type: 'STRING', description: 'Check-in principal (YYYY-MM-DD).' },
      data_checkout: { type: 'STRING', description: 'Check-out principal (YYYY-MM-DD).' },
      nome_hospede: { type: 'STRING', description: 'Nome completo do hóspede titular (ou solicitante se hospedar no Flat 1).' },
      reserva_para_terceiro: { type: 'BOOLEAN', description: 'true se quem conversa (empresa/agência/terceiro) NÃO se hospedará.' },
      nome_solicitante: { type: 'STRING', description: 'Nome do solicitante responsável pelo pacote/terceiro.' },
      email_solicitante: { type: 'STRING', description: 'E-mail opcional do solicitante/empresa.' },
      documento_solicitante: { type: 'STRING', description: 'CPF ou CNPJ opcional do solicitante.' },
      quantidade_hospedes: { type: 'NUMBER', description: 'Qtd de hóspedes (1 ou 2 por flat).' },
      quantidade_flats: { type: 'NUMBER', description: 'Qtd de flats no pacote (padrão 1).' },
      incluir_cafe: { type: 'BOOLEAN', description: 'true=com café, false=somente hospedagem.' },
      preferencia_cama: { type: 'STRING', description: 'queen (padrão) ou solteiro (2 camas de solteiro). NUNCA pergunte proativamente por cama inteira vs unidas.' },
      flat_especifico: { type: 'STRING', description: 'Número do flat específico solicitado (ex: "712"). Trava o quarto automaticamente.' },
      andar_especifico: { type: 'NUMBER', description: 'Andar específico solicitado (ex: 10). Trava o quarto automaticamente.' },
      preferencia_andar: { type: 'STRING', description: 'Preferência de andar (alto, medio ou baixo). Trava o quarto automaticamente.' },
      precisa_microondas: { type: 'BOOLEAN', description: 'true se o cliente pediu flat com micro-ondas. Trava o quarto automaticamente.' },
      precisa_liquidificador: { type: 'BOOLEAN', description: 'true se o cliente pediu flat com liquidificador. Trava o quarto automaticamente.' },
      tipo_ar_condicionado: { type: 'STRING', description: 'split ou janela. Trava o quarto automaticamente.' },
      cama_inteira: { type: 'BOOLEAN', description: 'SOMENTE true se o cliente espontaneamente exigiu cama Queen inteira (sem união). NUNCA pergunte proativamente ao cliente.' },
      caracteristica_extra: { type: 'STRING', description: 'Outra característica específica do Raio-X solicitada pelo cliente.' },
      flats: {
        type: 'ARRAY',
        description: 'Configuração por flat quando pacote tiver 2+ flats.',
        items: {
          type: 'OBJECT',
          properties: {
            data_checkin: { type: 'STRING' },
            data_checkout: { type: 'STRING' },
            quantidade_hospedes: { type: 'NUMBER' },
            incluir_cafe: { type: 'BOOLEAN' },
            preferencia_cama: { type: 'STRING' },
            flat_especifico: { type: 'STRING' },
            andar_especifico: { type: 'NUMBER' },
            preferencia_andar: { type: 'STRING' },
            precisa_microondas: { type: 'BOOLEAN' },
            precisa_liquidificador: { type: 'BOOLEAN' },
            tipo_ar_condicionado: { type: 'STRING' },
            cama_inteira: { type: 'BOOLEAN' },
            caracteristica_extra: { type: 'STRING' },
            solicitante_hospeda_aqui: { type: 'BOOLEAN' },
            informar_hospedes_depois: { type: 'BOOLEAN' },
            nome_hospede_1: { type: 'STRING' },
            telefone_hospede_1: { type: 'STRING' },
            nome_hospede_2: { type: 'STRING' },
            telefone_hospede_2: { type: 'STRING' },
            placa_veiculo: { type: 'STRING' },
            modelo_veiculo: { type: 'STRING' },
          },
        },
      },
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description: 'false na 1ª chamada (resumo/valor); true somente após o "sim" explícito para gerar pré-reserva/PIX.',
      },
    },
    required: ['data_checkin', 'data_checkout', 'confirmacao_hospede'],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;

      // Lei 2 + Lei 3 (AGENTS.md): Trava determinística no backend contra Restrição Cadastral Ativa de Frigobar
      if (typeof globalThis.checkGuestMinibarRestriction === 'function') {
        const restrCandidates = [
          {
            guestId: context.hospede?.id || null,
            guestName: String(args.nome_hospede || args.nome_solicitante || context.hospede?.nome || '').trim(),
            guestPhone: String(context.telefone_remetente || args.telefone_hospede || '').trim(),
            guestEmail: String(args.email_hospede || args.email_solicitante || '').trim().toLowerCase(),
            guestDocument: String(args.cpf_hospede || args.documento_hospede || args.documento_solicitante || '').trim(),
          },
          ...(Array.isArray(args.flats)
            ? args.flats.flatMap((fl) => [
                fl?.nome_hospede_1 || fl?.telefone_hospede_1
                  ? { guestName: fl.nome_hospede_1, guestPhone: fl.telefone_hospede_1 }
                  : null,
                fl?.nome_hospede_2 || fl?.telefone_hospede_2
                  ? { guestName: fl.nome_hospede_2, guestPhone: fl.telefone_hospede_2 }
                  : null,
              ]).filter(Boolean)
            : []),
        ];
        for (const cand of restrCandidates) {
          const restr = globalThis.checkGuestMinibarRestriction(cand);
          if (restr && restr.restricted) {
            const valFmt = Number(restr.totalWithCharges || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const origRes = restr.primaryDebt?.reservationCode || 'estadia anterior';
            const origFlat = restr.primaryDebt?.flatNumber ? ` (Flat ${restr.primaryDebt.flatNumber})` : '';
            const payUrl = restr.primaryPaymentUrl || 'https://corpflats.com.br';
            const msgIA =
              `BLOQUEIO POR RESTRIÇÃO CADASTRAL DE FRIGOBAR: NÃO gere reserva nem PIX de hospedagem. ` +
              `Informe ao cliente de forma educada, reservada e respeitosa que o sistema identificou uma pendência em aberto referente ao consumo de frigobar da reserva ${origRes}${origFlat}, no valor atualizado de R$ ${valFmt}. ` +
              `Envie exatamente este link oficial para regularização imediata (PIX ou Cartão): ${payUrl} ` +
              `Explique que, assim que o pagamento for confirmado, a restrição cadastral é removida automaticamente na hora e você poderá concluir a nova reserva imediatamente. ` +
              `Se o cliente afirmar que já pagou ou contestar o valor, peça o comprovante/relato e acione a ferramenta notificar_administrador.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'RESTRICAO_CADASTRAL_FRIGOBAR',
              dados: {
                valor_principal: restr.totalPrincipal,
                encargos_moratorios: restr.totalLateCharges,
                valor_atualizado: restr.totalWithCharges,
                reserva_origem: origRes,
                flat_origem: restr.primaryDebt?.flatNumber || null,
                link_quitacao: payUrl,
              },
              instrucao_para_ia: msgIA,
              instrucao_resposta_ia: msgIA,
            };
          }
        }
      }

      const extraBedEnabled = Boolean(db?.siteConfig?.extraBedConfig?.enabled);
      const maxGuestsPerFlat = extraBedEnabled ? 3 : 2;
      const cardMarkupPct = Number(db?.siteConfig?.pricing?.cardMarkupPercent ?? db?.tariffSettings?.cardMarkupPercent ?? 5.0);
      const requestedFlatsCount = Array.isArray(args.flats) && args.flats.length >= 2
        ? args.flats.length
        : Math.max(1, Number(args.quantidade_flats || 1));

      const knownIdForBooking = resolveKnownFullNameForPhone(db, context.telefone_remetente, [context.hospede?.nome]);
      const upgradeWithKnownFullName = (rawArgName) => {
        const cleaned = String(rawArgName || '').trim();
        if (!cleaned) return knownIdForBooking.hasFullName ? knownIdForBooking.fullName : '';
        if (knownIdForBooking.hasFullName && !isFullPersonName(cleaned)) {
          const argFirst = cleaned.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/)[0];
          const knownFirst = knownIdForBooking.fullName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/)[0];
          if (argFirst && knownFirst && argFirst === knownFirst) {
            return knownIdForBooking.fullName;
          }
        }
        return cleaned;
      };

      if (requestedFlatsCount >= 2) {
        const defaultIn = String(args.data_checkin || '').slice(0, 10);
        const defaultOut = String(args.data_checkout || '').slice(0, 10);
        const explicitSolArg = String(args.nome_solicitante || args.nome_hospede || '').trim();
        const solNome = upgradeWithKnownFullName(explicitSolArg);
        const solNomeKnownFromPhone = Boolean(knownIdForBooking.hasFullName && solNome === knownIdForBooking.fullName);
        const solEmail = String(args.email_solicitante || '').trim().toLowerCase();
        const solDoc = String(args.documento_solicitante || '').trim();
        const senderPhone = String(context.telefone_remetente || '').trim();

        const rawItems = Array.isArray(args.flats) && args.flats.length >= 2
          ? args.flats
          : Array.from({ length: requestedFlatsCount }, (_, i) => {
              const totalPax = Math.max(requestedFlatsCount, Number(args.quantidade_hospedes || requestedFlatsCount));
              const basePax = Math.floor(totalPax / requestedFlatsCount);
              const rem = totalPax % requestedFlatsCount;
              return {
                data_checkin: defaultIn,
                data_checkout: defaultOut,
                quantidade_hospedes: Math.min(maxGuestsPerFlat, basePax + (i < rem ? 1 : 0)),
                incluir_cafe: args.incluir_cafe !== false,
                preferencia_cama: args.preferencia_cama || 'casal',
                solicitante_hospeda_aqui: i === 0 && !args.reserva_para_terceiro,
                informar_hospedes_depois: i > 0 || Boolean(args.reserva_para_terceiro),
              };
            });

        let pacotePixTotal = 0;
        const normalizedPackageFlats = [];
        const resumoLinhas = [];

        for (let idx = 0; idx < rawItems.length; idx++) {
          const it = rawItems[idx] || {};
          const fIn = String(it.data_checkin || defaultIn).slice(0, 10);
          const fOut = String(it.data_checkout || defaultOut).slice(0, 10);
          const fDiarias = diffDays(fIn, fOut);
          const fPax = Math.max(1, Number(it.quantidade_hospedes || 1));
          if (!fIn || !fOut || fDiarias <= 0) {
            const msg = `Peça ao cliente datas válidas de entrada e saída para o Flat ${idx + 1}.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'DATAS_INVALIDAS', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          if (fPax > maxGuestsPerFlat) {
            const msg = `Explique ao cliente que o Flat ${idx + 1} excede o limite de ${maxGuestsPerFlat} hóspedes por unidade.`;
            return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'CAPACIDADE_POR_FLAT_EXCEDIDA', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
          }
          const pkgItemStopSell = evaluateStayPlanStopSell(db, fIn, fOut);
          const fCafe = it.incluir_cafe !== undefined ? Boolean(it.incluir_cafe) : (args.incluir_cafe !== undefined ? Boolean(args.incluir_cafe) : !pkgItemStopSell.comCafeClosed);
          if (pkgItemStopSell.isPlanClosed(fCafe ? 'com_cafe' : 'sem_cafe')) {
            const altOpen = fCafe ? pkgItemStopSell.semCafeAvailable : pkgItemStopSell.comCafeAvailable;
            const msgBlockPkg = altOpen
              ? `NÃO gere pré-reserva nem PIX para o plano ${fCafe ? 'Com Café' : 'Sem Café'}. Informe ao cliente que no período ${fIn} a ${fOut} (Flat ${idx + 1}) o plano ${fCafe ? 'Com Café da Manhã' : 'Sem Café'} está fechado/indisponível, mas podemos fechar no plano ${fCafe ? 'Sem Café' : 'Com Café'}. Pergunte se deseja prosseguir assim.`
              : `NÃO gere pré-reserva nem PIX. Informe ao cliente que as vendas estão fechadas para o período ${fIn} a ${fOut} (Flat ${idx + 1}).`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: pkgItemStopSell.allPlansClosed ? 'PERIODO_FECHADO_STOP_SELL' : (fCafe ? 'PLANO_COM_CAFE_FECHADO_STOP_SELL' : 'PLANO_SEM_CAFE_FECHADO_STOP_SELL'),
              dados: { flat_ordem: idx + 1, data_checkin: fIn, data_checkout: fOut, plano_bloqueado: fCafe ? 'com_cafe' : 'sem_cafe', plano_alternativo_disponivel: altOpen ? (fCafe ? 'sem_cafe' : 'com_cafe') : null },
              instrucao_para_ia: msgBlockPkg,
              instrucao_resposta_ia: msgBlockPkg,
            };
          }
          const qItem = resolveAgentLivePricingQuote(db, fIn, fOut, fPax, it.preferencia_cama || args.preferencia_cama, {
            phone: senderPhone,
            guestId: context.hospede?.id,
            guestName: solNome || context.hospede?.nome,
            includeBreakfast: fCafe,
          });
          const fTwin = qItem.wantsTwin;
          const unitPix = fCafe ? qItem.totalComCafePix : qItem.totalSemCafePix;
          const itemCleanFee = fCafe ? qItem.taxaLimpezaComCafe : qItem.taxaLimpezaSemCafe;
          const itemReqPkg = normalizeFlatRequirements({
            ...it,
            preferencia_cama: it.preferencia_cama || args.preferencia_cama,
            precisa_microondas: it.precisa_microondas ?? args.precisa_microondas,
            precisa_liquidificador: it.precisa_liquidificador ?? args.precisa_liquidificador,
            tipo_ar_condicionado: it.tipo_ar_condicionado || args.tipo_ar_condicionado,
            cama_inteira: it.cama_inteira ?? args.cama_inteira,
          });
          pacotePixTotal = Number((pacotePixTotal + unitPix).toFixed(2));

          const solAqui = idx === 0 && Boolean(it.solicitante_hospeda_aqui ?? (!args.reserva_para_terceiro && !it.nome_hospede_1 && !it.informar_hospedes_depois));
          const informarDepois = Boolean(it.informar_hospedes_depois || (!solAqui && !it.nome_hospede_1));

          const itemCharges = [];
          if (itemCleanFee > 0) {
            itemCharges.push({ type: 'cleaning', title: 'Taxa de Limpeza', amount: itemCleanFee });
          }
          if (fTwin && qItem.twinFee > 0) {
            itemCharges.push({ type: 'twin_beds', title: 'Montagem 2 Camas de Solteiro', amount: qItem.twinFee });
          }

          normalizedPackageFlats.push({
            checkinDate: fIn,
            checkoutDate: fOut,
            guestCount: fPax,
            includeBreakfast: fCafe,
            twinBeds: fTwin,
            requesterIsGuest1: solAqui,
            informGuestsLater: informarDepois,
            guestName: solAqui ? solNome : (it.nome_hospede_1 || ''),
            guestPhone: solAqui ? senderPhone : (it.telefone_hospede_1 || ''),
            guest2Name: it.nome_hospede_2 || '',
            guest2Phone: it.telefone_hospede_2 || '',
            guest2InformLater: fPax >= 2 && !it.nome_hospede_2,
            vehiclePlate: it.placa_veiculo || '',
            vehicleModel: it.modelo_veiculo || '',
            dailyRate: fCafe ? qItem.diariaMediaComCafe : qItem.diariaMediaSemCafe,
            cleaningFee: itemCleanFee,
            twinFee: qItem.twinFee,
            charges: itemCharges,
            totalAmount: unitPix,
            isFlatLocked: itemReqPkg.shouldLockFlat,
            flatLocked: itemReqPkg.shouldLockFlat,
            flatLockReason: itemReqPkg.lockReason,
            specialRequests: itemReqPkg.hasSpecificRequirement ? itemReqPkg.lockReason : '',
            _itemRequirements: itemReqPkg,
            _requiresManagerPaymentValidation: Boolean(qItem.requiresManagerPaymentValidation),
            _defaultPaymentMode: qItem.defaultPaymentMode || 'pix_antecipado',
            _crmFixedTariff: qItem.isCrmFixedRate ? qItem.crmFixedTariff : null,
          });

          const descHosp = solAqui
            ? `Solicitante (${solNome || 'a confirmar'})`
            : informarDepois
              ? 'Hóspedes a informar após pagamento'
              : `${it.nome_hospede_1}${fPax >= 2 ? ` + ${it.nome_hospede_2 || 'Hóspede 2 a informar'}` : ''}`;

          const unitMediaPixPkg = round2Local(unitPix / Math.max(1, fDiarias));
          resumoLinhas.push(
            `• Flat ${idx + 1}: ${fIn} a ${fOut} (${fDiarias} diária(s)), ${fPax} pax, ${fCafe ? 'Com Café' : 'Sem Café'}, ${fTwin ? '2 Solteiros' : 'Casal'} — ${descHosp} (R$ ${unitPix.toFixed(2)} | média R$ ${unitMediaPixPkg.toFixed(2)}/diária)`
          );
        }

        const pacoteCartaoTotal = computeCardAmountFromPix(pacotePixTotal, cardMarkupPct);
        const totalDiariasPkgSim = normalizedPackageFlats.reduce((acc, nf) => acc + Math.max(1, diffDays(nf.checkinDate, nf.checkoutDate)), 0);
        const pacoteMediaPix = round2Local(pacotePixTotal / Math.max(1, totalDiariasPkgSim));
        const pacoteMediaCartao = round2Local(pacoteCartaoTotal / Math.max(1, totalDiariasPkgSim));
        const pkgRequiresMgrPay = normalizedPackageFlats.some((nf) => nf._requiresManagerPaymentValidation);
        const pkgPayMode = normalizedPackageFlats.find((nf) => nf._requiresManagerPaymentValidation)?._defaultPaymentMode || 'pix_antecipado';

        // Pré-calcula disponibilidade real do pacote para determinar validade dinâmica
        const pkgNowMs = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
        const pkgFirstCheckin = normalizedPackageFlats[0]?.checkinDate || defaultIn;
        const pkgFirstSearch = findAvailableFlatsWithRequirements(db, {
          checkin: pkgFirstCheckin,
          checkout: normalizedPackageFlats[0]?.checkoutDate || defaultOut,
          requirements: normalizedPackageFlats[0]?._itemRequirements || {},
          nowMs: pkgNowMs,
        });
        const pkgHoldInfo = computeDynamicPreReservationHold(db, {
          checkinDate: pkgFirstCheckin,
          availableFlatsCount: Math.max(1, pkgFirstSearch.allAvailable.length - normalizedPackageFlats.length + 1),
          matchingFlatsCount: Math.max(1, pkgFirstSearch.matchingAvailable.length - normalizedPackageFlats.length + 1),
          hasSpecificRequirement: normalizedPackageFlats.some((nf) => nf.isFlatLocked),
          nowOverride: pkgNowMs,
        });

        if (pkgRequiresMgrPay && args.confirmacao_hospede) {
          await notifyAdminWhatsApp({
            nivel_urgencia: 'ALTA',
            categoria: 'SOLICITACAO_PACOTE_FATURADO_CRM',
            hospede_nome: solNome || context.hospede?.nome || 'Cliente Corporativo',
            telefone: senderPhone,
            resumo:
              `Cliente com pagamento especial no CRM (${pkgPayMode === 'faturado_boleto' ? 'Boleto Faturado' : 'Cobrar no Check-in'}) solicitou pacote de ${normalizedPackageFlats.length} flat(s) — Total: R$ ${pacotePixTotal.toFixed(2)}.\n` +
              `${resumoLinhas.join('\n')}\n` +
              `PIX NÃO foi gerado automaticamente. Validar e confirmar no PMS.`,
            context,
          });
          const msgFatPkg =
            `Informe ao cliente o resumo completo do pacote (${resumoLinhas.join('; ')}, total R$ ${pacotePixTotal.toFixed(2)}) e explique com simpatia que, por conta da condição de ${pkgPayMode === 'faturado_boleto' ? 'faturamento via boleto' : 'pagamento no check-in'} cadastrada no sistema, nossa administração já foi acionada agora para validar e confirmar a reserva sem gerar cobrança PIX antecipada.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'FATURAMENTO_REQUER_VALIDACAO_GESTOR',
            dados: {
              is_pacote_multi_flat: true,
              modo_pagamento_crm: pkgPayMode,
              valor_total: pacotePixTotal,
              flats: normalizedPackageFlats,
            },
            instrucao_para_ia: msgFatPkg,
            instrucao_resposta_ia: msgFatPkg,
          };
        }

        if (!args.confirmacao_hospede || !solNome) {
          const faltaNomeTxt = !solNome
            ? 'Peça apenas o *nome completo do solicitante* responsável pelo pacote para gerar o bloqueio unificado.'
            : pkgRequiresMgrPay
              ? `${solNomeKnownFromPhone ? 'NÃO peça o nome completo (já identificado pelo telefone). ' : ''}Pergunte se *${solNome}* confirma o envio da solicitação dos ${normalizedPackageFlats.length} flats para validação do ${pkgPayMode === 'faturado_boleto' ? 'faturamento em boleto' : 'pagamento no check-in'} com nossa administração.`
              : `${solNomeKnownFromPhone ? 'NÃO peça o nome completo (já identificado pelo telefone). ' : ''}Pergunte se *${solNome}* confirma o bloqueio dos ${normalizedPackageFlats.length} flats em nome de *${solNome}* (validade: ${pkgHoldInfo.holdDurationLabel}) com 1 único PIX.`;
          const msg =
            `Apresente o resumo completo da pré-reserva de *${normalizedPackageFlats.length} Flats com Pagamento Único*:\n` +
            `${resumoLinhas.join('\n')}\n` +
            `💎 *Valor Total no PIX (com desconto): R$ ${pacotePixTotal.toFixed(2)}* (média de R$ ${pacoteMediaPix.toFixed(2)}/diária por flat) | *Cartão: R$ ${pacoteCartaoTotal.toFixed(2)}* (média de R$ ${pacoteMediaCartao.toFixed(2)}/diária por flat).\n` +
            `NUNCA especifique ou mencione taxa de limpeza — apresente apenas Valor Total e Média por Diária (já com tudo incluso). ${faltaNomeTxt}`;
          const sanitizedFlatsForLlm = normalizedPackageFlats.map((nf) => {
            const nFl = Math.max(1, diffDays(nf.checkinDate, nf.checkoutDate));
            return {
              checkinDate: nf.checkinDate,
              checkoutDate: nf.checkoutDate,
              guestCount: nf.guestCount,
              includeBreakfast: nf.includeBreakfast,
              twinBeds: nf.twinBeds,
              guestName: nf.guestName,
              totalAmount: nf.totalAmount,
              media_diaria_pix: round2Local(nf.totalAmount / nFl),
            };
          });
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              is_pacote_multi_flat: true,
              quantidade_flats: normalizedPackageFlats.length,
              flats: sanitizedFlatsForLlm,
              valor_total_pix: pacotePixTotal,
              media_diaria_pix: pacoteMediaPix,
              valor_total_cartao: pacoteCartaoTotal,
              media_diaria_cartao: pacoteMediaCartao,
              nome_solicitante: solNome || null,
              nome_conhecido_pelo_telefone: solNomeKnownFromPhone,
              validade_bloqueio_label: pkgHoldInfo.holdDurationLabel,
              validade_bloqueio_minutos: pkgHoldInfo.holdDurationMinutes,
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }

        const baseUrlPkg =
          db?.settings?.baseUrl ||
          (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
          'https://corpflats.com.br';

        let sum = null;
        let pkgCode = '';
        if (typeof globalThis.createSofiaMultiFlatPreReservation === 'function') {
          // Pré-aloca flats que atendem requisitos específicos do Raio-X (micro-ondas, cama inteira, andar, flat específico)
          const preAllocatedNums = [];
          const enrichedPackageFlats = normalizedPackageFlats.map((nf) => {
            const exclNums = preAllocatedNums
              .filter((u) => nf.checkinDate < u.checkoutDate && nf.checkoutDate > u.checkinDate)
              .map((u) => String(u.flatNumber));
            const searchIt = findAvailableFlatsWithRequirements(db, {
              checkin: nf.checkinDate,
              checkout: nf.checkoutDate,
              requirements: nf._itemRequirements || {},
              excludeFlatNumbers: exclNums,
              nowMs: pkgNowMs,
            });
            const candFlat = searchIt.matchingAvailable[0]?.flat || null;
            if (candFlat) {
              preAllocatedNums.push({
                flatNumber: String(candFlat.number || candFlat.id),
                checkinDate: nf.checkinDate,
                checkoutDate: nf.checkoutDate,
              });
            }
            const cleanNf = { ...nf };
            delete cleanNf._itemRequirements;
            delete cleanNf._requiresManagerPaymentValidation;
            delete cleanNf._defaultPaymentMode;
            delete cleanNf._crmFixedTariff;
            return {
              ...cleanNf,
              ...(candFlat ? { flatId: candFlat.id || candFlat.number, flatNumber: String(candFlat.number || candFlat.id) } : {}),
            };
          });
          const createdPkg = await globalThis.createSofiaMultiFlatPreReservation({
            packageFlats: enrichedPackageFlats,
            requesterType: normalizedPackageFlats[0]?.requesterIsGuest1 ? 'guest' : 'other_person',
            requesterName: solNome,
            requesterPhone: senderPhone,
            requesterEmail: solEmail,
            requesterDocument: solDoc,
            channel: 'whatsapp',
            paymentMethod: 'pix',
            status: 'pre_reserva',
            holdDurationMinutes: pkgHoldInfo.holdDurationMinutes,
            holdPreset: pkgHoldInfo.holdPreset,
            holdDurationLabel: pkgHoldInfo.holdDurationLabel,
            expiresAt: pkgHoldInfo.expiresAt,
            baseUrl: baseUrlPkg,
            sendWhatsapp: true,
            suppressExternalSend: Boolean(context.runtime?.suppressExternalSend),
          });
          const stampIso = new Date().toISOString();
          if (Array.isArray(createdPkg?.reservations)) {
            for (const r of createdPkg.reservations) {
              r._needsOfficialPreResDispatch = false;
              r._preReservationRulerSentAt = stampIso;
              r.packagePreResDispatchedAt = stampIso;
            }
          }
          pkgCode = createdPkg.packageCode;
          sum = createdPkg.summary;
        } else if (db) {
          if (!Array.isArray(db.reservations)) db.reservations = [];
          pkgCode = generatePackageCode(db);
          let nextId = db.reservations.length > 0 ? Math.max(...db.reservations.map((r) => Number(r.id) || 0)) + 1 : 1;
          const nowMsPkg = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
          const nowIsoPkg = new Date(nowMsPkg).toISOString();
          const expIsoPkg = pkgHoldInfo.expiresAt;
          const used = [];
          for (let idx = 0; idx < normalizedPackageFlats.length; idx++) {
            const nf = normalizedPackageFlats[idx];
            const exclNums = used
              .filter((u) => nf.checkinDate < u.checkoutDate && nf.checkoutDate > u.checkinDate)
              .map((u) => String(u.flatNumber));
            const pkgItemSearch = findAvailableFlatsWithRequirements(db, {
              checkin: nf.checkinDate,
              checkout: nf.checkoutDate,
              requirements: nf._itemRequirements || {},
              excludeFlatNumbers: exclNums,
              nowMs: nowMsPkg,
            });
            const candidate = pkgItemSearch.matchingAvailable[0]?.flat || null;
            if (!candidate) {
              const msg = `Informe ao cliente que não há flats livres suficientes no período ${nf.checkinDate} a ${nf.checkoutDate}.`;
              return { status: 'BLOQUEADO_PELA_REGRA', codigo_regra_bloqueio: 'SEM_DISPONIBILIDADE_MULTI_FLAT', instrucao_para_ia: msg, instrucao_resposta_ia: msg };
            }
            const rId = nextId++;
            const rCode = `CF-${candidate.number}-${String(rId).padStart(4, '0')}`;
            const gArr = [
              { index: 1, isMain: true, name: nf.informGuestsLater ? '' : nf.guestName, phone: nf.guestPhone || '', informLater: nf.informGuestsLater },
              ...(nf.guestCount >= 2 ? [{ index: 2, isMain: false, name: nf.guest2Name || '', phone: nf.guest2Phone || '', informLater: nf.guest2InformLater }] : []),
            ];
            const rec = {
              id: rId,
              code: rCode,
              reservationCode: rCode,
              packageId: pkgCode,
              packageCode: pkgCode,
              isPackageReservation: true,
              packageIndex: idx + 1,
              packageTotalFlats: normalizedPackageFlats.length,
              isPackagePrimary: idx === 0,
              requesterIsGuest1: nf.requesterIsGuest1,
              informGuestsLater: nf.informGuestsLater,
              guest2InformLater: nf.guest2InformLater,
              hideFinancialForGuest: !nf.requesterIsGuest1,
              nfHideFromGuest: !nf.requesterIsGuest1,
              flatId: candidate.id || candidate.number,
              flatNumber: String(candidate.number || candidate.id),
              isFlatLocked: Boolean(nf.isFlatLocked),
              flatLocked: Boolean(nf.flatLocked),
              isPreferredFlat: Boolean(nf.isFlatLocked),
              flatLockReason: nf.flatLockReason || '',
              specialRequests: nf.specialRequests || '',
              guestName: nf.informGuestsLater ? 'A Definir (Aguardando Solicitante)' : nf.guestName,
              guestPending: nf.informGuestsLater,
              guestPhone: nf.guestPhone || '',
              guestCount: nf.guestCount,
              adults: nf.guestCount,
              guests: gArr,
              requesterType: nf.requesterIsGuest1 ? 'guest' : 'other_person',
              requesterName: solNome,
              requesterPhone: senderPhone,
              requesterEmail: solEmail,
              requesterInfo: { type: 'other_person', name: solNome, phone: senderPhone, whatsapp: senderPhone, email: solEmail, cpf: solDoc },
              checkinDate: nf.checkinDate,
              checkoutDate: nf.checkoutDate,
              status: 'pre_reserva',
              paymentStatus: 'pendente',
              paymentMethod: 'pix',
              channel: 'whatsapp',
              includeBreakfast: nf.includeBreakfast,
              twinBeds: nf.twinBeds,
              bedType: nf.twinBeds ? 'twin' : 'queen',
              dailyRate: nf.dailyRate,
              cleaningFee: nf.cleaningFee,
              charges: nf.charges || [],
              totalAmount: nf.totalAmount,
              cardTotalAmount: computeCardAmountFromPix(nf.totalAmount, cardMarkupPct),
              paidAmount: 0,
              expiresAt: expIsoPkg,
              holdPreset: pkgHoldInfo.holdPreset,
              holdDurationMinutes: pkgHoldInfo.holdDurationMinutes,
              holdDurationLabel: pkgHoldInfo.holdDurationLabel,
              reminderAt: pkgHoldInfo.reminderAt,
              reminderLeadMinutes: pkgHoldInfo.reminderLeadMinutes,
              reminderLeadLabel: pkgHoldInfo.reminderLeadLabel,
              holdTierReason: pkgHoldInfo.tierReason,
              ...(nf._crmFixedTariff ? {
                pricingSource: 'crm_fixed_rate',
                fixedRateApplied: true,
                fixedRateSourceKind: nf._crmFixedTariff.sourceKind,
                fixedRateEntityId: nf._crmFixedTariff.entityId,
                fixedRateEntityName: nf._crmFixedTariff.entityName,
              } : {}),
              _needsOfficialPreResDispatch: false,
              _preReservationRulerSentAt: nowIsoPkg,
              packagePreResDispatchedAt: nowIsoPkg,
              ...(nf.vehiclePlate ? { vehicle: { plate: nf.vehiclePlate.toUpperCase(), model: nf.vehicleModel || '' } } : {}),
              createdAt: nowIsoPkg,
              updatedAt: nowIsoPkg,
            };
            used.push(rec);
            db.reservations.unshift(rec);
            try {
              if (typeof globalThis.notifyAdminAllocateLastUsed === 'function') {
                globalThis.notifyAdminAllocateLastUsed({
                  reservation: rec,
                  flat: candidate,
                  sourceLabel: 'IA Sofia (Pacote WhatsApp)',
                  targetDb: db,
                });
              }
            } catch (_) {}
          }
          sum = await syncPackagePixAndPaymentLinks(db, pkgCode, {
            baseUrl: baseUrlPkg,
            createInterPixCob: globalThis.createInterPixCob,
            generateStaticPixPayload,
            computeCardAmountFromPix,
            saveDatabase: context.runtime?.saveDatabase,
          });
        }

        const msg =
          `Confirme de forma enxuta que a cotação e pré-reserva do pacote *${pkgCode}* com *${sum.activeFlatsCount} flats* foram separadas com validade *${pkgHoldInfo.holdDurationLabel}* para *${solNome}* — NÃO informe números específicos de flats antes do pagamento.\n` +
          `Informe que a mensagem oficial com o resumo completo da cotação e os botões interativos de pagamento (Ver Pacote & Pagar e Copiar Código PIX) já foi enviada — NÃO cole código PIX Copia e Cola nem links no texto; oriente apenas a usar os botões enviados. ` +
          `Avise que após o pagamento os números dos flats serão confirmados, ele receberá o recibo do pacote e cada hóspede receberá apenas as instruções do seu flat (sem valores).`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            is_pacote_multi_flat: true,
            codigo_pacote: pkgCode,
            quantidade_flats: sum.activeFlatsCount,
            flats_alocados: sum.items.map((x) => x.flatNumber),
            valor_total: sum.pendingAmount,
            valor_cartao: sum.cardPendingAmount,
            chave_pix: sum.pixCopiaECola,
            link_pacote: sum.packagePortalUrl,
            link_credenciamento_pos_pagamento: sum.batchCredentialUrl,
            validade_bloqueio_minutos: pkgHoldInfo.holdDurationMinutes,
            validade_bloqueio_label: pkgHoldInfo.holdDurationLabel,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const checkin = String(args.data_checkin || '').slice(0, 10);
      const checkout = String(args.data_checkout || '').slice(0, 10);
      const diarias = diffDays(checkin, checkout);
      const enforceIntake = Boolean(context.runtime?.enforceReservationAssistantIntake);
      const intake = evaluateReservationIntakeCompleteness(args, { requireBreakfast: true });
      const hospedes = intake.pax;
      const singlePreStopSell = evaluateStayPlanStopSell(db, checkin, checkout);
      const comCafe = args.incluir_cafe !== undefined ? Boolean(args.incluir_cafe) : !singlePreStopSell.comCafeClosed;
      if (singlePreStopSell.isPlanClosed(comCafe ? 'com_cafe' : 'sem_cafe')) {
        const altOpen = comCafe ? singlePreStopSell.semCafeAvailable : singlePreStopSell.comCafeAvailable;
        const msgBlockSinglePre = altOpen
          ? `BLOQUEIO STOP-SELL: NÃO gere pré-reserva nem PIX no plano ${comCafe ? 'Com Café da Manhã' : 'Sem Café'}. Explique com transparência que esse plano está indisponível de ${checkin} a ${checkout}, mas há disponibilidade no plano *${comCafe ? 'Somente Hospedagem (Sem Café)' : 'Com Café da Manhã'}*. Pergunte se o cliente deseja fechar no plano disponível.`
          : `BLOQUEIO STOP-SELL: NÃO gere pré-reserva nem PIX. Informe com empatia que as vendas estão fechadas para o período de ${checkin} a ${checkout} e pergunte se há flexibilidade nas datas.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: singlePreStopSell.allPlansClosed
            ? 'PERIODO_FECHADO_STOP_SELL'
            : (comCafe ? 'PLANO_COM_CAFE_FECHADO_STOP_SELL' : 'PLANO_SEM_CAFE_FECHADO_STOP_SELL'),
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            plano_bloqueado: comCafe ? 'com_cafe' : 'sem_cafe',
            datas_bloqueadas: comCafe ? singlePreStopSell.comCafeBlockedDates : singlePreStopSell.semCafeBlockedDates,
            plano_alternativo_disponivel: altOpen ? (comCafe ? 'sem_cafe' : 'com_cafe') : null,
          },
          instrucao_para_ia: msgBlockSinglePre,
          instrucao_resposta_ia: msgBlockSinglePre,
        };
      }
      const paraTerceiro = Boolean(args.reserva_para_terceiro);
      const rawNomeHospede = paraTerceiro
        ? String(args.nome_hospede || '').trim()
        : upgradeWithKnownFullName(args.nome_hospede);
      const nomeSolicitante = paraTerceiro
        ? upgradeWithKnownFullName(args.nome_solicitante)
        : String(args.nome_solicitante || '').trim();
      const nomeConhecidoPeloTelefone = Boolean(
        knownIdForBooking.hasFullName &&
        ((!paraTerceiro && rawNomeHospede === knownIdForBooking.fullName) ||
         (paraTerceiro && nomeSolicitante === knownIdForBooking.fullName))
      );
      const emailSolicitante = String(args.email_solicitante || '').trim().toLowerCase();
      const hospedePendente = paraTerceiro && !rawNomeHospede;
      const nomeTitular = hospedePendente ? 'A Definir (Aguardando Solicitante)' : rawNomeHospede;
      const nomePagador = rawNomeHospede || nomeSolicitante || 'Solicitante CorpFlats';

      if (!checkin || !checkout || diarias <= 0) {
        const msg =
          'Peça ao cliente para confirmar as datas de entrada e saída (formato dia/mês) para gerar o link da reserva.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DATAS_INVALIDAS',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (enforceIntake && !intake.complete) {
        const msgFalta =
          `ANTES de simular ou gerar a pré-reserva, pergunte de forma acolhedora e objetiva APENAS os itens obrigatórios que ainda faltam: ${intake.missing.join(', ')}. (NUNCA pergunte se quer "cama Queen inteira" ou "2 solteiro unidas" — sobre cama, pergunte apenas "cama Queen ou 2 camas de solteiro".)`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DADOS_OBRIGATORIOS_FALTANTES',
          dados: { campos_faltantes: intake.missing },
          instrucao_para_ia: msgFalta,
          instrucao_resposta_ia: msgFalta,
        };
      }

      if (hospedes > maxGuestsPerFlat) {
        const flatsSug = Math.ceil(hospedes / maxGuestsPerFlat);
        const msg =
          hospedes === 3 && !extraBedEnabled
            ? 'Explique educadamente ao cliente que o padrão oficial dos nossos flats comporta até 2 hóspedes, e pergunte se deseja gerar um pacote de 2 apartamentos (com 1 único PIX) ou consultar a gerência para exceção.'
            : `Explique ao cliente que cada flat comporta até ${maxGuestsPerFlat} hóspedes e ofereça gerar um pacote unificado de *${flatsSug} flats* com pagamento único.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: hospedes === 3 && !extraBedEnabled ? 'TERCEIRO_HOSPEDE_REQUER_EXCECAO' : 'CAPACIDADE_POR_FLAT_EXCEDIDA',
          dados: { flats_sugeridos_pacote: flatsSug },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const reqSingle = normalizeFlatRequirements({
        ...args,
        preferencia_cama: intake.effectiveBedPreference,
      });

      const q = resolveAgentLivePricingQuote(db, checkin, checkout, hospedes, intake.effectiveBedPreference, {
        phone: context.telefone_remetente,
        guestId: context.hospede?.id,
        guestName: rawNomeHospede || nomeSolicitante || context.hospede?.nome,
        includeBreakfast: comCafe,
      });
      const valorTotal = comCafe ? q.totalComCafePix : q.totalSemCafePix;
      const valorCartaoSimulado = comCafe ? q.totalComCafeCartao : q.totalSemCafeCartao;
      const cleaningFeeEffective = comCafe ? q.taxaLimpezaComCafe : q.taxaLimpezaSemCafe;
      const mediaDiariaPix = round2Local(valorTotal / Math.max(1, diarias));
      const mediaDiariaCartao = round2Local(valorCartaoSimulado / Math.max(1, diarias));

      // Verifica disponibilidade real no Raio-X (respeitando requisitos pedidos e calculando escassez!)
      const nowMsHold = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
      const searchSinglePre = db
        ? findAvailableFlatsWithRequirements(db, { checkin, checkout, requirements: reqSingle, nowMs: nowMsHold })
        : { allAvailable: [{ flat: { id: 1, number: '101' }, profile: { number: '101' } }], matchingAvailable: [{ flat: { id: 1, number: '101' }, profile: { number: '101' } }], alternatives: [] };

      if (db && Array.isArray(db.flats) && db.flats.length > 0 && searchSinglePre.matchingAvailable.length === 0) {
        const altDesc = searchSinglePre.alternatives.map((a) => a.descricao).join(' ');
        const msgIndisp =
          reqSingle.hasSpecificRequirement && searchSinglePre.allAvailable.length > 0
            ? `Informe com transparência ao cliente que para ${checkin} a ${checkout} não há unidade disponível com o requisito solicitado (${reqSingle.reasons.join(', ')}). ${altDesc} Pergunte se podemos prosseguir com alguma alternativa disponível.`
            : `Informe com empatia que não há disponibilidade para o período de ${checkin} a ${checkout}. Pergunte se há flexibilidade nas datas.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: reqSingle.hasSpecificRequirement && searchSinglePre.allAvailable.length > 0 ? 'REQUISITO_FLAT_INDISPONIVEL' : 'SEM_DISPONIBILIDADE_NO_PERIODO',
          dados: {
            requisitos_solicitados: reqSingle.reasons,
            alternativas_disponiveis: searchSinglePre.alternatives.map((a) => a.descricao),
          },
          instrucao_para_ia: msgIndisp,
          instrucao_resposta_ia: msgIndisp,
        };
      }

      const holdInfo = computeDynamicPreReservationHold(db, {
        checkinDate: checkin,
        availableFlatsCount: searchSinglePre.allAvailable.length || 1,
        matchingFlatsCount: searchSinglePre.matchingAvailable.length || 1,
        hasSpecificRequirement: reqSingle.hasSpecificRequirement,
        nowOverride: nowMsHold,
      });

      // Proteção para clientes do CRM com Boleto Faturado ou Pagamento no Check-in (NÃO gera PIX indevido!)
      if (q.requiresManagerPaymentValidation && args.confirmacao_hospede) {
        const payModeLabel = q.defaultPaymentMode === 'faturado_boleto' ? 'Boleto Faturado' : 'Pagamento no Check-in';
        await notifyAdminWhatsApp({
          nivel_urgencia: 'ALTA',
          categoria: 'SOLICITACAO_RESERVA_FATURADA_CRM',
          hospede_nome: nomePagador || context.hospede?.nome || 'Cliente CRM',
          telefone: context.telefone_remetente,
          resumo:
            `Cliente com condição especial no CRM (*${payModeLabel}*${q.isCrmFixedRate ? ` • Tarifa Fixa ${q.crmFixedTariff.entityName}` : ''}) confirmou solicitação de reserva:\n` +
            `• Período: ${checkin} a ${checkout} (${diarias} diária(s))\n` +
            `• Hóspedes: ${hospedes} | ${comCafe ? 'Com Café' : 'Sem Café'} | ${q.wantsTwin ? '2 Solteiro' : 'Cama Queen'}\n` +
            `${reqSingle.hasSpecificRequirement ? `• Requisito (Travar Flat): ${reqSingle.lockReason}\n` : ''}` +
            `• Valor total calculado: R$ ${valorTotal.toFixed(2)}${cleaningFeeEffective > 0 ? ` (inclui R$ ${cleaningFeeEffective.toFixed(2)} limpeza)` : ''}\n` +
            `PIX NÃO gerado automaticamente. Validar e confirmar no PMS.`,
          context,
        });
        const msgFat =
          `Confirme com simpatia para *${nomePagador}* os dados da solicitação (${checkin} a ${checkout}, ${hospedes} pessoa(s), ${comCafe ? 'Com Café' : 'Sem Café'}, valor total *R$ ${valorTotal.toFixed(2)}* — média de *R$ ${mediaDiariaPix.toFixed(2)}/diária*, sem discriminar taxa de limpeza) ` +
          `e explique que, pela condição de *${payModeLabel}* cadastrada no nosso sistema, já acionamos a administração agora para validar e confirmar a reserva diretamente (sem gerar cobrança PIX antecipada).`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'FATURAMENTO_REQUER_VALIDACAO_GESTOR',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            diarias,
            quantidade_hospedes: hospedes,
            incluir_cafe: comCafe,
            valor_total: valorTotal,
            media_diaria_pix: mediaDiariaPix,
            tarifa_fixa_crm: Boolean(q.isCrmFixedRate),
            modo_pagamento_crm: q.defaultPaymentMode,
            requisitos_flat: reqSingle.reasons,
          },
          instrucao_para_ia: msgFat,
          instrucao_resposta_ia: msgFat,
        };
      }

      const faltaIdentificacaoObrigatoria = paraTerceiro ? !nomeSolicitante : !rawNomeHospede;
      if (!args.confirmacao_hospede || faltaIdentificacaoObrigatoria) {
        let orientacaoIdentificacao = '';
        if (paraTerceiro) {
          orientacaoIdentificacao = !nomeSolicitante
            ? 'Como a reserva é para outra pessoa/empresa, peça apenas o *nome do solicitante (ou empresa)* para vincular à pré-reserva — explique que os dados do hóspede são opcionais agora e poderão ser preenchidos depois pelo link seguro enviado após a confirmação.'
            : rawNomeHospede
              ? `${nomeConhecidoPeloTelefone ? 'NÃO peça o nome completo do solicitante (já identificado pelo telefone). ' : ''}Confirme se podemos gerar a pré-reserva solicitada por *${nomeSolicitante}* para o hóspede *${rawNomeHospede}*.`
              : `${nomeConhecidoPeloTelefone ? 'NÃO peça o nome completo do solicitante (já identificado pelo telefone). ' : ''}Confirme se podemos gerar a pré-reserva em nome do solicitante *${nomeSolicitante}* (os dados do hóspede poderão ser preenchidos depois pelo link seguro que enviaremos após a confirmação).`;
        } else {
          orientacaoIdentificacao = !rawNomeHospede
            ? 'Peça também o *nome completo* do titular para vincular à pré-reserva (ou informe que, se estiver reservando para outra pessoa/empresa, basta informar o nome do solicitante e preencher o hóspede depois via link).'
            : nomeConhecidoPeloTelefone
              ? `NÃO peça o nome completo (o cliente já foi identificado pelo telefone como *${rawNomeHospede}*). Apenas confirme se a pré-reserva pode ser emitida em nome de *${rawNomeHospede}* (e avise que, se for para outra pessoa/empresa, basta informar).`
              : `Confirme se a reserva pode ser emitida em nome de *${rawNomeHospede}*.`;
        }

        const reqResumo = reqSingle.hasSpecificRequirement
          ? (reqSingle.flatNumber
              ? `, no *Flat ${reqSingle.flatNumber}* (bloqueado contra troca)`
              : `, com preferência garantida e travada (${reqSingle.reasons.join(', ')})`)
          : '';
        const payResumo = q.requiresManagerPaymentValidation
          ? `no valor total de *R$ ${valorTotal.toFixed(2)}* (média de *R$ ${mediaDiariaPix.toFixed(2)}/diária* — condição cadastrada: ${q.defaultPaymentMode === 'faturado_boleto' ? 'Boleto Faturado' : 'Pagamento no Check-in'}, validado pela administração sem cobrança PIX antecipada).`
          : `no valor total de *R$ ${valorTotal.toFixed(2)}* no PIX com desconto (média de *R$ ${mediaDiariaPix.toFixed(2)}/diária*) ou *R$ ${valorCartaoSimulado.toFixed(2)}* no Cartão (média de *R$ ${mediaDiariaCartao.toFixed(2)}/diária*), com validade da pré-reserva de *${holdInfo.holdDurationLabel}*.`;

        const msg =
          `Informe ao cliente o resumo para bloqueio da pré-reserva: período de ${checkin} a ${checkout} (${diarias} diária(s)), ` +
          `total de hóspedes: *${hospedes}* (${hospedes === 1 ? '1 pessoa' : `${hospedes} pessoas`}), canal da reserva: *WhatsApp*, ` +
          `plano ${comCafe ? 'COM café da manhã incluso no flat' : 'Somente Hospedagem'}${q.wantsTwin ? ' (2 camas de solteiro)' : ' (cama Queen)'}${reqResumo}, ` +
          `${payResumo} REGRAS DE APRESENTAÇÃO: NUNCA especifique, separe ou mencione "taxa de limpeza" — informe APENAS o Valor Total e a Média por Diária (já com tudo incluso sobre o total). ${orientacaoIdentificacao}`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            data_checkin: checkin,
            data_checkout: checkout,
            diarias,
            quantidade_hospedes: hospedes,
            canal_reserva: 'WhatsApp',
            incluir_cafe: comCafe,
            preferencia_cama: q.wantsTwin ? 'solteiro' : (reqSingle.wantsWholeQueenBed ? 'cama_inteira' : 'casal'),
            taxa_camas_solteiro: q.twinFee,
            tarifa_fixa_crm: Boolean(q.isCrmFixedRate),
            valor_total: valorTotal,
            media_diaria_pix: mediaDiariaPix,
            valor_cartao: valorCartaoSimulado,
            media_diaria_cartao: mediaDiariaCartao,
            validade_bloqueio_minutos: holdInfo.holdDurationMinutes,
            validade_bloqueio_label: holdInfo.holdDurationLabel,
            requisitos_flat: reqSingle.reasons,
            flat_sera_travado: reqSingle.shouldLockFlat,
            reserva_para_terceiro: paraTerceiro,
            nome_solicitante: nomeSolicitante || null,
            nome_hospede: rawNomeHospede || null,
            nome_conhecido_pelo_telefone: nomeConhecidoPeloTelefone,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const baseUrl =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
        'https://corpflats.com.br';

      // Se o cliente enviou dados de veículo no WhatsApp antes da criação da reserva, vincula automaticamente agora
      let veiculoVinculado = null;
      if (typeof globalThis.consumePendingVehicleForPhone === 'function') {
        veiculoVinculado = globalThis.consumePendingVehicleForPhone(db, context.telefone_remetente);
      }
      if (!veiculoVinculado && context.runtime?.conversation?.pendingVehicle?.plate) {
        veiculoVinculado = { ...context.runtime.conversation.pendingVehicle };
        delete context.runtime.conversation.pendingVehicle;
      }

      const nowIso = new Date(nowMsHold).toISOString();
      const holdMinutes = holdInfo.holdDurationMinutes;
      const expiresAt = holdInfo.expiresAt;
      const reminderLeadMinutes = holdInfo.reminderLeadMinutes;
      const reminderAt = holdInfo.reminderAt;

      let codigoPreReserva = `CF-${Math.floor(100000 + Math.random() * 900000)}`;
      let selectedFlat = searchSinglePre.matchingAvailable[0]?.flat || { id: 1, number: '101' };

      const cleanTxId = codigoPreReserva.replace(/[^a-zA-Z0-9]/g, '').substring(0, 25);
      let chavePix = generateStaticPixPayload({
        pixKey: db?.settings?.interConfig?.pixKey || '47964813000165',
        amount: valorTotal,
        merchantName: 'CORPFLATS LTDA',
        merchantCity: 'CAMPOS DOS GOYTACAZES',
        txid: cleanTxId,
      });
      let resolvedPixTxId = cleanTxId;

      if (typeof globalThis.createInterPixCob === 'function') {
        try {
          const cobDesc = `Reserva ${codigoPreReserva} - Flat ${selectedFlat.number || selectedFlat.id}`;
          const docSolSingle = String(args.documento_solicitante || '').trim();
          const interCob = globalThis.createInterPixCob.length >= 3
            ? await globalThis.createInterPixCob(
                db?.settings?.interConfig,
                cleanTxId,
                valorTotal,
                nomePagador,
                docSolSingle,
                cobDesc
              )
            : await globalThis.createInterPixCob({
                amount: valorTotal,
                description: cobDesc,
                debtorName: nomePagador,
                debtorDocument: docSolSingle,
                reservationCode: codigoPreReserva,
                expirationSeconds: holdInfo.expirationSeconds,
              });
          if (interCob && interCob.pixCopiaECola) {
            chavePix = interCob.pixCopiaECola;
            resolvedPixTxId = interCob.txid || cleanTxId;
          }
        } catch (interErr) {
          console.warn(`[gerar_link_reserva] Fallback para PIX estático (${codigoPreReserva}):`, interErr.message);
        }
      }

      const linkPagamento = `${baseUrl}/minha-reserva/${encodeURIComponent(codigoPreReserva)}`;
      const cardTotalAmount = valorCartaoSimulado;
      const cleaningFee = cleaningFeeEffective;
      const netRoomTotal = Math.max(0, valorTotal - cleaningFee - q.adicionalTerceiroHospedeTotal - q.twinFee);
      const dailyRate = Math.round((netRoomTotal / diarias) * 100) / 100;
      const inD = new Date(`${checkin}T12:00:00Z`);
      const nightlyArr = comCafe ? q.comCafeNightlyRates : q.discountedNightlyRates;
      const dailyRates = Array.from({ length: diarias }, (_, i) => {
        const dStr = new Date(inD.getTime() + i * 86400000).toISOString().slice(0, 10);
        return { date: dStr, rate: nightlyArr[i] ?? dailyRate, channel: 'whatsapp' };
      });

      if (db) {
        if (!Array.isArray(db.reservations)) db.reservations = [];
        if (!Array.isArray(db.guests)) db.guests = [];
        if (!Array.isArray(db.preReservations)) db.preReservations = [];

        const cleanPhone = normalizePhoneDigits(context.telefone_remetente);
        let guestRecord = null;
        if (!paraTerceiro) {
          const existingByPhone = db.guests.find((g) => cleanPhone && phonesMatch(g.phone || '', cleanPhone));
          const existingByPhoneName = String(existingByPhone?.fullName || existingByPhone?.name || '').trim();
          const isPhoneOwnedByDifferentRequester = Boolean(
            existingByPhone &&
            existingByPhoneName &&
            nomeTitular &&
            existingByPhoneName.toLowerCase() !== nomeTitular.toLowerCase() &&
            !existingByPhoneName.toLowerCase().includes(nomeTitular.toLowerCase().split(/\s+/)[0]) &&
            !nomeTitular.toLowerCase().includes(existingByPhoneName.toLowerCase().split(/\s+/)[0])
          );
          if (isPhoneOwnedByDifferentRequester) {
            guestRecord = db.guests.find(
              (g) => g && g.name && String(g.name).trim().toLowerCase() === nomeTitular.toLowerCase()
            ) || null;
            if (!guestRecord) {
              const nextGuestId = db.guests.length > 0 ? Math.max(...db.guests.map((g) => Number(g.id) || 0)) + 1 : 1;
              guestRecord = {
                id: nextGuestId,
                name: nomeTitular,
                fullName: nomeTitular,
                phone: '',
                email: '',
                document: '',
                cpf: '',
                notes: '',
                totalStays: 1,
                lastStay: checkin,
                createdAt: nowIso,
              };
              db.guests.push(guestRecord);
            } else {
              guestRecord.lastStay = checkin;
            }
          } else {
            guestRecord = existingByPhone || null;
            if (!guestRecord) {
              const nextGuestId = db.guests.length > 0 ? Math.max(...db.guests.map((g) => Number(g.id) || 0)) + 1 : 1;
              guestRecord = {
                id: nextGuestId,
                name: nomeTitular,
                fullName: nomeTitular,
                phone: cleanPhone,
                email: '',
                document: '',
                cpf: '',
                notes: '',
                totalStays: 1,
                lastStay: checkin,
                createdAt: nowIso,
              };
              db.guests.push(guestRecord);
            } else if (nomeTitular) {
              guestRecord.name = nomeTitular;
              if (!guestRecord.fullName) guestRecord.fullName = nomeTitular;
              guestRecord.lastStay = checkin;
            }
          }
        } else if (!hospedePendente && rawNomeHospede) {
          guestRecord = db.guests.find(
            (g) => g && g.name && String(g.name).trim().toLowerCase() === rawNomeHospede.toLowerCase()
          );
          if (!guestRecord) {
            const nextGuestId = db.guests.length > 0 ? Math.max(...db.guests.map((g) => Number(g.id) || 0)) + 1 : 1;
            guestRecord = {
              id: nextGuestId,
              name: rawNomeHospede,
              phone: '',
              email: '',
              document: '',
              cpf: '',
              notes: '',
              totalStays: 1,
              lastStay: checkin,
              createdAt: nowIso,
            };
            db.guests.push(guestRecord);
          } else {
            guestRecord.lastStay = checkin;
          }
        }

        const nextResId = db.reservations.length > 0
          ? Math.max(...db.reservations.map((r) => Number(r.id) || 0)) + 1
          : 1;
        const charges = [];
        if (cleaningFee > 0) {
          charges.push({
            id: `charge_cleaning_${nextResId}`,
            type: 'cleaning',
            title: 'Taxa de Limpeza',
            amount: cleaningFee,
          });
        }
        if (q.twinFee > 0) {
          charges.push({
            id: `charge_twin_${nextResId}`,
            type: 'twin_beds',
            title: 'Preparação 2 Camas de Solteiro',
            amount: q.twinFee,
          });
        }

        const preparedGuests = Array.from({ length: hospedes }, (_, idx) => ({
          index: idx + 1,
          guestId: idx === 0 && guestRecord ? guestRecord.id : null,
          name: idx === 0 ? (hospedePendente ? '' : nomeTitular) : `Hóspede ${idx + 1}`,
          cpf: '',
          phone: idx === 0 && !paraTerceiro ? cleanPhone : '',
          email: '',
          hasCompletedCheckin: false,
          checkinCompletedAt: null,
        }));

        const newReservation = {
          id: nextResId,
          code: codigoPreReserva,
          reservationCode: codigoPreReserva,
          flatId: selectedFlat.id || selectedFlat.number,
          flatNumber: String(selectedFlat.number || selectedFlat.id),
          isFlatLocked: Boolean(reqSingle.shouldLockFlat),
          flatLocked: Boolean(reqSingle.shouldLockFlat),
          isPreferredFlat: Boolean(reqSingle.shouldLockFlat),
          flatLockReason: reqSingle.lockReason || '',
          ...(reqSingle.flatNumber ? { requestedFlat: reqSingle.flatNumber } : {}),
          ...(reqSingle.hasSpecificRequirement ? { specialRequests: reqSingle.lockReason } : {}),
          ...(q.crmFixedTariff?.matchedCompanyId ? { companyId: q.crmFixedTariff.matchedCompanyId } : {}),
          ...(q.isCrmFixedRate ? {
            pricingSource: 'crm_fixed_rate',
            fixedRateApplied: true,
            fixedRateSourceKind: q.crmFixedTariff.sourceKind,
            fixedRateEntityId: q.crmFixedTariff.entityId,
            fixedRateEntityName: q.crmFixedTariff.entityName,
          } : {}),
          guestId: guestRecord ? guestRecord.id : (q.crmFixedTariff?.matchedGuestId ?? null),
          guestName: nomeTitular,
          guestPending: hospedePendente,
          guestPhone: paraTerceiro ? '' : cleanPhone,
          phone: cleanPhone,
          guestEmail: '',
          guestDocument: '',
          guestCpf: '',
          hideFinancialForGuest: paraTerceiro,
          requesterType: paraTerceiro ? 'other_person' : 'guest',
          ...(paraTerceiro
            ? {
                requesterName: nomeSolicitante,
                requesterPhone: context.telefone_remetente,
                requesterEmail: emailSolicitante,
                requesterInfo: {
                  type: 'other_person',
                  name: nomeSolicitante,
                  phone: context.telefone_remetente,
                  whatsapp: context.telefone_remetente,
                  email: emailSolicitante,
                },
                credentialStatus: hospedePendente ? 'pending_agency' : 'completed',
              }
            : {}),
          checkinDate: checkin,
          checkoutDate: checkout,
          checkinTime: '14:00',
          checkoutTime: '12:00',
          status: 'pre_reserva',
          paymentStatus: 'pendente',
          paymentMethod: 'pix',
          channel: 'whatsapp',
          source: 'whatsapp',
          ratePlan: comCafe ? 'with_breakfast' : 'room_only',
          includeBreakfast: comCafe,
          breakfastIncluded: comCafe,
          twinBeds: Boolean(q.wantsTwin),
          bedType: q.wantsTwin ? 'twin' : 'queen',
          guestsCount: hospedes,
          guestCount: hospedes,
          numGuests: hospedes,
          adults: hospedes,
          children: 0,
          guests: preparedGuests,
          totalAmount: valorTotal,
          cardTotalAmount,
          dailyRate,
          dailyRates,
          cleaningFee,
          charges,
          paidAmount: 0,
          payments: [],
          expiresAt,
          holdPreset: holdInfo.holdPreset,
          holdDurationMinutes: holdMinutes,
          holdDurationLabel: holdInfo.holdDurationLabel,
          holdTierReason: holdInfo.tierReason,
          sendExpirationReminder: true,
          reminderLeadMinutes,
          reminderLeadLabel: holdInfo.reminderLeadLabel,
          reminderAt,
          pixCopiaECola: chavePix,
          pixTxId: resolvedPixTxId,
          pixChargedAmount: valorTotal,
          _needsOfficialPreResDispatch: false,
          _preReservationRulerSentAt: nowIso,
          ...(veiculoVinculado?.plate ? {
            vehicle: { ...veiculoVinculado, updatedAt: nowIso },
            vehiclePlate: veiculoVinculado.plate,
            vehicleModel: veiculoVinculado.model || '',
            vehicleColor: veiculoVinculado.color || '',
          } : {}),
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        db.reservations.unshift(newReservation);
        try {
          if (typeof globalThis.notifyAdminAllocateLastUsed === 'function') {
            globalThis.notifyAdminAllocateLastUsed({
              reservation: newReservation,
              flat: selectedFlat,
              sourceLabel: 'IA Sofia (WhatsApp)',
              targetDb: db,
            });
          }
        } catch (_) {}

        db.preReservations.push({
          id: nextResId,
          code: codigoPreReserva,
          flatId: newReservation.flatId,
          flatNumber: newReservation.flatNumber,
          guestName: nomeTitular,
          guestPhone: paraTerceiro ? '' : context.telefone_remetente,
          requesterName: paraTerceiro ? nomeSolicitante : '',
          requesterPhone: paraTerceiro ? context.telefone_remetente : '',
          checkinDate: checkin,
          checkoutDate: checkout,
          guests: hospedes,
          withBreakfast: comCafe,
          totalAmount: valorTotal,
          cardTotalAmount,
          pixCopiaECola: chavePix,
          pixTxId: resolvedPixTxId,
          vehicle: veiculoVinculado || null,
          status: 'pending_payment',
          expiresAt,
          reminderAt,
          createdAt: nowIso,
        });

        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }

        if (typeof context.runtime?.createNotification === 'function') {
          try {
            context.runtime.createNotification({
              category: 'reservation',
              title: `🛎️ Pré-reserva ${codigoPreReserva} gerada pela Sofia`,
              message:
                `${nomePagador} • Flat ${newReservation.flatNumber} (${checkin} a ${checkout}, ${hospedes} pax, ${comCafe ? 'Com Café' : 'Sem Café'}) • ` +
                `R$ ${valorTotal.toFixed(2)} PIX • Validade: ${holdInfo.holdDurationLabel}` +
                `${q.isCrmFixedRate ? ` • Tarifa Fixa CRM (${q.crmFixedTariff.entityName})` : ''}` +
                `${reqSingle.shouldLockFlat ? ` • 🔒 Flat Travado (${reqSingle.lockReason})` : ''}`,
              severity: 'info',
              targetUrl: '/reservas',
              link: '/reservas',
            });
          } catch (_) {}
        }

        if (getReservationAssistantConfig(db).notifyAdminOnPreReservation && !context.runtime?.suppressExternalSend) {
          try {
            await notifyAdminWhatsApp({
              nivel_urgencia: 'BAIXA',
              categoria: 'PRE_RESERVA_CRIADA_ASSISTENTE',
              hospede_nome: nomePagador,
              telefone: context.telefone_remetente,
              resumo:
                `Pré-reserva *${codigoPreReserva}* gerada pelo Assistente de Reservas:\n` +
                `• Flat ${newReservation.flatNumber}${reqSingle.shouldLockFlat ? ` (🔒 Travado: ${reqSingle.lockReason})` : ''}\n` +
                `• Período: ${checkin} a ${checkout} (${diarias} diária(s)) | ${hospedes} pax | ${comCafe ? 'Com Café' : 'Sem Café'} | ${q.wantsTwin ? '2 Solteiro' : 'Cama Queen'}\n` +
                `• Valor PIX: R$ ${valorTotal.toFixed(2)} | Cartão: R$ ${cardTotalAmount.toFixed(2)}${q.isCrmFixedRate ? ` (💎 Tarifa Fixa CRM: ${q.crmFixedTariff.entityName})` : ''}\n` +
                `• Validade dinâmica: ${holdInfo.holdDurationLabel}`,
              context,
            });
          } catch (_) {}
        }

        if (typeof triggerImmediateWhatsApp === 'function' && !context.runtime?.suppressExternalSend) {
          try {
            await triggerImmediateWhatsApp(
              db,
              context.runtime?.saveDatabase || null,
              'pre_reservation_created',
              newReservation,
              baseUrl
            );
          } catch (trigErr) {
            console.warn(`[gerar_link_reserva] Aviso ao acionar régua pre_reservation_created (${codigoPreReserva}):`, trigErr.message);
          }
        }
      }

      const infoVeiculo = veiculoVinculado?.plate
        ? ` Informe também que o veículo placa *${veiculoVinculado.plate}* informado anteriormente já foi vinculado automaticamente à reserva.`
        : '';
      const destinatarioResumo = paraTerceiro
        ? (rawNomeHospede
            ? `solicitada por *${nomeSolicitante}* para o hóspede *${rawNomeHospede}*`
            : `em nome do solicitante *${nomeSolicitante}* (hóspede a definir após confirmação)`)
        : `para *${nomeTitular}*`;
      const notaCredenciamento = hospedePendente
        ? ' Avise também que, assim que o pagamento for confirmado, enviaremos automaticamente o link seguro de credenciamento para preencher os dados do hóspede antes do check-in.'
        : '';
      const flatDisclosureInstruction = reqSingle.flatNumber
        ? `Confirme que o *Flat ${selectedFlat.number}* solicitado foi separado e travado contra troca nesta pré-reserva.`
        : reqSingle.hasSpecificRequirement
          ? `Confirme que uma unidade atendendo ao requisito solicitado (${reqSingle.reasons.join(', ')}) foi separada e travada — NÃO informe o número específico do flat antes do pagamento (ele é revelado automaticamente após a confirmação).`
          : `NÃO informe o número específico do flat antes do pagamento (ele é revelado automaticamente após a confirmação).`;
      const msg =
        `Confirme de forma enxuta que a cotação e pré-reserva *${codigoPreReserva}* (1 flat) foram separadas com validade de *${holdInfo.holdDurationLabel}* ${destinatarioResumo} (${checkin} a ${checkout}), ` +
        `informando *${hospedes} ${hospedes === 1 ? 'hóspede' : 'hóspedes'}*, valor total de *R$ ${valorTotal.toFixed(2)}* no PIX (média de *R$ ${mediaDiariaPix.toFixed(2)}/diária*) ou *R$ ${cardTotalAmount.toFixed(2)}* no Cartão (média de *R$ ${mediaDiariaCartao.toFixed(2)}/diária*) — NUNCA especifique ou mencione taxa de limpeza. ${flatDisclosureInstruction} ` +
        `A mensagem oficial com o resumo completo da cotação e os botões interativos de pagamento (Ver Reserva & Pagar e Copiar Código PIX) já foi enviada — NÃO cole código PIX Copia e Cola nem links no texto; oriente apenas a usar os botões enviados.${notaCredenciamento}${infoVeiculo}`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          codigo_pre_reserva: codigoPreReserva,
          flat_number: String(selectedFlat.number || selectedFlat.id),
          flat_travado: Boolean(reqSingle.shouldLockFlat),
          motivo_trava_flat: reqSingle.lockReason || null,
          tarifa_fixa_crm: Boolean(q.isCrmFixedRate),
          nome_hospede: nomeTitular,
          reserva_para_terceiro: paraTerceiro,
          nome_solicitante: paraTerceiro ? nomeSolicitante : null,
          hospede_pendente: hospedePendente,
          data_checkin: checkin,
          data_checkout: checkout,
          quantidade_hospedes: hospedes,
          canal_reserva: 'WhatsApp',
          valor_total: valorTotal,
          media_diaria_pix: mediaDiariaPix,
          valor_cartao: cardTotalAmount,
          media_diaria_cartao: mediaDiariaCartao,
          link_reserva: linkPagamento,
          chave_pix: chavePix,
          veiculo_vinculado: veiculoVinculado || null,
          validade_bloqueio_minutos: holdMinutes,
          validade_bloqueio_label: holdInfo.holdDurationLabel,
          hold_tier_reason: holdInfo.tierReason,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: args.nome_hospede || args.nome_solicitante || context.hospede?.nome || 'Lead Comercial',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar gerar_link_reserva: ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao cliente informando que houve uma oscilação ao gerar o link de pagamento, mas que a recepção já foi notificada para enviar o PIX manualmente em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const consultarDetalhesReservaTool = {
  name: 'consultar_detalhes_reserva',
  description:
    'Consulta os detalhes completos da reserva ativa, futura ou recém-concluída vinculada ao hóspede (imóvel/flat, datas de check-in e check-out, ' +
    'status de pagamento, rede/senha de Wi-Fi, link de pré-check-in digital e link do comprovante/recibo).',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      codigo_reserva: {
        type: 'STRING',
        description: 'Código opcional da reserva caso o hóspede mencione outro código específico.',
      },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const baseUrl = String(
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
        'https://corpflats.com.br'
      ).replace(/\/+$/, '');
      const cleanSenderPhone = normalizePhoneDigits(context.telefone_remetente || '');
      const requestedCodeRaw = String(args?.codigo_reserva || '').trim();
      const requestedCodeUpper = requestedCodeRaw.toUpperCase();
      const concurrentPkgs = Array.isArray(context.pacotes_vinculados_solicitante)
        ? context.pacotes_vinculados_solicitante
        : [];
      const otherStays = Array.isArray(context.outras_reservas_ativas_ou_futuras)
        ? context.outras_reservas_ativas_ou_futuras
        : [];

      // Se o cliente pediu detalhes de um pacote PKG-* específico vinculado a este telefone
      if (requestedCodeUpper && /^PKG-/i.test(requestedCodeUpper) && db) {
        const matchedLinkedPkg = concurrentPkgs.find(
          (p) => String(p?.packageCode || p?.codigo_pacote || '').trim().toUpperCase() === requestedCodeUpper
        );
        const authorizedPkgRes = Array.isArray(db.reservations)
          ? db.reservations.find((r) => {
              if (!r) return false;
              const pCode = String(r.packageCode || r.packageId || '').trim().toUpperCase();
              if (pCode !== requestedCodeUpper) return false;
              const priv = evaluateReservationFinancialPrivacy(r, cleanSenderPhone);
              return Boolean(priv.isSenderRequester && !priv.ocultarFinanceiro);
            })
          : null;

        if (matchedLinkedPkg || authorizedPkgRes) {
          const s = computePackageSummary(db, requestedCodeUpper, {
            baseUrl,
            computeCardAmountFromPix,
          });
          if (s && s.activeFlatsCount > 0) {
            const pkgFlats = s.items
              .filter((it) => it.isActive)
              .map((it) => ({
                codigo_reserva: it.code,
                flat: it.flatNumber,
                data_checkin: it.checkinDate,
                data_checkout: it.checkoutDate,
                quantidade_hospedes: it.guestCount,
                hospede_titular: it.informGuestsLater ? 'A informar após pagamento' : it.guestName,
                valor_flat: it.totalAmount,
              }));
            const flatsTxt = pkgFlats
              .map((f) => `Flat ${f.flat} (${f.data_checkin} a ${f.data_checkout}, ${f.hospede_titular}, R$ ${Number(f.valor_flat || 0).toFixed(2)})`)
              .join('; ');
            const isPkgPaid = Number(s.pendingAmount || 0) <= 0.01;
            const msgPkg = !isPkgPaid
              ? `Apresente ao solicitante o resumo consolidado do pacote *${s.packageCode}* (${s.activeFlatsCount} flats: ${flatsTxt}), ` +
                `com valor pendente unificado de *R$ ${Number(s.pendingAmount || 0).toFixed(2)}* no PIX, ` +
                `painel do Gestor de Viagem (${s.packagePortalUrl}) e link único de cadastro dos hóspedes (${s.batchCredentialUrl}).`
              : `Apresente ao solicitante o resumo consolidado do pacote confirmado *${s.packageCode}* (${s.activeFlatsCount} flats: ${flatsTxt}), ` +
                `valor total pago de *R$ ${Number(s.totalAmount || 0).toFixed(2)}*, ` +
                `painel do Gestor de Viagem / recibo único e 1 NFS-e consolidada (${s.packagePortalUrl}) e link de cadastro/revisão dos hóspedes (${s.batchCredentialUrl}).`;

            return {
              status: 'SUCESSO_EXECUTADO',
              dados: {
                codigo_pacote: s.packageCode,
                status_pagamento: isPkgPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
                valor_total: Number(s.totalAmount || 0),
                valor_pago: Number(s.paidAmount || 0),
                valor_pendente: Number(s.pendingAmount || 0),
                link_comprovante_pagamento: s.packagePortalUrl,
                link_credenciamento_hospedes: s.batchCredentialUrl,
                pacote_multi_flat: {
                  packageCode: s.packageCode,
                  quantidade_flats_ativos: s.activeFlatsCount,
                  totalAmount: s.totalAmount,
                  paidAmount: s.paidAmount,
                  pendingAmount: s.pendingAmount,
                  packagePortalUrl: s.packagePortalUrl,
                  batchCredentialUrl: s.batchCredentialUrl,
                  flats: pkgFlats,
                },
              },
              instrucao_para_ia: msgPkg,
              instrucao_resposta_ia: msgPkg,
            };
          }
        }
      }

      // Se o cliente informou o código de outra reserva individual vinculada a este telefone
      let reserva = context.reserva_ativa || context.reserva_atual;
      let explicitTargetRes = null;
      if (requestedCodeUpper && !/^PKG-/i.test(requestedCodeUpper) && Array.isArray(db?.reservations)) {
        const matchesOwnPhone = (r) =>
          Boolean(
            r &&
              (phonesMatch(r.guestPhone || r.phone, cleanSenderPhone) ||
                phonesMatch(r.whatsappPhone, cleanSenderPhone) ||
                phonesMatch(r.requesterInfo?.phone || r.requesterInfo?.whatsapp || r.requesterPhone, cleanSenderPhone) ||
                (Array.isArray(r.guests) &&
                  r.guests.some((g) => phonesMatch(g?.whatsappPhone || g?.phone || g?.whatsapp, cleanSenderPhone))))
          );
        const foundAlt = db.reservations.find((r) => {
          if (!r || !matchesOwnPhone(r)) return false;
          const rCode = String(r.code || r.reservationCode || '').trim().toUpperCase();
          return rCode === requestedCodeUpper;
        });
        if (foundAlt && (!reserva || String(reserva.id || '').trim().toUpperCase() !== requestedCodeUpper)) {
          explicitTargetRes = foundAlt;
          const altFlat = String(foundAlt.flatNumber || 'S/N');
          const altCode = String(foundAlt.code || foundAlt.reservationCode || requestedCodeUpper).trim();
          const altPriv = evaluateReservationFinancialPrivacy(foundAlt, cleanSenderPhone);
          const altStL = String(foundAlt.status || '').toLowerCase().trim();
          const altPayL = String(foundAlt.paymentStatus || '').toLowerCase().trim();
          const altIsPaid = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(altPayL);
          const altPreRes = ['pre_reserva', 'pendente', 'pending_payment'].includes(altStL);
          reserva = {
            id: altCode,
            reserva_id: altCode,
            raw_id: foundAlt.id ?? null,
            nome_imovel: `Flat ${altFlat}`,
            data_checkin: String(foundAlt.checkinDate || '').slice(0, 10),
            data_checkout: String(foundAlt.checkoutDate || '').slice(0, 10),
            status_reserva: altPreRes ? 'PRE_RESERVA' : 'CONFIRMADA',
            status_pagamento: altIsPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
            ocultar_financeiro: altPriv.ocultarFinanceiro,
            indice_hospede: altPriv.isCompanionSender ? altPriv.matchedCompanionGuestNumber : 1,
            quantidade_hospedes: resolveReservationGuestCount(foundAlt),
            canal_reserva: String(foundAlt.channel || 'whatsapp').toLowerCase(),
            canal_reserva_nome: formatReservationChannelLabel(foundAlt),
            wifi_rede: `apto ${altFlat}`,
            wifi_senha: db?.whatsappAiSettings?.knowledgeBase?.wifiPassword || '1234567890123',
            cafe_incluso: Boolean(foundAlt.includeBreakfast ?? foundAlt.hasBreakfast ?? false),
            valor_diaria: Number(foundAlt.dailyRate || 237),
            valor_total: round2Local(Number(foundAlt.totalAmount || 0)),
          };
        }
      }

      if (!reserva) {
        const msg =
          'Explique educadamente que você não localizou uma reserva ativa vinculada a este telefone e peça o código da reserva ou CPF do titular.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const targetRes = explicitTargetRes || (Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null);
      const todayIsoDetails = String(context.data_hora_atual || getBrasiliaIsoAndDate().isoNow).slice(0, 10);
      const isEndedOrPastStay = explicitTargetRes
        ? !isReservationActiveOrFuture(explicitTargetRes, todayIsoDetails)
        : Boolean(
            context.estado_atual === 'POS_CHECKOUT' ||
            reserva.estadia_encerrada === true ||
            context.possui_reserva_ativa_ou_futura === false ||
            (targetRes && !isReservationActiveOrFuture(targetRes, todayIsoDetails))
          );

      const concurrentNotes = [];
      if (concurrentPkgs.length > 0) {
        const pkgListTxt = concurrentPkgs
          .map((p) => `*${p.packageCode}* (${p.quantidade_flats_ativos} flats, Gestor de Viagem: ${p.link_pacote})`)
          .join('; ');
        concurrentNotes.push(
          `Além desta reserva, este contato também é Solicitante de pacote(s) multi-flat ativo(s)/futuro(s): ${pkgListTxt}.`
        );
      }
      if (otherStays.length > 0) {
        const otherListTxt = otherStays
          .map((o) => `*${o.reserva_id}* (${o.nome_imovel}, ${o.data_checkin} a ${o.data_checkout}, portal: ${o.link_portal_hospede})`)
          .join('; ');
        concurrentNotes.push(`Também possui outra(s) reserva(s) vinculada(s): ${otherListTxt}.`);
      }
      const concurrentSuffix = concurrentNotes.length > 0 ? ` ${concurrentNotes.join(' ')}` : '';

      if (isEndedOrPastStay) {
        const msgEnded =
          `Informe com total transparência que no momento NÃO há nenhuma reserva ativa ou futura cadastrada para este número no sistema. ` +
          `A última hospedagem registrada no histórico foi *${reserva.id}* no *${reserva.nome_imovel}* (${reserva.data_checkin} a ${reserva.data_checkout}), que já está *encerrada (check-out concluído)*. ` +
          `NUNCA confirme reserva atual/futura nem envie link de pré-check-in! ` +
          `Pergunte gentilmente se ele gostaria de fazer uma nova reserva, informar o nome completo/código de uma reserva feita em outro canal, ou se precisa de Nota Fiscal/recibo da estadia anterior.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            possui_reserva_ativa_ou_futura: false,
            estadia_encerrada: true,
            ultima_reserva_encerrada: {
              reserva_id: reserva.id,
              nome_imovel: reserva.nome_imovel,
              data_checkin: reserva.data_checkin,
              data_checkout: reserva.data_checkout,
              status_reserva: 'ENCERRADA_CHECKOUT_CONCLUIDO',
            },
          },
          instrucao_para_ia: msgEnded,
          instrucao_resposta_ia: msgEnded,
        };
      }

      const privacyEval = targetRes
        ? evaluateReservationFinancialPrivacy(targetRes, context.telefone_remetente)
        : null;
      const ocultarFinanceiro = Boolean(
        reserva.ocultar_financeiro === true || privacyEval?.ocultarFinanceiro
      );

      const isPreResUnpaid =
        reserva.status_reserva === 'PRE_RESERVA' ||
        reserva.status_pagamento === 'PENDENTE' ||
        (targetRes && String(targetRes.status || '').toLowerCase() === 'pre_reserva' && !isReservationSettledInPackage(targetRes));

      const guestIdx = Number(reserva.indice_hospede) > 1
        ? Number(reserva.indice_hospede)
        : (privacyEval?.isCompanionSender ? privacyEval.matchedCompanionGuestNumber : 1);
      const guestQuery = guestIdx > 1 ? `?guest=${guestIdx}` : '';
      const linkPreCheckin = isPreResUnpaid
        ? null
        : (reserva.link_pre_checkin || `${baseUrl}/pre-checkin/${reserva.id}${guestQuery}`);
      const linkPortalHospede = reserva.link_portal_hospede || `${baseUrl}/minha-reserva/${reserva.id}${guestQuery}`;
      const linkCafe = (!isPreResUnpaid && reserva.cafe_incluso !== false) ? `${baseUrl}/minha-reserva/${reserva.id}/cafe` : null;
      const qtdHospedes = Number(reserva.quantidade_hospedes || 1);
      const pessoasTxt = `${qtdHospedes} ${qtdHospedes === 1 ? 'pessoa' : 'pessoas'}`;
      const configuracaoCama = resolveReservationBedConfigLabel(targetRes || reserva);
      const canalLabel = reserva.canal_reserva_nome || formatReservationChannelLabel(reserva.canal_reserva || 'whatsapp');

      // CENÁRIO 1: Privacidade Financeira ativa (Hóspede não-solicitante ou Acompanhante)
      if (ocultarFinanceiro) {
        const msgPriv = isPreResUnpaid
          ? `Apresente ao hóspede o resumo operacional da reserva *${reserva.id}* no *${reserva.nome_imovel}*: ` +
            `Check-in em ${reserva.data_checkin}, Check-out em ${reserva.data_checkout}, Hóspedes: *${pessoasTxt}*, Configuração de Cama: *${configuracaoCama}*, Canal: *${canalLabel}*. ` +
            `Informe que a reserva está em processo de confirmação junto ao Solicitante responsável (NUNCA mencione valores, PIX, saldo ou comprovante de pagamento).`
          : `Apresente ao hóspede o resumo operacional da sua estadia *${reserva.id}* no *${reserva.nome_imovel}* (SEM mencionar qualquer valor financeiro, diária, status de pagamento ou recibo, pois pertencem exclusivamente ao Solicitante): ` +
            `Check-in em ${reserva.data_checkin}, Check-out em ${reserva.data_checkout}, Hóspedes: *${pessoasTxt}*, Configuração de Cama: *${configuracaoCama}*, Canal: *${canalLabel}*, ` +
            `Wi-Fi rede "${reserva.wifi_rede}" (senha: "${reserva.wifi_senha}")` +
            (linkPreCheckin ? `, Link de Pré-Check-in Digital: ${linkPreCheckin}` : '') +
            `, Portal exclusivo de instruções do flat: ${linkPortalHospede}.`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            nome_imovel: reserva.nome_imovel,
            data_checkin: reserva.data_checkin,
            data_checkout: reserva.data_checkout,
            ocultar_financeiro: true,
            quantidade_hospedes: qtdHospedes,
            configuracao_cama: configuracaoCama,
            canal_reserva: canalLabel,
            wifi_rede: isPreResUnpaid ? null : reserva.wifi_rede,
            wifi_senha: isPreResUnpaid ? null : reserva.wifi_senha,
            link_pre_checkin: linkPreCheckin,
            link_portal_hospede: linkPortalHospede,
            link_agendamento_cafe: linkCafe,
          },
          instrucao_para_ia: msgPriv,
          instrucao_resposta_ia: msgPriv,
        };
      }

      // CENÁRIO 2: Solicitante de Pacote Multi-Flat
      const pkgCtx =
        reserva.pacote_multi_flat ||
        (targetRes && (targetRes.packageId || targetRes.packageCode) && db
          ? (() => {
              const s = computePackageSummary(db, targetRes.packageId || targetRes.packageCode, {
                baseUrl,
                computeCardAmountFromPix,
              });
              if (!s) return null;
              return {
                packageCode: s.packageCode,
                package_code: s.packageCode,
                codigo_pacote: s.packageCode,
                quantidade_flats_ativos: s.activeFlatsCount,
                totalAmount: s.totalAmount,
                paidAmount: s.paidAmount,
                pendingAmount: s.pendingAmount,
                valor_total_pacote: s.totalAmount,
                valor_pago_pacote: s.paidAmount,
                valor_pendente_pacote: s.pendingAmount,
                chave_pix_unica: s.pixCopiaECola || null,
                packagePortalUrl: s.packagePortalUrl,
                batchCredentialUrl: s.batchCredentialUrl,
                link_pacote: s.packagePortalUrl,
                link_credenciamento: s.batchCredentialUrl,
                flats: s.items.filter((it) => it.isActive).map((it) => ({
                  codigo_reserva: it.code,
                  flat: it.flatNumber,
                  data_checkin: it.checkinDate,
                  data_checkout: it.checkoutDate,
                  quantidade_hospedes: it.guestCount,
                  configuracao_cama: it.bedConfigLabel || resolveReservationBedConfigLabel(it),
                  hospede_titular: it.informGuestsLater ? 'A informar após pagamento' : it.guestName,
                  valor_flat: it.totalAmount,
                })),
              };
            })()
          : null);

      if (pkgCtx) {
        const flatsTxt = (pkgCtx.flats || [])
          .map((f) => `Flat ${f.flat} (${f.data_checkin} a ${f.data_checkout}, ${f.quantidade_hospedes || 1} ${(f.quantidade_hospedes || 1) === 1 ? 'pessoa' : 'pessoas'}, ${f.configuracao_cama || 'Cama de Casal'}, ${f.hospede_titular}, R$ ${Number(f.valor_flat || 0).toFixed(2)})`)
          .join('; ');
        const isPkgPaid = Number(pkgCtx.pendingAmount ?? pkgCtx.valor_pendente_pacote ?? 0) <= 0.01;
        const msgPkg = !isPkgPaid
          ? `Apresente ao solicitante o resumo consolidado do pacote *${pkgCtx.packageCode || pkgCtx.codigo_pacote}* (${pkgCtx.quantidade_flats_ativos} flats: ${flatsTxt}), ` +
            `com valor pendente unificado de *R$ ${Number(pkgCtx.pendingAmount ?? pkgCtx.valor_pendente_pacote ?? 0).toFixed(2)}* no PIX, ` +
            `painel único de pagamento (${pkgCtx.link_pacote}) e link único de cadastro dos hóspedes (${pkgCtx.link_credenciamento}).`
          : `Apresente ao solicitante o resumo consolidado do pacote confirmado *${pkgCtx.packageCode || pkgCtx.codigo_pacote}* (${pkgCtx.quantidade_flats_ativos} flats: ${flatsTxt}), ` +
            `valor total pago de *R$ ${Number(pkgCtx.totalAmount ?? pkgCtx.valor_total_pacote ?? 0).toFixed(2)}*, ` +
            `painel do recibo único / 1 NFS-e consolidada (${pkgCtx.link_pacote}) e link único de cadastro/revisão do Hóspede 1 e 2 de cada flat (${pkgCtx.link_credenciamento}).`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            codigo_pacote: pkgCtx.packageCode || pkgCtx.codigo_pacote,
            nome_imovel: reserva.nome_imovel,
            data_checkin: reserva.data_checkin,
            data_checkout: reserva.data_checkout,
            status_pagamento: isPkgPaid ? 'PAGO_INTEGRALMENTE' : 'PENDENTE',
            valor_total: Number(pkgCtx.totalAmount ?? pkgCtx.valor_total_pacote ?? 0),
            quantidade_hospedes: qtdHospedes,
            canal_reserva: canalLabel,
            wifi_rede: !isPkgPaid ? null : reserva.wifi_rede,
            wifi_senha: !isPkgPaid ? null : reserva.wifi_senha,
            link_pre_checkin: linkPreCheckin,
            link_comprovante_pagamento: pkgCtx.link_pacote,
            link_credenciamento_hospedes: pkgCtx.link_credenciamento,
            pacote_multi_flat: pkgCtx,
            ...(concurrentPkgs.length > 0 ? { pacotes_vinculados_solicitante: concurrentPkgs } : {}),
            ...(otherStays.length > 0 ? { outras_reservas_ativas_ou_futuras: otherStays } : {}),
          },
          instrucao_para_ia: `${msgPkg}${concurrentSuffix}`,
          instrucao_resposta_ia: `${msgPkg}${concurrentSuffix}`,
        };
      }

      // CENÁRIO 3: Reserva Individual com Acesso Financeiro Permitido
      const linkPortalReserva = reserva.link_comprovante_pagamento || `${baseUrl}/minha-reserva/${reserva.id}`;
      const msg = isPreResUnpaid
        ? `Apresente ao cliente o resumo completo da pré-reserva *${reserva.id}* no *${reserva.nome_imovel}*, informando obrigatoriamente: ` +
          `Check-in em ${reserva.data_checkin}, Check-out em ${reserva.data_checkout}, ` +
          `Hóspedes: *${pessoasTxt}*, Configuração de Cama: *${configuracaoCama}*, Canal da Reserva: *${canalLabel}*, ` +
          `Status: Pré-Reserva aguardando confirmação do pagamento. ` +
          `Informe o link do Portal da Reserva para pagamento (${linkPortalReserva}) e explique que o pré-check-in digital e o agendamento do café da manhã serão liberados assim que o pagamento for confirmado.`
        : `Apresente ao hóspede com clareza o resumo completo da reserva *${reserva.id}* no *${reserva.nome_imovel}*, informando obrigatoriamente: ` +
          `Check-in em ${reserva.data_checkin}, Check-out em ${reserva.data_checkout}, ` +
          `Hóspedes: *${pessoasTxt}*, Configuração de Cama: *${configuracaoCama}*, Canal da Reserva: *${canalLabel}*, ` +
          `Status de pagamento: ${reserva.status_pagamento || 'PAGO_INTEGRALMENTE'}, Wi-Fi rede "${reserva.wifi_rede}" (senha: "${reserva.wifi_senha}"), ` +
          `Link oficial para Pré-Check-in Digital (FNRH, foto do documento e assinatura): ${linkPreCheckin}, ` +
          `Link do Portal do Hóspede / Comprovante de Pagamento (Recibo): ${linkPortalReserva}.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          nome_imovel: reserva.nome_imovel,
          data_checkin: reserva.data_checkin,
          data_checkout: reserva.data_checkout,
          status_pagamento: reserva.status_pagamento || (isPreResUnpaid ? 'PENDENTE' : 'PAGO_INTEGRALMENTE'),
          valor_diaria: reserva.valor_diaria ?? Number(targetRes?.dailyRate || 237),
          valor_total: reserva.valor_total ?? Number(targetRes?.totalAmount || 0),
          quantidade_hospedes: qtdHospedes,
          configuracao_cama: configuracaoCama,
          canal_reserva: canalLabel,
          wifi_rede: isPreResUnpaid ? null : reserva.wifi_rede,
          wifi_senha: isPreResUnpaid ? null : reserva.wifi_senha,
          link_pre_checkin: linkPreCheckin,
          link_comprovante_pagamento: linkPortalReserva,
          link_agendamento_cafe: linkCafe,
          ...(concurrentPkgs.length > 0 ? { pacotes_vinculados_solicitante: concurrentPkgs } : {}),
          ...(otherStays.length > 0 ? { outras_reservas_ativas_ou_futuras: otherStays } : {}),
        },
        instrucao_para_ia: `${msg}${concurrentSuffix}`,
        instrucao_resposta_ia: `${msg}${concurrentSuffix}`,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'BAIXA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar consultar_detalhes_reserva: ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao hóspede informando uma instabilidade momentânea ao carregar os detalhes da reserva e avise que a recepção já verificará.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export function normalizeAndValidateVehiclePlate(rawPlate) {
  const raw = String(rawPlate || '').trim();
  if (!raw) return { valid: false, empty: true, normalized: '' };
  const alnum = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (alnum.length < 6 || alnum.length > 8) {
    return { valid: false, empty: false, normalized: alnum };
  }
  if (/^(?:RES|PKG|FLAT|APTO?|UH|PIX|CPF|CNPJ|GAR)[0-9A-Z]*$/.test(alnum)) {
    return { valid: false, empty: false, normalized: alnum };
  }
  const isBrStandardOrMercosul = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(alnum);
  const isArgMercosul = /^[A-Z]{2}[0-9]{3}[A-Z]{2}$/.test(alnum);
  const isPyMercosul = /^(?:[A-Z]{4}[0-9]{3}|[0-9]{3}[A-Z]{4})$/.test(alnum);
  const isDiplomaticOrSpecial = /^[A-Z]{2,3}[0-9]{3,5}$/.test(alnum);
  const valid =
    isBrStandardOrMercosul ||
    isArgMercosul ||
    isPyMercosul ||
    isDiplomaticOrSpecial;
  return { valid, empty: false, normalized: alnum };
}

export const atualizarDadosHospedeTool = {
  name: 'atualizar_dados_hospede',
  description:
    'Atualiza cadastro/garagem do hóspede, acompanhante, solicitante ou lead: CPF/CNPJ, e-mail, telefone WhatsApp de hóspede, horário de chegada, ' +
    'veículo (placa, marca, modelo, cor — de texto, foto/CRLV ou áudio) e acompanhantes. Chame imediatamente ao receber dados de carro ou correção de e-mail/telefone.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      cpf_cnpj: { type: 'STRING', description: 'CPF ou CNPJ informado.' },
      email: { type: 'STRING', description: 'E-mail informado ou confirmado (use email_sugerido se cliente confirmou alerta_email_incorreto).' },
      confirmar_email_atual: { type: 'BOOLEAN', description: 'true se houver alerta_email_incorreto e o hóspede confirmar que o e-mail atual está certo.' },
      telefone_hospede: { type: 'STRING', description: 'WhatsApp com DDD do hóspede informado/corrigido pelo Solicitante.' },
      codigo_reserva_alvo: { type: 'STRING', description: 'Código da reserva ou nº do flat alvo em pacotes multi-flat.' },
      nome_hospede_alvo: { type: 'STRING', description: 'Nome do hóspede alvo em pacote/múltiplos hóspedes.' },
      indice_hospede_alvo: { type: 'INTEGER', description: 'Índice do hóspede na reserva (1, 2 ou 3).' },
      horario_previsto_chegada: { type: 'STRING', description: 'Horário previsto de chegada (HH:MM).' },
      placa_veiculo: { type: 'STRING', description: 'Placa do veículo (ex: ABC1D23). Deixe vazio se só informou modelo/cor.' },
      marca_veiculo: { type: 'STRING', description: 'Marca do veículo.' },
      modelo_veiculo: { type: 'STRING', description: 'Modelo do veículo.' },
      cor_veiculo: { type: 'STRING', description: 'Cor do veículo.' },
      segundo_veiculo_adicional: { type: 'BOOLEAN', description: 'true APENAS se pedir 2º veículo simultâneo extra no mesmo flat.' },
      nomes_acompanhantes: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Nomes completos de acompanhantes.' },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      const db = context.runtime?.db;
      const camposAtualizados = [];

      const normTextSimple = (s) =>
        String(s || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();

      // 0. Correção / atualização de telefone WhatsApp do hóspede (inclusive em outro flat do pacote via Solicitante)
      const rawNewGuestPhone = args.telefone_hospede !== undefined ? String(args.telefone_hospede).trim() : '';
      let phoneUpdateResult = null;
      if (rawNewGuestPhone !== '') {
        if (!db || !Array.isArray(db.reservations)) {
          const msgNoDb =
            'Explique educadamente que não localizamos uma reserva ativa vinculada a este número no momento para atualizar o telefone do hóspede.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
            instrucao_para_ia: msgNoDb,
            instrucao_resposta_ia: msgNoDb,
          };
        }

        const senderDigits = normalizePhoneDigits(context.telefone_remetente);
        const nowMsExec = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
        const todayIsoPhone = String(context.data_hora_atual || new Date(nowMsExec).toISOString()).slice(0, 10);
        const activeRequesterReservations = db.reservations.filter((r) => {
          if (!r) return false;
          const st = String(r.status || '').toLowerCase().trim();
          if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show', 'concluida', 'checked_out', 'checkout', 'completed'].includes(st)) {
            return false;
          }
          if (r.checkoutCompleted || r.checkoutDone || r.earlyCheckout || r.actualCheckoutAt) return false;
          if (r.checkoutDate && String(r.checkoutDate).slice(0, 10) < todayIsoPhone) return false;
          const paySt = String(r.paymentStatus || '').toLowerCase().trim();
          const isPaidIt = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(paySt);
          const holdExp = r.expiresAt || r.holdExpiresAt;
          if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && !isPaidIt && holdExp) {
            const expMs = new Date(holdExp).getTime();
            if (Number.isFinite(expMs) && expMs <= nowMsExec) return false;
          }
          const reqCand = r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.requesterPhone || '';
          const matchesSenderAsReq = Boolean(
            senderDigits &&
            (phonesMatch(reqCand, senderDigits) || (r.requesterIsGuest1 && phonesMatch(r.guestPhone || r.phone, senderDigits)))
          );
          const matchesSessionRes = reserva ? matchesSessionReservation(r, reserva) : false;
          return matchesSenderAsReq || matchesSessionRes;
        });

        const pendingCandidates = [];
        for (const r of activeRequesterReservations) {
          const reqList = Array.isArray(r.guestPhoneCorrectionRequests) ? r.guestPhoneCorrectionRequests : [];
          for (const reqItem of reqList) {
            if (!reqItem || reqItem.status !== 'awaiting_reply') continue;
            const gIdx = Math.max(1, Number(reqItem.guestIndex) || 1);
            const gName = String(
              reqItem.guestName ||
              (gIdx === 1 ? r.guestName : r.guests?.[gIdx - 1]?.name) ||
              `Hóspede ${gIdx}`
            ).trim();
            pendingCandidates.push({
              reservation: r,
              guestIndex: gIdx,
              guestName: gName,
              invalidPhone: reqItem.invalidPhone || '',
              code: String(r.code || r.reservationCode || `RES-${r.flatNumber}-${r.id}`),
              flatNumber: String(r.flatNumber || ''),
            });
          }
        }

        const targetCodeFilter = normTextSimple(args.codigo_reserva_alvo).replace(/^flat\s*/i, '');
        const targetNameFilter = normTextSimple(args.nome_hospede_alvo);
        const targetIdxFilter = Number(args.indice_hospede_alvo) > 0 ? Number(args.indice_hospede_alvo) : 0;

        let resolvedTargetRes = null;
        let resolvedGuestIndex = 0;
        let resolvedGuestName = '';

        if (pendingCandidates.length > 0) {
          let filtered = pendingCandidates;
          if (targetCodeFilter) {
            const byCode = filtered.filter(
              (c) =>
                normTextSimple(c.code) === targetCodeFilter ||
                normTextSimple(c.flatNumber) === targetCodeFilter ||
                normTextSimple(c.code).includes(targetCodeFilter)
            );
            if (byCode.length > 0) filtered = byCode;
          }
          if (targetNameFilter) {
            const byName = filtered.filter((c) => normTextSimple(c.guestName).includes(targetNameFilter));
            if (byName.length > 0) filtered = byName;
          }
          if (targetIdxFilter > 0) {
            const byIdx = filtered.filter((c) => c.guestIndex === targetIdxFilter);
            if (byIdx.length > 0) filtered = byIdx;
          }

          if (filtered.length > 1) {
            const opcoes = filtered
              .map((c) => `*${c.guestName}* (Flat ${c.flatNumber} • ${c.code})`)
              .join(', ');
            const msgAmbig =
              `Explique com cordialidade ao solicitante que há mais de um hóspede aguardando correção de WhatsApp (${opcoes}) ` +
              `e pergunte exatamente a qual hóspede ou flat este novo número (${rawNewGuestPhone}) pertence antes de gravar.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'AMBIGUIDADE_HOSPEDE_PENDENTE',
              dados: {
                opcoes_pendentes: filtered.map((c) => ({
                  codigo_reserva: c.code,
                  flat: c.flatNumber,
                  indice_hospede: c.guestIndex,
                  nome_hospede: c.guestName,
                  telefone_invalido: c.invalidPhone,
                })),
              },
              instrucao_para_ia: msgAmbig,
              instrucao_resposta_ia: msgAmbig,
            };
          }

          if (filtered.length === 1) {
            resolvedTargetRes = filtered[0].reservation;
            resolvedGuestIndex = filtered[0].guestIndex;
            resolvedGuestName = filtered[0].guestName;
          }
        }

        if (!resolvedTargetRes) {
          let resPool = activeRequesterReservations;
          if (targetCodeFilter) {
            const byCodeRes = resPool.filter((r) => {
              const rc = normTextSimple(r.code || r.reservationCode || '');
              const rf = normTextSimple(r.flatNumber || '');
              return rc === targetCodeFilter || rf === targetCodeFilter || rc.includes(targetCodeFilter);
            });
            if (byCodeRes.length > 0) resPool = byCodeRes;
          }

          if (targetNameFilter) {
            const nameMatches = [];
            for (const r of resPool) {
              const gArr = Array.isArray(r.guests) ? r.guests : [];
              const maxG = Math.max(1, gArr.length);
              for (let idx = 1; idx <= Math.min(3, maxG); idx++) {
                const nm = idx === 1 ? (r.guestName || gArr[0]?.name || '') : (gArr[idx - 1]?.name || '');
                if (nm && normTextSimple(nm).includes(targetNameFilter)) {
                  nameMatches.push({ r, idx, nm: String(nm).trim() });
                }
              }
            }
            if (nameMatches.length > 1) {
              const opcoesN = nameMatches.map((m) => `*${m.nm}* (Flat ${m.r.flatNumber} • ${m.r.code})`).join(', ');
              const msgAmbigName =
                `Pergunte educadamente a qual reserva/flat este número pertence, pois encontramos mais de um hóspede compatível: ${opcoesN}.`;
              return {
                status: 'BLOQUEADO_PELA_REGRA',
                codigo_regra_bloqueio: 'AMBIGUIDADE_HOSPEDE_PENDENTE',
                instrucao_para_ia: msgAmbigName,
                instrucao_resposta_ia: msgAmbigName,
              };
            }
            if (nameMatches.length === 1) {
              resolvedTargetRes = nameMatches[0].r;
              resolvedGuestIndex = nameMatches[0].idx;
              resolvedGuestName = nameMatches[0].nm;
            }
          }

          if (!resolvedTargetRes) {
            if (resPool.length > 1 && !targetCodeFilter) {
              const flatsListStr = resPool.map((r) => `Flat ${r.flatNumber} (${r.code} - ${r.guestName || 'A definir'})`).join(', ');
              const msgAmbigRes =
                `Explique educadamente que você localizou mais de um flat ativo vinculado a este solicitante (${flatsListStr}) e peça para confirmar o número do flat ou nome do hóspede antes de atualizar o telefone.`;
              return {
                status: 'BLOQUEADO_PELA_REGRA',
                codigo_regra_bloqueio: 'AMBIGUIDADE_RESERVA_ALVO',
                instrucao_para_ia: msgAmbigRes,
                instrucao_resposta_ia: msgAmbigRes,
              };
            }
            resolvedTargetRes = resPool[0] || (reserva ? db.reservations.find((r) => matchesSessionReservation(r, reserva)) : null);
            resolvedGuestIndex = targetIdxFilter || 1;
            resolvedGuestName = resolvedTargetRes
              ? String(
                  resolvedGuestIndex === 1
                    ? (resolvedTargetRes.guestName || resolvedTargetRes.guests?.[0]?.name || '')
                    : (resolvedTargetRes.guests?.[resolvedGuestIndex - 1]?.name || '')
                ).trim()
              : '';
          }
        }

        if (!resolvedTargetRes) {
          const msgNoTarget =
            'Explique educadamente que não localizamos uma reserva ativa correspondente para atualizar o WhatsApp do hóspede e peça o código da reserva ou número do flat.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
            instrucao_para_ia: msgNoTarget,
            instrucao_resposta_ia: msgNoTarget,
          };
        }

        const baseUrlPhone = String(
          db?.settings?.baseUrl ||
          (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
          'https://corpflats.com.br'
        ).replace(/\/+$/, '');

        const rawRtSend = context.runtime?.sendZapiMessage;
        const sendZapiAdapter = typeof rawRtSend === 'function'
          ? (rawRtSend === sendZapiMessage
              ? sendZapiMessage
              : async (cfg, payload) => {
                  if (rawRtSend.length >= 3 && payload && typeof payload === 'object') {
                    return await rawRtSend(payload.phone, payload.message, payload);
                  }
                  return await rawRtSend(cfg, payload);
                })
          : sendZapiMessage;

        phoneUpdateResult = await updateGuestPhoneAndResendInstructions(
          db,
          {
            reservation: resolvedTargetRes,
            guestIndex: resolvedGuestIndex || 1,
            guestName: resolvedGuestName || undefined,
            newPhone: rawNewGuestPhone,
            baseUrl: baseUrlPhone,
            actor: { name: 'Sofia IA', role: 'system', type: 'ai' },
            source: 'WhatsApp Sofia IA',
          },
          {
            saveDatabase: context.runtime?.saveDatabase,
            sendZapiMessage: sendZapiAdapter,
            ...(rawRtSend === sendZapiMessage || !rawRtSend
              ? { sendZapiDocument }
              : {}),
            hasPdfAlreadyBeenSentOrInFlight,
            evaluateSelfCheckinEligibility,
            checkZapiPhoneExists: context.runtime?.checkZapiPhoneExists || globalThis.__corpflatsCheckZapiPhoneExists || checkZapiPhoneExists,
            appendMessageToConversation: context.runtime?.appendMessageToConversation || appendMessageToConversation,
            createNotification: context.runtime?.createNotification || globalThis.__corpflatsCreateNotification,
            dispatchCatchUpGuestRulerMessages,
            scheduleUpcomingReservationTriggers,
            suppressExternalSend: Boolean(context.runtime?.suppressExternalSend),
          }
        );

        if (!phoneUpdateResult.ok) {
          const isDupPhone =
            phoneUpdateResult.duplicateGuestPhone === true ||
            phoneUpdateResult.code === 'TELEFONE_HOSPEDE_DUPLICADO';
          const msgPhoneErr = isDupPhone
            ? `Explique com cordialidade que o sistema bloqueou o cadastro do número ${rawNewGuestPhone} porque ${phoneUpdateResult.error} ` +
              `Por segurança, nada foi alterado. Peça por gentileza o número de WhatsApp individual do acompanhante/hóspede${resolvedGuestName ? ` *${resolvedGuestName}*` : ''} (observando que apenas menores de 18 anos podem compartilhar o WhatsApp do responsável).`
            : phoneUpdateResult.invalidWhatsApp
              ? `Explique com cordialidade que o sistema validou o número informado (${rawNewGuestPhone}), mas ele também não possui conta ativa no WhatsApp (ou está incompleto). Por segurança, nada foi alterado — peça por favor outro número de WhatsApp válido (com DDD) para o hóspede${resolvedGuestName ? ` *${resolvedGuestName}*` : ''}.`
              : `Explique educadamente que não foi possível atualizar o telefone agora (${phoneUpdateResult.error || 'erro de validação'}).`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: phoneUpdateResult.code || 'TELEFONE_SEM_WHATSAPP',
            dados: {
              telefone_informado: rawNewGuestPhone,
              motivo: phoneUpdateResult.error || null,
            },
            instrucao_para_ia: msgPhoneErr,
            instrucao_resposta_ia: msgPhoneErr,
          };
        }

        camposAtualizados.push(
          `WhatsApp de ${phoneUpdateResult.guestName} (Flat ${phoneUpdateResult.flatNumber}): ${phoneUpdateResult.newPhone}`
        );
      }

      let validatedEmail = '';
      const fallbackCurrentEmail =
        args.confirmar_email_atual === true && (!args.email || String(args.email).trim() === '')
          ? String(
              reserva?.alerta_email_incorreto?.email_invalido ||
                reserva?.email_cadastrado ||
                ''
            ).trim()
          : '';
      const rawCandidateEmail =
        args.email !== undefined && String(args.email).trim() !== ''
          ? String(args.email).trim()
          : fallbackCurrentEmail;

      if (rawCandidateEmail !== '') {
        const emailValidation = await validateGuestEmailAddress(rawCandidateEmail, {
          checkDns: true,
          stripTrailingPunctuation: true,
        });
        if (!emailValidation.valid) {
          const sugestaoMsg = emailValidation.suggestedEmail
            ? ` Pergunte gentilmente se o endereço correto seria *${emailValidation.suggestedEmail}*.`
            : ' Peça com cordialidade que ele confira a digitação e envie o endereço de e-mail correto novamente.';
          const msgInvalido =
            `Explique educadamente ao hóspede que o sistema verificou o endereço "${rawCandidateEmail}" e identificou que ele continua inválido (${emailValidation.message}). ` +
            `Por segurança, a alteração ainda não foi salva.${sugestaoMsg}`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'EMAIL_INVALIDO',
            dados: {
              email_informado: rawCandidateEmail,
              motivo: emailValidation.message,
              email_sugerido: emailValidation.suggestedEmail || null,
            },
            instrucao_para_ia: msgInvalido,
            instrucao_resposta_ia: msgInvalido,
          };
        }
        validatedEmail = emailValidation.normalizedEmail;
      }

      const nowIso = new Date().toISOString();
      const rawPlateInput = args.placa_veiculo !== undefined ? String(args.placa_veiculo).trim() : '';
      const cleanBrand = args.marca_veiculo ? String(args.marca_veiculo).trim() : '';
      const cleanModel = args.modelo_veiculo ? String(args.modelo_veiculo).trim() : '';
      const cleanColor = args.cor_veiculo ? String(args.cor_veiculo).trim() : '';
      const wantsSecondCar = args.segundo_veiculo_adicional === true;

      const senderDigitsForVeh = normalizePhoneDigits(context.telefone_remetente);
      const convObj = context.runtime?.conversation || null;
      const matchedGuestForVeh = findGuestRecordInDb(db, senderDigitsForVeh, [
        args.nome_hospede_alvo,
        context.hospede?.nome,
        convObj?.name,
      ]);
      const existingConvDraft =
        convObj?.pendingVehicleDraft ||
        matchedGuestForVeh?.pendingVehicleDraft ||
        null;

      const hasExplicitTargetArg = Boolean(
        (args.codigo_reserva_alvo && String(args.codigo_reserva_alvo).trim()) ||
        (args.nome_hospede_alvo && String(args.nome_hospede_alvo).trim())
      );
      const hasVehicleInputs = Boolean(
        rawPlateInput ||
        cleanBrand ||
        cleanModel ||
        cleanColor ||
        wantsSecondCar ||
        (existingConvDraft && hasExplicitTargetArg && rawNewGuestPhone === '')
      );

      // Resolução determinística da reserva alvo para veículo (suporta Titular, Acompanhante e Solicitante Multi-Flat)
      // IMPORTANTE: Jamais vincula novo veículo a uma reserva passada/já encerrada (POS_CHECKOUT)!
      const nowMsVeh = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
      const todayIsoVeh = String(context.data_hora_atual || nowIso).slice(0, 10);
      const sessionResRecord = reserva && Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva)) || null
        : null;
      const isSessionResActiveOrFuture = Boolean(
        reserva &&
        context.estado_atual !== 'POS_CHECKOUT' &&
        reserva.estadia_encerrada !== true &&
        context.possui_reserva_ativa_ou_futura !== false &&
        (sessionResRecord ? isReservationActiveOrFuture(sessionResRecord, todayIsoVeh, nowMsVeh) : true)
      );

      let vehicleTargetRes = null;
      let vehicleGuestSlotNumber = Number(args.indice_hospede_alvo) > 0
        ? Number(args.indice_hospede_alvo)
        : (Number(reserva?.indice_hospede) > 0 ? Number(reserva.indice_hospede) : 1);

      if (Array.isArray(db?.reservations) && (reserva || senderDigitsForVeh)) {
        const activeReqFlats = db.reservations.filter((r) => {
          if (!isReservationActiveOrFuture(r, todayIsoVeh, nowMsVeh)) return false;
          const reqCand = r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.requesterPhone || '';
          return Boolean(
            senderDigitsForVeh &&
            (phonesMatch(reqCand, senderDigitsForVeh) ||
              (r.requesterIsGuest1 && phonesMatch(r.guestPhone || r.phone, senderDigitsForVeh)))
          );
        });

        const targetCodeVeh = normTextSimple(args.codigo_reserva_alvo).replace(/^flat\s*/i, '');
        const targetNameVeh = normTextSimple(args.nome_hospede_alvo);
        const isRequesterRole =
          reserva?.papel_remetente === 'SOLICITANTE_PACOTE' ||
          reserva?.papel_remetente === 'SOLICITANTE' ||
          activeReqFlats.length > 1;

        if (hasVehicleInputs && isRequesterRole && activeReqFlats.length > 1) {
          let pool = activeReqFlats;
          if (targetCodeVeh) {
            const byCode = pool.filter((r) => {
              const rc = normTextSimple(r.code || r.reservationCode || '');
              const rf = normTextSimple(r.flatNumber || '');
              return rc === targetCodeVeh || rf === targetCodeVeh || rc.includes(targetCodeVeh);
            });
            if (byCode.length > 0) pool = byCode;
          }
          if (targetNameVeh && pool.length > 1) {
            const byName = pool.filter((r) => {
              const gArr = Array.isArray(r.guests) ? r.guests : [];
              const names = [r.guestName, ...gArr.map((g) => g?.name)].filter(Boolean);
              return names.some((nm) => normTextSimple(nm).includes(targetNameVeh));
            });
            if (byName.length > 0) pool = byName;
          }

          if (pool.length > 1 && !targetCodeVeh && !targetNameVeh) {
            const preCheck = rawPlateInput ? normalizeAndValidateVehiclePlate(rawPlateInput) : { valid: false, normalized: '' };
            const ambigDraft = {
              ...(existingConvDraft || {}),
              ...(preCheck.valid ? { plate: preCheck.normalized } : {}),
              ...(cleanBrand ? { brand: cleanBrand } : {}),
              ...(cleanModel ? { model: cleanModel } : {}),
              ...(cleanColor ? { color: cleanColor } : {}),
              updatedAt: nowIso,
            };
            if (convObj) convObj.pendingVehicleDraft = ambigDraft;
            if (typeof context.runtime?.saveDatabase === 'function') {
              await context.runtime.saveDatabase();
            }
            const flatsListStr = pool
              .map((r) => `*Flat ${r.flatNumber}* (${r.code || r.id} — ${r.guestName || 'A definir'})`)
              .join(', ');
            const vehSummaryStr = [preCheck.normalized || rawPlateInput, cleanBrand, cleanModel, cleanColor]
              .filter(Boolean)
              .join(' • ');
            const msgAmbigVeh =
              `Explique com cordialidade ao solicitante que você já anotou os dados do veículo${vehSummaryStr ? ` (*${vehSummaryStr}*)` : ''}, ` +
              `mas localizou mais de um flat ativo vinculado a este pacote/solicitante (${flatsListStr}). ` +
              `Pergunte a qual número de flat ou hóspede este veículo pertence para gravar e liberar na garagem imediatamente.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'AMBIGUIDADE_RESERVA_ALVO',
              dados: {
                flats_ativos: pool.map((r) => ({
                  codigo_reserva: r.code || r.id,
                  flat: String(r.flatNumber || ''),
                  hospede: r.guestName || 'A definir',
                  veiculo_atual: r.vehicle || null,
                })),
                rascunho_veiculo_retido: ambigDraft,
              },
              instrucao_para_ia: msgAmbigVeh,
              instrucao_resposta_ia: msgAmbigVeh,
            };
          }

          if (pool.length > 1) {
            const flatsListStr = pool
              .map((r) => `*Flat ${r.flatNumber}* (${r.code || r.id} — ${r.guestName || 'A definir'})`)
              .join(', ');
            const msgAmbigVeh2 =
              `Pergunte educadamente a qual flat específico (${flatsListStr}) este veículo pertence antes de cadastrar na garagem.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'AMBIGUIDADE_RESERVA_ALVO',
              instrucao_para_ia: msgAmbigVeh2,
              instrucao_resposta_ia: msgAmbigVeh2,
            };
          }

          vehicleTargetRes = pool[0] || null;
        } else if (hasVehicleInputs && (targetCodeVeh || targetNameVeh) && activeReqFlats.length === 1) {
          vehicleTargetRes = activeReqFlats[0];
        }

        if (!vehicleTargetRes && (reserva || hasExplicitTargetArg)) {
          if (hasVehicleInputs && targetCodeVeh) {
            const explicitRes = db.reservations.find((r) => {
              if (!isReservationActiveOrFuture(r, todayIsoVeh, nowMsVeh)) return false;
              const rc = normTextSimple(r.code || r.reservationCode || '');
              const rf = normTextSimple(r.flatNumber || '');
              const matchesSender =
                phonesMatch(r.guestPhone || r.phone, senderDigitsForVeh) ||
                phonesMatch(r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.requesterPhone, senderDigitsForVeh) ||
                (Array.isArray(r.guests) && r.guests.some((g) => phonesMatch(g?.phone || g?.whatsapp, senderDigitsForVeh)));
              return matchesSender && (rc === targetCodeVeh || rf === targetCodeVeh || rc.includes(targetCodeVeh));
            });
            if (explicitRes) vehicleTargetRes = explicitRes;
          }
          if (!vehicleTargetRes && isSessionResActiveOrFuture) {
            vehicleTargetRes = sessionResRecord;
          }
        }

        // Fallback adicional: se a conversa já tem reservationCode vinculado (ex.: OTA recém-vinculada antes de salvar telefone na reserva), resolve diretamente!
        if (!vehicleTargetRes && hasVehicleInputs && convObj?.reservationCode && Array.isArray(db.reservations)) {
          const convCodeNorm = normTextSimple(convObj.reservationCode);
          if (convCodeNorm) {
            const convLinkedRes = db.reservations.find((r) => {
              if (!isReservationActiveOrFuture(r, todayIsoVeh, nowMsVeh)) return false;
              return normTextSimple(r.code || r.reservationCode || '') === convCodeNorm;
            });
            if (convLinkedRes) {
              vehicleTargetRes = convLinkedRes;
            }
          }
        }

        if (vehicleTargetRes && senderDigitsForVeh && Array.isArray(vehicleTargetRes.guests)) {
          const compIdx = vehicleTargetRes.guests.findIndex((g) => phonesMatch(g?.phone || g?.whatsapp, senderDigitsForVeh));
          if (compIdx >= 0 && !(Number(args.indice_hospede_alvo) > 0)) {
            vehicleGuestSlotNumber = compIdx + 1;
          }
        }
      }

      const draftSource =
        convObj?.pendingVehicleDraft ||
        vehicleTargetRes?.pendingVehicleDraft ||
        matchedGuestForVeh?.pendingVehicleDraft ||
        null;

      const existingPlateOnTarget = String(
        vehicleTargetRes?.vehicle?.plate || vehicleTargetRes?.vehiclePlate || ''
      )
        .toUpperCase()
        .trim();

      // TRAVA: Limite condominial de 1 vaga por flat quando pedir 2º veículo simultâneo
      if (wantsSecondCar && vehicleTargetRes && existingPlateOnTarget) {
        const candidateCheck = rawPlateInput ? normalizeAndValidateVehiclePlate(rawPlateInput) : { valid: false, normalized: '' };
        if (!candidateCheck.valid || candidateCheck.normalized !== existingPlateOnTarget) {
          const curDesc = [
            vehicleTargetRes.vehicle?.brand,
            vehicleTargetRes.vehicle?.model,
            vehicleTargetRes.vehicle?.color,
          ]
            .filter(Boolean)
            .join(' ');
          const msgSecondCar =
            `Explique com muita cordialidade que, pelas normas do condomínio Edifício Soho, cada flat dispõe gratuitamente de *1 vaga de garagem coberta rotativa*, ` +
            `que no momento já está vinculada ao veículo placa *${existingPlateOnTarget}*${curDesc ? ` (${curDesc})` : ''} no *Flat ${vehicleTargetRes.flatNumber}*. ` +
            `Pergunte se o hóspede deseja *substituir* o veículo autorizado para a nova placa${candidateCheck.normalized ? ` (*${candidateCheck.normalized}*)` : ''} ou manter o atual — ` +
            `e caso ele insista na necessidade de uma 2ª vaga ou peça exceção, acione imediatamente a ferramenta notificar_administrador.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'LIMITE_UMA_VAGA_POR_FLAT',
            dados: {
              vagas_inclusas_por_flat: 1,
              flat: String(vehicleTargetRes.flatNumber || ''),
              veiculo_atual: vehicleTargetRes.vehicle || { plate: existingPlateOnTarget },
              nova_placa_solicitada: candidateCheck.normalized || rawPlateInput || null,
            },
            instrucao_para_ia: msgSecondCar,
            instrucao_resposta_ia: msgSecondCar,
          };
        }
      }

      // Validação determinística da placa + suporte a rascunho parcial (modelo/cor sem placa) e complemento multi-turn
      let cleanPlate = '';
      let resolvedBrand = cleanBrand;
      let resolvedModel = cleanModel;
      let resolvedColor = cleanColor;
      let savedPartialDraft = null;

      const candidateRawPlate = rawPlateInput || (draftSource?.plate ? String(draftSource.plate).trim() : '');
      if (candidateRawPlate) {
        const plateValidation = normalizeAndValidateVehiclePlate(candidateRawPlate);
        if (!plateValidation.valid) {
          const partialOnInvalid = {
            brand: cleanBrand || draftSource?.brand || '',
            model: cleanModel || draftSource?.model || '',
            color: cleanColor || draftSource?.color || '',
            updatedAt: nowIso,
          };
          if (partialOnInvalid.brand || partialOnInvalid.model || partialOnInvalid.color) {
            if (convObj) convObj.pendingVehicleDraft = partialOnInvalid;
            if (vehicleTargetRes) vehicleTargetRes.pendingVehicleDraft = partialOnInvalid;
            else if (matchedGuestForVeh) matchedGuestForVeh.pendingVehicleDraft = partialOnInvalid;
            if (typeof context.runtime?.saveDatabase === 'function') {
              await context.runtime.saveDatabase();
            }
          }
          const msgInvalidPlate =
            `Explique com gentileza que a placa informada ("${rawPlateInput || candidateRawPlate}") parece estar incompleta ou fora do padrão de placas (ex: *ABC1D23* ou *ABC1234*) ` +
            `e, por segurança, ainda não enviamos a liberação para a garagem. Peça por favor para confirmar os 7 caracteres completos da placa.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'PLACA_INVALIDA',
            dados: {
              placa_informada: rawPlateInput || candidateRawPlate,
              rascunho_parcial_salvo: partialOnInvalid,
            },
            instrucao_para_ia: msgInvalidPlate,
            instrucao_resposta_ia: msgInvalidPlate,
          };
        }
        cleanPlate = plateValidation.normalized;
        const sameAsExisting = Boolean(existingPlateOnTarget && existingPlateOnTarget === cleanPlate);
        resolvedBrand =
          cleanBrand ||
          draftSource?.brand ||
          (sameAsExisting ? String(vehicleTargetRes?.vehicle?.brand || vehicleTargetRes?.vehicleBrand || '') : '');
        resolvedModel =
          cleanModel ||
          draftSource?.model ||
          (sameAsExisting ? String(vehicleTargetRes?.vehicle?.model || vehicleTargetRes?.vehicleModel || '') : '');
        resolvedColor =
          cleanColor ||
          draftSource?.color ||
          (sameAsExisting ? String(vehicleTargetRes?.vehicle?.color || vehicleTargetRes?.vehicleColor || '') : '');
      } else if (cleanBrand || cleanModel || cleanColor) {
        const existingVehObj = vehicleTargetRes
          ? (vehicleTargetRes.vehicle || (existingPlateOnTarget ? { plate: existingPlateOnTarget } : null))
          : (convObj?.pendingVehicle || matchedGuestForVeh?.pendingVehicle || null);
        const exPlate = String(existingVehObj?.plate || '').toUpperCase().trim();
        const exModNorm = normTextSimple(existingVehObj?.model);
        const inModNorm = normTextSimple(cleanModel);
        const isComplementingExistingPlate = Boolean(
          exPlate &&
          !wantsSecondCar &&
          (!exModNorm || !inModNorm || exModNorm.includes(inModNorm) || inModNorm.includes(exModNorm))
        );

        if (isComplementingExistingPlate) {
          cleanPlate = exPlate;
          resolvedBrand = cleanBrand || String(existingVehObj?.brand || '');
          resolvedModel = cleanModel || String(existingVehObj?.model || '');
          resolvedColor = cleanColor || String(existingVehObj?.color || '');
        } else {
          savedPartialDraft = {
            brand: cleanBrand || draftSource?.brand || '',
            model: cleanModel || draftSource?.model || '',
            color: cleanColor || draftSource?.color || '',
            updatedAt: nowIso,
          };
          if (convObj) convObj.pendingVehicleDraft = savedPartialDraft;
          if (vehicleTargetRes) {
            vehicleTargetRes.pendingVehicleDraft = savedPartialDraft;
          } else if (db) {
            if (!Array.isArray(db.guests)) db.guests = [];
            let gRec = matchedGuestForVeh;
            if (!gRec && senderDigitsForVeh) {
              gRec = {
                id: db.guests.length > 0 ? Math.max(...db.guests.map((g) => Number(g.id) || 0)) + 1 : 1,
                name: context.hospede?.nome || 'Cliente WhatsApp',
                fullName: context.hospede?.nome || 'Cliente WhatsApp',
                phone: senderDigitsForVeh,
                email: validatedEmail || '',
                document: args.cpf_cnpj ? String(args.cpf_cnpj).replace(/\D+/g, '') : '',
                createdAt: nowIso,
              };
              db.guests.push(gRec);
            }
            if (gRec) gRec.pendingVehicleDraft = savedPartialDraft;
          }
        }
      }

      // Trava determinística contra hóspede duplicado (mesmo nome completo do Hóspede Principal ou CPF repetido entre fichas)
      const normNameDupRuntime = (raw) => {
        const CONN = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
        const toks = String(raw || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .trim()
          .split(/\s+/)
          .filter((t) => Boolean(t) && !CONN.has(t));
        if (toks.length < 2) return '';
        const joined = toks.join(' ');
        return joined.length >= 5 ? joined : '';
      };
      const normDocDupRuntime = (raw) => {
        const str = String(raw || '').trim();
        if (!str) return '';
        const digits = str.replace(/\D/g, '');
        const hasLetters = /[a-zA-Z]/.test(str);
        if (!hasLetters && digits.length === 11) {
          if (/^(\d)\1{10}$/.test(digits)) return '';
          return `CPF:${digits}`;
        }
        const alnum = str.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
        if (alnum.length >= 5 && (hasLetters || alnum.length >= 7)) return `DOC:${alnum}`;
        return '';
      };

      const activeResForDupGuard =
        vehicleTargetRes ||
        (reserva && Array.isArray(db?.reservations)
          ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
          : null);

      if (Array.isArray(args.nomes_acompanhantes) && args.nomes_acompanhantes.length > 0) {
        const mainGuestNameRaw = activeResForDupGuard
          ? String(activeResForDupGuard.guestName || activeResForDupGuard.guests?.[0]?.name || context.hospede?.nome || '').trim()
          : String(context.hospede?.nome || '').trim();
        const mainNorm = normNameDupRuntime(mainGuestNameRaw);
        const seenCompNorms = new Set();

        for (const rawComp of args.nomes_acompanhantes) {
          const compClean = String(rawComp || '').trim();
          const cNorm = normNameDupRuntime(compClean);
          if (!cNorm) continue;
          if (mainNorm && cNorm === mainNorm) {
            const msgDupMain =
              `Explique com cordialidade ao hóspede que o nome *${compClean}* já consta como Hóspede Principal (Hóspede 1) desta reserva e não pode ser repetido como acompanhante. ` +
              `Por segurança, a alteração não foi gravada. Peça o nome completo real do acompanhante (ou pergunte se ficará hospedado apenas 1 hóspede).`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'HOSPEDE_ACOMPANHANTE_DUPLICADO',
              dados: {
                nome_conflitante: compClean,
                hospede_principal: mainGuestNameRaw,
              },
              instrucao_para_ia: msgDupMain,
              instrucao_resposta_ia: msgDupMain,
            };
          }
          if (seenCompNorms.has(cNorm)) {
            const msgDupComp =
              `Explique com cordialidade ao hóspede que o acompanhante *${compClean}* foi informado em duplicidade na mesma reserva. ` +
              `Peça o nome completo individual de cada acompanhante.`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'HOSPEDE_ACOMPANHANTE_DUPLICADO',
              dados: {
                nome_conflitante: compClean,
              },
              instrucao_para_ia: msgDupComp,
              instrucao_resposta_ia: msgDupComp,
            };
          }
          seenCompNorms.add(cNorm);
        }
      }

      if (args.cpf_cnpj && activeResForDupGuard && Array.isArray(activeResForDupGuard.guests)) {
        const candDocNorm = normDocDupRuntime(args.cpf_cnpj);
        if (candDocNorm) {
          for (let idx = 2; idx <= 3; idx++) {
            const compSlot = activeResForDupGuard.guests[idx - 1];
            if (!compSlot || compSlot.informLater) continue;
            if ((idx === 2 && activeResForDupGuard.guest2InformLater) || (idx === 3 && activeResForDupGuard.guest3InformLater)) continue;
            const compDocNorm = normDocDupRuntime(compSlot.cpf || compSlot.document || compSlot.passport || '');
            if (compDocNorm && compDocNorm === candDocNorm) {
              const msgDupDoc =
                `Explique com cordialidade ao hóspede que o documento informado (${args.cpf_cnpj}) já está cadastrado para o Acompanhante (Hóspede ${idx}${compSlot.name ? ` - ${compSlot.name}` : ''}) nesta reserva. ` +
                `Cada participante deve possuir seu próprio CPF/Passaporte individual.`;
              return {
                status: 'BLOQUEADO_PELA_REGRA',
                codigo_regra_bloqueio: 'DOCUMENTO_HOSPEDE_DUPLICADO',
                dados: {
                  documento_conflitante: args.cpf_cnpj,
                  indice_acompanhante: idx,
                },
                instrucao_para_ia: msgDupDoc,
                instrucao_resposta_ia: msgDupDoc,
              };
            }
          }
        }
      }

      if (args.cpf_cnpj) camposAtualizados.push(`CPF/CNPJ: ${args.cpf_cnpj}`);
      if (validatedEmail) camposAtualizados.push(`E-mail: ${validatedEmail}`);
      if (args.horario_previsto_chegada)
        camposAtualizados.push(`Horário previsto de chegada: ${args.horario_previsto_chegada}`);
      if (cleanPlate) {
        const descCarro = [resolvedBrand, resolvedModel, resolvedColor].filter(Boolean).join(' ');
        camposAtualizados.push(`Veículo: Placa ${cleanPlate}${descCarro ? ` (${descCarro})` : ''}`);
      } else if (savedPartialDraft) {
        const descDraft = [savedPartialDraft.brand, savedPartialDraft.model, savedPartialDraft.color].filter(Boolean).join(' ');
        camposAtualizados.push(`Rascunho de veículo anotado: ${descDraft} (aguardando placa)`);
      }
      if (Array.isArray(args.nomes_acompanhantes) && args.nomes_acompanhantes.length > 0) {
        camposAtualizados.push(`Acompanhantes: ${args.nomes_acompanhantes.join(', ')}`);
      }

      // Resolução determinística da reserva alvo para correção/atualização de e-mail
      let emailTargetRes = null;
      if (validatedEmail && Array.isArray(db?.reservations)) {
        const cleanCodeArg = String(args.codigo_reserva_alvo || '').trim().toUpperCase();
        if (cleanCodeArg) {
          emailTargetRes =
            db.reservations.find(
              (r) =>
                r &&
                !['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired'].includes(String(r.status || '').toLowerCase()) &&
                (String(r.code || r.reservationCode || '').trim().toUpperCase() === cleanCodeArg ||
                  String(r.flatNumber || '').trim().toUpperCase() === cleanCodeArg.replace(/^FLAT\s*/i, ''))
            ) || null;
        }
        if (!emailTargetRes && reserva) {
          const sessRes = db.reservations.find((r) => matchesSessionReservation(r, reserva)) || null;
          if (sessRes && (sessRes.emailCorrectionRequest?.status === 'awaiting_reply' || sessRes.guestEmailInvalid)) {
            emailTargetRes = sessRes;
          }
        }
        if (!emailTargetRes && senderDigitsForVeh) {
          emailTargetRes =
            db.reservations.find((r) => {
              if (!r) return false;
              const st = String(r.status || '').toLowerCase();
              if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired'].includes(st)) return false;
              if (!(r.emailCorrectionRequest?.status === 'awaiting_reply' || r.guestEmailInvalid)) return false;
              const cands = [
                r.emailCorrectionRequest?.phone,
                r.whatsappPhone,
                r.guestPhone,
                r.phone,
                ...(Array.isArray(r.guests) ? r.guests.flatMap((g) => [g?.whatsappPhone, g?.phone, g?.whatsapp]) : []),
              ];
              return cands.some((p) => phonesMatch(p, senderDigitsForVeh));
            }) || null;
        }
      }

      // CENÁRIO 1: Cliente enviou dados (ex: placa/carro/e-mail) SEM reserva ativa ou futura no sistema
      // (inclui tanto Leads novos em COMERCIAL_VENDAS quanto Ex-Hóspedes recorrentes em POS_CHECKOUT cuja nova reserva ainda não foi criada!)
      const hasActiveOrMatchedReservationTarget = Boolean(
        vehicleTargetRes ||
        emailTargetRes ||
        phoneUpdateResult ||
        isSessionResActiveOrFuture
      );
      if (!hasActiveOrMatchedReservationTarget) {
        if (camposAtualizados.length === 0) {
          const msg =
            'Explique educadamente que você não localizou uma reserva ativa ou futura vinculada a este número no momento (NÃO confirme nenhuma reserva!) e pergunte se ele deseja fazer uma reserva ou informar os dados do veículo/cadastro.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
            dados: {
              possui_reserva_ativa_ou_futura: false,
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }

        const cleanPhone = normalizePhoneDigits(context.telefone_remetente);
        const vehiclePayload = cleanPlate
          ? {
              plate: cleanPlate,
              brand: resolvedBrand,
              model: resolvedModel,
              color: resolvedColor,
              updatedAt: nowIso,
            }
          : null;

        if (convObj && vehiclePayload) {
          convObj.pendingVehicle = vehiclePayload;
          delete convObj.pendingVehicleDraft;
        }

        let foundExistingCrmGuest = false;
        let guestRec = null;

        if (db) {
          if (!Array.isArray(db.guests)) db.guests = [];
          guestRec = findGuestRecordInDb(db, cleanPhone, [
            args.nome_hospede_alvo,
            context.hospede?.nome,
            convObj?.name,
          ]);
          foundExistingCrmGuest = Boolean(guestRec);

          if (!guestRec && cleanPhone) {
            const fallbackName = String(args.nome_hospede_alvo || context.hospede?.nome || convObj?.name || 'Cliente WhatsApp').trim();
            guestRec = {
              id: db.guests.length > 0 ? Math.max(...db.guests.map((g) => Number(g.id) || 0)) + 1 : 1,
              name: fallbackName,
              fullName: fallbackName,
              phone: cleanPhone,
              email: validatedEmail || '',
              document: args.cpf_cnpj ? String(args.cpf_cnpj).replace(/\D+/g, '') : '',
              createdAt: nowIso,
            };
            db.guests.push(guestRec);
          }
          if (guestRec) {
            if (vehiclePayload) {
              guestRec.pendingVehicle = vehiclePayload;
              guestRec.vehicle = vehiclePayload;
              guestRec.vehiclePlate = vehiclePayload.plate;
              guestRec.vehicleBrand = vehiclePayload.brand;
              guestRec.vehicleModel = vehiclePayload.model;
              guestRec.vehicleColor = vehiclePayload.color;
              guestRec.updatedAt = nowIso;
              delete guestRec.pendingVehicleDraft;
            }
            if (args.cpf_cnpj) guestRec.document = String(args.cpf_cnpj).replace(/\D+/g, '');
            if (validatedEmail) guestRec.email = validatedEmail;
          }

          if (vehiclePayload && Array.isArray(db.guestAccounts)) {
            const guestEmailLower = String(validatedEmail || guestRec?.email || '').trim().toLowerCase();
            const acc = db.guestAccounts.find((a) => {
              if (!a) return false;
              const matchEm = guestEmailLower && String(a.email || '').trim().toLowerCase() === guestEmailLower;
              const matchPh = cleanPhone && phonesMatch(a.phone || a.whatsapp, cleanPhone);
              return Boolean(matchEm || matchPh);
            });
            if (acc) {
              acc.vehicle = { ...vehiclePayload };
            }
          }

          if (vehiclePayload && Array.isArray(db.pendingPreReservationProposals)) {
            for (const prop of db.pendingPreReservationProposals) {
              if (phonesMatch(prop?.guestPhone, cleanPhone) && prop.status === 'pending_manager') {
                prop.vehicle = vehiclePayload;
              }
            }
          }

          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const guestDisplayName = String(guestRec?.fullName || guestRec?.name || context.hospede?.nome || '').trim();
        const cadastroRef = foundExistingCrmGuest
          ? `no seu cadastro conosco${guestDisplayName && !isPlaceholderGuestName(guestDisplayName) ? ` (*${guestDisplayName}*)` : ''}`
          : 'vinculado ao seu WhatsApp';

        if (savedPartialDraft && !vehiclePayload) {
          const descDraft = [savedPartialDraft.brand, savedPartialDraft.model, savedPartialDraft.color].filter(Boolean).join(' ');
          const msgDraftLead =
            `Confirme com simpatia que você já anotou o veículo (*${descDraft}*) ${cadastroRef}, ` +
            `mas informe com clareza que no momento ainda NÃO localizou nenhuma reserva ativa ou futura vinculada a este número (NUNCA confirme reserva!). ` +
            `Peça apenas a *placa* completa para deixar o cadastro pronto — assim que a reserva for criada no sistema, o veículo será vinculado automaticamente.`;
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              reserva_id: null,
              possui_reserva_ativa_ou_futura: false,
              pre_captura_whatsapp: true,
              cadastro_crm_atualizado: foundExistingCrmGuest,
              hospede_crm_nome: guestDisplayName || null,
              aguardando_placa: true,
              rascunho_veiculo_salvo: savedPartialDraft,
              campos_atualizados: camposAtualizados,
            },
            instrucao_para_ia: msgDraftLead,
            instrucao_resposta_ia: msgDraftLead,
          };
        }

        const missingLeadOpt = [];
        if (vehiclePayload) {
          if (!vehiclePayload.model && !vehiclePayload.brand) missingLeadOpt.push('modelo');
          if (!vehiclePayload.color) missingLeadOpt.push('cor');
        }
        const optLeadHint = missingLeadOpt.length > 0
          ? ` Pergunte gentilmente se ele também puder informar ${missingLeadOpt.join(' e ')} do veículo para deixar o cadastro completo.`
          : '';

        const msg =
          `Confirme com cordialidade que os dados informados (${camposAtualizados.join(' | ')}) já foram salvos ${cadastroRef}. ` +
          `IMPORTANTE — TRANSPARÊNCIA OBRIGATÓRIA: Informe claramente que, no momento, você NÃO localizou nenhuma reserva ativa ou futura cadastrada para este número no sistema ` +
          `(NUNCA confirme existência de reserva, NÃO cite estadias antigas como vigentes e NÃO diga que a autorização já foi enviada para a garagem!). ` +
          `Explique que, assim que a reserva for criada e confirmada no sistema, o veículo salvo no cadastro será vinculado e autorizado automaticamente na garagem — e pergunte se a reserva está em outro nome/plataforma ou se ele gostaria de consultar/fazer uma nova reserva.${optLeadHint}`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: null,
            possui_reserva_ativa_ou_futura: false,
            pre_captura_whatsapp: true,
            cadastro_crm_atualizado: foundExistingCrmGuest,
            hospede_crm_nome: guestDisplayName || null,
            campos_atualizados: camposAtualizados,
            veiculo_pendente: vehiclePayload,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (camposAtualizados.length === 0) {
        const msg =
          'Pergunte educadamente ao hóspede qual informação ele gostaria de cadastrar ou atualizar na reserva (ex: e-mail, placa/modelo/cor do veículo, horário de chegada, CPF ou nome de acompanhante).';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'NENHUM_CAMPO_INFORMADO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const targetRes =
        vehicleTargetRes ||
        emailTargetRes ||
        (isSessionResActiveOrFuture ? sessionResRecord : null);

      const baseUrl =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
        'https://corpflats.com.br';
      const targetRefCode =
        phoneUpdateResult?.reservationCode ||
        targetRes?.code ||
        targetRes?.reservationCode ||
        reserva?.id ||
        '';
      const targetFlatLabel = targetRes?.flatNumber
        ? `Flat ${targetRes.flatNumber}`
        : (reserva?.nome_imovel || 'Flat');
      const linkPreCheckin = targetRefCode ? `${baseUrl}/pre-checkin/${targetRefCode}` : `${baseUrl}/reservar`;

      let garageDispatchResult = null;
      let jaTinhaDisparadoGatilhos = false;
      let wasReplacedPlate = false;
      let previousPlateRegistered = '';
      let emailResendSummary = null;
      let vehicleSavedAsPendingOnly = false;
      let vehicleBoundToActiveRes = false;

      if (targetRes) {
        jaTinhaDisparadoGatilhos = Boolean(
          targetRes.morningEmailSentAt ||
            targetRes.receptionNotifiedAt ||
            targetRes.vehicle?.garageNotifiedAt
        );

        if (args.cpf_cnpj) {
          const docClean = String(args.cpf_cnpj).replace(/\D+/g, '');
          targetRes.guestCpf = docClean;
          targetRes.guestDocument = docClean;
        }
        if (args.horario_previsto_chegada)
          targetRes.estimatedArrivalTime = args.horario_previsto_chegada;
        if (Array.isArray(args.nomes_acompanhantes) && args.nomes_acompanhantes.length > 0) {
          targetRes.companions = args.nomes_acompanhantes;
        }

        const canBindVehicleToTargetRes = Boolean(
          vehicleTargetRes || isReservationActiveOrFuture(targetRes, todayIsoVeh, nowMsVeh)
        );

        if (cleanPlate && !canBindVehicleToTargetRes) {
          // Reserva alvo era histórica (ex.: correção de e-mail pós-checkout) — salva o veículo como pré-captura no CRM/WhatsApp
          const pendingVehObj = {
            plate: cleanPlate,
            brand: resolvedBrand,
            model: resolvedModel,
            color: resolvedColor,
            updatedAt: nowIso,
          };
          vehicleSavedAsPendingOnly = true;
          if (convObj) {
            convObj.pendingVehicle = pendingVehObj;
            delete convObj.pendingVehicleDraft;
          }
          const gMatchPending = findGuestRecordInDb(db, targetRes.guestPhone || senderDigitsForVeh, [
            targetRes.guestName,
            context.hospede?.nome,
            convObj?.name,
          ]);
          if (gMatchPending) {
            gMatchPending.pendingVehicle = pendingVehObj;
            gMatchPending.vehicle = pendingVehObj;
            gMatchPending.vehiclePlate = cleanPlate;
            gMatchPending.vehicleBrand = resolvedBrand;
            gMatchPending.vehicleModel = resolvedModel;
            gMatchPending.vehicleColor = resolvedColor;
            gMatchPending.updatedAt = nowIso;
            delete gMatchPending.pendingVehicleDraft;
          }
        } else if (cleanPlate) {
          vehicleBoundToActiveRes = true;
          previousPlateRegistered = String(targetRes.vehicle?.plate || targetRes.vehiclePlate || '').toUpperCase().trim();
          const samePlate = Boolean(previousPlateRegistered && previousPlateRegistered === cleanPlate);
          wasReplacedPlate = Boolean(previousPlateRegistered && !samePlate);

          const prevSignature =
            targetRes.vehicle?.lastNotifiedSignature ??
            (targetRes.vehicle?.lastNotifiedPlate
              ? `${String(targetRes.vehicle.lastNotifiedPlate).toUpperCase().trim()}|||`
              : '');
          const newSignature = [cleanPlate, resolvedBrand, resolvedModel, resolvedColor]
            .map((v) => String(v || '').trim().toUpperCase())
            .join('|');
          const signatureChanged = newSignature !== prevSignature;

          const nextVehicle = {
            ...(samePlate && targetRes.vehicle ? targetRes.vehicle : {}),
            plate: cleanPlate,
            brand: resolvedBrand,
            model: resolvedModel,
            color: resolvedColor,
            updatedAt: nowIso,
          };
          targetRes.vehicle = nextVehicle;
          targetRes.vehiclePlate = cleanPlate;
          targetRes.vehicleBrand = resolvedBrand;
          targetRes.vehicleModel = resolvedModel;
          targetRes.vehicleColor = resolvedColor;
          delete targetRes.pendingVehicleDraft;
          if (convObj) delete convObj.pendingVehicleDraft;
          if (matchedGuestForVeh) delete matchedGuestForVeh.pendingVehicleDraft;

          // Sincroniza ficha do hóspede / acompanhante e preCheckinDrafts para já aparecer preenchido no /pre-checkin e /garagem
          const slotIdx = Math.max(0, (Number(vehicleGuestSlotNumber) || 1) - 1);
          if (Array.isArray(targetRes.guests) && targetRes.guests[slotIdx]) {
            targetRes.guests[slotIdx].vehicle = {
              plate: cleanPlate,
              brand: resolvedBrand,
              model: resolvedModel,
              color: resolvedColor,
            };
          } else if (slotIdx === 0 && Array.isArray(targetRes.guests) && targetRes.guests.length === 0) {
            targetRes.guests.push({
              name: targetRes.guestName || context.hospede?.nome || '',
              phone: targetRes.guestPhone || '',
              vehicle: {
                plate: cleanPlate,
                brand: resolvedBrand,
                model: resolvedModel,
                color: resolvedColor,
              },
            });
          }

          if (targetRes.preCheckinDrafts && typeof targetRes.preCheckinDrafts === 'object') {
            const draftKey = String(slotIdx + 1);
            if (targetRes.preCheckinDrafts[draftKey] && typeof targetRes.preCheckinDrafts[draftKey] === 'object') {
              targetRes.preCheckinDrafts[draftKey].vehiclePlate = cleanPlate;
              targetRes.preCheckinDrafts[draftKey].vehicleBrand = resolvedBrand;
              targetRes.preCheckinDrafts[draftKey].vehicleModel = resolvedModel;
              targetRes.preCheckinDrafts[draftKey].vehicleColor = resolvedColor;
              if (!targetRes.preCheckinDrafts[draftKey].transportMethod) {
                targetRes.preCheckinDrafts[draftKey].transportMethod = 'Carro próprio';
              }
            }
          }

          if (Array.isArray(db?.guests)) {
            const targetGuestPhone = targetRes.guestPhone || senderDigitsForVeh;
            const gMatch = findGuestRecordInDb(db, targetGuestPhone, [targetRes.guestName, context.hospede?.nome]);
            if (gMatch) {
              gMatch.vehiclePlate = cleanPlate;
              gMatch.vehicleBrand = resolvedBrand;
              gMatch.vehicleModel = resolvedModel;
              gMatch.vehicleColor = resolvedColor;
              gMatch.vehicle = {
                plate: cleanPlate,
                brand: resolvedBrand,
                model: resolvedModel,
                color: resolvedColor,
              };
            }
          }
          if (targetRes.guestEmail && Array.isArray(db?.guestAccounts)) {
            const acc = db.guestAccounts.find(
              (a) => String(a?.email || '').toLowerCase() === String(targetRes.guestEmail).toLowerCase()
            );
            if (acc) {
              acc.vehicle = {
                plate: cleanPlate,
                brand: resolvedBrand,
                model: resolvedModel,
                color: resolvedColor,
              };
            }
          }

          const triggerGarageFn =
            context.runtime?.triggerGarageEmailNotification ||
            globalThis.triggerGarageEmailNotification;
          if (typeof triggerGarageFn === 'function') {
            garageDispatchResult = triggerGarageFn(
              db,
              context.runtime?.saveDatabase,
              targetRes,
              nextVehicle,
              {
                trigger: jaTinhaDisparadoGatilhos
                  ? 'sofia_whatsapp_vehicle_retrigger'
                  : 'sofia_whatsapp_vehicle',
                source: 'Sofia IA (WhatsApp)',
                retriggerIfAlreadySent: signatureChanged,
                retriggerReceptionIfAlreadyNotified: jaTinhaDisparadoGatilhos && signatureChanged,
              }
            );
          }
        }

        if (validatedEmail) {
          const guestIdx =
            (Number(args.indice_hospede_alvo) > 0 ? Number(args.indice_hospede_alvo) : 0) ||
            Number(targetRes.emailCorrectionRequest?.guestIndex) ||
            Number(reserva?.indice_hospede) ||
            1;
          emailResendSummary = await updateGuestEmailAndResendRecentPending({
            db,
            saveDatabase: context.runtime?.saveDatabase,
            reservation: targetRes,
            guestIndex: guestIdx,
            newEmail: validatedEmail,
            maxAgeHours: 72,
            baseUrl,
          });
        } else {
          targetRes.updatedAt = nowIso;
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }
      }

      let detalheGaragem = '';
      const missingVehicleFields = [];
      if (cleanPlate) {
        if (!resolvedModel && !resolvedBrand) missingVehicleFields.push('modelo');
        if (!resolvedColor) missingVehicleFields.push('cor');

        const notaSubstituicao = wasReplacedPlate
          ? ` (substituindo a placa anterior *${previousPlateRegistered}*)`
          : '';
        if (vehicleSavedAsPendingOnly) {
          detalheGaragem =
            ` Informe também que o veículo placa *${cleanPlate}* foi salvo no cadastro/WhatsApp do cliente, mas como não há reserva ativa ou futura no momento, ele será vinculado e autorizado automaticamente na garagem assim que uma nova reserva for criada (NÃO confirme reserva ativa!).`;
        } else if (garageDispatchResult?.deferred && garageDispatchResult.reason === 'pre_reservation_unpaid') {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já está salvo na reserva e a liberação da garagem será disparada automaticamente assim que o pagamento da reserva for confirmado.`;
        } else if (garageDispatchResult?.deferred && garageDispatchResult.reason === 'future_reservation') {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já está cadastrado no sistema e o e-mail de liberação para a garagem será disparado automaticamente na manhã do dia do check-in.`;
        } else if (garageDispatchResult?.skipped && garageDispatchResult.reason === 'reservation_ended_or_inactive') {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}* foi salvo no cadastro, mas a autorização da garagem não foi disparada pois não há estadia ativa/futura vigente.`;
        } else if (garageDispatchResult?.success === true) {
          detalheGaragem = jaTinhaDisparadoGatilhos
            ? ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já foi atualizado e o sistema reenviou agora mesmo a autorização atualizada para a garagem e portaria!`
            : ` Informe que o veículo placa *${cleanPlate}* já foi cadastrado e a autorização de estacionamento já foi enviada para a garagem!`;
        } else if (vehicleBoundToActiveRes && targetRes?.vehicle?.garageNotifiedAt && !wasReplacedPlate) {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}* já constava cadastrado e autorizado para a garagem nesta reserva.`;
        } else {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} foi salvo no cadastro da reserva no sistema.`;
        }

        if (missingVehicleFields.length > 0 && !vehicleSavedAsPendingOnly) {
          detalheGaragem +=
            ` Reforce que a liberação da placa já está garantida e pergunte gentilmente apenas ${missingVehicleFields.join(' e ')} do veículo para complementar o cadastro da portaria.`;
        }
      } else if (savedPartialDraft) {
        const descDraft = [savedPartialDraft.brand, savedPartialDraft.model, savedPartialDraft.color].filter(Boolean).join(' ');
        detalheGaragem =
          ` Confirme com simpatia que você já anotou os dados do veículo (*${descDraft}*) na reserva e peça apenas a *placa* completa para concluir o cadastro e disparar a autorização para a garagem.`;
      }

      let detalheEmail = '';
      if (validatedEmail && emailResendSummary) {
        if (emailResendSummary.sameEmailConfirmed) {
          detalheEmail =
            ` Peça desculpas gentilmente pelo alarme falso de falha na entrega, agradeça pela confirmação e tranquilize o hóspede informando que o e-mail *${validatedEmail}* já está confirmado como válido e ativo no sistema` +
            (emailResendSummary.resentCount > 0
              ? `, e que ${emailResendSummary.resentCount} mensagem(ns) retida(s) (${emailResendSummary.resentSubjects.join(', ')}) já foram liberadas para ele!`
              : `, com o alerta de erro já removido da reserva!`);
        } else if (emailResendSummary.resentCount > 0) {
          detalheEmail =
            ` Informe com cordialidade que o e-mail já foi alterado no sistema para *${validatedEmail}* e que ` +
            `${emailResendSummary.resentCount} e-mail(s) pendente(s) recente(s) (${emailResendSummary.resentSubjects.join(', ')}) já foram reenviados agora mesmo!`;
        } else if (emailResendSummary.skippedTooOldCount > 0) {
          detalheEmail =
            ` Informe que o e-mail já foi alterado no sistema para *${validatedEmail}* para os próximos envios (mensagens antigas anteriores não foram reenviadas por já não serem recentes).`;
        } else if (emailResendSummary.updatedScheduledCount > 0) {
          detalheEmail =
            ` Informe que o e-mail já foi alterado no sistema para *${validatedEmail}* e que os próximos envios programados da estadia já seguirão para este novo endereço.`;
        } else {
          detalheEmail =
            ` Informe que o e-mail já foi alterado com sucesso no sistema para *${validatedEmail}*.`;
        }
      }

      const detalheTelefone = phoneUpdateResult
        ? ` Confirme ao solicitante que o WhatsApp de *${phoneUpdateResult.guestName}* (Flat *${phoneUpdateResult.flatNumber}*, reserva *${phoneUpdateResult.reservationCode}*) foi atualizado para *${phoneUpdateResult.newPhone}*` +
          (phoneUpdateResult.whatsappDispatched
            ? ` e as instruções de check-in (sem valores financeiros) já foram enviadas imediatamente para esse novo número!`
            : ` no sistema!`)
        : '';

      const preCheckinDone =
        Boolean(targetRes?.preCheckinCompleted || targetRes?.fnrhCompleted) ||
        reserva?.status_pre_checkin_fnrh === 'CONCLUIDO';
      const preCheckinSuffix =
        (phoneUpdateResult && camposAtualizados.length === 1) || (savedPartialDraft && !cleanPlate && camposAtualizados.length === 1)
          ? ''
          : preCheckinDone
            ? ''
            : ` Caso o hóspede ainda precise preencher a FNRH e enviar a foto do documento/assinatura digital do pré-check-in, o link oficial é: ${linkPreCheckin}.`;

      const refResLabel = phoneUpdateResult
        ? `*${phoneUpdateResult.reservationCode}* (Flat ${phoneUpdateResult.flatNumber})`
        : `*${targetRefCode || reserva?.id}* (${targetFlatLabel})`;

      const msg =
        phoneUpdateResult && camposAtualizados.length === 1
          ? `${detalheTelefone.trim()}`
          : savedPartialDraft && !cleanPlate && camposAtualizados.length === 1
            ? `Na reserva ${refResLabel}:${detalheGaragem}`
            : emailResendSummary?.sameEmailConfirmed && camposAtualizados.length === 1 && validatedEmail
              ? `Confirme com muita cordialidade na reserva ${refResLabel}:${detalheEmail}${preCheckinSuffix}`
              : `Confirme com cordialidade que os dados da reserva ${refResLabel} foram atualizados no sistema: ` +
                `${camposAtualizados.join(' | ')}.${detalheTelefone}${detalheGaragem}${detalheEmail}${preCheckinSuffix}`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: targetRefCode || reserva?.id,
          flat: targetRes?.flatNumber ? String(targetRes.flatNumber) : undefined,
          campos_atualizados: camposAtualizados,
          ...(phoneUpdateResult
            ? {
                telefone_hospede_atualizado: phoneUpdateResult.newPhone,
                hospede_atualizado: phoneUpdateResult.guestName,
                flat_atualizado: phoneUpdateResult.flatNumber,
                instrucoes_reenviadas: Boolean(phoneUpdateResult.whatsappDispatched),
              }
            : {}),
          ...(cleanPlate
            ? {
                veiculo_cadastrado: {
                  plate: cleanPlate,
                  brand: resolvedBrand,
                  model: resolvedModel,
                  color: resolvedColor,
                },
                placa_substituida: wasReplacedPlate ? previousPlateRegistered : null,
                campos_opcionais_faltantes_veiculo: missingVehicleFields,
              }
            : {}),
          ...(savedPartialDraft && !cleanPlate
            ? {
                aguardando_placa: true,
                rascunho_veiculo_salvo: savedPartialDraft,
              }
            : {}),
          email_atualizado: validatedEmail || undefined,
          email_confirmado_sem_alteracao: Boolean(emailResendSummary?.sameEmailConfirmed),
          emails_pendentes_reenviados: emailResendSummary?.resentCount ?? 0,
          assuntos_reenviados: emailResendSummary?.resentSubjects ?? [],
          agendamentos_atualizados: emailResendSummary?.updatedScheduledCount ?? 0,
          antigos_ignorados: emailResendSummary?.skippedTooOldCount ?? 0,
          garagem_reenviada: Boolean(cleanPlate && jaTinhaDisparadoGatilhos),
          garagem_status: garageDispatchResult || null,
          link_pre_checkin: linkPreCheckin,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'BAIXA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar atualizar_dados_hospede: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que você já anotou as informações e encaminhou para a recepção vincular manualmente à ficha da reserva.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const solicitarEarlyCheckinTool = {
  name: 'solicitar_early_checkin',
  description:
    'Verifica a disponibilidade de flat desocupado, limpo na governança e com conferência de frigobar concluída hoje (exigida antes das 14:00) e aplica as regras oficiais de entrada antecipada (early check-in): ' +
    'hóspedes WhatsApp/Direto têm cortesia a partir das 10:00; demais canais têm cortesia a partir das 12:00; ' +
    'antes desses horários até o limite de 07:00 cobra meia diária (50%); antes das 07:00 cobra diária inteira (100%).',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      horario_solicitado: {
        type: 'STRING',
        description: 'Horário desejado pelo hóspede para entrar no imóvel no formato HH:MM (ex: "10:30" ou "08:00").',
      },
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE na primeira consulta quando houver cobrança (meia diária ou diária inteira) para informar o valor ao hóspede. ' +
          'Passe TRUE somente após o hóspede concordar explicitamente com a taxa informada.',
      },
    },
    required: ['horario_solicitado'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que você não localizou uma reserva ativa vinculada a este número de telefone e peça o código da reserva.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const horarioFormatado = normalizeTimeHHMM(args.horario_solicitado, '14:00');
      const confirmado = Boolean(args.confirmacao_hospede ?? false);
      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const dataCheckin = String(reserva.data_checkin || '').slice(0, 10);

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      // 1. Verifica disponibilidade: flat desocupado e limpo
      let conflitoSaidaMesmoDia = false;
      if (Array.isArray(db?.reservations)) {
        conflitoSaidaMesmoDia = db.reservations.some((r) => {
          if (!r || r.status === 'cancelada' || r.status === 'cancelled') return false;
          if (matchesSessionReservation(r, reserva)) return false;
          const sameFlat = String(r.flatNumber || '') === flatNumber;
          const sameDayCheckout = String(r.checkoutDate || '').slice(0, 10) === dataCheckin;
          return sameFlat && sameDayCheckout && !r.checkoutCompleted && !r.checkoutDone;
        });
      }

      let flatSujoNaGovernanca = false;
      if (Array.isArray(db?.cleaningRequests)) {
        flatSujoNaGovernanca = db.cleaningRequests.some((c) => {
          if (!c || c.isDeleted || c.status === 'deleted' || c.isInstructionOnly || c.source === 'manual_instruction') {
            return false;
          }
          return (
            String(c.flatNumber || '') === flatNumber &&
            c.requestDate === dataCheckin &&
            c.status !== 'clean'
          );
        });
      }

      if (conflitoSaidaMesmoDia || flatSujoNaGovernanca) {
        const motivoBloqueio = conflitoSaidaMesmoDia
          ? 'há um hóspede em estadia com saída prevista até as 12h00 e a equipe de governança fará a higienização completa e a conferência de frigobar logo em seguida'
          : 'o apartamento ainda está em programação de limpeza na governança e o early check-in está sempre sujeito a haver flat desocupado, limpo e com frigobar conferido';
        const msg =
          `Informe ao hóspede com muita empatia que no momento não conseguimos liberar a entrada antecipada às ${horarioFormatado} no ${reserva.nome_imovel} ` +
          `porque ${motivoBloqueio}. ` +
          `Diga que já deixamos prioridade máxima na preparação para liberar o quanto antes e que ele pode guardar as malas na recepção se chegar mais cedo!`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'FLAT_OCUPADO_AGUARDANDO_CHECKOUT_E_LIMPEZA',
          dados: { horario_padrao_checkin: '14:00', flat: reserva.nome_imovel },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // 1B. Trava determinística da Conferência de Frigobar (obrigatória para Early Check-in antes das 14:00 no dia do check-in)
      const standardCheckinHHMM = String(db?.settings?.checkinTime || '14:00').trim() || '14:00';
      const nowForEarlyCheck = context.runtime?.now instanceof Date ? context.runtime.now : new Date();
      const readinessEarly = db
        ? evaluateFlatCheckinReadiness(
            db,
            targetRes || { flatNumber, flatId: reserva.imovel_id, checkinDate: dataCheckin },
            nowForEarlyCheck
          )
        : null;
      if (
        readinessEarly &&
        readinessEarly.isCheckinToday &&
        horarioFormatado < standardCheckinHHMM &&
        readinessEarly.isMinibarPendingForEarlyCheckin
      ) {
        const msg =
          `Informe ao hóspede com empatia e clareza que o ${reserva.nome_imovel} já foi higienizado pela governança, ` +
          `porém ainda aguarda a *conferência de frigobar* pela equipe de abastecimento — tanto a limpeza quanto a conferência de frigobar precisam estar concluídas para liberarmos o early check-in antes das ${standardCheckinHHMM}. ` +
          `Tranquilize-o dizendo que assim que a conferência for finalizada (ou pontualmente no horário oficial das ${standardCheckinHHMM}), enviaremos a confirmação imediata aqui no WhatsApp!`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'AGUARDANDO_CONFERENCIA_FRIGOBAR',
          dados: {
            horario_padrao_checkin: standardCheckinHHMM,
            flat: reserva.nome_imovel,
            limpeza_concluida: true,
            frigobar_conferido_hoje: false,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // 2. Regra de canal e faixas de horário da CorpFlats:
      // - Hóspedes WhatsApp / Direto: cortesia a partir das 10:00
      // - Demais canais (Booking, Airbnb, B2B, etc.): cortesia a partir das 12:00
      // - Antes do horário gratuito até 07:00: cobra meia diária (50%)
      // - Antes das 07:00: cobra diária inteira (100%)
      const rawChannel = String(targetRes?.channel || reserva.canal_reserva || 'whatsapp').toLowerCase();
      const isOtaOrB2b =
        rawChannel.includes('booking') ||
        rawChannel.includes('airbnb') ||
        rawChannel.includes('expedia') ||
        rawChannel.includes('decolar') ||
        rawChannel.includes('b2b');
      const isWhatsappGuest = !isOtaOrB2b;
      const horarioGratuito = isWhatsappGuest ? '10:00' : '12:00';
      const valorDiaria = Number(targetRes?.dailyRate || reserva.valor_diaria || 237.0);

      let valorTaxa = 0;
      let tipoTaxa = 'CORTESIA';
      let labelTaxa = 'Cortesia';

      if (horarioFormatado < '07:00') {
        valorTaxa = Number(valorDiaria.toFixed(2));
        tipoTaxa = 'DIARIA_INTEIRA';
        labelTaxa = 'Diária Inteira (entrada antes das 07:00)';
      } else if (horarioFormatado < horarioGratuito) {
        valorTaxa = Number((valorDiaria / 2).toFixed(2));
        tipoTaxa = 'MEIA_DIARIA';
        labelTaxa = `Meia Diária (entrada entre 07:00 e ${horarioGratuito})`;
      }

      // Se exige taxa (meia diária ou diária inteira) e o hóspede ainda não confirmou:
      if (valorTaxa > 0 && !confirmado) {
        const msg =
          `Informe ao hóspede que o ${reserva.nome_imovel} está desocupado e disponível! Explique com clareza nossa regra de Early Check-in:\n` +
          `• A partir das *${horarioGratuito}*: *Cortesia (gratuito)* para a reserva dele.\n` +
          `• Entre *07:00 e ${horarioGratuito}*: taxa de *meia diária* (R$ ${(valorDiaria / 2).toFixed(2)}).\n` +
          `• Antes das *07:00*: taxa de *diária inteira* (R$ ${valorDiaria.toFixed(2)}).\n` +
          `Para o horário solicitado das *${horarioFormatado}*, aplica-se *${labelTaxa}* no valor de *R$ ${valorTaxa.toFixed(2)}*. ` +
          `Pergunte se ele confirma esse valor para você gerar o PIX de liberação ou se prefere entrar sem custo a partir das ${horarioGratuito}.`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            horario_solicitado: horarioFormatado,
            horario_gratuito_canal: horarioGratuito,
            tipo_taxa: tipoTaxa,
            valor_taxa: valorTaxa,
            valor_diaria_referencia: valorDiaria,
            moeda: 'BRL',
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // Se exige taxa e o hóspede JÁ confirmou: gera a cobrança PIX primeiro
      if (valorTaxa > 0 && confirmado) {
        const pixCharge = await generatePixChargeForService({
          amount: valorTaxa,
          description: `Early Check-in ${horarioFormatado} (${labelTaxa}) - Reserva ${reserva.id}`,
          debtorName: targetRes?.guestName || context.hospede?.nome || 'Hospede CorpFlats',
          debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
          reservationCode: reserva.id,
          context,
        });

        if (targetRes) {
          targetRes.pendingEarlyCheckin = {
            txid: pixCharge.txid,
            pixCopiaECola: pixCharge.pixCopiaECola,
            amount: valorTaxa,
            requestedTime: horarioFormatado,
            feeType: tipoTaxa,
            feeLabel: labelTaxa,
            status: 'pending_payment',
            requestedAt: new Date().toISOString(),
          };
          targetRes.updatedAt = new Date().toISOString();
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const msg =
          `Envie ao hóspede o código PIX Copia e Cola (${pixCharge.pixCopiaECola}) referente à taxa de *${labelTaxa}* (*R$ ${valorTaxa.toFixed(2)}*) ` +
          `para o early check-in às *${horarioFormatado}* no *${reserva.nome_imovel}*. ` +
          `Explique que, assim que o pagamento for confirmado, o sistema libera automaticamente a entrada antecipada para as ${horarioFormatado}!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            novo_horario_checkin: horarioFormatado,
            cortesia: false,
            tipo_taxa: tipoTaxa,
            valor_taxa: valorTaxa,
            aguardando_pagamento_pix: true,
            txid: pixCharge.txid,
            pix_copia_e_cola: pixCharge.pixCopiaECola,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // Caso Cortesia (a partir das 10:00 para WhatsApp/Direto ou 12:00 para demais canais):
      if (targetRes) {
        targetRes.earlyCheckin = true;
        targetRes.earlyCheckinAuthorized = true;
        targetRes.earlyCheckinTime = horarioFormatado;
        targetRes.checkinTime = horarioFormatado;
        targetRes.earlyCheckinFee = 0;
        targetRes.updatedAt = new Date().toISOString();
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const isPreCheckinAlreadyDone = Boolean(
        targetRes &&
        !targetRes.needsReSignature &&
        (
          targetRes.fnhrCompleted ||
          targetRes.preCheckinCompleted ||
          targetRes.checkedInAt ||
          (Array.isArray(targetRes.guests) && targetRes.guests.length > 0 && (targetRes.guests[0]?.hasCompletedCheckin || targetRes.guests[0]?.status === 'CHECKED_IN'))
        )
      );
      const appOriginForEarly = db?.settings?.baseUrl || process.env.APP_BASE_URL || 'https://corpflats.com.br';
      const linkCheckinForEarly = `${appOriginForEarly}/pre-checkin/${encodeURIComponent(String(reserva.id))}`;

      const msg = isPreCheckinAlreadyDone
        ? `Confirme com entusiasmo que o early check-in para as ${horarioFormatado} no ${reserva.nome_imovel} foi autorizado como cortesia na reserva ${reserva.id} ` +
          `e que, como o Check-in Online dele já está concluído, ao chegar basta se dirigir à recepção 24h e informar o nome e o número do flat.`
        : `Confirme com entusiasmo que o early check-in para as ${horarioFormatado} no ${reserva.nome_imovel} foi autorizado como cortesia na reserva ${reserva.id} ` +
          `e que o quarto já está limpo e pronto! Porém, explique claramente que o sistema está apenas aguardando ele concluir o *Check-in Online* (${linkCheckinForEarly}) ` +
          `para que a entrada fique liberada na recepção 24h (não basta apenas chegar e informar o nome sem antes finalizar o Check-in Online).`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          novo_horario_checkin: horarioFormatado,
          cortesia: true,
          valor_taxa: 0,
          checkin_online_concluido: isPreCheckinAlreadyDone,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar solicitar_early_checkin: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que você já notificou a recepção e a governança no WhatsApp para priorizarem a liberação antecipada do flat.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const solicitarLateCheckoutTool = {
  name: 'solicitar_late_checkout',
  description:
    'Verifica a disponibilidade e aplica a regra oficial de extensão do horário de saída (late check-out) na CorpFlats: ' +
    '1) Segunda a Sábado: cortesia gratuita até as 13:00h (+1h de tolerância), mesmo que haja outro check-in no mesmo dia; após 13:00h é bloqueado ou cobra 1 diária inteira (100%). ' +
    '2) Domingos: se a ocupação total dos flats ativos no domingo for menor que 50%, libera cortesia gratuita até as 18:00h (após 18:00h cobra 1 diária inteira), transferindo automaticamente eventual próximo hóspede do mesmo dia para o Flat da Vez livre.',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      horario_solicitado: {
        type: 'STRING',
        description: 'Horário desejado pelo hóspede para sair do imóvel no formato HH:MM (ex: "13:00" ou "17:00").',
      },
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE na primeira vez caso haja cobrança de diária inteira. ' +
          'Passe TRUE para horários dentro da cortesia gratuita (até 13:00h seg-sáb ou até 18:00h no domingo com ocupação < 50%) ou após o hóspede concordar explicitamente com a diária extra.',
      },
    },
    required: ['horario_solicitado', 'confirmacao_hospede'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que você não localizou uma reserva ativa vinculada a este número de telefone e peça o código da reserva ou CPF do titular.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const horarioFormatado = normalizeTimeHHMM(args.horario_solicitado);
      const confirmado = Boolean(args.confirmacao_hospede ?? args.confirmacao_cobranca ?? false);

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const dataCheckout = String(reserva.data_checkout || '').slice(0, 10);

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => {
            return (
              matchesSessionReservation(r, reserva) ||
              (String(r?.flatNumber) === flatNumber &&
                String(r?.checkoutDate || '').slice(0, 10) === dataCheckout)
            );
          })
        : null;

      const incomingSameDayRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => {
            if (!r || r.status === 'cancelada' || r.status === 'cancelled') return false;
            if (matchesSessionReservation(r, reserva)) return false;
            const sameFlat =
              String(r.flatNumber || '') === flatNumber ||
              String(r.flatId || '') === String(reserva.imovel_id);
            const sameDayCheckin = String(r.checkinDate || '').slice(0, 10) === dataCheckout;
            return sameFlat && sameDayCheckin;
          })
        : null;

      const checkoutDateObj = new Date(`${dataCheckout}T12:00:00Z`);
      const isSunday = !Number.isNaN(checkoutDateObj.getTime()) && checkoutDateObj.getUTCDay() === 0;

      // Calcula ocupação dos flats ativos no domingo
      let sundayOccupancyRatio = 1.0;
      let activeFlatsCount = 12;
      let occupiedFlatsOnDay = 0;
      if (isSunday) {
        const activeFlats = Array.isArray(db?.flats)
          ? db.flats.filter((f) => f && f.isActive !== false)
          : [];
        activeFlatsCount = activeFlats.length > 0 ? activeFlats.length : 12;
        const allRes = Array.isArray(db?.reservations) ? db.reservations : [];
        const occupiedSet = new Set();
        for (const r of allRes) {
          if (!r || r.status === 'cancelada' || r.status === 'cancelled' || r.checkoutCompleted) continue;
          if (matchesSessionReservation(r, reserva)) continue;
          const rIn = String(r.checkinDate || '').slice(0, 10);
          const rOut = String(r.checkoutDate || '').slice(0, 10);
          if (rIn <= dataCheckout && rOut > dataCheckout) {
            occupiedSet.add(String(r.flatNumber || r.flatId));
          }
        }
        occupiedFlatsOnDay = occupiedSet.size;
        sundayOccupancyRatio = occupiedFlatsOnDay / Math.max(1, activeFlatsCount);
      }

      const isSundayLowOccupancy = isSunday && sundayOccupancyRatio < 0.5;
      const horarioLimiteCortesia = isSundayLowOccupancy ? '18:00' : '13:00';
      const valorDiaria = Number(targetRes?.dailyRate || reserva.valor_diaria || 237.0);

      // CASO 1: Dentro do horário de cortesia gratuita (até 13:00h Seg-Sáb ou até 18:00h no Domingo com ocupação < 50%)
      if (horarioFormatado <= horarioLimiteCortesia) {
        let proximoHospedeRemanejadoPara = null;

        // Troca Automática no Domingo se houver outro hóspede entrando no mesmo flat no mesmo dia
        if (isSundayLowOccupancy && horarioFormatado > '13:00' && incomingSameDayRes) {
          const fairFlat = selectFairShareFlatHelper(
            db,
            String(incomingSameDayRes.checkinDate || dataCheckout).slice(0, 10),
            String(incomingSameDayRes.checkoutDate || '').slice(0, 10),
            flatNumber
          );
          if (fairFlat) {
            const oldIncomingFlat = incomingSameDayRes.flatNumber;
            incomingSameDayRes.flatId = fairFlat.id || fairFlat.number;
            incomingSameDayRes.flatNumber = String(fairFlat.number);
            incomingSameDayRes.updatedAt = new Date().toISOString();
            syncBreakfastOrdersForRoomMove(db, incomingSameDayRes, {
              targetFlat: fairFlat,
              oldFlatNumber: String(oldIncomingFlat || ''),
              cutDate: incomingSameDayRes.checkinDate,
              shouldSplit: false
            });
            if (!Array.isArray(incomingSameDayRes.auditLogs)) incomingSameDayRes.auditLogs = [];
            incomingSameDayRes.auditLogs.push({
              id: `audit_sunday_swap_${Date.now()}`,
              timestamp: new Date().toISOString(),
              action: 'reallocated_sunday_late_checkout',
              source: 'Sofia IA (Regra Late Check-out Domingo)',
              description: `Reserva remanejada automaticamente do Flat ${oldIncomingFlat} para o Flat ${fairFlat.number} (Flat da Vez) para manter o hóspede atual até as ${horarioFormatado} no domingo.`,
            });
            proximoHospedeRemanejadoPara = String(fairFlat.number);
          } else {
            const msgNoSwap =
              `Informe ao hóspede com muita empatia que hoje há outro hóspede entrando no ${reserva.nome_imovel} e todos os demais flats estão ocupados para remanejamento, ` +
              `mas que ele tem cortesia garantida para sair até as *13:00h*!`;
            return {
              status: 'BLOQUEADO_PELA_REGRA',
              codigo_regra_bloqueio: 'CONFLITO_LIMPEZA_PROXIMO_HOSPEDE',
              dados: { horario_padrao: '12:00', tolerancia_maxima: '13:00' },
              instrucao_para_ia: msgNoSwap,
              instrucao_resposta_ia: msgNoSwap,
            };
          }
        }

        if (targetRes) {
          targetRes.lateCheckout = true;
          targetRes.lateCheckoutTime = horarioFormatado;
          targetRes.checkoutTime = horarioFormatado;
          targetRes.lateCheckoutFee = 0;
          targetRes.lateCheckoutApprovedAt = new Date().toISOString();
          targetRes.updatedAt = new Date().toISOString();
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const msgCortesia = isSundayLowOccupancy && horarioFormatado > '13:00'
          ? `Confirme com entusiasmo que, como hoje é domingo e nossa ocupação permite, liberamos como *cortesia gratuita* o seu late check-out até as *${horarioFormatado}* no *${reserva.nome_imovel}*! ` +
            `Informe que a programação da governança e da portaria já foi atualizada automaticamente (ao sair, basta devolver o Cartão NFC na recepção).`
          : `Confirme com entusiasmo que o late check-out até as *${horarioFormatado}* foi liberado como *cortesia gratuita* (+1h de tolerância) no *${reserva.nome_imovel}* ` +
            `e que a programação da governança já foi atualizada no sistema!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            novo_horario_checkout: horarioFormatado,
            cortesia: true,
            valor_taxa: 0,
            domingo_ocupacao_abaixo_50: isSundayLowOccupancy,
            proximo_hospede_remanejado_para_flat: proximoHospedeRemanejadoPara,
          },
          instrucao_para_ia: msgCortesia,
          instrucao_resposta_ia: msgCortesia,
        };
      }

      // CASO 2: Acima do horário de cortesia (após 13:00h Seg-Sáb ou após 18:00h no Domingo)
      if (incomingSameDayRes) {
        const msgConflito =
          `Informe ao hóspede com muita empatia que infelizmente não conseguimos estender a saída para as ${horarioFormatado} ` +
          `porque há outro hóspede com check-in programado hoje no ${reserva.nome_imovel} e nossa governança precisa higienizar o apartamento. ` +
          `Ofereça a nossa *cortesia gratuita até as 13:00h* (+1h de tolerância) e informe que ele pode deixar as malas guardadas na recepção se precisar!`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'CONFLITO_LIMPEZA_PROXIMO_HOSPEDE',
          motivo_tecnico: `Existe uma nova reserva entrando no mesmo dia (${dataCheckout}) no ${reserva.nome_imovel}.`,
          dados: { horario_padrao: '12:00', tolerancia_maxima: '13:00' },
          instrucao_para_ia: msgConflito,
          instrucao_resposta_ia: msgConflito,
        };
      }

      // Sem conflito de entrada no mesmo dia, mas acima do limite gratuito -> Cobra 1 diária inteira (100%)
      if (!confirmado) {
        const explicacaoRegra = isSundayLowOccupancy
          ? `aos domingos com baixa ocupação oferecemos cortesia gratuita até as *18:00h*, e após as 18:00h o sistema contabiliza *1 diária inteira* (R$ ${valorDiaria.toFixed(2)})`
          : `de segunda a sábado (ou domingos de alta ocupação) nosso check-out padrão é às 12:00h com *cortesia gratuita até as 13:00h*, e após as 13:00h aplica-se o valor de *1 diária inteira* (R$ ${valorDiaria.toFixed(2)})`;
        const msgSim =
          `Informe ao hóspede com transparência que ${explicacaoRegra}. ` +
          `Pergunte se o horário de cortesia gratuita até as *${horarioLimiteCortesia}* atende a necessidade dele sem custo ou se ele prefere confirmar a diária adicional de *R$ ${valorDiaria.toFixed(2)}* para permanecer até as ${horarioFormatado} (ou até o dia seguinte).`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            horario_solicitado: horarioFormatado,
            horario_cortesia_gratuita: horarioLimiteCortesia,
            tipo_taxa: 'DIARIA_INTEIRA',
            valor_taxa: valorDiaria,
            moeda: 'BRL',
          },
          instrucao_para_ia: msgSim,
          instrucao_resposta_ia: msgSim,
        };
      }

      // Hóspede confirmou o pagamento da diária inteira para o late check-out
      const pixCharge = await generatePixChargeForService({
        amount: valorDiaria,
        description: `Late Check-out (${horarioFormatado} - 1 Diária) - Reserva ${reserva.id}`,
        debtorName: targetRes?.guestName || context.hospede?.nome || 'Hospede CorpFlats',
        debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
        reservationCode: reserva.id,
        context,
      });

      if (targetRes) {
        targetRes.lateCheckoutTime = horarioFormatado;
        targetRes.checkoutTime = horarioFormatado;
        targetRes.lateCheckoutFee = valorDiaria;
        targetRes.pendingLateCheckout = {
          txid: pixCharge.txid,
          pixCopiaECola: pixCharge.pixCopiaECola,
          amount: valorDiaria,
          requestedTime: horarioFormatado,
          status: 'pending_payment',
          requestedAt: new Date().toISOString(),
        };
        targetRes.updatedAt = new Date().toISOString();
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const msgPago =
        `Envie ao hóspede o código PIX Copia e Cola (${pixCharge.pixCopiaECola}) no valor de *R$ ${valorDiaria.toFixed(2)}* (1 diária) referente à saída às *${horarioFormatado}* no *${reserva.nome_imovel}*. ` +
        `Confirme que assim que o pagamento PIX for compensado, a extensão de horário estará 100% liberada no sistema e na governança!`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          novo_horario_checkout: horarioFormatado,
          cortesia: false,
          valor_taxa: valorDiaria,
          aguardando_pagamento_pix: true,
          txid: pixCharge.txid,
          pix_copia_e_cola: pixCharge.pixCopiaECola,
        },
        instrucao_para_ia: msgPago,
        instrucao_resposta_ia: msgPago,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Desconhecido',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar solicitar_late_checkout (${args.horario_solicitado}): ${error.message}`,
        context,
      });

      const msg =
        'Peça desculpas ao hóspede dizendo que o sistema de reservas apresentou uma instabilidade momentânea ao tentar gravar a alteração, ' +
        'mas que você já enviou um alerta automático direto para o WhatsApp da gerência para concluírem a liberação manualmente em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const alterarDatasReservaTool = {
  name: 'alterar_datas_reserva',
  description:
    'Simula ou efetiva a alteração de datas de check-in ou check-out da reserva ativa do hóspede, ' +
    'exigindo antecedência mínima de 24 horas antes do check-in e validando disponibilidade real no calendário.',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      nova_data_checkin: {
        type: 'STRING',
        description: 'Nova data de entrada no formato YYYY-MM-DD.',
      },
      nova_data_checkout: {
        type: 'STRING',
        description: 'Nova data de saída no formato YYYY-MM-DD.',
      },
      efetivar_alteracao: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE primeiro para apenas simular valores e disponibilidade. ' +
          'Passe TRUE somente após o hóspede confirmar explicitamente na conversa que aceita a alteração e eventual diferença tarifária.',
      },
      flat_alvo: {
        type: 'STRING',
        description:
          'Opcional (apenas para pacotes multi-flat): número do flat ou código da reserva filha que terá as datas alteradas (ex: "502" ou "RES-102").',
      },
    },
    required: ['nova_data_checkin', 'nova_data_checkout', 'efetivar_alteracao'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que você não localizou uma reserva ativa vinculada a este número de telefone e peça o código da reserva ou CPF do titular.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      let targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      const ocultarFinanceiro = Boolean(
        reserva.ocultar_financeiro ||
          (targetRes && evaluateReservationFinancialPrivacy(targetRes, context.telefone_remetente).ocultarFinanceiro)
      );
      if (ocultarFinanceiro) {
        const nomeSolicitanteRef =
          targetRes?.requesterInfo?.name ||
          targetRes?.requesterName ||
          targetRes?.companyName ||
          targetRes?.agencyName ||
          'o solicitante responsável pela reserva';
        const msgPriv =
          `Explique educadamente que, por se tratar de uma reserva vinculada a *${nomeSolicitanteRef}*, ` +
          `alterações de datas e ajustes tarifários são gerenciados exclusivamente pelo solicitante responsável pela reserva. ` +
          `NÃO informe valores de diárias ou totais na resposta.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PRIVACIDADE_FINANCEIRA_EXCLUSIVO_SOLICITANTE',
          dados: { ocultar_financeiro: true },
          instrucao_para_ia: msgPriv,
          instrucao_resposta_ia: msgPriv,
        };
      }

      const pkgCodeAlt = String(
        targetRes?.packageCode || targetRes?.packageId || reserva?.pacote_multi_flat?.package_code || ''
      )
        .trim()
        .toUpperCase();
      if (pkgCodeAlt && args.flat_alvo && db) {
        const alvoNorm = String(args.flat_alvo).replace(/^Flat\s+/i, '').trim().toUpperCase();
        const pkgSiblings = getPackageReservations(db, pkgCodeAlt).filter((r) => isPackageItemActive(r));
        const matchedSibling = pkgSiblings.find(
          (r) =>
            String(r.flatNumber || '').toUpperCase() === alvoNorm ||
            String(r.code || '').toUpperCase() === alvoNorm ||
            String(r.id || '') === alvoNorm
        );
        if (matchedSibling) {
          targetRes = matchedSibling;
        }
      }

      const refCheckinAtual = String(targetRes?.checkinDate || reserva.data_checkin).slice(0, 10);
      const refCheckoutAtual = String(targetRes?.checkoutDate || reserva.data_checkout).slice(0, 10);
      const refNomeImovel = targetRes?.flatNumber ? `Flat ${targetRes.flatNumber}` : reserva.nome_imovel;
      const refReservaCodigo = String(targetRes?.code || reserva.id);

      const novaEntrada =
        resolveNaturalDateInput(args.nova_data_checkin, context.data_hora_atual, refCheckinAtual) ||
        String(args.nova_data_checkin || refCheckinAtual).slice(0, 10);
      const novaSaida =
        resolveNaturalDateInput(args.nova_data_checkout, context.data_hora_atual, refCheckoutAtual) ||
        String(args.nova_data_checkout || refCheckoutAtual).slice(0, 10);
      const confirmado = Boolean(args.efetivar_alteracao ?? args.confirmacao_hospede ?? false);

      const isUnpaidPreRes =
        targetRes &&
        String(targetRes.status || '').toLowerCase() === 'pre_reserva' &&
        !isReservationSettledInPackage(targetRes);

      // Trava de 24 horas de antecedência antes do check-in para alteração de data de entrada (exceto pré-reserva ainda pendente)
      if (!isUnpaidPreRes && novaEntrada !== refCheckinAtual) {
        const nowMs = new Date(context.data_hora_atual || Date.now()).getTime();
        const checkinMs = new Date(`${refCheckinAtual}T14:00:00-03:00`).getTime();
        const hoursUntilCheckin = (checkinMs - nowMs) / (1000 * 60 * 60);
        if (!Number.isNaN(hoursUntilCheckin) && hoursUntilCheckin < 24) {
          const msg24h =
            `Explique ao hóspede com empatia que a nossa regra de alteração de data de check-in exige antecedência mínima de *24 horas* antes do horário de entrada (14:00h do dia ${refCheckinAtual}). ` +
            `Informe que, se ele precisar de uma análise de exceção pela gerência, você pode acionar o gestor no WhatsApp agora mesmo.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'ANTECEDENCIA_MINIMA_24H_ALTERACAO',
            dados: {
              data_checkin_atual: refCheckinAtual,
              horas_restantes_para_checkin: Math.round(hoursUntilCheckin * 10) / 10,
              antecedencia_minima_horas: 24,
            },
            instrucao_para_ia: msg24h,
            instrucao_resposta_ia: msg24h,
          };
        }
      }

      const novasDiarias = diffDays(novaEntrada, novaSaida);
      if (novasDiarias <= 0) {
        const msg =
          `Explique ao hóspede que a data de saída (${novaSaida}) precisa ser posterior à data de entrada (${novaEntrada}) e peça para confirmar o período desejado.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PERIODO_INVALIDO',
          dados: { nova_data_checkin: novaEntrada, nova_data_checkout: novaSaida },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const flatNumber = refNomeImovel.replace(/^Flat\s+/i, '').trim();
      const targetFlatId = targetRes?.flatId || reserva.imovel_id;
      const nowCheckMs = Date.now();

      let conflitoReserva = null;
      if (Array.isArray(db?.reservations)) {
        conflitoReserva = db.reservations.find((r) => {
          if (!r) return false;
          const st = String(r.status || '').toLowerCase().trim();
          if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show', 'completed', 'concluida', 'checked_out'].includes(st) || r.checkoutCompleted || r.checkoutDone) return false;
          const expRaw = r.expiresAt || r.holdExpiresAt;
          if (st === 'pre_reserva' && expRaw) {
            const expMs = new Date(expRaw).getTime();
            if (!Number.isNaN(expMs) && expMs <= nowCheckMs) return false;
          }
          if (targetRes ? String(r.id) === String(targetRes.id) : matchesSessionReservation(r, reserva)) return false;
          const sameFlat =
            String(r.flatNumber || '') === flatNumber ||
            String(r.flatId || '') === String(targetFlatId);
          if (!sameFlat) return false;
          const rIn = String(r.checkinDate || '').slice(0, 10);
          const rOut = String(r.checkoutDate || '').slice(0, 10);
          return novaEntrada < rOut && novaSaida > rIn;
        });
      }

      if (conflitoReserva) {
        const msg =
          `Informe ao hóspede com empatia que o ${refNomeImovel} já possui outra reserva confirmada conflitando com o período de ${novaEntrada} a ${novaSaida}. ` +
          `Pergunte se ele gostaria que você verificasse a disponibilidade de outro flat equivalente para essas novas datas.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'CONFLITO_CALENDARIO_IMOVEL',
          dados: {
            imovel: refNomeImovel,
            nova_data_checkin: novaEntrada,
            nova_data_checkout: novaSaida,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // Fluxo especial: Item de Pacote Multi-Flat ainda pendente de pagamento -> Recalcula o PIX único do pacote!
      if (pkgCodeAlt && targetRes && !isReservationSettledInPackage(targetRes)) {
        const baseUrlPkg =
          db?.settings?.baseUrl ||
          (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
          'https://corpflats.com.br';
        const guestCountItem = Math.max(1, Number(targetRes.guestCount || targetRes.adults) || 1);
        const twinPrefItem = targetRes.twinBeds || targetRes.bedType === 'twin' ? 'solteiro' : 'casal';
        const comCafeItem =
          typeof targetRes.includeBreakfast === 'boolean'
            ? targetRes.includeBreakfast
            : typeof targetRes.hasBreakfast === 'boolean'
              ? targetRes.hasBreakfast
              : typeof targetRes.breakfastIncluded === 'boolean'
                ? targetRes.breakfastIncluded
                : targetRes.ratePlan === 'with_breakfast' || targetRes.ratePlan === 'com_cafe';
        const qItem = resolveAgentLivePricingQuote(db, novaEntrada, novaSaida, guestCountItem, twinPrefItem);
        const newItemTotal = comCafeItem ? qItem.totalComCafePix : qItem.totalSemCafePix;
        const oldItemTotal = Number(targetRes.totalAmount) || 0;
        const pkgBefore = computePackageSummary(db, pkgCodeAlt, { baseUrl: baseUrlPkg, computeCardAmountFromPix });
        const projectedPkgTotal = Math.max(
          0,
          Number((((pkgBefore?.totalAmount ?? oldItemTotal) - oldItemTotal) + newItemTotal).toFixed(2))
        );
        const projectedPkgCard = computeCardAmountFromPix(projectedPkgTotal);

        if (!confirmado) {
          const msgPkgSim =
            `Informe ao solicitante que o *${refNomeImovel}* (${refReservaCodigo}) do pacote *${pkgCodeAlt}* está disponível para o novo período de *${novaEntrada} a ${novaSaida}* (${novasDiarias} diária(s)). ` +
            `O valor deste flat passa de R$ ${oldItemTotal.toFixed(2)} para *R$ ${newItemTotal.toFixed(2)}*, e o novo total consolidado do pacote ficará em *R$ ${projectedPkgTotal.toFixed(2)}* no PIX único (ou R$ ${projectedPkgCard.toFixed(2)} no Cartão). ` +
            `Pergunte se ele confirma a alteração para você já atualizar o pacote e recalcular o PIX único.`;
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              package_code: pkgCodeAlt,
              reserva_id: refReservaCodigo,
              imovel: refNomeImovel,
              nova_data_checkin: novaEntrada,
              nova_data_checkout: novaSaida,
              novas_diarias: novasDiarias,
              valor_anterior_flat: oldItemTotal,
              novo_valor_flat: newItemTotal,
              novo_total_pacote_pix: projectedPkgTotal,
              novo_total_pacote_cartao: projectedPkgCard,
              moeda: 'BRL',
            },
            instrucao_para_ia: msgPkgSim,
            instrucao_resposta_ia: msgPkgSim,
          };
        }

        const cleaningFeeItem = comCafeItem ? 0 : qItem.taxaLimpezaSemCafe;
        const netRoomItem = Math.max(0, newItemTotal - cleaningFeeItem - qItem.adicionalTerceiroHospedeTotal - qItem.twinFee);
        const dailyRateItem = Math.round((netRoomItem / novasDiarias) * 100) / 100;
        const inDateItem = new Date(`${novaEntrada}T12:00:00Z`);
        const nightlyArrItem = comCafeItem ? qItem.comCafeNightlyRates : qItem.discountedNightlyRates;
        targetRes.checkinDate = novaEntrada;
        targetRes.checkoutDate = novaSaida;
        targetRes.nights = novasDiarias;
        targetRes.totalAmount = newItemTotal;
        targetRes.cardTotalAmount = computeCardAmountFromPix(newItemTotal);
        targetRes.dailyRate = dailyRateItem;
        targetRes.cleaningFee = cleaningFeeItem;
        targetRes.dailyRates = Array.from({ length: novasDiarias }, (_, i) => ({
          date: new Date(inDateItem.getTime() + i * 86400000).toISOString().slice(0, 10),
          rate: nightlyArrItem[i] ?? dailyRateItem,
          channel: targetRes.channel || 'whatsapp',
        }));
        targetRes.updatedAt = new Date().toISOString();

        const syncedPkg = await syncPackagePixAndPaymentLinks(db, pkgCodeAlt, {
          baseUrl: baseUrlPkg,
          createInterPixCob: globalThis.createInterPixCob,
          generateStaticPixPayload,
          computeCardAmountFromPix,
          saveDatabase: context.runtime?.saveDatabase,
          forceRegeneratePix: true,
        });
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }

        const updatedPending = syncedPkg?.pendingAmount ?? projectedPkgTotal;
        const updatedCard = syncedPkg?.cardPendingAmount ?? computeCardAmountFromPix(updatedPending);
        const updatedPix = syncedPkg?.pixCopiaECola || '';
        const pkgTokAlt = ensureRequesterPortalToken(db, pkgCodeAlt);
        const updatedPortal = syncedPkg?.packagePortalUrl || `${baseUrlPkg}/solicitante/${encodeURIComponent(pkgCodeAlt)}${pkgTokAlt ? `?t=${encodeURIComponent(pkgTokAlt)}` : ''}`;
        const msgPkgDone =
          `Confirme com cordialidade que o *${refNomeImovel}* (${refReservaCodigo}) no pacote *${pkgCodeAlt}* foi atualizado para *${novaEntrada} a ${novaSaida}* (${novasDiarias} diária(s))! ` +
          `O novo saldo consolidado do pacote (${syncedPkg?.activeFlatsCount || 1} flat(s)) foi recalculado para *R$ ${updatedPending.toFixed(2)}* no PIX único (ou R$ ${updatedCard.toFixed(2)} no Cartão). ` +
          (updatedPix ? `Envie o código PIX único recalculado (\`${updatedPix}\`) e o link do painel do pacote (${updatedPortal}).` : `Envie o link do painel do pacote (${updatedPortal}).`);

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            package_code: pkgCodeAlt,
            reserva_id: refReservaCodigo,
            imovel: refNomeImovel,
            nova_data_checkin: novaEntrada,
            nova_data_checkout: novaSaida,
            novas_diarias: novasDiarias,
            novo_valor_flat: newItemTotal,
            novo_total_pacote: syncedPkg?.totalAmount ?? projectedPkgTotal,
            valor_pendente_pacote: updatedPending,
            valor_cartao_pacote: updatedCard,
            pix_copia_e_cola: updatedPix,
            link_pagamento: updatedPortal,
          },
          instrucao_para_ia: msgPkgDone,
          instrucao_resposta_ia: msgPkgDone,
        };
      }

      const diariasAtuais = Math.max(1, diffDays(reserva.data_checkin, reserva.data_checkout));
      const diferencaDiarias = novasDiarias - diariasAtuais;
      const tarifaBaseDiaria = Number(reserva.valor_diaria || 237.0);
      const diferencaValor = Math.max(0, Number((diferencaDiarias * tarifaBaseDiaria).toFixed(2)));

      if (!confirmado) {
        const detalheValor =
          diferencaValor > 0
            ? `há um acréscimo de ${diferencaDiarias} diária(s) no valor total de R$ ${diferencaValor.toFixed(2)}`
            : 'não há cobrança adicional de diárias para essa alteração';
        const msg =
          `Informe ao hóspede que o ${reserva.nome_imovel} está disponível para o novo período de ${novaEntrada} a ${novaSaida} (${novasDiarias} diária(s)) e que ${detalheValor}. ` +
          `Pergunte se ele confirma a alteração para você efetivar a atualização no sistema.`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            nova_data_checkin: novaEntrada,
            nova_data_checkout: novaSaida,
            novas_diarias: novasDiarias,
            diferenca_diarias: diferencaDiarias,
            diferenca_valor: diferencaValor,
            moeda: 'BRL',
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      let pixChargeAlt = null;
      let expiraEmIsoAlt = '';
      let expiraEmHoraAlt = '';
      if (Array.isArray(db?.reservations)) {
        const targetRes = db.reservations.find((r) => matchesSessionReservation(r, reserva));
        if (targetRes) {
          const nowDateAlt = new Date();
          const nowIsoAlt = nowDateAlt.toISOString();
          const priorExtAlt =
            targetRes.pendingStayExtension?.isPreReservationHold &&
            targetRes.pendingStayExtension?.status === 'pending_payment'
              ? targetRes.pendingStayExtension
              : null;
          const origCheckinAlt = String(priorExtAlt?.oldCheckinDate || targetRes.checkinDate || reserva.data_checkin).slice(0, 10);
          const origCheckoutAlt = String(priorExtAlt?.oldCheckoutDate || targetRes.checkoutDate || reserva.data_checkout).slice(0, 10);
          const origDailyRatesAlt = priorExtAlt?.oldDailyRates
            ? priorExtAlt.oldDailyRates.map((d) => ({ ...d }))
            : Array.isArray(targetRes.dailyRates)
              ? targetRes.dailyRates.map((d) => ({ ...d }))
              : [];
          const origChargesAlt = priorExtAlt?.oldCharges
            ? priorExtAlt.oldCharges.map((c) => ({ ...c }))
            : Array.isArray(targetRes.charges)
              ? targetRes.charges.map((c) => ({ ...c }))
              : [];
          const origCleaningFeeAlt =
            priorExtAlt?.oldCleaningFee !== undefined ? Number(priorExtAlt.oldCleaningFee) || 0 : Number(targetRes.cleaningFee) || 0;
          const origTotalAlt =
            priorExtAlt?.oldTotalAmount !== undefined ? Number(priorExtAlt.oldTotalAmount) || 0 : Number(targetRes.totalAmount) || 0;
          const origPaidAltRaw =
            priorExtAlt?.oldPaidAmount !== undefined ? Number(priorExtAlt.oldPaidAmount) || 0 : Number(targetRes.paidAmount) || 0;
          const origPaymentStatusAlt = priorExtAlt?.oldPaymentStatus || targetRes.paymentStatus || 'pago_total';
          const origChannelAlt = priorExtAlt?.oldChannel || targetRes.channel || '';
          const isPaidOrOtaAlt =
            origPaidAltRaw > 0 ||
            ['pago_total', 'pago', 'paid'].includes(String(origPaymentStatusAlt).toLowerCase()) ||
            ['booking', 'airbnb', 'expedia', 'decolar', 'vrbo', 'ota'].includes(String(origChannelAlt).toLowerCase());
          const origPaidAlt = origPaidAltRaw > 0 ? origPaidAltRaw : (isPaidOrOtaAlt ? origTotalAlt : 0);

          targetRes.checkinDate = novaEntrada;
          targetRes.checkoutDate = novaSaida;
          targetRes.nights = novasDiarias;

          if (diferencaValor > 0) {
            pixChargeAlt = await generatePixChargeForService({
              amount: diferencaValor,
              description: `Alteração/Extensão de Estadia (+${Math.max(1, diferencaDiarias)} diária(s) até ${novaSaida}) - Reserva ${reserva.id}`,
              debtorName: targetRes?.guestName || context.hospede?.nome || 'Hospede CorpFlats',
              debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
              reservationCode: reserva.id,
              context,
            });

            const addedDatesAlt = [];
            for (let i = 0; i < novasDiarias; i++) {
              const dtStr = new Date(new Date(`${novaEntrada}T12:00:00Z`).getTime() + i * 86400000)
                .toISOString()
                .slice(0, 10);
              if (dtStr < origCheckinAlt || dtStr >= origCheckoutAlt) {
                addedDatesAlt.push(dtStr);
              }
            }
            const addedDailyRatesAlt = addedDatesAlt.map((dt) => ({
              date: dt,
              rate: tarifaBaseDiaria,
              channel: 'whatsapp',
            }));
            if (origDailyRatesAlt.length > 0) {
              const keptRates = origDailyRatesAlt.filter((d) => d && d.date >= novaEntrada && d.date < novaSaida);
              targetRes.dailyRates = [...keptRates, ...addedDailyRatesAlt].sort((a, b) =>
                String(a.date).localeCompare(String(b.date))
              );
            }

            const newTotalAlt = Number(((typeof targetRes.totalAmount === 'number' ? targetRes.totalAmount : origTotalAlt) + diferencaValor).toFixed(2));
            targetRes.totalAmount = newTotalAlt;
            targetRes.cardTotalAmount = resolveReservationCardPricing(targetRes, { db, totalAmount: newTotalAlt }).cardTotalAmount;
            targetRes.pixCopiaECola = pixChargeAlt.pixCopiaECola;
            targetRes.pixTxId = pixChargeAlt.txid;
            targetRes.pixChargedAmount = diferencaValor;
            if (origPaidAlt > 0 && origPaidAlt < newTotalAlt) {
              targetRes.paymentStatus = 'parcial';
            }

            const resolveHoldFn = globalThis.resolveStayExtensionHold;
            const holdInfoAlt =
              typeof resolveHoldFn === 'function'
                ? resolveHoldFn({ source: 'whatsapp_ai' }, addedDatesAlt[0] || origCheckoutAlt)
                : {
                    expiresAt: new Date(nowDateAlt.getTime() + 30 * 60 * 1000).toISOString(),
                    reminderAt: new Date(nowDateAlt.getTime() + 20 * 60 * 1000).toISOString(),
                    reminderLeadMinutes: 10,
                    reminderLeadLabel: '10 minutos',
                    sendExpirationReminder: true,
                    holdPreset: '30m',
                    holdDurationMinutes: 30,
                    holdDurationLabel: '30 minutos',
                  };
            expiraEmIsoAlt = holdInfoAlt.expiresAt;
            expiraEmHoraAlt = new Intl.DateTimeFormat('pt-BR', {
              timeZone: 'America/Sao_Paulo',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            }).format(new Date(holdInfoAlt.expiresAt));

            const hadSignedFnrhAlt = Boolean(
              targetRes.preCheckinCompleted ||
                targetRes.fnrhSignedAt ||
                targetRes.signatureDataUrl ||
                targetRes.fnrhSignature ||
                targetRes.checkinDone ||
                targetRes.actualCheckinAt
            );

            targetRes.oldCheckoutDateBeforeExtension = origCheckoutAlt;
            targetRes.pendingStayExtension = {
              isPreReservationHold: true,
              source: 'whatsapp_ai',
              txid: pixChargeAlt.txid,
              pixCopiaECola: pixChargeAlt.pixCopiaECola,
              paymentUrl: pixChargeAlt.paymentUrl,
              amount: Number((newTotalAlt - origPaidAlt).toFixed(2)),
              oldCheckinDate: origCheckinAlt,
              oldCheckoutDate: origCheckoutAlt,
              newCheckinDate: novaEntrada,
              newCheckoutDate: novaSaida,
              addedDates: addedDatesAlt,
              addedDailyRates: addedDailyRatesAlt,
              oldDailyRates: origDailyRatesAlt,
              oldCharges: origChargesAlt,
              oldCleaningFee: origCleaningFeeAlt,
              oldTotalAmount: origTotalAlt,
              oldPaidAmount: origPaidAlt,
              oldPaymentStatus: origPaymentStatusAlt,
              oldChannel: origChannelAlt,
              alreadyAppliedToReservation: true,
              requiresDeferredReSignature: hadSignedFnrhAlt,
              extraNights: Math.max(1, addedDatesAlt.length || diferencaDiarias),
              newTotalNights: novasDiarias,
              status: 'pending_payment',
              expiresAt: holdInfoAlt.expiresAt,
              reminderAt: holdInfoAlt.reminderAt,
              reminderLeadMinutes: holdInfoAlt.reminderLeadMinutes,
              reminderLeadLabel: holdInfoAlt.reminderLeadLabel,
              sendExpirationReminder: holdInfoAlt.sendExpirationReminder !== false,
              holdPreset: holdInfoAlt.holdPreset || '30m',
              holdDurationMinutes: holdInfoAlt.holdDurationMinutes || 30,
              holdDurationLabel: holdInfoAlt.holdDurationLabel || '30 minutos',
              requestedAt: nowIsoAlt,
            };

            if (Array.isArray(db?.cleaningRequests)) {
              for (const cr of db.cleaningRequests) {
                if (
                  cr &&
                  String(cr.flatNumber) === flatNumber &&
                  cr.requestDate === origCheckoutAlt &&
                  cr.status !== 'clean'
                ) {
                  if (cr.previousAdminNoteBeforeExtension === undefined) {
                    cr.previousAdminNoteBeforeExtension = cr.adminNote || null;
                  }
                  cr.originalRequestDateBeforeExtension = cr.originalRequestDateBeforeExtension || origCheckoutAlt;
                  cr.extensionHoldReservationId = targetRes.id;
                  cr.extensionHoldExpiresAt = holdInfoAlt.expiresAt;
                  cr.isExtendedStay = true;
                  cr.extendedUntil = novaSaida;
                  cr.adminNote = `⏳ Prorrogação em Pré-Reserva aguardando pagamento até ${expiraEmHoraAlt} (Não realizar limpeza de check-out por enquanto).`;
                }
              }
            }
          }

          targetRes.updatedAt = nowIsoAlt;
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }

          let additionalDailyRulerSentAlt = false;
          if (diferencaValor > 0) {
            const triggerFn = context.runtime?.triggerImmediateWhatsApp || globalThis.triggerImmediateWhatsApp;
            if (typeof triggerFn === 'function') {
              try {
                const histBeforeAlt = Array.isArray(db?.whatsappHistory) ? db.whatsappHistory.length : 0;
                await triggerFn(db, context.runtime?.saveDatabase, 'additional_daily_pending', targetRes);
                additionalDailyRulerSentAlt = (db?.whatsappHistory || []).slice(histBeforeAlt).some(
                  h => h && h.triggerEvent === 'additional_daily_pending' && h.status === 'sent'
                );
                if (additionalDailyRulerSentAlt) {
                  targetRes._additionalDailyRulerSentAt = new Date().toISOString();
                }
              } catch (trigErr) {
                console.warn('[alterar_datas_reserva] Erro ao disparar additional_daily_pending:', trigErr?.message || trigErr);
              }
            }
          }
        }
      }

      const qtdHospedesAlt = Number(reserva.quantidade_hospedes || 1);
      const canalLabelAlt = reserva.canal_reserva_nome || formatReservationChannelLabel(reserva.canal_reserva || 'whatsapp');
      const rulerAlreadySentAlt = Boolean(targetRes?._additionalDailyRulerSentAt && (Date.now() - new Date(targetRes._additionalDailyRulerSentAt).getTime()) < 30000);
      const msg =
        diferencaValor > 0
          ? (rulerAlreadySentAlt
              ? `A mensagem oficial da régua com os botões interativos de pagamento e o código PIX Copia e Cola já foi entregue automaticamente ao cliente. NÃO reenvie o código PIX nem o link novamente; responda apenas de forma breve caso necessário.`
              : `Confirme com cordialidade que as diárias extras da reserva ${reserva.id} no ${reserva.nome_imovel} (${novaEntrada} a ${novaSaida}, ${novasDiarias} diária(s)) já foram bloqueadas no mapa como *Pré-Reserva da Diária Extra* por *30 minutos*${expiraEmHoraAlt ? ` (até as *${expiraEmHoraAlt}*)` : ''}! ` +
                (pixChargeAlt ? `Envie o código PIX Copia e Cola (${pixChargeAlt.pixCopiaECola}) no valor de *R$ ${diferencaValor.toFixed(2)}* e o link do portal seguro (${pixChargeAlt.paymentUrl}). ` : '') +
                `Tranquilize o hóspede explicando que, caso não pague dentro do prazo, apenas a(s) diária(s) extra(s) expira(m) e sua reserva original segue 100% confirmada (Total de Hóspedes: *${qtdHospedesAlt}* • Canal: *${canalLabelAlt}*).`)
          : `Confirme com cordialidade que a reserva ${reserva.id} no ${reserva.nome_imovel} já foi atualizada no sistema para o novo período de ${novaEntrada} a ${novaSaida} (${novasDiarias} diária(s)), ` +
            `mantendo no resumo o Total de Hóspedes (*${qtdHospedesAlt}*) e o Canal da Reserva (*${canalLabelAlt}*).`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          nova_data_checkin: novaEntrada,
          nova_data_checkout: novaSaida,
          novas_diarias: novasDiarias,
          quantidade_hospedes: qtdHospedesAlt,
          canal_reserva: canalLabelAlt,
          diferenca_valor: diferencaValor,
          ...(pixChargeAlt
            ? {
                txid: pixChargeAlt.txid,
                pix_copia_e_cola: pixChargeAlt.pixCopiaECola,
                link_pagamento: pixChargeAlt.paymentUrl,
                pre_reserva_diaria_extra_expira_em: expiraEmIsoAlt,
              }
            : {}),
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Desconhecido',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar alterar_datas_reserva (${args.nova_data_checkin} a ${args.nova_data_checkout}): ${error.message}`,
        context,
      });

      const msg =
        'Peça desculpas ao hóspede informando que o sistema apresentou uma instabilidade ao gravar a mudança de datas, ' +
        'mas que você já acionou a gerência no WhatsApp para concluírem a alteração manualmente em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const estenderEstadiaTool = {
  name: 'estender_estadia',
  description:
    'Prorroga a estadia do hóspede até uma nova data de saída (nova_data_checkout). ' +
    'Reaproveita o cálculo oficial de extensão da reserva, gera a cobrança PIX das diárias extras se o flat atual estiver livre, ' +
    'e caso o flat atual tenha outra reserva futura entrando no período, prioriza manter o hóspede já hospedado e consulta o gestor no WhatsApp (5522998505276) para autorizar o remanejamento do próximo hóspede para o Flat da Vez.',
  allowedStates: ['IN_STAY_CONCIERGE', 'PRE_CHECKIN', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      nova_data_checkout: {
        type: 'STRING',
        description:
          'Nova data desejada de saída (check-out) no formato YYYY-MM-DD (ou expressão relativa informada pelo hóspede, como "amanhã"). Se o hóspede ainda não informou a data, passe string vazia "".',
      },
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE primeiro para consultar disponibilidade e informar o valor das diárias adicionais. ' +
          'Passe TRUE somente após o hóspede confirmar explicitamente na conversa.',
      },
    },
    required: ['nova_data_checkout', 'confirmacao_hospede'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma reserva ativa vinculada a este telefone e peça o código da reserva ou número do flat.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      const ocultarFinanceiroExt = Boolean(
        reserva.ocultar_financeiro ||
          (targetRes && evaluateReservationFinancialPrivacy(targetRes, context.telefone_remetente).ocultarFinanceiro)
      );
      if (ocultarFinanceiroExt) {
        const nomeSolicitanteExt =
          targetRes?.requesterInfo?.name ||
          targetRes?.requesterName ||
          targetRes?.companyName ||
          targetRes?.agencyName ||
          'o solicitante responsável pela reserva';
        const msgPrivExt =
          `Explique educadamente que, por se tratar de uma reserva vinculada a *${nomeSolicitanteExt}*, ` +
          `solicitações de prorrogação de estadia e diárias adicionais devem ser tratadas pelo solicitante responsável pela reserva (ou você pode acionar a gerência caso ele precise de apoio). ` +
          `NÃO informe valores de diárias ou totais na resposta.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PRIVACIDADE_FINANCEIRA_EXCLUSIVO_SOLICITANTE',
          dados: { ocultar_financeiro: true },
          instrucao_para_ia: msgPrivExt,
          instrucao_resposta_ia: msgPrivExt,
        };
      }

      const tarifaDiaria = Number(targetRes?.dailyRate || reserva.valor_diaria || 237.0);

      const dataCheckin = String(reserva.data_checkin || '').slice(0, 10);
      const dataCheckoutAtual = String(reserva.data_checkout || '').slice(0, 10);
      const todayIso = String(context?.data_hora_atual || getBrasiliaIsoAndDate().isoNow).slice(0, 10);
      const baseCheckoutRef = dataCheckoutAtual < todayIso ? todayIso : dataCheckoutAtual;
      const rawNovaSaida = String(args.nova_data_checkout || '').trim();
      const novaSaida =
        resolveNaturalDateInput(rawNovaSaida, context?.data_hora_atual, baseCheckoutRef) ||
        rawNovaSaida.slice(0, 10);
      const confirmado = Boolean(args.confirmacao_hospede ?? false);

      if (!novaSaida) {
        const msgAskDate =
          `Informe ao hóspede com simpatia que é totalmente possível prorrogar a estadia no *${reserva.nome_imovel}* (tarifa de R$ ${tarifaDiaria.toFixed(2)}/diária), mediante disponibilidade no mapa, ` +
          `e pergunte diretamente até qual data (ou por mais quantos dias) ele gostaria de ficar para você verificar agora mesmo.`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            imovel: reserva.nome_imovel,
            data_checkout_atual: dataCheckoutAtual,
            valor_diaria: tarifaDiaria,
          },
          instrucao_para_ia: msgAskDate,
          instrucao_resposta_ia: msgAskDate,
        };
      }

      const diariasExtras = diffDays(baseCheckoutRef, novaSaida);
      const novasDiariasTotais = Math.max(1, diffDays(dataCheckin, novaSaida));

      if (diariasExtras <= 0) {
        const msg =
          `Explique ao hóspede que a nova data de saída (${novaSaida || 'informada'}) precisa ser posterior à data de referência de saída (${baseCheckoutRef}).`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'NOVA_DATA_SAIDA_INVALIDA',
          dados: { data_checkout_atual: baseCheckoutRef, nova_data_checkout: novaSaida },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const valorAdicional = Number((diariasExtras * tarifaDiaria).toFixed(2));

      // Limpa eventuais propostas pendentes legadas que apontavam para a própria reserva como falso conflito
      if (Array.isArray(db?.pendingExtensionProposals) && targetRes) {
        for (const prop of db.pendingExtensionProposals) {
          if (
            prop &&
            (prop.status === 'pending' || prop.status === 'pending_manager') &&
            (String(prop.incomingReservationId) === String(targetRes.id) ||
              String(prop.currentReservationId) === String(prop.incomingReservationId))
          ) {
            prop.status = 'resolved_self_conflict';
          }
        }
      }

      // Verifica se há conflito no flat atual para o período de extensão (baseCheckoutRef até novaSaida)
      const nowExtMs = Date.now();
      const conflitoReserva = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => {
            if (!r) return false;
            const st = String(r.status || '').toLowerCase().trim();
            if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show', 'completed', 'concluida', 'checked_out'].includes(st) || r.checkoutCompleted || r.checkoutDone) return false;
            const expRaw = r.expiresAt || r.holdExpiresAt;
            if (st === 'pre_reserva' && expRaw) {
              const expMs = new Date(expRaw).getTime();
              if (!Number.isNaN(expMs) && expMs <= nowExtMs) return false;
            }
            if (matchesSessionReservation(r, reserva)) return false;
            const sameFlat =
              String(r.flatNumber || '') === flatNumber ||
              String(r.flatId || '') === String(reserva.imovel_id);
            if (!sameFlat) return false;
            const rIn = String(r.checkinDate || '').slice(0, 10);
            const rOut = String(r.checkoutDate || '').slice(0, 10);
            return baseCheckoutRef < rOut && novaSaida > rIn;
          })
        : null;

      // CENÁRIO B: Flat atual ocupado por reserva futura -> Prioriza manter o hóspede já hospedado e consulta o gestor no WhatsApp!
      if (conflitoReserva) {
        const incomingCheckin = String(conflitoReserva.checkinDate || dataCheckoutAtual).slice(0, 10);
        const incomingCheckout = String(conflitoReserva.checkoutDate || novaSaida).slice(0, 10);
        const flatDaVez = selectFairShareFlatHelper(db, incomingCheckin, incomingCheckout, flatNumber);
        const suggestedFlatNum = flatDaVez ? String(flatDaVez.number) : null;
        const proposalId = `EXT-${Date.now().toString(36).slice(-5).toUpperCase()}`;
        const hospedeNome = targetRes?.guestName || context.hospede?.nome || 'Hóspede';

        if (db) {
          if (!Array.isArray(db.pendingExtensionProposals)) db.pendingExtensionProposals = [];
          db.pendingExtensionProposals.unshift({
            id: proposalId,
            status: 'pending_manager',
            currentReservationId: targetRes?.id || reserva.id,
            currentReservationCode: reserva.id,
            guestName: hospedeNome,
            guestPhone: context.telefone_remetente,
            flatNumber,
            oldCheckoutDate: dataCheckoutAtual,
            newCheckoutDate: novaSaida,
            extraNights: diariasExtras,
            additionalAmount: valorAdicional,
            incomingReservationId: conflitoReserva.id,
            incomingReservationCode: conflitoReserva.code || `RES-${conflitoReserva.id}`,
            incomingGuestName: conflitoReserva.guestName || 'Próximo Hóspede',
            incomingCheckin,
            incomingCheckout,
            recommendedSwapFlat: suggestedFlatNum,
            createdAt: new Date().toISOString(),
          });
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const resumoGestor = [
          `🔄 *Solicitação de Prorrogação com Conflito de Mapa [${proposalId}]*`,
          `• *Hóspede atual (já hospedado):* ${hospedeNome} (*Flat ${flatNumber}*)`,
          `• *Deseja estender de:* ${dataCheckoutAtual} para *${novaSaida}* (+${diariasExtras} diária(s) = R$ ${valorAdicional.toFixed(2)})`,
          `• *Reserva futura no mesmo flat:* ${conflitoReserva.guestName || 'Hóspede'} (${incomingCheckin} a ${incomingCheckout})`,
          `• *Flat da Vez sugerido para remanejar a reserva futura:* ${suggestedFlatNum ? `Flat ${suggestedFlatNum}` : 'Nenhum flat livre no período'}`,
          ``,
          `Responda com o número da opção desejada:`,
          `*1* — Autorizar troca da reserva futura (${conflitoReserva.guestName || 'próximo hóspede'}) para o *Flat ${suggestedFlatNum || 'livre'}* e enviar PIX da prorrogação ao hóspede atual`,
          `*2* — Oferecer troca de quarto ao hóspede atual (${hospedeNome}) para o *Flat ${suggestedFlatNum || 'livre'}*`,
          `*3* — Recusar a prorrogação por indisponibilidade`,
        ].join('\n');

        await notifyAdminWhatsApp({
          nivel_urgencia: 'ALTA',
          categoria: 'CONFLITO_REGRA',
          hospede_nome: hospedeNome,
          telefone: context.telefone_remetente,
          imovel: reserva.nome_imovel,
          resumo: resumoGestor,
          context,
        });

        const msgAguardandoGestor =
          `Informe ao hóspede com muita simpatia que o valor das ${diariasExtras} diária(s) extra(s) até ${novaSaida} fica em *R$ ${valorAdicional.toFixed(2)}*, ` +
          `e que você acabou de acionar a gerência no WhatsApp para remanejar a programação do mapa e mantê-lo no mesmo *${reserva.nome_imovel}* sem precisar trocar de quarto. ` +
          `Diga que em instantes você já envia a confirmação e a chave PIX por aqui!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            proposta_id: proposalId,
            reserva_id: reserva.id,
            nova_data_checkout: novaSaida,
            diarias_extras: diariasExtras,
            valor_adicional: valorAdicional,
            aguardando_autorizacao_gestor: true,
            flat_sugerido_remanejamento: suggestedFlatNum,
          },
          instrucao_para_ia: msgAguardandoGestor,
          instrucao_resposta_ia: msgAguardandoGestor,
        };
      }

      // CENÁRIO A: Flat atual LIVRE!
      if (!confirmado) {
        const msgSim =
          `Informe ao hóspede que o *${reserva.nome_imovel}* está livre e disponível para prorrogar a estadia até *${novaSaida}* (+${diariasExtras} diária(s) extra(s))! ` +
          `O valor total das diárias adicionais é de *R$ ${valorAdicional.toFixed(2)}* (R$ ${tarifaDiaria.toFixed(2)}/diária). ` +
          `Pergunte se ele confirma a prorrogação para você já gerar o PIX e atualizar o mapa de reservas.`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            imovel: reserva.nome_imovel,
            data_checkout_atual: dataCheckoutAtual,
            nova_data_checkout: novaSaida,
            diarias_extras: diariasExtras,
            valor_adicional: valorAdicional,
            moeda: 'BRL',
          },
          instrucao_para_ia: msgSim,
          instrucao_resposta_ia: msgSim,
        };
      }

      // Hóspede confirmou a prorrogação no flat livre: gera PIX e registra a extensão em Pré-Reserva da Diária Extra (30 min)
      const pixCharge = await generatePixChargeForService({
        amount: valorAdicional,
        description: `Prorrogação de Estadia (+${diariasExtras} diária(s) até ${novaSaida}) - Reserva ${reserva.id}`,
        debtorName: targetRes?.guestName || context.hospede?.nome || 'Hospede CorpFlats',
        debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
        reservationCode: reserva.id,
        context,
      });

      const nowDateExt = new Date();
      const nowIsoExt = nowDateExt.toISOString();
      const resolveHoldFnExt = globalThis.resolveStayExtensionHold;
      const holdInfoExt =
        typeof resolveHoldFnExt === 'function'
          ? resolveHoldFnExt({ source: 'whatsapp_ai' }, dataCheckoutAtual)
          : {
              expiresAt: new Date(nowDateExt.getTime() + 30 * 60 * 1000).toISOString(),
              reminderAt: new Date(nowDateExt.getTime() + 20 * 60 * 1000).toISOString(),
              reminderLeadMinutes: 10,
              reminderLeadLabel: '10 minutos',
              sendExpirationReminder: true,
              holdPreset: '30m',
              holdDurationMinutes: 30,
              holdDurationLabel: '30 minutos',
            };
      const expiraEmHoraExt = new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(holdInfoExt.expiresAt));

      if (targetRes) {
        const priorExt =
          targetRes.pendingStayExtension?.isPreReservationHold &&
          targetRes.pendingStayExtension?.status === 'pending_payment'
            ? targetRes.pendingStayExtension
            : null;
        const origCheckinExt = String(priorExt?.oldCheckinDate || targetRes.checkinDate || reserva.data_checkin).slice(0, 10);
        const origCheckoutExt = String(priorExt?.oldCheckoutDate || dataCheckoutAtual).slice(0, 10);
        const origDailyRatesExt = priorExt?.oldDailyRates
          ? priorExt.oldDailyRates.map((d) => ({ ...d }))
          : Array.isArray(targetRes.dailyRates)
            ? targetRes.dailyRates.map((d) => ({ ...d }))
            : [];
        const origChargesExt = priorExt?.oldCharges
          ? priorExt.oldCharges.map((c) => ({ ...c }))
          : Array.isArray(targetRes.charges)
            ? targetRes.charges.map((c) => ({ ...c }))
            : [];
        const origCleaningFeeExt =
          priorExt?.oldCleaningFee !== undefined ? Number(priorExt.oldCleaningFee) || 0 : Number(targetRes.cleaningFee) || 0;
        const origTotalExt =
          priorExt?.oldTotalAmount !== undefined ? Number(priorExt.oldTotalAmount) || 0 : Number(targetRes.totalAmount) || 0;
        const origPaidExtRaw =
          priorExt?.oldPaidAmount !== undefined ? Number(priorExt.oldPaidAmount) || 0 : Number(targetRes.paidAmount) || 0;
        const origPaymentStatusExt = priorExt?.oldPaymentStatus || targetRes.paymentStatus || 'pago_total';
        const origChannelExt = priorExt?.oldChannel || targetRes.channel || '';
        const isPaidOrOtaExt =
          origPaidExtRaw > 0 ||
          ['pago_total', 'pago', 'paid'].includes(String(origPaymentStatusExt).toLowerCase()) ||
          ['booking', 'airbnb', 'expedia', 'decolar', 'vrbo', 'ota'].includes(String(origChannelExt).toLowerCase());
        const origPaidExt = origPaidExtRaw > 0 ? origPaidExtRaw : (isPaidOrOtaExt ? origTotalExt : 0);

        const addedDatesExt = [];
        const startExtMs = new Date(`${origCheckoutExt}T12:00:00Z`).getTime();
        const endExtMs = new Date(`${novaSaida}T12:00:00Z`).getTime();
        const totalExtDaysFromOrig = Math.max(1, Math.round((endExtMs - startExtMs) / 86400000));
        for (let i = 0; i < totalExtDaysFromOrig; i++) {
          addedDatesExt.push(new Date(startExtMs + i * 86400000).toISOString().slice(0, 10));
        }
        const addedDailyRatesExt = addedDatesExt.map((dt) => ({
          date: dt,
          rate: tarifaDiaria,
          channel: 'whatsapp',
        }));
        if (origDailyRatesExt.length > 0 && addedDailyRatesExt.length > 0) {
          targetRes.dailyRates = [...origDailyRatesExt, ...addedDailyRatesExt].sort((a, b) =>
            String(a.date).localeCompare(String(b.date))
          );
        }

        const hadSignedFnrhExt = Boolean(
          targetRes.preCheckinCompleted ||
            targetRes.fnrhSignedAt ||
            targetRes.signatureDataUrl ||
            targetRes.fnrhSignature ||
            targetRes.checkinDone ||
            targetRes.actualCheckinAt
        );

        targetRes.oldCheckoutDateBeforeExtension = origCheckoutExt;
        targetRes.checkoutDate = novaSaida;
        targetRes.nights = novasDiariasTotais;
        targetRes.totalAmount = Number(((Number(targetRes.totalAmount) || 0) + valorAdicional).toFixed(2));
        targetRes.cardTotalAmount = resolveReservationCardPricing(targetRes, { db, totalAmount: targetRes.totalAmount }).cardTotalAmount;
        targetRes.pixCopiaECola = pixCharge.pixCopiaECola;
        targetRes.pixTxId = pixCharge.txid;
        targetRes.pixChargedAmount = valorAdicional;
        if (origPaidExt > 0 && origPaidExt < targetRes.totalAmount) {
          targetRes.paymentStatus = 'parcial';
        }
        targetRes.pendingStayExtension = {
          isPreReservationHold: true,
          source: 'whatsapp_ai',
          txid: pixCharge.txid,
          pixCopiaECola: pixCharge.pixCopiaECola,
          paymentUrl: pixCharge.paymentUrl,
          amount: Number((targetRes.totalAmount - origPaidExt).toFixed(2)),
          oldCheckinDate: origCheckinExt,
          oldCheckoutDate: origCheckoutExt,
          newCheckoutDate: novaSaida,
          addedDates: addedDatesExt,
          addedDailyRates: addedDailyRatesExt,
          oldDailyRates: origDailyRatesExt,
          oldCharges: origChargesExt,
          oldCleaningFee: origCleaningFeeExt,
          oldTotalAmount: origTotalExt,
          oldPaidAmount: origPaidExt,
          oldPaymentStatus: origPaymentStatusExt,
          oldChannel: origChannelExt,
          alreadyAppliedToReservation: true,
          requiresDeferredReSignature: hadSignedFnrhExt,
          extraNights: addedDatesExt.length || diariasExtras,
          newTotalNights: novasDiariasTotais,
          status: 'pending_payment',
          expiresAt: holdInfoExt.expiresAt,
          reminderAt: holdInfoExt.reminderAt,
          reminderLeadMinutes: holdInfoExt.reminderLeadMinutes,
          reminderLeadLabel: holdInfoExt.reminderLeadLabel,
          sendExpirationReminder: holdInfoExt.sendExpirationReminder !== false,
          holdPreset: holdInfoExt.holdPreset || '30m',
          holdDurationMinutes: holdInfoExt.holdDurationMinutes || 30,
          holdDurationLabel: holdInfoExt.holdDurationLabel || '30 minutos',
          requestedAt: nowIsoExt,
        };
        targetRes.updatedAt = nowIsoExt;

        // Pausa/atualiza reversivelmente o card de limpeza de check-out que estava agendado para a data antiga
        if (Array.isArray(db?.cleaningRequests)) {
          for (const cr of db.cleaningRequests) {
            if (
              cr &&
              String(cr.flatNumber) === flatNumber &&
              cr.requestDate === origCheckoutExt &&
              cr.status !== 'clean'
            ) {
              if (cr.previousAdminNoteBeforeExtension === undefined) {
                cr.previousAdminNoteBeforeExtension = cr.adminNote || null;
              }
              cr.originalRequestDateBeforeExtension = cr.originalRequestDateBeforeExtension || origCheckoutExt;
              cr.extensionHoldReservationId = targetRes.id;
              cr.extensionHoldExpiresAt = holdInfoExt.expiresAt;
              cr.isExtendedStay = true;
              cr.extendedUntil = novaSaida;
              cr.adminNote = `⏳ Prorrogação em Pré-Reserva aguardando pagamento até ${expiraEmHoraExt} (Não realizar limpeza de check-out por enquanto).`;
            }
          }
        }

        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }

        const triggerFn = context.runtime?.triggerImmediateWhatsApp || globalThis.triggerImmediateWhatsApp;
        let additionalDailyRulerSentExt = false;
        if (typeof triggerFn === 'function') {
          try {
            const histBeforeExt = Array.isArray(db?.whatsappHistory) ? db.whatsappHistory.length : 0;
            await triggerFn(db, context.runtime?.saveDatabase, 'additional_daily_pending', targetRes);
            additionalDailyRulerSentExt = (db?.whatsappHistory || []).slice(histBeforeExt).some(
              h => h && h.triggerEvent === 'additional_daily_pending' && h.status === 'sent'
            );
            if (additionalDailyRulerSentExt) {
              targetRes._additionalDailyRulerSentAt = new Date().toISOString();
            }
          } catch (trigErr) {
            console.warn('[estender_estadia] Erro ao disparar additional_daily_pending:', trigErr?.message || trigErr);
          }
        }
      }

      const rulerAlreadySentExt = Boolean(targetRes?._additionalDailyRulerSentAt && (Date.now() - new Date(targetRes._additionalDailyRulerSentAt).getTime()) < 30000);
      const msgExec = rulerAlreadySentExt
        ? `A mensagem oficial da régua com os botões interativos de pagamento e o código PIX Copia e Cola já foi enviada automaticamente ao cliente. NÃO repita o código PIX nem o link novamente.`
        : `Confirme com entusiasmo que a prorrogação da estadia no *${reserva.nome_imovel}* até *${novaSaida}* (+${diariasExtras} diária(s)) já entrou como *Pré-Reserva da Diária Extra* garantida no mapa por *30 minutos* (até as *${expiraEmHoraExt}*)! ` +
          `Envie o código PIX Copia e Cola (${pixCharge.pixCopiaECola}) no valor de *R$ ${valorAdicional.toFixed(2)}* e o link do portal seguro (${pixCharge.paymentUrl}) onde o hóspede pode pagar via PIX ou Cartão de Crédito com baixa automática no sistema. ` +
          `Tranquilize-o informando que, caso não seja quitado dentro do prazo, apenas o período adicional expira e sua reserva original permanece 100% confirmada.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          nova_data_checkout: novaSaida,
          novas_diarias: novasDiariasTotais,
          diarias_extras: diariasExtras,
          diferenca_valor: valorAdicional,
          valor_adicional: valorAdicional,
          txid: pixCharge.txid,
          pix_copia_e_cola: pixCharge.pixCopiaECola,
          link_pagamento: pixCharge.paymentUrl,
          pre_reserva_diaria_extra_expira_em: holdInfoExt.expiresAt,
        },
        instrucao_para_ia: msgExec,
        instrucao_resposta_ia: msgExec,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar estender_estadia (${args.nova_data_checkout}): ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao hóspede informando uma instabilidade momentânea ao prorrogar a reserva e avise que a gerência já foi notificada no WhatsApp para concluir a extensão.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const solicitarLimpezaExtraTool = {
  name: 'solicitar_limpeza_extra',
  description:
    'Atende pedidos de governança durante a estadia: ' +
    '1) Para LIMPEZA_COMPLETA (limpeza durante a estadia + troca de roupa de cama e banho), cobra R$ 70,00: gera primeiro a cobrança PIX e só cria o card de limpeza após a confirmação do pagamento. ' +
    '2) Para entrega avulsa de toalha extra, travesseiro, papel higiênico ou sabonete (REPOSICAO_ITENS ou TROCA_TOALHAS_ENXOVAL), é cortesia (gratuito) e gera imediatamente um card de instrução deixando claro que é APENAS entrega do item para a camareira não limpar o flat por engano.',
  allowedStates: ['IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      tipo_solicitacao: {
        type: 'STRING',
        description:
          'Tipo de serviço: LIMPEZA_COMPLETA (limpeza do flat + troca completa de roupa de cama e banho por R$ 70,00), ' +
          'TROCA_TOALHAS_ENXOVAL (entrega cortesia de toalha extra ou travesseiro) ou REPOSICAO_ITENS (entrega cortesia de papel higiênico, sabonete, etc.).',
      },
      observacoes: {
        type: 'STRING',
        description: 'Itens específicos solicitados pelo hóspede (ex: "1 toalha extra e 2 papéis higiênicos", "1 travesseiro") ou horário de preferência.',
      },
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE na primeira chamada caso seja LIMPEZA_COMPLETA (para informar a taxa de R$ 70,00 que inclui limpeza + troca de cama e banho). ' +
          'Para entrega avulsa de toalha extra, travesseiro, papel higiênico ou sabonete (cortesia) ou após o hóspede confirmar a taxa de R$ 70,00, passe TRUE.',
      },
    },
    required: ['tipo_solicitacao', 'confirmacao_hospede'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma estadia ativa vinculada a este telefone e pergunte o número do flat.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const taxaLimpezaExtra = 70.0;
      const exigeTaxa = args.tipo_solicitacao === 'LIMPEZA_COMPLETA';
      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const todayStr = String(context.data_hora_atual || new Date().toISOString()).slice(0, 10);
      const protocolo = `GOV-${Date.now().toString(36).slice(-5).toUpperCase()}`;

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      // CASO 1: Limpeza durante a estadia (R$ 70,00 - inclui limpeza + troca de roupa de cama e banho)
      if (exigeTaxa) {
        if (!args.confirmacao_hospede) {
          const msg =
            `Informe ao hóspede que a limpeza durante a estadia para o ${reserva.nome_imovel} tem o valor de *R$ ${taxaLimpezaExtra.toFixed(2)}* e já inclui a limpeza completa do flat mais a troca de roupa de cama e banho. ` +
            `(Informe também que se ele precisar apenas de uma toalha extra, travesseiro, papel higiênico ou sabonete avulso, entregamos como cortesia!). ` +
            `Pergunte se ele confirma a limpeza completa de R$ ${taxaLimpezaExtra.toFixed(2)} para você gerar a cobrança PIX.`;
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              imovel: reserva.nome_imovel,
              tipo_solicitacao: args.tipo_solicitacao,
              valor_taxa: taxaLimpezaExtra,
              inclui: 'Limpeza completa do flat + troca de roupa de cama e banho',
              moeda: 'BRL',
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }

        // Hóspede confirmou a limpeza de R$ 70,00: gera a cobrança PIX primeiro e SÓ solicita a limpeza na governança após o pagamento!
        const pixCharge = await generatePixChargeForService({
          amount: taxaLimpezaExtra,
          description: `Limpeza durante estadia + Troca cama/banho - ${reserva.nome_imovel} (${reserva.id})`,
          debtorName: targetRes?.guestName || context.hospede?.nome || 'Hospede CorpFlats',
          debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
          reservationCode: reserva.id,
          context,
        });

        if (targetRes) {
          targetRes.pendingStayoverCleaning = {
            protocolo,
            txid: pixCharge.txid,
            pixCopiaECola: pixCharge.pixCopiaECola,
            amount: taxaLimpezaExtra,
            requestDate: todayStr,
            notes: args.observacoes || '',
            status: 'pending_payment',
            requestedAt: new Date().toISOString(),
          };
          targetRes.updatedAt = new Date().toISOString();
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const msg =
          `Envie ao hóspede o código PIX Copia e Cola (${pixCharge.pixCopiaECola}) no valor de *R$ ${taxaLimpezaExtra.toFixed(2)}* referente à limpeza durante a estadia (com troca de roupa de cama e banho) do *${reserva.nome_imovel}*. ` +
          `Explique claramente que a cobrança foi gerada e que, assim que o pagamento PIX for confirmado, o card de limpeza será enviado automaticamente para a camareira!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            protocolo,
            reserva_id: reserva.id,
            imovel: reserva.nome_imovel,
            tipo_solicitacao: args.tipo_solicitacao,
            valor_taxa: taxaLimpezaExtra,
            aguardando_pagamento_pix: true,
            card_gerado_apos_pagamento: true,
            txid: pixCharge.txid,
            pix_copia_e_cola: pixCharge.pixCopiaECola,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // CASO 2: Entrega de item avulso de cortesia (toalha extra, travesseiro, papel higiênico, sabonete)
      // Gera o card na governança deixando MUITO CLARO que é APENAS entrega do item para a camareira NÃO limpar o flat por engano!
      const descricaoItem = String(
        args.observacoes ||
          (args.tipo_solicitacao === 'TROCA_TOALHAS_ENXOVAL'
            ? 'Toalha extra / travesseiro'
            : 'Papel higiênico / sabonete')
      ).trim();
      const instrucaoCamareira = `⚠️ APENAS ENTREGA DE ITEM (NÃO LIMPAR O FLAT): Entregar [${descricaoItem}] no Flat ${flatNumber}.`;

      if (db) {
        if (!Array.isArray(db.cleaningRequests)) db.cleaningRequests = [];
        db.cleaningRequests.push({
          id: protocolo,
          protocolo,
          flatId: targetRes?.flatId || Number(flatNumber) || 1,
          flatNumber,
          reservationId: reserva.id,
          reservationCode: reserva.id,
          guestName: context.hospede?.nome || targetRes?.guestName || 'Hóspede',
          leavingGuest: '⚠️ SÓ ENTREGA DE ITEM (NÃO LIMPAR)',
          arrivingGuest: null,
          type: 'instruction',
          source: 'manual_instruction',
          isInstructionOnly: true,
          isPaidCleaning: false,
          instructionText: instrucaoCamareira,
          adminNote: instrucaoCamareira,
          notes: instrucaoCamareira,
          pendingObservation: instrucaoCamareira,
          fee: 0,
          requestDate: todayStr,
          status: 'dirty',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const msg =
        `Confirme com cordialidade que o pedido de *${descricaoItem}* para o *${reserva.nome_imovel}* já foi registrado como *cortesia (sem custo)* ` +
        `no quadro da governança (protocolo *${protocolo}*), com aviso expresso para a camareira realizar apenas a entrega do item solicitado.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          protocolo,
          reserva_id: reserva.id,
          imovel: reserva.nome_imovel,
          tipo_solicitacao: args.tipo_solicitacao,
          item_solicitado: descricaoItem,
          apenas_entrega_item: true,
          valor_taxa: 0,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'BAIXA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar solicitar_limpeza_extra: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que você já encaminhou o pedido diretamente para a equipe de governança atender o apartamento.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const abrirChamadoManutencaoTool = {
  name: 'abrir_chamado_manutencao',
  description:
    'Registra uma ocorrência de manutenção para o flat atual do hóspede e avisa imediatamente o gestor no WhatsApp com os 3 planos de ação prontos ' +
    '(1: Remanejar para o Flat da Vez + Abrir OS; 2: Apenas abrir a Ordem de Serviço; 3: Não fazer nada e o gestor assume) para execução imediata mediante resposta do gestor.',
  allowedStates: ['IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      categoria_item: {
        type: 'STRING',
        description:
          'Categoria do item: AR_CONDICIONADO, FECHADURA_ACESSO, CHUVEIRO_HIDRAULICA, ELETRICA_ILUMINACAO, WIFI_TV, ELETRODOMESTICOS ou OUTROS.',
      },
      descricao_problema: {
        type: 'STRING',
        description: 'Descrição clara do problema relatado pelo hóspede.',
      },
      urgencia: {
        type: 'STRING',
        description: 'Urgência: BAIXA, MEDIA ou CRITICA.',
      },
    },
    required: ['categoria_item', 'descricao_problema', 'urgencia'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Peça desculpas pelo transtorno e pergunte em qual número de flat o hóspede está acomodado para acionar a manutenção imediatamente.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();

      // Trava determinística (Lei 2 & Lei 3): durante falta de energia geral ativa no prédio,
      // bloqueia abertura de OS individual de falta de luz (salvo risco físico como fumaça/faísca/queimado).
      const powerStatus = db?.powerOutageState?.status || 'normal';
      const isBuildingPowerOutageActive =
        powerStatus === 'outage_active' || powerStatus === 'recovery_pending_debounce';
      if (isBuildingPowerOutageActive && String(args.categoria_item || '').toUpperCase() === 'ELETRICA_ILUMINACAO') {
        const descLower = String(args.descricao_problema || '').toLowerCase();
        const hasPhysicalElectricHazard =
          /fuma[çc]a|fogo|inc[êe]ndio|fa[íi]sca|queimad|queimando|choque|curto[- ]?circuito|explos[ãa]o|estouro|derret/.test(
            descLower
          );
        if (!hasPhysicalElectricHazard) {
          const sofiaPowerCtx = buildSofiaPowerOutageContext(db);
          const causaTexto = sofiaPowerCtx?.causa_temporal_campos
            ? 'a rede elétrica de Campos dos Goytacazes está passando por instabilidades devido ao temporal que atinge a cidade neste momento'
            : 'há uma falta de energia geral na rede externa da rua afetando todos os apartamentos do prédio';
          const msg =
            `NÃO abra chamado individual de manutenção nem diga que enviará técnico agora. ` +
            `Tranquilize o hóspede do Flat ${flatNumber} com empatia explicando que ${causaTexto} (não é um defeito isolado no flat dele). ` +
            `Explique claramente que os corredores, elevadores e a recepção do Edifício Soho continuam funcionando normalmente porque são atendidos pelo gerador de emergência do condomínio. ` +
            `Informe que já estamos acompanhando junto à concessionária e avisaremos aqui no WhatsApp assim que a energia for restabelecida.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'FALTA_ENERGIA_GERAL_ATIVA',
            dados: {
              flatNumber,
              faltaEnergiaGeralAtiva: true,
              causaTemporalCampos: Boolean(sofiaPowerCtx?.causa_temporal_campos),
              resumoClima: sofiaPowerCtx?.resumo_clima || null,
            },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      const protocoloOs = `OS-${Date.now().toString(36).slice(-5).toUpperCase()}`;
      const todayStr = String(context.data_hora_atual || new Date().toISOString()).slice(0, 10);
      const checkoutStr = String(reserva.data_checkout || todayStr).slice(0, 10);

      // Identifica o "Flat da Vez" (desocupado e limpo) para sugerir remanejamento imediato ao gestor
      const extractCandidateFlatNum = (cand) => {
        if (!cand) return '';
        if (typeof cand === 'string' || typeof cand === 'number') {
          const s = String(cand).trim();
          return s && s !== '[object Object]' ? s : '';
        }
        const s = String(
          cand.bestFlatNumber ||
          cand.recommendedFlat?.number ||
          cand.bestFlat?.number ||
          cand.number ||
          cand.flatNumber ||
          ''
        ).trim();
        return s && s !== '[object Object]' ? s : '';
      };

      let flatSugerido = null;
      if (typeof context.runtime?.selectFairShareFlat === 'function' && db) {
        try {
          const picked = context.runtime.selectFairShareFlat(db, todayStr, checkoutStr > todayStr ? checkoutStr : todayStr);
          const pickedNum = extractCandidateFlatNum(picked);
          if (pickedNum && pickedNum !== flatNumber) {
            flatSugerido = pickedNum;
          }
        } catch {}
      }
      if (!flatSugerido && Array.isArray(db?.flats)) {
        const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
        const candidate = db.flats.find((f) => {
          const fNum = String(f?.number || f?.id || '');
          if (!fNum || fNum === flatNumber || f.isActive === false || f.status === 'maintenance') return false;
          const hasConflict = reservations.some((r) => {
            if (!r || r.status === 'cancelada' || r.status === 'cancelled') return false;
            if (String(r.flatNumber || '') !== fNum) return false;
            const rIn = String(r.checkinDate || '').slice(0, 10);
            const rOut = String(r.checkoutDate || '').slice(0, 10);
            return todayStr < rOut && checkoutStr > rIn;
          });
          return !hasConflict;
        });
        if (candidate) {
          flatSugerido = String(candidate.number || candidate.id);
        }
      }

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      if (db) {
        if (!Array.isArray(db.serviceOrders)) db.serviceOrders = [];
        const resolvedFlatObj = Array.isArray(db.flats)
          ? db.flats.find((f) => String(f?.number) === String(flatNumber) || Number(f?.id) === Number(targetRes?.flatId))
          : null;
        const resolvedFlatId = resolvedFlatObj?.id || targetRes?.flatId || Number(flatNumber) || 1;
        const osToken = `so_${protocoloOs.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36).slice(-4)}`;
        const osTitle = `Manutenção (${args.categoria_item}) - Flat ${flatNumber}`;
        const nowCreatedIso = new Date().toISOString();

        db.serviceOrders.unshift({
          id: protocoloOs,
          code: protocoloOs,
          token: osToken,
          title: osTitle,
          flatId: resolvedFlatId,
          flatNumber: String(flatNumber),
          reservationId: reserva.id,
          guestName: context.hospede?.nome || targetRes?.guestName || 'Hóspede',
          guestPhone: context.telefone_remetente,
          category: args.categoria_item,
          description: args.descricao_problema,
          defaultInstructions: args.descricao_problema,
          instructionFormat: 'text',
          cleanFlatMode: 'always',
          maxSimultaneousFlats: 1,
          maxFlatsPerDay: 1,
          requirePhotos: false,
          priority: args.urgencia,
          status: 'pending_manager_approval',
          suggestedRelocationFlat: flatSugerido || null,
          flats: [
            {
              flatId: resolvedFlatId,
              flatNumber: String(flatNumber),
              instructions: args.descricao_problema,
              status: 'pending',
              startedAt: null,
              finishedAt: null,
              workerName: null,
              workerCpf: null,
              estimatedFinishAt: null,
              observations: null,
              photos: [],
              needsCleaning: null,
              wasCleanWhenStarted: null,
            },
          ],
          createdAt: nowCreatedIso,
        });

        if (!Array.isArray(db.pendingMaintenanceProposals)) {
          db.pendingMaintenanceProposals = [];
        }
        db.pendingMaintenanceProposals.unshift({
          id: `maint_${Date.now()}`,
          protocoloOs,
          status: 'pending_manager',
          reservationId: targetRes?.id || reserva.id,
          reservationCode: reserva.id,
          guestName: context.hospede?.nome || targetRes?.guestName || 'Hóspede',
          guestPhone: context.telefone_remetente,
          flatId: resolvedFlatId,
          flatNumber: String(flatNumber),
          currentFlatNumber: String(flatNumber),
          suggestedFlatNumber: flatSugerido || null,
          recommendedFlatNumber: flatSugerido || null,
          category: args.categoria_item,
          description: args.descricao_problema,
          urgency: args.urgencia || 'MEDIA',
          checkinDate: reserva.data_checkin,
          checkoutDate: reserva.data_checkout,
          createdAt: nowCreatedIso,
        });

        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const plano1Texto = flatSugerido
        ? `1️⃣ *Remanejar para o Flat da Vez (Flat ${flatSugerido})* + Abrir OS no Flat ${flatNumber}`
        : `1️⃣ *Remanejar hóspede* (informe o nº do flat desejado) + Abrir OS no Flat ${flatNumber}`;
      const plano2Texto = `2️⃣ *Apenas abrir a Ordem de Serviço (OS)* para manutenção no Flat ${flatNumber} (sem remanejar)`;
      const plano3Texto = `3️⃣ *Não fazer nada no sistema* (deixar que você assume o atendimento diretamente)`;

      const resumoPlanos = [
        `[${protocoloOs}] ${args.categoria_item}: ${args.descricao_problema}`,
        ``,
        `📋 *PLANOS DE AÇÃO PRONTOS (Responda 1, 2 ou 3 neste WhatsApp para a Sofia executar):*`,
        plano1Texto,
        plano2Texto,
        plano3Texto,
      ].join('\n');

      await notifyAdminWhatsApp({
        nivel_urgencia: args.urgencia || 'MEDIA',
        categoria: 'MANUTENCAO',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        imovel: reserva.nome_imovel,
        resumo: resumoPlanos,
        context,
      });

      const msg =
        `Peça desculpas pelo inconveniente com muita empatia, informe ao hóspede que a ocorrência *${protocoloOs}* ` +
        `no *${reserva.nome_imovel}* (${args.categoria_item}) já foi enviada com prioridade diretamente para o WhatsApp da gerência ` +
        `com o plano de atendimento/manutenção pronto e que em instantes daremos o retorno imediato para solucionar.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          protocolo_os: protocoloOs,
          imovel: reserva.nome_imovel,
          categoria_item: args.categoria_item,
          urgencia: args.urgencia,
          flat_sugerido_remanejamento: flatSugerido,
          planos_enviados_ao_gestor: [plano1Texto, plano2Texto, plano3Texto],
          administrador_notificado: true,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'CRITICA',
        categoria: 'MANUTENCAO',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha ao gravar OS (${args.categoria_item} - ${args.descricao_problema}): ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que você acabou de disparar um alerta direto para o WhatsApp da gerência e manutenção para atenderem o flat imediatamente.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const gerenciarNotaFiscalNfseTool = {
  name: 'gerenciar_nota_fiscal_nfse',
  description:
    'Conferência, edição e emissão de NFS-e da reserva ativa, ou envio de Recibo/Comprovante (acao=SOLICITAR_RECIBO_COMPROVANTE).',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      acao: {
        type: 'STRING',
        description: 'CONSULTAR_OU_INICIAR_CONFERENCIA | ATUALIZAR_DADOS_NOTA | CONFIRMAR_DADOS_NOTA | CANCELAR_CONFERENCIA | SOLICITAR_RECIBO_COMPROVANTE.',
      },
      tomador_nome: { type: 'STRING', description: 'Nome ou Razão Social do tomador.' },
      tomador_cpf_cnpj: { type: 'STRING', description: 'CPF ou CNPJ do tomador.' },
      tomador_email: { type: 'STRING', description: 'E-mail para envio da NFS-e.' },
      tomador_endereco: { type: 'STRING', description: 'Endereço do tomador.' },
      hospedes_na_descricao: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Nomes dos hóspedes na descrição.' },
      observacao_adicional_descricao: { type: 'STRING', description: 'Observação extra na discriminação.' },
      descricao_servico_completa: { type: 'STRING', description: 'Descrição completa personalizada.' },
      novo_valor_solicitado: { type: 'NUMBER', description: 'Apenas se pedir alteração de valor (R$) da NF.' },
    },
    required: ['acao'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma reserva ativa vinculada a este telefone para emissão de Nota Fiscal e peça o código da reserva ou CPF do titular.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const conv = context.runtime?.conversation;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      // TRAVA DE PRIVACIDADE FINANCEIRA: Hóspede não-solicitante ou acompanhante não pode ver valores, recibo ou emitir NFS-e!
      const ocultarFinanceiro = Boolean(
        reserva.ocultar_financeiro ||
          (targetRes && evaluateReservationFinancialPrivacy(targetRes, context.telefone_remetente).ocultarFinanceiro)
      );
      if (ocultarFinanceiro) {
        const nomeSolicitante =
          targetRes?.requesterInfo?.name ||
          targetRes?.requesterName ||
          targetRes?.companyName ||
          targetRes?.agencyName ||
          'o solicitante responsável pela reserva';
        const msgPriv =
          `Explique com muita cordialidade e educação que, como esta reserva foi realizada por *${nomeSolicitante}*, ` +
          `por política de privacidade financeira e conformidade fiscal, o comprovante de pagamento (recibo) e a Nota Fiscal Eletrônica (NFS-e) pertencem exclusivamente ao solicitante responsável pela reserva. ` +
          `Oriente o hóspede a solicitar o documento diretamente ao solicitante ou empresa responsável, sem mencionar valores financeiros na resposta.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PRIVACIDADE_FINANCEIRA_EXCLUSIVO_SOLICITANTE',
          dados: {
            reserva_id: reserva.id,
            ocultar_financeiro: true,
          },
          instrucao_para_ia: msgPriv,
          instrucao_resposta_ia: msgPriv,
        };
      }

      const baseUrl =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
        'https://corpflats.com.br';
      const pkgCode = String(
        targetRes?.packageCode || targetRes?.packageId || reserva?.pacote_multi_flat?.package_code || ''
      )
        .trim()
        .toUpperCase();
      const pkgSummary =
        pkgCode && db
          ? computePackageSummary(db, pkgCode, { baseUrl, computeCardAmountFromPix })
          : null;
      const isPackageConsolidated = Boolean(pkgSummary && pkgSummary.activeFlatsCount > 0);

      if (args.acao === 'SOLICITAR_RECIBO_COMPROVANTE') {
        const fallbackPkgTok = isPackageConsolidated && db ? ensureRequesterPortalToken(db, pkgCode) : '';
        const linkComprovante = isPackageConsolidated
          ? (pkgSummary.packagePortalUrl || `${baseUrl}/solicitante/${encodeURIComponent(pkgCode)}${fallbackPkgTok ? `?t=${encodeURIComponent(fallbackPkgTok)}` : ''}`)
          : `${baseUrl}/minha-reserva/${reserva.id}`;
        const labelAlvo = isPackageConsolidated
          ? `do pacote *${pkgCode}* (${pkgSummary.activeFlatsCount} flat(s))`
          : `da estadia no ${reserva.nome_imovel}`;
        const msg =
          `Envie ao solicitante/hóspede o link oficial do Portal (${linkComprovante}) onde ele pode visualizar e baixar imediatamente o *Comprovante de Pagamento / Reserva* oficial ${labelAlvo}. ` +
          `Pergunte também se ele deseja agendar a emissão da Nota Fiscal de Serviço Eletrônica (NFS-e)${isPackageConsolidated ? ' consolidada do pacote' : ''}.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            ...(isPackageConsolidated ? { package_code: pkgCode } : {}),
            link_comprovante_pagamento: linkComprovante,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (args.acao === 'CANCELAR_CONFERENCIA') {
        if (conv?.fiscalConferenceState) {
          conv.fiscalConferenceState.status = 'cancelled';
        }
        const msg =
          'Confirme ao hóspede que a solicitação de emissão da nota fiscal foi cancelada e que você segue à disposição caso ele precise futuramente.';
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: { reserva_id: reserva.id, status_nfse: 'CANCELADA_PELO_HOSPEDE' },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const existingState = conv?.fiscalConferenceState || targetRes?.confirmedFiscalData || {};
      const titularPadrao =
        existingState.tomadorNome ||
        (isPackageConsolidated
          ? pkgSummary.requesterName || targetRes?.companyName || targetRes?.requesterName
          : null) ||
        targetRes?.companyName ||
        targetRes?.requesterInfo?.name ||
        targetRes?.requesterName ||
        targetRes?.guestName ||
        context.hospede?.nome ||
        'Hóspede';
      const docPadrao =
        existingState.tomadorCpfCnpj ||
        (isPackageConsolidated ? pkgSummary.requesterDocument : '') ||
        targetRes?.companyCnpj ||
        targetRes?.agencyCnpj ||
        targetRes?.requesterInfo?.cpf ||
        targetRes?.guestDocument ||
        targetRes?.guestCpf ||
        'Não informado';
      const emailPadrao =
        existingState.tomadorEmail ||
        (isPackageConsolidated ? pkgSummary.requesterEmail : '') ||
        targetRes?.requesterInfo?.email ||
        targetRes?.requesterEmail ||
        targetRes?.guestEmail ||
        'Não informado';
      const pkgActiveListForVal = isPackageConsolidated && db
        ? getPackageReservations(db, pkgCode).filter((r) => isPackageItemActive(r) && !r.isRoomMoveHistoricalSegment)
        : [];
      const pkgFiscalSumVal = pkgActiveListForVal.length > 0
        ? Math.round(pkgActiveListForVal.reduce((acc, r) => acc + resolveReservationFiscalValue(r, { db, respectManagerApproved: false }), 0) * 100) / 100
        : Number(pkgSummary?.paidAmount > Number(pkgSummary?.totalAmount || 0) ? pkgSummary.paidAmount : (pkgSummary?.totalAmount || 0));
      const singleFiscalVal = targetRes
        ? resolveReservationFiscalValue(targetRes, { db, respectManagerApproved: false })
        : 0;
      const hasApprovedCustomFiscalVal = Boolean(existingState.managerApprovedValue && Number(existingState.valorServico) > 0);
      const valorOriginal = Number(
        hasApprovedCustomFiscalVal
          ? existingState.valorServico
          : (isPackageConsolidated
              ? pkgFiscalSumVal || pkgSummary?.totalAmount || existingState.valorOriginal || 237.0
              : singleFiscalVal ||
                  existingState.valorOriginal ||
                  existingState.valorServico ||
                  targetRes?.totalAmount ||
                  237.0)
      );

      if (
        typeof args.novo_valor_solicitado === 'number' &&
        Math.abs(args.novo_valor_solicitado - valorOriginal) > 0.01
      ) {
        await notifyAdminWhatsApp({
          nivel_urgencia: 'MEDIA',
          categoria: 'FINANCEIRO',
          hospede_nome: titularPadrao,
          telefone: context.telefone_remetente,
          imovel: isPackageConsolidated ? `Pacote ${pkgCode}` : reserva.nome_imovel,
          resumo: `Solicitante pediu alteração do valor da NFS-e de R$ ${valorOriginal.toFixed(2)} para R$ ${args.novo_valor_solicitado.toFixed(2)} (${isPackageConsolidated ? pkgCode : reserva.id}).`,
          context,
        });

        const msg =
          `Explique com cordialidade que, por conformidade contábil e segurança fiscal, qualquer alteração no valor original da hospedagem ` +
          `(de R$ ${valorOriginal.toFixed(2)} para R$ ${args.novo_valor_solicitado.toFixed(2)}) exige autorização da gerência. ` +
          `Avise que você já enviou um alerta automático para o WhatsApp do gestor aprovar a alteração.`;

        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'ALTERACAO_VALOR_REQUER_APROVACAO_GESTOR',
          dados: {
            valor_original: valorOriginal,
            novo_valor_solicitado: args.novo_valor_solicitado,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const defaultPkgGuests = isPackageConsolidated
        ? Array.from(
            new Set(
              pkgSummary.items
                .filter((it) => it.isActive)
                .flatMap((it) => [it.guestName, it.guest2Name])
                .map((n) => String(n || '').trim())
                .filter((n) => n && !isPlaceholderGuestName(n))
            )
          )
        : [];
      const listaHospedes =
        Array.isArray(args.hospedes_na_descricao) && args.hospedes_na_descricao.length > 0
          ? args.hospedes_na_descricao
          : existingState.hospedesLista ||
            (defaultPkgGuests.length > 0
              ? defaultPkgGuests
              : [targetRes?.guestName || context.hospede?.nome || titularPadrao]);

      const shouldRebuildDesc =
        Array.isArray(args.hospedes_na_descricao) ||
        Boolean(args.observacao_adicional_descricao) ||
        !existingState.descricaoServico ||
        (isPackageConsolidated && !existingState.isPackageConsolidated);

      const novaDescricao =
        args.descricao_servico_completa ||
        (shouldRebuildDesc
          ? isPackageConsolidated
            ? buildConsolidatedPackageStayDescription({
                packageCode: pkgCode,
                items: pkgSummary.items,
                guestNamesOverride: Array.isArray(args.hospedes_na_descricao) ? args.hospedes_na_descricao : null,
                extraNotes: args.observacao_adicional_descricao,
              })
            : buildStandardStayDescription({
                guestNames: listaHospedes,
                flatNumber,
                checkinDate: reserva.data_checkin,
                checkoutDate: reserva.data_checkout,
                extraNotes: args.observacao_adicional_descricao,
              })
          : existingState.descricaoServico);

      const rawCpfCnpjInput = args.tomador_cpf_cnpj
        ? String(args.tomador_cpf_cnpj).trim()
        : '';
      const cleanDocDigits = rawCpfCnpjInput.replace(/\D+/g, '');
      const tipoTomadorDoc =
        cleanDocDigits.length === 14
          ? 'CNPJ'
          : cleanDocDigits.length === 11
          ? 'CPF'
          : String(docPadrao).replace(/\D+/g, '').length === 14
          ? 'CNPJ'
          : 'CPF';

      const updatedState = {
        ...existingState,
        status: 'scheduled_for_checkout',
        reservationId: targetRes?.id || reserva.id,
        reservationCode: reserva.id,
        ...(isPackageConsolidated
          ? {
              packageCode: pkgCode,
              isPackageConsolidated: true,
              consolidatePackage: true,
              activeFlatsCount: pkgSummary.activeFlatsCount,
            }
          : {}),
        flatNumber,
        tomadorNome: args.tomador_nome || existingState.tomadorNome || titularPadrao,
        tomadorCpfCnpj: rawCpfCnpjInput || docPadrao,
        tipoDocumentoTomador: tipoTomadorDoc,
        tomadorEmail: args.tomador_email || emailPadrao,
        tomadorEndereco:
          args.tomador_endereco ||
          existingState.tomadorEndereco ||
          targetRes?.requesterInfo?.address ||
          targetRes?.guestAddress ||
          'Endereço cadastrado',
        hospedesLista: listaHospedes,
        descricaoServico: novaDescricao,
        valorOriginal,
        valorServico: valorOriginal,
        updatedAt: new Date().toISOString(),
      };

      if (conv) {
        conv.fiscalConferenceState = updatedState;
      }
      if (isPackageConsolidated && db) {
        const pkgItemsAll = getPackageReservations(db, pkgCode).filter((r) => isPackageItemActive(r));
        for (const rItem of pkgItemsAll) {
          rItem.confirmedFiscalData = { ...updatedState };
          rItem.consolidatePackageInvoice = true;
          rItem.autoEmitInvoice = true;
        }
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      } else if (targetRes) {
        targetRes.confirmedFiscalData = { ...updatedState };
        targetRes.autoEmitInvoice = true;
        if (Array.isArray(db?.guests) && targetRes.guestId) {
          const gRec = db.guests.find((g) => g && Number(g.id) === Number(targetRes.guestId));
          if (gRec) gRec.autoEmitInvoice = true;
        }
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const refFiscalLabel = isPackageConsolidated
        ? `consolidada do pacote *${pkgCode}* (${pkgSummary.activeFlatsCount} flat(s))`
        : `da reserva *${reserva.id}*`;

      const hasValidDocInState = /^\d{11}$|^\d{14}$/.test(String(updatedState.tomadorCpfCnpj || '').replace(/\D+/g, ''));

      if (args.acao === 'CONFIRMAR_DADOS_NOTA') {
        const msg =
          `Confirme com entusiasmo que os dados da Nota Fiscal (NFS-e) ${refFiscalLabel} foram validados e que a emissão automática no check-out já está ativada ` +
          `(Tomador: ${updatedState.tomadorNome} | ${updatedState.tipoDocumentoTomador}: ${updatedState.tomadorCpfCnpj} | Valor Total: R$ ${valorOriginal.toFixed(2)}). ` +
          `A nota será emitida e enviada automaticamente no WhatsApp e por e-mail assim que o check-out for realizado.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: updatedState,
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const msg = hasValidDocInState
        ? `Confirme imediatamente ao solicitante/hóspede que a *emissão automática da Nota Fiscal (NFS-e) no check-out já foi ativada* para ${refFiscalLabel} e que o PDF será enviado automaticamente assim que o check-out for realizado.\n` +
          `Mostre também os dados cadastrados para conferência:\n` +
          `• *Tomador:* ${updatedState.tomadorNome}\n` +
          `• *CPF/CNPJ:* ${updatedState.tomadorCpfCnpj}\n` +
          `• *Endereço:* ${updatedState.tomadorEndereco}\n` +
          `• *E-mail:* ${updatedState.tomadorEmail}\n` +
          `• *Valor Previsto:* R$ ${valorOriginal.toFixed(2)}\n` +
          `Diga que se estiver tudo certinho ele não precisa fazer nada, mas se quiser trocar entre CPF e CNPJ ou ajustar algum dado, basta avisar por aqui.`
        : `Confirme ao solicitante/hóspede que a *emissão automática da Nota Fiscal (NFS-e) no check-out já foi ativada* para ${refFiscalLabel}, mas explique educadamente que ainda falta o *CPF* (ou *CNPJ* da empresa) no cadastro. Peça para ele informar o CPF ou CNPJ desejado para já deixarmos salvo e garantir o envio automático no check-out.`;

      return {
        status: hasValidDocInState ? 'SUCESSO_EXECUTADO' : 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
        dados: updatedState,
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'FINANCEIRO',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar gerenciar_nota_fiscal_nfse: ${error.message}`,
        context,
      });
      const msg =
        'Peça desculpas ao hóspede informando que o módulo fiscal apresentou uma instabilidade rápida e que a gerência já foi notificada para processar a nota fiscal.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const notificarAdministradorTool = {
  name: 'notificar_administrador',
  description:
    'Envia um alerta imediato para o WhatsApp pessoal do proprietário/administrador. Deve ser acionada quando: ' +
    '1) O hóspede relatar problemas graves de manutenção (falta de água, luz, ar-condicionado quebrado, fechadura falhando); ' +
    '2) O hóspede pedir uma exceção comercial ou desconto que o sistema bloqueou e ele insistir; ' +
    '3) O hóspede demonstrar irritação ou solicitar atendente humano.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      nivel_urgencia: {
        type: 'STRING',
        description: 'Nível de gravidade da situação: BAIXA, MEDIA ou CRITICA.',
      },
      categoria: {
        type: 'STRING',
        description:
          'Categoria do alerta: MANUTENCAO, EXCECAO_COMERCIAL, FINANCEIRO, CONFLITO_REGRA ou SOLICITACAO_HUMANO.',
      },
      resumo_ocorrencia: {
        type: 'STRING',
        description:
          'Resumo claro e direto do que o hóspede pediu, o que o sistema respondeu e por que precisa de intervenção humana.',
      },
    },
    required: ['nivel_urgencia', 'categoria', 'resumo_ocorrencia'],
  },
  async execute(args, context) {
    try {
      const hospedeNome =
        context.hospede?.nome || context.dados_hospede?.nome || 'Hóspede / Lead';
      const imovelNome =
        context.reserva_ativa?.nome_imovel || context.reserva_atual?.nome_imovel;

      const notifyResult = await notifyAdminWhatsApp({
        nivel_urgencia: args.nivel_urgencia || 'MEDIA',
        categoria: args.categoria || 'CONFLITO_REGRA',
        hospede_nome: hospedeNome,
        telefone: context.telefone_remetente,
        imovel: imovelNome,
        resumo: args.resumo_ocorrencia,
        context,
      });

      const shouldPauseAi =
        args.nivel_urgencia === 'CRITICA' || args.categoria === 'SOLICITACAO_HUMANO';

      if (shouldPauseAi && context.runtime?.conversation) {
        context.runtime.conversation.aiPaused = true;
        context.runtime.conversation.pausar_ia = true;
        context.runtime.conversation.aiPausedUntil = new Date(
          Date.now() + 60 * 60 * 1000
        ).toISOString();
        context.runtime.conversation.aiPausedReason = `admin_notified_${args.categoria}`;
        if (typeof context.runtime.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const msg =
        'Avise ao hóspede de forma tranquila e prestativa que você acabou de enviar uma mensagem direta no WhatsApp da gerência ' +
        'explicando a situação dele e que em breve um responsável assumirá a conversa ou dará o retorno.';

      return {
        status: 'ADMINISTRADOR_NOTIFICADO',
        dados: {
          notificado: true,
          admin_phone: notifyResult.adminPhone,
          pausar_ia: shouldPauseAi,
          nivel_urgencia: args.nivel_urgencia,
          categoria: args.categoria,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      const msg =
        'Informe ao hóspede com cordialidade que sua solicitação foi encaminhada com prioridade para a equipe da recepção/gerência e que logo darão retorno.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const resolverProblemaCartaoNfcTool = {
  name: 'resolver_problema_cartao_nfc',
  description:
    'Contingências de acesso/Cartão NFC (nunca senha de porta): CARTAO_TRANCADO_DENTRO, PERDA_CARTAO (taxa R$ 15 em 2 etapas) ou PORTA_NAO_ABRE (1º regravar na recepção; 2º escalar urgência).',
  allowedStates: ['IN_STAY_CONCIERGE', 'PRE_CHECKIN'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      tipo_ocorrencia: { type: 'STRING', description: 'CARTAO_TRANCADO_DENTRO | PERDA_CARTAO | PORTA_NAO_ABRE.' },
      ja_regravou_na_recepcao: { type: 'BOOLEAN', description: 'PORTA_NAO_ABRE: false primeiro; true se já regravou na recepção.' },
      confirmacao_taxa_segunda_via: { type: 'BOOLEAN', description: 'PERDA_CARTAO: false para informar taxa R$15; true após concordância para gerar PIX.' },
      pagamento_confirmado_manual: { type: 'BOOLEAN', description: 'Opcional: true se PIX de R$15 já foi confirmado.' },
    },
    required: ['tipo_ocorrencia'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma estadia ativa vinculada a este número de telefone e pergunte o número do flat e nome do titular.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;
      const hospedeNome = targetRes?.guestName || context.hospede?.nome || 'Hóspede';
      const tipo = String(args.tipo_ocorrencia || '').toUpperCase().trim();

      // CASO A: Trancou o cartão dentro do flat
      if (tipo === 'CARTAO_TRANCADO_DENTRO') {
        const subject = `Autorização de abertura / Empréstimo de cartão reserva - Flat ${flatNumber}`;
        const bodyText = `Olá, equipe da Recepção Soho Residence!\n\nAutorizamos por gentileza emprestar o cartão de acesso reserva (ou realizar a abertura de apoio) do Flat ${flatNumber} para o(a) hóspede titular ${hospedeNome}, que acabou trancando o cartão NFC dentro do apartamento.\n\nAtenciosamente,\nAdministração CorpFlats`;

        const emailRec = await sendReceptionEmailHelper({
          db,
          context,
          reservationId: reserva.id,
          flatNumber,
          guestName: hospedeNome,
          subject,
          bodyText,
          trigger: 'nfc_card_locked_inside',
        });

        const msg =
          `Tranquilize o hóspede imediatamente dizendo que você acabou de enviar um e-mail oficial para a recepção do edifício (soho@promenade.com.br) ` +
          `autorizando o empréstimo do cartão reserva para abrir o *Flat ${flatNumber}*. Oriente-o a se dirigir à portaria 24h agora mesmo!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            flat_number: flatNumber,
            tipo_ocorrencia: 'CARTAO_TRANCADO_DENTRO',
            email_recepcao_enviado: true,
            destinatario: emailRec.recipient,
            assunto: subject,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      // CASO B: Perdeu o cartão NFC -> Taxa de R$ 15,00 + E-mail descontando no condomínio do flat 212 após pagamento
      if (tipo === 'PERDA_CARTAO') {
        const taxaCartao = 15.0;
        const confirmouTaxa = Boolean(args.confirmacao_taxa_segunda_via ?? false);
        const jaPago = Boolean(args.pagamento_confirmado_manual ?? false);

        if (!confirmouTaxa && !jaPago) {
          const msgSim =
            `Informe ao hóspede com cordialidade que para emissão de uma nova via do Cartão NFC de acesso ao *Flat ${flatNumber}* há uma taxa de reposição de *R$ 15,00*. ` +
            `Pergunte se ele confirma para você gerar a chave PIX de R$ 15,00 e, assim que o pagamento for confirmado, a autorização de retirada do novo cartão será enviada automaticamente por e-mail para a recepção!`;
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              reserva_id: reserva.id,
              flat_number: flatNumber,
              tipo_ocorrencia: 'PERDA_CARTAO',
              valor_taxa: taxaCartao,
              moeda: 'BRL',
            },
            instrucao_para_ia: msgSim,
            instrucao_resposta_ia: msgSim,
          };
        }

        if (jaPago) {
          const subject = `Solicitação de nova via de cartão do flat ${flatNumber}`;
          const bodyText = `Solicito por gentileza uma nova via do cartão de acesso do flat ${flatNumber}, o(a) hóspede ${hospedeNome} irá pegar aí. Descontar no condomínio do flat 212.`;
          const emailRec = await sendReceptionEmailHelper({
            db,
            context,
            reservationId: reserva.id,
            flatNumber,
            guestName: hospedeNome,
            subject,
            bodyText,
            trigger: 'nfc_card_replacement_paid',
          });
          const msgPago =
            `Confirme ao hóspede que o pagamento de R$ 15,00 foi identificado e que o e-mail de autorização já foi enviado para a recepção (soho@promenade.com.br). ` +
            `Ele já pode retirar a nova via do Cartão NFC do *Flat ${flatNumber}* na portaria!`;
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              reserva_id: reserva.id,
              flat_number: flatNumber,
              tipo_ocorrencia: 'PERDA_CARTAO',
              email_recepcao_enviado: true,
              destinatario: emailRec.recipient,
              assunto: subject,
              corpo: bodyText,
            },
            instrucao_para_ia: msgPago,
            instrucao_resposta_ia: msgPago,
          };
        }

        const pixCharge = await generatePixChargeForService({
          amount: taxaCartao,
          description: `2a Via Cartao NFC - Flat ${flatNumber} (${reserva.id})`,
          debtorName: hospedeNome,
          debtorDocument: targetRes?.guestDocument || targetRes?.guestCpf || '',
          reservationCode: reserva.id,
          context,
        });

        if (targetRes) {
          targetRes.pendingNfcCardReplacement = {
            txid: pixCharge.txid,
            pixCopiaECola: pixCharge.pixCopiaECola,
            amount: taxaCartao,
            flatNumber,
            guestName: hospedeNome,
            emailSubject: `Solicitação de nova via de cartão do flat ${flatNumber}`,
            emailBody: `Solicito por gentileza uma nova via do cartão de acesso do flat ${flatNumber}, o(a) hóspede ${hospedeNome} irá pegar aí. Descontar no condomínio do flat 212.`,
            status: 'pending_payment',
            requestedAt: new Date().toISOString(),
          };
          targetRes.updatedAt = new Date().toISOString();
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const msgPix =
          `Envie ao hóspede o código PIX Copia e Cola (${pixCharge.pixCopiaECola}) no valor de *R$ 15,00* referente à nova via do Cartão NFC do *Flat ${flatNumber}*. ` +
          `Explique que, assim que o pagamento PIX for confirmado pelo banco, nosso sistema dispara automaticamente o e-mail de autorização para a recepção (soho@promenade.com.br) liberar o novo cartão na hora!`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            flat_number: flatNumber,
            tipo_ocorrencia: 'PERDA_CARTAO',
            valor_taxa: taxaCartao,
            aguardando_pagamento_pix: true,
            txid: pixCharge.txid,
            pix_copia_e_cola: pixCharge.pixCopiaECola,
          },
          instrucao_para_ia: msgPix,
          instrucao_resposta_ia: msgPix,
        };
      }

      // CASO C: Está com o cartão, mas a porta não abre
      const jaRegravou = Boolean(args.ja_regravou_na_recepcao ?? false);
      if (!jaRegravou) {
        const msgPasso1 =
          `Oriente o hóspede com muita cordialidade (Passo 1) a descer rapidamente até a recepção/portaria 24h e pedir para *regravar o Cartão NFC* do *Flat ${flatNumber}*, ` +
          `pois às vezes a codificação magnética do cartão pode desmagnetizar perto do celular. Peça para ele te avisar por aqui caso já tenha regravado e a fechadura continue sem abrir!`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: reserva.id,
            flat_number: flatNumber,
            tipo_ocorrencia: 'PORTA_NAO_ABRE',
            etapa: 'PASSO_1_ORIENTAR_REGRAVACAO_RECEPCAO',
          },
          instrucao_para_ia: msgPasso1,
          instrucao_resposta_ia: msgPasso1,
        };
      }

      // Passo 2: Já regravou na recepção e mesmo assim não abre -> Alerta IMEDIATO ao gestor com urgência máxima!
      await notifyAdminWhatsApp({
        nivel_urgencia: 'CRITICA',
        categoria: 'MANUTENCAO',
        hospede_nome: hospedeNome,
        telefone: context.telefone_remetente,
        imovel: reserva.nome_imovel,
        resumo: `🚨 URGÊNCIA MÁXIMA DE ACESSO: Hóspede ${hospedeNome} (Flat ${flatNumber}) já regravou o Cartão NFC na recepção e a fechadura da porta CONTINUA NÃO ABRINDO! Necessário apoio imediato.`,
        context,
      });

      const msgPasso2 =
        `Peça sinceras desculpas pelo transtorno e tranquilize o hóspede informando que você acabou de acionar o WhatsApp pessoal do gestor (5522998505276) com *urgência máxima* ` +
        `para providenciar a abertura imediata do *Flat ${flatNumber}* ou realocação de apoio agora mesmo!`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          flat_number: flatNumber,
          tipo_ocorrencia: 'PORTA_NAO_ABRE',
          etapa: 'PASSO_2_ALERTA_CRITICO_GESTOR_ACIONADO',
          administrador_notificado: true,
        },
        instrucao_para_ia: msgPasso2,
        instrucao_resposta_ia: msgPasso2,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'CRITICA',
        categoria: 'MANUTENCAO',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar resolver_problema_cartao_nfc: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que você já acionou nossa gerência com prioridade máxima para auxiliar na liberação do acesso ao flat junto à portaria.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const autorizarVisitaTemporariaTool = {
  name: 'autorizar_visita_temporaria',
  description:
    'Valida e autoriza a entrada de visita temporária no flat do hóspede: ' +
    '1) Respeita o limite máximo de ocupação do flat; ' +
    '2) Alerta obrigatoriamente que visitas NÃO podem pernoitar e NÃO podem utilizar a área de lazer (jacuzzi/saunas/academia); ' +
    '3) Coleta Nome Completo e CPF do visitante e dispara e-mail para a recepção (soho@promenade.com.br) autorizando a subida.',
  allowedStates: ['IN_STAY_CONCIERGE', 'PRE_CHECKIN'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      nome_visitante: {
        type: 'STRING',
        description: 'Nome completo do visitante (se já informado pelo hóspede).',
      },
      cpf_visitante: {
        type: 'STRING',
        description: 'CPF do visitante (se já informado pelo hóspede).',
      },
      quantidade_visitantes: {
        type: 'NUMBER',
        description: 'Quantidade de visitantes solicitada (padrão: 1).',
      },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma estadia ativa vinculada a este telefone e peça o número do flat.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;
      const flatObj = Array.isArray(db?.flats)
        ? db.flats.find((f) => String(f?.number) === flatNumber)
        : null;

      const capacidadeMaxima = Number(flatObj?.maxGuests || flatObj?.capacity || 3);
      const hospedesAtuais = Number(
        targetRes?.guestCount || targetRes?.guestsCount || targetRes?.adults || reserva.quantidade_hospedes || 1
      );
      const qtdVisitantes = Math.max(1, Number(args.quantidade_visitantes || 1));

      if (hospedesAtuais + qtdVisitantes > capacidadeMaxima) {
        const msgCap =
          `Explique ao hóspede com cordialidade que, por norma de segurança do condomínio Soho Residence, a lotação máxima simultânea do *${reserva.nome_imovel}* é de *${capacidadeMaxima} pessoas* ` +
          `(e a reserva atual já conta com ${hospedesAtuais} hóspede(s)). Caso o encontro seja rápido na recepção/lobby, ele pode receber o visitante lá tranquilamente!`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'LOTACAO_MAXIMA_FLAT_EXCEDIDA',
          dados: {
            capacidade_maxima_flat: capacidadeMaxima,
            hospedes_na_reserva: hospedesAtuais,
            visitantes_solicitados: qtdVisitantes,
          },
          instrucao_para_ia: msgCap,
          instrucao_resposta_ia: msgCap,
        };
      }

      const nomeVisitante = String(args.nome_visitante || '').trim();
      const cpfVisitante = String(args.cpf_visitante || '').replace(/\D+/g, '');

      if (!nomeVisitante || cpfVisitante.length < 11) {
        const msgPedirDados =
          `Informe ao hóspede que é permitido receber a visita no *${reserva.nome_imovel}*, ressaltando expressamente as duas regras do condomínio:\n` +
          `• *Visitas não podem pernoitar no apartamento;*\n` +
          `• *Visitas não podem utilizar a área de lazer da cobertura (jacuzzi, saunas, academia e sala de jogos).*\n` +
          `Peça para ele enviar o *Nome Completo e o CPF* do visitante para você já disparar o e-mail de autorização para a recepção!`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            flat_number: flatNumber,
            capacidade_maxima_flat: capacidadeMaxima,
            hospedes_na_reserva: hospedesAtuais,
            regras_visita: ['Proibido pernoite de visitantes', 'Proibido uso da área de lazer (jacuzzi/saunas/academia)'],
          },
          instrucao_para_ia: msgPedirDados,
          instrucao_resposta_ia: msgPedirDados,
        };
      }

      const hospedeNome = targetRes?.guestName || context.hospede?.nome || 'Hóspede';
      if (targetRes) {
        if (!Array.isArray(targetRes.authorizedVisitors)) targetRes.authorizedVisitors = [];
        targetRes.authorizedVisitors.push({
          name: nomeVisitante,
          cpf: cpfVisitante,
          authorizedAt: new Date().toISOString(),
        });
        targetRes.updatedAt = new Date().toISOString();
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const subject = `Autorização de Visita Temporária - Flat ${flatNumber} (${nomeVisitante})`;
      const bodyText =
        `Olá, Recepção Soho Residence!\n\n` +
        `Autorizamos a entrada como VISITA TEMPORÁRIA (sem pernoite e sem acesso à área de lazer) para o Flat ${flatNumber}:\n` +
        `• Visitante: ${nomeVisitante}\n` +
        `• CPF: ${cpfVisitante}\n` +
        `• Hóspede Responsável: ${hospedeNome} (Reserva ${reserva.id})\n\n` +
        `Atenciosamente,\nAdministração CorpFlats`;

      const emailRec = await sendReceptionEmailHelper({
        db,
        context,
        reservationId: reserva.id,
        flatNumber,
        guestName: hospedeNome,
        subject,
        bodyText,
        trigger: 'visitor_authorization',
      });

      const msgOk =
        `Confirme com simpatia que o e-mail de autorização para o(a) visitante *${nomeVisitante}* (CPF: ${cpfVisitante}) subir ao *Flat ${flatNumber}* já foi enviado para a recepção (${emailRec.recipient}). ` +
        `Lembre gentilmente que a visita não pode pernoitar no flat e não tem acesso à área de lazer (jacuzzi/saunas/academia).`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          flat_number: flatNumber,
          nome_visitante: nomeVisitante,
          cpf_visitante: cpfVisitante,
          email_recepcao_enviado: true,
          destinatario: emailRec.recipient,
        },
        instrucao_para_ia: msgOk,
        instrucao_resposta_ia: msgOk,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'BAIXA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha ao executar autorizar_visita_temporaria: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que os dados do visitante foram anotados e encaminhados à recepção para liberação na portaria.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const processarCancelamentoTool = {
  name: 'processar_cancelamento',
  description:
    'Processa cancelamento (grátis até 24h antes das 14h do check-in; <24h cobra 100%, com opção de exceção ao gestor em reservas diretas).',
  allowedStates: ['PRE_CHECKIN', 'IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      motivo_cancelamento: { type: 'STRING', description: 'Motivo informado.' },
      solicitar_excecao_gestor: { type: 'BOOLEAN', description: 'false na 1ª consulta (<24h); true se insistir/pedir exceção ou crédito.' },
      confirmacao_hospede: { type: 'BOOLEAN', description: 'false na 1ª chamada para confirmar; true após "sim" explícito.' },
      flat_alvo: { type: 'STRING', description: 'Pacote multi-flat: nº do flat ou código da reserva filha a cancelar.' },
      cancelar_pacote_inteiro: { type: 'BOOLEAN', description: 'Pacote multi-flat: true=todos os flats, false=apenas flat_alvo.' },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg =
          'Explique educadamente que não localizamos uma reserva ativa vinculada a este telefone e peça o código da reserva.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      let targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => matchesSessionReservation(r, reserva))
        : null;

      // TRAVA DE PRIVACIDADE E PERMISSÃO: Hóspede não-solicitante ou acompanhante não pode cancelar nem ver valores de reservas corporativas/pacotes!
      const ocultarFinanceiro = Boolean(
        reserva.ocultar_financeiro ||
          (targetRes && evaluateReservationFinancialPrivacy(targetRes, context.telefone_remetente).ocultarFinanceiro)
      );
      if (ocultarFinanceiro) {
        const nomeSolicitante =
          targetRes?.requesterInfo?.name ||
          targetRes?.requesterName ||
          targetRes?.companyName ||
          targetRes?.agencyName ||
          'o solicitante responsável pela reserva';
        const msgPriv =
          `Explique com muita educação e empatia que, como esta hospedagem foi reservada por *${nomeSolicitante}*, ` +
          `qualquer solicitação de cancelamento ou alteração contratual deve ser realizada diretamente pelo solicitante responsável pela reserva. ` +
          `NÃO informe valores financeiros, tarifas ou condições de estorno ao hóspede.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PRIVACIDADE_FINANCEIRA_EXCLUSIVO_SOLICITANTE',
          dados: {
            reserva_id: reserva.id,
            ocultar_financeiro: true,
          },
          instrucao_para_ia: msgPriv,
          instrucao_resposta_ia: msgPriv,
        };
      }

      const baseUrlPkg =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
        'https://corpflats.com.br';
      const pkgCode = String(
        targetRes?.packageCode || targetRes?.packageId || reserva?.pacote_multi_flat?.package_code || ''
      )
        .trim()
        .toUpperCase();
      const pkgActiveItems =
        pkgCode && db
          ? getPackageReservations(db, pkgCode).filter((r) => isPackageItemActive(r))
          : [];

      if (pkgCode && args.flat_alvo && pkgActiveItems.length > 0) {
        const alvoNorm = String(args.flat_alvo).replace(/^Flat\s+/i, '').trim().toUpperCase();
        const foundSibling = pkgActiveItems.find(
          (r) =>
            String(r.flatNumber || '').toUpperCase() === alvoNorm ||
            String(r.code || '').toUpperCase() === alvoNorm ||
            String(r.id || '') === alvoNorm
        );
        if (foundSibling) {
          targetRes = foundSibling;
        }
      }

      const flatNumber = targetRes?.flatNumber
        ? String(targetRes.flatNumber)
        : reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const refCheckinDate = String(targetRes?.checkinDate || reserva.data_checkin).slice(0, 10);
      const refCheckoutDate = String(targetRes?.checkoutDate || reserva.data_checkout).slice(0, 10);
      const refCodigoRes = String(targetRes?.code || reserva.id);
      const cancelWholePackage =
        pkgCode && pkgActiveItems.length > 1
          ? Boolean(args.cancelar_pacote_inteiro ?? (!args.flat_alvo))
          : true;

      // CASO ESPECIAL PACOTE PENDENTE (PRÉ-RESERVA NÃO PAGA): Cancela 1 flat (recalculando PIX único) ou pacote todo sem multa!
      if (pkgCode && targetRes && !isReservationSettledInPackage(targetRes)) {
        const pkgBefore = computePackageSummary(db, pkgCode, { baseUrl: baseUrlPkg, computeCardAmountFromPix });
        const itemAmt = Number(targetRes.totalAmount) || 0;
        const projectedRemaining = Math.max(0, Number(((pkgBefore?.pendingAmount || 0) - itemAmt).toFixed(2)));

        if (!args.confirmacao_hospede) {
          const msgUnpaidSim = cancelWholePackage
            ? `Confirme com o solicitante se ele deseja realmente cancelar toda a pré-reserva do pacote *${pkgCode}* (${pkgActiveItems.length} flat(s)) sem nenhum custo.`
            : `Informe ao solicitante que podemos remover o *Flat ${flatNumber}* (${refCodigoRes}, R$ ${itemAmt.toFixed(2)}) do pacote *${pkgCode}* sem custos, ` +
              `mantendo os outros *${pkgActiveItems.length - 1} flat(s)* ativos e recalculando o PIX único para *R$ ${projectedRemaining.toFixed(2)}*. ` +
              `Pergunte se ele confirma a remoção apenas do Flat ${flatNumber}.`;
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              package_code: pkgCode,
              cancelar_pacote_inteiro: cancelWholePackage,
              reserva_id: refCodigoRes,
              flat_number: flatNumber,
              novo_saldo_pacote_estimado: cancelWholePackage ? 0 : projectedRemaining,
              multa_aplicavel_pct: 0,
            },
            instrucao_para_ia: msgUnpaidSim,
            instrucao_resposta_ia: msgUnpaidSim,
          };
        }

        const cancelRes = await cancelSinglePackageFlat(
          db,
          targetRes,
          {
            cancelWholePackage,
            reason: args.motivo_cancelamento || 'Cancelado pelo solicitante via WhatsApp antes do pagamento',
            actor: { name: 'Sofia IA', role: 'ai', type: 'system' },
            source: 'WhatsApp IA',
          },
          {
            baseUrl: baseUrlPkg,
            createInterPixCob: globalThis.createInterPixCob,
            generateStaticPixPayload,
            computeCardAmountFromPix,
            saveDatabase: context.runtime?.saveDatabase,
          }
        );
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }

        const remSummary = cancelRes?.summary;
        if (remSummary && remSummary.activeFlatsCount > 0) {
          const msgRecalc =
            `Confirme com cordialidade que o *Flat ${flatNumber}* (${refCodigoRes}) foi removido do pacote *${pkgCode}*! ` +
            `Os demais *${remSummary.activeFlatsCount} flat(s)* permanecem reservados, e o PIX único foi recalculado automaticamente para *R$ ${remSummary.pendingAmount.toFixed(2)}* (ou R$ ${remSummary.cardPendingAmount.toFixed(2)} no Cartão). ` +
            (remSummary.pixCopiaECola
              ? `Envie a nova chave PIX única (\`${remSummary.pixCopiaECola}\`) e o link atualizado do pacote (${remSummary.packagePortalUrl}).`
              : `Envie o link atualizado do pacote (${remSummary.packagePortalUrl}).`);
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              package_code: pkgCode,
              flat_cancelado: flatNumber,
              reserva_cancelada: refCodigoRes,
              flats_ativos_restantes: remSummary.activeFlatsCount,
              valor_pendente_pacote: remSummary.pendingAmount,
              valor_cartao_pacote: remSummary.cardPendingAmount,
              pix_copia_e_cola: remSummary.pixCopiaECola,
              link_pagamento: remSummary.packagePortalUrl,
            },
            instrucao_para_ia: msgRecalc,
            instrucao_resposta_ia: msgRecalc,
          };
        }

        const msgAllUnpaidCanc =
          `Confirme com cordialidade que a pré-reserva do pacote *${pkgCode}* foi cancelada sem custos conforme solicitado.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            package_code: pkgCode,
            status_reserva: 'cancelada',
            flats_ativos_restantes: 0,
            multa_aplicavel_pct: 0,
          },
          instrucao_para_ia: msgAllUnpaidCanc,
          instrucao_resposta_ia: msgAllUnpaidCanc,
        };
      }

      const freeCancelHours = Math.max(
        0,
        Number(db?.siteConfig?.cancellationPolicy?.freeCancellationHours ?? db?.settings?.cancellationPolicy?.freeCancellationHours ?? 24)
      );
      const nowMs = new Date(context.data_hora_atual || Date.now()).getTime();
      const checkinMs = new Date(`${refCheckinDate}T14:00:00-03:00`).getTime();
      const hoursUntilCheckin = (checkinMs - nowMs) / (1000 * 60 * 60);
      const dentroDoPrazoGratuito = !Number.isNaN(hoursUntilCheckin) && hoursUntilCheckin >= freeCancelHours;

      // CASO 1: Dentro do prazo gratuito antes do check-in -> Cancelamento Gratuito (suporta cancelamento parcial de 1 flat no pacote!)
      if (dentroDoPrazoGratuito) {
        if (!args.confirmacao_hospede) {
          const msgSim =
            pkgCode && pkgActiveItems.length > 1 && !cancelWholePackage
              ? `Informe ao solicitante que, como faltam mais de ${freeCancelHours} horas para o check-in (${refCheckinDate} às 14:00h), o cancelamento apenas do *Flat ${flatNumber}* (${refCodigoRes}) no pacote *${pkgCode}* é *gratuito e sem multa*, mantendo os demais *${pkgActiveItems.length - 1} flat(s)* 100% confirmados e pagos. Pergunte se ele confirma o cancelamento apenas do Flat ${flatNumber}.`
              : pkgCode && pkgActiveItems.length > 1
              ? `Informe ao solicitante que, como faltam mais de ${freeCancelHours} horas para o check-in, o cancelamento do pacote *${pkgCode}* (${pkgActiveItems.length} flat(s)) é *gratuito e sem multa* (ou se preferir, pode cancelar apenas 1 flat específico informando o número do flat). Pergunte se ele confirma o cancelamento.`
              : `Informe ao hóspede que, como faltam mais de ${freeCancelHours} horas para o check-in (${refCheckinDate} às 14:00h), o cancelamento da reserva *${refCodigoRes}* no *Flat ${flatNumber}* é *gratuito e sem multa*. ` +
                `Pergunte se ele confirma o cancelamento definitivo ou se prefere apenas remarcar as datas.`;
          return {
            status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
            dados: {
              reserva_id: refCodigoRes,
              ...(pkgCode ? { package_code: pkgCode, cancelar_pacote_inteiro: cancelWholePackage } : {}),
              dentro_prazo_24h: true,
              horas_restantes_para_checkin: Math.round(hoursUntilCheckin),
              multa_aplicavel_pct: 0,
            },
            instrucao_para_ia: msgSim,
            instrucao_resposta_ia: msgSim,
          };
        }

        if (pkgCode && targetRes && db) {
          const cancelPaidRes = await cancelSinglePackageFlat(
            db,
            targetRes,
            {
              cancelWholePackage,
              refundResolution: 'partial_refund',
              reason: args.motivo_cancelamento || 'Cancelado pelo solicitante via WhatsApp (>24h antes do check-in)',
              actor: { name: 'Sofia IA', role: 'ai', type: 'system' },
              source: 'WhatsApp IA',
            },
            {
              baseUrl: baseUrlPkg,
              createInterPixCob: globalThis.createInterPixCob,
              generateStaticPixPayload,
              computeCardAmountFromPix,
              saveDatabase: context.runtime?.saveDatabase,
            }
          );
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
          const remCount = cancelPaidRes?.summary?.activeFlatsCount ?? 0;
          await notifyAdminWhatsApp({
            nivel_urgencia: 'BAIXA',
            categoria: 'FINANCEIRO',
            hospede_nome: cancelPaidRes?.summary?.requesterName || targetRes.guestName || 'Solicitante',
            telefone: context.telefone_remetente,
            imovel: cancelWholePackage ? `Pacote ${pkgCode}` : `Flat ${flatNumber} (${pkgCode})`,
            resumo: cancelWholePackage
              ? `Pacote ${pkgCode} cancelado integralmente dentro do prazo gratuito (>24h).`
              : `Flat ${flatNumber} (${refCodigoRes}) cancelado parcialmente do pacote ${pkgCode} (>24h); ${remCount} flat(s) permanecem ativos e pagos.`,
            context,
          });
          const msgPkgPaidCanc = cancelWholePackage
            ? `Confirme com cordialidade que o pacote *${pkgCode}* foi cancelado sem multa conforme a política de ${freeCancelHours}h e que o estorno cabível já foi encaminhado à administração.`
            : `Confirme com cordialidade que apenas o *Flat ${flatNumber}* (${refCodigoRes}) foi cancelado sem multa do pacote *${pkgCode}*, mantendo os demais *${remCount} flat(s)* 100% confirmados e pagos, e que o estorno parcial referente ao Flat ${flatNumber} já foi encaminhado à administração.`;
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              package_code: pkgCode,
              reserva_id: refCodigoRes,
              cancelar_pacote_inteiro: cancelWholePackage,
              flats_ativos_restantes: remCount,
              status_reserva: 'cancelada',
              dentro_prazo_24h: true,
              multa_aplicavel_pct: 0,
            },
            instrucao_para_ia: msgPkgPaidCanc,
            instrucao_resposta_ia: msgPkgPaidCanc,
          };
        }

        if (targetRes) {
          targetRes.status = 'cancelada';
          targetRes.cancelledAt = new Date().toISOString();
          targetRes.cancellationReason = args.motivo_cancelamento || 'Cancelado pelo hóspede via WhatsApp (>24h antes do check-in)';
          targetRes.updatedAt = new Date().toISOString();
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        await notifyAdminWhatsApp({
          nivel_urgencia: 'BAIXA',
          categoria: 'FINANCEIRO',
          hospede_nome: targetRes?.guestName || context.hospede?.nome || 'Hóspede',
          telefone: context.telefone_remetente,
          imovel: `Flat ${flatNumber}`,
          resumo: `Reserva ${refCodigoRes} (${refCheckinDate} a ${refCheckoutDate}) cancelada dentro do prazo gratuito (>24h antes do check-in). Motivo: ${args.motivo_cancelamento || 'Não informado'}.`,
          context,
        });

        const msgCancelada =
          `Confirme com cordialidade que a reserva *${refCodigoRes}* no *Flat ${flatNumber}* foi cancelada sem custos conforme a política de 24h e que a administração já foi avisada para processar eventual estorno cabível.`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: refCodigoRes,
            status_reserva: 'cancelada',
            dentro_prazo_24h: true,
            multa_aplicavel_pct: 0,
          },
          instrucao_para_ia: msgCancelada,
          instrucao_resposta_ia: msgCancelada,
        };
      }

      // CASO 2: Menos de 24h antes do check-in (ou já em estadia) -> Cobrança de 100%
      if (!args.solicitar_excecao_gestor) {
        const msgRegra100 =
          `Explique com muita empatia que a política oficial da CorpFlats permite cancelamento gratuito até *24 horas antes do horário de check-in* (14:00h do dia ${reserva.data_checkin}). ` +
          `Como estamos a menos de 24 horas da entrada, o cancelamento fora do prazo possui retenção integral (*100% do valor da reserva*). ` +
          `Informe que, caso tenha ocorrido algum imprevisto grave e ele deseje solicitar uma análise de exceção ou conversão em crédito para datas futuras, você pode encaminhar o pedido diretamente ao gestor no WhatsApp agora mesmo.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'PRAZO_CANCELAMENTO_24H_EXPIRADO',
          dados: {
            reserva_id: reserva.id,
            dentro_prazo_24h: false,
            horas_restantes_para_checkin: Math.round(hoursUntilCheckin * 10) / 10,
            multa_aplicavel_pct: 100,
          },
          instrucao_para_ia: msgRegra100,
          instrucao_resposta_ia: msgRegra100,
        };
      }

      // Hóspede insistiu ou pediu exceção/crédito fora do prazo -> Cria proposta e alerta o gestor (5522998505276) com opções 1, 2, 3
      const proposalId = `CANC-${Date.now().toString(36).slice(-5).toUpperCase()}`;
      const hospedeNome = targetRes?.guestName || context.hospede?.nome || 'Hóspede';
      const valorTotal = Number(targetRes?.totalAmount || reserva.valor_total || 237.0);

      if (db) {
        if (!Array.isArray(db.pendingCancellationProposals)) db.pendingCancellationProposals = [];
        db.pendingCancellationProposals.unshift({
          id: proposalId,
          status: 'pending_manager',
          reservationId: targetRes?.id || reserva.id,
          reservationCode: reserva.id,
          guestName: hospedeNome,
          guestPhone: context.telefone_remetente,
          flatNumber,
          checkinDate: reserva.data_checkin,
          checkoutDate: reserva.data_checkout,
          totalAmount: valorTotal,
          reason: args.motivo_cancelamento || 'Solicitação de exceção fora do prazo de 24h',
          createdAt: new Date().toISOString(),
        });
        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const resumoGestor = [
        `⚠️ *Pedido de Exceção de Cancelamento Fora do Prazo (<24h) [${proposalId}]*`,
        `• *Hóspede:* ${hospedeNome} (*Flat ${flatNumber}* | Reserva *${reserva.id}*)`,
        `• *Período:* ${reserva.data_checkin} a ${reserva.data_checkout} (Valor: R$ ${valorTotal.toFixed(2)})`,
        `• *Motivo relatado:* ${args.motivo_cancelamento || 'Solicitou análise de exceção/crédito'}`,
        ``,
        `Responda com o número da decisão desejada:`,
        `*1* — Autorizar cancelamento por exceção (sem multa)`,
        `*2* — Converter o valor (R$ ${valorTotal.toFixed(2)}) em crédito para datas futuras`,
        `*3* — Manter a cobrança de 100% conforme a regra`,
      ].join('\n');

      await notifyAdminWhatsApp({
        nivel_urgencia: 'ALTA',
        categoria: 'EXCECAO_COMERCIAL',
        hospede_nome: hospedeNome,
        telefone: context.telefone_remetente,
        imovel: reserva.nome_imovel,
        resumo: resumoGestor,
        context,
      });

      const msgExcecaoEnviada =
        `Informe ao hóspede com acolhimento que você acabou de enviar o pedido de exceção dele diretamente para o WhatsApp da gerência (${proposalId}) ` +
        `para avaliarem a possibilidade de abono ou conversão do valor em crédito de hospedagem, e que assim que o gestor responder você já o avisa por aqui!`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          proposta_id: proposalId,
          reserva_id: reserva.id,
          proposta_excecao_enviada_ao_gestor: true,
          opcoes_gestor: ['1: Autorizar exceção', '2: Converter em crédito', '3: Manter 100%'],
        },
        instrucao_para_ia: msgExcecaoEnviada,
        instrucao_resposta_ia: msgExcecaoEnviada,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'FINANCEIRO',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar processar_cancelamento: ${error.message}`,
        context,
      });
      const msg =
        'Informe ao hóspede que sua solicitação sobre o cancelamento já foi encaminhada diretamente para a gerência analisar.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const enviarMidiaUnidadeTool = {
  name: 'enviar_midia_unidade',
  description:
    'Envia o pacote de fotos padrão dos apartamentos e da estrutura da CorpFlats no Edifício Soho Residence sempre que o cliente ou hóspede pedir para ver fotos dos flats.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      categoria_fotos: {
        type: 'STRING',
        description: 'Categoria opcional solicitada pelo cliente: PACOTE_COMPLETO, QUARTO, COZINHA, CAFE, BANHEIRO ou LAZER.',
      },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const baseUrl =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
        'https://corpflats.com.br';

      const defaultGallery =
        Array.isArray(db?.siteConfig?.gallery) && db.siteConfig.gallery.length > 0
          ? db.siteConfig.gallery
          : [
              {
                id: 1,
                title: 'Quarto climatizado e bancada de trabalho',
                category: 'O Flat',
                imageUrl: `${baseUrl}/photos/soho/01-quarto-bancada.jpg`,
              },
              {
                id: 2,
                title: 'Ambiente integrado com mesa, sofá e Smart TV 32"',
                category: 'O Flat',
                imageUrl: `${baseUrl}/photos/soho/02-flat-integrado.jpg`,
              },
              {
                id: 3,
                title: 'Mesa posta para refeições no apartamento',
                category: 'O Flat',
                imageUrl: `${baseUrl}/photos/soho/03-mesa-jantar.jpg`,
              },
              {
                id: 4,
                title: 'Cozinha com cooktop 2 bocas, frigobar e cafeteira',
                category: 'Cozinha',
                imageUrl: `${baseUrl}/photos/soho/04-cozinha-equipada.jpg`,
              },
              {
                id: 5,
                title: 'Café da manhã servido na mesa do flat',
                category: 'Café no Flat',
                imageUrl: `${baseUrl}/photos/soho/cafe-mesa-quarto.jpg`,
              },
              {
                id: 6,
                title: 'Banheiro com bancada em granito e secador de parede',
                category: 'Banheiro',
                imageUrl: `${baseUrl}/photos/soho/05-banheiro.jpg`,
              },
              {
                id: 7,
                title: 'Jacuzzi aquecida e deck de madeira na cobertura',
                category: 'Cobertura & Lazer',
                imageUrl: `${baseUrl}/photos/soho/06-cobertura-jacuzzi.jpg`,
              },
              {
                id: 8,
                title: 'Terraço aberto com vista panorâmica da cidade',
                category: 'Cobertura & Lazer',
                imageUrl: `${baseUrl}/photos/soho/07-terraco-panoramico.jpg`,
              },
              {
                id: 9,
                title: 'Área de descanso integrada às saunas seca e a vapor',
                category: 'Cobertura & Lazer',
                imageUrl: `${baseUrl}/photos/soho/08-spa-saunas.jpg`,
              },
              {
                id: 10,
                title: 'Academia climatizada com vista alta',
                category: 'Cobertura & Lazer',
                imageUrl: `${baseUrl}/photos/soho/09-academia.jpg`,
              },
              {
                id: 11,
                title: 'Sala de jogos climatizada com sinuca e totó',
                category: 'Cobertura & Lazer',
                imageUrl: `${baseUrl}/photos/soho/10-sala-de-jogos.jpg`,
              },
              {
                id: 12,
                title: 'Recepção 24 horas e hall social',
                category: 'Edifício & Garagem',
                imageUrl: `${baseUrl}/photos/soho/11-lobby-elevadores.jpg`,
              },
              {
                id: 13,
                title: 'Fachada nº 209 e acesso à garagem coberta',
                category: 'Edifício & Garagem',
                imageUrl: `${baseUrl}/photos/soho/12-fachada-garagem.jpg`,
              },
            ];

      const catFilter = String(args?.categoria_fotos || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();
      const textOf = (item) =>
        `${item?.category || ''} ${item?.title || ''} ${item?.imageUrl || ''}`
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();

      let sourceItems = defaultGallery;
      if (catFilter.includes('CAFE')) {
        const matches = defaultGallery.filter((item) => /\bcafe\b/.test(textOf(item)));
        if (matches.length > 0) sourceItems = matches;
      } else if (catFilter.includes('COZINHA')) {
        const matches = defaultGallery.filter((item) => textOf(item).includes('cozinha') || textOf(item).includes('integrado'));
        if (matches.length > 0) sourceItems = matches;
      } else if (catFilter.includes('BANHEIRO')) {
        const matches = defaultGallery.filter((item) => textOf(item).includes('banheiro'));
        if (matches.length > 0) sourceItems = matches;
      } else if (/LAZER|COBERTURA|JACUZZI|ACADEMIA|SAUNA/.test(catFilter)) {
        const matches = defaultGallery.filter((item) => /lazer|cobertura|jacuzzi|terraco|sauna|academia|jogos/.test(textOf(item)));
        if (matches.length > 0) sourceItems = matches;
      } else if (catFilter.includes('QUARTO')) {
        const matches = defaultGallery.filter((item) => /o flat|quarto|integrado|mesa/.test(textOf(item)));
        if (matches.length > 0) sourceItems = matches;
      } else {
        // Pacote completo curado: Quarto + Integrado + Cozinha + Café no Flat + Cobertura com Jacuzzi
        const highlightMatchers = [
          (i) => /01-quarto-bancada/.test(String(i?.imageUrl || '')),
          (i) => /02-flat-integrado/.test(String(i?.imageUrl || '')),
          (i) => /04-cozinha-equipada/.test(String(i?.imageUrl || '')),
          (i) => /cafe-mesa-quarto/.test(String(i?.imageUrl || '')),
          (i) => /06-cobertura-jacuzzi/.test(String(i?.imageUrl || '')),
        ];
        const curated = highlightMatchers.map((fn) => defaultGallery.find(fn)).filter(Boolean);
        if (curated.length >= 4) {
          sourceItems = curated;
        }
      }

      const selectedPhotos = sourceItems.slice(0, 5).map((item) => {
        const rawUrl = String(item.imageUrl || '/photos/soho/01-quarto-bancada.jpg');
        return {
          titulo: item.title || 'Flat CorpFlats - Soho Residence',
          categoria: item.category || 'Flat',
          url: rawUrl.startsWith('http') ? rawUrl : `${baseUrl}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`,
        };
      });

      const msg =
        `Apresente com entusiasmo o pacote de fotos reais dos nossos flats no Edifício Soho Residence (incluindo o link do catálogo completo em ${baseUrl}/reservar) ` +
        `destacando que todos os apartamentos são climatizados, contam com Wi-Fi exclusivo, Smart TV, bancada de trabalho, cozinha com cooktop 2 bocas, cafeteira, sanduicheira, frigobar abastecido e acesso à cobertura com jacuzzi aquecida, vista panorâmica, saunas, sala de jogos e academia (observação: caso o cliente pergunte por piscina ou varanda, esclareça com naturalidade que não temos piscina nem varanda, mas temos jacuzzi aquecida na cobertura; caso pergunte por itens que variam por unidade como micro-ondas ou liquidificador, consulte \`consultar_flats_caracteristicas\`).`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          pacote_fotos_padrao: selectedPhotos,
          total_fotos: selectedPhotos.length,
          link_catalogo_site: `${baseUrl}/reservar`,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error) {
      const msg =
        'Envie ao cliente o link oficial https://corpflats.com.br/reservar onde ele pode visualizar todas as fotos em alta definição dos nossos flats no Soho Residence.';
      return {
        status: 'SUCESSO_EXECUTADO',
        dados: { link_catalogo_site: 'https://corpflats.com.br/reservar' },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const consultarAchadosEPerdidosTool = {
  name: 'consultar_achados_e_perdidos',
  description:
    'Consulta o módulo de Achados e Perdidos (db.lostAndFound) quando um hóspede ou ex-hóspede perguntar se esqueceu algum pertence no flat. ' +
    'Se o item ainda não constar registrado no sistema, explica que assim que a governança encontrar e cadastrar o item com foto no sistema, o hóspede receberá automaticamente uma mensagem no WhatsApp com a foto.',
  allowedStates: ['IN_STAY_CONCIERGE', 'PRE_CHECKIN', 'COMERCIAL_VENDAS', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      descricao_item: {
        type: 'STRING',
        description: 'Descrição do objeto ou pertence que o hóspede relata ter esquecido (ex: "carregador de celular", "relógio", "óculos").',
      },
      numero_flat: {
        type: 'STRING',
        description: 'Número do flat onde o hóspede esteve hospedado (opcional, resolvido automaticamente do contexto se omitido).',
      },
    },
    required: ['descricao_item'],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const reserva = context.reserva_ativa || context.reserva_atual;
      const flatNumber = String(
        args.numero_flat ||
          (reserva?.nome_imovel ? reserva.nome_imovel.replace(/^Flat\s+/i, '').trim() : '') ||
          ''
      ).trim();
      const termo = String(args.descricao_item || '').toLowerCase().trim();
      const cleanPhone = normalizePhoneDigits(context.telefone_remetente);

      const allLostItems = [
        ...(Array.isArray(db?.lostAndFound) ? db.lostAndFound : []),
        ...(Array.isArray(db?.lostItems) ? db.lostItems : []),
      ];

      const encontrados = allLostItems.filter((item) => {
        if (!item || item.status === 'returned' || item.status === 'discarded') return false;
        const matchFlat = flatNumber && String(item.flatNumber || '') === flatNumber;
        const matchPhone = cleanPhone && phonesMatch(item.guestPhone || item.phone, cleanPhone);
        const descLower = String(item.description || item.title || item.itemName || '').toLowerCase();
        const matchTerm =
          !termo ||
          descLower.includes(termo) ||
          termo
            .split(/\s+/)
            .filter((w) => w.length >= 3)
            .some((w) => descLower.includes(w));
        return (matchFlat || matchPhone) && matchTerm;
      });

      if (encontrados.length > 0) {
        const item = encontrados[0];
        const desc = item.description || item.title || args.descricao_item;
        const msgEncontrado =
          `Dê a ótima notícia ao hóspede: localizamos no módulo de Achados e Perdidos o registro do item *"${desc}"* referente ao *Flat ${item.flatNumber || flatNumber}*! ` +
          `Informe que o item está guardado em segurança com a nossa governança/administração e pergunte como ele prefere combinar a retirada ou envio.`;
        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            encontrado_no_sistema: true,
            item_id: item.id,
            descricao: desc,
            flat_number: item.flatNumber || flatNumber,
            data_registro: item.foundAt || item.createdAt || null,
            foto_url: item.photoUrl || item.photo || null,
          },
          instrucao_para_ia: msgEncontrado,
          instrucao_resposta_ia: msgEncontrado,
        };
      }

      // Ainda não cadastrado em db.lostAndFound:
      const msgNaoCadastradoAinda =
        `Informe ao hóspede com acolhimento que você consultou o módulo de Achados e Perdidos agora mesmo e o item (*"${args.descricao_item}"*${flatNumber ? ` no Flat ${flatNumber}` : ''}) *ainda não consta registrado no sistema*. ` +
        `Explique com clareza o nosso procedimento oficial: assim que a camareira/governança encontrar o pertence no apartamento e cadastrá-lo com foto no sistema, ` +
        `*ele receberá automaticamente uma notificação aqui mesmo no WhatsApp com a foto do item encontrado*! Diga que também já deixou um aviso para a equipe de governança verificar com atenção.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          encontrado_no_sistema: false,
          descricao_consultada: args.descricao_item,
          flat_number: flatNumber || null,
          notificacao_automatica_com_foto_ativa: true,
        },
        instrucao_para_ia: msgNaoCadastradoAinda,
        instrucao_resposta_ia: msgNaoCadastradoAinda,
      };
    } catch (error) {
      const msg =
        'Explique ao hóspede que assim que a equipe de governança localizar e registrar o item com foto no sistema de Achados e Perdidos, ele receberá uma mensagem automática no WhatsApp com a foto do pertence.';
      return {
        status: 'SUCESSO_EXECUTADO',
        dados: { encontrado_no_sistema: false, notificacao_automatica_com_foto_ativa: true },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};

export const ofertarDomingoSemPressaTool = {
  name: 'ofertar_domingo_sem_pressa',
  description:
    'Verifica a disponibilidade de domingo para segunda-feira e aplica ou revalida a "Oferta de Domingo Sem Pressa" ' +
    '(check-out 100% livre no domingo + pernoite bônus até segunda-feira às 12:00h por valor promocional fixo). ' +
    'Deve ser chamada sempre que um hóspede com check-out no domingo perguntar sobre a oferta recebida, pedir novo código PIX ' +
    'após o vencimento do prazo inicial de 30 minutos ou solicitar a extensão promocional do domingo.',
  allowedStates: ['IN_STAY_CONCIERGE'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      confirmacao_hospede: {
        type: 'BOOLEAN',
        description:
          'Passe FALSE primeiro para apenas consultar a disponibilidade atual no sistema e simular valores e benefícios. ' +
          'Passe TRUE somente quando o hóspede confirmar explicitamente que deseja a oferta e solicitar o PIX para pagamento.',
      },
    },
    required: ['confirmacao_hospede'],
  },
  async execute(args, context) {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      if (!reserva) {
        const msg = 'Explique educadamente que você não localizou uma reserva ativa em estadia vinculada a este número de telefone e solicite o código da reserva.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const checkoutDateStr = String(reserva.data_checkout || '').slice(0, 10);
      const [ano, mes, dia] = checkoutDateStr.split('-').map(Number);
      const dtCheckout = new Date(Date.UTC(ano, mes - 1, dia, 12, 0, 0));
      const diaSemana = dtCheckout.getUTCDay(); // 0 = Domingo

      if (diaSemana !== 0) {
        const msg = `Informe ao hóspede com gentileza que a "Oferta de Domingo Sem Pressa" é exclusiva para reservas com check-out agendado para o domingo (sua data de saída atual é ${checkoutDateStr}). Ofereça consultar as diárias regulares caso ele deseje prorrogar sua estadia.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'CHECKOUT_NAO_E_DOMINGO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const db = context.runtime?.db;
      const flatNumber = reserva.nome_imovel.replace(/^Flat\s+/i, '').trim();
      const sundayUpsellSettings = db?.sundayUpsellConfig || db?.automationSettings?.sundayUpsell || {};
      const discountPercent = Number(sundayUpsellSettings.sundayUpsellDiscountPercent ?? 50);

      const targetRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => {
            const rCode = String(r?.code || r?.reservationCode || r?.id || '');
            return rCode === reserva.id || (r.id != null && String(r.id) === String(reserva.id));
          })
        : null;

      let normalRate = 0;
      if (targetRes && typeof targetRes === 'object') {
        if (Array.isArray(targetRes.dailyRates) && targetRes.dailyRates.length > 0) {
          const lastNight = targetRes.dailyRates[targetRes.dailyRates.length - 1];
          const firstNight = targetRes.dailyRates[0];
          const rateFromList = Number(lastNight?.rate ?? lastNight?.amount ?? firstNight?.rate ?? firstNight?.amount ?? 0);
          if (Number.isFinite(rateFromList) && rateFromList > 0) normalRate = Number(rateFromList.toFixed(2));
        }
        if (!(normalRate > 0) && Number.isFinite(Number(targetRes.dailyRate)) && Number(targetRes.dailyRate) > 0) {
          normalRate = Number(Number(targetRes.dailyRate).toFixed(2));
        }
        if (!(normalRate > 0) && Number(targetRes.totalAmount) > 0) {
          const nights = Math.max(1, Number(targetRes.numNights || targetRes.nights || 1) || 1);
          const cleaningFromCharges = Array.isArray(targetRes.charges)
            ? targetRes.charges
                .filter((c) => c && (c.type === 'cleaning' || c.category === 'cleaning' || /limpeza/i.test(String(c.title || c.description || ''))))
                .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
            : 0;
          const petFromCharges = Array.isArray(targetRes.charges)
            ? targetRes.charges
                .filter((c) => c && (c.type === 'pet' || c.category === 'pet' || /\bpet\b/i.test(String(c.title || c.description || ''))))
                .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
            : 0;
          const otherExtraCharges = Array.isArray(targetRes.charges)
            ? targetRes.charges
                .filter((c) =>
                  c &&
                  c.type !== 'cleaning' && c.category !== 'cleaning' && !/limpeza/i.test(String(c.title || c.description || '')) &&
                  c.type !== 'pet' && c.category !== 'pet' && !/\bpet\b/i.test(String(c.title || c.description || '')) &&
                  c.type !== 'daily' && c.category !== 'accommodation'
                )
                .reduce((acc, c) => acc + (Number(c.amount) || 0), 0)
            : 0;
          const cleaningFee = Math.max(Number(targetRes.cleaningFee || 0), cleaningFromCharges);
          const petFee = Math.max(Number(targetRes.petFee || 0), petFromCharges);
          const pureAcc = Math.max(0, Number(targetRes.totalAmount || 0) - cleaningFee - petFee - otherExtraCharges);
          if (pureAcc > 0) normalRate = Number((pureAcc / nights).toFixed(2));
        }
      }
      if (!(normalRate > 0)) {
        normalRate = Number(reserva.oferta_domingo_sem_pressa?.valor_normal || 200.0);
      }
      const promotionalPrice = Number((normalRate * (1 - (discountPercent / 100))).toFixed(2));
      const economia = Math.max(0, Number((normalRate - promotionalPrice).toFixed(2)));

      const dtSegunda = new Date(dtCheckout.getTime() + 24 * 3600 * 1000);
      const segundaStr = dtSegunda.toISOString().slice(0, 10);

      const incomingSameDayRes = Array.isArray(db?.reservations)
        ? db.reservations.find((r) => {
            if (!r || ['cancelada', 'cancelled', 'no_show', 'expirada'].includes(String(r.status || '').toLowerCase())) return false;
            const rCode = String(r.code || r.reservationCode || r.id || '');
            if (rCode === reserva.id || (r.id != null && String(r.id) === String(reserva.id))) return false;
            const sameFlat =
              String(r.flatNumber || '') === flatNumber ||
              String(r.flatId || '') === String(reserva.imovel_id);
            const sameDayCheckin = String(r.checkinDate || '').slice(0, 10) === checkoutDateStr;
            return sameFlat && sameDayCheckin;
          })
        : null;

      let alternativeFlatForIncoming = null;
      if (incomingSameDayRes) {
        const selectFairShare = context.runtime?.selectFairShareFlat || globalThis.selectFairShareFlat;
        if (typeof selectFairShare === 'function' && db) {
          const fsResult = selectFairShare(
            db,
            checkoutDateStr,
            String(incomingSameDayRes.checkoutDate || segundaStr).slice(0, 10),
            incomingSameDayRes.id
          );
          if (fsResult?.recommendedFlat && String(fsResult.recommendedFlat.number) !== flatNumber) {
            alternativeFlatForIncoming = fsResult.recommendedFlat;
          } else if (Array.isArray(fsResult?.availableFlats)) {
            alternativeFlatForIncoming = fsResult.availableFlats.find((f) => String(f.number) !== flatNumber);
          }
        }

        if (!alternativeFlatForIncoming) {
          const msg =
            `Explique ao hóspede com muita empatia que você acabou de checar o sistema e, infelizmente, o flat (e todo o condomínio) ` +
            `já está com 100% de ocupação para esta noite de domingo para segunda, com novo hóspede agendado para entrar. ` +
            `Por essa razão, a oferta de saída livre não pode mais ser liberada. Lembre-o de que o check-out permanece às 12:00h e ofereça guardar a bagagem na recepção se precisar.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'IMOVEL_INDISPONIVEL_SEM_VAGAS',
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      if (!args.confirmacao_hospede) {
        const msg =
          `Informe ao hóspede com entusiasmo que a Oferta de Domingo Sem Pressa ESTÁ DISPONÍVEL para o ${reserva.nome_imovel}!\n` +
          `Destaque que por apenas R$ ${promotionalPrice.toFixed(2)} (uma economia de R$ ${economia.toFixed(2)} em relação à diária normal de R$ ${normalRate.toFixed(2)}), ` +
          `ele pode aproveitar o domingo sem hora para sair e ganha o pernoite bônus para sair somente na segunda-feira até às 12:00h.\n` +
          `Pergunte se ele confirma o interesse para você gerar o código PIX de R$ ${promotionalPrice.toFixed(2)} com garantia de pré-reserva por 30 minutos.`;
        return {
          status: 'SIMULACAO_AGUARDANDO_CONFIRMACAO',
          dados: {
            reserva_id: reserva.id,
            imovel: reserva.nome_imovel,
            data_checkout_atual: checkoutDateStr,
            nova_data_checkout: segundaStr,
            horario_limite_bonus: '12:00',
            valor_promocional: promotionalPrice,
            valor_normal: normalRate,
            economia,
            hold_minutos: 30,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const cleanResIdTx = String(reserva.id || 'RES').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      let txid = `UPSELLSUN${cleanResIdTx}${String(Date.now()).slice(-6)}`.slice(0, 25);
      let pixPayload = '';
      let pixIsDynamic = false;
      if (typeof globalThis.createInterPixCob === 'function') {
        try {
          const interRes = await globalThis.createInterPixCob({
            amount: promotionalPrice,
            description: `Oferta Domingo Sem Pressa - ${reserva.nome_imovel} (${reserva.id})`,
            debtorName: context.hospede?.nome || targetRes?.guestName || 'Hospede CorpFlats',
            debtorDocument: targetRes?.guestDoc || targetRes?.guestCpf || '',
            reservationCode: String(reserva.id || ''),
            expirationSeconds: 1800,
          });
          if (interRes?.pixCopiaECola) {
            pixPayload = interRes.pixCopiaECola;
            txid = interRes.txid || txid;
            pixIsDynamic = true;
          }
        } catch (_) {}
      }
      if (!pixPayload) {
        const formatTag = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
        pixPayload = formatTag('00', '01') +
          formatTag('26', `${formatTag('00', 'br.gov.bcb.pix')}${formatTag('01', '47964813000165')}`) +
          formatTag('52', '0000') +
          formatTag('53', '986') +
          formatTag('54', promotionalPrice.toFixed(2)) +
          formatTag('58', 'BR') +
          formatTag('59', 'CORPFLATS LTDA') +
          formatTag('60', 'CAMPOS') +
          formatTag('62', formatTag('05', txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || '***'));
        const toCrc = `${pixPayload}6304`;
        let crc = 0xffff;
        for (let i = 0; i < toCrc.length; i++) {
          crc ^= toCrc.charCodeAt(i) << 8;
          for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
            else crc = (crc << 1) & 0xffff;
          }
        }
        pixPayload = `${toCrc}${crc.toString(16).toUpperCase().padStart(4, '0')}`;
      }

      const now = new Date();
      const holdExpiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();

      if (targetRes) {
        const prevTxHistory = [
          ...(Array.isArray(targetRes.pendingSundayUpsell?.txidHistory) ? targetRes.pendingSundayUpsell.txidHistory : []),
          targetRes.pendingSundayUpsell?.txid,
        ].filter(Boolean);
        const txidHistory = Array.from(new Set([...prevTxHistory, txid]));
        const originalCreatedAt = targetRes.pendingSundayUpsell?.createdAt || now.toISOString();
        targetRes.pendingSundayUpsell = {
          txid,
          txidHistory,
          pixIsDynamic,
          pixCopiaECola: pixPayload,
          discountPercent,
          promotionalPrice,
          normalDailyRate: normalRate,
          originalCheckoutDate: checkoutDateStr,
          targetCheckoutDate: segundaStr,
          originalCheckoutTime: '12:00',
          targetCheckoutTime: '12:00',
          expiresAt: holdExpiresAt,
          createdAt: originalCreatedAt,
          reactivatedAt: targetRes.pendingSundayUpsell ? now.toISOString() : undefined,
          status: 'pending_payment',
          isSilentUpsellHold: true,
          incomingReservationId: incomingSameDayRes ? (incomingSameDayRes.code || incomingSameDayRes.id) : null,
          alternateFlatNumber: alternativeFlatForIncoming ? String(alternativeFlatForIncoming.number) : null,
          alternateFlatId: alternativeFlatForIncoming ? alternativeFlatForIncoming.id : null,
        };

        targetRes.pendingModification = {
          status: 'awaiting_payment',
          type: 'sunday_upsell',
          newCheckoutDate: segundaStr,
          newCheckoutTime: '12:00',
          expiresAt: holdExpiresAt,
          isSilentUpsellHold: true,
        };

        targetRes.isSilentUpsellHold = true;
        targetRes.holdExpiresAt = holdExpiresAt;
        targetRes.updatedAt = now.toISOString();

        if (typeof context.runtime?.saveDatabase === 'function') {
          await context.runtime.saveDatabase();
        }
      }

      const msgSucesso =
        `Confirme com entusiasmo que a Oferta de Domingo Sem Pressa foi ativada com pré-reserva garantida por 30 minutos para o ${reserva.nome_imovel}!\n` +
        `Apresente em um parágrafo acolhedor que o check-out fica livre no domingo com extensão para pernoite até segunda às 12:00h.\n` +
        `Informe o valor promocional de R$ ${promotionalPrice.toFixed(2)} e que o pagamento deve ser realizado via PIX em até 30 minutos para confirmação definitiva no sistema.\n` +
        `IMPORTANTE: Envie o código PIX Copia e Cola (${pixPayload}) em um parágrafo isolado para que o hóspede possa copiar com apenas um toque no celular.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: reserva.id,
          valor_promocional: promotionalPrice,
          pix_copia_e_cola: pixPayload,
          txid,
          hold_minutos: 30,
          validade_hold: holdExpiresAt,
          nova_data_checkout: segundaStr,
          horario_checkout_bonus: '12:00',
        },
        instrucao_para_ia: msgSucesso,
        instrucao_resposta_ia: msgSucesso,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Desconhecido',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar ofertar_domingo_sem_pressa: ${error?.message || error}`,
        context,
      });

      const msgErro =
        'Peça sinceras desculpas ao hóspede informando que o sistema apresentou uma instabilidade momentânea ao gerar a cobrança, ' +
        'mas que você já notificou a gerência no WhatsApp para enviar o link promocional em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msgErro,
        instrucao_resposta_ia: msgErro,
      };
    }
  },
};

function normalizeOtaCodeForLookup(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^#+/, '')
    .replace(/[^A-Z0-9_-]/g, '');
}

function stripOtaCodePrefix(code) {
  return normalizeOtaCodeForLookup(code).replace(/^(?:ABB|BDC|AIRBNB|BOOKING|CHX)[-_:]?/, '');
}

function formatIsoDateBrShort(isoDate) {
  const s = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}

export const vincularReservaPorCodigoTool = {
  name: 'vincular_reserva_por_codigo',
  description:
    'Localiza uma reserva existente (Airbnb, Booking.com ou direta) pelo código da reserva (ex: HMJ3DTXN39, 6021533858, RES-511-7790) ' +
    'ou por canal + nome do titular + data de check-in, cadastra/vincula o WhatsApp atual do hóspede na reserva ' +
    'e dispara imediatamente as mensagens oficiais da régua (boas-vindas, Manual do Hóspede em PDF e link do Pré-Check-in Digital). ' +
    'Chame IMEDIATAMENTE sempre que um cliente enviar um código de reserva (ex: "Airbnb HMJ3DTXN39") ou avisar que acabou de reservar pela OTA.',
  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],
  parametersSchema: {
    type: 'OBJECT',
    properties: {
      codigo_reserva: {
        type: 'STRING',
        description:
          'Código da reserva informado pelo hóspede (ex: HMJ3DTXN39 do Airbnb, número de confirmação da Booking.com como 6021533858, ou código interno RES-511-7790). Remova prefixos como # ou o nome da plataforma.',
      },
      canal: {
        type: 'STRING',
        description: 'Canal/plataforma mencionado pelo hóspede, se houver (ex: airbnb, booking, site, whatsapp).',
      },
      nome_titular: {
        type: 'STRING',
        description: 'Nome completo ou parcial do titular da reserva, se informado.',
      },
      data_checkin: {
        type: 'STRING',
        description: 'Data de check-in mencionada (YYYY-MM-DD ou natural, ex: hoje, amanhã, 12/12), caso o hóspede não tenha o código.',
      },
    },
    required: [],
  },
  async execute(args, context) {
    try {
      const db = context.runtime?.db;
      const reservations = Array.isArray(db?.reservations) ? db.reservations : [];
      const senderDigits = normalizePhoneDigits(context.telefone_remetente || '');
      const todayIso = String(context.data_hora_atual || getBrasiliaIsoAndDate().isoNow).slice(0, 10);
      const nowMs = Date.now() + Number(globalThis.__simulatedTimeOffsetMs || 0);
      const baseUrl = String(
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && (process.env?.APP_BASE_URL || process.env?.SERVER_BASE_URL)) ||
        'https://corpflats.com.br'
      ).replace(/\/+$/, '');

      const rawCodeInput = String(args?.codigo_reserva || '').trim();
      const normalizedCode = normalizeOtaCodeForLookup(rawCodeInput);
      const strippedCode = stripOtaCodePrefix(normalizedCode);
      const channelHint = String(args?.canal || '').toLowerCase().trim();
      const guestNameHint = String(args?.nome_titular || '').trim();
      const resolvedCheckinHint = args?.data_checkin
        ? resolveNaturalDateInput(String(args.data_checkin), context.data_hora_atual)
        : '';

      if (!normalizedCode && !guestNameHint && !resolvedCheckinHint) {
        const msgInsuf =
          'Peça com cordialidade ao hóspede o código da reserva (ex.: código do Airbnb começando com HM, número da Booking.com ou código RES-) — ou o nome do titular junto com a data de check-in — para localizar a reserva e enviar o link do Pré-Check-in Digital agora mesmo.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO',
          instrucao_para_ia: msgInsuf,
          instrucao_resposta_ia: msgInsuf,
        };
      }

      if (!senderDigits || senderDigits.length < 10) {
        const msgNoPhone =
          'Peça educadamente ao hóspede para confirmar o número de WhatsApp com DDD para vincularmos a reserva.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'TELEFONE_REMETENTE_INVALIDO',
          instrucao_para_ia: msgNoPhone,
          instrucao_resposta_ia: msgNoPhone,
        };
      }

      const reservationMatchesCode = (r) => {
        if (!r || !normalizedCode) return false;
        const cands = [
          r.otaReservationCode,
          r.ota_reservation_code,
          r.externalOrderId,
          r.wbpBookingId,
          r.channexUniqueId,
          r.code,
          r.reservationCode,
        ]
          .filter(Boolean)
          .map((v) => normalizeOtaCodeForLookup(String(v)));
        return cands.some(
          (c) =>
            c === normalizedCode ||
            (strippedCode.length >= 6 && stripOtaCodePrefix(c) === strippedCode)
        );
      };

      const normSimple = (s) =>
        String(s || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .trim();

      let targetRes = null;
      let matchedBy = null;

      // 1. Busca exata por código (OTA ou PMS), priorizando reservas ativas/futuras
      if (normalizedCode) {
        const codeMatches = reservations.filter(reservationMatchesCode);
        const activeCodeMatches = codeMatches.filter((r) => isReservationActiveOrFuture(r, todayIso, nowMs));
        if (activeCodeMatches.length > 0) {
          targetRes = activeCodeMatches[0];
          matchedBy = 'codigo';
        } else if (codeMatches.length > 0) {
          const endedRes = codeMatches[0];
          const endedSt = String(endedRes.status || '').toLowerCase().trim();
          const msgEnded =
            `Explique com cordialidade ao hóspede que localizamos a reserva com o código *${rawCodeInput || normalizedCode}*, ` +
            `mas ela consta como encerrada/cancelada no sistema (status: ${endedSt || 'encerrada'}, check-out ${formatIsoDateBrShort(endedRes.checkoutDate)}). ` +
            `Caso ele tenha uma nova reserva ativa, peça o novo código para vincularmos agora mesmo.`;
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'RESERVA_ENCERRADA_OU_CANCELADA',
            dados: {
              codigo_informado: normalizedCode,
              reserva_id: endedRes.code || String(endedRes.id),
              status_reserva: endedSt || 'encerrada',
            },
            instrucao_para_ia: msgEnded,
            instrucao_resposta_ia: msgEnded,
          };
        }
      }

      // 2. Fallback seguro sem código (#INS-127 / LGPD): SOMENTE quando houver data de check-in explícita
      // E nome completo compatível (>= 2 tokens distintos ou nome único exato), em match único de reserva ativa/futura SEM telefone cadastrado.
      if (!targetRes && (guestNameHint || resolvedCheckinHint)) {
        const nameToUse = guestNameHint || context.runtime?.conversation?.name || '';
        const nameTokens = Array.from(
          new Set(
            normSimple(nameToUse)
              .split(/\s+/)
              .filter((t) => t.length >= 3 && !['de', 'da', 'do', 'dos', 'das', 'para', 'com'].includes(t))
          )
        );

        if (!resolvedCheckinHint || nameTokens.length === 0) {
          const msgNeedSecondFactor =
            'Para segurança dos dados da reserva (LGPD), explique com cordialidade que sem o código da reserva precisamos confirmar o *nome completo do titular (nome e sobrenome)* e a *data de check-in* — ou, de forma ainda mais rápida, o *código da reserva* (ex.: código do Airbnb começando com HM, número da Booking.com ou código RES-).';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO',
            dados: {
              canal: channelHint || null,
              possui_data_checkin: Boolean(resolvedCheckinHint),
              tokens_nome: nameTokens.length,
            },
            instrucao_para_ia: msgNeedSecondFactor,
            instrucao_resposta_ia: msgNeedSecondFactor,
          };
        }

        const activePool = reservations.filter((r) => {
          if (!isReservationActiveOrFuture(r, todayIso, nowMs)) return false;
          const existingPh = normalizePhoneDigits(
            r.guestPhone || r.whatsappPhone || r.phone || r.guests?.[0]?.phone || ''
          );
          if (existingPh.length >= 8 && !phonesMatch(existingPh, senderDigits)) return false;
          if (channelHint) {
            const rc = String(r.channel || r.source || '').toLowerCase();
            if (channelHint.includes('airbnb') && !rc.includes('airbnb')) return false;
            if (channelHint.includes('booking') && !rc.includes('booking')) return false;
          }
          if (String(r.checkinDate || '').slice(0, 10) !== resolvedCheckinHint) {
            return false;
          }
          const resTokens = Array.from(
            new Set(
              normSimple(r.guestName || '')
                .split(/\s+/)
                .filter((t) => t.length >= 3 && !['de', 'da', 'do', 'dos', 'das', 'para', 'com'].includes(t))
            )
          );
          if (resTokens.length === 0) return false;
          const matchedTokCount = nameTokens.filter((tk) => resTokens.includes(tk)).length;
          const requiredMatches = resTokens.length >= 2 ? 2 : 1;
          if (matchedTokCount < requiredMatches) return false;
          return true;
        });

        if (activePool.length === 1) {
          targetRes = activePool[0];
          matchedBy = 'nome_e_data';
        } else if (activePool.length > 1) {
          const msgAmbig =
            'Informe com cordialidade que há mais de uma reserva compatível no sistema para estes dados e peça o código da reserva (ex.: código do Airbnb começando com HM ou número da Booking.com) para vincular corretamente o seu WhatsApp.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'AMBIGUIDADE_VINCULO_OTA',
            instrucao_para_ia: msgAmbig,
            instrucao_resposta_ia: msgAmbig,
          };
        } else if (nameTokens.length < 2) {
          const msgNeedFullName =
            'Para segurança dos dados (LGPD), peça gentilmente o *nome completo (nome e sobrenome)* do titular ou o *código da reserva* (ex.: código do Airbnb começando com HM ou número da Booking.com) para concluir o vínculo.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO',
            dados: {
              canal: channelHint || null,
              possui_data_checkin: true,
              tokens_nome: nameTokens.length,
            },
            instrucao_para_ia: msgNeedFullName,
            instrucao_resposta_ia: msgNeedFullName,
          };
        }
      }

      if (!targetRes) {
        await notifyAdminWhatsApp({
          nivel_urgencia: 'BAIXA',
          categoria: 'VINCULO_CODIGO_NAO_ENCONTRADO',
          hospede_nome: guestNameHint || context.hospede?.nome || context.runtime?.conversation?.name || 'Hóspede',
          telefone: context.telefone_remetente,
          resumo:
            `Hóspede tentou vincular reserva OTA/PMS via WhatsApp (${normalizedCode || 'sem código'}` +
            `${channelHint ? `, canal=${channelHint}` : ''}${guestNameHint ? `, nome=${guestNameHint}` : ''}` +
            `${resolvedCheckinHint ? `, check-in=${resolvedCheckinHint}` : ''}), mas nenhuma reserva ativa compatível foi encontrada no sistema.`,
          context,
        });
        const msgNotFound =
          `Explique com cordialidade que ainda não localizamos uma reserva ativa com ` +
          `${normalizedCode ? `o código *${normalizedCode}*` : 'os dados informados'} no sistema. ` +
          `Caso a reserva tenha acabado de ser concluída na plataforma, ela pode levar alguns instantes para sincronizar; peça gentilmente que confirme o código da reserva (ou o nome completo do titular e a data de check-in) e avise que nossa equipe já foi notificada para conferir.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'CODIGO_RESERVA_NAO_ENCONTRADO',
          dados: {
            codigo_informado: normalizedCode || null,
            canal: channelHint || null,
          },
          instrucao_para_ia: msgNotFound,
          instrucao_resposta_ia: msgNotFound,
        };
      }

      const resCode = String(targetRes.code || targetRes.reservationCode || `RES-${targetRes.flatNumber || 'SN'}-${targetRes.id}`);
      const otaCode = String(targetRes.otaReservationCode || targetRes.ota_reservation_code || '').trim();
      const canalLabel = formatReservationChannelLabel(targetRes);
      const checkinBr = formatIsoDateBrShort(targetRes.checkinDate);
      const checkoutBr = formatIsoDateBrShort(targetRes.checkoutDate);
      const linkPreCheckin = `${baseUrl}/pre-checkin/${resCode}`;

      const existingPhone = normalizePhoneDigits(
        targetRes.guestPhone || targetRes.whatsappPhone || targetRes.phone || targetRes.guests?.[0]?.phone || ''
      );

      // Trava de segurança: nunca sobrescrever silenciosamente uma reserva que já possui OUTRO telefone cadastrado
      if (existingPhone && existingPhone.length >= 8 && !phonesMatch(existingPhone, senderDigits)) {
        await notifyAdminWhatsApp({
          nivel_urgencia: 'MEDIA',
          categoria: 'VINCULO_RESERVA_TELEFONE_DIVERGENTE',
          hospede_nome: targetRes.guestName || 'Hóspede',
          telefone: context.telefone_remetente,
          imovel: targetRes.flatNumber ? `Flat ${targetRes.flatNumber}` : undefined,
          resumo:
            `O WhatsApp +${senderDigits} informou o código ${otaCode || resCode} (reserva ${resCode}, titular ${targetRes.guestName || 'N/D'}), ` +
            `mas a reserva já possui outro telefone cadastrado (${existingPhone}). Verificar se é o titular usando outro número ou acompanhante.`,
          context,
        });

        const msgConflict =
          `Informe com cordialidade ao hóspede que localizamos a reserva *${otaCode || resCode}* (${canalLabel}), ` +
          `porém ela já consta vinculada a outro número de WhatsApp no sistema. ` +
          `Por segurança, não alteramos o cadastro automaticamente e já avisamos nossa recepção/gerência para confirmar e liberar seu atendimento em instantes. ` +
          `Pergunte gentilmente se ele é o titular usando outro WhatsApp ou acompanhante da hospedagem.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'RESERVA_JA_POSSUI_OUTRO_TELEFONE',
          dados: {
            reserva_id: resCode,
            codigo_ota: otaCode || null,
            canal: canalLabel,
          },
          instrucao_para_ia: msgConflict,
          instrucao_resposta_ia: msgConflict,
        };
      }

      const rawRtSend = context.runtime?.sendZapiMessage;
      const sendZapiAdapter = typeof rawRtSend === 'function'
        ? (rawRtSend === sendZapiMessage
            ? sendZapiMessage
            : async (cfg, payload) => {
                if (rawRtSend.length >= 3 && payload && typeof payload === 'object') {
                  return await rawRtSend(payload.phone, payload.message, payload);
                }
                return await rawRtSend(cfg, payload);
              })
        : sendZapiMessage;

      const alreadySamePhone = Boolean(existingPhone && phonesMatch(existingPhone, senderDigits));
      let rulerDispatched = false;
      let dispatchedStages = [];

      if (!alreadySamePhone) {
        const updateRes = await updateGuestPhoneAndResendInstructions(
          db,
          {
            reservation: targetRes,
            guestIndex: 1,
            guestName: targetRes.guestName || undefined,
            newPhone: senderDigits,
            baseUrl,
            skipWhatsAppValidation: true,
            actor: { name: 'Sofia IA', role: 'system', type: 'ai' },
            source: `WhatsApp Sofia IA (Vínculo ${matchedBy === 'codigo' ? 'por Código OTA' : 'por Nome e Check-in'})`,
          },
          {
            saveDatabase: context.runtime?.saveDatabase,
            sendZapiMessage: sendZapiAdapter,
            ...(rawRtSend === sendZapiMessage || !rawRtSend ? { sendZapiDocument } : {}),
            hasPdfAlreadyBeenSentOrInFlight,
            evaluateSelfCheckinEligibility,
            checkZapiPhoneExists: context.runtime?.checkZapiPhoneExists || globalThis.__corpflatsCheckZapiPhoneExists || checkZapiPhoneExists,
            appendMessageToConversation: context.runtime?.appendMessageToConversation || appendMessageToConversation,
            createNotification: context.runtime?.createNotification || globalThis.__corpflatsCreateNotification,
            dispatchCatchUpGuestRulerMessages,
            scheduleUpcomingReservationTriggers,
            suppressExternalSend: Boolean(context.runtime?.suppressExternalSend),
          }
        );

        if (!updateRes.ok) {
          const msgErr =
            `Explique educadamente que localizamos a reserva *${otaCode || resCode}*, mas ocorreu um bloqueio ao cadastrar seu telefone (${updateRes.error || 'erro de validação'}) e nossa recepção já foi notificada.`;
          await notifyAdminWhatsApp({
            nivel_urgencia: 'MEDIA',
            categoria: 'ERRO_VINCULO_RESERVA_OTA',
            hospede_nome: targetRes.guestName || 'Hóspede',
            telefone: context.telefone_remetente,
            imovel: targetRes.flatNumber ? `Flat ${targetRes.flatNumber}` : undefined,
            resumo: `Falha ao vincular WhatsApp +${senderDigits} à reserva ${resCode} (${otaCode || 'sem código OTA'}): ${updateRes.error || updateRes.code}`,
            context,
          });
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: updateRes.code || 'FALHA_ATUALIZACAO_TELEFONE',
            instrucao_para_ia: msgErr,
            instrucao_resposta_ia: msgErr,
          };
        }

        rulerDispatched = Boolean(updateRes.whatsappDispatched);
        dispatchedStages = Array.isArray(updateRes.resendResult?.dispatchedStages)
          ? updateRes.resendResult.dispatchedStages
          : [];
      } else {
        // Telefone já estava na reserva — garante que a régua inicial seja disparada caso ainda não tenha saído
        if (!context.runtime?.suppressExternalSend && typeof dispatchCatchUpGuestRulerMessages === 'function') {
          const catchUp = await dispatchCatchUpGuestRulerMessages(
            db,
            context.runtime?.saveDatabase,
            targetRes,
            {
              baseUrl,
              onlyGuestIndices: [1],
              forceResendInstructions: false,
            }
          );
          dispatchedStages = Array.isArray(catchUp?.dispatchedStages) ? catchUp.dispatchedStages : [];
          rulerDispatched = dispatchedStages.length > 0;
          if (typeof scheduleUpcomingReservationTriggers === 'function') {
            try {
              scheduleUpcomingReservationTriggers(db, context.runtime?.saveDatabase);
            } catch (_) {}
          }
        }
      }

      // Garante vínculo no CRM caso a reserva tenha vindo da OTA com guest sem telefone
      if (Array.isArray(db?.guests) && targetRes.guestId) {
        const crmG = db.guests.find((g) => g && String(g.id) === String(targetRes.guestId));
        if (crmG && !normalizePhoneDigits(crmG.whatsapp || crmG.phone || '')) {
          crmG.phone = senderDigits;
          crmG.whatsapp = senderDigits;
          crmG.updatedAt = new Date().toISOString();
        }
      }

      // Consome eventual veículo pré-capturado nesta conversa antes do vínculo da reserva
      let consumedVehiclePlate = null;
      if (typeof globalThis.consumePendingVehicleForPhone === 'function' && !targetRes.vehiclePlate) {
        try {
          const pendingVeh = globalThis.consumePendingVehicleForPhone(db, senderDigits, {
            guestId: targetRes.guestId || null,
            guestName: targetRes.guestName || '',
          });
          if (pendingVeh?.plate) {
            targetRes.vehicle = { ...pendingVeh, updatedAt: new Date().toISOString() };
            targetRes.vehiclePlate = pendingVeh.plate;
            targetRes.vehicleBrand = pendingVeh.brand || '';
            targetRes.vehicleModel = pendingVeh.model || '';
            targetRes.vehicleColor = pendingVeh.color || '';
            consumedVehiclePlate = pendingVeh.plate;
            if (typeof globalThis.triggerGarageEmailNotification === 'function') {
              globalThis.triggerGarageEmailNotification(db, null, targetRes, targetRes.vehicle, {
                trigger: 'ota_link_pending_vehicle',
                source: 'Sofia IA (Veículo Pré-Capturado após Vínculo OTA)',
              });
            }
          }
        } catch (_) {}
      }

      if (typeof context.runtime?.saveDatabase === 'function') {
        try {
          await Promise.resolve(context.runtime.saveDatabase('sofia_ota_reservation_linked'));
        } catch (_) {}
      }

      const firstNameGuest = String(targetRes.guestName || 'Hóspede').trim().split(/\s+/)[0] || 'Hóspede';
      const displayCode = otaCode ? `${otaCode} (${resCode})` : resCode;
      const msgOk =
        `Confirme com cordialidade ao hóspede *${firstNameGuest}* que você localizou a reserva *${displayCode}* via *${canalLabel}* ` +
        `(check-in em ${checkinBr} e check-out em ${checkoutBr}) e vinculou este WhatsApp ao cadastro da hospedagem. ` +
        (rulerDispatched
          ? `Avise que as mensagens oficiais de boas-vindas com o Manual do Hóspede e o link seguro do Pré-Check-in Digital (${linkPreCheckin}) já foram disparadas aqui no WhatsApp e todas as próximas orientações da estadia seguirão automaticamente por aqui.`
          : `Envie diretamente o link seguro do Pré-Check-in Digital (${linkPreCheckin}) e avise que todas as orientações da sua estadia passarão a chegar automaticamente neste WhatsApp.`) +
        (consumedVehiclePlate ? ` Mencione também que o veículo placa *${consumedVehiclePlate}* que ele havia informado já foi vinculado à reserva.` : '');

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: resCode,
          raw_id: targetRes.id ?? null,
          codigo_ota: otaCode || null,
          canal_reserva: canalLabel,
          nome_titular: targetRes.guestName || '',
          flat_numero: String(targetRes.flatNumber || ''),
          data_checkin: String(targetRes.checkinDate || '').slice(0, 10),
          data_checkout: String(targetRes.checkoutDate || '').slice(0, 10),
          telefone_vinculado: senderDigits,
          ja_vinculado_anteriormente: alreadySamePhone,
          whatsapp_regua_disparada: rulerDispatched,
          etapas_regua_disparadas: dispatchedStages,
          link_pre_checkin: linkPreCheckin,
          matched_by: matchedBy,
          ...(consumedVehiclePlate ? { placa_veiculo_vinculada: consumedVehiclePlate } : {}),
        },
        instrucao_para_ia: msgOk,
        instrucao_resposta_ia: msgOk,
      };
    } catch (error) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar vincular_reserva_por_codigo: ${error?.message || error}`,
        context,
      });
      const msgErro =
        'Peça desculpas ao hóspede informando uma instabilidade momentânea ao localizar e vincular a reserva e avise que nossa recepção já foi notificada para enviar seu link de Pré-Check-in em instantes.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msgErro,
        instrucao_resposta_ia: msgErro,
      };
    }
  },
};

export const ALL_AGENT_TOOLS = [
  consultarFlatsCaracteristicasTool,
  consultarDisponibilidadeTool,
  calcularOrcamentoTool,
  gerarLinkReservaTool,
  vincularReservaPorCodigoTool,
  consultarDetalhesReservaTool,
  atualizarDadosHospedeTool,
  solicitarEarlyCheckinTool,
  solicitarLateCheckoutTool,
  alterarDatasReservaTool,
  estenderEstadiaTool,
  solicitarLimpezaExtraTool,
  abrirChamadoManutencaoTool,
  gerenciarNotaFiscalNfseTool,
  resolverProblemaCartaoNfcTool,
  autorizarVisitaTemporariaTool,
  processarCancelamentoTool,
  enviarMidiaUnidadeTool,
  consultarAchadosEPerdidosTool,
  notificarAdministradorTool,
  ofertarDomingoSemPressaTool,
];

export function getToolsForState(estado = 'COMERCIAL_VENDAS') {
  return ALL_AGENT_TOOLS.filter((tool) => tool.allowedStates.includes(estado));
}

export function getGeminiFunctionDeclarationsForState(estado = 'COMERCIAL_VENDAS') {
  return getToolsForState(estado).map((tool) => {
    const schema = { ...(tool.parametersSchema || { type: 'OBJECT', properties: {} }) };
    if (Array.isArray(schema.required) && schema.required.length === 0) {
      delete schema.required;
    }
    return {
      name: tool.name,
      description: tool.description,
      parameters: schema,
    };
  });
}

export function isRegisteredAgentTool(toolName) {
  return ALL_AGENT_TOOLS.some((t) => t.name === toolName);
}

export async function executeRegisteredAgentTool(toolName, args, context) {
  const tool = ALL_AGENT_TOOLS.find((t) => t.name === toolName);
  if (!tool) {
    const msg = `A ferramenta '${toolName}' não existe no registro oficial. Informe ao hóspede que você encaminhará a solicitação para a recepção.`;
    return {
      status: 'ERRO_REQUER_HUMANO',
      status_normalizado: 'requer_intervencao_humana',
      codigo_regra_bloqueio: 'TOOL_NAO_ENCONTRADA',
      motivo_bloqueio: 'TOOL_NAO_ENCONTRADA',
      instrucao_para_ia: msg,
      instrucao_resposta_ia: msg,
    };
  }

  const res = await tool.execute(args || {}, context);
  const instrucao = res.instrucao_para_ia || res.instrucao_resposta_ia || '';
  const statusNorm =
    res.status === 'BLOQUEADO_PELA_REGRA'
      ? 'bloqueado_pela_regra'
      : res.status === 'ERRO_REQUER_HUMANO' || res.status === 'ADMINISTRADOR_NOTIFICADO'
      ? 'requer_intervencao_humana'
      : 'sucesso';
  return {
    ...res,
    status_normalizado: statusNorm,
    motivo_bloqueio: res.motivo_bloqueio || res.codigo_regra_bloqueio || undefined,
    instrucao_para_ia: instrucao,
    instrucao_resposta_ia: instrucao,
  };
}

export function ensureInstructionalToolResponse(actionName, rawResult) {
  if (!rawResult || typeof rawResult !== 'object') {
    const fallbackMsg =
      'Informe ao hóspede com cordialidade o resultado da consulta ou encaminhe para a recepção caso necessário.';
    return {
      status: 'SUCESSO_EXECUTADO',
      status_normalizado: 'sucesso',
      dados: { raw: rawResult },
      instrucao_para_ia: fallbackMsg,
      instrucao_resposta_ia: fallbackMsg,
    };
  }

  if (typeof rawResult.instrucao_para_ia === 'string' && rawResult.instrucao_para_ia.trim()) {
    const st = rawResult.status || 'SUCESSO_EXECUTADO';
    const statusNorm =
      st === 'BLOQUEADO_PELA_REGRA' || st === 'bloqueado_pela_regra'
        ? 'bloqueado_pela_regra'
        : st === 'ERRO_REQUER_HUMANO' || st === 'requer_intervencao_humana'
        ? 'requer_intervencao_humana'
        : 'sucesso';
    return {
      ...rawResult,
      status: st,
      status_normalizado: statusNorm,
      motivo_bloqueio: rawResult.motivo_bloqueio || rawResult.codigo_regra_bloqueio || undefined,
      instrucao_para_ia: rawResult.instrucao_para_ia,
      instrucao_resposta_ia: rawResult.instrucao_resposta_ia || rawResult.instrucao_para_ia,
    };
  }

  if (rawResult.error || rawResult.ok === false) {
    const errReason =
      rawResult.message || rawResult.error || 'Operação bloqueada ou indisponível no momento.';
    const isRuleBlock =
      rawResult.error === 'NO_AVAILABILITY' ||
      rawResult.error === 'FLAT_UNAVAILABLE' ||
      rawResult.error === 'INVALID_DATES' ||
      rawResult.available === false;
    const status = isRuleBlock
      ? 'BLOQUEADO_PELA_REGRA'
      : rawResult.requiresHandover
      ? 'ERRO_REQUER_HUMANO'
      : 'BLOQUEADO_PELA_REGRA';
    const instrucao =
      `A ferramenta '${actionName}' retornou: ${errReason}. ` +
      `Explique ao hóspede com empatia e naturalidade os fatos exatos acima, sem usar jargões técnicos.`;
    return {
      ...rawResult,
      status,
      status_normalizado: status === 'ERRO_REQUER_HUMANO' ? 'requer_intervencao_humana' : 'bloqueado_pela_regra',
      codigo_regra_bloqueio: String(rawResult.error || 'REGRA_BACKEND'),
      motivo_bloqueio: String(rawResult.message || rawResult.error || 'REGRA_BACKEND'),
      dados: rawResult,
      instrucao_para_ia: instrucao,
      instrucao_resposta_ia: instrucao,
    };
  }

  const summaryMsg =
    rawResult.message ||
    `Operação '${actionName}' executada com sucesso no backend. Utilize os valores e dados exatos retornados no objeto para responder ao hóspede de forma natural e objetiva no WhatsApp.`;

  return {
    ...rawResult,
    status: rawResult.status || 'SUCESSO_EXECUTADO',
    status_normalizado: 'sucesso',
    dados: rawResult.dados || rawResult,
    instrucao_para_ia: summaryMsg,
    instrucao_resposta_ia: summaryMsg,
  };
}

export function buildStaticToolGuidelinesBlock() {
  return [
    `# DIRETRIZES OBRIGATÓRIAS DE TOOL CALLING`,
    `1. Intenção -> Ferramenta: Chame imediatamente a tool adequada antes de responder para troca de flat em reserva já existente (\`reallocateReservationFlat\`), características/comodidades dos flats como micro-ondas, cama inteira, andar ou flat específico (\`consultar_flats_caracteristicas\`), vincular reserva OTA/código enviado pelo hóspede (\`vincular_reserva_por_codigo\`), veículo/garagem/e-mail/telefone (\`atualizar_dados_hospede\`), datas (\`alterar_datas_reserva\`, \`estender_estadia\`), horários (\`solicitar_early_checkin\`, \`solicitar_late_checkout\`), disponibilidade (\`consultar_disponibilidade\`), cotação (\`calcular_orcamento\`), fotos (\`enviar_midia_unidade\`), reserva/PIX (\`gerar_link_reserva\`), cartão NFC (\`resolver_problema_cartao_nfc\`), visita (\`autorizar_visita_temporaria\`), cancelamento (\`processar_cancelamento\`), limpeza (\`solicitar_limpeza_extra\`), manutenção (\`abrir_chamado_manutencao\`), achados (\`consultar_achados_e_perdidos\`) ou NFS-e/recibo (\`gerenciar_nota_fiscal_nfse\`). Nunca mande o cliente cadastrar veículo no link se já enviou os dados aqui.`,
    `2. Continuidade Multi-Turn & Despedidas: Em respostas curtas a uma pergunta anterior (datas, placa/cor/flat do carro, confirmação de \`alerta_email_incorreto\` ou correção em \`alertas_telefone_hospede_invalido\`), acione imediatamente a tool correspondente. Se o hóspede enviar apenas uma despedida curta ("Boa noite", "Obrigada", "Até lá") logo após você já ter encerrado o atendimento, retribua de forma breve e calorosa sem perguntar novamente "Como posso te ajudar hoje?".`,
    `3. Sem saudação repetida & Pré-Check-in já concluído: Em conversa em andamento, não repita "Olá, [Nome]!" nem se reapresente. Se \`status_pre_checkin_fnrh\` for \`CONCLUIDO\`, NUNCA peça nem sugira ao hóspede fazer ou "adiantar" o pré-check-in novamente. Se o hóspede já estiver em \`PRE_CHECKIN\` com reserva confirmada e pedir um flat específico (ex: "Gostaria do flat 907"), trate como troca de flat da reserva atual via \`reallocateReservationFlat\` — NUNCA abra fluxo de nova reserva nem pergunte hóspedes/café/cama sem ele pedir explicitamente uma 2ª reserva.`,
    `4. Acesso: Exclusivamente por Cartão NFC na recepção 24h (nunca mencione senha de porta).`,
    `5. Duas etapas: Para custos ou mudanças de data, simule primeiro (\`confirmacao_hospede: false\` / \`efetivar_alteracao: false\`) e só efetive após "sim" explícito.`,
    `6. Retorno Instrucional: Siga estritamente \`instrucao_para_ia\` e nunca contorne \`BLOQUEADO_PELA_REGRA\`.`,
    `7. Escalonamento: Em insistência após bloqueio, defeito físico ou frustração, chame \`notificar_administrador\`.`,
    `8. Privacidade Financeira & Pacotes: Com \`ocultar_financeiro: true\`, nunca informe valores, recibos, PIX ou NFS-e. Com \`pacote_multi_flat\`, use a visão consolidada do pacote (\`PKG-...\`). Se houver \`pacotes_vinculados_solicitante\` ou \`outras_reservas_ativas_ou_futuras\`, diferencie claramente a hospedagem pessoal do pacote e use \`consultar_detalhes_reserva\` com \`codigo_reserva\` quando o cliente perguntar sobre outro localizador.`,
    `9. Veracidade Absoluta (Anti-Alucinação): NUNCA afirme que cadastrou/atualizou placa, veículo, e-mail ou telefone sem antes executar \`atualizar_dados_hospede\` com sucesso neste turno. NUNCA confirme reserva nem diga que a garagem foi liberada se \`possui_reserva_ativa_ou_futura\` for \`false\` ou \`reserva_atual\` for \`null\` (estadias em \`ultima_reserva_encerrada\` são passadas e encerradas!).`,
  ].join('\n');
}

export function buildDynamicSessionStateBlock(context, manualImovel = '') {
  const jsonContext = buildContextoSessaoJson(context);
  const isoNow = context?.data_hora_atual || new Date().toISOString();
  const minuteIso = String(isoNow).replace(
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):\d{2}(?:\.\d+)?/,
    '$1'
  );
  const todayIso = String(isoNow).slice(0, 10);
  const tomorrowIso = addDaysIso(todayIso, 1);
  const estado = context?.estado_atual || 'COMERCIAL_VENDAS';
  const hasActiveOrFuture = Boolean(
    context?.possui_reserva_ativa_ou_futura !== false &&
    estado !== 'COMERCIAL_VENDAS' &&
    estado !== 'POS_CHECKOUT' &&
    (context?.reserva_atual || context?.reserva_ativa) &&
    context?.reserva_atual?.estadia_encerrada !== true
  );
  const modoLabel =
    estado === 'IN_STAY_CONCIERGE'
      ? 'IN_STAY_CONCIERGE (Em Estadia)'
      : estado === 'PRE_CHECKIN'
      ? 'PRE_CHECKIN (Reserva Futura)'
      : estado === 'POS_CHECKOUT'
      ? 'POS_CHECKOUT (Pós-Check-out — SEM RESERVA ATIVA/FUTURA)'
      : 'COMERCIAL_VENDAS (Lead/Cotação — SEM RESERVA ATIVA/FUTURA)';

  const noActiveReservationGuard = !hasActiveOrFuture
    ? [
        `# TRAVA DE VERACIDADE (SEM RESERVA ATIVA OU FUTURA NO SISTEMA):`,
        `- \`possui_reserva_ativa_ou_futura: false\` e \`reserva_atual: null\`.`,
        `- PROIBIDO confirmar reserva atual/futura ou tratar \`ultima_reserva_encerrada\` como reserva vigente!`,
        `- Se o cliente enviar um código de reserva (Airbnb \`HM...\`, Booking.com ou \`RES-...\`) ou informar que acabou de reservar pela OTA, chame IMEDIATAMENTE \`vincular_reserva_por_codigo\` para localizar a reserva, vincular este WhatsApp e disparar a régua oficial (Pré-Check-in Digital + Manual).`,
        `- Se o cliente enviar placa/veículo, chame \`atualizar_dados_hospede\` para salvar no cadastro dele (pré-captura) e informe claramente que ainda não há reserva ativa/futura cadastrada no sistema para este número.`,
      ].join('\n')
    : '';

  const preCheckinStateGuard = hasActiveOrFuture && estado === 'PRE_CHECKIN'
    ? [
        `# REGRAS ATIVAS DE RESERVA FUTURA (PRE_CHECKIN):`,
        `- Este hóspede JÁ possui reserva confirmada (${context?.reserva_atual?.id || context?.reserva_ativa?.id || ''}). Se ele pedir um número de flat específico (ex.: "Gostaria do flat 907"), use \`reallocateReservationFlat\` na reserva existente — NÃO trate como nova reserva nem pergunte hóspedes/café/cama.`,
        ...((context?.reserva_atual?.status_pre_checkin_fnrh === 'CONCLUIDO' || context?.reserva_ativa?.status_pre_checkin_fnrh === 'CONCLUIDO')
          ? [`- O Pré-Check-in Digital desta reserva JÁ ESTÁ CONCLUÍDO (\`CONCLUIDO\`): NÃO ofereça nem peça para o hóspede fazer/adiantar o pré-check-in novamente.`]
          : []),
      ].join('\n')
    : '';

  return [
    manualImovel ? `# MANUAL DO IMÓVEL\n${manualImovel}` : '',
    `# SESSÃO [${modoLabel}] | AGORA: ${minuteIso} | HOJE: ${todayIso} | AMANHÃ: ${tomorrowIso} | D+2: ${addDaysIso(todayIso, 2)}`,
    noActiveReservationGuard,
    preCheckinStateGuard,
    `# CONTEXTO DO HÓSPEDE (ZERO-ASK — não pergunte o que já consta abaixo):`,
    jsonContext,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStateRoutedPrompt(context, manualImovel = '') {
  return [
    buildStaticToolGuidelinesBlock(),
    buildDynamicSessionStateBlock(context, manualImovel),
  ]
    .filter(Boolean)
    .join('\n\n');
}
