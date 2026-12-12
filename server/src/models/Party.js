import { Schema, opts, model } from './_base.js';
const s = new Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, unique: true },
    address: { type: String, default: '' },
    gstin: { type: String, default: '' },
    state_code: { type: String, default: '' },
    pan: { type: String, default: '' },
    notes: { type: String, default: '' },
    archived: { type: Boolean, default: false },
    legacy_id: Number,
  },
  opts(),
);
s.index({ name: 1 });
export const Party = model('Party', s);
