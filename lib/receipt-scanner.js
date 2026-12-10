const { normalizeText } = require('./keep-importer');

const KNOWN_STORE_PATTERNS = [
  { pattern: /\bTADICOR(?:\s+[A-ZÁÉÍÓÚÑ]+){0,3}/i, fallback: 'Tadicor' },
  { pattern: /\bCARREFOUR(?:\s+[A-ZÁÉÍÓÚÑ]+){0,2}/i, fallback: 'Carrefour' },
  { pattern: /\bCHANGOMAS(?:\s+[A-ZÁÉÍÓÚÑ]+){0,2}/i, fallback: 'ChangoMas' },
  { pattern: /\bCOTO(?:\s+C\.?I\.?C\.?S\.?A\.?)?/i, fallback: 'Coto' },
  { pattern: /\bJUMBO\b/i, fallback: 'Jumbo' },
  { pattern: /\bDISCO\b/i, fallback: 'Disco' },
  { pattern: /\bVEA\b/i, fallback: 'Vea' },
  { pattern: /\bDIA\s*%/i, fallback: 'Día' },
  { pattern: /\bWALMART\b/i, fallback: 'Walmart' },
  { pattern: /\bMAKRO\b/i, fallback: 'Makro' },
  { pattern: /\bYAGUAR\b/i, fallback: 'Yaguar' },
  { pattern: /\bVITAL\b/i, fallback: 'Vital' },
  { pattern: /\bMAXICONSUMO\b/i, fallback: 'Maxiconsumo' },
  { pattern: /\bATOMO\b/i, fallback: 'Átomo' }
];

const FISCAL_SKIP_RE =
  /^(?:FACTURA\b|TICKET\b|CUIT\b|ING\.?\s*BRUTOS|COD\.?\s*VALID|INICIO\s*ACT|DOM\.?\s*(?:FISC|COM)|SUCURSAL\b|POS\s*:|CAJERO\b|LEGAJO\b|FECHA\b|HORA\b|[-=*_]{3,}|DETALLE\b|SUB\s*TOTAL\b|TOTAL\b|IVA\b|NETO\b|EFECTIVO\b|TARJETA\b|DEBITO\b|CREDITO\b|CAMBIO\b|VUELTO\b|CAE\b|VTO\.?\s*CAE|ORIGINAL\b|DUPLICADO\b|GRACIAS\b|DINOSAURIO\s+S\.?A\.?)/i;

const MULTIPLIER_LINE_RE =
  /^\s*(?:([A-ZÁÉÍÓÚÑ0-9.\-&\s]{2,32}?)\s+)?(\d+(?:[.,]\d+)?)\s*[xX*]\s*(\d+(?:[.,]\d{1,2})?)\s*[xX]?\s*(UN|U|UNI|UNID|KG|GR|G|LT|L)?\s*$/i;

const ITEM_LINE_RE =
  /^\s*(?:(\d{4,13})\s+)?(.+?)\s+(\$?\s*\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\$?\s*\d+)\s*$/;

const CATEGORY_RULES = [
  {
    category: 'Frutas y verduras',
    keywords: [
      'fruta', 'verdura', 'verduleria', 'papa', 'patata', 'tomate', 'manzana', 'banana',
      'lechuga', 'cebolla', 'zanahoria', 'naranja', 'limon', 'mandarina', 'palta', 'zapallo',
      'morron', 'ajo', 'perejil', 'rucula', 'espinaca', 'frutilla', 'uva', 'pera', 'durazno', 'feria'
    ]
  },
  {
    category: 'Lácteos',
    keywords: ['leche', 'queso', 'yogur', 'yogurt', 'manteca', 'crema', 'ricota', 'dulce de leche']
  },
  {
    category: 'Panadería / Snacks',
    keywords: [
      'budin', 'bud.', 'bud ', 'galleta', 'galletita', 'pan ', 'pan.', 'lactal', 'factura',
      'alfajor', 'snack', 'tostada', 'bizcocho', 'papas fritas', 'chizito', 'panettone', 'pan dulce'
    ]
  },
  {
    category: 'Bebidas',
    keywords: [
      'coca', 'cocacola', 'pepsi', 'sprite', 'fanta', 'gaseosa', 'agua', 'jugo', 'cerveza',
      'vino', 'soda', 'pomelo', 'fernet', 'aperitivo', 'soda', 'gatorade', 'energet'
    ]
  },
  {
    category: 'Carnicería',
    keywords: ['carne', 'pollo', 'asado', 'milanesa', 'jamon', 'salame', 'bondiola', 'cerdo', 'picada', 'hamburguesa', 'salchicha']
  },
  {
    category: 'Limpieza',
    keywords: [
      'jabon', 'lavandina', 'detergente', 'papel hig', 'papel de coc', 'servilleta',
      'limpia', 'suavizante', 'desodorante amb', 'esponja', 'trapo', 'lustramuebles', 'cloro'
    ]
  },
  {
    category: 'Farmacia / Cuidado',
    keywords: ['shampoo', 'acondicionador', 'crema dental', 'pasta dental', 'cepillo', 'desodorante', 'toallita', 'panal', 'alcohol', 'curita']
  },
  {
    category: 'Almacén',
    keywords: [
      'fideo', 'fid.', 'tallarin', 'tirab', 'mostachol', 'arroz', 'aceite', 'vinag', 'edul',
      'sal ', 'sal.', 'harina', 'azucar', 'yerba', 'cafe', 'te ', 'mate', 'conserva', 'salsa',
      'lata', 'pure', 'polenta', 'lenteja', 'garbanzo', 'mayonesa', 'ketchup', 'mostaza', 'atun', 'sardina'
    ]
  }
];

function parseNumberLocale(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : 0;
  }
  const str = String(raw || '').replace(/[$€£\s]/g, '').trim();
  if (!str) return 0;

  let normalized = str;
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(str)) {
    normalized = str.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(str)) {
    normalized = str.replace(/,/g, '');
  } else if (str.includes(',') && !str.includes('.')) {
    normalized = str.replace(',', '.');
  } else if ((str.match(/\./g) || []).length > 1) {
    const parts = str.split('.');
    const last = parts.pop();
    normalized = `${parts.join('')}.${last}`;
  }

  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
}

function inferCategoryFromName(name = '') {
  const norm = ` ${normalizeText(name)} `;
  if (!norm.trim()) return 'General';
  for (const rule of CATEGORY_RULES) {
    for (const kw of rule.keywords) {
      if (norm.includes(kw)) return rule.category;
    }
  }
  return 'General';
}

function extractQuantityInfoFromReceiptName(rawName = '') {
  const src = String(rawName || '').trim();
  if (!src) return { quantity: '1', isPack: false };

  // Pack explícito tipo "X 6 UN", "X6UN", "6 UNID"
  const packMatch = src.match(/(?:^|[\s.xX*])(\d{1,3})\s*(?:UN|UNID|U)\b/i);
  if (packMatch) {
    const count = Number(packMatch[1]);
    if (count > 1) return { quantity: `${count} un`, isPack: true };
    if (count === 1) return { quantity: '1 un', isPack: false };
  }

  // Unidades con sufijo explícito: 500G, 350GR, 500ML, 170G, 1.5L, 2500L (en tickets Tadicor 2500L = 2.5L)
  const unitMatch = src.match(/(?:^|[\s.xX*])(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|CC|L|LT)\b/i);
  if (unitMatch) {
    const rawNum = parseNumberLocale(unitMatch[1]);
    let unit = unitMatch[2].toUpperCase();
    if (unit === 'GR') unit = 'g';
    else if (unit === 'G') unit = 'g';
    else if (unit === 'KG') unit = 'kg';
    else if (unit === 'ML') unit = 'ml';
    else if (unit === 'CC') unit = 'cc';
    else if (unit === 'LT' || unit === 'L') {
      if (rawNum >= 500) {
        return { quantity: `${Number((rawNum / 1000).toFixed(2))}L`, isPack: false };
      }
      unit = 'L';
    }
    if (rawNum > 0) return { quantity: `${rawNum}${unit}`, isPack: false };
  }

  // Números pegados al final sin unidad (ej. CCH160, VENEZX600, FO.250, POM.2250, 450C)
  const trailingMlOrLMatch = src.match(/[\s.xX*](\d{3,4})\s*C?$/i);
  if (trailingMlOrLMatch) {
    const val = Number(trailingMlOrLMatch[1]);
    if (val >= 1500 && val <= 5000 && val % 50 === 0) {
      return { quantity: `${Number((val / 1000).toFixed(2))}L`, isPack: false };
    }
    if (val >= 100 && val <= 1000) {
      const upper = src.toUpperCase();
      const likelyLiquid = /(COCA|AGUA|JUGO|VINAG|ACEITE|GASEOSA|GA\.|CERVEZA|POM|POMELO)/.test(upper);
      return { quantity: `${val}${likelyLiquid ? 'ml' : 'g'}`, isPack: false };
    }
  }

  return { quantity: '1', isPack: false };
}

function extractQuantityFromReceiptName(rawName = '') {
  return extractQuantityInfoFromReceiptName(rawName).quantity;
}

function cleanReceiptDisplayName(rawName = '', brand = '') {
  let clean = String(rawName || '')
    .replace(/[#*_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';

  // Separar tokens pegados comunes con punto (BUD.PA.CH.CCH160 -> BUD PA CH CCH160)
  clean = clean.replace(/\.(?=[A-ZÁÉÍÓÚÑ0-9])/gi, ' ').replace(/\s+/g, ' ').trim();

  // Capitalización legible tipo título preservando números/unidades
  const formatted = clean
    .split(' ')
    .map(tok => {
      if (!tok) return '';
      if (/^\d+(?:g|kg|ml|cc|l|un)?$/i.test(tok)) return tok.toLowerCase();
      return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
    })
    .filter(Boolean)
    .join(' ');

  const cleanBrand = String(brand || '').trim();
  if (cleanBrand) {
    const normName = normalizeText(formatted);
    const normBrand = normalizeText(cleanBrand);
    if (normBrand && !normName.includes(normBrand)) {
      const titleBrand = cleanBrand
        .split(/\s+/)
        .map(w => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
        .join(' ');
      return `${formatted} ${titleBrand}`.trim();
    }
  }
  return formatted;
}

function normalizeDateString(raw = '') {
  const m = String(raw || '').match(/\b(\d{2})[/-](\d{2})[/-](\d{2,4})\b/);
  if (!m) return '';
  const dd = m[1];
  const mm = m[2];
  const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${yy}-${mm}-${dd}`;
}

function extractStoreMetadata(lines = [], storeHint = '') {
  const store = {
    name: String(storeHint || '').trim(),
    address: '',
    cuit: '',
    date: '',
    time: '',
    total: 0
  };

  for (const line of lines) {
    if (!store.name) {
      for (const entry of KNOWN_STORE_PATTERNS) {
        const m = line.match(entry.pattern);
        if (m) {
          store.name = m[0]
            .trim()
            .split(/\s+/)
            .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ');
          break;
        }
      }
    }
    if (!store.cuit) {
      const cuitM = line.match(/CUIT\s*:?\s*([\d-]{10,15})/i);
      if (cuitM) store.cuit = cuitM[1].trim();
    }
    if (!store.address) {
      const domM = line.match(/DOM\.?\s*COM\.?\s*:?\s*(.+)$/i);
      if (domM) store.address = domM[1].trim();
    }
    if (!store.date) {
      const dateM = line.match(/FECHA\s*:?\s*(\d{2}[/-]\d{2}[/-]\d{2,4})/i) || line.match(/\b(\d{2}[/-]\d{2}[/-]\d{2,4})\b/);
      if (dateM) store.date = normalizeDateString(dateM[1]);
    }
    if (!store.time) {
      const timeM = line.match(/HORA\s*:?\s*(\d{1,2}:\d{2})/i);
      if (timeM) store.time = timeM[1].trim();
    }
    const totalM = line.match(/^(?:TOTAL(?:\s+A\s+PAGAR)?|IMPORTE\s+TOTAL)\s*:?\s*\$?\s*(\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\d+)\s*$/i);
    if (totalM) {
      store.total = parseNumberLocale(totalM[1]);
    }
  }

  return store;
}

function parseReceiptTextFallback(rawText = '', { storeHint = '' } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const store = extractStoreMetadata(lines, storeHint);
  const items = [];
  const warnings = [];
  let leadingOrphanMultiplier = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1. Verificar primero si es línea de multiplicador + marca (ej: "PAMELA 2x1299.00x UN")
    const multMatch = line.match(MULTIPLIER_LINE_RE);
    if (multMatch) {
      const brand = String(multMatch[1] || '').trim();
      const units = parseNumberLocale(multMatch[2]);
      const unitPrice = parseNumberLocale(multMatch[3]);
      if (units > 0 && unitPrice > 0) {
        if (items.length > 0) {
          const prev = items[items.length - 1];
          const expectedTotal = units * unitPrice;
          if (prev.lineTotal <= 0 || Math.abs(prev.lineTotal - expectedTotal) <= Math.max(1.5, expectedTotal * 0.02)) {
            prev.receiptUnits = units;
            prev.unitPrice = unitPrice;
            if (prev.lineTotal <= 0) prev.lineTotal = Math.round(expectedTotal * 100) / 100;
            if (brand) {
              prev.brand = brand;
              prev.name = cleanReceiptDisplayName(prev.rawName, brand);
            }
            continue;
          }
        } else if (!leadingOrphanMultiplier) {
          leadingOrphanMultiplier = { brand, receiptUnits: units, unitPrice };
          continue;
        }
      }
    }

    if (FISCAL_SKIP_RE.test(line)) continue;

    // 2. Línea estándar de ítem: [SKU] DESCRIPCIÓN PRECIO
    const itemMatch = line.match(ITEM_LINE_RE);
    if (!itemMatch) continue;

    const sku = String(itemMatch[1] || '').trim();
    const rawName = String(itemMatch[2] || '').trim();
    const lineTotal = parseNumberLocale(itemMatch[3]);

    if (!rawName || lineTotal <= 0) continue;
    if (FISCAL_SKIP_RE.test(rawName)) continue;
    // Evitar confundir encabezados tipo "Legajo: 11994" o "CP: 5539"
    if (/^(?:LEGAJO|CP|SUCURSAL|POS|TEL|INICIO|HORA|FECHA|FACTURA|CAJERO)\b/i.test(rawName)) continue;

    const qtyInfo = extractQuantityInfoFromReceiptName(rawName);
    const cleanName = cleanReceiptDisplayName(rawName);
    const category = inferCategoryFromName(`${cleanName} ${rawName}`);

    items.push({
      sku,
      rawName,
      name: cleanName || rawName,
      brand: '',
      quantity: qtyInfo.quantity,
      isPack: qtyInfo.isPack,
      receiptUnits: 1,
      unitPrice: lineTotal,
      lineTotal,
      category,
      photoIndex: 0
    });
  }

  if (items.length === 0 && lines.length > 0) {
    warnings.push('No se detectaron líneas con formato de producto y precio en el texto del ticket.');
  }

  return {
    store,
    items,
    leadingOrphanMultiplier,
    warnings
  };
}

function areReceiptItemsEquivalent(a, b) {
  if (!a || !b) return false;
  const priceDiff = Math.abs(Number(a.unitPrice || 0) - Number(b.unitPrice || 0));
  if (priceDiff > 0.02) return false;

  const skuA = String(a.sku || '').trim();
  const skuB = String(b.sku || '').trim();
  if (skuA && skuB && skuA === skuB) return true;

  const rawA = normalizeText(a.rawName || a.name || '');
  const rawB = normalizeText(b.rawName || b.name || '');
  if (rawA && rawB && rawA === rawB) return true;

  const nameA = normalizeText(a.name || '');
  const nameB = normalizeText(b.name || '');
  return Boolean(nameA && nameB && nameA === nameB);
}

function consolidateSamePhotoDuplicates(items = []) {
  const out = [];
  for (const item of items) {
    if (!item) continue;
    const clone = { ...item };
    const matchIdx = out.findIndex(existing => areReceiptItemsEquivalent(existing, clone));
    if (matchIdx > -1) {
      const target = out[matchIdx];
      target.receiptUnits = Number(target.receiptUnits || 1) + Number(clone.receiptUnits || 1);
      target.lineTotal = Math.round((Number(target.lineTotal || 0) + Number(clone.lineTotal || 0)) * 100) / 100;
      if (!target.sku && clone.sku) target.sku = clone.sku;
      if (!target.brand && clone.brand) target.brand = clone.brand;
      target.duplicateInReceipt = true;
    } else {
      out.push(clone);
    }
  }
  return out;
}

function mergeMultiPhotoReceiptPages(pages = []) {
  const store = { name: '', address: '', cuit: '', date: '', time: '', total: 0 };
  const warnings = [];
  const merged = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx] || {};
    const pStore = page.store || {};
    if (!store.name && pStore.name) store.name = String(pStore.name).trim();
    if (!store.address && pStore.address) store.address = String(pStore.address).trim();
    if (!store.cuit && pStore.cuit) store.cuit = String(pStore.cuit).trim();
    if (!store.date && pStore.date) store.date = String(pStore.date).trim();
    if (!store.time && pStore.time) store.time = String(pStore.time).trim();
    if (Number(pStore.total || 0) > 0) store.total = Number(pStore.total);

    if (Array.isArray(page.warnings)) {
      for (const w of page.warnings) {
        if (w && !warnings.includes(w)) warnings.push(w);
      }
    }

    // Continuación de multiplicador huérfano si la foto anterior cerró justo antes de "MARCA 2xPRECIO UN"
    if (page.leadingOrphanMultiplier && merged.length > 0) {
      const orphan = page.leadingOrphanMultiplier;
      const tailItem = merged[merged.length - 1];
      const expectedTotal = Number(orphan.receiptUnits || 1) * Number(orphan.unitPrice || 0);
      if (tailItem && expectedTotal > 0 && Math.abs(Number(tailItem.lineTotal || 0) - expectedTotal) <= Math.max(1.5, expectedTotal * 0.02)) {
        tailItem.receiptUnits = Number(orphan.receiptUnits);
        tailItem.unitPrice = Number(orphan.unitPrice);
        if (orphan.brand) {
          tailItem.brand = String(orphan.brand).trim();
          tailItem.name = cleanReceiptDisplayName(tailItem.rawName || tailItem.name, tailItem.brand);
        }
      }
    }

    const rawPageItems = Array.isArray(page.items)
      ? page.items.map(it => ({ ...it, photoIndex: it.photoIndex ?? page.photoIndex ?? pIdx }))
      : [];
    if (rawPageItems.length === 0) continue;

    // Deduplicar solapamiento de borde entre el final de la página previa y el inicio de esta página
    let startOffset = 0;
    if (merged.length > 0) {
      const prevTail = merged.slice(-3);
      const maxOverlap = Math.min(prevTail.length, rawPageItems.length);
      for (let k = maxOverlap; k >= 1; k--) {
        const tailSlice = prevTail.slice(prevTail.length - k);
        const headSlice = rawPageItems.slice(0, k);
        const allMatch = tailSlice.every((tItem, idx) => areReceiptItemsEquivalent(tItem, headSlice[idx]));
        if (allMatch) {
          startOffset = k;
          warnings.push(`Se omitieron ${k} línea(s) solapadas entre la foto ${pIdx} y la foto ${pIdx + 1}.`);
          break;
        }
      }
    }

    const nonOverlapItems = rawPageItems.slice(startOffset);
    const consolidatedPage = consolidateSamePhotoDuplicates(nonOverlapItems);

    for (const item of consolidatedPage) {
      // Si el mismo producto aparece también más abajo en otra foto fuera del solapamiento, consolidar
      const existingIdx = merged.findIndex(m => areReceiptItemsEquivalent(m, item));
      if (existingIdx > -1) {
        const target = merged[existingIdx];
        target.receiptUnits = Number(target.receiptUnits || 1) + Number(item.receiptUnits || 1);
        target.lineTotal = Math.round((Number(target.lineTotal || 0) + Number(item.lineTotal || 0)) * 100) / 100;
        target.duplicateInReceipt = true;
      } else {
        merged.push(item);
      }
    }
  }

  return { store, items: merged, warnings };
}

function buildReceiptCatalogLookup(catalogProducts = [], coupleId = 0) {
  const ordered = (catalogProducts || []).slice().sort((a, b) => {
    const aOwn = Number(a.couple_id) === Number(coupleId) ? 0 : 1;
    const bOwn = Number(b.couple_id) === Number(coupleId) ? 0 : 1;
    return aOwn - bOwn || Number(b.id) - Number(a.id);
  });

  const bySku = new Map();
  const byName = new Map();
  const list = [];

  for (const p of ordered) {
    if (!p) continue;
    const sku = normalizeText(p.barcode || '');
    const normName = normalizeText(p.name || '');
    if (sku && sku.length >= 4 && !bySku.has(sku)) bySku.set(sku, p);
    if (normName && !byName.has(normName)) byName.set(normName, p);
    if (normName) list.push({ normName, product: p });
  }

  return { bySku, byName, list };
}

function findCatalogMatchForReceiptItem(item, lookup) {
  const skuNorm = normalizeText(item.sku || '');
  if (skuNorm && skuNorm.length >= 4 && lookup.bySku.has(skuNorm)) {
    return lookup.bySku.get(skuNorm);
  }

  const nameNorm = normalizeText(item.name || '');
  const rawNorm = normalizeText(item.rawName || '');
  if (nameNorm && lookup.byName.has(nameNorm)) return lookup.byName.get(nameNorm);
  if (rawNorm && lookup.byName.has(rawNorm)) return lookup.byName.get(rawNorm);

  const probe = nameNorm.length >= 5 ? nameNorm : rawNorm;
  if (probe.length >= 5) {
    const partialMatches = lookup.list.filter(
      entry => entry.normName.length >= 5 && (entry.normName.includes(probe) || probe.includes(entry.normName))
    );
    if (partialMatches.length === 1) return partialMatches[0].product;
  }

  return null;
}

function matchReceiptItemsWithCatalog(items = [], catalogProducts = [], coupleId = 0) {
  const lookup = buildReceiptCatalogLookup(catalogProducts, coupleId);

  return (items || []).map((item, idx) => {
    const unitPrice = parseNumberLocale(item.unitPrice ?? item.price ?? item.lineTotal ?? 0);
    const receiptUnits = Math.max(0.01, Number(item.receiptUnits || 1) || 1);
    const lineTotal = parseNumberLocale(item.lineTotal ?? unitPrice * receiptUnits);
    const matched = findCatalogMatchForReceiptItem(item, lookup);

    let matchStatus = 'new';
    let commitAction = 'create';
    let matchedProduct = null;

    if (matched) {
      const canEdit = Number(matched.couple_id) === Number(coupleId);
      const currentPrice = Number(matched.price || 0);
      const priceDiff = Math.abs(currentPrice - unitPrice);
      matchedProduct = {
        id: matched.id,
        name: matched.name,
        price: currentPrice,
        category: matched.category || 'General',
        store_location: matched.store_location || '',
        visibility: matched.visibility === 'public' ? 'public' : 'private',
        can_edit: canEdit
      };

      if (priceDiff < 0.01) {
        matchStatus = 'existing_same';
        commitAction = 'skip';
      } else {
        matchStatus = 'existing_price_diff';
        commitAction = canEdit ? 'update_price' : 'create';
      }
    }

    return {
      index: idx,
      sku: String(item.sku || '').trim(),
      rawName: String(item.rawName || item.name || '').trim(),
      name: String(item.name || item.rawName || '').trim(),
      brand: String(item.brand || '').trim(),
      quantity: String(item.quantity || extractQuantityFromReceiptName(item.rawName || item.name) || '1').trim() || '1',
      isPack: Boolean(item.isPack),
      receiptUnits,
      unitPrice,
      lineTotal,
      category: String(item.category || inferCategoryFromName(`${item.name || ''} ${item.rawName || ''}`) || 'General').trim() || 'General',
      photoIndex: Number(item.photoIndex || 0),
      duplicateInReceipt: Boolean(item.duplicateInReceipt),
      matchStatus,
      matchedProduct,
      commitAction,
      included: commitAction !== 'skip'
    };
  });
}

module.exports = {
  inferCategoryFromName,
  extractQuantityFromReceiptName,
  extractQuantityInfoFromReceiptName,
  parseNumberLocale,
  cleanReceiptDisplayName,
  parseReceiptTextFallback,
  mergeMultiPhotoReceiptPages,
  matchReceiptItemsWithCatalog
};
