import fs from "fs";
import path from "path";
import https from "https";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure local uploads directory exists
const UPLOADS_DIR = path.join(__dirname, "uploads");
if (!fs.existsSync(UPLOADS_DIR)) {
  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  } catch {}
}

function getSignatureKey(key, dateStamp, regionName, serviceName) {
  const kDate = crypto.createHmac("sha256", "AWS4" + key).update(dateStamp).digest();
  const kRegion = crypto.createHmac("sha256", kDate).update(regionName).digest();
  const kService = crypto.createHmac("sha256", kRegion).update(serviceName).digest();
  const kSigning = crypto.createHmac("sha256", kService).update("aws4_request").digest();
  return kSigning;
}

function uploadToCloudflareR2Direct(buffer, mimeType, key, r2Config) {
  return new Promise((resolve, reject) => {
    const host = `${r2Config.accountId}.r2.cloudflarestorage.com`;
    const region = "auto";
    const service = "s3";

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.substring(0, 8);

    const canonicalUri = `/${r2Config.bucketName}/${key}`;
    const canonicalQuerystring = "";

    const payloadHash = crypto.createHash("sha256").update(buffer).digest("hex");
    const canonicalHeaders = `content-type:${mimeType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
    const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";

    const canonicalRequest = `PUT\n${canonicalUri}\n${canonicalQuerystring}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;

    const algorithm = "AWS4-HMAC-SHA256";
    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = `${algorithm}\n${amzDate}\n${credentialScope}\n${crypto.createHash("sha256").update(canonicalRequest).digest("hex")}`;

    const signingKey = getSignatureKey(r2Config.secretAccessKey, dateStamp, region, service);
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");

    const authorizationHeader = `${algorithm} Credential=${r2Config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const options = {
      hostname: host,
      port: 443,
      path: `/${r2Config.bucketName}/${key}`,
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "Content-Length": buffer.length,
        "x-amz-date": amzDate,
        "x-amz-content-sha256": payloadHash,
        "Authorization": authorizationHeader
      }
    };

    const req = https.request(options, (res) => {
      let responseBody = "";
      res.on("data", (chunk) => { responseBody += chunk; });
      res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const publicBase = r2Config.publicUrl || `https://${r2Config.bucketName}.${r2Config.accountId}.r2.cloudflarestorage.com`;
          const finalUrl = `${publicBase.replace(/\/$/, '')}/${key}`;
          resolve(finalUrl);
        } else {
          reject(new Error(`Cloudflare R2 HTTP ${res.statusCode}: ${responseBody}`));
        }
      });
    });

    req.setTimeout(12000, () => {
      req.destroy(new Error("Timeout de conexão com Cloudflare R2 (12s)"));
    });

    req.on("error", (e) => reject(e));
    req.write(buffer);
    req.end();
  });
}

function parseDataUrlSafe(input) {
  if (typeof input !== "string") return { mimeType: "image/webp", rawBase64: "" };
  if (input.startsWith("data:")) {
    const commaIdx = input.indexOf(",");
    if (commaIdx !== -1 && commaIdx <= 128) {
      const header = input.slice(5, commaIdx);
      const semiIdx = header.indexOf(";");
      const extractedMime = (semiIdx !== -1 ? header.slice(0, semiIdx) : header).trim();
      return {
        mimeType: extractedMime || "image/webp",
        rawBase64: input.slice(commaIdx + 1)
      };
    }
  }
  return { mimeType: "image/webp", rawBase64: input };
}

/**
 * Storage Service for CorpFlats
 * Supports Cloudflare R2 with Native SigV4 and Optimized Local Storage Fallback
 */
export async function uploadImageToStorage(base64Data, filenamePrefix = "doc", db, folder = "guests") {
  if (!base64Data) return null;

  // Se já for uma URL HTTP/HTTPS ou rota interna de storage/blob, retorna diretamente sem tentar decodificar como base64
  if (
    typeof base64Data === "string" &&
    (
      base64Data.startsWith("http://") ||
      base64Data.startsWith("https://") ||
      base64Data.startsWith("/api/storage/files/") ||
      base64Data.startsWith("/api/media/blob/")
    )
  ) {
    return base64Data;
  }

  let buffer;
  let mimeType = "image/webp";
  let rawBase64 = null;

  if (Buffer.isBuffer(base64Data)) {
    buffer = base64Data;
    mimeType = folder === "fnrh_documents" ? "application/pdf" : "image/webp";
  } else if (typeof base64Data === "string") {
    // #INS-075: Parser linear O(1) sem backtracking RegExp para evitar RangeError: Maximum call stack size exceeded em PDFs/fotos grandes
    const parsed = parseDataUrlSafe(base64Data);
    mimeType = parsed.mimeType;
    rawBase64 = parsed.rawBase64;
    buffer = Buffer.from(rawBase64, "base64");
  } else {
    return null;
  }

  const ext = mimeType.includes("pdf") ? "pdf" : mimeType.includes("png") ? "png" : mimeType.includes("jpeg") || mimeType.includes("jpg") ? "jpg" : "webp";
  const safeFolder = String(folder || "guests").replace(/[^a-zA-Z0-9_-]/g, "") || "guests";
  const safePrefix = String(filenamePrefix || "doc").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || "doc";
  const randomEntropy = crypto.randomBytes(12).toString("hex");
  const uniqueName = `${safePrefix}_${Date.now()}_${randomEntropy}.${ext}`;
  const key = `${safeFolder}/${uniqueName}`;

  // #INS-015: Credenciais Cloudflare R2 EXCLUSIVAMENTE via variáveis de ambiente (prioridade) ou db.storageConfig.r2 (nunca hardcoded no código)
  const dbR2 = db?.storageConfig?.r2 || {};
  const r2Config = {
    accountId: String(process.env.R2_ACCOUNT_ID || dbR2.accountId || "").trim(),
    accessKeyId: String(process.env.R2_ACCESS_KEY_ID || dbR2.accessKeyId || "").trim(),
    secretAccessKey: String(process.env.R2_SECRET_ACCESS_KEY || dbR2.secretAccessKey || "").trim(),
    bucketName: String(process.env.R2_BUCKET_NAME || dbR2.bucketName || "corpflats-docs").trim(),
    publicUrl: String(process.env.R2_PUBLIC_URL || dbR2.publicUrl || "").trim()
  };

  if (r2Config.accessKeyId && r2Config.secretAccessKey && r2Config.accountId) {
    try {
      const cloudUrl = await uploadToCloudflareR2Direct(buffer, mimeType, key, r2Config);
      return cloudUrl;
    } catch (err) {
      console.warn("⚠️ Cloudflare R2 Upload falhou, usando armazenamento local privado:", err.message);
    }
  }

  // 2. Fallback em disco local privado (/api/storage/files/<folder>/<file>, protegido por autenticação para pastas privadas)
  try {
    const targetDir = path.join(UPLOADS_DIR, safeFolder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const targetPath = path.join(targetDir, uniqueName);
    await fs.promises.writeFile(targetPath, buffer);
    return `/api/storage/files/${safeFolder}/${uniqueName}`;
  } catch (diskErr) {
    console.warn("⚠️ Fallback em disco local falhou, usando Data URL em memória:", diskErr.message);
  }

  // 3. Fallback de última instância caso o filesystem esteja indisponível
  if (Buffer.isBuffer(base64Data)) {
    return `data:${mimeType};base64,${buffer.toString("base64")}`;
  }
  return base64Data.startsWith("data:") ? base64Data : `data:${mimeType};base64,${rawBase64}`;
}

export async function uploadBufferToStorage(buffer, filenamePrefix = "doc", db, folder = "fnrh_documents", mimeType = "application/pdf") {
  return uploadImageToStorage(buffer, filenamePrefix, db, folder);
}
