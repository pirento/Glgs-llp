import { Schema, Mixed, opts, model } from './_base.js';
// One document per settings group (shop, bank, upi, gst, bill, girvi, udhaar, rules, security, system).
export const Setting = model('Setting', new Schema({ _id: String, v: { type: Mixed, default: {} } }, opts({ _id: false })));
