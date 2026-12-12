// Off-site copy of each backup file: an S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3).
// Plain AWS Signature V4 with node:crypto, so no SDK dependency. Old files are removed by the bucket's
// own lifecycle rule (R2 / B2 dashboard), not from here.
import crypto from 'node:crypto';
import fs from 'node:fs';

const env = () => ({
  endpoint: process.env.BACKUP_S3_ENDPOINT || '',
  bucket: process.env.BACKUP_S3_BUCKET || '',
  region: process.env.BACKUP_S3_REGION || 'auto', // R2: auto, B2: the region in the endpoint (e.g. us-west-004)
  keyId: process.env.BACKUP_S3_KEY_ID || '',
  secret: process.env.BACKUP_S3_SECRET || '',
});
export const offsiteOn = () => Object.values(env()).every(Boolean);

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (key, s) => crypto.createHmac('sha256', key).update(s).digest();

// URL and headers for one signed PUT (exported for the test against AWS's own signer).
export function signPut({ endpoint, bucket, region, keyId, secret }, key, body, now = new Date()) {
  const url = new URL(`${endpoint.replace(/\/+$/, '')}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, ''); // 20261206T101500Z
  const day = amzDate.slice(0, 8),
    scope = `${day}/${region}/s3/aws4_request`,
    hash = sha(body);
  const headers = { host: url.host, 'x-amz-content-sha256': hash, 'x-amz-date': amzDate };
  const names = Object.keys(headers).sort();
  const request = ['PUT', url.pathname, '', ...names.map(n => `${n}:${headers[n]}`), '', names.join(';'), hash].join('\n');
  const signingKey = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac('AWS4' + secret, day), region));
  const signature = crypto
    .createHmac('sha256', signingKey)
    .update(['AWS4-HMAC-SHA256', amzDate, scope, sha(request)].join('\n'))
    .digest('hex');
  delete headers.host; // fetch sets it
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { url, headers };
}

// Send one backup file to the bucket. Throws with the bucket's answer when it refuses.
export async function uploadBackup(file, name) {
  const body = fs.readFileSync(file); // ~15 MB at 1 lakh bills: fine in memory
  const { url, headers } = signPut(env(), name, body);
  const res = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'application/gzip' }, body, signal: AbortSignal.timeout(120e3) }).catch(
    e => {
      throw new Error(`Cloud backup: bucket tak nahi pahunche (${e.cause?.code || e.name})`);
    },
  );
  if (!res.ok) throw new Error(`Cloud backup: ${res.status} ${(await res.text()).slice(0, 200)}`);
}
