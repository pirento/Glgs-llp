// Girvi (pledge): interest, jama, chhudana (release), neelam (auction). New girvi only when the owner
// turns it on (Settings > Girvi > allow_new) because it needs a money-lending licence.
import { Girvi, GirviPayment, Payment, Party } from '../models/index.js';
import { girviInterest, toPaise, toMg, toBp, fyLabel } from '../utils/calc.js';
import { bad, notFoundErr, MODES_IN, MOBILE, like, str } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { getSettings } from './settingsService.js';
import { nextNumber } from './counterService.js';
import { audit } from './auditService.js';
import { upsertParty } from './partyService.js';

export function girviCalc(g, settings, to = todayIST()) {
  const gs = settings.girvi;
  const end = g.status === 'chalu' ? to : g.released_on || to;
  const i = girviInterest({ principal: g.principal, rateBp: g.rate_bp, from: g.date, to: end, method: gs.method, minMonths: gs.min_months, paid: g.paid });
  return { ...g, id: String(g._id), ...i, old: g.status === 'chalu' && i.months > Number(gs.overdue_months || 12) };
}

export async function listGirvi({ q, status }) {
  const settings = await getSettings(),
    re = like(q);
  const f = {};
  if (['chalu', 'chhuda', 'neelam'].includes(status)) f.status = status;
  if (re) f.$or = ['old_no', 'name', 'mobile', 'item'].map(k => ({ [k]: re }));
  const rows = await Girvi.find(f).sort({ status: 1, date: 1 }).limit(1000).lean();
  // gaon comes from the grahak's party (girvi itself keeps only the pata)
  const vil = new Map(
    (await Party.find({ _id: { $in: rows.map(g => g.party_id).filter(Boolean) } }, 'village').lean()).map(p => [String(p._id), p.village || '']),
  );
  return rows.map(g => ({ ...girviCalc(g, settings), village: vil.get(String(g.party_id)) || '' }));
}

export async function getGirvi(id) {
  const g = await Girvi.findById(id).lean();
  if (!g) throw notFoundErr('Girvi');
  const settings = await getSettings();
  const payments = await GirviPayment.find({ girvi_id: g._id }).sort({ _id: 1 }).populate('user_id', 'name').lean();
  return { girvi: girviCalc(g, settings), payments: payments.map(p => ({ ...p, id: String(p._id), user: p.user_id?.name || '' })), settings };
}

// Money taken on a girvi also goes into payments, so the day book / cash book show it.
async function girviMoney(session, g, user, kind, mode, amount, note) {
  let paymentId = null;
  if (kind !== 'maafi' && amount > 0) {
    if (!MODES_IN.includes(mode)) throw bad('Mode galat hai');
    const [p] = await Payment.create(
      [
        {
          number: g.old_no,
          date: todayIST(),
          party_id: g.party_id,
          source: 'girvi',
          direction: 'in',
          mode,
          amount,
          note: `Girvi ${g.old_no} ${kind}${note ? ' · ' + note : ''}`,
          user_id: user.id,
        },
      ],
      { session },
    );
    paymentId = p._id;
  }
  await GirviPayment.create(
    [{ girvi_id: g._id, date: todayIST(), kind, mode: kind === 'maafi' ? '' : mode, amount, note, payment_id: paymentId, user_id: user.id }],
    { session },
  );
  await Girvi.updateOne({ _id: g._id }, { $inc: { paid: amount } }, { session });
}

export async function girviJama(user, id, b) {
  const amount = toPaise(b.amount),
    note = str(b.note, 200);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  const settings = await getSettings();
  await withTx(async session => {
    const g = await Girvi.findById(id).session(session).lean();
    if (!g || g.status !== 'chalu') throw bad('Girvi chalu nahi hai');
    if (amount >= girviCalc(g, settings).due) throw bad('Itne mein poori girvi chhoot jaati hai. "Chhudao" se karo.');
    await girviMoney(session, g, user, 'jama', b.mode, amount, note);
    await audit(user, 'girvi_jama', 'girvi', g.old_no, { amount, mode: b.mode }, session);
  });
}

// Release: received + owner's waiver must equal the full due today.
export async function girviRelease(user, id, b) {
  const amount = toPaise(b.amount),
    waive = toPaise(b.waive),
    note = str(b.note, 200);
  if (amount < 0 || waive < 0) throw bad('Amount galat hai');
  if (waive && user.role !== 'owner') throw bad('Byaaj maafi sirf owner de sakta hai', 403);
  const settings = await getSettings();
  await withTx(async session => {
    const g = await Girvi.findById(id).session(session).lean();
    if (!g || g.status !== 'chalu') throw bad('Girvi chalu nahi hai');
    const { due } = girviCalc(g, settings);
    if (amount + waive !== due) throw bad(`Aaj kul ₹${(due / 100).toFixed(2)} banta hai. Mila + maafi = itna hona chahiye.`);
    if (amount) await girviMoney(session, g, user, 'chhudana', b.mode, amount, note);
    if (waive) await girviMoney(session, g, user, 'maafi', '', waive, note || 'Byaaj maafi');
    await Girvi.updateOne({ _id: g._id }, { status: 'chhuda', released_on: todayIST() }, { session });
    await audit(user, 'girvi_chhuda', 'girvi', g.old_no, { amount, waive, due }, session);
  });
}

export async function girviNeelam(user, id, b) {
  const note = str(b.note);
  if (!note) throw bad('Neelami ka note likho (kab, kisko, kitne mein)');
  const g = await Girvi.findOne({ _id: id, status: 'chalu' });
  if (!g) throw bad('Girvi chalu nahi hai');
  g.status = 'neelam';
  g.released_on = todayIST();
  g.note = `${g.note} | Neelam: ${note}`.slice(0, 250);
  await g.save();
  await audit(user, 'girvi_neelam', 'girvi', id, { note });
}

// New girvi (only with allow_new): the money given to the customer is a payment out.
export async function createGirvi(user, b) {
  const settings = await getSettings();
  if (!settings.girvi.allow_new) throw bad('Nayi girvi band hai (money-lending licence). Owner Settings > Girvi se chalu kar sakta hai.', 403);
  const name = str(b.name, 120),
    mobile = str(b.mobile, 15);
  if (!name || !MOBILE.test(mobile)) throw bad('Naam aur 10 ank ka mobile zaroori hai');
  const item = str(b.item, 250),
    metal = str(b.metal, 30);
  if (!item || !metal) throw bad('Saamaan aur metal likho');
  const gross = toMg(b.gross),
    net = toMg(b.net || b.gross),
    principal = toPaise(b.principal),
    rate = toBp(b.rate);
  if (!(gross > 0) || !(net > 0) || net > gross) throw bad('Weight galat hai');
  if (!(principal > 0)) throw bad('Kitna paisa diya, likho');
  if (!(rate >= 0) || rate > 1000) throw bad('Byaaj dar (% mahina) galat hai');
  if (!MODES_IN.includes(b.mode)) throw bad('Mode galat hai');
  return withTx(async session => {
    const partyId = await upsertParty({ name, mobile, address: b.address, village: b.village }, session);
    const date = todayIST();
    const no = await nextNumber(`GV/${fyLabel(date)}`, { session });
    const [g] = await Girvi.create(
      [
        {
          old_no: no,
          party_id: partyId,
          name,
          mobile,
          address: str(b.address),
          date,
          item,
          metal,
          gross_mg: gross,
          net_mg: net,
          principal,
          rate_bp: rate,
          status: 'chalu',
          note: str(b.note),
          user_id: user.id,
        },
      ],
      { session },
    );
    await Payment.create(
      [{ number: no, date, party_id: partyId, source: 'girvi', direction: 'out', mode: b.mode, amount: principal, note: `Girvi ${no} diya`, user_id: user.id }],
      { session },
    );
    await audit(user, 'girvi_create', 'girvi', no, { principal, rate }, session);
    return { id: String(g._id), number: no };
  });
}
