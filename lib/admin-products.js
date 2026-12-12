const { safeJson, normalizeMeasure } = require('../lib/helpers');
const { parseKeepList, normalizeText } = require('../lib/keep-importer');

function hydrateAdminProduct(row) {
  if (!row) return row;
  const hasVal = row.measure_value !== null && row.measure_value !== undefined && row.measure_value !== '';
  return {
    ...row,
    price: Number(row.price || 0),
    measure_value: hasVal && Number.isFinite(Number(row.measure_value)) ? Number(row.measure_value) : null,
    measure_unit: String(row.measure_unit || '').trim(),
    is_pack: Boolean(row.is_pack),
    extra_images: safeJson(row.extra_images_json, []),
    visibility: row.visibility === 'public' ? 'public' : 'private',
    store_location: String(row.store_location || '').trim(),
    is_admin_catalog: Number(row.couple_id) === 0
  };
}

/**
 * Calcula métricas globales de productos, precios por categoría y cruce con listas de compras.
 */
function getAdminProductsEconomy(db) {
  const rows = db
    .prepare(
      `SELECT p.*, u.email AS creator_email
       FROM products p
       LEFT JOIN users u ON u.id = p.created_by
       ORDER BY CASE WHEN p.couple_id = 0 THEN 0 ELSE 1 END, p.id DESC`
    )
    .all();

  const products = rows.map(hydrateAdminProduct);
  const publicProds = products.filter(p => p.visibility === 'public');
  const privateProds = products.filter(p => p.visibility !== 'public');
  const adminCatalogCount = products.filter(p => p.is_admin_catalog).length;

  const publicPrices = publicProds.map(p => Number(p.price || 0)).filter(n => Number.isFinite(n) && n > 0);
  const sumPublicPrice = publicPrices.reduce((a, b) => a + b, 0);
  const avgPublicPrice = publicPrices.length > 0 ? Math.round((sumPublicPrice / publicPrices.length) * 100) / 100 : 0;
  const minPublicPrice = publicPrices.length > 0 ? Math.min(...publicPrices) : 0;
  const maxPublicPrice = publicPrices.length > 0 ? Math.max(...publicPrices) : 0;

  const catMap = new Map();
  for (const p of products) {
    const cat = String(p.category || 'General').trim() || 'General';
    if (!catMap.has(cat)) {
      catMap.set(cat, {
        category: cat,
        count: 0,
        publicCount: 0,
        prices: []
      });
    }
    const bucket = catMap.get(cat);
    bucket.count++;
    if (p.visibility === 'public') bucket.publicCount++;
    if (Number(p.price) > 0) bucket.prices.push(Number(p.price));
  }

  const categories = Array.from(catMap.values())
    .map(b => {
      const totalValue = b.prices.reduce((acc, v) => acc + v, 0);
      return {
        category: b.category,
        count: b.count,
        publicCount: b.publicCount,
        avgPrice: b.prices.length > 0 ? Math.round((totalValue / b.prices.length) * 100) / 100 : 0,
        minPrice: b.prices.length > 0 ? Math.min(...b.prices) : 0,
        maxPrice: b.prices.length > 0 ? Math.max(...b.prices) : 0,
        totalValue: Math.round(totalValue * 100) / 100
      };
    })
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));

  const listLinked = db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(price), 0) AS totalAmount,
              COALESCE(SUM(CASE WHEN checked = 1 THEN price ELSE 0 END), 0) AS checkedAmount
       FROM list_items WHERE product_id IS NOT NULL`
    )
    .get();

  return {
    summary: {
      totalProducts: products.length,
      publicProductsCount: publicProds.length,
      privateProductsCount: privateProds.length,
      adminCatalogCount,
      avgPublicPrice,
      minPublicPrice,
      maxPublicPrice,
      sumPublicPrice: Math.round(sumPublicPrice * 100) / 100,
      categoriesCount: categories.length,
      linkedListItemsCount: Number(listLinked?.count || 0),
      linkedListItemsTotal: Number(listLinked?.totalAmount || 0),
      linkedListItemsChecked: Number(listLinked?.checkedAmount || 0)
    },
    categories,
    products
  };
}

function splitDelimitedLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseBoolFlag(val) {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  return ['1', 'true', 'si', 'sí', 'yes', 'pack', 'on'].includes(s);
}

/**
 * Parsea carga masiva de productos desde arreglo JSON, texto JSON o CSV/TSV/Keep.
 */
function parseBulkProductsInput(payload = {}) {
  const defaultCategory = String(payload.defaultCategory || 'General').trim() || 'General';
  const defaultVisibility = payload.defaultVisibility === 'private' ? 'private' : 'public';

  if (Array.isArray(payload.items)) {
    return payload.items
      .filter(Boolean)
      .map(item => normalizeBulkItem(item, defaultCategory, defaultVisibility))
      .filter(i => i.name);
  }

  const raw = String(payload.rawText || '').trim();
  if (!raw) return [];

  // 1. JSON array / object
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.products) ? parsed.products : [parsed];
      return arr
        .filter(Boolean)
        .map(item => normalizeBulkItem(item, defaultCategory, defaultVisibility))
        .filter(i => i.name);
    } catch (_) {}
  }

  // 2. CSV / Pipe / Tab con columnas flexibles
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const first = lines[0];
  const delimiter = first.includes('|') ? '|' : first.includes(';') ? ';' : first.includes('\t') ? '\t' : first.includes(',') ? ',' : '';

  if (delimiter) {
    const firstCols = splitDelimitedLine(first, delimiter).map(c => normalizeText(c));
    const hasHeader =
      firstCols.some(c => ['nombre', 'name', 'producto', 'precio', 'price', 'categoria', 'category', 'barcode', 'codigo', 'sku'].includes(c));
    const headers = hasHeader
      ? firstCols
      : ['name', 'price', 'quantity', 'category', 'barcode', 'is_pack', 'description'];
    const startIdx = hasHeader ? 1 : 0;

    const results = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = splitDelimitedLine(lines[i], delimiter);
      if (cols.every(c => !c)) continue;
      const obj = {};
      headers.forEach((h, idx) => {
        const val = cols[idx] ?? '';
        if (['nombre', 'name', 'producto'].includes(h)) obj.name = val;
        else if (['precio', 'price', 'valor'].includes(h)) obj.price = val;
        else if (['cantidad', 'quantity', 'presentacion'].includes(h)) obj.quantity = val;
        else if (['measure_value', 'peso', 'volumen', 'contenido', 'gramos', 'kilos', 'litros', 'medida'].includes(h)) obj.measure_value = val;
        else if (['measure_unit', 'unidad', 'unidad medida', 'unit'].includes(h)) obj.measure_unit = val;
        else if (['categoria', 'category', 'rubro', 'seccion'].includes(h)) obj.category = val;
        else if (['barcode', 'codigo', 'codigo de barras', 'sku', 'ean'].includes(h)) obj.barcode = val;
        else if (['is_pack', 'pack', 'es pack'].includes(h)) obj.is_pack = val;
        else if (['descripcion', 'description', 'detalle'].includes(h)) obj.description = val;
        else if (['imagen', 'image', 'image_url'].includes(h)) obj.image_url = val;
        else if (['visibilidad', 'visibility'].includes(h)) obj.visibility = val;
        else if (['lugar', 'lugar donde conseguir', 'comercio', 'tienda', 'supermercado', 'store', 'store_location'].includes(h)) obj.store_location = val;
      });
      if (!obj.name && cols[0]) obj.name = cols[0];
      const normalized = normalizeBulkItem(obj, defaultCategory, defaultVisibility);
      if (normalized.name) results.push(normalized);
    }
    return results;
  }

  // 3. Lista de texto libre / Google Keep (reutiliza parseKeepList)
  const keep = parseKeepList(raw, { includeNegatedAs: 'skip' });
  return keep.items
    .filter(i => i.included)
    .map(i =>
      normalizeBulkItem(
        {
          name: i.name,
          quantity: i.quantity,
          price: i.price,
          category: i.category || defaultCategory
        },
        defaultCategory,
        defaultVisibility
      )
    );
}

function normalizeBulkItem(raw, defaultCategory, defaultVisibility) {
  const name = String(raw.name || raw.nombre || raw.producto || '').trim();
  const numPrice = Number(String(raw.price ?? raw.precio ?? 0).replace(/[$\s]/g, '').replace(',', '.'));
  const price = Number.isFinite(numPrice) && numPrice >= 0 ? Math.round(numPrice * 100) / 100 : 0;
  const quantity = String(raw.quantity ?? raw.cantidad ?? '1').trim() || '1';
  const { measure_value, measure_unit } = normalizeMeasure(
    raw.measure_value ?? raw.peso ?? raw.volumen ?? raw.gramos ?? raw.kilos ?? raw.litros,
    raw.measure_unit ?? raw.unidad ?? raw.unit
  );
  const category = String(raw.category || raw.categoria || defaultCategory || 'General').trim() || 'General';
  const barcode = String(raw.barcode || raw.sku || raw.codigo || '').trim();
  const description = String(raw.description || raw.descripcion || '').trim();
  const imageUrl = String(raw.image_url || raw.image || '').trim();
  const storeLocation = String(raw.store_location || raw.lugar || raw.comercio || raw.store || '').trim();
  const visibility = raw.visibility === 'private' ? 'private' : defaultVisibility;
  const isPack = parseBoolFlag(raw.is_pack ?? raw.pack);

  return {
    name,
    price,
    quantity,
    measure_value,
    measure_unit,
    category,
    barcode,
    description,
    image_url: imageUrl,
    store_location: storeLocation,
    visibility,
    is_pack: isPack ? 1 : 0
  };
}

/**
 * Inserta o actualiza productos en masa en el catálogo público como Admin (couple_id = 0).
 */
function bulkUpsertAdminProducts(db, adminUserId, payload = {}) {
  const items = parseBulkProductsInput(payload);
  if (items.length === 0) {
    throw new Error('No se detectaron productos válidos para importar.');
  }
  const upsertExisting = payload.upsertExisting !== false;

  const existingRows = db.prepare('SELECT * FROM products').all();
  const byBarcode = new Map();
  const byPublicNormName = new Map();
  for (const r of existingRows) {
    const bc = String(r.barcode || '').trim().toLowerCase();
    if (bc && (r.visibility === 'public' || Number(r.couple_id) === 0) && !byBarcode.has(bc)) {
      byBarcode.set(bc, r);
    }
    const nn = normalizeText(r.name);
    if (nn && (r.visibility === 'public' || Number(r.couple_id) === 0) && !byPublicNormName.has(nn)) {
      byPublicNormName.set(nn, r);
    }
  }

  const insStmt = db.prepare(`
    INSERT INTO products (
      couple_id, created_by, name, description, price, quantity, measure_value, measure_unit, is_pack,
      category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
    ) VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '', ?)
  `);
  const updStmt = db.prepare(`
    UPDATE products SET
      name = ?, description = ?, price = ?, quantity = ?, measure_value = COALESCE(?, measure_value),
      measure_unit = COALESCE(NULLIF(?, ''), measure_unit), is_pack = ?,
      category = ?, barcode = ?, image_url = COALESCE(NULLIF(?, ''), image_url),
      visibility = ?, store_location = COALESCE(NULLIF(?, ''), store_location),
      updated_at = datetime('now')
    WHERE id = ?
  `);

  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  db.exec('BEGIN');
  try {
    for (const item of items) {
      const bcKey = item.barcode ? item.barcode.toLowerCase() : '';
      const nameKey = normalizeText(item.name);
      const match = (bcKey && byBarcode.get(bcKey)) || byPublicNormName.get(nameKey);

      if (match) {
        if (!upsertExisting) {
          skippedCount++;
          continue;
        }
        updStmt.run(
          item.name,
          item.description || match.description || '',
          item.price,
          item.quantity || match.quantity || '1',
          item.measure_value,
          item.measure_unit,
          item.is_pack,
          item.category || match.category || 'General',
          item.barcode || match.barcode || '',
          item.image_url,
          item.visibility,
          item.store_location,
          match.id
        );
        updatedCount++;
      } else {
        const info = insStmt.run(
          adminUserId,
          item.name,
          item.description,
          item.price,
          item.quantity,
          item.measure_value,
          item.measure_unit,
          item.is_pack,
          item.category,
          item.barcode,
          item.image_url,
          item.visibility,
          item.store_location
        );
        const insertedRow = {
          id: Number(info.lastInsertRowid),
          couple_id: 0,
          ...item
        };
        if (bcKey) byBarcode.set(bcKey, insertedRow);
        if (nameKey) byPublicNormName.set(nameKey, insertedRow);
        createdCount++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return {
    ok: true,
    totalProcessed: items.length,
    createdCount,
    updatedCount,
    skippedCount
  };
}

/**
 * Ajusta masivamente precios de productos en el sistema por porcentaje y redondeo opcional.
 */
function adjustGlobalProductPrices(db, { percent, category = '', scope = 'public', roundStep = 0 } = {}) {
  const pct = Number(percent);
  if (!Number.isFinite(pct) || pct === 0 || pct <= -100 || pct > 1000) {
    throw new Error('Porcentaje inválido (debe ser distinto de 0, mayor a -100 y menor o igual a 1000).');
  }

  const cleanCat = String(category || '').trim();
  const cleanScope = ['public', 'admin', 'all'].includes(scope) ? scope : 'public';
  const step = Math.max(0, Number(roundStep || 0));

  let where = '1=1';
  const params = [];
  if (cleanScope === 'public') where = "visibility = 'public'";
  else if (cleanScope === 'admin') where = 'couple_id = 0';

  if (cleanCat) {
    where += ' AND LOWER(TRIM(category)) = LOWER(?)';
    params.push(cleanCat);
  }

  const targets = db.prepare(`SELECT id, price FROM products WHERE ${where}`).all(...params);
  const factor = 1 + pct / 100;
  const upd = db.prepare("UPDATE products SET price = ?, updated_at = datetime('now') WHERE id = ?");

  let updatedCount = 0;
  db.exec('BEGIN');
  try {
    for (const row of targets) {
      const base = Number(row.price || 0);
      if (base <= 0) continue;
      let nextPrice = base * factor;
      if (step >= 1) {
        nextPrice = Math.round(nextPrice / step) * step;
      } else {
        nextPrice = Math.round(nextPrice * 100) / 100;
      }
      nextPrice = Math.max(0, nextPrice);
      upd.run(nextPrice, row.id);
      updatedCount++;
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return {
    ok: true,
    updatedCount,
    percent: pct,
    scope: cleanScope,
    category: cleanCat || 'Todas'
  };
}

module.exports = {
  hydrateAdminProduct,
  getAdminProductsEconomy,
  parseBulkProductsInput,
  bulkUpsertAdminProducts,
  adjustGlobalProductPrices
};
