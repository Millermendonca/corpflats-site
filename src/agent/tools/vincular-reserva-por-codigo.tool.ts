// src/agent/tools/vincular-reserva-por-codigo.tool.ts
//
// Tool oficial da Constituição Arquitetural (AGENTS.md — Leis 1 a 5):
// Localiza uma reserva existente (Airbnb, Booking.com ou direta) pelo código
// da reserva (otaReservationCode / externalOrderId / RES-...) — ou por canal +
// nome + check-in quando inequívoco — vincula o WhatsApp atual do remetente
// na reserva e dispara imediatamente a régua oficial (boas-vindas, Manual PDF
// e link do Pré-Check-in Digital).

import {
  AgentToolDefinition,
  AgentToolResponse,
  ContextoSessaoInjetado,
} from '../types/tool-contract';
import { notifyAdminWhatsApp } from '../services/admin-notifier';

export interface VincularReservaPorCodigoArgs {
  codigo_reserva?: string;
  canal?: string;
  nome_titular?: string;
  data_checkin?: string;
}

function normalizeCodeToken(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^#/, '')
    .replace(/\s+/g, '');
}

function stripOtaPrefix(code: string): string {
  return normalizeCodeToken(code).replace(/^(?:ABB|BDC|AIRBNB|BOOKING|CHX)[-_:]?/, '');
}

function normalizeDigits(phone: string): string {
  return String(phone || '').replace(/\D+/g, '');
}

function phonesMatchSimple(a: string, b: string): boolean {
  const da = normalizeDigits(a);
  const db = normalizeDigits(b);
  if (!da || !db || da.length < 8 || db.length < 8) return false;
  return da.endsWith(db.slice(-8)) || db.endsWith(da.slice(-8));
}

export const vincularReservaPorCodigoTool: AgentToolDefinition<VincularReservaPorCodigoArgs> = {
  name: 'vincular_reserva_por_codigo',

  description:
    'Localiza uma reserva existente (Airbnb, Booking.com ou direta) pelo código da reserva (ex: HMJ3DTXN39, 6021533858, RES-511-7790) ' +
    'ou por canal + nome do titular + data de check-in, vincula automaticamente o WhatsApp atual do remetente à reserva ' +
    'e dispara as mensagens oficiais da régua (boas-vindas, Manual do Hóspede em PDF e link do Pré-Check-in Digital). ' +
    'Acione IMEDIATAMENTE sempre que o cliente informar um código de reserva ou disser que acabou de reservar pela OTA.',

  allowedStates: ['COMERCIAL_VENDAS', 'PRE_CHECKIN', 'IN_STAY_CONCIERGE'],

  parametersSchema: {
    type: 'object',
    properties: {
      codigo_reserva: {
        type: 'string',
        description:
          'Código da reserva informado pelo hóspede (ex: HMJ3DTXN39 do Airbnb, número da Booking.com como 6021533858, ou código interno RES-511-7790). Remova prefixos como # ou o nome do canal.',
      },
      canal: {
        type: 'string',
        description: 'Canal mencionado pelo hóspede, se houver (ex: airbnb, booking, site, whatsapp).',
      },
      nome_titular: {
        type: 'string',
        description: 'Nome do titular da reserva, se informado.',
      },
      data_checkin: {
        type: 'string',
        description: 'Data de check-in mencionada (YYYY-MM-DD ou natural), se informada.',
      },
    },
    required: [],
  },

  async execute(
    args: VincularReservaPorCodigoArgs,
    context: ContextoSessaoInjetado
  ): Promise<AgentToolResponse> {
    try {
      const db = context.runtime?.db;
      const reservations: any[] = Array.isArray(db?.reservations) ? db.reservations : [];
      const senderDigits = normalizeDigits(context.telefone_remetente || '');

      const rawCode = normalizeCodeToken(args.codigo_reserva || '');
      const strippedCode = stripOtaPrefix(rawCode);

      if (!rawCode && !args.nome_titular && !args.data_checkin) {
        const msg =
          'Peça com cordialidade ao hóspede o código da reserva (ex.: código do Airbnb começando com HM, número da Booking.com ou código RES-) para localizar e vincular seu WhatsApp imediatamente.';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      let targetRes = rawCode
        ? reservations.find((r) => {
            if (!r) return false;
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
              .map((v) => normalizeCodeToken(String(v)));
            return cands.some(
              (c) =>
                c === rawCode ||
                (strippedCode.length >= 6 && stripOtaPrefix(c) === strippedCode)
            );
          }) || null
        : null;

      // Fallback seguro sem código (#INS-127 / LGPD): exige data de check-in + >= 2 tokens de nome (nome e sobrenome)
      if (!targetRes && !rawCode) {
        const normName = (s: string) =>
          String(s || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .trim();
        const nameTokens = Array.from(
          new Set(
            normName(args.nome_titular || '')
              .split(/\s+/)
              .filter((t) => t.length >= 3 && !['de', 'da', 'do', 'dos', 'das', 'para', 'com'].includes(t))
          )
        );
        const checkinIso = /^\d{4}-\d{2}-\d{2}$/.test(String(args.data_checkin || '').trim())
          ? String(args.data_checkin || '').trim()
          : '';
        if (!checkinIso || nameTokens.length === 0) {
          const msg =
            'Para segurança dos dados (LGPD), explique com cordialidade que sem o código da reserva precisamos confirmar o *nome completo (nome e sobrenome)* e a *data de check-in* — ou o *código da reserva* (Airbnb HM..., Booking.com ou RES-).';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO',
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
        const matches = reservations.filter((r) => {
          if (!r || String(r.checkinDate || '').slice(0, 10) !== checkinIso) return false;
          const existingPh = normalizeDigits(r.guestPhone || r.whatsappPhone || r.phone || '');
          if (existingPh.length >= 8 && !phonesMatchSimple(existingPh, senderDigits)) return false;
          const resTokens = Array.from(
            new Set(
              normName(r.guestName || '')
                .split(/\s+/)
                .filter((t) => t.length >= 3 && !['de', 'da', 'do', 'dos', 'das', 'para', 'com'].includes(t))
            )
          );
          const matchedCount = nameTokens.filter((tk) => resTokens.includes(tk)).length;
          return resTokens.length > 0 && matchedCount >= (resTokens.length >= 2 ? 2 : 1);
        });
        if (matches.length === 1) {
          targetRes = matches[0];
        } else if (matches.length === 0 && nameTokens.length < 2) {
          const msg =
            'Para segurança dos dados (LGPD), peça gentilmente o *nome completo (nome e sobrenome)* do titular ou o *código da reserva* para concluir o vínculo.';
          return {
            status: 'BLOQUEADO_PELA_REGRA',
            codigo_regra_bloqueio: 'DADOS_INSUFICIENTES_VINCULO_SEM_CODIGO',
            instrucao_para_ia: msg,
            instrucao_resposta_ia: msg,
          };
        }
      }

      if (!targetRes) {
        await notifyAdminWhatsApp({
          nivel_urgencia: 'BAIXA',
          categoria: 'VINCULO_CODIGO_NAO_ENCONTRADO',
          hospede_nome: args.nome_titular || context.hospede?.nome || 'Hóspede',
          telefone: context.telefone_remetente,
          resumo: `Hóspede informou código/dados de reserva (${rawCode || args.nome_titular || 'sem código'}), mas nenhuma reserva ativa compatível foi encontrada no PMS.`,
          context,
        });
        const msg =
          `Informe com cordialidade que ainda não localizamos uma reserva ativa com o código *${rawCode || 'informado'}* no sistema ` +
          `(se a reserva acabou de ser feita na plataforma, pode levar alguns instantes para sincronizar). Peça para conferir o código ou informar nome completo e data de check-in, avisando que nossa equipe já foi notificada.`;
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'CODIGO_RESERVA_NAO_ENCONTRADO',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      const existingPhone = normalizeDigits(
        targetRes.guestPhone || targetRes.whatsappPhone || targetRes.phone || ''
      );
      if (existingPhone && existingPhone.length >= 8 && !phonesMatchSimple(existingPhone, senderDigits)) {
        await notifyAdminWhatsApp({
          nivel_urgencia: 'MEDIA',
          categoria: 'VINCULO_RESERVA_TELEFONE_DIVERGENTE',
          hospede_nome: targetRes.guestName || 'Hóspede',
          telefone: context.telefone_remetente,
          imovel: targetRes.flatNumber ? `Flat ${targetRes.flatNumber}` : undefined,
          resumo: `WhatsApp ${senderDigits} enviou código ${rawCode} da reserva ${targetRes.code}, mas a reserva já possui outro telefone cadastrado (${existingPhone}).`,
          context,
        });
        const msg =
          'Informe com cordialidade que localizamos a reserva pelo código informado, porém ela já está vinculada a outro número de WhatsApp no sistema. ' +
          'Por segurança, não alteramos automaticamente e já avisamos nossa recepção para confirmar e concluir o vínculo (pergunte se ele é o titular usando outro número ou acompanhante).';
        return {
          status: 'BLOQUEADO_PELA_REGRA',
          codigo_regra_bloqueio: 'RESERVA_JA_POSSUI_OUTRO_TELEFONE',
          instrucao_para_ia: msg,
          instrucao_resposta_ia: msg,
        };
      }

      if (senderDigits) {
        targetRes.guestPhone = senderDigits;
        targetRes.whatsappPhone = senderDigits;
      }

      const baseUrl =
        db?.settings?.baseUrl ||
        (typeof process !== 'undefined' && process.env?.SERVER_BASE_URL) ||
        'https://corpflats.com.br';
      const linkPreCheckin = `${baseUrl}/pre-checkin/${targetRes.code || targetRes.id}`;
      const msg =
        `Confirme ao hóspede com cordialidade que localizamos a reserva *${targetRes.otaReservationCode || targetRes.code}* ` +
        `(check-in ${targetRes.checkinDate} a ${targetRes.checkoutDate}), vinculamos seu WhatsApp automaticamente e enviamos o link do Pré-Check-in Digital (${linkPreCheckin}) e as orientações oficiais.`;

      return {
        status: 'SUCESSO_EXECUTADO',
        dados: {
          reserva_id: targetRes.code || String(targetRes.id),
          codigo_ota: targetRes.otaReservationCode || null,
          telefone_vinculado: senderDigits,
          link_pre_checkin: linkPreCheckin,
        },
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    } catch (error: any) {
      await notifyAdminWhatsApp({
        nivel_urgencia: 'MEDIA',
        categoria: 'ERRO_SISTEMA_TOOL',
        hospede_nome: context.hospede?.nome || 'Hóspede',
        telefone: context.telefone_remetente,
        resumo: `Falha técnica ao executar vincular_reserva_por_codigo: ${error?.message || error}`,
        context,
      });
      const msg =
        'Peça desculpas ao hóspede informando uma instabilidade momentânea ao vincular a reserva e avise que a recepção já foi acionada para enviar o link do Pré-Check-in.';
      return {
        status: 'ERRO_REQUER_HUMANO',
        instrucao_para_ia: msg,
        instrucao_resposta_ia: msg,
      };
    }
  },
};
