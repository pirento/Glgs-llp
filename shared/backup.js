// Backup and restore of the whole database.
//
// A backup is one gzip file with every table as JSON:
//   backups/glgs-2026-12-05-093015.json.gz   (date and time in IST)  ->  { app, version, created_at, tables: { invoices: [...rows], ... } }
// JSON (not SQL) so it needs no mysqldump on the server and can be checked with any text editor after unzipping.
//
// The gateway makes one automatically every day (see startBackupSchedule) and the owner can make / download one
// from the Backup page. Restore is only from the command line (npm run restore), on purpose: it replaces everything.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pool, q, tx, audit } from './db.js';
import { todayIST } from './http.js';

// On Vercel only /tmp is writable and it is wiped often: a backup there is only good for downloading right away.
export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || (process.env.VERCEL ? '/tmp/glgs-backups' : 'backups'));
const KEEP = Number(process.env.BACKUP_KEEP || 30); // how many old files to keep on the server
const NAME = /^glgs-\d{4}-\d{2}-\d{2}-\d{4}(\d{2})?\.json\.gz$/; // only names we made are ever read or served

const tables = async () => (await q(`SELECT table_name t FROM information_schema.tables
  WHERE table_schema=DATABASE() AND table_type='BASE TABLE' ORDER BY table_name`)).map(r => r.t);

// Write a backup file now. Returns { name, size, rows }.
export async function makeBackup() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const data = { app: 'glgs-llp', version: 1, created_at: new Date().toISOString(), tables: {} };
  let rows = 0;
  for (const t of await tables()) { data.tables[t] = await q(`SELECT * FROM \`${t}\``); rows += data.tables[t].length; }
  // Shop time (IST) down to the second. Never overwrite an existing file: wait a second instead.
  let name, file;
  for (;;) {
    const now = new Date(Date.now() + 5.5 * 3600e3).toISOString();
    name = `glgs-${now.slice(0, 10)}-${now.slice(11, 19).replaceAll(':', '')}.json.gz`;
    file = path.join(BACKUP_DIR, name);
    if (!fs.existsSync(file)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify(data)));
  fs.renameSync(file + '.tmp', file); // a half-written file never looks like a real backup
  pruneBackups();
  return { name, size: fs.statSync(file).size, rows };
}

// Newest first: [{ name, size, at }]
export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR).filter(n => NAME.test(n))
    .map(n => { const st = fs.statSync(path.join(BACKUP_DIR, n)); return { name: n, size: st.size, at: st.mtime.toISOString() }; })
    .sort((a, b) => b.name.localeCompare(a.name));
}

// Full path of a backup file, or null when the name is not one of ours (stops ../ tricks).
export const backupPath = name => NAME.test(name) && fs.existsSync(path.join(BACKUP_DIR, name)) ? path.join(BACKUP_DIR, name) : null;

function pruneBackups() {
  for (const b of listBackups().slice(KEEP)) fs.rmSync(path.join(BACKUP_DIR, b.name), { force: true });
}

// Read a backup file and check it really is ours.
export function readBackup(file) {
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  if (data.app !== 'glgs-llp' || !data.tables) throw new Error('Ye GLGS ka backup file nahi hai');
  return data;
}

// Replace every table with the rows in the backup, in one transaction: either all of it comes back or nothing changes.
// Tables in the backup that this version no longer has are skipped; new tables not in the backup are emptied.
export async function restoreBackup(data, userId = null) {
  const have = new Set(await tables());
  const counts = {};
  await tx(async c => {
    await q('SET FOREIGN_KEY_CHECKS=0', [], c);
    for (const t of have) await q(`DELETE FROM \`${t}\``, [], c);
    for (const [t, rows] of Object.entries(data.tables)) {
      if (!have.has(t) || !rows.length) continue;
      const cols = Object.keys(rows[0]);
      for (let i = 0; i < rows.length; i += 500) { // 500 rows per INSERT keeps each query small
        const chunk = rows.slice(i, i + 500).map(r => cols.map(k => r[k] !== null && typeof r[k] === 'object' ? JSON.stringify(r[k]) : r[k]));
        await q(`INSERT INTO \`${t}\` (${cols.map(k => `\`${k}\``).join(',')}) VALUES ?`, [chunk], c);
      }
      counts[t] = rows.length;
    }
    await q('SET FOREIGN_KEY_CHECKS=1', [], c);
    await audit(userId, 'backup_restore', 'backup', data.created_at, counts, c);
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
        console.log(`Roz ka backup bana: ${b.name} (${b.rows} rows)`);
      }
    } catch (e) { console.error('Backup nahi bana:', e.message); }
  };
  check();
  setInterval(check, 3600e3).unref(); // unref: the timer never keeps the process alive on its own
}

export const closeDb = () => pool.end();
