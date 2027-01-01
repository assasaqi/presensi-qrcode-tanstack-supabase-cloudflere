import { Hono } from 'hono';
import { generateForDate } from './alpa';
import {
  dailyExportAction,
  entityPhotoAction,
  guruExportAction,
  importTemplateAction,
  monthlyExportAction,
  cardsPdfAction,
  schoolLogoAction,
  teachingScheduleRecapExportAction,
} from './actions/exports';
import {
  generateAbsentAction,
  scanAction,
  storeManualAction,
  todayAttendanceAction,
  updateCorrectionAction,
  updateNotesAction,
  verifyLocationAction,
} from './actions/attendance';
import { changePasswordAction, loginAction, logoutAction, verifyKioskExitAction } from './actions/auth';
import {
  carryOverClassesAction,
  carryOverPicketSchedulesAction,
  carryOverPreviewAction,
  carryOverStudentsAction,
  carryOverTeachingSchedulesAction,
} from './actions/carryOver';
import { importExcelAction } from './actions/import';
import {
  activateAcademicYearAction,
  createTeacherAccountAction,
  deleteSchoolLogoAction,
  destroyCalendarEventAction,
  destroyClassAction,
  destroyHolidayAction,
  destroyRuleAction,
  destroyStudentAction,
  destroySubjectAction,
  destroyTeacherAction,
  destroyUserAction,
  regenerateStudentQrAction,
  regenerateTeacherQrAction,
  resetTeacherPasswordAction,
  revealTeacherPasswordAction,
  storeAcademicYearAction,
  storeCalendarEventAction,
  storeClassAction,
  storeHolidayAction,
  storeRuleAction,
  storeStudentAction,
  storeSubjectAction,
  storeTeacherAction,
  storeUserAction,
  toggleStudentActiveAction,
  toggleTeacherActiveAction,
  toggleUserActiveAction,
  updateCalendarEventAction,
  updateClassAction,
  updateHolidayAction,
  updateSchoolSettingAction,
  updateStudentAction,
  updateSubjectAction,
  updateTeacherAction,
  updateUserAction,
  uploadSchoolLogoAction,
} from './actions/master';
import {
  destroyPicketDayAction,
  destroyPicketScheduleAction,
  storePicketScheduleAction,
  syncPicketDayAction,
  updatePicketScheduleAction,
} from './actions/picket';
import {
  clearSchedulesAction,
  destroyScheduleAction,
  generateSchedulesAction,
  storeScheduleAction,
  updateScheduleAction,
} from './actions/schedules';
import {
  buildCtx,
  ensureCsrfCookie,
  HttpError,
  jsonResponse,
  pageResponse,
  requireUser,
  verifyCsrf,
  withCookies,
  type Ctx,
  type RequireUserOptions,
} from './context';
import { getDb } from './db';
import type { AppContext, HonoEnv } from './hono-env';
import { baseProps } from './pages/shared';
import { acknowledgeReleaseCookie, buildReleasePayload } from './release';
import { renderPath, resolvePageForPath } from './render';
import { nowInTz } from './time';
import type { Env, Role } from './types';
import { readBody, text } from './validate';

// =====================================================================
// Rate limit in-memory per isolate (best effort, cukup untuk 1 sekolah)
// =====================================================================

interface RateBucket {
  count: number;
  resetAt: number;
}

const loginBuckets = new Map<string, RateBucket>();
const scanBuckets = new Map<string, RateBucket>();
const kioskExitBuckets = new Map<string, RateBucket>();

/** Endpoint yang tetap boleh diakses saat akun wajib mengganti kata sandi lebih dulu. */
const ALLOWED_WHEN_PASSWORD_CHANGE = new Set<string>([
  '/ganti-password',
  '/account/change-password',
  '/session',
  '/logout',
  '/login',
  '/app-release',
  '/app-release/ack',
  '/school-logo',
  '/up',
]);

function isAllowedDuringForcedPasswordChange(pathname: string): boolean {
  const normalized = pathname.startsWith('/api/') ? pathname.slice(4) || '/' : pathname;
  if (ALLOWED_WHEN_PASSWORD_CHANGE.has(normalized)) return true;
  return normalized.startsWith('/photos/');
}

function pruneBuckets(map: Map<string, RateBucket>, now: number): void {
  if (map.size < 2000) return;
  for (const [key, bucket] of map) {
    if (bucket.resetAt <= now) map.delete(key);
  }
}

function hitRateLimit(map: Map<string, RateBucket>, key: string, max: number, windowMs: number): number | null {
  const now = Date.now();
  pruneBuckets(map, now);
  let bucket = map.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    map.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > max) {
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }
  return null;
}

function clientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local'
  );
}

// =====================================================================
// Ctx per request
// =====================================================================

const ctxCache = new WeakMap<Request, Promise<Ctx>>();

function ctxFor(c: AppContext): Promise<Ctx> {
  const raw = c.req.raw;
  let pending = ctxCache.get(raw);
  if (!pending) {
    pending = buildCtx(raw, c.env);
    ctxCache.set(raw, pending);
  }
  return pending;
}

const DYNAMIC_GET_PATHS = new Set<string>([
  '/up',
  '/school-logo',
  '/guru/export',
  '/reports/export',
  '/reports/monthly/export',
  '/cards/export-pdf',
]);

function isWorkerGetPath(pathname: string): boolean {
  if (pathname === '/api' || pathname.startsWith('/api/')) return true;
  if (pathname.startsWith('/import-template/')) return true;
  if (pathname.startsWith('/photos/')) return true;
  if (DYNAMIC_GET_PATHS.has(pathname)) return true;
  return false;
}

const app = new Hono<HonoEnv>();

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
    "frame-src 'self' https://challenges.cloudflare.com; " +
    "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; " +
    "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
    "img-src 'self' data: blob: https:; " +
    "media-src 'self' blob:; connect-src 'self' https://cloudflareinsights.com; " +
    "worker-src 'self' blob:; object-src 'none'",
};

app.use('*', async (c, next) => {
  await next();
  const headers = new Headers(c.res.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

app.use('*', async (c, next) => {
  const method = c.req.method.toUpperCase();
  let pathname = c.req.path;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '') || '/';
  }

  const isRead = method === 'GET' || method === 'HEAD';

  // Static assets & SPA routes (TanStack Router) dilayani langsung dari ASSETS tanpa menyentuh DB.
  if (isRead && !isWorkerGetPath(pathname) && c.req.header('x-inertia') !== 'true') {
    return c.env.ASSETS.fetch(c.req.raw);
  }

  if (isRead && pathname !== c.req.path) {
    const search = new URL(c.req.url).search;
    return new Response(null, {
      status: 307,
      headers: { Location: pathname + search, 'Cache-Control': 'no-store' },
    });
  }

  const ctx = await ctxFor(c);
  c.set('ctx', ctx);

  // Akun dengan kredensial awal wajib mengganti kata sandi sebelum mengakses fitur lain.
  if (ctx.user?.must_change_password && !isAllowedDuringForcedPasswordChange(pathname)) {
    throw new HttpError(403, 'Anda harus mengganti kata sandi terlebih dahulu sebelum melanjutkan.');
  }

  if (!isRead && method !== 'OPTIONS') {
    verifyCsrf(ctx);

    if ((pathname === '/login' || pathname === '/api/login') && method === 'POST') {
      const wait = hitRateLimit(loginBuckets, clientIp(ctx.req), 15, 60_000);
      if (wait !== null) {
        throw new HttpError(429, `Terlalu banyak percobaan masuk. Coba lagi dalam ${wait} detik.`);
      }
    }

    if (pathname === '/api/attendance/scan' && method === 'POST') {
      const key = ctx.user ? `user:${ctx.user.id}` : `ip:${clientIp(ctx.req)}`;
      const wait = hitRateLimit(scanBuckets, key, 60, 60_000);
      if (wait !== null) {
        throw new HttpError(429, `Terlalu banyak pemindaian QR. Coba lagi dalam ${wait} detik.`);
      }
    }

    if (pathname === '/api/location/verify' && method === 'POST') {
      const key = ctx.user ? `loc:${ctx.user.id}` : `loc:${clientIp(ctx.req)}`;
      const wait = hitRateLimit(scanBuckets, key, 30, 60_000);
      if (wait !== null) {
        throw new HttpError(429, `Terlalu banyak permintaan verifikasi lokasi. Coba lagi dalam ${wait} detik.`);
      }
    }

    if (pathname === '/kiosk/verify-exit' && method === 'POST') {
      const key = ctx.user ? `user:${ctx.user.id}` : `ip:${clientIp(ctx.req)}`;
      const wait = hitRateLimit(kioskExitBuckets, key, 5, 60_000);
      if (wait !== null) {
        throw new HttpError(429, `Terlalu banyak percobaan PIN. Coba lagi dalam ${wait} detik.`);
      }
    }
  }

  await next();
});

// ---------------------------------------------------------------------
// Helper route
// ---------------------------------------------------------------------

function idParam(c: AppContext, name: string, notFoundMessage = 'Data tidak ditemukan.'): number {
  const raw = c.req.param(name) ?? '';
  if (!/^\d+$/.test(raw)) throw new HttpError(404, notFoundMessage);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(404, notFoundMessage);
  return n;
}

async function guard(
  ctx: Ctx,
  roles?: Role[],
  allowWakaOrOpts: boolean | RequireUserOptions = false,
): Promise<void> {
  await requireUser(ctx, roles, allowWakaOrOpts);
}

async function handlePage(c: AppContext): Promise<Response> {
  const ctx = c.get('ctx');
  if (!ctx.wantsInertia) {
    return c.env.ASSETS.fetch(ctx.req);
  }
  const target = ctx.url.pathname + ctx.url.search;
  const page = await renderPath(ctx, target);
  return pageResponse(ctx, page);
}

function notFoundJson(c: AppContext): Response {
  let ctx: Ctx | undefined;
  try {
    ctx = c.get('ctx');
  } catch {
    ctx = undefined;
  }
  const res = new Response(JSON.stringify({ message: 'Endpoint tidak ditemukan.' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  return ctx ? withCookies(ctx, res) : res;
}

type ImportType = 'teachers' | 'students';

function importTypeParam(c: AppContext): ImportType {
  const t = c.req.param('type');
  if (t !== 'teachers' && t !== 'students') throw new HttpError(404, 'Jenis impor tidak ditemukan.');
  return t;
}

// =====================================================================
// Publik, Health & Session SPA
// =====================================================================

app.get('/up', async (c) => {
  const ctx = c.get('ctx');
  try {
    const { data, error } = await ctx.db.from('school_settings').select('id').order('id').limit(1).maybeSingle();
    if (error) {
      return withCookies(
        ctx,
        new Response(
          JSON.stringify({
            status: 'error',
            db: 'error',
            reason: error.message || 'Database error',
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          },
        ),
      );
    }
    if (!data) {
      return withCookies(
        ctx,
        new Response(
          JSON.stringify({
            status: 'error',
            db: 'empty',
            reason: 'Tabel school_settings kosong atau akses ditolak RLS (pastikan pakai Secret/service_role key).',
          }),
          {
            status: 500,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          },
        ),
      );
    }
    return withCookies(
      ctx,
      new Response(JSON.stringify({ status: 'ok', db: 'connected', time: new Date().toISOString() }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown DB error';
    return withCookies(
      ctx,
      new Response(JSON.stringify({ status: 'error', db: 'exception', reason: msg }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      }),
    );
  }
});

app.get('/school-logo', (c) => schoolLogoAction(c.get('ctx')));
app.get('/photos/:target/:id', (c) =>
  entityPhotoAction(c.get('ctx'), c.req.param('target'), idParam(c, 'id', 'Data tidak ditemukan.')),
);

app.get('/api/session', async (c) => {
  const ctx = c.get('ctx');
  ensureCsrfCookie(ctx);
  const props = await baseProps(ctx);
  return jsonResponse(ctx, props, 200);
});

app.get('/api/app-release', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx);
  return jsonResponse(ctx, buildReleasePayload(ctx.req, ctx.user), 200);
});

app.post('/api/app-release/ack', async (c) => {
  const ctx = c.get('ctx');
  const user = await requireUser(ctx);
  const { data } = await readBody(ctx);
  const version = text(data, 'version') || buildReleasePayload(ctx.req, user).version;
  ctx.cookies.push(acknowledgeReleaseCookie(ctx.req, user, version, ctx.secure));
  return jsonResponse(ctx, { ok: true, seenVersion: version }, 200);
});

// JSON Page Loaders untuk TanStack Router + TanStack Query
app.get('/api/pages/*', async (c) => {
  const ctx = c.get('ctx');
  ensureCsrfCookie(ctx);
  const subPath = '/' + (c.req.path.slice('/api/pages/'.length) || '');
  const target = subPath + ctx.url.search;
  const page = await resolvePageForPath(ctx, target, { strictAuth: true });
  return jsonResponse(ctx, page.props, 200);
});

app.post('/login', (c) => loginAction(c.get('ctx')));
app.post('/api/login', (c) => loginAction(c.get('ctx')));

app.post('/logout', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx);
  return logoutAction(ctx);
});
app.post('/api/logout', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx);
  return logoutAction(ctx);
});

app.post('/kiosk/verify-exit', (c) => verifyKioskExitAction(c.get('ctx')));
app.post('/account/change-password', (c) => changePasswordAction(c.get('ctx')));

app.get('/api/attendance/today', (c) => todayAttendanceAction(c.get('ctx')));
app.get('/api/teachers/:id/password', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return revealTeacherPasswordAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});
app.get('/api/carry-over/preview', (c) => carryOverPreviewAction(c.get('ctx')));
app.post('/api/attendance/scan', (c) => scanAction(c.get('ctx')));
app.post('/api/location/verify', (c) => verifyLocationAction(c.get('ctx')));
app.all('/api/*', (c) => {
  const method = c.req.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    const nextUrl = new URL(c.req.url);
    const stripped = nextUrl.pathname.slice('/api'.length) || '/';
    if (stripped !== nextUrl.pathname) {
      nextUrl.pathname = stripped;
      return app.fetch(new Request(nextUrl.toString(), c.req.raw), c.env);
    }
  }
  return notFoundJson(c);
});

// =====================================================================
// Ekspor & Fallback Inertia Legacy (SPA dilayani dari ASSETS)
// =====================================================================

app.get('/guru/export', (c) => guruExportAction(c.get('ctx')));
app.get('/reports/export', (c) => dailyExportAction(c.get('ctx')));
app.get('/reports/monthly/export', (c) => monthlyExportAction(c.get('ctx')));
app.get('/teaching-schedules/recap/export', (c) => teachingScheduleRecapExportAction(c.get('ctx')));
app.get('/cards/export-pdf', (c) => cardsPdfAction(c.get('ctx')));
app.get('/import-template/:type', (c) => importTemplateAction(c.get('ctx'), importTypeParam(c)));

app.get('/login', (c) => handlePage(c));
app.get('/dashboard', (c) => handlePage(c));
app.get('/guru', (c) => handlePage(c));
app.get('/guru/schedule', (c) => handlePage(c));
app.get('/kartu-qr-saya', (c) => handlePage(c));
app.get('/kiosk', (c) => handlePage(c));
app.get('/reports/daily', (c) => handlePage(c));
app.get('/reports/logs', (c) => handlePage(c));
app.get('/reports/monthly', (c) => handlePage(c));
app.get('/cards', (c) => handlePage(c));
app.get('/students', (c) => handlePage(c));
app.get('/teachers', (c) => handlePage(c));
app.get('/classes', (c) => handlePage(c));
app.get('/subjects', (c) => handlePage(c));
app.get('/calendar', (c) => handlePage(c));
app.get('/holidays', (c) => handlePage(c));
app.get('/picket-schedules', (c) => handlePage(c));
app.get('/teaching-schedules', (c) => handlePage(c));
app.get('/teaching-schedules/recap', (c) => handlePage(c));
app.get('/settings/school', (c) => handlePage(c));
app.get('/settings/operational', (c) => handlePage(c));
app.get('/settings/subjects', (c) => handlePage(c));
app.get('/settings/users', (c) => handlePage(c));
app.get('/settings/security', (c) => handlePage(c));
app.get('/academic-years', (c) => handlePage(c));
app.get('/attendance-rules', (c) => handlePage(c));

// =====================================================================
// Absensi
// =====================================================================

app.post('/attendances/manual', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin', 'piket', 'wali_kelas'], { allowStudentPicket: true });
  return storeManualAction(ctx);
});

app.post('/attendances/generate-absent', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return generateAbsentAction(ctx);
});

app.put('/attendances/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin', 'piket'], { allowStudentPicket: true });
  return updateCorrectionAction(ctx, idParam(c, 'id', 'Catatan kehadiran tidak ditemukan.'));
});

app.patch('/attendances/:id/notes', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin', 'piket'], { allowStudentPicket: true });
  return updateNotesAction(ctx, idParam(c, 'id', 'Catatan kehadiran tidak ditemukan.'));
});

// =====================================================================
// Data Master — Siswa
// =====================================================================

app.post('/students', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeStudentAction(ctx);
});

app.put('/students/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return updateStudentAction(ctx, idParam(c, 'id', 'Siswa tidak ditemukan.'));
});

app.post('/students/:id/toggle-active', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return toggleStudentActiveAction(ctx, idParam(c, 'id', 'Siswa tidak ditemukan.'));
});

app.post('/students/:id/regenerate-qr', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return regenerateStudentQrAction(ctx, idParam(c, 'id', 'Siswa tidak ditemukan.'));
});

app.delete('/students/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroyStudentAction(ctx, idParam(c, 'id', 'Siswa tidak ditemukan.'));
});

// =====================================================================
// Data Master — Guru
// =====================================================================

app.post('/teachers', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeTeacherAction(ctx);
});

app.put('/teachers/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return updateTeacherAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

app.post('/teachers/:id/account', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return createTeacherAccountAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

app.post('/teachers/:id/reset-password', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return resetTeacherPasswordAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

app.post('/teachers/:id/toggle-active', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return toggleTeacherActiveAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

app.post('/teachers/:id/regenerate-qr', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return regenerateTeacherQrAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

app.delete('/teachers/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroyTeacherAction(ctx, idParam(c, 'id', 'Guru tidak ditemukan.'));
});

// =====================================================================
// Data Master — Kelas
// =====================================================================

app.post('/classes', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeClassAction(ctx);
});

app.post('/classes/carry-over', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return carryOverClassesAction(ctx);
});

app.post('/students/carry-over', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return carryOverStudentsAction(ctx);
});

app.put('/classes/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return updateClassAction(ctx, idParam(c, 'id', 'Kelas tidak ditemukan.'));
});

app.delete('/classes/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroyClassAction(ctx, idParam(c, 'id', 'Kelas tidak ditemukan.'));
});

// =====================================================================
// Jadwal mengajar & Jadwal piket
// =====================================================================

app.post('/teaching-schedules', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return storeScheduleAction(ctx);
});

app.post('/teaching-schedules/generate', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return generateSchedulesAction(ctx);
});

app.post('/teaching-schedules/clear', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return clearSchedulesAction(ctx);
});

app.post('/teaching-schedules/carry-over', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return carryOverTeachingSchedulesAction(ctx);
});

app.put('/teaching-schedules/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return updateScheduleAction(ctx, idParam(c, 'id', 'Jadwal mengajar tidak ditemukan.'));
});

app.delete('/teaching-schedules/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return destroyScheduleAction(ctx, idParam(c, 'id', 'Jadwal mengajar tidak ditemukan.'));
});

app.post('/picket-schedules', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return storePicketScheduleAction(ctx);
});

app.post('/picket-schedules/carry-over', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return carryOverPicketSchedulesAction(ctx);
});

app.put('/picket-schedules/day/:day', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return syncPicketDayAction(ctx, idParam(c, 'day', 'Hari jadwal piket tidak ditemukan.'));
});

app.delete('/picket-schedules/day/:day', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return destroyPicketDayAction(ctx, idParam(c, 'day', 'Hari jadwal piket tidak ditemukan.'));
});

app.put('/picket-schedules/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return updatePicketScheduleAction(ctx, idParam(c, 'id', 'Jadwal piket tidak ditemukan.'));
});

app.delete('/picket-schedules/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return destroyPicketScheduleAction(ctx, idParam(c, 'id', 'Jadwal piket tidak ditemukan.'));
});

// =====================================================================
// Impor Excel/CSV
// =====================================================================

app.post('/import-excel/:type', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return importExcelAction(ctx, importTypeParam(c));
});

// =====================================================================
// Pengaturan, Pengguna, Tahun Ajaran, Aturan Jam, Hari Libur & Kalender
// =====================================================================

app.put('/settings/school', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return updateSchoolSettingAction(ctx);
});

app.post('/settings/school/logo', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return uploadSchoolLogoAction(ctx);
});

app.delete('/settings/school/logo', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return deleteSchoolLogoAction(ctx);
});

app.post('/users', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeUserAction(ctx);
});

app.put('/users/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return updateUserAction(ctx, idParam(c, 'id', 'Akun tidak ditemukan.'));
});

app.post('/users/:id/toggle-active', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return toggleUserActiveAction(ctx, idParam(c, 'id', 'Akun tidak ditemukan.'));
});

app.delete('/users/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroyUserAction(ctx, idParam(c, 'id', 'Akun tidak ditemukan.'));
});

app.post('/academic-years', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeAcademicYearAction(ctx);
});

app.post('/academic-years/:id/activate', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return activateAcademicYearAction(ctx, idParam(c, 'id', 'Tahun ajaran tidak ditemukan.'));
});

app.post('/attendance-rules', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeRuleAction(ctx);
});

app.delete('/attendance-rules/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroyRuleAction(ctx, idParam(c, 'id', 'Aturan jam tidak ditemukan.'));
});

app.post('/holidays', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return storeHolidayAction(ctx);
});

app.put('/holidays/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return updateHolidayAction(ctx, idParam(c, 'id', 'Hari libur tidak ditemukan.'));
});

app.delete('/holidays/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return destroyHolidayAction(ctx, idParam(c, 'id', 'Hari libur tidak ditemukan.'));
});

app.post('/calendar-events', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return storeCalendarEventAction(ctx);
});

app.put('/calendar-events/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return updateCalendarEventAction(ctx, idParam(c, 'id', 'Agenda kalender tidak ditemukan.'));
});

app.delete('/calendar-events/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin'], true);
  return destroyCalendarEventAction(ctx, idParam(c, 'id', 'Agenda kalender tidak ditemukan.'));
});

app.post('/subjects', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return storeSubjectAction(ctx);
});

app.put('/subjects/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return updateSubjectAction(ctx, idParam(c, 'id', 'Mata pelajaran tidak ditemukan.'));
});

app.delete('/subjects/:id', async (c) => {
  const ctx = c.get('ctx');
  await guard(ctx, ['admin']);
  return destroySubjectAction(ctx, idParam(c, 'id', 'Mata pelajaran tidak ditemukan.'));
});

// =====================================================================
// Not found & error handler
// =====================================================================

app.notFound(async (c) => {
  const method = c.req.method.toUpperCase();
  let ctx: Ctx | undefined;
  try {
    ctx = c.get('ctx');
  } catch {
    ctx = undefined;
  }
  if (ctx && (method === 'GET' || method === 'HEAD') && ctx.wantsInertia && !ctx.url.pathname.startsWith('/api/')) {
    const page = await renderPath(ctx, ctx.url.pathname + ctx.url.search);
    return pageResponse(ctx, page);
  }
  return notFoundJson(c);
});

app.onError((err, c) => {
  let ctx: Ctx | undefined;
  try {
    ctx = c.get('ctx');
  } catch {
    ctx = undefined;
  }

  if (err instanceof HttpError) {
    const status = err.status;
    const errors = err.errors ?? (status === 422 ? { error: err.message } : undefined);
    const body: Record<string, unknown> = { message: err.message };
    if (errors) body.errors = errors;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    };
    if (status === 429) headers['Retry-After'] = '60';
    const res = new Response(JSON.stringify(body), { status, headers });
    return ctx ? withCookies(ctx, res) : res;
  }

  console.error('Unhandled worker error:', err);
  const res = new Response(
    JSON.stringify({ message: 'Terjadi kesalahan pada server. Silakan coba beberapa saat lagi.' }),
    {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    },
  );
  return ctx ? withCookies(ctx, res) : res;
});

// =====================================================================
// Scheduled (cron tiap jam): generate Alpa saat pukul 17:00 waktu sekolah
// =====================================================================

async function runScheduled(env: Env): Promise<void> {
  try {
    const db = getDb(env);
    const { data, error } = await db.from('school_settings').select('timezone').order('id').limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    const tz = (data as { timezone?: string | null } | null)?.timezone || 'Asia/Jakarta';
    const local = nowInTz(tz);
    if (local.hour !== 17) return;
    await generateForDate(env, local.date, null);
  } catch (err) {
    console.error('Scheduled generate Alpa gagal:', err);
  }
}

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(runScheduled(env));
  },
} satisfies ExportedHandler<Env>;

export { app };
