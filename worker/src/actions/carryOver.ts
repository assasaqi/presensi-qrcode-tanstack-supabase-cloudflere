import { activeAcademicYearRow, HttpError, jsonResponse, requireUser, type Ctx } from '../context';
import { chunk, selectAll } from '../db';
import { sortClasses } from '../pages/shared';
import { DAY_LABELS } from '../time';
import type {
  AcademicYearRow,
  ClassRow,
  StudentRow,
  TeacherPicketScheduleRow,
  TeacherRow,
  TeachingScheduleRow,
} from '../types';
import { arrayValue, failure, intOrNull, readBody, text, type Data } from '../validate';
import { flashError, flashSuccess } from './respond';
import { normalizeClass, parseJamSlots } from './schedules';

export type CarryOverScope = 'classes' | 'students' | 'teaching_schedules' | 'picket_schedules';

function parseCarryOverScope(raw: string | null): CarryOverScope {
  if (
    raw === 'classes' ||
    raw === 'students' ||
    raw === 'teaching_schedules' ||
    raw === 'picket_schedules'
  ) {
    return raw;
  }
  throw new HttpError(400, 'Jenis tarik data tidak valid.');
}

function normName(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLowerCase();
}

function parseIdArray(data: Data, key: string): number[] | null {
  if (!(key in data)) return null;
  const raw = arrayValue(data, key);
  if (!raw) return [];
  const out = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isSafeInteger(n) && n > 0) out.add(n);
  }
  return Array.from(out);
}

export function compareAcademicYearRows(
  a: Pick<AcademicYearRow, 'id' | 'name' | 'semester' | 'start_date'>,
  b: Pick<AcademicYearRow, 'id' | 'name' | 'semester' | 'start_date'>,
): number {
  const yearA = /^(\d{4})/.exec(a.name.trim());
  const yearB = /^(\d{4})/.exec(b.name.trim());
  if (yearA && yearB) {
    const keyA = Number(yearA[1]) * 10 + (a.semester === 'genap' ? 2 : 1);
    const keyB = Number(yearB[1]) * 10 + (b.semester === 'genap' ? 2 : 1);
    if (keyA !== keyB) return keyA - keyB;
  }
  const byDate = (a.start_date ?? '').localeCompare(b.start_date ?? '');
  if (byDate !== 0) return byDate;
  return Number(a.id) - Number(b.id);
}

async function resolveCarryOverYears(ctx: Ctx, sourceYearRaw: unknown): Promise<{
  activeYear: AcademicYearRow;
  sourceYear: AcademicYearRow;
}> {
  const activeYear = await activeAcademicYearRow(ctx.db);
  if (!activeYear) {
    failure({ source_year_id: 'Belum ada tahun ajaran aktif.' });
  }
  const sourceYearId = intOrNull(sourceYearRaw);
  if (sourceYearId === null) {
    failure({ source_year_id: 'Pilih tahun ajaran sumber terlebih dahulu.' });
  }
  if (Number(sourceYearId) === Number(activeYear.id)) {
    failure({ source_year_id: 'Tahun ajaran sumber tidak boleh sama dengan tahun ajaran aktif.' });
  }
  const { data: sourceRow, error } = await ctx.db
    .from('academic_years')
    .select('*')
    .eq('id', sourceYearId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!sourceRow) failure({ source_year_id: 'Tahun ajaran sumber tidak ditemukan.' });
  const typedSource = sourceRow as AcademicYearRow;
  if (compareAcademicYearRows(typedSource, activeYear) >= 0) {
    failure({ source_year_id: 'Tahun ajaran sumber harus merupakan periode sebelum tahun ajaran aktif.' });
  }
  return { activeYear, sourceYear: typedSource };
}

export function planClassCarryOver(params: {
  sourceClasses: ClassRow[];
  targetClasses: ClassRow[];
  selectedIds: number[] | null;
  validTeacherIds: Set<number>;
}): { toCreate: ClassRow[]; skipped: number } {
  const existingNames = new Set(params.targetClasses.map((c) => normName(c.name)));
  const selectedSet = params.selectedIds ? new Set(params.selectedIds) : null;
  const toCreate: ClassRow[] = [];
  let skipped = 0;

  for (const cls of params.sourceClasses) {
    if (selectedSet && !selectedSet.has(Number(cls.id))) continue;
    const key = normName(cls.name);
    if (existingNames.has(key)) {
      skipped++;
      continue;
    }
    existingNames.add(key);
    const homeroomId =
      cls.homeroom_teacher_id && params.validTeacherIds.has(Number(cls.homeroom_teacher_id))
        ? Number(cls.homeroom_teacher_id)
        : null;
    toCreate.push({ ...cls, homeroom_teacher_id: homeroomId });
  }
  return { toCreate, skipped };
}

export function planTeachingScheduleCarryOver(params: {
  sourceSchedules: TeachingScheduleRow[];
  targetSchedules: TeachingScheduleRow[];
  selectedIds: number[] | null;
  activeTeacherIds: Set<number>;
}): { toCreate: TeachingScheduleRow[]; skipped: number } {
  const selectedSet = params.selectedIds ? new Set(params.selectedIds) : null;
  const existingTarget = params.targetSchedules.map((row) => ({
    day: Number(row.day_of_week),
    teacherId: Number(row.teacher_id),
    kelas: normalizeClass(row.kelas ?? ''),
    slots: new Set(parseJamSlots(row.jam_ke)),
  }));

  const toCreate: TeachingScheduleRow[] = [];
  let skipped = 0;

  for (const row of params.sourceSchedules) {
    if (selectedSet && !selectedSet.has(Number(row.id))) continue;
    const teacherId = Number(row.teacher_id);
    if (!params.activeTeacherIds.has(teacherId)) {
      skipped++;
      continue;
    }
    const day = Number(row.day_of_week);
    const kelas = normalizeClass(row.kelas ?? '');
    const slots = parseJamSlots(row.jam_ke);

    const hasConflict = existingTarget.some((ex) => {
      if (ex.day !== day) return false;
      const overlap = slots.length === 0 || slots.some((slot) => ex.slots.has(slot));
      if (!overlap) return false;
      if (ex.teacherId === teacherId) return true;
      if (kelas !== '' && ex.kelas === kelas) return true;
      return false;
    });

    if (hasConflict) {
      skipped++;
      continue;
    }

    existingTarget.push({ day, teacherId, kelas, slots: new Set(slots) });
    toCreate.push(row);
  }
  return { toCreate, skipped };
}

export function planPicketScheduleCarryOver(params: {
  sourcePickets: TeacherPicketScheduleRow[];
  targetPickets: TeacherPicketScheduleRow[];
  selectedIds: number[] | null;
  activeTeacherIds: Set<number>;
}): { toCreate: TeacherPicketScheduleRow[]; skipped: number } {
  const selectedSet = params.selectedIds ? new Set(params.selectedIds) : null;
  const existingPairs = new Set(
    params.targetPickets.map((row) => `${Number(row.day_of_week)}:${Number(row.teacher_id)}`),
  );

  const toCreate: TeacherPicketScheduleRow[] = [];
  let skipped = 0;

  for (const row of params.sourcePickets) {
    if (selectedSet && !selectedSet.has(Number(row.id))) continue;
    const teacherId = Number(row.teacher_id);
    if (!params.activeTeacherIds.has(teacherId)) {
      skipped++;
      continue;
    }
    const pairKey = `${Number(row.day_of_week)}:${teacherId}`;
    if (existingPairs.has(pairKey)) {
      skipped++;
      continue;
    }
    existingPairs.add(pairKey);
    toCreate.push(row);
  }
  return { toCreate, skipped };
}

/** GET /api/carry-over/preview?source_year_id=X&scope=... */
export async function carryOverPreviewAction(ctx: Ctx): Promise<Response> {
  const scope = parseCarryOverScope(ctx.url.searchParams.get('scope'));
  if (scope === 'teaching_schedules' || scope === 'picket_schedules') {
    await requireUser(ctx, ['admin'], true);
  } else {
    await requireUser(ctx, ['admin']);
  }

  const { activeYear, sourceYear } = await resolveCarryOverYears(
    ctx,
    ctx.url.searchParams.get('source_year_id'),
  );

  if (scope === 'classes') {
    const [sourceClasses, targetClasses, sourceStudents, teachers] = await Promise.all([
      selectAll<ClassRow>(() =>
        ctx.db.from('classes').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
      ),
      selectAll<ClassRow>(() =>
        ctx.db.from('classes').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
      ),
      selectAll<Pick<StudentRow, 'id' | 'class_id'>>(() =>
        ctx.db.from('students').select('id, class_id').eq('academic_year_id', sourceYear.id).order('id') as never,
      ),
      selectAll<Pick<TeacherRow, 'id' | 'name'>>(() =>
        ctx.db.from('teachers').select('id, name').order('id') as never,
      ),
    ]);

    const targetNames = new Set(targetClasses.map((c) => normName(c.name)));
    const teacherMap = new Map(teachers.map((t) => [Number(t.id), t.name]));
    const countByClass = new Map<number, number>();
    for (const st of sourceStudents) {
      const cid = Number(st.class_id);
      countByClass.set(cid, (countByClass.get(cid) ?? 0) + 1);
    }

    return jsonResponse(ctx, {
      scope,
      items: sortClasses(sourceClasses).map((c) => ({
        id: Number(c.id),
        name: c.name,
        level: c.level,
        homeroomTeacherName: c.homeroom_teacher_id
          ? (teacherMap.get(Number(c.homeroom_teacher_id)) ?? null)
          : null,
        studentCount: countByClass.get(Number(c.id)) ?? 0,
        alreadyExists: targetNames.has(normName(c.name)),
      })),
    });
  }

  if (scope === 'students') {
    const [sourceClasses, targetClasses, sourceStudents, targetStudents] = await Promise.all([
      selectAll<ClassRow>(() =>
        ctx.db.from('classes').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
      ),
      selectAll<ClassRow>(() =>
        ctx.db.from('classes').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
      ),
      selectAll<StudentRow>(() =>
        ctx.db.from('students').select('*').eq('academic_year_id', sourceYear.id).order('name').order('id') as never,
      ),
      selectAll<Pick<StudentRow, 'id' | 'nisn' | 'qr_token'>>(() =>
        ctx.db.from('students').select('id, nisn, qr_token').eq('academic_year_id', activeYear.id).order('id') as never,
      ),
    ]);

    const classMap = new Map(sourceClasses.map((c) => [Number(c.id), c]));
    const existingNisn = new Set(
      targetStudents.map((s) => (s.nisn ?? '').trim()).filter((v) => v !== ''),
    );
    const existingQr = new Set(targetStudents.map((s) => s.qr_token));
    const countByClass = new Map<number, number>();
    for (const s of sourceStudents) {
      const cid = Number(s.class_id);
      countByClass.set(cid, (countByClass.get(cid) ?? 0) + 1);
    }

    return jsonResponse(ctx, {
      scope,
      sourceClasses: sortClasses(sourceClasses).map((c) => ({
        id: Number(c.id),
        name: c.name,
        level: c.level,
        studentCount: countByClass.get(Number(c.id)) ?? 0,
      })),
      targetClasses: sortClasses(targetClasses).map((c) => ({
        id: Number(c.id),
        name: c.name,
        level: c.level,
      })),
      items: sourceStudents.map((s) => {
        const nisn = (s.nisn ?? '').trim();
        const alreadyExists =
          (nisn !== '' && existingNisn.has(nisn)) || existingQr.has(s.qr_token);
        const cls = classMap.get(Number(s.class_id));
        return {
          id: Number(s.id),
          name: s.name,
          nisn: s.nisn ?? null,
          nis: s.nis ?? null,
          gender: s.gender,
          classId: Number(s.class_id),
          className: cls?.name ?? '-',
          isActive: Boolean(s.is_active),
          alreadyExists,
        };
      }),
    });
  }

  if (scope === 'teaching_schedules') {
    const [sourceRows, targetRows, teachers] = await Promise.all([
      selectAll<TeachingScheduleRow>(() =>
        ctx.db.from('teaching_schedules').select('*').eq('academic_year_id', sourceYear.id).order('day_of_week').order('id') as never,
      ),
      selectAll<TeachingScheduleRow>(() =>
        ctx.db.from('teaching_schedules').select('*').eq('academic_year_id', activeYear.id).order('day_of_week').order('id') as never,
      ),
      selectAll<Pick<TeacherRow, 'id' | 'name' | 'is_active'>>(() =>
        ctx.db.from('teachers').select('id, name, is_active').order('id') as never,
      ),
    ]);

    const teacherMap = new Map(teachers.map((t) => [Number(t.id), t]));
    const activeTeacherIds = new Set(teachers.filter((t) => t.is_active).map((t) => Number(t.id)));
    const plan = planTeachingScheduleCarryOver({
      sourceSchedules: sourceRows,
      targetSchedules: targetRows,
      selectedIds: null,
      activeTeacherIds,
    });
    const eligibleIds = new Set(plan.toCreate.map((r) => Number(r.id)));

    return jsonResponse(ctx, {
      scope,
      items: sourceRows.map((row) => {
        const teacher = teacherMap.get(Number(row.teacher_id));
        return {
          id: Number(row.id),
          teacherId: Number(row.teacher_id),
          teacherName: teacher?.name ?? 'Guru terhapus',
          teacherActive: Boolean(teacher?.is_active),
          dayOfWeek: Number(row.day_of_week),
          dayLabel: DAY_LABELS[Number(row.day_of_week)] ?? '-',
          mapel: row.mapel,
          kelas: row.kelas ?? '-',
          jamKe: row.jam_ke ?? '-',
          alreadyExists: !eligibleIds.has(Number(row.id)),
        };
      }),
    });
  }

  const [sourcePickets, targetPickets, teachers] = await Promise.all([
    selectAll<TeacherPicketScheduleRow>(() =>
      ctx.db.from('teacher_picket_schedules').select('*').eq('academic_year_id', sourceYear.id).order('day_of_week').order('id') as never,
    ),
    selectAll<TeacherPicketScheduleRow>(() =>
      ctx.db.from('teacher_picket_schedules').select('*').eq('academic_year_id', activeYear.id).order('day_of_week').order('id') as never,
    ),
    selectAll<Pick<TeacherRow, 'id' | 'name' | 'is_active'>>(() =>
      ctx.db.from('teachers').select('id, name, is_active').order('id') as never,
    ),
  ]);

  const teacherMap = new Map(teachers.map((t) => [Number(t.id), t]));
  const activeTeacherIds = new Set(teachers.filter((t) => t.is_active).map((t) => Number(t.id)));
  const plan = planPicketScheduleCarryOver({
    sourcePickets,
    targetPickets,
    selectedIds: null,
    activeTeacherIds,
  });
  const eligibleIds = new Set(plan.toCreate.map((r) => Number(r.id)));

  return jsonResponse(ctx, {
    scope,
    items: sourcePickets.map((row) => {
      const teacher = teacherMap.get(Number(row.teacher_id));
      return {
        id: Number(row.id),
        teacherId: Number(row.teacher_id),
        teacherName: teacher?.name ?? 'Guru terhapus',
        teacherActive: Boolean(teacher?.is_active),
        dayOfWeek: Number(row.day_of_week),
        dayLabel: DAY_LABELS[Number(row.day_of_week)] ?? '-',
        jamMasuk: row.jam_masuk ?? '',
        jamPulang: row.jam_pulang ?? '',
        kegiatan: row.kegiatan ?? '',
        alreadyExists: !eligibleIds.has(Number(row.id)),
      };
    }),
  });
}

/** POST /classes/carry-over */
export async function carryOverClassesAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);
  const { activeYear, sourceYear } = await resolveCarryOverYears(ctx, data.source_year_id);
  const selectedIds = parseIdArray(data, 'class_ids');
  if (selectedIds !== null && selectedIds.length === 0) {
    failure({ class_ids: 'Pilih minimal 1 kelas yang ingin ditarik.' });
  }

  const [sourceClasses, targetClasses, teachers] = await Promise.all([
    selectAll<ClassRow>(() =>
      ctx.db.from('classes').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
    ),
    selectAll<ClassRow>(() =>
      ctx.db.from('classes').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
    ),
    selectAll<Pick<TeacherRow, 'id'>>(() => ctx.db.from('teachers').select('id').order('id') as never),
  ]);

  if (sourceClasses.length === 0) {
    return flashError(ctx, `Tidak ada data kelas pada ${sourceYear.name} (${sourceYear.semester}).`);
  }

  const validTeacherIds = new Set(teachers.map((t) => Number(t.id)));
  const { toCreate, skipped } = planClassCarryOver({
    sourceClasses,
    targetClasses,
    selectedIds,
    validTeacherIds,
  });

  if (toCreate.length === 0) {
    return flashError(ctx, 'Semua kelas yang dipilih sudah ada di tahun ajaran aktif.');
  }

  const nowIso = new Date().toISOString();
  const rows = toCreate.map((c) => ({
    academic_year_id: activeYear.id,
    name: c.name,
    level: c.level,
    homeroom_teacher_id: c.homeroom_teacher_id,
    created_at: nowIso,
    updated_at: nowIso,
  }));
  for (const part of chunk(rows, 100)) {
    const { error } = await ctx.db.from('classes').insert(part);
    if (error) throw new Error(error.message);
  }

  return flashSuccess(
    ctx,
    skipped > 0
      ? `${rows.length} kelas berhasil ditarik (${skipped} dilewati karena sudah ada).`
      : `${rows.length} kelas berhasil ditarik ke ${activeYear.name} (${activeYear.semester}).`,
  );
}

/** POST /students/carry-over */
export async function carryOverStudentsAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { data } = await readBody(ctx);
  const { activeYear, sourceYear } = await resolveCarryOverYears(ctx, data.source_year_id);
  const sourceClassId = intOrNull(data.source_class_id);
  const rawTargetClass = text(data, 'target_class_id');
  const selectedIds = parseIdArray(data, 'student_ids');
  if (selectedIds !== null && selectedIds.length === 0) {
    failure({ student_ids: 'Pilih minimal 1 siswa yang ingin ditarik.' });
  }

  const [sourceClasses, targetClasses, sourceStudents, targetStudents, teachers] = await Promise.all([
    selectAll<ClassRow>(() =>
      ctx.db.from('classes').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
    ),
    selectAll<ClassRow>(() =>
      ctx.db.from('classes').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
    ),
    selectAll<StudentRow>(() => {
      let q = ctx.db.from('students').select('*').eq('academic_year_id', sourceYear.id).order('id');
      if (sourceClassId !== null) q = q.eq('class_id', sourceClassId);
      return q as never;
    }),
    selectAll<Pick<StudentRow, 'id' | 'nisn' | 'qr_token'>>(() =>
      ctx.db.from('students').select('id, nisn, qr_token').eq('academic_year_id', activeYear.id).order('id') as never,
    ),
    selectAll<Pick<TeacherRow, 'id'>>(() => ctx.db.from('teachers').select('id').order('id') as never),
  ]);

  const selectedSet = selectedIds ? new Set(selectedIds) : null;
  const candidates = selectedSet
    ? sourceStudents.filter((s) => selectedSet.has(Number(s.id)))
    : sourceStudents;

  if (candidates.length === 0) {
    return flashError(ctx, 'Tidak ada data siswa yang dipilih pada periode sumber.');
  }

  let fixedTargetClassId: number | null = null;
  if (rawTargetClass !== '' && rawTargetClass !== 'auto') {
    const parsedTarget = intOrNull(rawTargetClass);
    const matchTarget = targetClasses.find((c) => Number(c.id) === parsedTarget);
    if (!matchTarget) {
      failure({ target_class_id: 'Kelas tujuan pada periode aktif tidak ditemukan.' });
    }
    fixedTargetClassId = Number(matchTarget.id);
  }

  const sourceClassMap = new Map(sourceClasses.map((c) => [Number(c.id), c]));
  const targetClassByName = new Map(targetClasses.map((c) => [normName(c.name), Number(c.id)]));
  const validTeacherIds = new Set(teachers.map((t) => Number(t.id)));
  const existingNisn = new Set(
    targetStudents.map((s) => (s.nisn ?? '').trim()).filter((v) => v !== ''),
  );
  const existingQr = new Set(targetStudents.map((s) => s.qr_token));
  const nowIso = new Date().toISOString();

  // Mode otomatis: buat kelas yang belum ada pada periode aktif sesuai nama kelas asal.
  if (fixedTargetClassId === null) {
    const neededSourceClassIds = Array.from(new Set(candidates.map((s) => Number(s.class_id))));
    for (const srcCid of neededSourceClassIds) {
      const srcClass = sourceClassMap.get(srcCid);
      if (!srcClass) continue;
      const key = normName(srcClass.name);
      if (targetClassByName.has(key)) continue;
      const homeroomId =
        srcClass.homeroom_teacher_id && validTeacherIds.has(Number(srcClass.homeroom_teacher_id))
          ? Number(srcClass.homeroom_teacher_id)
          : null;
      const { error: insClsErr } = await ctx.db.from('classes').insert({
        academic_year_id: activeYear.id,
        name: srcClass.name,
        level: srcClass.level,
        homeroom_teacher_id: homeroomId,
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (insClsErr) throw new Error(insClsErr.message);
      const { data: createdCls, error: fetchClsErr } = await ctx.db
        .from('classes')
        .select('id, name')
        .eq('academic_year_id', activeYear.id)
        .eq('name', srcClass.name)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fetchClsErr) throw new Error(fetchClsErr.message);
      if (createdCls) {
        targetClassByName.set(key, Number((createdCls as { id: number }).id));
      }
    }
  }

  const rowsToInsert: Record<string, unknown>[] = [];
  let skipped = 0;

  for (const s of candidates) {
    const nisn = (s.nisn ?? '').trim();
    if ((nisn !== '' && existingNisn.has(nisn)) || existingQr.has(s.qr_token)) {
      skipped++;
      continue;
    }
    let destClassId = fixedTargetClassId;
    if (destClassId === null) {
      const srcCls = sourceClassMap.get(Number(s.class_id));
      destClassId = srcCls ? (targetClassByName.get(normName(srcCls.name)) ?? null) : null;
    }
    if (!destClassId) {
      skipped++;
      continue;
    }

    if (nisn !== '') existingNisn.add(nisn);
    existingQr.add(s.qr_token);
    rowsToInsert.push({
      academic_year_id: activeYear.id,
      nisn: nisn === '' ? null : nisn,
      nis: s.nis ?? null,
      name: s.name,
      gender: s.gender,
      class_id: destClassId,
      parent_phone: s.parent_phone ?? null,
      photo_path: s.photo_path ?? null,
      qr_token: s.qr_token,
      is_active: Boolean(s.is_active),
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  if (rowsToInsert.length === 0) {
    return flashError(ctx, 'Semua siswa yang dipilih sudah terdaftar di tahun ajaran aktif.');
  }

  for (const part of chunk(rowsToInsert, 100)) {
    const { error } = await ctx.db.from('students').insert(part);
    if (error) throw new Error(error.message);
  }

  return flashSuccess(
    ctx,
    skipped > 0
      ? `${rowsToInsert.length} siswa berhasil ditarik (${skipped} dilewati karena sudah terdaftar).`
      : `${rowsToInsert.length} siswa berhasil ditarik ke ${activeYear.name} (${activeYear.semester}).`,
  );
}

/** POST /teaching-schedules/carry-over */
export async function carryOverTeachingSchedulesAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const { activeYear, sourceYear } = await resolveCarryOverYears(ctx, data.source_year_id);
  const selectedIds = parseIdArray(data, 'schedule_ids');
  if (selectedIds !== null && selectedIds.length === 0) {
    failure({ schedule_ids: 'Pilih minimal 1 jadwal mengajar yang ingin ditarik.' });
  }

  const [sourceRows, targetRows, teachers] = await Promise.all([
    selectAll<TeachingScheduleRow>(() =>
      ctx.db.from('teaching_schedules').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
    ),
    selectAll<TeachingScheduleRow>(() =>
      ctx.db.from('teaching_schedules').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
    ),
    selectAll<Pick<TeacherRow, 'id' | 'is_active'>>(() =>
      ctx.db.from('teachers').select('id, is_active').eq('is_active', true).order('id') as never,
    ),
  ]);

  if (sourceRows.length === 0) {
    return flashError(ctx, `Tidak ada jadwal mengajar pada ${sourceYear.name} (${sourceYear.semester}).`);
  }

  const activeTeacherIds = new Set(teachers.map((t) => Number(t.id)));
  const { toCreate, skipped } = planTeachingScheduleCarryOver({
    sourceSchedules: sourceRows,
    targetSchedules: targetRows,
    selectedIds,
    activeTeacherIds,
  });

  if (toCreate.length === 0) {
    return flashError(ctx, 'Tidak ada jadwal baru yang dapat ditarik (sudah ada, bentrok, atau guru nonaktif).');
  }

  const nowIso = new Date().toISOString();
  const rows = toCreate.map((r) => ({
    academic_year_id: activeYear.id,
    teacher_id: Number(r.teacher_id),
    day_of_week: Number(r.day_of_week),
    mapel: r.mapel,
    kelas: r.kelas,
    jam_ke: r.jam_ke,
    keterangan: r.keterangan,
    created_at: nowIso,
    updated_at: nowIso,
  }));
  for (const part of chunk(rows, 100)) {
    const { error } = await ctx.db.from('teaching_schedules').insert(part);
    if (error) throw new Error(error.message);
  }

  return flashSuccess(
    ctx,
    skipped > 0
      ? `${rows.length} jadwal mengajar berhasil ditarik (${skipped} dilewati karena duplikat/bentrok/guru nonaktif).`
      : `${rows.length} jadwal mengajar berhasil ditarik ke ${activeYear.name} (${activeYear.semester}).`,
  );
}

/** POST /picket-schedules/carry-over */
export async function carryOverPicketSchedulesAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin'], true);
  const { data } = await readBody(ctx);
  const { activeYear, sourceYear } = await resolveCarryOverYears(ctx, data.source_year_id);
  const selectedIds = parseIdArray(data, 'picket_ids');
  if (selectedIds !== null && selectedIds.length === 0) {
    failure({ picket_ids: 'Pilih minimal 1 jadwal piket yang ingin ditarik.' });
  }

  const [sourcePickets, targetPickets, teachers] = await Promise.all([
    selectAll<TeacherPicketScheduleRow>(() =>
      ctx.db.from('teacher_picket_schedules').select('*').eq('academic_year_id', sourceYear.id).order('id') as never,
    ),
    selectAll<TeacherPicketScheduleRow>(() =>
      ctx.db.from('teacher_picket_schedules').select('*').eq('academic_year_id', activeYear.id).order('id') as never,
    ),
    selectAll<Pick<TeacherRow, 'id' | 'is_active'>>(() =>
      ctx.db.from('teachers').select('id, is_active').eq('is_active', true).order('id') as never,
    ),
  ]);

  if (sourcePickets.length === 0) {
    return flashError(ctx, `Tidak ada jadwal piket pada ${sourceYear.name} (${sourceYear.semester}).`);
  }

  const activeTeacherIds = new Set(teachers.map((t) => Number(t.id)));
  const { toCreate, skipped } = planPicketScheduleCarryOver({
    sourcePickets,
    targetPickets,
    selectedIds,
    activeTeacherIds,
  });

  if (toCreate.length === 0) {
    return flashError(ctx, 'Tidak ada jadwal piket baru yang dapat ditarik (sudah ada atau guru nonaktif).');
  }

  const nowIso = new Date().toISOString();
  const rows = toCreate.map((r) => ({
    academic_year_id: activeYear.id,
    teacher_id: Number(r.teacher_id),
    day_of_week: Number(r.day_of_week),
    jam_masuk: r.jam_masuk,
    jam_pulang: r.jam_pulang,
    kegiatan: r.kegiatan,
    created_at: nowIso,
    updated_at: nowIso,
  }));
  for (const part of chunk(rows, 100)) {
    const { error } = await ctx.db.from('teacher_picket_schedules').insert(part);
    if (error) throw new Error(error.message);
  }

  return flashSuccess(
    ctx,
    skipped > 0
      ? `${rows.length} penugasan piket berhasil ditarik (${skipped} dilewati karena sudah ada atau guru nonaktif).`
      : `${rows.length} penugasan piket berhasil ditarik ke ${activeYear.name} (${activeYear.semester}).`,
  );
}
