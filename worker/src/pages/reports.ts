import { activeAcademicYearRow, getSetting, type Ctx } from '../context';
import { selectAll } from '../db';
import { findHolidayOnDate, findHolidaysInRange } from '../holiday';
import {
  serializeAttendance,
  serializeHoliday,
  serializeLog,
  serializeStudent,
  serializeTeacher,
} from '../serialize';
import { isoDayFromDate, monthRange, nowInTz, sanitizeDate, sanitizeMonth } from '../time';
import type { AttendanceLogRow, AttendanceRow, StudentRow, TeacherRow } from '../types';
import { baseProps, loadClasses, loadTeachers, mapClass, operationalDays, type ClassWithTeacher } from './shared';

export async function renderReport(ctx: Ctx, tab: 'daily' | 'logs'): Promise<Record<string, unknown>> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const isStudentPicketOnly =
    user.role !== 'admin' &&
    user.role !== 'piket' &&
    user.role !== 'kepala_madrasah' &&
    user.isStudentPicketToday;
  const isWaliOnly = user.role === 'wali_kelas' && !isStudentPicketOnly;
  const studentOnlyView = isWaliOnly || isStudentPicketOnly;
  const homeroomClassIds = user.homeroomClassIds;
  const canViewLogs = user.role === 'admin' || user.role === 'kepala_madrasah';
  const effectiveTab = tab === 'logs' && !canViewLogs ? 'daily' : tab;

  const sp = ctx.url.searchParams;
  const selectedDate = sanitizeDate(sp.get('date'), today);
  const target = !studentOnlyView && sp.get('target') === 'teacher' ? 'teacher' : 'student';

  const activeYear = await activeAcademicYearRow(ctx.db);
  const classes = await loadClasses(ctx, {
    activeYearOnly: true,
    homeroomClassIds: isWaliOnly ? homeroomClassIds : undefined,
  });

  const rawClassId = sp.get('class_id') ?? '';
  let selectedClassId = rawClassId !== '' ? rawClassId : classes[0]?.id ? String(classes[0].id) : 'all';
  if (isWaliOnly && selectedClassId !== 'all' && !homeroomClassIds.includes(Number(selectedClassId))) {
    selectedClassId = classes[0]?.id ? String(classes[0].id) : 'all';
  }

  const students = await selectAll<StudentRow>(() => {
    let q = ctx.db.from('students').select('*').order('name').order('id');
    if (activeYear) q = q.eq('academic_year_id', activeYear.id);
    if (isWaliOnly) q = q.in('class_id', homeroomClassIds.length ? homeroomClassIds : [-1]);
    return q as never;
  });

  const teachers: TeacherRow[] = studentOnlyView ? [] : await loadTeachers(ctx);

  let attendances: AttendanceRow[] = [];
  let selectedHoliday = null;
  let isOffDay = false;
  let scheduledTeacherIds: number[] = [];
  let teacherScheduleCheckActive = false;

  if (effectiveTab !== 'logs') {
    const selectedIsoDay = isoDayFromDate(selectedDate);
    const [attRows, holidayOnDate, anyScheduleRes, dayTeachRes, dayPicketRes] = await Promise.all([
      selectAll<AttendanceRow>(() => {
        let q = ctx.db.from('attendances').select('*').eq('date', selectedDate).order('id');
        if (isWaliOnly) {
          const ids = students.map((s) => Number(s.id));
          q = q.eq('attendable_type', 'student').in('attendable_id', ids.length ? ids : [-1]);
        } else if (isStudentPicketOnly) {
          q = q.eq('attendable_type', 'student');
        }
        return q as never;
      }),
      findHolidayOnDate(ctx.db, selectedDate),
      (() => {
        let q = ctx.db.from('teaching_schedules').select('id').limit(1);
        if (activeYear) q = q.eq('academic_year_id', activeYear.id);
        return q;
      })(),
      (() => {
        let q = ctx.db.from('teaching_schedules').select('teacher_id').eq('day_of_week', selectedIsoDay);
        if (activeYear) q = q.eq('academic_year_id', activeYear.id);
        return q;
      })(),
      (() => {
        let q = ctx.db.from('teacher_picket_schedules').select('teacher_id').eq('day_of_week', selectedIsoDay);
        if (activeYear) q = q.eq('academic_year_id', activeYear.id);
        return q;
      })(),
    ]);
    attendances = attRows;
    selectedHoliday = holidayOnDate;
    isOffDay = Boolean(holidayOnDate) || !operationalDays(setting).includes(selectedIsoDay);
    teacherScheduleCheckActive = ((anyScheduleRes.data ?? []) as unknown[]).length > 0;
    const schedSet = new Set<number>();
    for (const r of (dayTeachRes.data ?? []) as { teacher_id: number }[]) schedSet.add(Number(r.teacher_id));
    for (const r of (dayPicketRes.data ?? []) as { teacher_id: number }[]) schedSet.add(Number(r.teacher_id));
    scheduledTeacherIds = Array.from(schedSet);
  }

  let logs: AttendanceLogRow[] = [];
  let actorNames = new Map<number, string>();
  if (effectiveTab === 'logs' && canViewLogs) {
    const res = await ctx.db
      .from('attendance_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200);
    logs = (res.data ?? []) as AttendanceLogRow[];
    const actorIds = Array.from(new Set(logs.map((l) => l.actor_id).filter((id): id is number => id != null)));
    if (actorIds.length > 0) {
      const { data: actors } = await ctx.db.from('users').select('id, name').in('id', actorIds);
      actorNames = new Map((actors ?? []).map((a: { id: number; name: string }) => [Number(a.id), a.name]));
    }
  }

  const base = await baseProps(ctx);
  return {
    ...base,
    activeReportTab: effectiveTab,
    today,
    filters: { date: selectedDate, target, classId: selectedClassId },
    classes: classes.map((c) => mapClass(c)),
    teachers: teachers.map((t) => serializeTeacher(t, false)),
    students: students.map((s) => serializeStudent(s, false)),
    attendances: attendances.map(serializeAttendance),
    selectedHoliday: selectedHoliday ? serializeHoliday(selectedHoliday) : null,
    isOffDay,
    scheduledTeacherIds,
    teacherScheduleCheckActive,
    logs: logs.map((l) => serializeLog(l, l.actor_id ? actorNames.get(Number(l.actor_id)) : null)),
  };
}

export async function renderMonthly(ctx: Ctx): Promise<Record<string, unknown>> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const isWali = user.role === 'wali_kelas';
  const homeroomClassIds = user.homeroomClassIds;

  const sp = ctx.url.searchParams;
  const selectedMonth = sanitizeMonth(sp.get('month'), today.slice(0, 7));
  const target = !isWali && sp.get('target') === 'teacher' ? 'teacher' : 'student';

  const activeYear = await activeAcademicYearRow(ctx.db);
  const classes = await loadClasses(ctx, {
    activeYearOnly: true,
    homeroomClassIds: isWali ? homeroomClassIds : undefined,
  });

  const rawClassId = sp.get('class_id') ?? '';
  const defaultClassId = isWali && classes[0]?.id ? String(classes[0].id) : 'all';
  let selectedClassId = rawClassId !== '' ? rawClassId : defaultClassId;
  if (isWali && selectedClassId !== 'all' && !homeroomClassIds.includes(Number(selectedClassId))) {
    selectedClassId = defaultClassId;
  }

  const students = await selectAll<StudentRow>(() => {
    let q = ctx.db.from('students').select('*').order('name').order('id');
    if (activeYear) q = q.eq('academic_year_id', activeYear.id);
    if (isWali) q = q.in('class_id', homeroomClassIds.length ? homeroomClassIds : [-1]);
    return q as never;
  });

  const teachers: TeacherRow[] = isWali ? [] : await loadTeachers(ctx);

  const { start, end } = monthRange(selectedMonth);

  const attendances = await selectAll<AttendanceRow>(() => {
    let q = ctx.db
      .from('attendances')
      .select('*')
      .gte('date', start)
      .lte('date', end)
      .eq('attendable_type', target)
      .order('date')
      .order('id');
    if (target === 'student' && isWali) {
      const ids = students.map((s) => Number(s.id));
      q = q.in('attendable_id', ids.length ? ids : [-1]);
    }
    return q as never;
  });

  const holidays = await findHolidaysInRange(ctx.db, start, end);

  const base = await baseProps(ctx);
  return {
    ...base,
    today,
    filters: { month: selectedMonth, target, classId: selectedClassId },
    classes: classes.map((c) => mapClass(c)),
    teachers: teachers.map((t) => serializeTeacher(t, false)),
    students: students.map((s) => serializeStudent(s, false)),
    attendances: attendances.map(serializeAttendance),
    holidays: holidays.map(serializeHoliday),
  };
}

export type { ClassWithTeacher };
