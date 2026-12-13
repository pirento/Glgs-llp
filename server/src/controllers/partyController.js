import * as svc from '../services/partyService.js';
import { ok, sureDelete } from '../utils/http.js';
export async function list(req, res) {
  const r = await svc.listParties(req.query);
  ok(res, r.rows, { total: r.total, page: r.page, limit: r.limit, villages: r.villages });
}
export const create = async (req, res) => ok(res, await svc.createParty(req.user, req.body));
export const get = async (req, res) => ok(res, await svc.partyProfile(req.params.id));
export const update = async (req, res) => ok(res, await svc.updateParty(req.user, req.params.id, req.body));
export async function remove(req, res) {
  sureDelete(req.body);
  await svc.deleteParty(req.user, req.params.id);
  ok(res, { ok: true });
}
