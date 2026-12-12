// Run fn(session) in one MongoDB transaction. The driver retries the whole function on transient write conflicts,
// so two counters saving at the same moment never leave a half-saved bill.
import mongoose from 'mongoose';

export async function withTx(fn) {
  const session = await mongoose.startSession();
  try {
    let out;
    await session.withTransaction(async () => {
      out = await fn(session);
    });
    return out;
  } finally {
    await session.endSession();
  }
}
