import { Schema, Id, opts, int, day, model } from './_base.js';
// Follow-up diary: WhatsApp reminders sent, promises (vaada) and notes. Money never changes here.
const s = new Schema(
  {
    party_id: { type: Id, ref: 'Party', required: true, index: true },
    date: { ...day, required: true },
    kind: { type: String, enum: ['reminder', 'promise', 'note'], required: true },
    promise_date: { type: String, default: null },
    promise_amount: int(),
    note: { type: String, default: '' },
    user_id: { type: Id, ref: 'User', required: true },
  },
  opts(),
);
export const UdhaarFollowup = model('UdhaarFollowup', s);
