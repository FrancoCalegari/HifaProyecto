const KNOWN_SECTIONS = new Set([
  'limpieza',
  'frios comida',
  'secos comida',
  'frescos',
  'secos',
  'feria',
  'verduleria',
  'frutas y verduras',
  'carniceria',
  'panaderia',
  'lacteos',
  'bebidas',
  'extra',
  'extras',
  'otros',
  'quimica',
  'higiene',
  'farmacia',
  'mascotas',
  'bazar',
  'almacen',
  'congelados',
  'desayuno',
  'fiambres',
  'general',
  'hogar'
]);

const SECTION_CANONICAL = new Map([
  ['limpieza', 'Limpieza'],
  ['frios comida', 'Fríos comida'],
  ['secos comida', 'Secos comida'],
  ['frescos', 'Frescos'],
  ['secos', 'Secos'],
  ['feria', 'Feria'],
  ['verduleria', 'Verdulería'],
  ['frutas y verduras', 'Frutas y verduras'],
  ['carniceria', 'Carnicería'],
  ['panaderia', 'Panadería'],
  ['lacteos', 'Lácteos'],
  ['bebidas', 'Bebidas'],
  ['extra', 'Extra'],
  ['extras', 'Extra'],
  ['otros', 'Otros'],
  ['quimica', 'Química'],
  ['higiene', 'Higiene'],
  ['farmacia', 'Farmacia'],
  ['mascotas', 'Mascotas'],
  ['bazar', 'Bazar'],
  ['almacen', 'Almacén'],
  ['congelados', 'Congelados'],
  ['desayuno', 'Desayuno'],
  ['fiambres', 'Fiambres'],
  ['general', 'General'],
  ['hogar', 'Hogar']
]);

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalizeFirst(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function normalizeSectionLabel(rawLine) {
  const clean = String(rawLine || '').replace(/[:\s]+$/, '').trim();
  const key = normalizeText(clean);
  if (SECTION_CANONICAL.has(key)) return SECTION_CANONICAL.get(key);
  return clean;
}

function parseRawEntries(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return { title: '', entries: [], format: 'text' };

  // Soporte Google Takeout JSON (*.json)
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      const notes = Array.isArray(parsed) ? parsed : [parsed];
      const entries = [];
      let jsonTitle = '';
      for (const note of notes) {
        if (!note || typeof note !== 'object') continue;
        if (!jsonTitle && typeof note.title === 'string' && note.title.trim()) {
          jsonTitle = note.title.trim();
        }
        if (Array.isArray(note.listContent) && note.listContent.length > 0) {
          for (const item of note.listContent) {
            if (item && typeof item.text === 'string' && item.text.trim()) {
              entries.push({
                rawLine: item.text.trim(),
                explicitChecked: Boolean(item.isChecked),
                fromChecklist: true
              });
            }
          }
        } else if (typeof note.textContent === 'string' && note.textContent.trim()) {
          for (const line of note.textContent.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed) entries.push(parseLinePrefix(trimmed));
          }
        }
      }
      if (entries.length > 0 || jsonTitle) {
        return { title: jsonTitle, entries, format: 'keep-json' };
      }
    } catch (_) {
      // Fallback a texto plano si no es JSON válido
    }
  }

  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    entries.push(parseLinePrefix(trimmed));
  }
  return { title: '', entries, format: 'text' };
}

function parseLinePrefix(trimmedLine) {
  let text = trimmedLine;
  let explicitChecked = false;
  let fromChecklist = false;
  let fromBullet = false;

  if (/^(?:\[[xX]\]|☑|✅)\s*/.test(text)) {
    explicitChecked = true;
    fromChecklist = true;
    text = text.replace(/^(?:\[[xX]\]|☑|✅)\s*/, '').trim();
  } else if (/^(?:\[\s?\]|☐)\s*/.test(text)) {
    fromChecklist = true;
    text = text.replace(/^(?:\[\s?\]|☐)\s*/, '').trim();
  }

  if (/^[-*•●◦▪▫]\s+/.test(text)) {
    fromBullet = true;
    text = text.replace(/^[-*•●◦▪▫]\s+/, '').trim();
  }

  return { rawLine: text, explicitChecked, fromChecklist, fromBullet };
}

function isLikelySectionLine(entry, index, entries, hasExplicitTitle) {
  const text = entry.rawLine.trim();
  if (!text || entry.fromBullet || hasTrailingNegation(text)) return false;

  const endsWithColon = /[:：]\s*$/.test(text) && text.length <= 40 && !/\d/.test(text);
  const norm = normalizeText(text.replace(/[:：]\s*$/, ''));
  if (KNOWN_SECTIONS.has(norm)) {
    return true;
  }

  if (entry.explicitChecked || entry.fromChecklist) return false;
  if (endsWithColon) {
    return true;
  }

  // Título inicial implícito en línea 0 si no tiene cantidades y hay otras líneas después
  if (index === 0 && !hasExplicitTitle && entries.length > 1) {
    const hasDigits = /\d/.test(text);
    const wordCount = norm.split(' ').filter(Boolean).length;
    if (!hasDigits && wordCount <= 4 && text.length <= 40) {
      return 'title';
    }
  }

  return false;
}

function hasTrailingNegation(text) {
  return /[.,:;\-=\s]+(?:no|n9|nunca|nada)\s*[.,;!?]*$/i.test(text);
}

function stripTrailingNegation(text) {
  const hasNeg = hasTrailingNegation(text);
  if (!hasNeg) return { hasNegation: false, body: text.replace(/[.\s]+$/, '').trim() };
  const body = text
    .replace(/[.,:;\-=\s]+(?:no|n9|nunca|nada)\s*[.,;!?]*$/i, '')
    .replace(/[.\s]+$/, '')
    .trim();
  return { hasNegation: true, body };
}

const QUANTITY_TAIL_AFTER_PUNCT =
  /^(.+?)(?:\.\s+|:\s*|\s+-\s+|;\s*)((?:\d+(?:[.,]\d+)?(?:\s*(?:k|kg|g|gr|l|lt|ml|cc|u|unid(?:ades)?|paq(?:uete)?s?|pack|maple(?:s)?|horma(?:s)?|docena(?:s)?|lata(?:s)?|botella(?:s)?))?(?:\s*(?:de\s+\d+(?:\s*o\s+\d+)*|medio\s+kilo|kilo|o\s+\d+|o\s*\+|\/\s*\d+.*))?)|(?:medio\s*k(?:ilo|g)?|1\/2\s*(?:k|kg)?))$/i;

const QUANTITY_TAIL_BY_SPACE =
  /^(.+?)\s+(\d+(?:[.,]\d+)?(?:\s*(?:k|kg|g|gr|l|lt|ml|cc|maple(?:s)?|horma(?:s)?|docena(?:s)?))?(?:\s+(?:de\s+\d+(?:\/\s*\d+\s+de\s+\d+)?|de\s+kilo(?:\s+o\s+\d+\s+medio\s+kilo)?|o\s+\d+|o\s*\+|maple(?:s)?|horma(?:s)?))?)$/i;

const UNIT_PREP_GUARD = /\b(?:de|con|en|para|por|sin|fps|x)\s*$/i;

function extractNameAndQuantity(bodyText) {
  const clean = String(bodyText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return { name: '', quantity: '1' };

  // 1. Cantidad numérica al principio (ej: "9 galletas de agua de 3 o 6 de 5")
  const leadingMatch = clean.match(/^(\d+(?:[.,]\d+)?)\s+([a-záéíóúñ].+)$/i);
  if (leadingMatch) {
    return {
      name: capitalizeFirst(leadingMatch[2].replace(/[.\s]+$/, '').trim()),
      quantity: leadingMatch[1]
    };
  }

  // 2. Separador explícito (punto+espacio, dos puntos, guion) antes de la cantidad
  const punctMatch = clean.match(QUANTITY_TAIL_AFTER_PUNCT);
  if (punctMatch) {
    const candidateName = punctMatch[1].replace(/[.\s]+$/, '').trim();
    const candidateQty = punctMatch[2].replace(/[.\s]+$/, '').trim();
    if (candidateName && candidateQty) {
      return { name: capitalizeFirst(candidateName), quantity: candidateQty };
    }
  }

  // 3. Cantidad al final separada por espacio (evitando presentaciones como "Coca cola de 3L")
  const spaceMatch = clean.match(QUANTITY_TAIL_BY_SPACE);
  if (spaceMatch) {
    const candidateName = spaceMatch[1].replace(/[.\s]+$/, '').trim();
    const candidateQty = spaceMatch[2].replace(/[.\s]+$/, '').trim();
    if (candidateName && candidateQty && !UNIT_PREP_GUARD.test(candidateName)) {
      return { name: capitalizeFirst(candidateName), quantity: candidateQty };
    }
  }

  return {
    name: capitalizeFirst(clean),
    quantity: '1'
  };
}

function buildProductLookup(products = []) {
  const byNorm = new Map();
  const list = [];
  for (const p of products) {
    if (!p || !p.name) continue;
    const norm = normalizeText(p.name);
    if (!norm) continue;
    if (!byNorm.has(norm)) byNorm.set(norm, p);
    list.push({ norm, product: p });
  }
  return { byNorm, list };
}

function findMatchingProduct(itemName, lookup) {
  const norm = normalizeText(itemName);
  if (!norm) return null;
  if (lookup.byNorm.has(norm)) return lookup.byNorm.get(norm);

  // Coincidencia parcial segura solo con nombres de al menos 4 caracteres
  if (norm.length >= 4) {
    for (const entry of lookup.list) {
      if (entry.norm.length >= 4 && (entry.norm.includes(norm) || norm.includes(entry.norm))) {
        return entry.product;
      }
    }
  }
  return null;
}

/**
 * Analiza una nota o exportación de Google Keep y produce una vista previa estructurada.
 */
function parseKeepList(rawInput, options = {}) {
  const { defaultTitle = '', includeNegatedAs = 'skip', products = [] } = options;
  const parsedRaw = parseRawEntries(rawInput);
  const entries = parsedRaw.entries;

  let suggestedTitle = String(parsedRaw.title || defaultTitle || '').trim();
  let currentSection = 'General';
  let startIndex = 0;

  if (entries.length > 0 && !parsedRaw.title) {
    const firstClass = isLikelySectionLine(entries[0], 0, entries, false);
    if (firstClass === 'title') {
      suggestedTitle = entries[0].rawLine.replace(/[:：]\s*$/, '').trim();
      startIndex = 1;
    } else if (firstClass === true && entries.length > 1) {
      const secondClass = isLikelySectionLine(entries[1], 1, entries, false);
      if (secondClass === true) {
        // Dos encabezados seguidos al inicio -> el 1° es título de la lista (ej: "Tadicor" -> "Limpieza")
        suggestedTitle = entries[0].rawLine.replace(/[:：]\s*$/, '').trim();
        startIndex = 1;
      } else {
        const key = normalizeText(entries[0].rawLine);
        if (!KNOWN_SECTIONS.has(key)) {
          suggestedTitle = entries[0].rawLine.replace(/[:：]\s*$/, '').trim();
          startIndex = 1;
        }
      }
    }
  }

  if (!suggestedTitle) suggestedTitle = 'Lista Google Keep';

  const lookup = buildProductLookup(products);
  const rawItems = [];
  const sectionsOrder = [];
  const seenSections = new Set();

  const registerSection = sec => {
    const key = normalizeText(sec);
    if (!seenSections.has(key)) {
      seenSections.add(key);
      sectionsOrder.push(sec);
    }
  };

  for (let i = startIndex; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry.rawLine) continue;

    if (isLikelySectionLine(entry, i, entries, true) === true) {
      currentSection = normalizeSectionLabel(entry.rawLine);
      registerSection(currentSection);
      continue;
    }

    const { hasNegation, body } = stripTrailingNegation(entry.rawLine);
    const { name, quantity } = extractNameAndQuantity(body);
    if (!name) continue;

    registerSection(currentSection);

    let status = 'buy';
    if (entry.explicitChecked) status = 'checked';
    else if (hasNegation) status = 'skip_no';

    let included = status === 'buy';
    let checked = false;
    if (status !== 'buy' && includeNegatedAs === 'checked') {
      included = true;
      checked = true;
    } else if (status !== 'buy' && includeNegatedAs === 'pending') {
      included = true;
      checked = false;
    }

    const matchedProduct = findMatchingProduct(name, lookup);

    rawItems.push({
      index: rawItems.length,
      name,
      quantity: quantity || '1',
      price: matchedProduct ? Number(matchedProduct.price || 0) : 0,
      section: currentSection,
      category: currentSection === 'General' ? '' : currentSection,
      status, // 'buy' | 'skip_no' | 'checked'
      included,
      checked,
      product_id: matchedProduct ? matchedProduct.id : null,
      matched_product_name: matchedProduct ? matchedProduct.name : '',
      raw_line: entry.rawLine
    });
  }

  // Detectar nombres repetidos dentro de la nota (ej: "Queso rallado. 2 o 4" y "Queso rallado. No")
  const nameOccurrences = new Map();
  for (const item of rawItems) {
    const key = normalizeText(item.name);
    if (!nameOccurrences.has(key)) nameOccurrences.set(key, []);
    nameOccurrences.get(key).push(item);
  }

  let duplicateWarnings = 0;
  for (const item of rawItems) {
    const group = nameOccurrences.get(normalizeText(item.name)) || [];
    if (group.length > 1) {
      item.is_duplicate = true;
      duplicateWarnings++;
    } else {
      item.is_duplicate = false;
    }
  }

  const toBuyCount = rawItems.filter(i => i.status === 'buy').length;
  const skippedNoCount = rawItems.filter(i => i.status === 'skip_no').length;
  const checkedCount = rawItems.filter(i => i.status === 'checked').length;
  const matchedProductsCount = rawItems.filter(i => Boolean(i.product_id)).length;

  return {
    format: parsedRaw.format,
    suggestedTitle,
    sections: sectionsOrder.length > 0 ? sectionsOrder : ['General'],
    items: rawItems,
    stats: {
      totalLines: rawItems.length,
      toBuyCount,
      skippedNoCount,
      checkedCount,
      duplicateWarnings,
      matchedProductsCount
    }
  };
}

module.exports = {
  parseKeepList,
  normalizeText,
  extractNameAndQuantity,
  stripTrailingNegation
};
