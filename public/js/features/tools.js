import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';

/* ================= HERRAMIENTAS: RULETA DE PAREJA ================= */

const SLICE_COLORS = [
  '#f43f5e', // Rosa vivo
  '#3b82f6', // Azul cielo
  '#10b981', // Verde esmeralda
  '#f59e0b', // Ámbar cálido
  '#8b5cf6', // Violeta intenso
  '#ec4899', // Fucsia
  '#06b6d4', // Cian brillante
  '#f97316', // Naranja
  '#14b8a6', // Turquesa
  '#6366f1', // Índigo
  '#84cc16', // Lima
  '#d946ef'  // Magenta
];

const PRESETS = [
  {
    name: '🍕 ¿Qué comemos hoy?',
    options: ['Pizza', 'Hamburguesas', 'Sushi', 'Empanadas', 'Pastas caseras', 'Tacos', 'Milanesas']
  },
  {
    name: '🍽️ ¿Quién lava los platos?',
    options: ['Franco', 'Daniela', '¡Los dos juntos!', 'Se lava mañana']
  },
  {
    name: '🎬 ¿Qué vemos esta noche?',
    options: ['Comedia', 'Terror', 'Acción', 'Serie de Misterio', 'Documental', 'Romántica']
  },
  {
    name: '🏖️ ¿Plan para el fin de semana?',
    options: ['Picnic al parque', 'Maratón de pelis en cama', 'Salir a merendar', 'Cocinar algo nuevo', 'Caminata o río']
  }
];

// Estado local de la ruleta
let currentWheelAngle = 0; // Ángulo actual en radianes
let isSpinning = false;
let animFrameId = null;
let needleTimer = null;
let activeRoulette = null;
let cachedRoulettes = [];
let soundEnabled = localStorage.getItem('hifa_roulette_sound') !== 'false';
let audioCtx = null;

// Estado temporal del modal de edición de opciones
let editingOptions = [];
let editingMode = 'edit'; // 'edit' | 'create'
let bulkTextareaDirty = false;
let isSavingRoulette = false;

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `roul-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function stopSpinAnimation() {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (needleTimer) {
    clearTimeout(needleTimer);
    needleTimer = null;
  }
  isSpinning = false;
  const canvas = document.getElementById('roulette-canvas');
  const needle = document.getElementById('roulette-needle');
  const spinBtn = document.getElementById('btn-center-spin');
  const mainSpinBtn = document.getElementById('btn-main-spin');
  if (canvas) canvas.classList.remove('is-spinning');
  if (needle) needle.classList.remove('needle-flick');
  if (spinBtn) spinBtn.disabled = false;
  if (mainSpinBtn) {
    mainSpinBtn.disabled = false;
    mainSpinBtn.innerHTML = '<i class="fa-solid fa-dice"></i> ¡Girar Ruleta!';
  }
}

// Efectos de sonido sintéticos nativos (Web Audio API)
function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) audioCtx = new AudioContextClass();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playTickSound() {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(750, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.035);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.035);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.04);
  } catch (_) {}
}

function playWinChime() {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const chords = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    chords.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.09);
      gain.gain.setValueAtTime(0, ctx.currentTime + idx * 0.09);
      gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.09 + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.09);
      osc.stop(ctx.currentTime + idx * 0.09 + 0.42);
    });
  } catch (_) {}
}

function normalizeAngle(a) {
  return ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

// Dibujado del lienzo de la ruleta (HTML5 Canvas)
function drawWheel(canvas, options, angle) {
  if (!canvas || !options || options.length === 0) return;

  const dpr = window.devicePixelRatio || 1;
  const size = 340;
  if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 14;
  const N = options.length;
  const Delta = (2 * Math.PI) / N;

  // 1. Sombra suave de la base
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
  ctx.fillStyle = '#1e1b26';
  ctx.fill();

  const fontSize = N > 18 ? 10 : N > 12 ? 11 : N > 8 ? 12 : 13;
  const maxChars = N > 18 ? 11 : N > 12 ? 13 : 16;

  // 2. Dibujar cada sector / porción
  for (let i = 0; i < N; i++) {
    const startA = angle + i * Delta;
    const endA = angle + (i + 1) * Delta;

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, startA, endA);
    ctx.closePath();

    ctx.fillStyle = SLICE_COLORS[i % SLICE_COLORS.length];
    ctx.fill();

    // Borde blanco de separación
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = N > 16 ? 1.5 : 2;
    ctx.stroke();

    // Texto de la opción
    const midA = startA + Delta / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(midA);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 4;

    const rawText = String(options[i] || '');
    const displayText = rawText.length > maxChars ? rawText.slice(0, maxChars - 1) + '…' : rawText;
    ctx.fillText(displayText, radius - 18, 0);
    ctx.restore();
  }

  // 3. Pernos decorativos alrededor del perímetro
  const pegCount = Math.max(N, 16);
  for (let p = 0; p < pegCount; p++) {
    const pegA = angle + p * ((2 * Math.PI) / pegCount);
    const px = cx + (radius - 5) * Math.cos(pegA);
    const py = cy + (radius - 5) * Math.sin(pegA);

    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, 2 * Math.PI);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 4. Anillo exterior del centro
  ctx.beginPath();
  ctx.arc(cx, cy, 39, 0, 2 * Math.PI);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.restore();
}

function syncActiveRouletteHeaderAndList() {
  const activeLabel = document.getElementById('active-roulette-label');
  if (activeLabel && activeRoulette) {
    const count = (activeRoulette.options || []).length;
    activeLabel.innerHTML = `Activa: <strong>${escapeHtml(activeRoulette.name || 'Ruleta')}</strong> (${count} opciones)`;
  }

  document.querySelectorAll('#saved-roulettes-list [data-roulette-card]').forEach(card => {
    const cardId = Number(card.dataset.rouletteCard);
    const isActive = activeRoulette?.id === cardId;
    card.classList.toggle('roulette-item-active', isActive);
    const badgeSlot = card.querySelector('[data-active-badge]');
    if (badgeSlot) {
      badgeSlot.innerHTML = isActive
        ? '<span class="badge badge-success" style="font-size:0.7rem;"><i class="fa-solid fa-bullseye"></i> En Pantalla</span>'
        : '';
    }
    const loadBtn = card.querySelector('[data-load-btn]');
    if (loadBtn) {
      loadBtn.hidden = isActive;
    }
  });
}

// Animación física del giro y cálculo exacto del ganador
function spinWheel(canvas, options, onFinish) {
  if (isSpinning || !options || options.length < 2) return;
  isSpinning = true;

  const needle = document.getElementById('roulette-needle');
  const spinBtn = document.getElementById('btn-center-spin');
  const mainSpinBtn = document.getElementById('btn-main-spin');
  const winnerBox = document.getElementById('roulette-winner-box');

  if (spinBtn) spinBtn.disabled = true;
  if (mainSpinBtn) {
    mainSpinBtn.disabled = true;
    mainSpinBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Girando...';
  }
  if (winnerBox) winnerBox.innerHTML = '';
  if (canvas) canvas.classList.add('is-spinning');

  // 1. Elegir índice ganador
  const N = options.length;
  const Delta = (2 * Math.PI) / N;
  const winningIndex = Math.floor(Math.random() * N);
  const winningOption = options[winningIndex];

  // 2. Calcular ángulo exacto para que el sector ganador quede centrado bajo el indicador superior (12 o'clock / 1.5*PI)
  const jitter = (Math.random() - 0.5) * (Delta * 0.65);
  const targetNorm = normalizeAngle(1.5 * Math.PI - (winningIndex + 0.5) * Delta + jitter);
  const currentNorm = normalizeAngle(currentWheelAngle);

  let diff = targetNorm - currentNorm;
  if (diff <= 0) diff += 2 * Math.PI;

  const extraSpins = (6 + Math.floor(Math.random() * 3)) * (2 * Math.PI);
  const totalAngleToSpin = extraSpins + diff;
  const startAngle = currentWheelAngle;

  const duration = 3800;
  const startTime = performance.now();

  const pegCount = Math.max(N, 16);
  const pegAngle = (2 * Math.PI) / pegCount;
  let lastPeg = Math.floor(currentWheelAngle / pegAngle);

  function frame(now) {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);

    // Easing cuartico out (desaceleración suave y realista)
    const eased = 1 - Math.pow(1 - progress, 4);
    currentWheelAngle = startAngle + totalAngleToSpin * eased;

    // Detectar paso de pernos para sonido y animación de la aguja
    const currentPeg = Math.floor(currentWheelAngle / pegAngle);
    if (currentPeg !== lastPeg) {
      lastPeg = currentPeg;
      playTickSound();
      if (needle) {
        needle.classList.add('needle-flick');
        if (needleTimer) clearTimeout(needleTimer);
        needleTimer = setTimeout(() => {
          needle.classList.remove('needle-flick');
          needleTimer = null;
        }, 70);
      }
    }

    drawWheel(canvas, options, currentWheelAngle);

    if (progress < 1) {
      animFrameId = requestAnimationFrame(frame);
    } else {
      animFrameId = null;
      isSpinning = false;
      if (canvas) canvas.classList.remove('is-spinning');
      if (spinBtn) spinBtn.disabled = false;
      if (mainSpinBtn) {
        mainSpinBtn.disabled = false;
        mainSpinBtn.innerHTML = '<i class="fa-solid fa-dice"></i> ¡Girar de Nuevo!';
      }

      // Celebración y fanfarria
      playWinChime();
      launchConfetti();

      if (winnerBox) {
        winnerBox.innerHTML = `
          <div class="roulette-winner-card">
            <div class="winner-title"><i class="fa-solid fa-trophy" style="color:#f59e0b;"></i> ¡El destino eligió!</div>
            <div class="winner-name">${escapeHtml(winningOption)}</div>
          </div>
        `;
      }

      if (typeof onFinish === 'function') {
        onFinish(winningOption);
      }
    }
  }

  animFrameId = requestAnimationFrame(frame);
}

// Efecto de confeti en el contenedor
function launchConfetti() {
  const container = document.getElementById('roulette-stage-box');
  if (!container) return;

  const colors = ['#f43f5e', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];
  for (let i = 0; i < 35; i++) {
    const el = document.createElement('div');
    el.style.position = 'absolute';
    el.style.width = `${Math.floor(Math.random() * 8 + 6)}px`;
    el.style.height = `${Math.floor(Math.random() * 12 + 6)}px`;
    el.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    el.style.left = `${Math.random() * 80 + 10}%`;
    el.style.top = `${Math.random() * 40 + 20}%`;
    el.style.opacity = '1';
    el.style.borderRadius = '3px';
    el.style.pointerEvents = 'none';
    el.style.zIndex = '30';
    el.style.transition = 'transform 1.4s cubic-bezier(0.1, 0.8, 0.3, 1), opacity 1.4s ease';
    container.appendChild(el);

    const xOffset = (Math.random() - 0.5) * 220;
    const yOffset = Math.random() * 180 + 60;
    const rot = Math.random() * 720 - 360;

    requestAnimationFrame(() => {
      el.style.transform = `translate(${xOffset}px, ${yOffset}px) rotate(${rot}deg)`;
      el.style.opacity = '0';
    });

    setTimeout(() => {
      el.remove();
    }, 1500);
  }
}

// Cierre por backdrop seguro incluso si hay un <select> abierto dentro del <dialog>
function attachLightDismissFallback(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  let startedOnBackdrop = false;
  dialog.addEventListener('pointerdown', e => {
    startedOnBackdrop = e.target === dialog;
  });
  dialog.addEventListener('click', e => {
    if (startedOnBackdrop && e.target === dialog) {
      dialog.close();
    }
    startedOnBackdrop = false;
  });
}

function parseOptionList(raw) {
  return String(raw || '')
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean);
}

function syncEditingOptionsFromDom({ commitPending = false } = {}) {
  const listEl = document.getElementById('roul-options-editor-list');
  if (listEl) {
    const inputs = listEl.querySelectorAll('.roul-opt-input');
    if (inputs.length > 0) {
      editingOptions = Array.from(inputs).map(inp => inp.value);
    }
  }

  let next = [...editingOptions];

  if (bulkTextareaDirty) {
    const bulkEl = document.getElementById('roul-bulk-textarea');
    const parsedBulk = parseOptionList(bulkEl?.value || '');
    if (commitPending) {
      if (parsedBulk.length > 0) {
        editingOptions = parsedBulk;
        next = [...editingOptions];
      }
      bulkTextareaDirty = false;
    } else if (parsedBulk.length > 0) {
      next = parsedBulk;
    }
  }

  const newOptInput = document.getElementById('roul-new-opt-input');
  const pendingNew = String(newOptInput?.value || '').trim();
  if (pendingNew) {
    if (commitPending) {
      editingOptions.push(pendingNew);
      next.push(pendingNew);
      if (newOptInput) newOptInput.value = '';
    } else {
      next.push(pendingNew);
    }
  }

  return next.map(s => String(s ?? '').trim()).filter(Boolean);
}

function getValidEditingOptions(options = undefined) {
  return syncEditingOptionsFromDom(options);
}

function updateConfigValidationUi() {
  const validOpts = getValidEditingOptions();
  const nameVal = (document.getElementById('roul-config-name')?.value || '').trim();
  const counterEl = document.getElementById('roul-config-validation');
  const saveBtn = document.getElementById('btn-save-roulette-config');
  const errEl = document.getElementById('roul-config-error');

  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }

  const ok = Boolean(nameVal) && validOpts.length >= 2;
  if (counterEl) {
    counterEl.className = validOpts.length >= 2 ? 'text-muted' : 'text-danger';
    counterEl.textContent =
      validOpts.length >= 2
        ? `${validOpts.length} opciones válidas (mínimo 2)`
        : `Faltan opciones: ${validOpts.length}/2 mínimo requerido`;
  }
  if (saveBtn) {
    saveBtn.disabled = !ok;
  }
}

function renderEditingOptionsList({ focusIdx = null } = {}) {
  const listEl = document.getElementById('roul-options-editor-list');
  if (!listEl) return;

  const prevScrollTop = listEl.scrollTop;

  if (editingOptions.length === 0) {
    listEl.innerHTML = '<p class="text-muted" style="margin:0.25rem 0; font-size:0.85rem;">Sin opciones aún. Agrega al menos 2 opciones abajo.</p>';
    const bulkInput = document.getElementById('roul-bulk-textarea');
    if (bulkInput && !bulkTextareaDirty) bulkInput.value = '';
    updateConfigValidationUi();
    return;
  }

  listEl.innerHTML = editingOptions
    .map(
      (opt, idx) => `
      <div class="roulette-option-row">
        <span class="roulette-option-idx">${idx + 1}.</span>
        <input
          type="text"
          class="roul-opt-input"
          data-opt-idx="${idx}"
          value="${escapeHtml(opt)}"
          placeholder="Texto de la opción"
          aria-label="Opción ${idx + 1}"
        >
        <div class="roulette-option-controls">
          <button type="button" class="btn btn-sm" data-action="move-roul-option" data-idx="${idx}" data-dir="-1" title="Subir" ${idx === 0 ? 'disabled' : ''}>
            <i class="fa-solid fa-arrow-up"></i>
          </button>
          <button type="button" class="btn btn-sm" data-action="move-roul-option" data-idx="${idx}" data-dir="1" title="Bajar" ${idx === editingOptions.length - 1 ? 'disabled' : ''}>
            <i class="fa-solid fa-arrow-down"></i>
          </button>
          <button type="button" class="btn btn-sm btn-danger" data-action="remove-roul-option" data-idx="${idx}" title="Quitar opción" aria-label="Quitar opción ${idx + 1}">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>`
    )
    .join('');

  listEl.scrollTop = prevScrollTop;

  listEl.querySelectorAll('.roul-opt-input').forEach(input => {
    input.addEventListener('input', () => {
      const idx = Number(input.dataset.optIdx);
      if (Number.isInteger(idx) && idx >= 0 && idx < editingOptions.length) {
        editingOptions[idx] = input.value;
        const bulkInput = document.getElementById('roul-bulk-textarea');
        if (bulkInput && !bulkTextareaDirty) {
          bulkInput.value = editingOptions.join('\n');
        }
        updateConfigValidationUi();
      }
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        document.getElementById('roul-new-opt-input')?.focus();
      }
    });
  });

  const bulkInput = document.getElementById('roul-bulk-textarea');
  if (bulkInput && !bulkTextareaDirty) {
    bulkInput.value = editingOptions.join('\n');
  }

  if (focusIdx !== null && Number.isInteger(focusIdx) && focusIdx >= 0) {
    const targetInput = listEl.querySelector(`.roul-opt-input[data-opt-idx="${focusIdx}"]`);
    targetInput?.focus();
  }

  updateConfigValidationUi();
}

function populateConfigDialogForTarget(target, mode = 'edit') {
  editingMode = mode;
  bulkTextareaDirty = false;
  const titleEl = document.getElementById('roul-config-title');
  const selectField = document.getElementById('roul-config-select-field');
  const selectEl = document.getElementById('roul-config-select');
  const idInput = document.getElementById('roul-config-id');
  const nameInput = document.getElementById('roul-config-name');
  const newOptInput = document.getElementById('roul-new-opt-input');
  const bulkInput = document.getElementById('roul-bulk-textarea');
  const bulkDetails = document.getElementById('roul-bulk-details');
  const delBtn = document.getElementById('btn-delete-editing-roulette');
  const saveBtn = document.getElementById('btn-save-roulette-config');

  editingOptions = [...(target?.options || [])];

  if (titleEl) {
    titleEl.innerHTML =
      mode === 'create'
        ? '<i class="fa-solid fa-wand-magic-sparkles" style="color:var(--brand);"></i> Personalizar y Guardar Ruleta'
        : '<i class="fa-solid fa-gear" style="color:var(--brand);"></i> Configurar Ruleta Guardada';
  }
  if (selectField) {
    selectField.hidden = mode === 'create' || cachedRoulettes.length <= 1;
  }
  if (selectEl && target?.id) selectEl.value = String(target.id);
  if (idInput) idInput.value = target?.id ? String(target.id) : '';
  if (nameInput) nameInput.value = target?.name || '';
  if (newOptInput) newOptInput.value = '';
  if (bulkInput) bulkInput.value = editingOptions.join('\n');
  if (bulkDetails) bulkDetails.open = false;
  if (delBtn) delBtn.hidden = mode === 'create' || !target?.id;
  if (saveBtn) {
    saveBtn.innerHTML =
      mode === 'create'
        ? '<i class="fa-solid fa-floppy-disk"></i> Guardar como Mi Ruleta'
        : '<i class="fa-solid fa-floppy-disk"></i> Guardar Cambios';
  }

  renderEditingOptionsList();
}

function openRouletteConfigDialog(rouletteId) {
  const dialog = document.getElementById('dialog-roulette-config');
  if (!dialog) return;

  if (cachedRoulettes.length === 0) {
    const base = activeRoulette || PRESETS[0];
    populateConfigDialogForTarget(base, 'create');
    dialog.returnValue = '';
    dialog.showModal();
    return;
  }

  const target =
    cachedRoulettes.find(r => r.id === Number(rouletteId)) ||
    cachedRoulettes.find(r => r.id === activeRoulette?.id) ||
    cachedRoulettes[0];

  if (!target) return;
  populateConfigDialogForTarget(target, 'edit');
  dialog.returnValue = '';
  dialog.showModal();
}

async function renderToolsTab(container, ctx) {
  stopSpinAnimation();

  const { roulettes } = await api('/api/roulettes');
  cachedRoulettes = roulettes || [];

  // Sincronizar siempre activeRoulette contra los datos frescos del servidor
  const matchedActive = activeRoulette?.id
    ? cachedRoulettes.find(r => r.id === activeRoulette.id)
    : null;
  activeRoulette = matchedActive || (cachedRoulettes.length > 0 ? cachedRoulettes[0] : PRESETS[0]);

  const activeOpts = activeRoulette?.options || PRESETS[0].options;

  container.innerHTML = `
    <div class="grid-2">
      <!-- Columna 1: Ruleta Interactiva -->
      <section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
          <div>
            <h2 style="margin:0;"><i class="fa-solid fa-dharmachakra" style="color:var(--brand);"></i> Ruleta de Pareja</h2>
            <p id="active-roulette-label" class="text-muted" style="margin:0.2rem 0 0 0;">
              Activa: <strong>${escapeHtml(activeRoulette?.name || 'Ruleta')}</strong> (${activeOpts.length} opciones)
            </p>
          </div>
          <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" data-action="toggle-sound">
              ${soundEnabled ? '<i class="fa-solid fa-volume-high"></i> Sonido' : '<i class="fa-solid fa-volume-xmark"></i> Silencio'}
            </button>
            <button type="button" class="btn btn-sm" data-action="open-roulettes-config">
              <i class="fa-solid fa-gear"></i> ${cachedRoulettes.length === 0 ? 'Editar Opciones' : 'Configurar Ruletas'}
            </button>
          </div>
        </div>

        <!-- Escenario de la Ruleta -->
        <div class="roulette-stage" id="roulette-stage-box">
          <div class="roulette-wrapper">
            <div class="roulette-needle" id="roulette-needle" title="Puntero">
              <svg width="34" height="44" viewBox="0 0 34 44" fill="none">
                <path d="M17 44L4 12C1.5 6.5 5.5 1 11.5 1H22.5C28.5 1 32.5 6.5 30 12L17 44Z" fill="var(--brand)" stroke="#ffffff" stroke-width="2.5" />
                <circle cx="17" cy="13" r="5" fill="#ffffff" />
              </svg>
            </div>

            <canvas id="roulette-canvas" class="roulette-canvas" width="340" height="340" data-action="spin-active-roulette" title="Haz clic para girar"></canvas>

            <button type="button" id="btn-center-spin" class="roulette-center-btn" data-action="spin-active-roulette" title="¡Girar la ruleta!">
              <span><i class="fa-solid fa-dice"></i></span>
              <span>GIRAR</span>
            </button>
          </div>

          <div style="display:flex; gap:0.5rem; justify-content:center; margin-top:0.5rem;">
            <button type="button" id="btn-main-spin" class="btn btn-primary" data-action="spin-active-roulette" style="font-size:1.05rem; padding:0.6rem 1.8rem;">
              <i class="fa-solid fa-dice"></i> ¡Girar Ruleta!
            </button>
          </div>

          <div class="roulette-winner-box" id="roulette-winner-box"></div>
        </div>
      </section>

      <!-- Columna 2: Ruletas Guardadas, Configuración y Plantillas -->
      <section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
          <h2 style="margin:0;"><i class="fa-solid fa-sliders" style="color:var(--brand);"></i> Ruletas Guardadas (${cachedRoulettes.length})</h2>
          ${
            cachedRoulettes.length > 0
              ? `<button type="button" class="btn btn-sm" data-action="open-roulettes-config"><i class="fa-solid fa-gear"></i> Configurar</button>`
              : ''
          }
        </div>

        ${
          cachedRoulettes.length === 0
            ? '<p class="text-muted" style="font-size:0.9rem;">No tienes ruletas personalizadas creadas aún. Puedes editar la ruleta actual con "Editar Opciones", usar las plantillas rápidas o crear una nueva.</p>'
            : `<div id="saved-roulettes-list" style="display:flex; flex-direction:column; gap:0.5rem; max-height:260px; overflow-y:auto; padding-right:0.25rem;">
                ${cachedRoulettes
                  .map(r => {
                    const isActive = activeRoulette?.id === r.id;
                    return `
                      <div data-roulette-card="${r.id}" class="stat-box ${isActive ? 'roulette-item-active' : ''}" style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; padding:0.55rem 0.75rem;">
                        <div style="cursor:pointer; min-width:0; flex:1;" data-action="select-roulette" data-id="${r.id}">
                          <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
                            <strong>${escapeHtml(r.name)}</strong>
                            <span data-active-badge>${
                              isActive
                                ? '<span class="badge badge-success" style="font-size:0.7rem;"><i class="fa-solid fa-bullseye"></i> En Pantalla</span>'
                                : ''
                            }</span>
                          </div>
                          <div class="text-muted" style="font-size:0.82rem; overflow-wrap:anywhere;">${r.options.map(escapeHtml).join(' · ')}</div>
                        </div>
                        <div style="display:flex; gap:0.35rem; align-items:center; flex-shrink:0;">
                          <button type="button" class="btn btn-sm" data-load-btn data-action="select-roulette" data-id="${r.id}" title="Cargar en la ruleta" ${isActive ? 'hidden' : ''}><i class="fa-solid fa-arrows-rotate"></i> Cargar</button>
                          <button type="button" class="btn btn-sm" data-action="config-roulette" data-id="${r.id}" title="Modificar opciones" aria-label="Configurar ${escapeHtml(r.name)}"><i class="fa-solid fa-gear"></i></button>
                          <button type="button" class="btn btn-sm btn-primary" data-action="spin-specific-roulette" data-id="${r.id}" title="Girar esta ruleta"><i class="fa-solid fa-dice"></i></button>
                          <button type="button" class="btn btn-sm btn-danger" data-action="delete-roulette" data-id="${r.id}" title="Eliminar ruleta"><i class="fa-solid fa-xmark"></i></button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }

        <!-- Plantillas Rápidas -->
        <div style="margin-top:1.25rem;">
          <label style="font-size:0.85rem; font-weight:700; color:var(--muted);"><i class="fa-regular fa-lightbulb"></i> Plantillas rápidas para agregar:</label>
          <div class="roulette-preset-list">
            ${PRESETS.map(
              (p, idx) => `<button type="button" class="roulette-preset-btn" data-action="apply-preset" data-preset-idx="${idx}">${escapeHtml(p.name)}</button>`
            ).join('')}
          </div>
        </div>

        <!-- Formulario: Nueva Ruleta -->
        <form id="form-new-roulette" style="margin-top:1.25rem; padding-top:1rem; border-top:1px solid var(--border);">
          <h3 style="font-size:1rem; margin-bottom:0.5rem;"><i class="fa-solid fa-plus"></i> Crear Nueva Ruleta</h3>
          <div class="field">
            <label for="roul-name">Nombre de la ruleta *</label>
            <input type="text" id="roul-name" name="name" placeholder="Ej: ¿Qué película vemos?, ¿Quién cocina hoy?" required>
          </div>
          <div class="field">
            <label for="roul-opts">Opciones separadas por coma * (mínimo 2)</label>
            <input type="text" id="roul-opts" name="options" placeholder="Ej: Comedia, Terror, Acción, Serie, Animación" required>
          </div>
          <button type="submit" class="btn btn-primary">Guardar y Cargar en la Ruleta</button>
        </form>
      </section>
    </div>

    <!-- Modal nativo de configuración y edición visual de opciones -->
    <dialog id="dialog-roulette-config" aria-labelledby="roul-config-title" closedby="any">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h2 id="roul-config-title" style="margin:0;"><i class="fa-solid fa-gear" style="color:var(--brand);"></i> Configurar Ruleta Guardada</h2>
        <button type="button" class="btn btn-sm" data-action="close-roulette-config" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <form id="form-config-roulette">
        <input type="hidden" id="roul-config-id" name="id">
        <div class="field" id="roul-config-select-field" ${cachedRoulettes.length <= 1 ? 'hidden' : ''}>
          <label for="roul-config-select">Ruleta a editar</label>
          <select id="roul-config-select">
            ${cachedRoulettes.map(r => `<option value="${r.id}">${escapeHtml(r.name)} (${r.options.length} opciones)</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="roul-config-name">Nombre de la ruleta *</label>
          <input type="text" id="roul-config-name" name="name" required autofocus>
        </div>

        <div class="field">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.4rem;">
            <label style="margin:0;">Opciones de la ruleta *</label>
            <small id="roul-config-validation" class="text-muted"></small>
          </div>
          <div id="roul-options-editor-list" class="roulette-options-editor"></div>
          <div class="roulette-add-option-bar">
            <input type="text" id="roul-new-opt-input" placeholder="Escribir nueva opción y pulsar Agregar...">
            <button type="button" class="btn btn-sm btn-primary" data-action="add-roul-option">
              <i class="fa-solid fa-plus"></i> Agregar
            </button>
          </div>
        </div>

        <details id="roul-bulk-details" class="roulette-bulk-details">
          <summary><i class="fa-solid fa-list"></i> Pegar o editar varias opciones de golpe</summary>
          <div style="margin-top:0.5rem; display:flex; flex-direction:column; gap:0.5rem;">
            <textarea id="roul-bulk-textarea" rows="3" placeholder="Una opción por línea o separadas por coma"></textarea>
            <div style="display:flex; justify-content:flex-end;">
              <button type="button" class="btn btn-sm" data-action="apply-bulk-roul-options">
                <i class="fa-solid fa-check"></i> Cargar estas opciones en la lista
              </button>
            </div>
          </div>
        </details>

        <div id="roul-config-error" class="text-danger" style="display:none; font-size:0.88rem; margin-top:0.5rem;"></div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:1rem;">
          <button type="button" id="btn-delete-editing-roulette" class="btn btn-danger btn-sm" data-action="delete-editing-roulette"><i class="fa-solid fa-trash-can"></i> Eliminar Ruleta</button>
          <div style="display:flex; gap:0.5rem;">
            <button type="button" class="btn" data-action="close-roulette-config">Cancelar</button>
            <button type="submit" id="btn-save-roulette-config" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Guardar Cambios</button>
          </div>
        </div>
      </form>
    </dialog>
  `;

  // Inicializar dibujado del lienzo tras la inserción en el DOM
  const canvas = document.getElementById('roulette-canvas');
  if (canvas) {
    drawWheel(canvas, activeOpts, currentWheelAngle);
  }

  const dialog = document.getElementById('dialog-roulette-config');
  attachLightDismissFallback(dialog);

  document.getElementById('roul-config-name')?.addEventListener('input', () => {
    updateConfigValidationUi();
  });

  const newOptInput = document.getElementById('roul-new-opt-input');
  newOptInput?.addEventListener('input', () => {
    updateConfigValidationUi();
  });
  newOptInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addPendingOptionFromInput();
    }
  });

  document.getElementById('roul-bulk-textarea')?.addEventListener('input', () => {
    bulkTextareaDirty = true;
    updateConfigValidationUi();
  });

  const selectEl = document.getElementById('roul-config-select');
  if (selectEl) {
    selectEl.addEventListener('change', () => {
      const chosen = cachedRoulettes.find(r => r.id === Number(selectEl.value));
      if (!chosen) return;
      populateConfigDialogForTarget(chosen, 'edit');
    });
  }
}

function addPendingOptionFromInput() {
  const input = document.getElementById('roul-new-opt-input');
  if (!input) return;
  const parsed = parseOptionList(input.value);
  if (parsed.length === 0) {
    input.focus();
    return;
  }
  bulkTextareaDirty = false;
  editingOptions.push(...parsed);
  input.value = '';
  renderEditingOptionsList();
  const listEl = document.getElementById('roul-options-editor-list');
  if (listEl) listEl.scrollTop = listEl.scrollHeight;
  input.focus();
}

export default {
  id: 'tools',
  render: renderToolsTab,
  unmount: () => {
    stopSpinAnimation();
  },
  actions: {
    'spin-active-roulette': (ctx) => {
      if (isSpinning) return;
      const canvas = document.getElementById('roulette-canvas');
      const opts = activeRoulette?.options || PRESETS[0].options;
      if (canvas && opts.length >= 2) {
        spinWheel(canvas, opts, winner => {
          ctx.showStatus(`¡La ruleta eligió: ${winner}!`);
        });
      }
    },
    'spin-specific-roulette': (ctx, el) => {
      if (isSpinning) return;
      const id = Number(el.dataset.id);
      const target = cachedRoulettes.find(r => r.id === id);
      if (!target || (target.options || []).length < 2) return;

      activeRoulette = target;
      syncActiveRouletteHeaderAndList();

      const canvas = document.getElementById('roulette-canvas');
      if (canvas) {
        drawWheel(canvas, target.options, currentWheelAngle);
        spinWheel(canvas, target.options, winner => {
          ctx.showStatus(`¡La ruleta "${target.name}" eligió: ${winner}!`);
        });
      }
    },
    'select-roulette': async (ctx, el) => {
      const id = Number(el.dataset.id || el.closest('[data-id]')?.dataset.id);
      const target = cachedRoulettes.find(r => r.id === id);
      if (!target) return;
      stopSpinAnimation();
      activeRoulette = target;
      await ctx.refresh();
    },
    'open-roulettes-config': () => {
      openRouletteConfigDialog(activeRoulette?.id || cachedRoulettes[0]?.id);
    },
    'config-roulette': (_ctx, el) => {
      openRouletteConfigDialog(Number(el.dataset.id));
    },
    'close-roulette-config': () => {
      const dialog = document.getElementById('dialog-roulette-config');
      if (dialog?.open) dialog.close();
    },
    'add-roul-option': () => {
      addPendingOptionFromInput();
    },
    'remove-roul-option': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= editingOptions.length) return;
      bulkTextareaDirty = false;
      editingOptions.splice(idx, 1);
      const nextFocus = Math.min(idx, editingOptions.length - 1);
      renderEditingOptionsList({ focusIdx: nextFocus >= 0 ? nextFocus : null });
    },
    'move-roul-option': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      const dir = Number(el.dataset.dir);
      const nextIdx = idx + dir;
      if (
        !Number.isInteger(idx) ||
        !Number.isInteger(nextIdx) ||
        nextIdx < 0 ||
        nextIdx >= editingOptions.length
      ) {
        return;
      }
      bulkTextareaDirty = false;
      const [item] = editingOptions.splice(idx, 1);
      editingOptions.splice(nextIdx, 0, item);
      renderEditingOptionsList({ focusIdx: nextIdx });
    },
    'apply-bulk-roul-options': () => {
      const bulkEl = document.getElementById('roul-bulk-textarea');
      if (!bulkEl) return;
      const parsed = parseOptionList(bulkEl.value);
      if (parsed.length === 0) return;
      bulkTextareaDirty = false;
      editingOptions = parsed;
      renderEditingOptionsList();
      const details = document.getElementById('roul-bulk-details');
      if (details) details.open = false;
    },
    'delete-editing-roulette': async (ctx) => {
      const id = Number(document.getElementById('roul-config-id')?.value);
      if (!id) return;
      stopSpinAnimation();
      await api(`/api/roulettes/${id}`, { method: 'DELETE' });
      const dialog = document.getElementById('dialog-roulette-config');
      if (dialog?.open) dialog.close();
      if (activeRoulette?.id === id) activeRoulette = null;
      ctx.showStatus('Ruleta eliminada.');
      await ctx.refresh();
    },
    'apply-preset': (_ctx, el) => {
      const idx = Number(el.dataset.presetIdx);
      const preset = PRESETS[idx];
      if (!preset) return;

      const nameInput = document.getElementById('roul-name');
      const optsInput = document.getElementById('roul-opts');
      if (nameInput && optsInput) {
        nameInput.value = preset.name;
        optsInput.value = preset.options.join(', ');
        nameInput.focus();
        nameInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    'toggle-sound': (ctx) => {
      soundEnabled = !soundEnabled;
      localStorage.setItem('hifa_roulette_sound', String(soundEnabled));
      ctx.showStatus(soundEnabled ? 'Sonido de ruleta activado' : 'Sonido de ruleta silenciado');
      ctx.refresh();
    },
    'delete-roulette': async (ctx, el) => {
      const id = Number(el.dataset.id);
      stopSpinAnimation();
      await api(`/api/roulettes/${id}`, { method: 'DELETE' });
      if (activeRoulette?.id === id) {
        activeRoulette = null;
      }
      ctx.showStatus('Ruleta eliminada.');
      await ctx.refresh();
    }
  },
  forms: {
    'form-new-roulette': async (ctx, data, form) => {
      if (isSavingRoulette) return;
      const name = String(data.name || '').trim();
      const rawOpts = String(data.options || '')
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
      if (!name || rawOpts.length < 2) {
        ctx.showStatus('Ingresa un nombre y al menos 2 opciones válidas.', true);
        return;
      }
      isSavingRoulette = true;
      const submitBtn = form?.querySelector('button[type="submit"]');
      const prevHtml = submitBtn ? submitBtn.innerHTML : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando...';
      }
      stopSpinAnimation();
      try {
        const res = await api('/api/roulettes', {
          method: 'POST',
          headers: { 'X-Idempotency-Key': createIdempotencyKey() },
          body: { name, options: rawOpts }
        });
        activeRoulette = res.roulette || { id: res.id, name, options: rawOpts };
        ctx.showStatus(
          res.deduplicated
            ? `La ruleta "${activeRoulette.name}" ya existía; se cargó en pantalla.`
            : `Ruleta "${activeRoulette.name}" creada y cargada en pantalla.`
        );
        await ctx.refresh();
      } finally {
        isSavingRoulette = false;
        if (submitBtn && submitBtn.isConnected) {
          submitBtn.innerHTML = prevHtml;
          submitBtn.disabled = false;
        }
      }
    },
    'form-config-roulette': async (ctx, data) => {
      if (isSavingRoulette) return;
      const errEl = document.getElementById('roul-config-error');
      const saveBtn = document.getElementById('btn-save-roulette-config');
      const name = String(data.name || '').trim();
      const validOpts = getValidEditingOptions({ commitPending: true });

      if (!name || validOpts.length < 2) {
        if (errEl) {
          errEl.textContent = 'Debes indicar un nombre y al menos 2 opciones válidas.';
          errEl.style.display = 'block';
        }
        return;
      }

      isSavingRoulette = true;
      const prevHtml = saveBtn ? saveBtn.innerHTML : '';
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando...';
      }

      stopSpinAnimation();
      const id = Number(data.id);
      let savedRoulette = null;
      let wasDeduplicated = false;

      try {
        if (editingMode === 'create' || !id) {
          const res = await api('/api/roulettes', {
            method: 'POST',
            headers: { 'X-Idempotency-Key': createIdempotencyKey() },
            body: { name, options: validOpts }
          });
          savedRoulette = res.roulette || { id: res.id, name, options: validOpts };
          wasDeduplicated = Boolean(res.deduplicated);
        } else {
          const res = await api(`/api/roulettes/${id}`, {
            method: 'PUT',
            body: { name, options: validOpts }
          });
          savedRoulette = res.roulette || { id, name, options: validOpts };
        }
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message;
          errEl.style.display = 'block';
        }
        throw err;
      } finally {
        isSavingRoulette = false;
        if (saveBtn && saveBtn.isConnected) {
          saveBtn.innerHTML = prevHtml;
          updateConfigValidationUi();
        }
      }

      activeRoulette = savedRoulette;
      const dialog = document.getElementById('dialog-roulette-config');
      if (dialog?.open) dialog.close();
      ctx.showStatus(
        wasDeduplicated
          ? `La ruleta "${savedRoulette.name}" ya existía; se cargó en pantalla.`
          : `Ruleta "${savedRoulette.name}" actualizada y cargada en pantalla.`
      );
      await ctx.refresh();
    }
  }
};
