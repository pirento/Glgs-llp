import { Schema, Id, opts, int, day, model } from './_base.js';
// Stock register: one document per piece. Selling its HUID on a bill marks it sold; cancel/return puts it back.
const s = new Schema(
  {
    huid: { type: String, default: null },
    metal: { type: String, enum: ['gold', 'silver'], required: true },
    purity: { type: String, required: true },
    item: { type: String, required: true },
    pcs: { type: Number, default: 1 },
    gross_mg: int(),
    less_mg: int(),
    net_mg: int(),
    note: { type: String, default: '' },
    status: { type: String, enum: ['in', 'sold', 'out', 'approval'], default: 'in' },
    invoice_id: { type: Id, ref: 'Invoice', default: null },
    approval_name: { type: String, default: '' },
    approval_mobile: { type: String, default: '' },
    approval_date: { type: String, default: null },
    user_id: { type: Id, ref: 'User', required: true },
  },
  opts(),
);
s.index({ huid: 1 }, { unique: true, partialFilterExpression: { huid: { $type: 'string' } } });
s.index({ status: 1, _id: -1 });
s.index({ invoice_id: 1 });
export const Stock = model('Stock', s);

// Every change of a piece: added, edited, sold, back in, approval, out, deleted.
const m = new Schema(
  {
    stock_id: { type: Id, ref: 'Stock', required: true },
    date: { ...day, required: true },
    kind: { type: String, required: true },
    ref: { type: String, default: '' },
    note: { type: String, default: '' },
    user_id: { type: Id, ref: 'User' },
  },
  opts(),
);
m.index({ stock_id: 1, _id: 1 });
m.index({ date: 1 });
export const StockMovement = model('StockMovement', m);
