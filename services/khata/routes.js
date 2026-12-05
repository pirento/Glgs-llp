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

r.get('/api/girvi', h(async (req, res) => {
  const rows = await q('SELECT * FROM girvi ORDER BY status, date');
  const today = todayIST();
  res.json(rows.map(g => ({ ...g, ...(g.status === 'chalu' ? girviInterest({ principal: Number(g.principal), rateBp: g.rate_bp, from: g.date, to: today }) : {}) })));
}));
r.post('/api/girvi/:id/status', owner, h(async (req, res) => {
  const { status } = req.body;
  if (!['chhuda', 'neelam'].includes(status)) throw bad('Status galat hai');
  const r = await q(`UPDATE girvi SET status=?, released_on=? WHERE id=? AND status='chalu'`, [status, todayIST(), req.params.id]);
  if (!r.affectedRows) throw bad('Girvi chalu nahi hai');
  await audit(req.user.id, 'girvi_' + status, 'girvi', req.params.id, req.body);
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
    await q(b.kind === 'udhaar' ? 'DELETE FROM ledger WHERE import_batch=?' : 'DELETE FROM girvi WHERE import_batch=?', [b.id], c);
    await q('UPDATE import_batches SET undone=1 WHERE id=?', [b.id], c);
    await audit(req.user.id, 'import_undo', 'import', b.id, { kind: b.kind, rows: b.rows_count }, c);
  });
  res.json({ ok: true });
}));

export default r;
