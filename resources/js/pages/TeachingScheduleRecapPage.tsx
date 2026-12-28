import { ArrowLeft, Printer } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { TopbarPageActions } from '../components/AuthenticatedLayout';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { Head, Link, usePage } from '../lib/navigation';
import { getTodayIso } from '../services/date';
import { SharedPageProps, TeachingScheduleRecapItem } from '../types/attendance';

interface TeachingScheduleRecapProps extends SharedPageProps {
  recap: TeachingScheduleRecapItem[];
}

function buildSearchText(row: TeachingScheduleRecapItem): string {
  const parts: string[] = [row.teacherName, row.teacherNip ?? '', row.teacherPosition];
  for (const kelas of row.classes) {
    parts.push(kelas.name);
    for (const subject of kelas.subjects) {
      parts.push(subject.mapel, ...subject.days, ...(subject.scheduleSlots ?? []));
    }
  }
  return parts.join(' ').toLowerCase();
}

export default function TeachingScheduleRecapPage() {
  const { props } = usePage<TeachingScheduleRecapProps>();
  const { auth, recap, schoolSetting, activeAcademicYear } = props;
  const canManageSchedules = auth.user?.role === 'admin' || Boolean(auth.user?.isWakaKurikulum);
  const [search, setSearch] = useState('');
  const [recapSort, setRecapSort] = useState<SortState<'teacherName' | 'classes' | 'classCount' | 'totalHours'>>(null);

  const filteredRecap = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matched = !query ? recap : recap.filter((row) => buildSearchText(row).includes(query));
    return sortRows(matched, recapSort, (row, key) => {
      switch (key) {
        case 'teacherName':
          return row.teacherName;
        case 'classes':
          return row.classes.map((c) => c.name).join(', ');
        case 'classCount':
          return row.classCount;
        case 'totalHours':
          return row.totalHours;
      }
    });
  }, [recap, search, recapSort]);

  const filteredSummary = useMemo(() => {
    const classNames = new Set<string>();
    let totalHours = 0;
    let totalClassSlots = 0;
    for (const row of filteredRecap) {
      totalHours += row.totalHours;
      totalClassSlots += row.classCount;
      for (const kelas of row.classes) {
        classNames.add(kelas.name.trim().toLowerCase());
      }
    }
    return {
      teacherCount: filteredRecap.length,
      classCount: classNames.size,
      totalClassSlots,
      totalHours,
    };
  }, [filteredRecap]);

  const yearLabel = activeAcademicYear
    ? `Tahun Ajaran ${activeAcademicYear.name} (${activeAcademicYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
    : '';
  const printSubtitle = ['Total Jam Mengajar per Guru', yearLabel].filter(Boolean).join(' · ');
  const todayIso = getTodayIso();

  return (
    <>
      <Head title="Rekap Jadwal Mengajar" />

      <div className="report-page">
        <PrintReportHeader
          schoolSetting={schoolSetting}
          title="Rekap Jadwal Mengajar"
          subtitle={printSubtitle}
        />

        <div className="page-header no-print">
          <div>
            <div className="schedule-page-title-row">
              <h1 className="page-title">Rekap Jadwal Mengajar</h1>
            </div>
            <p className="page-subtitle">
              Ringkasan matriks jadwal mengajar seluruh guru dari Senin sampai Sabtu.
            </p>
          </div>

          <TopbarPageActions>
            {canManageSchedules && (
              <Link href="/teaching-schedules" className="btn btn-sm">
                <ArrowLeft size={16} aria-hidden="true" />
                <span>Jadwal Mengajar</span>
              </Link>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => window.print()}
              aria-label="Cetak Rekap Jadwal Mengajar"
              title="Cetak"
            >
              <Printer size={16} className="icon-indigo" aria-hidden="true" />
              <span>Cetak</span>
            </button>
          </TopbarPageActions>
        </div>

        <section className="panel-table">
          <div className="panel-table-head">
            <div
              className="panel-table-filters no-print"
              role="region"
              aria-label="Filter Rekap Jadwal Mengajar"
            >
              <search className="field filter-search">
                <label htmlFor="recap-search" className="visually-hidden">
                  Cari guru, PegID, kelas, atau mata pelajaran
                </label>
                <input
                  id="recap-search"
                  type="search"
                  className="control-input"
                  placeholder="Cari guru, PegID, kelas, atau mapel..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </search>
            </div>
          </div>

          <div
            className="table-wrapper"
            tabIndex={0}
            role="region"
            aria-label="Tabel rekap jadwal mengajar"
          >
            <table className="report-table teaching-recap-table">
              <colgroup>
                <col className="recap-col-no" />
                <col className="recap-col-teacher" />
                <col className="recap-col-classes" />
                <col className="recap-col-count" />
                <col className="recap-col-total" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" style={{ inlineSize: '3.5rem' }}>No</th>
                  <SortableTh label="Nama Guru" sortKey="teacherName" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} style={{ minInlineSize: '11rem', maxInlineSize: '14rem' }} />
                  <SortableTh label="Kelas yang Diajar" sortKey="classes" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} style={{ minInlineSize: '18rem' }} />
                  <SortableTh label="Jumlah Kelas" sortKey="classCount" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '7rem' }} />
                  <SortableTh label="Total Jam Mengajar" sortKey="totalHours" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} className="col-num-right" style={{ minInlineSize: '9.5rem' }} />
                </tr>
              </thead>
              <tbody>
                {filteredRecap.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '1.5rem' }}>
                      {recap.length === 0
                        ? 'Belum ada data guru untuk direkap.'
                        : 'Tidak ada guru yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredRecap.map((row, idx) => (
                    <tr key={row.teacherId}>
                      <td className="num">{idx + 1}</td>
                      <td className="cell-wrap">
                        <div className="recap-teacher-head">
                          <span className="recap-teacher-name">{row.teacherName}</span>
                          {!row.teacherActive && (
                            <span className="status-tag" data-tone="neutral">
                              Nonaktif
                            </span>
                          )}
                        </div>
                        <div className="cell-sub">{row.teacherPosition}</div>
                        <div className="cell-sub recap-pegid">PegID: {row.teacherNip || '-'}</div>
                      </td>
                      <td className="recap-classes-cell">
                        {row.classes.length === 0 ? (
                          <span className="recap-empty">Belum ada jadwal mengajar.</span>
                        ) : (
                          <div className="recap-class-list">
                            {row.classes.map((kelas) => (
                              <div key={kelas.name} className="recap-class-group">
                                <div className="recap-class-head">
                                  <span className="recap-class-name">{kelas.name}</span>
                                </div>
                                <div className="recap-subject-list">
                                  {kelas.subjects.map((subject) => {
                                    const slotInfo =
                                      subject.scheduleSlots && subject.scheduleSlots.length > 0
                                        ? subject.scheduleSlots.join(', ')
                                        : subject.days.join(', ');
                                    return (
                                      <div key={subject.mapel} className="recap-subject-row">
                                        <span className="recap-subject-name">{subject.mapel}</span>
                                        <span className="recap-subject-meta num">
                                          {subject.hours} jam
                                          {slotInfo ? ` · ${slotInfo}` : ''}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="num col-num-center">{row.classCount}</td>
                      <td className="col-num-right">
                        <span className="recap-total-hours num">{row.totalHours}</span>
                        <span className="recap-total-unit"> jam</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredRecap.length > 0 && (
                <tfoot>
                  <tr className="table-summary-row">
                    <td colSpan={2}>Total ({filteredSummary.teacherCount} guru)</td>
                    <td>{filteredSummary.classCount} kelas diajar</td>
                    <td className="col-num-center">{filteredSummary.totalClassSlots}</td>
                    <td className="col-num-right">
                      <span className="num">{filteredSummary.totalHours}</span> jam
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="panel-table-foot num">
            <span>
              Menampilkan {filteredRecap.length} dari {recap.length} guru
            </span>
            <span>
              {filteredSummary.classCount} kelas · {filteredSummary.totalHours} jam pelajaran / minggu
            </span>
          </div>
        </section>

        <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={todayIso} />
      </div>
    </>
  );
}
