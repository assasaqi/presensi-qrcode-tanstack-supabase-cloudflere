import {
  AirplaneTilt,
  ClockCountdown,
  FirstAid,
  NotePencil,
  UserCheck,
  UserMinus,
  Users,
  WarningCircle,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { TopbarLiveStatus } from '../components/AuthenticatedLayout';
import { EntityAvatar } from '../components/EntityAvatar';
import { StatusTag } from '../components/StatusTag';
import { Head, usePage } from '../lib/navigation';
import {
  AttendanceRecord,
  Classroom,
  Holiday,
  SharedPageProps,
  Student,
  Teacher,
} from '../types/attendance';

interface DashboardProps extends SharedPageProps {
  today: string;
  totalTeachers?: number;
  totalStudents?: number;
  teachers: Teacher[];
  classes: Classroom[];
  students: Student[];
  todayAttendances: AttendanceRecord[];
  todayHoliday: Holiday | null;
}

type ActivityMode = 'teacher' | 'student';

export default function DashboardPage() {
  const { props } = usePage<DashboardProps>();
  const { auth, totalTeachers, totalStudents, teachers, classes, students, todayAttendances, todayHoliday } = props;
  const currentUser = auth.user;

  const isWali = currentUser?.role === 'wali_kelas';

  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<ActivityMode>(isWali ? 'student' : 'teacher');

  const teacherRecords = useMemo(
    () => todayAttendances.filter((rec) => rec.attendableType === 'teacher'),
    [todayAttendances],
  );
  const studentRecords = useMemo(
    () => todayAttendances.filter((rec) => rec.attendableType === 'student'),
    [todayAttendances],
  );

  const modeRecords = mode === 'teacher' ? teacherRecords : studentRecords;
  const isTeacherMode = mode === 'teacher';
  const searchPlaceholder = isTeacherMode ? 'Cari nama guru...' : 'Cari nama siswa...';

  const stats = useMemo(() => {
    const countStatus = (status: AttendanceRecord['status']) =>
      modeRecords.filter((a) => a.status === status).length;

    return {
      total: isTeacherMode
        ? (totalTeachers ?? teachers.length)
        : (totalStudents ?? students.length),
      presentCount: modeRecords.filter(
        (a) => a.status === 'hadir' || a.status === 'terlambat',
      ).length,
      lateCount: countStatus('terlambat'),
      sakit: countStatus('sakit'),
      izin: countStatus('izin'),
      dinas: countStatus('dinas'),
      alpa: countStatus('alpa'),
    };
  }, [modeRecords, isTeacherMode, totalTeachers, totalStudents, teachers.length, students.length]);

  const statCards = useMemo(() => {
    const cards: Array<{
      key: string;
      label: string;
      tone: 'ok' | 'info' | 'warn' | 'err' | 'neutral';
      icon: ReactNode;
      value: string | number;
    }> = [
      {
        key: 'present',
        label: isTeacherMode
          ? 'Guru Hadir'
          : isWali
            ? 'Siswa Perwalian Hadir'
            : 'Siswa Hadir',
        tone: isTeacherMode ? 'ok' : 'info',
        icon: isTeacherMode ? (
          <UserCheck size={18} aria-hidden="true" />
        ) : (
          <Users size={18} aria-hidden="true" />
        ),
        value: `${stats.presentCount} / ${stats.total}`,
      },
      {
        key: 'late',
        label: 'Terlambat',
        tone: 'warn',
        icon: <ClockCountdown size={18} aria-hidden="true" />,
        value: stats.lateCount,
      },
      {
        key: 'sakit',
        label: 'Sakit',
        tone: 'err',
        icon: <FirstAid size={18} aria-hidden="true" />,
        value: stats.sakit,
      },
      {
        key: 'izin',
        label: 'Izin',
        tone: 'info',
        icon: <NotePencil size={18} aria-hidden="true" />,
        value: stats.izin,
      },
    ];

    if (isTeacherMode) {
      cards.push({
        key: 'dinas',
        label: 'Dinas',
        tone: 'neutral',
        icon: <AirplaneTilt size={18} aria-hidden="true" />,
        value: stats.dinas,
      });
    }

    cards.push({
      key: 'alpa',
      label: 'Alpa',
      tone: 'err',
      icon: <UserMinus size={18} aria-hidden="true" />,
      value: stats.alpa,
    });

    return cards;
  }, [isTeacherMode, isWali, stats]);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return modeRecords;
    return modeRecords.filter((rec) => {
      const person = isTeacherMode
        ? teacherMap.get(rec.attendableId)
        : studentMap.get(rec.attendableId);
      return person?.name.toLowerCase().includes(q);
    });
  }, [modeRecords, search, isTeacherMode, teacherMap, studentMap]);

  const switchMode = (next: ActivityMode) => {
    if (next === mode) return;
    setMode(next);
    setSearch('');
  };

  const emptyMessage = isTeacherMode
    ? teacherRecords.length === 0
      ? 'Belum ada aktivitas guru hari ini.'
      : 'Tidak ada guru yang cocok dengan pencarian.'
    : studentRecords.length === 0
      ? 'Belum ada aktivitas siswa hari ini.'
      : 'Tidak ada siswa yang cocok dengan pencarian.';

  const resolveRecordDisplay = (rec: AttendanceRecord) => {
    if (isTeacherMode) {
      const teacher = teacherMap.get(rec.attendableId);
      return {
        name: teacher?.name ?? `#${rec.attendableId}`,
        group: teacher?.position || '-',
        mobileSub: teacher?.position || 'Guru',
        photoUrl: teacher?.photoUrl,
      };
    }
    const student = studentMap.get(rec.attendableId);
    const className = student ? classMap.get(student.classId)?.name ?? '-' : '-';
    return {
      name: student?.name ?? `#${rec.attendableId}`,
      group: className,
      mobileSub: `Siswa \u00b7 ${className}`,
      photoUrl: student?.photoUrl,
    };
  };

  return (
    <>
      <Head title="Dashboard" />
      <TopbarLiveStatus />

      <div className="report-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Dashboard</h1>
            <p className="page-subtitle">
              {isWali
                ? 'Ringkasan kehadiran siswa kelas perwalian Anda hari ini.'
                : 'Ringkasan statistik dan aktivitas kehadiran guru serta siswa hari ini.'}
            </p>
          </div>
        </div>

        {todayHoliday && (
          <div className="feedback-card" data-tone="warn" role="status">
            <WarningCircle size={20} weight="fill" aria-hidden="true" />
            <span>
              <strong>Hari Libur: {todayHoliday.name}</strong> — Pemindaian dan Generate Alpa otomatis dinonaktifkan.
            </span>
          </div>
        )}

        <div
          className="stat-strip"
          role="region"
          aria-label={`Ringkasan kehadiran ${isTeacherMode ? 'guru' : isWali ? 'siswa perwalian' : 'siswa'} hari ini`}
        >
          {statCards.map((card) => (
            <article className="stat-card" key={card.key}>
              <div className="stat-top">
                <span className="stat-label">{card.label}</span>
                <span className="stat-icon" data-tone={card.tone}>
                  {card.icon}
                </span>
              </div>
              <div className="stat-value num">{card.value}</div>
            </article>
          ))}
        </div>

        <section className="panel-table" aria-label="Aktivitas Hari Ini">
          <div className="panel-table-head">
            <div>
              <h2 className="panel-table-title">Aktivitas Hari Ini</h2>
            </div>

            <div className="page-actions activity-toolbar">
              {!isWali && (
                <select
                  id="activity-mode"
                  className="control-input activity-type-select"
                  aria-label="Pilih jenis aktivitas"
                  value={mode}
                  onChange={(e) => switchMode(e.target.value as ActivityMode)}
                >
                  <option value="teacher">Guru</option>
                  <option value="student">Siswa</option>
                </select>
              )}
              <search className="field filter-search">
                <input
                  type="search"
                  className="control-input"
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </search>
            </div>
          </div>

          <div
            className="kiosk-feed"
            role="region"
            aria-label={`Daftar aktivitas ${isTeacherMode ? 'guru' : 'siswa'} hari ini`}
          >
            {filteredRecords.length === 0 ? (
              <div className="kiosk-feed-empty">{emptyMessage}</div>
            ) : (
              filteredRecords.map((rec) => {
                const person = resolveRecordDisplay(rec);
                return (
                  <article key={rec.id} className="kiosk-feed-item">
                    <EntityAvatar photoUrl={person.photoUrl} name={person.name} />
                    <div className="kiosk-feed-item-body">
                      <div className="kiosk-feed-item-info">
                        <span className="kiosk-feed-item-name" title={person.name}>
                          {person.name}
                        </span>
                        <span className="kiosk-feed-item-meta" title={person.mobileSub}>
                          {person.mobileSub}
                        </span>
                        {rec.notes && (
                          <span className="kiosk-feed-item-note" title={rec.notes}>
                            {rec.notes}
                          </span>
                        )}
                      </div>
                      <div className="kiosk-feed-item-side">
                        <StatusTag status={rec.status} />
                        <div className="kiosk-feed-item-times num">
                          <span>Masuk: {rec.checkIn ?? '-'}</span>
                          <span>Pulang: {rec.checkOut ?? '-'}</span>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>
    </>
  );
}
