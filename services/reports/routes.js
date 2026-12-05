import express from 'express';
import { q, one } from '../../shared/db.js';
import { girviInterest } from '../../shared/calc.js';
import { h, owner, todayIST } from '../../shared/http.js';
import { udhaarList } from '../../shared/khata.js';
import { runReport, toCsv } from './reports.js';

// Reports service: dashboard, all reports (JSON / CSV), audit log.
const r = express.Router();

r.get('/api/dashboard', h(async (req, res) => {
  const d = todayIST();
  const sale = await one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(udhaar),0) udhaar FROM invoices WHERE kind='invoice' AND status='active' AND date=?`, [d]);
  const modes = await q(`SELECT mode, direction, SUM(amount) amt FROM payments WHERE date=? AND cancelled=0 GROUP BY mode, direction`, [d]);
  const old = await one(`SELECT COALESCE(SUM(total),0) total, COUNT(*) n FROM purchases WHERE date=? AND status='active'`, [d]);
  const ud = await udhaarList();
  res.json({
    date: d, sale, modes, oldPurchase: old,
    udhaarTotal: ud.filter(u => u.balance > 0).reduce((s, u) => s + u.balance, 0),
    overdue: ud.filter(u => u.overdue && u.balance > 0).length,
    rates: await q('SELECT * FROM rates ORDER BY metal, purity'),
    recent: await q(`SELECT id, kind, number, customer_name, total, status FROM invoices ORDER BY id DESC LIMIT 8`),
  });
}));

r.get('/api/reports/:name', h(async (req, res) => {
  const from = req.query.from || todayIST(), to = req.query.to || todayIST();
  const rep = await runReport(req.params.name, { from, to, udhaarList, girviInterest, todayIST });
  if (req.query.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}-${from}-${to}.csv"`);
    return res.send('﻿' + toCsv(rep));
  }
  res.json(rep);
}));

r.get('/api/audit', owner, h(async (req, res) => res.json(await q('SELECT a.*, u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500'))));

export default r;
