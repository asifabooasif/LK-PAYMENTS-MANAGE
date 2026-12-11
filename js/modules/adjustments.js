/* ════════════════════════════════════════════════════════════════════
   ADJUSTMENTS — bank charges, interest, deposits, withdrawals,
   party cheques (floating → cleared / bounced), inter-bank transfers
   (linked pair), custom categories, receipts, recurring entries.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, dateFmt, fuzzy, toCSV, download, uid, monthStart, nowISO, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { ADJUSTMENT_TYPES } from '../config.js';
import { toast, actions, modal, confirmDialog, promptDialog, field, selectField, readForm, invalid, empty, pageHead, card, btn, kpi, table, badge, toggleField, popMenu } from '../core/ui.js';
import { save, saveMany, remove } from '../core/db.js';
import { makeBankAdjustment } from '../core/models.js';
import { barChart } from '../core/charts.js';
import * as E from '../core/engine.js';

const FORM_TYPES = ['bank_charge', 'interest', 'deposit', 'withdrawal', 'party_cheque', 'transfer', 'custom'];

export function adjBadge(a) {
  if (a.type === 'transfer_out') return badge('Transfer out', 'amber', 'upload');
  if (a.type === 'transfer_in') return badge('Transfer in', 'green', 'download');
  if (a.type === 'party_cheque') return a.status === 'floating' ? badge('Party chq · floating', 'amber', 'clock') : a.status === 'bounced' ? badge('Party chq · bounced', 'red', 'xCircle') : badge('Party chq · cleared', 'green', 'scroll');
  if (a.customName) return badge(a.customName, 'gray', 'tag');
  const t = ADJUSTMENT_TYPES[a.type];
  return badge(t?.label || a.type, a.direction === 'credit' ? 'blue' : 'violet', t?.icon);
}
function nextRef() { return 'ADJ-' + new Date().getFullYear() + '-' + String(Math.floor(Math.random() * 9000 + 1000)); }

function render(params) {
  if (params.new) setTimeout(() => { setParams({ new: '', bank: '' }); openAdjForm(null, { bankId: params.bank }); }, 30);
  const f = filters('adjustments', { bank: 'all', type: 'all', from: '', to: '', q: '', status: 'all' });
  const all = arr(state.data.bankAdjustments);
  const list = all.filter(a => (f.bank === 'all' || a.bankId === f.bank)
    && (f.type === 'all' || a.type === f.type || (f.type === 'transfer' && /^transfer/.test(a.type)) || (f.type === 'custom' && a.customName && !/^transfer/.test(a.type)))
    && (f.status === 'all' || (f.status === 'floating' ? a.status === 'floating' : f.status === 'bounced' ? a.status === 'bounced' : E.adjCounts(a)))
    && (!f.from || a.date >= f.from) && (!f.to || a.date <= f.to)
    && fuzzy(`${a.reason} ${a.reference} ${a.customName || ''} ${a.notes} ${a.amount}`, f.q))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)));
  const counted = list.filter(E.adjCounts);
  const credits = sum(counted.filter(a => E.signed(a) > 0), E.signed), debits = -sum(counted.filter(a => E.signed(a) < 0), E.signed);
  const floating = list.filter(a => a.status === 'floating');
  const recurring = all.filter(a => a.isRecurring && !/^transfer_in$/.test(a.type));
  const byType = {};
  counted.forEach(a => { const k = a.customName && !/^transfer/.test(a.type) ? a.customName : (ADJUSTMENT_TYPES[a.type]?.label || a.type); byType[k] = addM(byType[k] || 0, Math.abs(E.signed(a))); });
  const typeKeys = Object.keys(byType).sort((a, b) => byType[b] - byType[a]).slice(0, 8);
  return html`
    ${pageHead({ title: 'Bank adjustments', icon: 'wrench', sub: 'Everything that moves money besides your own cheques',
      actions: html`${btn('Export', { act: 'adj-export', ic: 'download', tone: 'ghost' })}${can('write') ? btn('New adjustment', { act: 'adj-new', ic: 'plus', tone: 'primary' }) : ''}` })}
    <div class="kpi-grid">
      ${kpi({ label: 'Credits', value: credits, icon: 'moneyIn', tone: 'green', sub: `${counted.filter(a => E.signed(a) > 0).length} entries` })}
      ${kpi({ label: 'Debits', value: debits, icon: 'moneyOut', tone: 'red', sub: `${counted.filter(a => E.signed(a) < 0).length} entries` })}
      ${kpi({ label: 'Net impact', value: credits - debits, icon: 'activity', tone: credits - debits >= 0 ? 'blue' : 'amber' })}
      ${kpi({ label: 'Party cheques floating', value: sum(floating, a => Math.abs(E.signed(a))), icon: 'clock', tone: 'amber', sub: `${floating.length} not yet cleared`, act: 'adj-status', id: 'floating' })}
    </div>
    ${typeKeys.length > 1 ? card({ title: 'By category', icon: 'bars', body: barChart({ labels: typeKeys, series: [{ name: 'Amount', color: '#22c3a6', values: typeKeys.map(k => byType[k]) }], height: 180 }) }) : ''}
    ${recurring.length && can('write') ? card({ title: 'Recurring entries', icon: 'rotate', sub: 'post this month’s copy in one click', body: html`<div class="recur">${recurring.map(a => {
      const posted = all.some(x => x.recurringOf === a.id && x.date >= monthStart(today())) || a.date >= monthStart(today());
      return html`<div class="recur-i"><div>${adjBadge(a)}<b>${a.reason}</b><small>${E.bankName(a.bankId)} · ${money(E.signed(a), { sign: true })}</small></div>${posted ? badge('posted this month', 'green', 'check') : btn('Post now', { act: 'adj-post-recurring', id: a.id, size: 'xs', tone: 'primary' })}</div>`;
    })}</div>` }) : ''}
    <div class="toolbar">
      <div class="search-box">${icon('search', 16)}<input type="search" id="adjQ" placeholder="Reason, reference, amount…" value="${f.q}" data-input="adj-q"></div>
      <select class="sel" data-change="adj-bank">${[html`<option value="all">All banks</option>`, ...E.banks(true).map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)]}</select>
      <select class="sel" data-change="adj-type">${[html`<option value="all">All types</option>`, ...FORM_TYPES.map(k => html`<option value="${k}" ${raw(f.type === k ? 'selected' : '')}>${ADJUSTMENT_TYPES[k].label}</option>`), html`<option value="correction" ${raw(f.type === 'correction' ? 'selected' : '')}>Correction (legacy)</option>`]}</select>
      <select class="sel" data-change="adj-status">${[['all', 'Any status'], ['settled', 'Settled'], ['floating', 'Floating'], ['bounced', 'Bounced']].map(([v, l]) => html`<option value="${v}" ${raw(f.status === v ? 'selected' : '')}>${l}</option>`)}</select>
      <div class="date-range"><input type="date" value="${f.from}" data-change="adj-from"><span>→</span><input type="date" value="${f.to}" data-change="adj-to"></div>
    </div>
    ${card({ pad: false, body: table({ id: 'adjustments', rows: list, rowAct: 'adj-edit', empty: 'No adjustments match', rowCls: a => a.status === 'bounced' ? 'row-dim' : '', columns: [
      { key: 'date', label: 'Date', render: a => dateFmt(a.date) },
      { key: 'bankId', label: 'Bank', sort: a => E.bankName(a.bankId), render: a => E.bankName(a.bankId) },
      { key: 'type', label: 'Type', render: a => adjBadge(a) },
      { key: 'reason', label: 'Reason', render: a => html`<div class="cell-main"><b>${a.reason || '—'}</b><small>${a.reference || ''}${a.attachment ? html` · ${icon('file', 11)} receipt` : ''}${a.isRecurring ? html` · ${icon('rotate', 11)} recurring` : ''}</small></div>` },
      { key: 'signedAmount', label: 'Amount', align: 'right', sort: a => E.signed(a), render: a => html`<b class="${a.status === 'floating' ? 'txt-amber' : E.signed(a) > 0 ? 'txt-green' : 'txt-red'}">${money(E.signed(a), { sign: true })}</b>` },
      { key: '_a', label: '', sort: false, cls: 'actions', render: a => html`<div class="row-acts" data-stop>${a.status === 'floating' && can('write') ? btn('Cleared', { act: 'adj-clear', id: a.id, size: 'xs', tone: 'green', ic: 'check', attrs: 'data-stop' }) : ''}<button class="icon-btn sm" data-act="adj-menu" data-id="${a.id}" data-stop>${icon('more', 16)}</button></div>` }
    ], foot: html`<tr><td colspan="4" class="num">Net of settled (${counted.length})</td><td class="num"><b>${money(credits - debits, { sign: true })}</b></td><td></td></tr>` }) })}`;
}

async function compressImage(file) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const max = 1200, s = Math.min(1, max / Math.max(img.width, img.height));
  const cv = document.createElement('canvas'); cv.width = img.width * s; cv.height = img.height * s;
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  let q = .72, out = cv.toDataURL('image/jpeg', q);
  while (out.length > 700000 && q > .3) { q -= .12; out = cv.toDataURL('image/jpeg', q); }
  return out;
}

export function openAdjForm(id, preset = {}) {
  if (!can('write')) return toast('Read-only role', 'error');
  const banks = E.banks();
  if (!banks.length) return toast('Add a bank first', 'warn');
  const ex = id ? byId('bankAdjustments', id) : null;
  const a = ex ? JSON.parse(JSON.stringify(ex)) : makeBankAdjustment({ bankId: preset.bankId || banks[0].id, type: preset.type || 'bank_charge', direction: 'debit', amount: preset.amount || 0, reason: preset.reason || '', date: preset.date || today() });
  const isTransfer = /^transfer/.test(a.type);
  const formType = ex ? (isTransfer ? 'transfer' : (a.customName && !FORM_TYPES.includes(a.type) ? 'custom' : a.type)) : a.type;
  const pair = ex && a.transferGroupId ? arr(state.data.bankAdjustments).find(x => x.transferGroupId === a.transferGroupId && x.id !== a.id) : null;
  let attachment = a.attachment || '';
  const m = modal({
    title: ex ? 'Edit adjustment' : 'New adjustment', icon: 'wrench', size: 'lg',
    body: html`<form id="adF">
      <div class="type-pick">${FORM_TYPES.map(k => html`<label class="tp ${formType === k ? 'on' : ''}"><input type="radio" name="type" value="${k}" ${raw(formType === k ? 'checked' : '')} ${raw(ex && (isTransfer || k === 'transfer') && formType !== k ? 'disabled' : '')}>${icon(ADJUSTMENT_TYPES[k].icon, 18)}<span>${ADJUSTMENT_TYPES[k].label}</span></label>`)}</div>
      <div class="grid-3">
        ${selectField({ label: 'Bank', name: 'bankId', value: isTransfer && a.type === 'transfer_in' && pair ? pair.bankId : a.bankId, options: E.banks(true).map(b => ({ value: b.id, label: b.name })), attrs: ex && isTransfer ? 'disabled' : '' })}
        ${field({ label: 'Date', name: 'date', type: 'date', value: a.date, required: true })}
        ${field({ label: 'Amount', name: 'amount', type: 'number', step: '0.01', min: 0, value: a.amount || '', required: true, prefix: 'Rs.' })}
      </div>
      <div class="grid-3" id="adRow2">
        <div id="adDirWrap">${selectField({ label: 'Direction', name: 'direction', value: a.direction, options: [{ value: 'debit', label: '− Debit (money out)' }, { value: 'credit', label: '+ Credit (money in)' }] })}</div>
        <div id="adDestWrap">${selectField({ label: 'Transfer to', name: 'destBankId', value: isTransfer && pair ? (a.type === 'transfer_out' ? pair.bankId : a.bankId) : '', options: E.banks().map(b => ({ value: b.id, label: b.name })), placeholder: '— destination —', attrs: ex ? 'disabled' : '' })}</div>
        <div id="adCustWrap">${field({ label: 'Category name', name: 'customName', value: !isTransfer ? a.customName || '' : '', placeholder: 'e.g. Loan instalment', list: 'custCats' })}</div>
        <div id="adFloatWrap">${toggleField({ label: 'Floating — not cleared yet', name: 'floating', checked: a.status === 'floating', hint: 'Adds to bank only when you mark it cleared' })}</div>
      </div>
      <datalist id="custCats">${[...new Set(arr(state.data.bankAdjustments).map(x => x.customName).filter(n => n && !/^Transfer/.test(n)))].map(n => html`<option value="${n}">`)}</datalist>
      <div class="grid-2">
        ${field({ label: 'Reason / description', name: 'reason', value: a.reason, required: true, placeholder: 'e.g. Cheque from Kamal Stores' })}
        ${field({ label: 'Reference / slip no.', name: 'reference', value: a.reference, placeholder: 'Auto if blank' })}
      </div>
      <div class="grid-2">
        ${field({ label: 'Notes', name: 'notes', value: a.notes })}
        <div class="field"><span>Receipt / slip photo</span><div class="file-drop" id="adFile">${icon('fileUp', 18)}<span id="adFileT">${attachment ? 'Receipt attached — click to replace' : 'Drop or click to attach'}</span><input type="file" accept="image/*" id="adFileIn"></div>${attachment && attachment.startsWith('data:') ? html`<img class="thumb" id="adThumb" src="${attachment}">` : html`<img class="thumb" id="adThumb" style="display:none">`}</div>
      </div>
      ${toggleField({ label: 'Recurring every month', name: 'isRecurring', checked: !!a.isRecurring, hint: 'Shows in “Recurring entries” so you can post it monthly in one click' })}
      <div class="impact" id="adImpact"></div>
    </form>`,
    footer: html`${ex && can('delete') ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="adDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn(ex ? 'Update' : 'Save', { tone: 'primary', ic: 'save', attrs: 'id="adSave"' })}`
  });
  const F = m.$('#adF');
  const g = n => F.querySelector(`[name="${n}"]`);
  const type = () => F.querySelector('[name=type]:checked')?.value || formType;
  const ui = () => {
    const t = type();
    F.querySelectorAll('.tp').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
    m.$('#adDirWrap').style.display = t === 'transfer' || t === 'party_cheque' ? 'none' : '';
    m.$('#adDestWrap').style.display = t === 'transfer' ? '' : 'none';
    m.$('#adCustWrap').style.display = t === 'custom' ? '' : 'none';
    m.$('#adFloatWrap').style.display = t === 'party_cheque' ? '' : 'none';
    if (!ex && ADJUSTMENT_TYPES[t] && t !== 'custom') g('direction').value = ADJUSTMENT_TYPES[t].dir;
    if (t === 'party_cheque') g('direction').value = 'credit';
    impact();
  };
  const impact = () => {
    const t = type(), amt = num(g('amount').value), bankId = g('bankId').value;
    const bal = E.balances(bankId);
    let h;
    if (t === 'transfer') {
      const to = g('destBankId').value, bt = to ? E.balances(to) : null;
      h = html`<div class="imp-h">${icon('swap', 15)} Transfer impact</div><div class="imp-row"><span>${E.bankName(bankId)}</span><b>${money(bal.bank)} → <span class="txt-red">${money(bal.bank - amt)}</span></b></div>${bt ? html`<div class="imp-row"><span>${E.bankName(to)}</span><b>${money(bt.bank)} → <span class="txt-green">${money(bt.bank + amt)}</span></b></div>` : html`<div class="note amber">Pick a destination bank</div>`}`;
    } else {
      const s = (g('direction').value === 'credit' ? 1 : -1) * amt;
      const fl = t === 'party_cheque' && g('floating').checked;
      const prev = ex && E.adjCounts(ex) && ex.bankId === bankId ? E.signed(ex) : 0;
      h = html`<div class="imp-h">${icon('activity', 15)} Impact on ${E.bankName(bankId)}</div><div class="imp-row"><span>Bank balance</span><b>${money(bal.bank)} → ${money(fl ? bal.bank - prev : bal.bank - prev + s)}</b></div><div class="imp-row"><span>Book balance</span><b>${money(bal.book)} → ${money(fl ? bal.book - prev : bal.book - prev + s)}</b></div>${fl ? html`<div class="note amber">${icon('clock', 14)} Floating — balance changes when you mark it cleared</div>` : ''}`;
    }
    m.$('#adImpact').innerHTML = String(h);
  };
  F.addEventListener('change', ui); F.addEventListener('input', impact);
  const fileIn = m.$('#adFileIn');
  m.$('#adFile').onclick = () => fileIn.click();
  fileIn.onchange = async () => {
    const file = fileIn.files[0]; if (!file) return;
    try { attachment = await compressImage(file); m.$('#adThumb').src = attachment; m.$('#adThumb').style.display = ''; m.$('#adFileT').textContent = file.name; }
    catch { toast('Could not read that image', 'error'); }
  };
  ui();

  m.$('#adSave').onclick = async () => {
    const d = readForm(F); const t = type();
    const amount = num(d.amount);
    if (!(amount > 0)) return invalid(F, 'amount', 'Amount must be more than zero');
    if (!d.reason) return invalid(F, 'reason', 'Reason is required');
    const reference = d.reference || a.reference || nextRef();
    if (t === 'transfer') {
      if (ex) {
        const items = [ex, pair].filter(Boolean).map(x => ({ col: 'bankAdjustments', doc: makeBankAdjustment(Object.assign({}, x, { date: d.date, amount, reason: d.reason, reference, notes: d.notes, attachment, isRecurring: d.isRecurring })) }));
        m.close(); await saveMany(items); return toast('Transfer updated', 'success');
      }
      if (!d.destBankId || d.destBankId === d.bankId) return invalid(F, 'destBankId', 'Pick a different destination bank');
      const groupId = uid();
      const out = makeBankAdjustment({ bankId: d.bankId, date: d.date, type: 'transfer_out', direction: 'debit', amount, reason: d.reason, notes: d.notes, reference, transferGroupId: groupId, isRecurring: d.isRecurring, attachment });
      out.customName = 'Transfer to ' + E.bankName(d.destBankId);
      const inn = makeBankAdjustment({ bankId: d.destBankId, date: d.date, type: 'transfer_in', direction: 'credit', amount, reason: d.reason, notes: d.notes, reference, transferGroupId: groupId });
      inn.customName = 'Transfer from ' + E.bankName(d.bankId);
      m.close(); await saveMany([{ col: 'bankAdjustments', doc: out, summary: `Transfer ${money(amount)} ${E.bankName(d.bankId)} → ${E.bankName(d.destBankId)}` }, { col: 'bankAdjustments', doc: inn, silent: true }]);
      return toast('Transfer recorded', 'success');
    }
    const data = Object.assign({}, a, { bankId: d.bankId, date: d.date, type: t, direction: t === 'party_cheque' ? 'credit' : d.direction, amount, reason: d.reason, reference, notes: d.notes, isRecurring: d.isRecurring, attachment });
    if (t === 'custom') { if (!d.customName) return invalid(F, 'customName', 'Name the category'); data.customName = d.customName; } else if (!isTransfer) delete data.customName;
    if (t === 'party_cheque') { data.status = d.floating ? 'floating' : (a.status === 'bounced' ? 'bounced' : 'cleared'); if (!d.floating && !a.clearedAt) data.clearedAt = nowISO(); }
    else if (data.status === 'floating') delete data.status;
    if (!attachment) delete data.attachment;
    m.close();
    await save('bankAdjustments', makeBankAdjustment(data), { summary: `${ex ? 'Updated' : 'Added'} ${ADJUSTMENT_TYPES[t]?.label || t}: ${d.reason} ${money(amount)}` });
    toast(ex ? 'Adjustment updated' : 'Adjustment saved', 'success');
  };
  m.$('#adDel')?.addEventListener('click', async () => { m.close(); deleteAdj(a.id); });
}

async function deleteAdj(id) {
  const a = byId('bankAdjustments', id); if (!a) return;
  const pair = a.transferGroupId ? arr(state.data.bankAdjustments).filter(x => x.transferGroupId === a.transferGroupId && x.id !== id) : [];
  if (!await confirmDialog({ title: 'Delete adjustment?', message: `${a.reason} · ${money(E.signed(a), { sign: true })}${pair.length ? ' — the linked transfer entry is deleted too.' : ''}`, ok: 'Delete', tone: 'danger', icon: 'trash' })) return;
  await remove('bankAdjustments', id);
  for (const p of pair) await remove('bankAdjustments', p.id, { silent: true });
  toast('Moved to Trash', 'success');
}

page({ id: 'adjustments', title: 'Adjustments', icon: 'wrench', group: 'Money', order: 20, render, keywords: 'bank charge deposit transfer party cheque interest' });
actions({
  'adj-new': () => openAdjForm(null, { bankId: filters('adjustments').bank !== 'all' ? filters('adjustments').bank : undefined }),
  'adj-edit': id => openAdjForm(id),
  'adj-delete': id => deleteAdj(id),
  'adj-clear': async id => {
    const a = byId('bankAdjustments', id);
    const d = await promptDialog({ title: `Party cheque cleared · ${money(a.amount)}`, label: 'Cleared on', type: 'date', value: today(), ok: 'Mark cleared' });
    if (d === null) return;
    const x = JSON.parse(JSON.stringify(a)); x.status = 'cleared'; x.clearedAt = new Date((d || today()) + 'T12:00:00').toISOString();
    await save('bankAdjustments', x, { summary: `Party cheque cleared: ${a.reason}` }); toast(`${money(a.amount)} added to ${E.bankName(a.bankId)}`, 'success');
  },
  'adj-bounce': async id => {
    const a = byId('bankAdjustments', id);
    const r = await promptDialog({ title: 'Party cheque bounced', label: 'Reason', placeholder: 'e.g. Insufficient funds', ok: 'Mark bounced' });
    if (r === null) return;
    const x = JSON.parse(JSON.stringify(a)); x.status = 'bounced'; x.bounceReason = r; x.bouncedAt = nowISO();
    await save('bankAdjustments', x, { summary: `Party cheque bounced: ${a.reason}` }); toast('Marked bounced', 'warn');
  },
  'adj-receipt': id => { const a = byId('bankAdjustments', id); if (a?.attachment?.startsWith('data:')) modal({ title: 'Receipt', size: 'lg', body: html`<img src="${a.attachment}" style="width:100%;border-radius:12px">` }); else toast('No image stored for this entry', 'info'); },
  'adj-menu': (id, el) => {
    const a = byId('bankAdjustments', id);
    popMenu(el, [
      can('write') && { label: 'Edit', icon: 'edit', act: 'adj-edit', id },
      a.attachment && { label: 'View receipt', icon: 'file', act: 'adj-receipt', id },
      a.type === 'party_cheque' && a.status === 'floating' && can('write') && { label: 'Mark cleared', icon: 'check', act: 'adj-clear', id },
      a.type === 'party_cheque' && a.status !== 'bounced' && can('write') && { label: 'Mark bounced', icon: 'xCircle', act: 'adj-bounce', id, tone: 'danger' },
      can('write') && { label: 'Duplicate', icon: 'copy', onClick: () => openAdjForm(null, { bankId: a.bankId, type: /^transfer/.test(a.type) ? 'transfer' : a.type, amount: a.amount, reason: a.reason }) },
      can('delete') && '-', can('delete') && { label: 'Delete', icon: 'trash', act: 'adj-delete', id, tone: 'danger' }
    ]);
  },
  'adj-post-recurring': async id => {
    const a = byId('bankAdjustments', id);
    const d = await promptDialog({ title: `Post “${a.reason}” for this month`, label: 'Date', type: 'date', value: today().slice(0, 8) + a.date.slice(8, 10), ok: 'Post' });
    if (!d) return;
    const copy = makeBankAdjustment(Object.assign({}, a, { id: undefined, date: d, reference: nextRef(), recurringOf: a.id, isRecurring: false, createdAt: undefined, attachment: undefined }));
    delete copy.attachment;
    if (copy.type === 'party_cheque') copy.status = 'floating';
    await save('bankAdjustments', copy, { summary: `Posted recurring: ${a.reason}` }); toast('Posted', 'success');
  },
  'adj-q': v => { filters('adjustments').q = v; emit('rerender'); },
  'adj-bank': v => { filters('adjustments').bank = v; emit('rerender'); },
  'adj-type': v => { filters('adjustments').type = v; emit('rerender'); },
  'adj-status': v => { filters('adjustments').status = v; emit('rerender'); },
  'adj-from': v => { filters('adjustments').from = v; emit('rerender'); },
  'adj-to': v => { filters('adjustments').to = v; emit('rerender'); },
  'adj-export': () => download(`adjustments-${today()}.csv`, toCSV(['Date', 'Bank', 'Type', 'Category', 'Reason', 'Reference', 'Direction', 'Amount', 'Signed', 'Status', 'Notes'],
    arr(state.data.bankAdjustments).sort((a, b) => String(a.date).localeCompare(String(b.date))).map(a => [a.date, E.bankName(a.bankId), a.type, a.customName || '', a.reason, a.reference, a.direction, num(a.amount).toFixed(2), E.signed(a).toFixed(2), a.status || 'settled', a.notes || ''])))
});
