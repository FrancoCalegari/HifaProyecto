const fs = require('node:fs');
const path = require('node:path');
const { getAuthUser } = require('../lib/auth');
const { buildAndroidExportPayload } = require('../lib/android-export');
const { getLatestRelease, getConfiguredGithubRepo } = require('../lib/mobile-updates');

module.exports = async function handle(c) {
  const { req, res, apiPath, urlObj, ctx, db, send } = c;
  const { getConfig, updateConfig, spiderSqlQuery, spiderListDatabases } = ctx;

  if (apiPath === '/api/mobile/manifest' && req.method === 'GET') {
    const cfg = getConfig();
    const spec = buildAndroidExportPayload(undefined, {
      latestRelease: getLatestRelease(db),
      githubRepo: getConfiguredGithubRepo(cfg),
      minSupportedAndroidVersion: cfg.min_supported_android_version,
      minSupportedAndroidVersionCode: cfg.min_supported_android_version_code
    });
    return send(200, { ok: true, ...spec });
  }

  if (apiPath === '/api/setup' && req.method === 'GET') {
    const cfg = getConfig();
    const auth = getAuthUser(db, req);
    if (auth && auth.user.role === 'admin') {
      return send(200, { config: cfg });
    }
    return send(200, {
      config: {
        db_mode: cfg.db_mode,
        storage_mode: cfg.storage_mode,
        spidercloudstrogaeid: cfg.spidercloudstrogaeid,
        setup_completed: cfg.setup_completed
      }
    });
  }

  if (apiPath === '/api/setup' && req.method === 'POST') {
    const auth = getAuthUser(db, req);
    if (!auth || auth.user.role !== 'admin') {
      return send(403, { error: 'Acceso denegado: Se requiere rol de administrador para modificar el motor del SaaS.' });
    }

    const body = await c.body();
    const updated = updateConfig({
      db_mode: body.db_mode || 'local',
      storage_mode: body.storage_mode || 'local',
      spiderwebdbname: body.spiderwebdbname,
      spiderapikey: body.spiderapikey,
      spidercloudstrogaeid: body.spidercloudstrogaeid,
      spiderweb_api_url: body.spiderweb_api_url,
      setup_completed: '1'
    });
    return send(200, { ok: true, config: updated });
  }

  if (apiPath === '/api/spiderweb/test' && req.method === 'POST') {
    const auth = getAuthUser(db, req);
    if (!auth || auth.user.role !== 'admin') {
      return send(403, { error: 'Acceso denegado: Se requiere rol de administrador.' });
    }
    const body = await c.body();
    if (body.spiderapikey) updateConfig(body);
    try {
      if (body.query) {
        const data = await spiderSqlQuery(body.query);
        return send(200, { ok: true, data });
      }
      const dbs = await spiderListDatabases();
      return send(200, { ok: true, databases: dbs });
    } catch (err) {
      return send(200, { ok: false, error: err.message });
    }
  }

  if (apiPath.startsWith('/api/storage/remote/') && req.method === 'GET') {
    const fileId = apiPath.split('/').pop();
    const etag = `"sw-${fileId}"`;
    const cacheHeaders = {
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: etag
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, cacheHeaders);
      res.end();
      return true;
    }

    // Servir desde caché local (/tmp/hifa-data/uploads) si este contenedor ya la descargó/subió
    try {
      if (ctx?.dataDir) {
        const row = db
          .prepare('SELECT local_filename, mime_type FROM media_assets WHERE remote_file_id = ? LIMIT 1')
          .get(String(fileId));
        if (row && row.local_filename) {
          const cachedPath = path.join(ctx.dataDir, 'uploads', path.basename(row.local_filename));
          if (fs.existsSync(cachedPath)) {
            res.writeHead(200, {
              ...cacheHeaders,
              'Content-Type': row.mime_type || 'application/octet-stream'
            });
            fs.createReadStream(cachedPath).pipe(res);
            return true;
          }
        }
      }
    } catch (_) {}

    const cfg = getConfig();
    try {
      const resp = await fetch(`${cfg.spiderweb_api_url}/storage/files/${fileId}`, {
        headers: { 'X-API-KEY': cfg.spiderapikey },
        signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) {
        const buf = Buffer.from(await resp.arrayBuffer());
        const contentType = resp.headers.get('content-type') || 'application/octet-stream';
        if (ctx?.dataDir && buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
          try {
            const cacheName = `sw-cache-${String(fileId).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
            const cachePath = path.join(ctx.dataDir, 'uploads', cacheName);
            fs.mkdirSync(path.dirname(cachePath), { recursive: true });
            fs.writeFileSync(cachePath, buf);
            db.prepare('UPDATE media_assets SET local_filename = COALESCE(NULLIF(local_filename, \'\'), ?) WHERE remote_file_id = ?')
              .run(cacheName, String(fileId));
          } catch (_) {}
        }
        res.writeHead(200, { ...cacheHeaders, 'Content-Type': contentType });
        res.end(buf);
        return true;
      }
    } catch (_) {}
    const fallback = urlObj.searchParams.get('fallback');
    if (fallback) {
      res.writeHead(302, { Location: fallback });
      res.end();
      return true;
    }
    return send(404, { error: 'Archivo remoto no encontrado' });
  }

  return false;
};
