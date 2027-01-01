import { generateShortQrToken, randomToken, sha256Hex } from './crypto';
import { getDb, unwrap, type Db } from './db';
import { resolveEntityPhotoUrl } from './serialize';
import { nowInTz } from './time';
import type { AuthUser, Env, PageResult, Role, SchoolSettingRow, UserRow } from './types';

export const SESSION_COOKIE = 'pqs_session';
export const CSRF_COOKIE = 'XSRF-TOKEN';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
export const WAKA_KURIKULUM_TASK = 'Waka Kurikulum';
export const STUDENT_PICKET_TASK = 'Piket kehadiran siswa';

export interface Ctx {
  env: Env;
  db: Db;
  req: Request;
  url: URL;
  user: AuthUser | null;
  csrf: string;
  csrfIsNew: boolean;
  secure: boolean;
  wantsInertia: boolean;
  wantsJson: boolean;
  cookies: string[];
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors?: Record<string, string>,
  ) {
    super(message);
  }
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return trimmed.slice(prefix.length);
      }
    }
  }
  return null;
}

function cookieString(
  name: string,
  value: string,
  opts: { httpOnly?: boolean; maxAge?: number; secure: boolean; sameSite?: string },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `SameSite=${opts.sameSite ?? 'Lax'}`];
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  return parts.join('; ');
}

export function sessionCookie(token: string, secure: boolean, maxAge = SESSION_TTL_SECONDS): string {
  return cookieString(SESSION_COOKIE, token, { httpOnly: true, secure, maxAge });
}

export function clearSessionCookie(secure: boolean): string {
  return cookieString(SESSION_COOKIE, '', { httpOnly: true, secure, maxAge: 0 });
}

export function csrfCookie(value: string, secure: boolean): string {
  return cookieString(CSRF_COOKIE, value, { httpOnly: false, secure, maxAge: 12 * 60 * 60 });
}

export function homePathForRole(role: Role): string {
  if (role === 'guru') return '/guru';
  if (role === 'kepala_madrasah') return '/reports/daily';
  return '/dashboard';
}

export function parseAdditionalTasks(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = raw.split(',').map((s) => s.trim());
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

export function hasWakaTask(tasks: string[]): boolean {
  const target = WAKA_KURIKULUM_TASK.toLowerCase();
  return tasks.some((t) => t.toLowerCase() === target);
}

export async function activeAcademicYearId(db: Db): Promise<number | null> {
  const active = await db
    .from('academic_years')
    .select('id')
    .eq('is_active', true)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (active.data?.id) return Number(active.data.id);
  const latest = await db.from('academic_years').select('id').order('id', { ascending: false }).limit(1).maybeSingle();
  return latest.data?.id ? Number(latest.data.id) : null;
}

export async function activeAcademicYearRow(db: Db) {
  const active = await db
    .from('academic_years')
    .select('*')
    .eq('is_active', true)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (active.data) return active.data;
  const latest = await db.from('academic_years').select('*').order('id', { ascending: false }).limit(1).maybeSingle();
  return latest.data ?? null;
}

export async function homeroomClassIds(db: Db, teacherId: number | null): Promise<number[]> {
  if (!teacherId) return [];
  const yearId = await activeAcademicYearId(db);
  if (!yearId) return [];
  const { data } = await db
    .from('classes')
    .select('id')
    .eq('homeroom_teacher_id', teacherId)
    .eq('academic_year_id', yearId)
    .order('id');
  return (data ?? []).map((r: { id: number }) => Number(r.id));
}

export function hasStudentPicketTask(kegiatan: unknown): boolean {
  let items: unknown[] = [];
  if (Array.isArray(kegiatan)) {
    items = kegiatan;
  } else if (typeof kegiatan === 'string') {
    const trimmed = kegiatan.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        items = Array.isArray(parsed) ? parsed : [trimmed];
      } catch {
        items = trimmed.split(',');
      }
    } else {
      items = trimmed.split(',');
    }
  }
  const target = STUDENT_PICKET_TASK.toLowerCase();
  return items.some((entry) => typeof entry === 'string' && entry.trim().toLowerCase() === target);
}

export async function hasStudentPicketScheduleToday(
  db: Db,
  teacherId: number | null,
  timezoneHint?: string | null,
): Promise<boolean> {
  if (!teacherId) return false;
  let tz = timezoneHint?.trim() || '';
  if (!tz) {
    const { data: settingRow } = await db
      .from('school_settings')
      .select('timezone')
      .order('id')
      .limit(1)
      .maybeSingle();
    tz = ((settingRow as { timezone?: string | null } | null)?.timezone ?? '').trim() || 'Asia/Jakarta';
  }
  const todayIsoDay = nowInTz(tz).isoDay;
  const activeYear = await activeAcademicYearRow(db);
  let q = db
    .from('teacher_picket_schedules')
    .select('kegiatan')
    .eq('teacher_id', teacherId)
    .eq('day_of_week', todayIsoDay);
  if (activeYear) q = q.eq('academic_year_id', activeYear.id);
  const { data } = await q;
  return ((data ?? []) as { kegiatan?: unknown }[]).some((row) => hasStudentPicketTask(row.kegiatan));
}

export async function loadTeacherAccess(
  db: Db,
  role: Role,
  teacherId: number | null,
  timezoneHint?: string | null,
): Promise<{ additionalTasks: string[]; isStudentPicketToday: boolean; photoUrl: string | null }> {
  if (!teacherId) return { additionalTasks: [], isStudentPicketToday: false, photoUrl: null };
  const { data } = await db
    .from('teachers')
    .select('additional_tasks, photo_path, is_active')
    .eq('id', teacherId)
    .maybeSingle();
  const row = data as { additional_tasks?: unknown; photo_path?: string | null; is_active?: boolean } | null;
  const photoUrl = row?.photo_path ? resolveEntityPhotoUrl('teachers', teacherId, row.photo_path) : null;
  if (!row || !row.is_active) return { additionalTasks: [], isStudentPicketToday: false, photoUrl };

  const additionalTasks = parseAdditionalTasks(row.additional_tasks);
  const canCheckPicket = role === 'guru' || role === 'wali_kelas';
  const isStudentPicketToday = canCheckPicket
    ? await hasStudentPicketScheduleToday(db, teacherId, timezoneHint)
    : false;
  return { additionalTasks, isStudentPicketToday, photoUrl };
}

async function resolveUser(ctx: Ctx): Promise<AuthUser | null> {
  const token = getCookie(ctx.req, SESSION_COOKIE);
  if (!token) return null;
  const id = await sha256Hex(token);
  const { data, error } = await ctx.db
    .from('sessions')
    .select('id, expires_at, users(id, name, username, role, teacher_id, photo_path, kiosk_pin_hash, is_active, must_change_password)')
    .eq('id', id)
    .maybeSingle();
  if (error || !data) return null;
  const expires = new Date(data.expires_at as string).getTime();
  const now = Date.now();
  if (!Number.isFinite(expires) || expires <= now) {
    await ctx.db.from('sessions').delete().eq('id', id);
    return null;
  }
  const row = Array.isArray(data.users) ? data.users[0] : data.users;
  if (!row || !row.is_active) return null;

  // Perpanjang sesi (sliding) bila sisa masa berlaku kurang dari separuh.
  if (expires - now < (SESSION_TTL_SECONDS * 1000) / 2) {
    const newExpiry = new Date(now + SESSION_TTL_SECONDS * 1000).toISOString();
    await ctx.db.from('sessions').update({ expires_at: newExpiry }).eq('id', id);
    ctx.cookies.push(sessionCookie(token, ctx.secure));
  }

  const userRow = row as Pick<
    UserRow,
    | 'id'
    | 'name'
    | 'username'
    | 'role'
    | 'teacher_id'
    | 'photo_path'
    | 'kiosk_pin_hash'
    | 'is_active'
    | 'must_change_password'
  >;
  const teacherId = userRow.teacher_id ? Number(userRow.teacher_id) : null;
  const [homerooms, teacherAccess] = await Promise.all([
    userRow.role === 'wali_kelas' ? homeroomClassIds(ctx.db, teacherId) : Promise.resolve([]),
    loadTeacherAccess(ctx.db, userRow.role, teacherId),
  ]);
  const userPhotoUrl = resolveEntityPhotoUrl('users', userRow.id, userRow.photo_path ?? null);

  return {
    id: Number(userRow.id),
    name: userRow.name,
    username: userRow.username,
    role: userRow.role,
    teacher_id: teacherId,
    photoUrl: userPhotoUrl ?? teacherAccess.photoUrl,
    kiosk_pin_hash: userRow.kiosk_pin_hash,
    is_active: Boolean(userRow.is_active),
    homeroomClassIds: homerooms,
    additionalTasks: teacherAccess.additionalTasks,
    isWakaKurikulum: hasWakaTask(teacherAccess.additionalTasks),
    isStudentPicketToday: teacherAccess.isStudentPicketToday,
    must_change_password: Boolean(userRow.must_change_password),
  };
}

export async function buildCtx(req: Request, env: Env): Promise<Ctx> {
  const url = new URL(req.url);
  const existing = getCookie(req, CSRF_COOKIE);
  const validExisting = existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing) ? existing : null;
  const csrf = validExisting ?? randomToken(24);
  const accept = req.headers.get('accept') ?? '';
  const xrw = req.headers.get('x-requested-with') ?? '';
  const wantsInertia = req.headers.get('x-inertia') === 'true';
  const wantsJson =
    !wantsInertia &&
    (url.pathname.startsWith('/api/') ||
      accept.includes('application/json') ||
      xrw === 'XMLHttpRequest' ||
      xrw === 'fetch');

  const ctx: Ctx = {
    env,
    db: getDb(env),
    req,
    url,
    user: null,
    csrf,
    csrfIsNew: validExisting === null,
    secure: url.protocol === 'https:',
    wantsInertia,
    wantsJson,
    cookies: [],
  };
  ctx.user = await resolveUser(ctx);
  return ctx;
}

/** Pastikan cookie XSRF-TOKEN ikut dikirim pada respons. */
export function ensureCsrfCookie(ctx: Ctx): void {
  if (ctx.csrfIsNew) {
    ctx.cookies.push(csrfCookie(ctx.csrf, ctx.secure));
  }
}

export function withCookies(ctx: Ctx, res: Response): Response {
  if (ctx.cookies.length === 0) return res;
  const headers = new Headers(res.headers);
  for (const cookie of ctx.cookies) headers.append('Set-Cookie', cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function jsonResponse(ctx: Ctx, data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  return withCookies(ctx, new Response(JSON.stringify(data), { status, headers }));
}

export interface FlashMessages {
  success?: string | null;
  warning?: string | null;
  error?: string | null;
}

export interface PageExtras {
  flash?: FlashMessages | null;
  errors?: Record<string, string> | null;
}

/** Kirim halaman Inertia + cookie XSRF (bila baru) dan flash/errors. */
export function pageResponse(ctx: Ctx, page: PageResult, extras: PageExtras = {}): Response {
  ensureCsrfCookie(ctx);
  const existingFlash = (page.props.flash ?? {}) as FlashMessages;
  const flash = extras.flash ?? {};
  page.props.flash = {
    success: flash.success ?? existingFlash.success ?? null,
    warning: flash.warning ?? existingFlash.warning ?? null,
    error: flash.error ?? existingFlash.error ?? null,
  };
  if (extras.errors) page.props.errors = extras.errors;
  if (!page.props.errors) page.props.errors = {};
  return jsonResponse(ctx, page, 200, { Vary: 'X-Inertia' });
}

export function redirectResponse(ctx: Ctx, location: string, status = 303): Response {
  ensureCsrfCookie(ctx);
  return withCookies(
    ctx,
    new Response(null, {
      status,
      headers: { Location: location, 'Cache-Control': 'no-store' },
    }),
  );
}

/**
 * Verifikasi proteksi CSRF (double-submit cookie) untuk request non-GET.
 * Header X-XSRF-TOKEN harus sama dengan cookie XSRF-TOKEN.
 */
export function verifyCsrf(ctx: Ctx): void {
  const method = ctx.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const cookie = getCookie(ctx.req, CSRF_COOKIE);
  const header = ctx.req.headers.get('x-xsrf-token');
  if (!cookie || !header || cookie !== header) {
    throw new HttpError(419, 'Sesi keamanan kedaluwarsa. Muat ulang halaman lalu coba kembali.');
  }
}

export interface RequireUserOptions {
  allowWaka?: boolean;
  allowStudentPicket?: boolean;
}

export async function requireUser(
  ctx: Ctx,
  roles?: Role[],
  allowWakaOrOpts: boolean | RequireUserOptions = false,
): Promise<AuthUser> {
  if (!ctx.user || !ctx.user.is_active) {
    throw new HttpError(401, 'Tidak terautentikasi atau akun nonaktif.');
  }
  const opts =
    typeof allowWakaOrOpts === 'boolean' ? { allowWaka: allowWakaOrOpts } : allowWakaOrOpts;
  if (roles && roles.length > 0) {
    const allowedByRole = roles.includes(ctx.user.role);
    const allowedByWaka = Boolean(opts.allowWaka) && ctx.user.isWakaKurikulum;
    const allowedByStudentPicket = Boolean(opts.allowStudentPicket) && ctx.user.isStudentPicketToday;
    if (!allowedByRole && !allowedByWaka && !allowedByStudentPicket) {
      throw new HttpError(403, 'Akses ditolak untuk peran Anda.');
    }
  }
  return ctx.user;
}

export async function getSetting(ctx: Ctx): Promise<SchoolSettingRow> {
  const { data, error } = await ctx.db.from('school_settings').select('*').order('id').limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new HttpError(500, 'Pengaturan madrasah belum tersedia. Jalankan seeder terlebih dahulu.');
  return data as SchoolSettingRow;
}

export async function createSession(ctx: Ctx, userId: number): Promise<void> {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const now = Date.now();
  const { error } = await ctx.db.from('sessions').insert({
    id,
    user_id: userId,
    ip_address: ctx.req.headers.get('cf-connecting-ip')?.slice(0, 45) ?? null,
    user_agent: ctx.req.headers.get('user-agent')?.slice(0, 500) ?? null,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  if (error) throw new Error(error.message);
  await ctx.db.from('sessions').delete().lt('expires_at', new Date(now).toISOString());
  ctx.cookies.push(sessionCookie(token, ctx.secure));
}

export async function destroySession(ctx: Ctx): Promise<void> {
  const token = getCookie(ctx.req, SESSION_COOKIE);
  if (token) {
    const id = await sha256Hex(token);
    await ctx.db.from('sessions').delete().eq('id', id);
  }
  ctx.cookies.push(clearSessionCookie(ctx.secure));
}

/** Ambil target "redirect back" dari header X-Current-Url (path + query lokal). */
export function currentPageUrl(ctx: Ctx, fallback = '/dashboard'): string {
  const raw = ctx.req.headers.get('x-current-url');
  if (!raw) return fallback;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//')) return fallback;
  return decoded;
}

export function unwrapMaybe<T>(result: { data: T | null; error: { message: string } | null }): T | null {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function generateUniqueQrToken(
  ctx: Ctx,
  table: 'teachers' | 'students',
  prefix: 'TCH' | 'STD',
  taken?: Set<string>,
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateShortQrToken(prefix);
    if (taken?.has(candidate)) continue;
    const { data, error } = await ctx.db
      .from(table)
      .select('id')
      .eq('qr_token', candidate)
      .limit(1);
    if (error) throw new Error(error.message);
    if ((data ?? []).length === 0) {
      taken?.add(candidate);
      return candidate;
    }
  }
  throw new Error('Gagal membuat token QR unik. Silakan coba lagi.');
}

export { unwrap };
