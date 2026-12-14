import { Schema, Id, opts, int, day, model } from './_base.js';
// Every rupee in or out. direction: in = shop received, out = shop paid.
// A khata payment can be shared across several open bills (allocations); each part is its own ledger credit.
const s = new Schema(
  {
    number: { type: String, default: '' },
    date: { ...day, required: true },
    party_id: { type: Id, ref: 'Party', default: null },
    invoice_id: { type: Id, ref: 'Invoice', default: null },
    purchase_id: { type: Id, ref: 'Purchase', default: null },
    source: { type: String, enum: ['bill', 'khata', 'purchase', 'return', 'advance', 'advance_refund', 'girvi', 'karigar', 'kharcha'], required: true },
    direction: { type: String, enum: ['in', 'out'], required: true },
    mode: { type: String, required: true },
    amount: int(),
    reference: { type: String, default: '' },
    allocations: [{ _id: false, invoice_id: { type: Id, ref: 'Invoice' }, opening_id: { type: Id, ref: 'LedgerEntry' }, number: String, amount: int() }],
    note: { type: String, default: '' },
    cancelled: { type: Boolean, default: false },
    user_id: { type: Id, ref: 'User', required: true },
    legacy_id: Number,
  },
  opts(),
);
s.index({ date: 1 });
s.index({ party_id: 1, date: 1 });
s.index({ invoice_id: 1 });
s.index({ purchase_id: 1 });
export const Payment = model('Payment', s);
