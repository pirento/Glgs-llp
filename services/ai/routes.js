// AI service routes: GET /api/ai (is AI switched on?) and POST /api/ai (make a draft from typed text).
import express from 'express';
import { q, one } from '../../shared/db.js';
import { h, todayIST } from '../../shared/http.js';
import { udhaarList } from '../../shared/khata.js';
import { aiDraft } from './ai.js';

const r = express.Router();

// Each AI draft costs money: at most 20 per user per minute.
const hits = new Map();
const limit = (req, res, next) => {
  const now = Date.now(),
    k = req.user?.id || req.ip,
    t = (hits.get(k) || []).filter(x => now - x < 60000);
  if (t.length >= 20) return res.status(429).json({ error: 'Bahut jaldi jaldi. Ek minute baad try karo.' });
  t.push(now);
  hits.set(k, t);
  next();
};

r.get('/api/ai', (req, res) => res.json({ enabled: !!process.env.ANTHROPIC_API_KEY }));
r.post(
  '/api/ai',
  limit,
  h(async (req, res) => res.json(await aiDraft(String(req.body.text || '').slice(0, 1000), { q, one, todayIST, udhaarList }))),
);

export default r;
