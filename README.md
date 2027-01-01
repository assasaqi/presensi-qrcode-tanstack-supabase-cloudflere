# PresensiQR — TanStack Router + TanStack Query + Hono (Cloudflare Workers + Supabase)

Aplikasi presensi sekolah berbasis **QR Code** yang dimigrasikan ke **React 19 + TanStack Router + TanStack Query** di frontend, dengan backend **Hono** di **Cloudflare Workers** dan database/storage **Supabase** (serta mode fallback lokal PostgreSQL Laragon lewat `server/index.ts`).

---

## Fitur Utama (Selaras v1.3.5)

- **TanStack Router + TanStack Query:** Navigasi SPA instan dengan *route guards* berbasis peran, *intent preloading*, dan cache/invalidasi query otomatis.
- **Kiosk QR Real-time:** Pemindaian kamera (`html5-qrcode`) & USB scanner, audio umpan balik + suara Bahasa Indonesia, lock mode PIN, serta **Geofencing GPS** untuk Petugas Piket.
- **Peran & Hak Akses Lengkap:** `admin` (Super Admin), `piket` (Petugas Piket), `wali_kelas`, `guru`, `kepala_madrasah` (pemantauan read-only), serta tugas tambahan **Waka Kurikulum**.
- **Kalender Pendidikan & Hari Libur:** Kalender tahunan Kemenag, agenda kalender (`calendar_events`), dan hari libur rentang tanggal (`holidays.end_date`).
- **Jadwal Mengajar, Rekap Jam, & Jadwal Piket:** Pengelolaan jadwal dengan deteksi bentrok, rekap jam mengajar per guru/kelas, dan jadwal piket mingguan.
- **Kartu QR & Ekspor Laporan:** Kartu QR Guru (`/kartu-qr-saya`) dan Kartu QR Siswa/Guru (`/cards`) dengan unduh JPG (Canvas client-side) & PDF, plus ekspor PDF/XLSX harian dan bulanan.
- **Keamanan & Rilis:** Google reCAPTCHA v2 opsional di halaman login, CSRF double-submit cookie, security headers CSP, dan dialog pembaruan versi (`AppUpdateDialog`).
- **Cron Otomatis:** Cloudflare Workers `scheduled()` tiap jam untuk menjalankan *Generate Alpa* pada pukul 17:00 sesuai zona waktu sekolah.

---

## Setup & Deploy ke Supabase + Cloudflare Workers

### 1. Siapkan Database & Storage di Supabase
Jalankan dua skrip SQL berikut secara berurutan di **Supabase SQL Editor**:
1. [`database/schema.sql`](database/schema.sql) — membuat/memperbarui 14 tabel, index, constraint, dan trigger `updated_at`.
2. [`database/supabase-setup.sql`](database/supabase-setup.sql) — mengaktifkan RLS ketat, membuat bucket privat `school-logos`, dan mengisi data awal (pengaturan sekolah, aturan jam, kaldik Kemenag).

> Untuk membuat akun Super Admin pertama pada database Supabase baru, jalankan `npm run db:local` di lokal atau insert baris ke tabel `public.users` dengan hash PBKDF2 (`pbkdf2$50000$...`). Kredensial Super Admin awal dibuat acak dan ditampilkan sekali saat seeding; akun tersebut wajib mengganti kata sandi saat pertama kali masuk. Anda dapat menentukan kredensial sendiri lewat env `ADMIN_USERNAME`, `ADMIN_PASSWORD`, dan `ADMIN_PIN`.

### 2. Konfigurasi Secret & Uji Lokal Worker
Salin `.dev.vars.example` menjadi `.dev.vars` dan isi kredensial Supabase:
```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SECRET_KEY=your-supabase-service-role-or-secret-key
```

Build frontend dan uji dengan Wrangler:
```bash
npm install
npm run build
npm run dev:worker
```

### 3. Deploy ke Cloudflare Workers
Set secret produksi pada Wrangler lalu deploy:
```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SECRET_KEY
npm run deploy
```

---

## Mode Lokal PostgreSQL (Laragon)

Server Node lokal (`server/index.ts`) tetap tersedia sebagai fallback saat menjalankan dengan database PostgreSQL lokal:
```bash
npm run db:local   # inisialisasi DB lokal presensiqr (kredensial admin acak ditampilkan sekali)
npm run build      # build frontend ke dist/client
npm start          # jalankan di http://127.0.0.1:8787
```

Password PostgreSQL default `root` hanya dipakai untuk host loopback (`127.0.0.1`/`localhost`/`::1`); untuk database non-lokal isi `PGPASSWORD`.

---

## Perintah `npm`

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Menjalankan Vite dev server (`http://127.0.0.1:5173`, mem-proxy `/api/*` ke `127.0.0.1:8787`) |
| `npm run dev:worker` | Menjalankan Cloudflare Worker lokal (`wrangler dev`) |
| `npm run build` | Typecheck + build SPA TanStack ke `dist/client` |
| `npm run deploy` | Build + deploy Worker & static assets ke Cloudflare (`wrangler deploy`) |
| `npm run typecheck` | Typecheck frontend (`tsconfig.app.json`) + Worker (`tsconfig.worker.json`) |
| `npm test` | Menjalankan seluruh unit test Vitest |
