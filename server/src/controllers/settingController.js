import { getSettings, saveSettings } from '../services/settingsService.js';
import * as rates from '../services/rateService.js';
import { audit } from '../services/auditService.js';
import { ok, sureDelete } from '../utils/http.js';

export const get = async (req, res) => ok(res, await getSettings());
// Long values (a logo picture, the bill terms) are not copied into the log, only marked as changed.
const short = v => (typeof v === 'string' && v.length > 120 ? `(${v.length} akshar)` : v);
export async function put(req, res) {
  const before = await getSettings();
  const s = await saveSettings(req.body);
  // Log only what changed, as "group.field": { from, to }, not the whole form.
  const changed = {};
  for (const g of Object.keys(s))
    for (const f of Object.keys(s[g]))
      if (JSON.stringify(before[g]?.[f]) !== JSON.stringify(s[g][f])) changed[`${g}.${f}`] = { from: short(before[g]?.[f]), to: short(s[g][f]) };
  if (Object.keys(changed).length) await audit(req.user, 'settings_update', 'settings', '', changed);
  ok(res, s);
}
export const listRates = async (req, res) => ok(res, await rates.listRates());
export const saveRates = async (req, res) => ok(res, await rates.saveRates(req.user, req.body));
export const history = async (req, res) => ok(res, await rates.rateHistory(req.query));
export async function historyDelete(req, res) {
  sureDelete(req.body);
  ok(res, await rates.deleteRateHistory(req.user, req.params.id));
}
