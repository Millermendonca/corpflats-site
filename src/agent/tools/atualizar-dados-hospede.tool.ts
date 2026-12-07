// src/agent/tools/atualizar-dados-hospede.tool.ts

import { AgentToolDefinition, AgentToolResponse, ContextoSessaoInjetado } from '../types/tool-contract';
import { notifyAdminWhatsApp } from '../services/admin-notifier';
import {
  validateGuestEmailAddress,
  updateGuestEmailAndResendRecentPending,
} from '../../../artifacts/api-server/mail-service.mjs';
import {
  updateGuestPhoneAndResendInstructions,
} from '../../../artifacts/api-server/package-reservations-service.mjs';
import {
  sendZapiMessage,
  sendZapiDocument,
  appendMessageToConversation,
  checkZapiPhoneExists,
  dispatchCatchUpGuestRulerMessages,
  scheduleUpcomingReservationTriggers,
  hasPdfAlreadyBeenSentOrInFlight,
  evaluateSelfCheckinEligibility,
} from '../../../artifacts/api-server/zapi-service.mjs';

export interface AtualizarDadosHospedeArgs {
  cpf_cnpj?: string;
  email?: string;
  confirmar_email_atual?: boolean;
  telefone_hospede?: string;
  codigo_reserva_alvo?: string;
  nome_hospede_alvo?: string;
  indice_hospede_alvo?: number;
  horario_previsto_chegada?: string;
  placa_veiculo?: string;
  marca_veiculo?: string;
  modelo_veiculo?: string;
  cor_veiculo?: string;
  segundo_veiculo_adicional?: boolean;
  nomes_acompanhantes?: string[];
}

export function normalizeAndValidateVehiclePlate(rawPlate?: string | null): {
  valid: boolean;
  empty: boolean;
  normalized: string;
} {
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

function normDigitsSimple(phone?: string | null): string {
  return String(phone || '').replace(/\D+/g, '');
}

function phonesEndMatch(a?: string | null, b?: string | null): boolean {
  const da = normDigitsSimple(a);
  const db = normDigitsSimple(b);
  if (!da || !db || da.length < 8 || db.length < 8) return false;
  return da.endsWith(db.slice(-8)) || db.endsWith(da.slice(-8));
}

function normTextSimple(s?: string | null): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DUP_NAME_CONNECTORS = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);

function normGuestFullNameDup(raw?: string | null): string {
  const tokens = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => Boolean(t) && !DUP_NAME_CONNECTORS.has(t));
  if (tokens.length < 2) return '';
  const joined = tokens.join(' ');
  return joined.length >= 5 ? joined : '';
}

function normGuestDocDup(raw?: string | null): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  const digits = str.replace(/\D/g, '');
  const hasLetters = /[a-zA-Z]/.test(str);
  if (!hasLetters && digits.length === 11) {
    if (/^(\d)\1{10}$/.test(digits)) return '';
    return `CPF:${digits}`;
  }
  const alnum = str.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (alnum.length >= 5 && (hasLetters || alnum.length >= 7)) {
    return `DOC:${alnum}`;
  }
  return '';
}

export const atualizarDadosHospedeTool: AgentToolDefinition<AtualizarDadosHospedeArgs> = {
  name: 'atualizar_dados_hospede',

  description:
    'Atualiza os dados cadastrais e operacionais do hóspede, acompanhante, solicitante ou lead (CPF/CNPJ, e-mail, telefone/WhatsApp de hóspede em pacote ou reserva individual, ' +
    'horário previsto de chegada, placa/marca/modelo/cor do veículo para garagem — extraídos de texto, foto/print da placa/CRLV/locadora ou áudio — e nomes de acompanhantes). ' +
    'Ao receber a placa, cadastra imediatamente na reserva e aciona o gatilho oficial de autorização de garagem (envia na hora para estadias de hoje/em andamento ou programa para as 07h do check-in em reservas futuras). ' +
    'Se vier apenas modelo/cor sem placa, salva rascunho e solicita a placa. Quando o e-mail é atualizado, valida o novo endereço no sistema e reenvia automaticamente os e-mails pendentes recentes (não antigos). ' +
    'Quando o Solicitante informar ou corrigir o telefone WhatsApp de um hóspede, valida na Z-API, atualiza o cadastro, reenvia as instruções individuais sem valores e agenda os lembretes da estadia.',

  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE', 'POS_CHECKOUT'],

  parametersSchema: {
    type: 'object',
    properties: {
      cpf_cnpj: {
        type: 'string',
        description: 'CPF ou CNPJ informado pelo hóspede.',
      },
      email: {
        type: 'string',
        description:
          'Endereço de e-mail correto informado ou confirmado pelo hóspede (inclusive quando ele confirmar a sugestão ou repetir que o e-mail já cadastrado está correto).',
      },
      confirmar_email_atual: {
        type: 'boolean',
        description:
          'Passe TRUE quando houver alerta_email_incorreto ativo e o hóspede informar que o e-mail já cadastrado na reserva está correto ("esse mesmo", "está certo", "já recebi"), mesmo sem redigitar o endereço.',
      },
      telefone_hospede: {
        type: 'string',
        description:
          'Novo número de WhatsApp (com DDD) do hóspede informado pelo Solicitante para correção ou cadastro (ex: "22999887766").',
      },
      codigo_reserva_alvo: {
        type: 'string',
        description:
          'Código da reserva ou número do flat alvo quando o Solicitante gerencia vários flats — para telefone ou para veículo (ex: "RES-512-0302" ou "512").',
      },
      nome_hospede_alvo: {
        type: 'string',
        description:
          'Nome do hóspede cujo telefone ou veículo deve ser cadastrado/atualizado quando houver mais de um hóspede ou flat no pacote/reserva.',
      },
      indice_hospede_alvo: {
        type: 'number',
        description: 'Índice do hóspede na reserva (1, 2 ou 3) quando especificado.',
      },
      horario_previsto_chegada: {
        type: 'string',
        description: 'Horário previsto de chegada para o check-in no formato HH:MM.',
      },
      placa_veiculo: {
        type: 'string',
        description:
          'Placa do veículo informada por texto, foto/print ou áudio (ex: "ABC1D23" ou "ABC-1234"). Se o cliente informou apenas marca/modelo/cor e ainda não disse a placa, deixe vazio.',
      },
      marca_veiculo: {
        type: 'string',
        description: 'Marca do veículo (ex: Toyota, Honda, Jeep, VW).',
      },
      modelo_veiculo: {
        type: 'string',
        description: 'Modelo do veículo (ex: Corolla, Civic, Compass, Nivus).',
      },
      cor_veiculo: {
        type: 'string',
        description: 'Cor do veículo (ex: Prata, Preto, Branco, Cinza).',
      },
      segundo_veiculo_adicional: {
        type: 'boolean',
        description:
          'Passe TRUE SOMENTE quando o hóspede ou acompanhante pedir explicitamente para cadastrar um 2º veículo simultâneo extra no mesmo flat (além do carro já cadastrado). Passe FALSE (padrão) quando for 1º cadastro, complemento de modelo/cor ou substituição/troca de carro.',
      },
      nomes_acompanhantes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Lista com os nomes completos de acompanhantes informados na conversa.',
      },
    },
    required: [],
  },

  async execute(
    args: AtualizarDadosHospedeArgs,
    context: ContextoSessaoInjetado
  ): Promise<AgentToolResponse> {
    try {
      const reserva = context.reserva_ativa || context.reserva_atual;
      const db = context.runtime?.db;
      const camposAtualizados: string[] = [];

      // 0. Correção / atualização de telefone WhatsApp do hóspede (inclusive em outro flat do pacote via Solicitante)
      const rawNewGuestPhone = args.telefone_hospede !== undefined ? String(args.telefone_hospede).trim() : '';
      let phoneUpdateResult: any = null;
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

        const senderDigits = normDigitsSimple(context.telefone_remetente);
        const nowMsExec = Date.now() + Number((globalThis as any).__simulatedTimeOffsetMs || 0);
        const todayIsoPhone = String(context.data_hora_atual || new Date(nowMsExec).toISOString()).slice(0, 10);
        const activeRequesterReservations: any[] = db.reservations.filter((r: any) => {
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
            (phonesEndMatch(reqCand, senderDigits) || (r.requesterIsGuest1 && phonesEndMatch(r.guestPhone || r.phone, senderDigits)))
          );
          const matchesSessionRes = reserva ? String(r?.code || r?.reservationCode || r?.id || '') === reserva.id : false;
          return matchesSenderAsReq || matchesSessionRes;
        });

        const pendingCandidates: Array<{
          reservation: any;
          guestIndex: number;
          guestName: string;
          invalidPhone: string;
          code: string;
          flatNumber: string;
        }> = [];
        for (const r of activeRequesterReservations) {
          const reqList: any[] = Array.isArray(r.guestPhoneCorrectionRequests) ? r.guestPhoneCorrectionRequests : [];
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

        let resolvedTargetRes: any = null;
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
            const opcoes = filtered.map((c) => `*${c.guestName}* (Flat ${c.flatNumber} • ${c.code})`).join(', ');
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
            const nameMatches: Array<{ r: any; idx: number; nm: string }> = [];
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
            resolvedTargetRes = resPool[0] || (reserva ? db.reservations.find((r: any) => String(r?.code || r?.reservationCode || r?.id || '') === reserva.id) : null);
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

        const procEnv = (globalThis as any).process?.env;
        const baseUrlPhone = String(
          db?.settings?.baseUrl || procEnv?.APP_BASE_URL || procEnv?.SERVER_BASE_URL || 'https://corpflats.com.br'
        ).replace(/\/+$/, '');

        const rawRtSend = context.runtime?.sendZapiMessage;
        const sendZapiAdapter = typeof rawRtSend === 'function'
          ? (rawRtSend === (sendZapiMessage as any)
              ? sendZapiMessage
              : async (cfg: any, payload: any) => {
                  if (rawRtSend.length >= 3 && payload && typeof payload === 'object') {
                    return await rawRtSend(payload.phone, payload.message, payload);
                  }
                  return await (rawRtSend as any)(cfg, payload);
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
            saveDatabase: context.runtime?.saveDatabase as any,
            sendZapiMessage: sendZapiAdapter,
            ...(rawRtSend === (sendZapiMessage as any) || !rawRtSend
              ? { sendZapiDocument }
              : {}),
            hasPdfAlreadyBeenSentOrInFlight,
            evaluateSelfCheckinEligibility,
            checkZapiPhoneExists: context.runtime?.checkZapiPhoneExists || (globalThis as any).__corpflatsCheckZapiPhoneExists || checkZapiPhoneExists,
            appendMessageToConversation: context.runtime?.appendMessageToConversation || appendMessageToConversation,
            createNotification: context.runtime?.createNotification || (globalThis as any).__corpflatsCreateNotification,
            dispatchCatchUpGuestRulerMessages: context.runtime?.dispatchCatchUpGuestRulerMessages || dispatchCatchUpGuestRulerMessages,
            scheduleUpcomingReservationTriggers: context.runtime?.scheduleUpcomingReservationTriggers || scheduleUpcomingReservationTriggers,
            suppressExternalSend: Boolean(context.runtime?.suppressExternalSend),
          } as any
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
            ? ` Pergunte de forma gentil se o endereço correto seria *${emailValidation.suggestedEmail}*.`
            : ' Peça por gentileza que ele confira a digitação e envie o e-mail completo novamente.';
          const msgInvalido =
            `Explique educadamente ao hóspede que o sistema verificou o endereço "${rawCandidateEmail}" e identificou um erro (${emailValidation.message}). ` +
            `Por segurança, a alteração ainda não foi gravada.${sugestaoMsg}`;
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

      const senderDigitsForVeh = normDigitsSimple(context.telefone_remetente);
      const matchedGuestForVeh = Array.isArray(db?.guests) && senderDigitsForVeh
        ? db.guests.find((g: any) => phonesEndMatch(g?.phone || g?.whatsapp, senderDigitsForVeh))
        : null;
      const convObj: any = context.runtime?.conversation || null;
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

      const nowMsVeh = Date.now() + Number((globalThis as any).__simulatedTimeOffsetMs || 0);
      const todayIsoVeh = String(context.data_hora_atual || nowIso).slice(0, 10);
      const isResActiveOrFutureTs = (r: any): boolean => {
        if (!r) return false;
        if (r.isRoomMoveHistoricalSegment && String(r.checkoutDate || '').slice(0, 10) <= todayIsoVeh) return false;
        const st = String(r.status || '').toLowerCase().trim();
        if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired', 'no_show', 'concluida', 'concluída', 'checked_out', 'checkout', 'checkout_concluido', 'completed', 'finalizada', 'encerrada'].includes(st)) return false;
        if (r.checkoutCompleted || r.checkoutDone || r.checkedOut || r.earlyCheckout || r.actualCheckoutAt) return false;
        if (r.checkoutDate && String(r.checkoutDate).slice(0, 10) < todayIsoVeh) return false;
        const paySt = String(r.paymentStatus || '').toLowerCase().trim();
        const isPaidIt = ['paid', 'pago', 'pago_total', 'pago_integralmente', 'confirmado'].includes(paySt);
        const holdExp = r.expiresAt || r.holdExpiresAt;
        if ((st === 'pre_reserva' || st === 'pendente' || r.isPreReservation) && !isPaidIt && holdExp) {
          const expMs = new Date(holdExp).getTime();
          if (Number.isFinite(expMs) && expMs <= nowMsVeh) return false;
        }
        return true;
      };
      const sessionResRecordTs = reserva && Array.isArray(db?.reservations)
        ? db.reservations.find((r: any) => String(r?.code || r?.reservationCode || r?.id || '') === reserva.id) || null
        : null;
      const isSessionResActiveOrFutureTs = Boolean(
        reserva &&
        context.estado_atual !== 'POS_CHECKOUT' &&
        (reserva as any).estadia_encerrada !== true &&
        (sessionResRecordTs ? isResActiveOrFutureTs(sessionResRecordTs) : true)
      );

      let vehicleTargetRes: any = null;
      let vehicleGuestSlotNumber = Number(args.indice_hospede_alvo) > 0
        ? Number(args.indice_hospede_alvo)
        : (Number(reserva?.indice_hospede) > 0 ? Number(reserva?.indice_hospede) : 1);

      if (Array.isArray(db?.reservations) && (reserva || senderDigitsForVeh)) {
        const activeReqFlats: any[] = db.reservations.filter((r: any) => {
          if (!isResActiveOrFutureTs(r)) return false;
          const reqCand = r.requesterInfo?.whatsapp || r.requesterInfo?.phone || r.requesterPhone || '';
          return Boolean(
            senderDigitsForVeh &&
            (phonesEndMatch(reqCand, senderDigitsForVeh) ||
              (r.requesterIsGuest1 && phonesEndMatch(r.guestPhone || r.phone, senderDigitsForVeh)))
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
            const byCode = pool.filter((r: any) => {
              const rc = normTextSimple(r.code || r.reservationCode || '');
              const rf = normTextSimple(r.flatNumber || '');
              return rc === targetCodeVeh || rf === targetCodeVeh || rc.includes(targetCodeVeh);
            });
            if (byCode.length > 0) pool = byCode;
          }
          if (targetNameVeh && pool.length > 1) {
            const byName = pool.filter((r: any) => {
              const gArr = Array.isArray(r.guests) ? r.guests : [];
              const names = [r.guestName, ...gArr.map((g: any) => g?.name)].filter(Boolean);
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
              .map((r: any) => `*Flat ${r.flatNumber}* (${r.code || r.id} — ${r.guestName || 'A definir'})`)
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
                flats_ativos: pool.map((r: any) => ({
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
              .map((r: any) => `*Flat ${r.flatNumber}* (${r.code || r.id} — ${r.guestName || 'A definir'})`)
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

        if (!vehicleTargetRes && isSessionResActiveOrFutureTs) {
          vehicleTargetRes = sessionResRecordTs;
        }

        if (vehicleTargetRes && senderDigitsForVeh && Array.isArray(vehicleTargetRes.guests)) {
          const compIdx = vehicleTargetRes.guests.findIndex((g: any) => phonesEndMatch(g?.phone || g?.whatsapp, senderDigitsForVeh));
          if (compIdx >= 0 && !(Number(args.indice_hospede_alvo) > 0)) {
            vehicleGuestSlotNumber = compIdx + 1;
          }
        }
      }

      const draftSource: any =
        convObj?.pendingVehicleDraft ||
        vehicleTargetRes?.pendingVehicleDraft ||
        matchedGuestForVeh?.pendingVehicleDraft ||
        null;

      const existingPlateOnTarget = String(
        vehicleTargetRes?.vehicle?.plate || vehicleTargetRes?.vehiclePlate || ''
      )
        .toUpperCase()
        .trim();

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

      let cleanPlate = '';
      let resolvedBrand = cleanBrand;
      let resolvedModel = cleanModel;
      let resolvedColor = cleanColor;
      let savedPartialDraft: any = null;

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
        const existingVehObj: any = vehicleTargetRes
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
                id: db.guests.length > 0 ? Math.max(...db.guests.map((g: any) => Number(g.id) || 0)) + 1 : 1,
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

      const activeResForDupGuard: any =
        vehicleTargetRes ||
        (reserva && Array.isArray(db?.reservations)
          ? db.reservations.find(
              (r: any) => String(r?.code || r?.reservationCode || r?.id || '') === reserva.id
            )
          : null);

      if (Array.isArray(args.nomes_acompanhantes) && args.nomes_acompanhantes.length > 0) {
        const mainGuestNameRaw = activeResForDupGuard
          ? String(
              activeResForDupGuard.guestName ||
                activeResForDupGuard.guests?.[0]?.name ||
                context.hospede?.nome ||
                ''
            ).trim()
          : String(context.hospede?.nome || '').trim();
        const mainNorm = normGuestFullNameDup(mainGuestNameRaw);
        const seenCompNorms = new Set<string>();

        for (const rawComp of args.nomes_acompanhantes) {
          const compClean = String(rawComp || '').trim();
          const cNorm = normGuestFullNameDup(compClean);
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
        const candDocNorm = normGuestDocDup(args.cpf_cnpj);
        if (candDocNorm) {
          for (let idx = 2; idx <= 3; idx++) {
            const compSlot = activeResForDupGuard.guests[idx - 1];
            if (!compSlot || compSlot.informLater) continue;
            if (
              (idx === 2 && activeResForDupGuard.guest2InformLater) ||
              (idx === 3 && activeResForDupGuard.guest3InformLater)
            ) {
              continue;
            }
            const compDocNorm = normGuestDocDup(
              compSlot.cpf || compSlot.document || compSlot.passport || ''
            );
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
      let emailTargetRes: any = null;
      if (validatedEmail && Array.isArray(db?.reservations)) {
        const cleanCodeArg = String(args.codigo_reserva_alvo || '').trim().toUpperCase();
        if (cleanCodeArg) {
          emailTargetRes =
            db.reservations.find(
              (r: any) =>
                r &&
                !['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired'].includes(String(r.status || '').toLowerCase()) &&
                (String(r.code || r.reservationCode || '').trim().toUpperCase() === cleanCodeArg ||
                  String(r.flatNumber || '').trim().toUpperCase() === cleanCodeArg.replace(/^FLAT\s*/i, ''))
            ) || null;
        }
        if (!emailTargetRes && reserva) {
          const sessRes =
            db.reservations.find(
              (r: any) => String(r?.code || r?.reservationCode || r?.id || '') === reserva.id
            ) || null;
          if (sessRes && (sessRes.emailCorrectionRequest?.status === 'awaiting_reply' || sessRes.guestEmailInvalid)) {
            emailTargetRes = sessRes;
          }
        }
        if (!emailTargetRes && senderDigitsForVeh) {
          emailTargetRes =
            db.reservations.find((r: any) => {
              if (!r) return false;
              const st = String(r.status || '').toLowerCase();
              if (['cancelada', 'cancelado', 'cancelled', 'expirada', 'expired'].includes(st)) return false;
              if (!(r.emailCorrectionRequest?.status === 'awaiting_reply' || r.guestEmailInvalid)) return false;
              const cands = [
                r.emailCorrectionRequest?.phone,
                r.whatsappPhone,
                r.guestPhone,
                r.phone,
                ...(Array.isArray(r.guests) ? r.guests.flatMap((g: any) => [g?.whatsappPhone, g?.phone, g?.whatsapp]) : []),
              ];
              return cands.some((p: any) => phonesEndMatch(p, senderDigitsForVeh));
            }) || null;
        }
      }

      // CENÁRIO 1: Cliente sem reserva ativa/futura (Lead novo ou Ex-hóspede recorrente em POS_CHECKOUT)
      const hasActiveOrMatchedResTargetTs = Boolean(
        vehicleTargetRes || emailTargetRes || phoneUpdateResult || isSessionResActiveOrFutureTs
      );
      if (!hasActiveOrMatchedResTargetTs) {
        if (camposAtualizados.length === 0) {
          const msg =
            'Explique educadamente que não localizamos uma reserva ativa ou futura vinculada a este número no momento (NÃO confirme nenhuma reserva!) e pergunte se ele deseja fazer uma reserva ou informar os dados do veículo/cadastro.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'SEM_RESERVA_ATIVA',
            dados: { possui_reserva_ativa_ou_futura: false },
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }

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

        let foundExistingCrmGuestTs = false;
        let guestRec: any = null;

        if (db) {
          if (!Array.isArray(db.guests)) db.guests = [];
          guestRec = db.guests.find((g: any) =>
            [g?.phone, g?.whatsapp, g?.phoneNumber, g?.whatsappPhone].some((p) => phonesEndMatch(p, senderDigitsForVeh))
          );
          if (!guestRec) {
            const candName = normGuestFullNameDup(args.nome_hospede_alvo || context.hospede?.nome || convObj?.name);
            if (candName) {
              const nameHits = db.guests.filter((g: any) => normGuestFullNameDup(g?.fullName || g?.name) === candName);
              if (nameHits.length === 1) guestRec = nameHits[0];
            }
          }
          foundExistingCrmGuestTs = Boolean(guestRec);

          if (!guestRec && senderDigitsForVeh) {
            const fallbackNm = String(args.nome_hospede_alvo || context.hospede?.nome || convObj?.name || 'Cliente WhatsApp').trim();
            guestRec = {
              id: db.guests.length > 0 ? Math.max(...db.guests.map((g: any) => Number(g.id) || 0)) + 1 : 1,
              name: fallbackNm,
              fullName: fallbackNm,
              phone: senderDigitsForVeh,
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

          if (vehiclePayload && Array.isArray(db.pendingPreReservationProposals)) {
            for (const prop of db.pendingPreReservationProposals) {
              if (phonesEndMatch(prop?.guestPhone, senderDigitsForVeh) && prop.status === 'pending_manager') {
                prop.vehicle = vehiclePayload;
              }
            }
          }

          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }

        const cadastroRefTs = foundExistingCrmGuestTs
          ? `no seu cadastro conosco${guestRec?.fullName || guestRec?.name ? ` (*${guestRec.fullName || guestRec.name}*)` : ''}`
          : 'vinculado ao seu WhatsApp';

        if (savedPartialDraft && !vehiclePayload) {
          const descDraft = [savedPartialDraft.brand, savedPartialDraft.model, savedPartialDraft.color].filter(Boolean).join(' ');
          const msgDraftLead =
            `Confirme com simpatia que você já anotou o veículo (*${descDraft}*) ${cadastroRefTs}, mas informe com clareza que no momento ainda NÃO localizou nenhuma reserva ativa ou futura vinculada a este número (NUNCA confirme reserva!). Peça apenas a *placa* completa para deixar o cadastro pronto para quando a reserva for concluída.`;
          return {
            status: 'SUCESSO_EXECUTADO',
            dados: {
              reserva_id: null,
              possui_reserva_ativa_ou_futura: false,
              pre_captura_whatsapp: true,
              cadastro_crm_atualizado: foundExistingCrmGuestTs,
              aguardando_placa: true,
              rascunho_veiculo_salvo: savedPartialDraft,
              campos_atualizados: camposAtualizados,
            },
            instrucao_para_ia: msgDraftLead,
            instrucao_resposta_ia: msgDraftLead,
          };
        }

        const missingLeadOpt: string[] = [];
        if (vehiclePayload) {
          if (!vehiclePayload.model && !vehiclePayload.brand) missingLeadOpt.push('modelo');
          if (!vehiclePayload.color) missingLeadOpt.push('cor');
        }
        const optLeadHint = missingLeadOpt.length > 0
          ? ` Pergunte gentilmente se ele também puder informar ${missingLeadOpt.join(' e ')} do veículo para deixar o cadastro completo.`
          : '';

        const msg =
          `Confirme com cordialidade que os dados informados (${camposAtualizados.join(' | ')}) já foram salvos ${cadastroRefTs}. ` +
          `IMPORTANTE — TRANSPARÊNCIA OBRIGATÓRIA: Informe claramente que, no momento, você NÃO localizou nenhuma reserva ativa ou futura cadastrada para este número no sistema ` +
          `(NUNCA confirme existência de reserva, NÃO cite estadias antigas como vigentes e NÃO diga que a autorização já foi enviada para a garagem!). ` +
          `Explique que, assim que a reserva for criada e confirmada no sistema, o veículo salvo no cadastro será vinculado e autorizado automaticamente na garagem.${optLeadHint}`;

        return {
          status: 'SUCESSO_EXECUTADO',
          dados: {
            reserva_id: null,
            possui_reserva_ativa_ou_futura: false,
            pre_captura_whatsapp: true,
            cadastro_crm_atualizado: foundExistingCrmGuestTs,
            campos_atualizados: camposAtualizados,
            veiculo_pendente: vehiclePayload,
          },
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (camposAtualizados.length === 0) {
        const msg =
          'Pergunte educadamente ao hóspede qual informação ele gostaria de cadastrar ou atualizar na reserva (ex: e-mail, telefone WhatsApp do hóspede, horário de chegada, CPF, placa/modelo/cor do carro ou nome de acompanhante).';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'NENHUM_CAMPO_INFORMADO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const targetRes: any =
        vehicleTargetRes ||
        emailTargetRes ||
        (reserva && Array.isArray(db?.reservations)
          ? db.reservations.find(
              (r: any) => String(r?.code || r?.reservationCode || r?.id || '') === reserva.id
            )
          : null);

      const procEnvMain = (globalThis as any).process?.env;
      const baseUrl = String(
        db?.settings?.baseUrl || procEnvMain?.APP_BASE_URL || procEnvMain?.SERVER_BASE_URL || 'https://corpflats.com.br'
      ).replace(/\/+$/, '');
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

      let garageDispatchResult: any = null;
      let jaTinhaDisparadoGatilhos = false;
      let wasReplacedPlate = false;
      let previousPlateRegistered = '';
      let emailResendSummary: any = null;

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

        if (cleanPlate) {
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

          const slotIdx = Math.max(0, (Number(vehicleGuestSlotNumber) || 1) - 1);
          if (Array.isArray(targetRes.guests) && targetRes.guests[slotIdx]) {
            targetRes.guests[slotIdx].vehicle = {
              plate: cleanPlate,
              brand: resolvedBrand,
              model: resolvedModel,
              color: resolvedColor,
            };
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

          const triggerGarageFn =
            context.runtime?.triggerGarageEmailNotification ||
            (globalThis as any).triggerGarageEmailNotification;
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
            Number((reserva as any)?.indice_hospede) ||
            1;
          emailResendSummary = await updateGuestEmailAndResendRecentPending({
            db,
            saveDatabase: context.runtime?.saveDatabase as any,
            reservation: targetRes,
            guestIndex: guestIdx,
            newEmail: validatedEmail,
            maxAgeHours: 72,
          });
        } else {
          targetRes.updatedAt = nowIso;
          if (typeof context.runtime?.saveDatabase === 'function') {
            await context.runtime.saveDatabase();
          }
        }
      }

      let detalheGaragem = '';
      const missingVehicleFields: string[] = [];
      if (cleanPlate) {
        if (!resolvedModel && !resolvedBrand) missingVehicleFields.push('modelo');
        if (!resolvedColor) missingVehicleFields.push('cor');

        const notaSubstituicao = wasReplacedPlate
          ? ` (substituindo a placa anterior *${previousPlateRegistered}*)`
          : '';
        if (garageDispatchResult?.deferred && garageDispatchResult.reason === 'pre_reservation_unpaid') {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já está salvo na reserva e a liberação da garagem será disparada automaticamente assim que o pagamento da reserva for confirmado.`;
        } else if (garageDispatchResult?.deferred && garageDispatchResult.reason === 'future_reservation') {
          detalheGaragem =
            ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já está cadastrado no sistema e o e-mail de liberação para a garagem será disparado automaticamente na manhã do dia do check-in.`;
        } else {
          detalheGaragem = jaTinhaDisparadoGatilhos
            ? ` Informe que o veículo placa *${cleanPlate}*${notaSubstituicao} já foi atualizado e o sistema reenviou agora mesmo a autorização atualizada para a garagem e portaria!`
            : ` Informe que o veículo placa *${cleanPlate}* já foi cadastrado e a autorização de estacionamento já foi enviada para a garagem!`;
        }

        if (missingVehicleFields.length > 0) {
          detalheGaragem +=
            ` Reforce que a liberação da placa já está garantida e pergunte gentilmente apenas ${missingVehicleFields.join(' e ')} do veículo para complementar o cadastro da portaria.`;
        }
      } else if (savedPartialDraft) {
        const descDraft = [savedPartialDraft.brand, savedPartialDraft.model, savedPartialDraft.color].filter(Boolean).join(' ');
        detalheGaragem =
          ` Confirme com simpatia que você já anotou os dados do veículo (*${descDraft}*) na reserva e peça apenas a *placa* completa para concluir o cadastro e disparar a autorização para a garagem.`;
      }

      const detalheTelefone = phoneUpdateResult
        ? ` Confirme ao solicitante que o WhatsApp de *${phoneUpdateResult.guestName}* (Flat *${phoneUpdateResult.flatNumber}*, reserva *${phoneUpdateResult.reservationCode}*) foi atualizado para *${phoneUpdateResult.newPhone}*` +
          (phoneUpdateResult.whatsappDispatched
            ? ` e as instruções de check-in (sem valores financeiros) já foram enviadas imediatamente para esse novo número!`
            : ` no sistema!`)
        : '';

      let detalheEmail = '';
      if (validatedEmail && emailResendSummary) {
        if (emailResendSummary.sameEmailConfirmed) {
          detalheEmail =
            ` Peça desculpas gentilmente pelo alarme falso de falha na entrega, agradeça pela confirmação e tranquilize o hóspede informando que o e-mail *${validatedEmail}* está confirmado como válido e ativo no sistema` +
            (emailResendSummary.resentCount > 0
              ? `, e que ${emailResendSummary.resentCount} mensagem(ns) retida(s) (${emailResendSummary.resentSubjects.join(', ')}) já foram liberadas!`
              : `, com o alerta de erro já removido da reserva!`);
        } else if (emailResendSummary.resentCount > 0) {
          detalheEmail =
            ` Informe também que ${emailResendSummary.resentCount} e-mail(s) pendente(s) recente(s) ` +
            `(${emailResendSummary.resentSubjects.join(', ')}) já foram reenviados agora mesmo para *${validatedEmail}*!`;
        } else if (emailResendSummary.skippedTooOldCount > 0) {
          detalheEmail =
            ` Informe que os próximos avisos seguirão normalmente para *${validatedEmail}* (mensagens antigas anteriores não foram reenviadas por já terem passado do prazo).`;
        } else if (emailResendSummary.updatedScheduledCount > 0) {
          detalheEmail =
            ` Informe que as próximas comunicações programadas da estadia já estão direcionadas para *${validatedEmail}*.`;
        }
      }

      const refResLabel = phoneUpdateResult
        ? `*${phoneUpdateResult.reservationCode}* (Flat ${phoneUpdateResult.flatNumber})`
        : `*${targetRefCode || reserva?.id}* (${targetFlatLabel})`;

      const msg =
        phoneUpdateResult && camposAtualizados.length === 1
          ? `${detalheTelefone.trim()}`
          : savedPartialDraft && !cleanPlate && camposAtualizados.length === 1
            ? `Na reserva ${refResLabel}:${detalheGaragem}`
            : emailResendSummary?.sameEmailConfirmed && camposAtualizados.length === 1 && validatedEmail
              ? `Confirme com muita cordialidade na reserva ${refResLabel}:${detalheEmail}`
              : `Confirme com cordialidade que os dados da reserva ${refResLabel} foram atualizados no sistema: ` +
                `${camposAtualizados.join(' | ')}.${detalheTelefone}${detalheGaragem}${detalheEmail}`;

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
    } catch (error: any) {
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
