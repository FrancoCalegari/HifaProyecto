import { api } from '../core/api.js';
import { escapeHtml, formatMoney, showStatus } from '../core/utils.js';
import { fileToUploadedUrl, filesToUploadedMedia, readFileAsDataUrl } from '../core/upload.js';

const BULK_SAMPLE_CSV = `nombre,precio,cantidad,categoria,barcode,es_pack,lugar,descripcion
Leche Descremada 1L,1850,1 L,Lácteos,7790742000101,no,Tadicor,Larga vida descremada fortificada
Pack Leche x6,10500,6 x 1L,Lácteos,7790742000102,si,Tadicor,Caja pack ahorro 6 unidades
Yerba Mate Suave 1kg,4900,1 kg,Almacén,7790387012345,no,Carrefour,Yerba mate elaborada con palo suave
Café Molido Clásico 500g,13900,500 g,Desayuno y Café,7790123998877,no,Carrefour,Tueste equilibrado apto filtro y cafetera
Arroz Largo Fino 1kg,2200,1 kg,Almacén,7790555123456,no,Día,Tipo 00000 no se pasa
Manzana Roja 1kg,2600,1 kg,Frutas y verduras,,no,Feria,Manzanas frescas de estación
Detergente Concentrado 750ml,3100,750 ml,Limpieza,7791290001122,no,Química,Rendidor antigrasa neutro
Papel Higiénico Pack x24,14800,24 rollos,Limpieza,7792000112233,si,Tadicor,Doble hoja suave 30m cada rollo`;

let currentEconomy = { summary: {}, categories: [], products: [] };
let filterText = '';
let filterScope = 'all';
let editingExtraImages = [];

function formatAdminMeasure(val, unit) {
  const num = Number(val);
  const u = String(unit || '').trim();
  if (!Number.isFinite(num) || num <= 0 || !u) return '';
  return `${Number.isInteger(num) ? num : Number(num.toFixed(2))} ${u}`;
}

function getFilteredProducts() {
  const q = filterText.trim().toLowerCase();
  return (currentEconomy.products || []).filter(p => {
    if (filterScope === 'public' && p.visibility !== 'public') return false;
    if (filterScope === 'admin' && !p.is_admin_catalog) return false;
    if (filterScope === 'private' && p.visibility === 'public') return false;
    if (q) {
      const hay = `${p.name} ${p.category} ${p.barcode} ${p.description} ${p.creator_email || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderProductsTableRows() {
  const filtered = getFilteredProducts();
  if (filtered.length === 0) {
    return '<tr><td colspan="8" class="text-muted" style="padding:0.75rem;">No hay productos que coincidan con el filtro.</td></tr>';
  }
  return filtered
    .map(p => {
      const originLabel = p.is_admin_catalog
        ? '<span class="badge badge-success">Admin Global</span>'
        : `<span class="badge">Pareja #${Number(p.couple_id || 0)}</span>`;
      const extraCount = Array.isArray(p.extra_images) ? p.extra_images.length : 0;
      const thumbHtml = p.image_url
        ? `<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" class="adm-prod-thumb" loading="lazy">`
        : '<div class="adm-prod-thumb adm-prod-thumb-empty" aria-hidden="true"><i class="fa-solid fa-image"></i></div>';

      const measureLabel = formatAdminMeasure(p.measure_value, p.measure_unit);

      return `
        <tr data-adm-prod-row="${p.id}" style="border-bottom:1px solid var(--border);">
          <td style="padding:0.5rem 0.4rem; font-weight:700;">#${p.id}</td>
          <td style="padding:0.5rem 0.4rem;">
            <button type="button" class="adm-thumb-btn" data-adm-prod-action="edit" data-id="${p.id}" title="Editar producto e imágenes">
              ${thumbHtml}
              ${extraCount > 0 ? `<span class="badge" style="font-size:0.7rem;">+${extraCount}</span>` : ''}
            </button>
          </td>
          <td style="padding:0.5rem 0.4rem; min-width:170px;">
            <input type="text" data-adm-prod-field="name" data-id="${p.id}" value="${escapeHtml(p.name)}" style="margin:0; padding:0.3rem 0.45rem; font-size:0.85rem; width:100%;">
            <small class="text-muted">${p.barcode ? `SKU: <code>${escapeHtml(p.barcode)}</code>` : 'Sin SKU'} · Cant: ${escapeHtml(p.quantity || '1')}${measureLabel ? ` · ${escapeHtml(measureLabel)}` : ''}${p.is_pack ? ' · Pack' : ''}${p.store_location ? ` · <i class="fa-solid fa-location-dot"></i> ${escapeHtml(p.store_location)}` : ''}</small>
          </td>
          <td style="padding:0.5rem 0.4rem; min-width:120px;">
            <input type="text" data-adm-prod-field="category" data-id="${p.id}" value="${escapeHtml(p.category || 'General')}" style="margin:0; padding:0.3rem 0.45rem; font-size:0.85rem; width:100%;">
          </td>
          <td style="padding:0.5rem 0.4rem; min-width:100px;">
            <input type="number" step="0.01" min="0" data-adm-prod-field="price" data-id="${p.id}" value="${Number(p.price || 0)}" style="margin:0; padding:0.3rem 0.45rem; font-size:0.85rem; width:100%;">
          </td>
          <td style="padding:0.5rem 0.4rem;">
            <select data-adm-prod-field="visibility" data-id="${p.id}" style="margin:0; padding:0.3rem 0.4rem; font-size:0.82rem;">
              <option value="public" ${p.visibility === 'public' ? 'selected' : ''}>Público</option>
              <option value="private" ${p.visibility !== 'public' ? 'selected' : ''}>Privado</option>
            </select>
          </td>
          <td style="padding:0.5rem 0.4rem;">${originLabel}</td>
          <td style="padding:0.5rem 0.4rem; text-align:right; white-space:nowrap;">
            <button type="button" class="btn btn-sm" data-adm-prod-action="edit" data-id="${p.id}" title="Editar imágenes y detalle">
              <i class="fa-solid fa-images"></i> Editar
            </button>
            <button type="button" class="btn btn-sm btn-primary" data-adm-prod-action="save" data-id="${p.id}" title="Guardar cambios rápidos de fila">
              <i class="fa-solid fa-floppy-disk"></i>
            </button>
            <button type="button" class="btn btn-sm btn-danger" data-adm-prod-action="delete" data-id="${p.id}" title="Eliminar producto">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </td>
        </tr>
      `;
    })
    .join('');
}

export function renderAdminProductsEconomySection(economyData) {
  currentEconomy = economyData || { summary: {}, categories: [], products: [] };
  const s = currentEconomy.summary || {};
  const categories = currentEconomy.categories || [];

  return `
    <section id="admin-products-economy-section" class="card" style="border-left: 4px solid #ec4899;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
        <div>
          <h2 style="margin:0;"><i class="fa-solid fa-chart-line" style="color:#ec4899;"></i> Economía Global de Productos y Catálogo Público</h2>
          <p class="text-muted" style="margin:0.25rem 0 0 0;">
            Supervisa precios globales, ajusta valores masivamente por categoría y carga productos públicos en lote para todo el sistema.
          </p>
        </div>
        <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-primary" id="btn-adm-new-product">
            <i class="fa-solid fa-plus"></i> Nuevo Producto Manual
          </button>
          <button type="button" class="btn btn-sm" id="btn-adm-refresh-prod-economy">
            <i class="fa-solid fa-rotate"></i> Actualizar Analítica
          </button>
        </div>
      </div>

      <!-- KPIs globales -->
      <div class="grid-4" style="margin-top:1rem;">
        <div class="stat-box">
          <span class="text-muted">Catálogo Total</span>
          <strong style="font-size:1.45rem; color:var(--brand);">${Number(s.totalProducts || 0)}</strong>
          <small class="text-muted">${Number(s.publicProductsCount || 0)} públicos · ${Number(s.privateProductsCount || 0)} privados</small>
        </div>
        <div class="stat-box">
          <span class="text-muted">Precio Promedio Público</span>
          <strong style="font-size:1.35rem;">${formatMoney(s.avgPublicPrice || 0)}</strong>
          <small class="text-muted">Rango: ${formatMoney(s.minPublicPrice || 0)} – ${formatMoney(s.maxPublicPrice || 0)}</small>
        </div>
        <div class="stat-box">
          <span class="text-muted">Uso en Listas de Compras</span>
          <strong style="font-size:1.35rem; color:var(--ok);">${formatMoney(s.linkedListItemsTotal || 0)}</strong>
          <small class="text-muted">${Number(s.linkedListItemsCount || 0)} ítems vinculados (${formatMoney(s.linkedListItemsChecked || 0)} comprado)</small>
        </div>
        <div class="stat-box">
          <span class="text-muted">Catálogo Admin / Categorías</span>
          <strong style="font-size:1.35rem;">${Number(s.adminCatalogCount || 0)}</strong>
          <small class="text-muted">${Number(s.categoriesCount || 0)} categorías activas</small>
        </div>
      </div>

      <!-- Desglose económico por categoría + Ajuste porcentual masivo -->
      <div class="grid-2" style="margin-top:1rem; align-items:start;">
        <div class="stat-box">
          <h3 style="margin:0 0 0.5rem 0; font-size:1rem;"><i class="fa-solid fa-layer-group"></i> Economía por Categoría</h3>
          <div style="overflow-x:auto; max-height:240px;">
            <table style="width:100%; border-collapse:collapse; font-size:0.84rem;">
              <thead>
                <tr style="border-bottom:1px solid var(--border); text-align:left;">
                  <th style="padding:0.4rem;">Categoría</th>
                  <th style="padding:0.4rem;">Cant. (Púb.)</th>
                  <th style="padding:0.4rem;">Promedio</th>
                  <th style="padding:0.4rem;">Min / Máx</th>
                </tr>
              </thead>
              <tbody>
                ${
                  categories.length === 0
                    ? '<tr><td colspan="4" class="text-muted" style="padding:0.5rem;">Sin productos cargados aún.</td></tr>'
                    : categories
                        .map(
                          c => `<tr style="border-bottom:1px solid var(--border);">
                            <td style="padding:0.4rem; font-weight:600;">${escapeHtml(c.category)}</td>
                            <td style="padding:0.4rem;">${c.count} (${c.publicCount})</td>
                            <td style="padding:0.4rem;">${formatMoney(c.avgPrice)}</td>
                            <td style="padding:0.4rem;"><small class="text-muted">${formatMoney(c.minPrice)} / ${formatMoney(c.maxPrice)}</small></td>
                          </tr>`
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>

        <form id="form-adm-adjust-prices" class="stat-box">
          <h3 style="margin:0 0 0.5rem 0; font-size:1rem;"><i class="fa-solid fa-percent"></i> Ajuste Global de Precios</h3>
          <div class="grid-2">
            <div class="field" style="margin-bottom:0.5rem;">
              <label for="adm-adj-scope">Alcance</label>
              <select id="adm-adj-scope" name="scope">
                <option value="public">Todos los Públicos</option>
                <option value="admin">Solo Catálogo Admin</option>
                <option value="all">Todos (Públicos + Privados)</option>
              </select>
            </div>
            <div class="field" style="margin-bottom:0.5rem;">
              <label for="adm-adj-category">Categoría</label>
              <select id="adm-adj-category" name="category">
                <option value="">Todas las categorías</option>
                ${categories.map(c => `<option value="${escapeHtml(c.category)}">${escapeHtml(c.category)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="field" style="margin-bottom:0.5rem;">
              <label for="adm-adj-percent">Variación % (ej: 10 o -5)</label>
              <input type="number" id="adm-adj-percent" name="percent" step="0.1" placeholder="Ej: 10" required>
            </div>
            <div class="field" style="margin-bottom:0.5rem;">
              <label for="adm-adj-round">Redondeo</label>
              <select id="adm-adj-round" name="roundStep">
                <option value="0">Exacto (2 decimales)</option>
                <option value="10">Múltiplo de $10</option>
                <option value="50">Múltiplo de $50</option>
                <option value="100">Múltiplo de $100</option>
              </select>
            </div>
          </div>
          <button type="submit" class="btn btn-sm btn-primary" style="width:100%;">
            <i class="fa-solid fa-sliders"></i> Aplicar Ajuste de Precios
          </button>
        </form>
      </div>

      <!-- Carga masiva del catálogo público como Admin -->
      <div class="stat-box" style="margin-top:1rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
          <h3 style="margin:0; font-size:1rem;"><i class="fa-solid fa-boxes-packing" style="color:var(--brand);"></i> Carga Masiva al Catálogo Público</h3>
          <button type="button" class="btn btn-sm" id="btn-adm-fill-bulk-sample">
            <i class="fa-solid fa-file-csv"></i> Cargar Plantilla de Ejemplo
          </button>
        </div>
        <p class="text-muted" style="margin:0 0 0.65rem 0; font-size:0.86rem;">
          Pega un arreglo <strong>JSON</strong>, un <strong>CSV/TSV</strong> (<code>nombre,precio,cantidad,categoria,barcode,es_pack,descripcion</code>) o una lista línea por línea, o sube un archivo <code>.csv</code> / <code>.json</code> / <code>.txt</code>.
        </p>

        <div class="grid-3" style="margin-bottom:0.5rem;">
          <div class="field" style="margin:0;">
            <label for="adm-bulk-file">Archivo (.csv / .json / .txt)</label>
            <input type="file" id="adm-bulk-file" accept=".csv,.json,.txt,text/csv,application/json,text/plain">
          </div>
          <div class="field" style="margin:0;">
            <label for="adm-bulk-default-cat">Categoría por defecto</label>
            <input type="text" id="adm-bulk-default-cat" value="General" placeholder="General">
          </div>
          <div class="field" style="margin:0; display:flex; align-items:flex-end;">
            <label style="display:flex; align-items:center; gap:0.4rem; cursor:pointer; font-size:0.85rem;">
              <input type="checkbox" id="adm-bulk-upsert" checked>
              Actualizar si ya existe (código/nombre)
            </label>
          </div>
        </div>

        <textarea id="adm-bulk-raw" rows="5" placeholder="nombre,precio,cantidad,categoria,barcode,es_pack,descripcion&#10;Yerba Mate 1kg,4900,1 kg,Almacén,7790387012345,no,Suave con palo"></textarea>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:0.6rem;">
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btn-adm-bulk-preview">
              <i class="fa-solid fa-eye"></i> Previsualizar Lote
            </button>
            <button type="button" class="btn btn-sm btn-primary" id="btn-adm-bulk-commit">
              <i class="fa-solid fa-upload"></i> Importar al Catálogo Público
            </button>
          </div>
          <span id="adm-bulk-status" class="text-muted" style="font-size:0.85rem;"></span>
        </div>
        <div id="adm-bulk-preview-box" hidden style="margin-top:0.65rem; max-height:180px; overflow:auto; border:1px solid var(--border); border-radius:0.5rem; padding:0.5rem; font-size:0.82rem;"></div>
      </div>

      <!-- Tabla de moderación y administración de productos -->
      <div style="margin-top:1rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
          <h3 style="margin:0; font-size:1rem;"><i class="fa-solid fa-table-list"></i> Administrar Productos (${(currentEconomy.products || []).length})</h3>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <input type="search" id="adm-prod-search" value="${escapeHtml(filterText)}" placeholder="Buscar nombre, SKU, categoría..." style="margin:0; min-width:200px;">
            <select id="adm-prod-scope" style="margin:0;">
              <option value="all" ${filterScope === 'all' ? 'selected' : ''}>Todos</option>
              <option value="public" ${filterScope === 'public' ? 'selected' : ''}>Solo Públicos</option>
              <option value="admin" ${filterScope === 'admin' ? 'selected' : ''}>Solo Catálogo Admin</option>
              <option value="private" ${filterScope === 'private' ? 'selected' : ''}>Solo Privados</option>
            </select>
          </div>
        </div>
        <div style="overflow-x:auto; max-height:360px;">
          <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
            <thead>
              <tr style="border-bottom:2px solid var(--border); text-align:left;">
                <th style="padding:0.5rem 0.4rem;">ID</th>
                <th style="padding:0.5rem 0.4rem;">Foto</th>
                <th style="padding:0.5rem 0.4rem;">Producto / SKU</th>
                <th style="padding:0.5rem 0.4rem;">Categoría</th>
                <th style="padding:0.5rem 0.4rem;">Precio</th>
                <th style="padding:0.5rem 0.4rem;">Visibilidad</th>
                <th style="padding:0.5rem 0.4rem;">Origen</th>
                <th style="padding:0.5rem 0.4rem; text-align:right;">Acción</th>
              </tr>
            </thead>
            <tbody id="adm-prod-tbody">
              ${renderProductsTableRows()}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Modal Admin: Editar Producto Global e Imágenes -->
      <dialog id="dialog-adm-product" aria-labelledby="dialog-adm-product-title">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
          <h2 id="dialog-adm-product-title" style="margin:0;"><i class="fa-solid fa-images" style="color:var(--brand);"></i> Editar Producto e Imágenes</h2>
          <button type="button" class="btn btn-sm" id="btn-close-adm-prod-dialog" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
        </div>

        <form id="form-adm-edit-product">
          <input type="hidden" id="adm-edit-prod-id" name="id">

          <div class="stat-box" style="margin-bottom:0.75rem;">
            <strong style="display:block; margin-bottom:0.45rem;">Imagen Principal</strong>
            <div style="display:flex; gap:0.75rem; align-items:center; flex-wrap:wrap;">
              <div id="adm-edit-main-preview" class="adm-modal-main-preview"></div>
              <div style="flex:1; min-width:210px;">
                <div class="field" style="margin-bottom:0.45rem;">
                  <label for="adm-edit-prod-file">Subir nueva imagen (compresión WebP automática)</label>
                  <input type="file" id="adm-edit-prod-file" accept="image/*">
                </div>
                <div class="field" style="margin-bottom:0.35rem;">
                  <label for="adm-edit-prod-image-url">O URL directa de imagen</label>
                  <div style="display:flex; gap:0.35rem;">
                    <input type="text" id="adm-edit-prod-image-url" name="image_url" placeholder="https://... o /api/storage/remote/..." style="flex:1; margin:0;">
                    <button type="button" class="btn btn-sm btn-danger" id="btn-adm-clear-main-image" title="Quitar imagen principal">
                      <i class="fa-solid fa-eraser"></i> Quitar
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="stat-box" style="margin-bottom:0.75rem;">
            <strong style="display:block; margin-bottom:0.45rem;">Galería / Imágenes Adicionales</strong>
            <div id="adm-edit-extra-gallery" class="adm-extra-gallery"></div>
            <div class="field" style="margin:0.5rem 0 0 0;">
              <label for="adm-edit-prod-extra-files">Agregar fotos adicionales</label>
              <input type="file" id="adm-edit-prod-extra-files" accept="image/*" multiple>
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="adm-edit-prod-name">Nombre *</label>
              <input type="text" id="adm-edit-prod-name" name="name" required>
            </div>
            <div class="field">
              <label for="adm-edit-prod-category">Categoría</label>
              <input type="text" id="adm-edit-prod-category" name="category">
            </div>
          </div>

          <div class="field">
            <label for="adm-edit-prod-description">Descripción</label>
            <textarea id="adm-edit-prod-description" name="description" rows="2"></textarea>
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="adm-edit-prod-price">Precio</label>
              <input type="number" id="adm-edit-prod-price" name="price" step="0.01" min="0">
            </div>
            <div class="field">
              <label for="adm-edit-prod-visibility">Visibilidad</label>
              <select id="adm-edit-prod-visibility" name="visibility">
                <option value="public">Público (Global)</option>
                <option value="private">Privado</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="adm-edit-prod-quantity">Cantidad (unidades)</label>
              <input type="text" id="adm-edit-prod-quantity" name="quantity" placeholder="Ej: 1, 2, Pack x6">
            </div>
            <div class="field">
              <label for="adm-edit-prod-measure-value">Contenido (g / kg / ml / L)</label>
              <div class="measure-input-group">
                <input type="number" id="adm-edit-prod-measure-value" name="measure_value" step="0.01" min="0" placeholder="Ej: 500">
                <select id="adm-edit-prod-measure-unit" name="measure_unit" aria-label="Unidad de medida">
                  <option value="">Unidad</option>
                  <option value="g">g</option>
                  <option value="kg">kg</option>
                  <option value="ml">ml</option>
                  <option value="L">L</option>
                  <option value="cc">cc</option>
                  <option value="un">un</option>
                </select>
              </div>
            </div>
          </div>

          <div class="grid-3" style="align-items:center;">
            <div class="field">
              <label for="adm-edit-prod-barcode">Código de barras / SKU</label>
              <input type="text" id="adm-edit-prod-barcode" name="barcode">
            </div>
            <div class="field">
              <label for="adm-edit-prod-store">Lugar donde conseguir</label>
              <input type="text" id="adm-edit-prod-store" name="store_location" list="adm-stores-list" placeholder="Ej: Tadicor, Carrefour, Feria">
              <datalist id="adm-stores-list">
                <option value="Tadicor">
                <option value="Carrefour">
                <option value="ChangoMás">
                <option value="Día">
                <option value="Coto">
                <option value="Feria">
                <option value="Verdulería">
                <option value="Farmacity">
              </datalist>
            </div>
            <div class="field">
              <label style="display:flex; align-items:center; gap:0.45rem; cursor:pointer; font-weight:600;">
                <input type="checkbox" id="adm-edit-prod-pack" name="is_pack">
                ¿Es un pack / combo?
              </label>
            </div>
          </div>

          <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
            <button type="button" class="btn" id="btn-cancel-adm-prod-dialog">Cancelar</button>
            <button type="submit" id="btn-save-adm-prod-dialog" class="btn btn-primary">
              <i class="fa-solid fa-floppy-disk"></i> Guardar Producto
            </button>
          </div>
        </form>
      </dialog>
    </section>
  `;
}

export function bindAdminProductsEconomyEvents(container, rerenderSection) {
  const refreshEconomyUI = async newEconomy => {
    const economy = newEconomy || (await api('/api/admin/products-economy'));
    const root = document.getElementById('admin-products-economy-section');
    if (root && typeof rerenderSection === 'function') {
      root.outerHTML = renderAdminProductsEconomySection(economy);
      bindAdminProductsEconomyEvents(container, rerenderSection);
    }
  };

  document.getElementById('btn-adm-refresh-prod-economy')?.addEventListener('click', async () => {
    try {
      await refreshEconomyUI();
      showStatus('Economía global de productos actualizada.');
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('form-adm-adjust-prices')?.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/products/adjust-prices', {
        method: 'POST',
        body: {
          scope: fd.get('scope'),
          category: fd.get('category'),
          percent: Number(fd.get('percent')),
          roundStep: Number(fd.get('roundStep') || 0)
        }
      });
      showStatus(`Precios ajustados (${res.percent > 0 ? '+' : ''}${res.percent}%) en ${res.updatedCount} producto(s).`);
      await refreshEconomyUI(res.productsEconomy);
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('btn-adm-fill-bulk-sample')?.addEventListener('click', () => {
    const rawEl = document.getElementById('adm-bulk-raw');
    if (rawEl) rawEl.value = BULK_SAMPLE_CSV;
  });

  document.getElementById('adm-bulk-file')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const rawEl = document.getElementById('adm-bulk-raw');
    if (rawEl) rawEl.value = await file.text();
  });

  document.getElementById('btn-adm-bulk-preview')?.addEventListener('click', async () => {
    const rawText = document.getElementById('adm-bulk-raw')?.value || '';
    const defaultCategory = document.getElementById('adm-bulk-default-cat')?.value || 'General';
    const box = document.getElementById('adm-bulk-preview-box');
    const statusEl = document.getElementById('adm-bulk-status');
    try {
      const res = await api('/api/admin/products/bulk', {
        method: 'POST',
        body: { rawText, defaultCategory, dryRun: true }
      });
      if (statusEl) statusEl.textContent = `${res.count} producto(s) listos para importar.`;
      if (box) {
        box.hidden = false;
        box.innerHTML =
          res.count === 0
            ? '<span class="text-muted">No se detectaron filas válidas.</span>'
            : res.items
                .slice(0, 50)
                .map(
                  i => `<div style="padding:0.2rem 0; border-bottom:1px solid var(--border);">
                    <strong>${escapeHtml(i.name)}</strong> · ${formatMoney(i.price)} · Cant: ${escapeHtml(i.quantity)} · Cat: <em>${escapeHtml(i.category)}</em>
                    ${i.barcode ? `· SKU: <code>${escapeHtml(i.barcode)}</code>` : ''}
                    ${i.is_pack ? '<span class="badge">Pack</span>' : ''}
                  </div>`
                )
                .join('') + (res.count > 50 ? `<div class="text-muted">... y ${res.count - 50} más</div>` : '');
      }
    } catch (err) {
      showStatus(err.message, true);
    }
  });

  document.getElementById('btn-adm-bulk-commit')?.addEventListener('click', async () => {
    const rawText = document.getElementById('adm-bulk-raw')?.value || '';
    const defaultCategory = document.getElementById('adm-bulk-default-cat')?.value || 'General';
    const upsertExisting = Boolean(document.getElementById('adm-bulk-upsert')?.checked);
    const btn = document.getElementById('btn-adm-bulk-commit');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/admin/products/bulk', {
        method: 'POST',
        body: { rawText, defaultCategory, upsertExisting, defaultVisibility: 'public' }
      });
      showStatus(
        `Carga masiva completada: ${res.createdCount} creados, ${res.updatedCount} actualizados, ${res.skippedCount} omitidos.`
      );
      await refreshEconomyUI(res.productsEconomy);
    } catch (err) {
      showStatus(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('adm-prod-search')?.addEventListener('input', e => {
    filterText = e.target.value || '';
    const tbody = document.getElementById('adm-prod-tbody');
    if (tbody) tbody.innerHTML = renderProductsTableRows();
  });

  document.getElementById('adm-prod-scope')?.addEventListener('change', e => {
    filterScope = e.target.value || 'all';
    const tbody = document.getElementById('adm-prod-tbody');
    if (tbody) tbody.innerHTML = renderProductsTableRows();
  });

  const renderModalMainPreview = src => {
    const box = document.getElementById('adm-edit-main-preview');
    if (!box) return;
    box.innerHTML = src
      ? `<img src="${escapeHtml(src)}" alt="Vista previa producto" class="adm-modal-main-img">`
      : '<div class="adm-modal-main-empty"><i class="fa-solid fa-image"></i><small>Sin imagen</small></div>';
  };

  const renderModalExtraGallery = () => {
    const gallery = document.getElementById('adm-edit-extra-gallery');
    if (!gallery) return;
    if (!editingExtraImages.length) {
      gallery.innerHTML = '<small class="text-muted">Sin fotos adicionales cargadas.</small>';
      return;
    }
    gallery.innerHTML = editingExtraImages
      .map(
        (url, idx) => `
          <div class="adm-extra-thumb-wrap">
            <img src="${escapeHtml(url)}" alt="Extra ${idx + 1}" class="adm-extra-thumb">
            <button type="button" class="btn btn-sm btn-danger adm-extra-rm-btn" data-rm-extra-idx="${idx}" title="Quitar imagen">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
        `
      )
      .join('');
  };

  const openEditProductModal = (prod = null) => {
    const dialog = document.getElementById('dialog-adm-product');
    if (!dialog) return;
    const isEdit = Boolean(prod && prod.id);
    const titleEl = document.getElementById('dialog-adm-product-title');
    if (titleEl) {
      titleEl.innerHTML = isEdit
        ? '<i class="fa-solid fa-images" style="color:var(--brand);"></i> Editar Producto e Imágenes'
        : '<i class="fa-solid fa-plus" style="color:var(--brand);"></i> Cargar Nuevo Producto Público';
    }
    document.getElementById('adm-edit-prod-id').value = isEdit ? prod.id : '';
    document.getElementById('adm-edit-prod-name').value = prod?.name || '';
    document.getElementById('adm-edit-prod-category').value = prod?.category || 'General';
    document.getElementById('adm-edit-prod-description').value = prod?.description || '';
    document.getElementById('adm-edit-prod-price').value = prod?.price !== undefined ? Number(prod.price) : '';
    document.getElementById('adm-edit-prod-quantity').value = prod?.quantity || '1';
    const admMeasValEl = document.getElementById('adm-edit-prod-measure-value');
    const admMeasUnitEl = document.getElementById('adm-edit-prod-measure-unit');
    if (admMeasValEl) admMeasValEl.value = prod?.measure_value !== null && prod?.measure_value !== undefined && prod?.measure_value !== '' ? Number(prod.measure_value) : '';
    if (admMeasUnitEl) admMeasUnitEl.value = prod?.measure_unit || '';
    document.getElementById('adm-edit-prod-visibility').value = prod?.visibility === 'private' ? 'private' : 'public';
    document.getElementById('adm-edit-prod-barcode').value = prod?.barcode || '';
    document.getElementById('adm-edit-prod-store').value = prod?.store_location || '';
    document.getElementById('adm-edit-prod-pack').checked = Boolean(prod?.is_pack);
    document.getElementById('adm-edit-prod-image-url').value = prod?.image_url || '';

    const mainFile = document.getElementById('adm-edit-prod-file');
    const extraFiles = document.getElementById('adm-edit-prod-extra-files');
    if (mainFile) mainFile.value = '';
    if (extraFiles) extraFiles.value = '';

    editingExtraImages = Array.isArray(prod?.extra_images) ? [...prod.extra_images] : [];
    renderModalMainPreview(prod?.image_url || '');
    renderModalExtraGallery();
    dialog.showModal();
  };

  document.getElementById('btn-adm-new-product')?.addEventListener('click', () => {
    openEditProductModal(null);
  });

  const closeEditProductModal = () => {
    const dialog = document.getElementById('dialog-adm-product');
    if (dialog?.open) dialog.close();
  };

  document.getElementById('btn-close-adm-prod-dialog')?.addEventListener('click', closeEditProductModal);
  document.getElementById('btn-cancel-adm-prod-dialog')?.addEventListener('click', closeEditProductModal);

  document.getElementById('adm-edit-prod-image-url')?.addEventListener('input', e => {
    renderModalMainPreview(e.target.value?.trim() || '');
  });

  document.getElementById('btn-adm-clear-main-image')?.addEventListener('click', () => {
    const urlInput = document.getElementById('adm-edit-prod-image-url');
    const fileInput = document.getElementById('adm-edit-prod-file');
    if (urlInput) urlInput.value = '';
    if (fileInput) fileInput.value = '';
    renderModalMainPreview('');
  });

  document.getElementById('adm-edit-prod-file')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      renderModalMainPreview(dataUrl);
    } catch (_) {}
  });

  document.getElementById('adm-edit-extra-gallery')?.addEventListener('click', e => {
    const rmBtn = e.target.closest('[data-rm-extra-idx]');
    if (!rmBtn) return;
    const idx = Number(rmBtn.dataset.rmExtraIdx);
    if (Number.isInteger(idx)) {
      editingExtraImages.splice(idx, 1);
      renderModalExtraGallery();
    }
  });

  document.getElementById('form-adm-edit-product')?.addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-adm-prod-dialog');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const id = Number(document.getElementById('adm-edit-prod-id')?.value);
      const mainFileInput = document.getElementById('adm-edit-prod-file');
      const extraFilesInput = document.getElementById('adm-edit-prod-extra-files');

      let imageUrl = document.getElementById('adm-edit-prod-image-url')?.value?.trim() || '';
      if (mainFileInput?.files?.length) {
        imageUrl = await fileToUploadedUrl(mainFileInput, { profile: 'product' });
      }

      let nextExtra = [...editingExtraImages];
      if (extraFilesInput?.files?.length) {
        const uploadedExtra = await filesToUploadedMedia(extraFilesInput, { profile: 'product' });
        nextExtra = [...nextExtra, ...uploadedExtra.map(m => m.url)];
      }

      const payload = {
        name: document.getElementById('adm-edit-prod-name')?.value?.trim() || '',
        category: document.getElementById('adm-edit-prod-category')?.value?.trim() || 'General',
        description: document.getElementById('adm-edit-prod-description')?.value?.trim() || '',
        price: Number(document.getElementById('adm-edit-prod-price')?.value || 0),
        quantity: document.getElementById('adm-edit-prod-quantity')?.value?.trim() || '1',
        measure_value: document.getElementById('adm-edit-prod-measure-value')?.value ?? '',
        measure_unit: document.getElementById('adm-edit-prod-measure-unit')?.value || '',
        visibility: document.getElementById('adm-edit-prod-visibility')?.value === 'private' ? 'private' : 'public',
        barcode: document.getElementById('adm-edit-prod-barcode')?.value?.trim() || '',
        store_location: document.getElementById('adm-edit-prod-store')?.value?.trim() || '',
        is_pack: Boolean(document.getElementById('adm-edit-prod-pack')?.checked),
        image_url: imageUrl,
        extra_images: nextExtra
      };

      const res = id
        ? await api(`/api/admin/products/${id}`, { method: 'PUT', body: payload })
        : await api('/api/admin/products', { method: 'POST', body: payload });
      closeEditProductModal();
      showStatus(id ? `Producto #${id} e imágenes actualizados.` : `Producto "${payload.name}" creado en el catálogo.`);
      await refreshEconomyUI(res.productsEconomy);
    } catch (err) {
      showStatus(err.message, true);
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  document.getElementById('adm-prod-tbody')?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-adm-prod-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.admProdAction;
    const rowEl = document.querySelector(`[data-adm-prod-row="${id}"]`);

    if (action === 'edit') {
      const prod = (currentEconomy.products || []).find(p => Number(p.id) === id);
      if (prod) openEditProductModal(prod);
      return;
    }

    if (action === 'save' && rowEl) {
      const name = rowEl.querySelector('[data-adm-prod-field="name"]')?.value?.trim();
      const category = rowEl.querySelector('[data-adm-prod-field="category"]')?.value?.trim();
      const price = Number(rowEl.querySelector('[data-adm-prod-field="price"]')?.value || 0);
      const visibility = rowEl.querySelector('[data-adm-prod-field="visibility"]')?.value;
      try {
        const res = await api(`/api/admin/products/${id}`, {
          method: 'PUT',
          body: { name, category, price, visibility }
        });
        showStatus(`Producto #${id} actualizado.`);
        await refreshEconomyUI(res.productsEconomy);
      } catch (err) {
        showStatus(err.message, true);
      }
    } else if (action === 'delete') {
      try {
        const res = await api(`/api/admin/products/${id}`, { method: 'DELETE' });
        showStatus(`Producto #${id} eliminado.`);
        await refreshEconomyUI(res.productsEconomy);
      } catch (err) {
        showStatus(err.message, true);
      }
    }
  });
}
