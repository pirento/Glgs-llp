import { Router } from 'express';
import * as c from '../controllers/reportController.js';
import { ah } from '../utils/http.js';
const r = Router();
r.get('/dashboard', ah(c.dash));
r.post('/dashboard/close', ah(c.dayClose)); // "din band karo": counted galla cash
r.get('/reports', ah(c.list));
r.get('/reports/:name', ah(c.run));
r.get('/search', ah(c.find));
export default r;
