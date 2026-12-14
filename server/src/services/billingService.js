// Bills (invoice), quotations, sales return (credit note). Money in paise, weight in mg; the maths is utils/calc.js.
// Everything that writes more than one collection runs in one transaction (withTx), so a half-saved bill can never happen.
import mongoose from 'mongoose';
import QRCode from 'qrcode';
import { Invoice, Payment, LedgerEntry, AdvanceUse, CreditNote, User, Counter } from '../models/index.js';
import { computeBill, saleLine, toPaise, fyLabel, upiLink, inWords } from '../utils/calc.js';
import { bad, notFoundErr, MOBILE, GSTIN, PAN, MODES_IN, like, str } from '../utils/http.js';
import { todayIST, addDays, daysBetween } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { getSettings, snapId, docSettings } from './settingsService.js';
import { rateMap } from './rateService.js';
import { nextNumber } from './counterService.js';
import { audit } from './auditService.js';
import { upsertParty, cashToday, laterPaid } from './partyService.js';
import { advanceState } from './advanceService.js';
import { sellHuids, releaseInvoiceStock } from './stockService.js';

const oid = id => new mongoose.Types.ObjectId(String(id));
const rs = p => `₹${(p / 100).toFixed(2)}`;

// Fill rates from the rate board. Only the owner may type a different rate.
// adv: the customer's advance used in this bill. Lines marked `fixed` take its fixed rate (anyone may use that);
// the advance money becomes a payment of mode 'advance'.
export function prepareInput(body, rates, settings, user, adv = null) {
  const ownerRate = user.role === 'owner';
  const hsn = m => settings.gst[m === 'silver' ? 'hsn_silver' : 'hsn_gold'];
  const lines = (body.lines || []).map(l0 => {
    const l = l0.metal === 'silver' ? { ...l0, purity: '999' } : l0; // one chandi rate
    if (l.fixed && adv) {
      if (!adv.rate) throw bad(`Advance ${adv.number} mein rate fix nahi hai`);
      if (adv.metal !== l.metal || adv.purity !== l.purity)
        throw bad(`Rate fix sirf ${adv.metal === 'gold' ? 'gold' : 'chandi'} ${adv.purity} par lagega ("${l.desc || 'line'}" ${l.purity} hai)`);
      return { ...l, rate: adv.rate, hsn: hsn(l.metal) };
    }
    const board = rates[l.metal]?.[l.purity];
    const rate = ownerRate && l.rate ? toPaise(l.rate) : board;
    if (!rate) throw bad(`${l.metal} ${l.purity} ka aaj ka rate board par nahi hai`);
    return { ...l, rate, hsn: hsn(l.metal) };
  });
  if (body.discount !== undefined) spreadDiscount(lines, toPaise(body.discount));
  const oldLines = (body.oldLines || []).map(o => {
    const board = o.metal === 'silver' ? rates.silver['999'] : rates.gold['24K'];
    const rate = ownerRate && o.rate ? toPaise(o.rate) : board;
    if (!rate) throw bad(`Purane ${o.metal} ke liye ${o.metal === 'silver' ? '999 chandi' : '24K'} rate board par daalo`);
    return { ...o, rate };
  });
  const cust = body.customer || {};
  const interState = !!(cust.state_code && settings.shop.state_code && cust.state_code !== settings.shop.state_code);
  const payments = [...(body.payments || [])];
  if (payments.some(p => p.mode === 'advance')) throw bad('Advance upar "Advance / rate fix" se lagao');
  if (adv && toPaise(body.advance?.amount) > 0) payments.push({ mode: 'advance', amount: body.advance.amount });
  return { lines, oldLines, interState, gstBp: Number(settings.gst.rate_bp) || 300, payments };
}

// One discount for the whole bill (owner, Dec 2026): split over the lines by their amount, so every line's taxable
// value (GSTR-1, HSN) stays right; the paisa left over goes to the biggest line.
function spreadDiscount(lines, d) {
  const amt = lines.map(l => saleLine({ ...l, discount: 0 }).amount);
  const total = amt.reduce((s, a) => s + a, 0);
  if (d < 0) throw bad('Discount minus mein nahi ho sakta');
  if (d > total) throw bad('Discount gehno ki rakam se zyada hai');
  const share = amt.map(a => (total ? Number((BigInt(d) * BigInt(a)) / BigInt(total)) : 0));
  share[amt.indexOf(Math.max(...amt))] += d - share.reduce((s, x) => s + x, 0);
  lines.forEach((l, i) => (l.discount = (share[i] / 100).toFixed(2)));
}

// The advance a bill wants to use: it must be this customer's, still open, and have the money / grams asked for.
async function loadAdvance(body, cust, { exceptInvoice, session, lock = false } = {}) {
  if (!body.advance?.id) return null;
  const a = await advanceState(body.advance.id, session, { exceptInvoice, lock });
  if (!a) throw bad('Advance nahi mila');
  if (a.mobile !== cust.mobile) throw bad(`Advance ${a.number} ${a.name} (${a.mobile}) ka hai, is customer ka nahi`);
  if (a.refund_date) throw bad(`Advance ${a.number} wapas ho chuka hai`);
  return a;
}
function checkAdvanceUse(a, calc, input) {
  if (!a) return { amount: 0, fixedMg: 0 };
  const amount = calc.payments.filter(p => p.mode === 'advance').reduce((s, p) => s + p.amount, 0);
  const fixedMg = calc.lines.reduce((s, l, i) => s + (input.lines[i].fixed ? l.net_mg : 0), 0);
  if (amount > a.left) throw bad(`Advance ${a.number} mein sirf ${rs(a.left)} bacha hai`);
  if (fixedMg > a.left_mg)
    throw bad(
      `Rate fix mein sirf ${(a.left_mg / 1000).toFixed(3)} g bacha hai. Zyada weight ke liye line do mein todo: ${(a.left_mg / 1000).toFixed(3)} g rate fix par, baaki aaj ke rate par.`,
    );
  if (fixedMg && a.valid_till && a.valid_till < todayIST())
    throw bad(`Rate fix ${a.valid_till} tak tha, tareekh nikal gayi. Paisa lag sakta hai, rate aaj ka lagega.`);
  return amount || fixedMg ? { id: a.id, number: a.number, amount, fixedMg } : { amount: 0, fixedMg: 0 };
}

// Live total while the bill is being typed. Saves nothing.
export async function preview(body, user) {
  const settings = await getSettings(),
    quote = body.kind === 'quotation';
  const adv = quote ? null : await loadAdvance(body, body.customer || {}, { exceptInvoice: body.edit_id });
  const input = prepareInput(body, await rateMap(), settings, user, adv);
  if (quote) input.payments = [];
  const calc = computeBill(input);
  calc.advance = checkAdvanceUse(adv, calc, input);
  return calc;
}

// Check a bill before it is saved (new or edited): customer details, rates, PAN / udhaar rules, staff discount.
async function checkBill(body, user, kind, exceptInvoice) {
  const settings = await getSettings(),
    rates = await rateMap();
  const c = { name: '', mobile: '', address: '', gstin: '', pan: '', state_code: '', ...(body.customer || {}) };
  const cust = {
    name: str(c.name, 120),
    mobile: str(c.mobile, 15),
    address: str(c.address),
    gstin: str(c.gstin, 15).toUpperCase(),
    pan: str(c.pan, 10).toUpperCase(),
    state_code: str(c.state_code, 2),
  };
  if (cust.mobile && !MOBILE.test(cust.mobile)) throw bad('Mobile 10 ank ka hona chahiye');
  if (cust.gstin && !GSTIN.test(cust.gstin)) throw bad('GSTIN galat hai');
  if (cust.gstin && !cust.state_code) cust.state_code = cust.gstin.slice(0, 2);
  if (cust.pan && !PAN.test(cust.pan)) throw bad('PAN galat hai');
  for (const p of body.payments || []) if (!MODES_IN.includes(p.mode)) throw bad(`Payment mode galat: ${p.mode}`);
  const adv = kind === 'invoice' ? await loadAdvance(body, cust, { exceptInvoice }) : null;
  const input = prepareInput({ ...body, customer: cust }, rates, settings, user, adv);
  if (kind === 'quotation') input.payments = [];
  const calc = computeBill(input);
  const advance = checkAdvanceUse(adv, calc, input);
  if (user.role === 'staff') {
    const disc = calc.lines.reduce((s, l) => s + l.discount, 0);
    if (disc > settings.rules.staff_discount_limit) throw bad(`Staff ${rs(settings.rules.staff_discount_limit)} se zyada discount nahi de sakta`, 403);
  }
  if (kind === 'invoice' && !cust.pan) {
    const byBill = settings.rules.pan_basis === 'bill',
      cash = calc.payments.filter(p => p.mode === 'cash').reduce((s, p) => s + p.amount, 0);
    if ((byBill ? calc.total : cash) > settings.rules.pan_limit)
      throw bad(
        byBill
          ? `${rs(settings.rules.pan_limit)} se bade bill par customer ka PAN zaroori hai`
          : `${rs(settings.rules.pan_limit)} se zyada cash par customer ka PAN zaroori hai`,
      );
  }
  if (kind === 'invoice' && calc.udhaar > 0 && (!cust.name || !cust.mobile)) throw bad('Udhaar ke liye party ka naam aur mobile zaroori hai');
  const data = {
    input: {
      lines: body.lines,
      oldLines: body.oldLines || [],
      customer: cust,
      note: str(body.note, 500),
      rate_reason: str(body.rate_reason),
      advance: advance.id ? { id: advance.id, amount: body.advance.amount } : null,
    },
    calc,
    advance: advance.id ? advance : null,
    interState: input.interState,
    snap: await snapId(settings),
  };
  return { settings, cust, calc, data, advance };
}
async function lockAdvance(session, body, cust, advance, invoiceId) {
  if (!advance?.id) return;
  const a = await loadAdvance(body, cust, { exceptInvoice: invoiceId, session, lock: true });
  if (advance.amount > a.left || advance.fixedMg > a.left_mg) throw bad(`Advance ${a.number} abhi kisi aur bill mein lag gaya; dobara dekho`);
}
// 269ST: one person may not pay ₹2 lakh or more in cash in one day.
async function checkCash(session, calc, partyId, mobile, date, settings) {
  const cash = calc.payments.filter(p => p.mode === 'cash').reduce((s, p) => s + p.amount, 0);
  if (cash && cash + (await cashToday(session, partyId, mobile, date)) >= settings.rules.cash_limit)
    throw bad('Ek aadmi se ek din mein ₹2 lakh ya zyada cash nahi le sakte (269ST). Baaki UPI/bank se lo.');
}

// The money, khata and stock entries an invoice makes (the same for a new bill and an edited one).
async function billEntries(session, { inv, partyId, calc, dueDate, user, advance }) {
  const real = calc.payments.filter(p => p.mode !== 'advance'),
    realSum = real.reduce((s, p) => s + p.amount, 0);
  if (real.length)
    await Payment.create(
      real.map(p => ({
        number: inv.number,
        date: inv.date,
        party_id: partyId,
        invoice_id: inv._id,
        source: 'bill',
        direction: 'in',
        mode: p.mode,
        amount: p.amount,
        note: inv.number,
        user_id: user.id,
      })),
      { session, ordered: true },
    );
  if (partyId) {
    const rows = [
      {
        date: inv.date,
        party_id: partyId,
        ref_type: 'bill',
        ref_no: inv.number,
        invoice_id: inv._id,
        debit: calc.payable,
        due_date: dueDate,
        note: 'Bill',
        user_id: user.id,
      },
    ];
    // Advance money is already a credit in the khata (when it was given), so only the bill's other money is written here.
    if (realSum)
      rows.push({
        date: inv.date,
        party_id: partyId,
        ref_type: 'bill_paid',
        ref_no: inv.number,
        invoice_id: inv._id,
        credit: realSum,
        note: real.map(p => `${p.mode} ${p.amount / 100}`).join(', '),
        user_id: user.id,
      });
    await LedgerEntry.create(rows, { session, ordered: true });
  }
  if (advance?.id)
    await AdvanceUse.create([{ advance_id: advance.id, invoice_id: inv._id, date: inv.date, amount: advance.amount, fixed_mg: advance.fixedMg }], { session });
  await sellHuids(
    session,
    inv,
    calc.lines.map(l => l.huid),
    user,
  );
}
// Take out what billEntries wrote (khata payments made later stay).
async function removeBillEntries(session, inv, user) {
  await Payment.deleteMany({ invoice_id: inv._id, source: 'bill' }, { session });
  await LedgerEntry.deleteMany({ invoice_id: inv._id, ref_type: { $in: ['bill', 'bill_paid'] } }, { session });
  await AdvanceUse.deleteMany({ invoice_id: inv._id }, { session });
  await releaseInvoiceStock(session, inv, user, 'bill_edit');
}

async function billNumber(kind, date, settings, session) {
  const fy = fyLabel(date),
    B = settings.bill;
  if (kind === 'invoice' && B.number_style === 'year') return nextNumber('20' + fy.slice(0, 2), { pad: 3, start: B.invoice_start, session });
  return nextNumber(
    `${kind === 'quotation' ? B.quotation_prefix : B.invoice_prefix}/${fy}`,
    kind === 'invoice' ? { start: B.invoice_start, session } : { session },
  );
}
const money = (cust, calc, isInv, dueDate) => ({
  customer_name: cust.name,
  mobile: cust.mobile,
  address: cust.address,
  gstin: cust.gstin,
  pan: cust.pan,
  state_code: cust.state_code,
  taxable: calc.taxable,
  cgst: calc.cgst,
  sgst: calc.sgst,
  igst: calc.igst,
  round_off: calc.roundOff,
  total: calc.total,
  old_value: calc.oldValue,
  payable: calc.payable,
  udhaar: isInv ? calc.udhaar : 0,
  due_date: isInv ? dueDate : null,
});

// Save a bill or quotation: rules, next number, invoice + payments + khata + stock in ONE transaction.
export async function createBill(body, user, extra = {}) {
  const kind = body.kind === 'quotation' ? 'quotation' : 'invoice';
  const { settings, cust, calc, data, advance } = await checkBill(body, user, kind);
  const date = todayIST();
  return withTx(async session => {
    let partyId = null;
    if (cust.name && cust.mobile) partyId = await upsertParty(cust, session);
    if (kind === 'invoice') {
      await checkCash(session, calc, partyId, cust.mobile, date, settings);
      await lockAdvance(session, body, cust, advance);
    }
    const number = await billNumber(kind, date, settings, session);
    const dueDate = calc.udhaar > 0 ? body.due_date || addDays(date, Number(settings.udhaar.due_days) || 30) : null;
    const validDays = kind === 'quotation' ? Number(body.valid_days || settings.bill.quotation_valid_days) : 0;
    const [inv] = await Invoice.create(
      [
        {
          kind,
          number,
          date,
          party_id: partyId,
          ...money(cust, calc, kind === 'invoice', dueDate),
          valid_days: validDays,
          from_quotation: extra.fromQuotation || null,
          data,
          user_id: user.id,
        },
      ],
      { session },
    );
    if (kind === 'invoice') await billEntries(session, { inv, partyId, calc, dueDate, user, advance });
    if (extra.fromQuotation)
      await Invoice.updateOne(
        { _id: extra.fromQuotation, status: 'active' },
        { status: 'converted', quote_status: 'accepted', converted_to: inv._id },
        { session },
      );
    await audit(user, kind === 'invoice' ? 'invoice_create' : 'quotation_create', kind, number, { total: calc.total, udhaar: calc.udhaar }, session);
    return { id: String(inv._id), number };
  });
}

// Owner: change a saved bill or quotation. Allowed any day unless Settings > Bill > edit_days limits it.
// Number and date stay; the bill's own payments, khata and stock entries are written again. Later khata payments stay.
export async function editBill(user, id, body) {
  const old = await Invoice.findById(id, 'kind date').lean();
  if (!old) throw notFoundErr('Bill');
  const { settings, cust, calc, data, advance } = await checkBill(body, user, old.kind, id);
  const days = Number(settings.bill.edit_days) || 0;
  if (days && daysBetween(old.date, todayIST()) > days) throw bad(`Bill ${days} din se purana hai, ab badla nahi ja sakta (Settings > Bill)`);
  return withTx(async session => {
    const b = await Invoice.findById(id).session(session);
    if (!b || b.status !== 'active') throw bad('Sirf chalu bill / quotation badal sakte hain (cancel, wapsi ya invoice bani quotation nahi)');
    if (b.returned_lines?.length) throw bad('Is bill se kuch saamaan wapas ho chuka hai (credit note), ab ye badla nahi ja sakta');
    const isInv = b.kind === 'invoice';
    const later = isInv ? await laterPaid(b._id, session) : 0;
    if (later > calc.udhaar)
      throw bad(`Is bill par baad mein ${rs(later)} jama ho chuka hai, naya udhaar usse kam nahi ho sakta. Pehle party khate se wo payment hatao ya badlo.`);
    const before = b.toObject();
    if (isInv) await removeBillEntries(session, b, user);
    const partyId = cust.name && cust.mobile ? await upsertParty(cust, session) : null;
    if (later && String(partyId) !== String(b.party_id)) throw bad('Is bill par baad mein payment aa chuka hai, isliye party (mobile) nahi badal sakti');
    if (isInv) {
      await checkCash(session, calc, partyId, cust.mobile, b.date, settings); // the bill's own old payments were removed above
      await lockAdvance(session, body, cust, advance, b._id);
    }
    const dueDate = isInv && calc.udhaar > 0 ? body.due_date || addDays(b.date, Number(settings.udhaar.due_days) || 30) : null;
    // an edit keeps the shop details the bill was first printed with
    if (b.data?.snapshot) {
      data.snapshot = b.data.snapshot;
      delete data.snap;
    } else if (b.data?.snap) data.snap = b.data.snap;
    Object.assign(b, { party_id: partyId, ...money(cust, calc, isInv, dueDate), data, edited_at: new Date(), edited_by: user.id });
    b.markModified('data');
    await b.save({ session });
    if (isInv) await billEntries(session, { inv: b, partyId, calc, dueDate, user, advance });
    await audit(
      user,
      'bill_edit',
      b.kind,
      b.number,
      {
        before: { total: before.total, udhaar: before.udhaar, customer: before.customer_name, data: before.data },
        after: { total: calc.total, udhaar: calc.udhaar, customer: cust.name },
      },
      session,
    );
    return { id: String(b._id), number: b.number };
  });
}

// Owner: delete for good (DELETE typed). Its payments, khata, advance use and stock go with it; the audit log keeps a full copy.
export async function deleteBill(user, id) {
  return withTx(async session => {
    const b = await Invoice.findById(id).session(session).lean();
    if (!b) throw notFoundErr('Bill');
    if (b.status === 'returned' || b.returned_lines?.length) throw bad('Is bill ka credit note (wapsi) ban chuka hai, isliye delete nahi hoga');
    if (await laterPaid(b._id, session)) throw bad('Is bill par baad mein payment aaya hai. Pehle party khate se wo payment hatao.');
    const copy = {
      bill: b,
      payments: await Payment.find({ invoice_id: b._id }).session(session).lean(),
      ledger: await LedgerEntry.find({ invoice_id: b._id }).session(session).lean(),
      advance_uses: await AdvanceUse.find({ invoice_id: b._id }).session(session).lean(),
    };
    await Payment.deleteMany({ invoice_id: b._id }, { session });
    await LedgerEntry.deleteMany({ invoice_id: b._id }, { session });
    await AdvanceUse.deleteMany({ invoice_id: b._id }, { session });
    await releaseInvoiceStock(session, b, user, 'bill_delete');
    await Invoice.updateMany({ converted_to: b._id }, { status: 'active', quote_status: 'open', converted_to: null }, { session }); // its quotation can be used again
    await Invoice.deleteOne({ _id: b._id }, { session });
    // The newest bill of its series: the next bill takes this number again, so no gap. An older one keeps its gap.
    const cut = b.number.lastIndexOf('/');
    await Counter.updateOne({ _id: b.number.slice(0, cut), n: Number(b.number.slice(cut + 1)) }, { $inc: { n: -1 } }, { session });
    await audit(user, 'bill_delete', b.kind, b.number, copy, session);
  });
}

// List with search (number, name, mobile), date range, status. Newest first, paged.
export async function listBills({ kind = 'invoice', from, to, q, status, staff, mode, metal, page = 1, limit = 50 }) {
  const f = { kind: kind === 'quotation' ? 'quotation' : 'invoice' };
  if (from || to) f.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (status) f.status = status;
  if (staff) f.user_id = oid(staff);
  const re = like(q);
  if (re) f.$or = [{ number: re }, { customer_name: re }, { mobile: re }, { gstin: re }, { pan: re }];
  if (re && /^\d+(\.\d{1,2})?$/.test(String(q).trim())) f.$or.push({ total: toPaise(q) }); // "71173" finds a ₹71,173 bill
  if (MODES_IN.includes(mode)) f['data.calc.payments.mode'] = mode;
  if (metal === 'gold' || metal === 'silver') f['data.calc.lines.metal_type'] = metal;
  limit = Math.min(Number(limit) || 50, 300);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * limit;
  const [rows, total] = await Promise.all([
    Invoice.find(f, 'kind number date customer_name mobile total payable udhaar status quote_status valid_days user_id')
      .sort({ _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate('user_id', 'name')
      .lean(),
    Invoice.countDocuments(f),
  ]);
  const today = todayIST();
  return {
    rows: rows.map(r => ({
      ...r,
      id: String(r._id),
      staff: r.user_id?.name || '',
      ...(r.kind === 'quotation'
        ? {
            quote_state: quoteState(r, today),
          }
        : {}),
    })),
    total,
  };
}

// quotation shown as expired once its valid days are over (still open)
const quoteState = (r, today = todayIST()) =>
  r.status !== 'active' ? 'accepted' : r.quote_status === 'rejected' ? 'rejected' : addDays(r.date, r.valid_days || 0) < today ? 'expired' : 'open';

// One bill with its payments (at the bill, advance used, later khata payments), what is still open and the UPI QR.
export async function getBill(id) {
  const b = await Invoice.findById(id).lean();
  if (!b) throw notFoundErr('Bill');
  const staff = await User.findById(b.user_id, 'name').lean();
  const settings = await getSettings();
  const payments = (await Payment.find({ invoice_id: b._id, cancelled: false }, 'mode amount date').sort({ _id: 1 }).lean()).map(p => ({
    mode: p.mode,
    amount: p.amount,
    date: p.date,
  }));
  for (const u of await AdvanceUse.find({ invoice_id: b._id, cancelled: false }).populate('advance_id', 'number purity rate').lean())
    payments.push({
      mode: 'advance',
      amount: u.amount,
      date: u.date,
      number: u.advance_id?.number,
      fixed_mg: u.fixed_mg,
      purity: u.advance_id?.purity,
      rate: u.advance_id?.rate,
    });
  for (const l of await LedgerEntry.find({ invoice_id: b._id, ref_type: 'payment' }).lean())
    payments.push({ mode: 'khata', amount: l.credit, date: l.date, number: l.ref_no, note: l.note });
  const open = b.kind === 'invoice' ? Math.max(b.udhaar - (b.party_id ? await laterPaid(b._id) : 0), 0) : b.udhaar;
  const qrAmount = b.kind === 'invoice' ? open : b.payable;
  let qr = null;
  if (settings.upi.qr && settings.upi.id && qrAmount > 0 && b.status === 'active')
    qr = await QRCode.toDataURL(upiLink({ upiId: settings.upi.id, payee: settings.upi.payee || settings.shop.name, paise: qrAmount, note: b.number }), {
      margin: 1,
      width: 220,
    });
  const creditNotes = b.kind === 'invoice' ? await CreditNote.find({ invoice_id: b._id }).sort({ _id: 1 }).lean() : [];
  return {
    bill: { ...b, id: String(b._id), staff: staff?.name || '', ...(b.kind === 'quotation' ? { quote_state: quoteState(b) } : {}) },
    payments,
    open,
    qr,
    words: inWords(b.total),
    settings: await docSettings(b.data),
    creditNotes,
    refundable: b.kind === 'invoice' && b.status === 'active' ? await refundable(b) : 0,
  };
}

// Owner: cancel a bill made by mistake, any day. Money and stock are reversed; the bill stays as CANCELLED.
export async function cancelBill(user, id, body) {
  const reason = str(body.reason);
  if (!reason) throw bad('Cancel karne ka kaaran likho');
  await withTx(async session => {
    const b = await Invoice.findById(id).session(session);
    if (!b || b.status !== 'active') throw bad('Ye bill cancel nahi ho sakta');
    if (b.returned_lines?.length) throw bad('Is bill se kuch saamaan wapas ho chuka hai (credit note), ab ye cancel nahi hoga');
    if (await LedgerEntry.exists({ invoice_id: b._id, ref_type: 'payment' }).session(session))
      throw bad('Is bill par baad mein payment aa chuka hai. Pehle us payment ko sambhalo.');
    Object.assign(b, { status: 'cancelled', cancel_reason: reason, cancelled_by: user.id, cancelled_at: new Date() });
    await b.save({ session });
    await Payment.updateMany({ invoice_id: b._id }, { cancelled: true }, { session });
    const fromAdv = (await AdvanceUse.find({ invoice_id: b._id, cancelled: false }).session(session).lean()).reduce((s, u) => s + u.amount, 0);
    await AdvanceUse.updateMany({ invoice_id: b._id }, { cancelled: true }, { session }); // the advance is free again
    if (b.party_id && b.kind === 'invoice')
      // reverse, never delete: the khata keeps the trail. Advance money goes back to the advance.
      await LedgerEntry.create(
        [
          {
            date: todayIST(),
            party_id: b.party_id,
            ref_type: 'cancel',
            ref_no: b.number,
            invoice_id: b._id,
            credit: b.payable,
            debit: b.payable - b.udhaar - fromAdv,
            note: 'Bill cancel: ' + reason,
            user_id: user.id,
          },
        ],
        { session },
      );
    await releaseInvoiceStock(session, b, user, 'bill_cancel');
    await audit(user, 'bill_cancel', b.kind, b.number, { reason }, session);
  });
}

// Money the customer has put into this bill and not yet got back: at the bill, later khata payments, old gold
// exchanged, minus refunds of earlier credit notes. A refund can never be more than this.
async function refundable(b, session) {
  const back = (
    await CreditNote.find({ invoice_id: b._id }, 'refund')
      .session(session || null)
      .lean()
  ).reduce((x, c) => x + c.refund, 0);
  return b.payable - b.udhaar + (await laterPaid(b._id, session, true)) + b.old_value - back;
}

// Sales return on any later day: the whole bill or some of its lines. GST credit note for the returned lines, money
// back and / or credit in the khata, those pieces back in stock. When every line is back the bill becomes RETURNED.
// body: { reason, lines?: [line index] (default: all not yet returned), payments: [{ mode, amount }] }
export async function returnBill(user, id, body) {
  const reason = str(body.reason);
  if (!reason) throw bad('Wapsi ka kaaran likho');
  const refunds = (body.payments || []).map(p => ({ mode: p.mode, amount: toPaise(p.amount) })).filter(p => p.amount);
  for (const p of refunds) if (!MODES_IN.includes(p.mode) || p.amount < 0) throw bad('Wapas diya paisa galat hai');
  const refund = refunds.reduce((x, p) => x + p.amount, 0);
  const settings = await getSettings(),
    snap = await snapId(settings);
  return withTx(async session => {
    const b = await Invoice.findById(id).session(session);
    if (!b || b.kind !== 'invoice' || b.status !== 'active') throw bad('Is bill ki wapsi nahi ho sakti');
    const lines = b.data.calc.lines,
      done = new Set(b.returned_lines || []);
    const left = lines.map((_, i) => i).filter(i => !done.has(i));
    const pick = body.lines == null ? left : [...new Set(body.lines.map(Number))];
    if (!pick.length) throw bad('Kaunsa saamaan wapas aaya, chuno');
    if (pick.some(i => !left.includes(i))) throw bad('Ye line is bill mein nahi hai ya pehle hi wapas ho chuki hai');
    const last = pick.length === left.length; // this return takes back everything still with the customer
    let amt;
    if (last) {
      // the remainder, so all credit notes of a bill add up to the bill exactly
      const prev = await CreditNote.find({ invoice_id: b._id }).session(session).lean();
      const less = k => b[k] - prev.reduce((x, c) => x + c[k], 0);
      amt = { taxable: less('taxable'), cgst: less('cgst'), sgst: less('sgst'), igst: less('igst'), total: less('total') };
    } else {
      const taxable = pick.reduce((x, i) => x + lines[i].amount, 0);
      const part = k => (b.taxable ? Math.round((b[k] * taxable) / b.taxable) : 0); // same GST rate as the bill
      amt = { taxable, cgst: part('cgst'), sgst: part('sgst'), igst: part('igst') };
      amt.total = Math.round((taxable + amt.cgst + amt.sgst + amt.igst) / 100) * 100; // whole rupees, like the bill
    }
    const given = await refundable(b, session);
    const most = Math.min(amt.total, given);
    if (refund > most) throw bad(`Is wapsi par zyada se zyada ${rs(most)} wapas de sakte ho`);
    if (!b.party_id && refund !== most) throw bad(`Bina party wale bill par poora ${rs(most)} wapas dena hoga`);
    const date = todayIST();
    const number = await nextNumber(`${settings.bill.credit_prefix || 'CN'}/${fyLabel(date)}`, { session });
    const [cn] = await CreditNote.create(
      [
        {
          number,
          date,
          invoice_id: b._id,
          party_id: b.party_id,
          reason,
          ...amt,
          refund,
          data: { refunds, given, lines: pick.sort((x, y) => x - y), full: last && !done.size, snap },
          user_id: user.id,
        },
      ],
      { session },
    );
    b.returned_lines = [...done, ...pick].sort((x, y) => x - y);
    if (last) b.status = 'returned';
    await b.save({ session });
    if (refunds.length)
      await Payment.create(
        refunds.map(p => ({
          number,
          date,
          party_id: b.party_id,
          source: 'return',
          direction: 'out',
          mode: p.mode,
          amount: p.amount,
          note: `${number} wapsi (${b.number})`,
          user_id: user.id,
        })),
        { session, ordered: true },
      );
    if (b.party_id)
      await LedgerEntry.create(
        [
          {
            date,
            party_id: b.party_id,
            ref_type: 'return',
            ref_no: number,
            invoice_id: b._id,
            credit: amt.total,
            debit: refund,
            note: `Bill ${b.number} wapsi${last && !done.size ? '' : ` (${pick.length} line)`}: ${reason}`,
            user_id: user.id,
          },
        ],
        { session },
      );
    const huids = pick.map(i => lines[i].huid).filter(Boolean);
    if (last) await releaseInvoiceStock(session, b, user, 'return');
    else if (huids.length) await releaseInvoiceStock(session, b, user, 'return', huids);
    await audit(user, 'bill_return', 'invoice', b.number, { credit_note: number, lines: pick, total: amt.total, refund, reason }, session);
    return { id: String(cn._id), number };
  });
}

// Quotation -> real bill at today's rate (owner may keep the quotation's rate).
export async function convertQuotation(user, id, body) {
  const qt = await Invoice.findOne({ _id: id, kind: 'quotation' }).lean();
  if (!qt || qt.status !== 'active') throw bad('Quotation nahi mili ya pehle hi badal chuki hai');
  const state = quoteState(qt),
    rejected = state === 'rejected',
    expired = state === 'expired';
  if ((rejected || expired) && !(body.override && user.role === 'owner'))
    throw bad(
      `Quotation ${rejected ? 'mana ho chuki' : 'ki validity khatam'} hai. Sirf owner "phir bhi bill banao" chun kar bana sakta hai.`,
      409,
      'quote_closed',
    );
  let lines = qt.data.input.lines;
  if (body.keepQuotationRate) {
    if (user.role !== 'owner') throw bad('Quotation wala rate sirf owner rakh sakta hai', 403);
    lines = lines.map((l, i) => ({ ...l, rate: (qt.data.calc.lines[i].rate / 100).toFixed(2) }));
  }
  const r = await createBill(
    {
      kind: 'invoice',
      customer: { ...qt.data.input.customer, ...(body.customer || {}) },
      lines,
      oldLines: body.oldLines || qt.data.input.oldLines,
      payments: body.payments || [],
      due_date: body.due_date,
      advance: body.advance,
    },
    user,
    { fromQuotation: qt._id },
  );
  await audit(user, 'quotation_convert', 'quotation', qt.number, {
    invoice: r.number,
    ...(rejected || expired ? { override: rejected ? 'rejected' : 'expired' } : {}),
  });
  return r;
}

// Quotation follow-up: mark rejected (customer said no) or open again.
export async function setQuoteStatus(user, id, status) {
  if (!['open', 'rejected'].includes(status)) throw bad('Status galat hai');
  const u = await Invoice.updateOne({ _id: id, kind: 'quotation', status: 'active' }, { quote_status: status });
  if (!u.matchedCount) throw bad('Quotation nahi mili ya bill ban chuki hai');
  await audit(user, 'quotation_status', 'quotation', id, { status });
}

export async function getCreditNote(id) {
  const cn = await CreditNote.findById(id).lean();
  if (!cn) throw notFoundErr('Credit note');
  const bill = await Invoice.findById(cn.invoice_id).lean();
  return { creditNote: { ...cn, id: String(cn._id) }, bill, settings: await docSettings(cn.data), words: inWords(cn.total) };
}
