/* ════════════════════════════════════════════════════════════════════
   FIRESTORE SECURITY RULES — generated from CONFIG so the owner email
   and collection prefix always match the app. Shown in Settings → Security
   (copy & publish in Firebase console → Firestore → Rules).
   ════════════════════════════════════════════════════════════════════ */
import { CONFIG } from '../config.js';

export const DATA_COLLECTIONS = ['banks', 'chequeBooks', 'payees', 'cheques', 'bankAdjustments', 'holidays', 'numberSequences', 'reportTemplates', 'bankImports', 'bankTransactions', 'reviews', 'receivables', 'recurring'];
export const ALL_COLLECTIONS = [...DATA_COLLECTIONS, 'activityLog', 'auditTrail', 'trash', 'loginHistory', 'users'];

export function rulesText() {
  const P = CONFIG.colPrefix, owner = String(CONFIG.adminEmail).toLowerCase();
  const generic = DATA_COLLECTIONS.filter(c => !['cheques', 'bankAdjustments', 'reviews'].includes(c));
  return `rules_version = '2';
// Lanka Shoe Cheque Manager v20 — Firestore security rules
// Publish: Firebase console → Firestore Database → Rules → paste → Publish.
service cloud.firestore {
  match /databases/{database}/documents {

    // ───────── who is signing in ─────────
    function signedIn()  { return request.auth != null && request.auth.token.email != null; }
    function verified()  { return request.auth.token.email_verified == true || request.auth.token.firebase.sign_in_provider == 'google.com'; }
    function em()        { return request.auth.token.email.lower(); }
    function isOwner()   { return signedIn() && verified() && em() == '${owner}'; }

    // ───────── allow-list + roles live in ${CONFIG.accessPath} ─────────
    function access()    { return get(/databases/$(database)/documents/${CONFIG.accessPath}).data; }
    function listed()    { return em() in access().get('allowedEmails', []) || request.auth.token.email in access().get('allowedEmails', []); }
    function allowed()   { return isOwner() || (signedIn() && verified() && listed()); }
    function perms()     { return access().get('userPerms', {}); }
    function role()      { return isOwner() ? 'owner'
                                : perms().get(em(), perms().get(request.auth.token.email, {})).get('role', 'viewer'); }
    function canWrite()  { return allowed() && role() in ['owner', 'admin', 'manager', 'editor']; }
    function canApprove(){ return canWrite(); }
    function canDelete() { return allowed() && role() in ['owner', 'admin', 'manager']; }
    function canAdmin()  { return allowed() && role() in ['owner', 'admin']; }

    // ───────── settings used by the rules (books lock + approval limit) ─────────
    function settings()  { return get(/databases/$(database)/documents/${CONFIG.settingsPath}).data; }
    function closedThrough() { return settings().get('accounting', {}).get('closedThrough', ''); }
    function isClosed(x) { let c = closedThrough(); return c is string && c != "" && x is string && x != "" && x <= c; }
    function apprLimit() { return settings().get('controls', {}).get('approvalLimit', 0); }

    // ───────── helpers ─────────
    function nd()        { return request.resource.data; }
    function od()        { return resource.data; }
    function idOk(id)    { return !('id' in nd()) || nd().id == id; }
    function changed(k)  { return nd().diff(od()).affectedKeys().hasAny(k); }
    function stampOk()   { return !('updatedBy' in nd()) || nd().updatedBy.lower() == em(); }

    // ───────── settings + access ─────────
    match /${CONFIG.accessPath} {
      allow read: if allowed();
      // owner can always write (also creates it the first time); admins too
      allow write: if canAdmin();
    }
    match /${CONFIG.settingsPath} {
      allow read: if allowed();
      allow create: if canAdmin();
      // admins: anything. managers/editors: only their print layouts.
      allow update: if canAdmin()
        || (canWrite() && !nd().diff(od()).affectedKeys().hasAny(['controls', 'accounting', 'guardian', 'intel', 'notify', 'planning', 'business', 'banking', 'currency'])
            && nd().diff(od()).affectedKeys().hasOnly(['printLayouts', 'updatedAt', 'updatedBy']));
      allow delete: if false;
    }
    match /lk/{other} { allow read: if allowed(); allow write: if canAdmin(); }

    // ───────── cheques (books lock + 2-person approval enforced here too) ─────────
    match /${P}cheques/{id} {
      function keyCh()  { return ['amount', 'bankId', 'chequeDate', 'payeeId', 'payeeName', 'chequeNo']; }
      function goingApproved() { return nd().status == 'approved' && (resource == null || !(od().status in ['approved', 'cleared', 'bounced', 'stopped'])); }
      function bigOk() {
        return !(apprLimit() is number) || apprLimit() <= 0 || !(nd().amount is number) || nd().amount < apprLimit()
          || (nd().get('approvals', []).size() >= 2 && nd().approvals[0].by != nd().approvals[1].by)
          || (nd().get('approvalOverride', null) != null && role() in ['owner', 'admin'])
          || isOwner();                     // owner is the final authority (app still records the override)
      }
      allow read: if allowed();
      allow create: if canWrite() && idOk(id) && stampOk()
        && nd().amount is number && nd().amount >= 0
        && (!isClosed(nd().get('chequeDate', '')) || isOwner())
        && (!(nd().get('status', '') == 'approved') || (canApprove() && bigOk()));
      allow update: if canWrite() && idOk(id) && stampOk()
        && (!('amount' in nd()) || !changed(['amount']) || (nd().amount is number && nd().amount >= 0))
        && !((isClosed(od().get('chequeDate', '')) || isClosed(nd().get('chequeDate', ''))) && changed(keyCh()) && !isOwner())
        && (!goingApproved() || (canApprove() && bigOk()));
      allow delete: if canDelete() && (!isClosed(od().get('chequeDate', '')) || isOwner());
    }

    // ───────── bank entries (books lock) ─────────
    match /${P}bankAdjustments/{id} {
      function keyCh()  { return ['amount', 'signedAmount', 'bankId', 'date', 'direction', 'type']; }
      allow read: if allowed();
      allow create: if canWrite() && idOk(id) && stampOk() && (!isClosed(nd().get('date', '')) || isOwner());
      allow update: if canWrite() && idOk(id) && stampOk()
        && !((isClosed(od().get('date', '')) || isClosed(nd().get('date', ''))) && changed(keyCh()) && !isOwner());
      allow delete: if canDelete() && (!isClosed(od().get('date', '')) || isOwner());
    }

    // ───────── review answers (Review inbox "It's correct" etc.) ─────────
    match /${P}reviews/{id} {
      allow read: if allowed();
      allow create, update: if canWrite() && idOk(id) && nd().get('by', em()).lower() == em();
      allow delete: if canWrite();          // "Undo answer"
    }

    // ───────── other business data ─────────
${generic.map(c => `    match /${P}${c}/{id} {
      allow read: if allowed();
      allow create, update: if canWrite() && idOk(id) && stampOk();
      allow delete: if canDelete();
    }`).join('\n')}

    // ───────── logs: append-only, stamped with the real user ─────────
    match /${P}activityLog/{id} {
      allow read: if allowed();
      allow create: if allowed() && nd().get('by', em()).lower() == em();
      allow update: if false;
      allow delete: if canAdmin();
    }
    match /${P}auditTrail/{id} {
      allow read: if allowed();
      allow create: if allowed() && nd().get('by', em()).lower() == em();
      allow update, delete: if false;     // audit can never be changed or erased
    }
    match /${P}trash/{id} {
      allow read: if allowed();
      allow create: if canWrite();
      allow update: if false;
      allow delete: if canDelete();       // restore / empty trash
    }
    match /${P}loginHistory/{id} {
      allow read: if canAdmin();
      allow create: if signedIn() && nd().get('email', '').lower() == em();
      allow update, delete: if false;
    }
    match /${CONFIG.usersCol || P + 'users'}/{uid} {
      allow read: if allowed();
      allow create, update: if signedIn() && request.auth.uid == uid && nd().get('email', '').lower() == em();
      allow delete: if canAdmin();
    }

    // ───────── everything else: closed ─────────
    match /{document=**} { allow read, write: if false; }
  }
}
`;
}
