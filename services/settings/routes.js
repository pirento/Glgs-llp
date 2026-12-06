// Settings service routes (shop details, bill format, udhaar/girvi rules) and the daily rate board.
import express from 'express';
import { q, audit, getSettings, DEFAULT_SETTINGS } from '../../shared/db.js';
import { toPaise, GOLD_PURITIES, SILVER_PURITIES } from '../../shared/calc.js';
import { h, bad, owner } from '../../shared/http.js';

const r = express.Router();
r.get(
  '/api/settings',
  h(async (req, res) => res.json(await getSettings())),
);
r.put(
  '/api/settings',
  owner,
  h(async (req, res) => {
    for (const k of Object.keys(DEFAULT_SETTINGS))
      if (req.body[k] && typeof req.body[k] === 'object') {
        const clean = {};
        for (const f of Object.keys(DEFAULT_SETTINGS[k])) if (f in req.body[k]) clean[f] = req.body[k][f];
        await q('INSERT INTO settings (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)', [k, JSON.stringify(clean)]);
      }
    await audit(req.user.id, 'settings_update', 'settings', '', req.body);
    res.json(await getSettings());
  }),
);

r.get(
  '/api/rates',
  h(async (req, res) => res.json({ rates: await q('SELECT * FROM rates ORDER BY metal, purity'), gold: GOLD_PURITIES, silver: SILVER_PURITIES })),
);
r.put(
  '/api/rates',
  owner,
  h(async (req, res) => {
    // body: { gold: {"22K": "10000"}, silver: {"925": "120"} } rupees per gram; silver may come as per kg with silver_unit = 'kg'
    for (const metal of ['gold', 'silver'])
      for (const [purity, v] of Object.entries(req.body[metal] || {})) {
        if (v === '' || v == null) continue;
        if (!(metal === 'gold' ? GOLD_PURITIES : SILVER_PURITIES).includes(purity)) throw bad(`Purity galat: ${purity}`);
        let paise = toPaise(v);
        if (metal === 'silver' && req.body.silver_unit === 'kg') paise = Math.round(paise / 1000);
        if (paise <= 0) throw bad(`${metal} ${purity}: rate galat`);
        await q('INSERT INTO rates (metal, purity, paise_per_g) VALUES (?,?,?) ON DUPLICATE KEY UPDATE paise_per_g=VALUES(paise_per_g), updated_at=NOW()', [
          metal,
          purity,
          paise,
        ]);
        await q('INSERT INTO rate_history (metal, purity, paise_per_g, user_id) VALUES (?,?,?,?)', [metal, purity, paise, req.user.id]);
      }
    await audit(req.user.id, 'rate_update', 'rates', '', req.body);
    res.json({ ok: true });
  }),
);

export default r;
