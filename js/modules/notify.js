/* ════════════════════════════════════════════════════════════════════
   NOTIFICATIONS — one feed for everything that needs you: cheques due,
   clearing tomorrow, holds ending, review questions, shortfalls, bank
   holidays. Optional desktop/phone notifications while the app is open
   (or installed and running in the background tab).
   ════════════════════════════════════════════════════════════════════ */
import { page, go } from '../core/router.js';
import { state, emit, on } from '../core/store.js';
import { html, money, arr, sum, today, shiftDate, dateFmt, lsGet, lsSet, timeAgo } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG } from '../config.js';
import { actions, card, btn, pageHead, empty, toast, drawer, closeDrawer, badge } from '../core/ui.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

export function buildNotifications() {
  const t = today(), out = [];
  const add = n => out.push(n);
  const due = E.needsApproval();
  const dueToday = due.filter(c => c.chequeDate === t), overdue = due.filter(c => c.chequeDate < t);
  if (overdue.length) add({ id: `overdue-${t}`, level: 'red', icon: 'alarm', title: `${overdue.length} overdue cheque${overdue.length > 1 ? 's' : ''} not approved`, body: money(sum(overdue, 'amount')), act: 'go', actId: 'approvals', push: true });
  if (dueToday.length) add({ id: `due-${t}`, level: 'amber', icon: 'alarm', title: `${dueToday.length} cheque${dueToday.length > 1 ? 's' : ''} due for approval today`, body: dueToday.slice(0, 3).map(c => `${c.payeeName} ${money(c.amount)}`).join(' · '), act: 'go', actId: 'approvals', push: true });
  const nb = E.nextBusinessDay(shiftDate(t, 1));
  E.banks().forEach(b => {
    const cs = arr(state.data.cheques).filter(c => c.bankId === b.id && ['approved', 'pending_approval', 'scheduled'].includes(c.status) && E.effectiveDate(c) === nb);
    if (cs.length) add({ id: `clr-${nb}-${b.id}`, level: 'blue', icon: 'bank', title: `${money(sum(cs, 'amount'))} clears from ${b.name} on ${dateFmt(nb, 'dow')}`, body: `${cs.length} cheque${cs.length > 1 ? 's' : ''} · book after ${money(E.balances(b.id).book)}`, act: 'go', actId: 'upcoming', push: true });
  });
  E.onHold().forEach(c => {
    const u = E.holdUntil(c); if (u === '9999-12-31') return;
    const d = Math.round((new Date(u) - new Date(t)) / 864e5);
    if (d < 0) add({ id: `holdend-${c.id}-${u}`, level: 'red', icon: 'pause', title: `Hold ended on #${c.chequeNo} (${c.payeeName})`, body: `${money(c.amount)} · ended ${dateFmt(u)} — release, extend or settle`, act: 'cheque-open', actId: c.id, push: true });
    else if (d <= 2) add({ id: `hold-${c.id}-${u}`, level: 'amber', icon: 'pause', title: `Hold on #${c.chequeNo} ends ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'in 2 days'}`, body: `${c.payeeName} · ${money(c.amount)} — it may be presented after ${dateFmt(u)}`, act: 'cheque-open', actId: c.id, push: true });
  });
  I.openFindings().filter(f => (f.sev === 'critical' || f.sev === 'high') && f.rule !== 'hold_ended').slice(0, 12).forEach(f => add({ id: `rv-${f.key}-${f.sig.length}`, level: f.sev === 'critical' ? 'red' : 'amber', icon: 'sparkles', title: f.title, body: f.question, act: 'go-review', actId: f.key, push: f.sev === 'critical' }));
  const th = E.holidaysOn(shiftDate(t, 1));
  if (th.length) add({ id: `hol-${t}`, level: 'blue', icon: 'calendarDays', title: `Banks closed tomorrow — ${th[0].name}`, body: 'Finish deposits today', act: 'go', actId: 'calendar', push: true });
  const um = arr(state.data.bankTransactions).filter(x => x.matchState === 'unmatched').length;
  if (um) add({ id: `um-${t}-${um}`, level: 'gray', icon: 'link', title: `${um} statement line${um > 1 ? 's' : ''} to reconcile`, body: 'Match them to cheques or adjustments', act: 'go', actId: 'reconcile' });
  const rank = { red: 0, amber: 1, blue: 2, gray: 3 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
const seen = () => lsGet(CONFIG.keys.notifSeen, {});
export const unreadCount = () => { const s = seen(); return buildNotifications().filter(n => !s[n.id]).length; };
function markAllRead() { const s = {}; buildNotifications().forEach(n => s[n.id] = 1); lsSet(CONFIG.keys.notifSeen, s); emit('notif'); }

function feed(list) {
  const s = seen();
  return list.length ? html`<div class="nf-list">${list.map((n, i) => html`<button class="nf ${n.level} ${s[n.id] ? 'read' : ''}" style="--i:${i}" data-act="nf-open" data-id="${n.id}"><span class="nf-ic">${icon(n.icon, 18)}</span><span class="nf-t"><b>${n.title}</b><small>${n.body}</small></span>${s[n.id] ? '' : html`<i class="nf-dot"></i>`}</button>`)}</div>` : html`<div class="all-clear sm">${icon('bell', 34)}<p>You’re all caught up.</p></div>`;
}
export function openPanel() {
  const list = buildNotifications();
  drawer({ title: 'Notifications', sub: `${unreadCount()} unread`, width: 440, body: feed(list), footer: html`${btn('Mark all read', { act: 'nf-readall', ic: 'check', tone: 'ghost' })}<span class="grow"></span>${btn('Settings', { act: 'nf-settings', ic: 'settings', tone: 'ghost' })}` });
}

/* ════════════ BROWSER NOTIFICATIONS ════════════ */
export const pushEnabled = () => lsGet(CONFIG.keys.notifOn, false) && 'Notification' in window && Notification.permission === 'granted';
export async function enablePush() {
  if (!('Notification' in window)) return toast('This browser does not support notifications', 'error');
  const p = await Notification.requestPermission();
  if (p !== 'granted') { lsSet(CONFIG.keys.notifOn, false); return toast('Notifications blocked — allow them in the browser’s site settings', 'warn', 6000); }
  lsSet(CONFIG.keys.notifOn, true); toast('Notifications on for this device', 'success'); pushNow(true);
}
export function disablePush() { lsSet(CONFIG.keys.notifOn, false); toast('Notifications off for this device', 'info'); }
export async function pushNow(test) {
  if (!pushEnabled()) return;
  const sent = lsGet(CONFIG.keys.notifSent, {}), t = today();
  Object.keys(sent).forEach(k => { if (sent[k] < shiftDate(t, -14)) delete sent[k]; });
  const reg = await navigator.serviceWorker?.getRegistration();
  const items = buildNotifications().filter(n => n.push && !sent[n.id]);
  if (test && !items.length) items.push({ id: 'test-' + Date.now(), title: 'Lanka Shoe notifications are on', body: 'You will be told about due cheques, holds and suspicious entries.', act: 'go', actId: 'dashboard' });
  for (const n of items.slice(0, 5)) {
    const url = location.pathname + (n.act === 'cheque-open' ? `#/cheques?id=${n.actId}` : n.act === 'go-review' ? `#/review?key=${encodeURIComponent(n.actId)}` : `#/${n.actId}`);
    const opts = { body: n.body, tag: n.id, icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', data: { url } };
    try { if (reg) await reg.showNotification(n.title, opts); else new Notification(n.title, opts); } catch (e) { console.warn('notify', e); }
    sent[n.id] = t;
  }
  lsSet(CONFIG.keys.notifSent, sent);
}
let timer = null;
export function startNotifier() { clearInterval(timer); setTimeout(() => pushNow(), 4000); timer = setInterval(() => pushNow(), 15 * 60 * 1000); }

function render() {
  const list = buildNotifications();
  return html`${pageHead({ title: 'Notifications', icon: 'bell', sub: `${unreadCount()} unread · ${list.length} total`, actions: html`${btn('Mark all read', { act: 'nf-readall', ic: 'check', tone: 'ghost' })}${pushEnabled() ? btn('Desktop alerts on', { act: 'nf-off', ic: 'bell', tone: 'ghost' }) : btn('Turn on alerts', { act: 'nf-on', ic: 'bell', tone: 'primary' })}` })}
    ${!pushEnabled() ? html`<div class="alert-strip blue">${icon('bell', 18)}<span>Turn on alerts to get a phone/desktop notification for due cheques, ending holds and critical findings — no need to keep checking.</span></div>` : ''}
    ${card({ pad: false, body: feed(list) })}`;
}
page({ id: 'notifications', title: 'Notifications', navTitle: 'Alerts', icon: 'bell', group: 'Main', order: 2, render,
  badge: () => { const n = unreadCount(); return n ? { n, tone: 'red' } : null; } });

on('data', () => setTimeout(() => emit('notif'), 300));
actions({
  'nf-panel': () => openPanel(),
  'nf-open': id => {
    const n = buildNotifications().find(x => x.id === id); if (!n) return;
    const s = seen(); s[id] = 1; lsSet(CONFIG.keys.notifSeen, s); emit('notif'); closeDrawer();
    if (n.act === 'go') go(n.actId); else if (n.act === 'go-review') go('review', { key: n.actId }); else import('./cheques.js').then(m => m.openChequeDetail(n.actId));
  },
  'nf-readall': () => { markAllRead(); closeDrawer(); emit('rerender'); },
  'nf-on': () => enablePush().then(() => emit('rerender')),
  'nf-off': () => { disablePush(); emit('rerender'); },
  'nf-settings': () => { closeDrawer(); go('notifications'); }
});
