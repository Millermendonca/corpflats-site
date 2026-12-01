import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.PORT = "0";
process.env.DATABASE_URL = "";

const { httpServer, resolveSpaOpenGraphMetadata } = await import("../artifacts/api-server/demo-server.mjs");
const {
  OUTBOUND_PREVIEW_IMAGES,
  classifyOutboundPreviewUrl,
  resolveZapiOutboundPreview
} = await import("../artifacts/api-server/zapi-service.mjs");

try {
  if (!httpServer.listening) {
    await new Promise((resolve) => httpServer.once("listening", resolve));
  }
  const addr = httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  assert.ok(port > 0, "Servidor deve escutar em porta efêmera");

  // 1. OpenGraph Metadata para /status-flats e aliases (/ocupacao-flats, /mapa-status e com :token)
  for (const route of ["/status-flats", "/status-flats/tok123", "/ocupacao-flats", "/mapa-status"]) {
    const og = resolveSpaOpenGraphMetadata({ path: route, originalUrl: route, query: {} }, {});
    assert.match(og.title, /Status dos Flats/i, `Título OG inválido em ${route}`);
    assert.match(og.image, /\/previews\/v3\/status-flats-preview\.jpg/i, `Imagem OG inválida em ${route}`);
    assert.equal(og.imageWidth, "1200");
    assert.equal(og.imageHeight, "630");
  }

  // 2. HTML real servido pelo servidor injeta og:image de status-flats-preview.jpg
  const htmlRes = await fetch(`http://127.0.0.1:${port}/status-flats`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.match(htmlText, /property="og:image"\s+content="https:\/\/corpflats\.com\.br\/previews\/v3\/status-flats-preview\.jpg/i);

  // 3. Arquivo estático /previews/v3/status-flats-preview.jpg e rota /api/whatsapp/preview-image/status-flats.jpg respondem 200 image/jpeg
  const staticImgRes = await fetch(`http://127.0.0.1:${port}/previews/v3/status-flats-preview.jpg`);
  assert.equal(staticImgRes.status, 200);
  assert.match(String(staticImgRes.headers.get("content-type") || ""), /image\/jpeg/i);
  const imgBuf = await staticImgRes.arrayBuffer();
  assert.ok(imgBuf.byteLength > 10000, "status-flats-preview.jpg deve ter conteúdo JPEG válido");

  const apiImgRes = await fetch(`http://127.0.0.1:${port}/api/whatsapp/preview-image/status-flats.jpg`);
  assert.equal(apiImgRes.status, 200);
  assert.match(String(apiImgRes.headers.get("content-type") || ""), /image\/jpeg/i);

  // 4. Z-API Outbound Link Preview nativo reconhece /status-flats, /ocupacao-flats e /mapa-status
  assert.equal(OUTBOUND_PREVIEW_IMAGES.statusFlats, "https://corpflats.com.br/previews/v3/status-flats-preview.jpg");
  for (const url of [
    "https://corpflats.com.br/status-flats",
    "https://corpflats.com.br/status-flats/tok_seguro",
    "https://corpflats.com.br/ocupacao-flats",
    "https://corpflats.com.br/mapa-status"
  ]) {
    const classified = classifyOutboundPreviewUrl(url, {}, {});
    assert.ok(classified, `classifyOutboundPreviewUrl deve classificar ${url}`);
    assert.equal(classified.slot, "statusFlats");
    assert.equal(classified.publicImageUrl, "https://corpflats.com.br/previews/v3/status-flats-preview.jpg");
  }

  const outbound = resolveZapiOutboundPreview({
    message: "Confira a disponibilidade ao vivo dos apartamentos: https://corpflats.com.br/status-flats",
    config: {},
    db: {}
  });
  assert.ok(outbound);
  assert.equal(outbound.slot, "statusFlats");
  assert.equal(outbound.publicImageUrl, "https://corpflats.com.br/previews/v3/status-flats-preview.jpg");

  console.log("✅ [PASS] Capa 1200x630, OpenGraph e Z-API Link Preview de /status-flats validados 100%!");
  httpServer.close();
  process.exit(0);
} catch (err) {
  console.error("❌ [FAIL] Erro na validação de preview /status-flats:", err);
  try {
    httpServer.close();
  } catch {}
  process.exit(1);
}
