/* ════════════════════════════════════════════════════════════════════
   UTILS — pure helpers, no DOM state
   ════════════════════════════════════════════════════════════════════ */

export const uid = () => 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
export const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
export const arr = v => Array.isArray(v) ? v : [];
/* Money is added in whole cents so totals are exact (no 0.1 + 0.2 drift) */
export const cents = v => Math.round(num(v) * 100);
export const r2 = v => Math.round(num(v) * 100) / 100;
export const sum = (list, f) => arr(list).reduce((a, o) => a + cents(typeof f === 'function' ? f(o) : o[f]), 0) / 100;
export const addM = (...vs) => vs.reduce((a, v) => a + cents(v), 0) / 100;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const nowISO = () => new Date().toISOString();

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ── Safe HTML templating: interpolated values are escaped unless raw() ── */
export class Raw { constructor(s) { this.s = String(s); } toString() { return this.s; } }
export const raw = s => new Raw(s ?? '');
function renderVal(v) {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderVal).join('');
  return esc(v);
}
export function html(strings, ...vals) {
  let out = '';
  for (let i = 0; i < strings.length; i++) {
    out += strings[i];
    if (i < vals.length) out += renderVal(vals[i]);
  }
  return new Raw(out);
}

/* ── Dates (all YYYY-MM-DD strings in local time = Asia/Colombo for users) ── */
export function ymd(d) {
  d = d instanceof Date ? d : new Date(d);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export const today = () => ymd(new Date());
export function parseYmd(s) { return new Date(String(s).slice(0, 10) + 'T00:00:00'); }
export function shiftDate(s, days) { const d = parseYmd(s); d.setDate(d.getDate() + days); return ymd(d); }
export function shiftMonth(s, m) { const d = parseYmd(s); d.setMonth(d.getMonth() + m); return ymd(d); }
export function diffDays(a, b) { if (!a || !b) return 0; return Math.round((parseYmd(b) - parseYmd(a)) / 86400000); }
export const dayOfWeek = s => parseYmd(s).getDay();
export const isWeekend = s => { const w = dayOfWeek(s); return w === 0 || w === 6; };
export function monthStart(s) { return String(s).slice(0, 7) + '-01'; }
export function monthEnd(s) { const d = parseYmd(monthStart(s)); d.setMonth(d.getMonth() + 1); d.setDate(0); return ymd(d); }

export function dateFmt(v, style) {
  if (!v) return '—';
  const d = String(v).length === 10 ? parseYmd(v) : new Date(v);
  if (isNaN(d)) return String(v);
  if (style === 'short') return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  if (style === 'long') return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (style === 'dow') return d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function dateTimeFmt(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  return dateFmt(d.toISOString()) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
export function monthLabel(ym, long) {
  const d = parseYmd(ym.slice(0, 7) + '-01');
  return d.toLocaleDateString('en-GB', { month: long ? 'long' : 'short', year: 'numeric' });
}
export function relDays(s) {
  const d = diffDays(today(), s);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}
export function timeAgo(iso) {
  if (!iso) return '—';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
  return dateFmt(iso);
}

/* ── Money ── */
let _cur = { symbol: 'Rs.', decimals: 2 };
export function setCurrency(c) { if (c) _cur = Object.assign({}, _cur, c); }
export function money(v, opts = {}) {
  const n = num(v);
  const dec = opts.decimals ?? _cur.decimals ?? 2;
  const body = Math.abs(n).toLocaleString('en-LK', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const sign = n < 0 ? '-' : (opts.sign && n > 0 ? '+' : '');
  return opts.plain ? sign + body : sign + (opts.symbol ?? _cur.symbol) + ' ' + body;
}
export const money0 = v => money(v, { decimals: 0 });
export function compact(v) {
  const n = num(v), a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e7) return s + (a / 1e7).toFixed(a >= 1e8 ? 1 : 2).replace(/\.0+$/, '') + ' Cr';
  if (a >= 1e5) return s + (a / 1e5).toFixed(a >= 1e6 ? 1 : 2).replace(/\.0+$/, '') + ' L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return s + a.toFixed(0);
}

/* ── Rupees in words (Lakh / Crore system, same output as v17) ── */
export function numberToWords(n) {
  n = Math.round(num(n) * 100) / 100;
  if (n === 0) return 'Zero Rupees Only';
  const neg = n < 0; n = Math.abs(n);
  const rupees = Math.floor(n), cents = Math.round((n - rupees) * 100);
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
    'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const chunk = x => x === 0 ? '' : x < 20 ? ones[x] : x < 100 ? tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : '')
    : ones[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' + chunk(x % 100) : '');
  function convert(x) {
    const out = [];
    const crore = Math.floor(x / 1e7), lakh = Math.floor((x % 1e7) / 1e5), th = Math.floor((x % 1e5) / 1000), rest = x % 1000;
    if (crore) out.push((crore >= 100 ? convert(crore) : chunk(crore)) + ' Crore');
    if (lakh) out.push(chunk(lakh) + ' Lakh');
    if (th) out.push(chunk(th) + ' Thousand');
    if (rest) out.push(chunk(rest));
    return out.join(' ');
  }
  let w = (rupees ? convert(rupees) + ' Rupees' : '');
  if (cents) w += (w ? ' and ' : '') + chunk(cents) + ' Cents';
  return (neg ? 'Minus ' : '') + w + ' Only';
}

/* ── CSV / download ── */
export function csvEsc(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCSV(headers, rows) {
  return [headers.map(csvEsc).join(','), ...rows.map(r => r.map(csvEsc).join(','))].join('\r\n');
}
export function download(filename, content, mime = 'text/csv;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([mime.startsWith('text/csv') ? '﻿' + content : content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ── Misc ── */
export function debounce(fn, ms = 200) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export function groupBy(list, f) {
  const m = new Map();
  arr(list).forEach(x => { const k = typeof f === 'function' ? f(x) : x[f]; if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
  return m;
}
export const clone = o => JSON.parse(JSON.stringify(o ?? null));
export const byStr = k => (a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? ''));
export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
}
export function hashColor(str) {
  let h = 0; for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(h) % 360} 62% 56%)`;
}
export function fuzzy(hay, q) {
  if (!q) return true;
  hay = String(hay).toLowerCase();
  return String(q).toLowerCase().split(/\s+/).filter(Boolean).every(t => hay.includes(t));
}
export function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
}
export function lsGet(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }
export function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } }
export function lsRaw(k, d = '') { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
