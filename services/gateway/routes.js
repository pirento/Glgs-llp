import express from 'express';
import { q, one, tx, audit, getSettings } from '../../shared/db.js';
import { h, bad, owner } from '../../shared/http.js';
import { login, sessionUser, setCookie, SESSION_MAX_SEC, hashPassword, validatePassword } from './auth.js';

// Gateway's own routes: login, session check, users. Body parsing is per route,
// so request bodies meant for other services are streamed through untouched.
const json = express.json({ limit: '5mb' });

export const publicRoutes = express.Router();
const r = publicRoutes;
r.get('/api/status', h(async (req, res) => {
  res.json({ needsSetup: !(await one('SELECT id FROM users LIMIT 1')), shop: (await getSettings()).shop.name });
}));

r.post('/api/setup', json, h(async (req, res) => {
  const { name, username, password } = req.body;
  if (!name || !/^[a-z0-9._]{3,40}$/i.test(username || '')) throw bad('Naam aur username (3-40 letters/number) bharo');
  validatePassword(password);
  await tx(async c => {
    if (await one('SELECT id FROM users LIMIT 1 FOR UPDATE', [], c)) throw bad('Owner pehle se bana hua hai', 409);
    const r = await q('INSERT INTO users (username, name, role, pass_hash) VALUES (?,?,?,?)', [username.toLowerCase(), name, 'owner', hashPassword(password)], c);
    await audit(r.insertId, 'setup_owner', 'user', r.insertId, { username }, c);
  });
  res.json({ ok: true });
}));

r.post('/api/login', json, h(async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) throw bad('Username aur password bharo');
  const { token, user } = await login(username, password);
  setCookie(res, token, SESSION_MAX_SEC);
  await audit(user.id, 'login', 'user', user.id);
  res.json({ user });
}));

// Every /api request below this point needs a valid login. CA may only read.
export const requireLogin = h(async (req, res, next) => {
  req.user = await sessionUser(req);
  if (!req.user) throw bad('Login karo', 401);
  if (req.user.role === 'ca' && req.method !== 'GET' && req.originalUrl.split('?')[0] !== '/api/logout') throw bad('CA sirf dekh sakta hai', 403);
  next();
});

export const accountRoutes = express.Router();
{
  const r = accountRoutes;
  r.post('/api/logout', h(async (req, res) => {
    await q('DELETE FROM sessions WHERE token=?', [req.user.token]);
    setCookie(res, '', 0);
    res.json({ ok: true });
  }));
  r.get('/api/me', (req, res) => res.json({ user: { id: req.user.id, name: req.user.name, username: req.user.username, role: req.user.role } }));

  // ---------- users ----------
  r.get('/api/users', owner, h(async (req, res) => res.json(await q('SELECT id, username, name, role, active, created_at FROM users ORDER BY id'))));
  r.post('/api/users', owner, json, h(async (req, res) => {
    const { name, username, role, password } = req.body;
    if (!name || !/^[a-z0-9._]{3,40}$/i.test(username || '') || !['owner', 'staff', 'ca'].includes(role)) throw bad('Naam, username aur role sahi bharo');
    validatePassword(password);
    if (await one('SELECT id FROM users WHERE username=?', [username.toLowerCase()])) throw bad('Ye username pehle se hai');
    const r = await q('INSERT INTO users (username, name, role, pass_hash) VALUES (?,?,?,?)', [username.toLowerCase(), name, role, hashPassword(password)]);
    await audit(req.user.id, 'user_create', 'user', r.insertId, { username, role });
    res.json({ id: r.insertId });
  }));
  r.put('/api/users/:id', owner, json, h(async (req, res) => {
    const id = Number(req.params.id), { active, password, role } = req.body;
    if (id === req.user.id && (active === 0 || active === false || (role && role !== 'owner'))) throw bad('Apna owner account band nahi kar sakte');
    if (password) { validatePassword(password); await q('UPDATE users SET pass_hash=? WHERE id=?', [hashPassword(password), id]); await q('DELETE FROM sessions WHERE user_id=?', [id]); }
    if (active !== undefined) { await q('UPDATE users SET active=? WHERE id=?', [active ? 1 : 0, id]); if (!active) await q('DELETE FROM sessions WHERE user_id=?', [id]); }
    if (role && ['owner', 'staff', 'ca'].includes(role)) await q('UPDATE users SET role=? WHERE id=?', [role, id]);
    await audit(req.user.id, 'user_update', 'user', id, { active, role, password: password ? 'changed' : undefined });
    res.json({ ok: true });
  }));
}
