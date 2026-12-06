// Login check for every /api request: verifies the Clerk session token (signature, expiry, 2FA)
// and maps the Clerk account to a row in our users table (by email) to get the role: owner / staff / ca.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { q, one, audit } from '../../shared/db.js';

// Login is Clerk (email code + 2FA). The gateway only verifies Clerk's short-lived session token
// and maps it to a local user row (role). No passwords are stored here.
const PK = process.env.CLERK_PUBLISHABLE_KEY || '';
// pk_test_<base64("pleasing-crane-3591.clerk.accounts.dev$")> -> Clerk Frontend API host
export const CLERK_HOST = PK
  ? Buffer.from(PK.split('_')[2] || '', 'base64')
      .toString()
      .replace(/\$$/, '')
  : '';
const jwks = CLERK_HOST ? createRemoteJWKSet(new URL(`https://${CLERK_HOST}/.well-known/jwks.json`)) : null;
export const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'glgs.jewellers.llp@gmail.com').toLowerCase();
const PARTIES = (process.env.CLERK_AUTHORIZED_PARTIES || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const fail = (msg, status, code) => Object.assign(new Error(msg), { status, code });

export async function verifyToken(token) {
  if (!jwks) throw fail('Login set nahi hai: .env mein CLERK_PUBLISHABLE_KEY daalo', 503);
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: `https://${CLERK_HOST}`, clockTolerance: 5 });
    if (PARTIES.length && !PARTIES.includes(payload.azp)) throw new Error('azp');
    return payload;
  } catch {
    throw fail('Login karo', 401, 'login');
  }
}

// Header only (no cookie): so no other site can make the browser act for a logged-in user.
export async function clerkUser(req) {
  const a = String(req.headers.authorization || '');
  if (!a.startsWith('Bearer ')) throw fail('Login karo', 401, 'login');
  return userFor(await verifyToken(a.slice(7)));
}

export async function userFor(p) {
  if (p.two_factor !== true && p.two_factor !== 'true') throw fail('Pehle 2FA (authenticator app) chalu karo', 403, 'mfa_required');
  const email = String(p.email || '').toLowerCase();
  let u = await one('SELECT * FROM users WHERE clerk_id=?', [p.sub]);
  if (!u && email) {
    // first login of an invited email: link it to this Clerk account
    u = await one('SELECT * FROM users WHERE email=? AND clerk_id IS NULL', [email]);
    if (u) await q(`UPDATE users SET clerk_id=?, name=IF(name='', ?, name) WHERE id=?`, [p.sub, p.name || '', u.id]);
    else if (email === ADMIN_EMAIL) {
      await q(`INSERT IGNORE INTO users (email, clerk_id, name, role) VALUES (?,?,?,'owner')`, [email, p.sub, p.name || 'Owner']);
      u = await one('SELECT * FROM users WHERE clerk_id=?', [p.sub]);
      if (u) await audit(u.id, 'owner_auto_create', 'user', u.id, { email });
    }
  }
  if (!u) throw fail(`${email || 'Ye account'} ko abhi joda nahi gaya. Owner se Users page par aapka email jodne ko kaho.`, 403, 'not_invited');
  if (!u.active) throw fail('Aapka account band hai. Owner se baat karo.', 403, 'inactive');
  return { id: u.id, name: u.name || email, email: u.email, role: u.role };
}

// Optional: send the Clerk invitation email when the owner adds a user (needs CLERK_SECRET_KEY).
export async function sendInvite(email, appUrl) {
  if (!process.env.CLERK_SECRET_KEY) return false;
  const r = await fetch('https://api.clerk.com/v1/invitations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email_address: email, notify: true, ignore_existing: true, ...(appUrl ? { redirect_url: appUrl } : {}) }),
  });
  if (!r.ok) throw fail(`Clerk invite nahi gaya (${r.status}). User jud gaya hai; Clerk dashboard se invite bhejo.`, 502);
  return true;
}
