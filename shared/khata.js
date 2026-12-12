// Party / khata logic shared by billing, khata, reports and AI services (same database).
import { q, one, getSettings } from './db.js';
import { aging, udhaarNext } from './calc.js';
import { bad, MOBILE, todayIST } from './http.js';

export async function upsertParty(c, conn, strict = false) {
  const name = String(c.name || '').trim(),
    mobile = String(c.mobile || '').trim();
  if (!name || !MOBILE.test(mobile)) throw bad('Party ka naam aur sahi 10 ank ka mobile chahiye');
  const fill = `address=IF(?<>'',?,address), gstin=IF(?<>'',?,gstin), state_code=IF(?<>'',?,state_code), pan=IF(?<>'',?,pan)`;
  const fillArgs = [c.address || '', c.address || '', c.gstin || '', c.gstin || '', c.state_code || '', c.state_code || '', c.pan || '', c.pan || ''];
  const ex = await one('SELECT id FROM parties WHERE mobile=?', [mobile], conn);
  if (ex) {
    if (strict) throw bad('Is mobile se party pehle se hai');
    await q(`UPDATE parties SET ${fill} WHERE id=?`, [...fillArgs, ex.id], conn);
    return ex.id;
  }
  const row = [name, mobile, c.address || '', (c.gstin || '').toUpperCase(), c.state_code || '', (c.pan || '').toUpperCase()];
  if (strict) {
    try {
      return (await q('INSERT INTO parties (name, mobile, address, gstin, state_code, pan) VALUES (?,?,?,?,?,?)', row, conn)).insertId;
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw bad('Is mobile se party pehle se hai');
      throw e;
    }
  }
  // Another counter may save a bill for this same new customer at this very moment: then use the party it made.
  const r = await q(
    `INSERT INTO parties (name, mobile, address, gstin, state_code, pan) VALUES (?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id), ${fill}`,
    [...row, ...fillArgs],
    conn,
  );
  return r.insertId;
}

export async function openBills(partyId, conn) {
  return q(
    `SELECT i.id, i.number, i.date, i.due_date, i.udhaar,
      i.udhaar - COALESCE((SELECT SUM(credit) FROM ledger l WHERE l.invoice_id=i.id AND l.ref_type='payment'),0) open_amount
    FROM invoices i WHERE i.party_id=? AND i.kind='invoice' AND i.status='active' AND i.udhaar>0 HAVING open_amount>0 ORDER BY i.date`,
    [partyId],
    conn,
  );
}

export async function cashToday(conn, partyId, mobile, date) {
  if (!partyId && !mobile) return 0;
  const r = await one(
    `SELECT COALESCE(SUM(p.amount),0) s FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id
    WHERE p.date=? AND p.direction='in' AND p.mode='cash' AND p.cancelled=0 AND (p.party_id=? OR i.mobile=?)`,
    [date, partyId || 0, mobile || '-'],
    conn,
  );
  return Number(r.s);
}

// One advance with what is used (in active bills) and what is left: money and rate-fixed grams.
// exceptInvoice: leave out that bill's own use (a bill being edited). lock: FOR UPDATE inside a transaction.
export async function advanceState(id, conn, { exceptInvoice = 0, lock = false } = {}) {
  const a = await one(`SELECT a.*, p.name, p.mobile FROM advances a JOIN parties p ON p.id=a.party_id WHERE a.id=?${lock ? ' FOR UPDATE' : ''}`, [id], conn);
  if (!a) return null;
  const u = await one(
    `SELECT COALESCE(SUM(amount),0) amt, COALESCE(SUM(fixed_mg),0) mg FROM advance_uses WHERE advance_id=? AND cancelled=0 AND invoice_id<>?`,
    [id, exceptInvoice],
    conn,
  );
  a.used = Number(u.amt);
  a.used_mg = Number(u.mg);
  a.left = Number(a.amount) - a.used - Number(a.refunded);
  a.left_mg = a.rate && !a.refund_date ? Math.max(0, Number(a.weight_mg) - a.used_mg) : 0;
  a.status = a.refund_date ? 'wapas' : a.left > 0 || a.left_mg > 0 ? 'chalu' : 'poora';
  return a;
}

// Everyone who owes the shop (or whom the shop owes), with how old the money is and what to do next.
// The database first picks the parties whose khata does not add up to 0 (index ledger.party_bal); only their rows are read.
// partyId: only that one party (its profile), so the page does not fetch everyone.
// Requests that arrive while the full list is being built (dashboard + menu badge on first load) share that one build.
// Never cached after it finishes, so a new payment always shows. Callers must not change the rows they get.
let building = null;
export function udhaarList(partyId = 0) {
  if (partyId) return buildUdhaarList(partyId);
  return (building ||= buildUdhaarList(0).finally(() => (building = null)));
}

async function buildUdhaarList(partyId) {
  const today = todayIST(),
    settings = await getSettings();
  const ids = (await q('SELECT party_id FROM ledger WHERE ? = 0 OR party_id = ? GROUP BY party_id HAVING SUM(debit - credit) <> 0', [partyId, partyId])).map(
    r => r.party_id,
  );
  // Rows of those parties, 5000 ids per query (IN on an index beats a JOIN on the grouped list here).
  const of = async sql => {
    const out = [];
    for (let i = 0; i < ids.length; i += 5000) out.push(...(await q(sql, [ids.slice(i, i + 5000)])));
    return out;
  };
  const byDateId = (a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id;
  const rows = (await of('SELECT id, party_id, date, ref_type, debit, credit, due_date, created_at FROM ledger WHERE party_id IN (?)')).sort(byDateId);
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.party_id)) by.set(r.party_id, []);
    by.get(r.party_id).push({ ...r, debit: Number(r.debit), credit: Number(r.credit) });
  }
  const parties = new Map((await of('SELECT id, name, mobile, address FROM parties WHERE id IN (?)')).map(p => [p.id, p]));

  // Follow-up diary: last reminder, how many reminders, latest promise (vaada) per party.
  const fu = new Map();
  for (const f of (await of('SELECT id, party_id, date, kind, promise_date, promise_amount, created_at FROM udhaar_followups WHERE party_id IN (?)')).sort(
    (a, b) => a.id - b.id,
  )) {
    const x = fu.get(f.party_id) || { lastReminder: null, reminders: 0, promise: null };
    if (f.kind === 'reminder') {
      x.lastReminder = f.date;
      x.reminders++;
    }
    if (f.kind === 'promise') x.promise = { date: f.date, at: f.created_at, promise_date: f.promise_date, promise_amount: Number(f.promise_amount) };
    fu.set(f.party_id, x);
  }

  const out = [];
  for (const [pid, es] of by) {
    const balance = es.reduce((s, e) => s + e.debit - e.credit, 0);
    if (!balance) continue;
    const age = aging(es, today),
      f = fu.get(pid) || { lastReminder: null, reminders: 0, promise: null };
    // Money entered after the vaada was written down counts towards keeping it.
    const paidSince = f.promise ? es.filter(e => e.created_at >= f.promise.at).reduce((s, e) => s + e.credit, 0) : 0;
    const next = udhaarNext({
      balance,
      overdue: age.overdue,
      lastReminder: f.lastReminder,
      promise: f.promise,
      paidSince,
      today,
      everyDays: Number(settings.udhaar.remind_every_days) || 7,
    });
    // Last money received from this party: at the bill, later in the khata, or as advance (not old gold, returns or cancels).
    const lp = es.findLast(e => e.credit > 0 && ['payment', 'bill_paid', 'advance'].includes(e.ref_type));
    out.push({ ...parties.get(pid), balance, ...age, ...f, next, lastPaid: lp ? { date: lp.date, amount: lp.credit } : null });
  }
  return out.sort((a, b) => (b.oldestDays ?? -1) - (a.oldestDays ?? -1) || b.balance - a.balance);
}
