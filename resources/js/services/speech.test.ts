import { describe, expect, it } from 'vitest';
import { buildScanNotification } from './speech';

describe('buildScanNotification', () => {
  it('menyertakan kelas siswa terbaru dari entityRoleLabel pada teks ucapan', () => {
    const res = buildScanNotification({
      ok: true,
      httpStatus: 200,
      code: 'CHECK_IN_SUCCESS',
      tone: 'ok',
      headline: 'Presensi Masuk Berhasil',
      message: 'Kehadiran berhasil dicatat.',
      entityName: 'Ahmad Zaky Pratama',
      entityType: 'student',
      entityRoleLabel: 'Siswa · VIII-A',
    });

    expect(res.speech).toBe('Presensi masuk berhasil, Ahmad Zaky Pratama, kelas VIII-A.');
  });

  it('menyertakan kelas siswa saat ada peringatan atau konflik status', () => {
    const res = buildScanNotification({
      ok: false,
      httpStatus: 409,
      code: 'ALREADY_CHECKED_OUT',
      tone: 'warn',
      headline: 'Sudah Absen Pulang',
      message: 'Absen pulang sudah tercatat pukul 12:30.',
      entityName: 'Aulia Rahmawati',
      entityType: 'student',
      entityRoleLabel: 'Siswa · IX-B',
    });

    expect(res.speech).toContain('Aulia Rahmawati, kelas IX-B');
  });
});
