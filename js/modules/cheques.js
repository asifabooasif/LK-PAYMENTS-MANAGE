/* ════════════════════════════════════════════════════════════════════
   CHEQUES — register (table / board / cards), smart form, detail
   drawer with timeline, every lifecycle action, batch writer.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams, go } from '../core/router.js';
import { state, byId, filters, emit, can, on } from '../core/store.js';
import { html, raw, esc, money, num, arr, sum, addM, today, shiftDate, dateFmt, dateTimeFmt, numberToWords, relDays, fuzzy, toCSV, download, monthEnd, diffDays, compact, timeAgo } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CHEQUE_STATUS, PAYEE_TYPES, SETTLE_METHODS } from '../config.js';
import {
  $, toast, actions, modal, drawer, closeDrawer, confirmDialog, promptDialog, choiceDialog, popMenu, field, selectField, textareaField,
  readForm, invalid, statusBadge, badge, empty, pageHead, card, btn, table, selection, segmented, afterRender, kpi
} from '../core/ui.js';
import { save, saveMany, remove, loadLogs } from '../core/db.js';
import { makeCheque, makePayee, makeBankAdjustment } from '../core/models.js';
import * as E from '../core/engine.js';

/* ════════════ LIST PAGE ════════════ */
const STATUS_TABS = [
  { value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' }, { value: 'pending_approval', label: 'Pending' }, { value: 'approved', label: 'Approved' },
  { value: 'onhold', label: 'On hold' }, { value: 'cleared', label: 'Cleared' }, { value: 'settled', label: 'Settled directly' },
  { value: 'bounced', label: 'Bounced' }, { value: 'closed', label: 'Void / Cancelled' }
];
function statusMatch(c, s) {
  if (s === 'all') return true;
  if (s === 'open') return E.OPEN.includes(c.status);
  if (s === 'onhold') return E.isHeld(c);
  if (s === 'closed') return ['void', 'cancelled', 'stopped', 'reissued'].includes(c.status);
  return c.status === s;
}
export function filteredCheques(f) {
  return arr(state.data.cheques).filter(c =>
    (!f.bank || f.bank === 'all' || c.bankId === f.bank) &&
    (!f.from || c.chequeDate >= f.from) && (!f.to || c.chequeDate <= f.to) &&
    (!f.payee || c.payeeId === f.payee) &&
    (!f.q || fuzzy(`${c.chequeNo} ${c.payeeName} ${c.memo} ${c.notes} ${c.amount} ${E.bankName(c.bankId)}`, f.q)));
}

function chequeColumns() {
  return [
    { key: 'chequeNo', label: 'Cheque', render: c => html`<div class="cell-main"><b class="mono">#${c.chequeNo || '—'}</b><small>${E.bankName(c.bankId)}</small></div>` },
    { key: 'chequeDate', label: 'Date', render: c => html`<div class="cell-main"><span>${dateFmt(c.chequeDate)}</span><small class="${c.chequeDate < today() && E.OPEN.includes(c.status) ? 'txt-red' : ''}">${E.OPEN.includes(c.status) ? relDays(c.chequeDate) : ''}</small></div>` },
    { key: 'payeeName', label: 'Payee', render: c => html`<div class="cell-main"><b>${c.payeeName || '—'}</b>${c.memo ? html`<small>${c.memo}</small>` : ''}</div>` },
    { key: 'status', label: 'Status', render: c => html`${statusBadge(c.status)}${E.isHeld(c) ? badge(E.holdUntil(c) === '9999-12-31' ? 'on hold' : 'hold → ' + dateFmt(E.holdUntil(c), 'short'), 'amber', 'pause') : ''}${c.handedOverAt && E.OPEN.includes(c.status) ? badge('handed over', 'teal', 'user') : ''}${c.bankPendingRecredit && !c.bankRecredited ? badge('re-credit due', 'amber') : ''}${c.approvalStage === 'awaiting_second' ? badge('2nd approval', 'violet', 'users') : ''}${c.recurringId && !c.chequeNo ? badge('recurring', 'blue', 'rotate') : ''}` },
    { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => html`<b class="amt">${money(c.amount)}</b>` },
    { key: '_a', label: '', sort: false, cls: 'actions', render: c => html`<div class="row-acts" data-stop>${quickAction(c)}<button class="icon-btn sm" data-act="cheque-menu" data-id="${c.id}" data-stop title="More">${icon('more', 16)}</button></div>` }
  ];
}
function quickAction(c) {
  if (!can('approve') && !can('write')) return '';
  if (c.status === 'pending_approval' || (c.status === 'scheduled' && c.chequeDate <= today())) return btn('Approve', { act: 'cheque-approve', id: c.id, tone: 'primary', size: 'xs', ic: 'check', attrs: 'data-stop' });
  if (c.status === 'approved') return btn('Clear', { act: 'cheque-clear', id: c.id, tone: 'green', size: 'xs', ic: 'checkCircle', attrs: 'data-stop' });
  if (c.status === 'draft') return btn('Schedule', { act: 'cheque-schedule', id: c.id, size: 'xs', ic: 'calendar', attrs: 'data-stop' });
  return '';
}

function renderList(params) {
  if (params.batch) { setTimeout(() => { setParams({ batch: '' }); openBatchWriter(); }, 30); }
  if (params.new) { setTimeout(() => { setParams({ new: '' }); openChequeForm(null, { payeeId: params.payee, bankId: params.bank }); }, 30); }
  if (params.id) { setTimeout(() => { setParams({ id: '' }); openChequeDetail(params.id); }, 30); }
  const f = filters('cheques', { status: 'open', bank: 'all', q: '', from: '', to: '', view: 'table', payee: '' });
  if (params.status) f.status = params.status;
  if (params.payee) f.payee = params.payee;
  const base = filteredCheques(f);
  const counts = Object.fromEntries(STATUS_TABS.map(t => [t.value, base.filter(c => statusMatch(c, t.value)).length]));
  const list = base.filter(c => statusMatch(c, f.status)).sort((a, b) => f.status === 'open' || f.status === 'scheduled' || f.status === 'pending_approval'
    ? String(a.chequeDate).localeCompare(String(b.chequeDate)) : String(b.chequeDate).localeCompare(String(a.chequeDate)));
  const total = sum(list, 'amount');
  const sel = selection('cheques');
  const payee = f.payee ? byId('payees', f.payee) : null;

  return html`
    ${pageHead({
      title: 'Cheques', icon: 'cheque', sub: `${list.length} cheques · ${money(total)}`,
      actions: html`${btn('Export', { act: 'cheques-export', ic: 'download', tone: 'ghost' })}${can('write') ? btn('Batch writer', { act: 'cheque-batch', ic: 'layers', tone: 'ghost' }) : ''}${can('write') ? btn('New cheque', { act: 'new-cheque', ic: 'plus', tone: 'primary' }) : ''}`
    })}
    <div class="toolbar">
      <div class="search-box">${icon('search', 16)}<input type="search" id="chqQ" placeholder="Search cheque no, payee, memo, amount…" value="${f.q}" data-input="cheques-q"></div>
      <select data-change="cheques-bank" class="sel">${[html`<option value="all">All banks</option>`, ...E.banks(true).map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)]}</select>
      <div class="date-range"><input type="date" value="${f.from}" data-change="cheques-from" title="From"><span>→</span><input type="date" value="${f.to}" data-change="cheques-to" title="To"></div>
      ${segmented('view', [{ value: 'table', label: '', icon: 'list' }, { value: 'board', label: '', icon: 'grid' }], f.view, 'cheques-view')}
      ${f.q || f.from || f.to || f.bank !== 'all' || f.payee ? btn('Clear', { act: 'cheques-reset', ic: 'x', tone: 'ghost', size: 'sm' }) : ''}
    </div>
    ${payee ? html`<div class="chip-filter">${icon('user', 14)} Payee: <b>${payee.name}</b> <button class="icon-btn xs" data-act="cheques-clear-payee">${icon('x', 12)}</button></div>` : ''}
    ${f.view === 'board' ? board(base) : html`
      <div class="tabs-scroll">${STATUS_TABS.map(t => html`<button class="pill ${f.status === t.value ? 'on' : ''}" data-act="cheques-status" data-id="${t.value}">${t.label}<em>${counts[t.value]}</em></button>`)}</div>
      ${sel.size ? html`<div class="bulk-bar">${icon('check', 16)}<b>${sel.size} selected</b> · ${money(sum(arr(state.data.cheques).filter(c => sel.has(c.id)), 'amount'))}
        <span class="grow"></span>
        ${can('approve') ? btn('Approve', { act: 'bulk-approve', ic: 'check', size: 'sm', tone: 'primary' }) : ''}
        ${can('approve') ? btn('Mark cleared', { act: 'bulk-clear', ic: 'checkCircle', size: 'sm', tone: 'green' }) : ''}
        ${can('write') ? btn('Hold', { act: 'bulk-hold', ic: 'pause', size: 'sm' }) : ''}
        ${btn('Print', { act: 'bulk-print', ic: 'printer', size: 'sm' })}
        ${btn('Export', { act: 'bulk-export', ic: 'download', size: 'sm' })}
        ${can('delete') ? btn('', { act: 'bulk-delete', ic: 'trash', size: 'sm', tone: 'danger', title: 'Delete' }) : ''}
        ${btn('', { act: 'bulk-none', ic: 'x', size: 'sm', tone: 'ghost', title: 'Clear selection' })}</div>` : ''}
      ${card({ pad: false, body: table({
        id: 'cheques', columns: chequeColumns(), rows: list, rowAct: 'cheque-open', selectable: true,
        rowCls: c => c.status === 'bounced' ? 'row-red' : (E.OPEN.includes(c.status) && c.chequeDate < today() ? 'row-warn' : ''),
        empty: f.q ? 'No cheques match your search' : 'No cheques in this view',
        foot: html`<tr><td colspan="5" class="num">Total (${list.length})</td><td class="num"><b>${money(total)}</b></td><td></td></tr>`
      }) })}`}`;
}

function board(base) {
  const cols = [
    { s: 'draft', t: 'Draft' }, { s: 'scheduled', t: 'Scheduled' }, { s: 'pending_approval', t: 'Pending approval' },
    { s: 'approved', t: 'Issued · floating' }, { s: 'hold', t: 'On hold' }, { s: 'cleared', t: 'Cleared / settled (30d)' }
  ];
  const cut = shiftDate(today(), -30);
  return html`<div class="board">${cols.map(col => {
    let items = col.s === 'hold' ? base.filter(E.isHeld) : col.s === 'cleared' ? base.filter(c => c.status === 'cleared' || c.status === 'settled') : base.filter(c => c.status === col.s && !E.isHeld(c));
    if (col.s === 'cleared') items = items.filter(c => String(c.clearedAt || c.settlement?.date || c.chequeDate).slice(0, 10) >= cut);
    items.sort((a, b) => String(a.chequeDate).localeCompare(String(b.chequeDate)));
    return html`<div class="board-col" data-status="${col.s}">
      <div class="board-h">${col.s === 'hold' ? badge('hold', 'amber', 'pause') : statusBadge(col.s)}<span>${col.t}</span><em>${items.length}</em></div>
      <div class="board-sum">${money(sum(items, 'amount'))}</div>
      <div class="board-list">${items.slice(0, 80).map((c, i) => html`
        <div class="bcard" style="--i:${Math.min(i, 12)}" data-act="cheque-open" data-id="${c.id}">
          <div class="bc-top"><b class="mono">#${c.chequeNo || '—'}</b><span class="${c.chequeDate < today() && E.OPEN.includes(c.status) ? 'txt-red' : 'muted'}">${dateFmt(c.chequeDate, 'short')}</span></div>
          <div class="bc-payee">${c.payeeName || '—'}</div>
          <div class="bc-bot"><span class="muted">${E.bankName(c.bankId)}</span><b>${money(c.amount)}</b></div>
          <div class="bc-act" data-stop>${quickAction(c)}</div>
        </div>`)}${items.length > 80 ? html`<div class="muted small center">+${items.length - 80} more</div>` : ''}${!items.length ? html`<div class="board-empty">Empty</div>` : ''}</div>
    </div>`;
  })}</div>`;
}

page({ id: 'cheques', title: 'Cheques', icon: 'cheque', group: 'Main', order: 20, render: renderList, keywords: 'register list write' });

/* ════════════ FORM ════════════ */
function bookOptions(bankId) {
  return E.booksForBank(bankId).map(b => { const s = E.bookSummary(b); return { value: b.id, label: `Book ${b.bookNo} · ${s.available} left (${b.serialStart}–${b.serialEnd})`, disabled: false }; });
}
function leafOptions(book, currentIdx) {
  if (!book) return [];
  return arr(book.leaves).map((l, i) => ({ l, i })).filter(x => x.l.status === 'available' || x.i === currentIdx)
    .map(x => ({ value: String(x.i), label: x.l.serial + (x.i === currentIdx ? ' (current)' : '') }));
}

export function openChequeForm(id, preset = {}) {
  if (!can('write')) return toast('Your role is read-only', 'error');
  const banks = E.banks();
  if (!banks.length) { toast('Add a bank account first', 'warn'); return go('banks', { new: 1 }); }
  const ex = id ? byId('cheques', id) : null;
  const c = ex ? JSON.parse(JSON.stringify(ex)) : makeCheque({
    bankId: preset.bankId || (preset.payeeId && byId('payees', preset.payeeId)?.defaultBankId) || banks[0].id,
    payeeId: preset.payeeId || null, payeeName: preset.payeeId ? byId('payees', preset.payeeId)?.name : '',
    amount: preset.amount || 0, chequeDate: preset.date || today(), status: 'scheduled'
  });
  const isEdit = !!ex;
  const locked = isEdit && ['cleared', 'bounced', 'void', 'cancelled'].includes(ex.status);
  let manualNo = isEdit && (c.leafId === null || c.leafId === undefined);
  const payees = arr(state.data.payees).filter(p => p.active !== false).sort((a, b) => a.name.localeCompare(b.name));

  const m = modal({
    title: isEdit ? `Edit cheque #${c.chequeNo || ''}` : 'Write a cheque', icon: 'cheque', size: 'xl',
    sub: isEdit ? html`${statusBadge(c.status)} created ${timeAgo(c.createdAt)} by ${c.createdBy}` : 'Pick a leaf, payee and amount — balances update live',
    body: html`
    <form class="chq-form" id="chqForm" autocomplete="off">
      ${locked ? '' : html`<div class="quick-fill"><button type="button" class="btn sm ghost" id="qfVoice">${icon('activity', 15)}<span>Say it</span></button><label class="btn sm ghost">${icon('upload', 15)}<span>Read from photo</span><input type="file" accept="image/*" capture="environment" id="qfPhoto" hidden></label><small class="muted" id="qfMsg">e.g. “Pay Nimal Traders one lakh twenty five thousand on the 15th”</small></div>`}
      <div class="chq-cols">
        <div class="chq-main">
          <div class="grid-3">
            ${selectField({ label: 'Bank account', name: 'bankId', value: c.bankId, options: E.banks(true).filter(b => b.active !== false || b.id === c.bankId).map(b => ({ value: b.id, label: b.name })), required: true })}
            <div id="bookWrap"></div>
            <div id="leafWrap"></div>
          </div>
          <div class="grid-2">
            <label class="field"><span>Payee<i class="req">*</i></span>
              <div class="input-wrap"><input name="payeeName" id="f_payeeName" list="payeeList" value="${c.payeeName}" placeholder="Start typing a name…" required></div>
              <datalist id="payeeList">${payees.map(p => html`<option value="${p.name}">${PAYEE_TYPES[p.type]?.label || ''}${p.phone ? ' · ' + p.phone : ''}</option>`)}</datalist>
              <small class="hint" id="payeeHint"></small>
            </label>
            ${selectField({ label: 'Payee type', name: 'payeeType', value: c.payeeType, options: Object.entries(PAYEE_TYPES).map(([k, v]) => ({ value: k, label: v.label })) })}
          </div>
          <div class="amount-box">
            <label class="field big"><span>Amount<i class="req">*</i></span>
              <div class="input-wrap has-prefix"><em class="prefix">${state.settings?.currency?.symbol || 'Rs.'}</em><input name="amount" id="f_amount" type="number" step="0.01" min="0" value="${c.amount || ''}" placeholder="0.00" ${raw(locked ? 'readonly' : '')} required></div>
            </label>
            <div class="words" id="amtWords">${c.amount ? numberToWords(c.amount) : 'Amount in words appears here'}</div>
          </div>
          <div class="grid-2">
            <div>
              ${field({ label: 'Cheque date', name: 'chequeDate', type: 'date', value: c.chequeDate, required: true })}
              <div class="chips" id="dateChips">${[['Today', 0], ['+7d', 7], ['+14d', 14], ['+30d', 30], ['+45d', 45], ['Month end', 'me']].map(([l, d]) => html`<button type="button" class="chip" data-d="${d}">${l}</button>`)}</div>
              <div id="dateNote" class="date-note"></div>
            </div>
            <div>
              ${field({ label: 'Written on', name: 'writtenDate', type: 'date', value: c.writtenDate })}
              ${selectField({ label: 'Crossing (for printing)', name: 'crossing', value: c.crossing || 'ac_payee', options: [{ value: 'ac_payee', label: 'A/C Payee only' }, { value: 'crossed', label: 'Crossed (& Co.)' }, { value: 'open', label: 'Open / bearer' }] })}
              ${E.controls().signatories.length ? html`<div class="field"><span>Signed by${E.controls().requireSignatory ? html`<i class="req">*</i>` : ''}</span><div class="sig-pick">${E.controls().signatories.map((n, i) => html`<label class="chip ${arr(c.signedBy).includes(n) ? 'on' : ''}"><input type="checkbox" name="sig_${i}" ${raw(arr(c.signedBy).includes(n) ? 'checked' : '')} hidden>${n}</label>`)}</div></div>` : ''}
            </div>
          </div>
          <div class="grid-2">
            ${field({ label: 'Memo / purpose', name: 'memo', value: c.memo, placeholder: 'e.g. Invoice 1234, Dec supplies' })}
            ${textareaField({ label: 'Internal notes', name: 'notes', value: c.notes, rows: 2 })}
          </div>
          ${!isEdit || ['draft', 'scheduled', 'pending_approval'].includes(c.status) ? html`
          <div class="field"><span>Save as</span>
            <div class="status-pick">
              ${[['draft', 'Draft', 'edit', 'Not issued yet'], ['scheduled', 'Scheduled', 'calendar', 'Waits for its date, then asks for approval'], ...(can('approve') ? [['approved', 'Issue now', 'check', 'Approved — deducts book balance']] : [])]
                .map(([v, l, ic, d]) => html`<label class="sp ${c.status === v || (v === 'scheduled' && c.status === 'pending_approval') ? 'on' : ''}"><input type="radio" name="status" value="${v}" ${raw(c.status === v || (v === 'scheduled' && c.status === 'pending_approval') ? 'checked' : '')}>${icon(ic, 18)}<b>${l}</b><small>${d}</small></label>`)}
            </div></div>` : html`<input type="hidden" name="status" value="${c.status}">`}
        </div>
        <aside class="chq-side">
          <div class="mini-cheque" id="miniCheque"></div>
          <div class="impact" id="impact"></div>
          <div id="dupWarn"></div>
        </aside>
      </div>
    </form>`,
    footer: html`${isEdit && can('delete') ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="chqDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn(isEdit ? 'Save changes' : 'Save cheque', { tone: 'primary', ic: 'save', attrs: 'id="chqSave"' })}${!isEdit ? btn('Save & new', { tone: 'ghost', attrs: 'id="chqSaveNew"' }) : ''}`
  });

  const F = m.$('#chqForm');
  const get = n => F.querySelector(`[name="${n}"]`);
  let curBookId = c.bookId, curLeaf = c.leafId;

  function drawBook() {
    const bankId = get('bankId').value;
    const opts = bookOptions(bankId);
    if (!opts.find(o => o.value === curBookId)) {
      const firstWithLeaves = E.booksForBank(bankId).find(b => E.nextLeaf(b));
      curBookId = isEdit && c.bankId === bankId ? c.bookId : (firstWithLeaves?.id || '');
    }
    m.$('#bookWrap').innerHTML = String(opts.length ? selectField({ label: 'Cheque book', name: 'bookId', value: curBookId, options: opts, placeholder: '— No book (manual no.) —' })
      : html`<label class="field"><span>Cheque book</span><div class="no-book">${icon('alert', 15)} No active books · <a href="#/books" data-close-modal>add one</a></div></label>`);
    get('bookId')?.addEventListener('change', e => { curBookId = e.target.value; curLeaf = null; manualNo = !curBookId; drawLeaf(); update(); });
    if (!curBookId) manualNo = true;
    drawLeaf();
  }
  function drawLeaf() {
    const book = byId('chequeBooks', curBookId);
    if (manualNo || !book) {
      m.$('#leafWrap').innerHTML = String(html`${field({ label: 'Cheque no.', name: 'chequeNo', value: c.chequeNo, placeholder: 'e.g. 000123' })}${book ? html`<button type="button" class="linkbtn" id="useLeaf">Pick from book</button>` : ''}`);
      m.$('#useLeaf')?.addEventListener('click', () => { manualNo = false; drawLeaf(); update(); });
    } else {
      const opts = leafOptions(book, c.bookId === book.id ? c.leafId : -1);
      if (curLeaf === null || curLeaf === undefined || !opts.find(o => o.value === String(curLeaf))) curLeaf = opts.length ? +opts[0].value : null;
      m.$('#leafWrap').innerHTML = String(html`${opts.length ? selectField({ label: `Leaf (${opts.length} available)`, name: 'leafId', value: String(curLeaf), options: opts })
        : html`<label class="field"><span>Leaf</span><div class="no-book">${icon('alert', 15)} Book is full</div></label>`}<button type="button" class="linkbtn" id="useManual">Type number instead</button>`);
      get('leafId')?.addEventListener('change', e => { curLeaf = +e.target.value; update(); });
      m.$('#useManual').addEventListener('click', () => { manualNo = true; drawLeaf(); update(); });
    }
  }
  function currentNo() {
    if (manualNo) return get('chequeNo')?.value.trim() || '';
    const book = byId('chequeBooks', curBookId);
    return book && curLeaf !== null ? arr(book.leaves)[curLeaf]?.serial || '' : '';
  }

  function update() {
    const amt = num(get('amount').value);
    const bankId = get('bankId').value;
    const date = get('chequeDate').value || today();
    const name = get('payeeName').value.trim();
    const p = arr(state.data.payees).find(x => x.name.trim().toLowerCase() === name.toLowerCase());
    m.$('#amtWords').textContent = amt ? numberToWords(amt) : 'Amount in words appears here';
    // payee hint
    const st = p ? E.payeeStats(p.id) : null;
    m.$('#payeeHint').innerHTML = p ? String(html`${icon('user', 12)} ${PAYEE_TYPES[p.type]?.label} · ${st.count} cheques · ${money(st.total)}${st.lastDate ? html` · last ${money(st.lastAmount)} on ${dateFmt(st.lastDate)} <button type="button" class="linkbtn" id="useLast">use</button>` : ''}`)
      : (name ? String(html`${icon('plus', 12)} New payee “${name}” will be created`) : '');
    m.$('#useLast')?.addEventListener('click', () => { get('amount').value = st.lastAmount; update(); });
    // date note
    const hol = E.holidaysOn(date), eff = E.nextBusinessDay(date);
    m.$('#dateNote').innerHTML = String(html`${hol.length ? html`<div class="note amber">${icon('calendar', 14)} ${hol.map(h => h.name).join(', ')}</div>` : ''}${eff !== date ? html`<div class="note blue">${icon('info', 14)} Bank closed — clears on <b>${dateFmt(eff, 'dow')}</b></div>` : ''}<div class="note muted">${relDays(date)}</div>`);
    // impact
    const bal = E.balances(bankId);
    const status = F.querySelector('[name=status]:checked')?.value || get('status')?.value;
    const afterBook = addM(bal.book, ex?.status === 'approved' && ex.bankId === bankId ? num(ex.amount) : 0, status === 'approved' ? -amt : 0);
    const aff = amt > 0 ? E.affordability(bankId, amt, date, { excludeId: isEdit ? c.id : null }) : null;
    const best = aff && !aff.ok ? E.bestDate(bankId, amt, date, { excludeId: isEdit ? c.id : null }) : null;
    const two = E.needsTwo({ amount: amt });
    m.$('#impact').innerHTML = String(html`
      <div class="imp-h">${icon('activity', 15)} Can ${E.bankName(bankId)} afford it?</div>
      <div class="imp-row"><span>Bank balance now</span><b>${money(bal.bank)}</b></div>
      <div class="imp-row"><span>Book balance now</span><b>${money(bal.book)}</b></div>
      ${status === 'approved' ? html`<div class="imp-row"><span>Book after issuing</span><b class="${afterBook < 0 ? 'txt-red' : 'txt-green'}">${money(afterBook)}</b></div>` : ''}
      ${aff ? html`<div class="imp-row"><span>Clears on</span><b>${dateFmt(aff.clearsOn, 'dow')}</b></div>
      <div class="imp-row hl"><span>Lowest balance afterwards</span><b class="${aff.ok ? 'txt-green' : 'txt-red'}">${money(aff.lowest.balance)}</b></div>
      <div class="note muted">on ${dateFmt(aff.lowest.date, 'dow')} — counts every cheque, hold, party cheque and expected receipt${aff.floor ? ` · minimum ${money(aff.floor)}` : ''}</div>
      ${aff.ok ? html`<div class="note green">${icon('shieldCheck', 14)} Affordable — stays above ${aff.floor ? 'the minimum' : 'zero'}</div>`
        : html`<div class="note red">${icon('alert', 14)} ${aff.belowZero ? 'Bank goes negative' : 'Drops below the minimum'} by ${money(aff.floor - aff.lowest.balance)}</div>
          ${best?.date ? html`<button type="button" class="btn sm primary" id="useBest" data-d="${best.date}">${icon('calendar', 14)} Use safe date ${dateFmt(best.date, 'dow')}</button>` : html`<div class="note amber">${icon('info', 14)} No safe date in the next 90 days on this bank — try another bank or plan a deposit</div>`}`}` : ''}
      ${two ? html`<div class="note blue">${icon('users', 14)} Above ${money(E.controls().approvalLimit)} — needs two approvers</div>` : ''}`);
    m.$('#useBest')?.addEventListener('click', e => { get('chequeDate').value = e.currentTarget.dataset.d; update(); });
    // payee monthly limit
    const lim = num(p?.monthlyLimit);
    const ym = date.slice(0, 7);
    const monthTot = p ? sum(arr(state.data.cheques).filter(x => x.payeeId === p.id && x.id !== c.id && String(x.chequeDate).startsWith(ym) && !['cancelled', 'void', 'draft'].includes(x.status)), 'amount') : 0;
    const limWarn = lim && addM(monthTot, amt) > lim ? html`<div class="note red">${icon('alert', 14)} Over ${p.name}'s monthly limit: ${money(addM(monthTot, amt))} of ${money(lim)}</div>` : '';
    // duplicates
    const dupes = amt && name ? E.possibleDuplicates({ id: c.id, amount: amt, payeeId: p?.id, payeeName: name, chequeDate: date }) : [];
    const no = currentNo();
    const taken = E.chequeNoTaken(bankId, no, c.id);
    m.$('#dupWarn').innerHTML = String(html`${limWarn}${dupes.length ? html`<div class="note amber">${icon('copy', 14)} Possible duplicate: ${dupes.slice(0, 2).map(d => html`#${d.chequeNo} on ${dateFmt(d.chequeDate)} `)}</div>` : ''}${taken ? html`<div class="note red">${icon('alert', 14)} Cheque #${no} already used (${taken.payeeName})</div>` : ''}`);
    // mini cheque
    const bank = byId('banks', bankId);
    m.$('#miniCheque').innerHTML = String(miniCheque({ bank, no, date, payee: name, amount: amt, crossing: get('crossing').value }));
  }

  drawBook();
  F.addEventListener('input', update);
  F.addEventListener('change', e => {
    if (e.target.name === 'bankId') { curBookId = ''; curLeaf = null; manualNo = false; drawBook(); }
    if (e.target.name === 'status') F.querySelectorAll('.sp').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
    if (e.target.name === 'payeeName') {
      const p = arr(state.data.payees).find(x => x.name.trim().toLowerCase() === e.target.value.trim().toLowerCase());
      if (p) { get('payeeType').value = p.type; if (!isEdit && p.defaultBankId && byId('banks', p.defaultBankId) && get('bankId').value !== p.defaultBankId) { get('bankId').value = p.defaultBankId; curBookId = ''; drawBook(); } }
    }
    update();
  });
  // ── quick fill: voice + photo ──
  const fill = o => {
    if (o.payee) { const want = norm(o.payee); const p = arr(state.data.payees).filter(x => !x.deleted).map(x => ({ x, d: norm(x.name) === want ? 0 : norm(x.name).includes(want) || want.includes(norm(x.name)) ? 1 : 9 })).sort((a, b) => a.d - b.d)[0];
      get('payeeName').value = p && p.d < 9 ? p.x.name : o.payee; get('payeeName').dispatchEvent(new Event('change', { bubbles: true })); }
    if (o.amount) get('amount').value = o.amount;
    if (o.date) get('chequeDate').value = o.date;
    update();
  };
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  m.$('#qfVoice')?.addEventListener('click', async e => {
    const b = e.currentTarget, msg = m.$('#qfMsg'); b.classList.add('rec'); msg.textContent = 'Listening… speak now';
    try { const V = await import('../core/voice.js'); const said = await V.listen({ onInterim: t => msg.textContent = '“' + t + '”' });
      if (!said) { msg.textContent = 'Didn’t catch that — try again'; return; }
      const o = V.parseSpoken(said); fill(o);
      msg.innerHTML = `Heard “${esc(said)}” → <b>${esc(o.payee || '?')}</b> · <b>${o.amount ? money(o.amount) : '?'}</b>${o.date ? ' · ' + dateFmt(o.date, 'short') : ''} — please check`;
    } catch (err) { msg.textContent = err.message; } finally { b.classList.remove('rec'); }
  });
  m.$('#qfPhoto')?.addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return; const msg = m.$('#qfMsg'); msg.textContent = 'Reading the cheque…';
    try { const V = await import('../core/voice.js'); const o = await V.scanCheque(f); fill(o);
      if (o.chequeNo && !locked) { msg.innerHTML = `Read: <b>${esc(o.payee)}</b> · <b>${o.amount ? money(o.amount) : '?'}</b> · no. ${esc(o.chequeNo)}${o.conflict ? ' — <b class="txt-red">figures and words disagree, check!</b>' : ''} — please check every field`; }
      else msg.innerHTML = `Read: <b>${esc(o.payee)}</b> · <b>${o.amount ? money(o.amount) : '?'}</b>${o.conflict ? ' — <b class="txt-red">figures and words disagree!</b>' : ''} — please check`;
    } catch (err) { msg.textContent = err.message; }
  });
  m.$('#dateChips').addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    get('chequeDate').value = b.dataset.d === 'me' ? monthEnd(today()) : shiftDate(today(), +b.dataset.d);
    update();
  });
  update();

  async function doSave(again) {
    const d = readForm(F);
    if (!d.bankId) return invalid(F, 'bankId', 'Choose a bank');
    if (!d.payeeName) return invalid(F, 'payeeName', 'Payee is required');
    if (!(num(d.amount) > 0)) return invalid(F, 'amount', 'Amount must be more than zero');
    if (!d.chequeDate) return invalid(F, 'chequeDate', 'Cheque date is required');
    const no = currentNo();
    const taken = E.chequeNoTaken(d.bankId, no, c.id);
    if (taken && !await confirmDialog({ title: 'Cheque number already used', message: `#${no} is already on a cheque to ${taken.payeeName}. Save anyway?`, ok: 'Save anyway', tone: 'danger' })) return;
    const items = [];
    // payee
    let p = E.ensurePayee(d.payeeName, d.payeeType, d.bankId);
    // leaf bookkeeping
    const newBookId = manualNo ? '' : (curBookId || '');
    const newLeaf = manualNo || !newBookId ? null : curLeaf;
    const leafChanged = !isEdit || ex.bookId !== newBookId || ex.leafId !== newLeaf;
    const books = {};
    const bk = id => books[id] || (books[id] = JSON.parse(JSON.stringify(byId('chequeBooks', id))));
    if (isEdit && leafChanged && ex.bookId && ex.leafId !== null && byId('chequeBooks', ex.bookId)) E.releaseLeaf(bk(ex.bookId), ex.leafId, c.id);
    if (leafChanged && newBookId && newLeaf !== null && byId('chequeBooks', newBookId)) {
      const leaf = bk(newBookId).leaves[newLeaf];
      if (leaf && leaf.status !== 'available' && leaf.chequeId !== c.id) return toast('That leaf was just used — pick another', 'error');
      E.reserveLeaf(bk(newBookId), newLeaf, c.id);
    }
    let status = d.status || c.status;
    if (status === 'scheduled' && d.chequeDate <= today()) status = 'pending_approval';
    const doc = makeCheque(Object.assign({}, c, {
      bankId: d.bankId, bookId: newBookId, leafId: newLeaf, chequeNo: no,
      payeeId: p.id, payeeName: p.name, payeeType: d.payeeType, amount: num(d.amount), amountWords: numberToWords(d.amount),
      chequeDate: d.chequeDate, writtenDate: d.writtenDate || today(), memo: d.memo, notes: d.notes, crossing: d.crossing, status
    }));
    if (isEdit && ['approved', 'cleared', 'bounced', 'settled', 'stopped'].includes(ex.status)) {
      [['amount', num(ex.amount), doc.amount], ['chequeDate', ex.chequeDate, doc.chequeDate], ['payeeName', ex.payeeName, doc.payeeName], ['chequeNo', ex.chequeNo, doc.chequeNo], ['bankId', ex.bankId, doc.bankId]]
        .forEach(([f, a, b]) => E.amend(doc, f, a, b));
    }
    const sigs = E.controls().signatories;
    if (sigs.length) { doc.signedBy = sigs.filter((n, i) => d['sig_' + i]); Object.keys(doc).filter(k => /^sig_\d+$/.test(k)).forEach(k => delete doc[k]); if (E.controls().requireSignatory && !doc.signedBy.length && ['approved'].includes(status)) return toast('Pick who signed the cheque', 'error'); }
    if (status === 'approved' && (!ex || ex.status !== 'approved')) {
      const chk = E.approvalCheck(doc);
      if (!chk.ok) { doc.status = 'pending_approval'; toast(chk.reason + ' Saved as pending.', 'warn', 6000); }
      else { (doc.approvals ||= []).push({ by: state.user.email, at: new Date().toISOString(), role: state.role }); if (chk.final) { doc.approvedAt = new Date().toISOString(); doc.approvedBy = state.user.email; doc.approvalStage = null; } else { doc.status = 'pending_approval'; doc.approvalStage = 'awaiting_second'; toast('First approval recorded — a second person must approve', 'info', 5000); } }
    }
    // payee memory
    p = JSON.parse(JSON.stringify(p)); const isNewP = p.__new; delete p.__new;
    p.lastChequeAmount = doc.amount; p.lastChequeDate = doc.chequeDate;
    if (!isEdit) { p.totalPaid = num(p.totalPaid) + doc.amount; p.chequeCount = num(p.chequeCount) + 1; }
    if (!p.defaultBankId) p.defaultBankId = doc.bankId;
    items.push({ col: 'cheques', doc, summary: `${isEdit ? 'Updated' : 'Wrote'} cheque #${doc.chequeNo} · ${doc.payeeName} · ${money(doc.amount)}` });
    items.push({ col: 'payees', doc: makePayee(p), silent: !isNewP, action: isNewP ? 'create' : 'update' });
    Object.values(books).forEach(b => items.push({ col: 'chequeBooks', doc: b, silent: true }));
    m.close();
    await saveMany(items);
    toast(isEdit ? 'Cheque updated' : `Cheque #${doc.chequeNo || ''} saved · ${money(doc.amount)}`, 'success');
    if (again) setTimeout(() => openChequeForm(null, { bankId: doc.bankId, date: doc.chequeDate }), 250);
  }
  m.$('#chqSave').onclick = () => doSave(false);
  m.$('#chqSaveNew')?.addEventListener('click', () => doSave(true));
  m.$('#chqDel')?.addEventListener('click', () => { m.close(); deleteCheque(c.id); });
  F.addEventListener('submit', e => { e.preventDefault(); doSave(false); });
}

export function miniCheque({ bank, no, date, payee, amount, crossing }) {
  const dd = date ? date.split('-').reverse().join('') : '';
  return html`<div class="mc" style="--bk:${bank?.color || '#7c5cff'}">
    <div class="mc-top"><b>${bank?.bankName || bank?.name || 'Bank'}</b><span class="mc-date">${dd.split('').map(ch => html`<i>${ch}</i>`)}</span></div>
    ${crossing && crossing !== 'open' ? html`<div class="mc-cross"><span>${crossing === 'ac_payee' ? 'A/C PAYEE ONLY' : '& Co.'}</span></div>` : ''}
    <div class="mc-line"><small>Pay</small><span>${payee || '—'}</span></div>
    <div class="mc-line words"><small>Rupees</small><span>${amount ? numberToWords(amount).replace(' Only', '') + ' Only' : '—'}</span></div>
    <div class="mc-amt">**${amount ? money(amount, { plain: true }) : '0.00'}**</div>
    <div class="mc-bot"><span class="mono">⑈${no || '000000'}⑈</span><span>${bank?.branch || ''}</span></div>
  </div>`;
}

/* ════════════ DETAIL DRAWER ════════════ */
function timeline(c) {
  const ev = [];
  const push = (at, t, ic, tone, d) => at && ev.push({ at, t, ic, tone, d });
  push(c.createdAt, 'Written', 'edit', 'gray', `by ${c.createdBy}`);
  if (c.reissuedFromId) push(c.createdAt, 'Reissue of an earlier cheque', 'rotate', 'violet', '');
  push(c.approvedAt, 'Approved & issued', 'check', 'violet', c.approvedBy ? `by ${c.approvedBy}` : '');
  push(c.printedAt, 'Printed', 'printer', 'gray', '');
  push(c.clearedAt, 'Cleared by bank', 'checkCircle', 'green', '');
  push(c.bouncedAt, 'Bounced', 'xCircle', 'red', c.bounceReason);
  push(c.bankRecreditedAt, 'Bank re-credited', 'moneyIn', 'green', '');
  push(c.voidAt, 'Voided', 'ban', 'gray', c.voidReason);
  push(c.stoppedAt, 'Stop payment', 'stop', 'amber', '');
  push(c.cancelledAt, 'Cancelled', 'x', 'gray', c.cancelReason);
  push(c.handedOverAt, 'Handed over', 'user', 'teal', c.handedOverTo ? 'to ' + c.handedOverTo + (c.handoverNote ? ' · ' + c.handoverNote : '') : '');
  arr(c.holdHistory).forEach(h => push(h.at, h.action === 'release' ? 'Hold released' : h.action === 'extend' ? 'Hold extended' : 'Put on hold', 'pause', 'amber', [h.until ? 'until ' + dateFmt(h.until) : '', h.reason].filter(Boolean).join(' · ')));
  if (c.settlement) push(c.settlement.at, 'Settled directly', 'checkCircle', 'green', `${SETTLE_METHODS[c.settlement.method]?.label || c.settlement.method} on ${dateFmt(c.settlement.date)}${c.settlement.reference ? ' · ' + c.settlement.reference : ''}`);
  arr(c.amendments).forEach(a => push(a.at, `Changed ${a.field}`, 'edit', 'red', `${String(a.from ?? '—')} → ${String(a.to ?? '—')} by ${a.by}`));
  ev.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (E.OPEN.includes(c.status) || c.status === 'draft') ev.push({ at: null, t: c.status === 'approved' ? 'Waiting to clear' : `Due ${relDays(c.chequeDate)}`, ic: 'clock', tone: 'pending', d: `Clears on ${dateFmt(E.effectiveDate(c), 'dow')}` });
  return html`<ol class="timeline">${ev.map(e => html`<li class="tl ${e.tone}"><span class="tl-dot">${icon(e.ic, 13)}</span><div><b>${e.t}</b><small>${e.at ? dateTimeFmt(e.at) : ''}${e.d ? ' · ' + e.d : ''}</small></div></li>`)}</ol>`;
}

function actionButtons(c) {
  const b = [];
  const ap = can('approve'), w = can('write');
  if (ap && (c.status === 'pending_approval' || c.status === 'scheduled')) b.push(btn('Approve', { act: 'cheque-approve', id: c.id, tone: 'primary', ic: 'check' }), btn('Reject', { act: 'cheque-reject', id: c.id, ic: 'x' }), btn('Snooze', { act: 'cheque-snooze', id: c.id, ic: 'zzz', tone: 'ghost' }));
  if (ap && c.status === 'approved') b.push(btn('Mark cleared', { act: 'cheque-clear', id: c.id, tone: 'green', ic: 'checkCircle' }), btn('Bounced', { act: 'cheque-bounce', id: c.id, ic: 'xCircle', tone: 'danger ghost' }), btn('Stop', { act: 'cheque-stop', id: c.id, ic: 'stop', tone: 'ghost' }));
  if (ap && c.status === 'cleared') b.push(btn('Bounced', { act: 'cheque-bounce', id: c.id, ic: 'xCircle', tone: 'danger ghost' }), btn('Undo clear', { act: 'cheque-unclear', id: c.id, ic: 'rotate', tone: 'ghost' }));
  if (ap && (c.status === 'approved' || c.status === 'cleared')) b.push(btn('Void', { act: 'cheque-void', id: c.id, ic: 'ban', tone: 'ghost' }));
  if (w && c.status === 'draft') b.push(btn('Schedule', { act: 'cheque-schedule', id: c.id, ic: 'calendar', tone: 'primary' }));
  if (ap && c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited) b.push(btn('Confirm bank re-credit', { act: 'cheque-recredit', id: c.id, ic: 'moneyIn', tone: 'green' }));
  if (w && E.OPEN.includes(c.status)) {
    if (c.status === 'approved' && !c.handedOverAt) b.push(btn('Hand over', { act: 'cheque-handover', id: c.id, ic: 'user' }));
    b.push(E.isHeld(c) ? btn('Release hold', { act: 'cheque-release', id: c.id, ic: 'play', tone: 'ghost' }) : btn('Hold', { act: 'cheque-hold', id: c.id, ic: 'pause', tone: 'ghost' }));
    b.push(btn('Settle directly', { act: 'cheque-settle', id: c.id, ic: 'coins', tone: 'ghost' }));
  }
  if (w && ['bounced', 'void', 'stopped', 'cancelled'].includes(c.status) && !c.reissuedChequeId) b.push(btn('Reissue', { act: 'cheque-reissue', id: c.id, ic: 'rotate' }));
  return b;
}

export function openChequeDetail(id) {
  const c = byId('cheques', id);
  if (!c) return toast('Cheque not found', 'error');
  const bank = byId('banks', c.bankId), p = c.payeeId ? byId('payees', c.payeeId) : null;
  const from = c.reissuedFromId ? byId('cheques', c.reissuedFromId) : null, to = c.reissuedChequeId ? byId('cheques', c.reissuedChequeId) : null;
  const hol = E.holidaysOn(c.chequeDate);
  const book = c.bookId ? byId('chequeBooks', c.bookId) : null;
  drawer({
    title: `Cheque #${c.chequeNo || '—'}`, sub: html`${statusBadge(c.status)} · ${E.bankName(c.bankId)}`, width: 560,
    body: html`
      <div class="det-amt"><span>${money(c.amount)}</span><small>${c.amountWords || numberToWords(c.amount)}</small></div>
      ${miniCheque({ bank, no: c.chequeNo, date: c.chequeDate, payee: c.payeeName, amount: c.amount, crossing: c.crossing })}
      <div class="det-actions">${actionButtons(c)}</div>
      <dl class="det-grid">
        <dt>Payee</dt><dd>${p ? html`<a href="#/payees?id=${p.id}">${c.payeeName}</a>` : c.payeeName} <small class="muted">${PAYEE_TYPES[c.payeeType]?.label || ''}</small></dd>
        <dt>Cheque date</dt><dd>${dateFmt(c.chequeDate, 'long')} <small class="muted">${relDays(c.chequeDate)}</small>${hol.length ? html`<div class="note amber">${icon('calendar', 13)} ${hol.map(h => h.name).join(', ')}</div>` : ''}</dd>
        <dt>Clears on</dt><dd>${E.effectiveDate(c) === '9999-12-31' ? 'On hold — no date yet' : dateFmt(E.effectiveDate(c), 'dow')}</dd>
        ${E.isHeld(c) ? html`<dt>On hold</dt><dd><div class="note amber">${icon('pause', 13)} ${E.holdUntil(c) === '9999-12-31' ? 'Until further notice' : 'Until ' + dateFmt(E.holdUntil(c), 'long')}${c.hold.reason ? ' — ' + c.hold.reason : ''}</div></dd>` : ''}
        ${c.handedOverAt ? html`<dt>Handed over</dt><dd>${dateFmt(c.handedOverAt)} to ${c.handedOverTo || c.payeeName}</dd>` : ''}
        ${c.settlement ? html`<dt>Settled</dt><dd><div class="note green">${icon('checkCircle', 13)} ${SETTLE_METHODS[c.settlement.method]?.label || c.settlement.method} · ${dateFmt(c.settlement.date)}${c.settlement.bankId ? ' · from ' + E.bankName(c.settlement.bankId) : ''}${c.settlement.reference ? ' · ref ' + c.settlement.reference : ''}${c.settlement.chequeReturned ? ' · cheque returned' : ''}</div></dd>` : ''}
        ${arr(c.amendments).length ? html`<dt>Changes after issue</dt><dd><div class="note red">${icon('alert', 13)} ${c.amendments.length} change(s) — see timeline</div></dd>` : ''}
        <dt>Written</dt><dd>${dateFmt(c.writtenDate)}</dd>
        <dt>Book / leaf</dt><dd>${book ? `Book ${book.bookNo} · leaf ${arr(book.leaves)[c.leafId]?.serial ?? '—'}` : 'Manual number'}</dd>
        ${c.memo ? html`<dt>Memo</dt><dd>${c.memo}</dd>` : ''}
        ${c.notes ? html`<dt>Notes</dt><dd class="pre">${c.notes}</dd>` : ''}
        ${c.bounceReason ? html`<dt>Bounce reason</dt><dd class="txt-red">${c.bounceReason}</dd>` : ''}
        ${c.cancelReason ? html`<dt>Cancel reason</dt><dd>${c.cancelReason}</dd>` : ''}
        ${from ? html`<dt>Reissued from</dt><dd><a href="#" data-act="cheque-open" data-id="${from.id}">#${from.chequeNo} · ${dateFmt(from.chequeDate)}</a></dd>` : ''}
        ${to ? html`<dt>Reissued as</dt><dd><a href="#" data-act="cheque-open" data-id="${to.id}">${to.chequeNo ? '#' + to.chequeNo : 'Draft'} · ${dateFmt(to.chequeDate)}</a></dd>` : ''}
      </dl>
      <h4 class="sec-t">${icon('history', 15)} Timeline</h4>
      ${timeline(c)}
      <h4 class="sec-t">${icon('shield', 15)} Change history</h4>
      <div id="chqAudit" class="muted small">Loading…</div>`,
    footer: html`${can('write') ? btn('Edit', { act: 'cheque-edit', id: c.id, ic: 'edit' }) : ''}${btn('Print', { act: 'cheque-print', id: c.id, ic: 'printer' })}${can('write') ? btn('Duplicate', { act: 'cheque-dup', id: c.id, ic: 'copy', tone: 'ghost' }) : ''}<span class="grow"></span>${can('delete') ? btn('', { act: 'cheque-delete', id: c.id, ic: 'trash', tone: 'danger ghost', title: 'Delete' }) : ''}`
  });
  loadLogs('auditTrail').then(list => {
    const el = $('#chqAudit'); if (!el) return;
    const mine = list.filter(a => a.recordId === id).slice(0, 12);
    el.innerHTML = mine.length ? String(html`<ul class="audit-mini">${mine.map(a => html`<li><b>${a.summary || a.action}</b><small>${timeAgo(a.at)} · ${a.by}</small>${arr(a.changes).slice(0, 4).map(ch => html`<div class="chg"><code>${ch.field}</code> ${String(ch.before ?? '—').slice(0, 30)} → ${String(ch.after ?? '—').slice(0, 30)}</div>`)}</li>`)}</ul>`) : 'No recorded changes in the latest 400 audit entries.';
  }).catch(() => { const el = $('#chqAudit'); if (el) el.textContent = 'Could not load history.'; });
}

/* ════════════ LIFECYCLE DIALOGS ════════════ */
async function approveDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  if (!can('approve')) return toast('No approval permission', 'error');
  const bal = E.balances(c.bankId), after = bal.book - num(c.amount);
  const chk = E.approvalCheck(c), two = E.needsTwo(c);
  const canOverride = ['owner', 'admin'].includes(state.role);
  const prev = arr(c.approvals);
  const opts = [];
  if (chk.ok) opts.push({ value: 'ok', label: two && !chk.final ? 'Give first approval' : 'Approve & deduct book', desc: two && !chk.final ? `Above the ${money(E.controls().approvalLimit)} limit — a second person must also approve.` : `Book ${money(bal.book)} → ${money(after)}. Bank stays ${money(bal.bank)} until cleared.`, icon: 'check', tone: after < 0 ? 'danger' : 'primary' });
  if ((!chk.ok || (two && !chk.final)) && canOverride) opts.push({ value: 'override', label: 'Approve alone (override)', desc: 'Recorded and shown in the Review inbox.', icon: 'shield', tone: 'danger' });
  if (!opts.length) return toast(chk.reason, 'warn', 6000);
  const r = await choiceDialog({
    title: `Approve #${c.chequeNo} · ${money(c.amount)}`, size: 'md', message: chk.ok ? '' : chk.reason,
    options: opts,
    extra: html`<div class="impact-inline">${two ? html`<div class="note blue">${icon('users', 14)} Two-person approval (limit ${money(E.controls().approvalLimit)})${prev.length ? html` · first approval by <b>${prev[0].by}</b> ${dateFmt(prev[0].at)}` : ''}</div>` : ''}${after < 0 ? html`<div class="note red">${icon('alert', 14)} Book balance goes negative by ${money(-after)}</div>` : html`<div class="note green">${icon('shieldCheck', 14)} Sufficient book balance</div>`}<div class="note muted">To ${c.payeeName} · ${E.bankName(c.bankId)} · ${dateFmt(c.chequeDate)}</div>
      ${opts.some(o => o.value === 'override') ? html`<label class="field" style="margin-top:8px"><span>Override reason</span><input data-extra="reason" placeholder="Why approve alone?"></label>` : ''}</div>`
  });
  if (!r) return;
  await E.approve(c, r.value === 'override' ? (r.extra.reason || 'Override') : false); closeDrawer();
  const now = byId('cheques', c.id);
  toast(now?.status === 'approved' ? `Approved — ${money(c.amount)} deducted from book` : 'First approval recorded — waiting for a second approver', 'success');
}
async function rejectDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  const r = await choiceDialog({
    title: `Reject #${c.chequeNo} · ${money(c.amount)}`, message: 'What should happen to this cheque?',
    options: [
      { value: 'reissue', label: 'Reissue later', desc: 'Cancel this one and create a new draft dated 7 days ahead, linked to the same payee.', icon: 'rotate' },
      { value: 'cancel', label: 'Cancel permanently', desc: 'No bank impact. The leaf is released back to the book.', icon: 'x', tone: 'danger' }
    ],
    extra: html`<label class="field" style="margin-top:12px"><span>Reason (optional)</span><input data-extra="reason" placeholder="e.g. Payee asked for a later date"></label>`
  });
  if (!r) return;
  await E.reject(c, r.value, r.extra.reason);
  closeDrawer();
  toast(r.value === 'reissue' ? 'Cancelled — reissue draft created' : 'Cheque cancelled', 'success');
}
async function snoozeDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  const r = await choiceDialog({
    title: `Snooze #${c.chequeNo}`, message: 'Hide it from approval reminders until…',
    options: [1, 3, 7, 30].map(d => ({ value: String(d), label: d === 1 ? 'Tomorrow' : d === 30 ? '1 month' : `${d} days`, desc: dateFmt(shiftDate(today(), d), 'dow'), icon: 'zzz' }))
  });
  if (!r) return;
  E.snooze(c.id, +r.value); emit('rerender');
  toast('Snoozed until ' + dateFmt(shiftDate(today(), +r.value)), 'info');
}
async function clearDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  if (c.status !== 'approved') return toast('Only approved cheques can be cleared', 'warn');
  const bal = E.balances(c.bankId);
  const r = await choiceDialog({
    title: `Mark #${c.chequeNo} cleared`, message: `Bank ${money(bal.bank)} → ${money(bal.bank - num(c.amount))}. Book stays ${money(bal.book)}.`,
    options: [{ value: 'ok', label: 'Confirm cleared', desc: 'The bank has paid this cheque.', icon: 'checkCircle', tone: 'green' }],
    extra: html`<label class="field" style="margin-top:12px"><span>Cleared on</span><input type="date" data-extra="date" value="${E.effectiveDate(c) > today() ? today() : E.effectiveDate(c)}" max="${today()}"></label>`
  });
  if (r?.value !== 'ok') return;
  await E.clearCheque(c, r.extra.date || today()); closeDrawer();
  toast('Cleared — bank balance updated', 'success');
}
async function bounceVoidDialog(id, kind) {
  const c = byId('cheques', id); if (!c) return;
  const isB = kind === 'bounce';
  const charge = num(state.settings?.defaults?.bounceBankCharge);
  const r = await choiceDialog({
    title: `${isB ? 'Bounced' : 'Void'} · #${c.chequeNo} · ${money(c.amount)}`, message: 'How should the bank balance be handled?',
    options: [
      { value: 'credit_now', label: 'Re-credit bank now', desc: 'Money is back in the account immediately.', icon: 'moneyIn' },
      { value: 'wait', label: 'Wait for bank confirmation', desc: c.clearedAt ? 'Stays deducted until you confirm the re-credit.' : 'Flagged as pending re-credit.', icon: 'clock' },
      { value: 'reissue', label: 'Re-credit + reissue', desc: 'Re-credit, and create a new draft for the payee.', icon: 'rotate' }
    ],
    extra: html`${isB ? html`<label class="field" style="margin-top:12px"><span>Bounce reason</span><input data-extra="reason" placeholder="e.g. Insufficient funds, signature mismatch"></label>
      ${charge ? html`<label class="toggle" style="margin-top:8px"><input type="checkbox" data-extra="charge" checked><span class="tg"></span><span class="tg-l">Record bank charge of ${money(charge)}</span></label>` : ''}` : html`<label class="field" style="margin-top:12px"><span>Reason</span><input data-extra="reason" value="Voided"></label>`}`
  });
  if (!r) return;
  let chargeDoc = null;
  if (isB && r.extra.charge && charge) chargeDoc = makeBankAdjustment({ bankId: c.bankId, date: today(), type: 'bank_charge', direction: 'debit', amount: charge, reason: `Return charge — cheque #${c.chequeNo}`, reference: 'BNC-' + c.chequeNo });
  await E.bounceOrVoid(c, kind, r.value, r.extra.reason, chargeDoc);
  closeDrawer();
  toast(isB ? 'Marked bounced' : 'Cheque voided', 'success');
}
async function deleteCheque(id) {
  const c = byId('cheques', id); if (!c) return;
  if (!can('delete')) return toast('No delete permission', 'error');
  if (!await confirmDialog({ title: `Delete cheque #${c.chequeNo}?`, message: 'It moves to Trash (restorable) and its leaf is released.', ok: 'Delete', tone: 'danger', icon: 'trash' })) return;
  const book = c.bookId && byId('chequeBooks', c.bookId);
  if (book && c.leafId !== null) { const b = JSON.parse(JSON.stringify(book)); if (E.releaseLeaf(b, c.leafId, c.id)) save('chequeBooks', b, { silent: true }); }
  closeDrawer();
  await remove('cheques', id);
  toast('Moved to Trash', 'success');
}

function exportCheques(list, name) {
  const rows = list.map(c => [c.chequeNo, E.bankName(c.bankId), c.chequeDate, c.payeeName, c.payeeType, num(c.amount).toFixed(2), c.status, c.memo, c.approvedAt || '', c.clearedAt || '', c.bouncedAt || '', c.bounceReason || '']);
  download(`${name || 'cheques'}-${today()}.csv`, toCSV(['Cheque No', 'Bank', 'Cheque Date', 'Payee', 'Payee Type', 'Amount', 'Status', 'Memo', 'Approved At', 'Cleared At', 'Bounced At', 'Bounce Reason'], rows));
}

/* ════════════ BATCH WRITER ════════════ */
export function openBatchWriter() {
  if (!can('write')) return toast('Read-only role', 'error');
  const banks = E.banks();
  if (!banks.length) return toast('Add a bank first', 'warn');
  const payees = arr(state.data.payees).filter(p => p.active !== false).sort((a, b) => a.name.localeCompare(b.name));
  let rows = Array.from({ length: 5 }, () => ({ payee: '', amount: '', date: today(), memo: '' }));
  const m = modal({
    title: 'Batch cheque writer', icon: 'layers', size: 'xxl',
    sub: 'Write many cheques in one go — leaves are assigned in order. Tip: paste rows from Excel (Payee ⇥ Amount ⇥ Date ⇥ Memo).',
    body: html`
      <div class="grid-4">
        ${selectField({ label: 'Bank', name: 'bankId', id: 'bwBank', value: banks[0].id, options: banks.map(b => ({ value: b.id, label: b.name })) })}
        <div id="bwBookWrap"></div>
        ${selectField({ label: 'Save as', name: 'status', id: 'bwStatus', value: 'scheduled', options: [{ value: 'scheduled', label: 'Scheduled' }, { value: 'draft', label: 'Draft' }, ...(can('approve') ? [{ value: 'approved', label: 'Approved (issue now)' }] : [])] })}
        <label class="field"><span>Fill dates</span><div class="input-wrap"><input type="date" id="bwFillDate" value="${today()}"></div><small class="hint"><button type="button" class="linkbtn" id="bwApplyDate">apply to all</button> · <button type="button" class="linkbtn" id="bwSpread">+7 days each</button></small></label>
      </div>
      <datalist id="bwPayees">${payees.map(p => html`<option value="${p.name}">`)}</datalist>
      <div class="batch-grid" id="bwGrid"></div>
      <div class="batch-foot"><button class="btn ghost sm" id="bwAdd">${icon('plus', 15)} Add row</button><button class="btn ghost sm" id="bwAdd10">+10 rows</button><button class="btn ghost sm" id="bwPaste">${icon('copy', 15)} Paste from clipboard</button><span class="grow"></span><div id="bwSum"></div></div>`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="bwSave">${icon('save', 16)} Save all cheques</button>`
  });
  const bankSel = m.$('#bwBank');
  let bookId = '';
  const drawBook = () => {
    const opts = bookOptions(bankSel.value);
    bookId = (E.booksForBank(bankSel.value).find(b => E.nextLeaf(b)) || {}).id || '';
    m.$('#bwBookWrap').innerHTML = String(opts.length ? selectField({ label: 'Cheque book', name: 'bookId', id: 'bwBook', value: bookId, options: opts, placeholder: '— Manual numbers —' }) : html`<label class="field"><span>Cheque book</span><div class="no-book">No books — numbers will be blank</div></label>`);
    m.$('#bwBook')?.addEventListener('change', e => { bookId = e.target.value; drawGrid(); });
  };
  const leafPlan = () => {
    const book = byId('chequeBooks', bookId);
    const out = []; let after = -1;
    rows.forEach(r => {
      if (!r.payee && !r.amount) { out.push(null); return; }
      const nl = book ? E.nextLeaf(book, after) : null;
      if (nl) after = nl.index;
      out.push(nl);
    });
    return out;
  };
  const drawGrid = () => {
    const plan = leafPlan();
    m.$('#bwGrid').innerHTML = String(html`<div class="bg-row bg-h"><span>#</span><span>Leaf</span><span>Payee</span><span>Amount</span><span>Date</span><span>Memo</span><span></span></div>
      ${rows.map((r, i) => html`<div class="bg-row" data-i="${i}">
        <span class="muted">${i + 1}</span>
        <span class="mono ${plan[i] ? '' : 'muted'}">${plan[i] ? plan[i].leaf.serial : (r.payee || r.amount ? (bookId ? 'no leaf!' : '—') : '')}</span>
        <input data-k="payee" list="bwPayees" value="${r.payee}" placeholder="Payee">
        <input data-k="amount" type="number" step="0.01" value="${r.amount}" placeholder="0.00">
        <input data-k="date" type="date" value="${r.date}">
        <input data-k="memo" value="${r.memo}" placeholder="Memo">
        <button class="icon-btn sm" data-rm="${i}" type="button">${icon('x', 14)}</button></div>`)}`);
    drawSum();
  };
  const drawSum = () => {
    const valid = rows.filter(r => r.payee && num(r.amount) > 0);
    const total = sum(valid, r => num(r.amount));
    const bal = E.balances(bankSel.value);
    m.$('#bwSum').innerHTML = String(html`<b>${valid.length}</b> cheques · <b>${money(total)}</b> · book ${money(bal.book)} → <b class="${bal.book - total < 0 ? 'txt-red' : 'txt-green'}">${money(bal.book - total)}</b>`);
  };
  m.$('#bwGrid').addEventListener('input', e => {
    const row = e.target.closest('[data-i]'); if (!row) return;
    rows[+row.dataset.i][e.target.dataset.k] = e.target.value;
    if (e.target.dataset.k === 'payee' || e.target.dataset.k === 'amount') {
      const plan = leafPlan();
      m.$$('#bwGrid [data-i]').forEach((rw, i) => { rw.children[1].textContent = plan[i] ? plan[i].leaf.serial : (rows[i].payee || rows[i].amount ? (bookId ? 'no leaf!' : '—') : ''); });
    }
    drawSum();
  });
  m.$('#bwGrid').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { rows.splice(+b.dataset.rm, 1); if (!rows.length) rows.push({ payee: '', amount: '', date: today(), memo: '' }); drawGrid(); } });
  m.$('#bwAdd').onclick = () => { rows.push({ payee: '', amount: '', date: m.$('#bwFillDate').value || today(), memo: '' }); drawGrid(); };
  m.$('#bwAdd10').onclick = () => { for (let i = 0; i < 10; i++) rows.push({ payee: '', amount: '', date: m.$('#bwFillDate').value || today(), memo: '' }); drawGrid(); };
  m.$('#bwApplyDate').onclick = () => { const d = m.$('#bwFillDate').value; rows.forEach(r => r.date = d); drawGrid(); };
  m.$('#bwSpread').onclick = () => { let d = m.$('#bwFillDate').value || today(); rows.forEach(r => { if (r.payee || r.amount) { r.date = d; d = shiftDate(d, 7); } }); drawGrid(); };
  const parsePaste = text => {
    const lines = text.split(/\r?\n/).map(l => l.split('\t')).filter(a => a.join('').trim());
    if (!lines.length) return toast('Clipboard is empty', 'warn');
    const parsed = lines.map(a => {
      let d = (a[2] || '').trim();
      const mm = d.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
      if (mm) d = `${mm[3].length === 2 ? '20' + mm[3] : mm[3]}-${mm[2].padStart(2, '0')}-${mm[1].padStart(2, '0')}`;
      return { payee: (a[0] || '').trim(), amount: num(String(a[1] || '').replace(/[^0-9.-]/g, '')) || '', date: /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : (m.$('#bwFillDate').value || today()), memo: (a[3] || '').trim() };
    }).filter(r => r.payee && !/payee|name/i.test(r.payee));
    rows = rows.filter(r => r.payee || r.amount).concat(parsed);
    drawGrid(); toast(`${parsed.length} rows pasted`, 'success');
  };
  m.$('#bwPaste').onclick = async () => { try { parsePaste(await navigator.clipboard.readText()); } catch { toast('Clipboard blocked — click a Payee cell and press Ctrl+V instead', 'warn'); } };
  m.$('#bwGrid').addEventListener('paste', e => { const t = e.clipboardData.getData('text'); if (t.includes('\t') || t.includes('\n')) { e.preventDefault(); parsePaste(t); } });
  bankSel.addEventListener('change', () => { drawBook(); drawGrid(); });
  drawBook(); drawGrid();

  m.$('#bwSave').onclick = async () => {
    const valid = rows.map((r, i) => ({ r, i })).filter(x => x.r.payee && num(x.r.amount) > 0);
    if (!valid.length) return toast('Add at least one row with payee and amount', 'error');
    const bankId = bankSel.value, status0 = m.$('#bwStatus').value;
    const plan = leafPlan();
    const book = bookId ? JSON.parse(JSON.stringify(byId('chequeBooks', bookId))) : null;
    const items = [], payeeDocs = {}; let waiting = 0;
    valid.forEach(({ r, i }) => {
      let p = payeeDocs[r.payee.toLowerCase()] || E.ensurePayee(r.payee, 'supplier', bankId);
      p = payeeDocs[r.payee.toLowerCase()] = Object.assign(JSON.parse(JSON.stringify(p)), { __new: p.__new });
      const lp = plan[i];
      let status = status0; if (status === 'scheduled' && r.date <= today()) status = 'pending_approval';
      const c = makeCheque({ bankId, bookId: lp ? bookId : '', leafId: lp ? lp.index : null, chequeNo: lp ? lp.leaf.serial : '', payeeId: p.id, payeeName: p.name, payeeType: p.type, amount: num(r.amount), chequeDate: r.date || today(), memo: r.memo, status });
      if (status === 'approved') {
        const chk = E.approvalCheck(c);
        if (!chk.ok) { c.status = 'pending_approval'; waiting++; }
        else { c.approvals = [{ by: state.user.email, at: new Date().toISOString(), role: state.role }]; if (chk.final) { c.approvedAt = new Date().toISOString(); c.approvedBy = state.user.email; } else { c.status = 'pending_approval'; c.approvalStage = 'awaiting_second'; waiting++; } }
      }
      if (lp && book) E.reserveLeaf(book, lp.index, c.id);
      p.lastChequeAmount = c.amount; p.lastChequeDate = c.chequeDate; p.totalPaid = num(p.totalPaid) + c.amount; p.chequeCount = num(p.chequeCount) + 1;
      items.push({ col: 'cheques', doc: c, summary: `Batch: cheque #${c.chequeNo} · ${c.payeeName} · ${money(c.amount)}` });
    });
    Object.values(payeeDocs).forEach(p => { const isNew = p.__new; delete p.__new; items.push({ col: 'payees', doc: makePayee(p), silent: !isNew, action: isNew ? 'create' : 'update' }); });
    if (book) items.push({ col: 'chequeBooks', doc: book, silent: true });
    m.close();
    await saveMany(items);
    toast(`${valid.length} cheques saved · ${money(sum(valid, x => num(x.r.amount)))}${waiting ? ` · ${waiting} need a second approver` : ''}`, 'success', waiting ? 6000 : 3500);
  };
}

/* ════════════ HOLD / HAND OVER / SETTLE ════════════ */
export async function holdDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  const r = await choiceDialog({
    title: `Hold cheque #${c.chequeNo} · ${money(c.amount)}`, message: `${c.payeeName} is asked NOT to present this cheque to the bank yet. Forecasts move it to the hold date and you get reminded before it ends.`,
    options: [7, 14, 30].map(d => ({ value: shiftDate(today() > c.chequeDate ? today() : c.chequeDate, d), label: `+${d} days`, desc: dateFmt(shiftDate(today() > c.chequeDate ? today() : c.chequeDate, d), 'dow'), icon: 'pause' }))
      .concat([{ value: 'date', label: 'Pick a date', desc: 'Use the date below', icon: 'calendar' }, { value: 'open', label: 'Until further notice', desc: 'No date — reminded every week', icon: 'clock' }]),
    extra: html`<div class="grid-2" style="margin-top:12px"><label class="field"><span>Hold until</span><input type="date" data-extra="until" value="${c.hold?.until || shiftDate(c.chequeDate > today() ? c.chequeDate : today(), 14)}"></label><label class="field"><span>Reason</span><input data-extra="reason" placeholder="e.g. Payee asked to wait for funds" value="${c.hold?.reason || ''}"></label></div>`
  });
  if (!r) return;
  const until = r.value === 'date' ? r.extra.until : r.value === 'open' ? '' : r.value;
  await E.putOnHold(c, { until, reason: r.extra.reason }); closeDrawer();
  toast(until ? `On hold until ${dateFmt(until)}` : 'On hold until further notice', 'success');
}
export async function handoverDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  const r = await choiceDialog({
    title: `Hand over #${c.chequeNo}`, message: `Record that the cheque left your hands.`,
    options: [{ value: 'ok', label: 'Handed over', desc: 'Payee (or their person) collected the cheque', icon: 'user', tone: 'primary' }],
    extra: html`<div class="grid-3" style="margin-top:12px"><label class="field"><span>Given to</span><input data-extra="to" value="${c.payeeName}"></label><label class="field"><span>Date</span><input type="date" data-extra="date" value="${today()}" max="${today()}"></label><label class="field"><span>Note</span><input data-extra="note" placeholder="e.g. Collected by driver"></label></div>`
  });
  if (r?.value !== 'ok') return;
  await E.handOver(c, r.extra); closeDrawer(); toast('Hand-over recorded', 'success');
}
export async function settleDialog(id) {
  const c = byId('cheques', id); if (!c) return;
  const banks = E.banks();
  const m = modal({
    title: `Settle #${c.chequeNo} directly`, icon: 'coins', size: 'md',
    sub: html`${c.payeeName} · ${money(c.amount)} — paid without the cheque going through the bank`,
    body: html`<form id="stF">
      <div class="type-pick">${Object.entries(SETTLE_METHODS).map(([k, v], i) => html`<label class="tp ${i === 0 ? 'on' : ''}"><input type="radio" name="method" value="${k}" ${raw(i === 0 ? 'checked' : '')}>${icon(v.icon, 18)}<span>${v.label}</span></label>`)}</div>
      <div class="grid-3">${field({ label: 'Paid on', name: 'date', type: 'date', value: today() })}${field({ label: 'Amount paid', name: 'amount', type: 'number', step: '0.01', value: c.amount, prefix: 'Rs.' })}${field({ label: 'Reference / receipt no.', name: 'reference' })}</div>
      <div id="stBank">${selectField({ label: 'Paid from bank (creates a bank debit)', name: 'bankId', value: c.bankId, options: banks.map(b => ({ value: b.id, label: b.name })) })}</div>
      ${field({ label: 'Note', name: 'note', placeholder: 'e.g. Payee came to office, paid cash' })}
      <label class="toggle"><input type="checkbox" name="returned" checked><span class="tg"></span><span class="tg-l">Physical cheque returned to us<small>The leaf is marked void so it can never be presented</small></span></label>
      <div id="stWarn"></div>
    </form>`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn green" id="stGo">${icon('checkCircle', 16)} Mark settled</button>`
  });
  const F = m.$('#stF');
  const ui = () => {
    const meth = F.querySelector('[name=method]:checked').value;
    F.querySelectorAll('.tp').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
    m.$('#stBank').style.display = SETTLE_METHODS[meth].fromBank ? '' : 'none';
    const amt = num(F.querySelector('[name=amount]').value);
    m.$('#stWarn').innerHTML = String(html`${amt !== num(c.amount) ? html`<div class="note amber">${icon('alert', 14)} Paid ${money(amt)} but cheque is ${money(c.amount)} — difference ${money(amt - num(c.amount), { sign: true })} will be flagged for review</div>` : ''}${!F.querySelector('[name=returned]').checked ? html`<div class="note red">${icon('alert', 14)} Cheque not returned — Intelligence will watch the statement in case it is presented too</div>` : ''}`);
  };
  F.addEventListener('change', ui); F.addEventListener('input', ui); ui();
  m.$('#stGo').onclick = async () => {
    const d = readForm(F);
    const meth = d.method;
    let adj = null;
    if (SETTLE_METHODS[meth].fromBank) adj = makeBankAdjustment({ bankId: d.bankId, date: d.date || today(), type: 'custom', direction: 'debit', amount: num(d.amount), reason: `Direct payment to ${c.payeeName} for cheque #${c.chequeNo}`, reference: d.reference || 'DIR-' + c.chequeNo });
    if (adj) adj.customName = 'Direct payment';
    m.close();
    await E.settleDirect(c, { method: meth, date: d.date, bankId: SETTLE_METHODS[meth].fromBank ? d.bankId : null, reference: d.reference, note: d.note, chequeReturned: d.returned, adjDoc: adj, amountPaid: num(d.amount) });
    closeDrawer(); toast(`#${c.chequeNo} settled directly`, 'success');
  };
}

/* ════════════ ACTIONS ════════════ */
const sel = () => arr(state.data.cheques).filter(c => selection('cheques').has(c.id));
actions({
  'cheque-open': id => openChequeDetail(id),
  'cheque-hold': id => holdDialog(id),
  'cheque-release': async id => { const c = byId('cheques', id); const r = await promptDialog({ title: `Release hold on #${c.chequeNo}`, label: 'Note (optional)', ok: 'Release' }); if (r === null) return; await E.releaseHold(c, r); closeDrawer(); toast('Hold released — cheque back in forecasts', 'success'); },
  'cheque-handover': id => handoverDialog(id),
  'cheque-settle': id => settleDialog(id),
  'cheque-edit': id => { closeDrawer(); openChequeForm(id); },
  'cheque-approve': id => approveDialog(id),
  'cheque-reject': id => rejectDialog(id),
  'cheque-snooze': id => snoozeDialog(id),
  'cheque-clear': id => clearDialog(id),
  'cheque-bounce': id => bounceVoidDialog(id, 'bounce'),
  'cheque-void': id => bounceVoidDialog(id, 'void'),
  'cheque-delete': id => deleteCheque(id),
  'cheque-recredit': async id => { const c = byId('cheques', id); if (c && await confirmDialog({ title: 'Confirm bank re-credit', message: `${money(c.amount)} has been credited back to ${E.bankName(c.bankId)}.`, ok: 'Confirm', tone: 'green' })) { await E.confirmRecredit(c); closeDrawer(); toast('Re-credit confirmed', 'success'); } },
  'cheque-stop': async id => { const c = byId('cheques', id); const r = await promptDialog({ title: `Stop payment on #${c.chequeNo}`, label: 'Reason', ok: 'Stop payment' }); if (r !== null) { await E.stopCheque(c, r); closeDrawer(); toast('Stop payment recorded', 'success'); } },
  'cheque-unclear': async id => { const c = byId('cheques', id); if (await confirmDialog({ title: 'Undo clear?', message: 'The cheque goes back to Approved (floating) and the bank balance is restored.', ok: 'Undo' })) { await E.unclear(c); closeDrawer(); } },
  'cheque-schedule': async id => { const c = JSON.parse(JSON.stringify(byId('cheques', id))); c.status = c.chequeDate <= today() ? 'pending_approval' : 'scheduled'; await save('cheques', c, { summary: `Scheduled #${c.chequeNo}` }); closeDrawer(); toast('Scheduled', 'success'); },
  'cheque-reissue': id => { const c = byId('cheques', id); closeDrawer(); openChequeForm(null, { payeeId: c.payeeId, bankId: c.bankId, amount: c.amount, date: shiftDate(today(), 7) }); },
  'cheque-dup': id => { const c = byId('cheques', id); closeDrawer(); openChequeForm(null, { payeeId: c.payeeId, bankId: c.bankId, amount: c.amount, date: c.chequeDate }); },
  'cheque-print': id => import('./print.js').then(m => m.openPrintDesigner([id])),
  'cheque-batch': () => openBatchWriter(),
  'cheque-menu': (id, el) => {
    const c = byId('cheques', id);
    popMenu(el, [
      { label: 'Open', icon: 'eye', act: 'cheque-open', id },
      can('write') && { label: 'Edit', icon: 'edit', act: 'cheque-edit', id },
      { label: 'Print', icon: 'printer', act: 'cheque-print', id },
      can('write') && { label: 'Duplicate', icon: 'copy', act: 'cheque-dup', id },
      '-',
      ...(can('approve') && E.OPEN.includes(c.status) && c.status !== 'approved' ? [{ label: 'Approve', icon: 'check', act: 'cheque-approve', id }, { label: 'Reject', icon: 'x', act: 'cheque-reject', id }, { label: 'Snooze', icon: 'zzz', act: 'cheque-snooze', id }] : []),
      ...(can('write') && E.OPEN.includes(c.status) ? [E.isHeld(c) ? { label: 'Release hold', icon: 'play', act: 'cheque-release', id } : { label: 'Hold', icon: 'pause', act: 'cheque-hold', id }, { label: 'Settle directly', icon: 'coins', act: 'cheque-settle', id }, ...(c.status === 'approved' && !c.handedOverAt ? [{ label: 'Hand over', icon: 'user', act: 'cheque-handover', id }] : [])] : []),
      ...(can('approve') && c.status === 'approved' ? [{ label: 'Mark cleared', icon: 'checkCircle', act: 'cheque-clear', id }, { label: 'Bounced', icon: 'xCircle', act: 'cheque-bounce', id, tone: 'danger' }] : []),
      can('delete') && '-', can('delete') && { label: 'Delete', icon: 'trash', act: 'cheque-delete', id, tone: 'danger' }
    ]);
  },
  'cheques-q': v => { filters('cheques').q = v; emit('rerender'); },
  'cheques-bank': v => { filters('cheques').bank = v; emit('rerender'); },
  'cheques-from': v => { filters('cheques').from = v; emit('rerender'); },
  'cheques-to': v => { filters('cheques').to = v; emit('rerender'); },
  'cheques-status': v => { filters('cheques').status = v; selection('cheques').clear(); setParams({ status: '' }); },
  'cheques-view': v => { filters('cheques').view = v; emit('rerender'); },
  'cheques-reset': () => { Object.assign(filters('cheques'), { q: '', from: '', to: '', bank: 'all', payee: '' }); setParams({ payee: '' }); },
  'cheques-clear-payee': () => { filters('cheques').payee = ''; setParams({ payee: '' }); },
  'cheques-export': () => { const f = filters('cheques'); exportCheques(filteredCheques(f).filter(c => statusMatch(c, f.status))); },
  'bulk-hold': async () => {
    const list = sel().filter(c => E.OPEN.includes(c.status));
    if (!list.length) return toast('Only scheduled, pending or issued cheques can be held', 'warn');
    const m = modal({ title: `Hold ${list.length} cheque${list.length > 1 ? 's' : ''}`, sub: money(sum(list, 'amount')), icon: 'pause', body: html`<form id="bhF">
      ${field({ label: 'Don’t bank until (blank = until further notice)', name: 'until', type: 'date', value: shiftDate(today(), 14) })}
      ${field({ label: 'Reason', name: 'reason', placeholder: 'e.g. Low funds this week' })}
      <p class="muted small">Forecasts move these to the day after the hold. Tell the payees yourself — the system does not message them.</p></form>`,
      footer: html`<button class="btn ghost" data-close-modal>Cancel</button>${btn('Hold all', { act: 'bulk-hold-do', tone: 'primary', ic: 'pause' })}` });
    actions({ 'bulk-hold-do': async () => {
      const d = readForm(m.$('#bhF'));
      if (d.until && d.until < today()) return toast('The date is in the past', 'error');
      const at = new Date().toISOString();
      const items = list.map(c0 => { const c = JSON.parse(JSON.stringify(c0)); const prev = c.hold?.active; c.hold = { active: true, until: d.until || '', reason: d.reason || '', at, by: state.user.email }; (c.holdHistory ||= []).push({ at, by: state.user.email, action: prev ? 'extend' : 'hold', until: d.until || '', reason: d.reason || '' });
        return { col: 'cheques', doc: c, action: 'hold', summary: `Hold on #${c.chequeNo || '—'} until ${d.until || 'further notice'}` }; });
      await saveMany(items); m.close(); selection('cheques').clear(); toast(`${items.length} cheques on hold`, 'success');
    } });
  },
  'bulk-none': () => { selection('cheques').clear(); emit('rerender'); },
  'bulk-export': () => exportCheques(sel(), 'cheques-selected'),
  'bulk-print': () => import('./print.js').then(m => m.openPrintDesigner(sel().map(c => c.id))),
  'bulk-approve': async () => {
    const list = sel().filter(c => c.status === 'pending_approval' || c.status === 'scheduled');
    if (!list.length) return toast('No selected cheques are awaiting approval', 'warn');
    if (!await confirmDialog({ title: `Approve ${list.length} cheques?`, message: `Total ${money(sum(list, 'amount'))} will be deducted from book balances.`, ok: 'Approve all', icon: 'check' })) return;
    const r = await E.approveMany(list); selection('cheques').clear(); toast(`${r.done - r.waiting} approved${r.waiting ? ` · ${r.waiting} need a second approver` : ''}${r.skipped.length ? ` · ${r.skipped.length} skipped (need another person)` : ''}`, 'success', 5000);
  },
  'bulk-clear': async () => {
    const list = sel().filter(c => c.status === 'approved');
    if (!list.length) return toast('No selected cheques are approved/floating', 'warn');
    const d = await promptDialog({ title: `Mark ${list.length} cheques cleared`, label: 'Cleared on', type: 'date', value: today(), ok: 'Mark cleared' });
    if (d === null) return;
    await E.clearMany(list, d || today()); selection('cheques').clear(); toast(`${list.length} cheques cleared`, 'success');
  },
  'bulk-delete': async () => {
    const list = sel();
    if (!await confirmDialog({ title: `Delete ${list.length} cheques?`, message: 'They move to Trash and their leaves are released.', ok: 'Delete', tone: 'danger' })) return;
    for (const c of list) {
      const book = c.bookId && byId('chequeBooks', c.bookId);
      if (book && c.leafId !== null) { const b = JSON.parse(JSON.stringify(book)); if (E.releaseLeaf(b, c.leafId, c.id)) await save('chequeBooks', b, { silent: true }); }
      await remove('cheques', c.id);
    }
    selection('cheques').clear(); toast('Moved to Trash', 'success');
  }
});
on('selectall', ({ id, on: onn }) => {
  if (id !== 'cheques') return;
  const f = filters('cheques');
  const s = selection('cheques'); s.clear();
  if (onn) filteredCheques(f).filter(c => statusMatch(c, f.status)).forEach(c => s.add(c.id));
  emit('rerender');
});
on('selection', id => { if (id === 'cheques') emit('rerender'); });

export { approveDialog, clearDialog, exportCheques };
