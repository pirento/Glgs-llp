import { Rate, RateHistory } from '../models/index.js';
import { toPaise, GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { bad, notFoundErr, str } from '../utils/http.js';
import { audit } from './auditService.js';

// Today's rate board as { gold: { '22K': paise }, silver: { '925': paise } }.
export async function rateMap(session) {
  const m = { gold: {}, silver: {} };
  for (const r of await Rate.find()
    .session(session || null)
    .lean())
    m[r.metal][r.purity] = r.paise_per_g;
  return m;
}
export const listRates = async () => ({ rates: await Rate.find().sort({ metal: 1, purity: 1 }).lean(), gold: GOLD_PURITIES, silver: SILVER_PURITIES });

// body: { gold: {"22K": "10000"}, silver: {"925": "120"}, silver_unit: 'g'|'kg', source, note, reason } rupees per gram
export async function saveRates(user, body) {
  const source = str(body.source, 60),
    note = str(body.note),
    reason = str(body.reason);
  const changed = [];
  for (const metal of ['gold', 'silver'])
    for (const [purity, v] of Object.entries(body[metal] || {})) {
      if (v === '' || v == null) continue;
      if (!(metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(purity)) throw bad(`Purity galat: ${purity}`);
      let paise = toPaise(v);
      if (metal === 'silver' && body.silver_unit === 'kg') paise = Math.round(paise / 1000);
      if (paise <= 0) throw bad(`${metal} ${purity}: rate galat`);
      const prev = await Rate.findOne({ metal, purity }).lean();
      // a jump of more than 10% from the last rate needs a reason (typing mistake check)
      if (prev && Math.abs(paise - prev.paise_per_g) * 10 > prev.paise_per_g && !reason)
        throw bad(`${metal} ${purity}: rate 10% se zyada badla hai. Sahi hai to kaaran likho.`, 400, 'reason_required');
      await Rate.updateOne({ metal, purity }, { paise_per_g: paise, source, note, user_id: user.id }, { upsert: true });
      await RateHistory.create({ metal, purity, paise_per_g: paise, previous: prev?.paise_per_g || 0, source, note, reason, user_id: user.id });
      changed.push({ metal, purity, paise, previous: prev?.paise_per_g || 0 });
    }
  if (!changed.length) throw bad('Koi rate nahi bhara');
  await audit(user, 'rate_update', 'rates', '', { changed, source, note, reason });
  return changed;
}

export async function rateHistory({ metal, purity, from, to, limit = 500 }) {
  const f = {};
  if (metal) f.metal = metal;
  if (purity) f.purity = purity;
  if (from || to) f.created_at = { ...(from ? { $gte: new Date(from + 'T00:00:00+05:30') } : {}), ...(to ? { $lte: new Date(to + 'T23:59:59+05:30') } : {}) };
  return RateHistory.find(f)
    .sort({ created_at: -1 })
    .limit(Math.min(Number(limit) || 500, 2000))
    .populate('user_id', 'name')
    .lean();
}

// Owner: remove a wrong rate entry. If it is the latest one for that metal/purity, the board goes back to the rate before it.
export async function deleteRateHistory(user, id) {
  const h = await RateHistory.findById(id).lean();
  if (!h) throw notFoundErr('Rate entry');
  const latest = await RateHistory.findOne({ metal: h.metal, purity: h.purity }).sort({ created_at: -1, _id: -1 }).lean();
  const isLatest = String(latest._id) === String(h._id);
  await RateHistory.deleteOne({ _id: h._id });
  if (isLatest) {
    const before = await RateHistory.findOne({ metal: h.metal, purity: h.purity }).sort({ created_at: -1, _id: -1 }).lean();
    const back = before?.paise_per_g || h.previous;
    if (back) await Rate.updateOne({ metal: h.metal, purity: h.purity }, { paise_per_g: back, user_id: user.id }, { upsert: true });
    else await Rate.deleteOne({ metal: h.metal, purity: h.purity });
  }
  await audit(user, 'rate_history_delete', 'rates', `${h.metal} ${h.purity}`, { deleted: h, board_reverted: isLatest });
  return { reverted: isLatest };
}
