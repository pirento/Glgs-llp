import { Setting } from '../models/index.js';
import { DEFAULT_SETTINGS } from '../config/defaults.js';

// Settings change rarely and are read on almost every request: keep a copy for a few seconds.
let cache = null,
  cacheAt = 0;
export async function getSettings() {
  if (cache && Date.now() - cacheAt < 5000) return structuredClone(cache);
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const d of await Setting.find().lean()) if (s[d._id] && d.v) Object.assign(s[d._id], d.v);
  cache = s;
  cacheAt = Date.now();
  return structuredClone(s);
}
export const clearSettingsCache = () => (cache = null);

// Shop / bank / tax / bill text as they were when a document was saved, so a later Settings change never rewrites an old print.
export const snapshotOf = s => ({
  shop: s.shop,
  bank: s.bank,
  gst: s.gst,
  bill: { declaration: s.bill.declaration, terms: s.bill.terms, assurance: s.bill.assurance },
});
// Documents saved before snapshots existed print with today's settings.
export const withSnapshot = (s, snap) => (snap ? { ...s, shop: snap.shop, bank: snap.bank, gst: snap.gst, bill: { ...s.bill, ...snap.bill } } : s);

// Save only known groups and fields; unknown keys are dropped.
export async function saveSettings(body, session) {
  for (const k of Object.keys(DEFAULT_SETTINGS))
    if (body[k] && typeof body[k] === 'object') {
      const prev =
        (
          await Setting.findById(k)
            .session(session || null)
            .lean()
        )?.v || {};
      const clean = { ...prev };
      for (const f of Object.keys(DEFAULT_SETTINGS[k])) if (f in body[k]) clean[f] = body[k][f];
      await Setting.updateOne({ _id: k }, { $set: { v: clean } }, { upsert: true, session });
    }
  clearSettingsCache();
  return getSettings();
}
