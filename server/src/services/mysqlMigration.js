// One-time move of the old MySQL data (shared/schema.sql) into MongoDB at cutover.
// readTable(name) returns that table's rows (plain objects). Every old id gets a new ObjectId up front, so links
// (bill → party, payment → bill, ...) are kept. Money stays in paise, weight in mg: rows are copied, not recalculated.
// Runs only into a database with no business data; on any error, drop the database and run again.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import * as M from '../models/index.js';
import { DEFAULT_SETTINGS } from '../config/defaults.js';
import { hashPassword } from './authService.js';

const TABLES = [
  'users',
  'settings',
  'rates',
  'rate_history',
  'counters',
  'parties',
  'invoices',
  'purchases',
  'payments',
  'ledger',
  'credit_notes',
  'stock',
  'girvi',
  'girvi_payments',
  'udhaar_followups',
  'karigars',
  'karigar_txn',
  'advances',
  'advance_uses',
  'import_batches',
  'audit',
];
const num = v => (v == null || v === '' ? 0 : Number(v));
const str = v => (v == null ? '' : String(v));
const day = v => (v == null || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const when = v =>
  v == null || v === '' ? new Date() : v instanceof Date ? v : new Date(String(v).replace(' ', 'T') + (/[zZ+]/.test(String(v).slice(10)) ? '' : 'Z'));
const json = v => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
const jsonOrText = v => {
  try {
    return json(v);
  } catch {
    return v;
  }
};

export async function migrateFromMysql(readTable, { log = () => {} } = {}) {
  for (const m of [M.Party, M.Invoice, M.Payment, M.LedgerEntry, M.Girvi])
    if (await m.exists({})) throw new Error(`MongoDB mein pehle se data hai (${m.modelName}). Khaali database par hi chalao.`);

  const rows = {};
  for (const t of TABLES) rows[t] = (await readTable(t)) || [];
  // old id → new ObjectId, per table
  const ids = {};
  for (const t of TABLES) ids[t] = new Map(rows[t].filter(r => r.id != null).map(r => [String(r.id), new mongoose.Types.ObjectId()]));
  const ref = (t, id) => (id == null ? null : ids[t].get(String(id)) || null);

  // Users: keep existing Mongo users with the same email; others get an unknown password (owner resets them).
  const userId = new Map();
  for (const u of rows.users) {
    const email = str(u.email).trim().toLowerCase();
    const have = email && (await M.User.findOne({ email }, '_id'));
    if (have) userId.set(String(u.id), have._id);
    else {
      const doc = await M.User.create({
        _id: ids.users.get(String(u.id)),
        email: email || `user${u.id}@migrated.local`,
        name: str(u.name),
        role: u.role,
        active: !!num(u.active),
        password_hash: await hashPassword(crypto.randomBytes(24).toString('base64url')),
        must_change_password: true,
      });
      userId.set(String(u.id), doc._id);
    }
  }
  const owner = (await M.User.findOne({ role: 'owner' }, '_id').sort({ created_at: 1 }))?._id;
  if (!owner) throw new Error('Koi owner user nahi mila (MySQL users table ya pehle setup karo)');
  const uid = id => (id == null ? owner : userId.get(String(id)) || owner);

  // Insert after validation; created_at comes from the old row (the collection insert skips Mongoose timestamps).
  const put = async (Model, docs) => {
    const out = [];
    for (const d of docs) {
      const m = new Model({ updated_at: d.created_at, ...d });
      await m.validate().catch(err => {
        throw new Error(`${Model.modelName}: ${err.message} (${JSON.stringify(d).slice(0, 200)})`);
      });
      out.push(m.toObject());
    }
    for (let i = 0; i < out.length; i += 1000) await Model.collection.insertMany(out.slice(i, i + 1000), { ordered: true });
    log(`${Model.modelName}: ${out.length}`);
    return out.length;
  };

  for (const s of rows.settings) if (DEFAULT_SETTINGS[s.k]) await M.Setting.updateOne({ _id: s.k }, { $set: { v: json(s.v) } }, { upsert: true });
  await put(
    M.Counter,
    rows.counters.map(c => ({ _id: c.series, n: num(c.n) })),
  );
  await put(
    M.Rate,
    rows.rates.map(r => ({
      metal: r.metal,
      purity: r.purity,
      paise_per_g: num(r.paise_per_g),
      source: 'MySQL',
      created_at: when(r.updated_at),
      updated_at: when(r.updated_at),
    })),
  );
  await put(
    M.RateHistory,
    rows.rate_history.map(r => ({ metal: r.metal, purity: r.purity, paise_per_g: num(r.paise_per_g), user_id: uid(r.user_id), created_at: when(r.at) })),
  );
  await put(
    M.Party,
    rows.parties.map(p => ({
      _id: ref('parties', p.id),
      name: str(p.name),
      mobile: str(p.mobile),
      address: str(p.address),
      gstin: str(p.gstin),
      state_code: str(p.state_code),
      pan: str(p.pan),
      legacy_id: num(p.id),
      created_at: when(p.created_at),
    })),
  );
  await put(
    M.Invoice,
    rows.invoices.map(b => ({
      _id: ref('invoices', b.id),
      kind: b.kind,
      number: str(b.number),
      date: day(b.date),
      party_id: ref('parties', b.party_id),
      customer_name: str(b.customer_name),
      mobile: str(b.mobile),
      address: str(b.address),
      gstin: str(b.gstin),
      pan: str(b.pan),
      state_code: str(b.state_code),
      ...Object.fromEntries(['taxable', 'cgst', 'sgst', 'igst', 'round_off', 'total', 'old_value', 'payable', 'udhaar'].map(k => [k, num(b[k])])),
      due_date: day(b.due_date),
      status: b.status,
      quote_status: b.status === 'converted' ? 'accepted' : 'open',
      cancel_reason: str(b.cancel_reason),
      cancelled_by: b.cancelled_by == null ? undefined : uid(b.cancelled_by),
      cancelled_at: b.cancelled_at ? when(b.cancelled_at) : undefined,
      valid_days: num(b.valid_days),
      converted_to: ref('invoices', b.converted_to),
      from_quotation: ref('invoices', b.from_quotation),
      data: json(b.data),
      user_id: uid(b.user_id),
      edited_at: b.edited_at ? when(b.edited_at) : undefined,
      edited_by: b.edited_by == null ? undefined : uid(b.edited_by),
      legacy_id: num(b.id),
      created_at: when(b.created_at),
    })),
  );
  await put(
    M.Purchase,
    rows.purchases.map(p => ({
      _id: ref('purchases', p.id),
      number: str(p.number),
      date: day(p.date),
      party_id: ref('parties', p.party_id),
      name: str(p.name),
      mobile: str(p.mobile),
      id_last4: str(p.id_last4),
      test_method: str(p.test_method),
      data: json(p.data),
      total: num(p.total),
      status: p.status,
      user_id: uid(p.user_id),
      edited_at: p.edited_at ? when(p.edited_at) : undefined,
      edited_by: p.edited_by == null ? undefined : uid(p.edited_by),
      legacy_id: num(p.id),
      created_at: when(p.created_at),
    })),
  );

  // Payments had no "source" in MySQL: work it out from what points at them.
  const khataRef = new Map(rows.ledger.filter(l => l.ref_type === 'payment' && /^RC-\d+$/.test(str(l.ref_no))).map(l => [l.ref_no.slice(3), l]));
  const pointed = (t, col) =>
    new Set(
      rows[t]
        .map(r => r[col])
        .filter(v => v != null)
        .map(String),
    );
  const bySrc = [
    ['karigar', pointed('karigar_txn', 'payment_id')],
    ['girvi', pointed('girvi_payments', 'payment_id')],
    ['advance', pointed('advances', 'payment_id')],
    ['advance_refund', pointed('advances', 'refund_payment_id')],
  ];
  const invNo = new Map(rows.invoices.map(b => [String(b.id), str(b.number)]));
  await put(
    M.Payment,
    rows.payments.map(p => {
      const id = String(p.id),
        k = khataRef.get(id);
      const source =
        bySrc.find(([, s]) => s.has(id))?.[0] ||
        (k ? 'khata' : p.purchase_id != null ? 'purchase' : p.invoice_id != null ? (p.direction === 'out' ? 'return' : 'bill') : 'khata');
      const alloc = source === 'khata' && p.invoice_id != null && p.direction === 'in';
      return {
        _id: ref('payments', p.id),
        number: source === 'khata' ? `RC-${id}` : '',
        date: day(p.date),
        party_id: ref('parties', p.party_id),
        invoice_id: alloc ? null : ref('invoices', p.invoice_id),
        purchase_id: ref('purchases', p.purchase_id),
        source,
        direction: p.direction,
        mode: str(p.mode) || 'cash',
        amount: num(p.amount),
        allocations: alloc ? [{ invoice_id: ref('invoices', p.invoice_id), number: invNo.get(String(p.invoice_id)) || '', amount: num(p.amount) }] : [],
        note: str(p.note),
        cancelled: !!num(p.cancelled),
        user_id: uid(p.user_id),
        legacy_id: num(p.id),
        created_at: when(p.created_at),
      };
    }),
  );
  await put(
    M.ImportBatch,
    rows.import_batches.map(b => ({
      _id: ref('import_batches', b.id),
      kind: str(b.kind),
      rows_count: num(b.rows_count),
      undone: !!num(b.undone),
      user_id: uid(b.user_id),
      created_at: when(b.created_at),
    })),
  );
  await put(
    M.LedgerEntry,
    rows.ledger.map(l => ({
      date: day(l.date),
      party_id: ref('parties', l.party_id),
      ref_type: str(l.ref_type),
      ref_no: str(l.ref_no),
      invoice_id: ref('invoices', l.invoice_id),
      payment_id: l.ref_type === 'payment' && /^RC-\d+$/.test(str(l.ref_no)) ? ref('payments', l.ref_no.slice(3)) : null,
      debit: num(l.debit),
      credit: num(l.credit),
      due_date: day(l.due_date),
      note: str(l.note),
      import_batch: ref('import_batches', l.import_batch),
      user_id: uid(l.user_id),
      created_at: when(l.created_at),
    })),
  );
  await put(
    M.CreditNote,
    rows.credit_notes.map(c => ({
      number: str(c.number),
      date: day(c.date),
      invoice_id: ref('invoices', c.invoice_id),
      party_id: ref('parties', c.party_id),
      reason: str(c.reason) || '-',
      ...Object.fromEntries(['taxable', 'cgst', 'sgst', 'igst', 'total', 'refund'].map(k => [k, num(c[k])])),
      data: json(c.data) || {},
      user_id: uid(c.user_id),
      created_at: when(c.created_at),
    })),
  );
  const stock = rows.stock.map(s => ({
    _id: ref('stock', s.id),
    huid: s.huid ? str(s.huid) : null,
    metal: s.metal,
    purity: str(s.purity),
    item: str(s.item),
    pcs: num(s.pcs) || 1,
    gross_mg: num(s.gross_mg),
    less_mg: num(s.less_mg),
    net_mg: num(s.net_mg),
    note: str(s.note),
    status: s.status,
    invoice_id: ref('invoices', s.invoice_id),
    approval_name: str(s.approval_name),
    approval_mobile: str(s.approval_mobile),
    approval_date: day(s.approval_date),
    user_id: uid(s.user_id),
    created_at: when(s.created_at),
  }));
  await put(M.Stock, stock);
  await put(
    M.StockMovement,
    stock.map(s => ({
      stock_id: s._id,
      date: s.created_at.toISOString().slice(0, 10),
      kind: 'add',
      note: 'Purane system (MySQL) se',
      user_id: s.user_id,
      created_at: s.created_at,
    })),
  );
  await put(
    M.Girvi,
    rows.girvi.map(g => ({
      _id: ref('girvi', g.id),
      old_no: str(g.old_no),
      party_id: ref('parties', g.party_id),
      name: str(g.name),
      mobile: str(g.mobile),
      address: str(g.address),
      date: day(g.date),
      item: str(g.item),
      metal: str(g.metal),
      ...Object.fromEntries(['gross_mg', 'net_mg', 'principal', 'rate_bp', 'paid'].map(k => [k, num(g[k])])),
      status: g.status,
      note: str(g.note),
      released_on: day(g.released_on),
      import_batch: ref('import_batches', g.import_batch),
      user_id: owner,
      created_at: when(g.date),
    })),
  );
  await put(
    M.GirviPayment,
    rows.girvi_payments.map(p => ({
      girvi_id: ref('girvi', p.girvi_id),
      date: day(p.date),
      kind: p.kind,
      mode: str(p.mode),
      amount: num(p.amount),
      note: str(p.note),
      payment_id: ref('payments', p.payment_id),
      user_id: uid(p.user_id),
      created_at: when(p.created_at),
    })),
  );
  await put(
    M.UdhaarFollowup,
    rows.udhaar_followups.map(f => ({
      party_id: ref('parties', f.party_id),
      date: day(f.date),
      kind: f.kind,
      promise_date: day(f.promise_date),
      promise_amount: num(f.promise_amount),
      note: str(f.note),
      user_id: uid(f.user_id),
      created_at: when(f.created_at),
    })),
  );
  await put(
    M.Karigar,
    rows.karigars.map(k => ({
      _id: ref('karigars', k.id),
      name: str(k.name),
      mobile: str(k.mobile),
      note: str(k.note),
      active: !!num(k.active),
      created_at: when(k.created_at),
    })),
  );
  await put(
    M.KarigarTxn,
    rows.karigar_txn.map(t => ({
      karigar_id: ref('karigars', t.karigar_id),
      date: day(t.date),
      kind: t.kind,
      metal: t.metal || null,
      item: str(t.item),
      ...Object.fromEntries(['gross_mg', 'purity_bp', 'fine_mg', 'wastage_mg', 'labour', 'amount'].map(k => [k, num(t[k])])),
      mode: str(t.mode),
      payment_id: ref('payments', t.payment_id),
      note: str(t.note),
      cancelled: !!num(t.cancelled),
      user_id: uid(t.user_id),
      created_at: when(t.created_at),
    })),
  );
  await put(
    M.Advance,
    rows.advances.map(a => ({
      _id: ref('advances', a.id),
      number: str(a.number),
      date: day(a.date),
      party_id: ref('parties', a.party_id),
      amount: num(a.amount),
      mode: str(a.mode) || 'cash',
      payment_id: ref('payments', a.payment_id) || undefined,
      metal: a.metal || null,
      purity: a.purity || null,
      rate: a.rate == null ? null : num(a.rate),
      weight_mg: num(a.weight_mg),
      valid_till: day(a.valid_till),
      refunded: num(a.refunded),
      refund_mode: str(a.refund_mode),
      refund_payment_id: ref('payments', a.refund_payment_id),
      refund_date: day(a.refund_date),
      note: str(a.note),
      user_id: uid(a.user_id),
      edited_at: a.edited_at ? when(a.edited_at) : undefined,
      edited_by: a.edited_by == null ? undefined : uid(a.edited_by),
      created_at: when(a.created_at),
    })),
  );
  await put(
    M.AdvanceUse,
    rows.advance_uses.map(u => ({
      advance_id: ref('advances', u.advance_id),
      invoice_id: ref('invoices', u.invoice_id),
      date: day(u.date),
      amount: num(u.amount),
      fixed_mg: num(u.fixed_mg),
      cancelled: !!num(u.cancelled),
      created_at: when(u.date),
    })),
  );
  const names = new Map(rows.users.map(u => [String(u.id), str(u.name)]));
  await put(
    M.AuditLog,
    rows.audit.map(a => ({
      user_id: a.user_id == null ? null : uid(a.user_id),
      user_name: names.get(String(a.user_id)) || '',
      action: str(a.action),
      entity: str(a.entity),
      entity_id: str(a.entity_id),
      detail: jsonOrText(a.detail),
      created_at: when(a.at),
    })),
  );
  return check(rows);
}

// Totals in MySQL vs MongoDB: these must match before the old app is switched off.
export async function check(rows) {
  const sum = (list, f) => list.reduce((s, r) => s + num(f(r)), 0);
  const mg = async (Model, field, match = {}) => (await Model.aggregate([{ $match: match }, { $group: { _id: null, s: { $sum: field } } }]))[0]?.s || 0;
  const lines = [
    ['Parties', rows.parties.length, await M.Party.countDocuments()],
    ['Bills + quotations', rows.invoices.length, await M.Invoice.countDocuments()],
    [
      'Active bills total (paise)',
      sum(
        rows.invoices.filter(b => b.kind === 'invoice' && b.status === 'active'),
        b => b.total,
      ),
      await mg(M.Invoice, '$total', { kind: 'invoice', status: 'active' }),
    ],
    [
      'Payments (paise, not cancelled)',
      sum(
        rows.payments.filter(p => !num(p.cancelled)),
        p => p.amount,
      ),
      await mg(M.Payment, '$amount', { cancelled: false }),
    ],
    [
      'Khata balance: debit − credit (paise)',
      sum(rows.ledger, l => num(l.debit) - num(l.credit)),
      await mg(M.LedgerEntry, { $subtract: ['$debit', '$credit'] }),
    ],
    ['Girvi principal (paise)', sum(rows.girvi, g => g.principal), await mg(M.Girvi, '$principal')],
    ['Stock pieces', rows.stock.length, await M.Stock.countDocuments()],
    ['Karigar entries', rows.karigar_txn.length, await M.KarigarTxn.countDocuments()],
    ['Advances (paise)', sum(rows.advances, a => a.amount), await mg(M.Advance, '$amount')],
  ];
  return { ok: lines.every(([, a, b]) => a === b), lines };
}
