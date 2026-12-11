/* ════════════════════════════════════════════════════════════════════
   APP — boot, sign-in, shell (sidebar, top bar, mobile dock),
   command palette, keyboard shortcuts, service worker.
   ════════════════════════════════════════════════════════════════════ */
import { CONFIG, WORKSPACES } from './config.js';
import { state, on, emit, setRole } from './core/store.js';
import { html, raw, esc, lsRaw, today, fuzzy, money, dateFmt, setCurrency } from './core/utils.js';
import { icon } from './core/icons.js';
import { $, $$, toast, actions, modal, confirmDialog, promptDialog, avatar, closeAllModals, popMenu } from './core/ui.js';
import { createFirebaseAdapter, createDemoAdapter } from './core/adapters.js';
import { setAdapter, adapter, startLive, stopLive, loadSettings, roleFor, registerLogin, allLoaded } from './core/db.js';
import { PAGES, render, go, parseHash } from './core/router.js';
import { needsApproval, autoTransition, totals } from './core/engine.js';

import './modules/dashboard.js';
import './modules/cheques.js';
import './modules/approvals.js';
import './modules/banks.js';
import './modules/books.js';
import './modules/payees.js';
import './modules/adjustments.js';
import './modules/calendar.js';
import './modules/reports.js';
import './modules/reconcile.js';
import './modules/print.js';
import './modules/daily.js';
import './modules/guardian.js';
import './modules/admin.js';
import './modules/settings.js';
import './modules/review.js';
import './modules/notify.js';
import './modules/planner.js';
import './modules/receivables.js';
import './modules/recurring.js';
import './modules/swipe.js';
import './modules/payee-match.js';
import './modules/reports2.js';
import { runRecurring } from './modules/recurring.js';
import { startNotifier } from './modules/notify.js';
import { openChequeForm } from './modules/cheques.js';
import { guardianScan } from './modules/guardian.js';


/* ════════════ THEME ════════════ */
function applyTheme(t) {
  t = t || lsRaw(CONFIG.keys.theme, '') || 'light';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#0b1220' : '#ffffff');
  try { localStorage.setItem(CONFIG.keys.theme, t); } catch { /* */ }
}
applyTheme();

/* ════════════ LOGIN SCREEN ════════════ */
function showLogin(msg, type) {
  $('#app').innerHTML = String(html`
  <div class="login">
    <div class="login-bg"><i></i><i></i><i></i></div>
    <div class="login-card">
      <div class="login-logo">${icon('cheque', 34)}</div>
      <h1>Lanka Shoe</h1>
      <p class="login-tag">Cheques · Banks · Payments</p>
      <button class="btn google" id="gBtn">${icon('google', 20)}<span>Continue with Google</span></button>
      <div class="login-div"><span>or sign in with an email link</span></div>
      <div class="login-row"><input id="mEmail" type="email" placeholder="you@example.com" autocomplete="email"><button class="btn primary" id="mBtn">${icon('send', 16)}</button></div>
      <div class="login-msg ${type || ''}" id="lMsg">${msg || ''}</div>
      <div class="login-foot">Access is limited to authorised emails.<br>Ask <b>${CONFIG.adminEmail}</b> for access.</div>
      <a class="login-demo" href="?demo=1">${icon('play', 14)} Try the demo with sample data</a>
    </div>
    <div class="login-ver">v${CONFIG.appVersion}${state.mode === 'demo' ? ' · DEMO' : ''}</div>
  </div>`);
  const lmsg = (m, t) => { const el = $('#lMsg'); el.textContent = m; el.className = 'login-msg ' + (t || ''); };
  $('#gBtn').onclick = async () => {
    const b = $('#gBtn'); b.disabled = true; b.querySelector('span').textContent = 'Connecting…';
    try { await adapter().signInGoogle(); }
    catch (e) {
      const c = e.code || '';
      lmsg(c === 'auth/unauthorized-domain' ? `Add "${location.hostname}" in Firebase → Authentication → Settings → Authorized domains.`
        : c === 'auth/popup-closed-by-user' ? 'Sign-in window closed. Try again.'
        : c === 'auth/network-request-failed' ? 'Network error — check your connection.' : 'Sign-in failed: ' + (c || e.message), 'err');
      b.disabled = false; b.querySelector('span').textContent = 'Continue with Google';
    }
  };
  const sendLink = async () => {
    const em = $('#mEmail').value.trim().toLowerCase();
    if (!em.includes('@')) return lmsg('Enter a valid email.', 'err');
    try {
      await adapter().sendLink(em);
      localStorage.setItem(CONFIG.keys.magicEmail, em);
      lmsg('Sign-in link sent to ' + em + '. Check your inbox.', 'ok');
    } catch (e) { lmsg('Failed: ' + (e.code || e.message), 'err'); }
  };
  $('#mBtn').onclick = sendLink;
  $('#mEmail').onkeydown = e => { if (e.key === 'Enter') sendLink(); };
}

function showSplash(text) {
  $('#app').innerHTML = `<div class="splash"><div class="splash-logo">${icon('cheque', 40)}</div><div class="splash-t">${esc(text || 'Loading…')}</div><div class="splash-bar"><i></i></div></div>`;
}

/* ════════════ SHELL — 5 workspaces, built around cheques you issue ════════════ */
function wsOf(pageId) {
  const p = PAGES[pageId];
  const direct = WORKSPACES.find(w => w.pages.includes(pageId));
  if (direct) return direct;
  if (pageId?.startsWith('rpt-') || pageId === 'forecast') return WORKSPACES.find(w => w.id === 'intel');
  return WORKSPACES[0];
}
function badgeFor(id) { const p = PAGES[id]; try { return p?.badge ? p.badge() : null; } catch { return null; } }
function wsBadge(ws) { return ws.pages.filter(id => id !== 'notifications').reduce((n, id) => { const b = badgeFor(id); return n + (b && b.tone === 'red' ? b.n : 0); }, 0); }
function subTabsHTML() {
  const cur = parseHash().name, ws = wsOf(cur);
  const tabs = ws.pages.map(id => PAGES[id]).filter(p => p && (!p.perm || state.perms[p.perm]));
  const activeId = cur.startsWith('rpt-') ? 'reports' : cur;
  return html`<div class="subnav-in">${tabs.map(p => { const b = badgeFor(p.id); return html`<a class="sub ${activeId === p.id ? 'on' : ''}" href="#/${p.id}">${icon(p.icon, 16)}<span>${p.navTitle || p.title}</span>${b ? html`<em class="nb ${b.tone || ''}">${b.n}</em>` : ''}</a>`; })}</div>`;
}
function refreshNav() {
  const cur = parseHash().name, ws = wsOf(cur);
  $$('[data-ws]').forEach(a => {
    const w = WORKSPACES.find(x => x.id === a.dataset.ws);
    a.classList.toggle('on', w.id === ws.id);
    const n = wsBadge(w); const em = a.querySelector('.nb');
    if (em) { em.textContent = n; em.style.display = n ? '' : 'none'; }
  });
  const sn = $('#subnav'); if (sn) sn.innerHTML = String(subTabsHTML());
  const nb = $('#bellCount'); if (nb) { import('./modules/notify.js').then(m => { const n = m.unreadCount(); nb.textContent = n > 9 ? '9+' : n; nb.style.display = n ? '' : 'none'; }); }
}
function showShell() {
  const u = state.user;
  const biz = state.settings?.business?.name || 'Lanka Shoe';
  $('#app').innerHTML = String(html`
  <div class="app2" id="shell">
    <header class="hdr">
      <div class="hdr-in">
        <a class="logo" href="#/dashboard"><span class="logo-m">${icon('cheque', 20)}</span><span class="logo-t"><b>${biz}</b><small>Cheque Manager</small></span></a>
        <nav class="ws-nav">${WORKSPACES.filter(w => w.id !== 'admin' || state.perms.settings || state.perms.users || state.perms.write).map(w => html`<a class="ws" data-ws="${w.id}" href="#/${w.pages[0]}">${icon(w.icon, 17)}<span>${w.label}</span><em class="nb red" style="display:none"></em></a>`)}</nav>
        <div class="hdr-r">
          <button class="hdr-search" data-act="palette">${icon('search', 16)}<span>Search</span><kbd>⌘K</kbd></button>
          <span class="sync-pill" id="syncPill"><i></i><span>Connecting…</span></span>
          <button class="icon-btn bell" data-act="nf-panel" title="Notifications">${icon('bell', 19)}<em id="bellCount" class="bell-n" style="display:none"></em></button>
          <button class="me" data-act="me-menu">${u.photo ? raw(`<img class="avatar-img" src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">`) : avatar(u.name, '#1652f0', 34)}</button>
        </div>
      </div>
      <div class="subnav" id="subnav"></div>
    </header>
    <div id="permBar"></div>
    ${state.mode === 'demo' ? html`<div class="demo-bar">${icon('info', 14)} Demo — sample data only in this browser · <a href="./">Exit</a> · <a href="#" data-act="demo-reset">Reset</a></div>` : ''}
    <main class="main" id="main"><div class="view" id="view"><div class="skeleton-page"><i></i><i></i><i></i></div></div></main>
    <button class="fab" data-act="new-cheque" title="Write a cheque (N)">${icon('plus', 24)}<span>Write cheque</span></button>
    <nav class="tabbar">${WORKSPACES.filter(w => w.id !== 'admin').map(w => html`<a data-ws="${w.id}" href="#/${w.pages[0]}">${icon(w.icon, 22)}<span>${w.label === 'Intelligence' ? 'Intel' : w.label}</span><em class="nb red" style="display:none"></em></a>`)}<button data-act="me-menu">${icon('user', 22)}<span>Me</span></button></nav>
  </div>`);
  refreshNav();
}
function updateCrumb() {
  const p = PAGES[parseHash().name] || PAGES.dashboard;
  document.title = (p.title || 'Home') + ' · ' + (state.settings?.business?.name || 'Lanka Shoe');
}
/* ════════════ SYNC PILL ════════════ */
let pillTimer;
on('sync', st => {
  const p = $('#syncPill'); if (!p) return;
  const txt = { saving: 'Saving…', saved: 'Saved', live: 'Live', error: 'Sync issue', offline: 'Offline — changes queued' }[st] || st;
  p.className = 'sync-pill ' + st;
  p.querySelector('span').textContent = !navigator.onLine ? 'Offline' : txt;
  clearTimeout(pillTimer);
  if (st === 'saved') pillTimer = setTimeout(() => { p.className = 'sync-pill live'; p.querySelector('span').textContent = state.mode === 'demo' ? 'Demo' : 'Live'; }, 1600);
});
addEventListener('online', () => { state.online = true; emit('sync', 'live'); toast('Back online — syncing', 'success'); });
addEventListener('offline', () => { state.online = false; emit('sync', 'offline'); toast('You are offline. Changes will sync when you reconnect.', 'warn', 5000); });

/* ════════════ COMMAND PALETTE ════════════ */
function openPalette() {
  if ($('.palette')) return;
  const m = modal({
    title: 'Search', size: 'md', cls: 'palette',
    body: html`<div class="pal-in">${icon('search', 18)}<input id="palQ" placeholder="Type a page, cheque no, payee, bank or amount…" autocomplete="off"></div><div class="pal-res" id="palRes"></div><div class="pal-hint"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>Enter</kbd> open <kbd>Esc</kbd> close</div>`
  });
  const q = m.$('#palQ'), res = m.$('#palRes');
  let items = [], idx = 0;
  const quick = [
    { t: 'New cheque', s: 'Write a cheque', ic: 'plus', run: () => openChequeForm() },
    { t: 'Batch cheque writer', s: 'Write many cheques at once', ic: 'layers', run: () => go('cheques', { batch: 1 }) },
    { t: 'New adjustment', s: 'Bank charge, deposit, transfer…', ic: 'wrench', run: () => go('adjustments', { new: 1 }) },
    { t: 'Import bank statement', s: 'CSV / Excel / AI', ic: 'fileUp', run: () => go('reconcile', { import: 1 }) },
    { t: 'Toggle theme', s: 'Light / dark', ic: 'moon', run: () => actionsMap.theme() }
  ];
  const draw = () => {
    const s = q.value.trim();
    const pages = Object.values(PAGES).filter(p => !p.perm || state.perms[p.perm]).filter(p => fuzzy(p.title + ' ' + (p.group || '') + ' ' + (p.keywords || ''), s))
      .map(p => ({ t: p.title, s: p.group, ic: p.icon, run: () => go(p.id) }));
    let recs = [];
    if (s.length >= 2) {
      const n = s.replace(/[, ]/g, '');
      recs = (state.data.cheques || []).filter(c => fuzzy(`${c.chequeNo} ${c.payeeName} ${c.amount} ${c.memo}`, s) || (Number(n) && Math.abs(Number(c.amount) - Number(n)) < 0.5)).slice(0, 8)
        .map(c => ({ t: `#${c.chequeNo || '—'} · ${c.payeeName}`, s: `${money(c.amount)} · ${dateFmt(c.chequeDate)} · ${c.status}`, ic: 'cheque', run: () => import('./modules/cheques.js').then(m => m.openChequeDetail(c.id)) }));
      recs.push(...(state.data.payees || []).filter(p => fuzzy(p.name + ' ' + p.phone, s)).slice(0, 5).map(p => ({ t: p.name, s: 'Payee', ic: 'user', run: () => go('payees', { id: p.id }) })));
      recs.push(...(state.data.banks || []).filter(b => fuzzy(b.name + ' ' + b.bankName + ' ' + b.accountNo, s)).slice(0, 4).map(b => ({ t: b.name, s: 'Bank account', ic: 'bank', run: () => go('banks', { id: b.id }) })));
    }
    items = [...(s ? [] : quick), ...recs, ...pages.slice(0, s ? 8 : 12), ...(s ? quick.filter(x => fuzzy(x.t, s)) : [])];
    idx = 0;
    res.innerHTML = items.length ? items.map((it, i) => `<button class="pal-item ${i === 0 ? 'on' : ''}" data-i="${i}">${icon(it.ic, 17)}<span><b>${esc(it.t)}</b><em>${esc(it.s || '')}</em></span>${icon('arrowRight', 14)}</button>`).join('') : `<div class="pal-empty">No matches</div>`;
    res.querySelectorAll('.pal-item').forEach(b => b.onclick = () => pick(+b.dataset.i));
  };
  const pick = i => { const it = items[i]; if (!it) return; m.close(); setTimeout(it.run, 50); };
  q.oninput = draw;
  q.onkeydown = e => {
    const els = res.querySelectorAll('.pal-item');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length;
      els.forEach((x, i) => x.classList.toggle('on', i === idx)); els[idx]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
  };
  draw();
  setTimeout(() => q.focus(), 50);
}

/* ════════════ GLOBAL ACTIONS ════════════ */
const actionsMap = {
  go: id => go(id),
  palette: openPalette,
  'new-cheque': () => { if (!state.perms.write) return toast('Read-only role', 'error'); openChequeForm(); },
  theme: () => { applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); showShell(); render(true); updateCrumb(); },
  'me-menu': (id, el) => popMenu(el, [
    { label: `${state.user.name} · ${state.role}`, icon: 'user', disabled: true },
    '-',
    ...WORKSPACES.find(w => w.id === 'admin').pages.map(pid => PAGES[pid]).filter(p => p && (!p.perm || state.perms[p.perm])).map(p => ({ label: p.title, icon: p.icon, onClick: () => go(p.id) })),
    '-',
    { label: document.documentElement.dataset.theme === 'dark' ? 'Light theme' : 'Dark theme', icon: document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', onClick: () => actionsMap.theme() },
    { label: 'Sign out', icon: 'logout', tone: 'danger', onClick: () => actionsMap.signout() }
  ]),
  signout: async () => {
    if (!await confirmDialog({ title: 'Sign out?', message: 'Unsynced changes are kept on this device and will upload next time.', ok: 'Sign out', icon: 'logout' })) return;
    stopLive(); await adapter().signOut();
    try { localStorage.removeItem(CONFIG.keys.accessCache); } catch { /* */ }
    location.hash = '';
  },
  'demo-reset': async () => { if (await confirmDialog({ title: 'Reset demo data?', message: 'All demo changes are lost and fresh sample data is created.', ok: 'Reset', tone: 'danger' })) adapter().reset(); }
};
actions(actionsMap);

document.addEventListener('keydown', e => {
  if (!state.user) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'k') { e.preventDefault(); openPalette(); }
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'n' && !$('.modal-layer')) { e.preventDefault(); actionsMap['new-cheque'](); }
  if (k === '/' ) { e.preventDefault(); openPalette(); }
  if (k === 'g') { window.__g = Date.now(); return; }
  if (window.__g && Date.now() - window.__g < 800) {
    const map = { d: 'dashboard', c: 'cheques', a: 'approvals', b: 'banks', r: 'reports', p: 'payees', u: 'upcoming', i: 'review', h: 'hold', n: 'notifications' };
    if (map[k]) { go(map[k]); window.__g = 0; }
  }
});

/* ════════════ DAILY DUE POPUP (once a day, like v17) ════════════ */
on('perm-denied', () => {
  const el = document.getElementById('permBar'); if (!el) return;
  const cols = [...(state.blockedWrite || []), ...(state.blockedRead || [])];
  el.innerHTML = cols.length ? `<div class="perm-bar">⚠ Firebase security rules are blocking ${[...new Set(cols)].map(c => 'lk_' + c).join(', ')} — changes there are not saved. <a href="#/settings?tab=security">Fix in Settings → Security</a></div>` : '';
});
let popped = false;
function dailyPopup() {
  if (popped) return; popped = true;
  if (state.settings?.notify?.morningBriefing !== false) { import('./modules/notify.js').then(m => { if (!m.maybeBriefing()) legacyPopup(); }); return; }
  legacyPopup();
}
function legacyPopup() {
  const list = needsApproval();
  if (!list.length || !state.perms.approve) return;
  if (lsRaw(CONFIG.keys.popup, '') === today()) return;
  try { localStorage.setItem(CONFIG.keys.popup, today()); } catch { /* */ }
  import('./modules/approvals.js').then(m => m.duePopup(list));
}

/* ════════════ BOOT ════════════ */
let booted = false;
on('route', () => { updateCrumb(); refreshNav(); });
let gTimer;
on('data', col => {
  if (!booted) return;
  refreshNav();
  if (col === 'cheques' && state.loaded.cheques) autoTransition();
  clearTimeout(gTimer); gTimer = setTimeout(() => allLoaded() && guardianScan(), 1500);
});
on('notif', () => refreshNav());
on('settings', () => setCurrency(state.settings?.currency));

async function onUser(u) {
  if (!u) { booted = false; state.user = null; stopLive(); showLogin(); return; }
  showSplash('Verifying access…');
  let role;
  try { role = await roleFor(u.email); }
  catch (e) { showLogin('Could not verify access: ' + e.message, 'err'); return; }
  if (!role) { await adapter().signOut(); showLogin(`Access denied for ${u.email}. Contact the administrator.`, 'err'); return; }
  state.user = { uid: u.uid, email: u.email, name: u.displayName || (u.email || '').split('@')[0], photo: u.photoURL || null };
  setRole(role);
  startLive();                         // cached data paints almost instantly
  await loadSettings();
  setCurrency(state.settings.currency);
  showShell();
  booted = true;
  if (!location.hash) history.replaceState(null, '', '#/dashboard');
  render(true); updateCrumb();
  emit('sync', state.mode === 'demo' ? 'live' : (navigator.onLine ? 'saving' : 'offline'));
  registerLogin(u);
  toast(`Welcome, ${state.user.name.split(' ')[0]}`, 'success');
  const ready = setInterval(() => {
    if (!allLoaded()) return;
    clearInterval(ready);
    if (state.settingsMissing && state.perms?.settings && state.mode !== 'demo') import('./core/db.js').then(d => d.saveSettings({}).catch(() => {}));
    autoTransition(); refreshNav(); guardianScan(); dailyPopup(); startNotifier(); setTimeout(() => runRecurring({ quiet: true }).catch(() => {}), 2500);
    if (state.mode === 'demo') emit('sync', 'live');
  }, 250);
}

async function boot() {
  const demo = new URLSearchParams(location.search).has('demo');
  showSplash('Starting…');
  try {
    setAdapter(demo ? await createDemoAdapter() : await createFirebaseAdapter());
  } catch (e) {
    console.error(e);
    $('#app').innerHTML = String(html`<div class="splash"><div class="splash-logo err">${icon('alert', 40)}</div><div class="splash-t">Could not reach Firebase.<br><small>${e.message}</small></div><button class="btn primary" onclick="location.reload()">Retry</button> <a class="btn ghost" href="?demo=1">Open demo</a></div>`);
    return;
  }
  if (!demo) {
    try {
      await adapter().completeLink(async () => localStorage.getItem(CONFIG.keys.magicEmail) || await promptDialog({ title: 'Confirm your email', label: 'Email used for the sign-in link', type: 'email' }));
      localStorage.removeItem(CONFIG.keys.magicEmail);
    } catch (e) { console.warn('email link', e); }
  }
  adapter().onAuth(onUser);
}

/* Service worker (offline + instant loads) */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            toast('A new version is ready — tap to update', 'info', 10000);
            $('#toasts')?.lastElementChild?.addEventListener('click', () => { nw.postMessage('skipWaiting'); });
          }
        });
      });
    }).catch(e => console.warn('SW', e));
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  });
}

window.LS = { state, go, totals, closeAllModals };
boot();
