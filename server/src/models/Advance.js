import { Schema, Id, opts, int, day, model } from './_base.js';
// Advance (jama) from a customer, optionally with the rate fixed for some grams (rate booking).
const a = new Schema(
  {
    number: { type: String, required: true, unique: true },
    date: { ...day, required: true },
    party_id: { type: Id, ref: 'Party', required: true, index: true },
    amount: int(),
    mode: { type: String, required: true },
    payment_id: { type: Id, ref: 'Payment' },
    metal: { type: String, enum: ['gold', 'silver', null], default: null },
    purity: { type: String, default: null },
    rate: { type: Number, default: null },
    weight_mg: int(),
    valid_till: { type: String, default: null },
    refunded: int(),
    refund_mode: { type: String, default: '' },
    refund_payment_id: { type: Id, ref: 'Payment', default: null },
    refund_date: { type: String, default: null },
    note: { type: String, default: '' },
    user_id: { type: Id, ref: 'User', required: true },
    edited_at: Date,
    edited_by: { type: Id, ref: 'User' },
    lock_v: { type: Number, default: 0 }, // bumped inside a transaction so two bills cannot use the same advance at once
  },
  opts(),
);
export const Advance = model('Advance', a);
// Money (and rate-fixed grams) of an advance used in a bill.
const u = new Schema(
  {
    advance_id: { type: Id, ref: 'Advance', required: true, index: true },
    invoice_id: { type: Id, ref: 'Invoice', required: true, index: true },
    date: { ...day, required: true },
    amount: int(),
    fixed_mg: int(),
    cancelled: { type: Boolean, default: false },
  },
  opts(),
);
export const AdvanceUse = model('AdvanceUse', u);
