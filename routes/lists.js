const { parseKeepList, normalizeText } = require('../lib/keep-importer');
const { extractTextFromPdf } = require('../lib/pdf-text');
const { normalizeMeasure } = require('../lib/helpers');

function computeListTotals(db, listId, coupleId) {
  const items = db
    .prepare('SELECT price, checked FROM list_items WHERE list_id = ? AND couple_id = ?')
    .all(listId, coupleId);
  return {
    totalPrice: items.reduce((acc, i) => acc + Number(i.price || 0), 0),
    checkedPrice: items.filter(i => i.checked).reduce((acc, i) => acc + Number(i.price || 0), 0)
  };
}

const ITEM_WITH_PRODUCT_SELECT = `
  SELECT li.*,
         p.name AS product_name,
         p.image_url AS product_image_url,
         p.category AS product_category,
         p.barcode AS product_barcode,
         p.measure_value AS product_measure_value,
         p.measure_unit AS product_measure_unit
  FROM list_items li
  LEFT JOIN products p ON p.id = li.product_id
`;

function resolveAccessibleProduct(db, rawProductId, coupleId) {
  const pid = Number(rawProductId);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  return db
    .prepare("SELECT id, name, category, image_url, barcode, measure_value, measure_unit FROM products WHERE id = ? AND (couple_id = ? OR visibility = 'public')")
    .get(pid, coupleId) || null;
}

module.exports = async function handle(c) {
  const { req, apiPath, db, user, coupleId, send } = c;

  if (apiPath === '/api/lists' && req.method === 'GET') {
    const lists = db.prepare('SELECT * FROM lists WHERE couple_id = ? ORDER BY id ASC').all(coupleId);
    const items = db
      .prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.couple_id = ? ORDER BY li.checked ASC, li.id ASC`)
      .all(coupleId);
    for (const l of lists) {
      l.items = items.filter(i => i.list_id === l.id);
      l.totalPrice = l.items.reduce((acc, i) => acc + Number(i.price || 0), 0);
      l.checkedPrice = l.items.filter(i => i.checked).reduce((acc, i) => acc + Number(i.price || 0), 0);
    }
    return send(200, { lists });
  }

  if (apiPath === '/api/lists' && req.method === 'POST') {
    const body = await c.body();
    const name = String(body.name || '').trim();
    if (!name) return send(400, { error: 'Nombre de lista requerido' });

    const info = db.prepare('INSERT INTO lists (couple_id, name) VALUES (?, ?)').run(coupleId, name);
    const created = db.prepare('SELECT * FROM lists WHERE id = ?').get(Number(info.lastInsertRowid));
    created.items = [];
    created.totalPrice = 0;
    created.checkedPrice = 0;

    return send(201, { id: created.id, list: created });
  }

  const addItemMatch = apiPath.match(/^\/api\/lists\/(\d+)\/items$/);
  if (addItemMatch && req.method === 'POST') {
    const listId = Number(addItemMatch[1]);
    const listExists = db.prepare('SELECT id FROM lists WHERE id = ? AND couple_id = ?').get(listId, coupleId);
    if (!listExists) return send(404, { error: 'Lista no encontrada' });

    const body = await c.body();
    const name = String(body.name || '').trim();
    if (!name) return send(400, { error: 'Nombre del ítem requerido' });

    const parsedPrice = Number(body.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
    const quantity = String(body.quantity ?? '1').trim() || '1';
    const linkedProduct = body.product_id ? resolveAccessibleProduct(db, body.product_id, coupleId) : null;
    const productId = linkedProduct ? linkedProduct.id : null;
    let measure = normalizeMeasure(
      body.measure_value ?? body.measureValue,
      body.measure_unit ?? body.measureUnit
    );
    if (measure.measure_value === null && linkedProduct?.measure_value !== null && linkedProduct?.measure_value !== undefined) {
      measure = normalizeMeasure(linkedProduct.measure_value, linkedProduct.measure_unit);
    }
    const category =
      body.category !== undefined && String(body.category || '').trim()
        ? String(body.category).trim()
        : linkedProduct?.category && linkedProduct.category !== 'General'
          ? linkedProduct.category
          : '';

    const info = db
      .prepare('INSERT INTO list_items (list_id, couple_id, name, price, quantity, measure_value, measure_unit, created_by, product_id, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(listId, coupleId, name, price, quantity, measure.measure_value, measure.measure_unit, user.id, productId, category);

    const item = db.prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.id = ?`).get(Number(info.lastInsertRowid));
    const listTotals = computeListTotals(db, listId, coupleId);

    return send(201, { id: item.id, item, listTotals });
  }

  const listMatch = apiPath.match(/^\/api\/lists\/(\d+)$/);
  if (listMatch && req.method === 'DELETE') {
    const id = Number(listMatch[1]);
    db.prepare('DELETE FROM list_items WHERE list_id = ? AND couple_id = ?').run(id, coupleId);
    const info = db.prepare('DELETE FROM lists WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Lista no encontrada' });

    return send(200, { ok: true, id });
  }

  const itemMatch = apiPath.match(/^\/api\/list-items\/(\d+)$/);
  if (itemMatch && (req.method === 'PUT' || req.method === 'PATCH')) {
    const id = Number(itemMatch[1]);
    const body = await c.body();
    const existing = db.prepare('SELECT * FROM list_items WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Ítem no encontrado' });

    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name) return send(400, { error: 'Nombre del ítem requerido' });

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
    const checked = body.checked !== undefined ? (body.checked ? 1 : 0) : existing.checked;
    const category = body.category !== undefined ? String(body.category || '').trim() : (existing.category || '');
    let productId = existing.product_id ?? null;
    if (body.product_id !== undefined) {
      if (body.product_id === null || body.product_id === '' || Number(body.product_id) <= 0) {
        productId = null;
      } else {
        const linked = resolveAccessibleProduct(db, body.product_id, coupleId);
        if (linked) productId = linked.id;
      }
    }

    db.prepare('UPDATE list_items SET name = ?, price = ?, quantity = ?, measure_value = ?, measure_unit = ?, checked = ?, category = ?, product_id = ? WHERE id = ? AND couple_id = ?').run(
      name,
      price,
      quantity,
      resolvedMeasure.measure_value,
      resolvedMeasure.measure_unit,
      checked,
      category,
      productId,
      id,
      coupleId
    );
    const updated = db.prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.id = ?`).get(id);
    const listTotals = computeListTotals(db, updated.list_id, coupleId);

    return send(200, { ok: true, item: updated, listTotals });
  }

  if (itemMatch && req.method === 'DELETE') {
    const id = Number(itemMatch[1]);
    const existing = db.prepare('SELECT id, list_id FROM list_items WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Ítem no encontrado' });

    db.prepare('DELETE FROM list_items WHERE id = ? AND couple_id = ?').run(id, coupleId);
    const listTotals = computeListTotals(db, existing.list_id, coupleId);

    return send(200, { ok: true, id, listId: existing.list_id, listTotals });
  }

  // Convertir ítem de texto plano en producto del catálogo y vincularlo
  const convertMatch = apiPath.match(/^\/api\/list-items\/(\d+)\/convert-to-product$/);
  if (convertMatch && req.method === 'POST') {
    const id = Number(convertMatch[1]);
    const existing = db.prepare('SELECT * FROM list_items WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Ítem no encontrado.' });
    if (existing.product_id) {
      return send(400, { error: 'Este ítem ya está relacionado con un producto.' });
    }

    const body = await c.body();
    const name = body?.name !== undefined ? String(body.name).trim() : String(existing.name || '').trim();
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const parsedPrice = body?.price !== undefined ? Number(body.price) : Number(existing.price || 0);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice * 100) / 100 : 0;
    const quantity =
      body?.quantity !== undefined ? String(body.quantity ?? '1').trim() || '1' : String(existing.quantity || '1').trim() || '1';
    const resolvedMeasure =
      body?.measure_value !== undefined || body?.measure_unit !== undefined || body?.measureValue !== undefined || body?.measureUnit !== undefined
        ? normalizeMeasure(body?.measure_value ?? body?.measureValue, body?.measure_unit ?? body?.measureUnit)
        : normalizeMeasure(existing.measure_value, existing.measure_unit);
    const rawCat = body?.category !== undefined ? String(body.category || '').trim() : String(existing.category || '').trim();
    const category = rawCat || 'General';
    const itemCategory = rawCat === 'General' && !existing.category ? '' : rawCat;

    const description = String(body?.description || '').trim();
    const isPack =
      body?.is_pack === true || body?.is_pack === 1 || body?.is_pack === '1' || body?.is_pack === 'on' ? 1 : 0;
    const barcode = String(body?.barcode || '').trim();
    const storeLocation = String(body?.store_location || '').trim();
    const imageUrl = String(body?.image_url || '').trim();
    const extraImages = (Array.isArray(body?.extra_images) ? body.extra_images : [])
      .map(u => String(u || '').trim())
      .filter(Boolean);
    const visibility = body?.visibility === 'public' ? 'public' : 'private';
    const ocrRaw = String(body?.ocr_raw_text || '').trim();

    let newProductId = null;
    db.exec('BEGIN');
    try {
      const pInfo = db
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
          resolvedMeasure.measure_value,
          resolvedMeasure.measure_unit,
          isPack,
          category,
          barcode,
          imageUrl,
          JSON.stringify(extraImages),
          visibility,
          ocrRaw,
          storeLocation
        );
      newProductId = Number(pInfo.lastInsertRowid);

      db.prepare(
        'UPDATE list_items SET product_id = ?, name = ?, price = ?, quantity = ?, measure_value = ?, measure_unit = ?, category = ? WHERE id = ? AND couple_id = ?'
      ).run(newProductId, name, price, quantity, resolvedMeasure.measure_value, resolvedMeasure.measure_unit, itemCategory, id, coupleId);

      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    const rawProd = db.prepare('SELECT * FROM products WHERE id = ?').get(newProductId);
    const createdProduct = {
      ...rawProd,
      price: Number(rawProd.price || 0),
      measure_value:
        rawProd.measure_value !== null && rawProd.measure_value !== undefined && rawProd.measure_value !== ''
          ? Number(rawProd.measure_value)
          : null,
      measure_unit: String(rawProd.measure_unit || '').trim(),
      is_pack: Boolean(rawProd.is_pack),
      extra_images: (() => {
        try { return JSON.parse(rawProd.extra_images_json || '[]'); } catch { return []; }
      })(),
      visibility: rawProd.visibility === 'public' ? 'public' : 'private',
      store_location: String(rawProd.store_location || '').trim(),
      can_edit: true
    };
    const updatedItem = db.prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.id = ?`).get(id);
    const listTotals = computeListTotals(db, existing.list_id, coupleId);

    return send(201, {
      ok: true,
      product: createdProduct,
      item: updatedItem,
      listTotals
    });
  }

  // Exportar ítems seleccionados de una lista al catálogo de Productos (con origen/comercio)
  const exportMatch = apiPath.match(/^\/api\/lists\/(\d+)\/export-to-products$/);
  if (exportMatch && req.method === 'POST') {
    const listId = Number(exportMatch[1]);
    const list = db.prepare('SELECT * FROM lists WHERE id = ? AND couple_id = ?').get(listId, coupleId);
    if (!list) return send(404, { error: 'Lista no encontrada.' });

    const body = await c.body();
    const storeLocation = String(body?.storeLocation ?? body?.origin ?? body?.store_location ?? '').trim();
    const defaultVisibility = body?.defaultVisibility === 'public' ? 'public' : 'private';
    const defaultCategory = String(body?.defaultCategory || '').trim();
    const linkItems = body?.linkItems !== false;
    const rawItems = Array.isArray(body?.items) ? body.items : [];

    const selected = rawItems.filter(it => it && it.included !== false && String(it.name || '').trim());
    if (selected.length === 0) {
      return send(400, { error: 'Selecciona al menos un producto para exportar.' });
    }

    const insertProductStmt = db.prepare(`
      INSERT INTO products (
        couple_id, created_by, name, description, price, quantity, measure_value, measure_unit, is_pack,
        category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const findItemStmt = db.prepare(
      'SELECT id, product_id, category, measure_value, measure_unit FROM list_items WHERE id = ? AND list_id = ? AND couple_id = ?'
    );
    const linkItemStmt = db.prepare(
      'UPDATE list_items SET product_id = ?, name = ?, price = ?, quantity = ?, measure_value = ?, measure_unit = ?, category = ? WHERE id = ? AND couple_id = ?'
    );
    const findProdByIdStmt = db.prepare('SELECT * FROM products WHERE id = ?');

    let linkedCount = 0;
    const createdProducts = [];

    db.exec('BEGIN');
    try {
      for (const it of selected) {
        const name = String(it.name || '').trim();
        const parsedPrice = Number(it.price ?? 0);
        const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice * 100) / 100 : 0;
        const quantity = String(it.quantity ?? '1').trim() || '1';
        const measure = normalizeMeasure(it.measure_value ?? it.measureValue, it.measure_unit ?? it.measureUnit);
        const isPack = it.is_pack === true || it.is_pack === 1 || it.isPack === true ? 1 : 0;
        const rawCat = String(it.category || defaultCategory || '').trim();
        const category = rawCat || 'General';
        const itemStore = String(it.storeLocation ?? it.origin ?? it.store_location ?? storeLocation).trim();
        const visibility = it.visibility === 'public' || it.visibility === 'private' ? it.visibility : defaultVisibility;
        const barcode = String(it.barcode ?? it.sku ?? '').trim();
        const description =
          String(it.description || '').trim() ||
          (itemStore ? `Exportado desde lista "${list.name}" · Origen: ${itemStore}` : `Exportado desde lista "${list.name}"`);

        const pInfo = insertProductStmt.run(
          coupleId,
          user.id,
          name,
          description,
          price,
          quantity,
          measure.measure_value,
          measure.measure_unit,
          isPack,
          category,
          barcode,
          '',
          '[]',
          visibility,
          '',
          itemStore
        );
        const newProdId = Number(pInfo.lastInsertRowid);

        const itemId = Number(it.itemId || 0);
        if (linkItems && itemId > 0) {
          const existingItem = findItemStmt.get(itemId, listId, coupleId);
          if (existingItem && !existingItem.product_id) {
            const itemCategory = category === 'General' && !existingItem.category ? '' : category;
            linkItemStmt.run(newProdId, name, price, quantity, measure.measure_value, measure.measure_unit, itemCategory, itemId, coupleId);
            linkedCount++;
          }
        }

        const rawProd = findProdByIdStmt.get(newProdId);
        if (rawProd) {
          createdProducts.push({
            ...rawProd,
            price: Number(rawProd.price || 0),
            measure_value:
              rawProd.measure_value !== null && rawProd.measure_value !== undefined && rawProd.measure_value !== ''
                ? Number(rawProd.measure_value)
                : null,
            measure_unit: String(rawProd.measure_unit || '').trim(),
            is_pack: Boolean(rawProd.is_pack),
            extra_images: [],
            visibility: rawProd.visibility === 'public' ? 'public' : 'private',
            store_location: String(rawProd.store_location || '').trim(),
            can_edit: true
          });
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    const listItems = db
      .prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.list_id = ? AND li.couple_id = ? ORDER BY li.checked ASC, li.id ASC`)
      .all(listId, coupleId);
    const listTotals = computeListTotals(db, listId, coupleId);

    return send(201, {
      ok: true,
      exportedCount: createdProducts.length,
      linkedCount,
      products: createdProducts,
      listItems,
      listTotals
    });
  }

  // Previsualizar importación de lista creada en Google Keep (texto, Takeout JSON o PDF)
  if (apiPath === '/api/lists/import-keep/preview' && req.method === 'POST') {
    const body = await c.body();
    let rawText = String(body?.rawText || '');
    let pdfPages = 0;

    if (body?.pdfDataUrl || body?.pdfBase64) {
      try {
        const pdfRes = extractTextFromPdf(body.pdfDataUrl || body.pdfBase64);
        pdfPages = pdfRes.pageCount;
        rawText = pdfRes.text;
        if (!rawText.trim()) {
          return send(400, {
            error:
              'El PDF no contiene texto seleccionable (puede estar escaneado como imagen). Copia el texto o expórtalo como texto/JSON.'
          });
        }
      } catch (err) {
        return send(400, { error: err.message || 'No se pudo leer el archivo PDF.' });
      }
    }

    if (!rawText.trim()) {
      return send(400, { error: 'Pega el texto o sube un archivo (.txt, .json o .pdf) de Google Keep para analizar.' });
    }

    const fallbackTitleFromFile = body?.fileName ? String(body.fileName).replace(/\.(pdf|txt|json)$/i, '').trim() : '';

    const products = db
      .prepare(
        "SELECT id, name, price, quantity, category FROM products WHERE couple_id = ? OR visibility = 'public' ORDER BY CASE WHEN couple_id = ? THEN 0 ELSE 1 END, id DESC"
      )
      .all(coupleId, coupleId);

    const preview = parseKeepList(rawText, {
      defaultTitle: body?.defaultTitle || fallbackTitleFromFile,
      includeNegatedAs: body?.includeNegatedAs || 'skip',
      products
    });

    return send(200, { ok: true, preview, extractedText: rawText, pdfPages });
  }

  // Confirmar importación de lista de Google Keep
  if (apiPath === '/api/lists/import-keep/commit' && req.method === 'POST') {
    const body = await c.body();
    const targetMode = ['single', 'per_section', 'existing'].includes(body?.targetMode)
      ? body.targetMode
      : 'single';
    const mergeRepeatedSections = body?.mergeRepeatedSections !== false;
    const alsoSaveProducts = Boolean(body?.alsoSaveProducts);
    const listTitle = String(body?.listTitle || 'Lista Google Keep').trim() || 'Lista Google Keep';
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const selectedItems = rawItems.filter(i => i && i.included !== false && String(i.name || '').trim());

    if (selectedItems.length === 0) {
      return send(400, { error: 'Selecciona al menos un ítem válido para importar.' });
    }

    let existingTargetList = null;
    if (targetMode === 'existing') {
      const targetListId = Number(body?.targetListId);
      existingTargetList = db.prepare('SELECT * FROM lists WHERE id = ? AND couple_id = ?').get(targetListId, coupleId);
      if (!existingTargetList) {
        return send(404, { error: 'La lista destino seleccionada no existe.' });
      }
    }

    const insList = db.prepare('INSERT INTO lists (couple_id, name) VALUES (?, ?)');
    const insItem = db.prepare(
      'INSERT INTO list_items (list_id, couple_id, name, price, quantity, checked, created_by, product_id, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insProd = db.prepare(`
      INSERT INTO products (
        couple_id, created_by, name, description, price, quantity, is_pack,
        category, barcode, image_url, extra_images_json, visibility, ocr_raw_text
      ) VALUES (?, ?, ?, '', ?, ?, 0, ?, '', '', '[]', 'private', '')
    `);

    const createdListIds = [];
    const affectedListIds = new Set();
    let importedCount = 0;
    let createdProductsCount = 0;

    db.exec('BEGIN');
    try {
      let singleListId = null;
      const sectionListMap = new Map();
      const createdProductsByName = new Map();

      if (targetMode === 'single') {
        singleListId = Number(insList.run(coupleId, listTitle).lastInsertRowid);
        createdListIds.push(singleListId);
        affectedListIds.add(singleListId);
      } else if (targetMode === 'existing') {
        affectedListIds.add(existingTargetList.id);
      }

      if (alsoSaveProducts) {
        const existingProds = db.prepare('SELECT id, name FROM products WHERE couple_id = ?').all(coupleId);
        for (const p of existingProds) {
          createdProductsByName.set(normalizeText(p.name), p.id);
        }
      }

      for (let idx = 0; idx < selectedItems.length; idx++) {
        const item = selectedItems[idx];
        const name = String(item.name || '').trim();
        const quantity = String(item.quantity ?? '1').trim() || '1';
        const parsedPrice = Number(item.price);
        const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
        const checked = item.checked ? 1 : 0;
        const sectionLabel = String(item.category || item.section || '').trim();
        const itemCategory = sectionLabel === 'General' ? '' : sectionLabel;

        let targetListId = singleListId;
        if (targetMode === 'existing') {
          targetListId = existingTargetList.id;
        } else if (targetMode === 'per_section') {
          const effectiveSection = sectionLabel || 'General';
          const mapKey = mergeRepeatedSections ? normalizeText(effectiveSection) : `${normalizeText(effectiveSection)}:${idx}`;
          if (!sectionListMap.has(mapKey)) {
            const newName =
              listTitle && listTitle !== 'Lista Google Keep' && normalizeText(listTitle) !== normalizeText(effectiveSection)
                ? `${listTitle} — ${effectiveSection}`
                : effectiveSection;
            const newListId = Number(insList.run(coupleId, newName).lastInsertRowid);
            sectionListMap.set(mapKey, newListId);
            createdListIds.push(newListId);
            affectedListIds.add(newListId);
          }
          targetListId = sectionListMap.get(mapKey);
        }

        let productId = item.product_id ? Number(item.product_id) : null;
        if (alsoSaveProducts && !productId) {
          const normName = normalizeText(name);
          if (createdProductsByName.has(normName)) {
            productId = createdProductsByName.get(normName);
          } else {
            productId = Number(
              insProd.run(coupleId, user.id, name, price, quantity, itemCategory || 'General').lastInsertRowid
            );
            createdProductsByName.set(normName, productId);
            createdProductsCount++;
          }
        }

        insItem.run(targetListId, coupleId, name, price, quantity, checked, user.id, productId, itemCategory);
        importedCount++;
      }

      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    const affectedLists = [];
    for (const lid of affectedListIds) {
      const l = db.prepare('SELECT * FROM lists WHERE id = ? AND couple_id = ?').get(lid, coupleId);
      if (!l) continue;
      l.items = db.prepare(`${ITEM_WITH_PRODUCT_SELECT} WHERE li.list_id = ? AND li.couple_id = ? ORDER BY li.checked ASC, li.id ASC`).all(lid, coupleId);
      const totals = computeListTotals(db, lid, coupleId);
      l.totalPrice = totals.totalPrice;
      l.checkedPrice = totals.checkedPrice;
      affectedLists.push(l);
    }

    return send(201, {
      ok: true,
      targetMode,
      importedCount,
      createdProductsCount,
      createdListIds,
      lists: affectedLists
    });
  }

  return false;
};
