/**
 * Targeted Regression Test Suite — Sunday Upsell ("Domingo Sem Pressa") Payment Reconciliation & Operational Sync
 * Incident: Guest Zean (Flat 712) paid Sunday Upsell PIX, but payment wasn't detected/confirmed,
 * reservation wasn't extended, system kept requesting check-out and triggered post-checkout maid cleaning.
 *
 * Execution: node --test tests/sunday-upsell-payment-reconcile.test.mjs
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

const unitIsolatedDbPath = path.join(os.tmpdir(), `test-sunday-upsell-unit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`);
fs.writeFileSync(unitIsolatedDbPath, JSON.stringify({ reservations: [], flats: [], settings: {}, zapiConfig: { enabled: false } }), "utf-8");
process.env.NODE_ENV = "test";
process.env.DATA_FILE = unitIsolatedDbPath;
process.env.DATABASE_FILE = unitIsolatedDbPath;
delete process.env.DATABASE_URL;

const {
  matchesSundayUpsellTxId,
  matchInterExtratoPixForSundayUpsell,
  confirmSundayUpsellPayment,
  reconcilePendingSundayUpsellPayment,
  reconcilePendingSundayUpsellPayments
} = await import("../artifacts/api-server/demo-server.mjs");

const {
  deliverQueueItem,
  reactivateSundayUpsellOffers,
  generateStaticPixPayload
} = await import("../artifacts/api-server/zapi-service.mjs");

const TEST_PORT = 4317;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const isolatedDbPath = path.join(os.tmpdir(), `test-sunday-upsell-zean-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`);

let serverProcess = null;

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch (_) {}
}

describe("Domingo Sem Pressa — Reconciliação Ativa, TXID, Governança e Check-out (Incidente Flat 712)", () => {
  const sundayDate = "2026-12-13";
  const mondayDate = "2026-12-14";

  it("1. Auto-Sync COB confirma pagamento sem webhook, atualiza reserva, move limpeza (sem effectiveDate) e reagenda check-out", async () => {
    const sentMessages = [];
    const mockSendZapi = async (_cfg, payload) => {
      sentMessages.push(payload);
      return { success: true, simulated: true, method: "text" };
    };

    const mockDb = {
      zapiConfig: { enabled: true },
      sundayUpsellConfig: {
        enabled: true,
        sundayUpsellDiscountPercent: 35,
        emergencyRollback20261104Applied: true,
        productionActivated20261104: true
      },
      flats: [{ id: 14, number: "712", name: "Flat 712", isActive: true }],
      reservations: [
        {
          id: 901,
          code: "RES-712-ZEAN",
          flatId: 14,
          flatNumber: "712",
          guestName: "Zean",
          guestPhone: "5521999990712",
          status: "confirmada",
          channel: "airbnb",
          checkinDate: "2026-12-11",
          checkoutDate: sundayDate,
          checkoutTime: "12:00",
          nights: 2,
          numNights: 2,
          dailyRate: 200.0,
          dailyRates: [
            { date: "2026-12-11", rate: 200 },
            { date: "2026-12-12", rate: 200 }
          ],
          totalAmount: 400.0,
          paidAmount: 400.0,
          paymentStatus: "pago_total",
          charges: [],
          payments: [{ id: "pay_orig", amount: 400.0, method: "pix", date: "2026-12-10T10:00:00.000Z" }],
          pendingSundayUpsell: {
            txid: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
            txidHistory: ["a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4"],
            pixIsDynamic: true,
            discountPercent: 35,
            normalDailyRate: 200.0,
            promotionalPrice: 130.0,
            originalCheckoutDate: sundayDate,
            targetCheckoutDate: mondayDate,
            originalCheckoutTime: "12:00",
            targetCheckoutTime: "12:00",
            createdAt: "2026-12-12T22:00:00.000Z",
            expiresAt: "2026-12-13T15:00:00.000Z",
            status: "pending_payment",
            isSilentUpsellHold: true
          },
          pendingModification: {
            status: "awaiting_payment",
            type: "sunday_upsell",
            newCheckoutDate: mondayDate,
            newCheckoutTime: "12:00",
            expiresAt: "2026-12-13T15:00:00.000Z",
            isSilentUpsellHold: true
          }
        }
      ],
      cleaningRequests: [
        {
          id: 7701,
          flatId: 14,
          flatNumber: "712",
          reservationCode: "RES-712-ZEAN",
          reservationId: 901,
          requestDate: sundayDate,
          effectiveDate: sundayDate,
          source: "checkout",
          status: "dirty",
          isVacant: true,
          isVacantExplicitlySet: true,
          willCleanAt: `${sundayDate}T13:00:00.000Z`
        }
      ],
      whatsappQueue: [
        {
          id: "q_rem_712",
          reservationId: 901,
          reservationCode: "RES-712-ZEAN",
          triggerEvent: "checkout_reminder",
          templateId: "tpl_checkout_reminder",
          status: "scheduled",
          scheduledFor: "2026-12-13T12:30:00.000Z"
        },
        {
          id: "q_notdet_712",
          reservationId: 901,
          reservationCode: "RES-712-ZEAN",
          triggerEvent: "checkout_not_detected",
          templateId: "tpl_checkout_not_detected",
          status: "scheduled",
          scheduledFor: "2026-12-13T15:00:00.000Z"
        },
        {
          id: "q_sunrem_712",
          reservationId: 901,
          reservationCode: "RES-712-ZEAN",
          triggerEvent: "sunday_upsell_reminder",
          templateId: "tpl_sunday_upsell_reminder",
          status: "scheduled",
          scheduledFor: "2026-12-13T13:30:00.000Z"
        }
      ],
      whatsappHistory: [],
      whatsappConversations: []
    };

    const cobMock = async (txid) => {
      if (txid === "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4") {
        return {
          status: "CONCLUIDA",
          valor: { original: "130.00" },
          pix: [
            {
              valor: "130.00",
              endToEndId: "E00416968202612131410ZEAN00001",
              horario: "2026-12-13T14:10:00.000Z"
            }
          ]
        };
      }
      return null;
    };

    let saveCount = 0;
    const summary = await reconcilePendingSundayUpsellPayments({
      targetDb: mockDb,
      nowMs: new Date("2026-12-13T14:12:00.000Z").getTime(),
      source: "Banco Inter (Auto-Sync)",
      saveFn: () => { saveCount++; },
      deps: {
        checkInterPixCobStatus: cobMock,
        getCachedInterExtratoCompleto: async () => ({ transacoes: [] }),
        sendZapiMessage: mockSendZapi
      }
    });

    assert.strictEqual(summary.confirmedCount, 1);
    assert.deepStrictEqual(summary.confirmedCodes, ["RES-712-ZEAN"]);

    const r = mockDb.reservations[0];
    assert.strictEqual(r.checkoutDate, mondayDate);
    assert.strictEqual(r.previousCheckoutDate, sundayDate);
    assert.strictEqual(r.checkoutTime, "12:00");
    assert.strictEqual(r.nights, 3);
    assert.strictEqual(r.numNights, 3);
    assert.strictEqual(r.hasSundayUpsell, true);
    assert.strictEqual(r.pendingSundayUpsell.status, "paid");
    assert.strictEqual(r.pendingModification, undefined);
    assert.strictEqual(r.totalAmount, 530.0);
    assert.strictEqual(r.paidAmount, 530.0);
    assert.ok(r.dailyRates.some(d => d.date === sundayDate && d.rate === 130.0 && d.isSundayUpsell === true));

    // Governança: limpeza movida para segunda, effectiveDate removido e isVacant resetado!
    const cReq = mockDb.cleaningRequests[0];
    assert.strictEqual(cReq.requestDate, mondayDate);
    assert.strictEqual(cReq.targetDate, mondayDate);
    assert.strictEqual(cReq.effectiveDate, undefined);
    assert.strictEqual(cReq.isVacant, false);
    assert.strictEqual(cReq.willCleanAt, null);

    // Fila de Check-out reagendada para segunda e lembrete de upsell cancelado
    const qRem = mockDb.whatsappQueue.find(q => q.id === "q_rem_712");
    const qNotDet = mockDb.whatsappQueue.find(q => q.id === "q_notdet_712");
    const qSunRem = mockDb.whatsappQueue.find(q => q.id === "q_sunrem_712");
    assert.ok(qRem.scheduledFor.startsWith("2026-12-14T12:30:00"), `checkout_reminder deve ir para segunda 09:30 BRT (${qRem.scheduledFor})`);
    assert.ok(qNotDet.scheduledFor.startsWith("2026-12-14T15:00:00"), `checkout_not_detected deve ir para segunda 12:00 BRT (${qNotDet.scheduledFor})`);
    assert.strictEqual(qSunRem.status, "cancelled");

    // Confirmação WhatsApp enviada e registrada no histórico
    assert.strictEqual(sentMessages.length, 1);
    assert.strictEqual(sentMessages[0].phone, "5521999990712");
    assert.strictEqual(sentMessages[0].triggerEvent, "sunday_upsell_paid");
    assert.ok(sentMessages[0].message.includes("130,00"));
    assert.ok(sentMessages[0].message.includes("Flat 712"));
    assert.ok(r.sundayUpsellConfirmationSentAt);
    assert.strictEqual(mockDb.whatsappHistory.length, 1);
    assert.ok(saveCount > 0);

    // Idempotência: 2ª execução não duplica cobrança nem reenvia WhatsApp
    const secondRun = await reconcilePendingSundayUpsellPayments({
      targetDb: mockDb,
      nowMs: new Date("2026-12-13T14:15:00.000Z").getTime(),
      source: "Banco Inter (Auto-Sync)",
      saveFn: () => {},
      deps: {
        checkInterPixCobStatus: cobMock,
        getCachedInterExtratoCompleto: async () => ({ transacoes: [] }),
        sendZapiMessage: mockSendZapi
      }
    });
    assert.strictEqual(secondRun.confirmedCount, 0);
    assert.strictEqual(r.totalAmount, 530.0);
    assert.strictEqual(sentMessages.length, 1);
  });

  it("2. Recuperação pós-expiração (<24h) via Extrato Banco Inter: PIX estático legado truncado (25 chars) e nome curto 'Zean'", async () => {
    const legacyTx = "UPSELL_SUN_RES-712-0850_1734123456789".replace(/[^a-zA-Z0-9_]/g, "").slice(0, 35);
    const staticBrCode = generateStaticPixPayload({ amount: 130.0, txid: legacyTx });
    // Tag 62.05 dentro do BR Code tem exatamente 25 chars sem underscore
    const truncated25Tx = legacyTx.replace(/[^a-zA-Z0-9]/g, "").slice(0, 25).toUpperCase();
    assert.ok(staticBrCode.includes(truncated25Tx));

    const resLegacy = {
      id: 902,
      code: "RES-712-0850",
      flatId: 14,
      flatNumber: "712",
      guestName: "Zean",
      guestPhone: "5521999990712",
      status: "completed", // simula check-out prematuro já registrado no domingo
      checkoutDone: true,
      actualCheckoutAt: "2026-12-13T15:10:00.000Z",
      checkinDate: "2026-12-11",
      checkoutDate: sundayDate,
      totalAmount: 400.0,
      paidAmount: 400.0,
      paymentStatus: "pago_total",
      payments: [],
      pendingSundayUpsell: {
        txid: legacyTx,
        promotionalPrice: 130.0,
        normalDailyRate: 200.0,
        discountPercent: 35,
        originalCheckoutDate: sundayDate,
        targetCheckoutDate: mondayDate,
        createdAt: "2026-12-12T22:00:00.000Z",
        expiresAt: "2026-12-13T15:00:00.000Z",
        expiredAt: "2026-12-13T15:00:20.000Z",
        status: "expired" // JÁ EXPIROU às 12:00h BRT!
      }
    };

    // matchesSundayUpsellTxId casa o legado 35 chars com o truncado 25 chars!
    assert.strictEqual(matchesSundayUpsellTxId(resLegacy, truncated25Tx), true);

    const mockDb = {
      flats: [{ id: 14, number: "712", isActive: true }],
      reservations: [resLegacy],
      cleaningRequests: [],
      whatsappQueue: [],
      whatsappHistory: []
    };

    // 2A. Match no extrato via txId truncado (mesmo pago por terceiro/cônjuge)
    const transacoesStaticTx = [
      // Transação anterior à oferta deve ser ignorada
      {
        tipoTransacao: "PIX",
        tipoOperacao: "C",
        valor: 130.0,
        dataInclusao: "2026-12-12T10:00:00.000Z",
        detalhes: { txId: truncated25Tx, endToEndId: "E2E_OLD_BEFORE_OFFER", nomePagador: "ZEAN" }
      },
      // Transação real paga no domingo 11:58 BRT (14:58 UTC) por um terceiro com txId estático truncado
      {
        tipoTransacao: "PIX",
        tipoOperacao: "C",
        valor: 130.0,
        dataInclusao: "2026-12-13T14:58:00.000Z",
        detalhes: { txId: truncated25Tx, endToEndId: "E2E_REAL_STATIC_712", nomePagador: "MARIA TERCEIRA" }
      }
    ];

    const matchTx = matchInterExtratoPixForSundayUpsell(resLegacy, resLegacy.pendingSundayUpsell, transacoesStaticTx, mockDb);
    assert.ok(matchTx && matchTx.found);
    assert.strictEqual(matchTx.endToEndId, "E2E_REAL_STATIC_712");

    // 2B. Match no extrato sem txId (transferência direta / banco omitiu txId) pelo valor exato + nome curto "Zean"
    const transacoesNoTxId = [
      {
        tipoTransacao: "PIX",
        tipoOperacao: "C",
        valor: 130.0,
        dataInclusao: "2026-12-13T14:55:00.000Z",
        detalhes: { txId: "", endToEndId: "E2E_DIRECT_ZEAN_712", nomePagador: "ZEAN OLIVEIRA SANTOS" }
      }
    ];
    const matchName = matchInterExtratoPixForSundayUpsell(resLegacy, resLegacy.pendingSundayUpsell, transacoesNoTxId, mockDb);
    assert.ok(matchName && matchName.found);
    assert.strictEqual(matchName.endToEndId, "E2E_DIRECT_ZEAN_712");

    // 2C. Executa reconciliação completa às 13:02 BRT (16:02 UTC — após expiração!) e confirma que reabre o check-out prematuro!
    const sent = [];
    const rec = await reconcilePendingSundayUpsellPayment(resLegacy, {
      targetDb: mockDb,
      nowMs: new Date("2026-12-13T16:02:00.000Z").getTime(),
      source: "Banco Inter (Auto-Sync)",
      saveFn: () => {},
      deps: {
        checkInterPixCobStatus: async () => null,
        getCachedInterExtratoCompleto: async () => ({ transacoes: transacoesNoTxId }),
        sendZapiMessage: async (_cfg, payload) => {
          sent.push(payload);
          return { success: true };
        }
      }
    });

    assert.strictEqual(rec.paid, true);
    assert.strictEqual(rec.confirmed, true);
    assert.strictEqual(resLegacy.checkoutDate, mondayDate);
    assert.strictEqual(resLegacy.checkoutDone, false, "Check-out prematuro no domingo deve ser desfeito!");
    assert.strictEqual(resLegacy.status, "confirmada");
    assert.strictEqual(resLegacy.hasSundayUpsell, true);
    assert.strictEqual(sent.length, 1);
  });

  it("3. Reativação preserva txidHistory (pagamento no 1º PIX de sábado ainda é reconhecido)", async () => {
    globalThis.__CORPFLATS_TEST_MODE__ = true;
    const oldTxId = "aabbccdd11223344aabbccdd11223344";
    const mockDb = {
      sundayUpsellConfig: {
        enabled: true,
        sundayUpsellDiscountPercent: 35,
        emergencyRollback20261104Applied: true,
        productionActivated20261104: true
      },
      flats: [{ id: 14, number: "712", isActive: true }],
      reservations: [
        {
          id: 903,
          code: "RES-712-HIST",
          flatId: 14,
          flatNumber: "712",
          guestName: "Zean",
          guestPhone: "5521999990712",
          checkinDate: "2026-12-11",
          checkoutDate: sundayDate,
          dailyRate: 200.0,
          status: "confirmada",
          pendingSundayUpsell: {
            txid: oldTxId,
            promotionalPrice: 130.0,
            originalCheckoutDate: sundayDate,
            targetCheckoutDate: mondayDate,
            createdAt: "2026-12-12T22:00:00.000Z",
            expiresAt: "2026-12-13T15:00:00.000Z",
            status: "expired"
          }
        }
      ]
    };

    await reactivateSundayUpsellOffers(mockDb, null, {
      reservationCodes: ["RES-712-HIST"],
      durationOption: "60",
      sendWhatsApp: false,
      forceDate: sundayDate
    });

    const r = mockDb.reservations[0];
    assert.ok(Array.isArray(r.pendingSundayUpsell.txidHistory));
    assert.ok(r.pendingSundayUpsell.txidHistory.includes(oldTxId), "Deve preservar o txid anterior no txidHistory");
    assert.ok(r.pendingSundayUpsell.txidHistory.includes(r.pendingSundayUpsell.txid), "Deve incluir o novo txid no txidHistory");
    assert.ok(r.pendingSundayUpsell.txid.length <= 25 && /^[A-Z0-9]+$/.test(r.pendingSundayUpsell.txid), "Fallback estático deve ser estritamente alfanumérico <= 25 chars");
    assert.strictEqual(matchesSundayUpsellTxId(r, oldTxId), true, "Pagamento no 1º PIX deve casar mesmo após reativação");
  });

  it("4. Trava pré-disparo em deliverQueueItem concilia Domingo Sem Pressa antes de cobrar check-out (09:30 e 12:00)", async () => {
    const prevGlobalReconcile = globalThis.reconcilePendingSundayUpsellPayment;
    try {
      const mockDb = {
        zapiConfig: {
        enabled: false,
        testModeOnly: false,
        instanceId: "",
        token: "",
        clientToken: "",
        channels: {
          guest_schedule: { enabled: false, testMode: false },
          stay_operations: { enabled: false, testMode: false }
        }
      },
        whatsappTemplates: [],
        flats: [{ id: 14, number: "712", isActive: true }],
        reservations: [
          {
            id: 904,
            code: "RES-712-GUARD",
            flatId: 14,
            flatNumber: "712",
            guestName: "Zean",
            guestPhone: "5521999990712",
            status: "confirmada",
            checkinDate: "2026-12-11",
            checkoutDate: sundayDate,
            checkoutTime: "12:00",
            pendingSundayUpsell: {
              txid: "ff00ff00ff00ff00ff00ff00ff00ff00",
              promotionalPrice: 130.0,
              originalCheckoutDate: sundayDate,
              targetCheckoutDate: mondayDate,
              createdAt: "2026-12-12T22:00:00.000Z",
              expiresAt: "2026-12-13T15:00:00.000Z",
              status: "pending_payment"
            }
          }
        ],
        cleaningRequests: [],
        whatsappQueue: [],
        whatsappHistory: []
      };

      globalThis.reconcilePendingSundayUpsellPayment = async (resv) => {
        await confirmSundayUpsellPayment(
          resv,
          { amount: 130.0, paidAt: "2026-12-13T14:59:50.000Z", endToEndId: "E2E_RACE_GUARD", txId: resv.pendingSundayUpsell.txid, source: "Pré-disparo" },
          { targetDb: mockDb, saveFn: () => {}, skipSideEffects: true }
        );
        return { paid: true, confirmed: true };
      };

      const itemNotDetected = {
        id: "q_guard_12h",
        reservationId: 904,
        reservationCode: "RES-712-GUARD",
        flatId: 14,
        flatNumber: "712",
        guestName: "Zean",
        guestPhone: "5521999990712",
        triggerEvent: "checkout_not_detected",
        templateId: "tpl_checkout_not_detected",
        status: "scheduled",
        scheduledFor: "2026-12-13T15:00:00.000Z"
      };

      const out12h = await deliverQueueItem(mockDb, () => {}, itemNotDetected, {
        method: "automated",
        nowOverride: new Date("2026-12-13T15:00:05.000Z")
      });

      assert.strictEqual(out12h.deferred, true, "Cobrança de check-out das 12:00 deve ser adiada ao detectar pagamento do Domingo Sem Pressa");
      assert.strictEqual(mockDb.reservations[0].checkoutDate, mondayDate);
      assert.ok(String(itemNotDetected.scheduledFor).startsWith("2026-12-14T15:00:00"));

      // E o lembrete das 09:30 também deve ser adiado quando checkoutDate já está na segunda!
      const itemReminder = {
        id: "q_guard_0930",
        reservationId: 904,
        reservationCode: "RES-712-GUARD",
        flatId: 14,
        flatNumber: "712",
        guestName: "Zean",
        guestPhone: "5521999990712",
        triggerEvent: "checkout_reminder",
        templateId: "tpl_checkout_reminder",
        status: "scheduled",
        scheduledFor: "2026-12-13T12:30:00.000Z"
      };
      const out0930 = await deliverQueueItem(mockDb, () => {}, itemReminder, {
        method: "automated",
        nowOverride: new Date("2026-12-13T12:30:05.000Z")
      });
      assert.strictEqual(out0930.deferred, true, "Lembrete de check-out das 09:30 também deve ser adiado quando reserva foi estendida");
      assert.ok(String(itemReminder.scheduledFor).startsWith("2026-12-14T12:30:00"));
    } finally {
      globalThis.reconcilePendingSundayUpsellPayment = prevGlobalReconcile;
    }
  });
});

describe("Domingo Sem Pressa — Integração HTTP (/copiar-pix, /payment-status?upsell=1 e Webhook TXID Estático)", () => {
  const sundayDate = "2026-12-20";
  const mondayDate = "2026-12-21";
  const resCode = "RES-712-ZEAN-HTTP";
  const legacySavedTx = "UPSELL_SUN_RES-712-ZEAN-HTTP_17341234";
  const bankStaticTx25 = legacySavedTx.replace(/[^a-zA-Z0-9]/g, "").slice(0, 25).toUpperCase();

  before(async () => {
    const initialDb = {
      settings: {},
      zapiConfig: {
        enabled: false,
        testModeOnly: false,
        instanceId: "",
        token: "",
        clientToken: "",
        channels: {
          guest_schedule: { enabled: false, testMode: false },
          stay_operations: { enabled: false, testMode: false }
        }
      },
      sundayUpsellConfig: {
        enabled: true,
        sundayUpsellDiscountPercent: 35,
        emergencyRollback20261104Applied: true,
        productionActivated20261104: true
      },
      flats: [{ id: 14, number: "712", name: "Flat 712", isActive: true }],
      reservations: [
        {
          id: 950,
          code: resCode,
          flatId: 14,
          flatNumber: "712",
          guestName: "Zean",
          guestPhone: "5521999990712",
          status: "confirmada",
          channel: "whatsapp",
          checkinDate: "2026-12-18",
          checkoutDate: sundayDate,
          checkoutTime: "12:00",
          nights: 2,
          totalAmount: 400.0,
          paidAmount: 400.0,
          paymentStatus: "pago_total",
          charges: [{ id: "chg_1", description: "Diárias", amount: 400, date: "2026-12-17" }],
          payments: [{ id: "pay_1", amount: 400, method: "pix", date: "2026-12-17" }],
          pendingSundayUpsell: {
            txid: legacySavedTx,
            pixCopiaECola: generateStaticPixPayload({ amount: 130, txid: legacySavedTx }),
            discountPercent: 35,
            normalDailyRate: 200,
            promotionalPrice: 130,
            originalCheckoutDate: sundayDate,
            targetCheckoutDate: mondayDate,
            createdAt: "2026-12-19T22:00:00.000Z",
            expiresAt: "2099-12-20T15:00:00.000Z",
            status: "pending_payment",
            isSilentUpsellHold: true
          }
        }
      ],
      cleaningRequests: [
        {
          id: 9501,
          flatId: 14,
          flatNumber: "712",
          reservationCode: resCode,
          requestDate: sundayDate,
          effectiveDate: sundayDate,
          source: "checkout",
          status: "dirty"
        }
      ],
      whatsappQueue: [
        {
          id: "q_http_notdet",
          reservationId: 950,
          reservationCode: resCode,
          guestName: "Zean",
          guestPhone: "5521999990712",
          recipientType: "guest",
          triggerEvent: "checkout_not_detected",
          templateId: "tpl_checkout_not_detected",
          status: "scheduled",
          scheduledFor: "2026-12-20T15:00:00.000Z"
        }
      ]
    };

    fs.writeFileSync(isolatedDbPath, JSON.stringify(initialDb, null, 2), "utf-8");

    const env = { ...process.env };
    delete env.DATABASE_URL;

    serverProcess = spawn("node", ["artifacts/api-server/demo-server.mjs"], {
      cwd: rootDir,
      env: {
        ...env,
        PORT: String(TEST_PORT),
        DATA_FILE: isolatedDbPath,
        DATABASE_FILE: isolatedDbPath,
        NODE_ENV: "test"
      },
      stdio: "pipe"
    });

    let isReady = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE_URL}/api/system/version`);
        if (res.ok) {
          isReady = true;
          break;
        }
      } catch (_) {}
      await new Promise(r => setTimeout(r, 200));
    }
    if (!isReady) throw new Error(`Servidor isolado não iniciou na porta ${TEST_PORT}`);
  });

  after(async () => {
    if (serverProcess && serverProcess.pid) killProcessTree(serverProcess.pid);
    try {
      if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
      if (fs.existsSync(unitIsolatedDbPath)) fs.unlinkSync(unitIsolatedDbPath);
    } catch (_) {}
    setTimeout(() => process.exit(0), 100);
  });

  it("5.1 GET /payment-status?upsell=1 retorna paid=false antes do pagamento mesmo com reserva principal pago_total", async () => {
    const res = await fetch(`${BASE_URL}/api/pms/reservations/${resCode}/payment-status?upsell=1`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.paid, false, "NÃO pode retornar paid=true por causa da reserva principal já quitada!");
    assert.strictEqual(data.sundayUpsellPaid, false);
    assert.strictEqual(data.checkoutDate, sundayDate);
  });

  it("5.2 GET /copiar-pix/:code?upsell=1 injeta polling dedicado ?upsell=1", async () => {
    const res = await fetch(`${BASE_URL}/copiar-pix/${resCode}?upsell=1`);
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("upsell=1"), "Página deve fazer polling com ?upsell=1");
    assert.ok(html.includes("sundayUpsellPaid"), "Página deve validar data.sundayUpsellPaid");
  });

  it("5.3 POST /api/pms/inter/webhook com txid estático truncado (25 chars) confirma extensão, move limpeza e atualiza /payment-status?upsell=1", async () => {
    const whRes = await fetch(`${BASE_URL}/api/pms/inter/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pix: [
          {
            txid: bankStaticTx25,
            valor: "130.00",
            horario: "2026-12-13T14:40:00.000Z",
            endToEndId: "E2E_HTTP_STATIC_ZEAN_712"
          }
        ]
      })
    });
    assert.strictEqual(whRes.status, 200);

    await new Promise(r => setTimeout(r, 400));

    const statusRes = await fetch(`${BASE_URL}/api/pms/reservations/${resCode}/payment-status?upsell=1`);
    assert.strictEqual(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.strictEqual(statusData.paid, true);
    assert.strictEqual(statusData.sundayUpsellPaid, true);
    assert.strictEqual(statusData.checkoutDate, mondayDate);

    const savedDb = JSON.parse(fs.readFileSync(isolatedDbPath, "utf-8"));
    const cReq = savedDb.cleaningRequests.find(c => c.id === 9501);
    assert.strictEqual(cReq.requestDate, mondayDate);
    assert.strictEqual(cReq.effectiveDate, undefined);
    const qNotDet = savedDb.whatsappQueue.find(q => q.id === "q_http_notdet");
    assert.ok(qNotDet.scheduledFor.startsWith(`${mondayDate}T15:00:00`), `Esperava ${mondayDate}T15:00:00, veio ${JSON.stringify(qNotDet)} | allQueue=${JSON.stringify(savedDb.whatsappQueue)}`);
  });
});
