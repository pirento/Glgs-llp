import { Router } from 'express';
import * as c from '../controllers/authController.js';
import { authenticate } from '../middlewares/auth.js';
import { limit } from '../middlewares/security.js';
import { ah } from '../utils/http.js';
import { env } from '../config/env.js';

const r = Router();
const tries = limit(env.isTest ? 1e6 : 20, 15 * 60e3); // per IP, on top of the per-account lockout
r.get('/status', ah(c.status));
r.post('/setup', tries, ah(c.setup));
r.post('/login', tries, ah(c.login));
r.post('/login/2fa', tries, ah(c.login2fa));
r.post('/password/forgot', limit(env.isTest ? 1e6 : 5, 15 * 60e3), ah(c.forgot));
r.post('/password/reset', tries, ah(c.reset));
r.post('/refresh', limit(120, 60e3), ah(c.refresh));
r.post('/logout', ah(c.logout));
r.get('/me', authenticate, c.me);
r.post('/password', authenticate, tries, ah(c.changePassword));
r.post('/2fa/setup', authenticate, ah(c.totpSetup));
r.post('/2fa/enable', authenticate, tries, ah(c.totpEnable));
export default r;
