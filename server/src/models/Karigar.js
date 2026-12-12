import { Schema, Id, opts, int, day, model } from './_base.js';
export const Karigar = model(
  'Karigar',
  new Schema(
    {
      name: { type: String, required: true },
      mobile: { type: String, default: '' },
      note: { type: String, default: '' },
      active: { type: Boolean, default: true },
    },
    opts(),
  ),
);
// issue: metal given · receive: jewellery/metal back (+ wastage allowed, + labour) · pay: labour paid
const t = new Schema(
  {
    karigar_id: { type: Id, ref: 'Karigar', required: true, index: true },
    date: { ...day, required: true },
    kind: { type: String, enum: ['issue', 'receive', 'pay'], required: true },
    metal: { type: String, enum: ['gold', 'silver', null], default: null },
    item: { type: String, default: '' },
    gross_mg: int(),
    purity_bp: int(),
    fine_mg: int(),
    wastage_mg: int(),
    labour: int(),
    amount: int(),
    mode: { type: String, default: '' },
    payment_id: { type: Id, ref: 'Payment', default: null },
    note: { type: String, default: '' },
    cancelled: { type: Boolean, default: false },
    user_id: { type: Id, ref: 'User', required: true },
  },
  opts(),
);
export const KarigarTxn = model('KarigarTxn', t);
