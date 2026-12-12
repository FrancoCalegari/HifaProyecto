const {
  createLocalBackup,
  listLocalBackups,
  restoreLocalBackup,
  migrateLocalToSpiderWeb
} = require('../lib/cloud-migration');
const {
  buildAndroidExportPayload,
  buildAndroidMarkdownGuide
} = require('../lib/android-export');
const {
  getConfiguredGithubRepo,
  normalizeGithubRepo,
  getLatestRelease,
  listReleases,
  upsertRelease,
  updateReleaseById,
  deleteReleaseById,
  syncReleaseFromGithub
} = require('../lib/mobile-updates');
const { safeJson } = require('../lib/helpers');
const { seedDemoCouple } = require('../lib/demo-seed');
const {
  hydrateAdminProduct,
  getAdminProductsEconomy,
  parseBulkProductsInput,
  bulkUpsertAdminProducts,
  adjustGlobalProductPrices
} = require('../lib/admin-products');

module.exports = async function handle(c) {
  const { req, apiPath, ctx, db, user, send } = c;
  const { getConfig, updateConfig, spiderSqlQuery, spiderListDatabases } = ctx;

  if (!apiPath.startsWith('/api/admin')) return false;

  // Acceso restringido exclusivamente al rol 'admin'
  if (!user || user.role !== 'admin') {
    return send(403, { error: 'Acceso restringido: Se requiere rol de administrador.' });
  }

  // 1. Resumen y métricas del SaaS
  if (apiPath === '/api/admin/overview' && req.method === 'GET') {
    const config = getConfig();
    const users = db.prepare('SELECT id, first_name, last_name, email, role, couple_id, pair_code, created_at FROM users ORDER BY id ASC').all();
    const couples = db.prepare('SELECT id, created_at FROM couples ORDER BY id ASC').all();
    const stats = {
      usersCount: users.length,
      couplesCount: couples.length,
      walletsCount: db.prepare('SELECT COUNT(*) as c FROM wallets').get().c,
      transactionsCount: db.prepare('SELECT COUNT(*) as c FROM transactions').get().c,
      logsCount: db.prepare('SELECT COUNT(*) as c FROM menstrual_logs').get().c
    };

    return send(200, {
      config,
      stats,
      users,
      couples,
      backups: listLocalBackups(ctx),
      cloudSync: {
        lastSync: ctx.getLastSyncTime?.(),
        isVercel: process.env.VERCEL === '1',
        dataDir: ctx.dataDir
      },
      productsEconomy: getAdminProductsEconomy(db),
      mobileUpdates: {
        githubRepo: getConfiguredGithubRepo(config),
        hasReleaseToken: Boolean(process.env.MOBILE_RELEASE_TOKEN || config.mobile_release_token),
        latest: getLatestRelease(db),
        releases: listReleases(db)
      }
    });
  }

  // 2. Configurar motor de base de datos y SaaS
  if (apiPath === '/api/admin/setup' && req.method === 'POST') {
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

    if (body.migrate_to_remote && updated.db_mode === 'spiderweb') {
      try {
        const migration = await migrateLocalToSpiderWeb(ctx);
        return send(200, { ok: true, config: migration.config, migration });
      } catch (err) {
        return send(400, { error: `Configuración guardada, pero falló la migración: ${err.message}` });
      }
    }

    return send(200, { ok: true, config: updated });
  }

  // 3. Probar conexión con SpiderWebAPI
  if (apiPath === '/api/admin/spiderweb/test' && req.method === 'POST') {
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

  // 4. Cambiar rol de un usuario
  if (apiPath.startsWith('/api/admin/users/') && apiPath.endsWith('/role') && req.method === 'POST') {
    const parts = apiPath.split('/');
    const targetUserId = Number(parts[parts.length - 2]);
    const body = await c.body();
    const newRole = body.role === 'admin' ? 'admin' : 'user';

    // Evitar que el administrador se auto-despoje del rol si es el único
    if (targetUserId === user.id && newRole !== 'admin') {
      const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
      if (adminCount <= 1) {
        return send(400, { error: 'No puedes quitarte el rol de administrador porque eres el único administrador en el sistema.' });
      }
    }

    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(newRole, targetUserId);
    return send(200, { ok: true, targetUserId, newRole });
  }

  // 5. Forzar sincronización de base de datos a la nube
  if (apiPath === '/api/admin/cloud-sync' && req.method === 'POST') {
    if (typeof ctx.syncDbToCloud === 'function') {
      const result = await ctx.syncDbToCloud();
      return send(200, { ok: result.ok, result, lastSync: ctx.getLastSyncTime?.() });
    }
    return send(400, { error: 'Sincronizador en la nube no disponible.' });
  }

  // 6. Migrar datos locales a proveedor externo (SpiderWebAPI SQL + Storage) y dejar respaldo local
  if (apiPath === '/api/admin/migrate' && req.method === 'POST') {
    const body = await c.body();
    if (body && (body.spiderapikey || body.spiderwebdbname || body.spidercloudstrogaeid || body.spiderweb_api_url)) {
      updateConfig({
        spiderwebdbname: body.spiderwebdbname,
        spiderapikey: body.spiderapikey,
        spidercloudstrogaeid: body.spidercloudstrogaeid,
        spiderweb_api_url: body.spiderweb_api_url
      });
    }
    try {
      const migration = await migrateLocalToSpiderWeb(ctx);
      return send(200, migration);
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  // 7. Crear respaldo local manual
  if (apiPath === '/api/admin/backups' && req.method === 'POST') {
    try {
      const backup = createLocalBackup(ctx, 'manual');
      return send(200, { ok: true, backup, backups: listLocalBackups(ctx) });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  // 8. Restaurar respaldo local
  if (apiPath === '/api/admin/backups/restore' && req.method === 'POST') {
    const body = await c.body();
    try {
      const result = restoreLocalBackup(ctx, body.filename);
      return send(200, result);
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  // 9. Guardar configuración de IA (SpiderWeb IA / Google Gemini / Local)
  if (apiPath === '/api/admin/ai/config' && req.method === 'POST') {
    const body = await c.body();
    const provider = ['spideria', 'gemini', 'local'].includes(body.ai_provider)
      ? body.ai_provider
      : 'spideria';
    const updated = updateConfig({
      ai_provider: provider,
      spider_ai_model: body.spider_ai_model !== undefined ? String(body.spider_ai_model).trim() : undefined,
      spider_ai_apikey: body.spider_ai_apikey !== undefined ? String(body.spider_ai_apikey).trim() : undefined,
      gemini_apikey: body.gemini_apikey !== undefined ? String(body.gemini_apikey).trim() : undefined,
      gemini_model: body.gemini_model !== undefined ? String(body.gemini_model).trim() || 'gemini-2.5-flash' : undefined,
      ocr_service_url: body.ocr_service_url !== undefined ? String(body.ocr_service_url).trim() : undefined
    });
    return send(200, { ok: true, config: updated });
  }

  // 10. Listar modelos disponibles en SpiderWeb IA (/ia/models)
  if (apiPath === '/api/admin/ai/models' && req.method === 'POST') {
    const body = await c.body();
    try {
      const models = await ctx.listSpiderAiModels({
        spiderweb_api_url: body.spiderweb_api_url,
        spiderapikey: body.spiderapikey,
        spider_ai_apikey: body.spider_ai_apikey
      });
      return send(200, { ok: true, models });
    } catch (err) {
      return send(200, { ok: false, error: err.message, models: [] });
    }
  }

  // 11. Probar configuración de IA activa (SpiderIA / Gemini / Local)
  if (apiPath === '/api/admin/ai/test' && req.method === 'POST') {
    const body = await c.body();
    try {
      const result = await ctx.testAiConfig(body || {});
      return send(200, result);
    } catch (err) {
      return send(200, { ok: false, error: err.message });
    }
  }

  // 12. Exportar información de conexión y especificación para App Android
  if (apiPath === '/api/admin/android-export' && req.method === 'GET') {
    const cfg = getConfig();
    const latestRelease = getLatestRelease(db);
    const githubRepo = getConfiguredGithubRepo(cfg);
    const jsonSpec = buildAndroidExportPayload(undefined, {
      latestRelease,
      githubRepo,
      minSupportedAndroidVersion: cfg.min_supported_android_version,
      minSupportedAndroidVersionCode: cfg.min_supported_android_version_code
    });
    const markdownGuide = buildAndroidMarkdownGuide();
    return send(200, {
      ok: true,
      productionUrl: jsonSpec.backend.productionUrl,
      logoUrl: jsonSpec.app.logoUrl,
      json: jsonSpec,
      markdown: markdownGuide
    });
  }

  // 12b. Gestión de Versiones y Actualizaciones OTA para App Android
  if (apiPath === '/api/admin/mobile/releases' && req.method === 'GET') {
    const cfg = getConfig();
    return send(200, {
      ok: true,
      githubRepo: getConfiguredGithubRepo(cfg),
      hasReleaseToken: Boolean(process.env.MOBILE_RELEASE_TOKEN || cfg.mobile_release_token),
      latest: getLatestRelease(db),
      releases: listReleases(db)
    });
  }

  if (apiPath === '/api/admin/mobile/settings' && req.method === 'PUT') {
    const body = await c.body();
    const updates = {};
    if (body?.githubRepo !== undefined) {
      updates.mobile_github_repo = normalizeGithubRepo(body.githubRepo);
    }
    if (body?.releaseToken !== undefined && String(body.releaseToken).trim() !== '') {
      updates.mobile_release_token = String(body.releaseToken).trim();
    }
    const nextCfg = updateConfig(updates);
    return send(200, {
      ok: true,
      githubRepo: getConfiguredGithubRepo(nextCfg),
      hasReleaseToken: Boolean(process.env.MOBILE_RELEASE_TOKEN || nextCfg.mobile_release_token)
    });
  }

  if (apiPath === '/api/admin/mobile/releases' && req.method === 'POST') {
    const body = await c.body();
    try {
      if (body?.githubRepo) {
        updateConfig({ mobile_github_repo: normalizeGithubRepo(body.githubRepo) });
      }
      const release = upsertRelease(db, { ...(body || {}), source: body?.source || 'admin' });
      return send(201, {
        ok: true,
        release,
        latest: getLatestRelease(db),
        releases: listReleases(db)
      });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  if (apiPath === '/api/admin/mobile/releases/sync-github' && req.method === 'POST') {
    const body = await c.body();
    const cfg = getConfig();
    const targetRepo = body?.githubRepo ? normalizeGithubRepo(body.githubRepo) : getConfiguredGithubRepo(cfg);
    if (body?.githubRepo) {
      updateConfig({ mobile_github_repo: targetRepo });
    }
    try {
      const synced = await syncReleaseFromGithub(db, targetRepo, {
        channel: body?.channel || 'stable',
        versionCodeOverride: body?.versionCode
      });
      return send(200, {
        ok: true,
        ...synced,
        latest: getLatestRelease(db),
        releases: listReleases(db)
      });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  const adminMobileMatch = apiPath.match(/^\/api\/admin\/mobile\/releases\/(\d+)$/);
  if (adminMobileMatch && (req.method === 'PATCH' || req.method === 'PUT')) {
    const id = Number(adminMobileMatch[1]);
    const body = await c.body();
    try {
      const release = updateReleaseById(db, id, body || {});
      if (!release) return send(404, { error: 'Versión móvil no encontrada.' });
      return send(200, {
        ok: true,
        release,
        latest: getLatestRelease(db),
        releases: listReleases(db)
      });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  if (adminMobileMatch && req.method === 'DELETE') {
    const id = Number(adminMobileMatch[1]);
    const deleted = deleteReleaseById(db, id);
    if (!deleted) return send(404, { error: 'Versión móvil no encontrada.' });
    return send(200, {
      ok: true,
      id,
      latest: getLatestRelease(db),
      releases: listReleases(db)
    });
  }

  // 13. Sembrar o restaurar cuentas demo (ab@test.com y bc@test.com) con datos completos
  if (apiPath === '/api/admin/seed-demo' && req.method === 'POST') {
    const result = seedDemoCouple(db);
    return send(200, { ok: true, demo: result });
  }

  // 14. Economía global y catálogo público de productos (Admin)
  if (apiPath === '/api/admin/products-economy' && req.method === 'GET') {
    return send(200, { ok: true, ...getAdminProductsEconomy(db) });
  }

  if (apiPath === '/api/admin/products/bulk' && req.method === 'POST') {
    const body = await c.body();
    try {
      if (body?.dryRun) {
        const parsed = parseBulkProductsInput(body);
        return send(200, { ok: true, dryRun: true, count: parsed.length, items: parsed });
      }
      const res = bulkUpsertAdminProducts(db, user.id, body || {});
      return send(201, { ...res, productsEconomy: getAdminProductsEconomy(db) });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  if (apiPath === '/api/admin/products/adjust-prices' && req.method === 'POST') {
    const body = await c.body();
    try {
      const res = adjustGlobalProductPrices(db, body || {});
      return send(200, { ...res, productsEconomy: getAdminProductsEconomy(db) });
    } catch (err) {
      return send(400, { error: err.message });
    }
  }

  if (apiPath === '/api/admin/products' && req.method === 'POST') {
    const body = await c.body();
    const name = String(body?.name || '').trim();
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const description = String(body.description || '').trim();
    const parsedPrice = Number(body.price);
    const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? Math.round(parsedPrice * 100) / 100 : 0;
    const quantity = String(body.quantity ?? '1').trim() || '1';
    const { normalizeMeasure } = require('../lib/helpers');
    const { measure_value, measure_unit } = normalizeMeasure(
      body.measure_value ?? body.measureValue,
      body.measure_unit ?? body.measureUnit
    );
    const isPack =
      body.is_pack === true || body.is_pack === 1 || body.is_pack === '1' || body.is_pack === 'on' ? 1 : 0;
    const category = String(body.category || 'General').trim() || 'General';
    const barcode = String(body.barcode || '').trim();
    const storeLocation = String(body.store_location || '').trim();
    const imageUrl = String(body.image_url || '').trim();
    const extraImages = (Array.isArray(body.extra_images) ? body.extra_images : safeJson(body.extra_images, []))
      .map(u => String(u || '').trim())
      .filter(Boolean);
    const visibility = body.visibility === 'private' ? 'private' : 'public';

    const info = db
      .prepare(`
        INSERT INTO products (
          couple_id, created_by, name, description, price, quantity, measure_value, measure_unit, is_pack,
          category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
        ) VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
      `)
      .run(
        user.id,
        name,
        description,
        price,
        quantity,
        measure_value,
        measure_unit,
        isPack,
        category,
        barcode,
        imageUrl,
        JSON.stringify(extraImages),
        visibility,
        storeLocation
      );

    const created = hydrateAdminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid)));
    return send(201, { ok: true, id: created.id, product: created, productsEconomy: getAdminProductsEconomy(db) });
  }

  const adminProdMatch = apiPath.match(/^\/api\/admin\/products\/(\d+)$/);
  if (adminProdMatch && req.method === 'PUT') {
    const id = Number(adminProdMatch[1]);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) return send(404, { error: 'Producto no encontrado.' });

    const body = await c.body();
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name) return send(400, { error: 'Nombre del producto requerido.' });

    const description = body.description !== undefined ? String(body.description).trim() : existing.description;
    let price = Number(existing.price || 0);
    if (body.price !== undefined) {
      const parsed = Number(body.price);
      price = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
    }
    const quantity = body.quantity !== undefined ? String(body.quantity ?? '1').trim() || '1' : existing.quantity;
    const { normalizeMeasure } = require('../lib/helpers');
    const hasMeasureInput =
      body.measure_value !== undefined ||
      body.measure_unit !== undefined ||
      body.measureValue !== undefined ||
      body.measureUnit !== undefined;
    const resolvedMeasure = hasMeasureInput
      ? normalizeMeasure(
          body.measure_value !== undefined || body.measureValue !== undefined
            ? (body.measure_value ?? body.measureValue)
            : existing.measure_value,
          body.measure_unit !== undefined || body.measureUnit !== undefined
            ? (body.measure_unit ?? body.measureUnit)
            : existing.measure_unit
        )
      : {
          measure_value:
            existing.measure_value !== null && existing.measure_value !== undefined && existing.measure_value !== ''
              ? Number(existing.measure_value)
              : null,
          measure_unit: String(existing.measure_unit || '').trim()
        };
    const isPack =
      body.is_pack !== undefined
        ? (body.is_pack === true || body.is_pack === 1 || body.is_pack === '1' || body.is_pack === 'on' ? 1 : 0)
        : existing.is_pack;
    const category = body.category !== undefined ? String(body.category).trim() || 'General' : existing.category;
    const barcode = body.barcode !== undefined ? String(body.barcode).trim() : existing.barcode;
    const storeLocation = body.store_location !== undefined ? String(body.store_location).trim() : (existing.store_location || '');
    const imageUrl = body.image_url !== undefined ? String(body.image_url).trim() : existing.image_url;
    const rawExtra = body.extra_images !== undefined ? body.extra_images : safeJson(existing.extra_images_json, []);
    const extraImages = (Array.isArray(rawExtra) ? rawExtra : safeJson(rawExtra, []))
      .map(u => String(u || '').trim())
      .filter(Boolean);
    const visibility =
      body.visibility !== undefined ? (body.visibility === 'public' ? 'public' : 'private') : existing.visibility;

    db.prepare(`
      UPDATE products SET
        name = ?, description = ?, price = ?, quantity = ?, measure_value = ?, measure_unit = ?, is_pack = ?, category = ?,
        barcode = ?, store_location = ?, image_url = ?, extra_images_json = ?, visibility = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      name,
      description,
      price,
      quantity,
      resolvedMeasure.measure_value,
      resolvedMeasure.measure_unit,
      isPack,
      category,
      barcode,
      storeLocation,
      imageUrl,
      JSON.stringify(extraImages),
      visibility,
      id
    );

    const updated = hydrateAdminProduct(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
    return send(200, { ok: true, product: updated, productsEconomy: getAdminProductsEconomy(db) });
  }

  if (adminProdMatch && req.method === 'DELETE') {
    const id = Number(adminProdMatch[1]);
    db.prepare('UPDATE list_items SET product_id = NULL WHERE product_id = ?').run(id);
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(id);
    if (!info.changes) return send(404, { error: 'Producto no encontrado.' });
    return send(200, { ok: true, id, productsEconomy: getAdminProductsEconomy(db) });
  }

  return send(404, { error: 'Endpoint de administración no encontrado' });
};

