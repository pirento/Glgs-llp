// Parties (customers / sellers) and the khata helpers used by billing, khata, reports and AI.
import mongoose from 'mongoose';
import { Party, LedgerEntry, Invoice, Payment, Purchase, Girvi, Advance, UdhaarFollowup } from '../models/index.js';
import { aging } from '../utils/calc.js';
import { bad, notFoundErr, MOBILE, GSTIN, PAN, like, str } from '../utils/http.js';
import { todayIST } from '../utils/dates.js';
import { audit } from './auditService.js';
import { advanceState } from './advanceService.js';

const oid = id => new mongoose.Types.ObjectId(String(id));

function cleanParty(b) {
  const p = {
    name: str(b.name, 120),
    mobile: str(b.mobile, 15),
    address: str(b.address),
    gstin: str(b.gstin, 15).toUpperCase(),
    pan: str(b.pan, 10).toUpperCase(),
    state_code: str(b.state_code, 2),
  };
  if (!p.name || !MOBILE.test(p.mobile)) throw bad('Party ka naam aur sahi 10 ank ka mobile chahiye');
  if (p.gstin && !GSTIN.test(p.gstin)) throw bad('GSTIN galat hai');
  if (p.pan && !PAN.test(p.pan)) throw bad('PAN galat hai');
  if (p.gstin && !p.state_code) p.state_code = p.gstin.slice(0, 2);
  return p;
}

// Find the party by mobile or make it. Filled-in details (address, GSTIN, PAN, state) update the saved party.
// strict: a new party only (party form); an existing mobile is an error.
export async function upsertParty(c, session, strict = false) {
  const p = cleanParty(c);
  if (strict) {
    if (await Party.exists({ mobile: p.mobile }).session(session || null)) throw bad('Is mobile se party pehle se hai');
    const [doc] = await Party.create([{ ...p, notes: str(c.notes, 1000) }], { session });
    return doc._id;
  }
  const set = {},
    onInsert = { name: p.name, mobile: p.mobile };
  for (const k of ['address', 'gstin', 'state_code', 'pan']) (p[k] ? set : onInsert)[k] = p[k];
  const doc = await Party.findOneAndUpdate(
    { mobile: p.mobile },
    { $set: { ...set, archived: false }, $setOnInsert: onInsert },
    { upsert: true, returnDocument: 'after', session },
  );
  return doc._id;
}

// Bills of a party with udhaar still open (udhaar minus khata payments made against that bill).
export async function openBills(partyId, session) {
  const bills = await Invoice.find({ party_id: partyId, kind: 'invoice', status: 'active', udhaar: { $gt: 0 } }, 'number date due_date udhaar')
    .sort({ date: 1, _id: 1 })
    .session(session || null)
    .lean();
  if (!bills.length) return [];
  const paid = await laterPaidMap(
    bills.map(b => b._id),
    session,
  );
  return bills.map(b => ({ ...b, id: String(b._id), open_amount: b.udhaar - (paid.get(String(b._id)) || 0) })).filter(b => b.open_amount > 0);
}
// What lowered each bill's udhaar after it was made: khata payments against it, plus (unless onlyPayments)
// the part of a sales return kept in the khata (credit note minus money given back).
export async function laterPaidMap(ids, session, onlyPayments = false) {
  const rows = await LedgerEntry.aggregate([
    { $match: { invoice_id: { $in: ids }, ref_type: { $in: onlyPayments ? ['payment'] : ['payment', 'return'] } } },
    { $group: { _id: '$invoice_id', s: { $sum: { $subtract: ['$credit', '$debit'] } } } },
  ]).session(session || null);
  return new Map(rows.map(r => [String(r._id), r.s]));
}
export const laterPaid = async (id, session, onlyPayments) => (await laterPaidMap([oid(id)], session, onlyPayments)).get(String(id)) || 0;

// Cash received today from one person (by party, or by the mobile printed on a bill without party). Section 269ST.
export async function cashToday(session, partyId, mobile, date) {
  if (!partyId && !mobile) return 0;
  const or = [];
  if (partyId) or.push({ party_id: oid(partyId) });
  if (mobile) {
    const bills = await Invoice.find({ date, mobile }, '_id')
      .session(session || null)
      .lean();
    if (bills.length) or.push({ invoice_id: { $in: bills.map(b => b._id) } });
  }
  if (!or.length) return 0;
  const [r] = await Payment.aggregate([
    { $match: { date, direction: 'in', mode: 'cash', cancelled: false, $or: or } },
    { $group: { _id: null, s: { $sum: '$amount' } } },
  ]).session(session || null);
  return r?.s || 0;
}

export async function balances(ids) {
  const rows = await LedgerEntry.aggregate([
    { $match: { party_id: { $in: ids } } },
    { $group: { _id: '$party_id', b: { $sum: { $subtract: ['$debit', '$credit'] } } } },
  ]);
  return new Map(rows.map(r => [String(r._id), r.b]));
}

export async function listParties({ q, archived, page = 1, limit = 50 }) {
  const f = { archived: archived === 'true' || archived === true };
  const re = like(q);
  if (re) f.$or = [{ name: re }, { mobile: re }, { gstin: re }];
  limit = Math.min(Number(limit) || 50, 200);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * limit;
  const [rows, total] = await Promise.all([Party.find(f).sort({ name: 1 }).skip(skip).limit(limit).lean(), Party.countDocuments(f)]);
  const bal = await balances(rows.map(r => r._id));
  return { rows: rows.map(r => ({ ...r, id: String(r._id), balance: bal.get(String(r._id)) || 0 })), total, page: Number(page) || 1, limit };
}

export async function createParty(user, b) {
  const id = await upsertParty(b, null, true);
  await audit(user, 'party_create', 'party', id, b);
  return { id: String(id) };
}

// Profile: khata with running balance, ageing, open bills, all bills and advances.
export async function partyProfile(id) {
  const p = await Party.findById(id).lean();
  if (!p) throw notFoundErr('Party');
  const rows = await LedgerEntry.find({ party_id: p._id }).sort({ date: 1, _id: 1 }).lean();
  let bal = 0;
  for (const r of rows) {
    bal += r.debit - r.credit;
    r.balance = bal;
    r.id = String(r._id);
  }
  const bills = await Invoice.find({ party_id: p._id }, 'kind number date total payable udhaar due_date status').sort({ _id: -1 }).limit(300).lean();
  const advances = [];
  for (const a of await Advance.find({ party_id: p._id }, '_id').sort({ _id: -1 }).lean()) advances.push(await advanceState(a._id));
  return {
    party: { ...p, id: String(p._id) },
    ledger: rows,
    balance: bal,
    aging: aging(rows, todayIST()),
    openBills: await openBills(p._id),
    bills: bills.map(b => ({ ...b, id: String(b._id) })),
    advances,
  };
}

// Owner: correct details, notes, archive. Old bills keep the details printed on them.
export async function updateParty(user, id, b) {
  const p = await Party.findById(id);
  if (!p) throw notFoundErr('Party');
  const change = {};
  if (b.name !== undefined || b.mobile !== undefined) {
    const c = cleanParty({ ...p.toObject(), ...b });
    if (c.mobile !== p.mobile && (await Party.exists({ mobile: c.mobile, _id: { $ne: p._id } }))) throw bad('Is mobile se doosri party pehle se hai');
    Object.assign(change, c);
  }
  if (b.notes !== undefined) change.notes = str(b.notes, 1000);
  if (b.archived !== undefined) {
    if (b.archived && (await balances([p._id])).get(String(p._id))) throw bad('Jis party ka hisaab baaki hai use archive nahi kar sakte');
    change.archived = !!b.archived;
  }
  Object.assign(p, change);
  await p.save();
  await audit(user, 'party_edit', 'party', p._id, change);
  return p;
}

// Owner: delete a party made by mistake (DELETE typed). Only when nothing is written against it.
export async function deleteParty(user, id) {
  const p = await Party.findById(id).lean();
  if (!p) throw notFoundErr('Party');
  const used = await Promise.all([LedgerEntry, Invoice, Purchase, Payment, Girvi, Advance].map(M => M.exists({ party_id: p._id })));
  if (used.some(Boolean)) throw bad('Is party ke bill / khata entries hain, isliye delete nahi hogi. Archive kar do ya naam-mobile badal do.');
  await UdhaarFollowup.deleteMany({ party_id: p._id });
  await Party.deleteOne({ _id: p._id });
  await audit(user, 'party_delete', 'party', p._id, p);
}
