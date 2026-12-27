import { FilePdf } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { MonthPickerInput } from '../components/DatePickerInput';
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
  const pct = total > 0 ? `${((present / total) * 100).toFixed(1)}%` : '0%';
  return { ...counts, total, pct };
}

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
  const [monthlySort, setMonthlySort] = useState<
    SortState<'name' | 'nisn' | 'group' | 'hadir' | 'terlambat' | 'sakit' | 'izin' | 'dinas' | 'alpa' | 'pct'>
  >(null);
  const [printTarget, setPrintTarget] = useState<{ type: AttendableType; id: number } | null>(null);

  useEffect(() => {
    if (!filters) return;
    setSelectedMonth(filters.month);
    setSelectedClassId(filters.classId);
  }, [filters]);

  useEffect(() => {
    if (!printTarget) return;
    const handleAfterPrint = () => setPrintTarget(null);
    window.addEventListener('afterprint', handleAfterPrint);
    const timer = window.setTimeout(() => window.print(), 60);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [printTarget]);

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

  const openPrintPreview = (type: AttendableType, entity?: { id: number } | null) => {
    setPrintTarget({ type, id: entity?.id ?? 0 });
  };

  const printTeacherPages = useMemo(() => {
    if (!printTarget || printTarget.type !== 'teacher') return [];
    const recordsByTeacher = new Map<number, AttendanceRecord[]>();
    for (const rec of attendances) {
      if (rec.attendableType !== 'teacher') continue;
      const list = recordsByTeacher.get(rec.attendableId) ?? [];
      list.push(rec);
      recordsByTeacher.set(rec.attendableId, list);
    }
    return (filteredEntities as Teacher[]).map((teacher) => {
      const records = (recordsByTeacher.get(teacher.id) ?? [])
        .slice()
        .sort((a, b) => a.date.localeCompare(b.date));
      return {
        teacher,
        records,
        summary: summarizeRecords(records),
        subtitle: `Bulan: ${formatDisplayMonth(selectedMonth)} • ${teacher.name}${teacher.nip ? ` (PegID ${teacher.nip})` : ''}`,
      };
    });
  }, [printTarget, filteredEntities, attendances, selectedMonth]);

  const selectedClassLabel =
    selectedClassId === 'all'
      ? 'Semua Kelas'
      : classMap.get(Number(selectedClassId))?.name ?? 'Semua Kelas';

  const printSubtitle = useMemo(() => {
    if (!printTarget) return '';
    const period = `Bulan: ${formatDisplayMonth(selectedMonth)}`;
    if (printTarget.type === 'teacher') {
      return `${period} • Semua Guru • ${filteredEntities.length} guru`;
    }
    return `${period} • ${selectedClassLabel} • ${filteredEntities.length} siswa`;
  }, [printTarget, selectedMonth, selectedClassLabel, filteredEntities.length]);

  const canPreview = filteredEntities.length > 0;

  const matrixPdfUrl = useMemo(() => {
    if (!canPreview) return null;
    const params = new URLSearchParams({
      format: 'pdf',
      target: effectiveTarget,
      month: selectedMonth,
    });
    if (!isTeacher) {
      params.set('class_id', selectedClassId);
    }
    const q = searchQuery.trim();
    if (q) params.set('q', q);
    return `/reports/monthly/export?${params.toString()}`;
  }, [canPreview, effectiveTarget, selectedMonth, isTeacher, selectedClassId, searchQuery]);

  const openPdfPreview = () => {
    if (filteredEntities.length > 0) {
      openPrintPreview(effectiveTarget, filteredEntities[0]);
    }
  };

  return (
    <>
      <Head title="Rekap Bulanan" />

      <div className={`report-page monthly-report-page${printTarget ? ' print-preview-active' : ''}`}>
        {printTarget && (printTarget.type === 'teacher' ? printTeacherPages.length > 0 : filteredEntities.length > 0) && (
          <>
            <style>{`@page { size: A4 ${printTarget.type === 'student' ? 'landscape' : 'portrait'}; margin: 12mm; }`}</style>

            {printTarget.type === 'teacher' &&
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
                        <th scope="col">No</th>
                        <th scope="col">Tanggal</th>
                        <th scope="col">Masuk</th>
                        <th scope="col">Pulang</th>
                        <th scope="col">Status</th>
                        <th scope="col">Keterangan</th>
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
                            <td>{rec.notes || '-'}</td>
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

            {printTarget.type === 'student' && (
              <div className="print-only-monthly-report">
                <PrintReportHeader
                  schoolSetting={schoolSetting}
                  title="Rekap Kehadiran Bulanan Siswa"
                  subtitle={printSubtitle}
                />
                <table className="report-print-table report-print-matrix">
                  <colgroup>
                    <col style={{ width: '3.5%' }} />
                    <col style={{ width: '14.5%' }} />
                    <col style={{ width: '8.5%' }} />
                    {daysInMonth.map((d) => (
                      <col key={d.day} style={{ width: '1.9%' }} />
                    ))}
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '2.2%' }} />
                    <col style={{ width: '3.6%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">No</th>
                      <th scope="col" className="left">Nama</th>
                      <th scope="col">NISN</th>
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
                      <th scope="col">A</th>
                      <th scope="col">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntities.map((entity, idx) => {
                      const student = entity as Student;
                      const summary = summarizeEntity(entity.id, daysInMonth, attMap);
                      return (
                        <tr key={entity.id}>
                          <td className="center">{idx + 1}</td>
                          <td className="left">{student.name}</td>
                          <td className="center">{student.nisn || '-'}</td>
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
                          <td>{summary.alpa}</td>
                          <td>{summary.pct}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="print-summary-note">
                  H = Hadir · T = Terlambat · S = Sakit · I = Izin · A = Alpa · L = Libur
                  {' · '}
                  {filteredEntities.length} siswa ({selectedClassLabel})
                </div>
                <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={today} />
              </div>
            )}
          </>
        )}
        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Rekap Bulanan</h1>
          </div>

          <div className="page-actions panel-table-actions no-print">
            {matrixPdfUrl ? (
              <a
                href={matrixPdfUrl}
                className="btn btn-tonal btn-sm"
                aria-label={`Unduh PDF matriks ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`}
                title={`Unduh PDF matriks ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`}
              >
                <md-ripple />
                <FilePdf size={16} className="icon-red" aria-hidden="true" />
                <span>Matriks PDF</span>
              </a>
            ) : (
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                disabled
                aria-label={isTeacher ? 'Unduh PDF matriks guru' : 'Unduh PDF matriks siswa'}
                title={isTeacher ? 'Belum ada data guru' : 'Belum ada data siswa'}
              >
                <FilePdf size={16} className="icon-red" aria-hidden="true" />
                <span>Matriks PDF</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={!canPreview}
              onClick={openPdfPreview}
              aria-label={`Pratinjau PDF daftar ${isTeacher ? 'guru' : 'siswa'}`}
              title={
                canPreview
                  ? `Pratinjau PDF ${filteredEntities.length} ${isTeacher ? 'guru' : 'siswa'}`
                  : isTeacher
                    ? 'Belum ada data guru'
                    : 'Belum ada data siswa'
              }
            >
              <md-ripple />
              <FilePdf size={16} className="icon-red" aria-hidden="true" />
              <span>PDF</span>
            </button>
          </div>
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
                <div className="field filter-select-class">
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
                  <SortableTh label="% Kehadiran" sortKey="pct" sort={monthlySort} onToggle={(k) => setMonthlySort((s) => nextSort(s, k))} className="col-num-right" style={{ minInlineSize: '7.25rem' }} />
                </tr>
              </thead>
              <tbody>
                {sortedMonthlyRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ textAlign: 'center', padding: '1.5rem' }}>
                      Belum ada data {isTeacher ? 'guru' : 'siswa'} yang cocok.
                    </td>
                  </tr>
                ) : (
                  sortedMonthlyRows.map(({ entity, summary, group }, idx) => (
                      <tr key={entity.id}>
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
                        <td className="num col-num-right">{summary.pct}</td>
                      </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-table-foot num">
            <span>
              {filteredEntities.length} {isTeacher ? 'guru' : 'siswa'}
            </span>
            <span>{formatDisplayMonth(selectedMonth)}</span>
          </div>
        </section>
      </div>
    </>
  );
}
