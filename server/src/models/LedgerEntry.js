import { Schema, Id, opts, int, day, model } from './_base.js';
// Party khata. debit = party owes shop, credit = shop owes party / party paid.
const s = new Schema(
  {
    date: { ...day, required: true },
    party_id: { type: Id, ref: 'Party', required: true },
    ref_type: { type: String, required: true }, // bill, bill_paid, payment, purchase, cancel, return, advance, opening
    ref_no: { type: String, default: '' },
    invoice_id: { type: Id, ref: 'Invoice', default: null },
    // a payment part that pays off an old udhaar entry (ref_type 'opening': imported or added by hand)
    opening_id: { type: Id, ref: 'LedgerEntry', default: null },
    payment_id: { type: Id, ref: 'Payment', default: null },
    debit: int(),
    credit: int(),
    due_date: { type: String, default: null },
    note: { type: String, default: '' },
    import_batch: { type: Id, ref: 'ImportBatch', default: null },
    user_id: { type: Id, ref: 'User' },
  },
  opts(),
);
s.index({ party_id: 1, date: 1, _id: 1 });
s.index({ invoice_id: 1, ref_type: 1 });
s.index({ payment_id: 1 });
s.index({ opening_id: 1 }, { sparse: true });
s.index({ ref_no: 1 });
export const LedgerEntry = model('LedgerEntry', s);
