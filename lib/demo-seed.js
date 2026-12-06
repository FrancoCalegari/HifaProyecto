const crypto = require('node:crypto');
const { hashPassword } = require('./auth');
const { defaultAvatarSvg, getOffsetDate } = require('./helpers');

const DEMO_EMAIL_1 = 'ab@test.com';
const DEMO_EMAIL_2 = 'bc@test.com';
const LEGACY_DEMO_EMAIL_2 = 'cd@test.com';

function createSampleDrawingSvgDataUrl() {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">' +
    '<rect width="320" height="160" rx="16" fill="#fff5f7"/>' +
    '<path d="M160 122 C110 92 84 64 84 44 C84 26 98 14 116 14 C132 14 148 24 160 38 C172 24 188 14 204 14 C222 14 236 26 236 44 C236 64 210 92 160 122 Z" fill="none" stroke="#d61f5a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<text x="160" y="146" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="bold" fill="#695b72">¡Buen día amor!</text>' +
    '</svg>';
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function uniquePairCode(db, preferredCode, userId = null) {
  const conflict = db
    .prepare('SELECT id FROM users WHERE pair_code = ? AND (? IS NULL OR id != ?)')
    .get(preferredCode, userId, userId);
  if (!conflict) return preferredCode;
  return 'HIFA-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

function upsertDemoUser(db, { email, legacyEmail, firstName, lastName, age, preferredCode, tastes, passwordHash }) {
  let user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email.toLowerCase());
  if (!user && legacyEmail) {
    user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(legacyEmail.toLowerCase());
  }

  const tastesJson = JSON.stringify(tastes);

  if (user) {
    const pairCode = uniquePairCode(db, user.pair_code || preferredCode, user.id);
    const avatarUrl = user.avatar_url || defaultAvatarSvg(`${firstName} ${lastName}`);
    db.prepare(`
      UPDATE users
      SET first_name = ?, last_name = ?, age = ?, email = ?, password_hash = ?,
          avatar_url = ?, pair_code = ?, role = 'user', tastes_json = ?, profile_completed = 1
      WHERE id = ?
    `).run(firstName, lastName, age, email.toLowerCase(), passwordHash, avatarUrl, pairCode, tastesJson, user.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }

  const pairCode = uniquePairCode(db, preferredCode);
  const avatarUrl = defaultAvatarSvg(`${firstName} ${lastName}`);
  const info = db
    .prepare(`
      INSERT INTO users (first_name, last_name, age, email, password_hash, avatar_url, pair_code, role, tastes_json, profile_completed)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, 1)
    `)
    .run(firstName, lastName, age, email.toLowerCase(), passwordHash, avatarUrl, pairCode, tastesJson);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
}

function seedDemoCouple(db, options = {}) {
  const password = String(options.password || process.env.DEMO_PASSWORD || '137546321');
  const pwHash = hashPassword(password);
  const todayIso = new Date().toISOString().slice(0, 10);
  const yesterdayIso = getOffsetDate(todayIso, -1);
  const currentMonth = todayIso.slice(0, 7);

  const tastes1 = {
    shirt_size: 'L',
    pants_size: '42',
    shoe_size: '42',
    favorite_food: 'Asado, pizzas caseras y helado artesanal',
    favorite_flowers: 'Girasoles y tulipanes',
    favorite_brands: 'Nike, Levi’s',
    favorite_series_movies: 'Interstellar, Dark, Studio Ghibli',
    favorite_color: 'Azul petróleo',
    favorite_weather: 'Templado / Tarde de sol',
    favorite_plan: 'Ruta, mate y mirador al atardecer',
    additional_tastes: 'Café de especialidad y juegos de mesa'
  };

  const tastes2 = {
    shirt_size: 'M',
    pants_size: '38',
    shoe_size: '37',
    favorite_food: 'Sushi, pastas rellenas y tiramisú',
    favorite_flowers: 'Peonías y rosas blancas',
    favorite_brands: 'Adidas, Zara',
    favorite_series_movies: 'Modern Family, El Viaje de Chihiro',
    favorite_color: 'Verde turquesa',
    favorite_weather: 'Frío / Lluvia con peli',
    favorite_plan: 'Merienda en cafetería nueva y caminata',
    additional_tastes: 'Chocolate amargo y fotografía'
  };

  const u1 = upsertDemoUser(db, {
    email: DEMO_EMAIL_1,
    firstName: 'Pareja 1',
    lastName: 'Demo',
    age: 26,
    preferredCode: 'HIFA-DEMO1',
    tastes: tastes1,
    passwordHash: pwHash
  });

  const u2 = upsertDemoUser(db, {
    email: DEMO_EMAIL_2,
    legacyEmail: LEGACY_DEMO_EMAIL_2,
    firstName: 'Pareja 2',
    lastName: 'Demo',
    age: 25,
    preferredCode: 'HIFA-DEMO2',
    tastes: tastes2,
    passwordHash: pwHash
  });

  // Asegurar pareja dedicada exclusivamente a u1 y u2
  let coupleId = null;
  if (u1.couple_id) {
    const others = db
      .prepare('SELECT id FROM users WHERE couple_id = ? AND id NOT IN (?, ?)')
      .all(u1.couple_id, u1.id, u2.id);
    const exists = db.prepare('SELECT id FROM couples WHERE id = ?').get(u1.couple_id);
    if (exists && others.length === 0) coupleId = exists.id;
  }

  const lastPeriodStart = getOffsetDate(todayIso, -12);
  const menstrualHistory = [
    lastPeriodStart,
    getOffsetDate(lastPeriodStart, -28),
    getOffsetDate(lastPeriodStart, -57),
    getOffsetDate(lastPeriodStart, -85)
  ];
  const menstrualData = {
    lastStart: lastPeriodStart,
    periodDays: 5,
    cycleDays: 28,
    contraceptive_method: 'pastillas_28',
    notes: 'Ciclo regular con análisis de últimos meses activo.',
    history: menstrualHistory
  };
  const sharedInfo = {
    motto: 'Construyendo recuerdos juntos ✨',
    anniversary_note: '15 de junio'
  };

  if (coupleId) {
    db.prepare(`
      UPDATE couples
      SET user1_id = ?, user2_id = ?, relationship_start = ?, shared_info_json = ?,
          streak_count = 14, longest_streak = 21, last_streak_date = ?,
          streak_recoveries_left = 3, streak_recovery_month = ?, menstrual_data_json = ?
      WHERE id = ?
    `).run(
      u1.id,
      u2.id,
      '2023-06-15',
      JSON.stringify(sharedInfo),
      yesterdayIso,
      currentMonth,
      JSON.stringify(menstrualData),
      coupleId
    );
  } else {
    const cInfo = db
      .prepare(`
        INSERT INTO couples (
          user1_id, user2_id, relationship_start, shared_info_json,
          streak_count, longest_streak, last_streak_date,
          streak_recoveries_left, streak_recovery_month, menstrual_data_json
        ) VALUES (?, ?, ?, ?, 14, 21, ?, 3, ?, ?)
      `)
      .run(
        u1.id,
        u2.id,
        '2023-06-15',
        JSON.stringify(sharedInfo),
        yesterdayIso,
        currentMonth,
        JSON.stringify(menstrualData)
      );
    coupleId = Number(cInfo.lastInsertRowid);
  }

  db.prepare('UPDATE users SET couple_id = ?, profile_completed = 1 WHERE id IN (?, ?)').run(coupleId, u1.id, u2.id);

  // Limpiar datos previos únicamente de esta pareja demo para garantizar idempotencia
  const tablesToReset = [
    'transactions',
    'recurring_services',
    'wallets',
    'tasks',
    'list_items',
    'lists',
    'products',
    'calendar_events',
    'notifications',
    'roulettes',
    'weekly_plans',
    'notitas',
    'shared_notes',
    'daily_answers',
    'cravings',
    'time_capsules',
    'goals',
    'notebook_pages',
    'notebooks',
    'menstrual_logs'
  ];
  for (const tbl of tablesToReset) {
    db.prepare(`DELETE FROM ${tbl} WHERE couple_id = ?`).run(coupleId);
  }

  // 1. Economía: Billeteras, Transacciones y Débitos automáticos
  const insWallet = db.prepare(
    'INSERT INTO wallets (couple_id, name, type, owner_user_id, details, initial_balance) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const wCashId = Number(insWallet.run(coupleId, 'Efectivo Compartido', 'efectivo', null, 'Caja común de casa', 45000).lastInsertRowid);
  const wVirt1Id = Number(insWallet.run(coupleId, 'Billetera Virtual (Pareja 1)', 'billetera_virtual', u1.id, 'MercadoPago · Alias ab.demo', 180000).lastInsertRowid);
  const wCard2Id = Number(insWallet.run(coupleId, 'Tarjeta / Banco (Pareja 2)', 'tarjeta_credito', u2.id, 'Visa terminada en 4821', 95000).lastInsertRowid);

  const insTx = db.prepare(
    `INSERT INTO transactions (couple_id, wallet_id, user_id, kind, scope, mode, category, amount, description, date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insTx.run(coupleId, wVirt1Id, u1.id, 'ingreso', 'compartido', 'transferencia', 'Sueldo', 650000, 'Aporte mensual hogar', `${currentMonth}-01`);
  insTx.run(coupleId, wCard2Id, u2.id, 'ingreso', 'compartido', 'transferencia', 'Sueldo', 580000, 'Aporte mensual hogar', `${currentMonth}-02`);
  insTx.run(coupleId, wVirt1Id, u1.id, 'egreso', 'compartido', 'transferencia', 'Vivienda y Servicios', 260000, 'Alquiler y expensas', `${currentMonth}-03`);
  insTx.run(coupleId, wCashId, u2.id, 'egreso', 'compartido', 'efectivo', 'Supermercado', 74500, 'Compra semanal completa', getOffsetDate(todayIso, -4));
  insTx.run(coupleId, wCard2Id, u2.id, 'egreso', 'compartido', 'tarjeta', 'Salidas y Citas', 38500, 'Cena de pastas y vino', getOffsetDate(todayIso, -2));
  insTx.run(coupleId, wVirt1Id, u1.id, 'egreso', 'personal', 'qr', 'Café y Snacks', 12400, 'Merienda de especialidad', getOffsetDate(todayIso, -1));

  const insSrv = db.prepare(
    `INSERT INTO recurring_services (couple_id, wallet_id, user_id, name, category, amount, day_of_month, scope, mode, description, active, last_processed_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'compartido', 'debito_automatico', ?, 1, ?)`
  );
  insSrv.run(coupleId, wCard2Id, u2.id, 'Spotify Dúo', 'Suscripciones y Servicios', 6900, 10, 'Música compartida', '');
  insSrv.run(coupleId, wVirt1Id, u1.id, 'Internet Fibra Casa', 'Servicios y Suscripciones', 32000, 5, 'Plan 300 MB', currentMonth);

  // 2. Tableros de Tareas
  const insTask = db.prepare(
    'INSERT INTO tasks (couple_id, board_name, title, priority, assigned_to, due_datetime, completed, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insTask.run(coupleId, 'Hogar', 'Regar las plantas del balcón', 'media', 'both', `${getOffsetDate(todayIso, 1)}T18:00`, 0, u1.id);
  insTask.run(coupleId, 'Hogar', 'Revisar presión de cubiertas antes de viajar', 'alta', 'user1', `${getOffsetDate(todayIso, 3)}T10:00`, 0, u1.id);
  insTask.run(coupleId, 'Escapada', 'Confirmar reserva de cabaña', 'alta', 'user2', `${getOffsetDate(todayIso, 5)}T15:00`, 0, u2.id);
  insTask.run(coupleId, 'Hogar', 'Ordenar fotos impresas del álbum', 'baja', 'both', '', 1, u2.id);

  // 3. Productos y Listas de Compras
  const insProd = db.prepare(`
    INSERT INTO products (
      couple_id, created_by, name, description, price, quantity, is_pack,
      category, barcode, image_url, extra_images_json, visibility, ocr_raw_text, store_location
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const pCafeId = Number(
    insProd.run(
      coupleId,
      u1.id,
      'Café en grano tostado',
      'Tueste medio artesanal ideal para espresso o prensa francesa.',
      14500,
      '500g',
      0,
      'Desayuno y Café',
      '7790123456789',
      '/assets/hifa-logo.jpg',
      '[]',
      'public',
      '',
      'Carrefour'
    ).lastInsertRowid
  );
  const pPackLecheId = Number(
    insProd.run(
      coupleId,
      u2.id,
      'Pack Leche Descremada x6',
      'Pack familiar larga vida x6 unidades de 1 litro.',
      9600,
      '6 x 1L',
      1,
      'Lácteos',
      '7790987654321',
      '/assets/hifa-logo.jpg',
      '[]',
      'public',
      '',
      'Tadicor'
    ).lastInsertRowid
  );
  const pPicadaId = Number(
    insProd.run(
      coupleId,
      u2.id,
      'Quesos y fiambres para picada',
      'Selección especial de quesos estacionados y jamón crudo para noche de pelis.',
      19800,
      '1 tabla',
      1,
      'Frescos',
      'DEMO-PICADA-01',
      '',
      '[]',
      'private',
      '',
      'Fiambrería del Barrio'
    ).lastInsertRowid
  );
  const pSolarId = Number(
    insProd.run(
      coupleId,
      u2.id,
      'Protector solar FPS 50',
      'Resistente al agua, ideal para escapadas de fin de semana.',
      13500,
      '200 ml',
      0,
      'Farmacia y Viaje',
      '7791122334455',
      '',
      '[]',
      'private',
      '',
      'Farmacity'
    ).lastInsertRowid
  );
  insProd.run(
    coupleId,
    u1.id,
    'Manzana Roja Seleccionada',
    'Manzanas frescas de estación ideales para colación o postres.',
    2800,
    '1 kg',
    0,
    'Frutas y verduras',
    '',
    '',
    '[]',
    'public',
    '',
    'Feria'
  );
  insProd.run(
    coupleId,
    u2.id,
    'Papa Negra Lavada',
    'Bolsa seleccionada para horno, puré o guisos.',
    1600,
    '2 kg',
    0,
    'Frutas y verduras',
    '',
    '',
    '[]',
    'public',
    '',
    'Verdulería Central'
  );

  const insList = db.prepare('INSERT INTO lists (couple_id, name) VALUES (?, ?)');
  const lSuperId = Number(insList.run(coupleId, 'Compras del Súper').lastInsertRowid);
  const lTripId = Number(insList.run(coupleId, 'Escapada de Fin de Semana').lastInsertRowid);
  const insItem = db.prepare(
    'INSERT INTO list_items (list_id, couple_id, name, price, quantity, checked, created_by, product_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insItem.run(lSuperId, coupleId, 'Café en grano', 14500, '500g', 1, u1.id, pCafeId);
  insItem.run(lSuperId, coupleId, 'Pack Leche Descremada x6', 9600, '6 x 1L', 0, u2.id, pPackLecheId);
  insItem.run(lSuperId, coupleId, 'Quesos y fiambres para picada', 19800, '1', 0, u2.id, pPicadaId);
  insItem.run(lSuperId, coupleId, 'Frutas frescas de estación', 8400, '2 kg', 0, u1.id, null);
  insItem.run(lSuperId, coupleId, 'Helado de dulce de leche', 11200, '1 kg', 0, u2.id, null);
  insItem.run(lTripId, coupleId, 'Termo y yerba', 0, '1', 1, u1.id, null);
  insItem.run(lTripId, coupleId, 'Cargador portátil', 25000, '1', 0, u2.id, null);
  insItem.run(lTripId, coupleId, 'Protector solar', 13500, '1', 0, u2.id, pSolarId);

  // 4. Calendario y Notificaciones
  const insEvent = db.prepare(
    `INSERT INTO calendar_events (couple_id, title, description, start_datetime, end_datetime, remind_offset_value, remind_offset_unit, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insEvent.run(coupleId, 'Noche de sushi y peli', 'En casa sin celulares', `${getOffsetDate(todayIso, 2)}T21:00`, `${getOffsetDate(todayIso, 2)}T23:30`, 60, 'minutes', u1.id);
  insEvent.run(coupleId, 'Escapada a las sierras', 'Salimos temprano con mate y cámara', `${getOffsetDate(todayIso, 7)}T08:30`, `${getOffsetDate(todayIso, 9)}T19:00`, 1, 'days', u2.id);
  insEvent.run(coupleId, 'Control anual odontología', 'Recordatorio compartido', `${getOffsetDate(todayIso, 12)}T10:30`, '', 2, 'hours', u1.id);

  const insNotif = db.prepare(
    'INSERT INTO notifications (couple_id, target_user_id, title, body, type, read) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insNotif.run(coupleId, null, '¡Modo Demo Activo!', 'Bienvenidos a Hifa Parejas. Exploren economía, citas con IA, ruleta y recuerdos.', 'couple', 0);
  insNotif.run(coupleId, u2.id, 'Antojo sugerido', 'Pareja 1 te sugirió: "Tarde de café de especialidad y medialunas".', 'craving', 0);
  insNotif.run(coupleId, u1.id, 'Nota nueva', 'Pareja 2 te dejó una notita con dibujo.', 'notita', 0);

  // 5. Notitas en vivo y Notas compartidas
  const insNotita = db.prepare(
    'INSERT INTO notitas (couple_id, author_user_id, text_content, drawing_data_url) VALUES (?, ?, ?, ?)'
  );
  insNotita.run(coupleId, u1.id, '¡Hoy cocino yo a la noche! Te quiero ❤️', '');
  insNotita.run(coupleId, u2.id, '¡No olvides el paraguas hoy!', createSampleDrawingSvgDataUrl());

  const insNote = db.prepare(
    'INSERT INTO shared_notes (couple_id, author_user_id, title, content, photo_url) VALUES (?, ?, ?, ?, ?)'
  );
  insNote.run(coupleId, u1.id, 'Lista de pelis pendientes', '1. Dune Parte 2\n2. Past Lives\n3. El Niño y la Garza', '');
  insNote.run(coupleId, u2.id, 'Recuerdo de nuestro último viaje', 'El atardecer desde el mirador estuvo increíble. Volvamos en otoño.', '/assets/hifa-logo.jpg');

  // 6. Pregunta del Día (asegurar pregunta + respuesta de ayer para racha viva)
  let qCount = db.prepare('SELECT COUNT(*) as c FROM daily_questions').get().c;
  if (qCount === 0) {
    db.prepare('INSERT INTO daily_questions (question_text) VALUES (?)').run('¿Cuál es tu recuerdo favorito de nosotros hasta ahora?');
  }
  const questions = db.prepare('SELECT * FROM daily_questions ORDER BY id ASC').all();
  const ySeed = Number(yesterdayIso.replace(/-/g, '')) || 1;
  const yQuestion = questions[ySeed % questions.length];
  const insAns = db.prepare(
    'INSERT INTO daily_answers (couple_id, question_id, date_str, user_id, answer_text) VALUES (?, ?, ?, ?, ?)'
  );
  insAns.run(coupleId, yQuestion.id, yesterdayIso, u1.id, 'Nuestro primer viaje espontáneo escuchando música en la ruta.');
  insAns.run(coupleId, yQuestion.id, yesterdayIso, u2.id, 'Cuando nos quedamos horas charlando bajo la lluvia.');

  // 7. Antojos
  const insCraving = db.prepare(
    'INSERT INTO cravings (couple_id, owner_user_id, suggested_by_user_id, status, title, url, price, photo_url, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insCraving.run(coupleId, u1.id, null, 'active', 'Auriculares inalámbricos', '', 68000, '', 'Para entrenar y viajar');
  insCraving.run(coupleId, u2.id, null, 'active', 'Ramo de peonías frescas', '', 18000, '', 'Para poner en el living');
  insCraving.run(coupleId, u2.id, u1.id, 'suggested', 'Tarde de café de especialidad y medialunas', '', 15000, '', '¿Vamos este sábado a la tarde?');

  // 8. Metas (Monetaria, Hábito, Tiempo + Finalizada)
  const insGoal = db.prepare(
    `INSERT INTO goals (couple_id, created_by, title, description, goal_type, target_value, current_value, frequency, last_checkin_date, target_date, finished)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insGoal.run(coupleId, u1.id, 'Fondo Viaje a Bariloche', 'Ahorro compartido para pasajes y cabaña', 'monetary', 1000000, 650000, 'mensual', yesterdayIso, getOffsetDate(todayIso, 90), 0);
  insGoal.run(coupleId, u2.id, 'Noches sin pantallas', 'Cenar y conversar sin celulares', 'habit', 12, 8, 'semanal', yesterdayIso, '', 0);
  insGoal.run(coupleId, u1.id, '30 días de caminata juntos', 'Salir a caminar 30 minutos al día', 'time', 30, 19, 'diaria', yesterdayIso, getOffsetDate(todayIso, 11), 0);
  insGoal.run(coupleId, u2.id, 'Comprar cafetera espresso', 'Meta cumplida entre los dos', 'monetary', 240000, 240000, 'unica', yesterdayIso, '', 1);

  // 9. Cápsula del Tiempo (1 abierta + 1 sellada a futuro)
  const insCap = db.prepare(
    'INSERT INTO time_capsules (couple_id, author_user_id, title, body, photo_url, unlock_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insCap.run(
    coupleId,
    u1.id,
    'Nuestro primer año juntos',
    'Si estamos leyendo esto, ya superamos nuestro primer año creciendo lado a lado. Gracias por cada mate y cada aventura.',
    '/assets/hifa-logo.jpg',
    `${getOffsetDate(todayIso, -30)}T12:00`
  );
  insCap.run(
    coupleId,
    u2.id,
    'Para nuestro próximo aniversario',
    'Promesa secreta sellada hasta el próximo aniversario.',
    '',
    `${getOffsetDate(todayIso, 180)}T20:00`
  );

  // 10. Cuadernos Markdown
  const insNb = db.prepare('INSERT INTO notebooks (couple_id, title, icon, created_by) VALUES (?, ?, ?, ?)');
  const nb1Id = Number(insNb.run(coupleId, 'Diario de Viajes y Escapadas', '✈️', u1.id).lastInsertRowid);
  const nb2Id = Number(insNb.run(coupleId, 'Recetas Caseras Favoritas', '🍝', u2.id).lastInsertRowid);
  const insPage = db.prepare(
    'INSERT INTO notebook_pages (notebook_id, couple_id, title, markdown_content) VALUES (?, ?, ?, ?)'
  );
  insPage.run(
    nb1Id,
    coupleId,
    'Destinos soñados',
    '# Lugares para conocer juntos\n\n- [x] Primer paseo de fin de semana\n- [ ] Bariloche en invierno\n- [ ] Ruta del vino en Mendoza\n\n> Guardar aquí hospedajes, rutas y presupuestos.'
  );
  insPage.run(
    nb1Id,
    coupleId,
    'Checklist de valija',
    '# Antes de salir\n\n- [x] Documentos y tarjetas\n- [x] Cargadores y adaptador\n- [ ] Termo y mate'
  );
  insPage.run(
    nb2Id,
    coupleId,
    'Pizzas caseras del viernes',
    '# Masa casera en 24hs\n\n- 500g harina 000\n- 325ml agua tibia\n- 10g sal\n- 3g levadura\n\n**Tip:** Horno al máximo con piedra precalentada.'
  );

  // 11. Ruletas personalizadas
  const insRoul = db.prepare('INSERT INTO roulettes (couple_id, name, options_json) VALUES (?, ?, ?)');
  insRoul.run(coupleId, '🍕 ¿Qué cenamos hoy?', JSON.stringify(['Pizza casera', 'Sushi', 'Hamburguesas', 'Tacos', 'Pastas', 'Empanadas']));
  insRoul.run(coupleId, '🍽️ ¿Quién lava los platos?', JSON.stringify(['Pareja 1', 'Pareja 2', 'Los dos juntos', 'Mitad y mitad']));
  insRoul.run(coupleId, '🎬 ¿Qué vemos esta noche?', JSON.stringify(['Comedia romántica', 'Ciencia ficción', 'Serie de misterio', 'Anime / Ghibli', 'Documental']));

  // 12. Planes y Citas (Semanal + IA + Journaling completado)
  const insPlan = db.prepare(
    `INSERT INTO weekly_plans (
      couple_id, title, category, weather, source, selected_for_week, proposed_by,
      description, location, planned_by, planned_date, status, rating, journal_text, mood, media_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insPlan.run(
    coupleId,
    'Picnic al atardecer con mate y fotos',
    'Aire libre',
    'Soleado / Templado',
    'user',
    1,
    u1.id,
    'Llevar manta, cosas ricas y cámara para ver el atardecer.',
    'Parque del Mirador',
    'Pareja 1',
    getOffsetDate(todayIso, 2),
    'pending',
    0,
    '',
    'Ilusionados',
    '[]'
  );
  insPlan.run(
    coupleId,
    'Maratón de Studio Ghibli con pizzas caseras',
    'En casa',
    'Frío / Lluvia',
    'ai',
    0,
    u2.id,
    'Propuesta generada según sus gustos compartidos.',
    'Casa',
    'SpiderIA',
    getOffsetDate(todayIso, 4),
    'pending',
    0,
    '',
    'Relajados',
    '[]'
  );
  insPlan.run(
    coupleId,
    'Cena italiana a la luz de las velas',
    'Gastronomía',
    'Cualquiera',
    'user',
    0,
    u2.id,
    'Pasta casera y tiramisú de postre.',
    'Trattoria del Centro',
    'Pareja 2',
    getOffsetDate(todayIso, -6),
    'completed',
    5,
    '¡Increíble noche! Probamos sorrentinos caseros y brindamos por nuestras metas del año.',
    'Enamorados ❤️',
    JSON.stringify([{ url: '/assets/hifa-logo.jpg', type: 'image', name: 'recuerdo-cena.jpg' }])
  );

  // 13. Logs del Ciclo Menstrual coherentes con los últimos 4 ciclos
  const insCycle = db.prepare(
    `INSERT INTO menstrual_logs (couple_id, date, contraceptive, intimacy, flow, is_period_start, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insCycle.run(coupleId, lastPeriodStart, 'tomado', 0, 'moderado', 1, 'Inicio de ciclo');
  insCycle.run(coupleId, getOffsetDate(lastPeriodStart, 1), 'tomado', 0, 'abundante', 0, 'Día 2');
  insCycle.run(coupleId, getOffsetDate(lastPeriodStart, 2), 'tomado', 0, 'moderado', 0, 'Día 3');
  insCycle.run(coupleId, getOffsetDate(lastPeriodStart, 3), 'tomado', 0, 'ligero', 0, 'Día 4');
  insCycle.run(coupleId, getOffsetDate(lastPeriodStart, 7), 'tomado', 1, 'ninguno', 0, 'Todo normal');
  insCycle.run(coupleId, yesterdayIso, 'tomado', 1, 'ninguno', 0, 'Pastilla tomada a horario');

  return {
    coupleId,
    users: [
      { id: u1.id, email: u1.email, first_name: u1.first_name, last_name: u1.last_name },
      { id: u2.id, email: u2.email, first_name: u2.first_name, last_name: u2.last_name }
    ],
    password
  };
}

module.exports = {
  DEMO_EMAIL_1,
  DEMO_EMAIL_2,
  seedDemoCouple
};
