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
import { saveSettings, logActivity } from '../core/db.js';
import { rulesText } from '../core/rules.js';

function accHTML(res) {
  if (!res) return '';
  if (res === 'running') return '<p class="muted">Checking every collection…</p>';
  const cell = v => v === true ? '<span class="txt-green">✓ allowed</span>' : v === false ? '<b class="txt-red">✗ blocked</b>' : v === null || v === undefined ? '<span class="muted">—</span>' : `<span class="txt-amber">${String(v).replace(/</g, '&lt;')}</span>`;
  const bad = res.filter(r => r.read === false || r.write === false);
  return `${bad.length ? `<div class="note red">${bad.length} collection(s) blocked — copy the rules below and publish them in Firebase.</div>` : '<div class="note green">All collections work for your account.</div>'}<div class="table-wrap"><table class="dt"><thead><tr><th>Collection</th><th>Read</th><th>Save test</th></tr></thead><tbody>${res.map(r => `<tr><td class="mono">${CONFIG.colPrefix}${r.col}</td><td>${cell(r.read)}</td><td>${cell(r.write)}</td></tr>`).join('')}</tbody></table></div>`;
}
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
    security: html`
      ${(state.blockedRead?.size || state.blockedWrite?.size) ? html`<div class="note red" style="margin-bottom:14px">${icon('alert', 16)} Firebase blocked: ${[...(state.blockedWrite || [])].map(c => CONFIG.colPrefix + c + ' (save)').concat([...(state.blockedRead || [])].map(c => CONFIG.colPrefix + c + ' (read)')).join(', ')} — publish the rules below.</div>` : ''}
      ${card({ title: 'Check database access', icon: 'shieldCheck', sub: `signed in as ${state.user?.email || '—'} · role ${state.role || '—'}`, body: html`
        <p class="muted">Reads one record from every collection and does a harmless save + delete test on the new v20 collections. Shows exactly what your Firebase rules allow.</p>
        <div id="accOut" style="margin-top:12px">${raw(accHTML(f.acc))}</div>
        <div class="ph-actions" style="margin-top:12px">${btn('Run check', { act: 'sec-check', tone: 'primary', ic: 'shieldCheck' })}</div>` })}
      ${card({ title: 'Firestore security rules (v20)', icon: 'shield', sub: 'replace your current rules with these', actions: btn('Copy rules', { act: 'sec-copy', size: 'sm', tone: 'primary', ic: 'copy' }), body: html`
        <ol class="sec-steps"><li>Press <b>Copy rules</b>.</li><li>Firebase console → <b>Firestore Database</b> → <b>Rules</b>.</li><li>Select all, paste, press <b>Publish</b>. Wait about 1 minute.</li><li>Come back and press <b>Run check</b> — everything should be green.</li></ol>
        <pre class="rules-pre" id="rulesPre">${rulesText()}</pre>` })}`,
    controls: html`${card({ title: 'Approval controls', icon: 'shieldCheck', body: html`<form id="sF" data-sec="controls">
      <div class="grid-2">${field({ label: 'Two-person approval for cheques of at least', name: 'approvalLimit', type: 'number', value: s.controls?.approvalLimit || '', prefix: 'Rs.', hint: '0 or blank = off' })}
        <div class="field"><span>Second approver must be</span><div class="sig-pick">${['owner', 'admin', 'manager'].map(r => html`<label class="chip ${(s.controls?.secondApproverRoles || ['owner', 'admin']).includes(r) ? 'on' : ''}"><input type="checkbox" name="role_${r}" ${raw((s.controls?.secondApproverRoles || ['owner', 'admin']).includes(r) ? 'checked' : '')} hidden>${r}</label>`)}</div></div></div>
      ${toggleField({ label: 'Writer cannot approve their own cheque', name: 'blockSelfApproval', checked: !!s.controls?.blockSelfApproval, hint: 'Owner can still override (recorded)' })}
      ${field({ label: 'Authorised signatories (comma separated)', name: 'signatories', value: (s.controls?.signatories || []).join(', '), placeholder: 'e.g. Asif, Rizwan' })}
      ${toggleField({ label: 'Signatory must be picked when issuing', name: 'requireSignatory', checked: !!s.controls?.requireSignatory })}
      ${ro ? '' : btn('Save', { act: 'set-save', id: 'controls', tone: 'primary', ic: 'save' })}</form>` })}
      ${card({ title: 'Close the books', icon: 'lock', body: html`<p class="muted">Lock every cheque and adjustment dated on or before a date — nobody can add, delete or change amounts, dates or payees there. Clearing or bouncing later is still allowed.</p>
        <div class="grid-2" style="margin-top:12px">${field({ label: 'Closed up to (inclusive)', name: 'closedThrough', id: 'ctDate', type: 'date', value: s.accounting?.closedThrough || '' })}<div class="field"><span>&nbsp;</span><div class="ph-actions">${ro ? '' : html`${btn('Save', { act: 'close-save', tone: 'primary', ic: 'lock' })}${btn('Close last month', { act: 'close-last', tone: 'ghost' })}${btn('Re-open', { act: 'close-clear', tone: 'ghost' })}`}</div></div></div>
        ${s.accounting?.closedThrough && state.role === 'owner' ? html`<label class="toggle"><input type="checkbox" data-change="close-unlock" ${raw(state.closeUnlocked ? 'checked' : '')}><span class="tg"></span><span class="tg-l">Unlock for this session only (owner)<small>Edits made while unlocked are recorded in the audit trail</small></span></label>` : ''}` })}`,
    notify: card({ title: 'How we get notified', icon: 'bell', body: html`<form id="sF" data-sec="notify">
      <div class="grid-2">${field({ label: 'Our WhatsApp number (for the morning briefing)', name: 'myWhatsapp', value: s.notify?.myWhatsapp, placeholder: '94771234567' })}${field({ label: 'Morning briefing after (hour, 0–23)', name: 'briefingHour', type: 'number', value: s.notify?.briefingHour ?? 8 })}</div>
      <div class="grid-2">${field({ label: 'Quiet hours from', name: 'quietFrom', type: 'time', value: s.notify?.quietFrom || '21:30' })}${field({ label: 'Quiet hours until', name: 'quietTo', type: 'time', value: s.notify?.quietTo || '07:00' })}</div>
      ${toggleField({ label: 'Show the morning briefing when the app opens', name: 'morningBriefing', checked: s.notify?.morningBriefing !== false })}
      ${toggleField({ label: 'Tell me when teammates approve, clear, hold or change cheques', name: 'teamActivity', checked: s.notify?.teamActivity !== false })}
      <h4 class="sec-t">${icon('zap', 14)} Planning</h4>
      ${toggleField({ label: 'Use each customer’s learned payment delay in forecasts', name: 'useLearnedDelay', checked: s.planning?.useLearnedDelay !== false })}
      ${field({ label: 'Create recurring cheque drafts this many days ahead', name: 'recurringDaysAhead', type: 'number', value: s.planning?.recurringDaysAhead ?? 10 })}
      ${ro ? '' : btn('Save', { act: 'set-save', id: 'notify', tone: 'primary', ic: 'save' })}
      <p class="muted small" style="margin-top:10px">Desktop/phone alerts are switched on per device on the Alerts page.</p></form>` }),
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
    ${tabs([{ value: 'business', label: 'Business', icon: 'briefcase' }, { value: 'defaults', label: 'Cheques', icon: 'cheque' }, { value: 'controls', label: 'Controls', icon: 'lock' }, { value: 'security', label: 'Security', icon: 'shield' }, { value: 'notify', label: 'Notifications', icon: 'bell' }, { value: 'guardian', label: 'Intelligence', icon: 'sparkles' }, { value: 'ai', label: 'AI', icon: 'sparkles' }, { value: 'print', label: 'Print', icon: 'printer' }, { value: 'appearance', label: 'Appearance', icon: 'sun' }, { value: 'about', label: 'About', icon: 'info' }], f.tab, 'set-tab')}
    <div class="tab-body narrow">${body}</div>`;
}

page({ id: 'settings', title: 'Settings', icon: 'settings', group: 'System', order: 90, render, keywords: 'preferences ai key theme' });
actions({
  'set-tab': v => { filters('settings').tab = v; emit('rerender'); },
  'set-save': async sec => {
    const d = readForm(document.getElementById('sF'));
    if (sec === 'business') await saveSettings({ business: { name: d.name, logoInitials: d.logoInitials, phone: d.phone, email: d.email, address: d.address }, currency: { symbol: d.symbol || 'Rs.', code: d.code || 'LKR', decimals: num(d.decimals) } });
    else if (sec === 'controls') await saveSettings({ controls: { approvalLimit: num(d.approvalLimit), secondApproverRoles: ['owner', 'admin', 'manager'].filter(r => d['role_' + r]), blockSelfApproval: !!d.blockSelfApproval, signatories: String(d.signatories || '').split(',').map(x => x.trim()).filter(Boolean), requireSignatory: !!d.requireSignatory, since: state.settings?.controls?.since || new Date().toISOString().slice(0, 10) } });
    else if (sec === 'notify') await saveSettings({ notify: { myWhatsapp: String(d.myWhatsapp || '').replace(/\D/g, ''), briefingHour: num(d.briefingHour), quietFrom: d.quietFrom, quietTo: d.quietTo, morningBriefing: !!d.morningBriefing, teamActivity: !!d.teamActivity }, planning: { useLearnedDelay: !!d.useLearnedDelay, recurringDaysAhead: num(d.recurringDaysAhead) || 10 } });
    else { const patch = {}; Object.keys(d).forEach(k => patch[k] = num(d[k])); await saveSettings({ [sec]: patch }); }
    setCurrency(state.settings.currency);
    toast('Settings saved', 'success');
  },
  'sec-copy': async () => { const R = await import('../core/rules.js'); await navigator.clipboard.writeText(R.rulesText()); toast('Rules copied — paste them in Firebase → Firestore → Rules → Publish', 'success', 6000); },
  'sec-check': async () => {
    const f = filters('settings'); f.acc = 'running'; emit('rerender');
    const { checkAccess } = await import('../core/db.js');
    try { f.acc = await checkAccess(); } catch (e) { f.acc = [{ col: 'error', read: 'error: ' + e.message, write: null }]; }
    emit('rerender'); if (!f.acc.some(r => r.read === false || r.write === false)) emit('perm-denied', { cols: [] });
  },
  'close-save': async () => { const v = document.getElementById('ctDate').value; await saveSettings({ accounting: { closedThrough: v || null } }); logActivity('close', 'settings', '', v ? `Books closed up to ${v}` : 'Books re-opened'); toast(v ? `Books closed up to ${v}` : 'Books re-opened', 'success'); },
  'close-last': async () => { const d = new Date(); d.setDate(0); const v = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); if (!await confirmDialog({ title: `Close the books up to ${v}?`, message: 'Entries dated on or before it become read-only.', ok: 'Close', icon: 'lock' })) return; await saveSettings({ accounting: { closedThrough: v } }); logActivity('close', 'settings', '', `Books closed up to ${v}`); toast(`Books closed up to ${v}`, 'success'); },
  'close-clear': async () => { if (!await confirmDialog({ title: 'Re-open all months?', ok: 'Re-open', tone: 'danger' })) return; await saveSettings({ accounting: { closedThrough: null } }); logActivity('close', 'settings', '', 'Books re-opened'); toast('Books re-opened', 'success'); },
  'close-unlock': (v, el) => { state.closeUnlocked = el.checked; toast(el.checked ? 'Closed months unlocked for this session' : 'Locked again', el.checked ? 'warn' : 'success'); },
  'ai-save': () => { const d = readForm(document.getElementById('aiF')); localStorage.setItem(CONFIG.keys.aiProvider, d.provider); localStorage.setItem(CONFIG.keys.aiModel, d.model || (d.provider === 'deepseek' ? 'deepseek-chat' : 'gemini-2.5-flash')); localStorage.setItem(CONFIG.keys.aiKey, d.key); toast('AI settings saved on this device', 'success'); },
  'ai-clear': () => { localStorage.removeItem(CONFIG.keys.aiKey); toast('Key removed', 'success'); emit('rerender'); },
  'pl-del': async k => { if (!await confirmDialog({ title: `Delete layout “${k}”?`, ok: 'Delete', tone: 'danger' })) return; const pl = Object.assign({}, state.settings.printLayouts); delete pl[k]; state.settings.printLayouts = pl; await saveSettings(); },
  'set-theme': v => { document.documentElement.dataset.theme = v; localStorage.setItem(CONFIG.keys.theme, v); location.reload(); },
  'app-update': async () => { const r = await navigator.serviceWorker?.getRegistration(); if (r) { await r.update(); toast('Checked — if a new version exists you will be prompted', 'info'); } else toast('Service worker not active (open via https)', 'warn'); }
});
