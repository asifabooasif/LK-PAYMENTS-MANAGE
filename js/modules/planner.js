/* ════════════════════════════════════════════════════════════════════
   PLANNER — safe payment dates, what-if moves/holds with a live
   before/after forecast, and suggested transfers between your banks.
   Every number comes from the same cent-exact forecast engine.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, uid } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, empty, badge, statusBadge, confirmDialog, segmented, kpi } from '../core/ui.js';
import { saveMany } from '../core/db.js';
import { go } from '../core/router.js';
import { makeBankAdjustment } from '../core/models.js';
import { areaChart } from '../core/charts.js';
import * as E from '../core/engine.js';

const F = () => filters('planner', { bank: 'all', days: 45, moves: {}, amt: '', from: today(), fbank: '' });

function finder() {
  const f = F();
  const amt = num(f.amt);
  const rows = amt > 0 ? E.banks().map(b => ({ b, best: E.bestDate(b.id, amt, f.from), aff: E.affordability(b.id, amt, f.from) })) : [];
  return card({ title: 'When can we safely pay?', icon: 'target', sub: 'checks every bank against all cheques, holds and expected money', body: html`
    <div class="toolbar"><div class="input-wrap has-prefix" style="max-width:220px"><em class="prefix">Rs.</em><input class="sel" style="padding-left:46px;width:100%" type="number" id="plAmt" placeholder="Amount" value="${f.amt}" data-input="pl-amt"></div>
      <label class="muted small">from</label><input type="date" class="sel" value="${f.from}" data-change="pl-from"></div>
    ${amt > 0 ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Bank</th><th>On ${dateFmt(f.from, 'short')}</th><th>Lowest after</th><th>Earliest safe date</th><th>Lightest day</th><th></th></tr></thead><tbody>
      ${rows.map(r => html`<tr><td><b>${r.b.name}</b></td><td>${r.aff.ok ? badge('affordable', 'green', 'check') : badge(r.aff.belowZero ? 'goes negative' : 'below minimum', 'red', 'alert')}</td><td class="num ${r.aff.ok ? '' : 'txt-red'}">${money(r.aff.lowest.balance)}</td><td>${r.best.date ? html`<b>${dateFmt(r.best.date, 'dow')}</b>` : html`<span class="txt-red">none in 90 days</span>`}</td><td>${r.best.lightest ? dateFmt(r.best.lightest.date, 'dow') : '—'}</td><td>${can('write') && r.best.date ? btn('Write cheque', { act: 'pl-write', id: `${r.b.id}|${r.best.date}`, size: 'xs', ic: 'plus' }) : ''}</td></tr>`)}
    </tbody></table></div>` : html`<p class="muted">Type an amount to see, for every bank, whether it can be paid on that date and the earliest safe date.</p>`}` });
}

function transfers() {
  const list = E.rebalance(F().days);
  return card({ title: 'Suggested transfers between our banks', icon: 'swap', sub: `next ${F().days} days`, body: list.length ? html`<div class="ap-list">${list.map((t, i) => html`<div class="ap-row"><div class="ap-date"><b>${dateFmt(t.by, 'short')}</b>${badge('by', 'gray')}</div>
      <div class="ap-main"><b>${t.from ? `${t.from.name} → ${t.to.name}` : `Deposit into ${t.to.name}`}</b><small>${t.reason}</small></div><div class="ap-amt"><b>${money(t.amount)}</b></div>
      <div class="ap-acts">${can('write') && t.from ? btn('Record transfer', { act: 'pl-transfer', id: `${t.from.id}|${t.to.id}|${t.amount}|${t.by}`, size: 'sm', ic: 'swap', tone: 'primary' }) : can('write') ? btn('Add deposit', { act: 'go-adj', id: t.to.id, size: 'sm', ic: 'plus' }) : ''}</div></div>`)}</div>` : html`<div class="all-clear sm">${icon('shieldCheck', 30)}<p>Every bank stays above its minimum — no transfers needed.</p></div>` });
}

function whatIf() {
  const f = F();
  const t = today(), end = shiftDate(t, f.days);
  const open = arr(state.data.cheques).filter(c => E.OPEN.includes(c.status) && (f.bank === 'all' || c.bankId === f.bank) && E.effectiveDate(c) <= end && E.effectiveDate(c) !== '9999-12-31').sort((a, b) => E.effectiveDate(a).localeCompare(E.effectiveDate(b)));
  const base = E.forecast(f.bank, f.days), sim = E.forecast(f.bank, f.days, { moves: f.moves });
  const changed = Object.keys(f.moves).filter(id => byId('cheques', id));
  return card({ title: 'What if we move or hold cheques?', icon: 'zap', sub: 'nothing is saved until you press Apply', actions: html`${changed.length ? btn('Reset', { act: 'pl-reset', size: 'sm', tone: 'ghost', ic: 'rotate' }) : ''}${changed.length && can('write') ? btn(`Apply ${changed.length} change${changed.length > 1 ? 's' : ''}`, { act: 'pl-apply', size: 'sm', tone: 'primary', ic: 'check' }) : ''}`, body: html`
    <div class="wi-sum"><div><small>Lowest now</small><b class="${base.lowest.balance < base.minBal ? 'txt-red' : ''}">${money(base.lowest.balance)}</b><span>${dateFmt(base.lowest.date, 'short')}</span></div>${icon('arrowRight', 18)}<div><small>Lowest with changes</small><b class="${sim.lowest.balance < sim.minBal ? 'txt-red' : 'txt-green'}">${money(sim.lowest.balance)}</b><span>${dateFmt(sim.lowest.date, 'short')}</span></div><div><small>Difference</small><b>${money(addM(sim.lowest.balance, -base.lowest.balance), { sign: true })}</b></div></div>
    ${areaChart({ labels: base.series.map(p => dateFmt(p.date, 'short')), series: [{ name: 'Now', color: '#98a2b3', values: base.series.map(p => p.balance), fill: false, dash: true }, { name: 'With changes', color: '#1652f0', values: sim.series.map(p => p.balance) }], height: 220, threshold: base.minBal || undefined, band: base.series.map(p => p.closed) })}
    ${open.length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Clears</th><th>Cheque</th><th>Status</th><th class="num">Amount</th><th>Move to</th><th>Hold</th></tr></thead><tbody>
      ${open.map(c => { const mv = f.moves[c.id]; return html`<tr class="${mv ? 'row-moved' : ''}"><td>${dateFmt(E.effectiveDate(c), 'dow')}</td><td><b>${c.payeeName}</b> <small class="mono muted">#${c.chequeNo}</small></td><td>${statusBadge(c.status)}</td><td class="num"><b>${money(c.amount)}</b></td>
        <td><input type="date" class="sel sm" value="${mv && mv !== 'hold' ? mv : ''}" min="${t}" data-change="pl-move" data-k="${c.id}"></td><td><input type="checkbox" ${raw(mv === 'hold' ? 'checked' : '')} data-change="pl-hold" data-k="${c.id}"></td></tr>`; })}</tbody></table></div>` : empty('No open cheques in this window', 'calendar')}` });
}

function render() {
  const f = F();
  const fc = E.forecast(f.bank, f.days);
  return html`
    ${pageHead({ title: 'Planner', icon: 'zap', sub: 'Plan payments so no bank goes short', actions: html`<select class="sel" data-change="pl-bank"><option value="all">All banks</option>${E.banks().map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select>${segmented('d', [{ value: 30, label: '30d' }, { value: 45, label: '45d' }, { value: 90, label: '90d' }], f.days, 'pl-days')}` })}
    <div class="kpi-grid">
      ${kpi({ label: 'Bank balance today', value: fc.start, icon: 'bank', tone: 'blue' })}
      ${kpi({ label: `Going out (${f.days}d)`, value: sum(fc.series, 'out'), icon: 'moneyOut', tone: 'red' })}
      ${kpi({ label: 'Coming in (incl. expected)', value: sum(fc.series, 'in'), icon: 'moneyIn', tone: 'green' })}
      ${kpi({ label: 'Lowest point', value: fc.lowest.balance, icon: 'trendDown', tone: fc.lowest.balance < fc.minBal ? 'red' : 'teal', sub: dateFmt(fc.lowest.date, 'dow') })}
    </div>
    <div class="grid-2">${finder()}${transfers()}</div>
    ${whatIf()}`;
}

page({ id: 'planner', title: 'Planner', icon: 'zap', group: 'Money', order: 25, render, keywords: 'what if safe date afford transfer plan' });
actions({
  'pl-bank': v => { F().bank = v; emit('rerender'); },
  'pl-days': v => { F().days = +v; emit('rerender'); },
  'pl-amt': v => { F().amt = v; emit('rerender'); },
  'pl-from': v => { F().from = v || today(); emit('rerender'); },
  'pl-move': (v, el) => { const m = F().moves; if (v) m[el.dataset.k] = v; else delete m[el.dataset.k]; emit('rerender'); },
  'pl-hold': (v, el) => { const m = F().moves; if (el.checked) m[el.dataset.k] = 'hold'; else delete m[el.dataset.k]; emit('rerender'); },
  'go-adj': id => go('adjustments', { new: 1, bank: id }),
  'pl-reset': () => { F().moves = {}; emit('rerender'); },
  'pl-write': p => { const [b, d] = p.split('|'); import('./cheques.js').then(m => m.openChequeForm(null, { bankId: b, date: d, amount: num(F().amt) })); },
  'pl-apply': async () => {
    const m = F().moves, ids = Object.keys(m).filter(id => byId('cheques', id));
    if (!await confirmDialog({ title: `Apply ${ids.length} change${ids.length > 1 ? 's' : ''}?`, message: 'Issued cheques get a HOLD until the new date (tell the payee). Cheques not yet issued get their date changed.', ok: 'Apply', icon: 'check' })) return;
    const items = [];
    ids.forEach(id => {
      const c = JSON.parse(JSON.stringify(byId('cheques', id))), v = m[id];
      if (v === 'hold' || c.status === 'approved') {
        c.hold = { active: true, until: v === 'hold' ? '' : v, reason: 'Planned in Planner', at: new Date().toISOString(), by: state.user.email };
        (c.holdHistory ||= []).push({ at: new Date().toISOString(), by: state.user.email, action: 'hold', until: v === 'hold' ? '' : v, reason: 'Planner' });
        items.push({ col: 'cheques', doc: c, action: 'hold', summary: `Planner: hold #${c.chequeNo} ${v === 'hold' ? 'until further notice' : 'until ' + v}` });
      } else {
        E.amend(c, 'chequeDate', c.chequeDate, v); c.chequeDate = v; if (c.status === 'pending_approval' && v > today()) c.status = 'scheduled';
        items.push({ col: 'cheques', doc: c, summary: `Planner: moved #${c.chequeNo} to ${v}` });
      }
    });
    await saveMany(items); F().moves = {}; toast('Plan applied', 'success');
  },
  'pl-transfer': async p => {
    const [from, to, amt, by] = p.split('|');
    if (!await confirmDialog({ title: `Record transfer of ${money(amt)}?`, message: `${E.bankName(from)} → ${E.bankName(to)} on ${dateFmt(by)}. Only do this after the money has actually moved (or record it on the day).`, ok: 'Record', icon: 'swap' })) return;
    const g = uid(), ref = 'TRF-' + by.replace(/-/g, '');
    const o = makeBankAdjustment({ bankId: from, date: by, type: 'transfer_out', direction: 'debit', amount: num(amt), reason: 'Planned transfer', reference: ref, transferGroupId: g }); o.customName = 'Transfer to ' + E.bankName(to);
    const i = makeBankAdjustment({ bankId: to, date: by, type: 'transfer_in', direction: 'credit', amount: num(amt), reason: 'Planned transfer', reference: ref, transferGroupId: g }); i.customName = 'Transfer from ' + E.bankName(from);
    await saveMany([{ col: 'bankAdjustments', doc: o, summary: `Transfer ${money(amt)} ${E.bankName(from)} → ${E.bankName(to)}` }, { col: 'bankAdjustments', doc: i, silent: true }]); toast('Transfer recorded', 'success');
  }
});
