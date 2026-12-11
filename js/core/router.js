/* ════════════════════════════════════════════════════════════════════
   ROUTER — hash routes (#/cheques?status=approved), page registry,
   smart re-render on live data changes (keeps scroll + focus).
   ════════════════════════════════════════════════════════════════════ */
import { state, emit, on } from './store.js';
import { afterRender, $, closeDrawer } from './ui.js';
import { html } from './utils.js';
import { icon } from './icons.js';

export const PAGES = {};      // id → { id, title, icon, group, render, mount, perm, nav, badge, order }
export function page(def) { PAGES[def.id] = Object.assign({ nav: true, order: 50 }, def); }

export function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name, qs] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: name || 'dashboard', params };
}
export function go(name, params) {
  const qs = params && Object.keys(params).length ? '?' + new URLSearchParams(params).toString() : '';
  const target = '#/' + name + qs;
  if (location.hash === target) render(true); else location.hash = target;
}
export function setParams(params, replace = true) {
  const r = parseHash();
  const merged = Object.assign({}, r.params, params);
  Object.keys(merged).forEach(k => (merged[k] === '' || merged[k] == null) && delete merged[k]);
  const qs = Object.keys(merged).length ? '?' + new URLSearchParams(merged).toString() : '';
  const url = '#/' + r.name + qs;
  if (replace) { history.replaceState(null, '', url); render(); } else location.hash = url;
}

let lastName = '';
let pending = false;
export function render(force) {
  const view = $('#view');
  if (!view || !state.user) return;
  const { name, params } = parseHash();
  const pg = PAGES[name] || PAGES.dashboard;
  if (pg.perm && !state.perms[pg.perm]) { view.innerHTML = String(html`<div class="denied">${icon('lock', 40)}<h2>No access</h2><p>Your role (${state.role}) cannot open this page.</p></div>`); return; }
  state.route = { name: pg.id, params };
  const changed = lastName !== pg.id;
  // preserve focus + caret + scroll for live re-renders
  const ae = document.activeElement;
  const focusId = !changed && ae && view.contains(ae) && ae.id ? ae.id : null;
  const sel = focusId && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;
  const scroller = $('#main');
  const scroll = changed ? 0 : scroller.scrollTop;
  let out;
  try { out = pg.render(params); }
  catch (e) {
    console.error(e);
    out = html`<div class="denied">${icon('alert', 40)}<h2>Something went wrong on this page</h2><p class="mono">${e.message}</p><button class="btn" data-act="go" data-id="dashboard">Back to dashboard</button></div>`;
  }
  view.innerHTML = String(out);
  if (changed) { view.classList.remove('page-enter'); void view.offsetWidth; view.classList.add('page-enter'); closeDrawer(); }
  try { pg.mount && pg.mount(view, params); } catch (e) { console.error(e); }
  afterRender(view);
  if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* */ } } }
  scroller.scrollTop = scroll;
  if (changed) { lastName = pg.id; emit('route', pg.id); }
  document.title = (pg.title || 'Lanka Shoe') + ' · Lanka Shoe';
}

/* Debounced re-render on data change; don't yank the page while the user types */
export function scheduleRender() {
  if (pending) return;
  pending = true;
  setTimeout(() => {
    pending = false;
    const ae = document.activeElement;
    const typing = ae && $('#view')?.contains(ae) && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && !['checkbox', 'radio', 'search'].includes(ae.type) && !ae.dataset.input));
    if (typing) { ae.addEventListener('blur', () => scheduleRender(), { once: true }); return; }
    render();
  }, 140);
}
on('data', scheduleRender);
on('settings', scheduleRender);
on('logs', scheduleRender);
on('rerender', () => render());
window.addEventListener('hashchange', () => render());
