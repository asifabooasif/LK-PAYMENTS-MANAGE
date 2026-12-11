/* ════════════════════════════════════════════════════════════════════
   ADMIN — users & roles, activity / audit / logins, trash, number
   sequences, backup & restore, data-health repair tools.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, dateFmt, dateTimeFmt, timeAgo, fuzzy, download, toCSV, nowISO, hashColor, clone } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG, ROLES, LIVE_COLLECTIONS } from '../config.js';
import { toast, actions, modal, confirmDialog, field, selectField, textareaField, toggleField, readForm, invalid, empty, pageHead, card, btn, kpi, table, badge, tabs, avatar } from '../core/ui.js';
import { save, saveMany, remove, rawBatch, loadLogs, loadAccess, saveAccess, restoreFromTrash, purgeTrash, exportAll, adapter, logActivity } from '../core/db.js';
import { makeNumberSequence, makePayee } from '../core/models.js';
import * as E from '../core/engine.js';

/* ════════════ USERS ════════════ */
let usersCache = null;
async function loadUsers() {
  const [acc, profiles] = await Promise.all([loadAccess(true), adapter().all(CONFIG.usersCol.replace(CONFIG.colPrefix, '')).catch(() => [])]);
  usersCache = { acc, profiles };
  emit('rerender');
}
function renderUsers() {
  if (!usersCache) { loadUsers().catch(e => toast(e.message, 'error')); return html`${pageHead({ title: 'Users & roles', icon: 'users' })}<div class="skeleton-page"><i></i><i></i></div>`; }
  const { acc, profiles } = usersCache;
  const admin = CONFIG.adminEmail.toLowerCase();
  const emails = [...new Set([admin, ...acc.allowedEmails])];
  const rows = emails.map(e => { const p = profiles.find(x => String(x.email).toLowerCase() === e) || {}; const up = acc.userPerms[e] || {}; return { id: e, email: e, name: up.name || p.name || '', photo: p.photo, role: e === admin ? 'owner' : (up.role || 'viewer'), lastLogin: p.lastLogin, notes: up.notes || '' }; });
  return html`
    ${pageHead({ title: 'Users & roles', icon: 'users', sub: `${rows.length} people can sign in`, actions: html`${btn('Refresh', { act: 'users-refresh', ic: 'refresh', tone: 'ghost' })}${btn('Add user', { act: 'user-add', ic: 'plus', tone: 'primary' })}` })}
    <div class="role-legend">${Object.entries(ROLES).map(([k, r]) => html`<div class="rl"><b>${r.label}</b><small>${Object.entries(r.perms).filter(([, v]) => v).map(([p]) => p).join(' · ') || 'read only'}</small></div>`)}</div>
    ${card({ pad: false, body: table({ id: 'users', rows, columns: [
      { key: 'email', label: 'User', render: u => html`<div class="who">${u.photo ? raw(`<img class="avatar-img" src="${u.photo}" referrerpolicy="no-referrer">`) : avatar(u.name || u.email, hashColor(u.email), 34)}<div class="cell-main"><b>${u.name || u.email.split('@')[0]}</b><small>${u.email}</small></div></div>` },
      { key: 'role', label: 'Role', render: u => badge(ROLES[u.role]?.label || u.role, u.role === 'owner' ? 'violet' : u.role === 'admin' ? 'blue' : u.role === 'viewer' ? 'gray' : 'green') },
      { key: 'lastLogin', label: 'Last sign-in', render: u => u.lastLogin ? timeAgo(u.lastLogin) : html`<span class="muted">never</span>` },
      { key: 'notes', label: 'Notes' },
      { key: '_a', label: '', sort: false, render: u => u.email === admin ? html`<span class="muted small">owner</span>` : html`${btn('', { act: 'user-edit', id: u.email, ic: 'edit', size: 'xs', tone: 'ghost' })}${btn('', { act: 'user-remove', id: u.email, ic: 'trash', size: 'xs', tone: 'danger ghost' })}` }
    ] }) })}`;
}
function userForm(email) {
  const acc = usersCache.acc; const up = email ? acc.userPerms[email] || {} : {};
  const m = modal({ title: email ? 'Edit user' : 'Add user', icon: 'user', size: 'sm',
    body: html`<form id="uF">${field({ label: 'Google / email address', name: 'email', type: 'email', value: email || '', required: true, readonly: !!email })}${field({ label: 'Display name', name: 'name', value: up.name || '' })}
      ${selectField({ label: 'Role', name: 'role', value: up.role || 'viewer', options: Object.entries(ROLES).filter(([k]) => k !== 'owner').map(([k, r]) => ({ value: k, label: `${r.label} — ${Object.entries(r.perms).filter(([, v]) => v).map(([p]) => p).join(', ') || 'read only'}` })) })}
      ${textareaField({ label: 'Notes', name: 'notes', value: up.notes || '', rows: 2 })}</form>`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="uSave">Save</button>` });
  m.$('#uSave').onclick = async () => {
    const F = m.$('#uF'); const d = readForm(F); const em = d.email.toLowerCase();
    if (!em.includes('@')) return invalid(F, 'email', 'Enter a valid email');
    const fresh = await loadAccess(true);
    const v = { allowedEmails: [...new Set([...fresh.allowedEmails, em])], userPerms: Object.assign({}, fresh.userPerms, { [em]: { role: d.role, name: d.name, notes: d.notes, updatedAt: nowISO(), updatedBy: state.user.email } }) };
    m.close(); await saveAccess(v); logActivity(email ? 'user_update' : 'user_add', 'access', em, `${email ? 'Updated' : 'Added'} user ${em} (${d.role})`);
    toast(email ? 'User updated' : 'User added — they can sign in now', 'success'); loadUsers();
  };
}

/* ════════════ LOGS ════════════ */
function renderAudit(params) {
  const f = filters('audit', { tab: params.tab || 'activity', q: '' });
  const col = { activity: 'activityLog', audit: 'auditTrail', logins: 'loginHistory' }[f.tab];
  const list = state.logs[col];
  if (!list) loadLogs(col).catch(e => toast(e.message, 'error'));
  const rows = arr(list).filter(x => fuzzy(JSON.stringify([x.summary, x.by, x.email, x.action, x.collection]), f.q));
  const tbl = f.tab === 'logins'
    ? table({ id: 'logins', rows, limit: 100, columns: [{ key: 'at', label: 'When', render: x => dateTimeFmt(x.at) }, { key: 'email', label: 'User', render: x => html`<b>${x.name || ''}</b> <small class="muted">${x.email}</small>` }, { key: 'role', label: 'Role', render: x => badge(x.role || '—', 'gray') }, { key: 'userAgent', label: 'Device', render: x => html`<small class="muted">${/Mobile/.test(x.userAgent) ? '📱 ' : '💻 '}${(x.userAgent || '').replace(/.*\) /, '').slice(0, 60)}</small>` }, { key: 'timezone', label: 'TZ' }] })
    : table({ id: f.tab, rows, limit: 100, rowAct: f.tab === 'audit' ? 'audit-open' : '', columns: [
      { key: 'at', label: 'When', render: x => html`<div class="cell-main"><span>${timeAgo(x.at)}</span><small>${dateTimeFmt(x.at)}</small></div>` },
      { key: 'by', label: 'Who', render: x => html`<span class="who sm">${avatar(x.byName || x.by, hashColor(x.by), 24)}${x.byName || x.by}</span>` },
      { key: 'action', label: 'Action', render: x => badge(x.action, x.action === 'delete' ? 'red' : x.action === 'create' ? 'green' : x.action === 'approve' || x.action === 'clear' ? 'violet' : 'gray') },
      { key: 'summary', label: 'What', render: x => html`<div class="cell-main"><b>${x.summary}</b><small>${x.collection}${arr(x.changes).length ? ` · ${arr(x.changes).length} fields changed` : ''}</small></div>` }
    ] });
  return html`${pageHead({ title: 'Activity & audit', icon: 'shield', sub: 'Latest entries — older history stays in the database', actions: html`${btn('Refresh', { act: 'audit-refresh', id: col, ic: 'refresh', tone: 'ghost' })}${btn('CSV', { act: 'audit-csv', id: col, ic: 'download', tone: 'ghost' })}` })}
    ${tabs([{ value: 'activity', label: 'Activity', icon: 'activity' }, { value: 'audit', label: 'Audit trail', icon: 'shield' }, { value: 'logins', label: 'Sign-ins', icon: 'key' }], f.tab, 'audit-tab')}
    <div class="toolbar"><div class="search-box">${icon('search', 16)}<input type="search" id="auQ" value="${f.q}" placeholder="Search…" data-input="audit-q"></div></div>
    ${card({ pad: false, body: list ? tbl : html`<div class="skeleton-page"><i></i><i></i></div>` })}`;
}

/* ════════════ TRASH ════════════ */
function renderTrash() {
  const list = state.logs.trash;
  if (!list) loadLogs('trash').catch(e => toast(e.message, 'error'));
  const rows = arr(list).filter(t => !t.restoredAt).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  return html`${pageHead({ title: 'Trash', icon: 'trash', sub: 'Deleted records — restore any time', actions: rows.length ? btn('Empty trash', { act: 'trash-empty', ic: 'trash', tone: 'danger ghost' }) : '' })}
    ${card({ pad: false, body: list ? table({ id: 'trash', rows, empty: 'Trash is empty', columns: [
      { key: 'deletedAt', label: 'Deleted', render: t => html`<div class="cell-main"><span>${timeAgo(t.deletedAt)}</span><small>${t.deletedBy}</small></div>` },
      { key: 'collection', label: 'Type', render: t => badge(t.collection, 'gray') },
      { key: 'label', label: 'Record', render: t => html`<b>${t.label}</b>${t.item?.amount ? html` <small class="muted">${money(t.item.amount)}</small>` : ''}` },
      { key: '_a', label: '', sort: false, render: t => html`${can('write') ? btn('Restore', { act: 'trash-restore', id: t.id, ic: 'rotate', size: 'xs' }) : ''}${can('delete') ? btn('', { act: 'trash-purge', id: t.id, ic: 'x', size: 'xs', tone: 'danger ghost', title: 'Delete forever' }) : ''}` }
    ] }) : html`<div class="skeleton-page"><i></i></div>` })}`;
}

/* ════════════ SEQUENCES ════════════ */
function renderSequences() {
  const list = arr(state.data.numberSequences);
  return html`${pageHead({ title: 'Number sequences', icon: 'hash', sub: 'Automatic reference numbers', actions: btn('Add sequence', { act: 'seq-new', ic: 'plus', tone: 'primary' }) })}
    ${card({ pad: false, body: table({ id: 'seq', rows: list, rowAct: 'seq-edit', empty: 'No sequences yet', columns: [
      { key: 'label', label: 'Name', render: s => html`<b>${s.label || s.key}</b> <small class="mono muted">${s.key}</small>` },
      { key: '_p', label: 'Next value', render: s => html`<span class="mono">${String(s.prefix || '').replace('{YYYY}', new Date().getFullYear())}${String(s.next).padStart(s.pad, '0')}${s.suffix || ''}</span>` },
      { key: 'lastGenerated', label: 'Last', render: s => html`<span class="mono muted">${s.lastGenerated || '—'}</span>` },
      { key: 'active', label: 'Active', render: s => s.active !== false ? badge('on', 'green') : badge('off', 'gray') }
    ] }) })}`;
}
function seqForm(id) {
  const ex = id ? byId('numberSequences', id) : null; const s = ex ? clone(ex) : makeNumberSequence({ key: '', pad: 4, next: 1 });
  const m = modal({ title: ex ? 'Edit sequence' : 'New sequence', icon: 'hash', size: 'sm', body: html`<form id="sqF"><div class="grid-2">${field({ label: 'Key', name: 'key', value: s.key, required: true, hint: 'e.g. adjustment' })}${field({ label: 'Label', name: 'label', value: s.label })}</div>
    <div class="grid-3">${field({ label: 'Prefix', name: 'prefix', value: s.prefix, hint: '{YYYY} = year' })}${field({ label: 'Next no.', name: 'next', type: 'number', value: s.next })}${field({ label: 'Digits', name: 'pad', type: 'number', value: s.pad })}</div>
    <div class="grid-2">${field({ label: 'Suffix', name: 'suffix', value: s.suffix })}${field({ label: 'Step', name: 'step', type: 'number', value: s.step })}</div>${toggleField({ label: 'Active', name: 'active', checked: s.active !== false })}</form>`,
    footer: html`${ex ? btn('Delete', { tone: 'danger ghost', attrs: 'id="sqDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="sqSave">Save</button>` });
  m.$('#sqSave').onclick = async () => { const d = readForm(m.$('#sqF')); if (!d.key) return invalid(m.$('#sqF'), 'key', 'Key required'); m.close(); await save('numberSequences', makeNumberSequence(Object.assign({}, s, d))); };
  m.$('#sqDel')?.addEventListener('click', async () => { m.close(); await remove('numberSequences', s.id); });
}

/* ════════════ BACKUP ════════════ */
function renderBackup() {
  const counts = LIVE_COLLECTIONS.map(c => [c, arr(state.data[c]).length]);
  return html`${pageHead({ title: 'Backup & restore', icon: 'database', sub: 'Your data lives in Firebase — keep an offline copy too' })}
    <div class="grid-2">
      ${card({ title: 'Download a backup', icon: 'download', body: html`<p class="muted">One JSON file with every collection, settings and logs. Keep it somewhere safe.</p><div class="count-grid">${counts.map(([c, n]) => html`<div><b>${n}</b><small>${c}</small></div>`)}</div>${btn('Download full backup', { act: 'backup-dl', ic: 'download', tone: 'primary' })} ${btn('Cheques as CSV', { act: 'cheques-export', ic: 'table', tone: 'ghost' })}` })}
      ${card({ title: 'Restore from a backup', icon: 'upload', body: html`<p class="muted">Adds or overwrites records with the same ID. Nothing is deleted. Owner/admin only.</p><div class="file-drop" id="rsDrop" data-act="backup-pick">${icon('fileUp', 22)}<span>Choose backup .json</span></div><input type="file" id="rsFile" accept=".json" hidden>` })}
    </div>
    ${card({ title: 'Data health', icon: 'shieldCheck', sub: 'find and fix broken links in your data', body: healthBody() })}`;
}
function healthChecks() {
  const banks = new Set(arr(state.data.banks).map(b => b.id));
  const orphanAdj = arr(state.data.bankAdjustments).filter(a => !banks.has(a.bankId));
  const orphanCheq = arr(state.data.cheques).filter(c => c.bankId && !banks.has(c.bankId));
  const leafMismatch = [], staleLeaves = [];
  arr(state.data.cheques).forEach(c => {
    if (!c.bookId || c.leafId === null || c.leafId === undefined || ['cancelled'].includes(c.status)) return;
    const b = byId('chequeBooks', c.bookId); const l = arr(b?.leaves)[c.leafId];
    if (b && l && (l.chequeId !== c.id || l.status === 'available')) leafMismatch.push(c);
  });
  arr(state.data.chequeBooks).forEach(b => arr(b.leaves).forEach((l, i) => { if (l.status === 'used' && l.chequeId) { const c = byId('cheques', l.chequeId); if (!c || c.status === 'cancelled') staleLeaves.push({ b, i }); } }));
  const noPayee = arr(state.data.cheques).filter(c => !c.payeeId && c.payeeName);
  const st = E.recomputePayeeStats();
  const payeeDrift = arr(state.data.payees).filter(p => { const s = st.get(p.id) || { total: 0, count: 0 }; return Math.abs(num(p.totalPaid) - s.total) > .5 || num(p.chequeCount) !== s.count; });
  const seen = new Set(); const dupHol = arr(state.data.holidays).filter(h => { const k = h.date + '|' + h.name.toLowerCase(); if (seen.has(k)) return true; seen.add(k); return false; });
  return { orphanAdj, orphanCheq, leafMismatch, staleLeaves, noPayee, payeeDrift, dupHol };
}
function healthBody() {
  const h = healthChecks();
  const item = (n, label, act, desc) => html`<div class="hc ${n ? 'bad' : 'ok'}">${icon(n ? 'alert' : 'checkCircle', 18)}<div><b>${label}</b><small>${desc}</small></div>${n ? html`<em>${n}</em>${can('settings') ? btn('Fix', { act, size: 'xs', tone: 'primary' }) : ''}` : ''}</div>`;
  return html`<div class="hc-list">
    ${item(h.orphanAdj.length, 'Adjustments with a missing bank', 'fix-orphan-adj', 'Re-assign them to a bank you choose')}
    ${item(h.orphanCheq.length, 'Cheques with a missing bank', 'fix-orphan-cheq', 'Re-assign them to a bank you choose')}
    ${item(h.leafMismatch.length, 'Cheques not linked to their leaf', 'fix-leaves', 'Mark the leaf as used by the cheque')}
    ${item(h.staleLeaves.length, 'Leaves held by deleted/cancelled cheques', 'fix-stale-leaves', 'Release them back to available')}
    ${item(h.noPayee.length, 'Cheques without a payee link', 'fix-payee-links', 'Link to existing payees (or create them)')}
    ${item(h.payeeDrift.length, 'Payee totals out of date', 'fix-payee-totals', 'Recalculate from the actual cheques')}
    ${item(h.dupHol.length, 'Duplicate holidays', 'fix-dup-hol', 'Remove the extra copies')}
  </div>`;
}
async function pickBank(title) {
  return new Promise(res => {
    let done = false;
    const m = modal({ title, size: 'sm', body: selectField({ label: 'Bank', name: 'b', id: 'pbB', options: E.banks(true).map(b => ({ value: b.id, label: b.name })) }), footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="pbGo">Assign</button>`, onClose: () => !done && res(null) });
    m.$('#pbGo').onclick = () => { done = true; res(m.$('#pbB').value); m.close(); };
  });
}

/* ════════════ PAGES + ACTIONS ════════════ */
page({ id: 'users', title: 'Users & roles', navTitle: 'Users', icon: 'users', group: 'System', order: 10, perm: 'users', render: renderUsers });
page({ id: 'audit', title: 'Activity & audit', navTitle: 'Activity', icon: 'shield', group: 'System', order: 20, perm: 'settings', render: renderAudit, keywords: 'log history login' });
page({ id: 'trash', title: 'Trash', icon: 'trash', group: 'System', order: 30, perm: 'write', render: renderTrash, keywords: 'deleted restore' });
page({ id: 'sequences', title: 'Number sequences', navTitle: 'Sequences', icon: 'hash', group: 'System', order: 40, perm: 'settings', render: renderSequences });
page({ id: 'backup', title: 'Backup & data health', navTitle: 'Backup', icon: 'database', group: 'System', order: 50, perm: 'settings', render: renderBackup, keywords: 'export restore repair orphan' });

actions({
  'users-refresh': () => { usersCache = null; emit('rerender'); },
  'user-add': () => userForm(null),
  'user-edit': em => userForm(em),
  'user-remove': async em => {
    if (!await confirmDialog({ title: `Remove ${em}?`, message: 'They lose access immediately.', ok: 'Remove', tone: 'danger' })) return;
    const fresh = await loadAccess(true); const up = Object.assign({}, fresh.userPerms); delete up[em];
    await saveAccess({ allowedEmails: fresh.allowedEmails.filter(x => x !== em), userPerms: up }); logActivity('user_remove', 'access', em, `Removed user ${em}`);
    toast('User removed', 'success'); loadUsers();
  },
  'audit-tab': v => { filters('audit').tab = v; setParams({ tab: '' }); },
  'audit-q': v => { filters('audit').q = v; emit('rerender'); },
  'audit-refresh': col => loadLogs(col, true),
  'audit-csv': col => download(`${col}-${today()}.csv`, toCSV(['At', 'By', 'Action', 'Collection', 'Record', 'Summary'], arr(state.logs[col]).map(x => [x.at, x.by || x.email, x.action || x.role, x.collection || '', x.recordId || '', x.summary || x.userAgent || '']))),
  'audit-open': id => { const a = arr(state.logs.auditTrail).find(x => x.id === id); if (!a) return; modal({ title: a.summary || a.action, icon: 'shield', size: 'md', sub: `${dateTimeFmt(a.at)} · ${a.by}`, body: arr(a.changes).length ? html`<table class="dt"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${a.changes.map(c => html`<tr><td class="mono">${c.field}</td><td class="txt-red">${typeof c.before === 'object' ? JSON.stringify(c.before) : String(c.before ?? '—')}</td><td class="txt-green">${typeof c.after === 'object' ? JSON.stringify(c.after) : String(c.after ?? '—')}</td></tr>`)}</tbody></table>` : html`<p class="muted">No field-level changes recorded (${a.action}).</p>` }); },
  'trash-restore': async id => { const t = arr(state.logs.trash).find(x => x.id === id); await restoreFromTrash(t); toast(`Restored ${t.label}`, 'success'); emit('rerender'); },
  'trash-purge': async id => { if (await confirmDialog({ title: 'Delete forever?', message: 'This cannot be undone.', ok: 'Delete forever', tone: 'danger' })) { await purgeTrash([id]); toast('Deleted permanently', 'success'); } },
  'trash-empty': async () => { const ids = arr(state.logs.trash).map(t => t.id); if (await confirmDialog({ title: `Empty trash (${ids.length})?`, message: 'Everything in Trash is deleted forever.', ok: 'Empty trash', tone: 'danger' })) { await purgeTrash(ids); toast('Trash emptied', 'success'); } },
  'seq-new': () => seqForm(), 'seq-edit': id => seqForm(id),
  'backup-dl': async () => { toast('Preparing backup…', 'info', 1500); const d = await exportAll(); download(`lankashoe-backup-${today()}.json`, JSON.stringify(d, null, 1), 'application/json'); logActivity('backup', 'all', '', 'Downloaded full backup'); },
  'backup-pick': () => { const f = document.getElementById('rsFile'); f.onchange = async () => {
    try {
      const j = JSON.parse(await f.files[0].text());
      const cols = j.collections || j.data || {};
      const n = Object.values(cols).reduce((a, l) => a + arr(l).length, 0);
      if (!await confirmDialog({ title: 'Restore backup?', message: `${n} records from ${j.exportedAt ? dateFmt(j.exportedAt) : 'this file'} will be written (same IDs are overwritten).`, ok: 'Restore', tone: 'danger' })) return;
      const ops = []; Object.entries(cols).filter(([c]) => !['activityLog', 'auditTrail', 'trash', 'loginHistory', 'users'].includes(c)).forEach(([c, l]) => arr(l).forEach(d => d && d.id && ops.push({ col: c, id: d.id, data: d })));
      await rawBatch(ops); logActivity('restore', 'all', '', `Restored ${ops.length} records from backup`); toast(`Restored ${ops.length} records`, 'success');
    } catch (e) { toast('Restore failed: ' + e.message, 'error'); }
  }; f.click(); },
  'fix-orphan-adj': async () => { const b = await pickBank('Assign orphan adjustments to'); if (!b) return; await saveMany(healthChecks().orphanAdj.map(a => ({ col: 'bankAdjustments', doc: Object.assign(clone(a), { bankId: b }), summary: 'Repaired orphan adjustment' }))); toast('Repaired', 'success'); },
  'fix-orphan-cheq': async () => { const b = await pickBank('Assign orphan cheques to'); if (!b) return; await saveMany(healthChecks().orphanCheq.map(c => ({ col: 'cheques', doc: Object.assign(clone(c), { bankId: b }), summary: 'Repaired orphan cheque' }))); toast('Repaired', 'success'); },
  'fix-leaves': async () => { const books = {}; healthChecks().leafMismatch.forEach(c => { const b = books[c.bookId] ||= clone(byId('chequeBooks', c.bookId)); const l = b.leaves[c.leafId]; if (l) { l.status = ['void'].includes(c.status) ? 'void' : 'used'; l.chequeId = c.id; } }); await saveMany(Object.values(books).map(b => ({ col: 'chequeBooks', doc: b, summary: `Repaired leaves in book ${b.bookNo}` }))); toast('Leaves linked', 'success'); },
  'fix-stale-leaves': async () => { const books = {}; healthChecks().staleLeaves.forEach(({ b, i }) => { const x = books[b.id] ||= clone(b); x.leaves[i].status = 'available'; x.leaves[i].chequeId = null; }); await saveMany(Object.values(books).map(b => ({ col: 'chequeBooks', doc: b, summary: `Released leaves in book ${b.bookNo}` }))); toast('Leaves released', 'success'); },
  'fix-payee-links': async () => {
    const items = [], made = {};
    healthChecks().noPayee.forEach(c => { const k = c.payeeName.trim().toLowerCase(); let p = made[k] || arr(state.data.payees).find(x => x.name.trim().toLowerCase() === k); if (!p) { p = made[k] = makePayee({ name: c.payeeName.trim(), type: c.payeeType || 'supplier', defaultBankId: c.bankId }); items.push({ col: 'payees', doc: p }); } items.push({ col: 'cheques', doc: Object.assign(clone(c), { payeeId: p.id }), silent: true }); });
    await saveMany(items); toast('Payees linked', 'success');
  },
  'fix-payee-totals': async () => { const st = E.recomputePayeeStats(); await saveMany(healthChecks().payeeDrift.map(p => { const s = st.get(p.id) || { total: 0, count: 0, lastDate: null, lastAmount: 0 }; return { col: 'payees', doc: Object.assign(clone(p), { totalPaid: s.total, chequeCount: s.count, lastChequeDate: s.lastDate, lastChequeAmount: s.lastAmount }), silent: true }; })); toast('Payee totals recalculated', 'success'); },
  'fix-dup-hol': async () => { await rawBatch(healthChecks().dupHol.map(h => ({ col: 'holidays', id: h.id, del: true }))); toast('Duplicates removed', 'success'); }
});
