import { getSettings, saveSettings } from '../services/settingsService.js';
import * as rates from '../services/rateService.js';
import { audit } from '../services/auditService.js';
import { ok, sureDelete } from '../utils/http.js';

export const get = async (req, res) => ok(res, await getSettings());
export async function put(req, res) {
  const s = await saveSettings(req.body);
  await audit(req.user, 'settings_update', 'settings', '', req.body);
  ok(res, s);
}
export const listRates = async (req, res) => ok(res, await rates.listRates());
export const saveRates = async (req, res) => ok(res, await rates.saveRates(req.user, req.body));
export const history = async (req, res) => ok(res, await rates.rateHistory(req.query));
export async function historyDelete(req, res) {
  sureDelete(req.body);
  ok(res, await rates.deleteRateHistory(req.user, req.params.id));
}
