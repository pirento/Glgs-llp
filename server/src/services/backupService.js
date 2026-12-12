// Backup and restore of the whole database as one gzip file: backups/glgs-2026-12-05-093015.json.gz (IST time).
//   {"app":"glgs","version":3,"db":"mongo","created_at":"..."}   first line
//   ["invoices", {...one document in Extended JSON...}]            then every document of every collection
// Read with a snapshot session, so a bill saved while the backup runs is either fully in it or not at all.
// The daily job makes one automatically; the owner can make / download one from the Backup page.
// Restore only from the command line (npm run backup -- restore <file>), on purpose: it replaces everything.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { offsiteOn, uploadBackup } from '../utils/offsite.js';
import { BackupLog } from '../models/index.js';
import { audit } from './auditService.js';
import { getSettings } from './settingsService.js';
import { bad } from '../utils/http.js';

const { EJSON } = mongoose.mongo.BSON;
export const backupDir = () => path.resolve(env.backupDir);
const NAME = /^glgs-\d{4}-\d{2}-\d{2}-\d{6}\.json\.gz$/; // only names we made are ever read or served
// Not shop data (logins, one-day keys, the backup log itself): never in the file, never replaced by a restore.
const SKIP = new Set(['refreshsessions', 'idempotencykeys', 'backuplogs']);
const collections = async () =>
  (await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray())
    .map(c => c.name)
    .filter(n => !n.startsWith('system.') && !n.startsWith('restore_') && !SKIP.has(n))
    .sort();

export async function makeBackup({ user = null, kind = 'manual', prune = true } = {}) {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  let name, file;
  for (;;) {
    const now = new Date(Date.now() + 5.5 * 3600e3).toISOString();
    name = `glgs-${now.slice(0, 10)}-${now.slice(11, 19).replaceAll(':', '')}.json.gz`;
    file = path.join(dir, name);
    if (!fs.existsSync(file)) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  const gz = zlib.createGzip(),
    out = fs.createWriteStream(file + '.tmp');
  gz.pipe(out);
  const write = async text => {
    if (!gz.write(text)) await once(gz, 'drain');
  };
  const counts = {};
  let rows = 0;
  const session = await mongoose.startSession({ snapshot: true });
  try {
    await write(JSON.stringify({ app: 'glgs', version: 3, db: 'mongo', created_at: new Date().toISOString() }) + '\n');
    for (const c of await collections()) {
      counts[c] = 0;
      for await (const doc of mongoose.connection.db.collection(c).find({}, { session }).sort({ _id: 1 })) {
        await write(JSON.stringify([c, EJSON.serialize(doc, { relaxed: false })]) + '\n');
        counts[c]++;
        rows++;
      }
    }
  } catch (e) {
    gz.destroy();
    out.destroy();
    fs.rmSync(file + '.tmp', { force: true });
    await BackupLog.create({ name, kind, ok: false, error: e.message, user_id: user?.id || null });
    throw e;
  } finally {
    await session.endSession();
  }
  gz.end();
  await finished(out);
  fs.renameSync(file + '.tmp', file); // a half-written file never looks like a real backup
  if (prune) pruneBackups(); // not before a restore: the file being restored may be an old one
  // Copy to the cloud bucket (R2 / B2) when set up. Its failure never loses the backup: the file is on the server.
  const offsite = offsiteOn()
    ? await uploadBackup(file, name).then(
        () => 'ok',
        e => e.message,
      )
    : null;
  const size = fs.statSync(file).size;
  await BackupLog.create({ name, size, rows, kind, ok: true, offsite, counts, user_id: user?.id || null });
  if (user) await audit(user, 'backup_create', 'backup', name, { rows, offsite });
  return { name, size, rows, offsite };
}

export function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter(n => NAME.test(n))
    .map(n => {
      const st = fs.statSync(path.join(dir, n));
      return { name: n, size: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}
export const backupPath = name => (NAME.test(name) && fs.existsSync(path.join(backupDir(), name)) ? path.join(backupDir(), name) : null);
function pruneBackups() {
  const cutoff = Date.now() - env.backupKeepDays * 864e5;
  const all = listBackups();
  for (const b of all.slice(7)) if (new Date(b.at).getTime() < cutoff) fs.rmSync(path.join(backupDir(), b.name), { force: true }); // always keep the newest 7
}

// Backup page / dashboard alert: last good backup, last failure, and whether it is too old.
export async function backupStatus() {
  const s = (await getSettings()).system;
  const lastOk = await BackupLog.findOne({ ok: true }).sort({ _id: -1 }).lean();
  const lastFail = await BackupLog.findOne({ ok: false }).sort({ _id: -1 }).lean();
  const hours = lastOk ? (Date.now() - lastOk.created_at.getTime()) / 3600e3 : null;
  const failedAfter = lastFail && (!lastOk || lastFail.created_at > lastOk.created_at);
  const offsiteFailed = lastOk && offsiteOn() && lastOk.offsite && lastOk.offsite !== 'ok';
  return {
    auto: env.backupDir !== 'off',
    offsite: offsiteOn(),
    last_ok: lastOk ? { name: lastOk.name, at: lastOk.created_at, rows: lastOk.rows, offsite: lastOk.offsite } : null,
    last_fail: failedAfter ? { at: lastFail.created_at, error: lastFail.error } : null,
    alert: !lastOk
      ? 'Abhi tak koi backup nahi bana'
      : failedAfter
        ? `Pichla backup fail hua: ${lastFail.error}`
        : hours > Number(s.backup_alert_hours || 36)
          ? `Aakhri backup ${Math.floor(hours)} ghante purana hai`
          : offsiteFailed
            ? `Cloud copy nahi gayi: ${lastOk.offsite}`
            : null,
  };
}

async function* backupRows(file, head = {}) {
  const lines = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let first = true;
  for await (const line of lines) {
    if (!line) continue;
    const x = JSON.parse(line);
    if (first) {
      first = false;
      if (x.app !== 'glgs' || x.version !== 3) throw bad('Ye GLGS (MongoDB) ka backup file nahi hai');
      head.created_at = x.created_at;
      continue;
    }
    yield [x[0], EJSON.deserialize(x[1], { relaxed: false })];
  }
  if (first) throw bad('Ye GLGS ka backup file nahi hai');
}
export async function readBackup(file) {
  const head = {},
    counts = {};
  for await (const [c] of backupRows(file, head)) counts[c] = (counts[c] || 0) + 1;
  return { created_at: head.created_at, counts };
}

// Restore: load every collection into restore_<name>, and only when the whole file has been read swap them in
// (rename is atomic per collection). A broken file changes nothing. Open login sessions and the backup log stay.
export async function restoreBackup(file) {
  const db = mongoose.connection.db,
    head = {},
    counts = {};
  const have = new Set(await collections());
  for (const c of await db.listCollections({ name: /^restore_/ }, { nameOnly: true }).toArray()) await db.dropCollection(c.name);
  let table = null,
    batch = [];
  const flush = async () => {
    if (!batch.length) return;
    await db.collection('restore_' + table).insertMany(batch, { ordered: false });
    counts[table] = (counts[table] || 0) + batch.length;
    batch = [];
  };
  for await (const [c, doc] of backupRows(file, head)) {
    if (!/^[a-z0-9_]+$/i.test(c) || SKIP.has(c)) continue;
    if (c !== table || batch.length >= 1000) {
      await flush();
      table = c;
    }
    batch.push(doc);
  }
  await flush();
  for (const c of Object.keys(counts)) await db.renameCollection('restore_' + c, c, { dropTarget: true });
  for (const c of have) if (!counts[c] && c !== 'users') await db.collection(c).deleteMany({}); // empty in the backup = empty now
  await Promise.all(Object.values(mongoose.models).map(m => m.syncIndexes()));
  await audit(null, 'backup_restore', 'backup', head.created_at, counts);
  return counts;
}
