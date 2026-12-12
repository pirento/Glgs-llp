import * as bills from '../services/billingService.js';
import * as pv from '../services/purchaseService.js';
import { ok, sureDelete } from '../utils/http.js';

export const preview = async (req, res) => ok(res, await bills.preview(req.body, req.user));
export const create = async (req, res) => ok(res, await bills.createBill(req.body, req.user));
export async function list(req, res) {
  const r = await bills.listBills(req.query);
  ok(res, r.rows, { total: r.total });
}
export const get = async (req, res) => ok(res, await bills.getBill(req.params.id));
export const edit = async (req, res) => ok(res, await bills.editBill(req.user, req.params.id, req.body));
export async function remove(req, res) {
  sureDelete(req.body);
  await bills.deleteBill(req.user, req.params.id);
  ok(res, { ok: true });
}
export async function cancel(req, res) {
  await bills.cancelBill(req.user, req.params.id, req.body);
  ok(res, { ok: true });
}
export const ret = async (req, res) => ok(res, await bills.returnBill(req.user, req.params.id, req.body));
export const convert = async (req, res) => ok(res, await bills.convertQuotation(req.user, req.params.id, req.body));
export async function quoteStatus(req, res) {
  await bills.setQuoteStatus(req.user, req.params.id, req.body.status);
  ok(res, { ok: true });
}
export const creditNote = async (req, res) => ok(res, await bills.getCreditNote(req.params.id));

export const pvCreate = async (req, res) => ok(res, await pv.createPurchase(req.user, req.body));
export async function pvList(req, res) {
  const r = await pv.listPurchases(req.query);
  ok(res, r.rows, { total: r.total });
}
export const pvGet = async (req, res) => ok(res, await pv.getPurchase(req.params.id));
export async function pvEdit(req, res) {
  await pv.editPurchase(req.user, req.params.id, req.body);
  ok(res, { ok: true });
}
export async function pvRemove(req, res) {
  sureDelete(req.body);
  await pv.deletePurchase(req.user, req.params.id);
  ok(res, { ok: true });
}
export async function pvCancel(req, res) {
  await pv.cancelPurchase(req.user, req.params.id, req.body);
  ok(res, { ok: true });
}
