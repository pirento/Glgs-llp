import { Schema, Id, opts, model } from './_base.js';
// One login on one device. The refresh token is stored only as a hash and changes on every refresh (rotation);
// a reused old token means it was stolen, so the whole family is revoked.
const s = new Schema(
  {
    user_id: { type: Id, ref: 'User', required: true, index: true },
    family: { type: String, required: true, index: true },
    token_hash: { type: String, required: true, unique: true },
    mfa: { type: Boolean, default: false },
    expires_at: { type: Date, required: true },
    last_used_at: { type: Date, default: Date.now },
    revoked_at: Date,
    replaced: { type: Boolean, default: false },
    ip: String,
    agent: String,
  },
  opts(),
);
s.index({ expires_at: 1 }, { expireAfterSeconds: 86400 });
export const RefreshSession = model('RefreshSession', s);
