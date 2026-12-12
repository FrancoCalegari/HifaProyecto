const { safeJson, normalizeMeasure, parseMeasureString } = require('../lib/helpers');
const { normalizeText } = require('../lib/keep-importer');
const { matchReceiptItemsWithCatalog } = require('../lib/receipt-scanner');

function hydrateProduct(row, coupleId) {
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
    can_edit: Number(row.couple_id) === Number(coupleId)
  };
}

function normalizeExtraImages(raw) {
  const arr = Array.isArray(raw) ? raw : safeJson(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map(u => String(u || '').trim()).filter(Boolean);
}

module.exports = async function handle(c) {
  const { req, apiPath, urlObj, ctx, db, user, coupleId, send } = c;

  // 1. Buscar producto por código de barras / SKU (propio de la pareja o catálogo público)
  if (apiPath === '/api/products/lookup' && req.method === 'GET') {
    const code = String(urlObj.searchParams.get('barcode') || urlObj.searchParams.get('code') || '').trim();
    if (!code) {
      return send(400, { error: 'Código de barras o SKU requerido.' });
    }
    const row = db
      .prepare(
        `SELECT * FROM products
         WHERE TRIM(LOWER(barcode)) = LOWER(?)
           AND (couple_id = ? OR visibility = 'public')
         ORDER BY CASE WHEN couple_id = ? THEN 0 ELSE 1 END, id DESC
         LIMIT 1`
      )
      .get(code, coupleId, coupleId);

    return send(200, {
      found: Boolean(row),
      product: row ? hydrateProduct(row, coupleId) : null
    });
  }

  // 2. Endpoint preparado para escaneo OCR con IA (1 o varias fotos)
  if (apiPath === '/api/products/ai-scan' && req.method === 'POST') {
    const body = await c.body();
    const images = Array.isArray(body.images) ? body.images : [];
    const barcode = String(body.barcode || '').trim();
    if (images.length === 0 && !barcode) {
      return send(400, { error: 'Envía al menos una foto del producto o un código de barras.' });
    }

    let lookupMatch = null;
    if (barcode) {
      const row = db
        .prepare(
          `SELECT * FROM products
           WHERE TRIM(LOWER(barcode)) = LOWER(?)
             AND (couple_id = ? OR visibility = 'public')
           ORDER BY CASE WHEN couple_id = ? THEN 0 ELSE 1 END, id DESC
           LIMIT 1`
        )
        .get(barcode, coupleId, coupleId);
      if (row) lookupMatch = hydrateProduct(row, coupleId);
    }

    const result = await ctx.analyzeProductWithAi({
      images,
      barcode,
      currentDescription: body.currentDescription || '',
      hint: body.hint || '',
      lookupMatch
    });
    return send(200, result);
  }

  // 2b. Escaneo multi-foto de ticket de compra (previsualización sin guardar)
  if (apiPath === '/api/products/scan-receipt' && req.method === 'POST') {
    const body = await c.body();
    const images = Array.isArray(body.images) ? body.images : [];
    const ocrPages = Array.isArray(body.ocrPages) ? body.ocrPages : [];
    const ocrEngine = String(body.ocrEngine || '').trim();
    const useAiRefinement = Boolean(body.useAiRefinement);
    const storeHint = String(body.storeHint || '').trim();
    const rawText = String(body.rawText || '').trim();

    if (images.length === 0 && ocrPages.length === 0 && !rawText) {
      return send(400, { error: 'Envía al menos una foto, páginas OCR o texto del ticket.' });
    }
    if (images.length > 8 || ocrPages.length > 8) {
      return send(400, { error: 'Máximo 8 fotos/páginas por escaneo de ticket.' });
    }

    const result = await ctx.analyzeReceiptWithAi({
      images,
      storeHint,
      rawText,
      ocrPages,
      ocrEngine,
      useAiRefinement
    });
    const catalogRows = db
      .prepare(
        `SELECT * FROM products
         WHERE couple_id = ? OR visibility = 'public'
         ORDER BY CASE WHEN couple_id = ? THEN 0 ELSE 1 END, id DESC`
      )
      .all(coupleId, coupleId);
    const catalog = catalogRows.map(r => hydrateProduct(r, coupleId));
    const matchedItems = matchReceiptItemsWithCatalog(result.items || [], catalog, coupleId);

    const summary = {
      totalItems: matchedItems.length,
      newCount: matchedItems.filter(i => i.matchStatus === 'new').length,
      priceDiffCount: matchedItems.filter(i => i.matchStatus === 'existing_price_diff').length,
      samePriceCount: matchedItems.filter(i => i.matchStatus === 'existing_same').length,
      estimatedTicketTotal: Math.round(
        matchedItems.reduce((acc, i) => acc + Number(i.lineTotal || 0), 0) * 100
      ) / 100
    };

    return send(200, {
      ...result,
      items: matchedItems,
      summary
    });
  }

  // 2c. Confirmar y guardar masivamente productos/precios extraídos de un ticket
  if (apiPath === '/api/products/scan-receipt/commit' && req.method === 'POST') {
    const body = await c.body();
    const rawItems = Array.isArray(body.items) ? body.items : null;
    if (!rawItems) {
      return send(400, { error: 'Envía un arreglo de ítems para guardar desde el ticket.' });
    }

    const cleanStoreLocation = String(body.storeLocation ?? body.store_location ?? body.store?.name ?? '').trim();
    const rawDefaultVis = body.defaultVisibility ?? body.default_visibility;
    const defaultVisibility = rawDefaultVis === 'public' ? 'public' : 'private';
    const includedItems = rawItems.filter(it => {
      if (!it || it.included === false) return false;
      const action = String(it.commitAction ?? it.commit_action ?? 'create').trim().toLowerCase();
      return action !== 'skip' && Boolean(String(it.name || '').trim());
    });
    if (includedItems.length === 0) {
      return send(400, { error: 'Selecciona al menos un producto válido para guardar.' });
    }

    const insertStmt = db.prepare(`
      INSERT INTO products (
        couple_id, created_by, name, description, price, quantity, measure_value, measure_unit, is_pack,
        category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const findOwnedStmt = db.prepare('SELECT * FROM products WHERE id = ? AND couple_id = ?');
    const updateOwnedStmt = db.prepare(`
      UPDATE products
      SET price = ?,
          store_location = COALESCE(NULLIF(?, ''), store_location),
          updated_at = datetime('now')
      WHERE id = ? AND couple_id = ?
    `);
    const findByIdStmt = db.prepare('SELECT * FROM products WHERE id = ?');

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = rawItems.length - includedItems.length;
    const affectedProducts = [];

    db.exec('BEGIN');
    try {
      for (const item of includedItems) {
        const name = String(item.name || '').trim();
        if (!name) {
          skippedCount++;
          continue;
        }
        const parsedPrice = Number(item.unitPrice ?? item.unit_price ?? item.price ?? 0);
        const unitPrice = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice * 100) / 100 : 0;
        const quantity = String(item.quantity ?? '1').trim() || '1';
        let { measure_value, measure_unit } = normalizeMeasure(
          item.measure_value ?? item.measureValue,
          item.measure_unit ?? item.measureUnit
        );
        if (measure_value === null) {
          const parsedM = parseMeasureString(item.quantity || '');
          if (parsedM.measure_value !== null) {
            measure_value = parsedM.measure_value;
            measure_unit = parsedM.measure_unit;
          }
        }
        const isPack = item.isPack === true || item.isPack === 1 || item.is_pack === true || item.is_pack === 1 ? 1 : 0;
        const category = String(item.category || 'General').trim() || 'General';
        const barcode = String(item.sku ?? item.barcode ?? '').trim();
        const brand = String(item.brand || '').trim();
        const itemStore = String(item.storeLocation ?? item.store_location ?? cleanStoreLocation).trim();
        const rawName = String(item.rawName ?? item.raw_name ?? item.ocrRawText ?? item.ocr_raw_text ?? '').trim();
        const description =
          String(item.description || '').trim() ||
          [brand ? `Marca: ${brand}` : '', itemStore ? `Ticket: ${itemStore}` : ''].filter(Boolean).join(' · ');
        const visibility = item.visibility === 'public' || item.visibility === 'private' ? item.visibility : defaultVisibility;

        const commitAction = String(item.commitAction ?? item.commit_action ?? 'create').trim().toLowerCase();
        const targetId = Number(item.matchedProductId ?? item.matched_product_id ?? 0);
        if (commitAction === 'update_price' && targetId > 0) {
          const owned = findOwnedStmt.get(targetId, coupleId);
          if (owned) {
            updateOwnedStmt.run(unitPrice, itemStore, targetId, coupleId);
            const updatedRow = findByIdStmt.get(targetId);
            if (updatedRow) affectedProducts.push(hydrateProduct(updatedRow, coupleId));
            updatedCount++;
            continue;
          }
          if (item.skipIfNotOwner || item.skip_if_not_owner) {
            skippedCount++;
            continue;
          }
        }

        const info = insertStmt.run(
          coupleId,
          user.id,
          name,
          description,
          unitPrice,
          quantity,
          measure_value,
          measure_unit,
          isPack,
          category,
          barcode,
          '',
          '[]',
          visibility,
          rawName,
          itemStore
        );
        const createdRow = findByIdStmt.get(Number(info.lastInsertRowid));
        if (createdRow) affectedProducts.push(hydrateProduct(createdRow, coupleId));
        createdCount++;
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    return send(201, {
      ok: true,
      createdCount,
      updatedCount,
      skippedCount,
      products: affectedProducts
    });
  }

  // 3. Listar productos accesibles (propios y/o públicos)
  if (apiPath === '/api/products' && req.method === 'GET') {
    const q = String(urlObj.searchParams.get('q') || '').trim().toLowerCase();
    const scope = String(urlObj.searchParams.get('visibility') || 'all').trim();
    const category = String(urlObj.searchParams.get('category') || '').trim().toLowerCase();

    let where = "(couple_id = ? OR visibility = 'public')";
    const params = [coupleId];
    if (scope === 'mine') {
      where = 'couple_id = ?';
    } else if (scope === 'public') {
      where = "visibility = 'public'";
      params.length = 0;
    }

    const rows = db.prepare(`SELECT * FROM products WHERE ${where} ORDER BY id DESC`).all(...params);
    const hydrated = rows
      .map(r => hydrateProduct(r, coupleId))
      .filter(p => {
        if (category && p.category.toLowerCase() !== category) return false;
        if (q) {
          const hay = `${p.name} ${p.description} ${p.category} ${p.barcode}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    return send(200, { products: hydrated });
  }

  // 3b. Economía Global optimizada + comparativa de lugar más barato donde conseguir cada producto
  if (apiPath === '/api/products/global-economy' && req.method === 'GET') {
    const q = normalizeText(urlObj.searchParams.get('q') || '');
    const catFilter = normalizeText(urlObj.searchParams.get('category') || '');
    const storeFilter = normalizeText(urlObj.searchParams.get('store') || '');
    const sortBy = String(urlObj.searchParams.get('sort') || 'recent').trim();
    const limit = Math.min(200, Math.max(1, Number(urlObj.searchParams.get('limit') || 60)));
    const offset = Math.max(0, Number(urlObj.searchParams.get('offset') || 0));

    const allRows = db
      .prepare(
        `SELECT id, couple_id, name, description, price, quantity, measure_value, measure_unit, is_pack, category, barcode, image_url, visibility, store_location, updated_at
         FROM products
         WHERE couple_id = ? OR visibility = 'public'
         ORDER BY id DESC`
      )
      .all(coupleId)
      .map(r => hydrateProduct(r, coupleId));

    const prices = allRows.map(p => Number(p.price || 0)).filter(n => n > 0);
    const publicCount = allRows.filter(p => p.visibility === 'public').length;
    const privateCount = allRows.length - publicCount;

    const storeBuckets = new Map();
    const categoriesSet = new Set();
    const storesSet = new Set();
    const compareGroups = new Map();

    for (const p of allRows) {
      if (p.category) categoriesSet.add(p.category);
      if (p.store_location) {
        storesSet.add(p.store_location);
        const sKey = normalizeText(p.store_location);
        if (!storeBuckets.has(sKey)) {
          storeBuckets.set(sKey, { store_location: p.store_location, count: 0, prices: [] });
        }
        const sb = storeBuckets.get(sKey);
        sb.count++;
        if (p.price > 0) sb.prices.push(p.price);
      }

      if (p.price > 0) {
        const gKey = p.barcode ? `bc:${p.barcode.toLowerCase()}` : `nm:${normalizeText(p.name)}`;
        if (gKey && gKey !== 'nm:') {
          if (!compareGroups.has(gKey)) compareGroups.set(gKey, []);
          compareGroups.get(gKey).push(p);
        }
      }
    }

    const cheapestByGroupKey = new Map();
    const cheapestComparisons = [];
    for (const [gKey, group] of compareGroups.entries()) {
      const sorted = group.slice().sort((a, b) => a.price - b.price);
      const cheapest = sorted[0];
      const highest = sorted[sorted.length - 1];
      cheapestByGroupKey.set(gKey, cheapest);
      const distinctPlaces = new Set(group.map(x => normalizeText(x.store_location || 'Sin especificar')));
      if (group.length >= 2 && (distinctPlaces.size >= 2 || highest.price > cheapest.price)) {
        cheapestComparisons.push({
          key: gKey,
          name: cheapest.name,
          barcode: cheapest.barcode,
          category: cheapest.category,
          cheapestStore: cheapest.store_location || 'Sin especificar',
          cheapestPrice: cheapest.price,
          highestStore: highest.store_location || 'Sin especificar',
          highestPrice: highest.price,
          savingsAmount: Math.round((highest.price - cheapest.price) * 100) / 100,
          offersCount: group.length,
          offers: sorted.slice(0, 5).map(o => ({
            id: o.id,
            store_location: o.store_location || 'Sin especificar',
            price: o.price,
            quantity: o.quantity
          }))
        });
      }
    }
    cheapestComparisons.sort((a, b) => b.savingsAmount - a.savingsAmount || a.name.localeCompare(b.name));

    const enriched = allRows.map(p => {
      const gKey = p.barcode ? `bc:${p.barcode.toLowerCase()}` : `nm:${normalizeText(p.name)}`;
      const best = cheapestByGroupKey.get(gKey);
      return {
        ...p,
        cheapest_store: best?.store_location || '',
        cheapest_price: best ? best.price : p.price
      };
    });

    const filtered = enriched.filter(p => {
      if (catFilter && normalizeText(p.category) !== catFilter) return false;
      if (storeFilter && normalizeText(p.store_location) !== storeFilter) return false;
      if (q) {
        const hay = normalizeText(`${p.name} ${p.description} ${p.category} ${p.barcode} ${p.store_location}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'cheapest') filtered.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
    else if (sortBy === 'expensive') filtered.sort((a, b) => b.price - a.price || a.name.localeCompare(b.name));
    else if (sortBy === 'name') filtered.sort((a, b) => a.name.localeCompare(b.name));

    const storesSummary = Array.from(storeBuckets.values())
      .map(b => ({
        store_location: b.store_location,
        count: b.count,
        avgPrice: b.prices.length ? Math.round((b.prices.reduce((a, c) => a + c, 0) / b.prices.length) * 100) / 100 : 0,
        minPrice: b.prices.length ? Math.min(...b.prices) : 0
      }))
      .sort((a, b) => b.count - a.count || a.avgPrice - b.avgPrice);

    return send(200, {
      ok: true,
      summary: {
        totalProducts: allRows.length,
        publicCount,
        privateCount,
        avgPrice: prices.length ? Math.round((prices.reduce((a, b) => a + b, 0) / prices.length) * 100) / 100 : 0,
        minPrice: prices.length ? Math.min(...prices) : 0,
        maxPrice: prices.length ? Math.max(...prices) : 0,
        storesCount: storesSummary.length,
        categoriesCount: categoriesSet.size
      },
      categories: Array.from(categoriesSet).sort((a, b) => a.localeCompare(b)),
      stores: Array.from(storesSet).sort((a, b) => a.localeCompare(b)),
      storesSummary,
      cheapestComparisons: cheapestComparisons.slice(0, 20),
      totalFiltered: filtered.length,
      limit,
      offset,
      items: filtered.slice(offset, offset + limit)
    });
  }

  // 4. Crear producto
  if (apiPath === '/api/products' && req.method === 'POST') {
    const body = await c.body();
    const name = String(body.name || '').trim();
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const description = String(body.description || '').trim();
    const parsedPrice = Number(body.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
    const quantity = String(body.quantity ?? '1').trim() || '1';
    const { measure_value, measure_unit } = normalizeMeasure(
      body.measure_value ?? body.measureValue,
      body.measure_unit ?? body.measureUnit
    );
    const isPack = body.is_pack === true || body.is_pack === 1 || body.is_pack === '1' || body.is_pack === 'on' ? 1 : 0;
    const category = String(body.category || 'General').trim() || 'General';
    const barcode = String(body.barcode || '').trim();
    const imageUrl = String(body.image_url || '').trim();
    const extraImages = normalizeExtraImages(body.extra_images);
    const visibility = body.visibility === 'public' ? 'public' : 'private';
    const ocrRaw = body.ocr_raw_text !== undefined ? String(body.ocr_raw_text).trim() : '';
    const storeLocation = body.store_location !== undefined ? String(body.store_location).trim() : '';

    const info = db
      .prepare(`
        INSERT INTO products (
          couple_id, created_by, name, description, price, quantity, measure_value, measure_unit, is_pack,
          category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        coupleId,
        user.id,
        name,
        description,
        price,
        quantity,
        measure_value,
        measure_unit,
        isPack,
        category,
        barcode,
        imageUrl,
        JSON.stringify(extraImages),
        visibility,
        ocrRaw,
        storeLocation
      );

    const created = hydrateProduct(
      db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid)),
      coupleId
    );
    return send(201, { id: created.id, product: created });
  }

  // 5. Editar o eliminar producto (solo propietario / misma pareja)
  const prodMatch = apiPath.match(/^\/api\/products\/(\d+)$/);
  if (prodMatch && req.method === 'PUT') {
    const id = Number(prodMatch[1]);
    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Producto no encontrado o sin permiso para editarlo.' });

    const body = await c.body();
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    let price = existing.price;
    if (body.price !== undefined) {
      const parsed = Number(body.price);
      price = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
    const quantity = body.quantity !== undefined ? String(body.quantity ?? '1').trim() || '1' : existing.quantity;
    const hasMeasureInput =
      body.measure_value !== undefined ||
      body.measure_unit !== undefined ||
      body.measureValue !== undefined ||
      body.measureUnit !== undefined;
    const resolvedMeasure = hasMeasureInput
      ? normalizeMeasure(
          body.measure_value !== undefined || body.measureValue !== undefined
            ? (body.measure_value ?? body.measureValue)
            : existing.measure_value,
          body.measure_unit !== undefined || body.measureUnit !== undefined
            ? (body.measure_unit ?? body.measureUnit)
            : existing.measure_unit
        )
      : {
          measure_value:
            existing.measure_value !== null && existing.measure_value !== undefined && existing.measure_value !== ''
              ? Number(existing.measure_value)
              : null,
          measure_unit: String(existing.measure_unit || '').trim()
        };
    const isPack =
      body.is_pack !== undefined
        ? (body.is_pack === true || body.is_pack === 1 || body.is_pack === '1' || body.is_pack === 'on' ? 1 : 0)
        : existing.is_pack;
    const category = body.category !== undefined ? String(body.category).trim() || 'General' : existing.category;
    const barcode = body.barcode !== undefined ? String(body.barcode).trim() : existing.barcode;
    const imageUrl = body.image_url !== undefined ? String(body.image_url).trim() : existing.image_url;
    const extraImages =
      body.extra_images !== undefined ? normalizeExtraImages(body.extra_images) : safeJson(existing.extra_images_json, []);
    const visibility =
      body.visibility !== undefined ? (body.visibility === 'public' ? 'public' : 'private') : existing.visibility;
    const ocrRaw = body.ocr_raw_text !== undefined ? String(body.ocr_raw_text).trim() : existing.ocr_raw_text;
    const storeLocation =
      body.store_location !== undefined ? String(body.store_location).trim() : (existing.store_location || '');

    db.prepare(`
      UPDATE products SET
        name = ?, description = ?, price = ?, quantity = ?, measure_value = ?, measure_unit = ?, is_pack = ?, category = ?,
        barcode = ?, image_url = ?, extra_images_json = ?, visibility = ?, ocr_raw_text = ?, store_location = ?,
        updated_at = datetime('now')
      WHERE id = ? AND couple_id = ?
    `).run(
      name,
      description,
      price,
      quantity,
      resolvedMeasure.measure_value,
      resolvedMeasure.measure_unit,
      isPack,
      category,
      barcode,
      imageUrl,
      JSON.stringify(extraImages),
      visibility,
      ocrRaw,
      storeLocation,
      id,
      coupleId
    );

    const updated = hydrateProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id), coupleId);
    return send(200, { ok: true, product: updated });
  }

  if (prodMatch && req.method === 'DELETE') {
    const id = Number(prodMatch[1]);
    const info = db.prepare('DELETE FROM products WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Producto no encontrado o sin permiso para eliminarlo.' });
    return send(200, { ok: true, id });
  }

  return false;
};
