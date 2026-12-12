/* ════════════════════════════════════════════════════════════════════
   DAILY REPORT (v20.2) — clean, bank-by-bank, in the v17 style.
   Pick a report date. For every bank:
     balance now − overdue cheques − cheques due up to the date
     + party cheques that credit by then  = balance after
     minimum to keep → DEPOSIT NEEDED (or spare)
   plus the full cheque lists, a summary table for all banks,
   the week ahead and what needs action. Exact to the cent.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, filters, emit, can } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, monthEnd, loadScript, diffDays } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, segmented, promptDialog } from '../core/ui.js';
import { save } from '../core/db.js';
import { makeReportTemplate } from '../core/models.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';
import { futureOutflows } from '../core/recurring.js';

const SECTIONS = [['showSummary', 'All-banks summary table'], ['showBanks', 'Bank-by-bank details'], ['showOverdue', 'Overdue cheques list'], ['showDue', 'Due cheques list'], ['showIn', 'Money coming in'], ['showWeek', 'Week ahead'], ['showAlerts', 'Needs action'], ['showHolidays', 'Bank holidays']];
function cfg() { return filters('daily', { range: 'next', date: E.nextBusinessDay(shiftDate(today(), 1)), from: today(), to: shiftDate(today(), 7), bank: 'all', countExpected: false, showSummary: true, showBanks: true, showOverdue: true, showDue: true, showIn: true, showWeek: true, showAlerts: true, showHolidays: true }); }

/* [from, to, title] — from/to are the "due" window. Everything dated before
   today that is still open is OVERDUE; dated today..from-1 is "before". */
function rangeOf(c) {
  const t = today();
  switch (c.range) {
    case 'today': return [t, t, 'Today', `Today · ${dateFmt(t, 'dow')}`];
    case 'next': { const n = E.nextBusinessDay(shiftDate(t, 1)); return [t, n, 'Next banking day', `${dateFmt(t, 'short')} → ${dateFmt(n, 'dow')}`]; }
    case 'date': { const d = c.date < t ? t : c.date; return [d, d, dateFmt(d, 'dow'), `For ${dateFmt(d, 'dow')}`]; }
    case 'week': return [t, shiftDate(t, 6), 'Next 7 days', `${dateFmt(t, 'short')} → ${dateFmt(shiftDate(t, 6), 'short')}`];
    default: { const f = c.from < t ? t : c.from, to = c.to < f ? f : c.to; return [f, to, 'Custom', `${dateFmt(f, 'short')} → ${dateFmt(to, 'short')}`]; }
  }
}

export function reportData(c = cfg()) {
  const t = today();
  const [from, to, title, label] = rangeOf(c);
  const days = Math.max(1, diffDays(t, to));
  const ex = I.excludedIds();
  const hide = {}; ex.forEach(id => hide[id] = 'hold');
  const banks = E.banks().filter(b => c.bank === 'all' || b.id === c.bank);
  const ids = banks.map(b => b.id), inBank = x => ids.includes(x.bankId);
  const open = arr(state.data.cheques).filter(x => E.OPEN.includes(x.status) && !ex.has(x.id) && inBank(x))
    .map(x => ({ x, eff: E.effectiveDate(x) })).filter(o => o.eff !== '9999-12-31' && o.eff <= to)
    .map(o => ({ ...o, kind: o.eff < t ? 'overdue' : o.eff < from ? 'before' : 'due', clear: o.eff < t ? t : o.eff }))
    .sort((a, b) => a.clear.localeCompare(b.clear) || String(a.x.chequeDate).localeCompare(b.x.chequeDate) || num(b.x.amount) - num(a.x.amount));
  const party = arr(state.data.bankAdjustments).filter(a => a.status === 'floating' && inBank(a)).map(a => { let d = E.nextBusinessDay(a.date || t); if (d < t) d = E.nextBusinessDay(shiftDate(t, 1)); return { kind: 'party', name: a.partyName || a.reason || 'Party cheque', ref: a.reference || '', bankId: a.bankId, amount: Math.abs(E.signed(a)), d, depositedOn: a.date }; }).filter(o => o.d <= to);
  const expd = arr(state.data.receivables).filter(r => r.status === 'expected' && inBank(r)).map(r => { let d = E.expectedDate(r); if (d < t) d = E.nextBusinessDay(shiftDate(t, 1)); return { kind: 'expected', name: r.customer, ref: r.reference || r.method, bankId: r.bankId, amount: num(r.amount), d, late: r.expectedDate < t }; }).filter(o => o.d <= to);
  const recur = futureOutflows(t, shiftDate(t, days)).filter(x => ids.includes(x.bankId)).map(x => { let d = E.nextBusinessDay(x.date); if (d < t) d = t; const r = arr(state.data.recurring).find(q => q.id === x.recurringId); return { ...x, d, name: r?.payeeName || 'Recurring', memo: r?.memo || '' }; }).filter(o => o.d <= to);

  const rows = banks.map(b => {
    const mine = open.filter(o => o.x.bankId === b.id);
    const overdue = mine.filter(o => o.kind === 'overdue'), before = mine.filter(o => o.kind === 'before'), due = mine.filter(o => o.kind === 'due');
    const pin = party.filter(o => o.bankId === b.id), ein = expd.filter(o => o.bankId === b.id), rec = recur.filter(o => o.bankId === b.id);
    const bal = E.balances(b.id);
    const sO = sum(overdue, o => o.x.amount), sB = sum(before, o => o.x.amount), sD = sum(due, o => o.x.amount), sR = sum(rec, 'amount');
    const sP = sum(pin, 'amount'), sE = c.countExpected ? sum(ein, 'amount') : 0;
    const after = addM(bal.bank, -sO, -sB, -sD, -sR, sP, sE);
    const fc = E.forecast(b.id, days, { moves: hide, expected: !!c.countExpected });
    const win = fc.series.filter(p => p.date <= to);
    const low = win.reduce((m, p) => p.balance < m.balance ? p : m, win[0]);
    const floor = num(b.minBalance);
    const need = low.balance < floor ? addM(floor, -low.balance) : 0;
    const by = need ? (win.find(p => p.balance < floor) || low).date : null;
    return { b, bank: bal.bank, book: bal.book, floating: bal.floating ?? 0, overdue, before, due, pin, ein, rec, sO, sB, sD, sR, sP, sE, out: addM(sO, sB, sD, sR), inn: addM(sP, sE), after, floor, low, need, by, spare: need ? 0 : addM(low.balance, -floor), dipsEarlier: need > 0 && addM(floor, -after) < need, check: win[win.length - 1].balance };
  });
  const T = { bank: sum(rows, 'bank'), book: sum(rows, 'book'), sO: sum(rows, 'sO'), sB: sum(rows, 'sB'), sD: sum(rows, 'sD'), sR: sum(rows, 'sR'), out: sum(rows, 'out'), inn: sum(rows, 'inn'), after: sum(rows, 'after'), need: sum(rows, 'need'),
    nO: sum(rows, r => r.overdue.length), nD: sum(rows, r => r.due.length + r.before.length), floating: sum(arr(state.data.cheques).filter(x => x.status === 'approved' && inBank(x) && !ex.has(x.id)), 'amount') };
  const moves = E.rebalance(days).filter(m => m.from && ids.includes(m.to.id));
  const approvals = E.needsApproval().filter(x => inBank(x) && !ex.has(x.id));
  const holdsEnding = E.onHold().filter(x => inBank(x) && E.holdUntil(x) !== '9999-12-31' && E.holdUntil(x) <= shiftDate(t, 3));
  const bounced = arr(state.data.cheques).filter(x => x.status === 'bounced' && x.bankPendingRecredit && !x.bankRecredited && inBank(x));
  const questions = I.openFindings().filter(f => ['critical', 'high'].includes(f.sev));
  const lateIn = arr(state.data.receivables).filter(r => r.status === 'expected' && r.expectedDate < t && inBank(r));
  const wk0 = to > t ? shiftDate(to, 1) : shiftDate(t, 1);
  const week = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = shiftDate(wk0, i); const list = arr(state.data.cheques).filter(x => E.OPEN.includes(x.status) && inBank(x) && !ex.has(x.id) && E.effectiveDate(x) === d); return { d, n: list.length, v: sum(list, 'amount'), closed: E.isBankClosed(d), hol: E.holidayOn(d) }; });
  const hol = arr(state.data.holidays).filter(h => h.date >= t && h.date <= shiftDate(t, 14)).sort((a, b) => a.date.localeCompare(b.date));
  const closedIn = [];
  for (let d = shiftDate(t, 1); d <= shiftDate(to, 1); d = shiftDate(d, 1)) { const h = E.holidayOn(d); if (h) closedIn.push(h); }
  return { t, from, to, title, label, rows, T, moves, approvals, holdsEnding, bounced, questions, lateIn, week, wk0, hol, closedIn, excluded: ex.size };
}

const P = v => money(v, { plain: true });
const nm = x => html`<b>${x.payeeName || '—'}</b>${x.status === 'pending_approval' ? html`<em class="r-tag amb">not approved</em>` : x.status === 'scheduled' ? html`<em class="r-tag blu">to write</em>` : ''}${E.isHeld(x) ? html`<em class="r-tag gry">hold ended</em>` : ''}`;

function bankBlock(c, d, r) {
  const line = (l, v, cls = '', n) => html`<div class="r-ln ${cls}"><span>${l}${n !== undefined ? html` <i>(${n})</i>` : ''}</span><b>${v}</b></div>`;
  const dueByDay = {}; [...r.before, ...r.due].forEach(o => (dueByDay[o.clear] ||= []).push(o));
  const none = !r.overdue.length && !r.before.length && !r.due.length && !r.pin.length && !r.rec.length;
  return html`<section class="r-bank" style="--bk:${r.b.color || '#1652f0'}">
    <header><div><b>${r.b.name}</b><span>${[r.b.bankName && r.b.bankName !== r.b.name ? r.b.bankName : '', r.b.branch, r.b.accountNo ? 'A/C ' + r.b.accountNo : ''].filter(Boolean).join(' · ')}</span></div>
      ${r.need ? html`<div class="r-pill red">Deposit <b>${money(r.need)}</b><small>before ${r.by === d.t ? 'today’s clearing' : dateFmt(r.by, 'dow')}</small></div>` : html`<div class="r-pill green">Covered ✓<small>spare ${money(r.spare)}</small></div>`}</header>
    <div class="r-calc">
      ${line('Balance in bank now', P(r.bank), 'big')}
      ${r.sO ? line('Less: overdue cheques (dated before today)', '−' + P(r.sO), 'neg', r.overdue.length) : ''}
      ${r.sB ? line(`Less: cheques clearing before ${dateFmt(d.from, 'short')}`, '−' + P(r.sB), 'neg', r.before.length) : ''}
      ${line(`Less: cheques due ${d.from === d.to ? 'on ' + dateFmt(d.to, 'short') : dateFmt(d.from, 'short') + ' – ' + dateFmt(d.to, 'short')}`, r.sD ? '−' + P(r.sD) : '0.00', r.sD ? 'neg' : 'mut', r.due.length)}
      ${r.sR ? line('Less: recurring payments (cheque not written yet)', '−' + P(r.sR), 'neg', r.rec.length) : ''}
      ${r.sP ? line('Add: party cheques deposited, to be credited', '+' + P(r.sP), 'pos', r.pin.length) : ''}
      ${r.sE ? line('Add: customer payments promised', '+' + P(r.sE), 'pos', r.ein.length) : ''}
      ${line(`Balance after ${dateFmt(d.to, 'short')}`, P(r.after), 'tot ' + (r.after < r.floor ? 'negv' : ''))}
      ${line('Minimum balance to keep', P(r.floor), 'mut')}
      ${r.need ? line('DEPOSIT NEEDED', money(r.need), 'need') : line('Spare above minimum', money(r.spare), 'ok')}
      ${r.dipsEarlier ? html`<p class="r-note">The balance dips lowest on ${dateFmt(r.low.date, 'dow')} (${money(r.low.balance)}) before money comes in — so the deposit is larger than “minimum − balance after”.</p>` : ''}
    </div>
    ${none ? html`<p class="r-none">No cheques or deposits for this bank in this period ✓</p>` : ''}
    ${c.showOverdue && r.overdue.length ? html`<div class="r-sub red">Overdue — dated before today, not cleared yet <span>${r.overdue.length} · ${P(r.sO)}</span></div>
      <table class="r-tbl"><thead><tr><th>Cheque date</th><th>Cheque no.</th><th>Payee</th><th class="r">Days</th><th class="r">Amount</th></tr></thead><tbody>
      ${r.overdue.map(o => html`<tr><td>${dateFmt(o.x.chequeDate, 'short')}</td><td class="mono">${o.x.chequeNo || '—'}</td><td>${nm(o.x)}</td><td class="r">${diffDays(o.x.chequeDate, d.t)}</td><td class="r"><b>${P(o.x.amount)}</b></td></tr>`)}
      </tbody><tfoot><tr><td colspan="4">Overdue total</td><td class="r">${P(r.sO)}</td></tr></tfoot></table>` : ''}
    ${c.showDue && (r.before.length || r.due.length || r.rec.length) ? html`<div class="r-sub">Cheques due ${d.from === d.to ? 'on ' + dateFmt(d.to, 'dow') : 'until ' + dateFmt(d.to, 'dow')} <span>${r.before.length + r.due.length + r.rec.length} · ${P(addM(r.sB, r.sD, r.sR))}</span></div>
      <table class="r-tbl"><thead><tr><th>Clears on</th><th>Cheque no.</th><th>Payee</th><th>Cheque date</th><th class="r">Amount</th></tr></thead><tbody>
      ${Object.entries(dueByDay).map(([day, list]) => html`${list.map((o, i) => html`<tr class="${i === 0 ? 'r-first' : ''}"><td>${i === 0 ? html`<b>${dateFmt(day, 'dow')}</b>` : ''}</td><td class="mono">${o.x.chequeNo || '—'}</td><td>${nm(o.x)}</td><td>${o.x.chequeDate !== day ? dateFmt(o.x.chequeDate, 'short') : ''}</td><td class="r"><b>${P(o.x.amount)}</b></td></tr>`)}${list.length > 1 ? html`<tr class="r-day"><td colspan="4">${dateFmt(day, 'short')} total</td><td class="r">${P(sum(list, o => o.x.amount))}</td></tr>` : ''}`)}
      ${r.rec.map(o => html`<tr><td>${dateFmt(o.d, 'dow')}</td><td class="mono">—</td><td><b>${o.name}</b><em class="r-tag blu">recurring</em>${o.memo ? html`<small> ${o.memo}</small>` : ''}</td><td></td><td class="r"><b>${P(o.amount)}</b></td></tr>`)}
      </tbody><tfoot><tr><td colspan="4">Due total</td><td class="r">${P(addM(r.sB, r.sD, r.sR))}</td></tr></tfoot></table>` : ''}
    ${c.showIn && (r.pin.length || r.ein.length) ? html`<div class="r-sub green">Money coming in <span>${P(addM(r.sP, sum(r.ein, 'amount')))}</span></div>
      <table class="r-tbl"><tbody>${[...r.pin, ...r.ein].map(o => html`<tr class="${o.kind === 'expected' && !c.countExpected ? 'r-dim' : ''}"><td>${dateFmt(o.d, 'short')}</td><td><b>${o.name}</b><small> ${o.kind === 'party' ? `party cheque deposited ${dateFmt(o.depositedOn, 'short')}` : 'promised' + (o.late ? ' — late' : '') + (c.countExpected ? '' : ' — not counted')}${o.ref ? ' · ' + o.ref : ''}</small></td><td class="r pos"><b>+${P(o.amount)}</b></td></tr>`)}</tbody></table>` : ''}
  </section>`;
}

function reportCard(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe', T = d.T;
  const H = (t, r = '') => html`<div class="r-h"><b>${t}</b>${r ? html`<span>${r}</span>` : ''}</div>`;
  return html`<div class="r-sheet" id="waCard">
    <div class="r-top"><div><h1>${biz}</h1><p>Daily cheque report</p></div><div class="r-date"><small>${d.title}</small><b>${d.label}</b><span>Prepared ${dateFmt(d.t, 'short')} · ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div></div>

    <div class="r-kpis">
      <div><small>Total in banks</small><b>${money(T.bank)}</b><span>book ${money(T.book)}</span></div>
      <div><small>Cheques to pay</small><b class="neg">${money(addM(T.sO, T.sB, T.sD, T.sR))}</b><span>${T.nO ? `${T.nO} overdue · ` : ''}${T.nD} due</span></div>
      <div><small>Coming in</small><b class="pos">${money(T.inn)}</b><span>party cheques${c.countExpected ? ' + promised' : ''}</span></div>
      <div class="${T.need ? 'kneed' : 'kok'}"><small>${T.need ? 'Deposit needed' : 'Deposit needed'}</small><b>${T.need ? money(T.need) : 'None ✓'}</b><span>${T.need ? d.rows.filter(r => r.need).map(r => r.b.name).join(', ') : 'all banks covered'}</span></div>
    </div>

    ${c.showHolidays && d.closedIn.length ? html`<div class="r-hol">🌕 <b>Banks closed:</b> ${d.closedIn.map(h => html`<span>${dateFmt(h.date, 'dow')} — ${h.name}</span>`)} <small>cheques move to the next banking day (already counted)</small></div>` : ''}

    ${c.showSummary ? html`${H('All banks — summary', `until ${dateFmt(d.to, 'dow')}`)}
      <table class="r-tbl r-sum"><thead><tr><th>Bank</th><th class="r">In bank now</th><th class="r">Overdue</th><th class="r">Due</th><th class="r">Coming in</th><th class="r">Balance after</th><th class="r">Deposit</th></tr></thead><tbody>
      ${d.rows.map(r => html`<tr><td class="nw"><span class="r-dot" style="background:${r.b.color || '#1652f0'}"></span><b>${r.b.name}</b></td><td class="r">${P(r.bank)}</td><td class="r ${r.sO ? 'neg' : 'mut'}">${r.sO ? P(r.sO) : '—'}</td><td class="r ${addM(r.sB, r.sD, r.sR) ? 'neg' : 'mut'}">${addM(r.sB, r.sD, r.sR) ? P(addM(r.sB, r.sD, r.sR)) : '—'}</td><td class="r ${r.inn ? 'pos' : 'mut'}">${r.inn ? P(r.inn) : '—'}</td><td class="r"><b class="${r.after < r.floor ? 'neg' : ''}">${P(r.after)}</b></td><td class="r">${r.need ? html`<b class="neg">${P(r.need)}</b>` : html`<span class="pos">✓</span>`}</td></tr>`)}
      </tbody><tfoot><tr><td>TOTAL</td><td class="r">${P(T.bank)}</td><td class="r">${T.sO ? P(T.sO) : '—'}</td><td class="r">${P(addM(T.sB, T.sD, T.sR))}</td><td class="r">${P(T.inn)}</td><td class="r">${P(T.after)}</td><td class="r ${T.need ? 'neg' : ''}">${T.need ? P(T.need) : '✓'}</td></tr></tfoot></table>
      ${T.need && d.moves.length ? html`<p class="r-alt">Instead of depositing you can transfer: ${d.moves.map(m => html`<b>${money(m.amount)}</b> ${m.from.name} → ${m.to.name} by ${m.by <= d.t ? 'today' : dateFmt(m.by, 'short')}`).reduce((a, x, i) => i ? html`${a}; ${x}` : x, '')}</p>` : ''}` : ''}

    ${c.showBanks ? d.rows.map(r => bankBlock(c, d, r)) : ''}

    ${c.showWeek ? html`${H('Week ahead — after this report', `from ${dateFmt(d.wk0, 'short')}`)}
      <div class="r-week">${d.week.map(w => html`<div class="${w.closed ? 'closed' : ''} ${w.v ? 'has' : ''}"><small>${dateFmt(w.d, 'dow').split(' ')[0]}</small><b>${w.d.slice(8)}/${w.d.slice(5, 7)}</b><strong>${w.v ? P(w.v) : w.closed ? (w.hol ? 'Holiday' : 'Closed') : '—'}</strong><span>${w.n ? w.n + ' chq' : ''}</span></div>`)}</div>` : ''}

    ${c.showAlerts && (d.approvals.length || d.holdsEnding.length || d.bounced.length || d.lateIn.length || d.questions.length) ? html`${H('Needs action')}
      <ul class="r-act">
        ${d.approvals.length ? html`<li class="amb"><b>${d.approvals.length}</b> cheque${d.approvals.length > 1 ? 's' : ''} waiting for approval — ${money(sum(d.approvals, 'amount'))}</li>` : ''}
        ${d.holdsEnding.map(x => html`<li class="amb">Hold on #${x.chequeNo} ${x.payeeName} (${money(x.amount)}) ${E.holdUntil(x) < d.t ? 'ended' : 'ends'} ${dateFmt(E.holdUntil(x), 'short')} — decide: bank it or extend</li>`)}
        ${d.bounced.map(x => html`<li class="red">#${x.chequeNo} bounced — ${money(x.amount)} not yet re-credited by the bank</li>`)}
        ${d.lateIn.map(r => html`<li class="amb">${r.customer} is late with ${money(r.amount)} (due ${dateFmt(r.expectedDate, 'short')})</li>`)}
        ${d.questions.slice(0, 4).map(f => html`<li class="red">${f.title}</li>`)}
      </ul>` : ''}

    ${c.showHolidays && d.hol.length ? html`<p class="r-hols">Bank holidays (next 2 weeks): ${d.hol.slice(0, 5).map(h => html`<span><b>${dateFmt(h.date, 'short')}</b> ${h.name}</span>`)}</p>` : ''}
    <div class="r-foot"><span>${d.excluded ? `${d.excluded} record(s) left out after review · ` : ''}${state.user?.name || state.user?.email || ''}</span><span>${biz} · Cheque Manager</span></div>
  </div>`;
}

/* WhatsApp text — v17 ━━━ style, bank by bank */
export function caption(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe', T = d.T, L = [];
  L.push(`🏦 *${biz.toUpperCase()} — DAILY CHEQUE REPORT*`, `📅 ${d.label}`, '');
  L.push('━━━ SUMMARY ━━━', `In banks: *${money(T.bank)}*`, `Cheques to pay: *${money(addM(T.sO, T.sB, T.sD, T.sR))}*${T.nO ? ` (${T.nO} overdue)` : ''}`);
  if (T.inn) L.push(`Coming in: ${money(T.inn)}`);
  L.push(T.need ? `🚨 *DEPOSIT NEEDED: ${money(T.need)}*` : '✅ *No deposit needed* — all banks covered', '');
  if (d.closedIn.length && c.showHolidays) L.push(...d.closedIn.map(h => `🌕 ${dateFmt(h.date, 'dow')} — ${h.name} (banks closed)`), '');
  d.rows.forEach(r => {
    L.push(`━━━ ${r.b.name.toUpperCase()} ━━━`);
    L.push(`Balance now: ${money(r.bank)}`);
    if (r.sO) L.push(`− Overdue (${r.overdue.length}): ${money(r.sO)}`);
    if (r.sB) L.push(`− Before ${dateFmt(d.from, 'short')} (${r.before.length}): ${money(r.sB)}`);
    L.push(`− Due (${r.due.length}): ${money(r.sD)}`);
    if (r.sR) L.push(`− Recurring (${r.rec.length}): ${money(r.sR)}`);
    if (r.sP) L.push(`+ Party cheques (${r.pin.length}): ${money(r.sP)}`);
    if (r.sE) L.push(`+ Promised (${r.ein.length}): ${money(r.sE)}`);
    L.push(`= After ${dateFmt(d.to, 'short')}: *${money(r.after)}*`);
    L.push(r.need ? `🔴 *DEPOSIT ${money(r.need)}* before ${r.by === d.t ? 'today’s clearing' : dateFmt(r.by, 'dow')}` : `🟢 Covered (spare ${money(r.spare)})`);
    if (c.showOverdue && r.overdue.length) { L.push('_Overdue:_'); r.overdue.forEach(o => L.push(`• ${dateFmt(o.x.chequeDate, 'short')} #${o.x.chequeNo || '—'} ${o.x.payeeName} — ${money(o.x.amount)}`)); }
    if (c.showDue && (r.before.length || r.due.length || r.rec.length)) { L.push('_Due:_'); [...r.before, ...r.due].forEach(o => L.push(`• ${dateFmt(o.clear, 'short')} #${o.x.chequeNo || '—'} ${o.x.payeeName} — ${money(o.x.amount)}${o.x.status === 'pending_approval' ? ' ⚠ not approved' : ''}`)); r.rec.forEach(o => L.push(`• ${dateFmt(o.d, 'short')} ${o.name} — ${money(o.amount)} (recurring)`)); }
    if (c.showIn && r.pin.length) { L.push('_Coming in:_'); r.pin.forEach(o => L.push(`• ${o.name} +${money(o.amount)}`)); }
    L.push('');
  });
  if (T.need && d.moves.length) L.push('Or transfer: ' + d.moves.map(m => `${money(m.amount)} ${m.from.name} → ${m.to.name}`).join('; '), '');
  if (c.showAlerts) {
    const A = [];
    if (d.approvals.length) A.push(`⚠ ${d.approvals.length} waiting for approval (${money(sum(d.approvals, 'amount'))})`);
    d.holdsEnding.forEach(x => A.push(`⏸ Hold #${x.chequeNo} ${x.payeeName} ${E.holdUntil(x) < d.t ? 'ended' : 'ends'} ${dateFmt(E.holdUntil(x), 'short')}`));
    d.bounced.forEach(x => A.push(`🔴 #${x.chequeNo} bounced — ${money(x.amount)} not re-credited`));
    d.lateIn.forEach(r => A.push(`🟠 ${r.customer} late with ${money(r.amount)}`));
    if (A.length) L.push('━━━ NEEDS ACTION ━━━', ...A, '');
  }
  L.push(`— ${biz} • ${new Date().toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}`);
  return L.join('\n');
}

function render() {
  const c = cfg(); const d = reportData(c);
  const tpls = arr(state.data.reportTemplates).filter(t => t.reportType === 'daily_whatsapp');
  return html`
    ${pageHead({ title: 'Daily report', icon: 'whatsapp', sub: 'Bank by bank — what we have, what we pay, what to deposit', actions: html`${btn('Copy text', { act: 'wa-copy', ic: 'copy', tone: 'ghost' })}${btn('PNG', { act: 'wa-png', ic: 'download', tone: 'ghost' })}${btn('Print / PDF', { act: 'wa-print', ic: 'printer', tone: 'ghost' })}${btn('Share to WhatsApp', { act: 'wa-share', ic: 'whatsapp', tone: 'green' })}` })}
    <div class="wa-layout">
      <div class="wa-cfg">${card({ title: 'Report for', icon: 'calendar', body: html`
        ${segmented('r', [{ value: 'today', label: 'Today' }, { value: 'next', label: 'Next banking day' }, { value: 'date', label: 'Pick a date' }, { value: 'week', label: '7 days' }, { value: 'custom', label: 'From – to' }], c.range, 'wa-range')}
        ${c.range === 'date' ? html`<label class="field" style="margin-top:10px"><span>Date</span><input type="date" class="sel" min="${today()}" value="${c.date}" data-change="wa-date"></label>` : ''}
        ${c.range === 'custom' ? html`<div class="date-range" style="margin-top:10px"><input type="date" min="${today()}" value="${c.from}" data-change="wa-from"><span>→</span><input type="date" min="${today()}" value="${c.to}" data-change="wa-to"></div>` : ''}
        <p class="muted small" style="margin-top:8px">Overdue cheques (dated before today, not cleared) are always included — they can be presented any time.</p>
        <label class="field" style="margin-top:10px"><span>Bank</span><select class="sel" data-change="wa-bank"><option value="all">All banks</option>${E.banks().map(b => html`<option value="${b.id}" ${raw(c.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select></label>
        <label class="toggle"><input type="checkbox" data-change="wa-toggle" data-k="countExpected" ${raw(c.countExpected ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Count customer promises<small>Off = safe deposit figure</small></span></label>
        <div class="wa-sep"></div>
        ${SECTIONS.map(([k, l]) => html`<label class="toggle"><input type="checkbox" data-change="wa-toggle" data-k="${k}" ${raw(c[k] ? 'checked' : '')}><span class="tg"></span><span class="tg-l">${l}</span></label>`)}
        <div class="tpl-row">${tpls.length ? html`<select class="sel" data-change="wa-tpl"><option value="">Templates…</option>${tpls.map(t => html`<option value="${t.id}">${t.name}</option>`)}</select>` : ''}${can('write') ? btn('Save as template', { act: 'wa-save-tpl', size: 'sm', tone: 'ghost', ic: 'save' }) : ''}</div>` })}
        ${card({ title: 'WhatsApp text', icon: 'whatsapp', body: html`<pre class="wa-caption">${caption(c, d)}</pre>` })}
      </div>
      <div class="wa-preview">${reportCard(c, d)}</div>
    </div>`;
}

async function toBlob() {
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
  const el = document.getElementById('waCard');
  const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
  return new Promise(r => canvas.toBlob(r, 'image/png'));
}
const fname = () => `cheque-report-${rangeOf(cfg())[1]}.png`;

page({ id: 'daily', title: 'Daily report', icon: 'whatsapp', group: 'Reports', order: 40, render, keywords: 'whatsapp share image summary deposit backlog overdue' });
actions({
  'wa-range': v => { cfg().range = v; emit('rerender'); },
  'wa-date': v => { cfg().date = v || today(); emit('rerender'); },
  'wa-from': v => { const c = cfg(); c.from = v || today(); if (c.to < c.from) c.to = c.from; emit('rerender'); },
  'wa-to': v => { const c = cfg(); c.to = v || c.from; if (c.to < c.from) c.from = c.to; emit('rerender'); },
  'wa-bank': v => { cfg().bank = v; emit('rerender'); },
  'wa-toggle': (v, el) => { cfg()[el.dataset.k] = el.checked; emit('rerender'); },
  'wa-tpl': id => { const t = arr(state.data.reportTemplates).find(x => x.id === id); if (t) { Object.assign(cfg(), t.config); emit('rerender'); toast(`Template “${t.name}” applied`, 'success'); } },
  'wa-save-tpl': async () => { const n = await promptDialog({ title: 'Save report template', label: 'Name', value: 'Morning report', required: true }); if (!n) return; await save('reportTemplates', makeReportTemplate({ name: n, reportType: 'daily_whatsapp', config: Object.assign({}, cfg()) })); toast('Template saved', 'success'); },
  'wa-copy': async () => { try { await navigator.clipboard.writeText(caption(cfg(), reportData(cfg()))); toast('Copied — paste into WhatsApp', 'success'); } catch { toast('Clipboard blocked by the browser', 'error'); } },
  'wa-print': () => { document.body.classList.add('print-daily'); window.print(); setTimeout(() => document.body.classList.remove('print-daily'), 500); },
  'wa-png': async () => { toast('Rendering image…', 'info', 1500); const b = await toBlob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fname(); a.click(); },
  'wa-share': async () => {
    const text = caption(cfg(), reportData(cfg()));
    try {
      toast('Preparing image…', 'info', 1500);
      const blob = await toBlob();
      const file = new File([blob], fname(), { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text, title: 'Cheque report' }); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname(); a.click();
      try { await navigator.clipboard.writeText(text); } catch { /* */ }
      window.open('https://web.whatsapp.com/send?text=' + encodeURIComponent(text), '_blank');
      toast('Image downloaded and text copied — attach the image in WhatsApp', 'success', 6000);
    } catch (e) { if (e.name !== 'AbortError') toast('Share failed: ' + e.message, 'error'); }
  }
});
