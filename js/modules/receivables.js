/* ════════════════════════════════════════════════════════════════════
   MONEY COMING IN — expected receipts (customer cheques, transfers, cash).
   They feed the forecast on the date the customer *really* pays
   (their average delay is learned from past receipts).
   Marking one received creates the bank entry (party cheque → floating).
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, nowISO, relDays, diffDays } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, empty, badge, modal, field, selectField, textareaField, readForm, kpi, confirmDialog, tabs, popMenu, invalid } from '../core/ui.js';
import { save, saveMany, remove } from '../core/db.js';
import { makeReceivable, makeBankAdjustment } from '../core/models.js';
import * as E from '../core/engine.js';

const F = () => filters('receivables', { tab: 'expected', q: '' });

export function receivableStats() {
  const t = today();
  const exp = arr(state.data.receivables).filter(r => r.status === 'expected');
  return { expected: exp, total: sum(exp, 'amount'), overdue: exp.filter(r => E.expectedDate(r) < t || r.expectedDate < t) };
}

function row(r) {
  const t = today(), eff = E.expectedDate(r), delay = E.customerDelay(r.customer);
  const late = r.status === 'expected' && r.expectedDate < t;
  return html`<div class="ap-row ${late ? 'late' : ''}">
    <div class="ap-date"><b>${dateFmt(r.status === 'received' ? r.receivedDate : r.expectedDate, 'short')}</b>${r.status === 'expected' ? (late ? badge(`${diffDays(r.expectedDate, t)}d late`, 'red') : badge(relDays(r.expectedDate), 'blue')) : r.status === 'received' ? badge('received', 'green', 'check') : badge('cancelled', 'gray')}</div>
    <div class="ap-main"><b>${r.customer}</b><small>${E.bankName(r.bankId)} · ${r.method}${r.reference ? ' · ' + r.reference : ''}${r.status === 'expected' && delay ? html` · <span class="txt-amber">usually pays ${delay}d late → planned ${dateFmt(eff, 'short')}</span>` : ''}</small></div>
    <div class="ap-amt"><b class="txt-green">${money(r.status === 'received' ? (r.receivedAmount ?? r.amount) : r.amount)}</b>${r.status === 'received' && num(r.receivedAmount) !== num(r.amount) ? html`<small class="txt-amber">expected ${money(r.amount)}</small>` : ''}</div>
    <div class="ap-acts">${can('write') && r.status === 'expected' ? btn('Received', { act: 'rcv-got', id: r.id, size: 'sm', tone: 'green', ic: 'check' }) : ''}${can('write') ? html`<button class="icon-btn sm" data-act="rcv-menu" data-id="${r.id}">${icon('more', 16)}</button>` : ''}</div>
  </div>`;
}

function render() {
  const f = F(), t = today();
  const all = arr(state.data.receivables).filter(r => !f.q || (r.customer + ' ' + r.reference).toLowerCase().includes(f.q.toLowerCase()));
  const st = receivableStats();
  const list = all.filter(r => f.tab === 'all' || r.status === f.tab).sort((a, b) => f.tab === 'expected' ? a.expectedDate.localeCompare(b.expectedDate) : String(b.receivedDate || b.expectedDate).localeCompare(a.receivedDate || a.expectedDate));
  const week = st.expected.filter(r => E.expectedDate(r) <= shiftDate(t, 7));
  const custs = {};
  arr(state.data.receivables).forEach(r => { const k = r.customer.trim(); if (!k) return; (custs[k] ||= { n: k, got: 0, open: 0, delay: E.customerDelay(k) }); r.status === 'received' ? custs[k].got++ : r.status === 'expected' && (custs[k].open = addM(custs[k].open, r.amount)); });
  return html`
    ${pageHead({ title: 'Money coming in', icon: 'moneyIn', sub: 'Customer payments we expect — used in every forecast', actions: can('write') ? btn('Expect a payment', { act: 'rcv-new', tone: 'primary', ic: 'plus' }) : '' })}
    <div class="kpi-grid">
      ${kpi({ label: 'Expected in total', value: st.total, icon: 'moneyIn', tone: 'green', sub: `${st.expected.length} payments` })}
      ${kpi({ label: 'Next 7 days', value: sum(week, 'amount'), icon: 'calendar', tone: 'blue', sub: `${week.length} payments` })}
      ${kpi({ label: 'Overdue', value: sum(st.overdue, 'amount'), icon: 'alert', tone: st.overdue.length ? 'red' : 'teal', sub: `${st.overdue.length} late` })}
      ${kpi({ label: 'Received this month', value: sum(arr(state.data.receivables).filter(r => r.status === 'received' && String(r.receivedDate).startsWith(t.slice(0, 7))), r => r.receivedAmount ?? r.amount), icon: 'check', tone: 'teal' })}
    </div>
    <div class="grid-3-2"><div>${card({ title: 'Payments', pad: false, actions: html`<input class="sel" placeholder="Search…" value="${f.q}" id="rcvQ" data-input="rcv-q" style="width:160px">`, body: html`
      <div style="padding:10px 14px 0">${tabs([{ value: 'expected', label: 'Expected', count: st.expected.length }, { value: 'received', label: 'Received' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }], f.tab, 'rcv-tab')}</div>
      <div class="ap-list" style="padding:10px 14px 14px">${list.length ? list.slice(0, 200).map(row) : empty(f.tab === 'expected' ? 'No payments expected — add the cheques customers promised' : 'Nothing here', 'moneyIn')}</div>` })}</div>
    <div>${card({ title: 'How customers pay', icon: 'users', sub: 'learned from received payments', body: Object.values(custs).length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Customer</th><th class="num">Open</th><th>Usual delay</th></tr></thead><tbody>${Object.values(custs).sort((a, b) => b.open - a.open).slice(0, 15).map(c => html`<tr><td><b>${c.n}</b><small class="muted"> · ${c.got} paid</small></td><td class="num">${money(c.open)}</td><td>${c.got < 2 ? html`<span class="muted">learning…</span>` : c.delay ? badge(`${c.delay} days late`, c.delay > 5 ? 'red' : 'amber') : badge('on time', 'green')}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">After two received payments from a customer, the system learns how late they usually pay and plans with that.</p>` })}</div></div>`;
}

export function receivableForm(id, preset = {}) {
  const ex = id ? byId('receivables', id) : null;
  const r = ex ? { ...ex } : makeReceivable({ bankId: preset.bankId || E.banks()[0]?.id, expectedDate: preset.date || shiftDate(today(), 7) });
  const names = [...new Set(arr(state.data.receivables).map(x => x.customer).filter(Boolean))];
  const m = modal({ title: ex ? 'Edit expected payment' : 'Expect a payment', icon: 'moneyIn', body: html`<form id="rF">
    ${field({ label: 'Customer', name: 'customer', value: r.customer, required: true, attrs: 'list="rcvCust" autocomplete="off"' })}<datalist id="rcvCust">${names.map(n => html`<option value="${n}">`)}</datalist>
    <div class="grid-2">${field({ label: 'Amount', name: 'amount', type: 'number', value: r.amount || '', prefix: 'Rs.', required: true, step: '0.01' })}${field({ label: 'Expected on', name: 'expectedDate', type: 'date', value: r.expectedDate, required: true })}</div>
    <div class="grid-2">${selectField({ label: 'Into bank', name: 'bankId', value: r.bankId, options: E.banks().map(b => ({ value: b.id, label: b.name })) })}${selectField({ label: 'How', name: 'method', value: r.method, options: [{ value: 'cheque', label: 'Customer cheque' }, { value: 'transfer', label: 'Bank transfer' }, { value: 'cash', label: 'Cash deposit' }] })}</div>
    ${field({ label: 'Reference (cheque no. / invoice)', name: 'reference', value: r.reference })}
    ${textareaField({ label: 'Notes', name: 'notes', value: r.notes, rows: 2 })}</form>`,
    footer: html`${btn('Cancel', { act: 'close-modal', tone: 'ghost' })}${btn('Save', { act: 'rcv-save', tone: 'primary', ic: 'save' })}` });
  actions({ 'rcv-save': async () => {
    const F2 = m.$('#rF'), d = readForm(F2);
    if (!String(d.customer).trim()) return invalid(F2, 'customer', 'Who is paying?');
    if (!(num(d.amount) > 0)) return invalid(F2, 'amount', 'Enter the amount');
    const doc = makeReceivable(Object.assign({}, r, d, { customer: String(d.customer).trim(), amount: num(d.amount) }));
    await save('receivables', doc, { summary: `${ex ? 'Updated' : 'Expecting'} ${money(doc.amount)} from ${doc.customer} on ${doc.expectedDate}` });
    m.close(); toast('Saved — included in the forecast', 'success');
  } });
}

function receivedDialog(r) {
  const m = modal({ title: `Received from ${r.customer}`, icon: 'check', body: html`<form id="gF">
    <div class="grid-2">${field({ label: 'Amount received', name: 'amt', type: 'number', value: r.amount, prefix: 'Rs.', step: '0.01' })}${field({ label: 'Date', name: 'date', type: 'date', value: today() })}</div>
    ${selectField({ label: 'Into bank', name: 'bankId', value: r.bankId, options: E.banks().map(b => ({ value: b.id, label: b.name })) })}
    ${selectField({ label: 'Bank entry', name: 'entry', value: r.method === 'cheque' ? 'floating' : 'cleared', options: [{ value: 'floating', label: 'Customer cheque deposited — floating until it clears' }, { value: 'cleared', label: 'Money is already in the bank' }, { value: 'none', label: 'Don\'t create a bank entry (I record it myself)' }] })}
    <p class="muted small">If less than expected, the rest stays as a new expected payment.</p></form>`,
    footer: html`${btn('Cancel', { act: 'close-modal', tone: 'ghost' })}${btn('Mark received', { act: 'rcv-do', tone: 'green', ic: 'check' })}` });
  actions({ 'rcv-do': async () => {
    const d = readForm(m.$('#gF')), amt = num(d.amt);
    if (!(amt > 0)) return toast('Enter the amount received', 'error');
    const doc = { ...r, status: 'received', receivedDate: d.date, receivedAmount: amt, bankId: d.bankId };
    const items = [];
    if (d.entry !== 'none') {
      const a = makeBankAdjustment({ bankId: d.bankId, date: d.date, type: r.method === 'cheque' ? 'party_cheque' : 'deposit', direction: 'credit', amount: amt, reason: `From ${r.customer}`, reference: r.reference });
      if (r.method === 'cheque') { a.status = d.entry === 'floating' ? 'floating' : 'cleared'; a.partyName = r.customer; if (d.entry !== 'floating') a.clearedAt = nowISO(); }
      a.receivableId = r.id; doc.adjId = a.id;
      items.push({ col: 'bankAdjustments', doc: a, silent: true });
    }
    items.unshift({ col: 'receivables', doc, action: 'received', summary: `Received ${money(amt)} from ${r.customer}` });
    const rest = addM(r.amount, -amt);
    if (rest > 0) items.push({ col: 'receivables', doc: makeReceivable({ customer: r.customer, amount: rest, expectedDate: shiftDate(d.date, 7), bankId: r.bankId, method: r.method, reference: r.reference, notes: `Balance of ${money(r.amount)}` }), summary: `Balance ${money(rest)} still expected from ${r.customer}` });
    await saveMany(items); m.close(); toast(rest > 0 ? `Received — ${money(rest)} still expected` : 'Received', 'success');
  } });
}

page({ id: 'receivables', title: 'Money in', icon: 'moneyIn', group: 'Money', order: 22, render, keywords: 'receivable customer expected deposit incoming' });
actions({
  'rcv-new': () => receivableForm(null),
  'rcv-tab': v => { F().tab = v; emit('rerender'); },
  'rcv-q': v => { F().q = v; emit('rerender'); },
  'rcv-got': id => receivedDialog(byId('receivables', id)),
  'rcv-menu': (id, el) => { const r = byId('receivables', id); popMenu(el, [
    { label: 'Edit', icon: 'edit', onClick: () => receivableForm(id) },
    r.status === 'expected' && { label: 'Cancel (not coming)', icon: 'x', onClick: () => save('receivables', { ...r, status: 'cancelled' }, { summary: `Cancelled expected ${money(r.amount)} from ${r.customer}` }) },
    r.status !== 'expected' && { label: 'Back to expected', icon: 'rotate', onClick: () => save('receivables', { ...r, status: 'expected', receivedDate: null, receivedAmount: null }, { summary: `Re-opened ${r.customer}` }) },
    can('delete') && { label: 'Delete', icon: 'trash', tone: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Delete this expected payment?', tone: 'danger', ok: 'Delete' })) remove('receivables', id); } }
  ].filter(Boolean)); }
});
