// Audit log page (owner): who did what, with filters (dates, user, action, entity, text).
import mongoose from 'mongoose';
import { AuditLog } from '../models/index.js';
import { DATE, like } from '../utils/http.js';
import { dayStartIST, addDays } from '../utils/dates.js';

export async function listAudit({ from, to, user, action, entity, q, page = 1, limit = 100 }) {
  const f = {};
  if (DATE.test(from || '') || DATE.test(to || ''))
    f.created_at = { ...(DATE.test(from || '') ? { $gte: dayStartIST(from) } : {}), ...(DATE.test(to || '') ? { $lt: dayStartIST(addDays(to, 1)) } : {}) };
  if (user && mongoose.isValidObjectId(user)) f.user_id = new mongoose.Types.ObjectId(user);
  if (action) f.action = new RegExp('^' + String(action).replace(/[^a-z0-9_]/gi, ''));
  if (entity) f.entity = String(entity);
  const re = like(q);
  if (re) f.$or = [{ entity_id: re }, { user_name: re }, { action: re }];
  limit = Math.min(Number(limit) || 100, 500);
  const [rows, total, actions] = await Promise.all([
    AuditLog.find(f)
      .sort({ _id: -1 })
      .skip((Math.max(Number(page) || 1, 1) - 1) * limit)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(f),
    AuditLog.distinct('action'),
  ]);
  return { rows: rows.map(r => ({ ...r, id: String(r._id) })), total, actions: actions.sort() };
}
