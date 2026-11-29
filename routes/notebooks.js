module.exports = async function handle(c) {
  const { req, apiPath, db, user, coupleId, send } = c;

  if (apiPath === '/api/notebooks' && req.method === 'GET') {
    const notebooks = db.prepare('SELECT * FROM notebooks WHERE couple_id = ? ORDER BY id ASC').all(coupleId);
    const pages = db.prepare('SELECT * FROM notebook_pages WHERE couple_id = ? ORDER BY id ASC').all(coupleId);
    for (const nb of notebooks) {
      nb.pages = pages.filter(p => p.notebook_id === nb.id);
    }
    return send(200, { notebooks });
  }

  if (apiPath === '/api/notebooks' && req.method === 'POST') {
    const body = await c.body();
    const title = String(body.title || '').trim();
    if (!title) return send(400, { error: 'Título del cuaderno requerido' });
    const info = db
      .prepare('INSERT INTO notebooks (couple_id, title, icon, created_by) VALUES (?, ?, ?, ?)')
      .run(coupleId, title, body.icon || '📓', user.id);
    const nbId = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO notebook_pages (notebook_id, couple_id, title, markdown_content) VALUES (?, ?, ?, ?)').run(
      nbId,
      coupleId,
      'Página 1',
      `# ${title}\n\nEscribe aquí texto, listas, fotos o checkboxes:\n- [ ] Idea 1\n- [x] Idea 2`
    );
    return send(201, { id: nbId });
  }

  const addPageMatch = apiPath.match(/^\/api\/notebooks\/(\d+)\/pages$/);
  if (addPageMatch && req.method === 'POST') {
    const nbId = Number(addPageMatch[1]);
    const notebook = db.prepare('SELECT id FROM notebooks WHERE id = ? AND couple_id = ?').get(nbId, coupleId);
    if (!notebook) return send(404, { error: 'Cuaderno no encontrado' });

    const body = await c.body();
    const title = String(body.title || '').trim();
    if (!title) return send(400, { error: 'Título de página requerido' });
    const info = db
      .prepare('INSERT INTO notebook_pages (notebook_id, couple_id, title, markdown_content) VALUES (?, ?, ?, ?)')
      .run(nbId, coupleId, title, body.markdown_content || `# ${title}\n`);
    return send(201, { id: Number(info.lastInsertRowid) });
  }

  const nbMatch = apiPath.match(/^\/api\/notebooks\/(\d+)$/);
  if (nbMatch && req.method === 'DELETE') {
    const id = Number(nbMatch[1]);
    db.prepare('DELETE FROM notebook_pages WHERE notebook_id = ? AND couple_id = ?').run(id, coupleId);
    const info = db.prepare('DELETE FROM notebooks WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Cuaderno no encontrado' });
    return send(200, { ok: true });
  }

  const pageMatch = apiPath.match(/^\/api\/pages\/(\d+)$/);
  if (pageMatch && req.method === 'PUT') {
    const id = Number(pageMatch[1]);
    const existing = db.prepare('SELECT * FROM notebook_pages WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Página no encontrada' });

    const body = await c.body();
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    if (!title) return send(400, { error: 'Título de página requerido' });
    const markdown = body.markdown_content !== undefined ? String(body.markdown_content) : existing.markdown_content;

    db.prepare(
      "UPDATE notebook_pages SET title = ?, markdown_content = ?, updated_at = datetime('now') WHERE id = ? AND couple_id = ?"
    ).run(title, markdown, id, coupleId);
    return send(200, { ok: true });
  }

  if (pageMatch && req.method === 'DELETE') {
    const id = Number(pageMatch[1]);
    const info = db.prepare('DELETE FROM notebook_pages WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Página no encontrada' });
    return send(200, { ok: true });
  }

  return false;
};
