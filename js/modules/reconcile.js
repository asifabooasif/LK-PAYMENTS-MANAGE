/* ════════════════════════════════════════════════════════════════════
   RECONCILE — import bank statements (CSV / Excel / AI), auto-match
   lines to cheques and adjustments, clear cheques from the statement,
   create adjustments for charges in one click, see the difference
   between the bank's closing balance and yours.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, byId, can, filters, emit, me } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, diffDays, fuzzy, loadScript, lsRaw, nowISO, esc } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG } from '../config.js';
import { toast, actions, modal, confirmDialog, choiceDialog, selectField, field, empty, pageHead, card, btn, kpi, table, badge, statusBadge, segmented } from '../core/ui.js';
import { save, saveMany, rawBatch, logActivity } from '../core/db.js';
import { makeBankTransaction, makeBankImport, makeBankAdjustment } from '../core/models.js';
import { adjBadge } from './adjustments.js';
import * as E from '../core/engine.js';

/* ════════════ PARSING ════════════ */
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', q = false;
  const delim = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : (text.split('\n')[0].includes('\t') ? '\t' : ',');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c));
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
export function parseDate(v, order = 'dmy') {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return d.toISOString().slice(0, 10); }
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]*(\d{2,4})/))) { const mo = MONTHS[m[2].toLowerCase().slice(0, 4)] || MONTHS[m[2].toLowerCase().slice(0, 3)]; if (mo) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  if ((m = s.match(/^([A-Za-z]{3,9})[ -](\d{1,2}),?[ -](\d{2,4})/))) { const mo = MONTHS[m[1].toLowerCase().slice(0, 3)]; if (mo) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo).padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) {
    let [a, b, y] = [+m[1], +m[2], m[3]];
    if (y.length === 2) y = '20' + y;
    let d = a, mo = b;
    if (order === 'mdy' || a > 12 && false) { d = b; mo = a; }
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
export function parseAmount(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  let s = String(v).trim();
  if (!s || s === '-') return 0;
  const neg = /^\(.*\)$/.test(s) || /\bdr\b/i.test(s) || /^-/.test(s) || /-$/.test(s);
  s = s.replace(/[^0-9.]/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
}
const fingerprint = (bankId, date, signed, desc) => [bankId, date, Number(signed).toFixed(2), String(desc).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)].join('|');

const FIELD_HINTS = {
  date: ['txn date', 'transaction date', 'value date', 'posting date', 'date', 'tran date', 'trans date'],
  description: ['description', 'narration', 'particulars', 'details', 'remarks', 'transaction details', 'narrative'],
  reference: ['cheque no', 'chq no', 'cheque number', 'reference', 'ref', 'chq/ref', 'instrument', 'doc no'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'dr', 'debit amount', 'paid out', 'payments'],
  credit: ['credit', 'deposit', 'deposits', 'cr', 'credit amount', 'paid in', 'receipts'],
  amount: ['amount', 'transaction amount', 'amt'],
  balance: ['balance', 'running balance', 'closing balance', 'available balance', 'ledger balance']
};
function detectHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = rows[i].map(c => String(c).toLowerCase());
    if (r.some(c => c.includes('date')) && r.some(c => /debit|withdraw|credit|deposit|amount/.test(c))) return i;
  }
  return 0;
}
function guessMap(header) {
  const h = header.map(c => String(c).toLowerCase().trim());
  const map = {};
  Object.entries(FIELD_HINTS).forEach(([k, hints]) => {
    let idx = -1;
    for (const hint of hints) { idx = h.findIndex((c, i) => c === hint && !Object.values(map).includes(i)); if (idx > -1) break; }
    if (idx === -1) for (const hint of hints) { idx = h.findIndex((c, i) => c.includes(hint) && !Object.values(map).includes(i)); if (idx > -1) break; }
    if (idx > -1) map[k] = idx;
  });
  if (map.debit !== undefined && map.credit !== undefined) delete map.amount;
  return map;
}
function rowsToTxns(rows, hdr, map, bankId, order) {
  const out = [];
  rows.slice(hdr + 1).forEach(r => {
    const date = parseDate(r[map.date], order);
    if (!date) return;
    let signed;
    if (map.debit !== undefined || map.credit !== undefined) signed = Math.abs(parseAmount(r[map.credit])) - Math.abs(parseAmount(r[map.debit]));
    else signed = parseAmount(r[map.amount]);
    if (!signed) return;
    const desc = String(r[map.description] ?? '').trim();
    out.push({ date, description: desc, reference: String(r[map.reference] ?? '').trim(), amount: Math.abs(signed), direction: signed > 0 ? 'credit' : 'debit', balanceAfter: map.balance !== undefined && r[map.balance] !== '' ? parseAmount(r[map.balance]) : null, fingerprint: fingerprint(bankId, date, signed, desc) });
  });
  return out;
}
async function readFile(file) {
  const name = file.name.toLowerCase();
  if (/\.(xlsx|xls|xlsm)$/.test(name)) {
    await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).map(r => r.map(c => typeof c === 'number' ? c : String(c).trim())).filter(r => r.some(c => c !== ''));
  }
  return parseCSV(await file.text());
}
async function aiParse(rows, bankId) {
  const key = lsRaw(CONFIG.keys.aiKey, '');
  if (!key) throw new Error('Add an AI key in Settings → AI');
  const provider = lsRaw(CONFIG.keys.aiProvider, 'gemini');
  const model = lsRaw(CONFIG.keys.aiModel, provider === 'deepseek' ? 'deepseek-chat' : 'gemini-2.5-flash');
  const url = provider === 'deepseek' ? 'https://api.deepseek.com/chat/completions' : 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const text = rows.slice(0, 400).map(r => r.join(' | ')).join('\n');
  const prompt = `Extract every bank transaction from this Sri Lankan bank statement. Return ONLY a JSON array, no prose. Each item: {"date":"YYYY-MM-DD","description":"...","reference":"cheque no or ref or empty","debit":number,"credit":number,"balance":number|null}. Dates are day-first. Skip opening/closing balance rows.\n\n${text}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'system', content: 'You extract financial data. Output only valid JSON.' }, { role: 'user', content: prompt }] }) });
  if (!res.ok) throw new Error(`AI ${res.status}: ${(await res.text()).slice(0, 140)}`);
  const j = await res.json();
  const txt = (j.choices?.[0]?.message?.content || '').replace(/```json|```/g, '').trim();
  const arrJ = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1));
  return arrJ.map(x => { const signed = num(x.credit) - num(x.debit); const date = parseDate(x.date); return date && signed ? { date, description: String(x.description || ''), reference: String(x.reference || ''), amount: Math.abs(signed), direction: signed > 0 ? 'credit' : 'debit', balanceAfter: x.balance == null ? null : num(x.balance), fingerprint: fingerprint(bankId, date, signed, x.description || '') } : null; }).filter(Boolean);
}

/* ════════════ IMPORT DIALOG ════════════ */
function openImport(bankId) {
  if (!can('write')) return toast('Read-only role', 'error');
  const banks = E.banks();
  if (!banks.length) return toast('Add a bank first', 'warn');
  let rows = null, hdr = 0, map = {}, parsed = [], fileName = '';
  const m = modal({
    title: 'Import bank statement', icon: 'fileUp', size: 'xl',
    body: html`<div class="grid-3">
        ${selectField({ label: 'Bank account', name: 'bank', id: 'imBank', value: bankId || banks[0].id, options: banks.map(b => ({ value: b.id, label: b.name })) })}
        ${selectField({ label: 'Dates are written as', name: 'order', id: 'imOrder', value: 'dmy', options: [{ value: 'dmy', label: 'Day / Month / Year (Sri Lanka)' }, { value: 'mdy', label: 'Month / Day / Year' }] })}
        <label class="field"><span>Parser</span><div class="seg" id="imMode"><button class="seg-b on" data-m="auto">${icon('table', 15)}Columns</button><button class="seg-b" data-m="ai">${icon('sparkles', 15)}AI</button></div></label>
      </div>
      <div class="file-drop big" id="imDrop">${icon('fileUp', 30)}<b>Drop your statement here</b><span>CSV, Excel (.xlsx / .xls) or text export from HNB, NDB, Sampath, Commercial, BOC…</span><input type="file" id="imFile" accept=".csv,.txt,.xlsx,.xls,.xlsm"></div>
      <div id="imMap"></div><div id="imPrev"></div>`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="imGo" disabled>${icon('download', 16)} Import</button>`
  });
  let mode = 'auto';
  const bankSel = m.$('#imBank'), orderSel = m.$('#imOrder');
  m.$('#imMode').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; mode = b.dataset.m; m.$$('#imMode .seg-b').forEach(x => x.classList.toggle('on', x === b)); if (rows) run(); });
  const drop = m.$('#imDrop'), fileIn = m.$('#imFile');
  drop.onclick = () => fileIn.click();
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
  fileIn.onchange = () => fileIn.files[0] && load(fileIn.files[0]);
  async function load(file) {
    fileName = file.name;
    drop.classList.add('loaded'); drop.querySelector('b').textContent = file.name; drop.querySelector('span').textContent = 'Reading…';
    try { rows = await readFile(file); hdr = detectHeader(rows); map = guessMap(rows[hdr] || []); drop.querySelector('span').textContent = `${rows.length} rows read · header on row ${hdr + 1}`; run(); }
    catch (e) { toast('Could not read file: ' + e.message, 'error'); drop.querySelector('span').textContent = e.message; }
  }
  function drawMap() {
    if (mode === 'ai') { m.$('#imMap').innerHTML = ''; return; }
    const head = rows[hdr] || [];
    const opts = [{ value: '', label: '—' }, ...head.map((h, i) => ({ value: String(i), label: `${String.fromCharCode(65 + i)} · ${String(h).slice(0, 24)}` }))];
    m.$('#imMap').innerHTML = String(html`<h4 class="sec-t">${icon('table', 15)} Columns <small class="muted">auto-detected — adjust if needed</small></h4>
      <div class="map-grid">${field({ label: 'Header row', name: 'hdr', id: 'imHdr', type: 'number', value: hdr + 1, min: 1 })}${['date', 'description', 'reference', 'debit', 'credit', 'amount', 'balance'].map(k => selectField({ label: k[0].toUpperCase() + k.slice(1) + (k === 'amount' ? ' (±)' : ''), name: 'map_' + k, id: 'imMap_' + k, value: map[k] !== undefined ? String(map[k]) : '', options: opts }))}</div>`);
    m.$('#imMap').querySelectorAll('select, input').forEach(el => el.addEventListener('change', () => {
      hdr = Math.max(0, num(m.$('#imHdr').value) - 1);
      if (el.id === 'imHdr') map = guessMap(rows[hdr] || []);
      else { map = {}; ['date', 'description', 'reference', 'debit', 'credit', 'amount', 'balance'].forEach(k => { const v = m.$('#imMap_' + k).value; if (v !== '') map[k] = +v; }); }
      run(true);
    }));
  }
  async function run(skipMap) {
    const bid = bankSel.value;
    if (!skipMap) drawMap();
    if (mode === 'ai') {
      m.$('#imPrev').innerHTML = `<div class="ai-wait">${icon('sparkles', 20)} Reading your statement with AI…<i></i></div>`;
      try { parsed = await aiParse(rows, bid); } catch (e) { m.$('#imPrev').innerHTML = String(html`<div class="note red">${icon('alert', 14)} ${e.message}</div>`); m.$('#imGo').disabled = true; return; }
    } else {
      if (map.date === undefined || (map.debit === undefined && map.credit === undefined && map.amount === undefined)) { m.$('#imPrev').innerHTML = String(html`<div class="note amber">${icon('info', 14)} Pick at least the Date column and Debit/Credit or Amount.</div>`); m.$('#imGo').disabled = true; return; }
      parsed = rowsToTxns(rows, hdr, map, bid, orderSel.value);
    }
    const existing = new Set(arr(state.data.bankTransactions).filter(t => t.bankId === bid).map(t => t.fingerprint));
    parsed.forEach(p => p.dupe = existing.has(p.fingerprint));
    const fresh = parsed.filter(p => !p.dupe);
    const dr = sum(fresh.filter(p => p.direction === 'debit'), 'amount'), cr = sum(fresh.filter(p => p.direction === 'credit'), 'amount');
    const dates = parsed.map(p => p.date).sort();
    m.$('#imPrev').innerHTML = String(html`<h4 class="sec-t">${icon('eye', 15)} Preview</h4>
      <div class="mini-kpis"><div><small>Lines</small><b>${parsed.length}</b></div><div><small>New</small><b class="txt-green">${fresh.length}</b></div><div><small>Already imported</small><b class="muted">${parsed.length - fresh.length}</b></div><div><small>Period</small><b>${dates.length ? dateFmt(dates[0], 'short') + ' → ' + dateFmt(dates[dates.length - 1], 'short') : '—'}</b></div><div><small>Debits</small><b class="txt-red">${money(dr)}</b></div><div><small>Credits</small><b class="txt-green">${money(cr)}</b></div></div>
      <div class="table-wrap prev"><table class="dt"><thead><tr><th>Date</th><th>Description</th><th>Ref</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th><th></th></tr></thead><tbody>${parsed.slice(0, 150).map(p => html`<tr class="${p.dupe ? 'row-dim' : ''}"><td>${dateFmt(p.date)}</td><td>${p.description}</td><td class="mono small">${p.reference}</td><td class="num txt-red">${p.direction === 'debit' ? money(p.amount) : ''}</td><td class="num txt-green">${p.direction === 'credit' ? money(p.amount) : ''}</td><td class="num">${p.balanceAfter !== null ? money(p.balanceAfter) : ''}</td><td>${p.dupe ? badge('duplicate', 'gray') : ''}</td></tr>`)}</tbody></table></div>`);
    m.$('#imGo').disabled = !fresh.length;
    m.$('#imGo').innerHTML = `${icon('download', 16)} Import ${fresh.length} lines`;
  }
  bankSel.addEventListener('change', () => rows && run(true));
  orderSel.addEventListener('change', () => rows && run(true));
  m.$('#imGo').onclick = async () => {
    const bid = bankSel.value;
    const fresh = parsed.filter(p => !p.dupe);
    const dates = fresh.map(p => p.date).sort();
    const withBal = parsed.filter(p => p.balanceAfter !== null);
    const imp = makeBankImport({ bankId: bid, fileName, preset: mode === 'ai' ? 'ai' : 'columns', rowCount: fresh.length, unmatchedCount: fresh.length, statementFrom: dates[0], statementTo: dates[dates.length - 1], statementOpening: withBal[0] ? withBal[0].balanceAfter - (withBal[0].direction === 'credit' ? withBal[0].amount : -withBal[0].amount) : 0, statementClosing: withBal.length ? withBal[withBal.length - 1].balanceAfter : 0 });
    const txs = fresh.map(p => makeBankTransaction(Object.assign({}, p, { importId: imp.id, bankId: bid, dupe: undefined })));
    txs.forEach(t => delete t.dupe);
    m.close();
    await rawBatch([{ col: 'bankImports', id: imp.id, data: imp }, ...txs.map(t => ({ col: 'bankTransactions', id: t.id, data: t }))]);
    logActivity('import', 'bankImports', imp.id, `Imported ${txs.length} statement lines for ${E.bankName(bid)}`);
    filters('reconcile').bank = bid;
    toast(`${txs.length} lines imported — matching…`, 'success');
    setTimeout(() => autoMatch(bid, true), 400);
  };
}

/* ════════════ MATCHING ════════════ */
function usedIds() { return new Set(arr(state.data.bankTransactions).filter(t => t.matchState === 'matched' && t.matchedId).map(t => t.matchedId)); }
export function candidates(t, used = usedIds()) {
  const out = [];
  const desc = (t.description + ' ' + t.reference).toLowerCase();
  if (t.direction === 'debit') {
    arr(state.data.cheques).filter(c => c.bankId === t.bankId && ['approved', 'cleared', 'pending_approval', 'scheduled'].includes(c.status) && Math.abs(num(c.amount) - t.amount) < 0.01 && !used.has(c.id))
      .forEach(c => {
        const dist = Math.abs(diffDays(E.effectiveDate(c), t.date));
        const noHit = c.chequeNo && new RegExp('(^|\\D)0*' + String(+c.chequeNo || c.chequeNo) + '(\\D|$)').test(desc);
        const score = (noHit ? 6 : 0) + Math.max(0, 4 - dist * 0.25) + (c.status === 'approved' ? 1 : 0);
        if (noHit || dist <= 21) out.push({ type: 'cheque', id: c.id, doc: c, score, why: noHit ? 'cheque no. in narration' : `${dist}d from clearing date` });
      });
  }
  arr(state.data.bankAdjustments).filter(a => a.bankId === t.bankId && a.status !== 'bounced' && Math.abs(Math.abs(E.signed(a)) - t.amount) < 0.01 && (E.signed(a) > 0) === (t.direction === 'credit') && !used.has(a.id))
    .forEach(a => { const dist = Math.abs(diffDays(a.date, t.date)); if (dist <= 14) out.push({ type: 'adjustment', id: a.id, doc: a, score: Math.max(0, 5 - dist * 0.35) + (a.reference && desc.includes(String(a.reference).toLowerCase()) ? 4 : 0), why: `${dist}d apart` }); });
  return out.sort((a, b) => b.score - a.score);
}
function matchItems(t, cand, clearToo = true) {
  const tx = Object.assign(JSON.parse(JSON.stringify(t)), { matchState: 'matched', matchedType: cand.type, matchedId: cand.id, matchedAt: nowISO(), matchedBy: me() });
  const items = [{ col: 'bankTransactions', doc: tx, silent: true }];
  if (clearToo && cand.type === 'cheque' && ['approved', 'pending_approval', 'scheduled'].includes(cand.doc.status)) {
    const c = JSON.parse(JSON.stringify(cand.doc));
    if (c.status !== 'approved') { c.approvedAt = c.approvedAt || nowISO(); c.approvedBy = c.approvedBy || me(); }
    c.status = 'cleared'; c.clearedAt = new Date(t.date + 'T12:00:00').toISOString();
    items.push({ col: 'cheques', doc: c, action: 'clear', summary: `Cleared #${c.chequeNo} from bank statement (${dateFmt(t.date)})` });
  }
  if (clearToo && cand.type === 'adjustment' && cand.doc.status === 'floating') {
    const a = JSON.parse(JSON.stringify(cand.doc)); a.status = 'cleared'; a.clearedAt = new Date(t.date + 'T12:00:00').toISOString();
    items.push({ col: 'bankAdjustments', doc: a, summary: `Party cheque cleared from statement: ${a.reason}` });
  }
  return items;
}
async function autoMatch(bankId, quiet) {
  const used = usedIds();
  const items = []; let n = 0;
  arr(state.data.bankTransactions).filter(t => t.matchState === 'unmatched' && (!bankId || t.bankId === bankId)).sort((a, b) => a.date.localeCompare(b.date)).forEach(t => {
    const c = candidates(t, used);
    if (!c.length) return;
    const best = c[0], second = c[1];
    if (best.score >= 3 && (!second || best.score - second.score >= 1.5)) { items.push(...matchItems(t, best)); used.add(best.id); n++; }
  });
  if (items.length) await saveMany(items);
  if (!quiet || n) toast(n ? `Auto-matched ${n} lines` : 'No confident matches found', n ? 'success' : 'info');
  return n;
}

async function manualMatch(txId) {
  const t = byId('bankTransactions', txId); if (!t) return;
  const c = candidates(t);
  const m = modal({
    title: `Match ${t.direction} ${money(t.amount)}`, icon: 'link', size: 'lg', sub: `${dateFmt(t.date)} · ${t.description}`,
    body: html`${c.length ? html`<div class="ap-list">${c.map((x, i) => html`<div class="ap-row ${i === 0 ? 'best' : ''}"><div class="ap-main"><b>${x.type === 'cheque' ? `Cheque #${x.doc.chequeNo} · ${x.doc.payeeName}` : x.doc.reason}</b><small>${x.type === 'cheque' ? statusBadge(x.doc.status) : adjBadge(x.doc)} ${dateFmt(x.doc.chequeDate || x.doc.date)} · ${x.why}</small></div><div class="ap-amt"><b>${money(x.doc.amount)}</b></div><div class="ap-acts">${btn('Match', { act: 'rc-do-match', id: `${t.id}|${x.type}|${x.id}`, size: 'sm', tone: 'primary', ic: 'link' })}</div></div>`)}</div>` : empty('No cheque or adjustment with this exact amount', 'link')}
      <div class="alt-acts">${btn(t.direction === 'debit' ? 'Record as bank charge / withdrawal' : 'Record as deposit / interest', { act: 'rc-create-adj', id: t.id, ic: 'plus' })}${btn('Ignore line', { act: 'rc-ignore', id: t.id, ic: 'eye', tone: 'ghost' })}</div>`
  });
  return m;
}

/* ════════════ PAGE ════════════ */
function render(params) {
  if (params.import) setTimeout(() => { setParams({ import: '' }); openImport(filters('reconcile').bank); }, 30);
  const banks = E.banks(true);
  const busiest = banks.map(b => [b.id, arr(state.data.bankTransactions).filter(t => t.bankId === b.id && t.matchState === 'unmatched').length]).sort((a, b) => b[1] - a[1])[0];
  const f = filters('reconcile', { bank: (busiest && busiest[1] ? busiest[0] : banks[0]?.id) || '', state: 'unmatched', q: '' });
  if (!byId('banks', f.bank)) f.bank = banks[0]?.id || '';
  const txs = arr(state.data.bankTransactions).filter(t => t.bankId === f.bank);
  const list = txs.filter(t => (f.state === 'all' || t.matchState === f.state) && fuzzy(`${t.description} ${t.reference} ${t.amount}`, f.q)).sort((a, b) => b.date.localeCompare(a.date));
  const imports = arr(state.data.bankImports).filter(i => i.bankId === f.bank).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const cnt = s => txs.filter(t => t.matchState === s).length;
  const lastBal = txs.filter(t => t.balanceAfter !== null && t.balanceAfter !== undefined).sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt))).pop();
  const sys = lastBal ? E.statement(f.bank, lastBal.date, lastBal.date)?.closing : null;
  const used = usedIds();
  return html`
    ${pageHead({ title: 'Reconcile', icon: 'link', sub: 'Import statements and tick off every line', actions: html`${can('write') && cnt('unmatched') ? btn('Auto-match', { act: 'rc-auto', ic: 'zap', tone: 'ghost' }) : ''}${can('write') ? btn('Import statement', { act: 'rc-import', ic: 'fileUp', tone: 'primary' }) : ''}` })}
    <div class="toolbar"><select class="sel" data-change="rc-bank">${banks.map(b => html`<option value="${b.id}" ${raw(f.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select>
      ${segmented('s', [{ value: 'unmatched', label: `Unmatched ${cnt('unmatched')}` }, { value: 'matched', label: `Matched ${cnt('matched')}` }, { value: 'ignored', label: `Ignored ${cnt('ignored')}` }, { value: 'all', label: 'All' }], f.state, 'rc-state')}
      <div class="search-box">${icon('search', 16)}<input type="search" id="rcQ" value="${f.q}" placeholder="Search narration…" data-input="rc-q"></div></div>
    <div class="kpi-grid">
      ${kpi({ label: 'Statement lines', value: txs.length, isMoney: false, icon: 'list' })}
      ${kpi({ label: 'Reconciled', value: txs.length ? Math.round((cnt('matched') + cnt('ignored')) / txs.length * 100) : 0, isMoney: false, icon: 'checkCircle', tone: 'green', sub: '% of lines' })}
      ${kpi({ label: 'Bank says', value: lastBal ? lastBal.balanceAfter : 0, icon: 'bank', tone: 'violet', sub: lastBal ? `closing on ${dateFmt(lastBal.date)}` : 'no balance column imported' })}
      ${kpi({ label: 'Difference', value: lastBal && sys !== null ? lastBal.balanceAfter - sys : 0, icon: 'target', tone: lastBal && Math.abs(lastBal.balanceAfter - sys) > 0.5 ? 'red' : 'green', sub: lastBal ? `system ${money(sys)} on that date` : '—' })}
    </div>
    ${card({ pad: false, body: list.length ? html`<div class="rc-list">${list.slice(0, 300).map(t => {
      const best = t.matchState === 'unmatched' ? candidates(t, used)[0] : null;
      const matched = t.matchState === 'matched' ? byId(t.matchedType === 'cheque' ? 'cheques' : 'bankAdjustments', t.matchedId) : null;
      return html`<div class="rc-row ${t.matchState}">
        <div class="rc-d"><b>${dateFmt(t.date, 'short')}</b><small>${t.date.slice(0, 4)}</small></div>
        <div class="rc-desc"><b>${t.description || '—'}</b><small class="mono">${t.reference}</small></div>
        <div class="rc-amt ${t.direction}"><b>${t.direction === 'debit' ? '−' : '+'}${money(t.amount)}</b>${t.balanceAfter !== null && t.balanceAfter !== undefined ? html`<small>bal ${money(t.balanceAfter)}</small>` : ''}</div>
        <div class="rc-m">${t.matchState === 'matched' ? html`<span class="rc-link">${icon('link', 14)} ${matched ? (t.matchedType === 'cheque' ? `#${matched.chequeNo} ${matched.payeeName}` : matched.reason) : 'record deleted'}</span>`
          : t.matchState === 'ignored' ? badge('ignored', 'gray') : best ? html`<span class="rc-sug">${icon('sparkles', 13)} ${best.type === 'cheque' ? `#${best.doc.chequeNo} ${best.doc.payeeName}` : best.doc.reason} <small>(${best.why})</small></span>` : html`<span class="muted small">no candidate</span>`}</div>
        <div class="rc-acts">${can('write') ? (t.matchState === 'unmatched' ? html`${best ? btn('Accept', { act: 'rc-do-match', id: `${t.id}|${best.type}|${best.id}`, size: 'xs', tone: 'primary', ic: 'check' }) : ''}${btn('', { act: 'rc-match', id: t.id, size: 'xs', ic: 'more', title: 'More options' })}` : btn('Undo', { act: 'rc-unmatch', id: t.id, size: 'xs', tone: 'ghost', ic: 'rotate' })) : ''}</div>
      </div>`; })}</div>` : empty(txs.length ? 'Nothing in this view' : 'No statement imported for this bank yet', 'fileUp', can('write') && !txs.length ? btn('Import statement', { act: 'rc-import', tone: 'primary', ic: 'fileUp' }) : '') })}
    ${imports.length ? card({ title: 'Imports', icon: 'history', pad: false, body: table({ id: 'rc-imports', rows: imports, columns: [
      { key: 'createdAt', label: 'Imported', render: i => dateFmt(i.createdAt) }, { key: 'fileName', label: 'File' },
      { key: 'statementFrom', label: 'Period', render: i => `${dateFmt(i.statementFrom, 'short')} → ${dateFmt(i.statementTo, 'short')}` },
      { key: 'rowCount', label: 'Lines', align: 'right' }, { key: 'createdBy', label: 'By' },
      { key: '_a', label: '', sort: false, render: i => can('delete') ? btn('', { act: 'rc-del-import', id: i.id, ic: 'trash', size: 'xs', tone: 'danger ghost', title: 'Delete this import' }) : '' }
    ] }) }) : ''}`;
}

page({ id: 'reconcile', title: 'Reconcile', icon: 'link', group: 'Money', order: 40, render, keywords: 'statement import csv excel match',
  badge: () => { const n = arr(state.data.bankTransactions).filter(t => t.matchState === 'unmatched').length; return n ? { n, tone: 'blue' } : null; } });
actions({
  'rc-import': () => openImport(filters('reconcile').bank),
  'rc-auto': () => autoMatch(filters('reconcile').bank),
  'rc-bank': v => { filters('reconcile').bank = v; emit('rerender'); },
  'rc-state': v => { filters('reconcile').state = v; emit('rerender'); },
  'rc-q': v => { filters('reconcile').q = v; emit('rerender'); },
  'rc-match': id => manualMatch(id),
  'rc-do-match': async p => {
    const [txId, type, id] = p.split('|');
    const t = byId('bankTransactions', txId); const doc = byId(type === 'cheque' ? 'cheques' : 'bankAdjustments', id);
    if (!t || !doc) return;
    document.querySelectorAll('.modal-layer [data-close]').forEach(b => b.click());
    await saveMany(matchItems(t, { type, id, doc }));
    toast(type === 'cheque' && doc.status !== 'cleared' ? `Matched — cheque #${doc.chequeNo} marked cleared` : 'Matched', 'success');
  },
  'rc-unmatch': async id => { const t = JSON.parse(JSON.stringify(byId('bankTransactions', id))); Object.assign(t, { matchState: 'unmatched', matchedType: null, matchedId: null, matchedAt: null, matchedBy: null }); await save('bankTransactions', t, { silent: true }); },
  'rc-ignore': async id => { document.querySelectorAll('.modal-layer [data-close]').forEach(b => b.click()); const t = JSON.parse(JSON.stringify(byId('bankTransactions', id))); t.matchState = 'ignored'; t.matchedBy = me(); t.matchedAt = nowISO(); await save('bankTransactions', t, { silent: true }); },
  'rc-create-adj': async id => {
    const t = byId('bankTransactions', id);
    const d = t.description.toLowerCase();
    const guess = t.direction === 'debit' ? (/withdraw|atm|cash/.test(d) ? 'withdrawal' : 'bank_charge') : (/interest/.test(d) ? 'interest' : 'deposit');
    const r = await choiceDialog({ title: `Record ${money(t.amount)} as…`, message: t.description, options: (t.direction === 'debit' ? [['bank_charge', 'Bank charge', 'bank'], ['withdrawal', 'Withdrawal', 'upload'], ['custom', 'Other (custom)', 'tag']] : [['deposit', 'Deposit', 'download'], ['interest', 'Interest', 'coins'], ['custom', 'Other (custom)', 'tag']]).map(([v, l, ic]) => ({ value: v, label: l, icon: ic, tone: v === guess ? 'primary' : '' })),
      extra: html`<label class="field" style="margin-top:12px"><span>Reason</span><input data-extra="reason" value="${t.description.slice(0, 80)}"></label>` });
    if (!r) return;
    document.querySelectorAll('.modal-layer [data-close]').forEach(b => b.click());
    const a = makeBankAdjustment({ bankId: t.bankId, date: t.date, type: r.value, direction: t.direction, amount: t.amount, reason: r.extra.reason || t.description, reference: t.reference || 'STMT-' + t.date });
    if (r.value === 'custom') a.customName = 'Statement item';
    const tx = Object.assign(JSON.parse(JSON.stringify(t)), { matchState: 'matched', matchedType: 'adjustment', matchedId: a.id, matchedAt: nowISO(), matchedBy: me() });
    await saveMany([{ col: 'bankAdjustments', doc: a, summary: `From statement: ${a.reason} ${money(a.amount)}` }, { col: 'bankTransactions', doc: tx, silent: true }]);
    toast('Adjustment created and matched', 'success');
  },
  'rc-del-import': async id => {
    const imp = byId('bankImports', id);
    const txs = arr(state.data.bankTransactions).filter(t => t.importId === id);
    if (!await confirmDialog({ title: 'Delete this import?', message: `${imp.fileName} — ${txs.length} statement lines are removed. Cheques already cleared stay cleared.`, ok: 'Delete', tone: 'danger' })) return;
    await rawBatch([{ col: 'bankImports', id, del: true }, ...txs.map(t => ({ col: 'bankTransactions', id: t.id, del: true }))]);
    toast('Import deleted', 'success');
  }
});
export { openImport };
