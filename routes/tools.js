const { safeJson } = require('../lib/helpers');

const ROULETTE_IDEM_TTL_MS = 5 * 60 * 1000;
const ROULETTE_RAPID_WINDOW_SECONDS = 15;
const rouletteIdempotencyCache = new Map();
const coupleRouletteLocks = new Map();

function normalizeRouletteText(val) {
  return String(val ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeRouletteOptionsSignature(options) {
  return JSON.stringify((Array.isArray(options) ? options : []).map(normalizeRouletteText));
}

function pruneRouletteIdempotencyCache(now = Date.now()) {
  if (rouletteIdempotencyCache.size <= 200) return;
  for (const [k, entry] of rouletteIdempotencyCache.entries()) {
    if (!entry || entry.expiresAt <= now) {
      rouletteIdempotencyCache.delete(k);
    }
  }
}

async function withCoupleRouletteLock(coupleId, fn) {
  const key = String(coupleId);
  const prev = coupleRouletteLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => {
    release = resolve;
  });
  const chained = prev.then(() => current, () => current);
  coupleRouletteLocks.set(key, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (coupleRouletteLocks.get(key) === chained) {
      coupleRouletteLocks.delete(key);
    }
  }
}

function parseRouletteOptions(raw) {
  return Array.isArray(raw)
    ? raw.map(s => String(s ?? '').trim()).filter(Boolean)
    : String(raw || '')
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
}

function hydrateRoulette(row) {
  if (!row) return row;
  if ('age_seconds' in row) delete row.age_seconds;
  row.options = safeJson(row.options_json, []);
  return row;
}

function normalizePlanMedia(raw) {
  const list = Array.isArray(raw) ? raw : safeJson(raw, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter(item => item && typeof item.url === 'string' && item.url.trim())
    .map(item => ({
      url: item.url.trim(),
      type: item.type === 'video' ? 'video' : 'image',
      name: String(item.name || '').trim()
    }));
}

function hydratePlan(row) {
  if (!row) return row;
  row.media = normalizePlanMedia(row.media_json);
  if (row.couple_id === null) row.selected_for_week = 0;
  return row;
}

function selectPlanForCouple(db, coupleId, userId, target) {
  db.prepare('UPDATE weekly_plans SET selected_for_week = 0 WHERE couple_id = ?').run(coupleId);

  if (target.couple_id === null) {
    const existingClone = db
      .prepare('SELECT * FROM weekly_plans WHERE couple_id = ? AND title = ? LIMIT 1')
      .get(coupleId, target.title);
    if (existingClone) {
      db.prepare('UPDATE weekly_plans SET selected_for_week = 1 WHERE id = ? AND couple_id = ?').run(
        existingClone.id,
        coupleId
      );
      existingClone.selected_for_week = 1;
      return hydratePlan(existingClone);
    }

    const info = db
      .prepare(`
        INSERT INTO weekly_plans (
          couple_id, title, category, weather, source, selected_for_week, proposed_by,
          description, location, planned_by, planned_date, status, rating, journal_text, mood, media_json
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        coupleId,
        target.title,
        target.category || 'Cita',
        target.weather || 'Cualquiera',
        target.source || 'system',
        userId,
        target.description || '',
        target.location || '',
        target.planned_by || '',
        target.planned_date || '',
        target.status || 'pending',
        Number(target.rating || 0),
        target.journal_text || '',
        target.mood || '',
        target.media_json || '[]'
      );
    return hydratePlan(db.prepare('SELECT * FROM weekly_plans WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  db.prepare('UPDATE weekly_plans SET selected_for_week = 1 WHERE id = ? AND couple_id = ?').run(target.id, coupleId);
  target.selected_for_week = 1;
  return hydratePlan(target);
}

module.exports = async function handle(c) {
  const { req, apiPath, ctx, db, user, partner, coupleId, send } = c;
  const { generateAiPlans } = ctx;

  if (apiPath === '/api/roulettes' && req.method === 'GET') {
    const rows = db.prepare('SELECT * FROM roulettes WHERE couple_id = ? ORDER BY id DESC').all(coupleId);
    return send(200, { roulettes: rows.map(hydrateRoulette) });
  }

  if (apiPath === '/api/roulettes' && req.method === 'POST') {
    const body = await c.body();
    const name = String(body.name || '').trim();
    const options = parseRouletteOptions(body.options);
    if (!name || options.length < 2) {
      return send(400, { error: 'Nombre y al menos 2 opciones son requeridos.' });
    }

    const rawIdemKey = req.headers?.['x-idempotency-key'] || body.idempotency_key || body.client_request_id || '';
    const idemKey = String(rawIdemKey).trim().slice(0, 128);

    return withCoupleRouletteLock(coupleId, async () => {
      const now = Date.now();
      pruneRouletteIdempotencyCache(now);

      if (idemKey) {
        const cached = rouletteIdempotencyCache.get(`${coupleId}:${idemKey}`);
        if (cached && cached.expiresAt > now) {
          const existingById = db
            .prepare('SELECT * FROM roulettes WHERE id = ? AND couple_id = ?')
            .get(cached.rouletteId, coupleId);
          if (existingById) {
            const hydrated = hydrateRoulette(existingById);
            return send(200, { ok: true, deduplicated: true, reason: 'idempotency_key', id: hydrated.id, roulette: hydrated });
          }
        }
      }

      const normName = normalizeRouletteText(name);
      const normOptsSig = normalizeRouletteOptionsSignature(options);
      const existingRows = db
        .prepare(
          `SELECT *, CAST((julianday('now') - julianday(created_at)) * 86400 AS INTEGER) AS age_seconds
           FROM roulettes
           WHERE couple_id = ?
           ORDER BY id DESC`
        )
        .all(coupleId);

      // 1) Evitar duplicados exactos (mismo nombre normalizado y mismas opciones normalizadas)
      const exactMatch = existingRows.find(row => {
        if (normalizeRouletteText(row.name) !== normName) return false;
        const rowOpts = safeJson(row.options_json, []);
        return normalizeRouletteOptionsSignature(rowOpts) === normOptsSig;
      });
      if (exactMatch) {
        const hydrated = hydrateRoulette(exactMatch);
        if (idemKey) {
          rouletteIdempotencyCache.set(`${coupleId}:${idemKey}`, {
            rouletteId: hydrated.id,
            expiresAt: now + ROULETTE_IDEM_TTL_MS
          });
        }
        return send(200, { ok: true, deduplicated: true, reason: 'duplicate_roulette', id: hydrated.id, roulette: hydrated });
      }

      // 2) Proteger contra múltiples clics rápidos seguidos en mismo nombre dentro de la ventana temporal
      const rapidNameMatch = existingRows.find(
        row =>
          normalizeRouletteText(row.name) === normName &&
          row.age_seconds !== null &&
          row.age_seconds >= -2 &&
          row.age_seconds <= ROULETTE_RAPID_WINDOW_SECONDS
      );
      if (rapidNameMatch) {
        const hydrated = hydrateRoulette(rapidNameMatch);
        if (idemKey) {
          rouletteIdempotencyCache.set(`${coupleId}:${idemKey}`, {
            rouletteId: hydrated.id,
            expiresAt: now + ROULETTE_IDEM_TTL_MS
          });
        }
        return send(200, { ok: true, deduplicated: true, reason: 'recent_duplicate_name', id: hydrated.id, roulette: hydrated });
      }

      const info = db
        .prepare('INSERT INTO roulettes (couple_id, name, options_json) VALUES (?, ?, ?)')
        .run(coupleId, name, JSON.stringify(options));
      const created = hydrateRoulette(
        db.prepare('SELECT * FROM roulettes WHERE id = ? AND couple_id = ?').get(Number(info.lastInsertRowid), coupleId)
      );
      if (idemKey && created?.id) {
        rouletteIdempotencyCache.set(`${coupleId}:${idemKey}`, {
          rouletteId: created.id,
          expiresAt: now + ROULETTE_IDEM_TTL_MS
        });
      }
      return send(201, { id: created.id, roulette: created });
    });
  }

  const roulMatch = apiPath.match(/^\/api\/roulettes\/(\d+)$/);
  if (roulMatch && (req.method === 'PUT' || req.method === 'PATCH')) {
    const id = Number(roulMatch[1]);
    const existing = db.prepare('SELECT * FROM roulettes WHERE id = ? AND couple_id = ?').get(id, coupleId);
    if (!existing) return send(404, { error: 'Ruleta no encontrada.' });
    const body = await c.body();
    const name = body.name !== undefined ? String(body.name ?? '').trim() : existing.name;
    const options = body.options !== undefined ? parseRouletteOptions(body.options) : safeJson(existing.options_json, []);
    if (!name || options.length < 2) {
      return send(400, { error: 'Nombre y al menos 2 opciones son requeridos.' });
    }
    db.prepare('UPDATE roulettes SET name = ?, options_json = ? WHERE id = ? AND couple_id = ?').run(
      name,
      JSON.stringify(options),
      id,
      coupleId
    );
    const updated = hydrateRoulette(
      db.prepare('SELECT * FROM roulettes WHERE id = ? AND couple_id = ?').get(id, coupleId)
    );
    return send(200, { ok: true, id: updated.id, roulette: updated });
  }

  if (roulMatch && req.method === 'DELETE') {
    const id = Number(roulMatch[1]);
    const info = db.prepare('DELETE FROM roulettes WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Ruleta no encontrada.' });
    return send(200, { ok: true });
  }

  // Módulo de Planes (Citas), IA y Journaling
  if (apiPath === '/api/plans' && req.method === 'GET') {
    const plans = db
      .prepare(`
        SELECT * FROM weekly_plans
        WHERE couple_id IS NULL OR couple_id = ?
        ORDER BY selected_for_week DESC, COALESCE(NULLIF(planned_date, ''), created_at) DESC, id DESC
      `)
      .all(coupleId)
      .map(hydratePlan);
    return send(200, { plans });
  }

  if (apiPath === '/api/plans' && req.method === 'POST') {
    const body = await c.body();
    if (!body.title || !String(body.title).trim()) {
      return send(400, { error: 'Título del plan requerido' });
    }
    const media = normalizePlanMedia(body.media);
    const status = body.status === 'completed' ? 'completed' : 'pending';
    const rating = Math.max(0, Math.min(5, Number(body.rating || 0) || 0));
    const info = db
      .prepare(`
        INSERT INTO weekly_plans (
          couple_id, title, category, weather, source, proposed_by,
          description, location, planned_by, planned_date, status, rating, journal_text, mood, media_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        coupleId,
        String(body.title).trim(),
        String(body.category || 'Cita').trim(),
        String(body.weather || 'Cualquiera').trim(),
        'user',
        user.id,
        String(body.description || '').trim(),
        String(body.location || '').trim(),
        String(body.planned_by || user.first_name || '').trim(),
        String(body.planned_date || '').trim(),
        status,
        rating,
        String(body.journal_text || '').trim(),
        String(body.mood || '').trim(),
        JSON.stringify(media)
      );
    const created = hydratePlan(db.prepare('SELECT * FROM weekly_plans WHERE id = ?').get(Number(info.lastInsertRowid)));
    return send(201, { id: created.id, plan: created });
  }

  if (apiPath === '/api/plans/random' && req.method === 'POST') {
    const plans = db.prepare('SELECT * FROM weekly_plans WHERE couple_id IS NULL OR couple_id = ?').all(coupleId);
    if (plans.length === 0) return send(400, { error: 'No hay planes cargados' });
    const rawChosen = plans[Math.floor(Math.random() * plans.length)];
    const chosen = selectPlanForCouple(db, coupleId, user.id, rawChosen);
    return send(200, { chosen });
  }

  if (apiPath === '/api/plans/ai' && req.method === 'POST') {
    const myTastes = user.tastes || {};
    const pTastes = partner?.tastes || {};
    const coupleContext = {
      foods: [myTastes.favorite_food, pTastes.favorite_food],
      movies: [myTastes.favorite_series_movies, pTastes.favorite_series_movies],
      weathers: [myTastes.favorite_weather, pTastes.favorite_weather],
      plans: [myTastes.favorite_plan, pTastes.favorite_plan],
      extra: [myTastes.additional_tastes, pTastes.additional_tastes]
    };
    const aiResult = await generateAiPlans(coupleContext);
    const providerLabel = aiResult.provider || 'SpiderIA';
    const ins = db.prepare(
      'INSERT INTO weekly_plans (couple_id, title, category, weather, source, proposed_by, planned_by) VALUES (?, ?, ?, ?, \'ai\', ?, ?)'
    );
    const inserted = [];
    for (const p of aiResult.plans) {
      const info = ins.run(coupleId, p.title, p.category || 'IA', p.weather || 'Cualquiera', user.id, providerLabel);
      inserted.push({ id: Number(info.lastInsertRowid), ...p, source: 'ai', planned_by: providerLabel, media: [] });
    }
    return send(200, { provider: providerLabel, model: aiResult.model || null, plans: inserted });
  }

  const planSelectMatch = apiPath.match(/^\/api\/plans\/(\d+)\/select$/);
  if (planSelectMatch && req.method === 'POST') {
    const id = Number(planSelectMatch[1]);
    const target = db.prepare('SELECT * FROM weekly_plans WHERE id = ? AND (couple_id IS NULL OR couple_id = ?)').get(id, coupleId);
    if (!target) return send(404, { error: 'Plan no encontrado' });
    const chosen = selectPlanForCouple(db, coupleId, user.id, target);
    return send(200, { ok: true, chosen });
  }

  if (apiPath.match(/^\/api\/plans\/\d+$/) && req.method === 'PUT') {
    const id = Number(apiPath.split('/').pop());
    const existing = db.prepare('SELECT * FROM weekly_plans WHERE id = ? AND (couple_id IS NULL OR couple_id = ?)').get(id, coupleId);
    if (!existing) return send(404, { error: 'Plan no encontrado' });

    const body = await c.body();
    const title = body.title !== undefined ? String(body.title).trim() : existing.title;
    if (!title) return send(400, { error: 'Título del plan requerido' });

    const category = body.category !== undefined ? String(body.category).trim() || 'Cita' : existing.category;
    const weather = body.weather !== undefined ? String(body.weather).trim() || 'Cualquiera' : existing.weather;
    const description = body.description !== undefined ? String(body.description).trim() : (existing.description || '');
    const location = body.location !== undefined ? String(body.location).trim() : (existing.location || '');
    const plannedBy = body.planned_by !== undefined ? String(body.planned_by).trim() : (existing.planned_by || '');
    const plannedDate = body.planned_date !== undefined ? String(body.planned_date).trim() : (existing.planned_date || '');
    const status = body.status !== undefined ? (body.status === 'completed' ? 'completed' : 'pending') : (existing.status || 'pending');
    const rating = body.rating !== undefined ? Math.max(0, Math.min(5, Number(body.rating || 0) || 0)) : Number(existing.rating || 0);
    const journalText = body.journal_text !== undefined ? String(body.journal_text).trim() : (existing.journal_text || '');
    const mood = body.mood !== undefined ? String(body.mood).trim() : (existing.mood || '');
    const media = body.media !== undefined ? normalizePlanMedia(body.media) : normalizePlanMedia(existing.media_json);

    let savedId = id;
    if (existing.couple_id === null) {
      // Clonar plan base del sistema en un registro editable propio de la pareja
      const wasSelected = existing.selected_for_week ? 1 : 0;
      if (wasSelected) {
        db.prepare('UPDATE weekly_plans SET selected_for_week = 0 WHERE id = ?').run(id);
      }
      const info = db
        .prepare(`
          INSERT INTO weekly_plans (
            couple_id, title, category, weather, source, selected_for_week, proposed_by,
            description, location, planned_by, planned_date, status, rating, journal_text, mood, media_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          coupleId, title, category, weather, existing.source || 'system', wasSelected, user.id,
          description, location, plannedBy, plannedDate, status, rating, journalText, mood, JSON.stringify(media)
        );
      savedId = Number(info.lastInsertRowid);
    } else {
      db.prepare(`
        UPDATE weekly_plans SET
          title = ?, category = ?, weather = ?, description = ?, location = ?,
          planned_by = ?, planned_date = ?, status = ?, rating = ?,
          journal_text = ?, mood = ?, media_json = ?
        WHERE id = ? AND couple_id = ?
      `).run(
        title, category, weather, description, location,
        plannedBy, plannedDate, status, rating,
        journalText, mood, JSON.stringify(media),
        id, coupleId
      );
    }

    const updated = hydratePlan(db.prepare('SELECT * FROM weekly_plans WHERE id = ?').get(savedId));
    return send(200, { ok: true, id: savedId, plan: updated });
  }

  const planDelMatch = apiPath.match(/^\/api\/plans\/(\d+)$/);
  if (planDelMatch && req.method === 'DELETE') {
    const id = Number(planDelMatch[1]);
    const info = db.prepare('DELETE FROM weekly_plans WHERE id = ? AND couple_id = ?').run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Plan no encontrado' });
    return send(200, { ok: true });
  }

  return false;
};
