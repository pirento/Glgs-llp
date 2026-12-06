// Report definitions. Each report returns { title, summary, sections } so the same data can be shown
// on screen, printed as PDF and downloaded as CSV (opens in Excel).
//
//   summary:  [[label, value], ...]  big numbers on top of the report
//   sections: [{ title, columns, rows, total?, links? }]
//             rows are arrays of ready-to-show strings (money already formatted),
//             links[i] (optional) = where row i's first cell should open, e.g. '#/bill/12'
//
// Filters: every report says which filters it understands (REPORT_LIST below). The page only shows those.
//   date   from / to (YYYY-MM-DD)
//   q      customer / party name, mobile, bill number
//   mode   cash / upi / card / bank / cheque
//   metal  gold / silver
//   staff  user id (who made the bill)
//   status report-specific choice (listed in `statuses`)
import { q } from '../../shared/db.js';
import { fmtMoney, fmtWt } from '../../shared/calc.js';

// Paise -> '1,234.50'
const M = p => fmtMoney(Number(p || 0));
// JSON column -> object (MySQL may return either)
const J = d => (typeof d === 'string' ? JSON.parse(d) : d);
const sum = (arr, k) => arr.reduce((s, x) => s + Number(typeof k === 'function' ? k(x) : x[k] || 0), 0);
const MODE_NAME = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque' };

// The menu of reports for the page: group, title, one-line help, filters, and status choices.
export const REPORT_LIST = [
  { name: 'daybook', group: 'Roz ka hisaab', title: 'Day book', about: 'Din bhar ke bill, kharid, paisa aaya-gaya, wapsi', filters: ['date', 'q', 'mode'] },
  {
    name: 'cashbook',
    group: 'Roz ka hisaab',
    title: 'Cash book / bank book',
    about: 'Har din cash aur bank/UPI mein kitna aaya-gaya, running balance',
    filters: ['date', 'mode'],
  },
  {
    name: 'payments',
    group: 'Roz ka hisaab',
    title: 'Payment register',
    about: 'Har payment ek line mein: kisse, kis mode mein, kitna',
    filters: ['date', 'q', 'mode', 'status'],
    statuses: [
      ['', 'Aaya + gaya'],
      ['in', 'Sirf aaya (jama)'],
      ['out', 'Sirf gaya (diya)'],
    ],
  },
  {
    name: 'bills',
    group: 'Bikri (sale)',
    title: 'Bill register',
    about: 'Har bill: customer, GST, total, mila, udhaar, staff',
    filters: ['date', 'q', 'staff', 'status'],
    statuses: [
      ['', 'Sab bill'],
      ['active', 'Chalu'],
      ['udhaar', 'Udhaar wale'],
      ['returned', 'Wapsi wale'],
      ['cancelled', 'Cancel'],
    ],
  },
  {
    name: 'sales',
    group: 'Bikri (sale)',
    title: 'Sale (gold / chandi)',
    about: 'Purity-wise pcs, net weight, fine weight, amount',
    filters: ['date', 'metal', 'staff'],
  },
  { name: 'staff', group: 'Bikri (sale)', title: 'Staff-wise sale', about: 'Kis staff ne kitne bill, kitni sale', filters: ['date'] },
  {
    name: 'quotations',
    group: 'Bikri (sale)',
    title: 'Quotation',
    about: 'Kitni quotation bani, kitni bill bani',
    filters: ['date', 'q', 'status'],
    statuses: [
      ['', 'Sab'],
      ['active', 'Khuli'],
      ['converted', 'Bill ban gaya'],
      ['cancelled', 'Cancel'],
    ],
  },
  { name: 'cancelled', group: 'Bikri (sale)', title: 'Cancel bills', about: 'Kaunsa bill kisne, kab, kyun cancel kiya', filters: ['date', 'q'] },
  {
    name: 'oldgold',
    group: 'Purana gold',
    title: 'Purana gold / chandi',
    about: 'Exchange aur kharid: net, purity, cut, fine weight, value',
    filters: ['date', 'q', 'metal'],
  },
  {
    name: 'udhaar',
    group: 'Khata',
    title: 'Udhaar',
    about: 'Kisse kitna lena hai, kitna purana, aur dukaan ko kise dena hai',
    filters: ['q', 'status'],
    statuses: [
      ['', 'Sab'],
      ['overdue', 'Sirf overdue'],
      ['todo', 'Aaj yaad dilana hai'],
    ],
  },
  {
    name: 'girvi',
    group: 'Khata',
    title: 'Girvi',
    about: 'Purani girvi: mool, byaaj, aaj ka baaki',
    filters: ['q', 'status'],
    statuses: [
      ['', 'Sab'],
      ['chalu', 'Chalu'],
      ['chhuda', 'Chhuda'],
      ['neelam', 'Neelam'],
    ],
  },
  { name: 'karigar', group: 'Khata', title: 'Karigar baaki', about: 'Har karigar ke paas kitna fine gold / chandi aur majdoori baaki', filters: ['q'] },
  {
    name: 'stock',
    group: 'Maal',
    title: 'Stock',
    about: 'Dukaan mein, approval par, bika, bahar gaya',
    filters: ['q', 'metal', 'status'],
    statuses: [
      ['in', 'Dukaan mein'],
      ['approval', 'Approval par'],
      ['sold', 'Bik gaya'],
      ['out', 'Bahar gaya'],
      ['', 'Sab'],
    ],
  },
  { name: 'rates', group: 'Maal', title: 'Rate history', about: 'Kis din kis purity ka kya rate tha', filters: ['date', 'metal'] },
  { name: 'gst', group: 'GST / CA', title: 'GST (GSTR-1 / 3B)', about: 'B2B, B2C, HSN summary, credit notes, 3B ka kul', filters: ['date'] },
];

// SQL piece for the "q" filter over some columns: "(a LIKE ? OR b LIKE ?)" + its values. Empty q = no condition.
function like(text, cols) {
  if (!text) return ['1=1', []];
  return [`(${cols.map(c => `${c} LIKE ?`).join(' OR ')})`, cols.map(() => `%${text}%`)];
}

const REPORTS = {
  async daybook({ from, to, f }) {
    const [bq, bv] = like(f.q, ['number', 'customer_name', 'mobile']);
    const [pq, pv] = like(f.q, ['number', 'name', 'mobile']);
    const [yq, yv] = like(f.q, ['pt.name', 'pt.mobile', 'p.note']);
    const bills = await q(
      `SELECT id, number, date, customer_name, total, old_value, payable, udhaar, status FROM invoices
      WHERE kind='invoice' AND date BETWEEN ? AND ? AND ${bq} ORDER BY id`,
      [from, to, ...bv],
    );
    const pur = await q(`SELECT id, number, date, name, total, status FROM purchases WHERE date BETWEEN ? AND ? AND ${pq} ORDER BY id`, [from, to, ...pv]);
    const pays = await q(
      `SELECT p.date, p.direction, p.mode, p.amount, p.note, COALESCE(pt.name,'') party FROM payments p LEFT JOIN parties pt ON pt.id=p.party_id
      WHERE p.date BETWEEN ? AND ? AND p.cancelled=0 AND (? = '' OR p.mode = ?) AND ${yq} ORDER BY p.id`,
      [from, to, f.mode, f.mode, ...yv],
    );
    const byMode = {};
    for (const p of pays) {
      byMode[p.mode] ??= { in: 0, out: 0 };
      byMode[p.mode][p.direction] += Number(p.amount);
    }
    const active = bills.filter(b => b.status === 'active');
    const inn = sum(
        pays.filter(p => p.direction === 'in'),
        'amount',
      ),
      out = sum(
        pays.filter(p => p.direction === 'out'),
        'amount',
      );
    return {
      title: 'Day book',
      summary: [
        ['Bill', active.length],
        ['Sale', '₹' + M(sum(active, 'total'))],
        ['Paisa aaya', '₹' + M(inn)],
        ['Paisa gaya', '₹' + M(out)],
      ],
      sections: [
        {
          title: 'Bills',
          columns: ['Number', 'Date', 'Customer', 'Total', 'Purana gold', 'Payable', 'Udhaar', 'Status'],
          rows: bills.map(b => [b.number, b.date, b.customer_name, M(b.total), M(b.old_value), M(b.payable), M(b.udhaar), b.status]),
          links: bills.map(b => `#/bill/${b.id}`),
          total: ['Kul (chalu bill)', '', '', M(sum(active, 'total')), '', '', M(sum(active, 'udhaar')), ''],
        },
        {
          title: 'Purana gold / chandi kharid',
          columns: ['Number', 'Date', 'Party', 'Total', 'Status'],
          rows: pur.map(p => [p.number, p.date, p.name, M(p.total), p.status]),
          links: pur.map(p => `#/purchase/${p.id}`),
        },
        {
          title: 'Payments',
          columns: ['Date', 'Aaya / gaya', 'Mode', 'Party', 'Amount', 'Note'],
          rows: pays.map(p => [p.date, p.direction === 'in' ? 'Aaya' : 'Gaya', MODE_NAME[p.mode] || p.mode, p.party, M(p.amount), p.note]),
        },
        {
          title: 'Mode-wise kul',
          columns: ['Mode', 'Aaya', 'Gaya', 'Net'],
          rows: Object.entries(byMode).map(([m, v]) => [MODE_NAME[m] || m, M(v.in), M(v.out), M(v.in - v.out)]),
        },
        {
          title: 'Bill wapsi (credit note)',
          columns: ['Number', 'Date', 'Bill', 'Customer', 'Total', 'Wapas diya', 'Kyun'],
          rows: (await creditNotes(from, to)).map(n => [n.number, n.date, n.bill_no, n.customer_name, M(n.total), M(n.refund), n.reason]),
        },
      ],
    };
  },

  async cashbook({ from, to, f }) {
    const rows = await q(
      `SELECT date, mode, SUM(IF(direction='in',amount,0)) i, SUM(IF(direction='out',amount,0)) o FROM payments
      WHERE date BETWEEN ? AND ? AND cancelled=0 AND (? = '' OR mode = ?) GROUP BY date, mode ORDER BY date, mode`,
      [from, to, f.mode, f.mode],
    );
    const sec = (title, filter) => {
      const r = rows.filter(filter);
      let run = 0;
      return {
        title,
        columns: ['Date', 'Mode', 'Aaya', 'Gaya', 'Net', 'Running'],
        rows: r.map(x => {
          run += Number(x.i) - Number(x.o);
          return [x.date, MODE_NAME[x.mode] || x.mode, M(x.i), M(x.o), M(x.i - x.o), M(run)];
        }),
        total: ['Kul', '', M(sum(r, 'i')), M(sum(r, 'o')), M(sum(r, 'i') - sum(r, 'o')), ''],
      };
    };
    const cash = rows.filter(r => r.mode === 'cash'),
      bank = rows.filter(r => r.mode !== 'cash');
    return {
      title: 'Cash book / bank book',
      summary: [
        ['Cash net', '₹' + M(sum(cash, 'i') - sum(cash, 'o'))],
        ['Bank / UPI net', '₹' + M(sum(bank, 'i') - sum(bank, 'o'))],
      ],
      sections: [sec('Cash book', r => r.mode === 'cash'), sec('Bank / UPI / card / cheque book', r => r.mode !== 'cash')],
    };
  },

  async payments({ from, to, f }) {
    const [yq, yv] = like(f.q, ['pt.name', 'pt.mobile', 'p.note', 'i.number', 'i.customer_name', 'i.mobile']);
    const rows = await q(
      `SELECT p.id, p.date, p.direction, p.mode, p.amount, p.note, p.invoice_id, COALESCE(pt.name, i.customer_name, '') party,
        COALESCE(pt.mobile, i.mobile, '') mobile, i.number bill, (SELECT name FROM users WHERE id=p.user_id) staff
      FROM payments p LEFT JOIN parties pt ON pt.id=p.party_id LEFT JOIN invoices i ON i.id=p.invoice_id
      WHERE p.date BETWEEN ? AND ? AND p.cancelled=0 AND (? = '' OR p.mode = ?) AND (? = '' OR p.direction = ?) AND ${yq} ORDER BY p.id`,
      [from, to, f.mode, f.mode, f.status, f.status, ...yv],
    );
    const inn = rows.filter(r => r.direction === 'in'),
      out = rows.filter(r => r.direction === 'out');
    return {
      title: 'Payment register',
      summary: [
        ['Entries', rows.length],
        ['Aaya', '₹' + M(sum(inn, 'amount'))],
        ['Gaya', '₹' + M(sum(out, 'amount'))],
        ['Net', '₹' + M(sum(inn, 'amount') - sum(out, 'amount'))],
      ],
      sections: [
        {
          columns: ['Date', 'Aaya / gaya', 'Mode', 'Party', 'Mobile', 'Bill', 'Amount', 'Note', 'Kisne'],
          rows: rows.map(r => [
            r.date,
            r.direction === 'in' ? 'Aaya' : 'Gaya',
            MODE_NAME[r.mode] || r.mode,
            r.party,
            r.mobile,
            r.bill || '',
            M(r.amount),
            r.note,
            r.staff,
          ]),
          total: ['Net', '', '', '', '', '', M(sum(inn, 'amount') - sum(out, 'amount')), '', ''],
        },
      ],
    };
  },

  async bills({ from, to, f }) {
    const [bq, bv] = like(f.q, ['i.number', 'i.customer_name', 'i.mobile', 'i.gstin']);
    const status =
      { active: "i.status='active'", udhaar: "i.status='active' AND i.udhaar>0", returned: "i.status='returned'", cancelled: "i.status='cancelled'" }[
        f.status
      ] || '1=1';
    const rows = await q(
      `SELECT i.id, i.number, i.date, i.customer_name, i.mobile, i.gstin, i.taxable, i.cgst+i.sgst+i.igst gst, i.total, i.old_value, i.payable,
        i.payable - i.udhaar paid, i.udhaar, i.status, (SELECT name FROM users WHERE id=i.user_id) staff
      FROM invoices i
      WHERE i.kind='invoice' AND i.date BETWEEN ? AND ? AND (? = 0 OR i.user_id = ?) AND ${status} AND ${bq} ORDER BY i.id`,
      [from, to, f.staff, f.staff, ...bv],
    );
    const live = rows.filter(r => r.status === 'active');
    return {
      title: 'Bill register',
      summary: [
        ['Bill', rows.length],
        ['Total (chalu)', '₹' + M(sum(live, 'total'))],
        ['GST (chalu)', '₹' + M(sum(live, 'gst'))],
        ['Udhaar (chalu)', '₹' + M(sum(live, 'udhaar'))],
      ],
      sections: [
        {
          columns: ['Number', 'Date', 'Customer', 'Mobile', 'GSTIN', 'Taxable', 'GST', 'Total', 'Purana gold', 'Mila', 'Udhaar', 'Staff', 'Status'],
          rows: rows.map(r => [
            r.number,
            r.date,
            r.customer_name,
            r.mobile,
            r.gstin,
            M(r.taxable),
            M(r.gst),
            M(r.total),
            M(r.old_value),
            M(r.paid),
            M(r.udhaar),
            r.staff,
            r.status,
          ]),
          links: rows.map(r => `#/bill/${r.id}`),
          total: [
            'Kul (chalu)',
            '',
            '',
            '',
            '',
            M(sum(live, 'taxable')),
            M(sum(live, 'gst')),
            M(sum(live, 'total')),
            M(sum(live, 'old_value')),
            M(sum(live, 'paid')),
            M(sum(live, 'udhaar')),
            '',
            '',
          ],
        },
      ],
    };
  },

  async sales({ from, to, f }) {
    const bills = await q(`SELECT data FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ? AND (? = 0 OR user_id = ?)`, [
      from,
      to,
      f.staff,
      f.staff,
    ]);
    const agg = {};
    for (const b of bills)
      for (const l of J(b.data).calc.lines) {
        const k = `${l.metal_type}|${l.purity}`;
        agg[k] ??= { metal: l.metal_type, purity: l.purity, pcs: 0, net: 0, fine: 0, amount: 0 };
        Object.assign(agg[k], { pcs: agg[k].pcs + l.pcs, net: agg[k].net + l.net_mg, fine: agg[k].fine + l.fine_mg, amount: agg[k].amount + l.amount });
      }
    const sec = metal => {
      const r = Object.values(agg).filter(a => a.metal === metal);
      return {
        title: metal === 'gold' ? 'Gold sale' : 'Chandi sale',
        columns: ['Purity', 'Pcs', 'Net wt (g)', 'Fine wt (g)', 'Amount (taxable)'],
        rows: r.map(a => [a.purity, a.pcs, fmtWt(a.net), fmtWt(a.fine), M(a.amount)]),
        total: ['Kul', sum(r, 'pcs'), fmtWt(sum(r, 'net')), fmtWt(sum(r, 'fine')), M(sum(r, 'amount'))],
      };
    };
    const metals = f.metal ? [f.metal] : ['gold', 'silver'];
    const all = Object.values(agg).filter(a => metals.includes(a.metal));
    return {
      title: 'Sale report',
      summary: [
        ['Bill', bills.length],
        ['Pcs', sum(all, 'pcs')],
        ['Amount (taxable)', '₹' + M(sum(all, 'amount'))],
      ],
      sections: metals.map(sec),
    };
  },

  async oldgold({ from, to, f }) {
    const rows = [];
    const [bq, bv] = like(f.q, ['number', 'customer_name', 'mobile']),
      [pq, pv] = like(f.q, ['number', 'name', 'mobile']);
    for (const b of await q(
      `SELECT id, number, date, customer_name, data FROM invoices WHERE kind='invoice' AND status='active' AND date BETWEEN ? AND ? AND ${bq}`,
      [from, to, ...bv],
    ))
      for (const o of J(b.data).calc.oldLines) rows.push(['Exchange', b.number, b.date, b.customer_name, o, `#/bill/${b.id}`]);
    for (const p of await q(`SELECT id, number, date, name, data FROM purchases WHERE status='active' AND date BETWEEN ? AND ? AND ${pq}`, [from, to, ...pv]))
      for (const o of J(p.data).lines) rows.push(['Kharid', p.number, p.date, p.name, o, `#/purchase/${p.id}`]);
    const list = rows.filter(r => !f.metal || r[4].metal_type === f.metal);
    const cut = o => (o.cut_type === 'g' ? fmtWt(o.cut) + ' g' : o.cut / 100 + '%');
    const t = k => sum(list, r => r[4][k]);
    return {
      title: 'Purana gold / chandi report',
      summary: [
        ['Entries', list.length],
        ['Fine wt', fmtWt(t('fine_mg')) + ' g'],
        ['Value', '₹' + M(t('value'))],
      ],
      sections: [
        {
          columns: ['Number', 'Type', 'Date', 'Party', 'Metal', 'Net wt', 'Purity %', 'Cut', 'Fine wt', 'Value'],
          rows: list.map(([t, n, d, p, o]) => [
            n,
            t,
            d,
            p,
            o.metal_type,
            fmtWt(o.net_mg),
            (o.purity_bp / 100).toFixed(2),
            cut(o),
            fmtWt(o.fine_mg),
            M(o.value),
          ]),
          links: list.map(r => r[5]),
          total: ['Kul', '', '', '', '', fmtWt(t('net_mg')), '', '', fmtWt(t('fine_mg')), M(t('value'))],
        },
      ],
    };
  },

  async udhaar({ udhaarList, f }) {
    const s = (f.q || '').toLowerCase();
    const all = (await udhaarList()).filter(u => !s || String(u.name).toLowerCase().includes(s) || String(u.mobile).includes(s));
    const list = all
      .filter(u => u.balance > 0)
      .filter(u => f.status !== 'overdue' || u.overdue)
      .filter(u => f.status !== 'todo' || ['remind', 'promise_today', 'promise_broken'].includes(u.next));
    const shopOwes = f.status ? [] : all.filter(u => u.balance < 0);
    const b = k => sum(list, u => u.buckets[k]);
    return {
      title: 'Udhaar report',
      summary: [
        ['Party', list.length],
        ['Lena hai', '₹' + M(sum(list, 'balance'))],
        ['90+ din', '₹' + M(b('90+'))],
        ['Overdue party', list.filter(u => u.overdue).length],
      ],
      sections: [
        {
          title: 'Party se lena hai',
          columns: ['Party', 'Mobile', 'Baaki', '0-30', '31-60', '61-90', '90+', 'Sabse purana (din)', 'Overdue', 'Aakhri yaad', 'Vaada'],
          rows: list.map(u => [
            u.name,
            u.mobile,
            M(u.balance),
            M(u.buckets['0-30']),
            M(u.buckets['31-60']),
            M(u.buckets['61-90']),
            M(u.buckets['90+']),
            u.oldestDays ?? '',
            u.overdue ? 'Overdue' : '',
            u.lastReminder || '',
            u.promise ? `${u.promise.promise_date} ${u.promise.promise_amount ? M(u.promise.promise_amount) : ''}`.trim() : '',
          ]),
          links: list.map(u => `#/party/${u.id}`),
          total: ['Kul', '', M(sum(list, 'balance')), M(b('0-30')), M(b('31-60')), M(b('61-90')), M(b('90+')), '', '', '', ''],
        },
        ...(shopOwes.length
          ? [
              {
                title: 'Dukaan ko dena hai',
                columns: ['Party', 'Mobile', 'Amount'],
                rows: shopOwes.map(u => [u.name, u.mobile, M(-u.balance)]),
                links: shopOwes.map(u => `#/party/${u.id}`),
              },
            ]
          : []),
      ],
    };
  },

  async gst({ from, to }) {
    const bills = await q(
      `SELECT id, number, date, customer_name, gstin, state_code, taxable, cgst, sgst, igst, total, data FROM invoices
      WHERE kind='invoice' AND status IN ('active','returned') AND date BETWEEN ? AND ? ORDER BY id`,
      [from, to],
    ); // a returned bill stays in its own month
    const b2b = bills.filter(b => b.gstin),
      b2c = bills.filter(b => !b.gstin);
    const notes = await creditNotes(from, to);
    const hsn = {};
    for (const b of bills) {
      const c = J(b.data).calc;
      for (const l of c.lines) {
        hsn[l.hsn] ??= { qty: 0, taxable: 0, tax: 0 };
        hsn[l.hsn].qty += l.net_mg;
        hsn[l.hsn].taxable += l.amount;
        hsn[l.hsn].tax += c.taxable ? Math.round((l.amount * (c.cgst + c.sgst + c.igst)) / c.taxable) : 0;
      }
    }
    const taxRow = arr => [M(sum(arr, 'taxable')), M(sum(arr, 'cgst')), M(sum(arr, 'sgst')), M(sum(arr, 'igst'))];
    const tax = arr => sum(arr, 'cgst') + sum(arr, 'sgst') + sum(arr, 'igst');
    return {
      title: 'GST report',
      summary: [
        ['Taxable (net)', '₹' + M(sum(bills, 'taxable') - sum(notes, 'taxable'))],
        ['GST (net)', '₹' + M(tax(bills) - tax(notes))],
        ['B2B bill', b2b.length],
        ['B2C bill', b2c.length],
      ],
      sections: [
        {
          title: 'B2B (GSTR-1 table 4) — IRN abhi pending',
          columns: ['Number', 'Date', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: b2b.map(b => [b.number, b.date, b.customer_name, b.gstin, M(b.taxable), M(b.cgst), M(b.sgst), M(b.igst), M(b.total)]),
          links: b2b.map(b => `#/bill/${b.id}`),
        },
        { title: 'B2C summary', columns: ['Bills', 'Taxable', 'CGST', 'SGST', 'IGST'], rows: [[b2c.length, ...taxRow(b2c)]] },
        {
          title: 'HSN summary (GSTR-1 table 12)',
          columns: ['HSN', 'Net wt (g)', 'Taxable', 'Tax'],
          rows: Object.entries(hsn).map(([k, v]) => [k, fmtWt(v.qty), M(v.taxable), M(v.tax)]),
        },
        {
          title: 'Credit notes (GSTR-1 table 9B)',
          columns: ['Number', 'Date', 'Bill', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: notes.map(n => [n.number, n.date, n.bill_no, n.customer_name, n.gstin, M(n.taxable), M(n.cgst), M(n.sgst), M(n.igst), M(n.total)]),
          links: notes.map(n => `#/bill/${n.invoice_id}`),
        },
        {
          title: 'GSTR-3B kul (bills − credit notes)',
          columns: ['', 'Taxable', 'CGST', 'SGST', 'IGST'],
          rows: [
            ['Bills', ...taxRow(bills)],
            ['Credit notes', ...taxRow(notes).map(x => '-' + x)],
            ['Net', ...['taxable', 'cgst', 'sgst', 'igst'].map(k => M(sum(bills, k) - sum(notes, k)))],
          ],
        },
      ],
    };
  },

  async quotations({ from, to, f }) {
    const [bq, bv] = like(f.q, ['number', 'customer_name', 'mobile']);
    const rows = await q(
      `SELECT id, number, date, customer_name, mobile, total, status FROM invoices WHERE kind='quotation' AND date BETWEEN ? AND ?
      AND (? = '' OR status = ?) AND ${bq} ORDER BY id`,
      [from, to, f.status, f.status, ...bv],
    );
    const conv = rows.filter(r => r.status === 'converted').length;
    return {
      title: 'Quotation report',
      summary: [
        ['Quotation', rows.length],
        ['Bill bane', conv],
        ['Total', '₹' + M(sum(rows, 'total'))],
      ],
      sections: [
        {
          columns: ['Number', 'Date', 'Customer', 'Mobile', 'Total', 'Status'],
          rows: rows.map(r => [r.number, r.date, r.customer_name, r.mobile, M(r.total), r.status]),
          links: rows.map(r => `#/bill/${r.id}`),
        },
      ],
    };
  },

  async cancelled({ from, to, f }) {
    const [bq, bv] = like(f.q, ['i.number', 'i.customer_name', 'i.mobile']);
    const rows = await q(
      `SELECT i.id, i.number, i.date, i.customer_name, i.total, i.cancel_reason, i.cancelled_at, u.name FROM invoices i LEFT JOIN users u ON u.id=i.cancelled_by
      WHERE i.status='cancelled' AND i.date BETWEEN ? AND ? AND ${bq} ORDER BY i.id`,
      [from, to, ...bv],
    );
    return {
      title: 'Cancel bills',
      summary: [
        ['Cancel', rows.length],
        ['Total', '₹' + M(sum(rows, 'total'))],
      ],
      sections: [
        {
          columns: ['Number', 'Bill date', 'Customer', 'Total', 'Kisne', 'Kab', 'Kyun'],
          rows: rows.map(r => [r.number, r.date, r.customer_name, M(r.total), r.name, r.cancelled_at, r.cancel_reason]),
          links: rows.map(r => `#/bill/${r.id}`),
        },
      ],
    };
  },

  async stock({ f }) {
    const [sq, sv] = like(f.q, ['huid', 'item', 'approval_name', 'approval_mobile']);
    const rows = await q(`SELECT * FROM stock WHERE (? = '' OR status = ?) AND (? = '' OR metal = ?) AND ${sq} ORDER BY metal, purity, id`, [
      f.status,
      f.status,
      f.metal,
      f.metal,
      ...sv,
    ]);
    const by = {};
    for (const r of rows) {
      const k = r.metal + ' ' + r.purity;
      by[k] ??= [0, 0, 0];
      by[k][0] += r.pcs;
      by[k][1] += r.gross_mg;
      by[k][2] += r.net_mg;
    }
    const STATUS = { in: 'Dukaan mein', approval: 'Approval', sold: 'Bik gaya', out: 'Bahar' };
    return {
      title: 'Stock',
      summary: [
        ['Pcs', sum(rows, 'pcs')],
        ['Net wt', fmtWt(sum(rows, 'net_mg')) + ' g'],
      ],
      sections: [
        {
          title: 'Purity-wise',
          columns: ['Metal / purity', 'Pcs', 'Gross wt', 'Net wt'],
          rows: Object.entries(by).map(([k, v]) => [k, v[0], fmtWt(v[1]), fmtWt(v[2])]),
        },
        {
          title: 'Har piece',
          columns: ['HUID', 'Saamaan', 'Metal', 'Purity', 'Pcs', 'Gross wt', 'Net wt', 'Status', 'Approval kiske paas', 'Kab aaya'],
          rows: rows.map(r => [
            r.huid || '',
            r.item,
            r.metal,
            r.purity,
            r.pcs,
            fmtWt(r.gross_mg),
            fmtWt(r.net_mg),
            STATUS[r.status] || r.status,
            r.status === 'approval' ? `${r.approval_name} ${r.approval_mobile}` : '',
            String(r.created_at).slice(0, 10),
          ]),
        },
      ],
    };
  },

  async staff({ from, to }) {
    const rows = await q(
      `SELECT u.name, COUNT(*) n, SUM(i.total) total, SUM(i.udhaar) udhaar FROM invoices i JOIN users u ON u.id=i.user_id
      WHERE i.kind='invoice' AND i.status='active' AND i.date BETWEEN ? AND ? GROUP BY u.id ORDER BY total DESC`,
      [from, to],
    );
    return {
      title: 'Staff-wise sale',
      summary: [
        ['Staff', rows.length],
        ['Total', '₹' + M(sum(rows, 'total'))],
      ],
      sections: [
        {
          columns: ['Staff', 'Bills', 'Total', 'Udhaar diya'],
          rows: rows.map(r => [r.name, r.n, M(r.total), M(r.udhaar)]),
          total: ['Kul', sum(rows, 'n'), M(sum(rows, 'total')), M(sum(rows, 'udhaar'))],
        },
      ],
    };
  },

  async girvi({ girviInterest, todayIST, settings, f }) {
    const [gq, gv] = like(f.q, ['old_no', 'name', 'mobile', 'item']);
    const rows = await q(`SELECT * FROM girvi WHERE (? = '' OR status = ?) AND ${gq} ORDER BY status, date`, [f.status, f.status, ...gv]),
      gs = settings.girvi;
    const calc = rows.map(g => ({
      g,
      i:
        g.status === 'chalu'
          ? girviInterest({
              principal: Number(g.principal),
              rateBp: g.rate_bp,
              from: g.date,
              to: todayIST(),
              method: gs.method,
              minMonths: gs.min_months,
              paid: Number(g.paid),
            })
          : { months: '', interest: 0, due: 0 },
    }));
    return {
      title: 'Girvi (purana record)',
      summary: [
        ['Girvi', rows.length],
        ['Mool', '₹' + M(sum(rows, 'principal'))],
        ['Aaj kul baaki', '₹' + M(sum(calc, x => x.i.due))],
      ],
      sections: [
        {
          columns: ['No', 'Naam', 'Mobile', 'Date', 'Saamaan', 'Metal', 'Net wt', 'Mool', 'Byaaj %/mahina', 'Mahine', 'Byaaj', 'Jama', 'Aaj baaki', 'Status'],
          rows: calc.map(({ g, i }) => [
            g.old_no,
            g.name,
            g.mobile,
            g.date,
            g.item,
            g.metal,
            fmtWt(g.net_mg),
            M(g.principal),
            (g.rate_bp / 100).toFixed(2),
            i.months,
            M(i.interest),
            M(g.paid),
            M(i.due),
            g.status,
          ]),
          links: rows.map(g => `#/girvi/${g.id}`),
          total: [
            'Kul',
            '',
            '',
            '',
            '',
            '',
            '',
            M(sum(rows, 'principal')),
            '',
            '',
            M(sum(calc, x => x.i.interest)),
            M(sum(rows, 'paid')),
            M(sum(calc, x => x.i.due)),
            '',
          ],
        },
      ],
    };
  },

  async karigar({ f, karigarBalance }) {
    const [kq, kv] = like(f.q, ['name', 'mobile']);
    const ks = await q(`SELECT * FROM karigars WHERE ${kq} ORDER BY name`, kv);
    const txns = await q('SELECT karigar_id, kind, metal, fine_mg, wastage_mg, labour, amount, cancelled FROM karigar_txn');
    const rows = ks.map(k => ({ k, b: karigarBalance(txns.filter(t => t.karigar_id === k.id)) }));
    return {
      title: 'Karigar baaki',
      summary: [
        ['Karigar', rows.length],
        ['Gold baaki', fmtWt(sum(rows, r => r.b.gold_mg)) + ' g'],
        ['Majdoori baaki', '₹' + M(sum(rows, r => r.b.money))],
      ],
      sections: [
        {
          columns: ['Karigar', 'Mobile', 'Fine gold baaki (g)', 'Fine chandi baaki (g)', 'Majdoori baaki'],
          rows: rows.map(({ k, b }) => [k.name, k.mobile, fmtWt(b.gold_mg), fmtWt(b.silver_mg), M(b.money)]),
          links: rows.map(({ k }) => `#/karigar/${k.id}`),
          total: ['Kul', '', fmtWt(sum(rows, r => r.b.gold_mg)), fmtWt(sum(rows, r => r.b.silver_mg)), M(sum(rows, r => r.b.money))],
        },
      ],
    };
  },

  async rates({ from, to, f }) {
    const rows = await q(
      `SELECT h.at, h.metal, h.purity, h.paise_per_g, u.name FROM rate_history h LEFT JOIN users u ON u.id=h.user_id
      WHERE DATE(h.at) BETWEEN ? AND ? AND (? = '' OR h.metal = ?) ORDER BY h.id`,
      [from, to, f.metal, f.metal],
    );
    return {
      title: 'Rate history',
      summary: [['Badlav', rows.length]],
      sections: [
        {
          columns: ['Kab', 'Metal', 'Purity', 'Rate ₹/g', 'Kisne'],
          rows: rows.map(r => [String(r.at).slice(0, 16), r.metal === 'gold' ? 'Gold' : 'Chandi', r.purity, M(r.paise_per_g), r.name || '']),
        },
      ],
    };
  },
};

// Credit notes (sales returns) in a date range; used by the GST report and the day book.
async function creditNotes(from, to) {
  return q(
    `SELECT n.*, i.number bill_no, i.customer_name, i.gstin FROM credit_notes n JOIN invoices i ON i.id=n.invoice_id WHERE n.date BETWEEN ? AND ? ORDER BY n.id`,
    [from, to],
  );
}

export async function runReport(name, ctx) {
  if (!REPORTS[name]) throw Object.assign(new Error('Report nahi mili'), { status: 404 });
  const r = await REPORTS[name](ctx);
  const meta = REPORT_LIST.find(x => x.name === name);
  return { summary: [], ...r, from: ctx.from, to: ctx.to, dated: meta.filters.includes('date') };
}

// One CSV cell: quote it when it has a comma, quote or new line. Text starting with = + - @ gets a ' so Excel shows it, never runs it.
const cell = v => {
  let s = String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^-?[\d.,]+$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// Whole report as CSV: title, dates, summary, then each section with its header and total.
export function toCsv(rep, filterText = '') {
  const out = [[rep.title, rep.dated ? `${rep.from} se ${rep.to}` : '', filterText]];
  if (rep.summary.length) out.push([], ...rep.summary);
  for (const s of rep.sections) {
    out.push([], [s.title || ''], s.columns, ...s.rows);
    if (s.total) out.push(s.total);
  }
  return out.map(r => r.map(cell).join(',')).join('\r\n');
}
