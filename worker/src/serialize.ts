import { parseAdditionalTasks } from './context';
import { isoToIsoString } from './time';
import type {
  AcademicYearRow,
  AttendanceLogRow,
  AttendanceRow,
  AttendanceRuleRow,
  CalendarEventRow,
  ClassRow,
  HolidayRow,
  SchoolSettingRow,
  StudentRow,
  SubjectRow,
  TeacherPicketScheduleRow,
  TeacherRow,
  UserRow,
} from './types';

export function stripInactiveSuffix(position: string | null | undefined): string | null {
  if (!position) return null;
  const cleaned = position.trim().replace(/\s*\(\s*nonaktif\s*\)\s*$/iu, '').trim();
  return cleaned !== '' ? cleaned : null;
}

export function teacherPositionLabel(t: Pick<TeacherRow, 'position' | 'is_active'>): string {
  let pos = String(t.position ?? '').trim();
  if (t.is_active) {
    pos = stripInactiveSuffix(pos) ?? '';
  }
  return pos !== '' ? pos : 'Guru';
}

export function serializeAcademicYear(year: AcademicYearRow) {
  return {
    id: Number(year.id),
    name: year.name,
    semester: year.semester,
    startDate: year.start_date ?? '',
    endDate: year.end_date ?? '',
    isActive: Boolean(year.is_active),
  };
}

export function serializeClassroom(c: ClassRow, homeroomTeacher?: { name: string; nip: string | null } | null) {
  return {
    id: Number(c.id),
    academicYearId: Number(c.academic_year_id),
    name: c.name,
    level: c.level,
    homeroomTeacherId: c.homeroom_teacher_id ? Number(c.homeroom_teacher_id) : null,
    homeroomTeacherName: homeroomTeacher ? homeroomTeacher.name : null,
    homeroomTeacherNip: homeroomTeacher ? homeroomTeacher.nip || null : null,
  };
}

export function photoVersion(path: string | null | undefined): string {
  if (!path) return '';
  const base = path.split('/').pop() ?? '';
  const stem = base.split('.')[0] ?? '';
  return stem || '1';
}

export function resolveEntityPhotoUrl(
  target: 'teachers' | 'students' | 'users',
  id: number | string,
  path: string | null | undefined,
): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `/photos/${target}/${id}?v=${encodeURIComponent(photoVersion(path))}`;
}

export function serializeTeacher(t: TeacherRow, includeQrToken = true) {
  return {
    id: Number(t.id),
    nip: t.nip ?? '',
    nuptk: t.nuptk ?? '',
    name: t.name,
    position: teacherPositionLabel(t),
    additionalTasks: parseAdditionalTasks(t.additional_tasks),
    phone: t.phone ?? '',
    photoUrl: resolveEntityPhotoUrl('teachers', t.id, t.photo_path),
    qrToken: includeQrToken ? t.qr_token : '',
    isActive: Boolean(t.is_active),
  };
}

export function serializeStudent(s: StudentRow, includeQrToken = true) {
  return {
    id: Number(s.id),
    nisn: s.nisn ?? '',
    nis: s.nis ?? '',
    name: s.name,
    gender: s.gender,
    classId: Number(s.class_id),
    parentPhone: s.parent_phone ?? '',
    photoUrl: resolveEntityPhotoUrl('students', s.id, s.photo_path),
    qrToken: includeQrToken ? s.qr_token : '',
    isActive: Boolean(s.is_active),
  };
}

export function serializeUser(u: UserRow) {
  return {
    id: Number(u.id),
    name: u.name,
    username: u.username,
    role: u.role,
    teacherId: u.teacher_id ? Number(u.teacher_id) : null,
    photoUrl: resolveEntityPhotoUrl('users', u.id, u.photo_path ?? null),
    hasKioskPin: Boolean(u.kiosk_pin_hash),
    isActive: Boolean(u.is_active),
  };
}

export function serializeRule(r: AttendanceRuleRow) {
  return {
    id: Number(r.id),
    targetType: r.target_type,
    dayOfWeek: r.day_of_week !== null && r.day_of_week !== undefined ? Number(r.day_of_week) : null,
    checkInTime: r.check_in_time,
    lateToleranceMinutes: Number(r.late_tolerance_minutes),
    checkInCutoffTime: r.check_in_cutoff_time,
    checkOutStartTime: r.check_out_start_time,
  };
}

export function serializeHoliday(h: HolidayRow) {
  return {
    id: Number(h.id),
    date: h.date ?? '',
    endDate: h.end_date ?? h.date ?? '',
    name: h.name,
    description: h.description ?? '',
    isNational: Boolean(h.is_national),
  };
}

export function serializeCalendarEvent(e: CalendarEventRow) {
  return {
    id: Number(e.id),
    startDate: e.start_date ?? '',
    endDate: e.end_date ?? e.start_date ?? '',
    title: e.title,
    category: e.category,
    description: e.description ?? '',
    source: e.source ?? '',
    academicYear: e.academic_year ?? '',
  };
}

export function serializePicketSchedule(
  row: TeacherPicketScheduleRow & {
    teachers?: { name: string; nip: string | null; is_active: boolean } | { name: string; nip: string | null; is_active: boolean }[] | null;
  },
) {
  const teacher = Array.isArray(row.teachers) ? (row.teachers[0] ?? null) : row.teachers;
  return {
    id: Number(row.id),
    teacherId: Number(row.teacher_id),
    teacherName: teacher?.name ?? '-',
    teacherNip: teacher?.nip ?? null,
    teacherActive: teacher ? Boolean(teacher.is_active) : null,
    dayOfWeek: Number(row.day_of_week),
    jamMasuk: row.jam_masuk ?? null,
    jamPulang: row.jam_pulang ?? null,
    kegiatan: row.kegiatan ?? null,
  };
}

export function serializeSubject(row: SubjectRow) {
  return {
    id: Number(row.id),
    curriculum: row.curriculum || 'Kurikulum Merdeka',
    name: row.name,
    groupName: row.group_name || 'Umum',
    major: row.major || 'UMUM',
    jjm: Number(row.jjm) || 0,
  };
}

export function serializeAttendance(a: AttendanceRow) {
  return {
    id: Number(a.id),
    date: a.date ?? '',
    attendableType: a.attendable_type,
    attendableId: Number(a.attendable_id),
    checkIn: a.check_in,
    checkOut: a.check_out,
    lastScannedAt: isoToIsoString(a.last_scanned_at),
    status: a.status,
    notes: a.notes ?? '',
    recordedBy: a.recorded_by ? Number(a.recorded_by) : null,
    updatedBy: a.updated_by ? Number(a.updated_by) : null,
  };
}

export function serializeLog(log: AttendanceLogRow, actorName?: string | null) {
  return {
    id: Number(log.id),
    attendanceId: Number(log.attendance_id),
    actorId: log.actor_id ? Number(log.actor_id) : null,
    actorName: actorName || 'Sistem Otomatis',
    action: log.action,
    oldValues: log.old_values ?? null,
    newValues: log.new_values ?? null,
    reason: log.reason ?? '',
    createdAt: isoToIsoString(log.created_at) ?? '',
  };
}

export function serializeSchoolSetting(s: SchoolSettingRow) {
  let days: number[] = [1, 2, 3, 4, 5];
  if (Array.isArray(s.operational_days)) {
    days = s.operational_days.map(Number);
  } else if (typeof s.operational_days === 'string') {
    try {
      const parsed = JSON.parse(s.operational_days);
      if (Array.isArray(parsed)) days = parsed.map(Number);
    } catch {
      // keep default
    }
  }
  const siteKey = (s.recaptcha_site_key ?? '').trim();
  const hasSecret = Boolean((s.recaptcha_secret_key ?? '').trim());
  const recaptchaEnabled = Boolean(s.recaptcha_enabled);
  return {
    id: Number(s.id),
    name: s.name,
    npsn: s.npsn,
    address: s.address,
    logoUrl: s.logo_path ? `/school-logo?v=${Math.floor(new Date(s.updated_at).getTime() / 1000) || 1}` : null,
    principalName: s.principal_name,
    principalNip: s.principal_nip ?? '',
    timezone: s.timezone,
    operationalDays: days,
    scanCooldownMinutes: Number(s.scan_cooldown_minutes),
    picketLocationEnabled: Boolean(s.picket_location_enabled),
    locationLatitude: s.location_latitude !== null && s.location_latitude !== undefined && s.location_latitude !== ''
      ? Number(s.location_latitude)
      : null,
    locationLongitude: s.location_longitude !== null && s.location_longitude !== undefined && s.location_longitude !== ''
      ? Number(s.location_longitude)
      : null,
    locationRadiusMeters: Number(s.location_radius_meters) || 100,
    recaptchaEnabled,
    recaptchaSiteKey: siteKey,
    hasRecaptchaSecret: hasSecret,
    recaptchaActive: recaptchaEnabled && siteKey !== '' && hasSecret,
    activeCurriculum: (s.active_curriculum ?? '').trim() || null,
    scanSoundEnabled: s.scan_sound_enabled !== false,
    scanVoiceEnabled: s.scan_voice_enabled !== false,
    scanNotifySuccess: s.scan_notify_success !== false,
    scanNotifyError: s.scan_notify_error !== false,
    scanNotifyBrowser: Boolean(s.scan_notify_browser),
  };
}
