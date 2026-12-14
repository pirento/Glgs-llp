// End-to-end API flows on a real (in-memory) MongoDB replica set: rates, bills, khata, advance, girvi, stock,
// karigar, import, reports, dashboard, search, audit, idempotency, maintenance, backup + restore.
import { describe, test, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { freshDb, seedUsers, data } from './helpers.js';
import { clearSettingsCache } from '../src/services/settingsService.js';
import { makeBackup, restoreBackup, backupPath } from '../src/services/backupService.js';
import { Invoice, LedgerEntry, Party } from '../src/models/index.js';
import { todayIST, addDays } from '../src/utils/dates.js';

let app, owner, staff, ca;
const ram = { name: 'Ram Kumar', mobile: '9876543210', address: 'Basti' };
const haar = { metal: 'gold', purity: '22K', gross: '10.000', making: '500', makingType: 'per_g', stone: '1500', hallmark: '50', desc: 'Haar' };

beforeAll(async () => {
  app = await freshDb('flows');
  ({ owner, staff, ca } = await seedUsers(app));
  data(await owner('put', '/rates', { gold: { '24K': '10900', '22K': '10000' }, silver: { 999: '120' }, source: 'IBJA' }));
});

const balance = async id => data(await owner('get', `/parties/${id}`)).balance;

describe('roles', () => {
  test('CA can read but not write; staff cannot change rates', async () => {
    expect((await ca('get', '/invoices')).status).toBe(200);
    expect((await ca('post', '/parties', ram)).status).toBe(403);
    expect((await staff('put', '/rates', { gold: { '22K': '1' } })).status).toBe(403);
  });
  test('rate jump over 10% needs a reason, then history shows it', async () => {
    expect((await owner('put', '/rates', { gold: { '22K': '20000' } })).body.error.code).toBe('reason_required');
    data(await owner('put', '/rates', { gold: { '22K': '10000' }, note: 'same' }));
    const h = data(await owner('get', '/rates/history?metal=gold'));
    expect(h.length).toBeGreaterThan(2);
  });
});

describe('bill, udhaar, payment allocation, edit, cancel, return', () => {
  let bill1, bill2, partyId;
  test('bill with udhaar: exact total and khata', async () => {
    const prev = data(await staff('post', '/invoices/preview', { lines: [haar], customer: ram }));
    expect(prev.total).toBe(10974700);
    bill1 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'cash', amount: '50000' }] }));
    expect(bill1.number).toMatch(/^20\d\d\/001$/);
    const b = data(await owner('get', `/invoices/${bill1.id}`));
    expect(b.bill.udhaar).toBe(10974700 - 5000000);
    expect(b.bill.staff).toBe('Staff');
    partyId = String(b.bill.party_id);
    expect(await balance(partyId)).toBe(5974700);
    bill2 = data(await staff('post', '/invoices', { lines: [{ ...haar, gross: '1.000', stone: '', hallmark: '' }], customer: ram }));
  });
  test('one payment shared across two bills (auto: oldest first) with reference', async () => {
    const p = data(await staff('post', '/payments', { party_id: partyId, mode: 'upi', amount: '60000', reference: 'UTR123', auto_allocate: true }));
    expect(p.allocations).toHaveLength(2);
    expect(p.allocations[0].amount).toBe(5974700);
    const open = data(await owner('get', `/parties/${partyId}`)).openBills;
    expect(open).toHaveLength(1);
    const list = await owner('get', '/payments?source=khata');
    expect(list.body.data[0].reference).toBe('UTR123');
    // later payment blocks cancelling / deleting bill1
    expect((await owner('post', `/invoices/${bill1.id}/cancel`, { reason: 'x' })).status).toBe(400);
    expect((await owner('delete', `/invoices/${bill1.id}`, { confirm: 'DELETE' })).status).toBe(400);
    // owner corrects the payment: amount down, re-allocated
    data(await owner('put', `/payments/${p.id}`, { amount: '1000', mode: 'upi', auto_allocate: true }));
    expect(data(await owner('get', `/parties/${partyId}`)).openBills).toHaveLength(2);
    data(await owner('delete', `/payments/${p.id}`, { confirm: 'DELETE' }));
  });
  test('typed allocation over the open amount is refused', async () => {
    const r = await staff('post', '/payments', { party_id: partyId, mode: 'cash', amount: '100000', allocations: [{ invoice_id: bill1.id, amount: '99999' }] });
    expect(r.status).toBe(400);
  });
  test('owner edits a bill (any day by default); staff cannot', async () => {
    expect((await staff('put', `/invoices/${bill2.id}`, { lines: [haar], customer: ram })).status).toBe(403);
    data(await owner('put', `/invoices/${bill2.id}`, { lines: [{ ...haar, gross: '2.000' }], customer: ram }));
    const b = data(await owner('get', `/invoices/${bill2.id}`)).bill;
    expect(b.edited_at).toBeTruthy();
    // edit window: 0 days means only same-day bills
    data(await owner('put', '/settings', { bill: { edit_days: 0 } }));
  });
  test('cancel reverses khata; delete removes everything and keeps an audit copy', async () => {
    const before = await balance(partyId);
    data(await owner('post', `/invoices/${bill2.id}/cancel`, { reason: 'galti' }));
    const b2 = data(await owner('get', `/invoices/${bill2.id}`)).bill;
    expect(before - (await balance(partyId))).toBe(b2.udhaar);
    const b3 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }));
    expect((await owner('delete', `/invoices/${b3.id}`, {})).status).toBe(400); // needs DELETE typed
    data(await owner('delete', `/invoices/${b3.id}`, { confirm: 'DELETE' }));
    expect(await Invoice.exists({ _id: b3.id })).toBeNull();
    const a = data(await owner('get', '/audit?action=bill_delete'));
    expect(a[0].detail.bill.number).toBe(b3.number);
    // b3 was the newest bill: the next one takes its number again
    const b4 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }));
    expect(b4.number).toBe(b3.number);
    // an older bill deleted keeps its gap (bills already given out keep their numbers)
    const b5 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }));
    data(await owner('delete', `/invoices/${b4.id}`, { confirm: 'DELETE' }));
    const b6 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }));
    expect(b6.number).not.toBe(b4.number);
    expect(b6.number).not.toBe(b5.number);
  });
  test('one discount for the whole bill is split over the lines by amount', async () => {
    const two = { lines: [haar, { ...haar, gross: '3.000' }], customer: ram };
    const before = data(await staff('post', '/invoices/preview', { ...two, discount: '0' }));
    const p = data(await staff('post', '/invoices/preview', { ...two, discount: '999.99' }));
    expect(p.lines.reduce((s, l) => s + l.discount, 0)).toBe(99999);
    expect(p.taxable).toBe(before.taxable - 99999);
    expect(p.lines[0].discount).toBeGreaterThan(p.lines[1].discount); // bigger line, bigger share
    expect((await staff('post', '/invoices/preview', { ...two, discount: String(before.taxable) })).status).toBe(400); // far more than the bill
    expect((await owner('post', '/invoices/preview', { ...two, discount: String(before.taxable / 100 + 1) })).status).toBe(400);
  });
  test('chandi: one rate whatever purity comes in; brand kept for the print', async () => {
    const p = data(
      await staff('post', '/invoices/preview', { lines: [{ metal: 'silver', purity: '925', brand: 'Sill', gross: '10.000', making: '0' }], customer: ram }),
    );
    expect(p.lines[0].purity).toBe('999');
    expect(p.lines[0].brand).toBe('Sill');
    expect(p.lines[0].rate).toBe(12000);
  });
  test('sales return makes a credit note and reverses khata', async () => {
    const b = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }));
    const before = await balance(partyId);
    const cn = data(await owner('post', `/invoices/${b.id}/return`, { reason: 'pasand nahi', payments: [{ mode: 'upi', amount: '109747' }] }));
    expect(cn.number).toMatch(/^CN\//);
    expect(await balance(partyId)).toBe(before);
    expect(data(await owner('get', `/invoices/${b.id}`)).bill.status).toBe('returned');
  });
  test('part return: one line back, rest stays; then the rest; notes add up to the bill', async () => {
    data(await staff('post', '/stock', { metal: 'gold', purity: '22K', item: 'Ring', gross: '3.000', huid: 'ZX12CV' }));
    const ring = { ...haar, gross: '3.000', stone: '', hallmark: '', desc: 'Ring', huid: 'ZX12CV' };
    const b = data(await staff('post', '/invoices', { lines: [haar, ring], customer: ram, payments: [{ mode: 'cash', amount: '20000' }] }));
    const v = data(await owner('get', `/invoices/${b.id}`));
    const bill = v.bill,
      ringAmt = bill.data.calc.lines[1].amount;
    expect(v.open).toBe(bill.udhaar);
    const before = await balance(partyId);
    // refund more than paid is refused
    expect((await owner('post', `/invoices/${b.id}/return`, { reason: 'x', lines: [1], payments: [{ mode: 'cash', amount: '30000' }] })).status).toBe(400);
    const cn1 = data(await owner('post', `/invoices/${b.id}/return`, { reason: 'size chhota', lines: [1], payments: [{ mode: 'cash', amount: '5000' }] }));
    const n1 = data(await owner('get', `/credit-notes/${cn1.id}`)).creditNote;
    expect(n1.taxable).toBe(ringAmt);
    expect(n1.total).toBe(Math.round((ringAmt + n1.cgst + n1.sgst) / 100) * 100);
    expect(n1.data.lines).toEqual([1]);
    const v2 = data(await owner('get', `/invoices/${b.id}`));
    expect(v2.bill.status).toBe('active');
    expect(v2.bill.returned_lines).toEqual([1]);
    expect(v2.creditNotes).toHaveLength(1);
    expect(v2.open).toBe(bill.udhaar - (n1.total - 500000)); // kept credit lowers this bill's udhaar
    expect(v2.refundable).toBe(2000000 - 500000);
    expect(await balance(partyId)).toBe(before - (n1.total - 500000));
    expect(data(await staff('get', '/stock/huid/ZX12CV')).status).toBe('in');
    // bill with a credit note cannot be edited or cancelled; same line twice is refused
    expect((await owner('put', `/invoices/${b.id}`, { lines: [haar], customer: ram })).status).toBe(400);
    expect((await owner('post', `/invoices/${b.id}/cancel`, { reason: 'x' })).status).toBe(400);
    expect((await owner('post', `/invoices/${b.id}/return`, { reason: 'x', lines: [1] })).status).toBe(400);
    const cn2 = data(await owner('post', `/invoices/${b.id}/return`, { reason: 'poora wapas' }));
    const n2 = data(await owner('get', `/credit-notes/${cn2.id}`)).creditNote;
    expect(n1.total + n2.total).toBe(bill.total);
    expect(n1.cgst + n2.cgst).toBe(bill.cgst);
    const v3 = data(await owner('get', `/invoices/${b.id}`));
    expect(v3.bill.status).toBe('returned');
    expect(v3.open).toBe(0);
    expect(await balance(partyId)).toBe(before - bill.udhaar - 1500000); // whole bill reversed; ₹15,000 cash kept as credit
  });
  test('269ST: ₹2 lakh cash from one person in a day is refused', async () => {
    const r = await staff('post', '/invoices', {
      lines: [{ ...haar, gross: '20.000' }],
      customer: { ...ram, pan: 'ABCDE1234F' },
      payments: [{ mode: 'cash', amount: '200000' }],
    });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/269ST/);
  });
  test('PAN needed above the limit (cash by default, or bill total); staff discount limit', async () => {
    data(await owner('put', '/settings', { rules: { pan_limit: 1000000 } })); // ₹10,000
    const big = { lines: [{ ...haar, gross: '20.000' }], customer: ram };
    expect((await staff('post', '/invoices', { ...big, payments: [{ mode: 'cash', amount: '15000' }] })).body.error.message).toMatch(
      /cash par customer ka PAN/,
    );
    data(await owner('put', '/settings', { rules: { pan_basis: 'bill' } }));
    expect((await staff('post', '/invoices', { ...big, payments: [{ mode: 'upi', amount: '15000' }] })).body.error.message).toMatch(
      /bade bill par customer ka PAN/,
    );
    data(await owner('put', '/settings', { rules: { pan_limit: 20000000, pan_basis: 'cash' } }));
    expect((await staff('post', '/invoices', { lines: [{ ...haar, discount: '5000' }], customer: ram })).status).toBe(403);
  });
});

describe('quotation, purchase, advance, stock', () => {
  test('quotation: reject, reopen, convert at today rate', async () => {
    const q = data(await staff('post', '/invoices', { kind: 'quotation', lines: [haar], customer: ram }));
    expect(q.number).toMatch(/^QT\//);
    data(await staff('post', `/invoices/${q.id}/quote-status`, { status: 'rejected' }));
    let list = await owner('get', '/invoices?kind=quotation');
    expect(list.body.data[0].quote_state).toBe('rejected');
    data(await staff('post', `/invoices/${q.id}/quote-status`, { status: 'open' }));
    const inv = data(await staff('post', `/invoices/${q.id}/convert`, { payments: [{ mode: 'upi', amount: '109747' }] }));
    expect(data(await owner('get', `/invoices/${inv.id}`)).bill.from_quotation).toBe(q.id);
    list = await owner('get', '/invoices?kind=quotation');
    expect(list.body.data[0].quote_state).toBe('accepted');
  });
  test('rejected or expired quotation converts only with owner override', async () => {
    const q = data(await staff('post', '/invoices', { kind: 'quotation', lines: [haar], customer: ram }));
    data(await staff('post', `/invoices/${q.id}/quote-status`, { status: 'rejected' }));
    const r = await staff('post', `/invoices/${q.id}/convert`, { override: true });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('quote_closed');
    const inv = data(await owner('post', `/invoices/${q.id}/convert`, { override: true, payments: [{ mode: 'upi', amount: '109747' }] }));
    expect(inv.number).toMatch(/^GLGS|\//);
  });
  test('signature: only a PNG picture is saved; an older bill prints the current signature', async () => {
    expect((await owner('put', '/settings', { shop: { signature: 'javascript:alert(1)' } })).status).toBe(400);
    expect((await owner('put', '/settings', { shop: { signature: 'data:image/svg+xml;base64,PHN2Zz4=' } })).status).toBe(400);
    const bill = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'card', amount: '1000' }] }));
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    data(await owner('put', '/settings', { shop: { signature: png } }));
    clearSettingsCache();
    const s = data(await owner('get', `/invoices/${bill.id}`)).settings;
    expect(s.shop.signature).toBe(png);
    expect(s.bill.stamp).toBe(true);
    data(await owner('put', '/settings', { shop: { signature: '' } }));
  });
  test('bill keeps the shop details it was made with; register filters', async () => {
    const bill = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'card', amount: '1000' }] }));
    const old = data(await owner('get', '/settings'));
    data(await owner('put', '/settings', { shop: { ...old.shop, name: 'Naya Naam' } }));
    expect(data(await owner('get', '/settings')).shop.name).toBe('Naya Naam');
    // the audit log keeps only the changed field, not the whole form
    const [log] = data(await owner('get', '/audit?action=settings_update&limit=1'));
    expect(log.detail).toEqual({ 'shop.name': { from: old.shop.name, to: 'Naya Naam' } });
    expect(data(await owner('get', `/invoices/${bill.id}`)).settings.shop.name).toBe(old.shop.name);
    // the shop details are stored once per version, the bill keeps only the id (not a copy each)
    const bill2 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'card', amount: '1000' }] }));
    const [d1, d2] = await Promise.all([bill.id, bill2.id].map(i => Invoice.findById(i).lean()));
    expect(d1.data.snapshot).toBeUndefined();
    expect(d1.data.snap).toBeTruthy();
    expect(d2.data.snap).not.toBe(d1.data.snap);
    expect(data(await owner('get', `/invoices/${bill2.id}`)).settings.shop.name).toBe('Naya Naam');
    data(await owner('put', '/settings', { shop: old.shop }));
    clearSettingsCache();
    const bill3 = data(await staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'card', amount: '1000' }] }));
    expect((await Invoice.findById(bill3.id).lean()).data.snap).toBe(d1.data.snap);
    const byMode = data(await owner('get', '/invoices?mode=card'));
    expect(byMode.map(b => b.id)).toContain(bill.id);
    expect(data(await owner('get', '/invoices?metal=silver')).map(b => b.id)).not.toContain(bill.id);
    const b = data(await owner('get', `/invoices/${bill.id}`)).bill;
    expect(data(await owner('get', `/invoices?q=${b.total / 100}`)).map(x => x.id)).toContain(bill.id);
  });
  test('old gold purchase voucher', async () => {
    const pv = data(
      await staff('post', '/purchases', {
        name: 'Sita',
        mobile: '9876500001',
        lines: [{ metal: 'gold', gross: '8.000', purity: '91.6', cut: '2' }],
        payments: [{ mode: 'cash', amount: '50000' }],
      }),
    );
    const p = data(await owner('get', `/purchases/${pv.id}`)).purchase;
    expect(p.total).toBe(7827800); // 24K board 10900/g: value 78,277.70 (same as the calc test), rounded to the rupee
    expect(p.data.lines[0].fine_mg).toBe(7328);
  });
  test('advance with rate fix used in a bill, then cannot be deleted', async () => {
    const a = data(await staff('post', '/advances', { customer: ram, amount: '20000', mode: 'upi', fix: true, metal: 'gold', purity: '22K' }));
    const st = data(await owner('get', `/advances/${a.id}`));
    expect(st.weight_mg).toBe(2000);
    data(await owner('put', '/rates', { gold: { '22K': '10500' } }));
    const bill = data(
      await staff('post', '/invoices', {
        lines: [{ ...haar, gross: '2.000', stone: '', hallmark: '', fixed: true }],
        customer: ram,
        advance: { id: a.id, amount: '20000' },
      }),
    );
    const b = data(await owner('get', `/invoices/${bill.id}`));
    expect(b.bill.data.calc.lines[0].rate).toBe(1000000); // fixed rate, not today's 10500
    expect(b.payments.some(p => p.mode === 'advance')).toBe(true);
    expect((await owner('delete', `/advances/${a.id}`, { confirm: 'DELETE' })).status).toBe(400);
    data(await owner('put', '/rates', { gold: { '22K': '10000' } }));
  });
  test('stock piece sold by HUID, back on cancel, with movement history', async () => {
    const s = data(await staff('post', '/stock', { metal: 'gold', purity: '22K', item: 'Ring', gross: '3.000', huid: 'AB12CD' }));
    expect(data(await staff('get', '/stock/huid/ab12cd')).item).toBe('Ring');
    const bill = data(
      await staff('post', '/invoices', { lines: [{ ...haar, gross: '3.000', huid: 'AB12CD' }], customer: ram, payments: [{ mode: 'upi', amount: '32997' }] }),
    );
    expect((await staff('get', '/stock/huid/AB12CD')).status).toBe(409);
    data(await owner('post', `/invoices/${bill.id}/cancel`, { reason: 'galat' }));
    expect(data(await staff('get', '/stock/huid/AB12CD')).status).toBe('in');
    const mv = data(await owner('get', `/stock/movements?stock_id=${s.id}`));
    expect(mv.map(m => m.kind).reverse()).toEqual(['add', 'sold', 'bill_cancel']);
    data(await staff('post', `/stock/${s.id}/approval`, { name: 'Gita', mobile: '9876500002' }));
    data(await staff('post', `/stock/${s.id}/back`));
    const body = { metal: 'gold', purity: '22K', item: 'Ring', gross: '3.100', huid: 'AB12CD' };
    expect((await owner('put', `/stock/${s.id}`, body)).status).toBe(400); // reason needed
    data(await owner('put', `/stock/${s.id}`, { ...body, reason: 'wajan galat tha' }));
    const au = data(await owner('get', '/audit?action=stock_edit'));
    expect(au[0].detail.before.gross_mg).toBe(3000);
    const lb = data(await staff('get', `/stock/labels?ids=${s.id}`));
    expect(lb.rows[0].qr).toMatch(/^data:image/);
  });
});

describe('udhaar diary, girvi, karigar, import', () => {
  test('udhaar list, promise, followups', async () => {
    const p = await Party.findOne({ mobile: ram.mobile }).lean();
    data(await staff('post', `/udhaar/${p._id}/followups`, { kind: 'promise', promise_date: addDays(todayIST(), 10), promise_amount: '1000' }));
    expect((await staff('post', `/udhaar/${p._id}/followups`, { kind: 'promise', promise_date: '2000-01-01' })).status).toBe(400);
    const list = data(await staff('get', '/udhaar'));
    const me = list.find(u => u.mobile === ram.mobile);
    expect(me.balance).toBe(await balance(String(p._id)));
    expect(me.next).toBe('wait');
    const sum = data(await staff('get', '/udhaar/summary'));
    expect(sum.parties).toBeGreaterThan(0);
  });
  test('import old udhaar + girvi (dry run, commit, undo)', async () => {
    const csv =
      'Party ka naam,Mobile,Gaon,Baaki,Kisko,Date,Bill,Note\nShyam,9876500003,Basti,25000,Dukaan ko,15-03-2025,12,old\nBad,123,x,abc,kisi ko,99-99-2025,,';
    const dry = data(await owner('post', '/imports/udhaar', { csv }));
    expect(dry.ok).toBe(1);
    expect(dry.bad).toBe(1);
    expect((await owner('post', '/imports/udhaar', { csv, commit: true })).status).toBe(400);
    const good = data(await owner('post', '/imports/udhaar', { csv: csv.split('\n').slice(0, 2).join('\n'), commit: true }));
    expect(good.batch).toBeTruthy();
    const g =
      'No,Naam,Mobile,Pata,Date,Saamaan,Metal,Gross,Net,Mool,Rate,Jama,Haalat,Note\nG-1,Sita,9876500004,Basti,10-01-2025,Chain,Gold 22K,12.5,12.1,40000,2,0,Chalu,';
    const gb = data(await owner('post', '/imports/girvi', { csv: g, commit: true }));
    const batches = data(await owner('get', '/imports/batches'));
    expect(batches).toHaveLength(2);
    data(await owner('post', `/imports/batches/${good.batch}/undo`));
    expect(await LedgerEntry.countDocuments({ import_batch: good.batch })).toBe(0);
    expect(gb.batch).toBeTruthy();
  });
  test('girvi: jama, then release must match the due; new girvi off by default', async () => {
    const [gv] = data(await staff('get', '/girvi?q=G-1'));
    expect(gv.interest).toBeGreaterThan(0);
    data(await staff('post', `/girvi/${gv.id}/jama`, { amount: '1000', mode: 'cash' }));
    const now = data(await staff('get', `/girvi/${gv.id}`)).girvi;
    expect((await staff('post', `/girvi/${gv.id}/release`, { amount: '1', mode: 'cash' })).status).toBe(400);
    expect((await staff('post', `/girvi/${gv.id}/release`, { amount: (now.due - 100) / 100, waive: 1, mode: 'cash' })).status).toBe(403);
    data(await staff('post', `/girvi/${gv.id}/release`, { amount: now.due / 100, mode: 'cash' }));
    expect(
      (
        await owner('post', '/girvi', {
          name: 'X',
          mobile: '9876500009',
          item: 'Chain',
          metal: 'Gold',
          gross: '5',
          principal: '10000',
          rate: '2',
          mode: 'cash',
        })
      ).status,
    ).toBe(403);
    data(await owner('put', '/settings', { girvi: { allow_new: true } }));
    clearSettingsCache();
    const ng = data(
      await owner('post', '/girvi', {
        name: 'X',
        mobile: '9876500009',
        village: 'Sonpur',
        item: 'Chain',
        metal: 'Gold',
        gross: '5',
        principal: '10000',
        rate: '2',
        mode: 'cash',
      }),
    );
    expect(ng.number).toMatch(/^GV\//);
    // the girvi list carries the grahak's gaon (for the gaon filter / gaon-wise register)
    expect(data(await staff('get', '/girvi?q=9876500009')).map(g => g.village)).toEqual(['Sonpur']);
  });
  test('karigar khata', async () => {
    const k = data(await staff('post', '/karigars', { name: 'Mohan' }));
    data(await staff('post', `/karigars/${k.id}/txns`, { kind: 'issue', metal: 'gold', gross: '10', purity: '99.5' }));
    data(await staff('post', `/karigars/${k.id}/txns`, { kind: 'receive', metal: 'gold', gross: '10.5', purity: '91.6', wastage: '0.3', labour: '2000' }));
    const kk = data(await staff('get', `/karigars/${k.id}`));
    expect(kk.balance.gold_mg).toBe(9950 - 9618 - 300);
    expect(kk.balance.money).toBe(200000);
  });
});

describe('owner issue list: hand udhaar, jama on old udhaar, rate history delete, party filters', () => {
  const shyam = { name: 'Shyam Lal', mobile: '9811122233', address: 'Rampur, Basti', village: 'Rampur' };
  let pid, e1, e2;
  test('udhaar added by hand is an open item; jama goes oldest first and lowers each one', async () => {
    const today = todayIST();
    e1 = data(await staff('post', '/udhaar', { ...shyam, amount: '3000', date: addDays(today, -40), bill_no: 'R-11' }));
    pid = e1.party_id;
    e2 = data(await staff('post', '/udhaar', { party_id: pid, amount: '2000', date: addDays(today, -10), bill_no: 'R-12' }));
    expect((await staff('post', '/udhaar', { party_id: pid, amount: '100', date: addDays(today, 1) })).status).toBe(400);
    expect((await ca('post', '/udhaar', { party_id: pid, amount: '100' })).status).toBe(403);
    let open = data(await owner('get', `/parties/${pid}`)).openBills;
    expect(open.map(b => [b.kind, b.number, b.open_amount])).toEqual([
      ['opening', 'R-11', 300000],
      ['opening', 'R-12', 200000],
    ]);
    const p = data(await staff('post', '/payments', { party_id: pid, mode: 'upi', amount: '3500', auto_allocate: true }));
    expect(p.allocations.map(a => [a.number, a.amount])).toEqual([
      ['R-11', 300000],
      ['R-12', 50000],
    ]);
    open = data(await owner('get', `/parties/${pid}`)).openBills;
    expect(open.map(b => [b.number, b.open_amount])).toEqual([['R-12', 150000]]);
    // choose the entry by hand
    data(await staff('post', '/payments', { party_id: pid, mode: 'cash', amount: '500', invoice_id: e2.id }));
    expect(data(await owner('get', `/parties/${pid}`)).openBills[0].open_amount).toBe(100000);
    expect(await balance(pid)).toBe(100000);
    // an entry with jama cannot be deleted; a fresh one can (owner, DELETE typed)
    expect((await owner('delete', `/udhaar/entry/${e1.id}`, { confirm: 'DELETE' })).status).toBe(400);
    const e3 = data(await staff('post', '/udhaar', { party_id: pid, amount: '50' }));
    expect((await staff('delete', `/udhaar/entry/${e3.id}`, { confirm: 'DELETE' })).status).toBe(403);
    data(await owner('delete', `/udhaar/entry/${e3.id}`, { confirm: 'DELETE' }));
    expect(await balance(pid)).toBe(100000);
  });
  test('party list filters: gaon, type, udhaar baaki, search by pata', async () => {
    const byVillage = await owner('get', '/parties?village=rampur');
    expect(byVillage.body.data.map(p => p.name)).toEqual(['Shyam Lal']);
    expect(byVillage.body.meta.villages).toContain('Rampur');
    expect((await owner('get', '/parties?has=udhaar')).body.data.some(p => p.id === pid)).toBe(true);
    expect((await owner('get', '/parties?kind=karigar')).body.data.some(p => p.id === pid)).toBe(false);
    expect((await owner('get', '/parties?kind=customer')).body.data.some(p => p.id === pid)).toBe(true);
    expect((await owner('get', '/parties?q=Rampur')).body.data.some(p => p.id === pid)).toBe(true);
    expect(data(await owner('get', '/udhaar')).find(u => u.id === pid).village).toBe('Rampur');
    data(await owner('patch', `/parties/${pid}`, { name: shyam.name, mobile: shyam.mobile, kind: 'karigar' }));
    expect((await owner('get', '/parties?kind=karigar')).body.data.map(p => p.id)).toEqual([pid]);
  });
  test('rate history: owner deletes a wrong latest entry and the board goes back', async () => {
    data(await owner('put', '/rates', { gold: { '18K': '8000' } }));
    data(await owner('put', '/rates', { gold: { '18K': '8100' } }));
    const [wrong] = data(await owner('get', '/rates/history?metal=gold&purity=18K'));
    expect(wrong.paise_per_g).toBe(810000);
    expect((await staff('delete', `/rates/history/${wrong._id}`, { confirm: 'DELETE' })).status).toBe(403);
    expect((await owner('delete', `/rates/history/${wrong._id}`, {})).status).toBe(400);
    expect(data(await owner('delete', `/rates/history/${wrong._id}`, { confirm: 'DELETE' })).reverted).toBe(true);
    const board = data(await owner('get', '/rates')).rates.find(r => r.metal === 'gold' && r.purity === '18K');
    expect(board.paise_per_g).toBe(800000);
  });
});

describe('reports, dashboard, search, audit, safety', () => {
  test('every report runs, as JSON and CSV', async () => {
    const { reports } = data(await ca('get', '/reports'));
    expect(reports).toHaveLength(15);
    for (const r of reports) {
      const rep = data(await ca('get', `/reports/${r.name}?from=2000-01-01&to=2099-12-31`));
      expect(rep.sections.length).toBeGreaterThan(0);
      const csv = await ca('get', `/reports/${r.name}?format=csv&from=2000-01-01&to=2099-12-31`);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/csv/);
    }
    const staffRep = data(await ca('get', '/reports/staff?from=2000-01-01&to=2099-12-31'));
    expect(staffRep.sections[0].rows.map(r => r[0])).toContain('Staff');
  });
  test('dashboard with a date range, backup alert for owner only', async () => {
    const d = data(await owner('get', '/dashboard?from=2000-01-01&to=2099-12-31'));
    expect(d.sale.n).toBeGreaterThan(0);
    expect(d.backup.alert).toBeTruthy(); // no backup yet
    expect(d.entries.length).toBeGreaterThan(0);
    expect(d.sold.gold_mg).toBeGreaterThan(0);
    expect(d.recent.length).toBeGreaterThan(0);
    expect(d.topUdhaar.length).toBeGreaterThan(0);
    expect(typeof d.openQuotes).toBe('number');
    expect(data(await staff('get', '/dashboard')).backup).toBeNull();
  });
  test('din band: the counted cash is saved and the next day starts from it; CA cannot close', async () => {
    const t = todayIST();
    const g = data(await owner('get', `/dashboard?from=${t}&to=${t}`)).galla;
    expect(g.in).toBeGreaterThan(0); // the bills above took cash today
    expect((await ca('post', '/dashboard/close', { counted: '100' })).status).toBe(403);
    expect((await staff('post', '/dashboard/close', { counted: 'abc' })).status).toBe(400);
    expect((await staff('post', '/dashboard/close', { date: addDays(t, 1), counted: '100' })).status).toBe(400);
    const c = data(await staff('post', '/dashboard/close', { counted: '1234.50' }));
    expect(c.close).toMatchObject({ counted: 123450, expected: g.expected });
    // counting again replaces the count; tomorrow's morning cash is today's count
    data(await staff('post', '/dashboard/close', { counted: '1000' }));
    const next = data(await owner('get', `/dashboard?from=${addDays(t, 1)}&to=${addDays(t, 1)}`)).galla;
    expect(next).toMatchObject({ opening: 100000, openFrom: t, expected: 100000 });
  });
  test('kharcha: cash out with a note lowers the galla; CA cannot write it; owner can delete it', async () => {
    const t = todayIST();
    const before = data(await owner('get', `/dashboard?from=${t}&to=${t}`)).galla;
    expect((await staff('post', '/kharcha', { amount: '150', mode: 'cash' })).status).toBe(400); // no note
    expect((await ca('post', '/kharcha', { amount: '150', mode: 'cash', note: 'chai' })).status).toBe(403);
    const k = data(await staff('post', '/kharcha', { amount: '150', mode: 'cash', note: 'chai' }));
    expect(k.number).toMatch(/^KH\//);
    const after = data(await owner('get', `/dashboard?from=${t}&to=${t}`));
    expect(after.galla.out - before.out).toBe(15000);
    expect(after.entries.find(e => e.id === k.id)).toMatchObject({ source: 'kharcha', note: 'chai', direction: 'out' });
    expect((await staff('delete', `/payments/${k.id}`, { confirm: 'DELETE' })).status).toBe(403);
    data(await owner('delete', `/payments/${k.id}`, { confirm: 'DELETE' }));
    expect(data(await owner('get', `/dashboard?from=${t}&to=${t}`)).galla.out).toBe(before.out);
  });
  test('search finds bill by number, party by mobile, stock by HUID', async () => {
    const s = data(await staff('get', '/search?q=9876543210'));
    expect(s.groups.map(g => g.kind)).toContain('party');
    expect(data(await staff('get', '/search?q=AB12CD')).groups.map(g => g.kind)).toContain('stock');
  });
  test('idempotency key: the same save twice makes one bill', async () => {
    const send = () =>
      staff('post', '/invoices', { lines: [haar], customer: ram, payments: [{ mode: 'upi', amount: '109747' }] }).set('Idempotency-Key', 'k-1');
    const a = data(await send());
    const b = await send();
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.body.data.number).toBe(a.number);
    expect(await Invoice.countDocuments({ number: a.number })).toBe(1);
  });
  test('maintenance mode: only owner gets in', async () => {
    data(await owner('put', '/settings', { system: { maintenance: true } }));
    clearSettingsCache();
    expect((await staff('get', '/dashboard')).status).toBe(503);
    expect((await owner('get', '/dashboard')).status).toBe(200);
    data(await owner('put', '/settings', { system: { maintenance: false } }));
    clearSettingsCache();
  });
  test('audit filters', async () => {
    const r = await owner('get', '/audit?action=invoice_create&limit=5');
    expect(r.body.data.every(a => a.action === 'invoice_create')).toBe(true);
    expect(r.body.meta.actions).toContain('rate_update');
    expect((await staff('get', '/audit')).status).toBe(403);
  });
  test('backup, then restore brings the data back exactly', async () => {
    const before = await Invoice.countDocuments();
    const b = data(await owner('post', '/backups'));
    expect(b.rows).toBeGreaterThan(10);
    const file = backupPath(b.name);
    await Invoice.deleteMany({});
    await restoreBackup(file);
    expect(await Invoice.countDocuments()).toBe(before);
    expect(data(await owner('get', '/backups')).alert).toBeNull();
    const dl = await owner('get', `/backups/${b.name}`);
    expect(dl.status).toBe(200);
    expect((await owner('get', '/backups/..%2F..%2Fetc%2Fpasswd')).status).toBe(404);
    fs.rmSync('test-backups', { recursive: true, force: true });
  });
});
