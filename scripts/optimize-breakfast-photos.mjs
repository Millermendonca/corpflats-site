#!/usr/bin/env node
/**
 * Pipeline estático de otimização das fotos do Cardápio de Café da Manhã (AVIF + WebP + JPG otimizado).
 * - Gera variantes 320w (240px altura, 4:3) e 640w (480px altura, 4:3) em AVIF e WebP para os 23 itens em
 *   artifacts/limpeza/public/images/breakfast/ e otimiza o fallback .jpg (960x720).
 * - Gera variantes AVIF adicionais para cafe-mesa-quarto (Hero LCP) e cafe-mesa-close (Café Padrão)
 *   preservando 100% dos .jpg originais em artifacts/limpeza/public/photos/soho/.
 */
import { spawnSync } from "child_process";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const breakfastDir = path.join(projectRoot, "artifacts", "limpeza", "public", "images", "breakfast");
const sohoDir = path.join(projectRoot, "artifacts", "limpeza", "public", "photos", "soho");

const require = createRequire(import.meta.url);

function tryResolveSharp() {
  try {
    return require("sharp");
  } catch {}

  const pathDirs = String(process.env.PATH || "").split(path.delimiter);
  for (const dir of pathDirs) {
    if (dir.includes("_npx")) {
      const candidate = path.resolve(dir, "..", "sharp");
      if (fs.existsSync(candidate)) {
        try {
          return require(candidate);
        } catch {}
      }
    }
  }

  const npxCacheRoot = path.join(
    process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Local"),
    "npm-cache",
    "_npx"
  );
  if (fs.existsSync(npxCacheRoot)) {
    for (const hashDir of fs.readdirSync(npxCacheRoot)) {
      const candidate = path.join(npxCacheRoot, hashDir, "node_modules", "sharp");
      if (fs.existsSync(candidate)) {
        try {
          return require(candidate);
        } catch {}
      }
    }
  }
  return null;
}

let sharp = tryResolveSharp();
if (!sharp) {
  if (process.env.CF_SHARP_BOOTSTRAPPED === "1") {
    console.error("Falha ao carregar sharp para otimização das fotos do café da manhã.");
    process.exit(1);
  }
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const res = spawnSync(
    npxCmd,
    ["--yes", "--package=sharp@0.33.5", "node", __filename],
    {
      stdio: "inherit",
      env: { ...process.env, CF_SHARP_BOOTSTRAPPED: "1" },
      shell: process.platform === "win32",
    }
  );
  process.exit(res.status ?? 1);
}

const ITEM_VARIANTS = [
  { width: 320, height: 240, webpQuality: 78, avifQuality: 50 },
  { width: 640, height: 480, webpQuality: 80, avifQuality: 52 },
];

async function run() {
  if (!fs.existsSync(breakfastDir)) {
    throw new Error(`Diretório não encontrado: ${breakfastDir}`);
  }

  const jpgFiles = fs
    .readdirSync(breakfastDir)
    .filter((f) => f.toLowerCase().endsWith(".jpg") && !/-(?:320|640)w\.jpg$/i.test(f))
    .sort();

  let totalOrigBytes = 0;
  let totalOptJpgBytes = 0;
  let total320AvifBytes = 0;
  let total320WebpBytes = 0;
  let generatedFiles = 0;

  for (const file of jpgFiles) {
    const base = file.replace(/\.jpg$/i, "");
    const srcPath = path.join(breakfastDir, file);
    const srcBuf = fs.readFileSync(srcPath);
    totalOrigBytes += srcBuf.length;

    for (const { width, height, webpQuality, avifQuality } of ITEM_VARIANTS) {
      const pipeline = () =>
        sharp(srcBuf)
          .rotate()
          .resize({ width, height, fit: "cover", position: "centre", withoutEnlargement: true });

      const webpOut = path.join(breakfastDir, `${base}-${width}w.webp`);
      await pipeline().webp({ quality: webpQuality, effort: 5 }).toFile(webpOut);
      generatedFiles++;
      if (width === 320) total320WebpBytes += fs.statSync(webpOut).size;

      const avifOut = path.join(breakfastDir, `${base}-${width}w.avif`);
      await pipeline().avif({ quality: avifQuality, effort: 5 }).toFile(avifOut);
      generatedFiles++;
      if (width === 320) total320AvifBytes += fs.statSync(avifOut).size;
    }

    // Otimiza fallback .jpg (máximo 960x720, progressivo) mantendo alta nitidez
    const optJpgBuf = await sharp(srcBuf)
      .rotate()
      .resize({ width: 960, height: 720, fit: "cover", position: "centre", withoutEnlargement: true })
      .jpeg({ quality: 82, progressive: true, mozjpeg: true })
      .toBuffer();

    fs.writeFileSync(srcPath, optJpgBuf);
    totalOptJpgBytes += optJpgBuf.length;
  }

  // Variantes AVIF para Hero (cafe-mesa-quarto) e Café Padrão (cafe-mesa-close)
  const heroSrc = path.join(sohoDir, "cafe-mesa-quarto.jpg");
  if (fs.existsSync(heroSrc)) {
    const buf = fs.readFileSync(heroSrc);
    for (const width of [640, 1024, 1600]) {
      const out = path.join(sohoDir, `cafe-mesa-quarto-${width}w.avif`);
      await sharp(buf)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .avif({ quality: 52, effort: 5 })
        .toFile(out);
      generatedFiles++;
    }
  }

  const stdSrc = path.join(sohoDir, "cafe-mesa-close.jpg");
  if (fs.existsSync(stdSrc)) {
    const buf = fs.readFileSync(stdSrc);
    for (const width of [320, 640, 1024]) {
      const out = path.join(sohoDir, `cafe-mesa-close-${width}w.avif`);
      await sharp(buf)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .avif({ quality: 52, effort: 5 })
        .toFile(out);
      generatedFiles++;
    }
  }

  console.log("======================================================================");
  console.log(`  Cardápio Café da Manhã: ${jpgFiles.length} itens otimizados (${generatedFiles} variantes AVIF/WebP)`);
  console.log(
    `  JPGs originais: ${(totalOrigBytes / 1024 / 1024).toFixed(2)} MB -> Fallback JPG otimizado: ${(
      totalOptJpgBytes / 1024 / 1024
    ).toFixed(2)} MB`
  );
  console.log(
    `  ${jpgFiles.length} Thumbs 320w totais: ${(total320AvifBytes / 1024).toFixed(1)} KB (AVIF) | ${(
      total320WebpBytes / 1024
    ).toFixed(1)} KB (WebP)`
  );
  if (fs.existsSync(path.join(sohoDir, "cafe-mesa-quarto-640w.avif"))) {
    const h640 = (fs.statSync(path.join(sohoDir, "cafe-mesa-quarto-640w.avif")).size / 1024).toFixed(1);
    const h1024 = (fs.statSync(path.join(sohoDir, "cafe-mesa-quarto-1024w.avif")).size / 1024).toFixed(1);
    const s640 = (fs.statSync(path.join(sohoDir, "cafe-mesa-close-640w.avif")).size / 1024).toFixed(1);
    console.log(`  Hero AVIF: ${h640} KB (640w) / ${h1024} KB (1024w) | Café Padrão AVIF: ${s640} KB (640w)`);
  }
  console.log("======================================================================");
}

run().catch((err) => {
  console.error("Erro na otimização das fotos do café da manhã:", err);
  process.exit(1);
});
