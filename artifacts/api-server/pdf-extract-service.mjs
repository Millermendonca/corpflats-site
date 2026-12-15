/**
 * Utilitário Avançado de Extração Integral de Texto de Arquivos PDF (Zero-Dependency)
 * Módulo: pdf-extract-service.mjs
 *
 * Lê 100% das páginas e objetos do documento PDF, incluindo:
 * - Descompressão nativa de streams PDF (/FlateDecode via zlib) e Object Streams (/Type /ObjStm PDF 1.5+);
 * - Tabelas de mapeamento de glifos /ToUnicode CMap (beginbfchar / beginbfrange para CIDFonts / Identity-H)
 *   com resolução de dicionários /Resources e /Font indiretos e mapeamento por página/stream;
 * - Leitura exata de larguras de glifos (/W em CIDFonts e /Widths em Simple Fonts) + CTM (q/Q/cm) +
 *   posicionamento geométrico (Td, TD, Tm, T*) entre blocos BT...ET para reconstituir fielmente PDFs
 *   gerados por Chromium/Skia/Puppeteer, wkhtmltopdf, PDFKit, DomPDF e iText sem espaçar letras;
 * - Decodificação de strings literais com escapes octais/UTF-8/Windows-1252 e hexadecimais (incluindo UTF-16BE).
 */

import zlib from "node:zlib";

/**
 * Tabela de decodificação Windows-1252 para bytes 0x80-0x9F comuns em PDFs
 */
const WIN1252_MAP = {
  0x80: "\u20AC", 0x82: "\u201A", 0x83: "\u0192", 0x84: "\u201E",
  0x85: "\u2026", 0x86: "\u2020", 0x87: "\u2021", 0x88: "\u02C6",
  0x89: "\u2030", 0x8A: "\u0160", 0x8B: "\u2039", 0x8C: "\u0152",
  0x8E: "\u017D", 0x91: "\u2018", 0x92: "\u2019", 0x93: "\u201C",
  0x94: "\u201D", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014",
  0x98: "\u02DC", 0x99: "\u2122", 0x9A: "\u0161", 0x9B: "\u203A",
  0x9C: "\u0153", 0x9E: "\u017E", 0x9F: "\u0178"
};

function decodeByte(b) {
  if (b >= 0x80 && b <= 0x9f && WIN1252_MAP[b]) {
    return WIN1252_MAP[b];
  }
  return String.fromCharCode(b);
}

/**
 * Converte hex Unicode de destino CMap (ex: "0041" ou "00660069" ou "D83DDE00") em string JS
 */
function hexToUnicodeString(hexStr) {
  const clean = String(hexStr || "").replace(/[^0-9a-fA-F]/g, "");
  if (!clean) return "";
  if (clean.length === 2) {
    return decodeByte(parseInt(clean, 16));
  }
  const padded = clean.length % 4 === 0 ? clean : clean.padStart(Math.ceil(clean.length / 4) * 4, "0");
  let out = "";
  for (let i = 0; i + 3 < padded.length; i += 4) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
  }
  return out;
}

/**
 * Extrai tabela CMap (/ToUnicode) de um stream contendo beginbfchar / beginbfrange
 */
function parseToUnicodeCMap(cmapStream) {
  if (!cmapStream || (!cmapStream.includes("beginbfchar") && !cmapStream.includes("beginbfrange"))) {
    return null;
  }

  const map = new Map();
  let codeBytesLen = 0;
  let observedMaxHexWidth = 0;

  const codeSpaceSection = cmapStream.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (codeSpaceSection) {
    const csPairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let csm;
    while ((csm = csPairRe.exec(codeSpaceSection[1])) !== null) {
      const lenBytes = Math.max(1, Math.floor(csm[1].length / 2));
      if (lenBytes > codeBytesLen) codeBytesLen = lenBytes;
    }
  }

  const bfCharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = bfCharRegex.exec(cmapStream)) !== null) {
    const body = m[1];
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm;
    while ((pm = pairRe.exec(body)) !== null) {
      const srcHex = pm[1].toUpperCase();
      if (srcHex.length > observedMaxHexWidth) observedMaxHexWidth = srcHex.length;
      const dstStr = hexToUnicodeString(pm[2]);
      if (dstStr) map.set(srcHex, dstStr);
    }
  }

  const bfRangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfRangeRegex.exec(cmapStream)) !== null) {
    const body = m[1];
    const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([\s\S]*?)\])/g;
    let rm;
    while ((rm = rangeRe.exec(body)) !== null) {
      const startHex = rm[1].toUpperCase();
      const endHex = rm[2].toUpperCase();
      const hexWidth = startHex.length;
      if (hexWidth > observedMaxHexWidth) observedMaxHexWidth = hexWidth;
      const startCode = parseInt(startHex, 16);
      const endCode = parseInt(endHex, 16);
      if (isNaN(startCode) || isNaN(endCode) || endCode < startCode || endCode - startCode > 4096) continue;

      if (rm[3] !== undefined) {
        const baseDstHex = rm[3];
        if (baseDstHex.length <= 4) {
          let dstCode = parseInt(baseDstHex, 16);
          for (let c = startCode; c <= endCode; c++, dstCode++) {
            const key = c.toString(16).toUpperCase().padStart(hexWidth, "0");
            map.set(key, String.fromCodePoint(dstCode));
          }
        } else {
          const prefix = hexToUnicodeString(baseDstHex.slice(0, -4));
          let lastCode = parseInt(baseDstHex.slice(-4), 16);
          for (let c = startCode; c <= endCode; c++, lastCode++) {
            const key = c.toString(16).toUpperCase().padStart(hexWidth, "0");
            map.set(key, prefix + String.fromCharCode(lastCode));
          }
        }
      } else if (rm[4] !== undefined) {
        const items = [];
        const itemRe = /<([0-9a-fA-F]+)>/g;
        let im;
        while ((im = itemRe.exec(rm[4])) !== null) {
          items.push(hexToUnicodeString(im[1]));
        }
        for (let idx = 0; idx < items.length && startCode + idx <= endCode; idx++) {
          const key = (startCode + idx).toString(16).toUpperCase().padStart(hexWidth, "0");
          if (items[idx]) map.set(key, items[idx]);
        }
      }
    }
  }

  if (map.size === 0) return null;
  if (observedMaxHexWidth >= 4) {
    codeBytesLen = 2;
  } else if (!codeBytesLen) {
    codeBytesLen = Math.max(1, Math.floor(observedMaxHexWidth / 2)) || 2;
  }
  return { map, codeBytesLen };
}

/**
 * Estima a largura de avanço (em unidades de 1/1000 em) para fallback quando a fonte não expõe /W ou /Widths
 */
function estimateCharWidth1000(ch) {
  if (!ch) return 0;
  if (ch === " ") return 275;
  if ("ilIjtf.,:;|!'`()[]".includes(ch)) return 290;
  if ("r1-\\/\"".includes(ch)) return 360;
  if ("mwMW@%".includes(ch)) return 860;
  if (ch >= "A" && ch <= "Z") return 670;
  if (ch >= "0" && ch <= "9") return 550;
  return 530;
}

function estimateStringWidth1000(text = "") {
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    total += estimateCharWidth1000(text[i]);
  }
  return total;
}

/**
 * Extrai os bytes brutos de uma string literal PDF (tratando escapes octais e de barra invertida)
 */
function extractPdfLiteralBytes(rawStr) {
  const bytes = [];
  for (let i = 0; i < rawStr.length; i++) {
    const ch = rawStr[i];
    if (ch === "\\") {
      i++;
      if (i >= rawStr.length) break;
      const next = rawStr[i];
      if (next === "n") bytes.push(10);
      else if (next === "r") bytes.push(13);
      else if (next === "t") bytes.push(9);
      else if (next === "b") bytes.push(8);
      else if (next === "f") bytes.push(12);
      else if (next === "(" || next === ")" || next === "\\") bytes.push(next.charCodeAt(0));
      else if (/[0-7]/.test(next)) {
        let oct = next;
        if (i + 1 < rawStr.length && /[0-7]/.test(rawStr[i + 1])) {
          oct += rawStr[++i];
        }
        if (i + 1 < rawStr.length && /[0-7]/.test(rawStr[i + 1])) {
          oct += rawStr[++i];
        }
        bytes.push(parseInt(oct, 8));
      } else if (next === "\r" || next === "\n") {
        if (next === "\r" && i + 1 < rawStr.length && rawStr[i + 1] === "\n") i++;
      } else {
        bytes.push(next.charCodeAt(0));
      }
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  return bytes;
}

/**
 * Calcula a largura exata (em 1/1000 em) de uma sequência de bytes/CIDs usando a tabela de larguras da fonte
 */
function computeExactGlyphCodesWidth1000(codes, widthInfo) {
  if (!widthInfo || !Array.isArray(codes) || codes.length === 0) return null;
  let total = 0;
  let matched = 0;
  if (widthInfo.type === "cid") {
    for (const cid of codes) {
      if (widthInfo.widths.has(cid)) {
        total += widthInfo.widths.get(cid);
        matched++;
      } else {
        total += widthInfo.dw;
      }
    }
    return matched > 0 ? total : null;
  }
  if (widthInfo.type === "simple") {
    for (const code of codes) {
      const idx = code - widthInfo.firstChar;
      if (idx >= 0 && idx < widthInfo.widths.length) {
        total += widthInfo.widths[idx];
        matched++;
      } else {
        total += widthInfo.defaultWidth;
      }
    }
    return matched > 0 ? total : null;
  }
  return null;
}

/**
 * Decodifica uma string literal PDF com suporte a escapes, CMap opcional, UTF-16BE, UTF-8 e Windows-1252,
 * retornando texto e os códigos de glifo para cálculo preciso de largura.
 */
function decodePdfLiteralDetailed(rawStr, activeCMap = null, fallbackCMap = null, widthInfo = null) {
  const bytes = extractPdfLiteralBytes(rawStr);

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      out += String.fromCharCode(code);
    }
    return { text: out, width1000: estimateStringWidth1000(out), glyphCount: out.length, spaceCount: (out.match(/ /g) || []).length };
  }

  const tryCMap = (cmapObj) => {
    if (!cmapObj || !cmapObj.map || cmapObj.map.size === 0) return null;
    const step = cmapObj.codeBytesLen === 2 && bytes.length >= 2 && bytes.length % 2 === 0 ? 2 : 1;
    let cmapOut = "";
    let hits = 0;
    const codes = [];
    const totalGlyphs = Math.floor(bytes.length / step);
    for (let i = 0; i + step - 1 < bytes.length; i += step) {
      const codeVal = step === 2 ? ((bytes[i] << 8) | bytes[i + 1]) : bytes[i];
      codes.push(codeVal);
      const hexKey = codeVal.toString(16).toUpperCase().padStart(step * 2, "0");
      if (cmapObj.map.has(hexKey)) {
        cmapOut += cmapObj.map.get(hexKey);
        hits++;
      } else if (step === 1) {
        cmapOut += decodeByte(bytes[i]);
      }
    }
    if (totalGlyphs > 0 && hits / totalGlyphs >= 0.6) {
      const exactW = computeExactGlyphCodesWidth1000(codes, widthInfo);
      return {
        text: cmapOut,
        width1000: exactW !== null ? exactW : estimateStringWidth1000(cmapOut),
        glyphCount: codes.length,
        spaceCount: (cmapOut.match(/ /g) || []).length
      };
    }
    return null;
  };

  const fromActive = tryCMap(activeCMap);
  if (fromActive) return fromActive;

  // Só usa fallbackCMap em literal string se o stream parecer binário/CID (evita corromper ASCII puro de fonte simples)
  const looksPlainAscii = bytes.every(b => (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d || b >= 0xa0);
  if (!looksPlainAscii) {
    const fromFallback = tryCMap(fallbackCMap);
    if (fromFallback) return fromFallback;
  }

  let decoded = "";
  const buf = Buffer.from(bytes);
  try {
    const utf8Str = buf.toString("utf8");
    if (!utf8Str.includes("\ufffd") && /[\u0080-\uffff]/.test(utf8Str)) {
      decoded = utf8Str;
    }
  } catch {}

  if (!decoded) {
    for (const b of bytes) {
      decoded += decodeByte(b);
    }
  }

  const exactW = widthInfo?.type === "simple" ? computeExactGlyphCodesWidth1000(bytes, widthInfo) : null;
  return {
    text: decoded,
    width1000: exactW !== null ? exactW : estimateStringWidth1000(decoded),
    glyphCount: bytes.length,
    spaceCount: (decoded.match(/ /g) || []).length
  };
}

function decodePdfLiteralString(rawStr, activeCMap = null) {
  return decodePdfLiteralDetailed(rawStr, activeCMap).text;
}

/**
 * Decodifica uma string hexadecimal PDF (<48656c6c6f> ou CIDFont <00120034> via /ToUnicode CMap),
 * retornando texto e largura exata em 1/1000 em.
 */
function decodePdfHexDetailed(hex, activeCMap = null, fallbackCMap = null, widthInfo = null) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (!clean) return { text: "", width1000: 0, glyphCount: 0, spaceCount: 0 };

  const tryDecodeWithCMap = (cmapObj) => {
    if (!cmapObj || !cmapObj.map || cmapObj.map.size === 0) return null;
    const hexStep = cmapObj.codeBytesLen === 1 ? 2 : 4;
    if (clean.length < hexStep) return null;
    let out = "";
    let hits = 0;
    let count = 0;
    const codes = [];
    for (let i = 0; i < clean.length; i += hexStep) {
      const chunk = clean.slice(i, i + hexStep).padEnd(hexStep, "0");
      const codeVal = parseInt(chunk, 16);
      codes.push(codeVal);
      count++;
      if (cmapObj.map.has(chunk)) {
        out += cmapObj.map.get(chunk);
        hits++;
      } else if (hexStep === 4 && chunk === "0020") {
        out += " ";
        hits++;
      } else if (hexStep === 2) {
        out += decodeByte(codeVal);
      }
    }
    if (count > 0 && hits / count >= 0.5) {
      const exactW = computeExactGlyphCodesWidth1000(codes, widthInfo);
      return {
        text: out,
        width1000: exactW !== null ? exactW : estimateStringWidth1000(out),
        glyphCount: codes.length,
        spaceCount: (out.match(/ /g) || []).length
      };
    }
    return null;
  };

  const fromActive = tryDecodeWithCMap(activeCMap);
  if (fromActive !== null) return fromActive;

  const fromFallback = tryDecodeWithCMap(fallbackCMap);
  if (fromFallback !== null) return fromFallback;

  const bytes = [];
  for (let i = 0; i < clean.length; i += 2) {
    const pair = clean.slice(i, i + 2);
    bytes.push(parseInt(pair.length === 1 ? pair + "0" : pair, 16));
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      out += String.fromCharCode(code);
    }
    return { text: out, width1000: estimateStringWidth1000(out), glyphCount: out.length, spaceCount: (out.match(/ /g) || []).length };
  }

  // CIDFont UTF-16BE sem BOM (ex: <00410042> -> "AB")
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    let zeroHighCount = 0;
    const pairs = bytes.length / 2;
    const codes = [];
    for (let i = 0; i < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      codes.push(code);
      if (bytes[i] === 0x00 && bytes[i + 1] >= 0x20) zeroHighCount++;
    }
    if (zeroHighCount / pairs >= 0.6) {
      let out = "";
      for (const code of codes) {
        if (code >= 0x20 || code === 0x09 || code === 0x0a) {
          out += String.fromCharCode(code);
        }
      }
      const exactW = computeExactGlyphCodesWidth1000(codes, widthInfo);
      return {
        text: out,
        width1000: exactW !== null ? exactW : estimateStringWidth1000(out),
        glyphCount: codes.length,
        spaceCount: (out.match(/ /g) || []).length
      };
    }
  }

  let decoded = "";
  const buf = Buffer.from(bytes);
  try {
    const utf8Str = buf.toString("utf8");
    if (!utf8Str.includes("\ufffd") && /[\u0080-\uffff]/.test(utf8Str)) {
      decoded = utf8Str;
    }
  } catch {}

  if (!decoded) {
    for (const b of bytes) {
      decoded += decodeByte(b);
    }
  }
  const exactW = widthInfo?.type === "simple" ? computeExactGlyphCodesWidth1000(bytes, widthInfo) : null;
  return {
    text: decoded,
    width1000: exactW !== null ? exactW : estimateStringWidth1000(decoded),
    glyphCount: bytes.length,
    spaceCount: (decoded.match(/ /g) || []).length
  };
}

function decodePdfHexString(hex, activeCMap = null, fallbackCMap = null) {
  return decodePdfHexDetailed(hex, activeCMap, fallbackCMap).text;
}

/**
 * Multiplica duas matrizes afins 2D de PDF [a, b, c, d, e, f]: result = m1 * m2
 * (No PDF, vetores linha [x y 1] multiplicam primeiro por m1 e depois por m2)
 */
function multiplyPdfMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5]
  ];
}

function transformPoint(mat, x, y) {
  return {
    x: x * mat[0] + y * mat[2] + mat[4],
    y: x * mat[1] + y * mat[3] + mat[5]
  };
}

/**
 * Extrai texto contido em um Content Stream PDF em passagem única (sem regex BT/ET frágil),
 * preservando fonte ativa e coordenadas de página (CTM + Tm/Td) através de blocos BT...ET
 * e usando larguras reais de glifos (/W e /Widths) para distinguir letras adjacentes de espaços reais.
 */
function parsePdfContentStream(streamText, fontCMaps = new Map(), globalCMap = null, fontWidths = new Map()) {
  if (!streamText || typeof streamText !== "string") return "";

  if (streamText.length > 25000000) {
    streamText = streamText.slice(0, 25000000);
  }
  if (
    !streamText.includes("Tj") &&
    !streamText.includes("TJ") &&
    !streamText.includes("T*") &&
    !streamText.includes("Td") &&
    !streamText.includes("TD") &&
    !streamText.includes("Tm") &&
    !streamText.includes("'") &&
    !streamText.includes('"')
  ) {
    return "";
  }

  const lines = [];
  let currentLine = "";

  // Estado gráfico e de texto persistente conforme ISO 32000-1
  const gsStack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let activeFontName = null;
  let fontSize = 10;
  let charSpaceTc = 0;
  let wordSpaceTw = 0;
  let horizScaleTz = 100;
  let leadingTL = 0;

  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let hasExplicitPosition = false;

  // Rastreamento geométrico da última emissão de texto em coordenadas de página
  let lastPageY = null;
  let lastEndPageX = null;
  let lastStartPageX = null;
  let lastEffFontSize = 10;
  let pendingNewlineFromOperator = false;

  const flushLine = () => {
    if (currentLine.trim()) {
      lines.push(currentLine.replace(/[ \t]+/g, " ").trim());
    }
    currentLine = "";
    lastPageY = null;
    lastEndPageX = null;
    lastStartPageX = null;
    pendingNewlineFromOperator = false;
  };

  const ensureSpace = () => {
    if (currentLine && !currentLine.endsWith(" ")) {
      currentLine += " ";
    }
  };

  const getActiveCMap = () => (activeFontName && fontCMaps.get(activeFontName)) || null;
  const getActiveWidthInfo = () => (activeFontName && fontWidths.get(activeFontName)) || null;

  const getTotalMatrix = () => multiplyPdfMatrix(tm, ctm);

  const getEffectiveFontSize = (totalMat) => {
    const scaleX = Math.hypot(totalMat[0], totalMat[1]);
    const scaleY = Math.hypot(totalMat[2], totalMat[3]);
    const scale = scaleY > 0.001 ? scaleY : (scaleX > 0.001 ? scaleX : 1);
    const eff = Math.abs(fontSize || 10) * scale;
    return eff > 0.5 && eff < 500 ? eff : 10;
  };

  const emitDecodedRun = (decoded) => {
    if (!decoded || !decoded.text) return;
    const text = decoded.text;
    const totalMat = getTotalMatrix();
    const startPt = transformPoint(totalMat, 0, 0);
    const effSize = getEffectiveFontSize(totalMat);

    // Calcula avanço no espaço de texto (text space)
    const tzFactor = (horizScaleTz || 100) / 100;
    const textAdvance =
      ((decoded.width1000 / 1000) * Math.abs(fontSize || 10) +
        decoded.glyphCount * charSpaceTc +
        decoded.spaceCount * wordSpaceTw) *
      tzFactor;

    const endPt = transformPoint(totalMat, textAdvance, 0);

    if (pendingNewlineFromOperator && !hasExplicitPosition) {
      flushLine();
    } else if (lastPageY !== null && hasExplicitPosition) {
      const dy = Math.abs(startPt.y - lastPageY);
      const lineTol = Math.max(2.5, Math.min(effSize, lastEffFontSize) * 0.45);
      if (dy > lineTol) {
        flushLine();
      } else {
        const gap = startPt.x - lastEndPageX;
        const refSize = Math.min(effSize, lastEffFontSize);
        if (lastStartPageX !== null && startPt.x < lastStartPageX - refSize * 2.0) {
          // Salto grande para a esquerda na mesma linha Y (ex: coluna direita desenhada antes da coluna esquerda)
          flushLine();
        } else if (gap > Math.max(refSize * 0.22, 1.5)) {
          // Lacuna visual real maior que ~22% da altura da fonte -> espaço entre palavras/colunas
          if (!text.startsWith(" ")) {
            ensureSpace();
          }
        }
      }
    }

    currentLine += text;
    pendingNewlineFromOperator = false;

    // Atualiza Tm com o avanço do texto emitido
    tm = multiplyPdfMatrix([1, 0, 0, 1, textAdvance, 0], tm);

    if (hasExplicitPosition) {
      if (lastPageY === null) {
        lastPageY = startPt.y;
        lastStartPageX = startPt.x;
      }
      lastEndPageX = Math.max(endPt.x, startPt.x);
      lastEffFontSize = effSize;
    }
  };

  const applyTd = (tx, ty) => {
    const prevTotal = getTotalMatrix();
    const prevY = transformPoint(prevTotal, 0, 0).y;
    tlm = multiplyPdfMatrix([1, 0, 0, 1, tx, ty], tlm);
    tm = [...tlm];
    hasExplicitPosition = true;
    const newTotal = getTotalMatrix();
    const newY = transformPoint(newTotal, 0, 0).y;
    const effSize = getEffectiveFontSize(newTotal);
    if (Math.abs(newY - prevY) > Math.max(2.5, effSize * 0.45)) {
      pendingNewlineFromOperator = true;
    }
  };

  const len = streamText.length;
  let i = 0;
  let numQueue = [];
  let lastName = null;

  const isDelimiter = (c) => c <= 32 || "()<>[]{}/%".includes(String.fromCharCode(c));

  while (i < len) {
    while (i < len && streamText.charCodeAt(i) <= 32) i++;
    if (i >= len) break;

    const ch = streamText[i];

    // Comentário PDF: % até fim de linha
    if (ch === "%") {
      while (i < len && streamText[i] !== "\n" && streamText[i] !== "\r") i++;
      continue;
    }

    // Nome PDF: /F4, /G3, etc.
    if (ch === "/") {
      i++;
      const nStart = i;
      while (i < len && !isDelimiter(streamText.charCodeAt(i))) i++;
      lastName = streamText.slice(nStart, i);
      numQueue = [];
      continue;
    }

    // Número (incluindo notação científica rara ou sinal +/-)
    if (
      (ch >= "0" && ch <= "9") ||
      ((ch === "-" || ch === "+" || ch === ".") &&
        i + 1 < len &&
        ((streamText[i + 1] >= "0" && streamText[i + 1] <= "9") || streamText[i + 1] === "."))
    ) {
      const nStart = i;
      i++;
      while (
        i < len &&
        ((streamText[i] >= "0" && streamText[i] <= "9") || streamText[i] === ".")
      ) {
        i++;
      }
      const parsedNum = parseFloat(streamText.slice(nStart, i));
      if (!isNaN(parsedNum)) {
        numQueue.push(parsedNum);
        if (numQueue.length > 8) numQueue.shift();
      }
      continue;
    }

    // String literal (...)
    if (ch === "(") {
      i++;
      const start = i;
      let depth = 1;
      while (i < len && depth > 0) {
        const c = streamText[i];
        if (c === "\\") {
          i += 2;
        } else if (c === "(") {
          depth++;
          i++;
        } else if (c === ")") {
          depth--;
          i++;
        } else {
          i++;
        }
      }
      const strContent = streamText.slice(start, depth === 0 ? i - 1 : i);
      while (i < len && streamText.charCodeAt(i) <= 32) i++;

      if (streamText.startsWith("Tj", i) && (i + 2 >= len || isDelimiter(streamText.charCodeAt(i + 2)))) {
        emitDecodedRun(decodePdfLiteralDetailed(strContent, getActiveCMap(), globalCMap, getActiveWidthInfo()));
        i += 2;
        numQueue = [];
      } else if (streamText[i] === "'" || streamText[i] === '"') {
        const op = streamText[i];
        if (op === '"' && numQueue.length >= 2) {
          wordSpaceTw = numQueue[numQueue.length - 2];
          charSpaceTc = numQueue[numQueue.length - 1];
        }
        applyTd(0, -(leadingTL || Math.abs(fontSize || 10)));
        flushLine();
        emitDecodedRun(decodePdfLiteralDetailed(strContent, getActiveCMap(), globalCMap, getActiveWidthInfo()));
        i++;
        numQueue = [];
      }
      continue;
    }

    // Dicionário <<...>> ou String hexadecimal <...>
    if (ch === "<") {
      if (i + 1 < len && streamText[i + 1] === "<") {
        i += 2;
        numQueue = [];
        continue;
      }
      i++;
      const closeIdx = streamText.indexOf(">", i);
      if (closeIdx === -1) break;
      const hexContent = streamText.slice(i, closeIdx);
      i = closeIdx + 1;
      while (i < len && streamText.charCodeAt(i) <= 32) i++;

      if (streamText.startsWith("Tj", i) && (i + 2 >= len || isDelimiter(streamText.charCodeAt(i + 2)))) {
        emitDecodedRun(decodePdfHexDetailed(hexContent, getActiveCMap(), globalCMap, getActiveWidthInfo()));
        i += 2;
        numQueue = [];
      } else if (streamText[i] === "'" || streamText[i] === '"') {
        const op = streamText[i];
        if (op === '"' && numQueue.length >= 2) {
          wordSpaceTw = numQueue[numQueue.length - 2];
          charSpaceTc = numQueue[numQueue.length - 1];
        }
        applyTd(0, -(leadingTL || Math.abs(fontSize || 10)));
        flushLine();
        emitDecodedRun(decodePdfHexDetailed(hexContent, getActiveCMap(), globalCMap, getActiveWidthInfo()));
        i++;
        numQueue = [];
      }
      continue;
    }

    // Fechamento de dicionário >>
    if (ch === ">" && i + 1 < len && streamText[i + 1] === ">") {
      i += 2;
      continue;
    }

    // Array [...] (ex: [...] TJ)
    if (ch === "[") {
      i++;
      const arrStart = i;
      let closeIdx = -1;
      let j = i;
      while (j < len) {
        const ac = streamText[j];
        if (ac === "\\") {
          j += 2;
        } else if (ac === "(") {
          j++;
          let sDepth = 1;
          while (j < len && sDepth > 0) {
            if (streamText[j] === "\\") j += 2;
            else if (streamText[j] === "(") { sDepth++; j++; }
            else if (streamText[j] === ")") { sDepth--; j++; }
            else j++;
          }
        } else if (ac === "<") {
          const hClose = streamText.indexOf(">", j + 1);
          j = hClose === -1 ? len : hClose + 1;
        } else if (ac === "]") {
          closeIdx = j;
          break;
        } else {
          j++;
        }
      }

      if (closeIdx === -1) break;
      const arrayContent = streamText.slice(arrStart, closeIdx);
      i = closeIdx + 1;
      while (i < len && streamText.charCodeAt(i) <= 32) i++;

      if (streamText.startsWith("TJ", i) && (i + 2 >= len || isDelimiter(streamText.charCodeAt(i + 2)))) {
        i += 2;
        const activeCMap = getActiveCMap();
        const widthInfo = getActiveWidthInfo();
        const tzFactor = (horizScaleTz || 100) / 100;
        let k = 0;
        const aLen = arrayContent.length;
        while (k < aLen) {
          while (k < aLen && arrayContent.charCodeAt(k) <= 32) k++;
          if (k >= aLen) break;

          const kc = arrayContent[k];
          if (kc === "(") {
            k++;
            const sStart = k;
            let sDepth = 1;
            while (k < aLen && sDepth > 0) {
              if (arrayContent[k] === "\\") k += 2;
              else if (arrayContent[k] === "(") { sDepth++; k++; }
              else if (arrayContent[k] === ")") { sDepth--; k++; }
              else k++;
            }
            const itemStr = arrayContent.slice(sStart, sDepth === 0 ? k - 1 : k);
            emitDecodedRun(decodePdfLiteralDetailed(itemStr, activeCMap, globalCMap, widthInfo));
          } else if (kc === "<") {
            k++;
            let hEnd = arrayContent.indexOf(">", k);
            if (hEnd === -1) hEnd = aLen;
            const itemHex = arrayContent.slice(k, hEnd);
            emitDecodedRun(decodePdfHexDetailed(itemHex, activeCMap, globalCMap, widthInfo));
            k = hEnd + 1;
          } else if (
            (kc >= "0" && kc <= "9") ||
            kc === "-" ||
            kc === "+" ||
            kc === "."
          ) {
            const nStart = k;
            k++;
            while (
              k < aLen &&
              ((arrayContent[k] >= "0" && arrayContent[k] <= "9") || arrayContent[k] === ".")
            ) {
              k++;
            }
            const num = parseFloat(arrayContent.slice(nStart, k));
            if (!isNaN(num)) {
              const adjAdvance = (-num / 1000) * Math.abs(fontSize || 10) * tzFactor;
              tm = multiplyPdfMatrix([1, 0, 0, 1, adjAdvance, 0], tm);
              if (num <= -180) {
                ensureSpace();
                if (hasExplicitPosition) {
                  const ptAfter = transformPoint(getTotalMatrix(), 0, 0);
                  lastEndPageX = Math.max(lastEndPageX ?? ptAfter.x, ptAfter.x);
                }
              }
            }
          } else {
            k++;
          }
        }
        numQueue = [];
      }
      continue;
    }

    // Operadores PDF (palavras alfabéticas ou com * / ')
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "'" || ch === '"') {
      const opStart = i;
      i++;
      while (i < len && !isDelimiter(streamText.charCodeAt(i))) i++;
      const op = streamText.slice(opStart, i);

      if (op === "q") {
        gsStack.push({
          ctm: [...ctm],
          activeFontName,
          fontSize,
          charSpaceTc,
          wordSpaceTw,
          horizScaleTz,
          leadingTL
        });
      } else if (op === "Q") {
        const prev = gsStack.pop();
        if (prev) {
          ctm = prev.ctm;
          activeFontName = prev.activeFontName;
          fontSize = prev.fontSize;
          charSpaceTc = prev.charSpaceTc;
          wordSpaceTw = prev.wordSpaceTw;
          horizScaleTz = prev.horizScaleTz;
          leadingTL = prev.leadingTL;
        }
      } else if (op === "cm" && numQueue.length >= 6) {
        const m = numQueue.slice(-6);
        ctm = multiplyPdfMatrix(m, ctm);
      } else if (op === "BT") {
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
      } else if (op === "ET") {
        // Não chama flushLine() cegamente: blocos BT...ET consecutivos na mesma linha Y (Chromium/Skia)
        // são reagrupados automaticamente pela checagem geométrica em emitDecodedRun!
      } else if (op === "Tf") {
        if (lastName) activeFontName = lastName;
        if (numQueue.length >= 1 && numQueue[numQueue.length - 1] !== 0) {
          fontSize = Math.abs(numQueue[numQueue.length - 1]);
        }
      } else if (op === "Tc" && numQueue.length >= 1) {
        charSpaceTc = numQueue[numQueue.length - 1];
      } else if (op === "Tw" && numQueue.length >= 1) {
        wordSpaceTw = numQueue[numQueue.length - 1];
      } else if (op === "Tz" && numQueue.length >= 1) {
        horizScaleTz = numQueue[numQueue.length - 1] || 100;
      } else if (op === "TL" && numQueue.length >= 1) {
        leadingTL = numQueue[numQueue.length - 1];
      } else if (op === "Tm" && numQueue.length >= 6) {
        const m = numQueue.slice(-6);
        tm = [...m];
        tlm = [...m];
        hasExplicitPosition = true;
      } else if (op === "Td" && numQueue.length >= 2) {
        const tx = numQueue[numQueue.length - 2];
        const ty = numQueue[numQueue.length - 1];
        applyTd(tx, ty);
      } else if (op === "TD" && numQueue.length >= 2) {
        const tx = numQueue[numQueue.length - 2];
        const ty = numQueue[numQueue.length - 1];
        leadingTL = -ty;
        applyTd(tx, ty);
      } else if (op === "T*") {
        if (leadingTL !== 0) {
          applyTd(0, -leadingTL);
        } else {
          flushLine();
        }
      }
      numQueue = [];
      continue;
    }

    i++;
  }

  flushLine();
  return lines.join("\n");
}

/**
 * Localiza e extrai todos os objetos e streams binários contidos no PDF (incluindo /ObjStm)
 */
function extractPdfObjectsAndStreams(pdfBuffer) {
  const decompressedStreams = [];
  const objById = new Map();
  const rawPdfLatin1 = pdfBuffer.toString("latin1");

  // Indexa cabeçalhos de objetos indiretos "N G obj" para resolver referências /ToUnicode, /Font e /W
  const objRegex = /(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g;
  const objOffsets = [];
  let om;
  while ((om = objRegex.exec(rawPdfLatin1)) !== null) {
    objOffsets.push({ id: Number(om[1]), start: om.index });
  }

  const streamToken = Buffer.from("stream");
  const endStreamToken = Buffer.from("endstream");

  let offset = 0;
  while (offset < pdfBuffer.length) {
    const streamPos = pdfBuffer.indexOf(streamToken, offset);
    if (streamPos === -1) break;

    // Evita falso positivo dentro da palavra "endstream"
    if (streamPos >= 3 && pdfBuffer.subarray(streamPos - 3, streamPos).toString("latin1") === "end") {
      offset = streamPos + streamToken.length;
      continue;
    }

    // Descobre qual objeto indireto contém este stream e lê seu dicionário << ... >>
    let ownerId = null;
    let dictHeader = "";
    const dictSearchStart = Math.max(0, streamPos - 2048);
    const headerSlice = rawPdfLatin1.slice(dictSearchStart, streamPos);
    const lastObjInSlice = [...headerSlice.matchAll(/(\d+)\s+\d+\s+obj\b/g)].pop();
    if (lastObjInSlice) {
      ownerId = Number(lastObjInSlice[1]);
      dictHeader = headerSlice.slice(lastObjInSlice.index);
    } else {
      dictHeader = headerSlice;
    }

    let dataStart = streamPos + streamToken.length;
    if (pdfBuffer[dataStart] === 0x0d && pdfBuffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (pdfBuffer[dataStart] === 0x0a || pdfBuffer[dataStart] === 0x0d) {
      dataStart += 1;
    }

    const endPos = pdfBuffer.indexOf(endStreamToken, dataStart);
    if (endPos === -1) break;

    let dataEnd = endPos;
    if (dataEnd > dataStart && pdfBuffer[dataEnd - 1] === 0x0a) dataEnd--;
    if (dataEnd > dataStart && pdfBuffer[dataEnd - 1] === 0x0d) dataEnd--;

    const streamData = pdfBuffer.subarray(dataStart, dataEnd);

    let decomp = null;
    try {
      decomp = zlib.inflateSync(streamData);
    } catch {
      try {
        decomp = zlib.inflateRawSync(streamData);
      } catch {
        try {
          decomp = zlib.unzipSync(streamData);
        } catch {
          decomp = streamData;
        }
      }
    }

    if (decomp && decomp.length > 0) {
      const contentStr = decomp.toString("latin1");
      decompressedStreams.push({ ownerId, dictHeader, contentStr });
      if (ownerId !== null) {
        objById.set(ownerId, { dict: dictHeader, stream: contentStr });
      }

      // Desempacota PDF 1.5+ Object Streams (/Type /ObjStm) para capturar dicionários de Fontes/Páginas/Widths
      if (/\/Type\s*\/ObjStm\b/.test(dictHeader)) {
        const nMatch = dictHeader.match(/\/N\s+(\d+)/);
        const firstMatch = dictHeader.match(/\/First\s+(\d+)/);
        if (nMatch && firstMatch) {
          const nObjs = parseInt(nMatch[1], 10);
          const firstOffset = parseInt(firstMatch[1], 10);
          if (nObjs > 0 && nObjs <= 5000 && firstOffset > 0 && firstOffset < contentStr.length) {
            const indexPart = contentStr.slice(0, firstOffset).trim().split(/\s+/);
            const bodyPart = contentStr.slice(firstOffset);
            const pairs = [];
            for (let p = 0; p + 1 < indexPart.length && pairs.length < nObjs; p += 2) {
              const oid = parseInt(indexPart[p], 10);
              const relOff = parseInt(indexPart[p + 1], 10);
              if (!isNaN(oid) && !isNaN(relOff)) pairs.push({ oid, relOff });
            }
            for (let idx = 0; idx < pairs.length; idx++) {
              const startOff = pairs[idx].relOff;
              const endOff = idx + 1 < pairs.length ? pairs[idx + 1].relOff : bodyPart.length;
              if (startOff >= 0 && startOff < bodyPart.length && endOff > startOff) {
                const subDict = bodyPart.slice(startOff, endOff);
                if (!objById.has(pairs[idx].oid)) {
                  objById.set(pairs[idx].oid, { dict: subDict, stream: "" });
                }
              }
            }
          }
        }
      }
    }

    offset = endPos + endStreamToken.length;
  }

  // Registra também objetos sem stream (dicionários de Fontes, CIDFonts /W e Resources — até 64KB para não truncar /W)
  for (let idx = 0; idx < objOffsets.length; idx++) {
    const cur = objOffsets[idx];
    if (objById.has(cur.id)) continue;
    const nextStart = idx + 1 < objOffsets.length ? objOffsets[idx + 1].start : Math.min(rawPdfLatin1.length, cur.start + 65536);
    const slice = rawPdfLatin1.slice(cur.start, Math.min(nextStart, cur.start + 65536));
    objById.set(cur.id, { dict: slice, stream: "" });
  }

  return { decompressedStreams, objById };
}

/**
 * Extrai o conteúdo balanceado de um array PDF [...] a partir de um índice onde str[startIdx] === '['
 */
function extractBalancedBracketContent(str, startIdx) {
  if (!str || startIdx < 0 || str[startIdx] !== "[") return "";
  let depth = 0;
  for (let i = startIdx; i < str.length; i++) {
    if (str[i] === "[") depth++;
    else if (str[i] === "]") {
      depth--;
      if (depth === 0) {
        return str.slice(startIdx + 1, i);
      }
    }
  }
  return str.slice(startIdx + 1);
}

/**
 * Extrai o conteúdo balanceado de um dicionário PDF <<...>> a partir de um índice onde str.slice(startIdx, startIdx+2) === '<<'
 */
function extractBalancedDictContent(str, startIdx) {
  if (!str || startIdx < 0 || str.slice(startIdx, startIdx + 2) !== "<<") return "";
  let depth = 0;
  for (let i = startIdx; i < str.length - 1; i++) {
    if (str[i] === "<" && str[i + 1] === "<") {
      depth++;
      i++;
    } else if (str[i] === ">" && str[i + 1] === ">") {
      depth--;
      if (depth === 0) {
        return str.slice(startIdx + 2, i);
      }
      i++;
    }
  }
  return str.slice(startIdx + 2);
}

/**
 * Faz parse do array /W de CIDFonts (ISO 32000-1 §9.7.4.3):
 * - c [ w1 w2 ... wn ]
 * - cFirst cLast w
 */
function parseCidWidthsArray(wContent = "") {
  const widths = new Map();
  if (!wContent) return widths;
  const len = wContent.length;
  let i = 0;

  const readNumber = () => {
    while (i < len && wContent.charCodeAt(i) <= 32) i++;
    const s = i;
    if (i < len && (wContent[i] === "-" || wContent[i] === "+" || wContent[i] === "." || (wContent[i] >= "0" && wContent[i] <= "9"))) {
      i++;
      while (i < len && ((wContent[i] >= "0" && wContent[i] <= "9") || wContent[i] === ".")) i++;
      const n = parseFloat(wContent.slice(s, i));
      return isNaN(n) ? null : n;
    }
    return null;
  };

  while (i < len) {
    while (i < len && wContent.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    const cStart = readNumber();
    if (cStart === null) {
      i++;
      continue;
    }
    while (i < len && wContent.charCodeAt(i) <= 32) i++;
    if (i < len && wContent[i] === "[") {
      const inner = extractBalancedBracketContent(wContent, i);
      i += inner.length + 2;
      const nums = inner.match(/[+-]?\d+(?:\.\d+)?/g) || [];
      for (let k = 0; k < nums.length; k++) {
        widths.set(Math.trunc(cStart) + k, parseFloat(nums[k]));
      }
    } else {
      const cEnd = readNumber();
      const wVal = readNumber();
      if (cEnd !== null && wVal !== null && cEnd >= cStart && cEnd - cStart <= 16384) {
        for (let cid = Math.trunc(cStart); cid <= Math.trunc(cEnd); cid++) {
          widths.set(cid, wVal);
        }
      }
    }
  }
  return widths;
}

/**
 * Constrói o registro de CMaps /ToUnicode e tabelas de larguras (/W e /Widths) por objeto de fonte,
 * com suporte a dicionários /Resources e /Font indiretos e isolamento por página/stream.
 */
function buildFontRegistry(decompressedStreams, objById) {
  const cmapByObjId = new Map();
  const mergedMap = new Map();
  let mergedBytesLen = 2;

  for (const s of decompressedStreams) {
    const parsedCMap = parseToUnicodeCMap(s.contentStr);
    if (parsedCMap) {
      if (s.ownerId !== null) {
        cmapByObjId.set(s.ownerId, parsedCMap);
      }
      mergedBytesLen = parsedCMap.codeBytesLen;
      for (const [k, v] of parsedCMap.map.entries()) {
        if (!mergedMap.has(k)) mergedMap.set(k, v);
      }
    }
  }

  // 1. Vincula objeto de Fonte -> CMap (/ToUnicode) e Larguras (/W ou /Widths)
  const fontObjToCMap = new Map();
  const fontObjToWidths = new Map();

  for (const [oid, objData] of objById.entries()) {
    const dict = objData.dict || "";
    const tuMatch = dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (tuMatch) {
      const cmapObjId = Number(tuMatch[1]);
      if (cmapByObjId.has(cmapObjId)) {
        fontObjToCMap.set(oid, cmapByObjId.get(cmapObjId));
      }
    }

    // CIDFont (Type0 -> DescendantFonts -> /W + /DW, suporta array inline ou referência indireta)
    let descObjId = null;
    const descMatch = dict.match(/\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/);
    if (descMatch) {
      descObjId = Number(descMatch[1]);
    } else {
      const descArrRef = dict.match(/\/DescendantFonts\s+(\d+)\s+\d+\s+R/);
      if (descArrRef) {
        const arrObj = objById.get(Number(descArrRef[1]));
        const innerRef = (arrObj?.dict || "").match(/(\d+)\s+\d+\s+R/);
        if (innerRef) descObjId = Number(innerRef[1]);
      }
    }
    if (descObjId !== null) {
      const descObj = objById.get(descObjId);
      const descDict = descObj?.dict || "";
      if (descDict) {
        const dwMatch = descDict.match(/\/DW\s+([+-]?\d+(?:\.\d+)?)/);
        const dw = dwMatch ? parseFloat(dwMatch[1]) : 1000;
        let wArrayContent = "";
        const wRefMatch = descDict.match(/\/W\s+(\d+)\s+\d+\s+R/);
        if (wRefMatch) {
          const wObj = objById.get(Number(wRefMatch[1]));
          const wIdx = (wObj?.dict || "").indexOf("[");
          if (wIdx !== -1) wArrayContent = extractBalancedBracketContent(wObj.dict, wIdx);
        } else {
          const wInlineMatch = descDict.match(/\/W\s*\[/);
          if (wInlineMatch) {
            const bracketIdx = wInlineMatch.index + wInlineMatch[0].length - 1;
            wArrayContent = extractBalancedBracketContent(descDict, bracketIdx);
          }
        }
        const widthsMap = parseCidWidthsArray(wArrayContent);
        if (widthsMap.size > 0) {
          fontObjToWidths.set(oid, { type: "cid", dw, widths: widthsMap });
        }
      }
    } else if (/\/Widths\b/.test(dict)) {
      // Simple Font (Type1 / TrueType -> /FirstChar + /Widths)
      const fcMatch = dict.match(/\/FirstChar\s+(\d+)/);
      const firstChar = fcMatch ? parseInt(fcMatch[1], 10) : 0;
      let widthsStr = "";
      const widthsRefMatch = dict.match(/\/Widths\s+(\d+)\s+\d+\s+R/);
      if (widthsRefMatch) {
        const wObj = objById.get(Number(widthsRefMatch[1]));
        const bIdx = (wObj?.dict || "").indexOf("[");
        if (bIdx !== -1) widthsStr = extractBalancedBracketContent(wObj.dict, bIdx);
      } else {
        const wInline = dict.match(/\/Widths\s*\[/);
        if (wInline) {
          widthsStr = extractBalancedBracketContent(dict, wInline.index + wInline[0].length - 1);
        }
      }
      if (widthsStr) {
        const nums = (widthsStr.match(/[+-]?\d+(?:\.\d+)?/g) || []).map(parseFloat);
        if (nums.length > 0) {
          fontObjToWidths.set(oid, { type: "simple", firstChar, widths: nums, defaultWidth: 500 });
        }
      }
    }
  }

  // Helper: extrai mapa { fontResName -> fontObjId } a partir de um dicionário /Resources (inline ou indireto)
  const extractFontMapFromResourcesDict = (resDictStr) => {
    const map = new Map();
    if (!resDictStr) return map;
    let fontDictBody = "";
    const fontRefMatch = resDictStr.match(/\/Font\s+(\d+)\s+\d+\s+R/);
    if (fontRefMatch) {
      const fObj = objById.get(Number(fontRefMatch[1]));
      const dStr = fObj?.dict || "";
      const dStart = dStr.indexOf("<<");
      fontDictBody = dStart !== -1 ? extractBalancedDictContent(dStr, dStart) : dStr;
    } else {
      const fontInlineMatch = resDictStr.match(/\/Font\s*<</);
      if (fontInlineMatch) {
        fontDictBody = extractBalancedDictContent(resDictStr, fontInlineMatch.index + fontInlineMatch[0].length - 2);
      }
    }
    if (!fontDictBody) return map;
    const refRe = /\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R/g;
    let rm;
    while ((rm = refRe.exec(fontDictBody)) !== null) {
      map.set(rm[1], Number(rm[2]));
    }
    return map;
  };

  // 2. Mapeamento global e por Content Stream (evita colisão se páginas diferentes reusarem /F1)
  const globalFontCMaps = new Map();
  const globalFontWidths = new Map();
  const streamFontCMaps = new Map();
  const streamFontWidths = new Map();

  for (const [oid, objData] of objById.entries()) {
    const dict = objData.dict || "";
    if (!dict.includes("/Resources") && !dict.includes("/Font")) continue;

    let resDictStr = "";
    const resRefMatch = dict.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
    if (resRefMatch) {
      resDictStr = objById.get(Number(resRefMatch[1]))?.dict || "";
    } else {
      const resInlineMatch = dict.match(/\/Resources\s*<</);
      if (resInlineMatch) {
        resDictStr = extractBalancedDictContent(dict, resInlineMatch.index + resInlineMatch[0].length - 2);
      } else if (dict.includes("/Font")) {
        resDictStr = dict;
      }
    }

    const fontNameMap = extractFontMapFromResourcesDict(resDictStr);
    if (fontNameMap.size === 0) continue;

    const localCMaps = new Map();
    const localWidths = new Map();
    for (const [fName, targetOid] of fontNameMap.entries()) {
      if (fontObjToCMap.has(targetOid)) {
        localCMaps.set(fName, fontObjToCMap.get(targetOid));
        if (!globalFontCMaps.has(fName)) globalFontCMaps.set(fName, fontObjToCMap.get(targetOid));
      }
      if (fontObjToWidths.has(targetOid)) {
        localWidths.set(fName, fontObjToWidths.get(targetOid));
        if (!globalFontWidths.has(fName)) globalFontWidths.set(fName, fontObjToWidths.get(targetOid));
      }
    }

    // Associa ao próprio stream se for Form XObject (/Subtype /Form)
    if (/\/Subtype\s*\/Form\b/.test(dict)) {
      streamFontCMaps.set(oid, localCMaps);
      streamFontWidths.set(oid, localWidths);
    }

    // Associa a todos os streams de /Contents desta página (/Contents N 0 R ou /Contents [ N1 0 R N2 0 R ])
    const contentsSingle = dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
    if (contentsSingle) {
      const cid = Number(contentsSingle[1]);
      streamFontCMaps.set(cid, localCMaps);
      streamFontWidths.set(cid, localWidths);
    } else {
      const contentsArr = dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
      if (contentsArr) {
        const cRefRe = /(\d+)\s+\d+\s+R/g;
        let cm;
        while ((cm = cRefRe.exec(contentsArr[1])) !== null) {
          const cid = Number(cm[1]);
          streamFontCMaps.set(cid, localCMaps);
          streamFontWidths.set(cid, localWidths);
        }
      }
    }
  }

  // Fallback para qualquer objeto solto que mapeie /FontName -> fontObjId sem /Resources pai explícito
  for (const [, objData] of objById.entries()) {
    const dict = objData.dict || "";
    if (!dict.includes("/F") && !dict.includes("/C")) continue;
    const refRe = /\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R/g;
    let rm;
    while ((rm = refRe.exec(dict)) !== null) {
      const fName = rm[1];
      const targetOid = Number(rm[2]);
      if (fontObjToCMap.has(targetOid) && !globalFontCMaps.has(fName)) {
        globalFontCMaps.set(fName, fontObjToCMap.get(targetOid));
      }
      if (fontObjToWidths.has(targetOid) && !globalFontWidths.has(fName)) {
        globalFontWidths.set(fName, fontObjToWidths.get(targetOid));
      }
    }
  }

  const globalCMap = mergedMap.size > 0 ? { map: mergedMap, codeBytesLen: mergedBytesLen } : null;
  return {
    globalFontCMaps,
    globalFontWidths,
    streamFontCMaps,
    streamFontWidths,
    globalCMap
  };
}

/**
 * Extrai todo o texto legível de TODAS as páginas de um Buffer ou string de arquivo PDF.
 *
 * @param {Buffer|Uint8Array|string} input - Conteúdo binário ou base64 do PDF
 * @returns {string} Texto completo extraído e normalizado de todas as páginas
 */
export function extractTextFromPdfBuffer(input) {
  if (!input) return "";

  let buf = null;
  if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (input instanceof Uint8Array) {
    buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("JVBER") || trimmed.startsWith("data:application/pdf;base64,")) {
      const clean = trimmed.replace(/^data:application\/pdf;base64,/, "");
      buf = Buffer.from(clean, "base64");
    } else {
      buf = Buffer.from(input, "latin1");
    }
  }

  if (!buf || buf.length < 10) return "";

  const textSections = [];
  const { decompressedStreams, objById } = extractPdfObjectsAndStreams(buf);
  const {
    globalFontCMaps,
    globalFontWidths,
    streamFontCMaps,
    streamFontWidths,
    globalCMap
  } = buildFontRegistry(decompressedStreams, objById);

  // 1. Extração completa de todos os streams de todas as páginas (ignora streams que são apenas CMaps/FontFiles)
  for (const s of decompressedStreams) {
    if (
      s.contentStr.includes("begincmap") ||
      /\/Subtype\s*\/(?:Image|Type1C|CIDFontType0C|OpenType)\b/.test(s.dictHeader) ||
      /\/Type\s*\/(?:XRef|ObjStm|Metadata)\b/.test(s.dictHeader)
    ) {
      continue;
    }
    const perStreamCMaps = s.ownerId !== null ? streamFontCMaps.get(s.ownerId) : null;
    const perStreamWidths = s.ownerId !== null ? streamFontWidths.get(s.ownerId) : null;
    const effectiveCMaps =
      perStreamCMaps && perStreamCMaps.size > 0
        ? new Map([...globalFontCMaps, ...perStreamCMaps])
        : globalFontCMaps;
    const effectiveWidths =
      perStreamWidths && perStreamWidths.size > 0
        ? new Map([...globalFontWidths, ...perStreamWidths])
        : globalFontWidths;

    const parsedText = parsePdfContentStream(s.contentStr, effectiveCMaps, globalCMap, effectiveWidths);
    if (parsedText && parsedText.trim()) {
      textSections.push(parsedText.trim());
    }
  }

  // 2. Fallback para textos fora de streams comprimidos
  const rawText = buf.toString("latin1");
  if (textSections.length === 0) {
    if (rawText.includes("Tj") || rawText.includes("TJ") || rawText.includes("T*")) {
      const rawParsed = parsePdfContentStream(rawText, globalFontCMaps, globalCMap, globalFontWidths);
      if (rawParsed && rawParsed.trim()) {
        textSections.push(rawParsed.trim());
      }
    }
  }

  const metaRegex = /\/([A-Z][a-zA-Z0-9]*)\s*(\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]+>)/g;
  let metaMatch;
  while ((metaMatch = metaRegex.exec(rawText)) !== null) {
    const key = metaMatch[1];
    const val = metaMatch[2];
    if (["Title", "Subject", "Author", "Keywords", "Creator"].includes(key)) {
      const dec = val.startsWith("(")
        ? decodePdfLiteralString(val.slice(1, -1))
        : decodePdfHexString(val.slice(1, -1));
      if (dec && dec.trim()) {
        textSections.push(`${key}: ${dec.trim()}`);
      }
    }
  }

  return textSections
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
