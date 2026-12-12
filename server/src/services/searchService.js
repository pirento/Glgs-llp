// One search box: bills, quotations, parties, kharid vouchers, girvi, stock (HUID) and karigars.
// A plain number also matches a bill total (₹); a 6-character code also looks for that HUID inside bill lines.
import { Invoice, Party, Purchase, Girvi, Stock, Karigar } from '../models/index.js';
import { toPaise } from '../utils/calc.js';
import { like } from '../utils/http.js';
import { balances } from './partyService.js';

export async function search(query) {
  const text = String(query.q || '')
    .trim()
    .slice(0, 60);
  if (text.length < 2) return { q: text, groups: [] };
  const re = like(text),
    n = query.all ? 50 : 6;
  const amount = /^\d+(\.\d{1,2})?$/.test(text) ? toPaise(text) : -1;
  const cols = 'kind number date customer_name mobile total udhaar status';
  const bills = async kind => {
    const rows = await Invoice.find({ kind, $or: [{ number: re }, { customer_name: re }, { mobile: re }, { gstin: re }, { pan: re }, { total: amount }] }, cols)
      .sort({ _id: -1 })
      .limit(n)
      .lean();
    if (/^[a-z0-9]{6}$/i.test(text)) {
      const have = new Set(rows.map(r => String(r._id)));
      for (const r of await Invoice.find({ kind, 'data.calc.lines.huid': text.toUpperCase() }, cols).sort({ _id: -1 }).limit(n).lean())
        if (!have.has(String(r._id))) rows.push(r);
    }
    return rows.sort((a, b) => String(b._id).localeCompare(String(a._id))).slice(0, n);
  };
  const [inv, quo, parties, pur, girvi, stock, karigars] = await Promise.all([
    bills('invoice'),
    bills('quotation'),
    Party.find({ $or: [{ name: re }, { mobile: re }, { gstin: re }, { address: re }] }, 'name mobile address archived')
      .sort({ name: 1 })
      .limit(n)
      .lean(),
    Purchase.find({ $or: [{ number: re }, { name: re }, { mobile: re }] }, 'number date name mobile total status')
      .sort({ _id: -1 })
      .limit(n)
      .lean(),
    Girvi.find({ $or: [{ old_no: re }, { name: re }, { mobile: re }, { item: re }] }, 'old_no name mobile item principal status')
      .sort({ _id: -1 })
      .limit(n)
      .lean(),
    Stock.find({ $or: [{ huid: re }, { item: re }, { approval_name: re }, { approval_mobile: re }] }, 'huid item metal purity net_mg status invoice_id')
      .sort({ _id: -1 })
      .limit(n)
      .lean(),
    Karigar.find({ $or: [{ name: re }, { mobile: re }] }, 'name mobile')
      .sort({ name: 1 })
      .limit(n)
      .lean(),
  ]);
  const bal = await balances(parties.map(p => p._id));
  const id = r => ({ ...r, id: String(r._id) });
  return {
    q: text,
    groups: [
      { kind: 'bill', title: 'Bills', rows: inv.map(id) },
      { kind: 'quotation', title: 'Quotations', rows: quo.map(id) },
      { kind: 'party', title: 'Party / customer', rows: parties.map(p => ({ ...id(p), balance: bal.get(String(p._id)) || 0 })) },
      { kind: 'purchase', title: 'Kharid vouchers', rows: pur.map(id) },
      { kind: 'girvi', title: 'Girvi', rows: girvi.map(id) },
      { kind: 'stock', title: 'Stock (HUID)', rows: stock.map(id) },
      { kind: 'karigar', title: 'Karigar', rows: karigars.map(id) },
    ].filter(g => g.rows.length),
  };
}
