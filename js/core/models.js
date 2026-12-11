/* ════════════════════════════════════════════════════════════════════
   MODELS — schema factories. Field names are IDENTICAL to v17 so every
   existing Firestore document is read and written without migration.
   New optional fields added in v18 are marked  (v18).
   ════════════════════════════════════════════════════════════════════ */
import { uid, num, arr, today, nowISO, numberToWords } from './utils.js';
import { PAYEE_TYPES } from '../config.js';
import { state, me } from './store.js';

const env = seed => ({
  createdAt: seed.createdAt || nowISO(),
  createdBy: seed.createdBy || me(),
  updatedAt: seed.updatedAt || nowISO(),
  updatedBy: seed.updatedBy || me()
});
const keepExtra = (seed, base) => Object.assign({}, seed, base); // never drop unknown legacy fields

export function makeBank(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    name: String(seed.name || ''),
    bankName: String(seed.bankName || ''),
    branch: String(seed.branch || ''),
    accountNo: String(seed.accountNo || ''),
    accountType: seed.accountType || 'current',
    swift: String(seed.swift || ''),
    openingBalance: num(seed.openingBalance),
    openingDate: seed.openingDate || today(),
    coaAccountId: seed.coaAccountId || null,
    color: seed.color || '#7c3aed',
    notes: String(seed.notes || ''),
    active: seed.active !== false,
    minBalance: num(seed.minBalance),             // (v18) Guardian alert threshold
    printPreset: seed.printPreset || '',          // (v18) default cheque print layout
    ...env(seed)
  });
}

export function makeLeaves(serialStart, serialEnd, pad) {
  const s = parseInt(serialStart, 10), e = parseInt(serialEnd, 10);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s || e - s > 2000) return [];
  const out = [];
  for (let n = s; n <= e; n++) out.push({ serial: String(n).padStart(pad, '0'), status: 'available', chequeId: null, note: '' });
  return out;
}

export function makeChequeBook(seed = {}) {
  const serialStart = String(seed.serialStart || '000001');
  const serialEnd = String(seed.serialEnd || '000001');
  const pad = num(seed.pad) || serialStart.length || 6;
  return keepExtra(seed, {
    id: seed.id || uid(),
    bankId: seed.bankId || '',
    bookNo: String(seed.bookNo || ''),
    serialStart, serialEnd, pad,
    leaves: Array.isArray(seed.leaves) ? seed.leaves : makeLeaves(serialStart, serialEnd, pad),
    active: seed.active !== false,
    notes: String(seed.notes || ''),
    ...env(seed)
  });
}

export function makePayee(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    type: PAYEE_TYPES[seed.type] ? seed.type : 'supplier',
    name: String(seed.name || ''),
    phone: String(seed.phone || ''),
    email: String(seed.email || ''),
    address: String(seed.address || ''),
    accountNo: String(seed.accountNo || ''),
    defaultBankId: seed.defaultBankId || null,
    monthlyLimit: num(seed.monthlyLimit),          // (v20) warn above this per month
    lastChequeAmount: num(seed.lastChequeAmount),
    lastChequeDate: seed.lastChequeDate || null,
    totalPaid: num(seed.totalPaid),
    chequeCount: num(seed.chequeCount),
    notes: String(seed.notes || ''),
    active: seed.active !== false,
    ...env(seed)
  });
}

export function makeCheque(seed = {}) {
  const amount = num(seed.amount);
  return keepExtra(seed, {
    id: seed.id || uid(),
    chequeNo: String(seed.chequeNo || ''),
    bankId: seed.bankId || '',
    bookId: seed.bookId || '',
    leafId: seed.leafId !== undefined ? seed.leafId : null,
    payeeId: seed.payeeId || null,
    payeeType: seed.payeeType || 'supplier',
    payeeName: String(seed.payeeName || ''),
    amount,
    amountWords: seed.amountWords || numberToWords(amount),
    chequeDate: seed.chequeDate || today(),
    writtenDate: seed.writtenDate || today(),
    status: seed.status || 'draft',
    memo: String(seed.memo || ''),
    notes: String(seed.notes || ''),
    crossing: seed.crossing || 'ac_payee',        // (v18) ac_payee | crossed | open — print only
    approvedBy: seed.approvedBy || null,
    approvedAt: seed.approvedAt || null,
    clearedAt: seed.clearedAt || null,
    bouncedAt: seed.bouncedAt || null,
    bounceReason: String(seed.bounceReason || ''),
    stoppedAt: seed.stoppedAt || null,
    voidAt: seed.voidAt || null,
    voidReason: String(seed.voidReason || ''),
    cancelledAt: seed.cancelledAt || null,
    cancelReason: String(seed.cancelReason || ''),
    bankRecredited: seed.bankRecredited || false,
    bankRecreditedAt: seed.bankRecreditedAt || null,
    bankPendingRecredit: seed.bankPendingRecredit || false,
    reissuedChequeId: seed.reissuedChequeId || null,
    reissuedFromId: seed.reissuedFromId || null,
    printedAt: seed.printedAt || null,            // (v18)
    ...env(seed)
  });
}

export function makeBankAdjustment(seed = {}) {
  const amount = Math.abs(num(seed.amount));
  const direction = seed.direction === 'credit' ? 'credit' : 'debit';
  const base = {
    id: seed.id || uid(),
    bankId: seed.bankId || '',
    date: seed.date || today(),
    type: seed.type || 'correction',
    direction,
    amount,
    signedAmount: direction === 'credit' ? amount : -amount,
    reason: String(seed.reason || ''),
    reference: String(seed.reference || ''),
    notes: String(seed.notes || ''),
    ...env(seed)
  };
  return keepExtra(seed, base);
}

export function makeBankTransaction(seed = {}) {
  const amount = Math.abs(num(seed.amount));
  return keepExtra(seed, {
    id: seed.id || uid(),
    importId: seed.importId || null,
    bankId: seed.bankId || '',
    date: seed.date || today(),
    description: String(seed.description || ''),
    reference: String(seed.reference || ''),
    amount,
    direction: seed.direction === 'credit' ? 'credit' : 'debit',
    signedAmount: seed.direction === 'credit' ? amount : -amount,
    balanceAfter: seed.balanceAfter !== undefined && seed.balanceAfter !== null && seed.balanceAfter !== '' ? num(seed.balanceAfter) : null,
    matchState: seed.matchState || 'unmatched',
    matchedType: seed.matchedType || null,
    matchedId: seed.matchedId || null,
    matchedAt: seed.matchedAt || null,
    matchedBy: seed.matchedBy || null,
    fingerprint: seed.fingerprint || '',
    ...env(seed)
  });
}

export function makeBankImport(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    bankId: seed.bankId || '',
    fileName: String(seed.fileName || ''),
    preset: seed.preset || 'generic',
    rowCount: num(seed.rowCount),
    matchedCount: num(seed.matchedCount),
    ignoredCount: num(seed.ignoredCount),
    unmatchedCount: num(seed.unmatchedCount),
    statementFrom: seed.statementFrom || null,
    statementTo: seed.statementTo || null,
    statementOpening: num(seed.statementOpening),
    statementClosing: num(seed.statementClosing),
    ...env(seed)
  });
}

export function makeHoliday(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    date: seed.date || today(),
    name: String(seed.name || ''),
    type: ['poya', 'public', 'bank'].includes(seed.type) ? seed.type : 'public',
    source: seed.source || 'manual',
    notes: String(seed.notes || ''),
    mercantile: !!seed.mercantile,                // (v18)
    ...env(seed)
  });
}

export function makeReportTemplate(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    name: String(seed.name || 'Untitled'),
    reportType: seed.reportType || 'daily_whatsapp',
    config: seed.config || {},
    ...env(seed)
  });
}

export function makeActivityLog(seed = {}) {
  return {
    id: seed.id || uid(),
    at: seed.at || nowISO(),
    by: seed.by || me(),
    byName: seed.byName || (state.user?.name || ''),
    action: String(seed.action || ''),
    collection: String(seed.collection || ''),
    recordId: String(seed.recordId || ''),
    summary: String(seed.summary || ''),
    meta: seed.meta || {}
  };
}

export function makeAuditEntry(seed = {}) {
  return {
    id: seed.id || uid(),
    at: seed.at || nowISO(),
    by: seed.by || me(),
    byName: seed.byName || (state.user?.name || ''),
    collection: String(seed.collection || ''),
    recordId: String(seed.recordId || ''),
    action: seed.action || 'update',
    changes: arr(seed.changes),
    before: seed.before || null,
    after: seed.after || null,
    summary: String(seed.summary || '')
  };
}

export function makeLoginHistoryEntry(seed = {}) {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* */ }
  return {
    id: seed.id || uid(),
    at: seed.at || nowISO(),
    uid: seed.uid || '', email: seed.email || '', name: seed.name || '', role: seed.role || '',
    userAgent: navigator.userAgent, language: navigator.language,
    referrer: document.referrer || '', href: location.href, timezone: tz
  };
}

export function makeTrashEntry(seed = {}) {
  return {
    id: seed.id || uid(),
    collection: String(seed.collection || ''),
    recordId: String(seed.recordId || ''),
    label: String(seed.label || ''),
    item: seed.item || null,
    deletedAt: seed.deletedAt || nowISO(),
    deletedBy: seed.deletedBy || me(),
    deletedByName: seed.deletedByName || (state.user?.name || ''),
    restoredAt: seed.restoredAt || null,
    restoredBy: seed.restoredBy || null
  };
}

export function makeNumberSequence(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    key: seed.key || '',
    label: String(seed.label || ''),
    prefix: String(seed.prefix || ''),
    suffix: String(seed.suffix || ''),
    pad: num(seed.pad) || 4,
    next: num(seed.next) || 1,
    step: num(seed.step) || 1,
    scope: seed.scope || 'global',
    lastGenerated: seed.lastGenerated || null,
    active: seed.active !== false,
    createdAt: seed.createdAt || nowISO(),
    updatedAt: seed.updatedAt || nowISO(),
    updatedBy: seed.updatedBy || me()
  });
}

export function defaultSettings() {
  return {
    business: { name: 'Lanka Shoe', logoInitials: 'LS', phone: '', email: '', address: '' },
    currency: { code: 'LKR', symbol: 'Rs.', decimals: 2 },
    appearance: { theme: 'professional', sidebarCollapsed: false },
    accounting: { basis: 'accrual', fiscalYearStart: '01-01', fiscalYearEnd: '12-31', closedThrough: null },
    defaults: { chequeLeafPad: 6, chequeDays: 30, chequeReminderDays: 7, bounceBankCharge: 500 },
    guardian: { staleFloatingDays: 10, lowLeaves: 5, duplicateWindowDays: 3, forecastDays: 30, enabled: true }, // (v18)
    controls: { approvalLimit: 0, secondApproverRoles: ['owner', 'admin'], blockSelfApproval: false, signatories: [], requireSignatory: false }, // (v20)
    notify: { myWhatsapp: '', quietFrom: '21:30', quietTo: '07:00', teamActivity: true, morningBriefing: true, briefingHour: 8 },             // (v20)
    planning: { useLearnedDelay: true, recurringDaysAhead: 10 },                                                                                // (v20)
    printLayouts: {},                                                                                        // (v18)
    schemaVersion: 17,
    updatedAt: nowISO(),
    updatedBy: ''
  };
}

/* Human label for any record (used by trash / audit) */
export function recordLabel(col, item) {
  if (!item) return 'Record';
  if (col === 'cheques') return `Cheque #${item.chequeNo || '—'} · ${item.payeeName || ''}`;
  if (col === 'chequeBooks') return `Book ${item.bookNo}`;
  if (col === 'bankAdjustments') return `${item.reason || 'Adjustment'} (${item.reference || ''})`;
  return item.name || item.label || item.chequeNo || item.bookNo || item.reason || item.description || 'Record';
}

/* (v20) Expected money coming in — e.g. customer cheques or transfers you are waiting for */
export function makeReceivable(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    customer: String(seed.customer || ''),
    amount: num(seed.amount),
    expectedDate: seed.expectedDate || today(),
    bankId: seed.bankId || '',
    method: seed.method || 'cheque',             // cheque | transfer | cash
    reference: String(seed.reference || ''),
    status: seed.status || 'expected',           // expected | received | cancelled
    receivedDate: seed.receivedDate || null,
    receivedAmount: seed.receivedAmount ?? null,
    adjId: seed.adjId || null,
    notes: String(seed.notes || ''),
    ...env(seed)
  });
}
/* (v20) Recurring cheque template — drafts created automatically */
export function makeRecurring(seed = {}) {
  return keepExtra(seed, {
    id: seed.id || uid(),
    payeeId: seed.payeeId || null,
    payeeName: String(seed.payeeName || ''),
    bankId: seed.bankId || '',
    amount: num(seed.amount),
    dayOfMonth: Math.min(28, Math.max(1, num(seed.dayOfMonth) || 1)),
    every: num(seed.every) || 1,                  // months
    startMonth: seed.startMonth || today().slice(0, 7),
    endMonth: seed.endMonth || '',
    memo: String(seed.memo || ''),
    active: seed.active !== false,
    lastCreatedMonth: seed.lastCreatedMonth || '',
    ...env(seed)
  });
}
