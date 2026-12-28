import { PICKET_KEGIATAN_OPTIONS } from '../actions/picket';
import { activeAcademicYearRow, type Ctx } from '../context';
import { selectAll } from '../db';
import { serializeAcademicYear, serializePicketSchedule, serializeRule, teacherPositionLabel } from '../serialize';
import type { AttendanceRuleRow, TeacherPicketScheduleRow, TeacherRow } from '../types';
import { baseProps, loadAcademicYears } from './shared';

type PicketRowWithTeacher = TeacherPicketScheduleRow & {
  teachers?:
    | { name: string; nip: string | null; is_active: boolean }
    | { name: string; nip: string | null; is_active: boolean }[]
    | null;
};

export async function renderPicketSchedules(ctx: Ctx): Promise<Record<string, unknown>> {
  const activeYear = await activeAcademicYearRow(ctx.db);
  const [schedules, teachers, rulesRes, academicYears] = await Promise.all([
    selectAll<PicketRowWithTeacher>(() => {
      let q = ctx.db
        .from('teacher_picket_schedules')
        .select('*, teachers!teacher_id(name, nip, is_active)')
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
    ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id'),
    loadAcademicYears(ctx),
  ]);

  const base = await baseProps(ctx);
  return {
    ...base,
    academicYears: academicYears.map(serializeAcademicYear),
    schedules: schedules.map(serializePicketSchedule),
    teachers: teachers.map((t) => ({
      id: Number(t.id),
      name: t.name,
      nip: t.nip ?? null,
      position: teacherPositionLabel(t),
      isActive: Boolean(t.is_active),
    })),
    kegiatanOptions: [...PICKET_KEGIATAN_OPTIONS],
    attendanceRules: ((rulesRes.data ?? []) as AttendanceRuleRow[]).map(serializeRule),
  };
}
