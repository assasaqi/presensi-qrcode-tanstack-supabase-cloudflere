import { activeAcademicYearRow, getSetting, type Ctx } from './context';
import { findHolidayOnDate } from './holiday';
import { nowInTz } from './time';
import type {
  AttendanceRow,
  AttendanceRuleRow,
  AuthUser,
  SchoolSettingRow,
  StudentRow,
  TeacherRow,
} from './types';
import { operationalDays } from './pages/shared';

export interface ScanResult {
  ok: boolean;
  httpStatus: number;
  code: string;
  tone: 'ok' | 'warn' | 'info' | 'err';
  headline: string;
  message: string;
  actionType?: 'check_in' | 'check_out';
  entityName?: string;
  entityRoleLabel?: string;
  entityType?: 'teacher' | 'student';
  scanTime: string;
  status?: string;
}

interface ErrorOpts {
  entityName?: string;
  entityRoleLabel?: string;
  entityType?: 'teacher' | 'student';
  status?: string;
}

function errorResult(
  httpStatus: number,
  code: string,
  tone: 'ok' | 'warn' | 'info' | 'err',
  headline: string,
  message: string,
  scanTime: string,
  opts: ErrorOpts = {},
): ScanResult {
  const result: ScanResult = { ok: false, httpStatus, code, tone, headline, message, scanTime };
  if (opts.entityName !== undefined) result.entityName = opts.entityName;
  if (opts.entityRoleLabel !== undefined) result.entityRoleLabel = opts.entityRoleLabel;
  if (opts.entityType !== undefined) result.entityType = opts.entityType;
  if (opts.status !== undefined) result.status = opts.status;
  return result;
}

export function normalizeHis(hhmm: string): string {
  const parts = hhmm.trim().split(':');
  const h = (parts[0] ?? '00').padStart(2, '0');
  const m = (parts[1] ?? '00').padStart(2, '0');
  const sec = (parts[2] ?? '00').padStart(2, '0');
  return `${h}:${m}:${sec}`;
}

export function addMinutesToTime(hhmm: string, minutesToAdd: number): string {
  const parts = hhmm.trim().split(':');
  const total = (Number(parts[0] ?? 0) || 0) * 60 + (Number(parts[1] ?? 0) || 0) + minutesToAdd;
  const h = String(Math.floor(total / 60)).padStart(2, '0');
  const m = String(total % 60).padStart(2, '0');
  return `${h}:${m}:59`;
}

function ucfirst(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** State machine pemindaian QR (10 langkah) — port dari AttendanceScanService Laravel. */
export async function processScan(
  ctx: Ctx,
  rawToken: string,
  actor: AuthUser | null,
  retry = 0,
): Promise<{ httpStatus: number; body: ScanResult }> {
  const db = ctx.db;
  const token = rawToken.trim();
  const setting: SchoolSettingRow = await getSetting(ctx);
  const timezone = setting.timezone || 'Asia/Jakarta';
  const now = nowInTz(timezone);
  const dbNow = now.utcIso;
  const dbNowMs = new Date(dbNow).getTime();
  const today = now.date;
  const currentTime = now.time;
  const dayOfWeek = now.isoDay;

  const activeYear = await activeAcademicYearRow(db);

  // Langkah 1: identifikasi entitas dari token QR
  const teacherRes = await db.from('teachers').select('*').eq('qr_token', token).maybeSingle();
  const teacher = (teacherRes.data as TeacherRow | null) ?? null;
  let student: StudentRow | null = null;
  let className: string | null = null;
  if (!teacher) {
    let studentQ = db.from('students').select('*').eq('qr_token', token);
    if (activeYear) studentQ = studentQ.eq('academic_year_id', activeYear.id);
    const studentRes = await studentQ.limit(1).maybeSingle();
    student = (studentRes.data as StudentRow | null) ?? null;
    if (student) {
      const cls = await db.from('classes').select('name').eq('id', student.class_id).maybeSingle();
      className = (cls.data?.name as string | undefined) ?? null;
    }
  }

  if (!teacher && !student) {
    return {
      httpStatus: 404,
      body: errorResult(404, 'INVALID_TOKEN', 'err', 'QR Tidak Dikenali', 'Kartu QR tidak terdaftar di data madrasah.', currentTime),
    };
  }

  const entityType: 'teacher' | 'student' = teacher ? 'teacher' : 'student';
  const entity = teacher ?? student!;
  const entityName = entity.name;
  const entityId = Number(entity.id);
  const entityRoleLabel = teacher ? teacher.position || 'Guru' : `Siswa${className ? ` · ${className}` : ''}`;
  const base: ErrorOpts = { entityName, entityRoleLabel, entityType };

  const isStudentPicketOnly =
    Boolean(actor) && actor!.role !== 'admin' && actor!.role !== 'piket' && actor!.isStudentPicketToday;
  if (isStudentPicketOnly && entityType !== 'student') {
    return {
      httpStatus: 403,
      body: errorResult(
        403,
        'STUDENT_ONLY_PICKET',
        'err',
        'Khusus Presensi Siswa',
        'Tugas piket Anda hanya untuk memindai kartu QR siswa.',
        currentTime,
        base,
      ),
    };
  }

  // Langkah 2: status aktif
  if (!entity.is_active) {
    return {
      httpStatus: 403,
      body: errorResult(403, 'INACTIVE_ENTITY', 'err', 'Akun Nonaktif', 'Akun ini nonaktif. Hubungi admin madrasah.', currentTime, base),
    };
  }

  // Langkah 3: hari libur, hari operasional, aturan jam
  const holiday = await findHolidayOnDate(db, today);
  if (holiday) {
    return {
      httpStatus: 422,
      body: errorResult(422, 'HOLIDAY', 'err', 'Hari Libur', `Madrasah libur: ${holiday.name}.`, currentTime, base),
    };
  }

  if (!operationalDays(setting).includes(dayOfWeek)) {
    return {
      httpStatus: 422,
      body: errorResult(422, 'NON_OPERATIONAL_DAY', 'err', 'Bukan Hari Madrasah', 'Presensi tidak dibuka hari ini.', currentTime, base),
    };
  }

  let rule: AttendanceRuleRow | null = null;
  const specificRule = await db.from('attendance_rules').select('*').eq('target_type', entityType).eq('day_of_week', dayOfWeek).limit(1).maybeSingle();
  if (specificRule.data) {
    rule = specificRule.data as AttendanceRuleRow;
  } else {
    const defaultRule = await db.from('attendance_rules').select('*').eq('target_type', entityType).is('day_of_week', null).limit(1).maybeSingle();
    rule = (defaultRule.data as AttendanceRuleRow | null) ?? null;
  }

  if (!rule) {
    return {
      httpStatus: 422,
      body: errorResult(422, 'RULE_NOT_FOUND', 'err', 'Jam Presensi Belum Diatur', 'Jam presensi belum diatur. Hubungi admin madrasah.', currentTime, base),
    };
  }

  // Langkah 3b: jika sekolah/guru sudah memakai jadwal mengajar, tolak scan guru di hari tanpa jadwal mengajar/piket.
  if (entityType === 'teacher') {
    let teachQ = db.from('teaching_schedules').select('id, day_of_week').eq('teacher_id', entityId);
    if (activeYear) teachQ = teachQ.eq('academic_year_id', activeYear.id);
    const anyTeachRes = await teachQ;
    const anyTeachRows = (anyTeachRes.data ?? []) as { id: number; day_of_week: number }[];
    if (anyTeachRows.length > 0) {
      const hasTeachToday = anyTeachRows.some((r) => Number(r.day_of_week) === dayOfWeek);
      if (!hasTeachToday) {
        let picketQ = db
          .from('teacher_picket_schedules')
          .select('id')
          .eq('teacher_id', entityId)
          .eq('day_of_week', dayOfWeek);
        if (activeYear) picketQ = picketQ.eq('academic_year_id', activeYear.id);
        const picketTodayRes = await picketQ.limit(1).maybeSingle();
        if (!picketTodayRes.data) {
          return {
            httpStatus: 422,
            body: errorResult(
              422,
              'NO_TEACHING_SCHEDULE',
              'warn',
              'Tidak Ada Jadwal Hari Ini',
              'Guru tidak memiliki jadwal mengajar atau piket pada hari ini.',
              currentTime,
              base,
            ),
          };
        }
      }
    }
  }

  // Langkah 4-10
  const existingRes = await db
    .from('attendances')
    .select('*')
    .eq('date', today)
    .eq('attendable_type', entityType)
    .eq('attendable_id', entityId)
    .limit(1)
    .maybeSingle();
  const existing = existingRes.data as AttendanceRow | null;

  // Langkah 4: konflik dengan Sakit / Izin / Dinas
  if (existing && ['sakit', 'izin', 'dinas'].includes(existing.status)) {
    return {
      httpStatus: 409,
      body: errorResult(
        409,
        'STATUS_CONFLICT',
        'warn',
        `Sudah Tercatat ${ucfirst(existing.status)}`,
        'Status kehadiran hari ini sudah diisi. Hubungi admin untuk mengubah.',
        currentTime,
        { ...base, status: existing.status },
      ),
    };
  }

  // Langkah 5: check-in (belum ada catatan ATAU masih berstatus alpa)
  if (!existing || existing.status === 'alpa') {
    const cutoffTime = normalizeHis(rule.check_in_cutoff_time);
    if (currentTime > cutoffTime) {
      return {
        httpStatus: 422,
        body: errorResult(
          422,
          'CUTOFF_EXCEEDED',
          'err',
          'Melewati Batas Absen Masuk',
          `Absen masuk ditutup pukul ${rule.check_in_cutoff_time}.`,
          currentTime,
          base,
        ),
      };
    }

    const deadline = addMinutesToTime(rule.check_in_time, Number(rule.late_tolerance_minutes));
    const newStatus: 'hadir' | 'terlambat' = currentTime <= deadline ? 'hadir' : 'terlambat';
    let overrodeAlpa = false;

    if (existing && existing.status === 'alpa') {
      overrodeAlpa = true;
      const oldValues = { status: existing.status, check_in: existing.check_in, notes: existing.notes };
      const updated = await db
        .from('attendances')
        .update({
          check_in: currentTime,
          last_scanned_at: dbNow,
          status: newStatus,
          notes: existing.notes || 'Hadir (menggantikan status Alpa otomatis)',
          recorded_by: existing.recorded_by ?? actor?.id ?? null,
          updated_by: actor?.id ?? null,
        })
        .eq('id', existing.id)
        .eq('status', 'alpa')
        .select('id');
      if (updated.error) throw new Error(updated.error.message);
      if (!updated.data || updated.data.length === 0) {
        if (retry < 1) return processScan(ctx, rawToken, actor, retry + 1);
        return {
          httpStatus: 409,
          body: errorResult(409, 'STATUS_CONFLICT', 'warn', 'Data Baru Saja Berubah', 'Silakan pindai ulang kartu QR.', currentTime, base),
        };
      }
      const logRes = await db.from('attendance_logs').insert({
        attendance_id: existing.id,
        actor_id: actor?.id ?? null,
        action: 'alpa_override',
        old_values: oldValues,
        new_values: { status: newStatus, check_in: currentTime },
        reason: 'Override otomatis saat pemindaian QR',
        created_at: dbNow,
      });
      if (logRes.error) throw new Error(logRes.error.message);
    } else {
      const insertRes = await db.from('attendances').insert({
        date: today,
        attendable_type: entityType,
        attendable_id: entityId,
        check_in: currentTime,
        check_out: null,
        last_scanned_at: dbNow,
        status: newStatus,
        notes: null,
        recorded_by: actor?.id ?? null,
        created_at: dbNow,
        updated_at: dbNow,
      });
      if (insertRes.error) {
        const code = (insertRes.error as { code?: string }).code;
        if (code === '23505' && retry < 1) return processScan(ctx, rawToken, actor, retry + 1);
        throw new Error(insertRes.error.message);
      }
    }

    const headline = newStatus === 'hadir' ? 'Presensi Masuk Berhasil' : 'Presensi Masuk Terlambat';
    const message = overrodeAlpa ? `Tercatat ${newStatus}, menggantikan status Alpa.` : 'Kehadiran berhasil dicatat.';
    return {
      httpStatus: 200,
      body: {
        ok: true,
        httpStatus: 200,
        code: 'CHECK_IN_SUCCESS',
        tone: newStatus === 'terlambat' ? 'warn' : 'ok',
        headline,
        message,
        actionType: 'check_in',
        entityName,
        entityRoleLabel,
        entityType,
        scanTime: currentTime,
        status: newStatus,
      },
    };
  }

  // Langkah 6: cooldown
  if (existing.last_scanned_at) {
    const lastMs = new Date(existing.last_scanned_at).getTime();
    const elapsedMinutes = (dbNowMs - lastMs) / 60000;
    const cooldown = Math.max(0, Number(setting.scan_cooldown_minutes) || 0);
    if (elapsedMinutes < cooldown) {
      const remaining = Math.max(1, Math.ceil(cooldown - elapsedMinutes));
      return {
        httpStatus: 429,
        body: errorResult(429, 'COOLDOWN_ACTIVE', 'warn', 'Tunggu Sebentar', `Baru saja memindai QR. Tunggu ${remaining} menit lagi.`, currentTime, {
          ...base,
          status: existing.status,
        }),
      };
    }
  }

  // Langkah 7: sudah absen pulang
  if (existing.check_out !== null) {
    return {
      httpStatus: 409,
      body: errorResult(
        409,
        'ALREADY_CHECKED_OUT',
        'warn',
        'Sudah Absen Pulang',
        `Absen pulang sudah tercatat pukul ${String(existing.check_out).slice(0, 5)}.`,
        currentTime,
        { ...base, status: existing.status },
      ),
    };
  }

  // Langkah 8: belum waktunya pulang
  const checkOutStart = normalizeHis(rule.check_out_start_time);
  if (currentTime < checkOutStart) {
    return {
      httpStatus: 422,
      body: errorResult(
        422,
        'BEFORE_CHECKOUT_TIME',
        'warn',
        'Belum Waktunya Pulang',
        `Absen pulang dibuka mulai pukul ${rule.check_out_start_time}.`,
        currentTime,
        { ...base, status: existing.status },
      ),
    };
  }

  // Langkah 9-10: catat pulang
  const outRes = await db
    .from('attendances')
    .update({ check_out: currentTime, last_scanned_at: dbNow, updated_by: actor?.id ?? null, updated_at: dbNow })
    .eq('id', existing.id)
    .is('check_out', null)
    .select('id');
  if (outRes.error) throw new Error(outRes.error.message);
  if (!outRes.data || outRes.data.length === 0) {
    if (retry < 1) return processScan(ctx, rawToken, actor, retry + 1);
    return {
      httpStatus: 409,
      body: errorResult(
        409,
        'ALREADY_CHECKED_OUT',
        'warn',
        'Sudah Absen Pulang',
        `Absen pulang sudah tercatat pukul ${String(existing.check_out ?? currentTime).slice(0, 5)}.`,
        currentTime,
        { ...base, status: existing.status },
      ),
    };
  }

  return {
    httpStatus: 200,
    body: {
      ok: true,
      httpStatus: 200,
      code: 'CHECK_OUT_SUCCESS',
      tone: 'info',
      headline: 'Presensi Pulang Berhasil',
      message: 'Absen pulang berhasil dicatat.',
      actionType: 'check_out',
      entityName,
      entityRoleLabel,
      entityType,
      scanTime: currentTime,
      status: existing.status,
    },
  };
}
