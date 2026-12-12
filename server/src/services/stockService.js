// Stock register: one document per piece, with a movement history (added, sold, back, approval, out, edited, deleted).
import QRCode from 'qrcode';
import { Stock, StockMovement } from '../models/index.js';
import { toMg, GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { bad, notFoundErr, MOBILE, like, str } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { audit } from './auditService.js';
import { getSettings } from './settingsService.js';

const move = (session, stockIds, kind, user, ref = '', note = '') =>
  stockIds.length
    ? StockMovement.create(
        stockIds.map(id => ({ stock_id: id, date: todayIST(), kind, ref, note, user_id: user?.id })),
        { session, ordered: true },
      )
    : null;

// A bill sold these HUIDs: mark them sold (pieces in the shop or on approval).
export async function sellHuids(session, invoice, huids, user) {
  const list = [...new Set(huids.map(h => String(h).toUpperCase()).filter(Boolean))];
  if (!list.length) return;
  const items = await Stock.find({ huid: { $in: list }, status: { $in: ['in', 'approval'] } }, '_id')
    .session(session)
    .lean();
  if (!items.length) return;
  await Stock.updateMany({ _id: { $in: items.map(i => i._id) } }, { status: 'sold', invoice_id: invoice._id }, { session });
  await move(
    session,
    items.map(i => i._id),
    'sold',
    user,
    invoice.number,
  );
}
// The bill was edited, cancelled, returned or deleted: its pieces are back in the shop.
// huids: only those pieces (part return).
export async function releaseInvoiceStock(session, invoice, user, kind = 'back', huids) {
  const f = { invoice_id: invoice._id, ...(huids ? { huid: { $in: huids } } : {}) };
  const items = await Stock.find(f, '_id').session(session).lean();
  if (!items.length) return;
  await Stock.updateMany({ _id: { $in: items.map(i => i._id) } }, { status: 'in', invoice_id: null }, { session });
  await move(
    session,
    items.map(i => i._id),
    kind,
    user,
    invoice.number,
  );
}

export async function listStock({ status = 'in', q }) {
  const st = ['in', 'sold', 'out', 'approval'].includes(status) ? status : 'in';
  const re = like(q);
  const f = { status: st, ...(re ? { $or: ['item', 'huid', 'purity', 'approval_name', 'approval_mobile'].map(k => ({ [k]: re })) } : {}) };
  const rows = await Stock.find(f).sort({ _id: -1 }).limit(1000).populate('invoice_id', 'number').lean();
  const summary = await Stock.aggregate([
    { $match: { status: 'in' } },
    {
      $group: {
        _id: { metal: '$metal', purity: '$purity' },
        n: { $sum: 1 },
        pcs: { $sum: '$pcs' },
        gross_mg: { $sum: '$gross_mg' },
        net_mg: { $sum: '$net_mg' },
      },
    },
    { $sort: { '_id.metal': 1, '_id.purity': 1 } },
  ]);
  const [ap] = await Stock.aggregate([{ $match: { status: 'approval' } }, { $group: { _id: null, n: { $sum: 1 }, net_mg: { $sum: '$net_mg' } } }]);
  return {
    rows: rows.map(r => ({ ...r, id: String(r._id), bill_no: r.invoice_id?.number || null })),
    summary: summary.map(s => ({ metal: s._id.metal, purity: s._id.purity, n: s.n, pcs: s.pcs, gross_mg: s.gross_mg, net_mg: s.net_mg })),
    approval: { n: ap?.n || 0, net_mg: ap?.net_mg || 0 },
  };
}

export async function byHuid(huid) {
  const it = await Stock.findOne({ huid: String(huid).toUpperCase() }).lean();
  if (!it) throw bad('Is HUID ka saamaan stock mein nahi hai', 404);
  if (!['in', 'approval'].includes(it.status)) throw bad(`Ye HUID ${it.status === 'sold' ? 'bik chuka hai' : 'stock se bahar hai'}`, 409);
  return { ...it, id: String(it._id) };
}

async function checkStock(b, id) {
  const huid =
    String(b.huid || '')
      .trim()
      .toUpperCase() || null;
  if (!['gold', 'silver'].includes(b.metal)) throw bad('Metal galat hai');
  if (!(b.metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(b.purity)) throw bad('Purity galat hai');
  if (huid && !/^[A-Z0-9]{6}$/.test(huid)) throw bad('HUID 6 akshar/ank ka hota hai');
  const item = str(b.item, 120);
  if (!item) throw bad('Saamaan ka naam likho');
  const gross = toMg(b.gross),
    less = toMg(b.less),
    pcs = Math.max(1, Number(b.pcs) || 1);
  if (!(gross > 0) || less < 0 || less >= gross) throw bad('Weight galat hai');
  if (huid && (await Stock.exists({ huid, ...(id ? { _id: { $ne: id } } : {}) }))) throw bad('Ye HUID pehle se stock register mein hai');
  return { huid, metal: b.metal, purity: b.purity, item, pcs, gross_mg: gross, less_mg: less, net_mg: gross - less, note: str(b.note) };
}

export async function addStock(user, b) {
  const x = await checkStock(b);
  const s = await Stock.create({ ...x, user_id: user.id });
  await move(null, [s._id], 'add', user);
  await audit(user, 'stock_add', 'stock', s._id, { huid: x.huid, item: x.item, gross: x.gross_mg });
  return { id: String(s._id) };
}
export async function editStock(user, id, b) {
  const reason = str(b.reason);
  if (!reason) throw bad('Badlav ka kaaran likho');
  const x = await checkStock(b, id);
  const before = await Stock.findOneAndUpdate({ _id: id, status: { $in: ['in', 'approval'] } }, x).lean();
  if (!before) throw bad('Sirf dukaan mein rakha ya approval wala saamaan badal sakte hain');
  await move(null, [id], 'edit', user, '', `${reason}: ${x.item} ${(before.gross_mg / 1000).toFixed(3)} → ${(x.gross_mg / 1000).toFixed(3)} g`);
  await audit(user, 'stock_edit', 'stock', id, { reason, before: Object.fromEntries(Object.keys(x).map(k => [k, before[k]])), after: x });
}
export async function deleteStock(user, id) {
  const it = await Stock.findById(id).lean();
  if (!it) throw notFoundErr('Saamaan');
  if (it.status === 'sold') throw bad('Ye saamaan bill par bik chuka hai. Pehle bill badlo ya delete karo.');
  await Stock.deleteOne({ _id: it._id, status: { $ne: 'sold' } });
  await move(null, [it._id], 'delete', user, '', it.item);
  await audit(user, 'stock_delete', 'stock', it._id, it);
}
export async function stockOut(user, id, b) {
  const note = str(b.note);
  if (!note) throw bad('Kyun nikala, likho (galaya, karigar ko diya…)');
  const it = await Stock.findOne({ _id: id, status: 'in' });
  if (!it) throw bad('Ye saamaan stock mein nahi hai');
  it.status = 'out';
  it.note = `${it.note} | Bahar: ${note}`.slice(0, 250);
  await it.save();
  await move(null, [it._id], 'out', user, '', note);
  await audit(user, 'stock_out', 'stock', id, { note });
}
export async function approval(user, id, b) {
  const name = str(b.name, 120),
    mobile = str(b.mobile, 10);
  if (!name || !MOBILE.test(mobile)) throw bad('Approval par dene ke liye naam aur 10 ank ka mobile zaroori hai');
  const u = await Stock.updateOne({ _id: id, status: 'in' }, { status: 'approval', approval_name: name, approval_mobile: mobile, approval_date: todayIST() });
  if (!u.matchedCount) throw bad('Ye saamaan dukaan mein nahi hai');
  await move(null, [id], 'approval', user, '', `${name} ${mobile}`);
  await audit(user, 'stock_approval', 'stock', id, { name, mobile });
}
export async function approvalBack(user, id) {
  const u = await Stock.updateOne({ _id: id, status: 'approval' }, { status: 'in', approval_name: '', approval_mobile: '', approval_date: null });
  if (!u.matchedCount) throw bad('Ye saamaan approval par nahi hai');
  await move(null, [id], 'approval_back', user);
  await audit(user, 'stock_approval_back', 'stock', id, {});
}
// Labels: the QR holds the HUID, so a scanner (or the phone camera) types it straight into the bill's HUID box.
export async function labels(ids) {
  const list = String(ids || '')
    .split(',')
    .filter(Boolean)
    .slice(0, 200);
  if (!list.length) throw bad('Kaunse saamaan ka label, chuno');
  const rows = await Stock.find({ _id: { $in: list } }, 'huid metal purity item pcs gross_mg less_mg net_mg')
    .sort({ _id: 1 })
    .lean();
  for (const x of rows) {
    x.id = String(x._id);
    x.qr = x.huid ? await QRCode.toDataURL(x.huid, { margin: 0, width: 120 }) : null;
  }
  return { rows, shop: (await getSettings()).shop.name };
}
// History of one piece (or all pieces between dates).
export async function movements({ stock_id, from, to }) {
  const f = {};
  if (stock_id) f.stock_id = stock_id;
  if (from || to) f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const rows = await StockMovement.find(f)
    .sort({ _id: -1 })
    .limit(2000)
    .populate('stock_id', 'item huid metal purity net_mg')
    .populate('user_id', 'name')
    .lean();
  return rows.map(r => ({ ...r, id: String(r._id) }));
}
