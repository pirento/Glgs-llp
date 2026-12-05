import './src/env.js';
import express from 'express';
import QRCode from 'qrcode';
import { pool, q, one, tx, migrate, audit, nextNumber, getSettings, DEFAULT_SETTINGS } from './src/db.js';
import { login, sessionUser, setCookie, SESSION_MAX_SEC, hashPassword, validatePassword } from './src/auth.js';
import { computeBill, oldLine, toPaise, fyLabel, upiLink, inWords, aging, girviInterest, GOLD_PURITIES, SILVER_PURITIES } from './src/calc.js';
import { runReport, toCsv } from './src/reports.js';
import { importRows, importTemplate } from './src/importer.js';
import { aiDraft } from './src/ai.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.static('public', { extensions: ['html'] }));
app.get('/calc.js', (req, res) => res.type('js').sendFile(new URL('./src/calc.js', import.meta.url).pathname)); // same engine in the browser

export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const h = fn => (req, res, next) => fn(req, res, next).catch(next);
const MOBILE = /^[6-9]\d{9}$/;
const MODES_IN = ['cash', 'upi', 'card', 'bank', 'cheque'];

// ---------- auth ----------
app.get('/api/status', h(async (req, res) => {
  res.json({ needsSetup: !(await one('SELECT id FROM users LIMIT 1')), shop: (await getSettings()).shop.name });
}));

app.post('/api/setup', h(async (req, res) => {
  const { name, username, password } = req.body;
  if (!name || !/^[a-z0-9._]{3,40}$/i.test(username || '')) throw bad('Naam aur username (3-40 letters/number) bharo');
  validatePassword(password);
  await tx(async c => {
    if (await one('SELECT id FROM users LIMIT 1 FOR UPDATE', [], c)) throw bad('Owner pehle se bana hua hai', 409);
    const r = await q('INSERT INTO users (username, name, role, pass_hash) VALUES (?,?,?,?)', [username.toLowerCase(), name, 'owner', hashPassword(password)], c);
    await audit(r.insertId, 'setup_owner', 'user', r.insertId, { username }, c);
  });
  res.json({ ok: true });
}));

app.post('/api/login', h(async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) throw bad('Username aur password bharo');
  const { token, user } = await login(username, password);
  setCookie(res, token, SESSION_MAX_SEC);
  await audit(user.id, 'login', 'user', user.id);
  res.json({ user });
}));

app.use('/api', h(async (req, res, next) => {
  req.user = await sessionUser(req);
  if (!req.user) throw bad('Login karo', 401);
  if (req.user.role === 'ca' && req.method !== 'GET' && req.path !== '/logout') throw bad('CA sirf dekh sakta hai', 403);
  next();
}));
const owner = (req, res, next) => req.user.role === 'owner' ? next() : next(bad('Sirf owner kar sakta hai', 403));

app.post('/api/logout', h(async (req, res) => {
  await q('DELETE FROM sessions WHERE token=?', [req.user.token]);
  setCookie(res, '', 0);
  res.json({ ok: true });
}));
app.get('/api/me', (req, res) => res.json({ user: { id: req.user.id, name: req.user.name, username: req.user.username, role: req.user.role } }));

// ---------- users ----------
app.get('/api/users', owner, h(async (req, res) => res.json(await q('SELECT id, username, name, role, active, created_at FROM users ORDER BY id'))));
app.post('/api/users', owner, h(async (req, res) => {
  const { name, username, role, password } = req.body;
  if (!name || !/^[a-z0-9._]{3,40}$/i.test(username || '') || !['owner', 'staff', 'ca'].includes(role)) throw bad('Naam, username aur role sahi bharo');
  validatePassword(password);
  if (await one('SELECT id FROM users WHERE username=?', [username.toLowerCase()])) throw bad('Ye username pehle se hai');
  const r = await q('INSERT INTO users (username, name, role, pass_hash) VALUES (?,?,?,?)', [username.toLowerCase(), name, role, hashPassword(password)]);
  await audit(req.user.id, 'user_create', 'user', r.insertId, { username, role });
  res.json({ id: r.insertId });
}));
app.put('/api/users/:id', owner, h(async (req, res) => {
  const id = Number(req.params.id), { active, password, role } = req.body;
  if (id === req.user.id && (active === 0 || active === false || (role && role !== 'owner'))) throw bad('Apna owner account band nahi kar sakte');
  if (password) { validatePassword(password); await q('UPDATE users SET pass_hash=? WHERE id=?', [hashPassword(password), id]); await q('DELETE FROM sessions WHERE user_id=?', [id]); }
  if (active !== undefined) { await q('UPDATE users SET active=? WHERE id=?', [active ? 1 : 0, id]); if (!active) await q('DELETE FROM sessions WHERE user_id=?', [id]); }
  if (role && ['owner', 'staff', 'ca'].includes(role)) await q('UPDATE users SET role=? WHERE id=?', [role, id]);
  await audit(req.user.id, 'user_update', 'user', id, { active, role, password: password ? 'changed' : undefined });
  res.json({ ok: true });
}));

// ---------- settings & rates ----------
app.get('/api/settings', h(async (req, res) => res.json(await getSettings())));
app.put('/api/settings', owner, h(async (req, res) => {
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (req.body[k] && typeof req.body[k] === 'object') {
    const clean = {}; for (const f of Object.keys(DEFAULT_SETTINGS[k])) if (f in req.body[k]) clean[f] = req.body[k][f];
    await q('INSERT INTO settings (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)', [k, JSON.stringify(clean)]);
  }
  await audit(req.user.id, 'settings_update', 'settings', '', req.body);
  res.json(await getSettings());
}));

async function rateMap() {
  const m = { gold: {}, silver: {} };
  for (const r of await q('SELECT * FROM rates')) m[r.metal][r.purity] = Number(r.paise_per_g);
  return m;
}
app.get('/api/rates', h(async (req, res) => res.json({ rates: await q('SELECT * FROM rates ORDER BY metal, purity'), gold: GOLD_PURITIES, silver: SILVER_PURITIES })));
app.put('/api/rates', owner, h(async (req, res) => {
  // body: { gold: {"22K": "10000"}, silver: {"925": "120"} } rupees per gram; silver may come as per kg with silver_unit = 'kg'
  for (const metal of ['gold', 'silver']) for (const [purity, v] of Object.entries(req.body[metal] || {})) {
    if (v === '' || v == null) continue;
    if (!(metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(purity)) throw bad(`Purity galat: ${purity}`);
    let paise = toPaise(v);
    if (metal === 'silver' && req.body.silver_unit === 'kg') paise = Math.round(paise / 1000);
    if (paise <= 0) throw bad(`${metal} ${purity}: rate galat`);
    await q('INSERT INTO rates (metal, purity, paise_per_g) VALUES (?,?,?) ON DUPLICATE KEY UPDATE paise_per_g=VALUES(paise_per_g), updated_at=NOW()', [metal, purity, paise]);
    await q('INSERT INTO rate_history (metal, purity, paise_per_g, user_id) VALUES (?,?,?,?)', [metal, purity, paise, req.user.id]);
  }
  await audit(req.user.id, 'rate_update', 'rates', '', req.body);
  res.json({ ok: true });
}));

// ---------- parties ----------
app.get('/api/parties', h(async (req, res) => {
  const s = `%${req.query.q || ''}%`;
  res.json(await q(`SELECT p.*, COALESCE(SUM(l.debit - l.credit),0) balance FROM parties p LEFT JOIN ledger l ON l.party_id=p.id
    WHERE p.name LIKE ? OR p.mobile LIKE ? GROUP BY p.id ORDER BY p.name LIMIT 200`, [s, s]));
}));
app.post('/api/parties', h(async (req, res) => {
  const id = await upsertParty(req.body, pool, true);
  await audit(req.user.id, 'party_create', 'party', id, req.body);
  res.json({ id });
}));
app.get('/api/parties/:id', h(async (req, res) => {
  const p = await one('SELECT * FROM parties WHERE id=?', [req.params.id]);
  if (!p) throw bad('Party nahi mili', 404);
  const rows = await q('SELECT * FROM ledger WHERE party_id=? ORDER BY date, id', [p.id]);
  let bal = 0; for (const r of rows) { bal += Number(r.debit) - Number(r.credit); r.balance = bal; }
  const bills = await openBills(p.id);
  res.json({ party: p, ledger: rows, balance: bal, aging: aging(rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) })), todayIST()), openBills: bills });
}));

async function upsertParty(c, conn, strict = false) {
  const name = String(c.name || '').trim(), mobile = String(c.mobile || '').trim();
  if (!name || !MOBILE.test(mobile)) throw bad('Party ka naam aur sahi 10 ank ka mobile chahiye');
  const ex = await one('SELECT id FROM parties WHERE mobile=?', [mobile], conn);
  if (ex) {
    if (strict) throw bad('Is mobile se party pehle se hai');
    await q(`UPDATE parties SET address=IF(?<>'',?,address), gstin=IF(?<>'',?,gstin), state_code=IF(?<>'',?,state_code), pan=IF(?<>'',?,pan) WHERE id=?`,
      [c.address || '', c.address || '', c.gstin || '', c.gstin || '', c.state_code || '', c.state_code || '', c.pan || '', c.pan || '', ex.id], conn);
    return ex.id;
  }
  const r = await q('INSERT INTO parties (name, mobile, address, gstin, state_code, pan) VALUES (?,?,?,?,?,?)',
    [name, mobile, c.address || '', (c.gstin || '').toUpperCase(), c.state_code || '', (c.pan || '').toUpperCase()], conn);
  return r.insertId;
}

async function openBills(partyId, conn) {
  return q(`SELECT i.id, i.number, i.date, i.due_date, i.udhaar,
      i.udhaar - COALESCE((SELECT SUM(credit) FROM ledger l WHERE l.invoice_id=i.id AND l.ref_type='payment'),0) open_amount
    FROM invoices i WHERE i.party_id=? AND i.kind='invoice' AND i.status='active' AND i.udhaar>0 HAVING open_amount>0 ORDER BY i.date`, [partyId], conn);
}

// ---------- billing ----------
async function cashToday(conn, partyId, mobile, date) {
  if (!partyId && !mobile) return 0;
  const r = await one(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id
    WHERE p.date=? AND p.direction='in' AND p.mode='cash' AND p.cancelled=0 AND (p.party_id=? OR i.mobile=?)`, [date, partyId || 0, mobile || '-'], conn);
  return Number(r.s);
}

// Fill rates from the rate board. Only the owner may type a different rate.
function prepareInput(body, rates, settings, user) {
  const ownerRate = user.role === 'owner';
  const lines = (body.lines || []).map(l => {
    const board = rates[l.metal]?.[l.purity];
    const rate = ownerRate && l.rate ? toPaise(l.rate) : board;
    if (!rate) throw bad(`${l.metal} ${l.purity} ka aaj ka rate board par nahi hai`);
    return { ...l, rate };
  });
  const oldLines = (body.oldLines || []).map(o => {
    const board = o.metal === 'silver' ? rates.silver['999'] : rates.gold['24K'];
    const rate = ownerRate && o.rate ? toPaise(o.rate) : board;
    if (!rate) throw bad(`Purane ${o.metal} ke liye ${o.metal === 'silver' ? '999 chandi' : '24K'} rate board par daalo`);
    return { ...o, rate };
  });
  const cust = body.customer || {};
  const interState = !!(cust.state_code && settings.shop.state_code && cust.state_code !== settings.shop.state_code);
  return { lines, oldLines, interState, gstBp: Number(settings.gst.rate_bp) || 300, payments: body.payments || [] };
}

app.post('/api/bills/preview', h(async (req, res) => {
  const settings = await getSettings();
  const input = prepareInput(req.body, await rateMap(), settings, req.user);
  if (req.body.kind === 'quotation') input.payments = [];
  res.json(computeBill(input));
}));

async function createBill(body, user, extra = {}) {
  const settings = await getSettings(), rates = await rateMap();
  const kind = body.kind === 'quotation' ? 'quotation' : 'invoice';
  const date = todayIST();
  const cust = { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '', ...(body.customer || {}) };
  cust.gstin = String(cust.gstin || '').toUpperCase().trim(); cust.pan = String(cust.pan || '').toUpperCase().trim();
  if (cust.mobile && !MOBILE.test(cust.mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  if (cust.gstin && !/^\d{2}[A-Z0-9]{13}$/.test(cust.gstin)) throw bad('GSTIN galat hai');
  if (cust.gstin && !cust.state_code) cust.state_code = cust.gstin.slice(0, 2);
  if (cust.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(cust.pan)) throw bad('PAN galat hai');
  const input = prepareInput({ ...body, customer: cust }, rates, settings, user);
  if (kind === 'quotation') input.payments = [];
  for (const p of input.payments) if (!MODES_IN.includes(p.mode)) throw bad(`Payment mode galat: ${p.mode}`);
  const calc = computeBill(input);
  if (user.role === 'staff') {
    const disc = calc.lines.reduce((s, l) => s + l.discount, 0);
    if (disc > settings.rules.staff_discount_limit) throw bad(`Staff ₹${settings.rules.staff_discount_limit / 100} se zyada discount nahi de sakta`, 403);
  }
  if (kind === 'invoice' && calc.total > settings.rules.pan_limit && !cust.pan) throw bad('₹2 lakh se bade bill par customer ka PAN zaroori hai');
  if (kind === 'invoice' && calc.udhaar > 0 && (!cust.name || !cust.mobile)) throw bad('Udhaar ke liye party ka naam aur mobile zaroori hai');

  return tx(async c => {
    let partyId = null;
    if (cust.name && cust.mobile) partyId = await upsertParty(cust, c);
    if (kind === 'invoice') {
      const cash = calc.payments.filter(p => p.mode === 'cash').reduce((s, p) => s + p.amount, 0);
      if (cash && cash + await cashToday(c, partyId, cust.mobile, date) >= settings.rules.cash_limit)
        throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST). Baaki UPI/bank se lo.');
    }
    const fy = fyLabel(date);
    const number = await nextNumber(c, kind === 'quotation' ? settings.bill.quotation_prefix : settings.bill.invoice_prefix, fy);
    const dueDate = calc.udhaar > 0 ? (body.due_date || addDays(date, Number(settings.udhaar.due_days) || 30)) : null;
    const validDays = kind === 'quotation' ? Number(body.valid_days || settings.bill.quotation_valid_days) : 0;
    const data = { input: { lines: body.lines, oldLines: body.oldLines || [], customer: cust, note: body.note || '' }, calc, interState: input.interState };
    const r = await q(`INSERT INTO invoices (kind, number, date, party_id, customer_name, mobile, address, gstin, pan, state_code,
      taxable, cgst, sgst, igst, round_off, total, old_value, payable, udhaar, due_date, valid_days, from_quotation, data, user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [kind, number, date, partyId, cust.name, cust.mobile, cust.address, cust.gstin, cust.pan, cust.state_code,
      calc.taxable, calc.cgst, calc.sgst, calc.igst, calc.roundOff, calc.total, calc.oldValue, calc.payable,
      kind === 'invoice' ? calc.udhaar : 0, kind === 'invoice' ? dueDate : null, validDays, extra.fromQuotation || null, JSON.stringify(data), user.id], c);
    const id = r.insertId;
    if (kind === 'invoice') {
      for (const p of calc.payments)
        await q('INSERT INTO payments (date, party_id, invoice_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
          [date, partyId, id, 'in', p.mode, p.amount, number, user.id], c);
      if (partyId) {
        await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, debit, due_date, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
          [date, partyId, 'bill', number, id, calc.payable, dueDate, 'Bill', user.id], c);
        if (calc.paid) await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
          [date, partyId, 'bill_paid', number, id, calc.paid, calc.payments.map(p => `${p.mode} ${p.amount / 100}`).join(', '), user.id], c);
      }
    }
    await audit(user.id, kind === 'invoice' ? 'invoice_create' : 'quotation_create', kind, number, { total: calc.total, udhaar: calc.udhaar }, c);
    return { id, number };
  });
}

app.post('/api/bills', h(async (req, res) => res.json(await createBill(req.body, req.user))));

app.get('/api/bills', h(async (req, res) => {
  const { kind = 'invoice', from = '2000-01-01', to = '2999-12-31' } = req.query, s = `%${req.query.q || ''}%`;
  res.json(await q(`SELECT i.id, i.kind, i.number, i.date, i.customer_name, i.mobile, i.total, i.payable, i.udhaar, i.status, u.name staff
    FROM invoices i JOIN users u ON u.id=i.user_id WHERE i.kind=? AND i.date BETWEEN ? AND ? AND (i.number LIKE ? OR i.customer_name LIKE ? OR i.mobile LIKE ?)
    ORDER BY i.id DESC LIMIT 300`, [kind, from, to, s, s, s]));
}));

app.get('/api/bills/:id', h(async (req, res) => {
  const b = await one('SELECT i.*, u.name staff FROM invoices i JOIN users u ON u.id=i.user_id WHERE i.id=?', [req.params.id]);
  if (!b) throw bad('Bill nahi mila', 404);
  b.data = typeof b.data === 'string' ? JSON.parse(b.data) : b.data;
  const settings = await getSettings();
  const payments = await q('SELECT mode, amount, date FROM payments WHERE invoice_id=? AND cancelled=0 ORDER BY id', [b.id]);
  let open = Number(b.udhaar);
  if (b.kind === 'invoice' && b.party_id) open = Number((await one(`SELECT ? - COALESCE(SUM(credit),0) o FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.udhaar, b.id])).o);
  const qrAmount = b.kind === 'invoice' ? open : Number(b.payable);
  let qr = null;
  if (settings.upi.qr && settings.upi.id && qrAmount > 0 && b.status === 'active')
    qr = await QRCode.toDataURL(upiLink({ upiId: settings.upi.id, payee: settings.upi.payee || settings.shop.name, paise: qrAmount, note: b.number }), { margin: 1, width: 220 });
  res.json({ bill: b, payments, open, qr, words: inWords(Number(b.total)), settings });
}));

app.post('/api/bills/:id/cancel', owner, h(async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw bad('Cancel karne ka kaaran likho');
  await tx(async c => {
    const b = await one('SELECT * FROM invoices WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!b || b.status !== 'active') throw bad('Ye bill cancel nahi ho sakta');
    if (b.kind === 'invoice' && String(b.date).slice(0, 10) !== todayIST()) throw bad('Sirf aaj ka bill cancel hota hai. Purane bill ke liye credit note banana padega.');
    const later = await one(`SELECT COUNT(*) n FROM ledger WHERE invoice_id=? AND ref_type='payment'`, [b.id], c);
    if (later.n) throw bad('Is bill par baad mein payment aa chuka hai. Pehle us payment ko sambhalo.');
    await q(`UPDATE invoices SET status='cancelled', cancel_reason=?, cancelled_by=?, cancelled_at=NOW() WHERE id=?`, [reason, req.user.id, b.id], c);
    await q('UPDATE payments SET cancelled=1 WHERE invoice_id=?', [b.id], c);
    if (b.party_id && b.kind === 'invoice') {
      // Reverse, never delete: khata keeps the trail.
      const paid = Number(b.payable) - Number(b.udhaar);
      await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
        [todayIST(), b.party_id, 'cancel', b.number, b.id, b.payable, paid, 'Bill cancel: ' + reason, req.user.id], c);
    }
    await audit(req.user.id, 'bill_cancel', b.kind, b.number, { reason }, c);
  });
  res.json({ ok: true });
}));

app.post('/api/bills/:id/convert', h(async (req, res) => {
  const qt = await one(`SELECT * FROM invoices WHERE id=? AND kind='quotation'`, [req.params.id]);
  if (!qt || qt.status !== 'active') throw bad('Quotation nahi mili ya pehle hi badal chuki hai');
  const data = typeof qt.data === 'string' ? JSON.parse(qt.data) : qt.data;
  let lines = data.input.lines;
  if (req.body.keepQuotationRate) {
    if (req.user.role !== 'owner') throw bad('Quotation wala rate sirf owner rakh sakta hai', 403);
    lines = lines.map((l, i) => ({ ...l, rate: (data.calc.lines[i].rate / 100).toFixed(2) }));
  }
  const r = await createBill({ kind: 'invoice', customer: { ...data.input.customer, ...(req.body.customer || {}) }, lines,
    oldLines: req.body.oldLines || data.input.oldLines, payments: req.body.payments || [], due_date: req.body.due_date }, req.user, { fromQuotation: qt.id });
  await q(`UPDATE invoices SET status='converted', converted_to=? WHERE id=?`, [r.id, qt.id]);
  await audit(req.user.id, 'quotation_convert', 'quotation', qt.number, { invoice: r.number });
  res.json(r);
}));

// ---------- old gold purchase voucher ----------
app.post('/api/purchases', h(async (req, res) => {
  const settings = await getSettings(), rates = await rateMap();
  const { name, mobile, address = '', id_last4 = '', test_method = '' } = req.body;
  if (!name || !MOBILE.test(mobile || '')) throw bad('Bechne wale ka naam aur 10 ank ka mobile zaroori hai');
  if (id_last4 && !/^\d{4}$/.test(id_last4)) throw bad('ID proof ke sirf aakhri 4 ank daalo');
  const input = prepareInput({ lines: [], oldLines: req.body.lines || [] }, rates, settings, req.user);
  if (!input.oldLines.length) throw bad('Kam se kam ek line daalo');
  const lines = input.oldLines.map(oldLine);
  const total = Math.round(lines.reduce((s, l) => s + l.value, 0) / 100) * 100;
  const pays = (req.body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  for (const p of pays) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Payment galat hai');
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  if (paid > total) throw bad('Payment voucher se zyada hai');
  const out = await tx(async c => {
    const partyId = await upsertParty({ name, mobile, address }, c);
    const date = todayIST();
    const number = await nextNumber(c, settings.bill.purchase_prefix, fyLabel(date));
    const r = await q('INSERT INTO purchases (number, date, party_id, name, mobile, id_last4, test_method, data, total, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [number, date, partyId, name, mobile, id_last4, test_method, JSON.stringify({ lines, payments: pays }), total, req.user.id], c);
    for (const p of pays) await q('INSERT INTO payments (date, party_id, purchase_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, r.insertId, 'out', p.mode, p.amount, number, req.user.id], c);
    await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, credit, debit, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, partyId, 'purchase', number, total, paid, 'Purana gold/chandi kharid', req.user.id], c);
    await audit(req.user.id, 'purchase_create', 'purchase', number, { total }, c);
    return { id: r.insertId, number };
  });
  res.json(out);
}));
app.get('/api/purchases', h(async (req, res) => {
  const { from = '2000-01-01', to = '2999-12-31' } = req.query;
  res.json(await q('SELECT id, number, date, name, mobile, total, status FROM purchases WHERE date BETWEEN ? AND ? ORDER BY id DESC LIMIT 300', [from, to]));
}));
app.get('/api/purchases/:id', h(async (req, res) => {
  const p = await one('SELECT * FROM purchases WHERE id=?', [req.params.id]);
  if (!p) throw bad('Voucher nahi mila', 404);
  p.data = typeof p.data === 'string' ? JSON.parse(p.data) : p.data;
  res.json({ purchase: p, settings: await getSettings(), words: inWords(Number(p.total)) });
}));

// ---------- payments (jama / diya) ----------
app.post('/api/payments', h(async (req, res) => {
  const { party_id, mode, invoice_id = null, direction = 'in', note = '' } = req.body;
  const amount = toPaise(req.body.amount);
  if (!(amount > 0)) throw bad('Amount sahi bharo');
  if (!MODES_IN.includes(mode)) throw bad('Mode galat hai');
  if (!['in', 'out'].includes(direction)) throw bad('Direction galat hai');
  const settings = await getSettings();
  const out = await tx(async c => {
    const p = await one('SELECT * FROM parties WHERE id=?', [party_id], c);
    if (!p) throw bad('Party nahi mili');
    const date = todayIST();
    if (invoice_id) {
      const ob = (await openBills(p.id, c)).find(b => b.id === Number(invoice_id));
      if (!ob) throw bad('Is bill par koi udhaar baaki nahi');
      if (direction !== 'in' || amount > Number(ob.open_amount)) throw bad('Amount bill ke baaki se zyada hai');
    }
    if (direction === 'in' && mode === 'cash' && amount + await cashToday(c, p.id, p.mobile, date) >= settings.rules.cash_limit)
      throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST)');
    const r = await q('INSERT INTO payments (date, party_id, invoice_id, direction, mode, amount, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
      [date, p.id, invoice_id || null, direction, mode, amount, note, req.user.id], c);
    const ref = `RC-${r.insertId}`;
    await q('INSERT INTO ledger (date, party_id, ref_type, ref_no, invoice_id, debit, credit, note, user_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [date, p.id, 'payment', ref, invoice_id || null, direction === 'out' ? amount : 0, direction === 'in' ? amount : 0, `${mode}${note ? ' · ' + note : ''}`, req.user.id], c);
    await audit(req.user.id, 'payment_create', 'payment', ref, { party: p.id, amount, mode, direction, invoice_id }, c);
    return { id: r.insertId, ref };
  });
  res.json(out);
}));

// ---------- udhaar & girvi ----------
export async function udhaarList() {
  const today = todayIST();
  const rows = await q('SELECT l.party_id, l.date, l.debit, l.credit, l.due_date FROM ledger l ORDER BY l.date, l.id');
  const by = new Map();
  for (const r of rows) { if (!by.has(r.party_id)) by.set(r.party_id, []); by.get(r.party_id).push({ ...r, debit: Number(r.debit), credit: Number(r.credit) }); }
  const parties = new Map((await q('SELECT id, name, mobile, address FROM parties')).map(p => [p.id, p]));
  const out = [];
  for (const [pid, es] of by) {
    const balance = es.reduce((s, e) => s + e.debit - e.credit, 0);
    if (!balance) continue;
    out.push({ ...parties.get(pid), balance, ...aging(es, today) });
  }
  return out.sort((a, b) => (b.oldestDays ?? -1) - (a.oldestDays ?? -1) || b.balance - a.balance);
}
app.get('/api/udhaar', h(async (req, res) => res.json(await udhaarList())));

app.get('/api/girvi', h(async (req, res) => {
  const rows = await q('SELECT * FROM girvi ORDER BY status, date');
  const today = todayIST();
  res.json(rows.map(g => ({ ...g, ...(g.status === 'chalu' ? girviInterest({ principal: Number(g.principal), rateBp: g.rate_bp, from: g.date, to: today }) : {}) })));
}));
app.post('/api/girvi/:id/status', owner, h(async (req, res) => {
  const { status } = req.body;
  if (!['chhuda', 'neelam'].includes(status)) throw bad('Status galat hai');
  const r = await q(`UPDATE girvi SET status=?, released_on=? WHERE id=? AND status='chalu'`, [status, todayIST(), req.params.id]);
  if (!r.affectedRows) throw bad('Girvi chalu nahi hai');
  await audit(req.user.id, 'girvi_' + status, 'girvi', req.params.id, req.body);
  res.json({ ok: true });
}));

// ---------- bulk import ----------
app.get('/api/import/template/:kind', owner, (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-template.csv"`);
  res.send('﻿' + importTemplate(req.params.kind));
});
app.post('/api/import/:kind', owner, h(async (req, res) => {
  res.json(await importRows(req.params.kind, String(req.body.csv || ''), !!req.body.commit, req.user, { upsertParty, todayIST }));
}));
app.get('/api/import/batches', owner, h(async (req, res) => res.json(await q('SELECT b.*, u.name user FROM import_batches b JOIN users u ON u.id=b.user_id ORDER BY b.id DESC'))));
app.post('/api/import/batches/:id/undo', owner, h(async (req, res) => {
  await tx(async c => {
    const b = await one('SELECT *, DATE(created_at)=CURDATE() today FROM import_batches WHERE id=? FOR UPDATE', [req.params.id], c);
    if (!b || b.undone) throw bad('Batch nahi mila');
    if (!b.today) throw bad('Sirf aaj ka batch wapas liya ja sakta hai');
    await q(b.kind === 'udhaar' ? 'DELETE FROM ledger WHERE import_batch=?' : 'DELETE FROM girvi WHERE import_batch=?', [b.id], c);
    await q('UPDATE import_batches SET undone=1 WHERE id=?', [b.id], c);
    await audit(req.user.id, 'import_undo', 'import', b.id, { kind: b.kind, rows: b.rows_count }, c);
  });
  res.json({ ok: true });
}));

// ---------- dashboard, reports, audit, AI ----------
app.get('/api/dashboard', h(async (req, res) => {
  const d = todayIST();
  const sale = await one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) total, COALESCE(SUM(udhaar),0) udhaar FROM invoices WHERE kind='invoice' AND status='active' AND date=?`, [d]);
  const modes = await q(`SELECT mode, direction, SUM(amount) amt FROM payments WHERE date=? AND cancelled=0 GROUP BY mode, direction`, [d]);
  const old = await one(`SELECT COALESCE(SUM(total),0) total, COUNT(*) n FROM purchases WHERE date=? AND status='active'`, [d]);
  const ud = await udhaarList();
  res.json({
    date: d, sale, modes, oldPurchase: old,
    udhaarTotal: ud.filter(u => u.balance > 0).reduce((s, u) => s + u.balance, 0),
    overdue: ud.filter(u => u.overdue && u.balance > 0).length,
    rates: await q('SELECT * FROM rates ORDER BY metal, purity'),
    recent: await q(`SELECT id, kind, number, customer_name, total, status FROM invoices ORDER BY id DESC LIMIT 8`),
  });
}));

app.get('/api/reports/:name', h(async (req, res) => {
  const from = req.query.from || todayIST(), to = req.query.to || todayIST();
  const rep = await runReport(req.params.name, { from, to, udhaarList, girviInterest, todayIST });
  if (req.query.format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}-${from}-${to}.csv"`);
    return res.send('﻿' + toCsv(rep));
  }
  res.json(rep);
}));

app.get('/api/audit', owner, h(async (req, res) => res.json(await q('SELECT a.*, u.name user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 500'))));

app.post('/api/ai', h(async (req, res) => res.json(await aiDraft(String(req.body.text || '').slice(0, 1000), { q, one, todayIST, udhaarList }))));

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (!err.status) console.error(err);
  res.status(status).json({ error: err.status || status === 400 ? err.message : 'Server mein dikkat aayi. Dobara try karo.' });
});

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  await migrate();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`GLGS LLP chal raha hai: http://localhost:${port}`));
}
export default app;
