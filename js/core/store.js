/* ════════════════════════════════════════════════════════════════════
   STORE — single source of truth + tiny event bus
   ════════════════════════════════════════════════════════════════════ */
import { ROLES, LIVE_COLLECTIONS } from '../config.js';

export const state = {
  mode: 'firebase',            // 'firebase' | 'demo'
  user: null,
  role: 'viewer',
  perms: Object.assign({}, ROLES.viewer.perms),
  settings: null,
  access: null,
  data: Object.fromEntries(LIVE_COLLECTIONS.map(c => [c, []])),
  logs: {},                    // lazily loaded log collections
  loaded: {},                  // col → true once first snapshot arrived
  online: navigator.onLine,
  pendingWrites: 0,
  filters: {},
  route: { name: 'dashboard', params: {} }
};
window.__LS18__ = state;

const subs = new Map();
export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt)?.delete(fn);
}
export function emit(evt, payload) {
  (subs.get(evt) || []).forEach(fn => { try { fn(payload); } catch (e) { console.error('[bus]', evt, e); } });
  (subs.get('*') || []).forEach(fn => { try { fn(evt, payload); } catch (e) { console.error(e); } });
}

export function setRole(role) {
  role = ROLES[role] ? role : 'viewer';
  state.role = role;
  state.perms = Object.assign({}, ROLES[role].perms);
}
export const can = p => !!state.perms[p];
export const me = () => state.user?.email || 'system';

/* Fast id lookups, rebuilt lazily whenever a collection changes */
const _idx = {};
on('data', col => { delete _idx[col]; });
export function byId(col, id) {
  if (!id) return null;
  if (!_idx[col]) { _idx[col] = new Map(); (state.data[col] || []).forEach(d => _idx[col].set(d.id, d)); }
  return _idx[col].get(id) || null;
}
export function invalidate(col) { delete _idx[col]; }

/* Per-page filter memory */
export function filters(page, defaults = {}) {
  if (!state.filters[page]) state.filters[page] = Object.assign({}, defaults);
  return state.filters[page];
}
