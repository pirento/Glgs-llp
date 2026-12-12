import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: the API runs on :3000 (server/), Vite on :5173 forwards /api to it. Build goes to dist/, which the server serves.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  build: { sourcemap: false, chunkSizeWarningLimit: 900 },
});
