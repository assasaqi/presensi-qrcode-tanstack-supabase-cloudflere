import { ArrowLeft, Printer } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { DEFAULT_PAGE_SIZE, PageSizeSelect } from '../components/PageSizeSelect';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { Head, Link, usePage } from '../lib/navigation';
import { getTodayIso } from '../services/date';
import {
  buildOperationalSlotRanges,
  getOperationalDays,
  pickOperationalRule,
  SCHEDULE_SLOT_COUNT,
  WEEKDAY_LABELS,
  type LessonSlotRange,
} from '../services/operationalSlots';
import { teacherToneStyle } from '../services/scheduleColor';
import { abbreviateMapel, abbreviateTeacherPosition } from '../services/teacherMapel';
import {
  AttendanceRule,
  SharedPageProps,
  TeachingScheduleRecapItem,
  TeachingScheduleRecapMatrixItem,
} from '../types/attendance';

interface TeachingScheduleRecapProps extends SharedPageProps {
  recap: TeachingScheduleRecapItem[];
  matrixSchedules?: TeachingScheduleRecapMatrixItem[];
  attendanceRules?: AttendanceRule[];
}

interface MatrixCellEntry {
  key: string;
  teacherId: number;
  teacherName: string;
  teacherNip: string | null;
  teacherPosition: string;
  teacherActive: boolean;
  mapel: string;
  classes: string[];
}

function shortenTeacherName(name: string): string {
  const trimmed = name.trim();
  const commaIdx = trimmed.indexOf(',');
  return (commaIdx > 0 ? trimmed.slice(0, commaIdx) : trimmed).trim();
}

const DAY_SHORT_LABELS: Record<string, string> = {
  senin: 'Sen',
  selasa: 'Sel',
  rabu: 'Rab',
  kamis: 'Kam',
  jumat: 'Jum',
  sabtu: 'Sab',
  minggu: 'Min',
};

function formatCompactSlotInfo(scheduleSlots: string[] | undefined, days: string[]): string {
  const source = scheduleSlots && scheduleSlots.length > 0 ? scheduleSlots : days;
  return source
    .map((entry) => {
      const match = entry.trim().match(/^([^\s(]+)\s*\(Jam\s*ke-\s*([^)]+)\)$/i);
      if (!match) {
        const dayKey = entry.trim().toLowerCase().replace(/['’]/g, '');
        return DAY_SHORT_LABELS[dayKey] ?? entry.trim();
      }
      const dayKey = match[1].toLowerCase().replace(/['’]/g, '');
      const dayShort = DAY_SHORT_LABELS[dayKey] ?? match[1];
      return `${dayShort} ${match[2].trim()}`;
    })
    .join(', ');
}

function compareClassLabel(a: string, b: string): number {
  const romanRank = (label: string): number => {
    const match = label.trim().toUpperCase().match(/^(XII|XI|X|IX|VIII|VII|VI|IV|V|III|II|I|\d+)/);
    if (!match) return 999;
    const token = match[1];
    const map: Record<string, number> = {
      I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12,
    };
    return map[token] ?? Number(token) ?? 999;
  };
  const ra = romanRank(a);
  const rb = romanRank(b);
  if (ra !== rb) return ra - rb;
  return a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
}

function parseScheduleSlotLabel(raw: string): { dayOfWeek: number; slots: number[] } | null {
  const match = raw.trim().match(/^([^\s(]+)\s*\(Jam\s*ke-\s*([^)]+)\)$/i);
  if (!match) return null;
  const dayToken = match[1].toLowerCase().replace(/['’]/g, '');
  const dayMap: Record<string, number> = {
    senin: 1,
    selasa: 2,
    rabu: 3,
    kamis: 4,
    jumat: 5,
    sabtu: 6,
    minggu: 7,
  };
  const dayOfWeek = dayMap[dayToken];
  if (!dayOfWeek) return null;
  const slotSet = new Set<number>();
  for (const part of match[2].split(',')) {
    const rangeMatch = part.trim().match(/^(\d+)\s*[–-]\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let s = lo; s <= hi; s += 1) {
        if (s > 0) slotSet.add(s);
      }
      continue;
    }
    const single = Number(part.trim());
    if (Number.isInteger(single) && single > 0) slotSet.add(single);
  }
  const slots = Array.from(slotSet).sort((a, b) => a - b);
  return slots.length > 0 ? { dayOfWeek, slots } : null;
}

function deriveMatrixFromRecap(recap: TeachingScheduleRecapItem[]): TeachingScheduleRecapMatrixItem[] {
  const items: TeachingScheduleRecapMatrixItem[] = [];
  let seq = 1;
  for (const row of recap) {
    for (const kelas of row.classes) {
      for (const subject of kelas.subjects) {
        for (const label of subject.scheduleSlots ?? []) {
          const parsed = parseScheduleSlotLabel(label);
          if (!parsed) continue;
          items.push({
            id: seq++,
            teacherId: row.teacherId,
            teacherName: row.teacherName,
            teacherNip: row.teacherNip,
            teacherPosition: row.teacherPosition,
            teacherActive: row.teacherActive,
            dayOfWeek: parsed.dayOfWeek,
            mapel: subject.mapel,
            kelas: kelas.name,
            jamKe: label,
            slots: parsed.slots,
          });
        }
      }
    }
  }
  return items;
}

function buildRecapSearchText(row: TeachingScheduleRecapItem): string {
  const parts: string[] = [row.teacherName, row.teacherNip ?? '', row.teacherPosition];
  for (const kelas of row.classes) {
    parts.push(kelas.name);
    for (const subject of kelas.subjects) {
      parts.push(subject.mapel, abbreviateMapel(subject.mapel), ...subject.days, ...(subject.scheduleSlots ?? []));
    }
  }
  return parts.join(' ').toLowerCase();
}

function buildMatrixSearchText(item: TeachingScheduleRecapMatrixItem): string {
  return [
    item.teacherName,
    item.teacherNip ?? '',
    item.teacherPosition,
    item.mapel,
    item.kelas,
    WEEKDAY_LABELS[item.dayOfWeek] ?? '',
    item.jamKe,
  ]
    .join(' ')
    .toLowerCase();
}

function buildExtendedSlotRanges(
  attendanceRules: AttendanceRule[] | undefined,
  maxSlot: number,
): LessonSlotRange[] {
  const base = buildOperationalSlotRanges(attendanceRules);
  if (maxSlot <= base.length) return base;
  const rule = pickOperationalRule(attendanceRules);
  const match = String(rule?.checkInTime ?? '07:00').match(/(\d{1,2})[:.](\d{2})/);
  const startMin = match ? Number(match[1]) * 60 + Number(match[2]) : 7 * 60;
  const endMatch = String(rule?.checkOutStartTime ?? '13:00').match(/(\d{1,2})[:.](\d{2})/);
  const endMin = endMatch ? Number(endMatch[1]) * 60 + Number(endMatch[2]) : 13 * 60;
  const span = endMin - startMin;
  const duration =
    span > SCHEDULE_SLOT_COUNT * 20
      ? Math.max(25, Math.min(45, Math.floor(span / SCHEDULE_SLOT_COUNT / 5) * 5))
      : 45;
  const formatClock = (total: number) => {
    const clamped = ((Math.round(total) % 1440) + 1440) % 1440;
    return `${String(Math.floor(clamped / 60)).padStart(2, '0')}.${String(clamped % 60).padStart(2, '0')}`;
  };
  return Array.from({ length: maxSlot }, (_, idx) => {
    const slot = idx + 1;
    if (base[idx]) return base[idx];
    const s = startMin + idx * duration;
    return { slot, label: `Jam ke-${slot}`, range: `${formatClock(s)}–${formatClock(s + duration)}` };
  });
}

export default function TeachingScheduleRecapPage() {
  const { props } = usePage<TeachingScheduleRecapProps>();
  const {
    auth,
    recap = [],
    matrixSchedules: matrixSchedulesProp,
    attendanceRules = [],
    schoolSetting,
    activeAcademicYear,
  } = props;
  const canManageSchedules = auth.user?.role === 'admin' || Boolean(auth.user?.isWakaKurikulum);
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [recapSort, setRecapSort] = useState<SortState<'teacherName' | 'classes' | 'classCount' | 'totalHours'>>(null);

  const filteredRecap = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matched = !query ? recap : recap.filter((row) => buildRecapSearchText(row).includes(query));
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

  const matrixSchedules = useMemo(
    () => (matrixSchedulesProp !== undefined ? matrixSchedulesProp : deriveMatrixFromRecap(recap)),
    [matrixSchedulesProp, recap],
  );

  const scheduledDays = useMemo(
    () => Array.from(new Set(matrixSchedules.map((s) => s.dayOfWeek))),
    [matrixSchedules],
  );
  const days = useMemo(
    () => getOperationalDays(schoolSetting, scheduledDays),
    [schoolSetting, scheduledDays],
  );

  const maxSlot = useMemo(() => {
    let highest = SCHEDULE_SLOT_COUNT;
    for (const item of matrixSchedules) {
      for (const s of item.slots) {
        if (s > highest) highest = s;
      }
    }
    return highest;
  }, [matrixSchedules]);

  const slotRanges = useMemo(
    () => buildExtendedSlotRanges(attendanceRules, maxSlot),
    [attendanceRules, maxSlot],
  );

  const filteredMatrixSchedules = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return matrixSchedules;
    return matrixSchedules.filter((item) => buildMatrixSearchText(item).includes(query));
  }, [matrixSchedules, search]);

  const cellMap = useMemo(() => {
    const map = new Map<string, MatrixCellEntry[]>();
    const byCellAndTeacher = new Map<string, Map<string, MatrixCellEntry>>();

    for (const item of filteredMatrixSchedules) {
      for (const slot of item.slots) {
        const cellKey = `${item.dayOfWeek}:${slot}`;
        let groupMap = byCellAndTeacher.get(cellKey);
        if (!groupMap) {
          groupMap = new Map();
          byCellAndTeacher.set(cellKey, groupMap);
        }
        const entryKey = `${item.teacherId}::${item.mapel.toLowerCase()}`;
        let entry = groupMap.get(entryKey);
        if (!entry) {
          entry = {
            key: entryKey,
            teacherId: item.teacherId,
            teacherName: item.teacherName,
            teacherNip: item.teacherNip,
            teacherPosition: item.teacherPosition,
            teacherActive: item.teacherActive,
            mapel: item.mapel,
            classes: [],
          };
          groupMap.set(entryKey, entry);
        }
        if (item.kelas && !entry.classes.includes(item.kelas)) {
          entry.classes.push(item.kelas);
        }
      }
    }

    for (const [cellKey, groupMap] of byCellAndTeacher.entries()) {
      const entries = Array.from(groupMap.values()).map((entry) => ({
        ...entry,
        classes: [...entry.classes].sort(compareClassLabel),
      }));
      entries.sort((a, b) => {
        const nameCmp = a.teacherName.localeCompare(b.teacherName, 'id', { sensitivity: 'base' });
        if (nameCmp !== 0) return nameCmp;
        const mapelCmp = a.mapel.localeCompare(b.mapel, 'id', { sensitivity: 'base' });
        if (mapelCmp !== 0) return mapelCmp;
        return compareClassLabel(a.classes[0] ?? '', b.classes[0] ?? '');
      });
      map.set(cellKey, entries);
    }

    return map;
  }, [filteredMatrixSchedules]);

  const yearLabel = activeAcademicYear
    ? `Tahun Ajaran ${activeAcademicYear.name} (${activeAcademicYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
    : '';
  const printSubtitle = ['Matriks Jadwal Mengajar per Jam Pelajaran', yearLabel].filter(Boolean).join(' · ');
  const todayIso = getTodayIso();

  return (
    <>
      <Head title="Rekap Jadwal Mengajar" />

      <div className="report-page recap-matrix-print-page">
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
        </div>

        <div className="page-actions panel-table-actions page-header-actions no-print">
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
        </div>

        {/* Tampilan layar: desain awal per guru */}
        <section className="panel-table no-print">
          <div className="panel-table-head">
            <div
              className="panel-table-filters no-print"
              role="region"
              aria-label="Filter Rekap Jadwal Mengajar"
            >
              <PageSizeSelect
                id="recap-page-size"
                value={pageSize}
                onChange={setPageSize}
              />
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
                  <th scope="col" style={{ inlineSize: '2.75rem' }}>No</th>
                  <SortableTh label="Nama Guru" sortKey="teacherName" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} style={{ minInlineSize: '9.5rem', maxInlineSize: '12.5rem' }} />
                  <SortableTh label="Kelas yang Diajar" sortKey="classes" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} style={{ minInlineSize: '16rem' }} />
                  <SortableTh label="Kls" sortKey="classCount" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} className="col-num-center" style={{ inlineSize: '3.75rem', minInlineSize: '3.75rem' }} />
                  <SortableTh label="Total" sortKey="totalHours" sort={recapSort} onToggle={(k) => setRecapSort((s) => nextSort(s, k))} className="col-num-right" style={{ inlineSize: '5rem', minInlineSize: '5rem' }} />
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
                    <tr key={row.teacherId} className={idx >= pageSize ? 'print-only-row' : undefined}>
                      <td className="num">{idx + 1}</td>
                      <td className="cell-wrap">
                        <div className="recap-teacher-card" style={teacherToneStyle(row.teacherId)}>
                          <div className="recap-teacher-head">
                            <span className="recap-teacher-name">{row.teacherName}</span>
                            {!row.teacherActive && (
                              <span className="status-tag" data-tone="neutral">
                                Nonaktif
                              </span>
                            )}
                          </div>
                          <div className="cell-sub" title={row.teacherPosition}>
                            {abbreviateTeacherPosition(row.teacherPosition)}
                          </div>
                          <div className="cell-sub recap-pegid">PegID: {row.teacherNip || '-'}</div>
                        </div>
                      </td>
                      <td className="recap-classes-cell">
                        {row.classes.length === 0 ? (
                          <span className="recap-empty">Belum ada jadwal mengajar.</span>
                        ) : (
                          <div className="recap-class-list">
                            {row.classes.map((kelas) => (
                              <div
                                key={kelas.name}
                                className="recap-class-group"
                                style={teacherToneStyle(row.teacherId)}
                              >
                                <div className="recap-subject-list">
                                  {kelas.subjects.map((subject) => {
                                    const fullSlotInfo =
                                      subject.scheduleSlots && subject.scheduleSlots.length > 0
                                        ? subject.scheduleSlots.join(', ')
                                        : subject.days.join(', ');
                                    const compactSlotInfo = formatCompactSlotInfo(
                                      subject.scheduleSlots,
                                      subject.days,
                                    );
                                    return (
                                      <div key={subject.mapel} className="recap-subject-row">
                                        <div className="recap-class-head">
                                          <span className="recap-class-name">{kelas.name}</span>
                                          <span className="recap-subject-dot" aria-hidden="true">·</span>
                                          <span className="recap-subject-name" title={subject.mapel}>
                                            {abbreviateMapel(subject.mapel)}
                                          </span>
                                        </div>
                                        <span className="recap-subject-meta num" title={fullSlotInfo}>
                                          {compactSlotInfo ? `${compactSlotInfo} · ` : ''}
                                          {subject.hours} JP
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
                        <span className="recap-total-unit"> JP</span>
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
                      <span className="num">{filteredSummary.totalHours}</span> JP
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          <div className="panel-table-foot num">
            <span>
              {filteredRecap.length === 0
                ? '0 guru'
                : `Menampilkan 1–${Math.min(pageSize, filteredRecap.length)} dari ${filteredRecap.length} guru`}
            </span>
            <span>
              {filteredSummary.classCount} kelas · {filteredSummary.totalHours} jam pelajaran / minggu
            </span>
          </div>
        </section>

        {/* Tampilan cetak/PDF: matriks 1 lembar A4 Landscape berwarna */}
        <section className="recap-print-only" aria-hidden="true">
          <table className="report-table teaching-recap-matrix">
            <thead>
              <tr>
                <th scope="col" className="recap-matrix-corner">
                  Jam ke-
                </th>
                {days.map((day) => (
                  <th scope="col" key={day} className="recap-matrix-day-head">
                    {WEEKDAY_LABELS[day] ?? `Hari ${day}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slotRanges.map((slotRange) => (
                <tr key={slotRange.slot}>
                  <th scope="row" className="recap-matrix-slot">
                    <div className="recap-slot-label">{slotRange.label}</div>
                    <div className="recap-slot-time num">{slotRange.range}</div>
                  </th>
                  {days.map((day) => {
                    const entries = cellMap.get(`${day}:${slotRange.slot}`) ?? [];
                    return (
                      <td key={day} className="recap-matrix-cell">
                        {entries.length === 0 ? (
                          <span className="recap-empty">—</span>
                        ) : (
                          <div className="recap-matrix-cell-list">
                            {entries.map((entry) => (
                              <div
                                key={entry.key}
                                className="recap-matrix-entry"
                                style={teacherToneStyle(entry.teacherId)}
                              >
                                <div className="recap-matrix-compact-row">
                                  <span className="recap-compact-teacher">
                                    {shortenTeacherName(entry.teacherName)}
                                  </span>
                                  {' — '}
                                  <span className="recap-compact-mapel">
                                    {abbreviateMapel(entry.mapel)}
                                  </span>
                                  {' · '}
                                  <span className="recap-compact-class">
                                    {entry.classes.length > 0 ? entry.classes.join(', ') : '-'}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={todayIso} />
      </div>
    </>
  );
}
