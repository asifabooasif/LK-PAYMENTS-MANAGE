/* ════════════════════════════════════════════════════════════════════
   INTELLIGENCE ENGINE — scans every cheque, leaf, hold, settlement,
   bank statement line and payee for wrong entries and suspicious
   patterns. Each finding becomes a QUESTION. Your answer is stored
   (lk_reviews) and decides what reports include. If the underlying
   data changes later, the question re-opens automatically.
   ════════════════════════════════════════════════════════════════════ */
import { state, byId, on, me } from './store.js';
import { arr, num, sum, today, shiftDate, diffDays, dateFmt, money, numberToWords, nowISO, groupBy } from './utils.js';
import * as E from './engine.js';

export const SEV = { critical: { label: 'Critical', rank: 4, tone: 'red' }, high: { label: 'High', rank: 3, tone: 'amber' }, medium: { label: 'Medium', rank: 2, tone: 'blue' }, low: { label: 'Low', rank: 1, tone: 'gray' } };
export const CATS = { duplicate: 'Duplicates', number: 'Cheque numbers', date: 'Dates', amount: 'Amounts', status: 'Status & entries', hold: 'Holds & hand-over', statement: 'Bank statement', payee: 'Payees', cash: 'Cash-flow' };

const cfg = () => Object.assign({ duplicateWindowDays: 3, staleFloatingDays: 10, holdLongDays: 45, handedLongDays: 30, chequeValidityDays: 180, outlierFactor: 3 }, state.settings?.guardian || {});
const live = c => !['cancelled', 'void'].includes(c.status);
const issued = c => ['approved', 'cleared', 'bounced', 'stopped', 'settled'].includes(c.status);
const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/\b(pvt|ltd|limited|private|co|company|the|stores?|traders?|enterprises?)\b/g, '').replace(/[^a-z0-9]/g, '');
const sigOf = (...v) => JSON.stringify(v);
const cref = c => ({ col: 'cheques', id: c.id, label: `#${c.chequeNo || '—'} · ${c.payeeName} · ${money(c.amount)} · ${dateFmt(c.chequeDate)}` });
function lev(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const median = xs => { const s = xs.slice().sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const chqNoIn = (no, text) => no && new RegExp('(^|\\D)0*' + String(+no || no) + '(\\D|$)').test(text);

/* Standard answers appended to every question */
const STD = [
  { value: 'valid', label: 'It’s correct', desc: 'Close this question. Re-asked only if the data changes.', icon: 'check', tone: 'green' },
  { value: 'exclude', label: 'Exclude from reports', desc: 'Keep the record, but leave it out of reports and totals.', icon: 'eye' },
  { value: 'fix', label: 'I’ll fix it', desc: 'Open the record now. The question stays until it’s resolved.', icon: 'edit' },
  { value: 'later', label: 'Ask me later', desc: 'Snooze for 3 days.', icon: 'clock' }
];

/* ════════════ RULES ════════════ */
function scan() {
  const C = cfg(), t = today(), out = [];
  const cheques = arr(state.data.cheques);
  const add = f => { f.key = f.rule + '__' + f.refs.map(r => r.id).sort().join('_'); f.answers = [...(f.answers || []), ...STD.filter(a => !(f.noStd || []).includes(a.value))]; out.push(f); };

  /* 1. Duplicate payments — same payee + same amount within window */
  const byPA = groupBy(cheques.filter(live), c => (c.payeeId || norm(c.payeeName)) + '|' + num(c.amount).toFixed(2));
  byPA.forEach(list => {
    if (list.length < 2) return;
    list.sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], d = Math.abs(diffDays(a.chequeDate, b.chequeDate));
      if (d > C.duplicateWindowDays) continue;
      add({ rule: 'dup_payment', cat: 'duplicate', sev: E.OPEN.includes(b.status) || E.OPEN.includes(a.status) ? 'high' : 'medium', confidence: d === 0 ? 92 : 78,
        title: `Possible double payment to ${b.payeeName}`, detail: `Two cheques of ${money(b.amount)} ${d === 0 ? 'on the same day' : d + ' day(s) apart'}: #${a.chequeNo || '—'} (${a.status}) and #${b.chequeNo || '—'} (${b.status}).`,
        question: 'Are these two separate payments?', refs: [cref(a), cref(b)], sig: sigOf(a.amount, b.amount, a.chequeDate, b.chequeDate, a.status, b.status), primary: [b.id], amount: num(b.amount),
        answers: E.OPEN.includes(b.status) ? [{ value: 'cancel_b', label: `Cancel #${b.chequeNo || 'second'}`, desc: 'The later one is the duplicate — cancel it and release its leaf.', icon: 'x', tone: 'danger' }] : [] });
    }
  });

  /* 2. Same cheque number used twice in one bank */
  groupBy(cheques.filter(c => live(c) && c.chequeNo), c => c.bankId + '|' + String(+c.chequeNo || c.chequeNo)).forEach(list => {
    if (list.length < 2) return;
    add({ rule: 'dup_chequeno', cat: 'number', sev: 'critical', confidence: 99, title: `Cheque #${list[0].chequeNo} used ${list.length} times`, detail: `${E.bankName(list[0].bankId)}: ${list.map(c => `${c.payeeName} ${money(c.amount)}`).join(' · ')}. A leaf can only be written once.`,
      question: 'Which entry is wrong?', refs: list.map(cref), sig: sigOf(list.map(c => [c.id, c.chequeNo, c.status])), primary: list.slice(1).map(c => c.id), amount: sum(list.slice(1), 'amount'), noStd: ['valid'] });
  });

  /* 3. Skipped leaves — earlier leaves still "available" while later ones are used */
  arr(state.data.chequeBooks).filter(b => b.active !== false).forEach(b => {
    const L = arr(b.leaves); let lastUsed = -1;
    L.forEach((l, i) => { if (l.status !== 'available') lastUsed = i; });
    if (lastUsed < 0) return;
    const skipped = L.slice(0, lastUsed).map((l, i) => ({ l, i })).filter(x => x.l.status === 'available');
    if (!skipped.length) return;
    const lastC = L[lastUsed].chequeId && byId('cheques', L[lastUsed].chequeId);
    if (lastC && diffDays(String(lastC.createdAt || lastC.writtenDate).slice(0, 10), t) < 7) return; // give a week to fill in
    add({ rule: 'leaf_skipped', cat: 'number', sev: skipped.length > 2 ? 'high' : 'medium', confidence: 85, title: `${skipped.length} skipped leaf${skipped.length > 1 ? 'ves' : ''} in book ${b.bookNo} (${E.bankName(b.bankId)})`,
      detail: `Leaves ${skipped.slice(0, 8).map(x => x.l.serial).join(', ')}${skipped.length > 8 ? '…' : ''} are unused but later leaves were written. Missing leaves are a fraud risk.`,
      question: 'What happened to these leaves?', refs: [{ col: 'chequeBooks', id: b.id, label: `Book ${b.bookNo} · ${b.serialStart}–${b.serialEnd}` }], sig: sigOf(skipped.map(x => x.l.serial), lastUsed), meta: { bookId: b.id, idx: skipped.map(x => x.i) },
      answers: [{ value: 'leaf_spoiled', label: 'Spoiled / damaged', desc: 'Mark them spoiled.', icon: 'x' }, { value: 'leaf_void', label: 'Cancelled (void)', desc: 'Mark them void.', icon: 'ban' }, { value: 'leaf_lost', label: 'Lost — investigate', desc: 'Mark lost. Consider a stop-payment at the bank.', icon: 'alert', tone: 'danger' }], noStd: ['exclude'] });
  });

  cheques.forEach(c => {
    if (!live(c)) return;
    const cl = c.clearedAt ? String(c.clearedAt).slice(0, 10) : null;
    /* 4. Cleared before its cheque date (post-dated cheque can't be paid early) */
    if (c.status === 'cleared' && cl && cl < c.chequeDate && diffDays(cl, c.chequeDate) > 1)
      add({ rule: 'cleared_early', cat: 'date', sev: 'high', confidence: 88, title: `#${c.chequeNo} cleared ${diffDays(cl, c.chequeDate)} days before its date`, detail: `Dated ${dateFmt(c.chequeDate)} but marked cleared on ${dateFmt(cl)}. Either the cheque date or the clear date is wrong.`, question: 'Which date is wrong?', refs: [cref(c)], sig: sigOf(c.chequeDate, cl), primary: [c.id], amount: num(c.amount) });
    /* 5. Cleared in the future */
    if (cl && cl > t) add({ rule: 'cleared_future', cat: 'date', sev: 'high', confidence: 97, title: `#${c.chequeNo} marked cleared on a future date`, detail: `Clear date ${dateFmt(cl)} is after today.`, question: 'Fix the clear date?', refs: [cref(c)], sig: sigOf(cl), primary: [c.id], amount: num(c.amount), noStd: ['valid'] });
    /* 6. Date far in the future (year typo) */
    if (diffDays(t, c.chequeDate) > 180 && E.OPEN.concat('draft').includes(c.status))
      add({ rule: 'date_far', cat: 'date', sev: 'medium', confidence: 70, title: `#${c.chequeNo || '—'} dated ${dateFmt(c.chequeDate)}`, detail: `That is ${Math.round(diffDays(t, c.chequeDate) / 30)} months away — often a year typo (e.g. 2027 instead of 2026).`, question: 'Is this date right?', refs: [cref(c)], sig: sigOf(c.chequeDate), primary: [c.id], amount: num(c.amount) });
    /* 7. Back-dated: cheque date much earlier than written date */
    if (c.writtenDate && diffDays(c.chequeDate, c.writtenDate) > 30 && c.status !== 'cleared')
      add({ rule: 'backdated', cat: 'date', sev: 'medium', confidence: 65, title: `#${c.chequeNo} is back-dated by ${diffDays(c.chequeDate, c.writtenDate)} days`, detail: `Written on ${dateFmt(c.writtenDate)} but dated ${dateFmt(c.chequeDate)}.`, question: 'Was it intentionally back-dated?', refs: [cref(c)], sig: sigOf(c.chequeDate, c.writtenDate), primary: [c.id], amount: num(c.amount) });
    /* 8. Words don't match figures */
    if (c.amountWords && norm(c.amountWords) !== norm(numberToWords(c.amount)) && c.status !== 'draft')
      add({ rule: 'words_mismatch', cat: 'amount', sev: 'high', confidence: 95, title: `Amount in words ≠ figures on #${c.chequeNo}`, detail: `Figures ${money(c.amount)} but words say “${c.amountWords}”. Banks reject or pay the words amount.`, question: 'Which amount is correct?', refs: [cref(c)], sig: sigOf(c.amount, c.amountWords), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'regen_words', label: 'Figures are right', desc: 'Rewrite the words from the figures.', icon: 'check', tone: 'primary' }], noStd: ['valid'] });
    /* 9. Changed after it was issued */
    const am = arr(c.amendments);
    if (am.length) {
      const money_ = am.filter(a => a.field === 'amount' || a.field === 'payeeName');
      add({ rule: 'amended', cat: 'status', sev: money_.length ? 'high' : 'medium', confidence: 100, title: `#${c.chequeNo} was changed after it was issued`, detail: am.slice(-3).map(a => `${a.field}: ${a.from ?? '—'} → ${a.to ?? '—'} (${a.by}, ${dateFmt(a.at)})`).join(' · '), question: 'Was this change authorised?', refs: [cref(c)], sig: sigOf(am.length, am[am.length - 1]?.at), primary: [c.id], amount: num(c.amount) });
    }
    /* 10. Issued with no cheque number */
    if (['approved', 'cleared'].includes(c.status) && !c.chequeNo)
      add({ rule: 'no_number', cat: 'number', sev: 'medium', confidence: 100, title: `Issued cheque to ${c.payeeName} has no number`, detail: `${money(c.amount)} dated ${dateFmt(c.chequeDate)} — it can’t be matched to the bank statement.`, question: 'Add the cheque number?', refs: [cref(c)], sig: sigOf(c.chequeNo), primary: [c.id], amount: num(c.amount), noStd: ['valid'] });
    /* 11. Cheque validity (6 months) */
    if (c.status === 'approved' && diffDays(c.chequeDate, t) > C.chequeValidityDays)
      add({ rule: 'stale_validity', cat: 'status', sev: 'critical', confidence: 96, title: `#${c.chequeNo} is past its 6-month validity`, detail: `Dated ${dateFmt(c.chequeDate)}, never cleared. Banks will not pay it — but it still reduces your book balance by ${money(c.amount)}.`, question: 'What happened to it?', refs: [cref(c)], sig: sigOf(c.status, c.chequeDate), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'mark_cleared', label: 'It did clear', desc: 'Mark it cleared (pick the date).', icon: 'checkCircle', tone: 'green' }, { value: 'void_it', label: 'Never presented — void it', desc: 'Void and give the money back to the book balance.', icon: 'ban', tone: 'danger' }], noStd: ['valid'] });
    /* 12. Issued but not cleared long after clearing day */
    else if (c.status === 'approved' && !E.isHeld(c) && diffDays(E.effectiveDate(c), t) > C.staleFloatingDays)
      add({ rule: 'stale_floating', cat: 'status', sev: 'medium', confidence: 75, title: `#${c.chequeNo} not cleared ${diffDays(E.effectiveDate(c), t)} days after its date`, detail: `${c.payeeName} · ${money(c.amount)}. Check the statement — it may have cleared without being marked.`, question: 'Has it cleared?', refs: [cref(c)], sig: sigOf(c.status, c.chequeDate, Math.floor(diffDays(E.effectiveDate(c), t) / 15)), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'mark_cleared', label: 'Yes, it cleared', desc: 'Mark cleared now.', icon: 'checkCircle', tone: 'green' }, { value: 'hold_it', label: 'Payee is holding it', desc: 'Put it on hold with a date.', icon: 'pause' }], noStd: ['valid'] });
    /* 13. Hold ended / held too long */
    if (E.isHeld(c)) {
      const u = E.holdUntil(c);
      if (u !== '9999-12-31' && u < t) add({ rule: 'hold_ended', cat: 'hold', sev: 'high', confidence: 100, title: `Hold on #${c.chequeNo} ended ${diffDays(u, t)} days ago`, detail: `${c.payeeName} · ${money(c.amount)} · hold was until ${dateFmt(u)}${c.hold.reason ? ' — ' + c.hold.reason : ''}.`, question: 'What now?', refs: [cref(c)], sig: sigOf(u), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'release', label: 'Release — payee may present', icon: 'play', tone: 'primary' }, { value: 'hold_it', label: 'Extend the hold', icon: 'pause' }, { value: 'settle', label: 'We paid them directly', icon: 'coins' }], noStd: ['valid', 'exclude'] });
      const since = diffDays(String(c.hold.at || '').slice(0, 10) || t, t);
      if (since > (u === '9999-12-31' ? 14 : C.holdLongDays)) add({ rule: 'hold_long', cat: 'hold', sev: 'medium', confidence: 80, title: `#${c.chequeNo} on hold for ${since} days`, detail: `${c.payeeName} · ${money(c.amount)}${u === '9999-12-31' ? ' · no end date' : ''}. Long holds hide real liabilities.`, question: 'Is this hold still needed?', refs: [cref(c)], sig: sigOf(c.hold.at, u, Math.floor(since / 30)), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'release', label: 'Release the hold', icon: 'play' }, { value: 'settle', label: 'Settled directly', icon: 'coins' }] });
    }
    /* 14. Handed over long ago, never presented */
    if (c.status === 'approved' && c.handedOverAt && !E.isHeld(c) && diffDays(String(c.handedOverAt).slice(0, 10), t) > C.handedLongDays && E.effectiveDate(c) < t)
      add({ rule: 'handed_long', cat: 'hold', sev: 'medium', confidence: 70, title: `#${c.chequeNo} handed over ${diffDays(String(c.handedOverAt).slice(0, 10), t)} days ago, not presented`, detail: `Given to ${c.handedOverTo || c.payeeName}. It may be lost or being held without telling you.`, question: 'Do you know where it is?', refs: [cref(c)], sig: sigOf(c.handedOverAt), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'hold_it', label: 'Payee is holding it', icon: 'pause' }, { value: 'mark_cleared', label: 'It cleared', icon: 'checkCircle', tone: 'green' }] });
    /* 15. Settled directly but cheque not returned */
    if (c.status === 'settled' && c.settlement && !c.settlement.chequeReturned)
      add({ rule: 'settled_not_returned', cat: 'hold', sev: 'high', confidence: 90, title: `#${c.chequeNo} paid directly but the cheque is still out`, detail: `Settled by ${c.settlement.method} on ${dateFmt(c.settlement.date)}. If ${c.payeeName} also presents the cheque you pay twice.`, question: 'Has the physical cheque come back?', refs: [cref(c)], sig: sigOf(c.settlement.chequeReturned), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'returned', label: 'Yes, returned / destroyed', icon: 'check', tone: 'green' }, { value: 'stop', label: 'No — record a stop-payment note', icon: 'stop', tone: 'danger' }], noStd: ['valid'] });
    if (c.status === 'settled' && c.settlement && num(c.settlement.amountPaid ?? c.amount) !== num(c.amount))
      add({ rule: 'settled_diff', cat: 'amount', sev: 'medium', confidence: 100, title: `Paid ${money(c.settlement.amountPaid)} for a ${money(c.amount)} cheque`, detail: `#${c.chequeNo} · ${c.payeeName} · difference ${money(num(c.settlement.amountPaid) - num(c.amount), { sign: true })}.`, question: 'Is the difference expected (discount, set-off)?', refs: [cref(c)], sig: sigOf(c.settlement.amountPaid, c.amount), primary: [c.id], amount: num(c.amount) });
    /* 16. Bounced and still waiting for re-credit */
    if (c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited && diffDays(String(c.bouncedAt || c.chequeDate).slice(0, 10), t) > 7)
      add({ rule: 'recredit_wait', cat: 'status', sev: 'medium', confidence: 85, title: `Re-credit for bounced #${c.chequeNo} still pending`, detail: `Bounced ${dateFmt(c.bouncedAt)} · ${money(c.amount)} still deducted from the bank balance.`, question: 'Has the bank credited it back?', refs: [cref(c)], sig: sigOf(c.bankRecredited), primary: [c.id], amount: num(c.amount),
        answers: [{ value: 'recredit', label: 'Yes, credited back', icon: 'moneyIn', tone: 'green' }], noStd: ['valid'] });
    /* 17. Bank account missing */
    if (c.bankId && !byId('banks', c.bankId)) add({ rule: 'orphan_bank', cat: 'status', sev: 'high', confidence: 100, title: `#${c.chequeNo} points to a deleted bank`, detail: `${c.payeeName} · ${money(c.amount)} — balances can’t include it.`, question: 'Assign it to a bank?', refs: [cref(c)], sig: sigOf(c.bankId), primary: [c.id], amount: num(c.amount), noStd: ['valid'] });
  });

  /* 18. Amount outliers per payee */
  groupBy(cheques.filter(c => live(c) && c.status !== 'draft' && (c.payeeId || c.payeeName)), c => c.payeeId || norm(c.payeeName)).forEach(list => {
    if (list.length < 6) return;
    list.forEach(c => {
      const a = num(c.amount);
      if (!(E.OPEN.includes(c.status) || diffDays(c.chequeDate, t) < 45)) return;
      const others = list.filter(x => x.id !== c.id).map(x => num(x.amount)).sort((p, q) => p - q);
      const md = median(others), p90 = others[Math.floor(others.length * .9)] || md, lo = others[Math.floor(others.length * .1)] || md;
      const high = a > Math.max(md * C.outlierFactor, p90 * 1.6), low = a < Math.min(md / (C.outlierFactor * 2), lo / 3);
      if ((high || low) && Math.abs(a - md) > 25000)
        add({ rule: 'amount_outlier', cat: 'amount', sev: a > Math.max(md * C.outlierFactor * 2, p90 * 3) ? 'high' : 'medium', confidence: Math.min(92, 55 + Math.round(Math.log2(Math.max(a / md, md / a)) * 10)),
          title: `Unusual amount to ${c.payeeName}: ${money(a)}`, detail: `Their usual cheque is about ${money(md)} (${others.length} others; 90% are below ${money(p90)}). This one is ${(a / md).toFixed(1)}× — check for an extra zero.`, question: 'Is this amount correct?', refs: [cref(c)], sig: sigOf(a, Math.round(md)), primary: [c.id], amount: a });
    });
  });

  /* 19. Split payments — 3+ cheques to one payee on one day */
  groupBy(cheques.filter(c => live(c) && c.status !== 'draft'), c => (c.payeeId || norm(c.payeeName)) + '|' + c.chequeDate).forEach(list => {
    if (list.length < 3) return;
    add({ rule: 'split', cat: 'amount', sev: 'low', confidence: 60, title: `${list.length} cheques to ${list[0].payeeName} on ${dateFmt(list[0].chequeDate)}`, detail: `Total ${money(sum(list, 'amount'))}. Sometimes payments are split to stay under an approval limit.`, question: 'Is splitting intended?', refs: list.map(cref), sig: sigOf(list.map(c => c.id)), primary: [], amount: sum(list, 'amount') });
  });

  /* 20–22. Bank statement cross-checks */
  const txs = arr(state.data.bankTransactions).filter(x => x.direction === 'debit');
  txs.forEach(x => {
    const text = `${x.description} ${x.reference}`;
    const bankCh = cheques.filter(c => c.bankId === x.bankId && c.chequeNo);
    const hit = bankCh.find(c => chqNoIn(c.chequeNo, x.reference) || chqNoIn(c.chequeNo, x.description) && /ch(q|eque)|clearing|inward|clg/i.test(x.description));
    const looksCheque = /ch(q|eque)|clearing|inward|clg/i.test(text) && /\d{5,}/.test(text);
    if (!hit && looksCheque && x.matchState !== 'matched') {
      const no = (text.match(/\d{5,}/) || [])[0];
      add({ rule: 'stmt_unknown', cat: 'statement', sev: 'critical', confidence: 82, title: `Bank paid a cheque that isn’t in the system`, detail: `${E.bankName(x.bankId)} · ${dateFmt(x.date)} · “${x.description}” · ${money(x.amount)}${no ? ` · number ${no}` : ''}.`, question: 'Do you recognise this cheque?', refs: [{ col: 'bankTransactions', id: x.id, label: `${dateFmt(x.date)} ${x.description} ${money(x.amount)}` }], sig: sigOf(x.matchState), noStd: ['exclude'],
        answers: [{ value: 'record_cheque', label: 'Yes — record it now', desc: 'Open a new cheque with these details.', icon: 'plus', tone: 'primary' }, { value: 'fraud', label: 'No — possible fraud', desc: 'Flag it and contact the bank.', icon: 'alert', tone: 'danger' }] });
    }
    if (hit && Math.abs(num(hit.amount) - x.amount) > 0.5)
      add({ rule: 'stmt_amount', cat: 'statement', sev: 'critical', confidence: 93, title: `Bank paid ${money(x.amount)} for cheque #${hit.chequeNo}, you recorded ${money(hit.amount)}`, detail: `${E.bankName(x.bankId)} · ${dateFmt(x.date)} · difference ${money(x.amount - num(hit.amount), { sign: true })}.`, question: 'Which amount is right?', refs: [cref(hit), { col: 'bankTransactions', id: x.id, label: `${dateFmt(x.date)} ${x.description} ${money(x.amount)}` }], sig: sigOf(hit.amount, x.amount), primary: [hit.id], amount: num(hit.amount),
        answers: [{ value: 'use_bank_amount', label: `Bank is right — change to ${money(x.amount)}`, icon: 'bank', tone: 'primary' }, { value: 'dispute', label: 'Bank is wrong — dispute', icon: 'alert', tone: 'danger' }], noStd: ['valid'] });
    if (hit && ['settled', 'void', 'cancelled', 'stopped'].includes(hit.status))
      add({ rule: 'stmt_dead_paid', cat: 'statement', sev: 'critical', confidence: 95, title: `Cheque #${hit.chequeNo} was paid by the bank but you marked it ${hit.status}`, detail: `${hit.payeeName} · ${money(x.amount)} on ${dateFmt(x.date)}.${hit.status === 'settled' ? ' You also paid them directly — this may be a double payment.' : ''}`, question: 'What happened?', refs: [cref(hit), { col: 'bankTransactions', id: x.id, label: `${dateFmt(x.date)} ${x.description}` }], sig: sigOf(hit.status, x.id), primary: [hit.id], amount: num(hit.amount), noStd: ['valid'] });
  });

  /* 23. Similar payee names (probable duplicates) */
  const P = arr(state.data.payees).filter(p => p.active !== false).map(p => ({ p, n: norm(p.name) })).filter(x => x.n.length >= 4);
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    const a = P[i], b = P[j];
    if (Math.abs(a.n.length - b.n.length) > 4) continue;
    const d = lev(a.n, b.n), ratio = 1 - d / Math.max(a.n.length, b.n.length);
    if (a.n === b.n || ratio >= .86 || (a.n.length > 6 && (a.n.includes(b.n) || b.n.includes(a.n))))
      add({ rule: 'similar_payee', cat: 'payee', sev: 'low', confidence: Math.round(ratio * 100), title: `“${a.p.name}” and “${b.p.name}” look like the same payee`, detail: 'Duplicate payees split payment history and hide double payments.', question: 'Same payee?', refs: [{ col: 'payees', id: a.p.id, label: a.p.name }, { col: 'payees', id: b.p.id, label: b.p.name }], sig: sigOf(a.p.name, b.p.name), noStd: ['exclude', 'valid'],
        answers: [{ value: 'merge', label: `Yes — merge into “${a.p.name}”`, icon: 'link', tone: 'primary' }, { value: 'valid', label: 'No, different payees', icon: 'check' }] });
  }

  /* 24. Cash-flow: projected shortfall + negative balances now */
  E.banks().forEach(b => {
    const bal = E.balances(b.id);
    if (bal.bank < 0) add({ rule: 'negative_bank', cat: 'cash', sev: 'high', confidence: 90, title: `${b.name} bank balance is negative`, detail: `${money(bal.bank)} — usually a missing deposit/adjustment or a wrong opening balance.`, question: 'Is a deposit missing?', refs: [{ col: 'banks', id: b.id, label: b.name }], sig: sigOf(Math.round(bal.bank / 1000)), noStd: ['exclude'],
      answers: [{ value: 'add_deposit', label: 'Yes — add the deposit', icon: 'plus', tone: 'primary' }] });
    const fc = E.forecast(b.id, 30);
    if (fc.firstShort && bal.bank >= 0) add({ rule: 'shortfall', cat: 'cash', sev: 'critical', confidence: 85, title: `${b.name} runs short on ${dateFmt(fc.firstShort.date, 'dow')}`, detail: `Projected ${money(fc.firstShort.balance)}; lowest ${money(fc.lowest.balance)} on ${dateFmt(fc.lowest.date, 'short')}.`, question: 'How will you cover it?', refs: [{ col: 'banks', id: b.id, label: b.name }], sig: sigOf(fc.firstShort.date, Math.round(fc.lowest.balance / 10000)), noStd: ['exclude', 'fix'],
      answers: [{ value: 'valid', label: 'Deposit / transfer planned', icon: 'check', tone: 'green' }, { value: 'go_hold', label: 'Ask payees to hold', desc: 'Open cheques clearing that week.', icon: 'pause' }] });
  });

  out.forEach(f => { f.sevRank = SEV[f.sev].rank; });
  return out.sort((a, b) => b.sevRank - a.sevRank || (b.amount || 0) - (a.amount || 0));
}

/* ════════════ CACHE + REVIEW STATE ════════════ */
let _all = null;
on('data', () => { _all = null; }); on('settings', () => { _all = null; });
window.__LS_INTEL = { openFindings: () => openFindings() };
export function findings() { if (!_all) _all = scan(); return _all; }
export const reviewId = key => key.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 140);
export function reviewOf(f) { return arr(state.data.reviews).find(r => r.id === reviewId(f.key)) || null; }
export function isOpen(f) {
  const r = reviewOf(f);
  if (!r) return true;
  if (r.sig !== f.sig) return true;                         // data changed → ask again
  if (r.answer === 'later' || r.answer === 'fix') return (r.snoozeUntil || '') <= today();
  return false;
}
export const openFindings = () => findings().filter(isOpen);
export function answeredReviews() { return arr(state.data.reviews).slice().sort((a, b) => String(b.at).localeCompare(String(a.at))); }

/* Records you chose to exclude from reports */
export function excludedIds() {
  const s = new Set();
  arr(state.data.reviews).forEach(r => { if (r.answer === 'exclude') arr(r.excludeIds).forEach(id => s.add(id)); });
  return s;
}
export function reportFilter(list, showExcluded) {
  if (showExcluded) return { list, excluded: [] };
  const ex = excludedIds();
  if (!ex.size) return { list, excluded: [] };
  return { list: list.filter(c => !ex.has(c.id)), excluded: list.filter(c => ex.has(c.id)) };
}
/* Accuracy score: 100 minus weighted open issues */
export function accuracyScore() {
  const w = { critical: 12, high: 6, medium: 2.5, low: 1 };
  const pen = sum(openFindings(), f => w[f.sev]);
  return Math.round(100 * Math.exp(-pen / Math.max(80, arr(state.data.cheques).length * .6)));
}
export function makeReview(f, answer, note, extra = {}) {
  return Object.assign({
    id: reviewId(f.key), key: f.key, rule: f.rule, cat: f.cat, sev: f.sev, title: f.title, refs: f.refs, sig: f.sig,
    answer, note: note || '', excludeIds: answer === 'exclude' ? (f.primary && f.primary.length ? f.primary : f.refs.filter(r => r.col === 'cheques').map(r => r.id)) : [],
    snoozeUntil: answer === 'later' ? shiftDate(today(), 3) : answer === 'fix' ? shiftDate(today(), 1) : null,
    at: nowISO(), by: me()
  }, extra);
}
