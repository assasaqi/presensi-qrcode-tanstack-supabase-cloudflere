import { CheckCircle, ImageSquare, MapPin, PencilSimple, Plus, Prohibit, ShieldCheck, Trash, UploadSimple } from '@phosphor-icons/react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { DatePickerInput } from '../components/DatePickerInput';
import { NativeDialog } from '../components/NativeDialog';
import { RowActionMenu } from '../components/RowActionMenu';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { Head, useAppForm as useForm, useAppNavigation, usePage } from '../lib/navigation';
import { requestCurrentPosition } from '../services/geolocation';
import { AcademicYear, AttendanceRule, Role, SharedPageProps, Teacher, User } from '../types/attendance';

type SettingsTab = 'school' | 'operational' | 'users' | 'security';
type LegacySettingsTab = 'academic-years' | 'rules' | 'holidays';

interface SettingsProps extends SharedPageProps {
  initialTab: SettingsTab | LegacySettingsTab;
  academicYears: AcademicYear[];
  rules: AttendanceRule[];
  users?: User[];
  teachers?: Teacher[];
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

const WEEKDAYS = [
  { id: 1, label: 'Senin' },
  { id: 2, label: 'Selasa' },
  { id: 3, label: 'Rabu' },
  { id: 4, label: 'Kamis' },
  { id: 5, label: 'Jumat' },
  { id: 6, label: 'Sabtu' },
  { id: 7, label: 'Minggu' },
];

const TAB_ROUTES: Record<SettingsTab, string> = {
  school: '/settings/school',
  operational: '/settings/operational',
  users: '/settings/users',
  security: '/settings/security',
};

// Tahun Ajaran & Aturan Jam kini tergabung ke dalam tab Operasional.
const normalizeTab = (raw: string | undefined): SettingsTab => {
  if (raw === 'academic-years' || raw === 'rules') return 'operational';
  if (raw === 'school' || raw === 'operational' || raw === 'users' || raw === 'security') return raw;
  return 'school';
};

const ROLE_LABELS: Record<Role, string> = {
  admin: 'Super Admin',
  piket: 'Petugas Piket',
  wali_kelas: 'Wali Kelas',
  guru: 'Guru',
  kepala_madrasah: 'Kepala Madrasah',
};

const isTeacherRole = (role: Role): boolean => role === 'guru' || role === 'wali_kelas';

// Username akun guru mengikuti PegID (kolom NIP di data guru), atau NUPTK bila PegID kosong.
const teacherPegId = (teacher: Teacher): string => (teacher.nip || teacher.nuptk || '').trim();

export default function SettingsPage() {
  const { props } = usePage<SettingsProps>();
  const { navigate, mutate } = useAppNavigation();
  const { auth, schoolSetting, initialTab, academicYears, rules, users = [], teachers = [] } = props;

  const [tab, setTab] = useState<SettingsTab>(() => normalizeTab(initialTab || 'school'));
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AttendanceRule | null>(null);
  const [yearModalOpen, setYearModalOpen] = useState(false);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [yearSort, setYearSort] = useState<SortState<'name' | 'semester' | 'period' | 'status'>>(null);
  const [ruleSort, setRuleSort] = useState<
    SortState<'target' | 'day' | 'checkIn' | 'tolerance' | 'cutoff' | 'checkOut'>
  >(null);
  const [userSort, setUserSort] = useState<SortState<'name' | 'username' | 'role' | 'pin' | 'status'>>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const sortedAcademicYears = useMemo(
    () =>
      sortRows(academicYears, yearSort, (y, key) => {
        switch (key) {
          case 'name':
            return y.name;
          case 'semester':
            return y.semester;
          case 'period':
            return y.startDate;
          case 'status':
            return y.isActive ? 'Aktif' : 'Arsip';
        }
      }),
    [academicYears, yearSort],
  );

  const sortedRules = useMemo(
    () =>
      sortRows(rules, ruleSort, (r, key) => {
        switch (key) {
          case 'target':
            return r.targetType === 'teacher' ? 'Guru' : 'Siswa';
          case 'day':
            return r.dayOfWeek ?? 0;
          case 'checkIn':
            return r.checkInTime;
          case 'tolerance':
            return r.lateToleranceMinutes;
          case 'cutoff':
            return r.checkInCutoffTime;
          case 'checkOut':
            return r.checkOutStartTime;
        }
      }),
    [rules, ruleSort],
  );

  const sortedUsers = useMemo(
    () =>
      sortRows(users, userSort, (u, key) => {
        switch (key) {
          case 'name':
            return u.name;
          case 'username':
            return u.username;
          case 'role':
            return ROLE_LABELS[u.role];
          case 'pin':
            return u.hasKioskPin ? 'Diatur' : 'Belum diatur';
          case 'status':
            return u.isActive ? 'Aktif' : 'Nonaktif';
        }
      }),
    [users, userSort],
  );
  const ruleSavedRef = useRef(false);

  useEffect(() => {
    setTab(normalizeTab(initialTab || 'school'));
  }, [initialTab]);

  const switchTab = (next: SettingsTab) => {
    setTab(next);
    void navigate(TAB_ROUTES[next], { replace: true });
  };

  const profileForm = useForm({
    section: 'profile',
    name: schoolSetting?.name ?? '',
    npsn: schoolSetting?.npsn ?? '',
    address: schoolSetting?.address ?? '',
    principal_name: schoolSetting?.principalName ?? '',
    principal_nip: schoolSetting?.principalNip ?? '',
  });

  const operationalForm = useForm({
    section: 'operational',
    timezone: schoolSetting?.timezone ?? 'Asia/Jakarta',
    operational_days: schoolSetting?.operationalDays ?? [1, 2, 3, 4, 5],
    scan_cooldown_minutes: schoolSetting?.scanCooldownMinutes ?? 5,
  });

  const ruleForm = useForm({
    target_type: 'student' as 'student' | 'teacher',
    day_of_week: '' as string,
    check_in_time: '07:00',
    late_tolerance_minutes: 15,
    check_in_cutoff_time: '10:30',
    check_out_start_time: '13:30',
  });

  const locationForm = useForm({
    section: 'location',
    picket_location_enabled: Boolean(schoolSetting?.picketLocationEnabled),
    location_latitude:
      schoolSetting?.locationLatitude !== null && schoolSetting?.locationLatitude !== undefined
        ? String(schoolSetting.locationLatitude)
        : '',
    location_longitude:
      schoolSetting?.locationLongitude !== null && schoolSetting?.locationLongitude !== undefined
        ? String(schoolSetting.locationLongitude)
        : '',
    location_radius_meters: String(schoolSetting?.locationRadiusMeters ?? 100),
  });

  const recaptchaForm = useForm({
    section: 'recaptcha',
    recaptcha_enabled: Boolean(schoolSetting?.recaptchaEnabled),
    recaptcha_site_key: schoolSetting?.recaptchaSiteKey ?? '',
    recaptcha_secret_key: '',
  });

  useEffect(() => {
    if (!schoolSetting) return;
    profileForm.setData({
      section: 'profile',
      name: schoolSetting.name ?? '',
      npsn: schoolSetting.npsn ?? '',
      address: schoolSetting.address ?? '',
      principal_name: schoolSetting.principalName ?? '',
      principal_nip: schoolSetting.principalNip ?? '',
    });
    operationalForm.setData({
      section: 'operational',
      timezone: schoolSetting.timezone ?? 'Asia/Jakarta',
      operational_days: schoolSetting.operationalDays ?? [1, 2, 3, 4, 5],
      scan_cooldown_minutes: schoolSetting.scanCooldownMinutes ?? 5,
    });
    locationForm.setData({
      section: 'location',
      picket_location_enabled: Boolean(schoolSetting.picketLocationEnabled),
      location_latitude:
        schoolSetting.locationLatitude !== null && schoolSetting.locationLatitude !== undefined
          ? String(schoolSetting.locationLatitude)
          : '',
      location_longitude:
        schoolSetting.locationLongitude !== null && schoolSetting.locationLongitude !== undefined
          ? String(schoolSetting.locationLongitude)
          : '',
      location_radius_meters: String(schoolSetting.locationRadiusMeters ?? 100),
    });
    recaptchaForm.setData((prev) => ({
      ...prev,
      section: 'recaptcha',
      recaptcha_enabled: Boolean(schoolSetting.recaptchaEnabled),
      recaptcha_site_key: schoolSetting.recaptchaSiteKey ?? '',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolSetting]);

  const yearForm = useForm({
    name: '2026/2027',
    semester: 'genap' as 'ganjil' | 'genap',
    start_date: '2027-01-04',
    end_date: '2027-06-19',
    is_active: false,
  });

  const userForm = useForm({
    name: '',
    username: '',
    role: 'piket' as Role,
    teacher_id: '',
    password: '',
    kiosk_pin: '',
  });

  const userNeedsTeacher = isTeacherRole(userForm.data.role);
  const selectedTeacher = teachers.find((t) => String(t.id) === userForm.data.teacher_id) ?? null;
  const selectedTeacherPegId = selectedTeacher ? teacherPegId(selectedTeacher) : '';
  const linkedTeacherIds = new Set(
    users
      .filter((u) => u.id !== editingUser?.id && u.teacherId != null)
      .map((u) => Number(u.teacherId)),
  );

  const toggleDay = (dayId: number) => {
    const exists = operationalForm.data.operational_days.includes(dayId);
    const next = exists
      ? operationalForm.data.operational_days.filter((d) => d !== dayId)
      : [...operationalForm.data.operational_days, dayId].sort((a, b) => a - b);
    if (next.length > 0) {
      operationalForm.setData('operational_days', next);
    }
  };

  const handleLogoUpload = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    void mutate(
      'POST',
      '/settings/school/logo',
      { logo: file },
      {
        forceFormData: true,
        onFinish: () => {
          setUploadingLogo(false);
          input.value = '';
        },
      },
    );
  };

  const openRuleCreate = () => {
    setEditingRule(null);
    ruleSavedRef.current = false;
    ruleForm.clearErrors();
    ruleForm.setData({
      target_type: 'student',
      day_of_week: '',
      check_in_time: '07:00',
      late_tolerance_minutes: 15,
      check_in_cutoff_time: '10:30',
      check_out_start_time: '13:30',
    });
    operationalForm.clearErrors();
    operationalForm.setData({
      section: 'operational',
      timezone: schoolSetting?.timezone ?? 'Asia/Jakarta',
      operational_days: schoolSetting?.operationalDays ?? [1, 2, 3, 4, 5],
      scan_cooldown_minutes: schoolSetting?.scanCooldownMinutes ?? 5,
    });
    setRuleModalOpen(true);
  };

  const openRuleEdit = (rule: AttendanceRule) => {
    setEditingRule(rule);
    ruleForm.clearErrors();
    ruleForm.setData({
      target_type: rule.targetType,
      day_of_week: rule.dayOfWeek !== null ? String(rule.dayOfWeek) : '',
      check_in_time: rule.checkInTime.slice(0, 5),
      late_tolerance_minutes: rule.lateToleranceMinutes,
      check_in_cutoff_time: rule.checkInCutoffTime.slice(0, 5),
      check_out_start_time: rule.checkOutStartTime.slice(0, 5),
    });
    setRuleModalOpen(true);
  };

  const openUserCreate = () => {
    setEditingUser(null);
    userForm.clearErrors();
    userForm.setData({
      name: '',
      username: '',
      role: 'piket',
      teacher_id: '',
      password: '',
      kiosk_pin: '',
    });
    setUserModalOpen(true);
  };

  const openUserEdit = (u: User) => {
    const linkedTeacher =
      isTeacherRole(u.role) && u.teacherId
        ? teachers.find((t) => t.id === Number(u.teacherId)) ?? null
        : null;
    setEditingUser(u);
    userForm.clearErrors();
    userForm.setData({
      name: linkedTeacher ? linkedTeacher.name : u.name,
      username: linkedTeacher ? teacherPegId(linkedTeacher) : u.username,
      role: u.role,
      teacher_id: u.teacherId ? String(u.teacherId) : '',
      password: '',
      kiosk_pin: '',
    });
    setUserModalOpen(true);
  };

  const handleUserRoleChange = (nextRole: Role) => {
    const wasTeacher = isTeacherRole(userForm.data.role);
    const willTeacher = isTeacherRole(nextRole);

    userForm.setData({
      ...userForm.data,
      role: nextRole,
      teacher_id: '',
      name: willTeacher || wasTeacher ? '' : userForm.data.name,
      username: willTeacher || wasTeacher ? '' : userForm.data.username,
    });
  };

  const handleUserTeacherChange = (teacherId: string) => {
    const teacher = teachers.find((t) => String(t.id) === teacherId) ?? null;
    userForm.setData({
      ...userForm.data,
      teacher_id: teacherId,
      name: teacher ? teacher.name : '',
      username: teacher ? teacherPegId(teacher) : '',
    });
  };

  const submitProfile = (e: FormEvent) => {
    e.preventDefault();
    profileForm.put('/settings/school', { preserveScroll: true });
  };

  const submitRule = (e: FormEvent) => {
    e.preventDefault();

    if (editingRule) {
      ruleForm.post('/attendance-rules', {
        preserveScroll: true,
        onSuccess: () => setRuleModalOpen(false),
      });
      return;
    }

    // Saat menambah aturan, parameter operasional ikut disimpan.
    const cooldown = Number(operationalForm.data.scan_cooldown_minutes);
    if (!Number.isFinite(cooldown) || cooldown < 1 || cooldown > 60) {
      operationalForm.setError('scan_cooldown_minutes', 'Cooldown scan ganda harus antara 1 sampai 60 menit.');
      return;
    }
    operationalForm.clearErrors();

    const saveOperational = () => {
      operationalForm.put('/settings/school', {
        preserveScroll: true,
        onSuccess: () => {
          ruleSavedRef.current = false;
          setRuleModalOpen(false);
        },
      });
    };

    // Aturan sudah tersimpan tetapi operasional gagal: cukup ulangi simpan operasional.
    if (ruleSavedRef.current) {
      saveOperational();
      return;
    }

    ruleForm.post('/attendance-rules', {
      preserveScroll: true,
      onSuccess: () => {
        ruleSavedRef.current = true;
        saveOperational();
      },
      onError: () => {
        ruleSavedRef.current = false;
      },
    });
  };

  const submitLocation = (e: FormEvent) => {
    e.preventDefault();
    locationForm.put('/settings/school', { preserveScroll: true });
  };

  const handleCaptureGps = async () => {
    setGpsLoading(true);
    setGpsError(null);
    try {
      const coords = await requestCurrentPosition();
      locationForm.setData({
        ...locationForm.data,
        location_latitude: String(coords.latitude),
        location_longitude: String(coords.longitude),
      });
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'Gagal membaca GPS.');
    } finally {
      setGpsLoading(false);
    }
  };

  const submitRecaptcha = (e: FormEvent) => {
    e.preventDefault();
    recaptchaForm.put('/settings/school', {
      preserveScroll: true,
      onSuccess: () => recaptchaForm.setData('recaptcha_secret_key', ''),
    });
  };

  const submitYear = (e: FormEvent) => {
    e.preventDefault();
    yearForm.post('/academic-years', {
      preserveScroll: true,
      onSuccess: () => setYearModalOpen(false),
    });
  };

  const submitUser = (e: FormEvent) => {
    e.preventDefault();
    if (editingUser) {
      userForm.put(`/users/${editingUser.id}`, {
        preserveScroll: true,
        onSuccess: () => setUserModalOpen(false),
      });
    } else {
      userForm.post('/users', {
        preserveScroll: true,
        onSuccess: () => setUserModalOpen(false),
      });
    }
  };

  return (
    <>
      <Head title="Pengaturan" />

      <div className="report-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Pengaturan Sistem</h1>
          </div>
        </div>

        <div className="tablist" role="tablist" aria-label="Kategori Pengaturan">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'school'}
            onClick={() => switchTab('school')}
          >
            Profil Sekolah
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'operational'}
            onClick={() => switchTab('operational')}
          >
            Operasional
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'users'}
            onClick={() => switchTab('users')}
          >
            Akun &amp; PIN Pemindai QR
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={tab === 'security'}
            onClick={() => switchTab('security')}
          >
            Keamanan &amp; Lokasi
          </button>
        </div>

        {tab === 'school' && (
          <div className="school-profile-layout">
            <section className="panel school-profile-media" aria-label="Logo Sekolah">
              <div>
                <h2 className="panel-title panel-title-tight">Logo Sekolah</h2>
                <div className="cell-sub">Kop surat PDF</div>
              </div>
              <div className="school-profile-logo">
                {schoolSetting?.logoUrl ? (
                  <img
                    src={schoolSetting.logoUrl}
                    alt={`Logo ${schoolSetting.name}`}
                  />
                ) : (
                  <div className="school-profile-logo-empty">
                    <ImageSquare size={40} className="icon-pink" aria-hidden="true" />
                    <span>Belum ada logo</span>
                  </div>
                )}
              </div>
              <div className="cell-sub">Format PNG, JPG, atau WebP maksimal 2 MB</div>
              {props.errors?.logo && <div className="error-msg">{props.errors.logo}</div>}

              <div className="school-profile-media-actions">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="visually-hidden"
                  onChange={(e) => handleLogoUpload(e.currentTarget)}
                />
                <button
                  type="button"
                  className="btn btn-tonal"
                  disabled={uploadingLogo}
                  onClick={() => logoInputRef.current?.click()}
                >
                  <md-ripple />
                  <UploadSimple size={18} className="icon-teal" aria-hidden="true" />
                  <span>{uploadingLogo ? 'Mengunggah...' : 'Unggah Logo'}</span>
                </button>
                {schoolSetting?.logoUrl && (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() =>
                      setConfirmState({
                        title: 'Hapus Logo Sekolah',
                        message: 'Logo sekolah akan dihapus dari kop surat PDF. Anda dapat mengunggah ulang kapan saja.',
                        confirmLabel: 'Hapus Logo',
                        danger: true,
                        onConfirm: () => void mutate('DELETE', '/settings/school/logo'),
                      })
                    }
                  >
                    <Trash size={15} aria-hidden="true" />
                    <span>Hapus</span>
                  </button>
                )}
              </div>
            </section>

            <form onSubmit={submitProfile} className="panel school-profile-body" aria-label="Identitas Sekolah dan Kop Surat">
              <div>
                <h2 className="panel-title panel-title-tight">Identitas Sekolah &amp; Kop Laporan</h2>
                <div className="cell-sub">Ditampilkan pada aplikasi dan kepala surat ekspor PDF</div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label htmlFor="sch-name">Nama Sekolah</label>
                  <input
                    id="sch-name"
                    type="text"
                    className="control-input"
                    value={profileForm.data.name}
                    onChange={(e) => profileForm.setData('name', e.target.value)}
                    required
                  />
                  {profileForm.errors.name && <span className="error-msg">{profileForm.errors.name}</span>}
                </div>
                <div className="field">
                  <label htmlFor="sch-npsn">NPSN</label>
                  <input
                    id="sch-npsn"
                    type="text"
                    className="control-input mono"
                    value={profileForm.data.npsn}
                    onChange={(e) => profileForm.setData('npsn', e.target.value)}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="sch-addr">Alamat Sekolah</label>
                <input
                  id="sch-addr"
                  type="text"
                  className="control-input"
                  value={profileForm.data.address}
                  onChange={(e) => profileForm.setData('address', e.target.value)}
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label htmlFor="sch-kepsek">Nama Kepala Sekolah</label>
                  <input
                    id="sch-kepsek"
                    type="text"
                    className="control-input"
                    value={profileForm.data.principal_name}
                    onChange={(e) => profileForm.setData('principal_name', e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sch-nip">PegID Kepala Sekolah</label>
                  <input
                    id="sch-nip"
                    type="text"
                    className="control-input mono"
                    value={profileForm.data.principal_nip}
                    onChange={(e) => profileForm.setData('principal_nip', e.target.value)}
                  />
                </div>
              </div>

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={profileForm.processing}>
                  <md-ripple />
                  <span>{profileForm.processing ? 'Menyimpan...' : 'Simpan Profil Sekolah'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'operational' && (
          <div className="settings-ops-stack">
            <section className="panel-table" aria-label="Daftar Tahun Ajaran">
              <div className="panel-table-head">
                <div>
                  <h2 className="panel-table-title">Daftar Tahun Ajaran</h2>
                  <div className="panel-table-meta">Menentukan rombongan belajar aktif dan cakupan Wali Kelas</div>
                </div>
                <button type="button" className="btn btn-primary" onClick={() => setYearModalOpen(true)}>
                  <md-ripple />
                  <Plus size={18} aria-hidden="true" />
                  <span>Tambah Tahun Ajaran</span>
                </button>
              </div>
              <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel tahun ajaran">
                <table>
                  <thead>
                      <tr>
                      <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                      <SortableTh label="Tahun Ajaran" sortKey="name" sort={yearSort} onToggle={(k) => setYearSort((s) => nextSort(s, k))} style={{ minInlineSize: '9.5rem' }} />
                      <SortableTh label="Semester" sortKey="semester" sort={yearSort} onToggle={(k) => setYearSort((s) => nextSort(s, k))} style={{ minInlineSize: '7rem' }} />
                      <SortableTh label="Periode" sortKey="period" sort={yearSort} onToggle={(k) => setYearSort((s) => nextSort(s, k))} style={{ minInlineSize: '13rem' }} />
                      <SortableTh label="Status" sortKey="status" sort={yearSort} onToggle={(k) => setYearSort((s) => nextSort(s, k))} style={{ minInlineSize: '6.5rem' }} />
                      <th scope="col" style={{ textAlign: 'right', minInlineSize: '6rem' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedAcademicYears.map((y, idx) => (
                      <tr key={y.id}>
                        <td className="num">{idx + 1}</td>
                        <td className="num" style={{ fontWeight: 700 }}>{y.name}</td>
                        <td>{y.semester === 'genap' ? 'Genap' : 'Ganjil'}</td>
                        <td className="num">{y.startDate} s.d. {y.endDate}</td>
                        <td>
                          <span className="status-tag" data-tone={y.isActive ? 'ok' : 'neutral'}>
                            {y.isActive ? 'Aktif' : 'Arsip'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {!y.isActive ? (
                            <RowActionMenu
                              ariaLabel={`Aksi tahun ajaran ${y.name}`}
                              actions={[
                                {
                                  key: 'activate',
                                  label: 'Aktifkan',
                                  title: `Aktifkan ${y.name} (${y.semester === 'genap' ? 'Genap' : 'Ganjil'})`,
                                  iconOnly: true,
                                  icon: <CheckCircle size={14} aria-hidden="true" />,
                                  onClick: () =>
                                    setConfirmState({
                                      title: 'Aktifkan Tahun Ajaran',
                                      message: `Ubah periode aktif menjadi ${y.name} (${y.semester === 'genap' ? 'Genap' : 'Ganjil'})? Rombel aktif dan cakupan Wali Kelas akan mengikuti periode ini.`,
                                      confirmLabel: 'Aktifkan Periode',
                                      onConfirm: () => void mutate('POST', `/academic-years/${y.id}/activate`, {}),
                                    }),
                                },
                              ]}
                            />
                          ) : (
                            <span className="cell-sub">Sedang aktif</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>


            <section className="panel-table" aria-label="Aturan Jam Presensi">
              <div className="panel-table-head">
                <div>
                  <h2 className="panel-table-title">Aturan Jam Masuk &amp; Pulang</h2>
                  <div className="panel-table-meta">Aturan harian atau khusus hari tertentu (misalnya Jumat)</div>
                </div>
                <button type="button" className="btn btn-primary" onClick={openRuleCreate}>
                  <md-ripple />
                  <Plus size={18} aria-hidden="true" />
                  <span>Tambah Aturan</span>
                </button>
              </div>
              <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel aturan jam presensi">
                <table>
                  <thead>
                    <tr>
                      <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                      <SortableTh label="Sasaran" sortKey="target" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '6.5rem' }} />
                      <SortableTh label="Berlaku Pada" sortKey="day" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '9rem' }} />
                      <SortableTh label="Masuk" sortKey="checkIn" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '5.5rem' }} />
                      <SortableTh label="Toleransi" sortKey="tolerance" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '6.5rem' }} />
                      <SortableTh label="Batas Masuk" sortKey="cutoff" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                      <SortableTh label="Mulai Pulang" sortKey="checkOut" sort={ruleSort} onToggle={(k) => setRuleSort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                      <th scope="col" style={{ textAlign: 'right', minInlineSize: '6rem' }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRules.map((r, idx) => {
                      const dayLabel = r.dayOfWeek
                        ? `Khusus ${WEEKDAYS.find((d) => d.id === r.dayOfWeek)?.label ?? r.dayOfWeek}`
                        : 'Default Harian';
                      return (
                        <tr key={r.id}>
                          <td className="num">{idx + 1}</td>
                          <td>
                            <span className="status-tag" data-tone={r.targetType === 'teacher' ? 'info' : 'neutral'}>
                              {r.targetType === 'teacher' ? 'Guru' : 'Siswa'}
                            </span>
                          </td>
                          <td style={{ fontWeight: 500 }}>{dayLabel}</td>
                          <td className="num">{r.checkInTime}</td>
                          <td className="num">{r.lateToleranceMinutes} menit</td>
                          <td className="num">{r.checkInCutoffTime}</td>
                          <td className="num">{r.checkOutStartTime}</td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <RowActionMenu
                              ariaLabel={`Aksi aturan jam ${r.targetType === 'teacher' ? 'Guru' : 'Siswa'} ${dayLabel}`}
                              actions={[
                                {
                                  key: 'edit',
                                  label: 'Edit',
                                  iconOnly: true,
                                  icon: <PencilSimple size={14} aria-hidden="true" />,
                                  onClick: () => openRuleEdit(r),
                                },
                                {
                                  key: 'delete',
                                  label: 'Hapus',
                                  iconOnly: true,
                                  tone: 'danger',
                                  icon: <Trash size={14} aria-hidden="true" />,
                                  onClick: () =>
                                    setConfirmState({
                                      title: 'Hapus Aturan Jam',
                                      message: `Yakin ingin menghapus aturan jam ${r.targetType === 'teacher' ? 'Guru' : 'Siswa'} (${dayLabel})?`,
                                      confirmLabel: 'Hapus Aturan',
                                      danger: true,
                                      onConfirm: () => void mutate('DELETE', `/attendance-rules/${r.id}`),
                                    }),
                                },
                              ]}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {tab === 'users' && (
          <section className="panel-table" aria-label="Manajemen Akun dan PIN Pemindai QR">
            <div className="panel-table-head">
              <div>
                <h2 className="panel-table-title">Akun Pengguna &amp; PIN Pemindai QR</h2>
                <div className="panel-table-meta">Kelola akun Super Admin, Petugas Piket, Wali Kelas, dan PIN keluar Pemindai QR</div>
              </div>
              <button type="button" className="btn btn-primary" onClick={openUserCreate}>
                <md-ripple />
                <Plus size={18} aria-hidden="true" />
                <span>Tambah Akun</span>
              </button>
            </div>
            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel akun pengguna">
              <table>
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <SortableTh label="Nama" sortKey="name" sort={userSort} onToggle={(k) => setUserSort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                    <SortableTh label="Nama Pengguna" sortKey="username" sort={userSort} onToggle={(k) => setUserSort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem' }} />
                    <SortableTh label="Peran" sortKey="role" sort={userSort} onToggle={(k) => setUserSort((s) => nextSort(s, k))} style={{ minInlineSize: '8.5rem' }} />
                    <SortableTh label="PIN Pemindai QR" sortKey="pin" sort={userSort} onToggle={(k) => setUserSort((s) => nextSort(s, k))} style={{ minInlineSize: '9rem' }} />
                    <SortableTh label="Status" sortKey="status" sort={userSort} onToggle={(k) => setUserSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <th scope="col" style={{ textAlign: 'right', minInlineSize: '6rem' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedUsers.map((u, idx) => {
                    const isSelf = auth.user?.id === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="num">{idx + 1}</td>
                        <td className="cell-wrap" style={{ fontWeight: 600 }}>
                          <span className="cell-two-lines" title={`${u.name}${isSelf ? ' (Anda)' : ''}`}>
                            {u.name}
                            {isSelf && <span className="cell-sub"> (Anda)</span>}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: '0.8rem' }}>{u.username}</td>
                        <td>
                          <span className="status-tag" data-tone={u.role === 'admin' ? 'info' : 'neutral'}>
                            {ROLE_LABELS[u.role]}
                          </span>
                        </td>
                        <td>
                          <span className="status-tag" data-tone={u.hasKioskPin ? 'ok' : 'neutral'}>
                            {u.hasKioskPin ? 'Diatur' : 'Belum diatur'}
                          </span>
                        </td>
                        <td>
                          <span className="status-tag" data-tone={u.isActive ? 'ok' : 'err'}>
                            {u.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <RowActionMenu
                            ariaLabel={`Aksi akun ${u.name}`}
                            actions={[
                              {
                                key: 'edit',
                                label: 'Edit',
                                iconOnly: true,
                                icon: <PencilSimple size={14} aria-hidden="true" />,
                                onClick: () => openUserEdit(u),
                              },
                              ...(!isSelf
                                ? [
                                    {
                                      key: 'toggle',
                                      label: u.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                      iconOnly: true,
                                      icon: u.isActive ? (
                                        <Prohibit size={14} aria-hidden="true" />
                                      ) : (
                                        <CheckCircle size={14} aria-hidden="true" />
                                      ),
                                      onClick: () =>
                                        setConfirmState({
                                          title: u.isActive ? 'Nonaktifkan Akun' : 'Aktifkan Akun',
                                          message: u.isActive
                                            ? `Nonaktifkan akun ${u.name}? Pengguna ini tidak dapat masuk ke sistem sampai diaktifkan kembali.`
                                            : `Aktifkan kembali akun ${u.name}?`,
                                          confirmLabel: u.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                          danger: u.isActive,
                                          onConfirm: () => void mutate('POST', `/users/${u.id}/toggle-active`, {}),
                                        }),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'security' && (
          <div className="settings-ops-stack">
            <form onSubmit={submitLocation} className="panel" aria-label="Lokasi Presensi Petugas Piket">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <MapPin size={20} className="icon-teal" aria-hidden="true" />
                <h2 className="panel-title panel-title-tight">Lokasi Presensi Petugas Piket (Geofencing)</h2>
              </div>
              <div className="cell-sub" style={{ marginBottom: '1rem' }}>
                Jika diaktifkan, Petugas Piket hanya dapat memindai QR ketika berada di dalam radius koordinat madrasah.
              </div>

              <div className="form-stack">
                <label className="checkbox-pill" style={{ justifySelf: 'start' }}>
                  <input
                    type="checkbox"
                    checked={locationForm.data.picket_location_enabled}
                    onChange={(e) => locationForm.setData('picket_location_enabled', e.target.checked)}
                  />
                  <span>Wajibkan validasi GPS untuk Petugas Piket</span>
                </label>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="loc-lat">Garis Lintang (Latitude)</label>
                    <input
                      id="loc-lat"
                      type="text"
                      className="control-input num"
                      placeholder="-6.2000000"
                      value={locationForm.data.location_latitude}
                      onChange={(e) => locationForm.setData('location_latitude', e.target.value)}
                    />
                    {locationForm.errors.location_latitude && (
                      <span className="error-msg">{locationForm.errors.location_latitude}</span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="loc-lng">Garis Bujur (Longitude)</label>
                    <input
                      id="loc-lng"
                      type="text"
                      className="control-input num"
                      placeholder="106.8166667"
                      value={locationForm.data.location_longitude}
                      onChange={(e) => locationForm.setData('location_longitude', e.target.value)}
                    />
                    {locationForm.errors.location_longitude && (
                      <span className="error-msg">{locationForm.errors.location_longitude}</span>
                    )}
                  </div>
                </div>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="loc-radius">Radius Toleransi (meter)</label>
                    <input
                      id="loc-radius"
                      type="number"
                      min={10}
                      max={5000}
                      className="control-input num"
                      value={locationForm.data.location_radius_meters}
                      onChange={(e) => locationForm.setData('location_radius_meters', e.target.value)}
                    />
                    {locationForm.errors.location_radius_meters && (
                      <span className="error-msg">{locationForm.errors.location_radius_meters}</span>
                    )}
                  </div>
                  <div className="field" style={{ alignSelf: 'end' }}>
                    <button
                      type="button"
                      className="btn btn-tonal"
                      disabled={gpsLoading}
                      onClick={() => void handleCaptureGps()}
                    >
                      <MapPin size={16} className="icon-teal" aria-hidden="true" />
                      <span>{gpsLoading ? 'Membaca GPS...' : 'Ambil Koordinat Saat Ini'}</span>
                    </button>
                  </div>
                </div>

                {gpsError && <span className="error-msg">{gpsError}</span>}

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={locationForm.processing}>
                    <span>{locationForm.processing ? 'Menyimpan...' : 'Simpan Pengaturan Lokasi'}</span>
                  </button>
                </div>
              </div>
            </form>

            <form onSubmit={submitRecaptcha} className="panel" aria-label="Pengaturan Cloudflare Turnstile">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <ShieldCheck size={20} className="icon-indigo" aria-hidden="true" />
                <h2 className="panel-title panel-title-tight">Cloudflare Turnstile (Halaman Masuk)</h2>
              </div>
              <div className="cell-sub" style={{ marginBottom: '1rem' }}>
                Melindungi halaman masuk dari percobaan brute-force dan bot otomatis tanpa teka-teki gambar.
              </div>

              <div className="form-stack">
                <label className="checkbox-pill" style={{ justifySelf: 'start' }}>
                  <input
                    type="checkbox"
                    checked={recaptchaForm.data.recaptcha_enabled}
                    onChange={(e) => recaptchaForm.setData('recaptcha_enabled', e.target.checked)}
                  />
                  <span>Aktifkan Cloudflare Turnstile saat login</span>
                </label>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="rc-site">Site Key Turnstile</label>
                    <input
                      id="rc-site"
                      type="text"
                      className="control-input mono"
                      placeholder="0x4AAAAAAA..."
                      value={recaptchaForm.data.recaptcha_site_key}
                      onChange={(e) => recaptchaForm.setData('recaptcha_site_key', e.target.value)}
                    />
                    {recaptchaForm.errors.recaptcha_site_key && (
                      <span className="error-msg">{recaptchaForm.errors.recaptcha_site_key}</span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="rc-secret">
                      Secret Key Turnstile {schoolSetting?.hasRecaptchaSecret ? '(tersimpan; isi untuk mengganti)' : ''}
                    </label>
                    <input
                      id="rc-secret"
                      type="password"
                      className="control-input mono"
                      placeholder={schoolSetting?.hasRecaptchaSecret ? '••••••••••••' : 'Masukkan Secret Key Turnstile'}
                      value={recaptchaForm.data.recaptcha_secret_key}
                      onChange={(e) => recaptchaForm.setData('recaptcha_secret_key', e.target.value)}
                      autoComplete="off"
                    />
                    {recaptchaForm.errors.recaptcha_secret_key && (
                      <span className="error-msg">{recaptchaForm.errors.recaptcha_secret_key}</span>
                    )}
                  </div>
                </div>

                <div className="form-actions">
                  <button type="submit" className="btn btn-primary" disabled={recaptchaForm.processing}>
                    <span>{recaptchaForm.processing ? 'Menyimpan...' : 'Simpan Pengaturan Turnstile'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>

      <NativeDialog
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUser ? 'Edit Akun Pengguna' : 'Tambah Akun Pengguna Baru'}
      >
        <form onSubmit={submitUser}>
          <div className="form-stack">
            <div className="form-section">
              <div className="form-section-title">Informasi Akun</div>
              <div className="field">
                <label htmlFor="usr-role">Peran</label>
                <select
                  id="usr-role"
                  className="control-input"
                  value={userForm.data.role}
                  disabled={editingUser !== null && editingUser.id === auth.user?.id}
                  onChange={(e) => handleUserRoleChange(e.target.value as Role)}
                >
                  <option value="admin">Super Admin</option>
                  <option value="piket">Petugas Piket</option>
                  <option value="kepala_madrasah">Kepala Madrasah</option>
                  <option value="wali_kelas">Wali Kelas</option>
                  <option value="guru">Guru</option>
                </select>
              </div>

              {userNeedsTeacher ? (
                <div className="field">
                  <label htmlFor="usr-teacher">Data Guru</label>
                  <select
                    id="usr-teacher"
                    className="control-input"
                    value={userForm.data.teacher_id}
                    onChange={(e) => handleUserTeacherChange(e.target.value)}
                    required
                  >
                    <option value="">-- Pilih Guru dari Data Master --</option>
                    {teachers.map((t) => {
                      const linkedElsewhere = linkedTeacherIds.has(t.id);
                      const inactive = t.isActive === false;
                      const identifier = t.nip || t.nuptk;
                      return (
                        <option
                          key={t.id}
                          value={String(t.id)}
                          disabled={linkedElsewhere || (inactive && String(t.id) !== userForm.data.teacher_id)}
                        >
                          {t.name}
                          {identifier ? ` — ${t.nip ? 'PegID' : 'NUPTK'} ${identifier}` : ''}
                          {linkedElsewhere ? ' (sudah punya akun)' : inactive ? ' (nonaktif)' : ''}
                        </option>
                      );
                    })}
                  </select>
                  {userForm.errors.teacher_id && <span className="error-msg">{userForm.errors.teacher_id}</span>}
                </div>
              ) : (
                <div className="field">
                  <label htmlFor="usr-name">Nama Lengkap</label>
                  <input
                    id="usr-name"
                    type="text"
                    className="control-input"
                    value={userForm.data.name}
                    onChange={(e) => userForm.setData('name', e.target.value)}
                    required
                  />
                  {userForm.errors.name && <span className="error-msg">{userForm.errors.name}</span>}
                </div>
              )}

              <div className="field">
                <label htmlFor="usr-username">Nama Pengguna</label>
                <input
                  id="usr-username"
                  type="text"
                  className="control-input mono"
                  placeholder={userNeedsTeacher ? 'Terisi otomatis dari PegID guru' : 'Contoh: 50202062186002'}
                  value={userForm.data.username}
                  onChange={(e) => userForm.setData('username', e.target.value)}
                  readOnly={userNeedsTeacher}
                  autoComplete="off"
                  required
                />
                {userForm.errors.username ? (
                  <span className="error-msg">{userForm.errors.username}</span>
                ) : userNeedsTeacher && selectedTeacher && !selectedTeacherPegId ? (
                  <span className="error-msg">Guru ini belum memiliki PegID di Data Master → Guru.</span>
                ) : null}
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title">Keamanan Akun</div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="usr-pass">
                    Kata Sandi {editingUser ? '(kosongkan jika tidak diubah)' : '(min. 6 karakter)'}
                  </label>
                  <input
                    id="usr-pass"
                    type="password"
                    className="control-input"
                    value={userForm.data.password}
                    onChange={(e) => userForm.setData('password', e.target.value)}
                    required={!editingUser}
                    minLength={6}
                  />
                  {userForm.errors.password && <span className="error-msg">{userForm.errors.password}</span>}
                </div>
                <div className="field">
                  <label htmlFor="usr-pin">
                    PIN Pemindai QR {editingUser ? '(opsional / ganti)' : '(min. 4 digit, opsional)'}
                  </label>
                  <input
                    id="usr-pin"
                    type="password"
                    className="control-input mono"
                    placeholder="4–16 karakter"
                    value={userForm.data.kiosk_pin}
                    onChange={(e) => userForm.setData('kiosk_pin', e.target.value)}
                    minLength={4}
                    maxLength={16}
                    inputMode="numeric"
                  />
                  {userForm.errors.kiosk_pin && <span className="error-msg">{userForm.errors.kiosk_pin}</span>}
                </div>
              </div>
            </div>
          </div>

          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setUserModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={userForm.processing}>
              <span>{userForm.processing ? 'Menyimpan...' : 'Simpan Akun'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRule ? 'Edit Aturan' : 'Tambah Aturan'}
      >
        <form onSubmit={submitRule}>
          <div className="form-stack-compact">
            <div className="grid-2">
              <div className="field">
                <label htmlFor="rl-target">Sasaran</label>
                <select
                  id="rl-target"
                  className="control-input"
                  value={ruleForm.data.target_type}
                  disabled={editingRule !== null}
                  onChange={(e) => ruleForm.setData('target_type', e.target.value as 'student' | 'teacher')}
                >
                  <option value="student">Siswa</option>
                  <option value="teacher">Guru</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="rl-day">Hari</label>
                <select
                  id="rl-day"
                  className="control-input"
                  value={ruleForm.data.day_of_week}
                  disabled={editingRule !== null}
                  onChange={(e) => ruleForm.setData('day_of_week', e.target.value)}
                >
                  <option value="">Semua Hari</option>
                  {WEEKDAYS.map((d) => (
                    <option key={d.id} value={String(d.id)}>{d.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="rl-in">Jam Masuk</label>
                <input
                  id="rl-in"
                  type="time"
                  className="control-input num"
                  value={ruleForm.data.check_in_time}
                  onChange={(e) => ruleForm.setData('check_in_time', e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rl-tol">Toleransi (menit)</label>
                <input
                  id="rl-tol"
                  type="number"
                  min={0}
                  max={120}
                  className="control-input num"
                  value={ruleForm.data.late_tolerance_minutes}
                  onChange={(e) => ruleForm.setData('late_tolerance_minutes', Number(e.target.value))}
                />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="rl-cut">Batas Masuk</label>
                <input
                  id="rl-cut"
                  type="time"
                  className="control-input num"
                  value={ruleForm.data.check_in_cutoff_time}
                  onChange={(e) => ruleForm.setData('check_in_cutoff_time', e.target.value)}
                  required
                />
                {ruleForm.errors.check_in_cutoff_time && (
                  <span className="error-msg">{ruleForm.errors.check_in_cutoff_time}</span>
                )}
              </div>
              <div className="field">
                <label htmlFor="rl-out">Mulai Pulang</label>
                <input
                  id="rl-out"
                  type="time"
                  className="control-input num"
                  value={ruleForm.data.check_out_start_time}
                  onChange={(e) => ruleForm.setData('check_out_start_time', e.target.value)}
                  required
                />
                {ruleForm.errors.check_out_start_time && (
                  <span className="error-msg">{ruleForm.errors.check_out_start_time}</span>
                )}
              </div>
            </div>
          </div>

          {editingRule === null && (
            <>
              <div className="rule-ops-divider" role="presentation" />

              <div className="rule-ops-section">
                <h3 className="rule-ops-title">Operasional</h3>

                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="rl-tz">Zona Waktu</label>
                    <select
                      id="rl-tz"
                      className="control-input"
                      value={operationalForm.data.timezone}
                      onChange={(e) => operationalForm.setData('timezone', e.target.value)}
                    >
                      <option value="Asia/Jakarta">WIB</option>
                      <option value="Asia/Makassar">WITA</option>
                      <option value="Asia/Jayapura">WIT</option>
                    </select>
                    {operationalForm.errors.timezone && (
                      <span className="error-msg">{operationalForm.errors.timezone}</span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="rl-cooldown">Cooldown Scan (menit)</label>
                    <input
                      id="rl-cooldown"
                      type="number"
                      min={1}
                      max={60}
                      className="control-input num"
                      value={operationalForm.data.scan_cooldown_minutes}
                      onChange={(e) => operationalForm.setData('scan_cooldown_minutes', Number(e.target.value))}
                    />
                    {operationalForm.errors.scan_cooldown_minutes && (
                      <span className="error-msg">{operationalForm.errors.scan_cooldown_minutes}</span>
                    )}
                  </div>
                </div>

                <div className="field">
                  <span className="rule-ops-label">Hari Aktif</span>
                  <div className="rule-day-row" role="group" aria-label="Hari aktif sekolah">
                    {WEEKDAYS.map((day) => (
                      <label key={day.id} className="checkbox-pill checkbox-pill-compact" title={day.label}>
                        <input
                          type="checkbox"
                          checked={operationalForm.data.operational_days.includes(day.id)}
                          onChange={() => toggleDay(day.id)}
                          aria-label={day.label}
                        />
                        <span>{day.label.slice(0, 3)}</span>
                      </label>
                    ))}
                  </div>
                  {operationalForm.errors.operational_days && (
                    <span className="error-msg">{operationalForm.errors.operational_days}</span>
                  )}
                </div>
              </div>
            </>
          )}

          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setRuleModalOpen(false)}>Batal</button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={ruleForm.processing || (editingRule === null && operationalForm.processing)}
            >
              <span>
                {ruleForm.processing || (editingRule === null && operationalForm.processing)
                  ? 'Menyimpan...'
                  : 'Simpan Aturan'}
              </span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog open={yearModalOpen} onClose={() => setYearModalOpen(false)} title="Tambah Tahun Ajaran">
        <form onSubmit={submitYear}>
          <div className="form-stack">
            <div className="grid-2">
              <div className="field">
                <label htmlFor="ay-name">Tahun Ajaran</label>
                <input
                  id="ay-name"
                  type="text"
                  className="control-input num"
                  value={yearForm.data.name}
                  onChange={(e) => yearForm.setData('name', e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="ay-sem">Semester</label>
                <select
                  id="ay-sem"
                  className="control-input"
                  value={yearForm.data.semester}
                  onChange={(e) => yearForm.setData('semester', e.target.value as 'ganjil' | 'genap')}
                >
                  <option value="ganjil">Ganjil</option>
                  <option value="genap">Genap</option>
                </select>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="ay-start">Tanggal Mulai</label>
                <DatePickerInput
                  id="ay-start"
                  value={yearForm.data.start_date}
                  onChange={(nextDate) => yearForm.setData('start_date', nextDate)}
                />
              </div>
              <div className="field">
                <label htmlFor="ay-end">Tanggal Selesai</label>
                <DatePickerInput
                  id="ay-end"
                  value={yearForm.data.end_date}
                  onChange={(nextDate) => yearForm.setData('end_date', nextDate)}
                />
              </div>
            </div>
            <label className="checkbox-pill" style={{ justifySelf: 'start' }}>
              <input
                type="checkbox"
                checked={yearForm.data.is_active}
                onChange={(e) => yearForm.setData('is_active', e.target.checked)}
              />
              <span>Langsung aktifkan tahun ajaran ini</span>
            </label>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setYearModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={yearForm.processing}>
              <span>{yearForm.processing ? 'Menyimpan...' : 'Tambahkan'}</span>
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
