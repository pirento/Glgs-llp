import * as svc from '../services/userService.js';
import { ok } from '../utils/http.js';
export const list = async (req, res) => ok(res, await svc.listUsers());
export const create = async (req, res) => ok(res, await svc.createUser(req.user, req.body));
export const update = async (req, res) => ok(res, await svc.updateUser(req.user, req.params.id, req.body));
export async function reset(req, res) {
  await svc.resetUser(req.user, req.params.id, req.body);
  ok(res, { ok: true });
}
