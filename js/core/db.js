/* ════════════════════════════════════════════════════════════════════
   DB — realtime sync, writes, audit/activity/trash, settings, access.
   Every write is optimistic: UI updates instantly, Firestore persists
   in the background (queued offline, retried automatically).
   ════════════════════════════════════════════════════════════════════ */
import { CONFIG, LIVE_COLLECTIONS, LOG_COLLECTIONS } from '../config.js';
import { state, emit, invalidate, me } from './store.js';
import { arr, clone, nowISO, lsGet, lsSet } from './utils.js';
import {
  makeActivityLog, makeAuditEntry, makeTrashEntry, makeLoginHistoryEntry,
  defaultSettings, recordLabel, makeNumberSequence
} from './models.js';

let A = null;                       // active adapter
const unsubs = [];
export const adapter = () => A;
export function setAdapter(a) { A = a; state.mode = a.kind; }

/* ── pending-write tracking for the sync pill ── */
function track(p) {
  state.pendingWrites++; emit('sync', 'saving');
  return Promise.resolve(p)
    .then(r => { state.pendingWrites--; emit('sync', state.pendingWrites ? 'saving' : 'saved'); return r; })
    .catch(e => {
      state.pendingWrites--; emit('sync', 'error');
      console.error('[write]', e);
      emit('toast', { msg: 'Save failed: ' + (e.code || e.message), type: 'error' });
      throw e;
    });
}

/* ════════════ LIVE SYNC ════════════ */
export function startLive() {
  stopLive();
  LIVE_COLLECTIONS.forEach(col => {
    unsubs.push(A.listen(col, (items, meta) => {
      state.data[col] = items;
      state.loaded[col] = true;
      invalidate(col);
      emit('data', col);
      if (meta?.fromCache === false) emit('sync', state.pendingWrites ? 'saving' : 'live');
    }, err => {
      console.warn('[listen]', col, err);
      state.loaded[col] = true;
      emit('data', col);
      emit('sync', 'error');
    }));
  });
}
export function stopLive() { while (unsubs.length) { try { unsubs.pop()(); } catch { /* */ } } }
export const allLoaded = () => LIVE_COLLECTIONS.every(c => state.loaded[c]);

/* ════════════ LOCAL MIRROR ════════════ */
function localUpsert(col, doc) {
  const list = state.data[col] || (state.data[col] = []);
  const i = list.findIndex(d => d.id === doc.id);
  if (i === -1) list.push(doc); else list[i] = doc;
  invalidate(col);
}
function localRemove(col, id) {
  state.data[col] = (state.data[col] || []).filter(d => d.id !== id);
  invalidate(col);
}

/* ════════════ AUDIT ════════════ */
const SKIP_DIFF = new Set(['updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'leaves', 'amountWords']);
function diff(before, after) {
  const out = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  keys.forEach(k => {
    if (SKIP_DIFF.has(k)) return;
    const b = before?.[k], a = after?.[k];
    if (JSON.stringify(b) !== JSON.stringify(a)) out.push({ field: k, before: b ?? null, after: a ?? null });
  });
  return out;
}
const AUDITED = new Set(['banks', 'chequeBooks', 'payees', 'cheques', 'bankAdjustments', 'holidays', 'numberSequences']);

function logOps(col, before, after, action, summary) {
  if (!AUDITED.has(col)) return [];
  const id = (after || before).id;
  const label = recordLabel(col, after || before);
  const ops = [];
  const act = makeActivityLog({ action, collection: col, recordId: id, summary: summary || `${cap(action)} ${label}` });
  ops.push({ col: 'activityLog', id: act.id, data: act });
  const changes = action === 'create' ? [] : diff(before, after);
  if (action !== 'update' || changes.length) {
    const au = makeAuditEntry({ collection: col, recordId: id, action: action === 'create' || action === 'delete' || action === 'restore' ? action : 'update', changes, summary: act.summary });
    ops.push({ col: 'auditTrail', id: au.id, data: au });
  }
  ops.forEach(o => pushLog(o.col, o.data));
  return ops;
}
const cap = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
function pushLog(col, entry) { if (state.logs[col]) state.logs[col].unshift(entry); }

/* ════════════ WRITES ════════════ */
/**
 * save(col, doc, { action, summary, silent })
 * action defaults to create/update automatically.
 */
export function save(col, doc, opts = {}) {
  if (!doc?.id) throw new Error('save() needs doc.id');
  const before = (state.data[col] || []).find(d => d.id === doc.id);
  const action = opts.action || (before ? 'update' : 'create');
  doc.updatedAt = nowISO(); doc.updatedBy = me();
  const snapshot = clone(doc);
  localUpsert(col, snapshot);
  emit('data', col);
  const ops = [{ col, id: doc.id, data: snapshot }];
  if (!opts.silent) ops.push(...logOps(col, before && clone(before), snapshot, action, opts.summary));
  return track(ops.length === 1 ? A.put(col, doc.id, snapshot) : A.batch(ops));
}

/** saveMany([{col, doc, action?, summary?}], {summary}) — single atomic batch */
export function saveMany(items, opts = {}) {
  const ops = [];
  const touched = new Set();
  items.forEach(it => {
    const before = (state.data[it.col] || []).find(d => d.id === it.doc.id);
    it.doc.updatedAt = nowISO(); it.doc.updatedBy = me();
    const snap = clone(it.doc);
    localUpsert(it.col, snap); touched.add(it.col);
    ops.push({ col: it.col, id: snap.id, data: snap });
    if (!it.silent) ops.push(...logOps(it.col, before && clone(before), snap, it.action || (before ? 'update' : 'create'), it.summary));
  });
  touched.forEach(c => emit('data', c));
  if (!ops.length) return Promise.resolve();
  return track(A.batch(ops));
}

/** remove(col, id) — moves a copy to trash first (restorable) */
export function remove(col, id, opts = {}) {
  const item = (state.data[col] || []).find(d => d.id === id);
  if (!item) return Promise.resolve();
  localRemove(col, id);
  emit('data', col);
  const ops = [{ col, id, del: true }];
  if (opts.trash !== false) {
    const t = makeTrashEntry({ collection: col, recordId: id, label: recordLabel(col, item), item: clone(item) });
    ops.push({ col: 'trash', id: t.id, data: t });
    pushLog('trash', t);
  }
  if (!opts.silent) ops.push(...logOps(col, clone(item), null, 'delete', opts.summary));
  return track(A.batch(ops));
}

/** raw batch passthrough (imports, restores, purges) */
export function rawBatch(ops) {
  ops.forEach(op => {
    if (LIVE_COLLECTIONS.includes(op.col)) op.del ? localRemove(op.col, op.id) : localUpsert(op.col, clone(op.data));
  });
  [...new Set(ops.map(o => o.col))].forEach(c => emit('data', c));
  return track(A.batch(ops));
}

export function logActivity(action, collection, recordId, summary, meta) {
  const a = makeActivityLog({ action, collection, recordId, summary, meta });
  pushLog('activityLog', a);
  return A.put('activityLog', a.id, a).catch(() => {});
}

/* ════════════ LOGS (lazy) ════════════ */
export async function loadLogs(col, force) {
  if (state.logs[col] && !force) return state.logs[col];
  const cfg = LOG_COLLECTIONS[col];
  const list = await A.recent(col, cfg.orderBy, cfg.limit);
  state.logs[col] = list;
  emit('logs', col);
  return list;
}

/* ════════════ TRASH ════════════ */
export async function restoreFromTrash(entry) {
  if (!entry?.item || !entry.collection) throw new Error('Nothing to restore');
  const item = clone(entry.item);
  const ops = [
    { col: entry.collection, id: item.id || entry.recordId, data: item },
    { col: 'trash', id: entry.id, del: true }
  ];
  ops.push(...logOps(entry.collection, null, item, 'restore', `Restored ${entry.label}`));
  if (state.logs.trash) state.logs.trash = state.logs.trash.filter(t => t.id !== entry.id);
  return rawBatch(ops);
}
export function purgeTrash(ids) {
  if (state.logs.trash) state.logs.trash = state.logs.trash.filter(t => !ids.includes(t.id));
  emit('logs', 'trash');
  return track(A.batch(ids.map(id => ({ col: 'trash', id, del: true }))));
}

/* ════════════ SETTINGS ════════════ */
function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  Object.keys(over || {}).forEach(k => {
    const v = over[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object' ? deepMerge(base[k], v) : v;
  });
  return out;
}
export async function loadSettings() {
  try {
    const s = await A.getPath(CONFIG.settingsPath);
    state.settings = deepMerge(defaultSettings(), s || {});
    if (!s) A.setPath(CONFIG.settingsPath, state.settings).catch(() => {});
  } catch (e) {
    console.warn('settings', e);
    state.settings = defaultSettings();
  }
  migrateLocalPrintLayouts();
  emit('settings');
  return state.settings;
}
export function saveSettings(patch) {
  if (patch) state.settings = deepMerge(state.settings, patch);
  state.settings.updatedAt = nowISO();
  state.settings.updatedBy = me();
  emit('settings');
  return track(A.setPath(CONFIG.settingsPath, state.settings));
}
/* v17 kept cheque print calibration in localStorage — lift it into settings once */
function migrateLocalPrintLayouts() {
  try {
    const layouts = state.settings.printLayouts || (state.settings.printLayouts = {});
    let found = false;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const m = k && k.match(/^chq_pro_cal_v3_(.+)$/);
      if (m && !layouts[m[1]]) { layouts[m[1]] = JSON.parse(localStorage.getItem(k)); found = true; }
    }
    if (found && state.perms.settings) saveSettings();
  } catch { /* ignore */ }
}

/* ════════════ ACCESS (allow-list) ════════════ */
export async function loadAccess(force) {
  const key = CONFIG.keys.accessCache;
  if (!force) {
    const c = lsGet(key, null);
    if (c && Date.now() - c.at < CONFIG.accessCacheMs) { state.access = c.value; return c.value; }
  }
  const admin = CONFIG.adminEmail.toLowerCase();
  try {
    const d = await A.getPath(CONFIG.accessPath);
    let value;
    if (d) {
      value = {
        allowedEmails: arr(d.allowedEmails).map(e => String(e).toLowerCase().trim()),
        userPerms: d.userPerms || {}
      };
    } else {
      value = { allowedEmails: [admin], userPerms: {} };
      A.setPath(CONFIG.accessPath, { allowedEmails: [admin], userPerms: {}, createdAt: nowISO(), updatedAt: nowISO() }).catch(() => {});
    }
    if (!value.allowedEmails.includes(admin)) value.allowedEmails.push(admin);
    lsSet(key, { at: Date.now(), value });
    state.access = value;
    return value;
  } catch (e) {
    const c = lsGet(key, null);
    state.access = c ? c.value : { allowedEmails: [admin], userPerms: {} };
    return state.access;
  }
}
export async function saveAccess(value) {
  await track(A.setPath(CONFIG.accessPath, {
    allowedEmails: value.allowedEmails, userPerms: value.userPerms, updatedAt: nowISO(), updatedBy: me()
  }));
  try { localStorage.removeItem(CONFIG.keys.accessCache); } catch { /* */ }
  state.access = value;
}
export async function roleFor(email) {
  if (!email) return null;
  const em = email.toLowerCase().trim();
  if (em === CONFIG.adminEmail.toLowerCase()) return 'owner';
  const acc = await loadAccess(false);
  if (!acc.allowedEmails.includes(em)) return null;
  const p = acc.userPerms[em] || {};
  return p.role || 'viewer';
}

/* ════════════ LOGIN REGISTRATION ════════════ */
export async function registerLogin(fbUser) {
  try {
    const path = `${CONFIG.usersCol}/${fbUser.uid}`;
    const existing = await A.getPath(path);
    const now = nowISO();
    await A.setPath(path, Object.assign(
      { email: fbUser.email, name: fbUser.displayName || '', photo: fbUser.photoURL || '', role: state.role, lastLogin: now },
      existing ? {} : { firstLogin: now }), true);
    const entry = makeLoginHistoryEntry({ uid: fbUser.uid, email: fbUser.email, name: fbUser.displayName || '', role: state.role });
    A.put('loginHistory', entry.id, entry).catch(() => {});
  } catch (e) { console.warn('registerLogin', e); }
}

/* ════════════ NUMBER SEQUENCES ════════════ */
export function nextNumber(key, defaults = {}) {
  let seq = (state.data.numberSequences || []).find(s => s.key === key && s.active !== false);
  if (!seq) seq = makeNumberSequence(Object.assign({ key, label: key, prefix: '', pad: 4, next: 1 }, defaults));
  const y = new Date().getFullYear();
  const value = String(seq.prefix || '').replace('{YYYY}', y) + String(seq.next).padStart(seq.pad, '0') + (seq.suffix || '');
  seq.next = Number(seq.next) + Number(seq.step || 1);
  seq.lastGenerated = value;
  save('numberSequences', seq, { silent: true });
  return value;
}

/* ════════════ BACKUP ════════════ */
export async function exportAll() {
  const out = { app: CONFIG.appName, version: CONFIG.appVersion, exportedAt: nowISO(), exportedBy: me(), settings: state.settings, collections: {} };
  for (const c of LIVE_COLLECTIONS) out.collections[c] = clone(state.data[c] || []);
  for (const c of Object.keys(LOG_COLLECTIONS)) {
    try { out.collections[c] = await A.all(c); } catch { out.collections[c] = []; }
  }
  return out;
}
