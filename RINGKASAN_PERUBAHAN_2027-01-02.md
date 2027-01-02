# Ringkasan Perubahan — PresensiQR Cloudflare (2 Januari 2027)

Dokumen ini merangkum seluruh perubahan yang belum di-commit di atas commit `0dc59d0` (`v2.13.0`).

**Statistik diff:** `9 file berubah` (`+523 / -278`)

## 1. Pemindai QR (`/kiosk`) & Dashboard (`/dashboard`)

Menyeragamkan daftar **Kehadiran Hari Ini** (`/kiosk`) dan **Aktivitas Hari Ini** (`/dashboard`) menjadi list satu baris per data di desktop, tablet, dan mobile:

- `resources/js/pages/KioskPage.tsx`
  - Menghapus tabel 7 kolom (`SortableTh`) dan state pengurutan `logSort`.
  - Merender `todayAttendances` sebagai daftar baris `.kiosk-feed` / `.kiosk-feed-item` (avatar kiri, nama & peran/kelas di kiri-tengah, badge status di kanan atas & jam masuk/pulang di kanan bawah) serta state kosong `.kiosk-feed-empty`.
  - Menambahkan atribut `title={entityName}` pada nama agar nama lengkap tetap bisa dilihat saat di-hover.
- `resources/js/pages/DashboardPage.tsx`
  - Menghapus tabel 7 kolom (`SortableTh`, state `sort`, dan `activitySort`) serta daftar kartu duplikat `.mobile-record-list`.
  - Menggantinya dengan struktur `.kiosk-feed` / `.kiosk-feed-item` yang sama dengan `/kiosk`, sambil mempertahankan filter **Guru/Siswa**, kolom **Cari**, dan catatan singkat `.kiosk-feed-item-note`.
- `resources/js/styles/app.css`
  - Mengatur `.kiosk-grid` menjadi 2 kolom pada mode tablet (`40.01em`–`60em`).
  - Mengubah `.kiosk-feed` menjadi list vertikal satu kolom dengan garis pemisah `border-block-end` dan efek hover halus.
  - Mengatur `.kiosk-log-card .panel-table-meta` agar keterangan membungkus rapi di semua ukuran layar.
  - Menambahkan gaya `.kiosk-feed-item-note` (1 baris dengan `text-overflow: ellipsis`).
  - Menjaga tata letak horizontal desktop pada **tablet (`40.01em`–`60em`)** dan **mobile (`<= 40em`)** dengan memperkecil ukuran font, avatar, badge status, dan jarak.
  - Memaksa nama dan keterangan peran/kelas tetap **1 baris** (`white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`) pada tablet dan mobile, serta memberi `flex: 0 0 auto` pada sisi kanan (status & jam) agar tidak terdorong.

## 2. Kalender & Submenu Agenda

- `resources/js/components/AppHeader.tsx`
  - Menambahkan submenu **Kalender** (`/calendar`) dan **Agenda** (`/calendar?agenda=1`) di bawah menu **Kalender**.
- `resources/js/pages/CalendarPage.tsx`
  - Judul tab, `h1`, dan subjudul halaman menyesuaikan mode `Kalender` atau `Agenda`.
  - Menghapus tombol toggle **Agenda / Kalender** di dalam halaman.
  - Menyembunyikan tombol **Tambah** pada tampilan grid kalender (hanya tampil saat membuka **Agenda**).
  - Menghapus ikon kalender pada tombol pemilih tahun.
- `resources/js/styles/app.css`
  - Menghapus background, border, dan shadow pada `.calendar-page-year-btn`.

## 3. Tombol Aksi & Tab Pengaturan

- `resources/js/pages/SettingsPage.tsx`
  - Menambahkan ikon berukuran `22px` di atas label pada setiap tab kategori Pengaturan (`Profil Madrasah`, `Operasional`, `Mata Pelajaran`, `Akun & PIN Pemindai QR`, `Notifikasi Scan QR`, `Keamanan & Lokasi`).
- `resources/js/styles/app.css`
  - Menyeragamkan tombol aksi halaman (toolbar aksi, tombol **Tambah** header, **Unggah Logo** / **Hapus**, **Tes Suara**, tombol GPS, upload foto, dan **Depan JPG / Belakang JPG / Reset QR**) menjadi gaya **ikon besar di atas & label kecil di bawah** dengan `border-radius: 12px`.

## 4. Filter Toolbar & Label Kurikulum

- `resources/js/styles/app.css`
  - Menyembunyikan ikon kalender di dalam `.panel-table-filters .picker-trigger-icon` dan menengahkan pemicu tanggal.
  - Membuat lebar dropdown filter (`target`, `class`, `year`, dan filter kelas jadwal) proporsional (`inline-size: auto; min-inline-size: 0;`).
- `resources/js/components/SubjectsPanel.tsx` & `resources/js/pages/TeachingSchedulePage.tsx`
  - Menambahkan helper `formatCurriculumLabel` untuk menghapus teks singkatan di akhir nama kurikulum pada tampilan dropdown/label (tanpa mengubah `value` asli).

## 5. Log Server Lokal

- `server/index.ts`
  - Menghapus baris log startup `Database :` dan `Login :` saat menjalankan server lokal.

## 6. Daftar File yang Diubah

- `resources/js/components/AppHeader.tsx`
- `resources/js/components/SubjectsPanel.tsx`
- `resources/js/pages/CalendarPage.tsx`
- `resources/js/pages/DashboardPage.tsx`
- `resources/js/pages/KioskPage.tsx`
- `resources/js/pages/SettingsPage.tsx`
- `resources/js/pages/TeachingSchedulePage.tsx`
- `resources/js/styles/app.css`
- `server/index.ts`

## 7. Verifikasi

- `npm run typecheck` — lulus (`tsc -b && tsc -p tsconfig.worker.json`)
- `npm run build` — lulus (`built in 12.64s`)
- `npm test` — lulus (`75 passed (75)`)

## 8. Catatan

- Perubahan belum di-commit ke Git dan belum di-deploy.
