const {
  checkForAppUpdate,
  getLatestRelease,
  upsertRelease,
  verifyPublishWebhookAuth
} = require('../lib/mobile-updates');
const { normalizeBaseUrl } = require('../lib/android-export');

module.exports = async function handle(c) {
  const { req, res, apiPath, urlObj, ctx, db, send } = c;
  const getConfig = ctx?.getConfig || (() => ({}));

  // 1. Verificar si existe actualización disponible para Android
  if (apiPath === '/api/mobile/version' && req.method === 'GET') {
    const cfg = getConfig();
    const hostHeader = req.headers.host;
    const proto = String(req.headers['x-forwarded-proto'] || (hostHeader && hostHeader.includes('localhost') ? 'http' : 'https'));
    const requestBaseUrl = hostHeader ? `${proto}://${hostHeader}` : undefined;

    const result = checkForAppUpdate(db, {
      currentVersionCode: urlObj.searchParams.get('currentVersionCode') ?? urlObj.searchParams.get('versionCode'),
      currentVersionName: urlObj.searchParams.get('currentVersionName') ?? urlObj.searchParams.get('versionName') ?? '',
      channel: urlObj.searchParams.get('channel') || 'stable',
      baseUrl: normalizeBaseUrl(requestBaseUrl),
      cfg
    });

    return send(200, result);
  }

  // 2. Endpoint estable de descarga (redirige 302 al CDN de GitHub Releases u host configurado)
  if (apiPath === '/api/mobile/download' && req.method === 'GET') {
    const channel = urlObj.searchParams.get('channel') || 'stable';
    const latest = getLatestRelease(db, { channel });
    if (!latest || !latest.apkUrl) {
      return send(404, {
        error: 'Aún no hay una versión APK publicada para descargar.',
        channel
      });
    }

    try {
      db.prepare('UPDATE mobile_releases SET downloads_count = downloads_count + 1 WHERE id = ?').run(latest.id);
    } catch (_) {}

    res.writeHead(302, {
      Location: latest.apkUrl,
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    res.end();
    return true;
  }

  // 3. Webhook autenticado para publicar una release desde GitHub Actions (o sesión Admin)
  if (apiPath === '/api/mobile/releases/publish' && req.method === 'POST') {
    const authCheck = verifyPublishWebhookAuth(req, db, getConfig);
    if (!authCheck.authorized) {
      return send(authCheck.status || 401, { error: authCheck.error });
    }

    const body = await c.body();
    try {
      const release = upsertRelease(db, {
        ...(body || {}),
        source: body?.source || (authCheck.via === 'release-token' ? 'github-actions' : 'admin')
      });
      return send(201, { ok: true, release });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  return false;
};
