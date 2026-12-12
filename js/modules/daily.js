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

const SECTIONS = [['showAllBanks', 'Show banks with nothing to pay'], ['showIn', 'Party cheques coming in'], ['showAlerts', 'Needs action'], ['showHolidays', 'Bank holiday note']];
function cfg() { return filters('daily', { range: 'next', date: E.nextBusinessDay(shiftDate(today(), 1)), from: today(), to: shiftDate(today(), 7), bank: 'all', countExpected: false, showAllBanks: false, showIn: true, showAlerts: false, showHolidays: true }); }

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
const code = b => String(b.bankName || b.name || '').replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'BANK';
const dShort = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

/* one cheque row (v17 "cheque payment update" style) */
function chqRow(o, d) {
  const x = o.x, od = o.kind === 'overdue', today = !od && o.clear === d.t;
  const tags = [];
  if (od) tags.push(html`<em class="cp-b od">⚠ OVERDUE: ${dShort(x.chequeDate)}</em>`);
  else if (today) tags.push(html`<em class="cp-b now">PAY TODAY</em>`);
  else tags.push(html`<em class="cp-b due">DUE: ${dateFmt(o.clear, 'dow')}</em>`);
  if (!od && x.chequeDate !== o.clear) tags.push(html`<em class="cp-b gry">dated ${dShort(x.chequeDate)}</em>`);
  if (x.status === 'pending_approval') tags.push(html`<em class="cp-b amb">NOT APPROVED</em>`);
  if (x.status === 'scheduled') tags.push(html`<em class="cp-b amb">NOT WRITTEN</em>`);
  if (E.isHeld(x)) tags.push(html`<em class="cp-b gry">hold ended</em>`);
  return html`<div class="cp-row ${od ? 'od' : ''}"><div><b>${x.payeeName || '—'}</b><span>Chq ${x.chequeNo || '—'} ${tags}</span></div><strong>${money(x.amount)}</strong></div>`;
}

function bankCard(c, d, r) {
  const list = [...r.overdue, ...r.before, ...r.due];
  const groups = new Map();
  list.forEach(o => { const k = String(o.x.payeeName || '—').trim().toUpperCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); });
  r.rec.forEach(o => { const k = String(o.name).trim().toUpperCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ rec: o }); });
  const req = addM(r.out);
  return html`<section class="cp-bank">
    <header><div class="cp-code">${code(r.b)}</div><div class="cp-bn"><b>${r.b.name}</b><span>Bal: ${money(r.bank)} · Req: ${money(req)}${r.inn ? html` · In: <i class="pos">${money(r.inn)}</i>` : ''}${r.floor ? ` · Min: ${money(r.floor)}` : ''}</span></div>
      ${r.need ? html`<div class="cp-pill red">DEPOSIT ${money(r.need)}${r.by && r.by !== d.t ? html`<small>before ${dateFmt(r.by, 'dow')}</small>` : html`<small>before today’s clearing</small>`}</div>` : html`<div class="cp-pill green">COVERED ✓<small>after: ${money(r.after)}</small></div>`}</header>
    ${groups.size ? html`<div class="cp-body">${[...groups.entries()].map(([name, items]) => html`
      <div class="cp-payee"><span><i></i>${name}</span><b>${money(sum(items, o => o.rec ? o.rec.amount : o.x.amount))}</b></div>
      ${items.map(o => o.rec ? html`<div class="cp-row"><div><b>${o.rec.name}</b><span>Recurring <em class="cp-b due">DUE: ${dateFmt(o.rec.d, 'dow')}</em><em class="cp-b amb">CHEQUE NOT WRITTEN</em></span></div><strong>${money(o.rec.amount)}</strong></div>` : chqRow(o, d))}`)}
      ${c.showIn && r.pin.length ? html`<div class="cp-payee in"><span><i></i>COMING IN</span><b>+${money(r.sP)}</b></div>${r.pin.map(o => html`<div class="cp-row in"><div><b>${o.name}</b><span>Party cheque deposited ${dShort(o.depositedOn)} · credits ${dateFmt(o.d, 'dow')}${o.ref ? ' · ' + o.ref : ''}</span></div><strong>+${money(o.amount)}</strong></div>`)}` : ''}
    </div>` : html`<div class="cp-empty">${r.need ? 'No cheques to pay — the balance is below the minimum' : 'No cheques to pay ✓'}</div>`}
  </section>`;
}

function reportCard(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe', T = d.T;
  const nAll = sum(d.rows, r => r.overdue.length + r.before.length + r.due.length + r.rec.length);
  const upAmt = addM(T.sB, T.sD, T.sR), upN = sum(d.rows, r => r.before.length + r.due.length + r.rec.length);
  const shown = d.rows.filter(r => c.showAllBanks || r.need || r.overdue.length || r.before.length || r.due.length || r.rec.length);
  return html`<div class="cp-sheet" id="waCard">
    <div class="cp-head"><div><h1>CHEQUE PAYMENT UPDATE</h1><p>Target: ${dateFmt(d.to, 'long')}${T.nO ? ' • Includes backlog' : ''}</p><span>${biz} · ${state.mode === 'demo' ? 'Demo data' : 'Live Data'} · ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div>
      <div class="cp-total"><small>TOTAL TO ARRANGE</small><b>${money(addM(T.sO, upAmt))}</b><span>${nAll} Total Cheque${nAll === 1 ? '' : 's'}</span></div></div>
    <div class="cp-kpis">
      <div class="red"><small>OVERDUE BACKLOG</small><b>${money(T.sO)}</b><span>${T.nO} cheque${T.nO === 1 ? '' : 's'} past date</span></div>
      <div class="blue"><small>UP TO ${dShort(d.to).toUpperCase()} ${d.to.slice(0, 4)}</small><b>${money(upAmt)}</b><span>${upN} upcoming cheque${upN === 1 ? '' : 's'}</span></div>
      <div class="${T.need ? 'orange' : 'green'}"><small>DEPOSIT NEEDED</small><b>${T.need ? money(T.need) : 'None ✓'}</b><span>${T.need ? 'To cover all pending' : 'All banks covered'}</span></div>
    </div>
    ${c.showHolidays && d.closedIn.length ? html`<div class="cp-note blue">🌕 Banks closed: ${d.closedIn.map(h => `${dateFmt(h.date, 'dow')} (${h.name})`).join(', ')} — cheques move to the next banking day.</div>` : ''}
    ${T.need && d.moves.length ? html`<div class="cp-note">💡 Or transfer: ${d.moves.map(m => `${money(m.amount)} ${m.from.name} → ${m.to.name}`).join('; ')}</div>` : ''}
    ${shown.map(r => bankCard(c, d, r))}
    ${!shown.length ? html`<div class="cp-bank"><div class="cp-empty">No cheques to pay up to ${dateFmt(d.to, 'dow')} ✓</div></div>` : ''}
    ${c.showAlerts && (d.approvals.length || d.holdsEnding.length || d.bounced.length || d.lateIn.length) ? html`<div class="cp-alerts"><b>NEEDS ACTION</b>
      ${d.approvals.length ? html`<div>⚠ ${d.approvals.length} cheque${d.approvals.length > 1 ? 's' : ''} waiting for approval — ${money(sum(d.approvals, 'amount'))}</div>` : ''}
      ${d.holdsEnding.map(x => html`<div>⏸ Hold on #${x.chequeNo} ${x.payeeName} ${E.holdUntil(x) < d.t ? 'ended' : 'ends'} ${dShort(E.holdUntil(x))}</div>`)}
      ${d.bounced.map(x => html`<div>🔴 #${x.chequeNo} bounced — ${money(x.amount)} not re-credited</div>`)}
      ${d.lateIn.map(r => html`<div>🟠 ${r.customer} late with ${money(r.amount)}</div>`)}</div>` : ''}
  </div>`;
}

/* WhatsApp text — same structure as the image */
export function caption(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe', T = d.T, L = [];
  const upAmt = addM(T.sB, T.sD, T.sR);
  L.push(`🏦 *CHEQUE PAYMENT UPDATE*`, `${biz} · Target: ${dateFmt(d.to, 'dow')}${T.nO ? ' (includes backlog)' : ''}`, '');
  L.push(`💰 *TOTAL TO ARRANGE: ${money(addM(T.sO, upAmt))}*`);
  if (T.sO) L.push(`🔴 Overdue backlog: ${money(T.sO)} (${T.nO})`);
  L.push(`🔵 Up to ${dShort(d.to)}: ${money(upAmt)}`);
  L.push(T.need ? `🟠 *DEPOSIT NEEDED: ${money(T.need)}*` : '🟢 No deposit needed', '');
  d.rows.filter(r => c.showAllBanks || r.need || r.overdue.length || r.before.length || r.due.length || r.rec.length).forEach(r => {
    L.push(`━━━ *${r.b.name.toUpperCase()}* ━━━`, `Bal: ${money(r.bank)} · Req: ${money(r.out)}${r.inn ? ` · In: ${money(r.inn)}` : ''}`);
    L.push(r.need ? `👉 *DEPOSIT ${money(r.need)}*${r.by && r.by !== d.t ? ' before ' + dateFmt(r.by, 'dow') : ''}` : '✅ Covered');
    const groups = new Map();
    [...r.overdue, ...r.before, ...r.due].forEach(o => { const k = String(o.x.payeeName || '—').trim().toUpperCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); });
    groups.forEach((items, name) => {
      L.push(`▪️ ${name} — ${money(sum(items, o => o.x.amount))}`);
      items.forEach(o => L.push(`   Chq ${o.x.chequeNo || '—'} · ${money(o.x.amount)} · ${o.kind === 'overdue' ? '⚠ overdue ' + dShort(o.x.chequeDate) : o.clear === d.t ? 'PAY TODAY' : 'due ' + dShort(o.clear)}${o.x.status === 'pending_approval' ? ' (not approved)' : ''}`));
    });
    r.rec.forEach(o => L.push(`▪️ ${o.name} — ${money(o.amount)} (recurring, due ${dShort(o.d)})`));
    if (c.showIn && r.pin.length) r.pin.forEach(o => L.push(`➕ ${o.name} +${money(o.amount)} (credits ${dShort(o.d)})`));
    L.push('');
  });
  if (T.need && d.moves.length) L.push('💡 Or transfer: ' + d.moves.map(m => `${money(m.amount)} ${m.from.name} → ${m.to.name}`).join('; '), '');
  L.push(`— ${new Date().toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' })}`);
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
