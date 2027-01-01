import {
  activeAcademicYearRow,
  generateUniqueQrToken,
  getSetting,
  hasWakaTask,
  HttpError,
  jsonResponse,
  parseAdditionalTasks,
  requireUser,
  type Ctx,
} from '../context';
import { hashSecret } from '../crypto';
import {
  loadTeacherCredential,
  removeStoredMedia,
  removeTeacherCredential,
  saveTeacherCredential,
  uploadStoredMedia,
} from '../export/logo';
import { stripInactiveSuffix } from '../serialize';
import type {
  AcademicYearRow,
  AttendanceRuleRow,
  CalendarEventRow,
  HolidayRow,
  SubjectRow,
  Role,
  StudentRow,
  TeacherRow,
  UserRow,
} from '../types';
import {
  arrayValue,
  boolOr,
  failure,
  has,
  intOrNull,
  isHHmm,
  numOrNull,
  rawText,
  readBody,
  text,
  timeToMinutes,
  type Data,
} from '../validate';
import { flashError, flashSuccess } from './respond';

const ROLES: Role[] = ['admin', 'piket', 'wali_kelas', 'guru', 'kepala_madrasah'];
const NOW = () => new Date().toISOString();

async function findRow<T>(ctx: Ctx, table: string, id: number, label: string): Promise<T> {
  const { data, error } = await ctx.db.from(table).select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new HttpError(404, `${label} tidak ditemukan.`);
  return data as T;
}

function validDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

// =====================================================================
// Pengaturan sekolah & logo
// =====================================================================

/** PUT /settings/school */
export async function updateSchoolSettingAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const setting = await getSetting(ctx);
  const { data } = await readBody(ctx);

  const errors: Record<string, string> = {};
  const updates: Record<string, unknown> = {};

  const section = text(data, 'section');
  if (
    has(data, 'section') &&
    section !== '' &&
    !['profile', 'operational', 'location', 'recaptcha', 'curriculum', 'scan_notifications'].includes(section)
  ) {
    errors.section = 'Bagian pengaturan tidak valid.';
  }

  if (has(data, 'name')) {
    const name = text(data, 'name');
    if (name === '') errors.name = 'Nama madrasah wajib diisi.';
    else if (name.length > 150) errors.name = 'Nama madrasah maksimal 150 karakter.';
    else updates.name = name;
  }
  if (has(data, 'npsn')) {
    const v = text(data, 'npsn');
    if (v.length > 30) errors.npsn = 'NPSN maksimal 30 karakter.';
    else updates.npsn = v;
  }
  if (has(data, 'address')) {
    const v = text(data, 'address');
    if (v.length > 255) errors.address = 'Alamat maksimal 255 karakter.';
    else updates.address = v;
  }
  if (has(data, 'principal_name')) {
    const v = text(data, 'principal_name');
    if (v.length > 150) errors.principal_name = 'Nama kepala madrasah maksimal 150 karakter.';
    else updates.principal_name = v;
  }
  if (has(data, 'principal_nip')) {
    const v = text(data, 'principal_nip');
    if (v.length > 40) errors.principal_nip = 'NIP kepala madrasah maksimal 40 karakter.';
    else updates.principal_nip = v === '' ? null : v;
  }
  if (has(data, 'timezone')) {
    const v = text(data, 'timezone');
    if (v === '') errors.timezone = 'Zona waktu wajib diisi.';
    else if (v.length > 60) errors.timezone = 'Zona waktu maksimal 60 karakter.';
    else updates.timezone = v;
  }
  if (has(data, 'operational_days')) {
    const arr = arrayValue(data, 'operational_days');
    if (!arr || arr.length === 0) {
      errors.operational_days = 'Hari operasional wajib dipilih minimal 1 hari.';
    } else {
      const days: number[] = [];
      let ok = true;
      for (const item of arr) {
        const n = intOrNull(item);
        if (n === null || n < 1 || n > 7) {
          ok = false;
          break;
        }
        days.push(n);
      }
      if (!ok) errors.operational_days = 'Hari operasional tidak valid.';
      else updates.operational_days = Array.from(new Set(days));
    }
  }
  if (has(data, 'scan_cooldown_minutes')) {
    const n = intOrNull(data.scan_cooldown_minutes);
    if (n === null || n < 1 || n > 60) {
      errors.scan_cooldown_minutes = 'Cooldown scan ganda harus antara 1 sampai 60 menit.';
    } else {
      updates.scan_cooldown_minutes = n;
    }
  }
  if (has(data, 'picket_location_enabled')) {
    updates.picket_location_enabled = boolOr(data.picket_location_enabled, false);
  }
  if (has(data, 'location_latitude')) {
    const rawLat = text(data, 'location_latitude');
    if (rawLat === '') {
      updates.location_latitude = null;
    } else {
      const lat = numOrNull(rawLat);
      if (lat === null || lat < -90 || lat > 90) {
        errors.location_latitude = 'Garis lintang harus di antara -90 hingga 90.';
      } else {
        updates.location_latitude = Math.round(lat * 1e7) / 1e7;
      }
    }
  }
  if (has(data, 'location_longitude')) {
    const rawLng = text(data, 'location_longitude');
    if (rawLng === '') {
      updates.location_longitude = null;
    } else {
      const lng = numOrNull(rawLng);
      if (lng === null || lng < -180 || lng > 180) {
        errors.location_longitude = 'Garis bujur harus di antara -180 hingga 180.';
      } else {
        updates.location_longitude = Math.round(lng * 1e7) / 1e7;
      }
    }
  }
  if (has(data, 'location_radius_meters')) {
    const radius = intOrNull(data.location_radius_meters);
    if (radius === null || radius < 10 || radius > 5000) {
      errors.location_radius_meters = 'Radius lokasi harus antara 10 sampai 5000 meter.';
    } else {
      updates.location_radius_meters = radius;
    }
  }
  if (has(data, 'recaptcha_enabled')) {
    updates.recaptcha_enabled = boolOr(data.recaptcha_enabled, false);
  }
  if (has(data, 'recaptcha_site_key')) {
    const sk = text(data, 'recaptcha_site_key');
    if (sk.length > 255) errors.recaptcha_site_key = 'Site Key maksimal 255 karakter.';
    else updates.recaptcha_site_key = sk === '' ? null : sk;
  }
  if (has(data, 'recaptcha_secret_key')) {
    const sec = text(data, 'recaptcha_secret_key');
    if (sec.length > 255) errors.recaptcha_secret_key = 'Secret Key maksimal 255 karakter.';
    else if (sec !== '') updates.recaptcha_secret_key = sec;
  }
  if (has(data, 'active_curriculum')) {
    const cur = text(data, 'active_curriculum');
    if (cur === '') errors.active_curriculum = 'Kurikulum aktif wajib dipilih.';
    else if (cur.length > 100) errors.active_curriculum = 'Nama kurikulum maksimal 100 karakter.';
    else updates.active_curriculum = cur;
  }
  if (has(data, 'scan_sound_enabled')) {
    updates.scan_sound_enabled = boolOr(data.scan_sound_enabled, false);
  }
  if (has(data, 'scan_voice_enabled')) {
    updates.scan_voice_enabled = boolOr(data.scan_voice_enabled, false);
  }
  if (has(data, 'scan_notify_success')) {
    updates.scan_notify_success = boolOr(data.scan_notify_success, false);
  }
  if (has(data, 'scan_notify_error')) {
    updates.scan_notify_error = boolOr(data.scan_notify_error, false);
  }
  if (has(data, 'scan_notify_browser')) {
    updates.scan_notify_browser = boolOr(data.scan_notify_browser, false);
  }

  const checkingLocation =
    section === 'location' ||
    (section === '' &&
      (has(updates, 'picket_location_enabled') ||
        has(updates, 'location_latitude') ||
        has(updates, 'location_longitude') ||
        has(updates, 'location_radius_meters')));
  if (checkingLocation) {
    const nextLocEnabled = has(updates, 'picket_location_enabled')
      ? Boolean(updates.picket_location_enabled)
      : Boolean(setting.picket_location_enabled);
    const nextLat = has(updates, 'location_latitude') ? updates.location_latitude : setting.location_latitude;
    const nextLng = has(updates, 'location_longitude') ? updates.location_longitude : setting.location_longitude;
    if (nextLocEnabled && (nextLat === null || nextLat === undefined || nextLng === null || nextLng === undefined)) {
      errors.location_latitude =
        'Koordinat lintang dan bujur madrasah wajib diisi saat validasi lokasi Petugas Piket diaktifkan.';
    }
  }

  const checkingRecaptcha =
    section === 'recaptcha' ||
    (section === '' &&
      (has(updates, 'recaptcha_enabled') ||
        has(updates, 'recaptcha_site_key') ||
        has(updates, 'recaptcha_secret_key')));
  if (checkingRecaptcha) {
    const nextRecaptchaEnabled = has(updates, 'recaptcha_enabled')
      ? Boolean(updates.recaptcha_enabled)
      : Boolean(setting.recaptcha_enabled);
    const nextSiteKey = has(updates, 'recaptcha_site_key')
      ? (updates.recaptcha_site_key as string | null)
      : (setting.recaptcha_site_key ?? null);
    const nextSecretKey = has(updates, 'recaptcha_secret_key')
      ? (updates.recaptcha_secret_key as string | null)
      : (setting.recaptcha_secret_key ?? null);
    if (nextRecaptchaEnabled) {
      if (!nextSiteKey) errors.recaptcha_site_key = 'Site Key Turnstile wajib diisi saat Turnstile diaktifkan.';
      if (!nextSecretKey) errors.recaptcha_secret_key = 'Secret Key Turnstile wajib diisi saat Turnstile diaktifkan.';
    }
  }

  if (Object.keys(errors).length > 0) failure(errors);

  if (Object.keys(updates).length > 0) {
    const { error } = await ctx.db
      .from('school_settings')
      .update({ ...updates, updated_at: NOW() })
      .eq('id', setting.id);
    if (error) {
      const missingColumn =
        error.code === '42703' || error.code === 'PGRST204' || /schema cache|column.*does not exist/i.test(error.message);
      if (has(updates, 'active_curriculum') && missingColumn) {
        return flashError(
          ctx,
          'Kolom active_curriculum belum ada di database. Jalankan: ALTER TABLE public.school_settings ADD COLUMN IF NOT EXISTS active_curriculum varchar(100);',
        );
      }
      if (
        (has(updates, 'scan_sound_enabled') ||
          has(updates, 'scan_voice_enabled') ||
          has(updates, 'scan_notify_success') ||
          has(updates, 'scan_notify_error') ||
          has(updates, 'scan_notify_browser')) &&
        missingColumn
      ) {
        return flashError(
          ctx,
          'Kolom notifikasi scan QR belum ada di database. Jalankan ulang database/schema.sql (atau ALTER TABLE public.school_settings untuk kolom scan_*).',
        );
      }
      throw new Error(error.message);
    }
  }

  const message =
    section === 'profile'
      ? 'Profil madrasah berhasil diperbarui.'
      : section === 'operational'
        ? 'Parameter operasional pemindai QR berhasil diperbarui.'
        : section === 'location'
          ? 'Pengaturan lokasi presensi Petugas Piket berhasil diperbarui.'
          : section === 'recaptcha'
            ? 'Pengaturan Cloudflare Turnstile berhasil diperbarui.'
            : section === 'curriculum' && typeof updates.active_curriculum === 'string'
              ? `Kurikulum aktif berhasil diubah ke ${updates.active_curriculum}.`
              : section === 'scan_notifications'
                ? 'Pengaturan notifikasi scan QR berhasil diperbarui.'
                : 'Pengaturan madrasah berhasil diperbarui.';
  return flashSuccess(ctx, message);
}

/** POST /settings/school/logo */
export async function uploadSchoolLogoAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { files } = await readBody(ctx);
  const file = files['logo'];
  if (!file) failure({ logo: 'Pilih file gambar logo terlebih dahulu.' });

  const setting = await getSetting(ctx);
  const oldPath = setting.logo_path;
  const newPath = await uploadStoredMedia(ctx, 'school', file, 'logo', 'Logo');

  const { error: updateErr } = await ctx.db
    .from('school_settings')
    .update({ logo_path: newPath, updated_at: NOW() })
    .eq('id', setting.id);
  if (updateErr) {
    await removeStoredMedia(ctx, newPath);
    throw new Error(updateErr.message);
  }
  if (oldPath && oldPath !== newPath) await removeStoredMedia(ctx, oldPath);

  return flashSuccess(ctx, 'Logo madrasah berhasil diperbarui.');
}

/** DELETE /settings/school/logo */
export async function deleteSchoolLogoAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const setting = await getSetting(ctx);
  if (setting.logo_path) await removeStoredMedia(ctx, setting.logo_path);
  const { error } = await ctx.db
    .from('school_settings')
    .update({ logo_path: null, updated_at: NOW() })
    .eq('id', setting.id);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Logo madrasah telah dihapus.');
}

// =====================================================================
// Pengguna
// =====================================================================

interface UserInput {
  role: Role;
  teacherId: number | null;
  name: string;
  username: string;
  password: string;
  kioskPin: string;
}

function validateUserInput(data: Data, isUpdate: boolean): UserInput {
  const errors: Record<string, string> = {};
  const nameRaw = text(data, 'name');
  const usernameRaw = text(data, 'username');
  const roleRaw = text(data, 'role');
  const password = rawText(data, 'password');
  const kioskPin = text(data, 'kiosk_pin');

  if (nameRaw.length > 150) errors.name = 'Nama lengkap maksimal 150 karakter.';
  if (usernameRaw.length > 150) errors.username = 'Nama pengguna maksimal 150 karakter.';
  if (roleRaw === '') errors.role = 'Peran akun wajib dipilih.';
  else if (!ROLES.includes(roleRaw as Role)) errors.role = 'Peran akun tidak valid.';
  if (password === '' && !isUpdate) errors.password = 'Kata sandi wajib diisi.';
  else if (password !== '' && password.length < 6) errors.password = 'Kata sandi minimal 6 karakter.';
  else if (password.length > 100) errors.password = 'Kata sandi maksimal 100 karakter.';
  if (kioskPin !== '' && kioskPin.length < 4) errors.kiosk_pin = 'PIN pemindai minimal 4 karakter.';
  else if (kioskPin.length > 16) errors.kiosk_pin = 'PIN pemindai maksimal 16 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  return {
    role: roleRaw as Role,
    teacherId: intOrNull(data.teacher_id),
    name: nameRaw,
    username: usernameRaw,
    password,
    kioskPin,
  };
}

async function resolveUserIdentity(
  ctx: Ctx,
  input: UserInput,
  ignoreUserId: number | null,
): Promise<{ name: string; username: string; teacherId: number | null }> {
  let name: string;
  let username: string;
  let teacherId: number | null = null;

  if (input.role === 'wali_kelas' || input.role === 'guru') {
    let teacher: TeacherRow | null = null;
    if (input.teacherId) {
      const { data, error } = await ctx.db.from('teachers').select('*').eq('id', input.teacherId).maybeSingle();
      if (error) throw new Error(error.message);
      teacher = (data as TeacherRow | null) ?? null;
    }
    if (!teacher) failure({ teacher_id: 'Pilih guru dari Data Master → Guru.' });
    let linked = ctx.db.from('users').select('id').eq('teacher_id', teacher.id);
    if (ignoreUserId !== null) linked = linked.neq('id', ignoreUserId);
    const { data: linkedRows, error: linkErr } = await linked.limit(1);
    if (linkErr) throw new Error(linkErr.message);
    if ((linkedRows ?? []).length > 0) failure({ teacher_id: 'Guru ini sudah dihubungkan ke akun lain.' });
    name = teacher.name;
    username = (teacher.nip || teacher.nuptk || '').trim();
    if (username === '') failure({ teacher_id: 'Guru yang dipilih belum memiliki PegID di Data Master → Guru.' });
    teacherId = Number(teacher.id);
  } else {
    name = input.name.trim();
    username = input.username.trim();
    if (name === '') failure({ name: 'Nama lengkap wajib diisi.' });
    if (username === '') failure({ username: 'Nama pengguna wajib diisi.' });
  }

  let taken = ctx.db.from('users').select('id').eq('username', username);
  if (ignoreUserId !== null) taken = taken.neq('id', ignoreUserId);
  const { data: takenRows, error: takenErr } = await taken.limit(1);
  if (takenErr) throw new Error(takenErr.message);
  if ((takenRows ?? []).length > 0) failure({ username: 'Nama pengguna sudah digunakan.' });

  return { name, username, teacherId };
}

/** POST /users */
export async function storeUserAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data, files } = await readBody(ctx);
  const input = validateUserInput(data, false);
  const identity = await resolveUserIdentity(ctx, input, null);
  const { nextPath, uploadedPath } = await resolveEntityPhotoUpdate(ctx, 'users', files, data, null);
  const nowIso = NOW();
  const { error } = await ctx.db.from('users').insert({
    name: identity.name,
    username: identity.username,
    role: input.role,
    teacher_id: identity.teacherId,
    photo_path: nextPath,
    password_hash: await hashSecret(input.password),
    kiosk_pin_hash: input.kioskPin !== '' ? await hashSecret(input.kioskPin) : null,
    is_active: true,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) {
    await removeStoredMedia(ctx, uploadedPath);
    if ((error as { code?: string }).code === '23505') failure({ username: 'Nama pengguna sudah digunakan.' });
    throw new Error(error.message);
  }
  if (identity.teacherId) {
    await saveTeacherCredential(ctx, identity.teacherId, input.password);
  }
  return flashSuccess(ctx, `Akun ${identity.name} berhasil dibuat.`);
}

/** PUT /users/:id */
export async function updateUserAction(ctx: Ctx, userId: number): Promise<Response> {
  const actor = await requireUser(ctx, ['admin']);
  const target = await findRow<UserRow>(ctx, 'users', userId, 'Akun');
  const { data, files } = await readBody(ctx);
  const input = validateUserInput(data, true);
  const identity = await resolveUserIdentity(ctx, input, userId);

  if (actor.id === userId && input.role !== 'admin') {
    return flashError(ctx, 'Anda tidak dapat menurunkan peran akun Super Admin Anda sendiri.');
  }

  const oldPath = target.photo_path ?? null;
  const { nextPath: nextPhotoPath, uploadedPath: newPath } = await resolveEntityPhotoUpdate(
    ctx,
    'users',
    files,
    data,
    oldPath,
  );

  const payload: Record<string, unknown> = {
    name: identity.name,
    username: identity.username,
    role: input.role,
    teacher_id: identity.teacherId,
    photo_path: nextPhotoPath,
    updated_at: NOW(),
  };
  if (input.password !== '') {
    payload.password_hash = await hashSecret(input.password);
    payload.must_change_password = false;
  }
  if (input.kioskPin !== '') payload.kiosk_pin_hash = await hashSecret(input.kioskPin);

  const { error } = await ctx.db.from('users').update(payload).eq('id', target.id);
  if (error) {
    await removeStoredMedia(ctx, newPath);
    if ((error as { code?: string }).code === '23505') failure({ username: 'Nama pengguna sudah digunakan.' });
    throw new Error(error.message);
  }
  if (oldPath && oldPath !== nextPhotoPath) await removeStoredMedia(ctx, oldPath);
  if (target.teacher_id && Number(target.teacher_id) !== identity.teacherId) {
    await removeTeacherCredential(ctx, Number(target.teacher_id));
  }
  if (identity.teacherId && input.password !== '') {
    await saveTeacherCredential(ctx, identity.teacherId, input.password);
  }
  return flashSuccess(ctx, `Akun ${identity.name} berhasil diperbarui.`);
}

/** POST /users/:id/toggle-active */
export async function toggleUserActiveAction(ctx: Ctx, userId: number): Promise<Response> {
  const actor = await requireUser(ctx, ['admin']);
  const target = await findRow<UserRow>(ctx, 'users', userId, 'Akun');
  if (actor.id === userId) {
    return flashError(ctx, 'Anda tidak dapat menonaktifkan akun yang sedang dipakai masuk.');
  }
  const next = !target.is_active;
  const { error } = await ctx.db.from('users').update({ is_active: next, updated_at: NOW() }).eq('id', userId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Akun ${target.name} diubah menjadi ${next ? 'Aktif' : 'Nonaktif'}.`);
}

/** DELETE /users/:id */
export async function destroyUserAction(ctx: Ctx, userId: number): Promise<Response> {
  const actor = await requireUser(ctx, ['admin']);
  const target = await findRow<UserRow>(ctx, 'users', userId, 'Akun');
  if (actor.id === userId) {
    return flashError(ctx, 'Anda tidak dapat menghapus akun yang sedang dipakai masuk.');
  }
  const { error: sessErr } = await ctx.db.from('sessions').delete().eq('user_id', userId);
  if (sessErr) throw new Error(sessErr.message);
  const { error } = await ctx.db.from('users').delete().eq('id', userId);
  if (error) throw new Error(error.message);
  await Promise.all([
    removeStoredMedia(ctx, target.photo_path ?? null),
    target.teacher_id ? removeTeacherCredential(ctx, Number(target.teacher_id)) : Promise.resolve(),
  ]);
  return flashSuccess(ctx, `Akun ${target.name} berhasil dihapus.`);
}

// =====================================================================
// Tahun ajaran
// =====================================================================

/** POST /academic-years */
export async function storeAcademicYearAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);
  const name = text(data, 'name');
  const semester = text(data, 'semester');
  const startDate = text(data, 'start_date');
  const endDate = text(data, 'end_date');
  const isActive = boolOr(data.is_active, false);

  const errors: Record<string, string> = {};
  if (name === '') errors.name = 'Nama tahun ajaran wajib diisi.';
  else if (name.length > 20) errors.name = 'Nama tahun ajaran maksimal 20 karakter.';
  if (semester === '') errors.semester = 'Semester wajib dipilih.';
  else if (semester !== 'ganjil' && semester !== 'genap') errors.semester = 'Semester tidak valid.';
  if (startDate === '') errors.start_date = 'Tanggal mulai wajib diisi.';
  else if (!validDateOnly(startDate)) errors.start_date = 'Format tanggal mulai tidak valid.';
  if (endDate === '') errors.end_date = 'Tanggal selesai wajib diisi.';
  else if (!validDateOnly(endDate)) errors.end_date = 'Format tanggal selesai tidak valid.';
  else if (validDateOnly(startDate) && endDate < startDate) {
    errors.end_date = 'Tanggal selesai harus sama atau setelah tanggal mulai.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  const nowIso = NOW();
  if (isActive) {
    const { error: resetErr } = await ctx.db.from('academic_years').update({ is_active: false, updated_at: nowIso }).eq('is_active', true);
    if (resetErr) throw new Error(resetErr.message);
  }
  const { error } = await ctx.db.from('academic_years').insert({
    name,
    semester,
    start_date: startDate,
    end_date: endDate,
    is_active: isActive,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Tahun ajaran baru berhasil ditambahkan.');
}

/** POST /academic-years/:id/activate */
export async function activateAcademicYearAction(ctx: Ctx, yearId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const year = await findRow<AcademicYearRow>(ctx, 'academic_years', yearId, 'Tahun ajaran');
  const nowIso = NOW();
  const { error: resetErr } = await ctx.db.from('academic_years').update({ is_active: false, updated_at: nowIso }).eq('is_active', true);
  if (resetErr) throw new Error(resetErr.message);
  const { error } = await ctx.db.from('academic_years').update({ is_active: true, updated_at: nowIso }).eq('id', yearId);
  if (error) throw new Error(error.message);
  return flashSuccess(
    ctx,
    `Tahun ajaran ${year.name} (${year.semester}) diaktifkan. Gunakan fitur Tarik Data jika ingin menyalin data dari periode sebelumnya.`,
  );
}

// =====================================================================
// Kelas
// =====================================================================

interface ClassInput {
  academicYearId: number;
  name: string;
  level: string;
  homeroomTeacherId: number | null;
}

async function validateClassInput(ctx: Ctx, data: Data): Promise<ClassInput> {
  let academicYearId = intOrNull(data.academic_year_id);
  const name = text(data, 'name');
  const rawLevel = text(data, 'level');
  const level = /^\d+$/.test(rawLevel) ? String(Number(rawLevel)) : '';
  const homeroomTeacherId = intOrNull(data.homeroom_teacher_id);
  const errors: Record<string, string> = {};

  if (academicYearId === null) {
    const { data: activeYear, error: activeYearErr } = await ctx.db
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (activeYearErr) throw new Error(activeYearErr.message);
    if (activeYear) {
      academicYearId = Number(activeYear.id);
    } else {
      errors.academic_year_id = 'Tahun ajaran aktif belum diatur di Pengaturan Operasional.';
    }
  }
  if (name === '') errors.name = 'Nama kelas wajib diisi.';
  else if (name.length > 40) errors.name = 'Nama kelas maksimal 40 karakter.';
  if (rawLevel === '') errors.level = 'Tingkat wajib diisi.';
  else if (level === '' || Number(level) < 1 || Number(level) > 12) {
    errors.level = 'Tingkat harus berupa angka antara 1 sampai 12.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  const { data: year, error: yearErr } = await ctx.db.from('academic_years').select('id').eq('id', academicYearId).maybeSingle();
  if (yearErr) throw new Error(yearErr.message);
  if (!year) errors.academic_year_id = 'Tahun ajaran tidak ditemukan.';

  if (homeroomTeacherId !== null) {
    const { data: teacher, error: teacherErr } = await ctx.db.from('teachers').select('id').eq('id', homeroomTeacherId).maybeSingle();
    if (teacherErr) throw new Error(teacherErr.message);
    if (!teacher) errors.homeroom_teacher_id = 'Wali kelas tidak ditemukan.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  return { academicYearId: academicYearId as number, name, level, homeroomTeacherId };
}

/** POST /classes */
export async function storeClassAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);
  const input = await validateClassInput(ctx, data);
  const nowIso = NOW();
  const { error } = await ctx.db.from('classes').insert({
    academic_year_id: input.academicYearId,
    name: input.name,
    level: input.level,
    homeroom_teacher_id: input.homeroomTeacherId,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Kelas ${input.name} berhasil ditambahkan.`);
}

/** PUT /classes/:id */
export async function updateClassAction(ctx: Ctx, classId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow(ctx, 'classes', classId, 'Kelas');
  const { data } = await readBody(ctx);
  const input = await validateClassInput(ctx, data);
  const { error } = await ctx.db
    .from('classes')
    .update({
      academic_year_id: input.academicYearId,
      name: input.name,
      level: input.level,
      homeroom_teacher_id: input.homeroomTeacherId,
      updated_at: NOW(),
    })
    .eq('id', classId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Data kelas ${input.name} diperbarui.`);
}

/** DELETE /classes/:id */
export async function destroyClassAction(ctx: Ctx, classId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow(ctx, 'classes', classId, 'Kelas');
  const { data: students, error: countErr } = await ctx.db.from('students').select('id').eq('class_id', classId).limit(1);
  if (countErr) throw new Error(countErr.message);
  if ((students ?? []).length > 0) {
    return flashError(ctx, 'Kelas tidak dapat dihapus karena masih memiliki siswa terdaftar.');
  }
  const { error } = await ctx.db.from('classes').delete().eq('id', classId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Kelas berhasil dihapus.');
}

// =====================================================================
// Guru
// =====================================================================

interface TeacherInput {
  nip: string;
  nuptk: string;
  name: string;
  position: string;
  additionalTasks: string[] | null;
  tasksProvided: boolean;
  phone: string;
  isActive: boolean;
  isActiveProvided: boolean;
}

async function validateTeacherInput(ctx: Ctx, data: Data, ignoreId: number | null): Promise<TeacherInput> {
  const nip = text(data, 'nip');
  const nuptk = text(data, 'nuptk');
  const name = text(data, 'name');
  const position = text(data, 'position');
  const phone = text(data, 'phone');
  const rawTasks = arrayValue(data, 'additional_tasks');
  const errors: Record<string, string> = {};

  if (nip.length > 40) errors.nip = 'PegID maksimal 40 karakter.';
  if (nuptk.length > 40) errors.nuptk = 'NUPTK maksimal 40 karakter.';
  if (name === '') errors.name = 'Nama lengkap wajib diisi.';
  else if (name.length > 150) errors.name = 'Nama lengkap maksimal 150 karakter.';
  if (position === '') errors.position = 'Jabatan wajib diisi.';
  else if (position.length > 100) errors.position = 'Jabatan maksimal 100 karakter.';
  if (phone.length > 30) errors.phone = 'Nomor HP maksimal 30 karakter.';
  if (rawTasks && rawTasks.length > 12) errors.additional_tasks = 'Maksimal 12 tugas tambahan.';
  if (Object.keys(errors).length > 0) failure(errors);

  if (nip !== '') {
    let q = ctx.db.from('teachers').select('id').eq('nip', nip);
    if (ignoreId !== null) q = q.neq('id', ignoreId);
    const { data: dup, error } = await q.limit(1);
    if (error) throw new Error(error.message);
    if ((dup ?? []).length > 0) failure({ nip: 'PegID sudah terdaftar.' });
  }

  const parsedTasks = rawTasks ? parseAdditionalTasks(rawTasks) : null;
  const tasksProvided = has(data, 'additional_tasks') || rawTasks !== null;
  return {
    nip,
    nuptk,
    name,
    position,
    additionalTasks: parsedTasks && parsedTasks.length > 0 ? parsedTasks : null,
    tasksProvided,
    phone,
    isActive: has(data, 'is_active') ? boolOr(data.is_active, true) : true,
    isActiveProvided: has(data, 'is_active'),
  };
}

function validateExternalPhotoUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) {
    failure({ photo: 'URL foto maksimal 500 karakter.' });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    failure({ photo: 'URL foto harus berupa tautan https:// atau http:// yang valid.' });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    failure({ photo: 'URL foto harus menggunakan protokol https:// atau http://.' });
  }
  return trimmed;
}

async function resolveEntityPhotoUpdate(
  ctx: Ctx,
  folder: 'teachers' | 'students' | 'users',
  files: Record<string, File>,
  data: Data,
  existingPath: string | null,
): Promise<{ nextPath: string | null; uploadedPath: string | null }> {
  const photoFile = files['photo'] && files['photo'].size > 0 ? files['photo'] : null;
  if (photoFile) {
    const uploadedPath = await uploadStoredMedia(ctx, folder, photoFile, 'photo', 'Foto');
    return { nextPath: uploadedPath, uploadedPath };
  }
  const externalUrl = validateExternalPhotoUrl(text(data, 'photo_url'));
  if (externalUrl) {
    return { nextPath: externalUrl, uploadedPath: null };
  }
  const removePhoto = boolOr(data.remove_photo, false);
  return { nextPath: removePhoto ? null : existingPath, uploadedPath: null };
}

/** POST /teachers */
export async function storeTeacherAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data, files } = await readBody(ctx);
  const input = await validateTeacherInput(ctx, data, null);
  const { nextPath, uploadedPath } = await resolveEntityPhotoUpdate(ctx, 'teachers', files, data, null);
  const nowIso = NOW();
  const qrToken = await generateUniqueQrToken(ctx, 'teachers', 'TCH');
  const { error } = await ctx.db.from('teachers').insert({
    nip: input.nip === '' ? null : input.nip,
    nuptk: input.nuptk === '' ? null : input.nuptk,
    name: input.name,
    position: input.position,
    additional_tasks: input.additionalTasks,
    phone: input.phone === '' ? null : input.phone,
    photo_path: nextPath,
    qr_token: qrToken,
    is_active: input.isActive,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) {
    await removeStoredMedia(ctx, uploadedPath);
    if ((error as { code?: string }).code === '23505') failure({ nip: 'PegID sudah terdaftar.' });
    throw new Error(error.message);
  }
  return flashSuccess(ctx, `Guru ${input.name} berhasil ditambahkan beserta QR token.`);
}

/** POST /teachers/:id/account */
export async function createTeacherAccountAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const { data: existingAccount } = await ctx.db.from('users').select('id').eq('teacher_id', teacherId).limit(1);
  if ((existingAccount ?? []).length > 0) failure({ username: 'Guru ini sudah memiliki akun.' });

  const { data } = await readBody(ctx);
  const role = text(data, 'role');
  const password = rawText(data, 'password');
  const kioskPin = text(data, 'kiosk_pin');
  const errors: Record<string, string> = {};
  if (role !== 'guru' && role !== 'wali_kelas') errors.role = 'Peran guru harus Guru atau Wali Kelas.';
  if (password.length < 6) errors.password = 'Kata sandi minimal 6 karakter.';
  if (kioskPin !== '' && kioskPin.length < 4) errors.kiosk_pin = 'PIN pemindai minimal 4 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  const username = (teacher.nip || teacher.nuptk || '').trim();
  if (username === '') failure({ username: 'Guru ini belum memiliki PegID/NUPTK untuk nama pengguna.' });
  const { data: dupUser } = await ctx.db.from('users').select('id').eq('username', username).limit(1);
  if ((dupUser ?? []).length > 0) failure({ username: 'Nama pengguna sudah digunakan akun lain.' });

  const nowIso = NOW();
  const { error } = await ctx.db.from('users').insert({
    name: teacher.name,
    username,
    role,
    teacher_id: teacherId,
    password_hash: await hashSecret(password),
    kiosk_pin_hash: kioskPin !== '' ? await hashSecret(kioskPin) : null,
    is_active: Boolean(teacher.is_active),
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  await saveTeacherCredential(ctx, teacherId, password);
  return flashSuccess(ctx, `Akun guru ${teacher.name} berhasil dibuat.`);
}

/** GET /api/teachers/:id/password */
export async function revealTeacherPasswordAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const { data: accounts, error } = await ctx.db
    .from('users')
    .select('id')
    .eq('teacher_id', teacherId)
    .limit(1);
  if (error) throw new Error(error.message);
  if (!accounts || accounts.length === 0) {
    throw new HttpError(404, 'Guru ini belum memiliki akun.');
  }
  const password = await loadTeacherCredential(ctx, teacherId);
  return jsonResponse(ctx, { ok: true, password });
}

/** POST /teachers/:id/reset-password */
export async function resetTeacherPasswordAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const { data: accounts, error: accErr } = await ctx.db
    .from('users')
    .select('id, name')
    .eq('teacher_id', teacherId)
    .limit(1);
  if (accErr) throw new Error(accErr.message);
  const account = (accounts?.[0] as { id: number; name: string } | undefined) ?? null;
  if (!account) {
    failure({ password: 'Guru ini belum memiliki akun.' });
  }

  const { data } = await readBody(ctx);
  const password = rawText(data, 'password');
  if (password.length < 6) {
    failure({ password: 'Kata sandi baru minimal 6 karakter.' });
  }

  const { error } = await ctx.db
    .from('users')
    .update({
      password_hash: await hashSecret(password),
      must_change_password: false,
      updated_at: NOW(),
    })
    .eq('id', account.id);
  if (error) throw new Error(error.message);

  await ctx.db.from('sessions').delete().eq('user_id', account.id);
  await saveTeacherCredential(ctx, teacherId, password);
  return flashSuccess(ctx, `Password akun ${teacher.name} berhasil direset.`);
}

/** PUT /teachers/:id */
export async function updateTeacherAction(ctx: Ctx, teacherId: number): Promise<Response> {
  const actor = await requireUser(ctx, ['admin'], true);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const { data, files } = await readBody(ctx);

  // Waka Kurikulum hanya boleh mengubah jabatan & tugas tambahan (tanpa hak menetapkan/mencabut Waka Kurikulum).
  if (actor.role !== 'admin') {
    const position = text(data, 'position');
    if (position === '' || position.length > 100) {
      failure({ position: position === '' ? 'Jabatan wajib diisi.' : 'Jabatan maksimal 100 karakter.' });
    }
    const rawTasks = arrayValue(data, 'additional_tasks');
    if (rawTasks && rawTasks.length > 12) failure({ additional_tasks: 'Maksimal 12 tugas tambahan.' });
    const nextTasks = parseAdditionalTasks(rawTasks ?? []);
    const currentTasks = parseAdditionalTasks(teacher.additional_tasks);
    if (hasWakaTask(currentTasks) !== hasWakaTask(nextTasks)) {
      failure({
        additional_tasks: 'Tugas tambahan Waka Kurikulum hanya dapat ditetapkan atau dicabut oleh Super Admin.',
      });
    }
    const nextPosition = teacher.is_active ? stripInactiveSuffix(position) ?? 'Guru' : position;
    const { error } = await ctx.db
      .from('teachers')
      .update({
        position: nextPosition,
        additional_tasks: nextTasks.length > 0 ? nextTasks : null,
        updated_at: NOW(),
      })
      .eq('id', teacherId);
    if (error) throw new Error(error.message);
    return flashSuccess(ctx, `Jabatan dan tugas tambahan ${teacher.name} berhasil diperbarui.`);
  }

  const input = await validateTeacherInput(ctx, data, teacherId);
  const oldPath = teacher.photo_path;
  const { nextPath: nextPhotoPath, uploadedPath: newPath } = await resolveEntityPhotoUpdate(
    ctx,
    'teachers',
    files,
    data,
    oldPath,
  );
  const nextActive = input.isActiveProvided ? input.isActive : Boolean(teacher.is_active);
  const nextPosition = nextActive ? stripInactiveSuffix(input.position) ?? 'Guru' : input.position;
  const { error } = await ctx.db
    .from('teachers')
    .update({
      nip: input.nip === '' ? null : input.nip,
      nuptk: has(data, 'nuptk') ? (input.nuptk === '' ? null : input.nuptk) : teacher.nuptk,
      name: input.name,
      position: nextPosition,
      additional_tasks: input.tasksProvided ? input.additionalTasks : teacher.additional_tasks ?? null,
      phone: input.phone === '' ? null : input.phone,
      photo_path: nextPhotoPath,
      is_active: nextActive,
      updated_at: NOW(),
    })
    .eq('id', teacherId);
  if (error) {
    await removeStoredMedia(ctx, newPath);
    if ((error as { code?: string }).code === '23505') failure({ nip: 'PegID sudah terdaftar.' });
    throw new Error(error.message);
  }
  if (oldPath && oldPath !== nextPhotoPath) await removeStoredMedia(ctx, oldPath);
  return flashSuccess(ctx, `Data ${input.name} berhasil diperbarui.`);
}

/** POST /teachers/:id/toggle-active */
export async function toggleTeacherActiveAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const next = !teacher.is_active;
  const { error } = await ctx.db.from('teachers').update({ is_active: next, updated_at: NOW() }).eq('id', teacherId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Status ${teacher.name} diubah menjadi ${next ? 'Aktif' : 'Nonaktif'}.`);
}

/** POST /teachers/:id/regenerate-qr */
export async function regenerateTeacherQrAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const qrToken = await generateUniqueQrToken(ctx, 'teachers', 'TCH');
  const { error } = await ctx.db
    .from('teachers')
    .update({ qr_token: qrToken, updated_at: NOW() })
    .eq('id', teacherId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `QR Code baru untuk ${teacher.name} telah diterbitkan (token lama hangus).`);
}

/** DELETE /teachers/:id */
export async function destroyTeacherAction(ctx: Ctx, teacherId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const teacher = await findRow<TeacherRow>(ctx, 'teachers', teacherId, 'Guru');
  const { data: att, error: attErr } = await ctx.db
    .from('attendances')
    .select('id')
    .eq('attendable_type', 'teacher')
    .eq('attendable_id', teacherId)
    .limit(1);
  if (attErr) throw new Error(attErr.message);
  if ((att ?? []).length > 0) {
    return flashError(
      ctx,
      `Guru ${teacher.name} tidak dapat dihapus karena sudah memiliki riwayat presensi. Nonaktifkan saja datanya.`,
    );
  }
  const { error } = await ctx.db.from('teachers').delete().eq('id', teacherId);
  if (error) throw new Error(error.message);
  await Promise.all([removeStoredMedia(ctx, teacher.photo_path), removeTeacherCredential(ctx, teacherId)]);
  return flashSuccess(ctx, `Guru ${teacher.name} berhasil dihapus.`);
}

// =====================================================================
// Siswa
// =====================================================================

interface StudentInput {
  nisn: string;
  nis: string;
  name: string;
  gender: 'L' | 'P';
  classId: number;
  academicYearId: number;
  parentPhone: string;
  isActive: boolean;
  isActiveProvided: boolean;
}

async function validateStudentInput(ctx: Ctx, data: Data, ignoreId: number | null): Promise<StudentInput> {
  const nisn = text(data, 'nisn');
  const nis = text(data, 'nis');
  const name = text(data, 'name');
  const gender = text(data, 'gender');
  const classId = intOrNull(data.class_id);
  const parentPhone = text(data, 'parent_phone');
  const errors: Record<string, string> = {};

  if (nisn.length > 30) errors.nisn = 'NISN maksimal 30 karakter.';
  if (nis.length > 30) errors.nis = 'NIS maksimal 30 karakter.';
  if (name === '') errors.name = 'Nama lengkap wajib diisi.';
  else if (name.length > 150) errors.name = 'Nama lengkap maksimal 150 karakter.';
  if (gender !== 'L' && gender !== 'P') {
    errors.gender = gender === '' ? 'Jenis kelamin wajib dipilih.' : 'Jenis kelamin tidak valid.';
  }
  if (classId === null) errors.class_id = 'Kelas wajib dipilih.';
  if (parentPhone.length > 30) errors.parent_phone = 'Nomor HP orang tua maksimal 30 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  const { data: cls, error: clsErr } = await ctx.db
    .from('classes')
    .select('id, academic_year_id')
    .eq('id', classId)
    .maybeSingle();
  if (clsErr) throw new Error(clsErr.message);
  if (!cls) failure({ class_id: 'Kelas tidak ditemukan.' });
  const academicYearId = Number((cls as { id: number; academic_year_id: number }).academic_year_id);

  if (nisn !== '') {
    let q = ctx.db.from('students').select('id').eq('academic_year_id', academicYearId).eq('nisn', nisn);
    if (ignoreId !== null) q = q.neq('id', ignoreId);
    const { data: dup, error } = await q.limit(1);
    if (error) throw new Error(error.message);
    if ((dup ?? []).length > 0) failure({ nisn: 'NISN sudah terdaftar pada tahun ajaran ini.' });
  }

  return {
    nisn,
    nis,
    name,
    gender: gender as 'L' | 'P',
    classId: classId as number,
    academicYearId,
    parentPhone,
    isActive: has(data, 'is_active') ? boolOr(data.is_active, true) : true,
    isActiveProvided: has(data, 'is_active'),
  };
}

/** POST /students */
export async function storeStudentAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data, files } = await readBody(ctx);
  const input = await validateStudentInput(ctx, data, null);
  const { nextPath, uploadedPath } = await resolveEntityPhotoUpdate(ctx, 'students', files, data, null);
  const nowIso = NOW();
  const qrToken = await generateUniqueQrToken(ctx, 'students', 'STD');
  const { error } = await ctx.db.from('students').insert({
    academic_year_id: input.academicYearId,
    nisn: input.nisn === '' ? null : input.nisn,
    nis: input.nis === '' ? null : input.nis,
    name: input.name,
    gender: input.gender,
    class_id: input.classId,
    parent_phone: input.parentPhone === '' ? null : input.parentPhone,
    photo_path: nextPath,
    qr_token: qrToken,
    is_active: input.isActive,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) {
    await removeStoredMedia(ctx, uploadedPath);
    if ((error as { code?: string }).code === '23505') failure({ nisn: 'NISN sudah terdaftar pada tahun ajaran ini.' });
    throw new Error(error.message);
  }
  return flashSuccess(ctx, `Siswa ${input.name} berhasil ditambahkan beserta QR token.`);
}

/** PUT /students/:id */
export async function updateStudentAction(ctx: Ctx, studentId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const student = await findRow<StudentRow>(ctx, 'students', studentId, 'Siswa');
  const { data, files } = await readBody(ctx);
  const input = await validateStudentInput(ctx, data, studentId);
  const oldPath = student.photo_path;
  const { nextPath: nextPhotoPath, uploadedPath: newPath } = await resolveEntityPhotoUpdate(
    ctx,
    'students',
    files,
    data,
    oldPath,
  );
  const { error } = await ctx.db
    .from('students')
    .update({
      academic_year_id: input.academicYearId,
      nisn: input.nisn === '' ? null : input.nisn,
      nis: has(data, 'nis') ? (input.nis === '' ? null : input.nis) : student.nis,
      name: input.name,
      gender: input.gender,
      class_id: input.classId,
      parent_phone: input.parentPhone === '' ? null : input.parentPhone,
      photo_path: nextPhotoPath,
      is_active: input.isActiveProvided ? input.isActive : Boolean(student.is_active),
      updated_at: NOW(),
    })
    .eq('id', studentId);
  if (error) {
    await removeStoredMedia(ctx, newPath);
    if ((error as { code?: string }).code === '23505') failure({ nisn: 'NISN sudah terdaftar pada tahun ajaran ini.' });
    throw new Error(error.message);
  }
  if (oldPath && oldPath !== nextPhotoPath) await removeStoredMedia(ctx, oldPath);
  return flashSuccess(ctx, `Data siswa ${input.name} diperbarui.`);
}

/** POST /students/:id/toggle-active */
export async function toggleStudentActiveAction(ctx: Ctx, studentId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const student = await findRow<StudentRow>(ctx, 'students', studentId, 'Siswa');
  const next = !student.is_active;
  const { error } = await ctx.db.from('students').update({ is_active: next, updated_at: NOW() }).eq('id', studentId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Status ${student.name} diubah menjadi ${next ? 'Aktif' : 'Nonaktif'}.`);
}

/** POST /students/:id/regenerate-qr */
export async function regenerateStudentQrAction(ctx: Ctx, studentId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const student = await findRow<StudentRow>(ctx, 'students', studentId, 'Siswa');
  const qrToken = await generateUniqueQrToken(ctx, 'students', 'STD');
  const { error } = await ctx.db
    .from('students')
    .update({ qr_token: qrToken, updated_at: NOW() })
    .eq('id', studentId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `QR Code baru untuk ${student.name} telah diterbitkan (token lama hangus).`);
}

/** DELETE /students/:id */
export async function destroyStudentAction(ctx: Ctx, studentId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const student = await findRow<StudentRow>(ctx, 'students', studentId, 'Siswa');
  const { data: att, error: attErr } = await ctx.db
    .from('attendances')
    .select('id')
    .eq('attendable_type', 'student')
    .eq('attendable_id', studentId)
    .limit(1);
  if (attErr) throw new Error(attErr.message);
  if ((att ?? []).length > 0) {
    return flashError(
      ctx,
      `Siswa ${student.name} tidak dapat dihapus karena sudah memiliki riwayat presensi. Nonaktifkan saja datanya.`,
    );
  }
  const { error } = await ctx.db.from('students').delete().eq('id', studentId);
  if (error) throw new Error(error.message);
  await removeStoredMedia(ctx, student.photo_path);
  return flashSuccess(ctx, `Siswa ${student.name} berhasil dihapus.`);
}

// =====================================================================
// Aturan jam presensi
// =====================================================================

/** POST /attendance-rules (buat atau perbarui aturan untuk target + hari yang sama). */
export async function storeRuleAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);

  const targetType = text(data, 'target_type');
  const dayRaw = data.day_of_week;
  const dayOfWeek = dayRaw === '' || dayRaw === null || dayRaw === undefined ? null : intOrNull(dayRaw);
  const checkIn = text(data, 'check_in_time');
  const tolerance = intOrNull(data.late_tolerance_minutes);
  const cutoff = text(data, 'check_in_cutoff_time');
  const checkOutStart = text(data, 'check_out_start_time');

  const errors: Record<string, string> = {};
  if (targetType === '') errors.target_type = 'Sasaran aturan wajib dipilih.';
  else if (targetType !== 'teacher' && targetType !== 'student') errors.target_type = 'Sasaran aturan tidak valid.';
  if (dayRaw !== '' && dayRaw !== null && dayRaw !== undefined && (dayOfWeek === null || dayOfWeek < 1 || dayOfWeek > 7)) {
    errors.day_of_week = 'Hari tidak valid.';
  }
  if (checkIn === '') errors.check_in_time = 'Jam masuk wajib diisi.';
  else if (!isHHmm(checkIn)) errors.check_in_time = 'Format jam masuk tidak valid.';
  if (tolerance === null || tolerance < 0 || tolerance > 120) {
    errors.late_tolerance_minutes = 'Toleransi keterlambatan harus antara 0 sampai 120 menit.';
  }
  if (cutoff === '') errors.check_in_cutoff_time = 'Batas akhir absen masuk wajib diisi.';
  else if (!isHHmm(cutoff)) errors.check_in_cutoff_time = 'Format batas akhir absen masuk tidak valid.';
  else if (isHHmm(checkIn) && timeToMinutes(cutoff) <= timeToMinutes(checkIn)) {
    errors.check_in_cutoff_time = 'Batas akhir absen masuk harus lebih besar dari jam masuk.';
  }
  if (checkOutStart === '') errors.check_out_start_time = 'Batas awal absen pulang wajib diisi.';
  else if (!isHHmm(checkOutStart)) errors.check_out_start_time = 'Format batas awal absen pulang tidak valid.';
  else if (isHHmm(checkIn) && timeToMinutes(checkOutStart) <= timeToMinutes(checkIn)) {
    errors.check_out_start_time = 'Batas awal absen pulang harus lebih besar dari jam masuk.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  const nowIso = NOW();
  let existingQuery = ctx.db.from('attendance_rules').select('id').eq('target_type', targetType);
  existingQuery = dayOfWeek === null ? existingQuery.is('day_of_week', null) : existingQuery.eq('day_of_week', dayOfWeek);
  const { data: existing, error: findErr } = await existingQuery.limit(1).maybeSingle();
  if (findErr) throw new Error(findErr.message);

  const fields = {
    check_in_time: checkIn,
    late_tolerance_minutes: tolerance,
    check_in_cutoff_time: cutoff,
    check_out_start_time: checkOutStart,
    updated_at: nowIso,
  };

  if (existing) {
    const { error } = await ctx.db.from('attendance_rules').update(fields).eq('id', (existing as { id: number }).id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await ctx.db.from('attendance_rules').insert({
      target_type: targetType,
      day_of_week: dayOfWeek,
      ...fields,
      created_at: nowIso,
    });
    if (error) throw new Error(error.message);
  }

  return flashSuccess(ctx, 'Aturan jam masuk & pulang berhasil disimpan.');
}

/** DELETE /attendance-rules/:id */
export async function destroyRuleAction(ctx: Ctx, ruleId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow<AttendanceRuleRow>(ctx, 'attendance_rules', ruleId, 'Aturan jam');
  const { error } = await ctx.db.from('attendance_rules').delete().eq('id', ruleId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Aturan jam berhasil dihapus.');
}

// =====================================================================
// Hari libur & Agenda Kalender
// =====================================================================

const CALENDAR_CATEGORIES = ['semester', 'mpls', 'asesmen', 'ujian', 'rapor', 'kegiatan'] as const;

async function validateHolidayInput(ctx: Ctx, data: Data, ignoreId: number | null) {
  const date = text(data, 'date');
  const rawEndDate = text(data, 'end_date');
  const endDate = rawEndDate === '' ? date : rawEndDate;
  const name = text(data, 'name');
  const description = text(data, 'description');
  const isNational = has(data, 'is_national') ? boolOr(data.is_national, true) : true;

  const errors: Record<string, string> = {};
  if (date === '') errors.date = 'Tanggal mulai wajib diisi.';
  else if (!validDateOnly(date)) errors.date = 'Format tanggal mulai tidak valid.';
  if (endDate !== '' && !validDateOnly(endDate)) errors.end_date = 'Format tanggal berakhir tidak valid.';
  else if (validDateOnly(date) && validDateOnly(endDate) && endDate < date) {
    errors.end_date = 'Tanggal berakhir tidak boleh sebelum tanggal mulai.';
  }
  if (name === '') errors.name = 'Nama hari libur wajib diisi.';
  else if (name.length > 150) errors.name = 'Nama hari libur maksimal 150 karakter.';
  if (description.length > 255) errors.description = 'Keterangan maksimal 255 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  let q = ctx.db.from('holidays').select('id, date, end_date').lte('date', endDate);
  if (ignoreId !== null) q = q.neq('id', ignoreId);
  const { data: candidates, error: dupErr } = await q;
  if (dupErr) throw new Error(dupErr.message);
  const overlap = ((candidates ?? []) as { id: number; date: string; end_date?: string | null }[]).some((h) => {
    const hEnd = h.end_date && h.end_date >= h.date ? h.end_date : h.date;
    return hEnd >= date;
  });
  if (overlap) {
    failure({ date: 'Rentang tanggal beririsan dengan hari libur yang sudah terdaftar.' });
  }

  return {
    date,
    end_date: endDate,
    name,
    description: description === '' ? null : description,
    is_national: isNational,
  };
}

/** POST /holidays */
export async function storeHolidayAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const input = await validateHolidayInput(ctx, data, null);
  const nowIso = NOW();
  const { error } = await ctx.db.from('holidays').insert({
    ...input,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) {
    if ((error as { code?: string }).code === '23505') failure({ date: 'Tanggal tersebut sudah terdaftar sebagai hari libur.' });
    throw new Error(error.message);
  }
  const range = input.end_date !== input.date ? `${input.date} s.d. ${input.end_date}` : input.date;
  return flashSuccess(ctx, `Hari libur ${input.name} (${range}) ditambahkan.`);
}

/** PUT /holidays/:id */
export async function updateHolidayAction(ctx: Ctx, holidayId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findRow<HolidayRow>(ctx, 'holidays', holidayId, 'Hari libur');
  const { data } = await readBody(ctx);
  const input = await validateHolidayInput(ctx, data, holidayId);
  const { error } = await ctx.db
    .from('holidays')
    .update({ ...input, updated_at: NOW() })
    .eq('id', holidayId);
  if (error) throw new Error(error.message);
  const range = input.end_date !== input.date ? `${input.date} s.d. ${input.end_date}` : input.date;
  return flashSuccess(ctx, `Hari libur ${input.name} (${range}) diperbarui.`);
}

/** DELETE /holidays/:id */
export async function destroyHolidayAction(ctx: Ctx, holidayId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findRow<HolidayRow>(ctx, 'holidays', holidayId, 'Hari libur');
  const { error } = await ctx.db.from('holidays').delete().eq('id', holidayId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Hari libur berhasil dihapus.');
}

function validateCalendarEventInput(data: Data) {
  const startDate = text(data, 'start_date');
  const rawEndDate = text(data, 'end_date');
  const endDate = rawEndDate === '' ? startDate : rawEndDate;
  const title = text(data, 'title');
  const category = text(data, 'category');
  const description = text(data, 'description');

  const errors: Record<string, string> = {};
  if (startDate === '') errors.start_date = 'Tanggal mulai wajib diisi.';
  else if (!validDateOnly(startDate)) errors.start_date = 'Format tanggal mulai tidak valid.';
  if (endDate !== '' && !validDateOnly(endDate)) errors.end_date = 'Format tanggal berakhir tidak valid.';
  else if (validDateOnly(startDate) && validDateOnly(endDate) && endDate < startDate) {
    errors.end_date = 'Tanggal berakhir tidak boleh sebelum tanggal mulai.';
  }
  if (title === '') errors.title = 'Judul agenda wajib diisi.';
  else if (title.length > 150) errors.title = 'Judul agenda maksimal 150 karakter.';
  if (!CALENDAR_CATEGORIES.includes(category as (typeof CALENDAR_CATEGORIES)[number])) {
    errors.category = 'Kategori agenda tidak valid.';
  }
  if (description.length > 500) errors.description = 'Deskripsi maksimal 500 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  return {
    start_date: startDate,
    end_date: endDate,
    title,
    category,
    description: description === '' ? null : description,
  };
}

/** POST /calendar-events */
export async function storeCalendarEventAction(ctx: Ctx): Promise<Response> {
  const actor = await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const input = validateCalendarEventInput(data);
  const activeYear = await activeAcademicYearRow(ctx.db);
  const nowIso = NOW();
  const { error } = await ctx.db.from('calendar_events').insert({
    ...input,
    source: actor.role === 'admin' ? 'Manual Admin' : 'Waka Kurikulum',
    academic_year: (activeYear as { name?: string } | null)?.name ?? null,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  const range = input.end_date !== input.start_date ? `${input.start_date} s.d. ${input.end_date}` : input.start_date;
  return flashSuccess(ctx, `Agenda ${input.title} (${range}) ditambahkan.`);
}

/** PUT /calendar-events/:id */
export async function updateCalendarEventAction(ctx: Ctx, eventId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findRow<CalendarEventRow>(ctx, 'calendar_events', eventId, 'Agenda kalender');
  const { data } = await readBody(ctx);
  const input = validateCalendarEventInput(data);
  const { error } = await ctx.db
    .from('calendar_events')
    .update({ ...input, updated_at: NOW() })
    .eq('id', eventId);
  if (error) throw new Error(error.message);
  const range = input.end_date !== input.start_date ? `${input.start_date} s.d. ${input.end_date}` : input.start_date;
  return flashSuccess(ctx, `Agenda ${input.title} (${range}) diperbarui.`);
}

/** DELETE /calendar-events/:id */
export async function destroyCalendarEventAction(ctx: Ctx, eventId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findRow<CalendarEventRow>(ctx, 'calendar_events', eventId, 'Agenda kalender');
  const { error } = await ctx.db.from('calendar_events').delete().eq('id', eventId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Agenda kalender berhasil dihapus.');
}

// =====================================================================
// Mata Pelajaran
// =====================================================================

function validateSubjectInput(data: Data) {
  const curriculum = text(data, 'curriculum') || 'Kurikulum Merdeka';
  const name = text(data, 'name');
  const groupName = text(data, 'group_name') || 'Umum';
  const major = text(data, 'major') || 'UMUM';
  const jjm = intOrNull(data.jjm);

  const errors: Record<string, string> = {};
  if (curriculum.length > 80) errors.curriculum = 'Nama kurikulum maksimal 80 karakter.';
  if (name === '') errors.name = 'Nama mata pelajaran wajib diisi.';
  else if (name.length > 120) errors.name = 'Nama mata pelajaran maksimal 120 karakter.';
  if (groupName.length > 60) errors.group_name = 'Kelompok maksimal 60 karakter.';
  if (major.length > 60) errors.major = 'Jurusan maksimal 60 karakter.';
  if (jjm === null || jjm < 1 || jjm > 24) errors.jjm = 'JJM harus berupa angka antara 1 sampai 24.';
  if (Object.keys(errors).length > 0) failure(errors);

  return {
    curriculum,
    name,
    group_name: groupName,
    major,
    jjm: jjm as number,
  };
}

/** POST /subjects */
export async function storeSubjectAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);
  const input = validateSubjectInput(data);
  const nowIso = NOW();
  const { error } = await ctx.db.from('subjects').insert({
    ...input,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Mata pelajaran ${input.name} berhasil ditambahkan.`);
}

/** PUT /subjects/:id */
export async function updateSubjectAction(ctx: Ctx, subjectId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow<SubjectRow>(ctx, 'subjects', subjectId, 'Mata pelajaran');
  const { data } = await readBody(ctx);
  const input = validateSubjectInput(data);
  const { error } = await ctx.db
    .from('subjects')
    .update({ ...input, updated_at: NOW() })
    .eq('id', subjectId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Mata pelajaran ${input.name} berhasil diperbarui.`);
}

/** DELETE /subjects/:id */
export async function destroySubjectAction(ctx: Ctx, subjectId: number): Promise<Response> {
  await requireUser(ctx, ['admin']);
  await findRow<SubjectRow>(ctx, 'subjects', subjectId, 'Mata pelajaran');
  const { error } = await ctx.db.from('subjects').delete().eq('id', subjectId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Mata pelajaran berhasil dihapus.');
}
