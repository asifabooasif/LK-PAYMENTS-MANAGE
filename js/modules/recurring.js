/* ════════════════════════════════════════════════════════════════════
   RECURRING CHEQUES page + auto-creator.
   Creates the cheque (status "scheduled", no number yet) N days before
   it is due, so it shows in Approvals and in every forecast.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, byId, can, emit, on } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, relDays } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, empty, badge, modal, field, selectField, textareaField, readForm, kpi, confirmDialog, popMenu, invalid, toggleField } from '../core/ui.js';
import { save, saveMany, remove } from '../core/db.js';
import { makeRecurring, makeCheque } from '../core/models.js';
import * as R from '../core/recurring.js';
import * as E from '../core/engine.js';

/* Create every due cheque. Returns count. Safe to call repeatedly (month marker). */
export async function runRecurring({ quiet = false } = {}) {
  if (!can('write')) return 0;
  const list = R.due();
  if (!list.length) return 0;
  const items = [];
  list.forEach(({ r, dates }) => {
    dates.forEach(d => {
      const c = makeCheque({ bankId: r.bankId, payeeId: r.payeeId, payeeName: r.payeeName || byId('payees', r.payeeId)?.name || '', amount: num(r.amount), chequeDate: d, status: 'scheduled', memo: r.memo });
      c.recurringId = r.id; c.notes = `Recurring cheque (${r.every > 1 ? 'every ' + r.every + ' months' : 'monthly'})`;
      items.push({ col: 'cheques', doc: c, summary: `Recurring: ${r.payeeName} ${money(r.amount)} for ${dateFmt(d)}` });
    });
    items.push({ col: 'recurring', doc: { ...r, lastCreatedMonth: dates[dates.length - 1].slice(0, 7) }, silent: true });
  });
  await saveMany(items);
  const n = items.filter(i => i.col === 'cheques').length;
  if (!quiet || n) toast(`${n} recurring cheque${n > 1 ? 's' : ''} added — give ${n > 1 ? 'them' : 'it'} a number when you write ${n > 1 ? 'them' : 'it'}`, 'info', 6000);
  return n;
}

function render() {
  const t = today(), list = arr(state.data.recurring).slice().sort((a, b) => String(a.payeeName).localeCompare(b.payeeName));
  const active = list.filter(r => r.active !== false);
  const nextOf = r => R.occurrences(r, t, shiftDate(t, 400))[0];
  const monthTotal = sum(active.filter(r => num(r.every) <= 1), 'amount');
  const next30 = sum(active.flatMap(r => R.occurrences(r, t, shiftDate(t, 30)).map(() => num(r.amount))));
  const due = R.due();
  return html`
    ${pageHead({ title: 'Recurring cheques', icon: 'rotate', sub: 'Rent, loans and fixed payments — created automatically before they’re due', actions: html`${due.length && can('write') ? btn(`Create ${due.reduce((a, x) => a + x.dates.length, 0)} due now`, { act: 'rec-run', ic: 'zap' }) : ''}${can('write') ? btn('New recurring', { act: 'rec-new', tone: 'primary', ic: 'plus' }) : ''}` })}
    <div class="kpi-grid">
      ${kpi({ label: 'Active', value: active.length, isMoney: false, icon: 'rotate', tone: 'blue' })}
      ${kpi({ label: 'Every month', value: monthTotal, icon: 'calendar', tone: 'violet' })}
      ${kpi({ label: 'Next 30 days', value: next30, icon: 'moneyOut', tone: 'red' })}
      ${kpi({ label: 'Created ahead', value: num(state.settings?.planning?.recurringDaysAhead ?? 10), isMoney: false, icon: 'clock', tone: 'teal', sub: 'days before due (Settings)' })}
    </div>
    ${card({ title: 'Templates', pad: false, body: list.length ? html`<div class="ap-list" style="padding:12px 14px">${list.map(r => { const n = nextOf(r); return html`<div class="ap-row ${r.active === false ? 'muted-row' : ''}">
      <div class="ap-date"><b>Day ${r.dayOfMonth}</b>${badge(num(r.every) > 1 ? `every ${r.every} mo` : 'monthly', 'blue')}</div>
      <div class="ap-main"><b>${r.payeeName}</b><small>${E.bankName(r.bankId)}${r.memo ? ' · ' + r.memo : ''} · from ${r.startMonth}${r.endMonth ? ' to ' + r.endMonth : ''}${r.lastCreatedMonth ? ' · created up to ' + r.lastCreatedMonth : ''}</small></div>
      <div class="ap-amt"><b>${money(r.amount)}</b><small>${r.active === false ? 'paused' : n ? 'next ' + dateFmt(n, 'short') + ' · ' + relDays(n) : 'finished'}</small></div>
      <div class="ap-acts">${can('write') ? html`<button class="icon-btn sm" data-act="rec-menu" data-id="${r.id}">${icon('more', 16)}</button>` : ''}</div></div>`; })}</div>` : empty('No recurring cheques yet — add rent, loan instalments or fixed supplier payments', 'rotate') })}`;
}

function recForm(id) {
  const ex = id ? byId('recurring', id) : null;
  const r = ex ? { ...ex } : makeRecurring({ bankId: E.banks()[0]?.id });
  const payees = arr(state.data.payees).filter(p => !p.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const m = modal({ title: ex ? 'Edit recurring cheque' : 'New recurring cheque', icon: 'rotate', body: html`<form id="rcF">
    ${selectField({ label: 'Payee', name: 'payeeId', value: r.payeeId || '', required: true, placeholder: 'Choose payee…', options: payees.map(p => ({ value: p.id, label: p.name })) })}
    <div class="grid-2">${field({ label: 'Amount', name: 'amount', type: 'number', step: '0.01', value: r.amount || '', prefix: 'Rs.', required: true })}${selectField({ label: 'Bank', name: 'bankId', value: r.bankId, options: E.banks().map(b => ({ value: b.id, label: b.name })) })}</div>
    <div class="grid-2">${field({ label: 'Day of month (1–28)', name: 'dayOfMonth', type: 'number', value: r.dayOfMonth })}${selectField({ label: 'Repeat', name: 'every', value: String(r.every), options: [{ value: '1', label: 'Every month' }, { value: '2', label: 'Every 2 months' }, { value: '3', label: 'Every 3 months' }, { value: '6', label: 'Every 6 months' }, { value: '12', label: 'Every year' }] })}</div>
    <div class="grid-2">${field({ label: 'First month', name: 'startMonth', type: 'month', value: r.startMonth })}${field({ label: 'Last month (optional)', name: 'endMonth', type: 'month', value: r.endMonth })}</div>
    ${field({ label: 'Memo', name: 'memo', value: r.memo, placeholder: 'e.g. Shop rent' })}
    ${toggleField({ label: 'Active', name: 'active', checked: r.active !== false })}</form>`,
    footer: html`${btn('Cancel', { act: 'close-modal', tone: 'ghost' })}${btn('Save', { act: 'rec-save', tone: 'primary', ic: 'save' })}` });
  actions({ 'rec-save': async () => {
    const f = m.$('#rcF'), d = readForm(f);
    if (!d.payeeId) return invalid(f, 'payeeId', 'Choose the payee');
    if (!(num(d.amount) > 0)) return invalid(f, 'amount', 'Enter the amount');
    const day = num(d.dayOfMonth); if (day < 1 || day > 28) return invalid(f, 'dayOfMonth', 'Day must be 1 to 28 (works in every month)');
    if (d.endMonth && d.endMonth < d.startMonth) return invalid(f, 'endMonth', 'Last month is before the first month');
    const doc = makeRecurring(Object.assign({}, r, d, { payeeName: byId('payees', d.payeeId)?.name || '', amount: num(d.amount), dayOfMonth: day, every: num(d.every), active: !!d.active }));
    await save('recurring', doc, { summary: `${ex ? 'Updated' : 'New'} recurring ${doc.payeeName} ${money(doc.amount)} day ${day}` });
    m.close(); toast('Saved', 'success'); runRecurring({ quiet: true });
  } });
}

page({ id: 'recurring', title: 'Recurring', icon: 'rotate', group: 'Cheques', order: 16, render, keywords: 'rent loan monthly repeat standing' });
actions({
  'rec-new': () => recForm(null),
  'rec-run': () => runRecurring(),
  'rec-menu': (id, el) => { const r = byId('recurring', id); popMenu(el, [
    { label: 'Edit', icon: 'edit', onClick: () => recForm(id) },
    { label: r.active === false ? 'Resume' : 'Pause', icon: r.active === false ? 'play' : 'pause', onClick: () => save('recurring', { ...r, active: r.active === false }, { summary: `${r.active === false ? 'Resumed' : 'Paused'} recurring ${r.payeeName}` }) },
    can('delete') && { label: 'Delete', icon: 'trash', tone: 'danger', onClick: async () => { if (await confirmDialog({ title: `Delete recurring ${r.payeeName}?`, message: 'Cheques already created stay.', tone: 'danger', ok: 'Delete' })) remove('recurring', id); } }
  ].filter(Boolean)); }
});
