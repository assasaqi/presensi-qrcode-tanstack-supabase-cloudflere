import { sortSubjectsByRegulation } from '../../../shared/subjectOrder';
import { activeAcademicYearRow, getSetting, HttpError, requireUser, type Ctx } from '../context';
import { chunk, selectAll } from '../db';
import { DAY_LABELS } from '../time';
import type { AttendanceRuleRow, ClassRow, SubjectRow, TeacherRow, TeachingScheduleRow } from '../types';
import { arrayValue, failure, intOrNull, readBody, text, type Data } from '../validate';
import { flashError, flashSuccess } from './respond';
import { planAutoTeachingSchedules } from './scheduleGenerator';

const JAM_KE_OPTIONS = ['Jam ke-1', 'Jam ke-2', 'Jam ke-3', 'Jam ke-4', 'Jam ke-5', 'Jam ke-6', 'Jam ke-7', 'Jam ke-8'];

interface ScheduleInput {
  teacherId: number;
  dayOfWeek: number;
  mapel: string;
  kelas: string;
  jamKe: string;
  keterangan: string | null;
}

/** Ambil nomor jam pelajaran dari teks "Jam ke-1, Jam ke-2" → [1, 2] (urut & unik). */
export function parseJamSlots(raw: string | null | undefined): number[] {
  const out = new Set<number>();
  const re = /Jam\s*ke-?\s*(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(raw ?? ''))) !== null) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) out.add(n);
  }
  return Array.from(out).sort((a, b) => a - b);
}

/** Normalisasi nama kelas untuk perbandingan: trim, spasi beruntun → 1, huruf kecil. */
export function normalizeClass(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLowerCase();
}

async function validateScheduleInput(ctx: Ctx, data: Data): Promise<ScheduleInput> {
  const errors: Record<string, string> = {};
  const teacherId = intOrNull(data.teacher_id);
  const dayOfWeek = intOrNull(data.day_of_week);
  const mapel = text(data, 'mapel');
  const kelas = text(data, 'kelas');
  const keterangan = text(data, 'keterangan');
  const jamRaw = arrayValue(data, 'jam_ke');

  if (teacherId === null) errors.teacher_id = 'Guru wajib dipilih.';
  if (dayOfWeek === null) errors.day_of_week = 'Hari wajib dipilih.';
  else if (dayOfWeek < 1 || dayOfWeek > 7) errors.day_of_week = 'Hari tidak valid.';
  if (mapel === '') errors.mapel = 'Mata pelajaran wajib diisi.';
  else if (mapel.length > 150) errors.mapel = 'Mata pelajaran maksimal 150 karakter.';
  if (kelas === '') errors.kelas = 'Kelas wajib diisi.';
  else if (kelas.length > 60) errors.kelas = 'Kelas maksimal 60 karakter.';
  if (keterangan.length > 255) errors.keterangan = 'Keterangan maksimal 255 karakter.';

  if (jamRaw === null) {
    errors.jam_ke = 'Pilih minimal 1 jam pelajaran.';
  } else if (jamRaw.length === 0) {
    errors.jam_ke = 'Pilih minimal 1 jam pelajaran.';
  } else if (jamRaw.length > 8) {
    errors.jam_ke = 'Maksimal 8 jam pelajaran dapat dipilih.';
  } else {
    for (const item of jamRaw) {
      if (typeof item !== 'string' || !JAM_KE_OPTIONS.includes(item)) {
        errors.jam_ke = 'Pilihan jam pelajaran tidak valid.';
        break;
      }
    }
  }
  if (Object.keys(errors).length > 0) failure(errors);

  const { data: teacher, error: teacherErr } = await ctx.db
    .from('teachers')
    .select('id')
    .eq('id', teacherId as number)
    .maybeSingle();
  if (teacherErr) throw new Error(teacherErr.message);
  if (!teacher) failure({ teacher_id: 'Guru tidak ditemukan.' });

  const uniqueSorted = Array.from(new Set(jamRaw as string[])).sort(
    (a, b) => JAM_KE_OPTIONS.indexOf(a) - JAM_KE_OPTIONS.indexOf(b),
  );

  return {
    teacherId: teacherId as number,
    dayOfWeek: dayOfWeek as number,
    mapel,
    kelas,
    jamKe: uniqueSorted.join(', '),
    keterangan: keterangan === '' ? null : keterangan,
  };
}

async function ensureNoConflicts(
  ctx: Ctx,
  data: ScheduleInput,
  academicYearId: number | null,
  ignoreId: number | null,
): Promise<void> {
  const candidateSlots = parseJamSlots(data.jamKe);
  if (candidateSlots.length === 0) return;

  const candidateClass = normalizeClass(data.kelas);
  const displayClass = data.kelas.trim();
  const dayLabel = DAY_LABELS[data.dayOfWeek] ?? '-';

  const { data: teacherRow, error: teacherErr } = await ctx.db
    .from('teachers')
    .select('name')
    .eq('id', data.teacherId)
    .maybeSingle();
  if (teacherErr) throw new Error(teacherErr.message);
  const teacherName = (teacherRow as { name?: string } | null)?.name ?? 'Guru';

  type ExistingRow = TeachingScheduleRow & { teachers?: { name: string } | { name: string }[] | null };
  let query = ctx.db
    .from('teaching_schedules')
    .select('*, teachers!teacher_id(name)')
    .eq('day_of_week', data.dayOfWeek);
  if (academicYearId !== null) query = query.eq('academic_year_id', academicYearId);
  if (ignoreId !== null) query = query.neq('id', ignoreId);
  const { data: rows, error } = await query.order('id');
  if (error) throw new Error(error.message);

  const messages: string[] = [];
  for (const row of (rows ?? []) as ExistingRow[]) {
    const rowSlots = parseJamSlots(row.jam_ke);
    const overlap = candidateSlots.filter((slot) => rowSlots.includes(slot));
    if (overlap.length === 0) continue;

    const overlapLabel = overlap.map((slot) => `Jam ke-${slot}`).join(', ');
    const rowClass = String(row.kelas ?? '').trim();
    const rowTeacher = Array.isArray(row.teachers) ? row.teachers[0] : row.teachers;

    if (Number(row.teacher_id) === data.teacherId) {
      messages.push(
        `Bentrok Guru: ${teacherName} sudah mengajar ${row.mapel} di kelas ${rowClass !== '' ? rowClass : '-'} pada ${dayLabel} (${overlapLabel}).`,
      );
    }
    if (candidateClass !== '' && normalizeClass(rowClass) === candidateClass) {
      messages.push(
        `Bentrok Kelas: Kelas ${displayClass} sudah terisi ${row.mapel} oleh ${rowTeacher?.name ?? 'Guru'} pada ${dayLabel} (${overlapLabel}).`,
      );
    }
  }

  const unique = Array.from(new Set(messages));
  if (unique.length > 0) failure({ bentrok: unique.join('\n') });
}

async function findSchedule(ctx: Ctx, id: number): Promise<TeachingScheduleRow> {
  const { data, error } = await ctx.db.from('teaching_schedules').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new HttpError(404, 'Jadwal mengajar tidak ditemukan.');
  return data as TeachingScheduleRow;
}

/** POST /teaching-schedules */
export async function storeScheduleAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const input = await validateScheduleInput(ctx, data);
  const activeYear = await activeAcademicYearRow(ctx.db);
  const academicYearId = activeYear ? Number(activeYear.id) : null;
  await ensureNoConflicts(ctx, input, academicYearId, null);
  const nowIso = new Date().toISOString();
  const { error } = await ctx.db.from('teaching_schedules').insert({
    academic_year_id: academicYearId,
    teacher_id: input.teacherId,
    day_of_week: input.dayOfWeek,
    mapel: input.mapel,
    kelas: input.kelas,
    jam_ke: input.jamKe,
    keterangan: input.keterangan,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Jadwal mengajar berhasil ditambahkan.');
}

/** PUT /teaching-schedules/:id */
export async function updateScheduleAction(ctx: Ctx, scheduleId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const existing = await findSchedule(ctx, scheduleId);
  const { data } = await readBody(ctx);
  const input = await validateScheduleInput(ctx, data);
  const activeYear = await activeAcademicYearRow(ctx.db);
  const academicYearId =
    existing.academic_year_id != null
      ? Number(existing.academic_year_id)
      : activeYear
        ? Number(activeYear.id)
        : null;
  await ensureNoConflicts(ctx, input, academicYearId, scheduleId);
  const { error } = await ctx.db
    .from('teaching_schedules')
    .update({
      academic_year_id: academicYearId,
      teacher_id: input.teacherId,
      day_of_week: input.dayOfWeek,
      mapel: input.mapel,
      kelas: input.kelas,
      jam_ke: input.jamKe,
      keterangan: input.keterangan,
      updated_at: new Date().toISOString(),
    })
    .eq('id', scheduleId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Jadwal mengajar berhasil diperbarui.');
}

/** DELETE /teaching-schedules/:id */
export async function destroyScheduleAction(ctx: Ctx, scheduleId: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findSchedule(ctx, scheduleId);
  const { error } = await ctx.db.from('teaching_schedules').delete().eq('id', scheduleId);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Jadwal mengajar berhasil dihapus.');
}

/** POST /teaching-schedules/generate */
export async function generateSchedulesAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const rawMode = text(data, 'mode');
  const mode: 'replace' | 'fill' = rawMode === 'fill' ? 'fill' : 'replace';
  const requestedCurriculum = text(data, 'curriculum');

  const [setting, activeYear, teachers, rules, allSubjects] = await Promise.all([
    getSetting(ctx),
    activeAcademicYearRow(ctx.db),
    selectAll<Pick<TeacherRow, 'id' | 'name' | 'position' | 'is_active'>>(() =>
      ctx.db.from('teachers').select('id, name, position, is_active').eq('is_active', true).order('name').order('id') as never,
    ),
    selectAll<AttendanceRuleRow>(() =>
      ctx.db.from('attendance_rules').select('*').order('target_type').order('day_of_week').order('id') as never,
    ),
    selectAll<Pick<SubjectRow, 'id' | 'curriculum' | 'name' | 'jjm'>>(() =>
      ctx.db.from('subjects').select('id, curriculum, name, jjm').order('id') as never,
    ).catch(() => [] as Pick<SubjectRow, 'id' | 'curriculum' | 'name' | 'jjm'>[]),
  ]);

  const curriculum = requestedCurriculum || (setting.active_curriculum ?? '').trim();

  const curriculumSubjects = sortSubjectsByRegulation(
    curriculum !== ''
      ? allSubjects.filter((s) => s.curriculum === curriculum)
      : allSubjects,
  );

  if (curriculum !== '' && curriculumSubjects.length === 0) {
    return flashError(
      ctx,
      `Belum ada mata pelajaran untuk kurikulum "${curriculum}" di Pengaturan → Mata Pelajaran.`,
    );
  }

  const academicYearId = activeYear ? Number(activeYear.id) : null;
  let classQuery = ctx.db.from('classes').select('id, academic_year_id, name, level').order('name').order('id');
  if (academicYearId !== null) classQuery = classQuery.eq('academic_year_id', academicYearId);
  const classes = await selectAll<Pick<ClassRow, 'id' | 'name' | 'level'>>(() => classQuery as never);

  if (teachers.length === 0) {
    return flashError(ctx, 'Belum ada data guru aktif untuk menyusun jadwal.');
  }
  if (classes.length === 0) {
    return flashError(ctx, 'Belum ada data kelas pada tahun ajaran aktif.');
  }

  let existingSchedules: TeachingScheduleRow[] = [];
  if (mode === 'fill') {
    existingSchedules = await selectAll<TeachingScheduleRow>(() => {
      let q = ctx.db.from('teaching_schedules').select('*').order('id');
      if (academicYearId !== null) q = q.eq('academic_year_id', academicYearId);
      return q as never;
    });
  }

  const plan = planAutoTeachingSchedules({
    teachers,
    classes,
    setting,
    rules,
    subjects: curriculumSubjects,
    existingSchedules,
    mode,
  });

  if (plan.items.length === 0) {
    return flashError(
      ctx,
      mode === 'fill'
        ? 'Semua slot jadwal kelas pada periode aktif sudah terisi.'
        : curriculum !== ''
          ? `Tidak ada guru aktif yang sesuai dengan mata pelajaran pada ${curriculum}.`
          : 'Tidak ada jadwal yang dapat disusun dari data guru aktif (pastikan jabatan memuat mata pelajaran).',
    );
  }

  if (mode === 'replace') {
    let delQ = ctx.db.from('teaching_schedules').delete();
    if (academicYearId !== null) delQ = delQ.eq('academic_year_id', academicYearId);
    const { error: delErr } = await delQ;
    if (delErr) throw new Error(delErr.message);
  }

  const nowIso = new Date().toISOString();
  const payload = plan.items.map((item) => ({
    academic_year_id: academicYearId,
    teacher_id: item.teacher_id,
    day_of_week: item.day_of_week,
    mapel: item.mapel,
    kelas: item.kelas,
    jam_ke: item.jam_ke,
    keterangan: null,
    created_at: nowIso,
    updated_at: nowIso,
  }));

  for (const part of chunk(payload, 200)) {
    const { error: insErr } = await ctx.db.from('teaching_schedules').insert(part);
    if (insErr) throw new Error(insErr.message);
  }

  const curriculumLabel = curriculum ? ` · ${curriculum}` : '';
  return flashSuccess(
    ctx,
    `Jadwal mengajar berhasil disusun (${plan.totalBlocks} sesi / ${plan.totalHours} JP untuk ${classes.length} kelas${curriculumLabel}).`,
  );
}

/** POST /teaching-schedules/clear */
export async function clearSchedulesAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const kelas = text(data, 'kelas');
  const activeYear = await activeAcademicYearRow(ctx.db);
  const academicYearId = activeYear ? Number(activeYear.id) : null;

  let query = ctx.db.from('teaching_schedules').delete();
  if (academicYearId !== null) {
    query = query.eq('academic_year_id', academicYearId);
  }
  if (kelas !== '') {
    query = query.eq('kelas', kelas);
  }

  const { error } = await query;
  if (error) throw new Error(error.message);

  return flashSuccess(
    ctx,
    kelas !== ''
      ? `Jadwal mengajar kelas ${kelas} berhasil dikosongkan.`
      : 'Seluruh jadwal mengajar pada periode aktif berhasil dikosongkan.',
  );
}
