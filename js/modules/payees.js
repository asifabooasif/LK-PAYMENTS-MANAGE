/* ════════════════════════════════════════════════════════════════════
   PAYEES — live totals from real cheques (never stale), monthly
   payment chart, quick "write cheque", merge duplicates.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams, go } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftMonth, dateFmt, fuzzy, monthLabel, toCSV, download, hashColor, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { PAYEE_TYPES } from '../config.js';
import { toast, actions, modal, drawer, closeDrawer, confirmDialog, field, selectField, textareaField, toggleField, readForm, invalid, empty, pageHead, card, btn, kpi, table, statusBadge, avatar, segmented } from '../core/ui.js';
import { save, saveMany, remove } from '../core/db.js';
import { makePayee } from '../core/models.js';
import { barChart } from '../core/charts.js';
import * as E from '../core/engine.js';

function render(params) {
  if (params.id) setTimeout(() => { setParams({ id: '' }); openPayeeDetail(params.id); }, 30);
  if (params.new) setTimeout(() => { setParams({ new: '' }); openPayeeForm(); }, 30);
  const f = filters('payees', { q: '', type: 'all', showInactive: false });
  const stats = E.recomputePayeeStats();
  const upcomingBy = {};
  arr(state.data.cheques).forEach(c => { if (E.OPEN.includes(c.status) && c.payeeId) upcomingBy[c.payeeId] = addM(upcomingBy[c.payeeId] || 0, num(c.amount)); });
  const list = arr(state.data.payees).filter(p => (f.showInactive || p.active !== false) && (f.type === 'all' || p.type === f.type) && fuzzy(`${p.name} ${p.phone} ${p.email} ${p.accountNo}`, f.q))
    .map(p => Object.assign({}, p, { _s: stats.get(p.id) || { total: 0, count: 0, lastDate: null, lastAmount: 0 }, _up: upcomingBy[p.id] || 0 }));
  const top = list.slice().sort((a, b) => b._s.total - a._s.total).slice(0, 8);
  const year = today().slice(0, 4);
  const ytd = sum(arr(state.data.cheques).filter(c => c.chequeDate.startsWith(year) && !['cancelled', 'void', 'draft'].includes(c.status)), 'amount');
  return html`
    ${pageHead({ title: 'Payees', icon: 'users', sub: `${list.length} payees`, actions: html`${btn('Export', { act: 'payees-export', ic: 'download', tone: 'ghost' })}${can('write') ? btn('Add payee', { act: 'payee-new', ic: 'plus', tone: 'primary' }) : ''}` })}
    <div class="kpi-grid">
      ${kpi({ label: 'Active payees', value: arr(state.data.payees).filter(p => p.active !== false).length, isMoney: false, icon: 'users' })}
      ${kpi({ label: `Paid in ${year}`, value: ytd, icon: 'moneyOut', tone: 'violet' })}
      ${kpi({ label: 'Owed in open cheques', value: sum(Object.values(upcomingBy), x => x), icon: 'clock', tone: 'amber' })}
      ${kpi({ label: 'Top payee', value: top[0]?._s.total || 0, icon: 'trendUp', tone: 'green', sub: top[0]?.name || '—' })}
    </div>
    ${top.length > 2 ? card({ title: 'Top payees (all time)', icon: 'bars', body: barChart({ labels: top.map(p => p.name.length > 14 ? p.name.slice(0, 13) + '…' : p.name), series: [{ name: 'Paid', color: '#7c5cff', values: top.map(p => p._s.total) }], height: 200 }) }) : ''}
    <div class="toolbar">
      <div class="search-box">${icon('search', 16)}<input type="search" id="payQ" placeholder="Search name, phone, account…" value="${f.q}" data-input="payees-q"></div>
      ${segmented('type', [{ value: 'all', label: 'All' }, ...Object.entries(PAYEE_TYPES).map(([k, v]) => ({ value: k, label: v.label }))], f.type, 'payees-type')}
      <label class="toggle sm"><input type="checkbox" data-change="payees-inactive" ${raw(f.showInactive ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Inactive</span></label>
    </div>
    ${card({ pad: false, body: table({ id: 'payees', rows: list, rowAct: 'payee-open', empty: 'No payees found', columns: [
      { key: 'name', label: 'Payee', render: p => html`<div class="who">${avatar(p.name, hashColor(p.name), 34)}<div class="cell-main"><b>${p.name}</b><small>${PAYEE_TYPES[p.type]?.label || ''}${p.phone ? ' · ' + p.phone : ''}</small></div></div>` },
      { key: '_count', label: 'Cheques', align: 'right', sort: p => p._s.count, render: p => p._s.count },
      { key: '_last', label: 'Last cheque', sort: p => p._s.lastDate || '', render: p => p._s.lastDate ? html`<div class="cell-main"><span>${money(p._s.lastAmount)}</span><small>${dateFmt(p._s.lastDate)}</small></div>` : '—' },
      { key: '_up', label: 'Open', align: 'right', sort: p => p._up, render: p => p._up ? html`<span class="txt-amber">${money(p._up)}</span>` : '—' },
      { key: '_total', label: 'Total paid', align: 'right', sort: p => p._s.total, render: p => html`<b>${money(p._s.total)}</b>` },
      { key: '_a', label: '', sort: false, cls: 'actions', render: p => can('write') ? btn('Cheque', { act: 'payee-cheque', id: p.id, size: 'xs', ic: 'plus', attrs: 'data-stop' }) : '' }
    ] }) })}`;
}

export function openPayeeDetail(id) {
  const p = byId('payees', id);
  if (!p) return toast('Payee not found', 'error');
  const cheques = arr(state.data.cheques).filter(c => c.payeeId === id || (!c.payeeId && c.payeeName?.trim().toLowerCase() === p.name.trim().toLowerCase()))
    .sort((a, b) => String(b.chequeDate).localeCompare(String(a.chequeDate)));
  const paid = cheques.filter(c => !['cancelled', 'void', 'draft'].includes(c.status));
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(today().slice(0, 7) + '-01', i - 11).slice(0, 7));
  const byM = months.map(m => sum(paid.filter(c => c.chequeDate.startsWith(m)), 'amount'));
  const open = cheques.filter(c => E.OPEN.includes(c.status));
  drawer({
    title: p.name, sub: html`${PAYEE_TYPES[p.type]?.label}${p.phone ? html` · <a href="tel:${p.phone}">${p.phone}</a>` : ''}${p.email ? ' · ' + p.email : ''}`, width: 600,
    body: html`
      <div class="mini-kpis">
        <div><small>Total paid</small><b>${money(sum(paid, 'amount'))}</b></div>
        <div><small>Cheques</small><b>${paid.length}</b></div>
        <div><small>Open</small><b class="txt-amber">${money(sum(open, 'amount'))}</b></div>
        <div><small>Average</small><b>${money(paid.length ? sum(paid, 'amount') / paid.length : 0)}</b></div>
      </div>
      <h4 class="sec-t">${icon('bars', 15)} Last 12 months</h4>
      ${barChart({ labels: months.map(m => monthLabel(m).split(' ')[0]), series: [{ name: 'Paid', color: hashColor(p.name), values: byM }], height: 170 })}
      ${p.address || p.accountNo || p.notes ? html`<dl class="det-grid">${p.accountNo ? html`<dt>Account</dt><dd class="mono">${p.accountNo}</dd>` : ''}${p.address ? html`<dt>Address</dt><dd>${p.address}</dd>` : ''}${p.defaultBankId ? html`<dt>Usual bank</dt><dd>${E.bankName(p.defaultBankId)}</dd>` : ''}${p.notes ? html`<dt>Notes</dt><dd class="pre">${p.notes}</dd>` : ''}</dl>` : ''}
      <h4 class="sec-t">${icon('cheque', 15)} Cheques (${cheques.length})</h4>
      <div class="ap-list compact">${cheques.slice(0, 60).map(c => html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}"><div class="ap-date"><b>${dateFmt(c.chequeDate, 'short')}</b><small>${c.chequeDate.slice(0, 4)}</small></div><div class="ap-main"><b class="mono">#${c.chequeNo || '—'}</b><small>${E.bankName(c.bankId)}${c.memo ? ' · ' + c.memo : ''}</small></div><div>${statusBadge(c.status)}</div><div class="ap-amt"><b>${money(c.amount)}</b></div></div>`)}</div>
      ${!cheques.length ? empty('No cheques yet', 'cheque') : ''}`,
    footer: html`${can('write') ? btn('Write cheque', { act: 'payee-cheque', id, ic: 'plus', tone: 'primary' }) : ''}${can('write') ? btn('Edit', { act: 'payee-edit', id, ic: 'edit' }) : ''}${btn('All cheques', { act: 'payee-cheques', id, ic: 'list', tone: 'ghost' })}<span class="grow"></span>${can('write') ? btn('Merge', { act: 'payee-merge', id, ic: 'link', tone: 'ghost', title: 'Merge a duplicate payee into this one' }) : ''}`
  });
}

export function openPayeeForm(id) {
  if (!can('write')) return toast('Read-only role', 'error');
  const ex = id ? byId('payees', id) : null;
  const p = ex ? JSON.parse(JSON.stringify(ex)) : makePayee({});
  const m = modal({
    title: ex ? `Edit ${p.name}` : 'Add payee', icon: 'user', size: 'md',
    body: html`<form id="pyF">
      <div class="grid-2">${field({ label: 'Name', name: 'name', value: p.name, required: true })}${selectField({ label: 'Type', name: 'type', value: p.type, options: Object.entries(PAYEE_TYPES).map(([k, v]) => ({ value: k, label: v.label })) })}</div>
      <div class="grid-2">${field({ label: 'Phone', name: 'phone', value: p.phone, type: 'tel' })}${field({ label: 'Email', name: 'email', value: p.email, type: 'email' })}</div>
      ${field({ label: 'Monthly payment limit (warn above)', name: 'monthlyLimit', type: 'number', value: p.monthlyLimit || '', prefix: 'Rs.', hint: 'Blank = no limit. Intelligence flags months that go over.' })}
      <div class="grid-2">${field({ label: 'Their account no.', name: 'accountNo', value: p.accountNo })}${selectField({ label: 'Usual bank to pay from', name: 'defaultBankId', value: p.defaultBankId || '', options: E.banks().map(b => ({ value: b.id, label: b.name })), placeholder: '— none —' })}</div>
      ${textareaField({ label: 'Address', name: 'address', value: p.address, rows: 2 })}
      ${textareaField({ label: 'Notes', name: 'notes', value: p.notes, rows: 2 })}
      ${toggleField({ label: 'Active', name: 'active', checked: p.active !== false })}
    </form>`,
    footer: html`${ex && can('delete') ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="pyDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn('Save', { tone: 'primary', ic: 'save', attrs: 'id="pySave"' })}`
  });
  const F = m.$('#pyF');
  m.$('#pySave').onclick = async () => {
    const d = readForm(F);
    if (!d.name) return invalid(F, 'name', 'Name is required');
    const clash = arr(state.data.payees).find(x => x.id !== p.id && x.name.trim().toLowerCase() === d.name.toLowerCase());
    if (clash && !await confirmDialog({ title: 'Payee exists', message: `“${clash.name}” already exists. Save a second payee with the same name?`, ok: 'Save anyway' })) return;
    const doc = makePayee(Object.assign({}, p, d, { defaultBankId: d.defaultBankId || null, monthlyLimit: num(d.monthlyLimit) }));
    const items = [{ col: 'payees', doc }];
    if (ex && ex.name !== doc.name) arr(state.data.cheques).filter(c => c.payeeId === p.id && E.OPEN.concat('draft').includes(c.status)).forEach(c => items.push({ col: 'cheques', doc: Object.assign(JSON.parse(JSON.stringify(c)), { payeeName: doc.name }), silent: true }));
    m.close(); await saveMany(items); closeDrawer();
    toast(ex ? 'Payee updated' : 'Payee added', 'success');
  };
  m.$('#pyDel')?.addEventListener('click', async () => {
    const n = arr(state.data.cheques).filter(c => c.payeeId === p.id).length;
    if (n) return toast(`${n} cheques use this payee — mark inactive or merge instead`, 'warn', 5000);
    if (!await confirmDialog({ title: `Delete ${p.name}?`, ok: 'Delete', tone: 'danger' })) return;
    m.close(); closeDrawer(); await remove('payees', p.id);
  });
}

async function mergeInto(targetId) {
  const target = byId('payees', targetId);
  const others = arr(state.data.payees).filter(p => p.id !== targetId).sort((a, b) => a.name.localeCompare(b.name));
  const m = modal({
    title: `Merge into “${target.name}”`, icon: 'link', size: 'sm',
    body: html`<p class="dlg-msg">All cheques of the payee you pick move to <b>${target.name}</b>, then the duplicate goes to Trash.</p>
      ${selectField({ label: 'Duplicate payee', name: 'dup', id: 'mgDup', options: others.map(p => ({ value: p.id, label: `${p.name} (${arr(state.data.cheques).filter(c => c.payeeId === p.id).length} cheques)` })) })}`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="mgGo">Merge</button>`
  });
  m.$('#mgGo').onclick = async () => {
    const dupId = m.$('#mgDup').value;
    const dup = byId('payees', dupId);
    const cs = arr(state.data.cheques).filter(c => c.payeeId === dupId);
    m.close();
    await saveMany(cs.map(c => ({ col: 'cheques', doc: Object.assign(JSON.parse(JSON.stringify(c)), { payeeId: targetId, payeeName: target.name }), silent: true })));
    await remove('payees', dupId, { summary: `Merged ${dup.name} into ${target.name}` });
    toast(`Merged ${cs.length} cheques into ${target.name}`, 'success');
    closeDrawer();
  };
}

page({ id: 'payees', title: 'Payees', icon: 'users', group: 'Setup', order: 20, render, keywords: 'suppliers vendors customers' });
actions({
  'payee-new': () => openPayeeForm(),
  'payee-edit': id => openPayeeForm(id),
  'payee-open': id => openPayeeDetail(id),
  'payee-merge': id => mergeInto(id),
  'payee-cheque': id => { closeDrawer(); import('./cheques.js').then(m => m.openChequeForm(null, { payeeId: id })); },
  'payee-cheques': id => { closeDrawer(); filters('cheques').status = 'all'; go('cheques', { payee: id }); },
  'payees-q': v => { filters('payees').q = v; emit('rerender'); },
  'payees-type': v => { filters('payees').type = v; emit('rerender'); },
  'payees-inactive': (v, el) => { filters('payees').showInactive = el.checked; emit('rerender'); },
  'payees-export': () => {
    const st = E.recomputePayeeStats();
    download(`payees-${today()}.csv`, toCSV(['Name', 'Type', 'Phone', 'Email', 'Account', 'Cheques', 'Total Paid', 'Last Date', 'Last Amount', 'Active'],
      arr(state.data.payees).map(p => { const s = st.get(p.id) || {}; return [p.name, p.type, p.phone, p.email, p.accountNo, s.count || 0, num(s.total).toFixed(2), s.lastDate || '', num(s.lastAmount).toFixed(2), p.active !== false ? 'yes' : 'no']; })));
  }
});
