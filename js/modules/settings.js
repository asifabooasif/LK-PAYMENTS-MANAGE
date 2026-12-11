/* ════════════════════════════════════════════════════════════════════
   SETTINGS — business, defaults, Guardian thresholds, AI key (kept on
   this device only), print layouts, appearance, shortcuts, about.
   ════════════════════════════════════════════════════════════════════ */
import { page, setParams } from '../core/router.js';
import { state, can, filters, emit } from '../core/store.js';
import { html, raw, num, lsRaw, setCurrency } from '../core/utils.js';
import { icon } from '../core/icons.js';
import { CONFIG, LIVE_COLLECTIONS } from '../config.js';
import { toast, actions, field, selectField, toggleField, readForm, pageHead, card, btn, tabs, confirmDialog } from '../core/ui.js';
import { saveSettings } from '../core/db.js';

function render(params) {
  const f = filters('settings', { tab: 'business' });
  if (params.tab) { f.tab = params.tab; setTimeout(() => setParams({ tab: '' }), 10); }
  const s = state.settings || {};
  const ro = !can('settings');
  const body = {
    business: card({ title: 'Business', icon: 'briefcase', body: html`<form id="sF" data-sec="business">
      <div class="grid-2">${field({ label: 'Business name', name: 'name', value: s.business?.name })}${field({ label: 'Short initials', name: 'logoInitials', value: s.business?.logoInitials })}</div>
      <div class="grid-2">${field({ label: 'Phone', name: 'phone', value: s.business?.phone })}${field({ label: 'Email', name: 'email', value: s.business?.email })}</div>
      ${field({ label: 'Address', name: 'address', value: s.business?.address })}
      <div class="grid-3">${field({ label: 'Currency symbol', name: 'symbol', value: s.currency?.symbol })}${field({ label: 'Currency code', name: 'code', value: s.currency?.code })}${field({ label: 'Decimals', name: 'decimals', type: 'number', value: s.currency?.decimals, min: 0, max: 3 })}</div>
      ${ro ? '' : btn('Save', { act: 'set-save', id: 'business', tone: 'primary', ic: 'save' })}</form>` }),
    defaults: card({ title: 'Cheque defaults', icon: 'cheque', body: html`<form id="sF" data-sec="defaults">
      <div class="grid-2">${field({ label: 'Leaf number digits', name: 'chequeLeafPad', type: 'number', value: s.defaults?.chequeLeafPad })}${field({ label: 'Default days ahead for new cheques', name: 'chequeDays', type: 'number', value: s.defaults?.chequeDays })}</div>
      <div class="grid-2">${field({ label: 'Reminder days before due', name: 'chequeReminderDays', type: 'number', value: s.defaults?.chequeReminderDays })}${field({ label: 'Bank charge for a bounced cheque', name: 'bounceBankCharge', type: 'number', value: s.defaults?.bounceBankCharge, prefix: 'Rs.', hint: 'Offered automatically when you mark a cheque bounced (0 = never)' })}</div>
      ${ro ? '' : btn('Save', { act: 'set-save', id: 'defaults', tone: 'primary', ic: 'save' })}</form>` }),
    guardian: card({ title: 'Intelligence thresholds', icon: 'shieldCheck', body: html`<form id="sF" data-sec="guardian">
      <div class="grid-2">${field({ label: 'Warn when an issued cheque has not cleared after (days)', name: 'staleFloatingDays', type: 'number', value: s.guardian?.staleFloatingDays })}${field({ label: 'Warn when cheque leaves left ≤', name: 'lowLeaves', type: 'number', value: s.guardian?.lowLeaves })}</div>
      <div class="grid-2">${field({ label: 'Duplicate payment window (days)', name: 'duplicateWindowDays', type: 'number', value: s.guardian?.duplicateWindowDays })}${field({ label: 'Forecast horizon for shortfall alerts (days)', name: 'forecastDays', type: 'number', value: s.guardian?.forecastDays })}</div>
      <div class="grid-2">${field({ label: 'Ask about holds longer than (days)', name: 'holdLongDays', type: 'number', value: s.guardian?.holdLongDays ?? 45 })}${field({ label: 'Ask about handed-over cheques not presented after (days)', name: 'handedLongDays', type: 'number', value: s.guardian?.handedLongDays ?? 30 })}</div>
      <div class="grid-2">${field({ label: 'Cheque validity (days, Sri Lanka = 180)', name: 'chequeValidityDays', type: 'number', value: s.guardian?.chequeValidityDays ?? 180 })}${field({ label: 'Unusual amount = × usual payee amount', name: 'outlierFactor', type: 'number', step: '0.5', value: s.guardian?.outlierFactor ?? 3 })}</div>
      <p class="muted small">Per-bank minimum balances are set on each bank account.</p>
      ${ro ? '' : btn('Save', { act: 'set-save', id: 'guardian', tone: 'primary', ic: 'save' })}</form>` }),
    ai: card({ title: 'AI (statement import + Ask Guardian)', icon: 'sparkles', body: html`<form id="aiF">
      <p class="muted">Your key stays in this browser only — it is never saved to Firebase. Get a free Gemini key at aistudio.google.com.</p>
      <div class="grid-3">${selectField({ label: 'Provider', name: 'provider', value: lsRaw(CONFIG.keys.aiProvider, 'gemini'), options: [{ value: 'gemini', label: 'Google Gemini' }, { value: 'deepseek', label: 'DeepSeek' }] })}
        ${field({ label: 'Model', name: 'model', value: lsRaw(CONFIG.keys.aiModel, 'gemini-2.5-flash'), list: 'aiModels' })}
        ${field({ label: 'API key', name: 'key', type: 'password', value: lsRaw(CONFIG.keys.aiKey, ''), placeholder: 'Paste key' })}</div>
      <datalist id="aiModels"><option value="gemini-2.5-flash"><option value="gemini-2.5-flash-lite"><option value="gemini-2.5-pro"><option value="deepseek-chat"></datalist>
      ${btn('Save on this device', { act: 'ai-save', tone: 'primary', ic: 'save' })} ${btn('Remove key', { act: 'ai-clear', tone: 'ghost' })}</form>` }),
    print: card({ title: 'Saved print layouts', icon: 'printer', body: Object.keys(s.printLayouts || {}).length ? html`<div class="pl-list">${Object.keys(s.printLayouts).map(k => html`<div class="pl"><b>${k}</b>${can('settings') ? btn('', { act: 'pl-del', id: k, ic: 'trash', size: 'xs', tone: 'danger ghost' }) : ''}</div>`)}</div>` : html`<p class="muted">No custom layouts yet. Open any cheque → Print, adjust the fields and press “Save layout”.</p>` }),
    appearance: card({ title: 'Appearance & shortcuts', icon: 'sun', body: html`
      <div class="theme-pick">${[['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']].map(([v, l, ic]) => html`<button class="tp-card ${document.documentElement.dataset.theme === v ? 'on' : ''}" data-act="set-theme" data-id="${v}"><span class="tp-prev ${v}"><i></i><i></i><i></i></span>${icon(ic, 16)} ${l}</button>`)}</div>
      <h4 class="sec-t">${icon('command', 15)} Keyboard shortcuts</h4>
      <div class="kbd-list">${[['Ctrl K or /', 'Search anything'], ['N', 'New cheque'], ['G then D', 'Dashboard'], ['G then C', 'Cheques'], ['G then A', 'Approvals'], ['G then U', 'Upcoming'], ['G then B', 'Banks'], ['G then R', 'Reports'], ['Esc', 'Close dialogs']].map(([k, d]) => html`<div><kbd>${k}</kbd><span>${d}</span></div>`)}</div>` }),
    about: card({ title: 'About', icon: 'info', body: html`<dl class="det-grid">
      <dt>Version</dt><dd>${CONFIG.appVersion}</dd><dt>Mode</dt><dd>${state.mode === 'demo' ? 'Demo (local sample data)' : 'Firebase · ' + CONFIG.firebase.projectId}</dd>
      <dt>Signed in</dt><dd>${state.user?.email} · ${state.role}</dd><dt>Records</dt><dd>${LIVE_COLLECTIONS.map(c => `${c}: ${(state.data[c] || []).length}`).join(' · ')}</dd>
      <dt>Offline</dt><dd>Data is cached on this device; changes made offline upload automatically.</dd></dl>
      ${btn('Check for updates', { act: 'app-update', ic: 'refresh', tone: 'ghost' })}` })
  }[f.tab];
  return html`${pageHead({ title: 'Settings', icon: 'settings', sub: ro ? 'Read-only for your role (AI & appearance are personal)' : '' })}
    ${tabs([{ value: 'business', label: 'Business', icon: 'briefcase' }, { value: 'defaults', label: 'Cheques', icon: 'cheque' }, { value: 'guardian', label: 'Intelligence', icon: 'sparkles' }, { value: 'ai', label: 'AI', icon: 'sparkles' }, { value: 'print', label: 'Print', icon: 'printer' }, { value: 'appearance', label: 'Appearance', icon: 'sun' }, { value: 'about', label: 'About', icon: 'info' }], f.tab, 'set-tab')}
    <div class="tab-body narrow">${body}</div>`;
}

page({ id: 'settings', title: 'Settings', icon: 'settings', group: 'System', order: 90, render, keywords: 'preferences ai key theme' });
actions({
  'set-tab': v => { filters('settings').tab = v; emit('rerender'); },
  'set-save': async sec => {
    const d = readForm(document.getElementById('sF'));
    if (sec === 'business') await saveSettings({ business: { name: d.name, logoInitials: d.logoInitials, phone: d.phone, email: d.email, address: d.address }, currency: { symbol: d.symbol || 'Rs.', code: d.code || 'LKR', decimals: num(d.decimals) } });
    else { const patch = {}; Object.keys(d).forEach(k => patch[k] = num(d[k])); await saveSettings({ [sec]: patch }); }
    setCurrency(state.settings.currency);
    toast('Settings saved', 'success');
  },
  'ai-save': () => { const d = readForm(document.getElementById('aiF')); localStorage.setItem(CONFIG.keys.aiProvider, d.provider); localStorage.setItem(CONFIG.keys.aiModel, d.model || (d.provider === 'deepseek' ? 'deepseek-chat' : 'gemini-2.5-flash')); localStorage.setItem(CONFIG.keys.aiKey, d.key); toast('AI settings saved on this device', 'success'); },
  'ai-clear': () => { localStorage.removeItem(CONFIG.keys.aiKey); toast('Key removed', 'success'); emit('rerender'); },
  'pl-del': async k => { if (!await confirmDialog({ title: `Delete layout “${k}”?`, ok: 'Delete', tone: 'danger' })) return; const pl = Object.assign({}, state.settings.printLayouts); delete pl[k]; state.settings.printLayouts = pl; await saveSettings(); },
  'set-theme': v => { document.documentElement.dataset.theme = v; localStorage.setItem(CONFIG.keys.theme, v); location.reload(); },
  'app-update': async () => { const r = await navigator.serviceWorker?.getRegistration(); if (r) { await r.update(); toast('Checked — if a new version exists you will be prompted', 'info'); } else toast('Service worker not active (open via https)', 'warn'); }
});
