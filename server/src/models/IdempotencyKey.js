import { Schema, Id, Mixed, model } from './_base.js';
// A save request sent twice (double tap, network retry) with the same key returns the first answer instead of saving again.
const s = new Schema(
  {
    key: { type: String, required: true },
    user_id: { type: Id, required: true },
    route: { type: String, required: true },
    status: { type: Number, default: 0 },
    body: Mixed,
    created_at: { type: Date, default: Date.now, expires: 86400 },
  },
  { versionKey: false },
);
s.index({ user_id: 1, key: 1 }, { unique: true });
export const IdempotencyKey = model('IdempotencyKey', s);
