const crypto = require('node:crypto');
const { safeJson } = require('./helpers');

const RARITY_META = {
  common: { key: 'common', label: 'Común', order: 1, color: '#94a3b8' },
  rare: { key: 'rare', label: 'Raro', order: 2, color: '#38bdf8' },
  epic: { key: 'epic', label: 'Épico', order: 3, color: '#a855f7' },
  legendary: { key: 'legendary', label: 'Legendario', order: 4, color: '#f59e0b' }
};

/**
 * 20 posturas del Kamasutra ordenadas por popularidad, placer, conexión e intensidad
 * en 4 niveles de rareza (Común -> Raro -> Épico -> Legendario).
 */
const KAMASUTRA_POSES = [
  // ==================== COMÚN (★ 7.0 – 7.5) ====================
  {
    key: 'misionero_clasico',
    name: 'El Misionero Clásico',
    sanskritName: 'Prasrita',
    rarity: 'common',
    rating: 7.2,
    durationMin: 5,
    durationMax: 10,
    durationMinutes: 8,
    durationLabel: '5 – 10 min',
    difficulty: 'Básica',
    vibe: 'Cercanía y contacto visual',
    summary: 'Postura fundamental cara a cara ideal para comenzar despacio con besos y abrazos.',
    instructions:
      'Quien recibe se recuesta boca arriba con las piernas ligeramente abiertas y flexionadas. La pareja se apoya encima regulando su peso con los antebrazos. Consejo: sumar una almohada bajo la cadera eleva el ángulo y potencia el contacto.'
  },
  {
    key: 'presion_frontal',
    name: 'Presión Frontal',
    sanskritName: 'Prone / Cara Abajo',
    rarity: 'common',
    rating: 7.1,
    durationMin: 4,
    durationMax: 8,
    durationMinutes: 6,
    durationLabel: '4 – 8 min',
    difficulty: 'Básica',
    vibe: 'Fricción envolvente',
    summary: 'Ambos recostados boca abajo con movimientos lentos y contacto cuerpo a cuerpo.',
    instructions:
      'Quien recibe se recuesta boca abajo con las piernas juntas o suavemente entreabiertas y un cojín delgado bajo la pelvis. La pareja se posiciona encima alineando caderas para priorizar una fricción cálida, profunda y constante.'
  },
  {
    key: 'cuchara',
    name: 'La Cuchara',
    sanskritName: 'Side-by-Side',
    rarity: 'common',
    rating: 7.4,
    durationMin: 8,
    durationMax: 15,
    durationMinutes: 12,
    durationLabel: '8 – 15 min',
    difficulty: 'Básica',
    vibe: 'Tierna y sin esfuerzo',
    summary: 'Ambos de costado en la misma dirección; perfecta para ritmo pausado y caricias.',
    instructions:
      'Ambos se recuestan de lado mirando hacia el mismo sentido. Quien va delante flexiona levemente la pierna superior para facilitar la entrada desde atrás, dejando las manos libres para abrazar y acariciar sin cansancio.'
  },
  {
    key: 'figura_reclinada',
    name: 'La Figura Reclinada',
    sanskritName: 'Loto Perezoso',
    rarity: 'common',
    rating: 7.5,
    durationMin: 6,
    durationMax: 12,
    durationMinutes: 9,
    durationLabel: '6 – 12 min',
    difficulty: 'Básica',
    vibe: 'Relajada y cara a cara',
    summary: 'Ángulo lateral suave con pierna apoyada sobre la cadera para mantener contacto visual.',
    instructions:
      'Una persona se recuesta casi de espaldas con una pierna extendida y la otra apoyada sobre la cadera de su pareja, quien se inclina en diagonal de costado. Combina la relajación de estar recostados con miradas y besos cómodos.'
  },
  {
    key: 'union_rama',
    name: 'La Unión de la Rama',
    sanskritName: 'Cuchara Extendida',
    rarity: 'common',
    rating: 7.5,
    durationMin: 6,
    durationMax: 12,
    durationMinutes: 10,
    durationLabel: '6 – 12 min',
    difficulty: 'Básica',
    vibe: 'Contacto pélvico preciso',
    summary: 'Variación lateral con la pierna inferior extendida y la superior elevada hacia el pecho.',
    instructions:
      'Recostados de costado, quien recibe estira por completo su pierna inferior y recoge la pierna superior flexionada. Este pequeño cambio abre el ángulo pélvico y permite mayor profundidad conservando la suavidad lateral.'
  },

  // ==================== RARO (★ 8.0 – 8.4) ====================
  {
    key: 'silla_apasionada',
    name: 'La Silla Apasionada',
    sanskritName: 'Asana Sentada',
    rarity: 'rare',
    rating: 8.0,
    durationMin: 5,
    durationMax: 10,
    durationMinutes: 8,
    durationLabel: '5 – 10 min',
    difficulty: 'Intermedia',
    vibe: 'Íntima y envolvente',
    summary: 'Sentados frente a frente con brazos rodeando el cuello y movimientos rítmicos.',
    instructions:
      'Quien da se sienta en una silla firme o en el borde de la cama con la espalda apoyada. Su pareja se sienta encima de frente rodeando su cintura con las piernas y equilibrando el ritmo con manos en hombros o cadera.'
  },
  {
    key: 'flauta_sentada',
    name: 'La Flauta Sentada',
    sanskritName: 'Seated Flute',
    rarity: 'rare',
    rating: 8.1,
    durationMin: 6,
    durationMax: 10,
    durationMinutes: 8,
    durationLabel: '6 – 10 min',
    difficulty: 'Intermedia',
    vibe: 'Control de ángulo',
    summary: 'Sentados en el borde con piernas extendidas para variar la profundidad con cada inclinación.',
    instructions:
      'Quien se sienta en el borde mantiene las piernas ligeramente extendidas hacia adelante mientras su pareja se acomoda encima orientando el torso hacia atrás o hacia el pecho para variar la presión y la estimulación.'
  },
  {
    key: 'congreso_vaca',
    name: 'El Congreso de la Vaca',
    sanskritName: 'Dhenuka / Tantra Lateral',
    rarity: 'rare',
    rating: 8.2,
    durationMin: 7,
    durationMax: 12,
    durationMinutes: 10,
    durationLabel: '7 – 12 min',
    difficulty: 'Intermedia',
    vibe: 'Ritmo lento y sensual',
    summary: 'Enfrentados de costado con piernas entrelazadas para un vaivén cercano y sin apuro.',
    instructions:
      'Ambos se recuestan de lado mirándose de frente con las piernas entrelazadas en tijera. Al repartir el peso sobre el colchón, permite sesiones largas llenas de susurros, caricias en la espalda y movimiento sincronizado.'
  },
  {
    key: 'cisne_elevado',
    name: 'El Cisne',
    sanskritName: 'Hamsa / Piernas al Hombro',
    rarity: 'rare',
    rating: 8.3,
    durationMin: 5,
    durationMax: 10,
    durationMinutes: 7,
    durationLabel: '5 – 10 min',
    difficulty: 'Intermedia',
    vibe: 'Profundidad ascendente',
    summary: 'Boca arriba elevando pantorrillas sobre los hombros o cadera para un ángulo intenso.',
    instructions:
      'Quien recibe se acuesta boca arriba y apoya sus piernas juntas o abiertas sobre los hombros de la pareja arrodillada frente a ella. Estrechamiento natural y contacto directo sin perder las miradas.'
  },
  {
    key: 'la_cascada',
    name: 'La Cascada',
    sanskritName: 'Borde de Cama',
    rarity: 'rare',
    rating: 8.4,
    durationMin: 5,
    durationMax: 8,
    durationMinutes: 7,
    durationLabel: '5 – 8 min',
    difficulty: 'Intermedia',
    vibe: 'Dinámica y estimulante',
    summary: 'Cadera en el borde de la cama con pierna apoyada y ángulo profundo ascendente.',
    instructions:
      'Quien recibe se sitúa al borde de la cama apoyando hombros y espalda mientras la pareja permanece de pie entre sus piernas sosteniendo la cintura o los muslos. Excelente comodidad para variar la altura usando almohadones.'
  },

  // ==================== ÉPICO (★ 8.5 – 8.9) ====================
  {
    key: 'el_cangrejo',
    name: 'El Cangrejo',
    sanskritName: 'Karkata',
    rarity: 'epic',
    rating: 8.5,
    durationMin: 5,
    durationMax: 9,
    durationMinutes: 7,
    durationLabel: '5 – 9 min',
    difficulty: 'Intermedia',
    vibe: 'Ángulo de alta sensibilidad',
    summary: 'Pelvis elevada con rodillas flexionadas hacia el pecho cambiando el punto de contacto interno.',
    instructions:
      'Quien recibe se recuesta boca arriba con pies apoyados y eleva la pelvis (pudiendo ayudarse con un cojín firme). La pareja se arrodilla o acuclilla entre sus piernas inclinándose levemente para lograr un ángulo único.'
  },
  {
    key: 'la_v_abierta',
    name: 'La V Abierta',
    sanskritName: 'The Split',
    rarity: 'epic',
    rating: 8.6,
    durationMin: 5,
    durationMax: 10,
    durationMinutes: 8,
    durationLabel: '5 – 10 min',
    difficulty: 'Avanzada',
    vibe: 'Estética y penetración profunda',
    summary: 'Piernas extendidas hacia arriba en V apoyadas sobre el pecho y hombros de tu pareja.',
    instructions:
      'Quien recibe eleva sus piernas abiertas en forma de V mientras su pareja se acerca de rodillas sosteniendo la parte posterior de las rodillas o tobillos. Permite máxima profundidad junto a un estímulo visual muy potente.'
  },
  {
    key: 'el_arbol',
    name: 'El Árbol',
    sanskritName: 'Vriksha / De Pie',
    rarity: 'epic',
    rating: 8.7,
    durationMin: 4,
    durationMax: 7,
    durationMinutes: 5,
    durationLabel: '4 – 7 min',
    difficulty: 'Avanzada',
    vibe: 'Espontánea y con adrenalina',
    summary: 'De pie con piernas rodeando la cintura y respaldo en una pared para mayor estabilidad.',
    instructions:
      'Ideal para encuentros espontáneos fuera de la cama: una persona sostiene por debajo de los muslos mientras la otra rodea su cintura con las piernas y apoya la espalda en una pared firme para ganar seguridad y empuje.'
  },
  {
    key: 'puente_suspendido',
    name: 'El Puente Suspendido',
    sanskritName: 'Setubandha',
    rarity: 'epic',
    rating: 8.8,
    durationMin: 4,
    durationMax: 8,
    durationMinutes: 6,
    durationLabel: '4 – 8 min',
    difficulty: 'Avanzada',
    vibe: 'Tensión intensa y vibrante',
    summary: 'Espalda arqueada elevando la cadera en puente mientras la pareja guía desde arriba.',
    instructions:
      'Quien recibe apoya plantas de los pies y hombros elevando el puente pélvico (o descansando levemente la cadera en los muslos de su pareja). Concentra toda la atención en el arco y permite cambiar el ángulo al instante.'
  },
  {
    key: 'el_arado',
    name: 'El Arado',
    sanskritName: 'Indented Navel / Halasana',
    rarity: 'epic',
    rating: 8.9,
    durationMin: 3,
    durationMax: 6,
    durationMinutes: 5,
    durationLabel: '3 – 6 min',
    difficulty: 'Experta',
    vibe: 'Máxima profundidad',
    summary: 'Postura clásica avanzada con piernas elevadas hacia el torso para contacto máximo.',
    instructions:
      'Inspirada en la postura de yoga homónima: quien recibe lleva las rodillas hacia su pecho o inclina las piernas por encima mientras la pareja se posiciona desde arriba con control suave y progresivo según la flexibilidad.'
  },

  // ==================== LEGENDARIO (★ 9.0 – 9.8) ====================
  {
    key: 'la_mariposa',
    name: 'La Mariposa',
    sanskritName: 'Baddha Konasana',
    rarity: 'legendary',
    rating: 9.1,
    durationMin: 6,
    durationMax: 12,
    durationMinutes: 9,
    durationLabel: '6 – 12 min',
    difficulty: 'Básica',
    vibe: 'Favorita por comodidad y ángulo',
    summary: 'Cadera en el borde dejando abrir las rodillas como alas de mariposa con mínimo esfuerzo.',
    instructions:
      'Recostada al borde de la cama con una almohada bajo la zona lumbar y las rodillas abiertas suavemente a los costados, permite a la pareja entrar de pie o de rodillas logrando un ángulo profundo y estimulación directa sin fatiga.'
  },
  {
    key: 'la_tigresa',
    name: 'La Tigresa',
    sanskritName: 'Vyaghra',
    rarity: 'legendary',
    rating: 9.3,
    durationMin: 5,
    durationMax: 10,
    durationMinutes: 8,
    durationLabel: '5 – 10 min',
    difficulty: 'Intermedia',
    vibe: 'Pasión instintiva y profunda',
    summary: 'Apoyo en cuatro puntos arqueando levemente la espalda para un ritmo dinámico e intenso.',
    instructions:
      'Quien recibe se coloca sobre manos y rodillas (o antebrazos para bajar la tensión lumbar) arqueando la cintura con suavidad, mientras la pareja se arrodilla detrás sosteniendo las caderas y dejando manos libres para caricias.'
  },
  {
    key: 'la_amazona',
    name: 'La Amazona',
    sanskritName: 'Andrómaca / Purushayita',
    rarity: 'legendary',
    rating: 9.5,
    durationMin: 7,
    durationMax: 15,
    durationMinutes: 11,
    durationLabel: '7 – 15 min',
    difficulty: 'Básica',
    vibe: 'Control absoluto del ritmo',
    summary: 'Una de las mejor valoradas: control total de velocidad, profundidad, inclinación y estímulo.',
    instructions:
      'Quien recibe se sitúa arriba a horcajadas sobre su pareja recostada boca arriba. Permite alternar movimientos circulares y verticales, inclinarse hacia adelante para besarse o arquear hacia atrás logrando estimulación directa del clítoris.'
  },
  {
    key: 'loto_sagrado',
    name: 'El Loto Sagrado',
    sanskritName: 'Padmasana',
    rarity: 'legendary',
    rating: 9.6,
    durationMin: 10,
    durationMax: 18,
    durationMinutes: 14,
    durationLabel: '10 – 18 min',
    difficulty: 'Intermedia',
    vibe: 'Conexión profunda y respiración',
    summary: 'Fusión corporal total sentados cara a cara con piernas entrelazadas alrededor de la cintura.',
    instructions:
      'Uno se sienta con piernas cruzadas en posición de loto y el otro se sienta frente a frente sobre su regazo rodeando su cintura con las piernas. Sin movimientos bruscos, el vaivén rítmico maximiza los besos, abrazos y el placer sostenido.'
  },
  {
    key: 'yab_yum',
    name: 'Yab Yum',
    sanskritName: 'El Abrazo Tántrico',
    rarity: 'legendary',
    rating: 9.8,
    durationMin: 10,
    durationMax: 20,
    durationMinutes: 15,
    durationLabel: '10 – 20 min',
    difficulty: 'Intermedia',
    vibe: 'Joya tántrica suprema',
    summary: 'La cumbre del Kamasutra y Tantra: respiración sincronizada, contacto visual y placer sin prisa.',
    instructions:
      'Sentados uno sobre el otro con la columna alineada (pueden usar un cojín debajo para elevar la cadera), apoyen la frente suavemente o mantengan la mirada fija respirando al mismo compás mientras realizan balanceos lentos y profundos.'
  }
];

const POSE_BY_KEY = new Map(KAMASUTRA_POSES.map(p => [p.key, p]));

const DICE_RARITY_WEIGHTS_1D = {
  1: { common: 70, rare: 25, epic: 4, legendary: 1 },
  2: { common: 50, rare: 35, epic: 12, legendary: 3 },
  3: { common: 32, rare: 40, epic: 21, legendary: 7 },
  4: { common: 18, rare: 37, epic: 32, legendary: 13 },
  5: { common: 8, rare: 27, epic: 40, legendary: 25 },
  6: { common: 3, rare: 15, epic: 37, legendary: 45 }
};

const DICE_RARITY_WEIGHTS_2D = {
  2: { common: 78, rare: 19, epic: 2, legendary: 1 },
  3: { common: 66, rare: 27, epic: 6, legendary: 1 },
  4: { common: 55, rare: 32, epic: 10, legendary: 3 },
  5: { common: 44, rare: 36, epic: 15, legendary: 5 },
  6: { common: 34, rare: 38, epic: 20, legendary: 8 },
  7: { common: 25, rare: 38, epic: 26, legendary: 11 },
  8: { common: 17, rare: 33, epic: 33, legendary: 17 },
  9: { common: 11, rare: 26, epic: 38, legendary: 25 },
  10: { common: 6, rare: 18, epic: 40, legendary: 36 },
  11: { common: 3, rare: 12, epic: 37, legendary: 48 },
  12: { common: 1, rare: 7, epic: 32, legendary: 60 }
};

function pickRarityFromWeights(weights) {
  const entries = [
    ['common', Number(weights.common || 0)],
    ['rare', Number(weights.rare || 0)],
    ['epic', Number(weights.epic || 0)],
    ['legendary', Number(weights.legendary || 0)]
  ];
  const total = entries.reduce((acc, [, w]) => acc + Math.max(0, w), 0);
  if (total <= 0) return 'common';
  let cursor = crypto.randomInt(0, total);
  for (const [rarity, weight] of entries) {
    const w = Math.max(0, weight);
    if (cursor < w) return rarity;
    cursor -= w;
  }
  return 'common';
}

function rollKamasutraDice({ diceCount = 1, lastPoseKey = '' } = {}) {
  const cleanCount = Number(diceCount) === 2 ? 2 : 1;
  const diceValues = [];
  for (let i = 0; i < cleanCount; i++) {
    diceValues.push(crypto.randomInt(1, 7));
  }
  const diceValue = diceValues.reduce((acc, n) => acc + n, 0);
  const table = cleanCount === 2 ? DICE_RARITY_WEIGHTS_2D : DICE_RARITY_WEIGHTS_1D;
  const probabilities = table[diceValue] || table[cleanCount === 2 ? 7 : 3];
  const rarity = pickRarityFromWeights(probabilities);

  const pool = KAMASUTRA_POSES.filter(p => p.rarity === rarity);
  const nonRepeated = pool.filter(p => p.key !== lastPoseKey);
  const candidates = nonRepeated.length > 0 ? nonRepeated : pool;
  const pose = candidates[crypto.randomInt(0, candidates.length)] || KAMASUTRA_POSES[0];

  return {
    diceCount: cleanCount,
    diceValues,
    diceValue,
    rarity,
    probabilities,
    pose
  };
}

function hydrateGameRoll(row) {
  if (!row) return null;
  const pose = POSE_BY_KEY.get(row.pose_key) || null;
  const rawDiceValues = safeJson(row.dice_values_json, []);
  const diceCount = Number(row.dice_count) === 2 ? 2 : 1;
  const diceValues = Array.isArray(rawDiceValues) && rawDiceValues.length > 0 ? rawDiceValues.map(Number) : [Number(row.dice_value)];
  return {
    id: Number(row.id),
    coupleId: Number(row.couple_id),
    userId: Number(row.user_id),
    rolledByName: String(row.rolled_by_name || ''),
    gameType: String(row.game_type || 'kamasutra_dice'),
    diceCount,
    diceValues,
    diceValue: Number(row.dice_value),
    rarity: String(row.rarity || pose?.rarity || 'common'),
    rarityLabel: RARITY_META[row.rarity]?.label || 'Común',
    poseKey: String(row.pose_key || ''),
    poseName: String(row.pose_name || pose?.name || ''),
    durationMinutes: Number(row.duration_minutes || pose?.durationMinutes || 8),
    liked: Boolean(row.liked),
    completed: Boolean(row.completed),
    createdAt: String(row.created_at || ''),
    pose
  };
}

function buildGamesPayload(db, coupleId) {
  const rawRolls = db
    .prepare(
      `SELECT g.*, u.first_name AS rolled_by_name
       FROM game_rolls g
       LEFT JOIN users u ON u.id = g.user_id
       WHERE g.couple_id = ? AND g.game_type = 'kamasutra_dice'
       ORDER BY g.id DESC
       LIMIT 60`
    )
    .all(coupleId);

  const aggRows = db
    .prepare(
      `SELECT pose_key,
              COUNT(*) AS times_rolled,
              MAX(liked) AS is_liked,
              SUM(completed) AS completed_count,
              MAX(created_at) AS last_rolled_at
       FROM game_rolls
       WHERE couple_id = ? AND game_type = 'kamasutra_dice'
       GROUP BY pose_key`
    )
    .all(coupleId);

  const statsMap = new Map();
  for (const r of aggRows) {
    statsMap.set(r.pose_key, {
      timesRolled: Number(r.times_rolled || 0),
      isFavorite: Boolean(r.is_liked),
      completedCount: Number(r.completed_count || 0),
      lastRolledAt: String(r.last_rolled_at || '')
    });
  }

  const poses = KAMASUTRA_POSES.map(p => {
    const st = statsMap.get(p.key) || {
      timesRolled: 0,
      isFavorite: false,
      completedCount: 0,
      lastRolledAt: ''
    };
    return {
      ...p,
      rarityLabel: RARITY_META[p.rarity].label,
      rarityColor: RARITY_META[p.rarity].color,
      unlocked: st.timesRolled > 0,
      ...st
    };
  });

  const rolls = rawRolls.map(hydrateGameRoll);
  const totalCountRow = db
    .prepare("SELECT COUNT(*) AS c FROM game_rolls WHERE couple_id = ? AND game_type = 'kamasutra_dice'")
    .get(coupleId);

  const unlockedCount = poses.filter(p => p.unlocked).length;
  const completedPosesCount = poses.filter(p => p.completedCount > 0).length;
  const favoritePosesCount = poses.filter(p => p.isFavorite).length;

  return {
    rarities: Object.values(RARITY_META),
    diceTables: {
      oneDie: DICE_RARITY_WEIGHTS_1D,
      twoDice: DICE_RARITY_WEIGHTS_2D
    },
    collectionStats: {
      totalPoses: poses.length,
      unlockedCount,
      completedPosesCount,
      favoritePosesCount,
      totalRolls: Number(totalCountRow?.c || rolls.length)
    },
    poses,
    rolls
  };
}

module.exports = {
  RARITY_META,
  KAMASUTRA_POSES,
  POSE_BY_KEY,
  DICE_RARITY_WEIGHTS_1D,
  DICE_RARITY_WEIGHTS_2D,
  pickRarityFromWeights,
  rollKamasutraDice,
  hydrateGameRoll,
  buildGamesPayload
};
