# Ringkasan Perubahan — PresensiQR Cloudflare

Dokumen ini merangkum perubahan yang telah dikerjakan pada proyek `presensiqr-cloudflare`.

## 1. Notifikasi Scan QR

- Menambahkan tab pengaturan **Notifikasi Scan QR** di halaman Pengaturan (`/settings/notifications`).
- Menambahkan 5 saklar pengaturan yang tersimpan otomatis (tanpa tombol Simpan):
  - Bunyikan beep saat scan QR
  - Suara panggilan nama dan status kehadiran
  - Berikan notifikasi saat scan berhasil
  - Berikan notifikasi saat scan gagal atau ditolak
  - Tampilkan notifikasi desktop browser saat tab pemindai tidak aktif
- Menghapus tombol **Tes Notifikasi Browser** dan tombol **Simpan**.
- Menghapus keterangan dalam kurung pada label TTS menjadi:
  **“Suara panggilan nama dan status kehadiran”**.
- Mengubah judul contoh notifikasi menjadi **“Scan Gagal”** (tanpa “/ QR Tidak Dikenali”).
- Suara TTS memprioritaskan **suara perempuan berbahasa Indonesia**.
- Menghilangkan penyebutan **jabatan atau kelas** dari:
  - Suara panggilan (text-to-speech)
  - Kartu notifikasi di layar kiosk (hanya menampilkan nama dan peran umum Guru/Siswa)
  - Contoh teks suara di halaman Pengaturan
- Notifikasi desktop browser sebelumnya dibisukan (`silent: true`), sekarang diaktifkan (`silent: false`) agar bunyi notifikasi bawaan browser/OS tetap terdengar saat tab tidak aktif.
- Pengaturan disimpan di tabel `school_settings` dengan kolom:
  - `scan_sound_enabled`
  - `scan_voice_enabled`
  - `scan_notify_success`
  - `scan_notify_error`
  - `scan_notify_browser`

## 2. Desain Saklar (Switch) Baru

- Membuat komponen baru `resources/js/components/ToggleSwitch.tsx`:
  - `ToggleField` — baris label + saklar On/Off untuk formulir pengaturan.
  - `StatusSwitch` — saklar status Aktif/Nonaktif untuk tabel dan toolbar.
- Mengganti badge status **Aktif** pada Data Mapel menjadi saklar.
- Menerapkan saklar status ke seluruh halaman:
  - Data Siswa
  - Data Guru
  - Akun Pengguna & PIN Pemindai QR
  - Tahun Ajaran (Aktif/Arsip)
  - Kurikulum pada Data Mapel
- Menerapkan saklar On/Off pada:
  - Pengaturan notifikasi scan
  - Wajibkan validasi GPS untuk Petugas Piket
  - Cloudflare Turnstile saat login
  - Langsung aktifkan tahun ajaran ini
  - Tampilkan kata sandi di halaman ganti kata sandi
- Menghapus teks **On/Off** dan **Aktif/Nonaktif/Arsip** di samping saklar; yang tampil hanya saklar geser.
- Label aksesibilitas (`aria-label`) tetap dipertahankan untuk pembaca layar.

## 3. Keamanan & Kata Sandi

- Menghapus kredensial default yang ditulis langsung di source/log.
- `database/setup-local.mjs` membuat kata sandi dan PIN admin secara acak (dapat dioverride lewat environment variable `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_PIN`).
- Wajib ganti kata sandi saat login pertama melalui kolom `users.must_change_password`.
- Menambahkan halaman `/ganti-password` dan endpoint perubahan kata sandi (`/account/change-password` dan `/api/account/change-password`).
- Throttle endpoint kiosk `/kiosk/verify-exit` menjadi 5 percobaan per menit per PIN.
- Default password database `root` hanya berlaku untuk host loopback.
- Memperbarui dokumentasi di `README.md`.

## 4. Lain-lain

- Label jadwal piket diubah menjadi **“Kegiatan”**.
- Skema database diperbarui:
  - Kolom `users.must_change_password`
  - Kolom `school_settings.scan_*`
- Test ditambah/diperbarui pada:
  - `resources/js/services/speech.test.ts`
  - `worker/tests/http.test.ts`

## 5. Verifikasi

- `npm run typecheck` — lulus
- `npm test` — 15 file, **75 test lulus**
- `npm run build` — lulus
- Pengecekan tampilan di browser untuk halaman Pengaturan, Data Guru, Data Siswa, dan saklar status telah dilakukan.

## 6. Catatan Deploy

- Perubahan belum di-commit ke Git.
- Jalankan ulang `database/schema.sql` di Supabase produksi untuk menambahkan kolom baru (`users.must_change_password` dan kolom `school_settings.scan_*`).
