const { normalizeText } = require('./keep-importer');

const KNOWN_STORE_PATTERNS = [
  { pattern: /\bTADICOR(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,4}/i, fallback: 'Tadicor' },
  { pattern: /\bVEA(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,5}/i, fallback: 'Vea' },
  { pattern: /\bCARREFOUR(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,3}/i, fallback: 'Carrefour' },
  { pattern: /\bCHANGOMAS(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,3}/i, fallback: 'ChangoMas' },
  { pattern: /\bCOTO(?:\s+C\.?I\.?C\.?S\.?A\.?)?/i, fallback: 'Coto' },
  { pattern: /\bJUMBO(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,3}/i, fallback: 'Jumbo' },
  { pattern: /\bDISCO(?:\s+[A-ZÁÉÍÓÚÑ0-9]+){0,3}/i, fallback: 'Disco' },
  { pattern: /\bDIA\s*%/i, fallback: 'Día' },
  { pattern: /\bWALMART\b/i, fallback: 'Walmart' },
  { pattern: /\bMAKRO\b/i, fallback: 'Makro' },
  { pattern: /\bYAGUAR\b/i, fallback: 'Yaguar' },
  { pattern: /\bVITAL\b/i, fallback: 'Vital' },
  { pattern: /\bMAXICONSUMO\b/i, fallback: 'Maxiconsumo' },
  { pattern: /\bATOMO\b/i, fallback: 'Átomo' }
];

const FISCAL_SKIP_RE =
  /^(?:FACTURA\b|TICKET\b|CUIT\b|ING\.?\s*BRUTOS|IIBB\b|COD\.?\s*VALID|INICIO\s*ACT(?:IVIDAD)?|DOM\.?\s*(?:FISC|COM|LEGAL)|SUCURSAL\b|POS\s*:|CAJERO\b|LEGAJO\b|FECHA\b|HORA\b|[-=*_]{3,}|DETALLE\b|CONSUMIDOR\s+FINAL\b|NRO\.?\s*(?:COMP|TIENDA|CAJA|TICKET)\b|COND\.?\s*VENTA\b|IVA\s+RESPONSABLE\b|CENCOSUD\s+S\.?A\.?|(?:OPEN\s+)?MALL\s*$|MENDOZA(?:\s+MENDOZA)?\s*$|SUB\s*TOTAL\b|DESCUENTOS\s*$|TOTAL\b|IVA\b|NETO\b|EFECTIVO\b|TARJETA\b|DEBITO\b|CREDITO\b|VISA\b|MASTERCARD\b|FIRSTDATA\b|MERCADO\s+PAGO\b|CAMBIO\b|VUELTO\b|CAE\b|VTO\.?\s*CAE|ORIGINAL\b|DUPLICADO\b|GRACIAS\b|DINOSAURIO\s+S\.?A\.?)/i;

const FOOTER_START_RE =
  /^(?:SUB\s*TOTAL(?:\s+SIN\s+DESCUENTOS)?\b|DESCUENTOS\s*$|TOTAL\s+DESCUENTOS\b|TOTAL(?:\s+A\s+PAGAR)?\s*:?\s*\$?\s*\d|REGIMEN\s+DE\s+TRANSPARENCIA\b|IVA\s+CONTENIDO\b|OTROS\s+IMPUESTOS\b|IMP\.?\s*INTERNOS\b|CENCOSUD\s+(?:MASTERCARD|VISA)\b|FIRSTDATA\b|COMPROBANTE\s+DIGITAL\b|REFERENCIA\s+ELECTRONICA\b)/i;

const CENCOSUD_DETAIL_RE =
  /^\s*(\d+(?:[.,]\d+)?)\s*[xX*]\s*(\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{1,2})?)\s*\/\s*(\d{4,14})\s+(\$?\s*\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\$?\s*\d+)\s*$/;

const DISCOUNT_LINE_RE =
  /^\s*([A-ZÁÉÍÓÚÑ0-9.%\/\-\s]{2,40}?)\s+(-\s*\$?\s*\d+(?:[.,]\d{3})*(?:[.,]\d{2})|-\s*\d+)\s*$/i;

const MULTIPLIER_LINE_RE =
  /^\s*(?:([A-ZÁÉÍÓÚÑ0-9.\-&\s]{2,32}?)\s+)?(\d+(?:[.,]\d+)?)\s*[xX*]\s*(\d+(?:[.,]\d{1,2})?)\s*[xX]?\s*(UN|U|UNI|UNID|KG|GR|G|LT|L)?\s*$/i;

const ITEM_LINE_RE =
  /^\s*(?:(\d{4,13})\s+)?(.+?)\s+(\$?\s*\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\$?\s*\d+)\s*$/;

const CATEGORY_RULES = [
  {
    category: 'Frutas y verduras',
    keywords: [
      'fruta', 'verdura', 'verduleria', 'papa', 'patata', 'tomate', 'manzana', 'banana',
      'lechuga', 'repollada', 'radicheta', 'acelga', 'brocoli', 'choclo', 'batata',
      'cebolla', 'zanahoria', 'naranja', 'limon', 'mandarina', 'palta', 'zapallo',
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
    keywords: [
      'carne', 'molida', 'novillo', 'vacio', 'bife', 'cuadril', 'nalga', 'pechuga',
      'pollo', 'asado', 'milanesa', 'jamon', 'salame', 'bondiola', 'cerdo', 'picada', 'hamburguesa', 'salchicha'
    ]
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

function parseQuantityNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 1000) / 1000 : 0;
  }
  const str = String(raw || '').replace(/\s+/g, '').trim();
  if (!str) return 0;

  let normalized = str;
  if (str.includes(',') && !str.includes('.')) {
    normalized = str.replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(str)) {
    normalized = str.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(str)) {
    normalized = str.replace(/\./g, '').replace(',', '.');
  }

  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 1000) / 1000 : 0;
}

function roundMoney(val) {
  return Math.round(Number(val || 0) * 100) / 100;
}

const COMPILED_CATEGORY_RULES = CATEGORY_RULES.map(rule => ({
  category: rule.category,
  matchers: rule.keywords.map(rawKw => {
    const kw = rawKw.trim();
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exactWord = /^[a-z]+$/i.test(kw) && kw.length <= 4;
    return exactWord
      ? new RegExp(`(?:^|[^a-z0-9])${escaped}(?:s|es)?(?:$|[^a-z0-9])`)
      : new RegExp(`(?:^|[^a-z0-9])${escaped}`);
  })
}));

function inferCategoryFromName(name = '') {
  const norm = normalizeText(name);
  if (!norm) return 'General';
  for (const rule of COMPILED_CATEGORY_RULES) {
    for (const re of rule.matchers) {
      if (re.test(norm)) return rule.category;
    }
  }
  return 'General';
}

function extractQuantityInfoFromReceiptName(rawName = '') {
  const src = String(rawName || '').trim();
  if (!src) return { quantity: '1', isPack: false, measureValue: null, measureUnit: '' };

  // Pack explícito tipo "X 6 UN", "X6UN", "6 UNID"
  const packMatch = src.match(/(?:^|[\s.xX*])(\d{1,3})\s*(?:UN|UNID|U)\b/i);
  if (packMatch) {
    const count = Number(packMatch[1]);
    if (count > 1) return { quantity: `${count} un`, isPack: true, measureValue: count, measureUnit: 'un' };
    if (count === 1) return { quantity: '1 un', isPack: false, measureValue: 1, measureUnit: 'un' };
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
        const liters = Number((rawNum / 1000).toFixed(2));
        return { quantity: `${liters}L`, isPack: false, measureValue: liters, measureUnit: 'L' };
      }
      unit = 'L';
    }
    if (rawNum > 0) return { quantity: `${rawNum}${unit}`, isPack: false, measureValue: rawNum, measureUnit: unit };
  }

  // Números pegados al final sin unidad (ej. CCH160, VENEZX600, FO.250, POM.2250, 450C)
  const trailingMlOrLMatch = src.match(/[\s.xX*](\d{3,4})\s*C?$/i);
  if (trailingMlOrLMatch) {
    const val = Number(trailingMlOrLMatch[1]);
    if (val >= 1500 && val <= 5000 && val % 50 === 0) {
      const liters = Number((val / 1000).toFixed(2));
      return { quantity: `${liters}L`, isPack: false, measureValue: liters, measureUnit: 'L' };
    }
    if (val >= 100 && val <= 1000) {
      const upper = src.toUpperCase();
      const likelyLiquid = /(COCA|AGUA|JUGO|VINAG|ACEITE|GASEOSA|GA\.|CERVEZA|POM|POMELO)/.test(upper);
      const unit = likelyLiquid ? 'ml' : 'g';
      return { quantity: `${val}${unit}`, isPack: false, measureValue: val, measureUnit: unit };
    }
  }

  return { quantity: '1', isPack: false, measureValue: null, measureUnit: '' };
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

function cleanCencosudTitle(rawTitle = '') {
  let clean = String(rawTitle || '')
    .replace(/\(\s*\d+(?:[.,]\d+)?\s*\)\s*$/g, '')
    .replace(/\bS\s*\/\s*E(?:\s+1(?:\s*KG)?)?\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';

  return clean
    .split(' ')
    .map(tok => {
      if (!tok) return '';
      if (/^(?:x?\d+(?:[.,]\d+)?(?:g|gr|kg|ml|cc|l|un)?|gr\.?)$/i.test(tok)) return tok.toLowerCase();
      return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
    })
    .filter(Boolean)
    .join(' ');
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
    subtotal: 0,
    totalDiscounts: 0,
    total: 0
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!store.name) {
      for (const entry of KNOWN_STORE_PATTERNS) {
        const m = line.match(entry.pattern);
        if (m) {
          let rawStore = m[0].trim();
          const nextLine = String(lines[i + 1] || '').trim();
          if (nextLine && /^(?:MALL|PLAZA|SHOPPING|CENTRO|OPEN\s+MALL)$/i.test(nextLine)) {
            rawStore = `${rawStore} ${nextLine}`;
          }
          store.name = rawStore
            .split(/\s+/)
            .map(w => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''))
            .join(' ');
          break;
        }
      }
      if (!store.name && /\bCENCOSUD\b/i.test(line)) {
        store.name = 'Cencosud';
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
    if (!store.date && !/INICIO\s*ACT/i.test(line)) {
      const dateM = line.match(/FECHA\s*:?\s*(\d{2}[/-]\d{2}[/-]\d{2,4})/i) || line.match(/\b(\d{2}[/-]\d{2}[/-]\d{2,4})\b/);
      if (dateM) store.date = normalizeDateString(dateM[1]);
    }
    if (!store.time) {
      const timeM =
        line.match(/HORA\s*:?\s*(\d{1,2}:\d{2})/i) ||
        line.match(/\b\d{2}[/-]\d{2}[/-]\d{2,4}\s+(\d{1,2}:\d{2})(?::\d{2})?\b/);
      if (timeM) store.time = timeM[1].trim();
    }
    const subtotalM = line.match(/^SUB\s*TOTAL(?:\s+SIN\s+DESCUENTOS)?\s*:?\s*\$?\s*(\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\d+)\s*$/i);
    if (subtotalM) {
      store.subtotal = parseNumberLocale(subtotalM[1]);
    }
    const totalDiscM = line.match(/^TOTAL\s+DESCUENTOS\s*:?\s*-?\s*\$?\s*(\d+(?:[.,]\d{3})*(?:[.,]\d{2})|\d+)\s*$/i);
    if (totalDiscM) {
      store.totalDiscounts = parseNumberLocale(totalDiscM[1]);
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
  let leadingOrphanCencosudDetail = null;
  let leadingOrphanDiscount = null;
  let pendingTitleLine = null;
  let sawBodyStart = false;
  let inFooter = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^(?:FACTURA\b|CONSUMIDOR\s+FINAL\b|DETALLE\b)/i.test(line)) {
      sawBodyStart = true;
      continue;
    }

    if ((items.length > 0 || sawBodyStart) && FOOTER_START_RE.test(line)) {
      inFooter = true;
      pendingTitleLine = null;
      continue;
    }
    if (inFooter) continue;

    // 1. Verificar si es línea de descuento negativo (ej: "ANSES -121.28", "2do al 80% BONOBON -1,192.00")
    const discMatch = line.match(DISCOUNT_LINE_RE);
    if (discMatch) {
      const label = String(discMatch[1] || '').trim();
      const amount = parseNumberLocale(String(discMatch[2] || '').replace('-', ''));
      if (label && amount > 0) {
        if (items.length > 0) {
          const prev = items[items.length - 1];
          prev.discountAmount = roundMoney((prev.discountAmount || 0) + amount);
          prev.discountLabel = prev.discountLabel ? `${prev.discountLabel} + ${label}` : label;
          prev.netLineTotal = Math.max(0, roundMoney(prev.lineTotal - prev.discountAmount));
          prev.discountedUnitPrice = Math.max(0, roundMoney(prev.netLineTotal / (prev.receiptUnits || 1)));
        } else if (!pendingTitleLine && !leadingOrphanDiscount) {
          leadingOrphanDiscount = { label, amount };
        }
      }
      pendingTitleLine = null;
      continue;
    }

    // 2. Verificar si es línea de detalle Cencosud: "0,814x1,490.00 / 91201  1,212.86" o "2x1,490.00 / 7790040143654  2,980.00"
    const cencosudMatch = line.match(CENCOSUD_DETAIL_RE);
    if (cencosudMatch) {
      const receiptUnits = parseQuantityNumber(cencosudMatch[1]);
      const unitPrice = parseNumberLocale(cencosudMatch[2]);
      const sku = String(cencosudMatch[3] || '').trim();
      const lineTotal = parseNumberLocale(cencosudMatch[4]);

      if (receiptUnits > 0 && unitPrice > 0) {
        if (pendingTitleLine) {
          const isWeighted =
            Math.abs(receiptUnits - Math.round(receiptUnits)) > 0.0001 ||
            /\b(?:S\s*\/\s*E\s*1(?:\s*KG)?|1\s*KG)\b/i.test(pendingTitleLine);
          const cleanName = cleanCencosudTitle(pendingTitleLine);
          const qtyInfo = isWeighted
            ? { quantity: '1 kg', isPack: false, measureValue: 1, measureUnit: 'kg' }
            : extractQuantityInfoFromReceiptName(pendingTitleLine);
          const category = inferCategoryFromName(`${cleanName} ${pendingTitleLine}`);

          items.push({
            sku,
            rawName: pendingTitleLine,
            name: cleanName || pendingTitleLine,
            brand: '',
            quantity: qtyInfo.quantity,
            measureValue: qtyInfo.measureValue,
            measureUnit: qtyInfo.measureUnit,
            isPack: qtyInfo.isPack,
            unitMeasure: isWeighted ? 'kg' : 'un',
            receiptUnits,
            unitPrice,
            lineTotal: lineTotal > 0 ? lineTotal : roundMoney(receiptUnits * unitPrice),
            discountAmount: 0,
            discountLabel: '',
            netLineTotal: lineTotal > 0 ? lineTotal : roundMoney(receiptUnits * unitPrice),
            discountedUnitPrice: unitPrice,
            category,
            photoIndex: 0
          });
          pendingTitleLine = null;
          continue;
        } else if (items.length === 0 && !leadingOrphanCencosudDetail) {
          leadingOrphanCencosudDetail = {
            sku,
            receiptUnits,
            unitPrice,
            lineTotal: lineTotal > 0 ? lineTotal : roundMoney(receiptUnits * unitPrice)
          };
          continue;
        }
      }
    }

    // 3. Verificar si es línea de multiplicador + marca estilo Tadicor (ej: "PAMELA 2x1299.00x UN")
    const multMatch = line.match(MULTIPLIER_LINE_RE);
    if (multMatch) {
      const brand = String(multMatch[1] || '').trim();
      const units = parseQuantityNumber(multMatch[2]);
      const unitPrice = parseNumberLocale(multMatch[3]);
      if (units > 0 && unitPrice > 0) {
        if (items.length > 0 && !pendingTitleLine) {
          const prev = items[items.length - 1];
          const expectedTotal = units * unitPrice;
          if (prev.lineTotal <= 0 || Math.abs(prev.lineTotal - expectedTotal) <= Math.max(1.5, expectedTotal * 0.02)) {
            prev.receiptUnits = units;
            prev.unitPrice = unitPrice;
            prev.discountedUnitPrice = prev.discountAmount
              ? Math.max(0, roundMoney((prev.lineTotal - prev.discountAmount) / units))
              : unitPrice;
            if (prev.lineTotal <= 0) {
              prev.lineTotal = roundMoney(expectedTotal);
              prev.netLineTotal = Math.max(0, roundMoney(prev.lineTotal - (prev.discountAmount || 0)));
            }
            if (brand) {
              prev.brand = brand;
              prev.name = cleanReceiptDisplayName(prev.rawName, brand);
            }
            continue;
          }
        } else if (items.length === 0 && !pendingTitleLine && !leadingOrphanMultiplier) {
          leadingOrphanMultiplier = { brand, receiptUnits: units, unitPrice };
          continue;
        }
      }
    }

    if (FISCAL_SKIP_RE.test(line)) {
      pendingTitleLine = null;
      continue;
    }

    // 4. Línea estándar de ítem de 1 línea: [SKU] DESCRIPCIÓN PRECIO
    const itemMatch = line.match(ITEM_LINE_RE);
    if (itemMatch) {
      const sku = String(itemMatch[1] || '').trim();
      const rawName = String(itemMatch[2] || '').trim();
      const lineTotal = parseNumberLocale(itemMatch[3]);

      const looksLikeTaxMetaTitle = /\(\s*\d+(?:[.,]\d+)?\s*\)\s*$/.test(line);
      if (
        !looksLikeTaxMetaTitle &&
        rawName &&
        lineTotal > 0 &&
        !FISCAL_SKIP_RE.test(rawName) &&
        !/^(?:LEGAJO|CP|SUCURSAL|POS|TEL|INICIO|HORA|FECHA|FACTURA|CAJERO|NRO)\b/i.test(rawName)
      ) {
        pendingTitleLine = null;
        const qtyInfo = extractQuantityInfoFromReceiptName(rawName);
        const cleanName = cleanReceiptDisplayName(rawName);
        const category = inferCategoryFromName(`${cleanName} ${rawName}`);

        items.push({
          sku,
          rawName,
          name: cleanName || rawName,
          brand: '',
          quantity: qtyInfo.quantity,
          measureValue: qtyInfo.measureValue,
          measureUnit: qtyInfo.measureUnit,
          isPack: qtyInfo.isPack,
          unitMeasure: 'un',
          receiptUnits: 1,
          unitPrice: lineTotal,
          lineTotal,
          discountAmount: 0,
          discountLabel: '',
          netLineTotal: lineTotal,
          discountedUnitPrice: lineTotal,
          category,
          photoIndex: 0
        });
        continue;
      }
    }

    // 5. Posible línea título descriptiva (Cencosud) sin precio al final: esperar la línea "cant x precio / sku  subtotal"
    if (/[a-zA-ZÁÉÍÓÚÑáéíóúñ]{3,}/.test(line) && line.length >= 4 && !/[:=]{2,}/.test(line)) {
      pendingTitleLine = line;
    } else {
      pendingTitleLine = null;
    }
  }

  if (items.length === 0 && !leadingOrphanCencosudDetail && !pendingTitleLine && lines.length > 0) {
    warnings.push('No se detectaron líneas con formato de producto y precio en el texto del ticket.');
  }

  return {
    store,
    items,
    leadingOrphanMultiplier,
    leadingOrphanCencosudDetail,
    leadingOrphanDiscount,
    trailingPendingTitle: pendingTitleLine,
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
      target.receiptUnits = Math.round((Number(target.receiptUnits || 1) + Number(clone.receiptUnits || 1)) * 1000) / 1000;
      target.lineTotal = roundMoney(Number(target.lineTotal || 0) + Number(clone.lineTotal || 0));
      target.discountAmount = roundMoney(Number(target.discountAmount || 0) + Number(clone.discountAmount || 0));
      target.netLineTotal = Math.max(0, roundMoney(target.lineTotal - target.discountAmount));
      target.discountedUnitPrice = Math.max(0, roundMoney(target.netLineTotal / (target.receiptUnits || 1)));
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
  const store = { name: '', address: '', cuit: '', date: '', time: '', subtotal: 0, totalDiscounts: 0, total: 0 };
  const warnings = [];
  const merged = [];
  let prevPendingTitle = null;

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx] || {};
    const pStore = page.store || {};
    if (!store.name && pStore.name) store.name = String(pStore.name).trim();
    if (!store.address && pStore.address) store.address = String(pStore.address).trim();
    if (!store.cuit && pStore.cuit) store.cuit = String(pStore.cuit).trim();
    if (!store.date && pStore.date) store.date = String(pStore.date).trim();
    if (!store.time && pStore.time) store.time = String(pStore.time).trim();
    if (Number(pStore.subtotal || 0) > 0) store.subtotal = Number(pStore.subtotal);
    if (Number(pStore.totalDiscounts || 0) > 0) store.totalDiscounts = Number(pStore.totalDiscounts);
    if (Number(pStore.total || 0) > 0) store.total = Number(pStore.total);

    if (Array.isArray(page.warnings)) {
      for (const w of page.warnings) {
        if (w && !warnings.includes(w)) warnings.push(w);
      }
    }

    // Unión Cencosud entre fotos: título al final de la foto anterior + detalle "cant x precio / sku  subtotal" al inicio de esta foto
    if (prevPendingTitle && page.leadingOrphanCencosudDetail) {
      const d = page.leadingOrphanCencosudDetail;
      const isWeighted =
        Math.abs(d.receiptUnits - Math.round(d.receiptUnits)) > 0.0001 ||
        /\b(?:S\s*\/\s*E\s*1(?:\s*KG)?|1\s*KG)\b/i.test(prevPendingTitle);
      const cleanName = cleanCencosudTitle(prevPendingTitle);
      const qtyInfo = isWeighted
        ? { quantity: '1 kg', isPack: false, measureValue: 1, measureUnit: 'kg' }
        : extractQuantityInfoFromReceiptName(prevPendingTitle);
      merged.push({
        sku: d.sku,
        rawName: prevPendingTitle,
        name: cleanName || prevPendingTitle,
        brand: '',
        quantity: qtyInfo.quantity,
        measureValue: qtyInfo.measureValue,
        measureUnit: qtyInfo.measureUnit,
        isPack: qtyInfo.isPack,
        unitMeasure: isWeighted ? 'kg' : 'un',
        receiptUnits: d.receiptUnits,
        unitPrice: d.unitPrice,
        lineTotal: d.lineTotal,
        discountAmount: 0,
        discountLabel: '',
        netLineTotal: d.lineTotal,
        discountedUnitPrice: d.unitPrice,
        category: inferCategoryFromName(`${cleanName} ${prevPendingTitle}`),
        photoIndex: Math.max(0, pIdx - 1)
      });
      prevPendingTitle = null;
    }

    // Descuento huérfano al inicio de la foto siguiente perteneciente al último ítem de la foto previa
    if (page.leadingOrphanDiscount && merged.length > 0) {
      const disc = page.leadingOrphanDiscount;
      const tailItem = merged[merged.length - 1];
      tailItem.discountAmount = roundMoney((tailItem.discountAmount || 0) + Number(disc.amount || 0));
      tailItem.discountLabel = tailItem.discountLabel ? `${tailItem.discountLabel} + ${disc.label}` : disc.label;
      tailItem.netLineTotal = Math.max(0, roundMoney(tailItem.lineTotal - tailItem.discountAmount));
      tailItem.discountedUnitPrice = Math.max(0, roundMoney(tailItem.netLineTotal / (tailItem.receiptUnits || 1)));
    }

    // Continuación de multiplicador huérfano si la foto anterior cerró justo antes de "MARCA 2xPRECIO UN"
    if (page.leadingOrphanMultiplier && merged.length > 0) {
      const orphan = page.leadingOrphanMultiplier;
      const tailItem = merged[merged.length - 1];
      const expectedTotal = Number(orphan.receiptUnits || 1) * Number(orphan.unitPrice || 0);
      if (tailItem && expectedTotal > 0 && Math.abs(Number(tailItem.lineTotal || 0) - expectedTotal) <= Math.max(1.5, expectedTotal * 0.02)) {
        tailItem.receiptUnits = Number(orphan.receiptUnits);
        tailItem.unitPrice = Number(orphan.unitPrice);
        tailItem.discountedUnitPrice = tailItem.discountAmount
          ? Math.max(0, roundMoney((tailItem.lineTotal - tailItem.discountAmount) / tailItem.receiptUnits))
          : Number(orphan.unitPrice);
        if (orphan.brand) {
          tailItem.brand = String(orphan.brand).trim();
          tailItem.name = cleanReceiptDisplayName(tailItem.rawName || tailItem.name, tailItem.brand);
        }
      }
    }

    prevPendingTitle = page.trailingPendingTitle || null;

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
        target.receiptUnits = Math.round((Number(target.receiptUnits || 1) + Number(item.receiptUnits || 1)) * 1000) / 1000;
        target.lineTotal = roundMoney(Number(target.lineTotal || 0) + Number(item.lineTotal || 0));
        target.discountAmount = roundMoney(Number(target.discountAmount || 0) + Number(item.discountAmount || 0));
        target.netLineTotal = Math.max(0, roundMoney(target.lineTotal - target.discountAmount));
        target.discountedUnitPrice = Math.max(0, roundMoney(target.netLineTotal / (target.receiptUnits || 1)));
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
    const receiptUnits = Math.max(0.001, parseQuantityNumber(item.receiptUnits || 1) || 1);
    const lineTotal = parseNumberLocale(item.lineTotal ?? unitPrice * receiptUnits);
    const discountAmount = parseNumberLocale(item.discountAmount || 0);
    const netLineTotal = item.netLineTotal !== undefined
      ? parseNumberLocale(item.netLineTotal)
      : Math.max(0, roundMoney(lineTotal - discountAmount));
    const discountedUnitPrice = item.discountedUnitPrice !== undefined
      ? parseNumberLocale(item.discountedUnitPrice)
      : Math.max(0, roundMoney(netLineTotal / receiptUnits));
    const unitMeasure = item.unitMeasure === 'kg' ? 'kg' : 'un';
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

    const qtyVal = String(item.quantity || extractQuantityFromReceiptName(item.rawName || item.name) || '1').trim() || '1';
    const inferredMeasure = extractQuantityInfoFromReceiptName(item.rawName || item.name || qtyVal);
    const rawMVal = item.measureValue ?? item.measure_value ?? inferredMeasure.measureValue;
    const rawMUnit = String(item.measureUnit ?? item.measure_unit ?? inferredMeasure.measureUnit ?? '').trim();
    const mVal = rawMVal !== null && rawMVal !== undefined && rawMVal !== '' && Number.isFinite(Number(rawMVal)) && Number(rawMVal) > 0
      ? Number(rawMVal)
      : null;

    return {
      index: idx,
      sku: String(item.sku || '').trim(),
      rawName: String(item.rawName || item.name || '').trim(),
      name: String(item.name || item.rawName || '').trim(),
      brand: String(item.brand || '').trim(),
      quantity: qtyVal,
      measureValue: mVal,
      measureUnit: mVal !== null ? rawMUnit : '',
      isPack: Boolean(item.isPack),
      receiptUnits,
      unitMeasure,
      unitPrice,
      lineTotal,
      discountAmount,
      discountLabel: String(item.discountLabel || '').trim(),
      netLineTotal,
      discountedUnitPrice,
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

function normalizeOcrBox(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const text = String(entry.text || '').trim();
  if (!text) return null;
  const conf = entry.confidence !== undefined ? Number(entry.confidence) : 1;
  if (Number.isFinite(conf) && conf < 0.15) return null;

  const rawBox = entry.bbox ?? entry.box ?? entry.rect;
  let x1 = 0;
  let y1 = 0;
  let x2 = 0;
  let y2 = 0;

  if (Array.isArray(rawBox)) {
    if (rawBox.length === 4 && rawBox.every(v => typeof v === 'number' || typeof v === 'string')) {
      [x1, y1, x2, y2] = rawBox.map(Number);
    } else if (rawBox.length >= 4 && Array.isArray(rawBox[0])) {
      const xs = rawBox.map(pt => Number(pt[0]));
      const ys = rawBox.map(pt => Number(pt[1]));
      x1 = Math.min(...xs);
      x2 = Math.max(...xs);
      y1 = Math.min(...ys);
      y2 = Math.max(...ys);
    } else {
      return null;
    }
  } else if (rawBox && typeof rawBox === 'object') {
    if (rawBox.left !== undefined || rawBox.right !== undefined) {
      x1 = Number(rawBox.left || 0);
      y1 = Number(rawBox.top || 0);
      x2 = Number(rawBox.right ?? x1 + Number(rawBox.width || 0));
      y2 = Number(rawBox.bottom ?? y1 + Number(rawBox.height || 0));
    } else {
      x1 = Number(rawBox.x || 0);
      y1 = Number(rawBox.y || 0);
      x2 = x1 + Number(rawBox.width || 0);
      y2 = y1 + Number(rawBox.height || 0);
    }
  } else {
    return null;
  }

  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  const w = Math.max(1, x2 - x1);
  const h = Math.max(1, y2 - y1);
  return {
    text,
    x1,
    y1,
    x2,
    y2,
    w,
    h,
    cx: (x1 + x2) / 2,
    cy: (y1 + y2) / 2,
    confidence: Number.isFinite(conf) ? conf : 1
  };
}

function reconstructRowsFromOcrBoxes(lines = []) {
  const boxes = (Array.isArray(lines) ? lines : []).map(normalizeOcrBox).filter(Boolean);
  if (boxes.length === 0) return '';

  boxes.sort((a, b) => a.cy - b.cy || a.x1 - b.x1);
  const rows = [];

  for (const box of boxes) {
    let targetRow = null;
    const lastRow = rows[rows.length - 1];
    if (lastRow) {
      const tol = Math.max(8, 0.55 * Math.max(lastRow.avgH, box.h));
      if (Math.abs(box.cy - lastRow.avgCy) <= tol) {
        targetRow = lastRow;
      }
    }

    if (targetRow) {
      const n = targetRow.boxes.length;
      targetRow.avgCy = (targetRow.avgCy * n + box.cy) / (n + 1);
      targetRow.avgH = (targetRow.avgH * n + box.h) / (n + 1);
      targetRow.boxes.push(box);
    } else {
      rows.push({
        avgCy: box.cy,
        avgH: box.h,
        boxes: [box]
      });
    }
  }

  return rows
    .map(row => {
      row.boxes.sort((a, b) => a.x1 - b.x1);
      let out = '';
      for (let i = 0; i < row.boxes.length; i++) {
        const curr = row.boxes[i];
        if (i === 0) {
          out = curr.text;
        } else {
          const prev = row.boxes[i - 1];
          const gap = curr.x1 - prev.x2;
          const sep = gap > Math.max(16, row.avgH * 1.1) ? '   ' : ' ';
          out += sep + curr.text;
        }
      }
      return out.trim();
    })
    .filter(Boolean)
    .join('\n');
}

function parseMultiPageOcrPayload(ocrPages = [], { storeHint = '' } = {}) {
  const pagesList = (Array.isArray(ocrPages) ? ocrPages : [])
    .slice(0, 8)
    .map((p, idx) => ({
      ...p,
      photoIndex: Number.isInteger(Number(p?.photoIndex)) ? Number(p.photoIndex) : idx
    }))
    .sort((a, b) => a.photoIndex - b.photoIndex);

  const parsedPages = [];
  const rawParts = [];

  for (const page of pagesList) {
    const pageText =
      Array.isArray(page.lines) && page.lines.length > 0
        ? reconstructRowsFromOcrBoxes(page.lines)
        : String(page.rawText || '').trim();
    if (pageText) rawParts.push(pageText);

    const parsed = parseReceiptTextFallback(pageText, { storeHint });
    parsedPages.push({
      photoIndex: page.photoIndex,
      ...parsed
    });
  }

  const merged = mergeMultiPhotoReceiptPages(parsedPages);
  return {
    store: merged.store,
    items: merged.items,
    rawText: rawParts.join('\n').trim(),
    warnings: merged.warnings,
    pagesProcessed: pagesList.length
  };
}

module.exports = {
  inferCategoryFromName,
  extractQuantityFromReceiptName,
  extractQuantityInfoFromReceiptName,
  parseNumberLocale,
  parseQuantityNumber,
  cleanReceiptDisplayName,
  cleanCencosudTitle,
  parseReceiptTextFallback,
  mergeMultiPhotoReceiptPages,
  matchReceiptItemsWithCatalog,
  normalizeOcrBox,
  reconstructRowsFromOcrBoxes,
  parseMultiPageOcrPayload
};
