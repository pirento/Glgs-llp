// Backup and restore of the whole database.
//
// A backup is one gzip file, backups/glgs-2026-12-05-093015.json.gz (date and time in IST), with one JSON line per row:
//   {"app":"glgs-llp","version":2,"created_at":"..."}      first line
//   ["invoices",{...one row...}]                            then every row of every table
// Rows are read and written a few thousand at a time, so a shop with lakhs of bills needs little memory.
// Older files (version 1: one JSON object { app, version, created_at, tables: { invoices: [...] } }) still restore.
// JSON (not SQL) so it needs no mysqldump on the server and can be checked with any text editor after unzipping.
//
// The gateway makes one automatically every day (see startBackupSchedule) and the owner can make / download one
// from the Backup page. Restore is only from the command line (npm run restore), on purpose: it replaces everything.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { offsiteOn, uploadBackup } from './offsite.js';
import { pool, q, one, tx, audit } from './db.js';
import { todayIST } from './http.js';

export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || 'backups');
const KEEP = Number(process.env.BACKUP_KEEP || 30); // how many old files to keep on the server
const NAME = /^glgs-\d{4}-\d{2}-\d{2}-\d{4}(\d{2})?\.json\.gz$/; // only names we made are ever read or served

const tables = async conn =>
  (
    await q(
      `SELECT table_name t FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name`,
      [],
      conn,
    )
  ).map(r => r.t);
const PAGE = 2000; // rows read from the database at a time

// Write a backup file now. Returns { name, size, rows }.
export async function makeBackup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  // Shop time (IST) down to the second. Never overwrite an existing file: wait a second instead.
  let name, file;
  for (;;) {
    const now = new Date(Date.now() + 5.5 * 3600e3).toISOString();
    name = `glgs-${now.slice(0, 10)}-${now.slice(11, 19).replaceAll(':', '')}.json.gz`;
    file = path.join(BACKUP_DIR, name);
    if (!fs.existsSync(file)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  const c = await pool.getConnection();
  const gz = zlib.createGzip(),
    out = fs.createWriteStream(file + '.tmp');
  gz.pipe(out);
  const write = async text => {
    if (!gz.write(text)) await once(gz, 'drain');
  };
  let rows = 0;
  try {
    // One snapshot for every table: a bill saved while the backup runs is either fully in it or not at all.
    await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    await write(JSON.stringify({ app: 'glgs-llp', version: 2, created_at: new Date().toISOString() }) + '\n');
    for (const t of await tables(c)) {
      const paged = await one(`SELECT 1 x FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? AND column_name='id'`, [t], c);
      for (let last = 0; ;) {
        const page = paged ? await q(`SELECT * FROM \`${t}\` WHERE id>? ORDER BY id LIMIT ${PAGE}`, [last], c) : await q(`SELECT * FROM \`${t}\``, [], c);
        if (page.length) await write(page.map(r => JSON.stringify([t, r]) + '\n').join(''));
        rows += page.length;
        if (!paged || page.length < PAGE) break;
        last = page.at(-1).id;
      }
    }
    await c.query('COMMIT');
  } catch (e) {
    gz.destroy();
    out.destroy();
    fs.rmSync(file + '.tmp', { force: true });
    throw e;
  } finally {
    c.release();
  }
  gz.end();
  await finished(out);
  fs.renameSync(file + '.tmp', file); // a half-written file never looks like a real backup
  pruneBackups();
  // Copy to the cloud bucket when one is set up. Its failure never loses the backup: the file is already on the server.
  const offsite = offsiteOn()
    ? await uploadBackup(file, name).then(
        () => 'ok',
        e => e.message,
      )
    : null;
  return { name, size: fs.statSync(file).size, rows, offsite };
}

// Newest first: [{ name, size, at }]
export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter(n => NAME.test(n))
    .map(n => {
      const st = fs.statSync(path.join(BACKUP_DIR, n));
      return { name: n, size: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

// Full path of a backup file, or null when the name is not one of ours (stops ../ tricks).
export const backupPath = name => (NAME.test(name) && fs.existsSync(path.join(BACKUP_DIR, name)) ? path.join(BACKUP_DIR, name) : null);

function pruneBackups() {
  for (const b of listBackups().slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, b.name), { force: true });
}

// Every row of a backup file as [table, row], read line by line (version 2) or from the one big object (version 1).
// Throws when the file is not one of ours. head.created_at is filled once the first line is read.
async function* backupRows(file, head = {}) {
  const lines = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let first = true;
  for await (const line of lines) {
    if (!line) continue;
    const x = JSON.parse(line);
    if (first) {
      first = false;
      if (x.app !== 'glgs-llp' || (x.version !== 2 && !x.tables)) throw new Error('Ye GLGS ka backup file nahi hai');
      head.created_at = x.created_at;
      if (x.tables) {
        for (const [t, rows] of Object.entries(x.tables)) for (const r of rows) yield [t, r];
        return;
      }
      continue;
    }
    yield x;
  }
  if (first) throw new Error('Ye GLGS ka backup file nahi hai');
}

// What is inside a backup file: { created_at, counts: { table: rows } }. Also checks the file is ours and readable to the end.
export async function readBackup(file) {
  const head = {},
    counts = {};
  for await (const [t] of backupRows(file, head)) counts[t] = (counts[t] || 0) + 1;
  return { created_at: head.created_at, counts };
}

// Replace every table with the rows in the backup file, in one transaction: either all of it comes back or nothing changes.
// Tables in the backup that this version no longer has are skipped; new tables not in the backup are emptied.
export async function restoreBackup(file, userId = null) {
  const counts = {},
    head = {};
  await tx(async c => {
    const have = new Set(await tables(c));
    await q('SET FOREIGN_KEY_CHECKS=0', [], c);
    for (const t of have) await q(`DELETE FROM \`${t}\``, [], c);
    let table = null,
      batch = [];
    const cols = {};
    const flush = async () => {
      // 500 rows per INSERT keeps each query small
      if (!batch.length) return;
      const real = (cols[table] ||= new Set((await q(`SHOW COLUMNS FROM \`${table}\``, [], c)).map(x => x.Field)));
      const keys = Object.keys(batch[0]).filter(k => real.has(k)); // only real columns: a tampered file cannot inject SQL, an old one skips dropped columns
      await q(
        `INSERT INTO \`${table}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES ?`,
        [batch.map(r => keys.map(k => (r[k] !== null && typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k])))],
        c,
      );
      counts[table] = (counts[table] || 0) + batch.length;
      batch = [];
    };
    for await (const [t, r] of backupRows(file, head)) {
      if (!have.has(t)) continue;
      if (t !== table || batch.length >= 500) {
        await flush();
        table = t;
      }
      batch.push(r);
    }
    await flush();
    await q('SET FOREIGN_KEY_CHECKS=1', [], c);
    await audit(userId, 'backup_restore', 'backup', head.created_at, counts, c);
  });
  return counts;
}

// Daily automatic backup. Checks every hour; makes one if today's file is missing.
// BACKUP_DIR=off switches it off (for example when the hosting already backs up the database).
export function startBackupSchedule() {
  if (process.env.BACKUP_DIR === 'off') return;
  const check = async () => {
    try {
      if (!listBackups().some(b => b.name.startsWith(`glgs-${todayIST()}`))) {
        const b = await makeBackup();
        console.log(`Roz ka backup bana: ${b.name} (${b.rows} rows)${b.offsite ? ', cloud: ' + b.offsite : ''}`);
      }
    } catch (e) {
      console.error('Backup nahi bana:', e.message);
    }
  };
  check();
  setInterval(check, 3600e3).unref(); // unref: the timer never keeps the process alive on its own
}

export const closeDb = () => pool.end();
