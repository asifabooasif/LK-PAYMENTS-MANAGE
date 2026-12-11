/* ════════════════════════════════════════════════════════════════════
   v20 REPORTS
   • Bank Reconciliation Statement (BRS) — cash book ↔ bank statement
   • Monthly scorecard — how well the month was run
   Both exact to the cent (integer-cent maths via addM / sum).
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, byId, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, dateTimeFmt, monthLabel, shiftMonth, monthStart, monthEnd, diffDays, toCSV, download } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { actions, card, btn, kpi, badge, empty, pageHead, statusBadge } from '../core/ui.js';
import { ring } from '../core/charts.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

const clearedOn = c => c.clearedAt ? String(c.clearedAt).slice(0, 10) : c.chequeDate;

/* ════════════ BRS ════════════ */
export function brs(bankId, asAt) {
  const st = E.statement(bankId, '1900-01-01', asAt);
  if (!st) return null;
  const bankPerRecords = st.closing;
  const ex = I.excludedIds();
  const unpresented = arr(state.data.cheques).filter(c => c.bankId === bankId && !ex.has(c.id) && c.chequeDate <= asAt && (
    c.status === 'approved' || ((c.status === 'cleared' || (c.status === 'bounced' && c.clearedAt)) && clearedOn(c) > asAt)
  )).sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  const uncredited = arr(state.data.bankAdjustments).filter(a => a.bankId === bankId && a.status === 'floating' && a.date <= asAt).sort((a, b) => a.date.localeCompare(b.date));
  const U = sum(unpresented, 'amount'), D = sum(uncredited, a => Math.abs(E.signed(a)));
  const cashBook = addM(bankPerRecords, -U, D);
  const tx = arr(state.data.bankTransactions).filter(t => t.bankId === bankId && t.date <= asAt);
  const withBal = tx.filter(t => t.balanceAfter !== null && t.balanceAfter !== undefined).sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const stmtLast = withBal[withBal.length - 1] || null;
  const unmatched = tx.filter(t => t.matchState === 'unmatched').sort((a, b) => a.date.localeCompare(b.date));
  return { bank: st.bank, asAt, bankPerRecords, unpresented, uncredited, U, D, cashBook, stmtLast, unmatched };
}

function renderBRS() {
  const banks = E.banks(true);
  const f = filters('brs', { bank: banks[0]?.id || '', asAt: today(), stmt: '' });
  if (!byId('banks', f.bank)) f.bank = banks[0]?.id || '';
  const r = f.bank ? brs(f.bank, f.asAt) : null;
  if (!r) return html`${pageHead({ title: 'Bank reconciliation', icon: 'scroll' })}${card({ body: empty('Add a bank account first', 'bank') })}`;
  const stmtBal = f.stmt !== '' ? num(f.stmt) : r.stmtLast ? num(r.stmtLast.balanceAfter) : null;
  const diff = stmtBal === null ? null : addM(stmtBal, -r.bankPerRecords);
  const row = (label, v, cls = '', sub = '') => html`<tr class="${cls}"><td>${label}${sub ? html`<small class="muted"> ${sub}</small>` : ''}</td><td class="num">${v === null ? '—' : money(v)}</td></tr>`;
  return html`
    ${pageHead({ title: 'Bank reconciliation statement', icon: 'scroll', sub: `${r.bank.name} · as at ${dateFmt(f.asAt)}`, actions: html`<a class="btn ghost" href="#/reports">${icon('arrowLeft', 16)}<span>Reports</span></a>${btn('Print', { act: 'rpt-print', ic: 'printer', tone: 'ghost' })}${btn('CSV', { act: 'brs-csv', ic: 'download', tone: 'primary' })}` })}
    <div class="print-head"><div><b>${state.settings?.business?.name || 'Lanka Shoe'}</b><span>Bank reconciliation — ${r.bank.name} ${r.bank.accountNo || ''}</span></div><div>As at ${dateFmt(f.asAt)}<small>Generated ${dateTimeFmt(new Date().toISOString())} · ${state.user?.email}</small></div></div>
    <div class="toolbar no-print"><select class="sel" data-change="brs-bank">${banks.map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select>
      <label class="muted small">As at</label><input type="date" class="sel" value="${f.asAt}" data-change="brs-date">
      <label class="muted small">Bank statement balance</label><input type="number" step="0.01" class="sel" id="brsStmt" style="width:170px" placeholder="${r.stmtLast ? num(r.stmtLast.balanceAfter).toFixed(2) + ' (imported)' : 'type it'}" value="${f.stmt}" data-change="brs-stmt"></div>
    <div class="grid-3-2"><div>${card({ title: 'Reconciliation', icon: 'scroll', body: html`<table class="dt brs"><tbody>
      ${row('Balance as per our cash book', r.cashBook, 'b-strong', '(bank − unpresented + uncredited)')}
      ${row(`Add: cheques issued but not yet presented (${r.unpresented.length})`, r.U)}
      ${row(`Less: deposits not yet credited (${r.uncredited.length})`, -r.D)}
      ${row('Balance as per bank (our records)', r.bankPerRecords, 'b-total')}
      ${row('Balance as per bank statement', stmtBal, '', f.stmt !== '' ? '(entered)' : r.stmtLast ? `(imported line ${dateFmt(r.stmtLast.date, 'short')})` : '(not available — type it above)')}
      ${diff === null ? '' : html`<tr class="${diff === 0 ? 'b-ok' : 'b-bad'}"><td><b>${diff === 0 ? 'Reconciled — no difference' : 'Unexplained difference'}</b></td><td class="num"><b>${money(diff, { sign: true })}</b></td></tr>`}
    </tbody></table>
    ${diff ? html`<div class="note red" style="margin-top:12px">${icon('alert', 14)} ${money(Math.abs(diff))} ${diff > 0 ? 'more in the bank than our records — a deposit or credit not recorded?' : 'less in the bank than our records — a charge, cleared cheque or debit not recorded?'} ${r.unmatched.length ? `${r.unmatched.length} unmatched statement line(s) below may explain it.` : ''}</div>` : diff === 0 ? html`<div class="note green" style="margin-top:12px">${icon('shieldCheck', 14)} Bank statement and our records agree to the cent.</div>` : ''}` })}</div>
    <div>${card({ title: 'Check', icon: 'target', body: html`<div class="imp-row"><span>Cash book + unpresented − uncredited</span><b>${money(addM(r.cashBook, r.U, -r.D))}</b></div><div class="imp-row"><span>= bank per records</span><b>${money(r.bankPerRecords)}</b></div><p class="muted small">Excluded records (Review) are left out of unpresented cheques.</p>` })}</div></div>
    ${card({ title: `Unpresented cheques — ${money(r.U)}`, icon: 'cheque', pad: false, body: r.unpresented.length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Date</th><th>No.</th><th>Payee</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${r.unpresented.map(c => html`<tr data-act="cheque-open" data-id="${c.id}"><td>${dateFmt(c.chequeDate)}</td><td class="mono">${c.chequeNo}</td><td>${c.payeeName}${E.isHeld(c) ? html` ${badge('on hold', 'amber', 'pause')}` : ''}</td><td>${statusBadge(c.status)}</td><td class="num">${money(c.amount)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted pad">None.</p>` })}
    ${card({ title: `Deposits not yet credited — ${money(r.D)}`, icon: 'scroll', pad: false, body: r.uncredited.length ? html`<div class="table-wrap"><table class="dt"><tbody>${r.uncredited.map(a => html`<tr data-act="adj-edit" data-id="${a.id}"><td>${dateFmt(a.date)}</td><td>${a.partyName || a.reason || 'Party cheque'}</td><td class="mono">${a.reference || ''}</td><td class="num">${money(Math.abs(E.signed(a)))}</td></tr>`)}</tbody></table></div>` : html`<p class="muted pad">None.</p>` })}
    ${r.unmatched.length ? card({ title: `Statement lines not in our records (${r.unmatched.length})`, icon: 'alert', pad: false, body: html`<div class="table-wrap"><table class="dt"><tbody>${r.unmatched.map(t => html`<tr><td>${dateFmt(t.date)}</td><td>${t.description || ''}</td><td class="mono">${t.chequeNo || t.reference || ''}</td><td class="num ${t.direction === 'debit' ? 'txt-red' : 'txt-green'}">${t.direction === 'debit' ? '−' : '+'}${money(t.amount)}</td></tr>`)}</tbody></table></div><p class="pad"><a class="btn sm" href="#/reconcile">${icon('link', 14)} Match them</a></p>` }) : ''}`;
}

/* ════════════ MONTHLY SCORECARD ════════════ */
export function scorecard(ym) {
  const from = ym + '-01', to = monthEnd(from);
  const cs = arr(state.data.cheques).filter(c => c.chequeDate >= from && c.chequeDate <= to && !['draft', 'cancelled'].includes(c.status));
  const written = cs.filter(c => c.status !== 'scheduled' && c.status !== 'pending_approval');
  const cleared = arr(state.data.cheques).filter(c => c.status === 'cleared' && clearedOn(c) >= from && clearedOn(c) <= to);
  const days = cleared.map(c => Math.max(0, diffDays(c.chequeDate, clearedOn(c))));
  const bounced = arr(state.data.cheques).filter(c => c.status === 'bounced' && String(c.bouncedAt || c.chequeDate).slice(0, 10) >= from && String(c.bouncedAt || c.chequeDate).slice(0, 10) <= to);
  const approvedLate = written.filter(c => c.approvedAt && String(c.approvedAt).slice(0, 10) > c.chequeDate);
  const holds = cs.filter(c => arr(c.holdHistory).some(h => String(h.at).slice(0, 10) >= from && String(h.at).slice(0, 10) <= to) || (c.hold?.active && String(c.hold.at || '').slice(0, 10) <= to));
  const settled = cs.filter(c => c.status === 'settled');
  const overrides = cs.filter(c => c.approvalOverride);
  const charges = arr(state.data.bankAdjustments).filter(a => a.type === 'bank_charge' && a.date >= from && a.date <= to);
  const rcvDue = arr(state.data.receivables).filter(r => r.expectedDate >= from && r.expectedDate <= to && r.status !== 'cancelled');
  const rcvOnTime = rcvDue.filter(r => r.status === 'received' && r.receivedDate <= shiftDate(r.expectedDate, 3));
  const reviews = arr(state.data.reviews).filter(r => String(r.at).slice(0, 10) >= from && String(r.at).slice(0, 10) <= to);
  const openNow = I.openFindings().filter(f => f.refs.some(x => x.col === 'cheques' && cs.some(c => c.id === x.id)));
  const lowest = E.banks().map(b => { const st = E.statement(b.id, from, to); let low = st.opening; st.rows.forEach(r => { if (!r.info && r.balance < low) low = r.balance; }); return { b, low, floor: num(b.minBalance) }; });
  const breaches = lowest.filter(x => x.low < x.floor);
  // score: start 100, deduct per issue
  let score = 100;
  score -= bounced.length * 8; score -= approvedLate.length * 2; score -= overrides.length * 3; score -= breaches.length * 10; score -= openNow.length * 3;
  score -= rcvDue.length ? Math.round((1 - rcvOnTime.length / rcvDue.length) * 10) : 0;
  score = Math.max(0, Math.min(100, score));
  return { ym, from, to, cs, written, cleared, avgClear: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length * 10) / 10 : null, bounced, approvedLate, holds, settled, overrides, charges, rcvDue, rcvOnTime, reviews, openNow, lowest, breaches, score };
}

function renderScorecard() {
  const f = filters('scorecard', { ym: shiftMonth(today().slice(0, 7) + '-01', -1).slice(0, 7) });
  const s = scorecard(f.ym), prev = scorecard(shiftMonth(f.ym + '-01', -1).slice(0, 7));
  const delta = (a, b) => a === b ? '' : html`<small class="${a > b ? 'txt-green' : 'txt-red'}">${a > b ? '▲' : '▼'} ${Math.abs(a - b)} vs last month</small>`;
  const line = (ok, text, val) => html`<div class="sc-line ${ok ? 'ok' : 'bad'}">${icon(ok ? 'checkCircle' : 'alert', 16)}<span>${text}</span><b>${val}</b></div>`;
  return html`
    ${pageHead({ title: 'Monthly scorecard', icon: 'target', sub: monthLabel(f.ym + '-01'), actions: html`<a class="btn ghost" href="#/reports">${icon('arrowLeft', 16)}<span>Reports</span></a>${btn('', { act: 'sc-prev', ic: 'chevronLeft', tone: 'ghost' })}${btn('', { act: 'sc-next', ic: 'chevronRight', tone: 'ghost' })}${btn('Print', { act: 'rpt-print', ic: 'printer', tone: 'ghost' })}` })}
    <div class="print-head"><div><b>${state.settings?.business?.name || 'Lanka Shoe'}</b><span>Monthly scorecard</span></div><div>${monthLabel(f.ym + '-01')}<small>Generated ${dateTimeFmt(new Date().toISOString())}</small></div></div>
    <div class="grid-3-2"><div>${card({ title: 'How the month went', icon: 'target', body: html`
      ${line(!s.bounced.length, 'Bounced cheques', s.bounced.length)}
      ${line(!s.breaches.length, 'Banks that went below their minimum', s.breaches.length ? s.breaches.map(x => x.b.name).join(', ') : 'none')}
      ${line(!s.approvedLate.length, 'Cheques approved after their date', s.approvedLate.length)}
      ${line(!s.overrides.length, 'Approval overrides', s.overrides.length)}
      ${line(!s.openNow.length, 'Unanswered review questions for this month', s.openNow.length)}
      ${line(!s.rcvDue.length || s.rcvOnTime.length === s.rcvDue.length, 'Customer payments on time', s.rcvDue.length ? `${s.rcvOnTime.length}/${s.rcvDue.length}` : '—')}
      ${line(true, 'Cheques put on hold', s.holds.length)}
      ${line(true, 'Paid directly (settled)', s.settled.length)}
      ${line(true, 'Review questions answered', s.reviews.length)}` })}</div>
    <div>${card({ title: 'Score', body: html`<div class="sc-score">${ring(s.score, { size: 120, stroke: 11, color: s.score >= 85 ? 'var(--green)' : s.score >= 65 ? 'var(--amber)' : 'var(--red)', label: String(s.score) })}<div>${delta(s.score, prev.score)}<p class="muted small">Starts at 100. −8 per bounce, −10 per bank below minimum, −3 per override or open question, −2 per late approval, up to −10 for late customer payments.</p></div></div>` })}</div></div>
    <div class="kpi-grid">
      ${kpi({ label: 'Cheques written', value: sum(s.written, 'amount'), icon: 'cheque', tone: 'violet', sub: `${s.written.length} cheques` })}
      ${kpi({ label: 'Cleared in month', value: sum(s.cleared, 'amount'), icon: 'checkCircle', tone: 'green', sub: `${s.cleared.length} · avg ${s.avgClear ?? '—'} days to clear` })}
      ${kpi({ label: 'Bank charges', value: sum(s.charges, a => Math.abs(num(a.amount))), icon: 'bank', tone: 'red', sub: `${s.charges.length} entries` })}
      ${kpi({ label: 'Customer money received', value: sum(s.rcvDue.filter(r => r.status === 'received'), r => r.receivedAmount ?? r.amount), icon: 'moneyIn', tone: 'teal', sub: `of ${money(sum(s.rcvDue, 'amount'))} expected` })}
    </div>
    ${card({ title: 'Lowest balance in the month', icon: 'trendDown', pad: false, body: html`<div class="table-wrap"><table class="dt"><thead><tr><th>Bank</th><th class="num">Lowest</th><th class="num">Minimum</th><th></th></tr></thead><tbody>${s.lowest.map(x => html`<tr><td>${x.b.name}</td><td class="num ${x.low < x.floor ? 'txt-red' : ''}">${money(x.low)}</td><td class="num">${money(x.floor)}</td><td>${x.low < x.floor ? badge('below', 'red') : badge('ok', 'green')}</td></tr>`)}</tbody></table></div>` })}`;
}

page({ id: 'rpt-brs', title: 'Bank reconciliation', icon: 'scroll', group: 'Reports', nav: false, render: renderBRS, keywords: 'brs reconciliation unpresented uncredited' });
page({ id: 'rpt-scorecard', title: 'Monthly scorecard', icon: 'target', group: 'Reports', nav: false, render: renderScorecard, keywords: 'score month close performance' });
actions({
  'brs-bank': v => { filters('brs').bank = v; filters('brs').stmt = ''; emit('rerender'); },
  'brs-date': v => { filters('brs').asAt = v || today(); filters('brs').stmt = ''; emit('rerender'); },
  'brs-stmt': v => { filters('brs').stmt = v; emit('rerender'); },
  'brs-csv': () => { const f = filters('brs'); const r = brs(f.bank, f.asAt); if (!r) return;
    const rows = [['Balance as per cash book', '', '', r.cashBook.toFixed(2)], ...r.unpresented.map(c => ['Unpresented cheque', c.chequeDate, c.chequeNo + ' ' + c.payeeName, num(c.amount).toFixed(2)]), ['Total unpresented', '', '', r.U.toFixed(2)], ...r.uncredited.map(a => ['Uncredited deposit', a.date, a.partyName || a.reason || '', (-Math.abs(E.signed(a))).toFixed(2)]), ['Total uncredited', '', '', (-r.D).toFixed(2)], ['Balance as per bank (our records)', '', '', r.bankPerRecords.toFixed(2)]];
    download(`BRS-${r.bank.name}-${f.asAt}.csv`, toCSV(['Item', 'Date', 'Details', 'Amount'], rows)); },
  'sc-prev': () => { const f = filters('scorecard'); f.ym = shiftMonth(f.ym + '-01', -1).slice(0, 7); emit('rerender'); },
  'sc-next': () => { const f = filters('scorecard'); f.ym = shiftMonth(f.ym + '-01', 1).slice(0, 7); emit('rerender'); }
});
