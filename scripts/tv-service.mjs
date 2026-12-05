import crypto from "crypto";
import fs from "fs";
import https from "https";
import path from "path";

function resolveTvR2Config(db) {
  return (
    db?.storageConfig?.r2 || {
      accountId: process.env.R2_ACCOUNT_ID || "00752c8763b093da1493e435b7d239ac",
      accessKeyId: process.env.R2_ACCESS_KEY_ID || "cfbbcb2bc82c33e4dfbc4c8761d64083",
      secretAccessKey:
        process.env.R2_SECRET_ACCESS_KEY || "3202f4293c1aa46b994c100f1121597813e8fa9992bddb1808734c93d69e29ba",
      bucketName: process.env.R2_BUCKET_NAME || "corpflats-docs",
      publicUrl: process.env.R2_PUBLIC_URL || "https://pub-b6324a98d1d943eda4e7285b5d23a963.r2.dev"
    }
  );
}

function uploadAudioToCloudflareR2(buffer, mimeType, safeFile, r2Config) {
  return new Promise((resolve, reject) => {
    if (!r2Config?.accountId || !r2Config?.accessKeyId || !r2Config?.secretAccessKey) {
      return reject(new Error("Credenciais Cloudflare R2 ausentes."));
    }
    const key = `tv-audio/${safeFile}`;
    const host = `${r2Config.accountId}.r2.cloudflarestorage.com`;
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.substring(0, 8);
    const canonicalUri = `/${r2Config.bucketName}/${key}`;
    const payloadHash = crypto.createHash("sha256").update(buffer).digest("hex");
    const canonicalHeaders = `content-type:${mimeType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = `PUT\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
    const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${crypto
      .createHash("sha256")
      .update(canonicalRequest)
      .digest("hex")}`;

    const kDate = crypto.createHmac("sha256", "AWS4" + r2Config.secretAccessKey).update(dateStamp).digest();
    const kRegion = crypto.createHmac("sha256", kDate).update("auto").digest();
    const kService = crypto.createHmac("sha256", kRegion).update("s3").digest();
    const signingKey = crypto.createHmac("sha256", kService).update("aws4_request").digest();
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${r2Config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const req = https.request(
      {
        hostname: host,
        port: 443,
        path: canonicalUri,
        method: "PUT",
        headers: {
          "Content-Type": mimeType,
          "Content-Length": buffer.length,
          "x-amz-date": amzDate,
          "x-amz-content-sha256": payloadHash,
          Authorization: authorization
        }
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const pubBase = String(
              r2Config.publicUrl || `https://${r2Config.bucketName}.${r2Config.accountId}.r2.cloudflarestorage.com`
            ).replace(/\/$/, "");
            resolve(`${pubBase}/${key}`);
          } else {
            reject(new Error(`R2 HTTP ${res.statusCode}: ${body}`));
          }
        });
      }
    );
    req.setTimeout(8000, () => req.destroy(new Error("Timeout R2 upload (8s)")));
    req.on("error", reject);
    req.write(buffer);
    req.end();
  });
}

const DEFAULT_TV_TRACKS = [
  {
    id: "cf-track-bossa",
    title: "Soho Bossa Sunset",
    artist: "CorpFlats Acoustic Sessions (Isento ECAD)",
    category: "Bossa & Jazz",
    durationLabel: "3:45",
    synthPreset: "bossa",
    audioUrl: null,
    active: true,
    createdAt: "2026-01-01T12:00:00.000Z"
  },
  {
    id: "cf-track-jazz",
    title: "Campos Lounge & Café",
    artist: "Instrumental Hospitality Trio (Isento ECAD)",
    category: "Jazz Lounge",
    durationLabel: "4:12",
    synthPreset: "jazz",
    audioUrl: null,
    active: true,
    createdAt: "2026-01-01T12:01:00.000Z"
  },
  {
    id: "cf-track-acoustic",
    title: "Brisa Executiva Acústica",
    artist: "Studio Instrumental RJ (Isento ECAD)",
    category: "Violão Suave",
    durationLabel: "3:30",
    synthPreset: "acoustic",
    audioUrl: null,
    active: true,
    createdAt: "2026-01-01T12:02:00.000Z"
  },
  {
    id: "cf-track-lounge",
    title: "Noite no Soho Residence",
    artist: "Warm Rhodes & Ambient (Isento ECAD)",
    category: "Chill Lounge",
    durationLabel: "4:05",
    synthPreset: "lounge",
    audioUrl: null,
    active: true,
    createdAt: "2026-01-01T12:03:00.000Z"
  }
];

const DEFAULT_STREAMING_APPS = [
  {
    id: "netflix",
    name: "Netflix",
    subtitle: "Filmes e Séries em 4K",
    packageName: "com.netflix.ninja",
    webUrl: "https://www.netflix.com",
    accentHex: "#E50914",
    enabled: true
  },
  {
    id: "youtube",
    name: "YouTube",
    subtitle: "Vídeos, Música e Ao Vivo",
    packageName: "com.google.android.youtube.tv",
    webUrl: "https://www.youtube.com/tv",
    accentHex: "#FF0033",
    enabled: true
  },
  {
    id: "globoplay",
    name: "Globoplay",
    subtitle: "TV Globo Ao Vivo, Novelas e Esportes",
    packageName: "com.globo.globotv",
    webUrl: "https://globoplay.globo.com",
    accentHex: "#FB542B",
    enabled: true
  },
  {
    id: "primevideo",
    name: "Prime Video",
    subtitle: "Amazon Originals e Canais",
    packageName: "com.amazon.amazonvideo.livingroom",
    webUrl: "https://www.primevideo.com",
    accentHex: "#00A8E1",
    enabled: true
  },
  {
    id: "disneyplus",
    name: "Disney+",
    subtitle: "Disney, Pixar, Marvel, Star e ESPN",
    packageName: "com.disney.disneyplus",
    webUrl: "https://www.disneyplus.com",
    accentHex: "#113CCF",
    enabled: true
  },
  {
    id: "spotify",
    name: "Spotify TV",
    subtitle: "Suas Playlists e Podcasts",
    packageName: "com.spotify.tv.android",
    webUrl: "https://open.spotify.com",
    accentHex: "#1DB954",
    enabled: true
  }
];

const DEFAULT_LOCAL_PARTNERS = [
  {
    id: "soho-rooftop",
    category: "No Edifício",
    name: "Cobertura & Lazer Soho",
    description: "Academia equipada, jacuzzi aquecida, saunas seca/vapor e terraço panorâmico das 06h às 22h.",
    highlight: "Acesso livre aos hóspedes",
    actionLabel: "Regras de Uso no Portal",
    url: ""
  },
  {
    id: "gastronomia-centro",
    category: "Gastronomia & Jantar",
    name: "Roteiro Gastronômico Pelinca & Centro",
    description: "Restaurantes executivos, culinária japonesa, carnes nobres e pizzarias a menos de 8 minutos.",
    highlight: "Delivery na portaria 24h",
    actionLabel: "Falar com Concierge no WhatsApp",
    url: "https://wa.me/5522997124021?text=Ol%C3%A1!%20Gostaria%20de%20indica%C3%A7%C3%B5es%20de%20restaurantes%20e%20delivery%20pr%C3%B3ximos%20ao%20CorpFlats."
  },
  {
    id: "farmacia-conveniencia",
    category: "Saúde & Conveniência 24h",
    name: "Farmácias & Mercado Próximos",
    description: "Drogarias 24h com entrega rápida na Rua Conselheiro Otaviano e supermercados no entorno.",
    highlight: "Entrega rápida na recepção",
    actionLabel: "Ver Localização no Celular",
    url: "https://www.google.com/maps/search/farmacia+perto+de+Rua+Conselheiro+Otaviano+209+Campos+dos+Goytacazes"
  },
  {
    id: "reserva-direta-vip",
    category: "Benefício CorpFlats",
    name: "Próxima Estadia com Desconto Direto",
    description: "Reservando direto pelo site ou WhatsApp oficial você garante a menor tarifa e prioridade de Early Check-in.",
    highlight: "5% OFF no PIX Direto",
    actionLabel: "Abrir corpflats.com.br",
    url: "https://corpflats.com.br/reservar"
  }
];

function formatDocMask(doc) {
  const digits = String(doc || "").replace(/\D/g, "");
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return doc || "";
}

function formatDateBr(ymd) {
  const clean = String(ymd || "").slice(0, 10);
  const parts = clean.split("-");
  if (parts.length !== 3) return clean || "—";
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function diffNights(checkin, checkout) {
  const a = new Date(`${String(checkin || "").slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${String(checkout || "").slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86400000));
}

function addDaysYmd(ymd, days) {
  const base = new Date(`${String(ymd || "").slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) return ymd;
  return new Date(base.getTime() + Number(days || 0) * 86400000).toISOString().slice(0, 10);
}

function escapeWifiQrField(val) {
  return String(val || "").replace(/([\\;,:"])/g, "\\$1");
}

export function ensureTvSystemState(db) {
  if (!db.tvSystem || typeof db.tvSystem !== "object") {
    db.tvSystem = {};
  }
  const tv = db.tvSystem;
  if (!tv.settings || typeof tv.settings !== "object") {
    tv.settings = {};
  }
  if (typeof tv.settings.welcomeAmbienceEnabled !== "boolean") {
    tv.settings.welcomeAmbienceEnabled = true;
  }
  if (typeof tv.settings.defaultVolume !== "number") {
    tv.settings.defaultVolume = 25;
  }
  if (!tv.settings.quietHoursAfter) {
    tv.settings.quietHoursAfter = "21:30";
  }
  if (typeof tv.settings.autoStandbyMinutes !== "number") {
    tv.settings.autoStandbyMinutes = 180;
  }
  if (!tv.settings.defaultWifiSsid) {
    tv.settings.defaultWifiSsid = "CorpFlats_Soho";
  }
  if (!tv.settings.flatWifiMap || typeof tv.settings.flatWifiMap !== "object") {
    tv.settings.flatWifiMap = {};
  }
  if (!tv.settings.iptvProvider || typeof tv.settings.iptvProvider !== "object") {
    tv.settings.iptvProvider = {
      enabled: true,
      id: "claro_tv",
      name: "Claro tv+ Empresas",
      subtitle: "Canais Ao Vivo HD • Esportes, Notícias & Filmes",
      packageName: "br.com.claro.clarotv",
      webUrl: "https://www.clarotvmais.com.br"
    };
  }
  if (!Array.isArray(tv.settings.streamingApps) || tv.settings.streamingApps.length === 0) {
    tv.settings.streamingApps = DEFAULT_STREAMING_APPS.map((a) => ({ ...a }));
  }
  if (!Array.isArray(tv.settings.localPartners) || tv.settings.localPartners.length === 0) {
    tv.settings.localPartners = DEFAULT_LOCAL_PARTNERS.map((p) => ({ ...p }));
  }
  if (!Array.isArray(tv.playlist) || tv.playlist.length === 0) {
    tv.playlist = DEFAULT_TV_TRACKS.map((t) => ({ ...t }));
  }
  if (!tv.devices || typeof tv.devices !== "object") {
    tv.devices = {};
  }
  if (!tv.pairRequests || typeof tv.pairRequests !== "object") {
    tv.pairRequests = {};
  }
  return tv;
}

export function registerTvRoutes(app, deps) {
  const {
    db,
    saveDatabase,
    getAuthUser,
    getBrasiliaNow,
    getCanonicalFlats,
    CORPFLATS_19_FLATS,
    isB2bReservation,
    isPreReservationBlocked,
    hasReservationBreakfast,
    buildReservationMinibarStatement,
    findExistingInvoiceForReservation,
    getPort
  } = deps;

  const tvAudioDir = path.resolve(process.cwd(), "uploads", "tv-audio");
  try {
    if (!fs.existsSync(tvAudioDir)) {
      fs.mkdirSync(tvAudioDir, { recursive: true });
    }
  } catch (_) {}

  function requireAdminOrDev(req, res) {
    const user = typeof getAuthUser === "function" ? getAuthUser(req) : null;
    if (!user || (user.role !== "admin" && user.role !== "dev")) {
      res.status(403).json({ error: "Acesso restrito a administradores." });
      return null;
    }
    return user;
  }

  function getAll19FlatNumbers() {
    if (typeof getCanonicalFlats === "function") {
      const list = getCanonicalFlats(db);
      if (Array.isArray(list) && list.length > 0) {
        return list.map((f) => String(f.number || f).trim()).filter(Boolean);
      }
    }
    if (Array.isArray(CORPFLATS_19_FLATS) && CORPFLATS_19_FLATS.length > 0) {
      return CORPFLATS_19_FLATS.map((f) => String(f.number || f).trim()).filter(Boolean);
    }
    return (db.flats || []).map((f) => String(f.number).trim()).filter(Boolean);
  }

  function purgeExpiredPairRequests(tv) {
    const nowMs = Date.now();
    for (const [code, entry] of Object.entries(tv.pairRequests || {})) {
      const expMs = new Date(entry?.expiresAt || 0).getTime();
      if (!entry || Number.isNaN(expMs) || expMs < nowMs) {
        delete tv.pairRequests[code];
      }
    }
  }

  function resolveTvAccess(req) {
    const tv = ensureTvSystemState(db);
    const headerToken = String(
      req.headers["x-tv-device-token"] || req.query?.deviceToken || req.body?.deviceToken || ""
    ).trim();

    if (headerToken) {
      for (const [flatNum, dev] of Object.entries(tv.devices || {})) {
        if (dev && dev.token && dev.token === headerToken) {
          return { authorized: true, mode: "device", flatNumber: String(flatNum), device: dev };
        }
      }
    }

    const authUser = typeof getAuthUser === "function" ? getAuthUser(req) : null;
    if (authUser && (authUser.role === "admin" || authUser.role === "dev" || authUser.role === "recepcao")) {
      const requestedFlat = String(
        req.query?.flat || req.query?.flatNumber || req.body?.flatNumber || req.body?.flat || ""
      )
        .replace(/^flat\s*/i, "")
        .trim();
      const allFlats = getAll19FlatNumbers();
      const resolvedFlat =
        requestedFlat && allFlats.includes(requestedFlat)
          ? requestedFlat
          : requestedFlat || allFlats[0] || "313";
      return {
        authorized: true,
        mode: "staff_preview",
        flatNumber: resolvedFlat,
        device: tv.devices?.[resolvedFlat] || null,
        staffUser: authUser
      };
    }

    return { authorized: false, mode: "unpaired", flatNumber: null, device: null };
  }

  function isReservationCancelledOrExpired(r) {
    if (!r) return true;
    const st = String(r.status || "").toLowerCase().trim();
    return ["cancelada", "cancelado", "cancelled", "expirada", "expired", "deleted"].includes(st);
  }

  function isReservationCheckedOutNow(r, flatObj, todayStr) {
    if (!r) return true;
    const st = String(r.status || "").toLowerCase().trim();
    if (st === "completed" || st === "checked_out") return true;
    if (r.checkoutDone || r.actualCheckoutAt) return true;
    if (r.earlyCheckoutDate && r.earlyCheckoutDate <= todayStr) return true;
    const flatMatch = (c) =>
      (flatObj && c.flatId === flatObj.id) || String(c.flatNumber || "").trim() === String(r.flatNumber || "").trim();
    const vacantCheckoutCard = (db.cleaningRequests || []).some(
      (c) =>
        c &&
        !c.isDeleted &&
        c.requestDate === todayStr &&
        flatMatch(c) &&
        c.isVacant === true &&
        r.checkoutDate === todayStr
    );
    return vacantCheckoutCard;
  }

  function isFlatGovernanceCleanToday(flatNumber, r, todayStr) {
    const flatStr = String(flatNumber || "").trim();
    const flatObj = (db.flats || []).find((f) => String(f.number).trim() === flatStr);

    const hasPendingDepartingToday = (db.reservations || []).some((other) => {
      if (!other || isReservationCancelledOrExpired(other)) return false;
      if (r && other.id === r.id) return false;
      const sameFlat =
        String(other.flatNumber || "").trim() === flatStr ||
        (flatObj && other.flatId === flatObj.id);
      if (!sameFlat) return false;
      if (other.checkoutDate !== todayStr) return false;
      return !isReservationCheckedOutNow(other, flatObj, todayStr);
    });
    if (hasPendingDepartingToday) return false;

    const cleanCard = (db.cleaningRequests || []).find((c) => {
      if (!c || c.isDeleted || c.status === "deleted") return false;
      if (c.isInstructionOnly || c.source === "manual_instruction" || c.type === "instruction" || c.type === "bed_adjustment_only") {
        return false;
      }
      const sameFlat =
        String(c.flatNumber || "").trim() === flatStr ||
        (flatObj && c.flatId === flatObj.id);
      return sameFlat && c.requestDate === todayStr;
    });

    if (cleanCard) {
      return cleanCard.status === "clean" || cleanCard.status === "completed";
    }
    return true;
  }

  function resolveActiveTvReservationForFlat(flatNumber, todayStr) {
    const flatStr = String(flatNumber || "").trim();
    const flatObj = (db.flats || []).find((f) => String(f.number).trim() === flatStr) || null;
    const candidates = (db.reservations || []).filter((r) => {
      if (!r || isReservationCancelledOrExpired(r)) return false;
      const sameFlat =
        String(r.flatNumber || "").trim() === flatStr ||
        (flatObj && r.flatId === flatObj.id);
      if (!sameFlat) return false;
      if (typeof isPreReservationBlocked === "function" && isPreReservationBlocked(r)) return false;
      return true;
    });

    // 1. Hóspede em trânsito (entrou antes de hoje e sai depois de hoje)
    const stayover = candidates.find(
      (r) =>
        r.checkinDate < todayStr &&
        r.checkoutDate > todayStr &&
        !isReservationCheckedOutNow(r, flatObj, todayStr)
    );
    if (stayover) return stayover;

    const departingToday = candidates.find(
      (r) => r.checkoutDate === todayStr && !isReservationCheckedOutNow(r, flatObj, todayStr)
    );
    const arrivingToday = candidates.find(
      (r) => r.checkinDate === todayStr && !isReservationCheckedOutNow(r, flatObj, todayStr)
    );

    // Em dia de turnover: se quem saía hoje ainda não fez check-out, mantém na tela dele (para Check-out Express / Frigobar);
    // assim que ele faz check-out, transita para o hóspede que entra hoje!
    if (departingToday) return departingToday;
    if (arrivingToday) return arrivingToday;

    return null;
  }

  function resolveFlatWifiCredentials(flatNumber) {
    const tv = ensureTvSystemState(db);
    const flatStr = String(flatNumber || "").trim();
    const flatObj = (db.flats || []).find((f) => String(f.number).trim() === flatStr);
    const customEntry = tv.settings?.flatWifiMap?.[flatStr] || null;
    const ssid =
      (customEntry?.ssid && String(customEntry.ssid).trim()) ||
      (flatObj?.wifiSsid && String(flatObj.wifiSsid).trim()) ||
      (flatObj?.wifiNetwork && String(flatObj.wifiNetwork).trim()) ||
      (db.settings?.wifiSsid && String(db.settings.wifiSsid).trim()) ||
      `CorpFlats Flat ${flatStr}`;
    const password =
      (customEntry?.password && String(customEntry.password).trim()) ||
      (flatObj?.wifiPassword && String(flatObj.wifiPassword).trim()) ||
      (db.settings?.wifiPassword && String(db.settings.wifiPassword).trim()) ||
      "1234567890123";
    const qrPayload = `WIFI:T:WPA;S:${escapeWifiQrField(ssid)};P:${escapeWifiQrField(password)};;`;
    return { ssid, password, qrPayload };
  }

  function isSeparateCorporateRequester(r, isB2b) {
    if (!r) return false;
    if (r.hideFinancialForGuest || r.nfHideFromGuest) return true;
    if (isB2b) return true;
    const hasDiffRequester = Boolean(
      (r.requesterType && r.requesterType !== "guest" && !r.requesterIsGuest1) ||
      ((r.packageId || r.packageCode) && !r.requesterIsGuest1)
    );
    return hasDiffRequester;
  }

  async function internalLoopbackJson(method, apiPath, bodyObj = undefined) {
    const port = typeof getPort === "function" ? getPort() : Number(process.env.PORT || 5000);
    const url = `http://127.0.0.1:${port}${apiPath}`;
    const opts = {
      method,
      headers: { "Content-Type": "application/json" }
    };
    if (bodyObj !== undefined && method !== "GET") {
      opts.body = JSON.stringify(bodyObj);
    }
    const resp = await fetch(url, opts);
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 1. ARQUIVOS DE ÁUDIO MP3 COM CACHE IMUTÁVEL PARA AS 19 TV BOXES (+ REIDRATAÇÃO R2)
  // ══════════════════════════════════════════════════════════════════════════
  app.get("/api/tv/audio/:filename", async (req, res) => {
    const safeName = path.basename(String(req.params.filename || ""));
    if (!safeName || !/\.(mp3|ogg|wav|m4a)$/i.test(safeName)) {
      return res.status(400).json({ error: "Formato de áudio inválido." });
    }
    const fullPath = path.join(tvAudioDir, safeName);
    if (!fs.existsSync(fullPath)) {
      // Se o container reiniciou no Render, reidrata automaticamente a partir do Cloudflare R2
      try {
        const tv = ensureTvSystemState(db);
        const matchedTrack = (tv.playlist || []).find(
          (t) => t && (t.audioUrl === `/api/tv/audio/${safeName}` || t.r2BackupUrl?.endsWith(`/${safeName}`))
        );
        const r2Conf = resolveTvR2Config(db);
        const remoteUrl =
          matchedTrack?.r2BackupUrl ||
          `${String(r2Conf.publicUrl || "").replace(/\/$/, "")}/tv-audio/${safeName}`;
        if (remoteUrl && remoteUrl.startsWith("http")) {
          const r2Resp = await fetch(remoteUrl);
          if (r2Resp.ok) {
            const arrBuf = await r2Resp.arrayBuffer();
            fs.writeFileSync(fullPath, Buffer.from(arrBuf));
          }
        }
      } catch (_) {}
    }

    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: "Arquivo de áudio não encontrado." });
    }
    const ext = path.extname(safeName).toLowerCase();
    const mimeMap = {
      ".mp3": "audio/mpeg",
      ".ogg": "audio/ogg",
      ".wav": "audio/wav",
      ".m4a": "audio/mp4"
    };
    res.setHeader("Content-Type", mimeMap[ext] || "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Accept-Ranges", "bytes");
    return fs.createReadStream(fullPath).pipe(res);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 2. PAREAMENTO SEGURO POR CÓDIGO DE 6 DÍGITOS (TV BOX <-> FLAT)
  // ══════════════════════════════════════════════════════════════════════════
  app.post("/api/tv/pair/request", (req, res) => {
    const tv = ensureTvSystemState(db);
    purgeExpiredPairRequests(tv);

    const tempDeviceId =
      String(req.body?.tempDeviceId || "").trim() || `tvtemp_${crypto.randomBytes(8).toString("hex")}`;
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 180);

    // Reaproveita código ativo do mesmo tempDeviceId se ainda faltar > 2 min
    const existingEntry = Object.values(tv.pairRequests).find(
      (e) => e && e.tempDeviceId === tempDeviceId && !e.pairedFlatNumber && new Date(e.expiresAt).getTime() - Date.now() > 120000
    );
    if (existingEntry) {
      return res.json({
        success: true,
        pairCode: existingEntry.code,
        tempDeviceId,
        expiresAt: existingEntry.expiresAt
      });
    }

    let code = "";
    for (let i = 0; i < 12; i++) {
      const candidate = String(Math.floor(100000 + Math.random() * 900000));
      if (!tv.pairRequests[candidate]) {
        code = candidate;
        break;
      }
    }
    if (!code) code = String(Date.now()).slice(-6);

    const now = Date.now();
    const expiresAt = new Date(now + 15 * 60 * 1000).toISOString();
    tv.pairRequests[code] = {
      code,
      tempDeviceId,
      userAgent,
      ip: req.ip || req.socket?.remoteAddress || "",
      createdAt: new Date(now).toISOString(),
      expiresAt,
      pairedFlatNumber: null,
      issuedToken: null
    };
    saveDatabase("tv_pair_code_requested");

    res.json({
      success: true,
      pairCode: code,
      tempDeviceId,
      expiresAt
    });
  });

  app.get("/api/tv/pair/poll", (req, res) => {
    const tv = ensureTvSystemState(db);
    purgeExpiredPairRequests(tv);

    const code = String(req.query?.pairCode || "").replace(/\D/g, "").trim();
    const tempDeviceId = String(req.query?.tempDeviceId || "").trim();
    const entry = tv.pairRequests[code];

    if (!entry || (tempDeviceId && entry.tempDeviceId !== tempDeviceId)) {
      return res.json({ success: true, paired: false, expired: true });
    }

    if (entry.pairedFlatNumber && entry.issuedToken) {
      const flatNumber = entry.pairedFlatNumber;
      const deviceToken = entry.issuedToken;
      delete tv.pairRequests[code];
      saveDatabase("tv_pair_code_claimed");
      return res.json({
        success: true,
        paired: true,
        flatNumber,
        deviceToken
      });
    }

    return res.json({
      success: true,
      paired: false,
      expired: false,
      expiresAt: entry.expiresAt
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 3. BOOTSTRAP COMPLETO DA TELA DA TV DO HÓSPEDE (/api/tv/bootstrap)
  // ══════════════════════════════════════════════════════════════════════════
  app.get("/api/tv/bootstrap", async (req, res) => {
    try {
      const tv = ensureTvSystemState(db);
      const access = resolveTvAccess(req);
      if (!access.authorized || !access.flatNumber) {
        return res.status(401).json({
          success: false,
          requiresPairing: true,
          error: "DEVICE_UNPAIRED",
          message: "Esta TV Box ainda não está vinculada a um flat. Pareie usando o código de 6 dígitos em /tv-admin."
        });
      }

      const flatNumber = access.flatNumber;
      const bNow = getBrasiliaNow();
      const todayStr = bNow.date;
      const currentHHMM =
        bNow.timeStr || `${String(bNow.hour || 0).padStart(2, "0")}:${String(bNow.minute || 0).padStart(2, "0")}`;
      const nowIso = new Date().toISOString();

      const activeRes = resolveActiveTvReservationForFlat(flatNumber, todayStr);
      const activeResCode = activeRes ? String(activeRes.code || activeRes.reservationCode || activeRes.id) : null;

      // Atualiza telemetria em tempo real quando acessado pelo aparelho físico (ou preview se já cadastrado)
      let pendingCommand = null;
      const devRecord = tv.devices[flatNumber];
      if (devRecord) {
        if (access.mode === "device") {
          devRecord.lastSeenAt = nowIso;
          devRecord.lastIp = req.ip || req.socket?.remoteAddress || devRecord.lastIp || "";
          if (req.query?.playing !== undefined) {
            devRecord.isPlayingMusic = req.query.playing === "1" || req.query.playing === "true";
          }
          if (req.query?.section) {
            devRecord.currentSection = String(req.query.section).slice(0, 40);
          }
        }

        // Auto-Logout de Privacidade: se havia uma reserva anterior ativa nesta TV e mudou/encerrou, dispara limpeza de apps!
        if (
          devRecord.lastActiveReservationCode &&
          devRecord.lastActiveReservationCode !== activeResCode &&
          !devRecord.pendingCommand
        ) {
          devRecord.pendingCommand = {
            id: `cmd_autowipe_${Date.now()}`,
            type: "WIPE_STREAMING_SESSIONS",
            reason: `Encerramento/troca da reserva ${devRecord.lastActiveReservationCode}`,
            createdAt: nowIso
          };
          devRecord.lastStreamingWipeAt = nowIso;
        }
        devRecord.lastActiveReservationCode = activeResCode;
        pendingCommand = devRecord.pendingCommand || null;
      }

      const wifi = resolveFlatWifiCredentials(flatNumber);
      const isFlatClean = isFlatGovernanceCleanToday(flatNumber, activeRes, todayStr);
      const activePlaylist = (tv.playlist || []).filter((t) => t && t.active !== false);

      // Avaliação determinística do Gatilho Duplo da Música Ambiente na Chegada
      let shouldAutoPlayAmbience = false;
      let ambienceTriggerReason = null;
      let autoStandbyRemainingMin = null;
      const stdCheckinTime = db.settings?.checkinTime || "14:00";

      if (activeRes && tv.settings.welcomeAmbienceEnabled) {
        const isCheckinToday = activeRes.checkinDate === todayStr;
        const effectiveCheckinHHMM =
          activeRes.earlyCheckin || activeRes.earlyCheckinAuthorized
            ? (activeRes.earlyCheckinTime && /^\d{2}:\d{2}$/.test(activeRes.earlyCheckinTime)
                ? activeRes.earlyCheckinTime
                : "10:00")
            : stdCheckinTime;
        const quietCutoff = tv.settings.quietHoursAfter || "21:30";
        const isWithinHours = currentHHMM >= effectiveCheckinHHMM && currentHHMM < quietCutoff;

        if (isCheckinToday && isFlatClean && isWithinHours && !activeRes.tvAmbienceDismissedAt) {
          if (!activeRes.tvAmbienceStartedAt) {
            activeRes.tvAmbienceStartedAt = nowIso;
            saveDatabase("tv_welcome_ambience_started");
          }
          const startedMs = new Date(activeRes.tvAmbienceStartedAt).getTime();
          const lastInterMs = activeRes.tvLastInteractionAt
            ? new Date(activeRes.tvLastInteractionAt).getTime()
            : 0;
          const maxWindowMin = Math.max(30, Number(tv.settings.autoStandbyMinutes) || 180);
          const elapsedMin = Math.max(0, Math.round((Date.now() - startedMs) / 60000));

          if (lastInterMs > startedMs) {
            // Hóspede já interagiu com a TV após a chegada — mantém sem desligar forçado
            shouldAutoPlayAmbience = true;
            ambienceTriggerReason = "guest_present";
          } else if (elapsedMin < maxWindowMin) {
            shouldAutoPlayAmbience = true;
            ambienceTriggerReason = "checkin_ready_welcome";
            autoStandbyRemainingMin = Math.max(1, maxWindowMin - elapsedMin);
          } else {
            shouldAutoPlayAmbience = false;
            ambienceTriggerReason = "auto_standby_timeout";
          }
        }
      }

      if (pendingCommand?.type === "WAKE_AND_PLAY_AMBIENCE") {
        shouldAutoPlayAmbience = true;
        ambienceTriggerReason = "admin_remote_trigger";
      }

      const basePayload = {
        success: true,
        accessMode: access.mode,
        allFlats: access.mode === "staff_preview" ? getAll19FlatNumbers() : undefined,
        flatNumber,
        isFlatClean,
        serverTime: {
          date: todayStr,
          dateBr: formatDateBr(todayStr),
          time: currentHHMM,
          iso: nowIso
        },
        hotel: {
          name: "CorpFlats",
          building: "Edifício Soho Residence Service",
          city: "Campos dos Goytacazes • RJ",
          whatsappDisplay: "(22) 99712-4021",
          whatsappUrl: "https://wa.me/5522997124021",
          checkinTime: stdCheckinTime,
          checkoutTime: db.settings?.checkoutTime || "12:00"
        },
        wifi,
        ambience: {
          enabled: Boolean(tv.settings.welcomeAmbienceEnabled),
          shouldAutoPlay: shouldAutoPlayAmbience,
          triggerReason: ambienceTriggerReason,
          autoStandbyRemainingMin,
          defaultVolume: Number(tv.settings.defaultVolume ?? 25),
          quietHoursAfter: tv.settings.quietHoursAfter || "21:30",
          playlist: activePlaylist
        },
        entertainment: {
          iptvProvider: tv.settings.iptvProvider,
          streamingApps: (tv.settings.streamingApps || []).filter((a) => a && a.enabled !== false),
          localPartners: tv.settings.localPartners || []
        },
        pendingCommand,
        hasActiveGuest: Boolean(activeRes)
      };

      if (!activeRes) {
        return res.json({
          ...basePayload,
          reservation: null
        });
      }

      // Monta detalhes completos da reserva ativa respeitando todas as regras de canal e privacidade
      const resCode = String(activeRes.code || activeRes.reservationCode || `RES-${activeRes.id}`);
      const guestName = String(activeRes.guestName || activeRes.guests?.[0]?.name || "Hóspede").trim();
      const firstName = guestName.split(/\s+/)[0] || "Hóspede";
      const isB2b = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
      const stayNights = diffNights(activeRes.checkinDate, activeRes.checkoutDate);
      const separateRequester = isSeparateCorporateRequester(activeRes, isB2b);

      // 1. Busca dados consolidados do portal (/api/pms/guest-portal/:code) e frigobar (/api/minibar/reservation-context/:code)
      const [portalRes, minibarRes, bfMenuRes, bfSlotsRes] = await Promise.all([
        internalLoopbackJson("GET", `/api/pms/guest-portal/${encodeURIComponent(resCode)}`),
        internalLoopbackJson("GET", `/api/minibar/reservation-context/${encodeURIComponent(resCode)}`),
        internalLoopbackJson("GET", `/api/breakfast/menu`),
        internalLoopbackJson("GET", `/api/breakfast/available-slots?date=${encodeURIComponent(bNow.hour >= 10 ? addDaysYmd(todayStr, 1) : todayStr)}`)
      ]);

      const portalData = portalRes.ok ? portalRes.data : {};
      const minibarData = minibarRes.ok ? minibarRes.data : {};
      const bfMenuData = bfMenuRes.ok ? bfMenuRes.data : {};
      const bfSlotsData = bfSlotsRes.ok ? bfSlotsRes.data : {};

      // 2. Café da Manhã (calculado antes do DND para definir escopo exato)
      const hasBf =
        typeof hasReservationBreakfast === "function"
          ? Boolean(hasReservationBreakfast(activeRes))
          : Boolean(portalData?.hasBreakfast);

      // 3. Regra estrita do Não Perturbe: B2B (Governança + Frigobar) vs Não-B2B com Café (Louça do Café + Frigobar) vs Sem Café (Frigobar)
      const b2bDndActive = Boolean(portalData?.reservation?.doNotDisturb);
      const anserveDndObj = portalData?.anserveDnd || minibarData?.anserveDnd || {};
      const anserveDndActive = Boolean(anserveDndObj.active ?? portalData?.reservation?.anserveDoNotDisturb);

      const dndPayload = isB2b
        ? {
            available: true,
            scope: "b2b_all",
            includesHousekeeping: true,
            includesBreakfastDishes: false,
            includesMinibar: true,
            hasBreakfast: hasBf,
            title: "Não Perturbe (Governança & Frigobar)",
            subtitle: "Reserva Corporativa B2B • Suspende arrumação diária e reposição do frigobar",
            active: b2bDndActive,
            mode: activeRes.doNotDisturbMode || "today",
            reasonUnavailable: null
          }
        : hasBf
        ? {
            available: stayNights > 1,
            scope: "breakfast_and_minibar",
            includesHousekeeping: false,
            includesBreakfastDishes: true,
            includesMinibar: true,
            hasBreakfast: true,
            title: "Não Perturbe (Louça do Café & Frigobar)",
            subtitle:
              stayNights > 1
                ? "Suspende o recolhimento de louças do café e a reposição diária do frigobar (a entrega do café agendado continua normalmente)"
                : "Estadia de 1 diária: não há visitas intermediárias durante a hospedagem",
            active: stayNights > 1 ? anserveDndActive : false,
            mode: activeRes.anserveDoNotDisturbMode || "today",
            reasonUnavailable:
              stayNights <= 1
                ? "Sua reserva possui 1 diária, portanto nenhuma equipe baterá na porta para recolhimento de louça ou reposição durante sua estadia."
                : null
          }
        : {
            available: stayNights > 1,
            scope: "anserve_only",
            includesHousekeeping: false,
            includesBreakfastDishes: false,
            includesMinibar: true,
            hasBreakfast: false,
            title: "Não Perturbe (Frigobar)",
            subtitle:
              stayNights > 1
                ? "Suspende batidas na porta da equipe de conferência/reposição diária do frigobar"
                : "Estadia de 1 diária: não há visita de reposição durante a hospedagem",
            active: stayNights > 1 ? anserveDndActive : false,
            mode: activeRes.anserveDoNotDisturbMode || "today",
            reasonUnavailable:
              stayNights <= 1
                ? "Sua reserva possui 1 diária, portanto nenhuma equipe baterá na porta para reposição durante sua estadia."
                : null
          };

      const bfTargetDate = bNow.hour >= 10 ? addDaysYmd(todayStr, 1) : (activeRes.checkinDate === todayStr ? addDaysYmd(todayStr, 1) : todayStr);
      const canOrderBfForTargetDate = bfTargetDate > activeRes.checkinDate && bfTargetDate <= activeRes.checkoutDate;

      const breakfastPayload = {
        included: hasBf,
        eligibleForTargetDate: Boolean(hasBf && canOrderBfForTargetDate),
        targetDate: bfTargetDate,
        targetDateBr: formatDateBr(bfTargetDate),
        existingOrder: portalData?.breakfastOrder || null,
        menu: bfMenuData?.categories || bfMenuData?.items || bfMenuData || [],
        availableSlots: Array.isArray(bfSlotsData?.slots)
          ? bfSlotsData.slots
          : Array.isArray(bfSlotsData)
            ? bfSlotsData
            : ["07:00", "07:30", "08:00", "08:30", "09:00", "09:30"]
      };

      // 4. Nota Fiscal da Hospedagem (NFS-e) com Trava de Privacidade Financeira
      const existingNfse =
        typeof findExistingInvoiceForReservation === "function"
          ? findExistingInvoiceForReservation(db, activeRes)
          : null;
      const savedFiscal = activeRes.confirmedFiscalData || null;
      const rawDoc =
        savedFiscal?.tomadorCpfCnpj ||
        activeRes.guestCpf ||
        activeRes.guestDocument ||
        activeRes.guests?.[0]?.cpf ||
        activeRes.guests?.[0]?.document ||
        "";

      const nfsePayload = separateRequester
        ? {
            restrictedToRequester: true,
            message:
              "Esta hospedagem possui faturamento corporativo ou via agência/solicitante. A Nota Fiscal (NFS-e) e os recibos são enviados diretamente ao responsável pela contratação."
          }
        : {
            restrictedToRequester: false,
            autoEmitScheduled: Boolean(activeRes.autoEmitInvoice || savedFiscal),
            tomadorNome: savedFiscal?.tomadorNome || guestName,
            tomadorCpfCnpj: formatDocMask(rawDoc),
            tomadorCpfCnpjDigits: String(rawDoc).replace(/\D/g, ""),
            tomadorEmail: savedFiscal?.tomadorEmail || activeRes.guestEmail || activeRes.guests?.[0]?.email || "",
            valorTotal: Number(portalData?.reservation?.totalAmount || activeRes.totalAmount || 0),
            emittedInvoice: existingNfse
              ? {
                  numero: existingNfse.numeroNfse || existingNfse.id,
                  status: existingNfse.status || "emitida",
                  danfseUrl: existingNfse.danfseUrl || null,
                  pdfUrl: existingNfse.pdfUrl || null
                }
              : null
          };

      // 5. Frigobar (Consulta de Cardápio, Extrato de Consumo e Preferência de NF — Pagamento Pós-Checkout)
      const savedMinibarFiscal = activeRes.minibarSplitConfig?.fiscalPreferences || null;
      const minibarPayload = {
        catalog: Array.isArray(minibarData?.catalog) ? minibarData.catalog : [],
        dailyLaunches: Array.isArray(minibarData?.dailyLaunches) ? minibarData.dailyLaunches : [],
        consumedCourtesyItems: Array.isArray(minibarData?.consumedCourtesyItems)
          ? minibarData.consumedCourtesyItems
          : [],
        pendingBalance: Number(minibarData?.pendingBalance || 0),
        totalLaunchedAmount: Number(minibarData?.totalLaunchedAmount || 0),
        isConsumptionFaturado: Boolean(minibarData?.isConsumptionFaturado),
        canSplitBill: Boolean(minibarData?.canSplitBill),
        splitMode: minibarData?.splitConfig?.mode || "titular",
        reservationGuests: Array.isArray(minibarData?.reservationGuests) ? minibarData.reservationGuests : [],
        fiscalPreferences: savedMinibarFiscal || {
          wantsInvoice: true,
          invoicePreference: "detailed"
        },
        postCheckoutPaymentNotice:
          "Como funciona o pagamento do frigobar? O fechamento da conta e a liberação do pagamento (PIX ou Cartão) ocorrem somente após o check-out e a conferência de saída, com envio automático do link direto no seu WhatsApp."
      };

      // 6. Extensão de Estadia (+ Diárias Extras — Sem Late Check-out e Sem Senha de Fechadura)
      const directChannels = ["whatsapp", "site", "site_direto", "direto", "balcao"];
      const chanNorm = String(activeRes.channel || "site").toLowerCase().trim();
      const canSelfExtendChannel = directChannels.includes(chanNorm) && !separateRequester;
      const pendingExt = portalData?.reservation?.pendingStayExtension || activeRes.pendingStayExtension || null;

      const stayExtensionPayload = {
        eligible: canSelfExtendChannel,
        ineligibleReason: separateRequester
          ? "Para reservas corporativas ou contratadas por terceiros, solicite diárias extras pelo responsável da reserva ou fale com nossa recepção no WhatsApp."
          : !directChannels.includes(chanNorm)
            ? `Sua reserva veio pelo canal ${activeRes.channel || "parceiro"}. Você pode prorrogar diretamente no aplicativo de origem ou chamar nossa recepção pelo QR Code do WhatsApp para abrir uma nova reserva direta.`
            : null,
        currentCheckinDate: activeRes.checkinDate,
        currentCheckoutDate: activeRes.checkoutDate,
        currentCheckoutDateBr: formatDateBr(activeRes.checkoutDate),
        currentNights: stayNights,
        needsReSignature: Boolean(portalData?.reservation?.needsReSignature || activeRes.needsReSignature),
        reSignatureUrl: portalData?.reservation?.reSignatureUrl || (activeRes.needsReSignature ? `/pre-checkin/${encodeURIComponent(resCode)}?resign=1` : null),
        pendingHold:
          pendingExt && pendingExt.status === "pending_payment"
            ? {
                extraNights: Number(pendingExt.extraNights || 1),
                newCheckoutDate: pendingExt.newCheckoutDate,
                newCheckoutDateBr: formatDateBr(pendingExt.newCheckoutDate),
                amount: Number(pendingExt.amount || 0),
                expiresAt: pendingExt.expiresAt,
                holdDurationLabel: pendingExt.holdDurationLabel || "30 minutos",
                pixCopiaECola: portalData?.reservation?.pixCopiaECola || activeRes.pixCopiaECola || null
              }
            : null
      };

      const baseUrl = String(process.env.SERVER_BASE_URL || "https://corpflats.com.br").replace(/\/+$/, "");

      return res.json({
        ...basePayload,
        reservation: {
          id: activeRes.id,
          code: resCode,
          guestName,
          firstName,
          guestCount: Number(activeRes.guestCount || activeRes.adults || 1),
          checkinDate: activeRes.checkinDate,
          checkinDateBr: formatDateBr(activeRes.checkinDate),
          checkoutDate: activeRes.checkoutDate,
          checkoutDateBr: formatDateBr(activeRes.checkoutDate),
          checkinTime: stdCheckinTime,
          checkoutTime: db.settings?.checkoutTime || "12:00",
          nights: stayNights,
          isB2b,
          channel: activeRes.channel || "site",
          companyName: activeRes.companyName || activeRes.agencyTradeName || null,
          isCheckinToday: activeRes.checkinDate === todayStr,
          isCheckoutToday: activeRes.checkoutDate === todayStr,
          vehicle: activeRes.vehicle || null,
          portalFullUrl: `${baseUrl}/minha-reserva/${encodeURIComponent(resCode)}`
        },
        dnd: dndPayload,
        breakfast: breakfastPayload,
        nfse: nfsePayload,
        minibar: minibarPayload,
        stayExtension: stayExtensionPayload
      });
    } catch (err) {
      console.error("[CorpFlats TV Bootstrap Error]:", err);
      return res.status(500).json({ success: false, error: err?.message || "Erro interno na TV." });
    }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 4. AÇÕES INTERATIVAS DO HÓSPEDE NA TV (ZERO-ASK PELO FLAT PAREADO)
  // ══════════════════════════════════════════════════════════════════════════

  // Registro de interação com o controle remoto (desarma auto-standby / pausa música de boas-vindas)
  app.post("/api/tv/interaction", (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    const nowIso = new Date().toISOString();

    if (activeRes) {
      activeRes.tvLastInteractionAt = nowIso;
      if (req.body?.dismissAmbience) {
        activeRes.tvAmbienceDismissedAt = nowIso;
      }
      saveDatabase("tv_guest_interaction");
    }
    return res.json({ success: true });
  });

  // Confirmação de execução de comando remoto pela TV Box (HDMI-CEC Wakeup / Limpeza de Sessões)
  app.post("/api/tv/ack-command", (req, res) => {
    const tv = ensureTvSystemState(db);
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const dev = tv.devices[access.flatNumber];
    const cmdId = String(req.body?.commandId || "").trim();
    if (dev && dev.pendingCommand && (!cmdId || dev.pendingCommand.id === cmdId)) {
      dev.lastExecutedCommand = {
        ...dev.pendingCommand,
        executedAt: new Date().toISOString()
      };
      dev.pendingCommand = null;
      saveDatabase("tv_command_acked");
    }
    return res.json({ success: true });
  });

  // Alternar Não Perturbe (roteia automaticamente para Governança B2B ou Frigobar Anserve)
  app.post("/api/tv/dnd", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat no momento." });
    }

    activeRes.tvLastInteractionAt = new Date().toISOString();
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    const isB2b = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
    const doNotDisturb = Boolean(req.body?.doNotDisturb);
    const mode = req.body?.mode === "stay" ? "stay" : "today";

    const targetEndpoint = isB2b
      ? `/api/pms/guest-portal/${encodeURIComponent(resCode)}/do-not-disturb`
      : `/api/pms/guest-portal/${encodeURIComponent(resCode)}/anserve-do-not-disturb`;

    const result = await internalLoopbackJson("POST", targetEndpoint, { doNotDisturb, mode });
    return res.status(result.status).json(result.data);
  });

  // Salvar pedido de Café da Manhã pela TV
  app.post("/api/tv/breakfast-order", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const bNow = getBrasiliaNow();
    const todayStr = bNow.date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }

    activeRes.tvLastInteractionAt = new Date().toISOString();
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    const defaultTargetDate = bNow.hour >= 10 ? addDaysYmd(todayStr, 1) : (activeRes.checkinDate === todayStr ? addDaysYmd(todayStr, 1) : todayStr);
    const targetDate = String(req.body?.date || defaultTargetDate).slice(0, 10);

    const orderPayload = {
      roomNumber: String(access.flatNumber),
      clientName: activeRes.guestName || "Hóspede",
      guestCount: Number(activeRes.guestCount || activeRes.adults || 1),
      deliveryTime: String(req.body?.deliveryTime || "08:00"),
      date: targetDate,
      deliveryDate: targetDate,
      deliveryDates: [targetDate],
      isStandard: Boolean(req.body?.isStandard),
      items: Array.isArray(req.body?.items) ? req.body.items : [],
      notes: String(req.body?.notes || "Pedido enviado pela CorpFlats TV do quarto").slice(0, 300),
      phone: activeRes.guestPhone || "",
      reservationCode: resCode,
      orderMode: "unified"
    };

    const result = await internalLoopbackJson("POST", "/api/breakfast/orders", orderPayload);
    return res.status(result.status).json(result.data);
  });

  // Salvar preferências de Nota Fiscal e divisão do Frigobar (sem cobrança antes do check-out)
  app.post("/api/tv/minibar-preferences", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }

    activeRes.tvLastInteractionAt = new Date().toISOString();
    const wantsInvoice = req.body?.wantsInvoice !== false;
    const rawPref = String(req.body?.invoicePreference || "detailed");
    const validPref = ["detailed", "water", "minibar_consumption"].includes(rawPref) ? rawPref : "detailed";
    const splitMode = req.body?.splitMode === "half_and_half" ? "half_and_half" : "titular";

    if (!activeRes.minibarSplitConfig || typeof activeRes.minibarSplitConfig !== "object") {
      activeRes.minibarSplitConfig = {
        mode: "titular",
        itemAssignments: {},
        guests: [],
        updatedAt: new Date().toISOString()
      };
    }

    activeRes.minibarSplitConfig.fiscalPreferences = {
      wantsInvoice,
      invoicePreference: validPref,
      updatedFromTvAt: new Date().toISOString()
    };

    if (req.body?.splitMode) {
      const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
      await internalLoopbackJson("POST", "/api/minibar/split-config", {
        reservationCode: resCode,
        flatNumber: access.flatNumber,
        mode: splitMode
      });
    } else {
      activeRes.minibarSplitConfig.updatedAt = new Date().toISOString();
      saveDatabase("tv_minibar_fiscal_preferences");
    }

    return res.json({
      success: true,
      fiscalPreferences: activeRes.minibarSplitConfig.fiscalPreferences,
      splitMode: activeRes.minibarSplitConfig.mode,
      message: wantsInvoice
        ? "Preferência de Nota Fiscal do frigobar salva! Ela já ficará pré-configurada para o fechamento pós-check-out."
        : "Opção de dispensar Nota Fiscal do frigobar registrada com sucesso."
    });
  });

  // Solicitar / Agendar Emissão de Nota Fiscal da Hospedagem (NFS-e) pela TV
  app.post("/api/tv/nfse-request", (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }

    const isB2b = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
    if (isSeparateCorporateRequester(activeRes, isB2b)) {
      return res.status(403).json({
        success: false,
        error: "Nesta reserva corporativa/agência, a emissão de NFS-e pertence exclusivamente ao solicitante responsável."
      });
    }

    const existingFiscal = activeRes.confirmedFiscalData || {};
    const rawDocInput = String(
      req.body?.tomadorCpfCnpj ||
        existingFiscal.tomadorCpfCnpj ||
        activeRes.guestCpf ||
        activeRes.guestDocument ||
        activeRes.guests?.[0]?.cpf ||
        activeRes.guests?.[0]?.document ||
        ""
    ).replace(/\D/g, "");

    if (rawDocInput.length !== 11 && rawDocInput.length !== 14) {
      return res.status(400).json({
        success: false,
        error: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido para agendar sua Nota Fiscal (NFS-e)."
      });
    }

    const tomadorNome = String(req.body?.tomadorNome || existingFiscal.tomadorNome || activeRes.guestName || "Hóspede").trim();
    const tomadorEmail = String(
      req.body?.tomadorEmail || existingFiscal.tomadorEmail || activeRes.guestEmail || activeRes.guests?.[0]?.email || ""
    ).trim();
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    const diarias = diffNights(activeRes.checkinDate, activeRes.checkoutDate);
    const valorOriginal = Number(activeRes.totalAmount || 0);

    const descricaoPadrao = [
      `Nota relativa à hospedagem de ${activeRes.guestName || tomadorNome}, no Flat ${access.flatNumber}.`,
      `Local: CorpFlats.`,
      `Rua Conselheiro Otaviano, 209 - Centro, Campos dos Goytacazes - RJ (Soho Residence Service)`,
      `Quantidade de diárias: ${diarias}`,
      `Check-in: ${activeRes.checkinDate}`,
      `Check-out: ${activeRes.checkoutDate}`
    ].join("\n");

    activeRes.confirmedFiscalData = {
      ...existingFiscal,
      status: "scheduled_for_checkout",
      source: "corpflats_tv",
      reservationId: activeRes.id,
      reservationCode: resCode,
      flatNumber: access.flatNumber,
      tomadorNome,
      tomadorCpfCnpj: formatDocMask(rawDocInput),
      tomadorTipo: rawDocInput.length === 14 ? "PJ" : "PF",
      tomadorEmail: tomadorEmail || "Não informado",
      tomadorEndereco: existingFiscal.tomadorEndereco || activeRes.guestAddress || "Endereço cadastrado",
      hospedesLista: [activeRes.guestName || tomadorNome],
      descricaoServico: existingFiscal.descricaoServico || descricaoPadrao,
      valorOriginal,
      valorServico: valorOriginal,
      updatedAt: new Date().toISOString()
    };
    activeRes.autoEmitInvoice = true;
    activeRes.tvLastInteractionAt = new Date().toISOString();

    if (Array.isArray(db.guests) && activeRes.guestId) {
      const gRec = db.guests.find((g) => g && Number(g.id) === Number(activeRes.guestId));
      if (gRec) gRec.autoEmitInvoice = true;
    }

    if (Array.isArray(db.notifications)) {
      const nextId = db.notifications.length > 0 ? Math.max(...db.notifications.map((n) => Number(n.id) || 0)) + 1 : 1;
      db.notifications.unshift({
        id: nextId,
        type: "fiscal",
        category: "fiscal",
        severity: "info",
        title: `🧾 NFS-e Agendada pela TV — Flat ${access.flatNumber}`,
        message: `${tomadorNome} (${formatDocMask(rawDocInput)}) confirmou os dados pela TV para emissão automática da NFS-e da reserva ${resCode}.`,
        targetUrl: "/notas",
        read: false,
        metadata: { flatNumber: access.flatNumber, reservationCode: resCode },
        createdAt: new Date().toISOString()
      });
    }

    saveDatabase("tv_nfse_scheduled");
    return res.json({
      success: true,
      confirmedFiscalData: activeRes.confirmedFiscalData,
      message:
        "Solicitação confirmada! Sua Nota Fiscal (NFS-e) será emitida automaticamente no encerramento da estadia e enviada ao seu WhatsApp e e-mail."
    });
  });

  // Simular Diária(s) Extra(s) na TV (Apenas noites adicionais — sem Late Check-out)
  app.post("/api/tv/extend-preview", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }
    const isB2bPreview = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
    if (isSeparateCorporateRequester(activeRes, isB2bPreview)) {
      return res.status(403).json({
        success: false,
        error: "Nesta reserva com sigilo tarifário ou solicitante corporativo, prorrogações de estadia são gerenciadas exclusivamente pelo solicitante responsável."
      });
    }

    const extraNights = Math.max(1, Math.min(15, Number(req.body?.extraNights) || 1));
    const baseCheckout =
      activeRes.pendingStayExtension?.status === "pending_payment" && activeRes.pendingStayExtension?.oldCheckoutDate
        ? activeRes.pendingStayExtension.oldCheckoutDate
        : activeRes.checkoutDate;
    const newCheckoutDate = addDaysYmd(baseCheckout, extraNights);
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);

    const tokSuffix = activeRes.requesterPortalToken
      ? `?t=${encodeURIComponent(String(activeRes.requesterPortalToken))}`
      : "";

    const result = await internalLoopbackJson(
      "POST",
      `/api/pms/guest-portal/${encodeURIComponent(resCode)}/modify-preview${tokSuffix}`,
      {
        newCheckinDate: activeRes.checkinDate,
        newCheckoutDate,
        newGuestCount: activeRes.guestCount || activeRes.adults || 1,
        newFlatId: activeRes.flatId,
        newFlatNumber: access.flatNumber,
        reason: `Simulação de +${extraNights} diária(s) extra(s) via CorpFlats TV`
      }
    );
    return res.status(result.status).json(result.data);
  });

  // Confirmar Pré-Reserva de Diária(s) Extra(s) na TV (Hold com prazo de pagamento + fluxo FNRH e Recepção pós-pagamento)
  app.post("/api/tv/extend-confirm", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }
    const isB2bConfirm = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
    if (isSeparateCorporateRequester(activeRes, isB2bConfirm)) {
      return res.status(403).json({
        success: false,
        error: "Nesta reserva com sigilo tarifário ou solicitante corporativo, prorrogações de estadia são gerenciadas exclusivamente pelo solicitante responsável."
      });
    }

    activeRes.tvLastInteractionAt = new Date().toISOString();
    const extraNights = Math.max(1, Math.min(15, Number(req.body?.extraNights) || 1));
    const baseCheckout =
      activeRes.pendingStayExtension?.status === "pending_payment" && activeRes.pendingStayExtension?.oldCheckoutDate
        ? activeRes.pendingStayExtension.oldCheckoutDate
        : activeRes.checkoutDate;
    const newCheckoutDate = addDaysYmd(baseCheckout, extraNights);
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);

    const tokSuffix = activeRes.requesterPortalToken
      ? `?t=${encodeURIComponent(String(activeRes.requesterPortalToken))}`
      : "";

    const result = await internalLoopbackJson(
      "POST",
      `/api/pms/guest-portal/${encodeURIComponent(resCode)}/modify-checkout${tokSuffix}`,
      {
        newCheckinDate: activeRes.checkinDate,
        newCheckoutDate,
        newGuestCount: activeRes.guestCount || activeRes.adults || 1,
        newFlatId: activeRes.flatId,
        newFlatNumber: access.flatNumber,
        paymentMethod: "pix",
        source: "corpflats_tv",
        reason: `Prorrogação de +${extraNights} diária(s) extra(s) solicitada pela CorpFlats TV`
      }
    );
    return res.status(result.status).json(result.data);
  });

  // Consultar status em tempo real do pagamento da Pré-Reserva de Extensão
  app.get("/api/tv/extend-status", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    const result = await internalLoopbackJson(
      "GET",
      `/api/pms/guest-portal/${encodeURIComponent(resCode)}/modify-status`
    );
    return res.status(result.status).json(result.data);
  });

  // Cancelar pré-reserva de extensão pendente (mantendo a reserva original intacta)
  app.post("/api/tv/extend-cancel", async (req, res) => {
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa neste flat." });
    }
    const isB2bCancel = typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;
    if (isSeparateCorporateRequester(activeRes, isB2bCancel)) {
      return res.status(403).json({
        success: false,
        error: "Nesta reserva com sigilo tarifário ou solicitante corporativo, prorrogações de estadia são gerenciadas exclusivamente pelo solicitante responsável."
      });
    }
    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    const tokSuffix = activeRes.requesterPortalToken
      ? `?t=${encodeURIComponent(String(activeRes.requesterPortalToken))}`
      : "";
    const result = await internalLoopbackJson(
      "POST",
      `/api/pms/guest-portal/${encodeURIComponent(resCode)}/modify-cancel-pending${tokSuffix}`,
      {}
    );
    return res.status(result.status).json(result.data);
  });

  // Check-out Express pela TV — aciona exatamente o mesmo fluxo oficial de /api/public/checkout + Auto-Wipe de Streamings
  app.post("/api/tv/express-checkout", async (req, res) => {
    const tv = ensureTvSystemState(db);
    const access = resolveTvAccess(req);
    if (!access.authorized || !access.flatNumber) {
      return res.status(401).json({ success: false, error: "DEVICE_UNPAIRED" });
    }
    const todayStr = getBrasiliaNow().date;
    const activeRes = resolveActiveTvReservationForFlat(access.flatNumber, todayStr);
    if (!activeRes) {
      return res.status(404).json({ success: false, error: "Nenhuma reserva ativa para check-out neste flat." });
    }

    const resCode = String(activeRes.code || activeRes.reservationCode || activeRes.id);
    // Dispara exatamente o mesmo endpoint oficial do /checkout/:code e Área do Hóspede
    // (libera quarto na governança, dispara WhatsApp de check-out, auto-emissão NFS-e e cancela lembretes pendentes)
    const result = await internalLoopbackJson("POST", "/api/public/checkout", {
      code: resCode,
      flatNumber: access.flatNumber
    });

    // Enfileira comando automático de limpeza das sessões de streaming (Netflix, YouTube, Globoplay, etc.)
    const dev = tv.devices[access.flatNumber];
    if (dev) {
      dev.pendingCommand = {
        id: `cmd_checkout_wipe_${Date.now()}`,
        type: "WIPE_STREAMING_SESSIONS",
        reason: `Check-out Express confirmado na reserva ${resCode}`,
        createdAt: new Date().toISOString()
      };
      dev.lastStreamingWipeAt = new Date().toISOString();
      saveDatabase("tv_express_checkout_wipe_queued");
    }

    return res.status(result.status).json({
      ...result.data,
      success: result.ok,
      streamingSessionWipeQueued: true
    });
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 5. PAINEL ADMINISTRATIVO DAS 19 TVs (/api/admin/tv/*)
  // ══════════════════════════════════════════════════════════════════════════
  app.get("/api/admin/tv/overview", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    purgeExpiredPairRequests(tv);

    const bNow = getBrasiliaNow();
    const todayStr = bNow.date;
    const nowMs = Date.now();
    const allFlats = getAll19FlatNumbers();

    const flatsOverview = allFlats.map((flatNum) => {
      const dev = tv.devices[flatNum] || null;
      const activeRes = resolveActiveTvReservationForFlat(flatNum, todayStr);
      const isClean = isFlatGovernanceCleanToday(flatNum, activeRes, todayStr);
      const lastSeenMs = dev?.lastSeenAt ? new Date(dev.lastSeenAt).getTime() : 0;
      const isOnline = Boolean(dev && lastSeenMs > 0 && nowMs - lastSeenMs <= 90000);
      const wifi = resolveFlatWifiCredentials(flatNum);
      const isB2b = activeRes && typeof isB2bReservation === "function" ? Boolean(isB2bReservation(activeRes)) : false;

      return {
        flatNumber: flatNum,
        paired: Boolean(dev?.token),
        deviceName: dev?.deviceName || `TV Box Flat ${flatNum}`,
        pairedAt: dev?.pairedAt || null,
        lastSeenAt: dev?.lastSeenAt || null,
        lastIp: dev?.lastIp || null,
        isOnline,
        isPlayingMusic: Boolean(dev?.isPlayingMusic),
        currentSection: dev?.currentSection || "home",
        pendingCommand: dev?.pendingCommand || null,
        lastExecutedCommand: dev?.lastExecutedCommand || null,
        lastStreamingWipeAt: dev?.lastStreamingWipeAt || null,
        isFlatClean: isClean,
        wifi,
        activeReservation: activeRes
          ? {
              code: activeRes.code || activeRes.reservationCode || `RES-${activeRes.id}`,
              guestName: activeRes.guestName || "Hóspede",
              checkinDate: activeRes.checkinDate,
              checkoutDate: activeRes.checkoutDate,
              isCheckinToday: activeRes.checkinDate === todayStr,
              isCheckoutToday: activeRes.checkoutDate === todayStr,
              isB2b,
              dndActive: isB2b ? Boolean(activeRes.doNotDisturb) : Boolean(activeRes.anserveDoNotDisturb)
            }
          : null
      };
    });

    return res.json({
      success: true,
      totalFlats: allFlats.length,
      pairedCount: flatsOverview.filter((f) => f.paired).length,
      onlineCount: flatsOverview.filter((f) => f.isOnline).length,
      flats: flatsOverview,
      pendingPairCodes: Object.values(tv.pairRequests).filter((p) => p && !p.pairedFlatNumber),
      settings: tv.settings,
      playlist: tv.playlist
    });
  });

  // Vincular código de 6 dígitos (ou gerar token direto) para uma das 19 unidades
  app.post("/api/admin/tv/pair", (req, res) => {
    const admin = requireAdminOrDev(req, res);
    if (!admin) return;
    const tv = ensureTvSystemState(db);
    purgeExpiredPairRequests(tv);

    const flatNumber = String(req.body?.flatNumber || "")
      .replace(/^flat\s*/i, "")
      .trim();
    const pairCode = String(req.body?.pairCode || "").replace(/\D/g, "").trim();
    const deviceName = String(req.body?.deviceName || `Xiaomi/Android TV — Flat ${flatNumber}`).trim();

    if (!flatNumber) {
      return res.status(400).json({ success: false, error: "Selecione o número do flat." });
    }

    const token = `cftv_${flatNumber}_${crypto.randomBytes(20).toString("hex")}`;
    const nowIso = new Date().toISOString();

    if (pairCode) {
      const reqEntry = tv.pairRequests[pairCode];
      if (!reqEntry) {
        return res.status(404).json({
          success: false,
          error: `Código ${pairCode} não encontrado ou expirado. Verifique o código exibido na TV.`
        });
      }
      reqEntry.pairedFlatNumber = flatNumber;
      reqEntry.issuedToken = token;
    }

    tv.devices[flatNumber] = {
      flatNumber,
      deviceName,
      token,
      pairedAt: nowIso,
      pairedBy: admin.username || admin.name || "admin",
      lastSeenAt: pairCode ? nowIso : null,
      lastIp: pairCode ? tv.pairRequests[pairCode]?.ip || null : null,
      isPlayingMusic: false,
      currentSection: "home",
      pendingCommand: null,
      lastActiveReservationCode: null
    };

    saveDatabase("tv_device_paired");
    return res.json({
      success: true,
      flatNumber,
      deviceName,
      directToken: pairCode ? undefined : token,
      message: pairCode
        ? `TV Box vinculada com sucesso ao Flat ${flatNumber}! A tela da TV carregará automaticamente em segundos.`
        : `Token direto gerado para o Flat ${flatNumber}.`
    });
  });

  app.delete("/api/admin/tv/devices/:flatNumber", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const flatNumber = String(req.params.flatNumber || "").trim();
    delete tv.devices[flatNumber];
    saveDatabase("tv_device_unpaired");
    return res.json({ success: true, message: `TV Box desvinculada do Flat ${flatNumber}.` });
  });

  // Disparar comando remoto para 1 flat ou todas as 19 unidades
  app.post("/api/admin/tv/command", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const commandType = String(req.body?.type || "").trim();
    const targetFlat = String(req.body?.flatNumber || "all").trim();

    const allowedCommands = [
      "WAKE_AND_PLAY_AMBIENCE",
      "STOP_AMBIENCE",
      "WIPE_STREAMING_SESSIONS",
      "STANDBY_TV",
      "RELOAD_UI"
    ];
    if (!allowedCommands.includes(commandType)) {
      return res.status(400).json({ success: false, error: "Comando remoto inválido." });
    }

    const targets = targetFlat === "all" ? getAll19FlatNumbers() : [targetFlat];
    const nowIso = new Date().toISOString();
    let count = 0;

    for (const fNum of targets) {
      if (!tv.devices[fNum]) {
        tv.devices[fNum] = {
          flatNumber: fNum,
          deviceName: `TV Box Flat ${fNum}`,
          token: null,
          pairedAt: null,
          lastSeenAt: null
        };
      }
      tv.devices[fNum].pendingCommand = {
        id: `cmd_${commandType.toLowerCase()}_${Date.now()}_${fNum}`,
        type: commandType,
        reason: "Acionado pelo painel administrativo /tv-admin",
        createdAt: nowIso
      };
      if (commandType === "WAKE_AND_PLAY_AMBIENCE") {
        const todayStr = getBrasiliaNow().date;
        const activeRes = resolveActiveTvReservationForFlat(fNum, todayStr);
        if (activeRes) {
          activeRes.tvAmbienceDismissedAt = null;
          activeRes.tvAmbienceStartedAt = nowIso;
        }
      }
      if (commandType === "WIPE_STREAMING_SESSIONS") {
        tv.devices[fNum].lastStreamingWipeAt = nowIso;
      }
      count++;
    }

    saveDatabase("tv_remote_command_sent");
    return res.json({
      success: true,
      affectedFlats: count,
      message:
        targetFlat === "all"
          ? `Comando "${commandType}" enviado para as ${count} unidades.`
          : `Comando "${commandType}" enviado para o Flat ${targetFlat}.`
    });
  });

  // Atualizar configurações globais (Volume, Horário Silêncio, IPTV B2B, Wi-Fi por Flat, Parceiros)
  app.put("/api/admin/tv/settings", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const body = req.body || {};

    if (typeof body.welcomeAmbienceEnabled === "boolean") {
      tv.settings.welcomeAmbienceEnabled = body.welcomeAmbienceEnabled;
    }
    if (body.defaultVolume !== undefined) {
      tv.settings.defaultVolume = Math.max(5, Math.min(100, Number(body.defaultVolume) || 25));
    }
    if (typeof body.quietHoursAfter === "string" && /^\d{2}:\d{2}$/.test(body.quietHoursAfter.trim())) {
      tv.settings.quietHoursAfter = body.quietHoursAfter.trim();
    }
    if (body.autoStandbyMinutes !== undefined) {
      tv.settings.autoStandbyMinutes = Math.max(30, Math.min(480, Number(body.autoStandbyMinutes) || 180));
    }
    if (body.iptvProvider && typeof body.iptvProvider === "object") {
      tv.settings.iptvProvider = {
        ...tv.settings.iptvProvider,
        ...body.iptvProvider
      };
    }
    if (body.flatWifiMap && typeof body.flatWifiMap === "object") {
      tv.settings.flatWifiMap = body.flatWifiMap;
    }
    if (Array.isArray(body.streamingApps)) {
      tv.settings.streamingApps = body.streamingApps;
    }
    if (Array.isArray(body.localPartners)) {
      tv.settings.localPartners = body.localPartners;
    }

    saveDatabase("tv_settings_updated");
    return res.json({ success: true, settings: tv.settings, message: "Configurações da CorpFlats TV salvas." });
  });

  // Upload de arquivo MP3 (base64) ou cadastro de faixa na Playlist Ambiente (com backup persistente em R2)
  app.post("/api/admin/tv/playlist", async (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const { title, artist, category, durationLabel, audioBase64, fileName, externalAudioUrl, synthPreset } =
      req.body || {};

    if (!title || !String(title).trim()) {
      return res.status(400).json({ success: false, error: "Informe o título da faixa musical." });
    }

    let resolvedAudioUrl = externalAudioUrl ? String(externalAudioUrl).trim() : null;
    let r2BackupUrl = null;

    if (audioBase64 && typeof audioBase64 === "string") {
      const cleanedB64 = audioBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, "");
      const buf = Buffer.from(cleanedB64, "base64");
      if (buf.length > 18 * 1024 * 1024) {
        return res.status(400).json({ success: false, error: "Arquivo de áudio excede o limite de 18 MB por faixa." });
      }
      const extMatch = String(fileName || "track.mp3").match(/\.(mp3|ogg|wav|m4a)$/i);
      const ext = extMatch ? extMatch[0].toLowerCase() : ".mp3";
      const mimeMap = {
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".wav": "audio/wav",
        ".m4a": "audio/mp4"
      };
      const safeFile = `tv_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
      try {
        fs.writeFileSync(path.join(tvAudioDir, safeFile), buf);
      } catch (_) {}
      try {
        r2BackupUrl = await uploadAudioToCloudflareR2(
          buf,
          mimeMap[ext] || "audio/mpeg",
          safeFile,
          resolveTvR2Config(db)
        );
      } catch (r2Err) {
        console.warn("[CorpFlats TV] Aviso no backup R2 de áudio (mantendo cópia local):", r2Err?.message);
      }
      resolvedAudioUrl = `/api/tv/audio/${safeFile}`;
    }

    const newTrack = {
      id: `cf-track-${Date.now()}`,
      title: String(title).trim(),
      artist: String(artist || "CorpFlats Lounge (Isento ECAD)").trim(),
      category: String(category || "Ambiente").trim(),
      durationLabel: String(durationLabel || "3:30").trim(),
      synthPreset: resolvedAudioUrl ? null : String(synthPreset || "bossa"),
      audioUrl: resolvedAudioUrl,
      r2BackupUrl,
      active: true,
      createdAt: new Date().toISOString()
    };

    tv.playlist.push(newTrack);
    saveDatabase("tv_playlist_track_added");
    return res.json({ success: true, track: newTrack, playlist: tv.playlist });
  });

  app.patch("/api/admin/tv/playlist/:trackId", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const track = (tv.playlist || []).find((t) => t && t.id === req.params.trackId);
    if (!track) {
      return res.status(404).json({ success: false, error: "Faixa não encontrada." });
    }
    if (typeof req.body?.active === "boolean") track.active = req.body.active;
    if (typeof req.body?.title === "string" && req.body.title.trim()) track.title = req.body.title.trim();
    if (typeof req.body?.artist === "string") track.artist = req.body.artist.trim();
    saveDatabase("tv_playlist_track_updated");
    return res.json({ success: true, track, playlist: tv.playlist });
  });

  app.delete("/api/admin/tv/playlist/:trackId", (req, res) => {
    if (!requireAdminOrDev(req, res)) return;
    const tv = ensureTvSystemState(db);
    const idx = (tv.playlist || []).findIndex((t) => t && t.id === req.params.trackId);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Faixa não encontrada." });
    }
    const [removed] = tv.playlist.splice(idx, 1);
    if (removed?.audioUrl && removed.audioUrl.startsWith("/api/tv/audio/")) {
      const fName = path.basename(removed.audioUrl);
      try {
        const fPath = path.join(tvAudioDir, fName);
        if (fs.existsSync(fPath)) fs.unlinkSync(fPath);
      } catch (_) {}
    }
    saveDatabase("tv_playlist_track_deleted");
    return res.json({ success: true, playlist: tv.playlist });
  });
}
