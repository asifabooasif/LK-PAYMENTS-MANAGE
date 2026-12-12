/* ════════════════════════════════════════════════════════════════════
   Lanka Shoe — Cheque & Payments Manager v18
   CONFIG — same Firebase project + same data paths as v17, so every
   existing record loads unchanged.
   ════════════════════════════════════════════════════════════════════ */

export const CONFIG = {
  firebase: {
    apiKey:            "AIzaSyB-WYN8Q0vW80_Wce8r7wFGp3eWqicBq7o",
    authDomain:        "lk-payments-manage.firebaseapp.com",
    projectId:         "lk-payments-manage",
    storageBucket:     "lk-payments-manage.firebasestorage.app",
    messagingSenderId: "70166701804",
    appId:             "1:70166701804:web:d242afb7026648d525a7c9"
  },
  firebaseSdk:    "https://www.gstatic.com/firebasejs/10.12.2",
  adminEmail:     "asifabooasif@gmail.com",
  settingsPath:   "lk/settings",
  accessPath:     "lk/access",
  usersCol:       "lk_users",
  colPrefix:      "lk_",
  appName:        "Lanka Shoe",
  appVersion:     "20.2.0",
  /* localStorage keys — v17 keys are re-used where data must carry over */
  keys: {
    accessCache: "lankashoe_v17_access",
    snooze:      "lankashoe_v17_snooze",
    popup:       "lankashoe_v17_last_popup",
    magicEmail:  "lankashoe_magic_email",
    aiKey:       "lankashoe_ai_key_v3",
    aiProvider:  "lankashoe_ai_provider",
    aiModel:     "lankashoe_ai_model",
    theme:       "lankashoe_v18_theme",
    sidebar:     "lankashoe_v18_sidebar",
    demo:        "lankashoe_v18_demo_db",
    guardianSeen:"lankashoe_v18_guardian_seen",
    notifSeen:   "lankashoe_v19_notif_seen",
    notifOn:     "lankashoe_v19_notif_on",
    notifSent:   "lankashoe_v19_notif_sent"
  },
  accessCacheMs: 5 * 60 * 1000
};

/* Collections kept live (realtime listeners + offline cache). */
export const LIVE_COLLECTIONS = [
  'banks', 'chequeBooks', 'payees', 'cheques', 'bankAdjustments',
  'holidays', 'numberSequences', 'reportTemplates', 'bankImports', 'bankTransactions', 'reviews', 'receivables', 'recurring'
];

/* Heavy log collections — loaded on demand with a limit (v17 loaded
   all of them at boot, which is what made it slow). */
export const LOG_COLLECTIONS = {
  activityLog:  { orderBy: 'at',        limit: 400 },
  auditTrail:   { orderBy: 'at',        limit: 400 },
  loginHistory: { orderBy: 'at',        limit: 300 },
  trash:        { orderBy: 'deletedAt', limit: 500 }
};

export const ROLES = {
  owner:   { level: 100, label: 'Owner',   perms: { write: true,  approve: true,  delete: true,  users: true,  settings: true  } },
  admin:   { level: 90,  label: 'Admin',   perms: { write: true,  approve: true,  delete: true,  users: true,  settings: true  } },
  manager: { level: 70,  label: 'Manager', perms: { write: true,  approve: true,  delete: true,  users: false, settings: false } },
  editor:  { level: 50,  label: 'Editor',  perms: { write: true,  approve: true,  delete: false, users: false, settings: false } },
  accountant: { level: 20, label: 'Accountant', perms: { write: false, approve: false, delete: false, users: false, settings: false } },
  viewer:  { level: 10,  label: 'Viewer',  perms: { write: false, approve: false, delete: false, users: false, settings: false } }
};

export const CHEQUE_STATUS = {
  draft:            { label: 'Draft',      tone: 'gray'   },
  scheduled:        { label: 'Scheduled',  tone: 'blue'   },
  pending_approval: { label: 'Pending',    tone: 'amber'  },
  approved:         { label: 'Approved',   tone: 'violet' },
  cleared:          { label: 'Cleared',    tone: 'green'  },
  bounced:          { label: 'Bounced',    tone: 'red'    },
  stopped:          { label: 'Stopped',    tone: 'amber'  },
  void:             { label: 'Void',       tone: 'gray'   },
  cancelled:        { label: 'Cancelled',  tone: 'gray'   },
  reissued:         { label: 'Reissued',   tone: 'violet' },
  settled:          { label: 'Settled directly', tone: 'teal' }
};

/* Settlement methods for cheques paid to the payee directly (not through the bank) */
export const SETTLE_METHODS = {
  cash:     { label: 'Cash',               icon: 'coins',  fromBank: false },
  transfer: { label: 'Bank transfer',      icon: 'swap',   fromBank: true  },
  online:   { label: 'Online / CEFT',      icon: 'zap',    fromBank: true  },
  cheque:   { label: 'Replaced by another cheque', icon: 'cheque', fromBank: false },
  goods:    { label: 'Set off / goods',    icon: 'tag',    fromBank: false }
};

/* Workspaces — the app is organised around cheques WE ISSUE */
export const WORKSPACES = [
  { id: 'home',    label: 'Home',         icon: 'dashboard', pages: ['dashboard', 'notifications'] },
  { id: 'cheques', label: 'Cheques',      icon: 'cheque',    pages: ['cheques', 'approvals', 'swipe', 'hold', 'upcoming', 'recurring', 'calendar', 'payees', 'payee-match', 'books'] },
  { id: 'banks',   label: 'Banks',        icon: 'bank',      pages: ['banks', 'receivables', 'planner', 'forecast', 'statement', 'reconcile', 'adjustments'] },
  { id: 'intel',   label: 'Intelligence', icon: 'sparkles',  pages: ['review', 'guardian', 'reports', 'daily'] },
  { id: 'admin',   label: 'Admin',        icon: 'settings',  pages: ['settings', 'users', 'audit', 'trash', 'sequences', 'backup'] }
];

export const PAYEE_TYPES = {
  supplier: { label: 'Supplier', icon: 'factory' },
  customer: { label: 'Customer', icon: 'user' },
  employee: { label: 'Employee', icon: 'briefcase' },
  other:    { label: 'Other',    icon: 'tag' }
};

export const ADJUSTMENT_TYPES = {
  bank_charge:  { label: 'Bank Charge',            icon: 'bank',     dir: 'debit'  },
  interest:     { label: 'Interest Credit',        icon: 'coins',    dir: 'credit' },
  deposit:      { label: 'Cash / Cheque Deposit',  icon: 'download', dir: 'credit' },
  withdrawal:   { label: 'Cash Withdrawal',        icon: 'upload',   dir: 'debit'  },
  party_cheque: { label: 'Party Cheque Deposit',   icon: 'scroll',   dir: 'credit' },
  transfer:     { label: 'Internal Bank Transfer', icon: 'swap',     dir: 'debit'  },
  custom:       { label: 'Custom Category',        icon: 'tag',      dir: 'debit'  },
  /* legacy types still present in old data */
  correction:   { label: 'Correction',             icon: 'wrench',   dir: 'debit',  legacy: true },
  other:        { label: 'Other',                  icon: 'dot',      dir: 'debit',  legacy: true },
  transfer_out: { label: 'Transfer Out',           icon: 'upload',   dir: 'debit',  legacy: true },
  transfer_in:  { label: 'Transfer In',            icon: 'download', dir: 'credit', legacy: true }
};

export const LEAF_STATUS = ['available', 'printed', 'used', 'spoiled', 'void', 'lost'];

export const HOLIDAY_TYPES = {
  poya:   { label: 'Poya',   tone: 'amber'  },
  public: { label: 'Public', tone: 'violet' },
  bank:   { label: 'Bank',   tone: 'blue'   }
};
