/**
 * CorpFlats / Guest Flow Manager — Motor Unificado de Estornos de Reservas
 *
 * Responsável por:
 * - Devolução PIX automática via Banco Inter (PUT /pix/v2/pix/{e2eid}/devolucao/{id})
 * - Consulta de status de devolução PIX Inter (GET /pix/v2/pix/{e2eid}/devolucao/{id})
 * - Reembolso automático via Mercado Pago (POST /v1/payments/{id}/refunds)
 * - Resgate automático de e2eId (cobrança/extrato Inter) e mpPaymentId (busca MP)
 * - Trava de segurança configurável (teto R$ 2.000,00 padrão) e bloqueio de OTA/B2B/Boleto
 * - Fila de pendências, ações manuais do admin (PIX cash-out, crédito CRM, baixa manual)
 * - Backfill passivo de reservas históricas já canceladas (ex.: RES-712-0768) sem disparo automático
 * - Cancelamento automático de NFS-e Nacional em estorno 100% exclusivo (ou alerta em parciais)
 * - Alertas WhatsApp ao gestor e confirmação honesta ao hóspede
 */

import https from "https";
import crypto from "crypto";

export const DEFAULT_REFUND_CONFIG = {
  autoRefundEnabled: true,
  autoRefundLimit: 2000,
  autoCancelNfseOnFullRefund: true
};

const inFlightRefundLocks = new Set();

export function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

export function formatMoneyBr(v) {
  return Number(v || 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function onlyDigits(str) {
  return String(str || "").replace(/\D/g, "");
}

export function getRefundConfig(db) {
  const raw = db?.settings?.refundConfig || {};
  const limitRaw = raw.autoRefundLimit !== undefined && raw.autoRefundLimit !== null && raw.autoRefundLimit !== ""
    ? Number(raw.autoRefundLimit)
    : DEFAULT_REFUND_CONFIG.autoRefundLimit;
  return {
    autoRefundEnabled: raw.autoRefundEnabled !== undefined ? Boolean(raw.autoRefundEnabled) : DEFAULT_REFUND_CONFIG.autoRefundEnabled,
    autoRefundLimit: Number.isFinite(limitRaw) && limitRaw >= 0 ? round2(limitRaw) : DEFAULT_REFUND_CONFIG.autoRefundLimit,
    autoCancelNfseOnFullRefund: raw.autoCancelNfseOnFullRefund !== undefined
      ? Boolean(raw.autoCancelNfseOnFullRefund)
      : DEFAULT_REFUND_CONFIG.autoCancelNfseOnFullRefund
  };
}

export function isValidRealPixE2eId(val) {
  const s = String(val || "").trim();
  if (!s) return false;
  if (/^E2E_/i.test(s) || /^MOCK/i.test(s) || /^STAT_/i.test(s) || /^TEST/i.test(s)) return false;
  return /^E[0-9A-Za-z]{25,35}$/.test(s);
}

export function isExternalNonRefundableChannel(r) {
  if (!r) return true;
  const ch = String(r.channel || "").toLowerCase().trim();
  const pm = String(r.paymentMethod || "").toLowerCase().trim();
  const code = String(r.code || "").toUpperCase().trim();
  if (["booking", "airbnb", "expedia", "decolar", "ota"].some((k) => ch.includes(k) || pm.includes(k))) {
    return true;
  }
  if (
    ch.includes("b2b") ||
    code.startsWith("B2B-") ||
    r.requesterType === "agency_b2b" ||
    Boolean(r.b2bReservationNumber)
  ) {
    return true;
  }
  const isBoletoMethod = ["faturado_b2b", "vcn_b2b", "faturado_boleto", "boleto_faturado", "boleto", "faturado_pj"].includes(pm);
  if (isBoletoMethod && !isValidRealPixE2eId(r.pixEndToEndId) && !r.mpPaymentId) {
    return true;
  }
  return false;
}

export function isReservationCancelledStatus(status) {
  const st = String(status || "").toLowerCase().trim();
  return st === "cancelada" || st === "cancelled" || st === "cancelado";
}

function makeDevolucaoId(seed) {
  const hash = crypto.createHash("sha256").update(String(seed || Date.now())).digest("hex").toUpperCase();
  return `DEV${hash.slice(0, 28)}`; // 31 chars alfanuméricos (limite Bacen/Inter: 35)
}

function makeRefundId() {
  return `REF-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

export function ensureRefundsCollection(db) {
  if (!db) return [];
  if (!Array.isArray(db.reservationRefunds)) db.reservationRefunds = [];
  return db.reservationRefunds;
}

/**
 * Busca pagamentos aprovados no Mercado Pago por external_reference (para resgate de mpPaymentId no estorno)
 */
export async function searchMercadoPagoApprovedPayments(externalRef, accessToken) {
  if (!externalRef || !accessToken) return [];
  return new Promise((resolve) => {
    const req = https.request(
      `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(externalRef)}&sort=date_approved&criteria=desc`,
      {
        method: "GET",
        timeout: 10000,
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            const json = JSON.parse(raw);
            const list = Array.isArray(json?.results) ? json.results : [];
            resolve(list.filter((p) => p && (p.status === "approved" || p.status === "refunded" || p.status === "partially_refunded")));
          } catch {
            resolve([]);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve([]);
    });
    req.on("error", () => resolve([]));
    req.end();
  });
}

/**
 * Chamada oficial Banco Inter PIX API v2 — Solicitar Devolução PIX (PUT /pix/v2/pix/{e2eid}/devolucao/{id})
 */
export async function requestInterPixRefund({
  e2eId,
  devolucaoId,
  amount,
  natureza = "ORIGINAL",
  descricao = "Estorno de reserva CorpFlats",
  getInterAccessToken,
  getInterHttpsAgent,
  timeoutMs = 12000
}) {
  if (!isValidRealPixE2eId(e2eId)) {
    return { ok: false, status: "INVALID_E2E", error: "Identificador EndToEndId (e2eId) do PIX inválido ou ausente." };
  }
  const numAmount = round2(amount);
  if (numAmount <= 0) {
    return { ok: false, status: "INVALID_AMOUNT", error: "Valor de devolução PIX inválido." };
  }
  const devId = String(devolucaoId || makeDevolucaoId(`${e2eId}:${numAmount}:${Date.now()}`))
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 35);

  const token = await getInterAccessToken();
  const httpsAgent = getInterHttpsAgent();

  const payload = {
    valor: numAmount.toFixed(2),
    natureza: natureza || "ORIGINAL",
    descricao: String(descricao || "Estorno CorpFlats")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9 .\-:/]/g, "")
      .trim()
      .slice(0, 140)
  };
  const bodyStr = JSON.stringify(payload);

  return new Promise((resolve) => {
    const req = https.request(
      `https://cdpj.partners.bancointer.com.br/pix/v2/pix/${encodeURIComponent(e2eId)}/devolucao/${encodeURIComponent(devId)}`,
      {
        method: "PUT",
        agent: httpsAgent,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(bodyStr)
        }
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = null;
          }
          if (res.statusCode >= 200 && res.statusCode < 300 && json) {
            const st = String(json.status || "EM_PROCESSAMENTO").toUpperCase();
            resolve({
              ok: st !== "NAO_REALIZADO",
              httpStatus: res.statusCode,
              status: st,
              devolucaoId: json.id || devId,
              rtrId: json.rtrId || null,
              valor: Number(json.valor || numAmount),
              motivo: json.motivo || null,
              error: st === "NAO_REALIZADO" ? (json.motivo || "Devolução PIX não realizada pelo Banco Inter.") : null,
              raw: json
            });
          } else {
            const detail = json?.detail || json?.violacoes?.[0]?.razao || json?.message || json?.title || raw || `HTTP ${res.statusCode}`;
            resolve({
              ok: false,
              httpStatus: res.statusCode,
              status: "ERROR",
              devolucaoId: devId,
              error: `Banco Inter HTTP ${res.statusCode}: ${detail}`,
              raw: json || raw
            });
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Timeout na devolução PIX Banco Inter (${timeoutMs}ms)`));
    });
    req.on("error", (err) => {
      resolve({
        ok: false,
        httpStatus: 0,
        status: "NETWORK_ERROR",
        devolucaoId: devId,
        error: err?.message || "Erro de rede ao comunicar com o Banco Inter."
      });
    });
    req.write(bodyStr);
    req.end();
  });
}

/**
 * Consulta status de devolução PIX já solicitada no Banco Inter (GET /pix/v2/pix/{e2eid}/devolucao/{id})
 */
export async function checkInterPixRefundStatus({
  e2eId,
  devolucaoId,
  getInterAccessToken,
  getInterHttpsAgent,
  timeoutMs = 10000
}) {
  if (!isValidRealPixE2eId(e2eId) || !devolucaoId) {
    return { ok: false, status: "INVALID_PARAMS", error: "e2eId ou devolucaoId ausente." };
  }
  const token = await getInterAccessToken();
  const httpsAgent = getInterHttpsAgent();

  return new Promise((resolve) => {
    const req = https.request(
      `https://cdpj.partners.bancointer.com.br/pix/v2/pix/${encodeURIComponent(e2eId)}/devolucao/${encodeURIComponent(devolucaoId)}`,
      {
        method: "GET",
        agent: httpsAgent,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${token}`
        }
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = null;
          }
          if (res.statusCode >= 200 && res.statusCode < 300 && json) {
            const st = String(json.status || "").toUpperCase();
            resolve({
              ok: true,
              httpStatus: res.statusCode,
              status: st,
              devolucaoId: json.id || devolucaoId,
              rtrId: json.rtrId || null,
              valor: Number(json.valor || 0),
              motivo: json.motivo || null,
              raw: json
            });
          } else {
            const detail = json?.detail || json?.message || raw || `HTTP ${res.statusCode}`;
            resolve({
              ok: false,
              httpStatus: res.statusCode,
              status: "ERROR",
              error: `Banco Inter HTTP ${res.statusCode}: ${detail}`,
              raw: json || raw
            });
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Timeout ao consultar devolução PIX Banco Inter (${timeoutMs}ms)`));
    });
    req.on("error", (err) => {
      resolve({ ok: false, httpStatus: 0, status: "NETWORK_ERROR", error: err?.message || "Erro de rede." });
    });
    req.end();
  });
}

/**
 * Chamada oficial Mercado Pago — Reembolso Total ou Parcial (POST /v1/payments/{id}/refunds)
 */
export async function requestMercadoPagoRefund({
  mpPaymentId,
  amount,
  isFullRefund = false,
  idempotencyKey,
  accessToken,
  timeoutMs = 12000
}) {
  const cleanId = String(mpPaymentId || "").trim();
  if (!cleanId) {
    return { ok: false, status: "INVALID_PAYMENT_ID", error: "Identificador de pagamento Mercado Pago ausente." };
  }
  if (!accessToken) {
    return { ok: false, status: "NOT_CONFIGURED", error: "Access Token do Mercado Pago não configurado." };
  }

  const numAmount = round2(amount);
  const payload = isFullRefund ? {} : { amount: numAmount };
  const bodyStr = JSON.stringify(payload);
  const idemKey = String(idempotencyKey || `mp-ref-${cleanId}-${numAmount}-${Date.now()}`).slice(0, 64);

  return new Promise((resolve) => {
    const req = https.request(
      `https://api.mercadopago.com/v1/payments/${encodeURIComponent(cleanId)}/refunds`,
      {
        method: "POST",
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "X-Idempotency-Key": idemKey,
          "Content-Length": Buffer.byteLength(bodyStr)
        }
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = null;
          }
          if (res.statusCode >= 200 && res.statusCode < 300 && json) {
            const st = String(json.status || "approved").toLowerCase();
            resolve({
              ok: st === "approved" || st === "pending" || st === "in_process",
              httpStatus: res.statusCode,
              status: st,
              mpRefundId: json.id ? String(json.id) : null,
              amount: Number(json.amount || numAmount),
              raw: json
            });
          } else {
            const msg = json?.message || json?.cause?.[0]?.description || raw || `HTTP ${res.statusCode}`;
            resolve({
              ok: false,
              httpStatus: res.statusCode,
              status: "error",
              error: `Mercado Pago HTTP ${res.statusCode}: ${msg}`,
              raw: json || raw
            });
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Timeout no estorno Mercado Pago (${timeoutMs}ms)`));
    });
    req.on("error", (err) => {
      resolve({ ok: false, httpStatus: 0, status: "network_error", error: err?.message || "Erro de rede no Mercado Pago." });
    });
    req.write(bodyStr);
    req.end();
  });
}

/**
 * Calcula quanto já foi estornado (ou está em processamento) de uma transação específica (e2eId ou mpPaymentId)
 * para impedir estorno excedente em pacotes multi-flat ou reduções sucessivas.
 */
export function computeAlreadyRefundedForSource(db, gateway, sourceId) {
  const refunds = ensureRefundsCollection(db);
  const key = String(sourceId || "").trim();
  if (!key) return 0;
  let total = 0;
  for (const rec of refunds) {
    if (!rec || !Array.isArray(rec.gatewayTransactions)) continue;
    for (const tx of rec.gatewayTransactions) {
      if (!tx) continue;
      if (tx.gateway !== gateway) continue;
      const txSourceId = String(gateway === "inter_pix" ? tx.e2eId : tx.mpPaymentId || "").trim();
      if (txSourceId !== key) continue;
      if (["estornado", "processando", "DEVOLVIDO", "EM_PROCESSAMENTO", "approved", "pending", "in_process"].includes(String(tx.status || ""))) {
        total = round2(total + (Number(tx.amount) || 0));
      }
    }
  }
  return total;
}

/**
 * Descobre todas as origens de pagamento estornáveis via API (Inter PIX e2eId e/ou Mercado Pago mpPaymentId)
 * incluindo resgate ativo no Banco Inter (/cob e /extrato) e Mercado Pago (/payments/search) quando ausente.
 */
export async function resolveRefundablePaymentSources(db, r, deps = {}, { allowRemoteRecovery = true } = {}) {
  const sources = [];
  const seenKeys = new Set();

  const pushSource = (src) => {
    if (!src || !src.sourceId) return;
    const key = `${src.gateway}:${src.sourceId}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const alreadyRefunded = computeAlreadyRefundedForSource(db, src.gateway, src.sourceId);
    const remainingAmount = Math.max(0, round2((Number(src.originalAmount) || 0) - alreadyRefunded));
    sources.push({
      ...src,
      alreadyRefunded,
      remainingAmount
    });
  };

  // Coleta reserva alvo + irmãs de pacote (para casos onde um único PIX/MP quitou o pacote inteiro)
  const relatedRes = [r];
  const pkgKey = String(r.packageId || r.packageCode || "").trim().toUpperCase();
  if (pkgKey && Array.isArray(db?.reservations)) {
    for (const sib of db.reservations) {
      if (!sib || sib.id === r.id) continue;
      const sKey = String(sib.packageId || sib.packageCode || "").trim().toUpperCase();
      if (sKey === pkgKey) relatedRes.push(sib);
    }
  }

  // Calcula valor total pago no grupo (quando pacote usa 1 e2eId/mpPaymentId compartilhado)
  const sumPaidForE2e = (e2e) => {
    let sum = 0;
    for (const item of relatedRes) {
      if (Array.isArray(item.payments) && item.payments.length > 0) {
        const matched = item.payments.filter(
          (p) => p && Number(p.amount) > 0 && String(p.endToEndId || p.pixEndToEndId || "").trim() === e2e
        );
        if (matched.length > 0) {
          sum = round2(sum + matched.reduce((s, p) => s + (Number(p.amount) || 0), 0));
          continue;
        }
      }
      if (String(item.pixEndToEndId || "").trim() === e2e) {
        sum = round2(sum + Math.max(0, Number(item.paidAmount || item.totalAmount || 0)));
      }
    }
    return sum;
  };

  const sumPaidForMp = (mpId) => {
    let sum = 0;
    for (const item of relatedRes) {
      if (Array.isArray(item.payments) && item.payments.length > 0) {
        const matched = item.payments.filter(
          (p) => p && Number(p.amount) > 0 && String(p.mpPaymentId || "").trim() === mpId
        );
        if (matched.length > 0) {
          sum = round2(sum + matched.reduce((s, p) => s + (Number(p.amount) || 0), 0));
          continue;
        }
      }
      if (String(item.mpPaymentId || "").trim() === mpId) {
        sum = round2(sum + Math.max(0, Number(item.paidAmount || item.cardTotalAmount || item.totalAmount || 0)));
      }
    }
    return sum;
  };

  // 1. Inspeciona r.payments[] da reserva alvo (prioridade) e depois campos diretos + irmãs do pacote
  for (const item of relatedRes) {
    if (Array.isArray(item.payments)) {
      for (const p of item.payments) {
        if (!p || Number(p.amount) <= 0 || p.type === "refund") continue;
        const e2e = String(p.endToEndId || p.pixEndToEndId || "").trim();
        if (isValidRealPixE2eId(e2e)) {
          const origAmt = Math.max(Number(p.amount) || 0, sumPaidForE2e(e2e));
          pushSource({
            gateway: "inter_pix",
            sourceId: e2e,
            e2eId: e2e,
            txId: p.txId || item.pixTxId || null,
            originalAmount: round2(origAmt),
            paidAt: p.date || item.paidAt || null,
            recoveredFrom: "reservation_payments"
          });
        }
        const mpId = String(p.mpPaymentId || "").trim();
        if (mpId) {
          const origAmt = Math.max(Number(p.amount) || 0, sumPaidForMp(mpId));
          pushSource({
            gateway: "mercadopago",
            sourceId: mpId,
            mpPaymentId: mpId,
            originalAmount: round2(origAmt),
            paidAt: p.date || item.paidAt || null,
            recoveredFrom: "reservation_payments"
          });
        }
      }
    }
    if (isValidRealPixE2eId(item.pixEndToEndId)) {
      const e2e = String(item.pixEndToEndId).trim();
      pushSource({
        gateway: "inter_pix",
        sourceId: e2e,
        e2eId: e2e,
        txId: item.pixTxId || item.packagePixTxId || null,
        originalAmount: round2(sumPaidForE2e(e2e) || Number(item.paidAmount || item.totalAmount || 0)),
        paidAt: item.paidAt || null,
        recoveredFrom: "reservation_field"
      });
    }
    if (item.mpPaymentId) {
      const mpId = String(item.mpPaymentId).trim();
      pushSource({
        gateway: "mercadopago",
        sourceId: mpId,
        mpPaymentId: mpId,
        originalAmount: round2(sumPaidForMp(mpId) || Number(item.paidAmount || item.cardTotalAmount || item.totalAmount || 0)),
        paidAt: item.paidAt || null,
        recoveredFrom: "reservation_field"
      });
    }
  }

  // 2. Resgate remoto no Banco Inter (via /pix/v2/cob/{txid} ou /banking/v2/extrato/completo) e Mercado Pago
  if (allowRemoteRecovery && sources.length === 0 && !isExternalNonRefundableChannel(r)) {
    const txCandidates = Array.from(
      new Set(
        relatedRes
          .flatMap((it) => [it.pixTxId, it.packagePixTxId, ...(Array.isArray(it.payments) ? it.payments.map((p) => p?.txId) : [])])
          .map((t) => String(t || "").trim())
          .filter(Boolean)
      )
    );

    if (typeof deps.checkInterPixCobStatus === "function") {
      for (const txid of txCandidates) {
        try {
          const cob = await deps.checkInterPixCobStatus(txid);
          if (cob && Array.isArray(cob.pix)) {
            for (const px of cob.pix) {
              if (isValidRealPixE2eId(px?.endToEndId)) {
                const e2e = String(px.endToEndId).trim();
                const val = Number(px.valor || cob.valor?.original || r.paidAmount || r.totalAmount || 0);
                // Persiste e2eId recuperado na reserva para rastreabilidade
                if (!isValidRealPixE2eId(r.pixEndToEndId)) r.pixEndToEndId = e2e;
                pushSource({
                  gateway: "inter_pix",
                  sourceId: e2e,
                  e2eId: e2e,
                  txId: txid,
                  originalAmount: round2(val),
                  paidAt: px.horario || r.paidAt || null,
                  recoveredFrom: "inter_cob_lookup"
                });
              }
            }
          }
        } catch (_) {}
      }
    }

    // Resgate via extrato Inter (últimos 60 dias) se ainda não achou e2eId
    if (sources.length === 0 && typeof deps.getCachedInterExtratoCompletoWindow === "function") {
      try {
        const extrato = await deps.getCachedInterExtratoCompletoWindow(60);
        const transacoes = Array.isArray(extrato?.transacoes) ? extrato.transacoes : [];
        const expectedPaid = round2(Number(r.paidAmount || r.totalAmount || 0));
        const resPaidDateStr = String(r.paidAt || r.createdAt || "").slice(0, 10);
        const guestCleanName = String(r.guestName || r.requesterName || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toUpperCase();
        const guestFirstWord = guestCleanName.split(/\s+/).filter((w) => w.length >= 3)[0] || "";
        const guestDoc = onlyDigits(r.guestDocument || r.requesterInfo?.cpf || r.companyCnpj || "");

        const matchedTx = transacoes.find((tx) => {
          if (!tx) return false;
          const op = String(tx.tipoOperacao || "").toUpperCase();
          if (op && op !== "C") return false;
          const det = tx.detalhes || {};
          const e2e = String(det.endToEndId || tx.endToEndId || "").trim();
          if (!isValidRealPixE2eId(e2e)) return false;
          const txTxId = String(det.txId || tx.txId || "").trim();
          if (txTxId && txCandidates.includes(txTxId)) return true;

          const val = round2(Number(tx.valor || 0));
          if (expectedPaid <= 0 || Math.abs(val - expectedPaid) > 0.05) return false;
          const txDateStr = String(tx.dataEntrada || tx.dataInclusao || "").slice(0, 10);
          if (resPaidDateStr && txDateStr) {
            const diffDays = Math.abs(new Date(`${txDateStr}T12:00:00Z`) - new Date(`${resPaidDateStr}T12:00:00Z`)) / 86400000;
            if (diffDays > 3) return false;
          }
          const payerDoc = onlyDigits(det.cpfCnpjPagador || det.pagador?.cpfCnpj || "");
          if (guestDoc && payerDoc && payerDoc === guestDoc) return true;
          const payerName = String(det.nomePagador || tx.descricao || tx.titulo || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toUpperCase();
          if (guestFirstWord && payerName.includes(guestFirstWord)) return true;
          return false;
        });

        if (matchedTx) {
          const det = matchedTx.detalhes || {};
          const e2e = String(det.endToEndId || matchedTx.endToEndId || "").trim();
          if (!isValidRealPixE2eId(r.pixEndToEndId)) r.pixEndToEndId = e2e;
          pushSource({
            gateway: "inter_pix",
            sourceId: e2e,
            e2eId: e2e,
            txId: det.txId || matchedTx.txId || null,
            originalAmount: round2(Number(matchedTx.valor || expectedPaid)),
            paidAt: matchedTx.dataInclusao || matchedTx.dataEntrada || r.paidAt || null,
            recoveredFrom: "inter_extrato_lookup"
          });
        }
      } catch (_) {}
    }

    // Resgate via Mercado Pago (busca por external_reference)
    const mpToken = deps.mercadoPagoAccessToken || db?.settings?.mercadoPagoConfig?.accessToken || process.env.MERCADOPAGO_ACCESS_TOKEN || "";
    const mpSearchFn = typeof deps.searchMercadoPagoApprovedPayments === "function"
      ? deps.searchMercadoPagoApprovedPayments
      : searchMercadoPagoApprovedPayments;

    if (sources.length === 0 && mpToken) {
      const refs = Array.from(new Set([r.code, r.packageCode].filter(Boolean)));
      for (const ref of refs) {
        try {
          const mpList = await mpSearchFn(ref, mpToken);
          for (const mpPay of mpList) {
            if (!mpPay || !mpPay.id) continue;
            const mpId = String(mpPay.id);
            const origAmt = round2(Number(mpPay.transaction_amount || mpPay.total_paid_amount || r.paidAmount || r.totalAmount || 0));
            const refundedAtMp = round2(Number(mpPay.transaction_amount_refunded || 0));
            const avail = Math.max(0, round2(origAmt - refundedAtMp));
            if (avail <= 0) continue;
            if (!r.mpPaymentId) r.mpPaymentId = mpId;
            pushSource({
              gateway: "mercadopago",
              sourceId: mpId,
              mpPaymentId: mpId,
              originalAmount: origAmt,
              alreadyRefundedAtGateway: refundedAtMp,
              paidAt: mpPay.date_approved || r.paidAt || null,
              recoveredFrom: "mercadopago_search"
            });
          }
        } catch (_) {}
      }
    }
  }

  return sources;
}

/**
 * Localiza notas fiscais (db.invoices) ativas vinculadas à reserva
 */
export function findActiveInvoicesForReservation(db, r) {
  if (!db || !Array.isArray(db.invoices) || !r) return [];
  const resIdNum = Number(r.id);
  return db.invoices.filter((inv) => {
    if (!inv || inv.status === "cancelada") return false;
    if (r.invoiceId && String(inv.id) === String(r.invoiceId)) return true;
    if (inv.reservationId && Number(inv.reservationId) === resIdNum) return true;
    if (Array.isArray(inv.reservationIds) && inv.reservationIds.some((id) => Number(id) === resIdNum)) return true;
    return false;
  });
}

/**
 * Trata NFS-e emitida após estorno concluído:
 * - Estorno 100% integral (com nota exclusiva para reservas canceladas): tenta cancelar automaticamente via SEFIN Nacional.
 * - Estorno parcial ou nota compartilhada com flats ainda ativos: apenas gera alerta para conferência em /notas.
 */
async function handleNfseAfterRefund(db, r, refundRec, deps = {}) {
  const activeInvoices = findActiveInvoicesForReservation(db, r);
  if (activeInvoices.length === 0) return null;

  const cfg = getRefundConfig(db);
  const isFullRefund = Boolean(
    refundRec.isFullRefund ||
    (isReservationCancelledStatus(r.status) &&
      refundRec.origin !== "stay_reduction" &&
      round2(refundRec.refundedAmount) >= round2(refundRec.requestedAmount) - 0.01 &&
      round2(Number(r.paidAmount || 0)) <= 0.01)
  );

  const actions = [];
  for (const inv of activeInvoices) {
    // Verifica se a nota é compartilhada com alguma reserva ainda ativa
    const linkedIds = Array.from(
      new Set([inv.reservationId, ...(Array.isArray(inv.reservationIds) ? inv.reservationIds : [])].filter(Boolean).map(Number))
    );
    const hasOtherActiveRes = linkedIds.some((id) => {
      if (id === Number(r.id)) return false;
      const other = (db.reservations || []).find((x) => Number(x.id) === id);
      return other && !isReservationCancelledStatus(other.status);
    });

    if (isFullRefund && !hasOtherActiveRes && cfg.autoCancelNfseOnFullRefund) {
      const cleanChave = onlyDigits(inv.chaveAcesso || "");
      const isMockSeed = ["202600184", "202600185"].includes(String(inv.numeroNfse));
      let sefinRes = null;
      const motivo = `Cancelamento automático por desistência e estorno integral da reserva ${r.code || r.id}`;

      if (cleanChave.length === 50 && !isMockSeed && typeof deps.cancelNationalNfseByChave === "function") {
        try {
          sefinRes = await deps.cancelNationalNfseByChave({
            chaveAcesso: cleanChave,
            cnpjAutor: inv.prestadorCnpj || "47964813000165",
            cMotivo: "1",
            xMotivo: motivo,
            environment: db.nfseConfig?.ambiente || "producao"
          });
        } catch (err) {
          sefinRes = { success: false, error: err?.message || String(err) };
        }
      } else {
        sefinRes = { success: false, skipped: true, error: cleanChave.length !== 50 ? "Chave de acesso SEFIN incompleta" : "Cancelamento SEFIN indisponível" };
      }

      if (sefinRes?.success) {
        inv.status = "cancelada";
        inv.canceladoNaSefin = true;
        inv.protocoloCancelamento = sefinRes.protocolo || `PRE${cleanChave}101101`;
        inv.motivoCancelamento = motivo;
        inv.canceladoEm = new Date().toISOString();
        if (String(r.invoiceId) === String(inv.id)) {
          r.invoiceId = null;
          r.numeroNfse = null;
        }
        actions.push({
          invoiceId: inv.id,
          numeroNfse: inv.numeroNfse,
          status: "cancelled_auto",
          sefinSynced: true,
          protocolo: inv.protocoloCancelamento,
          message: `NFS-e Nº ${inv.numeroNfse} cancelada automaticamente na SEFIN Nacional.`
        });
      } else {
        actions.push({
          invoiceId: inv.id,
          numeroNfse: inv.numeroNfse,
          status: "cancel_failed",
          sefinSynced: false,
          error: sefinRes?.error || "Falha ao cancelar NFS-e na SEFIN Nacional",
          message: `Atenção: não foi possível cancelar automaticamente a NFS-e Nº ${inv.numeroNfse} (${sefinRes?.error || "erro SEFIN"}). Cancele manualmente em /notas.`
        });
      }
    } else {
      const reason = hasOtherActiveRes
        ? `NFS-e Nº ${inv.numeroNfse} compartilhada com outros flats ativos do pacote — verificar substituição/cancelamento manual em /notas.`
        : `Estorno parcial com NFS-e Nº ${inv.numeroNfse} já emitida — conferir eventual substituição em /notas.`;
      actions.push({
        invoiceId: inv.id,
        numeroNfse: inv.numeroNfse,
        status: "manual_alert",
        sefinSynced: false,
        message: reason
      });
    }
  }

  refundRec.nfseActions = actions;
  refundRec.nfseAction = actions[0] || null;
  return refundRec.nfseAction;
}

/**
 * Monta mensagem honesta sobre o estorno para o Portal do Hóspede e WhatsApp ({{status_estorno}})
 */
export function buildGuestRefundStatusText(r, refundRec = null) {
  const status = String(refundRec?.status || r?.refundStatus || "").toLowerCase().trim();
  const amount = round2(Number(refundRec?.refundedAmount || refundRec?.requestedAmount || r?.refundAmount || 0));
  const receipt = refundRec?.receiptId || r?.refundReceiptId || "";
  const gateway = refundRec?.gateway || r?.refundGateway || "";
  const methodLabel =
    gateway === "mercadopago"
      ? "Cartão de Crédito (Mercado Pago)"
      : gateway === "inter_pix" || gateway === "inter_pix_cashout"
        ? "PIX (Banco Inter)"
        : gateway === "credit"
          ? "Crédito para futuras reservas"
          : "financeiro";

  if (status === "estornado" || status === "estorno_concluido") {
    const comp = receipt ? ` (Comprovante: ${receipt})` : "";
    return `Estorno de R$ ${formatMoneyBr(amount)} concluído via ${methodLabel}${comp}.`;
  }
  if (status === "processando") {
    const comp = receipt ? ` (Protocolo: ${receipt})` : "";
    return `Estorno de R$ ${formatMoneyBr(amount)} enviado ao ${methodLabel} e em processamento bancário${comp}. Você será avisado assim que compensar.`;
  }
  if (status === "aguardando_aprovacao") {
    return `Solicitação de estorno de R$ ${formatMoneyBr(amount)} registrada e em conferência prioritária pela administração financeira.`;
  }
  if (status === "pendente_manual" || status === "falhou" || status === "estorno_100%_solicitado" || status === "estorno_parcial_solicitado") {
    return amount > 0
      ? `Solicitação de estorno de R$ ${formatMoneyBr(amount)} registrada e encaminhada ao setor financeiro para conclusão.`
      : "Cancelamento registrado sem valores pendentes de estorno.";
  }
  if (status === "credito_gerado") {
    const credCode = refundRec?.creditCode || r?.creditGeneratedCode || "";
    return `Crédito de R$ ${formatMoneyBr(amount)} gerado para uso em futuras reservas${credCode ? ` (Código: ${credCode})` : ""}.`;
  }
  if (status === "cancelado_sem_cobranca" || status === "nao_aplicavel") {
    return "Cancelamento gratuito sem cobrança (não havia pagamento liquidado a estornar).";
  }
  return "Cancelamento efetuado sem estorno conforme as políticas da reserva.";
}

/**
 * Aplica os efeitos contábeis/de status de um registro de estorno sobre a reserva
 */
function syncRefundStateToReservation(db, r, refundRec, deps = {}) {
  if (!r || !refundRec) return;
  const nowIso = new Date().toISOString();

  r.refundId = refundRec.id;
  r.refundStatus = refundRec.status;
  r.refundAmount = round2(refundRec.requestedAmount);
  r.refundedAmount = round2(refundRec.refundedAmount || 0);
  r.refundGateway = refundRec.gateway || null;
  r.refundReceiptId = refundRec.receiptId || null;
  r.refundUpdatedAt = nowIso;
  if (refundRec.completedAt) r.refundCompletedAt = refundRec.completedAt;
  if (refundRec.pendingReason) r.refundPendingReason = refundRec.pendingReason;
  else delete r.refundPendingReason;

  // Ao confirmar estorno efetivo (apenas 1 vez por refundRec), atualiza paidAmount e r.payments
  if (refundRec.status === "estornado" && !refundRec._accountingApplied && round2(refundRec.refundedAmount) > 0) {
    const refundedVal = round2(refundRec.refundedAmount);
    const prevPaid = Math.max(0, round2(Number(r.paidAmount || 0)));
    r.paidAmount = Math.max(0, round2(prevPaid - refundedVal));

    if (isReservationCancelledStatus(r.status)) {
      r.paymentStatus = r.paidAmount <= 0.01 ? "estornado" : "estornado_parcial";
    } else if (r.paidAmount >= Math.max(0, Number(r.totalAmount || 0)) - 0.05) {
      r.paymentStatus = "pago_total";
    } else if (r.paidAmount > 0) {
      r.paymentStatus = "pago_parcial";
    }

    if (!Array.isArray(r.payments)) r.payments = [];
    const alreadyLogged = r.payments.some((p) => p && p.refundId === refundRec.id);
    if (!alreadyLogged) {
      r.payments.push({
        id: `pay_ref_${refundRec.id}`,
        refundId: refundRec.id,
        type: "refund",
        amount: -refundedVal,
        method:
          refundRec.gateway === "mercadopago"
            ? "cartao_credito"
            : refundRec.gateway === "inter_pix" || refundRec.gateway === "inter_pix_cashout"
              ? "pix"
              : "manual",
        date: refundRec.completedAt || nowIso,
        receiptId: refundRec.receiptId || undefined,
        notes: `Estorno realizado (${refundRec.gateway || "manual"})${refundRec.receiptId ? ` • Ref: ${refundRec.receiptId}` : ""}`
      });
    }
    refundRec._accountingApplied = true;

    if (typeof deps.addReservationAuditLog === "function") {
      deps.addReservationAuditLog(r, {
        action: "refund_completed",
        actor: refundRec.resolvedBy || { name: "Sistema de Estornos", role: "system", type: "system" },
        source: refundRec.origin || "refund_engine",
        description: `Estorno de R$ ${formatMoneyBr(refundedVal)} concluído via ${refundRec.gateway || "manual"}${refundRec.receiptId ? ` (Comprovante: ${refundRec.receiptId})` : ""}`
      });
    }
  } else if (refundRec.status === "credito_gerado" && !refundRec._accountingApplied && round2(refundRec.refundedAmount) > 0) {
    const creditVal = round2(refundRec.refundedAmount);
    const prevPaid = Math.max(0, round2(Number(r.paidAmount || 0)));
    r.paidAmount = Math.max(0, round2(prevPaid - creditVal));
    if (isReservationCancelledStatus(r.status)) {
      r.paymentStatus = "credito_gerado";
    }
    refundRec._accountingApplied = true;
  }

  r.updatedAt = nowIso;
}

/**
 * Resolve telefone do gestor/administrador para alertas operacionais
 */
function resolveAdminWhatsAppPhone(db) {
  const zapiConfig = db?.zapiConfig || db?.settings?.zapiConfig || {};
  return (
    db?.notificationSettings?.adminWhatsApp ||
    db?.settings?.adminWhatsApp ||
    db?.settings?.adminPhone ||
    db?.settings?.ownerPhone ||
    db?.settings?.notificationPhone ||
    zapiConfig?.adminAlertPhone ||
    "5522998505276"
  );
}

/**
 * Envia alerta ao gestor (WhatsApp + Notificação in-app) em todos os eventos de estorno
 */
export async function notifyAdminRefundEvent(db, refundRec, deps = {}) {
  if (!db || !refundRec) return;
  const isUrgent = ["aguardando_aprovacao", "pendente_manual", "falhou"].includes(refundRec.status);
  const isProcessing = refundRec.status === "processando";
  const isDone = refundRec.status === "estornado" || refundRec.status === "credito_gerado";
  const nfseAlert = Array.isArray(refundRec.nfseActions)
    ? refundRec.nfseActions.find((a) => a && (a.status === "cancel_failed" || a.status === "manual_alert"))
    : null;
  const nfseCancelled = Array.isArray(refundRec.nfseActions)
    ? refundRec.nfseActions.find((a) => a && a.status === "cancelled_auto")
    : null;

  const amtFmt = `R$ ${formatMoneyBr(refundRec.refundedAmount || refundRec.requestedAmount)}`;
  const resCode = refundRec.reservationCode || `#${refundRec.reservationId}`;
  const baseUrl = (deps.baseUrl || "https://corpflats.com.br").replace(/\/+$/, "");
  const refundsUrl = `${baseUrl}/pagamentos?tab=refunds`;

  let emoji = "ℹ️";
  let headline = "";
  let severity = "info";
  if (refundRec.status === "estornado") {
    emoji = "✅";
    headline = `Estorno Concluído: ${amtFmt} (${resCode})`;
    severity = nfseAlert ? "warning" : "success";
  } else if (refundRec.status === "credito_gerado") {
    emoji = "🎟️";
    headline = `Crédito Gerado no CRM: ${amtFmt} (${resCode})`;
    severity = "info";
  } else if (refundRec.status === "processando") {
    emoji = "⏳";
    headline = `Estorno em Processamento Bancário: ${amtFmt} (${resCode})`;
    severity = "warning";
  } else if (refundRec.status === "aguardando_aprovacao") {
    emoji = "🚨";
    headline = `Aprovação de Estorno Necessária: ${amtFmt} (${resCode})`;
    severity = "warning";
  } else if (refundRec.status === "falhou") {
    emoji = "❌";
    headline = `Falha no Estorno Automático: ${amtFmt} (${resCode})`;
    severity = "error";
  } else {
    emoji = "⚠️";
    headline = `Estorno Pendente (Ação Manual): ${amtFmt} (${resCode})`;
    severity = "warning";
  }

  const lines = [
    `${emoji} *${headline}*`,
    "",
    `• Reserva: *${resCode}* (Flat ${refundRec.flatNumber || "-"})`,
    `• Hóspede: *${refundRec.guestName || "Não informado"}*`,
    `• Valor: *${amtFmt}*`,
    `• Origem: *${refundRec.originLabel || refundRec.origin || "Cancelamento"}*`,
    `• Status: *${refundRec.status}*`
  ];
  if (refundRec.gateway) lines.push(`• Meio/Gateway: *${refundRec.gateway}*`);
  if (refundRec.receiptId) lines.push(`• Comprovante/Protocolo: *${refundRec.receiptId}*`);
  if (refundRec.pendingReason) lines.push(`• Motivo/Detalhe: ${refundRec.pendingReason}`);
  if (nfseCancelled) lines.push(`• NFS-e: ✅ ${nfseCancelled.message}`);
  if (nfseAlert) lines.push(`• ⚠️ *NFS-e:* ${nfseAlert.message}\n  🔗 ${baseUrl}/notas`);
  if (isUrgent || isProcessing || nfseAlert) {
    lines.push("", `🔗 Acesse a fila de estornos para aprovar/acompanhar:\n${refundsUrl}`);
  } else if (isDone) {
    lines.push("", `🔗 Painel de estornos: ${refundsUrl}`);
  }

  const message = lines.join("\n");

  if (typeof deps.createNotification === "function") {
    try {
      deps.createNotification({
        category: "financial",
        title: `${emoji} ${headline}`,
        message: refundRec.pendingReason || `Estorno de ${amtFmt} na reserva ${resCode} (${refundRec.guestName || ""}).`,
        severity,
        metadata: {
          refundId: refundRec.id,
          reservationId: refundRec.reservationId,
          reservationCode: resCode,
          amount: refundRec.refundedAmount || refundRec.requestedAmount,
          status: refundRec.status
        },
        targetUrl: "/pagamentos?tab=refunds"
      });
    } catch (_) {}
  }

  const adminPhone = resolveAdminWhatsAppPhone(db);
  const zapiConfig = db?.zapiConfig || db?.settings?.zapiConfig || {};
  if (adminPhone && typeof deps.sendZapiMessage === "function") {
    try {
      await deps.sendZapiMessage(zapiConfig, {
        phone: adminPhone,
        message,
        channelId: "ai_agent",
        recipientRole: "developer",
        isAdminAlert: true,
        bypassTestMode: true,
        triggerEvent: isUrgent ? "admin_refund_action_required" : "admin_refund_notification",
        db
      });
      refundRec.lastAdminAlertAt = new Date().toISOString();
    } catch (err) {
      console.warn("[RefundService] Falha ao notificar gestor no WhatsApp:", err?.message || err);
    }
  }
}

/**
 * Notifica o hóspede/solicitante no WhatsApp quando um estorno pendente ou em processamento for concluído
 */
export async function notifyGuestRefundCompleted(db, r, refundRec, deps = {}) {
  if (!db || !r || !refundRec) return;
  if (refundRec.guestCompletedNotifiedAt) return;
  if (!["estornado", "credito_gerado"].includes(refundRec.status)) return;

  const baseUrl = (deps.baseUrl || "https://corpflats.com.br").replace(/\/+$/, "");
  if (typeof deps.triggerImmediateWhatsApp === "function") {
    try {
      await deps.triggerImmediateWhatsApp(
        db,
        deps.saveDatabase,
        "refund_completed",
        {
          ...r,
          refundStatus: refundRec.status,
          refundAmount: refundRec.refundedAmount || refundRec.requestedAmount,
          refundGateway: refundRec.gateway,
          refundReceiptId: refundRec.receiptId,
          _refundRecord: refundRec
        },
        baseUrl
      );
      refundRec.guestCompletedNotifiedAt = new Date().toISOString();
      return;
    } catch (err) {
      console.warn("[RefundService] Falha ao disparar trigger refund_completed:", err?.message || err);
    }
  }
}

/**
 * Tenta executar o estorno real nos gateways (Banco Inter PIX / Mercado Pago) para um registro de estorno.
 */
async function executeGatewayRefundForRecord(db, r, refundRec, deps = {}, { actor = null } = {}) {
  const lockKey = refundRec.id;
  if (inFlightRefundLocks.has(lockKey)) {
    return { alreadyInFlight: true, refund: refundRec };
  }
  if (refundRec.status === "estornado" || refundRec.status === "credito_gerado") {
    return { alreadyCompleted: true, refund: refundRec };
  }

  inFlightRefundLocks.add(lockKey);
  try {
    const targetAmount = round2(Math.max(0, refundRec.requestedAmount - (Number(refundRec.refundedAmount) || 0)));
    if (targetAmount <= 0.009) {
      refundRec.status = "estornado";
      refundRec.completedAt = refundRec.completedAt || new Date().toISOString();
      syncRefundStateToReservation(db, r, refundRec, deps);
      return { ok: true, refund: refundRec };
    }

    const sources = await resolveRefundablePaymentSources(db, r, deps, { allowRemoteRecovery: true });
    const usableSources = sources.filter((s) => s.remainingAmount > 0.009);

    if (usableSources.length === 0) {
      refundRec.status = "pendente_manual";
      refundRec.pendingReason = isExternalNonRefundableChannel(r)
        ? "Reserva de canal externo (OTA/B2B/Faturado) sem transação direta estornável via API."
        : "Não foi localizado e2eId (PIX Banco Inter) nem mpPaymentId (Mercado Pago) com saldo disponível para devolução automática.";
      refundRec.attempts = Array.isArray(refundRec.attempts) ? refundRec.attempts : [];
      refundRec.attempts.push({
        at: new Date().toISOString(),
        actor: actor?.name || "Sistema",
        result: "no_gateway_source",
        error: refundRec.pendingReason
      });
      syncRefundStateToReservation(db, r, refundRec, deps);
      return { ok: false, refund: refundRec };
    }

    if (!Array.isArray(refundRec.gatewayTransactions)) refundRec.gatewayTransactions = [];
    if (!Array.isArray(refundRec.attempts)) refundRec.attempts = [];

    const interRefundFn = typeof deps.requestInterPixRefund === "function" ? deps.requestInterPixRefund : requestInterPixRefund;
    const interStatusFn = typeof deps.checkInterPixRefundStatus === "function" ? deps.checkInterPixRefundStatus : checkInterPixRefundStatus;
    const mpRefundFn = typeof deps.requestMercadoPagoRefund === "function" ? deps.requestMercadoPagoRefund : requestMercadoPagoRefund;
    const mpToken = deps.mercadoPagoAccessToken || db?.settings?.mercadoPagoConfig?.accessToken || process.env.MERCADOPAGO_ACCESS_TOKEN || "";

    let remainingToRefund = targetAmount;
    let newlyConfirmed = 0;
    let newlyProcessing = 0;
    const errors = [];

    for (let idx = 0; idx < usableSources.length && remainingToRefund > 0.009; idx++) {
      const src = usableSources[idx];
      const chunkAmt = round2(Math.min(remainingToRefund, src.remainingAmount));
      if (chunkAmt <= 0.009) continue;

      if (src.gateway === "inter_pix") {
        const devId = makeDevolucaoId(`${refundRec.idempotencyKey || refundRec.id}:${src.e2eId}:${idx}`);
        let interRes = await interRefundFn({
          e2eId: src.e2eId,
          devolucaoId: devId,
          amount: chunkAmt,
          natureza: "ORIGINAL",
          descricao: `Estorno ${r.code || r.id} CorpFlats`,
          getInterAccessToken: deps.getInterAccessToken,
          getInterHttpsAgent: deps.getInterHttpsAgent
        });

        // Se Inter retornar EM_PROCESSAMENTO, faz 1 checagem rápida (opcionalmente sem delay em testes)
        if (interRes?.ok && interRes.status === "EM_PROCESSAMENTO" && typeof interStatusFn === "function") {
          const waitMs = deps.interFastPollDelayMs !== undefined ? Number(deps.interFastPollDelayMs) : 1200;
          if (waitMs > 0) await new Promise((res) => setTimeout(res, waitMs));
          try {
            const checkRes = await interStatusFn({
              e2eId: src.e2eId,
              devolucaoId: interRes.devolucaoId || devId,
              getInterAccessToken: deps.getInterAccessToken,
              getInterHttpsAgent: deps.getInterHttpsAgent
            });
            if (checkRes?.ok && checkRes.status) {
              interRes = {
                ...interRes,
                status: checkRes.status,
                rtrId: checkRes.rtrId || interRes.rtrId,
                ok: checkRes.status !== "NAO_REALIZADO",
                error: checkRes.status === "NAO_REALIZADO" ? (checkRes.motivo || "Devolução não realizada pelo Banco Inter.") : null
              };
            }
          } catch (_) {}
        }

        const txEntry = {
          gateway: "inter_pix",
          e2eId: src.e2eId,
          devolucaoId: interRes?.devolucaoId || devId,
          rtrId: interRes?.rtrId || null,
          amount: chunkAmt,
          status: interRes?.ok
            ? (interRes.status === "DEVOLVIDO" ? "estornado" : "processando")
            : "falhou",
          gatewayStatus: interRes?.status || "ERROR",
          error: interRes?.error || null,
          at: new Date().toISOString()
        };
        refundRec.gatewayTransactions.push(txEntry);
        refundRec.attempts.push({
          at: txEntry.at,
          actor: actor?.name || "Sistema",
          gateway: "inter_pix",
          amount: chunkAmt,
          result: txEntry.status,
          receiptId: txEntry.rtrId || txEntry.devolucaoId,
          error: txEntry.error
        });

        if (txEntry.status === "estornado") {
          newlyConfirmed = round2(newlyConfirmed + chunkAmt);
          remainingToRefund = round2(remainingToRefund - chunkAmt);
          refundRec.gateway = "inter_pix";
          refundRec.receiptId = txEntry.rtrId || txEntry.devolucaoId;
        } else if (txEntry.status === "processando") {
          newlyProcessing = round2(newlyProcessing + chunkAmt);
          remainingToRefund = round2(remainingToRefund - chunkAmt);
          refundRec.gateway = "inter_pix";
          refundRec.receiptId = txEntry.rtrId || txEntry.devolucaoId;
        } else {
          errors.push(txEntry.error || "Falha na devolução PIX Banco Inter.");
        }
      } else if (src.gateway === "mercadopago") {
        const isFullForSource =
          src.alreadyRefunded <= 0.009 &&
          (!src.alreadyRefundedAtGateway || src.alreadyRefundedAtGateway <= 0.009) &&
          Math.abs(chunkAmt - src.originalAmount) <= 0.05;
        const idemKey = `${refundRec.idempotencyKey || refundRec.id}-mp-${src.mpPaymentId}-${idx}`;
        const mpRes = await mpRefundFn({
          mpPaymentId: src.mpPaymentId,
          amount: chunkAmt,
          isFullRefund: isFullForSource,
          idempotencyKey: idemKey,
          accessToken: mpToken
        });

        const txStatus = mpRes?.ok
          ? (mpRes.status === "approved" ? "estornado" : "processando")
          : "falhou";
        const txEntry = {
          gateway: "mercadopago",
          mpPaymentId: src.mpPaymentId,
          mpRefundId: mpRes?.mpRefundId || null,
          amount: round2(mpRes?.amount || chunkAmt),
          status: txStatus,
          gatewayStatus: mpRes?.status || "error",
          error: mpRes?.error || null,
          at: new Date().toISOString()
        };
        refundRec.gatewayTransactions.push(txEntry);
        refundRec.attempts.push({
          at: txEntry.at,
          actor: actor?.name || "Sistema",
          gateway: "mercadopago",
          amount: txEntry.amount,
          result: txStatus,
          receiptId: txEntry.mpRefundId,
          error: txEntry.error
        });

        if (txStatus === "estornado") {
          newlyConfirmed = round2(newlyConfirmed + chunkAmt);
          remainingToRefund = round2(remainingToRefund - chunkAmt);
          refundRec.gateway = "mercadopago";
          refundRec.receiptId = txEntry.mpRefundId || src.mpPaymentId;
        } else if (txStatus === "processando") {
          newlyProcessing = round2(newlyProcessing + chunkAmt);
          remainingToRefund = round2(remainingToRefund - chunkAmt);
          refundRec.gateway = "mercadopago";
          refundRec.receiptId = txEntry.mpRefundId || src.mpPaymentId;
        } else {
          errors.push(txEntry.error || "Falha no reembolso Mercado Pago.");
        }
      }
    }

    refundRec.refundedAmount = round2((Number(refundRec.refundedAmount) || 0) + newlyConfirmed);
    refundRec.processingAmount = round2(newlyProcessing);
    refundRec.updatedAt = new Date().toISOString();

    if (refundRec.refundedAmount >= round2(refundRec.requestedAmount) - 0.01) {
      refundRec.status = "estornado";
      refundRec.completedAt = new Date().toISOString();
      refundRec.pendingReason = null;
      if (actor) refundRec.resolvedBy = actor;
    } else if (newlyProcessing > 0 && errors.length === 0 && remainingToRefund <= 0.01) {
      refundRec.status = "processando";
      refundRec.pendingReason = "Devolução enviada ao banco e aguardando liquidação (EM_PROCESSAMENTO).";
    } else if (errors.length > 0) {
      refundRec.status = "falhou";
      refundRec.pendingReason = errors.join(" | ");
    } else {
      refundRec.status = "pendente_manual";
      refundRec.pendingReason = `Saldo restante de R$ ${formatMoneyBr(remainingToRefund)} sem transação automática disponível.`;
    }

    syncRefundStateToReservation(db, r, refundRec, deps);

    if (refundRec.status === "estornado") {
      await handleNfseAfterRefund(db, r, refundRec, deps);
    }

    if (typeof deps.saveDatabase === "function") {
      deps.saveDatabase("reservation_refund_updated");
    }

    return { ok: refundRec.status === "estornado" || refundRec.status === "processando", refund: refundRec };
  } finally {
    inFlightRefundLocks.delete(lockKey);
  }
}

/**
 * Ponto de entrada principal chamado pelos fluxos:
 * - Portal do Hóspede (cancelamento individual / pacote)
 * - Cancelamento Manual no PMS (escolha explícita do admin)
 * - Redução de Diárias paga (Portal ou PMS)
 */
export async function processReservationRefund(db, r, options = {}, deps = {}) {
  const refunds = ensureRefundsCollection(db);
  const cfg = getRefundConfig(db);
  const nowIso = new Date().toISOString();

  const {
    origin = "guest_portal_cancel",
    originLabel = "Cancelamento no Portal do Hóspede",
    requestedAmount: rawReqAmt = 0,
    resolution = "auto", // "auto" | "partial_refund" | "credit" | "no_refund" | "manual_pending"
    isSelfService = true,
    isFullRefund = false,
    reason = "",
    actor = null,
    idempotencyKey = null,
    suppressAdminAlert = false,
    suppressGuestCompletedAlert = false
  } = options;

  const requestedAmount = round2(Math.max(0, Number(rawReqAmt) || 0));

  // Caso 1: Sem estorno ou valor zerado
  if (resolution === "no_refund" || requestedAmount <= 0.009) {
    const status = requestedAmount <= 0.009 && resolution !== "no_refund" ? "cancelado_sem_cobranca" : "sem_reembolso";
    r.refundStatus = status;
    r.refundAmount = 0;
    return {
      refund: null,
      status,
      refundAmount: 0,
      refundedAmount: 0,
      guestMessage: buildGuestRefundStatusText(r, { status, requestedAmount: 0 })
    };
  }

  // Idempotência: evita duplicar registro para a mesma operação
  const idemKey = idempotencyKey || `${origin}:${r.id}:${r.cancelledAt || `${r.checkinDate}_${r.checkoutDate}`}:${requestedAmount.toFixed(2)}`;
  const existing = refunds.find((x) => x && x.idempotencyKey === idemKey);
  if (existing) {
    return {
      refund: existing,
      status: existing.status,
      refundAmount: existing.requestedAmount,
      refundedAmount: existing.refundedAmount || 0,
      guestMessage: buildGuestRefundStatusText(r, existing),
      idempotentHit: true
    };
  }

  const refundRec = {
    id: makeRefundId(),
    idempotencyKey: idemKey,
    reservationId: r.id,
    reservationCode: r.code || `RES-${r.id}`,
    packageCode: r.packageCode || r.packageId || null,
    flatNumber: String(r.flatNumber || ""),
    guestName: r.guestName || r.requesterName || "Hóspede",
    guestPhone: r.requesterPhone || r.requesterInfo?.whatsapp || r.guestPhone || "",
    guestDocument: r.guestDocument || r.requesterInfo?.cpf || r.companyCnpj || "",
    channel: r.channel || "site_direto",
    paymentMethod: r.paymentMethod || "pix",
    origin,
    originLabel,
    reason: reason || r.cancellationReason || "",
    isSelfService: Boolean(isSelfService),
    isFullRefund: Boolean(isFullRefund),
    requestedAmount,
    refundedAmount: 0,
    processingAmount: 0,
    status: "pendente_manual",
    gateway: null,
    receiptId: null,
    pendingReason: null,
    gatewayTransactions: [],
    attempts: [],
    nfseActions: [],
    nfseAction: null,
    isLegacyBackfill: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    completedAt: null,
    resolvedBy: actor || null
  };

  refunds.unshift(refundRec);

  // Caso 2: Admin escolheu gerar crédito no CRM
  if (resolution === "credit") {
    await convertRefundRecordToCredit(db, r, refundRec, { actor, ...deps });
    if (!suppressAdminAlert) {
      await notifyAdminRefundEvent(db, refundRec, deps);
    }
    return {
      refund: refundRec,
      status: refundRec.status,
      refundAmount: refundRec.requestedAmount,
      refundedAmount: refundRec.refundedAmount,
      guestMessage: buildGuestRefundStatusText(r, refundRec)
    };
  }

  // Caso 3: Admin optou explicitamente por deixar na fila pendente manual
  if (resolution === "manual_pending") {
    refundRec.status = "pendente_manual";
    refundRec.pendingReason = "Registrado para tratativa manual pelo administrador.";
    syncRefundStateToReservation(db, r, refundRec, deps);
    if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_manual_pending");
    if (!suppressAdminAlert) await notifyAdminRefundEvent(db, refundRec, deps);
    return {
      refund: refundRec,
      status: refundRec.status,
      refundAmount: refundRec.requestedAmount,
      refundedAmount: 0,
      guestMessage: buildGuestRefundStatusText(r, refundRec)
    };
  }

  // Caso 4: Trava absoluta para canais externos (OTA/B2B/Boleto sem gateway direto)
  if (isExternalNonRefundableChannel(r)) {
    refundRec.status = "pendente_manual";
    refundRec.pendingReason = `Canal externo (${r.channel || r.paymentMethod || "OTA/B2B"}) — estorno automático bloqueado por segurança. Conferir manualmente.`;
    syncRefundStateToReservation(db, r, refundRec, deps);
    if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_external_channel_blocked");
    if (!suppressAdminAlert) await notifyAdminRefundEvent(db, refundRec, deps);
    return {
      refund: refundRec,
      status: refundRec.status,
      refundAmount: refundRec.requestedAmount,
      refundedAmount: 0,
      guestMessage: buildGuestRefundStatusText(r, refundRec)
    };
  }

  // Caso 5: Autoatendimento respeita flag global + teto de segurança (padrão R$ 2.000,00)
  if (isSelfService) {
    if (!cfg.autoRefundEnabled) {
      refundRec.status = "aguardando_aprovacao";
      refundRec.pendingReason = "Estorno automático desativado nas Configurações — aguardando aprovação em 1 clique do gestor.";
      syncRefundStateToReservation(db, r, refundRec, deps);
      if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_awaiting_approval");
      if (!suppressAdminAlert) await notifyAdminRefundEvent(db, refundRec, deps);
      return {
        refund: refundRec,
        status: refundRec.status,
        refundAmount: refundRec.requestedAmount,
        refundedAmount: 0,
        guestMessage: buildGuestRefundStatusText(r, refundRec)
      };
    }

    if (cfg.autoRefundLimit > 0 && requestedAmount > cfg.autoRefundLimit + 0.009) {
      refundRec.status = "aguardando_aprovacao";
      refundRec.pendingReason = `Valor de R$ ${formatMoneyBr(requestedAmount)} excede o teto automático de R$ ${formatMoneyBr(cfg.autoRefundLimit)} — aguardando aprovação em 1 clique do gestor.`;
      syncRefundStateToReservation(db, r, refundRec, deps);
      if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_over_limit_approval");
      if (!suppressAdminAlert) await notifyAdminRefundEvent(db, refundRec, deps);
      return {
        refund: refundRec,
        status: refundRec.status,
        refundAmount: refundRec.requestedAmount,
        refundedAmount: 0,
        guestMessage: buildGuestRefundStatusText(r, refundRec)
      };
    }
  }

  // Caso 6: Dispara devolução real via gateway (Banco Inter PIX ou Mercado Pago)
  await executeGatewayRefundForRecord(db, r, refundRec, deps, { actor });

  if (!suppressAdminAlert) {
    await notifyAdminRefundEvent(db, refundRec, deps);
  }
  if (!suppressGuestCompletedAlert && !isSelfService && refundRec.status === "estornado") {
    // Em cancelamento no Portal, o próprio template reservation_cancelled já leva {{status_estorno}} atualizado;
    // em ações separadas (ex.: redução de diárias ou execução posterior), avisa o hóspede da conclusão.
    await notifyGuestRefundCompleted(db, r, refundRec, deps);
  }

  return {
    refund: refundRec,
    status: refundRec.status,
    refundAmount: refundRec.requestedAmount,
    refundedAmount: refundRec.refundedAmount || 0,
    guestMessage: buildGuestRefundStatusText(r, refundRec)
  };
}

/**
 * Ação Admin 1: Aprovar / Executar / Retentar estorno via gateway (Inter PIX ou Mercado Pago)
 */
export async function adminExecuteRefund(db, refundId, { actor = null, amountOverride = null } = {}, deps = {}) {
  const refunds = ensureRefundsCollection(db);
  const rec = refunds.find((x) => x && x.id === refundId);
  if (!rec) throw new Error("Solicitação de estorno não encontrada.");
  if (rec.status === "estornado") throw new Error("Este estorno já foi concluído anteriormente.");
  if (rec.status === "credito_gerado") throw new Error("Este estorno já foi convertido em crédito no CRM.");
  if (rec.status === "cancelado") throw new Error("Esta solicitação de estorno foi encerrada.");

  const r = (db.reservations || []).find((x) => x && (Number(x.id) === Number(rec.reservationId) || x.code === rec.reservationCode));
  if (!r) throw new Error("Reserva vinculada não encontrada.");

  if (amountOverride !== null && amountOverride !== undefined && amountOverride !== "") {
    const newAmt = round2(Number(amountOverride));
    if (newAmt <= 0) throw new Error("Informe um valor de estorno válido maior que zero.");
    rec.requestedAmount = newAmt;
  }

  const prevStatus = rec.status;
  await executeGatewayRefundForRecord(db, r, rec, deps, { actor });
  await notifyAdminRefundEvent(db, rec, deps);
  if (rec.status === "estornado" && prevStatus !== "estornado") {
    await notifyGuestRefundCompleted(db, r, rec, deps);
  }
  return rec;
}

/**
 * Ação Admin 2: Consultar status de devoluções Inter em EM_PROCESSAMENTO (também usada pelo job periódico)
 */
export async function syncProcessingInterRefund(db, refundId, deps = {}) {
  const refunds = ensureRefundsCollection(db);
  const rec = refunds.find((x) => x && x.id === refundId);
  if (!rec) throw new Error("Estorno não encontrado.");
  const r = (db.reservations || []).find((x) => x && (Number(x.id) === Number(rec.reservationId) || x.code === rec.reservationCode));
  const checkFn = typeof deps.checkInterPixRefundStatus === "function" ? deps.checkInterPixRefundStatus : checkInterPixRefundStatus;

  const processingTxs = (rec.gatewayTransactions || []).filter(
    (tx) => tx && tx.gateway === "inter_pix" && tx.status === "processando" && tx.e2eId && tx.devolucaoId
  );
  if (processingTxs.length === 0) return { changed: false, refund: rec };

  let changed = false;
  let newlyConfirmed = 0;
  const errors = [];

  for (const tx of processingTxs) {
    const checkRes = await checkFn({
      e2eId: tx.e2eId,
      devolucaoId: tx.devolucaoId,
      getInterAccessToken: deps.getInterAccessToken,
      getInterHttpsAgent: deps.getInterHttpsAgent
    });
    if (!checkRes?.ok) continue;
    const st = String(checkRes.status || "").toUpperCase();
    if (st === "DEVOLVIDO") {
      tx.status = "estornado";
      tx.gatewayStatus = "DEVOLVIDO";
      if (checkRes.rtrId) tx.rtrId = checkRes.rtrId;
      tx.confirmedAt = new Date().toISOString();
      newlyConfirmed = round2(newlyConfirmed + (Number(tx.amount) || 0));
      changed = true;
    } else if (st === "NAO_REALIZADO") {
      tx.status = "falhou";
      tx.gatewayStatus = "NAO_REALIZADO";
      tx.error = checkRes.motivo || "Devolução PIX não realizada pelo Banco Inter.";
      errors.push(tx.error);
      changed = true;
    }
  }

  if (changed) {
    rec.refundedAmount = round2((Number(rec.refundedAmount) || 0) + newlyConfirmed);
    const stillProc = (rec.gatewayTransactions || [])
      .filter((tx) => tx && tx.status === "processando")
      .reduce((s, tx) => round2(s + (Number(tx.amount) || 0)), 0);
    rec.processingAmount = stillProc;
    rec.updatedAt = new Date().toISOString();

    if (rec.refundedAmount >= round2(rec.requestedAmount) - 0.01) {
      rec.status = "estornado";
      rec.completedAt = new Date().toISOString();
      rec.pendingReason = null;
      const doneTx = rec.gatewayTransactions.find((tx) => tx.rtrId || tx.devolucaoId);
      if (doneTx) rec.receiptId = doneTx.rtrId || doneTx.devolucaoId;
    } else if (errors.length > 0 && stillProc <= 0) {
      rec.status = "falhou";
      rec.pendingReason = errors.join(" | ");
    }

    if (r) {
      syncRefundStateToReservation(db, r, rec, deps);
      if (rec.status === "estornado") {
        await handleNfseAfterRefund(db, r, rec, deps);
      }
    }
    if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_status_synced");
    await notifyAdminRefundEvent(db, rec, deps);
    if (r && rec.status === "estornado") {
      await notifyGuestRefundCompleted(db, r, rec, deps);
    }
  }

  return { changed, refund: rec };
}

/**
 * Ação Admin 3: Enviar PIX avulso via Banco Inter (sendInterPix) informando a chave PIX do hóspede
 * (apenas mediante ação explícita do admin para casos sem e2eId/mpPaymentId)
 */
export async function adminSendPixCashoutRefund(db, refundId, { pixKey, amountOverride = null, notes = "", actor = null } = {}, deps = {}) {
  const refunds = ensureRefundsCollection(db);
  const rec = refunds.find((x) => x && x.id === refundId);
  if (!rec) throw new Error("Solicitação de estorno não encontrada.");
  if (rec.status === "estornado") throw new Error("Este estorno já foi concluído anteriormente.");
  if (rec.status === "credito_gerado") throw new Error("Este estorno já foi convertido em crédito.");

  const cleanKey = String(pixKey || "").trim();
  if (!cleanKey) throw new Error("Informe a chave PIX do beneficiário para realizar a devolução.");
  if (typeof deps.sendInterPix !== "function") throw new Error("Serviço de envio PIX Banco Inter indisponível.");

  const lockKey = `cashout:${rec.id}`;
  if (inFlightRefundLocks.has(lockKey)) throw new Error("Envio PIX já está em andamento para este estorno.");

  inFlightRefundLocks.add(lockKey);
  try {
    const r = (db.reservations || []).find((x) => x && (Number(x.id) === Number(rec.reservationId) || x.code === rec.reservationCode));
    const amt = amountOverride !== null && amountOverride !== undefined && amountOverride !== ""
      ? round2(Number(amountOverride))
      : round2(Math.max(0, rec.requestedAmount - (Number(rec.refundedAmount) || 0)));
    if (amt <= 0) throw new Error("Valor do PIX de estorno inválido.");

    const idemKey = `ref-pix-${rec.id}-${amt.toFixed(2)}`.slice(0, 64);
    const pixRes = await deps.sendInterPix({
      amount: amt,
      pixKey: cleanKey,
      description: `Estorno Reserva ${rec.reservationCode} CorpFlats`,
      idempotencyKey: idemKey
    });

    if (pixRes?.simulated) {
      throw new Error("Banco Inter em modo simulação (credenciais cash-out não configuradas no servidor).");
    }

    const receipt = pixRes?.txId || pixRes?.codigoSolicitacao || idemKey;
    const nowIso = new Date().toISOString();
    rec.gatewayTransactions = Array.isArray(rec.gatewayTransactions) ? rec.gatewayTransactions : [];
    rec.gatewayTransactions.push({
      gateway: "inter_pix_cashout",
      pixKey: cleanKey,
      txId: receipt,
      amount: amt,
      status: "estornado",
      gatewayStatus: pixRes?.status || "ENVIADO",
      notes,
      at: nowIso
    });
    rec.attempts = Array.isArray(rec.attempts) ? rec.attempts : [];
    rec.attempts.push({
      at: nowIso,
      actor: actor?.name || "Administrador",
      gateway: "inter_pix_cashout",
      amount: amt,
      result: "estornado",
      receiptId: receipt
    });

    rec.requestedAmount = Math.max(rec.requestedAmount, amt);
    rec.refundedAmount = round2((Number(rec.refundedAmount) || 0) + amt);
    rec.status = "estornado";
    rec.gateway = "inter_pix_cashout";
    rec.receiptId = receipt;
    rec.pixKeyUsed = cleanKey;
    rec.manualNotes = notes || null;
    rec.pendingReason = null;
    rec.completedAt = nowIso;
    rec.updatedAt = nowIso;
    rec.resolvedBy = actor || { name: "Administrador", role: "admin" };

    if (r) {
      syncRefundStateToReservation(db, r, rec, deps);
      await handleNfseAfterRefund(db, r, rec, deps);
    }
    if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_pix_cashout_done");

    await notifyAdminRefundEvent(db, rec, deps);
    if (r) await notifyGuestRefundCompleted(db, r, rec, deps);
    return rec;
  } finally {
    inFlightRefundLocks.delete(lockKey);
  }
}

/**
 * Ação Admin 4: Converter estorno em crédito no CRM (db.guestCredits + guest.creditBalance)
 */
export async function convertRefundRecordToCredit(db, r, rec, { actor = null, notes = "", amountOverride = null, saveDatabase = null, addReservationAuditLog = null } = {}) {
  if (!rec) throw new Error("Solicitação de estorno não encontrada.");
  if (rec.status === "estornado") throw new Error("Este estorno já foi pago/devolvido.");
  if (rec.status === "credito_gerado") return rec;

  const amt = amountOverride !== null && amountOverride !== undefined && amountOverride !== ""
    ? round2(Number(amountOverride))
    : round2(Math.max(0, rec.requestedAmount - (Number(rec.refundedAmount) || 0)));
  if (amt <= 0) throw new Error("Valor para crédito inválido.");

  const nowIso = new Date().toISOString();
  const creditEntry = {
    id: `CRED-REF-${rec.reservationId}-${Date.now()}`,
    code: `CRD-${Math.floor(100000 + Math.random() * 900000)}`,
    packageCode: rec.packageCode || null,
    sourceReservationId: rec.reservationId,
    sourceReservationCode: rec.reservationCode,
    flatNumber: rec.flatNumber,
    beneficiaryName: rec.guestName || r?.guestName || "Hóspede",
    beneficiaryPhone: rec.guestPhone || r?.guestPhone || "",
    beneficiaryDocument: rec.guestDocument || r?.guestDocument || "",
    amount: amt,
    remainingAmount: amt,
    status: "ativo",
    reason: notes || `Crédito gerado por cancelamento/estorno da reserva ${rec.reservationCode}`,
    createdAt: nowIso
  };

  if (!Array.isArray(db.guestCredits)) db.guestCredits = [];
  db.guestCredits.push(creditEntry);

  const cleanDoc = onlyDigits(creditEntry.beneficiaryDocument);
  const cleanPhone = onlyDigits(creditEntry.beneficiaryPhone);
  if (Array.isArray(db.guests)) {
    const crmGuest = db.guests.find((g) => {
      if (!g) return false;
      const gDoc = onlyDigits(g.cpf || g.document || g.documentNumber || "");
      const gPhone = onlyDigits(g.phone || "");
      return (cleanDoc && gDoc === cleanDoc) || (cleanPhone.length >= 10 && gPhone.endsWith(cleanPhone.slice(-9)));
    });
    if (crmGuest) {
      crmGuest.creditBalance = round2((Number(crmGuest.creditBalance) || 0) + amt);
    }
  }

  rec.status = "credito_gerado";
  rec.gateway = "credit";
  rec.refundedAmount = amt;
  rec.creditId = creditEntry.id;
  rec.creditCode = creditEntry.code;
  rec.receiptId = creditEntry.code;
  rec.pendingReason = null;
  rec.manualNotes = notes || null;
  rec.completedAt = nowIso;
  rec.updatedAt = nowIso;
  rec.resolvedBy = actor || { name: "Administrador", role: "admin" };

  if (r) {
    r.creditGeneratedId = creditEntry.id;
    r.creditGeneratedCode = creditEntry.code;
    syncRefundStateToReservation(db, r, rec, { addReservationAuditLog });
  }
  if (typeof saveDatabase === "function") saveDatabase("refund_converted_credit");
  return rec;
}

/**
 * Ação Admin 5: Dar baixa manual (estornado fora do sistema, ex.: app do banco/MP) ou encerrar sem estorno
 */
export async function adminMarkRefundManual(
  db,
  refundId,
  { action = "manual_refunded", receiptId = "", notes = "", amountOverride = null, notifyGuest = true, actor = null } = {},
  deps = {}
) {
  const refunds = ensureRefundsCollection(db);
  const rec = refunds.find((x) => x && x.id === refundId);
  if (!rec) throw new Error("Solicitação de estorno não encontrada.");
  if (rec.status === "estornado") throw new Error("Este estorno já foi concluído.");

  const r = (db.reservations || []).find((x) => x && (Number(x.id) === Number(rec.reservationId) || x.code === rec.reservationCode));
  const nowIso = new Date().toISOString();

  if (action === "dismiss_no_refund") {
    rec.status = "cancelado";
    rec.pendingReason = notes || "Encerrado manualmente pelo administrador (sem estorno devido).";
    rec.manualNotes = notes || null;
    rec.completedAt = nowIso;
    rec.updatedAt = nowIso;
    rec.resolvedBy = actor || { name: "Administrador", role: "admin" };
    if (r) {
      r.refundStatus = "sem_reembolso";
      r.refundAmount = 0;
      r.updatedAt = nowIso;
    }
    if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_dismissed_manual");
    return rec;
  }

  const amt = amountOverride !== null && amountOverride !== undefined && amountOverride !== ""
    ? round2(Number(amountOverride))
    : round2(rec.requestedAmount);
  if (amt <= 0) throw new Error("Informe um valor estornado válido.");

  rec.requestedAmount = Math.max(rec.requestedAmount, amt);
  rec.refundedAmount = amt;
  rec.status = "estornado";
  rec.gateway = "manual_external";
  rec.receiptId = String(receiptId || "").trim() || `MANUAL-${Date.now()}`;
  rec.manualNotes = String(notes || "").trim() || "Baixa manual efetuada pelo administrador.";
  rec.pendingReason = null;
  rec.completedAt = nowIso;
  rec.updatedAt = nowIso;
  rec.resolvedBy = actor || { name: "Administrador", role: "admin" };
  rec.attempts = Array.isArray(rec.attempts) ? rec.attempts : [];
  rec.attempts.push({
    at: nowIso,
    actor: rec.resolvedBy.name,
    gateway: "manual_external",
    amount: amt,
    result: "estornado",
    receiptId: rec.receiptId,
    notes: rec.manualNotes
  });

  if (r) {
    syncRefundStateToReservation(db, r, rec, deps);
    await handleNfseAfterRefund(db, r, rec, deps);
  }
  if (typeof deps.saveDatabase === "function") deps.saveDatabase("refund_marked_manual");
  if (r && notifyGuest) {
    await notifyGuestRefundCompleted(db, r, rec, deps);
  }
  return rec;
}

/**
 * Backfill PASSIVO (zero disparo automático!) de reservas já canceladas anteriormente (ex.: RES-712-0768)
 * que possuem estorno em aberto ou valor pago sem resolução de estorno registrada.
 */
export function syncLegacyPendingRefunds(db) {
  if (!db || !Array.isArray(db.reservations)) return { added: 0 };
  const refunds = ensureRefundsCollection(db);
  const existingResIds = new Set(refunds.map((x) => String(x.reservationId)));
  const existingResCodes = new Set(refunds.map((x) => String(x.reservationCode || "").toUpperCase()).filter(Boolean));
  const cutoffMs = Date.now() - 180 * 86400000;
  let added = 0;

  for (const r of db.reservations) {
    if (!r || !isReservationCancelledStatus(r.status)) continue;
    const codeUpper = String(r.code || "").toUpperCase();
    if (existingResIds.has(String(r.id)) || (codeUpper && existingResCodes.has(codeUpper))) continue;

    const rStatus = String(r.refundStatus || "").toLowerCase().trim();
    const isExplicitPendingLegacy = [
      "estorno_100%_solicitado",
      "estorno_parcial_solicitado",
      "estorno_solicitado",
      "pendente",
      "pendente_manual",
      "aguardando_aprovacao"
    ].includes(rStatus);

    const isAlreadySettledLegacy = [
      "estornado",
      "estorno_concluido",
      "credito_gerado",
      "sem_reembolso",
      "cancelado_sem_cobranca",
      "nao_aplicavel"
    ].includes(rStatus);

    if (isAlreadySettledLegacy) continue;

    const paidAmt = round2(Number(r.paidAmount || 0));
    const explicitRefundAmt = round2(Number(r.refundAmount || 0));
    const cancelledMs = r.cancelledAt ? new Date(r.cancelledAt).getTime() : (r.updatedAt ? new Date(r.updatedAt).getTime() : 0);
    const isRecentDirectPaidCancelled =
      !rStatus &&
      paidAmt > 0.01 &&
      !isExternalNonRefundableChannel(r) &&
      (!cancelledMs || cancelledMs >= cutoffMs);

    if (!isExplicitPendingLegacy && !isRecentDirectPaidCancelled) continue;

    const amount = explicitRefundAmt > 0 ? explicitRefundAmt : paidAmt;
    if (amount <= 0.01) continue;

    const nowIso = new Date().toISOString();
    const hasE2e = isValidRealPixE2eId(r.pixEndToEndId) ||
      (Array.isArray(r.payments) && r.payments.some((p) => p && isValidRealPixE2eId(p.endToEndId || p.pixEndToEndId)));
    const hasMp = Boolean(r.mpPaymentId) ||
      (Array.isArray(r.payments) && r.payments.some((p) => p && p.mpPaymentId));

    const rec = {
      id: makeRefundId(),
      idempotencyKey: `legacy:${r.id}:${r.cancelledAt || "v1"}`,
      reservationId: r.id,
      reservationCode: r.code || `RES-${r.id}`,
      packageCode: r.packageCode || r.packageId || null,
      flatNumber: String(r.flatNumber || ""),
      guestName: r.guestName || r.requesterName || "Hóspede",
      guestPhone: r.requesterPhone || r.requesterInfo?.whatsapp || r.guestPhone || "",
      guestDocument: r.guestDocument || r.requesterInfo?.cpf || r.companyCnpj || "",
      channel: r.channel || "site_direto",
      paymentMethod: r.paymentMethod || "pix",
      origin: "legacy_backfill",
      originLabel: isExplicitPendingLegacy ? "Cancelamento anterior (estorno não executado)" : "Reserva paga cancelada anteriormente",
      reason: r.cancellationReason || "Cancelamento anterior à automação de estornos",
      isSelfService: false,
      isFullRefund: paidAmt <= 0 || amount >= paidAmt - 0.05,
      requestedAmount: amount,
      refundedAmount: 0,
      processingAmount: 0,
      status: "pendente_manual",
      gateway: hasMp ? "mercadopago" : (hasE2e ? "inter_pix" : null),
      receiptId: null,
      pendingReason: "Reserva cancelada antes do motor automático de estornos — revise e execute em 1 clique ou dê baixa manual se já devolveu pelo banco.",
      gatewayTransactions: [],
      attempts: [],
      nfseActions: findActiveInvoicesForReservation(db, r).map((inv) => ({
        invoiceId: inv.id,
        numeroNfse: inv.numeroNfse,
        status: "manual_alert",
        message: `NFS-e Nº ${inv.numeroNfse} ativa vinculada a esta reserva.`
      })),
      nfseAction: null,
      isLegacyBackfill: true,
      createdAt: r.cancelledAt || r.updatedAt || nowIso,
      updatedAt: nowIso,
      completedAt: null,
      resolvedBy: null
    };
    if (rec.nfseActions.length > 0) rec.nfseAction = rec.nfseActions[0];

    refunds.push(rec);
    existingResIds.add(String(r.id));
    if (codeUpper) existingResCodes.add(codeUpper);
    added++;
  }

  return { added };
}

/**
 * Preview completo de estorno antes do Cancelamento Manual no PMS
 */
export async function buildReservationRefundPreview(db, r, deps = {}) {
  const cfg = getRefundConfig(db);
  const isPaid = Number(r.paidAmount) > 0.01 || r.paymentStatus === "pago_total" || r.paymentStatus === "pago";
  const effectivePaid = round2(Number(r.paidAmount) > 0 ? Number(r.paidAmount) : (isPaid ? Number(r.totalAmount || 0) : 0));
  const isExternal = isExternalNonRefundableChannel(r);

  const sources = isPaid && !isExternal
    ? await resolveRefundablePaymentSources(db, r, deps, { allowRemoteRecovery: false })
    : [];
  const totalGatewayRefundable = round2(sources.reduce((s, x) => s + (Number(x.remainingAmount) || 0), 0));
  const activeInvoices = findActiveInvoicesForReservation(db, r);

  // Calcula também política de 24h apenas como referência informativa ao admin
  const cancelCfg = db?.siteConfig?.cancellationPolicy || db?.settings?.cancellationPolicy || { freeCancellationHours: 24, noShowPenaltyPercent: 100 };
  const freeHours = Math.max(0, Number(cancelCfg?.freeCancellationHours ?? 24));
  const checkinTimeRef = /^\d{2}:\d{2}$/.test(String(r.checkinTime || "")) ? String(r.checkinTime) : "14:00";
  const checkinDate = r.checkinDate ? new Date(`${r.checkinDate}T${checkinTimeRef}:00-03:00`) : new Date();
  const deadlineDate = new Date(checkinDate.getTime() - freeHours * 3600 * 1000);
  const isBeforeDeadline = Date.now() <= deadlineDate.getTime();

  return {
    reservationId: r.id,
    reservationCode: r.code,
    flatNumber: r.flatNumber,
    guestName: r.guestName,
    channel: r.channel || "site_direto",
    paymentMethod: r.paymentMethod || "pix",
    totalAmount: round2(r.totalAmount || 0),
    paidAmount: effectivePaid,
    isPaid: effectivePaid > 0.01,
    isExternalChannel: isExternal,
    isBeforeDeadline,
    freeCancellationHours: freeHours,
    autoRefundLimit: cfg.autoRefundLimit,
    hasAutoGateway: totalGatewayRefundable > 0.01,
    totalGatewayRefundable,
    detectedGateways: sources.map((s) => ({
      gateway: s.gateway,
      sourceId: s.sourceId,
      originalAmount: s.originalAmount,
      alreadyRefunded: s.alreadyRefunded,
      remainingAmount: s.remainingAmount
    })),
    activeInvoices: activeInvoices.map((inv) => ({
      id: inv.id,
      numeroNfse: inv.numeroNfse,
      valorServico: inv.valorServico,
      status: inv.status
    })),
    existingRefunds: ensureRefundsCollection(db).filter(
      (x) => x && (Number(x.reservationId) === Number(r.id) || (r.code && x.reservationCode === r.code))
    )
  };
}

/**
 * Job periódico para conciliar todas as devoluções Banco Inter em status "processando"
 */
export async function reconcileAllProcessingRefunds(db, deps = {}) {
  const refunds = ensureRefundsCollection(db);
  const targets = refunds.filter((rec) => rec && rec.status === "processando");
  let updatedCount = 0;
  for (const rec of targets) {
    try {
      const out = await syncProcessingInterRefund(db, rec.id, deps);
      if (out?.changed) updatedCount++;
    } catch (err) {
      console.warn(`[RefundReconciler] Erro ao conciliar estorno ${rec.id}:`, err?.message || err);
    }
  }
  return { checked: targets.length, updated: updatedCount };
}
