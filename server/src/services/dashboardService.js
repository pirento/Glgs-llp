// Dashboard for any date range (default today): sale, money by mode, old gold, plus today's udhaar / girvi / advance
// position, a daily sale chart, open quotations, the rate board and the latest bills. Every card links to its report.
import { Invoice, Payment, Purchase, Girvi, Advance, Rate, Stock, KarigarTxn } from '../models/index.js';
import { girviInterest } from '../utils/calc.js';
import { DATE } from '../utils/http.js';
import { todayIST, addDays, daysBetween } from '../utils/dates.js';
import { getSettings } from './settingsService.js';
import { udhaarList } from './khataService.js';
import { advanceState } from './advanceService.js';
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
  for (const b of await Invoice.find({ kind: 'invoice', status: 'active', date: range, old_value: { $gt: 0 } }, 'old_value data.calc.oldLines').lean()) {
    old.total += b.old_value;
    b.data.calc.oldLines.forEach(addOld);
  }
  const ud = (await udhaarList()).filter(u => u.balance > 0);
  const gs = settings.girvi,
    girvi = { n: 0, principal: 0, interest: 0, old: 0 };
  for (const g of await Girvi.find({ status: 'chalu' }).lean()) {
    const i = girviInterest({ principal: g.principal, rateBp: g.rate_bp, from: g.date, to: t, method: gs.method, minMonths: gs.min_months, paid: g.paid });
    girvi.n++;
    girvi.principal += g.principal;
    girvi.interest += i.due - g.principal;
    if (i.months > Number(gs.overdue_months || 12)) girvi.old++;
  }
  const advance = { n: 0, parties: 0, left: 0, gold_mg: 0, silver_mg: 0, expired: 0 },
    who = new Set();
  for (const { _id } of await Advance.find({ refund_date: null }, '_id').lean()) {
    const a = await advanceState(_id);
    if (a.status !== 'chalu') continue;
    advance.n++;
    who.add(String(a.party_id));
    advance.left += a.left;
    if (a.metal) advance[a.metal === 'silver' ? 'silver_mg' : 'gold_mg'] += a.left_mg;
    if (a.left_mg && a.valid_till && a.valid_till < t) advance.expired++;
  }
  advance.parties = who.size;
  // Chart: each day of the range (a single day shows the 7 days up to it), at most 62 days.
  const chartFrom = from === to ? addDays(to, -6) : daysBetween(from, to) > 61 ? addDays(to, -61) : from;
  const chart = await Invoice.aggregate([
    { $match: { kind: 'invoice', status: 'active', date: { $gte: chartFrom, $lte: to } } },
    { $group: { _id: '$date', n: { $sum: 1 }, total: { $sum: '$total' } } },
    { $sort: { _id: 1 } },
  ]);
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
    girvi,
    advance,
    udhaarTotal: ud.reduce((x, u) => x + u.balance, 0),
    overdue: ud.filter(u => u.overdue).length,
    todo: ud.filter(u => ['remind', 'promise_today', 'promise_broken'].includes(u.next)).length,
    topUdhaar: ud.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance).slice(0, 5),
    chart: chart.map(c => ({ date: c._id, n: c.n, total: c.total })),
    openQuotes: quotes.filter(q => addDays(q.date, q.valid_days || 0) >= t).length,
    rates: await Rate.find().sort({ metal: 1, purity: 1 }).lean(),
    recent: (await Invoice.find({}, 'kind number date customer_name total status').sort({ _id: -1 }).limit(6).lean()).map(r => ({ ...r, id: String(r._id) })),
    backup: user.role === 'owner' ? await backupStatus() : null,
    maintenance: settings.system.maintenance,
    approvalOld,
    karigar,
  };
}
