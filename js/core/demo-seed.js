/* Demo data generator — realistic sample so every screen has life. */
import { CONFIG } from '../config.js';

export function buildDemoData() {
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const id = p => p + Math.random().toString(36).slice(2, 10);
  const ymd = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const t0 = new Date(); t0.setHours(12, 0, 0, 0);
  const day = n => { const d = new Date(t0); d.setDate(d.getDate() + n); return ymd(d); };
  const iso = n => { const d = new Date(t0); d.setDate(d.getDate() + n); return d.toISOString(); };
  const who = CONFIG.adminEmail;
  const env = n => ({ createdAt: iso(n), createdBy: who, updatedAt: iso(n), updatedBy: who });
  const cols = { banks: {}, chequeBooks: {}, payees: {}, cheques: {}, bankAdjustments: {}, holidays: {}, numberSequences: {}, reportTemplates: {}, bankImports: {}, bankTransactions: {}, activityLog: {}, auditTrail: {}, loginHistory: {}, trash: {}, receivables: {}, recurring: {} };

  const banks = [
    { name: 'NDB Current', bankName: 'NDB', branch: 'Kandy', accountNo: '106000231457', color: '#7c5cff', openingBalance: 4850000, minBalance: 250000 },
    { name: 'HNB Current', bankName: 'HNB', branch: 'Peradeniya', accountNo: '076010045529', color: '#0ea5e9', openingBalance: 2650000, minBalance: 150000 },
    { name: 'Sampath Savings', bankName: 'Sampath', branch: 'Katugastota', accountNo: '102961002233', color: '#14b8a6', openingBalance: 980000, accountType: 'savings' }
  ].map(b => Object.assign({ id: id('b'), accountType: 'current', openingDate: day(-130), active: true, notes: '', swift: '' }, b, env(-130)));
  banks.forEach(b => cols.banks[b.id] = b);

  const books = [];
  banks.forEach((b, bi) => {
    const nBooks = bi === 2 ? 1 : 2;
    for (let k = 0; k < nBooks; k++) {
      const start = 100100 + bi * 5000 + k * 50;
      const leaves = Array.from({ length: 50 }, (_, i) => ({ serial: String(start + i).padStart(6, '0'), status: 'available', chequeId: null, note: '' }));
      const bk = Object.assign({ id: id('k'), bankId: b.id, bookNo: String(books.length + 1).padStart(3, '0'), serialStart: leaves[0].serial, serialEnd: leaves[49].serial, pad: 6, leaves, active: true, notes: '' }, env(-125));
      books.push(bk); cols.chequeBooks[bk.id] = bk;
    }
  });

  const names = ['Kandy Leather Works', 'Lanka Rubber Soles', 'Ceylon Footwear Supplies', 'Perera Packaging', 'Mahaweli Transport', 'Fernando Glue & Chem', 'Silva Textiles', 'Jayasinghe Lasts', 'Colombo Buckle Co', 'Nimal Stores', 'Ranjith Printers', 'Hill Country Logistics', 'Asian Insole Mfg', 'Wijeratne Hardware', 'Gamini Electricals', 'Dilshan Stitching', 'Sunil Bandara', 'Kamala Perera', 'Rizwan Trading', 'Senanayake Rentals', 'Galaxy Thread House', 'Pinnacle Dyes', 'Mahinda Boxes', 'Thilak Couriers'];
  const payees = names.map((n, i) => Object.assign({ id: id('p'), type: i > 15 && i < 18 ? 'employee' : i === 19 ? 'other' : 'supplier', name: n, phone: '07' + Math.floor(10000000 + rnd() * 89999999), email: '', address: '', accountNo: '', defaultBankId: banks[i % 3 === 2 ? 1 : 0].id, lastChequeAmount: 0, lastChequeDate: null, totalPaid: 0, chequeCount: 0, notes: '', active: true }, env(-128)));
  payees.forEach(p => cols.payees[p.id] = p);

  const nextLeaf = bankId => { for (const bk of books.filter(x => x.bankId === bankId)) { const i = bk.leaves.findIndex(l => l.status === 'available'); if (i > -1) return { bk, i }; } return null; };
  const t = day(0);
  for (let n = 0; n < 150; n++) {
    const offset = Math.round(-115 + rnd() * 170);
    const p = pick(payees);
    const bank = rnd() < .55 ? banks[0] : rnd() < .8 ? banks[1] : banks[2];
    const amount = Math.round((12000 + Math.pow(rnd(), 2.2) * 420000) / 50) * 50;
    const date = day(offset);
    const lf = nextLeaf(bank.id);
    let status;
    if (date < day(-12)) status = rnd() < .9 ? 'cleared' : rnd() < .5 ? 'bounced' : 'cancelled';
    else if (date < day(-2)) status = rnd() < .55 ? 'cleared' : 'approved';
    else if (date <= t) status = rnd() < .5 ? 'approved' : 'pending_approval';
    else status = rnd() < .2 ? 'approved' : rnd() < .1 ? 'draft' : 'scheduled';
    const c = Object.assign({
      id: id('c'), chequeNo: lf ? lf.bk.leaves[lf.i].serial : '', bankId: bank.id, bookId: lf ? lf.bk.id : '', leafId: lf ? lf.i : null,
      payeeId: p.id, payeeType: p.type, payeeName: p.name, amount, amountWords: '', chequeDate: date, writtenDate: day(Math.min(offset, 0) - 5),
      status, memo: pick(['Invoice ' + Math.floor(1000 + rnd() * 9000), 'Monthly supply', 'Advance', 'Balance payment', '', 'Raw material']), notes: '', crossing: 'ac_payee',
      approvedBy: ['approved', 'cleared', 'bounced'].includes(status) ? who : null, approvedAt: ['approved', 'cleared', 'bounced'].includes(status) ? iso(Math.min(offset, 0) - 1) : null,
      clearedAt: status === 'cleared' || status === 'bounced' ? iso(offset + 1) : null, bouncedAt: status === 'bounced' ? iso(offset + 3) : null, bounceReason: status === 'bounced' ? pick(['Insufficient funds', 'Signature differs', 'Payment stopped']) : '',
      cancelledAt: status === 'cancelled' ? iso(offset) : null, cancelReason: status === 'cancelled' ? 'Rejected' : '',
      bankRecredited: status === 'bounced', bankRecreditedAt: status === 'bounced' ? iso(offset + 3) : null, bankPendingRecredit: false
    }, env(Math.min(offset, 0) - 6));
    if (lf) { lf.bk.leaves[lf.i].status = 'used'; lf.bk.leaves[lf.i].chequeId = c.id; }
    cols.cheques[c.id] = c;
    if (!['cancelled', 'draft'].includes(status)) { p.totalPaid += amount; p.chequeCount++; if (!p.lastChequeDate || date > p.lastChequeDate) { p.lastChequeDate = date; p.lastChequeAmount = amount; } }
  }
  // a duplicate-looking pair for Guardian
  const dupSrc = Object.values(cols.cheques).find(c => c.status === 'scheduled');
  if (dupSrc) { const lf = nextLeaf(dupSrc.bankId); const d2 = Object.assign({}, dupSrc, { id: id('c'), chequeDate: day(Number(dupSrc.chequeDate.slice(8)) % 2 ? 9 : 10), chequeNo: lf ? lf.bk.leaves[lf.i].serial : '', bookId: lf ? lf.bk.id : '', leafId: lf ? lf.i : null }); d2.chequeDate = dupSrc.chequeDate; if (lf) { lf.bk.leaves[lf.i].status = 'used'; lf.bk.leaves[lf.i].chequeId = d2.id; } cols.cheques[d2.id] = d2; }

  const adj = (bank, n, type, dir, amount, reason, extra = {}) => { const a = Object.assign({ id: id('a'), bankId: bank.id, date: day(n), type, direction: dir, amount, signedAmount: dir === 'credit' ? amount : -amount, reason, reference: 'ADJ-' + day(n).slice(0, 4) + '-' + Math.floor(1000 + rnd() * 8999), notes: '' }, extra, env(n)); cols.bankAdjustments[a.id] = a; return a; };
  for (let m = -4; m <= 0; m++) banks.forEach(b => adj(b, m * 30 - 2, 'bank_charge', 'debit', 350 + Math.round(rnd() * 900), 'Monthly account fee'));
  for (let w = -17; w <= -1; w++) {
    adj(banks[0], w * 7 - 1, 'party_cheque', 'credit', Math.round((800000 + rnd() * 800000) / 500) * 500, pick(['Cheque from Nimal Stores', 'Cheque from Kandy City Shoes', 'Cheque from Galle Footwear', 'Cheque from Jaffna Shoe Mart']), { status: 'cleared', clearedAt: iso(w * 7 + 1) });
    adj(banks[1], w * 7 - 3, 'deposit', 'credit', Math.round((350000 + rnd() * 450000) / 500) * 500, 'Cash sales deposit');
    if (w % 3 === 0) adj(banks[2], w * 7 - 2, 'deposit', 'credit', Math.round((250000 + rnd() * 300000) / 500) * 500, 'Showroom cash deposit');
  }
  adj(banks[0], -3, 'party_cheque', 'credit', 845000, 'Cheque from Colombo Shoe Palace', { status: 'floating' });
  adj(banks[1], -1, 'party_cheque', 'credit', 312500, 'Cheque from Matale Traders', { status: 'floating' });
  adj(banks[2], -40, 'interest', 'credit', 6820, 'Savings interest');
  const g = id('g'); adj(banks[0], -20, 'transfer_out', 'debit', 500000, 'Top-up HNB', { transferGroupId: g, customName: 'Transfer to HNB Current' }); adj(banks[1], -20, 'transfer_in', 'credit', 500000, 'Top-up HNB', { transferGroupId: g, customName: 'Transfer from NDB Current' });
  adj(banks[0], -10, 'custom', 'debit', 125000, 'Leasing instalment — lorry', { customName: 'Leasing', isRecurring: true });

  // holidays: official list + a few old wrong built-ins to show the sync tool
  const hol = [['2026-01-03', 'Duruthu Full Moon Poya Day', 'poya'], ['2026-04-13', 'Day prior to Sinhala & Tamil New Year Day', 'public'], ['2026-04-14', 'Sinhala & Tamil New Year Day', 'public'], ['2026-11-24', 'Il Full Moon Poya Day', 'poya'], ['2026-12-23', 'Unduvap Full Moon Poya Day', 'poya'], ['2026-12-25', 'Christmas Day', 'public'], ['2027-01-15', 'Tamil Thai Pongal Day', 'public'], ['2027-01-22', 'Duruthu Full Moon Poya Day', 'poya'], ['2027-02-04', 'Independence Day', 'public']];
  hol.forEach(([date, name, type]) => { const h = Object.assign({ id: id('h'), date, name, type, source: 'official', notes: '' }, env(-100)); cols.holidays[h.id] = h; });
  [['2026-01-02', 'Duruthu Full Moon Poya', 'poya'], ['2026-04-30', 'Vesak Full Moon Poya', 'poya'], ['2026-10-08', 'Deepavali Festival', 'public']].forEach(([date, name, type]) => { const h = Object.assign({ id: id('h'), date, name, type, source: 'builtin', notes: '' }, env(-200)); cols.holidays[h.id] = h; });

  // a small statement import for NDB
  const imp = Object.assign({ id: id('i'), bankId: banks[0].id, fileName: 'NDB_statement_demo.csv', preset: 'columns', rowCount: 0, matchedCount: 0, ignoredCount: 0, unmatchedCount: 0, statementFrom: day(-14), statementTo: day(-1), statementOpening: 0, statementClosing: 0 }, env(-1));
  const recent = Object.values(cols.cheques).filter(c => c.bankId === banks[0].id && ['cleared', 'approved'].includes(c.status) && c.chequeDate >= day(-14) && c.chequeDate <= day(-2));
  const txs = recent.slice(0, 8).map((c, i) => ({ date: day(Math.min(-1, Number(c.chequeDate.slice(8)) ? -2 - (i % 5) : -2)), description: `CHQ ${c.chequeNo} CLEARING`, reference: c.chequeNo, amount: c.amount, direction: 'debit' }));
  txs.push({ date: day(-6), description: 'SMS ALERT CHARGES', reference: '', amount: 150, direction: 'debit' }, { date: day(-4), description: 'CEFT TRANSFER FROM CUSTOMER', reference: 'FT8841', amount: 76500, direction: 'credit' });
  txs.forEach(x => { const t2 = Object.assign({ id: id('t'), importId: imp.id, bankId: banks[0].id, balanceAfter: null, signedAmount: x.direction === 'credit' ? x.amount : -x.amount, matchState: 'unmatched', matchedType: null, matchedId: null, matchedAt: null, matchedBy: null, fingerprint: [banks[0].id, x.date, x.amount, x.description].join('|') }, x, env(-1)); cols.bankTransactions[t2.id] = t2; });
  imp.rowCount = txs.length; imp.unmatchedCount = txs.length; cols.bankImports[imp.id] = imp;

  /* v19 scenarios: holds, hand-over, direct settlement, suspicious entries */
  const C = Object.values(cols.cheques);
  const appr = C.filter(c => c.status === 'approved').sort((a, b) => a.chequeDate.localeCompare(b.chequeDate));
  if (appr[0]) { appr[0].hold = { active: true, until: day(-2), reason: 'Payee asked to wait for our sales money', at: iso(-20), by: who }; appr[0].holdHistory = [{ at: iso(-20), by: who, action: 'hold', until: day(-2), reason: 'Payee asked to wait' }]; }
  if (appr[1]) { appr[1].hold = { active: true, until: day(9), reason: 'Will present after Christmas', at: iso(-3), by: who }; appr[1].holdHistory = [{ at: iso(-3), by: who, action: 'hold', until: day(9) }]; }
  const sch = C.filter(c => c.status === 'scheduled');
  if (sch[3]) { sch[3].hold = { active: true, until: '', reason: 'Until goods are delivered', at: iso(-1), by: who }; }
  if (appr[2]) { appr[2].handedOverAt = iso(-40); appr[2].handedOverTo = appr[2].payeeName; }
  if (appr[3]) { appr[3].status = 'settled'; appr[3].settlement = { method: 'cash', amountPaid: appr[3].amount, date: day(-4), reference: 'RCPT-221', note: 'Paid at office', chequeReturned: false, at: iso(-4), by: who }; }
  const cl = C.filter(c => c.status === 'cleared');
  if (cl[5]) { cl[5].amountWords = 'Seventy Five Thousand Rupees Only'; }
  if (cl[8]) { cl[8].amendments = [{ at: iso(-6), by: 'clerk@lankashoe.lk', field: 'amount', from: cl[8].amount - 9000, to: cl[8].amount }]; }
  const big = sch.find(c => c.amount > 20000 && c.amount < 200000);
  if (big) { big.amount = big.amount * 10; big.amountWords = ''; }
  const pz = payees[2]; const dupP = Object.assign({}, pz, { id: id('p'), name: pz.name.replace('Supplies', 'Supply') }); cols.payees[dupP.id] = dupP;
  const t3 = Object.assign({ id: id('t'), importId: imp.id, bankId: banks[0].id, date: day(-3), description: 'INWARD CLG CHQ 100777', reference: '100777', amount: 48500, direction: 'debit', signedAmount: -48500, balanceAfter: null, matchState: 'unmatched', fingerprint: 'x-unknown' }, env(-1));
  cols.bankTransactions[t3.id] = t3;

  /* v20 scenarios: money coming in (with learned delays), recurring cheques, payee limit, controls */
  const rc = (customer, amount, exp, bank, status, got, method = 'cheque') => { const r = Object.assign({ id: id('r'), customer, amount, expectedDate: day(exp), bankId: bank.id, method, reference: '', status, receivedDate: got === null ? null : day(got), receivedAmount: got === null ? null : amount, adjId: null, notes: '' }, env(Math.min(exp, -1) - 5)); cols.receivables[r.id] = r; };
  rc('Pettah Shoe Mart', 320000, -40, banks[0], 'received', -36); rc('Pettah Shoe Mart', 280000, -20, banks[0], 'received', -16);
  rc('Pettah Shoe Mart', 450000, 4, banks[0], 'expected', null);
  rc('Galle Footwear', 185000, -6, banks[1], 'expected', null, 'transfer');
  rc('Kurunegala Traders', 260000, 2, banks[1], 'expected', null);
  rc('City Shoe Palace', 140000, 9, banks[2], 'expected', null, 'transfer');
  const ym = n => { const d = new Date(t0); d.setDate(1); d.setMonth(d.getMonth() + n); return ymd(d).slice(0, 7); };
  const rr = (p, bank, amount, dom, every, memo) => { const r = Object.assign({ id: id('q'), payeeId: p.id, payeeName: p.name, bankId: bank.id, amount, dayOfMonth: dom, every, startMonth: ym(-4), endMonth: '', memo, active: true, lastCreatedMonth: ym(0) }, env(-120)); cols.recurring[r.id] = r; };
  rr(payees[4], banks[0], 85000, 5, 1, 'Factory rent'); rr(payees[9], banks[1], 150000, 20, 3, 'Machine lease (quarterly)');
  payees[0].monthlyLimit = 600000;

  return { cols, paths: { [CONFIG.settingsPath]: { controls: { approvalLimit: 750000, secondApproverRoles: ['owner', 'admin'], blockSelfApproval: false, signatories: ['Asif', 'Rizwan'], requireSignatory: false, since: day(-30) } }, [CONFIG.accessPath]: { allowedEmails: [CONFIG.adminEmail], userPerms: {} } }, signedOut: false };
}
