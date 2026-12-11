/* ════════════════════════════════════════════════════════════════════
   QUICK APPROVE — one cheque at a time, swipe right to approve,
   left to reject, or use the buttons / ← → H keys. Each card shows
   whether the bank can afford it and any open review questions.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, byId, can, emit, filters } from '../core/store.js';
import { html, raw, money, num, arr, dateFmt, relDays, numberToWords } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, btn, pageHead, empty, badge, statusBadge, runAction } from '../core/ui.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

const F = () => filters('swipe', { skipped: [] });
const queue = () => E.needsApproval(true).filter(c => !F().skipped.includes(c.id));

function cardHTML(c) {
  const aff = E.affordability(c.bankId, num(c.amount), c.chequeDate, { excludeId: c.id });
  const flags = I.openFindings().filter(f => arr(f.primary).includes(c.id));
  const p = c.payeeId ? byId('payees', c.payeeId) : null;
  const chk = E.approvalCheck(c);
  return html`<div class="sw-card" id="swCard" data-id="${c.id}">
    <div class="sw-stamp ok">APPROVE</div><div class="sw-stamp no">REJECT</div>
    <div class="sw-top"><span class="mono">#${c.chequeNo || '— no number yet'}</span>${statusBadge(c.status)}${c.approvalStage === 'awaiting_second' ? badge('needs 2nd approver', 'violet', 'users') : ''}</div>
    <div class="sw-payee">${c.payeeName}</div>
    <div class="sw-amt">${money(c.amount)}</div>
    <div class="sw-words">${c.amountWords || numberToWords(c.amount)}</div>
    <div class="sw-grid">
      <div><small>Cheque date</small><b>${dateFmt(c.chequeDate, 'dow')}</b><span>${relDays(c.chequeDate)}</span></div>
      <div><small>Bank</small><b>${E.bankName(c.bankId)}</b><span>clears ${dateFmt(aff.clearsOn, 'short')}</span></div>
      <div><small>Lowest balance after</small><b class="${aff.ok ? 'txt-green' : 'txt-red'}">${money(aff.lowest.balance)}</b><span>${dateFmt(aff.lowest.date, 'short')}</span></div>
      <div><small>Paid to payee (all time)</small><b>${p ? money(E.payeeStats(p.id).total) : '—'}</b><span>${p?.monthlyLimit ? 'limit ' + money(p.monthlyLimit) + '/mo' : ''}</span></div>
    </div>
    ${!aff.ok ? html`<div class="note red">${icon('alert', 14)} ${aff.belowZero ? 'Bank would go negative' : 'Below the minimum balance'} — consider holding or moving it</div>` : html`<div class="note green">${icon('shieldCheck', 14)} Bank can afford it</div>`}
    ${!chk.ok ? html`<div class="note amber">${icon('lock', 14)} ${chk.reason}</div>` : ''}
    ${flags.map(f => html`<div class="note amber">${icon('sparkles', 14)} ${f.title}</div>`)}
    ${c.memo ? html`<p class="muted small" style="margin-top:8px">${c.memo}</p>` : ''}
  </div>`;
}

function render() {
  const q = queue();
  const c = q[0];
  setTimeout(bindDrag, 0);
  return html`
    ${pageHead({ title: 'Quick approve', icon: 'bolt', sub: 'Swipe right to approve, left to reject', actions: F().skipped.length ? btn(`Show ${F().skipped.length} skipped`, { act: 'sw-unskip', tone: 'ghost', ic: 'rotate' }) : '' })}
    ${!can('approve') ? empty('Your role cannot approve cheques', 'lock') : !c ? html`<div class="all-clear">${icon('shieldCheck', 44)}<h3>All caught up</h3><p>No cheques waiting for approval.</p></div>` : html`
    <div class="sw-wrap"><div class="sw-count">${q.length} waiting · total ${money(q.reduce((a, x) => a + num(x.amount), 0))}</div>
      <div class="sw-stack">${q[1] ? html`<div class="sw-card ghost"></div>` : ''}${cardHTML(c)}</div>
      <div class="sw-btns">
        <button class="sw-b no" data-act="sw-no" title="Reject (←)">${icon('x', 26)}</button>
        <button class="sw-b hold" data-act="sw-hold" title="Hold (H)">${icon('pause', 22)}</button>
        <button class="sw-b skip" data-act="sw-skip" title="Skip (↓)">${icon('arrowDown', 22)}</button>
        <button class="sw-b ok" data-act="sw-ok" title="Approve (→)">${icon('check', 28)}</button>
      </div></div>`}`;
}

async function doApprove(id) {
  const c = byId('cheques', id);
  if (!c) return;
  if (!c.chequeNo || E.approvalCheck(c).ok === false) return runAction('cheque-approve', id);   // full dialog (number / override)
  try { await E.approve(c); toast(byId('cheques', id)?.status === 'approved' ? `Approved #${c.chequeNo}` : 'First approval recorded — needs a second person', 'success'); }
  catch (e) { toast(e.message, 'error'); }
}
function fly(dir, then) {
  const el = document.getElementById('swCard');
  if (!el) return then();
  el.style.transition = 'transform .28s ease, opacity .28s'; el.style.transform = `translateX(${dir * 120}%) rotate(${dir * 18}deg)`; el.style.opacity = '0';
  setTimeout(then, 240);
}
function bindDrag() {
  const el = document.getElementById('swCard'); if (!el || el.dataset.bound) return; el.dataset.bound = 1;
  let x0 = null, dx = 0;
  el.addEventListener('pointerdown', e => { if (e.target.closest('button,a')) return; x0 = e.clientX; dx = 0; el.setPointerCapture(e.pointerId); el.style.transition = 'none'; });
  el.addEventListener('pointermove', e => { if (x0 === null) return; dx = e.clientX - x0; el.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`; el.classList.toggle('to-ok', dx > 60); el.classList.toggle('to-no', dx < -60); });
  el.addEventListener('pointerup', () => { if (x0 === null) return; x0 = null; el.classList.remove('to-ok', 'to-no');
    if (dx > 110) fly(1, () => doApprove(el.dataset.id)); else if (dx < -110) fly(-1, () => runAction('cheque-reject', el.dataset.id));
    else { el.style.transition = 'transform .25s'; el.style.transform = ''; } });
}
const cur = () => document.getElementById('swCard')?.dataset.id;

page({ id: 'swipe', title: 'Quick approve', icon: 'bolt', group: 'Cheques', order: 11, render, keywords: 'swipe approve mobile fast' });
actions({
  'sw-ok': () => { const id = cur(); id && fly(1, () => doApprove(id)); },
  'sw-no': () => { const id = cur(); id && runAction('cheque-reject', id); },
  'sw-hold': () => { const id = cur(); if (!id) return; const c = byId('cheques', id); runAction('cheque-hold', id); },
  'sw-skip': () => { const id = cur(); id && fly(0, () => { F().skipped.push(id); emit('rerender'); }); },
  'sw-unskip': () => { F().skipped = []; emit('rerender'); }
});
document.addEventListener('keydown', e => {
  if (location.hash.split('?')[0] !== '#/swipe' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('.modal-layer')) return;
  if (e.key === 'ArrowRight') runAction('sw-ok'); else if (e.key === 'ArrowLeft') runAction('sw-no'); else if (e.key === 'ArrowDown') runAction('sw-skip'); else if (e.key.toLowerCase() === 'h') runAction('sw-hold');
});
