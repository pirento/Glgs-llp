import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    globalSetup: './test/globalSetup.js',
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 120000,
    env: { NODE_ENV: 'test', BACKUP_DIR: 'test-backups' },
  },
});
