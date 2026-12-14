/**
 * Iconografía SVG artística y minimalista para cada una de las 20 posturas del Kamasutra.
 * Representa dos siluetas geométricas en línea continua estilizada diferenciadas por trazo
 * y acentuadas según la rareza de la carta.
 */

const RARITY_PALETTE = {
  common: { primary: '#94a3b8', secondary: '#cbd5e1', glow: 'rgba(148, 163, 184, 0.16)' },
  rare: { primary: '#38bdf8', secondary: '#7dd3fc', glow: 'rgba(56, 189, 248, 0.2)' },
  epic: { primary: '#a855f7', secondary: '#d8b4fe', glow: 'rgba(168, 85, 247, 0.24)' },
  legendary: { primary: '#f59e0b', secondary: '#fde68a', glow: 'rgba(245, 158, 11, 0.28)' }
};

// Cada entrada dibuja las 2 figuras sobre un canvas SVG 220x150 (base y = 128)
const POSE_SHAPES = {
  // 1. El Misionero Clásico
  misionero_clasico: (p1, p2) => `
    <line x1="26" y1="126" x2="194" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="52" cy="112" r="10" fill="${p1}"/>
    <path d="M64 118 L128 118 L174 108 L184 118" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="62" cy="84" r="10" fill="${p2}"/>
    <path d="M68 94 L126 104 L168 112 M84 96 L72 116" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 2. Presión Frontal (boca abajo alineados)
  presion_frontal: (p1, p2) => `
    <line x1="24" y1="126" x2="196" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="114" r="9.5" fill="${p1}"/>
    <path d="M60 116 L178 118" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round"/>
    <circle cx="56" cy="96" r="9.5" fill="${p2}"/>
    <path d="M68 100 L172 108" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round"/>
  `,

  // 3. La Cuchara (costado en misma dirección)
  cuchara: (p1, p2) => `
    <line x1="26" y1="126" x2="194" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="66" cy="86" r="10" fill="${p1}"/>
    <path d="M68 98 C72 112 96 116 122 112 L162 118 L178 106" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="88" cy="76" r="10" fill="${p2}"/>
    <path d="M90 88 C94 104 116 110 140 106 L174 114" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 4. Figura Reclinada (Loto Perezoso)
  figura_reclinada: (p1, p2) => `
    <line x1="24" y1="126" x2="196" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="108" r="10" fill="${p1}"/>
    <path d="M60 114 L124 114 L178 118 M124 114 L138 92 L156 108" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="152" cy="78" r="10" fill="${p2}"/>
    <path d="M148 90 L122 106 L166 112" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 5. Unión de la Rama (pierna arriba)
  union_rama: (p1, p2) => `
    <line x1="26" y1="126" x2="194" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="62" cy="90" r="10" fill="${p1}"/>
    <path d="M66 102 L116 112 L176 116" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round"/>
    <circle cx="94" cy="78" r="10" fill="${p2}"/>
    <path d="M98 90 L132 106 L180 114 M132 106 L112 78 L90 92" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 6. La Silla Apasionada
  silla_apasionada: (p1, p2) => `
    <path d="M58 64 L58 126 M58 102 L110 102 L110 126" fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="80" cy="48" r="10" fill="${p1}"/>
    <path d="M78 60 L78 96 L112 96 L118 124 M78 72 L106 78" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="118" cy="44" r="10" fill="${p2}"/>
    <path d="M118 56 L110 92 L82 98 M116 66 L90 62" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 7. La Flauta Sentada
  flauta_sentada: (p1, p2) => `
    <path d="M30 104 L126 104 L126 128" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="4" stroke-linecap="round"/>
    <circle cx="68" cy="52" r="10" fill="${p1}"/>
    <path d="M72 64 L80 96 L146 98 L178 118" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="122" cy="48" r="10" fill="${p2}"/>
    <path d="M118 60 L102 92 L84 96" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 8. Congreso de la Vaca (tijera enfrentada)
  congreso_vaca: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="46" cy="96" r="9.5" fill="${p1}"/>
    <path d="M56 102 L104 110 L158 96" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="172" cy="84" r="9.5" fill="${p2}"/>
    <path d="M162 90 L114 108 L64 118" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 9. El Cisne (piernas al hombro)
  cisne_elevado: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="112" r="10" fill="${p2}"/>
    <path d="M60 116 L116 116 L142 66 L154 78" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="152" cy="54" r="10" fill="${p1}"/>
    <path d="M148 66 L130 108 L158 122" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 10. La Cascada (borde de cama)
  la_cascada: (p1, p2) => `
    <path d="M24 94 L120 94 L120 128" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="4" stroke-linecap="round"/>
    <circle cx="52" cy="78" r="10" fill="${p2}"/>
    <path d="M64 84 L116 86 L138 66" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="154" cy="40" r="10" fill="${p1}"/>
    <path d="M150 52 L134 86 L146 126" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 11. El Cangrejo
  el_cangrejo: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="112" r="10" fill="${p2}"/>
    <path d="M60 112 L108 92 L126 122 M108 92 L82 68" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="158" cy="56" r="10" fill="${p1}"/>
    <path d="M150 68 L122 92 L152 122" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 12. La V Abierta
  la_v_abierta: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="112" r="10" fill="${p2}"/>
    <path d="M60 114 L114 114 L138 42 M114 114 L156 56" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="164" cy="50" r="10" fill="${p1}"/>
    <path d="M156 62 L132 106 L166 122" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 13. El Árbol (de pie)
  el_arbol: (p1, p2) => `
    <line x1="42" y1="20" x2="42" y2="128" stroke="currentColor" stroke-opacity="0.28" stroke-width="4" stroke-linecap="round"/>
    <line x1="30" y1="128" x2="184" y2="128" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="72" cy="40" r="10" fill="${p2}"/>
    <path d="M70 52 L66 86 L104 82 M66 86 L82 96" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="114" cy="36" r="10" fill="${p1}"/>
    <path d="M112 48 L108 88 L112 126 M108 62 L76 74" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 14. El Puente Suspendido
  puente_suspendido: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="46" cy="110" r="10" fill="${p2}"/>
    <path d="M56 108 C78 86 100 84 116 90 L134 122" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="162" cy="46" r="10" fill="${p1}"/>
    <path d="M154 58 L130 92 L162 122 M148 70 L114 88" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 15. El Arado (Halasana)
  el_arado: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="52" cy="112" r="10" fill="${p2}"/>
    <path d="M62 114 L112 104 L92 66 L54 74" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="152" cy="54" r="10" fill="${p1}"/>
    <path d="M146 66 L122 104 L156 122" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 16. La Mariposa
  la_mariposa: (p1, p2) => `
    <path d="M22 96 L112 96 L112 128" fill="none" stroke="currentColor" stroke-opacity="0.3" stroke-width="4" stroke-linecap="round"/>
    <circle cx="48" cy="80" r="10" fill="${p2}"/>
    <path d="M60 86 L108 88 C122 72 134 74 134 94" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="156" cy="42" r="10" fill="${p1}"/>
    <path d="M150 54 L132 90 L146 126" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 17. La Tigresa (cuatro puntos)
  la_tigresa: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="56" cy="76" r="10" fill="${p2}"/>
    <path d="M62 88 L64 122 M62 88 C82 94 102 88 118 82 L120 122" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="148" cy="46" r="10" fill="${p1}"/>
    <path d="M142 58 L124 88 L156 122 M138 72 L114 82" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 18. La Amazona (Cowgirl / encima)
  la_amazona: (p1, p2) => `
    <line x1="22" y1="126" x2="198" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="48" cy="112" r="10" fill="${p1}"/>
    <path d="M60 116 L178 116" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round"/>
    <circle cx="112" cy="42" r="10" fill="${p2}"/>
    <path d="M112 54 L112 94 L92 114 M112 94 L134 114 M112 68 L136 82" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 19. El Loto Sagrado (Padmasana)
  loto_sagrado: (p1, p2) => `
    <line x1="30" y1="126" x2="190" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="88" cy="44" r="10" fill="${p1}"/>
    <path d="M88 56 L86 102 L124 116 M86 102 L58 118" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="128" cy="42" r="10" fill="${p2}"/>
    <path d="M126 54 L116 96 L84 106 M122 66 L94 64" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `,

  // 20. Yab Yum (abrazo tántrico supremo + aura corazón)
  yab_yum: (p1, p2) => `
    <path d="M110 28 C104 20 92 22 92 31 C92 40 110 49 110 49 C110 49 128 40 128 31 C128 22 116 20 110 28 Z" fill="${p2}" opacity="0.28"/>
    <line x1="30" y1="126" x2="190" y2="126" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" stroke-linecap="round"/>
    <circle cx="92" cy="48" r="10" fill="${p1}"/>
    <path d="M92 60 L92 104 L126 116 M92 104 L62 118 M92 70 L122 72" fill="none" stroke="${p1}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="126" cy="48" r="10" fill="${p2}"/>
    <path d="M124 60 L118 98 L88 106 M122 70 L94 68" fill="none" stroke="${p2}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  `
};

export function renderPoseSvg(poseKey, rarity = 'common') {
  const pal = RARITY_PALETTE[rarity] || RARITY_PALETTE.common;
  const drawFn = POSE_SHAPES[poseKey] || POSE_SHAPES.misionero_clasico;
  return `
    <svg class="pose-illustration-svg" viewBox="0 0 220 150" role="img" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="pose-aura-${poseKey}-${rarity}" cx="50%" cy="52%" r="50%">
          <stop offset="0%" stop-color="${pal.glow}" />
          <stop offset="100%" stop-color="transparent" />
        </radialGradient>
      </defs>
      <ellipse cx="110" cy="84" rx="88" ry="54" fill="url(#pose-aura-${poseKey}-${rarity})" />
      ${drawFn(pal.primary, pal.secondary)}
    </svg>
  `;
}
