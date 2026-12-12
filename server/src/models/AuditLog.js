import { Schema, Id, Mixed, opts, model } from './_base.js';
// Append-only: the app never updates or deletes these.
const s = new Schema(
  {
    user_id: { type: Id, ref: 'User', default: null },
    user_name: { type: String, default: '' },
    action: { type: String, required: true },
    entity: { type: String, default: '' },
    entity_id: { type: String, default: '' },
    detail: { type: Mixed, default: null },
    ip: String,
  },
  opts(),
);
s.index({ created_at: -1 });
s.index({ entity: 1, entity_id: 1 });
s.index({ action: 1, created_at: -1 });
s.index({ user_id: 1, created_at: -1 });
export const AuditLog = model('AuditLog', s);
