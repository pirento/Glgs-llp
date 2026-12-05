import express from 'express';
import { q, one } from '../../shared/db.js';
import { h, todayIST } from '../../shared/http.js';
import { udhaarList } from '../../shared/khata.js';
import { aiDraft } from './ai.js';

// AI service: Hinglish text -> draft (AI munim).
const r = express.Router();

r.post('/api/ai', h(async (req, res) => res.json(await aiDraft(String(req.body.text || '').slice(0, 1000), { q, one, todayIST, udhaarList }))));

export default r;
