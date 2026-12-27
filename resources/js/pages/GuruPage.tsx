import {
  CalendarCheck,
  CheckCircle,
  ClockCountdown,
  FilePdf,
  FileXls,
  Printer,
  UserCheck,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MonthPickerInput } from '../components/DatePickerInput';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { StatusTag } from '../components/StatusTag';
import { Head, useAppNavigation, usePage } from '../lib/navigation';
import {
  formatDisplayDate,
  formatDisplayMonth,
} from '../services/date';
import {
  buildOperationalSlotRanges,
  buildOperationalSummary,
  getOperationalDays,
  SCHEDULE_SLOT_COUNT,
  WEEKDAY_LABELS as SCHEDULE_DAY_LABELS,
} from '../services/operationalSlots';
import { teacherToneStyle } from '../services/scheduleColor';
import {
  AttendanceRecord,
  AttendanceRule,
  AttendanceStatus,
  SharedPageProps,
  Teacher,
} from '../types/attendance';

type GuruTab = 'daily' | 'schedule';

interface TeacherScheduleRow {
  id: number;
  dayOfWeek: number;
  mapel: string;
  kelas: string;
  jamKe: string;
  keterangan: string;
}

interface GuruPageProps extends SharedPageProps {
  activeReportTab: GuruTab;
  today: string;
  teacher: Teacher;
  teachingSchedules: TeacherScheduleRow[];
  attendanceRules?: AttendanceRule[];
  filters: {
    month: string;
  };
  todayAttendance: AttendanceRecord | null;
  monthAttendances: AttendanceRecord[];
}

function parseScheduleSlots(raw: string): number[] {
  const slots = new Set<number>();
  for (const match of raw.matchAll(/Jam\s*ke-?\s*(\d+)/gi)) {
    const slot = Number(match[1]);
    if (slot >= 1 && slot <= SCHEDULE_SLOT_COUNT) slots.add(slot);
  }
  return Array.from(slots).sort((a, b) => a - b);
}

const TAB_ROUTES: Record<GuruTab, string> = {
  daily: '/guru',
  schedule: '/guru/schedule',
};

const TODAY_STATUS_LABELS: Record<AttendanceStatus, string> = {
  hadir: 'Hadir',
  terlambat: 'Terlambat',
  sakit: 'Sakit',
  izin: 'Izin',
  dinas: 'Dinas',
  alpa: 'Alpa',
};

export default function GuruPage() {
  const { props } = usePage<GuruPageProps>();
  const { navigate } = useAppNavigation();
  const {
    schoolSetting,
    activeAcademicYear,
    activeReportTab,
    today,
    teacher,
    teachingSchedules,
    attendanceRules,
    filters,
    todayAttendance,
    monthAttendances,
  } = props;

  const scheduleDays = useMemo(
    () => getOperationalDays(schoolSetting, teachingSchedules.map((row) => row.dayOfWeek)),
    [schoolSetting, teachingSchedules],
  );
  const scheduleSlotItems = useMemo(
    () => buildOperationalSlotRanges(attendanceRules),
    [attendanceRules],
  );
  const scheduleOperationalSummary = useMemo(
    () => buildOperationalSummary(schoolSetting, attendanceRules),
    [schoolSetting, attendanceRules],
  );

  const [tab, setTab] = useState<GuruTab>(activeReportTab || 'daily');
  const [selectedMonth, setSelectedMonth] = useState(filters?.month ?? today.slice(0, 7));
  const [dailySort, setDailySort] = useState<SortState<'date' | 'checkIn' | 'checkOut' | 'status' | 'notes'>>(null);

  useEffect(() => {
    setTab(activeReportTab || 'daily');
  }, [activeReportTab]);

  useEffect(() => {
    if (!filters) return;
    setSelectedMonth(filters.month);
  }, [filters]);

  const navigatePortal = useCallback(
    (overrides: Partial<{ tab: GuruTab; month: string }>) => {
      const nextTab = overrides.tab ?? tab;
      const nextMonth = overrides.month ?? selectedMonth;
      const params: Record<string, string> = nextTab === 'schedule' ? {} : { month: nextMonth };

      void navigate(TAB_ROUTES[nextTab], { data: params, replace: true });
    },
    [tab, selectedMonth, navigate],
  );

  const scheduleRows = teachingSchedules ?? [];
  const sortedAttendances = useMemo(
    () =>
      sortRows(monthAttendances, dailySort, (rec, key) => {
        switch (key) {
          case 'date':
            return rec.date;
          case 'checkIn':
            return rec.checkIn ?? '';
          case 'checkOut':
            return rec.checkOut ?? '';
          case 'status':
            return rec.status;
          case 'notes':
            return rec.notes ?? '';
        }
      }),
    [monthAttendances, dailySort],
  );
  const teacherChipStyle = useMemo(() => teacherToneStyle(teacher.id), [teacher.id]);

  const monthSummary = useMemo(() => {
    const counts = { hadir: 0, terlambat: 0, sakit: 0, izin: 0, dinas: 0, alpa: 0 };
    for (const rec of monthAttendances) {
      counts[rec.status]++;
    }
    const total =
      counts.hadir + counts.terlambat + counts.sakit + counts.izin + counts.dinas + counts.alpa;
    const presentTotal = counts.hadir + counts.terlambat + counts.dinas;
    const pct = total > 0 ? `${((presentTotal / total) * 100).toFixed(1)}%` : '0%';
    return {
      ...counts,
      total,
      presentTotal,
      pct,
    };
  }, [monthAttendances]);

  const exportQueryString = useMemo(() => {
    const params = new URLSearchParams({
      type: 'daily',
      month: selectedMonth,
    });
    return params.toString();
  }, [selectedMonth]);

  const filtersNode = (
    <div className="panel-table-filters no-print" role="region" aria-label="Filter Presensi">
      <div className="field filter-input-period">
        <label htmlFor="guru-month" className="visually-hidden">Bulan</label>
        <MonthPickerInput
          id="guru-month"
          value={selectedMonth}
          ariaLabel="Bulan presensi"
          onChange={(nextMonth) => {
            setSelectedMonth(nextMonth);
            navigatePortal({ month: nextMonth });
          }}
        />
      </div>
    </div>
  );

  const actionsNode = (
    <div className="page-actions panel-table-actions no-print">
      <a
        href={`/guru/export?${exportQueryString}&format=xlsx`}
        className="btn btn-tonal btn-sm"
        aria-label="Unduh Excel"
        title="Unduh Excel"
      >
        <md-ripple />
        <FileXls size={16} className="icon-green" aria-hidden="true" />
        <span>Excel</span>
      </a>
      <a
        href={`/guru/export?${exportQueryString}&format=pdf`}
        className="btn btn-sm"
        aria-label="Unduh PDF"
        title="Unduh PDF"
      >
        <md-ripple />
        <FilePdf size={16} className="icon-red" aria-hidden="true" />
        <span>PDF</span>
      </a>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => window.print()}
        aria-label="Cetak Presensi"
        title="Cetak"
      >
        <md-ripple />
        <Printer size={16} className="icon-indigo" aria-hidden="true" />
        <span>Cetak</span>
      </button>
    </div>
  );

  const printTitle =
    tab === 'daily'
      ? 'Riwayat Kehadiran Harian Guru'
      : 'Jadwal Mengajar Guru';
  const teacherIdentity = `${teacher.name}${teacher.nip ? ` (PegID ${teacher.nip})` : ''}`;
  const activeYearLabel = activeAcademicYear
    ? `${activeAcademicYear.name} (${activeAcademicYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
    : '-';
  const printSubtitle =
    tab === 'schedule'
      ? `Jadwal Mingguan · ${teacherIdentity} · Tahun Ajaran ${activeYearLabel}`
      : `Bulan: ${formatDisplayMonth(selectedMonth)} · ${teacherIdentity}`;

  return (
    <>
      <Head title={tab === 'schedule' ? 'Jadwal Mengajar' : 'Presensi Saya'} />

      <div className="report-page">
        <PrintReportHeader
          schoolSetting={schoolSetting}
          title={printTitle}
          subtitle={printSubtitle}
        />

        <div className="page-header no-print">
          <div>
            <h1 className="page-title">{tab === 'schedule' ? 'Jadwal Mengajar' : 'Presensi Saya'}</h1>
            <div className="cell-sub" style={{ marginTop: '0.25rem' }}>
              {teacher.position}
              {teacher.nip ? ` · PegID ${teacher.nip}` : ''}
            </div>
          </div>

          {tab === 'daily' && actionsNode}

          {tab === 'schedule' && (
            <div className="page-actions panel-table-actions no-print">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => window.print()}
              >
                <Printer size={16} className="icon-indigo" aria-hidden="true" />
                <span>Cetak</span>
              </button>
            </div>
          )}
        </div>

        {tab !== 'schedule' && (
        <div className="grid-4 no-print">
          <article className="stat-card">
            <div className="stat-top">
              <span className="stat-label">Hari Ini</span>
              <span className="stat-icon" data-tone={todayAttendance ? 'ok' : 'neutral'}>
                <UserCheck size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="stat-value" style={{ fontSize: '1.35rem' }}>
              {todayAttendance ? TODAY_STATUS_LABELS[todayAttendance.status] : 'Belum Absen'}
            </div>
            {todayAttendance && (
              <div className="stat-meta num">
                {todayAttendance.checkIn ?? '-'} – {todayAttendance.checkOut ?? '-'}
              </div>
            )}
          </article>

          <article className="stat-card">
            <div className="stat-top">
              <span className="stat-label">Hadir</span>
              <span className="stat-icon" data-tone="info">
                <CalendarCheck size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="stat-value num">{monthSummary.presentTotal}</div>
          </article>

          <article className="stat-card">
            <div className="stat-top">
              <span className="stat-label">Terlambat</span>
              <span className="stat-icon" data-tone="warn">
                <ClockCountdown size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="stat-value num">{monthSummary.terlambat}</div>
          </article>

          <article className="stat-card">
            <div className="stat-top">
              <span className="stat-label">Kehadiran</span>
              <span className="stat-icon" data-tone="ok">
                <CheckCircle size={18} aria-hidden="true" />
              </span>
            </div>
            <div className="stat-value num">{monthSummary.pct}</div>
          </article>
        </div>
        )}

        <div className="tablist no-print" role="tablist" aria-label="Presensi & Jadwal">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'daily'}
            onClick={() => {
              setTab('daily');
              navigatePortal({ tab: 'daily' });
            }}
          >
            Harian
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'schedule'}
            onClick={() => {
              setTab('schedule');
              navigatePortal({ tab: 'schedule' });
            }}
          >
            Jadwal
          </button>
        </div>

        {tab === 'daily' && (
          <section className="panel-table">
            <div className="panel-table-head">
              {filtersNode}
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Riwayat kehadiran harian">
              <table className="report-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <SortableTh label="Tanggal" sortKey="date" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem' }} />
                    <SortableTh label="Masuk" sortKey="checkIn" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '5.75rem' }} />
                    <SortableTh label="Pulang" sortKey="checkOut" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '5.75rem' }} />
                    <SortableTh label="Status" sortKey="status" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                    <SortableTh label="Keterangan" sortKey="notes" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '11rem', maxInlineSize: '16rem' }} />
                  </tr>
                </thead>
                <tbody>
                  {sortedAttendances.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        Belum ada catatan kehadiran pada bulan ini.
                      </td>
                    </tr>
                  ) : (
                    sortedAttendances.map((rec, idx) => (
                      <tr key={rec.id}>
                        <td className="num">{idx + 1}</td>
                        <td className="num" style={{ fontWeight: 600 }}>{formatDisplayDate(rec.date)}</td>
                        <td className="num">{rec.checkIn ?? '-'}</td>
                        <td className="num">{rec.checkOut ?? '-'}</td>
                        <td>
                          <StatusTag status={rec.status} />
                        </td>
                        <td className="cell-sub cell-wrap">
                          <span className="cell-two-lines" title={rec.notes || '-'}>
                            {rec.notes || '-'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="panel-table-foot num">
              <span>{monthAttendances.length} hari</span>
              <span>
                Hadir: {monthSummary.hadir} · Terlambat: {monthSummary.terlambat} · Sakit: {monthSummary.sakit} · Izin: {monthSummary.izin} · Dinas: {monthSummary.dinas} · Alpa: {monthSummary.alpa}
              </span>
            </div>
          </section>
        )}

        {tab === 'schedule' && (
          <section className="panel-table schedule-panel">
            <div className="panel-table-head no-print">
              <div>
                <h2 className="panel-table-title">Jadwal Mingguan</h2>
                <div className="cell-sub">{teacherIdentity} · {scheduleOperationalSummary}</div>
              </div>
            </div>

            <div
              className="table-wrapper schedule-grid-wrapper"
              tabIndex={0}
              role="region"
              aria-label="Jadwal mengajar mingguan"
            >
              <table className="schedule-grid-table">
                <thead>
                  <tr>
                    <th scope="col" className="schedule-slot-head">
                      Jam Ke-
                    </th>
                    {scheduleDays.map((day) => (
                      <th key={day} scope="col" className="schedule-day-head">
                        <span className="schedule-day-name">{SCHEDULE_DAY_LABELS[day]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {scheduleSlotItems.map(({ slot, label, range }) => (
                      <tr key={slot}>
                        <th scope="row" className="schedule-slot-head">
                          <span className="schedule-slot-name">{label}</span>
                          <span className="schedule-slot-range">{range}</span>
                        </th>
                        {scheduleDays.map((day) => {
                          const slotItems = scheduleRows.filter(
                            (row) =>
                              row.dayOfWeek === day &&
                              parseScheduleSlots(row.jamKe).includes(slot),
                          );
                          return (
                            <td key={day} className="schedule-cell">
                              <div className="schedule-cell-items">
                                {slotItems.map((item) => (
                                  <div
                                    key={item.id}
                                    className="schedule-chip schedule-chip-static"
                                    style={teacherChipStyle}
                                    title={`${item.kelas || '-'} · ${item.mapel}${item.keterangan ? ` · ${item.keterangan}` : ''}`}
                                  >
                                    <span className="schedule-chip-class">
                                      <span>{item.kelas || '-'}</span>
                                    </span>
                                    <span className="schedule-chip-mapel">{item.mapel}</span>
                                    {item.keterangan && (
                                      <span className="schedule-chip-teacher">{item.keterangan}</span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="panel-table-foot">
              <span className="num">
                {scheduleRows.length} jam mengajar per minggu
              </span>
            </div>
          </section>
        )}

        <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={today} />
      </div>
    </>
  );
}
