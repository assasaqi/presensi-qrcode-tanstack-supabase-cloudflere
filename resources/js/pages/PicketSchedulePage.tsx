import { ClockCounterClockwise, PencilSimple, Plus, Printer, Trash } from '@phosphor-icons/react';
import { FormEvent, useMemo, useState } from 'react';
import { CarryOverModal } from '../components/CarryOverModal';
import { NativeDialog } from '../components/NativeDialog';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { RowActionMenu } from '../components/RowActionMenu';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { TimePickerInput } from '../components/TimePickerInput';
import { Head, useAppForm as useForm, useAppNavigation, usePage } from '../lib/navigation';
import { getTodayIso } from '../services/date';
import { teacherToneStyle } from '../services/scheduleColor';
import {
  getOperationalDays,
  pickOperationalRule,
  WEEKDAY_LABELS as DAY_LABELS,
} from '../services/operationalSlots';
import { AcademicYear, AttendanceRule, PicketScheduleRow, SharedPageProps } from '../types/attendance';

interface TeacherOption {
  id: number;
  name: string;
  nip: string | null;
  position: string;
  isActive: boolean;
}

interface PicketScheduleProps extends SharedPageProps {
  academicYears?: AcademicYear[];
  schedules: PicketScheduleRow[];
  teachers: TeacherOption[];
  kegiatanOptions: string[];
  attendanceRules?: AttendanceRule[];
}

interface PicketFormData {
  teacher_ids: number[];
  day_of_week: string;
  jam_masuk: string;
  jam_pulang: string;
  kegiatan: string[];
}

function parseKegiatanList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let parts: string[] = [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      parts = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [trimmed];
    } catch {
      parts = trimmed.split(',');
    }
  } else {
    parts = trimmed.split(',');
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

interface ConfirmActionState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

function formatHourRange(start: string | null | undefined, end: string | null | undefined): string {
  const s = start?.trim().slice(0, 5) ?? '';
  const e = end?.trim().slice(0, 5) ?? '';
  if (s && e) return `${s} – ${e}`;
  return s || e || '-';
}

export default function PicketSchedulePage() {
  const { props } = usePage<PicketScheduleProps>();
  const { mutate } = useAppNavigation();
  const {
    auth,
    schedules,
    teachers,
    kegiatanOptions,
    attendanceRules = [],
    schoolSetting,
    activeAcademicYear,
    academicYears = [],
  } = props;
  const canManage = auth.user?.role === 'admin' || Boolean(auth.user?.isWakaKurikulum);

  const dayOrder = useMemo(
    () => getOperationalDays(schoolSetting, schedules.map((row) => row.dayOfWeek)),
    [schoolSetting, schedules],
  );

  const [search, setSearch] = useState('');
  const [picketSort, setPicketSort] = useState<SortState<'day' | 'jam' | 'teacherName' | 'kegiatan'>>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [carryOverOpen, setCarryOverOpen] = useState(false);
  const [editingDay, setEditingDay] = useState<number | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmActionState | null>(null);

  const form = useForm<PicketFormData>({
    teacher_ids: [],
    day_of_week: String(dayOrder[0] ?? 1),
    jam_masuk: '',
    jam_pulang: '',
    kegiatan: [],
  });

  const defaultDayRule = (day: number) => {
    const rule = pickOperationalRule(attendanceRules, day, 'teacher');
    return {
      jamMasuk: rule?.checkInTime?.slice(0, 5) ?? '',
      jamPulang: rule?.checkOutStartTime?.slice(0, 5) ?? '',
    };
  };

  const dayGroups = useMemo(() => {
    const query = search.trim().toLowerCase();

    const groups = dayOrder
      .map((day) => {
        const ruleTimes = defaultDayRule(day);
        const defaultRange = formatHourRange(ruleTimes.jamMasuk, ruleTimes.jamPulang);
        const dayMatches = schedules.filter((row) => row.dayOfWeek === day);
        const filteredRows = !query
          ? dayMatches
          : dayMatches.filter((row) => {
              const haystack = [
                row.teacherName,
                row.teacherNip ?? '',
                row.kegiatan ?? '',
                DAY_LABELS[row.dayOfWeek] ?? '',
              ]
                .join(' ')
                .toLowerCase();
              return haystack.includes(query);
            });
        const dayNameMatched = query !== '' && (DAY_LABELS[day] ?? '').toLowerCase().includes(query);
        const rowsForDay =
          filteredRows.length > 0
            ? filteredRows
            : dayNameMatched && dayMatches.length > 0
              ? dayMatches
              : [];

        const jamList: string[] = [];
        const taskList: string[] = [];
        const seenTasks = new Set<string>();
        let hasCustomJam = false;
        for (const row of rowsForDay) {
          const custom = Boolean(row.jamMasuk || row.jamPulang);
          if (custom) hasCustomJam = true;
          const range = custom ? formatHourRange(row.jamMasuk, row.jamPulang) : defaultRange;
          if (range && !jamList.includes(range)) jamList.push(range);
          for (const task of parseKegiatanList(row.kegiatan)) {
            const key = task.toLowerCase();
            if (!seenTasks.has(key)) {
              seenTasks.add(key);
              taskList.push(task);
            }
          }
        }
        const jamDisplay = jamList.length > 0 ? jamList : [defaultRange];

        return {
          day,
          dayLabel: DAY_LABELS[day] ?? '-',
          defaultRange,
          hasCustomJam,
          jamDisplay,
          taskList,
          rows: rowsForDay,
          dayNameMatched,
        };
      })
      .filter((group) => !query || group.rows.length > 0 || group.dayNameMatched);

    if (!picketSort) return groups;
    return sortRows(groups, picketSort, (group, key) => {
      switch (key) {
        case 'day':
          return group.day;
        case 'jam':
          return group.jamDisplay[0] ?? '';
        case 'teacherName':
          return group.rows.map((r) => r.teacherName).join(', ');
        case 'kegiatan':
          return group.taskList.join(', ');
      }
    });
  }, [dayOrder, schedules, search, picketSort, attendanceRules]);

  const totalVisibleAssignments = useMemo(
    () => dayGroups.reduce((sum, group) => sum + group.rows.length, 0),
    [dayGroups],
  );

  const openCreate = (day: number) => {
    const defaults = defaultDayRule(day);
    setEditingDay(null);
    form.clearErrors();
    form.setData({
      teacher_ids: [],
      day_of_week: String(day),
      jam_masuk: defaults.jamMasuk,
      jam_pulang: defaults.jamPulang,
      kegiatan: [],
    });
    setModalOpen(true);
  };

  const openEditDay = (day: number, rows: PicketScheduleRow[]) => {
    const defaults = defaultDayRule(day);
    const firstWithTime = rows.find((r) => r.jamMasuk || r.jamPulang);
    const uniqueTeacherIds = Array.from(new Set(rows.map((r) => r.teacherId)));
    const seenTasks = new Set<string>();
    const combinedTasks: string[] = [];
    for (const r of rows) {
      for (const task of parseKegiatanList(r.kegiatan)) {
        const key = task.toLowerCase();
        if (!seenTasks.has(key)) {
          seenTasks.add(key);
          combinedTasks.push(task);
        }
      }
    }
    setEditingDay(day);
    form.clearErrors();
    form.setData({
      teacher_ids: uniqueTeacherIds,
      day_of_week: String(day),
      jam_masuk: firstWithTime?.jamMasuk ?? defaults.jamMasuk,
      jam_pulang: firstWithTime?.jamPulang ?? defaults.jamPulang,
      kegiatan: combinedTasks,
    });
    setModalOpen(true);
  };

  const toggleTeacher = (teacherId: number) => {
    const exists = form.data.teacher_ids.includes(teacherId);
    const next = exists
      ? form.data.teacher_ids.filter((id) => id !== teacherId)
      : [...form.data.teacher_ids, teacherId];
    form.setData('teacher_ids', next);
    if (next.length > 0) form.clearErrors('teacher_ids');
  };

  const toggleKegiatan = (option: string) => {
    const exists = form.data.kegiatan.includes(option);
    const next = exists
      ? form.data.kegiatan.filter((item) => item !== option)
      : [...form.data.kegiatan, option];
    form.setData('kegiatan', next);
  };

  const submitPicket = (event: FormEvent) => {
    event.preventDefault();
    if (form.data.teacher_ids.length === 0) {
      form.setError('teacher_ids', 'Pilih minimal satu guru piket.');
      return;
    }
    const onSuccess = () => setModalOpen(false);
    if (editingDay !== null) {
      form.put(`/picket-schedules/day/${editingDay}`, { onSuccess });
      return;
    }
    form.post('/picket-schedules', { onSuccess });
  };

  const todayIso = getTodayIso();
  const yearLabel = activeAcademicYear
    ? `Tahun Ajaran ${activeAcademicYear.name} (${activeAcademicYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
    : '';
  const printSubtitle = ['Jadwal Piket Mingguan', yearLabel].filter(Boolean).join(' · ');
  const activeTeacherCount = teachers.filter((teacher) => teacher.isActive).length;
  const emptyLabel = search.trim() ? 'Tidak ada guru piket yang cocok.' : 'Belum ada guru piket.';

  const firstEmptyDay = useMemo(
    () => dayOrder.find((day) => !schedules.some((row) => row.dayOfWeek === day)) ?? dayOrder[0] ?? 1,
    [dayOrder, schedules],
  );
  const modalDayLabel = DAY_LABELS[Number(form.data.day_of_week)] ?? '';

  const requestDeleteDay = (day: number, dayLabel: string, count: number) => {
    setConfirmState({
      title: `Hapus Jadwal Piket ${dayLabel}`,
      message: `Hapus semua jadwal piket hari ${dayLabel} (${count} guru)?`,
      confirmLabel: 'Hapus',
      danger: true,
      onConfirm: () => void mutate('DELETE', `/picket-schedules/day/${day}`),
    });
  };

  return (
    <>
      <Head title="Jadwal Piket" />

      <div className="report-page">
        <PrintReportHeader
          schoolSetting={schoolSetting}
          title="Jadwal Piket Guru"
          subtitle={printSubtitle}
        />

        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Jadwal Piket</h1>
            <p className="page-subtitle">
              {canManage
                ? 'Atur penugasan piket harian guru beserta jam tugas dan kegiatannya.'
                : 'Daftar jadwal piket harian guru dan pembagian tugasnya.'}
            </p>
          </div>
        </div>

        <div className="page-actions panel-table-actions page-header-actions no-print">
          <button type="button" className="btn btn-tonal btn-sm" onClick={() => window.print()}>
            <Printer size={16} className="icon-indigo" aria-hidden="true" />
            <span>Cetak</span>
          </button>
          {canManage && (
            <>
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                onClick={() => setCarryOverOpen(true)}
              >
                <ClockCounterClockwise size={16} className="icon-indigo" aria-hidden="true" />
                <span>Tarik Data</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => openCreate(firstEmptyDay)}
                disabled={teachers.length === 0}
              >
                <Plus size={16} aria-hidden="true" />
                <span>Tambah</span>
              </button>
            </>
          )}
        </div>

        <section className="panel-table picket-panel" aria-label="Jadwal piket guru mingguan">
          <div className="panel-table-head">
            <h2 className="panel-table-title">Jadwal Piket Mingguan</h2>

            <div className="panel-table-filters no-print" role="region" aria-label="Filter Jadwal Piket">
              <search className="field filter-search">
                <label htmlFor="picket-search" className="visually-hidden">
                  Cari guru piket
                </label>
                <input
                  id="picket-search"
                  type="search"
                  className="control-input"
                  placeholder="Cari guru piket..."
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
            aria-label="Tabel jadwal piket guru"
          >
            <table className="report-table picket-data-table">
              <thead>
                <tr>
                  <th scope="col" style={{ inlineSize: '3.25rem', textAlign: 'center' }}>
                    No
                  </th>
                  <SortableTh label="Hari" sortKey="day" sort={picketSort} onToggle={(k) => setPicketSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                  <SortableTh label="Jam" sortKey="jam" sort={picketSort} onToggle={(k) => setPicketSort((s) => nextSort(s, k))} style={{ minInlineSize: '8rem' }} />
                  <SortableTh label="Nama Guru" sortKey="teacherName" sort={picketSort} onToggle={(k) => setPicketSort((s) => nextSort(s, k))} className="col-nama-guru" style={{ minInlineSize: '15rem' }} />
                  <SortableTh label="Kegiatan" sortKey="kegiatan" sort={picketSort} onToggle={(k) => setPicketSort((s) => nextSort(s, k))} className="col-kegiatan" style={{ minInlineSize: '12rem' }} />
                  {canManage && (
                    <th
                      scope="col"
                      className="col-aksi no-print"
                      style={{ minInlineSize: '5.5rem', textAlign: 'right' }}
                    >
                      Aksi
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {dayGroups.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} style={{ textAlign: 'center', padding: '1.5rem' }}>
                      {emptyLabel}
                    </td>
                  </tr>
                ) : (
                  dayGroups.map((group, groupIdx) => {
                    if (group.rows.length === 0) {
                      return (
                        <tr key={`day-${group.day}`} className="picket-empty-day-row">
                          <td className="num" style={{ textAlign: 'center' }}>
                            {groupIdx + 1}
                          </td>
                          <td>
                            <span className="picket-day-label">{group.dayLabel}</span>
                          </td>
                          <td className="num picket-time-cell">
                            <span className="cell-sub">{group.defaultRange}</span>
                          </td>
                          <td className="col-nama-guru">
                            <span className="cell-sub">Belum ada petugas piket</span>
                          </td>
                          <td className="col-kegiatan">
                            <span className="cell-sub">-</span>
                          </td>
                          {canManage && (
                            <td className="col-aksi no-print" style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="row-actions-trigger"
                                onClick={() => openCreate(group.day)}
                                disabled={teachers.length === 0}
                                aria-label={`Tambah jadwal piket hari ${group.dayLabel}`}
                                title={`Tambah jadwal piket hari ${group.dayLabel}`}
                              >
                                <Plus size={16} weight="bold" aria-hidden="true" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    }

                    return (
                      <tr key={`day-${group.day}`}>
                        <td className="num" style={{ textAlign: 'center' }}>
                          {groupIdx + 1}
                        </td>
                        <td>
                          <span className="picket-day-label">{group.dayLabel}</span>
                        </td>
                        <td className="num picket-time-cell">
                          <div className="picket-jam-list">
                            {group.jamDisplay.map((jamText) => (
                              <span key={jamText} className={group.hasCustomJam ? undefined : 'cell-sub'}>
                                {jamText}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="col-nama-guru">
                          <div className="picket-teachers-list">
                            {group.rows.map((row) => (
                              <div
                                key={row.id}
                                className="picket-teacher-cell"
                                style={teacherToneStyle(row.teacherId)}
                              >
                                <span
                                  className="col-equal-text"
                                  style={{ fontWeight: 600 }}
                                  title={row.teacherName}
                                >
                                  {row.teacherName}
                                </span>
                                {row.teacherActive === false && (
                                  <span className="status-tag" data-tone="neutral">
                                    Nonaktif
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="col-kegiatan">
                          {group.taskList.length === 0 ? (
                            <span className="cell-sub">-</span>
                          ) : (
                            <div className="picket-kegiatan-tags">
                              {group.taskList.map((task) => (
                                <span key={task} className="picket-kegiatan-text">
                                  {task}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        {canManage && (
                          <td className="col-aksi no-print" style={{ textAlign: 'right' }}>
                            <RowActionMenu
                              ariaLabel={`Aksi jadwal piket hari ${group.dayLabel}`}
                              actions={[
                                {
                                  key: 'edit',
                                  label: 'Edit',
                                  iconOnly: true,
                                  icon: <PencilSimple size={14} aria-hidden="true" />,
                                  onClick: () => openEditDay(group.day, group.rows),
                                },
                                {
                                  key: 'delete',
                                  label: 'Hapus',
                                  iconOnly: true,
                                  tone: 'danger',
                                  icon: <Trash size={14} aria-hidden="true" />,
                                  onClick: () => requestDeleteDay(group.day, group.dayLabel, group.rows.length),
                                },
                              ]}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-table-foot num">
            <span>
              {totalVisibleAssignments} dari {schedules.length} penugasan piket · {dayGroups.length} hari
            </span>
            <span>{activeTeacherCount} guru aktif</span>
          </div>
        </section>

        <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={todayIso} />
      </div>

      <NativeDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingDay !== null
            ? `Edit Jadwal Piket${modalDayLabel ? ` — ${modalDayLabel}` : ''}`
            : `Tambah Jadwal Piket${modalDayLabel ? ` — ${modalDayLabel}` : ''}`
        }
      >
        <form onSubmit={submitPicket}>
          <div className="form-stack">
            <div className="field">
              <div className="picket-kegiatan-head">
                <label id="picket-teachers-label">Guru Piket</label>
                <span className="cell-sub num">
                  {form.data.teacher_ids.length > 0
                    ? `${form.data.teacher_ids.length} dipilih`
                    : 'Bisa pilih lebih dari satu'}
                </span>
              </div>
              <div
                className="picket-kegiatan-grid picket-teacher-checkbox-grid"
                role="group"
                aria-labelledby="picket-teachers-label"
              >
                {teachers.map((teacher) => {
                  const checked = form.data.teacher_ids.includes(teacher.id);
                  return (
                    <label
                      key={teacher.id}
                      className={`picket-kegiatan-pill${checked ? ' is-checked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTeacher(teacher.id)}
                      />
                      <span>
                        {teacher.name}
                        {teacher.isActive ? '' : ' (Nonaktif)'}
                      </span>
                    </label>
                  );
                })}
              </div>
              {(form.errors.teacher_ids || (form.errors as Record<string, string | undefined>).teacher_id) && (
                <span className="error-msg">
                  {form.errors.teacher_ids || (form.errors as Record<string, string | undefined>).teacher_id}
                </span>
              )}
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="picket-jam-masuk">Jam Masuk</label>
                <TimePickerInput
                  id="picket-jam-masuk"
                  value={form.data.jam_masuk}
                  onChange={(nextValue) => form.setData('jam_masuk', nextValue)}
                />
                {form.errors.jam_masuk && (
                  <span className="error-msg">{form.errors.jam_masuk}</span>
                )}
              </div>

              <div className="field">
                <label htmlFor="picket-jam-pulang">Jam Pulang</label>
                <TimePickerInput
                  id="picket-jam-pulang"
                  value={form.data.jam_pulang}
                  onChange={(nextValue) => form.setData('jam_pulang', nextValue)}
                />
                {form.errors.jam_pulang && (
                  <span className="error-msg">{form.errors.jam_pulang}</span>
                )}
              </div>
            </div>

            <div className="field">
              <div className="picket-kegiatan-head">
                <label id="picket-kegiatan-label">Kegiatan / Tugas Piket</label>
                <span className="cell-sub num">
                  {form.data.kegiatan.length > 0
                    ? `${form.data.kegiatan.length} dipilih`
                    : 'Bisa pilih lebih dari satu'}
                </span>
              </div>
              <div
                className="picket-kegiatan-grid"
                role="group"
                aria-labelledby="picket-kegiatan-label"
              >
                {kegiatanOptions.map((option) => {
                  const checked = form.data.kegiatan.includes(option);
                  return (
                    <label
                      key={option}
                      className={`picket-kegiatan-pill${checked ? ' is-checked' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleKegiatan(option)}
                      />
                      <span>{option}</span>
                    </label>
                  );
                })}
              </div>
              {form.errors.kegiatan && (
                <span className="error-msg">{form.errors.kegiatan}</span>
              )}
            </div>
          </div>

          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={form.processing}>
              <span>{form.processing ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <CarryOverModal
        open={carryOverOpen}
        onClose={() => setCarryOverOpen(false)}
        scope="picket_schedules"
        academicYears={academicYears}
        activeAcademicYear={activeAcademicYear}
      />

      <NativeDialog
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        title={confirmState?.title ?? 'Konfirmasi'}
      >
        <p style={{ margin: 0 }}>{confirmState?.message}</p>
        <div className="dialog-footer dialog-footer-inline">
          <button type="button" className="btn" onClick={() => setConfirmState(null)}>
            Batal
          </button>
          <button
            type="button"
            className={confirmState?.danger ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={() => {
              const fn = confirmState?.onConfirm;
              setConfirmState(null);
              fn?.();
            }}
          >
            <span>{confirmState?.confirmLabel ?? 'Lanjutkan'}</span>
          </button>
        </div>
      </NativeDialog>
    </>
  );
}
