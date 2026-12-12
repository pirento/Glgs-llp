import * as auth from '../services/authService.js';
import { User } from '../models/index.js';
import { env } from '../config/env.js';
import { ok } from '../utils/http.js';
import { getSettings } from '../services/settingsService.js';
import { mailOn } from '../utils/mail.js';

const COOKIE = 'glgs_rt';
const cookieOpts = { httpOnly: true, sameSite: 'strict', secure: env.isProd, path: '/api/v1/auth', maxAge: env.refreshMaxHours * 3600e3 };
const meta = req => ({ ip: req.ip, agent: req.get('user-agent') });
// Refresh token only in the httpOnly cookie; the page gets the short access token and the user.
const session = (res, s, extra = {}) => {
  res.cookie(COOKIE, s.refresh, cookieOpts);
  return ok(res, { access_token: s.access, user: s.user, ...extra });
};

export async function status(req, res) {
  const s = await getSettings();
  ok(res, {
    setup_needed: !(await User.exists({})),
    shop: s.shop.name,
    require_2fa: !!s.security.require_2fa,
    setup_key_needed: env.isProd,
    email_reset: mailOn(),
  });
}
export const setup = async (req, res) => session(res, await auth.setupOwner(req.body, meta(req)));
export async function login(req, res) {
  const r = await auth.login(req.body, meta(req));
  if (r.mfa_token) return ok(res, { mfa_token: r.mfa_token });
  session(res, r);
}
export async function forgot(req, res) {
  await auth.forgotPassword(req.body, meta(req));
  ok(res, { message: 'Agar ye email kisi account ka hai, to us par password badalne ka link bhej diya hai.' });
}
export const reset = async (req, res) => (await auth.resetPassword(req.body, meta(req)), ok(res, { ok: true }));
export const login2fa = async (req, res) => session(res, await auth.login2fa(req.body, meta(req)));
export const refresh = async (req, res) => {
  try {
    session(res, await auth.refresh(req.cookies?.[COOKIE], meta(req)));
  } catch (e) {
    res.clearCookie(COOKIE, { path: cookieOpts.path });
    throw e;
  }
};
export async function logout(req, res) {
  await auth.logout(req.cookies?.[COOKIE]);
  res.clearCookie(COOKIE, { path: cookieOpts.path });
  ok(res, { ok: true });
}
export const me = (req, res) => ok(res, { user: req.user });
export async function changePassword(req, res) {
  await auth.changePassword(req.user.id, req.body, meta(req));
  res.clearCookie(COOKIE, { path: cookieOpts.path });
  ok(res, { ok: true });
}
export const totpSetup = async (req, res) => ok(res, await auth.totpSetup(req.user.id));
export async function totpEnable(req, res) {
  const r = await auth.totpEnable(req.user.id, req.body.code, meta(req));
  session(res, r, { backup_codes: r.backup_codes });
}
