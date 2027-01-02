# Ringkasan Perubahan Lanjutan — PresensiQR Cloudflare (2 Januari 2027)

Dokumen ini merangkum perubahan yang belum di-commit di atas commit `29b9c43` (`v2.14.0`).

**Statistik diff:** `1 file berubah` (`+39 / -72`)

## 1. Toolbar Filter Mobile Proporsional (Semua Halaman)

- `resources/js/styles/app.css`
  - Mengubah `.panel-table-filters` di mode mobile (`<= 40em`) dari grid 1 kolom lebar penuh menjadi `display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem;`.
  - Mengatur dropdown filter (`Kelas`, `Sasaran`, `Tahun`), pemicu `Bulan`/`Tanggal`, dan dropdown jumlah baris (`25` / `.table-page-size-field`) agar mengikuti lebar isi (`inline-size: auto; flex: 0 0 auto; max-inline-size: 100%;`), sehingga tampil ringkas berdampingan di seluruh halaman (`/students`, `/teachers`, `/classes`, `/reports/daily`, `/reports/monthly`, `/guru`, `/teaching-schedules`, `/teaching-schedules/recap`, `/picket-schedules`).
  - Mengatur kolom pencarian (`.filter-search`) menjadi fleksibel (`flex: 1 1 10.5rem; min-inline-size: 9.5rem;`) agar berbagi baris bila muat atau turun rapi memenuhi lebar pada baris berikutnya.
  - Menyesuaikan `.audit-log-search` (`/reports/logs`) menjadi `flex: 1 1 10rem; min-inline-size: 9rem;` dan `.subject-curriculum-field` (`/subjects`) menjadi `inline-size: auto; flex: 0 1 auto;`.

## 2. Ukuran Font Placeholder Input & Pencarian (Semua Halaman)

- `resources/js/styles/app.css`
  - Menambahkan `.control-input::placeholder { font-size: 0.78rem; }`.
  - Menambahkan `search .control-input::placeholder, input[type='search'].control-input::placeholder { font-size: 0.76rem; }` agar teks placeholder selaras dengan ukuran dropdown filter di seluruh halaman.
  - Mempertahankan `font-size: max(1rem, 1em)` pada `<input>` di layar sentuh (`pointer: coarse` / `<= 48em`) agar browser iOS/Safari tidak melakukan auto-zoom saat mengetik.

## 3. Penghapusan Efek Fade/Blur Tepi Gulir (Semua Halaman)

- `resources/js/styles/app.css`
  - Menghapus deklarasi `@property --fade-start` dan `@property --fade-end`.
  - Menghapus aturan `mask-image` / `-webkit-mask-image` beserta variabel `--fade-*` dan selektor `[data-more-start]` / `[data-more-end]` pada `.panel-table-actions`, `.tablist`, `.schedule-toolbar-actions`, `.calendar-page-toolbar-actions`, `.kiosk-topbar-actions`, `.panel-table-head:has(> .panel-table-filters)`, dan `.schedule-toolbar`.
  - Menghapus override `mask-image: none` yang tidak lagi diperlukan.
  - Fitur gulir horizontal dan tombol panah kiri/kanan pada `AuthenticatedLayout.tsx` tetap dipertahankan.

## 4. File yang Diubah

- `resources/js/styles/app.css`

## 5. Verifikasi

- `npm run build` — lulus (`built in 11.53s`)

## 6. Catatan

- Perubahan belum di-commit ke Git dan belum di-deploy.
