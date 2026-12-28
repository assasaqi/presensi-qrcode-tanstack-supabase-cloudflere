import { normalizeClass, parseJamSlots } from '../actions/schedules';
import { activeAcademicYearRow, type Ctx } from '../context';
import { selectAll } from '../db';
import { serializeAcademicYear, serializeRule, teacherPositionLabel } from '../serialize';
import { DAY_LABELS } from '../time';
import type { AttendanceRuleRow, TeacherRow, TeachingScheduleRow } from '../types';
import { baseProps, compareClassOrder, loadAcademicYears, sortClasses } from './shared';

interface ScheduleWithTeacher extends TeachingScheduleRow {
  teachers?: { name: string; nip: string | null; position?: string; is_active: boolean } | { name: string; nip: string | null; position?: string; is_active: boolean }[] | null;
}

function teacherOf(row: ScheduleWithTeacher) {
  const t = row.teachers;
  if (!t) return null;
  return Array.isArray(t) ? (t[0] ?? null) : t;
}

export function serializeScheduleWithTeacher(row: ScheduleWithTeacher) {
  const teacher = teacherOf(row);
  return {
    id: Number(row.id),
    teacherId: Number(row.teacher_id),
    teacherName: teacher?.name ?? '-',
    teacherNip: teacher?.nip ?? null,
    teacherPosition: teacher
      ? teacherPositionLabel({ position: teacher.position ?? 'Guru', is_active: teacher.is_active })
      : 'Guru',
    teacherActive: teacher ? Boolean(teacher.is_active) : null,
    dayOfWeek: Number(row.day_of_week),
    mapel: row.mapel,
    kelas: row.kelas ?? '',
    jamKe: row.jam_ke ?? '',
    keterangan: row.keterangan ?? '',
  };
}

export async function renderTeachingSchedules(ctx: Ctx): Promise<Record<string, unknown>> {
  const activeYear = await activeAcademicYearRow(ctx.db);
  const [schedules, teachers, academicYears] = await Promise.all([
    selectAll<ScheduleWithTeacher>(() => {
      let q = ctx.db
        .from('teaching_schedules')
        .select('*, teachers!teacher_id(name, nip, position, is_active)')
        .order('day_of_week')
        .order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
    selectAll<Pick<TeacherRow, 'id' | 'name' | 'nip' | 'position' | 'is_active'>>(() =>
      ctx.db
        .from('teachers')
        .select('id, name, nip, position, is_active')
        .order('is_active', { ascending: false })
        .order('name')
        .order('id') as never,
    ),
    loadAcademicYears(ctx),
  ]);

  let classQuery = ctx.db.from('classes').select('name, level, id').order('name').order('id');
  if (activeYear) classQuery = classQuery.eq('academic_year_id', activeYear.id);
  const [{ data: classRows }, { data: rulesData }] = await Promise.all([
    classQuery,
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
  ]);
  const sortedClassRows = sortClasses((classRows ?? []) as { name: string; level?: string; id: number }[]);
  const seen = new Set<string>();
  const classes: string[] = [];
  for (const row of sortedClassRows) {
    if (!seen.has(row.name)) {
      seen.add(row.name);
      classes.push(row.name);
    }
  }

  const base = await baseProps(ctx);
  return {
    ...base,
    academicYears: academicYears.map(serializeAcademicYear),
    schedules: schedules.map(serializeScheduleWithTeacher),
    teachers: teachers.map((t) => ({
      id: Number(t.id),
      name: t.name,
      nip: t.nip ?? null,
      position: teacherPositionLabel(t),
      isActive: Boolean(t.is_active),
    })),
    classes,
    attendanceRules: ((rulesData ?? []) as AttendanceRuleRow[]).map(serializeRule),
  };
}

export async function renderTeachingScheduleRecap(ctx: Ctx): Promise<Record<string, unknown>> {
  const activeYear = await activeAcademicYearRow(ctx.db);
  let classQuery = ctx.db.from('classes').select('name').order('name');
  if (activeYear) classQuery = classQuery.eq('academic_year_id', activeYear.id);
  const [schedules, teachers, classRes] = await Promise.all([
    selectAll<TeachingScheduleRow>(() => {
      let q = ctx.db.from('teaching_schedules').select('*').order('day_of_week').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      return q as never;
    }),
    selectAll<Pick<TeacherRow, 'id' | 'name' | 'nip' | 'position' | 'is_active'>>(() =>
      ctx.db
        .from('teachers')
        .select('id, name, nip, position, is_active')
        .order('is_active', { ascending: false })
        .order('name')
        .order('id') as never,
    ),
    classQuery,
  ]);

  const canonicalClassNames = new Map<string, string>();
  for (const row of (classRes.data ?? []) as { name: string }[]) {
    const trimmed = String(row.name ?? '').trim();
    if (trimmed) canonicalClassNames.set(normalizeClass(trimmed), trimmed);
  }

  const byTeacher = new Map<number, TeachingScheduleRow[]>();
  for (const row of schedules) {
    const tid = Number(row.teacher_id);
    const list = byTeacher.get(tid) ?? [];
    list.push(row);
    byTeacher.set(tid, list);
  }

  const recap = teachers.map((teacher) => {
    const rows = byTeacher.get(Number(teacher.id)) ?? [];
    const classesMap = new Map<
      string,
      {
        name: string;
        totalHours: number;
        subjects: Map<string, { mapel: string; hours: number; days: string[] }>;
      }
    >();
    const subjectKeys = new Set<string>();

    for (const row of rows) {
      const hours = parseJamSlots(row.jam_ke).length;
      const rawClass = String(row.kelas ?? '').trim();
      const className = rawClass !== '' ? rawClass : '-';
      const classKey = normalizeClass(className) || '-';
      const mapel = String(row.mapel ?? '').trim() || '-';

      if (!classesMap.has(classKey)) {
        classesMap.set(classKey, {
          name: canonicalClassNames.get(classKey) ?? className,
          totalHours: 0,
          subjects: new Map(),
        });
      }
      const clsEntry = classesMap.get(classKey)!;
      const subjKey = mapel.toLowerCase();
      subjectKeys.add(subjKey);

      if (!clsEntry.subjects.has(subjKey)) {
        clsEntry.subjects.set(subjKey, { mapel, hours: 0, days: [] });
      }
      const subjEntry = clsEntry.subjects.get(subjKey)!;
      clsEntry.totalHours += hours;
      subjEntry.hours += hours;

      const dayLabel = DAY_LABELS[Number(row.day_of_week)];
      if (dayLabel && !subjEntry.days.includes(dayLabel)) {
        subjEntry.days.push(dayLabel);
      }
    }

    const classList = Array.from(classesMap.values())
      .sort((a, b) => compareClassOrder({ name: a.name }, { name: b.name }))
      .map((cls) => ({
        name: cls.name,
        totalHours: cls.totalHours,
        subjects: Array.from(cls.subjects.values()).sort((a, b) =>
          a.mapel.localeCompare(b.mapel, 'id', { numeric: true }),
        ),
      }));

    const totalHours = classList.reduce((sum, c) => sum + c.totalHours, 0);
    return {
      teacherId: Number(teacher.id),
      teacherName: teacher.name,
      teacherNip: teacher.nip ?? null,
      teacherPosition: teacherPositionLabel(teacher),
      teacherActive: Boolean(teacher.is_active),
      classes: classList,
      totalHours,
      classCount: classList.length,
      subjectCount: subjectKeys.size,
    };
  });

  const base = await baseProps(ctx);
  return {
    ...base,
    recap,
  };
}
