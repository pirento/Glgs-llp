// Pure calculation engine. Money = integer paise, weight = integer milligram,
// percentages = basis points (1% = 100). No floats touch money.

export const PURITY_BP = { '24K': 9990, '22K': 9160, '18K': 7500, '14K': 5850, 999: 9990, 925: 9250, 800: 8000, 700: 7000 };
export const GOLD_PURITIES = ['24K', '22K', '18K', '14K'];
// Chandi is sold at one rate (owner, Dec 2026): no purity mark; old 925/800/700 stay in PURITY_BP for old bills.
export const SILVER_PURITIES = ['999'];

// Input mistakes: shown to the user as-is (HTTP 400).
const err400 = m => Object.assign(new Error(m), { status: 400 });

const divRound = (num, den) => {
  // BigInt division rounded half up (num, den >= 0)
  num = BigInt(num);
  den = BigInt(den);
  return Number((num * 2n + den) / (den * 2n));
};

// "10.250" -> 10250 mg ; "₹1,000.50" -> 100050 paise ; "2.5" % -> 250 bp
export function toMilli(v) {
  const s = String(v ?? '').replace(/[,₹\s]/g, '');
  if (s === '') return 0;
  if (!/^-?\d*(\.\d*)?$/.test(s)) throw err400(`Galat number: ${v}`);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const n = Number(i || 0) * 1000 + Number((f + '000').slice(0, 3));
  return neg ? -n : n;
}
export const toMg = toMilli;
export const toPaise = v => Math.round(toMilli(v) / 10);
export const toBp = v => Math.round(toMilli(v) / 10);

export const fmtMoney = p => {
  const neg = p < 0;
  p = Math.abs(p);
  const r = String(Math.floor(p / 100)),
    d = String(p % 100).padStart(2, '0');
  const last3 = r.slice(-3),
    rest = r.slice(0, -3);
  const s = (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + last3;
  return (neg ? '-' : '') + s + '.' + d;
};
export const fmtWt = mg => (mg / 1000).toFixed(3);

// One sale line (gold or silver). New jewellery has no wastage: metal + making + stone + hallmark − discount.
export function saleLine(l) {
  const gross = toMg(l.gross),
    less = toMg(l.less);
  const net = gross - less;
  if (gross <= 0 || net <= 0) throw err400(`"${l.desc || 'Line'}": weight galat hai`);
  const rate = Number(l.rate); // paise per gram
  if (!(rate > 0)) throw err400(`"${l.desc || 'Line'}": rate nahi mila`);
  const metal = divRound(BigInt(net) * BigInt(rate), 1000);
  const mk = l.makingType || 'per_g';
  let making;
  if (mk === 'per_g') making = divRound(BigInt(net) * BigInt(toPaise(l.making)), 1000);
  else if (mk === 'pct') making = divRound(BigInt(metal) * BigInt(toBp(l.making)), 10000);
  else if (mk === 'fixed') making = toPaise(l.making) * Math.max(1, Number(l.pcs) || 1);
  else throw err400('Making type galat hai');
  const stone = toPaise(l.stone),
    hallmark = toPaise(l.hallmark),
    discount = toPaise(l.discount);
  const amount = metal + making + stone + hallmark - discount;
  if (amount < 0) throw err400(`"${l.desc || 'Line'}": discount zyada hai`);
  const purityBp = PURITY_BP[l.purity] ?? toBp(l.purity);
  return {
    metal_type: l.metal,
    desc: l.desc || '',
    purity: l.purity,
    brand: l.metal === 'silver' ? String(l.brand || '').slice(0, 40) : '', // which chandi / brand, printed instead of purity
    huid: l.huid || '',
    hsn: l.hsn || (l.metal === 'silver' ? '711311' : '711319'),
    pcs: Number(l.pcs) || 1,
    gross_mg: gross,
    less_mg: less,
    net_mg: net,
    fine_mg: divRound(BigInt(net) * BigInt(purityBp), 10000),
    rate,
    making_type: mk,
    making_in: l.making ?? '',
    metal,
    making,
    stone,
    hallmark,
    discount,
    amount,
  };
}

// Old gold / silver line: value from fine weight, minus wastage/cut (% of value, or grams before purity).
export function oldLine(l) {
  const gross = toMg(l.gross),
    less = toMg(l.less),
    net = gross - less;
  if (gross <= 0 || net <= 0) throw err400('Purana: weight galat hai');
  const purityBp = toBp(l.purity);
  if (purityBp <= 0 || purityBp > 10000) throw err400('Purana: purity % galat hai');
  const rate = Number(l.rate);
  if (!(rate > 0)) throw err400('Purana: rate nahi mila');
  const cutType = l.cutType || 'pct';
  let fine, value, cut;
  if (cutType === 'g') {
    cut = toMg(l.cut);
    if (cut >= net) throw err400('Purana: gram cut net se zyada hai');
    fine = divRound(BigInt(net - cut) * BigInt(purityBp), 10000);
    value = divRound(BigInt(net - cut) * BigInt(purityBp) * BigInt(rate), 10000n * 1000n);
  } else {
    cut = toBp(l.cut);
    if (cut < 0 || cut >= 10000) throw err400('Purana: % cut galat hai');
    fine = divRound(BigInt(net) * BigInt(purityBp), 10000);
    value = divRound(BigInt(net) * BigInt(purityBp) * BigInt(rate) * BigInt(10000 - cut), 10000n * 1000n * 10000n);
  }
  return {
    metal_type: l.metal,
    desc: l.desc || '',
    gross_mg: gross,
    less_mg: less,
    net_mg: net,
    purity_bp: purityBp,
    cut_type: cutType,
    cut,
    fine_mg: fine,
    rate,
    value,
  };
}

// Bill total is rounded to the nearest rupee (difference shown as round off).
const roundRupee = p => Math.round(p / 100) * 100;

// Whole bill. interState decides IGST vs CGST+SGST. gstBp default 300 (3%).
export function computeBill({ lines = [], oldLines = [], interState = false, gstBp = 300, payments = [] }) {
  if (!lines.length) throw err400('Kam se kam ek gehna daalo');
  const L = lines.map(saleLine);
  const O = oldLines.map(oldLine);
  const taxable = L.reduce((s, l) => s + l.amount, 0);
  let cgst = 0,
    sgst = 0,
    igst = 0;
  if (interState) igst = divRound(BigInt(taxable) * BigInt(gstBp), 10000);
  else {
    cgst = divRound(BigInt(taxable) * BigInt(gstBp), 20000);
    sgst = cgst;
  }
  const gross = taxable + cgst + sgst + igst;
  const total = roundRupee(gross);
  const oldValue = roundRupee(O.reduce((s, o) => s + o.value, 0));
  const payable = total - oldValue;
  if (payable < 0) throw err400('Purana gold naye bill se zyada hai. Iske liye alag purchase voucher banao.');
  const P = payments.map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  if (P.some(p => p.amount < 0)) throw err400('Payment minus mein nahi ho sakta');
  const paid = P.reduce((s, p) => s + p.amount, 0);
  if (paid > payable) throw err400('Payment bill se zyada hai');
  const sub = m => L.filter(l => l.metal_type === m).reduce((s, l) => s + l.amount, 0);
  return {
    lines: L,
    oldLines: O,
    goldSubtotal: sub('gold'),
    silverSubtotal: sub('silver'),
    taxable,
    cgst,
    sgst,
    igst,
    roundOff: total - gross,
    total,
    oldValue,
    payable,
    payments: P,
    paid,
    udhaar: payable - paid,
  };
}

// Indian-system amount in words (rupees + paise).
const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = n => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));
const three = n => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' : '') : '') + (n % 100 ? two(n % 100) : '');
export function inWords(paise) {
  let r = Math.floor(Math.abs(paise) / 100);
  const p = Math.abs(paise) % 100;
  if (r === 0 && p === 0) return 'Zero Rupees Only';
  const parts = [];
  for (const [div, name] of [
    [1e7, 'Crore'],
    [1e5, 'Lakh'],
    [1e3, 'Thousand'],
  ]) {
    if (r >= div) {
      parts.push((div === 1e7 ? inWords(Math.floor(r / div) * 100).replace(/ Rupees Only$/, '') : two(Math.floor(r / div))) + ' ' + name);
      r %= div;
    }
  }
  if (r) parts.push(three(r));
  return (parts.join(' ') || 'Zero') + ' Rupees' + (p ? ' and ' + two(p) + ' Paise' : '') + ' Only';
}

// Financial year label for a JS date or 'YYYY-MM-DD': 2026-12-05 -> "26-27"
export function fyLabel(d) {
  const [y, m] = String(d).slice(0, 10).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

// UPI deep link for the QR printed on the bill.
export const upiLink = ({ upiId, payee, paise, note }) =>
  `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payee || '')}&am=${(paise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note || '')}`;

// Age buckets of a party's outstanding: credits settle the oldest debits first (FIFO).
export function aging(entries, today) {
  const debits = entries
    .filter(e => e.debit > 0)
    .map(e => ({ date: e.date, due: e.due_date, left: e.debit }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let credit = entries.reduce((s, e) => s + e.credit, 0);
  for (const d of debits) {
    const use = Math.min(d.left, credit);
    d.left -= use;
    credit -= use;
  }
  const b = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  let oldest = null,
    overdue = false;
  const t = new Date(today + 'T00:00:00Z');
  for (const d of debits)
    if (d.left > 0) {
      const days = Math.floor((t - new Date(String(d.date).slice(0, 10) + 'T00:00:00Z')) / 864e5);
      oldest = Math.max(oldest ?? 0, days);
      if (d.due && String(d.due).slice(0, 10) < today) overdue = true;
      b[days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+'] += d.left;
    }
  return { buckets: b, oldestDays: oldest, overdue };
}

// What the shop should do next about one party's udhaar. Pure function, so it is easy to test.
//   promise   = the party's latest "vaada" ({ date: when it was given, promise_date, promise_amount }) or null
//   paidSince = how much the party paid after the vaada was written down (paise)
// Returns one of:
//   'promise_broken' vaada ka din nikal gaya, paisa nahi aaya  -> call / WhatsApp now
//   'promise_today'  aaj vaade ka din hai                     -> check today
//   'wait'           vaada aage ka hai                         -> don't disturb until then
//   'remind'         overdue and no reminder in the last `everyDays` days
//   'ok'             nothing to do today
export function udhaarNext({ balance, overdue, lastReminder, promise, paidSince = 0, today, everyDays = 7 }) {
  if (!(balance > 0)) return 'ok';
  const kept = promise && paidSince >= Math.max(1, Number(promise.promise_amount) || 0);
  if (promise && !kept) {
    if (promise.promise_date < today) return 'promise_broken';
    if (promise.promise_date === today) return 'promise_today';
    return 'wait';
  }
  if (!overdue) return 'ok';
  if (!lastReminder) return 'remind';
  const days = Math.floor((new Date(today + 'T00:00:00Z') - new Date(lastReminder + 'T00:00:00Z')) / 864e5);
  return days >= everyDays ? 'remind' : 'ok';
}

// Girvi interest. rateBp = % per month in basis points (2% = 200).
// method 'month': every started month counts (min minMonths). 'day': rate/30 per day.
// 'compound': started months, interest added to principal every 12 months.
export function girviInterest({ principal, rateBp, from, to, method = 'month', minMonths = 1, paid = 0 }) {
  const a = new Date(String(from).slice(0, 10) + 'T00:00:00Z'),
    b = new Date(String(to).slice(0, 10) + 'T00:00:00Z');
  const days = Math.max(0, Math.round((b - a) / 864e5));
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() > a.getUTCDate()) months += 1;
  months = Math.max(months, Number(minMonths) || 0, 0);
  let interest;
  if (method === 'day') interest = divRound(BigInt(principal) * BigInt(rateBp) * BigInt(Math.max(days, (Number(minMonths) || 0) * 30)), 300000);
  else if (method === 'compound') {
    let p = principal;
    for (let m = months; m >= 12; m -= 12) p += divRound(BigInt(p) * BigInt(rateBp) * 12n, 10000);
    interest = p - principal + divRound(BigInt(p) * BigInt(rateBp) * BigInt(months % 12), 10000);
  } else interest = divRound(BigInt(principal) * BigInt(rateBp) * BigInt(months), 10000);
  return { months, days, interest, due: principal + interest - paid };
}

// Karigar balance from his entries. metal: fine mg the karigar still holds (issue minus received fine and allowed wastage).
// money: paise the shop owes him (labour minus payments).
export function karigarBalance(txns) {
  const b = { gold_mg: 0, silver_mg: 0, money: 0 };
  for (const t of txns) {
    if (t.cancelled) continue;
    const k = t.metal === 'silver' ? 'silver_mg' : 'gold_mg';
    if (t.kind === 'issue') b[k] += Number(t.fine_mg);
    else if (t.kind === 'receive') {
      b[k] -= Number(t.fine_mg) + Number(t.wastage_mg);
      b.money += Number(t.labour);
    } else if (t.kind === 'pay') b.money -= Number(t.amount);
  }
  return b;
}
