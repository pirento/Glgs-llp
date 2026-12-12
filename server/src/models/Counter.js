import { Schema, model } from './_base.js';
// Number series (SS/26-27, 2026, QT/26-27 ...). Incremented atomically inside the saving transaction.
export const Counter = model('Counter', new Schema({ _id: String, n: { type: Number, default: 0 } }, { versionKey: false }));
