// AI service routes: GET /api/ai (is AI switched on?) and POST /api/ai (make a draft from typed text).
import express from 'express';
import { q, one } from '../../shared/db.js';
import { h, todayIST } from '../../shared/http.js';
import { udhaarList } from '../../shared/khata.js';
import { aiDraft } from './ai.js';

const r = express.Router();

r.get('/api/ai', (req, res) => res.json({ enabled: !!process.env.ANTHROPIC_API_KEY }));
r.post('/api/ai', h(async (req, res) => res.json(await aiDraft(String(req.body.text || '').slice(0, 1000), { q, one, todayIST, udhaarList }))));

export default r;
