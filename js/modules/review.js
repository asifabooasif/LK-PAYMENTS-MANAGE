/* ════════════════════════════════════════════════════════════════════
   REVIEW INBOX — every suspicious thing the Intelligence engine finds
   becomes a question. Your answer fixes the data, closes the question
   or excludes the record from reports. Answers sync to Firebase.
   ════════════════════════════════════════════════════════════════════ */
import { page, go, setParams } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, dateFmt, timeAgo, numberToWords, nowISO, esc } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, badge, empty, segmented, confirmDialog, statusBadge } from '../core/ui.js';
import { save, saveMany, rawBatch, remove } from '../core/db.js';
import { ring } from '../core/charts.js';
import * as I from '../core/intel.js';
import * as E from '../core/engine.js';

const f = () => filters('review', { tab: 'open', cat: 'all', sev: 'all', sel: null });

function list() {
  const F = f();
  const src = F.tab === 'open' ? I.openFindings() : [];
  return src.filter(x => (F.cat === 'all' || x.cat === F.cat) && (F.sev === 'all' || x.sev === F.sev));
}

function findingCard(x, on) {
  return html`<button class="rv-item sev-${x.sev} ${on ? 'on' : ''}" data-act="rv-pick" data-id="${x.key}">
    <span class="rv-sev">${icon(x.sev === 'critical' ? 'alert' : x.sev === 'high' ? 'flag' : x.sev === 'medium' ? 'info' : 'dot', 15)}</span>
    <span class="rv-t"><b>${x.title}</b><small>${I.CATS[x.cat]} · ${x.confidence}% sure${x.amount ? ' · ' + money(x.amount) : ''}</small></span>
  </button>`;
}

function refRow(r) {
  if (r.col === 'cheques') { const c = byId('cheques', r.id); return c ? html`<div class="rv-ref" data-act="cheque-open" data-id="${c.id}">${icon('cheque', 15)}<div><b>#${c.chequeNo || '—'} · ${c.payeeName}</b><small>${E.bankName(c.bankId)} · dated ${dateFmt(c.chequeDate)} · written ${dateFmt(c.writtenDate)}</small></div>${statusBadge(c.status)}<b>${money(c.amount)}</b></div>` : html`<div class="rv-ref muted">${r.label} (deleted)</div>`; }
  const ic = { bankTransactions: 'file', payees: 'user', banks: 'bank', chequeBooks: 'book' }[r.col] || 'dot';
  return html`<div class="rv-ref">${icon(ic, 15)}<div><b>${r.label}</b><small>${r.col}</small></div></div>`;
}

function detail(x) {
  if (!x) return html`<div class="rv-empty">${icon('shieldCheck', 44)}<h3>Nothing to answer</h3><p>The engine checked every cheque, leaf, hold and statement line.</p></div>`;
  const r = I.reviewOf(x);
  return html`<div class="rv-detail sev-${x.sev}">
    <div class="rv-top">${badge(I.SEV[x.sev].label, I.SEV[x.sev].tone)}${badge(I.CATS[x.cat], 'gray')}<span class="rv-conf"><i style="width:${x.confidence}%"></i></span><small>${x.confidence}% confidence</small></div>
    <h2>${x.title}</h2>
    <p class="rv-why">${x.detail}</p>
    ${r && r.sig !== x.sig ? html`<div class="note amber">${icon('rotate', 14)} You answered “${r.answer}” ${timeAgo(r.at)}, but the data has changed since — please confirm again.</div>` : ''}
    <h4 class="sec-t">${icon('list', 14)} Evidence</h4>
    <div class="rv-refs">${x.refs.map(refRow)}</div>
    <div class="rv-q">${icon('bot', 20)}<b>${x.question}</b></div>
    <div class="rv-answers">${x.answers.map(a => html`<button class="rv-a ${a.tone || ''}" data-act="rv-answer" data-id="${x.key}|${a.value}" ${raw(can('write') ? '' : 'disabled')}><span class="rv-a-ic">${icon(a.icon || 'dot', 17)}</span><span><b>${a.label}</b>${a.desc ? html`<small>${a.desc}</small>` : ''}</span></button>`)}</div>
    <label class="field" style="margin-top:12px"><span>Note (saved with your answer)</span><input id="rvNote" placeholder="Optional — why?"></label>
  </div>`;
}

function answeredView() {
  const rs = I.answeredReviews();
  const ex = rs.filter(r => r.answer === 'exclude');
  return html`
    ${ex.length ? card({ title: 'Excluded from reports', icon: 'eye', sub: `${ex.length} answers · ${arr(ex).reduce((a, r) => a + r.excludeIds.length, 0)} records`, pad: false, body: html`<div class="ap-list">${ex.map(r => html`<div class="ap-row"><div class="ap-main"><b>${r.title}</b><small>${r.excludeIds.map(id => { const c = byId('cheques', id); return c ? `#${c.chequeNo} ${money(c.amount)}` : id; }).join(' · ')} — ${r.by}, ${timeAgo(r.at)}${r.note ? ' — “' + r.note + '”' : ''}</small></div><div></div><div></div><div class="ap-acts">${can('write') ? btn('Include again', { act: 'rv-undo', id: r.id, size: 'sm', ic: 'rotate' }) : ''}</div></div>`)}</div>` }) : ''}
    ${card({ title: 'All answers', icon: 'history', pad: false, body: rs.length ? html`<div class="ap-list">${rs.map(r => html`<div class="ap-row"><div class="ap-date"><b>${dateFmt(r.at, 'short')}</b>${badge(r.answer, r.answer === 'exclude' ? 'violet' : r.answer === 'fraud' || r.answer === 'dispute' ? 'red' : r.answer === 'later' ? 'gray' : 'green')}</div><div class="ap-main"><b>${r.title}</b><small>${I.CATS[r.cat] || r.cat} · ${r.by}${r.note ? ' · “' + r.note + '”' : ''}</small></div><div></div><div class="ap-acts">${can('write') ? btn('Undo', { act: 'rv-undo', id: r.id, size: 'sm', tone: 'ghost', ic: 'rotate' }) : ''}</div></div>`)}</div>` : empty('No answers yet', 'history') })}`;
}

function render(params) {
  const F = f();
  if (params.key) { F.sel = params.key; F.tab = 'open'; setTimeout(() => setParams({ key: '' }), 10); }
  const open = I.openFindings();
  const items = list();
  const sel = items.find(x => x.key === F.sel) || items[0] || null;
  if (sel) F.sel = sel.key;
  const score = I.accuracyScore();
  const cnt = s => open.filter(x => x.sev === s).length;
  const exN = I.excludedIds().size;
  return html`
    ${pageHead({ title: 'Review inbox', icon: 'sparkles', sub: 'Intelligence asks — you decide. Answers control what reports include.', actions: html`${btn('Rescan', { act: 'rv-rescan', ic: 'refresh', tone: 'ghost' })}` })}
    ${I.learnedFindings().length ? html`<div class="ex-banner">${icon('sparkles', 16)}<span><b>${I.learnedFindings().length}</b> question${I.learnedFindings().length > 1 ? 's were' : ' was'} not asked — you answered “It’s correct” 3+ times for the same payee and rule. Undo any of those answers below to start asking again.</span></div>` : ''}
    <div class="rv-hero">
      <div class="rv-score">${ring(score, { size: 96, stroke: 9, color: score >= 85 ? '#0a9f6b' : score >= 60 ? '#e08a00' : '#e5383b', label: String(score) })}<span>Data accuracy</span></div>
      <div class="rv-stats">
        ${[['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']].map(([k, l]) => html`<button class="rv-stat sev-${k} ${F.sev === k ? 'on' : ''}" data-act="rv-sev" data-id="${F.sev === k ? 'all' : k}"><b>${cnt(k)}</b><span>${l}</span></button>`)}
        <button class="rv-stat ${F.tab === 'answered' ? 'on' : ''}" data-act="rv-tab" data-id="${F.tab === 'answered' ? 'open' : 'answered'}"><b>${arr(state.data.reviews).length}</b><span>Answered</span></button>
        <div class="rv-stat static"><b>${exN}</b><span>Excluded</span></div>
      </div>
    </div>
    <div class="toolbar">${segmented('t', [{ value: 'open', label: `Open questions · ${open.length}` }, { value: 'answered', label: 'Answered & excluded' }], F.tab, 'rv-tab')}
      ${F.tab === 'open' ? html`<div class="chip-row">${[['all', 'All'], ...Object.entries(I.CATS)].map(([k, l]) => { const n = k === 'all' ? open.length : open.filter(x => x.cat === k).length; return n || k === 'all' ? html`<button class="chip ${F.cat === k ? 'on' : ''}" data-act="rv-cat" data-id="${k}">${l} <em>${n}</em></button>` : ''; })}</div>` : ''}</div>
    ${F.tab === 'answered' ? answeredView() : html`
      <div class="rv-layout">
        <div class="rv-list">${items.length ? items.map(x => findingCard(x, sel && x.key === sel.key)) : html`<div class="muted small pad">No open questions in this filter.</div>`}</div>
        <div class="rv-pane">${detail(sel)}</div>
      </div>`}`;
}

/* ════════════ ANSWER EFFECTS ════════════ */
const cp = o => JSON.parse(JSON.stringify(o));
async function record(x, answer, note, extra) { await save('reviews', I.makeReview(x, answer, note, extra), { silent: true }); }
function nextAfter(key) {
  const items = list(); const i = items.findIndex(x => x.key === key);
  f().sel = (items[i + 1] || items[i - 1] || {}).key || null;
}
async function answer(p) {
  const [key, value] = p.split('|');
  const x = I.findings().find(y => y.key === key);
  if (!x) return toast('This question no longer applies', 'info');
  const note = document.getElementById('rvNote')?.value.trim() || '';
  const cheques = x.refs.filter(r => r.col === 'cheques').map(r => byId('cheques', r.id)).filter(Boolean);
  const c0 = cheques[cheques.length - 1] || cheques[0];
  const C = await import('./cheques.js');
  nextAfter(key);
  switch (value) {
    case 'valid': case 'exclude': case 'later': case 'fraud': case 'dispute':
      await record(x, value, note);
      if (value === 'fraud') toast('Flagged as possible fraud — call the bank and stop the cheque series', 'error', 7000);
      else toast({ valid: 'Marked correct', exclude: 'Excluded from reports', later: 'Snoozed for 3 days', dispute: 'Recorded as disputed with the bank' }[value], 'success');
      break;
    case 'fix': {
      await record(x, 'fix', note);
      const r = x.refs[0];
      if (r.col === 'cheques') C.openChequeForm(r.id);
      else if (r.col === 'payees') go('payees', { id: r.id });
      else if (r.col === 'banks') go('banks', { id: r.id });
      else if (r.col === 'chequeBooks') go('books', { id: r.id });
      else go('reconcile');
      break;
    }
    case 'cancel_b': await E.reject(c0, 'cancel', 'Duplicate payment (Intelligence review)'); await record(x, 'cancel_b', note); toast(`#${c0.chequeNo} cancelled`, 'success'); break;
    case 'leaf_spoiled': case 'leaf_void': case 'leaf_lost': {
      const st = value.replace('leaf_', ''); const b = cp(byId('chequeBooks', x.meta.bookId));
      x.meta.idx.forEach(i => { if (b.leaves[i] && b.leaves[i].status === 'available') { b.leaves[i].status = st; b.leaves[i].note = note || 'Marked from review'; } });
      await save('chequeBooks', b, { summary: `${x.meta.idx.length} leaves in book ${b.bookNo} marked ${st}` }); await record(x, value, note);
      toast(`Leaves marked ${st}`, st === 'lost' ? 'warn' : 'success'); break;
    }
    case 'regen_words': { const c = cp(c0); c.amountWords = numberToWords(c.amount); await save('cheques', c, { summary: `Amount words corrected on #${c.chequeNo}` }); toast('Words corrected', 'success'); break; }
    case 'mark_cleared': C.clearDialog(c0.id); break;
    case 'void_it': await E.bounceOrVoid(c0, 'void', 'credit_now', 'Expired — never presented (review)'); toast('Voided — book balance restored', 'success'); break;
    case 'hold_it': C.holdDialog(c0.id); break;
    case 'release': await E.releaseHold(c0, note || 'Released from review'); toast('Hold released', 'success'); break;
    case 'settle': C.settleDialog(c0.id); break;
    case 'returned': { const c = cp(c0); c.settlement.chequeReturned = true; c.settlement.returnedAt = nowISO(); await save('cheques', c, { summary: `Cheque #${c.chequeNo} returned after direct settlement` }); toast('Recorded — cheque returned', 'success'); break; }
    case 'stop': { await E.stopCheque(c0, 'Paid directly, cheque not returned' + (note ? ' — ' + note : '')); await record(x, 'stop', note); toast('Stop-payment noted — inform the bank', 'warn', 6000); break; }
    case 'recredit': await E.confirmRecredit(c0); toast('Re-credit confirmed', 'success'); break;
    case 'record_cheque': { const t = byId('bankTransactions', x.refs[0].id); C.openChequeForm(null, { bankId: t.bankId, amount: t.amount, date: t.date }); break; }
    case 'use_bank_amount': {
      const t = byId('bankTransactions', x.refs[1].id); const c = cp(c0);
      E.amend(c, 'amount', num(c.amount), t.amount); c.amount = t.amount; c.amountWords = numberToWords(t.amount);
      await save('cheques', c, { summary: `Amount of #${c.chequeNo} corrected to bank amount ${money(t.amount)}` }); await record(x, 'use_bank_amount', note);
      toast('Amount corrected', 'success'); break;
    }
    case 'merge': {
      const [a, b] = x.refs.map(r => byId('payees', r.id));
      if (!a || !b) break;
      if (!await confirmDialog({ title: `Merge “${b.name}” into “${a.name}”?`, message: 'All cheques move to one payee; the duplicate goes to Trash.', ok: 'Merge' })) return;
      const cs = arr(state.data.cheques).filter(c => c.payeeId === b.id);
      await saveMany(cs.map(c => ({ col: 'cheques', doc: Object.assign(cp(c), { payeeId: a.id, payeeName: a.name }), silent: true })));
      await remove('payees', b.id, { summary: `Merged ${b.name} into ${a.name}` }); toast(`Merged ${cs.length} cheques`, 'success'); break;
    }
    case 'rcv_received': go('receivables'); toast('Press “Received” on the payment', 'info', 4000); break;
    case 'rcv_cancel': { const r = byId('receivables', x.refs[0].id); if (r) await save('receivables', { ...r, status: 'cancelled' }, { summary: `Cancelled expected ${money(r.amount)} from ${r.customer}` }); await record(x, 'rcv_cancel', note); toast('Cancelled — removed from forecasts', 'success'); break; }
    case 'add_deposit': go('adjustments', { new: 1, bank: x.refs[0].id }); break;
    case 'go_hold': go('upcoming'); toast('Pick cheques clearing that week and use “Hold”', 'info', 5000); break;
    default: await record(x, value, note);
  }
  emit('rerender');
}

page({ id: 'review', title: 'Review inbox', navTitle: 'Review', icon: 'sparkles', group: 'Main', order: 4, render, keywords: 'suspicious wrong entries intelligence questions fraud duplicate',
  badge: () => { const n = I.openFindings().filter(x => x.sev === 'critical' || x.sev === 'high').length; return n ? { n, tone: 'red' } : null; } });
actions({
  'rv-pick': key => { f().sel = key; emit('rerender'); if (innerWidth < 860) setTimeout(() => document.querySelector('.rv-pane')?.scrollIntoView({ behavior: 'smooth' }), 50); },
  'rv-answer': p => answer(p),
  'rv-tab': v => { f().tab = v; emit('rerender'); },
  'rv-cat': v => { f().cat = v; emit('rerender'); },
  'rv-sev': v => { f().sev = v; f().tab = 'open'; emit('rerender'); },
  'rv-rescan': () => { emit('data', 'reviews'); toast(`${I.openFindings().length} open questions`, 'info'); },
  'rv-undo': async id => { await rawBatch([{ col: 'reviews', id, del: true }]); toast('Answer removed — question re-opened', 'success'); }
});
