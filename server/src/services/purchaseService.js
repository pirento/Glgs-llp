// Purana gold / chandi kharid voucher (shop buys old metal). Numbers PV/26-27/0001.
import { Purchase, Payment, LedgerEntry } from '../models/index.js';
import { oldLine, toPaise, fyLabel, inWords } from '../utils/calc.js';
import { bad, notFoundErr, MOBILE, MODES_IN, like, str } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { getSettings, snapId, docSettings } from './settingsService.js';
import { rateMap } from './rateService.js';
import { nextNumber } from './counterService.js';
import { audit } from './auditService.js';
import { upsertParty } from './partyService.js';
import { prepareInput } from './billingService.js';

async function checkPurchase(body, user) {
  const settings = await getSettings(),
    rates = await rateMap();
  const seller = {
    name: str(body.name, 120),
    mobile: str(body.mobile, 15),
    address: str(body.address),
    id_last4: str(body.id_last4, 4),
    test_method: str(body.test_method, 20),
  };
  if (!seller.name || !MOBILE.test(seller.mobile)) throw bad('Bechne wale ka naam aur 10 ank ka mobile zaroori hai');
  if (seller.id_last4 && !/^\d{4}$/.test(seller.id_last4)) throw bad('ID proof ke sirf aakhri 4 ank daalo');
  const input = prepareInput({ lines: [], oldLines: body.lines || [] }, rates, settings, user);
  if (!input.oldLines.length) throw bad('Kam se kam ek line daalo');
  const lines = input.oldLines.map(oldLine);
  const total = Math.round(lines.reduce((s, l) => s + l.value, 0) / 100) * 100;
  const pays = (body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  for (const p of pays) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Payment galat hai');
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  if (paid > total) throw bad('Payment voucher se zyada hai');
  return { settings, seller, lines, total, pays, paid };
}
async function entries(session, { pv, partyId, total, pays, paid, user }) {
  if (pays.length)
    await Payment.create(
      pays.map(p => ({
        number: pv.number,
        date: pv.date,
        party_id: partyId,
        purchase_id: pv._id,
        source: 'purchase',
        direction: 'out',
        mode: p.mode,
        amount: p.amount,
        note: pv.number,
        user_id: user.id,
      })),
      { session, ordered: true },
    );
  await LedgerEntry.create(
    [
      {
        date: pv.date,
        party_id: partyId,
        ref_type: 'purchase',
        ref_no: pv.number,
        credit: total,
        debit: paid,
        note: 'Purana gold/chandi kharid',
        user_id: user.id,
      },
    ],
    { session },
  );
}
const removeEntries = async (session, pv) => {
  await Payment.deleteMany({ purchase_id: pv._id }, { session });
  await LedgerEntry.deleteMany({ ref_no: pv.number, ref_type: { $in: ['purchase', 'cancel'] }, party_id: pv.party_id }, { session });
};

export async function createPurchase(user, body) {
  const { settings, seller, lines, total, pays, paid } = await checkPurchase(body, user);
  const snap = await snapId(settings);
  return withTx(async session => {
    const partyId = await upsertParty(seller, session);
    const date = todayIST();
    const number = await nextNumber(`${settings.bill.purchase_prefix}/${fyLabel(date)}`, { session });
    const [pv] = await Purchase.create(
      [
        {
          number,
          date,
          party_id: partyId,
          name: seller.name,
          mobile: seller.mobile,
          id_last4: seller.id_last4,
          test_method: seller.test_method,
          data: { lines, payments: pays, address: seller.address, snap },
          total,
          user_id: user.id,
        },
      ],
      { session },
    );
    await entries(session, { pv, partyId, total, pays, paid, user });
    await audit(user, 'purchase_create', 'purchase', number, { total }, session);
    return { id: String(pv._id), number };
  });
}
export async function editPurchase(user, id, body) {
  const { seller, lines, total, pays, paid, settings } = await checkPurchase(body, user);
  const snap = await snapId(settings);
  await withTx(async session => {
    const pv = await Purchase.findById(id).session(session);
    if (!pv || pv.status !== 'active') throw bad('Sirf chalu voucher badal sakte hain');
    const days = Number(settings.bill.edit_days) || 0;
    if (days && (new Date(todayIST()) - new Date(pv.date)) / 864e5 > days) throw bad(`Voucher ${days} din se purana hai, ab badla nahi ja sakta`);
    await removeEntries(session, pv);
    const before = pv.toObject();
    const partyId = await upsertParty(seller, session);
    Object.assign(pv, {
      party_id: partyId,
      name: seller.name,
      mobile: seller.mobile,
      id_last4: seller.id_last4,
      test_method: seller.test_method,
      data: { lines, payments: pays, address: seller.address, ...(pv.data?.snapshot ? { snapshot: pv.data.snapshot } : { snap: pv.data?.snap || snap }) },
      total,
      edited_at: new Date(),
      edited_by: user.id,
    });
    pv.markModified('data');
    await pv.save({ session });
    await entries(session, { pv, partyId, total, pays, paid, user });
    await audit(
      user,
      'purchase_edit',
      'purchase',
      pv.number,
      { before: { total: before.total, name: before.name, data: before.data }, after: { total, name: seller.name } },
      session,
    );
  });
}
export async function deletePurchase(user, id) {
  await withTx(async session => {
    const pv = await Purchase.findById(id).session(session).lean();
    if (!pv) throw notFoundErr('Voucher');
    await removeEntries(session, pv);
    await Purchase.deleteOne({ _id: pv._id }, { session });
    await audit(user, 'purchase_delete', 'purchase', pv.number, { purchase: pv }, session);
  });
}
export async function cancelPurchase(user, id, body) {
  const reason = str(body.reason);
  if (!reason) throw bad('Cancel karne ka kaaran likho');
  await withTx(async session => {
    const pv = await Purchase.findById(id).session(session);
    if (!pv || pv.status !== 'active') throw bad('Ye voucher cancel nahi ho sakta');
    const paid = pv.data.payments.reduce((s, x) => s + x.amount, 0);
    pv.status = 'cancelled';
    await pv.save({ session });
    await Payment.updateMany({ purchase_id: pv._id }, { cancelled: true }, { session });
    if (pv.party_id)
      await LedgerEntry.create(
        [
          {
            date: todayIST(),
            party_id: pv.party_id,
            ref_type: 'cancel',
            ref_no: pv.number,
            debit: pv.total,
            credit: paid,
            note: 'Voucher cancel: ' + reason,
            user_id: user.id,
          },
        ],
        { session },
      );
    await audit(user, 'purchase_cancel', 'purchase', pv.number, { reason }, session);
  });
}
export async function listPurchases({ from, to, q, page = 1, limit = 50 }) {
  const f = {};
  if (from || to) f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const re = like(q);
  if (re) f.$or = [{ number: re }, { name: re }, { mobile: re }];
  limit = Math.min(Number(limit) || 50, 300);
  const [rows, total] = await Promise.all([
    Purchase.find(f, 'number date name mobile total status')
      .sort({ _id: -1 })
      .skip((Math.max(Number(page) || 1, 1) - 1) * limit)
      .limit(limit)
      .lean(),
    Purchase.countDocuments(f),
  ]);
  return { rows: rows.map(r => ({ ...r, id: String(r._id) })), total };
}
export async function getPurchase(id) {
  const p = await Purchase.findById(id).lean();
  if (!p) throw notFoundErr('Voucher');
  return { purchase: { ...p, id: String(p._id) }, settings: await docSettings(p.data), words: inWords(p.total) };
}
