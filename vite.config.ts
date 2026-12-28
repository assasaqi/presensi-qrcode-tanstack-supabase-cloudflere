import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const BACKEND_TARGET = 'http://127.0.0.1:8787';

const BACKEND_GET_PREFIXES = [
  '/api/',
  '/up',
  '/school-logo',
  '/photos/',
  '/import-template/',
  '/guru/export',
  '/reports/export',
  '/reports/monthly/export',
  '/teaching-schedules/recap/export',
  '/cards/export-pdf',
];

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/': {
        target: BACKEND_TARGET,
        changeOrigin: false,
        bypass(req) {
          const isRead = req.method === 'GET' || req.method === 'HEAD';
          if (!isRead) return undefined;
          const url = req.url ?? '/';
          if (BACKEND_GET_PREFIXES.some((prefix) => url.startsWith(prefix))) {
            return undefined;
          }
          return req.url;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['resources/js/**/*.test.ts', 'worker/src/**/*.test.ts'],
  },
});
