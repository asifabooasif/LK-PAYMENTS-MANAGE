/* ════════════════════════════════════════════════════════════════════
   UI KIT — toasts, modals, dialogs, drawers, menus, form fields,
   tables, badges, count-up animations, action delegation.
   ════════════════════════════════════════════════════════════════════ */
import { html, raw, esc, money, num, Raw, debounce } from './utils.js';
import { icon } from './icons.js';
import { CHEQUE_STATUS } from '../config.js';
import { state, emit, on } from './store.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const str = v => v instanceof Raw ? v.s : (v == null ? '' : String(v));

/* ════════════ ACTION DELEGATION ════════════
   <button data-act="cheque-open" data-id="x"> → ACTIONS['cheque-open'](id, el, ev) */
const ACTIONS = {};
export function actions(map) { Object.assign(ACTIONS, map); }
ACTIONS['close-modal'] = () => topModal()?.close();
export function runAction(name, id, el, ev) {
  const fn = ACTIONS[name];
  if (!fn) { console.warn('No action', name); return; }
  try { const r = fn(id, el, ev); if (r?.catch) r.catch(e => { console.error(e); toast(e.message || String(e), 'error'); }); }
  catch (e) { console.error(e); toast(e.message || String(e), 'error'); }
}
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  if (el.tagName === 'A' && el.getAttribute('href')?.startsWith('#/')) return;
  if (!(el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio'))) ev.preventDefault();
  if (el.dataset.stop !== undefined) ev.stopPropagation();
  closeMenus();
  runAction(el.dataset.act, el.dataset.id, el, ev);
});
document.addEventListener('change', ev => {
  const sp = ev.target.closest('.sig-pick label'); if (sp) sp.classList.toggle('on', ev.target.checked);
  const el = ev.target.closest('[data-change]');
  if (el) runAction(el.dataset.change, el.value, el, ev);
});
const _inputDebounced = debounce((name, val, el, ev) => runAction(name, val, el, ev), 220);
document.addEventListener('input', ev => {
  const el = ev.target.closest('[data-input]');
  if (el) _inputDebounced(el.dataset.input, el.value, el, ev);
});

/* ════════════ TOASTS ════════════ */
const TOAST_ICON = { success: 'checkCircle', error: 'xCircle', warn: 'alert', info: 'info' };
export function toast(msg, type = 'info', ms = 3400) {
  const wrap = $('#toasts'); if (!wrap) return;
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = str(html`<span class="t-ic">${icon(TOAST_ICON[type] || 'info', 18)}</span><span class="t-msg">${msg}</span><span class="t-bar" style="animation-duration:${ms}ms"></span>`);
  t.onclick = () => dismiss();
  wrap.appendChild(t);
  const dismiss = () => { t.classList.add('out'); setTimeout(() => t.remove(), 300); };
  setTimeout(dismiss, ms);
}
on('toast', p => toast(p.msg, p.type, p.ms));

/* ════════════ MODALS (stackable) ════════════ */
const stack = [];
export function modal({ title, sub, body, footer, size = 'md', icon: ic, onClose, cls = '' }) {
  const root = $('#modals');
  const el = document.createElement('div');
  el.className = 'modal-layer';
  el.innerHTML = `<div class="modal-backdrop"></div>
    <div class="modal ${size} ${cls}" role="dialog" aria-modal="true">
      <div class="modal-head">
        ${ic ? `<div class="modal-ic">${str(icon(ic, 20))}</div>` : ''}
        <div class="modal-titles"><h3>${esc(title || '')}</h3>${sub ? `<div class="modal-sub">${str(sub)}</div>` : ''}</div>
        <button class="icon-btn" data-close aria-label="Close">${str(icon('x', 18))}</button>
      </div>
      <div class="modal-body">${str(body)}</div>
      ${footer ? `<div class="modal-foot">${str(footer)}</div>` : ''}
    </div>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('open'));
  const api = {
    el, $: s => el.querySelector(s), $$: s => Array.from(el.querySelectorAll(s)),
    close(result) {
      if (api.closed) return; api.closed = true;
      el.classList.remove('open'); el.classList.add('closing');
      const i = stack.indexOf(api); if (i > -1) stack.splice(i, 1);
      setTimeout(() => el.remove(), 220);
      onClose && onClose(result);
    },
    setBody(b) { el.querySelector('.modal-body').innerHTML = str(b); afterRender(el); },
    setFooter(f) { const ft = el.querySelector('.modal-foot'); if (ft) ft.innerHTML = str(f); }
  };
  el.querySelector('.modal-backdrop').onclick = () => { if (!el.querySelector('.modal').dataset.lock) api.close(); };
  el.querySelectorAll('[data-close]').forEach(b => b.onclick = () => api.close());
  el.addEventListener('click', e => { if (e.target.closest('[data-close-modal]')) api.close(); });
  stack.push(api);
  afterRender(el);
  setTimeout(() => { const f = el.querySelector('[autofocus], .modal-body input:not([type=hidden]):not([readonly]), .modal-body select'); f && f.focus({ preventScroll: true }); }, 60);
  return api;
}
export const topModal = () => stack[stack.length - 1];
export function closeAllModals() { [...stack].forEach(m => m.close()); }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if ($('.menu-pop')) return closeMenus();
    if (stack.length) { e.preventDefault(); topModal().close(); }
    else if ($('.drawer.open')) closeDrawer();
  }
});

export function confirmDialog({ title = 'Are you sure?', message = '', ok = 'Confirm', tone = 'primary', icon: ic = 'alert' } = {}) {
  return new Promise(res => {
    let done = false;
    const m = modal({
      title, icon: ic, size: 'sm', body: html`<p class="dlg-msg">${message}</p>`,
      footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn ${tone}" data-ok>${ok}</button>`,
      onClose: () => { if (!done) res(false); }
    });
    m.$('[data-ok]').onclick = () => { done = true; res(true); m.close(); };
    setTimeout(() => m.$('[data-ok]').focus(), 80);
  });
}
export function promptDialog({ title, label = '', value = '', placeholder = '', type = 'text', ok = 'Save', required = false, textarea = false } = {}) {
  return new Promise(res => {
    let done = false;
    const m = modal({
      title, size: 'sm',
      body: html`<label class="field"><span>${label}</span>${textarea
        ? html`<textarea id="dlgIn" rows="3" placeholder="${placeholder}">${value}</textarea>`
        : html`<input id="dlgIn" type="${type}" value="${value}" placeholder="${placeholder}">`}</label>`,
      footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" data-ok>${ok}</button>`,
      onClose: () => { if (!done) res(null); }
    });
    const go = () => { const v = m.$('#dlgIn').value.trim(); if (required && !v) { m.$('#dlgIn').classList.add('invalid'); return; } done = true; res(v); m.close(); };
    m.$('[data-ok]').onclick = go;
    m.$('#dlgIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !textarea) go(); });
  });
}
export function choiceDialog({ title, message, options, size = 'md', extra = '' }) {
  return new Promise(res => {
    let done = false;
    const m = modal({
      title, size,
      body: html`${message ? html`<p class="dlg-msg">${message}</p>` : ''}<div class="choice-grid">${options.map(o => html`
        <button class="choice ${o.tone || ''}" data-v="${o.value}">
          <span class="choice-ic">${icon(o.icon || 'dot', 20)}</span>
          <span class="choice-t">${o.label}</span>
          ${o.desc ? html`<span class="choice-d">${o.desc}</span>` : ''}
        </button>`)}</div>${raw(str(extra))}`,
      footer: html`<button class="btn ghost" data-close-modal>Close</button>`,
      onClose: () => { if (!done) res(null); }
    });
    m.$$('[data-v]').forEach(b => b.onclick = () => {
      done = true;
      const extraVals = {}; m.$$('[data-extra]').forEach(i => extraVals[i.dataset.extra] = i.type === 'checkbox' ? i.checked : i.value);
      res({ value: b.dataset.v, extra: extraVals }); m.close();
    });
  });
}

/* ════════════ DRAWER (side sheet) ════════════ */
export function drawer({ title, sub, body, footer, width = 520 }) {
  let d = $('#drawer');
  d.style.setProperty('--dw', width + 'px');
  d.innerHTML = `<div class="drawer-head"><div><h3>${esc(title)}</h3>${sub ? `<div class="modal-sub">${str(sub)}</div>` : ''}</div>
    <button class="icon-btn" data-drawer-close>${str(icon('x', 18))}</button></div>
    <div class="drawer-body">${str(body)}</div>${footer ? `<div class="drawer-foot">${str(footer)}</div>` : ''}`;
  d.classList.add('open'); $('#drawerScrim').classList.add('open');
  d.querySelector('[data-drawer-close]').onclick = closeDrawer;
  afterRender(d);
  return d;
}
export function closeDrawer() { $('#drawer')?.classList.remove('open'); $('#drawerScrim')?.classList.remove('open'); }
document.addEventListener('click', e => { if (e.target.id === 'drawerScrim') closeDrawer(); });

/* ════════════ POPOVER MENU ════════════ */
export function closeMenus() { $$('.menu-pop').forEach(m => m.remove()); }
export function popMenu(anchor, items) {
  closeMenus();
  const m = document.createElement('div');
  m.className = 'menu-pop';
  m.innerHTML = items.filter(Boolean).map(it => it === '-' ? '<div class="menu-sep"></div>' :
    `<button class="menu-item ${it.tone || ''}" ${it.act ? `data-act="${it.act}" data-id="${esc(it.id || '')}"` : ''} ${it.disabled ? 'disabled' : ''}>${str(icon(it.icon || 'dot', 16))}<span>${esc(it.label)}</span></button>`).join('');
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let left = r.right - mw, top = r.bottom + 6;
  if (left < 8) left = 8;
  if (top + mh > innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  m.style.left = left + 'px'; m.style.top = top + 'px';
  items.forEach((it, i) => { if (it && it.onClick) m.children[i].onclick = () => { closeMenus(); it.onClick(); }; });
  setTimeout(() => document.addEventListener('click', closeMenus, { once: true }), 0);
}

/* ════════════ FORM FIELDS ════════════ */
export function field({ label, name, value = '', type = 'text', placeholder = '', required, hint, attrs = '', prefix, cls = '', step, min, max, list, readonly, id }) {
  const v = value === null || value === undefined ? '' : value;
  return html`<label class="field ${cls}"><span>${label}${required ? html`<i class="req">*</i>` : ''}</span>
    <div class="input-wrap ${prefix ? 'has-prefix' : ''}">${prefix ? html`<em class="prefix">${prefix}</em>` : ''}
    <input name="${name}" id="${id || 'f_' + name}" type="${type}" value="${v}" placeholder="${placeholder}" ${raw(step ? `step="${step}"` : '')} ${raw(min !== undefined ? `min="${min}"` : '')} ${raw(max !== undefined ? `max="${max}"` : '')} ${raw(list ? `list="${list}"` : '')} ${raw(readonly ? 'readonly' : '')} ${raw(required ? 'required' : '')} ${raw(attrs)}></div>
    ${hint ? html`<small class="hint">${hint}</small>` : ''}</label>`;
}
export function selectField({ label, name, options, value, required, hint, attrs = '', cls = '', placeholder, id }) {
  return html`<label class="field ${cls}"><span>${label}${required ? html`<i class="req">*</i>` : ''}</span>
    <select name="${name}" id="${id || 'f_' + name}" ${raw(attrs)}>${placeholder ? html`<option value="">${placeholder}</option>` : ''}${options.map(o => {
      const ov = typeof o === 'object' ? o.value : o, ol = typeof o === 'object' ? o.label : o;
      return html`<option value="${ov}" ${raw(String(ov) === String(value ?? '') ? 'selected' : '')} ${raw(o.disabled ? 'disabled' : '')}>${ol}</option>`;
    })}</select>${hint ? html`<small class="hint">${hint}</small>` : ''}</label>`;
}
export function textareaField({ label, name, value = '', placeholder = '', rows = 3, cls = '' }) {
  return html`<label class="field ${cls}"><span>${label}</span><textarea name="${name}" id="f_${name}" rows="${rows}" placeholder="${placeholder}">${value || ''}</textarea></label>`;
}
export function toggleField({ label, name, checked, hint }) {
  return html`<label class="toggle"><input type="checkbox" name="${name}" id="f_${name}" ${raw(checked ? 'checked' : '')}><span class="tg"></span><span class="tg-l">${label}${hint ? html`<small>${hint}</small>` : ''}</span></label>`;
}
export function segmented(name, options, value, act) {
  return html`<div class="seg" role="tablist">${options.map(o => html`<button class="seg-b ${String(o.value) === String(value) ? 'on' : ''}" data-act="${act}" data-id="${o.value}" type="button">${o.icon ? icon(o.icon, 15) : ''}${o.label}</button>`)}</div>`;
}
export function readForm(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach(el => {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.type === 'number' ? (el.value === '' ? '' : num(el.value)) : el.value.trim();
  });
  return out;
}
export function invalid(root, name, msg) {
  const el = root.querySelector(`[name="${name}"]`);
  if (el) { el.classList.add('invalid'); el.focus(); el.addEventListener('input', () => el.classList.remove('invalid'), { once: true }); }
  if (msg) toast(msg, 'error');
  return false;
}

/* ════════════ DISPLAY BITS ════════════ */
export function badge(text, tone = 'gray', ic) { return html`<span class="badge ${tone}">${ic ? icon(ic, 13) : ''}${text}</span>`; }
export function statusBadge(status) {
  const m = CHEQUE_STATUS[status] || { label: status, tone: 'gray' };
  return html`<span class="badge ${m.tone} st-${status}"><i class="dotx"></i>${m.label}</span>`;
}
export function empty(text, ic = 'inbox', action) {
  return html`<div class="empty"><div class="empty-ic">${icon(ic, 30)}</div><div class="empty-t">${text}</div>${action || ''}</div>`;
}
export function amountCell(v, tone) {
  return html`<span class="amt ${tone || (num(v) < 0 ? 'neg' : '')}">${money(v)}</span>`;
}
export function kpi({ label, value, sub, icon: ic, tone = '', isMoney = true, spark, delta, act, id }) {
  return html`<div class="kpi ${tone} ${act ? 'clickable' : ''}" ${raw(act ? `data-act="${act}" data-id="${esc(id || '')}"` : '')}>
    <div class="kpi-top"><span class="kpi-ic">${icon(ic || 'dot', 18)}</span><span class="kpi-l">${label}</span></div>
    <div class="kpi-v" ${raw(isMoney ? `data-count="${num(value)}" data-money="1" data-dec="0"` : `data-count="${num(value)}"`)} title="${isMoney ? money(value) : value}">${isMoney ? money(value, { decimals: 0 }) : value}</div>
    ${sub ? html`<div class="kpi-s">${sub}</div>` : ''}${delta || ''}${spark || ''}</div>`;
}
export function avatar(name, color, size = 32) {
  const ini = String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return html`<span class="avatar" style="--av:${color || 'var(--accent)'};width:${size}px;height:${size}px;font-size:${Math.round(size * .38)}px">${ini}</span>`;
}
export function pageHead({ title, sub, icon: ic, actions: acts }) {
  return html`<div class="page-head"><div class="ph-l">${ic ? html`<div class="ph-ic">${icon(ic, 22)}</div>` : ''}<div><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ''}</div></div><div class="ph-actions">${acts || ''}</div></div>`;
}
export function card({ title, icon: ic, actions: acts, body, cls = '', pad = true, sub }) {
  return html`<section class="card ${cls}">${title ? html`<header class="card-head"><div class="ch-t">${ic ? icon(ic, 17) : ''}<h3>${title}</h3>${sub ? html`<span class="ch-sub">${sub}</span>` : ''}</div><div class="ch-a">${acts || ''}</div></header>` : ''}<div class="${pad ? 'card-body' : 'card-flush'}">${body}</div></section>`;
}
export function btn(label, { act, id, tone = '', ic, size = '', attrs = '', title } = {}) {
  return html`<button class="btn ${tone} ${size} ${label ? '' : 'only'}" ${raw(act ? `data-act="${act}"` : '')} ${raw(id !== undefined ? `data-id="${esc(id)}"` : '')} ${raw(title ? `title="${esc(title)}"` : '')} ${raw(attrs)}>${ic ? icon(ic, size === 'xs' ? 14 : 16) : ''}${label ? html`<span>${label}</span>` : ''}</button>`;
}
export function tabs(items, active, act) {
  return html`<div class="tabs">${items.map(t => html`<button class="tab ${t.value === active ? 'on' : ''}" data-act="${act}" data-id="${t.value}">${t.icon ? icon(t.icon, 15) : ''}${t.label}${t.count !== undefined ? html`<em>${t.count}</em>` : ''}</button>`)}<span class="tab-ink"></span></div>`;
}

/* ════════════ DATA TABLE ════════════
   columns: [{key,label,align,render(row),sort(row)|false,cls,width}]  */
export function table({ id, columns, rows, empty: emptyMsg = 'Nothing here yet', rowAct, rowCls, limit = 60, foot, selectable }) {
  const st = state.filters['tbl:' + id] || (state.filters['tbl:' + id] = { sort: null, dir: 1, limit });
  let list = rows;
  if (st.sort) {
    const col = columns.find(c => c.key === st.sort);
    if (col) {
      const f = col.sort || (r => r[col.key]);
      list = rows.slice().sort((a, b) => { const x = f(a), y = f(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })) * st.dir; });
    }
  }
  const shown = list.slice(0, st.limit);
  if (!rows.length) return empty(emptyMsg);
  const selSet = state.filters['sel:' + id] || new Set();
  return html`<div class="table-wrap"><table class="dt" data-table="${id}">
    <thead><tr>${selectable ? html`<th class="ck"><input type="checkbox" data-act="tbl-selall" data-id="${id}" ${raw(selSet.size && selSet.size === rows.length ? 'checked' : '')}></th>` : ''}${columns.map(c => html`<th class="${c.align === 'right' ? 'num' : ''} ${c.cls || ''} ${c.sort === false ? '' : 'sortable'} ${st.sort === c.key ? 'sorted' : ''}" ${raw(c.width ? `style="width:${c.width}"` : '')} ${raw(c.sort === false ? '' : `data-act="tbl-sort" data-id="${id}|${c.key}"`)}>${c.label}${st.sort === c.key ? icon(st.dir > 0 ? 'arrowUp' : 'arrowDown', 12) : ''}</th>`)}</tr></thead>
    <tbody>${shown.map((r, i) => html`<tr class="${rowCls ? rowCls(r) : ''} ${rowAct ? 'clickable' : ''}" style="--i:${Math.min(i, 20)}" ${raw(rowAct ? `data-act="${rowAct}" data-id="${esc(r.id)}"` : '')}>${selectable ? html`<td class="ck" data-stop><input type="checkbox" data-act="tbl-sel" data-stop data-id="${id}|${r.id}" ${raw(selSet.has(r.id) ? 'checked' : '')}></td>` : ''}${columns.map(c => html`<td class="${c.align === 'right' ? 'num' : ''} ${c.cls || ''}" data-label="${typeof c.label === 'string' ? c.label : ''}">${c.render ? c.render(r) : (r[c.key] ?? '—')}</td>`)}</tr>`)}</tbody>
    ${foot ? html`<tfoot>${foot}</tfoot>` : ''}</table></div>
    ${list.length > shown.length ? html`<div class="more-row"><button class="btn ghost sm" data-act="tbl-more" data-id="${id}">Show ${Math.min(100, list.length - shown.length)} more · ${list.length - shown.length} hidden</button></div>` : ''}`;
}
export function selection(id) { return state.filters['sel:' + id] || (state.filters['sel:' + id] = new Set()); }
actions({
  'tbl-sort': p => { const [id, key] = p.split('|'); const st = state.filters['tbl:' + id]; if (st.sort === key) st.dir *= -1; else { st.sort = key; st.dir = 1; } emit('rerender'); },
  'tbl-more': id => { state.filters['tbl:' + id].limit += 100; emit('rerender'); },
  'tbl-sel': (p, el) => { const [id, rid] = p.split('|'); const s = selection(id); el.checked ? s.add(rid) : s.delete(rid); emit('selection', id); },
  'tbl-selall': (id, el) => { emit('selectall', { id, on: el.checked }); }
});

/* ════════════ ANIMATIONS ════════════ */
export function afterRender(root = document) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.querySelectorAll('[data-count]').forEach(el => {
    if (el.dataset.counted) return;
    el.dataset.counted = '1';
    const to = num(el.dataset.count), isM = el.dataset.money === '1', dec = el.dataset.dec !== undefined ? +el.dataset.dec : undefined;
    if (reduce || Math.abs(to) < 1) return;
    const dur = 900, t0 = performance.now();
    const fmt = v => isM ? money(v, dec !== undefined ? { decimals: dec } : {}) : Math.round(v).toLocaleString('en-LK');
    const step = t => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
      el.textContent = fmt(to * e);
      if (p < 1) requestAnimationFrame(step); else el.textContent = fmt(to);
    };
    requestAnimationFrame(step);
  });
}

/* ripple on buttons */
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('.btn, .nav-item, .choice, .kpi.clickable');
  if (!b || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = b.getBoundingClientRect();
  const s = document.createElement('span');
  s.className = 'ripple';
  const d = Math.max(r.width, r.height) * 2;
  s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.appendChild(s);
  setTimeout(() => s.remove(), 600);
});
