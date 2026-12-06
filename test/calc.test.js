import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBill, oldLine, saleLine, inWords, fmtMoney, fyLabel, aging, girviInterest, toMg, karigarBalance, udhaarNext } from '../shared/calc.js';

test('22K haar, no wastage on new gold: 1,09,747', () => {
  const b = computeBill({
    lines: [{ metal: 'gold', purity: '22K', gross: '10.000', rate: 1000000, wastage: '2', making: '500', makingType: 'per_g', stone: '1500', hallmark: '50' }],
  });
  assert.equal(b.lines[0].metal, 10000000);
  assert.equal(b.lines[0].wastage, undefined); // ignored even if sent
  assert.equal(b.lines[0].making, 500000);
  assert.equal(b.taxable, 10655000);
  assert.equal(b.cgst, 159825);
  assert.equal(b.total, 10974700);
});

test('IGST for other state', () => {
  const b = computeBill({ interState: true, lines: [{ metal: 'gold', purity: '22K', gross: '10', rate: 1000000 }] });
  assert.equal(b.igst, 300000);
  assert.equal(b.cgst, 0);
});

test('silver payal example: 6,750 before GST', () => {
  const l = saleLine({ metal: 'silver', purity: '925', gross: '50.000', rate: 12000, making: '15' });
  assert.equal(l.amount, 675000);
});

test('old gold % cut: 78,277.70', () => {
  const o = oldLine({ metal: 'gold', gross: '8.000', purity: '91.6', rate: 1090000, cut: '2' });
  assert.equal(o.fine_mg, 7328);
  assert.equal(o.value, 7827770);
});

test('old gold gram cut: fine 7.145 g', () => {
  const o = oldLine({ metal: 'gold', gross: '8.000', purity: '91.6', rate: 1090000, cutType: 'g', cut: '0.200' });
  assert.equal(o.fine_mg, 7145);
});

test('exchange + split payment leaves udhaar', () => {
  const b = computeBill({
    lines: [{ metal: 'gold', purity: '22K', gross: '10', rate: 1000000 }],
    oldLines: [{ metal: 'gold', gross: '8', purity: '91.6', rate: 1090000, cut: '2' }],
    payments: [
      { mode: 'cash', amount: '10000' },
      { mode: 'upi', amount: '5000' },
    ],
  });
  assert.equal(b.oldValue, 7827800);
  assert.equal(b.payable, b.total - 7827800);
  assert.equal(b.udhaar, b.payable - 1500000);
  assert.throws(() => computeBill({ lines: [{ metal: 'gold', gross: '1', rate: 100 }], payments: [{ mode: 'cash', amount: '999' }] }), /zyada/);
});

test('helpers', () => {
  assert.equal(fmtMoney(11026200), '1,10,262.00');
  assert.equal(inWords(11026200), 'One Lakh Ten Thousand Two Hundred Sixty Two Rupees Only');
  assert.equal(fyLabel('2026-12-05'), '26-27');
  assert.equal(fyLabel('2027-03-31'), '26-27');
  assert.equal(toMg('10.25'), 10250);
  assert.throws(() => toMg('abc'));
  const a = aging(
    [
      { date: '2026-01-01', debit: 1000, credit: 0 },
      { date: '2026-12-01', debit: 500, credit: 0, due_date: '2026-12-03' },
      { date: '2026-12-02', debit: 0, credit: 1200 },
    ],
    '2026-12-05',
  );
  assert.deepEqual(a.buckets, { '0-30': 300, '31-60': 0, '61-90': 0, '90+': 0 });
  assert.equal(a.overdue, true);
  assert.equal(girviInterest({ principal: 4000000, rateBp: 200, from: '2025-01-10', to: '2025-03-10' }).interest, 160000);
});

test('girvi interest methods', () => {
  const base = { principal: 4000000, rateBp: 200, from: '2025-01-10' };
  // started month: 10 Jan -> 11 Mar = 3 months
  assert.equal(girviInterest({ ...base, to: '2025-03-11' }).months, 3);
  assert.equal(girviInterest({ ...base, to: '2025-01-10' }).interest, 80000); // min 1 month
  // day-wise: 60 days at 2%/month = 4% of 40,000 = 1,600
  assert.equal(girviInterest({ ...base, to: '2025-03-11', method: 'day', minMonths: 0 }).interest, 160000);
  // compound after 12 months: 14 months = 12m (9,600 added) + 2m on 49,600 = 1,984
  const c = girviInterest({ ...base, to: '2026-03-10', method: 'compound' });
  assert.equal(c.months, 14);
  assert.equal(c.interest, 960000 + 198400);
  assert.equal(girviInterest({ ...base, to: '2025-03-10', paid: 100000 }).due, 4060000);
});

test('karigar: 10 g 24K diya, 9.5 g fine + 0.3 g wastage wapas, labour 2000 me se 1500 diya', () => {
  const b = karigarBalance([
    { kind: 'issue', metal: 'gold', fine_mg: 10000 },
    { kind: 'receive', metal: 'gold', fine_mg: 9500, wastage_mg: 300, labour: 200000 },
    { kind: 'pay', amount: 150000 },
    { kind: 'issue', metal: 'gold', fine_mg: 5000, cancelled: 1 },
  ]);
  assert.deepEqual(b, { gold_mg: 200, silver_mg: 0, money: 50000 });
});

test('udhaar: kab yaad dilana hai, vaada toota ya nibha', () => {
  const base = { balance: 500000, overdue: true, today: '2026-12-05', everyDays: 7 };
  assert.equal(udhaarNext({ ...base, balance: 0 }), 'ok'); // kuch baaki nahi
  assert.equal(udhaarNext({ ...base, overdue: false }), 'ok'); // abhi due nahi
  assert.equal(udhaarNext({ ...base, lastReminder: null }), 'remind'); // kabhi yaad nahi dilaya
  assert.equal(udhaarNext({ ...base, lastReminder: '2026-12-01' }), 'ok'); // 4 din pehle dilaya
  assert.equal(udhaarNext({ ...base, lastReminder: '2026-11-28' }), 'remind'); // 7 din ho gaye
  const promise = { date: '2026-11-30', promise_date: '2026-12-04', promise_amount: 200000 };
  assert.equal(udhaarNext({ ...base, promise, paidSince: 0 }), 'promise_broken');
  assert.equal(udhaarNext({ ...base, promise, paidSince: 100000 }), 'promise_broken'); // aadha hi diya
  assert.equal(udhaarNext({ ...base, promise, paidSince: 200000, lastReminder: '2026-12-03' }), 'ok'); // vaada nibhaya
  assert.equal(udhaarNext({ ...base, promise: { ...promise, promise_date: '2026-12-05' } }), 'promise_today');
  assert.equal(udhaarNext({ ...base, promise: { ...promise, promise_date: '2026-12-20' } }), 'wait');
  assert.equal(udhaarNext({ ...base, promise: { ...promise, promise_amount: 0 }, paidSince: 100 }), 'remind'); // koi bhi paisa = vaada nibha
});
