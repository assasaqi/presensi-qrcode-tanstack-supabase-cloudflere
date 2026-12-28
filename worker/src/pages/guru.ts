import { activeAcademicYearRow, getSetting, HttpError, type Ctx } from '../context';
import { selectAll } from '../db';
import { serializeAttendance, serializeRule, serializeTeacher } from '../serialize';
import { monthRange, nowInTz, sanitizeMonth } from '../time';
import type { AttendanceRow, AttendanceRuleRow, TeacherRow, TeachingScheduleRow } from '../types';
import { baseProps } from './shared';

export async function resolveGuruTeacher(ctx: Ctx): Promise<TeacherRow> {
  const user = ctx.user!;
  if (!user.teacher_id) throw new HttpError(403, 'Akun guru belum dihubungkan dengan data guru.');
  const { data } = await ctx.db.from('teachers').select('*').eq('id', user.teacher_id).maybeSingle();
  if (!data) throw new HttpError(403, 'Akun guru belum dihubungkan dengan data guru.');
  return data as TeacherRow;
}

export function serializeScheduleRow(row: TeachingScheduleRow) {
  return {
    id: Number(row.id),
    dayOfWeek: Number(row.day_of_week),
    mapel: row.mapel,
    kelas: row.kelas ?? '',
    jamKe: row.jam_ke ?? '',
    keterangan: row.keterangan ?? '',
  };
}

export async function renderGuru(ctx: Ctx, tab: 'daily' | 'schedule'): Promise<Record<string, unknown>> {
  const teacher = await resolveGuruTeacher(ctx);
  const setting = await getSetting(ctx);
  const tz = setting.timezone || 'Asia/Jakarta';
  const now = nowInTz(tz);
  const today = now.date;

  const url = new URL(ctx.url.pathname + ctx.url.search, 'http://local');
  const selectedMonth = sanitizeMonth(url.searchParams.get('month'), today.slice(0, 7));
  const { start, end } = monthRange(selectedMonth);

  const activeYear = await activeAcademicYearRow(ctx.db);
  const [todayRes, monthAttendances, schedules, rulesRes] = await Promise.all([
    ctx.db
      .from('attendances')
      .select('*')
      .eq('attendable_type', 'teacher')
      .eq('attendable_id', teacher.id)
      .eq('date', today)
      .limit(1)
      .maybeSingle(),
    selectAll<AttendanceRow>(() =>
      ctx.db
        .from('attendances')
        .select('*')
        .eq('attendable_type', 'teacher')
        .eq('attendable_id', teacher.id)
        .gte('date', start)
        .lte('date', end)
        .order('date', { ascending: false })
        .order('id', { ascending: false }) as never,
    ),
    selectAll<TeachingScheduleRow>(() => {
      let q = ctx.db.from('teaching_schedules').select('*').eq('teacher_id', teacher.id).order('day_of_week').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
  ]);

  const base = await baseProps(ctx);
  return {
    ...base,
    activeReportTab: tab,
    teachingSchedules: schedules.map(serializeScheduleRow),
    attendanceRules: ((rulesRes.data ?? []) as AttendanceRuleRow[]).map(serializeRule),
    today,
    teacher: serializeTeacher(teacher, false),
    filters: { month: selectedMonth },
    todayAttendance: todayRes.data ? serializeAttendance(todayRes.data as AttendanceRow) : null,
    monthAttendances: monthAttendances.map(serializeAttendance),
  };
}

export async function renderGuruCard(ctx: Ctx): Promise<Record<string, unknown>> {
  const teacher = await resolveGuruTeacher(ctx);
  const base = await baseProps(ctx);
  return {
    ...base,
    teacher: serializeTeacher(teacher, true),
  };
}
