// Users page (owner only): add staff / CA / another owner with a temporary password, change role, switch off, reset.
import { User, RefreshSession } from '../models/index.js';
import { bad, notFoundErr } from '../utils/http.js';
import { checkPassword, hashPassword } from './authService.js';
import { audit } from './auditService.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['owner', 'staff', 'ca'];

export const listUsers = () => User.find().sort({ created_at: 1 });

export async function createUser(by, b) {
  const email = String(b.email || '')
      .trim()
      .toLowerCase(),
    name = String(b.name || '').trim(),
    username =
      String(b.username || '')
        .trim()
        .toLowerCase() || undefined;
  if (!EMAIL.test(email) || !ROLES.includes(b.role)) throw bad('Email aur role sahi bharo');
  if (username && !/^[a-z0-9._-]{3,30}$/.test(username)) throw bad('Username 3-30 akshar (a-z, 0-9, . _ -)');
  if (await User.exists({ email })) throw bad('Ye email pehle se juda hai');
  if (username && (await User.exists({ username }))) throw bad('Ye username pehle se hai');
  checkPassword(b.password, { email, name, username });
  const u = await User.create({
    email,
    name,
    username,
    role: b.role,
    password_hash: await hashPassword(b.password),
    must_change_password: true,
    password_changed_at: new Date(),
  });
  await audit(by, 'user_create', 'user', u._id, { email, role: b.role });
  return u;
}

export async function updateUser(by, id, b) {
  const u = await User.findById(id);
  if (!u) throw notFoundErr('User');
  const self = String(u._id) === by.id;
  if (self && (b.active === false || (b.role && b.role !== 'owner'))) throw bad('Apna owner account band nahi kar sakte');
  const change = {};
  if (b.name !== undefined) change.name = String(b.name).trim();
  if (b.active !== undefined) change.active = !!b.active;
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) throw bad('Role galat hai');
    change.role = b.role;
  }
  // Never leave the shop without an active owner.
  if (
    u.role === 'owner' &&
    (change.active === false || (change.role && change.role !== 'owner')) &&
    (await User.countDocuments({ role: 'owner', active: true })) <= 1
  )
    throw bad('Kam se kam ek owner chalu rehna chahiye');
  if (change.active === false || change.role) change.token_version = (u.token_version || 0) + 1;
  Object.assign(u, change);
  await u.save();
  if (change.active === false || change.role) await RefreshSession.updateMany({ user_id: u._id, revoked_at: null }, { revoked_at: new Date() });
  await audit(by, 'user_update', 'user', u._id, change);
  return u;
}

// Owner sets a new temporary password (the person must change it at next login). reset_2fa also removes their authenticator.
export async function resetUser(by, id, b) {
  const u = await User.findById(id);
  if (!u) throw notFoundErr('User');
  const change = {};
  if (b.password) {
    checkPassword(b.password, u);
    Object.assign(change, { password_hash: await hashPassword(b.password), must_change_password: true, password_changed_at: new Date(), failed_attempts: 0 });
    change.$unset = { locked_until: 1 };
  }
  if (b.reset_2fa) Object.assign(change, { totp_enabled: false, totp_secret: '', backup_codes: [] });
  if (b.unlock) Object.assign(change, { failed_attempts: 0, $unset: { locked_until: 1 } });
  if (b.password || b.reset_2fa) change.$inc = { token_version: 1 };
  await User.updateOne({ _id: u._id }, change);
  await RefreshSession.updateMany({ user_id: u._id, revoked_at: null }, { revoked_at: new Date() });
  await audit(by, 'user_reset', 'user', u._id, { password: !!b.password, reset_2fa: !!b.reset_2fa, unlock: !!b.unlock });
}
