/* ════════════════════════════════════════════════════════════════════
   DAILY REPORT — a picture-perfect summary for WhatsApp: balances,
   cheques due, holidays, Guardian warnings. Share as image (mobile)
   or download + open WhatsApp Web with the text caption.
   ════════════════════════════════════════════════════════════════════ */
import { page } from '../core/router.js';
import { state, filters, emit, can } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, monthEnd, loadScript, esc, compact } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { toast, actions, card, btn, pageHead, segmented, promptDialog, statusBadge } from '../core/ui.js';
import { save } from '../core/db.js';
import { makeReportTemplate } from '../core/models.js';
import { insights } from './guardian.js';
import * as E from '../core/engine.js';
import * as I from '../core/intel.js';

function cfg() { return filters('daily', { range: 'tomorrow', bank: 'all', from: today(), to: shiftDate(today(), 7), showBanks: true, showCheques: true, showWarnings: true, showWeek: true, showHolidays: true, template: '' }); }
function rangeOf(c) {
  const t = today();
  switch (c.range) {
    case 'today': return [t, t, 'Today'];
    case 'tomorrow': { const n = E.nextBusinessDay(shiftDate(t, 1)); return [shiftDate(t, 1), n, n === shiftDate(t, 1) ? 'Tomorrow' : `Next banking day (${dateFmt(n, 'dow')})`]; }
    case 'week': return [t, shiftDate(t, 6), 'Next 7 days'];
    case 'month': return [t, monthEnd(t), 'Rest of this month'];
    default: return [c.from, c.to, `${dateFmt(c.from, 'short')} – ${dateFmt(c.to, 'short')}`];
  }
}
function data(c) {
  const [from, to, label] = rangeOf(c);
  const inBank = x => c.bank === 'all' || x.bankId === c.bank;
  const due = I.reportFilter(arr(state.data.cheques), false).list.filter(x => E.OPEN.includes(x.status) && inBank(x) && E.effectiveDate(x) >= from && E.effectiveDate(x) <= to).sort((a, b) => a.chequeDate.localeCompare(b.chequeDate) || num(b.amount) - num(a.amount));
  const overdue = I.reportFilter(E.needsApproval(), false).list.filter(x => x.chequeDate < today() && inBank(x));
  const banks = E.banks().filter(b => c.bank === 'all' || b.id === c.bank).map(b => Object.assign({ b }, E.balances(b.id)));
  const week = E.upcoming(7, c.bank);
  const hol = arr(state.data.holidays).filter(h => h.date >= today() && h.date <= shiftDate(today(), 14)).sort((a, b) => a.date.localeCompare(b.date));
  const warn = insights().filter(i => i.level === 'red' || i.level === 'amber').slice(0, 4);
  return { from, to, label, due, overdue, banks, week, hol, warn };
}

function reportCard(c, d) {
  const biz = state.settings?.business?.name || 'Lanka Shoe';
  const tb = sum(d.banks, 'bank'), tk = sum(d.banks, 'book');
  const maxBar = Math.max(1, ...d.banks.map(x => Math.abs(x.bank)));
  return html`<div class="wa-card" id="waCard">
    <div class="wa-head"><div class="wa-logo">${icon('cheque', 22)}</div><div><b>${biz}</b><span>Cheque & bank report</span></div><div class="wa-date"><b>${dateFmt(today(), 'dow')}</b><span>${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div></div>
    ${c.showBanks ? html`<div class="wa-tot"><div><span>Bank balance</span><b>${money(tb)}</b></div><div><span>Book balance</span><b class="${tk < 0 ? 'neg' : ''}">${money(tk)}</b></div></div>
      <div class="wa-banks">${d.banks.map(x => html`<div class="wa-bank"><i style="background:${x.b.color || '#7c5cff'}"></i><span>${x.b.name}</span><div class="wa-bar"><em style="width:${Math.max(3, Math.abs(x.bank) / maxBar * 100)}%;background:${x.b.color || '#7c5cff'}"></em></div><b>${money(x.bank)}</b><small>book ${compact(x.book)}</small></div>`)}</div>` : ''}
    ${c.showCheques ? html`<div class="wa-sec"><div class="wa-sec-h">${icon('calendar', 15)} <b>Clearing — ${d.label}</b><span>${d.due.length} · ${money(sum(d.due, 'amount'))}</span></div>
      ${d.due.length ? html`<table class="wa-tbl">${d.due.slice(0, 18).map(x => html`<tr><td class="mono">#${x.chequeNo}</td><td>${x.payeeName}<small>${E.bankName(x.bankId)} · ${dateFmt(x.chequeDate, 'short')}</small></td><td><span class="wa-st ${x.status}">${x.status === 'approved' ? 'issued' : x.status === 'pending_approval' ? 'pending' : x.status}</span></td><td class="r"><b>${money(x.amount)}</b></td></tr>`)}${d.due.length > 18 ? html`<tr><td colspan="4" class="muted">+${d.due.length - 18} more</td></tr>` : ''}</table>` : html`<p class="wa-none">No cheques clearing in this window ✓</p>`}</div>` : ''}
    ${d.overdue.length ? html`<div class="wa-alert">${icon('alarm', 15)} ${d.overdue.length} overdue cheques awaiting approval · ${money(sum(d.overdue, 'amount'))}</div>` : ''}
    ${c.showWeek ? html`<div class="wa-week">${[0, 1, 2, 3, 4, 5, 6].map(i => { const dd = shiftDate(today(), i); const v = sum(d.week.filter(x => E.effectiveDate(x) === dd), 'amount'); const mx = Math.max(1, ...[0, 1, 2, 3, 4, 5, 6].map(j => sum(d.week.filter(x => E.effectiveDate(x) === shiftDate(today(), j)), 'amount'))); return html`<div class="wa-wd ${E.isBankClosed(dd) ? 'closed' : ''}"><div class="wa-wbar"><em style="height:${v / mx * 100}%"></em></div><b>${v ? compact(v) : '–'}</b><span>${dateFmt(dd, 'dow').split(' ')[0]}</span></div>`; })}</div>` : ''}
    ${c.showHolidays && d.hol.length ? html`<div class="wa-hol">${icon('calendarDays', 14)} ${d.hol.slice(0, 3).map(h => html`<span><b>${dateFmt(h.date, 'short')}</b> ${h.name}</span>`)}</div>` : ''}
    ${c.showWarnings && d.warn.length ? html`<div class="wa-warn">${d.warn.map(w => html`<div class="${w.level}">${icon(w.icon, 14)} ${w.title}</div>`)}</div>` : ''}
    <div class="wa-foot">Generated by ${state.user?.name || ''} · Lanka Shoe Cheque Manager</div>
  </div>`;
}

function caption(c, d) {
  const L = [`*${state.settings?.business?.name || 'Lanka Shoe'} — Cheque report*`, `📅 ${dateFmt(today(), 'long')}`, ''];
  if (c.showBanks) { L.push('*🏦 Balances*'); d.banks.forEach(x => L.push(`• ${x.b.name}: ${money(x.bank)} (book ${money(x.book)})`)); L.push(`*Total:* ${money(sum(d.banks, 'bank'))}`, ''); }
  if (c.showCheques) { L.push(`*🧾 Clearing — ${d.label}* (${d.due.length})`); d.due.slice(0, 25).forEach(x => L.push(`• #${x.chequeNo} ${x.payeeName} — ${money(x.amount)}`)); L.push(`*Total:* ${money(sum(d.due, 'amount'))}`, ''); }
  if (d.overdue.length) L.push(`⚠️ ${d.overdue.length} overdue approvals (${money(sum(d.overdue, 'amount'))})`);
  if (c.showHolidays && d.hol.length) L.push(`🗓 ${d.hol.slice(0, 2).map(h => `${dateFmt(h.date, 'short')} ${h.name}`).join(' · ')}`);
  if (c.showWarnings) d.warn.forEach(w => L.push(`${w.level === 'red' ? '🔴' : '🟠'} ${w.title}`));
  return L.join('\n');
}

function render() {
  const c = cfg(); const d = data(c);
  const tpls = arr(state.data.reportTemplates).filter(t => t.reportType === 'daily_whatsapp');
  return html`
    ${pageHead({ title: 'Daily report', icon: 'whatsapp', sub: 'A shareable picture of today’s position', actions: html`${btn('Copy text', { act: 'wa-copy', ic: 'copy', tone: 'ghost' })}${btn('Download PNG', { act: 'wa-png', ic: 'download', tone: 'ghost' })}${btn('Share to WhatsApp', { act: 'wa-share', ic: 'whatsapp', tone: 'green' })}` })}
    <div class="wa-layout">
      <div class="wa-cfg">${card({ title: 'Options', icon: 'settings', body: html`
        <label class="field"><span>Cheques clearing</span></label>
        ${segmented('r', [{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Next day' }, { value: 'week', label: '7 days' }, { value: 'month', label: 'Month' }, { value: 'custom', label: 'Custom' }], c.range, 'wa-range')}
        ${c.range === 'custom' ? html`<div class="date-range" style="margin-top:8px"><input type="date" value="${c.from}" data-change="wa-from"><span>→</span><input type="date" value="${c.to}" data-change="wa-to"></div>` : ''}
        <label class="field" style="margin-top:12px"><span>Bank</span><select data-change="wa-bank"><option value="all">All banks</option>${E.banks().map(b => html`<option value="${b.id}" ${raw(c.bank === b.id ? 'selected' : '')}>${b.name}</option>`)}</select></label>
        ${[['showBanks', 'Bank balances'], ['showCheques', 'Cheque list'], ['showWeek', '7-day chart'], ['showHolidays', 'Upcoming holidays'], ['showWarnings', 'Guardian warnings']].map(([k, l]) => html`<label class="toggle"><input type="checkbox" data-change="wa-toggle" data-k="${k}" ${raw(c[k] ? 'checked' : '')}><span class="tg"></span><span class="tg-l">${l}</span></label>`)}
        <div class="tpl-row">${tpls.length ? html`<select class="sel" data-change="wa-tpl"><option value="">Templates…</option>${tpls.map(t => html`<option value="${t.id}">${t.name}</option>`)}</select>` : ''}${can('write') ? btn('Save as template', { act: 'wa-save-tpl', size: 'sm', tone: 'ghost', ic: 'save' }) : ''}</div>` })}
        ${card({ title: 'WhatsApp text', icon: 'whatsapp', body: html`<pre class="wa-caption">${caption(c, d)}</pre>` })}
      </div>
      <div class="wa-preview">${reportCard(c, d)}</div>
    </div>`;
}

async function toBlob() {
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js');
  const el = document.getElementById('waCard');
  const canvas = await window.html2canvas(el, { scale: 2, backgroundColor: null, useCORS: true, logging: false });
  return new Promise(r => canvas.toBlob(r, 'image/png'));
}
const fname = () => `cheque-report-${today()}.png`;

page({ id: 'daily', title: 'Daily report', icon: 'whatsapp', group: 'Reports', order: 40, render, keywords: 'whatsapp share image summary' });
actions({
  'wa-range': v => { cfg().range = v; emit('rerender'); },
  'wa-from': v => { cfg().from = v; emit('rerender'); },
  'wa-to': v => { cfg().to = v; emit('rerender'); },
  'wa-bank': v => { cfg().bank = v; emit('rerender'); },
  'wa-toggle': (v, el) => { cfg()[el.dataset.k] = el.checked; emit('rerender'); },
  'wa-tpl': id => { const t = arr(state.data.reportTemplates).find(x => x.id === id); if (t) { Object.assign(cfg(), t.config); emit('rerender'); toast(`Template “${t.name}” applied`, 'success'); } },
  'wa-save-tpl': async () => { const n = await promptDialog({ title: 'Save report template', label: 'Name', value: 'Morning report', required: true }); if (!n) return; const c = Object.assign({}, cfg()); await save('reportTemplates', makeReportTemplate({ name: n, reportType: 'daily_whatsapp', config: c })); toast('Template saved', 'success'); },
  'wa-copy': async () => { try { await navigator.clipboard.writeText(caption(cfg(), data(cfg()))); toast('Copied — paste into WhatsApp', 'success'); } catch { toast('Clipboard blocked by the browser', 'error'); } },
  'wa-png': async () => { toast('Rendering image…', 'info', 1500); const b = await toBlob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = fname(); a.click(); },
  'wa-share': async () => {
    const text = caption(cfg(), data(cfg()));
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
