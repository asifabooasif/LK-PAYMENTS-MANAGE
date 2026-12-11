/* ════════════════════════════════════════════════════════════════════
   DAILY REPORT (v20) — the owner's morning sheet, as an image + WhatsApp
   text in the v17 "━━━ SECTION ━━━" style.
   Answers: what is in each bank, what clears and when, what money comes
   in, HOW MUCH TO DEPOSIT (and by when), and what needs action.
   Every figure uses the same cent-exact engine as the rest of the app.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, filters, emit, can } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, monthEnd, loadScript, compact, diffDays } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, segmented, promptDialog } from '../core/ui.js';
import { save } from '../core/db.js';
import { makeReportTemplate } from '../core/models.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';
import { futureOutflows } from '../core/recurring.js';

const SECTIONS = [['showAction', 'Deposit / action box'], ['showBanks', 'Bank-wise summary'], ['showCheques', 'Cheques clearing'], ['showIn', 'Money coming in'], ['showCharts', 'Charts (7 days + 30-day)'], ['showAlerts', 'Approvals, holds & questions'], ['showHolidays', 'Bank holidays']];
function cfg() { return filters('daily', { range: 'tomorrow', bank: 'all', from: today(), to: shiftDate(today(), 7), countExpected: false, showAction: true, showBanks: true, showCheques: true, showIn: true, showCharts: true, showAlerts: true, showHolidays: true, template: '' }); }

/* Window = days whose clearing we report. "Next banking day" includes today
   (cheques clearing today still hit the bank) up to the next business day. */
function rangeOf(c) {
  const t = today();
  switch (c.range) {
    case 'today': return [t, E.nextBusinessDay(t), 'Today'];
    case 'tomorrow': { const n = E.nextBusinessDay(shiftDate(t, 1)); return [t, n, n === shiftDate(t, 1) ? 'Today & tomorrow' : `Today → ${dateFmt(n, 'dow')}`]; }
    case 'week': return [t, shiftDate(t, 6), 'Next 7 days'];
    case 'month': return [t, monthEnd(t), 'Rest of this month'];
    default: return [c.from < t ? t : c.from, c.to, `${dateFmt(c.from, 'short')} – ${dateFmt(c.to, 'short')}`];
  }
}

export function reportData(c = cfg()) {
  const t = today();
  const [from, to, label] = rangeOf(c);
  const days = Math.max(0, diffDays(t, to));
  const ex = I.excludedIds();
  const hide = {}; ex.forEach(id => hide[id] = 'hold');              // excluded in Review = not real money
  const banks = E.banks().filter(b => c.bank === 'all' || b.id === c.bank);
  const ids = banks.map(b => b.id);
  const inBank = x => ids.includes(x.bankId);
  const due = arr(state.data.cheques).filter(x => E.OPEN.includes(x.status) && !ex.has(x.id) && inBank(x)).map(x => ({ x, d: E.effectiveDate(x) })).filter(o => o.d !== '9999-12-31' && (o.d < t ? t : o.d) <= to).map(o => ({ ...o, d: o.d < t ? t : o.d })).sort((a, b) => a.d.localeCompare(b.d) || num(b.x.amount) - num(a.x.amount));
  const party = arr(state.data.bankAdjustments).filter(a => a.status === 'floating' && inBank(a)).map(a => { let d = E.nextBusinessDay(a.date || t); if (d < t) d = E.nextBusinessDay(shiftDate(t, 1)); return { kind: 'party', name: a.partyName || a.reason || 'Party cheque', ref: a.reference || '', bankId: a.bankId, amount: Math.abs(E.signed(a)), d }; }).filter(o => o.d <= to);
  const expd = arr(state.data.receivables).filter(r => r.status === 'expected' && inBank(r)).map(r => { let d = E.expectedDate(r); if (d < t) d = E.nextBusinessDay(shiftDate(t, 1)); return { kind: 'expected', name: r.customer, ref: r.reference || r.method, bankId: r.bankId, amount: num(r.amount), d, late: r.expectedDate < t }; }).filter(o => o.d <= to);
  const recur = futureOutflows(t, shiftDate(t, Math.max(days, 1))).filter(x => ids.includes(x.bankId)).map(x => { let dd = E.nextBusinessDay(x.date); if (dd < t) dd = t; const r = arr(state.data.recurring).find(q => q.id === x.recurringId); return { ...x, d: dd, name: r?.payeeName || 'Recurring', memo: r?.memo || '' }; }).filter(o => o.d <= to);
  const rows = banks.map(b => {
    const bal = E.balances(b.id);
    const fc = E.forecast(b.id, Math.max(days, 1), { moves: hide, expected: !!c.countExpected });
    const win = fc.series.filter(p => p.date <= to);
    const low = win.reduce((m, p) => p.balance < m.balance ? p : m, win[0]);
    const floor = num(b.minBalance);
    const out = addM(sum(due.filter(o => o.x.bankId === b.id), o => o.x.amount), sum(recur.filter(o => o.bankId === b.id), 'amount'));
    const inn = addM(sum(party.filter(o => o.bankId === b.id), 'amount'), c.countExpected ? sum(expd.filter(o => o.bankId === b.id), 'amount') : 0);
    const after = win[win.length - 1].balance;
    const need = low.balance < floor ? addM(floor, -low.balance) : 0;
    const by = need ? (win.find(p => p.balance < floor) || low).date : null;
    return { b, bank: bal.bank, book: bal.book, out, inn, after, low, floor, need, by };
  });
  const moves = E.rebalance(Math.max(days, 1)).filter(m => ids.includes(m.to.id));
  const totals = { bank: sum(rows, 'bank'), book: sum(rows, 'book'), out: sum(rows, 'out'), inn: sum(rows, 'inn'), after: sum(rows, 'after'), need: sum(rows, 'need'), floating: sum(arr(state.data.cheques).filter(x => x.status === 'approved' && inBank(x) && !ex.has(x.id)), 'amount') };
  const approvals = E.needsApproval().filter(x => inBank(x) && !ex.has(x.id));
  const holdsEnding = E.onHold().filter(x => inBank(x) && E.holdUntil(x) !== '9999-12-31' && E.holdUntil(x) <= shiftDate(t, 3));
  const bounced = arr(state.data.cheques).filter(x => x.status === 'bounced' && x.bankPendingRecredit && !x.bankRecredited && inBank(x));
  const questions = I.openFindings().filter(f => ['critical', 'high'].includes(f.sev));
  const lateIn = arr(state.data.receivables).filter(r => r.status === 'expected' && r.expectedDate < t && inBank(r));
  const allIds = c.bank === 'all' ? 'all' : c.bank;
  const fc30 = E.forecast(allIds, 30, { moves: hide, expected: !!c.countExpected });
  const week = [0, 1, 2, 3, 4, 5, 6].map(i => { const d = shiftDate(t, i); const list = arr(state.data.cheques).filter(x => E.OPEN.includes(x.status) && inBank(x) && !ex.has(x.id) && (E.effectiveDate(x) < t ? t : E.effectiveDate(x)) === d); return { d, n: list.length, v: sum(list, 'amount'), closed: E.isBankClosed(d), hol: E.holidayOn(d) }; });
  const hol = arr(state.data.holidays).filter(h => h.date >= t && h.date <= shiftDate(t, 14)).sort((a, b) => a.date.localeCompare(b.date));
  const tom = shiftDate(t, 1), tomHol = E.holidayOn(tom);
  return { t, from, to, label, rows, totals, due, party, expd, recur, moves, approvals, holdsEnding, bounced, questions, lateIn, fc30, week, hol, tomHol, tom, excluded: ex.size, minAll: sum(rows, 'floor') };
}

/* ── tiny fixed-colour SVG charts (white card → reliable in PNG) ── */
function lineSVG(series, floor) {
  const W = 516, H = 150, pl = 6, pr = 6, pt = 10, pb = 22;
  const vals = series.map(p => p.balance), mx = Math.max(...vals, floor, 1), mn = Math.min(...vals, floor, 0);
  const X = i => pl + i / Math.max(1, series.length - 1) * (W - pl - pr), Y = v => pt + (mx - v) / ((mx - mn) || 1) * (H - pt - pb);
  const pts = series.map((p, i) => `${X(i).toFixed(1)},${Y(p.balance).toFixed(1)}`).join(' ');
  const low = series.reduce((m, p, i) => p.balance < m.v ? { v: p.balance, i } : m, { v: Infinity, i: 0 });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="rg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1652f0" stop-opacity=".22"/><stop offset="1" stop-color="#1652f0" stop-opacity="0"/></linearGradient></defs>
    ${mn < 0 ? `<line x1="${pl}" x2="${W - pr}" y1="${Y(0)}" y2="${Y(0)}" stroke="#e5484d" stroke-width="1"/>` : ''}
    ${floor ? `<line x1="${pl}" x2="${W - pr}" y1="${Y(floor)}" y2="${Y(floor)}" stroke="#f59e0b" stroke-dasharray="4 4" stroke-width="1.2"/><text x="${W - pr}" y="${Y(floor) - 4}" text-anchor="end" font-size="9.5" fill="#b45309">minimum ${compact(floor)}</text>` : ''}
    <polygon points="${X(0)},${H - pb} ${pts} ${X(series.length - 1)},${H - pb}" fill="url(#rg)"/>
    <polyline points="${pts}" fill="none" stroke="#1652f0" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="${X(low.i)}" cy="${Y(low.v)}" r="4" fill="${low.v < floor ? '#e5484d' : '#1652f0'}"/>
    <text x="${Math.min(W - 70, Math.max(40, X(low.i)))}" y="${Math.min(H - pb - 6, Y(low.v) + 16)}" text-anchor="middle" font-size="10" font-weight="700" fill="${low.v < floor ? '#e5484d' : '#0b1324'}">low ${compact(low.v)}</text>
    ${[0, 7, 14, 21, 30].filter(i => i < series.length).map(i => `<text x="${X(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i >= series.length - 1 ? 'end' : 'middle'}" font-size="9.5" fill="#667085">${dateFmt(series[i].date, 'short')}</text>`).join('')}
  </svg>`;
}

const P = v => money(v, { plain: true });
function reportCard(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe';
  const T = d.totals, sec = (ic, t, right = '') => html`<div class="dr-sec-h">${icon(ic, 14)}<b>${t}</b>${right ? html`<span>${right}</span>` : ''}</div>`;
  const byDay = {}; d.due.forEach(o => (byDay[o.d] ||= []).push(o.x));
  const inAll = [...d.party, ...(c.countExpected ? d.expd : [])].sort((a, b) => a.d.localeCompare(b.d));
  const wmax = Math.max(1, ...d.week.map(w => w.v));
  return html`<div class="dr-card" id="waCard">
    <div class="dr-head"><div><small>CHEQUE & BANK REPORT</small><h2>${biz}</h2><span>${d.label} · ${dateFmt(d.t, 'long')}</span></div><div class="dr-head-r"><div class="dr-logo">${icon('cheque', 22)}</div><span>${d.rows.length} bank${d.rows.length === 1 ? '' : 's'} · ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div></div>

    <div class="dr-kpis">
      <div><small>Bank balance</small><b>${money(T.bank)}</b><span>what the bank has</span></div>
      <div><small>Book balance</small><b class="${T.book < 0 ? 'neg' : 'dr-blue'}">${money(T.book)}</b><span>safe to spend</span></div>
      <div><small>Issued, not cleared</small><b class="amb">${money(T.floating)}</b><span>floating</span></div>
      <div><small>Approvals</small><b class="${d.approvals.length ? 'neg' : 'pos'}">${d.approvals.length || '✓'}</b><span>${d.approvals.length ? money(sum(d.approvals, 'amount')) : 'all clear'}</span></div>
    </div>

    ${c.showAction ? html`<div class="dr-action ${T.need ? 'dr-need' : 'dr-ok'}">
      ${T.need ? html`<div class="dr-act-h">${icon('alert', 18)}<div><b>Deposit needed: ${money(T.need)}</b><span>to keep every bank above its minimum until ${dateFmt(d.to, 'dow')}</span></div></div>
        ${d.rows.filter(r => r.need).map(r => html`<div class="dr-act-row"><b><span class="dot" style="background:${r.b.color || "#1652f0"}"></span>${r.b.name}</b><span>deposit <b>${money(r.need)}</b> before ${r.by === d.t ? html`<b class="neg">today’s clearing</b>` : html`<b>${dateFmt(r.by, 'dow')}</b>`}</span><small>lowest ${money(r.low.balance)} · min ${money(r.floor)}</small></div>`)}
        ${d.moves.filter(m => m.from).length ? html`<div class="dr-act-alt">or transfer: ${d.moves.filter(m => m.from).map(m => html`<span><b>${money(m.amount)}</b> ${m.from.name} → ${m.to.name}</span>`)}</div>` : ''}`
      : html`<div class="dr-act-h">${icon('shieldCheck', 18)}<div><b>No deposit needed</b><span>every bank stays above its minimum until ${dateFmt(d.to, 'dow')} · lowest total ${money(sum(d.rows, r => r.low.balance))}</span></div></div>`}
      ${!c.countExpected && d.expd.length ? html`<div class="dr-act-note">Not counting ${money(sum(d.expd, 'amount'))} customers promised (${d.expd.length}) — deposit figure is the safe one.</div>` : ''}
    </div>` : ''}

    ${d.tomHol && c.showHolidays ? html`<div class="dr-hol-alert">${icon('calendarDays', 16)}<div><b>Tomorrow is ${d.tomHol.name} — banks closed</b><span>cheques dated tomorrow clear on ${dateFmt(E.nextBusinessDay(d.tom), 'dow')}</span></div></div>` : ''}

    ${c.showBanks ? html`${sec('bank', 'Bank-wise summary (Rs.)', `until ${dateFmt(d.to, 'short')}`)}
      <table class="dr-tbl dr-banks"><thead><tr><th>Bank</th><th class="r">Now</th><th class="r">Clearing</th><th class="r">Coming in</th><th class="r">After</th><th class="r">Deposit</th></tr></thead><tbody>
      ${d.rows.map(r => html`<tr><td><b class="nw"><span class="dot" style="background:${r.b.color || '#1652f0'}"></span>${r.b.name}</b><small>book ${P(r.book)}${r.floor ? ' · min ' + P(r.floor) : ''}</small></td><td class="r">${P(r.bank)}</td><td class="r neg">${r.out ? '−' + P(r.out) : '—'}</td><td class="r pos">${r.inn ? '+' + P(r.inn) : '—'}</td><td class="r"><b class="${r.after < r.floor ? 'neg' : ''}">${P(r.after)}</b></td><td class="r">${r.need ? html`<b class="neg">${P(r.need)}</b>` : html`<span class="pos">✓</span>`}</td></tr>`)}
      <tr class="tot"><td>Total</td><td class="r">${P(T.bank)}</td><td class="r neg">${T.out ? '−' + P(T.out) : '—'}</td><td class="r pos">${T.inn ? '+' + P(T.inn) : '—'}</td><td class="r">${P(T.after)}</td><td class="r">${T.need ? html`<b class="neg">${P(T.need)}</b>` : '✓'}</td></tr>
      </tbody></table>` : ''}

    ${c.showCheques ? html`${sec('calendar', `Cheques clearing — ${d.label}`, `${d.due.length + d.recur.length} · ${money(T.out)}`)}
      ${d.recur.length ? html`<div class="dr-day"><div class="dr-day-h"><b>Recurring — cheque not written yet</b><span>${d.recur.length} · ${money(sum(d.recur, 'amount'))}</span></div><table class="dr-tbl slim">${d.recur.map(o => html`<tr><td>${dateFmt(o.d, 'short')}</td><td>${o.name}<small>${E.bankName(o.bankId)}${o.memo ? ' · ' + o.memo : ''}</small></td><td class="r"><b>${money(o.amount)}</b></td></tr>`)}</table></div>` : ''}
      ${d.due.length ? Object.entries(byDay).map(([day, list]) => html`<div class="dr-day"><div class="dr-day-h"><b>${dateFmt(day, 'dow')}</b>${day === d.t ? html`<em>today</em>` : ''}<span>${list.length} · ${money(sum(list, 'amount'))}</span></div>
        <table class="dr-tbl slim">${list.slice(0, 30).map(x => html`<tr><td class="mono">#${x.chequeNo || '—'}</td><td>${x.payeeName}<small>${E.bankName(x.bankId)}${x.chequeDate !== day ? ' · dated ' + dateFmt(x.chequeDate, 'short') : ''}${E.isHeld(x) ? ' · hold ended' : ''}</small></td><td><span class="st ${x.status}">${x.status === 'approved' ? 'issued' : x.status === 'pending_approval' ? 'to approve' : x.status}</span></td><td class="r"><b>${money(x.amount)}</b></td></tr>`)}${list.length > 30 ? html`<tr><td colspan="4" class="muted">+${list.length - 30} more</td></tr>` : ''}</table></div>`) : html`<p class="dr-none">No cheques clearing in this period ✓</p>`}` : ''}

    ${c.showIn && (inAll.length || d.expd.length) ? html`${sec('moneyIn', 'Money coming in', money(sum(inAll, 'amount')))}
      <table class="dr-tbl slim">${[...d.party, ...d.expd].sort((a, b) => a.d.localeCompare(b.d)).map(o => html`<tr class="${o.kind === 'expected' && !c.countExpected ? 'dim' : ''}"><td>${dateFmt(o.d, 'short')}</td><td>${o.name}<small>${E.bankName(o.bankId)} · ${o.kind === 'party' ? 'party cheque deposited' : 'promised' + (o.late ? ' (late)' : '')}${o.ref ? ' · ' + o.ref : ''}</small></td><td class="r pos"><b>+${money(o.amount)}</b></td></tr>`)}</table>` : ''}

    ${c.showCharts ? html`${sec('trendUp', 'Next 7 days — clearing by day')}
      <div class="dr-week">${d.week.map(w => html`<div class="${w.closed ? 'closed' : ''}"><div class="bar"><em style="height:${Math.max(w.v ? 6 : 0, w.v / wmax * 100)}%"></em></div><b>${w.v ? compact(w.v) : '–'}</b><span>${dateFmt(w.d, 'dow').split(' ')[0]}${w.hol ? ' 🌕' : ''}</span></div>`)}</div>
      ${sec('activity', '30-day balance outlook', `lowest ${money(d.fc30.lowest.balance)} · ${dateFmt(d.fc30.lowest.date, 'short')}`)}
      <div class="dr-line">${raw(lineSVG(d.fc30.series, d.fc30.minBal))}</div>` : ''}

    ${c.showAlerts && (d.approvals.length || d.holdsEnding.length || d.bounced.length || d.questions.length || d.lateIn.length) ? html`${sec('bell', 'Needs action')}
      <div class="dr-alerts">
        ${d.approvals.length ? html`<div class="amb">${icon('alarm', 14)} <b>${d.approvals.length}</b> cheque${d.approvals.length > 1 ? 's' : ''} to approve · ${money(sum(d.approvals, 'amount'))}</div>` : ''}
        ${d.holdsEnding.map(x => html`<div class="amb">${icon('pause', 14)} Hold on #${x.chequeNo} ${x.payeeName} ${money(x.amount)} ends ${dateFmt(E.holdUntil(x), 'short')}</div>`)}
        ${d.bounced.map(x => html`<div class="red">${icon('xCircle', 14)} #${x.chequeNo} bounced — ${money(x.amount)} not yet re-credited</div>`)}
        ${d.lateIn.map(r => html`<div class="amb">${icon('moneyIn', 14)} ${r.customer} late with ${money(r.amount)} (due ${dateFmt(r.expectedDate, 'short')})</div>`)}
        ${d.questions.slice(0, 4).map(f => html`<div class="red">${icon('sparkles', 14)} ${f.title}</div>`)}
      </div>` : ''}

    ${c.showHolidays && d.hol.length ? html`<div class="dr-hol">${icon('calendarDays', 13)} Bank holidays: ${d.hol.slice(0, 4).map(h => html`<span><b>${dateFmt(h.date, 'short')}</b> ${h.name}</span>`)}</div>` : ''}
    <div class="dr-foot"><span>${d.excluded ? `${d.excluded} record(s) excluded after review · ` : ''}Generated by ${state.user?.name || state.user?.email || ''}</span><span>Lanka Shoe Cheque Manager</span></div>
  </div>`;
}

/* WhatsApp text — v17 layout with ━━━ section bars */
export function caption(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe', T = d.totals, L = [];
  L.push(`🏦 *${biz.toUpperCase()} — CHEQUE REPORT*`, `📅 ${d.label} • ${dateFmt(d.t, 'long')}`, '');
  if (c.showAction) {
    if (T.need) { L.push('━━━ 🚨 DEPOSIT NEEDED ━━━'); d.rows.filter(r => r.need).forEach(r => L.push(`• *${r.b.name}: ${money(r.need)}* before ${r.by === d.t ? 'today’s clearing' : dateFmt(r.by, 'dow')}`)); L.push(`*TOTAL TO DEPOSIT: ${money(T.need)}*`); const tr = d.moves.filter(m => m.from); if (tr.length) L.push('or transfer: ' + tr.map(m => `${money(m.amount)} ${m.from.name} → ${m.to.name}`).join('; ')); L.push(''); }
    else L.push('✅ *No deposit needed* — all banks stay above minimum until ' + dateFmt(d.to, 'dow'), '');
  }
  if (d.tomHol && c.showHolidays) L.push(`🌕 Tomorrow is ${d.tomHol.name} — banks closed`, '');
  if (c.showBanks) {
    L.push('━━━ BANK BALANCES ━━━');
    d.rows.forEach(r => L.push(`• ${r.b.name}: ${money(r.bank)}`, `   book ${money(r.book)}${r.out ? ` · clearing −${money(r.out)}` : ''}${r.inn ? ` · in +${money(r.inn)}` : ''} → *${money(r.after)}*`));
    L.push(`TOTAL BANK: *${money(T.bank)}*`, `TOTAL BOOK: *${money(T.book)}*`, `FLOATING: ${money(T.floating)}`, '');
  }
  if (c.showCheques) {
    L.push(`━━━ CLEARING — ${d.label.toUpperCase()} ━━━`);
    if (!d.due.length && !d.recur.length) L.push('None ✓');
    d.recur.forEach(o => L.push(`• ${dateFmt(o.d, 'short')} ${o.name} — ${money(o.amount)} (recurring, cheque not written yet)`));
    const byDay = {}; d.due.forEach(o => (byDay[o.d] ||= []).push(o.x));
    Object.entries(byDay).forEach(([day, list]) => { L.push(`_${dateFmt(day, 'dow')}_ (${list.length} · ${money(sum(list, 'amount'))})`); list.slice(0, 25).forEach(x => L.push(`• ${x.chequeNo || '—'} — ${x.payeeName} — ${money(x.amount)}${x.status === 'pending_approval' ? ' ⚠ not approved' : ''}`)); });
    if (d.due.length || d.recur.length) L.push(`Total: *${money(T.out)}*`);
    L.push('');
  }
  if (c.showIn && (d.party.length || d.expd.length)) {
    L.push('━━━ MONEY COMING IN ━━━');
    d.party.forEach(o => L.push(`• ${dateFmt(o.d, 'short')} ${o.name} +${money(o.amount)} (${E.bankName(o.bankId)})`));
    d.expd.forEach(o => L.push(`• ${dateFmt(o.d, 'short')} ${o.name} +${money(o.amount)} (promised${o.late ? ', late' : ''})`));
    L.push('');
  }
  if (c.showAlerts) {
    const A = [];
    if (d.approvals.length) A.push(`⚠ PENDING APPROVALS: ${d.approvals.length} (${money(sum(d.approvals, 'amount'))})`);
    d.holdsEnding.forEach(x => A.push(`⏸ Hold #${x.chequeNo} ${x.payeeName} ends ${dateFmt(E.holdUntil(x), 'short')}`));
    d.bounced.forEach(x => A.push(`🔴 #${x.chequeNo} bounced — ${money(x.amount)} not re-credited`));
    d.lateIn.forEach(r => A.push(`🟠 ${r.customer} late with ${money(r.amount)}`));
    d.questions.slice(0, 3).forEach(f => A.push(`❓ ${f.title}`));
    if (A.length) L.push('━━━ NEEDS ACTION ━━━', ...A, '');
  }
  if (c.showCharts) { L.push('━━━ 30-DAY FORECAST ━━━', `Lowest: ${money(d.fc30.lowest.balance)} on ${dateFmt(d.fc30.lowest.date)}`); if (d.fc30.firstShort) L.push(`🚨 SHORTFALL from ${dateFmt(d.fc30.firstShort.date)}`); L.push(''); }
  L.push(`— ${biz} • Automated report`, `🕐 ${new Date().toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short', year: 'numeric' })}`);
  return L.join('\n');
}

function render() {
  const c = cfg(); const d = reportData(c);
  const tpls = arr(state.data.reportTemplates).filter(t => t.reportType === 'daily_whatsapp');
  return html`
    ${pageHead({ title: 'Daily report', icon: 'whatsapp', sub: 'Balances, what clears, money in and how much to deposit', actions: html`${btn('Copy text', { act: 'wa-copy', ic: 'copy', tone: 'ghost' })}${btn('Download PNG', { act: 'wa-png', ic: 'download', tone: 'ghost' })}${btn('Print', { act: 'wa-print', ic: 'printer', tone: 'ghost' })}${btn('Share to WhatsApp', { act: 'wa-share', ic: 'whatsapp', tone: 'green' })}` })}
    <div class="wa-layout">
      <div class="wa-cfg">${card({ title: 'Options', icon: 'settings', body: html`
        <label class="field"><span>Report period</span></label>
        ${segmented('r', [{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Next day' }, { value: 'week', label: '7 days' }, { value: 'month', label: 'Month' }, { value: 'custom', label: 'Custom' }], c.range, 'wa-range')}
        ${c.range === 'custom' ? html`<div class="date-range" style="margin-top:8px"><input type="date" value="${c.from}" data-change="wa-from"><span>→</span><input type="date" value="${c.to}" data-change="wa-to"></div>` : ''}
        <label class="field" style="margin-top:12px"><span>Bank</span><select data-change="wa-bank"><option value="all">All banks</option>${E.banks().map(b => html`<option value="${b.id}" ${raw(c.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select></label>
        <label class="toggle"><input type="checkbox" data-change="wa-toggle" data-k="countExpected" ${raw(c.countExpected ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Count money customers promised<small>Off = safe deposit figure (only party cheques already deposited count)</small></span></label>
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
const fname = () => `cheque-report-${today()}.png`;

page({ id: 'daily', title: 'Daily report', icon: 'whatsapp', group: 'Reports', order: 40, render, keywords: 'whatsapp share image summary deposit' });
actions({
  'wa-range': v => { cfg().range = v; emit('rerender'); },
  'wa-from': v => { cfg().from = v; emit('rerender'); },
  'wa-to': v => { cfg().to = v; emit('rerender'); },
  'wa-bank': v => { cfg().bank = v; emit('rerender'); },
  'wa-toggle': (v, el) => { cfg()[el.dataset.k] = el.checked; emit('rerender'); },
  'wa-tpl': id => { const t = arr(state.data.reportTemplates).find(x => x.id === id); if (t) { Object.assign(cfg(), t.config); emit('rerender'); toast(`Template “${t.name}” applied`, 'success'); } },
  'wa-save-tpl': async () => { const n = await promptDialog({ title: 'Save report template', label: 'Name', value: 'Morning report', required: true }); if (!n) return; const c = Object.assign({}, cfg()); await save('reportTemplates', makeReportTemplate({ name: n, reportType: 'daily_whatsapp', config: c })); toast('Template saved', 'success'); },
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
