import { Schema, Id, Mixed, opts, model } from './_base.js';
// AI munim: what was asked and what draft came back (the user still checks and saves it themselves).
const s = new Schema(
  {
    user_id: { type: Id, ref: 'User', required: true },
    prompt: { type: String, required: true },
    draft: Mixed,
    used: { type: Boolean, default: false },
    error: { type: String, default: '' },
    tokens: { type: Number, default: 0 },
  },
  opts(),
);
// Only this month's count is ever read (the monthly limit); MongoDB removes drafts after 90 days.
s.index({ created_at: 1 }, { expireAfterSeconds: 90 * 86400 });
export const AiDraft = model('AiDraft', s);
