import { Schema, Id, Mixed, opts, int, day, model } from './_base.js';
// Whole-bill sales return on a later day (GST credit note).
const s = new Schema(
  {
    number: { type: String, required: true, unique: true },
    date: { ...day, required: true },
    invoice_id: { type: Id, ref: 'Invoice', required: true, unique: true },
    party_id: { type: Id, ref: 'Party' },
    reason: { type: String, required: true },
    taxable: int(),
    cgst: int(),
    sgst: int(),
    igst: int(),
    total: int(),
    refund: int(),
    data: { type: Mixed, default: {} },
    user_id: { type: Id, ref: 'User', required: true },
  },
  opts(),
);
s.index({ date: 1 });
export const CreditNote = model('CreditNote', s);
