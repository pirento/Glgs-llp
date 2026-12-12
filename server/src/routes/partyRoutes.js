import { Router } from 'express';
import * as c from '../controllers/partyController.js';
import { ownerOnly } from '../middlewares/auth.js';
import { ah } from '../utils/http.js';
const r = Router();
r.get('/', ah(c.list));
r.post('/', ah(c.create));
r.get('/:id', ah(c.get));
r.patch(
  '/:id',
  ah(async (req, res, next) => (req.user.role === 'owner' || Object.keys(req.body).every(k => k === 'notes') ? c.update(req, res) : ownerOnly(req, res, next))),
);
r.delete('/:id', ownerOnly, ah(c.remove));
export default r;
