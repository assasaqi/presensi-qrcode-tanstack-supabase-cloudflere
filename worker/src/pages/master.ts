import { sortSubjectsByRegulation } from '../../../shared/subjectOrder';
import { activeAcademicYearRow, type Ctx } from '../context';
import { selectAll } from '../db';
import {
  serializeAcademicYear,
  serializeHoliday,
  serializeRule,
  serializeStudent,
  serializeSubject,
  serializeTeacher,
  serializeUser,
} from '../serialize';
import type {
  AttendanceRuleRow,
  HolidayRow,
  StudentRow,
  SubjectRow,
  UserRow,
} from '../types';
import { baseProps, loadAcademicYears, loadClasses, loadTeachersForMaster, mapClass } from './shared';

export type MasterTab = 'students' | 'teachers' | 'classes' | 'cards';
export type SettingsTab = 'school' | 'operational' | 'subjects' | 'users' | 'security' | 'notifications' | 'holidays' | 'rules' | 'academic-years';

export async function renderMaster(ctx: Ctx, tab: MasterTab): Promise<Record<string, unknown>> {
  const user = ctx.user!;
  const isWali = user.role === 'wali_kelas';
  const base = await baseProps(ctx);

  if (isWali && tab === 'cards') {
    const allowed = user.homeroomClassIds;
    const classes = await loadClasses(ctx, { withTeacher: false, homeroomClassIds: allowed });
    const students = await selectAll<StudentRow>(() =>
      ctx.db
        .from('students')
        .select('*')
        .in('class_id', allowed.length ? allowed : [-1])
        .eq('is_active', true)
        .order('name')
        .order('id') as never,
    );
    return {
      ...base,
      initialTab: 'cards',
      academicYears: (await loadAcademicYears(ctx, true)).map(serializeAcademicYear),
      classes: classes.map((c) => mapClass(c, false)),
      teachers: [],
      students: students.map((s) => serializeStudent(s)),
      teacherAccountIds: [],
    };
  }

  // Waka Kurikulum (non-admin) pada tab Guru hanya mengelola jabatan & tugas tambahan.
  if (user.role !== 'admin' && user.isWakaKurikulum && tab === 'teachers') {
    const teachers = await loadTeachersForMaster(ctx);
    return {
      ...base,
      initialTab: 'teachers',
      academicYears: [],
      classes: [],
      teachers: teachers.map((t) => serializeTeacher(t, false)),
      students: [],
      teacherAccountIds: [],
    };
  }

  const activeYear = await activeAcademicYearRow(ctx.db);
  const [academicYears, classes, teachers, students, userAccounts] = await Promise.all([
    loadAcademicYears(ctx),
    loadClasses(ctx, { withTeacher: false, activeYearOnly: true }),
    loadTeachersForMaster(ctx),
    selectAll<StudentRow>(() => {
      let q = ctx.db.from('students').select('*').order('is_active', { ascending: false }).order('name').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
    selectAll<{ teacher_id: number | null }>(() =>
      ctx.db.from('users').select('teacher_id').not('teacher_id', 'is', null).order('id') as never,
    ),
  ]);

  return {
    ...base,
    initialTab: tab,
    academicYears: academicYears.map(serializeAcademicYear),
    classes: classes.map((c) => mapClass(c, false)),
    teachers: teachers.map((t) => serializeTeacher(t)),
    students: students.map((s) => serializeStudent(s)),
    teacherAccountIds: userAccounts.map((u) => Number(u.teacher_id)).filter((id) => Number.isFinite(id)),
  };
}

export async function renderSubjects(ctx: Ctx): Promise<Record<string, unknown>> {
  const [base, subjectsRes] = await Promise.all([
    baseProps(ctx),
    selectAll<SubjectRow>(() => ctx.db.from('subjects').select('*').order('id') as never).catch(() => [] as SubjectRow[]),
  ]);
  return {
    ...base,
    subjects: sortSubjectsByRegulation(subjectsRes).map(serializeSubject),
  };
}

export async function renderSettings(ctx: Ctx, tab: SettingsTab): Promise<Record<string, unknown>> {
  const [academicYears, rulesRes, holidaysRes, usersRes, teachers, subjectsRes] = await Promise.all([
    loadAcademicYears(ctx),
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
    selectAll<HolidayRow>(() => ctx.db.from('holidays').select('*').order('date').order('id') as never),
    selectAll<UserRow>(() => ctx.db.from('users').select('*').order('role').order('name').order('id') as never),
    loadTeachersForMaster(ctx),
    selectAll<SubjectRow>(() => ctx.db.from('subjects').select('*').order('id') as never).catch(() => [] as SubjectRow[]),
  ]);

  const base = await baseProps(ctx);
  return {
    ...base,
    initialTab: tab,
    academicYears: academicYears.map(serializeAcademicYear),
    rules: ((rulesRes.data ?? []) as AttendanceRuleRow[]).map(serializeRule),
    holidays: holidaysRes.map(serializeHoliday),
    users: usersRes.map(serializeUser),
    teachers: teachers.map((t) => serializeTeacher(t, false)),
    subjects: sortSubjectsByRegulation(subjectsRes).map(serializeSubject),
  };
}
