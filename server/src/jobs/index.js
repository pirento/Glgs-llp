// Background jobs: the daily backup (checks every hour, makes one if today's is missing).
import { env } from '../config/env.js';
import { makeBackup, listBackups } from '../services/backupService.js';
import { todayIST } from '../utils/dates.js';
import { logger } from '../utils/logger.js';

let timer = null;
export function startJobs() {
  if (env.backupDir === 'off' || env.isTest) return;
  const check = async () => {
    try {
      if (!listBackups().some(b => b.name.startsWith(`glgs-${todayIST()}`))) {
        const b = await makeBackup({ kind: 'auto' });
        logger.info('Roz ka backup bana', { name: b.name, rows: b.rows, offsite: b.offsite });
      }
    } catch (e) {
      logger.error('Backup nahi bana', { err: e.message });
    }
  };
  setTimeout(check, 30e3).unref();
  timer = setInterval(check, 3600e3);
  timer.unref();
}
export const stopJobs = () => timer && clearInterval(timer);
