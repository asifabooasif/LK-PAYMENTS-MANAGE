/* ════════════════════════════════════════════════════════════════════
   ENGINE — the one place all money logic lives, so every page shows
   the same numbers.

   Bank balance  = opening − cleared cheques + settled adjustments
                   (+ v18: a bounced cheque still "waiting for bank
                   re-credit" stays deducted until you confirm it)
   Book balance  = Bank − approved (issued, not yet cleared) cheques
   Floating OUT  = approved cheques not yet cleared
   Floating IN   = party cheques deposited, not yet cleared
   Projected     = Book + Floating IN − scheduled/pending cheques
   ════════════════════════════════════════════════════════════════════ */
import { futureOutflows } from './recurring.js';
import { state, byId, me, on } from './store.js';
import { arr, num, sum, r2, addM, money, today, shiftDate, diffDays, nowISO, isWeekend, lsGet, lsSet, ymd, parseYmd } from './utils.js';
import { CONFIG } from '../config.js';
import { save, saveMany } from './db.js';
import { makeCheque, makePayee } from './models.js';

export const banks = (all) => arr(state.data.banks).filter(b => all || b.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)));
export const bankName = id => byId('banks', id)?.name || '—';
export const payeeById = id => byId('payees', id);
export const OPEN = ['scheduled', 'pending_approval', 'approved'];
export const LIVE = ['draft', 'scheduled', 'pending_approval', 'approved', 'cleared', 'bounced', 'stopped'];

/* ════════════ BALANCES ════════════ */
const _balCache = new Map();
on('data', () => _balCache.clear());

export function adjCounts(a) { return a.status !== 'floating' && a.status !== 'bounced'; }
export const signed = a => num(a.signedAmount !== undefined ? a.signedAmount : a.amount);

export function balances(bankId) {
  if (_balCache.has(bankId)) return _balCache.get(bankId);
  const bank = byId('banks', bankId);
  const zero = { bank: 0, book: 0, floating: 0, floatingIn: 0, floatingOut: 0, opening: 0, clearedTotal: 0, approvedPendingTotal: 0, adjustmentsTotal: 0, pendingRecredit: 0, upcoming: 0, projected: 0 };
  if (!bank) return zero;
  const cheques = arr(state.data.cheques).filter(c => c.bankId === bankId);
  const clearedTotal = sum(cheques.filter(c => c.status === 'cleared'), 'amount');
  const approvedTotal = sum(cheques.filter(c => c.status === 'approved'), 'amount');
  const pendingRecredit = sum(cheques.filter(c => c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited && c.clearedAt), 'amount');
  const upcoming = sum(cheques.filter(c => c.status === 'scheduled' || c.status === 'pending_approval'), 'amount');
  let adjBank = 0, floatingIn = 0;
  arr(state.data.bankAdjustments).forEach(a => {
    if (String(a.bankId) !== String(bankId)) return;
    if (a.status === 'floating') floatingIn = addM(floatingIn, Math.abs(signed(a)));
    else if (a.status !== 'bounced') adjBank = addM(adjBank, signed(a));
  });
  const opening = num(bank.openingBalance);
  const bankV = addM(opening, -clearedTotal, adjBank, -pendingRecredit);
  const bookV = addM(bankV, -approvedTotal);
  const r = {
    bank: bankV, book: bookV,
    floating: approvedTotal, floatingOut: approvedTotal, floatingIn,
    opening, clearedTotal, approvedPendingTotal: approvedTotal, adjustmentsTotal: adjBank,
    pendingRecredit, upcoming, projected: addM(bookV, floatingIn, -upcoming)
  };
  _balCache.set(bankId, r);
  return r;
}
export function totals() {
  const t = { bank: 0, book: 0, floatingIn: 0, floatingOut: 0, upcoming: 0, projected: 0, pendingRecredit: 0 };
  banks().forEach(b => { const x = balances(b.id); Object.keys(t).forEach(k => t[k] = addM(t[k], x[k])); });
  return t;
}

/* ════════════ CALENDAR / CLEARING DAYS ════════════ */
export function holidayOn(d) { return arr(state.data.holidays).find(h => h.date === d) || null; }
export function holidaysOn(d) { return arr(state.data.holidays).filter(h => h.date === d); }
/* In Sri Lanka every Poya, public and bank holiday plus every Sat/Sun is a bank holiday */
export function isBankClosed(d) { return isWeekend(d) || !!holidayOn(d); }
export function nextBusinessDay(d) { let x = d, i = 0; while (isBankClosed(x) && i++ < 15) x = shiftDate(x, 1); return x; }
export function prevBusinessDay(d) { let x = d, i = 0; while (isBankClosed(x) && i++ < 15) x = shiftDate(x, -1); return x; }
/* Hold: payee asked to keep the cheque and NOT present it until hold.until */
export const isHeld = c => !!(c && c.hold && c.hold.active && E_OPEN_OR_APPROVED(c));
function E_OPEN_OR_APPROVED(c) { return ['scheduled', 'pending_approval', 'approved'].includes(c.status); }
export const holdUntil = c => isHeld(c) ? (c.hold.until || '9999-12-31') : null;
/* Date a cheque will realistically hit the bank (respects holds + bank holidays) */
export function effectiveDate(c) {
  if (isHeld(c)) { const u = holdUntil(c); if (u === '9999-12-31') return u; if (u > c.chequeDate) return nextBusinessDay(u); }
  return nextBusinessDay(c.chequeDate);
}
export function businessDaysBetween(a, b) {
  let n = 0, x = a; const sign = a <= b ? 1 : -1;
  while (x !== b && Math.abs(n) < 400) { x = shiftDate(x, sign); if (!isBankClosed(x)) n += sign; }
  return n;
}

/* ════════════ SNOOZE (same localStorage key as v17) ════════════ */
const snoozeMap = () => lsGet(CONFIG.keys.snooze, {});
export function isSnoozed(id) { const u = snoozeMap()[id]; return !!u && u > today(); }
export function snooze(id, days) { const m = snoozeMap(); m[id] = shiftDate(today(), days); lsSet(CONFIG.keys.snooze, m); }
export function unsnooze(id) { const m = snoozeMap(); delete m[id]; lsSet(CONFIG.keys.snooze, m); }

/* ════════════ QUERIES ════════════ */
export function needsApproval(includeSnoozed) {
  const t = today();
  return arr(state.data.cheques)
    .filter(c => c.status === 'pending_approval' || (c.status === 'scheduled' && c.chequeDate <= t))
    .filter(c => includeSnoozed || !isSnoozed(c.id))
    .sort((a, b) => String(a.chequeDate).localeCompare(String(b.chequeDate)));
}
export function upcoming(days, bankId) {
  const t = today(), end = days === 'all' || days == null ? '9999-12-31' : shiftDate(t, num(days));
  return arr(state.data.cheques)
    .filter(c => OPEN.includes(c.status) && c.chequeDate <= end && (!bankId || bankId === 'all' || c.bankId === bankId))
    .sort((a, b) => String(a.chequeDate).localeCompare(String(b.chequeDate)) || num(b.amount) - num(a.amount));
}
export function staleFloating(days) {
  const t = today();
  return arr(state.data.cheques).filter(c => c.status === 'approved' && !isHeld(c) && diffDays(effectiveDate(c), t) > days);
}
export const onHold = () => arr(state.data.cheques).filter(isHeld).sort((a, b) => String(holdUntil(a)).localeCompare(String(holdUntil(b))));
export const handedNotPresented = () => arr(state.data.cheques).filter(c => c.status === 'approved' && c.handedOverAt && !isHeld(c));
export function chequesOnDate(d) { return arr(state.data.cheques).filter(c => c.chequeDate === d && c.status !== 'cancelled'); }

/* ════════════ FORECAST ════════════
   Day-by-day projected bank balance (exact to the cent).
   opts.extra    [{bankId, date, amount}]   extra outflows (what-if / affordability)
   opts.moves    { chequeId: 'YYYY-MM-DD' | 'hold' }   planner moves
   opts.expected include expected money-in (receivables), default true      */
export function customerDelay(name) {
  const n = String(name || '').trim().toLowerCase();
  const got = arr(state.data.receivables).filter(r => r.status === 'received' && r.receivedDate && String(r.customer).trim().toLowerCase() === n);
  if (got.length < 2) return 0;
  const d = got.map(r => Math.max(0, diffDays(r.expectedDate, r.receivedDate)));
  return Math.round(d.reduce((a, x) => a + x, 0) / d.length);
}
export function expectedDate(r) {
  const useL = state.settings?.planning?.useLearnedDelay !== false;
  const base = useL ? shiftDate(r.expectedDate, customerDelay(r.customer)) : r.expectedDate;
  return nextBusinessDay(base);
}
export function forecast(bankId, days = 30, opts = {}) {
  const ids = bankId && bankId !== 'all' ? [bankId] : banks().map(b => b.id);
  const t = today();
  let start = 0, minBal = 0;
  ids.forEach(id => { start = addM(start, balances(id).bank); minBal = addM(minBal, byId('banks', id)?.minBalance); });
  const outBy = {}, inBy = {}, expBy = {};
  const moves = opts.moves || {};
  arr(state.data.cheques).forEach(c => {
    if (!ids.includes(c.bankId) || !OPEN.includes(c.status)) return;
    let d = moves[c.id] ? (moves[c.id] === 'hold' ? null : nextBusinessDay(moves[c.id])) : effectiveDate(c);
    if (!d || d === '9999-12-31') return;
    if (d < t) d = t;
    outBy[d] = addM(outBy[d] || 0, c.amount);
  });
  if (opts.recurring !== false) futureOutflows(t, shiftDate(t, days)).forEach(x => { if (!ids.includes(x.bankId)) return; let d = nextBusinessDay(x.date); if (d < t) d = t; outBy[d] = addM(outBy[d] || 0, x.amount); });
  arr(opts.extra).forEach(x => { if (!ids.includes(x.bankId)) return; let d = nextBusinessDay(x.date); if (d < t) d = t; outBy[d] = addM(outBy[d] || 0, x.amount); });
  arr(state.data.bankAdjustments).forEach(a => {
    if (!ids.includes(a.bankId) || a.status !== 'floating') return;
    let d = nextBusinessDay(a.date || t); if (d < t) d = nextBusinessDay(shiftDate(t, 1));
    inBy[d] = addM(inBy[d] || 0, Math.abs(signed(a)));
  });
  if (opts.expected !== false) arr(state.data.receivables).forEach(r => {
    if (r.status !== 'expected' || !ids.includes(r.bankId)) return;
    let d = expectedDate(r); if (d < t) d = nextBusinessDay(shiftDate(t, 1));
    expBy[d] = addM(expBy[d] || 0, r.amount);
  });
  const series = [];
  let bal = start;
  for (let i = 0; i <= days; i++) {
    const d = shiftDate(t, i);
    const out = outBy[d] || 0, inn = inBy[d] || 0, exp = expBy[d] || 0;
    bal = addM(bal, inn, exp, -out);
    series.push({ date: d, out, in: addM(inn, exp), expIn: exp, balance: bal, closed: isBankClosed(d) });
  }
  const lowest = series.reduce((m, p) => p.balance < m.balance ? p : m, series[0]);
  const firstShort = series.find(p => p.balance < 0) || null;
  const firstBelowMin = minBal ? series.find(p => p.balance < minBal) || null : null;
  return { start, series, lowest, firstShort, firstBelowMin, minBal };
}

/* Can this bank pay `amount` on `date` without going below its floor at any later point? */
export function affordability(bankId, amount, date, opts = {}) {
  const H = Math.max(45, diffDays(today(), date) + 45);
  const fc = forecast(bankId, H, { moves: opts.excludeId ? { [opts.excludeId]: 'hold' } : {} });
  const floor = num(byId('banks', bankId)?.minBalance);
  const eff = nextBusinessDay(date < today() ? today() : date);
  const idx = Math.max(0, fc.series.findIndex(p => p.date >= eff));
  let low = null;
  for (let i = idx; i < fc.series.length; i++) { const v = addM(fc.series[i].balance, -amount); if (!low || v < low.balance) low = { date: fc.series[i].date, balance: v }; }
  return { ok: low.balance >= floor, belowZero: low.balance < 0, lowest: low, floor, clearsOn: eff };
}
/* Earliest banking day ≥ earliest where paying `amount` keeps the bank ≥ its floor for the rest of the horizon */
export function bestDate(bankId, amount, earliest, opts = {}) {
  const H = 90, t = today();
  const fc = forecast(bankId, H, { moves: opts.excludeId ? { [opts.excludeId]: 'hold' } : {} });
  const floor = num(byId('banks', bankId)?.minBalance);
  const S = fc.series, suf = new Array(S.length);
  for (let i = S.length - 1; i >= 0; i--) suf[i] = i === S.length - 1 ? S[i].balance : Math.min(S[i].balance, suf[i + 1]);
  const start = earliest && earliest > t ? earliest : t;
  let lightest = null;
  for (let i = 0; i < S.length; i++) {
    const d = S[i].date;
    if (d < start || S[i].closed) continue;
    if (!lightest || S[i].out < lightest.out) lightest = { date: d, out: S[i].out };
    if (addM(suf[i], -amount) >= floor) return { date: d, lightest, safe: true, floor };
  }
  return { date: null, lightest, safe: false, floor };
}
/* Suggested transfers between your own banks to cover shortfalls */
export function rebalance(days = 30) {
  const info = banks().map(b => { const fc = forecast(b.id, days); const floor = num(b.minBalance); return { b, fc, floor, need: Math.max(0, addM(floor, -fc.lowest.balance)), spare: Math.max(0, addM(fc.lowest.balance, -floor)) }; });
  const out = [];
  info.filter(x => x.need > 0).sort((a, b) => (a.fc.firstBelowMin || a.fc.firstShort || a.fc.lowest).date.localeCompare((b.fc.firstBelowMin || b.fc.firstShort || b.fc.lowest).date)).forEach(x => {
    let need = Math.ceil(x.need / 1000) * 1000;
    const when = (x.fc.firstBelowMin || x.fc.firstShort || x.fc.lowest).date;
    info.filter(d => d.spare > 0 && d.b.id !== x.b.id).sort((a, b) => b.spare - a.spare).forEach(d => {
      if (need <= 0) return;
      const amt = Math.min(need, Math.floor(d.spare / 1000) * 1000);
      if (amt <= 0) return;
      out.push({ from: d.b, to: x.b, amount: amt, by: prevBusinessDay(shiftDate(when, -1) < today() ? today() : shiftDate(when, -1)), reason: `${x.b.name} drops to ${money(x.fc.lowest.balance)} on ${when}` });
      d.spare = addM(d.spare, -amt); need = addM(need, -amt);
    });
    if (need > 0) out.push({ from: null, to: x.b, amount: need, by: when, reason: `No spare money in other banks — deposit needed` });
  });
  return out;
}

/* ════════════ BANK STATEMENT (running balance; floating = info only) ════════════ */
export function statement(bankId, from, to) {
  const bank = byId('banks', bankId);
  if (!bank) return null;
  let opening = num(bank.openingBalance);
  const rows = [];
  const clearedOn = c => c.clearedAt ? String(c.clearedAt).slice(0, 10) : c.chequeDate;
  arr(state.data.bankAdjustments).forEach(a => {
    if (String(a.bankId) !== String(bankId)) return;
    const s = signed(a);
    if (a.date < from) { if (adjCounts(a)) opening = addM(opening, s); return; }
    if (a.date > to || a.status === 'bounced') return;
    const info = a.status === 'floating';
    rows.push({ date: a.date, kind: info ? 'floating' : 'adjustment', ref: a.reference || '', desc: a.customName || a.reason || 'Adjustment',
      debit: !info && s < 0 ? -s : 0, credit: !info && s > 0 ? s : 0, info, src: 'bankAdjustments', id: a.id, ord: 2, amount: Math.abs(s) });
  });
  arr(state.data.cheques).forEach(c => {
    if (c.bankId !== bankId) return;
    if (c.status === 'cleared' || (c.status === 'bounced' && c.bankPendingRecredit && !c.bankRecredited && c.clearedAt)) {
      const on = clearedOn(c);
      if (on < from) { opening = addM(opening, -num(c.amount)); return; }
      if (on > to) return;
      rows.push({ date: on, kind: 'cleared', ref: c.chequeNo, desc: 'Cheque — ' + (c.payeeName || ''), debit: num(c.amount), credit: 0, src: 'cheques', id: c.id, ord: 1, amount: num(c.amount) });
    } else if ((c.status === 'approved' || c.status === 'scheduled' || c.status === 'pending_approval') && c.chequeDate >= from && c.chequeDate <= to) {
      rows.push({ date: c.chequeDate, kind: c.status, ref: c.chequeNo, desc: 'Cheque ' + c.status.replace('_', ' ') + ' — ' + (c.payeeName || ''), debit: num(c.amount), credit: 0, info: true, src: 'cheques', id: c.id, ord: 3, amount: num(c.amount) });
    }
  });
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.ord - b.ord);
  let run = opening;
  rows.forEach(r => { if (!r.info) run = addM(run, r.credit, -r.debit); r.balance = run; });
  const debit = sum(rows.filter(r => !r.info), 'debit'), credit = sum(rows.filter(r => !r.info), 'credit');
  return { bank, opening, rows, debit, credit, closing: run };
}

/* ════════════ LEAVES ════════════ */
export function bookSummary(book) {
  const out = { total: 0, available: 0, printed: 0, used: 0, spoiled: 0, void: 0, lost: 0 };
  arr(book?.leaves).forEach(l => { out.total++; if (out[l.status] !== undefined) out[l.status]++; });
  return out;
}
export function nextLeaf(book, after = -1) {
  const L = arr(book?.leaves);
  for (let i = after + 1; i < L.length; i++) if (L[i].status === 'available') return { index: i, leaf: L[i] };
  return null;
}
export function booksForBank(bankId) {
  return arr(state.data.chequeBooks).filter(b => b.bankId === bankId && b.active !== false)
    .sort((a, b) => String(a.bookNo).localeCompare(String(b.bookNo), undefined, { numeric: true }));
}
/* Mutates the book object; caller saves it */
export function reserveLeaf(book, idx, chequeId) {
  const leaf = arr(book?.leaves)[idx];
  if (!leaf) return false;
  leaf.status = 'used'; leaf.chequeId = chequeId;
  return true;
}
export function releaseLeaf(book, idx, chequeId) {
  const leaf = arr(book?.leaves)[idx];
  if (leaf && (!chequeId || leaf.chequeId === chequeId)) { leaf.status = 'available'; leaf.chequeId = null; return true; }
  return false;
}
/* Finds the book/leaf for a typed cheque number (used by imports & batch) */
export function findLeafBySerial(bankId, serial) {
  for (const b of booksForBank(bankId)) {
    const i = arr(b.leaves).findIndex(l => String(l.serial) === String(serial));
    if (i !== -1) return { book: b, index: i, leaf: b.leaves[i] };
  }
  return null;
}

/* ════════════ PAYEE MEMORY ════════════ */
export function recomputePayeeStats() {
  const m = new Map();
  arr(state.data.cheques).forEach(c => {
    if (!c.payeeId || ['cancelled', 'void', 'draft'].includes(c.status)) return;
    const s = m.get(c.payeeId) || { total: 0, count: 0, lastDate: null, lastAmount: 0 };
    s.total = addM(s.total, c.amount); s.count++;
    if (!s.lastDate || c.chequeDate > s.lastDate) { s.lastDate = c.chequeDate; s.lastAmount = num(c.amount); }
    m.set(c.payeeId, s);
  });
  return m;
}
export function payeeStats(id) { return recomputePayeeStats().get(id) || { total: 0, count: 0, lastDate: null, lastAmount: 0 }; }

/* Ensure a payee exists for a typed name; returns payee doc (new or existing) */
export function ensurePayee(name, type, bankId) {
  const n = String(name || '').trim();
  if (!n) return null;
  let p = arr(state.data.payees).find(x => x.name.trim().toLowerCase() === n.toLowerCase());
  if (!p) { p = makePayee({ name: n, type: type || 'supplier', defaultBankId: bankId || null }); p.__new = true; }
  return p;
}

/* ════════════ LIFECYCLE ACTIONS ════════════ */
const stampC = c => { c.updatedAt = nowISO(); c.updatedBy = me(); return c; };
const cp = c => JSON.parse(JSON.stringify(c));

/* ════════════ APPROVAL CONTROLS ════════════
   Above settings.controls.approvalLimit a cheque needs TWO different approvers
   (at least one with a role in secondApproverRoles). Owner/admin may override,
   which is recorded and reported by Intelligence. */
export const controls = () => Object.assign({ approvalLimit: 0, secondApproverRoles: ['owner', 'admin'], blockSelfApproval: false, signatories: [], requireSignatory: false }, state.settings?.controls || {});
export const needsTwo = c => { const L = num(controls().approvalLimit); return L > 0 && num(c.amount) >= L; };
export function approvalCheck(c) {
  const ctl = controls(), who = me();
  if (ctl.blockSelfApproval && c.createdBy === who && state.role !== 'owner') return { ok: false, reason: 'You wrote this cheque — another person must approve it.' };
  if (!needsTwo(c)) return { ok: true, final: true };
  const prior = arr(c.approvals).filter(a => a.by !== who);
  if (arr(c.approvals).some(a => a.by === who)) return { ok: false, reason: `You already gave the first approval. Above ${money(ctl.approvalLimit)} a second, different person must approve.` };
  const roles = [...prior.map(a => a.role), state.role];
  const final = prior.length >= 1 && roles.some(r => ctl.secondApproverRoles.includes(r));
  return { ok: true, final, stage: final ? 'second' : 'first' };
}
function applyApproval(c, override) {
  const chk = approvalCheck(c);
  if (!chk.ok && !override) throw new Error(chk.reason);
  (c.approvals ||= []).push({ by: me(), at: nowISO(), role: state.role, override: !!override });
  if (override || chk.final) { c.status = 'approved'; c.approvedBy = me(); c.approvedAt = nowISO(); c.approvalStage = null; if (override) c.approvalOverride = { by: me(), at: nowISO(), reason: typeof override === 'string' ? override : '' }; }
  else { c.status = 'pending_approval'; c.approvalStage = 'awaiting_second'; }
  return c;
}
export function approve(c, override) {
  c = applyApproval(cp(c), override);
  unsnooze(c.id);
  return save('cheques', stampC(c), { action: 'approve', summary: c.status === 'approved' ? `Approved cheque #${c.chequeNo} · ${c.payeeName}${override ? ' (override)' : ''}` : `First approval for #${c.chequeNo} — waiting for second approver` });
}
export function approveMany(list) {
  const items = [], skipped = [];
  list.forEach(x => { try { const c = applyApproval(cp(x)); unsnooze(c.id); items.push({ col: 'cheques', doc: stampC(c), action: 'approve', summary: c.status === 'approved' ? `Approved cheque #${c.chequeNo} · ${c.payeeName}` : `First approval for #${c.chequeNo}` }); } catch (e) { skipped.push(x); } });
  return saveMany(items).then(() => ({ done: items.length, skipped, waiting: items.filter(i => i.doc.status !== 'approved').length }));
}
export function clearCheque(c, date) {
  c = cp(c);
  c.status = 'cleared';
  c.clearedAt = date && date !== today() ? new Date(date + 'T12:00:00').toISOString() : nowISO();
  return save('cheques', stampC(c), { action: 'clear', summary: `Cleared cheque #${c.chequeNo} · ${c.payeeName}` });
}
export function clearMany(list, date) {
  const at = date && date !== today() ? new Date(date + 'T12:00:00').toISOString() : nowISO();
  return saveMany(list.map(x => { const c = cp(x); c.status = 'cleared'; c.clearedAt = at;
    return { col: 'cheques', doc: stampC(c), action: 'clear', summary: `Cleared cheque #${c.chequeNo}` }; }));
}

function reissueDraft(c, note) {
  return makeCheque({
    chequeNo: '', bankId: c.bankId, bookId: '', leafId: null,
    payeeId: c.payeeId, payeeType: c.payeeType, payeeName: c.payeeName,
    amount: c.amount, chequeDate: shiftDate(today(), 7), status: 'draft',
    memo: c.memo, notes: note, reissuedFromId: c.id
  });
}
function leafRelease(c) {
  const b = arr(state.data.chequeBooks).find(x => x.id === c.bookId);
  if (!b || c.leafId === null || c.leafId === undefined) return null;
  const copy = cp(b);
  return releaseLeaf(copy, c.leafId, c.id) ? copy : null;
}

/** mode: 'reissue' | 'cancel' */
export function reject(c, mode, reason) {
  c = cp(c);
  const items = [];
  c.status = 'cancelled'; c.cancelledAt = nowISO(); c.cancelReason = reason || (mode === 'reissue' ? 'Reissued' : 'Rejected');
  const book = leafRelease(c);
  if (book) items.push({ col: 'chequeBooks', doc: book, silent: true });
  if (mode === 'reissue') {
    const n = reissueDraft(c, 'Reissued from #' + c.chequeNo + (reason ? ' — ' + reason : ''));
    c.reissuedChequeId = n.id;
    items.push({ col: 'cheques', doc: n, action: 'create', summary: `Reissue draft for #${c.chequeNo}` });
  }
  unsnooze(c.id);
  items.unshift({ col: 'cheques', doc: stampC(c), action: 'cancel', summary: `Cancelled cheque #${c.chequeNo}${reason ? ' — ' + reason : ''}` });
  return saveMany(items);
}

/** kind: 'bounce' | 'void'; mode: 'credit_now' | 'wait' | 'reissue' */
export function bounceOrVoid(c, kind, mode, reason, chargeDoc) {
  c = cp(c);
  const items = [];
  const isB = kind === 'bounce';
  c.status = isB ? 'bounced' : 'void';
  if (isB) { c.bouncedAt = nowISO(); c.bounceReason = reason || ''; } else { c.voidAt = nowISO(); c.voidReason = reason || 'Voided'; }
  if (mode === 'credit_now' || mode === 'reissue') { c.bankRecredited = true; c.bankRecreditedAt = nowISO(); c.bankPendingRecredit = false; }
  else { c.bankRecredited = false; c.bankPendingRecredit = true; }
  if (!isB) { const book = leafRelease(c); if (book) { const lf = book.leaves[c.leafId]; if (lf) { lf.status = 'void'; lf.chequeId = c.id; } items.push({ col: 'chequeBooks', doc: book, silent: true }); } }
  if (mode === 'reissue') {
    const n = reissueDraft(c, 'Reissued from #' + c.chequeNo);
    c.reissuedChequeId = n.id;
    items.push({ col: 'cheques', doc: n, action: 'create', summary: `Reissue draft for #${c.chequeNo}` });
  }
  items.unshift({ col: 'cheques', doc: stampC(c), action: kind, summary: `${isB ? 'Bounced' : 'Voided'} cheque #${c.chequeNo}${reason ? ' — ' + reason : ''}` });
  if (chargeDoc) items.push({ col: 'bankAdjustments', doc: chargeDoc, summary: `Bounce charge for #${c.chequeNo}` });
  return saveMany(items);
}
export function confirmRecredit(c) {
  c = cp(c);
  c.bankRecredited = true; c.bankPendingRecredit = false; c.bankRecreditedAt = nowISO();
  return save('cheques', stampC(c), { summary: `Bank re-credit confirmed for #${c.chequeNo}` });
}
export function stopCheque(c, reason) {
  c = cp(c);
  c.status = 'stopped'; c.stoppedAt = nowISO(); c.notes = (c.notes ? c.notes + '\n' : '') + 'Stop payment: ' + (reason || '');
  return save('cheques', stampC(c), { action: 'stop', summary: `Stop payment on #${c.chequeNo}` });
}
export function revertToPending(c) {
  c = cp(c);
  c.status = 'pending_approval'; c.approvedAt = null; c.approvedBy = null; c.clearedAt = null;
  return save('cheques', stampC(c), { summary: `Reverted #${c.chequeNo} to pending` });
}
export function unclear(c) {
  c = cp(c);
  c.status = 'approved'; c.clearedAt = null;
  return save('cheques', stampC(c), { summary: `Un-cleared #${c.chequeNo}` });
}

/* ════════════ ISSUED-CHEQUE HANDLING ════════════ */
function amend(c, field, from, to) {
  if (JSON.stringify(from) === JSON.stringify(to)) return;
  (c.amendments ||= []).push({ at: nowISO(), by: me(), field, from: from ?? null, to: to ?? null });
}
export { amend };
export function handOver(c, { to, date, note }) {
  c = cp(c);
  c.handedOverAt = date ? new Date(date + 'T12:00:00').toISOString() : nowISO();
  c.handedOverTo = to || c.payeeName; c.handoverNote = note || '';
  return save('cheques', stampC(c), { action: 'handover', summary: `Handed cheque #${c.chequeNo} to ${c.handedOverTo}` });
}
export function putOnHold(c, { until, reason }) {
  c = cp(c);
  const prev = c.hold && c.hold.active ? c.hold.until : null;
  c.hold = { active: true, until: until || '', reason: reason || '', at: nowISO(), by: me() };
  (c.holdHistory ||= []).push({ at: nowISO(), by: me(), action: prev ? 'extend' : 'hold', until: until || '', reason: reason || '' });
  return save('cheques', stampC(c), { action: 'hold', summary: `${prev ? 'Extended hold' : 'Hold'} on #${c.chequeNo} until ${until || 'further notice'}${reason ? ' — ' + reason : ''}` });
}
export function releaseHold(c, note) {
  c = cp(c);
  if (c.hold) c.hold = Object.assign({}, c.hold, { active: false, releasedAt: nowISO(), releasedBy: me() });
  (c.holdHistory ||= []).push({ at: nowISO(), by: me(), action: 'release', reason: note || '' });
  return save('cheques', stampC(c), { action: 'release', summary: `Hold released on #${c.chequeNo}` });
}
/** Paid to the payee directly (cash / transfer …) instead of through the bank. method from SETTLE_METHODS */
export function settleDirect(c, { method, date, bankId, reference, note, chequeReturned, adjDoc, amountPaid }) {
  c = cp(c);
  const items = [];
  c.status = 'settled';
  c.settlement = { method, amountPaid: amountPaid ?? num(c.amount), date: date || today(), bankId: bankId || null, reference: reference || '', note: note || '', chequeReturned: !!chequeReturned, adjId: adjDoc ? adjDoc.id : null, at: nowISO(), by: me() };
  if (c.hold) c.hold = Object.assign({}, c.hold, { active: false, releasedAt: nowISO() });
  const b = arr(state.data.chequeBooks).find(x => x.id === c.bookId);
  if (b && c.leafId !== null && c.leafId !== undefined && chequeReturned) {
    const copy = cp(b); const lf = copy.leaves[c.leafId];
    if (lf) { lf.status = 'void'; lf.chequeId = c.id; lf.note = 'Returned — settled directly'; items.push({ col: 'chequeBooks', doc: copy, silent: true }); }
  }
  items.unshift({ col: 'cheques', doc: stampC(c), action: 'settle', summary: `Settled #${c.chequeNo} directly to ${c.payeeName} by ${method}` });
  if (adjDoc) items.push({ col: 'bankAdjustments', doc: adjDoc, summary: `Direct payment for cheque #${c.chequeNo}` });
  return saveMany(items);
}

/* Auto-promote scheduled → pending_approval on/after cheque date (once per load) */
let _autoDoneFor = '';
export function autoTransition() {
  if (!state.perms.write) return 0;
  const t = today();
  const key = t + ':' + arr(state.data.cheques).length;
  if (_autoDoneFor === key) return 0;
  _autoDoneFor = key;
  const due = arr(state.data.cheques).filter(c => c.status === 'scheduled' && c.chequeDate <= t);
  if (!due.length) return 0;
  saveMany(due.map(x => { const c = cp(x); c.status = 'pending_approval'; return { col: 'cheques', doc: stampC(c), silent: true }; }));
  return due.length;
}

/* ════════════ DUPLICATE DETECTION ════════════ */
export function possibleDuplicates(c, windowDays = 3) {
  return arr(state.data.cheques).filter(x => x.id !== c.id && x.status !== 'cancelled' && x.status !== 'void'
    && num(x.amount) === num(c.amount) && (x.payeeId && x.payeeId === c.payeeId || String(x.payeeName).trim().toLowerCase() === String(c.payeeName).trim().toLowerCase())
    && Math.abs(diffDays(x.chequeDate, c.chequeDate)) <= windowDays);
}
export function chequeNoTaken(bankId, chequeNo, exceptId) {
  if (!chequeNo) return null;
  return arr(state.data.cheques).find(x => x.id !== exceptId && x.bankId === bankId && String(x.chequeNo) === String(chequeNo) && x.status !== 'cancelled') || null;
}

export { ymd, parseYmd };
