// Gateway: the only process the outside world talks to.
//  1. serves the web pages (public/),
//  2. checks the login on every /api call,
//  3. sends each /api call to the service that owns it (table SERVICES below),
//  4. makes the daily backup.
import '../../shared/env.js';
import express from 'express';
import http from 'node:http';
import { migrate, pool } from '../../shared/db.js';
import { errorHandler, notFound, gzipJson } from '../../shared/http.js';
import { USER_HEADER, SECRET_HEADER, encodeUser } from '../../shared/service.js';
import { publicRoutes, requireLogin, accountRoutes } from './routes.js';
import { CLERK_HOST } from './auth.js';
import { startBackupSchedule } from '../../shared/backup.js';

// Which service owns which API path. Same table is used in both run modes.
export const SERVICES = {
  settings: { port: 3001, paths: ['/api/settings', '/api/rates'] },
  billing: { port: 3002, paths: ['/api/bills', '/api/purchases', '/api/stock'] },
  khata: { port: 3003, paths: ['/api/parties', '/api/payments', '/api/udhaar', '/api/girvi', '/api/import', '/api/karigar', '/api/advances'] },
  reports: { port: 3004, paths: ['/api/dashboard', '/api/reports', '/api/audit', '/api/search'] },
  ai: { port: 3005, paths: ['/api/ai'] },
};
// (/api/me, /api/users and /api/backup are the gateway's own routes, see routes.js)

// MODE=all (default): every service runs inside this one process — fits Hostinger's single Node app.
// MODE=gateway: services run as separate processes; this gateway forwards to <NAME>_URL (e.g. BILLING_URL).
const MODE = process.env.MODE || 'all';

// Scripts only from this site, Clerk (login) and Clerk's bot checks (cdn.protect.clerk.com, Cloudflare): an injected <script> or onclick never runs.
const CSP = [
  `script-src 'self' ${CLERK_HOST ? 'https://' + CLERK_HOST : ''} https://cdn.protect.clerk.com https://challenges.cloudflare.com`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.static(new URL('./public', import.meta.url).pathname, { extensions: ['html'] }));
app.get('/calc.js', (req, res) => res.type('js').sendFile(new URL('../../shared/calc.js', import.meta.url).pathname)); // same engine in the browser

// For the host's uptime check: is the app up and the database answering?
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
app.use(publicRoutes);
app.use('/api', requireLogin);
app.use(accountRoutes);

function proxyTo(baseUrl, name) {
  const target = new URL(baseUrl);
  return (req, res) => {
    const headers = { ...req.headers, host: target.host, [SECRET_HEADER]: process.env.INTERNAL_SECRET, [USER_HEADER]: encodeUser(req.user) };
    delete headers.cookie;
    delete headers.authorization; // services never see the login token
    const up = http.request({ hostname: target.hostname, port: target.port, path: req.originalUrl, method: req.method, headers }, r => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => {
      if (!res.headersSent) res.status(503).json({ error: `${name} service abhi band hai. Thodi der baad try karo.` });
    });
    req.pipe(up);
  };
}

if (MODE === 'all') {
  app.use('/api', gzipJson);
  app.use(express.json({ limit: '5mb' }));
  for (const name of Object.keys(SERVICES)) app.use((await import(`../${name}/routes.js`)).default);
} else if (MODE === 'gateway') {
  if (!process.env.INTERNAL_SECRET || process.env.INTERNAL_SECRET.length < 24) {
    console.error('INTERNAL_SECRET (24+ character) set karo');
    process.exit(1);
  }
  for (const [name, s] of Object.entries(SERVICES)) {
    const url = process.env[`${name.toUpperCase()}_URL`] || `http://localhost:${s.port}`;
    for (const p of s.paths) app.use(p, proxyTo(url, name));
  }
} else {
  console.error(`MODE galat hai: ${MODE} (all ya gateway)`);
  process.exit(1);
}

app.use('/api', notFound);
app.use(errorHandler);

if (process.env.NODE_ENV === 'production') {
  const missing = ['CLERK_PUBLISHABLE_KEY', 'CLERK_AUTHORIZED_PARTIES', 'DB_PASS'].filter(k => !process.env[k]);
  if (missing.length) {
    console.error(`Production mein ye .env mein zaroori hai: ${missing.join(', ')}`);
    process.exit(1);
  }
}
process.on('unhandledRejection', err => console.error('unhandledRejection', err));

await migrate();
startBackupSchedule(); // one backup file per day, see shared/backup.js
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => console.log(`GLGS LLP gateway (${MODE}): http://localhost:${port}`));
// On restart/deploy: finish requests already running (a bill being saved), then close the database.
for (const sig of ['SIGTERM', 'SIGINT'])
  process.once(sig, () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  });
