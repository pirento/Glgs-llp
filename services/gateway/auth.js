import crypto from 'node:crypto';
import { q, one } from '../../shared/db.js';

const IDLE_MIN = 30, MAX_HOURS = 12;           // shop computer is shared: short sessions
const MAX_FAILS = 5, LOCK_MIN = 15;
const fails = new Map();                        // shortcut: in-memory lockout, resets on restart; move to DB if you run >1 process

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new Error('Password kam se kam 10 character ka ho');
}

export async function login(username, password) {
  const key = String(username).toLowerCase();
  const f = fails.get(key);
  if (f && f.count >= MAX_FAILS && Date.now() - f.at < LOCK_MIN * 60e3)
    throw Object.assign(new Error(`Bahut galat koshish. ${LOCK_MIN} minute baad try karo.`), { status: 429 });
  const u = await one('SELECT * FROM users WHERE username=? AND active=1', [key]);
  if (!u || !checkPassword(password, u.pass_hash)) {
    fails.set(key, { count: (f && Date.now() - f.at < LOCK_MIN * 60e3 ? f.count : 0) + 1, at: Date.now() });
    throw Object.assign(new Error('Username ya password galat hai'), { status: 401 });
  }
  fails.delete(key);
  const token = crypto.randomBytes(32).toString('hex');
  await q('INSERT INTO sessions (token, user_id) VALUES (?,?)', [token, u.id]);
  return { token, user: { id: u.id, name: u.name, username: u.username, role: u.role } };
}

const cookieOf = (req, name) => (req.headers.cookie || '').split(';').map(s => s.trim().split('='))
  .find(([k]) => k === name)?.[1];

export async function sessionUser(req) {
  const token = cookieOf(req, 'sid');
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const s = await one(`SELECT s.token, TIMESTAMPDIFF(MINUTE, s.last_seen, NOW()) idle_min, TIMESTAMPDIFF(MINUTE, s.created_at, NOW()) age_min, u.id, u.name, u.username, u.role, u.active
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`, [token]);
  if (!s || !s.active) return null;
  if (s.idle_min >= IDLE_MIN || s.age_min >= MAX_HOURS * 60) {
    await q('DELETE FROM sessions WHERE token=?', [token]);
    return null;
  }
  await q('UPDATE sessions SET last_seen=NOW() WHERE token=?', [token]);
  return { id: s.id, name: s.name, username: s.username, role: s.role, token };
}

export const setCookie = (res, token, maxAgeSec) => res.setHeader('Set-Cookie',
  `sid=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAgeSec}${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`);
export const SESSION_MAX_SEC = MAX_HOURS * 3600;
