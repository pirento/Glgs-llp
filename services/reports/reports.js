// Report definitions. Each report returns { title, cols, rows, total } so the same data can be shown
// on screen and downloaded as CSV (opens in Excel). Money is formatted with M() (rupees with 2 decimals).
import { q } from '../../shared/db.js';
import { fmtMoney, fmtWt } from '../../shared/calc.js';

// Every report = { title, sections: [{ title, columns, rows, total? }] }. Money cells are pre-formatted strings.
const M = p => fmtMoney(Number(p || 0));
// JSON column -> object (MySQL may return either)
const J = d => (typeof d === 'string' ? JSON.parse(d) : d);

const REPORTS = {
  async daybook({ from, to }) {
    const bills = await q(`SELECT number, date, customer_name, total, old_value, payable, udhaar, status FROM invoices WHERE kind='invoice' AND date BETWEEN ? AND ? ORDER BY id`, [from, to]);
    const pur = await q(`SELECT number, date, name, total, status FROM purchases WHERE date BETWEEN ? AND ? ORDER BY id`, [from, to]);
    const pays = await q(`SELECT p.date, p.direction, p.mode, p.amount, p.note, COALESCE(pt.name,'') party FROM payments p LEFT JOIN parties pt ON pt.id=p.party_id
      WHERE p.date BETWEEN ? AND ? AND p.cancelled=0 ORDER BY p.id`, [from, to]);
    const byMode = {};
    for (const p of pays) { byMode[p.mode] ??= { in: 0, out: 0 }; byMode[p.mode][p.direction] += Number(p.amount); }
    const active = bills.filter(b => b.status === 'active');
    return { title: 'Day book', sections: [
      { title: 'Bills', columns: ['Number', 'Date', 'Customer', 'Total', 'Purana gold', 'Payable', 'Udhaar', 'Status'],
        rows: bills.map(b => [b.number, b.date, b.customer_name, M(b.total), M(b.old_value), M(b.payable), M(b.udhaar), b.status]),
        total: ['Kul (active)', '', '', M(active.reduce((s, b) => s + Number(b.total), 0)), '', '', M(active.reduce((s, b) => s + Number(b.udhaar), 0)), ''] },
      { title: 'Purana gold/chandi kharid', columns: ['Number', 'Date', 'Party', 'Total', 'Status'],
        rows: pur.map(p => [p.number, p.date, p.name, M(p.total), p.status]) },
      { title: 'Payments', columns: ['Date', 'In/Out', 'Mode', 'Party', 'Amount', 'Note'],
        rows: pays.map(p => [p.date, p.direction === 'in' ? 'Aaya' : 'Gaya', p.mode, p.party, M(p.amount), p.note]) },
      { title: 'Mode-wise total', columns: ['Mode', 'Aaya', 'Gaya', 'Net'],
        rows: Object.entries(byMode).map(([m, v]) => [m, M(v.in), M(v.out), M(v.in - v.out)]) },
      { title: 'Bill wapsi (credit note)', columns: ['Number', 'Date', 'Bill', 'Customer', 'Total', 'Wapas diya', 'Kyun'],
        rows: (await creditNotes(from, to)).map(n => [n.number, n.date, n.bill_no, n.customer_name, M(n.total), M(n.refund), n.reason]) },
    ] };
  },

  async cashbook({ from, to }) {
    const rows = await q(`SELECT date, mode, SUM(IF(direction='in',amount,0)) i, SUM(IF(direction='out',amount,0)) o FROM payments
      WHERE date BETWEEN ? AND ? AND cancelled=0 GROUP BY date, mode ORDER BY date, mode`, [from, to]);
    const sec = (title, filter) => {
      let run = 0;
      return { title, columns: ['Date', 'Mode', 'Aaya', 'Gaya', 'Net', 'Running'],
        rows: rows.filter(filter).map(r => { run += Number(r.i) - Number(r.o); return [r.date, r.mode, M(r.i), M(r.o), M(r.i - r.o), M(run)]; }) };
    };
    return { title: 'Cash book / Bank-UPI book', sections: [sec('Cash book', r => r.mode === 'cash'), sec('Bank / UPI / card / cheque book', r => r.mode !== 'cash')] };
  },

  async sales({ from, to }) {
    const bills = await q(`SELECT data FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ?`, [from, to]);
    const agg = {};
    for (const b of bills) for (const l of J(b.data).calc.lines) {
      const k = `${l.metal_type}|${l.purity}`;
      agg[k] ??= { metal: l.metal_type, purity: l.purity, pcs: 0, net: 0, fine: 0, amount: 0 };
      Object.assign(agg[k], { pcs: agg[k].pcs + l.pcs, net: agg[k].net + l.net_mg, fine: agg[k].fine + l.fine_mg, amount: agg[k].amount + l.amount });
    }
    const sec = metal => {
      const r = Object.values(agg).filter(a => a.metal === metal);
      return { title: metal === 'gold' ? 'Gold sale' : 'Chandi sale', columns: ['Purity', 'Pcs', 'Net wt (g)', 'Fine wt (g)', 'Amount (taxable)'],
        rows: r.map(a => [a.purity, a.pcs, fmtWt(a.net), fmtWt(a.fine), M(a.amount)]),
        total: ['Kul', r.reduce((s, a) => s + a.pcs, 0), fmtWt(r.reduce((s, a) => s + a.net, 0)), fmtWt(r.reduce((s, a) => s + a.fine, 0)), M(r.reduce((s, a) => s + a.amount, 0))] };
    };
    return { title: 'Sale report', sections: [sec('gold'), sec('silver')] };
  },

  async oldgold({ from, to }) {
    const rows = [];
    for (const b of await q(`SELECT number, date, customer_name, data FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ?`, [from, to]))
      for (const o of J(b.data).calc.oldLines) rows.push(['Exchange', b.number, b.date, b.customer_name, o]);
    for (const p of await q(`SELECT number, date, name, data FROM purchases WHERE status='active' AND date BETWEEN ? AND ?`, [from, to]))
      for (const o of J(p.data).lines) rows.push(['Kharid', p.number, p.date, p.name, o]);
    const cut = o => o.cut_type === 'g' ? fmtWt(o.cut) + ' g' : (o.cut / 100) + '%';
    const t = k => rows.reduce((s, r) => s + r[4][k], 0);
    return { title: 'Purana gold/chandi report', sections: [{
      columns: ['Type', 'Number', 'Date', 'Party', 'Metal', 'Net wt', 'Purity %', 'Cut', 'Fine wt', 'Value'],
      rows: rows.map(([t, n, d, p, o]) => [t, n, d, p, o.metal_type, fmtWt(o.net_mg), (o.purity_bp / 100).toFixed(2), cut(o), fmtWt(o.fine_mg), M(o.value)]),
      total: ['Kul', '', '', '', '', fmtWt(t('net_mg')), '', '', fmtWt(t('fine_mg')), M(t('value'))] }] };
  },

  async udhaar({ udhaarList }) {
    const all = await udhaarList();
    const list = all.filter(u => u.balance > 0), shopOwes = all.filter(u => u.balance < 0);
    const sum = k => list.reduce((s, u) => s + u.buckets[k], 0);
    return { title: 'Udhaar report', sections: [
      { title: 'Party se lena hai', columns: ['Party', 'Mobile', 'Baaki', '0-30', '31-60', '61-90', '90+', 'Sabse purana (din)', 'Overdue'],
        rows: list.map(u => [u.name, u.mobile, M(u.balance), M(u.buckets['0-30']), M(u.buckets['31-60']), M(u.buckets['61-90']), M(u.buckets['90+']), u.oldestDays ?? '', u.overdue ? 'Overdue' : '']),
        total: ['Kul', '', M(list.reduce((s, u) => s + u.balance, 0)), M(sum('0-30')), M(sum('31-60')), M(sum('61-90')), M(sum('90+')), '', ''] },
      { title: 'Dukaan ko dena hai', columns: ['Party', 'Mobile', 'Amount'], rows: shopOwes.map(u => [u.name, u.mobile, M(-u.balance)]) },
    ] };
  },

  async gst({ from, to }) {
    const bills = await q(`SELECT number, date, customer_name, gstin, state_code, taxable, cgst, sgst, igst, total, data FROM invoices
      WHERE kind='invoice' AND status IN ('active','returned') AND date BETWEEN ? AND ? ORDER BY id`, [from, to]); // a returned bill stays in its own month
    const b2b = bills.filter(b => b.gstin), b2c = bills.filter(b => !b.gstin);
    const notes = await creditNotes(from, to);
    const s = (arr, k) => arr.reduce((a, b) => a + Number(b[k]), 0);
    const hsn = {};
    for (const b of bills) {
      const c = J(b.data).calc;
      for (const l of c.lines) {
        hsn[l.hsn] ??= { qty: 0, taxable: 0, tax: 0 };
        hsn[l.hsn].qty += l.net_mg; hsn[l.hsn].taxable += l.amount;
        hsn[l.hsn].tax += c.taxable ? Math.round(l.amount * (c.cgst + c.sgst + c.igst) / c.taxable) : 0;
      }
    }
    const taxRow = arr => [M(s(arr, 'taxable')), M(s(arr, 'cgst')), M(s(arr, 'sgst')), M(s(arr, 'igst'))];
    return { title: 'GST report', sections: [
      { title: 'B2B (GSTR-1 table 4) — IRN abhi pending', columns: ['Number', 'Date', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
        rows: b2b.map(b => [b.number, b.date, b.customer_name, b.gstin, M(b.taxable), M(b.cgst), M(b.sgst), M(b.igst), M(b.total)]) },
      { title: 'B2C summary', columns: ['Bills', 'Taxable', 'CGST', 'SGST', 'IGST'], rows: [[b2c.length, ...taxRow(b2c)]] },
      { title: 'HSN summary (GSTR-1 table 12)', columns: ['HSN', 'Net wt (g)', 'Taxable', 'Tax'],
        rows: Object.entries(hsn).map(([k, v]) => [k, fmtWt(v.qty), M(v.taxable), M(v.tax)]) },
      { title: 'Credit notes (GSTR-1 table 9B)', columns: ['Number', 'Date', 'Bill', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
        rows: notes.map(n => [n.number, n.date, n.bill_no, n.customer_name, n.gstin, M(n.taxable), M(n.cgst), M(n.sgst), M(n.igst), M(n.total)]) },
      { title: 'GSTR-3B kul (bills − credit notes)', columns: ['', 'Taxable', 'CGST', 'SGST', 'IGST'], rows: [['Bills', ...taxRow(bills)], ['Credit notes', ...taxRow(notes).map(x => '-' + x)],
        ['Net', ...['taxable', 'cgst', 'sgst', 'igst'].map(k => M(s(bills, k) - s(notes, k)))]] },
    ] };
  },

  async quotations({ from, to }) {
    const rows = await q(`SELECT number, date, customer_name, total, status FROM invoices WHERE kind='quotation' AND date BETWEEN ? AND ? ORDER BY id`, [from, to]);
    return { title: 'Quotation report', sections: [
      { title: `Kul ${rows.length}, invoice bane ${rows.filter(r => r.status === 'converted').length}`, columns: ['Number', 'Date', 'Customer', 'Total', 'Status'],
        rows: rows.map(r => [r.number, r.date, r.customer_name, M(r.total), r.status]) }] };
  },

  async cancelled({ from, to }) {
    const rows = await q(`SELECT i.number, i.date, i.customer_name, i.total, i.cancel_reason, i.cancelled_at, u.name FROM invoices i LEFT JOIN users u ON u.id=i.cancelled_by
      WHERE i.status='cancelled' AND i.date BETWEEN ? AND ? ORDER BY i.id`, [from, to]);
    return { title: 'Cancel bills', sections: [{ columns: ['Number', 'Bill date', 'Customer', 'Total', 'Kisne', 'Kab', 'Kyun'],
      rows: rows.map(r => [r.number, r.date, r.customer_name, M(r.total), r.name, r.cancelled_at, r.cancel_reason]) }] };
  },

  async stock() {
    const rows = await q(`SELECT * FROM stock WHERE status='in' ORDER BY metal, purity, id`);
    const by = {};
    for (const r of rows) { const k = r.metal + ' ' + r.purity; by[k] ??= [0, 0, 0]; by[k][0] += r.pcs; by[k][1] += r.gross_mg; by[k][2] += r.net_mg; }
    return { title: 'Stock (aaj dukaan mein)', sections: [
      { title: 'Purity-wise', columns: ['Metal / purity', 'Pcs', 'Gross wt', 'Net wt'], rows: Object.entries(by).map(([k, v]) => [k, v[0], fmtWt(v[1]), fmtWt(v[2])]) },
      { title: 'Har piece', columns: ['HUID', 'Saamaan', 'Metal', 'Purity', 'Pcs', 'Gross wt', 'Net wt', 'Kab aaya'],
        rows: rows.map(r => [r.huid || '', r.item, r.metal, r.purity, r.pcs, fmtWt(r.gross_mg), fmtWt(r.net_mg), String(r.created_at).slice(0, 10)]) }] };
  },

  async staff({ from, to }) {
    const rows = await q(`SELECT u.name, COUNT(*) n, SUM(i.total) total FROM invoices i JOIN users u ON u.id=i.user_id
      WHERE i.kind='invoice' AND i.status='active' AND i.date BETWEEN ? AND ? GROUP BY u.id ORDER BY total DESC`, [from, to]);
    return { title: 'Staff-wise sale', sections: [{ columns: ['Staff', 'Bills', 'Total'], rows: rows.map(r => [r.name, r.n, M(r.total)]) }] };
  },

  async girvi({ girviInterest, todayIST, settings }) {
    const rows = await q(`SELECT * FROM girvi ORDER BY status, date`), gs = settings.girvi;
    return { title: 'Girvi (purana record)', sections: [{ columns: ['No', 'Naam', 'Mobile', 'Date', 'Saamaan', 'Metal', 'Net wt', 'Mool', 'Byaaj %/mahina', 'Mahine', 'Byaaj', 'Jama', 'Aaj baaki', 'Status'],
      rows: rows.map(g => {
        const i = g.status === 'chalu' ? girviInterest({ principal: Number(g.principal), rateBp: g.rate_bp, from: g.date, to: todayIST(), method: gs.method, minMonths: gs.min_months, paid: Number(g.paid) }) : { months: '', interest: 0, due: 0 };
        return [g.old_no, g.name, g.mobile, g.date, g.item, g.metal, fmtWt(g.net_mg), M(g.principal), (g.rate_bp / 100).toFixed(2), i.months, M(i.interest), M(g.paid), M(i.due), g.status];
      }) }] };
  },
};

// Credit notes (sales returns) in a date range; used by the GST report.
async function creditNotes(from, to) {
  return q(`SELECT n.*, i.number bill_no, i.customer_name, i.gstin FROM credit_notes n JOIN invoices i ON i.id=n.invoice_id WHERE n.date BETWEEN ? AND ? ORDER BY n.id`, [from, to]);
}

export async function runReport(name, ctx) {
  if (!REPORTS[name]) throw Object.assign(new Error('Report nahi mili'), { status: 404 });
  const r = await REPORTS[name](ctx);
  return { ...r, from: ctx.from, to: ctx.to };
}

// One CSV cell: quote it when it has a comma, quote or new line.
const cell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(rep) {
  const out = [[rep.title, `${rep.from} se ${rep.to}`]];
  for (const s of rep.sections) { out.push([], [s.title || ''], s.columns, ...s.rows); if (s.total) out.push(s.total); }
  return out.map(r => r.map(cell).join(',')).join('\r\n');
}
