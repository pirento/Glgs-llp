import { Schema, Id, Mixed, opts, int, day, model } from './_base.js';
// Purana gold / chandi kharid voucher.
const s = new Schema(
  {
    number: { type: String, required: true, unique: true },
    date: { ...day, required: true },
    party_id: { type: Id, ref: 'Party' },
    name: { type: String, required: true },
    mobile: { type: String, required: true },
    id_last4: { type: String, default: '' },
    test_method: { type: String, default: '' },
    data: { type: Mixed, required: true },
    total: int(),
    status: { type: String, enum: ['active', 'cancelled'], default: 'active' },
    user_id: { type: Id, ref: 'User', required: true },
    edited_at: Date,
    edited_by: { type: Id, ref: 'User' },
    legacy_id: Number,
  },
  opts(),
);
s.index({ date: -1, _id: -1 });
export const Purchase = model('Purchase', s);
