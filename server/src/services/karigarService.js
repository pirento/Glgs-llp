// Karigar (goldsmith) khata: metal given and taken back by fine weight, labour owed in paise.
import { Karigar, KarigarTxn, Payment } from '../models/index.js';
import { karigarBalance, toPaise, toMg, toBp } from '../utils/calc.js';
import { bad, notFoundErr, MODES_IN, MOBILE, str } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { audit } from './auditService.js';

export async function listKarigars() {
  const ks = await Karigar.find().sort({ active: -1, name: 1 }).lean();
  const txns = await KarigarTxn.find({ cancelled: false }, 'karigar_id kind metal fine_mg wastage_mg labour amount cancelled').lean();
  const by = new Map();
  for (const t of txns) (by.get(String(t.karigar_id)) || by.set(String(t.karigar_id), []).get(String(t.karigar_id))).push(t);
  return ks.map(k => ({ ...k, id: String(k._id), ...karigarBalance(by.get(String(k._id)) || []) }));
}
export async function createKarigar(user, b) {
  const name = str(b.name, 120),
    mobile = str(b.mobile, 10);
  if (!name) throw bad('Karigar ka naam likho');
  if (mobile && !MOBILE.test(mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  const k = await Karigar.create({ name, mobile, note: str(b.note) });
  await audit(user, 'karigar_create', 'karigar', k._id, { name, mobile });
  return { id: String(k._id) };
}
export async function updateKarigar(user, id, b) {
  const k = await Karigar.findById(id);
  if (!k) throw notFoundErr('Karigar');
  if (b.name !== undefined) k.name = str(b.name, 120) || k.name;
  if (b.mobile !== undefined) {
    if (b.mobile && !MOBILE.test(b.mobile)) throw bad('Mobile 10 ank ka hona chahiye');
    k.mobile = str(b.mobile, 10);
  }
  if (b.note !== undefined) k.note = str(b.note);
  if (b.active !== undefined) k.active = !!b.active;
  await k.save();
  await audit(user, 'karigar_edit', 'karigar', k._id, b);
  return k;
}
export async function getKarigar(id) {
  const k = await Karigar.findById(id).lean();
  if (!k) throw notFoundErr('Karigar');
  const txns = await KarigarTxn.find({ karigar_id: k._id }).sort({ date: 1, _id: 1 }).populate('user_id', 'name').lean();
  return {
    karigar: { ...k, id: String(k._id) },
    txns: txns.map(t => ({ ...t, id: String(t._id), staff: t.user_id?.name || '' })),
    balance: karigarBalance(txns),
  };
}
// issue: metal diya · receive: gehna/metal wapas (+ wastage chhoot, + majdoori) · pay: majdoori ka paisa diya
export async function addTxn(user, id, b) {
  const kind = b.kind;
  if (!['issue', 'receive', 'pay'].includes(kind)) throw bad('Entry ka type galat hai');
  const k = await Karigar.findById(id).lean();
  if (!k) throw notFoundErr('Karigar');
  const row = { metal: null, item: str(b.item, 120), gross_mg: 0, purity_bp: 0, fine_mg: 0, wastage_mg: 0, labour: 0, amount: 0, mode: '' };
  if (kind === 'pay') {
    row.amount = toPaise(b.amount);
    row.mode = b.mode;
    if (!(row.amount > 0)) throw bad('Kitna paisa diya, likho');
    if (!MODES_IN.includes(row.mode)) throw bad('Mode galat hai');
  } else {
    if (!['gold', 'silver'].includes(b.metal)) throw bad('Metal galat hai');
    row.metal = b.metal;
    row.gross_mg = toMg(b.gross);
    row.purity_bp = toBp(b.purity);
    if (!(row.gross_mg > 0)) throw bad('Weight likho');
    if (!(row.purity_bp > 0 && row.purity_bp <= 10000)) throw bad('Purity % likho (jaise 99.5, 91.6)');
    row.fine_mg = Math.round((row.gross_mg * row.purity_bp) / 10000);
    if (kind === 'receive') {
      row.wastage_mg = toMg(b.wastage);
      row.labour = toPaise(b.labour);
      if (row.wastage_mg < 0 || row.labour < 0) throw bad('Wastage / majdoori minus nahi ho sakti');
    }
  }
  const date = todayIST(),
    note = str(b.note);
  return withTx(async session => {
    let paymentId = null;
    if (kind === 'pay')
      paymentId = (
        await Payment.create(
          [{ date, source: 'karigar', direction: 'out', mode: row.mode, amount: row.amount, note: `Karigar ${k.name}: majdoori`, user_id: user.id }],
          { session },
        )
      )[0]._id;
    const [t] = await KarigarTxn.create([{ karigar_id: k._id, date, kind, ...row, payment_id: paymentId, note, user_id: user.id }], { session });
    await audit(user, 'karigar_' + kind, 'karigar', k._id, { ...row, note }, session);
    return { id: String(t._id) };
  });
}
export async function cancelTxn(user, id, b) {
  const reason = str(b.reason);
  if (!reason) throw bad('Galat entry hatane ka kaaran likho');
  await withTx(async session => {
    const t = await KarigarTxn.findById(id).session(session);
    if (!t || t.cancelled) throw bad('Ye entry hat nahi sakti');
    t.cancelled = true;
    t.note = `${t.note} | Hataya: ${reason}`.slice(0, 250);
    await t.save({ session });
    if (t.payment_id) await Payment.updateOne({ _id: t.payment_id }, { cancelled: true }, { session });
    await audit(user, 'karigar_txn_cancel', 'karigar', t.karigar_id, { txn: t._id, reason }, session);
  });
}
