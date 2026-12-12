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

test('cloud backup: signature matches AWS SigV4 (value from @smithy/signature-v4)', async () => {
  const { signPut } = await import('../shared/offsite.js');
  const cfg = {
    endpoint: 'https://abc123.r2.cloudflarestorage.com/',
    bucket: 'glgs-backup',
    region: 'auto',
    keyId: 'AKIDEXAMPLE',
    secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  };
  const { url, headers } = signPut(cfg, 'glgs-2026-12-06-154500.json.gz', Buffer.from('hello backup'), new Date('2026-12-06T10:15:00Z'));
  assert.equal(url.href, 'https://abc123.r2.cloudflarestorage.com/glgs-backup/glgs-2026-12-06-154500.json.gz');
  assert.match(headers.authorization, /Signature=88cbc11ea33794654e3f8baaae5a73800457ecd26d169fd4b14cfd1ffa6e648b$/);
});

test('cloud backup: file goes up with a PUT; a refusal is an error', async () => {
  const http = await import('node:http');
  const { uploadBackup, offsiteOn } = await import('../shared/offsite.js');
  const got = [];
  const srv = http.createServer((req, res) => {
    const parts = [];
    req
      .on('data', c => parts.push(c))
      .on('end', () => {
        got.push({ method: req.method, url: req.url, body: Buffer.concat(parts).toString(), auth: req.headers.authorization });
        res.statusCode = req.url.includes('deny') ? 403 : 200;
        res.end(req.url.includes('deny') ? '<Error>AccessDenied</Error>' : '');
      });
  });
  await new Promise(ok => srv.listen(0, ok));
  Object.assign(process.env, {
    BACKUP_S3_ENDPOINT: `http://127.0.0.1:${srv.address().port}`,
    BACKUP_S3_BUCKET: 'b',
    BACKUP_S3_KEY_ID: 'k',
    BACKUP_S3_SECRET: 's',
  });
  assert.equal(offsiteOn(), true);
  const f = path.join(dir, 'up.json.gz');
  fs.writeFileSync(f, 'DATA');
  await uploadBackup(f, 'up.json.gz');
  assert.deepEqual([got[0].method, got[0].url, got[0].body], ['PUT', '/b/up.json.gz', 'DATA']);
  assert.match(got[0].auth, /^AWS4-HMAC-SHA256 Credential=k\/\d{8}\/auto\/s3\/aws4_request/);
  await assert.rejects(uploadBackup(f, 'deny.json.gz'), /Cloud backup: 403 <Error>AccessDenied/);
  srv.close();
  for (const k of ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_KEY_ID', 'BACKUP_S3_SECRET']) delete process.env[k];
});
