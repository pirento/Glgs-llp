// Login for owner, staff and CA: password (bcrypt) + optional authenticator-app 2FA, short access token (JWT, 15 min)
// and a rotating refresh token in an httpOnly cookie (idle 30 min, at most 12 h).
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import QRCode from 'qrcode';
import { User, RefreshSession } from '../models/index.js';
import { env } from '../config/env.js';
import { bad } from '../utils/http.js';
import { newSecret, checkTotp, otpauthUrl } from '../utils/totp.js';
import { getSettings } from './settingsService.js';
import { audit } from './auditService.js';
import { mailOn, sendMail } from '../utils/mail.js';
import { logger } from '../utils/logger.js';

const key = new TextEncoder().encode(env.jwtSecret);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
export const MIN_PASSWORD = 12;
let DUMMY;

export function checkPassword(p, user = {}) {
  p = String(p || '');
  if (p.length < MIN_PASSWORD) throw bad(`Password kam se kam ${MIN_PASSWORD} akshar ka ho`);
  if (p.length > 200) throw bad('Password bahut lamba hai');
  const low = p.toLowerCase();
  const own = [String(user.email || '').split('@')[0], user.username, user.name].map(x => String(x || '').toLowerCase()).filter(x => x.length > 3);
  if (own.some(x => low.includes(x))) throw bad('Password mein apna naam / email mat rakho');
  return p;
}
export const hashPassword = p => bcrypt.hash(p, 12);

export const signAccess = (u, mfa) =>
  new SignJWT({ role: u.role, name: u.name, mfa: !!mfa, ver: u.token_version || 0, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(u._id || u.id))
    .setIssuedAt()
    .setExpirationTime(env.accessTtl)
    .sign(key);

export async function verifyAccess(token) {
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'], clockTolerance: 5 });
    if (payload.typ !== 'access') throw new Error('typ');
    return payload;
  } catch {
    throw bad('Login karo', 401, 'login');
  }
}

const signMfa = u => new SignJWT({ typ: 'mfa' }).setProtectedHeader({ alg: 'HS256' }).setSubject(String(u._id)).setIssuedAt().setExpirationTime('5m').sign(key);

async function newSession(u, mfa, meta, family = crypto.randomUUID(), expiresAt) {
  const token = crypto.randomBytes(32).toString('base64url');
  await RefreshSession.create({
    user_id: u._id,
    family,
    token_hash: sha(token),
    mfa,
    expires_at: expiresAt || new Date(Date.now() + env.refreshMaxHours * 3600e3),
    ip: meta?.ip,
    agent: String(meta?.agent || '').slice(0, 200),
  });
  return { refresh: token, access: await signAccess(u, mfa), user: publicUser(u, mfa) };
}

export const publicUser = (u, mfa) => ({
  id: String(u._id),
  email: u.email,
  username: u.username || '',
  name: u.name,
  role: u.role,
  totp_enabled: !!u.totp_enabled,
  must_change_password: !!u.must_change_password,
  mfa: !!mfa,
});

// First start: no user yet. The owner account is made here (with SETUP_KEY in production).
export async function setupOwner({ email, name, password, setup_key }, meta) {
  if (await User.exists({})) throw bad('Setup ho chuka hai. Login karo.', 409, 'setup_done');
  if (env.isProd && (!env.setupKey || setup_key !== env.setupKey)) throw bad('Setup key galat hai (.env ki SETUP_KEY)', 403);
  email = String(email || '')
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Email sahi likho');
  checkPassword(password, { email, name });
  const u = await User.create({
    email,
    name: String(name || 'Owner').trim(),
    role: 'owner',
    password_hash: await hashPassword(password),
    password_changed_at: new Date(),
  });
  await audit({ id: u._id, name: u.name }, 'owner_setup', 'user', u._id, { email }, undefined, meta?.ip);
  return newSession(u, false, meta);
}

export async function login({ login: id, password }, meta) {
  const s = (await getSettings()).security;
  const who = String(id || '')
    .trim()
    .toLowerCase();
  const u = await User.findOne(who.includes('@') ? { email: who } : { username: who }).select('+password_hash +totp_secret');
  // Same answer and similar time whether the account exists or not.
  const fail = async () => {
    if (u) {
      const n = u.failed_attempts + 1;
      const lock = n >= s.lock_attempts ? new Date(Date.now() + s.lock_minutes * 60e3) : undefined;
      await User.updateOne({ _id: u._id }, { failed_attempts: lock ? 0 : n, ...(lock ? { locked_until: lock } : {}) });
      await audit({ id: u._id, name: u.name }, lock ? 'login_locked' : 'login_failed', 'user', u._id, {}, undefined, meta?.ip);
    }
    throw bad('Email/username ya password galat hai', 401, 'bad_login');
  };
  if (!u) {
    await bcrypt.compare(String(password || ''), (DUMMY ||= bcrypt.hashSync('not-a-user', 12)));
    return fail();
  }
  if (u.locked_until && u.locked_until > new Date())
    throw bad(`Bahut galat koshish hui. ${Math.ceil((u.locked_until - Date.now()) / 60e3)} minute baad try karo.`, 423, 'locked');
  if (!(await bcrypt.compare(String(password || ''), u.password_hash))) return fail();
  if (!u.active) throw bad('Aapka account band hai. Owner se baat karo.', 403, 'inactive');
  await User.updateOne({ _id: u._id }, { failed_attempts: 0, $unset: { locked_until: 1 } });
  if (u.totp_enabled) return { mfa_token: await signMfa(u) };
  await User.updateOne({ _id: u._id }, { last_login_at: new Date() });
  await audit({ id: u._id, name: u.name }, 'login', 'user', u._id, { mfa: false }, undefined, meta?.ip);
  return newSession(u, false, meta);
}

// Second step: the 6-digit code from the authenticator app, or one backup code (used once).
export async function login2fa({ mfa_token, code, backup_code }, meta) {
  let sub;
  try {
    const { payload } = await jwtVerify(String(mfa_token || ''), key, { algorithms: ['HS256'] });
    if (payload.typ !== 'mfa') throw new Error();
    sub = payload.sub;
  } catch {
    throw bad('Login dobara karo (code ka samay nikal gaya)', 401, 'login');
  }
  const u = await User.findById(sub).select('+totp_secret +backup_codes');
  if (!u || !u.active || !u.totp_enabled) throw bad('Login dobara karo', 401, 'login');
  if (u.locked_until && u.locked_until > new Date()) throw bad('Account thodi der ke liye band hai', 423, 'locked');
  let okCode = false;
  if (backup_code) {
    const h = sha(String(backup_code).replace(/[\s-]/g, '').toUpperCase());
    if (u.backup_codes.includes(h)) {
      okCode = true;
      await User.updateOne({ _id: u._id }, { $pull: { backup_codes: h } });
    }
  } else okCode = checkTotp(u.totp_secret, code);
  if (!okCode) {
    const s = (await getSettings()).security;
    const n = u.failed_attempts + 1,
      lock = n >= s.lock_attempts ? new Date(Date.now() + s.lock_minutes * 60e3) : undefined;
    await User.updateOne({ _id: u._id }, { failed_attempts: lock ? 0 : n, ...(lock ? { locked_until: lock } : {}) });
    throw bad('Code galat hai', 401, 'bad_code');
  }
  await User.updateOne({ _id: u._id }, { failed_attempts: 0, last_login_at: new Date() });
  await audit({ id: u._id, name: u.name }, 'login', 'user', u._id, { mfa: true, backup: !!backup_code }, undefined, meta?.ip);
  return newSession(u, true, meta);
}

// New access token from the refresh cookie. The old refresh token stops working; reusing it ends that whole login.
export async function refresh(token, meta) {
  if (!token) throw bad('Login karo', 401, 'login');
  const s = await RefreshSession.findOne({ token_hash: sha(token) });
  if (!s) throw bad('Login karo', 401, 'login');
  const now = new Date();
  if (s.revoked_at || s.replaced) {
    await RefreshSession.updateMany({ family: s.family }, { revoked_at: now });
    throw bad('Login karo', 401, 'login');
  }
  if (s.expires_at < now || now - s.last_used_at > env.refreshIdleMin * 60e3) {
    s.revoked_at = now;
    await s.save();
    throw bad('Bahut der kuch nahi kiya, dobara login karo', 401, 'login');
  }
  // Only one of two refreshes racing for this token wins.
  const won = await RefreshSession.updateOne({ _id: s._id, replaced: false, revoked_at: null }, { replaced: true });
  if (!won.modifiedCount) throw bad('Login karo', 401, 'login');
  const u = await User.findById(s.user_id);
  if (!u || !u.active) throw bad('Login karo', 401, 'login');
  return newSession(u, s.mfa, meta, s.family, s.expires_at);
}

export async function logout(token) {
  if (!token) return;
  const s = await RefreshSession.findOne({ token_hash: sha(token) });
  if (s) await RefreshSession.updateMany({ family: s.family }, { revoked_at: new Date() });
}

export async function changePassword(userId, { current, password }, meta) {
  const u = await User.findById(userId).select('+password_hash');
  if (!u || !(await bcrypt.compare(String(current || ''), u.password_hash))) throw bad('Purana password galat hai', 400, 'bad_password');
  checkPassword(password, u);
  if (await bcrypt.compare(password, u.password_hash)) throw bad('Naya password purane se alag rakho');
  u.password_hash = await hashPassword(password);
  u.must_change_password = false;
  u.password_changed_at = new Date();
  u.token_version = (u.token_version || 0) + 1;
  await u.save();
  await RefreshSession.updateMany({ user_id: u._id, revoked_at: null }, { revoked_at: new Date() });
  await audit({ id: u._id, name: u.name }, 'password_change', 'user', u._id, {}, undefined, meta?.ip);
}

// Forgot password: email a one-time link (30 min). Same answer whether the email exists or not.
export async function forgotPassword({ email }, meta) {
  if (!mailOn()) throw bad('Email se password reset chalu nahi hai. Owner se password reset karwao.', 400, 'mail_off');
  const u = await User.findOne({
    email: String(email || '')
      .trim()
      .toLowerCase(),
    active: true,
  });
  if (!u) return;
  const token = crypto.randomBytes(32).toString('base64url');
  await User.updateOne({ _id: u._id }, { reset_token_hash: sha(token), reset_expires: new Date(Date.now() + 30 * 60e3) });
  const link = `${env.appUrl || 'http://localhost:5173'}/reset-password?token=${token}`;
  // not awaited: the answer takes the same time whether the account exists; a failed send is logged
  sendMail({
    to: u.email,
    subject: 'GLGS: password badlo',
    text: `Namaste ${u.name || ''},\n\nNaya password rakhne ke liye ye link kholo (30 minute tak chalega, ek hi baar):\n${link}\n\nAgar ye aapne nahi maanga, to is email ko chhod do: aapka password nahi badlega.`,
  }).catch(e => logger.error('reset mail failed', { err: e.message }));
  await audit({ id: u._id, name: u.name }, 'password_reset_mail', 'user', u._id, {}, undefined, meta?.ip);
}

// The link from that email: new password; every login of this user ends. 2FA (if on) is still asked at login.
export async function resetPassword({ token, password }, meta) {
  const u = await User.findOne({ reset_token_hash: sha(String(token || '')), reset_expires: { $gt: new Date() } }).select('+password_hash');
  if (!token || !u) throw bad('Link galat hai ya purana ho gaya. Dobara "password bhool gaye" karo.', 400, 'bad_token');
  checkPassword(password, u);
  u.password_hash = await hashPassword(password);
  Object.assign(u, { reset_token_hash: '', reset_expires: undefined, must_change_password: false, password_changed_at: new Date(), failed_attempts: 0 });
  u.locked_until = undefined;
  u.token_version = (u.token_version || 0) + 1;
  await u.save();
  await RefreshSession.updateMany({ user_id: u._id, revoked_at: null }, { revoked_at: new Date() });
  await audit({ id: u._id, name: u.name }, 'password_reset', 'user', u._id, { by: 'email' }, undefined, meta?.ip);
}

// 2FA setup: a new secret (not active until a correct code is typed).
export async function totpSetup(userId) {
  const u = await User.findById(userId);
  if (u.totp_enabled) throw bad('2FA pehle se chalu hai');
  const secret = newSecret();
  await User.updateOne({ _id: u._id }, { totp_secret: secret });
  const url = otpauthUrl(secret, u.email);
  return { secret, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
}

export async function totpEnable(userId, code, meta) {
  const u = await User.findById(userId).select('+totp_secret');
  if (!u.totp_secret) throw bad('Pehle QR scan karo');
  if (!checkTotp(u.totp_secret, code)) throw bad('Code galat hai. Phone ka time sahi hai?', 400, 'bad_code');
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').toUpperCase());
  await User.updateOne({ _id: u._id }, { totp_enabled: true, backup_codes: codes.map(sha) });
  await audit({ id: u._id, name: u.name }, '2fa_enable', 'user', u._id, {}, undefined, meta?.ip);
  // the login on this device now counts as 2FA-checked
  return { backup_codes: codes, ...(await newSession(u, true, meta)) };
}
