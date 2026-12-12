import { Router } from 'express';
import * as c from '../controllers/billingController.js';
import { ownerOnly } from '../middlewares/auth.js';
import { ah } from '../utils/http.js';
const r = Router();
// bills and quotations (?kind=quotation)
r.post('/invoices/preview', ah(c.preview));
r.get('/invoices', ah(c.list));
r.post('/invoices', ah(c.create));
r.get('/invoices/:id', ah(c.get));
r.put('/invoices/:id', ownerOnly, ah(c.edit));
r.delete('/invoices/:id', ownerOnly, ah(c.remove));
r.post('/invoices/:id/cancel', ownerOnly, ah(c.cancel));
r.post('/invoices/:id/return', ownerOnly, ah(c.ret));
r.post('/invoices/:id/convert', ah(c.convert));
r.post('/invoices/:id/quote-status', ah(c.quoteStatus));
r.get('/credit-notes/:id', ah(c.creditNote));
// old gold purchase vouchers
r.get('/purchases', ah(c.pvList));
r.post('/purchases', ah(c.pvCreate));
r.get('/purchases/:id', ah(c.pvGet));
r.put('/purchases/:id', ownerOnly, ah(c.pvEdit));
r.delete('/purchases/:id', ownerOnly, ah(c.pvRemove));
r.post('/purchases/:id/cancel', ownerOnly, ah(c.pvCancel));
export default r;
