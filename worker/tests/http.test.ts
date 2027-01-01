import { describe, expect, it } from 'vitest';
import { app } from '../src/index';
import type { Env } from '../src/types';

const CSRF = 'test-csrf-token-1234567890';

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-secret',
  ASSETS: {
    fetch: async () =>
      new Response('<!doctype html><div id="app"></div>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  },
} as unknown as Env;

function mutationHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'X-XSRF-TOKEN': CSRF,
    Cookie: `XSRF-TOKEN=${CSRF}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

describe('HTTP routing & middleware', () => {
  it('GET /up → health JSON', async () => {
    const res = await app.request('/up', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('ok');
  });

  it('GET aset statis diteruskan ke ASSETS tanpa cookie sesi', async () => {
    const res = await app.request('/assets/index-abc.js', {}, env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="app"');
  });

  it('GET halaman (non-Inertia) → index.html SPA', async () => {
    const res = await app.request('/dashboard', {}, env);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="app"');
  });

  it('GET / tanpa sesi → redirect ke /login dan memasang cookie XSRF-TOKEN', async () => {
    const res = await app.request('/', {}, env);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/login');
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('XSRF-TOKEN=');
  });

  it('trailing slash dirapikan (307)', async () => {
    const res = await app.request('/reports/daily/?date=2026-12-18', {}, env);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('/reports/daily?date=2026-12-18');
  });

  it('mutasi tanpa token CSRF → 419', async () => {
    const res = await app.request('/login', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } }, env);
    expect(res.status).toBe(419);
    const body = (await res.json()) as { message: string };
    expect(body.message.toLowerCase()).toContain('muat ulang');
  });

  it('POST /login dengan kredensial kosong → 422 dengan errors per field', async () => {
    const res = await app.request(
      '/login',
      { method: 'POST', headers: mutationHeaders({ 'cf-connecting-ip': '198.51.100.1' }), body: JSON.stringify({ username: '', password: '' }) },
      env,
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { message: string; errors: Record<string, string> };
    expect(body.errors.username).toBe('Nama pengguna wajib diisi.');
    expect(body.errors.password).toBe('Kata sandi wajib diisi.');
  });

  it('POST /kiosk/verify-exit tanpa sesi → 401 JSON { ok: false }', async () => {
    const res = await app.request(
      '/kiosk/verify-exit',
      { method: 'POST', headers: mutationHeaders({ 'cf-connecting-ip': '198.51.100.2' }), body: JSON.stringify({ credential: '1234' }) },
      env,
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { ok: boolean; message: string };
    expect(body.ok).toBe(false);
    expect(body.message).toBe('Sesi tidak ditemukan.');
  });

  it('POST /api/attendance/scan tanpa sesi → 401 JSON', async () => {
    const res = await app.request(
      '/api/attendance/scan',
      { method: 'POST', headers: mutationHeaders({ 'cf-connecting-ip': '198.51.100.3' }), body: JSON.stringify({ qr_token: 'STD-abc' }) },
      env,
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('GET /api/tidak-ada → 404 JSON, bukan index.html', async () => {
    const res = await app.request('/api/tidak-ada', { headers: { Accept: 'application/json' } }, env);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('throttle PIN kiosk: 5 percobaan/menit lalu 429', async () => {
    const ip = '203.0.113.88';
    for (let i = 0; i < 5; i++) {
      const res = await app.request(
        '/kiosk/verify-exit',
        { method: 'POST', headers: mutationHeaders({ 'cf-connecting-ip': ip }), body: JSON.stringify({ credential: '1234' }) },
        env,
      );
      expect(res.status).toBe(401);
    }
    const limited = await app.request(
      '/kiosk/verify-exit',
      { method: 'POST', headers: mutationHeaders({ 'cf-connecting-ip': ip }), body: JSON.stringify({ credential: '1234' }) },
      env,
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    const body = (await limited.json()) as { message: string };
    expect(body.message).toContain('Terlalu banyak percobaan PIN');
  });

  it('throttle login: 15 percobaan/menit/IP lalu 429', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 15; i++) {
      const res = await app.request(
        '/login',
        {
          method: 'POST',
          headers: mutationHeaders({ 'cf-connecting-ip': ip }),
          body: JSON.stringify({ username: '', password: '' }),
        },
        env,
      );
      expect(res.status).toBe(422);
    }
    const limited = await app.request(
      '/login',
      {
        method: 'POST',
        headers: mutationHeaders({ 'cf-connecting-ip': ip }),
        body: JSON.stringify({ username: '', password: '' }),
      },
      env,
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    const body = (await limited.json()) as { message: string };
    expect(body.message).toContain('Terlalu banyak percobaan masuk');
  });
});
