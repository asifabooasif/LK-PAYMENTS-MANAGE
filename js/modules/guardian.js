/* ════════════════════════════════════════════════════════════════════
   GUARDIAN — your always-on analyst. Scans every cheque, bank,
   adjustment and statement line for risks, explains them in plain
   words and links straight to the fix. Optional AI chat answers
   questions about your own numbers (Gemini / DeepSeek key).
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, emit, byId, on } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, diffDays, groupBy, shiftMonth, esc, lsRaw, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG } from '../config.js';
import { actions, card, btn, pageHead, toast, badge, kpi } from '../core/ui.js';
import { ring } from '../core/charts.js';
import * as E from '../core/engine.js';

const LV = { red: 3, amber: 2, blue: 1, green: 0 };

let _cache = null;
on('data', () => { _cache = null; }); on('settings', () => { _cache = null; });
export function resetInsights() { _cache = null; }
export function insights() {
  if (_cache) return _cache;
  _cache = computeInsights();
  return _cache;
}
function computeInsights() {
  const g = Object.assign({ staleFloatingDays: 10, lowLeaves: 5, duplicateWindowDays: 3, forecastDays: 30 }, state.settings?.guardian || {});
  const t = today(), out = [];
  const add = (level, ic, title, detail, act, actId, score) => out.push({ level, icon: ic, title, detail, act, actId, score: score ?? LV[level] });
  const cheques = arr(state.data.cheques);

  // 1. Shortfalls per bank
  E.banks().forEach(b => {
    const fc = E.forecast(b.id, g.forecastDays);
    if (fc.firstShort) add('red', 'trendDown', `${b.name} goes negative on ${dateFmt(fc.firstShort.date, 'dow')}`, `Projected ${money(fc.firstShort.balance)}. Lowest ${money(fc.lowest.balance)} on ${dateFmt(fc.lowest.date, 'short')}. Deposit or move a cheque date.`, 'go-forecast', b.id, 3.5);
    else if (fc.firstBelowMin) add('amber', 'alert', `${b.name} drops below its minimum on ${dateFmt(fc.firstBelowMin.date, 'dow')}`, `Projected ${money(fc.firstBelowMin.balance)} vs minimum ${money(fc.minBal)}.`, 'go-forecast', b.id);
    const bal = E.balances(b.id);
    if (bal.book < 0) add('red', 'book', `${b.name} book balance is negative`, `Book ${money(bal.book)} — issued cheques exceed the bank balance.`, 'bank-open', b.id, 3.2);
  });
  // 2. Overdue approvals
  const overdue = E.needsApproval().filter(c => c.chequeDate < t);
  if (overdue.length) add('red', 'alarm', `${overdue.length} overdue cheque${overdue.length > 1 ? 's' : ''} not approved`, `${money(sum(overdue, 'amount'))} — oldest dated ${dateFmt(overdue[0].chequeDate)}.`, 'go', 'approvals', 3.1);
  const dueToday = E.needsApproval().filter(c => c.chequeDate === t);
  if (dueToday.length) add('amber', 'alarm', `${dueToday.length} cheque${dueToday.length > 1 ? 's' : ''} due today`, `${money(sum(dueToday, 'amount'))} waiting for your approval.`, 'go', 'approvals', 2.6);
  // 3. Stale floating
  const stale = E.staleFloating(g.staleFloatingDays);
  if (stale.length) add('amber', 'clock', `${stale.length} issued cheque${stale.length > 1 ? 's' : ''} not cleared for ${g.staleFloatingDays}+ days`, `${money(sum(stale, 'amount'))}. Check your bank statement and mark them cleared — or follow up with the payee.`, 'go', 'approvals', 2.4);
  // 4. Re-credit pending
  const rec = cheques.filter(c => c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited);
  if (rec.length) add('amber', 'moneyIn', `${rec.length} bounced cheque${rec.length > 1 ? 's' : ''} waiting for bank re-credit`, `${money(sum(rec, 'amount'))} — confirm once it shows on the statement.`, 'go', 'approvals');
  // 5. Party cheques floating long
  const pf = arr(state.data.bankAdjustments).filter(a => a.status === 'floating' && diffDays(a.date, t) > 7);
  if (pf.length) add('amber', 'scroll', `${pf.length} party cheque${pf.length > 1 ? 's' : ''} deposited over a week ago, still floating`, `${money(sum(pf, a => Math.abs(E.signed(a))))} not yet in the bank balance.`, 'go', 'adjustments');
  // 6. Duplicates in open cheques
  const seen = new Set(); let dupN = 0, dupEx = null;
  cheques.filter(c => E.OPEN.includes(c.status)).forEach(c => { if (seen.has(c.id)) return; const d = E.possibleDuplicates(c, g.duplicateWindowDays).filter(x => E.OPEN.includes(x.status)); if (d.length) { dupN++; dupEx = dupEx || c; d.forEach(x => seen.add(x.id)); } });
  if (dupN) add('amber', 'copy', `${dupN} possible duplicate payment${dupN > 1 ? 's' : ''}`, `Same payee and amount within ${g.duplicateWindowDays} days — e.g. ${dupEx.payeeName}, ${money(dupEx.amount)}.`, 'cheque-open', dupEx.id);
  // 7. Leaves running low
  E.banks().forEach(b => {
    const books = E.booksForBank(b.id); const avail = sum(books, x => E.bookSummary(x).available);
    const upcoming = cheques.filter(c => c.bankId === b.id && c.status === 'draft').length;
    if (books.length && avail <= g.lowLeaves) add(avail ? 'amber' : 'red', 'book', `${b.name}: ${avail ? 'only ' + avail : 'no'} cheque leaves left`, `Order a new cheque book${upcoming ? ` — ${upcoming} drafts are waiting for numbers` : ''}.`, 'go', 'books', avail ? 2 : 2.9);
  });
  // 8. Open cheques without a number
  const noNo = cheques.filter(c => ['scheduled', 'pending_approval', 'approved'].includes(c.status) && !c.chequeNo);
  if (noNo.length) add('amber', 'hash', `${noNo.length} open cheque${noNo.length > 1 ? 's have' : ' has'} no cheque number`, 'Assign a leaf so it can be printed and matched to the statement.', 'cheque-open', noNo[0].id);
  // 9. Cheques landing on closed days (next 14)
  const closed = cheques.filter(c => E.OPEN.includes(c.status) && c.chequeDate >= t && c.chequeDate <= shiftDate(t, 14) && E.isBankClosed(c.chequeDate));
  if (closed.length) add('blue', 'calendar', `${closed.length} cheque${closed.length > 1 ? 's' : ''} dated on a bank holiday or weekend`, `They will clear on the next banking day — first one: ${closed[0].payeeName} → ${dateFmt(E.effectiveDate(closed[0]), 'dow')}.`, 'go', 'calendar');
  // 10. Tomorrow holiday
  const th = E.holidaysOn(shiftDate(t, 1));
  if (th.length) add('blue', 'calendarDays', `Banks closed tomorrow — ${th[0].name}`, 'Finish deposits and urgent clearances today.', 'go', 'calendar', 1.5);
  // 11. Heavy day ahead
  const byDay = {}; cheques.filter(c => E.OPEN.includes(c.status) && c.chequeDate >= t && c.chequeDate <= shiftDate(t, 30)).forEach(c => { const d = E.effectiveDate(c); byDay[d] = addM(byDay[d] || 0, num(c.amount)); });
  const vals = Object.values(byDay); const avg = vals.length ? sum(vals, x => x) / vals.length : 0;
  const heavy = Object.entries(byDay).filter(([, v]) => vals.length > 3 && v > avg * 2.5).sort((a, b) => b[1] - a[1])[0];
  if (heavy) add('blue', 'zap', `Heavy clearing day: ${dateFmt(heavy[0], 'dow')}`, `${money(heavy[1])} clears that day — ${(heavy[1] / avg).toFixed(1)}× your average.`, 'cal-day', heavy[0]);
  // 12. Payee spikes
  const m0 = t.slice(0, 7);
  const recentPaid = cheques.filter(c => !['cancelled', 'void', 'draft'].includes(c.status) && c.payeeId && c.chequeDate >= shiftMonth(m0 + '-01', -6));
  groupBy(recentPaid, 'payeeId').forEach((list, pid) => {
    const cur = sum(list.filter(c => c.chequeDate.startsWith(m0)), 'amount');
    const prev = sum(list.filter(c => !c.chequeDate.startsWith(m0) && c.chequeDate < m0), 'amount') / 6;
    if (prev > 0 && cur > prev * 2.5 && cur > 50000) add('blue', 'trendUp', `Unusual spend: ${byId('payees', pid)?.name || 'payee'}`, `${money(cur)} this month vs ${money(prev)} monthly average.`, 'payee-open', pid, 1.2);
  });
  // 13. Old drafts
  const drafts = cheques.filter(c => c.status === 'draft' && diffDays(String(c.createdAt).slice(0, 10), t) > 7);
  if (drafts.length) add('blue', 'edit', `${drafts.length} draft cheque${drafts.length > 1 ? 's' : ''} older than a week`, 'Schedule them or cancel them so forecasts stay accurate.', 'go', 'cheques');
  // 14. Unmatched statement lines
  const um = arr(state.data.bankTransactions).filter(x => x.matchState === 'unmatched');
  if (um.length) add('blue', 'link', `${um.length} bank statement line${um.length > 1 ? 's' : ''} not reconciled`, 'Match them to cheques or create adjustments.', 'go', 'reconcile');

  out.sort((a, b) => b.score - a.score);
  if (!out.length) out.push({ level: 'green', icon: 'shieldCheck', title: 'Everything looks healthy', detail: 'No shortfalls, overdue approvals or anomalies found.', score: 0 });
  return out;
}

export function guardianScan() {
  const list = insights();
  const n = list.filter(i => i.level === 'red' || i.level === 'amber').length;
  emit('guardian', n);
  return list;
}

export function healthScore(list = insights()) {
  const pen = sum(list, i => i.level === 'red' ? 18 : i.level === 'amber' ? 7 : i.level === 'blue' ? 1 : 0);
  return Math.max(0, Math.min(100, 100 - pen));
}

export function briefing() {
  const t = today(), tot = E.totals();
  const due = E.needsApproval();
  const tomorrowOut = sum(arr(state.data.cheques).filter(c => E.OPEN.includes(c.status) && E.effectiveDate(c) === E.nextBusinessDay(shiftDate(t, 1))), 'amount');
  const week = E.upcoming(7);
  const fc = E.forecast('all', 30);
  const lines = [
    `Bank balance across ${E.banks().length} accounts is ${money(tot.bank)}; book balance after issued cheques is ${money(tot.book)}.`,
    due.length ? `${due.length} cheques (${money(sum(due, 'amount'))}) are waiting for approval.` : 'No cheques are waiting for approval.',
    `${week.length} cheques worth ${money(sum(week, 'amount'))} are due in the next 7 days; ${money(tomorrowOut)} clears on the next banking day.`,
    fc.firstShort ? `Warning: projected balance turns negative on ${dateFmt(fc.firstShort.date, 'long')}.` : `Lowest projected balance in 30 days is ${money(fc.lowest.balance)} on ${dateFmt(fc.lowest.date, 'dow')}.`
  ];
  return lines;
}

/* ════════════ AI CHAT (optional) ════════════ */
function aiContext() {
  const t = today();
  const banks = E.banks().map(b => { const x = E.balances(b.id); return { name: b.name, bank: Math.round(x.bank), book: Math.round(x.book), floatingOut: Math.round(x.floatingOut), floatingIn: Math.round(x.floatingIn) }; });
  const upcoming = E.upcoming(45).slice(0, 120).map(c => ({ no: c.chequeNo, date: c.chequeDate, payee: c.payeeName, amount: num(c.amount), status: c.status, bank: E.bankName(c.bankId) }));
  const months = {};
  arr(state.data.cheques).filter(c => !['cancelled', 'void', 'draft'].includes(c.status) && c.chequeDate >= shiftMonth(t.slice(0, 7) + '-01', -11)).forEach(c => { const m = c.chequeDate.slice(0, 7); months[m] = addM(months[m] || 0, num(c.amount)); });
  const payees = [...E.recomputePayeeStats().entries()].map(([id, s]) => ({ payee: byId('payees', id)?.name, total: Math.round(s.total), cheques: s.count, last: s.lastDate })).sort((a, b) => b.total - a.total).slice(0, 40);
  const hol = arr(state.data.holidays).filter(h => h.date >= t && h.date <= shiftDate(t, 60)).map(h => `${h.date} ${h.name}`);
  return { today: t, currency: 'LKR', banks, upcoming, monthlyOutflow: months, topPayees: payees, upcomingHolidays: hol, risks: insights().map(i => i.title + ' — ' + i.detail), openReviewQuestions: (window.__LS_INTEL?.openFindings() || []).slice(0, 40).map(f => `${f.sev}: ${f.title} — ${f.detail}`) };
}
async function askAI(question, history) {
  const key = lsRaw(CONFIG.keys.aiKey, '');
  if (!key) throw new Error('Add an AI API key in Settings → AI first');
  const provider = lsRaw(CONFIG.keys.aiProvider, 'gemini');
  const model = lsRaw(CONFIG.keys.aiModel, provider === 'deepseek' ? 'deepseek-chat' : 'gemini-2.5-flash');
  const url = provider === 'deepseek' ? 'https://api.deepseek.com/chat/completions' : 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const sys = `You are Guardian, the finance assistant inside the Lanka Shoe cheque manager (Sri Lanka, LKR). Answer using ONLY this JSON snapshot of the user's data; if the answer isn't in it, say so. Be concise, use Rs. amounts with commas, and suggest a concrete next step when useful.\nDATA:\n${JSON.stringify(aiContext())}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, temperature: .2, messages: [{ role: 'system', content: sys }, ...history, { role: 'user', content: question }] }) });
  if (!res.ok) throw new Error(`AI error ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const j = await res.json();
  return j.choices?.[0]?.message?.content || '(no answer)';
}
const chat = [];
function mdLite(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n- /g, '\n• ').replace(/\n/g, '<br>'); }

function render() {
  const list = insights();
  const score = healthScore(list);
  const counts = { red: list.filter(i => i.level === 'red').length, amber: list.filter(i => i.level === 'amber').length, blue: list.filter(i => i.level === 'blue').length };
  const hasKey = !!lsRaw(CONFIG.keys.aiKey, '');
  return html`
    ${pageHead({ title: 'Insights & AI', icon: 'shieldCheck', sub: 'Cash-flow risks, daily briefing and an AI assistant for your own numbers', actions: btn('Rescan', { act: 'guardian-rescan', ic: 'refresh', tone: 'ghost' }) })}
    <div class="guard-hero">
      <div class="gh-score">${ring(score, { size: 120, stroke: 11, color: score >= 80 ? '#22c3a6' : score >= 55 ? '#ffb547' : '#f2557a', label: String(score) })}<span>Health score</span></div>
      <div class="gh-brief"><h3>${icon('sparkles', 18)} Today's briefing</h3><ul>${briefing().map(l => html`<li>${l}</li>`)}</ul>
        <div class="gh-counts">${badge(`${counts.red} critical`, 'red')}${badge(`${counts.amber} warnings`, 'amber')}${badge(`${counts.blue} notes`, 'blue')}</div></div>
    </div>
    <div class="grid-2-1">
      ${card({ title: 'Findings', icon: 'target', body: html`<div class="ins-list big">${list.map((i, k) => html`<div class="ins ${i.level}" style="--i:${k}" ${i.act ? raw(`data-act="${i.act}" data-id="${esc(i.actId || '')}"`) : ''}><span class="ins-ic">${icon(i.icon, 19)}</span><div><b>${i.title}</b><small>${i.detail}</small></div>${i.act ? icon('chevronRight', 16) : ''}</div>`)}</div>` })}
      ${card({ title: 'Ask Guardian', icon: 'bot', sub: hasKey ? 'AI · uses a snapshot of your data' : 'needs an AI key', body: html`
        <div class="chat" id="gChat">${chat.length ? chat.map(m => html`<div class="msg ${m.role}">${raw(m.role === 'assistant' ? mdLite(m.content) : esc(m.content))}</div>`) : html`<div class="chat-empty">${icon('bot', 30)}<p>Ask things like:</p>${['How much clears next week?', 'Which bank should I deposit into before Friday?', 'Who did I pay the most this year?', 'Is any cheque at risk of bouncing?'].map(q => html`<button class="chip" data-act="guardian-ask" data-id="${q}">${q}</button>`)}</div>`}</div>
        <div class="chat-in"><input id="gQ" placeholder="${hasKey ? 'Ask about your cheques, banks, payees…' : 'Add a key in Settings → AI to enable'}" ${raw(hasKey ? '' : 'disabled')}><button class="btn primary" data-act="guardian-send" ${raw(hasKey ? '' : 'disabled')}>${icon('send', 16)}</button></div>
        ${!hasKey ? html`<a class="linkbtn" href="#/settings?tab=ai">Set up AI →</a>` : ''}` })}
    </div>`;
}

async function send(q) {
  q = (q || document.getElementById('gQ')?.value || '').trim();
  if (!q) return;
  chat.push({ role: 'user', content: q });
  emit('rerender');
  const box = () => document.getElementById('gChat');
  setTimeout(() => { const b = box(); if (b) { b.insertAdjacentHTML('beforeend', '<div class="msg assistant typing"><i></i><i></i><i></i></div>'); b.scrollTop = b.scrollHeight; } }, 30);
  try { chat.push({ role: 'assistant', content: await askAI(q, chat.slice(-8, -1)) }); }
  catch (e) { chat.push({ role: 'assistant', content: '⚠ ' + e.message }); }
  emit('rerender');
  setTimeout(() => { const b = box(); if (b) b.scrollTop = b.scrollHeight; document.getElementById('gQ')?.focus(); }, 60);
}

page({ id: 'guardian', title: 'Insights & AI', navTitle: 'Insights', icon: 'shieldCheck', group: 'Main', order: 5, render, keywords: 'ai alerts risks insights assistant',
  badge: () => { const n = insights().filter(i => i.level === 'red').length; return n ? { n, tone: 'red' } : null; } });
actions({
  'guardian-rescan': () => { _cache = null; guardianScan(); emit('rerender'); toast('Scan complete', 'success'); },
  'guardian-ask': q => send(q),
  'guardian-send': () => send(),
  'go-forecast': id => import('../core/router.js').then(r => r.go('forecast', { bank: id }))
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'gQ') send(); });
