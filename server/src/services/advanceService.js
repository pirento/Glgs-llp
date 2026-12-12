// Advance (jama) and rate fix. The money is a payment + a khata credit (so the party balance is right);
// bills use it through AdvanceUse. Same rules as before; numbers AD/26-27/0001.
import mongoose from 'mongoose';
import { Advance, AdvanceUse, Payment, LedgerEntry, Party } from '../models/index.js';
import { toPaise, toMg, fyLabel, GOLD_PURITIES, SILVER_PURITIES } from '../utils/calc.js';
import { bad, notFoundErr, MODES_IN, DATE, str, like } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { audit } from './auditService.js';
import { getSettings } from './settingsService.js';
import { rateMap } from './rateService.js';
import { nextNumber } from './counterService.js';

const oid = id => new mongoose.Types.ObjectId(String(id));

// One advance with what is used (in active bills) and what is left: money and rate-fixed grams.
// exceptInvoice: leave out that bill's own use (a bill being edited). lock: inside a transaction, so two bills cannot use the same money.
export async function advanceState(id, session, { exceptInvoice, lock = false } = {}) {
  if (lock) await Advance.updateOne({ _id: id }, { $inc: { lock_v: 1 } }, { session });
  const a = await Advance.findById(id)
    .session(session || null)
    .lean();
  if (!a) return null;
  const p = await Party.findById(a.party_id, 'name mobile')
    .session(session || null)
    .lean();
  const match = { advance_id: a._id, cancelled: false, ...(exceptInvoice ? { invoice_id: { $ne: oid(exceptInvoice) } } : {}) };
  const [u] = await AdvanceUse.aggregate([{ $match: match }, { $group: { _id: null, amt: { $sum: '$amount' }, mg: { $sum: '$fixed_mg' } } }]).session(
    session || null,
  );
  const used = u?.amt || 0,
    used_mg = u?.mg || 0;
  const left = a.amount - used - a.refunded;
  const left_mg = a.rate && !a.refund_date ? Math.max(0, a.weight_mg - used_mg) : 0;
  return {
    ...a,
    id: String(a._id),
    name: p?.name,
    mobile: p?.mobile,
    used,
    used_mg,
    left,
    left_mg,
    status: a.refund_date ? 'wapas' : left > 0 || left_mg > 0 ? 'chalu' : 'poora',
  };
}

async function checkAdvance(b, user) {
  const amount = toPaise(b.amount);
  if (!(amount > 0)) throw bad('Advance ki rakam sahi bharo');
  if (!MODES_IN.includes(b.mode)) throw bad('Mode galat hai');
  const out = { amount, mode: b.mode, metal: null, purity: null, rate: null, weight_mg: 0, valid_till: b.valid_till || null, note: str(b.note) };
  if (out.valid_till && !DATE.test(out.valid_till)) throw bad('Kab tak ki tareekh galat hai');
  if (b.fix) {
    if (!['gold', 'silver'].includes(b.metal)) throw bad('Rate fix: metal chuno');
    if (!(b.metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(b.purity)) throw bad('Rate fix: purity chuno');
    const board = (await rateMap())[b.metal]?.[b.purity];
    const rate = user.role === 'owner' && b.rate ? toPaise(b.rate) : board; // only the owner may fix a rate other than the board
    if (!(rate > 0)) throw bad(`${b.metal} ${b.purity} ka aaj ka rate board par nahi hai`);
    const mg = b.weight ? toMg(b.weight) : Math.floor((amount * 1000) / rate);
    if (!(mg > 0)) throw bad('Rate fix: kitne gram ka rate fix hai, bharo');
    Object.assign(out, { metal: b.metal, purity: b.purity, rate, weight_mg: mg });
  }
  return out;
}
const ledgerNote = d => `${d.mode}${d.rate ? ` · rate fix ${d.purity} ₹${(d.rate / 100).toFixed(2)}/g` : ''}${d.note ? ' · ' + d.note : ''}`;

export async function listAdvances({ q, status = 'chalu', mobile, except }) {
  const re = like(q);
  let partyIds = null;
  if (re || mobile) partyIds = (await Party.find(mobile ? { mobile } : { $or: [{ name: re }, { mobile: re }] }, '_id').lean()).map(p => p._id);
  const f = partyIds ? (re && !mobile ? { $or: [{ number: re }, { party_id: { $in: partyIds } }] } : { party_id: { $in: partyIds } }) : {};
  const out = [];
  for (const { _id } of await Advance.find(f, '_id').sort({ _id: -1 }).limit(500).lean()) {
    const a = await advanceState(_id, null, { exceptInvoice: except });
    if (status === 'sab' || a.status === status) out.push(a);
  }
  return out;
}

export async function getAdvance(id) {
  const a = await advanceState(id);
  if (!a) throw notFoundErr('Advance');
  a.uses = await AdvanceUse.find({ advance_id: a._id }).sort({ _id: 1 }).populate('invoice_id', 'number status').lean();
  a.party = await Party.findById(a.party_id).lean();
  return a;
}

export async function createAdvance(user, b) {
  const { upsertParty, cashToday } = await import('./partyService.js');
  const d = await checkAdvance(b, user),
    settings = await getSettings();
  return withTx(async session => {
    const partyId = await upsertParty(b.customer || {}, session);
    const date = todayIST();
    if (d.mode === 'cash' && d.amount + (await cashToday(session, partyId, null, date)) >= settings.rules.cash_limit)
      throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST). Baaki UPI/bank se lo.');
    const number = await nextNumber(`${settings.bill.advance_prefix || 'AD'}/${fyLabel(date)}`, { session });
    const [pay] = await Payment.create(
      [{ number, date, party_id: partyId, source: 'advance', direction: 'in', mode: d.mode, amount: d.amount, note: `${number} advance`, user_id: user.id }],
      { session },
    );
    const [a] = await Advance.create([{ number, date, party_id: partyId, ...d, payment_id: pay._id, user_id: user.id }], { session });
    await LedgerEntry.create(
      [{ date, party_id: partyId, ref_type: 'advance', ref_no: number, payment_id: pay._id, credit: d.amount, note: ledgerNote(d), user_id: user.id }],
      { session },
    );
    await audit(user, 'advance_create', 'advance', number, { party: partyId, ...d }, session);
    return { id: String(a._id), number };
  });
}

// Owner: money, mode and rate only while no bill has used it; note and date-limit always.
export async function updateAdvance(user, id, b) {
  return withTx(async session => {
    const a = await advanceState(id, session, { lock: true });
    if (!a) throw notFoundErr('Advance');
    if (a.refund_date) throw bad('Wapas ho chuka advance nahi badlega');
    const note = str(b.note),
      valid = b.valid_till || null;
    if (valid && !DATE.test(valid)) throw bad('Kab tak ki tareekh galat hai');
    if (a.used || a.used_mg) await Advance.updateOne({ _id: a._id }, { note, valid_till: valid, edited_at: new Date(), edited_by: user.id }, { session });
    else {
      const d = await checkAdvance(b, user);
      await Advance.updateOne({ _id: a._id }, { ...d, edited_at: new Date(), edited_by: user.id }, { session });
      await Payment.updateOne({ _id: a.payment_id }, { mode: d.mode, amount: d.amount }, { session });
      await LedgerEntry.updateOne({ ref_type: 'advance', ref_no: a.number, credit: { $gt: 0 } }, { credit: d.amount, note: ledgerNote(d) }, { session });
    }
    await audit(user, 'advance_edit', 'advance', a.number, { before: a, after: b }, session);
  });
}

export async function refundAdvance(user, id, b) {
  if (!MODES_IN.includes(b.mode)) throw bad('Mode galat hai');
  return withTx(async session => {
    const a = await advanceState(id, session, { lock: true });
    if (!a) throw notFoundErr('Advance');
    if (a.refund_date) throw bad('Ye advance pehle hi wapas ho chuka hai');
    const date = todayIST(),
      amt = Math.max(0, a.left);
    let payId = null;
    if (amt) {
      const [p] = await Payment.create(
        [
          {
            number: a.number,
            date,
            party_id: a.party_id,
            source: 'advance_refund',
            direction: 'out',
            mode: b.mode,
            amount: amt,
            note: `${a.number} advance wapas`,
            user_id: user.id,
          },
        ],
        {
          session,
        },
      );
      payId = p._id;
      await LedgerEntry.create(
        [
          {
            date,
            party_id: a.party_id,
            ref_type: 'advance',
            ref_no: a.number,
            payment_id: p._id,
            debit: amt,
            note: `Advance wapas · ${b.mode}`,
            user_id: user.id,
          },
        ],
        { session },
      );
    }
    await Advance.updateOne({ _id: a._id }, { refunded: amt, refund_mode: b.mode, refund_payment_id: payId, refund_date: date }, { session });
    await audit(user, 'advance_refund', 'advance', a.number, { amount: amt, mode: b.mode }, session);
  });
}

export async function deleteAdvance(user, id) {
  return withTx(async session => {
    const a = await advanceState(id, session, { lock: true });
    if (!a) throw notFoundErr('Advance');
    if (await AdvanceUse.exists({ advance_id: a._id }).session(session)) throw bad('Is advance ko bill mein lagaya gaya hai. Pehle us bill se advance hatao.');
    if (a.refund_date) throw bad('Wapas ho chuka advance delete nahi hoga');
    await Payment.deleteOne({ _id: a.payment_id }, { session });
    await LedgerEntry.deleteMany({ ref_type: 'advance', ref_no: a.number }, { session });
    await Advance.deleteOne({ _id: a._id }, { session });
    await audit(user, 'advance_delete', 'advance', a.number, a, session);
  });
}
