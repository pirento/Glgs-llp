// Reports service: dashboard numbers, all reports (screen + CSV) and the audit log.
import express from 'express';
import { q, one, getSettings } from '../../shared/db.js';
import { girviInterest, karigarBalance, toPaise } from '../../shared/calc.js';
import { h, bad, owner, todayIST, addDays, MODES_IN } from '../../shared/http.js';
import { udhaarList, advanceState } from '../../shared/khata.js';
import { runReport, toCsv, REPORT_LIST } from './reports.js';

const r = express.Router();

const parse = v => (typeof v === 'string' ? JSON.parse(v) : v);
// Dashboard: today's sale and cash, old gold bought, udhaar, girvi, 7-day sale chart, latest bills.
r.get(
  '/api/dashboard',
  h(async (req, res) => {
    const d = todayIST(),
      settings = await getSettings();
    const sale = await one(
      `SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(udhaar),0) udhaar FROM invoices WHERE kind='invoice' AND status='active' AND date=?`,
      [d],
    );
    const modes = await q(`SELECT mode, direction, SUM(amount) amt FROM payments WHERE date=? AND cancelled=0 GROUP BY mode, direction`, [d]);
    // Old gold / silver that came in today: purchase vouchers + exchange on bills.
    const old = { n: 0, total: 0, gold_mg: 0, silver_mg: 0 };
    const addOld = l => {
      old[l.metal_type === 'silver' ? 'silver_mg' : 'gold_mg'] += l.fine_mg;
    };
    for (const p of await q(`SELECT total, data FROM purchases WHERE date=? AND status='active'`, [d])) {
      old.n++;
      old.total += Number(p.total);
      parse(p.data).lines.forEach(addOld);
    }
    for (const b of await q(`SELECT old_value, data FROM invoices WHERE kind='invoice' AND status='active' AND date=? AND old_value>0`, [d])) {
      old.total += Number(b.old_value);
      parse(b.data).calc.oldLines.forEach(addOld);
    }
    const ud = (await udhaarList()).filter(u => u.balance > 0);
    const gs = settings.girvi,
      girvi = { n: 0, principal: 0, interest: 0, old: 0 };
    for (const g of await q(`SELECT * FROM girvi WHERE status='chalu'`)) {
      const i = girviInterest({
        principal: Number(g.principal),
        rateBp: g.rate_bp,
        from: g.date,
        to: d,
        method: gs.method,
        minMonths: gs.min_months,
        paid: Number(g.paid),
      });
      girvi.n++;
      girvi.principal += Number(g.principal);
      girvi.interest += i.due - Number(g.principal);
      if (i.months > Number(gs.overdue_months || 12)) girvi.old++;
    }
    // Open advances: money still to be used in bills, and rate-fixed grams left (gold / chandi).
    const advance = { n: 0, parties: 0, left: 0, gold_mg: 0, silver_mg: 0, expired: 0 },
      who = new Set();
    for (const { id } of await q('SELECT id FROM advances WHERE refund_date IS NULL')) {
      const a = await advanceState(id);
      if (a.status !== 'chalu') continue;
      advance.n++;
      who.add(a.party_id);
      advance.left += a.left;
      if (a.metal) advance[a.metal === 'silver' ? 'silver_mg' : 'gold_mg'] += a.left_mg;
      if (a.left_mg && a.valid_till && String(a.valid_till).slice(0, 10) < d) advance.expired++;
    }
    advance.parties = who.size;
    res.json({
      date: d,
      sale,
      modes,
      old,
      girvi,
      advance,
      udhaarTotal: ud.reduce((s, u) => s + u.balance, 0),
      overdue: ud.filter(u => u.overdue).length,
      topUdhaar: ud.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance).slice(0, 5),
      week: await q(
        `SELECT date, COUNT(*) n, SUM(total) total FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`,
        [addDays(d, -6), d],
      ),
      openQuotes: (
        await one(`SELECT COUNT(*) n FROM invoices WHERE kind='quotation' AND status='active' AND DATE_ADD(date, INTERVAL valid_days DAY) >= ?`, [d])
      ).n,
      rates: await q('SELECT * FROM rates ORDER BY metal, purity'),
      recent: await q(`SELECT id, kind, number, date, customer_name, total, status FROM invoices ORDER BY id DESC LIMIT 6`),
    });
  }),
);

// The list of reports (for the Reports page) and the staff names for the "staff" filter.
r.get(
  '/api/reports',
  h(async (req, res) => {
    res.json({ reports: REPORT_LIST, staff: await q('SELECT id, name FROM users ORDER BY name') });
  }),
);

// Read and check the filters from the address. Anything unknown is ignored, never passed to SQL as-is.
function readFilters(name, query) {
  const DATE = /^\d{4}-\d{2}-\d{2}$/,
    t = todayIST();
  let from = DATE.test(query.from) ? query.from : t,
    to = DATE.test(query.to) ? query.to : t;
  if (from > to) [from, to] = [to, from];
  const meta = REPORT_LIST.find(x => x.name === name);
  if (!meta) throw bad('Report nahi mili', 404);
  const statuses = (meta.statuses || []).map(x => x[0]);
  const f = {
    q: String(query.q || '')
      .trim()
      .slice(0, 60),
    mode: MODES_IN.includes(query.mode) ? query.mode : '',
    metal: ['gold', 'silver'].includes(query.metal) ? query.metal : '',
    staff: Number.isInteger(Number(query.staff)) && Number(query.staff) > 0 ? Number(query.staff) : 0,
    // a report with statuses always gets one of its own (the first is the default)
    status: statuses.includes(query.status ?? '') ? (query.status ?? '') : (statuses[0] ?? ''),
  };
  return { from, to, f };
}

// Any report by name (see reports.js). ?format=csv downloads it for Excel.
r.get(
  '/api/reports/:name',
  h(async (req, res) => {
    const { from, to, f } = readFilters(req.params.name, req.query);
    const rep = await runReport(req.params.name, { from, to, f, udhaarList, girviInterest, karigarBalance, todayIST, settings: await getSettings() });
    if (req.query.format === 'csv') {
      const used = Object.entries(f)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}-${from}-${to}.csv"`);
      return res.send('\ufeff' + toCsv(rep, used)); // BOM so Excel shows ₹ and Hindi correctly
    }
    res.json(rep);
  }),
);

// ---------- search everything ----------
// One box finds bills, quotations, parties, kharid vouchers, girvi, stock pieces and karigars.
// Matches number, name, mobile, GSTIN, HUID, item name; a plain number also matches a bill total (₹).
// ?all=1 gives up to 50 per kind (full results page); otherwise 6 per kind (the drop-down).
r.get(
  '/api/search',
  h(async (req, res) => {
    const text = String(req.query.q || '')
      .trim()
      .slice(0, 60);
    if (text.length < 2) return res.json({ q: text, groups: [] });
    const s = `%${text}%`,
      n = req.query.all ? 50 : 6;
    const amount = /^\d+(\.\d{1,2})?$/.test(text) ? toPaise(text) : -1; // "71173" -> bills with total ₹71,173
    const cols = 'id, number, date, customer_name, mobile, total, udhaar, status';
    const bills = async kind => {
      const rows = await q(
        `SELECT ${cols} FROM invoices FORCE INDEX (find)
      WHERE kind=? AND (number LIKE ? OR customer_name LIKE ? OR mobile LIKE ? OR gstin LIKE ? OR pan LIKE ? OR total=?) ORDER BY id DESC LIMIT ${n}`,
        [kind, s, s, s, s, s, amount],
      );
      // A 6-character code may be a HUID written inside the bill's lines: only then look into the bill data (slower).
      if (!/^[a-z0-9]{6}$/i.test(text)) return rows;
      const have = new Set(rows.map(r => r.id));
      for (const r of await q(`SELECT ${cols} FROM invoices WHERE kind=? AND data LIKE ? ORDER BY id DESC LIMIT ${n}`, [kind, s]))
        if (!have.has(r.id)) rows.push(r);
      return rows.sort((a, b) => b.id - a.id).slice(0, n);
    };
    const [inv, quo, parties, pur, girvi, stock, karigars] = await Promise.all([
      bills('invoice'),
      bills('quotation'),
      q(
        `SELECT p.id, p.name, p.mobile, p.address, COALESCE((SELECT SUM(debit-credit) FROM ledger l WHERE l.party_id=p.id),0) balance
      FROM parties p WHERE p.name LIKE ? OR p.mobile LIKE ? OR p.gstin LIKE ? OR p.address LIKE ? ORDER BY p.name LIMIT ${n}`,
        [s, s, s, s],
      ),
      q(`SELECT id, number, date, name, mobile, total, status FROM purchases WHERE number LIKE ? OR name LIKE ? OR mobile LIKE ? ORDER BY id DESC LIMIT ${n}`, [
        s,
        s,
        s,
      ]),
      q(
        `SELECT id, old_no, name, mobile, item, principal, status FROM girvi WHERE old_no LIKE ? OR name LIKE ? OR mobile LIKE ? OR item LIKE ? ORDER BY id DESC LIMIT ${n}`,
        [s, s, s, s],
      ),
      q(
        `SELECT id, huid, item, metal, purity, net_mg, status, invoice_id FROM stock WHERE huid LIKE ? OR item LIKE ? OR approval_name LIKE ? OR approval_mobile LIKE ? ORDER BY id DESC LIMIT ${n}`,
        [s, s, s, s],
      ),
      q(`SELECT id, name, mobile FROM karigars WHERE name LIKE ? OR mobile LIKE ? ORDER BY name LIMIT ${n}`, [s, s]),
    ]);
    res.json({
      q: text,
      groups: [
        { kind: 'bill', title: 'Bills', rows: inv },
        { kind: 'quotation', title: 'Quotations', rows: quo },
        { kind: 'party', title: 'Party / customer', rows: parties },
        { kind: 'purchase', title: 'Kharid vouchers', rows: pur },
        { kind: 'girvi', title: 'Girvi', rows: girvi },
        { kind: 'stock', title: 'Stock (HUID)', rows: stock },
        { kind: 'karigar', title: 'Karigar', rows: karigars },
      ].filter(g => g.rows.length),
    });
  }),
);

// Owner: last 500 entries of who did what.
r.get(
  '/api/audit',
  owner,
  h(async (req, res) => res.json(await q('SELECT a.*, u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500'))),
);

export default r;
