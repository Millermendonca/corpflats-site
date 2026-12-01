#!/usr/bin/env node
/**
 * Gerador Oficial de Capas 1200x630 para Links CorpFlats (WhatsApp + OpenGraph)
 * Padrão Visual: Minimal 3-Element Mobile-Scale Layout (Commit 3e652c6)
 *
 * Uso:
 *   node scripts/generate-link-preview.mjs --slug status-flats --title "Status dos Flats" --accent "#34D399" --icon building
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "@playwright/test";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

const ICON_PRESETS = {
  // Edifício de apartamentos minimalista (Status dos Flats / Ocupação)
  building: `
    <rect x="5" y="3" width="14" height="18" rx="2.4" />
    <path d="M3 21h18" />
    <path d="M9 7.5h1.5" />
    <path d="M13.5 7.5h1.5" />
    <path d="M9 11.5h1.5" />
    <path d="M13.5 11.5h1.5" />
    <path d="M10 21v-4.2a2 2 0 0 1 4 0V21" />
  `,
  // Grade 2x2 de unidades com check ao vivo
  "flats-grid": `
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
    <path d="M14 17.2l2.2 2.2 4.3-4.4" />
  `,
  key: `
    <circle cx="8" cy="15" r="4.5" />
    <circle cx="8" cy="15" r="1.5" />
    <path d="M11.3 11.7L19 4" />
    <path d="M15.5 7.5l2.5 2.5" />
    <path d="M18 5l2.5 2.5" />
  `,
  "clipboard-check": `
    <rect x="5" y="4" width="14" height="17" rx="2.6" />
    <rect x="8.5" y="2.5" width="7" height="3.5" rx="1.4" />
    <path d="M9 13l2.3 2.3 4.2-4.5" />
  `,
  "shield-check": `
    <path d="M12 3l7 3v5.5c0 4.6-3 8.4-7 9.8-4-1.4-7-5.2-7-9.8V6l7-3z" />
    <path d="M9 12.2l2.1 2.1 4.1-4.2" />
  `,
  "id-card": `
    <rect x="3" y="5" width="18" height="14" rx="2.6" />
    <circle cx="9" cy="10.5" r="2" />
    <path d="M6.2 15.5a3.2 3.2 0 0 1 5.6 0" />
    <path d="M14.5 10h3.5" />
    <path d="M14.5 13.5h3.5" />
  `,
  "credit-card": `
    <rect x="3" y="5" width="18" height="14" rx="2.6" />
    <path d="M3 9.5h18" />
    <path d="M7 14.5h3.5" />
    <path d="M14.5 14.5h2" />
  `,
  "calendar-clock": `
    <rect x="4" y="5" width="16" height="16" rx="2.6" />
    <path d="M8 3v3.5" />
    <path d="M16 3v3.5" />
    <path d="M4 9.5h16" />
    <circle cx="12" cy="15" r="3.2" />
    <path d="M12 13.6V15l1 1" />
  `,
  barcode: `
    <path d="M4 7V5.5A1.5 1.5 0 0 1 5.5 4H7" />
    <path d="M17 4h1.5A1.5 1.5 0 0 1 20 5.5V7" />
    <path d="M20 17v1.5a1.5 1.5 0 0 1-1.5 1.5H17" />
    <path d="M7 20H5.5A1.5 1.5 0 0 1 4 18.5V17" />
    <path d="M8 8v8" />
    <path d="M11 8v8" />
    <path d="M13.5 8v8" />
    <path d="M16 8v8" />
  `,
  coffee: `
    <path d="M17 8h1.5a2.5 2.5 0 0 1 0 5H17" />
    <path d="M5 8h12v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V8z" />
    <path d="M4 20h14" />
    <path d="M8.5 4v2" />
    <path d="M12.5 4v2" />
  `,
  wrench: `
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3-3a5.5 5.5 0 0 1-7.4 7.4l-6.4 6.4a2 2 0 1 1-2.8-2.8l6.4-6.4a5.5 5.5 0 0 1 7.4-7.4l-3.2 2.8z" />
  `,
  chart: `
    <path d="M4 19.5h16" />
    <rect x="6" y="11" width="3" height="8.5" rx="1" />
    <rect x="10.5" y="5.5" width="3" height="14" rx="1" />
    <rect x="15" y="8.5" width="3" height="11" rx="1" />
  `,
  "log-out": `
    <path d="M10 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H10" />
    <path d="M15 8l4 4-4 4" />
    <path d="M9 12h10" />
  `,
  bed: `
    <path d="M4 18v-5.5A2.5 2.5 0 0 1 6.5 10h11A2.5 2.5 0 0 1 20 12.5V18" />
    <path d="M6 10V7.5A1.5 1.5 0 0 1 7.5 6h9A1.5 1.5 0 0 1 18 7.5V10" />
    <path d="M12 6v4" />
    <path d="M4 16h16" />
  `,
  star: `
    <path d="M12 3.5l2.6 5.4 6 .85-4.3 4.2 1 5.95L12 17.1l-5.3 2.8 1-5.95-4.3-4.2 6-.85L12 3.5z" />
  `,
  qr: `
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.3" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.3" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.3" />
    <path d="M14 14h2.5v2.5H14z" />
    <path d="M17.5 17.5H20V20h-2.5z" />
    <path d="M17.5 14H20" />
    <path d="M14 19.5h2" />
  `
};

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith("--")) {
      const name = key.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[name] = true;
      } else {
        args[name] = next;
        i++;
      }
    }
  }
  return args;
}

function hexToRgb(hex) {
  const clean = String(hex || "#34D399").replace("#", "").trim();
  const full = clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCoverHtml({ title, accent, svgInner, fontSize }) {
  const { r, g, b } = hexToRgb(accent);
  const computedFontSize = fontSize || (title.length > 20 ? 80 : title.length > 16 ? 86 : 92);

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@700;800&family=Inter:wght@700;800&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1200px;
      height: 630px;
      overflow: hidden;
      background-color: #07161D;
      font-family: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .canvas {
      position: relative;
      width: 1200px;
      height: 630px;
      background:
        radial-gradient(430px 330px at 600px 295px, rgba(${r}, ${g}, ${b}, 0.16) 0%, rgba(${r}, ${g}, ${b}, 0.05) 48%, rgba(7, 22, 29, 0) 100%),
        radial-gradient(900px 520px at 600px 305px, #0C2530 0%, #07161D 78%);
    }
    /* Elemento 1: Logo Horizontal Oficial CORP FLATS no Topo (Y: 51..106, X: 350..850) */
    .brand-header {
      position: absolute;
      top: 50px;
      left: 0;
      width: 1200px;
      height: 58px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 28px;
    }
    .brand-skyline {
      width: 154px;
      height: 56px;
      display: block;
      flex-shrink: 0;
    }
    .brand-wordmark {
      display: flex;
      align-items: center;
      gap: 16px;
      transform: translateY(3px);
    }
    .word-corp {
      color: #F8FAFC;
      font-size: 40px;
      font-weight: 800;
      letter-spacing: 0.11em;
      line-height: 1;
    }
    .word-flats {
      display: inline-flex;
      align-items: center;
      color: #F8FAFC;
      font-size: 40px;
      font-weight: 600;
      letter-spacing: 0.13em;
      line-height: 1;
    }
    .lambda-a {
      display: inline-block;
      width: 31px;
      height: 34px;
      margin: 0 5px 0 1px;
      transform: translateY(-1px);
    }
    /* Elemento 2: Ícone Minimalista Central (Centro em 600, 295) */
    .center-icon-wrap {
      position: absolute;
      top: 197px;
      left: 502px;
      width: 196px;
      height: 196px;
      display: flex;
      align-items: center;
      justify-content: center;
      filter: drop-shadow(0 8px 26px rgba(${r}, ${g}, ${b}, 0.22));
    }
    .center-icon {
      width: 192px;
      height: 192px;
      stroke: ${accent};
      stroke-width: 2.05;
      stroke-linecap: round;
      stroke-linejoin: round;
      fill: none;
    }
    /* Elemento 3: Título Mobile-Scale na Base */
    .bottom-title-wrap {
      position: absolute;
      bottom: 52px;
      left: 60px;
      width: 1080px;
      text-align: center;
    }
    .bottom-title {
      color: #FFFFFF;
      font-size: ${computedFontSize}px;
      font-weight: 800;
      letter-spacing: -0.028em;
      line-height: 1.06;
      text-shadow: 0 4px 20px rgba(0, 0, 0, 0.38);
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="brand-header">
      <svg class="brand-skyline" viewBox="30 6 300 112" fill="none" xmlns="http://www.w3.org/2000/svg">
        <line x1="180" y1="24" x2="180" y2="114" stroke="#C5A059" stroke-width="3.2" stroke-linecap="round"/>
        <line x1="126" y1="52" x2="126" y2="114" stroke="#C5A059" stroke-width="2.4" stroke-linecap="round"/>
        <line x1="234" y1="52" x2="234" y2="114" stroke="#C5A059" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M 35 114 L 68 114 L 68 74 L 96 74 L 96 114 L 110 114 L 110 46 L 142 36 L 142 114 L 158 114 L 158 22 L 180 10 L 202 22 L 202 114 L 218 114 L 218 36 L 250 46 L 250 114 L 264 114 L 264 74 L 292 74 L 292 114 L 325 114" fill="none" stroke="#F8FAFC" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <div class="brand-wordmark">
        <span class="word-corp">CORP</span>
        <span class="word-flats">FL<svg class="lambda-a" viewBox="0 0 28 32" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M 3 29 L 14 3 L 25 29" stroke="#C5A059" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/></svg>TS</span>
      </div>
    </div>

    <div class="center-icon-wrap">
      <svg class="center-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        ${svgInner}
      </svg>
    </div>

    <div class="bottom-title-wrap">
      <h1 class="bottom-title">${escapeHtml(title)}</h1>
    </div>
  </div>
</body>
</html>`;
}

async function launchAvailableBrowser() {
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      return await chromium.launch(channel ? { channel } : {});
    } catch {}
  }
  throw new Error("Nenhum navegador Chromium/Chrome/Edge disponível para renderizar a capa 1200x630.");
}

export async function generateLinkPreviewCover({
  slug,
  title,
  accent = "#34D399",
  icon = "building",
  svg = "",
  fontSize
}) {
  const cleanSlug = String(slug || "")
    .trim()
    .toLowerCase()
    .replace(/-preview(\.jpe?g)?$/i, "")
    .replace(/[^a-z0-9_-]/g, "-");

  if (!cleanSlug) throw new Error("Parâmetro --slug é obrigatório (ex.: --slug status-flats).");
  if (!title) throw new Error("Parâmetro --title é obrigatório (ex.: --title \"Status dos Flats\").");

  const svgInner = svg || ICON_PRESETS[icon] || ICON_PRESETS.building;
  const html = buildCoverHtml({ title, accent, svgInner, fontSize: fontSize ? Number(fontSize) : undefined });

  const fileName = `${cleanSlug}-preview.jpg`;
  const publicDir = path.join(PROJECT_ROOT, "artifacts", "limpeza", "public", "previews");
  const distDir = path.join(PROJECT_ROOT, "artifacts", "limpeza", "dist", "public", "previews");
  fs.mkdirSync(publicDir, { recursive: true });

  const outPublicPath = path.join(publicDir, fileName);

  const browser = await launchAvailableBrowser();
  try {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 1
    });
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
    await page.screenshot({
      path: outPublicPath,
      type: "jpeg",
      quality: 92
    });
  } finally {
    await browser.close();
  }

  let copiedToDist = false;
  if (fs.existsSync(distDir)) {
    fs.copyFileSync(outPublicPath, path.join(distDir, fileName));
    copiedToDist = true;
  }

  const stat = fs.statSync(outPublicPath);
  return {
    fileName,
    outPublicPath,
    copiedToDist,
    bytes: stat.size
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const args = parseArgs(process.argv);
  if (args.help || !args.slug || !args.title) {
    console.log(
      'Uso: node scripts/generate-link-preview.mjs --slug <slug> --title "<Título>" [--accent "#34D399"] [--icon building] [--svg "<path .../>"]'
    );
    console.log("Presets --icon:", Object.keys(ICON_PRESETS).join(", "));
    process.exit(args.help ? 0 : 1);
  }

  const result = await generateLinkPreviewCover({
    slug: args.slug,
    title: args.title,
    accent: args.accent || "#34D399",
    icon: args.icon || "building",
    svg: args.svg || "",
    fontSize: args["font-size"]
  });
  console.log(`✅ Capa gerada: ${result.outPublicPath} (${result.bytes} bytes)${result.copiedToDist ? " + copiada para dist/public/previews/" : ""}`);
}
