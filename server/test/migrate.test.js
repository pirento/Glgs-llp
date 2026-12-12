// MySQL → MongoDB migration: links, money and khata balances survive the move.
import { describe, it, expect, beforeAll } from 'vitest';
import { freshDb } from './helpers.js';
import { migrateFromMysql } from '../src/services/mysqlMigration.js';
import { openBills } from '../src/services/partyService.js';
import { udhaarList } from '../src/services/khataService.js';
import { Invoice, Payment, User, Stock, StockMovement, Setting, Counter } from '../src/models/index.js';

const T = {
  users: [
    { id: 1, email: 'Owner@Shop.in', name: 'Owner', role: 'owner', active: 1 },
    { id: 2, email: 'staff@shop.in', name: 'Staff', role: 'staff', active: 0 },
  ],
  settings: [
    { k: 'shop', v: '{"name":"PURANI DUKAAN"}' },
    { k: 'junk', v: '{}' },
  ],
  counters: [{ series: '2026', n: 61 }],
  rates: [{ metal: 'gold', purity: '22K', paise_per_g: '1200000', updated_at: '2026-11-01 10:00:00' }],
  parties: [{ id: 7, name: 'Ramesh', mobile: '9876543210', address: '', gstin: '', state_code: '', pan: '', created_at: '2026-10-01 09:00:00' }],
  invoices: [
    {
      id: 10,
      kind: 'invoice',
      number: '2026/060',
      date: '2026-11-02',
      party_id: 7,
      customer_name: 'Ramesh',
      mobile: '9876543210',
      taxable: 1000000,
      cgst: 15000,
      sgst: 15000,
      igst: 0,
      round_off: 0,
      total: 1030000,
      old_value: 0,
      payable: 1030000,
      udhaar: 530000,
      due_date: '2026-12-02',
      status: 'active',
      data: '{"calc":{"oldLines":[]}}',
      user_id: 2,
      created_at: '2026-11-02 11:00:00',
    },
    {
      id: 11,
      kind: 'quotation',
      number: 'QT/0001',
      date: '2026-11-03',
      party_id: 7,
      taxable: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      round_off: 0,
      total: 0,
      old_value: 0,
      payable: 0,
      udhaar: 0,
      status: 'converted',
      converted_to: 10,
      data: { calc: {} },
      user_id: 1,
    },
  ],
  payments: [
    { id: 100, date: '2026-11-02', party_id: 7, invoice_id: 10, direction: 'in', mode: 'cash', amount: 500000, cancelled: 0, user_id: 2 },
    { id: 101, date: '2026-11-20', party_id: 7, invoice_id: 10, direction: 'in', mode: 'upi', amount: 200000, cancelled: 0, user_id: 1 },
  ],
  ledger: [
    {
      id: 1,
      date: '2026-11-02',
      party_id: 7,
      ref_type: 'bill',
      ref_no: '2026/060',
      invoice_id: 10,
      debit: 1030000,
      credit: 0,
      due_date: '2026-12-02',
      user_id: 2,
    },
    { id: 2, date: '2026-11-02', party_id: 7, ref_type: 'bill_paid', ref_no: '2026/060', invoice_id: 10, debit: 0, credit: 500000, user_id: 2 },
    { id: 3, date: '2026-11-20', party_id: 7, ref_type: 'payment', ref_no: 'RC-101', invoice_id: 10, debit: 0, credit: 200000, user_id: 1 },
  ],
  stock: [
    {
      id: 5,
      huid: 'AB12CD',
      metal: 'gold',
      purity: '22K',
      item: 'Haar',
      pcs: 1,
      gross_mg: 10000,
      less_mg: 0,
      net_mg: 10000,
      status: 'sold',
      invoice_id: 10,
      user_id: 1,
      created_at: '2026-10-05 10:00:00',
    },
  ],
};

describe('migrate from MySQL', () => {
  let r;
  beforeAll(async () => {
    await freshDb('migrate');
    r = await migrateFromMysql(async t => T[t] || []);
  });
  it('totals match', () => {
    expect(r.ok, JSON.stringify(r.lines)).toBe(true);
  });
  it('keeps links, khata balance and open bill', async () => {
    const bill = await Invoice.findOne({ number: '2026/060' }).lean();
    const q = await Invoice.findOne({ number: 'QT/0001' }).lean();
    expect(String(q.converted_to)).toBe(String(bill._id));
    expect(q.quote_status).toBe('accepted');
    expect(bill.data.calc.oldLines).toEqual([]);
    expect(bill.created_at.toISOString()).toBe('2026-11-02T11:00:00.000Z'); // text times are UTC; the CLI hands over Dates in MYSQL_TZ
    const open = await openBills(bill.party_id);
    expect(open.map(b => b.open_amount)).toEqual([330000]);
    const u = (await udhaarList()).find(x => x.name === 'Ramesh');
    expect(u.balance).toBe(330000);
  });
  it('works out payment source and khata allocation', async () => {
    const p = await Payment.find().sort({ legacy_id: 1 }).lean();
    expect(p.map(x => x.source)).toEqual(['bill', 'khata']);
    expect(p[1].number).toBe('RC-101');
    expect(p[1].allocations[0].amount).toBe(200000);
  });
  it('users need a reset, settings/counters/stock copied', async () => {
    const owner = await User.findOne({ email: 'owner@shop.in' }).lean();
    expect(owner.must_change_password).toBe(true);
    expect((await User.findOne({ email: 'staff@shop.in' })).active).toBe(false);
    expect((await Setting.findById('shop')).v.name).toBe('PURANI DUKAAN');
    expect(await Setting.findById('junk')).toBeNull();
    expect((await Counter.findById('2026')).n).toBe(61);
    expect((await Stock.findOne({ huid: 'AB12CD' })).status).toBe('sold');
    expect(await StockMovement.countDocuments()).toBe(1);
  });
  it('refuses a database that already has data', async () => {
    await expect(migrateFromMysql(async t => T[t] || [])).rejects.toThrow(/pehle se data/);
  });
});
