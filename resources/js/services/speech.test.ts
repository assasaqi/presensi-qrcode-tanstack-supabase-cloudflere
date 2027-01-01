import { describe, expect, it } from 'vitest';
import { buildScanNotification, pickScanVoice } from './speech';

function mockVoice(name: string, lang: string, voiceURI = name): SpeechSynthesisVoice {
  return { name, lang, voiceURI, default: false, localService: true } as SpeechSynthesisVoice;
}

describe('buildScanNotification', () => {
  it('tidak menyebutkan kelas siswa pada teks ucapan', () => {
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

    expect(res.speech).toBe('Presensi masuk berhasil, Ahmad Zaky Pratama.');
    expect(res.speech).not.toContain('VIII-A');
  });

  it('tidak menyebutkan kelas siswa saat ada peringatan atau konflik status', () => {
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

    expect(res.speech).toContain('Aulia Rahmawati');
    expect(res.speech).not.toContain('kelas');
    expect(res.speech).not.toContain('IX-B');
  });

  it('tidak menyebutkan jabatan guru pada teks ucapan', () => {
    const res = buildScanNotification({
      ok: true,
      httpStatus: 200,
      code: 'CHECK_IN_SUCCESS',
      tone: 'ok',
      headline: 'Presensi Masuk Berhasil',
      message: 'Kehadiran berhasil dicatat.',
      entityName: 'Siti Aminah',
      entityType: 'teacher',
      entityRoleLabel: 'Wakil Kepala Madrasah',
    });

    expect(res.speech).toBe('Presensi masuk berhasil, Siti Aminah.');
    expect(res.speech).not.toContain('Wakil Kepala');
  });
});

describe('pickScanVoice (suara perempuan)', () => {
  it('memilih voice perempuan Indonesia di atas voice laki-laki Indonesia', () => {
    const voices = [
      mockVoice('Microsoft Andika Online (Natural) - Indonesian (Indonesia)', 'id-ID', 'Microsoft Andika Online (Natural) - Indonesian (Indonesia)'),
      mockVoice('Microsoft Gadis Online (Natural) - Indonesian (Indonesia)', 'id-ID', 'Microsoft Gadis Online (Natural) - Indonesian (Indonesia)'),
    ];
    expect(pickScanVoice(voices)?.name).toContain('Gadis');
  });

  it('mengenali "female" sebagai perempuan, bukan laki-laki', () => {
    const voices = [
      mockVoice('Generic Voice', 'en-US'),
      mockVoice('English Female', 'en-US'),
      mockVoice('Microsoft David', 'en-US'),
    ];
    expect(pickScanVoice(voices)?.name).toBe('English Female');
  });

  it('mengutamakan voice Indonesia dibanding voice perempuan non-Indonesia', () => {
    const voices = [
      mockVoice('Microsoft Zira - English (United States)', 'en-US'),
      mockVoice('Microsoft Andika - Indonesian (Indonesia)', 'id-ID'),
    ];
    expect(pickScanVoice(voices)?.name).toContain('Andika');
  });

  it('memakai voice Indonesia sebagai cadangan bila tidak ada voice perempuan', () => {
    const voices = [
      mockVoice('Generic English', 'en-US'),
      mockVoice('Microsoft Andika - Indonesian (Indonesia)', 'id-ID'),
    ];
    expect(pickScanVoice(voices)?.name).toContain('Andika');
  });

  it('memakai voice perempuan bahasa lain hanya bila tidak ada voice Indonesia sama sekali', () => {
    const voices = [
      mockVoice('Microsoft David - English (United States)', 'en-US'),
      mockVoice('Microsoft Zira - English (United States)', 'en-US'),
      mockVoice('Generic Voice', 'en-US'),
    ];
    expect(pickScanVoice(voices)?.name).toContain('Zira');
  });

  it('memilih Google Bahasa Indonesia sebagai voice perempuan Indonesia', () => {
    const voices = [
      mockVoice('Microsoft Andika - Indonesian (Indonesia)', 'id-ID'),
      mockVoice('Google Bahasa Indonesia', 'id-ID'),
    ];
    expect(pickScanVoice(voices)?.name).toBe('Google Bahasa Indonesia');
  });

  it('mengembalikan null bila daftar voice kosong', () => {
    expect(pickScanVoice([])).toBeNull();
  });
});
