import { sortSubjectsByRegulation } from '../../../shared/subjectOrder';
import { normalizeClass, parseJamSlots } from '../actions/schedules';
import { activeAcademicYearRow, type Ctx } from '../context';
import { selectAll } from '../db';
import { serializeAcademicYear, serializeRule, serializeSubject, teacherPositionLabel } from '../serialize';
import { DAY_LABELS } from '../time';
import type { AttendanceRuleRow, SubjectRow, TeacherRow, TeachingScheduleRow } from '../types';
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
  const [{ data: classRows }, { data: rulesData }, subjects] = await Promise.all([
    classQuery,
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
    selectAll<SubjectRow>(() => ctx.db.from('subjects').select('*').order('curriculum').order('id') as never).catch(
      () => [] as SubjectRow[],
    ),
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
    subjects: sortSubjectsByRegulation(subjects).map(serializeSubject),
  };
}

export function formatSlotNumbersLabel(slots: number[]): string {
  const sorted = Array.from(new Set(slots.filter((n) => Number.isFinite(n) && n > 0))).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? String(start) : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? String(start) : `${start}–${end}`);
  return `Jam ke-${ranges.join(', ')}`;
}

export interface RecapSubjectEntry {
  mapel: string;
  hours: number;
  days: string[];
  scheduleSlots: string[];
}

export interface RecapClassEntry {
  name: string;
  totalHours: number;
  subjects: RecapSubjectEntry[];
}

export interface RecapTeacherEntry {
  teacherId: number;
  teacherName: string;
  teacherNip: string | null;
  teacherPosition: string;
  teacherActive: boolean;
  classes: RecapClassEntry[];
  totalHours: number;
  classCount: number;
  subjectCount: number;
}

export interface RecapMatrixScheduleEntry {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherNip: string | null;
  teacherPosition: string;
  teacherActive: boolean;
  dayOfWeek: number;
  mapel: string;
  kelas: string;
  jamKe: string;
  slots: number[];
}

export async function buildTeachingScheduleRecapData(ctx: Ctx): Promise<{
  activeYear: Awaited<ReturnType<typeof activeAcademicYearRow>>;
  recap: RecapTeacherEntry[];
  matrixSchedules: RecapMatrixScheduleEntry[];
}> {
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
  const teacherById = new Map<number, Pick<TeacherRow, 'id' | 'name' | 'nip' | 'position' | 'is_active'>>();
  for (const teacher of teachers) {
    teacherById.set(Number(teacher.id), teacher);
  }
  const matrixSchedules: RecapMatrixScheduleEntry[] = [];
  for (const row of schedules) {
    const tid = Number(row.teacher_id);
    const list = byTeacher.get(tid) ?? [];
    list.push(row);
    byTeacher.set(tid, list);

    const teacher = teacherById.get(tid);
    const rawClass = String(row.kelas ?? '').trim();
    const classKey = normalizeClass(rawClass);
    const kelas = rawClass !== '' ? (canonicalClassNames.get(classKey) ?? rawClass) : '-';
    const slots = parseJamSlots(row.jam_ke);
    if (slots.length > 0 && DAY_LABELS[Number(row.day_of_week)]) {
      matrixSchedules.push({
        id: Number(row.id),
        teacherId: tid,
        teacherName: teacher?.name ?? '-',
        teacherNip: teacher?.nip ?? null,
        teacherPosition: teacher ? teacherPositionLabel(teacher) : 'Guru',
        teacherActive: teacher ? Boolean(teacher.is_active) : false,
        dayOfWeek: Number(row.day_of_week),
        mapel: String(row.mapel ?? '').trim() || '-',
        kelas,
        jamKe: row.jam_ke ?? '',
        slots,
      });
    }
  }

  const recap: RecapTeacherEntry[] = teachers.map((teacher) => {
    const rows = byTeacher.get(Number(teacher.id)) ?? [];
    const classesMap = new Map<
      string,
      {
        name: string;
        totalHours: number;
        subjects: Map<string, { mapel: string; hours: number; daySlots: Map<number, Set<number>> }>;
      }
    >();
    const subjectKeys = new Set<string>();

    for (const row of rows) {
      const slots = parseJamSlots(row.jam_ke);
      const hours = slots.length;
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
        clsEntry.subjects.set(subjKey, { mapel, hours: 0, daySlots: new Map() });
      }
      const subjEntry = clsEntry.subjects.get(subjKey)!;
      clsEntry.totalHours += hours;
      subjEntry.hours += hours;

      const dayNum = Number(row.day_of_week);
      if (DAY_LABELS[dayNum]) {
        let slotSet = subjEntry.daySlots.get(dayNum);
        if (!slotSet) {
          slotSet = new Set<number>();
          subjEntry.daySlots.set(dayNum, slotSet);
        }
        for (const s of slots) slotSet.add(s);
      }
    }

    const classList = Array.from(classesMap.values())
      .sort((a, b) => compareClassOrder({ name: a.name }, { name: b.name }))
      .map((cls) => ({
        name: cls.name,
        totalHours: cls.totalHours,
        subjects: Array.from(cls.subjects.values())
          .sort((a, b) => a.mapel.localeCompare(b.mapel, 'id', { numeric: true }))
          .map((subj) => {
            const orderedDays = Array.from(subj.daySlots.entries()).sort((a, b) => a[0] - b[0]);
            const days = orderedDays.map(([d]) => DAY_LABELS[d]).filter(Boolean);
            const scheduleSlots = orderedDays
              .map(([d, set]) => {
                const dayName = DAY_LABELS[d];
                if (!dayName) return '';
                const slotText = formatSlotNumbersLabel(Array.from(set));
                return slotText ? `${dayName} (${slotText})` : dayName;
              })
              .filter(Boolean);
            return {
              mapel: subj.mapel,
              hours: subj.hours,
              days,
              scheduleSlots,
            };
          }),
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

  return { activeYear, recap, matrixSchedules };
}

export async function renderTeachingScheduleRecap(ctx: Ctx): Promise<Record<string, unknown>> {
  const [{ recap, matrixSchedules }, base, rulesRes] = await Promise.all([
    buildTeachingScheduleRecapData(ctx),
    baseProps(ctx),
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
  ]);
  return {
    ...base,
    recap,
    matrixSchedules,
    attendanceRules: ((rulesRes.data ?? []) as AttendanceRuleRow[]).map(serializeRule),
  };
}
