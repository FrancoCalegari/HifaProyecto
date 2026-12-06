const { safeJson } = require('../lib/helpers');

function hydrateProduct(row, coupleId) {
  if (!row) return row;
  return {
    ...row,
    price: Number(row.price || 0),
    is_pack: Boolean(row.is_pack),
    extra_images: safeJson(row.extra_images_json, []),
    visibility: row.visibility === 'public' ? 'public' : 'private',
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

  // 4. Crear producto
  if (apiPath === '/api/products' && req.method === 'POST') {
    const body = await c.body();
    const name = String(body.name || '').trim();
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const description = String(body.description || '').trim();
    const parsedPrice = Number(body.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
    const quantity = String(body.quantity ?? '1').trim() || '1';
    const isPack = body.is_pack === true || body.is_pack === 1 || body.is_pack === '1' || body.is_pack === 'on' ? 1 : 0;
    const category = String(body.category || 'General').trim() || 'General';
    const barcode = String(body.barcode || '').trim();
    const imageUrl = String(body.image_url || '').trim();
    const extraImages = normalizeExtraImages(body.extra_images);
    const visibility = body.visibility === 'public' ? 'public' : 'private';
    const ocrRaw = String(body.ocr_raw_text || '').trim();

    const info = db
      .prepare(`
        INSERT INTO products (
          couple_id, created_by, name, description, price, quantity, is_pack,
          category, barcode, image_url, extra_images_json, visibility, ocr_raw_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        coupleId,
        user.id,
        name,
        description,
        price,
        quantity,
        isPack,
        category,
        barcode,
        imageUrl,
        JSON.stringify(extraImages),
        visibility,
        ocrRaw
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

    db.prepare(`
      UPDATE products SET
        name = ?, description = ?, price = ?, quantity = ?, is_pack = ?, category = ?,
        barcode = ?, image_url = ?, extra_images_json = ?, visibility = ?, ocr_raw_text = ?,
        updated_at = datetime('now')
      WHERE id = ? AND couple_id = ?
    `).run(
      name,
      description,
      price,
      quantity,
      isPack,
      category,
      barcode,
      imageUrl,
      JSON.stringify(extraImages),
      visibility,
      ocrRaw,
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
