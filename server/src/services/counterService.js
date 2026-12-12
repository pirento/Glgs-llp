import { Counter } from '../models/index.js';

// Next number in a series, e.g. SS/26-27/0001 or 2026/061. One atomic update inside the caller's transaction.
// start: the owner can move the series forward (to continue old bill numbers), never back.
export async function nextNumber(series, { pad = 4, start = 1, session } = {}) {
  const first = Math.max(Number(start) || 1, 1);
  const c = await Counter.findOneAndUpdate({ _id: series }, [{ $set: { n: { $add: [{ $max: [{ $ifNull: ['$n', 0] }, first - 1] }, 1] } } }], {
    upsert: true,
    updatePipeline: true,
    returnDocument: 'after',
    session,
  });
  return `${series}/${String(c.n).padStart(pad, '0')}`;
}
