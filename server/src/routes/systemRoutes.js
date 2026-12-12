import { Router } from 'express';
import * as c from '../controllers/systemController.js';
import { ownerOnly } from '../middlewares/auth.js';
import { limit } from '../middlewares/security.js';
import { ah } from '../utils/http.js';
const r = Router();
r.get('/audit', ownerOnly, ah(c.auditList));
r.get('/ai', c.aiStatus);
r.post(
  '/ai',
  limit(20, 60e3, req => req.user.id, 'Bahut jaldi jaldi. Ek minute baad try karo.'),
  ah(c.aiDraft),
);
r.get('/ai/log', ownerOnly, ah(c.aiLog));
r.post('/ai/:id/used', ah(c.aiUsed));
r.get('/backups', ownerOnly, ah(c.backups));
r.post('/backups', ownerOnly, ah(c.backupNow));
r.get('/backups/:name', ownerOnly, ah(c.backupDownload));
export default r;
