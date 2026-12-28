import { generateForDate } from '../alpa';
import { activeAcademicYearRow, getSetting, HttpError, jsonResponse, requireUser, type Ctx } from '../context';
import { selectAll } from '../db';
import { findHolidayOnDate } from '../holiday';
import { distanceMetersTo, hasConfiguredLocation, verifyActorLocation } from '../location';
import { getTodayAttendances } from '../pages/kiosk';
import { loadClasses, mapClass, operationalDays } from '../pages/shared';
import { serializeAttendance, serializeStudent } from '../serialize';
import { processScan } from '../scan';
import { isoDayFromDate, nowInTz, parseIsoDate } from '../time';
import type { AttendanceRow, SchoolSettingRow, StudentRow, TeacherRow } from '../types';
import { failure, intOrNull, readBody, text } from '../validate';
import { flashError, flashSuccess, flashWarning, respondBack } from './respond';

const MAX_TEXT_BYTES = (s: string) => s.length; // panjang karakter (cukup untuk validasi max)

function validDate(value: string): boolean {
  return parseIsoDate(value) !== null;
}

/** Aksi laporan harian hanya boleh dilakukan pada hari masuk berjalan (bukan hari libur/lewat). */
async function assertActiveSchoolDayAction(
  ctx: Ctx,
  setting: SchoolSettingRow,
  targetDate: string,
  today: string,
  field = 'attendance',
): Promise<void> {
  if (targetDate !== today) {
    const msg =
      targetDate < today
        ? 'Tombol aksi dinonaktifkan karena tanggal sudah lewat.'
        : 'Tombol aksi hanya aktif pada hari masuk berjalan.';
    failure({ [field]: msg }, msg);
  }
  const holiday = await findHolidayOnDate(ctx.db, targetDate);
  if (holiday) {
    const msg = `Tidak dapat mengubah kehadiran pada hari libur (${holiday.name}).`;
    failure({ [field]: msg }, msg);
  }
  if (!operationalDays(setting).includes(isoDayFromDate(targetDate))) {
    const msg = 'Tidak dapat mengubah kehadiran pada hari non-operasional.';
    failure({ [field]: msg }, msg);
  }
}

/** POST /attendances/manual */
export async function storeManualAction(ctx: Ctx): Promise<Response> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const { data } = await readBody(ctx);

  const date = text(data, 'date');
  const attendableType = text(data, 'attendable_type');
  const attendableId = intOrNull(data.attendable_id);
  const status = text(data, 'status');
  const notes = text(data, 'notes');
  const reason = text(data, 'reason');

  const errors: Record<string, string> = {};
  if (date === '') errors.date = 'Tanggal wajib diisi.';
  else if (!validDate(date)) errors.date = 'Format tanggal tidak valid.';
  if (attendableType === '') errors.attendable_type = 'Jenis personel wajib dipilih.';
  else if (attendableType !== 'teacher' && attendableType !== 'student') errors.attendable_type = 'Jenis personel tidak valid.';
  if (attendableId === null) errors.attendable_id = 'Personel wajib dipilih.';
  if (status === '') errors.status = 'Status wajib dipilih.';
  else if (!['sakit', 'izin', 'dinas', 'alpa'].includes(status)) errors.status = 'Status tidak valid.';
  if (MAX_TEXT_BYTES(notes) > 500) errors.notes = 'Keterangan maksimal 500 karakter.';
  if (MAX_TEXT_BYTES(reason) > 500) errors.reason = 'Alasan maksimal 500 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  const isStudentPicketOnly = !['admin', 'piket'].includes(user.role) && user.isStudentPicketToday;
  const isWaliOnly = user.role === 'wali_kelas' && !isStudentPicketOnly;

  if (isStudentPicketOnly && attendableType !== 'student') {
    failure(
      { attendable_type: 'Guru piket kehadiran siswa hanya dapat menginput absensi siswa.' },
      'Guru piket kehadiran siswa hanya dapat menginput absensi siswa.',
    );
  }
  if (isWaliOnly) {
    if (attendableType !== 'student') {
      failure({ attendable_type: 'Wali kelas hanya dapat menginput absensi siswa perwaliannya.' }, 'Wali kelas hanya dapat menginput absensi siswa perwaliannya.');
    }
    if (status !== 'sakit' && status !== 'izin') {
      failure({ status: 'Wali kelas hanya berwenang menginput status Sakit atau Izin.' }, 'Wali kelas hanya berwenang menginput status Sakit atau Izin.');
    }
  }
  if (status === 'dinas' && attendableType !== 'teacher') {
    failure({ status: 'Status Dinas Luar hanya berlaku untuk Guru.' });
  }
  if (!isWaliOnly) {
    await assertActiveSchoolDayAction(ctx, setting, date, today, 'date');
  }

  let entity: { id: number; name: string; is_active: boolean; class_id?: number };
  if (attendableType === 'teacher') {
    const { data: row, error } = await ctx.db.from('teachers').select('*').eq('id', attendableId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) failure({ attendable_id: 'Guru tidak ditemukan.' }, 'Data guru tidak ditemukan.');
    const t = row as TeacherRow;
    entity = { id: Number(t.id), name: t.name, is_active: Boolean(t.is_active) };
  } else {
    const { data: row, error } = await ctx.db.from('students').select('*').eq('id', attendableId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) failure({ attendable_id: 'Siswa tidak ditemukan.' }, 'Data siswa tidak ditemukan.');
    const s = row as StudentRow;
    if (isWaliOnly && !user.homeroomClassIds.includes(Number(s.class_id))) {
      failure({ attendable_id: 'Siswa bukan anggota kelas perwalian Anda pada tahun ajaran aktif.' }, 'Siswa bukan anggota kelas perwalian Anda pada tahun ajaran aktif.');
    }
    entity = { id: Number(s.id), name: s.name, is_active: Boolean(s.is_active), class_id: Number(s.class_id) };
  }

  if (!entity.is_active) {
    return flashError(ctx, `${entity.name} berstatus nonaktif.`);
  }

  if (['sakit', 'izin', 'dinas'].includes(status) && notes.trim() === '') {
    failure({ notes: 'Keterangan wajib diisi untuk status Sakit, Izin, atau Dinas Luar.' });
  }

  const { data: existingRow, error: existingErr } = await ctx.db
    .from('attendances')
    .select('*')
    .eq('date', date)
    .eq('attendable_type', attendableType)
    .eq('attendable_id', attendableId)
    .limit(1)
    .maybeSingle();
  if (existingErr) throw new Error(existingErr.message);
  const existing = existingRow as AttendanceRow | null;
  const alreadyMessage = `${entity.name} sudah memiliki catatan absensi (${existing?.status ?? ''}) pada tanggal ${date}. Gunakan koreksi admin jika ingin mengubah.`;
  if (existing) return flashError(ctx, alreadyMessage);

  const nowIso = new Date().toISOString();
  const notesValue = notes === '' ? null : notes;
  const { data: inserted, error: insertErr } = await ctx.db
    .from('attendances')
    .insert({
      date,
      attendable_type: attendableType,
      attendable_id: attendableId,
      status,
      notes: notesValue,
      recorded_by: user.id,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('id')
    .single();
  if (insertErr) {
    if ((insertErr as { code?: string }).code === '23505') return flashError(ctx, alreadyMessage);
    throw new Error(insertErr.message);
  }

  const { error: logErr } = await ctx.db.from('attendance_logs').insert({
    attendance_id: Number((inserted as { id: number }).id),
    actor_id: user.id,
    action: 'manual_create',
    old_values: null,
    new_values: { status, notes: notesValue },
    reason: reason || 'Input ketidakhadiran manual',
    created_at: nowIso,
  });
  if (logErr) throw new Error(logErr.message);

  return flashSuccess(ctx, `Status ${status} untuk ${entity.name} berhasil disimpan.`);
}

/** PUT /attendances/:id */
export async function updateCorrectionAction(ctx: Ctx, attendanceId: number): Promise<Response> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const { data: row, error } = await ctx.db.from('attendances').select('*').eq('id', attendanceId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) failure({ attendance: 'Catatan kehadiran tidak ditemukan.' }, 'Catatan kehadiran tidak ditemukan.');
  const attendance = row as AttendanceRow;
  if (!['admin', 'piket'].includes(user.role) && attendance.attendable_type !== 'student') {
    throw new HttpError(403, 'Guru piket kehadiran siswa hanya berwenang mengelola kehadiran siswa.');
  }

  await assertActiveSchoolDayAction(ctx, setting, attendance.date, today, 'attendance');

  const { data } = await readBody(ctx);
  const status = text(data, 'status');
  const checkIn = text(data, 'check_in');
  const checkOut = text(data, 'check_out');
  const notes = text(data, 'notes');
  const reason = text(data, 'reason');

  const errors: Record<string, string> = {};
  if (status === '') errors.status = 'Status wajib dipilih.';
  else if (!['hadir', 'terlambat', 'sakit', 'izin', 'dinas', 'alpa'].includes(status)) errors.status = 'Status tidak valid.';
  if (checkIn.length > 8) errors.check_in = 'Format jam masuk tidak valid.';
  if (checkOut.length > 8) errors.check_out = 'Format jam keluar tidak valid.';
  if (notes.length > 500) errors.notes = 'Keterangan maksimal 500 karakter.';
  if (['sakit', 'izin', 'dinas'].includes(status) && notes.trim() === '') {
    errors.notes = 'Keterangan wajib diisi untuk status Sakit, Izin, atau Dinas Luar.';
  }
  if (reason === '') errors.reason = 'Alasan koreksi wajib diisi untuk jejak audit.';
  else if (reason.length < 3) errors.reason = 'Alasan koreksi minimal 3 karakter.';
  else if (reason.length > 500) errors.reason = 'Alasan koreksi maksimal 500 karakter.';
  if (Object.keys(errors).length > 0) failure(errors);

  if (status === 'dinas' && attendance.attendable_type !== 'teacher') {
    failure({ status: 'Status Dinas Luar hanya berlaku untuk Guru.' });
  }

  const nowIso = new Date().toISOString();
  const oldValues = {
    status: attendance.status,
    checkIn: attendance.check_in,
    checkOut: attendance.check_out,
    notes: attendance.notes,
  };
  const newCheckIn = checkIn === '' ? null : checkIn;
  const newCheckOut = checkOut === '' ? null : checkOut;
  const newNotes = notes === '' ? null : notes;

  const { error: updErr } = await ctx.db
    .from('attendances')
    .update({
      status,
      check_in: newCheckIn,
      check_out: newCheckOut,
      notes: newNotes,
      updated_by: user.id,
      updated_at: nowIso,
    })
    .eq('id', attendanceId);
  if (updErr) throw new Error(updErr.message);

  const { error: logErr } = await ctx.db.from('attendance_logs').insert({
    attendance_id: attendanceId,
    actor_id: user.id,
    action: 'admin_correction',
    old_values: oldValues,
    new_values: { status, checkIn: newCheckIn, checkOut: newCheckOut, notes: newNotes },
    reason,
    created_at: nowIso,
  });
  if (logErr) throw new Error(logErr.message);

  return flashSuccess(ctx, 'Koreksi data kehadiran berhasil disimpan dan dicatat ke Audit Log.');
}

/** PATCH /attendances/:id/notes */
export async function updateNotesAction(ctx: Ctx, attendanceId: number): Promise<Response> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const { data: row, error } = await ctx.db.from('attendances').select('*').eq('id', attendanceId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) failure({ attendance: 'Catatan kehadiran tidak ditemukan.' }, 'Catatan kehadiran tidak ditemukan.');
  const attendance = row as AttendanceRow;
  if (!['admin', 'piket'].includes(user.role) && attendance.attendable_type !== 'student') {
    throw new HttpError(403, 'Guru piket kehadiran siswa hanya berwenang mengelola kehadiran siswa.');
  }

  await assertActiveSchoolDayAction(ctx, setting, attendance.date, today, 'notes');

  const { data } = await readBody(ctx);
  const notes = text(data, 'notes');
  if (notes.length > 500) failure({ notes: 'Keterangan maksimal 500 karakter.' });

  if (['sakit', 'izin', 'dinas'].includes(attendance.status) && notes === '') {
    const label = attendance.status === 'sakit' ? 'Sakit' : attendance.status === 'izin' ? 'Izin' : 'Dinas Luar';
    failure({ notes: `Keterangan wajib diisi untuk status ${label}.` });
  }

  if (notes === (attendance.notes ?? '')) {
    return respondBack(ctx);
  }

  const nowIso = new Date().toISOString();
  const oldNotes = attendance.notes;
  const newNotes = notes === '' ? null : notes;
  const { error: updErr } = await ctx.db
    .from('attendances')
    .update({ notes: newNotes, updated_by: user.id, updated_at: nowIso })
    .eq('id', attendanceId);
  if (updErr) throw new Error(updErr.message);

  const { error: logErr } = await ctx.db.from('attendance_logs').insert({
    attendance_id: attendanceId,
    actor_id: user.id,
    action: 'admin_correction',
    old_values: { notes: oldNotes },
    new_values: { notes: newNotes },
    reason: 'Edit catatan kehadiran',
    created_at: nowIso,
  });
  if (logErr) throw new Error(logErr.message);

  return flashSuccess(ctx, 'Catatan kehadiran berhasil disimpan.');
}

/** POST /attendances/generate-absent */
export async function generateAbsentAction(ctx: Ctx): Promise<Response> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const { data } = await readBody(ctx);
  const rawDate = text(data, 'date');
  const errors: Record<string, string> = {};
  if (rawDate !== '' && !validDate(rawDate)) errors.date = 'Format tanggal tidak valid.';
  if (Object.keys(errors).length > 0) failure(errors);

  const targetDate = rawDate || today;
  await assertActiveSchoolDayAction(ctx, setting, targetDate, today, 'date');

  const result = await generateForDate(ctx.env, targetDate, user.id);
  if (result.skipped) {
    return flashWarning(ctx, `[${result.date}] ${result.reason ?? 'Dilewati.'}`);
  }
  return flashSuccess(
    ctx,
    `Berhasil menandai ${result.createdCount} personel tanpa catatan sebagai Alpa pada ${result.date}.`,
  );
}

/** POST /api/attendance/scan */
export async function scanAction(ctx: Ctx): Promise<Response> {
  const user = await requireUser(ctx, ['admin', 'piket'], { allowStudentPicket: true });
  const { data } = await readBody(ctx);
  const token = text(data, 'qr_token');
  const errors: Record<string, string> = {};
  if (token === '') errors.qr_token = 'Token QR wajib diisi.';
  else if (token.length > 128) errors.qr_token = 'Token QR maksimal 128 karakter.';
  if (Object.keys(errors).length > 0) {
    return jsonResponse(ctx, { message: Object.values(errors)[0], errors }, 422);
  }

  const setting = await getSetting(ctx);
  const locErr = verifyActorLocation(setting, user, data.latitude, data.longitude);
  if (locErr) {
    const headline =
      locErr.code === 'LOCATION_NOT_CONFIGURED'
        ? 'Lokasi Madrasah Belum Diatur'
        : locErr.code === 'LOCATION_OUT_OF_RANGE'
          ? 'Lokasi Di Luar Area Madrasah'
          : 'Lokasi GPS Diperlukan';
    return jsonResponse(
      ctx,
      {
        ok: false,
        httpStatus: 422,
        code: locErr.code,
        tone: 'err',
        headline,
        message: locErr.message,
        scanTime: nowInTz(setting.timezone).time,
      },
      422,
    );
  }

  const result = await processScan(ctx, token, user);
  return jsonResponse(ctx, result.body, result.httpStatus);
}

/** POST /api/location/verify */
export async function verifyLocationAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin', 'piket'], { allowStudentPicket: true });
  const { data } = await readBody(ctx);
  const lat = typeof data.latitude === 'number' ? data.latitude : Number(data.latitude);
  const lng = typeof data.longitude === 'number' ? data.longitude : Number(data.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return jsonResponse(ctx, { message: 'Koordinat lokasi tidak valid.', errors: { latitude: 'Koordinat tidak valid.' } }, 422);
  }

  const setting = await getSetting(ctx);
  const radius = Math.max(10, Number(setting.location_radius_meters) || 100);
  if (!hasConfiguredLocation(setting)) {
    return jsonResponse(ctx, {
      ok: false,
      status: 'not_configured',
      distanceMeters: null,
      radiusMeters: radius,
      message: 'Lokasi madrasah belum dikonfigurasi. Hubungi Super Admin untuk mengatur koordinat lokasi di Pengaturan.',
    });
  }

  const distance = Math.round(distanceMetersTo(setting, lat, lng) ?? 0);
  if (distance > radius) {
    return jsonResponse(ctx, {
      ok: false,
      status: 'out_of_range',
      distanceMeters: distance,
      radiusMeters: radius,
      message: `Lokasi Anda berada ${distance} m dari titik madrasah (batas radius ${radius} m). Petugas Piket hanya dapat mencatat presensi di area madrasah.`,
    });
  }

  return jsonResponse(ctx, {
    ok: true,
    status: 'ready',
    distanceMeters: distance,
    radiusMeters: radius,
    message: null,
  });
}

/** GET /api/attendance/today */
export async function todayAttendanceAction(ctx: Ctx): Promise<Response> {
  const user = await requireUser(ctx, ['admin', 'piket', 'wali_kelas'], { allowStudentPicket: true });
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const activeYear = await activeAcademicYearRow(ctx.db);
  const [rows, classes, students] = await Promise.all([
    getTodayAttendances(ctx, today, user),
    loadClasses(ctx, { withTeacher: false, activeYearOnly: true }),
    selectAll<StudentRow>(() => {
      let q = ctx.db.from('students').select('*').order('name').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
  ]);
  return jsonResponse(
    ctx,
    {
      today,
      attendances: rows.map(serializeAttendance),
      classes: classes.map((c) => mapClass(c, false)),
      students: students.map((s) => serializeStudent(s, false)),
    },
    200,
  );
}
