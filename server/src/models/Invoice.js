import { Schema, Id, Mixed, opts, int, day, model } from './_base.js';
// Bill (kind invoice) or quotation. `data` keeps the typed input and the full calculation, so a bill prints exactly as saved.
const s = new Schema(
  {
    kind: { type: String, enum: ['invoice', 'quotation'], required: true },
    number: { type: String, required: true, unique: true },
    date: { ...day, required: true },
    party_id: { type: Id, ref: 'Party', default: null },
    customer_name: { type: String, default: '' },
    mobile: { type: String, default: '' },
    address: { type: String, default: '' },
    gstin: { type: String, default: '' },
    pan: { type: String, default: '' },
    state_code: { type: String, default: '' },
    taxable: int(),
    cgst: int(),
    sgst: int(),
    igst: int(),
    round_off: int(),
    total: int(),
    old_value: int(),
    payable: int(),
    udhaar: int(),
    due_date: { type: String, default: null },
    status: { type: String, enum: ['active', 'cancelled', 'converted', 'returned'], default: 'active' },
    returned_lines: { type: [Number], default: [] }, // indexes of data.calc.lines already taken back (credit notes)
    // quotation follow-up: open -> accepted (converted) / rejected / expired (shown when valid days are over)
    quote_status: { type: String, enum: ['open', 'accepted', 'rejected'], default: 'open' },
    cancel_reason: { type: String, default: '' },
    cancelled_by: { type: Id, ref: 'User' },
    cancelled_at: Date,
    valid_days: { type: Number, default: 0 },
    converted_to: { type: Id, ref: 'Invoice', default: null },
    from_quotation: { type: Id, ref: 'Invoice', default: null },
    data: { type: Mixed, required: true },
    user_id: { type: Id, ref: 'User', required: true },
    edited_at: Date,
    edited_by: { type: Id, ref: 'User' },
    legacy_id: Number,
  },
  opts(),
);
s.index({ kind: 1, date: -1, _id: -1 });
s.index({ party_id: 1, date: -1 });
s.index({ mobile: 1 });
s.index({ customer_name: 1 });
export const Invoice = model('Invoice', s);
