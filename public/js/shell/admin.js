import { state } from '../core/state.js';
import { api } from '../core/api.js';
import { escapeHtml, showStatus } from '../core/utils.js';
import { bootstrap } from './session.js';
import { renderAdminProductsEconomySection, bindAdminProductsEconomyEvents } from './admin-products.js';

let adminCtx = null;
let activeAdminTab = 'overview'; // 'overview' | 'products' | 'engine' | 'users'

export function isAdminRoute() {
  return window.location.pathname === '/admin';
}

export function enterAdminView() {
  history.pushState(null, '', '/admin');
  renderAdminView();
}

export function exitAdminView() {
  history.pushState(null, '', '/');
  document.getElementById('admin-view').hidden = true;
  bootstrap();
}

export async function renderAdminView() {
  const adminView = document.getElementById('admin-view');
  if (!adminView) return;

  // Ocultar vistas de usuario estándar
  document.getElementById('auth-view').hidden = true;
  document.getElementById('app-shell').hidden = true;
  document.getElementById('couple-badge').hidden = true;
  adminView.hidden = false;

  // Caso 1: No autenticado o el usuario autenticado no es admin
  if (!state.token || !state.user || state.user.role !== 'admin') {
    renderAdminLoginForm(adminView);
    return;
  }

  // Caso 2: Autenticado como Administrador
  try {
    const data = await api('/api/admin/overview');
    renderAdminDashboard(adminView, data);
  } catch (err) {
    if (err.message?.includes('restringido') || err.message?.includes('autenticado')) {
      renderAdminLoginForm(adminView, 'Tu sesión actual no tiene rol de administrador. Inicia sesión con la cuenta de administrador.');
    } else {
      adminView.innerHTML = `<section class="card text-danger"><p>Error al cargar el panel de administración: ${escapeHtml(err.message)}</p></section>`;
    }
  }
}

function renderAdminLoginForm(container, customMsg = '') {
  container.innerHTML = `
    <div style="max-width:440px; margin: 3rem auto; padding: 1rem;">
      <div class="card" style="box-shadow:0 12px 36px rgba(0,0,0,0.25); border-color:var(--brand);">
        <div style="text-align:center; margin-bottom:1.5rem;">
          <span style="font-size:2.8rem; color:var(--brand); display:inline-block; margin-bottom:0.4rem;">
            <i class="fa-solid fa-shield-halved"></i>
          </span>
          <h2 style="margin:0.5rem 0 0.25rem;">Panel de Administración</h2>
          <p class="text-muted" style="font-size:0.9rem; margin:0;">
            Configuración del motor de base de datos y administración global de Hifa SaaS.
          </p>
        </div>

        ${
          customMsg
            ? `<div class="card text-danger" style="margin-bottom:1rem; padding:0.5rem 0.75rem; border-color:var(--danger); background:rgba(255,0,0,0.08); font-size:0.9rem;">
                ${escapeHtml(customMsg)}
              </div>`
            : ''
        }
        <div id="admin-login-error" class="card text-danger" style="display:none; margin-bottom:1rem; padding:0.5rem 0.75rem; border-color:var(--danger); background:rgba(255,0,0,0.08); font-size:0.9rem;"></div>

        <form id="form-admin-login">
          <div class="field">
            <label for="admin-email">Correo de Administrador</label>
            <input type="email" id="admin-email" name="email" placeholder="admin@tudominio.com" required autocomplete="username">
          </div>
          <div class="field">
            <label for="admin-password">Contraseña</label>
            <input type="password" id="admin-password" name="password" placeholder="••••••••" required autocomplete="current-password">
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%; margin-top:0.5rem; padding:0.6rem;">
            <i class="fa-solid fa-lock"></i> Entrar como Administrador
          </button>
        </form>

        <div style="text-align:center; margin-top:1.25rem;">
          <button type="button" class="btn btn-sm" id="btn-admin-to-app">
            <i class="fa-solid fa-arrow-left"></i> Volver a la App de Parejas
          </button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('form-admin-login')?.addEventListener('submit', async e => {
    e.preventDefault();
    const errBox = document.getElementById('admin-login-error');
    if (errBox) errBox.style.display = 'none';

    try {
      const fd = new FormData(e.target);
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: Object.fromEntries(fd.entries())
      });

      if (res.user?.role !== 'admin') {
        throw new Error('La cuenta ingresada no tiene rol de Administrador.');
      }

      state.token = res.token;
      state.user = res.user;
      localStorage.setItem('hifa_token', res.token);
      showStatus('Acceso concedido al Panel de Administración.');
      await renderAdminView();
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.style.display = 'block';
      } else {
        showStatus(err.message, true);
      }
    }
  });

  document.getElementById('btn-admin-to-app')?.addEventListener('click', () => {
    exitAdminView();
  });
}

function renderAiConfigCard(config) {
  const aiProvider = config.ai_provider || 'spideria';
  const spiderAiModel = config.spider_ai_model || '';
  const hasDedicatedSpiderAiKey = Boolean((config.spider_ai_apikey || '').trim());
  const hasGeneralSpiderKey = Boolean((config.spiderapikey || '').trim());
  const hasGeminiKey = Boolean((config.gemini_apikey || '').trim());
  const geminiModel = config.gemini_model || 'gemini-2.5-flash';

  const activeBadge =
    aiProvider === 'gemini'
      ? `<span class="badge badge-success"><i class="fa-solid fa-sparkles"></i> Gemini (${escapeHtml(geminiModel)})</span>`
      : aiProvider === 'local'
        ? '<span class="badge"><i class="fa-solid fa-microchip"></i> HifaIA Local Contextual</span>'
        : `<span class="badge badge-success"><i class="fa-solid fa-robot"></i> SpiderWeb IA (${escapeHtml(spiderAiModel || 'Auto')})</span>`;

  return `
      <!-- Configuración de Inteligencia Artificial (SpiderWeb IA / Google Gemini) -->
      <section class="card" style="border-left: 4px solid #8b5cf6;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
          <h2 style="margin:0;"><i class="fa-solid fa-robot"></i> Configuración de Inteligencia Artificial</h2>
          ${activeBadge}
        </div>
        <p class="text-muted" style="margin:0.4rem 0 0 0;">
          Elige qué motor de IA genera las sugerencias inteligentes (planes de citas, ideas personalizadas) y qué modelo y API Key utiliza.
        </p>

        <form id="form-admin-ai" style="margin-top:1rem;">
          <div class="field">
            <label for="adm-ai-provider">Proveedor de IA Activo *</label>
            <select id="adm-ai-provider" name="ai_provider">
              <option value="spideria" ${aiProvider === 'spideria' ? 'selected' : ''}>SpiderWeb IA (/ia/models y /ia/chat)</option>
              <option value="gemini" ${aiProvider === 'gemini' ? 'selected' : ''}>Google Gemini API (generativelanguage.googleapis.com)</option>
              <option value="local" ${aiProvider === 'local' ? 'selected' : ''}>Solo HifaIA Local Contextual (sin API externa)</option>
            </select>
          </div>

          <div id="adm-ai-spider-panel" class="stat-box" style="margin-top:0.75rem; ${aiProvider === 'spideria' ? '' : 'opacity:0.75;'}">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">
              <strong><i class="fa-solid fa-spider"></i> SpiderWeb IA</strong>
              <small class="text-muted">
                ${
                  hasDedicatedSpiderAiKey
                    ? 'Usando API Key dedicada de IA'
                    : hasGeneralSpiderKey
                      ? 'Heredando spiderapikey general configurada arriba'
                      : 'Sin API Key configurada'
                }
              </small>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="adm-spider-ai-apikey">API Key para SpiderWeb IA (opcional)</label>
                <div style="display:flex; gap:0.4rem;">
                  <input type="password" id="adm-spider-ai-apikey" name="spider_ai_apikey" value="${escapeHtml(config.spider_ai_apikey || '')}" placeholder="Vacío = usar spiderapikey general" style="flex:1;">
                  <button type="button" class="btn btn-sm" data-toggle-secret="adm-spider-ai-apikey" title="Mostrar u ocultar clave"><i class="fa-solid fa-eye"></i></button>
                </div>
              </div>
              <div class="field">
                <label for="adm-spider-ai-model">Modelo de SpiderWeb IA</label>
                <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                  <select id="adm-spider-ai-model" name="spider_ai_model" style="flex:1; min-width:180px;">
                    <option value="" ${!spiderAiModel ? 'selected' : ''}>Automático (primer modelo disponible)</option>
                    ${spiderAiModel ? `<option value="${escapeHtml(spiderAiModel)}" selected>${escapeHtml(spiderAiModel)} (guardado)</option>` : ''}
                  </select>
                  <button type="button" class="btn btn-sm" id="btn-admin-load-ai-models">
                    <i class="fa-solid fa-rotate"></i> Cargar modelos
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div id="adm-ai-gemini-panel" class="stat-box" style="margin-top:0.75rem; ${aiProvider === 'gemini' ? '' : 'opacity:0.75;'}">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">
              <strong><i class="fa-solid fa-wand-magic-sparkles"></i> Google Gemini API</strong>
              <small class="text-muted">${hasGeminiKey ? 'API Key de Gemini configurada' : 'Ingresa una API Key de Google AI Studio'}</small>
            </div>
            <div class="grid-2">
              <div class="field">
                <label for="adm-gemini-apikey">API Key de Gemini (GEMINI_API_KEY)</label>
                <div style="display:flex; gap:0.4rem;">
                  <input type="password" id="adm-gemini-apikey" name="gemini_apikey" value="${escapeHtml(config.gemini_apikey || '')}" placeholder="AIza..." style="flex:1;">
                  <button type="button" class="btn btn-sm" data-toggle-secret="adm-gemini-apikey" title="Mostrar u ocultar clave"><i class="fa-solid fa-eye"></i></button>
                </div>
              </div>
              <div class="field">
                <label for="adm-gemini-model">Modelo de Gemini</label>
                <input type="text" id="adm-gemini-model" name="gemini_model" list="adm-gemini-models-list" value="${escapeHtml(geminiModel)}" placeholder="gemini-2.5-flash">
                <datalist id="adm-gemini-models-list">
                  <option value="gemini-2.5-flash">
                  <option value="gemini-2.5-pro">
                  <option value="gemini-2.0-flash">
                  <option value="gemini-1.5-flash">
                </datalist>
              </div>
            </div>
          </div>

          <div id="admin-ai-output" class="stat-box" style="display:none; margin-block:0.75rem; font-family:monospace; font-size:0.85rem; word-break:break-word;"></div>

          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:1rem;">
            <button type="button" class="btn" id="btn-admin-test-ai"><i class="fa-solid fa-flask"></i> Probar IA Activa</button>
            <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Guardar Configuración de IA</button>
          </div>
        </form>
      </section>
  `;
}

function setAdminTab(tabName) {
  const validTabs = ['overview', 'products', 'engine', 'users'];
  activeAdminTab = validTabs.includes(tabName) ? tabName : 'overview';
  validTabs.forEach(t => {
    const panel = document.getElementById(`admin-panel-${t}`);
    if (panel) panel.hidden = t !== activeAdminTab;
  });
  document.querySelectorAll('[data-admin-tab]').forEach(btn => {
    const active = btn.dataset.adminTab === activeAdminTab;
    btn.classList.toggle('btn-primary', active);
    btn.setAttribute('aria-selected', String(active));
  });
}

function formatBytesLabel(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function renderMobileReleasesRows(releases = []) {
  if (!Array.isArray(releases) || releases.length === 0) {
    return '<p class="text-muted" style="margin:0;">Aún no hay versiones APK registradas. Sincroniza desde GitHub o publica una manualmente.</p>';
  }
  return `
    <div class="table-wrapper" style="max-block-size:280px;">
      <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
        <thead>
          <tr style="border-bottom:1px solid var(--border); text-align:left;">
            <th style="padding:0.45rem;">Versión</th>
            <th style="padding:0.45rem;">Canal / Estado</th>
            <th style="padding:0.45rem;">Tamaño / Descargas</th>
            <th style="padding:0.45rem;">Origen</th>
            <th style="padding:0.45rem; text-align:right;">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${releases
            .map(
              r => `
            <tr style="border-bottom:1px solid var(--border); ${r.isActive ? '' : 'opacity:0.6;'}">
              <td style="padding:0.45rem;">
                <strong>v${escapeHtml(r.versionName)}</strong> <small class="text-muted">(build ${Number(r.versionCode)})</small>
                ${r.mandatory ? '<span class="badge badge-danger">Obligatoria</span>' : ''}
                ${r.minSupportedVersionCode > 1 ? `<br><small class="text-muted">Mín. build: ${Number(r.minSupportedVersionCode)}</small>` : ''}
                ${r.sha256 ? `<br><small class="text-muted" title="${escapeHtml(r.sha256)}">SHA-256: <code>${escapeHtml(r.sha256.slice(0, 12))}…</code></small>` : ''}
              </td>
              <td style="padding:0.45rem;">
                <span class="badge">${escapeHtml(r.channel)}</span>
                <span class="badge ${r.isActive ? 'badge-success' : ''}">${r.isActive ? 'Activa' : 'Inactiva'}</span>
              </td>
              <td style="padding:0.45rem;">
                <span>${formatBytesLabel(r.sizeBytes)}</span><br>
                <small class="text-muted">${Number(r.downloadsCount || 0)} descargas</small>
              </td>
              <td style="padding:0.45rem;">
                <code>${escapeHtml(r.source || 'manual')}</code><br>
                <a href="${escapeHtml(r.apkUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:0.78rem;">Ver APK</a>
              </td>
              <td style="padding:0.45rem; text-align:right; white-space:nowrap;">
                <button type="button" class="btn btn-sm" data-mobile-toggle="${r.id}" data-active="${r.isActive ? '1' : '0'}" title="${r.isActive ? 'Desactivar (rollback)' : 'Reactivar versión'}">
                  <i class="fa-solid ${r.isActive ? 'fa-pause' : 'fa-play'}"></i>
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-mobile-delete="${r.id}" title="Eliminar versión">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderAdminDashboard(container, data) {
  const { config, stats, users, cloudSync, backups = [], productsEconomy, mobileUpdates = {} } = data;
  const prodSummary = productsEconomy?.summary || {};
  const mobileLatest = mobileUpdates?.latest || null;
  const mobileReleases = Array.isArray(mobileUpdates?.releases) ? mobileUpdates.releases : [];
  const mobileRepo = mobileUpdates?.githubRepo || 'FrancoCalegari/HIfa-Couple-App';

  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:1rem; max-width:1180px; margin: 1rem auto; padding: 0 1rem;">
      <!-- Barra superior de Administración -->
      <section class="card" style="border-left: 4px solid var(--brand); margin-bottom:0;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem;">
          <div>
            <h2 style="margin:0; display:flex; align-items:center; gap:0.5rem;">
              <span style="color:#f59e0b;"><i class="fa-solid fa-crown"></i></span> Panel de Administración Hifa SaaS
            </h2>
            <p class="text-muted" style="margin:0.25rem 0 0 0;">
              Sesión activa: <strong>${escapeHtml(state.user.email)}</strong> · Rol: <span class="badge badge-success"><i class="fa-solid fa-shield"></i> Administrador</span>
            </p>
          </div>
          <div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btn-admin-exit"><i class="fa-solid fa-heart" style="color:var(--brand);"></i> Ir a la App de Parejas</button>
            <button type="button" class="btn btn-sm btn-danger" id="btn-admin-logout"><i class="fa-solid fa-arrow-right-from-bracket"></i> Salir</button>
          </div>
        </div>
      </section>

      <!-- Métricas globales del SaaS siempre visibles -->
      <div class="grid-4">
        <div class="stat-box">
          <span class="text-muted"><i class="fa-solid fa-users"></i> Usuarios / Parejas</span>
          <strong style="font-size:1.45rem; color:var(--brand);">${stats.usersCount} <small style="font-size:0.85rem; color:var(--ok);">(${stats.couplesCount} parejas)</small></strong>
          <small class="text-muted">Billeteras: ${stats.walletsCount} · Mov.: ${stats.transactionsCount}</small>
        </div>
        <div class="stat-box">
          <span class="text-muted"><i class="fa-solid fa-boxes-stacked"></i> Catálogo Productos</span>
          <strong style="font-size:1.45rem; color:#ec4899;">${Number(prodSummary.publicProductsCount || 0)} públicos</strong>
          <small class="text-muted">Total: ${Number(prodSummary.totalProducts || 0)} · Admin: ${Number(prodSummary.adminCatalogCount || 0)}</small>
        </div>
        <div class="stat-box">
          <span class="text-muted"><i class="fa-solid fa-cloud"></i> Entorno y Nube</span>
          <strong style="font-size:1.15rem;">${cloudSync?.isVercel ? 'Vercel Prod' : 'Node Local'}</strong>
          <small class="text-muted">Sync: ${cloudSync?.lastSync ? escapeHtml(cloudSync.lastSync.replace('T', ' ').slice(0, 16)) : 'Automática'}</small>
        </div>
        <div class="stat-box">
          <span class="text-muted"><i class="fa-solid fa-database"></i> Motor DB / Storage</span>
          <strong style="font-size:1.15rem; text-transform:uppercase;">${escapeHtml(config.db_mode || 'local')}</strong>
          <small class="text-muted">Archivos: ${escapeHtml(config.storage_mode || 'local')}</small>
        </div>
      </div>

      <!-- Barra de Navegación por Secciones del Admin -->
      <nav class="admin-tabs-bar" role="tablist" aria-label="Herramientas del Administrador">
        <button type="button" class="btn ${activeAdminTab === 'overview' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeAdminTab === 'overview'}" data-admin-tab="overview">
          <i class="fa-solid fa-cloud"></i> Nube, Backups & Demo
        </button>
        <button type="button" class="btn ${activeAdminTab === 'products' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeAdminTab === 'products'}" data-admin-tab="products">
          <i class="fa-solid fa-chart-line"></i> Productos & Economía (${Number(prodSummary.totalProducts || 0)})
        </button>
        <button type="button" class="btn ${activeAdminTab === 'engine' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeAdminTab === 'engine'}" data-admin-tab="engine">
          <i class="fa-solid fa-gear"></i> Motor DB & IA
        </button>
        <button type="button" class="btn ${activeAdminTab === 'users' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeAdminTab === 'users'}" data-admin-tab="users">
          <i class="fa-solid fa-users"></i> Usuarios & Roles (${users.length})
        </button>
      </nav>

      <!-- PESTAÑA 1: NUBE, BACKUPS, DEMO Y ANDROID -->
      <div id="admin-panel-overview" class="admin-tab-panel" ${activeAdminTab !== 'overview' ? 'hidden' : ''}>
        <div class="grid-2" style="align-items:start;">
          <!-- Estado de Producción y Nube -->
          <section class="card" style="border-left: 4px solid #3b82f6; margin:0;">
            <h3 style="margin:0; display:flex; align-items:center; gap:0.5rem;">
              <i class="fa-solid fa-cloud"></i> Sincronización en la Nube
            </h3>
            <p class="text-muted" style="margin:0.35rem 0;">
              Directorio: <code>${escapeHtml(cloudSync?.dataDir || './data')}</code><br>
              Último sync: <strong>${cloudSync?.lastSync ? escapeHtml(cloudSync.lastSync.replace('T', ' ').slice(0, 19)) : 'Automática al modificar datos'}</strong>
            </p>
            <button type="button" class="btn btn-sm btn-primary" id="btn-admin-sync-cloud">
              <i class="fa-solid fa-cloud-arrow-up"></i> Sincronizar Base de Datos Ahora
            </button>
            <div id="admin-cloud-sync-status" style="margin-top:0.5rem; font-size:0.85rem;"></div>
          </section>

          <!-- Cuentas Demo para Demostración -->
          <section class="card" style="border-left: 4px solid #f59e0b; margin:0;">
            <h3 style="margin:0;"><i class="fa-solid fa-wand-magic-sparkles" style="color:#f59e0b;"></i> Cuentas Demo (Pareja 1 y 2)</h3>
            <p class="text-muted" style="margin:0.35rem 0;">
              Prepara o restaura <code>ab@test.com</code> y <code>bc@test.com</code> (clave <code>137546321</code>) con datos completos de demostración.
            </p>
            <button type="button" class="btn btn-sm btn-primary" id="btn-admin-seed-demo">
              <i class="fa-solid fa-database"></i> Preparar / Restaurar Demo
            </button>
          </section>
        </div>

        <!-- Exportación de Información para App Android -->
        <section class="card" style="border-left: 4px solid #10b981;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:1rem;">
            <div style="display:flex; align-items:center; gap:0.85rem;">
              <img src="/assets/hifa-logo.jpg" alt="Logo Hifa Android" class="app-logo" style="width:48px; height:48px; border-radius:12px;">
              <div>
                <h2 style="margin:0;"><i class="fa-brands fa-android" style="color:#10b981;"></i> Exportar Información para App Android</h2>
                <p class="text-muted" style="margin:0.2rem 0 0 0;">
                  URL de Producción: <code>https://hifa-proyecto.vercel.app/</code> · API Móvil: <code>/api/v1</code>
                </p>
              </div>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-export-android-json">
                <i class="fa-solid fa-file-code"></i> Descargar JSON
              </button>
              <button type="button" class="btn btn-sm" id="btn-export-android-md">
                <i class="fa-solid fa-file-lines"></i> Descargar Guía (.md)
              </button>
              <a class="btn btn-sm" href="/assets/hifa-logo.jpg" download="hifa-logo.jpg">
                <i class="fa-solid fa-image"></i> Descargar Logo
              </a>
            </div>
          </div>
        </section>

        <!-- Actualizaciones App Android (OTA y GitHub Releases) -->
        <section class="card" style="border-left: 4px solid #8b5cf6;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:0.75rem;">
            <div>
              <h2 style="margin:0;"><i class="fa-solid fa-mobile-screen-button" style="color:#8b5cf6;"></i> Actualizaciones App Android (OTA)</h2>
              <p class="text-muted" style="margin:0.25rem 0 0 0;">
                Repo Android: <a href="https://github.com/${escapeHtml(mobileRepo)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(mobileRepo)}</code></a>
                · Estado: <strong id="adm-mobile-latest-label">${mobileLatest ? `v${escapeHtml(mobileLatest.versionName)} (build ${Number(mobileLatest.versionCode)})` : 'Sin APK publicado'}</strong>
              </p>
            </div>
            <div style="display:flex; gap:0.45rem; flex-wrap:wrap; align-items:center;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-mobile-sync-github">
                <i class="fa-brands fa-github"></i> Sincronizar Release de GitHub
              </button>
              <a class="btn btn-sm" href="/api/v1/mobile/version" target="_blank" rel="noopener noreferrer">
                <i class="fa-solid fa-code"></i> Ver JSON OTA
              </a>
            </div>
          </div>

          <div class="grid-2" style="margin-top:0.85rem; gap:0.75rem;">
            <div class="field" style="margin:0;">
              <label for="adm-mobile-github-repo">Repositorio GitHub App Android (owner/repo)</label>
              <input type="text" id="adm-mobile-github-repo" value="${escapeHtml(mobileRepo)}" placeholder="FrancoCalegari/HIfa-Couple-App">
            </div>
            <div class="field" style="margin:0;">
              <label for="adm-mobile-release-token">Token secreto webhook CI/CD ${mobileUpdates?.hasReleaseToken ? '<span class="badge badge-success">Configurado</span>' : '<span class="badge">Sin token</span>'}</label>
              <div style="display:flex; gap:0.4rem;">
                <input type="password" id="adm-mobile-release-token" value="" placeholder="Dejar vacío para conservar el actual" style="margin:0;">
                <button type="button" class="btn btn-sm" id="btn-mobile-save-settings" style="white-space:nowrap;">Guardar</button>
              </div>
            </div>
          </div>

          <details style="margin-top:0.85rem;">
            <summary style="cursor:pointer; font-weight:600; color:var(--brand);"><i class="fa-solid fa-upload"></i> Publicar / registrar nueva versión APK manualmente</summary>
            <form id="form-admin-mobile-release" style="margin-top:0.65rem; display:flex; flex-direction:column; gap:0.6rem;">
              <div class="grid-3">
                <div class="field" style="margin:0;">
                  <label for="adm-rel-version-name">Versión SemVer *</label>
                  <input type="text" id="adm-rel-version-name" name="versionName" placeholder="Ej: 1.3.0" required>
                </div>
                <div class="field" style="margin:0;">
                  <label for="adm-rel-version-code">versionCode (build) *</label>
                  <input type="number" id="adm-rel-version-code" name="versionCode" min="1" step="1" placeholder="Ej: 15" required>
                </div>
                <div class="field" style="margin:0;">
                  <label for="adm-rel-min-code">Mínimo compatible</label>
                  <input type="number" id="adm-rel-min-code" name="minSupportedVersionCode" min="1" step="1" value="1">
                </div>
              </div>
              <div class="grid-2">
                <div class="field" style="margin:0;">
                  <label for="adm-rel-apk-url">URL HTTPS directa del APK *</label>
                  <input type="url" id="adm-rel-apk-url" name="apkUrl" placeholder="https://github.com/FrancoCalegari/HIfa-Couple-App/releases/download/..." required>
                </div>
                <div class="field" style="margin:0;">
                  <label for="adm-rel-sha256">SHA-256 (opcional, 64 hex)</label>
                  <input type="text" id="adm-rel-sha256" name="sha256" placeholder="Opcional para validar integridad en Android">
                </div>
              </div>
              <div class="field" style="margin:0;">
                <label for="adm-rel-changelog">Notas de la versión (Changelog)</label>
                <textarea id="adm-rel-changelog" name="changelog" rows="2" placeholder="- Mejoras en escaneo de tickets y rendimiento..."></textarea>
              </div>
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
                <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer; margin:0;">
                  <input type="checkbox" id="adm-rel-mandatory" name="mandatory" value="1">
                  <span>Actualización obligatoria (bloquea uso hasta actualizar)</span>
                </label>
                <button type="submit" class="btn btn-sm btn-primary"><i class="fa-solid fa-rocket"></i> Publicar Versión</button>
              </div>
            </form>
          </details>

          <div id="admin-mobile-releases-list" style="margin-top:0.85rem;">
            ${renderMobileReleasesRows(mobileReleases)}
          </div>
        </section>

        <!-- Respaldos Locales (Backups de Seguridad) -->
        <section class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
            <div>
              <h2 style="margin:0;"><i class="fa-solid fa-box-archive"></i> Respaldos Locales (Backup de Seguridad)</h2>
              <p class="text-muted" style="margin:0.25rem 0 0 0;">
                Al conectar un proveedor remoto como SpiderWebAPI, los datos locales se conservan aquí como respaldo seguro.
              </p>
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="btn-admin-create-backup">
              <i class="fa-solid fa-plus"></i> Crear Backup Local Ahora
            </button>
          </div>

          <div style="margin-top:0.75rem;">
            ${
              backups.length === 0
                ? '<p class="text-muted">Aún no hay archivos de respaldo en <code>data/backups/</code>.</p>'
                : `<div style="display:flex; flex-direction:column; gap:0.5rem;">
                    ${backups
                      .map(
                        b => `<div class="stat-box" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
                          <div>
                            <code>${escapeHtml(b.filename)}</code>
                            <span class="badge">${(b.size / 1024).toFixed(1)} KB</span>
                            <small class="text-muted"> · ${escapeHtml(b.createdAt.replace('T', ' ').slice(0, 19))}</small>
                          </div>
                          <button type="button" class="btn btn-sm" data-admin-action="restore-backup" data-filename="${escapeHtml(b.filename)}">
                            <i class="fa-solid fa-clock-rotate-left"></i> Restaurar Backup
                          </button>
                        </div>`
                      )
                      .join('')}
                  </div>`
            }
          </div>
        </section>
      </div>

      <!-- PESTAÑA 2: ECONOMÍA GLOBAL Y CATÁLOGO PÚBLICO DE PRODUCTOS -->
      <div id="admin-panel-products" class="admin-tab-panel" ${activeAdminTab !== 'products' ? 'hidden' : ''}>
        ${renderAdminProductsEconomySection(productsEconomy)}
      </div>

      <!-- PESTAÑA 3: MOTOR DE BASE DE DATOS Y CONFIGURACIÓN DE IA -->
      <div id="admin-panel-engine" class="admin-tab-panel" ${activeAdminTab !== 'engine' ? 'hidden' : ''}>
        <section class="card">
          <h2><i class="fa-solid fa-gear"></i> Configuración del Motor de Base de Datos y SpiderWebAPI</h2>
          <p class="text-muted">
            Define si Hifa opera con la base de datos SQLite embebida local o conectado a SpiderWebAPI para base de datos remota SQL y Cloud Storage en nube.
          </p>

          <form id="form-admin-setup" style="margin-top:1rem;">
            <div class="grid-2">
              <div class="field">
                <label for="adm-db-mode">Modo de Base de Datos *</label>
                <select id="adm-db-mode" name="db_mode" required>
                  <option value="local" ${config.db_mode === 'local' ? 'selected' : ''}>Local (SQLite embebido en servidor)</option>
                  <option value="spiderweb" ${config.db_mode === 'spiderweb' ? 'selected' : ''}>Remoto (SpiderWebAPI SQL)</option>
                </select>
              </div>
              <div class="field">
                <label for="adm-storage-mode">Modo de Almacenamiento de Archivos *</label>
                <select id="adm-storage-mode" name="storage_mode" required>
                  <option value="local" ${config.storage_mode === 'local' ? 'selected' : ''}>Local (Disco del servidor en ./uploads)</option>
                  <option value="spiderweb" ${config.storage_mode === 'spiderweb' ? 'selected' : ''}>Remoto (SpiderCloudStorage ID)</option>
                </select>
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label for="adm-api-url">URL de SpiderWebAPI</label>
                <input type="text" id="adm-api-url" name="spiderweb_api_url" value="${escapeHtml(config.spiderweb_api_url || 'https://spiderwebargapi.com.ar/api/v1')}">
              </div>
              <div class="field">
                <label for="adm-dbname">Nombre de Base de Datos SpiderWeb (spiderwebdbname)</label>
                <input type="text" id="adm-dbname" name="spiderwebdbname" value="${escapeHtml(config.spiderwebdbname || '')}" placeholder="sw_Usuario_nombreDb">
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label for="adm-apikey">API Key de SpiderWebAPI (spiderapikey)</label>
                <input type="password" id="adm-apikey" name="spiderapikey" value="${escapeHtml(config.spiderapikey || '')}" placeholder="Clave secreta API">
              </div>
              <div class="field">
                <label for="adm-storageid">Spider Cloud Storage ID (spidercloudstrogaeid)</label>
                <input type="text" id="adm-storageid" name="spidercloudstrogaeid" value="${escapeHtml(config.spidercloudstrogaeid || '')}" placeholder="Ej: 47">
              </div>
            </div>

            <div class="field" style="margin-top:0.5rem;">
              <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-weight:500;">
                <input type="checkbox" id="chk-admin-migrate" name="migrate_to_remote" checked>
                Si el modo es Remoto (SpiderWebAPI), migrar datos locales a los remotos, usar los remotos y conservar respaldo local
              </label>
            </div>

            <div id="admin-spider-output" class="stat-box" style="display:none; margin-block:0.75rem; font-family:monospace; font-size:0.85rem; word-break:break-all;"></div>

            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:1rem;">
              <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                <button type="button" class="btn" id="btn-admin-test-spider"><i class="fa-solid fa-bolt"></i> Probar Conexión</button>
                <button type="button" class="btn" id="btn-admin-migrate-remote" style="border-color:var(--brand); color:var(--brand);">
                  <i class="fa-solid fa-right-left"></i> Migrar Local → Remoto (Backup Local)
                </button>
              </div>
              <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> Guardar Configuración del Motor</button>
            </div>
            ${
              config.last_migration_at
                ? `<p class="text-muted" style="margin:0.65rem 0 0 0; font-size:0.85rem;">
                     <i class="fa-solid fa-circle-check text-ok"></i> Última migración remota: <strong>${escapeHtml(config.last_migration_at.replace('T', ' ').slice(0, 19))}</strong>
                     ${config.last_local_backup ? `· Backup local creado: <code>${escapeHtml(config.last_local_backup)}</code>` : ''}
                   </p>`
                : ''
            }
          </form>
        </section>

        ${renderAiConfigCard(config)}
      </div>

      <!-- PESTAÑA 4: GESTIÓN DE USUARIOS Y ROLES -->
      <div id="admin-panel-users" class="admin-tab-panel" ${activeAdminTab !== 'users' ? 'hidden' : ''}>
        <section class="card">
          <h2><i class="fa-solid fa-users"></i> Usuarios Registrados en el SaaS (${users.length})</h2>
          <p class="text-muted">Supervisa los usuarios del sistema y asigna permisos de Administrador.</p>

          <div style="overflow-x:auto; margin-top:0.75rem;">
            <table style="width:100%; border-collapse:collapse; font-size:0.9rem;">
              <thead>
                <tr style="border-bottom:2px solid var(--border); text-align:left;">
                  <th style="padding:0.6rem 0.5rem;">ID</th>
                  <th style="padding:0.6rem 0.5rem;">Nombre</th>
                  <th style="padding:0.6rem 0.5rem;">Correo</th>
                  <th style="padding:0.6rem 0.5rem;">Rol</th>
                  <th style="padding:0.6rem 0.5rem;">Pareja</th>
                  <th style="padding:0.6rem 0.5rem;">Registro</th>
                  <th style="padding:0.6rem 0.5rem; text-align:right;">Acción</th>
                </tr>
              </thead>
              <tbody>
                ${users
                  .map(u => {
                    const isAdmin = u.role === 'admin';
                    const isSelf = u.id === state.user.id;
                    return `
                      <tr style="border-bottom:1px solid var(--border);">
                        <td style="padding:0.6rem 0.5rem; font-weight:700;">#${u.id}</td>
                        <td style="padding:0.6rem 0.5rem;">${escapeHtml(u.first_name)} ${escapeHtml(u.last_name)}</td>
                        <td style="padding:0.6rem 0.5rem;"><code>${escapeHtml(u.email)}</code></td>
                        <td style="padding:0.6rem 0.5rem;">
                          <span class="badge ${isAdmin ? 'badge-success' : ''}" style="${isAdmin ? 'background:#10b98120; color:var(--ok); border:1px solid var(--ok);' : ''}">
                            ${isAdmin ? '<i class="fa-solid fa-crown"></i> admin' : '<i class="fa-solid fa-user"></i> user'}
                          </span>
                        </td>
                        <td style="padding:0.6rem 0.5rem;">
                          ${u.couple_id ? `<span class="badge">Pareja #${u.couple_id}</span>` : '<span class="text-muted">Sin pareja</span>'}
                        </td>
                        <td style="padding:0.6rem 0.5rem; font-size:0.8rem; color:var(--muted);">${escapeHtml(String(u.created_at || '').slice(0, 10))}</td>
                        <td style="padding:0.6rem 0.5rem; text-align:right;">
                          ${
                            isSelf
                              ? '<small class="text-muted">(Tu cuenta)</small>'
                              : `<button type="button" class="btn btn-sm ${isAdmin ? 'btn-danger' : 'btn-primary'}" data-admin-action="toggle-role" data-user-id="${u.id}" data-target-role="${isAdmin ? 'user' : 'admin'}">
                                  ${isAdmin ? '<i class="fa-solid fa-user-minus"></i> Quitar Admin' : '<i class="fa-solid fa-crown"></i> Hacer Admin'}
                                </button>`
                          }
                        </td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  `;

  // Event Listeners del Dashboard
  container.querySelectorAll('[data-admin-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      setAdminTab(btn.dataset.adminTab);
    });
  });
  document.getElementById('btn-admin-exit')?.addEventListener('click', () => {
    exitAdminView();
  });

  document.getElementById('btn-admin-logout')?.addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.token = '';
    state.user = null;
    localStorage.removeItem('hifa_token');
    showStatus('Sesión cerrada.');
    renderAdminView();
  });

  document.getElementById('btn-admin-test-spider')?.addEventListener('click', async () => {
    const out = document.getElementById('admin-spider-output');
    if (!out) return;
    out.style.display = 'block';
    out.textContent = 'Probando conexión con SpiderWebAPI...';
    try {
      const res = await api('/api/admin/spiderweb/test', {
        method: 'POST',
        body: {
          spiderweb_api_url: document.getElementById('adm-api-url')?.value,
          spiderwebdbname: document.getElementById('adm-dbname')?.value,
          spiderapikey: document.getElementById('adm-apikey')?.value,
          spidercloudstrogaeid: document.getElementById('adm-storageid')?.value
        }
      });
      out.innerHTML = res.ok
        ? `<span class="text-ok"><i class="fa-solid fa-circle-check"></i> Conexión exitosa:</span> ${escapeHtml(JSON.stringify(res.databases || res.data || 'OK'))}`
        : `<span class="text-warning"><i class="fa-solid fa-triangle-exclamation"></i> Aviso de SpiderWebAPI:</span> ${escapeHtml(res.error)}`;
    } catch (err) {
      out.innerHTML = `<span class="text-danger"><i class="fa-solid fa-circle-xmark"></i> Error:</span> ${escapeHtml(err.message)}`;
    }
  });

  document.getElementById('form-admin-setup')?.addEventListener('submit', async e => {
    e.preventDefault();
    const out = document.getElementById('admin-spider-output');
    const migrateChecked = Boolean(document.getElementById('chk-admin-migrate')?.checked);
    const dbMode = document.getElementById('adm-db-mode')?.value;
    if (migrateChecked && dbMode === 'spiderweb' && out) {
      out.style.display = 'block';
      out.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Creando backup local y migrando datos hacia SpiderWebAPI...';
    }
    try {
      const res = await api('/api/admin/setup', {
        method: 'POST',
        body: {
          db_mode: dbMode,
          storage_mode: document.getElementById('adm-storage-mode')?.value,
          spiderweb_api_url: document.getElementById('adm-api-url')?.value,
          spiderwebdbname: document.getElementById('adm-dbname')?.value,
          spiderapikey: document.getElementById('adm-apikey')?.value,
          spidercloudstrogaeid: document.getElementById('adm-storageid')?.value,
          migrate_to_remote: migrateChecked
        }
      });
      state.config = res.config;
      if (res.migration) {
        showStatus(`Migración completada: ${res.migration.tablesMigrated} tablas y ${res.migration.rowsMigrated} registros migrados. Backup local: ${res.migration.backup.filename}`);
      } else {
        showStatus('Configuración del motor de base de datos actualizada.');
      }
      await renderAdminView();
    } catch (err) {
      if (out) {
        out.style.display = 'block';
        out.innerHTML = `<span class="text-danger"><i class="fa-solid fa-circle-xmark"></i> ${escapeHtml(err.message)}</span>`;
      }
      showStatus(err.message, true);
    }
  });

  // Migrar manualmente local -> remoto SpiderWebAPI (dejando respaldo local)
  document.getElementById('btn-admin-migrate-remote')?.addEventListener('click', async () => {
    const out = document.getElementById('admin-spider-output');
    const btn = document.getElementById('btn-admin-migrate-remote');
    if (btn) btn.disabled = true;
    if (out) {
      out.style.display = 'block';
      out.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Creando backup local, subiendo archivos y migrando tablas SQL a SpiderWebAPI...';
    }
    try {
      const res = await api('/api/admin/migrate', {
        method: 'POST',
        body: {
          spiderweb_api_url: document.getElementById('adm-api-url')?.value,
          spiderwebdbname: document.getElementById('adm-dbname')?.value,
          spiderapikey: document.getElementById('adm-apikey')?.value,
          spidercloudstrogaeid: document.getElementById('adm-storageid')?.value
        }
      });
      state.config = res.config;
      showStatus(`Migración exitosa: ${res.tablesMigrated} tablas, ${res.rowsMigrated} filas y ${res.filesMigrated} archivos migrados. Respaldo local guardado.`);
      await renderAdminView();
    } catch (err) {
      if (out) {
        out.style.display = 'block';
        out.innerHTML = `<span class="text-danger"><i class="fa-solid fa-circle-xmark"></i> Error de migración:</span> ${escapeHtml(err.message)}`;
      }
      showStatus(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Crear backup local manual
  document.getElementById('btn-admin-create-backup')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/admin/backups', { method: 'POST', body: {} });
      showStatus(`Respaldo local creado: ${res.backup?.filename}`);
      await renderAdminView();
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  // Restaurar un backup local
  container.querySelectorAll('[data-admin-action="restore-backup"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const filename = btn.dataset.filename;
      if (!confirm(`¿Restaurar el respaldo local "${filename}"? Se guardará una copia de seguridad del estado actual antes de restaurar.`)) {
        return;
      }
      try {
        const res = await api('/api/admin/backups/restore', {
          method: 'POST',
          body: { filename }
        });
        showStatus(`Base de datos restaurada desde ${res.restoredFrom}. Copia previa: ${res.safetyBackup}`);
        await renderAdminView();
      } catch (err) {
        showStatus(err.message, true);
      }
    });
  });

  // Forzar sincronización de base de datos a la nube
  document.getElementById('btn-admin-sync-cloud')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('admin-cloud-sync-status');
    const btn = document.getElementById('btn-admin-sync-cloud');
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.innerHTML = '<span class="text-muted"><i class="fa-solid fa-spinner fa-spin"></i> Sincronizando base de datos a SpiderWebAPI Cloud Storage...</span>';
    try {
      const res = await api('/api/admin/cloud-sync', { method: 'POST', body: {} });
      if (res.ok) {
        if (statusEl) statusEl.innerHTML = `<span class="text-ok"><i class="fa-solid fa-circle-check"></i> Sincronización exitosa (${res.result?.size || 0} bytes guardados en la nube).</span>`;
        showStatus('Base de datos sincronizada con SpiderWebAPI Storage.');
      } else {
        if (statusEl) statusEl.innerHTML = `<span class="text-danger"><i class="fa-solid fa-triangle-exclamation"></i> Error: ${escapeHtml(res.result?.error || 'No se pudo sincronizar')}</span>`;
      }
    } catch (err) {
      if (statusEl) statusEl.innerHTML = `<span class="text-danger"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(err.message)}</span>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Delegar cambio de roles
  container.querySelectorAll('[data-admin-action="toggle-role"]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const targetUserId = btn.dataset.userId;
      const targetRole = btn.dataset.targetRole;
      try {
        await api(`/api/admin/users/${targetUserId}/role`, {
          method: 'POST',
          body: { role: targetRole }
        });
        showStatus(`Rol de usuario actualizado a ${targetRole}.`);
        await renderAdminView();
      } catch (err) {
        showStatus(err.message, true);
      }
    });
  });

  // Mostrar / ocultar API Keys
  container.querySelectorAll('[data-toggle-secret]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.toggleSecret);
      if (!input) return;
      const isPass = input.type === 'password';
      input.type = isPass ? 'text' : 'password';
      btn.innerHTML = `<i class="fa-solid ${isPass ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
    });
  });

  const populateSpiderAiModels = (models = [], selectedValue = null) => {
    const select = document.getElementById('adm-spider-ai-model');
    if (!select) return;
    const current = selectedValue !== null ? selectedValue : select.value;
    const seen = new Set();
    const options = ['<option value="">Automático (primer modelo disponible)</option>'];
    for (const m of models) {
      if (!m?.id || seen.has(m.id)) continue;
      seen.add(m.id);
      const label = m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id;
      options.push(
        `<option value="${escapeHtml(m.id)}" ${current === m.id ? 'selected' : ''}>${escapeHtml(label)}</option>`
      );
    }
    if (current && !seen.has(current)) {
      options.push(`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (guardado)</option>`);
    }
    select.innerHTML = options.join('');
  };

  // Resaltar subpanel según proveedor activo
  document.getElementById('adm-ai-provider')?.addEventListener('change', e => {
    const provider = e.target.value;
    const spiderPanel = document.getElementById('adm-ai-spider-panel');
    const geminiPanel = document.getElementById('adm-ai-gemini-panel');
    if (spiderPanel) spiderPanel.style.opacity = provider === 'spideria' ? '1' : '0.75';
    if (geminiPanel) geminiPanel.style.opacity = provider === 'gemini' ? '1' : '0.75';
  });

  const loadSpiderAiModels = async (silent = false) => {
    const out = document.getElementById('admin-ai-output');
    const btn = document.getElementById('btn-admin-load-ai-models');
    if (!silent && btn) btn.disabled = true;
    if (!silent && out) {
      out.style.display = 'block';
      out.textContent = 'Consultando modelos disponibles en SpiderWeb IA (/ia/models)...';
    }
    try {
      const res = await api('/api/admin/ai/models', {
        method: 'POST',
        body: {
          spiderweb_api_url: document.getElementById('adm-api-url')?.value,
          spiderapikey: document.getElementById('adm-apikey')?.value,
          spider_ai_apikey: document.getElementById('adm-spider-ai-apikey')?.value
        }
      });
      if (res.ok && Array.isArray(res.models)) {
        populateSpiderAiModels(res.models);
        if (!silent && out) {
          out.innerHTML = `<span class="text-ok"><i class="fa-solid fa-circle-check"></i> ${res.models.length} modelo(s) cargado(s) desde SpiderWeb IA.</span>`;
        }
      } else if (!silent && out) {
        out.innerHTML = `<span class="text-warning"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(res.error || 'No se pudieron obtener modelos')}</span>`;
      }
    } catch (err) {
      if (!silent && out) {
        out.innerHTML = `<span class="text-danger"><i class="fa-solid fa-circle-xmark"></i> ${escapeHtml(err.message)}</span>`;
      }
    } finally {
      if (!silent && btn) btn.disabled = false;
    }
  };

  document.getElementById('btn-admin-load-ai-models')?.addEventListener('click', () => {
    loadSpiderAiModels(false);
  });

  if (config.spiderapikey || config.spider_ai_apikey) {
    loadSpiderAiModels(true);
  }

  document.getElementById('btn-admin-test-ai')?.addEventListener('click', async () => {
    const out = document.getElementById('admin-ai-output');
    const btn = document.getElementById('btn-admin-test-ai');
    if (btn) btn.disabled = true;
    if (out) {
      out.style.display = 'block';
      out.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Probando proveedor de IA configurado...';
    }
    try {
      const res = await api('/api/admin/ai/test', {
        method: 'POST',
        body: {
          ai_provider: document.getElementById('adm-ai-provider')?.value,
          spiderweb_api_url: document.getElementById('adm-api-url')?.value,
          spiderapikey: document.getElementById('adm-apikey')?.value,
          spider_ai_apikey: document.getElementById('adm-spider-ai-apikey')?.value,
          spider_ai_model: document.getElementById('adm-spider-ai-model')?.value,
          gemini_apikey: document.getElementById('adm-gemini-apikey')?.value,
          gemini_model: document.getElementById('adm-gemini-model')?.value
        }
      });
      if (Array.isArray(res.models) && res.models.length > 0) {
        populateSpiderAiModels(res.models);
      }
      if (out) {
        out.innerHTML = res.ok
          ? `<span class="text-ok"><i class="fa-solid fa-circle-check"></i> IA operativa (${escapeHtml(res.provider)} · ${escapeHtml(res.model || '')}):</span> ${escapeHtml(res.sampleReply || 'OK')}`
          : `<span class="text-warning"><i class="fa-solid fa-triangle-exclamation"></i> Aviso de IA:</span> ${escapeHtml(res.error)}`;
      }
    } catch (err) {
      if (out) {
        out.innerHTML = `<span class="text-danger"><i class="fa-solid fa-circle-xmark"></i> Error:</span> ${escapeHtml(err.message)}`;
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('form-admin-ai')?.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const res = await api('/api/admin/ai/config', {
        method: 'POST',
        body: {
          ai_provider: document.getElementById('adm-ai-provider')?.value,
          spider_ai_apikey: document.getElementById('adm-spider-ai-apikey')?.value,
          spider_ai_model: document.getElementById('adm-spider-ai-model')?.value,
          gemini_apikey: document.getElementById('adm-gemini-apikey')?.value,
          gemini_model: document.getElementById('adm-gemini-model')?.value
        }
      });
      state.config = res.config;
      showStatus('Configuración de Inteligencia Artificial guardada correctamente.');
      await renderAdminView();
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  const downloadTextFile = (filename, content, mimeType) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  document.getElementById('btn-export-android-json')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/admin/android-export');
      downloadTextFile('hifa-android-export.json', JSON.stringify(res.json, null, 2) + '\n', 'application/json');
      showStatus('Archivo hifa-android-export.json descargado.');
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('btn-export-android-md')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/admin/android-export');
      downloadTextFile('ANDROID_INTEGRATION_GUIDE.md', res.markdown, 'text/markdown');
      showStatus('Guía ANDROID_INTEGRATION_GUIDE.md descargada.');
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('btn-admin-seed-demo')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-admin-seed-demo');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/admin/seed-demo', { method: 'POST', body: {} });
      showStatus(`Cuentas demo listas: ${res.demo?.users?.map(u => u.email).join(' y ')}`);
      await renderAdminView();
    } catch (err) {
      showStatus(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  const refreshMobileReleasesUI = nextData => {
    const labelEl = document.getElementById('adm-mobile-latest-label');
    if (labelEl) {
      const latest = nextData?.latest;
      labelEl.textContent = latest
        ? `v${latest.versionName} (build ${Number(latest.versionCode)})`
        : 'Sin APK publicado';
    }
    const listEl = document.getElementById('admin-mobile-releases-list');
    if (listEl) {
      listEl.innerHTML = renderMobileReleasesRows(nextData?.releases || []);
    }
  };

  document.getElementById('btn-mobile-save-settings')?.addEventListener('click', async () => {
    const repo = document.getElementById('adm-mobile-github-repo')?.value?.trim() || '';
    const token = document.getElementById('adm-mobile-release-token')?.value?.trim() || '';
    try {
      await api('/api/admin/mobile/settings', {
        method: 'PUT',
        body: { githubRepo: repo, releaseToken: token }
      });
      if (document.getElementById('adm-mobile-release-token')) {
        document.getElementById('adm-mobile-release-token').value = '';
      }
      showStatus('Configuración OTA de Android guardada.');
      await renderAdminView();
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('btn-mobile-sync-github')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-mobile-sync-github');
    const repo = document.getElementById('adm-mobile-github-repo')?.value?.trim() || '';
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/admin/mobile/releases/sync-github', {
        method: 'POST',
        body: { githubRepo: repo }
      });
      refreshMobileReleasesUI(res);
      showStatus(`Sincronizado v${res.release?.versionName} (build ${res.release?.versionCode}) desde GitHub.`);
    } catch (err) {
      showStatus(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('form-admin-mobile-release')?.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    try {
      const res = await api('/api/admin/mobile/releases', {
        method: 'POST',
        body: {
          githubRepo: document.getElementById('adm-mobile-github-repo')?.value?.trim() || '',
          versionName: form.versionName.value.trim(),
          versionCode: Number(form.versionCode.value),
          minSupportedVersionCode: Number(form.minSupportedVersionCode.value || 1),
          apkUrl: form.apkUrl.value.trim(),
          sha256: form.sha256.value.trim(),
          changelog: form.changelog.value.trim(),
          mandatory: Boolean(document.getElementById('adm-rel-mandatory')?.checked)
        }
      });
      form.reset();
      refreshMobileReleasesUI(res);
      showStatus(`Versión v${res.release?.versionName} publicada.`);
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('admin-mobile-releases-list')?.addEventListener('click', async e => {
    const toggleBtn = e.target.closest('[data-mobile-toggle]');
    if (toggleBtn) {
      const id = Number(toggleBtn.dataset.mobileToggle);
      const nextActive = toggleBtn.dataset.active !== '1';
      try {
        const res = await api(`/api/admin/mobile/releases/${id}`, {
          method: 'PATCH',
          body: { isActive: nextActive }
        });
        refreshMobileReleasesUI(res);
        showStatus(nextActive ? 'Versión activada.' : 'Versión desactivada (rollback aplicado).');
      } catch (err) {
        showStatus(err.message, true);
      }
      return;
    }

    const delBtn = e.target.closest('[data-mobile-delete]');
    if (delBtn) {
      const id = Number(delBtn.dataset.mobileDelete);
      if (!confirm('¿Eliminar esta versión del historial OTA?')) return;
      try {
        const res = await api(`/api/admin/mobile/releases/${id}`, { method: 'DELETE' });
        refreshMobileReleasesUI(res);
        showStatus('Versión eliminada.');
      } catch (err) {
        showStatus(err.message, true);
      }
    }
  });

  bindAdminProductsEconomyEvents(container, renderAdminProductsEconomySection);
}

export function initAdmin(ctx) {
  adminCtx = ctx;

  // Botón en el header del app shell (visible solo para admin)
  document.getElementById('btn-admin-mode')?.addEventListener('click', () => {
    enterAdminView();
  });

  // Si cargó directamente con la ruta /admin
  if (isAdminRoute()) {
    renderAdminView();
  }

  // Manejo de historial del navegador (atrás/adelante)
  window.addEventListener('popstate', () => {
    if (isAdminRoute()) {
      renderAdminView();
    } else {
      document.getElementById('admin-view').hidden = true;
      bootstrap();
    }
  });
}

