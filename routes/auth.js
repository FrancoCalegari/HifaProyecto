const crypto = require('node:crypto');
const { hashPassword, verifyPassword, createSessionToken, getAuthUser } = require('../lib/auth');
const { safeJson, defaultAvatarSvg } = require('../lib/helpers');

function cookieFlags(req) {
  const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
}

module.exports = async function handle(c) {
  const { req, apiPath, ctx, db, user, send } = c;
  const { saveUploadFile } = ctx;

  if (apiPath === '/api/auth/register' && req.method === 'POST') {
    const body = await c.body();
    const firstName = String(body.first_name ?? '').trim();
    const lastName = String(body.last_name ?? '').trim();
    const ageNum = Number(body.age);
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const rawPassword = String(body.password ?? '');
    if (!firstName || !lastName || !cleanEmail || !rawPassword.trim() || !Number.isFinite(ageNum) || ageNum < 14) {
      return send(400, { error: 'Nombre, apellido, edad (>= 14), correo y contraseña válidos son obligatorios.' });
    }
    if (rawPassword.length < 4) {
      return send(400, { error: 'La contraseña debe tener al menos 4 caracteres.' });
    }
    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
    if (exists) {
      return send(409, { error: 'El correo ya está registrado.' });
    }
    const pairCode = 'HIFA-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const avatarRaw = typeof body.avatar_url === 'string' ? body.avatar_url.trim() : '';
    const finalAvatar = avatarRaw || defaultAvatarSvg(`${firstName} ${lastName}`);
    const pwHash = hashPassword(rawPassword);
    const info = db
      .prepare(
        'INSERT INTO users (first_name, last_name, age, email, password_hash, avatar_url, pair_code) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(firstName, lastName, ageNum, cleanEmail, pwHash, finalAvatar, pairCode);

    const userId = Number(info.lastInsertRowid);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    const token = createSessionToken(user);
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, userId);

    delete user.password_hash;
    user.tastes = safeJson(user.tastes_json, {});

    return send(201,
      { token, user },
      { 'Set-Cookie': `hifa_token=${token}; ${cookieFlags(req)}` }
    );
  }

  if (apiPath === '/api/auth/login' && req.method === 'POST') {
    const body = await c.body();
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const rawPassword = String(body.password || '');
    let activeDb = db;
    let activeCtx = ctx;
    let foundUser = activeDb.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail);

    if (!foundUser || !verifyPassword(rawPassword, foundUser.password_hash)) {
      const cfg = typeof activeCtx.getConfig === 'function' ? activeCtx.getConfig() : {};
      const isCloudMode =
        process.env.VERCEL === '1' ||
        process.env.CLOUD_SYNC === '1' ||
        cfg.db_mode === 'spiderweb';

      if (isCloudMode && typeof activeCtx.reloadFromCloud === 'function') {
        try {
          const reloaded = await activeCtx.reloadFromCloud();
          if (reloaded && reloaded.ctx && reloaded.ctx.db) {
            activeCtx = reloaded.ctx;
            activeDb = reloaded.ctx.db;
            foundUser = activeDb.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail);
          }
        } catch (err) {
          console.error('[Auth] Error al recargar DB desde Cloud Storage:', err.message);
        }
      }

      if ((!foundUser || !verifyPassword(rawPassword, foundUser.password_hash)) &&
          cfg.db_mode === 'spiderweb' && cfg.spiderapikey && cfg.spiderwebdbname &&
          typeof activeCtx.spiderSqlQuery === 'function') {
        try {
          const escapedEmail = cleanEmail.replace(/'/g, "''");
          const remoteRes = await activeCtx.spiderSqlQuery(
            `SELECT * FROM users WHERE LOWER(email) = '${escapedEmail}' LIMIT 1`
          );
          const remoteUser = remoteRes && Array.isArray(remoteRes.result) ? remoteRes.result[0] : null;
          if (remoteUser && verifyPassword(rawPassword, remoteUser.password_hash)) {
            activeDb.prepare(`
              INSERT INTO users (id, first_name, last_name, age, email, password_hash, avatar_url, couple_id, pair_code, tastes_json, profile_completed, role)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(email) DO UPDATE SET
                first_name = excluded.first_name,
                last_name = excluded.last_name,
                age = excluded.age,
                password_hash = excluded.password_hash,
                avatar_url = excluded.avatar_url,
                couple_id = excluded.couple_id,
                pair_code = excluded.pair_code,
                tastes_json = excluded.tastes_json,
                profile_completed = excluded.profile_completed,
                role = excluded.role
            `).run(
              remoteUser.id,
              remoteUser.first_name || 'Usuario',
              remoteUser.last_name || '',
              Number(remoteUser.age || 18),
              cleanEmail,
              remoteUser.password_hash,
              remoteUser.avatar_url || '',
              remoteUser.couple_id || null,
              remoteUser.pair_code || ('HIFA-' + crypto.randomBytes(3).toString('hex').toUpperCase()),
              remoteUser.tastes_json || '{}',
              Number(remoteUser.profile_completed || 0),
              remoteUser.role || 'user'
            );
            foundUser = activeDb.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail);
          }
        } catch (err) {
          console.error('[Auth] Error al consultar usuario remoto en SpiderWebAPI:', err.message);
        }
      }
    }

    if (!foundUser || !verifyPassword(rawPassword, foundUser.password_hash)) {
      return send(401, { error: 'Credenciales inválidas.' });
    }
    const token = createSessionToken(foundUser);
    activeDb.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, foundUser.id);
    if (activeCtx !== ctx && typeof activeCtx.scheduleDbSync === 'function') {
      activeCtx.scheduleDbSync(process.env.VERCEL ? 300 : 2500);
    }
    delete foundUser.password_hash;
    foundUser.tastes = safeJson(foundUser.tastes_json, {});
    return send(200,
      { token, user: foundUser },
      { 'Set-Cookie': `hifa_token=${token}; ${cookieFlags(req)}` }
    );
  }

  if (apiPath === '/api/auth/logout' && req.method === 'POST') {
    const auth = getAuthUser(db, req);
    if (auth) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(auth.token);
    }
    return send(200,
      { ok: true },
      { 'Set-Cookie': 'hifa_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
    );
  }

  // Upload endpoint (works authenticated or during registration)
  if (apiPath === '/api/upload' && req.method === 'POST') {
    const body = await c.body();
    const filename = String(body.filename || 'upload.png').trim() || 'upload.png';
    const rawDataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const rawBase64 = typeof body.base64 === 'string' ? body.base64.trim() : '';

    let mimeType = typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : 'application/octet-stream';
    let b64Payload = '';

    const sourceStr = rawDataUrl || rawBase64;
    const dataUrlMatch = sourceStr.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].trim();
      b64Payload = dataUrlMatch[2].replace(/\s+/g, '');
    } else if (rawBase64) {
      b64Payload = rawBase64.replace(/\s+/g, '');
    }

    if (!b64Payload) {
      return send(400, { error: 'Formato dataUrl o base64 inválido' });
    }
    const buffer = Buffer.from(b64Payload, 'base64');
    if (buffer.length === 0) {
      return send(400, { error: 'Archivo vacío o base64 inválido' });
    }
    const saved = await saveUploadFile(filename, buffer, mimeType);
    return send(200, saved);
  }

  return false;
};
