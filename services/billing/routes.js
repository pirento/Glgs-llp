// Billing service: bills (invoice), quotations, purana gold kharid vouchers, sales return (credit note)
// and the stock register (HUID pieces, approval, labels).
// Every money value is integer paise and every weight integer milligram; the maths lives in shared/calc.js.
// Anything that writes more than one table runs inside tx(), so a half-saved bill can never happen.
import express from 'express';
import QRCode from 'qrcode';
import { q, one, tx, audit, nextNumber, getSettings, rateMap } from '../../shared/db.js';
import { computeBill, oldLine, toPaise, toMg, fyLabel, upiLink, inWords, GOLD_PURITIES, SILVER_PURITIES } from '../../shared/calc.js';
import { h, bad, owner, todayIST, addDays, MOBILE, MODES_IN, sureDelete } from '../../shared/http.js';
import { upsertParty, cashToday, advanceState } from '../../shared/khata.js';

const r = express.Router();

// Fill rates from the rate board. Only the owner may type a different rate.
// adv: the customer's advance used in this bill. Lines marked `fixed` take its fixed rate (anyone may use that);
// the advance money becomes a payment of mode 'advance'.
function prepareInput(body, rates, settings, user, adv = null) {
  const ownerRate = user.role === 'owner';
  const lines = (body.lines || []).map(l => {
    if (l.fixed && adv) {
      if (!adv.rate) throw bad(`Advance ${adv.number} mein rate fix nahi hai`);
      if (adv.metal !== l.metal || adv.purity !== l.purity)
        throw bad(`Rate fix sirf ${adv.metal === 'gold' ? 'gold' : 'chandi'} ${adv.purity} par lagega ("${l.desc || 'line'}" ${l.purity} hai)`);
      return { ...l, rate: Number(adv.rate), hsn: settings.gst[l.metal === 'silver' ? 'hsn_silver' : 'hsn_gold'] };
    }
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
  const payments = [...(body.payments || [])];
  if (payments.some(p => p.mode === 'advance')) throw bad('Advance upar "Advance / rate fix" se lagao');
  if (adv && toPaise(body.advance.amount) > 0) payments.push({ mode: 'advance', amount: body.advance.amount });
  return { lines, oldLines, interState, gstBp: Number(settings.gst.rate_bp) || 300, payments };
}

// The advance a bill wants to use: it must be this customer's, still open, and have the money / grams asked for.
// exceptInvoice: a bill being edited (its own earlier use does not count). lock: inside the saving transaction.
async function loadAdvance(body, cust, { exceptInvoice = 0, conn, lock = false } = {}) {
  if (!body.advance?.id) return null;
  const a = await advanceState(Number(body.advance.id), conn, { exceptInvoice, lock });
  if (!a) throw bad('Advance nahi mila');
  if (a.mobile !== cust.mobile) throw bad(`Advance ${a.number} ${a.name} (${a.mobile}) ka hai, is customer ka nahi`);
  if (a.refund_date) throw bad(`Advance ${a.number} wapas ho chuka hai`);
  return a;
}
// After the maths: money and rate-fixed grams must be within what is left of the advance.
function checkAdvanceUse(a, calc, input) {
  if (!a) return { amount: 0, fixedMg: 0 };
  const amount = calc.payments.filter(p => p.mode === 'advance').reduce((s, p) => s + p.amount, 0);
  const fixedMg = calc.lines.reduce((s, l, i) => s + (input.lines[i].fixed ? l.net_mg : 0), 0);
  if (amount > a.left) throw bad(`Advance ${a.number} mein sirf ₹${(a.left / 100).toFixed(2)} bacha hai`);
  if (fixedMg > a.left_mg)
    throw bad(
      `Rate fix mein sirf ${(a.left_mg / 1000).toFixed(3)} g bacha hai. Zyada weight ke liye line do mein todo: ${(a.left_mg / 1000).toFixed(3)} g rate fix par, baaki aaj ke rate par.`,
    );
  if (fixedMg && a.valid_till && String(a.valid_till).slice(0, 10) < todayIST())
    throw bad(`Rate fix ${String(a.valid_till).slice(0, 10)} tak tha, tareekh nikal gayi. Paisa lag sakta hai, rate aaj ka lagega.`);
  return amount || fixedMg ? { id: a.id, number: a.number, amount, fixedMg } : { amount: 0, fixedMg: 0 };
}

// Live total while the bill is being typed. Saves nothing.
r.post(
  '/api/bills/preview',
  h(async (req, res) => {
    const settings = await getSettings(),
      quote = req.body.kind === 'quotation';
    const adv = quote ? null : await loadAdvance(req.body, req.body.customer || {}, { exceptInvoice: Number(req.body.edit_id) || 0 });
    const input = prepareInput(req.body, await rateMap(), settings, req.user, adv);
    if (quote) input.payments = [];
    const calc = computeBill(input);
    calc.advance = checkAdvanceUse(adv, calc, input);
    res.json(calc);
  }),
);

// Check a bill before it is saved (new or edited): customer details, rates, PAN / udhaar rules, staff discount.
async function checkBill(body, user, kind, exceptInvoice = 0) {
  const settings = await getSettings(),
    rates = await rateMap();
  const cust = { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '', ...(body.customer || {}) };
  cust.gstin = String(cust.gstin || '')
    .toUpperCase()
    .trim();
  cust.pan = String(cust.pan || '')
    .toUpperCase()
    .trim();
  if (cust.mobile && !MOBILE.test(cust.mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  if (cust.gstin && !/^\d{2}[A-Z0-9]{13}$/.test(cust.gstin)) throw bad('GSTIN galat hai');
  if (cust.gstin && !cust.state_code) cust.state_code = cust.gstin.slice(0, 2);
  if (cust.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(cust.pan)) throw bad('PAN galat hai');
  for (const p of body.payments || []) if (!MODES_IN.includes(p.mode)) throw bad(`Payment mode galat: ${p.mode}`);
  const adv = kind === 'invoice' ? await loadAdvance(body, cust, { exceptInvoice }) : null;
  const input = prepareInput({ ...body, customer: cust }, rates, settings, user, adv);
  if (kind === 'quotation') input.payments = [];
  const calc = computeBill(input);
  const advance = checkAdvanceUse(adv, calc, input);
  if (user.role === 'staff') {
    const disc = calc.lines.reduce((s, l) => s + l.discount, 0);
    if (disc > settings.rules.staff_discount_limit) throw bad(`Staff ₹${settings.rules.staff_discount_limit / 100} se zyada discount nahi de sakta`, 403);
  }
  if (kind === 'invoice' && calc.total > settings.rules.pan_limit && !cust.pan) throw bad('₹2 lakh se bade bill par customer ka PAN zaroori hai');
  if (kind === 'invoice' && calc.udhaar > 0 && (!cust.name || !cust.mobile)) throw bad('Udhaar ke liye party ka naam aur mobile zaroori hai');
  const data = {
    input: {
      lines: body.lines,
      oldLines: body.oldLines || [],
      customer: cust,
      note: body.note || '',
      advance: advance.id ? { id: advance.id, amount: body.advance.amount } : null,
    },
    calc,
    advance: advance.id ? advance : null,
    interState: input.interState,
  };
  return { settings, cust, calc, data, advance };
}
// Inside the saving transaction: lock the advance and check again (another bill may have used it meanwhile).
async function lockAdvance(c, body, cust, advance, invoiceId = 0) {
  if (!advance?.id) return;
  const a = await loadAdvance(body, cust, { exceptInvoice: invoiceId, conn: c, lock: true });
  if (advance.amount > a.left || advance.fixedMg > a.left_mg) throw bad(`Advance ${a.number} abhi kisi aur bill mein lag gaya; dobara dekho`);
}

// 269ST: one person may not pay ₹2 lakh or more in cash in one day.
async function checkCash(c, calc, partyId, mobile, date, settings) {
  const cash = calc.payments.filter(p => p.mode === 'cash').reduce((s, p) => s + p.amount, 0);
  if (cash && cash + (await cashToday(c, partyId, mobile, date)) >= settings.rules.cash_limit)
    throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST). Baaki UPI/bank se lo.');
}

// The money, khata and stock entries an invoice makes (the same for a new bill and an edited one).
async function billEntries(c, { id, number, date, partyId, calc, dueDate, userId, advance }) {
  const real = calc.payments.filter(p => p.mode !== 'advance'),
    fromAdv = calc.paid - real.reduce((s, p) => s + p.amount, 0);
  for (const p of real)
    await q(
      'INSERT INTO payments (date, party_id, invoice_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, id, 'in', p.mode, p.amount, number, userId],
      c,
    );
  if (partyId) {
    await q(
      'INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, debit, due_date, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [date, partyId, 'bill', number, id, calc.payable, dueDate, 'Bill', userId],
      c,
    );
    // Advance money is already a credit in the khata (when it was given), so only the bill's other money is written here.
    if (calc.paid - fromAdv)
      await q(
        'INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
        [date, partyId, 'bill_paid', number, id, calc.paid - fromAdv, real.map(p => `${p.mode} ${p.amount / 100}`).join(', '), userId],
        c,
      );
  }
  if (advance?.id)
    await q(
      'INSERT INTO advance_uses (advance_id, invoice_id, date, amount, fixed_mg) VALUES (?,?,?,?,?)',
      [advance.id, id, date, advance.amount, advance.fixedMg],
      c,
    );
  for (const l of calc.lines)
    if (l.huid)
      // stock register: this piece is sold now
      await q(`UPDATE stock SET status='sold', invoice_id=? WHERE huid=? AND status IN ('in','approval')`, [id, String(l.huid).toUpperCase()], c);
}

// Money received later in the party khata against this bill (RC-… entries). Edit and delete never touch these.
const laterPaid = async (c, id) => Number((await one(`SELECT COALESCE(SUM(credit),0) s FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [id], c)).s);

// Take out what billEntries wrote, so an edited bill can write its entries again.
async function removeBillEntries(c, id) {
  await q(
    `DELETE FROM payments WHERE invoice_id=? AND id NOT IN
    (SELECT pid FROM (SELECT CAST(SUBSTRING(ref_no, 4) AS UNSIGNED) pid FROM ledger WHERE invoice_id=? AND ref_type='payment') later)`,
    [id, id],
    c,
  );
  await q(`DELETE FROM ledger WHERE invoice_id=? AND ref_type IN ('bill','bill_paid')`, [id], c);
  await q('DELETE FROM advance_uses WHERE invoice_id=?', [id], c);
  await q(`UPDATE stock SET status='in', invoice_id=NULL WHERE invoice_id=?`, [id], c);
}

// Save a bill or quotation: check the rules, take the next number, write invoice + payments + party khata + stock in ONE transaction.
async function createBill(body, user, extra = {}) {
  const kind = body.kind === 'quotation' ? 'quotation' : 'invoice';
  const { settings, cust, calc, data, advance } = await checkBill(body, user, kind);
  const date = todayIST();
  return tx(async c => {
    let partyId = null;
    if (cust.name && cust.mobile) partyId = await upsertParty(cust, c);
    if (kind === 'invoice') {
      await checkCash(c, calc, partyId, cust.mobile, date, settings);
      await lockAdvance(c, body, cust, advance);
    }
    const fy = fyLabel(date);
    const B = settings.bill,
      yearStyle = kind === 'invoice' && B.number_style === 'year';
    const number = yearStyle
      ? await nextNumber(c, '20' + fy.slice(0, 2), { pad: 3, start: B.invoice_start })
      : await nextNumber(c, `${kind === 'quotation' ? B.quotation_prefix : B.invoice_prefix}/${fy}`, kind === 'invoice' ? { start: B.invoice_start } : {});
    const dueDate = calc.udhaar > 0 ? body.due_date || addDays(date, Number(settings.udhaar.due_days) || 30) : null;
    const validDays = kind === 'quotation' ? Number(body.valid_days || settings.bill.quotation_valid_days) : 0;
    const r = await q(
      `INSERT INTO invoices (kind, number, date, party_id, customer_name, mobile, address, gstin, pan, state_code,
      taxable, cgst, sgst, igst, round_off, total, old_value, payable, udhaar, due_date, valid_days, from_quotation, data, user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        kind,
        number,
        date,
        partyId,
        cust.name,
        cust.mobile,
        cust.address,
        cust.gstin,
        cust.pan,
        cust.state_code,
        calc.taxable,
        calc.cgst,
        calc.sgst,
        calc.igst,
        calc.roundOff,
        calc.total,
        calc.oldValue,
        calc.payable,
        kind === 'invoice' ? calc.udhaar : 0,
        kind === 'invoice' ? dueDate : null,
        validDays,
        extra.fromQuotation || null,
        JSON.stringify(data),
        user.id,
      ],
      c,
    );
    const id = r.insertId;
    if (kind === 'invoice') await billEntries(c, { id, number, date, partyId, calc, dueDate, userId: user.id, advance });
    await audit(user.id, kind === 'invoice' ? 'invoice_create' : 'quotation_create', kind, number, { total: calc.total, udhaar: calc.udhaar }, c);
    return { id, number };
  });
}

// Owner: change a saved bill or quotation (customer, gehne, purana gold, payment), any day.
// Number and date stay the same; the bill's own payments, khata and stock entries are written again from the new bill.
// Payments taken later in the khata stay, so the new udhaar may not be less than them.
r.put(
  '/api/bills/:id',
  owner,
  h(async (req, res) => {
    const old = await one('SELECT kind FROM invoices WHERE id=?', [req.params.id]);
    if (!old) throw bad('Bill nahi mila', 404);
    const { settings, cust, calc, data, advance } = await checkBill(req.body, req.user, old.kind, Number(req.params.id));
    const out = await tx(async c => {
      const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!b || b.status !== 'active') throw bad('Sirf chalu bill / quotation badal sakte hain (cancel, wapsi ya invoice bani quotation nahi)');
      const isInv = b.kind === 'invoice',
        date = String(b.date).slice(0, 10);
      const later = isInv ? await laterPaid(c, b.id) : 0;
      if (later > calc.udhaar)
        throw bad(
          `Is bill par baad mein ₹${(later / 100).toFixed(2)} jama ho chuka hai, naya udhaar usse kam nahi ho sakta. Pehle party khate se wo payment hatao ya badlo.`,
        );
      if (isInv) await removeBillEntries(c, b.id);
      const partyId = cust.name && cust.mobile ? await upsertParty(cust, c) : null;
      if (later && partyId !== b.party_id) throw bad('Is bill par baad mein payment aa chuka hai, isliye party (mobile) nahi badal sakti');
      if (isInv) {
        await checkCash(c, calc, partyId, cust.mobile, date, settings);
        await lockAdvance(c, req.body, cust, advance, b.id);
      }
      const dueDate = isInv && calc.udhaar > 0 ? req.body.due_date || addDays(date, Number(settings.udhaar.due_days) || 30) : null;
      await q(
        `UPDATE invoices SET party_id=?, customer_name=?, mobile=?, address=?, gstin=?, pan=?, state_code=?, taxable=?, cgst=?, sgst=?, igst=?,
      round_off=?, total=?, old_value=?, payable=?, udhaar=?, due_date=?, data=?, edited_at=NOW(), edited_by=? WHERE id=?`,
        [
          partyId,
          cust.name,
          cust.mobile,
          cust.address,
          cust.gstin,
          cust.pan,
          cust.state_code,
          calc.taxable,
          calc.cgst,
          calc.sgst,
          calc.igst,
          calc.roundOff,
          calc.total,
          calc.oldValue,
          calc.payable,
          isInv ? calc.udhaar : 0,
          dueDate,
          JSON.stringify(data),
          req.user.id,
          b.id,
        ],
        c,
      );
      if (isInv) await billEntries(c, { id: b.id, number: b.number, date, partyId, calc, dueDate, userId: req.user.id, advance });
      await audit(
        req.user.id,
        'bill_edit',
        b.kind,
        b.number,
        {
          before: { total: b.total, udhaar: b.udhaar, customer: b.customer_name, data: b.data },
          after: { total: calc.total, udhaar: calc.udhaar, customer: cust.name },
        },
        c,
      );
      return { id: b.id, number: b.number };
    });
    res.json(out);
  }),
);

// Owner: delete a bill or quotation for good (second confirmation: DELETE typed). Its payments, khata and stock
// entries go with it; the audit log keeps a full copy. Not allowed with a credit note or with later khata payments.
r.delete(
  '/api/bills/:id',
  owner,
  h(async (req, res) => {
    sureDelete(req.body);
    await tx(async c => {
      const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!b) throw bad('Bill nahi mila', 404);
      if (b.status === 'returned') throw bad('Is bill ka credit note (wapsi) ban chuka hai, isliye delete nahi hoga');
      if (await laterPaid(c, b.id)) throw bad('Is bill par baad mein payment aaya hai. Pehle party khate se wo payment hatao.');
      const copy = {
        bill: b,
        payments: await q('SELECT * FROM payments WHERE invoice_id=?', [b.id], c),
        ledger: await q('SELECT * FROM ledger WHERE invoice_id=?', [b.id], c),
        advance_uses: await q('SELECT * FROM advance_uses WHERE invoice_id=?', [b.id], c),
      };
      await q('DELETE FROM payments WHERE invoice_id=?', [b.id], c);
      await q('DELETE FROM ledger WHERE invoice_id=?', [b.id], c);
      await q('DELETE FROM advance_uses WHERE invoice_id=?', [b.id], c); // the advance is free again
      await q(`UPDATE stock SET status='in', invoice_id=NULL WHERE invoice_id=?`, [b.id], c);
      await q(`UPDATE invoices SET status='active', converted_to=NULL WHERE converted_to=?`, [b.id], c); // its quotation can be used again
      await q('DELETE FROM invoices WHERE id=?', [b.id], c);
      await audit(req.user.id, 'bill_delete', b.kind, b.number, copy, c);
    });
    res.json({ ok: true });
  }),
);

// Save a new bill / quotation.
r.post(
  '/api/bills',
  h(async (req, res) => res.json(await createBill(req.body, req.user))),
);

// Bill list with search (number, name, mobile) and date range. Newest first.
r.get(
  '/api/bills',
  h(async (req, res) => {
    const { kind = 'invoice', from = '2000-01-01', to = '2999-12-31' } = req.query,
      s = `%${req.query.q || ''}%`;
    // With search text: look through the narrow "find" index. Without: newest first straight from the primary key.
    const use = req.query.q ? 'FORCE INDEX (find)' : '';
    // staff name by subquery: a JOIN on the tiny users table makes MariaDB sort every bill instead of reading the newest 300
    res.json(
      await q(
        `SELECT i.id, i.kind, i.number, i.date, i.customer_name, i.mobile, i.total, i.payable, i.udhaar, i.status, (SELECT name FROM users WHERE id=i.user_id) staff
    FROM invoices i ${use} WHERE i.kind=? AND i.date BETWEEN ? AND ? AND (i.number LIKE ? OR i.customer_name LIKE ? OR i.mobile LIKE ?)
    ORDER BY i.id DESC LIMIT 300`,
        [kind, from, to, s, s, s],
      ),
    );
  }),
);

// One bill with its payments, what is still open, and the UPI QR for the open amount.
r.get(
  '/api/bills/:id',
  h(async (req, res) => {
    const b = await one('SELECT i.*, u.name staff FROM invoices i JOIN users u ON u.id=i.user_id WHERE i.id=?', [req.params.id]);
    if (!b) throw bad('Bill nahi mila', 404);
    b.data = typeof b.data === 'string' ? JSON.parse(b.data) : b.data;
    const settings = await getSettings();
    const payments = await q('SELECT mode, amount, date FROM payments WHERE invoice_id=? AND cancelled=0 ORDER BY id', [b.id]);
    for (const u of await q(
      `SELECT u.amount, u.date, u.fixed_mg, a.number, a.purity, a.rate FROM advance_uses u JOIN advances a ON a.id=u.advance_id WHERE u.invoice_id=? AND u.cancelled=0`,
      [b.id],
    ))
      payments.push({ mode: 'advance', amount: u.amount, date: u.date, number: u.number, fixed_mg: u.fixed_mg, purity: u.purity, rate: u.rate });
    let open = Number(b.udhaar);
    if (b.kind === 'invoice' && b.party_id)
      open = Number((await one(`SELECT ? - COALESCE(SUM(credit),0) o FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.udhaar, b.id])).o);
    const qrAmount = b.kind === 'invoice' ? open : Number(b.payable);
    let qr = null;
    if (settings.upi.qr && settings.upi.id && qrAmount > 0 && b.status === 'active')
      qr = await QRCode.toDataURL(upiLink({ upiId: settings.upi.id, payee: settings.upi.payee || settings.shop.name, paise: qrAmount, note: b.number }), {
        margin: 1,
        width: 220,
      });
    const creditNote = b.status === 'returned' ? await one('SELECT * FROM credit_notes WHERE invoice_id=?', [b.id]) : null;
    res.json({ bill: b, payments, open, qr, words: inWords(Number(b.total)), settings, creditNote });
  }),
);

// Owner: cancel a bill made by mistake, any day (money and stock are reversed, the bill stays as CANCELLED).
r.post(
  '/api/bills/:id/cancel',
  owner,
  h(async (req, res) => {
    const reason = String(req.body.reason || '').trim();
    if (!reason) throw bad('Cancel karne ka kaaran likho');
    await tx(async c => {
      const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!b || b.status !== 'active') throw bad('Ye bill cancel nahi ho sakta');
      const later = await one(`SELECT COUNT(*) n FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.id], c);
      if (later.n) throw bad('Is bill par baad mein payment aa chuka hai. Pehle us payment ko sambhalo.');
      await q(`UPDATE invoices SET status='cancelled', cancel_reason=?, cancelled_by=?, cancelled_at=NOW() WHERE id=?`, [reason, req.user.id, b.id], c);
      await q('UPDATE payments SET cancelled=1 WHERE invoice_id=?', [b.id], c);
      const fromAdv = Number((await one('SELECT COALESCE(SUM(amount),0) s FROM advance_uses WHERE invoice_id=? AND cancelled=0', [b.id], c)).s);
      await q('UPDATE advance_uses SET cancelled=1 WHERE invoice_id=?', [b.id], c); // the advance is free again
      if (b.party_id && b.kind === 'invoice') {
        // Reverse, never delete: khata keeps the trail. Advance money goes back to the advance, not out of the khata.
        const paid = Number(b.payable) - Number(b.udhaar) - fromAdv;
        await q(
          'INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [todayIST(), b.party_id, 'cancel', b.number, b.id, b.payable, paid, 'Bill cancel: ' + reason, req.user.id],
          c,
        );
      }
      await q(`UPDATE stock SET status='in', invoice_id=NULL WHERE invoice_id=?`, [b.id], c);
      await audit(req.user.id, 'bill_cancel', b.kind, b.number, { reason }, c);
    });
    res.json({ ok: true });
  }),
);

// Whole-bill sales return on any later day: GST credit note, money back, khata and stock reversed.
// shortcut: whole bill only; part return = return the bill and make a new one for what the customer keeps.
r.post(
  '/api/bills/:id/return',
  owner,
  h(async (req, res) => {
    const reason = String(req.body.reason || '').trim();
    if (!reason) throw bad('Wapsi ka kaaran likho');
    const refunds = (req.body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
    for (const p of refunds) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Wapas diya paisa galat hai');
    const refund = refunds.reduce((x, p) => x + p.amount, 0);
    const settings = await getSettings();
    const out = await tx(async c => {
      const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!b || b.kind !== 'invoice' || b.status !== 'active') throw bad('Is bill ki wapsi nahi ho sakti');
      const later = Number((await one(`SELECT COALESCE(SUM(credit),0) s FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.id], c)).s);
      // Customer gave: money on the bill + later payments + old gold taken in exchange.
      const given = Number(b.payable) - Number(b.udhaar) + later + Number(b.old_value);
      if (refund > given) throw bad(`Customer ne is bill par kul ₹${(given / 100).toFixed(2)} hi diya hai (purana gold milakar)`);
      if (!b.party_id && refund !== given) throw bad(`Bina party wale bill par poora ₹${(given / 100).toFixed(2)} wapas dena hoga`);
      const date = todayIST();
      const number = await nextNumber(c, `${settings.bill.credit_prefix || 'CN'}/${fyLabel(date)}`);
      const ins = await q(
        `INSERT INTO credit_notes (number, date, invoice_id, party_id, reason, taxable, cgst, sgst, igst, total, refund, data, user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [number, date, b.id, b.party_id, reason, b.taxable, b.cgst, b.sgst, b.igst, b.total, refund, JSON.stringify({ refunds, given }), req.user.id],
        c,
      );
      await q(`UPDATE invoices SET status='returned' WHERE id=?`, [b.id], c);
      for (const p of refunds)
        await q(
          'INSERT INTO payments (date, party_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?)',
          [date, b.party_id, 'out', p.mode, p.amount, `${number} wapsi (${b.number})`, req.user.id],
          c,
        );
      if (b.party_id)
        await q(
          'INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [date, b.party_id, 'return', number, b.id, b.total, refund, `Bill ${b.number} wapsi: ${reason}`, req.user.id],
          c,
        );
      await q(`UPDATE stock SET status='in', invoice_id=NULL WHERE invoice_id=?`, [b.id], c);
      await audit(req.user.id, 'bill_return', 'invoice', b.number, { credit_note: number, refund, reason }, c);
      return { id: ins.insertId, number };
    });
    res.json(out);
  }),
);

// Quotation -> real bill at today's rate.
r.post(
  '/api/bills/:id/convert',
  h(async (req, res) => {
    const qt = await one(`SELECT * FROM invoices WHERE id=? AND kind='quotation'`, [req.params.id]);
    if (!qt || qt.status !== 'active') throw bad('Quotation nahi mili ya pehle hi badal chuki hai');
    const data = typeof qt.data === 'string' ? JSON.parse(qt.data) : qt.data;
    let lines = data.input.lines;
    if (req.body.keepQuotationRate) {
      if (req.user.role !== 'owner') throw bad('Quotation wala rate sirf owner rakh sakta hai', 403);
      lines = lines.map((l, i) => ({ ...l, rate: (data.calc.lines[i].rate / 100).toFixed(2) }));
    }
    const r = await createBill(
      {
        kind: 'invoice',
        customer: { ...data.input.customer, ...(req.body.customer || {}) },
        lines,
        oldLines: req.body.oldLines || data.input.oldLines,
        payments: req.body.payments || [],
        due_date: req.body.due_date,
      },
      req.user,
      { fromQuotation: qt.id },
    );
    await q(`UPDATE invoices SET status='converted', converted_to=? WHERE id=?`, [r.id, qt.id]);
    await audit(req.user.id, 'quotation_convert', 'quotation', qt.number, { invoice: r.number });
    res.json(r);
  }),
);

// ---------- old gold purchase voucher ----------
// Check a voucher before it is saved (new or edited): seller, lines at the 24K / 999 board rate, payments.
async function checkPurchase(body, user) {
  const settings = await getSettings(),
    rates = await rateMap();
  const { name, mobile, address = '', id_last4 = '', test_method = '' } = body;
  if (!name || !MOBILE.test(mobile || '')) throw bad('Bechne wale ka naam aur 10 ank ka mobile zaroori hai');
  if (id_last4 && !/^\d{4}$/.test(id_last4)) throw bad('ID proof ke sirf aakhri 4 ank daalo');
  const input = prepareInput({ lines: [], oldLines: body.lines || [] }, rates, settings, user);
  if (!input.oldLines.length) throw bad('Kam se kam ek line daalo');
  const lines = input.oldLines.map(oldLine);
  const total = Math.round(lines.reduce((s, l) => s + l.value, 0) / 100) * 100;
  const pays = (body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  for (const p of pays) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Payment galat hai');
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  if (paid > total) throw bad('Payment voucher se zyada hai');
  return { settings, seller: { name, mobile, address, id_last4, test_method }, lines, total, pays, paid };
}
// The money and khata entries a voucher makes. The khata row is found again by its voucher number (ref_no).
async function purchaseEntries(c, { id, number, date, partyId, total, pays, paid, userId }) {
  for (const p of pays)
    await q(
      'INSERT INTO payments (date, party_id, purchase_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, id, 'out', p.mode, p.amount, number, userId],
      c,
    );
  await q(
    'INSERT INTO ledger (date, party_id, ref_type, ref_no, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
    [date, partyId, 'purchase', number, total, paid, 'Purana gold/chandi kharid', userId],
    c,
  );
}
const removePurchaseEntries = async (c, p) => {
  await q('DELETE FROM payments WHERE purchase_id=?', [p.id], c);
  await q(`DELETE FROM ledger WHERE ref_no=? AND ref_type IN ('purchase','cancel') AND party_id=?`, [p.number, p.party_id], c);
};

r.post(
  '/api/purchases',
  h(async (req, res) => {
    const { settings, seller, lines, total, pays, paid } = await checkPurchase(req.body, req.user);
    const out = await tx(async c => {
      const partyId = await upsertParty(seller, c);
      const date = todayIST();
      const number = await nextNumber(c, `${settings.bill.purchase_prefix}/${fyLabel(date)}`);
      const r = await q(
        'INSERT INTO purchases (number, date, party_id, name, mobile, id_last4, test_method, data, total, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [number, date, partyId, seller.name, seller.mobile, seller.id_last4, seller.test_method, JSON.stringify({ lines, payments: pays }), total, req.user.id],
        c,
      );
      await purchaseEntries(c, { id: r.insertId, number, date, partyId, total, pays, paid, userId: req.user.id });
      await audit(req.user.id, 'purchase_create', 'purchase', number, { total }, c);
      return { id: r.insertId, number };
    });
    res.json(out);
  }),
);
// Owner: change a voucher, any day (same number and date; payments and khata written again).
r.put(
  '/api/purchases/:id',
  owner,
  h(async (req, res) => {
    const { seller, lines, total, pays, paid } = await checkPurchase(req.body, req.user);
    await tx(async c => {
      const p = await one('SELECT * FROM purchases WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!p || p.status !== 'active') throw bad('Sirf chalu voucher badal sakte hain');
      await removePurchaseEntries(c, p);
      const partyId = await upsertParty(seller, c);
      await q(
        `UPDATE purchases SET party_id=?, name=?, mobile=?, id_last4=?, test_method=?, data=?, total=?, edited_at=NOW(), edited_by=? WHERE id=?`,
        [partyId, seller.name, seller.mobile, seller.id_last4, seller.test_method, JSON.stringify({ lines, payments: pays }), total, req.user.id, p.id],
        c,
      );
      await purchaseEntries(c, { id: p.id, number: p.number, date: String(p.date).slice(0, 10), partyId, total, pays, paid, userId: req.user.id });
      await audit(
        req.user.id,
        'purchase_edit',
        'purchase',
        p.number,
        { before: { total: p.total, name: p.name, data: p.data }, after: { total, name: seller.name } },
        c,
      );
    });
    res.json({ ok: true });
  }),
);
// Owner: delete a voucher for good (DELETE typed). Payments and khata go with it; the audit log keeps a copy.
r.delete(
  '/api/purchases/:id',
  owner,
  h(async (req, res) => {
    sureDelete(req.body);
    await tx(async c => {
      const p = await one('SELECT * FROM purchases WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!p) throw bad('Voucher nahi mila', 404);
      await removePurchaseEntries(c, p);
      await q('DELETE FROM purchases WHERE id=?', [p.id], c);
      await audit(req.user.id, 'purchase_delete', 'purchase', p.number, { purchase: p }, c);
    });
    res.json({ ok: true });
  }),
);
// Owner: cancel a kharid voucher (the payment is cancelled too).
r.post(
  '/api/purchases/:id/cancel',
  owner,
  h(async (req, res) => {
    const reason = String(req.body.reason || '').trim();
    if (!reason) throw bad('Cancel karne ka kaaran likho');
    await tx(async c => {
      const p = await one('SELECT * FROM purchases WHERE id=? FOR UPDATE', [req.params.id], c);
      if (!p || p.status !== 'active') throw bad('Ye voucher cancel nahi ho sakta');
      const data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data;
      const paid = data.payments.reduce((s, x) => s + x.amount, 0);
      await q(`UPDATE purchases SET status='cancelled' WHERE id=?`, [p.id], c);
      await q('UPDATE payments SET cancelled=1 WHERE purchase_id=?', [p.id], c);
      if (p.party_id)
        await q(
          'INSERT INTO ledger (date, party_id, ref_type, ref_no, debit, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
          [todayIST(), p.party_id, 'cancel', p.number, p.total, paid, 'Voucher cancel: ' + reason, req.user.id],
          c,
        );
      await audit(req.user.id, 'purchase_cancel', 'purchase', p.number, { reason }, c);
    });
    res.json({ ok: true });
  }),
);
// Kharid voucher list, newest first.
r.get(
  '/api/purchases',
  h(async (req, res) => {
    const { from = '2000-01-01', to = '2999-12-31' } = req.query;
    res.json(await q('SELECT id, number, date, name, mobile, total, status FROM purchases WHERE date BETWEEN ? AND ? ORDER BY id DESC LIMIT 300', [from, to]));
  }),
);
// One kharid voucher.
r.get(
  '/api/purchases/:id',
  h(async (req, res) => {
    const p = await one('SELECT * FROM purchases WHERE id=?', [req.params.id]);
    if (!p) throw bad('Voucher nahi mila', 404);
    p.data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data;
    res.json({ purchase: p, settings: await getSettings(), words: inWords(Number(p.total)) });
  }),
);

// ---------- stock register ----------
r.get(
  '/api/stock',
  h(async (req, res) => {
    const st = ['in', 'sold', 'out', 'approval'].includes(req.query.status) ? req.query.status : 'in',
      s = `%${req.query.q || ''}%`;
    const rows = await q(
      `SELECT s.*, i.number bill_no FROM stock s LEFT JOIN invoices i ON i.id=s.invoice_id
    WHERE s.status=? AND (s.item LIKE ? OR s.huid LIKE ? OR s.purity LIKE ? OR s.approval_name LIKE ? OR s.approval_mobile LIKE ?) ORDER BY s.id DESC LIMIT 1000`,
      [st, s, s, s, s, s],
    );
    const summary = await q(
      `SELECT metal, purity, COUNT(*) n, SUM(pcs) pcs, SUM(gross_mg) gross_mg, SUM(net_mg) net_mg FROM stock WHERE status='in' GROUP BY metal, purity ORDER BY metal, purity`,
    );
    const approval = await one(`SELECT COUNT(*) n, COALESCE(SUM(net_mg),0) net_mg FROM stock WHERE status='approval'`);
    res.json({ rows, summary, approval });
  }),
);
// Look up a piece by HUID while typing a bill (fills metal, purity, weight).
r.get(
  '/api/stock/huid/:huid',
  h(async (req, res) => {
    const it = await one(`SELECT * FROM stock WHERE huid=?`, [String(req.params.huid).toUpperCase()]);
    if (!it) throw bad('Is HUID ka saamaan stock mein nahi hai', 404);
    if (!['in', 'approval'].includes(it.status)) throw bad(`Ye HUID ${it.status === 'sold' ? 'bik chuka hai' : 'stock se bahar hai'}`, 409);
    res.json(it);
  }),
);
// Check a stock piece (new or edited). id = the piece being edited, so its own HUID is not a duplicate.
async function checkStock(b, id = 0) {
  const huid =
    String(b.huid || '')
      .trim()
      .toUpperCase() || null;
  if (!['gold', 'silver'].includes(b.metal)) throw bad('Metal galat hai');
  if (!(b.metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(b.purity)) throw bad('Purity galat hai');
  if (huid && !/^[A-Z0-9]{6}$/.test(huid)) throw bad('HUID 6 akshar/ank ka hota hai');
  const item = String(b.item || '').trim();
  if (!item) throw bad('Saamaan ka naam likho');
  const gross = toMg(b.gross),
    less = toMg(b.less),
    pcs = Math.max(1, Number(b.pcs) || 1);
  if (!(gross > 0) || less < 0 || less >= gross) throw bad('Weight galat hai');
  if (huid && (await one('SELECT id FROM stock WHERE huid=? AND id<>?', [huid, id]))) throw bad('Ye HUID pehle se stock register mein hai');
  return { huid, metal: b.metal, purity: b.purity, item, pcs, gross, less, note: String(b.note || '').slice(0, 250) };
}
// Add a piece to stock.
r.post(
  '/api/stock',
  h(async (req, res) => {
    const x = await checkStock(req.body);
    const ins = await q('INSERT INTO stock (huid, metal, purity, item, pcs, gross_mg, less_mg, net_mg, note, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)', [
      x.huid,
      x.metal,
      x.purity,
      x.item,
      x.pcs,
      x.gross,
      x.less,
      x.gross - x.less,
      x.note,
      req.user.id,
    ]);
    await audit(req.user.id, 'stock_add', 'stock', ins.insertId, { huid: x.huid, item: x.item, gross: x.gross });
    res.json({ id: ins.insertId });
  }),
);
// Owner: correct a piece that is still in the shop or on approval (a sold piece is fixed through its bill).
r.put(
  '/api/stock/:id',
  owner,
  h(async (req, res) => {
    const x = await checkStock(req.body, Number(req.params.id));
    const u = await q(
      `UPDATE stock SET huid=?, metal=?, purity=?, item=?, pcs=?, gross_mg=?, less_mg=?, net_mg=?, note=? WHERE id=? AND status IN ('in','approval')`,
      [x.huid, x.metal, x.purity, x.item, x.pcs, x.gross, x.less, x.gross - x.less, x.note, req.params.id],
    );
    if (!u.affectedRows) throw bad('Sirf dukaan mein rakha ya approval wala saamaan badal sakte hain');
    await audit(req.user.id, 'stock_edit', 'stock', req.params.id, x);
    res.json({ ok: true });
  }),
);
// Owner: delete a piece entered by mistake (DELETE typed). A sold piece belongs to its bill and stays.
r.delete(
  '/api/stock/:id',
  owner,
  h(async (req, res) => {
    sureDelete(req.body);
    const it = await one('SELECT * FROM stock WHERE id=?', [req.params.id]);
    if (!it) throw bad('Saamaan nahi mila', 404);
    if (it.status === 'sold') throw bad('Ye saamaan bill par bik chuka hai. Pehle bill badlo ya delete karo.');
    await q(`DELETE FROM stock WHERE id=? AND status<>'sold'`, [it.id]);
    await audit(req.user.id, 'stock_delete', 'stock', it.id, it);
    res.json({ ok: true });
  }),
);
// Owner: piece left the shop without a bill (melted, given to karigar, lost) - reason required.
r.post(
  '/api/stock/:id/out',
  owner,
  h(async (req, res) => {
    const note = String(req.body.note || '').trim();
    if (!note) throw bad('Kyun nikala, likho (galaya, karigar ko diya…)');
    const u = await q(`UPDATE stock SET status='out', note=CONCAT(note, ?) WHERE id=? AND status='in'`, [` | Bahar: ${note}`.slice(0, 250), req.params.id]);
    if (!u.affectedRows) throw bad('Ye saamaan stock mein nahi hai');
    await audit(req.user.id, 'stock_out', 'stock', req.params.id, { note });
    res.json({ ok: true });
  }),
);

// Approval: a piece goes home with a customer to show the family. It comes back, or gets billed by its HUID.
r.post(
  '/api/stock/:id/approval',
  h(async (req, res) => {
    const name = String(req.body.name || '').trim(),
      mobile = String(req.body.mobile || '').trim();
    if (!name || !MOBILE.test(mobile)) throw bad('Approval par dene ke liye naam aur 10 ank ka mobile zaroori hai');
    const u = await q(`UPDATE stock SET status='approval', approval_name=?, approval_mobile=?, approval_date=? WHERE id=? AND status='in'`, [
      name,
      mobile,
      todayIST(),
      req.params.id,
    ]);
    if (!u.affectedRows) throw bad('Ye saamaan dukaan mein nahi hai');
    await audit(req.user.id, 'stock_approval', 'stock', req.params.id, { name, mobile });
    res.json({ ok: true });
  }),
);
// Approval piece came back to the shop.
r.post(
  '/api/stock/:id/back',
  h(async (req, res) => {
    const u = await q(`UPDATE stock SET status='in', approval_name='', approval_mobile='', approval_date=NULL WHERE id=? AND status='approval'`, [
      req.params.id,
    ]);
    if (!u.affectedRows) throw bad('Ye saamaan approval par nahi hai');
    await audit(req.user.id, 'stock_approval_back', 'stock', req.params.id, {});
    res.json({ ok: true });
  }),
);
// Tag labels: QR holds the HUID, so a scanner types it straight into the bill's HUID box.
r.get(
  '/api/stock/labels',
  h(async (req, res) => {
    const ids = String(req.query.ids || '')
      .split(',')
      .map(Number)
      .filter(n => n > 0)
      .slice(0, 200);
    if (!ids.length) throw bad('Kaunse saamaan ka label, chuno');
    const rows = await q(
      `SELECT id, huid, metal, purity, item, pcs, gross_mg, less_mg, net_mg FROM stock WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
      ids,
    );
    for (const x of rows) x.qr = x.huid ? await QRCode.toDataURL(x.huid, { margin: 0, width: 120 }) : null;
    res.json({ rows, shop: (await getSettings()).shop.name });
  }),
);

export default r;
