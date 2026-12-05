// Khata service: parties, payments (jama / diya), udhaar list and follow-up diary,
// purani girvi (interest, jama, chhudana, neelam), bulk import, and the karigar (goldsmith) khata.
import express from 'express';
import { q, one, pool, tx, audit, getSettings } from '../../shared/db.js';
import { aging, girviInterest, toPaise, toMg, toBp, karigarBalance } from '../../shared/calc.js';
import { h, bad, owner, todayIST, addDays, MODES_IN, MOBILE, editable, tooOld, sureDelete } from '../../shared/http.js';
import { upsertParty, openBills, cashToday, udhaarList } from '../../shared/khata.js';
import { importRows, importTemplate } from './importer.js';

const r = express.Router();

r.get('/api/parties', h(async (req, res) => {
  const s = `%${req.query.q || ''}%`;
  res.json(await q(`SELECT p.*, COALESCE(SUM(l.debit - l.credit),0) balance FROM parties p LEFT JOIN ledger l ON l.party_id=p.id
    WHERE p.name LIKE ? OR p.mobile LIKE ? GROUP BY p.id ORDER BY p.name LIMIT 200`, [s, s]));
}));
r.post('/api/parties', h(async (req, res) => {
  const id = await upsertParty(req.body, pool, true);
  await audit(req.user.id, 'party_create', 'party', id, req.body);
  res.json({ id });
}));
r.get('/api/parties/:id', h(async (req, res) => {
  const p = await one('SELECT * FROM parties WHERE id=?', [req.params.id]);
  if (!p) throw bad('Party nahi mili', 404);
  const rows = await q('SELECT * FROM ledger WHERE party_id=? ORDER BY date, id', [p.id]);
  let bal = 0; for (const r of rows) { bal += Number(r.debit) - Number(r.credit); r.balance = bal; }
  const bills = await openBills(p.id);
  res.json({ party: p, ledger: rows, balance: bal, aging: aging(rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })), todayIST()), openBills: bills });
}));

// Owner: correct a party's name, mobile, address, GSTIN, PAN. Old bills keep the details printed on them.
r.put('/api/parties/:id', owner, h(async (req, res) => {
  const b = req.body, name = String(b.name || '').trim(), mobile = String(b.mobile || '').trim();
  const gstin = String(b.gstin || '').trim().toUpperCase(), pan = String(b.pan || '').trim().toUpperCase();
  if (!name || !MOBILE.test(mobile)) throw bad('Party ka naam aur sahi 10 ank ka mobile chahiye');
  if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) throw bad('GSTIN galat hai');
  if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw bad('PAN galat hai');
  if (await one('SELECT id FROM parties WHERE mobile=? AND id<>?', [mobile, req.params.id])) throw bad('Is mobile se doosri party pehle se hai');
  const u = await q('UPDATE parties SET name=?, mobile=?, address=?, gstin=?, pan=?, state_code=? WHERE id=?',
    [name, mobile, String(b.address || '').trim(), gstin, pan, String(b.state_code || (gstin ? gstin.slice(0, 2) : '')).trim(), req.params.id]);
  if (!u.affectedRows) throw bad('Party nahi mili', 404);
  await audit(req.user.id, 'party_edit', 'party', req.params.id, { name, mobile });
  res.json({ ok: true });
}));
// Owner: delete a party made by mistake (DELETE typed). Only when nothing is written against it.
r.delete('/api/parties/:id', owner, h(async (req, res) => {
  sureDelete(req.body);
  const p = await one('SELECT * FROM parties WHERE id=?', [req.params.id]);
  if (!p) throw bad('Party nahi mili', 404);
  const used = await one(`SELECT (SELECT COUNT(*) FROM ledger WHERE party_id=?) + (SELECT COUNT(*) FROM invoices WHERE party_id=?)
    + (SELECT COUNT(*) FROM purchases WHERE party_id=?) + (SELECT COUNT(*) FROM payments WHERE party_id=?) + (SELECT COUNT(*) FROM girvi WHERE party_id=?) n`, Array(5).fill(p.id));
  if (Number(used.n)) throw bad('Is party ke bill / khata entries hain, isliye delete nahi hogi. Pehle wo entries hatao, ya naam-mobile badal do.');
  await q('DELETE FROM udhaar_followups WHERE party_id=?', [p.id]);
  await q('DELETE FROM parties WHERE id=?', [p.id]);
  await audit(req.user.id, 'party_delete', 'party', p.id, p);
  res.json({ ok: true });
}));

// ---------- payments (jama / diya) ----------
r.post('/api/payments', h(async (req, res) => {
  const { party_id, mode, invoice_id = null, direction = 'in', note = '' } = req.body;
  const amount = toPaise(req.body.amount);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  if (!MODES_IN.includes(mode)) throw bad('Mode galat hai');
  if (!['in', 'out'].includes(direction)) throw bad('Direction galat hai');
  const settings = await getSettings();
  const out = await tx(async c => {
    const p = await one('SELECT * FROM parties WHERE id=?', [party_id], c);
    if (!p) throw bad('Party nahi mili');
    const date = todayIST();
    if (invoice_id) {
      const ob = (await openBills(p.id, c)).find(b => b.id === Number(invoice_id));
      if (!ob) throw bad('Is bill par koi udhaar baaki nahi');
      if (direction !== 'in' || amount > Number(ob.open_amount)) throw bad('Amount bill ke baaki se zyada hai');
    }
    if (direction === 'in' && mode === 'cash' && amount + await cashToday(c, p.id, p.mobile, date) >= settings.rules.cash_limit)
      throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST)');
    const r = await q('INSERT INTO payments (date, party_id, invoice_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, p.id, invoice_id || null, direction, mode, amount, note, req.user.id], c);
    const ref = `RC-${r.insertId}`;
    await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, debit, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [date, p.id, 'payment', ref, invoice_id || null, direction === 'out' ? amount : 0, direction === 'in' ? amount : 0, `${mode}${note ? ' · ' + note : ''}`, req.user.id], c);
    await audit(req.user.id, 'payment_create', 'payment', ref, { party: p.id, amount, mode, direction, invoice_id }, c);
    return { id: r.insertId, ref };
  });
  res.json(out);
}));

// A payment entered in the party khata (ref RC-<id>). Bill-time, voucher, girvi and karigar money is changed through those pages.
async function khataPayment(c, id) {
  const p = await one('SELECT * FROM payments WHERE id=? FOR UPDATE', [id], c);
  const l = p && await one(`SELECT * FROM ledger WHERE ref_type='payment' AND ref_no=? FOR UPDATE`, ['RC-' + p.id], c);
  if (!p || !l) throw bad('Ye khata payment nahi mila (bill ya voucher ka paisa us bill / voucher ko badal kar theek karo)', 404);
  return { p, l };
}
// Owner: correct amount, mode or note of a khata payment within the edit window.
r.put('/api/payments/:id', owner, h(async (req, res) => {
  const amount = toPaise(req.body.amount), mode = req.body.mode, note = String(req.body.note || '').trim().slice(0, 200);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  if (!MODES_IN.includes(mode)) throw bad('Mode galat hai');
  const settings = await getSettings();
  await tx(async c => {
    const { p, l } = await khataPayment(c, req.params.id);
    if (!editable(p.date, settings.rules.edit_days)) throw bad(tooOld(settings.rules.edit_days));
    if (p.invoice_id) { // still not more than what was open on that bill
      const b = await one(`SELECT i.udhaar - COALESCE((SELECT SUM(credit) FROM ledger WHERE invoice_id=i.id AND ref_type='payment' AND id<>?),0) open_amount FROM invoices i WHERE i.id=?`, [l.id, p.invoice_id], c);
      if (b && amount > Number(b.open_amount)) throw bad(`Is bill par sirf ₹${(Number(b.open_amount) / 100).toFixed(2)} baaki tha`);
    }
    if (p.direction === 'in' && mode === 'cash') {
      const party = await one('SELECT mobile FROM parties WHERE id=?', [p.party_id], c);
      const others = await cashToday(c, p.party_id, party?.mobile, String(p.date).slice(0, 10)) - (p.mode === 'cash' && !p.cancelled ? Number(p.amount) : 0);
      if (amount + others >= settings.rules.cash_limit) throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST)');
    }
    await q('UPDATE payments SET mode=?, amount=?, note=? WHERE id=?', [mode, amount, note, p.id], c);
    await q('UPDATE ledger SET debit=?, credit=?, note=? WHERE id=?', [p.direction === 'out' ? amount : 0, p.direction === 'in' ? amount : 0, `${mode}${note ? ' · ' + note : ''}`, l.id], c);
    await audit(req.user.id, 'payment_edit', 'payment', l.ref_no, { before: { amount: p.amount, mode: p.mode, note: p.note }, after: { amount, mode, note } }, c);
  });
  res.json({ ok: true });
}));
// Owner: delete a khata payment entered by mistake (DELETE typed). The audit log keeps a copy.
r.delete('/api/payments/:id', owner, h(async (req, res) => {
  sureDelete(req.body);
  const settings = await getSettings();
  await tx(async c => {
    const { p, l } = await khataPayment(c, req.params.id);
    if (!editable(p.date, settings.rules.edit_days)) throw bad(tooOld(settings.rules.edit_days));
    await q('DELETE FROM ledger WHERE id=?', [l.id], c);
    await q('DELETE FROM payments WHERE id=?', [p.id], c);
    await audit(req.user.id, 'payment_delete', 'payment', l.ref_no, { payment: p, ledger: l }, c);
  });
  res.json({ ok: true });
}));

// ---------- udhaar ----------
// Full list: balance, how old, last reminder, latest vaada and `next` (what to do today).
r.get('/api/udhaar', h(async (req, res) => res.json(await udhaarList())));

// Small counts for the menu badge and the udhaar page header.
r.get('/api/udhaar/summary', h(async (req, res) => {
  const list = (await udhaarList()).filter(u => u.balance > 0);
  const count = k => list.filter(u => u.next === k).length;
  res.json({
    parties: list.length, total: list.reduce((s, u) => s + u.balance, 0), overdue: list.filter(u => u.overdue).length,
    remind: count('remind'), promiseToday: count('promise_today'), promiseBroken: count('promise_broken'),
    todo: count('remind') + count('promise_today') + count('promise_broken'),
  });
}));

// Follow-up diary of one party, newest first.
r.get('/api/udhaar/:partyId/followups', h(async (req, res) => {
  res.json(await q(`SELECT f.*, u.name staff FROM udhaar_followups f JOIN users u ON u.id=f.user_id
    WHERE f.party_id=? ORDER BY f.id DESC LIMIT 200`, [req.params.partyId]));
}));

// Write one diary line:
//   reminder: a WhatsApp reminder was sent (the app logs it when the WhatsApp button is pressed)
//   promise:  the party promised to pay `promise_amount` by `promise_date`
//   note:     anything else ("phone band tha", "beta dega")
r.post('/api/udhaar/:partyId/followup', h(async (req, res) => {
  const kind = req.body.kind, note = String(req.body.note || '').trim().slice(0, 250), today = todayIST();
  if (!['reminder', 'promise', 'note'].includes(kind)) throw bad('Entry ka type galat hai');
  const p = await one('SELECT id, name FROM parties WHERE id=?', [req.params.partyId]);
  if (!p) throw bad('Party nahi mili', 404);
  let promiseDate = null, promiseAmount = 0;
  if (kind === 'promise') {
    promiseDate = String(req.body.promise_date || '');
    promiseAmount = toPaise(req.body.promise_amount || 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(promiseDate) || promiseDate < today) throw bad('Vaade ki tareekh aaj ya aage ki honi chahiye');
    if (promiseDate > addDays(today, 366)) throw bad('Vaada ek saal ke andar ka hi likho');
    if (!(promiseAmount >= 0)) throw bad('Amount sahi bharo');
  }
  if (kind === 'note' && !note) throw bad('Note likho');
  const ins = await q('INSERT INTO udhaar_followups (party_id, date, kind, promise_date, promise_amount, note, user_id) VALUES (?,?,?,?,?,?,?)',
    [p.id, today, kind, promiseDate, promiseAmount, note, req.user.id]);
  await audit(req.user.id, 'udhaar_' + kind, 'party', p.id, { promiseDate, promiseAmount, note });
  res.json({ id: ins.insertId });
}));

// ---------- girvi ----------

// Girvi: only records brought in by import (giving new girvi needs a money-lending licence).
async function girviCalc(g, settings, to = todayIST()) {
  const gs = settings.girvi, paid = Number(g.paid);
  const end = g.status === 'chalu' ? to : (g.released_on || to);
  const i = girviInterest({ principal: Number(g.principal), rateBp: g.rate_bp, from: g.date, to: end, method: gs.method, minMonths: gs.min_months, paid });
  return { ...g, ...i, old: g.status === 'chalu' && i.months > Number(gs.overdue_months || 12) };
}
const girviRow = (id, c) => one('SELECT * FROM girvi WHERE id=?' + (c ? ' FOR UPDATE' : ''), [id], c);

r.get('/api/girvi', h(async (req, res) => {
  const settings = await getSettings(), s = `%${req.query.q || ''}%`;
  const st = ['chalu', 'chhuda', 'neelam'].includes(req.query.status) ? req.query.status : null;
  const rows = await q(`SELECT * FROM girvi WHERE (? IS NULL OR status=?) AND (old_no LIKE ? OR name LIKE ? OR mobile LIKE ? OR item LIKE ?) ORDER BY status, date LIMIT 1000`, [st, st, s, s, s, s]);
  res.json(await Promise.all(rows.map(g => girviCalc(g, settings))));
}));
r.get('/api/girvi/:id', h(async (req, res) => {
  const g = await girviRow(req.params.id);
  if (!g) throw bad('Girvi nahi mili', 404);
  const settings = await getSettings();
  res.json({ girvi: await girviCalc(g, settings), payments: await q('SELECT gp.*, u.name user FROM girvi_payments gp JOIN users u ON u.id=gp.user_id WHERE girvi_id=? ORDER BY id', [g.id]), settings });
}));

// Money taken on a girvi also goes into payments, so day book / cash book show it.
async function girviMoney(c, g, user, kind, mode, amount, note) {
  let paymentId = null;
  if (kind !== 'maafi' && amount > 0) {
    if (!MODES_IN.includes(mode)) throw bad('Mode galat hai');
    const p = await q('INSERT INTO payments (date, party_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?)',
      [todayIST(), g.party_id, 'in', mode, amount, `Girvi ${g.old_no} ${kind}${note ? ' · ' + note : ''}`, user.id], c);
    paymentId = p.insertId;
  }
  await q('INSERT INTO girvi_payments (girvi_id, date, kind, mode, amount, note, payment_id, user_id) VALUES (?,?,?,?,?,?,?,?)',
    [g.id, todayIST(), kind, kind === 'maafi' ? '' : mode, amount, note, paymentId, user.id], c);
  await q('UPDATE girvi SET paid=paid+? WHERE id=?', [amount, g.id], c);
}

r.post('/api/girvi/:id/payment', h(async (req, res) => {
  const amount = toPaise(req.body.amount), note = String(req.body.note || '').slice(0, 200);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  const settings = await getSettings();
  await tx(async c => {
    const g = await girviRow(req.params.id, c);
    if (!g || g.status !== 'chalu') throw bad('Girvi chalu nahi hai');
    const { due } = await girviCalc(g, settings);
    if (amount >= due) throw bad('Itne mein poori girvi chhoot jaati hai. "Chhudao" se karo.');
    await girviMoney(c, g, req.user, 'jama', req.body.mode, amount, note);
    await audit(req.user.id, 'girvi_jama', 'girvi', g.old_no, { amount, mode: req.body.mode }, c);
  });
  res.json({ ok: true });
}));

// Release: received + owner's waiver must equal the full due today.
r.post('/api/girvi/:id/release', h(async (req, res) => {
  const amount = toPaise(req.body.amount), waive = toPaise(req.body.waive), note = String(req.body.note || '').slice(0, 200);
  if (amount < 0 || waive < 0) throw bad('Amount galat hai');
  if (waive && req.user.role !== 'owner') throw bad('Byaaj maafi sirf owner de sakta hai', 403);
  const settings = await getSettings();
  await tx(async c => {
    const g = await girviRow(req.params.id, c);
    if (!g || g.status !== 'chalu') throw bad('Girvi chalu nahi hai');
    const { due } = await girviCalc(g, settings);
    if (amount + waive !== due) throw bad(`Aaj kul ₹${(due / 100).toFixed(2)} banta hai. Mila + maafi = itna hona chahiye.`);
    if (amount) await girviMoney(c, g, req.user, 'chhudana', req.body.mode, amount, note);
    if (waive) await girviMoney(c, g, req.user, 'maafi', '', waive, note || 'Byaaj maafi');
    await q(`UPDATE girvi SET status='chhuda', released_on=? WHERE id=?`, [todayIST(), g.id], c);
    await audit(req.user.id, 'girvi_chhuda', 'girvi', g.old_no, { amount, waive, due }, c);
  });
  res.json({ ok: true });
}));

r.post('/api/girvi/:id/neelam', owner, h(async (req, res) => {
  const note = String(req.body.note || '').trim();
  if (!note) throw bad('Neelami ka note likho (kab, kisko, kitne mein)');
  const r2 = await q(`UPDATE girvi SET status='neelam', released_on=?, note=CONCAT(note, ?) WHERE id=? AND status='chalu'`, [todayIST(), ` | Neelam: ${note}`.slice(0, 250), req.params.id]);
  if (!r2.affectedRows) throw bad('Girvi chalu nahi hai');
  await audit(req.user.id, 'girvi_neelam', 'girvi', req.params.id, { note });
  res.json({ ok: true });
}));

// ---------- bulk import ----------
r.get('/api/import/template/:kind', owner, (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-template.csv"`);
  res.send('﻿' + importTemplate(req.params.kind));
});
r.post('/api/import/:kind', owner, h(async (req, res) => {
  res.json(await importRows(req.params.kind, String(req.body.csv || ''), !!req.body.commit, req.user, { upsertParty, todayIST }));
}));
r.get('/api/import/batches', owner, h(async (req, res) => res.json(await q('SELECT b.*, u.name user FROM import_batches b JOIN users u ON u.id=b.user_id ORDER BY b.id DESC'))));
r.post('/api/import/batches/:id/undo', owner, h(async (req, res) => {
  await tx(async c => {
    const b = await one('SELECT *, DATE(created_at)=CURDATE() today FROM import_batches WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!b || b.undone) throw bad('Batch nahi mila');
    if (!b.today) throw bad('Sirf aaj ka batch wapas liya ja sakta hai');
    if (b.kind === 'girvi' && (await one('SELECT COUNT(*) n FROM girvi_payments gp JOIN girvi g ON g.id=gp.girvi_id WHERE g.import_batch=?', [b.id], c)).n)
      throw bad('Is batch ki girvi par len-den ho chuka hai, ab wapas nahi le sakte');
    await q(b.kind === 'udhaar' ? 'DELETE FROM ledger WHERE import_batch=?' : 'DELETE FROM girvi WHERE import_batch=?', [b.id], c);
    await q('UPDATE import_batches SET undone=1 WHERE id=?', [b.id], c);
    await audit(req.user.id, 'import_undo', 'import', b.id, { kind: b.kind, rows: b.rows_count }, c);
  });
  res.json({ ok: true });
}));

// ---------- karigar khata ----------
r.get('/api/karigar', h(async (req, res) => {
  const ks = await q('SELECT * FROM karigars ORDER BY active DESC, name');
  const tx = await q('SELECT karigar_id, kind, metal, fine_mg, wastage_mg, labour, amount, cancelled FROM karigar_txn');
  res.json(ks.map(k => ({ ...k, ...karigarBalance(tx.filter(t => t.karigar_id === k.id)) })));
}));
r.post('/api/karigar', h(async (req, res) => {
  const name = String(req.body.name || '').trim(), mobile = String(req.body.mobile || '').trim();
  if (!name) throw bad('Karigar ka naam likho');
  if (mobile && !MOBILE.test(mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  const ins = await q('INSERT INTO karigars (name, mobile, note) VALUES (?,?,?)', [name, mobile, String(req.body.note || '').slice(0, 250)]);
  await audit(req.user.id, 'karigar_create', 'karigar', ins.insertId, { name, mobile });
  res.json({ id: ins.insertId });
}));
r.get('/api/karigar/:id', h(async (req, res) => {
  const k = await one('SELECT * FROM karigars WHERE id=?', [req.params.id]);
  if (!k) throw bad('Karigar nahi mila', 404);
  const txns = await q('SELECT t.*, u.name staff FROM karigar_txn t JOIN users u ON u.id=t.user_id WHERE karigar_id=? ORDER BY t.date, t.id', [k.id]);
  res.json({ karigar: k, txns, balance: karigarBalance(txns) });
}));
// issue: metal diya · receive: gehna/metal wapas (+ wastage chhoot, + majdoori) · pay: majdoori ka paisa diya
r.post('/api/karigar/:id/txn', h(async (req, res) => {
  const b = req.body, kind = b.kind;
  if (!['issue', 'receive', 'pay'].includes(kind)) throw bad('Entry ka type galat hai');
  const k = await one('SELECT * FROM karigars WHERE id=?', [req.params.id]);
  if (!k) throw bad('Karigar nahi mila', 404);
  const row = { metal: null, item: String(b.item || '').trim().slice(0, 120), gross_mg: 0, purity_bp: 0, fine_mg: 0, wastage_mg: 0, labour: 0, amount: 0, mode: '' };
  if (kind === 'pay') {
    row.amount = toPaise(b.amount); row.mode = b.mode;
    if (!(row.amount > 0)) throw bad('Kitna paisa diya, likho');
    if (!MODES_IN.includes(row.mode)) throw bad('Mode galat hai');
  } else {
    if (!['gold', 'silver'].includes(b.metal)) throw bad('Metal galat hai');
    row.metal = b.metal; row.gross_mg = toMg(b.gross); row.purity_bp = toBp(b.purity);
    if (!(row.gross_mg > 0)) throw bad('Weight likho');
    if (!(row.purity_bp > 0 && row.purity_bp <= 10000)) throw bad('Purity % likho (jaise 99.5, 91.6)');
    row.fine_mg = Math.round(row.gross_mg * row.purity_bp / 10000);
    if (kind === 'receive') {
      row.wastage_mg = toMg(b.wastage); row.labour = toPaise(b.labour);
      if (row.wastage_mg < 0 || row.labour < 0) throw bad('Wastage / majdoori minus nahi ho sakti');
    }
  }
  const date = todayIST(), note = String(b.note || '').slice(0, 250);
  const id = await tx(async c => {
    let paymentId = null;
    if (kind === 'pay') paymentId = (await q('INSERT INTO payments (date, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?)',
      [date, 'out', row.mode, row.amount, `Karigar ${k.name}: majdoori`, req.user.id], c)).insertId;
    const ins = await q(`INSERT INTO karigar_txn (karigar_id, date, kind, metal, item, gross_mg, purity_bp, fine_mg, wastage_mg, labour, amount, mode, payment_id, note, user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [k.id, date, kind, row.metal, row.item, row.gross_mg, row.purity_bp, row.fine_mg, row.wastage_mg, row.labour, row.amount, row.mode, paymentId, note, req.user.id], c);
    await audit(req.user.id, 'karigar_' + kind, 'karigar', k.id, { ...row, note }, c);
    return ins.insertId;
  });
  res.json({ id });
}));
r.post('/api/karigar/txn/:id/cancel', owner, h(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw bad('Galat entry hatane ka kaaran likho');
  await tx(async c => {
    const t = await one('SELECT * FROM karigar_txn WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!t || t.cancelled) throw bad('Ye entry hat nahi sakti');
    await q('UPDATE karigar_txn SET cancelled=1, note=CONCAT(note, ?) WHERE id=?', [` | Hataya: ${reason}`.slice(0, 250), t.id], c);
    if (t.payment_id) await q('UPDATE payments SET cancelled=1 WHERE id=?', [t.payment_id], c);
    await audit(req.user.id, 'karigar_txn_cancel', 'karigar', t.karigar_id, { txn: t.id, reason }, c);
  });
  res.json({ ok: true });
}));

export default r;
