import { Schema, Id, Mixed, opts, int, day, model } from './_base.js';
// Sales return on a later day (GST credit note): the whole bill or some of its lines (data.lines = line indexes).
const s = new Schema(
  {
    number: { type: String, required: true, unique: true },
    date: { ...day, required: true },
    invoice_id: { type: Id, ref: 'Invoice', required: true, index: true },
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
