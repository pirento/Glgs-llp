import { Schema, Id, Mixed, opts, model } from './_base.js';
export const BackupLog = model(
  'BackupLog',
  new Schema(
    {
      name: String,
      size: Number,
      rows: Number,
      kind: { type: String, enum: ['auto', 'manual'], default: 'manual' },
      ok: { type: Boolean, default: true },
      offsite: { type: String, default: null },
      error: { type: String, default: '' },
      counts: Mixed,
      user_id: { type: Id, ref: 'User', default: null },
    },
    opts(),
  ),
);
