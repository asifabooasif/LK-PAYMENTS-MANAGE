/* ════════════════════════════════════════════════════════════════════
   HOME — banking-app style: balance card, quick actions, what needs
   you, cheques coming up (with balance after each day), accounts.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, can, filters, emit } from '../core/store.js';
import { html, money, num, arr, sum, today, shiftDate, dateFmt, monthLabel, shiftMonth, compact, relDays, timeAgo, groupBy, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { actions, card, btn, statusBadge, badge, empty, segmented } from '../core/ui.js';
import { areaChart, barChart, PALETTE } from '../core/charts.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

function comingUp(days) {
  const t = today(), end = shiftDate(t, days);
  const open = arr(state.data.cheques).filter(c => E.OPEN.includes(c.status));
  const byDay = groupBy(open.filter(c => { const d = E.effectiveDate(c); return d <= end; }), c => { const d = E.effectiveDate(c); return d < t ? t : d; });
  const keys = [...byDay.keys()].sort();
  let bal = E.totals().bank;
  const incoming = {};
  arr(state.data.bankAdjustments).filter(a => a.status === 'floating').forEach(a => { let d = E.nextBusinessDay(a.date); if (d < t) d = E.nextBusinessDay(shiftDate(t, 1)); incoming[d] = addM(incoming[d] || 0, Math.abs(E.signed(a))); });
  if (!keys.length) return empty(`No cheques clearing in the next ${days} days`, 'calendar');
  return html`<div class="cu">${keys.map(d => {
    const cs = byDay.get(d).sort((a, b) => num(b.amount) - num(a.amount));
    const out = sum(cs, 'amount');
    Object.keys(incoming).forEach(k => { if (k <= d) { bal = addM(bal, incoming[k]); delete incoming[k]; } });
    bal = addM(bal, -out);
    const hs = E.holidaysOn(d);
    return html`<div class="cu-day">
      <div class="cu-date ${d === t ? 'today' : ''}"><b>${+d.slice(8)}</b><span>${d === t ? 'Today' : dateFmt(d, 'dow').split(' ')[0]}</span><small>${dateFmt(d, 'short').split(' ')[1]}</small></div>
      <div class="cu-body">
        ${hs.length ? html`<div class="cu-hol">${icon('calendarDays', 12)} ${hs[0].name}</div>` : ''}
        ${cs.slice(0, 4).map(c => html`<button class="cu-c" data-act="cheque-open" data-id="${c.id}">
          <span class="cu-dot st-${c.status}"></span><span class="cu-n"><b>${c.payeeName}</b><small>#${c.chequeNo || '—'} · ${E.bankName(c.bankId)}${c.chequeDate < t ? ' · dated ' + dateFmt(c.chequeDate, 'short') : ''}</small></span>
          ${c.status === 'approved' ? '' : statusBadge(c.status)}<b class="cu-a">−${money(c.amount)}</b></button>`)}
        ${cs.length > 4 ? html`<div class="cu-more">+${cs.length - 4} more · ${money(sum(cs.slice(4), 'amount'))}</div>` : ''}
      </div>
      <div class="cu-tot"><b>−${money(out)}</b><small class="${bal < 0 ? 'txt-red' : ''}">balance after ${money(bal)}</small></div>
    </div>`;
  })}</div>`;
}

function render() {
  if (!E.banks(true).length && !state.loaded.banks) return html`<div class="skeleton-page"><i></i><i></i><i></i></div>`;
  const tot = E.totals(), t = today();
  const due = E.needsApproval();
  const held = E.onHold(), holdEnded = held.filter(c => E.holdUntil(c) <= t);
  const qs = I.openFindings(), crit = qs.filter(f => f.sev === 'critical' || f.sev === 'high');
  const f = filters('dash', { days: 14, fc: 30 });
  const fc = E.forecast('all', f.fc);
  const banks = E.banks();
  const week = E.upcoming(7);
  const tomorrow = E.holidaysOn(shiftDate(t, 1));
  const recent = arr(state.data.cheques).slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 6);
  const months = Array.from({ length: 8 }, (_, i) => shiftMonth(t.slice(0, 7) + '-01', i - 5).slice(0, 7));
  const cs = arr(state.data.cheques).filter(c => !['cancelled', 'void', 'draft'].includes(c.status));

  const needs = [
    crit.length && { tone: 'red', icon: 'sparkles', n: crit.length, t: 'Suspicious entries', d: crit[0].title, act: 'go', id: 'review' },
    due.length && { tone: 'amber', icon: 'alarm', n: due.length, t: 'Need approval', d: money(sum(due, 'amount')), act: 'go', id: 'approvals' },
    holdEnded.length && { tone: 'red', icon: 'pause', n: holdEnded.length, t: 'Holds ended', d: 'Release, extend or settle', act: 'go', id: 'hold' },
    fc.firstShort && { tone: 'red', icon: 'trendDown', n: '!', t: 'Shortfall ahead', d: `${dateFmt(fc.firstShort.date, 'dow')} · ${money(fc.firstShort.balance)}`, act: 'go', id: 'forecast' },
    tomorrow.length && { tone: 'blue', icon: 'calendarDays', n: '', t: 'Banks closed tomorrow', d: tomorrow[0].name, act: 'go', id: 'calendar' },
    held.length && { tone: 'gray', icon: 'pause', n: held.length, t: 'On hold', d: money(sum(held, 'amount')), act: 'go', id: 'hold' },
    qs.length - crit.length > 0 && { tone: 'gray', icon: 'info', n: qs.length - crit.length, t: 'Other questions', d: 'Review inbox', act: 'go', id: 'review' }
  ].filter(Boolean);

  return html`
    <div class="home-top">
      <div><p class="home-date">${dateFmt(t, 'long')}</p><h1 class="home-h">${greet()}, ${state.user.name.split(' ')[0]}</h1></div>
    </div>
    <section class="bal-card">
      <div class="bal-main">
        <span class="bal-l">Total bank balance</span>
        <b class="bal-v" data-count="${tot.bank}" data-money="1">${money(tot.bank)}</b>
        <div class="bal-sub">
          <span><small>Book balance</small><b>${money(tot.book)}</b></span>
          <span><small>Issued, not cleared</small><b>${money(tot.floatingOut)}</b></span>
          <span><small>Due next 7 days</small><b>${money(sum(week, 'amount'))}</b></span>
          <span><small>Coming in</small><b>${money(tot.floatingIn)}</b></span>
        </div>
      </div>
      <div class="bal-accts">${banks.map((b, i) => { const x = E.balances(b.id); return html`<a class="acct" href="#/banks?id=${b.id}" style="--bk:${b.color || PALETTE[i % 8]}"><i></i><span>${b.name}</span><b>${compact(x.bank)}</b></a>`; })}</div>
      <div class="qa">
        ${[['new-cheque', '', 'plus', 'Write cheque'], ['go', 'approvals', 'check', 'Approve'], ['go', 'planner', 'zap', 'Planner'], ['go', 'receivables', 'moneyIn', 'Money in'], ['go', 'hold', 'pause', 'Holds'], ['go', 'review', 'sparkles', 'Review'], ['nf-briefing', '', 'sun', 'Briefing'], ['go', 'reconcile', 'fileUp', 'Statement']]
          .map(([a, id, ic, l]) => html`<button class="qa-b" data-act="${a}" data-id="${id}"><span>${icon(ic, 20)}</span>${l}</button>`)}
      </div>
    </section>

    ${needs.length ? html`<div class="needs">${needs.map((n, i) => html`<button class="need ${n.tone}" style="--i:${i}" data-act="${n.act}" data-id="${n.id}"><span class="need-ic">${icon(n.icon, 18)}</span><span class="need-t"><b>${n.n !== '' ? html`<em>${n.n}</em>` : ''}${n.t}</b><small>${n.d}</small></span>${icon('chevronRight', 16)}</button>`)}</div>`
      : html`<div class="alert-strip green">${icon('shieldCheck', 18)} All clear — nothing needs you right now.</div>`}

    <div class="grid-3-2">
      ${card({ title: 'Cheques coming up', icon: 'calendar', sub: 'by the day they hit the bank', actions: segmented('d', [{ value: 7, label: '7d' }, { value: 14, label: '14d' }, { value: 30, label: '30d' }], f.days, 'dash-days'), body: comingUp(f.days) })}
      <div class="col">
        ${card({ title: 'Projected balance', icon: 'trendUp', sub: `next ${f.fc} days · all banks`, actions: segmented('f', [{ value: 30, label: '30d' }, { value: 60, label: '60d' }], f.fc, 'dash-fc'),
          body: html`${areaChart({ labels: fc.series.map(p => dateFmt(p.date, 'short')), series: [{ name: 'Balance', color: fc.firstShort ? '#e0383e' : '#1652f0', values: fc.series.map(p => p.balance) }], height: 190, band: fc.series.map(p => p.closed), threshold: fc.minBal || undefined })}
            <div class="fc-foot"><span>Lowest <b class="${fc.lowest.balance < 0 ? 'txt-red' : ''}">${money(fc.lowest.balance)}</b> on ${dateFmt(fc.lowest.date, 'short')}</span></div>` })}
        ${card({ title: 'Data accuracy', icon: 'sparkles', actions: btn('Review', { act: 'go', id: 'review', size: 'sm', tone: 'ghost', ic: 'arrowRight' }),
          body: html`<div class="acc-score"><b class="${I.accuracyScore() < 60 ? 'txt-red' : I.accuracyScore() < 85 ? 'txt-amber' : 'txt-green'}">${I.accuracyScore()}%</b><div><span>${qs.length} open question${qs.length === 1 ? '' : 's'} · ${crit.length} serious</span><small>${I.excludedIds().size} records excluded from reports by your answers</small></div></div>` })}
      </div>
    </div>

    <div class="grid-3-2">
      ${card({ title: 'Cheque value by month', icon: 'bars', sub: 'tap a bar for its cheques', body: barChart({ labels: months.map(m => monthLabel(m).replace(' 20', " '")), ids: months, stacked: true, height: 220, onClickAct: 'dash-month', series: [
        { name: 'Cleared', color: '#0a9f6b', values: months.map(m => sum(cs.filter(c => c.chequeDate.startsWith(m) && c.status === 'cleared'), 'amount')) },
        { name: 'Settled directly', color: '#0b8fa6', values: months.map(m => sum(cs.filter(c => c.chequeDate.startsWith(m) && c.status === 'settled'), 'amount')) },
        { name: 'Issued', color: '#1652f0', values: months.map(m => sum(cs.filter(c => c.chequeDate.startsWith(m) && c.status === 'approved'), 'amount')) },
        { name: 'Scheduled / pending', color: '#f5a524', values: months.map(m => sum(cs.filter(c => c.chequeDate.startsWith(m) && ['scheduled', 'pending_approval'].includes(c.status)), 'amount')) },
        { name: 'Bounced', color: '#e0383e', values: months.map(m => sum(cs.filter(c => c.chequeDate.startsWith(m) && c.status === 'bounced'), 'amount')) }] }) })}
      ${card({ title: 'Recent activity', icon: 'history', body: recent.length ? html`<div class="recent">${recent.map(c => html`<button class="rc" data-act="cheque-open" data-id="${c.id}"><span class="rc-ic">${icon('cheque', 15)}</span><div><b>${c.payeeName}</b><small>#${c.chequeNo} · ${timeAgo(c.updatedAt)}</small></div>${statusBadge(c.status)}<b class="rc-a">${money(c.amount)}</b></button>`)}</div>` : empty('Nothing yet', 'history') })}
    </div>`;
}

page({ id: 'dashboard', title: 'Home', navTitle: 'Overview', icon: 'dashboard', group: 'Main', order: 1, render, keywords: 'home overview dashboard' });
actions({
  'dash-days': v => { filters('dash').days = +v; emit('rerender'); },
  'dash-fc': v => { filters('dash').fc = +v; emit('rerender'); },
  'dash-month': ym => import('./reports.js').then(m => m.monthDrill(ym))
});
