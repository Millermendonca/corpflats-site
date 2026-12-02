import { describe, it, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

import {
  sanitizeUserMenuPreferences,
  canonicalizeRoute,
  createAuthToken,
  AUTH_COOKIE_NAME,
  AUTH_SESSION_VERSION,
} from "../artifacts/api-server/demo-server.mjs";

const BASE_URL = `http://127.0.0.1:${process.env.PORT || 5000}`;

describe("Menu Dinâmico (Mais Acessados & Quantidade de Botões) — Persistência e Merge", () => {
  after(() => {
    setTimeout(() => process.exit(0), 50).unref();
  });
  it("1. Paridade byte-a-byte entre artifacts/api-server/demo-server.mjs e scripts/demo-server.mjs", () => {
    const primary = fs.readFileSync(path.resolve("artifacts/api-server/demo-server.mjs"));
    const mirror = fs.readFileSync(path.resolve("scripts/demo-server.mjs"));
    assert.strictEqual(primary.equals(mirror), true);
  });

  it("2. Aumentar visibleCount de 8 para 12 salva 12 com timestamp próprio e suporta até 50 botões", () => {
    const t0 = Date.now() - 10_000;
    const initial = sanitizeUserMenuPreferences({ visibleCount: 8, updatedAt: t0 }, null);
    assert.strictEqual(initial.visibleCount, 8);

    const t1 = Date.now();
    const updated = sanitizeUserMenuPreferences(
      { visibleCount: 12, visibleCountUpdatedAt: t1, updatedAt: t1 },
      initial
    );
    assert.strictEqual(updated.visibleCount, 12);
    assert.ok(updated.visibleCountUpdatedAt >= t1);

    const large = sanitizeUserMenuPreferences(
      { visibleCount: 40, visibleCountUpdatedAt: t1 + 100 },
      updated
    );
    assert.strictEqual(large.visibleCount, 40);
  });

  it("3. Navegações posteriores (usageIncrement) preservam visibleCount=12, pinnedModules e desktopMode", () => {
    const now = Date.now();
    let prefs = sanitizeUserMenuPreferences(
      {
        visibleCount: 12,
        visibleCountUpdatedAt: now,
        pinnedModules: ["/reservas", "/whatsapp-chat"],
        pinnedModulesUpdatedAt: now,
        desktopMode: "expanded",
        desktopModeUpdatedAt: now,
      },
      null
    );

    // Simula navegação apenas com incremento atômico
    prefs = sanitizeUserMenuPreferences(
      {
        usageIncrements: [
          { route: "/financeiro", delta: 1, at: now + 500 },
          { route: "/notas", delta: 2, at: now + 900 },
        ],
        updatedAt: now + 900,
      },
      prefs
    );

    assert.strictEqual(prefs.visibleCount, 12);
    assert.deepStrictEqual(prefs.pinnedModules, ["/reservas", "/whatsapp-chat"]);
    assert.strictEqual(prefs.desktopMode, "expanded");
    assert.strictEqual(prefs.usageCounts["/financeiro"], 1);
    assert.strictEqual(prefs.usageCounts["/notas"], 2);
  });

  it("4. Payload legado de aba/dispositivo antigo (sem visibleCountUpdatedAt) NÃO regride visibleCount de 12 para 8", () => {
    const now = Date.now();
    const saved12 = sanitizeUserMenuPreferences(
      { visibleCount: 12, visibleCountUpdatedAt: now, updatedAt: now },
      null
    );

    // Aba antiga (antes do update) manda objeto completo com visibleCount=8 e updatedAt no futuro
    const afterLegacy = sanitizeUserMenuPreferences(
      {
        visibleCount: 8,
        usageCounts: { "/reservas": 3 },
        lastUsedAt: { "/reservas": now + 60_000 },
        updatedAt: now + 60_000,
      },
      saved12
    );

    assert.strictEqual(afterLegacy.visibleCount, 12, "visibleCount=12 explícito não pode ser sobrescrito por payload legado");
    assert.strictEqual(afterLegacy.usageCounts["/reservas"], 3);
  });

  it("5. Alteração explícita em outro dispositivo com relógio atrasado (clock skew) ainda é aplicada corretamente", () => {
    const now = Date.now();
    const fromPc = sanitizeUserMenuPreferences(
      { visibleCount: 12, visibleCountUpdatedAt: now + 10_000 },
      null
    );
    assert.strictEqual(fromPc.visibleCount, 12);

    // Celular com relógio 60s atrasado ajusta explicitamente para 14
    const fromMobile = sanitizeUserMenuPreferences(
      { visibleCount: 14, visibleCountUpdatedAt: now - 60_000 },
      fromPc
    );
    assert.strictEqual(fromMobile.visibleCount, 14);
    assert.ok(
      fromMobile.visibleCountUpdatedAt > fromPc.visibleCountUpdatedAt,
      "Timestamp deve permanecer monotônico mesmo com clock skew"
    );
  });

  it("6. Incrementos de uso somam entre dispositivos e mapas usageCounts fazem merge Math.max (nunca perdem acessos)", () => {
    const now = Date.now();
    let prefs = sanitizeUserMenuPreferences(
      {
        usageIncrements: [
          { route: "/chat", delta: 3, at: now }, // alias -> /whatsapp-chat
          { route: "/pms-calendar", delta: 2, at: now + 10 }, // alias -> /reservas
        ],
      },
      null
    );
    assert.strictEqual(prefs.usageCounts["/whatsapp-chat"], 3);
    assert.strictEqual(prefs.usageCounts["/reservas"], 2);

    // Segundo dispositivo soma mais acessos ao mesmo módulo
    prefs = sanitizeUserMenuPreferences(
      {
        usageIncrement: { route: "/whatsapp-chat", delta: 2, at: now + 100 },
      },
      prefs
    );
    assert.strictEqual(prefs.usageCounts["/whatsapp-chat"], 5);

    // Dispositivo com cache defasado manda mapa menor — Math.max preserva o maior (5) e soma novos módulos
    prefs = sanitizeUserMenuPreferences(
      {
        usageCounts: { "/whatsapp-chat": 1, "/financeiro": 4 },
        lastUsedAt: { "/whatsapp-chat": now - 500, "/financeiro": now + 200 },
        updatedAt: now + 200,
      },
      prefs
    );
    assert.strictEqual(prefs.usageCounts["/whatsapp-chat"], 5);
    assert.strictEqual(prefs.usageCounts["/financeiro"], 4);
    assert.strictEqual(prefs.usageCounts["/reservas"], 2);
  });

  it("7. Reset explícito de uso zera contadores mantendo visibleCount=12 e bloqueia payloads antigos pré-reset", () => {
    const now = Date.now();
    let prefs = sanitizeUserMenuPreferences(
      {
        visibleCount: 12,
        visibleCountUpdatedAt: now,
        pinnedModules: ["/notas"],
        pinnedModulesUpdatedAt: now,
        usageIncrements: [{ route: "/financeiro", delta: 9, at: now }],
      },
      null
    );

    const resetAt = now + 5000;
    prefs = sanitizeUserMenuPreferences(
      { resetUsage: true, usageResetAt: resetAt, updatedAt: resetAt },
      prefs
    );
    assert.strictEqual(prefs.visibleCount, 12);
    assert.deepStrictEqual(prefs.pinnedModules, ["/notas"]);
    assert.deepStrictEqual(prefs.usageCounts, {});

    // Payload atrasado pré-reset não ressuscita contadores antigos
    prefs = sanitizeUserMenuPreferences(
      {
        usageCounts: { "/financeiro": 9 },
        lastUsedAt: { "/financeiro": now },
        updatedAt: now + 1000,
      },
      prefs
    );
    assert.deepStrictEqual(prefs.usageCounts, {});

    // Novo acesso pós-reset conta normalmente
    prefs = sanitizeUserMenuPreferences(
      {
        usageIncrement: { route: "/ocupacao-flats", delta: 1, at: resetAt + 1000 },
      },
      prefs
    );
    assert.strictEqual(prefs.usageCounts["/status-flats"], 1);
  });

  it("8. Aliases de rotas normalizam corretamente para as chaves canônicas do menu", () => {
    assert.strictEqual(canonicalizeRoute("/pms-calendar"), "/reservas");
    assert.strictEqual(canonicalizeRoute("/chat"), "/whatsapp-chat");
    assert.strictEqual(canonicalizeRoute("/ocupacao-flats"), "/status-flats");
    assert.strictEqual(canonicalizeRoute("/mapa-status"), "/status-flats");
    assert.strictEqual(canonicalizeRoute("/extrato"), "/reports");
  });

  it("9. Fluxo HTTP real PATCH /api/auth/preferences -> GET /api/auth/me persiste visibleCount=12 e headers no-store", async () => {
    const token = createAuthToken({
      id: 1,
      username: "admin",
      role: "dev",
      v: AUTH_SESSION_VERSION,
    });
    const cookieHeader = `${AUTH_COOKIE_NAME}=${token}`;

    // Captura estado anterior para restaurar ao fim do teste
    const beforeRes = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.strictEqual(beforeRes.status, 200);
    assert.match(String(beforeRes.headers.get("cache-control") || ""), /no-store/i);
    const beforeUser = await beforeRes.json();
    const originalPrefs = beforeUser.menuPreferences || null;

    const now = Date.now();
    // 1. Aumenta explicitamente de 8 para 12
    const patch12 = await fetch(`${BASE_URL}/api/auth/preferences`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        menuPreferences: {
          visibleCount: 12,
          visibleCountUpdatedAt: now,
          updatedAt: now,
        },
      }),
    });
    assert.strictEqual(patch12.status, 200);
    assert.match(String(patch12.headers.get("cache-control") || ""), /no-store/i);
    const patch12Data = await patch12.json();
    assert.strictEqual(patch12Data.menuPreferences.visibleCount, 12);

    // 2. Navega para módulos (apenas usageIncrements) — NÃO pode reverter visibleCount
    const patchUsage = await fetch(`${BASE_URL}/api/auth/preferences`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        menuPreferences: {
          usageIncrements: [
            { route: "/whatsapp-chat", delta: 1, at: now + 100 },
            { route: "/financeiro", delta: 2, at: now + 200 },
          ],
          updatedAt: now + 200,
        },
      }),
    });
    assert.strictEqual(patchUsage.status, 200);
    const patchUsageData = await patchUsage.json();
    assert.strictEqual(patchUsageData.menuPreferences.visibleCount, 12);
    assert.ok(patchUsageData.menuPreferences.usageCounts["/whatsapp-chat"] >= 1);
    assert.ok(patchUsageData.menuPreferences.usageCounts["/financeiro"] >= 2);

    // 3. Reconsulta GET /api/auth/me — visibleCount continua 12!
    const afterRes = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.strictEqual(afterRes.status, 200);
    const afterUser = await afterRes.json();
    assert.strictEqual(afterUser.menuPreferences.visibleCount, 12);

    // Restaura visibleCount anterior (se havia) para não sujar ambiente local
    if (originalPrefs && typeof originalPrefs.visibleCount === "number") {
      await fetch(`${BASE_URL}/api/auth/preferences`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          menuPreferences: {
            visibleCount: originalPrefs.visibleCount,
            visibleCountUpdatedAt: Date.now() + 5000,
          },
        }),
      });
    }
  });
});
