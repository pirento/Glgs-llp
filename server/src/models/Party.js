import { Schema, opts, model } from './_base.js';
const s = new Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, unique: true },
    address: { type: String, default: '' },
    village: { type: String, default: '' }, // gaon: for the village filter and grouping
    kind: { type: String, enum: ['customer', 'party', 'karigar'], default: 'customer' }, // grahak, vyapari party, karigar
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
s.index({ village: 1 });
export const Party = model('Party', s);
