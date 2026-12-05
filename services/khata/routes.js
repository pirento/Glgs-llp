import express from 'express';
import { q, one, pool, tx, audit, getSettings } from '../../shared/db.js';
import { aging, girviInterest, toPaise } from '../../shared/calc.js';
import { h, bad, owner, todayIST, MODES_IN } from '../../shared/http.js';
import { upsertParty, openBills, cashToday, udhaarList } from '../../shared/khata.js';
import { importRows, importTemplate } from './importer.js';

// Khata service: parties, payments, udhaar, purani girvi, bulk import.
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

// ---------- udhaar & girvi ----------
r.get('/api/udhaar', h(async (req, res) => res.json(await udhaarList())));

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

export default r;
