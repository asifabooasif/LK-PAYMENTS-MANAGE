/* ════════════════════════════════════════════════════════════════════
   CALENDAR — month view of cheques + Sri Lanka holidays, yearly
   holiday list, one-click sync with the official gazette list
   (fixes the wrong built-in dates from v17), cheque-load heatmap.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, byId, can, filters, emit } from '../core/store.js';
import { html, raw, money, num, arr, sum, today, shiftDate, dateFmt, monthLabel, shiftMonth, monthStart, monthEnd, parseYmd, isWeekend, compact, addM } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { HOLIDAY_TYPES } from '../config.js';
import { toast, actions, modal, confirmDialog, field, selectField, textareaField, toggleField, readForm, invalid, empty, pageHead, card, btn, kpi, badge, tabs, statusBadge } from '../core/ui.js';
import { save, saveMany, remove, rawBatch } from '../core/db.js';
import { makeHoliday } from '../core/models.js';
import { heatmap } from '../core/charts.js';
import { OFFICIAL_HOLIDAYS, OFFICIAL_SOURCE } from '../core/holidays-data.js';
import * as E from '../core/engine.js';

function monthGrid(ym) {
  const first = parseYmd(ym + '-01');
  const start = shiftDate(ym + '-01', -first.getDay());
  const t = today();
  const cells = [];
  for (let i = 0; i < 42; i++) cells.push(shiftDate(start, i));
  const byDay = {};
  arr(state.data.cheques).forEach(c => { if (c.status !== 'cancelled' && c.status !== 'void') (byDay[c.chequeDate] ||= []).push(c); });
  const maxDay = Math.max(1, ...cells.map(d => sum(byDay[d] || [], 'amount')));
  return html`<div class="cal">
    <div class="cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => html`<span>${d}</span>`)}</div>
    <div class="cal-grid">${cells.map((d, i) => {
      const hs = E.holidaysOn(d), cs = byDay[d] || [];
      const amt = sum(cs, 'amount'), open = cs.filter(c => E.OPEN.includes(c.status));
      const inMonth = d.startsWith(ym);
      return html`<button class="cal-cell ${inMonth ? '' : 'out'} ${d === t ? 'today' : ''} ${isWeekend(d) ? 'wkend' : ''} ${hs.length ? 'hol hol-' + hs[0].type : ''}" style="--i:${i};--load:${amt / maxDay}" data-act="cal-day" data-id="${d}">
        <span class="cd-n">${+d.slice(8)}</span>
        ${hs.length ? html`<span class="cd-h" title="${hs.map(h => h.name).join(', ')}">${hs[0].type === 'poya' ? '●' : '★'} ${hs[0].name.replace(/ Full Moon Poya Day| Day$/g, '')}</span>` : ''}
        ${cs.length ? html`<span class="cd-c"><b>${cs.length}</b> chq</span><span class="cd-a ${open.length ? 'open' : ''}">${compact(amt)}</span>` : ''}
        ${amt ? html`<i class="cd-bar"></i>` : ''}
      </button>`;
    })}</div></div>`;
}

function renderMonth(f) {
  const ym = f.month;
  const ms = ym + '-01', me = monthEnd(ms);
  const cs = arr(state.data.cheques).filter(c => c.chequeDate >= ms && c.chequeDate <= me && c.status !== 'cancelled' && c.status !== 'void');
  const hols = arr(state.data.holidays).filter(h => h.date >= ms && h.date <= me).sort((a, b) => a.date.localeCompare(b.date));
  let bizDays = 0; for (let d = ms; d <= me; d = shiftDate(d, 1)) if (!E.isBankClosed(d)) bizDays++;
  return html`
    <div class="cal-head">
      <button class="icon-btn" data-act="cal-month" data-id="${shiftMonth(ms, -1).slice(0, 7)}">${icon('chevronLeft', 18)}</button>
      <h2>${monthLabel(ym, true)}</h2>
      <button class="icon-btn" data-act="cal-month" data-id="${shiftMonth(ms, 1).slice(0, 7)}">${icon('chevronRight', 18)}</button>
      <button class="btn ghost sm" data-act="cal-month" data-id="${today().slice(0, 7)}">Today</button>
      <span class="grow"></span>
      <span class="muted small">${cs.length} cheques · ${money(sum(cs, 'amount'))} · ${bizDays} banking days</span>
    </div>
    <div class="grid-3-1">
      ${card({ pad: false, body: monthGrid(ym) })}
      <div>
        ${card({ title: 'Holidays this month', icon: 'calendarDays', body: hols.length ? html`<ul class="hol-list">${hols.map(h => html`<li><span class="hd">${dateFmt(h.date, 'dow')}</span><b>${h.name}</b>${badge(HOLIDAY_TYPES[h.type]?.label || h.type, HOLIDAY_TYPES[h.type]?.tone)}</li>`)}</ul>` : empty('No holidays', 'calendar') })}
        ${card({ title: 'Cheques due on closed days', icon: 'alert', body: (() => { const bad = cs.filter(c => E.OPEN.includes(c.status) && E.isBankClosed(c.chequeDate)); return bad.length ? html`<ul class="hol-list">${bad.map(c => html`<li data-act="cheque-open" data-id="${c.id}" class="clickable"><span class="hd">${dateFmt(c.chequeDate, 'short')}</span><b>${c.payeeName}</b><small>clears ${dateFmt(E.effectiveDate(c), 'dow')}</small></li>`)}</ul>` : html`<p class="muted small">None — every open cheque this month lands on a banking day.</p>`; })() })}
      </div>
    </div>`;
}

function renderHolidays(f) {
  const y = f.year;
  const list = arr(state.data.holidays).filter(h => h.date.startsWith(y)).sort((a, b) => a.date.localeCompare(b.date));
  const off = OFFICIAL_HOLIDAYS[y];
  const diff = off ? syncPlan(y) : null;
  const byMonth = {};
  list.forEach(h => (byMonth[h.date.slice(5, 7)] ||= []).push(h));
  return html`
    <div class="cal-head">
      <button class="icon-btn" data-act="cal-year" data-id="${+y - 1}">${icon('chevronLeft', 18)}</button><h2>${y}</h2><button class="icon-btn" data-act="cal-year" data-id="${+y + 1}">${icon('chevronRight', 18)}</button>
      <span class="grow"></span>
      ${can('write') ? btn('Add holiday', { act: 'hol-new', ic: 'plus', tone: 'ghost' }) : ''}
    </div>
    ${off ? html`<div class="sync-banner ${diff.add.length || diff.wrong.length ? 'warn' : 'ok'}">
      ${icon(diff.add.length || diff.wrong.length ? 'alert' : 'shieldCheck', 22)}
      <div><b>${diff.add.length || diff.wrong.length ? `Your ${y} calendar differs from the official list` : `${y} matches the official gazette`}</b>
      <small>${OFFICIAL_SOURCE[y]}${diff.add.length ? ` · ${diff.add.length} missing` : ''}${diff.wrong.length ? ` · ${diff.wrong.length} wrong/outdated entries` : ''}</small></div>
      ${(diff.add.length || diff.wrong.length) && can('write') ? btn('Review & fix', { act: 'hol-sync', id: y, tone: 'primary', ic: 'refresh' }) : ''}
    </div>` : html`<div class="sync-banner"><span>${icon('info', 20)}</span><div><b>No official list bundled for ${y}</b><small>Add holidays manually when the gazette is published.</small></div></div>`}
    <div class="year-grid">${Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map(mm => html`
      <div class="ym"><div class="ym-h">${monthLabel(`${y}-${mm}`).split(' ')[0]}<em>${(byMonth[mm] || []).length}</em></div>
        ${(byMonth[mm] || []).map(h => html`<div class="ym-i hol-${h.type}" ${raw(can('write') ? `data-act="hol-edit" data-id="${h.id}"` : '')}><span>${+h.date.slice(8)}</span><b>${h.name}</b>${h.mercantile ? html`<em title="Mercantile">M</em>` : ''}</div>`)}
      </div>`)}</div>`;
}

function renderHeat() {
  const t = today();
  const amt = {};
  arr(state.data.cheques).forEach(c => { if (!['cancelled', 'void'].includes(c.status)) amt[c.chequeDate] = addM(amt[c.chequeDate] || 0, num(c.amount)); });
  return html`${card({ title: 'Cheque load — past 10 weeks & next 16 weeks', icon: 'grid', body: heatmap({ start: shiftDate(t, -70), weeks: 26, valueFor: d => amt[d] || 0, labelFor: (d, v) => `<b>${dateFmt(d, 'dow')}</b><div>${v ? money(v) : 'No cheques'}</div>${E.holidaysOn(d).map(h => `<div>★ ${h.name}</div>`).join('')}` }) })}
  <p class="muted small">Darker days carry more cheque value. Plan big payments away from heavy days and closed bank days.</p>`;
}

function render(params) {
  const f = filters('calendar', { tab: 'month', month: today().slice(0, 7), year: today().slice(0, 4) });
  if (params.tab) f.tab = params.tab;
  const t = today();
  const next = arr(state.data.holidays).filter(h => h.date >= t).sort((a, b) => a.date.localeCompare(b.date))[0];
  const tomorrowH = E.holidaysOn(shiftDate(t, 1));
  return html`
    ${pageHead({ title: 'Calendar', icon: 'calendar', sub: next ? html`Next holiday: <b>${next.name}</b> · ${dateFmt(next.date, 'dow')}` : 'Sri Lanka banking calendar' })}
    ${tomorrowH.length ? html`<div class="alert-strip amber">${icon('bell', 18)} Tomorrow is <b>${tomorrowH.map(h => h.name).join(' & ')}</b> — banks are closed. Deposit or clear anything urgent today.</div>` : ''}
    ${tabs([{ value: 'month', label: 'Month', icon: 'calendar' }, { value: 'holidays', label: 'Holidays', icon: 'calendarDays' }, { value: 'heat', label: 'Load heatmap', icon: 'grid' }], f.tab, 'cal-tab')}
    <div class="tab-body">${f.tab === 'holidays' ? renderHolidays(f) : f.tab === 'heat' ? renderHeat() : renderMonth(f)}</div>`;
}

/* ── official sync ── */
const norm = s => String(s).toLowerCase().replace(/[^a-z]/g, '').replace(/fullmoonpoyaday|fullmoonpoya|poyaday|poya/g, 'poya').replace(/festivalday|festival|day/g, '');
const sameHol = (d1, n1, d2, n2) => { if (d1 !== d2) return false; const a = norm(n1), b = norm(n2); return a.includes(b.slice(0, 5)) || b.includes(a.slice(0, 5)); };
function syncPlan(y) {
  const off = OFFICIAL_HOLIDAYS[y] || [];
  const mine = arr(state.data.holidays).filter(h => h.date.startsWith(String(y)));
  const add = off.filter(([d, n]) => !mine.some(h => sameHol(h.date, h.name, d, n)));
  const wrong = mine.filter(h => ['builtin', 'official', 'api'].includes(h.source) && !off.some(([d, n]) => sameHol(h.date, h.name, d, n)));
  return { add, wrong };
}
async function syncDialog(y) {
  const { add, wrong } = syncPlan(y);
  const m = modal({
    title: `Sync ${y} with the official list`, icon: 'refresh', size: 'lg', sub: OFFICIAL_SOURCE[y],
    body: html`
      ${add.length ? html`<h4 class="sec-t">${icon('plus', 15)} Add ${add.length} missing</h4><ul class="sync-list">${add.map(([d, n, t]) => html`<li class="add"><span>${dateFmt(d, 'dow')}</span><b>${n}</b>${badge(t, HOLIDAY_TYPES[t].tone)}</li>`)}</ul>` : ''}
      ${wrong.length ? html`<h4 class="sec-t">${icon('trash', 15)} Remove ${wrong.length} wrong / outdated</h4><p class="muted small">These came from the old built-in list and don't match the gazette. Holidays you added yourself are never touched.</p><ul class="sync-list">${wrong.map(h => html`<li class="rm"><span>${dateFmt(h.date, 'dow')}</span><b>${h.name}</b>${badge(h.source, 'gray')}</li>`)}</ul>` : ''}`,
    footer: html`<button class="btn ghost" data-close-modal>Cancel</button><button class="btn primary" id="syGo">${icon('check', 16)} Apply changes</button>`
  });
  m.$('#syGo').onclick = async () => {
    const ops = [
      ...add.map(([date, name, type, merc]) => { const h = makeHoliday({ date, name, type, source: 'official', mercantile: !!merc }); return { col: 'holidays', id: h.id, data: h }; }),
      ...wrong.map(h => ({ col: 'holidays', id: h.id, del: true }))
    ];
    m.close();
    await rawBatch(ops);
    toast(`${y} calendar synced · +${add.length} / −${wrong.length}`, 'success');
  };
}

function holidayForm(id, date) {
  if (!can('write')) return;
  const ex = id ? byId('holidays', id) : null;
  const h = ex ? JSON.parse(JSON.stringify(ex)) : makeHoliday({ date: date || today(), type: 'public' });
  const m = modal({
    title: ex ? 'Edit holiday' : 'Add holiday', icon: 'calendarDays', size: 'sm',
    body: html`<form id="hF">${field({ label: 'Date', name: 'date', type: 'date', value: h.date, required: true })}${field({ label: 'Name', name: 'name', value: h.name, required: true })}
      ${selectField({ label: 'Type', name: 'type', value: h.type, options: Object.entries(HOLIDAY_TYPES).map(([k, v]) => ({ value: k, label: v.label })) })}
      ${toggleField({ label: 'Mercantile holiday', name: 'mercantile', checked: h.mercantile })}${textareaField({ label: 'Notes', name: 'notes', value: h.notes, rows: 2 })}</form>`,
    footer: html`${ex ? btn('Delete', { tone: 'danger ghost', ic: 'trash', attrs: 'id="hDel"' }) : ''}<span class="grow"></span><button class="btn ghost" data-close-modal>Cancel</button>${btn('Save', { tone: 'primary', attrs: 'id="hSave"' })}`
  });
  const F = m.$('#hF');
  m.$('#hSave').onclick = async () => {
    const d = readForm(F);
    if (!d.name) return invalid(F, 'name', 'Name is required');
    m.close(); await save('holidays', makeHoliday(Object.assign({}, h, d, { source: ex ? h.source : 'manual' }))); toast('Holiday saved', 'success');
  };
  m.$('#hDel')?.addEventListener('click', async () => { m.close(); await remove('holidays', h.id); });
}

function dayModal(d) {
  const cs = E.chequesOnDate(d).sort((a, b) => num(b.amount) - num(a.amount));
  const hs = E.holidaysOn(d);
  const adj = arr(state.data.bankAdjustments).filter(a => a.date === d);
  modal({
    title: dateFmt(d, 'long'), icon: 'calendar', size: 'md',
    sub: E.isBankClosed(d) ? html`<span class="txt-amber">Banks closed${hs.length ? ' — ' + hs.map(h => h.name).join(', ') : ' (weekend)'}</span> · next banking day ${dateFmt(E.nextBusinessDay(d), 'dow')}` : 'Banking day',
    body: html`${cs.length ? html`<div class="ap-list compact">${cs.map(c => html`<div class="ap-row" data-act="cheque-open" data-id="${c.id}"><div class="ap-main"><b>${c.payeeName}</b><small class="mono">#${c.chequeNo} · ${E.bankName(c.bankId)}</small></div><div>${statusBadge(c.status)}</div><div class="ap-amt"><b>${money(c.amount)}</b></div></div>`)}</div><div class="sum-line">Total <b>${money(sum(cs, 'amount'))}</b></div>` : empty('No cheques on this day', 'cheque')}
      ${adj.length ? html`<h4 class="sec-t">Adjustments</h4><div class="ap-list compact">${adj.map(a => html`<div class="ap-row" data-act="adj-edit" data-id="${a.id}"><div class="ap-main"><b>${a.reason}</b><small>${E.bankName(a.bankId)}</small></div><div class="ap-amt"><b>${money(E.signed(a), { sign: true })}</b></div></div>`)}</div>` : ''}`,
    footer: html`${can('write') ? html`${btn('Add holiday', { act: 'hol-new-on', id: d, tone: 'ghost', ic: 'calendarDays' })}${btn('Cheque on this day', { act: 'cal-new-cheque', id: d, tone: 'primary', ic: 'plus' })}` : ''}`
  });
}

page({ id: 'calendar', title: 'Calendar', icon: 'calendar', group: 'Setup', order: 30, render, keywords: 'holidays poya sri lanka month' });
actions({
  'cal-tab': v => { filters('calendar').tab = v; setParams({ tab: '' }); },
  'cal-month': v => { filters('calendar').month = v; emit('rerender'); },
  'cal-year': v => { filters('calendar').year = String(v); emit('rerender'); },
  'cal-day': d => dayModal(d),
  'cal-new-cheque': d => { document.querySelector('.modal-layer [data-close]')?.click(); import('./cheques.js').then(m => m.openChequeForm(null, { date: d })); },
  'hol-new': () => holidayForm(),
  'hol-new-on': d => { document.querySelector('.modal-layer [data-close]')?.click(); holidayForm(null, d); },
  'hol-edit': id => holidayForm(id),
  'hol-sync': y => syncDialog(y)
});
export { syncPlan };
