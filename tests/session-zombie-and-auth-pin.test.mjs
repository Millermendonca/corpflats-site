import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "corpflats-session-auth-pin-"));
const tmpDbPath = path.join(tmpDir, "database.json");
const REAL_DB_PATH = path.resolve("data/database.json");
const realDbExists = fs.existsSync(REAL_DB_PATH);
const initialRealDbHash = realDbExists
  ? crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex")
  : null;

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATA_FILE = tmpDbPath;
process.env.DATABASE_FILE = tmpDbPath;
process.env.DATABASE_URL = "";
process.env.DISABLE_POSTGRES = "true";

fs.writeFileSync(
  tmpDbPath,
  JSON.stringify({
    users: [],
    flats: [],
    reservations: [],
    guests: [],
    minibarSettings: { anservePin: "1234" },
    zapiConfig: { enabled: false }
  }),
  "utf8"
);

const serverMod = await import("../artifacts/api-server/demo-server.mjs");
const { httpServer, createAuthToken, AUTH_COOKIE_NAME, AUTH_SESSION_VERSION } = serverMod;

await new Promise((resolve) => {
  if (httpServer.listening) return resolve();
  httpServer.once("listening", resolve);
});
const BASE_URL = `http://127.0.0.1:${httpServer.address().port}`;

describe("Sessão zumbi em localStorage e preservação do cookie admin no auth-pin", () => {
  after(() => {
    if (httpServer && typeof httpServer.close === "function") {
      httpServer.close();
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
    if (realDbExists && initialRealDbHash) {
      const finalHash = crypto.createHash("sha256").update(fs.readFileSync(REAL_DB_PATH)).digest("hex");
      assert.equal(finalHash, initialRealDbHash, "data/database.json real NÃO pode ser alterado durante o teste");
    }
    setTimeout(() => process.exit(0), 50);
  });

  it("1. POST /api/minibar/auth-pin NÃO sobrescreve o cookie gfm_session_v2 quando o navegador já está logado como admin/dev", async () => {
    const adminToken = createAuthToken({
      id: 1,
      username: "admin",
      role: "dev",
      v: AUTH_SESSION_VERSION
    });

    const pinRes = await fetch(`${BASE_URL}/api/minibar/auth-pin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${AUTH_COOKIE_NAME}=${adminToken}`
      },
      body: JSON.stringify({ pin: "1234" })
    });
    assert.equal(pinRes.status, 200);
    const pinData = await pinRes.json();
    assert.equal(pinData.success, true);
    assert.equal(pinData.preservedAdminSession, true, "Deve indicar que a sessão admin/dev no cookie foi preservada");
    assert.ok(pinData.token, "Deve continuar retornando token para x-anserve-token");

    const setCookieHeader = pinRes.headers.get("set-cookie") || "";
    assert.equal(
      setCookieHeader.includes(`${AUTH_COOKIE_NAME}=`),
      false,
      "NÃO pode enviar Set-Cookie sobrescrevendo gfm_session_v2 do admin/dev"
    );

    // Sem sessão admin prévia (aparelho dedicado da repositora), continua gravando o cookie normalmente
    const kioskPinRes = await fetch(`${BASE_URL}/api/minibar/auth-pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234" })
    });
    assert.equal(kioskPinRes.status, 200);
    const kioskData = await kioskPinRes.json();
    assert.equal(kioskData.preservedAdminSession, false);
    assert.match(kioskPinRes.headers.get("set-cookie") || "", new RegExp(`${AUTH_COOKIE_NAME}=`));
  });

  it("2. Frontend (App.tsx, login.tsx, layout.tsx) nunca prende sessão zumbi em localStorage quando /api/auth/me retorna 401", () => {
    const appSrc = fs.readFileSync(path.resolve("artifacts/limpeza/src/App.tsx"), "utf8");
    const loginSrc = fs.readFileSync(path.resolve("artifacts/limpeza/src/pages/login.tsx"), "utf8");
    const layoutSrc = fs.readFileSync(path.resolve("artifacts/limpeza/src/components/layout.tsx"), "utf8");

    assert.doesNotMatch(
      appSrc,
      /queryClient\.setQueryData\(getGetMeQueryKey\(\),\s*initialUser\)/,
      "App.tsx não pode injetar initialUser do localStorage como dado fresco no QueryClient"
    );
    assert.match(appSrc, /QueryCache/, "App.tsx deve limpar cache local via QueryCache ao receber 401 em /api/auth/me");
    assert.match(appSrc, /isUnauthorized/, "useSessionUser deve checar 401 antes de confiar no user em cache");
    assert.match(loginSrc, /if\s*\(\s*user\s*&&\s*!isError\s*&&\s*!isFetching\s*\)/, "login.tsx só deve redirecionar quando /api/auth/me validou sem erro");
    assert.match(layoutSrc, /localStorage\.removeItem\("gfm_auth_user_session_v1"\)/, "layout.tsx deve limpar gfm_auth_user_session_v1 no logout");
  });
});
