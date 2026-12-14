// Khata: payments received / paid (one payment can be shared across several open bills), the udhaar list
// with ageing and "what to do today", and the follow-up diary (reminders, promises, notes).
import mongoose from 'mongoose';
import { Party, Payment, LedgerEntry, UdhaarFollowup, Invoice } from '../models/index.js';
import { aging, udhaarNext, toPaise, fyLabel } from '../utils/calc.js';
import { bad, notFoundErr, MODES_IN, DATE, str } from '../utils/http.js';
import { todayIST, addDays } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { getSettings } from './settingsService.js';
import { nextNumber } from './counterService.js';
import { audit } from './auditService.js';
import { openBills, cashToday, upsertParty } from './partyService.js';

const oid = id => new mongoose.Types.ObjectId(String(id));
const rs = p => `₹${(p / 100).toFixed(2)}`;

// allocations: [{ invoice_id, amount }] typed by the user, or auto: oldest open bills first.
// Where a jama goes: bills and old udhaar entries (openBills), oldest first (auto) or as chosen.
const target = x => (x.kind === 'opening' ? { opening_id: x._id } : { invoice_id: x._id });
async function allocate(session, partyId, amount, b, exceptPayment) {
  const open = await openBills(partyId, session);
  if (exceptPayment) {
    // when editing, the payment's own earlier parts count as still open
    const own = await LedgerEntry.find({ payment_id: exceptPayment, $or: [{ invoice_id: { $ne: null } }, { opening_id: { $ne: null } }] })
      .session(session)
      .lean();
    for (const o of own) {
      const bill = open.find(x => String(x._id) === String(o.invoice_id || o.opening_id));
      if (bill) bill.open_amount += o.credit;
      else if (o.invoice_id) {
        const inv = await Invoice.findById(o.invoice_id, 'number date due_date udhaar status').session(session).lean();
        if (inv?.status === 'active') open.push({ ...inv, kind: 'bill', id: String(inv._id), open_amount: o.credit });
      } else {
        const old = await LedgerEntry.findById(o.opening_id, 'date ref_no due_date debit').session(session).lean();
        if (old) open.push({ _id: old._id, kind: 'opening', number: old.ref_no || 'Purana udhaar', date: old.date, open_amount: o.credit });
      }
    }
  }
  let list = [];
  if (b.auto_allocate) {
    let left = amount;
    for (const x of open.sort((p, q) => String(p.date).localeCompare(String(q.date)))) {
      if (left <= 0) break;
      const a = Math.min(left, x.open_amount);
      list.push({ ...target(x), number: x.number, amount: a });
      left -= a;
    }
  } else {
    const req = b.allocations?.length ? b.allocations : b.invoice_id ? [{ invoice_id: b.invoice_id, amount: b.amount }] : [];
    for (const a of req) {
      // the client sends the id of a bill or of an old udhaar entry
      const want = String(a.invoice_id || a.opening_id || a.id);
      const x = open.find(o => String(o._id) === want);
      const amt = toPaise(a.amount);
      if (!x) throw bad('Is bill par koi udhaar baaki nahi');
      if (!(amt > 0) || amt > x.open_amount) throw bad(`Bill ${x.number}: amount baaki (${rs(x.open_amount)}) se zyada hai`);
      if (list.some(l => String(l.invoice_id || l.opening_id) === String(x._id))) throw bad(`Bill ${x.number} do baar chuna hai`);
      list.push({ ...target(x), number: x.number, amount: amt });
    }
  }
  if (list.reduce((s, a) => s + a.amount, 0) > amount) throw bad('Bills mein baanta gaya paisa payment se zyada hai');
  return list;
}

async function writeLedger(session, pay, allocations) {
  const note = `${pay.mode}${pay.reference ? ' · ' + pay.reference : ''}${pay.note ? ' · ' + pay.note : ''}`;
  const base = { date: pay.date, party_id: pay.party_id, ref_type: 'payment', ref_no: pay.number, payment_id: pay._id, note, user_id: pay.user_id };
  if (pay.direction === 'out') return LedgerEntry.create([{ ...base, debit: pay.amount }], { session });
  const rows = allocations.map(a => ({
    ...base,
    invoice_id: a.invoice_id || null,
    opening_id: a.opening_id || null,
    credit: a.amount,
    note: `${note} · bill ${a.number}`,
  }));
  const rest = pay.amount - allocations.reduce((s, a) => s + a.amount, 0);
  if (rest > 0) rows.push({ ...base, credit: rest });
  await LedgerEntry.create(rows, { session, ordered: true });
}

function checkPay(b) {
  const amount = toPaise(b.amount);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  if (!MODES_IN.includes(b.mode)) throw bad('Mode galat hai');
  const direction = b.direction || 'in';
  if (!['in', 'out'].includes(direction)) throw bad('Direction galat hai');
  if (direction === 'out' && (b.allocations?.length || b.invoice_id)) throw bad('Diye gaye paise ko bill mein nahi baant sakte');
  return { amount, direction, mode: b.mode, reference: str(b.reference, 60), note: str(b.note, 200) };
}

export async function createPayment(user, b) {
  const d = checkPay(b),
    settings = await getSettings();
  return withTx(async session => {
    const p = await Party.findById(b.party_id).session(session).lean();
    if (!p) throw bad('Party nahi mili');
    const date = todayIST();
    if (d.direction === 'in' && d.mode === 'cash' && d.amount + (await cashToday(session, p._id, p.mobile, date)) >= settings.rules.cash_limit)
      throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST)');
    const allocations = d.direction === 'in' ? await allocate(session, p._id, d.amount, { ...b, amount: b.amount }) : [];
    const number = await nextNumber(`${settings.bill.receipt_prefix || 'RC'}/${fyLabel(date)}`, { session });
    const [pay] = await Payment.create([{ number, date, party_id: p._id, source: 'khata', ...d, allocations, user_id: user.id }], { session });
    await writeLedger(session, pay, allocations);
    await audit(user, 'payment_create', 'payment', number, { party: p._id, ...d, allocations }, session);
    return { id: String(pay._id), number, allocations };
  });
}

// Shop expense (chai, majdoori, bijli...): money out of the shop with no party and no khata entry.
export async function createKharcha(user, b) {
  const d = checkPay({ ...b, direction: 'out' });
  if (!d.note) throw bad('Kis cheez ka kharcha hai, likho');
  const date = todayIST();
  return withTx(async session => {
    const number = await nextNumber(`KH/${fyLabel(date)}`, { session });
    const [pay] = await Payment.create([{ number, date, source: 'kharcha', ...d, user_id: user.id }], { session });
    await audit(user, 'kharcha_create', 'payment', number, d, session);
    return { id: String(pay._id), number };
  });
}

async function khataPayment(session, id, sources = ['khata']) {
  const p = await Payment.findById(id).session(session);
  if (!p || !sources.includes(p.source)) throw bad('Ye khata payment nahi mila (bill ya voucher ka paisa us bill / voucher ko badal kar theek karo)', 404);
  return p;
}

// Owner: correct amount, mode, reference, note or the bills it pays, any day.
export async function editPayment(user, id, b) {
  const settings = await getSettings();
  await withTx(async session => {
    const p = await khataPayment(session, id);
    const d = checkPay({ ...b, direction: p.direction });
    if (p.direction === 'in' && d.mode === 'cash') {
      const party = await Party.findById(p.party_id, 'mobile').session(session).lean();
      const others = (await cashToday(session, p.party_id, party?.mobile, p.date)) - (p.mode === 'cash' && !p.cancelled ? p.amount : 0);
      if (d.amount + others >= settings.rules.cash_limit) throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST)');
    }
    const before = p.toObject();
    const keep = !b.auto_allocate && !b.allocations && !b.invoice_id;
    const allocations =
      p.direction === 'in'
        ? await allocate(
            session,
            p.party_id,
            d.amount,
            keep ? { allocations: p.allocations.map(a => ({ invoice_id: a.invoice_id, amount: a.amount / 100 })) } : b,
            p._id,
          )
        : [];
    await LedgerEntry.deleteMany({ payment_id: p._id }, { session });
    Object.assign(p, { mode: d.mode, amount: d.amount, reference: d.reference, note: d.note, allocations });
    await p.save({ session });
    await writeLedger(session, p, allocations);
    await audit(
      user,
      'payment_edit',
      'payment',
      p.number,
      { before: { amount: before.amount, mode: before.mode, note: before.note, allocations: before.allocations }, after: { ...d, allocations } },
      session,
    );
  });
}

export async function deletePayment(user, id) {
  await withTx(async session => {
    const p = await khataPayment(session, id, ['khata', 'kharcha']);
    const ledger = await LedgerEntry.find({ payment_id: p._id }).session(session).lean();
    await LedgerEntry.deleteMany({ payment_id: p._id }, { session });
    await Payment.deleteOne({ _id: p._id }, { session });
    await audit(user, 'payment_delete', 'payment', p.number, { payment: p.toObject(), ledger }, session);
  });
}

// Payments screen: every rupee in / out with filters.
export async function listPayments({ from, to, mode, direction, source, party, q, page = 1, limit = 100 }) {
  const f = {};
  if (from || to) f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (mode) f.mode = mode;
  if (direction) f.direction = direction;
  if (source) f.source = source;
  if (party) f.party_id = oid(party);
  if (q)
    f.$or = [
      { number: new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      { reference: new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    ];
  limit = Math.min(Number(limit) || 100, 500);
  const [rows, total, sums] = await Promise.all([
    Payment.find(f)
      .sort({ _id: -1 })
      .skip((Math.max(Number(page) || 1, 1) - 1) * limit)
      .limit(limit)
      .populate('party_id', 'name mobile')
      .populate('user_id', 'name')
      .lean(),
    Payment.countDocuments(f),
    Payment.aggregate([{ $match: { ...f, cancelled: false } }, { $group: { _id: '$direction', s: { $sum: '$amount' } } }]),
  ]);
  const sum = Object.fromEntries(sums.map(s => [s._id, s.s]));
  return { rows: rows.map(r => ({ ...r, id: String(r._id), party: r.party_id, staff: r.user_id?.name || '' })), total, in: sum.in || 0, out: sum.out || 0 };
}

// ---------- udhaar ----------
// Everyone who owes the shop (or whom the shop owes), with how old the money is and what to do next.
// Requests arriving while the full list is being built share that one build; never cached after.
let building = null;
export function udhaarList(partyId) {
  if (partyId) return buildUdhaarList(partyId);
  return (building ||= buildUdhaarList(null).finally(() => (building = null)));
}

async function buildUdhaarList(partyId) {
  const today = todayIST(),
    settings = await getSettings();
  const bal = await LedgerEntry.aggregate([
    ...(partyId ? [{ $match: { party_id: oid(partyId) } }] : []),
    { $group: { _id: '$party_id', b: { $sum: { $subtract: ['$debit', '$credit'] } } } },
    { $match: { b: { $ne: 0 } } },
  ]).allowDiskUse(true);
  const ids = bal.map(r => r._id);
  const chunks = async (M, filter, proj, sort) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 5000)
      out.push(
        ...(await M.find({ ...filter, party_id: { $in: ids.slice(i, i + 5000) } }, proj)
          .sort(sort)
          .lean()),
      );
    return out;
  };
  const rows = await chunks(LedgerEntry, {}, 'party_id date ref_type debit credit due_date created_at', { date: 1, _id: 1 });
  const by = new Map();
  for (const r of rows) {
    const k = String(r.party_id);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  const parties = new Map();
  for (let i = 0; i < ids.length; i += 5000)
    for (const p of await Party.find({ _id: { $in: ids.slice(i, i + 5000) } }, 'name mobile address village').lean()) parties.set(String(p._id), p);
  const fu = new Map();
  for (const f of await chunks(UdhaarFollowup, {}, 'party_id date kind promise_date promise_amount created_at', { _id: 1 })) {
    const k = String(f.party_id);
    const x = fu.get(k) || { lastReminder: null, reminders: 0, promise: null };
    if (f.kind === 'reminder') {
      x.lastReminder = f.date;
      x.reminders++;
    }
    if (f.kind === 'promise') x.promise = { date: f.date, at: f.created_at, promise_date: f.promise_date, promise_amount: f.promise_amount };
    fu.set(k, x);
  }
  const out = [];
  for (const [pid, es] of by) {
    const balance = es.reduce((s, e) => s + e.debit - e.credit, 0);
    if (!balance) continue;
    const age = aging(es, today),
      f = fu.get(pid) || { lastReminder: null, reminders: 0, promise: null };
    const paidSince = f.promise ? es.filter(e => e.created_at >= f.promise.at).reduce((s, e) => s + e.credit, 0) : 0;
    const next = udhaarNext({
      balance,
      overdue: age.overdue,
      lastReminder: f.lastReminder,
      promise: f.promise,
      paidSince,
      today,
      everyDays: Number(settings.udhaar.remind_every_days) || 7,
    });
    const lp = es.findLast(e => e.credit > 0 && ['payment', 'bill_paid', 'advance'].includes(e.ref_type));
    const p = parties.get(pid) || {};
    out.push({
      id: pid,
      name: p.name,
      mobile: p.mobile,
      address: p.address,
      village: p.village || '',
      balance,
      ...age,
      ...f,
      next,
      lastPaid: lp ? { date: lp.date, amount: lp.credit } : null,
    });
  }
  return out.sort((a, b) => (b.oldestDays ?? -1) - (a.oldestDays ?? -1) || b.balance - a.balance);
}

export async function udhaarSummary() {
  const list = (await udhaarList()).filter(u => u.balance > 0);
  const count = k => list.filter(u => u.next === k).length;
  return {
    parties: list.length,
    total: list.reduce((s, u) => s + u.balance, 0),
    overdue: list.filter(u => u.overdue).length,
    remind: count('remind'),
    promiseToday: count('promise_today'),
    promiseBroken: count('promise_broken'),
    todo: count('remind') + count('promise_today') + count('promise_broken'),
  };
}

export async function followups(partyId) {
  const rows = await UdhaarFollowup.find({ party_id: partyId }).sort({ _id: -1 }).limit(200).populate('user_id', 'name').lean();
  return rows.map(r => ({ ...r, id: String(r._id), staff: r.user_id?.name || '' }));
}

export async function addFollowup(user, partyId, b) {
  const kind = b.kind,
    note = str(b.note),
    today = todayIST();
  if (!['reminder', 'promise', 'note'].includes(kind)) throw bad('Entry ka type galat hai');
  const p = await Party.findById(partyId, 'name').lean();
  if (!p) throw notFoundErr('Party');
  let promise_date = null,
    promise_amount = 0;
  if (kind === 'promise') {
    promise_date = String(b.promise_date || '');
    promise_amount = toPaise(b.promise_amount || 0);
    if (!DATE.test(promise_date) || promise_date < today) throw bad('Vaade ki tareekh aaj ya aage ki honi chahiye');
    if (promise_date > addDays(today, 366)) throw bad('Vaada ek saal ke andar ka hi likho');
    if (!(promise_amount >= 0)) throw bad('Amount sahi bharo');
  }
  if (kind === 'note' && !note) throw bad('Note likho');
  const f = await UdhaarFollowup.create({ party_id: p._id, date: today, kind, promise_date, promise_amount, note, user_id: user.id });
  await audit(user, 'udhaar_' + kind, 'party', p._id, { promise_date, promise_amount, note });
  return { id: String(f._id) };
}

// Udhaar written by hand (old bills from the register): one 'opening' khata entry, paid off by jama like a bill.
export async function addOpening(user, b) {
  const amount = toPaise(b.amount),
    date = b.date || todayIST();
  if (!(amount > 0)) throw bad('Udhaar ka amount sahi bharo');
  if (!DATE.test(date) || date > todayIST()) throw bad('Date galat hai (aage ki date nahi chalegi)');
  const due = b.due_date || addDays(date, Number((await getSettings()).udhaar.due_days) || 30);
  if (!DATE.test(due)) throw bad('Due date galat hai');
  return withTx(async session => {
    const partyId = b.party_id ? oid(b.party_id) : await upsertParty({ name: b.name, mobile: b.mobile, address: b.address, village: b.village }, session);
    if (!(await Party.exists({ _id: partyId }).session(session))) throw bad('Party nahi mili');
    const [e] = await LedgerEntry.create(
      [
        {
          date,
          party_id: partyId,
          ref_type: 'opening',
          ref_no: str(b.bill_no, 40),
          debit: amount,
          due_date: due,
          note: str(b.note, 200) || 'Udhaar (haath se likha)',
          user_id: user.id,
        },
      ],
      { session },
    );
    await audit(user, 'udhaar_add', 'party', partyId, { amount, date, due_date: due, bill_no: e.ref_no, note: e.note }, session);
    return { id: String(e._id), party_id: String(partyId) };
  });
}
// Owner: remove a hand-written udhaar entry that has no jama against it yet.
export async function deleteOpening(user, id) {
  await withTx(async session => {
    const e = await LedgerEntry.findById(id).session(session).lean();
    if (!e || e.ref_type !== 'opening') throw notFoundErr('Udhaar entry');
    if (e.import_batch) throw bad('Import ka udhaar Import page se (usi din) wapas hota hai');
    if (await LedgerEntry.exists({ opening_id: e._id }).session(session)) throw bad('Is udhaar par jama ho chuka hai; pehle wo payment hatao');
    await LedgerEntry.deleteOne({ _id: e._id }, { session });
    await audit(user, 'udhaar_delete', 'party', e.party_id, { deleted: e }, session);
  });
}
