import { activeAcademicYearRow, getSetting, HttpError, requireUser, withCookies, type Ctx } from '../context';
import { chunk, selectAll } from '../db';
import { buildDailyExportDataset, buildMonthlyMatrix, buildMonthlyMatrixBatch, holidaysInRange, principalTitle, teacherMonthlyDataset } from '../export/datasets';
import { downloadLogo, resolveLogoDataUri, resolveStoredImageDataUri } from '../export/logo';
import { drawAttendanceReportPdf, drawQrCardsPdf, type QrCardItem } from '../export/pdf';
import type { ExportPayload } from '../export/types';
import { buildAttendanceXlsx, buildImportTemplateXlsx } from '../export/xlsx';
import { resolveGuruTeacher } from '../pages/guru';
import { buildTeachingScheduleRecapData } from '../pages/schedules';
import type { ClassWithTeacher } from '../pages/shared';
import { formatDateId, formatMonthId, monthRange, nowInTz, printedAtLabel, sanitizeDate, sanitizeMonth } from '../time';
import type { AttendanceRow, StudentRow, TeacherRow } from '../types';

type ExportData = Omit<
  ExportPayload,
  'setting' | 'logo' | 'format' | 'baseFilename' | 'printedAt' | 'signedDate' | 'principalTitle'
>;

const PDF_MIME = 'application/pdf';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function localStamp(local: { date: string; time: string }): string {
  return `${local.date.replace(/-/g, '')}_${local.time.replace(/:/g, '')}`;
}

function fileResponse(ctx: Ctx, bytes: Uint8Array, contentType: string, filename: string, cacheControl = 'no-store'): Response {
  const res = new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
  return withCookies(ctx, res);
}

async function sendExport(
  ctx: Ctx,
  format: 'pdf' | 'xlsx',
  baseFilename: string,
  data: ExportData,
): Promise<Response> {
  const setting = await getSetting(ctx);
  const now = new Date();
  const tz = setting.timezone || 'Asia/Jakarta';
  const local = nowInTz(tz, now);
  const payload: ExportPayload = {
    ...data,
    setting,
    format,
    baseFilename,
    printedAt: printedAtLabel(now, tz),
    signedDate: formatDateId(local.date),
    principalTitle: principalTitle(setting),
  };
  if (format === 'pdf') {
    payload.logo = await resolveLogoDataUri(ctx, setting);
    const bytes = drawAttendanceReportPdf(payload);
    return fileResponse(ctx, bytes, PDF_MIME, `${baseFilename}.pdf`);
  }
  const bytes = buildAttendanceXlsx(payload);
  return fileResponse(ctx, bytes, XLSX_MIME, `${baseFilename}.xlsx`);
}

function embeddedTeacher(row: { teachers?: { name: string; nip: string | null } | { name: string; nip: string | null }[] | null }): { name: string; nip: string | null } | null {
  const t = row.teachers;
  if (!t) return null;
  return Array.isArray(t) ? (t[0] ?? null) : t;
}

function embeddedClassName(row: { classes?: { name: string } | { name: string }[] | null }): string | null {
  const c = row.classes;
  if (!c) return null;
  return (Array.isArray(c) ? c[0]?.name : c.name) ?? null;
}

/** GET /reports/export — laporan harian (PDF/XLSX). */
export async function dailyExportAction(ctx: Ctx): Promise<Response> {
  const user = await requireUser(ctx, ['admin', 'piket', 'wali_kelas', 'kepala_madrasah'], {
    allowStudentPicket: true,
  });
  const setting = await getSetting(ctx);
  const local = nowInTz(setting.timezone || 'Asia/Jakarta');
  const sp = ctx.url.searchParams;

  const format: 'pdf' | 'xlsx' = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const target: 'teacher' | 'student' = sp.get('target') === 'teacher' ? 'teacher' : 'student';
  const date = sanitizeDate(sp.get('date'), local.date);
  const rawClass = sp.get('class_id');
  let classId: number | null = rawClass ? Math.trunc(Number(rawClass)) : null;
  if (classId !== null && !Number.isFinite(classId)) classId = null;
  if (classId === 0) classId = null;

  const isStudentPicketOnly =
    !['admin', 'piket', 'kepala_madrasah'].includes(user.role) && user.isStudentPicketToday;
  if (isStudentPicketOnly) {
    if (target === 'teacher') {
      throw new HttpError(403, 'Guru piket kehadiran siswa hanya dapat mengekspor rekap siswa.');
    }
  } else if (user.role === 'wali_kelas') {
    const allowed = user.homeroomClassIds;
    if (target === 'teacher') throw new HttpError(403, 'Wali kelas tidak dapat mengekspor rekap guru.');
    if (classId && !allowed.includes(classId)) throw new HttpError(403, 'Kelas di luar perwalian Anda.');
    if (!classId) classId = allowed[0] ?? -1;
  }

  let schoolClass: ClassWithTeacher | null = null;
  if (classId) {
    const { data, error } = await ctx.db
      .from('classes')
      .select('*, teachers!homeroom_teacher_id(name, nip)')
      .eq('id', classId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    schoolClass = (data as ClassWithTeacher | null) ?? null;
  }
  const className = schoolClass?.name ?? 'Semua Kelas';
  const teacher = schoolClass ? embeddedTeacher(schoolClass) : null;
  const homeroomSignatory =
    target === 'student' && schoolClass
      ? {
          className: schoolClass.name,
          name: teacher?.name || '........................',
          nip: teacher?.nip || '',
        }
      : null;

  const dataset = await buildDailyExportDataset(ctx, target, date, classId);

  return sendExport(ctx, format, `presensiqr-daily-${target}-${localStamp(local)}`, {
    title: dataset.title,
    periodLabel: dataset.periodLabel,
    targetLabel: target === 'teacher' ? 'Guru' : `Siswa (${className})`,
    headers: dataset.headers,
    rows: dataset.rows,
    summaryRow: null,
    summaryNote: dataset.summaryNote,
    centerCols: dataset.centerCols,
    rightCols: [],
    homeroomSignatory,
  });
}

/** GET /reports/monthly/export — matriks bulanan seluruh guru atau siswa (PDF/XLSX). */
export async function monthlyExportAction(ctx: Ctx): Promise<Response> {
  const user = await requireUser(ctx, ['admin', 'wali_kelas']);
  const setting = await getSetting(ctx);
  const local = nowInTz(setting.timezone || 'Asia/Jakarta');
  const sp = ctx.url.searchParams;

  const format: 'pdf' | 'xlsx' = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const target: 'teacher' | 'student' = sp.get('target') === 'teacher' ? 'teacher' : 'student';
  const entityId = Number.parseInt(sp.get('entity_id') ?? '0', 10) || 0;
  const rawClass = sp.get('class_id');
  const classId: number | null =
    rawClass && rawClass !== 'all' ? (Number.parseInt(rawClass, 10) || null) : null;
  const searchQuery = (sp.get('q') ?? '').trim().toLowerCase();
  const month = sanitizeMonth(sp.get('month'), local.date.slice(0, 7));

  const allTeachersMatrix = target === 'teacher' && entityId <= 0;
  const allStudentsMatrix = target === 'student' && entityId <= 0;
  if (entityId <= 0 && !allTeachersMatrix && !allStudentsMatrix) {
    throw new HttpError(404, 'Data tidak ditemukan.');
  }

  interface EntityInfo {
    id: number;
    name: string;
    nip: string | null;
    nisn: string | null;
    className: string | null;
  }
  let entity: EntityInfo | null = null;

  if (user.role === 'wali_kelas') {
    if (target === 'teacher') throw new HttpError(403, 'Wali kelas tidak dapat mengunduh rekap guru.');
    if (allStudentsMatrix) {
      if (classId && !user.homeroomClassIds.includes(classId)) {
        throw new HttpError(403, 'Kelas di luar perwalian Anda.');
      }
    } else {
      const { data, error } = await ctx.db
        .from('students')
        .select('*, classes!class_id(name)')
        .eq('id', entityId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new HttpError(404, 'Data tidak ditemukan.');
      const row = data as StudentRow & { classes?: { name: string } | { name: string }[] | null };
      if (!user.homeroomClassIds.includes(Number(row.class_id))) {
        throw new HttpError(403, 'Siswa di luar perwalian Anda.');
      }
      entity = { id: Number(row.id), name: row.name, nip: null, nisn: row.nisn ?? null, className: embeddedClassName(row) };
    }
  } else if (!allTeachersMatrix && !allStudentsMatrix) {
    if (target === 'teacher') {
      const { data, error } = await ctx.db.from('teachers').select('*').eq('id', entityId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new HttpError(404, 'Data tidak ditemukan.');
      const t = data as TeacherRow;
      entity = { id: Number(t.id), name: t.name, nip: t.nip ?? null, nisn: null, className: null };
    } else {
      const { data, error } = await ctx.db
        .from('students')
        .select('*, classes!class_id(name)')
        .eq('id', entityId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new HttpError(404, 'Data tidak ditemukan.');
      const row = data as StudentRow & { classes?: { name: string } | { name: string }[] | null };
      entity = { id: Number(row.id), name: row.name, nip: null, nisn: row.nisn ?? null, className: embeddedClassName(row) };
    }
  }

  const periodLabel = `Bulan: ${formatMonthId(month)}`;
  const { start, end } = monthRange(month);
  const holidayDates = await holidaysInRange(ctx, start, end);

  // Matriks bulanan seluruh guru aktif (opsional difilter q).
  if (allTeachersMatrix) {
    const rawTeachers = await selectAll<TeacherRow>(() =>
      ctx.db.from('teachers').select('*').eq('is_active', true).order('name').order('id') as never,
    );

    const filteredTeachers = searchQuery
      ? rawTeachers.filter(
          (t) =>
            t.name.toLowerCase().includes(searchQuery) ||
            (t.nip ?? '').toLowerCase().includes(searchQuery),
        )
      : rawTeachers;

    const teacherIds = filteredTeachers.map((t) => Number(t.id));
    const recordsByEntity = new Map<number, Map<string, AttendanceRow>>();
    for (const part of chunk(teacherIds, 100)) {
      const rows = await selectAll<AttendanceRow>(() =>
        ctx.db
          .from('attendances')
          .select('*')
          .eq('attendable_type', 'teacher')
          .in('attendable_id', part)
          .gte('date', start)
          .lte('date', end)
          .order('id') as never,
      );
      for (const rec of rows) {
        const tid = Number(rec.attendable_id);
        let map = recordsByEntity.get(tid);
        if (!map) {
          map = new Map<string, AttendanceRow>();
          recordsByEntity.set(tid, map);
        }
        map.set(String(rec.date).slice(0, 10), rec);
      }
    }

    const matrix = buildMonthlyMatrixBatch({
      setting,
      target: 'teacher',
      entities: filteredTeachers.map((t) => ({ id: Number(t.id), name: t.name })),
      month,
      recordsByEntity,
      holidayDates,
    });

    return sendExport(ctx, format, `presensiqr-matriks-guru-${month}-${localStamp(local)}`, {
      title: 'Matriks Kehadiran Bulanan Guru',
      periodLabel,
      targetLabel: `Semua Guru · ${filteredTeachers.length} guru`,
      headers: matrix.headers,
      rows: matrix.rows,
      summaryRow: matrix.summaryRow,
      summaryNote: null,
      centerCols: [],
      rightCols: [matrix.headers.length - 1],
      homeroomSignatory: null,
      matrix: true,
      legend: matrix.legend,
      offDayCols: matrix.offDayCols,
    });
  }

  // Matriks bulanan seluruh siswa (per kelas / semua kelas yang difilter).
  if (allStudentsMatrix) {
    const activeYear = await activeAcademicYearRow(ctx.db);
    let scopedClassIds: number[] | null = null;
    let selectedClassObj: ClassWithTeacher | null = null;

    if (classId) {
      const { data: clsData, error: clsErr } = await ctx.db
        .from('classes')
        .select('*, teachers!homeroom_teacher_id(name, nip)')
        .eq('id', classId)
        .maybeSingle();
      if (clsErr) throw new Error(clsErr.message);
      selectedClassObj = (clsData as ClassWithTeacher | null) ?? null;
      scopedClassIds = [classId];
    } else if (user.role === 'wali_kelas') {
      scopedClassIds = user.homeroomClassIds.length > 0 ? user.homeroomClassIds : [-1];
    } else if (activeYear) {
      const yearClasses = await selectAll<{ id: number }>(() =>
        ctx.db.from('classes').select('id').eq('academic_year_id', activeYear.id) as never,
      );
      if (yearClasses.length > 0) scopedClassIds = yearClasses.map((c) => Number(c.id));
    }

    const rawStudents = await selectAll<StudentRow>(() => {
      let q = ctx.db.from('students').select('*').eq('is_active', true).order('name').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      if (scopedClassIds !== null) {
        q = q.in('class_id', scopedClassIds.length > 0 ? scopedClassIds : [-1]);
      }
      return q as never;
    });

    const filteredStudents = searchQuery
      ? rawStudents.filter(
          (s) =>
            s.name.toLowerCase().includes(searchQuery) ||
            (s.nisn ?? '').toLowerCase().includes(searchQuery),
        )
      : rawStudents;

    const studentIds = filteredStudents.map((s) => Number(s.id));
    const recordsByEntity = new Map<number, Map<string, AttendanceRow>>();
    for (const part of chunk(studentIds, 100)) {
      const rows = await selectAll<AttendanceRow>(() =>
        ctx.db
          .from('attendances')
          .select('*')
          .eq('attendable_type', 'student')
          .in('attendable_id', part)
          .gte('date', start)
          .lte('date', end)
          .order('id') as never,
      );
      for (const rec of rows) {
        const sid = Number(rec.attendable_id);
        let map = recordsByEntity.get(sid);
        if (!map) {
          map = new Map<string, AttendanceRow>();
          recordsByEntity.set(sid, map);
        }
        map.set(String(rec.date).slice(0, 10), rec);
      }
    }

    const matrix = buildMonthlyMatrixBatch({
      setting,
      target: 'student',
      entities: filteredStudents.map((s) => ({ id: Number(s.id), name: s.name, nisn: s.nisn ?? null })),
      month,
      recordsByEntity,
      holidayDates,
    });

    const classLabel = selectedClassObj?.name ?? (user.role === 'wali_kelas' ? 'Perwalian' : 'Semua Kelas');
    const teacher = selectedClassObj ? embeddedTeacher(selectedClassObj) : null;
    const homeroomSignatory = selectedClassObj
      ? {
          className: selectedClassObj.name,
          name: teacher?.name || '........................',
          nip: teacher?.nip || '',
        }
      : null;

    return sendExport(ctx, format, `presensiqr-matriks-siswa-${month}-${localStamp(local)}`, {
      title: 'Matriks Kehadiran Bulanan Siswa',
      periodLabel,
      targetLabel: `Siswa (${classLabel}) · ${filteredStudents.length} siswa`,
      headers: matrix.headers,
      rows: matrix.rows,
      summaryRow: matrix.summaryRow,
      summaryNote: null,
      centerCols: [],
      rightCols: [matrix.headers.length - 1],
      homeroomSignatory,
      matrix: true,
      legend: matrix.legend,
      offDayCols: matrix.offDayCols,
    });
  }

  const current = entity as EntityInfo;
  const attendanceRows = await selectAll<AttendanceRow>(() =>
    ctx.db
      .from('attendances')
      .select('*')
      .eq('attendable_type', target)
      .eq('attendable_id', current.id)
      .gte('date', start)
      .lte('date', end)
      .order('id') as never,
  );
  const records = new Map<string, AttendanceRow>();
  for (const rec of attendanceRows) records.set(String(rec.date).slice(0, 10), rec);

  const matrix = buildMonthlyMatrix({
    setting,
    target,
    entity: { id: current.id, name: current.name, nisn: current.nisn },
    month,
    records,
    holidayDates,
  });

  let targetLabel = current.name;
  if (target === 'teacher') {
    targetLabel += current.nip ? ` (PegID ${current.nip})` : '';
  } else if (current.className) {
    targetLabel += ` — ${current.className}`;
  }

  return sendExport(ctx, format, `presensiqr-rekap-bulanan-${target}-${current.id}-${localStamp(local)}`, {
    title: 'Matriks Kehadiran Bulanan',
    periodLabel,
    targetLabel,
    headers: matrix.headers,
    rows: [matrix.row],
    summaryRow: matrix.summaryRow,
    summaryNote: null,
    centerCols: [],
    rightCols: [matrix.headers.length - 1],
    homeroomSignatory: null,
    matrix: true,
    legend: matrix.legend,
    offDayCols: matrix.offDayCols,
  });
}

/** GET /guru/export — rekap bulanan pribadi guru. */
export async function guruExportAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['guru']);
  const teacher = await resolveGuruTeacher(ctx);
  const setting = await getSetting(ctx);
  const local = nowInTz(setting.timezone || 'Asia/Jakarta');
  const format: 'pdf' | 'xlsx' = ctx.url.searchParams.get('format') === 'pdf' ? 'pdf' : 'xlsx';
  const month = sanitizeMonth(ctx.url.searchParams.get('month'), local.date.slice(0, 7));

  const dataset = await teacherMonthlyDataset(ctx, teacher, month);
  return sendExport(ctx, format, `presensi-guru-daily-${localStamp(local)}`, {
    title: dataset.title,
    periodLabel: dataset.periodLabel,
    targetLabel: dataset.targetLabel,
    headers: dataset.headers,
    rows: dataset.rows,
    summaryRow: null,
    summaryNote: dataset.summaryNote ?? null,
    centerCols: dataset.centerCols ?? [],
    rightCols: dataset.rightCols ?? [],
    homeroomSignatory: null,
  });
}

/** GET /teaching-schedules/recap/export — rekap jadwal mengajar per guru (PDF ringkas). */
export async function teachingScheduleRecapExportAction(ctx: Ctx): Promise<Response> {
  await requireUser(ctx, ['admin', 'piket', 'kepala_madrasah'], true);
  const setting = await getSetting(ctx);
  const local = nowInTz(setting.timezone || 'Asia/Jakarta');
  const { activeYear, recap } = await buildTeachingScheduleRecapData(ctx);

  const periodLabel = activeYear
    ? `Tahun Ajaran ${activeYear.name} (${activeYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
    : 'Periode Aktif';

  const distinctClasses = new Set<string>();
  let totalHours = 0;
  let totalClassSlots = 0;

  const rows: (string | number)[][] = recap.map((row, idx) => {
    totalHours += row.totalHours;
    totalClassSlots += row.classCount;
    for (const c of row.classes) distinctClasses.add(c.name.trim().toLowerCase());

    const teacherInfo = [
      row.teacherName,
      `${row.teacherPosition}${row.teacherNip ? ` · PegID ${row.teacherNip}` : ''}`,
    ].join('\n');

    const classEntries = row.classes.map((cls) => {
      const subjText = cls.subjects
        .map((s) => {
          const slots = s.scheduleSlots.length > 0 ? s.scheduleSlots.join(', ') : s.days.join(', ');
          return `${s.mapel} (${s.hours} JP${slots ? `: ${slots}` : ''})`;
        })
        .join('; ');
      return `${cls.name}: ${subjText}`;
    });
    const pairedLines: string[] = [];
    for (let i = 0; i < classEntries.length; i += 2) {
      const left = classEntries[i];
      const right = classEntries[i + 1] ?? '';
      pairedLines.push(right ? `${left}\t${right}` : left);
    }
    const scheduleInfo = pairedLines.length === 0 ? '-' : pairedLines.join('\n');

    return [idx + 1, teacherInfo, scheduleInfo, row.classCount, `${row.totalHours} JP`];
  });

  return sendExport(ctx, 'pdf', `rekap-jadwal-mengajar-${localStamp(local)}`, {
    title: 'Rekap Jadwal Mengajar',
    periodLabel,
    targetLabel: `${recap.length} Guru · ${distinctClasses.size} Kelas`,
    headers: ['No', 'Nama Guru', 'Jadwal Mengajar', 'Kls', 'Total'],
    rows,
    summaryRow: ['', `Total (${recap.length} guru)`, `${distinctClasses.size} kelas diajar`, totalClassSlots, `${totalHours} JP`],
    summaryNote: null,
    centerCols: [0, 3],
    rightCols: [4],
    homeroomSignatory: null,
    compact: true,
    orientation: 'portrait',
  });
}

/** GET /cards/export-pdf — kartu QR CR80 (PDF). */
export async function cardsPdfAction(ctx: Ctx): Promise<Response> {
  const user = await requireUser(ctx, ['admin', 'wali_kelas']);
  const sp = ctx.url.searchParams;
  const target: 'teacher' | 'student' = sp.get('target') === 'teacher' ? 'teacher' : 'student';
  const rawClass = sp.get('class_id');
  let classId: number | null = rawClass ? Math.trunc(Number(rawClass)) : null;
  if (classId !== null && !Number.isFinite(classId)) classId = null;
  if (classId === 0) classId = null;

  if (user.role === 'wali_kelas') {
    if (target === 'teacher') throw new HttpError(403, 'Wali kelas hanya dapat mencetak kartu QR siswa perwaliannya.');
    if (classId && !user.homeroomClassIds.includes(classId)) throw new HttpError(403, 'Kelas di luar perwalian Anda.');
  }

  const setting = await getSetting(ctx);
  const cards: QrCardItem[] = [];

  if (target === 'teacher') {
    const teachers = await selectAll<TeacherRow>(() =>
      ctx.db.from('teachers').select('*').eq('is_active', true).order('name').order('id') as never,
    );
    const photos = await Promise.all(teachers.map((t) => resolveStoredImageDataUri(ctx, t.photo_path)));
    teachers.forEach((t, idx) => {
      cards.push({
        name: t.name,
        identifier: t.nip ? `PegID ${t.nip}` : t.nuptk ? `NUPTK ${t.nuptk}` : 'Guru Aktif',
        sub: t.position || 'Guru',
        token: t.qr_token,
        badge: 'KARTU GURU',
        photo: photos[idx],
      });
    });
  } else {
    const activeYear = await activeAcademicYearRow(ctx.db);
    let query = ctx.db.from('students').select('*, classes!class_id(name)').eq('is_active', true).order('name').order('id');
    if (activeYear) query = query.eq('academic_year_id', activeYear.id);
    if (user.role === 'wali_kelas') {
      const allowed = user.homeroomClassIds;
      const ids = classId ? [classId] : allowed.length === 0 ? [-1] : allowed;
      query = query.in('class_id', ids);
    } else if (classId) {
      query = query.eq('class_id', classId);
    }
    const students = await selectAll<StudentRow & { classes?: { name: string } | { name: string }[] | null }>(() => query as never);
    const photos = await Promise.all(students.map((s) => resolveStoredImageDataUri(ctx, s.photo_path)));
    students.forEach((s, idx) => {
      cards.push({
        name: s.name,
        identifier: s.nisn ? `NISN ${s.nisn}` : s.nis ? `NIS ${s.nis}` : 'Siswa Aktif',
        sub: '',
        token: s.qr_token,
        badge: 'KARTU PELAJAR',
        photo: photos[idx],
      });
    });
  }

  const logo = await resolveLogoDataUri(ctx, setting);
  const bytes = drawQrCardsPdf(setting, logo, cards);
  return fileResponse(ctx, bytes, PDF_MIME, `kartu-qr-${target}.pdf`);
}

/** GET /school-logo — layani logo sekolah dari Supabase Storage (publik). */
export async function schoolLogoAction(ctx: Ctx): Promise<Response> {
  const { data, error } = await ctx.db.from('school_settings').select('logo_path').order('id').limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const path = (data as { logo_path: string | null } | null)?.logo_path;
  if (!path) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const file = await downloadLogo(ctx, path);
  if (!file) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(file.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': file.mime,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** GET /photos/:target/:id — layani foto guru atau siswa dari Storage (terautentikasi). */
export async function entityPhotoAction(ctx: Ctx, target: string, entityId: number): Promise<Response> {
  await requireUser(ctx);
  const table =
    target === 'teachers'
      ? 'teachers'
      : target === 'students'
        ? 'students'
        : target === 'users'
          ? 'users'
          : null;
  if (!table) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const { data, error } = await ctx.db.from(table).select('photo_path').eq('id', entityId).maybeSingle();
  if (error) throw new Error(error.message);
  const path = (data as { photo_path: string | null } | null)?.photo_path;
  if (!path) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const file = await downloadLogo(ctx, path);
  if (!file) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  return withCookies(
    ctx,
    new Response(file.bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    }),
  );
}

/** GET /import-template/:type — unduh template impor XLSX. */
export async function importTemplateAction(ctx: Ctx, type: 'teachers' | 'students'): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const bytes = buildImportTemplateXlsx(type);
  return fileResponse(ctx, bytes, XLSX_MIME, `template-import-${type}.xlsx`);
}

