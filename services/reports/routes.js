// Reports service: dashboard numbers, all reports (screen + CSV) and the audit log.
import express from 'express';
import { q, one, getSettings } from '../../shared/db.js';
import { girviInterest } from '../../shared/calc.js';
import { h, owner, todayIST, addDays } from '../../shared/http.js';
import { udhaarList } from '../../shared/khata.js';
import { runReport, toCsv } from './reports.js';

const r = express.Router();

const parse = v => typeof v === 'string' ? JSON.parse(v) : v;
// Dashboard: today's sale and cash, old gold bought, udhaar, girvi, 7-day sale chart, latest bills.
r.get('/api/dashboard', h(async (req, res) => {
  const d = todayIST(), settings = await getSettings();
  const sale = await one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(udhaar),0) udhaar FROM invoices WHERE kind='invoice' AND status='active' AND date=?`, [d]);
  const modes = await q(`SELECT mode, direction, SUM(amount) amt FROM payments WHERE date=? AND cancelled=0 GROUP BY mode, direction`, [d]);
  // Old gold / silver that came in today: purchase vouchers + exchange on bills.
  const old = { n: 0, total: 0, gold_mg: 0, silver_mg: 0 };
  const addOld = l => { old[l.metal_type === 'silver' ? 'silver_mg' : 'gold_mg'] += l.fine_mg; };
  for (const p of await q(`SELECT total, data FROM purchases WHERE date=? AND status='active'`, [d])) { old.n++; old.total += Number(p.total); parse(p.data).lines.forEach(addOld); }
  for (const b of await q(`SELECT old_value, data FROM invoices WHERE kind='invoice' AND status='active' AND date=? AND old_value>0`, [d])) { old.total += Number(b.old_value); parse(b.data).calc.oldLines.forEach(addOld); }
  const ud = (await udhaarList()).filter(u => u.balance > 0);
  const gs = settings.girvi, girvi = { n: 0, principal: 0, interest: 0, old: 0 };
  for (const g of await q(`SELECT * FROM girvi WHERE status='chalu'`)) {
    const i = girviInterest({ principal: Number(g.principal), rateBp: g.rate_bp, from: g.date, to: d, method: gs.method, minMonths: gs.min_months, paid: Number(g.paid) });
    girvi.n++; girvi.principal += Number(g.principal); girvi.interest += i.due - Number(g.principal); if (i.months > Number(gs.overdue_months || 12)) girvi.old++;
  }
  res.json({
    date: d, sale, modes, old, girvi,
    udhaarTotal: ud.reduce((s, u) => s + u.balance, 0),
    overdue: ud.filter(u => u.overdue).length,
    topUdhaar: ud.sort((a, b) => (b.overdue - a.overdue) || (b.balance - a.balance)).slice(0, 5),
    week: await q(`SELECT date, COUNT(*) n, SUM(total) total FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`, [addDays(d, -6), d]),
    openQuotes: (await one(`SELECT COUNT(*) n FROM invoices WHERE kind='quotation' AND status='active' AND DATE_ADD(date, INTERVAL valid_days DAY) >= ?`, [d])).n,
    rates: await q('SELECT * FROM rates ORDER BY metal, purity'),
    recent: await q(`SELECT id, kind, number, date, customer_name, total, status FROM invoices ORDER BY id DESC LIMIT 6`),
  });
}));

// Any report by name (see reports.js). ?format=csv downloads it for Excel.
r.get('/api/reports/:name', h(async (req, res) => {
  const from = req.query.from || todayIST(), to = req.query.to || todayIST();
  const rep = await runReport(req.params.name, { from, to, udhaarList, girviInterest, todayIST, settings: await getSettings() });
  if (req.query.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}-${from}-${to}.csv"`);
    return res.send('﻿' + toCsv(rep));
  }
  res.json(rep);
}));

// Owner: last 500 entries of who did what.
r.get('/api/audit', owner, h(async (req, res) => res.json(await q('SELECT a.*, u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500'))));

export default r;
