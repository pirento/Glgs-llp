import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustGateway, encodeUser, SECRET_HEADER, USER_HEADER } from '../shared/service.js';

const run = headers => {
  const req = { headers }, out = {};
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  trustGateway(req, res, () => { out.next = true; });
  return { ...out, user: req.user };
};

test('service only trusts the gateway secret', () => {
  process.env.INTERNAL_SECRET = 'x'.repeat(32);
  const user = encodeUser({ id: 1, name: 'A', email: 'a@x.in', role: 'staff' });
  assert.equal(run({ [USER_HEADER]: user }).status, 401);
  assert.equal(run({ [USER_HEADER]: user, [SECRET_HEADER]: 'y'.repeat(32) }).status, 401);
  assert.equal(run({ [USER_HEADER]: 'garbage', [SECRET_HEADER]: 'x'.repeat(32) }).status, 401);
  const fake = encodeUser({ id: 1, name: 'A', email: 'a@x.in', role: 'admin' });
  assert.equal(run({ [USER_HEADER]: fake, [SECRET_HEADER]: 'x'.repeat(32) }).status, 401);
  const ok = run({ [USER_HEADER]: user, [SECRET_HEADER]: 'x'.repeat(32) });
  assert.equal(ok.next, true);
  assert.equal(ok.user.role, 'staff');
});
