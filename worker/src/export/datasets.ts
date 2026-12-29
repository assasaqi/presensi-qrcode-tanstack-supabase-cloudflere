import { activeAcademicYearRow, type Ctx } from '../context';
import { chunk, selectAll } from '../db';
import { findHolidaysInRange, holidayEndDate } from '../holiday';
import { dateStr, daysInMonth, formatDateId, formatMonthId, isoDayFromDate, monthRange } from '../time';
import type { AttendanceRow, SchoolSettingRow, StudentRow, TeacherRow } from '../types';
import { operationalDays } from '../pages/shared';
import type { DocumentPage } from './types';

export function principalTitle(setting: SchoolSettingRow): string {
  if (/\b(madrasah|mi|mts|ma|mak)\b/i.test(setting.name)) return 'Kepala Madrasah';
  return 'Kepala Madrasah';
}

export function statusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'hadir':
      return 'Hadir';
    case 'terlambat':
      return 'Terlambat';
    case 'sakit':
      return 'Sakit';
    case 'izin':
      return 'Izin';
    case 'dinas':
      return 'Dinas Luar';
    case 'alpa':
      return 'Alpa';
    default:
      return 'Belum Absen';
  }
}

export function matrixCode(status: string | null | undefined, isNonWorkingDay: boolean): string {
  switch (status) {
    case 'hadir':
      return 'H';
    case 'terlambat':
      return 'T';
    case 'sakit':
      return 'S';
    case 'izin':
      return 'I';
    case 'dinas':
      return 'D';
    case 'alpa':
      return 'A';
    default:
      return isNonWorkingDay ? 'L' : '-';
  }
}

export function matrixLegend(includeDinas: boolean): string {
  return includeDinas
    ? 'H = Hadir · T = Terlambat · S = Sakit · I = Izin · D = Dinas Luar · A = Alpa · L = Libur'
    : 'H = Hadir · T = Terlambat · S = Sakit · I = Izin · A = Alpa · L = Libur';
}

export function isNonWorkingDay(dayDate: string, holidayDates: Set<string>, opDays: number[]): boolean {
  return holidayDates.has(dayDate) || !opDays.includes(isoDayFromDate(dayDate));
}

export async function monthHolidayDates(ctx: Ctx, start: string, end: string): Promise<Set<string>> {
  return holidaysInRange(ctx, start, end);
}

/** Dataset rekap bulanan pribadi guru (format sama dengan ekspor portal Guru). */
export function buildTeacherMonthlyDataset(teacher: TeacherRow, month: string, records: AttendanceRow[]): Omit<DocumentPage, 'teacherId'> {
  const headers = ['No', 'Tanggal', 'Masuk', 'Pulang', 'Status', 'Keterangan'];
  const counts: Record<string, number> = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dinas: 0, alpa: 0 };
  const rows: (string | number)[][] = [];
  records.forEach((rec, idx) => {
    if (rec.status in counts) counts[rec.status]++;
    rows.push([
      idx + 1,
      formatDateId(rec.date, true),
      rec.check_in || '-',
      rec.check_out || '-',
      statusLabel(rec.status),
      rec.notes || '-',
    ]);
  });
  const summaryNote =
    `Rekap Bulan Ini — Hadir: ${counts.hadir} · Terlambat: ${counts.terlambat} · Sakit: ${counts.sakit} · ` +
    `Izin: ${counts.izin} · Dinas Luar: ${counts.dinas} · Alpa: ${counts.alpa}`;
  return {
    title: 'Riwayat Kehadiran Harian Guru',
    periodLabel: `Bulan: ${formatMonthId(month)}`,
    targetLabel: teacher.name + (teacher.nip ? ` (PegID ${teacher.nip})` : ''),
    headers,
    rows,
    summaryRow: null,
    summaryNote,
    centerCols: [0, 2, 3],
    rightCols: [],
  };
}

export async function teacherMonthlyDataset(ctx: Ctx, teacher: TeacherRow, month: string) {
  const { start, end } = monthRange(month);
  const records = await selectAll<AttendanceRow>(() =>
    ctx.db
      .from('attendances')
      .select('*')
      .eq('attendable_type', 'teacher')
      .eq('attendable_id', teacher.id)
      .gte('date', start)
      .lte('date', end)
      .order('date')
      .order('id') as never,
  );
  return buildTeacherMonthlyDataset(teacher, month, records);
}

export async function teacherMonthlyPages(ctx: Ctx, month: string): Promise<(DocumentPage & { teacherId: number })[]> {
  const teachers = await selectAll<TeacherRow>(() =>
    ctx.db.from('teachers').select('*').eq('is_active', true).order('name').order('id') as never,
  );
  if (teachers.length === 0) return [];
  const { start, end } = monthRange(month);
  const ids = teachers.map((t) => Number(t.id));
  const records: AttendanceRow[] = [];
  for (const part of chunk(ids, 100)) {
    const rows = await selectAll<AttendanceRow>(() =>
      ctx.db
        .from('attendances')
        .select('*')
        .eq('attendable_type', 'teacher')
        .in('attendable_id', part)
        .gte('date', start)
        .lte('date', end)
        .order('date')
        .order('id') as never,
    );
    records.push(...rows);
  }
  const byTeacher = new Map<number, AttendanceRow[]>();
  for (const rec of records) {
    const key = Number(rec.attendable_id);
    const arr = byTeacher.get(key);
    if (arr) arr.push(rec);
    else byTeacher.set(key, [rec]);
  }
  return teachers.map((teacher) => ({
    teacherId: Number(teacher.id),
    ...buildTeacherMonthlyDataset(teacher, month, byTeacher.get(Number(teacher.id)) ?? []),
  }));
}

export interface DailyDataset {
  title: string;
  periodLabel: string;
  headers: string[];
  rows: (string | number)[][];
  summaryRow: null;
  summaryNote: string;
  centerCols: number[];
  rightCols: number[];
}

/** Dataset laporan harian (guru atau siswa) untuk ekspor. */
export async function buildDailyExportDataset(ctx: Ctx, target: 'teacher' | 'student', date: string, classId: number | null): Promise<DailyDataset> {
  let entities: { id: number; name: string; position?: string; nisn?: string | null; gender?: string; classId?: number }[] = [];
  const classNames = new Map<number, string>();

  if (target === 'teacher') {
    const teachers = await selectAll<TeacherRow>(() =>
      ctx.db.from('teachers').select('*').eq('is_active', true).order('name').order('id') as never,
    );
    entities = teachers.map((t) => ({ id: Number(t.id), name: t.name, position: t.position }));
  } else {
    const activeYear = await activeAcademicYearRow(ctx.db);
    const students = await selectAll<StudentRow>(() => {
      let q = ctx.db.from('students').select('*').eq('is_active', true).order('name').order('id');
      if (activeYear) q = q.eq('academic_year_id', activeYear.id);
      if (classId) q = q.eq('class_id', classId);
      return q as never;
    });
    const classIds = Array.from(new Set(students.map((s) => Number(s.class_id))));
    if (classIds.length > 0) {
      const { data } = await ctx.db.from('classes').select('id, name').in('id', classIds);
      for (const c of (data ?? []) as { id: number; name: string }[]) classNames.set(Number(c.id), c.name);
    }
    entities = students.map((s) => ({
      id: Number(s.id),
      name: s.name,
      nisn: s.nisn,
      gender: s.gender,
      classId: Number(s.class_id),
    }));
  }

  const ids = entities.map((e) => e.id);
  const attByEntity = new Map<number, AttendanceRow>();
  for (const part of chunk(ids, 100)) {
    const rows = await selectAll<AttendanceRow>(() =>
      ctx.db.from('attendances').select('*').eq('date', date).eq('attendable_type', target).in('attendable_id', part).order('id') as never,
    );
    for (const row of rows) attByEntity.set(Number(row.attendable_id), row);
  }

  const headers =
    target === 'teacher'
      ? ['No', 'Nama Guru', 'Jabatan', 'Masuk', 'Pulang', 'Status', 'Keterangan']
      : ['No', 'Nama Siswa', 'NISN', 'Jenis Kelamin', 'Kelas', 'Masuk', 'Pulang', 'Status', 'Keterangan'];

  const counts: Record<string, number> = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dinas: 0, alpa: 0, belum: 0 };
  const rows: (string | number)[][] = [];
  entities.forEach((entity, idx) => {
    const att = attByEntity.get(entity.id);
    if (att && att.status in counts) counts[att.status]++;
    else counts.belum++;

    if (target === 'teacher') {
      rows.push([
        idx + 1,
        entity.name,
        entity.position || '-',
        att?.check_in || '-',
        att?.check_out || '-',
        statusLabel(att?.status),
        att?.notes || '-',
      ]);
    } else {
      rows.push([
        idx + 1,
        entity.name,
        entity.nisn || '-',
        entity.gender || '-',
        (entity.classId ? classNames.get(entity.classId) : null) ?? '-',
        att?.check_in || '-',
        att?.check_out || '-',
        statusLabel(att?.status),
        att?.notes || '-',
      ]);
    }
  });

  const summaryParts = [
    `Hadir: ${counts.hadir}`,
    `Terlambat: ${counts.terlambat}`,
    `Sakit: ${counts.sakit}`,
    `Izin: ${counts.izin}`,
  ];
  if (target === 'teacher') summaryParts.push(`Dinas Luar: ${counts.dinas}`);
  summaryParts.push(`Alpa: ${counts.alpa}`);
  summaryParts.push(`Belum Absen: ${counts.belum}`);

  return {
    title: 'Laporan Kehadiran Harian',
    periodLabel: `Tanggal: ${formatDateId(date)}`,
    headers,
    rows,
    summaryRow: null,
    summaryNote: `Rekap Harian — ${summaryParts.join(' · ')}`,
    centerCols: target === 'teacher' ? [0, 3, 4] : [0, 3, 5, 6],
    rightCols: [],
  };
}

export interface MonthlyExportInput {
  setting: SchoolSettingRow;
  target: 'teacher' | 'student';
  entity: { id: number; name: string; nisn?: string | null };
  month: string;
  records: Map<string, AttendanceRow>;
  holidayDates: Set<string>;
}

export interface MonthlyMatrixResult {
  headers: string[];
  row: (string | number)[];
  summaryRow: (string | number)[];
  offDayCols: number[];
  legend: string;
}

export interface MonthlyBatchExportInput {
  setting: SchoolSettingRow;
  target: 'teacher' | 'student';
  entities: Array<{ id: number; name: string; nisn?: string | null }>;
  month: string;
  recordsByEntity: Map<number, Map<string, AttendanceRow>>;
  holidayDates: Set<string>;
}

export interface MonthlyMatrixBatchResult {
  headers: string[];
  rows: (string | number)[][];
  summaryRow: (string | number)[];
  offDayCols: number[];
  legend: string;
}

/** Susun dataset matriks bulanan untuk satu atau banyak entitas sekaligus. */
export function buildMonthlyMatrixBatch(input: MonthlyBatchExportInput): MonthlyMatrixBatchResult {
  const { target, entities, month, recordsByEntity, holidayDates } = input;
  const [year, mon] = month.split('-').map(Number);
  const totalDays = daysInMonth(year, mon);
  const opDays = operationalDays(input.setting);

  const leading = target === 'teacher' ? 2 : 3;
  const headers: string[] = ['No', 'Nama'];
  if (target === 'student') headers.push('NISN');
  const offDayCols: number[] = [];
  for (let d = 1; d <= totalDays; d++) {
    const dayDate = dateStr(year, mon, d);
    if (isNonWorkingDay(dayDate, holidayDates, opDays)) offDayCols.push(leading + (d - 1));
    headers.push(String(d));
  }
  if (target === 'teacher') headers.push('H', 'T', 'S', 'I', 'D', 'A', '%');
  else headers.push('H', 'T', 'S', 'I', 'A', '%');

  const totals: Record<string, number> = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dinas: 0, alpa: 0 };
  const rows: (string | number)[][] = entities.map((entity, idx) => {
    const records = recordsByEntity.get(entity.id) ?? new Map<string, AttendanceRow>();
    const row: (string | number)[] = [idx + 1, entity.name];
    if (target === 'student') row.push(entity.nisn || '-');
    const counts: Record<string, number> = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dinas: 0, alpa: 0 };
    for (let d = 1; d <= totalDays; d++) {
      const dayDate = dateStr(year, mon, d);
      const st = records.get(dayDate)?.status;
      if (st && st in counts) {
        counts[st]++;
        totals[st]++;
      }
      const isOff = isNonWorkingDay(dayDate, holidayDates, opDays);
      row.push(matrixCode(st, isOff));
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const present = counts.hadir + counts.terlambat + counts.dinas;
    const pct = total > 0 ? `${Math.round((present / total) * 1000) / 10}%` : '0%';

    if (target === 'teacher') row.push(counts.hadir, counts.terlambat, counts.sakit, counts.izin, counts.dinas, counts.alpa, pct);
    else row.push(counts.hadir, counts.terlambat, counts.sakit, counts.izin, counts.alpa, pct);
    return row;
  });

  const allTotal = Object.values(totals).reduce((a, b) => a + b, 0);
  const allPresent = totals.hadir + totals.terlambat + totals.dinas;
  const allPct = allTotal > 0 ? `${Math.round((allPresent / allTotal) * 1000) / 10}%` : '0%';

  const summaryLead = new Array(leading).fill('');
  summaryLead[1] = 'Total';
  const summaryRow: (string | number)[] = [...summaryLead, ...new Array(totalDays).fill('')];
  if (target === 'teacher') summaryRow.push(totals.hadir, totals.terlambat, totals.sakit, totals.izin, totals.dinas, totals.alpa, allPct);
  else summaryRow.push(totals.hadir, totals.terlambat, totals.sakit, totals.izin, totals.alpa, allPct);

  return { headers, rows, summaryRow, offDayCols, legend: matrixLegend(target === 'teacher') };
}

/** Susun dataset matriks bulanan untuk satu entitas. */
export function buildMonthlyMatrix(input: MonthlyExportInput): MonthlyMatrixResult {
  const batch = buildMonthlyMatrixBatch({
    setting: input.setting,
    target: input.target,
    entities: [input.entity],
    month: input.month,
    recordsByEntity: new Map([[input.entity.id, input.records]]),
    holidayDates: input.holidayDates,
  });
  return {
    headers: batch.headers,
    row: batch.rows[0] ?? [],
    summaryRow: batch.summaryRow,
    offDayCols: batch.offDayCols,
    legend: batch.legend,
  };
}

export async function holidaysInRange(ctx: Ctx, start: string, end: string): Promise<Set<string>> {
  const rows = await findHolidaysInRange(ctx.db, start, end);
  const dates = new Set<string>();
  for (const h of rows) {
    const startMs = Date.parse(`${h.date}T00:00:00Z`);
    const endMs = Date.parse(`${holidayEndDate(h)}T00:00:00Z`);
    const minMs = Math.max(startMs, Date.parse(`${start}T00:00:00Z`));
    const maxMs = Math.min(endMs, Date.parse(`${end}T00:00:00Z`));
    for (let ms = minMs; ms <= maxMs; ms += 86400_000) {
      dates.add(new Date(ms).toISOString().slice(0, 10));
    }
  }
  return dates;
}
