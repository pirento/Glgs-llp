import { createHash } from 'node:crypto';
import { Setting, ShopSnapshot } from '../models/index.js';
import { DEFAULT_SETTINGS } from '../config/defaults.js';
import { bad } from '../utils/http.js';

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
// The signature is not part of it: every print, old or new, shows the current one.
export const snapshotOf = s => ({
  shop: { ...s.shop, signature: undefined },
  bank: s.bank,
  gst: s.gst,
  bill: { declaration: s.bill.declaration, terms: s.bill.terms, assurance: s.bill.assurance },
});
// Documents saved before snapshots existed print with today's settings.
export const withSnapshot = (s, snap) =>
  snap ? { ...s, shop: { ...snap.shop, signature: s.shop.signature }, bank: snap.bank, gst: snap.gst, bill: { ...s.bill, ...snap.bill } } : s;

// Save the current shop details once (same details = same id) and return the id a document keeps in data.snap.
// Call it before the document's transaction: a duplicate insert inside one would abort it.
export async function snapId(s) {
  const v = snapshotOf(s);
  const _id = createHash('sha256').update(JSON.stringify(v)).digest('base64url').slice(0, 16);
  await ShopSnapshot.updateOne({ _id }, { $setOnInsert: { v } }, { upsert: true });
  return _id;
}
// Settings to print a saved document with: its own shop details (data.snap id, or data.snapshot copied in by older
// versions), else today's. A snapshot never changes, so it is kept in memory once read.
const snaps = new Map();
export async function docSettings(data) {
  const s = await getSettings();
  if (data?.snapshot) return withSnapshot(s, data.snapshot);
  if (!data?.snap) return s;
  if (!snaps.has(data.snap)) snaps.set(data.snap, (await ShopSnapshot.findById(data.snap).lean())?.v);
  return withSnapshot(s, snaps.get(data.snap));
}

// Save only known groups and fields; unknown keys are dropped.
export async function saveSettings(body, session) {
  const sig = body.shop?.signature;
  if (sig && (typeof sig !== 'string' || sig.length > 300000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(sig)))
    throw bad('Signature sirf PNG photo ho sakti hai (300 KB tak)');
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
