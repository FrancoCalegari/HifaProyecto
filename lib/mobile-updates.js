const crypto = require('node:crypto');
const { getAuthUser } = require('./auth');

const DEFAULT_GITHUB_ANDROID_REPO = 'FrancoCalegari/HIfa-Couple-App';
const DEFAULT_PACKAGE_NAME = 'com.example.hifa.franco.calegari';
const ALLOWED_CHANNELS = new Set(['stable', 'beta']);

function normalizeChannel(raw) {
  const clean = String(raw || 'stable').trim().toLowerCase();
  return ALLOWED_CHANNELS.has(clean) ? clean : 'stable';
}

function normalizeGithubRepo(input) {
  let raw = String(input || '').trim();
  if (!raw) return DEFAULT_GITHUB_ANDROID_REPO;
  raw = raw
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = raw.split('/').filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]}/${parts[1]}`;
  }
  return DEFAULT_GITHUB_ANDROID_REPO;
}

function getConfiguredGithubRepo(cfg = {}) {
  return normalizeGithubRepo(cfg.mobile_github_repo || process.env.MOBILE_GITHUB_REPO || DEFAULT_GITHUB_ANDROID_REPO);
}

function validateApkUrl(rawUrl) {
  const urlStr = String(rawUrl || '').trim();
  if (!urlStr) return { ok: false, error: 'URL de descarga del APK requerida.' };
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { ok: false, error: 'URL del APK inválida.' };
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocalDevHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (!isHttps && !isLocalDevHttp) {
    return { ok: false, error: 'La URL del APK debe usar HTTPS.' };
  }
  return { ok: true, url: parsed.toString() };
}

function compareSemver(a, b) {
  const parse = v =>
    String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .slice(0, 4)
      .map(n => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function semverToFallbackVersionCode(versionName) {
  const parts = String(versionName || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0]
    .split('.')
    .map(n => Number.parseInt(n, 10) || 0);
  const major = parts[0] || 0;
  const minor = parts[1] || 0;
  const patch = parts[2] || 0;
  const code = major * 10000 + minor * 100 + patch;
  return code > 0 ? code : 1;
}

function hydrateRelease(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    platform: String(row.platform || 'android'),
    channel: String(row.channel || 'stable'),
    versionCode: Number(row.version_code),
    versionName: String(row.version_name || ''),
    minSupportedVersionCode: Number(row.min_supported_version_code || 1),
    mandatory: Boolean(row.mandatory),
    apkUrl: String(row.apk_url || ''),
    fileName: String(row.file_name || ''),
    sizeBytes: Number(row.size_bytes || 0),
    sha256: String(row.sha256 || ''),
    changelog: String(row.changelog || ''),
    source: String(row.source || 'manual'),
    isActive: Boolean(row.is_active),
    downloadsCount: Number(row.downloads_count || 0),
    publishedAt: String(row.published_at || '')
  };
}

function getLatestRelease(db, { channel = 'stable', platform = 'android' } = {}) {
  const normChannel = normalizeChannel(channel);
  const row = db
    .prepare(
      `SELECT * FROM mobile_releases
       WHERE platform = ? AND channel = ? AND is_active = 1
       ORDER BY version_code DESC, id DESC
       LIMIT 1`
    )
    .get(String(platform || 'android'), normChannel);
  return hydrateRelease(row);
}

function listReleases(db, { platform = 'android', limit = 30 } = {}) {
  const maxRows = Math.min(100, Math.max(1, Number(limit) || 30));
  return db
    .prepare(
      `SELECT * FROM mobile_releases
       WHERE platform = ?
       ORDER BY channel ASC, version_code DESC, id DESC
       LIMIT ?`
    )
    .all(String(platform || 'android'), maxRows)
    .map(hydrateRelease);
}

function checkForAppUpdate(
  db,
  { currentVersionCode, currentVersionName = '', channel = 'stable', baseUrl = 'https://hifa-proyecto.vercel.app', cfg = {} } = {}
) {
  const normChannel = normalizeChannel(channel);
  const cleanBase = String(baseUrl || 'https://hifa-proyecto.vercel.app').replace(/\/+$/, '');
  const latest = getLatestRelease(db, { channel: normChannel });
  const repo = getConfiguredGithubRepo(cfg);

  const hasVersionCode =
    currentVersionCode !== undefined &&
    currentVersionCode !== null &&
    String(currentVersionCode).trim() !== '' &&
    Number.isFinite(Number(currentVersionCode));
  const clientCode = hasVersionCode ? Math.max(0, Math.floor(Number(currentVersionCode))) : null;
  const cleanClientName = String(currentVersionName || '').trim();

  let updateAvailable = false;
  let forceUpdate = false;

  if (latest) {
    if (clientCode !== null) {
      updateAvailable = latest.versionCode > clientCode;
      forceUpdate = updateAvailable && (latest.mandatory || clientCode < latest.minSupportedVersionCode);
    } else if (cleanClientName) {
      updateAvailable = compareSemver(latest.versionName, cleanClientName) > 0;
      forceUpdate = updateAvailable && latest.mandatory;
    }
  }

  return {
    ok: true,
    packageName: DEFAULT_PACKAGE_NAME,
    repositoryUrl: `https://github.com/${repo}`,
    githubRepo: repo,
    channel: normChannel,
    currentVersionCode: clientCode,
    currentVersionName: cleanClientName || null,
    latest,
    updateAvailable,
    forceUpdate,
    downloadEndpoint: `${cleanBase}/api/v1/mobile/download?channel=${encodeURIComponent(normChannel)}`
  };
}

function upsertRelease(db, input = {}) {
  const platform = 'android';
  const channel = normalizeChannel(input.channel);
  const rawCode = input.versionCode ?? input.version_code;
  const versionCode = Number.parseInt(String(rawCode ?? ''), 10);
  if (!Number.isInteger(versionCode) || versionCode <= 0) {
    throw new Error('versionCode debe ser un entero positivo.');
  }

  const versionName = String(input.versionName ?? input.version_name ?? '')
    .trim()
    .replace(/^v(?=\d)/i, '');
  if (!versionName || versionName.length > 48) {
    throw new Error('versionName requerido (ej. "1.3.0").');
  }

  const urlCheck = validateApkUrl(input.apkUrl ?? input.apk_url);
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }

  const minRaw = input.minSupportedVersionCode ?? input.min_supported_version_code;
  const minSupportedVersionCode =
    minRaw !== undefined && minRaw !== null && String(minRaw).trim() !== ''
      ? Math.max(1, Number.parseInt(String(minRaw), 10) || 1)
      : 1;

  const mandatory =
    input.mandatory === true || input.mandatory === 1 || input.mandatory === '1' || input.mandatory === 'true' ? 1 : 0;

  const isActive =
    input.isActive === undefined && input.is_active === undefined
      ? 1
      : input.isActive === true ||
          input.isActive === 1 ||
          input.isActive === '1' ||
          input.is_active === true ||
          input.is_active === 1 ||
          input.is_active === '1'
        ? 1
        : 0;

  const shaRaw = String(input.sha256 || '').trim().toLowerCase();
  if (shaRaw && !/^[a-f0-9]{64}$/.test(shaRaw)) {
    throw new Error('sha256 debe tener exactamente 64 caracteres hexadecimales.');
  }

  const sizeRaw = Number(input.sizeBytes ?? input.size_bytes ?? 0);
  const sizeBytes = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.round(sizeRaw) : 0;

  let fileName = String(input.fileName ?? input.file_name ?? '').trim();
  if (!fileName) {
    try {
      const urlPath = new URL(urlCheck.url).pathname;
      fileName = urlPath.split('/').filter(Boolean).pop() || `hifa-parejas-v${versionName}.apk`;
    } catch {
      fileName = `hifa-parejas-v${versionName}.apk`;
    }
  }

  const changelog = String(input.changelog ?? input.releaseNotes ?? input.release_notes ?? '').trim();
  const source = String(input.source || 'manual').trim().slice(0, 40) || 'manual';
  const publishedAt =
    String(input.publishedAt ?? input.published_at ?? '').trim() || new Date().toISOString();

  db.prepare(
    `INSERT INTO mobile_releases (
      platform, channel, version_code, version_name, min_supported_version_code,
      mandatory, apk_url, file_name, size_bytes, sha256, changelog, source, is_active, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, channel, version_code) DO UPDATE SET
      version_name = excluded.version_name,
      min_supported_version_code = excluded.min_supported_version_code,
      mandatory = excluded.mandatory,
      apk_url = excluded.apk_url,
      file_name = excluded.file_name,
      size_bytes = excluded.size_bytes,
      sha256 = CASE WHEN excluded.sha256 != '' THEN excluded.sha256 ELSE mobile_releases.sha256 END,
      changelog = excluded.changelog,
      source = excluded.source,
      is_active = excluded.is_active,
      published_at = excluded.published_at`
  ).run(
    platform,
    channel,
    versionCode,
    versionName,
    minSupportedVersionCode,
    mandatory,
    urlCheck.url,
    fileName,
    sizeBytes,
    shaRaw,
    changelog,
    source,
    isActive,
    publishedAt
  );

  const saved = db
    .prepare('SELECT * FROM mobile_releases WHERE platform = ? AND channel = ? AND version_code = ?')
    .get(platform, channel, versionCode);
  return hydrateRelease(saved);
}

function updateReleaseById(db, id, patch = {}) {
  const existing = db.prepare('SELECT * FROM mobile_releases WHERE id = ?').get(Number(id));
  if (!existing) return null;

  const isActive =
    patch.isActive !== undefined || patch.is_active !== undefined
      ? patch.isActive === true ||
        patch.isActive === 1 ||
        patch.isActive === '1' ||
        patch.is_active === true ||
        patch.is_active === 1 ||
        patch.is_active === '1'
        ? 1
        : 0
      : existing.is_active;

  const mandatory =
    patch.mandatory !== undefined
      ? patch.mandatory === true || patch.mandatory === 1 || patch.mandatory === '1' || patch.mandatory === 'true'
        ? 1
        : 0
      : existing.mandatory;

  const minRaw = patch.minSupportedVersionCode ?? patch.min_supported_version_code;
  const minSupportedVersionCode =
    minRaw !== undefined ? Math.max(1, Number.parseInt(String(minRaw), 10) || 1) : existing.min_supported_version_code;

  const changelog = patch.changelog !== undefined ? String(patch.changelog || '').trim() : existing.changelog;

  let apkUrl = existing.apk_url;
  if (patch.apkUrl !== undefined || patch.apk_url !== undefined) {
    const check = validateApkUrl(patch.apkUrl ?? patch.apk_url);
    if (!check.ok) throw new Error(check.error);
    apkUrl = check.url;
  }

  db.prepare(
    `UPDATE mobile_releases
     SET is_active = ?, mandatory = ?, min_supported_version_code = ?, changelog = ?, apk_url = ?
     WHERE id = ?`
  ).run(isActive, mandatory, minSupportedVersionCode, changelog, apkUrl, Number(id));

  return hydrateRelease(db.prepare('SELECT * FROM mobile_releases WHERE id = ?').get(Number(id)));
}

function deleteReleaseById(db, id) {
  const info = db.prepare('DELETE FROM mobile_releases WHERE id = ?').run(Number(id));
  return info.changes > 0;
}

function parseReleaseMetadataFromGithub(releaseJson) {
  const body = String(releaseJson?.body || '');
  const codeMatch = body.match(/(?:versionCode|version_code|build)\s*[:=#]\s*(\d+)/i);
  const minMatch = body.match(/(?:minSupportedVersionCode|min_supported_version_code|minSdkVersionCode)\s*[:=#]\s*(\d+)/i);
  const shaMatch = body.match(/(?:sha256|sha-256)\s*[:=]\s*([a-f0-9]{64})/i);
  const mandatoryMatch = body.match(/mandatory\s*[:=]\s*(true|1|si|sí)/i);
  return {
    versionCodeFromBody: codeMatch ? Number.parseInt(codeMatch[1], 10) : null,
    minSupportedVersionCode: minMatch ? Number.parseInt(minMatch[1], 10) : 1,
    sha256FromBody: shaMatch ? shaMatch[1].toLowerCase() : '',
    mandatory: Boolean(mandatoryMatch)
  };
}

async function syncReleaseFromGithub(db, repoInput, { channel = 'stable', versionCodeOverride = null } = {}) {
  const repo = normalizeGithubRepo(repoInput);
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Hifa-SaaS-OTA-Sync/1.0'
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  let releaseData = null;
  const latestResp = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers,
    signal: AbortSignal.timeout(10000)
  });

  if (latestResp.ok) {
    releaseData = await latestResp.json();
  } else if (latestResp.status === 404) {
    const listResp = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
      headers,
      signal: AbortSignal.timeout(10000)
    });
    if (!listResp.ok) {
      throw new Error(`No se encontraron releases en GitHub (${repo}): HTTP ${listResp.status}`);
    }
    const list = await listResp.json();
    releaseData = Array.isArray(list) ? list.find(r => !r.draft && Array.isArray(r.assets) && r.assets.some(a => /\.apk$/i.test(a.name || ''))) : null;
    if (!releaseData) {
      throw new Error(`No hay releases con archivo .apk adjunto en github.com/${repo}.`);
    }
  } else {
    throw new Error(`GitHub API respondió HTTP ${latestResp.status} para ${repo}.`);
  }

  const assets = Array.isArray(releaseData?.assets) ? releaseData.assets : [];
  const apkAsset =
    assets.find(a => /release.*\.apk$/i.test(a.name || '')) ||
    assets.find(a => /\.apk$/i.test(a.name || ''));

  if (!apkAsset || !apkAsset.browser_download_url) {
    throw new Error(`El release ${releaseData?.tag_name || ''} de ${repo} no contiene ningún asset .apk.`);
  }

  let sha256 = '';
  const shaAsset = assets.find(a => /(sha256|checksum)/i.test(a.name || '') && Number(a.size || 0) <= 32 * 1024);
  if (shaAsset?.browser_download_url) {
    try {
      const shaResp = await fetch(shaAsset.browser_download_url, {
        headers: { 'User-Agent': 'Hifa-SaaS-OTA-Sync/1.0' },
        signal: AbortSignal.timeout(6000)
      });
      if (shaResp.ok) {
        const text = await shaResp.text();
        const hexMatch = text.match(/\b([a-f0-9]{64})\b/i);
        if (hexMatch) sha256 = hexMatch[1].toLowerCase();
      }
    } catch (_) {}
  }

  const tagName = String(releaseData.tag_name || releaseData.name || '1.0.0').trim();
  const versionName = tagName.replace(/^v(?=\d)/i, '');
  const meta = parseReleaseMetadataFromGithub(releaseData);
  const existingMax = db
    .prepare('SELECT MAX(version_code) as maxCode FROM mobile_releases WHERE platform = ? AND channel = ?')
    .get('android', normalizeChannel(channel));
  const fallbackCode = semverToFallbackVersionCode(versionName);
  const versionCode =
    Number.isInteger(Number(versionCodeOverride)) && Number(versionCodeOverride) > 0
      ? Number(versionCodeOverride)
      : meta.versionCodeFromBody || Math.max(fallbackCode, Number(existingMax?.maxCode || 0));

  const saved = upsertRelease(db, {
    channel: releaseData.prerelease ? 'beta' : channel,
    versionCode,
    versionName,
    minSupportedVersionCode: meta.minSupportedVersionCode,
    mandatory: meta.mandatory,
    apkUrl: apkAsset.browser_download_url,
    fileName: apkAsset.name,
    sizeBytes: Number(apkAsset.size || 0),
    sha256: sha256 || meta.sha256FromBody,
    changelog: String(releaseData.body || releaseData.name || `Release ${tagName}`).trim(),
    source: 'github-sync',
    isActive: 1,
    publishedAt: releaseData.published_at || new Date().toISOString()
  });

  return {
    release: saved,
    githubRepo: repo,
    githubReleaseUrl: releaseData.html_url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`
  };
}

function timingSafeMatch(secretA, secretB) {
  const a = String(secretA || '');
  const b = String(secretB || '');
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function verifyPublishWebhookAuth(req, db, getConfig) {
  const auth = getAuthUser(db, req);
  if (auth && auth.user?.role === 'admin') {
    return { authorized: true, via: 'admin-session', user: auth.user };
  }

  const cfg = typeof getConfig === 'function' ? getConfig() : {};
  const expectedToken = String(process.env.MOBILE_RELEASE_TOKEN || cfg.mobile_release_token || '').trim();
  if (!expectedToken) {
    return { authorized: false, status: auth ? 403 : 401, error: 'MOBILE_RELEASE_TOKEN no configurado o credenciales inválidas.' };
  }

  const headerSecret = String(req.headers['x-release-secret'] || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const provided = headerSecret || bearerToken;

  if (provided && timingSafeMatch(provided, expectedToken)) {
    return { authorized: true, via: 'release-token' };
  }

  return { authorized: false, status: auth ? 403 : 401, error: 'Token de publicación OTA inválido o faltante.' };
}

module.exports = {
  DEFAULT_GITHUB_ANDROID_REPO,
  DEFAULT_PACKAGE_NAME,
  normalizeChannel,
  normalizeGithubRepo,
  getConfiguredGithubRepo,
  validateApkUrl,
  compareSemver,
  hydrateRelease,
  getLatestRelease,
  listReleases,
  checkForAppUpdate,
  upsertRelease,
  updateReleaseById,
  deleteReleaseById,
  syncReleaseFromGithub,
  verifyPublishWebhookAuth
};
