// Reports. Each returns { title, summary, sections } so the same data shows on screen, prints, and downloads as CSV.
//   summary:  [[label, value], ...]
//   sections: [{ title, columns, rows, total?, links? }]  rows are ready-to-show strings; links[i] opens row i
// Filters per report are listed in REPORT_LIST; the page shows only those.
import mongoose from 'mongoose';
import { Invoice, Purchase, Payment, CreditNote, Stock, Girvi, Karigar, KarigarTxn, RateHistory, User } from '../models/index.js';
import { fmtMoney, fmtWt, girviInterest, karigarBalance } from '../utils/calc.js';
import { bad, MODES_IN, like, DATE } from '../utils/http.js';
import { todayIST, dayStartIST, addDays } from '../utils/dates.js';
import { getSettings } from './settingsService.js';
import { udhaarList } from './khataService.js';

const M = p => fmtMoney(Number(p || 0));
const sum = (arr, k) => arr.reduce((s, x) => s + Number(typeof k === 'function' ? k(x) : x[k] || 0), 0);
const MODE_NAME = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank/NEFT', cheque: 'Cheque' };
const oid = id => new mongoose.Types.ObjectId(String(id));
const or = (re, keys) => (re ? { $or: keys.map(k => ({ [k]: re })) } : {});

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
    about: 'Har payment ek line mein: kisse, kis mode mein, kitna, reference',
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
    about: 'Kitni quotation bani, kitni bill bani, kitni expire / mana',
    filters: ['date', 'q', 'status'],
    statuses: [
      ['', 'Sab'],
      ['open', 'Khuli'],
      ['expired', 'Samay nikal gaya'],
      ['rejected', 'Mana kar diya'],
      ['converted', 'Bill ban gaya'],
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
    about: 'Girvi: mool, byaaj, aaj ka baaki',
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
  { name: 'rates', group: 'Maal', title: 'Rate history', about: 'Kis din kis purity ka kya rate tha, kisne, kyun', filters: ['date', 'metal'] },
  { name: 'gst', group: 'GST / CA', title: 'GST (GSTR-1 / 3B)', about: 'B2B, B2C, HSN summary, credit notes, 3B ka kul', filters: ['date'] },
];

const creditNotes = async (from, to) => {
  const notes = await CreditNote.find({ date: { $gte: from, $lte: to } })
    .sort({ _id: 1 })
    .populate('invoice_id', 'number customer_name gstin')
    .lean();
  return notes.map(n => ({
    ...n,
    bill_no: n.invoice_id?.number,
    customer_name: n.invoice_id?.customer_name,
    gstin: n.invoice_id?.gstin,
    invoice_id: n.invoice_id?._id,
  }));
};
const names = async () => new Map((await User.find({}, 'name').lean()).map(u => [String(u._id), u.name]));

const REPORTS = {
  async daybook({ from, to, f }) {
    const re = like(f.q);
    const bills = await Invoice.find(
      { kind: 'invoice', date: { $gte: from, $lte: to }, ...or(re, ['number', 'customer_name', 'mobile']) },
      'number date customer_name total old_value payable udhaar status',
    )
      .sort({ _id: 1 })
      .lean();
    const pur = await Purchase.find({ date: { $gte: from, $lte: to }, ...or(re, ['number', 'name', 'mobile']) }, 'number date name total status')
      .sort({ _id: 1 })
      .lean();
    const pays = await Payment.find({
      date: { $gte: from, $lte: to },
      cancelled: false,
      ...(f.mode ? { mode: f.mode } : {}),
      ...or(re, ['note', 'number', 'reference']),
    })
      .sort({ _id: 1 })
      .populate('party_id', 'name')
      .lean();
    const byMode = {};
    for (const p of pays) {
      byMode[p.mode] ??= { in: 0, out: 0 };
      byMode[p.mode][p.direction] += p.amount;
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
          links: bills.map(b => `/bills/${b._id}`),
          total: ['Kul (chalu bill)', '', '', M(sum(active, 'total')), '', '', M(sum(active, 'udhaar')), ''],
        },
        {
          title: 'Purana gold / chandi kharid',
          columns: ['Number', 'Date', 'Party', 'Total', 'Status'],
          rows: pur.map(p => [p.number, p.date, p.name, M(p.total), p.status]),
          links: pur.map(p => `/purchases/${p._id}`),
        },
        {
          title: 'Payments',
          columns: ['Date', 'Aaya / gaya', 'Mode', 'Party', 'Amount', 'Reference', 'Note'],
          rows: pays.map(p => [
            p.date,
            p.direction === 'in' ? 'Aaya' : 'Gaya',
            MODE_NAME[p.mode] || p.mode,
            p.party_id?.name || '',
            M(p.amount),
            p.reference || '',
            p.note,
          ]),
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
    const rows = await Payment.aggregate([
      { $match: { date: { $gte: from, $lte: to }, cancelled: false, ...(f.mode ? { mode: f.mode } : {}) } },
      {
        $group: {
          _id: { date: '$date', mode: '$mode' },
          i: { $sum: { $cond: [{ $eq: ['$direction', 'in'] }, '$amount', 0] } },
          o: { $sum: { $cond: [{ $eq: ['$direction', 'out'] }, '$amount', 0] } },
        },
      },
      { $sort: { '_id.date': 1, '_id.mode': 1 } },
    ]);
    const flat = rows.map(r => ({ date: r._id.date, mode: r._id.mode, i: r.i, o: r.o }));
    const sec = (title, filter) => {
      const r = flat.filter(filter);
      let run = 0;
      return {
        title,
        columns: ['Date', 'Mode', 'Aaya', 'Gaya', 'Net', 'Running'],
        rows: r.map(x => {
          run += x.i - x.o;
          return [x.date, MODE_NAME[x.mode] || x.mode, M(x.i), M(x.o), M(x.i - x.o), M(run)];
        }),
        total: ['Kul', '', M(sum(r, 'i')), M(sum(r, 'o')), M(sum(r, 'i') - sum(r, 'o')), ''],
      };
    };
    const cash = flat.filter(r => r.mode === 'cash'),
      bank = flat.filter(r => r.mode !== 'cash');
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
    const re = like(f.q);
    const rows = await Payment.find({
      date: { $gte: from, $lte: to },
      cancelled: false,
      ...(f.mode ? { mode: f.mode } : {}),
      ...(f.status ? { direction: f.status } : {}),
      ...or(re, ['note', 'number', 'reference']),
    })
      .sort({ _id: 1 })
      .populate('party_id', 'name mobile')
      .populate('invoice_id', 'number customer_name mobile')
      .populate('user_id', 'name')
      .lean();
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
          columns: ['Date', 'Aaya / gaya', 'Mode', 'Party', 'Mobile', 'Bill / receipt', 'Amount', 'Reference', 'Note', 'Kisne'],
          rows: rows.map(r => [
            r.date,
            r.direction === 'in' ? 'Aaya' : 'Gaya',
            MODE_NAME[r.mode] || r.mode,
            r.party_id?.name || r.invoice_id?.customer_name || '',
            r.party_id?.mobile || r.invoice_id?.mobile || '',
            r.allocations?.length ? r.allocations.map(a => a.number).join(', ') : r.invoice_id?.number || r.number || '',
            M(r.amount),
            r.reference || '',
            r.note,
            r.user_id?.name || '',
          ]),
          total: ['Net', '', '', '', '', '', M(sum(inn, 'amount') - sum(out, 'amount')), '', '', ''],
        },
      ],
    };
  },

  async bills({ from, to, f }) {
    const st =
      { active: { status: 'active' }, udhaar: { status: 'active', udhaar: { $gt: 0 } }, returned: { status: 'returned' }, cancelled: { status: 'cancelled' } }[
        f.status
      ] || {};
    const rows = await Invoice.find(
      {
        kind: 'invoice',
        date: { $gte: from, $lte: to },
        ...(f.staff ? { user_id: oid(f.staff) } : {}),
        ...st,
        ...or(like(f.q), ['number', 'customer_name', 'mobile', 'gstin']),
      },
      'number date customer_name mobile gstin taxable cgst sgst igst total old_value payable udhaar status user_id',
    )
      .sort({ _id: 1 })
      .lean();
    const staff = await names();
    for (const r of rows) Object.assign(r, { gst: r.cgst + r.sgst + r.igst, paid: r.payable - r.udhaar, staff: staff.get(String(r.user_id)) || '' });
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
          links: rows.map(r => `/bills/${r._id}`),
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
    const bills = await Invoice.find(
      { kind: 'invoice', status: 'active', date: { $gte: from, $lte: to }, ...(f.staff ? { user_id: oid(f.staff) } : {}) },
      'data.calc.lines',
    ).lean();
    const agg = {};
    for (const b of bills)
      for (const l of b.data.calc.lines) {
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
    const rows = [],
      re = like(f.q);
    for (const b of await Invoice.find(
      { kind: 'invoice', status: 'active', date: { $gte: from, $lte: to }, old_value: { $gt: 0 }, ...or(re, ['number', 'customer_name', 'mobile']) },
      'number date customer_name data.calc.oldLines',
    ).lean())
      for (const o of b.data.calc.oldLines) rows.push(['Exchange', b.number, b.date, b.customer_name, o, `/bills/${b._id}`]);
    for (const p of await Purchase.find(
      { status: 'active', date: { $gte: from, $lte: to }, ...or(re, ['number', 'name', 'mobile']) },
      'number date name data.lines',
    ).lean())
      for (const o of p.data.lines) rows.push(['Kharid', p.number, p.date, p.name, o, `/purchases/${p._id}`]);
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
          rows: list.map(([ty, n, d, p, o]) => [
            n,
            ty,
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

  async udhaar({ f }) {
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
          links: list.map(u => `/parties/${u.id}`),
          total: ['Kul', '', M(sum(list, 'balance')), M(b('0-30')), M(b('31-60')), M(b('61-90')), M(b('90+')), '', '', '', ''],
        },
        ...(shopOwes.length
          ? [
              {
                title: 'Dukaan ko dena hai',
                columns: ['Party', 'Mobile', 'Amount'],
                rows: shopOwes.map(u => [u.name, u.mobile, M(-u.balance)]),
                links: shopOwes.map(u => `/parties/${u.id}`),
              },
            ]
          : []),
      ],
    };
  },

  async gst({ from, to }) {
    // a returned bill stays in its own month; its credit note reduces the return month
    const bills = await Invoice.find(
      { kind: 'invoice', status: { $in: ['active', 'returned'] }, date: { $gte: from, $lte: to } },
      'number date customer_name gstin state_code taxable cgst sgst igst total data.calc',
    )
      .sort({ _id: 1 })
      .lean();
    const b2b = bills.filter(b => b.gstin),
      b2c = bills.filter(b => !b.gstin);
    const notes = await creditNotes(from, to);
    const hsn = {};
    for (const b of bills) {
      const c = b.data.calc;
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
          title: 'B2B (GSTR-1 table 4)',
          columns: ['Number', 'Date', 'Party', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
          rows: b2b.map(b => [b.number, b.date, b.customer_name, b.gstin, M(b.taxable), M(b.cgst), M(b.sgst), M(b.igst), M(b.total)]),
          links: b2b.map(b => `/bills/${b._id}`),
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
          links: notes.map(n => `/bills/${n.invoice_id}`),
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
    const rows = await Invoice.find(
      { kind: 'quotation', date: { $gte: from, $lte: to }, ...or(like(f.q), ['number', 'customer_name', 'mobile']) },
      'number date customer_name mobile total status quote_status valid_days',
    )
      .sort({ _id: 1 })
      .lean();
    const today = todayIST();
    for (const r of rows)
      r.state =
        r.status === 'converted'
          ? 'converted'
          : r.status === 'cancelled'
            ? 'cancelled'
            : r.quote_status === 'rejected'
              ? 'rejected'
              : addDays(r.date, r.valid_days || 0) < today
                ? 'expired'
                : 'open';
    const list = f.status ? rows.filter(r => r.state === f.status) : rows;
    return {
      title: 'Quotation report',
      summary: [
        ['Quotation', list.length],
        ['Bill bane', rows.filter(r => r.state === 'converted').length],
        ['Mana', rows.filter(r => r.state === 'rejected').length],
        ['Total', '₹' + M(sum(list, 'total'))],
      ],
      sections: [
        {
          columns: ['Number', 'Date', 'Customer', 'Mobile', 'Total', 'Status'],
          rows: list.map(r => [r.number, r.date, r.customer_name, r.mobile, M(r.total), r.state]),
          links: list.map(r => `/bills/${r._id}`),
        },
      ],
    };
  },

  async cancelled({ from, to, f }) {
    const rows = await Invoice.find(
      { status: 'cancelled', date: { $gte: from, $lte: to }, ...or(like(f.q), ['number', 'customer_name', 'mobile']) },
      'number date customer_name total cancel_reason cancelled_at cancelled_by',
    )
      .sort({ _id: 1 })
      .lean();
    const staff = await names();
    return {
      title: 'Cancel bills',
      summary: [
        ['Cancel', rows.length],
        ['Total', '₹' + M(sum(rows, 'total'))],
      ],
      sections: [
        {
          columns: ['Number', 'Bill date', 'Customer', 'Total', 'Kisne', 'Kab', 'Kyun'],
          rows: rows.map(r => [
            r.number,
            r.date,
            r.customer_name,
            M(r.total),
            staff.get(String(r.cancelled_by)) || '',
            r.cancelled_at ? new Date(r.cancelled_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '',
            r.cancel_reason,
          ]),
          links: rows.map(r => `/bills/${r._id}`),
        },
      ],
    };
  },

  async stock({ f }) {
    const rows = await Stock.find({
      ...(f.status ? { status: f.status } : {}),
      ...(f.metal ? { metal: f.metal } : {}),
      ...or(like(f.q), ['huid', 'item', 'approval_name', 'approval_mobile']),
    })
      .sort({ metal: 1, purity: 1, _id: 1 })
      .lean();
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
            r.created_at.toISOString().slice(0, 10),
          ]),
          links: rows.map(r => `/stock/${r._id}`),
        },
      ],
    };
  },

  // Kept as asked: bills, sale and udhaar per staff member.
  async staff({ from, to }) {
    const rows = await Invoice.aggregate([
      { $match: { kind: 'invoice', status: 'active', date: { $gte: from, $lte: to } } },
      { $group: { _id: '$user_id', n: { $sum: 1 }, total: { $sum: '$total' }, udhaar: { $sum: '$udhaar' } } },
      { $sort: { total: -1 } },
    ]);
    const staff = await names();
    return {
      title: 'Staff-wise sale',
      summary: [
        ['Staff', rows.length],
        ['Total', '₹' + M(sum(rows, 'total'))],
      ],
      sections: [
        {
          columns: ['Staff', 'Bills', 'Total', 'Udhaar diya'],
          rows: rows.map(r => [staff.get(String(r._id)) || '?', r.n, M(r.total), M(r.udhaar)]),
          links: rows.map(r => `/reports/bills?staff=${r._id}&from=${from}&to=${to}`),
          total: ['Kul', sum(rows, 'n'), M(sum(rows, 'total')), M(sum(rows, 'udhaar'))],
        },
      ],
    };
  },

  async girvi({ settings, f }) {
    const rows = await Girvi.find({ ...(f.status ? { status: f.status } : {}), ...or(like(f.q), ['old_no', 'name', 'mobile', 'item']) })
        .sort({ status: 1, date: 1 })
        .lean(),
      gs = settings.girvi,
      t = todayIST();
    const calc = rows.map(g => ({
      g,
      i:
        g.status === 'chalu'
          ? girviInterest({ principal: g.principal, rateBp: g.rate_bp, from: g.date, to: t, method: gs.method, minMonths: gs.min_months, paid: g.paid })
          : { months: '', interest: 0, due: 0 },
    }));
    return {
      title: 'Girvi',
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
          links: rows.map(g => `/girvi/${g._id}`),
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

  async karigar({ f }) {
    const ks = await Karigar.find(or(like(f.q), ['name', 'mobile']))
      .sort({ name: 1 })
      .lean();
    const txns = await KarigarTxn.find({ cancelled: false }, 'karigar_id kind metal fine_mg wastage_mg labour amount cancelled').lean();
    const rows = ks.map(k => ({ k, b: karigarBalance(txns.filter(t => String(t.karigar_id) === String(k._id))) }));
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
          links: rows.map(({ k }) => `/karigars/${k._id}`),
          total: ['Kul', '', fmtWt(sum(rows, r => r.b.gold_mg)), fmtWt(sum(rows, r => r.b.silver_mg)), M(sum(rows, r => r.b.money))],
        },
      ],
    };
  },

  async rates({ from, to, f }) {
    const rows = await RateHistory.find({ created_at: { $gte: dayStartIST(from), $lt: dayStartIST(addDays(to, 1)) }, ...(f.metal ? { metal: f.metal } : {}) })
      .sort({ _id: 1 })
      .populate('user_id', 'name')
      .lean();
    return {
      title: 'Rate history',
      summary: [['Badlav', rows.length]],
      sections: [
        {
          columns: ['Kab', 'Metal', 'Purity', 'Rate ₹/g', 'Pehle', 'Source', 'Kyun / note', 'Kisne'],
          rows: rows.map(r => [
            new Date(r.created_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
            r.metal === 'gold' ? 'Gold' : 'Chandi',
            r.purity,
            M(r.paise_per_g),
            r.previous ? M(r.previous) : '',
            r.source || '',
            [r.reason, r.note].filter(Boolean).join(' · '),
            r.user_id?.name || '',
          ]),
        },
      ],
    };
  },
};

// Read and check filters from the query string. Unknown values are dropped.
export function readFilters(name, query) {
  const t = todayIST();
  let from = DATE.test(query.from) ? query.from : t,
    to = DATE.test(query.to) ? query.to : t;
  if (from > to) [from, to] = [to, from];
  const meta = REPORT_LIST.find(x => x.name === name);
  if (!meta) throw bad('Report nahi mili', 404);
  const statuses = (meta.statuses || []).map(x => x[0]);
  return {
    from,
    to,
    f: {
      q: String(query.q || '')
        .trim()
        .slice(0, 60),
      mode: MODES_IN.includes(query.mode) ? query.mode : '',
      metal: ['gold', 'silver'].includes(query.metal) ? query.metal : '',
      staff: mongoose.isValidObjectId(query.staff) ? String(query.staff) : '',
      status: statuses.includes(query.status ?? '') ? (query.status ?? '') : (statuses[0] ?? ''),
    },
  };
}

export async function runReport(name, query) {
  const { from, to, f } = readFilters(name, query);
  const r = await REPORTS[name]({ from, to, f, settings: await getSettings() });
  const meta = REPORT_LIST.find(x => x.name === name);
  return { summary: [], ...r, name, from, to, filters: f, dated: meta.filters.includes('date') };
}

// One CSV cell: quoted when needed; text starting with = + - @ gets a ' so Excel shows it and never runs it.
const cell = v => {
  let s = String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^-?[\d.,]+$/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(rep) {
  const used = Object.entries(rep.filters || {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');
  const out = [[rep.title, rep.dated ? `${rep.from} se ${rep.to}` : '', used]];
  if (rep.summary.length) out.push([], ...rep.summary);
  for (const s of rep.sections) {
    out.push([], [s.title || ''], s.columns, ...s.rows);
    if (s.total) out.push(s.total);
  }
  return out.map(r => r.map(cell).join(',')).join('\r\n');
}
