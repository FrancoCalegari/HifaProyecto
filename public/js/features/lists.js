import { api } from '../core/api.js';
import { escapeHtml, formatMoney } from '../core/utils.js';

/* ================= LISTAS (COMPRAS, PRECIOS, ITEMS) ================= */

let cachedLists = [];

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

function renderListCardInner(l) {
  const items = l.items || [];
  return `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
      <h3 style="margin:0;"><i class="fa-solid fa-list-ul"></i> ${escapeHtml(l.name)}</h3>
      <button type="button" class="btn btn-sm btn-danger" data-action="delete-list" data-id="${l.id}"><i class="fa-solid fa-trash-can"></i> Eliminar Lista</button>
    </div>
    <p class="text-muted">Total estimado: <strong>${formatMoney(l.totalPrice)}</strong> · Comprado: <strong class="text-ok">${formatMoney(l.checkedPrice)}</strong></p>

    <form id="form-add-list-item-${l.id}" class="form-add-list-item list-item-form-grid" data-list-id="${l.id}">
      <input type="text" name="name" placeholder="Producto / ítem *" aria-label="Nombre del ítem" required>
      <input type="number" name="price" step="0.01" min="0" placeholder="Precio" aria-label="Precio">
      <input type="text" name="quantity" value="1" placeholder="Cant." aria-label="Cantidad">
      <button type="submit" class="btn btn-primary" aria-label="Agregar ítem"><i class="fa-solid fa-plus"></i></button>
    </form>

    ${
      items.length === 0
        ? '<p class="text-muted">Lista vacía.</p>'
        : `<ul style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:0.45rem;">
            ${items
              .map(
                item => `<li class="stat-box" data-item-row="${item.id}" style="padding:0.6rem 0.8rem; display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
                  <label style="display:flex; align-items:center; gap:0.6rem; cursor:pointer; font-weight:400; flex:1; min-width:0;">
                    <input type="checkbox" data-action="toggle-list-item" data-id="${item.id}" data-list-id="${l.id}" ${item.checked ? 'checked' : ''}>
                    <span style="overflow-wrap:anywhere; ${item.checked ? 'text-decoration:line-through; opacity:0.6;' : ''}">
                      <strong>${escapeHtml(item.name)}</strong> (${escapeHtml(item.quantity)}) — ${formatMoney(item.price)}
                    </span>
                  </label>
                  <div style="display:flex; gap:0.35rem; align-items:center; flex-shrink:0;">
                    <button type="button" class="btn btn-sm" data-action="edit-list-item" data-id="${item.id}" data-list-id="${l.id}" aria-label="Editar ${escapeHtml(item.name)}">
                      <i class="fa-solid fa-pen-to-square"></i>
                    </button>
                    <button type="button" class="btn btn-sm btn-danger" data-action="delete-list-item" data-id="${item.id}" data-list-id="${l.id}" aria-label="Eliminar ${escapeHtml(item.name)}">
                      <i class="fa-solid fa-xmark"></i>
                    </button>
                  </div>
                </li>`
              )
              .join('')}
          </ul>`
    }
  `;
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

async function renderListsTab(container) {
  const { lists } = await api('/api/lists');
  cachedLists = (lists || []).map(l => {
    const copy = { ...l, items: [...(l.items || [])] };
    recalcAndSortList(copy);
    return copy;
  });

  container.innerHTML = `
    <section class="card">
      <h2><i class="fa-solid fa-cart-shopping"></i> Sistema de Listas Compartidas (Compras, Supermercado, etc.)</h2>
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

    <!-- Diálogo nativo: Editar Ítem de Lista -->
    <dialog id="dialog-edit-item" aria-labelledby="dialog-edit-item-title">
      <h2 id="dialog-edit-item-title"><i class="fa-solid fa-pen-to-square"></i> Editar Ítem de la Lista</h2>
      <p class="text-muted">Modifica el nombre, precio estimado o cantidad del producto.</p>
      <form id="form-edit-list-item">
        <input type="hidden" id="edit-item-id" name="id">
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
            <label for="edit-item-qty">Cantidad</label>
            <input type="text" id="edit-item-qty" name="quantity">
          </div>
        </div>
        <div style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
          <button type="button" class="btn" data-action="close-edit-item-dialog" id="btn-close-edit-item">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar Cambios</button>
        </div>
      </form>
    </dialog>
  `;

  document.getElementById('btn-close-edit-item')?.addEventListener('click', () => {
    document.getElementById('dialog-edit-item')?.close();
  });
}

export default {
  id: 'lists',
  render: renderListsTab,
  actions: {
    'delete-list': async (ctx, el) => {
      const id = Number(el.dataset.id);
      await api(`/api/lists/${id}`, { method: 'DELETE' });
      cachedLists = cachedLists.filter(l => Number(l.id) !== id);
      document.querySelector(`[data-list-card="${id}"]`)?.remove();
      renderEmptyListsNotice();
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
      const { item } = findListAndItem(el.dataset.id, el.dataset.listId);
      if (!item) return;
      const dialog = document.getElementById('dialog-edit-item');
      if (!dialog) return;
      document.getElementById('edit-item-id').value = item.id || '';
      document.getElementById('edit-item-name').value = item.name || '';
      document.getElementById('edit-item-price').value = item.price !== undefined ? item.price : 0;
      document.getElementById('edit-item-qty').value = item.quantity || '1';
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
        const res = await api(`/api/lists/${listId}/items`, {
          method: 'POST',
          body: {
            name,
            price: data.price,
            quantity: data.quantity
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
        ctx.showStatus(`"${name}" agregado a la lista.`);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    },
    'form-edit-list-item': async (ctx, data) => {
      const id = Number(data.id);
      const dialog = document.getElementById('dialog-edit-item');
      const res = await api(`/api/list-items/${id}`, {
        method: 'PUT',
        body: {
          name: data.name,
          price: Number(data.price || 0),
          quantity: data.quantity
        }
      });
      if (dialog && typeof dialog.close === 'function') {
        try { dialog.close(); } catch (_) {}
      }
      const { list } = findListAndItem(id, res.item?.list_id);
      if (list && res.item) {
        const idx = list.items.findIndex(i => Number(i.id) === id);
        if (idx > -1) list.items[idx] = res.item;
        recalcAndSortList(list, res.listTotals);
        syncListCardDom(list.id);
      } else {
        await ctx.refresh();
      }
      ctx.showStatus('Ítem actualizado.');
    }
  }
};
