import { Schema, Id, opts, int, model } from './_base.js';
const rate = {
  metal: { type: String, enum: ['gold', 'silver'], required: true },
  purity: { type: String, required: true },
  paise_per_g: int(),
  source: { type: String, default: '' },
  note: { type: String, default: '' },
  user_id: { type: Id, ref: 'User' },
};
const r = new Schema(rate, opts());
r.index({ metal: 1, purity: 1 }, { unique: true });
export const Rate = model('Rate', r);
// Every change of the rate board, kept for the rate history report.
const h = new Schema({ ...rate, previous: int(), reason: { type: String, default: '' } }, opts());
h.index({ created_at: -1 });
export const RateHistory = model('RateHistory', h);
