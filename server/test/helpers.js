// Test helpers: a fresh database per test file, the app, and logged-in agents for owner / staff / ca.
import { inject } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { connectDb } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { clearSettingsCache, saveSettings } from '../src/services/settingsService.js';
import { User } from '../src/models/index.js';
import { hashPassword } from '../src/services/authService.js';

export const PASS = 'Very-long-pass-123';

export async function freshDb(name) {
  const base = inject('mongoUri');
  const uri = base.replace('/?', `/${name}?`);
  await connectDb(uri, 1);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map(m => m.syncIndexes()));
  clearSettingsCache();
  return createApp();
}

// Login helper. Returns a function api(method, path, body) that sends the access token.
export async function loginAs(app, login, password = PASS) {
  const r = await request(app).post('/api/v1/auth/login').send({ login, password });
  if (!r.body.success) throw new Error('login failed: ' + JSON.stringify(r.body));
  const token = r.body.data.access_token;
  const call = (method, path, body) => {
    const q = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    return body === undefined ? q : q.send(body);
  };
  return Object.assign(call, { token, cookie: r.headers['set-cookie'] });
}

// Owner + staff + ca users without 2FA requirement (tests of the 2FA flow switch it on themselves).
export async function seedUsers(app) {
  await request(app).post('/api/v1/auth/setup').send({ email: 'owner@shop.in', name: 'Owner', password: PASS });
  await saveSettings({ security: { require_2fa: false } });
  const h = await hashPassword(PASS);
  await User.create([
    { email: 'staff@shop.in', name: 'Staff', role: 'staff', password_hash: h },
    { email: 'ca@shop.in', name: 'CA', role: 'ca', password_hash: h },
  ]);
  return { owner: await loginAs(app, 'owner@shop.in'), staff: await loginAs(app, 'staff@shop.in'), ca: await loginAs(app, 'ca@shop.in') };
}
export const data = r => {
  if (!r.body?.success) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data;
};
