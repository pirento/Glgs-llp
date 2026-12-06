// Microservice plumbing: how a service trusts the gateway (shared secret + user header)
// and how a service starts on its own port.
import './env.js';
import express from 'express';
import crypto from 'node:crypto';
import { migrate } from './db.js';
import { errorHandler, notFound, gzipJson } from './http.js';

// The gateway checks the login, then forwards the user to a service in these headers.
// A service only believes them when the shared INTERNAL_SECRET matches.
export const USER_HEADER = 'x-glgs-user';
export const SECRET_HEADER = 'x-glgs-internal';

export const encodeUser = u => Buffer.from(JSON.stringify({ id: u.id, name: u.name, email: u.email, role: u.role })).toString('base64url');

export function trustGateway(req, res, next) {
  const secret = process.env.INTERNAL_SECRET || '';
  const got = String(req.headers[SECRET_HEADER] || '');
  if (!secret || got.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret)))
    return res.status(401).json({ error: 'Sirf gateway se request aa sakti hai' });
  try {
    req.user = JSON.parse(Buffer.from(String(req.headers[USER_HEADER] || ''), 'base64url').toString('utf8'));
  } catch {
    return res.status(401).json({ error: 'User header galat hai' });
  }
  if (!req.user?.id || !['owner', 'staff', 'ca'].includes(req.user.role)) return res.status(401).json({ error: 'User header galat hai' });
  next();
}

// Run one service on its own port (microservice mode).
export async function startService(name, router, defaultPort) {
  if (!process.env.INTERNAL_SECRET || process.env.INTERNAL_SECRET.length < 24) {
    console.error(`${name}: INTERNAL_SECRET (24+ character) set karo, tabhi service chalegi`);
    process.exit(1);
  }
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (req, res) => res.json({ service: name, ok: true }));
  app.use(trustGateway, gzipJson, express.json({ limit: '5mb' }), router);
  app.use(notFound);
  app.use(errorHandler);
  await migrate();
  const port = Number(process.env[`${name.toUpperCase()}_PORT`] || defaultPort); // e.g. BILLING_PORT; PORT belongs to the gateway
  app.listen(port, () => console.log(`${name} service: http://localhost:${port}`));
  return app;
}
