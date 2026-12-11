/* ════════════════════════════════════════════════════════════════════
   SUPPLIER STATEMENT CHECK — paste/upload what a supplier says they
   received from us, compare line-by-line with our cheques for them.
   Plus a reliability score for every payee (holds asked, late banking,
   bounces, settled directly).
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, addM, today, shiftDate, dateFmt, diffDays, toCSV, download } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, empty, badge, statusBadge, kpi, tabs } from '../core/ui.js';
import * as E from '../core/engine.js';

const F = () => filters('payee-match', { payee: '', text: '', from: shiftDate(today(), -90), to: today(), tab: 'match', result: null });

/* ── parsing: one line = one payment; finds date, cheque no (5–8 digits) and amount ── */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDate(s) {
  let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/\b(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-,]*(20\d{2})\b/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
export function parseStatement(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const L = line.trim(); if (!L) return;
    const date = parseDate(L);
    let rest = L.replace(/\b20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d{2}\b|\b\d{1,2}[\s-][A-Za-z]{3}[a-z]*[\s-,]*20\d{2}\b/g, ' ');
    const amts = [...rest.matchAll(/(?:Rs\.?\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{1,2})/gi)].map(m => ({ raw: m[0], v: Number(m[1].replace(/,/g, '')) }));
    const nos = [...rest.matchAll(/(?<![\d.,])(\d{5,8})(?![\d.,])/g)].map(m => m[1]);
    let amount = amts.length ? amts.reduce((a, b) => b.v > a.v ? b : a).v : null;
    let chequeNo = nos[0] || null;
    if (amount === null) { const plain = [...rest.matchAll(/(?<![\d.,])(\d{3,9})(?![\d.,])/g)].map(m => m[1]).filter(n => n !== chequeNo); if (plain.length) amount = Number(plain[plain.length - 1]); }
    if (!amount && !chequeNo) return;
    out.push({ line: i + 1, text: L, date, chequeNo, amount: amount ? Math.round(amount * 100) / 100 : null });
  });
  return out;
}
const normNo = n => String(n || '').replace(/\D/g, '').replace(/^0+/, '');

/* ── matching ── */
export function matchStatement(payeeId, lines, from, to) {
  const p = byId('payees', payeeId);
  const pname = String(p?.name || '').trim().toLowerCase();
  const ours = arr(state.data.cheques).filter(c => (c.payeeId === payeeId || String(c.payeeName).trim().toLowerCase() === pname) && !['draft', 'cancelled', 'void'].includes(c.status) && c.chequeDate >= shiftDate(from, -15) && c.chequeDate <= shiftDate(to, 15));
  const used = new Set(), rows = [];
  lines.forEach(l => {
    let c = l.chequeNo ? ours.find(x => !used.has(x.id) && normNo(x.chequeNo) === normNo(l.chequeNo)) : null;
    let how = 'number';
    if (!c && l.amount) { c = ours.filter(x => !used.has(x.id) && num(x.amount) === l.amount).sort((a, b) => Math.abs(diffDays(a.chequeDate, l.date || a.chequeDate)) - Math.abs(diffDays(b.chequeDate, l.date || b.chequeDate)))[0]; how = 'amount'; if (c && l.date && Math.abs(diffDays(c.chequeDate, l.date)) > 45) c = null; }
    if (c) used.add(c.id);
    const diff = c && l.amount !== null ? addM(l.amount, -num(c.amount)) : 0;
    const dupe = l.chequeNo && lines.filter(o => o !== l && normNo(o.chequeNo) === normNo(l.chequeNo)).length > 0;
    rows.push({ l, c, how, kind: !c ? 'theirs_only' : diff !== 0 ? 'amount_diff' : dupe ? 'double' : 'ok', diff });
  });
  const inRange = c => c.chequeDate >= from && c.chequeDate <= to;
  const oursOnly = ours.filter(c => !used.has(c.id) && inRange(c));
  const theirTotal = sum(lines.filter(l => l.amount), 'amount');
  const ourTotal = sum(ours.filter(c => inRange(c) && !['bounced', 'stopped'].includes(c.status)), 'amount');
  return { rows, oursOnly, theirTotal, ourTotal, gap: addM(theirTotal, -ourTotal) };
}

/* ── payee reliability ── */
export function reliability(payeeId) {
  const cs = arr(state.data.cheques).filter(c => c.payeeId === payeeId && !['draft', 'cancelled'].includes(c.status));
  if (cs.length < 3) return null;
  const holds = cs.filter(c => arr(c.holdHistory).length || c.hold?.active).length;
  const late = cs.filter(c => c.status === 'cleared' && c.clearedAt).map(c => Math.max(0, diffDays(c.chequeDate, String(c.clearedAt).slice(0, 10))));
  const avgLate = late.length ? Math.round(late.reduce((a, b) => a + b, 0) / late.length) : 0;
  const bounced = cs.filter(c => c.status === 'bounced').length;
  const stopped = cs.filter(c => c.status === 'stopped').length;
  const settled = cs.filter(c => c.status === 'settled').length;
  let score = 100 - Math.round(holds / cs.length * 40) - Math.min(30, Math.max(0, avgLate - 3) * 2) - bounced * 10 - stopped * 8 - Math.round(settled / cs.length * 10);
  score = Math.max(0, Math.min(100, score));
  return { score, count: cs.length, holds, avgLate, bounced, stopped, settled };
}

function resultView(res) {
  const cnt = k => res.rows.filter(r => r.kind === k).length;
  const kindBadge = { ok: badge('matches', 'green', 'check'), amount_diff: badge('amount differs', 'red', 'alert'), theirs_only: badge('not in our books', 'red', 'xCircle'), double: badge('listed twice', 'amber', 'copy') };
  return html`
    <div class="kpi-grid">
      ${kpi({ label: 'Supplier says received', value: res.theirTotal, icon: 'file', tone: 'blue' })}
      ${kpi({ label: 'We issued (same period)', value: res.ourTotal, icon: 'cheque', tone: 'violet' })}
      ${kpi({ label: 'Difference', value: res.gap, icon: res.gap ? 'alert' : 'check', tone: res.gap ? 'red' : 'green', sub: res.gap > 0 ? 'they show more than we paid' : res.gap < 0 ? 'we paid more than they show' : 'agrees exactly' })}
      ${kpi({ label: 'Lines matched', value: `${cnt('ok')}/${res.rows.length}`, isMoney: false, icon: 'list', tone: 'teal' })}
    </div>
    ${card({ title: 'Their lines vs our cheques', pad: false, actions: btn('Export', { act: 'pm-export', size: 'sm', ic: 'download', tone: 'ghost' }), body: html`<div class="table-wrap"><table class="dt"><thead><tr><th>Their line</th><th>Date</th><th>Chq no.</th><th class="num">Their amount</th><th>Our cheque</th><th class="num">Our amount</th><th>Result</th></tr></thead><tbody>
      ${res.rows.map(r => html`<tr class="${r.kind === 'ok' ? '' : 'row-warn'}"><td class="small muted">${r.l.line}: ${r.l.text.slice(0, 50)}</td><td>${r.l.date ? dateFmt(r.l.date, 'short') : '—'}</td><td class="mono">${r.l.chequeNo || '—'}</td><td class="num"><b>${r.l.amount !== null ? money(r.l.amount) : '—'}</b></td>
        <td>${r.c ? html`<a href="#/cheques?open=${r.c.id}" class="mono">#${r.c.chequeNo || '—'}</a> ${statusBadge(r.c.status)} <small class="muted">${r.how === 'amount' ? 'matched by amount' : ''}</small>` : '—'}</td><td class="num">${r.c ? money(r.c.amount) : '—'}</td><td>${kindBadge[r.kind]}${r.diff ? html` <b class="txt-red">${money(r.diff, { sign: true })}</b>` : ''}</td></tr>`)}
    </tbody></table></div>` })}
    ${card({ title: `Our cheques missing from their statement (${res.oursOnly.length})`, icon: 'alert', sub: 'they may not have received / banked these — or they forgot them', body: res.oursOnly.length ? html`<div class="table-wrap"><table class="dt"><tbody>${res.oursOnly.map(c => html`<tr><td>${dateFmt(c.chequeDate)}</td><td class="mono">#${c.chequeNo || '—'}</td><td>${statusBadge(c.status)}</td><td class="num"><b>${money(c.amount)}</b></td><td>${c.status === 'cleared' ? html`<span class="txt-red">Cleared from our bank — ask them to check</span>` : c.handedOverAt ? 'Handed over ' + dateFmt(String(c.handedOverAt).slice(0, 10), 'short') : 'Not banked yet'}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">Every cheque we wrote in this period appears on their statement.</p>` })}`;
}

function render() {
  const f = F();
  const payees = arr(state.data.payees).filter(p => !p.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const rel = payees.map(p => ({ p, r: reliability(p.id) })).filter(x => x.r).sort((a, b) => a.r.score - b.r.score);
  return html`
    ${pageHead({ title: 'Supplier statement check', icon: 'list', sub: 'Does the supplier’s account agree with our cheques?' })}
    ${tabs([{ value: 'match', label: 'Check a statement' }, { value: 'score', label: 'Payee reliability' }], f.tab, 'pm-tab')}
    <div style="height:14px"></div>
    ${f.tab === 'score' ? card({ title: 'Payee reliability', icon: 'shieldCheck', sub: 'lower = more trouble: holds asked, late banking, bounces, stops', body: rel.length ? html`<div class="table-wrap"><table class="dt"><thead><tr><th>Payee</th><th>Score</th><th class="num">Cheques</th><th class="num">Holds asked</th><th class="num">Avg days to bank</th><th class="num">Bounced</th><th class="num">Stopped</th><th class="num">Settled direct</th></tr></thead><tbody>
      ${rel.map(({ p, r }) => html`<tr><td><a href="#/payees?open=${p.id}"><b>${p.name}</b></a></td><td>${badge(String(r.score), r.score >= 80 ? 'green' : r.score >= 60 ? 'amber' : 'red')}</td><td class="num">${r.count}</td><td class="num">${r.holds}</td><td class="num">${r.avgLate}</td><td class="num">${r.bounced}</td><td class="num">${r.stopped}</td><td class="num">${r.settled}</td></tr>`)}</tbody></table></div>` : empty('Needs at least 3 cheques per payee', 'users') }) : html`
    ${card({ title: '1 · Paste the supplier’s statement', icon: 'file', body: html`
      <div class="grid-2"><label class="field"><span>Supplier</span><select class="sel" data-change="pm-payee"><option value="">Choose…</option>${payees.map(p => html`<option value="${p.id}" ${raw(f.payee === p.id ? 'selected' : '')}>${p.name}</option>`)}</select></label>
      <div class="grid-2"><label class="field"><span>From</span><input type="date" class="sel" value="${f.from}" data-change="pm-from"></label><label class="field"><span>To</span><input type="date" class="sel" value="${f.to}" data-change="pm-to"></label></div></div>
      <label class="field"><span>Statement lines — one payment per line (date, cheque no., amount in any order). CSV or copy from Excel/WhatsApp works.</span><textarea class="sel" id="pmText" rows="7" placeholder="2026-11-03  Chq 100245  125,000.00\n05/11/2026, 100246, 48500">${f.text}</textarea></label>
      <div class="ph-actions"><label class="btn ghost">${icon('upload', 16)}<span>Load CSV / text file</span><input type="file" accept=".csv,.txt" hidden data-change="pm-file"></label>${btn('Compare', { act: 'pm-run', tone: 'primary', ic: 'zap' })}</div>` })}
    ${f.result ? resultView(f.result) : ''}`}`;
}

page({ id: 'payee-match', title: 'Supplier check', icon: 'list', group: 'Cheques', order: 19, render, keywords: 'supplier statement ledger compare match reliability' });
actions({
  'pm-tab': v => { F().tab = v; emit('rerender'); },
  'pm-payee': v => { F().payee = v; F().result = null; emit('rerender'); },
  'pm-from': v => { F().from = v; }, 'pm-to': v => { F().to = v; },
  'pm-file': (v, el) => { const file = el.files[0]; if (!file) return; file.text().then(t => { F().text = t; document.getElementById('pmText').value = t; toast(`Loaded ${file.name}`, 'success'); }); },
  'pm-run': () => {
    const f = F(); f.text = document.getElementById('pmText').value;
    if (!f.payee) return toast('Choose the supplier', 'error');
    const lines = parseStatement(f.text);
    if (!lines.length) return toast('No payment lines found — each line needs an amount or cheque number', 'error');
    f.result = matchStatement(f.payee, lines, f.from, f.to); emit('rerender');
  },
  'pm-export': () => { const r = F().result; if (!r) return; download(`supplier-check-${byId('payees', F().payee)?.name || ''}.csv`, toCSV(['Line', 'Their date', 'Their chq', 'Their amount', 'Our chq', 'Our amount', 'Result', 'Difference'], [...r.rows.map(x => [x.l.line, x.l.date || '', x.l.chequeNo || '', x.l.amount ?? '', x.c?.chequeNo || '', x.c ? num(x.c.amount) : '', x.kind, x.diff]), ...r.oursOnly.map(c => ['', '', '', '', c.chequeNo, num(c.amount), 'ours_only', ''])])); }
});
