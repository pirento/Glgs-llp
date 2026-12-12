import { Schema, Id, Mixed, opts, model } from './_base.js';
// AI munim: what was asked and what draft came back (the user still checks and saves it themselves).
export const AiDraft = model(
  'AiDraft',
  new Schema(
    {
      user_id: { type: Id, ref: 'User', required: true },
      prompt: { type: String, required: true },
      draft: Mixed,
      used: { type: Boolean, default: false },
      error: { type: String, default: '' },
      tokens: { type: Number, default: 0 },
    },
    opts(),
  ),
);
