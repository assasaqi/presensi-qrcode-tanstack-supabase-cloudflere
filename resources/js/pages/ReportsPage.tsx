import {
  ArrowRight,
  ArrowsClockwise,
  ClockCounterClockwise,
  FilePdf,
  FileXls,
  ListMagnifyingGlass,
  MagnifyingGlass,
  PencilSimple,
  PlusCircle,
  Printer,
  UserMinus,
  WarningCircle,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { DatePickerInput } from '../components/DatePickerInput';
import { NativeDialog } from '../components/NativeDialog';
import { PrintReportFooter, PrintReportHeader } from '../components/PrintReportHeader';
import { RowActionMenu } from '../components/RowActionMenu';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { StatusTag } from '../components/StatusTag';
import { Head, useAppNavigation, usePage } from '../lib/navigation';
import {
  MONTH_SHORT,
  formatDisplayDateLong,
} from '../services/date';
import {
  AttendanceLog,
  AttendanceRecord,
  AttendableType,
  Classroom,
  Holiday,
  SharedPageProps,
  Student,
  Teacher,
} from '../types/attendance';

type ReportTab = 'daily' | 'logs';

interface ReportFilters {
  date: string;
  target: AttendableType;
  classId: string;
}

interface ReportsProps extends SharedPageProps {
  activeReportTab: ReportTab;
  today: string;
  filters?: ReportFilters;
  classes: Classroom[];
  teachers: Teacher[];
  students: Student[];
  attendances: AttendanceRecord[];
  selectedHoliday?: Holiday | null;
  isOffDay?: boolean;
  scheduledTeacherIds?: number[];
  teacherScheduleCheckActive?: boolean;
  logs: AttendanceLog[];
}

const TAB_ROUTES: Record<ReportTab, string> = {
  daily: '/reports/daily',
  logs: '/reports/logs',
};

const LOG_ACTION_META: Record<string, { label: string; tone: 'ok' | 'warn' | 'info' | 'err' | 'neutral' }> = {
  manual_create: { label: 'Input Manual', tone: 'info' },
  admin_correction: { label: 'Koreksi Admin', tone: 'warn' },
  alpa_override: { label: 'Override Alpa', tone: 'info' },
  auto_alpa: { label: 'Alpa Otomatis', tone: 'neutral' },
};

const LOG_FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  checkIn: 'Jam Masuk',
  check_in: 'Jam Masuk',
  checkOut: 'Jam Pulang',
  check_out: 'Jam Pulang',
  notes: 'Keterangan',
  date: 'Tanggal',
};

const STATUS_VALUE_LABELS: Record<string, string> = {
  hadir: 'Hadir',
  terlambat: 'Terlambat',
  sakit: 'Sakit',
  izin: 'Izin',
  dinas: 'Dinas',
  alpa: 'Alpa',
};

const NOTE_REQUIRED_STATUSES: AttendanceRecord['status'][] = ['sakit', 'izin', 'dinas'];

const STATUS_FORM_OPTIONS: Array<{
  value: AttendanceRecord['status'];
  label: string;
  teacherOnly?: boolean;
}> = [
  { value: 'hadir', label: 'Hadir' },
  { value: 'terlambat', label: 'Terlambat' },
  { value: 'sakit', label: 'Sakit' },
  { value: 'izin', label: 'Izin' },
  { value: 'dinas', label: 'Dinas Luar', teacherOnly: true },
  { value: 'alpa', label: 'Alpa' },
];

const CREATE_STATUS_VALUES: AttendanceRecord['status'][] = ['sakit', 'izin', 'dinas', 'alpa'];

interface AttendanceDialogState {
  mode: 'create' | 'edit';
  entityId: number;
  entityName: string;
  attendanceId?: number;
}

function requiresNote(status: AttendanceRecord['status']) {
  return NOTE_REQUIRED_STATUSES.includes(status);
}

function getLogActionMeta(action: string) {
  return LOG_ACTION_META[action] ?? { label: action, tone: 'neutral' as const };
}

function renderLogActionIcon(action: string) {
  if (action === 'manual_create') return <PlusCircle size={13} weight="fill" className="icon-green" aria-hidden="true" />;
  if (action === 'admin_correction') return <PencilSimple size={13} weight="bold" className="icon-amber" aria-hidden="true" />;
  if (action === 'alpa_override') return <ArrowsClockwise size={13} weight="bold" className="icon-blue" aria-hidden="true" />;
  return <ClockCounterClockwise size={13} className="icon-purple" aria-hidden="true" />;
}

function formatLogTimestamp(iso: string): { date: string; time: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!match) return { date: iso || '-', time: '' };
  return {
    date: `${Number(match[3])} ${MONTH_SHORT[Number(match[2]) - 1]} ${match[1]}`,
    time: `${match[4]}:${match[5]}`,
  };
}

function formatLogValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'status' && typeof value === 'string') return STATUS_VALUE_LABELS[value] ?? value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function buildLogChanges(log: AttendanceLog) {
  const oldValues = (log.oldValues ?? null) as Record<string, unknown> | null;
  const newValues = (log.newValues ?? null) as Record<string, unknown> | null;
  const keys = Array.from(
    new Set([
      ...(oldValues ? Object.keys(oldValues) : []),
      ...(newValues ? Object.keys(newValues) : []),
    ]),
  );

  const changes: Array<{ key: string; label: string; oldText: string; newText: string; hasOld: boolean }> = [];
  for (const key of keys) {
    const hasOldKey = Boolean(oldValues && Object.prototype.hasOwnProperty.call(oldValues, key));
    const hasNewKey = Boolean(newValues && Object.prototype.hasOwnProperty.call(newValues, key));
    const label = LOG_FIELD_LABELS[key] ?? key;
    if (hasOldKey && hasNewKey) {
      const oldText = formatLogValue(key, oldValues?.[key]);
      const newText = formatLogValue(key, newValues?.[key]);
      if (oldText === newText) continue;
      changes.push({ key, label, oldText, newText, hasOld: true });
    } else if (hasNewKey) {
      changes.push({ key, label, oldText: '', newText: formatLogValue(key, newValues?.[key]), hasOld: false });
    } else if (hasOldKey) {
      changes.push({ key, label, oldText: formatLogValue(key, oldValues?.[key]), newText: '—', hasOld: true });
    }
  }
  return changes;
}

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

export default function ReportsPage() {
  const { props } = usePage<ReportsProps>();
  const { navigate, mutate } = useAppNavigation();
  const {
    auth,
    schoolSetting,
    activeReportTab,
    today,
    filters,
    classes,
    teachers,
    students,
    attendances,
    selectedHoliday,
    isOffDay = false,
    scheduledTeacherIds = [],
    teacherScheduleCheckActive = false,
    logs,
  } = props;

  const isAdmin = auth.user?.role === 'admin';
  const isPiket = auth.user?.role === 'piket';
  const isKepalaMadrasah = auth.user?.role === 'kepala_madrasah';
  const isStudentPicket = !isAdmin && !isPiket && !isKepalaMadrasah && Boolean(auth.user?.isStudentPicketToday);
  const canManageAttendance = isAdmin || isPiket || isStudentPicket;
  const canViewLogs = isAdmin || isKepalaMadrasah;
  const isWali = auth.user?.role === 'wali_kelas';
  const isWaliOnly = isWali && !isStudentPicket;
  const [alpaConfirmOpen, setAlpaConfirmOpen] = useState(false);
  const [generatingAlpa, setGeneratingAlpa] = useState(false);
  const [dailySort, setDailySort] = useState<
    SortState<'name' | 'nisn' | 'gender' | 'group' | 'checkIn' | 'checkOut' | 'status' | 'notes'>
  >(null);
  const [logSort, setLogSort] = useState<SortState<'createdAt' | 'actorName' | 'action' | 'reason'>>(null);

  const tab: ReportTab = activeReportTab === 'logs' ? 'logs' : 'daily';
  const [target, setTarget] = useState<AttendableType>(filters?.target ?? 'student');
  const [selectedDate, setSelectedDate] = useState(filters?.date ?? today);
  const [selectedClassId, setSelectedClassId] = useState<string>(
    filters?.classId ?? (classes[0]?.id ? String(classes[0].id) : 'all'),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [logSearch, setLogSearch] = useState('');
  const [logAction, setLogAction] = useState('all');
  const [attendanceDialog, setAttendanceDialog] = useState<AttendanceDialogState | null>(null);
  const [formStatus, setFormStatus] = useState<AttendanceRecord['status']>('sakit');
  const [formNotes, setFormNotes] = useState('');
  const [formCheckIn, setFormCheckIn] = useState('');
  const [formCheckOut, setFormCheckOut] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [savingAttendance, setSavingAttendance] = useState(false);

  useEffect(() => {
    if (!filters) return;
    setSelectedDate(filters.date);
    setTarget(filters.target);
    setSelectedClassId(filters.classId);
  }, [filters]);

  const effectiveTarget: AttendableType = isWaliOnly || isStudentPicket ? 'student' : target;
  const isTeacher = effectiveTarget === 'teacher';
  const isDateNotToday = selectedDate !== today;
  const isActionDisabled = isOffDay || isDateNotToday;
  const actionDisabledReason = isOffDay
    ? selectedHoliday
      ? `Tidak tersedia pada hari libur (${selectedHoliday.name})`
      : 'Tidak tersedia pada hari non-operasional'
    : selectedDate < today
      ? 'Tidak tersedia karena tanggal sudah lewat'
      : isDateNotToday
        ? 'Hanya tersedia pada hari masuk berjalan'
        : undefined;
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);

  const filteredLogs = useMemo(() => {
    const query = logSearch.trim().toLowerCase();
    const matched = logs.filter((log) => {
      if (logAction !== 'all' && log.action !== logAction) return false;
      if (!query) return true;
      const haystack = [
        log.actorName,
        log.action,
        getLogActionMeta(log.action).label,
        log.reason,
        ...buildLogChanges(log).flatMap((c) => [c.label, c.oldText, c.newText]),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
    return sortRows(matched, logSort, (log, key) => {
      switch (key) {
        case 'createdAt':
          return log.createdAt;
        case 'actorName':
          return log.actorName;
        case 'action':
          return getLogActionMeta(log.action).label;
        case 'reason':
          return log.reason ?? '';
      }
    });
  }, [logs, logSearch, logAction, logSort]);

  const buildReportParams = useCallback(
    (overrides?: Partial<{ tab: ReportTab; date: string; target: AttendableType; classId: string }>) => {
      const nextTab = overrides?.tab ?? tab;
      const nextDate = overrides?.date ?? selectedDate;
      const nextTarget = isWaliOnly || isStudentPicket ? 'student' : (overrides?.target ?? effectiveTarget);
      const nextClassId = overrides?.classId ?? selectedClassId;

      if (nextTab === 'logs') return {};

      const params: Record<string, string> = { target: nextTarget };
      if (nextTarget === 'student') {
        params.class_id = nextClassId;
      }
      params.date = nextDate;

      return params;
    },
    [tab, selectedDate, effectiveTarget, selectedClassId, isWaliOnly, isStudentPicket],
  );

  const navigateReport = useCallback(
    (overrides: Partial<{ tab: ReportTab; date: string; target: AttendableType; classId: string }>) => {
      const nextTab = overrides.tab ?? tab;
      void navigate(TAB_ROUTES[nextTab], { data: buildReportParams(overrides), replace: true });
    },
    [tab, buildReportParams, navigate],
  );

  const syncUrlOnly = useCallback(
    (overrides: Partial<{ target: AttendableType; classId: string }>) => {
      const params = new URLSearchParams(buildReportParams(overrides));
      const qs = params.toString();
      const url = qs ? `${TAB_ROUTES[tab]}?${qs}` : TAB_ROUTES[tab];
      window.history.replaceState(window.history.state, '', url);
    },
    [tab, buildReportParams],
  );

  const filteredEntities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (effectiveTarget === 'teacher') {
      return teachers.filter(
        (t) =>
          t.isActive &&
          (!q || t.name.toLowerCase().includes(q) || t.nip.toLowerCase().includes(q)),
      );
    }

    return students.filter((s) => {
      if (!s.isActive) return false;
      if (selectedClassId !== 'all' && String(s.classId) !== selectedClassId) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.nisn.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [effectiveTarget, teachers, students, selectedClassId, searchQuery]);

  const dailyMap = useMemo(() => {
    const map = new Map<number, AttendanceRecord>();
    for (const rec of attendances) {
      if (rec.date === selectedDate && rec.attendableType === effectiveTarget) {
        map.set(rec.attendableId, rec);
      }
    }
    return map;
  }, [attendances, selectedDate, effectiveTarget]);

  const scheduledTeacherSet = useMemo(
    () => new Set(scheduledTeacherIds),
    [scheduledTeacherIds],
  );

  const sortedEntities = useMemo(
    () =>
      sortRows(filteredEntities as Array<Teacher | Student>, dailySort, (entity, key) => {
        const rec = dailyMap.get(entity.id);
        switch (key) {
          case 'name':
            return entity.name;
          case 'nisn':
            return isTeacher ? '' : (entity as Student).nisn || '';
          case 'gender':
            return isTeacher ? '' : (entity as Student).gender || '';
          case 'group':
            return isTeacher
              ? (entity as Teacher).position
              : classMap.get((entity as Student).classId)?.name ?? '';
          case 'checkIn':
            return rec?.checkIn ?? '';
          case 'checkOut':
            return rec?.checkOut ?? '';
          case 'status':
            if (rec) return rec.status;
            if (isOffDay) return 'Libur';
            if (isTeacher && teacherScheduleCheckActive && !scheduledTeacherSet.has(entity.id)) {
              return 'Tidak Ada Jadwal';
            }
            return 'Belum Absen';
          case 'notes':
            return rec?.notes ?? '';
        }
      }),
    [filteredEntities, dailySort, dailyMap, isTeacher, classMap, isOffDay, teacherScheduleCheckActive, scheduledTeacherSet],
  );

  const dailySummary = useMemo(() => {
    const counts = {
      hadir: 0,
      terlambat: 0,
      sakit: 0,
      izin: 0,
      dinas: 0,
      alpa: 0,
      belum: 0,
      noSchedule: 0,
      libur: 0,
    };
    for (const entity of filteredEntities) {
      const rec = dailyMap.get(entity.id);
      if (rec) {
        counts[rec.status]++;
      } else if (isOffDay) {
        counts.libur++;
      } else if (isTeacher && teacherScheduleCheckActive && !scheduledTeacherSet.has(entity.id)) {
        counts.noSchedule++;
      } else {
        counts.belum++;
      }
    }
    return counts;
  }, [filteredEntities, dailyMap, isOffDay, isTeacher, teacherScheduleCheckActive, scheduledTeacherSet]);

  const exportQueryString = useMemo(() => {
    const params = new URLSearchParams({
      date: selectedDate,
      target: effectiveTarget,
    });
    if (!isTeacher && selectedClassId) {
      params.set('class_id', selectedClassId);
    }
    return params.toString();
  }, [selectedDate, effectiveTarget, isTeacher, selectedClassId]);

  const handleGenerateAlpa = () => {
    setGeneratingAlpa(true);
    void mutate(
      'POST',
      '/attendances/generate-absent',
      { date: selectedDate },
      {
        onSuccess: () => setAlpaConfirmOpen(false),
        onFinish: () => setGeneratingAlpa(false),
      },
    );
  };

  const openCreateDialog = (entity: { id: number; name: string }) => {
    setAttendanceDialog({ mode: 'create', entityId: entity.id, entityName: entity.name });
    setFormStatus('sakit');
    setFormNotes('');
    setFormCheckIn('');
    setFormCheckOut('');
    setFormError(null);
  };

  const openEditDialog = (entity: { id: number; name: string }, rec: AttendanceRecord) => {
    setAttendanceDialog({
      mode: 'edit',
      entityId: entity.id,
      entityName: entity.name,
      attendanceId: rec.id,
    });
    setFormStatus(rec.status);
    setFormNotes(rec.notes ?? '');
    setFormCheckIn(rec.checkIn ?? '');
    setFormCheckOut(rec.checkOut ?? '');
    setFormError(null);
  };

  const closeAttendanceDialog = () => {
    if (savingAttendance) return;
    setAttendanceDialog(null);
    setFormError(null);
  };

  const handleFormStatusChange = (nextStatus: AttendanceRecord['status']) => {
    setFormStatus(nextStatus);
    setFormError(null);
    if (attendanceDialog?.mode === 'edit' && nextStatus !== 'hadir' && nextStatus !== 'terlambat') {
      setFormCheckIn('');
      setFormCheckOut('');
    }
  };

  const submitAttendanceForm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!attendanceDialog) return;

    const trimmed = formNotes.trim();
    if (requiresNote(formStatus) && trimmed === '') {
      setFormError('Keterangan wajib diisi untuk status Sakit, Izin, atau Dinas Luar.');
      return;
    }

    setSavingAttendance(true);
    setFormError(null);

    if (attendanceDialog.mode === 'create') {
      void mutate(
        'POST',
        '/attendances/manual',
        {
          date: selectedDate,
          attendable_type: effectiveTarget,
          attendable_id: attendanceDialog.entityId,
          status: formStatus,
          notes: trimmed,
        },
        {
          onSuccess: () => setAttendanceDialog(null),
          onError: (errors) => {
            setFormError(errors.notes ?? errors.status ?? errors.date ?? 'Gagal menyimpan data kehadiran.');
          },
          onFinish: () => setSavingAttendance(false),
        },
      );
      return;
    }

    void mutate(
      'PUT',
      `/attendances/${attendanceDialog.attendanceId}`,
      {
        status: formStatus,
        check_in: formCheckIn,
        check_out: formCheckOut,
        notes: trimmed,
        reason: 'Edit kehadiran dari laporan harian',
      },
      {
        onSuccess: () => setAttendanceDialog(null),
        onError: (errors) => {
          setFormError(
            errors.notes ??
              errors.status ??
              errors.reason ??
              errors.check_in ??
              errors.check_out ??
              'Gagal menyimpan perubahan kehadiran.',
          );
        },
        onFinish: () => setSavingAttendance(false),
      },
    );
  };

  const dialogStatusOptions = STATUS_FORM_OPTIONS.filter((option) => {
    if (!isTeacher && option.teacherOnly) return false;
    if (attendanceDialog?.mode === 'create' && !CREATE_STATUS_VALUES.includes(option.value)) {
      return false;
    }
    return true;
  });

  const pageTitle = tab === 'logs'
    ? 'Audit Log'
    : isTeacher
      ? 'Laporan Guru'
      : isWali
        ? 'Laporan & RDM'
        : 'Laporan Siswa';

  const pageHeading = tab === 'logs'
    ? 'Audit Log'
    : isTeacher
      ? 'Laporan Guru'
      : 'Laporan Siswa';

  const reportFiltersNode = (
    <div className="panel-table-filters no-print" role="region" aria-label="Filter Laporan">
      {!isTeacher && (
        <div className="field filter-select-class">
          <label htmlFor="report-class" className="visually-hidden">Kelas</label>
          <select
            id="report-class"
            className="control-input"
            value={selectedClassId}
            onChange={(e) => {
              setSelectedClassId(e.target.value);
              syncUrlOnly({ classId: e.target.value });
            }}
          >
            {!isWaliOnly && <option value="all">Semua Kelas</option>}
            {classes.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="field filter-input-period">
        <label htmlFor="report-date" className="visually-hidden">Tanggal</label>
        <DatePickerInput
          id="report-date"
          value={selectedDate}
          ariaLabel="Tanggal laporan"
          onChange={(nextDate) => {
            setSelectedDate(nextDate);
            navigateReport({ date: nextDate });
          }}
        />
      </div>

      <search className="field filter-search">
        <label htmlFor="report-search" className="visually-hidden">Cari</label>
        <input
          id="report-search"
          type="search"
          className="control-input"
          placeholder={isTeacher ? 'Cari nama...' : 'Cari nama atau NISN...'}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </search>
    </div>
  );

  const selectedClassObj =
    !isTeacher && selectedClassId !== 'all'
      ? classes.find((c) => String(c.id) === selectedClassId)
      : undefined;
  const selectedClassName =
    selectedClassId === 'all' ? 'Semua Kelas' : (selectedClassObj?.name ?? '-');
  const homeroomSignatory = selectedClassObj
    ? {
        className: selectedClassObj.name,
        name: selectedClassObj.homeroomTeacherName || '........................',
        nip: selectedClassObj.homeroomTeacherNip,
      }
    : null;
  const printTargetLabel = isTeacher ? 'Guru' : `Siswa (${selectedClassName})`;
  const printTitle =
    tab === 'daily'
      ? 'Laporan Kehadiran Harian'
      : 'Audit Log Presensi';
  const printSubtitle =
    tab === 'daily'
      ? `Tanggal: ${formatDisplayDateLong(selectedDate)} · ${printTargetLabel}`
      : `${logs.length} entri terbaru`;

  return (
    <>
      <Head title={pageTitle} />

      <div className="report-page">
        <PrintReportHeader
          schoolSetting={schoolSetting}
          title={printTitle}
          subtitle={printSubtitle}
        />

        <div className="page-header no-print">
          <div>
            <h1 className="page-title">{pageHeading}</h1>
          </div>

          {tab === 'daily' && (
            <div className="page-actions panel-table-actions no-print">
              <a
                href={`/reports/export?format=pdf&${exportQueryString}`}
                className="btn btn-sm"
                title="Unduh Laporan Harian PDF"
              >
                <FilePdf size={16} className="icon-red" aria-hidden="true" />
                <span>PDF</span>
              </a>
              <a
                href={`/reports/export?format=xlsx&${exportQueryString}`}
                className="btn btn-sm"
                title="Unduh Laporan Harian Excel"
              >
                <FileXls size={16} className="icon-green" aria-hidden="true" />
                <span>Excel</span>
              </a>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => window.print()}
                title="Cetak"
              >
                <Printer size={16} className="icon-indigo" aria-hidden="true" />
                <span>Cetak</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-sm btn-tonal"
                  disabled={isActionDisabled}
                  title={
                    actionDisabledReason ?? 'Tandai personel tanpa catatan sebagai Alpa'
                  }
                  onClick={() => setAlpaConfirmOpen(true)}
                >
                  <UserMinus size={16} className="icon-amber" aria-hidden="true" />
                  <span>Generate Alpa</span>
                </button>
              )}
            </div>
          )}
        </div>

        {tab === 'daily' && (isOffDay || (canManageAttendance && isDateNotToday)) && (
          <div
            className="feedback-card no-print"
            data-tone={isOffDay ? 'warn' : 'info'}
            role="status"
            style={{ marginBottom: '0.75rem' }}
          >
            <WarningCircle size={20} weight="fill" aria-hidden="true" />
            <span>
              {isOffDay
                ? `${
                    selectedHoliday
                      ? `Hari Libur: ${selectedHoliday.name}`
                      : 'Tanggal ini bukan hari operasional sekolah'
                  } — tombol aksi dinonaktifkan.`
                : selectedDate < today
                  ? `Tanggal ${formatDisplayDateLong(selectedDate)} sudah lewat — tombol aksi dinonaktifkan.`
                  : `Tanggal ${formatDisplayDateLong(selectedDate)} belum masuk hari berjalan — tombol aksi dinonaktifkan.`}
            </span>
          </div>
        )}

        {tab === 'daily' && (
          <section className="panel-table">
            <div className="panel-table-head">
              {reportFiltersNode}
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel laporan harian">
              <table className="report-table report-table-daily">
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <SortableTh label="Nama" sortKey="name" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                    {!isTeacher && <SortableTh label="NISN" sortKey="nisn" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '8.5rem' }} />}
                    {!isTeacher && <SortableTh label="Jenis Kelamin" sortKey="gender" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ textAlign: 'center', minInlineSize: '7.5rem' }} />}
                    <SortableTh label={isTeacher ? 'Jabatan' : 'Kelas'} sortKey="group" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '9.5rem', maxInlineSize: '13rem' }} />
                    <SortableTh label="Masuk" sortKey="checkIn" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '5.5rem' }} />
                    <SortableTh label="Pulang" sortKey="checkOut" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '5.5rem' }} />
                    <SortableTh label="Status" sortKey="status" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                    <SortableTh label="Keterangan" sortKey="notes" sort={dailySort} onToggle={(k) => setDailySort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem', maxInlineSize: '14rem' }} />
                    {canManageAttendance && (
                      <th scope="col" className="no-print" style={{ textAlign: 'right', minInlineSize: '6rem' }}>
                        Aksi
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {sortedEntities.length === 0 ? (
                    <tr>
                      <td
                        colSpan={(isTeacher ? 7 : 9) + (canManageAttendance ? 1 : 0)}
                        style={{ textAlign: 'center', padding: '1.5rem' }}
                      >
                        Belum ada data {isTeacher ? 'guru' : 'siswa'} yang cocok.
                      </td>
                    </tr>
                  ) : (
                    sortedEntities.map((entity, idx) => {
                      const rec = dailyMap.get(entity.id);
                      const groupLabel = isTeacher
                        ? (entity as Teacher).position
                        : classMap.get((entity as Student).classId)?.name ?? '-';
                      return (
                        <tr key={entity.id}>
                          <td className="num">{idx + 1}</td>
                          <td className="cell-wrap" style={{ fontWeight: 600 }}>
                            <span className="cell-two-lines" title={entity.name}>{entity.name}</span>
                          </td>
                          {!isTeacher && <td className="num">{(entity as Student).nisn || '-'}</td>}
                          {!isTeacher && (
                            <td className="num" style={{ textAlign: 'center' }}>
                              {(entity as Student).gender || '-'}
                            </td>
                          )}
                          <td className="cell-wrap">
                            <span className="cell-two-lines" title={groupLabel}>{groupLabel}</span>
                          </td>
                          <td className="num">{rec?.checkIn ?? '-'}</td>
                          <td className="num">{rec?.checkOut ?? '-'}</td>
                          <td>
                            {rec ? (
                              <StatusTag status={rec.status} />
                            ) : isOffDay ? (
                              <span className="status-tag" data-tone="neutral">Libur</span>
                            ) : isTeacher && teacherScheduleCheckActive && !scheduledTeacherSet.has(entity.id) ? (
                              <span className="cell-sub">Tidak Ada Jadwal</span>
                            ) : (
                              <span className="cell-sub">Belum Absen</span>
                            )}
                          </td>
                          <td className="cell-sub cell-wrap">
                            {!rec ? (
                              '-'
                            ) : (
                              <span
                                className={`report-note-text${
                                  !rec.notes && requiresNote(rec.status) ? ' report-note-missing' : ''
                                }`}
                              >
                                {rec.notes || (requiresNote(rec.status) ? 'Wajib diisi' : '-')}
                              </span>
                            )}
                          </td>
                          {canManageAttendance && (
                            <td className="no-print" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <RowActionMenu
                                ariaLabel={`Aksi kehadiran ${entity.name}`}
                                disabled={isActionDisabled}
                                title={actionDisabledReason}
                                actions={[
                                  rec
                                    ? {
                                        key: 'edit',
                                        label: 'Edit Kehadiran',
                                        title: 'Edit status & keterangan kehadiran',
                                        iconOnly: true,
                                        disabled: isActionDisabled,
                                        icon: <PencilSimple size={14} aria-hidden="true" />,
                                        onClick: () => openEditDialog(entity, rec),
                                      }
                                    : {
                                        key: 'create',
                                        label: 'Input Kehadiran',
                                        title: 'Input Sakit / Izin / Dinas / Alpa',
                                        iconOnly: true,
                                        disabled: isActionDisabled,
                                        icon: <PlusCircle size={14} aria-hidden="true" />,
                                        onClick: () => openCreateDialog(entity),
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
                {filteredEntities.length} {isTeacher ? 'guru' : 'siswa'}
              </span>
              <span>
                Hadir: {dailySummary.hadir} · Terlambat: {dailySummary.terlambat} · Sakit: {dailySummary.sakit} · Izin: {dailySummary.izin}
                {isTeacher ? ` · Dinas: ${dailySummary.dinas}` : ''} · Alpa: {dailySummary.alpa}
                {dailySummary.libur > 0 ? ` · Libur: ${dailySummary.libur}` : ''}
                {dailySummary.noSchedule > 0 ? ` · Tidak Ada Jadwal: ${dailySummary.noSchedule}` : ''}
                {` · Belum Absen: ${dailySummary.belum}`}
              </span>
            </div>
          </section>
        )}

        {tab === 'logs' && canViewLogs && (
          <section className="panel-table audit-log-panel">
            <div className="panel-table-head">
              <div>
                <h2 className="panel-table-title">Riwayat Perubahan</h2>
                <div className="panel-table-meta">
                  Jejak audit input manual, koreksi admin, dan penutupan alpa otomatis
                </div>
              </div>
              <span className="status-tag" data-tone="neutral">
                <ClockCounterClockwise size={13} className="icon-purple" aria-hidden="true" />
                <span className="num">{filteredLogs.length} dari {logs.length} entri</span>
              </span>
            </div>

            <div className="audit-log-toolbar no-print">
              <div className="audit-log-search">
                <MagnifyingGlass size={16} className="icon-blue" aria-hidden="true" />
                <input
                  type="search"
                  className="control-input"
                  placeholder="Cari aktor, aksi, atau alasan..."
                  aria-label="Cari audit log"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                />
              </div>
              <select
                className="control-input audit-log-action-filter"
                aria-label="Filter aksi audit log"
                value={logAction}
                onChange={(e) => setLogAction(e.target.value)}
              >
                <option value="all">Semua Aksi</option>
                <option value="manual_create">Input Manual</option>
                <option value="admin_correction">Koreksi Admin</option>
                <option value="alpa_override">Override Alpa</option>
                <option value="auto_alpa">Alpa Otomatis</option>
              </select>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel audit log perubahan presensi">
              <table className="report-table audit-log-table">
                <thead>
                  <tr>
                    <SortableTh label="Waktu" sortKey="createdAt" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '8rem' }} />
                    <SortableTh label="Aktor" sortKey="actorName" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                    <SortableTh label="Aksi" sortKey="action" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '9rem' }} />
                    <th scope="col" style={{ minInlineSize: '16rem' }}>Perubahan</th>
                    <SortableTh label="Alasan" sortKey="reason" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '11rem' }} />
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <div className="audit-empty">
                          <ListMagnifyingGlass size={32} className="icon-purple" aria-hidden="true" />
                          <span>
                            {logs.length === 0
                              ? 'Belum ada aktivitas perubahan tercatat.'
                              : 'Tidak ada log yang cocok dengan pencarian atau filter.'}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => {
                      const timestamp = formatLogTimestamp(log.createdAt);
                      const meta = getLogActionMeta(log.action);
                      const changes = buildLogChanges(log);
                      return (
                        <tr key={log.id}>
                          <td>
                            <div className="audit-time">
                              <span className="num">{timestamp.date}</span>
                              <span className="cell-sub num">{timestamp.time}</span>
                            </div>
                          </td>
                          <td>
                            <div className="audit-actor">
                              <span className="audit-actor-avatar" aria-hidden="true">
                                {getInitials(log.actorName)}
                              </span>
                              <span>{log.actorName}</span>
                            </div>
                          </td>
                          <td>
                            <span className="status-tag" data-tone={meta.tone}>
                              {renderLogActionIcon(log.action)}
                              <span>{meta.label}</span>
                            </span>
                          </td>
                          <td>
                            {changes.length === 0 ? (
                              <span className="cell-sub">—</span>
                            ) : (
                              <ul className="audit-diff">
                                {changes.map((change) => (
                                  <li key={change.key} className="audit-diff-item">
                                    <span className="audit-diff-label">{change.label}</span>
                                    {change.hasOld && (
                                      <>
                                        <span className="audit-diff-old">{change.oldText}</span>
                                        <ArrowRight size={12} className="audit-diff-arrow icon-indigo" aria-hidden="true" />
                                      </>
                                    )}
                                    <span className="audit-diff-new">{change.newText}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="audit-reason">
                            {log.reason ? log.reason : <span className="cell-sub">—</span>}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="panel-table-foot num">
              <span>Menampilkan {filteredLogs.length} dari {logs.length} entri terbaru</span>
              <span>Maksimal 200 entri</span>
            </div>
          </section>
        )}

        {tab !== 'logs' && (
          <PrintReportFooter
            schoolSetting={schoolSetting}
            signedDateIso={today}
            homeroomSignatory={homeroomSignatory}
          />
        )}
      </div>

      <NativeDialog
        open={alpaConfirmOpen}
        onClose={() => !generatingAlpa && setAlpaConfirmOpen(false)}
        title="Generate Alpa Otomatis"
      >
        <p style={{ margin: 0 }}>
          Tandai seluruh guru berjadwal dan siswa aktif yang belum memiliki catatan kehadiran pada{' '}
          <strong>{formatDisplayDateLong(selectedDate)}</strong> sebagai <strong>Alpa</strong>?
        </p>
        <div className="dialog-footer dialog-footer-inline">
          <button
            type="button"
            className="btn"
            disabled={generatingAlpa}
            onClick={() => setAlpaConfirmOpen(false)}
          >
            Batal
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={generatingAlpa}
            onClick={handleGenerateAlpa}
          >
            <span>{generatingAlpa ? 'Memproses...' : 'Ya, Generate Alpa'}</span>
          </button>
        </div>
      </NativeDialog>

      <NativeDialog
        open={attendanceDialog !== null}
        onClose={closeAttendanceDialog}
        className="manual-attendance-dialog"
        title={
          attendanceDialog
            ? `${attendanceDialog.mode === 'edit' ? 'Edit' : 'Input'} Kehadiran — ${
                attendanceDialog.entityName
              }`
            : 'Input Kehadiran'
        }
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={closeAttendanceDialog}
              disabled={savingAttendance}
            >
              Batal
            </button>
            <button
              type="submit"
              form="attendance-form"
              className="btn btn-primary"
              disabled={savingAttendance}
            >
              <md-ripple />
              <span>{savingAttendance ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </>
        }
      >
        <form id="attendance-form" className="form-stack" onSubmit={submitAttendanceForm}>
          {attendanceDialog?.mode === 'create' && (
            <p className="cell-sub" style={{ margin: 0 }}>
              Tanggal laporan: {formatDisplayDateLong(selectedDate)}
            </p>
          )}
          <div className="field">
            <label htmlFor="attendance-status">Status</label>
            <select
              id="attendance-status"
              className="control-input"
              value={formStatus}
              onChange={(e) => handleFormStatusChange(e.target.value as AttendanceRecord['status'])}
              disabled={savingAttendance}
              autoFocus
            >
              {dialogStatusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          {attendanceDialog?.mode === 'edit' && (
            <div className="attendance-time-grid">
              <div className="field">
                <label htmlFor="attendance-check-in">Jam Masuk</label>
                <input
                  id="attendance-check-in"
                  type="time"
                  step={1}
                  className="control-input"
                  value={formCheckIn}
                  onChange={(e) => setFormCheckIn(e.target.value)}
                  disabled={savingAttendance}
                />
              </div>
              <div className="field">
                <label htmlFor="attendance-check-out">Jam Pulang</label>
                <input
                  id="attendance-check-out"
                  type="time"
                  step={1}
                  className="control-input"
                  value={formCheckOut}
                  onChange={(e) => setFormCheckOut(e.target.value)}
                  disabled={savingAttendance}
                />
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="attendance-notes">
              Keterangan{' '}
              {requiresNote(formStatus) && (
                <span aria-hidden="true" style={{ color: 'var(--err-fg)' }}>
                  *
                </span>
              )}
            </label>
            <textarea
              id="attendance-notes"
              className="control-input"
              rows={3}
              maxLength={500}
              value={formNotes}
              onChange={(e) => {
                setFormNotes(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder={
                requiresNote(formStatus)
                  ? 'Wajib diisi, misalnya rapat dinas atau surat izin'
                  : 'Opsional'
              }
              disabled={savingAttendance}
            />
            {requiresNote(formStatus) && !formError && (
              <span className="cell-sub">
                Keterangan wajib diisi untuk status Sakit, Izin, atau Dinas Luar.
              </span>
            )}
            {formError && (
              <span className="error-msg" role="alert">
                {formError}
              </span>
            )}
          </div>
        </form>
      </NativeDialog>
    </>
  );
}
