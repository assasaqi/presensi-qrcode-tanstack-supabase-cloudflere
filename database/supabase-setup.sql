-- =====================================================================
-- PresensiQR — Setup Khusus Supabase (jalankan setelah database/schema.sql)
-- Mengaktifkan RLS ketat (hanya service_role / Worker yang mengakses DB),
-- membuat bucket Storage privat `school-logos`, dan mengisi seed awal + Kaldik.
-- =====================================================================

-- 1. Kunci akses langsung anon/authenticated lewat PostgREST (semua lewat Worker)
do $$
declare
  t text;
begin
  foreach t in array array[
    'school_settings', 'academic_years', 'teachers', 'users', 'classes',
    'students', 'attendance_rules', 'holidays', 'calendar_events',
    'attendances', 'attendance_logs', 'teaching_schedules',
    'teacher_picket_schedules', 'subjects', 'sessions'
  ]
  loop
    execute format('alter table public.%1$I enable row level security', t);
  end loop;
end;
$$;

-- Pastikan role backend (service_role / sb_secret) punya izin penuh atas tabel & sequence public
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

-- 2. Bucket Storage privat untuk logo sekolah
insert into storage.buckets (id, name, public)
values ('school-logos', 'school-logos', false)
on conflict (id) do nothing;

-- 3. Seed pengaturan sekolah & aturan jam default (idempotent)
alter table public.school_settings add column if not exists active_curriculum varchar(100);

insert into public.school_settings
  (name, npsn, address, principal_name, principal_nip, timezone, operational_days, scan_cooldown_minutes)
select 'Sekolah PresensiQR', '', '', '', null, 'Asia/Jakarta', '[1,2,3,4,5]'::jsonb, 5
where not exists (select 1 from public.school_settings);

insert into public.academic_years (name, semester, start_date, end_date, is_active)
select '2026/2027', 'ganjil', '2026-07-01'::date, '2026-12-31'::date, true
where not exists (select 1 from public.academic_years where is_active);

insert into public.attendance_rules (target_type, day_of_week, check_in_time, late_tolerance_minutes, check_in_cutoff_time, check_out_start_time)
select v.target_type, v.day_of_week, v.check_in_time, v.late_tolerance_minutes, v.check_in_cutoff_time, v.check_out_start_time
from (
  values
    ('student', null::smallint, '07:00', 15::smallint, '10:30', '13:30'),
    ('student', 5::smallint,    '07:00', 15::smallint, '09:30', '11:30'),
    ('teacher', null::smallint, '06:45', 15::smallint, '11:00', '14:00'),
    ('teacher', 5::smallint,    '06:45', 15::smallint, '10:00', '12:00')
) as v(target_type, day_of_week, check_in_time, late_tolerance_minutes, check_in_cutoff_time, check_out_start_time)
where not exists (
  select 1 from public.attendance_rules r
  where r.target_type = v.target_type
    and (r.day_of_week is not distinct from v.day_of_week)
);

-- 4. Seed Kaldik Kemenag TA 2026/2027 (idempotent)
insert into public.calendar_events (start_date, end_date, title, category, description, source, academic_year)
select v.start_date::date, v.end_date::date, v.title, v.category, v.description,
       'Keputusan Dirjen Pendis Kemenag No. 4860 Tahun 2026', '2026/2027'
from (
  values
    ('2026-07-13', '2026-07-13', 'Awal Masuk Tahun Ajaran 2026/2027', 'semester', 'Hari pertama masuk madrasah untuk Tahun Ajaran 2026/2027.'),
    ('2026-07-13', '2026-07-18', 'Pengenalan Lingkungan Madrasah (MPLS)', 'mpls', 'Rentang waktu pengenalan lingkungan madrasah bagi murid baru.'),
    ('2026-11-23', '2026-12-05', 'Asesmen Sumatif Akhir Semester (ASAS) Gasal', 'asesmen', 'Rentang pelaksanaan Asesmen Sumatif Akhir Semester gasal.'),
    ('2026-12-18', '2026-12-19', 'Penyerahan Laporan Hasil Belajar Semester Gasal', 'rapor', 'Pembagian rapor semester gasal, menyesuaikan hari efektif madrasah.'),
    ('2027-01-03', '2027-01-03', 'Hari Amal Bakti (HAB) Kementerian Agama RI', 'kegiatan', 'Peringatan Hari Amal Bakti Kementerian Agama RI.'),
    ('2027-01-04', '2027-01-04', 'Awal Masuk Semester Genap 2026/2027', 'semester', 'Hari pertama kegiatan pembelajaran semester genap Tahun Ajaran 2026/2027.'),
    ('2027-03-29', '2027-05-15', 'Ujian Madrasah (UM)', 'ujian', 'Rentang waktu pelaksanaan Ujian Madrasah.'),
    ('2027-05-24', '2027-06-05', 'Asesmen Sumatif Akhir Semester (ASAS) Genap', 'asesmen', 'Perkiraan rentang waktu pelaksanaan ASAS semester genap.'),
    ('2027-06-18', '2027-06-19', 'Penyerahan Laporan Hasil Belajar Semester Genap', 'rapor', 'Pembagian rapor semester genap, menyesuaikan hari efektif madrasah.')
) as v(start_date, end_date, title, category, description)
where not exists (
  select 1 from public.calendar_events e
  where e.title = v.title and e.start_date = v.start_date::date and e.end_date = v.end_date::date
);

-- 5. Seed hari libur nasional & madrasah 2026-2027 (idempotent)
insert into public.holidays (date, end_date, name, description, is_national)
select v.start_date::date, v.end_date::date, v.name, v.description, v.is_national
from (
  values
    ('2026-01-01', '2026-01-01', 'Tahun Baru Masehi 2026', 'Hari libur nasional 2026 (SKB 3 Menteri).', true),
    ('2026-05-01', '2026-05-01', 'Hari Buruh Internasional', 'Hari libur nasional 2026 (SKB 3 Menteri).', true),
    ('2026-06-01', '2026-06-01', 'Hari Lahir Pancasila', 'Hari libur nasional 2026 (SKB 3 Menteri).', true),
    ('2026-08-17', '2026-08-17', 'Hari Kemerdekaan RI', 'Hari libur nasional 2026 (SKB 3 Menteri).', true),
    ('2026-12-21', '2027-01-02', 'Libur Semester Gasal', 'Libur semester gasal Tahun Ajaran 2026/2027 (Kaldik Kemenag TA 2026/2027).', false),
    ('2026-12-24', '2026-12-24', 'Cuti Bersama Hari Raya Natal', 'Cuti bersama 2026 (SKB 3 Menteri).', true),
    ('2026-12-25', '2026-12-25', 'Hari Raya Natal', 'Hari libur nasional 2026 (SKB 3 Menteri).', true),
    ('2027-01-01', '2027-01-01', 'Tahun Baru Masehi 2027', 'Hari libur nasional 2027 (SKB 3 Menteri).', true),
    ('2027-03-06', '2027-03-13', 'Libur Sekitar Idulfitri 1448 H', 'Libur sekitar Hari Raya Idulfitri 1448 H, menyesuaikan ketetapan pemerintah (Kaldik Kemenag TA 2026/2027).', false),
    ('2027-06-21', '2027-07-10', 'Libur Akhir Tahun Ajaran 2026/2027', 'Libur akhir Tahun Ajaran 2026/2027 (Kaldik Kemenag TA 2026/2027).', false),
    ('2027-08-17', '2027-08-17', 'Hari Kemerdekaan RI', 'Hari libur nasional 2027 (SKB 3 Menteri).', true)
) as v(start_date, end_date, name, description, is_national)
where not exists (
  select 1 from public.holidays h where h.date = v.start_date::date
);

-- 6. Seed mata pelajaran default Kurikulum Merdeka (idempotent)
insert into public.subjects (curriculum, name, group_name, major, jjm)
select v.curriculum, v.name, v.group_name, v.major, v.jjm
from (
  values
    ('Kurikulum Merdeka', 'Al-Qur''an Hadis', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Akidah Akhlak', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Fiqih', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Sejarah Kebudayaan Islam (SKI)', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Bahasa Arab', 'Agama', 'UMUM', 3::smallint),
    ('Kurikulum Merdeka', 'Pendidikan Pancasila', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Bahasa Indonesia', 'Umum', 'UMUM', 5::smallint),
    ('Kurikulum Merdeka', 'Matematika', 'Umum', 'UMUM', 4::smallint),
    ('Kurikulum Merdeka', 'IPA', 'Umum', 'UMUM', 4::smallint),
    ('Kurikulum Merdeka', 'IPS', 'Umum', 'UMUM', 3::smallint),
    ('Kurikulum Merdeka', 'Bahasa Inggris', 'Umum', 'UMUM', 3::smallint),
    ('Kurikulum Merdeka', 'PJOK', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Informatika', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Seni Budaya', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Prakarya', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Merdeka', 'Bimbingan dan Konseling (BK)', 'Layanan', 'UMUM', 2::smallint)
) as v(curriculum, name, group_name, major, jjm)
where not exists (select 1 from public.subjects where curriculum = v.curriculum);

-- 7. Seed mata pelajaran Kurikulum Berbasis Cinta (KBC) MTs - KMA 1503 Tahun 2025 (idempotent)
insert into public.subjects (curriculum, name, group_name, major, jjm)
select v.curriculum, v.name, v.group_name, v.major, v.jjm
from (
  values
    ('Kurikulum Berbasis Cinta (KBC)', 'Al-Qur''an Hadis', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Akidah Akhlak', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Fiqih', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Sejarah Kebudayaan Islam (SKI)', 'Agama', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Bahasa Arab', 'Agama', 'UMUM', 3::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Pendidikan Pancasila', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Bahasa Indonesia', 'Umum', 'UMUM', 5::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Matematika', 'Umum', 'UMUM', 4::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Ilmu Pengetahuan Alam (IPA)', 'Umum', 'UMUM', 4::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Ilmu Pengetahuan Sosial (IPS)', 'Umum', 'UMUM', 3::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Bahasa Inggris', 'Umum', 'UMUM', 3::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Informatika', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Seni Budaya', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Prakarya', 'Umum', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Koding dan Kecerdasan Artifisial', 'Pilihan', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Muatan Lokal', 'Muatan Lokal', 'UMUM', 2::smallint),
    ('Kurikulum Berbasis Cinta (KBC)', 'Bimbingan dan Konseling (BK)', 'Layanan', 'UMUM', 2::smallint)
) as v(curriculum, name, group_name, major, jjm)
where not exists (
  select 1 from public.subjects s where s.curriculum = v.curriculum and s.name = v.name
);
