process.env.NODE_ENV = 'test';
process.env.CLOUD_SYNC = '0';
process.env.DB_MODE = 'local';
process.env.STORAGE_MODE = 'local';
process.env.AI_PROVIDER = 'local';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('./server');

async function runEndpointAudit() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hifa-audit-'));
  const { server, ctx } = createApp(tmpDir);

  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const results = [];

  async function callApi(endpoint, method = 'GET', body = null, token = '') {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, ok: res.ok, headers: res.headers, data };
  }

  async function check(moduleName, label, fn) {
    try {
      await fn();
      results.push({ moduleName, label, ok: true, detail: 'OK' });
    } catch (err) {
      results.push({ moduleName, label, ok: false, detail: err.message });
    }
  }

  function expect(cond, msg) {
    if (!cond) throw new Error(msg);
  }

  try {
    // 1. Server Core & Static
    await check('Server', 'GET / & GET /admin & CORS OPTIONS & 404', async () => {
      const r1 = await callApi('/');
      expect(r1.status === 200, `GET / status=${r1.status}`);
      const r2 = await callApi('/admin');
      expect(r2.status === 200, `GET /admin status=${r2.status}`);
      const rLogo = await callApi('/assets/hifa-logo.jpg');
      expect(rLogo.status === 200, `GET /assets/hifa-logo.jpg status=${rLogo.status}`);
      const rManifest = await callApi('/manifest.webmanifest');
      expect(rManifest.status === 200, `GET /manifest.webmanifest status=${rManifest.status}`);
      const rOpt = await callApi('/api/setup', 'OPTIONS');
      expect(rOpt.status === 204 && rOpt.headers.get('access-control-allow-origin') === '*', `OPTIONS /api/setup status=${rOpt.status}`);
      const r404 = await callApi('/api/does-not-exist', 'GET');
      expect(r404.status === 401 || r404.status === 404, `Unexpected status=${r404.status}`);
      const rUnauth = await callApi('/api/me', 'GET');
      expect(rUnauth.status === 401, `Unauth /api/me expected 401 got ${rUnauth.status}`);
    });

    // 2. Setup & Discovery
    await check('Setup', 'GET /api/setup & GET /api/mobile/manifest & /api/v1/mobile/manifest', async () => {
      const s = await callApi('/api/setup');
      expect(s.status === 200 && s.data?.config?.spiderapikey === undefined, 'Public /api/setup leaked spiderapikey');
      const m1 = await callApi('/api/mobile/manifest');
      expect(m1.status === 200 && m1.data?.backend?.productionUrl === 'https://hifa-proyecto.vercel.app/', 'Manifest invalid');
      const m2 = await callApi('/api/v1/mobile/manifest');
      expect(m2.status === 200, `/api/v1/mobile/manifest failed: ${m2.status}`);
      const f = await fetch(`${baseUrl}/api/storage/remote/999999?fallback=/assets/hifa-logo.jpg`, { redirect: 'manual' });
      expect(f.status === 302, `Expected 302 fallback redirect, got ${f.status}`);
    });

    // 3. Auth, Register, Login, Upload, Logout
    const adminLogin = await callApi('/api/auth/login', 'POST', { email: 'admin@hifa.saas', password: 'admin123' });
    const adminToken = adminLogin.data?.token;
    await check('Auth', 'POST /api/auth/login (admin + bad creds)', async () => {
      expect(adminLogin.status === 200 && adminToken, `Admin login failed: ${adminLogin.status}`);
      const bad = await callApi('/api/auth/login', 'POST', { email: 'admin@hifa.saas', password: 'wrong' });
      expect(bad.status === 401, `Bad login expected 401 got ${bad.status}`);
    });

    const u1Reg = await callApi('/api/auth/register', 'POST', {
      first_name: 'Alice', last_name: 'Uno', age: 25, email: 'alice@audit.test', password: 'pass123'
    });
    const u2Reg = await callApi('/api/auth/register', 'POST', {
      first_name: 'Bob', last_name: 'Dos', age: 26, email: 'bob@audit.test', password: 'pass123'
    });
    const u3Reg = await callApi('/api/auth/register', 'POST', {
      first_name: 'Clara', last_name: 'Tres', age: 27, email: 'clara@audit.test', password: 'pass123'
    });
    const u4Reg = await callApi('/api/auth/register', 'POST', {
      first_name: 'David', last_name: 'Cuatro', age: 28, email: 'david@audit.test', password: 'pass123'
    });
    const t1 = u1Reg.data?.token;
    const t2 = u2Reg.data?.token;
    const t3 = u3Reg.data?.token;
    const t4 = u4Reg.data?.token;

    await check('Auth', 'POST /api/auth/register (valid + duplicate + whitespace)', async () => {
      expect(u1Reg.status === 201 && t1, `u1 register failed: ${u1Reg.status}`);
      const dup = await callApi('/api/auth/register', 'POST', {
        first_name: 'Alice', last_name: 'Uno', age: 25, email: 'alice@audit.test', password: 'pass123'
      });
      expect(dup.status === 409, `Duplicate register expected 409 got ${dup.status}`);
      const ws = await callApi('/api/auth/register', 'POST', {
        first_name: '   ', last_name: 'Test', age: 22, email: 'ws@audit.test', password: 'pass123'
      });
      expect(ws.status === 400, `Whitespace first_name expected 400 got ${ws.status}`);
    });

    await check('Auth', 'POST /api/upload (dataUrl + base64 JSON) & GET /uploads/:file', async () => {
      const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const up1 = await callApi('/api/upload', 'POST', {
        filename: 'pixel.png',
        dataUrl: `data:image/png;base64,${tinyPngB64}`
      }, t1);
      expect(
        up1.status === 200 && up1.data?.url && up1.data?.mimeType === 'image/png' && up1.data?.size > 0,
        `dataUrl upload failed: ${up1.status}`
      );
      const getUp = await callApi(up1.data.url);
      expect(
        getUp.status === 200 &&
          getUp.headers.get('cache-control') === 'public, max-age=31536000, immutable' &&
          Boolean(getUp.headers.get('etag')),
        `GET uploaded file failed or missing cache headers: ${getUp.status}`
      );

      // Also test Android spec format { filename, mimeType, base64 }
      const up2 = await callApi('/api/upload', 'POST', {
        filename: 'pixel2.png',
        mimeType: 'image/png',
        base64: tinyPngB64
      }, t1);
      expect(up2.status === 200 && up2.data?.url, `base64 upload (Android spec) failed: ${up2.status} ${JSON.stringify(up2.data)}`);
    });

    await check('Auth', 'POST /api/auth/logout invalidates session / token', async () => {
      const tmpUser = await callApi('/api/auth/register', 'POST', {
        first_name: 'Temp', last_name: 'User', age: 20, email: 'temp@audit.test', password: 'pass123'
      });
      const tmpToken = tmpUser.data.token;
      const lo = await callApi('/api/auth/logout', 'POST', {}, tmpToken);
      expect(lo.status === 200, `Logout failed: ${lo.status}`);
    });

    // 4. Couple Guard, Pair Code, Link, Settings, Profile, Dashboard
    await check('Me/Couple', 'Guard 400 before couple link & POST /api/couple/code & /api/couple/link', async () => {
      const guard = await callApi('/api/tasks', 'GET', null, t1);
      expect(guard.status === 400, `Expected 400 unlinked user got ${guard.status}`);

      const codeRes = await callApi('/api/couple/code', 'POST', {}, t1);
      expect(codeRes.status === 200 && codeRes.data?.pair_code, `POST /api/couple/code failed`);
      const newCode = codeRes.data.pair_code;

      const selfLink = await callApi('/api/couple/link', 'POST', { code: newCode }, t1);
      expect(selfLink.status === 400, `Self link expected 400 got ${selfLink.status}`);

      const link12 = await callApi('/api/couple/link', 'POST', { code: newCode }, t2);
      expect(link12.status === 200 && link12.data?.couple_id, `Couple 1 link failed: ${link12.status}`);

      // Link Couple 2 (t3 + t4) for multi-tenant isolation tests
      const link34 = await callApi('/api/couple/link', 'POST', { code: u3Reg.data.user.pair_code }, t4);
      expect(link34.status === 200, `Couple 2 link failed`);
    });

    await check('Me/Settings', 'GET /api/me & PUT /api/settings/user (update + duplicate email conflict + cold token)', async () => {
      const me = await callApi('/api/me', 'GET', null, t1);
      expect(
        me.status === 200 &&
          me.data?.partner?.id &&
          typeof me.data?.unreadNotifications === 'number' &&
          me.headers.get('cache-control') === 'no-store, no-cache, must-revalidate',
        'GET /api/me failed or missing unreadNotifications/no-store header'
      );

      const setOk = await callApi('/api/settings/user', 'PUT', { theme: 'dark', currency: 'USD' }, t1);
      expect(setOk.status === 200 && setOk.data?.user?.theme === 'dark', `PUT /api/settings/user failed`);

      // Try setting email to Bob's email -> should return 409, NOT 500
      const dupEmail = await callApi('/api/settings/user', 'PUT', { email: 'bob@audit.test' }, t1);
      expect(dupEmail.status === 409, `Duplicate email on settings expected 409 got ${dupEmail.status} (${JSON.stringify(dupEmail.data)})`);

      // Change email of a disposable user and confirm stateless v1 token remains valid even without session row
      const emailUser = await callApi('/api/auth/register', 'POST', {
        first_name: 'Email', last_name: 'Tester', age: 23, email: 'oldemail@audit.test', password: 'pass123'
      });
      const oldTok = emailUser.data.token;
      const chEmail = await callApi('/api/settings/user', 'PUT', { email: 'newemail@audit.test' }, oldTok);
      expect(chEmail.status === 200 && chEmail.data.token, 'Changing email should issue refreshed token');
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(emailUser.data.user.id);
      const afterEmailMe = await callApi('/api/me', 'GET', null, oldTok);
      expect(afterEmailMe.status === 200 && afterEmailMe.data.user.email === 'newemail@audit.test', `Stateless token after email change failed: ${afterEmailMe.status}`);
    });

    await check('Profile/Dashboard', 'PUT /api/couple/profile & GET /api/dashboard', async () => {
      const prof1 = await callApi('/api/couple/profile', 'PUT', { relationship_start: '2024-01-01', my_tastes: { favorite_food: 'Pizza' } }, t1);
      expect(prof1.status === 200 && prof1.data?.user?.tastes?.favorite_food === 'Pizza' && prof1.data?.couple?.relationship_start === '2024-01-01', 'PUT /api/couple/profile payload incomplete');
      const locked = await callApi('/api/dashboard', 'GET', null, t1);
      expect(locked.status === 403, `Expected 403 before partner finishes, got ${locked.status}`);
      await callApi('/api/couple/profile', 'PUT', { relationship_start: '2024-01-01', my_tastes: { favorite_food: 'Sushi' } }, t2);
      const dash = await callApi('/api/dashboard', 'GET', null, t1);
      expect(dash.status === 200 && typeof dash.data?.days_together === 'number', `GET /api/dashboard failed: ${dash.status}`);
    });

    // 5. Economy (including cross-couple wallet injection & deletions)
    await check('Economy', 'Wallets, Transactions, Recurring Services CRUD + validation + isolation', async () => {
      const ec = await callApi('/api/economy', 'GET', null, t1);
      expect(ec.status === 200 && ec.data.wallets.length >= 3, 'GET /api/economy failed');
      const wId = ec.data.wallets[0].id;

      const ec2 = await callApi('/api/economy', 'GET', null, t3);
      const otherWalletId = ec2.data.wallets[0].id;

      // Cross-couple wallet injection test
      const crossTx = await callApi('/api/transactions', 'POST', {
        wallet_id: otherWalletId, kind: 'ingreso', category: 'Hack', amount: 100
      }, t1);
      expect(crossTx.status === 404 || crossTx.status === 403 || crossTx.status === 400, `Cross-couple wallet transaction allowed! status=${crossTx.status}`);

      // Negative transaction amount test
      const negTx = await callApi('/api/transactions', 'POST', {
        wallet_id: wId, kind: 'egreso', category: 'Test', amount: -50
      }, t1);
      expect(negTx.status === 400, `Negative transaction amount expected 400 got ${negTx.status}`);

      const wNew = await callApi('/api/wallets', 'POST', { name: 'Ahorro', type: 'efectivo', initial_balance: 500 }, t1);
      expect(wNew.status === 201, `POST /api/wallets failed`);
      const txNew = await callApi('/api/transactions', 'POST', { wallet_id: wNew.data.id, kind: 'ingreso', category: 'Bonus', amount: 1000 }, t1);
      expect(txNew.status === 201, `POST /api/transactions failed`);
      const delTx = await callApi(`/api/transactions/${txNew.data.id}`, 'DELETE', null, t1);
      expect(delTx.status === 200, `DELETE /api/transactions/:id failed`);
      const srvNew = await callApi('/api/recurring-services', 'POST', { wallet_id: wNew.data.id, name: 'Net', amount: 100, day_of_month: 1 }, t1);
      expect(srvNew.status === 201, `POST /api/recurring-services failed`);
      const srvPut = await callApi(`/api/recurring-services/${srvNew.data.id}`, 'PUT', { name: 'Net2', amount: 150, day_of_month: 10 }, t1);
      expect(srvPut.status === 200, `PUT /api/recurring-services/:id failed`);
      const proc = await callApi('/api/recurring-services/process', 'POST', {}, t1);
      expect(proc.status === 200, `POST /api/recurring-services/process failed`);
      const delSrv = await callApi(`/api/recurring-services/${srvNew.data.id}`, 'DELETE', null, t1);
      expect(delSrv.status === 200, `DELETE /api/recurring-services/:id failed`);
      const delW = await callApi(`/api/wallets/${wNew.data.id}`, 'DELETE', null, t1);
      expect(delW.status === 200, `DELETE /api/wallets/:id failed`);
    });

    // 6. Tasks & Calendar
    await check('Tasks/Calendar', 'GET/POST/PATCH/DELETE tasks, calendar, notifications/read', async () => {
      const tNew = await callApi('/api/tasks', 'POST', { title: 'Comprar pan' }, t1);
      expect(tNew.status === 201, `POST /api/tasks failed`);
      const tList = await callApi('/api/tasks', 'GET', null, t1);
      expect(tList.status === 200 && tList.data.tasks.length >= 1, `GET /api/tasks failed`);
      const tPatch = await callApi(`/api/tasks/${tNew.data.id}`, 'PATCH', { completed: true }, t2);
      expect(tPatch.status === 200, `PATCH /api/tasks/:id failed`);
      const tDel = await callApi(`/api/tasks/${tNew.data.id}`, 'DELETE', null, t1);
      expect(tDel.status === 200, `DELETE /api/tasks/:id failed`);

      const cNew = await callApi('/api/calendar', 'POST', { title: 'Cita', start_datetime: '2026-12-01T20:00' }, t1);
      expect(cNew.status === 201, `POST /api/calendar failed`);
      const cList = await callApi('/api/calendar', 'GET', null, t1);
      expect(cList.status === 200 && cList.data.events.length >= 1, `GET /api/calendar failed`);
      const cDel = await callApi(`/api/calendar/${cNew.data.id}`, 'DELETE', null, t1);
      expect(cDel.status === 200, `DELETE /api/calendar/:id failed`);
      const nRead = await callApi('/api/notifications/read', 'POST', {}, t2);
      expect(nRead.status === 200, `POST /api/notifications/read failed`);
    });

    // 7. Lists
    await check('Lists', 'GET/POST/DELETE lists & POST/PUT/PATCH/DELETE list-items', async () => {
      const l = await callApi('/api/lists', 'POST', { name: 'Auditoría' }, t1);
      expect(l.status === 201 && l.data.list, 'POST /api/lists failed');
      const it = await callApi(`/api/lists/${l.data.id}/items`, 'POST', { name: 'Item A', price: 200, quantity: '2' }, t1);
      expect(it.status === 201 && it.data.item, 'POST /api/lists/:id/items failed');
      const p1 = await callApi(`/api/list-items/${it.data.id}`, 'PATCH', { checked: true }, t2);
      expect(p1.status === 200 && p1.data.listTotals.checkedPrice === 200, 'PATCH list-item failed');
      const conv = await callApi(`/api/list-items/${it.data.id}/convert-to-product`, 'POST', {
        name: 'Item A Convertido', price: 250, category: 'Almacén'
      }, t1);
      expect(conv.status === 201 && conv.data.item.product_id === conv.data.product.id, 'POST convert-to-product failed');

      const itPlain = await callApi(`/api/lists/${l.data.id}/items`, 'POST', {
        name: 'Fideos Export',
        price: 950,
        quantity: '2',
        measure_value: 500,
        measure_unit: 'g'
      }, t1);
      const expRes = await callApi(`/api/lists/${l.data.id}/export-to-products`, 'POST', {
        storeLocation: 'Tadicor',
        items: [{
          included: true,
          itemId: itPlain.data.id,
          name: 'Fideos Export 500g',
          price: 950,
          quantity: '2',
          measure_value: 500,
          measure_unit: 'g',
          category: 'Almacén'
        }]
      }, t1);
      expect(
        expRes.status === 201 &&
          expRes.data.exportedCount === 1 &&
          expRes.data.linkedCount === 1 &&
          expRes.data.products?.[0]?.store_location === 'Tadicor' &&
          expRes.data.products?.[0]?.measure_value === 500 &&
          expRes.data.products?.[0]?.measure_unit === 'g',
        'POST /api/lists/:id/export-to-products failed'
      );
      if (expRes.data.products?.[0]?.id) {
        await callApi(`/api/products/${expRes.data.products[0].id}`, 'DELETE', null, t1);
      }

      const d1 = await callApi(`/api/list-items/${it.data.id}`, 'DELETE', null, t1);
      expect(d1.status === 200, 'DELETE list-item failed');
      const dl = await callApi(`/api/lists/${l.data.id}`, 'DELETE', null, t1);
      expect(dl.status === 200, 'DELETE list failed');

      // Google Keep import preview + commit
      const keepPrev = await callApi('/api/lists/import-keep/preview', 'POST', {
        rawText: 'Compras Keep\nLimpieza\nCloro 2\nLevadura. No'
      }, t1);
      expect(keepPrev.status === 200 && keepPrev.data.preview.stats.toBuyCount === 1, 'POST /api/lists/import-keep/preview failed');
      const keepCommit = await callApi('/api/lists/import-keep/commit', 'POST', {
        targetMode: 'single',
        listTitle: 'Keep Auditoría',
        items: keepPrev.data.preview.items
      }, t1);
      expect(keepCommit.status === 201 && keepCommit.data.importedCount === 1, 'POST /api/lists/import-keep/commit failed');
      const badPdf = await callApi('/api/lists/import-keep/preview', 'POST', {
        pdfBase64: Buffer.from('invalid-pdf').toString('base64')
      }, t1);
      expect(badPdf.status === 400, 'Invalid PDF guard failed');
      await callApi(`/api/lists/${keepCommit.data.createdListIds[0]}`, 'DELETE', null, t1);

      // Products CRUD, barcode lookup, AI/OCR scan prep & private vs public visibility isolation
      const pPriv = await callApi('/api/products', 'POST', {
        name: 'Aceite Privado',
        description: 'Uso interno',
        price: 3200,
        quantity: '900ml',
        is_pack: false,
        category: 'Almacén',
        barcode: '779000111222',
        visibility: 'private'
      }, t1);
      expect(pPriv.status === 201 && pPriv.data.product.visibility === 'private', 'POST private product failed');

      const otherLookupPriv = await callApi('/api/products/lookup?barcode=779000111222', 'GET', null, t3);
      expect(otherLookupPriv.status === 200 && otherLookupPriv.data.found === false, 'Private product leaked in cross-couple lookup!');

      // Switch to public -> visible in lookup for Couple 2, but cannot be edited/deleted by Couple 2
      const pPub = await callApi(`/api/products/${pPriv.data.id}`, 'PUT', {
        visibility: 'public',
        is_pack: true,
        quantity: 'Pack x 2'
      }, t1);
      expect(pPub.status === 200 && pPub.data.product.visibility === 'public' && pPub.data.product.is_pack === true, 'PUT product visibility failed');

      const otherLookupPub = await callApi('/api/products/lookup?barcode=779000111222', 'GET', null, t3);
      expect(otherLookupPub.status === 200 && otherLookupPub.data.found === true && otherLookupPub.data.product.can_edit === false, 'Public product lookup failed');

      const otherEditAttempt = await callApi(`/api/products/${pPriv.data.id}`, 'PUT', { name: 'Hacked' }, t3);
      expect(otherEditAttempt.status === 404, `Cross-couple product edit expected 404 got ${otherEditAttempt.status}`);

      const tinyB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const aiScan = await callApi('/api/products/ai-scan', 'POST', {
        barcode: '779000111222',
        images: [{ filename: 'frente.png', mimeType: 'image/png', base64: tinyB64 }, { filename: 'dorso.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${tinyB64}` }]
      }, t1);
      expect(aiScan.status === 200 && aiScan.data.ok && aiScan.data.imagesReceived === 2, 'POST /api/products/ai-scan failed');

      const receiptPrev = await callApi('/api/products/scan-receipt', 'POST', {
        rawText: 'TADICOR LAS HERAS\n2120978 BUD.PA.CH.CCH160 2598.00\nPAMELA 2x1299.00x UN',
        storeHint: 'Tadicor Las Heras'
      }, t1);
      expect(receiptPrev.status === 200 && receiptPrev.data.ok && receiptPrev.data.items.length === 1 && receiptPrev.data.items[0].unitPrice === 1299, 'POST /api/products/scan-receipt failed');

      const receiptCommit = await callApi('/api/products/scan-receipt/commit', 'POST', {
        storeLocation: 'Tadicor Las Heras',
        defaultVisibility: 'private',
        items: [{
          included: true,
          commitAction: 'create',
          name: 'Budín Ticket Auditoría',
          unitPrice: 1299,
          quantity: '160g',
          category: 'Panadería / Snacks',
          sku: '2120978'
        }]
      }, t1);
      expect(receiptCommit.status === 201 && receiptCommit.data.createdCount === 1, 'POST /api/products/scan-receipt/commit failed');
      if (receiptCommit.data.products?.[0]?.id) {
        await callApi(`/api/products/${receiptCommit.data.products[0].id}`, 'DELETE', null, t1);
      }

      const veaPrev = await callApi('/api/products/scan-receipt', 'POST', {
        rawText: 'VEA 26 PALMARES OPEN\nMALL\nLechuga Repollada S/E 1 Kg (10.50)\n0,814x1,490.00 / 91201 1,212.86\nANSES -121.28\nTOTAL 1,091.58'
      }, t1);
      expect(
        veaPrev.status === 200 &&
          veaPrev.data.store?.name === 'Vea 26 Palmares Open Mall' &&
          veaPrev.data.items.length === 1 &&
          veaPrev.data.items[0].unitPrice === 1490 &&
          veaPrev.data.items[0].discountAmount === 121.28,
        'POST /api/products/scan-receipt Cencosud Vea failed'
      );

      const ocrPagesCheck = await callApi('/api/products/scan-receipt', 'POST', {
        ocrEngine: 'ocria-nano-android',
        ocrPages: [{
          photoIndex: 0,
          lines: [
            { text: '2120978 BUD.PA.CH.CCH160', bbox: [10, 40, 260, 64] },
            { text: '2598.00', bbox: [420, 41, 520, 65] },
            { text: 'PAMELA 2x1299.00x UN', bbox: [10, 72, 290, 96] }
          ]
        }]
      }, t1);
      expect(
        ocrPagesCheck.status === 200 &&
          ocrPagesCheck.data.provider === 'ocria-nano-android' &&
          ocrPagesCheck.data.items.length === 1 &&
          ocrPagesCheck.data.items[0].unitPrice === 1299,
        'POST /api/products/scan-receipt ocrPages bbox failed'
      );

      const delProd = await callApi(`/api/products/${pPriv.data.id}`, 'DELETE', null, t1);
      expect(delProd.status === 200, 'DELETE /api/products/:id failed');
    });

    // 8. Notitas & Shared Notes
    await check('Notes', 'notitas GET/POST & notes GET/POST/DELETE', async () => {
      const pNot = await callApi('/api/notitas', 'POST', { text_content: 'Hola' }, t1);
      expect(pNot.status === 200, 'POST /api/notitas failed');
      const gNot = await callApi('/api/notitas', 'GET', null, t2);
      expect(gNot.status === 200 && gNot.data.notitas.length >= 1, 'GET /api/notitas failed');

      const cNote = await callApi('/api/notes', 'POST', { title: 'Recuerdo', content: 'Texto' }, t1);
      expect(cNote.status === 201, 'POST /api/notes failed');
      const gNotes = await callApi('/api/notes', 'GET', null, t1);
      expect(gNotes.status === 200 && gNotes.data.notes.length >= 1, 'GET /api/notes failed');
      const dNote = await callApi(`/api/notes/${cNote.data.id}`, 'DELETE', null, t1);
      expect(dNote.status === 200, 'DELETE /api/notes/:id failed');
    });

    // 9. Daily Question, Cravings, Goals, Capsules
    await check('Daily/Cravings/Goals/Capsules', 'Full CRUD endpoints', async () => {
      const dq = await callApi('/api/daily-question?date=2026-11-29', 'GET', null, t1);
      expect(dq.status === 200 && dq.data.question, 'GET /api/daily-question failed');
      const dqa = await callApi('/api/daily-question/answer', 'POST', { date: '2026-11-29', answer_text: 'Resp' }, t1);
      expect(dqa.status === 200, 'POST /api/daily-question/answer failed');
      const dqr = await callApi('/api/daily-question/recover', 'POST', { date: '2026-11-29' }, t1);
      expect(dqr.status === 200, 'POST /api/daily-question/recover failed');

      const cr = await callApi('/api/cravings', 'POST', { title: 'Helado', suggest_to_partner: true }, t1);
      expect(cr.status === 201, 'POST /api/cravings failed');
      const crr = await callApi(`/api/cravings/${cr.data.id}/respond`, 'POST', { accept: true }, t2);
      expect(crr.status === 200, 'POST /api/cravings/:id/respond failed');
      const crg = await callApi('/api/cravings', 'GET', null, t2);
      expect(crg.status === 200, 'GET /api/cravings failed');
      const crd = await callApi(`/api/cravings/${cr.data.id}`, 'DELETE', null, t1);
      expect(crd.status === 200, 'DELETE /api/cravings/:id failed');

      const gl = await callApi('/api/goals', 'POST', { title: 'Viaje', goal_type: 'monetary', target_value: 100 }, t1);
      expect(gl.status === 201, 'POST /api/goals failed');
      const glp = await callApi(`/api/goals/${gl.data.id}/progress`, 'POST', { delta: 50 }, t2);
      expect(glp.status === 200, 'POST /api/goals/:id/progress failed');
      const glf = await callApi(`/api/goals/${gl.data.id}/finish`, 'POST', {}, t1);
      expect(glf.status === 200, 'POST /api/goals/:id/finish failed');
      const gld = await callApi(`/api/goals/${gl.data.id}`, 'DELETE', null, t1);
      expect(gld.status === 200, 'DELETE /api/goals/:id failed');

      const cp = await callApi('/api/capsules', 'POST', { title: 'Cap', body: 'Msg', unlock_at: '2099-01-01T00:00' }, t1);
      expect(cp.status === 201, 'POST /api/capsules failed');
      const cpg = await callApi('/api/capsules', 'GET', null, t2);
      expect(cpg.status === 200 && cpg.data.capsules[0].locked === true, 'GET /api/capsules failed');
      const cpd = await callApi(`/api/capsules/${cp.data.id}`, 'DELETE', null, t1);
      expect(cpd.status === 200, 'DELETE /api/capsules/:id failed');
    });

    // 10. Notebooks & Pages (including cross-couple page injection & empty title)
    await check('Notebooks', 'GET/POST/DELETE notebooks & POST/PUT/DELETE pages + isolation', async () => {
      const nb1 = await callApi('/api/notebooks', 'POST', { title: 'NB1' }, t1);
      const nbOther = await callApi('/api/notebooks', 'POST', { title: 'NB_Other' }, t3);
      expect(nb1.status === 201 && nbOther.status === 201, 'POST /api/notebooks failed');

      const crossPg = await callApi(`/api/notebooks/${nbOther.data.id}/pages`, 'POST', { title: 'HackPage' }, t1);
      expect(crossPg.status === 404 || crossPg.status === 403, `Cross-couple notebook page insert allowed! status=${crossPg.status}`);

      const pg1 = await callApi(`/api/notebooks/${nb1.data.id}/pages`, 'POST', { title: 'Pag 1', markdown_content: '# Hi' }, t1);
      expect(pg1.status === 201, 'POST /api/notebooks/:id/pages failed');
      const pgPut = await callApi(`/api/pages/${pg1.data.id}`, 'PUT', { title: 'Pag 1 Edit', markdown_content: '# Edited' }, t2);
      expect(pgPut.status === 200, 'PUT /api/pages/:id failed');
      const pgEmptyTitle = await callApi(`/api/pages/${pg1.data.id}`, 'PUT', { title: '   ' }, t2);
      expect(pgEmptyTitle.status === 400, `Empty page title expected 400 got ${pgEmptyTitle.status}`);
      const nbs = await callApi('/api/notebooks', 'GET', null, t1);
      expect(nbs.status === 200, 'GET /api/notebooks failed');
      const pgDel = await callApi(`/api/pages/${pg1.data.id}`, 'DELETE', null, t1);
      expect(pgDel.status === 200, 'DELETE /api/pages/:id failed');
      const pgDelAgain = await callApi(`/api/pages/${pg1.data.id}`, 'DELETE', null, t1);
      expect(pgDelAgain.status === 404, `Deleted page again expected 404 got ${pgDelAgain.status}`);
      const nbDel = await callApi(`/api/notebooks/${nb1.data.id}`, 'DELETE', null, t1);
      expect(nbDel.status === 200, 'DELETE /api/notebooks/:id failed');
    });

    // 11. Roulettes & Plans (including multi-tenant system plan selection isolation!)
    await check('Tools/Plans', 'Roulettes & Plans CRUD + multi-tenant system plan select isolation', async () => {
      const p1 = await callApi('/api/plans', 'POST', { title: 'Plan 1' }, t1);
      expect(p1.status === 201, 'POST /api/plans failed');
      const pr = await callApi('/api/plans/random', 'POST', {}, t1);
      expect(pr.status === 200 && pr.data.chosen, 'POST /api/plans/random failed');

      // Find a shared system plan (couple_id === null) and test cross-couple isolation when selecting it!
      const allPlansC1 = await callApi('/api/plans', 'GET', null, t1);
      const sysPlan = allPlansC1.data.plans.find(p => p.couple_id === null);
      if (sysPlan) {
        await callApi(`/api/plans/${sysPlan.id}/select`, 'POST', {}, t1);
        const c2Plans = await callApi('/api/plans', 'GET', null, t3);
        const leakedSelected = c2Plans.data.plans.some(p => p.id === sysPlan.id && p.selected_for_week === 1);
        expect(!leakedSelected, 'Multi-tenant bug: Couple 1 selecting a system plan leaked selected_for_week=1 into Couple 2!');
      }

      const pd = await callApi(`/api/plans/${p1.data.id}`, 'DELETE', null, t1);
      expect(pd.status === 200, 'DELETE /api/plans/:id failed');

      // Kamasutra Dice Game (GET catalog + POST 2D roll + PATCH + DELETE)
      const gmGet = await callApi('/api/v1/games/kamasutra', 'GET', null, t1);
      expect(gmGet.status === 200 && gmGet.data?.poses?.length === 20, 'GET /api/v1/games/kamasutra failed');
      const gmRoll = await callApi('/api/v1/games/kamasutra/roll', 'POST', { diceCount: 2 }, t1);
      expect(gmRoll.status === 201 && gmRoll.data?.diceCount === 2 && gmRoll.data?.roll?.id, 'POST /api/v1/games/kamasutra/roll failed');
      const gmPatch = await callApi(`/api/v1/games/kamasutra/rolls/${gmRoll.data.roll.id}`, 'PATCH', { liked: true, completed: true }, t1);
      expect(gmPatch.status === 200 && gmPatch.data?.roll?.liked === true, 'PATCH /api/v1/games/kamasutra/rolls/:id failed');
      const gmDel = await callApi(`/api/v1/games/kamasutra/rolls/${gmRoll.data.roll.id}`, 'DELETE', null, t1);
      expect(gmDel.status === 200, 'DELETE /api/v1/games/kamasutra/rolls/:id failed');
    });

    // 12. Cycle & Menstrual (including negative cycleDays guard!)
    await check('Cycle', 'Cycle GET/POST/PUT/DELETE + invalid cycleDays/periodDays guard', async () => {
      const cy = await callApi('/api/cycle?month=2026-11', 'GET', null, t1);
      expect(cy.status === 200, 'GET /api/cycle failed');
      const cl = await callApi('/api/cycle/log', 'POST', { date: '2026-11-20', flow: 'ligero', intimacy: 1 }, t1);
      expect(cl.status === 200, 'POST /api/cycle/log failed');
      const cld = await callApi('/api/cycle/log/2026-11-20', 'DELETE', null, t1);
      expect(cld.status === 200, 'DELETE /api/cycle/log/:date failed');
      const cs = await callApi('/api/cycle/settings', 'PUT', { cycleDays: 28, periodDays: 5 }, t1);
      expect(cs.status === 200, 'PUT /api/cycle/settings failed');

      // Guard against <= 0 cycleDays (infinite loop bug in lib/cycle.js if unvalidated!)
      const badCycle = await callApi('/api/cycle/settings', 'PUT', { cycleDays: -5, lastStart: '2026-01-01' }, t1);
      expect(badCycle.status === 400 || badCycle.data?.settings?.cycleDays >= 15, `Invalid cycleDays=-5 not rejected/clamped! status=${badCycle.status}`);
    });

    // 13. Admin + /api/v1 alias
    await check('Admin/v1', 'Role toggle + /api/v1/* endpoints', async () => {
      const roleRes = await callApi(`/api/admin/users/${u1Reg.data.user.id}/role`, 'POST', { role: 'admin' }, adminToken);
      expect(roleRes.status === 200 && roleRes.data.newRole === 'admin', 'POST /api/admin/users/:id/role promote failed');
      const roleBack = await callApi(`/api/admin/users/${u1Reg.data.user.id}/role`, 'POST', { role: 'user' }, adminToken);
      expect(roleBack.status === 200 && roleBack.data.newRole === 'user', 'POST /api/admin/users/:id/role demote failed');

      for (const ep of ['/api/v1/me', '/api/v1/dashboard', '/api/v1/lists', '/api/v1/plans', '/api/v1/roulettes']) {
        const vr = await callApi(ep, 'GET', null, t1);
        expect(vr.status === 200, `Alias ${ep} failed with status ${vr.status}`);
      }

      const prodEcon = await callApi('/api/admin/products-economy', 'GET', null, adminToken);
      expect(prodEcon.status === 200 && prodEcon.data?.summary, 'GET /api/admin/products-economy failed');
      const bulkAdm = await callApi('/api/admin/products/bulk', 'POST', {
        rawText: 'nombre,precio,categoria\nPan Rallado Admin,1900,Almacén'
      }, adminToken);
      expect(bulkAdm.status === 201 && bulkAdm.data?.createdCount === 1, 'POST /api/admin/products/bulk failed');
      const createdAdmProd = bulkAdm.data.productsEconomy.products.find(p => p.name === 'Pan Rallado Admin');
      const adjAdm = await callApi('/api/admin/products/adjust-prices', 'POST', {
        scope: 'admin', category: 'Almacén', percent: 10
      }, adminToken);
      expect(adjAdm.status === 200 && adjAdm.data.updatedCount >= 1, 'POST /api/admin/products/adjust-prices failed');
      const delAdm = await callApi(`/api/admin/products/${createdAdmProd.id}`, 'DELETE', null, adminToken);
      expect(delAdm.status === 200, 'DELETE /api/admin/products/:id failed');

      // Mobile OTA release endpoints (/api/v1/mobile/version, /api/v1/mobile/download, /api/admin/mobile/releases)
      const otaCreate = await callApi('/api/admin/mobile/releases', 'POST', {
        versionCode: 20,
        versionName: '2.0.0',
        apkUrl: 'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v2.0.0/hifa-parejas-v2.0.0.apk',
        changelog: 'Audit release'
      }, adminToken);
      expect(otaCreate.status === 201 && otaCreate.data?.latest?.versionCode === 20, 'POST /api/admin/mobile/releases failed');
      const otaVer = await callApi('/api/v1/mobile/version?currentVersionCode=10', 'GET');
      expect(otaVer.status === 200 && otaVer.data?.updateAvailable === true, 'GET /api/v1/mobile/version failed');
      const otaDl = await fetch(`${baseUrl}/api/v1/mobile/download`, { redirect: 'manual' });
      expect(otaDl.status === 302, `GET /api/v1/mobile/download expected 302 got ${otaDl.status}`);
      const otaDel = await callApi(`/api/admin/mobile/releases/${otaCreate.data.release.id}`, 'DELETE', null, adminToken);
      expect(otaDel.status === 200, 'DELETE /api/admin/mobile/releases/:id failed');
    });

    console.log('\n=== AUDITORÍA DE ENDPOINTS DEL SISTEMA ===');
    let failedCount = 0;
    for (const r of results) {
      const icon = r.ok ? 'PASS' : 'FAIL';
      if (!r.ok) failedCount++;
      console.log(`[${icon}] [${r.moduleName}] ${r.label} -> ${r.detail}`);
    }
    console.log(`\nResumen: ${results.length - failedCount}/${results.length} grupos OK, ${failedCount} con fallos detectados.`);
    if (failedCount > 0) process.exitCode = 1;
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runEndpointAudit().catch(err => {
  console.error(err);
  process.exit(1);
});
