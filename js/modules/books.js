/* ════════════════════════════════════════════════════════════════════
   CHEQUE BOOKS — books per bank with a visual leaf map. Click any leaf
   to open its cheque or mark it spoiled / lost / void / available.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams, go } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, dateFmt } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, modal, confirmDialog, choiceDialog, field, selectField, textareaField, toggleField, readForm, invalid, empty, pageHead, card, btn, kpi, badge } from '../core/ui.js';
import { save, remove } from '../core/db.js';
import { makeChequeBook, makeLeaves } from '../core/models.js';
import { ring } from '../core/charts.js';
import * as E from '../core/engine.js';

const LEAF_TONE = { available: 'l-av', printed: 'l-pr', used: 'l-us', spoiled: 'l-sp', void: 'l-vo', lost: 'l-lo' };

function nextBookNo() {
  const nums = arr(state.data.chequeBooks).map(b => (String(b.bookNo).match(/(\d+)$/) || [])[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
  let n = 1; for (const x of nums) { if (x === n) n++; else if (x > n) break; }
  return String(n).padStart(3, '0');
}

function bookCard(b) {
  const s = E.bookSummary(b);
  const pct = s.total ? (s.used + s.printed) / s.total * 100 : 0;
  const bank = byId('banks', b.bankId);
  const low = s.available <= num(state.settings?.guardian?.lowLeaves ?? 5);
  return html`<section class="card book-card ${b.active === false ? 'inactive' : ''}" id="book-${b.id}">
    <header class="card-head"><div class="ch-t">${ring(pct, { size: 46, stroke: 5, color: bank?.color || 'var(--accent)', label: String(s.available) })}
      <div><h3>Book ${b.bookNo}</h3><span class="ch-sub">${bank?.name || '—'} · <span class="mono">${b.serialStart} – ${b.serialEnd}</span></span></div></div>
      <div class="ch-a">${low && b.active !== false ? badge(s.available ? 'running low' : 'finished', s.available ? 'amber' : 'gray') : ''}${b.active === false ? badge('inactive', 'gray') : ''}${can('write') ? btn('', { act: 'book-edit', id: b.id, ic: 'edit', size: 'sm', tone: 'ghost', title: 'Edit' }) : ''}</div></header>
    <div class="card-body">
      <div class="leaf-stats">${['available', 'used', 'printed', 'spoiled', 'void', 'lost'].filter(k => s[k]).map(k => html`<span class="ls ${LEAF_TONE[k]}"><i></i>${k} <b>${s[k]}</b></span>`)}</div>
      <div class="leaf-map">${arr(b.leaves).map((l, i) => {
        const c = l.chequeId ? byId('cheques', l.chequeId) : null;
        const tip = `<b>${l.serial}</b> · ${l.status}${c ? `<div>${c.payeeName} · ${money(c.amount)}</div><div>${c.status} · ${dateFmt(c.chequeDate)}</div>` : ''}${l.note ? `<div>${l.note}</div>` : ''}`;
        return html`<button class="leaf ${LEAF_TONE[l.status] || ''} ${c && c.status === 'cleared' ? 'l-cl' : ''}" data-act="leaf" data-id="${b.id}|${i}" data-tip="${tip}">${String(l.serial).slice(-3)}</button>`;
      })}</div>
    </div></section>`;
}

function render(params) {
  if (params.new) setTimeout(() => { setParams({ new: '' }); openBookForm(null, params.bank); }, 30);
  const f = filters('books', { bank: 'all', showInactive: false });
  const books = arr(state.data.chequeBooks).filter(b => (f.bank === 'all' || b.bankId === f.bank) && (f.showInactive || b.active !== false))
    .sort((a, b) => E.bankName(a.bankId).localeCompare(E.bankName(b.bankId)) || String(a.bookNo).localeCompare(String(b.bookNo), undefined, { numeric: true }));
  const all = arr(state.data.chequeBooks).filter(b => b.active !== false);
  const avail = sum(all, b => E.bookSummary(b).available);
  if (params.id) setTimeout(() => document.getElementById('book-' + params.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200);
  return html`
    ${pageHead({ title: 'Cheque books', icon: 'book', sub: `${all.length} active books · ${avail} leaves available`, actions: can('write') ? btn('Add book', { act: 'book-new', tone: 'primary', ic: 'plus' }) : '' })}
    <div class="kpi-grid">${E.banks().map(b => { const bs = E.booksForBank(b.id); const a = sum(bs, x => E.bookSummary(x).available); return kpi({ label: b.name, value: a, isMoney: false, icon: 'book', tone: a <= 5 ? 'amber' : '', sub: `${bs.length} books`, act: 'books-bank', id: b.id }); })}</div>
    <div class="toolbar">
      <select class="sel" data-change="books-bank">${[html`<option value="all">All banks</option>`, ...E.banks(true).map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)]}</select>
      <label class="toggle sm"><input type="checkbox" data-change="books-inactive" ${raw(f.showInactive ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Show inactive books</span></label>
      <div class="legend-inline">${Object.entries(LEAF_TONE).map(([k, v]) => html`<span class="ls ${v}"><i></i>${k}</span>`)}<span class="ls l-cl"><i></i>cleared</span></div>
    </div>
    ${books.length ? html`<div class="book-grid">${books.map(bookCard)}</div>` : card({ body: empty('No cheque books here', 'book', can('write') ? btn('Add a book', { act: 'book-new', tone: 'primary', ic: 'plus' }) : '') })}`;
}

export function openBookForm(id, bankId) {
  if (!can('write')) return toast('Read-only role', 'error');
  const banks = E.banks();
  if (!banks.length) return toast('Add a bank first', 'warn');
  const ex = id ? byId('chequeBooks', id) : null;
  const b = ex ? JSON.parse(JSON.stringify(ex)) : makeChequeBook({ bankId: bankId || banks[0].id, bookNo: nextBookNo(), serialStart: '', serialEnd: '', pad: state.settings?.defaults?.chequeLeafPad || 6, leaves: [] });
  const used = ex ? arr(ex.leaves).filter(l => l.status !== 'available').length : 0;
  const m = modal({
    title: ex ? `Edit book ${b.bookNo}` : 'Add cheque book', icon: 'book', size: 'md',
    body: html`<form id="bkF">
      <div class="grid-2">
        ${selectField({ label: 'Bank', name: 'bankId', value: b.bankId, options: E.banks(true).map(x => ({ value: x.id, label: x.name })), attrs: used ? 'disabled' : '' })}
        ${field({ label: 'Book no.', name: 'bookNo', value: b.bookNo, required: true })}
      </div>
      <div class="grid-3">
        ${field({ label: 'First leaf', name: 'serialStart', value: ex ? b.serialStart : '', required: true, placeholder: '000101', attrs: 'inputmode="numeric"' })}
        ${field({ label: 'Last leaf', name: 'serialEnd', value: ex ? b.serialEnd : '', required: true, placeholder: '000150', attrs: 'inputmode="numeric"' })}
        ${field({ label: 'Digits', name: 'pad', type: 'number', value: b.pad, min: 1, max: 12 })}
      </div>
      <div class="note blue" id="bkPrev">${icon('info', 14)} Type the first and last leaf numbers.</div>
      ${ex && used ? html`<div class="note amber">${icon('alert', 14)} ${used} leaves already used — you can extend the range but not remove used leaves.</div>` : ''}
      ${toggleField({ label: 'Active', name: 'active', checked: b.active !== false })}
      ${textareaField({ label: 'Notes', name: 'notes', value: b.notes, rows: 2 })}
    </form>`,
    footer: html`${ex && can('delete') ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="bkDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn('Save', { tone: 'primary', ic: 'save', attrs: 'id="bkSave"' })}`
  });
  const F = m.$('#bkF');
  const prev = () => {
    const d = readForm(F);
    const s = parseInt(d.serialStart, 10), e = parseInt(d.serialEnd, 10);
    if (String(d.serialStart).length && !d.pad) F.querySelector('[name=pad]').value = String(d.serialStart).length;
    m.$('#bkPrev').innerHTML = Number.isFinite(s) && Number.isFinite(e) && e >= s
      ? `${icon('check', 14)} <b>${e - s + 1}</b> leaves: ${String(s).padStart(num(d.pad) || 6, '0')} → ${String(e).padStart(num(d.pad) || 6, '0')}`
      : `${icon('info', 14)} Type the first and last leaf numbers.`;
  };
  F.addEventListener('input', e => { if (e.target.name === 'serialStart' && !ex) F.querySelector('[name=pad]').value = e.target.value.length || 6; prev(); });
  prev();
  m.$('#bkSave').onclick = async () => {
    const d = readForm(F);
    const s = parseInt(d.serialStart, 10), e = parseInt(d.serialEnd, 10), pad = num(d.pad) || String(d.serialStart).length || 6;
    if (!d.bookNo) return invalid(F, 'bookNo', 'Book number is required');
    if (!Number.isFinite(s)) return invalid(F, 'serialStart', 'First leaf must be a number');
    if (!Number.isFinite(e) || e < s) return invalid(F, 'serialEnd', 'Last leaf must be ≥ first leaf');
    if (e - s > 2000) return invalid(F, 'serialEnd', 'A book can have at most 2000 leaves');
    let leaves;
    if (ex) {
      const keep = new Map(arr(ex.leaves).map(l => [parseInt(l.serial, 10), l]));
      const lost = arr(ex.leaves).filter(l => { const n = parseInt(l.serial, 10); return (n < s || n > e) && l.status !== 'available'; });
      if (lost.length) return toast(`Leaves ${lost.map(l => l.serial).slice(0, 4).join(', ')} are used — keep them in range`, 'error', 5000);
      leaves = makeLeaves(String(s), String(e), pad).map(l => keep.get(parseInt(l.serial, 10)) || l);
    } else leaves = makeLeaves(String(s), String(e), pad);
    const dupe = arr(state.data.chequeBooks).find(x => x.id !== b.id && x.bankId === (d.bankId || b.bankId) && arr(x.leaves).some(l => { const n = parseInt(l.serial, 10); return n >= s && n <= e; }));
    if (dupe && !await confirmDialog({ title: 'Overlapping leaves', message: `Book ${dupe.bookNo} already has leaves in this range. Save anyway?`, ok: 'Save anyway', tone: 'danger' })) return;
    const doc = makeChequeBook(Object.assign({}, b, { bankId: d.bankId || b.bankId, bookNo: d.bookNo, serialStart: String(s).padStart(pad, '0'), serialEnd: String(e).padStart(pad, '0'), pad, leaves, active: d.active, notes: d.notes }));
    m.close();
    await save('chequeBooks', doc);
    toast(`Book ${doc.bookNo} saved · ${leaves.length} leaves`, 'success');
  };
  m.$('#bkDel')?.addEventListener('click', async () => {
    if (used) return toast('This book has used leaves — mark it inactive instead', 'warn');
    if (!await confirmDialog({ title: `Delete book ${b.bookNo}?`, ok: 'Delete', tone: 'danger' })) return;
    m.close(); await remove('chequeBooks', b.id);
  });
}

async function leafAction(p) {
  const [bookId, idx] = p.split('|');
  const book = byId('chequeBooks', bookId);
  const leaf = arr(book?.leaves)[+idx];
  if (!leaf) return;
  if (leaf.chequeId && byId('cheques', leaf.chequeId)) {
    const { openChequeDetail } = await import('./cheques.js');
    return openChequeDetail(leaf.chequeId);
  }
  if (!can('write')) return;
  const opts = [
    leaf.status !== 'available' && { value: 'available', label: 'Available', desc: 'Put back into use', icon: 'check' },
    { value: 'write', label: 'Write a cheque on this leaf', desc: '', icon: 'cheque' },
    leaf.status !== 'spoiled' && { value: 'spoiled', label: 'Spoiled', desc: 'Damaged / mis-written', icon: 'x' },
    leaf.status !== 'void' && { value: 'void', label: 'Void', desc: 'Cancelled leaf', icon: 'ban' },
    leaf.status !== 'lost' && { value: 'lost', label: 'Lost', desc: 'Missing leaf — consider a stop-payment', icon: 'alert', tone: 'danger' }
  ].filter(Boolean);
  const r = await choiceDialog({ title: `Leaf ${leaf.serial} · ${leaf.status}`, options: opts, extra: html`<label class="field" style="margin-top:10px"><span>Note</span><input data-extra="note" value="${leaf.note || ''}"></label>` });
  if (!r) return;
  if (r.value === 'write') { const { openChequeForm } = await import('./cheques.js'); return openChequeForm(null, { bankId: book.bankId }); }
  const b = JSON.parse(JSON.stringify(book));
  b.leaves[+idx].status = r.value; b.leaves[+idx].note = r.extra.note || ''; if (r.value === 'available') b.leaves[+idx].chequeId = null;
  await save('chequeBooks', b, { summary: `Leaf ${leaf.serial} (book ${book.bookNo}) → ${r.value}` });
  toast(`Leaf ${leaf.serial} marked ${r.value}`, 'success');
}

page({ id: 'books', title: 'Cheque books', icon: 'book', group: 'Setup', order: 10, render, keywords: 'leaves serial' });
actions({
  'book-new': () => openBookForm(null, filters('books').bank !== 'all' ? filters('books').bank : null),
  'book-edit': id => openBookForm(id),
  'leaf': p => leafAction(p),
  'books-bank': v => { filters('books').bank = v; emit('rerender'); },
  'books-inactive': (v, el) => { filters('books').showInactive = el.checked; emit('rerender'); }
});
