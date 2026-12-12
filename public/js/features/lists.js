import { api } from '../core/api.js';
import { escapeHtml, formatMoney } from '../core/utils.js';
import { fileToUploadedUrl, filesToUploadedMedia, fileToCompressedDataUrl } from '../core/upload.js';
import { supportsClientOcr, runClientReceiptOcr } from '../core/receipt-ocr-client.js';

/* ================= LISTAS Y COMPRAS + CATÁLOGO DE PRODUCTOS ================= */

let cachedLists = [];
let cachedProducts = [];
let activeSubTab = 'lists'; // 'lists' | 'products' | 'economy'
let productFilterText = '';
let productFilterVisibility = 'all';
let productFilterCategory = '';
let keepImportPreview = null;
let keepPreviewFilter = 'all'; // 'all' | 'included' | 'skipped'
let globalEcoState = {
  loaded: false,
  loading: false,
  q: '',
  category: '',
  store: '',
  sort: 'recent',
  offset: 0,
  limit: 50,
  data: null
};
let activeModalListId = null;
let modalListSearch = '';
let modalListStatusFilter = 'all'; // 'all' | 'pending' | 'checked'
let modalListCategoryFilter = '';
let listsAbortController = null;
let receiptPhotosQueue = [];
let receiptScanPreview = null;
let receiptPreviewFilter = 'all'; // 'all' | 'new' | 'diff'
let exportListDraft = null;

const MEASURE_UNIT_OPTIONS = [
  { value: '', label: '—', shortLabel: '—' },
  { value: 'g', label: 'g (gramos)', shortLabel: 'g' },
  { value: 'kg', label: 'kg (kilos)', shortLabel: 'kg' },
  { value: 'ml', label: 'ml', shortLabel: 'ml' },
  { value: 'L', label: 'L (litros)', shortLabel: 'L' },
  { value: 'cc', label: 'cc', shortLabel: 'cc' },
  { value: 'un', label: 'un (unidades)', shortLabel: 'un' }
];

function formatMeasureLabel(value, unit) {
  const cleanUnit = String(unit || '').trim();
  if (value === null || value === undefined || value === '' || !cleanUnit) return '';
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `${num} ${cleanUnit}`;
}

function renderMeasureSelectOptions(selectedUnit = '', { compact = false } = {}) {
  const clean = String(selectedUnit || '').trim();
  return MEASURE_UNIT_OPTIONS.map(
    opt => `<option value="${escapeHtml(opt.value)}" ${opt.value === clean ? 'selected' : ''}>${escapeHtml(compact ? opt.shortLabel : opt.label)}</option>`
  ).join('');
}

function bindDirectFormSubmit(formId, ctx, formKey, signal) {
  const form = document.getElementById(formId);
  if (!form) return;
  form.addEventListener(
    'submit',
    async e => {
      e.preventDefault();
      e.stopPropagation();
      const handler = listsFeature.forms?.[formKey];
      if (!handler) return;
      const fd = new FormData(form);
      const data = Object.fromEntries(fd.entries());
      try {
        await handler(ctx, data, form);
      } catch (err) {
        console.error(`Error al procesar ${formId}:`, err);
        ctx.showStatus(err.message, true);
      }
    },
    { signal }
  );
}

const DEFAULT_CATEGORIES = [
  'Frutas y verduras',
  'Almacén',
  'Bebidas',
  'Lácteos',
  'Limpieza',
  'Carnicería',
  'Panadería / Snacks',
  'Farmacia / Cuidado',
  'Hogar',
  'General'
];

const QUICK_PRODUCT_SECTIONS = [
  { key: '', label: 'Todos', icon: 'fa-border-all' },
  { key: 'Frutas y verduras', label: 'Frutas y verduras', icon: 'fa-apple-whole' },
  { key: 'Almacén', label: 'Almacén', icon: 'fa-jar' },
  { key: 'Lácteos', label: 'Lácteos', icon: 'fa-cheese' },
  { key: 'Limpieza', label: 'Limpieza', icon: 'fa-pump-soap' },
  { key: 'Carnicería', label: 'Carnicería', icon: 'fa-drumstick-bite' },
  { key: 'Bebidas', label: 'Bebidas', icon: 'fa-bottle-water' }
];

function normalizeSearchStr(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function findProductSuggestions(query) {
  const q = normalizeSearchStr(query);
  if (!q) return [];
  const scored = [];
  for (const p of cachedProducts) {
    const nameN = normalizeSearchStr(p.name);
    const catN = normalizeSearchStr(p.category);
    const bcN = normalizeSearchStr(p.barcode);
    const descN = normalizeSearchStr(p.description);
    let score = -1;
    if (nameN.startsWith(q)) score = 0;
    else if (nameN.includes(q)) score = 1;
    else if (catN.includes(q) || bcN.includes(q) || descN.includes(q)) score = 2;
    if (score >= 0) scored.push({ score, p });
  }
  scored.sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, 7).map(s => s.p);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function detectBarcodeFromFile(file) {
  if (!file || !('BarcodeDetector' in window)) return '';
  try {
    const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code', 'itf'];
    const detector = new window.BarcodeDetector({ formats });
    let bitmap = null;
    if ('createImageBitmap' in window) {
      bitmap = await createImageBitmap(file);
    } else {
      const img = new Image();
      const url = URL.createObjectURL(file);
      try {
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = rej;
          img.src = url;
        });
        bitmap = img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const results = await detector.detect(bitmap);
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    const first = Array.isArray(results) ? results.find(r => r?.rawValue) : null;
    return first ? String(first.rawValue).trim() : '';
  } catch {
    return '';
  }
}

function recalcAndSortList(list, serverTotals = null) {
  list.items = (list.items || []).slice().sort((a, b) => {
    const ca = a.checked ? 1 : 0;
    const cb = b.checked ? 1 : 0;
    if (ca !== cb) return ca - cb;
    return Number(a.id) - Number(b.id);
  });
  if (serverTotals) {
    list.totalPrice = Number(serverTotals.totalPrice || 0);
    list.checkedPrice = Number(serverTotals.checkedPrice || 0);
  } else {
    list.totalPrice = list.items.reduce((acc, i) => acc + Number(i.price || 0), 0);
    list.checkedPrice = list.items.filter(i => i.checked).reduce((acc, i) => acc + Number(i.price || 0), 0);
  }
}

function renderListItemRowHtml(item, listId) {
  const mLabel = formatMeasureLabel(
    item.measure_value ?? item.product_measure_value,
    item.measure_unit || item.product_measure_unit
  );
  return `<li class="stat-box" data-item-row="${item.id}" style="padding:0.55rem 0.75rem; display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
    <label style="display:flex; align-items:center; gap:0.6rem; cursor:pointer; font-weight:400; flex:1; min-width:0;">
      <input type="checkbox" data-action="toggle-list-item" data-id="${item.id}" data-list-id="${listId}" ${item.checked ? 'checked' : ''}>
      <span style="overflow-wrap:anywhere; ${item.checked ? 'text-decoration:line-through; opacity:0.6;' : ''}">
        ${item.product_image_url ? `<img src="${escapeHtml(item.product_image_url)}" alt="" class="list-item-mini-thumb" loading="lazy">` : ''}
        <strong>${escapeHtml(item.name)}</strong> (${escapeHtml(item.quantity)}) — ${formatMoney(item.price)}
        ${mLabel ? `<span class="badge">${escapeHtml(mLabel)}</span>` : ''}
        ${item.product_id ? `<span class="badge badge-success list-item-prod-badge" title="Relacionado con producto: ${escapeHtml(item.product_name || item.name)}"><i class="fa-solid fa-link"></i> Producto</span>` : ''}
        ${item.category ? `<span class="badge list-item-cat-badge">${escapeHtml(item.category)}</span>` : ''}
      </span>
    </label>
    <div style="display:flex; gap:0.35rem; align-items:center; flex-shrink:0;">
      ${
        !item.product_id
          ? `<button type="button" class="btn btn-sm" data-action="convert-item-to-product" data-id="${item.id}" data-list-id="${listId}" title="Convertir a Producto en el catálogo">
              <i class="fa-solid fa-box-open"></i>
            </button>`
          : ''
      }
      <button type="button" class="btn btn-sm" data-action="edit-list-item" data-id="${item.id}" data-list-id="${listId}" aria-label="Editar ${escapeHtml(item.name)}">
        <i class="fa-solid fa-pen-to-square"></i>
      </button>
      <button type="button" class="btn btn-sm btn-danger" data-action="delete-list-item" data-id="${item.id}" data-list-id="${listId}" aria-label="Eliminar ${escapeHtml(item.name)}">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  </li>`;
}

function renderListAddFormHtml(l, suffix = '') {
  const formId = suffix ? `form-add-list-item-${l.id}-${suffix}` : `form-add-list-item-${l.id}`;
  const popoverKey = suffix ? `${l.id}-${suffix}` : `${l.id}`;
  return `
    <form id="${formId}" class="form-add-list-item list-item-form-grid" data-list-id="${l.id}" data-popover-key="${popoverKey}" autocomplete="off">
      <div class="list-item-name-wrap">
        <input type="text" name="name" placeholder="Producto / ítem * (busca o escribe libre)" aria-label="Nombre del ítem" autocomplete="off" required>
        <input type="hidden" name="product_id" value="">
        <input type="hidden" name="category" value="">
        <div class="list-item-linked-pill" data-linked-pill="${popoverKey}" hidden></div>
        <div class="list-item-suggest-popover" data-suggest-popover="${popoverKey}" role="listbox" aria-label="Coincidencias de productos" hidden></div>
      </div>
      <input type="number" name="price" step="0.01" min="0" placeholder="Precio" aria-label="Precio">
      <input type="text" name="quantity" value="1" placeholder="Cant." aria-label="Cantidad">
      <div class="measure-input-group">
        <input type="number" name="measure_value" step="0.01" min="0" placeholder="Gramos" aria-label="Peso o volumen">
        <select name="measure_unit" aria-label="Unidad de medida">
          ${renderMeasureSelectOptions('g', { compact: true })}
        </select>
      </div>
      <button type="submit" class="btn btn-primary" aria-label="Agregar ítem"><i class="fa-solid fa-plus"></i></button>
    </form>
  `;
}

function renderListCardInner(l) {
  const items = l.items || [];
  const pendingCount = items.filter(i => !i.checked).length;
  const recentFive = items
    .slice()
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 5);
  const quickProductOptions = cachedProducts
    .map(p => `<option value="${p.id}">${escapeHtml(p.name)} (${escapeHtml(p.quantity)} · ${formatMoney(p.price)})</option>`)
    .join('');

  return `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
      <h3 style="margin:0;"><i class="fa-solid fa-list-ul"></i> ${escapeHtml(l.name)}</h3>
      <div style="display:flex; gap:0.35rem; align-items:center;">
        <button type="button" class="btn btn-sm btn-primary" data-action="open-list-modal" data-id="${l.id}">
          <i class="fa-solid fa-up-right-and-down-left-from-center"></i> Ver lista (${items.length})
        </button>
        <button type="button" class="btn btn-sm btn-danger" data-action="delete-list" data-id="${l.id}" aria-label="Eliminar Lista"><i class="fa-solid fa-trash-can"></i></button>
      </div>
    </div>
    <p class="text-muted">Total: <strong>${formatMoney(l.totalPrice)}</strong> · Comprado: <strong class="text-ok">${formatMoney(l.checkedPrice)}</strong> · Pendientes: <strong>${pendingCount}</strong></p>

    ${renderListAddFormHtml(l)}

    ${
      cachedProducts.length > 0
        ? `<div class="list-quick-product-bar">
            <select data-quick-product-select="${l.id}" aria-label="Elegir producto guardado para ${escapeHtml(l.name)}">
              <option value="">+ Agregar desde Productos...</option>
              ${quickProductOptions}
            </select>
            <button type="button" class="btn btn-sm" data-action="quick-add-product-to-list" data-list-id="${l.id}">
              <i class="fa-solid fa-basket-shopping"></i> Sumar
            </button>
          </div>`
        : ''
    }

    ${
      items.length === 0
        ? '<p class="text-muted">Lista vacía.</p>'
        : `<ul style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:0.45rem;">
            ${recentFive.map(item => renderListItemRowHtml(item, l.id)).join('')}
          </ul>
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:0.65rem; padding-top:0.55rem; border-top:1px solid var(--border);">
            <small class="text-muted">
              ${items.length > 5 ? `Mostrando los últimos 5 de ${items.length} ítems` : `${items.length} ítem(s) en total`}
            </small>
            <button type="button" class="btn btn-sm" data-action="open-list-modal" data-id="${l.id}">
              <i class="fa-solid fa-list-check"></i> Ver / Administrar lista completa
            </button>
          </div>`
    }
  `;
}

function renderFullListModalContent(listId) {
  const modalBody = document.getElementById('dialog-view-list-body');
  const modalTitle = document.getElementById('dialog-view-list-title');
  const l = cachedLists.find(x => Number(x.id) === Number(listId));
  if (!modalBody || !l) return;
  const prevScrollTop = modalBody.querySelector('.list-modal-items-scroll')?.scrollTop || 0;

  const allItems = l.items || [];
  const pendingCount = allItems.filter(i => !i.checked).length;
  const categories = Array.from(new Set(allItems.map(i => String(i.category || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const q = normalizeSearchStr(modalListSearch);
  const catFilter = normalizeSearchStr(modalListCategoryFilter);

  const visibleItems = allItems.filter(item => {
    if (modalListStatusFilter === 'pending' && item.checked) return false;
    if (modalListStatusFilter === 'checked' && !item.checked) return false;
    if (catFilter && normalizeSearchStr(item.category || '') !== catFilter) return false;
    if (q) {
      const hay = normalizeSearchStr(`${item.name} ${item.category || ''} ${item.product_name || ''}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (modalTitle) {
    modalTitle.innerHTML = `<i class="fa-solid fa-list-check" style="color:var(--brand);"></i> ${escapeHtml(l.name)}`;
  }

  const quickProductOptions = cachedProducts
    .map(p => `<option value="${p.id}">${escapeHtml(p.name)} (${escapeHtml(p.quantity)} · ${formatMoney(p.price)})</option>`)
    .join('');

  modalBody.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.75rem;">
      <p class="text-muted" style="margin:0;">
        Total: <strong>${formatMoney(l.totalPrice)}</strong> · Comprado: <strong class="text-ok">${formatMoney(l.checkedPrice)}</strong> · ${pendingCount} pendiente(s) de ${allItems.length}
      </p>
      <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
        <button type="button" class="btn btn-sm btn-primary" data-action="open-export-list-products" data-id="${l.id}" ${allItems.length === 0 ? 'disabled' : ''}>
          <i class="fa-solid fa-file-export"></i> Exportar a Productos
        </button>
        <button type="button" class="btn btn-sm btn-danger" data-action="delete-list" data-id="${l.id}">
          <i class="fa-solid fa-trash-can"></i> Eliminar Lista
        </button>
      </div>
    </div>

    ${renderListAddFormHtml(l, 'modal')}

    ${
      cachedProducts.length > 0
        ? `<div class="list-quick-product-bar">
            <select data-quick-product-select="${l.id}" aria-label="Elegir producto guardado">
              <option value="">+ Agregar desde Productos...</option>
              ${quickProductOptions}
            </select>
            <button type="button" class="btn btn-sm" data-action="quick-add-product-to-list" data-list-id="${l.id}">
              <i class="fa-solid fa-basket-shopping"></i> Sumar
            </button>
          </div>`
        : ''
    }

    <div class="list-modal-filters">
      <input type="search" id="modal-list-search-input" value="${escapeHtml(modalListSearch)}" placeholder="Buscar dentro de esta lista..." style="margin:0; flex:1; min-width:170px;">
      <select id="modal-list-status-select" style="margin:0;">
        <option value="all" ${modalListStatusFilter === 'all' ? 'selected' : ''}>Todos (${allItems.length})</option>
        <option value="pending" ${modalListStatusFilter === 'pending' ? 'selected' : ''}>Pendientes (${pendingCount})</option>
        <option value="checked" ${modalListStatusFilter === 'checked' ? 'selected' : ''}>Comprados (${allItems.length - pendingCount})</option>
      </select>
      ${
        categories.length > 0
          ? `<select id="modal-list-cat-select" style="margin:0;">
              <option value="">Todas las secciones</option>
              ${categories.map(c => `<option value="${escapeHtml(c)}" ${c === modalListCategoryFilter ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>`
          : ''
      }
    </div>

    <div class="list-modal-items-scroll">
      ${
        visibleItems.length === 0
          ? '<p class="text-muted" style="margin:0.5rem 0;">No hay ítems que coincidan con el filtro.</p>'
          : `<ul style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:0.45rem;">
              ${visibleItems.map(item => renderListItemRowHtml(item, l.id)).join('')}
            </ul>`
      }
    </div>
  `;

  document.getElementById('modal-list-search-input')?.addEventListener('input', e => {
    modalListSearch = e.target.value || '';
    renderFullListModalContent(listId);
    const nextInput = document.getElementById('modal-list-search-input');
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
    }
  });
  document.getElementById('modal-list-status-select')?.addEventListener('change', e => {
    modalListStatusFilter = e.target.value || 'all';
    renderFullListModalContent(listId);
  });
  document.getElementById('modal-list-cat-select')?.addEventListener('change', e => {
    modalListCategoryFilter = e.target.value || '';
    renderFullListModalContent(listId);
  });

  const nextScrollEl = modalBody.querySelector('.list-modal-items-scroll');
  if (nextScrollEl && prevScrollTop > 0) {
    nextScrollEl.scrollTop = prevScrollTop;
  }
}

function renderEmptyListsNotice() {
  const grid = document.getElementById('lists-grid');
  if (!grid) return;
  if (cachedLists.length === 0) {
    grid.innerHTML = '<section id="lists-empty-state" class="card" style="grid-column: 1 / -1;"><p class="text-muted" style="margin:0;">Aún no tienen listas creadas. ¡Crea la primera arriba!</p></section>';
  }
}

function syncListCardDom(listId, { focusInput = false } = {}) {
  const list = cachedLists.find(l => Number(l.id) === Number(listId));
  const card = document.querySelector(`[data-list-card="${listId}"]`);
  if (!list || !card) return;
  card.innerHTML = renderListCardInner(list);
  if (focusInput) {
    card.querySelector('input[name="name"]')?.focus();
  }
  const viewModal = document.getElementById('dialog-view-list');
  if (viewModal?.open && Number(activeModalListId) === Number(listId)) {
    renderFullListModalContent(listId);
  }
}

function syncAllListsQuickSelects() {
  cachedLists.forEach(l => syncListCardDom(l.id));
}

function findListAndItem(itemId, listIdHint = null) {
  const numericItemId = Number(itemId);
  if (listIdHint !== null && listIdHint !== undefined) {
    const hintedList = cachedLists.find(l => Number(l.id) === Number(listIdHint));
    const found = hintedList?.items?.find(i => Number(i.id) === numericItemId);
    if (found) return { list: hintedList, item: found };
  }
  for (const list of cachedLists) {
    const found = (list.items || []).find(i => Number(i.id) === numericItemId);
    if (found) return { list, item: found };
  }
  return { list: null, item: null };
}

function getFilteredProducts() {
  const q = productFilterText.trim().toLowerCase();
  const cat = normalizeSearchStr(productFilterCategory);
  return cachedProducts.filter(p => {
    if (productFilterVisibility === 'mine' && !p.can_edit) return false;
    if (productFilterVisibility === 'public' && p.visibility !== 'public') return false;
    if (cat) {
      const pCat = normalizeSearchStr(p.category || '');
      if (cat === 'frutas y verduras') {
        const isProduce =
          pCat === 'frutas y verduras' ||
          pCat === 'feria' ||
          pCat === 'verduleria' ||
          pCat === 'carniceria / verduleria' ||
          pCat.includes('fruta') ||
          pCat.includes('verdur');
        if (!isProduce) return false;
      } else if (pCat !== cat) {
        return false;
      }
    }
    if (q) {
      const hay = `${p.name} ${p.description} ${p.category} ${p.barcode}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderProductCard(p) {
  const isPublic = p.visibility === 'public';
  const listOptions = cachedLists.map(l => `<option value="${l.id}">${escapeHtml(l.name)}</option>`).join('');

  return `
    <article class="card product-card" data-product-card="${p.id}">
      <div class="product-card-top">
        ${
          p.image_url
            ? `<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" class="product-thumb" loading="lazy">`
            : `<div class="product-thumb product-thumb-empty" aria-hidden="true"><i class="fa-solid fa-box-open"></i></div>`
        }
        <div class="product-card-meta">
          <div class="product-badges">
            <span class="badge ${isPublic ? 'badge-success' : ''}">
              <i class="fa-solid ${isPublic ? 'fa-globe' : 'fa-lock'}" aria-hidden="true"></i>
              ${isPublic ? 'Público' : 'Privado'}
            </span>
            ${p.is_pack ? '<span class="badge"><i class="fa-solid fa-boxes-stacked" aria-hidden="true"></i> Pack</span>' : ''}
            <span class="badge">${escapeHtml(p.category || 'General')}</span>
            ${p.store_location ? `<span class="badge"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ${escapeHtml(p.store_location)}</span>` : ''}
          </div>
          <h3 class="product-title">
            <button type="button" class="product-title-btn" data-action="open-product-detail" data-id="${p.id}">
              ${escapeHtml(p.name)}
            </button>
          </h3>
          <div class="product-price-qty">
            <strong class="product-price">${formatMoney(p.price)}</strong>
            <span class="text-muted">· Cant: ${escapeHtml(p.quantity || '1')}${formatMeasureLabel(p.measure_value, p.measure_unit) ? ` · ${escapeHtml(formatMeasureLabel(p.measure_value, p.measure_unit))}` : ''}</span>
          </div>
          ${
            p.barcode
              ? `<div class="product-barcode"><i class="fa-solid fa-barcode" aria-hidden="true"></i> <code>${escapeHtml(p.barcode)}</code></div>`
              : ''
          }
        </div>
      </div>

      ${p.description ? `<p class="text-muted product-desc">${escapeHtml(p.description)}</p>` : ''}

      <div class="product-card-actions">
        ${
          cachedLists.length > 0
            ? `<div class="product-add-list-group">
                <select data-target-list-for-product="${p.id}" aria-label="Lista destino para ${escapeHtml(p.name)}">
                  ${listOptions}
                </select>
                <button type="button" class="btn btn-sm btn-primary" data-action="add-product-to-list" data-id="${p.id}">
                  <i class="fa-solid fa-cart-plus"></i> A lista
                </button>
              </div>`
            : '<small class="text-muted">Crea una lista para sumarlo</small>'
        }
        ${
          p.can_edit
            ? `<div style="display:flex; gap:0.35rem;">
                <button type="button" class="btn btn-sm" data-action="edit-product" data-id="${p.id}" title="Editar producto">
                  <i class="fa-solid fa-pen-to-square"></i> Editar
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-action="delete-product" data-id="${p.id}" title="Eliminar producto">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </div>`
            : '<small class="text-muted">Catálogo público</small>'
        }
      </div>
    </article>
  `;
}

function renderProductsGrid() {
  const grid = document.getElementById('products-grid');
  const countBadge = document.getElementById('products-count-badge');
  if (!grid) return;

  const filtered = getFilteredProducts();
  if (countBadge) countBadge.textContent = `${filtered.length} producto${filtered.length === 1 ? '' : 's'}`;

  if (filtered.length === 0) {
    grid.innerHTML = `
      <section class="card" style="grid-column: 1 / -1;">
        <p class="text-muted" style="margin:0;">No hay productos que coincidan con tu búsqueda. ¡Agrega uno nuevo o cambia los filtros!</p>
      </section>
    `;
    return;
  }

  grid.innerHTML = filtered.map(renderProductCard).join('');
}

function refreshCategoryFilterOptions() {
  const select = document.getElementById('prod-filter-category');
  const cats = Array.from(
    new Set([
      'Frutas y verduras',
      ...cachedProducts.map(p => String(p.category || '').trim()).filter(Boolean)
    ])
  ).sort((a, b) => a.localeCompare(b));
  const current = productFilterCategory;
  if (select) {
    select.innerHTML = [
      '<option value="">Todas las categorías</option>',
      ...cats.map(c => `<option value="${escapeHtml(c)}" ${c.toLowerCase() === current.toLowerCase() ? 'selected' : ''}>${escapeHtml(c)}</option>`)
    ].join('');
  }
  document.querySelectorAll('[data-action="filter-product-section"]').forEach(btn => {
    const active = normalizeSearchStr(btn.dataset.section || '') === normalizeSearchStr(current);
    btn.classList.toggle('btn-primary', active);
  });
}

function setSubTab(mode) {
  activeSubTab = ['products', 'economy'].includes(mode) ? mode : 'lists';
  const listsPanel = document.getElementById('lists-subpanel');
  const productsPanel = document.getElementById('products-subpanel');
  const economyPanel = document.getElementById('economy-global-subpanel');
  if (listsPanel) listsPanel.hidden = activeSubTab !== 'lists';
  if (productsPanel) productsPanel.hidden = activeSubTab !== 'products';
  if (economyPanel) economyPanel.hidden = activeSubTab !== 'economy';

  document.querySelectorAll('[data-action="switch-lists-tab"]').forEach(btn => {
    const active = btn.dataset.tabMode === activeSubTab;
    btn.classList.toggle('btn-primary', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (activeSubTab === 'economy' && !globalEcoState.loaded && !globalEcoState.loading) {
    loadGlobalEconomyView();
  }
}

async function loadGlobalEconomyView() {
  const root = document.getElementById('global-economy-content');
  if (!root) return;
  globalEcoState.loading = true;
  root.innerHTML = '<div class="card"><p class="text-muted" style="margin:0;"><i class="fa-solid fa-spinner fa-spin"></i> Cargando economía global de productos...</p></div>';

  try {
    const qs = new URLSearchParams({
      q: globalEcoState.q,
      category: globalEcoState.category,
      store: globalEcoState.store,
      sort: globalEcoState.sort,
      limit: String(globalEcoState.limit),
      offset: String(globalEcoState.offset)
    });
    const res = await api(`/api/products/global-economy?${qs.toString()}`);
    globalEcoState.data = res;
    globalEcoState.loaded = true;
    renderGlobalEconomyView();
  } catch (err) {
    root.innerHTML = `<div class="card text-danger"><p style="margin:0;">Error al cargar Economía Global: ${escapeHtml(err.message)}</p></div>`;
  } finally {
    globalEcoState.loading = false;
  }
}

function renderGlobalEconomyView() {
  const root = document.getElementById('global-economy-content');
  const data = globalEcoState.data;
  if (!root || !data) return;

  const s = data.summary || {};
  const comparisons = data.cheapestComparisons || [];
  const storesSummary = data.storesSummary || [];
  const items = data.items || [];
  const totalFiltered = Number(data.totalFiltered || 0);
  const startIdx = totalFiltered === 0 ? 0 : globalEcoState.offset + 1;
  const endIdx = Math.min(totalFiltered, globalEcoState.offset + items.length);
  const listOptions = cachedLists.map(l => `<option value="${l.id}">${escapeHtml(l.name)}</option>`).join('');

  root.innerHTML = `
    <div class="grid-4" style="margin-bottom:1rem;">
      <div class="stat-box">
        <span class="text-muted">Productos en Base de Datos</span>
        <strong style="font-size:1.45rem; color:var(--brand);">${Number(s.totalProducts || 0)}</strong>
        <small class="text-muted">${Number(s.publicCount || 0)} públicos · ${Number(s.privateCount || 0)} privados</small>
      </div>
      <div class="stat-box">
        <span class="text-muted">Precio Promedio</span>
        <strong style="font-size:1.35rem;">${formatMoney(s.avgPrice || 0)}</strong>
        <small class="text-muted">Mín: ${formatMoney(s.minPrice || 0)} · Máx: ${formatMoney(s.maxPrice || 0)}</small>
      </div>
      <div class="stat-box">
        <span class="text-muted">Lugares / Comercios</span>
        <strong style="font-size:1.35rem; color:var(--ok);">${Number(s.storesCount || 0)}</strong>
        <small class="text-muted">${Number(s.categoriesCount || 0)} categorías activas</small>
      </div>
      <div class="stat-box">
        <span class="text-muted">Comparativas de Ahorro</span>
        <strong style="font-size:1.35rem;">${comparisons.length}</strong>
        <small class="text-muted">Productos con varios precios/lugares</small>
      </div>
    </div>

    ${
      storesSummary.length > 0
        ? `<section class="card">
            <h3 style="margin:0 0 0.5rem 0;"><i class="fa-solid fa-store" style="color:var(--brand);"></i> Lugares donde conseguir (clic para filtrar)</h3>
            <div style="display:flex; flex-wrap:wrap; gap:0.4rem;">
              <button type="button" class="btn btn-sm ${!globalEcoState.store ? 'btn-primary' : ''}" data-action="eco-pick-store" data-store="">
                Todos los lugares
              </button>
              ${storesSummary
                .map(
                  st => `<button type="button" class="btn btn-sm ${normalizeSearchStr(globalEcoState.store) === normalizeSearchStr(st.store_location) ? 'btn-primary' : ''}" data-action="eco-pick-store" data-store="${escapeHtml(st.store_location)}">
                    <i class="fa-solid fa-location-dot"></i> ${escapeHtml(st.store_location)} (${st.count} · prom ${formatMoney(st.avgPrice)})
                  </button>`
                )
                .join('')}
            </div>
          </section>`
        : ''
    }

    ${
      comparisons.length > 0
        ? `<section class="card">
            <h3 style="margin:0 0 0.5rem 0;"><i class="fa-solid fa-piggy-bank" style="color:var(--ok);"></i> Dónde está más barato conseguir</h3>
            <div style="overflow-x:auto;">
              <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
                <thead>
                  <tr style="border-bottom:2px solid var(--border); text-align:left;">
                    <th style="padding:0.45rem;">Producto</th>
                    <th style="padding:0.45rem;">Más barato en</th>
                    <th style="padding:0.45rem;">Más caro en</th>
                    <th style="padding:0.45rem;">Ahorro</th>
                  </tr>
                </thead>
                <tbody>
                  ${comparisons
                    .map(
                      c => `<tr style="border-bottom:1px solid var(--border);">
                        <td style="padding:0.45rem;"><strong>${escapeHtml(c.name)}</strong> <small class="text-muted">(${c.offersCount} reg.)</small></td>
                        <td style="padding:0.45rem;"><span class="badge badge-success"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(c.cheapestStore)}</span> <strong>${formatMoney(c.cheapestPrice)}</strong></td>
                        <td style="padding:0.45rem;"><small class="text-muted">${escapeHtml(c.highestStore)} (${formatMoney(c.highestPrice)})</small></td>
                        <td style="padding:0.45rem; color:var(--ok); font-weight:700;">-${formatMoney(c.savingsAmount)}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </section>`
        : ''
    }

    <section class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.65rem;">
        <h3 style="margin:0;"><i class="fa-solid fa-table-list"></i> Todos los Productos (${totalFiltered})</h3>
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
          <input type="search" id="eco-search-input" value="${escapeHtml(globalEcoState.q)}" placeholder="Buscar producto, lugar, SKU..." style="margin:0; min-width:190px;">
          <select id="eco-filter-cat" style="margin:0;">
            <option value="">Todas las categorías</option>
            ${(data.categories || []).map(c => `<option value="${escapeHtml(c)}" ${c === globalEcoState.category ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
          </select>
          <select id="eco-sort-select" style="margin:0;">
            <option value="recent" ${globalEcoState.sort === 'recent' ? 'selected' : ''}>Más recientes</option>
            <option value="cheapest" ${globalEcoState.sort === 'cheapest' ? 'selected' : ''}>Más baratos primero</option>
            <option value="expensive" ${globalEcoState.sort === 'expensive' ? 'selected' : ''}>Más caros primero</option>
            <option value="name" ${globalEcoState.sort === 'name' ? 'selected' : ''}>Nombre A-Z</option>
          </select>
          <button type="button" class="btn btn-sm" data-action="eco-refresh" title="Actualizar datos">
            <i class="fa-solid fa-rotate"></i>
          </button>
        </div>
      </div>

      ${
        items.length === 0
          ? '<p class="text-muted" style="margin:0;">No hay productos que coincidan con estos filtros.</p>'
          : `<div style="overflow-x:auto;">
              <table style="width:100%; border-collapse:collapse; font-size:0.86rem;">
                <thead>
                  <tr style="border-bottom:2px solid var(--border); text-align:left;">
                    <th style="padding:0.45rem;">Producto</th>
                    <th style="padding:0.45rem;">Categoría</th>
                    <th style="padding:0.45rem;">Lugar donde conseguir</th>
                    <th style="padding:0.45rem;">Precio</th>
                    <th style="padding:0.45rem;">Más barato en</th>
                    <th style="padding:0.45rem; text-align:right;">Sumar</th>
                  </tr>
                </thead>
                <tbody>
                  ${items
                    .map(p => {
                      const hasCheaperElsewhere =
                        p.cheapest_store &&
                        normalizeSearchStr(p.cheapest_store) !== normalizeSearchStr(p.store_location) &&
                        Number(p.cheapest_price) < Number(p.price);
                      return `
                        <tr style="border-bottom:1px solid var(--border);">
                          <td style="padding:0.45rem;">
                            ${p.image_url ? `<img src="${escapeHtml(p.image_url)}" alt="" class="list-item-mini-thumb" loading="lazy">` : ''}
                            <strong>${escapeHtml(p.name)}</strong>
                            <small class="text-muted">(${escapeHtml(p.quantity || '1')}${formatMeasureLabel(p.measure_value, p.measure_unit) ? ` · ${escapeHtml(formatMeasureLabel(p.measure_value, p.measure_unit))}` : ''})</small>
                          </td>
                          <td style="padding:0.45rem;"><span class="badge">${escapeHtml(p.category || 'General')}</span></td>
                          <td style="padding:0.45rem;">${p.store_location ? `<i class="fa-solid fa-location-dot" style="color:var(--brand);"></i> ${escapeHtml(p.store_location)}` : '<small class="text-muted">Sin lugar</small>'}</td>
                          <td style="padding:0.45rem; font-weight:700;">${formatMoney(p.price)}</td>
                          <td style="padding:0.45rem;">
                            ${
                              hasCheaperElsewhere
                                ? `<span class="badge badge-success">${escapeHtml(p.cheapest_store)} (${formatMoney(p.cheapest_price)})</span>`
                                : p.cheapest_store
                                  ? `<small class="text-ok">${escapeHtml(p.cheapest_store)} (mejor precio)</small>`
                                  : '<small class="text-muted">—</small>'
                            }
                          </td>
                          <td style="padding:0.45rem; text-align:right; white-space:nowrap;">
                            ${
                              cachedLists.length > 0
                                ? `<select data-target-list-for-product="${p.id}" style="margin:0; max-width:130px; padding:0.25rem; font-size:0.78rem;">${listOptions}</select>
                                   <button type="button" class="btn btn-sm btn-primary" data-action="add-product-to-list" data-id="${p.id}" title="Agregar a lista"><i class="fa-solid fa-cart-plus"></i></button>`
                                : '<small class="text-muted">Sin listas</small>'
                            }
                          </td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:0.75rem; flex-wrap:wrap; gap:0.5rem;">
              <small class="text-muted">Mostrando ${startIdx}–${endIdx} de ${totalFiltered}</small>
              <div style="display:flex; gap:0.4rem;">
                <button type="button" class="btn btn-sm" data-action="eco-prev-page" ${globalEcoState.offset <= 0 ? 'disabled' : ''}>Anterior</button>
                <button type="button" class="btn btn-sm" data-action="eco-next-page" ${endIdx >= totalFiltered ? 'disabled' : ''}>Siguiente</button>
              </div>
            </div>`
      }
    </section>
  `;

  let searchTimer = null;
  document.getElementById('eco-search-input')?.addEventListener('input', e => {
    globalEcoState.q = e.target.value || '';
    globalEcoState.offset = 0;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadGlobalEconomyView(), 220);
  });
  document.getElementById('eco-filter-cat')?.addEventListener('change', e => {
    globalEcoState.category = e.target.value || '';
    globalEcoState.offset = 0;
    loadGlobalEconomyView();
  });
  document.getElementById('eco-sort-select')?.addEventListener('change', e => {
    globalEcoState.sort = e.target.value || 'recent';
    globalEcoState.offset = 0;
    loadGlobalEconomyView();
  });
}

function fillProductModal(product = null, { preserveBarcode = false, convertFromItem = null } = {}) {
  const isConvert = Boolean(convertFromItem && convertFromItem.id);
  const isEdit = !isConvert && Boolean(product && product.id);
  const titleEl = document.getElementById('dialog-product-title');
  const idInput = document.getElementById('prod-id');
  const convertInput = document.getElementById('prod-convert-item-id');
  const convertNotice = document.getElementById('prod-convert-notice');
  const saveBtn = document.getElementById('btn-save-product');
  const existingImgInput = document.getElementById('prod-existing-image-url');
  const existingExtraInput = document.getElementById('prod-existing-extra-images');
  const ocrInput = document.getElementById('prod-ocr-raw-text');
  const fileInput = document.getElementById('prod-image-file');
  const extraFilesInput = document.getElementById('prod-extra-files');
  const previewEl = document.getElementById('prod-image-preview');
  const scanStatusEl = document.getElementById('prod-scan-status');

  if (titleEl) {
    titleEl.innerHTML = isConvert
      ? '<i class="fa-solid fa-box-open" style="color:var(--brand);"></i> Convertir Ítem a Producto'
      : isEdit
        ? '<i class="fa-solid fa-pen-to-square"></i> Editar Producto'
        : '<i class="fa-solid fa-box-open"></i> Cargar Producto';
  }
  if (saveBtn) {
    saveBtn.innerHTML = isConvert
      ? '<i class="fa-solid fa-file-export"></i> Exportar a Productos'
      : '<i class="fa-solid fa-floppy-disk"></i> Guardar Producto';
  }
  if (convertInput) convertInput.value = isConvert ? String(convertFromItem.id) : '';
  if (convertNotice) convertNotice.hidden = !isConvert;
  if (idInput) idInput.value = isEdit ? String(product.id) : '';
  if (existingImgInput) existingImgInput.value = product?.image_url || '';
  if (existingExtraInput) existingExtraInput.value = JSON.stringify(product?.extra_images || []);
  if (ocrInput) ocrInput.value = product?.ocr_raw_text || '';
  if (fileInput) fileInput.value = '';
  if (extraFilesInput) extraFilesInput.value = '';

  const seedSource = isConvert ? convertFromItem : product;
  document.getElementById('prod-name').value = seedSource?.name || '';
  document.getElementById('prod-description').value = seedSource?.description || '';
  document.getElementById('prod-price').value = seedSource?.price !== undefined ? seedSource.price : '';
  document.getElementById('prod-quantity').value = seedSource?.quantity || '1';
  const prodMValEl = document.getElementById('prod-measure-value');
  const prodMUnitEl = document.getElementById('prod-measure-unit');
  if (prodMValEl) {
    const rawMVal = seedSource?.measure_value ?? seedSource?.product_measure_value;
    prodMValEl.value = rawMVal !== null && rawMVal !== undefined && rawMVal !== '' ? rawMVal : '';
  }
  if (prodMUnitEl) {
    prodMUnitEl.value = seedSource?.measure_unit || seedSource?.product_measure_unit || '';
  }
  document.getElementById('prod-is-pack').checked = Boolean(seedSource?.is_pack);
  document.getElementById('prod-category').value = seedSource?.category || 'General';
  const storeInput = document.getElementById('prod-store-location');
  if (storeInput) storeInput.value = seedSource?.store_location || '';
  if (!preserveBarcode) {
    document.getElementById('prod-barcode').value = seedSource?.barcode || '';
  }
  document.getElementById('prod-visibility').value = seedSource?.visibility === 'public' ? 'public' : 'private';

  if (previewEl) {
    if (product?.image_url) {
      previewEl.innerHTML = `<img src="${escapeHtml(product.image_url)}" alt="Vista previa" class="product-modal-preview-img">`;
      previewEl.hidden = false;
    } else {
      previewEl.innerHTML = '';
      previewEl.hidden = true;
    }
  }
  if (scanStatusEl) {
    scanStatusEl.textContent = '';
    scanStatusEl.hidden = true;
  }
}

async function runBarcodeLookupIntoForm(code, ctx) {
  const cleanCode = String(code || '').trim();
  const scanStatusEl = document.getElementById('prod-scan-status');
  if (!cleanCode) return false;

  if (scanStatusEl) {
    scanStatusEl.hidden = false;
    scanStatusEl.className = 'text-muted';
    scanStatusEl.textContent = `Buscando código ${cleanCode} en la base de datos...`;
  }

  try {
    const res = await api(`/api/products/lookup?barcode=${encodeURIComponent(cleanCode)}`);
    if (res.found && res.product) {
      const p = res.product;
      const nameEl = document.getElementById('prod-name');
      const descEl = document.getElementById('prod-description');
      const priceEl = document.getElementById('prod-price');
      const qtyEl = document.getElementById('prod-quantity');
      const packEl = document.getElementById('prod-is-pack');
      const catEl = document.getElementById('prod-category');
      const existingImgEl = document.getElementById('prod-existing-image-url');
      const previewEl = document.getElementById('prod-image-preview');

      if (nameEl && !nameEl.value.trim()) nameEl.value = p.name || '';
      if (descEl) descEl.value = p.description || descEl.value;
      if (priceEl && !priceEl.value) priceEl.value = p.price ?? '';
      if (qtyEl && (!qtyEl.value || qtyEl.value === '1')) qtyEl.value = p.quantity || '1';
      if (packEl) packEl.checked = Boolean(p.is_pack);
      if (catEl && (!catEl.value || catEl.value === 'General')) catEl.value = p.category || 'General';
      const storeEl = document.getElementById('prod-store-location');
      if (storeEl && !storeEl.value.trim() && p.store_location) storeEl.value = p.store_location;
      if (existingImgEl && !existingImgEl.value && p.image_url) {
        existingImgEl.value = p.image_url;
        if (previewEl && previewEl.hidden) {
          previewEl.innerHTML = `<img src="${escapeHtml(p.image_url)}" alt="Vista previa" class="product-modal-preview-img">`;
          previewEl.hidden = false;
        }
      }

      if (scanStatusEl) {
        scanStatusEl.className = 'text-ok';
        scanStatusEl.textContent = `Producto encontrado (${p.name}): se autocompletaron los datos y la descripción.`;
      }
      ctx?.showStatus('Producto encontrado por código de barras.');
      return true;
    }

    if (scanStatusEl) {
      scanStatusEl.className = 'text-muted';
      scanStatusEl.textContent = `Código ${cleanCode} no encontrado en el catálogo. Completa los datos manualmente.`;
    }
    return false;
  } catch (err) {
    if (scanStatusEl) {
      scanStatusEl.className = 'text-danger';
      scanStatusEl.textContent = err.message;
    }
    return false;
  }
}

function renderKeepPreviewBody() {
  const wrap = document.getElementById('keep-preview-body');
  const titleInput = document.getElementById('keep-list-title');
  const step2El = document.getElementById('keep-preview-section');
  const commitBtn = document.getElementById('btn-commit-keep-import');
  const statsEl = document.getElementById('keep-preview-stats');
  if (!wrap || !step2El) return;

  if (!keepImportPreview || !Array.isArray(keepImportPreview.items)) {
    step2El.hidden = true;
    if (commitBtn) commitBtn.disabled = true;
    return;
  }

  step2El.hidden = false;
  if (titleInput && !titleInput.dataset.userEdited) {
    titleInput.value = keepImportPreview.suggestedTitle || 'Lista Google Keep';
  }

  const items = keepImportPreview.items;
  const includedCount = items.filter(i => i.included).length;
  const skippedCount = items.filter(i => !i.included).length;
  const matchedCount = items.filter(i => Boolean(i.product_id)).length;
  const dupCount = items.filter(i => i.is_duplicate).length;

  if (commitBtn) {
    commitBtn.disabled = includedCount === 0;
    commitBtn.innerHTML = `<i class="fa-solid fa-check"></i> Importar (${includedCount})`;
  }

  if (statsEl) {
    statsEl.innerHTML = `
      <span class="badge badge-success">${includedCount} a importar</span>
      <span class="badge">${skippedCount} omitidos (No/Nunca/Tachados)</span>
      ${matchedCount > 0 ? `<span class="badge">${matchedCount} con precio de Productos</span>` : ''}
      ${dupCount > 0 ? `<span class="badge badge-warn">${dupCount} repetidos</span>` : ''}
    `;
  }

  document.querySelectorAll('[data-action="filter-keep-preview"]').forEach(btn => {
    btn.classList.toggle('btn-primary', btn.dataset.filter === keepPreviewFilter);
  });

  const visible = items.filter(item => {
    if (keepPreviewFilter === 'included') return Boolean(item.included);
    if (keepPreviewFilter === 'skipped') return !item.included;
    return true;
  });

  if (visible.length === 0) {
    wrap.innerHTML = '<p class="text-muted" style="margin:0.5rem 0;">No hay ítems en este filtro.</p>';
    return;
  }

  wrap.innerHTML = visible
    .map(item => {
      const idx = item.index;
      const isNo = item.status === 'skip_no';
      const isCheckedMark = item.status === 'checked';
      return `
        <div class="keep-preview-row ${item.included ? '' : 'keep-row-excluded'}" data-keep-row="${idx}">
          <label class="keep-row-check">
            <input type="checkbox" data-keep-field="included" data-keep-idx="${idx}" ${item.included ? 'checked' : ''} aria-label="Incluir ${escapeHtml(item.name)}">
          </label>
          <div class="keep-row-fields">
            <input type="text" data-keep-field="name" data-keep-idx="${idx}" value="${escapeHtml(item.name)}" placeholder="Producto" aria-label="Nombre">
            <input type="text" data-keep-field="quantity" data-keep-idx="${idx}" value="${escapeHtml(item.quantity)}" placeholder="Cant." aria-label="Cantidad">
            <input type="text" data-keep-field="category" data-keep-idx="${idx}" value="${escapeHtml(item.category || item.section || '')}" placeholder="Sección" aria-label="Sección">
            <input type="number" step="0.01" min="0" data-keep-field="price" data-keep-idx="${idx}" value="${Number(item.price || 0)}" placeholder="Precio" aria-label="Precio">
          </div>
          <div class="keep-row-badges">
            ${isNo ? '<span class="badge" title="Detectado como No/Nunca en Keep">No/Nunca</span>' : ''}
            ${isCheckedMark ? '<span class="badge" title="Detectado tachado o [x]">Tachado [x]</span>' : ''}
            ${item.product_id ? '<span class="badge badge-success" title="Vinculado al catálogo Productos">Producto</span>' : ''}
            ${item.is_duplicate ? '<span class="badge badge-warn" title="Nombre repetido en la nota">Repetido</span>' : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

function syncKeepTargetControls() {
  const mode = document.getElementById('keep-target-mode')?.value || 'single';
  const existingWrap = document.getElementById('keep-existing-list-wrap');
  const existingSelect = document.getElementById('keep-existing-list-select');
  const titleWrap = document.getElementById('keep-list-title-wrap');
  const mergeWrap = document.getElementById('keep-merge-sections-wrap');

  if (existingWrap) existingWrap.hidden = mode !== 'existing';
  if (titleWrap) titleWrap.hidden = mode === 'existing';
  if (mergeWrap) mergeWrap.hidden = mode !== 'per_section';

  if (existingSelect) {
    const prev = existingSelect.value;
    existingSelect.innerHTML =
      cachedLists.length > 0
        ? cachedLists
            .map(l => `<option value="${l.id}" ${String(l.id) === String(prev) ? 'selected' : ''}>${escapeHtml(l.name)}</option>`)
            .join('')
        : '<option value="">No hay listas creadas</option>';
  }
}

async function runKeepPreview(ctx) {
  const rawText = document.getElementById('keep-raw-text')?.value || '';
  const includeNegatedAs = document.getElementById('keep-include-negated')?.value || 'skip';
  if (!rawText.trim()) {
    ctx.showStatus('Pega la lista de Google Keep o selecciona un archivo .txt/.json.', true);
    return;
  }

  const btn = document.getElementById('btn-preview-keep-import');
  if (btn) btn.disabled = true;
  try {
    const res = await api('/api/lists/import-keep/preview', {
      method: 'POST',
      body: { rawText, includeNegatedAs }
    });
    keepImportPreview = res.preview;
    keepPreviewFilter = 'all';
    const titleInput = document.getElementById('keep-list-title');
    if (titleInput) delete titleInput.dataset.userEdited;
    renderKeepPreviewBody();
    syncKeepTargetControls();
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function renderListsTab(container, ctx) {
  if (listsAbortController) {
    listsAbortController.abort();
  }
  listsAbortController = new AbortController();
  const { signal } = listsAbortController;

  const [listsRes, productsRes] = await Promise.all([api('/api/lists'), api('/api/products')]);
  cachedLists = (listsRes.lists || []).map(l => {
    const copy = { ...l, items: [...(l.items || [])] };
    recalcAndSortList(copy);
    return copy;
  });
  cachedProducts = productsRes.products || [];

  container.innerHTML = `
    <div class="lists-subtabs" role="tablist" aria-label="Secciones de Listas y Compras">
      <button type="button" class="btn ${activeSubTab === 'lists' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeSubTab === 'lists'}" data-action="switch-lists-tab" data-tab-mode="lists">
        <i class="fa-solid fa-cart-shopping"></i> Mis Listas (${cachedLists.length})
      </button>
      <button type="button" class="btn ${activeSubTab === 'products' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeSubTab === 'products'}" data-action="switch-lists-tab" data-tab-mode="products">
        <i class="fa-solid fa-boxes-stacked"></i> Productos (${cachedProducts.length})
      </button>
      <button type="button" class="btn ${activeSubTab === 'economy' ? 'btn-primary' : ''}" role="tab" aria-selected="${activeSubTab === 'economy'}" data-action="switch-lists-tab" data-tab-mode="economy">
        <i class="fa-solid fa-chart-line"></i> Economía Global
      </button>
    </div>

    <!-- SUBPESTAÑA 1: MIS LISTAS -->
    <div id="lists-subpanel" ${activeSubTab !== 'lists' ? 'hidden' : ''}>
      <section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.65rem; margin-bottom:0.75rem;">
          <h2 style="margin:0;"><i class="fa-solid fa-cart-shopping"></i> Sistema de Listas Compartidas (Compras, Supermercado, etc.)</h2>
          <button type="button" class="btn" data-action="open-import-keep" title="Importar nota o checklist copiada desde Google Keep">
            <i class="fa-solid fa-file-import"></i> Importar de Keep
          </button>
        </div>
        <form id="form-new-list" style="display:flex; gap:0.75rem; flex-wrap:wrap; align-items:flex-end;">
          <div class="field" style="flex:1; margin:0;">
            <label for="list-name">Nombre de nueva lista *</label>
            <input type="text" id="list-name" name="name" placeholder="Ej: Supermercado Mensual, Farmacia, Viaje" required>
          </div>
          <button type="submit" class="btn btn-primary"><i class="fa-solid fa-plus"></i> Crear Lista</button>
        </form>
      </section>

      <div id="lists-grid" class="grid-2">
        ${
          cachedLists.length === 0
            ? '<section id="lists-empty-state" class="card" style="grid-column: 1 / -1;"><p class="text-muted" style="margin:0;">Aún no tienen listas creadas. ¡Crea la primera arriba!</p></section>'
            : cachedLists
                .map(l => `<section class="card" data-list-card="${l.id}">${renderListCardInner(l)}</section>`)
                .join('')
        }
      </div>
    </div>

    <!-- SUBPESTAÑA 2: CATÁLOGO DE PRODUCTOS -->
    <div id="products-subpanel" ${activeSubTab !== 'products' ? 'hidden' : ''}>
      <section class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.75rem;">
          <div>
            <h2 style="margin:0;"><i class="fa-solid fa-boxes-stacked" style="color:var(--brand);"></i> Catálogo de Productos</h2>
            <p class="text-muted" style="margin:0.2rem 0 0 0;">
              Guarda tus productos privados o compártelos en la base pública para cargarlos automáticamente por código de barras.
            </p>
          </div>
          <div style="display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;">
            <span id="products-count-badge" class="badge">${cachedProducts.length} productos</span>
            <button type="button" class="btn" data-action="open-receipt-scanner">
              <i class="fa-solid fa-receipt"></i> Escanear Ticket
            </button>
            <button type="button" class="btn btn-primary" data-action="open-new-product">
              <i class="fa-solid fa-plus"></i> Nuevo Producto
            </button>
          </div>
        </div>

        <div class="products-section-pills" role="group" aria-label="Apartados de productos">
          ${QUICK_PRODUCT_SECTIONS.map(
            sec => `<button type="button" class="btn btn-sm ${normalizeSearchStr(productFilterCategory) === normalizeSearchStr(sec.key) ? 'btn-primary' : ''}" data-action="filter-product-section" data-section="${escapeHtml(sec.key)}">
              <i class="fa-solid ${sec.icon}"></i> ${escapeHtml(sec.label)}
            </button>`
          ).join('')}
        </div>

        <div class="products-filters-grid">
          <div class="field" style="margin:0;">
            <label for="prod-search-input">Buscar producto o código/SKU</label>
            <input type="search" id="prod-search-input" value="${escapeHtml(productFilterText)}" placeholder="Nombre, descripción, código de barras...">
          </div>
          <div class="field" style="margin:0;">
            <label for="prod-filter-visibility">Visibilidad</label>
            <select id="prod-filter-visibility">
              <option value="all" ${productFilterVisibility === 'all' ? 'selected' : ''}>Todos (Míos + Públicos)</option>
              <option value="mine" ${productFilterVisibility === 'mine' ? 'selected' : ''}>Solo nuestros (Privados + Propios)</option>
              <option value="public" ${productFilterVisibility === 'public' ? 'selected' : ''}>Base Pública</option>
            </select>
          </div>
          <div class="field" style="margin:0;">
            <label for="prod-filter-category">Categoría</label>
            <select id="prod-filter-category"></select>
          </div>
        </div>
      </section>

      <div id="products-grid" class="grid-2"></div>
    </div>

    <!-- SUBPESTAÑA 3: ECONOMÍA GLOBAL DE PRODUCTOS -->
    <div id="economy-global-subpanel" ${activeSubTab !== 'economy' ? 'hidden' : ''}>
      <div id="global-economy-content"></div>
    </div>

    <!-- Diálogo nativo: Ver / Administrar Lista Completa -->
    <dialog id="dialog-view-list" class="list-full-dialog" aria-labelledby="dialog-view-list-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h2 id="dialog-view-list-title" style="margin:0;"><i class="fa-solid fa-list-check"></i> Lista de Compras</h2>
        <button type="button" class="btn btn-sm" data-action="close-list-modal" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="dialog-view-list-body"></div>
    </dialog>

    <!-- Diálogo nativo: Detalle de Producto -->
    <dialog id="dialog-product-detail" aria-labelledby="dialog-product-detail-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h2 id="dialog-product-detail-title" style="margin:0;"><i class="fa-solid fa-box-open"></i> Detalle del Producto</h2>
        <button type="button" class="btn btn-sm" data-action="close-product-detail" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div id="dialog-product-detail-body"></div>
    </dialog>

    <!-- Diálogo nativo: Editar Ítem de Lista -->
    <dialog id="dialog-edit-item" aria-labelledby="dialog-edit-item-title">
      <h2 id="dialog-edit-item-title"><i class="fa-solid fa-pen-to-square"></i> Editar Ítem de la Lista</h2>
      <p class="text-muted">Modifica el nombre, precio estimado o cantidad del producto.</p>
      <form id="form-edit-list-item">
        <input type="hidden" id="edit-item-id" name="id">
        <input type="hidden" id="edit-item-list-id" name="list_id">
        <div class="field">
          <label for="edit-item-name">Nombre del producto / ítem *</label>
          <input type="text" id="edit-item-name" name="name" required>
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="edit-item-price">Precio estimado</label>
            <input type="number" id="edit-item-price" name="price" step="0.01" min="0">
          </div>
          <div class="field">
            <label for="edit-item-qty">Cantidad comprada</label>
            <input type="text" id="edit-item-qty" name="quantity">
          </div>
        </div>
        <div class="field">
          <label for="edit-item-measure-value">Contenido (gramos / kilos / litros / ml)</label>
          <div class="measure-input-group">
            <input type="number" id="edit-item-measure-value" name="measure_value" step="0.001" min="0" placeholder="Ej: 500, 1.5">
            <select id="edit-item-measure-unit" name="measure_unit" aria-label="Unidad de medida">
              ${renderMeasureSelectOptions('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label for="edit-item-category">Sección / Categoría (opcional)</label>
          <input type="text" id="edit-item-category" name="category" placeholder="Ej: Limpieza, Frutas y verduras, Fríos comida">
        </div>
        <input type="hidden" id="edit-item-product-id" name="product_id">
        <div id="edit-item-linked-wrap" class="stat-box" style="padding:0.55rem 0.75rem; margin-bottom:0.5rem;" hidden>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
            <small><i class="fa-solid fa-link text-ok"></i> Relacionado con: <strong id="edit-item-linked-name"></strong></small>
            <button type="button" class="btn btn-sm" id="btn-unlink-edit-item">Desvincular</button>
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
          <button type="button" class="btn" data-action="close-edit-item-dialog" id="btn-close-edit-item">Cancelar</button>
          <button type="submit" id="btn-save-edit-item" class="btn btn-primary">Guardar Cambios</button>
        </div>
      </form>
    </dialog>

    <!-- Diálogo nativo: Importar Lista desde Google Keep -->
    <dialog id="dialog-import-keep" class="import-keep-dialog" aria-labelledby="dialog-import-keep-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h2 id="dialog-import-keep-title" style="margin:0;"><i class="fa-solid fa-file-import" style="color:var(--brand);"></i> Importar Lista desde Google Keep</h2>
        <button type="button" class="btn btn-sm" data-action="close-import-keep" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <p class="text-muted" style="margin-top:0;">
        Pega el texto copiado desde Google Keep o sube un archivo <code>.txt</code>, <code>.json</code> (Google Takeout) o <code>.pdf</code>. Detecta secciones, cantidades, líneas tachadas y marcas <code>No</code> / <code>N9</code> / <code>Nunca</code>.
      </p>

      <div class="grid-2">
        <div class="field">
          <label for="keep-target-mode">Destino al importar</label>
          <select id="keep-target-mode">
            <option value="single">Una sola lista (conservando secciones)</option>
            <option value="per_section">Una lista separada por cada sección</option>
            <option value="existing">Agregar a una lista existente</option>
          </select>
        </div>
        <div class="field">
          <label for="keep-include-negated">Ítems marcados como "No / N9 / Nunca / [x]"</label>
          <select id="keep-include-negated">
            <option value="skip">Omitir (solo importar lo que hay que comprar)</option>
            <option value="checked">Importar como ya comprados / tachados</option>
            <option value="pending">Importar todos como pendientes</option>
          </select>
        </div>
      </div>

      <div class="grid-2">
        <div class="field" id="keep-list-title-wrap">
          <label for="keep-list-title">Nombre de la lista</label>
          <input type="text" id="keep-list-title" placeholder="Se detectará automáticamente si viene en la nota">
        </div>
        <div class="field" id="keep-existing-list-wrap" hidden>
          <label for="keep-existing-list-select">Lista existente</label>
          <select id="keep-existing-list-select"></select>
        </div>
        <div class="field">
          <label for="keep-file-input">O cargar archivo (.txt / .json / .pdf)</label>
          <input type="file" id="keep-file-input" accept=".txt,.json,.pdf,text/plain,application/json,application/pdf">
        </div>
      </div>

      <div class="field">
        <label for="keep-raw-text">Contenido de Google Keep *</label>
        <textarea id="keep-raw-text" rows="6" placeholder="Ejemplo:
Tadicor
Limpieza
Papel de cocina 3
Levadura. No
Feria
Huevos. 3 maple"></textarea>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem;">
        <button type="button" id="btn-preview-keep-import" class="btn btn-primary" data-action="preview-keep-import">
          <i class="fa-solid fa-wand-magic-sparkles"></i> Analizar y Previsualizar
        </button>
        <div id="keep-preview-stats" style="display:flex; flex-wrap:wrap; gap:0.35rem;"></div>
      </div>

      <div id="keep-preview-section" hidden style="margin-top:1rem; border-top:1px solid var(--border); padding-top:0.85rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.6rem;">
          <div style="display:flex; gap:0.35rem; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" data-action="filter-keep-preview" data-filter="all">Todos</button>
            <button type="button" class="btn btn-sm" data-action="filter-keep-preview" data-filter="included">Solo a importar</button>
            <button type="button" class="btn btn-sm" data-action="filter-keep-preview" data-filter="skipped">Omitidos (No/Nunca)</button>
          </div>
          <div style="display:flex; gap:0.75rem; flex-wrap:wrap; font-size:0.85rem;">
            <label id="keep-merge-sections-wrap" style="display:flex; align-items:center; gap:0.35rem; cursor:pointer;" hidden>
              <input type="checkbox" id="keep-merge-sections" checked> Unificar secciones repetidas
            </label>
            <label style="display:flex; align-items:center; gap:0.35rem; cursor:pointer;">
              <input type="checkbox" id="keep-save-products"> Guardar nuevos en Productos (privados)
            </label>
          </div>
        </div>

        <div id="keep-preview-body" class="keep-preview-scroll"></div>
      </div>

      <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
        <button type="button" class="btn" data-action="close-import-keep">Cancelar</button>
        <button type="button" id="btn-commit-keep-import" class="btn btn-primary" data-action="commit-keep-import" disabled>
          <i class="fa-solid fa-check"></i> Confirmar e Importar
        </button>
      </div>
    </dialog>

    <!-- Diálogo nativo: Crear / Editar Producto -->
    <dialog id="dialog-product" aria-labelledby="dialog-product-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.75rem;">
        <h2 id="dialog-product-title" style="margin:0;"><i class="fa-solid fa-box-open"></i> Cargar Producto</h2>
        <button type="button" class="btn btn-sm" data-action="close-product-dialog" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>

      <form id="form-product">
        <input type="hidden" id="prod-id" name="id">
        <input type="hidden" id="prod-convert-item-id" name="convert_item_id">
        <input type="hidden" id="prod-existing-image-url" name="existing_image_url">
        <input type="hidden" id="prod-existing-extra-images" name="existing_extra_images">
        <input type="hidden" id="prod-ocr-raw-text" name="ocr_raw_text">

        <div id="prod-convert-notice" class="stat-box" style="padding:0.55rem 0.75rem; margin-bottom:0.75rem; border-color:var(--brand);" hidden>
          <small><i class="fa-solid fa-box-open" style="color:var(--brand);"></i> Estás convirtiendo un ítem de tu lista en producto. Edita o completa los datos que necesites y exporta al catálogo.</small>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="prod-image-file">Foto del producto (escanea código de barras si es visible)</label>
            <input type="file" id="prod-image-file" accept="image/*">
          </div>
          <div class="field">
            <label for="prod-extra-files">Fotos adicionales (para galería / OCR multi-foto)</label>
            <input type="file" id="prod-extra-files" accept="image/*" multiple>
          </div>
        </div>

        <div id="prod-image-preview" class="product-modal-preview" hidden></div>

        <div class="field">
          <label for="prod-barcode">Código de barras / SKU</label>
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
            <input type="text" id="prod-barcode" name="barcode" placeholder="Ej: 7790895000997" style="flex:1; min-width:170px;">
            <button type="button" class="btn btn-sm" data-action="lookup-product-barcode">
              <i class="fa-solid fa-magnifying-glass"></i> Buscar código
            </button>
            <button type="button" class="btn btn-sm" data-action="ai-scan-product" title="Analizar fotos con IA / OCR para completar o mejorar la descripción">
              <i class="fa-solid fa-wand-magic-sparkles"></i> Analizar IA/OCR
            </button>
          </div>
          <small id="prod-scan-status" hidden style="display:block; margin-top:0.35rem;"></small>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="prod-name">Nombre del producto *</label>
            <input type="text" id="prod-name" name="name" placeholder="Ej: Café Molido 500g" required>
          </div>
          <div class="field">
            <label for="prod-category">Categoría</label>
            <input type="text" id="prod-category" name="category" list="prod-categories-list" value="General">
            <datalist id="prod-categories-list">
              ${DEFAULT_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">`).join('')}
            </datalist>
          </div>
        </div>

        <div class="field">
          <label for="prod-description">Descripción</label>
          <textarea id="prod-description" name="description" rows="2" placeholder="Marca, sabor, presentación, notas..."></textarea>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="prod-price">Precio</label>
            <input type="number" id="prod-price" name="price" step="0.01" min="0" placeholder="0.00">
          </div>
          <div class="field">
            <label for="prod-quantity">Cantidad comprada (u.)</label>
            <input type="text" id="prod-quantity" name="quantity" value="1" placeholder="Ej: 1, 2, 6">
          </div>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="prod-measure-value">Contenido neto (g / kg / ml / L)</label>
            <div class="measure-input-group">
              <input type="number" id="prod-measure-value" name="measure_value" step="0.001" min="0" placeholder="Ej: 500, 1.5">
              <select id="prod-measure-unit" name="measure_unit" aria-label="Unidad de medida">
                ${renderMeasureSelectOptions('')}
              </select>
            </div>
          </div>
          <div class="field">
            <label for="prod-visibility">Visibilidad del producto</label>
            <select id="prod-visibility" name="visibility">
              <option value="private">Privado (solo ustedes)</option>
              <option value="public">Público (catálogo compartido)</option>
            </select>
          </div>
        </div>

        <div class="grid-2">
          <div class="field">
            <label for="prod-store-location">Lugar donde conseguir / Comercio</label>
            <input type="text" id="prod-store-location" name="store_location" list="prod-stores-list" placeholder="Ej: Tadicor, Carrefour, Feria">
            <datalist id="prod-stores-list">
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
          <div class="field" style="display:flex; align-items:flex-end;">
            <label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-weight:600; margin-bottom:0.4rem;">
              <input type="checkbox" id="prod-is-pack" name="is_pack">
              ¿Es un pack / combo de varias unidades?
            </label>
          </div>
        </div>

        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
          <button type="button" class="btn" data-action="close-product-dialog">Cancelar</button>
          <button type="submit" id="btn-save-product" class="btn btn-primary">
            <i class="fa-solid fa-floppy-disk"></i> Guardar Producto
          </button>
        </div>
      </form>
    </dialog>

    <!-- Diálogo nativo: Escanear Ticket Multi-foto -->
    <dialog id="dialog-scan-receipt" class="receipt-scan-dialog" aria-labelledby="dialog-scan-receipt-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.65rem;">
        <h2 id="dialog-scan-receipt-title" style="margin:0;"><i class="fa-solid fa-receipt" style="color:var(--brand);"></i> Escanear Ticket de Compra</h2>
        <button type="button" class="btn btn-sm" data-action="close-receipt-scanner" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <p class="text-muted" style="margin-top:0;">
        Sube o fotografía 1 o varias partes del ticket de arriba hacia abajo (si es muy largo). Detecta comercio (Tadicor, Vea/Cencosud, etc.), precios unitarios/por kg y descuentos, además de coincidencias con tu catálogo.
      </p>

      <div class="stat-box" style="margin-bottom:0.85rem;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.6rem;">
          <div style="display:flex; gap:0.45rem; flex-wrap:wrap; align-items:center;">
            <input type="file" id="receipt-files-input" accept="image/*" multiple hidden>
            <input type="file" id="receipt-camera-input" accept="image/*" capture="environment" hidden>
            <button type="button" class="btn btn-sm btn-primary" data-action="trigger-receipt-files">
              <i class="fa-solid fa-images"></i> Elegir foto(s)
            </button>
            <button type="button" class="btn btn-sm" data-action="trigger-receipt-camera">
              <i class="fa-solid fa-camera"></i> Tomar foto
            </button>
            <button type="button" class="btn btn-sm" data-action="clear-receipt-photos" id="btn-clear-receipt-photos">
              <i class="fa-solid fa-trash-can"></i> Limpiar cola
            </button>
          </div>
          <span id="receipt-photos-count" class="badge">0 / 8 fotos</span>
        </div>

        <div id="receipt-photo-queue" class="receipt-photo-queue"></div>

        <div class="grid-2" style="margin-top:0.65rem; align-items:end;">
          <div class="field" style="margin:0;">
            <label for="receipt-store-hint">Comercio / Lugar (opcional)</label>
            <input type="text" id="receipt-store-hint" placeholder="Ej: Tadicor Las Heras (se detecta del ticket si es visible)">
          </div>
          <div class="field" style="margin:0;">
            <label for="receipt-ocr-mode">Motor OCR</label>
            <select id="receipt-ocr-mode">
              <option value="auto">Automático (OCRia-nano local → respaldo servidor)</option>
              <option value="local">Solo OCRia-nano en tu dispositivo</option>
              <option value="cloud">Solo servidor (Gemini Visión / Parser)</option>
            </select>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-top:0.65rem;">
          <label style="display:flex; align-items:center; gap:0.4rem; font-size:0.86rem; cursor:pointer; margin:0;">
            <input type="checkbox" id="receipt-ai-refine" checked>
            Mejorar nombres abreviados con IA (solo texto, sin alterar precios)
          </label>
          <button type="button" id="btn-analyze-receipt" class="btn btn-primary" data-action="analyze-receipt">
            <i class="fa-solid fa-wand-magic-sparkles"></i> Analizar Ticket
          </button>
        </div>

        <details style="margin-top:0.65rem;">
          <summary style="cursor:pointer; font-size:0.86rem;" class="text-muted">O pegar texto OCR manualmente (respaldo sin API de IA)</summary>
          <div class="field" style="margin:0.5rem 0 0 0;">
            <textarea id="receipt-raw-text" rows="4" placeholder="Ejemplo Tadicor o Vea (Cencosud):
TADICOR LAS HERAS
2120978 BUD.PA.CH.CCH160 2598.00
PAMELA 2x1299.00x UN

VEA 26 PALMARES OPEN MALL
Lechuga Repollada S/E 1 Kg (10.50)
0,814x1,490.00 / 91201 1,212.86
ANSES -121.28"></textarea>
          </div>
        </details>

        <p id="receipt-scan-status" class="text-muted" style="margin:0.5rem 0 0 0;" hidden></p>
      </div>

      <div id="receipt-preview-section" hidden style="border-top:1px solid var(--border); padding-top:0.85rem;">
        <div class="grid-2" style="margin-bottom:0.65rem;">
          <div class="field" style="margin:0;">
            <label for="receipt-commit-store">Lugar donde conseguir (para todos los ítems)</label>
            <input type="text" id="receipt-commit-store" placeholder="Ej: Tadicor Las Heras">
          </div>
          <div class="field" style="margin:0;">
            <label for="receipt-commit-visibility">Visibilidad de nuevos productos</label>
            <select id="receipt-commit-visibility">
              <option value="private">Privados (solo nuestra pareja)</option>
              <option value="public">Públicos (catálogo global)</option>
            </select>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.55rem;">
          <div id="receipt-preview-stats" style="display:flex; flex-wrap:wrap; gap:0.35rem;"></div>
          <div style="display:flex; flex-wrap:wrap; gap:0.35rem;">
            <button type="button" class="btn btn-sm btn-primary" data-action="filter-receipt-preview" data-filter="all">Todos</button>
            <button type="button" class="btn btn-sm" data-action="filter-receipt-preview" data-filter="new">Solo nuevos</button>
            <button type="button" class="btn btn-sm" data-action="filter-receipt-preview" data-filter="diff">Precio distinto</button>
            <button type="button" class="btn btn-sm" data-action="toggle-all-receipt-items" data-include="1">Marcar visibles</button>
            <button type="button" class="btn btn-sm" data-action="toggle-all-receipt-items" data-include="0">Desmarcar todos</button>
          </div>
        </div>

        <div id="receipt-preview-body" class="receipt-preview-scroll"></div>
      </div>

      <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
        <button type="button" class="btn" data-action="close-receipt-scanner">Cancelar</button>
        <button type="button" id="btn-commit-receipt" class="btn btn-primary" data-action="commit-receipt" disabled>
          <i class="fa-solid fa-floppy-disk"></i> Guardar en Productos (0)
        </button>
      </div>
    </dialog>

    <!-- Diálogo nativo: Exportar Ítems de Lista a Productos -->
    <dialog id="dialog-export-list-products" class="receipt-scan-dialog" aria-labelledby="dialog-export-list-title">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; margin-bottom:0.65rem;">
        <h2 id="dialog-export-list-title" style="margin:0;"><i class="fa-solid fa-file-export" style="color:var(--brand);"></i> Exportar Lista a Productos</h2>
        <button type="button" class="btn btn-sm" data-action="close-export-list-products" aria-label="Cerrar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <p class="text-muted" style="margin-top:0;">
        Selecciona qué ítems de tu lista quieres exportar al catálogo de <strong>Productos</strong>, edita sus datos y agrega el <strong>origen / comercio</strong> (ej. <code>Tadicor</code>, <code>Vea</code>, <code>Verdulería</code>).
      </p>

      <div class="stat-box" style="margin-bottom:0.75rem;">
        <div class="grid-3" style="align-items:end;">
          <div class="field" style="margin:0;">
            <label for="export-list-origin">Origen / Comercio (opcional)</label>
            <input type="text" id="export-list-origin" list="export-origin-suggestions" placeholder="Ej: Tadicor, Vea, Feria">
            <datalist id="export-origin-suggestions"></datalist>
          </div>
          <div class="field" style="margin:0;">
            <label for="export-list-visibility">Visibilidad en Productos</label>
            <select id="export-list-visibility">
              <option value="private">Privados (solo nuestra pareja)</option>
              <option value="public">Públicos (catálogo global)</option>
            </select>
          </div>
          <div class="field" style="margin:0;">
            <label for="export-list-default-cat">Categoría por defecto</label>
            <select id="export-list-default-cat">
              <option value="">Usar categoría de cada ítem / General</option>
              ${DEFAULT_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
        </div>
        <label style="display:flex; align-items:center; gap:0.45rem; font-size:0.86rem; cursor:pointer; margin-top:0.65rem;">
          <input type="checkbox" id="export-list-link-items" checked>
          Vincular automáticamente los ítems de texto plano de esta lista con los productos creados
        </label>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.55rem;">
        <div id="export-list-stats" style="display:flex; flex-wrap:wrap; gap:0.35rem;"></div>
        <div style="display:flex; flex-wrap:wrap; gap:0.35rem;">
          <button type="button" class="btn btn-sm btn-primary" data-action="filter-export-list" data-filter="all">Todos</button>
          <button type="button" class="btn btn-sm" data-action="filter-export-list" data-filter="plain">Solo texto plano</button>
          <button type="button" class="btn btn-sm" data-action="filter-export-list" data-filter="checked">Solo comprados</button>
          <button type="button" class="btn btn-sm" data-action="toggle-all-export-list" data-include="1">Marcar visibles</button>
          <button type="button" class="btn btn-sm" data-action="toggle-all-export-list" data-include="0">Desmarcar todos</button>
        </div>
      </div>

      <div id="export-list-body" class="receipt-preview-scroll"></div>

      <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
        <button type="button" class="btn" data-action="close-export-list-products">Cancelar</button>
        <button type="button" id="btn-confirm-export-list" class="btn btn-primary" data-action="commit-export-list-products" disabled>
          <i class="fa-solid fa-file-export"></i> Exportar Seleccionados (0)
        </button>
      </div>
    </dialog>
  `;

  refreshCategoryFilterOptions();
  renderProductsGrid();
  globalEcoState.loaded = false;
  if (activeSubTab === 'economy') {
    loadGlobalEconomyView();
  }

  document.getElementById('btn-close-edit-item')?.addEventListener('click', () => {
    document.getElementById('dialog-edit-item')?.close();
  });

  bindDirectFormSubmit('form-edit-list-item', ctx, 'form-edit-list-item', signal);
  bindDirectFormSubmit('form-product', ctx, 'form-product', signal);
  bindDirectFormSubmit('form-new-list', ctx, 'form-new-list', signal);

  document.getElementById('prod-search-input')?.addEventListener('input', e => {
    productFilterText = e.target.value || '';
    renderProductsGrid();
  });

  document.getElementById('prod-filter-visibility')?.addEventListener('change', e => {
    productFilterVisibility = e.target.value || 'all';
    renderProductsGrid();
  });

  document.getElementById('prod-filter-category')?.addEventListener('change', e => {
    productFilterCategory = e.target.value || '';
    refreshCategoryFilterOptions();
    renderProductsGrid();
  });

  document.getElementById('btn-unlink-edit-item')?.addEventListener('click', () => {
    const pidEl = document.getElementById('edit-item-product-id');
    const wrapEl = document.getElementById('edit-item-linked-wrap');
    if (pidEl) pidEl.value = '';
    if (wrapEl) wrapEl.hidden = true;
  });

  // Buscador emergente de productos al crear un nuevo ítem en cualquier lista
  const hideAllSuggestPopovers = () => {
    document.querySelectorAll('.list-item-suggest-popover').forEach(el => {
      el.hidden = true;
    });
  };

  const renderSuggestPopoverForForm = form => {
    const listId = form?.dataset?.listId;
    const popoverKey = form?.dataset?.popoverKey || listId;
    const nameInput = form?.querySelector('input[name="name"]');
    const popover = form?.querySelector(`[data-suggest-popover="${popoverKey}"]`);
    if (!popover || !nameInput) return;

    const query = nameInput.value || '';
    const matches = findProductSuggestions(query);
    if (matches.length === 0) {
      popover.hidden = true;
      popover.innerHTML = '';
      return;
    }

    popover.innerHTML = `
      ${matches
        .map(
          (p, idx) => `<button type="button" class="list-suggest-option ${idx === 0 ? 'is-active' : ''}" role="option" data-suggest-pick="${p.id}" data-list-id="${listId}">
            ${p.image_url ? `<img src="${escapeHtml(p.image_url)}" alt="" class="list-suggest-thumb">` : '<span class="list-suggest-thumb list-suggest-thumb-empty"><i class="fa-solid fa-box-open"></i></span>'}
            <span class="list-suggest-meta">
              <strong>${escapeHtml(p.name)}</strong>
              <small class="text-muted">${escapeHtml(p.category || 'General')} · ${escapeHtml(p.quantity || '1')}</small>
            </span>
            <strong class="list-suggest-price">${formatMoney(p.price)}</strong>
          </button>`
        )
        .join('')}
      <div class="list-suggest-hint">Elige un producto para vincularlo o sigue escribiendo para guardar como texto plano.</div>
    `;
    popover.hidden = false;
  };

  const applyProductSelectionToForm = (form, prod) => {
    const popoverKey = form?.dataset?.popoverKey || form?.dataset?.listId;
    const nameInput = form?.querySelector('input[name="name"]');
    const priceInput = form?.querySelector('input[name="price"]');
    const qtyInput = form?.querySelector('input[name="quantity"]');
    const pidInput = form?.querySelector('input[name="product_id"]');
    const catInput = form?.querySelector('input[name="category"]');
    const mValInput = form?.querySelector('input[name="measure_value"]');
    const mUnitInput = form?.querySelector('[name="measure_unit"]');
    const pill = form?.querySelector(`[data-linked-pill="${popoverKey}"]`);
    const popover = form?.querySelector(`[data-suggest-popover="${popoverKey}"]`);

    if (nameInput) {
      nameInput.value = prod.name;
      nameInput.dataset.linkedProdName = prod.name;
    }
    if (priceInput) priceInput.value = Number(prod.price || 0);
    if (qtyInput) qtyInput.value = prod.quantity || '1';
    if (pidInput) pidInput.value = String(prod.id);
    if (catInput) catInput.value = prod.category && prod.category !== 'General' ? prod.category : '';
    if (mValInput) mValInput.value = prod.measure_value !== null && prod.measure_value !== undefined ? String(prod.measure_value) : '';
    if (mUnitInput) mUnitInput.value = prod.measure_unit || 'g';
    if (pill) {
      pill.innerHTML = `<i class="fa-solid fa-link"></i> Producto vinculado <button type="button" class="list-unlink-mini" data-unlink-form="${popoverKey}" aria-label="Desvincular producto">×</button>`;
      pill.hidden = false;
    }
    if (popover) popover.hidden = true;
  };

  const clearLinkedProductInForm = form => {
    const popoverKey = form?.dataset?.popoverKey || form?.dataset?.listId;
    const nameInput = form?.querySelector('input[name="name"]');
    const pidInput = form?.querySelector('input[name="product_id"]');
    const catInput = form?.querySelector('input[name="category"]');
    const mValInput = form?.querySelector('input[name="measure_value"]');
    const mUnitInput = form?.querySelector('[name="measure_unit"]');
    const pill = form?.querySelector(`[data-linked-pill="${popoverKey}"]`);
    if (nameInput) delete nameInput.dataset.linkedProdName;
    if (pidInput) pidInput.value = '';
    if (catInput) catInput.value = '';
    if (mValInput) mValInput.value = '';
    if (mUnitInput) mUnitInput.value = 'g';
    if (pill) {
      pill.hidden = true;
      pill.innerHTML = '';
    }
  };

  container.addEventListener('input', e => {
    const nameInput = e.target.closest('.form-add-list-item input[name="name"]');
    if (!nameInput) return;
    const form = nameInput.closest('.form-add-list-item');
    if (!form) return;
    if (nameInput.dataset.linkedProdName && nameInput.value.trim().toLowerCase() !== nameInput.dataset.linkedProdName.toLowerCase()) {
      clearLinkedProductInForm(form);
    }
    renderSuggestPopoverForForm(form);
  }, { signal });

  container.addEventListener('keydown', e => {
    const nameInput = e.target.closest('.form-add-list-item input[name="name"]');
    if (!nameInput) return;
    const form = nameInput.closest('.form-add-list-item');
    const popover = form?.querySelector('.list-item-suggest-popover');
    if (!popover || popover.hidden) return;
    const opts = Array.from(popover.querySelectorAll('.list-suggest-option'));
    if (opts.length === 0) return;

    const currentIdx = opts.findIndex(o => o.classList.contains('is-active'));
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      opts.forEach(o => o.classList.remove('is-active'));
      opts[(currentIdx + 1) % opts.length].classList.add('is-active');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      opts.forEach(o => o.classList.remove('is-active'));
      opts[(currentIdx - 1 + opts.length) % opts.length].classList.add('is-active');
    } else if (e.key === 'Escape') {
      popover.hidden = true;
    }
  }, { signal });

  container.addEventListener('mousedown', e => {
    const pickBtn = e.target.closest('[data-suggest-pick]');
    if (!pickBtn) return;
    e.preventDefault();
    const prodId = Number(pickBtn.dataset.suggestPick);
    const form = pickBtn.closest('.form-add-list-item');
    const prod = cachedProducts.find(p => Number(p.id) === prodId);
    if (form && prod) applyProductSelectionToForm(form, prod);
  }, { signal });

  container.addEventListener('click', e => {
    const unlinkBtn = e.target.closest('[data-unlink-form]');
    if (!unlinkBtn) return;
    const form = unlinkBtn.closest('.form-add-list-item');
    if (form) clearLinkedProductInForm(form);
  }, { signal });

  document.addEventListener('click', e => {
    if (!e.target.closest('.list-item-name-wrap')) {
      hideAllSuggestPopovers();
    }
  }, { signal });

  document.getElementById('prod-barcode')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runBarcodeLookupIntoForm(e.target.value, ctx);
    }
  });

  document.getElementById('prod-image-file')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    const previewEl = document.getElementById('prod-image-preview');
    const scanStatusEl = document.getElementById('prod-scan-status');
    if (!file) return;

    try {
      const dataUrl = await fileToDataUrl(file);
      if (previewEl) {
        previewEl.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="Vista previa" class="product-modal-preview-img">`;
        previewEl.hidden = false;
      }
    } catch (_) {}

    const detected = await detectBarcodeFromFile(file);
    if (detected) {
      const barcodeInput = document.getElementById('prod-barcode');
      if (barcodeInput) barcodeInput.value = detected;
      await runBarcodeLookupIntoForm(detected, ctx);
    } else if (scanStatusEl && !document.getElementById('prod-barcode')?.value) {
      scanStatusEl.hidden = false;
      scanStatusEl.className = 'text-muted';
      scanStatusEl.textContent = 'Foto cargada. Si tiene código de barras, puedes ingresarlo o pulsar "Analizar IA/OCR".';
    }
  });

  document.getElementById('keep-target-mode')?.addEventListener('change', () => {
    syncKeepTargetControls();
  });

  document.getElementById('keep-include-negated')?.addEventListener('change', () => {
    if (document.getElementById('keep-raw-text')?.value.trim()) {
      runKeepPreview(ctx);
    }
  });

  document.getElementById('keep-list-title')?.addEventListener('input', e => {
    e.target.dataset.userEdited = '1';
  });

  document.getElementById('keep-file-input')?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const textarea = document.getElementById('keep-raw-text');

    if (isPdf) {
      const btn = document.getElementById('btn-preview-keep-import');
      if (btn) btn.disabled = true;
      try {
        const pdfDataUrl = await fileToDataUrl(file);
        const includeNegatedAs = document.getElementById('keep-include-negated')?.value || 'skip';
        const res = await api('/api/lists/import-keep/preview', {
          method: 'POST',
          body: { pdfDataUrl, fileName: file.name, includeNegatedAs }
        });
        if (textarea && res.extractedText) textarea.value = res.extractedText;
        keepImportPreview = res.preview;
        keepPreviewFilter = 'all';
        const titleInput = document.getElementById('keep-list-title');
        if (titleInput) delete titleInput.dataset.userEdited;
        renderKeepPreviewBody();
        syncKeepTargetControls();
        ctx.showStatus(`PDF analizado (${res.pdfPages || 1} página(s)). Revisa la vista previa antes de importar.`);
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }

    const text = await file.text();
    if (textarea) textarea.value = text;
    await runKeepPreview(ctx);
  });

  document.getElementById('keep-preview-body')?.addEventListener('input', e => {
    const target = e.target;
    const idx = Number(target?.dataset?.keepIdx);
    const field = target?.dataset?.keepField;
    if (!keepImportPreview || !Number.isInteger(idx) || !field || field === 'included') return;
    const item = keepImportPreview.items?.[idx];
    if (!item) return;
    if (field === 'price') item.price = Number(target.value || 0);
    else if (field === 'category') {
      item.category = target.value;
      item.section = target.value || 'General';
    } else {
      item[field] = target.value;
    }
  });

  document.getElementById('keep-preview-body')?.addEventListener('change', e => {
    const target = e.target;
    if (target?.dataset?.keepField !== 'included') return;
    const idx = Number(target.dataset.keepIdx);
    const item = keepImportPreview?.items?.[idx];
    if (!item) return;
    item.included = Boolean(target.checked);
    renderKeepPreviewBody();
  });

  const handleReceiptFilesSelected = async fileList => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;
    const remaining = Math.max(0, 8 - receiptPhotosQueue.length);
    if (remaining === 0) {
      ctx.showStatus('Máximo 8 fotos por escaneo de ticket.', true);
      return;
    }
    const slice = files.slice(0, remaining);
    const statusEl = document.getElementById('receipt-scan-status');
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'text-muted';
      statusEl.textContent = `Optimizando ${slice.length} foto(s) del ticket...`;
    }
    for (const file of slice) {
      const processed = await fileToCompressedDataUrl(file, { profile: 'receipt' });
      receiptPhotosQueue.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        filename: processed.filename || file.name,
        mimeType: processed.mimeType || 'image/jpeg',
        dataUrl: processed.dataUrl,
        sizeBytes: processed.finalSize || processed.dataUrl?.length || 0
      });
    }
    if (statusEl) statusEl.hidden = true;
    if (files.length > remaining) {
      ctx.showStatus(`Se agregaron ${remaining} fotos (límite 8 por escaneo).`, true);
    }
    renderReceiptPhotoQueue();
  };

  document.getElementById('receipt-files-input')?.addEventListener(
    'change',
    async e => {
      await handleReceiptFilesSelected(e.target.files);
      e.target.value = '';
    },
    { signal }
  );

  document.getElementById('receipt-camera-input')?.addEventListener(
    'change',
    async e => {
      await handleReceiptFilesSelected(e.target.files);
      e.target.value = '';
    },
    { signal }
  );

  document.getElementById('receipt-commit-store')?.addEventListener(
    'input',
    e => {
      e.target.dataset.userEdited = '1';
    },
    { signal }
  );

  document.getElementById('receipt-preview-body')?.addEventListener(
    'input',
    e => {
      const target = e.target;
      const idx = Number(target?.dataset?.receiptIdx);
      const field = target?.dataset?.receiptField;
      if (!receiptScanPreview || !Number.isInteger(idx) || !field || field === 'included' || field === 'commitAction') return;
      const item = receiptScanPreview.items?.[idx];
      if (!item) return;
      if (field === 'unitPrice') {
        const val = Number(target.value || 0);
        item.unitPrice = Number.isFinite(val) && val >= 0 ? val : 0;
        item.lineTotal = Math.round(item.unitPrice * Number(item.receiptUnits || 1) * 100) / 100;
      } else {
        item[field] = target.value;
      }
      updateReceiptCommitSummaryUi();
    },
    { signal }
  );

  document.getElementById('receipt-commit-store')?.addEventListener(
    'input',
    e => {
      e.target.dataset.userEdited = '1';
    },
    { signal }
  );

  document.getElementById('receipt-preview-body')?.addEventListener(
    'change',
    e => {
      const target = e.target;
      const idx = Number(target?.dataset?.receiptIdx);
      const field = target?.dataset?.receiptField;
      if (!receiptScanPreview || !Number.isInteger(idx) || !field) return;
      const item = receiptScanPreview.items?.[idx];
      if (!item) return;
      if (field === 'included') {
        item.included = Boolean(target.checked);
        renderReceiptPreviewBody();
      } else if (field === 'commitAction') {
        item.commitAction = target.value;
        item.included = target.value !== 'skip';
        renderReceiptPreviewBody();
      } else if (field === 'category') {
        item.category = target.value || 'General';
      }
    },
    { signal }
  );

  document.getElementById('export-list-origin')?.addEventListener(
    'input',
    e => {
      if (exportListDraft) exportListDraft.storeLocation = e.target.value || '';
    },
    { signal }
  );

  document.getElementById('export-list-visibility')?.addEventListener(
    'change',
    e => {
      if (exportListDraft) exportListDraft.defaultVisibility = e.target.value === 'public' ? 'public' : 'private';
    },
    { signal }
  );

  document.getElementById('export-list-default-cat')?.addEventListener(
    'change',
    e => {
      if (!exportListDraft) return;
      const chosen = e.target.value || '';
      exportListDraft.defaultCategory = chosen;
      if (chosen) {
        for (const item of exportListDraft.items) {
          if (!item.category || item.category === 'General') {
            item.category = chosen;
          }
        }
        renderExportListModalBody();
      }
    },
    { signal }
  );

  document.getElementById('export-list-link-items')?.addEventListener(
    'change',
    e => {
      if (exportListDraft) exportListDraft.linkItems = Boolean(e.target.checked);
    },
    { signal }
  );

  document.getElementById('export-list-body')?.addEventListener(
    'input',
    e => {
      const target = e.target;
      const idx = Number(target?.dataset?.exportIdx);
      const field = target?.dataset?.exportField;
      if (!exportListDraft || !Number.isInteger(idx) || !field || field === 'included' || field === 'category') return;
      const item = exportListDraft.items?.[idx];
      if (!item) return;
      if (field === 'price') {
        const val = Number(target.value || 0);
        item.price = Number.isFinite(val) && val >= 0 ? val : 0;
      } else if (field === 'measure_value') {
        const raw = String(target.value || '').trim();
        item.measure_value = raw === '' ? null : Number(raw);
      } else {
        item[field] = target.value;
      }
      updateExportListSummaryUi();
    },
    { signal }
  );

  document.getElementById('export-list-body')?.addEventListener(
    'change',
    e => {
      const target = e.target;
      const idx = Number(target?.dataset?.exportIdx);
      const field = target?.dataset?.exportField;
      if (!exportListDraft || !Number.isInteger(idx) || !field) return;
      const item = exportListDraft.items?.[idx];
      if (!item) return;
      if (field === 'included') {
        item.included = Boolean(target.checked);
        renderExportListModalBody();
      } else if (field === 'category') {
        item.category = target.value || 'General';
      } else if (field === 'measure_unit') {
        item.measure_unit = target.value || '';
      }
    },
    { signal }
  );

  renderReceiptPhotoQueue();
}

function updateExportListSummaryUi() {
  const btn = document.getElementById('btn-confirm-export-list');
  const statsEl = document.getElementById('export-list-stats');
  const items = exportListDraft?.items || [];
  const selected = items.filter(i => i.included && String(i.name || '').trim());
  const plainCount = items.filter(i => !i.isLinked).length;
  const linkedCount = items.length - plainCount;

  if (btn) {
    btn.disabled = selected.length === 0;
    btn.innerHTML = `<i class="fa-solid fa-file-export"></i> Exportar Seleccionados (${selected.length})`;
  }
  if (statsEl) {
    statsEl.innerHTML = `
      <span class="badge badge-success">${selected.length} seleccionado(s)</span>
      <span class="badge">${plainCount} texto plano</span>
      ${linkedCount > 0 ? `<span class="badge">${linkedCount} ya vinculados</span>` : ''}
    `;
  }
}

function renderExportListModalBody() {
  const bodyEl = document.getElementById('export-list-body');
  if (!bodyEl) return;

  if (!exportListDraft || !Array.isArray(exportListDraft.items)) {
    bodyEl.innerHTML = '';
    updateExportListSummaryUi();
    return;
  }

  document.querySelectorAll('[data-action="filter-export-list"]').forEach(btn => {
    btn.classList.toggle('btn-primary', btn.dataset.filter === exportListDraft.filter);
  });

  updateExportListSummaryUi();

  const visible = exportListDraft.items.filter(item => {
    if (exportListDraft.filter === 'plain') return !item.isLinked;
    if (exportListDraft.filter === 'checked') return item.checked;
    return true;
  });

  if (visible.length === 0) {
    bodyEl.innerHTML = '<p class="text-muted" style="margin:0.5rem 0;">No hay ítems en este filtro.</p>';
    return;
  }

  bodyEl.innerHTML = visible
    .map(item => {
      const idx = item.index;
      const cats = Array.from(new Set([...DEFAULT_CATEGORIES, item.category || 'General'])).filter(Boolean);
      return `
        <div class="receipt-preview-row ${item.included ? '' : 'receipt-row-excluded'}">
          <label class="receipt-row-check">
            <input type="checkbox" data-export-field="included" data-export-idx="${idx}" ${item.included ? 'checked' : ''} aria-label="Exportar ${escapeHtml(item.name)}">
          </label>
          <div class="receipt-row-main">
            <div class="receipt-row-fields export-list-fields">
              <input type="text" data-export-field="name" data-export-idx="${idx}" value="${escapeHtml(item.name)}" placeholder="Nombre del producto" aria-label="Nombre">
              <input type="number" step="0.01" min="0" data-export-field="price" data-export-idx="${idx}" value="${Number(item.price || 0)}" placeholder="Precio" aria-label="Precio">
              <input type="text" data-export-field="quantity" data-export-idx="${idx}" value="${escapeHtml(item.quantity || '1')}" placeholder="Cant." aria-label="Cantidad">
              <div class="measure-input-group">
                <input type="number" step="0.001" min="0" data-export-field="measure_value" data-export-idx="${idx}" value="${item.measure_value !== null && item.measure_value !== undefined ? escapeHtml(item.measure_value) : ''}" placeholder="Peso/Vol" aria-label="Peso o volumen">
                <select data-export-field="measure_unit" data-export-idx="${idx}" aria-label="Unidad">
                  ${renderMeasureSelectOptions(item.measure_unit || '')}
                </select>
              </div>
              <select data-export-field="category" data-export-idx="${idx}" aria-label="Categoría">
                ${cats.map(c => `<option value="${escapeHtml(c)}" ${c === item.category ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
              <input type="text" data-export-field="storeLocation" data-export-idx="${idx}" value="${escapeHtml(item.storeLocation || '')}" placeholder="Hereda origen" aria-label="Origen">
            </div>
            <div class="receipt-row-meta">
              <div class="receipt-row-badges">
                ${
                  item.isLinked
                    ? `<span class="badge" title="Ya relacionado con ${escapeHtml(item.productName || item.name)}"><i class="fa-solid fa-link"></i> Ya vinculado (creará nuevo si lo marcas)</span>`
                    : '<span class="badge badge-success">Texto plano (se vinculará)</span>'
                }
                <span class="badge">${item.checked ? 'Comprado' : 'Pendiente'}</span>
              </div>
            </div>
          </div>
        </div>`;
    })
    .join('');
}

function renderReceiptPhotoQueue() {
  const queueEl = document.getElementById('receipt-photo-queue');
  const countEl = document.getElementById('receipt-photos-count');
  const clearBtn = document.getElementById('btn-clear-receipt-photos');
  if (countEl) countEl.textContent = `${receiptPhotosQueue.length} / 8 fotos`;
  if (clearBtn) clearBtn.disabled = receiptPhotosQueue.length === 0;
  if (!queueEl) return;

  if (receiptPhotosQueue.length === 0) {
    queueEl.innerHTML =
      '<p class="text-muted" style="margin:0; font-size:0.86rem;">Sin fotos cargadas todavía. Saca o elige una o varias partes del ticket en orden.</p>';
    return;
  }

  queueEl.innerHTML = receiptPhotosQueue
    .map(
      (ph, idx) => `
      <div class="receipt-photo-card" data-receipt-photo="${escapeHtml(ph.id)}">
        <img src="${escapeHtml(ph.dataUrl)}" alt="Ticket parte ${idx + 1}" class="receipt-photo-thumb">
        <div class="receipt-photo-meta">
          <strong>Foto ${idx + 1}</strong>
          <small class="text-muted">${Math.max(1, Math.round(Number(ph.sizeBytes || 0) / 1024))} KB</small>
        </div>
        <div class="receipt-photo-controls">
          <button type="button" class="btn btn-sm" data-action="receipt-photo-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Mover arriba"><i class="fa-solid fa-arrow-up"></i></button>
          <button type="button" class="btn btn-sm" data-action="receipt-photo-down" data-idx="${idx}" ${idx === receiptPhotosQueue.length - 1 ? 'disabled' : ''} title="Mover abajo"><i class="fa-solid fa-arrow-down"></i></button>
          <button type="button" class="btn btn-sm btn-danger" data-action="receipt-photo-remove" data-idx="${idx}" title="Quitar"><i class="fa-solid fa-xmark"></i></button>
        </div>
      </div>`
    )
    .join('');
}

function updateReceiptCommitSummaryUi() {
  const commitBtn = document.getElementById('btn-commit-receipt');
  const statsEl = document.getElementById('receipt-preview-stats');
  const items = receiptScanPreview?.items || [];
  const activeItems = items.filter(i => i.included && i.commitAction !== 'skip');
  const newCount = items.filter(i => i.matchStatus === 'new').length;
  const diffCount = items.filter(i => i.matchStatus === 'existing_price_diff').length;
  const sameCount = items.filter(i => i.matchStatus === 'existing_same').length;

  if (commitBtn) {
    commitBtn.disabled = activeItems.length === 0;
    commitBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Guardar en Productos (${activeItems.length})`;
  }
  if (statsEl) {
    const ticketTotal = receiptScanPreview?.store?.total || items.reduce((a, b) => a + Number(b.lineTotal || 0), 0);
    statsEl.innerHTML = `
      <span class="badge badge-success">${activeItems.length} seleccionados</span>
      <span class="badge">${newCount} nuevos</span>
      ${diffCount > 0 ? `<span class="badge badge-warn">${diffCount} precio distinto</span>` : ''}
      ${sameCount > 0 ? `<span class="badge">${sameCount} mismo precio</span>` : ''}
      ${ticketTotal > 0 ? `<span class="badge">Total ticket: ${formatMoney(ticketTotal)}</span>` : ''}
    `;
  }
}

function renderReceiptPreviewBody() {
  const sectionEl = document.getElementById('receipt-preview-section');
  const bodyEl = document.getElementById('receipt-preview-body');
  const storeInput = document.getElementById('receipt-commit-store');
  if (!sectionEl || !bodyEl) return;

  if (!receiptScanPreview || !Array.isArray(receiptScanPreview.items)) {
    sectionEl.hidden = true;
    updateReceiptCommitSummaryUi();
    return;
  }

  sectionEl.hidden = false;
  if (storeInput && !storeInput.dataset.userEdited) {
    storeInput.value = receiptScanPreview.store?.name || document.getElementById('receipt-store-hint')?.value?.trim() || '';
  }

  document.querySelectorAll('[data-action="filter-receipt-preview"]').forEach(btn => {
    btn.classList.toggle('btn-primary', btn.dataset.filter === receiptPreviewFilter);
  });

  const items = receiptScanPreview.items;
  const visible = items.filter(item => {
    if (receiptPreviewFilter === 'new') return item.matchStatus === 'new';
    if (receiptPreviewFilter === 'diff') return item.matchStatus === 'existing_price_diff';
    return true;
  });

  updateReceiptCommitSummaryUi();

  if (visible.length === 0) {
    bodyEl.innerHTML = '<p class="text-muted" style="margin:0.5rem 0;">No hay productos extraídos en este filtro.</p>';
    return;
  }

  bodyEl.innerHTML = visible
    .map(item => {
      const idx = item.index;
      const cats = Array.from(new Set([...DEFAULT_CATEGORIES, item.category || 'General'])).filter(Boolean);
      const match = item.matchedProduct;
      if (item.baseUnitPrice === undefined) item.baseUnitPrice = Number(item.unitPrice || 0);
      const hasDiscount = Number(item.discountAmount || 0) > 0;
      const showQtyBreakdown = item.unitMeasure === 'kg' || Math.abs(Number(item.receiptUnits || 1) - 1) > 0.001;
      const qtyUnitText = item.unitMeasure === 'kg' ? `${item.receiptUnits} kg` : `${item.receiptUnits}`;
      const matchBadge =
        item.matchStatus === 'new'
          ? '<span class="badge badge-success">Nuevo</span>'
          : item.matchStatus === 'existing_price_diff'
            ? `<span class="badge badge-warn">Ya existe (${formatMoney(match?.price || 0)} → ${formatMoney(item.unitPrice)})</span>`
            : `<span class="badge">Ya existe (${formatMoney(match?.price || 0)})</span>`;

      return `
        <div class="receipt-preview-row ${item.included && item.commitAction !== 'skip' ? '' : 'receipt-row-excluded'}">
          <label class="receipt-row-check">
            <input type="checkbox" data-receipt-field="included" data-receipt-idx="${idx}" ${item.included && item.commitAction !== 'skip' ? 'checked' : ''} aria-label="Incluir ${escapeHtml(item.name)}">
          </label>
          <div class="receipt-row-main">
            <div class="receipt-row-fields">
              <input type="text" data-receipt-field="name" data-receipt-idx="${idx}" value="${escapeHtml(item.name)}" placeholder="Nombre del producto" aria-label="Nombre">
              <input type="number" step="0.01" min="0" data-receipt-field="unitPrice" data-receipt-idx="${idx}" value="${Number(item.unitPrice || 0)}" placeholder="Precio unitario" aria-label="Precio unitario">
              <input type="text" data-receipt-field="quantity" data-receipt-idx="${idx}" value="${escapeHtml(item.quantity || '1')}" placeholder="Cant./Envase" aria-label="Presentación">
              <select data-receipt-field="category" data-receipt-idx="${idx}" aria-label="Categoría">
                ${cats.map(c => `<option value="${escapeHtml(c)}" ${c === item.category ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
              <input type="text" data-receipt-field="sku" data-receipt-idx="${idx}" value="${escapeHtml(item.sku || '')}" placeholder="SKU" aria-label="SKU">
            </div>
            <div class="receipt-row-meta">
              <div class="receipt-row-badges">
                ${matchBadge}
                ${formatMeasureLabel(item.measureValue, item.measureUnit) ? `<span class="badge">${escapeHtml(formatMeasureLabel(item.measureValue, item.measureUnit))}</span>` : ''}
                ${showQtyBreakdown ? `<span class="badge">Ticket: ${qtyUnitText} × ${formatMoney(item.baseUnitPrice)} = ${formatMoney(item.lineTotal)}</span>` : ''}
                ${
                  hasDiscount
                    ? `<span class="badge badge-warn">Dto ${escapeHtml(item.discountLabel || 'Promo')}: -${formatMoney(item.discountAmount)} · Neto u.: ${formatMoney(item.discountedUnitPrice)}</span>
                       <button type="button" class="btn btn-sm" data-action="toggle-receipt-item-discount" data-idx="${idx}">
                         ${item.usingDiscountPrice ? 'Usar precio lista' : 'Usar c/dto'}
                       </button>`
                    : ''
                }
                ${item.duplicateInReceipt ? '<span class="badge">Consolidado en ticket</span>' : ''}
                ${item.rawName && item.rawName !== item.name ? `<small class="text-muted">Ticket: <code>${escapeHtml(item.rawName)}</code>${item.brand ? ` (${escapeHtml(item.brand)})` : ''}</small>` : ''}
              </div>
              <select data-receipt-field="commitAction" data-receipt-idx="${idx}" aria-label="Acción al guardar" style="margin:0; font-size:0.8rem; padding:0.25rem 0.45rem;">
                <option value="create" ${item.commitAction === 'create' ? 'selected' : ''}>${match && !match.can_edit ? 'Crear copia propia' : 'Crear nuevo'}</option>
                ${match?.can_edit ? `<option value="update_price" ${item.commitAction === 'update_price' ? 'selected' : ''}>Actualizar precio existente</option>` : ''}
                <option value="skip" ${item.commitAction === 'skip' ? 'selected' : ''}>Omitir</option>
              </select>
            </div>
          </div>
        </div>`;
    })
    .join('');
}

const listsFeature = {
  id: 'lists',
  render: renderListsTab,
  unmount: () => {
    if (listsAbortController) {
      listsAbortController.abort();
      listsAbortController = null;
    }
  },
  actions: {
    'switch-lists-tab': (_ctx, el) => {
      setSubTab(el.dataset.tabMode);
    },
    'filter-product-section': (_ctx, el) => {
      productFilterCategory = el.dataset.section || '';
      refreshCategoryFilterOptions();
      renderProductsGrid();
    },
    'eco-pick-store': (_ctx, el) => {
      globalEcoState.store = el.dataset.store || '';
      globalEcoState.offset = 0;
      loadGlobalEconomyView();
    },
    'eco-refresh': () => {
      globalEcoState.loaded = false;
      loadGlobalEconomyView();
    },
    'eco-prev-page': () => {
      globalEcoState.offset = Math.max(0, globalEcoState.offset - globalEcoState.limit);
      loadGlobalEconomyView();
    },
    'eco-next-page': () => {
      globalEcoState.offset += globalEcoState.limit;
      loadGlobalEconomyView();
    },
    'open-list-modal': (_ctx, el) => {
      const id = Number(el.dataset.id);
      if (!id) return;
      activeModalListId = id;
      modalListSearch = '';
      modalListStatusFilter = 'all';
      modalListCategoryFilter = '';
      renderFullListModalContent(id);
      const dialog = document.getElementById('dialog-view-list');
      if (dialog && !dialog.open) dialog.showModal();
    },
    'close-list-modal': () => {
      activeModalListId = null;
      const dialog = document.getElementById('dialog-view-list');
      if (dialog?.open) dialog.close();
    },
    'open-export-list-products': (_ctx, el) => {
      const listId = Number(el.dataset.id || activeModalListId);
      const list = cachedLists.find(l => Number(l.id) === listId);
      if (!list || !(list.items || []).length) return;

      const items = list.items || [];
      const hasPlain = items.some(i => !i.product_id);
      exportListDraft = {
        listId: list.id,
        listName: list.name,
        storeLocation: '',
        defaultVisibility: 'private',
        defaultCategory: '',
        linkItems: true,
        filter: 'all',
        items: items.map((it, idx) => ({
          index: idx,
          itemId: it.id,
          name: it.name || '',
          price: Number(it.price || 0),
          quantity: it.quantity || '1',
          measure_value: it.measure_value ?? it.product_measure_value ?? null,
          measure_unit: it.measure_unit || it.product_measure_unit || '',
          category: it.category || 'General',
          storeLocation: '',
          isLinked: Boolean(it.product_id),
          productName: it.product_name || '',
          checked: Boolean(it.checked),
          included: hasPlain ? !it.product_id : true
        }))
      };

      const titleEl = document.getElementById('dialog-export-list-title');
      if (titleEl) {
        titleEl.innerHTML = `<i class="fa-solid fa-file-export" style="color:var(--brand);"></i> Exportar "${escapeHtml(list.name)}" a Productos`;
      }
      const originEl = document.getElementById('export-list-origin');
      if (originEl) originEl.value = '';
      const visEl = document.getElementById('export-list-visibility');
      if (visEl) visEl.value = 'private';
      const catEl = document.getElementById('export-list-default-cat');
      if (catEl) catEl.value = '';
      const linkEl = document.getElementById('export-list-link-items');
      if (linkEl) linkEl.checked = true;

      const datalist = document.getElementById('export-origin-suggestions');
      if (datalist) {
        const stores = Array.from(
          new Set(cachedProducts.map(p => String(p.store_location || '').trim()).filter(Boolean))
        ).sort((a, b) => a.localeCompare(b));
        datalist.innerHTML = stores.map(s => `<option value="${escapeHtml(s)}"></option>`).join('');
      }

      renderExportListModalBody();
      const dialog = document.getElementById('dialog-export-list-products');
      if (dialog && !dialog.open) dialog.showModal();
    },
    'close-export-list-products': () => {
      const dialog = document.getElementById('dialog-export-list-products');
      if (dialog?.open) dialog.close();
    },
    'filter-export-list': (_ctx, el) => {
      if (!exportListDraft) return;
      exportListDraft.filter = el.dataset.filter || 'all';
      renderExportListModalBody();
    },
    'toggle-all-export-list': (_ctx, el) => {
      if (!exportListDraft?.items) return;
      const include = el.dataset.include === '1';
      for (const item of exportListDraft.items) {
        if (!include) {
          item.included = false;
        } else {
          const matches =
            exportListDraft.filter === 'all' ||
            (exportListDraft.filter === 'plain' && !item.isLinked) ||
            (exportListDraft.filter === 'checked' && item.checked);
          if (matches) item.included = true;
        }
      }
      renderExportListModalBody();
    },
    'commit-export-list-products': async ctx => {
      if (!exportListDraft) return;
      const btn = document.getElementById('btn-confirm-export-list');
      const selected = exportListDraft.items.filter(i => i.included && String(i.name || '').trim());
      if (selected.length === 0) {
        ctx.showStatus('Selecciona al menos un producto para exportar.', true);
        return;
      }

      if (btn) btn.disabled = true;
      try {
        const res = await api(`/api/lists/${exportListDraft.listId}/export-to-products`, {
          method: 'POST',
          body: {
            storeLocation: exportListDraft.storeLocation,
            defaultVisibility: exportListDraft.defaultVisibility,
            defaultCategory: exportListDraft.defaultCategory,
            linkItems: exportListDraft.linkItems,
            items: selected.map(it => ({
              included: true,
              itemId: it.itemId,
              name: it.name,
              price: it.price,
              quantity: it.quantity,
              measure_value: it.measure_value,
              measure_unit: it.measure_unit,
              category: it.category,
              storeLocation: it.storeLocation
            }))
          }
        });

        for (const prod of res.products || []) {
          const idx = cachedProducts.findIndex(p => Number(p.id) === Number(prod.id));
          if (idx > -1) cachedProducts[idx] = prod;
          else cachedProducts.unshift(prod);
        }

        const list = cachedLists.find(l => Number(l.id) === Number(exportListDraft.listId));
        if (list) {
          if (Array.isArray(res.listItems)) list.items = res.listItems;
          recalcAndSortList(list, res.listTotals);
          syncListCardDom(list.id);
        }

        globalEcoState.loaded = false;
        refreshCategoryFilterOptions();
        renderProductsGrid();
        syncAllListsQuickSelects();

        const dialog = document.getElementById('dialog-export-list-products');
        if (dialog?.open) dialog.close();
        exportListDraft = null;
        ctx.showStatus(
          `Exportados ${res.exportedCount || selected.length} producto(s)${
            res.linkedCount ? ` (${res.linkedCount} vinculado(s) en la lista)` : ''
          }.`
        );
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    'open-product-detail': (_ctx, el) => {
      const pid = Number(el.dataset.id);
      const prod =
        cachedProducts.find(p => Number(p.id) === pid) ||
        globalEcoState.data?.items?.find(p => Number(p.id) === pid);
      const body = document.getElementById('dialog-product-detail-body');
      const title = document.getElementById('dialog-product-detail-title');
      const dialog = document.getElementById('dialog-product-detail');
      if (!prod || !body || !dialog) return;
      if (title) title.innerHTML = `<i class="fa-solid fa-box-open" style="color:var(--brand);"></i> ${escapeHtml(prod.name)}`;
      const extraGallery = Array.isArray(prod.extra_images) ? prod.extra_images : [];
      body.innerHTML = `
        <div style="display:flex; gap:1rem; flex-wrap:wrap; align-items:flex-start; margin-bottom:0.85rem;">
          ${prod.image_url ? `<img src="${escapeHtml(prod.image_url)}" alt="${escapeHtml(prod.name)}" class="product-detail-main-img">` : ''}
          <div style="flex:1; min-width:200px;">
            <div class="product-badges" style="margin-bottom:0.5rem;">
              <span class="badge ${prod.visibility === 'public' ? 'badge-success' : ''}">${prod.visibility === 'public' ? 'Público' : 'Privado'}</span>
              <span class="badge">${escapeHtml(prod.category || 'General')}</span>
              ${prod.is_pack ? '<span class="badge">Pack</span>' : ''}
              ${prod.store_location ? `<span class="badge"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(prod.store_location)}</span>` : ''}
            </div>
            <p style="margin:0.25rem 0; font-size:1.25rem;"><strong style="color:var(--brand);">${formatMoney(prod.price)}</strong> · Cant: ${escapeHtml(prod.quantity || '1')}${formatMeasureLabel(prod.measure_value, prod.measure_unit) ? ` · ${escapeHtml(formatMeasureLabel(prod.measure_value, prod.measure_unit))}` : ''}</p>
            ${prod.barcode ? `<p class="text-muted" style="margin:0.25rem 0;">Código/SKU: <code>${escapeHtml(prod.barcode)}</code></p>` : ''}
            ${prod.description ? `<p style="margin:0.5rem 0 0 0;">${escapeHtml(prod.description)}</p>` : '<p class="text-muted" style="margin:0.5rem 0 0 0;">Sin descripción adicional.</p>'}
          </div>
        </div>
        ${
          extraGallery.length > 0
            ? `<div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.85rem;">
                ${extraGallery.map(u => `<img src="${escapeHtml(u)}" alt="" class="adm-extra-thumb">`).join('')}
              </div>`
            : ''
        }
        <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
          ${prod.can_edit ? `<button type="button" class="btn btn-sm" data-action="edit-product" data-id="${prod.id}"><i class="fa-solid fa-pen-to-square"></i> Editar</button>` : ''}
          <button type="button" class="btn btn-sm btn-primary" data-action="close-product-detail">Cerrar</button>
        </div>
      `;
      dialog.showModal();
    },
    'close-product-detail': () => {
      const dialog = document.getElementById('dialog-product-detail');
      if (dialog?.open) dialog.close();
    },
    'open-import-keep': () => {
      syncKeepTargetControls();
      const dialog = document.getElementById('dialog-import-keep');
      if (dialog) dialog.showModal();
    },
    'close-import-keep': () => {
      const dialog = document.getElementById('dialog-import-keep');
      if (dialog?.open) dialog.close();
    },
    'preview-keep-import': async ctx => {
      await runKeepPreview(ctx);
    },
    'filter-keep-preview': (_ctx, el) => {
      keepPreviewFilter = el.dataset.filter || 'all';
      renderKeepPreviewBody();
    },
    'commit-keep-import': async ctx => {
      if (!keepImportPreview) {
        ctx.showStatus('Analiza primero la lista antes de importar.', true);
        return;
      }
      const btn = document.getElementById('btn-commit-keep-import');
      if (btn) btn.disabled = true;
      try {
        const targetMode = document.getElementById('keep-target-mode')?.value || 'single';
        const targetListId = Number(document.getElementById('keep-existing-list-select')?.value || 0);
        const listTitle = document.getElementById('keep-list-title')?.value?.trim() || keepImportPreview.suggestedTitle || 'Lista Google Keep';
        const mergeRepeatedSections = Boolean(document.getElementById('keep-merge-sections')?.checked);
        const alsoSaveProducts = Boolean(document.getElementById('keep-save-products')?.checked);

        const res = await api('/api/lists/import-keep/commit', {
          method: 'POST',
          body: {
            targetMode,
            targetListId,
            listTitle,
            mergeRepeatedSections,
            alsoSaveProducts,
            items: keepImportPreview.items
          }
        });

        const dialog = document.getElementById('dialog-import-keep');
        if (dialog?.open) dialog.close();
        keepImportPreview = null;
        await ctx.refresh();
        ctx.showStatus(
          `Importados ${res.importedCount} ítems en ${res.lists?.length || 1} lista(s)${
            res.createdProductsCount ? ` y ${res.createdProductsCount} productos nuevos` : ''
          }.`
        );
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    'open-new-product': () => {
      fillProductModal(null);
      document.getElementById('dialog-product')?.showModal();
    },
    'edit-product': (_ctx, el) => {
      const prod = cachedProducts.find(p => Number(p.id) === Number(el.dataset.id));
      if (!prod) return;
      const detailDialog = document.getElementById('dialog-product-detail');
      if (detailDialog?.open) detailDialog.close();
      fillProductModal(prod);
      document.getElementById('dialog-product')?.showModal();
    },
    'convert-item-to-product': (_ctx, el) => {
      const { item } = findListAndItem(el.dataset.id, el.dataset.listId);
      if (!item) return;
      fillProductModal(null, { convertFromItem: item });
      document.getElementById('dialog-product')?.showModal();
    },
    'close-product-dialog': () => {
      const dialog = document.getElementById('dialog-product');
      if (dialog?.open) dialog.close();
    },
    'open-receipt-scanner': () => {
      const dialog = document.getElementById('dialog-scan-receipt');
      const storeEl = document.getElementById('receipt-commit-store');
      if (storeEl) delete storeEl.dataset.userEdited;
      renderReceiptPhotoQueue();
      renderReceiptPreviewBody();
      if (dialog && !dialog.open) dialog.showModal();
    },
    'close-receipt-scanner': () => {
      const dialog = document.getElementById('dialog-scan-receipt');
      if (dialog?.open) dialog.close();
    },
    'trigger-receipt-files': () => {
      document.getElementById('receipt-files-input')?.click();
    },
    'trigger-receipt-camera': () => {
      document.getElementById('receipt-camera-input')?.click();
    },
    'clear-receipt-photos': () => {
      receiptPhotosQueue = [];
      renderReceiptPhotoQueue();
    },
    'receipt-photo-up': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      if (!Number.isInteger(idx) || idx <= 0 || idx >= receiptPhotosQueue.length) return;
      [receiptPhotosQueue[idx - 1], receiptPhotosQueue[idx]] = [receiptPhotosQueue[idx], receiptPhotosQueue[idx - 1]];
      renderReceiptPhotoQueue();
    },
    'receipt-photo-down': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= receiptPhotosQueue.length - 1) return;
      [receiptPhotosQueue[idx], receiptPhotosQueue[idx + 1]] = [receiptPhotosQueue[idx + 1], receiptPhotosQueue[idx]];
      renderReceiptPhotoQueue();
    },
    'receipt-photo-remove': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= receiptPhotosQueue.length) return;
      receiptPhotosQueue.splice(idx, 1);
      renderReceiptPhotoQueue();
    },
    'analyze-receipt': async ctx => {
      const rawText = document.getElementById('receipt-raw-text')?.value?.trim() || '';
      const storeHint = document.getElementById('receipt-store-hint')?.value?.trim() || '';
      const ocrMode = document.getElementById('receipt-ocr-mode')?.value || 'auto';
      const useAiRefinement = Boolean(document.getElementById('receipt-ai-refine')?.checked);
      const statusEl = document.getElementById('receipt-scan-status');
      const btn = document.getElementById('btn-analyze-receipt');

      if (receiptPhotosQueue.length === 0 && !rawText) {
        ctx.showStatus('Agrega al menos una foto del ticket o pega texto OCR.', true);
        return;
      }

      if (btn) btn.disabled = true;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'text-muted';
        statusEl.textContent = 'Analizando ticket y detectando productos y precios...';
      }

      try {
        let finalRes = null;

        // Modo híbrido cliente-primero: intentar OCRia-nano en Web Worker si hay fotos y no es modo solo servidor
        if (!rawText && receiptPhotosQueue.length > 0 && ocrMode !== 'cloud') {
          if (supportsClientOcr()) {
            const localOcr = await runClientReceiptOcr(receiptPhotosQueue, {
              onProgress: msg => {
                if (statusEl) statusEl.textContent = msg;
              }
            });
            const hasDetectedLines =
              localOcr.ok &&
              Array.isArray(localOcr.ocrPages) &&
              localOcr.ocrPages.some(p => (p.lines?.length || 0) > 0);

            if (hasDetectedLines) {
              if (statusEl) statusEl.textContent = 'Reconstruyendo filas del ticket y cruzando catálogo...';
              finalRes = await api('/api/products/scan-receipt', {
                method: 'POST',
                body: {
                  ocrPages: localOcr.ocrPages,
                  ocrEngine: 'ocria-nano-web',
                  storeHint,
                  useAiRefinement
                }
              });
            } else if (ocrMode === 'local') {
              const reasonMsg = localOcr.reason || 'no se detectaron líneas de texto';
              if (statusEl) {
                statusEl.className = 'text-danger';
                statusEl.textContent = `OCRia-nano local no pudo procesar las fotos (${reasonMsg}). Cambia a modo Automático o pega el texto OCR.`;
              }
              return;
            } else if (statusEl) {
              statusEl.textContent = `OCR local no disponible (${localOcr.reason || 'sin texto'}), usando respaldo del servidor...`;
            }
          } else if (ocrMode === 'local') {
            if (statusEl) {
              statusEl.className = 'text-danger';
              statusEl.textContent = 'Este navegador no soporta Worker/WASM/OffscreenCanvas para OCR local. Usa modo Automático o Servidor.';
            }
            return;
          }
        }

        if (!finalRes) {
          const totalChars = receiptPhotosQueue.reduce((acc, p) => acc + String(p.dataUrl || '').length, 0);
          // Si supera ~3.4 MB base64, dividir en sub-lotes para respetar el límite serverless de Vercel
          const useChunked = receiptPhotosQueue.length > 3 && totalChars > 3400000;

          if (!useChunked) {
            finalRes = await api('/api/products/scan-receipt', {
              method: 'POST',
              body: {
                images: receiptPhotosQueue.map(p => ({ filename: p.filename, mimeType: p.mimeType, dataUrl: p.dataUrl })),
                storeHint,
                rawText,
                useAiRefinement
              }
            });
          } else {
            const allItems = [];
            let detectedStore = { name: storeHint, address: '', date: '', time: '', total: 0 };
            let usedProvider = 'gemini-vision-receipt';
            for (let start = 0; start < receiptPhotosQueue.length; start += 3) {
              const slice = receiptPhotosQueue.slice(start, start + 3);
              if (statusEl) {
                statusEl.textContent = `Analizando tramo ${Math.floor(start / 3) + 1} de ${Math.ceil(receiptPhotosQueue.length / 3)}...`;
              }
              const partRes = await api('/api/products/scan-receipt', {
                method: 'POST',
                body: {
                  images: slice.map(p => ({ filename: p.filename, mimeType: p.mimeType, dataUrl: p.dataUrl })),
                  storeHint: detectedStore.name || storeHint,
                  rawText: start === 0 ? rawText : '',
                  useAiRefinement
                }
              });
              usedProvider = partRes.provider || usedProvider;
              if (!detectedStore.name && partRes.store?.name) detectedStore = { ...detectedStore, ...partRes.store };
              if (partRes.store?.total) detectedStore.total = partRes.store.total;
              for (const item of partRes.items || []) {
                const dup = allItems.find(
                  prev =>
                    Math.abs(Number(prev.unitPrice || 0) - Number(item.unitPrice || 0)) < 0.02 &&
                    ((prev.sku && item.sku && prev.sku === item.sku) ||
                      normalizeSearchStr(prev.rawName || prev.name) === normalizeSearchStr(item.rawName || item.name))
                );
                if (!dup) {
                  allItems.push({ ...item, index: allItems.length });
                }
              }
            }
            finalRes = { ok: true, provider: usedProvider, store: detectedStore, items: allItems };
          }
        }

        receiptScanPreview = finalRes;
        receiptPreviewFilter = 'all';
        const storeCommitEl = document.getElementById('receipt-commit-store');
        if (storeCommitEl) delete storeCommitEl.dataset.userEdited;
        renderReceiptPreviewBody();

        if (statusEl) {
          if ((finalRes.items || []).length === 0) {
            statusEl.className = 'text-muted';
            statusEl.textContent = finalRes.message || 'No se detectaron productos. Si no hay IA configurada, pega el texto OCR arriba.';
          } else {
            statusEl.className = 'text-ok';
            statusEl.textContent = `Detectados ${finalRes.items.length} producto(s) (${finalRes.provider}). Revisa los datos antes de guardar.`;
          }
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    },
    'filter-receipt-preview': (_ctx, el) => {
      receiptPreviewFilter = el.dataset.filter || 'all';
      renderReceiptPreviewBody();
    },
    'toggle-receipt-item-discount': (_ctx, el) => {
      const idx = Number(el.dataset.idx);
      const item = receiptScanPreview?.items?.[idx];
      if (!item || Number(item.discountAmount || 0) <= 0) return;
      if (item.baseUnitPrice === undefined) item.baseUnitPrice = Number(item.unitPrice || 0);
      item.usingDiscountPrice = !item.usingDiscountPrice;
      item.unitPrice = item.usingDiscountPrice
        ? Number(item.discountedUnitPrice ?? item.unitPrice ?? 0)
        : Number(item.baseUnitPrice ?? item.unitPrice ?? 0);
      renderReceiptPreviewBody();
    },
    'toggle-all-receipt-items': (_ctx, el) => {
      if (!receiptScanPreview?.items) return;
      const include = el.dataset.include === '1';
      for (const item of receiptScanPreview.items) {
        if (!include) {
          item.included = false;
        } else {
          const matchesFilter =
            receiptPreviewFilter === 'all' ||
            (receiptPreviewFilter === 'new' && item.matchStatus === 'new') ||
            (receiptPreviewFilter === 'diff' && item.matchStatus === 'existing_price_diff');
          if (matchesFilter && item.commitAction !== 'skip') {
            item.included = true;
          } else if (matchesFilter && item.commitAction === 'skip') {
            item.commitAction = item.matchedProduct?.can_edit ? 'update_price' : 'create';
            item.included = true;
          }
        }
      }
      renderReceiptPreviewBody();
    },
    'commit-receipt': async ctx => {
      const items = receiptScanPreview?.items || [];
      const storeLocation = document.getElementById('receipt-commit-store')?.value?.trim() || '';
      const defaultVisibility = document.getElementById('receipt-commit-visibility')?.value === 'public' ? 'public' : 'private';
      const commitBtn = document.getElementById('btn-commit-receipt');

      const toSend = items
        .filter(i => i.included && i.commitAction !== 'skip' && String(i.name || '').trim())
        .map(i => ({
          included: true,
          commitAction: i.commitAction,
          matchedProductId: i.matchedProduct?.id || null,
          name: i.name,
          brand: i.brand,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          measureValue: i.measureValue,
          measureUnit: i.measureUnit,
          isPack: Boolean(i.isPack),
          category: i.category,
          sku: i.sku,
          rawName: i.rawName,
          storeLocation
        }));

      if (toSend.length === 0) {
        ctx.showStatus('Marca al menos un producto para guardar en el catálogo.', true);
        return;
      }

      if (commitBtn) commitBtn.disabled = true;
      try {
        const res = await api('/api/products/scan-receipt/commit', {
          method: 'POST',
          body: { storeLocation, defaultVisibility, items: toSend }
        });

        for (const prod of res.products || []) {
          const existingIdx = cachedProducts.findIndex(p => Number(p.id) === Number(prod.id));
          if (existingIdx > -1) {
            cachedProducts[existingIdx] = prod;
          } else {
            cachedProducts.unshift(prod);
          }
        }
        globalEcoState.loaded = false;
        refreshCategoryFilterOptions();
        renderProductsGrid();
        syncAllListsQuickSelects();

        const dialog = document.getElementById('dialog-scan-receipt');
        if (dialog?.open) dialog.close();
        receiptPhotosQueue = [];
        receiptScanPreview = null;
        ctx.showStatus(
          `Ticket guardado: ${res.createdCount || 0} producto(s) nuevo(s) y ${res.updatedCount || 0} precio(s) actualizado(s).`
        );
      } finally {
        if (commitBtn) commitBtn.disabled = false;
      }
    },
    'lookup-product-barcode': async (ctx) => {
      const code = document.getElementById('prod-barcode')?.value;
      await runBarcodeLookupIntoForm(code, ctx);
    },
    'ai-scan-product': async (ctx) => {
      const mainFile = document.getElementById('prod-image-file')?.files?.[0];
      const extraFiles = Array.from(document.getElementById('prod-extra-files')?.files || []);
      const allFiles = [mainFile, ...extraFiles].filter(Boolean);
      const barcode = document.getElementById('prod-barcode')?.value?.trim() || '';
      const currentDescription = document.getElementById('prod-description')?.value?.trim() || '';
      const scanStatusEl = document.getElementById('prod-scan-status');

      if (allFiles.length === 0 && !barcode) {
        ctx.showStatus('Selecciona al menos una foto o ingresa un código de barras para analizar.', true);
        return;
      }

      if (scanStatusEl) {
        scanStatusEl.hidden = false;
        scanStatusEl.className = 'text-muted';
        scanStatusEl.textContent = 'Analizando imagen(es) con IA / OCR...';
      }

      const images = [];
      for (const f of allFiles.slice(0, 5)) {
        const processed = await fileToCompressedDataUrl(f, { profile: 'product' });
        images.push({
          filename: processed.filename,
          mimeType: processed.mimeType || 'image/jpeg',
          dataUrl: processed.dataUrl
        });
      }

      const res = await api('/api/products/ai-scan', {
        method: 'POST',
        body: { images, barcode, currentDescription }
      });

      const ext = res.extracted || {};
      if (ext.name && !document.getElementById('prod-name').value.trim()) {
        document.getElementById('prod-name').value = ext.name;
      }
      if (ext.description) {
        document.getElementById('prod-description').value = ext.description;
      }
      if (ext.category) document.getElementById('prod-category').value = ext.category;
      if (ext.quantity) document.getElementById('prod-quantity').value = ext.quantity;
      if (ext.is_pack !== undefined) document.getElementById('prod-is-pack').checked = Boolean(ext.is_pack);
      if (ext.barcode && !document.getElementById('prod-barcode').value.trim()) {
        document.getElementById('prod-barcode').value = ext.barcode;
      }
      if (ext.ocr_text) document.getElementById('prod-ocr-raw-text').value = ext.ocr_text;

      if (scanStatusEl) {
        scanStatusEl.className = 'text-ok';
        scanStatusEl.textContent = res.message || `Análisis completado (${res.provider}).`;
      }
      ctx.showStatus(res.provider === 'gemini-vision-ocr' ? 'Descripción completada con IA OCR.' : 'Fotos procesadas y listas para OCR.');
    },
    'delete-product': async (ctx, el) => {
      const id = Number(el.dataset.id);
      await api(`/api/products/${id}`, { method: 'DELETE' });
      cachedProducts = cachedProducts.filter(p => Number(p.id) !== id);
      refreshCategoryFilterOptions();
      renderProductsGrid();
      syncAllListsQuickSelects();
      ctx.showStatus('Producto eliminado.');
    },
    'add-product-to-list': async (ctx, el) => {
      const prodId = Number(el.dataset.id);
      const prod = cachedProducts.find(p => Number(p.id) === prodId);
      const select = document.querySelector(`[data-target-list-for-product="${prodId}"]`);
      const listId = Number(select?.value || cachedLists[0]?.id);
      if (!prod || !listId) return;

      const res = await api(`/api/lists/${listId}/items`, {
        method: 'POST',
        body: {
          name: prod.name,
          price: prod.price,
          quantity: prod.quantity || '1',
          measure_value: prod.measure_value ?? null,
          measure_unit: prod.measure_unit || '',
          product_id: prod.id
        }
      });
      const list = cachedLists.find(l => Number(l.id) === listId);
      if (list && res.item) {
        list.items.push(res.item);
        recalcAndSortList(list, res.listTotals);
        syncListCardDom(listId);
      }
      ctx.showStatus(`"${prod.name}" agregado a "${list?.name || 'la lista'}".`);
    },
    'quick-add-product-to-list': async (ctx, el) => {
      const listId = Number(el.dataset.listId);
      const select = document.querySelector(`[data-quick-product-select="${listId}"]`);
      const prodId = Number(select?.value);
      if (!prodId) {
        ctx.showStatus('Elige un producto primero.', true);
        return;
      }
      const prod = cachedProducts.find(p => Number(p.id) === prodId);
      if (!prod) return;

      const res = await api(`/api/lists/${listId}/items`, {
        method: 'POST',
        body: {
          name: prod.name,
          price: prod.price,
          quantity: prod.quantity || '1',
          measure_value: prod.measure_value ?? null,
          measure_unit: prod.measure_unit || '',
          product_id: prod.id
        }
      });
      const list = cachedLists.find(l => Number(l.id) === listId);
      if (list && res.item) {
        list.items.push(res.item);
        recalcAndSortList(list, res.listTotals);
        syncListCardDom(listId);
      }
      ctx.showStatus(`"${prod.name}" agregado a la lista.`);
    },
    'delete-list': async (ctx, el) => {
      const id = Number(el.dataset.id);
      await api(`/api/lists/${id}`, { method: 'DELETE' });
      cachedLists = cachedLists.filter(l => Number(l.id) !== id);
      document.querySelector(`[data-list-card="${id}"]`)?.remove();
      const viewModal = document.getElementById('dialog-view-list');
      if (viewModal?.open && Number(activeModalListId) === id) {
        activeModalListId = null;
        viewModal.close();
      }
      renderEmptyListsNotice();
      renderProductsGrid();
      ctx.showStatus('Lista eliminada.');
    },
    'toggle-list-item': async (ctx, el) => {
      const itemId = Number(el.dataset.id);
      const nextChecked = el.checked ? 1 : 0;
      const { list, item } = findListAndItem(itemId, el.dataset.listId);
      const prevChecked = item ? item.checked : (nextChecked ? 0 : 1);

      if (list && item) {
        item.checked = nextChecked;
        recalcAndSortList(list);
        syncListCardDom(list.id);
      }

      try {
        const res = await api(`/api/list-items/${itemId}`, {
          method: 'PATCH',
          body: { checked: Boolean(nextChecked) }
        });
        if (list && res.item) {
          const idx = list.items.findIndex(i => Number(i.id) === itemId);
          if (idx > -1) list.items[idx] = res.item;
          recalcAndSortList(list, res.listTotals);
          syncListCardDom(list.id);
        }
      } catch (err) {
        if (list && item) {
          item.checked = prevChecked;
          recalcAndSortList(list);
          syncListCardDom(list.id);
        }
        ctx.showStatus(err.message, true);
      }
    },
    'edit-list-item': (_ctx, el) => {
      const { list, item } = findListAndItem(el.dataset.id, el.dataset.listId);
      if (!item) return;
      const dialog = document.getElementById('dialog-edit-item');
      if (!dialog) return;
      document.getElementById('edit-item-id').value = item.id || '';
      const listIdEl = document.getElementById('edit-item-list-id');
      if (listIdEl) listIdEl.value = list?.id || el.dataset.listId || item.list_id || '';
      document.getElementById('edit-item-name').value = item.name || '';
      document.getElementById('edit-item-price').value = item.price !== undefined ? item.price : 0;
      document.getElementById('edit-item-qty').value = item.quantity || '1';
      const mValEl = document.getElementById('edit-item-measure-value');
      const mUnitEl = document.getElementById('edit-item-measure-unit');
      if (mValEl) {
        const rawV = item.measure_value ?? item.product_measure_value;
        mValEl.value = rawV !== null && rawV !== undefined && rawV !== '' ? rawV : '';
      }
      if (mUnitEl) {
        mUnitEl.value = item.measure_unit || item.product_measure_unit || '';
      }
      const catEl = document.getElementById('edit-item-category');
      if (catEl) catEl.value = item.category || '';
      const pidEl = document.getElementById('edit-item-product-id');
      const wrapEl = document.getElementById('edit-item-linked-wrap');
      const nameEl = document.getElementById('edit-item-linked-name');
      if (pidEl) pidEl.value = item.product_id || '';
      if (wrapEl && nameEl) {
        if (item.product_id) {
          nameEl.textContent = item.product_name || item.name || `#${item.product_id}`;
          wrapEl.hidden = false;
        } else {
          wrapEl.hidden = true;
        }
      }
      dialog.showModal();
    },
    'delete-list-item': async (ctx, el) => {
      const itemId = Number(el.dataset.id);
      const res = await api(`/api/list-items/${itemId}`, { method: 'DELETE' });
      const { list } = findListAndItem(itemId, el.dataset.listId || res.listId);
      if (list) {
        list.items = (list.items || []).filter(i => Number(i.id) !== itemId);
        recalcAndSortList(list, res.listTotals);
        syncListCardDom(list.id);
      }
      ctx.showStatus('Ítem eliminado.');
    },
    'close-edit-item-dialog': () => {
      const dialog = document.getElementById('dialog-edit-item');
      if (dialog && typeof dialog.close === 'function') {
        try { dialog.close(); } catch (_) {}
      }
    }
  },
  forms: {
    'form-new-list': async (ctx, data, form) => {
      const name = String(data.name || '').trim();
      if (!name) {
        ctx.showStatus('Ingresa un nombre para la lista.', true);
        return;
      }
      const submitBtn = form?.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await api('/api/lists', { method: 'POST', body: { name } });
        const newList = res.list || { id: res.id, name, items: [], totalPrice: 0, checkedPrice: 0 };
        cachedLists.push(newList);

        document.getElementById('lists-empty-state')?.remove();
        const grid = document.getElementById('lists-grid');
        if (grid) {
          const section = document.createElement('section');
          section.className = 'card';
          section.dataset.listCard = String(newList.id);
          section.innerHTML = renderListCardInner(newList);
          grid.appendChild(section);
          section.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          section.querySelector('input[name="name"]')?.focus();
        }
        renderProductsGrid();
        form?.reset();
        ctx.showStatus(`Lista "${newList.name}" creada.`);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    },
    'form-add-list-item': async (ctx, data, form) => {
      const listId = Number(form?.dataset?.listId);
      const name = String(data.name || '').trim();
      if (!listId || !name) {
        ctx.showStatus('Ingresa el nombre del ítem.', true);
        return;
      }
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const parsedMeasureVal = String(data.measure_value ?? '').trim() !== '' ? Number(data.measure_value) : null;
        const measureValue = Number.isFinite(parsedMeasureVal) && parsedMeasureVal > 0 ? parsedMeasureVal : null;
        const measureUnit = measureValue ? String(data.measure_unit || 'g').trim() : '';

        const res = await api(`/api/lists/${listId}/items`, {
          method: 'POST',
          body: {
            name,
            price: data.price,
            quantity: data.quantity,
            measure_value: measureValue,
            measure_unit: measureUnit,
            ...(data.product_id ? { product_id: Number(data.product_id), category: data.category || '' } : {})
          }
        });
        const list = cachedLists.find(l => Number(l.id) === listId);
        if (list && res.item) {
          list.items.push(res.item);
          recalcAndSortList(list, res.listTotals);
          syncListCardDom(listId, { focusInput: true });
        } else {
          await ctx.refresh();
        }
        ctx.showStatus(
          data.product_id ? `"${name}" agregado y vinculado al catálogo.` : `"${name}" agregado a la lista.`
        );
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    },
    'form-edit-list-item': async (ctx, data, form) => {
      const id = Number(data.id);
      if (!id) return;
      const dialog = document.getElementById('dialog-edit-item');
      const submitBtn = form?.querySelector('button[type="submit"]') || document.getElementById('btn-save-edit-item');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const cleanName = String(data.name || '').trim();
        const cleanPrice = Number(data.price || 0);
        const cleanQty = String(data.quantity ?? '1').trim() || '1';
        const cleanMeasureVal = String(data.measure_value || '').trim() !== '' ? Number(data.measure_value) : null;
        const cleanMeasureUnit = cleanMeasureVal ? String(data.measure_unit || '').trim() : '';
        const cleanCategory = String(data.category || '').trim();
        const cleanProductId = data.product_id ? Number(data.product_id) : null;

        const res = await api(`/api/list-items/${id}`, {
          method: 'PUT',
          body: {
            name: cleanName,
            price: cleanPrice,
            quantity: cleanQty,
            measure_value: cleanMeasureVal,
            measure_unit: cleanMeasureUnit,
            category: cleanCategory,
            product_id: cleanProductId
          }
        });
        if (dialog && typeof dialog.close === 'function') {
          try { dialog.close(); } catch (_) {}
        }
        const listIdHint = res.item?.list_id ?? data.list_id;
        const { list, item } = findListAndItem(id, listIdHint);
        if (list) {
          const idx = list.items.findIndex(i => Number(i.id) === id);
          if (idx > -1) {
            list.items[idx] = res.item || {
              ...item,
              name: cleanName,
              price: cleanPrice,
              quantity: cleanQty,
              measure_value: cleanMeasureVal,
              measure_unit: cleanMeasureUnit,
              category: cleanCategory,
              product_id: cleanProductId
            };
          } else if (res.item) {
            list.items.push(res.item);
          }
          recalcAndSortList(list, res.listTotals);
          syncListCardDom(list.id);
        } else {
          const listsRes = await api('/api/lists');
          cachedLists = (listsRes.lists || []).map(l => {
            const copy = { ...l, items: [...(l.items || [])] };
            recalcAndSortList(copy);
            return copy;
          });
          syncAllListsQuickSelects();
        }
        ctx.showStatus('Ítem actualizado.');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    },
    'form-product': async (ctx, data) => {
      const submitBtn = document.getElementById('btn-save-product');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const mainFileInput = document.getElementById('prod-image-file');
        const extraFilesInput = document.getElementById('prod-extra-files');

        let imageUrl = data.existing_image_url || '';
        if (mainFileInput?.files?.length) {
          imageUrl = await fileToUploadedUrl(mainFileInput, { profile: 'product' });
        }

        let extraImages = [];
        try {
          extraImages = JSON.parse(data.existing_extra_images || '[]');
        } catch {
          extraImages = [];
        }
        if (extraFilesInput?.files?.length) {
          const uploadedExtra = await filesToUploadedMedia(extraFilesInput, { profile: 'product' });
          extraImages = [...extraImages, ...uploadedExtra.map(m => m.url)];
        }

        const rawMeasureVal = String(data.measure_value || '').trim();
        const measureValue = rawMeasureVal !== '' ? Number(rawMeasureVal) : null;
        const payload = {
          name: String(data.name || '').trim(),
          description: String(data.description || '').trim(),
          price: Number(data.price || 0),
          quantity: String(data.quantity || '1').trim() || '1',
          measure_value: measureValue,
          measure_unit: measureValue ? String(data.measure_unit || '').trim() : '',
          is_pack: Boolean(document.getElementById('prod-is-pack')?.checked),
          category: String(data.category || 'General').trim() || 'General',
          barcode: String(data.barcode || '').trim(),
          store_location: String(data.store_location || '').trim(),
          image_url: imageUrl,
          extra_images: extraImages,
          visibility: data.visibility === 'public' ? 'public' : 'private',
          ocr_raw_text: String(data.ocr_raw_text || '').trim()
        };

        const convertItemId = Number(data.convert_item_id);
        const id = Number(data.id);
        if (convertItemId) {
          const res = await api(`/api/list-items/${convertItemId}/convert-to-product`, {
            method: 'POST',
            body: payload
          });
          if (res.product) {
            cachedProducts.unshift(res.product);
          }
          const { list } = findListAndItem(convertItemId, res.item?.list_id);
          if (list && res.item) {
            const idx = list.items.findIndex(i => Number(i.id) === convertItemId);
            if (idx > -1) list.items[idx] = res.item;
            recalcAndSortList(list, res.listTotals);
            syncListCardDom(list.id);
          }
          ctx.showStatus(`"${payload.name}" exportado a Productos y vinculado en la lista.`);
        } else if (id) {
          const res = await api(`/api/products/${id}`, { method: 'PUT', body: payload });
          if (res.product) {
            const idx = cachedProducts.findIndex(p => Number(p.id) === id);
            if (idx > -1) cachedProducts[idx] = res.product;
          }
          ctx.showStatus(`Producto "${payload.name}" actualizado.`);
        } else {
          const res = await api('/api/products', { method: 'POST', body: payload });
          if (res.product) {
            cachedProducts.unshift(res.product);
          }
          ctx.showStatus(`Producto "${payload.name}" guardado.`);
        }

        globalEcoState.loaded = false;
        const dialog = document.getElementById('dialog-product');
        if (dialog?.open) dialog.close();
        refreshCategoryFilterOptions();
        renderProductsGrid();
        syncAllListsQuickSelects();
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    }
  }
};

export default listsFeature;
