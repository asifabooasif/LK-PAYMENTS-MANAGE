/* ════════════════════════════════════════════════════════════════════
   BANKS — account cards with live bank/book/floating balances,
   balance history chart, per-bank detail, add / edit accounts.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams, go } from '../core/router.js';
import { state, byId, can } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, compact } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, modal, confirmDialog, field, selectField, textareaField, toggleField, readForm, invalid, empty, pageHead, card, btn, kpi, table, statusBadge, badge } from '../core/ui.js';
import { save, remove } from '../core/db.js';
import { makeBank } from '../core/models.js';
import { areaChart, sparkline, donut, PALETTE } from '../core/charts.js';
import * as E from '../core/engine.js';

export function balanceHistory(bankId, days = 60) {
  const from = shiftDate(today(), -days);
  const st = E.statement(bankId, from, today());
  if (!st) return [];
  const byDay = {};
  st.rows.forEach(r => { if (!r.info) byDay[r.date] = r.balance; });
  const out = []; let last = st.opening;
  for (let i = 0; i <= days; i++) { const d = shiftDate(from, i); if (byDay[d] !== undefined) last = byDay[d]; out.push({ date: d, v: last }); }
  return out;
}

function bankCard(b, i) {
  const bal = E.balances(b.id);
  const hist = balanceHistory(b.id, 45).map(p => p.v);
  const books = E.booksForBank(b.id);
  const leaves = sum(books, bk => E.bookSummary(bk).available);
  const low = num(b.minBalance) && bal.book < num(b.minBalance);
  return html`<div class="bank-card ${b.active === false ? 'inactive' : ''}" style="--bk:${b.color || PALETTE[i % 8]};--i:${i}" data-act="bank-open" data-id="${b.id}">
    <div class="bkc-top"><div class="bkc-logo">${icon('bank', 18)}</div><div class="bkc-t"><b>${b.name}</b><span>${b.bankName || ''}${b.branch ? ' · ' + b.branch : ''}</span></div>${b.active === false ? badge('inactive', 'gray') : ''}${low ? badge('below min', 'red') : ''}</div>
    <div class="bkc-bal"><small>Bank balance</small><b data-count="${bal.bank}" data-money="1">${money(bal.bank)}</b></div>
    <div class="bkc-spark">${sparkline(hist, 'rgba(255,255,255,.95)', 240, 40)}</div>
    <div class="bkc-grid">
      <div title="${money(bal.book)}"><small>Book</small><b class="${bal.book < 0 ? 'neg' : ''}">${compact(bal.book)}</b></div>
      <div title="${money(bal.floatingOut)}"><small>Floating out</small><b>${compact(bal.floatingOut)}</b></div>
      <div title="${money(bal.floatingIn)}"><small>Coming in</small><b>${compact(bal.floatingIn)}</b></div>
      <div><small>Leaves left</small><b>${leaves}</b></div>
    </div>
    <div class="bkc-acc mono">${b.accountNo ? '•••• ' + String(b.accountNo).slice(-4) : ''}<span>${(b.accountType || '').toUpperCase()}</span></div>
  </div>`;
}

function renderList(params) {
  if (params.id) return renderDetail(params.id);
  if (params.new) setTimeout(() => { setParams({ new: '' }); openBankForm(); }, 30);
  const list = E.banks(true);
  const tot = E.totals();
  const active = list.filter(b => b.active !== false);
  return html`
    ${pageHead({ title: 'Bank accounts', icon: 'bank', sub: `${active.length} active accounts`, actions: can('write') ? btn('Add account', { act: 'bank-new', tone: 'primary', ic: 'plus' }) : '' })}
    <div class="kpi-grid">
      ${kpi({ label: 'Total bank balance', value: tot.bank, icon: 'bank', tone: 'violet' })}
      ${kpi({ label: 'Total book balance', value: tot.book, icon: 'book', tone: tot.book < 0 ? 'red' : 'green' })}
      ${kpi({ label: 'Floating out (issued)', value: tot.floatingOut, icon: 'moneyOut', tone: 'amber' })}
      ${kpi({ label: 'Projected after all open cheques', value: tot.projected, icon: 'target', tone: tot.projected < 0 ? 'red' : 'blue' })}
    </div>
    ${list.length ? html`<div class="bank-grid">${list.map(bankCard)}</div>` : card({ body: empty('No bank accounts yet', 'bank', can('write') ? btn('Add your first account', { act: 'bank-new', tone: 'primary', ic: 'plus' }) : '') })}
    ${active.length > 1 ? card({ title: 'Where the money is', icon: 'pie', body: donut({ items: active.map((b, i) => ({ label: b.name, value: Math.max(0, E.balances(b.id).bank), color: b.color || PALETTE[i % 8] })), center: compact(Math.max(0, tot.bank)), centerSub: 'bank total' }) }) : ''}`;
}

function renderDetail(id) {
  const b = byId('banks', id);
  if (!b) return html`${pageHead({ title: 'Bank not found', icon: 'bank' })}`;
  const bal = E.balances(id);
  const hist = balanceHistory(id, 90);
  const fc = E.forecast(id, 45);
  const books = arr(state.data.chequeBooks).filter(x => x.bankId === id);
  const open = arr(state.data.cheques).filter(c => c.bankId === id && E.OPEN.includes(c.status)).sort((a, c) => a.chequeDate.localeCompare(c.chequeDate));
  const st = E.statement(id, shiftDate(today(), -30), today());
  return html`
    <div class="detail-hero" style="--bk:${b.color || '#7c5cff'}">
      <a class="back" href="#/banks">${icon('arrowLeft', 16)} All accounts</a>
      <div class="dh-row"><div class="dh-logo">${icon('bank', 26)}</div><div><h1>${b.name}</h1><p>${b.bankName} ${b.branch ? '· ' + b.branch : ''} · <span class="mono">${b.accountNo || ''}</span></p></div>
        <div class="ph-actions">${can('write') ? html`${btn('Adjustment', { act: 'go-adj', id: b.id, ic: 'wrench' })}${btn('Edit', { act: 'bank-edit', id: b.id, ic: 'edit' })}` : ''}${btn('Statement', { act: 'go-statement', id: b.id, ic: 'file', tone: 'primary' })}</div></div>
    </div>
    <div class="kpi-grid">
      ${kpi({ label: 'Bank balance', value: bal.bank, icon: 'bank', tone: 'violet', sub: `Opening ${money(bal.opening)} on ${dateFmt(b.openingDate)}` })}
      ${kpi({ label: 'Book balance', value: bal.book, icon: 'book', tone: bal.book < 0 ? 'red' : 'green', sub: 'after issued cheques' })}
      ${kpi({ label: 'Floating out', value: bal.floatingOut, icon: 'moneyOut', tone: 'amber', sub: `${arr(state.data.cheques).filter(c => c.bankId === id && c.status === 'approved').length} approved, not cleared` })}
      ${kpi({ label: 'Lowest in 45 days', value: fc.lowest.balance, icon: 'trendDown', tone: fc.lowest.balance < 0 ? 'red' : 'blue', sub: `on ${dateFmt(fc.lowest.date, 'dow')}` })}
    </div>
    <div class="grid-2-1">
      ${card({ title: 'Balance — last 90 days · shaded = projected next 45', icon: 'chart', body: areaChart({
        labels: [...hist.map(p => dateFmt(p.date, 'short')), ...fc.series.slice(1).map(p => dateFmt(p.date, 'short'))],
        series: [{ name: 'Balance', color: b.color || '#7c5cff', values: [...hist.map(p => p.v), ...fc.series.slice(1).map(p => p.balance)] }],
        band: [...hist.map(() => false), ...fc.series.slice(1).map(() => true)],
        height: 260, threshold: num(b.minBalance) || undefined
      }) })}
      ${card({ title: 'Cheque books', icon: 'book', actions: can('write') ? btn('', { act: 'go-books', id: b.id, ic: 'plus', size: 'sm', tone: 'ghost' }) : '', body: books.length ? html`<div class="mini-books">${books.map(bk => { const s = E.bookSummary(bk); const pct = s.total ? (s.available / s.total) * 100 : 0; return html`<a class="mb" href="#/books?id=${bk.id}"><div><b>Book ${bk.bookNo}</b><small class="mono">${bk.serialStart}–${bk.serialEnd}</small></div><div class="mb-bar"><i style="width:${pct}%"></i></div><span>${s.available}/${s.total}</span></a>`; })}</div>` : empty('No cheque books', 'book') })}
    </div>
    ${card({ title: 'Open cheques', icon: 'clock', sub: `${open.length} · ${money(sum(open, 'amount'))}`, pad: false, body: table({ id: 'bank-open-' + id, rows: open, rowAct: 'cheque-open', columns: [
      { key: 'chequeDate', label: 'Date', render: c => dateFmt(c.chequeDate) },
      { key: 'chequeNo', label: 'No.', render: c => html`<span class="mono">#${c.chequeNo}</span>` },
      { key: 'payeeName', label: 'Payee' },
      { key: 'status', label: 'Status', render: c => statusBadge(c.status) },
      { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => html`<b>${money(c.amount)}</b>` }
    ], empty: 'No open cheques' }) })}
    ${card({ title: 'Last 30 days movements', icon: 'activity', pad: false, actions: btn('Full statement', { act: 'go-statement', id, size: 'sm', tone: 'ghost', ic: 'arrowRight' }), body: st && st.rows.filter(r => !r.info).length ? table({ id: 'bank-mv-' + id, rows: st.rows.filter(r => !r.info).slice().reverse().map((r, i) => Object.assign({ id: r.id + i }, r)), columns: [
      { key: 'date', label: 'Date', render: r => dateFmt(r.date) },
      { key: 'desc', label: 'Description', render: r => html`<div class="cell-main"><b>${r.desc}</b><small>${r.ref}</small></div>` },
      { key: 'debit', label: 'Debit', align: 'right', render: r => r.debit ? html`<span class="txt-red">${money(r.debit)}</span>` : '' },
      { key: 'credit', label: 'Credit', align: 'right', render: r => r.credit ? html`<span class="txt-green">${money(r.credit)}</span>` : '' },
      { key: 'balance', label: 'Balance', align: 'right', render: r => html`<b>${money(r.balance)}</b>` }
    ] }) : empty('No movements in the last 30 days', 'activity') })}`;
}

export function openBankForm(id) {
  if (!can('write')) return toast('Read-only role', 'error');
  const ex = id ? byId('banks', id) : null;
  const b = ex ? JSON.parse(JSON.stringify(ex)) : makeBank({});
  const hasTx = ex && (arr(state.data.cheques).some(c => c.bankId === id) || arr(state.data.bankAdjustments).some(a => a.bankId === id));
  const m = modal({
    title: ex ? `Edit ${b.name}` : 'Add bank account', icon: 'bank', size: 'lg',
    body: html`<form id="bkForm" class="form-grid">
      <div class="grid-2">
        ${field({ label: 'Account nickname', name: 'name', value: b.name, required: true, placeholder: 'e.g. NDB Current' })}
        ${field({ label: 'Bank', name: 'bankName', value: b.bankName, placeholder: 'e.g. NDB, HNB, Sampath', list: 'bankNames' })}
      </div>
      <datalist id="bankNames">${['NDB', 'HNB', 'Sampath', 'Commercial', 'BOC', "People's Bank", 'Seylan', 'DFCC', 'NSB', 'Pan Asia', 'Union Bank', 'Nations Trust', 'Amana'].map(n => html`<option value="${n}">`)}</datalist>
      <div class="grid-3">
        ${field({ label: 'Branch', name: 'branch', value: b.branch })}
        ${field({ label: 'Account number', name: 'accountNo', value: b.accountNo })}
        ${selectField({ label: 'Type', name: 'accountType', value: b.accountType, options: [{ value: 'current', label: 'Current' }, { value: 'savings', label: 'Savings' }, { value: 'od', label: 'Overdraft' }, { value: 'other', label: 'Other' }] })}
      </div>
      <div class="grid-3">
        ${field({ label: 'Opening balance', name: 'openingBalance', type: 'number', step: '0.01', value: b.openingBalance, hint: hasTx ? 'Changing this shifts every running balance' : '' })}
        ${field({ label: 'Opening date', name: 'openingDate', type: 'date', value: b.openingDate })}
        ${field({ label: 'Minimum balance alert', name: 'minBalance', type: 'number', step: '0.01', value: b.minBalance || '', hint: 'Guardian warns before you go below' })}
      </div>
      <div class="grid-3">
        <label class="field"><span>Card colour</span><div class="swatches">${['#7c5cff', '#4f46e5', '#0ea5e9', '#14b8a6', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#334155'].map(c => html`<label class="sw" style="--c:${c}"><input type="radio" name="color" value="${c}" ${raw(b.color === c ? 'checked' : '')}><i></i></label>`)}<label class="sw custom"><input type="color" name="colorCustom" value="${b.color}"></label></div></label>
        ${field({ label: 'SWIFT', name: 'swift', value: b.swift })}
        ${toggleField({ label: 'Active', name: 'active', checked: b.active !== false, hint: 'Inactive accounts are hidden from forms' })}
      </div>
      ${textareaField({ label: 'Notes', name: 'notes', value: b.notes, rows: 2 })}
    </form>`,
    footer: html`${ex && can('delete') ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="bkDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn('Save', { tone: 'primary', ic: 'save', attrs: 'id="bkSave"' })}`
  });
  const F = m.$('#bkForm');
  F.querySelector('[name=colorCustom]').addEventListener('input', () => F.querySelectorAll('[name=color]').forEach(r => r.checked = false));
  m.$('#bkSave').onclick = async () => {
    const d = readForm(F);
    if (!d.name) return invalid(F, 'name', 'Name is required');
    const color = F.querySelector('[name=color]:checked')?.value || d.colorCustom || b.color;
    delete d.colorCustom;
    const doc = makeBank(Object.assign({}, b, d, { color, openingBalance: num(d.openingBalance), minBalance: num(d.minBalance) }));
    m.close();
    await save('banks', doc);
    toast(ex ? 'Account updated' : 'Account added', 'success');
  };
  m.$('#bkDel')?.addEventListener('click', async () => {
    if (hasTx) return toast('This account has cheques or adjustments — mark it inactive instead', 'warn', 5000);
    if (!await confirmDialog({ title: `Delete ${b.name}?`, message: 'It moves to Trash.', ok: 'Delete', tone: 'danger' })) return;
    m.close(); await remove('banks', b.id); go('banks');
  });
}

page({ id: 'banks', title: 'Bank accounts', navTitle: 'Banks', icon: 'bank', group: 'Money', order: 10, render: renderList, keywords: 'balance account' });
actions({
  'bank-new': () => openBankForm(),
  'bank-edit': id => openBankForm(id),
  'bank-open': id => go('banks', { id }),
  'go-statement': id => go('statement', { bank: id }),
  'go-adj': id => go('adjustments', { new: 1, bank: id }),
  'go-books': id => go('books', { new: 1, bank: id })
});
