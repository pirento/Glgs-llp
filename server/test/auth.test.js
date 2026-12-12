import { describe, test, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { freshDb, loginAs, PASS, data } from './helpers.js';
import { totp } from '../src/utils/totp.js';
import { User } from '../src/models/index.js';
import { clearSettingsCache } from '../src/services/settingsService.js';
import { sent } from '../src/utils/mail.js';

let app;
beforeAll(async () => {
  app = await freshDb('auth');
});

const cookieOf = r => r.headers['set-cookie']?.find(c => c.startsWith('glgs_rt='))?.split(';')[0];

describe('first setup, login, 2FA, refresh rotation, lockout, users', () => {
  test('status says setup is needed, then owner setup works once', async () => {
    expect(data(await request(app).get('/api/v1/auth/status')).setup_needed).toBe(true);
    const bad = await request(app).post('/api/v1/auth/setup').send({ email: 'owner@shop.in', password: 'short' });
    expect(bad.status).toBe(400);
    const r = await request(app).post('/api/v1/auth/setup').send({ email: 'owner@shop.in', name: 'Owner', password: PASS });
    expect(data(r).user.role).toBe('owner');
    expect(cookieOf(r)).toBeTruthy();
    expect(r.headers['set-cookie'][0]).toMatch(/HttpOnly/);
    const again = await request(app).post('/api/v1/auth/setup').send({ email: 'x@shop.in', password: PASS });
    expect(again.status).toBe(409);
  });

  test('2FA required by default: API refuses until authenticator is set up', async () => {
    const owner = await loginAs(app, 'owner@shop.in');
    const r = await owner('get', '/dashboard');
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('mfa_required');
    const setup = data(await owner('post', '/2fa/setup'.replace('/2fa', '/auth/2fa')));
    expect(setup.qr).toMatch(/^data:image\/png/);
    const wrong = await owner('post', '/auth/2fa/enable', { code: '000000' });
    expect(wrong.status).toBe(400);
    const en = data(await owner('post', '/auth/2fa/enable', { code: totp(setup.secret) }));
    expect(en.backup_codes).toHaveLength(8);
    expect(en.user.mfa).toBe(true);
    const ok = await request(app).get('/api/v1/dashboard').set('Authorization', `Bearer ${en.access_token}`);
    expect(ok.status).toBe(200);

    // next login needs the code
    const step1 = data(await request(app).post('/api/v1/auth/login').send({ login: 'owner@shop.in', password: PASS }));
    expect(step1.mfa_token).toBeTruthy();
    expect(step1.access_token).toBeUndefined();
    const u = await User.findOne({ email: 'owner@shop.in' }).select('+totp_secret');
    const step2 = await request(app)
      .post('/api/v1/auth/login/2fa')
      .send({ mfa_token: step1.mfa_token, code: totp(u.totp_secret) });
    expect(data(step2).user.mfa).toBe(true);
    // a backup code works once
    const s1 = data(await request(app).post('/api/v1/auth/login').send({ login: 'owner@shop.in', password: PASS }));
    expect(data(await request(app).post('/api/v1/auth/login/2fa').send({ mfa_token: s1.mfa_token, backup_code: en.backup_codes[0] })).user.mfa).toBe(true);
    const s2 = data(await request(app).post('/api/v1/auth/login').send({ login: 'owner@shop.in', password: PASS }));
    expect((await request(app).post('/api/v1/auth/login/2fa').send({ mfa_token: s2.mfa_token, backup_code: en.backup_codes[0] })).status).toBe(401);
  });

  test('refresh rotates the cookie; reusing an old one ends the whole login', async () => {
    const u = await User.findOne({ email: 'owner@shop.in' }).select('+totp_secret');
    const s1 = data(await request(app).post('/api/v1/auth/login').send({ login: 'owner@shop.in', password: PASS }));
    const r = await request(app)
      .post('/api/v1/auth/login/2fa')
      .send({ mfa_token: s1.mfa_token, code: totp(u.totp_secret) });
    const c1 = cookieOf(r);
    const r2 = await request(app).post('/api/v1/auth/refresh').set('Cookie', c1);
    expect(data(r2).user.mfa).toBe(true);
    const c2 = cookieOf(r2);
    expect(c2).not.toBe(c1);
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', c1)).status).toBe(401); // reuse
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', c2)).status).toBe(401); // family revoked
  });

  test('wrong password 5 times locks the account', async () => {
    const owner = await request(app).post('/api/v1/auth/login').send({ login: 'owner@shop.in', password: PASS });
    expect(owner.status).toBe(200);
    // owner adds staff (via API needs mfa session) — switch 2FA requirement off for the rest
    const u = await User.findOne({ email: 'owner@shop.in' }).select('+totp_secret');
    const r = await request(app)
      .post('/api/v1/auth/login/2fa')
      .send({ mfa_token: data(owner).mfa_token, code: totp(u.totp_secret) });
    const tok = data(r).access_token;
    const put = await request(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tok}`)
      .send({ email: 'ram@shop.in', name: 'Ram', role: 'staff', password: 'Temp-password-99' });
    expect(put.status).toBe(200);
    for (let i = 0; i < 5; i++)
      expect((await request(app).post('/api/v1/auth/login').send({ login: 'ram@shop.in', password: 'wrong-password-xx' })).status).toBe(401);
    const locked = await request(app).post('/api/v1/auth/login').send({ login: 'ram@shop.in', password: 'Temp-password-99' });
    expect(locked.status).toBe(423);
    // owner unlocks
    const id = data(put).id;
    expect((await request(app).post(`/api/v1/users/${id}/reset`).set('Authorization', `Bearer ${tok}`).send({ unlock: true })).status).toBe(200);
    await request(app)
      .put('/api/v1/settings')
      .set('Authorization', `Bearer ${tok}`)
      .send({ security: { require_2fa: false } });
    clearSettingsCache();
    // new user must change the temporary password first
    const staff = await loginAs(app, 'ram@shop.in', 'Temp-password-99');
    expect((await staff('get', '/dashboard')).body.error.code).toBe('password_change_required');
    expect((await staff('post', '/auth/password', { current: 'Temp-password-99', password: 'Ram-new-password-1' })).status).toBe(200);
    const staff2 = await loginAs(app, 'ram@shop.in', 'Ram-new-password-1');
    expect((await staff2('get', '/dashboard')).status).toBe(200);
    // the old token stops working after the password change
    expect((await staff('get', '/auth/me')).status).toBe(401);
    // staff cannot open owner pages
    expect((await staff2('get', '/users')).status).toBe(403);
    // last owner cannot be switched off
    const me = data(await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tok}`)).user;
    expect((await request(app).patch(`/api/v1/users/${me.id}`).set('Authorization', `Bearer ${tok}`).send({ active: false })).status).toBe(400);
  });

  test('forgot password: emailed one-time link sets a new password, ends old logins', async () => {
    expect(data(await request(app).get('/api/v1/auth/status')).email_reset).toBe(true);
    const old = await loginAs(app, 'ram@shop.in', 'Ram-new-password-1');
    // unknown email: same answer, no mail
    const n = sent.length;
    expect((await request(app).post('/api/v1/auth/password/forgot').send({ email: 'nobody@shop.in' })).status).toBe(200);
    expect(sent.length).toBe(n);
    expect((await request(app).post('/api/v1/auth/password/forgot').send({ email: 'RAM@shop.in' })).status).toBe(200);
    const mail = sent.at(-1);
    expect(mail.to).toBe('ram@shop.in');
    const token = mail.text.match(/token=([\w-]+)/)[1];
    const reset = (password, t = token) => request(app).post('/api/v1/auth/password/reset').send({ token: t, password });
    expect((await reset('short')).status).toBe(400);
    expect((await reset('Ram-reset-password-2', 'wrong')).body.error.code).toBe('bad_token');
    expect((await reset('Ram-reset-password-2')).status).toBe(200);
    expect((await reset('Ram-reset-password-3')).status).toBe(400); // used once only
    expect((await old('get', '/auth/me')).status).toBe(401);
    const fresh = await loginAs(app, 'ram@shop.in', 'Ram-reset-password-2');
    expect((await fresh('get', '/dashboard')).status).toBe(200);
  });
});
