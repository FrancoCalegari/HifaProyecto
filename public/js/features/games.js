import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderPoseSvg } from './games-poses.js';

let cachedGamesData = null;
let activeSubTab = 'dice'; // 'dice' | 'collection' | 'history'
let selectedDiceCount = Number(localStorage.getItem('hifa_games_dice_count') || 1) === 2 ? 2 : 1;
let diceSoundEnabled = localStorage.getItem('hifa_games_sound') !== 'false';
let isRollingDice = false;

// Estado de la última tarjeta revelada (o seleccionada para temporizador)
let currentReveal = null; // { diceCount, diceValues, diceValue, rarity, rarityLabel, probabilities, pose, roll }
let shouldAnimateReveal = false;
let justLandedRarity = '';

// Filtros de Colección
let collectionRarityFilter = 'all'; // 'all' | 'common' | 'rare' | 'epic' | 'legendary'
let collectionStatusFilter = 'all'; // 'all' | 'unlocked' | 'locked' | 'favorite'

// Estado del temporizador en curso
let timerTotalSeconds = 480;
let timerRemainingSeconds = 480;
let timerRunning = false;
let timerIntervalId = null;

function clearPoseTimerInterval() {
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
}

function stopPoseTimer() {
  clearPoseTimerInterval();
  timerRunning = false;
}

function resetTimerForPose(pose) {
  stopPoseTimer();
  const mins = Math.max(1, Number(pose?.durationMinutes || 8));
  timerTotalSeconds = mins * 60;
  timerRemainingSeconds = timerTotalSeconds;
}

function formatTimerClock(totalSec) {
  const safe = Math.max(0, Math.floor(Number(totalSec) || 0));
  const m = String(Math.floor(safe / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function playGentleChime() {
  if (!diceSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ac.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  } catch (_) {}
}

function playDiceRollSound(diceCount = 1) {
  if (!diceSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const taps = diceCount === 2 ? [0, 0.11, 0.21, 0.34, 0.46, 0.59] : [0, 0.13, 0.27, 0.43, 0.57];
    taps.forEach((offset, idx) => {
      const t = ac.currentTime + offset;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340 + (idx % 3) * 90, t);
      osc.frequency.exponentialRampToValueAtTime(110, t + 0.055);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.11, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.07);
    });
  } catch (_) {}
}

function playRarityLandSound(rarity = 'common') {
  if (!diceSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const chords = {
      common: [392.0],
      rare: [440.0, 554.37],
      epic: [493.88, 622.25, 739.99],
      legendary: [523.25, 659.25, 783.99, 1046.5]
    };
    const freqs = chords[rarity] || chords.common;
    freqs.forEach((freq, i) => {
      const t = ac.currentTime + i * 0.075;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = rarity === 'legendary' || rarity === 'epic' ? 'triangle' : 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  } catch (_) {}
}

function renderFacePipsGridHtml(faceNum = 1) {
  const activePips = {
    1: [5],
    2: [1, 9],
    3: [1, 5, 9],
    4: [1, 3, 7, 9],
    5: [1, 3, 5, 7, 9],
    6: [1, 3, 4, 6, 7, 9]
  };
  const set = new Set(activePips[faceNum] || [5]);
  let cells = '';
  for (let i = 1; i <= 9; i++) {
    cells += `<span class="pip ${set.has(i) ? 'is-on' : ''} ${faceNum === 1 && i === 5 ? 'is-ace' : ''}"></span>`;
  }
  return cells;
}

function renderDiceFaceHtml(value = 6, idx = 0) {
  const face = Math.min(6, Math.max(1, Number(value) || 1));
  return `
    <div class="dice-3d-wrap" data-die-idx="${idx}">
      <div class="dice-impact-ring" aria-hidden="true"></div>
      <div class="dice-sparkles" aria-hidden="true">
        <span class="dice-spark" style="--angle:0deg;"></span>
        <span class="dice-spark" style="--angle:30deg;"></span>
        <span class="dice-spark" style="--angle:60deg;"></span>
        <span class="dice-spark" style="--angle:90deg;"></span>
        <span class="dice-spark" style="--angle:120deg;"></span>
        <span class="dice-spark" style="--angle:150deg;"></span>
        <span class="dice-spark" style="--angle:180deg;"></span>
        <span class="dice-spark" style="--angle:210deg;"></span>
        <span class="dice-spark" style="--angle:240deg;"></span>
        <span class="dice-spark" style="--angle:270deg;"></span>
        <span class="dice-spark" style="--angle:300deg;"></span>
        <span class="dice-spark" style="--angle:330deg;"></span>
      </div>
      <div class="dice-3d-shadow" aria-hidden="true"></div>
      <div class="dice-scene">
        <div class="dice-stage-tilt">
          <div class="dice-3d" data-die-idx="${idx}" data-face="${face}" role="img" aria-label="Dado ${idx + 1} en 3D mostrando ${face}">
            <div class="dice-face face-1">${renderFacePipsGridHtml(1)}</div>
            <div class="dice-face face-2">${renderFacePipsGridHtml(2)}</div>
            <div class="dice-face face-3">${renderFacePipsGridHtml(3)}</div>
            <div class="dice-face face-4">${renderFacePipsGridHtml(4)}</div>
            <div class="dice-face face-5">${renderFacePipsGridHtml(5)}</div>
            <div class="dice-face face-6">${renderFacePipsGridHtml(6)}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderRarityBadge(rarity, label) {
  const labels = { common: 'Común', rare: 'Raro', epic: 'Épico', legendary: 'Legendario' };
  const icons = {
    common: 'fa-circle',
    rare: 'fa-gem',
    epic: 'fa-bolt',
    legendary: 'fa-crown'
  };
  const text = label || labels[rarity] || 'Común';
  const icon = icons[rarity] || 'fa-circle';
  return `<span class="rarity-badge rarity-badge-${escapeHtml(rarity)}"><i class="fa-solid ${icon}" aria-hidden="true"></i> ${escapeHtml(text)}</span>`;
}

function renderProbabilityBars(probs) {
  if (!probs) return '';
  const items = [
    { key: 'common', label: 'Común', pct: Number(probs.common || 0) },
    { key: 'rare', label: 'Raro', pct: Number(probs.rare || 0) },
    { key: 'epic', label: 'Épico', pct: Number(probs.epic || 0) },
    { key: 'legendary', label: 'Legendario', pct: Number(probs.legendary || 0) }
  ];
  return `
    <div class="prob-bars-grid" aria-label="Probabilidades de esta tirada">
      ${items
        .map(
          it => `
        <div class="prob-bar-item">
          <div class="prob-bar-head">
            <span>${it.label}</span>
            <strong>${it.pct}%</strong>
          </div>
          <div class="prob-bar-track">
            <div class="prob-bar-fill rarity-fill-${it.key}" style="width:${Math.max(2, it.pct)}%;"></div>
          </div>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function syncTimerDomOnly() {
  const clockEl = document.getElementById('pose-timer-clock');
  const barEl = document.getElementById('pose-timer-bar');
  const toggleBtn = document.getElementById('btn-pose-timer-toggle');
  if (clockEl) clockEl.textContent = formatTimerClock(timerRemainingSeconds);
  if (barEl) {
    const pct = timerTotalSeconds > 0 ? Math.max(0, Math.min(100, ((timerTotalSeconds - timerRemainingSeconds) / timerTotalSeconds) * 100)) : 0;
    barEl.style.width = `${pct}%`;
  }
  if (toggleBtn) {
    toggleBtn.innerHTML = timerRunning
      ? '<i class="fa-solid fa-pause" aria-hidden="true"></i> Pausar'
      : '<i class="fa-solid fa-play" aria-hidden="true"></i> Iniciar tiempo';
  }
}

function startPoseTimerInterval(ctx) {
  clearPoseTimerInterval();
  timerRunning = true;
  syncTimerDomOnly();
  timerIntervalId = setInterval(() => {
    if (!timerRunning) return;
    if (timerRemainingSeconds <= 1) {
      timerRemainingSeconds = 0;
      stopPoseTimer();
      syncTimerDomOnly();
      playGentleChime();
      ctx.showStatus('¡Tiempo cumplido! Pueden marcar la pose como completada o lanzar el dado otra vez.');
      return;
    }
    timerRemainingSeconds -= 1;
    syncTimerDomOnly();
  }, 1000);
}

function renderRevealedPoseCard(reveal) {
  if (!reveal?.pose) {
    return `
      <div class="card pose-placeholder-card">
        <div class="pose-placeholder-inner">
          <span class="pose-placeholder-ico"><i class="fa-solid fa-pepper-hot" aria-hidden="true"></i></span>
          <h3>Lanza los dados para revelar una tarjeta</h3>
          <p class="text-muted">
            Mientras más alto sea el número del dado, mayores son las chances de obtener posturas <strong>Épicas</strong> o <strong>Legendarias</strong> del Kamasutra.
          </p>
        </div>
      </div>
    `;
  }

  const p = reveal.pose;
  const roll = reveal.roll;
  const pct = timerTotalSeconds > 0 ? Math.max(0, Math.min(100, ((timerTotalSeconds - timerRemainingSeconds) / timerTotalSeconds) * 100)) : 0;
  const diceSummary =
    reveal.diceCount === 2 && Array.isArray(reveal.diceValues)
      ? `🎲 ${reveal.diceValues.join(' + ')} = ${reveal.diceValue}`
      : `🎲 Dado: ${reveal.diceValue}`;

  return `
    <article class="card pose-reveal-card rarity-${escapeHtml(p.rarity)} ${shouldAnimateReveal ? 'is-flipping' : ''}">
      <div class="pose-holo-sheen" aria-hidden="true"></div>
      <div class="pose-card-top">
        <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
          ${renderRarityBadge(p.rarity, p.rarityLabel)}
          <span class="badge" title="Calificación de placer e intimidad"><i class="fa-solid fa-star" style="color:#f59e0b;"></i> ${Number(p.rating).toFixed(1)}/10</span>
          <span class="badge">${escapeHtml(p.difficulty)}</span>
        </div>
        ${reveal.diceValue ? `<span class="badge badge-brand">${escapeHtml(diceSummary)}</span>` : '<span class="badge">Selección manual</span>'}
      </div>

      <div class="pose-svg-stage rarity-stage-${escapeHtml(p.rarity)}">
        ${renderPoseSvg(p.key, p.rarity)}
      </div>

      <div class="pose-card-heading">
        <h3 style="margin:0;">${escapeHtml(p.name)}</h3>
        <small class="text-muted">${escapeHtml(p.sanskritName)} · ${escapeHtml(p.vibe)}</small>
      </div>

      <p class="pose-card-summary">${escapeHtml(p.summary)}</p>

      <div class="pose-instructions-box">
        <strong><i class="fa-solid fa-book-open" aria-hidden="true"></i> Cómo disfrutarla</strong>
        <p>${escapeHtml(p.instructions)}</p>
      </div>

      <!-- Temporizador para disfrutar la pose -->
      <div class="pose-timer-box">
        <div class="pose-timer-head">
          <span><i class="fa-regular fa-clock" aria-hidden="true"></i> Tiempo sugerido: <strong>${escapeHtml(p.durationLabel)}</strong></span>
          <strong id="pose-timer-clock" class="pose-timer-clock">${formatTimerClock(timerRemainingSeconds)}</strong>
        </div>
        <div class="pose-timer-track">
          <div id="pose-timer-bar" class="pose-timer-bar" style="width:${pct}%;"></div>
        </div>
        <div class="pose-timer-actions">
          <button type="button" id="btn-pose-timer-toggle" class="btn btn-sm btn-primary" data-action="games-timer-toggle">
            <i class="fa-solid ${timerRunning ? 'fa-pause' : 'fa-play'}" aria-hidden="true"></i> ${timerRunning ? 'Pausar' : 'Iniciar tiempo'}
          </button>
          <button type="button" class="btn btn-sm" data-action="games-timer-add5" title="Sumar 5 minutos">+5 min</button>
          <button type="button" class="btn btn-sm" data-action="games-timer-reset" title="Reiniciar reloj"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button>
        </div>
      </div>

      ${
        roll?.id
          ? `<div class="pose-roll-actions">
              <button type="button" class="btn btn-sm ${roll.liked ? 'btn-primary' : ''}" data-action="games-toggle-liked" data-id="${roll.id}">
                <i class="fa-${roll.liked ? 'solid' : 'regular'} fa-heart" aria-hidden="true"></i> ${roll.liked ? 'Favorita' : 'Me gusta'}
              </button>
              <button type="button" class="btn btn-sm ${roll.completed ? 'btn-ok' : ''}" data-action="games-toggle-completed" data-id="${roll.id}">
                <i class="fa-solid fa-check-double" aria-hidden="true"></i> ${roll.completed ? '¡Completada!' : 'Marcar completada'}
              </button>
            </div>`
          : ''
      }
    </article>
  `;
}

function renderDiceProbabilityTable(diceTables, count) {
  const table = count === 2 ? diceTables?.twoDice || {} : diceTables?.oneDie || {};
  const entries = Object.entries(table).sort((a, b) => Number(a[0]) - Number(b[0]));
  const lastVal = currentReveal?.diceCount === count ? Number(currentReveal?.diceValue) : null;

  return `
    <details class="games-prob-details">
      <summary><i class="fa-solid fa-chart-simple" aria-hidden="true"></i> Ver tabla de probabilidades (${count === 2 ? '2 Dados: 2–12' : '1 Dado: 1–6'})</summary>
      <div class="table-wrapper" style="margin-top:0.65rem;">
        <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
          <thead>
            <tr style="border-bottom:1px solid var(--border); text-align:left;">
              <th style="padding:0.4rem;">Dado</th>
              <th style="padding:0.4rem;">Común</th>
              <th style="padding:0.4rem;">Raro</th>
              <th style="padding:0.4rem;">Épico</th>
              <th style="padding:0.4rem;">Legendario</th>
            </tr>
          </thead>
          <tbody>
            ${entries
              .map(
                ([face, w]) => `
              <tr style="border-bottom:1px solid var(--border); ${Number(face) === lastVal ? 'background:color-mix(in oklab, var(--brand) 14%, transparent); font-weight:700;' : ''}">
                <td style="padding:0.4rem;">🎲 ${escapeHtml(face)}</td>
                <td style="padding:0.4rem;">${Number(w.common)}%</td>
                <td style="padding:0.4rem; color:#38bdf8;">${Number(w.rare)}%</td>
                <td style="padding:0.4rem; color:#a855f7;">${Number(w.epic)}%</td>
                <td style="padding:0.4rem; color:#f59e0b; font-weight:600;">${Number(w.legendary)}%</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </details>
  `;
}

function renderDicePanel(data) {
  const diceValuesToShow =
    currentReveal?.diceCount === selectedDiceCount && Array.isArray(currentReveal?.diceValues)
      ? currentReveal.diceValues
      : selectedDiceCount === 2
        ? [5, 6]
        : [6];

  const activeProbs =
    currentReveal?.probabilities ||
    (selectedDiceCount === 2 ? data.diceTables?.twoDice?.[11] : data.diceTables?.oneDie?.[6]);

  return `
    <div class="games-dice-layout">
      <!-- Columna izquierda: Mesa de Dados + Selector + Probabilidades -->
      <section class="card games-dice-stage-card" style="margin:0;">
        <div class="games-dice-mode-bar" role="group" aria-label="Cantidad de dados y sonido">
          <button type="button" class="btn btn-sm ${selectedDiceCount === 1 ? 'btn-primary' : ''}" data-action="games-set-dice-count" data-count="1" aria-pressed="${selectedDiceCount === 1}">
            <i class="fa-solid fa-dice-one" aria-hidden="true"></i> 1 Dado (1–6)
          </button>
          <button type="button" class="btn btn-sm ${selectedDiceCount === 2 ? 'btn-primary' : ''}" data-action="games-set-dice-count" data-count="2" aria-pressed="${selectedDiceCount === 2}">
            <i class="fa-solid fa-dice" aria-hidden="true"></i> 2 Dados (2–12)
          </button>
          <button type="button" class="btn btn-sm" data-action="games-toggle-sound" aria-label="${diceSoundEnabled ? 'Silenciar efectos de sonido' : 'Activar efectos de sonido'}" title="${diceSoundEnabled ? 'Sonido activado' : 'Sonido silenciado'}" style="margin-left:auto;">
            <i class="fa-solid ${diceSoundEnabled ? 'fa-volume-high' : 'fa-volume-xmark'}" aria-hidden="true"></i>
          </button>
        </div>

        <div id="games-dice-tray" class="games-dice-tray ${isRollingDice ? 'is-rolling' : ''} ${currentReveal?.pose?.rarity ? `tray-rarity-${escapeHtml(currentReveal.pose.rarity)}` : ''} ${justLandedRarity ? 'just-landed' : ''}" data-action="games-roll-dice" title="Haz clic en el tablero para tirar" style="cursor:pointer;">
          ${diceValuesToShow.map((val, idx) => renderDiceFaceHtml(val, idx)).join('')}
        </div>

        <div class="games-roll-cta-wrap">
          <button type="button" id="btn-roll-kamasutra-dice" class="btn btn-primary games-roll-btn" data-action="games-roll-dice" ${isRollingDice ? 'disabled' : ''}>
            <i class="fa-solid fa-pepper-hot" aria-hidden="true"></i>
            ${selectedDiceCount === 2 ? '¡Tirar 2 Dados!' : '¡Tirar Dado!'}
          </button>
          <small class="text-muted">A mayor suma en el dado, mayor probabilidad de carta Épica o Legendaria.</small>
        </div>

        <div class="games-probs-panel">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.45rem;">
            <strong style="font-size:0.86rem;">
              ${currentReveal?.diceValue ? `Chances de tu tirada (🎲 ${currentReveal.diceValue})` : `Ejemplo si sacas ${selectedDiceCount === 2 ? '11' : '6'}`}
            </strong>
          </div>
          ${renderProbabilityBars(activeProbs)}
        </div>

        ${renderDiceProbabilityTable(data.diceTables, selectedDiceCount)}
      </section>

      <!-- Columna derecha: Tarjeta Animada Revelada -->
      <div id="pose-reveal-slot">
        ${renderRevealedPoseCard(currentReveal)}
      </div>
    </div>
  `;
}

function getFilteredCollectionPoses(poses = []) {
  return poses.filter(p => {
    if (collectionRarityFilter !== 'all' && p.rarity !== collectionRarityFilter) return false;
    if (collectionStatusFilter === 'unlocked' && !p.unlocked) return false;
    if (collectionStatusFilter === 'locked' && p.unlocked) return false;
    if (collectionStatusFilter === 'favorite' && !p.isFavorite) return false;
    return true;
  });
}

function renderCollectionPanel(data) {
  const poses = getFilteredCollectionPoses(data.poses || []);
  const rarityBtns = [
    { key: 'all', label: 'Todas (20)' },
    { key: 'common', label: 'Común' },
    { key: 'rare', label: 'Raro' },
    { key: 'epic', label: 'Épico' },
    { key: 'legendary', label: 'Legendario' }
  ];

  return `
    <section class="card" style="margin:0;">
      <div class="games-filter-bar">
        <div class="games-filter-pills" role="group" aria-label="Filtrar por rareza">
          ${rarityBtns
            .map(
              b => `<button type="button" class="btn btn-sm ${collectionRarityFilter === b.key ? 'btn-primary' : ''}" data-action="games-filter-rarity" data-rarity="${b.key}">${b.label}</button>`
            )
            .join('')}
        </div>
        <select id="games-collection-status-filter" aria-label="Filtrar por estado en colección" style="width:auto; min-width:170px; margin:0;">
          <option value="all" ${collectionStatusFilter === 'all' ? 'selected' : ''}>Todas las poses</option>
          <option value="unlocked" ${collectionStatusFilter === 'unlocked' ? 'selected' : ''}>Ya descubiertas</option>
          <option value="locked" ${collectionStatusFilter === 'locked' ? 'selected' : ''}>Por descubrir</option>
          <option value="favorite" ${collectionStatusFilter === 'favorite' ? 'selected' : ''}>Favoritas</option>
        </select>
      </div>

      ${
        poses.length === 0
          ? '<p class="text-muted" style="margin:1rem 0 0;">No hay posturas que coincidan con los filtros seleccionados.</p>'
          : `<div class="games-collection-grid">
              ${poses
                .map(
                  p => `
                <article class="pose-mini-card rarity-${escapeHtml(p.rarity)} ${p.unlocked ? 'is-unlocked' : 'is-undiscovered'}">
                  <div class="pose-mini-head">
                    ${renderRarityBadge(p.rarity, p.rarityLabel)}
                    <span class="badge" title="Calificación"><i class="fa-solid fa-star" style="color:#f59e0b;"></i> ${Number(p.rating).toFixed(1)}</span>
                  </div>
                  <div class="pose-mini-svg">
                    ${renderPoseSvg(p.key, p.rarity)}
                  </div>
                  <div class="pose-mini-body">
                    <strong>${escapeHtml(p.name)}</strong>
                    <small class="text-muted">${escapeHtml(p.sanskritName)} · ${escapeHtml(p.durationLabel)}</small>
                    <p>${escapeHtml(p.summary)}</p>
                  </div>
                  <div class="pose-mini-meta">
                    ${
                      p.unlocked
                        ? `<span class="badge badge-success"><i class="fa-solid fa-dice"></i> ${p.timesRolled}×</span>`
                        : '<span class="badge">Por descubrir</span>'
                    }
                    ${p.isFavorite ? '<span class="badge" style="color:#ec4899;"><i class="fa-solid fa-heart"></i></span>' : ''}
                    ${p.completedCount > 0 ? `<span class="badge badge-ok"><i class="fa-solid fa-check"></i> ${p.completedCount}</span>` : ''}
                  </div>
                  <div class="pose-mini-actions">
                    <button type="button" class="btn btn-sm btn-primary" data-action="games-open-pose-detail" data-pose-key="${escapeHtml(p.key)}">
                      <i class="fa-solid fa-book-open" aria-hidden="true"></i> Ver explicación
                    </button>
                    <button type="button" class="btn btn-sm" data-action="games-use-pose-timer" data-pose-key="${escapeHtml(p.key)}" title="Abrir en el juego e iniciar tiempo">
                      <i class="fa-regular fa-clock" aria-hidden="true"></i>
                    </button>
                  </div>
                </article>`
                )
                .join('')}
            </div>`
      }
    </section>
  `;
}

function renderHistoryPanel(data) {
  const rolls = data.rolls || [];
  if (rolls.length === 0) {
    return `
      <section class="card" style="margin:0;">
        <p class="text-muted" style="margin:0;">Todavía no realizaron ninguna tirada. ¡Lanza el dado en la primera pestaña para empezar su historial!</p>
      </section>
    `;
  }

  return `
    <section class="card" style="margin:0;">
      <div style="display:flex; flex-direction:column; gap:0.65rem;">
        ${rolls
          .map(r => {
            const diceText =
              r.diceCount === 2 && Array.isArray(r.diceValues)
                ? `🎲 ${r.diceValues.join('+')} = ${r.diceValue}`
                : `🎲 ${r.diceValue}`;
            return `
            <div class="stat-box games-history-row">
              <div class="games-history-thumb rarity-${escapeHtml(r.rarity)}">
                ${renderPoseSvg(r.poseKey, r.rarity)}
              </div>
              <div class="games-history-info">
                <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                  <strong>${escapeHtml(r.poseName)}</strong>
                  ${renderRarityBadge(r.rarity, r.rarityLabel)}
                  <span class="badge">${escapeHtml(diceText)}</span>
                  ${r.completed ? '<span class="badge badge-success"><i class="fa-solid fa-check-double"></i> Completada</span>' : ''}
                </div>
                <small class="text-muted">
                  Tiró <strong>${escapeHtml(r.rolledByName || 'Pareja')}</strong> · ${escapeHtml(r.createdAt.replace('T', ' ').slice(0, 16))} · Sugerido: ${Number(r.durationMinutes)} min
                </small>
                ${r.pose?.summary ? `<p class="text-muted" style="margin:0.2rem 0 0; font-size:0.86rem;">${escapeHtml(r.pose.summary)}</p>` : ''}
              </div>
              <div class="games-history-actions">
                <button type="button" class="btn btn-sm" data-action="games-open-pose-detail" data-pose-key="${escapeHtml(r.poseKey)}" title="Ver explicación completa">
                  <i class="fa-solid fa-book-open" aria-hidden="true"></i>
                </button>
                <button type="button" class="btn btn-sm ${r.liked ? 'btn-primary' : ''}" data-action="games-toggle-liked" data-id="${r.id}" title="Marcar favorita">
                  <i class="fa-${r.liked ? 'solid' : 'regular'} fa-heart" aria-hidden="true"></i>
                </button>
                <button type="button" class="btn btn-sm ${r.completed ? 'btn-ok' : ''}" data-action="games-toggle-completed" data-id="${r.id}" title="Marcar completada">
                  <i class="fa-solid fa-check" aria-hidden="true"></i>
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-action="games-delete-roll" data-id="${r.id}" title="Borrar del historial">
                  <i class="fa-solid fa-trash-can" aria-hidden="true"></i>
                </button>
              </div>
            </div>`;
          })
          .join('')}
      </div>
    </section>
  `;
}

function renderPoseDetailDialogContent(poseKey) {
  const pose = (cachedGamesData?.poses || []).find(p => p.key === poseKey);
  const bodyEl = document.getElementById('dialog-pose-detail-body');
  const titleEl = document.getElementById('dialog-pose-detail-title');
  if (!pose || !bodyEl) return;

  if (titleEl) titleEl.textContent = pose.name;
  bodyEl.innerHTML = `
    <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap; margin-bottom:0.75rem;">
      ${renderRarityBadge(pose.rarity, pose.rarityLabel)}
      <span class="badge"><i class="fa-solid fa-star" style="color:#f59e0b;"></i> ${Number(pose.rating).toFixed(1)}/10</span>
      <span class="badge">${escapeHtml(pose.difficulty)}</span>
      <span class="badge"><i class="fa-regular fa-clock"></i> ${escapeHtml(pose.durationLabel)}</span>
    </div>
    <div class="pose-svg-stage rarity-stage-${escapeHtml(pose.rarity)}" style="margin-bottom:0.85rem;">
      ${renderPoseSvg(pose.key, pose.rarity)}
    </div>
    <p class="text-muted" style="margin:0 0 0.5rem;"><strong>Tradicional:</strong> ${escapeHtml(pose.sanskritName)} · <strong>Vibra:</strong> ${escapeHtml(pose.vibe)}</p>
    <p style="margin:0 0 0.75rem;">${escapeHtml(pose.summary)}</p>
    <div class="pose-instructions-box" style="margin-bottom:0.9rem;">
      <strong><i class="fa-solid fa-book-open" aria-hidden="true"></i> Explicación y consejos</strong>
      <p>${escapeHtml(pose.instructions)}</p>
    </div>
    <div style="display:flex; justify-content:flex-end; gap:0.5rem; flex-wrap:wrap;">
      <button type="button" class="btn btn-primary" data-action="games-use-pose-timer" data-pose-key="${escapeHtml(pose.key)}">
        <i class="fa-regular fa-clock" aria-hidden="true"></i> Cargar en tablero e iniciar tiempo
      </button>
    </div>
  `;
}

export async function renderGamesTab(container) {
  try {
    cachedGamesData = await api('/api/games/kamasutra');
  } catch (err) {
    container.innerHTML = `<section class="card"><p class="text-danger">Error cargando Juegos: ${escapeHtml(err.message)}</p></section>`;
    return;
  }

  // Si aún no hay tirada en memoria pero existe historial, precargar la última tirada en vista sin animar flip
  if (!currentReveal && Array.isArray(cachedGamesData.rolls) && cachedGamesData.rolls.length > 0) {
    const latestRoll = cachedGamesData.rolls[0];
    if (latestRoll?.pose) {
      selectedDiceCount = latestRoll.diceCount === 2 ? 2 : 1;
      const table = selectedDiceCount === 2 ? cachedGamesData.diceTables?.twoDice : cachedGamesData.diceTables?.oneDie;
      currentReveal = {
        diceCount: selectedDiceCount,
        diceValues: latestRoll.diceValues,
        diceValue: latestRoll.diceValue,
        rarity: latestRoll.rarity,
        rarityLabel: latestRoll.rarityLabel,
        probabilities: table?.[latestRoll.diceValue] || null,
        pose: { ...latestRoll.pose, rarityLabel: latestRoll.rarityLabel },
        roll: latestRoll
      };
      resetTimerForPose(latestRoll.pose);
    }
  }

  const stats = cachedGamesData.collectionStats || {
    totalPoses: 20,
    unlockedCount: 0,
    completedPosesCount: 0,
    favoritePosesCount: 0,
    totalRolls: 0
  };

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:1rem;">
      <!-- Encabezado y métricas del módulo Juegos -->
      <section class="card" style="border-inline-start: 4px solid #ef4444; margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.85rem;">
          <div>
            <h2 style="margin:0; display:flex; align-items:center; gap:0.5rem;">
              <i class="fa-solid fa-pepper-hot" style="color:#ef4444;" aria-hidden="true"></i> Juegos en Pareja · Dado del Kamasutra
            </h2>
            <p class="text-muted" style="margin:0.25rem 0 0 0;">
              Tira 1 o 2 dados: cuanto mayor sea el resultado, más chances de tarjetas <strong>Épicas</strong> y <strong>Legendarias</strong>.
            </p>
          </div>
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
            <span class="badge"><i class="fa-solid fa-dice"></i> ${stats.totalRolls} tiradas</span>
            <span class="badge badge-success"><i class="fa-solid fa-layer-group"></i> ${stats.unlockedCount}/${stats.totalPoses} poses</span>
            <span class="badge"><i class="fa-solid fa-check-double"></i> ${stats.completedPosesCount} completadas</span>
          </div>
        </div>

        <!-- Navegación interna accesible -->
        <div class="games-tablist" role="tablist" aria-label="Vistas del juego Kamasutra" style="margin-top:0.9rem;">
          <button type="button" id="games-tab-dice" class="games-tab-btn" role="tab" aria-selected="${activeSubTab === 'dice'}" data-action="games-switch-subtab" data-subtab="dice">
            <i class="fa-solid fa-dice" aria-hidden="true"></i> Dado & Tarjeta
          </button>
          <button type="button" id="games-tab-collection" class="games-tab-btn" role="tab" aria-selected="${activeSubTab === 'collection'}" data-action="games-switch-subtab" data-subtab="collection">
            <i class="fa-solid fa-book-open" aria-hidden="true"></i> Colección y Explicaciones (${stats.totalPoses})
          </button>
          <button type="button" id="games-tab-history" class="games-tab-btn" role="tab" aria-selected="${activeSubTab === 'history'}" data-action="games-switch-subtab" data-subtab="history">
            <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> Historial (${(cachedGamesData.rolls || []).length})
          </button>
        </div>
      </section>

      <div role="tabpanel" aria-labelledby="games-tab-dice" ${activeSubTab !== 'dice' ? 'hidden' : ''}>
        ${renderDicePanel(cachedGamesData)}
      </div>

      <div role="tabpanel" aria-labelledby="games-tab-collection" ${activeSubTab !== 'collection' ? 'hidden' : ''}>
        ${renderCollectionPanel(cachedGamesData)}
      </div>

      <div role="tabpanel" aria-labelledby="games-tab-history" ${activeSubTab !== 'history' ? 'hidden' : ''}>
        ${renderHistoryPanel(cachedGamesData)}
      </div>
    </div>

    <!-- Modal Detalle / Explicación Completa de Pose -->
    <dialog id="dialog-pose-detail" class="pose-detail-dialog" closedby="any" aria-labelledby="dialog-pose-detail-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h3 id="dialog-pose-detail-title" style="margin:0;">Pose</h3>
        <button type="button" class="btn btn-sm" data-action="games-close-pose-detail" aria-label="Cerrar explicación" autofocus>
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
      <div id="dialog-pose-detail-body"></div>
    </dialog>
  `;

  shouldAnimateReveal = false;
  justLandedRarity = '';

  // Fallback light-dismiss en diálogo de detalle de pose
  const detailDialog = document.getElementById('dialog-pose-detail');
  if (detailDialog && !('closedBy' in HTMLDialogElement.prototype)) {
    detailDialog.addEventListener('click', ev => {
      if (ev.target !== detailDialog) return;
      const rect = detailDialog.getBoundingClientRect();
      const inside =
        rect.top <= ev.clientY &&
        ev.clientY <= rect.top + rect.height &&
        rect.left <= ev.clientX &&
        ev.clientX <= rect.left + rect.width;
      if (!inside) detailDialog.close();
    });
  }
}

export default {
  id: 'games',
  render: renderGamesTab,
  unmount: () => {
    stopPoseTimer();
  },
  changes: {
    '#games-collection-status-filter': async (ctx, el) => {
      collectionStatusFilter = el.value || 'all';
      await ctx.refresh();
    }
  },
  actions: {
    'games-switch-subtab': async (ctx, el) => {
      const next = el.dataset.subtab;
      if (!next || next === activeSubTab) return;
      activeSubTab = next;
      await ctx.refresh();
    },
    'games-set-dice-count': async (ctx, el) => {
      if (isRollingDice) return;
      const nextCount = Number(el.dataset.count) === 2 ? 2 : 1;
      if (nextCount === selectedDiceCount) return;
      selectedDiceCount = nextCount;
      localStorage.setItem('hifa_games_dice_count', String(nextCount));
      await ctx.refresh();
    },
    'games-toggle-sound': async (ctx) => {
      diceSoundEnabled = !diceSoundEnabled;
      localStorage.setItem('hifa_games_sound', diceSoundEnabled ? 'true' : 'false');
      await ctx.refresh();
    },
    'games-roll-dice': async (ctx) => {
      if (isRollingDice) return;
      isRollingDice = true;
      justLandedRarity = '';
      const rollBtn = document.getElementById('btn-roll-kamasutra-dice');
      const tray = document.getElementById('games-dice-tray');
      if (rollBtn) rollBtn.disabled = true;
      if (tray) {
        tray.classList.remove('just-landed', 'tray-rarity-common', 'tray-rarity-rare', 'tray-rarity-epic', 'tray-rarity-legendary');
        tray.classList.add('is-rolling');
      }

      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduced) playDiceRollSound(selectedDiceCount);
      const minSpinPromise = reduced ? Promise.resolve() : new Promise(r => setTimeout(r, 760));

      try {
        const [res] = await Promise.all([
          api('/api/games/kamasutra/roll', {
            method: 'POST',
            body: { diceCount: selectedDiceCount }
          }),
          minSpinPromise
        ]);

        cachedGamesData = {
          rarities: res.rarities,
          diceTables: res.diceTables,
          collectionStats: res.collectionStats,
          poses: res.poses,
          rolls: res.rolls
        };
        currentReveal = {
          diceCount: res.diceCount,
          diceValues: res.diceValues,
          diceValue: res.diceValue,
          rarity: res.rarity,
          rarityLabel: res.rarityLabel,
          probabilities: res.probabilities,
          pose: res.pose,
          roll: res.roll
        };
        shouldAnimateReveal = !reduced;
        justLandedRarity = reduced ? '' : res.rarity;
        resetTimerForPose(res.pose);
        if (!reduced) playRarityLandSound(res.rarity);

        const diceLabel =
          res.diceCount === 2 ? `${res.diceValues.join(' + ')} = ${res.diceValue}` : `${res.diceValue}`;
        ctx.showStatus(`🎲 ${diceLabel} · ¡Salió ${res.pose?.name} (${res.rarityLabel})!`);
      } finally {
        isRollingDice = false;
        await ctx.refresh();
      }
    },
    'games-timer-toggle': (ctx) => {
      if (timerRunning) {
        stopPoseTimer();
        syncTimerDomOnly();
      } else {
        if (timerRemainingSeconds <= 0) {
          timerRemainingSeconds = timerTotalSeconds || 480;
        }
        startPoseTimerInterval(ctx);
      }
    },
    'games-timer-add5': () => {
      timerTotalSeconds += 300;
      timerRemainingSeconds += 300;
      syncTimerDomOnly();
    },
    'games-timer-reset': () => {
      resetTimerForPose(currentReveal?.pose);
      syncTimerDomOnly();
    },
    'games-toggle-liked': async (ctx, el) => {
      const id = Number(el.dataset.id);
      if (!id) return;
      const roll = (cachedGamesData?.rolls || []).find(r => r.id === id);
      const nextLiked = roll ? !roll.liked : true;
      const res = await api(`/api/games/kamasutra/rolls/${id}`, {
        method: 'PATCH',
        body: { liked: nextLiked }
      });
      if (currentReveal?.roll?.id === id) {
        currentReveal.roll = res.roll;
      }
      ctx.showStatus(nextLiked ? 'Pose guardada en favoritas.' : 'Quitada de favoritas.');
      await ctx.refresh();
    },
    'games-toggle-completed': async (ctx, el) => {
      const id = Number(el.dataset.id);
      if (!id) return;
      const roll = (cachedGamesData?.rolls || []).find(r => r.id === id);
      const nextCompleted = roll ? !roll.completed : true;
      const res = await api(`/api/games/kamasutra/rolls/${id}`, {
        method: 'PATCH',
        body: { completed: nextCompleted }
      });
      if (currentReveal?.roll?.id === id) {
        currentReveal.roll = res.roll;
      }
      ctx.showStatus(nextCompleted ? '¡Pose marcada como completada!' : 'Estado de completada quitado.');
      await ctx.refresh();
    },
    'games-delete-roll': async (ctx, el) => {
      const id = Number(el.dataset.id);
      if (!id) return;
      await api(`/api/games/kamasutra/rolls/${id}`, { method: 'DELETE' });
      if (currentReveal?.roll?.id === id) {
        currentReveal.roll = null;
      }
      ctx.showStatus('Entrada eliminada del historial.');
      await ctx.refresh();
    },
    'games-filter-rarity': async (ctx, el) => {
      collectionRarityFilter = el.dataset.rarity || 'all';
      await ctx.refresh();
    },
    'games-open-pose-detail': (_ctx, el) => {
      const key = el.dataset.poseKey;
      if (!key) return;
      renderPoseDetailDialogContent(key);
      const dialog = document.getElementById('dialog-pose-detail');
      if (dialog && !dialog.open) dialog.showModal();
    },
    'games-close-pose-detail': () => {
      const dialog = document.getElementById('dialog-pose-detail');
      if (dialog?.open) dialog.close();
    },
    'games-use-pose-timer': async (ctx, el) => {
      const key = el.dataset.poseKey;
      const pose = (cachedGamesData?.poses || []).find(p => p.key === key);
      if (!pose) return;
      const dialog = document.getElementById('dialog-pose-detail');
      if (dialog?.open) dialog.close();
      currentReveal = {
        diceCount: selectedDiceCount,
        diceValues: null,
        diceValue: null,
        rarity: pose.rarity,
        rarityLabel: pose.rarityLabel,
        probabilities: null,
        pose,
        roll: null
      };
      shouldAnimateReveal = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      resetTimerForPose(pose);
      activeSubTab = 'dice';
      await ctx.refresh();
      startPoseTimerInterval(ctx);
      ctx.showStatus(`Temporizador iniciado para "${pose.name}" (${pose.durationLabel}).`);
    }
  }
};
