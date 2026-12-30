import { renderQrCodeDataUrl } from '../services/qrCodeRender';
import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  CheckCircle,
  ClockCounterClockwise,
  DownloadSimple,
  Eye,
  EyeSlash,
  LockKey,
  PencilSimple,
  Plus,
  Printer,
  Prohibit,
  Trash,
  UploadSimple,
  User,
  UserPlus,
} from '@phosphor-icons/react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { CarryOverModal } from '../components/CarryOverModal';
import { NativeDialog } from '../components/NativeDialog';
import { DEFAULT_PAGE_SIZE, PageSizeSelect } from '../components/PageSizeSelect';
import { PhotoUploadField } from '../components/PhotoUploadField';
import { QrCodeImage } from '../components/QrCodeImage';
import { RowActionMenu } from '../components/RowActionMenu';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { apiRequest } from '../lib/api';
import { Head, useAppForm as useForm, useAppNavigation, usePage } from '../lib/navigation';
import { downloadQrCardImage } from '../services/qrCardCanvas';
import {
  AcademicYear,
  Classroom,
  SharedPageProps,
  Student,
  Teacher,
} from '../types/attendance';

type MasterTab = 'students' | 'teachers' | 'classes' | 'cards';

interface MasterDataProps extends SharedPageProps {
  initialTab: MasterTab;
  academicYears: AcademicYear[];
  classes: Classroom[];
  teachers: Teacher[];
  students: Student[];
  teacherAccountIds?: number[];
}

interface ConfirmActionState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

const MTS_JABATAN_GROUPS: ReadonlyArray<{ label: string; options: readonly string[] }> = [
  {
    label: 'Jabatan Umum & Struktural',
    options: [
      'Guru Mata Pelajaran',
      'Kepala Madrasah',
      'Wakil Kepala Madrasah',
      'Guru Bimbingan dan Konseling (BK)',
      'Staf Tata Usaha',
      'Operator Madrasah',
    ],
  },
  {
    label: 'Mapel PAI & Bahasa Arab (KBC MTs)',
    options: [
      "Guru Al-Qur'an Hadis",
      'Guru Akidah Akhlak',
      'Guru Fikih',
      'Guru Sejarah Kebudayaan Islam (SKI)',
      'Guru Bahasa Arab',
    ],
  },
  {
    label: 'Mapel Umum & Pilihan (KBC MTs)',
    options: [
      'Guru Pendidikan Pancasila',
      'Guru Bahasa Indonesia',
      'Guru Matematika',
      'Guru Ilmu Pengetahuan Alam (IPA)',
      'Guru Ilmu Pengetahuan Sosial (IPS)',
      'Guru Bahasa Inggris',
      'Guru Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
      'Guru Informatika',
      'Guru Seni Budaya',
      'Guru Prakarya',
      'Guru Koding dan Kecerdasan Artifisial',
      'Guru Muatan Lokal',
    ],
  },
];

const MTS_JABATAN_SET = new Set(MTS_JABATAN_GROUPS.flatMap((group) => group.options));

const CUSTOM_TASK_OPTION = '__custom__';

const MTS_TUGAS_TAMBAHAN_GROUPS: ReadonlyArray<{
  label: string;
  options: ReadonlyArray<{ value: string; label: string; adminOnly?: boolean }>;
}> = [
  {
    label: 'Wakil Kepala Madrasah',
    options: [
      {
        value: 'Waka Kurikulum',
        label: 'Waka Kurikulum (kelola jadwal & kalender)',
        adminOnly: true,
      },
      { value: 'Waka Kesiswaan', label: 'Waka Kesiswaan' },
      { value: 'Waka Sarana dan Prasarana', label: 'Waka Sarana dan Prasarana' },
      { value: 'Waka Humas', label: 'Waka Humas' },
    ],
  },
  {
    label: 'Koordinator & Pengelola Unit',
    options: [
      { value: 'Wali Kelas', label: 'Wali Kelas' },
      { value: 'Kepala Perpustakaan', label: 'Kepala Perpustakaan' },
      { value: 'Kepala Laboratorium IPA', label: 'Kepala Laboratorium IPA' },
      { value: 'Kepala Laboratorium Komputer', label: 'Kepala Laboratorium Komputer' },
      { value: 'Koordinator Bimbingan Konseling (BK)', label: 'Koordinator Bimbingan Konseling (BK)' },
      { value: 'Bendahara Madrasah', label: 'Bendahara Madrasah' },
      { value: 'Petugas Piket', label: 'Petugas Piket' },
    ],
  },
  {
    label: 'Pembina Kegiatan',
    options: [
      { value: 'Pembina OSIS', label: 'Pembina OSIS' },
      { value: 'Pembina Pramuka', label: 'Pembina Pramuka' },
      { value: 'Pembina Ekstrakurikuler', label: 'Pembina Ekstrakurikuler' },
    ],
  },
];

const MTS_TUGAS_TAMBAHAN_VALUE_SET = new Set(
  MTS_TUGAS_TAMBAHAN_GROUPS.flatMap((group) => group.options.map((opt) => opt.value.toLowerCase())),
);

const ROMAN_CLASS_LEVEL_MAP: Record<string, string> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
  X: '10',
  XI: '11',
  XII: '12',
};

function formatNumericClassLevel(raw: string): string {
  const clean = raw.trim().toUpperCase();
  return ROMAN_CLASS_LEVEL_MAP[clean] ?? raw.trim();
}

function renderEntityPhotoCell(photoUrl: string | null | undefined, name: string) {
  return (
    <td className="col-num-center col-photo-cell">
      {photoUrl ? (
        <img className="entity-avatar" src={photoUrl} alt={`Foto ${name}`} />
      ) : (
        <span className="entity-avatar entity-avatar-empty" aria-hidden="true">
          <User size={15} />
        </span>
      )}
    </td>
  );
}

function generateReadablePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export default function MasterDataPage() {
  const { props } = usePage<MasterDataProps>();
  const { mutate } = useAppNavigation();
  const {
    auth,
    schoolSetting,
    activeAcademicYear,
    initialTab,
    academicYears,
    classes,
    teachers,
    students,
    teacherAccountIds = [],
  } = props;

  const isWali = auth.user?.role === 'wali_kelas';
  const isAdmin = auth.user?.role === 'admin';
  const isWakaOnly = !isAdmin && Boolean(auth.user?.isWakaKurikulum);
  const teacherAccountSet = useMemo(() => new Set(teacherAccountIds), [teacherAccountIds]);

  const [tab, setTab] = useState<MasterTab>(isWali ? 'cards' : initialTab || 'students');
  const [search, setSearch] = useState('');
  const [studentClassFilter, setStudentClassFilter] = useState<string>('all');
  const [pageIndex, setPageIndex] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [cardTarget, setCardTarget] = useState<'student' | 'teacher'>('student');
  const [cardClassId, setCardClassId] = useState<string>(classes[0]?.id ? String(classes[0].id) : 'all');
  const [confirmState, setConfirmState] = useState<ConfirmActionState | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [carryOverScope, setCarryOverScope] = useState<'classes' | 'students' | null>(null);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printQrCodes, setPrintQrCodes] = useState<Record<string, string>>({});
  const [studentSort, setStudentSort] = useState<SortState<'name' | 'nisn' | 'gender' | 'className' | 'status'>>(null);
  const [teacherSort, setTeacherSort] = useState<SortState<'name' | 'pegId' | 'position' | 'tasks' | 'status'>>(null);
  const [classSort, setClassSort] = useState<SortState<'name' | 'level' | 'year' | 'wali'>>(null);

  useEffect(() => {
    setTab(isWali ? 'cards' : initialTab || 'students');
    setSearch('');
    setPageIndex(1);
  }, [initialTab, isWali]);

  useEffect(() => {
    setPageIndex(1);
  }, [search, studentClassFilter, tab]);

  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const studentForm = useForm({
    nisn: '',
    name: '',
    gender: 'L' as 'L' | 'P',
    class_id: classes[0]?.id ? String(classes[0].id) : '',
    parent_phone: '',
    photo: null as File | null,
    photo_url: '',
    remove_photo: false,
  });

  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<Teacher | null>(null);
  const [customTaskMode, setCustomTaskMode] = useState(false);
  const [taskDraft, setTaskDraft] = useState('');
  const customTaskInputRef = useRef<HTMLInputElement>(null);
  const teacherForm = useForm({
    nip: '',
    nuptk: '',
    name: '',
    position: 'Guru Mata Pelajaran',
    additional_tasks: [] as string[],
    phone: '',
    photo: null as File | null,
    photo_url: '',
    remove_photo: false,
  });

  const [accountModalTeacher, setAccountModalTeacher] = useState<Teacher | null>(null);
  const teacherAccountForm = useForm({
    role: 'guru' as 'guru' | 'wali_kelas',
    password: '',
    kiosk_pin: '',
  });
  const [revealedPasswords, setRevealedPasswords] = useState<Record<number, string | null>>({});
  const [visiblePassIds, setVisiblePassIds] = useState<Record<number, boolean>>({});
  const [loadingPassIds, setLoadingPassIds] = useState<Record<number, boolean>>({});
  const [resetModalTeacher, setResetModalTeacher] = useState<Teacher | null>(null);
  const [showResetInputPass, setShowResetInputPass] = useState(false);
  const teacherResetPassForm = useForm({
    password: '',
  });

  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<Classroom | null>(null);
  const classForm = useForm({
    academic_year_id: activeAcademicYear?.id ? String(activeAcademicYear.id) : String(academicYears[0]?.id ?? ''),
    name: '',
    level: '7',
    homeroom_teacher_id: teachers[0]?.id ? String(teachers[0].id) : '',
  });

  const studentImportRef = useRef<HTMLInputElement>(null);
  const teacherImportRef = useRef<HTMLInputElement>(null);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const yearMap = useMemo(() => new Map(academicYears.map((y) => [y.id, y])), [academicYears]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = students.filter((s) => {
      if (studentClassFilter !== 'all' && String(s.classId) !== studentClassFilter) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.nisn.toLowerCase().includes(q)) return false;
      return true;
    });
    return sortRows(matched, studentSort, (s, key) => {
      switch (key) {
        case 'name':
          return s.name;
        case 'nisn':
          return s.nisn;
        case 'gender':
          return s.gender;
        case 'className':
          return classMap.get(s.classId)?.name ?? '';
        case 'status':
          return s.isActive ? 'Aktif' : 'Nonaktif';
      }
    });
  }, [students, search, studentClassFilter, studentSort, classMap]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = teachers.filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.nip.toLowerCase().includes(q),
    );
    return sortRows(matched, teacherSort, (t, key) => {
      switch (key) {
        case 'name':
          return t.name;
        case 'pegId':
          return t.nip || t.nuptk || '';
        case 'position':
          return t.position;
        case 'tasks':
          return (t.additionalTasks ?? []).join(', ');
        case 'status':
          return t.isActive ? 'Aktif' : 'Nonaktif';
      }
    });
  }, [teachers, search, teacherSort]);

  const filteredClasses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = !q
      ? classes
      : classes.filter((c) => {
          const homeroomName = (c.homeroomTeacherId ? teacherMap.get(c.homeroomTeacherId)?.name : '') ?? '';
          return (
            c.name.toLowerCase().includes(q) ||
            c.level.toLowerCase().includes(q) ||
            homeroomName.toLowerCase().includes(q)
          );
        });
    return sortRows(matched, classSort, (c, key) => {
      switch (key) {
        case 'name':
          return c.name;
        case 'level': {
          const numLevel = Number(formatNumericClassLevel(c.level));
          return Number.isFinite(numLevel) ? numLevel : c.level;
        }
        case 'year': {
          const y = yearMap.get(c.academicYearId);
          return y ? `${y.name} (${y.semester})` : '';
        }
        case 'wali':
          return c.homeroomTeacherId ? teacherMap.get(c.homeroomTeacherId)?.name ?? '' : '';
      }
    });
  }, [classes, search, classSort, teacherMap, yearMap]);

  const studentTotalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const teacherTotalPages = Math.max(1, Math.ceil(filteredTeachers.length / pageSize));
  const pagedStudents = useMemo(
    () => filteredStudents.slice((pageIndex - 1) * pageSize, pageIndex * pageSize),
    [filteredStudents, pageIndex, pageSize],
  );
  const pagedTeachers = useMemo(
    () => filteredTeachers.slice((pageIndex - 1) * pageSize, pageIndex * pageSize),
    [filteredTeachers, pageIndex, pageSize],
  );

  const openStudentCreate = () => {
    setEditingStudent(null);
    studentForm.clearErrors();
    studentForm.setData({
      nisn: '',
      name: '',
      gender: 'L',
      class_id: classes[0]?.id ? String(classes[0].id) : '',
      parent_phone: '',
      photo: null,
      photo_url: '',
      remove_photo: false,
    });
    setStudentModalOpen(true);
  };

  const openStudentEdit = (s: Student) => {
    setEditingStudent(s);
    studentForm.clearErrors();
    studentForm.setData({
      nisn: s.nisn,
      name: s.name,
      gender: s.gender,
      class_id: String(s.classId),
      parent_phone: s.parentPhone,
      photo: null,
      photo_url: s.photoUrl && /^https?:\/\//i.test(s.photoUrl) ? s.photoUrl : '',
      remove_photo: false,
    });
    setStudentModalOpen(true);
  };

  const submitStudent = (e: FormEvent) => {
    e.preventDefault();
    if (editingStudent) {
      studentForm.put(`/students/${editingStudent.id}`, {
        preserveScroll: true,
        onSuccess: () => setStudentModalOpen(false),
      });
    } else {
      studentForm.post('/students', {
        preserveScroll: true,
        onSuccess: () => setStudentModalOpen(false),
      });
    }
  };

  const openTeacherCreate = () => {
    setEditingTeacher(null);
    setCustomTaskMode(false);
    setTaskDraft('');
    teacherForm.clearErrors();
    teacherForm.setData({
      nip: '',
      nuptk: '',
      name: '',
      position: 'Guru Mata Pelajaran',
      additional_tasks: [],
      phone: '',
      photo: null,
      photo_url: '',
      remove_photo: false,
    });
    setTeacherModalOpen(true);
  };

  const openTeacherEdit = (t: Teacher) => {
    setEditingTeacher(t);
    setCustomTaskMode(false);
    setTaskDraft('');
    teacherForm.clearErrors();
    teacherForm.setData({
      nip: t.nip,
      nuptk: t.nuptk ?? '',
      name: t.name,
      position: t.position,
      additional_tasks: [...(t.additionalTasks ?? [])],
      phone: t.phone,
      photo: null,
      photo_url: t.photoUrl && /^https?:\/\//i.test(t.photoUrl) ? t.photoUrl : '',
      remove_photo: false,
    });
    setTeacherModalOpen(true);
  };

  const applyCustomAdditionalTask = (rawTask: string) => {
    const clean = rawTask.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!clean) return;
    if (isWakaOnly && clean.toLowerCase() === 'waka kurikulum') return;
    teacherForm.setData('additional_tasks', [clean]);
    setTaskDraft('');
    setCustomTaskMode(false);
  };

  const openTeacherAccountModal = (t: Teacher) => {
    setAccountModalTeacher(t);
    teacherAccountForm.clearErrors();
    teacherAccountForm.setData({
      role: 'guru',
      password: '',
      kiosk_pin: '',
    });
  };

  const submitTeacherAccount = (e: FormEvent) => {
    e.preventDefault();
    if (!accountModalTeacher) return;
    const targetId = accountModalTeacher.id;
    const nextPassword = teacherAccountForm.data.password;
    teacherAccountForm.post(`/teachers/${targetId}/account`, {
      preserveScroll: true,
      onSuccess: () => {
        setRevealedPasswords((prev) => ({ ...prev, [targetId]: nextPassword }));
        setAccountModalTeacher(null);
      },
    });
  };

  const toggleTeacherPassVisibility = async (teacherId: number) => {
    if (visiblePassIds[teacherId]) {
      setVisiblePassIds((prev) => ({ ...prev, [teacherId]: false }));
      return;
    }
    if (Object.prototype.hasOwnProperty.call(revealedPasswords, teacherId)) {
      setVisiblePassIds((prev) => ({ ...prev, [teacherId]: true }));
      return;
    }
    setLoadingPassIds((prev) => ({ ...prev, [teacherId]: true }));
    try {
      const res = await apiRequest<{ ok: boolean; password: string | null }>(
        `/api/teachers/${teacherId}/password`,
      );
      setRevealedPasswords((prev) => ({ ...prev, [teacherId]: res.password ?? null }));
      setVisiblePassIds((prev) => ({ ...prev, [teacherId]: true }));
    } catch {
      // Error flash ditangani oleh apiRequest
    } finally {
      setLoadingPassIds((prev) => ({ ...prev, [teacherId]: false }));
    }
  };

  const openTeacherResetPasswordModal = (t: Teacher) => {
    setResetModalTeacher(t);
    setShowResetInputPass(false);
    teacherResetPassForm.clearErrors();
    teacherResetPassForm.setData({ password: '' });
  };

  const submitTeacherResetPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!resetModalTeacher) return;
    const targetId = resetModalTeacher.id;
    const nextPassword = teacherResetPassForm.data.password;
    teacherResetPassForm.post(`/teachers/${targetId}/reset-password`, {
      preserveScroll: true,
      onSuccess: () => {
        setRevealedPasswords((prev) => ({ ...prev, [targetId]: nextPassword }));
        setResetModalTeacher(null);
      },
    });
  };

  const submitTeacher = (e: FormEvent) => {
    e.preventDefault();
    if (editingTeacher) {
      if (isWakaOnly) {
        teacherForm.transform((d) => ({
          position: d.position,
          additional_tasks: d.additional_tasks,
        }));
      } else {
        teacherForm.transform((d) => d);
      }
      teacherForm.put(`/teachers/${editingTeacher.id}`, {
        preserveScroll: true,
        onSuccess: () => setTeacherModalOpen(false),
      });
    } else {
      teacherForm.transform((d) => d);
      teacherForm.post('/teachers', {
        preserveScroll: true,
        onSuccess: () => setTeacherModalOpen(false),
      });
    }
  };

  const openClassCreate = () => {
    setEditingClass(null);
    classForm.setData({
      academic_year_id: String(activeAcademicYear?.id ?? academicYears[0]?.id ?? ''),
      name: '',
      level: '7',
      homeroom_teacher_id: teachers[0]?.id ? String(teachers[0].id) : '',
    });
    setClassModalOpen(true);
  };

  const openClassEdit = (c: Classroom) => {
    setEditingClass(c);
    classForm.setData({
      academic_year_id: String(c.academicYearId),
      name: c.name,
      level: formatNumericClassLevel(c.level),
      homeroom_teacher_id: c.homeroomTeacherId ? String(c.homeroomTeacherId) : '',
    });
    setClassModalOpen(true);
  };

  const submitClass = (e: FormEvent) => {
    e.preventDefault();
    if (editingClass) {
      classForm.put(`/classes/${editingClass.id}`, {
        preserveScroll: true,
        onSuccess: () => setClassModalOpen(false),
      });
    } else {
      classForm.post('/classes', {
        preserveScroll: true,
        onSuccess: () => setClassModalOpen(false),
      });
    }
  };

  const handleImportUpload = (type: 'students' | 'teachers', input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    void mutate(
      'POST',
      `/import-excel/${type}`,
      { file },
      {
        forceFormData: true,
        onError: (errors) => {
          const firstMessage = Object.values(errors)[0];
          if (firstMessage) setImportError(firstMessage);
        },
        onFinish: () => {
          input.value = '';
        },
      },
    );
  };

  const effectiveCardTarget = isWali ? 'student' : cardTarget;

  const initialsOf = (name: string) => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  };

  const cardEntities = useMemo(() => {
    if (effectiveCardTarget === 'teacher') {
      return teachers
        .filter((t) => t.isActive)
        .map((t) => ({
          id: t.id,
          name: t.name,
          identifier: t.nip ? `PegID ${t.nip}` : t.nuptk ? `NUPTK ${t.nuptk}` : 'Guru Aktif',
          sub: t.position,
          photoUrl: t.photoUrl,
          qrToken: t.qrToken,
          badge: 'KARTU GURU',
        }));
    }
    return students
      .filter((s) => s.isActive && (cardClassId === 'all' || String(s.classId) === cardClassId))
      .map((s) => ({
        id: s.id,
        name: s.name,
        identifier: s.nisn ? `NISN ${s.nisn}` : s.nis ? `NIS ${s.nis}` : 'Siswa Aktif',
        sub: '',
        photoUrl: s.photoUrl,
        qrToken: s.qrToken,
        badge: 'KARTU PELAJAR',
      }));
  }, [effectiveCardTarget, cardClassId, teachers, students]);

  // Siapkan QR resolusi cetak sebelum dialog cetak bawaan browser dibuka.
  useEffect(() => {
    if (!printPreviewOpen) {
      setPrintQrCodes({});
      return;
    }
    let cancelled = false;
    setPrintQrCodes({});
    const tokens = Array.from(new Set(cardEntities.map((c) => c.qrToken)));
    Promise.all(
      tokens.map(async (token) => {
        try {
          const url = await renderQrCodeDataUrl(token, {
            size: 320,
            logoUrl: schoolSetting?.logoUrl,
          });
          return [token, url] as const;
        } catch {
          return [token, ''] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setPrintQrCodes(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [printPreviewOpen, cardEntities, schoolSetting?.logoUrl]);

  const printQrReady =
    printPreviewOpen &&
    cardEntities.length > 0 &&
    cardEntities.every((c) => Object.prototype.hasOwnProperty.call(printQrCodes, c.qrToken));

  useEffect(() => {
    if (!printPreviewOpen || !printQrReady) return;
    const handleAfterPrint = () => setPrintPreviewOpen(false);
    window.addEventListener('afterprint', handleAfterPrint);
    const timer = window.setTimeout(() => window.print(), 80);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [printPreviewOpen, printQrReady]);

  const pageTitle = isWali
    ? 'Kartu QR Siswa'
    : tab === 'students'
      ? 'Data Siswa'
      : tab === 'teachers'
        ? 'Data Guru'
        : tab === 'classes'
          ? 'Data Kelas'
          : 'Kartu QR';

  return (
    <>
      <Head title={pageTitle} />

      <div className={`report-page cards-page${printPreviewOpen ? ' print-preview-active' : ''}`}>
        <div className="page-header no-print">
          <div>
            <h1 className="page-title">{pageTitle}</h1>
            <p className="page-subtitle">
              {isWali
                ? 'Unduh dan cetak kartu QR untuk siswa kelas perwalian Anda.'
                : tab === 'students'
                  ? 'Kelola biodata siswa, kelas, status aktif, dan impor data.'
                  : tab === 'teachers'
                    ? isWakaOnly
                      ? 'Kelola jabatan dan tugas tambahan guru.'
                      : 'Kelola data guru, jabatan, tugas tambahan, dan akun login.'
                    : tab === 'classes'
                      ? 'Kelola daftar rombongan belajar, tingkat kelas, dan wali kelas.'
                      : 'Unduh dan cetak kartu QR identitas guru maupun siswa.'}
            </p>
          </div>
        </div>

        {!isWali && tab === 'students' && (
          <>
            <input
              ref={studentImportRef}
              type="file"
              accept=".xlsx,.csv"
              className="visually-hidden"
              onChange={(e) => handleImportUpload('students', e.currentTarget)}
            />
            <div className="page-actions panel-table-actions page-header-actions no-print">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setCarryOverScope('students')}
                aria-label="Tarik Data Siswa dari periode lama"
                title="Tarik Data dari periode sebelumnya"
              >
                <md-ripple />
                <ClockCounterClockwise size={16} className="icon-indigo" aria-hidden="true" />
                <span>Tarik Data</span>
              </button>

              <a
                href="/import-template/students"
                className="btn btn-sm"
                aria-label="Unduh Template Excel Siswa"
                title="Template Excel"
              >
                <md-ripple />
                <DownloadSimple size={16} className="icon-green" aria-hidden="true" />
                <span>Template Excel</span>
              </a>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => studentImportRef.current?.click()}
                aria-label="Impor Excel atau CSV Siswa"
                title="Impor Excel/CSV"
              >
                <md-ripple />
                <UploadSimple size={16} className="icon-teal" aria-hidden="true" />
                <span>Impor</span>
              </button>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openStudentCreate}
                aria-label="Tambah Siswa"
                title="Tambah Siswa"
              >
                <md-ripple />
                <Plus size={16} aria-hidden="true" />
                <span>Tambah</span>
              </button>
            </div>
          </>
        )}

        {!isWali && tab === 'teachers' && !isWakaOnly && (
          <>
            <input
              ref={teacherImportRef}
              type="file"
              accept=".xlsx,.csv"
              className="visually-hidden"
              onChange={(e) => handleImportUpload('teachers', e.currentTarget)}
            />
            <div className="page-actions panel-table-actions page-header-actions no-print">
              <a
                href="/import-template/teachers"
                className="btn btn-sm"
                aria-label="Unduh Template Excel Guru"
                title="Template Excel"
              >
                <md-ripple />
                <DownloadSimple size={16} className="icon-green" aria-hidden="true" />
                <span>Template Excel</span>
              </a>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => teacherImportRef.current?.click()}
                aria-label="Impor Excel atau CSV Guru"
                title="Impor Excel/CSV"
              >
                <md-ripple />
                <UploadSimple size={16} className="icon-teal" aria-hidden="true" />
                <span>Impor</span>
              </button>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openTeacherCreate}
                aria-label="Tambah Guru"
                title="Tambah Guru"
              >
                <md-ripple />
                <Plus size={16} aria-hidden="true" />
                <span>Tambah</span>
              </button>
            </div>
          </>
        )}

        {!isWali && tab === 'classes' && (
          <div className="page-actions panel-table-actions page-header-actions no-print">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCarryOverScope('classes')}
              aria-label="Tarik Data Kelas dari periode lama"
              title="Tarik Data dari periode sebelumnya"
            >
              <md-ripple />
              <ClockCounterClockwise size={16} className="icon-indigo" aria-hidden="true" />
              <span>Tarik Data</span>
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={openClassCreate}
              aria-label="Tambah Kelas"
              title="Tambah Kelas"
            >
              <md-ripple />
              <Plus size={16} aria-hidden="true" />
              <span>Tambah</span>
            </button>
          </div>
        )}

        {!isWali && tab === 'students' && (
          <section className="panel-table">
            <div className="panel-table-head">
              <div className="panel-table-filters no-print" role="region" aria-label="Filter Data Siswa">
                <div className="field filter-select-class">
                  <label htmlFor="master-student-class" className="visually-hidden">Kelas</label>
                  <select
                    id="master-student-class"
                    className="control-input"
                    value={studentClassFilter}
                    onChange={(e) => setStudentClassFilter(e.target.value)}
                  >
                    <option value="all">Semua Kelas</option>
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <PageSizeSelect
                  id="student-page-size"
                  value={pageSize}
                  onChange={(next) => {
                    setPageSize(next);
                    setPageIndex(1);
                  }}
                />

                <search className="field filter-search">
                  <label htmlFor="master-search" className="visually-hidden">Cari</label>
                  <input
                    id="master-search"
                    type="search"
                    className="control-input"
                    placeholder="Cari nama atau NISN..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </search>
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel data siswa">
              <table className="report-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <th scope="col" className="col-num-center" style={{ inlineSize: '4.25rem' }}>Foto</th>
                    <SortableTh label="Nama" sortKey="name" sort={studentSort} onToggle={(k) => setStudentSort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                    <SortableTh label="NISN" sortKey="nisn" sort={studentSort} onToggle={(k) => setStudentSort((s) => nextSort(s, k))} style={{ minInlineSize: '8.5rem' }} />
                    <SortableTh label="Jenis Kelamin" sortKey="gender" sort={studentSort} onToggle={(k) => setStudentSort((s) => nextSort(s, k))} className="col-num-center" style={{ minInlineSize: '7.5rem' }} />
                    <SortableTh label="Kelas" sortKey="className" sort={studentSort} onToggle={(k) => setStudentSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <SortableTh label="Status" sortKey="status" sort={studentSort} onToggle={(k) => setStudentSort((s) => nextSort(s, k))} style={{ minInlineSize: '5.5rem' }} />
                    <th scope="col" className="col-num-right" style={{ whiteSpace: 'nowrap', minInlineSize: '6rem' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedStudents.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        Belum ada data siswa yang cocok.
                      </td>
                    </tr>
                  ) : (
                    pagedStudents.map((s, idx) => (
                      <tr key={s.id}>
                        <td className="num">{(pageIndex - 1) * pageSize + idx + 1}</td>
                        {renderEntityPhotoCell(s.photoUrl, s.name)}
                        <td className="cell-wrap" style={{ fontWeight: 600 }}>
                          <span className="cell-two-lines" title={s.name}>{s.name}</span>
                        </td>
                        <td className="num">{s.nisn || '-'}</td>
                        <td className="col-num-center">{s.gender}</td>
                        <td>{classMap.get(s.classId)?.name ?? '-'}</td>
                        <td>
                          <span className={`status-text ${s.isActive ? 'is-ok' : 'is-err'}`}>
                            {s.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="col-num-right" style={{ whiteSpace: 'nowrap' }}>
                          <RowActionMenu
                            ariaLabel={`Aksi siswa ${s.name}`}
                            actions={[
                              {
                                key: 'edit',
                                label: 'Edit',
                                iconOnly: true,
                                icon: <PencilSimple size={14} aria-hidden="true" />,
                                onClick: () => openStudentEdit(s),
                              },
                              {
                                key: 'toggle',
                                label: s.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                iconOnly: true,
                                icon: s.isActive ? (
                                  <Prohibit size={14} aria-hidden="true" />
                                ) : (
                                  <CheckCircle size={14} aria-hidden="true" />
                                ),
                                onClick: () =>
                                  setConfirmState({
                                    title: s.isActive ? 'Nonaktifkan Siswa' : 'Aktifkan Siswa',
                                    message: s.isActive
                                      ? `Nonaktifkan ${s.name}? Siswa tidak dapat memindai QR dan akan dilewati pada Generate Alpa harian.`
                                      : `Aktifkan kembali ${s.name} agar dapat melakukan presensi QR?`,
                                    confirmLabel: s.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                    danger: s.isActive,
                                    onConfirm: () => void mutate('POST', `/students/${s.id}/toggle-active`, {}),
                                  }),
                              },
                              {
                                key: 'delete',
                                label: 'Hapus',
                                iconOnly: true,
                                tone: 'danger',
                                icon: <Trash size={14} aria-hidden="true" />,
                                onClick: () =>
                                  setConfirmState({
                                    title: 'Hapus Siswa',
                                    message: `Hapus data siswa ${s.name} secara permanen? Tindakan ini tidak dapat dibatalkan.`,
                                    confirmLabel: 'Hapus',
                                    danger: true,
                                    onConfirm: () => void mutate('DELETE', `/students/${s.id}`),
                                  }),
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="panel-table-foot">
              <span className="num">
                {studentTotalPages > 1
                  ? `${(pageIndex - 1) * pageSize + 1}–${Math.min(pageIndex * pageSize, filteredStudents.length)} dari ${filteredStudents.length} siswa`
                  : `${filteredStudents.length} siswa`}
              </span>
              {studentTotalPages > 1 && (
                <div className="page-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pageIndex <= 1}
                    onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                  >
                    <CaretLeft size={15} className="icon-blue" aria-hidden="true" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="cell-sub num">Hal {pageIndex} / {studentTotalPages}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pageIndex >= studentTotalPages}
                    onClick={() => setPageIndex((p) => Math.min(studentTotalPages, p + 1))}
                  >
                    <span>Berikutnya</span>
                    <CaretRight size={15} className="icon-blue" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {!isWali && tab === 'teachers' && (
          <section className="panel-table">
            <div className="panel-table-head">
              <div className="panel-table-filters no-print" role="region" aria-label="Filter Data Guru">
                <PageSizeSelect
                  id="teacher-page-size"
                  value={pageSize}
                  onChange={(next) => {
                    setPageSize(next);
                    setPageIndex(1);
                  }}
                />
                <search className="field filter-search">
                  <label htmlFor="master-search" className="visually-hidden">Cari</label>
                  <input
                    id="master-search"
                    type="search"
                    className="control-input"
                    placeholder="Cari nama atau PegID..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </search>
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel data guru">
              <table className="report-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <th scope="col" className="col-num-center" style={{ inlineSize: '4.25rem' }}>Foto</th>
                    <SortableTh label="Nama" sortKey="name" sort={teacherSort} onToggle={(k) => setTeacherSort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem', maxInlineSize: '13rem' }} />
                    <SortableTh label="PegID" sortKey="pegId" sort={teacherSort} onToggle={(k) => setTeacherSort((s) => nextSort(s, k))} style={{ minInlineSize: '8.5rem' }} />
                    <SortableTh label="Jabatan" sortKey="position" sort={teacherSort} onToggle={(k) => setTeacherSort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem', maxInlineSize: '13rem' }} />
                    <SortableTh label="Tugas Tambahan" sortKey="tasks" sort={teacherSort} onToggle={(k) => setTeacherSort((s) => nextSort(s, k))} style={{ minInlineSize: '9.5rem', maxInlineSize: '13rem' }} />
                    {!isWakaOnly && <th scope="col" style={{ minInlineSize: '9.5rem' }}>Pass</th>}
                    <SortableTh label="Status" sortKey="status" sort={teacherSort} onToggle={(k) => setTeacherSort((s) => nextSort(s, k))} style={{ minInlineSize: '5.5rem' }} />
                    <th scope="col" className="col-num-right" style={{ whiteSpace: 'nowrap', minInlineSize: '6rem' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedTeachers.length === 0 ? (
                    <tr>
                      <td colSpan={isWakaOnly ? 8 : 9} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        Belum ada data guru yang cocok.
                      </td>
                    </tr>
                  ) : (
                    pagedTeachers.map((t, idx) => {
                      const hasPegId = Boolean((t.nip || t.nuptk || '').trim());
                      const hasAccount = teacherAccountSet.has(t.id);
                      return (
                      <tr key={t.id}>
                        <td className="num">{(pageIndex - 1) * pageSize + idx + 1}</td>
                        {renderEntityPhotoCell(t.photoUrl, t.name)}
                        <td className="cell-wrap" style={{ fontWeight: 600 }}>
                          <span className="cell-two-lines" title={t.name}>{t.name}</span>
                        </td>
                        <td className="num">{t.nip || t.nuptk || '-'}</td>
                        <td className="cell-wrap">
                          <span className="cell-two-lines" title={t.position}>{t.position}</span>
                        </td>
                        <td className="cell-wrap">
                          {(t.additionalTasks ?? []).length > 0 ? (
                            <span className="cell-two-lines" title={(t.additionalTasks ?? []).join(', ')}>
                              {(t.additionalTasks ?? []).join(', ')}
                            </span>
                          ) : (
                            <span className="cell-sub">-</span>
                          )}
                        </td>
                        {!isWakaOnly && (
                          <td>
                            {hasAccount ? (
                              <div className="teacher-pass-cell">
                                {visiblePassIds[t.id] ? (
                                  revealedPasswords[t.id] ? (
                                    <span className="teacher-pass-value">{revealedPasswords[t.id]}</span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="teacher-pass-reset-link"
                                      title="Password akun lama belum tersimpan dalam format lihat. Klik untuk Reset Pass."
                                      onClick={() => openTeacherResetPasswordModal(t)}
                                    >
                                      Perlu reset
                                    </button>
                                  )
                                ) : (
                                  <span className="teacher-pass-mask" aria-label="Password tersembunyi">
                                    ••••••••
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="teacher-pass-toggle"
                                  disabled={Boolean(loadingPassIds[t.id])}
                                  aria-label={visiblePassIds[t.id] ? `Sembunyikan pass ${t.name}` : `Lihat pass ${t.name}`}
                                  title={visiblePassIds[t.id] ? 'Sembunyikan pass' : 'Lihat pass'}
                                  onClick={() => void toggleTeacherPassVisibility(t.id)}
                                >
                                  {visiblePassIds[t.id] ? (
                                    <EyeSlash size={15} aria-hidden="true" />
                                  ) : (
                                    <Eye size={15} aria-hidden="true" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="cell-sub">-</span>
                            )}
                          </td>
                        )}
                        <td>
                          <span className={`status-text ${t.isActive ? 'is-ok' : 'is-err'}`}>
                            {t.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="col-num-right" style={{ whiteSpace: 'nowrap' }}>
                          <RowActionMenu
                            ariaLabel={`Aksi guru ${t.name}`}
                            actions={[
                              {
                                key: 'edit',
                                label: 'Edit',
                                iconOnly: true,
                                icon: <PencilSimple size={14} aria-hidden="true" />,
                                onClick: () => openTeacherEdit(t),
                              },
                              ...(!isWakaOnly && !hasAccount && hasPegId
                                ? [
                                    {
                                      key: 'create-account',
                                      label: 'Buat Akun',
                                      title: 'Buat akun login untuk guru ini',
                                      iconOnly: true,
                                      icon: <UserPlus size={14} aria-hidden="true" />,
                                      onClick: () => openTeacherAccountModal(t),
                                    },
                                  ]
                                : []),
                              ...(!isWakaOnly && hasAccount
                                ? [
                                    {
                                      key: 'reset-pass',
                                      label: 'Reset Pass',
                                      title: 'Reset password akun guru ini',
                                      iconOnly: true,
                                      icon: <LockKey size={14} aria-hidden="true" />,
                                      onClick: () => openTeacherResetPasswordModal(t),
                                    },
                                  ]
                                : []),
                              ...(!isWakaOnly
                                ? [
                                    {
                                      key: 'toggle',
                                      label: t.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                      iconOnly: true,
                                      icon: t.isActive ? (
                                        <Prohibit size={14} aria-hidden="true" />
                                      ) : (
                                        <CheckCircle size={14} aria-hidden="true" />
                                      ),
                                      onClick: () =>
                                        setConfirmState({
                                          title: t.isActive ? 'Nonaktifkan Guru' : 'Aktifkan Guru',
                                          message: t.isActive
                                            ? `Nonaktifkan ${t.name}? Kartu QR tidak dapat dipindai sampai diaktifkan kembali.`
                                            : `Aktifkan kembali ${t.name} agar dapat melakukan presensi QR?`,
                                          confirmLabel: t.isActive ? 'Nonaktifkan' : 'Aktifkan',
                                          danger: t.isActive,
                                          onConfirm: () => void mutate('POST', `/teachers/${t.id}/toggle-active`, {}),
                                        }),
                                    },
                                    {
                                      key: 'delete',
                                      label: 'Hapus',
                                      iconOnly: true,
                                      tone: 'danger' as const,
                                      icon: <Trash size={14} aria-hidden="true" />,
                                      onClick: () =>
                                        setConfirmState({
                                          title: 'Hapus Guru',
                                          message: `Hapus data guru ${t.name} secara permanen? Tindakan ini tidak dapat dibatalkan.`,
                                          confirmLabel: 'Hapus',
                                          danger: true,
                                          onConfirm: () => void mutate('DELETE', `/teachers/${t.id}`),
                                        }),
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="panel-table-foot">
              <span className="num">
                {teacherTotalPages > 1
                  ? `${(pageIndex - 1) * pageSize + 1}–${Math.min(pageIndex * pageSize, filteredTeachers.length)} dari ${filteredTeachers.length} guru`
                  : `${filteredTeachers.length} guru`}
              </span>
              {teacherTotalPages > 1 && (
                <div className="page-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pageIndex <= 1}
                    onClick={() => setPageIndex((p) => Math.max(1, p - 1))}
                  >
                    <CaretLeft size={15} className="icon-blue" aria-hidden="true" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="cell-sub num">Hal {pageIndex} / {teacherTotalPages}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={pageIndex >= teacherTotalPages}
                    onClick={() => setPageIndex((p) => Math.min(teacherTotalPages, p + 1))}
                  >
                    <span>Berikutnya</span>
                    <CaretRight size={15} className="icon-blue" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {!isWali && tab === 'classes' && (
          <section className="panel-table">
            <div className="panel-table-head">
              <div className="panel-table-filters no-print" role="region" aria-label="Filter Data Kelas">
                <PageSizeSelect
                  id="class-page-size"
                  value={pageSize}
                  onChange={(next) => {
                    setPageSize(next);
                    setPageIndex(1);
                  }}
                />
                <search className="field filter-search">
                  <label htmlFor="master-search" className="visually-hidden">Cari</label>
                  <input
                    id="master-search"
                    type="search"
                    className="control-input"
                    placeholder="Cari kelas atau wali kelas..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </search>
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel daftar kelas">
              <table className="report-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <SortableTh label="Kelas" sortKey="name" sort={classSort} onToggle={(k) => setClassSort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                    <SortableTh label="Tingkat" sortKey="level" sort={classSort} onToggle={(k) => setClassSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <SortableTh label="Tahun Ajaran" sortKey="year" sort={classSort} onToggle={(k) => setClassSort((s) => nextSort(s, k))} style={{ minInlineSize: '11rem' }} />
                    <SortableTh label="Wali Kelas" sortKey="wali" sort={classSort} onToggle={(k) => setClassSort((s) => nextSort(s, k))} style={{ minInlineSize: '10.5rem', maxInlineSize: '14rem' }} />
                    <th scope="col" className="col-num-right" style={{ whiteSpace: 'nowrap', minInlineSize: '6rem' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredClasses.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        Belum ada data kelas yang cocok.
                      </td>
                    </tr>
                  ) : (
                    filteredClasses.map((c, idx) => {
                        const y = yearMap.get(c.academicYearId);
                        const homeroom = c.homeroomTeacherId ? teacherMap.get(c.homeroomTeacherId) : null;
                        return (
                          <tr key={c.id} className={idx >= pageSize ? 'print-only-row' : undefined}>
                            <td className="num">{idx + 1}</td>
                            <td style={{ fontWeight: 700 }}>{c.name}</td>
                            <td className="num">{formatNumericClassLevel(c.level)}</td>
                            <td>{y ? `${y.name} (${y.semester})` : '-'}</td>
                            <td className="cell-wrap">
                              <span className="cell-two-lines" title={homeroom?.name ?? 'Belum ditentukan'}>
                                {homeroom?.name ?? 'Belum ditentukan'}
                              </span>
                            </td>
                            <td className="col-num-right" style={{ whiteSpace: 'nowrap' }}>
                              <RowActionMenu
                                ariaLabel={`Aksi kelas ${c.name}`}
                                actions={[
                                  {
                                    key: 'edit',
                                    label: 'Edit',
                                    iconOnly: true,
                                    icon: <PencilSimple size={14} aria-hidden="true" />,
                                    onClick: () => openClassEdit(c),
                                  },
                                  {
                                    key: 'delete',
                                    label: 'Hapus',
                                    iconOnly: true,
                                    tone: 'danger',
                                    icon: <Trash size={14} aria-hidden="true" />,
                                    onClick: () =>
                                      setConfirmState({
                                        title: 'Hapus Rombongan Belajar',
                                        message: `Yakin ingin menghapus kelas ${c.name}? Kelas yang masih memiliki siswa terdaftar tidak akan dihapus.`,
                                        confirmLabel: 'Hapus Kelas',
                                        danger: true,
                                        onConfirm: () => void mutate('DELETE', `/classes/${c.id}`),
                                      }),
                                  },
                                ]}
                              />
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
                {filteredClasses.length === 0
                  ? '0 kelas'
                  : filteredClasses.length > pageSize
                    ? `Menampilkan 1–${pageSize} dari ${filteredClasses.length} kelas`
                    : `${filteredClasses.length} kelas`}
              </span>
            </div>
          </section>
        )}

        {tab === 'cards' && (
          <section className="panel-table">
            <div className="panel-table-head cards-table-head no-print">
              <div className="panel-table-filters" role="region" aria-label="Filter Kartu QR">
                {!isWali && (
                  <div className="field filter-select-target">
                    <label htmlFor="card-target" className="visually-hidden">Jenis Kartu</label>
                    <select
                      id="card-target"
                      className="control-input"
                      value={cardTarget}
                      onChange={(e) => setCardTarget(e.target.value as 'student' | 'teacher')}
                    >
                      <option value="student">Siswa</option>
                      <option value="teacher">Guru</option>
                    </select>
                  </div>
                )}

                {effectiveCardTarget === 'student' && (!isWali || classes.length > 1) && (
                  <div className="field filter-select-class">
                    <label htmlFor="card-class" className="visually-hidden">Kelas</label>
                    <select
                      id="card-class"
                      className="control-input"
                      value={cardClassId}
                      onChange={(e) => setCardClassId(e.target.value)}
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
              </div>

              <div className="page-actions panel-table-actions no-print">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={cardEntities.length === 0}
                  onClick={() => setPrintPreviewOpen(true)}
                  aria-label="Cetak Kartu QR"
                  title="Cetak"
                >
                  <md-ripple />
                  <Printer size={16} className="icon-indigo" aria-hidden="true" />
                  <span>Cetak</span>
                </button>
              </div>
            </div>

            <div className="panel-table-card-body">
              {cardEntities.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--ink-muted)' }}>
                  Tidak ada kartu QR aktif pada filter yang dipilih.
                </div>
              ) : (
                <div className="qr-card-grid">
                  {cardEntities.map((card) => (
                    <div key={`${effectiveCardTarget}-${card.id}`} className="qr-card-item">
                      <div className="qr-card-pair">
                        <article className="qr-id-card" aria-label={`Kartu depan ${card.name}`}>
                          <div className="qr-id-card-banner qr-id-card-banner-single">
                            <span>{schoolSetting?.name || 'PresensiQR'}</span>
                          </div>
                          <div className="qr-id-card-body qr-id-card-body-front">
                            <div className="qr-id-card-photo">
                              {card.photoUrl ? (
                                <img src={card.photoUrl} alt={`Foto ${card.name}`} />
                              ) : (
                                <span className="qr-id-card-avatar" aria-hidden="true">
                                  {initialsOf(card.name)}
                                </span>
                              )}
                            </div>
                            <div className="qr-id-card-meta">
                              <div
                                className={`qr-id-card-name${
                                  card.name.length > 28
                                    ? ' is-compact-xl'
                                    : card.name.length > 21
                                      ? ' is-compact'
                                      : ''
                                }`}
                              >
                                {card.name}
                              </div>
                              {card.sub && (
                                <div
                                  className={`qr-id-card-sub${
                                    card.sub.length > 28
                                      ? ' is-compact-xl'
                                      : card.sub.length > 19
                                        ? ' is-compact'
                                        : ''
                                  }`}
                                >
                                  {card.sub}
                                </div>
                              )}
                              <div className="qr-id-card-id mono">{card.identifier}</div>
                            </div>
                          </div>
                        </article>

                        <article className="qr-id-card" aria-label={`Kartu belakang QR ${card.name}`}>
                          <div className="qr-id-card-banner">
                            <span>{schoolSetting?.name || 'PresensiQR'}</span>
                            <span>{card.badge}</span>
                          </div>
                          <div className="qr-id-card-body">
                            <div className="qr-id-card-qr">
                              <QrCodeImage
                                value={card.qrToken}
                                size={126}
                                label={`QR ${card.name}`}
                                logoUrl={schoolSetting?.logoUrl}
                              />
                            </div>
                            <div className="qr-id-card-meta">
                              <div className="qr-id-card-name">{card.name}</div>
                              <div className="qr-id-card-id mono">{card.identifier}</div>
                            </div>
                          </div>
                          <div className="qr-id-card-foot">Pindai kartu ini di perangkat PresensiQR</div>
                        </article>
                      </div>

                      {!isWali && (
                        <div className="qr-id-card-actions no-print">
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Unduh kartu sisi depan (foto & identitas) format JPG"
                            onClick={() =>
                              void downloadQrCardImage({
                                schoolName: schoolSetting?.name ?? 'PresensiQR',
                                title: card.badge,
                                name: card.name,
                                subtitle: card.sub,
                                metaLabel: card.identifier,
                                qrToken: card.qrToken,
                                photoUrl: card.photoUrl,
                                side: 'front',
                                filename: `kartu-qr-${effectiveCardTarget}-${card.id}`,
                                format: 'jpeg',
                              })
                            }
                          >
                            <DownloadSimple size={14} className="icon-teal" aria-hidden="true" />
                            <span>Depan JPG</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Unduh kartu sisi belakang (QR code) format JPG"
                            onClick={() =>
                              void downloadQrCardImage({
                                schoolName: schoolSetting?.name ?? 'PresensiQR',
                                schoolLogoUrl: schoolSetting?.logoUrl,
                                title: card.badge,
                                name: card.name,
                                subtitle: card.sub,
                                metaLabel: card.identifier,
                                qrToken: card.qrToken,
                                side: 'back',
                                filename: `kartu-qr-${effectiveCardTarget}-${card.id}`,
                                format: 'jpeg',
                              })
                            }
                          >
                            <DownloadSimple size={14} className="icon-teal" aria-hidden="true" />
                            <span>Belakang JPG</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            title="Reset token QR (kartu lama hangus)"
                            onClick={() =>
                              setConfirmState({
                                title: 'Reset Token QR',
                                message: `Token QR baru akan diterbitkan untuk ${card.name}. Kartu QR lama langsung hangus dan tidak dapat dipindai, namun riwayat presensi tetap aman.`,
                                confirmLabel: 'Reset QR',
                                danger: true,
                                onConfirm: () =>
                                  void mutate(
                                    'POST',
                                    effectiveCardTarget === 'teacher'
                                      ? `/teachers/${card.id}/regenerate-qr`
                                      : `/students/${card.id}/regenerate-qr`,
                                    {},
                                  ),
                              })
                            }
                          >
                            <ArrowsClockwise size={14} className="icon-orange" aria-hidden="true" />
                            <span>Reset QR</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="panel-table-foot no-print num">
              <span>{cardEntities.length} kartu</span>
            </div>
          </section>
        )}

        {printPreviewOpen && (
          <>
            <style>{`@page { size: A4 portrait; margin: 10mm 15mm; @top-left { content: ""; } @top-center { content: ""; } @top-right { content: ""; } @bottom-left { content: ""; } @bottom-center { content: ""; } @bottom-right { content: ""; } }`}</style>
            <div className="print-only-qr-cards" aria-hidden="true">
              {cardEntities.map((card) => (
                <div key={`print-pair-${effectiveCardTarget}-${card.id}`} className="print-qr-card-pair">
                  <article className="print-qr-card">
                    <div className="print-qr-card-banner print-qr-card-banner-single">
                      <span>{schoolSetting?.name || 'PresensiQR'}</span>
                    </div>
                    <div className="print-qr-card-body print-qr-card-body-front">
                      <div className="print-qr-card-photo">
                        {card.photoUrl ? (
                          <img src={card.photoUrl} alt={`Foto ${card.name}`} />
                        ) : (
                          <span className="print-qr-card-avatar" aria-hidden="true">
                            {initialsOf(card.name)}
                          </span>
                        )}
                      </div>
                      <div className="print-qr-card-info">
                        <div
                          className={`print-qr-card-name${
                            card.name.length > 28
                              ? ' is-compact-xl'
                              : card.name.length > 21
                                ? ' is-compact'
                                : ''
                          }`}
                        >
                          {card.name}
                        </div>
                        {card.sub && (
                          <div
                            className={`print-qr-card-sub${
                              card.sub.length > 28
                                ? ' is-compact-xl'
                                : card.sub.length > 19
                                  ? ' is-compact'
                                  : ''
                            }`}
                          >
                            {card.sub}
                          </div>
                        )}
                        <div className="print-qr-card-id mono">{card.identifier}</div>
                      </div>
                    </div>
                  </article>

                  <article className="print-qr-card">
                    <div className="print-qr-card-banner">
                      <span>{schoolSetting?.name || 'PresensiQR'}</span>
                      <span>{card.badge}</span>
                    </div>
                    <div className="print-qr-card-body">
                      <div className="print-qr-card-qr">
                        <img src={printQrCodes[card.qrToken]} alt={`QR ${card.name}`} />
                      </div>
                      <div className="print-qr-card-info">
                        <div className="print-qr-card-name">{card.name}</div>
                        <div className="print-qr-card-id mono">{card.identifier}</div>
                      </div>
                    </div>
                    <div className="print-qr-card-foot">Pindai kartu ini di perangkat PresensiQR</div>
                  </article>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <NativeDialog
        open={studentModalOpen}
        onClose={() => setStudentModalOpen(false)}
        title={editingStudent ? 'Edit Data Siswa' : 'Tambah Siswa Baru'}
      >
        <form onSubmit={submitStudent}>
          <div className="form-stack">
            <div className="field">
              <label htmlFor="st-name">Nama Lengkap</label>
              <input
                id="st-name"
                type="text"
                className="control-input"
                value={studentForm.data.name}
                onChange={(e) => studentForm.setData('name', e.target.value)}
                required
              />
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="st-nisn">NISN</label>
                <input
                  id="st-nisn"
                  type="text"
                  className="control-input mono"
                  value={studentForm.data.nisn}
                  onChange={(e) => studentForm.setData('nisn', e.target.value)}
                />
                {studentForm.errors.nisn && <span className="error-msg">{studentForm.errors.nisn}</span>}
              </div>
              <div className="field">
                <label htmlFor="st-gender">Jenis Kelamin</label>
                <select
                  id="st-gender"
                  className="control-input"
                  value={studentForm.data.gender}
                  onChange={(e) => studentForm.setData('gender', e.target.value as 'L' | 'P')}
                >
                  <option value="L">Laki-laki</option>
                  <option value="P">Perempuan</option>
                </select>
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="st-class">Kelas</label>
                <select
                  id="st-class"
                  className="control-input"
                  value={studentForm.data.class_id}
                  onChange={(e) => studentForm.setData('class_id', e.target.value)}
                  required
                >
                  {classes.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="st-phone">No HP Orang Tua</label>
                <input
                  id="st-phone"
                  type="text"
                  className="control-input mono"
                  value={studentForm.data.parent_phone}
                  onChange={(e) => studentForm.setData('parent_phone', e.target.value)}
                />
              </div>
            </div>
            <PhotoUploadField
              label="Foto Siswa"
              currentUrl={editingStudent?.photoUrl ?? null}
              file={studentForm.data.photo}
              photoUrl={studentForm.data.photo_url}
              removed={studentForm.data.remove_photo}
              disabled={studentForm.processing}
              error={studentForm.errors.photo}
              onChange={({ file, photoUrl, removed }) =>
                studentForm.setData({ photo: file, photo_url: photoUrl, remove_photo: removed })
              }
            />
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setStudentModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={studentForm.processing}>
              <span>{studentForm.processing ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={teacherModalOpen}
        onClose={() => setTeacherModalOpen(false)}
        title={
          editingTeacher
            ? isWakaOnly
              ? `Edit Jabatan & Tugas — ${editingTeacher.name}`
              : 'Edit Data Guru'
            : 'Tambah Guru Baru'
        }
      >
        <form onSubmit={submitTeacher}>
          <div className="form-stack">
            {!isWakaOnly && (
              <>
                <div className="field">
                  <label htmlFor="tr-name">Nama Lengkap &amp; Gelar</label>
                  <input
                    id="tr-name"
                    type="text"
                    className="control-input"
                    value={teacherForm.data.name}
                    onChange={(e) => teacherForm.setData('name', e.target.value)}
                    required
                  />
                  {teacherForm.errors.name && <span className="error-msg">{teacherForm.errors.name}</span>}
                </div>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="tr-nip">PegID / NIP</label>
                    <input
                      id="tr-nip"
                      type="text"
                      className="control-input mono"
                      value={teacherForm.data.nip}
                      onChange={(e) => teacherForm.setData('nip', e.target.value)}
                    />
                    {teacherForm.errors.nip && <span className="error-msg">{teacherForm.errors.nip}</span>}
                  </div>
                  <div className="field">
                    <label htmlFor="tr-nuptk">NUPTK</label>
                    <input
                      id="tr-nuptk"
                      type="text"
                      className="control-input mono"
                      value={teacherForm.data.nuptk}
                      onChange={(e) => teacherForm.setData('nuptk', e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="tr-phone">No HP</label>
                  <input
                    id="tr-phone"
                    type="text"
                    className="control-input mono"
                    value={teacherForm.data.phone}
                    onChange={(e) => teacherForm.setData('phone', e.target.value)}
                  />
                </div>
                <PhotoUploadField
                  label="Foto Guru"
                  currentUrl={editingTeacher?.photoUrl ?? null}
                  file={teacherForm.data.photo}
                  photoUrl={teacherForm.data.photo_url}
                  removed={teacherForm.data.remove_photo}
                  disabled={teacherForm.processing}
                  error={teacherForm.errors.photo}
                  onChange={({ file, photoUrl, removed }) =>
                    teacherForm.setData({ photo: file, photo_url: photoUrl, remove_photo: removed })
                  }
                />
              </>
            )}

            <div className="field">
              <label htmlFor="tr-pos">Jabatan</label>
              <select
                id="tr-pos"
                className="control-input"
                value={teacherForm.data.position}
                onChange={(e) => teacherForm.setData('position', e.target.value)}
                required
              >
                {teacherForm.data.position && !MTS_JABATAN_SET.has(teacherForm.data.position) && (
                  <option value={teacherForm.data.position}>{teacherForm.data.position}</option>
                )}
                {MTS_JABATAN_GROUPS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {teacherForm.errors.position && <span className="error-msg">{teacherForm.errors.position}</span>}
            </div>

            <div className="field">
              <label htmlFor="tr-tasks">Tugas Tambahan</label>
              {(() => {
                const selectedAdditionalTask = teacherForm.data.additional_tasks[0] ?? '';
                const hasLockedWaka =
                  isWakaOnly &&
                  teacherForm.data.additional_tasks.some((t) => t.toLowerCase() === 'waka kurikulum');
                const selectValue = customTaskMode
                  ? CUSTOM_TASK_OPTION
                  : hasLockedWaka
                    ? 'Waka Kurikulum'
                    : selectedAdditionalTask;
                return (
                  <>
                    <select
                      id="tr-tasks"
                      name="additional_tasks_picker"
                      className="control-input"
                      value={selectValue}
                      disabled={hasLockedWaka}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (value === CUSTOM_TASK_OPTION) {
                          setCustomTaskMode(true);
                          setTaskDraft(
                            selectedAdditionalTask &&
                              !MTS_TUGAS_TAMBAHAN_VALUE_SET.has(selectedAdditionalTask.toLowerCase())
                              ? selectedAdditionalTask
                              : '',
                          );
                          queueMicrotask(() => customTaskInputRef.current?.focus());
                          return;
                        }
                        setCustomTaskMode(false);
                        setTaskDraft('');
                        teacherForm.setData('additional_tasks', value ? [value] : []);
                      }}
                    >
                      <option value="">— Tidak ada tugas tambahan —</option>
                      {selectedAdditionalTask &&
                        !hasLockedWaka &&
                        !MTS_TUGAS_TAMBAHAN_VALUE_SET.has(selectedAdditionalTask.toLowerCase()) && (
                          <option value={selectedAdditionalTask}>{selectedAdditionalTask}</option>
                        )}
                      {MTS_TUGAS_TAMBAHAN_GROUPS.map((group) => {
                        const options = group.options.filter(
                          (opt) => !opt.adminOnly || isAdmin || (hasLockedWaka && opt.value === 'Waka Kurikulum'),
                        );
                        if (options.length === 0) return null;
                        return (
                          <optgroup key={group.label} label={group.label}>
                            {options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        );
                      })}
                      {!hasLockedWaka && (
                        <optgroup label="Lainnya">
                          <option value={CUSTOM_TASK_OPTION}>Lainnya (tulis manual)...</option>
                        </optgroup>
                      )}
                    </select>
                    {customTaskMode && !hasLockedWaka && (
                      <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <input
                          ref={customTaskInputRef}
                          id="tr-tasks-custom"
                          type="text"
                          className="control-input"
                          aria-label="Tulis nama tugas tambahan"
                          placeholder="Tulis nama tugas tambahan, lalu tekan Terapkan"
                          maxLength={80}
                          value={taskDraft}
                          onChange={(e) => setTaskDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              applyCustomAdditionalTask(taskDraft);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={!taskDraft.trim()}
                          onClick={() => applyCustomAdditionalTask(taskDraft)}
                        >
                          Terapkan
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setTaskDraft('');
                            setCustomTaskMode(false);
                          }}
                        >
                          Batal
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
              {teacherForm.errors.additional_tasks && (
                <span className="error-msg">{teacherForm.errors.additional_tasks}</span>
              )}
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setTeacherModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={teacherForm.processing}>
              <span>{teacherForm.processing ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={accountModalTeacher !== null}
        onClose={() => setAccountModalTeacher(null)}
        title={accountModalTeacher ? `Buat Akun — ${accountModalTeacher.name}` : 'Buat Akun Guru'}
      >
        <form onSubmit={submitTeacherAccount}>
          <div className="form-stack">
            <div className="field">
              <label htmlFor="ta-username">Nama Pengguna (PegID / NUPTK)</label>
              <input
                id="ta-username"
                type="text"
                className="control-input mono"
                value={accountModalTeacher ? accountModalTeacher.nip || accountModalTeacher.nuptk || '' : ''}
                readOnly
              />
              {(teacherAccountForm.errors as Record<string, string>).username && (
                <span className="error-msg">{(teacherAccountForm.errors as Record<string, string>).username}</span>
              )}
            </div>
            <div className="field">
              <label htmlFor="ta-role">Peran Akun</label>
              <select
                id="ta-role"
                className="control-input"
                value={teacherAccountForm.data.role}
                onChange={(e) => teacherAccountForm.setData('role', e.target.value as 'guru' | 'wali_kelas')}
              >
                <option value="guru">Guru</option>
                <option value="wali_kelas">Wali Kelas</option>
              </select>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="ta-pass">Kata Sandi (min. 6 karakter)</label>
                <input
                  id="ta-pass"
                  type="password"
                  className="control-input"
                  value={teacherAccountForm.data.password}
                  onChange={(e) => teacherAccountForm.setData('password', e.target.value)}
                  minLength={6}
                  required
                />
                {teacherAccountForm.errors.password && (
                  <span className="error-msg">{teacherAccountForm.errors.password}</span>
                )}
              </div>
              <div className="field">
                <label htmlFor="ta-pin">PIN Pemindai QR (opsional)</label>
                <input
                  id="ta-pin"
                  type="password"
                  className="control-input mono"
                  value={teacherAccountForm.data.kiosk_pin}
                  onChange={(e) => teacherAccountForm.setData('kiosk_pin', e.target.value)}
                  minLength={4}
                />
                {teacherAccountForm.errors.kiosk_pin && (
                  <span className="error-msg">{teacherAccountForm.errors.kiosk_pin}</span>
                )}
              </div>
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setAccountModalTeacher(null)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={teacherAccountForm.processing}>
              <span>{teacherAccountForm.processing ? 'Membuat...' : 'Buat Akun'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={resetModalTeacher !== null}
        onClose={() => setResetModalTeacher(null)}
        title={resetModalTeacher ? `Reset Pass — ${resetModalTeacher.name}` : 'Reset Pass Guru'}
      >
        <form onSubmit={submitTeacherResetPassword}>
          <div className="form-stack">
            <div className="field">
              <label htmlFor="trp-username">Nama Pengguna (PegID / NUPTK)</label>
              <input
                id="trp-username"
                type="text"
                className="control-input mono"
                value={resetModalTeacher ? resetModalTeacher.nip || resetModalTeacher.nuptk || '' : ''}
                readOnly
              />
            </div>
            <div className="field">
              <label htmlFor="trp-pass">Password Baru (min. 6 karakter)</label>
              <div className="photo-input-row">
                <div className="pass-input-wrap">
                  <input
                    id="trp-pass"
                    type={showResetInputPass ? 'text' : 'password'}
                    className="control-input"
                    value={teacherResetPassForm.data.password}
                    onChange={(e) => teacherResetPassForm.setData('password', e.target.value)}
                    minLength={6}
                    required
                  />
                  <button
                    type="button"
                    className="pass-input-eye"
                    aria-label={showResetInputPass ? 'Sembunyikan password' : 'Lihat password'}
                    title={showResetInputPass ? 'Sembunyikan password' : 'Lihat password'}
                    onClick={() => setShowResetInputPass((v) => !v)}
                  >
                    {showResetInputPass ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn photo-upload-trigger"
                  onClick={() => {
                    teacherResetPassForm.setData('password', generateReadablePassword());
                    setShowResetInputPass(true);
                  }}
                >
                  <md-ripple />
                  <span>Acak</span>
                </button>
              </div>
              {teacherResetPassForm.errors.password && (
                <span className="error-msg">{teacherResetPassForm.errors.password}</span>
              )}
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setResetModalTeacher(null)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={teacherResetPassForm.processing}>
              <span>{teacherResetPassForm.processing ? 'Menyimpan...' : 'Reset Pass'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={classModalOpen}
        onClose={() => setClassModalOpen(false)}
        title={editingClass ? 'Edit Rombongan Belajar' : 'Tambah Kelas Baru'}
      >
        <form onSubmit={submitClass}>
          <div className="form-stack">
            <div className="grid-2">
              <div className="field">
                <label htmlFor="cl-name">Nama Kelas</label>
                <input
                  id="cl-name"
                  type="text"
                  className="control-input"
                  placeholder="Contoh: VII-B"
                  value={classForm.data.name}
                  onChange={(e) => classForm.setData('name', e.target.value)}
                  required
                />
                {classForm.errors.name && <div className="error-msg">{classForm.errors.name}</div>}
              </div>
              <div className="field">
                <label htmlFor="cl-level">Tingkat</label>
                <input
                  id="cl-level"
                  type="number"
                  min={1}
                  max={12}
                  step={1}
                  inputMode="numeric"
                  className="control-input num"
                  placeholder="Contoh: 7, 8, atau 9"
                  value={classForm.data.level}
                  onChange={(e) => classForm.setData('level', e.target.value)}
                  required
                />
                {classForm.errors.level && <div className="error-msg">{classForm.errors.level}</div>}
              </div>
            </div>
            <div className="field">
              <label htmlFor="cl-wali">Wali Kelas</label>
              <select
                id="cl-wali"
                className="control-input"
                value={classForm.data.homeroom_teacher_id}
                onChange={(e) => classForm.setData('homeroom_teacher_id', e.target.value)}
              >
                <option value="">-- Belum ditentukan --</option>
                {teachers
                  .filter((t) => t.isActive)
                  .map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.name}
                    </option>
                  ))}
              </select>
              {classForm.errors.homeroom_teacher_id && (
                <div className="error-msg">{classForm.errors.homeroom_teacher_id}</div>
              )}
            </div>
            {classForm.errors.academic_year_id && (
              <div className="error-msg">{classForm.errors.academic_year_id}</div>
            )}
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setClassModalOpen(false)}>Batal</button>
            <button type="submit" className="btn btn-primary" disabled={classForm.processing}>
              <span>{classForm.processing ? 'Menyimpan...' : 'Simpan'}</span>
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

      <CarryOverModal
        open={carryOverScope !== null}
        onClose={() => setCarryOverScope(null)}
        scope={carryOverScope ?? 'classes'}
        academicYears={academicYears}
        activeAcademicYear={activeAcademicYear}
      />

      <NativeDialog
        open={importError !== null}
        onClose={() => setImportError(null)}
        title="Impor Gagal"
      >
        <p style={{ margin: 0 }}>{importError}</p>
        <div className="dialog-footer" style={{ paddingInline: 0, paddingBlockEnd: 0, marginTop: '1.15rem', border: 0 }}>
          <button type="button" className="btn btn-primary" onClick={() => setImportError(null)}>
            Tutup
          </button>
        </div>
      </NativeDialog>
    </>
  );
}
