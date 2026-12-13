// Start: check env, connect MongoDB, start the HTTP server and the daily backup job. Stops cleanly on SIGTERM.
import { env, checkProdEnv } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';
import { startJobs, stopJobs } from './jobs/index.js';

checkProdEnv();
// No top-level await: Hostinger's loader require()s this file, and require() cannot load ESM with top-level await.
let server;
connectDb()
  .then(() => {
    server = createApp().listen(env.port, () => logger.info(`GLGS server chal raha hai: http://localhost:${env.port}`));
    startJobs();
  })
  .catch(e => {
    logger.error('MongoDB connect nahi hua', { err: String(e?.stack || e) });
    process.exit(1);
  });

process.on('unhandledRejection', e => logger.error('unhandledRejection', { err: String(e?.stack || e) }));
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, () => {
    logger.info(`${sig}: band ho raha hai`);
    stopJobs();
    const done = async () => {
      await disconnectDb();
      process.exit(0);
    };
    server ? server.close(done) : done();
    setTimeout(() => process.exit(1), 10000).unref();
  });
