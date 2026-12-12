import { Schema, opts, model } from './_base.js';
// A login. Roles: owner (everything), staff (billing, khata; limited discount), ca (read only).
const s = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    username: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    name: { type: String, default: '' },
    role: { type: String, enum: ['owner', 'staff', 'ca'], required: true },
    password_hash: { type: String, required: true, select: false },
    active: { type: Boolean, default: true },
    must_change_password: { type: Boolean, default: false },
    totp_secret: { type: String, default: '', select: false },
    totp_enabled: { type: Boolean, default: false },
    backup_codes: { type: [String], default: [], select: false },
    failed_attempts: { type: Number, default: 0 },
    locked_until: Date,
    last_login_at: Date,
    password_changed_at: Date,
    // part of every access token; raised on password change / reset / switch-off, so older tokens stop working at once
    token_version: { type: Number, default: 0 },
    // forgotten password: sha256 of the emailed one-time token, valid 30 minutes
    reset_token_hash: { type: String, default: '', select: false },
    reset_expires: Date,
  },
  opts({
    toJSON: {
      transform: (_d, r) => {
        r.id = String(r._id);
        delete r.password_hash;
        delete r.totp_secret;
        delete r.backup_codes;
        return r;
      },
    },
  }),
);
export const User = model('User', s);
