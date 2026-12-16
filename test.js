process.env.NODE_ENV = 'test';
process.env.CLOUD_SYNC = '0';
process.env.DB_MODE = 'local';
process.env.STORAGE_MODE = 'local';
process.env.AI_PROVIDER = 'local';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('./server');

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hifa-test-'));
  const { server } = createApp(tmpDir);

  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(endpoint, method = 'GET', body = null, token = '') {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    assert.ok(res.ok, `Request ${method} ${endpoint} failed: ${JSON.stringify(data)}`);
    return data;
  }

  try {
    // -1. Smoke test: Verify static files and ES module entrypoint
    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const indexHtml = await indexRes.text();
    assert.ok(indexHtml.includes('/js/main.js'), 'index.html must reference /js/main.js');
    assert.ok(!indexHtml.includes('btn-open-notifications'), 'btn-open-notifications must be removed');
    assert.ok(indexHtml.includes('id="que-es-hifa"'), 'index.html must include Que es Hifa section');
    assert.ok(indexHtml.includes('id="por-que-hifa"'), 'index.html must include Por que usar Hifa section');
    assert.ok(indexHtml.includes('https://t.me/HifaCouple'), 'index.html must include Telegram APK link');

    const adminHtmlRes = await fetch(`${baseUrl}/admin`);
    assert.equal(adminHtmlRes.status, 200);

    const mainJsRes = await fetch(`${baseUrl}/js/main.js`);
    assert.equal(mainJsRes.status, 200);
    assert.ok(mainJsRes.headers.get('content-type').includes('javascript'));

    // 0. Check First-Time Setup & SpiderWebAPI config (sin exponer spiderapikey a no-admins)
    const setup0 = await req('/api/setup');
    assert.equal(setup0.config.spidercloudstrogaeid, '47');
    assert.equal(setup0.config.spiderapikey, undefined, 'spiderapikey must NOT be exposed publicly on /api/setup');

    const unauthSpiderTest = await fetch(`${baseUrl}/api/spiderweb/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(unauthSpiderTest.status, 403, '/api/spiderweb/test must require admin role');

    const adminJsCode = fs.readFileSync(path.join(__dirname, 'public', 'js', 'shell', 'admin.js'), 'utf8');
    assert.ok(!adminJsCode.includes('admin123'), 'admin.js must NOT expose default password in UI');

    // 0b. Admin Account & Role Check
    const adminLogin = await req('/api/auth/login', 'POST', {
      email: 'admin@hifa.saas',
      password: 'admin123'
    });
    assert.ok(adminLogin.token);
    assert.equal(adminLogin.user.role, 'admin');

    const adminOverview = await req('/api/admin/overview', 'GET', null, adminLogin.token);
    assert.ok(adminOverview.config);
    assert.ok(adminOverview.stats);
    assert.ok(Array.isArray(adminOverview.users));

    // 1. Fase 1: Register two users (with default avatar fallback)
    const u1 = await req('/api/auth/register', 'POST', {
      first_name: 'Franco',
      last_name: 'Calegari',
      age: 26,
      email: 'franco@hifa.test',
      password: 'secret123'
    });
    assert.ok(u1.token);
    assert.equal(u1.user.role, 'user');
    assert.ok(u1.user.avatar_url.startsWith('data:image/svg+xml'));
    assert.ok(u1.user.pair_code.startsWith('HIFA-'));

    // Non-admin user cannot access admin overview (403 Forbidden)
    const forbiddenRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(forbiddenRes.status, 403);

    // Admin updates db configuration
    const updateRes = await req('/api/admin/setup', 'POST', {
      db_mode: 'local',
      storage_mode: 'local',
      spiderwebdbname: 'sw_test_db',
      spiderapikey: 'key123',
      spidercloudstrogaeid: '99',
      spiderweb_api_url: 'https://spiderwebargapi.com.ar/api/v1'
    }, adminLogin.token);
    assert.equal(updateRes.config.spiderwebdbname, 'sw_test_db');

    const u2 = await req('/api/auth/register', 'POST', {
      first_name: 'Sofía',
      last_name: 'Gómez',
      age: 25,
      email: 'sofia@hifa.test',
      password: 'secret123'
    });
    assert.ok(u2.token);

    // 2. Link couple using u1's pair_code
    const linkRes = await req('/api/couple/link', 'POST', { code: u1.user.pair_code }, u2.token);
    assert.ok(linkRes.couple_id);

    // 3. Complete Couple Profile (mandatory relationship_start + clothing sizes + tastes)
    await req(
      '/api/couple/profile',
      'PUT',
      {
        relationship_start: '2023-05-14',
        shared_info: { motto: 'Siempre juntos' },
        my_tastes: {
          shirt_size: 'L',
          pants_size: '42',
          shoe_size: '42',
          favorite_food: 'Asado y pastas',
          favorite_flowers: 'Rosa roja',
          favorite_brands: 'Nike',
          favorite_series_movies: 'Interstellar',
          favorite_color: 'Azul',
          favorite_weather: 'Templado',
          favorite_plan: 'Ruta y mate',
          additional_tastes: 'Helado de dulce de leche'
        }
      },
      u1.token
    );
    const lock = await fetch(`${baseUrl}/api/dashboard`, { headers: { Authorization: `Bearer ${u1.token}` } });
    assert.equal(lock.status, 403);
    const second = await req(
      '/api/couple/profile',
      'PUT',
      { relationship_start: '2023-05-14', my_tastes: { favorite_food: 'Sushi', favorite_color: 'Lila' } },
      u2.token
    );
    assert.equal(second.profiles_ready, true);
    const dash = await req('/api/dashboard', 'GET', null, u1.token);
    assert.ok(dash.days_together > 0);
    assert.equal(dash.partner.tastes.favorite_food, 'Sushi');

    // 4. Fase 2: Economy (Wallets, Transactions, Wallet-specific & Global Analytics)
    const econ0 = await req('/api/economy', 'GET', null, u1.token);
    assert.ok(econ0.wallets.length >= 3);
    const walletId = econ0.wallets[0].id;

    await req(
      '/api/transactions',
      'POST',
      {
        wallet_id: walletId,
        user_id: u1.user.id,
        kind: 'ingreso',
        scope: 'compartido',
        mode: 'transferencia',
        category: 'Sueldo',
        amount: 500000,
        description: 'Ingreso mensual',
        date: '2026-11-01'
      },
      u1.token
    );

    await req(
      '/api/transactions',
      'POST',
      {
        wallet_id: walletId,
        user_id: u2.user.id,
        kind: 'egreso',
        scope: 'compartido',
        mode: 'efectivo',
        category: 'Supermercado',
        amount: 85000,
        description: 'Compra mensual',
        date: '2026-11-02'
      },
      u2.token
    );

    const econ1 = await req('/api/economy', 'GET', null, u1.token);
    assert.equal(econ1.globalAnalytics.totalIncome, 500000);
    assert.equal(econ1.globalAnalytics.totalExpense, 85000);
    assert.equal(econ1.globalAnalytics.netBalance, 415000);
    assert.equal(econ1.globalAnalytics.byCategory.length, 2);

    // 4b. Configurar tarjeta / medio de pago (Modificar datos)
    const updateWalletRes = await req(
      `/api/wallets/${walletId}`,
      'PUT',
      {
        name: 'Cuenta Principal Actualizada',
        type: 'billetera_virtual',
        details: 'Alias hifa.mp / *1234',
        initial_balance: 10000
      },
      u1.token
    );
    assert.equal(updateWalletRes.ok, true);
    assert.equal(updateWalletRes.wallet.name, 'Cuenta Principal Actualizada');
    assert.equal(updateWalletRes.wallet.details, 'Alias hifa.mp / *1234');

    // 4c. Débitos automáticos mensuales por servicios (ej: Disney $7500)
    const srvRes = await req(
      '/api/recurring-services',
      'POST',
      {
        wallet_id: walletId,
        name: 'Disney+',
        amount: 7500,
        day_of_month: 1, // Día 1 (ya transcurrido en el mes actual)
        category: 'Suscripciones y Servicios',
        description: 'Plan Premium'
      },
      u1.token
    );
    assert.ok(srvRes.id);

    // Al consultar la economía, el débito automático del día 1 debe haberse procesado y descontado
    const econ2 = await req('/api/economy', 'GET', null, u1.token);
    assert.ok(econ2.recurringServices.some(s => s.name === 'Disney+' && s.amount === 7500));
    // El gasto total debe ser 85000 + 7500 = 92500
    assert.equal(econ2.globalAnalytics.totalExpense, 92500);
    assert.ok(econ2.transactions.some(t => t.description.includes('Disney+') && t.amount === 7500));

    // Pausar y reanudar servicio
    await req(`/api/recurring-services/${srvRes.id}`, 'PATCH', { active: 0 }, u1.token);
    const srvListP = await req('/api/recurring-services', 'GET', null, u1.token);
    assert.equal(srvListP.services.find(s => s.id === srvRes.id).active, 0);

    await req(`/api/recurring-services/${srvRes.id}`, 'PATCH', { active: 1 }, u1.token);

    // Actualizar servicio con PUT
    const srvPutRes = await req(
      `/api/recurring-services/${srvRes.id}`,
      'PUT',
      {
        name: 'Disney+ y Star+',
        amount: 8200,
        day_of_month: 5,
        category: 'Streaming',
        description: 'Plan Combo+',
        wallet_id: walletId,
        active: 1
      },
      u1.token
    );
    assert.equal(srvPutRes.ok, true);
    const srvListUpdated = await req('/api/recurring-services', 'GET', null, u1.token);
    const updatedSrv = srvListUpdated.services.find(s => s.id === srvRes.id);
    assert.equal(updatedSrv.name, 'Disney+ y Star+');
    assert.equal(updatedSrv.amount, 8200);

    // 5. Tasks & Lists & Calendar
    const taskRes = await req(
      '/api/tasks',
      'POST',
      { board_name: 'Hogar', title: 'Pagar alquiler', priority: 'alta', assigned_to: 'both', due_datetime: '2026-11-15T10:00' },
      u1.token
    );
    await req(`/api/tasks/${taskRes.id}`, 'PATCH', { completed: true }, u2.token);

    const listRes = await req('/api/lists', 'POST', { name: 'Ferretería' }, u1.token);
    assert.ok(listRes.id && listRes.list);
    assert.equal(listRes.list.name, 'Ferretería');

    const itemRes = await req(`/api/lists/${listRes.id}/items`, 'POST', { name: 'Lámpara LED', price: 3500, quantity: '2' }, u1.token);
    assert.ok(itemRes.id && itemRes.item);
    assert.equal(itemRes.item.name, 'Lámpara LED');
    assert.equal(itemRes.listTotals.totalPrice, 3500);
    assert.equal(itemRes.listTotals.checkedPrice, 0);

    const patchItemRes = await req(`/api/list-items/${itemRes.id}`, 'PATCH', { checked: true }, u2.token);
    assert.equal(patchItemRes.ok, true);
    assert.equal(patchItemRes.item.checked, 1);
    assert.equal(patchItemRes.listTotals.checkedPrice, 3500);

    // 5b. Editar ítem de lista (nombre, precio, cantidad) y validaciones
    const putItemRes = await req(
      `/api/list-items/${itemRes.id}`,
      'PUT',
      { name: 'Lámpara LED Cálida 12W', price: 4200, quantity: '3' },
      u1.token
    );
    assert.equal(putItemRes.ok, true);
    assert.equal(putItemRes.item.name, 'Lámpara LED Cálida 12W');
    assert.equal(putItemRes.listTotals.totalPrice, 4200);

    const missingListItemRes = await fetch(`${baseUrl}/api/lists/999999/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: 'Fantasma', price: 100 })
    });
    assert.equal(missingListItemRes.status, 404);

    const emptyListNameRes = await fetch(`${baseUrl}/api/lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: '   ' })
    });
    assert.equal(emptyListNameRes.status, 400);

    const emptyEditItemRes = await fetch(`${baseUrl}/api/list-items/${itemRes.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: '   ' })
    });
    assert.equal(emptyEditItemRes.status, 400);

    const updatedLists = await req('/api/lists', 'GET', null, u1.token);
    const editedItem = updatedLists.lists.find(l => l.id === listRes.id).items.find(i => i.id === itemRes.id);
    assert.equal(editedItem.name, 'Lámpara LED Cálida 12W');
    assert.equal(editedItem.price, 4200);
    assert.equal(editedItem.quantity, '3');

    const delItemRes = await req(`/api/list-items/${itemRes.id}`, 'DELETE', null, u1.token);
    assert.equal(delItemRes.ok, true);
    assert.equal(delItemRes.listTotals.totalPrice, 0);
    const delItemAgain = await fetch(`${baseUrl}/api/list-items/${itemRes.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(delItemAgain.status, 404);

    await req(
      '/api/calendar',
      'POST',
      { title: 'Cena Aniversario', start_datetime: '2026-11-20T21:00', remind_offset_value: 2, remind_offset_unit: 'days' },
      u1.token
    );

    // 6. "Notitas" overwrite + "Nota nueva" notification
    await req('/api/notitas', 'POST', { text_content: 'Primera notita' }, u1.token);
    await req('/api/notitas', 'POST', { text_content: 'Segunda notita que sobrescribe' }, u1.token);
    const { notitas } = await req('/api/notitas', 'GET', null, u2.token);
    const francoNotita = notitas.find(n => n.author_user_id === u1.user.id);
    assert.equal(francoNotita.text_content, 'Segunda notita que sobrescribe');
    const me2 = await req('/api/me', 'GET', null, u2.token);
    assert.ok(me2.notifications.some(n => n.title === 'Nota nueva' && n.body.includes('Segunda notita')));

    // 7. Daily Question & Streak + 3 Monthly Recoveries
    await req('/api/daily-question/answer', 'POST', { date: '2026-11-08', answer_text: 'Viajar a Bariloche' }, u1.token);
    const ans2 = await req('/api/daily-question/answer', 'POST', { date: '2026-11-08', answer_text: 'Recorrer el sur juntos' }, u2.token);
    assert.equal(ans2.both_answered, true);
    assert.equal(ans2.streak_count, 1);

    // Next consecutive day increments streak to 2
    await req('/api/daily-question/answer', 'POST', { date: '2026-11-09', answer_text: 'Cocinar pastas' }, u1.token);
    const ansDay2 = await req('/api/daily-question/answer', 'POST', { date: '2026-11-09', answer_text: 'Hacer ñoquis' }, u2.token);
    assert.equal(ansDay2.streak_count, 2);
    assert.equal(ansDay2.longest_streak, 2);

    // Recover streak decrements available monthly recoveries (3 -> 2)
    const rec = await req('/api/daily-question/recover', 'POST', { date: '2026-11-11' }, u1.token);
    assert.equal(rec.streak_recoveries_left, 2);

    // 8. Cravings + Suggest Craving + Partner Accepts -> automatically in active cravings
    const sug = await req(
      '/api/cravings',
      'POST',
      { title: 'Perfume floral', price: 45000, suggest_to_partner: true, description: 'Regalo sorpresa' },
      u1.token
    );
    assert.equal(sug.status, 'suggested');
    await req(`/api/cravings/${sug.id}/respond`, 'POST', { accept: true }, u2.token);
    const { cravings } = await req('/api/cravings', 'GET', null, u2.token);
    const accepted = cravings.find(c => c.id === sug.id);
    assert.equal(accepted.status, 'active');
    assert.equal(accepted.owner_user_id, u2.user.id);

    // 9. Time Capsule lock/unlock
    await req('/api/capsules', 'POST', { title: 'Carta Futura', body: 'Secreto futuro', unlock_at: '2099-01-01T00:00' }, u1.token);
    await req('/api/capsules', 'POST', { title: 'Carta Pasada', body: 'Ya se puede leer', unlock_at: '2020-01-01T00:00' }, u1.token);
    const { capsules } = await req('/api/capsules', 'GET', null, u2.token);
    const futureCap = capsules.find(c => c.title === 'Carta Futura');
    const pastCap = capsules.find(c => c.title === 'Carta Pasada');
    assert.equal(futureCap.locked, true);
    assert.notEqual(futureCap.body, 'Secreto futuro');
    assert.equal(pastCap.locked, false);
    assert.equal(pastCap.body, 'Ya se puede leer');

    // 10. Goals (Monetary, Habit, Time + Finish action)
    const gMon = await req(
      '/api/goals',
      'POST',
      { title: 'Dinero para una casa', goal_type: 'monetary', target_value: 1200000, current_value: 200000 },
      u1.token
    );
    await req(`/api/goals/${gMon.id}/progress`, 'POST', { delta: 300000 }, u2.token);
    await req(`/api/goals/${gMon.id}/finish`, 'POST', {}, u1.token);
    const { goals } = await req('/api/goals', 'GET', null, u1.token);
    assert.equal(goals[0].finished, 1);
    assert.equal(goals[0].current_value, 500000);

    // 11. Notebooks & Pages (Markdown) + Menstrual Cycle + Weekly Plans AI
    const nb = await req('/api/notebooks', 'POST', { title: 'Recetas de Pareja', icon: '🍝' }, u1.token);
    const pg = await req(`/api/notebooks/${nb.id}/pages`, 'POST', { title: 'Pastas', markdown_content: '# Ñoquis\n- [ ] Papa\n- [ ] Harina' }, u1.token);
    assert.ok(pg.id);

    const { getOffsetDate } = require('./lib/helpers');
    const todayIso = new Date().toISOString().slice(0, 10);
    const mens = await req('/api/menstrual', 'PUT', { lastStart: todayIso, cycleDays: 28, periodDays: 5 }, u2.token);
    assert.equal(mens.menstrual.nextPeriodStart, getOffsetDate(todayIso, 28));

    // 11b. Módulo dedicado de Ciclo Menstrual, Métodos Anticonceptivos y Algoritmo de 3 Meses
    const cycleInit = await req('/api/cycle?month=2026-11', 'GET', null, u1.token);
    assert.equal(cycleInit.month, '2026-11');
    assert.equal(cycleInit.analysis.algorithmActive, false);
    assert.ok(cycleInit.analysis.cyclesRecorded < 3);
    assert.equal(cycleInit.settings.showCalibrationBanner, true);

    // Configurar método anticonceptivo y ocultar cartel de calibración algorítmica
    const cycleCfg = await req('/api/cycle/settings', 'PUT', {
      contraceptive_method: 'pastillas_28',
      cycleDays: 29,
      periodDays: 5,
      lastStart: '2026-11-01',
      showCalibrationBanner: false
    }, u2.token);
    assert.equal(cycleCfg.settings.contraceptive_method, 'pastillas_28');
    assert.equal(cycleCfg.settings.cycleDays, 29);
    assert.equal(cycleCfg.settings.showCalibrationBanner, false);

    // Reactivar cartel de calibración sin alterar el resto de parámetros
    const cycleCfgShow = await req('/api/cycle/settings', 'PUT', {
      showCalibrationBanner: true
    }, u1.token);
    assert.equal(cycleCfgShow.settings.showCalibrationBanner, true);
    assert.equal(cycleCfgShow.settings.cycleDays, 29);

    // Registrar un día con anticonceptivo tomado, relaciones sexuales 🔥 y flujo ligero 💧
    const logRes = await req('/api/cycle/log', 'POST', {
      date: '2026-11-15',
      contraceptive: 'tomado',
      intimacy: 1,
      flow: 'ligero',
      is_period_start: 0,
      notes: 'Pastilla tomada a las 21hs. Relaciones con protección.'
    }, u1.token);
    assert.equal(logRes.log.date, '2026-11-15');
    assert.equal(logRes.log.contraceptive, 'tomado');
    assert.equal(logRes.log.intimacy, 1);
    assert.equal(logRes.log.flow, 'ligero');

    // Registrar día con pastilla doble (reposición por olvido en días previos)
    const doubleLogRes = await req('/api/cycle/log', 'POST', {
      date: '2026-11-16',
      contraceptive: 'doble',
      intimacy: 0,
      flow: 'ninguno',
      is_period_start: 0,
      notes: 'Pastilla doble por olvido de ayer'
    }, u1.token);
    assert.equal(doubleLogRes.log.contraceptive, 'doble');

    // Registrar día con pill_status (contrato Android) "doble", "taken" y "missed" sin sobrescribirlos
    const androidDobleRes = await req('/api/v1/cycle/log', 'POST', {
      date: '2026-11-17',
      pill_status: 'doble',
      intimacy: 0,
      flow: 'ninguno',
      is_period_start: 0,
      notes: 'Sincronizado desde app Android'
    }, u1.token);
    assert.equal(androidDobleRes.log.pill_status, 'doble');
    assert.equal(androidDobleRes.log.contraceptive, 'doble');

    const androidTakenRes = await req('/api/v1/cycle/log', 'POST', {
      date: '2026-11-18',
      pill_status: 'taken',
      intimacy: 0,
      flow: 'ninguno'
    }, u1.token);
    assert.equal(androidTakenRes.log.pill_status, 'taken');

    const androidBannerOff = await req('/api/v1/cycle/settings', 'PUT', {
      show_calibration_banner: false
    }, u1.token);
    assert.equal(androidBannerOff.settings.show_calibration_banner, false);
    assert.equal(androidBannerOff.settings.showCalibrationBanner, false);

    // Verificar en GET /api/cycle que pill_status y contraceptive vuelven intactos
    const cycleWithLog = await req('/api/cycle?month=2026-11', 'GET', null, u2.token);
    assert.equal(cycleWithLog.logs.length, 4);
    assert.equal(cycleWithLog.logs[0].contraceptive, 'tomado');
    assert.equal(cycleWithLog.logs[0].pill_status, 'tomado');
    assert.equal(cycleWithLog.logs[0].intimacy, 1);
    assert.equal(cycleWithLog.logs[1].contraceptive, 'doble');
    assert.equal(cycleWithLog.logs[1].pill_status, 'doble');
    assert.equal(cycleWithLog.logs[2].pill_status, 'doble');
    assert.equal(cycleWithLog.logs[3].pill_status, 'taken');

    await req('/api/v1/cycle/log/2026-11-17', 'DELETE', null, u1.token);
    await req('/api/v1/cycle/log/2026-11-18', 'DELETE', null, u1.token);

    // Activar el análisis algorítmico tras un período de 3 meses / 3 ciclos
    const cycle3Months = await req('/api/cycle/settings', 'PUT', {
      contraceptive_method: 'pastillas_28',
      cycleDays: 28,
      periodDays: 5,
      lastStart: '2026-11-04',
      history: ['2026-11-04', '2026-10-06', '2026-09-08', '2026-08-11']
    }, u2.token);
    assert.equal(cycle3Months.analysis.algorithmActive, true);
    assert.equal(cycle3Months.analysis.cyclesRecorded >= 3, true);
    assert.ok(cycle3Months.analysis.averageCycleDays >= 27 && cycle3Months.analysis.averageCycleDays <= 30);
    assert.ok(cycle3Months.projections.nextPeriodStart.length === 10);
    assert.ok(cycle3Months.projections.ovulationDate.length === 10);

    // Borrar registros de prueba
    await req('/api/cycle/log/2026-11-15', 'DELETE', null, u1.token);
    await req('/api/cycle/log/2026-11-16', 'DELETE', null, u1.token);
    const cycleAfterDel = await req('/api/cycle?month=2026-11', 'GET', null, u1.token);
    assert.equal(cycleAfterDel.logs.length, 0);

    const aiPlans = await req('/api/plans/ai', 'POST', {}, u1.token);
    assert.ok(aiPlans.plans.length >= 3);

    // 11b. Planes (Citas) + Journaling completo (fechas, lugar, quién planeó, calificación, fotos y videos)
    const planCreate = await req('/api/plans', 'POST', {
      title: 'Picnic en el Rosedal',
      category: 'Cita',
      weather: 'Soleado',
      location: 'Bosques de Palermo',
      planned_by: 'Franco',
      planned_date: '2026-11-12',
      description: 'Llevar manta y algo dulce'
    }, u1.token);
    assert.ok(planCreate.id);

    const planUpdated = await req(`/api/plans/${planCreate.id}`, 'PUT', {
      status: 'completed',
      rating: 5,
      mood: 'Romántica',
      journal_text: 'Salió increíble, vimos el atardecer juntos y sacamos muchas fotos.',
      media: [
        { url: '/uploads/pic1.jpg', type: 'image', name: 'pic1.jpg' },
        { url: '/uploads/clip1.mp4', type: 'video', name: 'clip1.mp4' }
      ]
    }, u1.token);
    assert.equal(planUpdated.ok, true);
    assert.equal(planUpdated.plan.status, 'completed');
    assert.equal(planUpdated.plan.rating, 5);
    assert.equal(planUpdated.plan.location, 'Bosques de Palermo');
    assert.equal(planUpdated.plan.planned_by, 'Franco');
    assert.equal(planUpdated.plan.media.length, 2);
    assert.equal(planUpdated.plan.media[1].type, 'video');

    await req(`/api/plans/${planCreate.id}/select`, 'POST', {}, u1.token);
    const { plans: allPlans } = await req('/api/plans', 'GET', null, u1.token);
    const savedPlan = allPlans.find(p => p.id === planCreate.id);
    assert.ok(savedPlan && savedPlan.selected_for_week === 1);

    // También debe poder hacerse journaling sobre un plan base del sistema (clonándolo para la pareja)
    const sysPlan = allPlans.find(p => p.couple_id === null);
    if (sysPlan) {
      const cloned = await req(`/api/plans/${sysPlan.id}`, 'PUT', {
        status: 'completed',
        rating: 4,
        journal_text: 'Probamos este plan base y estuvo genial'
      }, u1.token);
      assert.equal(cloned.ok, true);
      assert.ok(cloned.id !== sysPlan.id, 'System plan journal should clone into couple-owned plan');
    }

    // 12. Ruletas personalizables para tomar decisiones
    const { roulettes: roulettesInitial } = await req('/api/roulettes', 'GET', null, u1.token);
    const initialCount = roulettesInitial.length; // 1 ruleta inicial sembrada por defecto

    const roulCreate = await req('/api/roulettes', 'POST', {
      name: '¿A quién le toca lavar los platos?',
      options: ['Franco', 'Daniela', 'Los dos juntos']
    }, u1.token);
    assert.ok(roulCreate.id);
    assert.ok(roulCreate.roulette);
    assert.equal(roulCreate.roulette.options.length, 3);

    // Anti-duplicación: doble envío idéntico (con espacios/mayúsculas) devuelve la existente sin duplicar
    const roulDupExact = await req('/api/roulettes', 'POST', {
      name: '  ¿A QUiÉN le toca lavar los platos?  ',
      options: ['franco', 'Daniela', 'los dos juntos']
    }, u1.token);
    assert.equal(roulDupExact.deduplicated, true);
    assert.equal(roulDupExact.id, roulCreate.id);

    // Anti-duplicación: ráfaga concurrente (ej. usuario presiona guardar varias veces con la app trabada)
    const burstPayloads = Array.from({ length: 5 }, (_, i) =>
      req(
        i % 2 === 0 ? '/api/roulettes' : '/api/v1/roulettes',
        'POST',
        {
          name: 'Ruleta Ráfaga Anti-Duplicado',
          options: ['Opción A', 'Opción B', 'Opción C']
        },
        u1.token
      )
    );
    const burstResults = await Promise.all(burstPayloads);
    const burstIds = new Set(burstResults.map(r => r.id));
    assert.equal(burstIds.size, 1, 'Concurrent duplicate POST /api/roulettes must only create 1 roulette');
    const burstId = burstResults[0].id;

    // Anti-duplicación con X-Idempotency-Key explícita
    const idemRes1 = await fetch(`${baseUrl}/api/v1/roulettes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${u1.token}`,
        'X-Idempotency-Key': 'android-double-tap-key-1'
      },
      body: JSON.stringify({
        name: 'Ruleta Idempotente Móvil',
        options: ['Cine', 'Teatro']
      })
    });
    assert.equal(idemRes1.status, 201);
    const idemJson1 = await idemRes1.json();

    const idemRes2 = await fetch(`${baseUrl}/api/v1/roulettes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${u1.token}`,
        'X-Idempotency-Key': 'android-double-tap-key-1'
      },
      body: JSON.stringify({
        name: 'Ruleta Idempotente Móvil',
        options: ['Cine', 'Teatro']
      })
    });
    assert.equal(idemRes2.status, 200);
    const idemJson2 = await idemRes2.json();
    assert.equal(idemJson2.deduplicated, true);
    assert.equal(idemJson2.id, idemJson1.id);

    await req(`/api/roulettes/${burstId}`, 'DELETE', null, u1.token);
    await req(`/api/roulettes/${idemJson1.id}`, 'DELETE', null, u1.token);

    const roulUpdate = await req(`/api/roulettes/${roulCreate.id}`, 'PUT', {
      name: '¿Quién lava hoy?',
      options: ['Franco, con música', 'Daniela', 'Piedra papel o tijera', 'Turnarse']
    }, u1.token);
    assert.equal(roulUpdate.ok, true);
    assert.equal(roulUpdate.roulette.name, '¿Quién lava hoy?');
    assert.equal(roulUpdate.roulette.options.length, 4);
    assert.equal(roulUpdate.roulette.options[0], 'Franco, con música');

    // Validación: no permitir guardar con menos de 2 opciones o nombre vacío
    const badRoulOpts = await fetch(`${baseUrl}/api/roulettes/${roulCreate.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: '¿Quién lava hoy?', options: ['Solo una'] })
    });
    assert.equal(badRoulOpts.status, 400);

    const badRoulName = await fetch(`${baseUrl}/api/roulettes/${roulCreate.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ name: '   ', options: ['A', 'B'] })
    });
    assert.equal(badRoulName.status, 400);

    const { roulettes: roulettesAfterAdd } = await req('/api/roulettes', 'GET', null, u1.token);
    assert.equal(roulettesAfterAdd.length, initialCount + 1);
    const foundRoul = roulettesAfterAdd.find(r => r.id === roulCreate.id);
    assert.ok(foundRoul);
    assert.equal(foundRoul.name, '¿Quién lava hoy?');
    assert.equal(foundRoul.options.length, 4);
    assert.equal(foundRoul.options[0], 'Franco, con música');

    await req(`/api/roulettes/${roulCreate.id}`, 'DELETE', null, u1.token);
    const delMissing = await fetch(`${baseUrl}/api/roulettes/${roulCreate.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(delMissing.status, 404);

    const { roulettes: roulettesAfterDel } = await req('/api/roulettes', 'GET', null, u1.token);
    assert.equal(roulettesAfterDel.length, initialCount);

    // 13. Vercel Serverless Entrypoint & Cloud Sync API
    const vercelHandler = require('./api/index');
    assert.equal(typeof vercelHandler, 'function', 'api/index.js must export an async handler function');

    // Test cloud-sync admin endpoint
    const adminSyncRes = await req('/api/admin/cloud-sync', 'POST', {}, adminLogin.token);
    assert.ok(adminSyncRes.ok !== undefined, 'cloud-sync response should return status');

    // 14. Admin Local Backups & Restore
    const backupCreateRes = await req('/api/admin/backups', 'POST', {}, adminLogin.token);
    assert.equal(backupCreateRes.ok, true);
    assert.ok(backupCreateRes.backup.filename.endsWith('.db'));

    const overviewAfterBackup = await req('/api/admin/overview', 'GET', null, adminLogin.token);
    assert.ok(Array.isArray(overviewAfterBackup.backups));
    assert.ok(overviewAfterBackup.backups.some(b => b.filename === backupCreateRes.backup.filename));

    const restoreRes = await req(
      '/api/admin/backups/restore',
      'POST',
      { filename: backupCreateRes.backup.filename },
      adminLogin.token
    );
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restoredFrom, backupCreateRes.backup.filename);
    assert.ok(restoreRes.safetyBackup.endsWith('.db'));

    // 15. Stateless HMAC Session Tokens (cross-instance serverless auth)
    const { verifySessionToken, getAuthUser } = require('./lib/auth');
    const { DatabaseSync } = require('node:sqlite');
    assert.ok(u1.token.startsWith('v1.'), 'Login/register token should use stateless v1 format');
    const verifiedPayload = verifySessionToken(u1.token);
    assert.ok(verifiedPayload && verifiedPayload.uid && verifiedPayload.email);
    assert.equal(verifySessionToken(`${u1.token}tampered`), null);

    const coldContainerDb = new DatabaseSync(':memory:');
    coldContainerDb.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT, password_hash TEXT, tastes_json TEXT);
      CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER, created_at TEXT);
    `);
    coldContainerDb.prepare('INSERT INTO users (id, name, email, password_hash, tastes_json) VALUES (?, ?, ?, ?, ?)').run(
      999, 'Franco', verifiedPayload.email, 'x', '{}'
    );
    const resolvedCold = getAuthUser(coldContainerDb, {
      headers: { authorization: `Bearer ${u1.token}` }
    });
    assert.ok(resolvedCold && resolvedCold.user, 'Signed token must authenticate even when sessions table is empty in another container');
    assert.equal(resolvedCold.user.email, verifiedPayload.email);
    coldContainerDb.close();

    // Verify authenticated endpoints succeed with signed token
    const meCheck = await req('/api/me', 'GET', null, u1.token);
    assert.ok(meCheck.user);
    const dashCheck = await req('/api/dashboard', 'GET', null, u1.token);
    assert.ok(typeof dashCheck.days_together === 'number' && dashCheck.me);

    // 16. Admin AI Configuration (SpiderWeb IA & Gemini API)
    const overviewAi = await req('/api/admin/overview', 'GET', null, adminLogin.token);
    assert.ok(overviewAi.config.ai_provider);
    assert.ok(overviewAi.config.gemini_model);

    const saveGemini = await req('/api/admin/ai/config', 'POST', {
      ai_provider: 'gemini',
      gemini_apikey: 'AIzaTestKey123',
      gemini_model: 'gemini-2.5-pro',
      spider_ai_model: 'spider-llama-3',
      spider_ai_apikey: 'spider-ai-secret'
    }, adminLogin.token);
    assert.equal(saveGemini.ok, true);
    assert.equal(saveGemini.config.ai_provider, 'gemini');
    assert.equal(saveGemini.config.gemini_apikey, 'AIzaTestKey123');
    assert.equal(saveGemini.config.gemini_model, 'gemini-2.5-pro');
    assert.equal(saveGemini.config.spider_ai_model, 'spider-llama-3');
    assert.equal(saveGemini.config.spider_ai_apikey, 'spider-ai-secret');

    const localAiTest = await req('/api/admin/ai/test', 'POST', { ai_provider: 'local' }, adminLogin.token);
    assert.equal(localAiTest.ok, true);
    assert.equal(localAiTest.provider, 'local');

    // Non-admin user cannot access AI admin endpoints
    const forbiddenAiRes = await fetch(`${baseUrl}/api/admin/ai/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ ai_provider: 'local' })
    });
    assert.equal(forbiddenAiRes.status, 403);

    // Unit test SpiderIA vs Gemini execution paths in lib/ai.js
    const aiLib = require('./lib/ai');
    const origFetch = global.fetch;
    try {
      global.fetch = async (url, opts) => {
        if (String(url).includes('generativelanguage.googleapis.com')) {
          assert.ok(String(url).includes('gemini-2.5-flash'));
          assert.ok(String(url).includes('key=GEM_KEY'));
          return {
            ok: true,
            json: async () => ({
              candidates: [{ content: { parts: [{ text: '[{"title":"Cita Gemini","category":"Cita","weather":"Templado"}]' }] } }]
            })
          };
        }
        if (String(url).endsWith('/ia/chat')) {
          const parsedBody = JSON.parse(opts.body);
          assert.equal(parsedBody.model_id, 'spider-custom-model');
          assert.equal(opts.headers['X-API-KEY'], 'SPIDER_DEDICATED_KEY');
          return {
            ok: true,
            json: async () => ({
              message: { content: '```json\n[{"title":"Cita SpiderIA","category":"Salida","weather":"Cualquiera"}]\n```' }
            })
          };
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      const gemPlans = await aiLib.generateAiPlans(
        { ai_provider: 'gemini', gemini_apikey: 'GEM_KEY', gemini_model: 'gemini-2.5-flash' },
        { foods: ['Pizza'] }
      );
      assert.equal(gemPlans.provider, 'Gemini');
      assert.equal(gemPlans.plans[0].title, 'Cita Gemini');

      const spiderPlans = await aiLib.generateAiPlans(
        { ai_provider: 'spideria', spider_ai_apikey: 'SPIDER_DEDICATED_KEY', spider_ai_model: 'spider-custom-model' },
        { foods: ['Sushi'] }
      );
      assert.equal(spiderPlans.provider, 'SpiderIA');
      assert.equal(spiderPlans.plans[0].title, 'Cita SpiderIA');
    } finally {
      global.fetch = origFetch;
    }

    // 17. Logo oficial, Manifiesto PWA y Exportación para App Android
    const logoRes = await fetch(`${baseUrl}/assets/hifa-logo.jpg`);
    assert.equal(logoRes.status, 200);
    assert.equal(logoRes.headers.get('content-type'), 'image/jpeg');

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.ok((manifestRes.headers.get('content-type') || '').includes('application/manifest+json'));
    const manifestJson = await manifestRes.json();
    assert.equal(manifestJson.icons?.[0]?.src, '/assets/hifa-logo.jpg');

    const mobileSpec = await req('/api/v1/mobile/manifest', 'GET');
    assert.equal(mobileSpec.ok, true);
    assert.equal(mobileSpec.backend.productionUrl, 'https://hifa-proyecto.vercel.app/');
    assert.equal(mobileSpec.backend.apiBaseUrl, 'https://hifa-proyecto.vercel.app/api/v1');
    assert.equal(mobileSpec.app.logoUrl, 'https://hifa-proyecto.vercel.app/assets/hifa-logo.jpg');

    const adminAndroidExport = await req('/api/admin/android-export', 'GET', null, adminLogin.token);
    assert.equal(adminAndroidExport.ok, true);
    assert.equal(adminAndroidExport.productionUrl, 'https://hifa-proyecto.vercel.app/');
    assert.ok(adminAndroidExport.json?.modules?.roulettes?.length > 0 || adminAndroidExport.json?.modules?.notebooksRoulettesPlansCycle?.length > 0);
    assert.ok(adminAndroidExport.markdown.includes('https://hifa-proyecto.vercel.app/'));

    const forbiddenExport = await fetch(`${baseUrl}/api/admin/android-export`, {
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(forbiddenExport.status, 403);

    assert.ok(fs.existsSync(path.join(__dirname, 'docs/android-export/hifa-logo.jpg')));
    assert.ok(fs.existsSync(path.join(__dirname, 'docs/android-export/hifa-android-export.json')));
    assert.ok(fs.existsSync(path.join(__dirname, 'docs/android-export/ANDROID_INTEGRATION_GUIDE.md')));

    // 18. Cuentas Demo (ab@test.com y bc@test.com con clave 137546321) + datos completos
    const forbiddenSeed = await fetch(`${baseUrl}/api/admin/seed-demo`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(forbiddenSeed.status, 403);

    const seedRes1 = await req('/api/admin/seed-demo', 'POST', {}, adminLogin.token);
    assert.equal(seedRes1.ok, true);
    assert.equal(seedRes1.demo.users.length, 2);

    // Idempotencia al ejecutar por segunda vez
    const seedRes2 = await req('/api/admin/seed-demo', 'POST', {}, adminLogin.token);
    assert.equal(seedRes2.ok, true);
    assert.equal(seedRes2.demo.coupleId, seedRes1.demo.coupleId);

    const demoLogin1 = await req('/api/auth/login', 'POST', { email: 'ab@test.com', password: '137546321' });
    const demoLogin2 = await req('/api/auth/login', 'POST', { email: 'bc@test.com', password: '137546321' });
    assert.ok(demoLogin1.token && demoLogin2.token);
    assert.equal(demoLogin1.user.profile_completed, 1);
    assert.equal(demoLogin2.user.profile_completed, 1);

    const demoDash = await req('/api/dashboard', 'GET', null, demoLogin1.token);
    assert.ok(demoDash.days_together > 0);
    assert.equal(demoDash.streak_count, 14);
    assert.ok(demoDash.pending_tasks.length >= 1);
    assert.ok(demoDash.upcoming_events.length >= 1);
    assert.ok(demoDash.active_goals.length >= 1);
    assert.ok(demoDash.week_plan && demoDash.week_plan.title);

    const demoEcon = await req('/api/economy', 'GET', null, demoLogin2.token);
    assert.ok(demoEcon.wallets.length >= 3 && demoEcon.transactions.length >= 5);
    const demoPlans = await req('/api/plans', 'GET', null, demoLogin1.token);
    assert.ok(demoPlans.plans.some(p => p.couple_id === seedRes1.demo.coupleId && p.status === 'completed'));
    const demoRoul = await req('/api/roulettes', 'GET', null, demoLogin1.token);
    assert.ok(demoRoul.roulettes.length >= 3);
    const demoCycle = await req('/api/cycle', 'GET', null, demoLogin2.token);
    assert.equal(demoCycle.analysis.algorithmActive, true);
    const demoProds = await req('/api/products?scope=all', 'GET', null, demoLogin1.token);
    assert.ok(Array.isArray(demoProds.products) && demoProds.products.length >= 4);
    assert.ok(demoProds.products.some(p => p.visibility === 'public'));
    assert.ok(demoProds.products.some(p => p.visibility === 'private'));
    const demoLists = await req('/api/lists', 'GET', null, demoLogin2.token);
    assert.ok(demoLists.lists.some(l => l.items.some(i => Boolean(i.product_id))));

    // 19. Módulo de Productos en Listas y Compras (CRUD, Pack, Barcode, Público/Privado, OCR multi-foto)
    const prodCreate = await req('/api/products', 'POST', {
      name: 'Yerba Mate Suave',
      description: 'Paquete 1kg suave',
      price: 4800,
      quantity: '1 kg',
      is_pack: false,
      category: 'Almacén',
      barcode: '7791234567890',
      image_url: '/assets/hifa-logo.jpg',
      extra_images: ['/assets/hifa-logo.jpg'],
      visibility: 'private'
    }, u1.token);
    assert.ok(prodCreate.id && prodCreate.product);
    assert.equal(prodCreate.product.visibility, 'private');
    assert.equal(prodCreate.product.is_pack, false);

    // Producto privado no debe aparecer en lookup de otra pareja (demoLogin1)
    const demoLookupPrivate = await req('/api/products/lookup?barcode=7791234567890', 'GET', null, demoLogin1.token);
    assert.equal(demoLookupPrivate.found, false);

    // Cambiar visibilidad a público y marcar como pack
    const prodToPublic = await req(`/api/products/${prodCreate.id}`, 'PUT', {
      visibility: 'public',
      is_pack: true,
      quantity: 'Pack x 3 kg',
      description: 'Pack ahorro 3x1kg yerba mate suave'
    }, u2.token);
    assert.equal(prodToPublic.ok, true);
    assert.equal(prodToPublic.product.visibility, 'public');
    assert.equal(prodToPublic.product.is_pack, true);

    // Ahora sí alimenta el lookup público de otra pareja
    const demoLookupPublic = await req('/api/products/lookup?barcode=7791234567890', 'GET', null, demoLogin1.token);
    assert.equal(demoLookupPublic.found, true);
    assert.equal(demoLookupPublic.product.name, 'Yerba Mate Suave');
    assert.equal(demoLookupPublic.product.can_edit, false);

    // Otra pareja no puede editar ni eliminar producto ajeno
    const forbiddenProdDel = await fetch(`${baseUrl}/api/products/${prodCreate.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${demoLogin1.token}` }
    });
    assert.equal(forbiddenProdDel.status, 404);

    // Escaneo OCR multi-foto con Gemini mockeado y stub preparado
    const scanPrepared = await req('/api/products/ai-scan', 'POST', {
      barcode: '7791234567890',
      images: [
        { filename: 'frente.png', mimeType: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }
      ]
    }, u1.token);
    assert.equal(scanPrepared.ok, true);
    assert.equal(scanPrepared.ready, true);
    assert.equal(scanPrepared.imagesReceived, 1);
    assert.equal(scanPrepared.extracted.barcode, '7791234567890');

    // Agregar producto a lista vinculando product_id
    const listWithProdItem = await req(`/api/lists/${listRes.id}/items`, 'POST', {
      name: prodToPublic.product.name,
      price: prodToPublic.product.price,
      quantity: prodToPublic.product.quantity,
      product_id: prodCreate.id
    }, u1.token);
    assert.equal(listWithProdItem.item.product_id, prodCreate.id);

    // Eliminar producto
    const prodDel = await req(`/api/products/${prodCreate.id}`, 'DELETE', null, u1.token);
    assert.equal(prodDel.ok, true);

    // 20. Protección local: en desarrollo/pruebas locales NO subir a producción
    const cloudSyncMod = require('./lib/cloud-sync');
    const prevNodeEnv = process.env.NODE_ENV;
    const prevVercel = process.env.VERCEL;
    const prevAllow = process.env.ALLOW_CLOUD_SYNC_LOCAL;
    const prevCloudSync = process.env.CLOUD_SYNC;
    try {
      process.env.NODE_ENV = 'development';
      delete process.env.VERCEL;
      delete process.env.ALLOW_CLOUD_SYNC_LOCAL;
      process.env.CLOUD_SYNC = '1';
      const blockedRes = await cloudSyncMod.syncDbToCloud({
        dataDir: tmpDir,
        getConfig: () => ({ db_mode: 'spiderweb', storage_mode: 'spiderweb', spiderapikey: 'x', spidercloudstrogaeid: '47' })
      });
      assert.equal(blockedRes.ok, false);
      assert.equal(blockedRes.reason, 'local_protection_enabled');

      // También debe bloquear restoreDbFromCloud en tests y cuando CLOUD_SYNC=0
      process.env.NODE_ENV = 'test';
      const restoreTestBlocked = await cloudSyncMod.restoreDbFromCloud(tmpDir, { force: true });
      assert.equal(restoreTestBlocked.ok, true);
      assert.equal(restoreTestBlocked.source, 'disabled');

      // En producción (VERCEL=1), syncDbToCloud coalescea escrituras concurrentes sin descartar ninguna
      process.env.NODE_ENV = 'production';
      process.env.VERCEL = '1';
      process.env.CLOUD_SYNC = '1';
      const origFetchSync = global.fetch;
      let uploadCount = 0;
      const syncCtx = {
        dataDir: tmpDir,
        db: { exec: () => {} },
        getConfig: () => ({ db_mode: 'spiderweb', storage_mode: 'spiderweb', spiderapikey: 'x', spidercloudstrogaeid: '47' })
      };
      global.fetch = async (url, opts) => {
        if (opts && opts.method === 'POST') {
          uploadCount++;
          await new Promise(r => setTimeout(r, 20));
          return { ok: true, json: async () => ({ success: true, file: { id: 100 + uploadCount } }) };
        }
        return { ok: true, json: async () => ({ files: [] }) };
      };
      try {
        const [r1, r2] = await Promise.all([
          cloudSyncMod.syncDbToCloud(syncCtx),
          cloudSyncMod.syncDbToCloud(syncCtx)
        ]);
        assert.equal(r1.ok, true);
        assert.equal(r2.ok, true);
        assert.equal(uploadCount, 2);

        // Detección de snapshot remoto más nuevo entre contenedores Vercel (evita respuestas viejas en Android)
        cloudSyncMod.__resetRemoteStateForTests();
        const freshCheck1 = await cloudSyncMod.checkRemoteSnapshotNewer(syncCtx, { force: true });
        assert.equal(freshCheck1.stale, false);
        global.fetch = async () => ({
          ok: true,
          json: async () => ({ files: [{ id: 999, original_name: 'hifa_production.db' }] })
        });
        const freshCheck2 = await cloudSyncMod.checkRemoteSnapshotNewer(syncCtx, { force: true });
        assert.equal(freshCheck2.stale, true);
        assert.equal(freshCheck2.remoteFileId, 999);
      } finally {
        global.fetch = origFetchSync;
      }
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
      else delete process.env.VERCEL;
      if (prevAllow !== undefined) process.env.ALLOW_CLOUD_SYNC_LOCAL = prevAllow;
      else delete process.env.ALLOW_CLOUD_SYNC_LOCAL;
      if (prevCloudSync !== undefined) process.env.CLOUD_SYNC = prevCloudSync;
      else delete process.env.CLOUD_SYNC;
    }

    // 21. Importador de Google Keep (parser Tadicor, Takeout JSON, preview y commit en single/per_section/existing)
    const { parseKeepList } = require('./lib/keep-importer');
    const keepSample = `Tadicor
Limpieza
Papel de cocina 3
Insecticida mosca. 3
Papel higiénico 1 de 24/ 2 de 12
Levadura. No
Corazón. N9
Queso magro. Nunca
Arroz 4 de kilo o 8 medio kilo
9 galletas de agua de 3 o 6 de 5.
Feria
Aceite 4.5
Huevos. 3 maple
Papa. 6k
Zanahoria. Mediok
Extra
Pava. No
Limpieza
Brilla piso. No
Química
Cloro
Jabón de manos`;

    const unitParsed = parseKeepList(keepSample);
    assert.equal(unitParsed.suggestedTitle, 'Tadicor');
    assert.deepEqual(unitParsed.sections, ['Limpieza', 'Feria', 'Extra', 'Química']);
    assert.equal(unitParsed.stats.skippedNoCount, 5);
    assert.equal(unitParsed.stats.toBuyCount, 11);

    const papelHig = unitParsed.items.find(i => i.name.includes('Papel higiénico'));
    assert.equal(papelHig.quantity, '1 de 24/ 2 de 12');
    const aceiteItem = unitParsed.items.find(i => i.name === 'Aceite');
    assert.equal(aceiteItem.quantity, '4.5');
    const galletasItem = unitParsed.items.find(i => i.name.includes('Galletas de agua'));
    assert.equal(galletasItem.quantity, '9');
    const zanahoriaItem = unitParsed.items.find(i => i.name === 'Zanahoria');
    assert.equal(zanahoriaItem.quantity, 'Mediok');
    const cloroItem = unitParsed.items.find(i => i.name === 'Cloro');
    assert.equal(cloroItem.category, 'Química');
    assert.equal(cloroItem.status, 'buy');

    // Takeout JSON soportado
    const jsonKeep = parseKeepList(JSON.stringify({
      title: 'Takeout Test',
      listContent: [
        { text: 'Yerba. 2', isChecked: false },
        { text: 'Azúcar. No', isChecked: false },
        { text: 'Sal fina 1', isChecked: true }
      ]
    }));
    assert.equal(jsonKeep.format, 'keep-json');
    assert.equal(jsonKeep.suggestedTitle, 'Takeout Test');
    assert.equal(jsonKeep.items[0].status, 'buy');
    assert.equal(jsonKeep.items[1].status, 'skip_no');
    assert.equal(jsonKeep.items[2].status, 'checked');

    // Crear producto previo para probar match automático de precio en preview
    await req('/api/products', 'POST', {
      name: 'Papel de cocina',
      price: 2900,
      quantity: '3 rollos',
      visibility: 'private'
    }, u1.token);

    const previewRes = await req('/api/lists/import-keep/preview', 'POST', { rawText: keepSample }, u1.token);
    assert.equal(previewRes.ok, true);
    const matchedPapel = previewRes.preview.items.find(i => i.name === 'Papel de cocina');
    assert.equal(matchedPapel.price, 2900);
    assert.ok(matchedPapel.product_id);

    // Commit en modo single conservando category y guardando nuevos en Productos
    const commitSingle = await req('/api/lists/import-keep/commit', 'POST', {
      targetMode: 'single',
      listTitle: 'Tadicor Demo Test',
      alsoSaveProducts: true,
      items: previewRes.preview.items
    }, u1.token);
    assert.equal(commitSingle.ok, true);
    assert.equal(commitSingle.importedCount, 11);
    assert.ok(commitSingle.createdProductsCount >= 9);
    assert.equal(commitSingle.lists[0].name, 'Tadicor Demo Test');
    assert.ok(commitSingle.lists[0].items.some(i => i.category === 'Limpieza'));

    // Commit en modo per_section unificando secciones repetidas (Limpieza solo crea 1 lista aunque aparezca 2 veces)
    const previewCheckedMode = await req('/api/lists/import-keep/preview', 'POST', {
      rawText: keepSample,
      includeNegatedAs: 'checked'
    }, u1.token);
    const commitPerSec = await req('/api/lists/import-keep/commit', 'POST', {
      targetMode: 'per_section',
      listTitle: 'Keep',
      mergeRepeatedSections: true,
      items: previewCheckedMode.preview.items
    }, u1.token);
    assert.equal(commitPerSec.ok, true);
    assert.equal(commitPerSec.createdListIds.length, 4); // Limpieza (unificada), Feria, Extra, Química
    assert.ok(commitPerSec.lists.some(l => l.name === 'Keep — Limpieza' && l.items.some(i => i.checked === 1)));

    // Guardia multi-pareja: pareja 2 no puede importar hacia lista de pareja 1
    const crossListRes = await fetch(`${baseUrl}/api/lists/import-keep/commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${demoLogin1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetMode: 'existing',
        targetListId: commitSingle.createdListIds[0],
        items: [{ name: 'Intento ajeno', included: true }]
      })
    });
    assert.equal(crossListRes.status, 404);

    // 22. Importación desde archivo PDF (FlateDecode + ToUnicode + texto tachado)
    const zlib = require('node:zlib');
    const { extractTextFromPdf } = require('./lib/pdf-text');
    const pdfStreamRaw = [
      'BT /F1 12 Tf 1 0 0 1 72 740 Tm (Tadicor PDF) Tj ET',
      'BT /F1 12 Tf 1 0 0 1 72 720 Tm (Limpieza) Tj ET',
      'BT /F1 12 Tf 1 0 0 1 72 700 Tm (Detergente 2) Tj ET',
      'BT /F1 12 Tf 1 0 0 1 72 680 Tm (Levadura. No) Tj ET',
      'BT /F1 12 Tf 1 0 0 1 72 660 Tm (Cloro) Tj ET',
      '72 664 m 140 664 l S'
    ].join('\n');
    const compressedPdfStream = zlib.deflateSync(Buffer.from(pdfStreamRaw, 'latin1'));
    const syntheticPdf = Buffer.concat([
      Buffer.from(
        '%PDF-1.4\n' +
          '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
          '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
          '3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n' +
          '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n' +
          `5 0 obj << /Length ${compressedPdfStream.length} /Filter /FlateDecode >> stream\n`,
        'latin1'
      ),
      compressedPdfStream,
      Buffer.from('\nendstream endobj\n%%EOF', 'latin1')
    ]);

    const pdfExtracted = extractTextFromPdf(syntheticPdf);
    assert.equal(pdfExtracted.pageCount, 1);
    assert.ok(pdfExtracted.text.includes('Detergente 2'));
    assert.ok(pdfExtracted.text.includes('[x] Cloro'));

    const pdfPreviewRes = await req('/api/lists/import-keep/preview', 'POST', {
      pdfDataUrl: `data:application/pdf;base64,${syntheticPdf.toString('base64')}`,
      fileName: 'Tadicor.pdf'
    }, u1.token);
    assert.equal(pdfPreviewRes.ok, true);
    assert.equal(pdfPreviewRes.pdfPages, 1);
    assert.equal(pdfPreviewRes.preview.suggestedTitle, 'Tadicor PDF');
    assert.equal(pdfPreviewRes.preview.stats.toBuyCount, 1);
    assert.equal(pdfPreviewRes.preview.stats.skippedNoCount, 1);
    assert.equal(pdfPreviewRes.preview.stats.checkedCount, 1);

    const invalidPdfRes = await fetch(`${baseUrl}/api/lists/import-keep/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64: Buffer.from('NOT_A_PDF').toString('base64') })
    });
    assert.equal(invalidPdfRes.status, 400);

    // 23. Verificación de actualizaciones de cuentas hacia clientes Android (/api/v1/me, /settings/user, /couple/profile, Cache-Control)
    const v1ProfilePut = await req('/api/v1/settings/user', 'PUT', {
      first_name: 'FrancoAndroid',
      currency: 'USD'
    }, u1.token);
    assert.equal(v1ProfilePut.ok, true);
    assert.equal(v1ProfilePut.user.first_name, 'FrancoAndroid');

    const v1MeRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(v1MeRes.status, 200);
    assert.equal(v1MeRes.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');
    const v1MeData = await v1MeRes.json();
    assert.equal(v1MeData.user.first_name, 'FrancoAndroid');
    assert.equal(v1MeData.user.currency, 'USD');
    assert.equal(typeof v1MeData.unreadNotifications, 'number');

    const v1PartnerMe = await req('/api/v1/me', 'GET', null, u2.token);
    assert.equal(v1PartnerMe.partner.first_name, 'FrancoAndroid');

    const v1CoupleProf = await req('/api/v1/couple/profile', 'PUT', {
      relationship_start: '2024-02-14',
      my_tastes: { music: 'Rock' }
    }, u1.token);
    assert.equal(v1CoupleProf.ok, true);
    assert.equal(v1CoupleProf.user.tastes.music, 'Rock');
    assert.equal(v1CoupleProf.couple.relationship_start, '2024-02-14');

    // 24. Optimización de imágenes WebP, metadatos de subida y caché HTTP inmutable (ETag / 304)
    const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const webpUpload = await req('/api/v1/upload', 'POST', {
      filename: 'recuerdo.webp',
      mimeType: 'image/webp',
      dataUrl: `data:image/webp;base64,${tinyPngB64}`
    }, u1.token);
    assert.equal(webpUpload.mimeType, 'image/webp');
    assert.ok(webpUpload.size > 0);
    assert.ok(webpUpload.url.endsWith('.webp'));

    const imgResp1 = await fetch(`${baseUrl}${webpUpload.url}`);
    assert.equal(imgResp1.status, 200);
    assert.equal(imgResp1.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(imgResp1.headers.get('content-type'), 'image/webp');
    const etag = imgResp1.headers.get('etag');
    assert.ok(etag);

    const imgResp304 = await fetch(`${baseUrl}${webpUpload.url}`, {
      headers: { 'If-None-Match': etag }
    });
    assert.equal(imgResp304.status, 304);

    const remote304 = await fetch(`${baseUrl}/api/storage/remote/99999`, {
      headers: { 'If-None-Match': '"sw-99999"' }
    });
    assert.equal(remote304.status, 304);
    assert.equal(remote304.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    // 25. Admin Dashboard: Economía global de productos + Carga masiva de catálogo público
    const admForbidden = await fetch(`${baseUrl}/api/admin/products-economy`, {
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(admForbidden.status, 403);

    const bulkCsv = [
      'nombre,precio,cantidad,categoria,barcode,es_pack,descripcion',
      'Azúcar Clásica 1kg,1500,1 kg,Almacén,779999000111,no,Azúcar refinada',
      'Pack Gaseosa x6,10000,6 x 1.5L,Bebidas,779999000222,si,Pack ahorro familiar'
    ].join('\n');

    const bulkPreview = await req('/api/admin/products/bulk', 'POST', {
      rawText: bulkCsv,
      dryRun: true
    }, adminLogin.token);
    assert.equal(bulkPreview.ok, true);
    assert.equal(bulkPreview.count, 2);

    const bulkCommit = await req('/api/admin/products/bulk', 'POST', {
      rawText: bulkCsv,
      upsertExisting: true
    }, adminLogin.token);
    assert.equal(bulkCommit.ok, true);
    assert.equal(bulkCommit.createdCount, 2);
    assert.ok(bulkCommit.productsEconomy.summary.adminCatalogCount >= 2);

    // Upsert masivo por barcode actualiza precio sin duplicar
    const bulkUpsert = await req('/api/admin/products/bulk', 'POST', {
      items: [{ name: 'Azúcar Clásica 1kg', price: 1600, barcode: '779999000111', category: 'Almacén' }],
      upsertExisting: true
    }, adminLogin.token);
    assert.equal(bulkUpsert.updatedCount, 1);
    assert.equal(bulkUpsert.createdCount, 0);

    // Usuario común puede ver/buscar producto público de Admin pero no editarlo ni borrarlo
    const userLookupAdminProd = await req('/api/products/lookup?barcode=779999000111', 'GET', null, u1.token);
    assert.equal(userLookupAdminProd.found, true);
    assert.equal(userLookupAdminProd.product.price, 1600);
    assert.equal(userLookupAdminProd.product.can_edit, false);

    const userCannotDelAdminProd = await fetch(`${baseUrl}/api/products/${userLookupAdminProd.product.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${u1.token}` }
    });
    assert.equal(userCannotDelAdminProd.status, 404);

    // Ajuste porcentual masivo de economía global (+10% en Almacén)
    const adjustRes = await req('/api/admin/products/adjust-prices', 'POST', {
      scope: 'admin',
      category: 'Almacén',
      percent: 10,
      roundStep: 10
    }, adminLogin.token);
    assert.equal(adjustRes.ok, true);
    assert.ok(adjustRes.updatedCount >= 1);
    const updatedSugar = adjustRes.productsEconomy.products.find(p => p.barcode === '779999000111');
    assert.equal(updatedSugar.price, 1760);

    // Edición directa por Admin (incluyendo imagen principal y galería extra_images)
    const admEdit = await req(`/api/admin/products/${updatedSugar.id}`, 'PUT', {
      price: 1800,
      visibility: 'public',
      image_url: '/assets/hifa-logo.jpg',
      extra_images: ['/assets/hifa-logo.jpg', webpUpload.url]
    }, adminLogin.token);
    assert.equal(admEdit.product.price, 1800);
    assert.equal(admEdit.product.image_url, '/assets/hifa-logo.jpg');
    assert.equal(admEdit.product.extra_images.length, 2);

    const admEditClear = await req(`/api/admin/products/${updatedSugar.id}`, 'PUT', {
      image_url: '',
      extra_images: []
    }, adminLogin.token);
    assert.equal(admEditClear.product.image_url, '');
    assert.equal(admEditClear.product.extra_images.length, 0);

    const admOverview = await req('/api/admin/overview', 'GET', null, adminLogin.token);
    assert.ok(admOverview.productsEconomy && admOverview.productsEconomy.categories.length >= 2);

    const admDel = await req(`/api/admin/products/${updatedSugar.id}`, 'DELETE', null, adminLogin.token);
    assert.equal(admDel.ok, true);

    // 26. Apartado "Frutas y verduras" y relación/desvinculación entre ítems de lista y productos
    const fruitProd = await req('/api/products', 'POST', {
      name: 'Banana Ecuador',
      price: 2400,
      quantity: '1 kg',
      category: 'Frutas y verduras',
      image_url: '/assets/hifa-logo.jpg',
      visibility: 'public'
    }, u1.token);
    assert.equal(fruitProd.product.category, 'Frutas y verduras');

    const filteredFruits = await req('/api/products?category=Frutas%20y%20verduras', 'GET', null, u1.token);
    assert.ok(filteredFruits.products.some(p => p.id === fruitProd.id));

    const demoAfterSeed = await req('/api/products?category=Frutas%20y%20verduras', 'GET', null, demoLogin1.token);
    assert.ok(demoAfterSeed.products.some(p => p.name.includes('Manzana') || p.name.includes('Banana')));

    const listRel = await req('/api/lists', 'POST', { name: 'Verdulería Semana' }, u1.token);
    const linkedItemRes = await req(`/api/lists/${listRel.id}/items`, 'POST', {
      name: 'Banana Ecuador',
      price: 2400,
      quantity: '1 kg',
      product_id: fruitProd.id
    }, u1.token);
    assert.equal(linkedItemRes.item.product_id, fruitProd.id);
    assert.equal(linkedItemRes.item.category, 'Frutas y verduras');
    assert.equal(linkedItemRes.item.product_name, 'Banana Ecuador');
    assert.equal(linkedItemRes.item.product_image_url, '/assets/hifa-logo.jpg');

    const plainItemRes = await req(`/api/lists/${listRel.id}/items`, 'POST', {
      name: 'Perejil fresco suelto',
      price: 500,
      quantity: '1 atado'
    }, u1.token);
    assert.equal(plainItemRes.item.product_id, null);
    assert.equal(plainItemRes.item.product_name, null);

    const unlinkRes = await req(`/api/list-items/${linkedItemRes.id}`, 'PUT', {
      product_id: null
    }, u1.token);
    assert.equal(unlinkRes.item.product_id, null);

    // 27. Carga manual Admin (con imagen y store_location) + Economía Global de Productos + comparativa más barato
    const admCreateProd = await req('/api/admin/products', 'POST', {
      name: 'Tomate Perita',
      price: 1800,
      quantity: '1 kg',
      category: 'Frutas y verduras',
      store_location: 'Carrefour',
      image_url: '/assets/hifa-logo.jpg',
      visibility: 'public'
    }, adminLogin.token);
    assert.equal(admCreateProd.ok, true);
    assert.equal(admCreateProd.product.store_location, 'Carrefour');
    assert.equal(admCreateProd.product.couple_id, 0);

    const userCheaperTomato = await req('/api/products', 'POST', {
      name: 'Tomate Perita',
      price: 1200,
      quantity: '1 kg',
      category: 'Frutas y verduras',
      store_location: 'Feria',
      visibility: 'public'
    }, u1.token);
    assert.equal(userCheaperTomato.product.store_location, 'Feria');

    const ecoGlobal = await req('/api/products/global-economy?sort=cheapest&limit=20&offset=0', 'GET', null, u1.token);
    assert.equal(ecoGlobal.ok, true);
    assert.ok(ecoGlobal.summary.storesCount >= 2);
    const tomatoCompare = ecoGlobal.cheapestComparisons.find(c => c.name === 'Tomate Perita');
    assert.ok(tomatoCompare);
    assert.equal(tomatoCompare.cheapestStore, 'Feria');
    assert.equal(tomatoCompare.cheapestPrice, 1200);
    assert.equal(tomatoCompare.highestStore, 'Carrefour');
    assert.equal(tomatoCompare.savingsAmount, 600);

    const ecoStoreFiltered = await req('/api/products/global-economy?store=Feria', 'GET', null, u1.token);
    assert.ok(ecoStoreFiltered.items.some(i => i.id === userCheaperTomato.id));
    assert.ok(ecoStoreFiltered.items.every(i => i.store_location.toLowerCase() === 'feria'));

    // 28. Convertir ítem de texto plano en Producto del catálogo (con edición previa y vínculo automático)
    const convRes = await req(`/api/list-items/${plainItemRes.id}/convert-to-product`, 'POST', {
      name: 'Perejil Fresco Atado',
      price: 650,
      category: 'Frutas y verduras',
      store_location: 'Verdulería Centro',
      visibility: 'public'
    }, u1.token);
    assert.equal(convRes.ok, true);
    assert.equal(convRes.product.name, 'Perejil Fresco Atado');
    assert.equal(convRes.product.price, 650);
    assert.equal(convRes.product.category, 'Frutas y verduras');
    assert.equal(convRes.product.store_location, 'Verdulería Centro');
    assert.equal(convRes.item.product_id, convRes.product.id);
    assert.equal(convRes.item.product_name, 'Perejil Fresco Atado');
    assert.equal(convRes.item.category, 'Frutas y verduras');

    // No permitir reconvertir un ítem que ya tiene producto vinculado ni acceso ajeno
    const doubleConv = await fetch(`${baseUrl}/api/list-items/${plainItemRes.id}/convert-to-product`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Otro' })
    });
    assert.equal(doubleConv.status, 400);

    const crossConv = await fetch(`${baseUrl}/api/list-items/${plainItemRes.id}/convert-to-product`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${demoLogin1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ajeno' })
    });
    assert.equal(crossConv.status, 404);

    // ==================== TESTS: ESCANEO MULTI-FOTO DE TICKETS (TADICOR) ====================
    const receiptScanner = require('./lib/receipt-scanner');
    const tadicorSample = [
      'TADICOR LAS HERAS',
      'DINOSAURIO S.A.',
      'CUIT: 30-69847147-2',
      'DOM.COM.: Manuel Saez s/n esq Acc.Norte',
      'Fecha : 06/12/26    Hora: 13:22',
      'FACTURA B',
      '2120978  BUD.PA.CH.CCH160          2598.00',
      'PAMELA      2x1299.00x      UN',
      '3420063  LACTAL VENEZX600          3190.00',
      '2540683  FIDEOS.LUCC.MO#x500G      2299.00',
      '2540683  FIDEOS.LUCC.MO#x500G      2299.00',
      '3080288  COCACOLAPETX2500L         6390.00'
    ].join('\n');

    const parsedSample = receiptScanner.parseReceiptTextFallback(tadicorSample);
    assert.equal(parsedSample.store.name, 'Tadicor Las Heras');
    assert.equal(parsedSample.store.date, '2026-12-06');
    assert.equal(parsedSample.items.length, 5);
    assert.equal(parsedSample.items[0].sku, '2120978');
    assert.equal(parsedSample.items[0].unitPrice, 1299);
    assert.equal(parsedSample.items[0].receiptUnits, 2);
    assert.equal(parsedSample.items[0].lineTotal, 2598);
    assert.equal(parsedSample.items[0].brand, 'PAMELA');
    assert.equal(parsedSample.items[4].sku, '3080288');
    assert.equal(parsedSample.items[4].unitPrice, 6390);
    assert.equal(parsedSample.items[4].quantity, '2.5L');

    // Solapamiento entre foto 1 y foto 2 + continuación de multiplicador partido en borde
    const page1 = receiptScanner.parseReceiptTextFallback(
      [
        'TADICOR LAS HERAS',
        '2120978 BUD.PA.CH.CCH160 2598.00',
        'PAMELA 2x1299.00x UN',
        '2540683 FIDEOS.LUCC.MO#x500G 2299.00',
        '2540683 FIDEOS.LUCC.MO#x500G 2299.00',
        '2142552 GALLETA.BON.505G 10175.00'
      ].join('\n')
    );
    const page2 = receiptScanner.parseReceiptTextFallback(
      [
        'BONANZA 5x2035.00x UN',
        '3080288 COCACOLAPETX2500L 6390.00'
      ].join('\n')
    );
    const mergedPages = receiptScanner.mergeMultiPhotoReceiptPages([
      { ...page1, photoIndex: 0 },
      { ...page2, photoIndex: 1 }
    ]);
    assert.equal(mergedPages.items.length, 4);
    // Los dos fideos idénticos en la misma foto se consolidan en 1 ítem de catálogo
    const fideosItem = mergedPages.items.find(i => i.sku === '2540683');
    assert.equal(fideosItem.receiptUnits, 2);
    assert.equal(fideosItem.unitPrice, 2299);
    // El multiplicador BONANZA al inicio de la foto 2 completa al último ítem de la foto 1
    const galletaItem = mergedPages.items.find(i => i.sku === '2142552');
    assert.equal(galletaItem.receiptUnits, 5);
    assert.equal(galletaItem.unitPrice, 2035);
    assert.equal(galletaItem.brand, 'BONANZA');

    // Solapamiento de borde entre dos fotos consecutivas
    const overlapP1 = receiptScanner.parseReceiptTextFallback('3420063 LACTAL VENEZX600 3190.00\n3080288 COCACOLAPETX2500L 6390.00');
    const overlapP2 = receiptScanner.parseReceiptTextFallback('3080288 COCACOLAPETX2500L 6390.00\n2170004 EDUL.CHUKERX500ML 3569.00');
    const mergedOverlap = receiptScanner.mergeMultiPhotoReceiptPages([
      { ...overlapP1, photoIndex: 0 },
      { ...overlapP2, photoIndex: 1 }
    ]);
    assert.equal(mergedOverlap.items.length, 3);

    // Crear producto existente de u1 para probar detección de precio distinto en scan-receipt
    const existingBeer = await req(
      '/api/products',
      'POST',
      {
        name: 'Lactal Veneziana 600g',
        price: 2800,
        quantity: '600g',
        category: 'Panadería / Snacks',
        barcode: '3420063',
        store_location: 'Tadicor Las Heras',
        visibility: 'private'
      },
      u1.token
    );
    assert.equal(existingBeer.product.barcode, '3420063');

    // Guardias 400
    const emptyScanRes = await fetch(`${baseUrl}/api/products/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: [], rawText: '' })
    });
    assert.equal(emptyScanRes.status, 400);

    const tooManyScanRes = await fetch(`${baseUrl}/api/products/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        images: Array.from({ length: 9 }, (_, idx) => ({ filename: `p${idx}.png`, base64: 'AA==' }))
      })
    });
    assert.equal(tooManyScanRes.status, 400);

    // Scan preview vía /api/v1/products/scan-receipt con rawText de Tadicor
    const scanPreviewRes = await req(
      '/api/v1/products/scan-receipt',
      'POST',
      { rawText: tadicorSample, storeHint: 'Tadicor Las Heras' },
      u1.token
    );
    assert.equal(scanPreviewRes.ok, true);
    assert.equal(scanPreviewRes.provider, 'local-receipt-parser');
    assert.equal(scanPreviewRes.store.name, 'Tadicor Las Heras');
    assert.equal(scanPreviewRes.items.length, 4);

    const matchedLactal = scanPreviewRes.items.find(i => i.sku === '3420063');
    assert.equal(matchedLactal.matchStatus, 'existing_price_diff');
    assert.equal(matchedLactal.commitAction, 'update_price');
    assert.equal(matchedLactal.matchedProduct.id, existingBeer.product.id);

    // Commit masivo: 1 creación (SKU 2120978 con precio unitario 1299) + 1 actualización de precio propio (3420063 -> 3190)
    const budinItem = scanPreviewRes.items.find(i => i.sku === '2120978');
    const commitRes = await req(
      '/api/v1/products/scan-receipt/commit',
      'POST',
      {
        storeLocation: 'Tadicor Las Heras',
        defaultVisibility: 'private',
        items: [
          {
            included: true,
            commitAction: 'create',
            name: 'Budín Chips Chocolate Pamela',
            brand: 'PAMELA',
            unitPrice: budinItem.unitPrice,
            quantity: '160g',
            category: 'Panadería / Snacks',
            sku: '2120978',
            rawName: budinItem.rawName
          },
          {
            included: true,
            commitAction: 'update_price',
            matchedProductId: existingBeer.product.id,
            name: matchedLactal.name,
            unitPrice: matchedLactal.unitPrice,
            sku: '3420063'
          }
        ]
      },
      u1.token
    );
    assert.equal(commitRes.ok, true);
    assert.equal(commitRes.createdCount, 1);
    assert.equal(commitRes.updatedCount, 1);

    const u1ProductsAfterCommit = await req('/api/products', 'GET', null, u1.token);
    const savedBudin = u1ProductsAfterCommit.products.find(p => p.barcode === '2120978');
    const updatedLactal = u1ProductsAfterCommit.products.find(p => p.id === existingBeer.product.id);
    assert.equal(savedBudin.price, 1299);
    assert.equal(savedBudin.store_location, 'Tadicor Las Heras');
    assert.equal(updatedLactal.price, 3190);

    // Aislamiento entre parejas: demoLogin1 no puede sobrescribir el precio del producto de u1 vía update_price
    const crossCommitRes = await req(
      '/api/products/scan-receipt/commit',
      'POST',
      {
        storeLocation: 'Otro Super',
        items: [
          {
            included: true,
            commitAction: 'update_price',
            matchedProductId: existingBeer.product.id,
            name: 'Intento Ajeno',
            unitPrice: 99,
            skipIfNotOwner: true
          }
        ]
      },
      demoLogin1.token
    );
    assert.equal(crossCommitRes.updatedCount, 0);
    const u1CheckIntact = await req('/api/products', 'GET', null, u1.token);
    assert.equal(u1CheckIntact.products.find(p => p.id === existingBeer.product.id).price, 3190);

    // ==================== TESTS: TICKET CENCOSUD VEA (PESABLES + DESCUENTOS + PIE FISCAL) ====================
    const veaSample = [
      'VEA 26 PALMARES OPEN',
      'MALL',
      'CENCOSUD S.A.',
      'CUIT: 30590360763 - IIBB - CM: 30590360763',
      'DOM.COM: Ruta Panamericana 2675',
      'Mendoza Mendoza',
      'DOM.LEGAL: SUIPACHA 1111 PISO 18 CABA',
      'INICIO ACTIVIDAD: 16/09/1980',
      'IVA RESPONSABLE INSCRIPTO',
      '10/12/2026 13:25:32   NRO.COMP: 13671-00066383',
      'NRO.TIENDA: 192      NRO.CAJA: 62',
      'NRO.TICKET: 38       CAJERO: 99019262',
      'COND.VENTA: CONTADO',
      'FACTURA B',
      'Consumidor Final',
      'Lechuga Repollada S/E 1 Kg (10.50)',
      '0,814x1,490.00 / 91201                        1,212.86',
      'ANSES                                          -121.28',
      'Tomate Redondo S/E 1 Kg (10.50)',
      '1,136x3,290.00 / 49517                        3,737.44',
      'ANSES                                          -373.75',
      'carne molida especial de novillo S/E 1 (10.50)',
      '0,656x12,999.00 / 99139                       8,527.34',
      'ANSES                                          -852.73',
      'Alfajor COFLER BLOCK X40g PAQ 40 gr. (21.00)',
      '2x1,490.00 / 7790040143654                    2,980.00',
      '2do al 80% BONOBON                           -1,192.00',
      'SUBTOTAL SIN DESCUENTOS                      16,457.64',
      'DESCUENTOS',
      'ANSES                                        -1,347.76',
      '2do al 80% BONOBON                           -1,192.00',
      'TOTAL DESCUENTOS                             -2,539.76',
      'TOTAL                                        13,917.88',
      'REGIMEN DE TRANSPARENCIA FISCAL AL CONSUMIDOR',
      'IVA Contenido                                 1,462.92',
      'OTROS IMPUESTOS NACIONALES INDIRECTOS',
      'Imp.Internos importados                           0.00',
      'CENCOSUD MASTERCARD                          13,917.88',
      'FIRSTDATA COMPRA Modo:ONLINE',
      'Comprobante digital'
    ].join('\n');

    const parsedVea = receiptScanner.parseReceiptTextFallback(veaSample);
    assert.equal(parsedVea.store.name, 'Vea 26 Palmares Open Mall');
    assert.equal(parsedVea.store.date, '2026-12-10');
    assert.equal(parsedVea.store.time, '13:25');
    assert.equal(parsedVea.store.subtotal, 16457.64);
    assert.equal(parsedVea.store.totalDiscounts, 2539.76);
    assert.equal(parsedVea.store.total, 13917.88);
    assert.equal(parsedVea.items.length, 4);

    assert.equal(parsedVea.items[0].sku, '91201');
    assert.equal(parsedVea.items[0].name, 'Lechuga Repollada');
    assert.equal(parsedVea.items[0].unitMeasure, 'kg');
    assert.equal(parsedVea.items[0].quantity, '1 kg');
    assert.equal(parsedVea.items[0].receiptUnits, 0.814);
    assert.equal(parsedVea.items[0].unitPrice, 1490);
    assert.equal(parsedVea.items[0].lineTotal, 1212.86);
    assert.equal(parsedVea.items[0].discountAmount, 121.28);
    assert.equal(parsedVea.items[0].discountLabel, 'ANSES');
    assert.equal(parsedVea.items[0].category, 'Frutas y verduras');

    assert.equal(parsedVea.items[1].sku, '49517');
    assert.equal(parsedVea.items[1].receiptUnits, 1.136);
    assert.equal(parsedVea.items[1].unitPrice, 3290);
    assert.equal(parsedVea.items[1].discountAmount, 373.75);
    assert.equal(parsedVea.items[1].category, 'Frutas y verduras');

    assert.equal(parsedVea.items[2].sku, '99139');
    assert.equal(parsedVea.items[2].receiptUnits, 0.656);
    assert.equal(parsedVea.items[2].unitPrice, 12999);
    assert.equal(parsedVea.items[2].discountAmount, 852.73);
    assert.equal(parsedVea.items[2].quantity, '1 kg');
    assert.equal(parsedVea.items[2].category, 'Carnicería');

    assert.equal(parsedVea.items[3].sku, '7790040143654');
    assert.equal(parsedVea.items[3].unitMeasure, 'un');
    assert.equal(parsedVea.items[3].receiptUnits, 2);
    assert.equal(parsedVea.items[3].unitPrice, 1490);
    assert.equal(parsedVea.items[3].lineTotal, 2980);
    assert.equal(parsedVea.items[3].discountAmount, 1192);
    assert.equal(parsedVea.items[3].discountLabel, '2do al 80% BONOBON');
    assert.equal(parsedVea.items[3].discountedUnitPrice, 894);
    assert.equal(parsedVea.items[3].quantity, '40g');
    assert.equal(parsedVea.items[3].category, 'Panadería / Snacks');

    // Costura multi-foto Cencosud: título al final de foto 1 y detalle+descuento al inicio de foto 2
    const veaP1 = receiptScanner.parseReceiptTextFallback(
      [
        'VEA 26 PALMARES OPEN',
        'MALL',
        'Lechuga Repollada S/E 1 Kg (10.50)',
        '0,814x1,490.00 / 91201                        1,212.86',
        'ANSES                                          -121.28',
        'Alfajor COFLER BLOCK X40g PAQ 40 gr. (21.00)'
      ].join('\n')
    );
    const veaP2 = receiptScanner.parseReceiptTextFallback(
      [
        '2x1,490.00 / 7790040143654                    2,980.00',
        '2do al 80% BONOBON                           -1,192.00',
        'TOTAL                                        13,917.88'
      ].join('\n')
    );
    const mergedVeaSeam = receiptScanner.mergeMultiPhotoReceiptPages([
      { ...veaP1, photoIndex: 0 },
      { ...veaP2, photoIndex: 1 }
    ]);
    assert.equal(mergedVeaSeam.items.length, 2);
    assert.equal(mergedVeaSeam.items[1].sku, '7790040143654');
    assert.equal(mergedVeaSeam.items[1].unitPrice, 1490);
    assert.equal(mergedVeaSeam.items[1].discountAmount, 1192);
    assert.equal(mergedVeaSeam.items[1].discountedUnitPrice, 894);

    // Flujo completo API Vea: preview -> commit -> re-scan detectando EAN 7790040143654 existente
    const veaScanRes = await req('/api/v1/products/scan-receipt', 'POST', { rawText: veaSample }, u1.token);
    assert.equal(veaScanRes.store.name, 'Vea 26 Palmares Open Mall');
    assert.equal(veaScanRes.items.length, 4);
    const coflerPreview = veaScanRes.items.find(i => i.sku === '7790040143654');
    assert.equal(coflerPreview.matchStatus, 'new');
    assert.equal(coflerPreview.discountAmount, 1192);

    const veaCommitRes = await req(
      '/api/v1/products/scan-receipt/commit',
      'POST',
      {
        storeLocation: veaScanRes.store.name,
        defaultVisibility: 'private',
        items: [coflerPreview]
      },
      u1.token
    );
    assert.equal(veaCommitRes.createdCount, 1);
    assert.equal(veaCommitRes.products[0].store_location, 'Vea 26 Palmares Open Mall');
    assert.equal(veaCommitRes.products[0].barcode, '7790040143654');

    const veaRescanRes = await req('/api/v1/products/scan-receipt', 'POST', { rawText: veaSample }, u1.token);
    const coflerMatched = veaRescanRes.items.find(i => i.sku === '7790040143654');
    assert.equal(coflerMatched.matchStatus, 'existing_same');

    // ==================== TESTS: ARQUITECTURA HÍBRIDA OCRia-nano (ocrPages + bbox) ====================
    // 1. Reconstrucción de filas con cajas desordenadas, inclinación ±5px y los 3 formatos de bbox
    const scrambledBoxes = [
      // Precios derechos primero (desordenados) + leve inclinación Y
      { text: '2598.00', bbox: [480, 124, 590, 148], confidence: 0.98 },
      { text: '1,212.86', bbox: { x: 475, y: 214, width: 115, height: 24 }, confidence: 0.97 },
      { text: '-121.28', bbox: [[490, 244], [590, 244], [590, 266], [490, 266]], confidence: 0.95 },
      // Descripciones izquierdas después
      { text: 'TADICOR LAS HERAS', bbox: [20, 40, 320, 66], confidence: 0.99 },
      { text: '2120978', bbox: [20, 120, 110, 144], confidence: 0.96 },
      { text: 'BUD.PA.CH.CCH160', bbox: [122, 121, 350, 145], confidence: 0.95 },
      { text: 'PAMELA  2x1299.00x  UN', bbox: [20, 152, 340, 176], confidence: 0.94 },
      { text: 'Lechuga Repollada S/E 1 Kg (10.50)', bbox: [20, 182, 410, 206], confidence: 0.96 },
      { text: '0,814x1,490.00 / 91201', bbox: [20, 212, 270, 236], confidence: 0.95 },
      { text: 'ANSES', bbox: [20, 242, 110, 265], confidence: 0.94 }
    ];
    const reconstructedText = receiptScanner.reconstructRowsFromOcrBoxes(scrambledBoxes);
    const parsedFromBoxes = receiptScanner.parseReceiptTextFallback(reconstructedText);
    assert.equal(parsedFromBoxes.store.name, 'Tadicor Las Heras');
    assert.equal(parsedFromBoxes.items.length, 2);
    assert.equal(parsedFromBoxes.items[0].sku, '2120978');
    assert.equal(parsedFromBoxes.items[0].unitPrice, 1299);
    assert.equal(parsedFromBoxes.items[0].receiptUnits, 2);
    assert.equal(parsedFromBoxes.items[1].sku, '91201');
    assert.equal(parsedFromBoxes.items[1].unitPrice, 1490);
    assert.equal(parsedFromBoxes.items[1].receiptUnits, 0.814);
    assert.equal(parsedFromBoxes.items[1].discountAmount, 121.28);

    // 2. parseMultiPageOcrPayload con corte Cencosud entre página 0 y página 1 + deduplicación
    const hybridMulti = receiptScanner.parseMultiPageOcrPayload(
      [
        {
          photoIndex: 0,
          lines: [
            { text: 'VEA 26 PALMARES OPEN', bbox: [20, 20, 320, 44] },
            { text: 'MALL', bbox: [20, 48, 120, 70] },
            { text: 'Lechuga Repollada S/E 1 Kg (10.50)', bbox: [20, 100, 390, 124] },
            { text: '0,814x1,490.00 / 91201', bbox: [20, 130, 260, 154] },
            { text: '1,212.86', bbox: [480, 131, 590, 155] },
            { text: 'Tomate Redondo S/E 1 Kg (10.50)', bbox: [20, 170, 380, 194] }
          ]
        },
        {
          photoIndex: 1,
          lines: [
            { text: '1,136x3,290.00 / 49517', bbox: [20, 30, 260, 54] },
            { text: '3,737.44', bbox: [480, 31, 590, 55] },
            { text: 'ANSES', bbox: [20, 60, 105, 84] },
            { text: '-373.75', bbox: [490, 61, 590, 85] },
            { text: 'TOTAL', bbox: [20, 100, 110, 124] },
            { text: '4,576.55', bbox: [475, 101, 590, 125] }
          ]
        }
      ]
    );
    assert.equal(hybridMulti.store.name, 'Vea 26 Palmares Open Mall');
    assert.equal(hybridMulti.items.length, 2);
    assert.equal(hybridMulti.items[1].sku, '49517');
    assert.equal(hybridMulti.items[1].unitPrice, 3290);
    assert.equal(hybridMulti.items[1].discountAmount, 373.75);

    // 3. Endpoint /api/v1/products/scan-receipt con ocrPages (ocria-nano-android) + guardia > 8 + manifest
    const ocrPagesApiRes = await req(
      '/api/v1/products/scan-receipt',
      'POST',
      {
        ocrEngine: 'ocria-nano-android',
        ocrPages: [{ photoIndex: 0, lines: scrambledBoxes }]
      },
      u1.token
    );
    assert.equal(ocrPagesApiRes.ok, true);
    assert.equal(ocrPagesApiRes.provider, 'ocria-nano-android');
    assert.equal(ocrPagesApiRes.ocrEngine, 'ocria-nano-android');
    assert.equal(ocrPagesApiRes.items.length, 2);
    assert.equal(ocrPagesApiRes.items[0].unitPrice, 1299);
    assert.equal(ocrPagesApiRes.items[1].discountAmount, 121.28);

    const tooManyOcrPagesRes = await fetch(`${baseUrl}/api/v1/products/scan-receipt`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ocrPages: Array.from({ length: 9 }, (_, i) => ({ photoIndex: i, rawText: '3080288 COCACOLA 6390.00' }))
      })
    });
    assert.equal(tooManyOcrPagesRes.status, 400);

    const receiptManifestRes = await req('/api/v1/mobile/manifest', 'GET');
    assert.equal(receiptManifestRes.receiptOcr?.supportsOcrPagesBbox, true);
    assert.ok(Array.isArray(receiptManifestRes.receiptOcr?.recommendedModels));
    assert.ok(receiptManifestRes.receiptOcr.recommendedModels.includes('det.onnx'));
    assert.ok(receiptManifestRes.receiptOcr.recommendedModels.includes('rec_latin.onnx'));

    // ==================== TESTS: EXPORTAR LISTA COMPLETA A PRODUCTOS (CON ORIGEN) ====================
    const exportList = await req('/api/lists', 'POST', { name: 'Supermercado Tadicor' }, u1.token);
    const exportPlain1 = await req(
      `/api/lists/${exportList.id}/items`,
      'POST',
      { name: 'Arroz Gallo Oro', price: 1850, quantity: '1kg', category: 'Almacén' },
      u1.token
    );
    const exportPlain2 = await req(
      `/api/lists/${exportList.id}/items`,
      'POST',
      { name: 'Tomate Perita', price: 1400, quantity: '1 kg', category: 'Frutas y verduras' },
      u1.token
    );
    const exportPreLinked = await req(
      `/api/lists/${exportList.id}/items`,
      'POST',
      { name: 'Lactal Veneziana', price: 3190, quantity: '600g', product_id: existingBeer.product.id },
      u1.token
    );

    const exportEmptyGuard = await fetch(`${baseUrl}/api/v1/lists/${exportList.id}/export-to-products`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeLocation: 'Tadicor', items: [{ included: false, name: 'No incluir' }] })
    });
    assert.equal(exportEmptyGuard.status, 400);

    const crossExportGuard = await fetch(`${baseUrl}/api/lists/${exportList.id}/export-to-products`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${demoLogin1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeLocation: 'Ajeno', items: [{ included: true, name: 'Test', price: 10 }] })
    });
    assert.equal(crossExportGuard.status, 404);

    const exportRes = await req(
      `/api/v1/lists/${exportList.id}/export-to-products`,
      'POST',
      {
        storeLocation: 'Tadicor',
        defaultVisibility: 'private',
        linkItems: true,
        items: [
          {
            included: true,
            itemId: exportPlain1.id,
            name: 'Arroz Gallo Oro 1kg',
            price: 1850,
            quantity: '1kg',
            category: 'Almacén'
          },
          {
            included: true,
            itemId: exportPreLinked.id,
            name: 'Lactal Veneziana 600g (Tadicor)',
            price: 3190,
            quantity: '600g',
            category: 'Panadería / Snacks',
            storeLocation: 'Tadicor Las Heras'
          }
        ]
      },
      u1.token
    );
    assert.equal(exportRes.ok, true);
    assert.equal(exportRes.exportedCount, 2);
    assert.equal(exportRes.linkedCount, 1);
    assert.equal(exportRes.products[0].store_location, 'Tadicor');
    assert.equal(exportRes.products[0].category, 'Almacén');
    assert.equal(exportRes.products[1].store_location, 'Tadicor Las Heras');

    const updatedPlain1 = exportRes.listItems.find(i => i.id === exportPlain1.id);
    const untouchedPlain2 = exportRes.listItems.find(i => i.id === exportPlain2.id);
    const keptPreLinked = exportRes.listItems.find(i => i.id === exportPreLinked.id);
    assert.equal(updatedPlain1.product_id, exportRes.products[0].id);
    assert.equal(untouchedPlain2.product_id, null);
    assert.equal(keptPreLinked.product_id, existingBeer.product.id);

    // ==================== TESTS: MEDIDA / PESO / VOLUMEN SEPARADO DE CANTIDAD ====================
    const { extractQuantityInfoFromReceiptName } = require('./lib/receipt-scanner');
    const qInfoFideos = extractQuantityInfoFromReceiptName('FIDEOS.LUCC.MO#x500G');
    assert.equal(qInfoFideos.measureValue, 500);
    assert.equal(qInfoFideos.measureUnit, 'g');
    const qInfoCoca = extractQuantityInfoFromReceiptName('COCACOLAPETX2500L');
    assert.equal(qInfoCoca.measureValue, 2.5);
    assert.equal(qInfoCoca.measureUnit, 'L');
    const qInfoVinag = extractQuantityInfoFromReceiptName('VINAG.VIN.CAMI.450C');
    assert.equal(qInfoVinag.measureValue, 450);
    assert.equal(qInfoVinag.measureUnit, 'ml');

    // Crear producto con quantity y measure_value/measure_unit independientes
    const prodMeasRes = await req(
      '/api/products',
      'POST',
      {
        name: 'Galletitas Medida Test',
        price: 1450,
        quantity: '2',
        measure_value: 500,
        measure_unit: 'g',
        category: 'Almacén'
      },
      u1.token
    );
    assert.equal(prodMeasRes.product.quantity, '2');
    assert.equal(prodMeasRes.product.measure_value, 500);
    assert.equal(prodMeasRes.product.measure_unit, 'g');

    // Actualizar producto a 1.5 L manteniendo quantity separado
    const prodMeasUpd = await req(
      `/api/products/${prodMeasRes.product.id}`,
      'PUT',
      {
        name: 'Gaseosa Medida Test',
        price: 2100,
        quantity: '1',
        measure_value: 1.5,
        measure_unit: 'l',
        category: 'Bebidas'
      },
      u1.token
    );
    assert.equal(prodMeasUpd.product.quantity, '1');
    assert.equal(prodMeasUpd.product.measure_value, 1.5);
    assert.equal(prodMeasUpd.product.measure_unit, 'L');

    // Ítem de lista con medida propia + ítem vinculado que hereda medida del producto
    const measList = await req('/api/lists', 'POST', { name: 'Lista Medidas' }, u1.token);
    const measItemOwn = await req(
      `/api/lists/${measList.id}/items`,
      'POST',
      {
        name: 'Crema de Leche',
        price: 1900,
        quantity: '3',
        measure_value: 250,
        measure_unit: 'ml',
        category: 'Lácteos'
      },
      u1.token
    );
    assert.equal(measItemOwn.item.quantity, '3');
    assert.equal(measItemOwn.item.measure_value, 250);
    assert.equal(measItemOwn.item.measure_unit, 'ml');

    const measItemInherited = await req(
      `/api/lists/${measList.id}/items`,
      'POST',
      {
        name: 'Gaseosa Medida Test',
        product_id: prodMeasRes.product.id,
        quantity: '4'
      },
      u1.token
    );
    assert.equal(measItemInherited.item.quantity, '4');
    assert.equal(measItemInherited.item.measure_value, 1.5);
    assert.equal(measItemInherited.item.measure_unit, 'L');

    // Actualizar ítem y luego convertirlo a producto conservando measure_value/measure_unit
    const measItemPatched = await req(
      `/api/list-items/${measItemOwn.id}`,
      'PUT',
      {
        name: 'Crema Doble',
        quantity: '4',
        measure_value: 200,
        measure_unit: 'g'
      },
      u1.token
    );
    assert.equal(measItemPatched.item.quantity, '4');
    assert.equal(measItemPatched.item.measure_value, 200);
    assert.equal(measItemPatched.item.measure_unit, 'g');

    const measConverted = await req(
      `/api/list-items/${measItemOwn.id}/convert-to-product`,
      'POST',
      {
        name: 'Crema Doble Producto',
        price: 2250,
        quantity: '4',
        measure_value: 200,
        measure_unit: 'g',
        category: 'Lácteos'
      },
      u1.token
    );
    assert.equal(measConverted.product.quantity, '4');
    assert.equal(measConverted.product.measure_value, 200);
    assert.equal(measConverted.product.measure_unit, 'g');

    // Exportar lista preservando measure_value/measure_unit separados de quantity
    const measPlainExport = await req(
      `/api/lists/${measList.id}/items`,
      'POST',
      { name: 'Harina 000', price: 1100, quantity: '2', measure_value: 1, measure_unit: 'kg' },
      u1.token
    );
    const measExported = await req(
      `/api/lists/${measList.id}/export-to-products`,
      'POST',
      {
        storeLocation: 'Vea Palmares',
        items: [
          {
            included: true,
            itemId: measPlainExport.id,
            name: 'Harina 000 1kg',
            price: 1100,
            quantity: '2',
            measure_value: 1,
            measure_unit: 'kg',
            category: 'Almacén'
          }
        ]
      },
      u1.token
    );
    assert.equal(measExported.products[0].quantity, '2');
    assert.equal(measExported.products[0].measure_value, 1);
    assert.equal(measExported.products[0].measure_unit, 'kg');

    // ==================== TESTS: ACTUALIZACIONES OTA APP ANDROID ====================
    const vEmpty = await req('/api/v1/mobile/version?currentVersionCode=10&currentVersionName=1.0.0', 'GET');
    assert.equal(vEmpty.ok, true);
    assert.equal(vEmpty.githubRepo, 'FrancoCalegari/HIfa-Couple-App');
    assert.equal(vEmpty.latest, null);
    assert.equal(vEmpty.updateAvailable, false);

    // Configurar token secreto de webhook CI/CD como admin
    const adminLoginOta = await req('/api/auth/login', 'POST', {
      email: process.env.ADMIN_EMAIL || 'admin@hifa.saas',
      password: process.env.ADMIN_PASSWORD || 'admin123'
    });
    assert.ok(adminLoginOta.token);

    const otaSecret = 'test-mobile-ota-secret-2026';
    const otaSettingsRes = await req(
      '/api/admin/mobile/settings',
      'PUT',
      { githubRepo: 'https://github.com/FrancoCalegari/HIfa-Couple-App.git', releaseToken: otaSecret },
      adminLoginOta.token
    );
    assert.equal(otaSettingsRes.ok, true);
    assert.equal(otaSettingsRes.githubRepo, 'FrancoCalegari/HIfa-Couple-App');
    assert.equal(otaSettingsRes.hasReleaseToken, true);

    // Sin token o token incorrecto debe rechazar publicación webhook (401/403)
    const unauthPub = await fetch(`${baseUrl}/api/v1/mobile/releases/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
      body: JSON.stringify({
        versionCode: 12,
        versionName: '1.2.0',
        apkUrl: 'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v1.2.0/app.apk'
      })
    });
    assert.equal(unauthPub.status, 401);

    const userPub = await fetch(`${baseUrl}/api/v1/mobile/releases/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({
        versionCode: 12,
        versionName: '1.2.0',
        apkUrl: 'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v1.2.0/app.apk'
      })
    });
    assert.equal(userPub.status, 403);

    // Publicar versión 12 vía webhook con token válido
    const pub12 = await req(
      '/api/v1/mobile/releases/publish',
      'POST',
      {
        versionCode: 12,
        versionName: '1.2.0',
        apkUrl: 'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v1.2.0/hifa-parejas-v1.2.0.apk',
        sizeBytes: 21500000,
        sha256: 'a'.repeat(64),
        changelog: 'Primera versión estable'
      },
      otaSecret
    );
    assert.equal(pub12.ok, true);
    assert.equal(pub12.release.versionCode, 12);
    assert.equal(pub12.release.source, 'github-actions');

    // Publicar versión 15 vía admin con minSupportedVersionCode=13 y mandatory=true
    const pub15 = await req(
      '/api/admin/mobile/releases',
      'POST',
      {
        versionCode: 15,
        versionName: '1.3.0',
        minSupportedVersionCode: 13,
        mandatory: true,
        apkUrl: 'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v1.3.0/hifa-parejas-v1.3.0.apk',
        sizeBytes: 24891204,
        sha256: 'b'.repeat(64),
        changelog: 'Escaneo OCR y separación de medidas'
      },
      adminLoginOta.token
    );
    assert.equal(pub15.ok, true);
    assert.equal(pub15.latest.versionCode, 15);

    // Cliente en build 10 -> debe detectar actualización disponible y obligatoria
    const checkOld = await req('/api/v1/mobile/version?currentVersionCode=10&currentVersionName=1.1.0', 'GET');
    assert.equal(checkOld.updateAvailable, true);
    assert.equal(checkOld.forceUpdate, true);
    assert.equal(checkOld.latest.versionCode, 15);
    assert.equal(checkOld.latest.versionName, '1.3.0');

    // Cliente ya actualizado en build 15 -> updateAvailable=false
    const checkCurrent = await req('/api/v1/mobile/version?currentVersionCode=15&currentVersionName=1.3.0', 'GET');
    assert.equal(checkCurrent.updateAvailable, false);
    assert.equal(checkCurrent.forceUpdate, false);

    // Manifest móvil debe exponer bloque appUpdate con latest y campos informativos opcionales
    const manifestOta = await req('/api/v1/mobile/manifest', 'GET');
    assert.equal(manifestOta.packageName, 'com.example.hifa.franco.calegari');
    assert.equal(manifestOta.app.githubRepo, 'FrancoCalegari/HIfa-Couple-App');
    assert.equal(manifestOta.latest_android_version, '1.3.0');
    assert.equal(manifestOta.latest_android_version_code, 15);
    assert.equal(manifestOta.min_supported_android_version_code, 13);
    assert.equal(manifestOta.android_releases_api, 'https://api.github.com/repos/FrancoCalegari/HIfa-Couple-App/releases/latest');
    assert.equal(manifestOta.appUpdate.latest.versionCode, 15);

    // Endpoint de descarga responde 302 hacia el APK e incrementa downloadsCount
    const dlResp = await fetch(`${baseUrl}/api/v1/mobile/download`, { redirect: 'manual' });
    assert.equal(dlResp.status, 302);
    assert.equal(
      dlResp.headers.get('location'),
      'https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/v1.3.0/hifa-parejas-v1.3.0.apk'
    );
    const afterDl = await req('/api/v1/mobile/version?currentVersionCode=12', 'GET');
    assert.equal(afterDl.latest.downloadsCount, 1);

    // Rollback: desactivar build 15 vuelve automáticamente a servir build 12
    const rollbackRes = await req(
      `/api/admin/mobile/releases/${pub15.release.id}`,
      'PATCH',
      { isActive: false },
      adminLoginOta.token
    );
    assert.equal(rollbackRes.latest.versionCode, 12);
    const checkAfterRollback = await req('/api/v1/mobile/version?currentVersionCode=10', 'GET');
    assert.equal(checkAfterRollback.latest.versionCode, 12);
    assert.equal(checkAfterRollback.forceUpdate, false);

    // ==================== TESTS: COMMIT DIRECTO DE TICKET DESDE PARSER LOCAL ANDROID ====================
    const directCommitRes = await req(
      '/api/v1/products/scan-receipt/commit',
      'POST',
      {
        store_location: 'Tadicor Mendoza',
        default_visibility: 'private',
        items: [
          {
            name: 'Yerba Taragüí Local OCR',
            unit_price: 4250.5,
            quantity: '1',
            measure_value: 1,
            measure_unit: 'kg',
            category: 'Almacén',
            barcode: '7790387001122',
            raw_name: 'YERBA TARAGUI 1KG',
            commit_action: 'create'
          }
        ]
      },
      u1.token
    );
    assert.equal(directCommitRes.ok, true);
    assert.equal(directCommitRes.createdCount, 1);
    assert.equal(directCommitRes.products[0].store_location, 'Tadicor Mendoza');
    assert.equal(directCommitRes.products[0].price, 4250.5);
    assert.equal(directCommitRes.products[0].measure_value, 1);
    assert.equal(directCommitRes.products[0].measure_unit, 'kg');

    // ==================== TESTS: JUEGOS — DADO KAMASUTRA (1 Y 2 DADOS, COLECCIÓN E HISTORIAL) ====================
    const gamesInit = await req('/api/v1/games/kamasutra', 'GET', null, u1.token);
    assert.equal(gamesInit.ok, true);
    assert.equal(gamesInit.poses.length, 20);
    assert.equal(gamesInit.collectionStats.totalPoses, 20);
    assert.equal(gamesInit.poses.filter(p => p.rarity === 'common').length, 5);
    assert.equal(gamesInit.poses.filter(p => p.rarity === 'rare').length, 5);
    assert.equal(gamesInit.poses.filter(p => p.rarity === 'epic').length, 5);
    assert.equal(gamesInit.poses.filter(p => p.rarity === 'legendary').length, 5);
    assert.ok(gamesInit.diceTables.oneDie['6'].legendary > gamesInit.diceTables.oneDie['1'].legendary);
    assert.ok(gamesInit.diceTables.twoDice['12'].legendary > gamesInit.diceTables.twoDice['2'].legendary);

    const roll1D = await req('/api/v1/games/kamasutra/roll', 'POST', { diceCount: 1 }, u1.token);
    assert.equal(roll1D.ok, true);
    assert.equal(roll1D.diceCount, 1);
    assert.equal(roll1D.diceValues.length, 1);
    assert.ok(roll1D.diceValue >= 1 && roll1D.diceValue <= 6);
    assert.ok(['common', 'rare', 'epic', 'legendary'].includes(roll1D.rarity));
    assert.ok(roll1D.pose && roll1D.pose.instructions.length > 10);

    const roll2D = await req('/api/v1/games/kamasutra/roll', 'POST', { diceCount: 2 }, u2.token);
    assert.equal(roll2D.ok, true);
    assert.equal(roll2D.diceCount, 2);
    assert.equal(roll2D.diceValues.length, 2);
    assert.ok(roll2D.diceValue >= 2 && roll2D.diceValue <= 12);
    assert.equal(roll2D.rolls.length, 2);

    const patchRoll = await req(
      `/api/v1/games/kamasutra/rolls/${roll2D.roll.id}`,
      'PATCH',
      { liked: true, completed: true },
      u1.token
    );
    assert.equal(patchRoll.roll.liked, true);
    assert.equal(patchRoll.roll.completed, true);
    assert.ok(patchRoll.collectionStats.completedPosesCount >= 1);
    assert.ok(patchRoll.collectionStats.favoritePosesCount >= 1);

    const crossGamePatch = await fetch(`${baseUrl}/api/games/kamasutra/rolls/${roll2D.roll.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${demoLogin1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ liked: false })
    });
    assert.equal(crossGamePatch.status, 404);

    const delRoll1 = await req(`/api/games/kamasutra/rolls/${roll1D.roll.id}`, 'DELETE', null, u1.token);
    assert.equal(delRoll1.ok, true);
    assert.equal(delRoll1.rolls.length, 1);

    console.log('✓ Todos los tests de Fase 1, Fase 2, Herramientas, Vercel Serverless, Backups y SpiderWebAPI pasaron correctamente.');
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});

