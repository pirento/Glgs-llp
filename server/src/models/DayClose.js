import { Schema, Id, opts, int, day, model } from './_base.js';
// "Din band karo": the cash counted in the galla at the end of a day. The next day's galla starts from it.
const s = new Schema(
  {
    date: { ...day, required: true, unique: true },
    counted: int(),
    expected: int(),
    user_id: { type: Id, ref: 'User' },
  },
  opts(),
);
export const DayClose = model('DayClose', s);
