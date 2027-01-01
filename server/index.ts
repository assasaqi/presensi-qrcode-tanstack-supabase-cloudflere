/**
 * Server lokal PresensiQR: backend Hono (worker/src) di Node + PostgreSQL Laragon.
 *
 * Jalankan:
 *   npm run build     # build frontend ke dist/client (sekali / setelah ubah frontend)
 *   npm start         # http://127.0.0.1:8787
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { app } from '../worker/src/index';
import { createAssetsFetcher } from './assets';
import { createLocalDb } from './local-db';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const PG_HOST = process.env.PGHOST || '127.0.0.1';
const PG_USER = process.env.PGUSER || 'postgres';
const DB = {
  host: PG_HOST,
  port: Number(process.env.PGPORT || 5432),
  user: PG_USER,
  // Password default Laragon hanya untuk database di mesin sendiri.
  password: process.env.PGPASSWORD ?? (LOOPBACK_HOSTS.has(PG_HOST) ? 'root' : ''),
  database: process.env.PGDATABASE || 'presensiqr',
};

if (!LOOPBACK_HOSTS.has(PG_HOST) && !process.env.PGPASSWORD) {
  console.error('PGPASSWORD wajib diisi untuk database non-lokal (PGHOST bukan loopback).');
  process.exit(1);
}
if (PG_USER === 'postgres' && !process.env.PGUSER) {
  console.warn('⚠ Memakai user PostgreSQL default "postgres" (superuser). Untuk produksi, gunakan role khusus dengan hak terbatas.');
}

// Header keamanan untuk semua respons server lokal (HTML, aset, API).
// Nilainya sama dengan `public/_headers` (yang hanya dibaca Cloudflare).
const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
    "frame-src 'self' https://challenges.cloudflare.com; " +
    "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; " +
    "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
    "img-src 'self' data: blob:; " +
    "media-src 'self' blob:; connect-src 'self' https://cloudflareinsights.com; " +
    "worker-src 'self' blob:; object-src 'none'",
};

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const db = createLocalDb({
  ...DB,
  storageDir: process.env.LOCAL_STORAGE_DIR || resolve(ROOT, 'storage'),
});

// Binding `env` meniru Cloudflare Workers: ASSETS (static) + LOCAL_DB (pengganti Supabase).
const env = {
  SUPABASE_URL: 'http://localhost/local',
  SUPABASE_SECRET_KEY: 'local',
  ASSETS: createAssetsFetcher(resolve(ROOT, 'dist/client')),
  LOCAL_DB: db,
};

const executionCtx = {
  waitUntil: (_promise: Promise<unknown>) => {},
  passThroughOnException: () => {},
};

const server = serve(
  {
    fetch: (request) => app.fetch(request, env as never, executionCtx as never).then(withSecurityHeaders),
    port: PORT,
    hostname: HOST,
  },
  (info) => {
    console.log(`PresensiQR lokal berjalan di http://${HOST}:${info.port}`);
    console.log(`Database : postgresql://${DB.user}@${DB.host}:${DB.port}/${DB.database}`);
    console.log('Login    : gunakan akun Super Admin yang dibuat oleh "npm run db:local" (kredensial ditampilkan sekali saat seeding)');
  },
);

async function shutdown(): Promise<void> {
  server.close();
  await db.close().catch(() => undefined);
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
