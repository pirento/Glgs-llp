import { Schema, Id, opts, model } from './_base.js';
export const ImportBatch = model(
  'ImportBatch',
  new Schema(
    {
      kind: { type: String, required: true },
      rows_count: Number,
      file_name: { type: String, default: '' },
      undone: { type: Boolean, default: false },
      user_id: { type: Id, ref: 'User', required: true },
    },
    opts(),
  ),
);
