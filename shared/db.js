// Database: the MySQL connection pool, small query helpers, table creation/upgrades,
// the audit log, bill number series and the default shop settings.
import mysql from 'mysql2/promise';
import fs from 'node:fs';

export const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'glgs',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'glgs',
  connectionLimit: 8,
  dateStrings: true,
  supportBigNumbers: true,
  multipleStatements: true,
  timezone: '+05:30',
});
// NOW(), CURDATE() and created_at must be shop time (IST) even when the DB server clock runs on UTC.
pool.pool.on('connection', c => c.query("SET time_zone='+05:30'"));

export const q = async (sql, params = [], conn = pool) => (await conn.query(sql, params))[0];
export const one = async (sql, params, conn) => (await q(sql, params, conn))[0];

// Run fn(conn) in one transaction. When two counters save at the same moment MariaDB may stop one with a deadlock;
// everything of that try was rolled back, so it simply runs again (up to 3 tries).
export async function tx(fn) {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.getConnection();
    try {
      await c.beginTransaction();
      const r = await fn(c);
      await c.commit();
      return r;
    } catch (e) {
      await c.rollback();
      if (attempt >= 3 || !['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(e.code)) throw e;
    } finally {
      c.release();
    }
    await new Promise(r => setTimeout(r, 20 + Math.random() * 80 * attempt));
  }
}

// Creates missing tables. Retries while the database is still starting (docker / server reboot).
export async function migrate(tries = 30) {
  const sql = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  for (let i = 1; ; i++) {
    try {
      await pool.query(sql);
      await upgrade();
      return;
    } catch (e) {
      if (i >= tries || !['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST'].includes(e.code)) throw e;
      console.log(`Database abhi tayyar nahi (${e.code}), ${i}/${tries} — 2 second baad phir koshish`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

// Bring databases made by older versions up to date (CREATE TABLE IF NOT EXISTS does not change old tables).
async function upgrade() {
  const col = async (t, c) =>
    one(`SELECT column_type ct FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name=?`, [t, c]);
  if (!(await col('users', 'email'))) {
    // before Clerk login: username/password users
    await q(`ALTER TABLE users ADD COLUMN email VARCHAR(190) NULL UNIQUE, ADD COLUMN clerk_id VARCHAR(64) NULL UNIQUE,
      MODIFY username VARCHAR(60) NULL, MODIFY pass_hash VARCHAR(255) NULL`);
    console.log('users table: email/clerk_id jode. Purane users ko owner Users page se email ke saath dobara jode.');
  }
  if (!String((await col('invoices', 'status')).ct).includes('returned'))
    await q(`ALTER TABLE invoices MODIFY status ENUM('active','cancelled','converted','returned') NOT NULL DEFAULT 'active'`);
  if (!String((await col('stock', 'status')).ct).includes('approval'))
    await q(`ALTER TABLE stock MODIFY status ENUM('in','sold','out','approval') NOT NULL DEFAULT 'in',
      ADD COLUMN approval_name VARCHAR(120) DEFAULT '', ADD COLUMN approval_mobile VARCHAR(10) DEFAULT '', ADD COLUMN approval_date DATE NULL`);
  for (const t of ['invoices', 'purchases'])
    if (!(await col(t, 'edited_at'))) await q(`ALTER TABLE ${t} ADD COLUMN edited_at DATETIME NULL, ADD COLUMN edited_by INT NULL`);
  // Indexes for lookups that otherwise read the whole table (slow once there are lakhs of bills).
  const INDEXES = [
    ['ledger', 'invoice_id'],
    ['payments', 'invoice_id'],
    ['payments', 'party_id'],
    ['stock', 'invoice_id'],
    ['parties', 'name'],
    ['advance_uses', 'advance_id'],
  ];
  for (const [t, c] of INDEXES)
    if (
      !(await one('SELECT 1 x FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND column_name=? AND seq_in_index=1', [t, c]))
    )
      await q(`ALTER TABLE ${t} ADD INDEX (${c})`);
  // Udhaar list: who still owes, added up from the index alone (no table reads).
  const named = async (t, name) =>
    one(`SELECT 1 x FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=? AND index_name=?`, [t, name]);
  if (!(await named('ledger', 'party_bal'))) await q('ALTER TABLE ledger ADD INDEX party_bal (party_id, debit, credit)');
  // Bill search (number, name, mobile, GSTIN, PAN, ₹ total) reads this narrow index instead of every bill with its JSON.
  if (!(await named('invoices', 'find'))) await q('ALTER TABLE invoices ADD INDEX find (kind, customer_name, mobile, number, gstin, pan, total, date)');
}

export const audit = (userId, action, entity, entityId, detail, conn) =>
  q(
    'INSERT INTO audit (user_id, action, entity, entity_id, detail) VALUES (?,?,?,?,?)',
    [userId ?? null, action, entity || '', String(entityId ?? ''), typeof detail === 'string' ? detail : JSON.stringify(detail ?? '')],
    conn,
  );

// Next number in a series, e.g. SS/26-27/0001 or 2026/061. Row lock prevents duplicates.
// start: the owner can move the series forward (to continue old bill numbers), never back.
export async function nextNumber(conn, series, { pad = 4, start = 1 } = {}) {
  // One statement takes the row's write lock and moves the counter, so bills saved at the same moment never deadlock here.
  const first = Math.max(Number(start) || 1, 1);
  await q(
    'INSERT INTO counters (series, n) VALUES (?, LAST_INSERT_ID(?)) ON DUPLICATE KEY UPDATE n = LAST_INSERT_ID(GREATEST(n, ?) + 1)',
    [series, first, first - 1],
    conn,
  );
  const n = Number((await one('SELECT LAST_INSERT_ID() n', [], conn)).n);
  return `${series}/${String(n).padStart(pad, '0')}`;
}

export const DEFAULT_SETTINGS = {
  shop: {
    name: 'GLGS JEWELLERS LLP',
    tagline: 'Gold & Silver Jewellers',
    address: 'Ground floor C/O Ashish Soni Ahiradeeha, Po Piraila Narhariya, Shankarpur Hallaur',
    phone: '8881055593',
    email: 'glgs.jewellers.llp@gmail.com',
    gstin: '09ABDFG6188P1ZJ',
    pan: 'ABDFG6188P',
    llpin: '',
    state_name: 'Uttar Pradesh',
    state_code: '09',
    logo: '/logo.svg',
  },
  bank: {
    account_name: 'GLGS JEWELLERS LLP',
    bank: 'State Bank of India',
    account_no: '44986233640',
    ifsc: 'SBIN0003821',
    branch: 'Dist. Basti, Uttar Pradesh',
  },
  upi: { id: '', payee: '', qr: true },
  gst: { rate_bp: 300, hsn_gold: '711319', hsn_silver: '711311' },
  oldgold: { default_cut_type: 'pct', default_cut: '2', default_test: 'XRF' },
  // number_style 'year' = 2026/061 (financial-year start / serial), 'prefix' = SS/26-27/0001
  bill: {
    number_style: 'year',
    invoice_start: 1,
    invoice_prefix: 'SS',
    quotation_prefix: 'QT',
    purchase_prefix: 'PV',
    credit_prefix: 'CN',
    quotation_valid_days: 3,
    format: 'a4',
    declaration: 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
    terms: [
      'Har gehna BIS hallmark (HUID) ke saath hai. HUID bill par likha hai.',
      'Bill ke saath hi gehna exchange / wapsi hoga. Toota ya badla hua gehna, stone ka nuksaan, ya polish ka ghisna is mein nahi aata.',
      'Exchange par us din ka rate lagega. Making, stone aur hallmark charge wapas nahi hote. GST niyam ke hisaab se.',
      'Purane gold ki value testing (XRF / kasauti) ke baad net weight aur purity par, wastage/cut kaat kar.',
      'Saare vivad sirf apne zile ke nyayalay mein.',
      'Thank you for doing business with us.',
    ].join('\n'),
    assurance: [
      'Shuddhta (purity) ki guarantee: bill par likhi karat ke hisaab se.',
      'HUID number BIS Care app mein daal kar gehne ki jaanch khud kar sakte hain.',
      'Weight bill par 0.001 gram tak likha hai; gehna lete waqt saamne taula gaya.',
    ].join('\n'),
    whatsapp: 'Namaste {name} ji, {shop} ka bill {number} ({date}). Total ₹{total}, mila ₹{paid}, baaki ₹{balance}. UPI: {upi}. Dhanyavaad!',
  },
  girvi: {
    method: 'month',
    min_months: 1,
    overdue_months: 12,
    reminder: 'Namaste {name} ji, {shop}: aapki girvi {no} ({item}) par aaj tak ₹{due} banta hai (byaaj ₹{interest}). Kripya jama karke chhuda lein.',
  },
  udhaar: {
    due_days: 30,
    remind_every_days: 7,
    reminder: 'Namaste {name} ji, {shop} mein aapka ₹{amount} baaki hai ({days} din se). Kripya jald jama karein. UPI: {upi}. Dhanyavaad!',
    promise_reminder:
      'Namaste {name} ji, aapne {promise_date} tak ₹{promise_amount} jama karne ka vaada kiya tha. {shop} mein abhi ₹{amount} baaki hai. Kripya aaj jama karein. UPI: {upi}. Dhanyavaad!',
  },
  rules: { cash_limit: 20000000, pan_limit: 20000000, staff_discount_limit: 100000 },
};

export async function getSettings() {
  const rows = await q('SELECT k, v FROM settings');
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const r of rows) if (s[r.k]) Object.assign(s[r.k], JSON.parse(r.v));
  return s;
}

// Today's rate board as { gold: { '22K': paise }, silver: { '925': paise } }.
export async function rateMap() {
  const m = { gold: {}, silver: {} };
  for (const r of await q('SELECT * FROM rates')) m[r.metal][r.purity] = Number(r.paise_per_g);
  return m;
}
