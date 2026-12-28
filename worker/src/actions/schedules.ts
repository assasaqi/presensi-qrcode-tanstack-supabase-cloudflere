import { activeAcademicYearRow, HttpError, requireUser, type Ctx } from '../context';
import { DAY_LABELS } from '../time';
import type { TeachingScheduleRow } from '../types';
import { arrayValue, failure, intOrNull, readBody, text, type Data } from '../validate';
import { flashSuccess } from './respond';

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
