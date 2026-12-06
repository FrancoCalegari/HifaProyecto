const fs = require('node:fs');
const path = require('node:path');

let activeSyncPromise = null;
let resyncRequested = false;
let syncTimeout = null;
let lastSyncTime = null;
let lastKnownFileId = 0;
let lastRemoteCheckAt = 0;
let pendingRemoteCheckPromise = null;

function canSyncToCloud() {
  return process.env.VERCEL === '1' || process.env.ALLOW_CLOUD_SYNC_LOCAL === '1';
}

function getCloudConfig(ctx) {
  const cfg = ctx && typeof ctx.getConfig === 'function' ? ctx.getConfig() : {};
  const isTest = process.env.NODE_ENV === 'test';
  const explicitLocal = process.env.ALLOW_CLOUD_SYNC_LOCAL === '1';
  const disabled = isTest || (!explicitLocal && (process.env.CLOUD_SYNC === '0' || !canSyncToCloud()));
  return {
    apiUrl: process.env.SPIDERWEB_API_URL || cfg.spiderweb_api_url || 'https://spiderwebargapi.com.ar/api/v1',
    apiKey: process.env.spiderapikey || cfg.spiderapikey,
    projectId: process.env.spidercloudstrogaeid || cfg.spidercloudstrogaeid,
    enabled:
      !disabled &&
      (process.env.VERCEL === '1' ||
        explicitLocal ||
        process.env.CLOUD_SYNC === '1' ||
        cfg.db_mode === 'spiderweb' ||
        cfg.storage_mode === 'spiderweb')
  };
}

/**
 * Restaura la base de datos hifa.db desde SpiderWebAPI Cloud Storage
 * Útil en arranques en frío de Vercel Serverless (o contenedores efímeros).
 */
async function restoreDbFromCloud(customDataDir, options = {}) {
  if (
    process.env.NODE_ENV === 'test' ||
    (process.env.CLOUD_SYNC === '0' && process.env.ALLOW_CLOUD_SYNC_LOCAL !== '1')
  ) {
    return { ok: true, source: 'disabled' };
  }
  const { force = false } = options;
  const defaultDataDir = process.env.VERCEL
    ? path.join('/tmp', 'hifa-data')
    : path.join(__dirname, '..', 'data');
  const dataDir = customDataDir || process.env.DATA_DIR || defaultDataDir;
  const dbPath = path.join(dataDir, 'hifa.db');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });

  if (!force && fs.existsSync(dbPath)) {
    return { ok: true, source: 'cached' };
  }

  const cloud = {
    apiUrl: process.env.SPIDERWEB_API_URL || 'https://spiderwebargapi.com.ar/api/v1',
    apiKey: process.env.spiderapikey || 'a6ccadadd08b030c1acbe89bbe66c202b6c9658736165072ab3fa5719b3749cf',
    projectId: process.env.spidercloudstrogaeid || '47'
  };

  if (!cloud.apiKey || !cloud.projectId) {
    return { ok: false, reason: 'missing_credentials' };
  }

  try {
    const listResp = await fetch(`${cloud.apiUrl}/storage/projects/${cloud.projectId}/files`, {
      headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
      signal: AbortSignal.timeout(6000)
    });
    if (!listResp.ok) return { ok: false, reason: 'remote_fetch_failed' };
    const listJson = await listResp.json();
    const files = listJson.files || [];

    const dbFiles = files.filter(f => f.original_name === 'hifa_production.db' || f.original_name === 'hifa.db');
    if (dbFiles.length === 0) {
      return { ok: true, source: 'fresh_init' };
    }

    dbFiles.sort((a, b) => (b.id || 0) - (a.id || 0));
    const targetFile = dbFiles[0];

    const fileUrl =
      targetFile.url && targetFile.url.startsWith('https://')
        ? targetFile.url
        : `${cloud.apiUrl}/storage/files/${targetFile.id}`;
    const downResp = await fetch(fileUrl, {
      headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
      signal: AbortSignal.timeout(10000)
    });
    if (!downResp.ok) return { ok: false, reason: 'download_failed' };
    const buf = Buffer.from(await downResp.arrayBuffer());

    if (buf.length >= 16 && buf.subarray(0, 15).toString() === 'SQLite format 3') {
      try { fs.unlinkSync(`${dbPath}-wal`); } catch (_) {}
      try { fs.unlinkSync(`${dbPath}-shm`); } catch (_) {}
      fs.writeFileSync(dbPath, buf);
      lastKnownFileId = Number(targetFile.id || 0);
      lastRemoteCheckAt = Date.now();
      console.log(`[Hifa Cloud Sync] Base de datos restaurada desde Cloud Storage (archivo #${targetFile.id}, ${buf.length} bytes)`);
      return { ok: true, source: 'restored', fileId: targetFile.id };
    }
  } catch (err) {
    console.error('[Hifa Cloud Sync] Aviso al restaurar DB remota:', err.message);
  }

  return { ok: false, reason: 'error_or_empty' };
}

async function _performSyncOnce(ctx) {
  const cloud = getCloudConfig(ctx);
  if (!cloud.enabled) {
    return { ok: false, reason: 'cloud_sync_disabled' };
  }
  if (!cloud.apiKey || !cloud.projectId) {
    return { ok: false, reason: 'missing_credentials' };
  }
  if (!ctx || ctx._closed || !ctx.dataDir) {
    return { ok: false, reason: 'db_closed' };
  }

  const dbPath = path.join(ctx.dataDir, 'hifa.db');
  if (!fs.existsSync(dbPath)) {
    return { ok: false, reason: 'no_db_file' };
  }

  try {
    ctx.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch (_) {}

  const buf = fs.readFileSync(dbPath);
  if (!buf || buf.length === 0) {
    return { ok: false, reason: 'empty_db' };
  }

  const form = new FormData();
  form.append('files', new Blob([buf], { type: 'application/x-sqlite3' }), 'hifa_production.db');

  const uploadResp = await fetch(`${cloud.apiUrl}/storage/projects/${cloud.projectId}/files`, {
    method: 'POST',
    headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
    body: form,
    signal: AbortSignal.timeout(10000)
  });

  const upJson = await uploadResp.json();
  if (!upJson.success) {
    return { ok: false, error: upJson.error || 'upload_failed' };
  }

  const newFile = upJson.files?.[0] || upJson.file;
  const newFileId = newFile?.id;
  lastSyncTime = new Date().toISOString();
  if (newFileId) {
    lastKnownFileId = Number(newFileId);
    lastRemoteCheckAt = Date.now();
  }

  // Conservar los últimos 25 snapshots de hifa_production.db en la nube como respaldo histórico
  if (newFileId) {
    try {
      const listResp = await fetch(`${cloud.apiUrl}/storage/projects/${cloud.projectId}/files`, {
        headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
        signal: AbortSignal.timeout(5000)
      });
      const listJson = await listResp.json();
      const oldFiles = (listJson.files || [])
        .filter(f => (f.original_name === 'hifa_production.db' || f.original_name === 'hifa.db') && f.id !== newFileId)
        .sort((a, b) => (b.id || 0) - (a.id || 0))
        .slice(24);
      for (const old of oldFiles) {
        await fetch(`${cloud.apiUrl}/storage/files/${old.id}`, {
          method: 'DELETE',
          headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
          signal: AbortSignal.timeout(5000)
        }).catch(() => {});
      }
    } catch (_) {}
  }

  return { ok: true, fileId: newFileId, size: buf.length, timestamp: lastSyncTime };
}

/**
 * Realiza checkpoint de WAL y sube una copia completa de hifa.db a SpiderWebAPI Cloud Storage.
 * Si llegan múltiples escrituras concurrentes, coalescea y garantiza subir el estado más reciente.
 */
async function syncDbToCloud(ctx) {
  if (process.env.NODE_ENV === 'test') {
    return { ok: false, reason: 'test_mode_disabled' };
  }
  if (!canSyncToCloud()) {
    return {
      ok: false,
      reason: 'local_protection_enabled',
      message: 'Sincronización a producción bloqueada en entorno local.'
    };
  }
  if (activeSyncPromise) {
    resyncRequested = true;
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    let result = { ok: false, reason: 'unknown' };
    try {
      do {
        resyncRequested = false;
        result = await _performSyncOnce(ctx);
      } while (resyncRequested && result.ok !== false);
      return result;
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      activeSyncPromise = null;
      resyncRequested = false;
    }
  })();

  return activeSyncPromise;
}

/**
 * Comprueba si existe en SpiderWebAPI un snapshot más reciente generado por otra instancia/dispositivo.
 * Evita que contenedores tibios en Vercel devuelvan datos viejos a clientes Android o Web.
 */
async function checkRemoteSnapshotNewer(ctx, options = {}) {
  const { minIntervalMs = 1500, force = false } = options;
  if (
    process.env.NODE_ENV === 'test' ||
    (process.env.CLOUD_SYNC === '0' && process.env.ALLOW_CLOUD_SYNC_LOCAL !== '1') ||
    !canSyncToCloud()
  ) {
    return { ok: true, stale: false, reason: 'disabled' };
  }

  if (activeSyncPromise) {
    await activeSyncPromise.catch(() => {});
  }

  if (!force && lastKnownFileId > 0 && Date.now() - lastRemoteCheckAt < minIntervalMs) {
    return { ok: true, stale: false, reason: 'ttl_cached', localFileId: lastKnownFileId };
  }

  if (pendingRemoteCheckPromise) {
    return pendingRemoteCheckPromise;
  }

  const cloud = getCloudConfig(ctx);
  if (!cloud.enabled || !cloud.apiKey || !cloud.projectId) {
    return { ok: true, stale: false, reason: 'cloud_sync_disabled' };
  }

  pendingRemoteCheckPromise = (async () => {
    try {
      const listResp = await fetch(`${cloud.apiUrl}/storage/projects/${cloud.projectId}/files`, {
        headers: { 'X-API-KEY': cloud.apiKey, 'User-Agent': 'Hifa-SaaS/1.0' },
        signal: AbortSignal.timeout(4000)
      });
      if (!listResp.ok) {
        return { ok: false, stale: false, reason: 'remote_fetch_failed' };
      }
      const listJson = await listResp.json();
      const dbFiles = (listJson.files || []).filter(
        f => f.original_name === 'hifa_production.db' || f.original_name === 'hifa.db'
      );
      lastRemoteCheckAt = Date.now();
      if (dbFiles.length === 0) {
        return { ok: true, stale: false, reason: 'no_remote_files' };
      }
      dbFiles.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
      const latestId = Number(dbFiles[0]?.id || 0);
      if (latestId > lastKnownFileId) {
        return {
          ok: true,
          stale: true,
          remoteFileId: latestId,
          localFileId: lastKnownFileId
        };
      }
      return { ok: true, stale: false, remoteFileId: latestId, localFileId: lastKnownFileId };
    } catch (err) {
      return { ok: false, stale: false, error: err.message };
    } finally {
      pendingRemoteCheckPromise = null;
    }
  })();

  return pendingRemoteCheckPromise;
}

/**
 * Programa una sincronización diferida (debounce) tras operaciones de escritura
 */
function scheduleDbSync(ctx, delayMs = 2500) {
  const cloud = getCloudConfig(ctx);
  if (!cloud.enabled) return;

  if (syncTimeout) clearTimeout(syncTimeout);
  if (delayMs <= 0) {
    syncDbToCloud(ctx).catch(err => {
      console.error('[Hifa Cloud Sync] Error en sync directo:', err.message);
    });
    return;
  }
  syncTimeout = setTimeout(() => {
    syncDbToCloud(ctx).catch(err => {
      console.error('[Hifa Cloud Sync] Error en sync diferido:', err.message);
    });
  }, delayMs);
}

module.exports = {
  canSyncToCloud,
  restoreDbFromCloud,
  syncDbToCloud,
  scheduleDbSync,
  checkRemoteSnapshotNewer,
  getLastSyncTime: () => lastSyncTime,
  getLastKnownFileId: () => lastKnownFileId,
  __resetRemoteStateForTests: () => {
    lastKnownFileId = 0;
    lastRemoteCheckAt = 0;
    pendingRemoteCheckPromise = null;
  }
};

