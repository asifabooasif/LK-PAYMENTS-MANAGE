# Lanka Shoe — Cheque & Payments Manager v19

A full rebuild of the v17 single-file system as a modular web app: HTML + CSS + ES-module JavaScript + a service worker. It uses the **same Firebase project (`lk-payments-manage`) and the same Firestore collections (`lk_*`, `lk/settings`, `lk/access`)**, so all your existing data loads without any migration.

---

## 1. Try it first (demo mode)

Open `index.html?demo=1` (through a web server or GitHub Pages; ES modules don't run from `file://`).
Demo mode uses sample data stored only in your browser, so nothing touches Firebase. Use **Reset sample data** in the yellow bar to start over.

Quick local server:  `python -m http.server 8000`  →  open `http://localhost:8000/?demo=1`

## 2. Deploy to GitHub Pages

1. Copy **everything in this folder** into your repository (keep the folder structure: `index.html`, `sw.js`, `manifest.webmanifest`, `css/`, `js/`, `assets/`).
2. **Replace** the old v18 files if you deployed them (the service worker updates itself).
3. Repository → Settings → Pages → deploy from your branch (root).
4. Firebase console → Authentication → Settings → **Authorized domains** → make sure your `yourname.github.io` domain is listed (it already is if v17 worked there).
5. Open the site and sign in with Google as before.

**After every future update:** change `VERSION` at the top of `sw.js` (for example `ls-v18.0.1`). Users will see "A new version is ready — tap to update".

## 2b. Firestore security rules (IMPORTANT — v20.1)

v19/v20 save to new collections (`lk_reviews`, `lk_receivables`, `lk_recurring`). Old rules that list
collections one by one refuse those, even for the owner ("Missing or insufficient permissions").
That is why "It's correct" in the Review inbox didn't save.

Fix: in the app go to **Admin → Settings → Security → Copy rules**, then Firebase console → Firestore Database → Rules → paste → **Publish**.
Press **Run check** afterwards: every collection should be green. The same rules are in `firestore.rules`.

What the rules enforce on the server (so nobody can get round the app with the API key):
- only signed-in, verified emails on the allow-list in `lk/access` can read anything; everything else is closed
- roles: viewer/accountant read only · editor write · manager also delete · admin/owner also settings and users
- only admins can change controls, books-lock, intelligence and notification settings; editors may only save print layouts
- closed months: nobody can add, delete or change amount/date/payee/bank on entries dated on or before the lock date (only the owner can override)
- two-person approval: a cheque at or above the limit can only become "approved" with two different approvers (the owner can override; the app records it)
- every write must be stamped with the real signed-in user; the audit trail can never be changed or deleted; the activity log and login history are append-only

If a save is ever refused, the app now undoes the change on screen, tells you which collection is blocked, and shows a red bar linking to the fix.

## 3. New in v20 — planning, controls and smarter alerts

All money maths is done in whole cents (no floating-point drift). An independent
re-calculation in Python (balances, 90-day forecasts, affordability, safe dates, BRS,
recurring dates, learned customer delays) matched the app on 396 of 396 checks.

**Cash planning**
- Cheque form shows *Can this bank afford it?* — lowest balance after clearing, counting every cheque, hold, party cheque, expected receipt and recurring payment; one click picks the earliest safe date.
- **Planner** (Banks → Planner): safe-date finder for any amount on every bank, what-if (move / hold cheques, before-vs-after chart, Apply), suggested transfers between our banks (record in one click).
- **Money in** (Banks → Money in): customer payments we expect. The system learns how late each customer usually pays and plans with that. *Received* creates the bank entry (party cheque → floating).
- **Recurring cheques** (Cheques → Recurring): rent, leases and so on are created as scheduled cheques N days before they're due (Settings → Notifications). They count in forecasts before they're created.

**Controls**
- Two-person approval above a limit, picking which roles can give the second approval, an option to stop the writer approving their own cheque, and a list of signatories (Settings → Controls). Overrides are recorded.
- **Close the books**: lock everything dated up to a date. Nobody can add, delete or change amounts, dates or payees there; clearing later is still allowed. The owner can unlock for one session.
- Payee monthly limit (on the payee form) with a warning in the cheque form.

**Fast work**
- **Quick approve** (Cheques → Quick approve): one card at a time. Swipe or press → to approve, ← to reject, H to hold.
- Cheque form: **Say it** (voice: “Pay Nimal Traders one lakh twenty five thousand on the 15th”) and **Read from photo** (needs a Gemini key in Settings → AI). Always check the filled fields.
- Bulk **Hold** in the cheque list.
- **Supplier check** (Cheques → Supplier check): paste or upload a supplier's statement. It shows matches, amount differences, lines missing from our books, our cheques missing from theirs, and a reliability score for each payee.

**Intelligence v2** — new checks: approval overrides, a single approver above the limit, self-approval, signatory missing or not authorised, payee over monthly limit, entries made at odd hours, many issued cheques edited in one day, bank charge spikes, cheque book running out (by usage rate), customer payments overdue.
Learning: when you answer “It's correct” 3+ times for the same payee and rule, it stops asking (not for duplicates, unknown statement cheques or control breaches).

**Reports**: Bank Reconciliation Statement (cash book ↔ bank, unpresented / uncredited, unexplained difference) and the Monthly scorecard.

**Notifications — for us, not payees**
- Morning briefing once a day (from the hour you choose): balances per bank, what to approve, what clears today and on the next banking day, holds ending, money coming in, suggested transfers, questions to answer. *Send to my WhatsApp* sends it to **our own** number only.
- Team activity: you're told when another user approves, clears, bounces, holds or edits a cheque.
- Quiet hours for phone and desktop alerts.
- Note: alerts arrive while the app is open or installed. Alerts while every device is closed need a small server (Firebase Cloud Functions + Cloud Messaging).

**New Firestore collections**: `lk_receivables`, `lk_recurring` — publish the rules from Settings → Security. Nothing in existing data changes.

**Daily report (v20.1)**: the v17 layout, rebuilt. It shows a **deposit needed** box (how much to deposit into each bank and by when, or a transfer instead), a bank-wise table (now − clearing + coming in = after), cheques clearing grouped by day (including recurring cheques not yet written), money coming in, the 7-day bars, the 30-day outlook, items needing action and bank holidays. The WhatsApp text uses the old ━━━ section style. The deposit figure is the safe one: money customers only promised is not counted unless you switch it on.

## 3b. New in v19

**Built around the cheques you issue.** Five workspaces across the top (bottom tab bar on phones):
Home · Cheques · Banks · Intelligence · Admin (under your profile picture).

| Feature | What it does |
|---|---|
| **Hold** | Payee is asked NOT to present a cheque yet. Pick +7/+14/+30 days, a date, or “until further notice”. Forecasts move the cheque to the hold date; you are reminded before and after it ends. *Cheques → Hold*. |
| **Hand over** | Record when and to whom a cheque left your hands. Cheques handed over long ago and never presented are flagged. |
| **Settle directly** | Payee was paid in cash / bank transfer / online / another cheque / set-off instead of presenting the cheque. Bank-based methods create the bank debit automatically; the returned leaf is voided. Status becomes *Settled directly*. |
| **Changes after issue** | Editing the amount, date, payee, number or bank of an issued cheque is recorded and shown on the timeline. |
| **Intelligence → Review inbox** | 25 checks over every cheque, leaf, hold, settlement, statement line and payee: double payments, same cheque number twice, skipped leaves, cleared before its date, cleared in the future, year typos, back-dating, words ≠ figures, edited after issue, issued with no number, 6-month validity expired, not cleared long after its date, hold ended / held too long, handed over but never presented, paid directly but cheque not returned, settlement amount difference, re-credit pending, deleted bank, unusual amounts for a payee, split payments, **bank paid a cheque that isn't in the system**, bank amount ≠ your amount, bank paid a cheque you marked settled/void, look-alike payees, negative balance, shortfall. Each becomes a question with answers that fix the data in one click. |
| **Your answers control reports** | *It's correct* closes the question · *Exclude from reports* keeps the record but removes it from every report and the daily WhatsApp report (a banner shows how many, with “Show them”) · *I'll fix it* opens the record · *Ask me later* snoozes 3 days. If the data changes after you answer, the question re-opens. Answers are stored in Firebase (`lk_reviews`), so every user sees them. |
| **Data accuracy score** | One number for how clean your records are. Shown on Home and in the Review inbox. |
| **Notifications** | Bell + Alerts page: overdue / due approvals, what clears on the next banking day per bank, holds ending, critical findings, bank holidays, unreconciled lines. Turn on **desktop/phone alerts** on the Alerts page (works while the app or installed PWA is open). |
| **New design** | Clean banking-app style: dark balance card, quick actions, “what needs you” cards, cheques coming up with balance after each day. Light by default; dark in the profile menu. |

Thresholds (hold length, validity days, unusual-amount factor…) are in *Admin → Settings → Intelligence*.

## 4. Earlier upgrades (v18, compared to v17)

| Area | v18 |
|---|---|
| Loading | Realtime listeners + offline cache (IndexedDB). The app opens instantly from cache, then live-updates when anyone changes data. Logs/audit load on demand instead of at start-up (v17 loaded up to 5,000 log docs every time). |
| Offline | Works offline as an installable app (PWA). Changes made offline upload automatically. |
| One engine | All balances come from one place (`js/core/engine.js`), so dashboard, banks, statement, forecast and reports always agree. |
| Cheques | Smart form: live balance impact on the clearing day, duplicate and used-number warnings, holiday/weekend clearing-date notice, mini cheque preview, last-amount suggestion, “Save & new”. Table, board (kanban) and bulk actions (approve, clear, print, export, delete). |
| Batch writer | Spreadsheet-style rows, paste straight from Excel, leaves auto-assigned in order, new payees created automatically. |
| Approvals | Overdue / today / should-have-cleared / re-credit pending / snoozed — all in one page, approve-all and clear-all. Daily pop-up kept. |
| Guardian | Risk radar with a health score: shortfalls per bank, negative book balance, overdue approvals, stale floating cheques, duplicates, low leaves, cheques on closed days, unusual payee spend, unreconciled lines. Optional AI chat about your own numbers. |
| Forecast | Day-by-day projected balance per bank, cheques moved to the next banking day, minimum-balance alerts. |
| Calendar | Month view with cheque amounts per day, holiday list, load heatmap, and **one-click sync with the official 2026 & 2027 gazette** (removes the wrong dates from the old built-in list; your own entries are never touched). |
| Reconcile | CSV / Excel / AI statement import with auto column detection, duplicate protection, auto-matching to cheques (cheque no. in narration + date), clearing cheques from the statement, one-click adjustments for bank charges, bank-vs-system difference. |
| Print designer | Drag-and-drop, mm-accurate, one-digit-per-box dates, amount styles, printer offset calibration, batch printing. Layouts are saved to Firebase so every PC prints the same (old layouts from v17 are imported automatically). |
| Reports | 11 reports + hub, all with CSV export and clean print layout. |
| Daily report | Picture report for WhatsApp (share on mobile, or download + WhatsApp Web with the text). Templates saved. |
| Admin | Users & roles, activity / audit / sign-ins, trash with restore, number sequences, full backup & restore, **data-health repair tools** (orphans, leaf links, payee totals, duplicate holidays). |
| UX | Light & dark themes, command palette (Ctrl K), keyboard shortcuts, animated charts, mobile layout with bottom dock. |

### Two behaviour notes
* **Bounced cheque → "Wait for bank confirmation"** now keeps the amount deducted from the bank balance until you press *Confirm bank re-credit* (that is what the v17 dialog promised; v17 actually re-credited immediately). Only affects cheques that were cleared before bouncing.
* **AI key** is kept on each device only (never saved to Firebase). Set it under Settings → AI. The key saved by v17 on a device is reused.

## 5. Keyboard shortcuts
`Ctrl K` or `/` search · `N` new cheque · `G` then `D` home, `C` cheques, `A` approvals, `H` holds, `I` review inbox, `N` alerts, `U` upcoming, `B` banks, `R` reports, `P` payees · `Esc` close.

## 6. Files
```
index.html               app shell
sw.js                    service worker (offline + instant load)
manifest.webmanifest     installable app
css/base.css             themes, layout, login, motion
css/components.css       buttons, forms, tables, dialogs, charts
css/pages.css            page styles + print rules
js/config.js             Firebase config, roles, statuses, types
js/app.js                boot, sign-in, shell, command palette
js/core/                 store, db (sync), adapters, models, engine, intel (intelligence rules), ui, charts, router, icons, holidays
js/modules/              dashboard, cheques, approvals, banks, books, payees, adjustments, calendar,
                         reports, reconcile, print, daily, guardian (insights), review, notify, admin, settings
firestore.rules.example  optional stricter security rules (review before using)
```
