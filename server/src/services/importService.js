// Bulk import of old paper records (purana udhaar, purani girvi) from a CSV made in Excel.
// Two steps: a dry run that shows every row with its problem, then "commit" saves all rows in one transaction.
// Each import is a batch; the owner can undo the whole batch on the same day.
import { Party, Girvi, GirviPayment, LedgerEntry, ImportBatch } from '../models/index.js';
import { toPaise, toMg, toBp } from '../utils/calc.js';
import { bad } from '../utils/http.js';
import { todayIST, addDays } from '../utils/dates.js';
import { withTx } from '../utils/tx.js';
import { getSettings } from './settingsService.js';
import { audit } from './auditService.js';
import { upsertParty } from './partyService.js';

const MAX_ROWS = 2000; // Hostinger: one request must finish in 120 s

const TEMPLATES = {
  udhaar: [
    'Party ka naam',
    'Mobile',
    'Gaon/pata',
    'Baaki amount',
    'Kisko dena hai (Dukaan ko / Party ko)',
    'Udhaar ki tareekh (DD-MM-YYYY)',
    'Purana bill number',
    'Note',
  ],
  girvi: [
    'Purana girvi number',
    'Naam',
    'Mobile',
    'Pata',
    'Girvi ki tareekh (DD-MM-YYYY)',
    'Saamaan',
    'Metal aur purity',
    'Gross weight (g)',
    'Net weight (g)',
    'Diya hua mool',
    'Byaaj dar (% mahina)',
    'Ab tak jama',
    'Haalat (Chalu / Chhuda / Neelam)',
    'Note',
  ],
};
const EXAMPLES = {
  udhaar: ['Ramesh Kumar', '9876543210', 'Basti', '25000', 'Dukaan ko', '15-03-2025', '1234', 'Shaadi ka set'],
  girvi: [
    'G-1023',
    'Sita Devi',
    '9876501234',
    'Basti',
    '10-01-2025',
    'Sone ki chain',
    'Gold 22K',
    '12.500',
    '12.100',
    '40000',
    '2',
    '8000',
    'Chalu',
    'Rack 3, packet 17',
  ],
};

// One CSV cell: quote it when it has a comma, quote or new line.
const cell = v => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function importTemplate(kind) {
  if (!TEMPLATES[kind]) throw bad('Template nahi mila', 404);
  return [TEMPLATES[kind], EXAMPLES[kind]].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// RFC-4180-ish CSV parser (quotes, commas and newlines inside quotes).
export function parseCsv(text) {
  const rows = [];
  let row = [],
    f = '',
    inQ = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          f += '"';
          i++;
        } else inQ = false;
      } else f += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else f += ch;
  }
  if (f !== '' || row.length) {
    row.push(f);
    rows.push(row);
  }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

// Accepts 25-03-2024, 25/03/2024 or 2024-03-25; returns YYYY-MM-DD or null.
function date(s) {
  const m = String(s)
    .trim()
    .match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(iso + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
// Run a converter (toPaise, toMg ...) and return null instead of throwing.
const num = (s, fn) => {
  try {
    const v = fn(s);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};

// Check one udhaar row; returns { row, errors }.
function checkUdhaar(c, today) {
  const [name, mobile, address, amount, kisko, dt, billNo, note] = c.map(s => String(s ?? '').trim());
  const e = [];
  if (!name) e.push('naam khaali');
  if (!/^[6-9]\d{9}$/.test(mobile)) e.push('mobile 10 ank ka nahi');
  const amt = num(amount, toPaise);
  if (!(amt > 0)) e.push('amount galat');
  const k = kisko.toLowerCase();
  if (!['dukaan ko', 'party ko'].includes(k)) e.push('"Kisko dena hai" mein Dukaan ko / Party ko likho');
  const d = date(dt);
  if (!d) e.push('tareekh DD-MM-YYYY mein nahi');
  else if (d > today) e.push('tareekh aage ki hai');
  return { e, v: { name, mobile, address, amount: amt, shopGets: k === 'dukaan ko', date: d, billNo, note } };
}

// Check one girvi row; returns { row, errors }.
function checkGirvi(c, today) {
  const [oldNo, name, mobile, address, dt, item, metal, gross, net, principal, rate, paid, status, note] = c.map(s => String(s ?? '').trim());
  const e = [];
  if (!oldNo) e.push('girvi number khaali');
  if (!name) e.push('naam khaali');
  if (mobile && !/^[6-9]\d{9}$/.test(mobile)) e.push('mobile 10 ank ka nahi');
  const d = date(dt);
  if (!d) e.push('tareekh DD-MM-YYYY mein nahi');
  else if (d > today) e.push('tareekh aage ki hai');
  if (!item) e.push('saamaan khaali');
  if (!metal) e.push('metal/purity khaali');
  const g = num(gross, toMg),
    n = num(net, toMg);
  if (!(g > 0) || !(n > 0) || n > g) e.push('weight galat (net, gross se zyada nahi ho sakta)');
  const p = num(principal, toPaise);
  if (!(p > 0)) e.push('mool galat');
  const r = num(rate, toBp);
  if (!(r >= 0) || r > 1000) e.push('byaaj dar galat');
  const pd = paid ? num(paid, toPaise) : 0;
  if (pd == null || pd < 0) e.push('jama galat');
  const st = status.toLowerCase();
  if (!['chalu', 'chhuda', 'neelam'].includes(st)) e.push('haalat Chalu/Chhuda/Neelam likho');
  return { e, v: { oldNo, name, mobile, address, date: d, item, metal, gross: g, net: n, principal: p, rate: r, paid: pd, status: st, note } };
}

export async function importRows(kind, csv, commit, user, fileName = '') {
  if (!TEMPLATES[kind]) throw bad('Import type galat', 404);
  const rows = parseCsv(String(csv || ''));
  if (rows.length && /naam|number/i.test(rows[0].join(' '))) rows.shift(); // header
  if (!rows.length) throw bad('File khaali hai');
  if (rows.length > MAX_ROWS) throw bad(`Ek baar mein ${MAX_ROWS} line tak. File ko chhote hisson mein baanto.`);
  const today = todayIST();
  const good = [],
    errors = [],
    seen = new Map(),
    names = new Map();
  const checked = rows.map(r => (kind === 'udhaar' ? checkUdhaar(r, today) : checkGirvi(r, today)));
  const existing = new Map(
    (await Party.find({ mobile: { $in: checked.map(c => c.v.mobile).filter(Boolean) } }, 'name mobile').lean()).map(p => [p.mobile, p.name]),
  );
  const usedNos =
    kind === 'girvi'
      ? new Set((await Girvi.find({ old_no: { $in: checked.map(c => c.v.oldNo).filter(Boolean) } }, 'old_no').lean()).map(g => g.old_no))
      : new Set();
  for (const [i, r] of rows.entries()) {
    const { e, v } = checked[i];
    const key = kind === 'udhaar' ? [v.mobile, v.amount, v.date, v.billNo].join('|') : v.oldNo;
    if (seen.has(key)) e.push(`line ${seen.get(key)} jaisi hi hai (do baar)`);
    else seen.set(key, i + 2);
    if (v.mobile && v.name) {
      if (names.has(v.mobile) && names.get(v.mobile) !== v.name.toLowerCase()) e.push('ek mobile par do alag naam');
      names.set(v.mobile, v.name.toLowerCase());
      const ex = existing.get(v.mobile);
      if (ex && ex.toLowerCase() !== v.name.toLowerCase()) e.push(`ye mobile pehle se "${ex}" ke naam par hai`);
    }
    if (kind === 'girvi' && usedNos.has(v.oldNo)) e.push('ye girvi number pehle se import hai');
    (e.length ? errors : good).push({ line: i + 2, raw: r, reason: e.join('; '), v });
  }
  const errorCsv = errors.length ? [[...TEMPLATES[kind], 'Galti'], ...errors.map(x => [...x.raw, x.reason])].map(r => r.map(cell).join(',')).join('\r\n') : '';
  const summary = { total: rows.length, ok: good.length, bad: errors.length, errors: errors.map(x => ({ line: x.line, reason: x.reason })), errorCsv };
  if (!commit) return summary;
  if (errors.length) throw bad('Pehle saari galat lines theek karo, phir save karo');

  const dueDays = Number((await getSettings()).udhaar.due_days) || 30;
  const batch = await withTx(async session => {
    const [b] = await ImportBatch.create([{ kind, rows_count: good.length, file_name: String(fileName || '').slice(0, 120), user_id: user.id }], { session });
    for (const { v } of good) {
      if (kind === 'udhaar') {
        const pid = await upsertParty(v, session);
        await LedgerEntry.create(
          [
            {
              date: v.date,
              party_id: pid,
              ref_type: 'opening',
              ref_no: v.billNo,
              debit: v.shopGets ? v.amount : 0,
              credit: v.shopGets ? 0 : v.amount,
              due_date: v.shopGets ? addDays(v.date, dueDays) : null,
              note: v.note || 'Purana udhaar (import)',
              import_batch: b._id,
              user_id: user.id,
            },
          ],
          { session },
        );
      } else {
        const pid = v.mobile ? await upsertParty(v, session) : null;
        await Girvi.create(
          [
            {
              old_no: v.oldNo,
              party_id: pid,
              name: v.name,
              mobile: v.mobile,
              address: v.address,
              date: v.date,
              item: v.item,
              metal: v.metal,
              gross_mg: v.gross,
              net_mg: v.net,
              principal: v.principal,
              rate_bp: v.rate,
              paid: v.paid,
              status: v.status,
              note: v.note,
              import_batch: b._id,
              user_id: user.id,
            },
          ],
          { session },
        );
      }
    }
    await audit(user, 'import_' + kind, 'import', b._id, { rows: good.length }, session);
    return String(b._id);
  });
  return { ...summary, batch };
}

export const listBatches = async () =>
  (await ImportBatch.find().sort({ _id: -1 }).populate('user_id', 'name').lean()).map(b => ({ ...b, id: String(b._id), user: b.user_id?.name || '' }));

export async function undoBatch(user, id) {
  await withTx(async session => {
    const b = await ImportBatch.findById(id).session(session);
    if (!b || b.undone) throw bad('Batch nahi mila');
    const madeOn = new Date(b.created_at.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
    if (madeOn !== todayIST()) throw bad('Sirf aaj ka batch wapas liya ja sakta hai');
    if (b.kind === 'girvi') {
      const ids = (await Girvi.find({ import_batch: b._id }, '_id').session(session).lean()).map(g => g._id);
      if (await GirviPayment.exists({ girvi_id: { $in: ids } }).session(session))
        throw bad('Is batch ki girvi par len-den ho chuka hai, ab wapas nahi le sakte');
      await Girvi.deleteMany({ import_batch: b._id }, { session });
    } else {
      const ids = (await LedgerEntry.find({ import_batch: b._id }, '_id').session(session).lean()).map(e => e._id);
      if (await LedgerEntry.exists({ opening_id: { $in: ids } }).session(session))
        throw bad('Is batch ke udhaar par jama ho chuka hai, ab wapas nahi le sakte');
      await LedgerEntry.deleteMany({ import_batch: b._id }, { session });
    }
    b.undone = true;
    await b.save({ session });
    await audit(user, 'import_undo', 'import', b._id, { kind: b.kind, rows: b.rows_count }, session);
  });
}
