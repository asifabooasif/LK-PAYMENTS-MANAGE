/* ════════════════════════════════════════════════════════════════════
   RECURRING CHEQUES — rent, loan instalments, fixed suppliers.
   occurrences() is pure date maths; due() lists what must be created now.
   ════════════════════════════════════════════════════════════════════ */
import { state } from './store.js';
import { arr, today, shiftDate } from './utils.js';

const ym = d => d.slice(0, 7);
const addMonths = (m, n) => { let [y, mo] = m.split('-').map(Number); mo += n; y += Math.floor((mo - 1) / 12); mo = ((mo - 1) % 12 + 12) % 12 + 1; return `${y}-${String(mo).padStart(2, '0')}`; };
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };

/* Every occurrence date of a template between from..to (inclusive), as YYYY-MM-DD */
export function occurrences(r, from, to) {
  if (!r || r.active === false || !r.startMonth) return [];
  const every = Math.max(1, Number(r.every) || 1), day = String(Math.min(28, Math.max(1, Number(r.dayOfMonth) || 1))).padStart(2, '0');
  const out = [];
  let m = r.startMonth;
  const fm = ym(from);
  if (monthsBetween(m, fm) > 0) m = addMonths(m, Math.ceil(monthsBetween(m, fm) / every) * every);
  for (let guard = 0; guard < 400; guard++) {
    if (r.endMonth && m > r.endMonth) break;
    const d = `${m}-${day}`;
    if (d > to) break;
    if (d >= from) out.push(d);
    m = addMonths(m, every);
  }
  return out;
}
/* Occurrences not yet created as cheques (by month marker) */
export function pending(r, from, to) { return occurrences(r, from, to).filter(d => !r.lastCreatedMonth || ym(d) > r.lastCreatedMonth); }
/* Templates whose next cheque falls inside the creation window */
export function due() {
  const ahead = Number(state.settings?.planning?.recurringDaysAhead ?? 10);
  const t = today(), to = shiftDate(t, ahead);
  return arr(state.data.recurring).map(r => ({ r, dates: pending(r, r.lastCreatedMonth ? '0000-01-01' : t, to) })).filter(x => x.dates.length);
}
/* Future outflows from templates not yet turned into cheques (forecast) */
export function futureOutflows(from, to) {
  const out = [];
  arr(state.data.recurring).forEach(r => { if (r.active === false) return; pending(r, from, to).forEach(d => out.push({ bankId: r.bankId, date: d, amount: Number(r.amount) || 0, recurringId: r.id })); });
  return out;
}
export { addMonths };
