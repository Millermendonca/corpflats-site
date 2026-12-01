---
name: link-preview
description: >-
  Gera capas visuais 1200x630 no padrão oficial de 3 elementos da CorpFlats e conecta OpenGraph + Z-API Link Preview.
  Use SEMPRE que criar um novo link público, externo ou compartilhável via WhatsApp no Guest-Flow-Manager.
---

# Criação Obrigatória de Capa 1200×630 para Novos Links (`link-preview`)

> **REGRA DE OURO:** Todo novo link público, externo ou compartilhável via WhatsApp no Guest-Flow-Manager **DEVE** nascer com sua própria imagem de capa `1200x630` (`artifacts/limpeza/public/previews/<slug>-preview.jpg`) no layout minimalista de 3 elementos da marca. É terminantemente proibido reaproveitar capas de outros módulos como improviso.

## 1. Critério de Ativação
- **Exige capa exclusiva (`<slug>-preview.jpg`)**:
  - Portais de hóspedes, solicitantes (PF/PJ/agências) ou prestadores externos.
  - Painéis públicos/externos de consulta somente leitura ou QR Code compartilháveis no WhatsApp (ex.: `/status-flats`, `/verificar-ficha`, `/avaliar`, etc.).
- **Não exige capa exclusiva**:
  - Novas rotas estritamente internas de backoffice/equipe protegidas por login administrativo/governança (permanecem agrupadas em `sistema-preview.jpg` ou `equipe-preview.jpg`), salvo pedido explícito do usuário para compartilhamento dedicado.

## 2. Padrão Visual Oficial (1200×630 JPEG — Layout Minimalista 3 Elementos)
Todas as capas de preview seguem rigorosamente a mesma identidade mobile-scale:
1. **Fundo (`1200x630`)**: Gradiente radial petróleo escuro (`#071A21` nas bordas → `#0C2630` ao centro) com halo luminoso sutil na cor de destaque do ícone.
2. **Elemento 1 — Topo**: Logo horizontal oficial `CORP FLATS` (`artifacts/limpeza/public/logo-corpflats-dark.svg` alinhada horizontalmente: skyline à esquerda + `CORP FLATS` à direita).
3. **Elemento 2 — Centro**: Ícone vetorial minimalista único de traço grosso arredondado (`stroke-linecap="round"`, `stroke-linejoin="round"`), usando a paleta semântica:
   - **Verde-Esmeralda (`#34D399`)**: Status ao vivo, check-in, pagamento confirmado, verificação oficial.
   - **Dourado Champagne (`#E2C285`)**: Institucional, reserva, dados cadastrais, equipe, gestão.
   - **Âmbar (`#FBBF24`)**: Pré-reserva, boleto bancário, atenção de prazo.
   - **Laranja (`#FB923C`)**: Ordem de serviço / manutenção técnica.
   - **Turquesa (`#2DD4BF`)**: Check-out expresso / fluxo rápido de saída.
4. **Elemento 3 — Base**: Título curto (2 a 3 palavras, sem subtítulos longos) em `Inter` Bold/ExtraBold branco (`#FFFFFF`), dimensionado para leitura instantânea na miniatura do WhatsApp no celular.

## 3. Passo a Passo Obrigatório

### Passo 1: Gerar e Inspecionar a Capa `1200x630`
Execute o gerador oficial em `c:\Users\mille\OneDrive\Hotel\Documentos hóspedes\Guest-Flow-Manager`:
```powershell
node scripts/generate-link-preview.mjs --slug "<slug>" --title "<Título Curto>" --accent "<#HEX>" --icon "<preset-ou-svg-inner>"
```
Presets prontos de `--icon`: `flats-grid`, `building`, `key`, `clipboard-check`, `shield-check`, `id-card`, `credit-card`, `calendar-clock`, `barcode`, `coffee`, `sparkles`, `wrench`, `chart`, `log-out`, `bed`, `star`, `qr` (ou passe marcação SVG interna customizada em `viewBox="0 0 24 24"` via `--svg "<paths>"`).

- O script salva automaticamente em `artifacts/limpeza/public/previews/<slug>-preview.jpg` (e copia para `artifacts/limpeza/dist/public/previews/<slug>-preview.jpg` se a pasta existir).
- **Validação Visual Obrigatória**: Abra o arquivo gerado com `read_file` e confira alinhamento, contraste, acentuação e legibilidade antes de prosseguir.

### Passo 2: Conectar OpenGraph HTML (`artifacts/api-server/demo-server.mjs`)
Na função `resolveSpaOpenGraphMetadata`:
1. Classifique a nova rota (e seus aliases) antes dos fallbacks genéricos.
2. Defina `title`, `desc`, `imageAlt` contextuais e `image = resolvePreviewImageUrl(..., "<slug>-preview.jpg")`.
3. Se estiver substituindo a arte de um arquivo já existente em produção, incremente `PREVIEW_ASSETS_VERSION` em `demo-server.mjs` e `zapi-service.mjs`.

### Passo 3: Conectar Preview Nativo de Envio Z-API (`artifacts/api-server/zapi-service.mjs`)
1. Em `OUTBOUND_PREVIEW_IMAGES`: adicione `<slotKey>: "https://corpflats.com.br/previews/v3/<slug>-preview.jpg"`.
2. Em `PREVIEW_SLOT_FILE_MAP` e `normalizePreviewSlotKey`: registre `<slotKey>: "previews/<slug>-preview.jpg"` e os prefixos de normalização.
3. Em `classifyOutboundPreviewUrl`: adicione o `if (/^\/(<rota-e-aliases>)(\/|$)/i.test(pathname))` retornando `slot: "<slotKey>"`, `...resolveSlotPreviewImageUrls("<slotKey>", config)`, `title` e `linkDescription` antes do fallback final `slot: "sistema"`.

### Passo 4: Exposição Condicional no Painel "Trocar Foto"
- **Se o link for voltado a hóspedes/clientes**: adicione também o slot nos cards de upload em `artifacts/limpeza/src/pages/zapi-connection.tsx` e `artifacts/limpeza/src/pages/whatsapp-automation.tsx` (e em `PREVIEW_ASSETS_VERSION` defaults).
- **Se o link for operacional, técnico ou consulta externa somente leitura** (ex.: `/status-flats`, `/verificar-ficha`, `/servico/:token`): **NÃO** adicione card em "Trocar Foto" para não poluir o painel administrativo — mantenha a capa `1200x630` estática servida pelo código.

### Passo 5: Paridade Twin-Server & Validação Local
1. Copie os arquivos `.mjs` alterados de `artifacts/api-server/` para `scripts/` (`Copy-Item`).
2. Valide `node scripts/check-twin-parity.mjs`.
3. Se alterou frontend ou precisar atualizar `dist/public/previews/`, execute `npm --prefix artifacts/limpeza run build` (lembrando: **proibido** `git push` sem `/deploy` ou autorização explícita do usuário).
