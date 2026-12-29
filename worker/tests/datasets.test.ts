import { describe, expect, it } from 'vitest';
import {
  buildMonthlyMatrix,
  buildMonthlyMatrixBatch,
  isNonWorkingDay,
  matrixCode,
  matrixLegend,
  principalTitle,
  statusLabel,
} from '../src/export/datasets';
import type { AttendanceRow, SchoolSettingRow } from '../src/types';

const baseSetting: SchoolSettingRow = {
  id: 1,
  name: 'SMA Negeri 1 Contoh',
  npsn: '',
  address: '',
  logo_path: null,
  principal_name: 'Kepala',
  principal_nip: null,
  timezone: 'Asia/Jakarta',
  operational_days: [1, 2, 3, 4, 5],
  scan_cooldown_minutes: 5,
  created_at: '',
  updated_at: '',
};

function rec(date: string, status: AttendanceRow['status']): AttendanceRow {
  return {
    id: 1,
    date,
    attendable_type: 'student',
    attendable_id: 1,
    check_in: null,
    check_out: null,
    last_scanned_at: null,
    status,
    notes: null,
    recorded_by: null,
    updated_by: null,
  };
}

describe('dataset helpers', () => {
  it('principalTitle mendeteksi madrasah', () => {
    expect(principalTitle(baseSetting)).toBe('Kepala Madrasah');
    expect(principalTitle({ ...baseSetting, name: 'MTs Negeri 2' })).toBe('Kepala Madrasah');
    expect(principalTitle({ ...baseSetting, name: 'MA Al-Hikmah' })).toBe('Kepala Madrasah');
    expect(principalTitle({ ...baseSetting, name: 'MI Miftahul Ulum' })).toBe('Kepala Madrasah');
  });

  it('statusLabel memetakan semua status', () => {
    expect(statusLabel('hadir')).toBe('Hadir');
    expect(statusLabel('terlambat')).toBe('Terlambat');
    expect(statusLabel('sakit')).toBe('Sakit');
    expect(statusLabel('izin')).toBe('Izin');
    expect(statusLabel('dinas')).toBe('Dinas Luar');
    expect(statusLabel('alpa')).toBe('Alpa');
    expect(statusLabel(null)).toBe('Belum Absen');
  });

  it('matrixCode memetakan kode kehadiran & hari libur', () => {
    expect(matrixCode('hadir', false)).toBe('H');
    expect(matrixCode('terlambat', false)).toBe('T');
    expect(matrixCode('sakit', false)).toBe('S');
    expect(matrixCode('izin', false)).toBe('I');
    expect(matrixCode('dinas', false)).toBe('D');
    expect(matrixCode('alpa', false)).toBe('A');
    expect(matrixCode(null, false)).toBe('-');
    expect(matrixCode(null, true)).toBe('L');
    expect(matrixCode(undefined, true)).toBe('L');
  });

  it('matrixLegend membedakan guru (dengan Dinas) dan siswa', () => {
    expect(matrixLegend(true)).toContain('D = Dinas Luar');
    expect(matrixLegend(false)).not.toContain('Dinas');
  });

  it('isNonWorkingDay: akhir pekan, libur, dan hari operasional', () => {
    const op = [1, 2, 3, 4, 5];
    // 2026-12-18 = Jumat (5), 2026-12-19 = Sabtu (6), 2026-12-20 = Minggu (7)
    expect(isNonWorkingDay('2026-12-18', new Set(), op)).toBe(false);
    expect(isNonWorkingDay('2026-12-19', new Set(), op)).toBe(true);
    expect(isNonWorkingDay('2026-12-20', new Set(), op)).toBe(true);
    expect(isNonWorkingDay('2026-12-18', new Set(['2026-12-18']), op)).toBe(true);
    // Bila Sabtu operasional (hari kerja 6 hari)
    expect(isNonWorkingDay('2026-12-19', new Set(), [1, 2, 3, 4, 5, 6])).toBe(false);
  });

  it('buildMonthlyMatrix menyusun header, kode harian, dan rekap', () => {
    const records = new Map<string, AttendanceRow>();
    records.set('2026-12-01', rec('2026-12-01', 'hadir')); // Selasa
    records.set('2026-12-02', rec('2026-12-02', 'terlambat')); // Rabu
    records.set('2026-12-03', rec('2026-12-03', 'sakit')); // Kamis
    records.set('2026-12-04', rec('2026-12-04', 'izin')); // Jumat
    records.set('2026-12-05', rec('2026-12-05', 'alpa')); // Sabtu (libur, tetap catat status)
    const holidayDates = new Set(['2026-12-10']); // Kamis libur

    const result = buildMonthlyMatrix({
      setting: baseSetting,
      target: 'student',
      entity: { id: 7, name: 'Budi Santoso', nisn: '1234567890' },
      month: '2026-12',
      records,
      holidayDates,
    });

    // Header: No, Nama, NISN, 31 hari, H, T, S, I, A, %
    expect(result.headers).toHaveLength(3 + 31 + 6);
    expect(result.headers.slice(0, 3)).toEqual(['No', 'Nama', 'NISN']);
    expect(result.headers.slice(-6)).toEqual(['H', 'T', 'S', 'I', 'A', '%']);
    // Kolom 4 = tanggal 1 → kode H
    expect(result.row.slice(0, 3)).toEqual([1, 'Budi Santoso', '1234567890']);
    expect(result.row[3]).toBe('H');
    expect(result.row[4]).toBe('T');
    expect(result.row[5]).toBe('S');
    expect(result.row[6]).toBe('I');
    expect(result.row[7]).toBe('A'); // Sabtu tetap kode status
    // Tanggal 10 libur → L; tanggal 12 belum absen di hari Sabtu → L
    expect(result.row[3 + 9]).toBe('L');
    expect(result.row[3 + 11]).toBe('L');
    // Tanggal 6 Minggu tanpa catatan → L; tanggal 7 Senin tanpa catatan → '-'
    expect(result.row[3 + 5]).toBe('L');
    expect(result.row[3 + 6]).toBe('-');
    // Rekap: H=1 T=1 S=1 I=1 A=1 → hadir+terlambat=2 dari 5 = 40%
    expect(result.row.slice(-6)).toEqual([1, 1, 1, 1, 1, '40%']);
    expect(result.summaryRow[1]).toBe('Total');
    // Kolom libur (0-based): leading 3 + (hari-1) → Sabtu/Minggu & 10 Des
    expect(result.offDayCols).toContain(3 + 4); // tgl 5 Sabtu
    expect(result.offDayCols).toContain(3 + 5); // tgl 6 Minggu
    expect(result.offDayCols).toContain(3 + 9); // tgl 10 libur
    expect(result.offDayCols).not.toContain(3 + 6); // tgl 7 Senin
    expect(result.legend).not.toContain('Dinas');
  });

  it('buildMonthlyMatrix target guru memakai kolom Dinas dan leading 2', () => {
    const result = buildMonthlyMatrix({
      setting: baseSetting,
      target: 'teacher',
      entity: { id: 3, name: 'Ibu Guru' },
      month: '2026-02', // 28 hari, mulai Minggu? 2026-02-01 = Minggu
      records: new Map([['2026-02-02', { ...rec('2026-02-02', 'dinas'), attendable_type: 'teacher' as const }]]),
      holidayDates: new Set(),
    });
    expect(result.headers.slice(0, 2)).toEqual(['No', 'Nama']);
    expect(result.headers.slice(-7)).toEqual(['H', 'T', 'S', 'I', 'D', 'A', '%']);
    expect(result.row[0]).toBe(1);
    expect(result.row.slice(2, 2 + 28)[1]).toBe('D'); // tgl 2
    expect(result.row.slice(-7)).toEqual([0, 0, 0, 0, 1, 0, '100%']);
    expect(result.legend).toContain('Dinas Luar');
  });

  it('buildMonthlyMatrixBatch menyusun matriks seluruh guru sekaligus beserta baris total', () => {
    const recordsByEntity = new Map<number, Map<string, AttendanceRow>>([
      [1, new Map([['2026-12-01', { ...rec('2026-12-01', 'hadir'), attendable_type: 'teacher' as const, attendable_id: 1 }]])],
      [2, new Map([['2026-12-01', { ...rec('2026-12-01', 'terlambat'), attendable_type: 'teacher' as const, attendable_id: 2 }]])],
    ]);
    const result = buildMonthlyMatrixBatch({
      setting: baseSetting,
      target: 'teacher',
      entities: [
        { id: 1, name: 'Guru Pertama' },
        { id: 2, name: 'Guru Kedua' },
      ],
      month: '2026-12',
      recordsByEntity,
      holidayDates: new Set(),
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.slice(0, 3)).toEqual([1, 'Guru Pertama', 'H']);
    expect(result.rows[1]?.slice(0, 3)).toEqual([2, 'Guru Kedua', 'T']);
    expect(result.summaryRow[1]).toBe('Total');
    expect(result.summaryRow.slice(-7)).toEqual([1, 1, 0, 0, 0, 0, '100%']);
  });
});
