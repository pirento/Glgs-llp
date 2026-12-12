// /api/v1: public routes first (health, login), then everything behind login + 2FA + maintenance check.
import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticate, gate } from '../middlewares/auth.js';
import { maintenance } from '../middlewares/maintenance.js';
import { idempotent } from '../middlewares/idempotency.js';
import { ok, ah } from '../utils/http.js';
import authRoutes from './authRoutes.js';
import userRoutes from './userRoutes.js';
import settingRoutes from './settingRoutes.js';
import partyRoutes from './partyRoutes.js';
import billingRoutes from './billingRoutes.js';
import khataRoutes from './khataRoutes.js';
import stockRoutes from './stockRoutes.js';
import reportRoutes from './reportRoutes.js';
import systemRoutes from './systemRoutes.js';

const api = Router();
api.get(
  '/health',
  ah(async (req, res) => {
    await mongoose.connection.db.admin().ping();
    ok(res, { ok: true, db: 'up', time: new Date().toISOString() });
  }),
);
api.use('/auth', authRoutes);

api.use(authenticate, gate, maintenance);
// Every save request may carry an Idempotency-Key (the app sends one), so a double tap never saves twice.
api.use((req, res, next) => (req.method === 'POST' ? idempotent(req, res, next) : next()));
api.use('/users', userRoutes);
api.use(settingRoutes);
api.use('/parties', partyRoutes);
api.use(billingRoutes);
api.use(khataRoutes);
api.use('/stock', stockRoutes);
api.use(reportRoutes);
api.use(systemRoutes);
export default api;
