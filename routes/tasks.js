module.exports = async function handle(c) {
  const { req, apiPath, db, user, coupleId, send } = c;

  if (apiPath === '/api/tasks' && req.method === 'GET') {
    const tasks = db.prepare('SELECT * FROM tasks WHERE couple_id = ? ORDER BY completed ASC, id DESC').all(coupleId);
    return send(200, { tasks });
  }

  if (apiPath === '/api/tasks' && req.method === 'POST') {
    const body = await c.body();
    if (!body.title) return send(400, { error: 'Título requerido' });
    const info = db
      .prepare(
        'INSERT INTO tasks (couple_id, board_name, title, priority, assigned_to, due_datetime, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        coupleId,
        (body.board_name || 'General').trim(),
        body.title.trim(),
        body.priority || 'media',
        body.assigned_to || 'both',
        body.due_datetime || '',
        user.id
      );
    return send(201, { id: Number(info.lastInsertRowid) });
  }

  const taskMatch = apiPath.match(/^\/api\/tasks\/(\d+)$/);
  if (taskMatch && req.method === 'PATCH') {
    const id = Number(taskMatch[1]);
    const body = await c.body();
    if (body.completed !== undefined) {
      const info = db.prepare('UPDATE tasks SET completed = ? WHERE id = ? AND couple_id = ?').run(body.completed ? 1 : 0, id, coupleId);
      if (!info.changes) return send(404, { error: 'Tarea no encontrada' });
    }
    return send(200, { ok: true });
  }

  if (taskMatch && req.method === 'DELETE') {
    const id = Number(taskMatch[1]);
    const info = db.prepare('DELETE FROM tasks WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Tarea no encontrada' });
    return send(200, { ok: true });
  }

  return false;
};
