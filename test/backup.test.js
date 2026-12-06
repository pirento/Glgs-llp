import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readBackup, closeDb } from '../shared/backup.js';
import { gzipJson } from '../shared/http.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glgs-bk-'));
const gz = (name, text) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, zlib.gzipSync(text));
  return f;
};

test('backup file: line-per-row (v2) and the older one-object file (v1) both read', async () => {
  const v2 = gz(
    'v2.json.gz',
    [{ app: 'glgs-llp', version: 2, created_at: 'T2' }, ['invoices', { id: 1 }], ['invoices', { id: 2 }], ['parties', { id: 9 }]]
      .map(x => JSON.stringify(x))
      .join('\n') + '\n',
  );
  assert.deepEqual(await readBackup(v2), { created_at: 'T2', counts: { invoices: 2, parties: 1 } });
  const v1 = gz('v1.json.gz', JSON.stringify({ app: 'glgs-llp', version: 1, created_at: 'T1', tables: { invoices: [{ id: 1 }], ledger: [] } }));
  assert.deepEqual(await readBackup(v1), { created_at: 'T1', counts: { invoices: 1 } });
});

test('backup file: anything else is refused', async () => {
  await assert.rejects(readBackup(gz('x.json.gz', JSON.stringify({ app: 'other', version: 2 }) + '\n')), /GLGS ka backup/);
  await assert.rejects(readBackup(gz('empty.json.gz', '')), /GLGS ka backup/);
  await closeDb();
});

test('big JSON answers are gzipped, small ones are not', async () => {
  const run = (body, accept = 'gzip, deflate') =>
    new Promise(done => {
      const out = { headers: {} };
      const res = {
        set(h) {
          Object.assign(out.headers, h);
          return this;
        },
        end(buf) {
          out.buf = buf;
          done(out);
        },
        json(b) {
          out.plain = b;
          done(out);
          return this;
        },
      };
      gzipJson({ headers: { 'accept-encoding': accept } }, res, () => res.json(body));
    });
  const big = { rows: Array.from({ length: 2000 }, (_, i) => ({ i, name: 'Grahak ' + i })) };
  const g = await run(big);
  assert.equal(g.headers['Content-Encoding'], 'gzip');
  assert.deepEqual(JSON.parse(zlib.gunzipSync(g.buf)), big);
  assert.deepEqual((await run({ ok: 1 })).plain, { ok: 1 });
  assert.deepEqual((await run(big, '')).plain, big);
});
