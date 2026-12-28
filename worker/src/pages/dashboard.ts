import { activeAcademicYearRow, getSetting, type Ctx } from '../context';
import { selectAll } from '../db';
import { findHolidayOnDate } from '../holiday';
import {
  serializeAttendance,
  serializeHoliday,
  serializeRule,
  serializeStudent,
  serializeTeacher,
} from '../serialize';
import { nowInTz } from '../time';
import type { AttendanceRow, AttendanceRuleRow, StudentRow, TeacherRow } from '../types';
import { baseProps, loadTeachers, mapClass, sortClasses, type ClassWithTeacher } from './shared';

export async function renderDashboard(ctx: Ctx): Promise<Record<string, unknown>> {
  const user = ctx.user!;
  const setting = await getSetting(ctx);
  const today = nowInTz(setting.timezone).date;
  const activeYear = await activeAcademicYearRow(ctx.db);
  const homeroomClassIds = user.homeroomClassIds;
  const isWali = user.role === 'wali_kelas';

  const classes = sortClasses(
    await selectAll<ClassWithTeacher>(() => {
      let q = ctx.db
        .from('classes')
        .select('*, teachers!homeroom_teacher_id(name, nip)')
        .order('name')
        .order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      if (isWali) q = q.in('id', homeroomClassIds.length ? homeroomClassIds : [-1]);
      return q as never;
    }),
  );
  const visibleClassIds = classes.map((c) => Number(c.id));

  const students = await selectAll<StudentRow>(() => {
    let q = ctx.db.from('students').select('*').eq('is_active', true).order('name').order('id');
    if (activeYear) q = q.eq('academic_year_id', activeYear.id);
    if (isWali) q = q.in('class_id', homeroomClassIds.length ? homeroomClassIds : [-1]);
    else if (visibleClassIds.length > 0) q = q.in('class_id', visibleClassIds);
    return q as never;
  });

  const teachers: TeacherRow[] = isWali ? [] : (await loadTeachers(ctx)).filter((t) => t.is_active);

  const attendances = await selectAll<AttendanceRow>(() => {
    let q = ctx.db
      .from('attendances')
      .select('*')
      .eq('date', today)
      .order('last_scanned_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false });
    if (isWali) {
      const ids = students.map((s) => Number(s.id));
      q = q.eq('attendable_type', 'student').in('attendable_id', ids.length ? ids : [-1]);
    }
    return q as never;
  });

  const { data: rulesData } = await ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week');
  const rules = (rulesData ?? []) as AttendanceRuleRow[];

  const holiday = await findHolidayOnDate(ctx.db, today);

  const attendedTeacherIds = new Set(
    isWali ? [] : attendances.filter((a) => a.attendable_type === 'teacher').map((a) => Number(a.attendable_id)),
  );
  const attendedStudentIds = new Set(
    attendances.filter((a) => a.attendable_type === 'student').map((a) => Number(a.attendable_id)),
  );
  const attendedTeachers = teachers.filter((t) => attendedTeacherIds.has(Number(t.id)));
  const attendedStudents = students.filter((s) => attendedStudentIds.has(Number(s.id)));

  const base = await baseProps(ctx);
  return {
    ...base,
    today,
    totalTeachers: teachers.length,
    totalStudents: students.length,
    teachers: attendedTeachers.map((t) => serializeTeacher(t, false)),
    classes: classes.map((c) => mapClass(c)),
    students: attendedStudents.map((s) => serializeStudent(s, false)),
    todayAttendances: attendances.map(serializeAttendance),
    rules: rules.map(serializeRule),
    todayHoliday: holiday ? serializeHoliday(holiday) : null,
  };
}
