import {
  createSession,
  destroySession,
  ensureCsrfCookie,
  getSetting,
  hasWakaTask,
  homePathForRole,
  homeroomClassIds,
  jsonResponse,
  loadTeacherAccess,
  pageResponse,
  redirectResponse,
  type Ctx,
} from '../context';
import { hashSecret, verifySecret } from '../crypto';
import { renderPath } from '../render';
import { resolveEntityPhotoUrl } from '../serialize';
import type { UserRow } from '../types';
import { failure, rawText, readBody, text } from '../validate';

async function verifyTurnstileToken(
  secret: string,
  token: string,
  remoteIp: string | null,
  expectedHostname: string,
): Promise<boolean> {
  if (token.length === 0 || token.length > 2048) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (remoteIp) form.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: form.toString(),
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };
    if (payload.success !== true) return false;
    if (payload.action && payload.action !== 'login') return false;
    if (payload.hostname && expectedHostname && payload.hostname !== expectedHostname) return false;
    return true;
  } catch {
    return false;
  }
}

/** POST /login & POST /api/login */
export async function loginAction(ctx: Ctx): Promise<Response> {
  const { data } = await readBody(ctx);
  const username = text(data, 'username');
  const password = rawText(data, 'password');
  const turnstileToken = text(data, 'recaptcha_token') || text(data, 'cf-turnstile-response');

  const setting = await getSetting(ctx).catch(() => null);
  const turnstileActive = Boolean(
    setting?.recaptcha_enabled &&
      (setting.recaptcha_site_key ?? '').trim() !== '' &&
      (setting.recaptcha_secret_key ?? '').trim() !== '',
  );

  const errors: Record<string, string> = {};
  if (username === '') errors.username = 'Nama pengguna wajib diisi.';
  else if (username.length > 150) errors.username = 'Nama pengguna maksimal 150 karakter.';
  if (password === '') errors.password = 'Kata sandi wajib diisi.';
  if (turnstileActive && turnstileToken === '') {
    errors.recaptcha_token = 'Silakan selesaikan verifikasi Cloudflare Turnstile terlebih dahulu.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  if (turnstileActive && setting?.recaptcha_secret_key) {
    const remoteIp =
      ctx.req.headers.get('cf-connecting-ip') ||
      ctx.req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      null;
    const verified = await verifyTurnstileToken(
      setting.recaptcha_secret_key.trim(),
      turnstileToken,
      remoteIp,
      ctx.url.hostname,
    );
    if (!verified) {
      failure({
        recaptcha_token: 'Verifikasi Cloudflare Turnstile gagal atau kedaluwarsa. Silakan ulangi.',
      });
    }
  }

  const { data: row, error } = await ctx.db.from('users').select('*').eq('username', username).maybeSingle();
  if (error) throw new Error(error.message);
  const user = row as UserRow | null;

  if (!user || !user.is_active || !(await verifySecret(password, user.password_hash))) {
    failure({ username: 'Nama pengguna atau kata sandi salah, atau akun sedang nonaktif.' });
  }

  // Upgrade otomatis hash bcrypt Laravel ke PBKDF2 saat login berhasil pertama kali.
  if (!user.password_hash.startsWith('pbkdf2$')) {
    const upgraded = await hashSecret(password);
    await ctx.db
      .from('users')
      .update({ password_hash: upgraded, updated_at: new Date().toISOString() })
      .eq('id', user.id);
  }

  const teacherId = user.teacher_id ? Number(user.teacher_id) : null;
  await createSession(ctx, Number(user.id));
  const [homerooms, teacherAccess] = await Promise.all([
    user.role === 'wali_kelas' ? homeroomClassIds(ctx.db, teacherId) : Promise.resolve([]),
    loadTeacherAccess(ctx.db, user.role, teacherId, setting?.timezone),
  ]);

  const userPhotoUrl = resolveEntityPhotoUrl('users', user.id, user.photo_path ?? null);

  ctx.user = {
    id: Number(user.id),
    name: user.name,
    username: user.username,
    role: user.role,
    teacher_id: teacherId,
    photoUrl: userPhotoUrl ?? teacherAccess.photoUrl,
    kiosk_pin_hash: user.kiosk_pin_hash,
    is_active: Boolean(user.is_active),
    homeroomClassIds: homerooms,
    additionalTasks: teacherAccess.additionalTasks,
    isWakaKurikulum: hasWakaTask(teacherAccess.additionalTasks),
    isStudentPicketToday: teacherAccess.isStudentPicketToday,
  };

  const target = homePathForRole(user.role);
  if (ctx.wantsInertia) {
    const page = await renderPath(ctx, target);
    return pageResponse(ctx, page);
  }
  if (ctx.wantsJson) {
    ensureCsrfCookie(ctx);
    return jsonResponse(ctx, {
      ok: true,
      redirectTo: target,
      user: {
        id: ctx.user.id,
        name: ctx.user.name,
        username: ctx.user.username,
        role: ctx.user.role,
        teacherId: ctx.user.teacher_id,
        photoUrl: ctx.user.photoUrl ?? null,
        isActive: ctx.user.is_active,
        homeroomClassIds: ctx.user.homeroomClassIds,
        additionalTasks: ctx.user.additionalTasks,
        isWakaKurikulum: ctx.user.isWakaKurikulum,
        isStudentPicketToday: ctx.user.isStudentPicketToday,
      },
    });
  }
  return redirectResponse(ctx, target, 303);
}

/** POST /logout & POST /api/logout */
export async function logoutAction(ctx: Ctx): Promise<Response> {
  await destroySession(ctx);
  ctx.user = null;
  let res: Response;
  if (ctx.wantsInertia) {
    const page = await renderPath(ctx, '/login');
    res = pageResponse(ctx, page);
  } else if (ctx.wantsJson) {
    ensureCsrfCookie(ctx);
    res = jsonResponse(ctx, { ok: true, redirectTo: '/login' });
  } else {
    res = redirectResponse(ctx, '/login', 303);
  }
  res.headers.set('Clear-Site-Data', '"cache", "storage"');
  return res;
}

/** POST /kiosk/verify-exit */
export async function verifyKioskExitAction(ctx: Ctx): Promise<Response> {
  const user = ctx.user;
  if (!user) {
    return jsonResponse(ctx, { ok: false, message: 'Sesi tidak ditemukan.' }, 401);
  }

  const { data } = await readBody(ctx);
  const credential = text(data, 'credential');
  const errors: Record<string, string> = {};
  if (credential === '') errors.credential = 'Kredensial wajib diisi.';
  else if (credential.length > 100) errors.credential = 'Kredensial maksimal 100 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  const { data: row, error } = await ctx.db
    .from('users')
    .select('password_hash, kiosk_pin_hash')
    .eq('id', user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const hashes = (row ?? {}) as { password_hash?: string | null; kiosk_pin_hash?: string | null };

  const pinHash = hashes.kiosk_pin_hash ?? user.kiosk_pin_hash;
  const matchesPin = pinHash ? await verifySecret(credential, pinHash) : false;
  const matchesPassword = matchesPin ? true : await verifySecret(credential, hashes.password_hash ?? null);

  if (!matchesPin && !matchesPassword) {
    return jsonResponse(ctx, { ok: false, message: 'PIN pemindai atau kata sandi akun tidak sesuai.' }, 422);
  }
  if (matchesPin && pinHash && !pinHash.startsWith('pbkdf2$')) {
    const upgradedPin = await hashSecret(credential);
    await ctx.db
      .from('users')
      .update({ kiosk_pin_hash: upgradedPin, updated_at: new Date().toISOString() })
      .eq('id', user.id);
  }
  return jsonResponse(ctx, { ok: true }, 200);
}
