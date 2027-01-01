import type { Db } from './db';

export interface Env {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  LOCAL_DB?: Db;
  ASSETS: Fetcher;
}

export type Role = 'admin' | 'piket' | 'wali_kelas' | 'guru' | 'kepala_madrasah';
export type AttendableType = 'teacher' | 'student';
export type AttendanceStatus = 'hadir' | 'terlambat' | 'sakit' | 'izin' | 'dinas' | 'alpa';

export interface SchoolSettingRow {
  id: number;
  name: string;
  npsn: string;
  address: string;
  logo_path: string | null;
  principal_name: string;
  principal_nip: string | null;
  timezone: string;
  operational_days: number[] | string;
  scan_cooldown_minutes: number;
  picket_location_enabled?: boolean;
  location_latitude?: number | string | null;
  location_longitude?: number | string | null;
  location_radius_meters?: number | null;
  recaptcha_enabled?: boolean;
  recaptcha_site_key?: string | null;
  recaptcha_secret_key?: string | null;
  active_curriculum?: string | null;
  scan_sound_enabled?: boolean;
  scan_voice_enabled?: boolean;
  scan_notify_success?: boolean;
  scan_notify_error?: boolean;
  scan_notify_browser?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AcademicYearRow {
  id: number;
  name: string;
  semester: 'ganjil' | 'genap';
  start_date: string;
  end_date: string;
  is_active: boolean;
}

export interface TeacherRow {
  id: number;
  nip: string | null;
  nuptk: string | null;
  name: string;
  position: string;
  additional_tasks?: string[] | string | null;
  phone: string | null;
  photo_path: string | null;
  qr_token: string;
  is_active: boolean;
}

export interface UserRow {
  id: number;
  name: string;
  username: string;
  password_hash: string;
  role: Role;
  teacher_id: number | null;
  photo_path?: string | null;
  kiosk_pin_hash: string | null;
  is_active: boolean;
  must_change_password?: boolean;
}

export interface ClassRow {
  id: number;
  academic_year_id: number;
  name: string;
  level: string;
  homeroom_teacher_id: number | null;
}

export interface StudentRow {
  id: number;
  academic_year_id?: number | null;
  nisn: string | null;
  nis: string | null;
  name: string;
  gender: 'L' | 'P';
  class_id: number;
  parent_phone: string | null;
  photo_path: string | null;
  qr_token: string;
  is_active: boolean;
}

export interface AttendanceRuleRow {
  id: number;
  target_type: AttendableType;
  day_of_week: number | null;
  check_in_time: string;
  late_tolerance_minutes: number;
  check_in_cutoff_time: string;
  check_out_start_time: string;
}

export interface HolidayRow {
  id: number;
  date: string;
  end_date?: string | null;
  name: string;
  description: string | null;
  is_national: boolean;
}

export interface CalendarEventRow {
  id: number;
  start_date: string;
  end_date: string;
  title: string;
  category: string;
  description: string | null;
  source: string | null;
  academic_year: string | null;
}

export interface AttendanceRow {
  id: number;
  date: string;
  attendable_type: AttendableType;
  attendable_id: number;
  check_in: string | null;
  check_out: string | null;
  last_scanned_at: string | null;
  status: AttendanceStatus;
  notes: string | null;
  recorded_by: number | null;
  updated_by: number | null;
}

export interface AttendanceLogRow {
  id: number;
  attendance_id: number;
  actor_id: number | null;
  action: 'manual_create' | 'admin_correction' | 'alpa_override' | 'auto_alpa';
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown>;
  reason: string | null;
  created_at: string;
}

export interface TeachingScheduleRow {
  id: number;
  academic_year_id?: number | null;
  teacher_id: number;
  day_of_week: number;
  mapel: string;
  kelas: string | null;
  jam_ke: string | null;
  keterangan: string | null;
}

export interface TeacherPicketScheduleRow {
  id: number;
  academic_year_id?: number | null;
  teacher_id: number;
  day_of_week: number;
  jam_masuk: string | null;
  jam_pulang: string | null;
  kegiatan: string | null;
}

export interface SubjectRow {
  id: number;
  curriculum: string;
  name: string;
  group_name: string;
  major: string;
  jjm: number;
}

export interface AuthUser {
  id: number;
  name: string;
  username: string;
  role: Role;
  teacher_id: number | null;
  photoUrl?: string | null;
  kiosk_pin_hash: string | null;
  is_active: boolean;
  homeroomClassIds: number[];
  additionalTasks: string[];
  isWakaKurikulum: boolean;
  isStudentPicketToday: boolean;
  must_change_password?: boolean;
}

export interface PageResult {
  component: string;
  props: Record<string, unknown>;
  url: string;
}
