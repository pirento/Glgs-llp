// Party / khata logic shared by billing, khata, reports and AI services (same database).
import { q, one } from './db.js';
import { aging } from './calc.js';
import { bad, MOBILE, todayIST } from './http.js';

export async function upsertParty(c, conn, strict = false) {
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

export async function openBills(partyId, conn) {
  return q(`SELECT i.id, i.number, i.date, i.due_date, i.udhaar,
      i.udhaar - COALESCE((SELECT SUM(credit) FROM ledger l WHERE l.invoice_id=i.id AND l.ref_type='payment'),0) open_amount
    FROM invoices i WHERE i.party_id=? AND i.kind='invoice' AND i.status='active' AND i.udhaar>0 HAVING open_amount>0 ORDER BY i.date`, [partyId], conn);
}

export async function cashToday(conn, partyId, mobile, date) {
  if (!partyId && !mobile) return 0;
  const r = await one(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id
    WHERE p.date=? AND p.direction='in' AND p.mode='cash' AND p.cancelled=0 AND (p.party_id=? OR i.mobile=?)`, [date, partyId || 0, mobile || '-'], conn);
  return Number(r.s);
}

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
