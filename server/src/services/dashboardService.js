// Dashboard ("galla" view) for a day or a range (default today): the cash drawer of the last day, every payment,
// sale, money by mode, gold sold / bought / in stock, udhaar baaki (top 5 grahak), open quotations, the latest
// bills, the rate board and the shop alerts.
import { Invoice, Payment, Purchase, Rate, Stock, KarigarTxn, DayClose } from '../models/index.js';
import { toPaise } from '../utils/calc.js';
import { DATE, bad } from '../utils/http.js';
import { audit } from './auditService.js';
import { todayIST, addDays } from '../utils/dates.js';
import { getSettings } from './settingsService.js';
import { udhaarList } from './khataService.js';
import { backupStatus } from './backupService.js';
import { listKarigars } from './karigarService.js';

export async function dashboard(query, user) {
  const t = todayIST();
  let from = DATE.test(query.from) ? query.from : t,
    to = DATE.test(query.to) ? query.to : t;
  if (from > to) [from, to] = [to, from];
  const settings = await getSettings();
  const range = { $gte: from, $lte: to };
  const [s] = await Invoice.aggregate([
    { $match: { kind: 'invoice', status: 'active', date: range } },
    { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$total' }, udhaar: { $sum: '$udhaar' } } },
  ]);
  const modes = (
    await Payment.aggregate([
      { $match: { date: range, cancelled: false } },
      { $group: { _id: { mode: '$mode', direction: '$direction' }, amt: { $sum: '$amount' } } },
    ])
  ).map(m => ({
    mode: m._id.mode,
    direction: m._id.direction,
    amt: m.amt,
  }));
  const old = { n: 0, total: 0, gold_mg: 0, silver_mg: 0 };
  const addOld = l => (old[l.metal_type === 'silver' ? 'silver_mg' : 'gold_mg'] += l.fine_mg);
  for (const p of await Purchase.find({ date: range, status: 'active' }, 'total data.lines').lean()) {
    old.n++;
    old.total += p.total;
    p.data.lines.forEach(addOld);
  }
  const sold = { gold_mg: 0, silver_mg: 0 };
  for (const b of await Invoice.find({ kind: 'invoice', status: 'active', date: range }, 'old_value data.calc.lines data.calc.oldLines').lean()) {
    b.data.calc.lines.forEach(l => (sold[l.metal_type === 'silver' ? 'silver_mg' : 'gold_mg'] += l.net_mg));
    if (!(b.old_value > 0)) continue;
    old.total += b.old_value;
    b.data.calc.oldLines.forEach(addOld);
  }
  const stock = { gold_mg: 0, silver_mg: 0 };
  for (const x of await Stock.aggregate([{ $match: { status: 'in' } }, { $group: { _id: '$metal', mg: { $sum: '$net_mg' } } }]))
    stock[x._id === 'silver' ? 'silver_mg' : 'gold_mg'] = x.mg;
  const entries = (
    await Payment.find({ date: range, cancelled: false }, 'date number source direction mode amount note party_id invoice_id purchase_id created_at')
      .sort({ _id: -1 })
      .limit(100)
      .populate('party_id', 'name')
      .populate('invoice_id', 'number')
      .populate('purchase_id', 'number')
      .lean()
  ).map(p => ({
    id: String(p._id),
    date: p.date,
    at: p.created_at,
    source: p.source,
    ref: p.invoice_id?.number || p.purchase_id?.number || p.number,
    link: p.invoice_id ? `/bills/${p.invoice_id._id}` : p.purchase_id ? `/purchases/${p.purchase_id._id}` : null,
    name: p.party_id?.name || '',
    note: p.note,
    mode: p.mode,
    direction: p.direction,
    amount: p.amount,
  }));
  const ud = (await udhaarList()).filter(u => u.balance > 0);
  // Alerts: pieces out on approval over 7 days; karigars holding the shop's metal with no entry for 30 days.
  const approvalOld = await Stock.countDocuments({ status: 'approval', approval_date: { $lt: addDays(t, -7) } });
  const last = new Map(
    (await KarigarTxn.aggregate([{ $match: { cancelled: false } }, { $group: { _id: '$karigar_id', d: { $max: '$date' } } }])).map(x => [String(x._id), x.d]),
  );
  const kHold = (await listKarigars()).filter(k => (k.gold_mg > 0 || k.silver_mg > 0) && (last.get(k.id) || '') < addDays(t, -30));
  const karigar = {
    n: kHold.length,
    gold_mg: kHold.reduce((x, k) => x + Math.max(k.gold_mg, 0), 0),
    silver_mg: kHold.reduce((x, k) => x + Math.max(k.silver_mg, 0), 0),
  };
  const quotes = await Invoice.find({ kind: 'quotation', status: 'active', quote_status: 'open' }, 'date valid_days').lean();
  return {
    from,
    to,
    sale: { n: s?.n || 0, total: s?.total || 0, udhaar: s?.udhaar || 0 },
    modes,
    old,
    sold,
    stock,
    entries,
    galla: await gallaOf(to),
    udhaarTotal: ud.reduce((x, u) => x + u.balance, 0),
    overdue: ud.filter(u => u.overdue).length,
    topUdhaar: ud.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance).slice(0, 5),
    openQuotes: quotes.filter(q => addDays(q.date, q.valid_days || 0) >= t).length,
    recent: (await Invoice.find({}, 'kind number date customer_name total status').sort({ _id: -1 }).limit(6).lean()).map(r => ({ ...r, id: String(r._id) })),
    rates: await Rate.find().sort({ metal: 1, purity: 1 }).lean(),
    backup: user.role === 'owner' ? await backupStatus() : null,
    maintenance: settings.system.maintenance,
    approvalOld,
    karigar,
  };
}

// Galla (cash drawer) of one day: the last "din band" count, plus the cash of the days after it that nobody
// closed, is the morning cash; the day's cash in and out move it. opening is null until the first close.
export async function gallaOf(date) {
  const prev = await DayClose.findOne({ date: { $lt: date } })
    .sort({ date: -1 })
    .lean();
  const net = async match =>
    (
      await Payment.aggregate([
        { $match: { ...match, mode: 'cash', cancelled: false } },
        {
          $group: {
            _id: null,
            in: { $sum: { $cond: [{ $eq: ['$direction', 'in'] }, '$amount', 0] } },
            out: { $sum: { $cond: [{ $eq: ['$direction', 'out'] }, '$amount', 0] } },
          },
        },
      ])
    )[0] || { in: 0, out: 0 };
  const day = await net({ date });
  let opening = null;
  if (prev) {
    const gap = await net({ date: { $gt: prev.date, $lt: date } });
    opening = prev.counted + gap.in - gap.out;
  }
  const close = await DayClose.findOne({ date }).lean();
  return {
    date,
    opening,
    openFrom: prev?.date || null,
    in: day.in,
    out: day.out,
    expected: (opening || 0) + day.in - day.out,
    close: close && { counted: close.counted, expected: close.expected, at: close.updated_at },
  };
}

// Save the counted cash for a day (today or an earlier day). Counting again replaces the old count.
export async function closeDay(body, user, ip) {
  const t = todayIST();
  const date = DATE.test(body.date || '') ? body.date : t;
  if (date > t) throw bad('Aage ki tareekh ka din band nahi ho sakta');
  if (!/^\d+(\.\d{1,2})?$/.test(String(body.counted ?? '').trim())) throw bad('Gina hua cash sahi likho');
  const counted = toPaise(body.counted);
  const { expected } = await gallaOf(date);
  await DayClose.findOneAndUpdate({ date }, { counted, expected, user_id: user.id }, { upsert: true });
  await audit(user, 'din_band', 'galla', date, { counted, expected, farak: counted - expected }, null, ip);
  return gallaOf(date);
}
