// authenticate: checks the Bearer access token and the user. Then the rules:
//   2FA required (setting) -> only /auth routes until the authenticator is set up and used
//   must_change_password   -> only /auth routes until a new password is set
//   ca                     -> read only
import { User } from '../models/index.js';
import { verifyAccess } from '../services/authService.js';
import { getSettings } from '../services/settingsService.js';
import { ah, bad } from '../utils/http.js';

export const authenticate = ah(async (req, res, next) => {
  const a = String(req.headers.authorization || '');
  if (!a.startsWith('Bearer ')) throw bad('Login karo', 401, 'login');
  const p = await verifyAccess(a.slice(7));
  const u = await User.findById(p.sub).lean();
  if (!u || !u.active) throw bad('Login karo', 401, 'login');
  // A token made before the last password change / reset / role change no longer works.
  if ((p.ver || 0) !== (u.token_version || 0)) throw bad('Login karo', 401, 'login');
  req.user = {
    id: String(u._id),
    name: u.name || u.email,
    email: u.email,
    role: u.role,
    mfa: !!p.mfa,
    totp_enabled: !!u.totp_enabled,
    must_change_password: !!u.must_change_password,
  };
  next();
});

// For every route except /auth: 2FA and new-password rules, CA read-only.
export const gate = ah(async (req, res, next) => {
  const s = (await getSettings()).security;
  if (s.require_2fa && !req.user.mfa) throw bad('Pehle 2FA (authenticator app) chalu karo', 403, 'mfa_required');
  if (req.user.must_change_password) throw bad('Pehle apna naya password banao', 403, 'password_change_required');
  if (req.user.role === 'ca' && req.method !== 'GET') throw bad('CA sirf dekh sakta hai', 403, 'read_only');
  next();
});

export const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : next(bad(roles.includes('owner') && roles.length === 1 ? 'Sirf owner kar sakta hai' : 'Aapko ye karne ki anumati nahi', 403, 'forbidden'));
export const ownerOnly = requireRole('owner');
