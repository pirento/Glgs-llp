// Gateway's own API: public config, the logged-in user, the Users page and the Backup page.
import express from 'express';
import { q, one, audit, getSettings } from '../../shared/db.js';
import { h, bad, owner } from '../../shared/http.js';
import { clerkUser, sendInvite, CLERK_HOST } from './auth.js';
import { makeBackup, listBackups, backupPath, BACKUP_DIR } from '../../shared/backup.js';
import { offsiteOn } from '../../shared/offsite.js';

// Gateway's own routes: public config, login check, users. Body parsing is per route,
// so request bodies meant for other services are streamed through untouched.
const json = express.json({ limit: '1mb' });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const publicRoutes = express.Router();
publicRoutes.get(
  '/api/config',
  h(async (req, res) => {
    const s = await getSettings();
    res.json({ publishableKey: process.env.CLERK_PUBLISHABLE_KEY || '', clerkHost: CLERK_HOST, shop: s.shop.name });
  }),
);

// Every /api request below this point needs a valid Clerk login with 2FA. CA may only read.
export const requireLogin = h(async (req, res, next) => {
  req.user = await clerkUser(req);
  if (req.user.role === 'ca' && req.method !== 'GET') throw bad('CA sirf dekh sakta hai', 403);
  next();
});

export const accountRoutes = express.Router();
{
  const r = accountRoutes;
  r.get('/api/me', (req, res) => res.json({ user: req.user }));

  // ---------- users: owner adds an email + role; the person signs in with Clerk ----------
  r.get(
    '/api/users',
    owner,
    h(async (req, res) => res.json(await q('SELECT id, email, name, role, active, clerk_id IS NOT NULL joined, created_at FROM users ORDER BY id'))),
  );
  r.post(
    '/api/users',
    owner,
    json,
    h(async (req, res) => {
      const email = String(req.body.email || '')
          .trim()
          .toLowerCase(),
        name = String(req.body.name || '').trim(),
        { role } = req.body;
      if (!EMAIL.test(email) || !['owner', 'staff', 'ca'].includes(role)) throw bad('Email aur role sahi bharo');
      if (await one('SELECT id FROM users WHERE email=?', [email])) throw bad('Ye email pehle se juda hai');
      const ins = await q('INSERT INTO users (email, name, role) VALUES (?,?,?)', [email, name, role]);
      await audit(req.user.id, 'user_create', 'user', ins.insertId, { email, role });
      const invited = await sendInvite(email, process.env.APP_URL);
      res.json({ id: ins.insertId, invited });
    }),
  );
  r.put(
    '/api/users/:id',
    owner,
    json,
    h(async (req, res) => {
      const id = Number(req.params.id),
        { active, role } = req.body;
      if (id === req.user.id && (active === 0 || active === false || (role && role !== 'owner'))) throw bad('Apna owner account band nahi kar sakte');
      if (active !== undefined) await q('UPDATE users SET active=? WHERE id=?', [active ? 1 : 0, id]);
      if (role && ['owner', 'staff', 'ca'].includes(role)) await q('UPDATE users SET role=? WHERE id=?', [role, id]);
      await audit(req.user.id, 'user_update', 'user', id, { active, role });
      res.json({ ok: true });
    }),
  );

  // ---------- backup (owner only) ----------
  // List the files on the server, make one now, or download one to keep on the phone / Google Drive.
  r.get('/api/backup', owner, (req, res) => res.json({ dir: BACKUP_DIR, auto: process.env.BACKUP_DIR !== 'off', offsite: offsiteOn(), files: listBackups() }));
  r.post(
    '/api/backup',
    owner,
    h(async (req, res) => {
      const b = await makeBackup();
      await audit(req.user.id, 'backup_create', 'backup', b.name, { rows: b.rows });
      res.json(b);
    }),
  );
  r.get(
    '/api/backup/:name',
    owner,
    h(async (req, res) => {
      const file = backupPath(req.params.name);
      if (!file) throw bad('Backup file nahi mili', 404);
      await audit(req.user.id, 'backup_download', 'backup', req.params.name, '');
      res.download(file, req.params.name);
    }),
  );
}
