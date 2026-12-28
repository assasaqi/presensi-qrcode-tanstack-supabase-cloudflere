import { activeAcademicYearRow, HttpError, requireUser, type Ctx } from '../context';
import { DAY_LABELS } from '../time';
import type { TeacherPicketScheduleRow } from '../types';
import { arrayValue, failure, intOrNull, isHHmm, readBody, text, timeToMinutes, type Data } from '../validate';
import { flashSuccess } from './respond';

export const PICKET_KEGIATAN_OPTIONS = [
  'Piket gerbang madrasah',
  'Piket kantor',
  'Piket kelas',
  'Piket halaman madrasah',
  'Piket kebersihan madrasah',
  'Piket kehadiran siswa',
  'Piket perpustakaan',
  'Piket UKS',
  'Piket ibadah',
  'Piket kegiatan madrasah',
] as const;

const PICKET_OPTION_BY_LOWER = new Map<string, string>(
  PICKET_KEGIATAN_OPTIONS.map((opt) => [opt.toLowerCase(), opt]),
);

export function parsePicketKegiatanList(value: unknown): string[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(value)) {
    rawItems = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        rawItems = Array.isArray(parsed) ? parsed : [trimmed];
      } catch {
        rawItems = trimmed.split(',');
      }
    } else {
      rawItems = trimmed.split(',');
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of rawItems) {
    if (typeof entry !== 'string') continue;
    const item = entry.trim();
    if (!item) continue;
    const canonical = PICKET_OPTION_BY_LOWER.get(item.toLowerCase()) ?? item;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(canonical);
  }
  return result;
}

export function normalizePicketKegiatan(value: unknown): { items: string[]; invalid: string[] } {
  const parsed = parsePicketKegiatanList(value);
  const items: string[] = [];
  const invalid: string[] = [];
  for (const entry of parsed) {
    const match = PICKET_OPTION_BY_LOWER.get(entry.toLowerCase());
    if (match) items.push(match);
    else invalid.push(entry);
  }
  return { items, invalid };
}

export function parseTeacherIds(data: Data): number[] {
  const rawList = arrayValue(data, 'teacher_ids');
  const candidates = rawList ?? (data.teacher_id !== undefined ? [data.teacher_id] : []);
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const item of candidates) {
    const id = intOrNull(item);
    if (id !== null && id > 0 && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

interface PicketInput {
  teacherIds: number[];
  dayOfWeek: number;
  jamMasuk: string | null;
  jamPulang: string | null;
  kegiatan: string | null;
}

async function validatePicketInput(ctx: Ctx, data: Data): Promise<PicketInput> {
  const teacherIds = parseTeacherIds(data);
  const dayOfWeek = intOrNull(data.day_of_week);
  const jamMasuk = text(data, 'jam_masuk');
  const jamPulang = text(data, 'jam_pulang');
  const parsedKegiatan = normalizePicketKegiatan(data.kegiatan);

  const errors: Record<string, string> = {};
  if (teacherIds.length === 0) errors.teacher_ids = 'Pilih minimal satu guru piket.';
  if (dayOfWeek === null) errors.day_of_week = 'Hari wajib dipilih.';
  else if (dayOfWeek < 1 || dayOfWeek > 7) errors.day_of_week = 'Hari tidak valid.';
  if (jamMasuk !== '' && !isHHmm(jamMasuk)) errors.jam_masuk = 'Format jam masuk tidak valid.';
  if (jamPulang !== '' && !isHHmm(jamPulang)) errors.jam_pulang = 'Format jam pulang tidak valid.';
  if (jamMasuk !== '' && jamPulang !== '' && isHHmm(jamMasuk) && isHHmm(jamPulang)) {
    if (timeToMinutes(jamPulang) < timeToMinutes(jamMasuk)) {
      errors.jam_pulang = 'Jam pulang tidak boleh lebih awal dari jam masuk.';
    }
  }
  if (parsedKegiatan.invalid.length > 0) {
    errors.kegiatan = 'Kegiatan tidak valid.';
  }
  if (Object.keys(errors).length > 0) failure(errors);

  const { data: foundTeachers, error: teacherErr } = await ctx.db
    .from('teachers')
    .select('id, name')
    .in('id', teacherIds);
  if (teacherErr) throw new Error(teacherErr.message);
  if (!foundTeachers || foundTeachers.length !== teacherIds.length) {
    failure({ teacher_ids: 'Sebagian guru yang dipilih tidak ditemukan.' });
  }

  return {
    teacherIds,
    dayOfWeek: dayOfWeek as number,
    jamMasuk: jamMasuk === '' ? null : jamMasuk,
    jamPulang: jamPulang === '' ? null : jamPulang,
    kegiatan: parsedKegiatan.items.length > 0 ? parsedKegiatan.items.join(', ') : null,
  };
}

async function findPicket(ctx: Ctx, id: number): Promise<TeacherPicketScheduleRow> {
  const { data, error } = await ctx.db.from('teacher_picket_schedules').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new HttpError(404, 'Jadwal piket tidak ditemukan.');
  return data as TeacherPicketScheduleRow;
}

/** POST /picket-schedules */
export async function storePicketScheduleAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const input = await validatePicketInput(ctx, data);
  const activeYear = await activeAcademicYearRow(ctx.db);
  const academicYearId = activeYear ? Number(activeYear.id) : null;
  const nowIso = new Date().toISOString();
  const rows = input.teacherIds.map((teacherId) => ({
    academic_year_id: academicYearId,
    teacher_id: teacherId,
    day_of_week: input.dayOfWeek,
    jam_masuk: input.jamMasuk,
    jam_pulang: input.jamPulang,
    kegiatan: input.kegiatan,
    created_at: nowIso,
    updated_at: nowIso,
  }));
  const { error } = await ctx.db.from('teacher_picket_schedules').insert(rows);
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      failure({
        teacher_ids:
          'Constraint unik harian di database masih aktif. Jalankan ALTER TABLE DROP CONSTRAINT teacher_picket_unique_day, atau tambahkan tugas pada jadwal yang sudah ada lewat Edit.',
      });
    }
    throw new Error(error.message);
  }
  const dayLabel = DAY_LABELS[input.dayOfWeek] ?? '-';
  if (input.teacherIds.length === 1) {
    const { data: teacher } = await ctx.db.from('teachers').select('name').eq('id', input.teacherIds[0]).maybeSingle();
    return flashSuccess(
      ctx,
      `Jadwal piket ${(teacher as { name?: string } | null)?.name ?? 'Guru'} hari ${dayLabel} berhasil ditambahkan.`,
    );
  }
  return flashSuccess(ctx, `${input.teacherIds.length} jadwal piket guru hari ${dayLabel} berhasil ditambahkan.`);
}

/** PUT /picket-schedules/:id */
export async function updatePicketScheduleAction(ctx: Ctx, id: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const existing = await findPicket(ctx, id);
  const { data } = await readBody(ctx);
  const input = await validatePicketInput(ctx, data);
  const nowIso = new Date().toISOString();
  const currentTeacherId = Number(existing.teacher_id);
  const primaryTeacherId = input.teacherIds.includes(currentTeacherId)
    ? currentTeacherId
    : input.teacherIds[0];

  const { error } = await ctx.db
    .from('teacher_picket_schedules')
    .update({
      teacher_id: primaryTeacherId,
      day_of_week: input.dayOfWeek,
      jam_masuk: input.jamMasuk,
      jam_pulang: input.jamPulang,
      kegiatan: input.kegiatan,
      updated_at: nowIso,
    })
    .eq('id', id);
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      failure({
        teacher_ids:
          'Constraint unik harian di database masih aktif. Jalankan ALTER TABLE DROP CONSTRAINT teacher_picket_unique_day terlebih dahulu.',
      });
    }
    throw new Error(error.message);
  }

  const activeYear = await activeAcademicYearRow(ctx.db);
  const extraTeacherIds = input.teacherIds.filter((tid) => tid !== primaryTeacherId);
  if (extraTeacherIds.length > 0) {
    const academicYearId =
      existing.academic_year_id != null
        ? Number(existing.academic_year_id)
        : activeYear
          ? Number(activeYear.id)
          : null;
    const extraRows = extraTeacherIds.map((teacherId) => ({
      academic_year_id: academicYearId,
      teacher_id: teacherId,
      day_of_week: input.dayOfWeek,
      jam_masuk: input.jamMasuk,
      jam_pulang: input.jamPulang,
      kegiatan: input.kegiatan,
      created_at: nowIso,
      updated_at: nowIso,
    }));
    const { error: extraErr } = await ctx.db.from('teacher_picket_schedules').insert(extraRows);
    if (extraErr) throw new Error(extraErr.message);
  }

  const dayLabel = DAY_LABELS[input.dayOfWeek] ?? '-';
  if (extraTeacherIds.length > 0) {
    return flashSuccess(
      ctx,
      `Jadwal piket diperbarui dan ${extraTeacherIds.length} guru tambahan hari ${dayLabel} berhasil ditambahkan.`,
    );
  }
  const { data: teacher } = await ctx.db.from('teachers').select('name').eq('id', primaryTeacherId).maybeSingle();
  return flashSuccess(
    ctx,
    `Jadwal piket ${(teacher as { name?: string } | null)?.name ?? 'Guru'} hari ${dayLabel} berhasil diperbarui.`,
  );
}

/** DELETE /picket-schedules/:id */
export async function destroyPicketScheduleAction(ctx: Ctx, id: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  await findPicket(ctx, id);
  const { error } = await ctx.db.from('teacher_picket_schedules').delete().eq('id', id);
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, 'Jadwal piket berhasil dihapus.');
}

/** PUT /picket-schedules/day/:day — sinkronkan seluruh guru piket untuk satu hari. */
export async function syncPicketDayAction(ctx: Ctx, origDay: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  if (!Number.isInteger(origDay) || origDay < 1 || origDay > 7) {
    throw new HttpError(404, 'Hari jadwal piket tidak ditemukan.');
  }
  const { data } = await readBody(ctx);
  const input = await validatePicketInput(ctx, data);
  const nowIso = new Date().toISOString();

  const activeYear = await activeAcademicYearRow(ctx.db);
  const academicYearId = activeYear ? Number(activeYear.id) : null;
  let fetchQuery = ctx.db
    .from('teacher_picket_schedules')
    .select('id, teacher_id')
    .eq('day_of_week', origDay)
    .order('id');
  if (academicYearId !== null) fetchQuery = fetchQuery.eq('academic_year_id', academicYearId);
  const { data: existingRows, error: fetchErr } = await fetchQuery;
  if (fetchErr) throw new Error(fetchErr.message);

  const existing = (existingRows ?? []) as Array<{ id: number; teacher_id: number }>;
  const wantedSet = new Set(input.teacherIds);
  const keptTeacherIds = new Set<number>();
  const deleteIds: number[] = [];

  for (const row of existing) {
    const tid = Number(row.teacher_id);
    if (wantedSet.has(tid) && !keptTeacherIds.has(tid)) {
      keptTeacherIds.add(tid);
      const { error: updErr } = await ctx.db
        .from('teacher_picket_schedules')
        .update({
          day_of_week: input.dayOfWeek,
          jam_masuk: input.jamMasuk,
          jam_pulang: input.jamPulang,
          kegiatan: input.kegiatan,
          updated_at: nowIso,
        })
        .eq('id', row.id);
      if (updErr) throw new Error(updErr.message);
    } else {
      deleteIds.push(Number(row.id));
    }
  }

  if (deleteIds.length > 0) {
    const { error: delErr } = await ctx.db.from('teacher_picket_schedules').delete().in('id', deleteIds);
    if (delErr) throw new Error(delErr.message);
  }

  const newTeacherIds = input.teacherIds.filter((tid) => !keptTeacherIds.has(tid));
  if (newTeacherIds.length > 0) {
    const newRows = newTeacherIds.map((teacherId) => ({
      academic_year_id: academicYearId,
      teacher_id: teacherId,
      day_of_week: input.dayOfWeek,
      jam_masuk: input.jamMasuk,
      jam_pulang: input.jamPulang,
      kegiatan: input.kegiatan,
      created_at: nowIso,
      updated_at: nowIso,
    }));
    const { error: insErr } = await ctx.db.from('teacher_picket_schedules').insert(newRows);
    if (insErr) throw new Error(insErr.message);
  }

  const dayLabel = DAY_LABELS[input.dayOfWeek] ?? '-';
  return flashSuccess(ctx, `Jadwal piket hari ${dayLabel} (${input.teacherIds.length} guru) berhasil diperbarui.`);
}

/** DELETE /picket-schedules/day/:day — hapus seluruh petugas piket pada satu hari. */
export async function destroyPicketDayAction(ctx: Ctx, day: number): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  if (!Number.isInteger(day) || day < 1 || day > 7) {
    throw new HttpError(404, 'Hari jadwal piket tidak ditemukan.');
  }
  const activeYear = await activeAcademicYearRow(ctx.db);
  let q = ctx.db.from('teacher_picket_schedules').delete().eq('day_of_week', day);
  if (activeYear) q = q.eq('academic_year_id', activeYear.id);
  const { error } = await q;
  if (error) throw new Error(error.message);
  return flashSuccess(ctx, `Jadwal piket hari ${DAY_LABELS[day] ?? '-'} berhasil dihapus.`);
}
