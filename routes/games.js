const {
  RARITY_META,
  rollKamasutraDice,
  hydrateGameRoll,
  buildGamesPayload
} = require('../lib/games');

module.exports = async function handle(c) {
  const { req, apiPath, db, user, coupleId, send } = c;

  // 1. Obtener catálogo de poses, tabla de probabilidades, colección e historial
  if (apiPath === '/api/games/kamasutra' && req.method === 'GET') {
    return send(200, {
      ok: true,
      ...buildGamesPayload(db, coupleId)
    });
  }

  // 2. Tirar 1 o 2 dados ponderados y registrar tarjeta revelada
  if (apiPath === '/api/games/kamasutra/roll' && req.method === 'POST') {
    const body = await c.body();
    const rawCount = Number(body?.diceCount ?? body?.dice_count ?? 1);
    const diceCount = rawCount === 2 ? 2 : 1;

    const lastRow = db
      .prepare(
        `SELECT pose_key FROM game_rolls
         WHERE couple_id = ? AND game_type = 'kamasutra_dice'
         ORDER BY id DESC LIMIT 1`
      )
      .get(coupleId);

    const outcome = rollKamasutraDice({
      diceCount,
      lastPoseKey: lastRow?.pose_key || ''
    });

    const info = db
      .prepare(
        `INSERT INTO game_rolls (
          couple_id, user_id, game_type, dice_count, dice_values_json,
          dice_value, rarity, pose_key, pose_name, duration_minutes
        ) VALUES (?, ?, 'kamasutra_dice', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        coupleId,
        user.id,
        outcome.diceCount,
        JSON.stringify(outcome.diceValues),
        outcome.diceValue,
        outcome.rarity,
        outcome.pose.key,
        outcome.pose.name,
        outcome.pose.durationMinutes
      );

    const savedRow = db
      .prepare(
        `SELECT g.*, u.first_name AS rolled_by_name
         FROM game_rolls g
         LEFT JOIN users u ON u.id = g.user_id
         WHERE g.id = ?`
      )
      .get(Number(info.lastInsertRowid));

    const payload = buildGamesPayload(db, coupleId);

    return send(201, {
      ok: true,
      diceCount: outcome.diceCount,
      diceValues: outcome.diceValues,
      diceValue: outcome.diceValue,
      rarity: outcome.rarity,
      rarityLabel: RARITY_META[outcome.rarity]?.label || 'Común',
      probabilities: outcome.probabilities,
      pose: {
        ...outcome.pose,
        rarityLabel: RARITY_META[outcome.rarity]?.label || 'Común',
        rarityColor: RARITY_META[outcome.rarity]?.color || '#94a3b8'
      },
      roll: hydrateGameRoll(savedRow),
      ...payload
    });
  }

  // 3. Actualizar favorita o completada en una tirada del historial
  const rollMatch = apiPath.match(/^\/api\/games\/kamasutra\/rolls\/(\d+)$/);
  if (rollMatch && (req.method === 'PATCH' || req.method === 'PUT')) {
    const id = Number(rollMatch[1]);
    const existing = db
      .prepare("SELECT * FROM game_rolls WHERE id = ? AND couple_id = ? AND game_type = 'kamasutra_dice'")
      .get(id, coupleId);
    if (!existing) return send(404, { error: 'Tirada no encontrada.' });

    const body = await c.body();
    const nextLiked =
      body?.liked !== undefined
        ? (body.liked === true || body.liked === 1 || body.liked === '1' ? 1 : 0)
        : existing.liked;
    const nextCompleted =
      body?.completed !== undefined
        ? (body.completed === true || body.completed === 1 || body.completed === '1' ? 1 : 0)
        : existing.completed;

    db.prepare('UPDATE game_rolls SET liked = ?, completed = ? WHERE id = ? AND couple_id = ?').run(
      nextLiked,
      nextCompleted,
      id,
      coupleId
    );

    const updatedRow = db
      .prepare(
        `SELECT g.*, u.first_name AS rolled_by_name
         FROM game_rolls g
         LEFT JOIN users u ON u.id = g.user_id
         WHERE g.id = ?`
      )
      .get(id);

    return send(200, {
      ok: true,
      roll: hydrateGameRoll(updatedRow),
      ...buildGamesPayload(db, coupleId)
    });
  }

  // 4. Eliminar entrada del historial de juegos
  if (rollMatch && req.method === 'DELETE') {
    const id = Number(rollMatch[1]);
    const info = db
      .prepare("DELETE FROM game_rolls WHERE id = ? AND couple_id = ? AND game_type = 'kamasutra_dice'")
      .run(id, coupleId);
    if (!info.changes) return send(404, { error: 'Tirada no encontrada.' });
    return send(200, {
      ok: true,
      id,
      ...buildGamesPayload(db, coupleId)
    });
  }

  return false;
};
