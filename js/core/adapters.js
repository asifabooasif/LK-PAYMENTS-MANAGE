/* ════════════════════════════════════════════════════════════════════
   ADAPTERS — one interface, two back-ends
   • firebase: modular SDK v10, persistent offline cache (IndexedDB),
     realtime listeners → instant start from cache, live updates.
   • demo: in-browser database (localStorage) for trying the app or
     testing without touching real data.  Open  index.html?demo=1
   ════════════════════════════════════════════════════════════════════ */
import { CONFIG } from '../config.js';
import { clone, lsGet, lsSet } from './utils.js';

const strip = o => JSON.parse(JSON.stringify(o ?? null));

/* ─────────────────────────── FIREBASE ─────────────────────────── */
export async function createFirebaseAdapter() {
  const base = CONFIG.firebaseSdk;
  const [appM, authM, fsM] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`)
  ]);
  const app = appM.getApps().length ? appM.getApp() : appM.initializeApp(CONFIG.firebase);
  const auth = authM.getAuth(app);
  let db;
  try {
    db = fsM.initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() })
    });
  } catch (e) {
    console.warn('Persistent cache unavailable, using memory cache', e);
    db = fsM.getFirestore(app);
  }
  const { doc, collection, onSnapshot, setDoc, deleteDoc, getDoc, getDocs, writeBatch, query, orderBy, limit } = fsM;
  const colRef = c => collection(db, CONFIG.colPrefix + c);

  return {
    kind: 'firebase',
    /* ── auth ── */
    onAuth(cb) { return authM.onAuthStateChanged(auth, cb); },
    async signInGoogle() {
      try { await authM.setPersistence(auth, authM.browserLocalPersistence); } catch { /* ignore */ }
      const p = new authM.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      try { await authM.signInWithPopup(auth, p); }
      catch (e) {
        if (e.code === 'auth/popup-blocked' || e.code === 'auth/cancelled-popup-request') return authM.signInWithRedirect(auth, p);
        throw e;
      }
    },
    async sendLink(email) {
      await authM.sendSignInLinkToEmail(auth, email, { url: location.origin + location.pathname, handleCodeInApp: true });
    },
    async completeLink(getEmail) {
      if (!authM.isSignInWithEmailLink(auth, location.href)) return false;
      const email = await getEmail();
      if (!email) return false;
      await authM.signInWithEmailLink(auth, email, location.href);
      history.replaceState(null, '', location.pathname + location.hash);
      return true;
    },
    signOut() { return authM.signOut(auth); },

    /* ── data ── */
    listen(col, onData, onErr) {
      return onSnapshot(colRef(col), { includeMetadataChanges: false }, snap => {
        const items = snap.docs.map(d => { const x = d.data() || {}; if (!x.id) x.id = d.id; return x; });
        onData(items, { fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
      }, err => onErr && onErr(err));
    },
    put(col, id, data) { return setDoc(doc(colRef(col), id), strip(data)); },
    del(col, id) { return deleteDoc(doc(colRef(col), id)); },
    async batch(ops) {
      for (let i = 0; i < ops.length; i += 450) {
        const b = writeBatch(db);
        ops.slice(i, i + 450).forEach(op => {
          const r = doc(colRef(op.col), op.id);
          op.del ? b.delete(r) : b.set(r, strip(op.data));
        });
        await b.commit();
      }
    },
    async getPath(path) { const s = await getDoc(doc(db, path)); return s.exists() ? s.data() : null; },
    setPath(path, data, merge) { return setDoc(doc(db, path), strip(data), merge ? { merge: true } : undefined); },
    async recent(col, field, n) {
      try {
        const s = await getDocs(query(colRef(col), orderBy(field, 'desc'), limit(n)));
        return s.docs.map(d => Object.assign({ id: d.id }, d.data()));
      } catch (e) {
        console.warn('recent() fallback for', col, e.code);
        const s = await getDocs(query(colRef(col), limit(n)));
        return s.docs.map(d => Object.assign({ id: d.id }, d.data()));
      }
    },
    async all(col) { const s = await getDocs(colRef(col)); return s.docs.map(d => Object.assign({ id: d.id }, d.data())); }
  };
}

/* ─────────────────────────── DEMO ─────────────────────────── */
export async function createDemoAdapter() {
  const KEY = CONFIG.keys.demo;
  let dbState = lsGet(KEY, null);
  if (!dbState) {
    const { buildDemoData } = await import('./demo-seed.js');
    dbState = buildDemoData();
    lsSet(KEY, dbState);
  }
  const listeners = new Map();
  const persist = () => lsSet(KEY, dbState);
  const colObj = c => (dbState.cols[c] ||= {});
  const fire = c => (listeners.get(c) || []).forEach(fn => fn(Object.values(colObj(c)).map(clone), { fromCache: false }));
  let authCb = null;
  const demoUser = { uid: 'demo-owner', email: CONFIG.adminEmail, displayName: 'Demo Owner', photoURL: null };

  return {
    kind: 'demo',
    onAuth(cb) { authCb = cb; setTimeout(() => cb(dbState.signedOut ? null : demoUser), 30); return () => {}; },
    async signInGoogle() { dbState.signedOut = false; persist(); authCb && authCb(demoUser); },
    async sendLink() { throw new Error('Email links are disabled in demo mode'); },
    async completeLink() { return false; },
    async signOut() { dbState.signedOut = true; persist(); authCb && authCb(null); },
    listen(col, onData) {
      if (!listeners.has(col)) listeners.set(col, new Set());
      listeners.get(col).add(onData);
      setTimeout(() => onData(Object.values(colObj(col)).map(clone), { fromCache: false }), 10);
      return () => listeners.get(col).delete(onData);
    },
    async put(col, id, data) { colObj(col)[id] = strip(data); persist(); fire(col); },
    async del(col, id) { delete colObj(col)[id]; persist(); fire(col); },
    async batch(ops) {
      const touched = new Set();
      ops.forEach(op => { op.del ? delete colObj(op.col)[op.id] : (colObj(op.col)[op.id] = strip(op.data)); touched.add(op.col); });
      persist(); touched.forEach(fire);
    },
    async getPath(path) { return clone(dbState.paths[path] || null); },
    async setPath(path, data, merge) { dbState.paths[path] = merge ? Object.assign({}, dbState.paths[path], strip(data)) : strip(data); persist(); },
    async recent(col, field, n) {
      return Object.values(colObj(col)).map(clone).sort((a, b) => String(b[field]).localeCompare(String(a[field]))).slice(0, n);
    },
    async all(col) { return Object.values(colObj(col)).map(clone); },
    reset() { localStorage.removeItem(KEY); location.reload(); }
  };
}
