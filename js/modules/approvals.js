/* ════════════════════════════════════════════════════════════════════
   APPROVALS — everything waiting for a decision, in one place:
   due today / overdue / coming up, floating cheques to clear,
   bounced cheques waiting for re-credit, snoozed items.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, can, emit } from '../core/store.js';
import { html, money, num, arr, sum, today, shiftDate, dateFmt, diffDays, relDays } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, modal, confirmDialog, statusBadge, badge, empty, pageHead, card, btn, kpi } from '../core/ui.js';
import * as E from '../core/engine.js';

function dueRow(c, kind) {
  const d = diffDays(c.chequeDate, today());
  const tag = d > 0 ? badge(`${d}d overdue`, 'red') : d === 0 ? badge('Today', 'amber') : badge(relDays(c.chequeDate), 'blue');
  const bal = E.balances(c.bankId);
  return html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}">
    <div class="ap-date"><b>${dateFmt(c.chequeDate, 'short')}</b>${tag}</div>
    <div class="ap-main"><b>${c.payeeName}</b><small><span class="mono">#${c.chequeNo || '—'}</span> · ${E.bankName(c.bankId)}${c.memo ? ' · ' + c.memo : ''}</small>${c.approvalStage === 'awaiting_second' ? badge(`2nd approval needed · 1st by ${(c.approvals || [])[0]?.by || ''}`, 'blue', 'users') : E.needsTwo(c) ? badge('2-person approval', 'blue', 'users') : ''}</div>
    <div class="ap-amt"><b>${money(c.amount)}</b><small class="${bal.book - num(c.amount) < 0 ? 'txt-red' : 'muted'}">book after ${money(bal.book - num(c.amount))}</small></div>
    <div class="ap-acts" data-stop>
      ${kind === 'approve' && can('approve') ? html`${btn('Approve', { act: 'cheque-approve', id: c.id, tone: 'primary', size: 'sm', ic: 'check', attrs: 'data-stop' })}${btn('', { act: 'cheque-reject', id: c.id, size: 'sm', ic: 'x', title: 'Reject', attrs: 'data-stop' })}${btn('', { act: 'cheque-snooze', id: c.id, size: 'sm', ic: 'zzz', tone: 'ghost', title: 'Snooze', attrs: 'data-stop' })}` : ''}
      ${kind === 'clear' && can('approve') ? html`${btn('Cleared', { act: 'cheque-clear', id: c.id, tone: 'green', size: 'sm', ic: 'checkCircle', attrs: 'data-stop' })}${btn('', { act: 'cheque-bounce', id: c.id, size: 'sm', ic: 'xCircle', tone: 'danger ghost', title: 'Bounced', attrs: 'data-stop' })}` : ''}
      ${kind === 'recredit' && can('approve') ? btn('Confirm re-credit', { act: 'cheque-recredit', id: c.id, tone: 'green', size: 'sm', ic: 'moneyIn', attrs: 'data-stop' }) : ''}
      ${kind === 'snoozed' ? btn('Wake up', { act: 'ap-unsnooze', id: c.id, size: 'sm', ic: 'bell', attrs: 'data-stop' }) : ''}
    </div>
  </div>`;
}

function render() {
  const t = today();
  const due = E.needsApproval();
  const overdue = due.filter(c => c.chequeDate < t), todayL = due.filter(c => c.chequeDate === t);
  const soon = arr(state.data.cheques).filter(c => c.status === 'scheduled' && c.chequeDate > t && c.chequeDate <= shiftDate(t, 7)).sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  const floating = arr(state.data.cheques).filter(c => c.status === 'approved').sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  const clearable = floating.filter(c => E.effectiveDate(c) <= t);
  const later = floating.filter(c => E.effectiveDate(c) > t);
  const recredit = arr(state.data.cheques).filter(c => c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited);
  const snoozed = E.needsApproval(true).filter(c => E.isSnoozed(c.id));
  const partyFloat = arr(state.data.bankAdjustments).filter(a => a.status === 'floating').sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const section = (title, ic, list, kind, extra) => list.length ? card({
    title, icon: ic, sub: `${list.length} · ${money(sum(list, 'amount'))}`, pad: false, actions: extra,
    body: html`<div class="ap-list">${list.map(c => dueRow(c, kind))}</div>`
  }) : '';

  return html`
    ${pageHead({ title: 'Approvals', icon: 'alarm', sub: 'Decide, clear and follow up — newest risks first',
      actions: due.length && can('approve') ? btn(`Approve all ${due.length}`, { act: 'ap-all', tone: 'primary', ic: 'check' }) : '' })}
    <div class="kpi-grid">
      ${kpi({ label: 'Awaiting approval', value: due.length, isMoney: false, icon: 'alarm', tone: due.length ? 'amber' : '', sub: money(sum(due, 'amount')) })}
      ${kpi({ label: 'Overdue', value: overdue.length, isMoney: false, icon: 'alert', tone: overdue.length ? 'red' : '', sub: money(sum(overdue, 'amount')) })}
      ${kpi({ label: 'Floating (issued)', value: sum(floating, 'amount'), icon: 'clock', tone: 'violet', sub: `${floating.length} cheques · ${clearable.length} should have cleared` })}
      ${kpi({ label: 'Party cheques to collect', value: sum(partyFloat, a => Math.abs(E.signed(a))), icon: 'moneyIn', tone: 'green', sub: `${partyFloat.length} deposited, not cleared` })}
    </div>
    ${!due.length && !clearable.length && !recredit.length ? html`<div class="all-clear">${icon('shieldCheck', 42)}<h3>All clear</h3><p>Nothing needs a decision right now.</p></div>` : ''}
    ${section('Overdue', 'alert', overdue, 'approve')}
    ${section('Due today', 'alarm', todayL, 'approve')}
    ${section('Should have cleared by now', 'checkCircle', clearable, 'clear', can('approve') && clearable.length > 1 ? btn('Clear all', { act: 'ap-clear-all', size: 'sm', tone: 'green', ic: 'checkCircle' }) : '')}
    ${section('Waiting for bank re-credit', 'moneyIn', recredit, 'recredit')}
    ${section('Coming up this week', 'calendar', soon, 'view')}
    ${section('Floating — clearing later', 'clock', later, 'clear')}
    ${partyFloat.length ? card({ title: 'Party cheques deposited (incoming)', icon: 'scroll', sub: `${partyFloat.length} · ${money(sum(partyFloat, a => Math.abs(E.signed(a))))}`, pad: false,
      body: html`<div class="ap-list">${partyFloat.map(a => html`<div class="ap-row"><div class="ap-date"><b>${dateFmt(a.date, 'short')}</b>${badge(relDays(a.date), 'gray')}</div><div class="ap-main"><b>${a.reason || 'Party cheque'}</b><small>${E.bankName(a.bankId)} · ${a.reference || ''}</small></div><div class="ap-amt"><b class="txt-green">+${money(Math.abs(E.signed(a)))}</b></div><div class="ap-acts">${can('write') ? html`${btn('Cleared', { act: 'adj-clear', id: a.id, size: 'sm', tone: 'green', ic: 'check' })}${btn('', { act: 'adj-bounce', id: a.id, size: 'sm', tone: 'danger ghost', ic: 'xCircle', title: 'Bounced' })}` : ''}</div></div>`)}</div>` }) : ''}
    ${section('Snoozed', 'zzz', snoozed, 'snoozed')}`;
}

export function duePopup(list) {
  const total = sum(list, 'amount');
  const m = modal({
    title: `${list.length} cheque${list.length > 1 ? 's need' : ' needs'} approval`, icon: 'alarm', size: 'lg',
    sub: `Total ${money(total)} · shown once a day`,
    body: html`<div class="ap-list">${list.slice(0, 12).map(c => dueRow(c, 'approve'))}</div>${list.length > 12 ? html`<p class="muted center">+${list.length - 12} more on the Approvals page</p>` : ''}`,
    footer: html`<button class="btn ghost" data-close-modal>Dismiss for today</button><a class="btn primary" href="#/approvals" data-close-modal>${icon('arrowRight', 16)} Open approvals</a>`
  });
  return m;
}

page({ id: 'approvals', title: 'Approvals', icon: 'alarm', group: 'Main', order: 15, render, badge: () => { const n = E.needsApproval().length; return n ? { n, tone: 'red' } : null; }, keywords: 'approve due pending snooze' });

actions({
  'ap-unsnooze': id => { E.unsnooze(id); emit('rerender'); },
  'ap-all': async () => {
    const list = E.needsApproval();
    if (!await confirmDialog({ title: `Approve ${list.length} cheques?`, message: `Total ${money(sum(list, 'amount'))} will be deducted from book balances.`, ok: 'Approve all', icon: 'check' })) return;
    const r = await E.approveMany(list); toast(`${r.done - r.waiting} approved${r.waiting ? ` · ${r.waiting} need a second approver` : ''}${r.skipped.length ? ` · ${r.skipped.length} skipped (need another person)` : ''}`, 'success', 5000);
  },
  'ap-clear-all': async () => {
    const list = arr(state.data.cheques).filter(c => c.status === 'approved' && E.effectiveDate(c) <= today());
    if (!await confirmDialog({ title: `Mark ${list.length} cheques cleared?`, message: `Bank balances drop by ${money(sum(list, 'amount'))} in total.`, ok: 'Mark cleared', tone: 'green' })) return;
    await E.clearMany(list, today()); toast(`${list.length} cheques cleared`, 'success');
  }
});

/* ════════════ HOLD & HAND-OVER ════════════ */
function holdRow(c) {
  const u = E.holdUntil(c), t = today();
  const tag = !E.isHeld(c) ? '' : u === '9999-12-31' ? badge('no date', 'gray') : u < t ? badge(`ended ${diffDays(u, t)}d ago`, 'red') : u === t ? badge('ends today', 'amber') : badge(`${diffDays(t, u)}d left`, 'blue');
  return html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}">
    <div class="ap-date"><b>${E.isHeld(c) ? (u === '9999-12-31' ? '—' : dateFmt(u, 'short')) : dateFmt(c.handedOverAt || c.chequeDate, 'short')}</b>${tag}</div>
    <div class="ap-main"><b>${c.payeeName}</b><small><span class="mono">#${c.chequeNo || '—'}</span> · ${E.bankName(c.bankId)} · dated ${dateFmt(c.chequeDate, 'short')}${c.hold?.reason && E.isHeld(c) ? ' · ' + c.hold.reason : ''}${c.handedOverAt ? ' · handed ' + dateFmt(c.handedOverAt, 'short') : ''}</small></div>
    <div class="ap-amt"><b>${money(c.amount)}</b><small>${statusBadge(c.status)}</small></div>
    <div class="ap-acts" data-stop>${can('write') ? html`${E.isHeld(c) ? html`${btn('Extend', { act: 'cheque-hold', id: c.id, size: 'sm', ic: 'pause', attrs: 'data-stop' })}${btn('Release', { act: 'cheque-release', id: c.id, size: 'sm', ic: 'play', tone: 'ghost', attrs: 'data-stop' })}` : ''}${btn('Settle', { act: 'cheque-settle', id: c.id, size: 'sm', ic: 'coins', tone: 'ghost', attrs: 'data-stop' })}${c.status === 'approved' && can('approve') ? btn('Cleared', { act: 'cheque-clear', id: c.id, size: 'sm', tone: 'green', ic: 'checkCircle', attrs: 'data-stop' }) : ''}` : ''}</div>
  </div>`;
}
function renderHold() {
  const held = E.onHold(), t = today();
  const ended = held.filter(c => E.holdUntil(c) <= t);
  const active = held.filter(c => E.holdUntil(c) > t);
  const handed = E.handedNotPresented().sort((a, b) => String(a.handedOverAt).localeCompare(String(b.handedOverAt)));
  const settled = arr(state.data.cheques).filter(c => c.status === 'settled').sort((a, b) => String(b.settlement?.date).localeCompare(String(a.settlement?.date))).slice(0, 30);
  return html`
    ${pageHead({ title: 'Hold & hand-over', icon: 'pause', sub: 'Cheques you asked payees to keep, cheques handed over, and cheques settled directly' })}
    <div class="kpi-grid">
      ${kpi({ label: 'On hold', value: sum(held, 'amount'), icon: 'pause', tone: 'amber', sub: `${held.length} cheques` })}
      ${kpi({ label: 'Hold ended — act now', value: ended.length, isMoney: false, icon: 'alarm', tone: ended.length ? 'red' : '', sub: money(sum(ended, 'amount')) })}
      ${kpi({ label: 'Handed over, not presented', value: sum(handed, 'amount'), icon: 'user', tone: 'teal', sub: `${handed.length} cheques` })}
      ${kpi({ label: 'Settled directly (recent)', value: sum(settled, c => c.settlement?.amountPaid ?? c.amount), icon: 'coins', tone: 'green', sub: `${settled.length} cheques` })}
    </div>
    ${ended.length ? card({ title: 'Hold has ended — decide now', icon: 'alarm', sub: 'release, extend, or settle', pad: false, body: html`<div class="ap-list">${ended.map(holdRow)}</div>` }) : ''}
    ${card({ title: 'On hold', icon: 'pause', sub: `${active.length} · ${money(sum(active, 'amount'))}`, pad: false, body: active.length ? html`<div class="ap-list">${active.map(holdRow)}</div>` : empty('No cheques on hold', 'pause') })}
    ${card({ title: 'Handed over — waiting to be presented', icon: 'user', pad: false, body: handed.length ? html`<div class="ap-list">${handed.map(holdRow)}</div>` : empty('Nothing waiting', 'user') })}
    ${settled.length ? card({ title: 'Settled directly', icon: 'coins', pad: false, body: html`<div class="ap-list">${settled.map(c => html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}"><div class="ap-date"><b>${dateFmt(c.settlement?.date, 'short')}</b></div><div class="ap-main"><b>${c.payeeName}</b><small>#${c.chequeNo} · ${c.settlement?.method}${c.settlement?.reference ? ' · ' + c.settlement.reference : ''}${c.settlement?.chequeReturned ? ' · cheque returned' : ' · cheque NOT returned'}</small></div><div class="ap-amt"><b>${money(c.settlement?.amountPaid ?? c.amount)}</b></div><div></div></div>`)}</div>` }) : ''}`;
}
page({ id: 'hold', title: 'Hold & hand-over', navTitle: 'Hold', icon: 'pause', group: 'Main', order: 18, render: renderHold, keywords: 'hold keep not present handed settle direct cash',
  badge: () => { const n = E.onHold().filter(c => E.holdUntil(c) <= today()).length; return n ? { n, tone: 'red' } : null; } });
