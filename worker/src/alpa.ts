import { activeAcademicYearRow } from './context';
import { getDb, chunk, selectAll } from './db';
import { findHolidayOnDate } from './holiday';
import { nowInTz, isoDayFromDate } from './time';
import { operationalDays } from './pages/shared';
import type { AttendanceRow, Env, SchoolSettingRow } from './types';

export interface AlpaResult {
  date: string;
  skipped: boolean;
  reason: string | null;
  createdCount: number;
}

/** Generate Alpa massal — port dari GenerateAlpaService Laravel. */
export async function generateForDate(env: Env, targetDate: string | null = null, actorId: number | null = null): Promise<AlpaResult> {
  const db = getDb(env);
  const settingRes = await db.from('school_settings').select('*').order('id').limit(1).maybeSingle();
  if (settingRes.error) throw new Error(settingRes.error.message);
  const setting = settingRes.data as SchoolSettingRow;
  const tz = setting?.timezone || 'Asia/Jakarta';
  const local = nowInTz(tz);
  const dateStr = targetDate ?? local.date;
  const isoDay = isoDayFromDate(dateStr);

  const holiday = await findHolidayOnDate(db, dateStr);
  if (holiday) {
    return { date: dateStr, skipped: true, reason: `Dilewati karena hari libur: ${holiday.name}`, createdCount: 0 };
  }

  if (!operationalDays(setting).includes(isoDay)) {
    return { date: dateStr, skipped: true, reason: 'Dilewati karena bukan hari operasional madrasah.', createdCount: 0 };
  }

  const activeYear = await activeAcademicYearRow(db);

  // Guru hanya wajib hadir (dan di-generate Alpa) jika punya jadwal mengajar di hari tersebut.
  const scheduleTeacherIds = await selectAll<{ teacher_id: number }>(() => {
    let q = db.from('teaching_schedules').select('teacher_id').eq('day_of_week', isoDay).order('teacher_id').order('id');
    if (activeYear) q = q.eq('academic_year_id', activeYear.id);
    return q as never;
  });
  const scheduledSet = new Set(scheduleTeacherIds.map((r) => Number(r.teacher_id)));

  const [existing, activeTeachers, activeStudents] = await Promise.all([
    selectAll<Pick<AttendanceRow, 'attendable_type' | 'attendable_id'>>(() =>
      db.from('attendances').select('attendable_type, attendable_id').eq('date', dateStr).order('id') as never,
    ),
    selectAll<{ id: number }>(() => db.from('teachers').select('id').eq('is_active', true).order('id') as never),
    selectAll<{ id: number }>(() => {
      let q = db.from('students').select('id').eq('is_active', true).order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
  ]);

  const existingTeachers = new Set(existing.filter((r) => r.attendable_type === 'teacher').map((r) => Number(r.attendable_id)));
  const existingStudents = new Set(existing.filter((r) => r.attendable_type === 'student').map((r) => Number(r.attendable_id)));

  const missingTeacherIds = activeTeachers.map((t) => Number(t.id)).filter((id) => scheduledSet.has(id) && !existingTeachers.has(id));
  const missingStudentIds = activeStudents.map((s) => Number(s.id)).filter((id) => !existingStudents.has(id));

  if (missingTeacherIds.length === 0 && missingStudentIds.length === 0) {
    return { date: dateStr, skipped: false, reason: null, createdCount: 0 };
  }

  const nowIso = new Date().toISOString();
  const attendanceRows = [
    ...missingTeacherIds.map((id) => ({
      date: dateStr,
      attendable_type: 'teacher' as const,
      attendable_id: id,
      status: 'alpa' as const,
      notes: 'Generate Alpa otomatis',
      recorded_by: actorId,
      created_at: nowIso,
      updated_at: nowIso,
    })),
    ...missingStudentIds.map((id) => ({
      date: dateStr,
      attendable_type: 'student' as const,
      attendable_id: id,
      status: 'alpa' as const,
      notes: 'Generate Alpa otomatis',
      recorded_by: actorId,
      created_at: nowIso,
      updated_at: nowIso,
    })),
  ];

  const insertedIds: number[] = [];
  for (const part of chunk(attendanceRows, 500)) {
    const res = await db
      .from('attendances')
      .upsert(part, { onConflict: 'date,attendable_type,attendable_id', ignoreDuplicates: true })
      .select('id');
    if (res.error) throw new Error(res.error.message);
    for (const row of (res.data ?? []) as { id: number }[]) insertedIds.push(Number(row.id));
  }

  for (const part of chunk(insertedIds, 500)) {
    const logRows = part.map((attendanceId) => ({
      attendance_id: attendanceId,
      actor_id: actorId,
      action: 'auto_alpa' as const,
      old_values: null,
      new_values: { status: 'alpa' },
      reason: 'Tutup buku harian tanpa pemindaian atau izin',
      created_at: nowIso,
    }));
    const res = await db.from('attendance_logs').insert(logRows);
    if (res.error) throw new Error(res.error.message);
  }

  return { date: dateStr, skipped: false, reason: null, createdCount: insertedIds.length };
}
