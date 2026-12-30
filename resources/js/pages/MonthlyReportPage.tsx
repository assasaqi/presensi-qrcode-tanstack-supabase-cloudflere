import { Printer } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { MonthPickerInput } from '../components/DatePickerInput';
import { DEFAULT_PAGE_SIZE, PageSizeSelect } from '../components/PageSizeSelect';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { Head, useAppNavigation, usePage } from '../lib/navigation';
import { formatDisplayDate, formatDisplayMonth, getIsoWeekday } from '../services/date';
import {
  AttendanceRecord,
  AttendanceStatus,
  AttendableType,
  Classroom,
  Holiday,
  SharedPageProps,
  Student,
  Teacher,
} from '../types/attendance';

interface MonthlyFilters {
  month: string;
  target: AttendableType;
  classId: string;
}

interface MonthlyReportProps extends SharedPageProps {
  today: string;
  filters: MonthlyFilters;
  classes: Classroom[];
  teachers: Teacher[];
  students: Student[];
  attendances: AttendanceRecord[];
  holidays: Holiday[];
}

const MATRIX_CODES: Record<AttendanceStatus, string> = {
  hadir: 'H',
  terlambat: 'T',
  sakit: 'S',
  izin: 'I',
  dinas: 'D',
  alpa: 'A',
};

const STATUS_ORDER: AttendanceStatus[] = ['hadir', 'terlambat', 'sakit', 'izin', 'dinas', 'alpa'];

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  hadir: 'Hadir',
  terlambat: 'Terlambat',
  sakit: 'Sakit',
  izin: 'Izin',
  dinas: 'Dinas Luar',
  alpa: 'Alpa',
};

function summarizeRecords(records: AttendanceRecord[]) {
  const counts: Record<AttendanceStatus, number> = {
    hadir: 0,
    terlambat: 0,
    sakit: 0,
    izin: 0,
    dinas: 0,
    alpa: 0,
  };
  for (const rec of records) {
    if (rec.status in counts) counts[rec.status]++;
  }
  const total = STATUS_ORDER.reduce((sum, key) => sum + counts[key], 0);
  const present = counts.hadir + counts.terlambat + counts.dinas;
  const pctValue = total > 0 ? Math.round((present / total) * 1000) / 10 : 0;
  return { ...counts, total, pct: `${pctValue}%` };
}

function summarizeEntity(
  entityId: number,
  days: Array<{ dateStr: string }>,
  attMap: Map<string, AttendanceRecord>,
) {
  const counts: Record<AttendanceStatus, number> = {
    hadir: 0,
    terlambat: 0,
    sakit: 0,
    izin: 0,
    dinas: 0,
    alpa: 0,
  };
  for (const d of days) {
    const rec = attMap.get(`${entityId}:${d.dateStr}`);
    if (rec && rec.status in counts) {
      counts[rec.status]++;
    }
  }
  const total = STATUS_ORDER.reduce((sum, key) => sum + counts[key], 0);
  const present = counts.hadir + counts.terlambat + counts.dinas;
  const pctValue = total > 0 ? Math.round((present / total) * 1000) / 10 : 0;
  return { ...counts, total, pct: `${pctValue}%` };
}

export default function MonthlyReportPage() {
  const { props } = usePage<MonthlyReportProps>();
  const { navigate } = useAppNavigation();
  const {
    auth,
    schoolSetting,
    today,
    filters,
    classes,
    teachers,
    students,
    attendances,
    holidays,
  } = props;

  const isWali = auth.user?.role === 'wali_kelas';
  const effectiveTarget: AttendableType = isWali ? 'student' : (filters?.target ?? 'student');
  const isTeacher = effectiveTarget === 'teacher';

  const [selectedMonth, setSelectedMonth] = useState(filters?.month ?? today.slice(0, 7));
  const [selectedClassId, setSelectedClassId] = useState<string>(filters?.classId ?? 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [monthlySort, setMonthlySort] = useState<
    SortState<'name' | 'nisn' | 'group' | 'hadir' | 'terlambat' | 'sakit' | 'izin' | 'dinas' | 'alpa' | 'pct'>
  >(null);
  const [printMode, setPrintMode] = useState<'matrix' | 'summary' | null>(null);

  useEffect(() => {
    if (!filters) return;
    setSelectedMonth(filters.month);
    setSelectedClassId(filters.classId);
  }, [filters]);

  useEffect(() => {
    if (!printMode) return;
    const handleAfterPrint = () => setPrintMode(null);
    window.addEventListener('afterprint', handleAfterPrint);
    const timer = window.setTimeout(() => window.print(), 60);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [printMode]);

  const navigateMonthly = (overrides: Partial<{ month: string; target: AttendableType; classId: string }>) => {
    const nextMonth = overrides.month ?? selectedMonth;
    const nextTarget = isWali ? 'student' : (overrides.target ?? effectiveTarget);
    const nextClassId = overrides.classId ?? selectedClassId;
    const params: Record<string, string> = { month: nextMonth, target: nextTarget };
    if (nextTarget === 'student') {
      params.class_id = nextClassId;
    }
    void navigate('/reports/monthly', { data: params, replace: true });
  };

  const holidaySet = useMemo(() => {
    const map = new Map<string, Holiday>();
    for (const h of holidays) {
      const start = h.date;
      const end = h.endDate && h.endDate >= start ? h.endDate : start;
      const startMs = Date.parse(`${start}T00:00:00Z`);
      const endMs = Date.parse(`${end}T00:00:00Z`);
      for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
        map.set(new Date(ms).toISOString().slice(0, 10), h);
      }
    }
    return map;
  }, [holidays]);

  const daysInMonth = useMemo(() => {
    const [y, m] = selectedMonth.split('-').map(Number);
    if (!y || !m) return [];
    const operationalDays = schoolSetting?.operationalDays ?? [1, 2, 3, 4, 5];
    const total = new Date(y, m, 0).getDate();
    return Array.from({ length: total }, (_, idx) => {
      const day = idx + 1;
      const dateStr = `${selectedMonth}-${String(day).padStart(2, '0')}`;
      const holiday = holidaySet.get(dateStr);
      const isOffDay = Boolean(holiday) || !operationalDays.includes(getIsoWeekday(dateStr));
      return { day, dateStr, holiday, isOffDay };
    });
  }, [selectedMonth, holidaySet, schoolSetting?.operationalDays]);

  const attMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const rec of attendances) {
      if (rec.attendableType === effectiveTarget) {
        map.set(`${rec.attendableId}:${rec.date}`, rec);
      }
    }
    return map;
  }, [attendances, effectiveTarget]);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);

  const filteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (isTeacher) {
      return teachers.filter(
        (t) =>
          t.isActive &&
          (!q || t.name.toLowerCase().includes(q) || (t.nip ?? '').toLowerCase().includes(q)),
      );
    }
    return students.filter((s) => {
      if (!s.isActive) return false;
      if (selectedClassId !== 'all' && String(s.classId) !== selectedClassId) return false;
      if (q && !s.name.toLowerCase().includes(q) && !(s.nisn ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [isTeacher, teachers, students, selectedClassId, searchQuery]);

  const sortedMonthlyRows = useMemo(() => {
    const base = filteredEntities.map((entity) => {
      const summary = summarizeEntity(entity.id, daysInMonth, attMap);
      const group = isTeacher
        ? (entity as Teacher).position || '-'
        : classMap.get((entity as Student).classId)?.name ?? '-';
      return { entity, summary, group, pctNum: Number.parseFloat(summary.pct) || 0 };
    });
    return sortRows(base, monthlySort, (item, key) => {
      switch (key) {
        case 'name':
          return item.entity.name;
        case 'nisn':
          return isTeacher ? '' : (item.entity as Student).nisn || '';
        case 'group':
          return item.group;
        case 'hadir':
          return item.summary.hadir;
        case 'terlambat':
          return item.summary.terlambat;
        case 'sakit':
          return item.summary.sakit;
        case 'izin':
          return item.summary.izin;
        case 'dinas':
          return item.summary.dinas;
        case 'alpa':
          return item.summary.alpa;
        case 'pct':
          return item.pctNum;
      }
    });
  }, [filteredEntities, daysInMonth, attMap, isTeacher, classMap, monthlySort]);

  const summaryTotals = useMemo(() => {
    const totals = {
      hadir: 0,
      terlambat: 0,
      sakit: 0,
      izin: 0,
      dinas: 0,
      alpa: 0,
      total: 0,
    };
    for (const row of sortedMonthlyRows) {
      totals.hadir += row.summary.hadir;
      totals.terlambat += row.summary.terlambat;
      totals.sakit += row.summary.sakit;
      totals.izin += row.summary.izin;
      totals.dinas += row.summary.dinas;
      totals.alpa += row.summary.alpa;
      totals.total += row.summary.total;
    }
    const present = totals.hadir + totals.terlambat + totals.dinas;
    const pctValue = totals.total > 0 ? Math.round((present / totals.total) * 1000) / 10 : 0;
    return { ...totals, pct: `${pctValue}%` };
  }, [sortedMonthlyRows]);

  const printTeacherPages = useMemo(() => {
    if (printMode !== 'summary' || !isTeacher) return [];
    const recordsByTeacher = new Map<number, AttendanceRecord[]>();
    for (const rec of attendances) {
      if (rec.attendableType !== 'teacher') continue;
      const list = recordsByTeacher.get(rec.attendableId) ?? [];
      list.push(rec);
      recordsByTeacher.set(rec.attendableId, list);
    }
    return sortedMonthlyRows.map(({ entity }) => {
      const teacher = entity as Teacher;
      const records = (recordsByTeacher.get(teacher.id) ?? [])
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        teacher,
        records,
        summary: summarizeRecords(records),
        subtitle: `Bulan: ${formatDisplayMonth(selectedMonth)} · ${teacher.name}${teacher.nip ? ` (PegID ${teacher.nip})` : ''}`,
      };
    });
  }, [printMode, isTeacher, sortedMonthlyRows, attendances, selectedMonth]);

  const selectedClassLabel =
    selectedClassId === 'all'
      ? 'Semua Kelas'
      : classMap.get(Number(selectedClassId))?.name ?? 'Semua Kelas';

  const printSubtitle = useMemo(() => {
    const period = `Bulan: ${formatDisplayMonth(selectedMonth)}`;
    if (isTeacher) {
      return `${period} · Semua Guru · ${filteredEntities.length} guru`;
    }
    return `${period} · ${selectedClassLabel} · ${filteredEntities.length} siswa`;
  }, [isTeacher, selectedMonth, selectedClassLabel, filteredEntities.length]);

  const canPreview = filteredEntities.length > 0;

  return (
    <>
      <Head title="Rekap Bulanan" />

      <div className={`report-page monthly-report-page${printMode ? ' print-preview-active' : ''}`}>
        {printMode && canPreview && (
          <>
            <style>{`@page { size: A4 ${printMode === 'matrix' ? 'landscape; margin: 15mm 12mm' : 'portrait; margin: 20mm'}; @top-left { content: ""; } @top-center { content: ""; } @top-right { content: ""; } @bottom-left { content: ""; } @bottom-center { content: ""; } @bottom-right { content: ""; } }`}</style>

            {printMode === 'matrix' && (
              <div className="print-only-monthly-report">
                <PrintReportHeader
                  schoolSetting={schoolSetting}
                  title={isTeacher ? 'Matriks Kehadiran Bulanan Guru' : 'Matriks Kehadiran Bulanan Siswa'}
                  subtitle={printSubtitle}
                />
                <table className="report-print-table report-print-matrix">
                  <colgroup>
                    <col style={{ width: '3.5%' }} />
                    <col style={{ width: isTeacher ? '13.3%' : '14.5%' }} />
                    <col style={{ width: isTeacher ? '7.5%' : '8.5%' }} />
                    {daysInMonth.map((d) => (
                      <col key={d.day} style={{ width: '1.9%' }} />
                    ))}
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    {isTeacher && <col style={{ width: '2.2%' }} />}
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '3.6%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">No</th>
                      <th scope="col" className="left">Nama</th>
                      <th scope="col">{isTeacher ? 'PegID' : 'NISN'}</th>
                      {daysInMonth.map((d) => (
                        <th
                          key={d.day}
                          scope="col"
                          className={d.isOffDay ? 'matrix-head-off' : undefined}
                        >
                          {d.day}
                        </th>
                      ))}
                      <th scope="col">H</th>
                      <th scope="col">T</th>
                      <th scope="col">S</th>
                      <th scope="col">I</th>
                      {isTeacher && <th scope="col">D</th>}
                      <th scope="col">A</th>
                      <th scope="col">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMonthlyRows.map(({ entity, summary }, idx) => {
                      const identifier = isTeacher
                        ? (entity as Teacher).nip || '-'
                        : (entity as Student).nisn || '-';
                      return (
                        <tr key={entity.id}>
                          <td className="center">{idx + 1}</td>
                          <td className="left">{entity.name}</td>
                          <td className="center">{identifier}</td>
                          {daysInMonth.map((d) => {
                            const rec = attMap.get(`${entity.id}:${d.dateStr}`);
                            const code = rec ? MATRIX_CODES[rec.status] : d.isOffDay ? 'L' : '-';
                            return (
                              <td key={d.dateStr} className={`code-${code}`}>
                                {code}
                              </td>
                            );
                          })}
                          <td>{summary.hadir}</td>
                          <td>{summary.terlambat}</td>
                          <td>{summary.sakit}</td>
                          <td>{summary.izin}</td>
                          {isTeacher && <td>{summary.dinas}</td>}
                          <td>{summary.alpa}</td>
                          <td>{summary.pct}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="print-summary-note">
                  H = Hadir · T = Terlambat · S = Sakit · I = Izin{isTeacher ? ' · D = Dinas Luar' : ''} · A = Alpa · L = Libur
                  {' · '}
                  {filteredEntities.length} {isTeacher ? 'guru' : `siswa (${selectedClassLabel})`}
                </div>
                <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={today} />
              </div>
            )}

            {printMode === 'summary' && isTeacher &&
              printTeacherPages.map((page) => (
                <div className="print-only-monthly-report print-teacher-page" key={page.teacher.id}>
                  <PrintReportHeader
                    schoolSetting={schoolSetting}
                    title="Riwayat Kehadiran Harian Guru"
                    subtitle={page.subtitle}
                  />
                  <table className="report-print-table">
                    <thead>
                      <tr>
                        <th scope="col" style={{ inlineSize: '6%' }}>No</th>
                        <th scope="col" style={{ inlineSize: '18%' }}>Tanggal</th>
                        <th scope="col" style={{ inlineSize: '12%' }}>Masuk</th>
                        <th scope="col" style={{ inlineSize: '12%' }}>Pulang</th>
                        <th scope="col" style={{ inlineSize: '16%' }}>Status</th>
                        <th scope="col" className="left" style={{ inlineSize: '36%' }}>Keterangan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.records.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center' }}>
                            Tidak ada data pada periode yang dipilih.
                          </td>
                        </tr>
                      ) : (
                        page.records.map((rec, idx) => (
                          <tr key={rec.id}>
                            <td className="center">{idx + 1}</td>
                            <td>{formatDisplayDate(rec.date)}</td>
                            <td className="center">{rec.checkIn || '-'}</td>
                            <td className="center">{rec.checkOut || '-'}</td>
                            <td>{STATUS_LABELS[rec.status]}</td>
                            <td className="left">{rec.notes || '-'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  <div className="print-summary-note">
                    Rekap Bulan Ini — Hadir: {page.summary.hadir} · Terlambat: {page.summary.terlambat} · Sakit: {page.summary.sakit} · Izin: {page.summary.izin} · Dinas Luar: {page.summary.dinas} · Alpa: {page.summary.alpa}
                  </div>
                  <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={today} />
                </div>
              ))}

            {printMode === 'summary' && !isTeacher && (
              <div className="print-only-monthly-report">
                <PrintReportHeader
                  schoolSetting={schoolSetting}
                  title="Rekap Kehadiran Bulanan Siswa"
                  subtitle={printSubtitle}
                />
                <table className="report-print-table">
                  <thead>
                    <tr>
                      <th scope="col">No</th>
                      <th scope="col" className="left">Nama</th>
                      <th scope="col">NISN</th>
                      <th scope="col" className="left">Kelas</th>
                      <th scope="col">Hadir</th>
                      <th scope="col">Terlambat</th>
                      <th scope="col">Sakit</th>
                      <th scope="col">Izin</th>
                      <th scope="col">Alpa</th>
                      <th scope="col">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedMonthlyRows.map(({ entity, summary, group }, idx) => (
                      <tr key={entity.id}>
                        <td className="center">{idx + 1}</td>
                        <td className="left">{entity.name}</td>
                        <td className="center">{(entity as Student).nisn || '-'}</td>
                        <td className="left">{group}</td>
                        <td>{summary.hadir}</td>
                        <td>{summary.terlambat}</td>
                        <td>{summary.sakit}</td>
                        <td>{summary.izin}</td>
                        <td>{summary.alpa}</td>
                        <td>{summary.pct}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4} className="left">Total</td>
                      <td>{summaryTotals.hadir}</td>
                      <td>{summaryTotals.terlambat}</td>
                      <td>{summaryTotals.sakit}</td>
                      <td>{summaryTotals.izin}</td>
                      <td>{summaryTotals.alpa}</td>
                      <td>{summaryTotals.pct}</td>
                    </tr>
                  </tfoot>
                </table>
                <div className="print-summary-note">
                  Total {filteredEntities.length} siswa ({selectedClassLabel}) · Kehadiran: {summaryTotals.pct}
                </div>
                <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={today} />
              </div>
            )}
          </>
        )}
        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Rekap Bulanan</h1>
            <p className="page-subtitle">
              {isWali
                ? 'Matriks rekapitulasi kehadiran bulanan siswa kelas perwalian Anda.'
                : 'Matriks rekapitulasi kehadiran bulanan guru dan siswa per kelas.'}
            </p>
          </div>
        </div>

        <div className="page-actions panel-table-actions page-header-actions no-print">
          <button
            type="button"
            className="btn btn-tonal btn-sm"
            disabled={!canPreview}
            onClick={() => setPrintMode('matrix')}
            aria-label={`Cetak matriks bulanan ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`}
            title={
              canPreview
                ? 'Cetak Matriks'
                : isTeacher
                  ? 'Belum ada data guru'
                  : 'Belum ada data siswa'
            }
          >
            <md-ripple />
            <Printer size={16} className="icon-indigo" aria-hidden="true" />
            <span>Cetak Matriks</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!canPreview}
            onClick={() => setPrintMode('summary')}
            aria-label={`Cetak rekap bulanan ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`}
            title={
              canPreview
                ? 'Cetak'
                : isTeacher
                  ? 'Belum ada data guru'
                  : 'Belum ada data siswa'
            }
          >
            <md-ripple />
            <Printer size={16} className="icon-indigo" aria-hidden="true" />
            <span>Cetak</span>
          </button>
        </div>

        <section className="panel-table">
          <div className="panel-table-head">
            <div className="panel-table-filters no-print" role="region" aria-label="Filter Rekap Bulanan">
              <div className="field filter-input-period">
                <label htmlFor="monthly-month" className="visually-hidden">Bulan</label>
                <MonthPickerInput
                  id="monthly-month"
                  value={selectedMonth}
                  ariaLabel="Bulan rekap"
                  onChange={(nextMonth) => {
                    setSelectedMonth(nextMonth);
                    navigateMonthly({ month: nextMonth });
                  }}
                />
              </div>

              {!isWali && (
                <div className="field filter-select-target">
                  <label htmlFor="monthly-target" className="visually-hidden">Sasaran</label>
                  <select
                    id="monthly-target"
                    className="control-input"
                    value={effectiveTarget}
                    onChange={(e) => {
                      const nextTarget = e.target.value as AttendableType;
                      navigateMonthly({ target: nextTarget });
                    }}
                  >
                    <option value="teacher">Guru</option>
                    <option value="student">Siswa</option>
                  </select>
                </div>
              )}

              {!isTeacher && (
                <div className="field filter-select-class">
                  <label htmlFor="monthly-class" className="visually-hidden">Kelas</label>
                  <select
                    id="monthly-class"
                    className="control-input"
                    value={selectedClassId}
                    onChange={(e) => {
                      const nextClassId = e.target.value;
                      setSelectedClassId(nextClassId);
                      navigateMonthly({ classId: nextClassId });
                    }}
                  >
                    {!isWali && <option value="all">Semua Kelas</option>}
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <PageSizeSelect
                id="monthly-page-size"
                value={pageSize}
                onChange={setPageSize}
              />

              <search className="field filter-search">
                <label htmlFor="monthly-search" className="visually-hidden">Cari</label>
                <input
                  id="monthly-search"
                  type="search"
                  className="control-input"
                  placeholder={isTeacher ? 'Cari nama...' : 'Cari nama atau NISN...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </search>
            </div>
          </div>

          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel rekap bulanan">
            <table className="report-table report-table-monthly">
              <thead>
                <tr>
                  <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                  <SortableTh label="Nama" sortKey="name" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                  {!isTeacher && <SortableTh label="NISN" sortKey="nisn" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} style={{ minInlineSize: '8.5rem' }} />}
                  <SortableTh label={isTeacher ? 'Jabatan' : 'Kelas'} sortKey="group" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} style={{ minInlineSize: '9.5rem', maxInlineSize: '13rem' }} />
                  <SortableTh label="Hadir" sortKey="hadir" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '4.75rem' }} />
                  <SortableTh label="Terlambat" sortKey="terlambat" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '6rem' }} />
                  <SortableTh label="Sakit" sortKey="sakit" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '4.75rem' }} />
                  <SortableTh label="Izin" sortKey="izin" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '4.5rem' }} />
                  {isTeacher && <SortableTh label="Dinas" sortKey="dinas" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '4.75rem' }} />}
                  <SortableTh label="Alpa" sortKey="alpa" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '4.5rem' }} />
                  <SortableTh label="% Kehadiran" sortKey="pct" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-right" style={{ minInlineSize: '7.75rem' }} />
                </tr>
              </thead>
              <tbody>
                {sortedMonthlyRows.length === 0 ? (
                  <tr>
                    <td colSpan={isTeacher ? 10 : 10} style={{ textAlign: 'center', padding: '1.5rem' }}>
                      Belum ada data {isTeacher ? 'guru' : 'siswa'} yang cocok.
                    </td>
                  </tr>
                ) : (
                  sortedMonthlyRows.map(({ entity, summary, group, pctNum }, idx) => {
                    const clampedPct = Math.max(0, Math.min(100, pctNum));
                    const pctTone =
                      summary.total === 0
                        ? 'neutral'
                        : clampedPct >= 85
                          ? 'ok'
                          : clampedPct >= 60
                            ? 'warn'
                            : 'err';
                    return (
                      <tr key={entity.id} className={idx >= pageSize ? 'print-only-row' : undefined}>
                        <td className="num">{idx + 1}</td>
                        <td className="cell-wrap" style={{ fontWeight: 600 }}>
                          <span className="cell-two-lines" title={entity.name}>{entity.name}</span>
                        </td>
                        {!isTeacher && <td className="num">{(entity as Student).nisn || '-'}</td>}
                        <td className="cell-wrap">
                          <span className="cell-two-lines" title={group}>{group}</span>
                        </td>
                        <td className="num col-num-center">{summary.hadir}</td>
                        <td className="num col-num-center">{summary.terlambat}</td>
                        <td className="num col-num-center">{summary.sakit}</td>
                        <td className="num col-num-center">{summary.izin}</td>
                        {isTeacher && <td className="num col-num-center">{summary.dinas}</td>}
                        <td className="num col-num-center">{summary.alpa}</td>
                        <td className="num col-num-right col-pct-cell">
                          <div className="attendance-pct-meter" data-tone={pctTone}>
                            <progress
                              className="attendance-pct-bar"
                              value={clampedPct}
                              max={100}
                              aria-label={`Persentase kehadiran ${entity.name}: ${summary.pct}`}
                            />
                            <span className="attendance-pct-value">{summary.pct}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-table-foot num">
            <span>
              {filteredEntities.length > pageSize
                ? `Menampilkan 1–${pageSize} dari ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`
                : `${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`}
            </span>
            <span>{formatDisplayMonth(selectedMonth)}</span>
          </div>
        </section>
      </div>
    </>
  );
}
