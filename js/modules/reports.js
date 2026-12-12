/* ════════════════════════════════════════════════════════════════════
   REPORTS — hub + 10 reports, every one with filters, chart, totals,
   CSV export and a clean printable layout.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams, go } from '../core/router.js';
import { state, byId, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, dateTimeFmt, monthLabel, shiftMonth, monthStart, monthEnd, diffDays, relDays, toCSV, download, groupBy, compact, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { actions, modal, card, btn, kpi, table, statusBadge, badge, empty, pageHead, segmented } from '../core/ui.js';
import { areaChart, barChart, donut, PALETTE } from '../core/charts.js';
import { adjBadge } from './adjustments.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

/* Records excluded via the Review inbox are left out of reports unless you choose to show them */
let _ex = new Map();
const rf = list => { const r = I.reportFilter(list, filters('rptx', { show: false }).show); r.excluded.forEach(c => _ex.set(c.id, c)); return r.list; };
function exBanner() {
  const ex = [..._ex.values()]; _ex = new Map();
  const show = filters('rptx', { show: false }).show;
  if (!ex.length && !show) return '';
  return html`<div class="ex-banner no-print">${icon('eye', 16)}<span>${show ? 'Showing all records, including ones you excluded in Review.' : html`<b>${ex.length}</b> record${ex.length > 1 ? 's' : ''} (${money(sum(ex, 'amount'))}) excluded after your review answers.`}</span><button class="linkbtn" data-act="rptx-toggle">${show ? 'Hide excluded' : 'Show them'}</button><a class="linkbtn" href="#/review">Review answers</a></div>`;
}

const bankSelect = (val, act, all = true) => html`<select class="sel" data-change="${act}">${all ? html`<option value="all">All banks</option>` : ''}${E.banks(true).map(b => html`<option value="${b.id}" ${raw(val === b.id ? 'selected' : '')}>${b.name}</option>`)}</select>`;
const range = (f, key) => html`<div class="date-range"><input type="date" value="${f.from}" data-change="rf-from" data-k="${key}"><span>→</span><input type="date" value="${f.to}" data-change="rf-to" data-k="${key}"></div>`;
function printHead(title, sub) {
  return html`<div class="print-head"><div><b>${state.settings?.business?.name || 'Lanka Shoe'}</b><span>${title}</span></div><div>${sub || ''}<small>Generated ${dateTimeFmt(new Date().toISOString())} · ${state.user?.email}</small></div></div>`;
}
function frame({ id, title, icon: ic, sub, filters: fl, body, exportAct }) {
  return html`${pageHead({ title, icon: ic, sub, actions: html`<a class="btn ghost" href="#/reports">${icon('arrowLeft', 16)}<span>Reports</span></a>${btn('Print', { act: 'rpt-print', ic: 'printer', tone: 'ghost' })}${exportAct ? btn('CSV', { act: exportAct, ic: 'download', tone: 'primary' }) : ''}` })}
    ${printHead(title, sub)}${fl ? html`<div class="toolbar no-print">${fl}</div>` : ''}${exBanner()}<div class="report" data-report="${id}">${body}</div>`;
}

/* ════════════ HUB ════════════ */
const HUB = [
  ['upcoming', 'Upcoming cheques', 'calendar', 'Everything due, day by day with running totals — list or spreadsheet view'],
  ['forecast', 'Cash-flow forecast', 'trendUp', 'Projected balance per bank with shortfall alerts'],
  ['rpt-cashflow', 'Cash-flow projection', 'table', 'Outgoing per bank per week / month'],
  ['statement', 'Bank statement', 'file', 'Running balance per account, floating shown separately'],
  ['rpt-register', 'Cheque register', 'list', 'Every cheque with filters and status totals'],
  ['rpt-monthly', 'Monthly summary', 'bars', 'Written, cleared, bounced per month with drill-down'],
  ['rpt-payee', 'Payee history', 'users', 'All payments to one payee, by year and month'],
  ['rpt-overdue', 'Overdue & stale', 'alarm', 'Overdue approvals and cheques that should have cleared'],
  ['rpt-bounced', 'Bounced cheques', 'xCircle', 'Bounces, reasons and re-credit status'],
  ['rpt-books', 'Cheque book usage', 'book', 'Leaves used, spoiled and remaining per book'],
  ['rpt-adjustments', 'Adjustments by category', 'wrench', 'Charges, deposits, transfers per month'],
  ['rpt-brs', 'Bank reconciliation (BRS)', 'scroll', 'Cash book ↔ bank statement with unpresented cheques and uncredited deposits'],
  ['rpt-scorecard', 'Monthly scorecard', 'target', 'How well the month was run — bounces, breaches, late approvals, score'],
  ['planner', 'Planner', 'zap', 'Safe payment dates, what-if moves and suggested transfers'],
  ['payee-match', 'Supplier statement check', 'list', 'Compare a supplier’s statement with our cheques'],
  ['daily', 'Daily WhatsApp report', 'whatsapp', 'Shareable picture report for the team']
];
page({ id: 'reports', title: 'Reports', icon: 'bars', group: 'Reports', order: 10, keywords: 'analytics export print',
  render: () => html`${pageHead({ title: 'Reports', icon: 'bars', sub: 'Pick a report — all export to CSV and print cleanly' })}
    <div class="hub">${HUB.map(([id, t, ic, d], i) => html`<a class="hub-card" href="#/${id}" style="--i:${i};--hc:${PALETTE[i % 8]}"><span class="hub-ic">${icon(ic, 22)}</span><b>${t}</b><small>${d}</small>${icon('arrowRight', 16)}</a>`)}</div>` });

/* ════════════ 1. UPCOMING ════════════ */
function renderUpcoming() {
  const f = filters('upcoming', { days: '30', bank: 'all', view: 'list', from: today(), to: shiftDate(today(), 7), overdue: true, by: 'cheque' });
  const list = upcomingList(f);
  const t = today();
  const custom = f.days === 'custom';
  const days = groupBy(list, c => custom ? (f.by === 'clearing' ? E.effectiveDate(c) : c.chequeDate) < f.from ? f.from : (f.by === 'clearing' ? E.effectiveDate(c) : c.chequeDate) : (c.chequeDate < t ? t : c.chequeDate));
  let run = 0;
  const total = sum(list, 'amount');
  const byStatus = s => sum(list.filter(c => c.status === s), 'amount');
  const body = html`
    <div class="kpi-grid">
      ${kpi({ label: 'Total due', value: total, icon: 'moneyOut', tone: 'violet', sub: `${list.length} cheques` })}
      ${kpi({ label: 'Approved (floating)', value: byStatus('approved'), icon: 'check', tone: 'blue' })}
      ${kpi({ label: 'Pending approval', value: byStatus('pending_approval'), icon: 'alarm', tone: 'amber' })}
      ${kpi({ label: 'Scheduled', value: byStatus('scheduled'), icon: 'calendar', tone: 'teal' })}
    </div>
    ${f.view === 'sheet' ? card({ pad: false, body: html`<div class="table-wrap"><table class="dt sheet"><thead><tr><th>#</th><th>Date</th><th>Cheque No</th><th>Bank</th><th>Branch</th><th>Payee</th><th>Status</th><th class="num">Amount</th><th class="num">Running</th></tr></thead><tbody>
      ${list.map((c, i) => { run = addM(run, c.amount); const b = byId('banks', c.bankId); return html`<tr class="${c.chequeDate < t ? 'row-warn' : ''}" data-act="cheque-open" data-id="${c.id}"><td>${i + 1}</td><td>${dateFmt(c.chequeDate)}</td><td class="mono">${c.chequeNo}</td><td><span class="bank-chip" style="--bk:${b?.color || '#999'}">${b?.bankName || b?.name || '—'}</span></td><td>${b?.branch || ''}</td><td><b>${c.payeeName}</b></td><td>${statusBadge(c.status)}</td><td class="num"><b>${money(c.amount)}</b></td><td class="num muted">${money(run)}</td></tr>`; })}
      </tbody><tfoot><tr><td colspan="7" class="num">TOTAL</td><td class="num"><b>${money(total)}</b></td><td></td></tr></tfoot></table></div>` })
    : [...days.entries()].map(([d, cs]) => { const dt = sum(cs, "amount"); run = addM(run, dt); const hs = E.holidaysOn(d); return html`
      <section class="day-group"><header><div><b>${dateFmt(d, 'dow')}</b><span>${custom ? (d === f.from && f.overdue ? relDays(d) + ' (incl. earlier, not cleared)' : relDays(d)) : d === t ? 'Today (incl. overdue)' : relDays(d)}${hs.length ? ' · ' + hs.map(h => h.name).join(', ') : E.isBankClosed(d) ? ' · bank closed' : ''}</span></div><div class="dg-t"><b>${money(dt)}</b><small>running ${money(run)}</small></div></header>
      <div class="ap-list compact">${cs.map(c => html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}"><div class="ap-main"><b>${c.payeeName}</b><small class="mono">#${c.chequeNo || '—'} · ${E.bankName(c.bankId)}${c.chequeDate < t ? ` · dated ${dateFmt(c.chequeDate)}` : ''}</small></div><div>${statusBadge(c.status)}</div><div class="ap-amt"><b>${money(c.amount)}</b></div></div>`)}</div></section>`; })}
    ${!list.length ? card({ body: empty('Nothing due in this window', 'calendar') }) : ''}`;
  return frame({ id: 'upcoming', title: 'Upcoming cheques', icon: 'calendar', sub: `${custom ? `${dateFmt(f.from, 'dow')} → ${dateFmt(f.to, 'dow')}${f.overdue ? ' + earlier not cleared' : ''}` : f.days === 'all' ? 'All open cheques' : 'Next ' + f.days + ' days'} · ${f.bank === 'all' ? 'all banks' : E.bankName(f.bank)}`, exportAct: 'exp-upcoming',
    filters: html`${segmented('d', [{ value: '7', label: '7d' }, { value: '14', label: '14d' }, { value: '30', label: '30d' }, { value: '60', label: '60d' }, { value: '90', label: '90d' }, { value: 'all', label: 'All' }, { value: 'custom', label: 'Custom', icon: 'calendar' }], f.days, 'up-days')}
      ${custom ? html`<div class="up-custom"><label>From<input type="date" class="sel" value="${f.from}" data-change="up-from"></label><label>To<input type="date" class="sel" value="${f.to}" data-change="up-to"></label>
        <div class="up-quick">${[['Today', 0, 0], ['Tomorrow', 1, 1], ['This week', 0, 6], ['Next week', 7, 13], ['This month', 0, -1]].map(([l, a, b]) => html`<button type="button" class="chip" data-act="up-quick" data-id="${a}|${b}">${l}</button>`)}</div>
        <label class="toggle sm"><input type="checkbox" data-change="up-overdue" ${raw(f.overdue ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Include earlier not cleared</span></label>
        <select class="sel" data-change="up-by"><option value="cheque" ${raw(f.by === 'cheque' ? 'selected' : '')}>By cheque date</option><option value="clearing" ${raw(f.by === 'clearing' ? 'selected' : '')}>By clearing date (holidays & holds)</option></select></div>` : ''}${bankSelect(f.bank, 'up-bank')}${segmented('v', [{ value: 'list', label: 'By day', icon: 'list' }, { value: 'sheet', label: 'Spreadsheet', icon: 'table' }], f.view, 'up-view')}`, body });
}
/* Cheques in the Upcoming window. Custom: from..to by cheque date or clearing date, optionally with older open ones. */
function upcomingList(f) {
  if (f.days !== 'custom') return rf(E.upcoming(f.days === 'all' ? 'all' : +f.days, f.bank));
  const from = f.from || today(), to = f.to < from ? from : f.to;
  const key = c => f.by === 'clearing' ? E.effectiveDate(c) : c.chequeDate;
  return rf(arr(state.data.cheques).filter(c => E.OPEN.includes(c.status) && (f.bank === 'all' || c.bankId === f.bank) && key(c) !== '9999-12-31' && key(c) <= to && (key(c) >= from || f.overdue))
    .sort((a, b) => key(a).localeCompare(key(b)) || num(b.amount) - num(a.amount)));
}
page({ id: 'upcoming', title: 'Upcoming', icon: 'calendar', group: 'Main', order: 25, render: renderUpcoming, keywords: 'due next week schedule' });

/* ════════════ 2. FORECAST ════════════ */
function renderForecast(params) {
  const f = filters('forecast', { bank: 'all', days: 60 });
  if (params.bank) { f.bank = params.bank; setTimeout(() => setParams({ bank: '' }), 10); }
  const fc = E.forecast(f.bank, f.days);
  const rows = fc.series.filter(p => p.in || p.out);
  const body = html`
    ${fc.firstShort ? html`<div class="alert-strip red">${icon('alert', 18)} Shortfall from <b>${dateFmt(fc.firstShort.date, 'long')}</b> — projected ${money(fc.firstShort.balance)}. Lowest ${money(fc.lowest.balance)} on ${dateFmt(fc.lowest.date, 'dow')}.</div>`
      : html`<div class="alert-strip green">${icon('shieldCheck', 18)} No shortfall in the next ${f.days} days. Lowest point ${money(fc.lowest.balance)} on ${dateFmt(fc.lowest.date, 'dow')}.</div>`}
    <div class="kpi-grid">
      ${kpi({ label: 'Bank balance today', value: fc.start, icon: 'bank', tone: 'violet' })}
      ${kpi({ label: 'Going out', value: sum(fc.series, 'out'), icon: 'moneyOut', tone: 'red' })}
      ${kpi({ label: 'Coming in', value: sum(fc.series, 'in'), icon: 'moneyIn', tone: 'green' })}
      ${kpi({ label: `In ${f.days} days`, value: fc.series[fc.series.length - 1].balance, icon: 'flag', tone: fc.series[fc.series.length - 1].balance < 0 ? 'red' : 'blue' })}
    </div>
    ${card({ title: 'Projected bank balance', icon: 'chart', body: areaChart({ labels: fc.series.map(p => dateFmt(p.date, 'short')), series: [{ name: 'Balance', color: fc.firstShort ? '#f2557a' : '#7c5cff', values: fc.series.map(p => p.balance) }], threshold: fc.minBal || undefined, band: fc.series.map(p => p.closed), height: 280 }) })}
    ${f.bank === 'all' && E.banks().length > 1 ? card({ title: 'Per bank', icon: 'bank', pad: false, body: html`<div class="table-wrap"><table class="dt"><thead><tr><th>Bank</th><th class="num">Today</th><th class="num">Out</th><th class="num">In</th><th class="num">Lowest</th><th>When</th><th class="num">End</th></tr></thead><tbody>${E.banks().map(b => { const x = E.forecast(b.id, f.days); return html`<tr data-act="fc-bank" data-id="${b.id}" class="clickable"><td><b>${b.name}</b></td><td class="num">${money(x.start)}</td><td class="num txt-red">${money(sum(x.series, 'out'))}</td><td class="num txt-green">${money(sum(x.series, 'in'))}</td><td class="num ${x.lowest.balance < 0 ? 'txt-red' : ''}"><b>${money(x.lowest.balance)}</b></td><td>${dateFmt(x.lowest.date, 'short')}</td><td class="num">${money(x.series[x.series.length - 1].balance)}</td></tr>`; })}</tbody></table></div>` }) : ''}
    ${card({ title: 'Day by day', icon: 'list', pad: false, body: rows.length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Date</th><th class="num">Out</th><th class="num">In</th><th class="num">Balance</th><th></th></tr></thead><tbody>${rows.map(p => html`<tr class="${p.balance < 0 ? 'row-red' : ''}" data-act="cal-day" data-id="${p.date}"><td>${dateFmt(p.date, 'dow')}</td><td class="num txt-red">${p.out ? money(p.out) : ''}</td><td class="num txt-green">${p.in ? money(p.in) : ''}</td><td class="num"><b>${money(p.balance)}</b></td><td>${p.balance < 0 ? badge('shortfall', 'red') : p.balance < fc.minBal ? badge('below min', 'amber') : ''}</td></tr>`)}</tbody></table></div>` : empty('No movements expected', 'calendar') })}`;
  return frame({ id: 'forecast', title: 'Cash-flow forecast', icon: 'trendUp', sub: `${f.bank === 'all' ? 'All banks' : E.bankName(f.bank)} · next ${f.days} days · cheques clear on the next banking day`, exportAct: 'exp-forecast',
    filters: html`${bankSelect(f.bank, 'fc-bank')}${segmented('d', [{ value: 14, label: '14d' }, { value: 30, label: '30d' }, { value: 60, label: '60d' }, { value: 90, label: '90d' }, { value: 180, label: '6m' }], f.days, 'fc-days')}`, body });
}
page({ id: 'forecast', title: 'Cash-flow forecast', navTitle: 'Forecast', icon: 'trendUp', group: 'Reports', order: 20, render: renderForecast, keywords: 'projection shortfall' });

/* ════════════ 3. CASH-FLOW PROJECTION (matrix) ════════════ */
function renderCashflow() {
  const f = filters('cashflow', { by: 'week', periods: 8 });
  const t = today();
  const periods = [];
  if (f.by === 'week') { let s = shiftDate(t, -((new Date(t).getDay() + 6) % 7)); for (let i = 0; i < f.periods; i++) { periods.push({ from: s, to: shiftDate(s, 6), label: dateFmt(s, 'short') }); s = shiftDate(s, 7); } }
  else for (let i = 0; i < f.periods; i++) { const ms = shiftMonth(monthStart(t), i); periods.push({ from: ms, to: monthEnd(ms), label: monthLabel(ms) }); }
  const open = rf(arr(state.data.cheques).filter(c => E.OPEN.includes(c.status)));
  const cell = (bankId, p) => sum(open.filter(c => c.bankId === bankId && (p === periods[0] ? E.effectiveDate(c) <= p.to : E.effectiveDate(c) >= p.from && E.effectiveDate(c) <= p.to)), 'amount');
  const banks = E.banks();
  const body = html`
    ${card({ title: 'Outgoing by period', icon: 'bars', body: barChart({ labels: periods.map(p => p.label), stacked: true, height: 240, series: banks.map((b, i) => ({ name: b.name, color: b.color || PALETTE[i % 8], values: periods.map(p => cell(b.id, p)) })) }) })}
    ${card({ pad: false, body: html`<div class="table-wrap"><table class="dt matrix"><thead><tr><th>Bank</th><th class="num">Book now</th>${periods.map(p => html`<th class="num">${p.label}</th>`)}<th class="num">Total</th></tr></thead><tbody>
      ${banks.map(b => { const vals = periods.map(p => cell(b.id, p)); let bal = E.balances(b.id).bank; return html`<tr><td><b>${b.name}</b></td><td class="num">${money(E.balances(b.id).book)}</td>${vals.map(v => { bal = addM(bal, -v); return html`<td class="num"><div>${v ? money(v) : '—'}</div><small class="${bal < 0 ? 'txt-red' : 'muted'}">${compact(bal)}</small></td>`; })}<td class="num"><b>${money(sum(vals, x => x))}</b></td></tr>`; })}
      </tbody><tfoot><tr><td>Total</td><td class="num">${money(E.totals().book)}</td>${periods.map(p => html`<td class="num"><b>${money(sum(banks, b => cell(b.id, p)))}</b></td>`)}<td class="num"><b>${money(sum(open, 'amount'))}</b></td></tr></tfoot></table></div>
      <p class="muted small pad">Small figure = projected bank balance after that period. First column includes anything overdue.</p>` })}`;
  return frame({ id: 'cashflow', title: 'Cash-flow projection', icon: 'table', sub: `Open cheques by ${f.by}`, exportAct: 'exp-cashflow',
    filters: html`${segmented('by', [{ value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }], f.by, 'cf-by')}${segmented('p', [{ value: 4, label: '4' }, { value: 8, label: '8' }, { value: 12, label: '12' }], f.periods, 'cf-periods')}`, body });
}
page({ id: 'rpt-cashflow', title: 'Cash-flow projection', icon: 'table', group: 'Reports', nav: false, render: renderCashflow });

/* ════════════ 4. STATEMENT ════════════ */
function renderStatement(params) {
  const banks = E.banks(true);
  const f = filters('statement', { bank: banks[0]?.id || '', from: shiftDate(today(), -30), to: today(), showInfo: true });
  if (params.bank) { f.bank = params.bank; setTimeout(() => setParams({ bank: '' }), 10); }
  if (!byId('banks', f.bank)) f.bank = banks[0]?.id || '';
  const st = E.statement(f.bank, f.from, f.to);
  if (!st) return frame({ id: 'statement', title: 'Bank statement', icon: 'file', body: card({ body: empty('Add a bank account first', 'bank') }) });
  const rows = f.showInfo ? st.rows : st.rows.filter(r => !r.info);
  const body = html`
    <div class="kpi-grid">
      ${kpi({ label: 'Opening', value: st.opening, icon: 'flag', tone: 'gray' })}
      ${kpi({ label: 'Debits', value: st.debit, icon: 'moneyOut', tone: 'red' })}
      ${kpi({ label: 'Credits', value: st.credit, icon: 'moneyIn', tone: 'green' })}
      ${kpi({ label: 'Closing', value: st.closing, icon: 'bank', tone: st.closing < 0 ? 'red' : 'violet' })}
    </div>
    ${card({ pad: false, body: html`<div class="table-wrap"><table class="dt statement"><thead><tr><th>Date</th><th>Type</th><th>Ref</th><th>Description</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
      <tr class="row-open"><td>${dateFmt(f.from)}</td><td colspan="5"><b>Opening balance</b></td><td class="num"><b>${money(st.opening)}</b></td></tr>
      ${rows.map(r => html`<tr class="${r.info ? 'row-info' : ''}" data-act="${r.src === 'cheques' ? 'cheque-open' : 'adj-edit'}" data-id="${r.id}"><td>${dateFmt(r.date)}</td><td>${r.info ? badge(r.kind.replace('_', ' '), 'amber', 'clock') : r.kind === 'cleared' ? badge('cheque', 'violet', 'cheque') : badge('adjustment', 'blue', 'wrench')}</td><td class="mono small">${r.ref}</td><td>${r.desc}</td><td class="num txt-red">${r.info ? html`<span class="muted">(${money(r.amount)})</span>` : r.debit ? money(r.debit) : ''}</td><td class="num txt-green">${r.credit ? money(r.credit) : ''}</td><td class="num">${r.info ? '' : html`<b>${money(r.balance)}</b>`}</td></tr>`)}
      </tbody><tfoot><tr><td colspan="4" class="num">Movement · closing</td><td class="num">${money(st.debit)}</td><td class="num">${money(st.credit)}</td><td class="num"><b>${money(st.closing)}</b></td></tr></tfoot></table></div>
      ${!rows.length ? empty('No movements in this range', 'file') : ''}<p class="muted small pad">Faded rows (pending / floating) are shown for information and do not change the running balance.</p>` })}`;
  return frame({ id: 'statement', title: `Statement — ${st.bank.name}`, icon: 'file', sub: `${dateFmt(f.from)} → ${dateFmt(f.to)} · ${st.bank.accountNo || ''}`, exportAct: 'exp-statement',
    filters: html`${bankSelect(f.bank, 'st-bank', false)}${range(f, 'statement')}${segmented('q', [{ value: 'm', label: 'This month' }, { value: 'lm', label: 'Last month' }, { value: '30', label: '30d' }, { value: '90', label: '90d' }, { value: 'y', label: 'This year' }], '', 'st-quick')}<label class="toggle sm"><input type="checkbox" data-change="st-info" ${raw(f.showInfo ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Show pending</span></label>`, body });
}
page({ id: 'statement', title: 'Bank statement', navTitle: 'Statement', icon: 'file', group: 'Money', order: 30, render: renderStatement, keywords: 'running balance ledger' });

/* ════════════ 5. REGISTER ════════════ */
function renderRegister() {
  const f = filters('register', { bank: 'all', status: 'all', from: monthStart(shiftMonth(today(), -2)), to: monthEnd(today()) });
  const list = rf(arr(state.data.cheques).filter(c => (f.bank === 'all' || c.bankId === f.bank) && (f.status === 'all' || c.status === f.status) && (!f.from || c.chequeDate >= f.from) && (!f.to || c.chequeDate <= f.to)))
    .sort((a, b) => String(a.chequeDate).localeCompare(String(b.chequeDate)));
  const byS = groupBy(list, 'status');
  const body = html`
    <div class="grid-2-1">
      ${card({ title: 'By status', icon: 'pie', body: donut({ items: [...byS.entries()].map(([s, l], i) => ({ label: s.replace('_', ' '), value: sum(l, 'amount'), color: PALETTE[i % 8] })), center: compact(sum(list, 'amount')), centerSub: `${list.length} cheques`, size: 160 }) })}
      ${card({ title: 'Totals', icon: 'list', body: html`<dl class="totals">${[...byS.entries()].map(([s, l]) => html`<dt>${statusBadge(s)} <small>${l.length}</small></dt><dd>${money(sum(l, 'amount'))}</dd>`)}<dt><b>Total</b></dt><dd><b>${money(sum(list, 'amount'))}</b></dd></dl>` })}
    </div>
    ${card({ pad: false, body: table({ id: 'register', rows: list, rowAct: 'cheque-open', limit: 200, columns: [
      { key: 'chequeDate', label: 'Date', render: c => dateFmt(c.chequeDate) },
      { key: 'chequeNo', label: 'No.', render: c => html`<span class="mono">${c.chequeNo}</span>` },
      { key: 'bankId', label: 'Bank', sort: c => E.bankName(c.bankId), render: c => E.bankName(c.bankId) },
      { key: 'payeeName', label: 'Payee', render: c => html`<b>${c.payeeName}</b>` },
      { key: 'memo', label: 'Memo' },
      { key: 'status', label: 'Status', render: c => statusBadge(c.status) },
      { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => money(c.amount) }
    ], foot: html`<tr><td colspan="6" class="num">Total</td><td class="num"><b>${money(sum(list, 'amount'))}</b></td></tr>` }) })}`;
  return frame({ id: 'register', title: 'Cheque register', icon: 'list', sub: `${dateFmt(f.from)} → ${dateFmt(f.to)}`, exportAct: 'exp-register',
    filters: html`${bankSelect(f.bank, 'rg-bank')}<select class="sel" data-change="rg-status"><option value="all">All statuses</option>${['draft', 'scheduled', 'pending_approval', 'approved', 'cleared', 'settled', 'bounced', 'stopped', 'void', 'cancelled'].map(s => html`<option value="${s}" ${raw(f.status === s ? 'selected' : '')}>${s.replace('_', ' ')}</option>`)}</select>${range(f, 'register')}`, body });
}
page({ id: 'rpt-register', title: 'Cheque register', icon: 'list', group: 'Reports', nav: false, render: renderRegister });

/* ════════════ 6. MONTHLY ════════════ */
export function monthDrill(ym) {
  const cs = arr(state.data.cheques).filter(c => String(c.chequeDate).startsWith(ym)).sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  modal({ title: 'Cheques in ' + monthLabel(ym, true), icon: 'calendar', size: 'lg', sub: `${cs.length} cheques · ${money(sum(cs.filter(c => !['cancelled', 'void'].includes(c.status)), 'amount'))}`,
    body: cs.length ? html`<div class="ap-list compact">${cs.map(c => html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}"><div class="ap-date"><b>${dateFmt(c.chequeDate, 'short')}</b></div><div class="ap-main"><b>${c.payeeName}</b><small class="mono">#${c.chequeNo} · ${E.bankName(c.bankId)}</small></div><div>${statusBadge(c.status)}</div><div class="ap-amt"><b>${money(c.amount)}</b></div></div>`)}</div>` : empty('No cheques', 'cheque') });
}
function monthlyRows() {
  const m = {};
  rf(arr(state.data.cheques)).forEach(c => {
    const ym = String(c.chequeDate).slice(0, 7); if (ym.length !== 7) return;
    const r = m[ym] ||= { ym, count: 0, total: 0, cleared: 0, clearedN: 0, bounced: 0, bouncedN: 0, open: 0, cancelled: 0 };
    if (['cancelled', 'void'].includes(c.status)) { r.cancelled++; return; }
    r.count++; r.total = addM(r.total, c.amount);
    if (c.status === 'cleared') { r.clearedN++; r.cleared = addM(r.cleared, c.amount); }
    else if (c.status === 'bounced') { r.bouncedN++; r.bounced = addM(r.bounced, c.amount); }
    else if (E.OPEN.includes(c.status)) r.open = addM(r.open, c.amount);
  });
  return Object.values(m).sort((a, b) => b.ym.localeCompare(a.ym));
}
function renderMonthly() {
  const rows = monthlyRows();
  const last = rows.slice(0, 12).reverse();
  const body = html`
    ${card({ title: 'Last 12 months', icon: 'bars', sub: 'click a bar to see its cheques', body: barChart({ labels: last.map(r => monthLabel(r.ym)), ids: last.map(r => r.ym), onClickAct: 'month-drill', stacked: true, height: 250, series: [{ name: 'Cleared', color: '#22c3a6', values: last.map(r => r.cleared) }, { name: 'Open', color: '#7c5cff', values: last.map(r => r.open) }, { name: 'Bounced', color: '#f2557a', values: last.map(r => r.bounced) }] }) })}
    ${card({ pad: false, body: html`<div class="table-wrap"><table class="dt"><thead><tr><th>Month</th><th class="num">Cheques</th><th class="num">Value</th><th class="num">Cleared</th><th class="num">Open</th><th class="num">Bounced</th><th class="num">Cancelled</th></tr></thead><tbody>
      ${rows.map(r => html`<tr class="clickable" data-act="month-drill" data-id="${r.ym}"><td><b>${monthLabel(r.ym)}</b></td><td class="num">${r.count}</td><td class="num"><b>${money(r.total)}</b></td><td class="num txt-green">${money(r.cleared)} <small>(${r.clearedN})</small></td><td class="num">${r.open ? money(r.open) : '—'}</td><td class="num ${r.bouncedN ? 'txt-red' : 'muted'}">${r.bouncedN ? money(r.bounced) + ` (${r.bouncedN})` : '—'}</td><td class="num muted">${r.cancelled || '—'}</td></tr>`)}
      </tbody><tfoot><tr><td>Total</td><td class="num">${sum(rows, 'count')}</td><td class="num"><b>${money(sum(rows, 'total'))}</b></td><td class="num">${money(sum(rows, 'cleared'))}</td><td class="num">${money(sum(rows, 'open'))}</td><td class="num">${money(sum(rows, 'bounced'))}</td><td class="num">${sum(rows, 'cancelled')}</td></tr></tfoot></table></div>` })}`;
  return frame({ id: 'monthly', title: 'Monthly summary', icon: 'bars', sub: 'Cancelled / void excluded from values', exportAct: 'exp-monthly', body });
}
page({ id: 'rpt-monthly', title: 'Monthly summary', icon: 'bars', group: 'Reports', order: 30, render: renderMonthly, navTitle: 'Monthly' });

/* ════════════ 7. PAYEE HISTORY ════════════ */
function renderPayee() {
  const payees = arr(state.data.payees).slice().sort((a, b) => a.name.localeCompare(b.name));
  const f = filters('rptPayee', { payee: payees[0]?.id || '' });
  const p = byId('payees', f.payee);
  const cs = p ? rf(arr(state.data.cheques).filter(c => c.payeeId === p.id)).sort((a, b) => b.chequeDate.localeCompare(a.chequeDate)) : [];
  const paid = cs.filter(c => !['cancelled', 'void', 'draft'].includes(c.status));
  const years = groupBy(paid, c => c.chequeDate.slice(0, 4));
  const body = p ? html`
    <div class="kpi-grid">${kpi({ label: 'Total paid', value: sum(paid, 'amount'), icon: 'moneyOut', tone: 'violet' })}${kpi({ label: 'Cheques', value: paid.length, isMoney: false, icon: 'cheque' })}${kpi({ label: 'Average', value: paid.length ? sum(paid, 'amount') / paid.length : 0, icon: 'activity', tone: 'blue' })}${kpi({ label: 'Open now', value: sum(cs.filter(c => E.OPEN.includes(c.status)), 'amount'), icon: 'clock', tone: 'amber' })}</div>
    ${card({ title: 'By year', icon: 'bars', body: barChart({ labels: [...years.keys()].sort(), series: [{ name: 'Paid', color: '#7c5cff', values: [...years.keys()].sort().map(y => sum(years.get(y), 'amount')) }], height: 180 }) })}
    ${card({ pad: false, body: table({ id: 'rpt-payee', rows: cs, rowAct: 'cheque-open', columns: [{ key: 'chequeDate', label: 'Date', render: c => dateFmt(c.chequeDate) }, { key: 'chequeNo', label: 'No.', render: c => html`<span class="mono">${c.chequeNo}</span>` }, { key: 'bankId', label: 'Bank', render: c => E.bankName(c.bankId) }, { key: 'memo', label: 'Memo' }, { key: 'status', label: 'Status', render: c => statusBadge(c.status) }, { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => money(c.amount) }] }) })}` : card({ body: empty('Pick a payee', 'users') });
  return frame({ id: 'payee', title: 'Payee history' + (p ? ' — ' + p.name : ''), icon: 'users', exportAct: 'exp-payee',
    filters: html`<select class="sel wide" data-change="rp-payee">${payees.map(x => html`<option value="${x.id}" ${raw(f.payee === x.id ? 'selected' : '')}>${x.name}</option>`)}</select>`, body });
}
page({ id: 'rpt-payee', title: 'Payee history', icon: 'users', group: 'Reports', nav: false, render: renderPayee });

/* ════════════ 8. OVERDUE & STALE ════════════ */
function renderOverdue() {
  const t = today();
  const od = rf(E.needsApproval(true).filter(c => c.chequeDate < t));
  const stale = rf(arr(state.data.cheques).filter(c => c.status === 'approved' && E.effectiveDate(c) < t).sort((a, b) => a.chequeDate.localeCompare(b.chequeDate)));
  const cols = [{ key: 'chequeDate', label: 'Date', render: c => dateFmt(c.chequeDate) }, { key: '_d', label: 'Days', sort: c => diffDays(c.chequeDate, t), render: c => badge(diffDays(c.chequeDate, t) + 'd', diffDays(c.chequeDate, t) > 7 ? 'red' : 'amber') }, { key: 'chequeNo', label: 'No.', render: c => html`<span class="mono">${c.chequeNo}</span>` }, { key: 'payeeName', label: 'Payee', render: c => html`<b>${c.payeeName}</b>` }, { key: 'bankId', label: 'Bank', render: c => E.bankName(c.bankId) }, { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => money(c.amount) }];
  const body = html`
    ${card({ title: 'Overdue — not approved', icon: 'alarm', sub: `${od.length} · ${money(sum(od, 'amount'))}`, pad: false, body: table({ id: 'rpt-od', rows: od, rowAct: 'cheque-open', columns: cols, empty: 'Nothing overdue 🎉' }) })}
    ${card({ title: 'Issued but not cleared after their clearing day', icon: 'clock', sub: `${stale.length} · ${money(sum(stale, 'amount'))}`, pad: false, body: table({ id: 'rpt-stale', rows: stale, rowAct: 'cheque-open', columns: cols, empty: 'All issued cheques are within their clearing window' }) })}`;
  return frame({ id: 'overdue', title: 'Overdue & stale cheques', icon: 'alarm', exportAct: 'exp-overdue', body });
}
page({ id: 'rpt-overdue', title: 'Overdue & stale', icon: 'alarm', group: 'Reports', nav: false, render: renderOverdue });

/* ════════════ 9. BOUNCED ════════════ */
function renderBounced() {
  const f = filters('bounced', { from: shiftDate(today(), -365), to: today() });
  const list = rf(arr(state.data.cheques)).filter(c => c.status === 'bounced' && (!f.from || String(c.bouncedAt || c.chequeDate).slice(0, 10) >= f.from) && (!f.to || String(c.bouncedAt || c.chequeDate).slice(0, 10) <= f.to));
  const party = arr(state.data.bankAdjustments).filter(a => a.status === 'bounced');
  const reasons = groupBy(list, c => c.bounceReason || 'Not recorded');
  const body = html`
    <div class="kpi-grid">${kpi({ label: 'Our cheques bounced', value: sum(list, 'amount'), icon: 'xCircle', tone: 'red', sub: `${list.length} cheques` })}${kpi({ label: 'Awaiting re-credit', value: sum(list.filter(c => c.bankPendingRecredit && !c.bankRecredited), 'amount'), icon: 'clock', tone: 'amber' })}${kpi({ label: 'Party cheques bounced', value: sum(party, 'amount'), icon: 'scroll', tone: 'violet', sub: `${party.length} received cheques` })}</div>
    ${reasons.size ? card({ title: 'Reasons', icon: 'pie', body: donut({ items: [...reasons.entries()].map(([r, l], i) => ({ label: r, value: sum(l, 'amount'), color: PALETTE[(i + 4) % 8] })), size: 150 }) }) : ''}
    ${card({ title: 'Our bounced cheques', icon: 'cheque', pad: false, body: table({ id: 'rpt-bnc', rows: list, rowAct: 'cheque-open', empty: 'No bounced cheques', columns: [{ key: 'bouncedAt', label: 'Bounced', render: c => dateFmt(c.bouncedAt || c.chequeDate) }, { key: 'chequeNo', label: 'No.', render: c => html`<span class="mono">${c.chequeNo}</span>` }, { key: 'payeeName', label: 'Payee', render: c => html`<b>${c.payeeName}</b>` }, { key: 'bounceReason', label: 'Reason' }, { key: '_r', label: 'Re-credit', render: c => c.bankRecredited ? badge('done', 'green') : c.bankPendingRecredit ? badge('pending', 'amber') : '—' }, { key: '_x', label: 'Reissued', render: c => c.reissuedChequeId ? badge('yes', 'violet') : '—' }, { key: 'amount', label: 'Amount', align: 'right', sort: c => num(c.amount), render: c => money(c.amount) }] }) })}
    ${party.length ? card({ title: 'Party cheques that bounced', icon: 'scroll', pad: false, body: table({ id: 'rpt-pbnc', rows: party, rowAct: 'adj-edit', columns: [{ key: 'date', label: 'Deposited', render: a => dateFmt(a.date) }, { key: 'reason', label: 'From', render: a => html`<b>${a.reason}</b>` }, { key: 'bounceReason', label: 'Reason' }, { key: 'bankId', label: 'Bank', render: a => E.bankName(a.bankId) }, { key: 'amount', label: 'Amount', align: 'right', render: a => money(a.amount) }] }) }) : ''}`;
  return frame({ id: 'bounced', title: 'Bounced cheques', icon: 'xCircle', sub: `${dateFmt(f.from)} → ${dateFmt(f.to)}`, exportAct: 'exp-bounced', filters: range(f, 'bounced'), body });
}
page({ id: 'rpt-bounced', title: 'Bounced cheques', icon: 'xCircle', group: 'Reports', nav: false, render: renderBounced });

/* ════════════ 10. BOOK USAGE ════════════ */
function renderBooks() {
  const books = arr(state.data.chequeBooks).slice().sort((a, b) => E.bankName(a.bankId).localeCompare(E.bankName(b.bankId)) || String(a.bookNo).localeCompare(String(b.bookNo), undefined, { numeric: true }));
  const rows = books.map(b => { const s = E.bookSummary(b); const cs = arr(b.leaves).map(l => l.chequeId && byId('cheques', l.chequeId)).filter(Boolean); return Object.assign({ id: b.id, b, cleared: sum(cs.filter(c => c.status === 'cleared'), 'amount'), value: sum(cs.filter(c => !['cancelled', 'void'].includes(c.status)), 'amount') }, s); });
  const body = card({ pad: false, body: table({ id: 'rpt-books', rows, rowAct: 'rb-open', columns: [
    { key: 'bank', label: 'Bank', sort: r => E.bankName(r.b.bankId), render: r => E.bankName(r.b.bankId) },
    { key: 'bookNo', label: 'Book', sort: r => r.b.bookNo, render: r => html`<b>${r.b.bookNo}</b> <small class="mono muted">${r.b.serialStart}–${r.b.serialEnd}</small>` },
    { key: 'total', label: 'Leaves', align: 'right' }, { key: 'used', label: 'Used', align: 'right' }, { key: 'spoiled', label: 'Spoiled', align: 'right', render: r => r.spoiled + r.void + r.lost || '—' },
    { key: 'available', label: 'Left', align: 'right', render: r => html`<b class="${r.available <= 5 ? 'txt-amber' : ''}">${r.available}</b>` },
    { key: '_u', label: 'Usage', sort: r => r.total ? r.used / r.total : 0, render: r => html`<div class="mb-bar wide"><i style="width:${r.total ? (r.total - r.available) / r.total * 100 : 0}%"></i></div>` },
    { key: 'value', label: 'Cheque value', align: 'right', render: r => money(r.value) }
  ] }) });
  return frame({ id: 'books', title: 'Cheque book usage', icon: 'book', exportAct: 'exp-books', body });
}
page({ id: 'rpt-books', title: 'Cheque book usage', icon: 'book', group: 'Reports', nav: false, render: renderBooks });

/* ════════════ 11. ADJUSTMENTS BY CATEGORY ════════════ */
function renderAdjCat() {
  const t = today();
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(monthStart(t), i - 5).slice(0, 7));
  const adj = arr(state.data.bankAdjustments).filter(E.adjCounts);
  const cat = a => /^transfer/.test(a.type) ? 'Transfers' : a.customName || ({ bank_charge: 'Bank charges', interest: 'Interest', deposit: 'Deposits', withdrawal: 'Withdrawals', party_cheque: 'Party cheques' }[a.type] || a.type);
  const cats = [...new Set(adj.map(cat))];
  const val = (c, m) => sum(adj.filter(a => cat(a) === c && String(a.date).startsWith(m)), a => E.signed(a));
  const body = html`${card({ title: 'Money in vs out (6 months)', icon: 'bars', body: barChart({ labels: months.map(m => monthLabel(m)), height: 230, series: [{ name: 'In', color: '#22c3a6', values: months.map(m => sum(adj.filter(a => String(a.date).startsWith(m) && E.signed(a) > 0 && !/^transfer/.test(a.type)), E.signed)) }, { name: 'Out', color: '#f2557a', values: months.map(m => -sum(adj.filter(a => String(a.date).startsWith(m) && E.signed(a) < 0 && !/^transfer/.test(a.type)), E.signed)) }] }) })}
    ${card({ pad: false, body: html`<div class="table-wrap"><table class="dt matrix"><thead><tr><th>Category</th>${months.map(m => html`<th class="num">${monthLabel(m)}</th>`)}<th class="num">Total</th></tr></thead><tbody>${cats.map(c => html`<tr><td><b>${c}</b></td>${months.map(m => { const v = val(c, m); return html`<td class="num ${v < 0 ? 'txt-red' : v > 0 ? 'txt-green' : 'muted'}">${v ? money(v, { sign: true }) : '—'}</td>`; })}<td class="num"><b>${money(sum(months, m => val(c, m)), { sign: true })}</b></td></tr>`)}</tbody></table></div>` })}`;
  return frame({ id: 'adjcat', title: 'Adjustments by category', icon: 'wrench', sub: 'Settled entries, last 6 months', body });
}
page({ id: 'rpt-adjustments', title: 'Adjustments by category', icon: 'wrench', group: 'Reports', nav: false, render: renderAdjCat });

/* ════════════ EXPORTS + ACTIONS ════════════ */
const csvC = (list, name) => download(`${name}-${today()}.csv`, toCSV(['Date', 'Cheque No', 'Bank', 'Payee', 'Memo', 'Status', 'Amount'], list.map(c => [c.chequeDate, c.chequeNo, E.bankName(c.bankId), c.payeeName, c.memo, c.status, num(c.amount).toFixed(2)])));
const setF = (k, key, v) => { filters(k)[key] = v; emit('rerender'); };
actions({
  'rpt-print': () => window.print(),
  'rptx-toggle': () => { const x = filters('rptx', { show: false }); x.show = !x.show; emit('rerender'); },
  'month-drill': ym => monthDrill(ym),
  'rb-open': id => go('books', { id }),
  'rf-from': (v, el) => setF(el.dataset.k, 'from', v),
  'rf-to': (v, el) => setF(el.dataset.k, 'to', v),
  'up-days': v => setF('upcoming', 'days', v),
  'up-from': v => { const f = filters('upcoming'); f.from = v || today(); if (f.to < f.from) f.to = f.from; emit('rerender'); },
  'up-to': v => { const f = filters('upcoming'); f.to = v || f.from; if (f.to < f.from) f.from = f.to; emit('rerender'); },
  'up-overdue': (v, el) => setF('upcoming', 'overdue', el.checked),
  'up-by': v => setF('upcoming', 'by', v),
  'up-quick': id => { const [a, b] = id.split('|').map(Number); const f = filters('upcoming'); f.from = shiftDate(today(), a); f.to = b < 0 ? monthEnd(today()) : shiftDate(today(), b); emit('rerender'); }, 'up-bank': v => setF('upcoming', 'bank', v), 'up-view': v => setF('upcoming', 'view', v),
  'fc-bank': v => setF('forecast', 'bank', v), 'fc-days': v => setF('forecast', 'days', +v),
  'cf-by': v => setF('cashflow', 'by', v), 'cf-periods': v => setF('cashflow', 'periods', +v),
  'st-bank': v => setF('statement', 'bank', v), 'st-info': (v, el) => setF('statement', 'showInfo', el.checked),
  'st-quick': v => {
    const t = today(), f = filters('statement');
    if (v === 'm') { f.from = monthStart(t); f.to = t; } else if (v === 'lm') { f.from = shiftMonth(monthStart(t), -1); f.to = monthEnd(f.from); }
    else if (v === 'y') { f.from = t.slice(0, 4) + '-01-01'; f.to = t; } else { f.from = shiftDate(t, -+v); f.to = t; }
    emit('rerender');
  },
  'rg-bank': v => setF('register', 'bank', v), 'rg-status': v => setF('register', 'status', v),
  'rp-payee': v => setF('rptPayee', 'payee', v),
  'exp-upcoming': () => { const f = filters('upcoming'); csvC(upcomingList(f), 'upcoming'); },
  'exp-register': () => { const f = filters('register'); csvC(arr(state.data.cheques).filter(c => (f.bank === 'all' || c.bankId === f.bank) && (f.status === 'all' || c.status === f.status) && c.chequeDate >= f.from && c.chequeDate <= f.to), 'register'); },
  'exp-overdue': () => csvC(E.needsApproval(true).filter(c => c.chequeDate < today()).concat(arr(state.data.cheques).filter(c => c.status === 'approved' && E.effectiveDate(c) < today())), 'overdue'),
  'exp-bounced': () => csvC(arr(state.data.cheques).filter(c => c.status === 'bounced'), 'bounced'),
  'exp-payee': () => { const p = byId('payees', filters('rptPayee').payee); if (p) csvC(arr(state.data.cheques).filter(c => c.payeeId === p.id), 'payee-' + p.name.replace(/\W+/g, '_')); },
  'exp-forecast': () => { const f = filters('forecast'); download(`forecast-${today()}.csv`, toCSV(['Date', 'Out', 'In', 'Balance', 'Bank closed'], E.forecast(f.bank, f.days).series.map(p => [p.date, p.out.toFixed(2), p.in.toFixed(2), p.balance.toFixed(2), p.closed ? 'yes' : '']))); },
  'exp-cashflow': () => { const open = arr(state.data.cheques).filter(c => E.OPEN.includes(c.status)); download(`cashflow-${today()}.csv`, toCSV(['Clears on', 'Bank', 'Cheque No', 'Payee', 'Status', 'Amount'], open.map(c => [E.effectiveDate(c), E.bankName(c.bankId), c.chequeNo, c.payeeName, c.status, num(c.amount).toFixed(2)]))); },
  'exp-statement': () => { const f = filters('statement'); const st = E.statement(f.bank, f.from, f.to); if (!st) return; download(`statement-${st.bank.name.replace(/\W+/g, '_')}-${f.from}_${f.to}.csv`, toCSV(['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Balance', 'Pending'], [[f.from, 'Opening', '', 'Opening balance', '', '', st.opening.toFixed(2), ''], ...st.rows.map(r => [r.date, r.kind, r.ref, r.desc, r.info ? '' : r.debit ? r.debit.toFixed(2) : '', r.credit ? r.credit.toFixed(2) : '', r.info ? '' : r.balance.toFixed(2), r.info ? r.amount.toFixed(2) : ''])])); },
  'exp-monthly': () => download(`monthly-${today()}.csv`, toCSV(['Month', 'Cheques', 'Value', 'Cleared', 'Cleared count', 'Open', 'Bounced', 'Bounced count', 'Cancelled'], monthlyRows().map(r => [r.ym, r.count, r.total.toFixed(2), r.cleared.toFixed(2), r.clearedN, r.open.toFixed(2), r.bounced.toFixed(2), r.bouncedN, r.cancelled]))),
  'exp-books': () => download(`book-usage-${today()}.csv`, toCSV(['Bank', 'Book', 'From', 'To', 'Leaves', 'Available', 'Used', 'Printed', 'Spoiled', 'Void', 'Lost'], arr(state.data.chequeBooks).map(b => { const s = E.bookSummary(b); return [E.bankName(b.bankId), b.bookNo, b.serialStart, b.serialEnd, s.total, s.available, s.used, s.printed, s.spoiled, s.void, s.lost]; })))
});
