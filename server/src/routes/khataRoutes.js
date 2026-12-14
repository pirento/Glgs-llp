import { Router } from 'express';
import * as c from '../controllers/khataController.js';
import { ownerOnly } from '../middlewares/auth.js';
import { ah } from '../utils/http.js';
const r = Router();
r.get('/payments', ah(c.payList));
r.post('/payments', ah(c.payCreate));
r.post('/kharcha', ah(c.kharcha)); // shop expense: cash / UPI out, no party
r.put('/payments/:id', ownerOnly, ah(c.payEdit));
r.delete('/payments/:id', ownerOnly, ah(c.payDelete));

r.get('/udhaar', ah(c.udhaar));
r.get('/udhaar/summary', ah(c.udhaarSummary));
r.post('/udhaar', ah(c.udhaarAdd));
r.delete('/udhaar/entry/:id', ownerOnly, ah(c.udhaarDelete));
r.get('/udhaar/:partyId/followups', ah(c.followups));
r.post('/udhaar/:partyId/followups', ah(c.addFollowup));

r.get('/advances', ah(c.advList));
r.post('/advances', ah(c.advCreate));
r.get('/advances/:id', ah(c.advGet));
r.put('/advances/:id', ownerOnly, ah(c.advEdit));
r.post('/advances/:id/refund', ownerOnly, ah(c.advRefund));
r.delete('/advances/:id', ownerOnly, ah(c.advDelete));

r.get('/girvi', ah(c.girviList));
r.post('/girvi', ah(c.girviCreate));
r.get('/girvi/:id', ah(c.girviGet));
r.post('/girvi/:id/jama', ah(c.girviJama));
r.post('/girvi/:id/release', ah(c.girviRelease));
r.post('/girvi/:id/neelam', ownerOnly, ah(c.girviNeelam));

r.get('/karigars', ah(c.kgList));
r.post('/karigars', ah(c.kgCreate));
r.get('/karigars/:id', ah(c.kgGet));
r.patch('/karigars/:id', ownerOnly, ah(c.kgUpdate));
r.post('/karigars/:id/txns', ah(c.kgTxn));
r.post('/karigars/txns/:id/cancel', ownerOnly, ah(c.kgCancel));

r.get('/imports/template/:kind', ownerOnly, c.impTemplate);
r.get('/imports/batches', ownerOnly, ah(c.impBatches));
r.post('/imports/batches/:id/undo', ownerOnly, ah(c.impUndo));
r.post('/imports/:kind', ownerOnly, ah(c.impRun));
export default r;
