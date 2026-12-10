const {
  inferCategoryFromName,
  extractQuantityInfoFromReceiptName,
  parseNumberLocale,
  parseQuantityNumber,
  cleanReceiptDisplayName,
  parseReceiptTextFallback,
  mergeMultiPhotoReceiptPages,
  parseMultiPageOcrPayload
} = require('./receipt-scanner');

const DEFAULT_SPIDERWEB_API_URL = 'https://spiderwebargapi.com.ar/api/v1';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

function parseJsonArray(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const match = cleaned.match(/\[[\s\S]*\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter(item => item && typeof item.title === 'string' && item.title.trim())
        .map(item => ({
          title: item.title.trim(),
          category: String(item.category || 'IA').trim() || 'IA',
          weather: String(item.weather || 'Cualquiera').trim() || 'Cualquiera'
        }));
    }
  } catch {
    return null;
  }
  return null;
}

function buildLocalContextualPlans(coupleContext = {}) {
  const food = coupleContext.foods?.filter(Boolean).join(' o ') || 'su comida favorita';
  const series = coupleContext.movies?.filter(Boolean).join(' / ') || 'una peli sorpresa';
  const weather = coupleContext.weathers?.filter(Boolean)[0] || 'Templado';
  const favPlan = coupleContext.plans?.filter(Boolean)[0] || 'salida espontánea';
  return {
    provider: 'HifaIA (Local Contextual)',
    model: 'local-contextual',
    plans: [
      { title: `Cena temática preparando o pidiendo ${food} con velas y música`, category: 'Gastronomía', weather: 'Cualquiera' },
      { title: `Maratón especial de ${series} con snacks y postres favoritos`, category: 'En casa', weather: 'Frío / Lluvia' },
      { title: `Escapada de ${favPlan} aprovechando un día de clima ${weather}`, category: 'Aventura', weather }
    ]
  };
}

function resolveMergedConfig(cfg = {}, overrides = {}) {
  const merged = { ...cfg };
  for (const [k, v] of Object.entries(overrides || {})) {
    if (v !== undefined && v !== null) merged[k] = String(v);
  }
  return merged;
}

function resolveSpiderAiCredentials(cfg = {}, overrides = {}) {
  const merged = resolveMergedConfig(cfg, overrides);
  const apiUrl = (merged.spiderweb_api_url || DEFAULT_SPIDERWEB_API_URL).replace(/\/+$/, '');
  const apiKey = (merged.spider_ai_apikey || '').trim() || (merged.spiderapikey || '').trim();
  return { apiUrl, apiKey, modelId: (merged.spider_ai_model || '').trim() };
}

async function listSpiderAiModels(cfg = {}, overrides = {}) {
  const { apiUrl, apiKey } = resolveSpiderAiCredentials(cfg, overrides);
  if (!apiKey) {
    throw new Error('Falta la API Key de SpiderWeb (spider_ai_apikey o spiderapikey).');
  }
  const resp = await fetch(`${apiUrl}/ia/models`, {
    headers: { 'X-API-KEY': apiKey },
    signal: AbortSignal.timeout(7000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || data?.message || `SpiderWeb /ia/models respondió HTTP ${resp.status}`);
  }
  const rawList = Array.isArray(data?.models)
    ? data.models
    : Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data)
        ? data
        : [];
  return rawList
    .map(m => {
      if (typeof m === 'string') return { id: m, name: m };
      const id = m?.id || m?.model_id || m?.name || '';
      if (!id) return null;
      return {
        id: String(id),
        name: String(m?.name || m?.label || id),
        provider: m?.provider ? String(m.provider) : '',
        description: m?.description ? String(m.description) : ''
      };
    })
    .filter(Boolean);
}

async function callSpiderAiChat({ apiUrl, apiKey, modelId, systemPrompt, userPrompt, timeoutMs = 10000 }) {
  if (!apiKey) throw new Error('Falta API Key de SpiderWeb IA.');
  let targetModel = (modelId || '').trim();
  if (!targetModel) {
    const models = await listSpiderAiModels({ spiderweb_api_url: apiUrl, spider_ai_apikey: apiKey });
    targetModel = models[0]?.id || '';
  }
  if (!targetModel) {
    throw new Error('SpiderWeb no devolvió modelos disponibles en /ia/models.');
  }

  const resp = await fetch(`${apiUrl}/ia/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': apiKey },
    body: JSON.stringify({
      model_id: targetModel,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: userPrompt }
      ]
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const reply = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(reply?.error || reply?.message || `SpiderWeb /ia/chat respondió HTTP ${resp.status}`);
  }
  const text =
    reply?.message?.content ||
    reply?.choices?.[0]?.message?.content ||
    reply?.content ||
    '';
  return { text: String(text), modelId: targetModel, usage: reply?.usage };
}

async function callGeminiChat({ apiKey, model = DEFAULT_GEMINI_MODEL, systemPrompt, userPrompt, timeoutMs = 10000 }) {
  const cleanKey = (apiKey || '').trim();
  const cleanModel = (model || DEFAULT_GEMINI_MODEL).trim();
  if (!cleanKey) throw new Error('Falta la API Key de Google Gemini.');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: { temperature: 0.8 }
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Gemini API respondió HTTP ${resp.status}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map(p => p?.text || '').join('');
  return { text: String(text), model: cleanModel, usage: data?.usageMetadata };
}

async function testAiConfig(cfg = {}, overrides = {}) {
  const merged = resolveMergedConfig(cfg, overrides);
  const provider = merged.ai_provider || 'spideria';

  if (provider === 'local') {
    return {
      ok: true,
      provider: 'local',
      model: 'HifaIA Local Contextual',
      sampleReply: 'Modo local activo: genera sugerencias según los gustos de la pareja sin llamadas externas.'
    };
  }

  if (provider === 'gemini') {
    const apiKey = (merged.gemini_apikey || '').trim();
    const model = (merged.gemini_model || DEFAULT_GEMINI_MODEL).trim();
    const reply = await callGeminiChat({
      apiKey,
      model,
      userPrompt: 'Responde únicamente con: OK'
    });
    return {
      ok: true,
      provider: 'gemini',
      model: reply.model,
      sampleReply: reply.text.trim().slice(0, 120)
    };
  }

  // Default: spideria
  const { apiUrl, apiKey, modelId } = resolveSpiderAiCredentials(merged);
  const models = await listSpiderAiModels({ spiderweb_api_url: apiUrl, spider_ai_apikey: apiKey });
  const targetModel = modelId || models[0]?.id || '';
  if (!targetModel) {
    throw new Error('No se encontraron modelos de IA en SpiderWebAPI (/ia/models).');
  }
  const reply = await callSpiderAiChat({
    apiUrl,
    apiKey,
    modelId: targetModel,
    userPrompt: 'Responde únicamente con: OK'
  });
  return {
    ok: true,
    provider: 'spideria',
    model: reply.modelId,
    models,
    sampleReply: reply.text.trim().slice(0, 120)
  };
}

async function generateAiPlans(cfg = {}, coupleContext = {}) {
  const provider = cfg.ai_provider || 'spideria';
  const systemPrompt =
    'Eres un asistente experto en citas y planes para parejas. Devuelve SOLO un JSON array de 3 objetos con {"title": "...", "category": "...", "weather": "..."} sin texto extra.';
  const userPrompt = `Propone 3 planes semanales creativos para esta pareja según sus gustos: ${JSON.stringify(coupleContext)}`;

  if (provider === 'gemini' && (cfg.gemini_apikey || '').trim()) {
    try {
      const reply = await callGeminiChat({
        apiKey: cfg.gemini_apikey,
        model: cfg.gemini_model || DEFAULT_GEMINI_MODEL,
        systemPrompt,
        userPrompt
      });
      const parsed = parseJsonArray(reply.text);
      if (parsed && parsed.length > 0) {
        return { provider: 'Gemini', model: reply.model, plans: parsed, usage: reply.usage };
      }
    } catch {
      // Fallback below
    }
  } else if (provider === 'spideria') {
    const { apiUrl, apiKey, modelId } = resolveSpiderAiCredentials(cfg);
    if (apiKey) {
      try {
        const reply = await callSpiderAiChat({
          apiUrl,
          apiKey,
          modelId,
          systemPrompt,
          userPrompt
        });
        const parsed = parseJsonArray(reply.text);
        if (parsed && parsed.length > 0) {
          return { provider: 'SpiderIA', model: reply.modelId, plans: parsed, usage: reply.usage };
        }
      } catch {
        // Fallback below
      }
    }
  }

  return buildLocalContextualPlans(coupleContext);
}

function parseJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeScanImages(images = []) {
  if (!Array.isArray(images)) return [];
  const out = [];
  for (const img of images) {
    if (!img) continue;
    const rawStr = typeof img === 'string' ? img.trim() : String(img.dataUrl || img.base64 || '').trim();
    if (!rawStr) continue;
    let mimeType = (typeof img === 'object' && img.mimeType) ? String(img.mimeType).trim() : 'image/jpeg';
    let base64Data = rawStr;
    const match = rawStr.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/);
    if (match) {
      mimeType = match[1].trim();
      base64Data = match[2].replace(/\s+/g, '');
    } else {
      base64Data = rawStr.replace(/\s+/g, '');
    }
    if (!base64Data) continue;
    out.push({ mimeType, data: base64Data });
  }
  return out;
}

/**
 * Analiza una o varias fotos de un producto para OCR y mejora de descripción.
 * Usa Gemini multimodal si está configurado como proveedor activo con API Key;
 * de lo contrario devuelve un contrato estructurado listo para integrar OCR externo.
 */
async function analyzeProductWithAi(cfg = {}, { images = [], barcode = '', currentDescription = '', hint = '', lookupMatch = null } = {}) {
  const normalizedImages = normalizeScanImages(images);
  const cleanBarcode = String(barcode || lookupMatch?.barcode || '').trim();
  const cleanDesc = String(currentDescription || lookupMatch?.description || '').trim();

  if (cfg.ai_provider === 'gemini' && (cfg.gemini_apikey || '').trim() && normalizedImages.length > 0) {
    try {
      const model = (cfg.gemini_model || DEFAULT_GEMINI_MODEL).trim();
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.gemini_apikey.trim())}`;
      const promptText =
        'Analiza las fotos del producto (frente, etiqueta, tabla nutricional o código de barras) usando OCR. ' +
        'Devuelve SOLO un JSON objeto con: {"name":"...", "description":"...", "category":"...", "quantity":"...", "is_pack":false, "barcode":"...", "ocr_text":"..."} sin texto adicional. ' +
        (cleanBarcode ? `Código detectado: ${cleanBarcode}. ` : '') +
        (cleanDesc ? `Descripción previa: ${cleanDesc}. ` : '') +
        (hint ? `Nota del usuario: ${hint}.` : '');

      const parts = [
        { text: promptText },
        ...normalizedImages.slice(0, 5).map(img => ({ inlineData: { mimeType: img.mimeType, data: img.data } }))
      ];

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { temperature: 0.3 }
        }),
        signal: AbortSignal.timeout(12000)
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('');
        const parsed = parseJsonObject(text);
        if (parsed) {
          return {
            ok: true,
            ready: true,
            provider: 'gemini-vision-ocr',
            model,
            imagesReceived: normalizedImages.length,
            lookupMatch: lookupMatch || null,
            extracted: {
              name: String(parsed.name || lookupMatch?.name || '').trim(),
              description: String(parsed.description || cleanDesc || '').trim(),
              category: String(parsed.category || lookupMatch?.category || 'General').trim() || 'General',
              quantity: String(parsed.quantity || lookupMatch?.quantity || '1').trim() || '1',
              is_pack: Boolean(parsed.is_pack),
              barcode: String(parsed.barcode || cleanBarcode || '').trim(),
              ocr_text: String(parsed.ocr_text || '').trim()
            }
          };
        }
      }
    } catch {
      // Fallback al modo preparado si falla red o cuota
    }
  }

  return {
    ok: true,
    ready: true,
    provider: 'ocr-prepared',
    imagesReceived: normalizedImages.length,
    lookupMatch: lookupMatch || null,
    extracted: {
      name: lookupMatch?.name || '',
      description: cleanDesc,
      category: lookupMatch?.category || 'General',
      quantity: lookupMatch?.quantity || '1',
      is_pack: Boolean(lookupMatch?.is_pack),
      barcode: cleanBarcode,
      ocr_text: ''
    },
    message:
      normalizedImages.length > 0
        ? `Recibidas ${normalizedImages.length} foto(s). Endpoint preparado para extracción OCR con IA.`
        : 'Endpoint preparado para escaneo OCR con IA.'
  };
}

function normalizeAiReceiptBatchResult(parsed, batchOffset = 0, storeHint = '') {
  const rawStore = parsed?.store && typeof parsed.store === 'object' ? parsed.store : {};
  const store = {
    name: String(rawStore.name || storeHint || '').trim(),
    address: String(rawStore.address || '').trim(),
    cuit: String(rawStore.cuit || '').trim(),
    date: String(rawStore.date || '').trim(),
    time: String(rawStore.time || '').trim(),
    total: parseNumberLocale(rawStore.total || 0)
  };

  const items = Array.isArray(parsed?.items)
    ? parsed.items
        .map(raw => {
          if (!raw || typeof raw !== 'object') return null;
          const rawName = String(raw.rawName || raw.name || '').trim();
          const brand = String(raw.brand || '').trim();
          let name = String(raw.name || '').trim();
          if (!name) name = cleanReceiptDisplayName(rawName, brand);
          if (!name) return null;

          const receiptUnits = Math.max(0.001, parseQuantityNumber(raw.receiptUnits ?? raw.units ?? 1) || 1);
          let lineTotal = parseNumberLocale(raw.lineTotal ?? raw.subtotal ?? 0);
          let unitPrice = parseNumberLocale(raw.unitPrice ?? raw.price ?? 0);
          const discountAmount = parseNumberLocale(raw.discountAmount ?? 0);
          const discountLabel = String(raw.discountLabel || '').trim();

          if (unitPrice <= 0 && lineTotal > 0) {
            unitPrice = Math.round((lineTotal / receiptUnits) * 100) / 100;
          } else if (receiptUnits > 1 && lineTotal > 0 && Math.abs(unitPrice - lineTotal) < 0.01) {
            unitPrice = Math.round((lineTotal / receiptUnits) * 100) / 100;
          }
          if (lineTotal <= 0 && unitPrice > 0) {
            lineTotal = Math.round(unitPrice * receiptUnits * 100) / 100;
          }
          if (unitPrice <= 0) return null;

          const isWeighted =
            raw.unitMeasure === 'kg' ||
            Math.abs(receiptUnits - Math.round(receiptUnits)) > 0.0001 ||
            /\b(?:S\s*\/\s*E\s*1(?:\s*KG)?|1\s*KG)\b/i.test(rawName);
          const netLineTotal = Math.max(0, Math.round((lineTotal - discountAmount) * 100) / 100);
          const discountedUnitPrice = Math.max(0, Math.round((netLineTotal / receiptUnits) * 100) / 100);

          const qtyInfo = isWeighted
            ? { quantity: '1 kg', isPack: false }
            : extractQuantityInfoFromReceiptName(rawName || name);
          const quantity = String(raw.quantity || qtyInfo.quantity || '1').trim() || '1';
          const isPack = raw.isPack !== undefined ? Boolean(raw.isPack) : qtyInfo.isPack;
          const category =
            String(raw.category || '').trim() || inferCategoryFromName(`${name} ${rawName}`);
          const relPhoto = Number.isInteger(Number(raw.photoIndex)) ? Number(raw.photoIndex) : 0;

          return {
            sku: String(raw.sku || raw.barcode || '').trim(),
            rawName: rawName || name,
            name,
            brand,
            quantity,
            isPack,
            unitMeasure: isWeighted ? 'kg' : 'un',
            receiptUnits,
            unitPrice,
            lineTotal,
            discountAmount,
            discountLabel,
            netLineTotal,
            discountedUnitPrice,
            category,
            photoIndex: batchOffset + Math.max(0, relPhoto)
          };
        })
        .filter(Boolean)
    : [];

  return {
    photoIndex: batchOffset,
    store,
    items,
    rawText: String(parsed?.rawText || '').trim(),
    warnings: Array.isArray(parsed?.warnings) ? parsed.warnings.map(w => String(w || '').trim()).filter(Boolean) : []
  };
}

/**
 * Refina únicamente nombres abreviados, marcas y categorías mediante IA texto-solo.
 * Invariante crítica: jamás modifica precios, cantidades, pesos ni descuentos calculados por el parser.
 */
async function refineReceiptItemsWithAiText(cfg = {}, { store = {}, items = [] } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { items, refined: false };
  }

  const provider = cfg.ai_provider || 'spideria';
  const hasGemini = provider === 'gemini' && Boolean((cfg.gemini_apikey || '').trim());
  const spiderCreds = resolveSpiderAiCredentials(cfg);
  const hasSpider = provider === 'spideria' && Boolean(spiderCreds.apiKey);

  if (!hasGemini && !hasSpider) {
    return { items, refined: false };
  }

  const compactItems = items.slice(0, 60).map((it, idx) => ({
    index: idx,
    rawName: String(it.rawName || it.name || '').trim(),
    name: String(it.name || '').trim(),
    brand: String(it.brand || '').trim(),
    quantity: String(it.quantity || '1').trim(),
    category: String(it.category || 'General').trim()
  }));

  const systemPrompt =
    'Eres un asistente que normaliza nombres abreviados de tickets de supermercados argentinos (ej. Tadicor, Vea, Carrefour). Devuelve SOLO un objeto JSON válido.';
  const userPrompt =
    `Comercio: "${String(store?.name || 'Supermercado')}". ` +
    'Expande abreviaturas a nombres humanos claros en español sin inventar datos y asigna una categoría entre: ' +
    'Frutas y verduras, Almacén, Bebidas, Lácteos, Limpieza, Carnicería, Panadería / Snacks, Farmacia / Cuidado, Hogar o General. ' +
    'Devuelve SOLO JSON: {"items":[{"index":0,"name":"","brand":"","category":""}]}.\n' +
    `Ítems:\n${JSON.stringify(compactItems)}`;

  try {
    let rawReply = '';
    if (hasGemini) {
      const res = await callGeminiChat({
        apiKey: cfg.gemini_apikey,
        model: cfg.gemini_model || DEFAULT_GEMINI_MODEL,
        systemPrompt,
        userPrompt,
        timeoutMs: 8000
      });
      rawReply = res.text;
    } else {
      const res = await callSpiderAiChat({
        ...spiderCreds,
        systemPrompt,
        userPrompt,
        timeoutMs: 8000
      });
      rawReply = res.text;
    }

    const parsed = parseJsonObject(rawReply);
    if (!parsed || !Array.isArray(parsed.items)) {
      return { items, refined: false };
    }

    const updatesByIdx = new Map();
    for (const upd of parsed.items) {
      const idx = Number(upd?.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) continue;
      updatesByIdx.set(idx, upd);
    }

    if (updatesByIdx.size === 0) {
      return { items, refined: false };
    }

    const nextItems = items.map((item, idx) => {
      const upd = updatesByIdx.get(idx);
      if (!upd) return item;
      const cleanName = String(upd.name || '').trim();
      const cleanBrand = String(upd.brand || '').trim();
      const cleanCat = String(upd.category || '').trim();
      return {
        ...item,
        name: cleanName || item.name,
        brand: cleanBrand || item.brand,
        category: cleanCat || item.category
      };
    });

    return { items: nextItems, refined: true };
  } catch {
    return { items, refined: false };
  }
}

async function callExternalOcrSidecar(ocrServiceUrl = '', images = []) {
  const cleanUrl = String(ocrServiceUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl) || !Array.isArray(images) || images.length === 0) {
    return null;
  }
  try {
    const resp = await fetch(`${cleanUrl}/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images }),
      signal: AbortSignal.timeout(12000)
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => ({}));
    return Array.isArray(data?.ocrPages) && data.ocrPages.length > 0 ? data.ocrPages : null;
  } catch {
    return null;
  }
}

/**
 * Analiza 1 o varias fotos/páginas OCR consecutivas de un ticket de compra.
 * Prioridad híbrida:
 *  1) ocrPages con bbox (OCRia-nano en Android o Web Worker) -> reconstrucción de filas + refinamiento IA texto-solo opcional.
 *  2) Sidecar HTTP opcional (cfg.ocr_service_url, ej. LiteParse en Docker self-hosted).
 *  3) Gemini Vision multimodal sobre imágenes.
 *  4) Texto crudo (rawText) con parser determinístico + refinamiento IA texto-solo opcional.
 */
async function analyzeReceiptWithAi(
  cfg = {},
  { images = [], storeHint = '', rawText = '', ocrPages = [], ocrEngine = '', useAiRefinement = false } = {}
) {
  const normalizedImages = normalizeScanImages(images).slice(0, 8);
  const incomingOcrPages = Array.isArray(ocrPages) ? ocrPages.slice(0, 8) : [];
  const cleanStoreHint = String(storeHint || '').trim();
  const cleanRawText = String(rawText || '').trim();
  const cleanEngine = String(ocrEngine || 'ocria-nano-client').trim() || 'ocria-nano-client';

  // Prioridad 1: OCR ejecutado en el cliente (ocrPages con bbox o texto por página)
  if (incomingOcrPages.length > 0) {
    const parsedOcr = parseMultiPageOcrPayload(incomingOcrPages, { storeHint: cleanStoreHint });
    let finalItems = parsedOcr.items;
    let aiRefined = false;

    if (useAiRefinement && finalItems.length > 0) {
      const refined = await refineReceiptItemsWithAiText(cfg, { store: parsedOcr.store, items: finalItems });
      finalItems = refined.items;
      aiRefined = refined.refined;
    }

    return {
      ok: true,
      ready: true,
      provider: aiRefined ? `${cleanEngine}+ai-text` : cleanEngine,
      ocrEngine: cleanEngine,
      aiRefined,
      imagesReceived: Math.max(normalizedImages.length, incomingOcrPages.length),
      store: parsedOcr.store,
      items: finalItems,
      rawText: parsedOcr.rawText,
      warnings: parsedOcr.warnings
    };
  }

  // Prioridad 2: Sidecar HTTP externo opcional (Docker self-hosted LiteParse/OCRia)
  if ((cfg.ocr_service_url || '').trim() && normalizedImages.length > 0) {
    const sidecarPages = await callExternalOcrSidecar(cfg.ocr_service_url, normalizedImages);
    if (sidecarPages && sidecarPages.length > 0) {
      const parsedSidecar = parseMultiPageOcrPayload(sidecarPages, { storeHint: cleanStoreHint });
      let finalItems = parsedSidecar.items;
      let aiRefined = false;

      if (useAiRefinement && finalItems.length > 0) {
        const refined = await refineReceiptItemsWithAiText(cfg, { store: parsedSidecar.store, items: finalItems });
        finalItems = refined.items;
        aiRefined = refined.refined;
      }

      return {
        ok: true,
        ready: true,
        provider: aiRefined ? 'liteparse-sidecar+ai-text' : 'liteparse-sidecar',
        ocrEngine: 'liteparse-sidecar',
        aiRefined,
        imagesReceived: normalizedImages.length,
        store: parsedSidecar.store,
        items: finalItems,
        rawText: parsedSidecar.rawText,
        warnings: parsedSidecar.warnings
      };
    }
  }

  if (cfg.ai_provider === 'gemini' && (cfg.gemini_apikey || '').trim() && normalizedImages.length > 0) {
    try {
      const model = (cfg.gemini_model || DEFAULT_GEMINI_MODEL).trim();
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.gemini_apikey.trim())}`;
      const BATCH_SIZE = 4;
      const pages = [];
      const rawTextParts = [];
      let allBatchesSucceeded = true;

      for (let start = 0; start < normalizedImages.length; start += BATCH_SIZE) {
        const batch = normalizedImages.slice(start, start + BATCH_SIZE);
        const promptText =
          `Analiza estas ${batch.length} foto(s) consecutivas (de arriba hacia abajo, índice ${start + 1}..${start + batch.length} de ${normalizedImages.length}) de un mismo ticket/factura de compra de supermercado o mayorista argentino. ` +
          'Devuelve SOLO un objeto JSON válido sin markdown ni texto adicional con este formato exacto: ' +
          '{"store":{"name":"","address":"","cuit":"","date":"YYYY-MM-DD","time":"HH:MM","subtotal":0,"totalDiscounts":0,"total":0},' +
          '"items":[{"sku":"","rawName":"","name":"","brand":"","quantity":"1","isPack":false,"unitMeasure":"un","receiptUnits":1,"unitPrice":0,"lineTotal":0,"discountAmount":0,"discountLabel":"","category":"General","photoIndex":0}],' +
          '"rawText":"","warnings":[]}. ' +
          'Reglas estrictas: ' +
          '1) Formato Tadicor / Dinosaurio: si un ítem ocupa 2 líneas ("2120978 BUD.PA.CH.CCH160 2598.00" seguido de "PAMELA 2x1299.00x UN"), entonces lineTotal=2598.00, receiptUnits=2, unitPrice=1299.00 (NUNCA pongas el subtotal en unitPrice), unitMeasure="un" y brand="PAMELA". ' +
          '2) Formato Cencosud (Vea / Jumbo / Disco): ' +
          '   a) Línea 1 tiene descripción sin precio al final (ej. "Lechuga Repollada S/E 1 Kg (10.50)" o "Alfajor COFLER BLOCK X40g PAQ 40 gr. (21.00)"). Omite "(10.50)"/"(21.00)" y "S/E" en "name". ' +
          '   b) Línea 2 tiene peso/cantidad x precio unitario / SKU o EAN y subtotal (ej. "0,814x1,490.00 / 91201  1,212.86" -> receiptUnits=0.814, unitPrice=1490.00, sku="91201", lineTotal=1212.86, quantity="1 kg", unitMeasure="kg"; o "2x1,490.00 / 7790040143654  2,980.00" -> receiptUnits=2, unitPrice=1490.00, sku="7790040143654", lineTotal=2980.00, unitMeasure="un", quantity="40g"). ' +
          '   c) Línea 3 opcional de descuento negativo inmediatamente debajo (ej. "ANSES -121.28", "2do al 80% BONOBON -1,192.00") -> guárdalo en discountAmount (número positivo, ej. 121.28) y discountLabel del ítem anterior; NUNCA crees un ítem aparte para el descuento ni incluyas SUBTOTAL, DESCUENTOS, TOTAL, IVA Contenido ni CENCOSUD MASTERCARD/VISA del pie. ' +
          '3) Expande abreviaturas del ticket en "name" manteniendo fidelidad, guarda el texto crudo en "rawName", la presentación/gramaje en "quantity" (ej. "160g", "1 kg", "40g", "500g", "2.5L", "6 un") y clasifica "category" entre: Frutas y verduras, Almacén, Bebidas, Lácteos, Limpieza, Carnicería, Panadería / Snacks, Farmacia / Cuidado, Hogar o General. ' +
          '4) Si las fotos consecutivas se solapan en líneas repetidas del borde, no las dupliques. ' +
          (cleanStoreHint ? `Comercio sugerido por el usuario: ${cleanStoreHint}. ` : '') +
          (cleanRawText ? `Texto OCR adicional de contexto: ${cleanRawText.slice(0, 1500)}.` : '');

        const parts = [{ text: promptText }];
        batch.forEach((img, idx) => {
          parts.push({ text: `Foto ${start + idx + 1} de ${normalizedImages.length} (photoIndex=${idx}):` });
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        });

        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.15 }
          }),
          signal: AbortSignal.timeout(25000)
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          allBatchesSucceeded = false;
          break;
        }
        const text = (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('');
        const parsed = parseJsonObject(text);
        if (!parsed) {
          allBatchesSucceeded = false;
          break;
        }
        const normalizedBatch = normalizeAiReceiptBatchResult(parsed, start, cleanStoreHint);
        pages.push(normalizedBatch);
        if (normalizedBatch.rawText) rawTextParts.push(normalizedBatch.rawText);
      }

      if (allBatchesSucceeded && pages.length > 0) {
        const merged = mergeMultiPhotoReceiptPages(pages);
        return {
          ok: true,
          ready: true,
          provider: 'gemini-vision-receipt',
          model,
          imagesReceived: normalizedImages.length,
          store: merged.store,
          items: merged.items,
          rawText: rawTextParts.join('\n').trim(),
          warnings: merged.warnings
        };
      }
    } catch {
      // Fallback al parser local / modo preparado si falla red o cuota
    }
  }

  if (cleanRawText) {
    const parsedLocal = parseReceiptTextFallback(cleanRawText, { storeHint: cleanStoreHint });
    const mergedLocal = mergeMultiPhotoReceiptPages([
      {
        photoIndex: 0,
        ...parsedLocal
      }
    ]);
    let finalItems = mergedLocal.items;
    let aiRefined = false;
    if (useAiRefinement && finalItems.length > 0) {
      const refined = await refineReceiptItemsWithAiText(cfg, { store: mergedLocal.store, items: finalItems });
      finalItems = refined.items;
      aiRefined = refined.refined;
    }
    return {
      ok: true,
      ready: true,
      provider: aiRefined ? 'local-receipt-parser+ai-text' : 'local-receipt-parser',
      ocrEngine: 'local-receipt-parser',
      aiRefined,
      imagesReceived: normalizedImages.length,
      store: mergedLocal.store,
      items: finalItems,
      rawText: cleanRawText,
      warnings: mergedLocal.warnings
    };
  }

  return {
    ok: true,
    ready: true,
    provider: 'ocr-prepared',
    ocrEngine: 'none',
    aiRefined: false,
    imagesReceived: normalizedImages.length,
    store: { name: cleanStoreHint, address: '', cuit: '', date: '', time: '', total: 0 },
    items: [],
    rawText: '',
    warnings: [],
    message:
      'Configura Gemini como proveedor de IA en el Panel Admin para OCR automático de fotos, usa OCRia-nano en tu dispositivo o pega el texto OCR del ticket.'
  };
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  parseJsonArray,
  parseJsonObject,
  buildLocalContextualPlans,
  resolveSpiderAiCredentials,
  listSpiderAiModels,
  callSpiderAiChat,
  callGeminiChat,
  testAiConfig,
  generateAiPlans,
  analyzeProductWithAi,
  refineReceiptItemsWithAiText,
  analyzeReceiptWithAi
};

