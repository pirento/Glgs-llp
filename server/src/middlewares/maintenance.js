// Maintenance mode (Settings > System): everyone except the owner sees the message and cannot use the app.
import { getSettings } from '../services/settingsService.js';
import { ah, bad } from '../utils/http.js';
export const maintenance = ah(async (req, res, next) => {
  const s = (await getSettings()).system;
  if (s.maintenance && req.user?.role !== 'owner') throw bad(s.maintenance_message || 'Software par kaam chal raha hai', 503, 'maintenance');
  next();
});
