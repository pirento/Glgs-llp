import { Schema, Mixed, opts, model } from './_base.js';
// One document per settings group (shop, bank, upi, gst, bill, girvi, udhaar, rules, security, system).
export const Setting = model('Setting', new Schema({ _id: String, v: { type: Mixed, default: {} } }, opts({ _id: false })));
// Shop details as printed on documents: one copy per version (_id = hash of v); bills keep only the id (data.snap).
export const ShopSnapshot = model('ShopSnapshot', new Schema({ _id: String, v: { type: Mixed, required: true } }, { versionKey: false }));
