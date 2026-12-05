import express from 'express';
import QRCode from 'qrcode';
import { q, one, tx, audit, nextNumber, getSettings, rateMap } from '../../shared/db.js';
import { computeBill, oldLine, toPaise, fyLabel, upiLink, inWords } from '../../shared/calc.js';
import { h, bad, owner, todayIST, addDays, MOBILE, MODES_IN } from '../../shared/http.js';
import { upsertParty, cashToday } from '../../shared/khata.js';

// Billing service: invoice, quotation, cancel, quotation -> invoice, old gold purchase voucher.
const r = express.Router();

// Fill rates from the rate board. Only the owner may type a different rate.
function prepareInput(body, rates, settings, user) {
  const ownerRate = user.role === 'owner';
  const lines = (body.lines || []).map(l => {
    const board = rates[l.metal]?.[l.purity];
    const rate = ownerRate && l.rate ? toPaise(l.rate) : board;
    if (!rate) throw bad(`${l.metal} ${l.purity} ka aaj ka rate board par nahi hai`);
    return { ...l, rate, hsn: settings.gst[l.metal === 'silver' ? 'hsn_silver' : 'hsn_gold'] };
  });
  const oldLines = (body.oldLines || []).map(o => {
    const board = o.metal === 'silver' ? rates.silver['999'] : rates.gold['24K'];
    const rate = ownerRate && o.rate ? toPaise(o.rate) : board;
    if (!rate) throw bad(`Purane ${o.metal} ke liye ${o.metal === 'silver' ? '999 chandi' : '24K'} rate board par daalo`);
    return { ...o, rate };
  });
  const cust = body.customer || {};
  const interState = !!(cust.state_code && settings.shop.state_code && cust.state_code !== settings.shop.state_code);
  return { lines, oldLines, interState, gstBp: Number(settings.gst.rate_bp) || 300, payments: body.payments || [] };
}

r.post('/api/bills/preview', h(async (req, res) => {
  const settings = await getSettings();
  const input = prepareInput(req.body, await rateMap(), settings, req.user);
  if (req.body.kind === 'quotation') input.payments = [];
  res.json(computeBill(input));
}));

async function createBill(body, user, extra = {}) {
  const settings = await getSettings(), rates = await rateMap();
  const kind = body.kind === 'quotation' ? 'quotation' : 'invoice';
  const date = todayIST();
  const cust = { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '', ...(body.customer || {}) };
  cust.gstin = String(cust.gstin || '').toUpperCase().trim(); cust.pan = String(cust.pan || '').toUpperCase().trim();
  if (cust.mobile && !MOBILE.test(cust.mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  if (cust.gstin && !/^\d{2}[A-Z0-9]{13}$/.test(cust.gstin)) throw bad('GSTIN galat hai');
  if (cust.gstin && !cust.state_code) cust.state_code = cust.gstin.slice(0, 2);
  if (cust.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(cust.pan)) throw bad('PAN galat hai');
  const input = prepareInput({ ...body, customer: cust }, rates, settings, user);
  if (kind === 'quotation') input.payments = [];
  for (const p of input.payments) if (!MODES_IN.includes(p.mode)) throw bad(`Payment mode galat: ${p.mode}`);
  const calc = computeBill(input);
  if (user.role === 'staff') {
    const disc = calc.lines.reduce((s, l) => s + l.discount, 0);
    if (disc > settings.rules.staff_discount_limit) throw bad(`Staff ₹${settings.rules.staff_discount_limit / 100} se zyada discount nahi de sakta`, 403);
  }
  if (kind === 'invoice' && calc.total > settings.rules.pan_limit && !cust.pan) throw bad('₹2 lakh se bade bill par customer ka PAN zaroori hai');
  if (kind === 'invoice' && calc.udhaar > 0 && (!cust.name || !cust.mobile)) throw bad('Udhaar ke liye party ka naam aur mobile zaroori hai');

  return tx(async c => {
    let partyId = null;
    if (cust.name && cust.mobile) partyId = await upsertParty(cust, c);
    if (kind === 'invoice') {
      const cash = calc.payments.filter(p => p.mode === 'cash').reduce((s, p) => s + p.amount, 0);
      if (cash && cash + await cashToday(c, partyId, cust.mobile, date) >= settings.rules.cash_limit)
        throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST). Baaki UPI/bank se lo.');
    }
    const fy = fyLabel(date);
    const B = settings.bill, yearStyle = kind === 'invoice' && B.number_style === 'year';
    const number = yearStyle ? await nextNumber(c, '20' + fy.slice(0, 2), { pad: 3, start: B.invoice_start })
      : await nextNumber(c, `${kind === 'quotation' ? B.quotation_prefix : B.invoice_prefix}/${fy}`, kind === 'invoice' ? { start: B.invoice_start } : {});
    const dueDate = calc.udhaar > 0 ? (body.due_date || addDays(date, Number(settings.udhaar.due_days) || 30)) : null;
    const validDays = kind === 'quotation' ? Number(body.valid_days || settings.bill.quotation_valid_days) : 0;
    const data = { input: { lines: body.lines, oldLines: body.oldLines || [], customer: cust, note: body.note || '' }, calc, interState: input.interState };
    const r = await q(`INSERT INTO invoices (kind, number, date, party_id, customer_name, mobile, address, gstin, pan, state_code,
      taxable, cgst, sgst, igst, round_off, total, old_value, payable, udhaar, due_date, valid_days, from_quotation, data, user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [kind, number, date, partyId, cust.name, cust.mobile, cust.address, cust.gstin, cust.pan, cust.state_code,
      calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total, calc.oldValue, calc.payable,
      kind === 'invoice' ? calc.udhaar : 0, kind === 'invoice' ? dueDate : null, validDays, extra.fromQuotation || null, JSON.stringify(data), user.id], c);
    const id = r.insertId;
    if (kind === 'invoice') {
      for (const p of calc.payments)
        await q('INSERT INTO payments (date, party_id, invoice_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
          [date, partyId, id, 'in', p.mode, p.amount, number, user.id], c);
      if (partyId) {
        await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, debit, due_date, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [date, partyId, 'bill', number, id, calc.payable, dueDate, 'Bill', user.id], c);
        if (calc.paid) await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
          [date, partyId, 'bill_paid', number, id, calc.paid, calc.payments.map(p => `${p.mode} ${p.amount / 100}`).join(', '), user.id], c);
      }
    }
    await audit(user.id, kind === 'invoice' ? 'invoice_create' : 'quotation_create', kind, number, { total: calc.total, udhaar: calc.udhaar }, c);
    return { id, number };
  });
}

r.post('/api/bills', h(async (req, res) => res.json(await createBill(req.body, req.user))));

r.get('/api/bills', h(async (req, res) => {
  const { kind = 'invoice', from = '2000-01-01', to = '2999-12-31' } = req.query, s = `%${req.query.q || ''}%`;
  res.json(await q(`SELECT i.id, i.kind, i.number, i.date, i.customer_name, i.mobile, i.total, i.payable, i.udhaar, i.status, u.name staff
    FROM invoices i JOIN users u ON u.id=i.user_id WHERE i.kind=? AND i.date BETWEEN ? AND ? AND (i.number LIKE ? OR i.customer_name LIKE ? OR i.mobile LIKE ?)
    ORDER BY i.id DESC LIMIT 300`, [kind, from, to, s, s, s]));
}));

r.get('/api/bills/:id', h(async (req, res) => {
  const b = await one('SELECT i.*, u.name staff FROM invoices i JOIN users u ON u.id=i.user_id WHERE i.id=?', [req.params.id]);
  if (!b) throw bad('Bill nahi mila', 404);
  b.data = typeof b.data === 'string' ? JSON.parse(b.data) : b.data;
  const settings = await getSettings();
  const payments = await q('SELECT mode, amount, date FROM payments WHERE invoice_id=? AND cancelled=0 ORDER BY id', [b.id]);
  let open = Number(b.udhaar);
  if (b.kind === 'invoice' && b.party_id) open = Number((await one(`SELECT ? - COALESCE(SUM(credit),0) o FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.udhaar, b.id])).o);
  const qrAmount = b.kind === 'invoice' ? open : Number(b.payable);
  let qr = null;
  if (settings.upi.qr && settings.upi.id && qrAmount > 0 && b.status === 'active')
    qr = await QRCode.toDataURL(upiLink({ upiId: settings.upi.id, payee: settings.upi.payee || settings.shop.name, paise: qrAmount, note: b.number }), { margin: 1, width: 220 });
  res.json({ bill: b, payments, open, qr, words: inWords(Number(b.total)), settings });
}));

r.post('/api/bills/:id/cancel', owner, h(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw bad('Cancel karne ka kaaran likho');
  await tx(async c => {
    const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!b || b.status !== 'active') throw bad('Ye bill cancel nahi ho sakta');
    if (b.kind === 'invoice' && String(b.date).slice(0, 10) !== todayIST()) throw bad('Sirf aaj ka bill cancel hota hai. Purane bill ke liye credit note banana padega.');
    const later = await one(`SELECT COUNT(*) n FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.id], c);
    if (later.n) throw bad('Is bill par baad mein payment aa chuka hai. Pehle us payment ko sambhalo.');
    await q(`UPDATE invoices SET status='cancelled', cancel_reason=?, cancelled_by=?, cancelled_at=NOW() WHERE id=?`, [reason, req.user.id, b.id], c);
    await q('UPDATE payments SET cancelled=1 WHERE invoice_id=?', [b.id], c);
    if (b.party_id && b.kind === 'invoice') {
      // Reverse, never delete: khata keeps the trail.
      const paid = Number(b.payable) - Number(b.udhaar);
      await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
        [todayIST(), b.party_id, 'cancel', b.number, b.id, b.payable, paid, 'Bill cancel: ' + reason, req.user.id], c);
    }
    await audit(req.user.id, 'bill_cancel', b.kind, b.number, { reason }, c);
  });
  res.json({ ok: true });
}));

r.post('/api/bills/:id/convert', h(async (req, res) => {
  const qt = await one(`SELECT * FROM invoices WHERE id=? AND kind='quotation'`, [req.params.id]);
  if (!qt || qt.status !== 'active') throw bad('Quotation nahi mili ya pehle hi badal chuki hai');
  const data = typeof qt.data === 'string' ? JSON.parse(qt.data) : qt.data;
  let lines = data.input.lines;
  if (req.body.keepQuotationRate) {
    if (req.user.role !== 'owner') throw bad('Quotation wala rate sirf owner rakh sakta hai', 403);
    lines = lines.map((l, i) => ({ ...l, rate: (data.calc.lines[i].rate / 100).toFixed(2) }));
  }
  const r = await createBill({ kind: 'invoice', customer: { ...data.input.customer, ...(req.body.customer || {}) }, lines,
    oldLines: req.body.oldLines || data.input.oldLines, payments: req.body.payments || [], due_date: req.body.due_date }, req.user, { fromQuotation: qt.id });
  await q(`UPDATE invoices SET status='converted', converted_to=? WHERE id=?`, [r.id, qt.id]);
  await audit(req.user.id, 'quotation_convert', 'quotation', qt.number, { invoice: r.number });
  res.json(r);
}));

// ---------- old gold purchase voucher ----------
r.post('/api/purchases', h(async (req, res) => {
  const settings = await getSettings(), rates = await rateMap();
  const { name, mobile, address = '', id_last4 = '', test_method = '' } = req.body;
  if (!name || !MOBILE.test(mobile || '')) throw bad('Bechne wale ka naam aur 10 ank ka mobile zaroori hai');
  if (id_last4 && !/^\d{4}$/.test(id_last4)) throw bad('ID proof ke sirf aakhri 4 ank daalo');
  const input = prepareInput({ lines: [], oldLines: req.body.lines || [] }, rates, settings, req.user);
  if (!input.oldLines.length) throw bad('Kam se kam ek line daalo');
  const lines = input.oldLines.map(oldLine);
  const total = Math.round(lines.reduce((s, l) => s + l.value, 0) / 100) * 100;
  const pays = (req.body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  for (const p of pays) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Payment galat hai');
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  if (paid > total) throw bad('Payment voucher se zyada hai');
  const out = await tx(async c => {
    const partyId = await upsertParty({ name, mobile, address }, c);
    const date = todayIST();
    const number = await nextNumber(c, `${settings.bill.purchase_prefix}/${fyLabel(date)}`);
    const r = await q('INSERT INTO purchases (number, date, party_id, name, mobile, id_last4, test_method, data, total, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [number, date, partyId, name, mobile, id_last4, test_method, JSON.stringify({ lines, payments: pays }), total, req.user.id], c);
    for (const p of pays) await q('INSERT INTO payments (date, party_id, purchase_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, r.insertId, 'out', p.mode, p.amount, number, req.user.id], c);
    await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, 'purchase', number, total, paid, 'Purana gold/chandi kharid', req.user.id], c);
    await audit(req.user.id, 'purchase_create', 'purchase', number, { total }, c);
    return { id: r.insertId, number };
  });
  res.json(out);
}));
r.post('/api/purchases/:id/cancel', owner, h(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw bad('Cancel karne ka kaaran likho');
  await tx(async c => {
    const p = await one('SELECT * FROM purchases WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!p || p.status !== 'active') throw bad('Ye voucher cancel nahi ho sakta');
    if (String(p.date).slice(0, 10) !== todayIST()) throw bad('Sirf aaj ka voucher cancel hota hai');
    const data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data;
    const paid = data.payments.reduce((s, x) => s + x.amount, 0);
    await q(`UPDATE purchases SET status='cancelled' WHERE id=?`, [p.id], c);
    await q('UPDATE payments SET cancelled=1 WHERE purchase_id=?', [p.id], c);
    if (p.party_id) await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, debit, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [todayIST(), p.party_id, 'cancel', p.number, p.total, paid, 'Voucher cancel: ' + reason, req.user.id], c);
    await audit(req.user.id, 'purchase_cancel', 'purchase', p.number, { reason }, c);
  });
  res.json({ ok: true });
}));
r.get('/api/purchases', h(async (req, res) => {
  const { from = '2000-01-01', to = '2999-12-31' } = req.query;
  res.json(await q('SELECT id, number, date, name, mobile, total, status FROM purchases WHERE date BETWEEN ? AND ? ORDER BY id DESC LIMIT 300', [from, to]));
}));
r.get('/api/purchases/:id', h(async (req, res) => {
  const p = await one('SELECT * FROM purchases WHERE id=?', [req.params.id]);
  if (!p) throw bad('Voucher nahi mila', 404);
  p.data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data;
  res.json({ purchase: p, settings: await getSettings(), words: inWords(Number(p.total)) });
}));

export default r;
