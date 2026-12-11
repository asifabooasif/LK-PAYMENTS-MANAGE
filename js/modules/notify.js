/* ════════════════════════════════════════════════════════════════════
   NOTIFICATIONS — one feed for everything that needs you: cheques due,
   clearing tomorrow, holds ending, review questions, shortfalls, bank
   holidays. Optional desktop/phone notifications while the app is open
   (or installed and running in the background tab).
   ════════════════════════════════════════════════════════════════════ */
import { page, go } from '../core/router.js';
import { state, emit, on, me, byId } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, lsGet, lsSet, timeAgo, nowISO } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG } from '../config.js';
import { actions, card, btn, pageHead, empty, toast, drawer, closeDrawer, badge, modal } from '../core/ui.js';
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
  /* money coming in */
  arr(state.data.receivables).filter(r => r.status === 'expected').forEach(r => {
    if (r.expectedDate < t) add({ id: `rcvlate-${r.id}-${t}`, level: 'amber', icon: 'moneyIn', title: `${r.customer} hasn’t paid ${money(r.amount)}`, body: `Expected ${dateFmt(r.expectedDate)} — mark received or chase them`, act: 'go', actId: 'receivables', push: r.expectedDate === shiftDate(t, -1) });
    else if (r.expectedDate === t) add({ id: `rcvtoday-${r.id}`, level: 'blue', icon: 'moneyIn', title: `${r.customer} should pay ${money(r.amount)} today`, body: `Into ${E.bankName(r.bankId)} · ${r.method}`, act: 'go', actId: 'receivables' });
  });
  /* recurring cheques created */
  const rec = arr(state.data.cheques).filter(c => c.recurringId && c.status === 'scheduled' && !c.chequeNo && c.chequeDate <= shiftDate(t, 7));
  if (rec.length) add({ id: `rec-${t}-${rec.length}`, level: 'blue', icon: 'rotate', title: `${rec.length} recurring cheque${rec.length > 1 ? 's' : ''} to write this week`, body: rec.slice(0, 3).map(c => `${c.payeeName} ${money(c.amount)}`).join(' · '), act: 'go', actId: 'approvals', push: true });
  /* team activity */
  if (state.settings?.notify?.teamActivity !== false) teamFeed().filter(e => e.at >= new Date(Date.now() - 36e5 * 24).toISOString()).forEach(e => add({ id: 'tm-' + e.id, level: e.level || 'gray', icon: e.icon || 'users', title: e.title, body: `${e.who} · ${timeAgo(e.at)}`, act: 'cheque-open', actId: e.chequeId, push: true }));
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
export function inQuietHours(d = new Date()) {
  const n = state.settings?.notify || {}, from = n.quietFrom || '21:30', to = n.quietTo || '07:00';
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return from === to ? false : from < to ? hm >= from && hm < to : hm >= from || hm < to;
}
export async function pushNow(test) {
  if (!pushEnabled()) return;
  if (!test && inQuietHours()) return;          // held back — sent at the first check after quiet hours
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
export function startNotifier() { clearInterval(timer); setTimeout(() => pushNow(), 4000); timer = setInterval(() => { pushNow(); maybeBriefing(); }, 10 * 60 * 1000); }

/* ════════════ TEAM ACTIVITY — what other people did (from live data) ════════════ */
const TEAM_KEY = 'lankashoe_v20_team';
export const teamFeed = () => lsGet(TEAM_KEY, []);
let base = null;
const snap = c => ({ s: c.status, h: !!(c.hold && c.hold.active), a: num(c.amount), d: c.chequeDate, u: c.updatedAt || '' });
on('data', col => {
  if (col !== 'cheques' || !state.loaded?.cheques) return;
  const cur = new Map(arr(state.data.cheques).map(c => [c.id, snap(c)]));
  if (!base) { base = cur; return; }
  const feed = teamFeed(), mine = me(), events = [];
  arr(state.data.cheques).forEach(c => {
    const was = base.get(c.id), now = cur.get(c.id);
    if (!c.updatedBy || c.updatedBy === mine || (was && was.u === now.u)) return;
    const who = String(c.updatedBy).split('@')[0], tag = `#${c.chequeNo || '—'} ${c.payeeName} ${money(c.amount)}`;
    let e = null;
    if (!was) e = { title: `New cheque ${tag}`, icon: 'plus', level: 'blue' };
    else if (was.s !== now.s) e = { title: `${({ approved: 'Approved', cleared: 'Cleared', bounced: 'BOUNCED', cancelled: 'Cancelled', void: 'Voided', settled: 'Settled directly', stopped: 'Stopped', pending_approval: 'Sent for approval' })[now.s] || 'Changed'} ${tag}`, icon: now.s === 'bounced' ? 'xCircle' : now.s === 'cleared' ? 'checkCircle' : 'cheque', level: now.s === 'bounced' ? 'red' : 'gray' };
    else if (was.h !== now.h) e = { title: `${now.h ? 'Put on hold' : 'Released hold'} ${tag}`, icon: 'pause', level: 'amber' };
    else if (was.a !== now.a || was.d !== now.d) e = { title: `Edited ${tag}${was.a !== now.a ? ` (was ${money(was.a)})` : ''}${was.d !== now.d ? ` (date was ${dateFmt(was.d, 'short')})` : ''}`, icon: 'edit', level: ['approved', 'cleared'].includes(now.s) ? 'amber' : 'gray' };
    if (e) events.push({ ...e, id: c.id + '-' + (c.updatedAt || nowISO()), at: c.updatedAt || nowISO(), who, chequeId: c.id });
  });
  base = cur;
  if (!events.length) return;
  lsSet(TEAM_KEY, [...events, ...feed].slice(0, 60));
  if (state.settings?.notify?.teamActivity !== false && events.length <= 3) events.forEach(e => toast(`${e.who}: ${e.title}`, e.level === 'red' ? 'error' : 'info', 5000));
  setTimeout(() => pushNow(), 500);
});

/* ════════════ MORNING BRIEFING ════════════ */
const BRIEF_KEY = 'lankashoe_v20_briefing';
export function briefing() {
  const t = today(), nb = E.nextBusinessDay(shiftDate(t, 1));
  const banks = E.banks().map(b => { const bal = E.balances(b.id), fc = E.forecast(b.id, 14); return { b, bank: bal.bank, book: bal.book, low: fc.lowest, short: fc.firstShort, below: fc.firstBelowMin }; });
  const open = arr(state.data.cheques).filter(c => E.OPEN.includes(c.status));
  const clearToday = open.filter(c => E.effectiveDate(c) === E.nextBusinessDay(t));
  const clearTomorrow = open.filter(c => E.effectiveDate(c) === nb && nb !== E.nextBusinessDay(t));
  const due = E.needsApproval(true);
  const holdsEnding = E.onHold().filter(c => { const u = E.holdUntil(c); return u !== '9999-12-31' && u <= shiftDate(t, 2); });
  const rcvWeek = arr(state.data.receivables).filter(r => r.status === 'expected' && r.expectedDate <= shiftDate(t, 7));
  const crit = I.openFindings().filter(f => f.sev === 'critical' || f.sev === 'high');
  const moves = E.rebalance(14);
  return { t, nb, banks, clearToday, clearTomorrow, due, holdsEnding, rcvWeek, crit, moves, total: { bank: sum(banks, 'bank'), book: sum(banks, 'book') } };
}
export function briefingText(B = briefing()) {
  const L = [`*${state.settings?.business?.name || 'Lanka Shoe'} — morning briefing ${dateFmt(B.t, 'dow')}*`, ''];
  L.push(`Banks: ${money(B.total.bank)} (book ${money(B.total.book)})`);
  B.banks.forEach(x => L.push(`• ${x.b.name}: ${money(x.bank)} · book ${money(x.book)}${x.short ? ` · ⚠ short ${dateFmt(x.short.date, 'short')}` : x.below ? ` · below min ${dateFmt(x.below.date, 'short')}` : ''}`));
  if (B.due.length) L.push('', `To approve: ${B.due.length} · ${money(sum(B.due, 'amount'))}`);
  if (B.clearToday.length) L.push(`Clearing today: ${B.clearToday.length} · ${money(sum(B.clearToday, 'amount'))}`);
  if (B.clearTomorrow.length) L.push(`Clearing ${dateFmt(B.nb, 'short')}: ${B.clearTomorrow.length} · ${money(sum(B.clearTomorrow, 'amount'))}`);
  if (B.holdsEnding.length) L.push(`Holds ending: ${B.holdsEnding.map(c => `#${c.chequeNo} ${c.payeeName}`).join(', ')}`);
  if (B.rcvWeek.length) L.push(`Money in this week: ${money(sum(B.rcvWeek, 'amount'))} (${B.rcvWeek.length})`);
  if (B.moves.length) L.push('', 'Suggested:', ...B.moves.map(m => `• ${m.from ? `Move ${money(m.amount)} ${m.from.name} → ${m.to.name}` : `Deposit ${money(m.amount)} into ${m.to.name}`} by ${dateFmt(m.by, 'short')}`));
  if (B.crit.length) L.push('', `Questions to answer: ${B.crit.length}`, ...B.crit.slice(0, 4).map(f => `• ${f.title}`));
  return L.join('\n');
}
export function openBriefing() {
  const B = briefing();
  const tile = (label, n, amt, tone, href) => html`<a class="bf-tile ${tone}" href="#/${href}" data-close-modal><small>${label}</small><b>${n}</b><span>${amt}</span></a>`;
  const wa = String(state.settings?.notify?.myWhatsapp || '').replace(/\D/g, '');
  modal({ title: `Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}${state.user?.name ? ', ' + state.user.name.split(' ')[0] : ''}`, sub: `Briefing for ${dateFmt(B.t, 'dow')}`, icon: 'sun', size: 'lg', body: html`
    <div class="bf-banks">${B.banks.map(x => html`<div class="bf-bank ${x.short ? 'red' : x.below ? 'amber' : ''}"><small>${x.b.name}</small><b>${money(x.bank)}</b><span>book ${money(x.book)}</span>${x.short ? html`<em>${icon('alert', 12)} short ${dateFmt(x.short.date, 'short')}</em>` : x.below ? html`<em>${icon('alert', 12)} below min ${dateFmt(x.below.date, 'short')}</em>` : html`<em class="ok">${icon('check', 12)} safe 14 days</em>`}</div>`)}</div>
    <div class="bf-tiles">
      ${tile('To approve', B.due.length, money(sum(B.due, 'amount')), B.due.length ? 'amber' : '', 'approvals')}
      ${tile('Clearing today', B.clearToday.length, money(sum(B.clearToday, 'amount')), '', 'upcoming')}
      ${tile(`Clearing ${dateFmt(B.nb, 'short')}`, B.clearTomorrow.length, money(sum(B.clearTomorrow, 'amount')), '', 'upcoming')}
      ${tile('Money in (7d)', B.rcvWeek.length, money(sum(B.rcvWeek, 'amount')), 'green', 'receivables')}
      ${tile('Holds ending', B.holdsEnding.length, B.holdsEnding.length ? 'decide today' : '—', B.holdsEnding.length ? 'red' : '', 'hold')}
      ${tile('Questions', B.crit.length, B.crit.length ? 'high priority' : 'none', B.crit.length ? 'red' : '', 'review')}
    </div>
    ${B.moves.length ? html`<div class="bf-moves"><h4>${icon('swap', 15)} Suggested before trouble</h4>${B.moves.map(m => html`<div>${m.from ? html`Move <b>${money(m.amount)}</b> ${m.from.name} → ${m.to.name}` : html`Deposit <b>${money(m.amount)}</b> into ${m.to.name}`} by <b>${dateFmt(m.by, 'short')}</b><small>${m.reason}</small></div>`)}<a class="linkbtn" href="#/planner" data-close-modal>Open planner →</a></div>` : ''}
    ${B.crit.length ? html`<div class="bf-moves"><h4>${icon('sparkles', 15)} Needs your answer</h4>${B.crit.slice(0, 4).map(f => html`<div>${f.title}<small>${f.question}</small></div>`)}</div>` : ''}`,
    footer: html`<button class="btn ghost" data-act="bf-copy">${icon('copy', 16)}<span>Copy</span></button>${wa ? html`<a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(briefingText(B))}">${icon('whatsapp', 16)}<span>Send to my WhatsApp</span></a>` : html`<button class="btn ghost" data-act="bf-setwa">${icon('whatsapp', 16)}<span>Add my WhatsApp no.</span></button>`}<span class="grow"></span><button class="btn primary" data-close-modal>${icon('check', 16)}<span>Got it</span></button>` });
  lsSet(BRIEF_KEY, today());
}
export function maybeBriefing(force) {
  const n = state.settings?.notify || {};
  if (!force && lsGet(BRIEF_KEY, '') === today()) return true;
  if (!force && (n.morningBriefing === false || new Date().getHours() < num(n.briefingHour ?? 8) || document.querySelector('.modal-layer'))) return false;
  openBriefing(); return true;
}

function render() {
  const list = buildNotifications();
  return html`${pageHead({ title: 'Notifications', icon: 'bell', sub: `${unreadCount()} unread · ${list.length} total`, actions: html`${btn('Mark all read', { act: 'nf-readall', ic: 'check', tone: 'ghost' })}${btn('Morning briefing', { act: 'nf-briefing', ic: 'sun', tone: 'ghost' })}${pushEnabled() ? btn('Desktop alerts on', { act: 'nf-off', ic: 'bell', tone: 'ghost' }) : btn('Turn on alerts', { act: 'nf-on', ic: 'bell', tone: 'primary' })}` })}
    ${!pushEnabled() ? html`<div class="alert-strip blue">${icon('bell', 18)}<span>Turn on alerts to get a phone/desktop notification for due cheques, ending holds and critical findings — no need to keep checking.</span></div>` : ''}
    ${pushEnabled() && inQuietHours() ? html`<div class="alert-strip gray">${icon('moon', 18)}<span>Quiet hours — phone/desktop alerts wait until ${state.settings?.notify?.quietTo || '07:00'}.</span></div>` : ''}
    ${card({ pad: false, body: feed(list) })}
    <p class="muted small" style="margin-top:12px">${icon('info', 13)} Alerts are sent while the app is open (or installed and running in the background). Alerts while every device is completely closed need a small server (e.g. Firebase Cloud Functions + messaging) — the app is ready for it.</p>`;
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
  'nf-settings': () => { closeDrawer(); go('settings', { tab: 'notify' }); },
  'nf-briefing': () => { closeDrawer(); openBriefing(); },
  'bf-copy': () => navigator.clipboard?.writeText(briefingText()).then(() => toast('Briefing copied', 'success')),
  'bf-setwa': () => { import('../core/ui.js').then(u => u.closeAllModals()); go('settings', { tab: 'notify' }); }
});
