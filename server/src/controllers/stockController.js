import * as s from '../services/stockService.js';
import { ok, sureDelete } from '../utils/http.js';
const done = res => ok(res, { ok: true });
export const list = async (req, res) => ok(res, await s.listStock(req.query));
export const huid = async (req, res) => ok(res, await s.byHuid(req.params.huid));
export const add = async (req, res) => ok(res, await s.addStock(req.user, req.body));
export const edit = async (req, res) => done(res, await s.editStock(req.user, req.params.id, req.body));
export async function remove(req, res) {
  sureDelete(req.body);
  await s.deleteStock(req.user, req.params.id);
  done(res);
}
export const out = async (req, res) => done(res, await s.stockOut(req.user, req.params.id, req.body));
export const approval = async (req, res) => done(res, await s.approval(req.user, req.params.id, req.body));
export const back = async (req, res) => done(res, await s.approvalBack(req.user, req.params.id));
export const labels = async (req, res) => ok(res, await s.labels(req.query.ids));
export const movements = async (req, res) => ok(res, await s.movements(req.query));
