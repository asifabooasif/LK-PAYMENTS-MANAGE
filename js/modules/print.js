/* ════════════════════════════════════════════════════════════════════
   PRINT DESIGNER — drag-and-drop cheque layout (mm-accurate) with
   bank presets, saved layouts (synced to Firebase settings, so every
   PC prints the same), printer offset calibration, batch printing.
   ════════════════════════════════════════════════════════════════════ */
import { state, byId, can } from '../core/store.js';
import { html, raw, money, num, arr, today, numberToWords, esc } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, modal, promptDialog, selectField } from '../core/ui.js';
import { saveSettings, saveMany } from '../core/db.js';

const BASE = {
  acPayee: { x: 18, y: 10, fs: 11, show: true },
  date: { x: 148, y: 10, fs: 13, show: true, spaced: true, box: 5 },
  payee: { x: 25, y: 30, fs: 15, show: true },
  bearer: { x: 160, y: 30, fs: 10, show: false },
  words1: { x: 25, y: 45, fs: 13, show: true },
  words2: { x: 12, y: 55, fs: 13, show: true },
  amount: { x: 147, y: 43, fs: 13, show: true }
};
const P = (o) => JSON.parse(JSON.stringify(Object.assign({}, BASE, o)));
export const PRESETS = {
  HNB: P({ date: { x: 148, y: 15, fs: 13, show: true, spaced: true, box: 5 }, payee: { x: 25, y: 30, fs: 15, show: true }, words1: { x: 25, y: 45, fs: 14, show: true }, words2: { x: 25, y: 55, fs: 14, show: true }, amount: { x: 148, y: 45, fs: 13, show: true } }),
  NDB: P({ date: { x: 150, y: 20, fs: 13, show: true, spaced: true, box: 5 }, payee: { x: 25, y: 32, fs: 15, show: true }, words1: { x: 25, y: 47, fs: 14, show: true }, words2: { x: 25, y: 57, fs: 14, show: true }, amount: { x: 148, y: 47, fs: 13, show: true } }),
  Sampath: P({ date: { x: 149, y: 16, fs: 13, show: true, spaced: true, box: 5 }, payee: { x: 30, y: 31, fs: 15, show: true }, words1: { x: 30, y: 46, fs: 14, show: true }, words2: { x: 30, y: 56, fs: 14, show: true }, amount: { x: 147, y: 46, fs: 13, show: true } }),
  Commercial: P({ date: { x: 149, y: 15, fs: 13, show: true, spaced: true, box: 5 }, payee: { x: 30, y: 32, fs: 15, show: true }, words1: { x: 30, y: 47, fs: 14, show: true }, words2: { x: 30, y: 57, fs: 14, show: true }, amount: { x: 148, y: 47, fs: 13, show: true } }),
  BOC: P({ date: { x: 148, y: 14, fs: 13, show: true, spaced: true, box: 5 }, payee: { x: 26, y: 31, fs: 15, show: true }, words1: { x: 30, y: 44, fs: 13, show: true }, words2: { x: 14, y: 53, fs: 13, show: true }, amount: { x: 147, y: 45, fs: 13, show: true } }),
  Generic: P({})
};
const LABELS = { acPayee: 'A/C Payee crossing', date: 'Date', payee: 'Payee', bearer: '“Or bearer” strike', words1: 'Amount in words — line 1', words2: 'Amount in words — line 2', amount: 'Amount (figures)' };

function layouts() { return Object.assign({}, PRESETS, state.settings?.printLayouts || {}); }
function guessPreset(bank) {
  if (bank?.printPreset && layouts()[bank.printPreset]) return bank.printPreset;
  const n = `${bank?.bankName || ''} ${bank?.name || ''}`.toLowerCase();
  return Object.keys(layouts()).find(k => n.includes(k.toLowerCase())) || 'Generic';
}
function splitWords(text, max) {
  const words = text.split(' '); let l1 = '';
  while (words.length && (l1 + ' ' + words[0]).trim().length <= max) l1 = (l1 + ' ' + words.shift()).trim();
  return [l1, words.join(' ')];
}
function values(c, cal) {
  const d = String(c.chequeDate || today()).split('-').reverse().join('');
  const words = (c.amountWords || numberToWords(c.amount)).replace(/ Only$/, '') + ' Only';
  const [w1, w2] = splitWords(words, cal._wrap || 52);
  return {
    acPayee: c.crossing === 'open' ? '' : (c.crossing === 'crossed' ? '& Co.' : 'A/C PAYEE ONLY'),
    date: cal.date?.spaced ? d : `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`,
    payee: c.payeeName || '',
    bearer: '──────────',
    words1: w1, words2: w2,
    amount: cal._amt === 'slash' ? `${money(c.amount, { plain: true })}/=` : cal._amt === 'plain' ? money(c.amount, { plain: true }) : `**${money(c.amount, { plain: true })}**`
  };
}
function chequeHTML(c, cal, { grid, bg, editable } = {}) {
  const v = values(c, cal);
  const ox = num(cal._ox), oy = num(cal._oy);
  return `<div class="pc ${grid ? 'grid' : ''} ${bg ? 'bg' : ''}">${bg ? `<svg class="pc-bg" viewBox="0 0 190 85" preserveAspectRatio="none"><g fill="none" stroke="#7c5cff" stroke-width=".3" opacity=".7"><rect x="148" y="9" width="40" height="8" rx="1"/>${[1,2,3,4,5,6,7].map(i => `<line x1="${148 + i * 5}" y1="9" x2="${148 + i * 5}" y2="17"/>`).join('')}<line x1="12" y1="36" x2="182" y2="36"/><line x1="12" y1="50" x2="140" y2="50"/><line x1="12" y1="60" x2="140" y2="60"/><rect x="146" y="41" width="40" height="10" rx="1"/><line x1="12" y1="74" x2="80" y2="74" stroke-dasharray="1 1"/><line x1="130" y1="72" x2="182" y2="72"/></g><text x="12" y="34" font-size="2.6" fill="#7c5cff" opacity=".7">PAY</text><text x="12" y="48" font-size="2.6" fill="#7c5cff" opacity=".7">RUPEES</text><text x="140" y="76" font-size="2.4" fill="#7c5cff" opacity=".7">SIGNATURE</text></svg>` : ''}${Object.keys(BASE).map(k => {
    const e = cal[k]; if (!e || !e.show || !v[k]) return '';
    const cross = k === 'acPayee' && c.crossing !== 'open';
    const inner = k === 'date' && e.spaced ? v.date.split('').map(ch => `<span class="dbox" style="width:${num(e.box) || 5}mm">${esc(ch)}</span>`).join('') : esc(v[k]);
    return `<div class="pe pe-${k} ${editable ? 'edit' : ''} ${cross ? 'cross' : ''}" data-k="${k}" style="left:${e.x + ox}mm;top:${e.y + oy}mm;font-size:${e.fs}pt">${inner}</div>`;
  }).join('')}</div>`;
}

export function openPrintDesigner(ids) {
  const cheques = ids.map(id => byId('cheques', id)).filter(Boolean);
  if (!cheques.length) return toast('Nothing to print', 'warn');
  let idx = 0;
  const bank = byId('banks', cheques[0].bankId);
  let presetKey = guessPreset(bank);
  let cal = JSON.parse(JSON.stringify(layouts()[presetKey]));
  cal._ox = cal._ox || 0; cal._oy = cal._oy || 0; cal._wrap = cal._wrap || 52;
  let selected = 'payee', grid = true, bg = true, dirty = false;

  const m = modal({
    title: cheques.length > 1 ? `Print ${cheques.length} cheques` : `Print cheque #${cheques[0].chequeNo}`, icon: 'printer', size: 'xxl', cls: 'print-modal',
    body: html`<div class="pd">
      <div class="pd-stage"><div class="pd-toolbar">
          ${cheques.length > 1 ? html`<button class="icon-btn" id="pdPrev">${icon('chevronLeft', 16)}</button><span id="pdIdx"></span><button class="icon-btn" id="pdNext">${icon('chevronRight', 16)}</button>` : ''}
          <label class="toggle sm"><input type="checkbox" id="pdGrid" checked><span class="tg"></span><span class="tg-l">Grid</span></label>
          <label class="toggle sm"><input type="checkbox" id="pdBg" checked><span class="tg"></span><span class="tg-l">Cheque outline</span></label>
          <span class="muted small">Drag fields · arrow keys nudge 0.5 mm (Shift = 5 mm)</span></div>
        <div class="pd-paper-wrap" id="pdWrap"><div class="pd-paper" id="pdPaper"></div></div>
      </div>
      <aside class="pd-side">
        <div class="grid-2">${selectField({ label: 'Layout', name: 'preset', id: 'pdPreset', value: presetKey, options: Object.keys(layouts()).map(k => ({ value: k, label: k + (PRESETS[k] ? '' : ' ★') })) })}
          <label class="field"><span>Words per line</span><div class="input-wrap"><input type="number" id="pdWrap2" value="${cal._wrap}" min="20" max="90"></div></label></div>
        <label class="field"><span>Amount style</span><select id="pdAmt"><option value="stars">**125,000.00**</option><option value="slash">125,000.00/=</option><option value="plain">125,000.00</option></select></label>
        <div class="grid-2"><label class="field"><span>Printer offset X (mm)</span><div class="input-wrap"><input type="number" step="0.5" id="pdOx" value="${cal._ox}"></div></label><label class="field"><span>Offset Y (mm)</span><div class="input-wrap"><input type="number" step="0.5" id="pdOy" value="${cal._oy}"></div></label></div>
        <div class="pd-els" id="pdEls"></div>
        <div class="pd-btns"><button class="btn ghost sm" id="pdSaveAs">${icon('save', 15)} Save as new layout</button><button class="btn ghost sm" id="pdSave">${icon('save', 15)} Save layout</button><button class="btn ghost sm" id="pdReset">${icon('rotate', 15)} Reset</button></div>
        <p class="muted small">Layouts are saved to your account, so every computer prints the same way. Print a test on plain paper first and hold it behind a cheque leaf against light.</p>
      </aside></div>`,
    footer: html`<button class="btn ghost" id="pdTest">${icon('file', 16)} Test on plain paper</button><span class="grow"></span><button class="btn ghost" data-close-modal>Close</button><button class="btn primary" id="pdPrint">${icon('printer', 16)} Print ${cheques.length > 1 ? cheques.length + ' cheques' : ''}</button>`
  });

  const paper = m.$('#pdPaper');
  const fit = () => { const w = m.$('#pdWrap').clientWidth - 24; const s = Math.min(2.2, w / (190 * 3.7795)); paper.style.transform = `scale(${s})`; m.$('#pdWrap').style.height = (85 * 3.7795 * s + 24) + 'px'; };
  function drawPaper() {
    paper.innerHTML = chequeHTML(cheques[idx], cal, { grid, bg, editable: true });
    paper.querySelectorAll('.pe').forEach(el => el.classList.toggle('sel', el.dataset.k === selected));
    if (m.$('#pdIdx')) m.$('#pdIdx').textContent = `${idx + 1} / ${cheques.length} · #${cheques[idx].chequeNo}`;
  }
  function drawEls() {
    m.$('#pdEls').innerHTML = Object.keys(BASE).map(k => { const e = cal[k] || (cal[k] = JSON.parse(JSON.stringify(BASE[k]))); return `<div class="pd-el ${k === selected ? 'on' : ''}" data-k="${k}">
      <label class="pd-el-h"><input type="checkbox" data-p="show" ${e.show ? 'checked' : ''}><b>${LABELS[k]}</b></label>
      <div class="pd-el-f"><span>X</span><input type="number" step="0.5" data-p="x" value="${e.x}"><span>Y</span><input type="number" step="0.5" data-p="y" value="${e.y}"><span>pt</span><input type="number" step="0.5" data-p="fs" value="${e.fs}">${k === 'date' ? `<label class="mini"><input type="checkbox" data-p="spaced" ${e.spaced ? 'checked' : ''}> one digit per box · box width <input type="number" step="0.1" data-p="box" value="${num(e.box) || 5}" style="width:64px"> mm</label>` : ''}</div></div>`; }).join('');
  }
  const redraw = () => { drawPaper(); drawEls(); };
  m.$('#pdEls').addEventListener('input', e => {
    const row = e.target.closest('[data-k]'); const p = e.target.dataset.p; if (!row || !p) return;
    const k = row.dataset.k; cal[k][p] = e.target.type === 'checkbox' ? e.target.checked : num(e.target.value); dirty = true; selected = k; drawPaper();
  });
  m.$('#pdEls').addEventListener('click', e => { const row = e.target.closest('[data-k]'); if (row && !e.target.matches('input')) { selected = row.dataset.k; redraw(); } });
  // drag
  let drag = null;
  paper.addEventListener('pointerdown', e => {
    const el = e.target.closest('.pe'); if (!el) return;
    selected = el.dataset.k; const s = paper.getBoundingClientRect().width / 190;
    drag = { k: selected, sx: e.clientX, sy: e.clientY, x: cal[selected].x, y: cal[selected].y, s };
    el.setPointerCapture(e.pointerId); redraw();
  });
  paper.addEventListener('pointermove', e => {
    if (!drag) return;
    cal[drag.k].x = Math.round((drag.x + (e.clientX - drag.sx) / drag.s) * 2) / 2;
    cal[drag.k].y = Math.round((drag.y + (e.clientY - drag.sy) / drag.s) * 2) / 2;
    dirty = true; drawPaper();
  });
  paper.addEventListener('pointerup', () => { if (drag) { drag = null; drawEls(); } });
  const onKey = e => {
    if (!document.body.contains(paper)) return document.removeEventListener('keydown', onKey);
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const st = e.shiftKey ? 5 : .5, d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    if (!d) return; e.preventDefault();
    cal[selected].x = Math.round((cal[selected].x + d[0]) * 2) / 2; cal[selected].y = Math.round((cal[selected].y + d[1]) * 2) / 2; dirty = true; redraw();
  };
  document.addEventListener('keydown', onKey);
  m.$('#pdGrid').onchange = e => { grid = e.target.checked; drawPaper(); };
  m.$('#pdBg').onchange = e => { bg = e.target.checked; drawPaper(); };
  m.$('#pdOx').oninput = e => { cal._ox = num(e.target.value); dirty = true; drawPaper(); };
  m.$('#pdOy').oninput = e => { cal._oy = num(e.target.value); dirty = true; drawPaper(); };
  m.$('#pdAmt').value = cal._amt || 'stars';
  m.$('#pdAmt').onchange = e => { cal._amt = e.target.value; dirty = true; drawPaper(); };
  m.$('#pdWrap2').oninput = e => { cal._wrap = num(e.target.value) || 52; dirty = true; drawPaper(); };
  m.$('#pdPreset').onchange = e => { presetKey = e.target.value; cal = JSON.parse(JSON.stringify(layouts()[presetKey])); cal._ox ||= 0; cal._oy ||= 0; cal._wrap ||= 52; m.$('#pdOx').value = cal._ox; m.$('#pdOy').value = cal._oy; m.$('#pdWrap2').value = cal._wrap; dirty = false; redraw(); };
  m.$('#pdPrev')?.addEventListener('click', () => { idx = (idx - 1 + cheques.length) % cheques.length; drawPaper(); });
  m.$('#pdNext')?.addEventListener('click', () => { idx = (idx + 1) % cheques.length; drawPaper(); });
  const persist = async name => {
    if (!can('write')) return toast('Read-only role', 'error');
    const pl = Object.assign({}, state.settings.printLayouts || {}); pl[name] = JSON.parse(JSON.stringify(cal));
    await saveSettings({ printLayouts: pl }); dirty = false; toast(`Layout “${name}” saved`, 'success');
  };
  m.$('#pdSave').onclick = () => persist(presetKey);
  m.$('#pdSaveAs').onclick = async () => { const n = await promptDialog({ title: 'Save layout as', label: 'Name', value: `${bank?.name || presetKey} (mine)`, required: true }); if (n) { presetKey = n; await persist(n); const sel = m.$('#pdPreset'); if (![...sel.options].some(o => o.value === n)) sel.add(new Option(n + ' ★', n)); sel.value = n; } };
  m.$('#pdReset').onclick = () => { cal = JSON.parse(JSON.stringify(PRESETS[presetKey] || PRESETS.Generic)); cal._ox = 0; cal._oy = 0; cal._wrap = 52; m.$('#pdOx').value = 0; m.$('#pdOy').value = 0; redraw(); };
  m.$('#pdTest').onclick = () => doPrint([cheques[idx]], cal, true);
  m.$('#pdPrint').onclick = async () => {
    if (dirty && can('write')) { const pl = Object.assign({}, state.settings.printLayouts || {}); pl[presetKey] = JSON.parse(JSON.stringify(cal)); saveSettings({ printLayouts: pl }).catch(() => {}); }
    await doPrint(cheques, cal, false);
    if (can('write')) saveMany(cheques.map(c => ({ col: 'cheques', doc: Object.assign(JSON.parse(JSON.stringify(c)), { printedAt: new Date().toISOString() }), summary: `Printed cheque #${c.chequeNo}` })));
  };
  addEventListener('resize', fit);
  redraw(); setTimeout(fit, 30);
}

function doPrint(cheques, cal, test) {
  return new Promise(res => {
    let area = document.getElementById('printArea');
    if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
    area.innerHTML = cheques.map(c => `<div class="print-page">${chequeHTML(c, cal, { grid: test, bg: test })}</div>`).join('');
    const pageStyle = document.createElement('style');
    pageStyle.textContent = '@page { size: 190mm 85mm; margin: 0; }';
    document.head.appendChild(pageStyle);
    document.body.classList.add('printing-cheques');
    const done = () => { document.body.classList.remove('printing-cheques'); area.innerHTML = ''; pageStyle.remove(); removeEventListener('afterprint', done); res(); };
    addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(() => { if (document.body.classList.contains('printing-cheques')) done(); }, 1500); }, 60);
  });
}
