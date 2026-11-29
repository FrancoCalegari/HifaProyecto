function computeListTotals(db, listId, coupleId) {
  const items = db
    .prepare('SELECT price, checked FROM list_items WHERE list_id = ? AND couple_id = ?')
    .all(listId, coupleId);
  return {
    totalPrice: items.reduce((acc, i) => acc + Number(i.price || 0), 0),
    checkedPrice: items.filter(i => i.checked).reduce((acc, i) => acc + Number(i.price || 0), 0)
  };
}

async function syncVercelMutation(ctx) {
  if (process.env.VERCEL === '1' && typeof ctx?.syncDbToCloud === 'function') {
    await ctx.syncDbToCloud().catch(() => {});
  }
}

module.exports = async function handle(c) {
  const { req, apiPath, ctx, db, user, coupleId, send } = c;

  if (apiPath === '/api/lists' && req.method === 'GET') {
    const lists = db.prepare('SELECT * FROM lists WHERE couple_id = ? ORDER BY id ASC').all(coupleId);
    const items = db.prepare('SELECT * FROM list_items WHERE couple_id = ? ORDER BY checked ASC, id ASC').all(coupleId);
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

    await syncVercelMutation(ctx);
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

    const info = db
      .prepare('INSERT INTO list_items (list_id, couple_id, name, price, quantity, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(listId, coupleId, name, price, quantity, user.id);

    const item = db.prepare('SELECT * FROM list_items WHERE id = ?').get(Number(info.lastInsertRowid));
    const listTotals = computeListTotals(db, listId, coupleId);

    await syncVercelMutation(ctx);
    return send(201, { id: item.id, item, listTotals });
  }

  const listMatch = apiPath.match(/^\/api\/lists\/(\d+)$/);
  if (listMatch && req.method === 'DELETE') {
    const id = Number(listMatch[1]);
    db.prepare('DELETE FROM list_items WHERE list_id = ? AND couple_id = ?').run(id, coupleId);
    const info = db.prepare('DELETE FROM lists WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Lista no encontrada' });

    await syncVercelMutation(ctx);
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
    const checked = body.checked !== undefined ? (body.checked ? 1 : 0) : existing.checked;

    db.prepare('UPDATE list_items SET name = ?, price = ?, quantity = ?, checked = ? WHERE id = ? AND couple_id = ?').run(
      name,
      price,
      quantity,
      checked,
      id,
      coupleId
    );
    const updated = db.prepare('SELECT * FROM list_items WHERE id = ?').get(id);
    const listTotals = computeListTotals(db, updated.list_id, coupleId);

    await syncVercelMutation(ctx);
    return send(200, { ok: true, item: updated, listTotals });
  }

  if (itemMatch && req.method === 'DELETE') {
    const id = Number(itemMatch[1]);
    const existing = db.prepare('SELECT id, list_id FROM list_items WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Ítem no encontrado' });

    db.prepare('DELETE FROM list_items WHERE id = ? AND couple_id = ?').run(id, coupleId);
    const listTotals = computeListTotals(db, existing.list_id, coupleId);

    await syncVercelMutation(ctx);
    return send(200, { ok: true, id, listId: existing.list_id, listTotals });
  }

  return false;
};
