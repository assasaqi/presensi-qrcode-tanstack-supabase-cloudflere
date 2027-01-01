import { activeAcademicYearRow, getSetting, type Ctx } from '../context';
import { selectAll } from '../db';
import { buildReleasePayload } from '../release';
import { serializeAcademicYear, serializeClassroom, serializeSchoolSetting } from '../serialize';
import type { AcademicYearRow, ClassRow, SchoolSettingRow, TeacherRow } from '../types';

export interface ClassWithTeacher extends ClassRow {
  teachers?: { name: string; nip: string | null } | { name: string; nip: string | null }[] | null;
}

export async function baseProps(ctx: Ctx): Promise<Record<string, unknown>> {
  const setting = await getSetting(ctx);
  const activeYear = await activeAcademicYearRow(ctx.db);
  const u = ctx.user;
  return {
    auth: {
      user: u
        ? {
            id: u.id,
            name: u.name,
            username: u.username,
            role: u.role,
            teacherId: u.teacher_id,
            photoUrl: u.photoUrl ?? null,
            isActive: u.is_active,
            homeroomClassIds: u.homeroomClassIds,
            additionalTasks: u.additionalTasks,
            isWakaKurikulum: u.isWakaKurikulum,
            isStudentPicketToday: u.isStudentPicketToday,
            mustChangePassword: Boolean(u.must_change_password),
          }
        : null,
    },
    schoolSetting: serializeSchoolSetting(setting),
    activeAcademicYear: activeYear ? serializeAcademicYear(activeYear as AcademicYearRow) : null,
    appRelease: buildReleasePayload(ctx.req, u),
    flash: { success: null, warning: null, error: null },
    errors: {} as Record<string, string>,
  };
}

function embeddedTeacher(row: ClassWithTeacher): { name: string; nip: string | null } | null {
  const t = row.teachers;
  if (!t) return null;
  return Array.isArray(t) ? (t[0] ?? null) : t;
}

export function mapClass(c: ClassWithTeacher, withTeacher = true) {
  return serializeClassroom(c, withTeacher ? embeddedTeacher(c) : null);
}

const ROMAN_GRADE_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
};

function parseClassGradeRank(raw: string | null | undefined): number | null {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) return Number.parseInt(clean, 10);
  if (clean in ROMAN_GRADE_MAP) return ROMAN_GRADE_MAP[clean];
  const match = clean.match(/^(?:KELAS\s*)?(XII|XI|X|IX|VIII|VII|VI|IV|V|III|II|I|\d+)(?:\b|[-.\s/]|$)/);
  if (!match) return null;
  const token = match[1];
  return /^\d+$/.test(token) ? Number.parseInt(token, 10) : (ROMAN_GRADE_MAP[token] ?? null);
}

/** Urutkan daftar kelas berdasarkan tingkat (angka/Romawi) lalu nama kelas secara natural. */
export function compareClassOrder(
  a: { level?: string | null; name: string; id?: number | string },
  b: { level?: string | null; name: string; id?: number | string },
): number {
  const rankA = parseClassGradeRank(a.level) ?? parseClassGradeRank(a.name) ?? Number.MAX_SAFE_INTEGER;
  const rankB = parseClassGradeRank(b.level) ?? parseClassGradeRank(b.name) ?? Number.MAX_SAFE_INTEGER;
  if (rankA !== rankB) return rankA - rankB;
  const byName = a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' });
  if (byName !== 0) return byName;
  return Number(a.id ?? 0) - Number(b.id ?? 0);
}

export function sortClasses<T extends { level?: string | null; name: string; id?: number | string }>(rows: T[]): T[] {
  return [...rows].sort(compareClassOrder);
}

export async function loadClasses(
  ctx: Ctx,
  opts: { withTeacher?: boolean; activeYearOnly?: boolean; homeroomClassIds?: number[] } = {},
): Promise<ClassWithTeacher[]> {
  const withTeacher = opts.withTeacher !== false;
  const activeYear = opts.activeYearOnly ? await activeAcademicYearRow(ctx.db) : null;
  const rows = await selectAll<ClassWithTeacher>(() => {
    let q = ctx.db
      .from('classes')
      .select(withTeacher ? '*, teachers!homeroom_teacher_id(name, nip)' : '*')
      .order('name')
      .order('id');
    if (opts.activeYearOnly && activeYear) q = q.eq('academic_year_id', activeYear.id);
    if (opts.homeroomClassIds) {
      q = q.in('id', opts.homeroomClassIds.length ? opts.homeroomClassIds : [-1]);
    }
    return q as never;
  });
  return sortClasses(rows);
}

/** Daftar tahun ajaran urut status aktif lalu terbaru. */
export async function loadAcademicYears(ctx: Ctx, activeOnly = false): Promise<AcademicYearRow[]> {
  return selectAll<AcademicYearRow>(() => {
    let q = ctx.db.from('academic_years').select('*');
    if (activeOnly) {
      q = q.eq('is_active', true).order('id');
    } else {
      q = q.order('is_active', { ascending: false }).order('id', { ascending: false });
    }
    return q as never;
  });
}

/** Semua guru urut nama (dipakai Kiosk, Dashboard, Laporan). */
export async function loadTeachers(ctx: Ctx): Promise<TeacherRow[]> {
  return selectAll<TeacherRow>(() => ctx.db.from('teachers').select('*').order('name').order('id') as never);
}

/** Semua guru urut status aktif lalu nama (dipakai Data Master & Pengaturan). */
export async function loadTeachersForMaster(ctx: Ctx): Promise<TeacherRow[]> {
  return selectAll<TeacherRow>(() =>
    ctx.db.from('teachers').select('*').order('is_active', { ascending: false }).order('name').order('id') as never,
  );
}

export function operationalDays(setting: SchoolSettingRow): number[] {
  let raw: unknown = setting.operational_days;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = [1, 2, 3, 4, 5];
    }
  }
  if (!Array.isArray(raw)) return [1, 2, 3, 4, 5];
  return raw.map(Number).filter((n) => Number.isInteger(n));
}
