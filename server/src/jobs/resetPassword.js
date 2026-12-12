// Forgot the owner password? On the server: npm run reset-password -- owner@email.com
// Sets a new random temporary password (shown once), unlocks the account, removes 2FA, and ends all logins.
import crypto from 'node:crypto';
import { connectDb, disconnectDb } from '../config/db.js';
import { User, RefreshSession } from '../models/index.js';
import { hashPassword } from '../services/authService.js';
import { audit } from '../services/auditService.js';

const email = String(process.argv[2] || '').toLowerCase();
if (!email) {
  console.log('Use: npm run reset-password -- email@example.com');
  process.exit(1);
}
await connectDb(undefined, 3);
try {
  const u = await User.findOne({ email });
  if (!u) throw new Error('Is email ka user nahi mila');
  const temp = crypto.randomBytes(9).toString('base64url');
  await User.updateOne(
    { _id: u._id },
    {
      password_hash: await hashPassword(temp),
      must_change_password: true,
      password_changed_at: new Date(),
      failed_attempts: 0,
      totp_enabled: false,
      totp_secret: '',
      backup_codes: [],
      $inc: { token_version: 1 },
      $unset: { locked_until: 1 },
    },
  );
  await RefreshSession.updateMany({ user_id: u._id, revoked_at: null }, { revoked_at: new Date() });
  await audit(null, 'password_reset_cli', 'user', u._id, { email });
  console.log(`Naya temporary password: ${temp}\nLogin karke turant badlo, phir 2FA dobara chalu karo.`);
} finally {
  await disconnectDb();
}
