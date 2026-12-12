// All settings come from environment variables (never from the repo). Production refuses to start without the secrets.
// server/.env (if there) fills what the shell has not set; tests never read it.
if (!process.env.VITEST)
  try {
    process.loadEnvFile(new URL('../../.env', import.meta.url));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
const e = process.env;
const list = v =>
  String(v || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

export const env = {
  nodeEnv: e.NODE_ENV || 'development',
  isProd: e.NODE_ENV === 'production',
  isTest: e.NODE_ENV === 'test' || !!e.VITEST,
  port: Number(e.PORT || 3000),
  mongoUri: e.MONGODB_URI || 'mongodb://127.0.0.1:27017/glgs?replicaSet=rs0',
  jwtSecret: e.JWT_SECRET || 'dev-only-secret-change-me-dev-only-secret',
  accessTtl: e.ACCESS_TOKEN_TTL || '15m',
  refreshIdleMin: Number(e.REFRESH_IDLE_MINUTES || 30),
  refreshMaxHours: Number(e.REFRESH_MAX_HOURS || 12),
  adminEmail: (e.ADMIN_EMAIL || 'glgs.jewellers.llp@gmail.com').toLowerCase(),
  setupKey: e.SETUP_KEY || '',
  appUrl: (e.APP_URL || '').replace(/\/+$/, ''),
  smtpUrl: e.SMTP_URL || '',
  mailFrom: e.MAIL_FROM || '',
  corsOrigins: list(e.CORS_ORIGINS),
  backupDir: e.BACKUP_DIR || 'backups',
  backupKeepDays: Number(e.BACKUP_KEEP_DAYS || 30),
  anthropicKey: e.ANTHROPIC_API_KEY || '',
  aiModel: e.AI_MODEL || 'claude-haiku-5-5',
  aiMonthlyLimit: Number(e.AI_MONTHLY_LIMIT || 500),
  clientDist: e.CLIENT_DIST || new URL('../../../client/dist', import.meta.url).pathname,
};

export function checkProdEnv() {
  if (!env.isProd) return;
  const missing = [];
  if (!e.MONGODB_URI) missing.push('MONGODB_URI');
  if (!e.JWT_SECRET || e.JWT_SECRET.length < 32) missing.push('JWT_SECRET (32+ characters)');
  if (missing.length) {
    console.error('Production ke liye .env mein ye daalo:', missing.join(', '));
    process.exit(1);
  }
}
