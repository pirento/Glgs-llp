import { Schema, Id, opts, int, day, model } from './_base.js';
// Girvi (pledge). New girvi needs a money-lending licence: the owner turns it on in settings.
const g = new Schema(
  {
    old_no: { type: String, required: true, unique: true },
    party_id: { type: Id, ref: 'Party', default: null },
    name: { type: String, required: true },
    mobile: { type: String, default: '' },
    address: { type: String, default: '' },
    date: { ...day, required: true },
    item: { type: String, required: true },
    metal: { type: String, required: true },
    gross_mg: int(),
    net_mg: int(),
    principal: int(),
    rate_bp: int(),
    paid: int(),
    status: { type: String, enum: ['chalu', 'chhuda', 'neelam'], default: 'chalu' },
    note: { type: String, default: '' },
    released_on: { type: String, default: null },
    import_batch: { type: Id, ref: 'ImportBatch', default: null },
    user_id: { type: Id, ref: 'User' },
  },
  opts(),
);
g.index({ status: 1, date: 1 });
g.index({ name: 1 });
export const Girvi = model('Girvi', g);
// Girvi money: jama (interest/part), chhudana (final), maafi (owner waived).
const p = new Schema(
  {
    girvi_id: { type: Id, ref: 'Girvi', required: true, index: true },
    date: { ...day, required: true },
    kind: { type: String, enum: ['jama', 'chhudana', 'maafi'], required: true },
    mode: { type: String, default: '' },
    amount: int(),
    note: { type: String, default: '' },
    payment_id: { type: Id, ref: 'Payment', default: null },
    user_id: { type: Id, ref: 'User', required: true },
  },
  opts(),
);
export const GirviPayment = model('GirviPayment', p);
