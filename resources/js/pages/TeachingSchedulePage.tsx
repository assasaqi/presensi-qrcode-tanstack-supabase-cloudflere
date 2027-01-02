import {
  ChartBar,
  ClockCounterClockwise,
  Plus,
  Sparkle,
  Trash,
  Warning,
} from '@phosphor-icons/react';
import { FormEvent, useMemo, useState } from 'react';
import { CarryOverModal } from '../components/CarryOverModal';
import { NativeDialog } from '../components/NativeDialog';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { Head, Link, useAppForm as useForm, useAppNavigation, usePage } from '../lib/navigation';
import { getTodayIso } from '../services/date';
import {
  buildOperationalSlotRanges,
  getOperationalDays,
  SCHEDULE_SLOT_COUNT,
  WEEKDAY_LABELS as DAY_LABELS,
} from '../services/operationalSlots';
import { teacherToneStyle } from '../services/scheduleColor';
import { abbreviateMapel } from '../services/teacherMapel';
import { AcademicYear, AttendanceRule, SharedPageProps, Subject } from '../types/attendance';

interface ScheduleRow {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherNip: string | null;
  teacherActive: boolean | null;
  dayOfWeek: number;
  mapel: string;
  kelas: string;
  jamKe: string;
  keterangan: string;
}

interface TeacherOption {
  id: number;
  name: string;
  nip: string | null;
  isActive: boolean;
}

interface TeachingScheduleProps extends SharedPageProps {
  academicYears?: AcademicYear[];
  schedules: ScheduleRow[];
  teachers: TeacherOption[];
  classes: string[];
  attendanceRules?: AttendanceRule[];
  subjects?: Subject[];
}

interface ScheduleFormData {
  teacher_id: string;
  day_of_week: string;
  mapel: string;
  kelas: string;
  jam_ke: string[];
  keterangan: string;
}

interface ConfirmActionState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

interface ConflictInfo {
  key: string;
  message: string;
}

const MAPEL_GROUPS: ReadonlyArray<{ label: string; options: readonly string[] }> = [
  {
    label: 'Mapel PAI & Bahasa Arab',
    options: [
      "Al-Qur'an Hadis",
      'Akidah Akhlak',
      'Fikih',
      'Sejarah Kebudayaan Islam (SKI)',
      'Bahasa Arab',
    ],
  },
  {
    label: 'Mapel Umum & Pilihan',
    options: [
      'Pendidikan Pancasila',
      'Bahasa Indonesia',
      'Matematika',
      'Ilmu Pengetahuan Alam (IPA)',
      'Ilmu Pengetahuan Sosial (IPS)',
      'Bahasa Inggris',
      'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
      'Informatika',
      'Seni Budaya',
      'Prakarya',
      'Koding dan Kecerdasan Artifisial',
      'Muatan Lokal',
      'Bimbingan dan Konseling (BK)',
    ],
  },
];

const formatCurriculumLabel = (name: string): string =>
  name.replace(/\s*\([A-Za-z0-9]{2,8}\)\s*$/g, '').trim() || name;

const JAM_KE_OPTIONS = Array.from({ length: SCHEDULE_SLOT_COUNT }, (_, idx) => `Jam ke-${idx + 1}`);
const JAM_KE_SET = new Set(JAM_KE_OPTIONS);

function parseSlots(raw: string): number[] {
  const slots = new Set<number>();
  for (const match of raw.matchAll(/Jam\s*ke-?\s*(\d+)/gi)) {
    const slot = Number(match[1]);
    if (slot >= 1 && slot <= SCHEDULE_SLOT_COUNT) slots.add(slot);
  }
  return Array.from(slots).sort((a, b) => a - b);
}

function formatSlots(slots: number[]): string {
  return slots.map((slot) => `Jam ke-${slot}`).join(', ');
}

function normalizeClass(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

const ROMAN_GRADE_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
};

function parseClassGradeRank(name: string): number {
  const match = name
    .trim()
    .toUpperCase()
    .match(/^(?:KELAS\s*)?(XII|XI|X|IX|VIII|VII|VI|IV|V|III|II|I|\d+)(?:\b|[-.\s/]|$)/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const token = match[1];
  return /^\d+$/.test(token) ? Number.parseInt(token, 10) : (ROMAN_GRADE_MAP[token] ?? Number.MAX_SAFE_INTEGER);
}

function buildClassOptions(classes: string[], schedules: ScheduleRow[]): string[] {
  const set = new Set<string>(classes.map((name) => name.trim()).filter(Boolean));
  for (const row of schedules) {
    if (row.kelas.trim()) set.add(row.kelas.trim());
  }
  return Array.from(set).sort((a, b) => {
    const rankDiff = parseClassGradeRank(a) - parseClassGradeRank(b);
    return rankDiff !== 0 ? rankDiff : a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });
  });
}

export default function TeachingSchedulePage() {
  const { props } = usePage<TeachingScheduleProps>();
  const { mutate } = useAppNavigation();
  const {
    schedules,
    teachers,
    classes,
    attendanceRules,
    subjects = [],
    schoolSetting,
    activeAcademicYear,
    academicYears = [],
  } = props;

  const dayOrder = useMemo(
    () => getOperationalDays(schoolSetting, schedules.map((row) => row.dayOfWeek)),
    [schoolSetting, schedules],
  );
  const slotItems = useMemo(
    () => buildOperationalSlotRanges(attendanceRules),
    [attendanceRules],
  );

  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<string>(
    () => buildClassOptions(classes, schedules)[0] ?? '',
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [carryOverOpen, setCarryOverOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generateMode, setGenerateMode] = useState<'replace' | 'fill'>('replace');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearTarget, setClearTarget] = useState<'all' | 'class'>('all');
  const [clearing, setClearing] = useState(false);
  const curriculumOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of subjects) {
      map.set(s.curriculum, (map.get(s.curriculum) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [subjects]);
  const activeCurriculumSetting = schoolSetting?.activeCurriculum?.trim() || '';
  const preferredCurriculumName = activeCurriculumSetting || 'Kurikulum Berbasis Cinta (KBC)';
  const [generateCurriculum, setGenerateCurriculum] = useState<string>(() => {
    const preferred = curriculumOptions.find((c) => c.name === preferredCurriculumName);
    return preferred?.name ?? curriculumOptions[0]?.name ?? '';
  });
  const activeCurriculumName =
    curriculumOptions.find((c) => c.name === preferredCurriculumName)?.name ??
    curriculumOptions[0]?.name ??
    '';
  const effectiveGenerateCurriculum = curriculumOptions.some((c) => c.name === generateCurriculum)
    ? generateCurriculum
    : activeCurriculumName;
  const activeCurriculumSubjects = useMemo(
    () =>
      activeCurriculumName
        ? subjects.filter((s) => s.curriculum === activeCurriculumName)
        : [],
    [subjects, activeCurriculumName],
  );
  const selectedCurriculumSubjects = useMemo(
    () =>
      effectiveGenerateCurriculum
        ? subjects.filter((s) => s.curriculum === effectiveGenerateCurriculum)
        : [],
    [subjects, effectiveGenerateCurriculum],
  );
  const dynamicMapelGroups = useMemo(() => {
    if (subjects.length === 0) return MAPEL_GROUPS;
    const targetList = activeCurriculumSubjects.length > 0 ? activeCurriculumSubjects : subjects;
    const groups = new Map<string, string[]>();
    const seen = new Set<string>();
    for (const s of targetList) {
      const name = s.name.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const groupName = s.groupName.trim() || 'Umum';
      const arr = groups.get(groupName) ?? [];
      arr.push(name);
      groups.set(groupName, arr);
    }
    return Array.from(groups.entries()).map(([label, options]) => ({ label, options }));
  }, [subjects, activeCurriculumSubjects]);
  const dynamicMapelSet = useMemo(
    () => new Set(dynamicMapelGroups.flatMap((g) => g.options)),
    [dynamicMapelGroups],
  );
  const [generating, setGenerating] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<ScheduleRow | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmActionState | null>(null);

  const selectedCurriculumJjmTotal = useMemo(
    () => selectedCurriculumSubjects.reduce((sum, s) => sum + (Number(s.jjm) || 0), 0),
    [selectedCurriculumSubjects],
  );

  const defaultTeacherId = useMemo(() => {
    const active = teachers.find((teacher) => teacher.isActive) ?? teachers[0];
    return active ? String(active.id) : '';
  }, [teachers]);

  const form = useForm<ScheduleFormData>({
    teacher_id: defaultTeacherId,
    day_of_week: '1',
    mapel: '',
    kelas: '',
    jam_ke: [],
    keterangan: '',
  });

  const errorsRecord = form.errors as Record<string, string | undefined>;
  const jamKeError = form.errors.jam_ke ?? errorsRecord['jam_ke.0'];
  const serverConflict = errorsRecord.bentrok ?? '';

  const updateField = <K extends keyof ScheduleFormData>(key: K, value: ScheduleFormData[K]) => {
    form.clearErrors();
    form.setData({ ...form.data, [key]: value } as ScheduleFormData);
  };

  const toggleJamKe = (value: string) => {
    const current = form.data.jam_ke;
    updateField(
      'jam_ke',
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  };

  const classOptions = useMemo(() => buildClassOptions(classes, schedules), [classes, schedules]);
  const activeClass = classOptions.includes(classFilter)
    ? classFilter
    : (classOptions[0] ?? '');

  const searchedSchedules = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return schedules;

    return schedules.filter((row) => {
      const haystack = [
        row.teacherName,
        row.teacherNip ?? '',
        row.mapel,
        row.kelas,
        row.jamKe,
        DAY_LABELS[row.dayOfWeek] ?? '',
        row.keterangan,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [schedules, search]);

  const weeklySchedules = useMemo(() => {
    const targetClass = normalizeClass(activeClass);
    if (!targetClass) return searchedSchedules;
    return searchedSchedules.filter((row) => normalizeClass(row.kelas) === targetClass);
  }, [searchedSchedules, activeClass]);

  // Deteksi bentrok pada data yang sudah tersimpan (mis. data lama) agar bisa ditandai.
  const conflictIds = useMemo(() => {
    const ids = new Set<number>();
    for (let i = 0; i < schedules.length; i += 1) {
      for (let j = i + 1; j < schedules.length; j += 1) {
        const a = schedules[i];
        const b = schedules[j];
        if (a.dayOfWeek !== b.dayOfWeek) continue;

        const slotsA = parseSlots(a.jamKe);
        const slotsB = parseSlots(b.jamKe);
        if (!slotsA.some((slot) => slotsB.includes(slot))) continue;

        const sameTeacher = a.teacherId === b.teacherId;
        const sameClass =
          normalizeClass(a.kelas) !== '' &&
          normalizeClass(a.kelas) === normalizeClass(b.kelas);

        if (sameTeacher || sameClass) {
          ids.add(a.id);
          ids.add(b.id);
        }
      }
    }
    return ids;
  }, [schedules]);

  // Deteksi bentrok langsung saat mengisi form (guru dan kelas pada hari & jam yang sama).
  const liveConflicts = useMemo<ConflictInfo[]>(() => {
    if (!modalOpen) return [];

    const candidateSlots = parseSlots(form.data.jam_ke.join(', '));
    if (candidateSlots.length === 0) return [];

    const day = Number(form.data.day_of_week);
    const teacherId = Number(form.data.teacher_id);
    const kelas = normalizeClass(form.data.kelas);
    const displayClass = form.data.kelas.trim();
    const dayLabel = DAY_LABELS[day] ?? '-';
    const teacherName = teachers.find((teacher) => teacher.id === teacherId)?.name ?? 'Guru';
    const conflicts: ConflictInfo[] = [];

    for (const row of schedules) {
      if (editingSchedule && row.id === editingSchedule.id) continue;
      if (row.dayOfWeek !== day) continue;

      const rowSlots = parseSlots(row.jamKe);
      const overlap = candidateSlots.filter((slot) => rowSlots.includes(slot));
      if (overlap.length === 0) continue;

      const overlapLabel = formatSlots(overlap);

      if (teacherId > 0 && row.teacherId === teacherId) {
        conflicts.push({
          key: `guru-${row.id}`,
          message: `Bentrok Guru: ${teacherName} sudah mengajar ${row.mapel} di kelas ${row.kelas || '-'} pada ${dayLabel} (${overlapLabel}).`,
        });
      }

      if (kelas !== '' && normalizeClass(row.kelas) === kelas) {
        conflicts.push({
          key: `kelas-${row.id}`,
          message: `Bentrok Kelas: Kelas ${displayClass} sudah terisi ${row.mapel} oleh ${row.teacherName} pada ${dayLabel} (${overlapLabel}).`,
        });
      }
    }

    return conflicts;
  }, [
    modalOpen,
    form.data.teacher_id,
    form.data.day_of_week,
    form.data.kelas,
    form.data.jam_ke,
    schedules,
    teachers,
    editingSchedule,
  ]);

  const conflictMessages = useMemo(() => {
    if (liveConflicts.length > 0) return liveConflicts.map((conflict) => conflict.message);
    if (!serverConflict) return [];
    return serverConflict.split('\n').map((line) => line.trim()).filter(Boolean);
  }, [liveConflicts, serverConflict]);

  const legacyJamKe = useMemo(
    () => form.data.jam_ke.filter((item) => !JAM_KE_SET.has(item)),
    [form.data.jam_ke],
  );

  const openCreate = (day: number = dayOrder[0] ?? 1, slot?: number) => {
    setEditingSchedule(null);
    form.clearErrors();
    form.setData({
      teacher_id: defaultTeacherId,
      day_of_week: String(day),
      mapel: '',
      kelas: activeClass,
      jam_ke: slot ? [`Jam ke-${slot}`] : [],
      keterangan: '',
    });
    setModalOpen(true);
  };

  const openEdit = (row: ScheduleRow) => {
    setEditingSchedule(row);
    form.clearErrors();
    form.setData({
      teacher_id: String(row.teacherId),
      day_of_week: String(row.dayOfWeek),
      mapel: row.mapel,
      kelas: row.kelas,
      jam_ke: row.jamKe
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
      keterangan: row.keterangan,
    });
    setModalOpen(true);
  };

  const submitSchedule = (e: FormEvent) => {
    e.preventDefault();

    if (form.data.jam_ke.length === 0) {
      form.setError('jam_ke', 'Pilih minimal 1 jam pelajaran.');
      return;
    }

    if (liveConflicts.length > 0) return;

    const savedClass = form.data.kelas;
    const onSuccess = () => {
      setModalOpen(false);
      if (savedClass) setClassFilter(savedClass);
    };

    if (editingSchedule) {
      form.put(`/teaching-schedules/${editingSchedule.id}`, {
        preserveScroll: true,
        onSuccess,
      });
      return;
    }

    form.post('/teaching-schedules', {
      preserveScroll: true,
      onSuccess,
    });
  };

  const todayIso = getTodayIso();
  const printSubtitle = [
    'Jadwal Mingguan',
    activeClass ? `Kelas ${activeClass}` : '',
    activeAcademicYear
      ? `Tahun Ajaran ${activeAcademicYear.name} (${activeAcademicYear.semester === 'genap' ? 'Genap' : 'Ganjil'})`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const weeklyConflictCount = weeklySchedules.filter((row) => conflictIds.has(row.id)).length;

  return (
    <>
      <Head title="Jadwal Mengajar" />

      <div className="report-page">
        <PrintReportHeader
          schoolSetting={schoolSetting}
          title="Jadwal Mengajar"
          subtitle={printSubtitle}
        />

        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Jadwal Mengajar</h1>
            <p className="page-subtitle">
              Atur jadwal mengajar mingguan guru per hari, mata pelajaran, dan jam pelajaran.
            </p>
          </div>
        </div>

        <div className="page-actions panel-table-actions schedule-page-actions no-print">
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
            className="btn btn-tonal btn-sm"
            onClick={() => setGenerateOpen(true)}
            disabled={teachers.length === 0 || classes.length === 0}
          >
            <Sparkle size={16} className="icon-teal" aria-hidden="true" />
            <span>Buat Otomatis</span>
          </button>
          <button
            type="button"
            className="btn btn-tonal btn-sm"
            onClick={() => {
              setClearTarget('all');
              setClearOpen(true);
            }}
            disabled={schedules.length === 0}
          >
            <Trash size={16} className="icon-red" aria-hidden="true" />
            <span>Kosongkan Jadwal</span>
          </button>
          <Link href="/teaching-schedules/recap" className="btn btn-tonal btn-sm">
            <ChartBar size={16} className="icon-pink" aria-hidden="true" />
            <span>Rekap Jam</span>
          </Link>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openCreate()} aria-label="Tambah Jadwal Mengajar" title="Tambah Jadwal Mengajar">
            <Plus size={16} aria-hidden="true" />
            <span>Tambah</span>
          </button>
        </div>

        <section className="panel-table schedule-panel">
            <div className="panel-table-head no-print">
              <div className="panel-table-filters no-print" role="region" aria-label="Filter Jadwal Mengajar">
                {classOptions.length > 0 && (
                  <div className="field filter-select-class">
                    <label htmlFor="schedule-class" className="visually-hidden">
                      Kelas
                    </label>
                    <select
                      id="schedule-class"
                      className="control-input"
                      value={activeClass}
                      onChange={(e) => setClassFilter(e.target.value)}
                    >
                      {classOptions.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <search className="field filter-search">
                  <label htmlFor="schedule-search" className="visually-hidden">
                    Cari jadwal
                  </label>
                  <input
                    id="schedule-search"
                    type="search"
                    className="control-input"
                    placeholder="Cari jadwal..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </search>
              </div>
            </div>

            <div
              className="table-wrapper schedule-grid-wrapper"
              tabIndex={0}
              role="region"
              aria-label="Kalender jadwal mengajar mingguan"
            >
              <table className="schedule-grid-table">
                <thead>
                  <tr>
                    <th scope="col" className="schedule-slot-head">
                      Jam Ke-
                    </th>
                    {dayOrder.map((day) => (
                      <th key={day} scope="col" className="schedule-day-head">
                        <span className="schedule-day-name">{DAY_LABELS[day]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {slotItems.map(({ slot, label, range }) => (
                      <tr key={slot}>
                        <th scope="row" className="schedule-slot-head">
                          <span className="schedule-slot-name">{label}</span>
                          <span className="schedule-slot-range">{range}</span>
                        </th>
                        {dayOrder.map((day) => {
                          const slotItemsForCell = weeklySchedules.filter(
                            (row) => row.dayOfWeek === day && parseSlots(row.jamKe).includes(slot),
                          );

                          return (
                            <td key={day} className="schedule-cell">
                              <div className="schedule-cell-items">
                                {slotItemsForCell.map((item) => {
                                  const isConflict = conflictIds.has(item.id);
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      className="schedule-chip"
                                      style={teacherToneStyle(item.teacherId)}
                                      data-conflict={isConflict ? 'true' : undefined}
                                      title={`${item.teacherName} · ${item.kelas || '-'} · ${item.mapel} · ${item.jamKe}${item.keterangan ? ` · ${item.keterangan}` : ''}`}
                                      onClick={() => openEdit(item)}
                                    >
                                      <span className="schedule-chip-class">
                                        <span>{item.kelas || '-'}</span>
                                        <span className="schedule-chip-dot" aria-hidden="true">·</span>
                                        <span className="schedule-chip-mapel-inline" title={item.mapel}>
                                          {abbreviateMapel(item.mapel)}
                                        </span>
                                        {isConflict && (
                                          <Warning size={12} weight="fill" aria-hidden="true" />
                                        )}
                                      </span>
                                      <span className="schedule-chip-teacher">{item.teacherName}</span>
                                    </button>
                                  );
                                })}
                                {slotItemsForCell.length === 0 && (
                                  <button
                                    type="button"
                                    className="schedule-cell-add"
                                    onClick={() => openCreate(day, slot)}
                                    aria-label={`Tambah jadwal ${DAY_LABELS[day]} Jam ke-${slot}`}
                                    title="Tambah jadwal"
                                  >
                                    <Plus size={14} className="icon-green" aria-hidden="true" />
                                  </button>
                                )}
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
              <span className="num">Menampilkan {weeklySchedules.length} entri</span>
              {weeklyConflictCount > 0 && (
                <span className="schedule-conflict-note">
                  <Warning size={14} weight="fill" aria-hidden="true" />
                  <span>{weeklyConflictCount} jadwal bentrok</span>
                </span>
              )}
            </div>
          </section>

        <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={todayIso} />
      </div>

      <NativeDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingSchedule ? 'Edit Jadwal Mengajar' : 'Tambah Jadwal Mengajar'}
      >
        <form onSubmit={submitSchedule}>
          <div className="form-stack">
            <div className="field">
              <label htmlFor="sch-teacher">Guru</label>
              <select
                id="sch-teacher"
                className="control-input"
                value={form.data.teacher_id}
                onChange={(e) => updateField('teacher_id', e.target.value)}
                required
              >
                <option value="" disabled>
                  Pilih guru
                </option>
                {teachers.map((teacher) => (
                  <option key={teacher.id} value={String(teacher.id)}>
                    {teacher.name}
                    {teacher.isActive ? '' : ' (Nonaktif)'}
                  </option>
                ))}
              </select>
              {form.errors.teacher_id && <span className="error-msg">{form.errors.teacher_id}</span>}
            </div>

            <div className="grid-2">
              <div className="field">
                <label htmlFor="sch-day">Hari</label>
                <select
                  id="sch-day"
                  className="control-input"
                  value={form.data.day_of_week}
                  onChange={(e) => updateField('day_of_week', e.target.value)}
                  required
                >
                  {dayOrder.map((day) => (
                    <option key={day} value={String(day)}>
                      {DAY_LABELS[day]}
                    </option>
                  ))}
                </select>
                {form.errors.day_of_week && (
                  <span className="error-msg">{form.errors.day_of_week}</span>
                )}
              </div>

              <div className="field">
                <label htmlFor="sch-kelas">Kelas</label>
                <select
                  id="sch-kelas"
                  className="control-input"
                  value={form.data.kelas}
                  onChange={(e) => updateField('kelas', e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Pilih kelas
                  </option>
                  {form.data.kelas.trim() !== '' && !classOptions.includes(form.data.kelas) && (
                    <option value={form.data.kelas}>{form.data.kelas}</option>
                  )}
                  {classOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                {form.errors.kelas && <span className="error-msg">{form.errors.kelas}</span>}
              </div>
            </div>

            <div className="field">
              <label htmlFor="sch-mapel">Mata Pelajaran</label>
              <select
                id="sch-mapel"
                className="control-input"
                value={form.data.mapel}
                onChange={(e) => updateField('mapel', e.target.value)}
                required
              >
                <option value="" disabled>
                  Pilih mata pelajaran
                </option>
                {form.data.mapel && !dynamicMapelSet.has(form.data.mapel) && (
                  <option value={form.data.mapel}>{form.data.mapel}</option>
                )}
                {dynamicMapelGroups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((mapel) => (
                      <option key={mapel} value={mapel}>
                        {mapel}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {activeCurriculumName && (
                <span className="cell-sub">Kurikulum aktif: {formatCurriculumLabel(activeCurriculumName)}</span>
              )}
              {form.errors.mapel && <span className="error-msg">{form.errors.mapel}</span>}
            </div>

            <div className="field">
              <div className="picket-kegiatan-head">
                <span className="rule-ops-label" id="sch-jam-label">
                  Jam Ke
                </span>
                <span className="cell-sub num">
                  {form.data.jam_ke.length > 0
                    ? `${form.data.jam_ke.length} jam dipilih`
                    : 'Bisa pilih lebih dari satu'}
                </span>
              </div>
              <div className="picket-kegiatan-grid" role="group" aria-labelledby="sch-jam-label">
                {legacyJamKe.map((legacy) => (
                  <label key={legacy} className="picket-kegiatan-pill is-checked">
                    <input type="checkbox" checked onChange={() => toggleJamKe(legacy)} />
                    <span className="num">{legacy}</span>
                  </label>
                ))}
                {buildOperationalSlotRanges(attendanceRules, Number(form.data.day_of_week) || null).map(
                  ({ label, range }) => {
                    const checked = form.data.jam_ke.includes(label);
                    return (
                      <label
                        key={label}
                        className={`picket-kegiatan-pill${checked ? ' is-checked' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleJamKe(label)}
                        />
                        <span className="num">
                          {label} ({range})
                        </span>
                      </label>
                    );
                  },
                )}
              </div>
              {jamKeError && <span className="error-msg">{jamKeError}</span>}
            </div>

            <div className="field">
              <label htmlFor="sch-ket">Keterangan</label>
              <input
                id="sch-ket"
                type="text"
                className="control-input"
                value={form.data.keterangan}
                onChange={(e) => updateField('keterangan', e.target.value)}
              />
              {form.errors.keterangan && (
                <span className="error-msg">{form.errors.keterangan}</span>
              )}
            </div>

            {conflictMessages.length > 0 && (
              <div role="alert" className="schedule-conflict-alert">
                <Warning size={18} weight="fill" aria-hidden="true" />
                <div>
                  <strong className="schedule-conflict-title">Jadwal bentrok</strong>
                  <ul className="schedule-conflict-list">
                    {conflictMessages.map((message, idx) => (
                      <li key={`${idx}-${message}`}>{message}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>

          <div className="dialog-footer dialog-footer-inline">
            {editingSchedule && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ marginInlineEnd: 'auto' }}
                onClick={() => {
                  const target = editingSchedule;
                  setModalOpen(false);
                  setConfirmState({
                    title: 'Hapus Jadwal Mengajar',
                    message: `Hapus jadwal ${target.mapel} di kelas ${target.kelas || '-'} hari ${DAY_LABELS[target.dayOfWeek] ?? '-'}?`,
                    confirmLabel: 'Hapus',
                    danger: true,
                    onConfirm: () =>
                      void mutate('DELETE', `/teaching-schedules/${target.id}`),
                  });
                }}
              >
                <Trash size={15} className="icon-red" aria-hidden="true" />
                <span>Hapus</span>
              </button>
            )}
            <button type="button" className="btn" onClick={() => setModalOpen(false)}>
              Batal
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={form.processing || liveConflicts.length > 0}
              title={
                liveConflicts.length > 0
                  ? 'Selesaikan bentrok jadwal terlebih dahulu'
                  : undefined
              }
            >
              <span>{form.processing ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <CarryOverModal
        open={carryOverOpen}
        onClose={() => setCarryOverOpen(false)}
        scope="teaching_schedules"
        academicYears={academicYears}
        activeAcademicYear={activeAcademicYear}
      />

      <NativeDialog
        open={generateOpen}
        onClose={() => setGenerateOpen(false)}
        title="Buat Jadwal Mengajar Otomatis"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setGenerating(true);
            void mutate(
              'POST',
              '/teaching-schedules/generate',
              {
                mode: generateMode,
                ...(effectiveGenerateCurriculum ? { curriculum: effectiveGenerateCurriculum } : {}),
              },
              {
                preserveScroll: true,
                onSuccess: () => setGenerateOpen(false),
                onFinish: () => setGenerating(false),
              },
            );
          }}
        >
          <div className="form-stack">
            <p className="cell-sub" style={{ margin: 0 }}>
              Susun jadwal mengajar untuk {classes.length} kelas aktif berdasarkan bobot JJM di halaman Mata Pelajaran dan {teachers.filter((t) => t.isActive).length} guru aktif tanpa bentrok guru maupun kelas.
            </p>
            <div className="field">
              <label htmlFor="gen-schedule-curriculum">Kurikulum (Sumber Mata Pelajaran &amp; JJM)</label>
              {curriculumOptions.length === 0 ? (
                <div className="feedback-card" data-tone="warn" role="status">
                  <span>
                    Belum ada data di halaman <strong>Data Master → Data Mapel</strong>. Jadwal akan disusun dari jabatan guru aktif.
                  </span>
                </div>
              ) : (
                <select
                  id="gen-schedule-curriculum"
                  className="control-input"
                  value={effectiveGenerateCurriculum}
                  onChange={(e) => setGenerateCurriculum(e.target.value)}
                >
                  {curriculumOptions.map((cur) => {
                    const label = formatCurriculumLabel(cur.name);
                    return (
                      <option key={cur.name} value={cur.name}>
                        {cur.name === activeCurriculumName
                          ? `${label} (${cur.count} mapel · Aktif)`
                          : `${label} (${cur.count} mapel)`}
                      </option>
                    );
                  })}
                </select>
              )}
              {effectiveGenerateCurriculum && (
                <div className="cell-sub" style={{ marginTop: '0.25rem' }}>
                  Menggunakan <strong>{selectedCurriculumSubjects.length} mata pelajaran</strong> (total{' '}
                  {selectedCurriculumJjmTotal} JJM) dari{' '}
                  <strong>{effectiveGenerateCurriculum}</strong> sesuai bobot JJM masing-masing mapel.
                </div>
              )}
            </div>
            <div className="field">
              <label htmlFor="gen-schedule-mode">Metode Penyusunan</label>
              <select
                id="gen-schedule-mode"
                className="control-input"
                value={generateMode}
                onChange={(e) => setGenerateMode(e.target.value as 'replace' | 'fill')}
              >
                <option value="replace">Susun ulang semua jadwal dari awal (hapus jadwal lama)</option>
                <option value="fill">Lengkapi slot yang masih kosong (pertahankan jadwal ada)</option>
              </select>
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setGenerateOpen(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={generating}>
              <Sparkle size={16} aria-hidden="true" />
              <span>{generating ? 'Menyusun...' : 'Buat Jadwal'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Kosongkan Jadwal Mengajar"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setClearing(true);
            void mutate(
              'POST',
              '/teaching-schedules/clear',
              {
                kelas: clearTarget === 'class' && activeClass ? activeClass : '',
              },
              {
                preserveScroll: true,
                onSuccess: () => setClearOpen(false),
                onFinish: () => setClearing(false),
              },
            );
          }}
        >
          <div className="form-stack">
            <p className="cell-sub" style={{ margin: 0 }}>
              Pilih cakupan jadwal mengajar pada periode aktif yang ingin dikosongkan. Tindakan ini menghapus sesi terjadwal dan tidak dapat dibatalkan.
            </p>
            <div className="field">
              <label htmlFor="clear-schedule-target">Cakupan Pengosongan</label>
              <select
                id="clear-schedule-target"
                className="control-input"
                value={clearTarget}
                onChange={(e) => setClearTarget(e.target.value as 'all' | 'class')}
              >
                <option value="all">Semua Kelas ({schedules.length} sesi)</option>
                {activeClass && (
                  <option value="class">Hanya Kelas {activeClass}</option>
                )}
              </select>
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setClearOpen(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-danger" disabled={clearing}>
              <Trash size={16} aria-hidden="true" />
              <span>{clearing ? 'Mengosongkan...' : 'Kosongkan Jadwal'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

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
