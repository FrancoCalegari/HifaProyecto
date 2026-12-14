import { state } from '../core/state.js';
import { escapeHtml, showStatus } from '../core/utils.js';

export const BUG_REPORT_EMAIL = 'francocalegari55@gmail.com';

const capturedRuntimeErrors = [];
let errorListenersBound = false;

/**
 * Registra los últimos errores de ejecución en memoria (máx. 5) para adjuntarlos
 * opcionalmente al reporte de errores sin exponer credenciales.
 */
export function initErrorCapture() {
  if (errorListenersBound) return;
  errorListenersBound = true;

  window.addEventListener('error', event => {
    const msg = String(event?.message || 'Error inesperado').slice(0, 220);
    const src = event?.filename ? `${String(event.filename).split('/').pop()}:${event.lineno || 0}` : 'runtime';
    capturedRuntimeErrors.unshift(`[${new Date().toISOString().slice(11, 19)}] ${msg} (${src})`);
    if (capturedRuntimeErrors.length > 5) capturedRuntimeErrors.length = 5;
  });

  window.addEventListener('unhandledrejection', event => {
    const reason = event?.reason;
    const msg = String(reason?.message || reason || 'Promesa rechazada').slice(0, 220);
    capturedRuntimeErrors.unshift(`[${new Date().toISOString().slice(11, 19)}] Async: ${msg}`);
    if (capturedRuntimeErrors.length > 5) capturedRuntimeErrors.length = 5;
  });
}

const REPORT_TYPES = [
  { value: 'Error / Bug', label: '🐛 Reportar un Error (Bug)' },
  { value: 'Mejora / Sugerencia', label: '💡 Proponer una Mejora' },
  { value: 'Feedback General', label: '💬 Feedback General' }
];

const MODULE_OPTIONS = [
  'Inicio / Dashboard',
  'Economía y Billeteras',
  'Listas, Productos y Escáner',
  'Tareas y Calendario',
  'Juegos (Dado Kamasutra)',
  'Ciclo Menstrual',
  'Notitas, Metas, Antojos y Planes',
  'App Android',
  'Login / Registro / Cuenta',
  'Otro'
];

function buildTechnicalDiagnostics() {
  const lines = [
    `Plataforma Web: ${window.location.origin}${window.location.pathname}`,
    `Sección activa: ${state.activeTab || 'landing/auth'}`,
    `Resolución: ${window.innerWidth}x${window.innerHeight}`,
    `Navegador: ${navigator.userAgent}`,
    `Idioma: ${navigator.language || 'es'} · Fecha: ${new Date().toISOString()}`
  ];
  if (state.user?.email) {
    lines.push(`Usuario: ${state.user.first_name || ''} (${state.user.email})`);
  }
  if (capturedRuntimeErrors.length > 0) {
    lines.push('Últimos errores detectados:');
    capturedRuntimeErrors.forEach(err => lines.push(`  - ${err}`));
  }
  return lines.join('\n');
}

export function buildMailLinksFromForm(form) {
  const type = String(form?.reportType?.value || 'Error / Bug').trim();
  const moduleName = String(form?.moduleName?.value || 'General').trim();
  const title = String(form?.title?.value || '').trim();
  const description = String(form?.description?.value || '').trim();
  const includeDiag = Boolean(form?.includeDiagnostics?.checked);

  const tag = type.startsWith('Error') ? '[BUG]' : type.startsWith('Mejora') ? '[MEJORA]' : '[FEEDBACK]';
  const subject = `${tag} Hifa Parejas (${moduleName}): ${title || 'Reporte de usuario'}`;

  const bodyParts = [
    `Tipo: ${type}`,
    `Módulo: ${moduleName}`,
    '',
    'Descripción:',
    description || '(Sin descripción adicional)'
  ];

  if (includeDiag) {
    bodyParts.push('', '--- Diagnóstico técnico ---', buildTechnicalDiagnostics());
  }

  const body = bodyParts.join('\n');
  const mailtoUrl = `mailto:${BUG_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(BUG_REPORT_EMAIL)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return {
    subject,
    body,
    fullText: `Para: ${BUG_REPORT_EMAIL}\nAsunto: ${subject}\n\n${body}`,
    mailtoUrl,
    gmailUrl
  };
}

function triggerEmailClient(mailtoUrl) {
  const link = document.createElement('a');
  link.href = mailtoUrl;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function renderBugReportFormHtml({ prefix = 'fb', compact = false } = {}) {
  const activeTabLabel =
    state.activeTab === 'games'
      ? 'Juegos (Dado Kamasutra)'
      : state.activeTab === 'economy'
        ? 'Economía y Billeteras'
        : state.activeTab === 'lists'
          ? 'Listas, Productos y Escáner'
          : state.activeTab === 'cycle'
            ? 'Ciclo Menstrual'
            : state.activeTab === 'tasks' || state.activeTab === 'calendar'
              ? 'Tareas y Calendario'
              : 'Inicio / Dashboard';

  return `
    <form id="${prefix}-bug-report-form" class="bug-report-form" data-prefix="${escapeHtml(prefix)}">
      <div class="grid-2">
        <div class="field">
          <label for="${prefix}-report-type">Tipo de mensaje *</label>
          <select id="${prefix}-report-type" name="reportType" required>
            ${REPORT_TYPES.map(t => `<option value="${escapeHtml(t.value)}">${escapeHtml(t.label)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="${prefix}-report-module">Sección / Módulo</label>
          <select id="${prefix}-report-module" name="moduleName">
            ${MODULE_OPTIONS.map(m => `<option value="${escapeHtml(m)}" ${m === activeTabLabel ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="field">
        <label for="${prefix}-report-title">Resumen corto *</label>
        <input type="text" id="${prefix}-report-title" name="title" maxlength="140" placeholder="Ej: No se abre el escáner en Android / Sugerencia para Listas" required>
      </div>

      <div class="field">
        <label for="${prefix}-report-desc">Detalle del error o mejora *</label>
        <textarea id="${prefix}-report-desc" name="description" rows="${compact ? 4 : 5}" placeholder="Cuéntanos qué pasó, qué esperabas que ocurra o qué mejora te gustaría ver en Hifa..." required></textarea>
      </div>

      <div class="field">
        <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-weight:500;">
          <input type="checkbox" id="${prefix}-report-diag" name="includeDiagnostics" checked style="width:1.1rem; height:1.1rem; margin:0;">
          <span>Incluir diagnóstico técnico (navegador, pantalla${capturedRuntimeErrors.length > 0 ? ` y ${capturedRuntimeErrors.length} error(es) reciente(s)` : ''})</span>
        </label>
      </div>

      <div style="display:flex; gap:0.5rem; flex-wrap:wrap; align-items:center; margin-top:0.5rem;">
        <button type="submit" class="btn btn-primary">
          <i class="fa-solid fa-envelope-open-text" aria-hidden="true"></i> Abrir App de Correo
        </button>
        <button type="button" class="btn" data-feedback-gmail="${escapeHtml(prefix)}">
          <i class="fa-brands fa-google" aria-hidden="true"></i> Gmail Web
        </button>
        <button type="button" class="btn" data-feedback-copy="${escapeHtml(prefix)}">
          <i class="fa-regular fa-copy" aria-hidden="true"></i> Copiar reporte
        </button>
        <span id="${prefix}-copy-status" class="text-muted" role="status" aria-live="polite" style="font-size:0.85rem;"></span>
      </div>

      <p class="text-muted" style="margin:0.65rem 0 0; font-size:0.86rem;">
        Destino directo: <a href="mailto:${BUG_REPORT_EMAIL}"><strong>${BUG_REPORT_EMAIL}</strong></a>
      </p>
    </form>
  `;
}

function wireBugReportFormEvents(rootEl, prefix) {
  const form = document.getElementById(`${prefix}-bug-report-form`);
  if (!form || form.dataset.wired === '1') return;
  form.dataset.wired = '1';

  form.addEventListener('submit', e => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const { mailtoUrl } = buildMailLinksFromForm(form);
    triggerEmailClient(mailtoUrl);
    showStatus(`Abriendo tu aplicación de correo para enviar a ${BUG_REPORT_EMAIL}...`);
  });

  rootEl.querySelector(`[data-feedback-gmail="${prefix}"]`)?.addEventListener('click', () => {
    if (!form.reportValidity()) return;
    const { gmailUrl } = buildMailLinksFromForm(form);
    window.open(gmailUrl, '_blank', 'noopener,noreferrer');
    showStatus('Abriendo redacción en Gmail Web.');
  });

  rootEl.querySelector(`[data-feedback-copy="${prefix}"]`)?.addEventListener('click', async btnEv => {
    const btn = btnEv.currentTarget;
    const statusEl = document.getElementById(`${prefix}-copy-status`);
    const { fullText } = buildMailLinksFromForm(form);
    try {
      await navigator.clipboard.writeText(fullText);
      if (statusEl) statusEl.textContent = '¡Reporte copiado!';
      if (btn) btn.setAttribute('data-copied', '');
      showStatus(`Reporte copiado al portapapeles (para ${BUG_REPORT_EMAIL}).`);
    } catch {
      if (statusEl) statusEl.textContent = 'No se pudo copiar';
      showStatus('No se pudo acceder al portapapeles. Usa el botón de correo.', true);
    }
  });
}

/**
 * Inicializa el modal global de Bug Report accesible desde el footer (incluso antes de iniciar sesión).
 */
export function initGlobalBugReportModal() {
  const openBtn = document.getElementById('btn-footer-bug-report');
  const dialog = document.getElementById('dialog-bug-report');
  const body = document.getElementById('dialog-bug-report-body');
  const closeBtn = document.getElementById('btn-close-bug-report-dialog');
  if (!dialog || !body) return;

  const openModal = () => {
    body.innerHTML = renderBugReportFormHtml({ prefix: 'modal', compact: true });
    wireBugReportFormEvents(body, 'modal');
    if (!dialog.open) dialog.showModal();
  };

  openBtn?.addEventListener('click', openModal);
  closeBtn?.addEventListener('click', () => {
    if (dialog.open) dialog.close();
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    dialog.addEventListener('click', ev => {
      if (ev.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= ev.clientY &&
        ev.clientY <= rect.top + rect.height &&
        rect.left <= ev.clientX &&
        ev.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }
}

export function renderFeedbackTab(container) {
  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:1rem;">
      <section class="card" style="border-inline-start: 4px solid #f59e0b; margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
          <div>
            <h2 style="margin:0; display:flex; align-items:center; gap:0.5rem;">
              <i class="fa-solid fa-bug" style="color:#f59e0b;" aria-hidden="true"></i> Bug Report & Feedback
            </h2>
            <p class="text-muted" style="margin:0.25rem 0 0 0;">
              ¿Encontraste un error o se te ocurrió una mejora para Hifa Parejas? Envíanos tu reporte directo por correo a <strong>${BUG_REPORT_EMAIL}</strong>.
            </p>
          </div>
          <a class="btn btn-sm" href="mailto:${BUG_REPORT_EMAIL}?subject=${encodeURIComponent('[Hifa Parejas] Bug Report / Feedback')}">
            <i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Correo rápido
          </a>
        </div>
      </section>

      <div class="grid-2" style="align-items:start;">
        <section class="card" style="margin:0;">
          <h3 style="margin-top:0;"><i class="fa-solid fa-pen-to-square" style="color:var(--brand);" aria-hidden="true"></i> Redactar Reporte o Sugerencia</h3>
          ${renderBugReportFormHtml({ prefix: 'tab', compact: false })}
        </section>

        <section class="card" style="margin:0;">
          <h3 style="margin-top:0;"><i class="fa-solid fa-stethoscope" style="color:var(--ok);" aria-hidden="true"></i> Qué ayuda a resolverlo más rápido</h3>
          <ul class="text-muted" style="margin:0; padding-left:1.15rem; display:flex; flex-direction:column; gap:0.45rem; font-size:0.92rem;">
            <li>Indica en qué pantalla estabas (Web, Android o Widget).</li>
            <li>Describe brevemente los pasos que realizaste antes del error.</li>
            <li>Si es una idea o mejora nueva, cuéntanos cómo te gustaría usarla en pareja.</li>
            <li>Al tocar <strong>Abrir App de Correo</strong> se abrirá tu app de email predeterminada con destinatario, asunto y diagnóstico listos.</li>
          </ul>
          ${
            capturedRuntimeErrors.length > 0
              ? `<div class="stat-box" style="margin-top:0.85rem;">
                  <strong style="font-size:0.85rem;"><i class="fa-solid fa-triangle-exclamation" style="color:#f59e0b;"></i> Errores capturados en esta sesión (${capturedRuntimeErrors.length})</strong>
                  <pre style="margin:0.4rem 0 0; font-size:0.75rem; white-space:pre-wrap; color:var(--muted);">${escapeHtml(capturedRuntimeErrors.join('\n'))}</pre>
                </div>`
              : `<div class="stat-box" style="margin-top:0.85rem;">
                  <span class="badge badge-success"><i class="fa-solid fa-circle-check"></i> Sin errores JS detectados en esta sesión</span>
                </div>`
          }
        </section>
      </div>
    </div>
  `;

  wireBugReportFormEvents(container, 'tab');
}

export default {
  id: 'feedback',
  render: renderFeedbackTab
};
