import { getCurrentFeature } from './router.js';
import { initMobileDrawer } from './mobile-nav.js';

export function initEvents(ctx) {
  initMobileDrawer(ctx);
  // Navegación en la barra lateral
  document.getElementById('nav-list')?.addEventListener('click', e => {
    const btn = e.target.closest('.nav-btn');
    if (!btn || !btn.dataset.tab) return;
    ctx.goto(btn.dataset.tab);
  });

  // Clicks delegados a nivel de documento (captura modales nativos en Top Layer y contenido activo)
  document.addEventListener('click', async e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    try {
      if (action === 'goto-tab') {
        return ctx.goto(btn.dataset.tab);
      }
      if (action === 'go-couple') {
        return ctx.goto('couple');
      }
      if (action === 'open-setup-dialog') {
        return ctx.openSetup();
      }

      const feature = getCurrentFeature();
      if (feature?.actions?.[action]) {
        return await feature.actions[action](ctx, btn);
      }
    } catch (err) {
      ctx.showStatus(err.message, true);
    }
  });

function findFormHandler(form, ctx) {
  const current = getCurrentFeature();
  const candidates = current ? [current, ...(ctx.features || []).filter(f => f !== current)] : ctx.features || [];
  const formId = form.getAttribute('id') || '';

  for (const feature of candidates) {
    if (!feature?.forms) continue;
    if (formId && feature.forms[formId]) return feature.forms[formId];
    for (const cls of form.classList) {
      if (feature.forms[cls]) return feature.forms[cls];
    }
  }
  return null;
}

  // Submits delegados en formularios (document-level para capturar modales nativos y formularios por clase o id)
  document.addEventListener('submit', async e => {
    const form = e.target.closest('form') || e.target;
    if (!form || form.tagName !== 'FORM') return;
    // Usar getAttribute('id') porque controles hijos como <input name="id"> sombrean form.id en DOM
    const formId = form.getAttribute('id') || '';
    if (
      formId === 'form-login' ||
      formId === 'form-register' ||
      formId === 'form-setup' ||
      formId.startsWith('form-admin-')
    ) {
      return;
    }

    const handler = findFormHandler(form, ctx);
    if (!handler) return;

    e.preventDefault();
    if (form.dataset.submitting === '1') return;

    form.dataset.submitting = '1';
    form.setAttribute('aria-busy', 'true');
    const submitButtons = Array.from(form.querySelectorAll('button[type="submit"], input[type="submit"]'));
    const prevDisabled = submitButtons.map(btn => btn.disabled);
    submitButtons.forEach(btn => {
      btn.disabled = true;
    });

    const fd = new FormData(form);
    const data = Object.fromEntries(fd.entries());

    try {
      return await handler(ctx, data, form);
    } catch (err) {
      console.error('Error al procesar formulario:', err);
      ctx.showStatus(err.message, true);
    } finally {
      delete form.dataset.submitting;
      form.removeAttribute('aria-busy');
      submitButtons.forEach((btn, idx) => {
        if (btn.isConnected) btn.disabled = prevDisabled[idx];
      });
    }
  });

  // Changes delegados a nivel de documento (para checkboxes de markdown, listas, etc.)
  document.addEventListener('change', async e => {
    const feature = getCurrentFeature();
    if (!feature?.changes) return;

    try {
      for (const [selector, handler] of Object.entries(feature.changes)) {
        if (e.target.matches(selector)) {
          return await handler(ctx, e.target);
        }
      }
    } catch (err) {
      ctx.showStatus(err.message, true);
    }
  });
}

