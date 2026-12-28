import { describe, expect, it } from 'vitest';
import type { AttendanceRuleRow } from '../types';
import { formatSlotNumbersLabel } from '../pages/schedules';
import { planAutoTeachingSchedules, resolveTeacherSubject } from './scheduleGenerator';
import { parseJamSlots } from './schedules';

const RULES: AttendanceRuleRow[] = [
  { id: 1, target_type: 'student', day_of_week: null, check_in_time: '07:00', late_tolerance_minutes: 15, check_in_cutoff_time: '10:30', check_out_start_time: '12:30' },
  { id: 2, target_type: 'student', day_of_week: 5, check_in_time: '07:00', late_tolerance_minutes: 15, check_in_cutoff_time: '09:00', check_out_start_time: '10:30' },
];

const TEACHERS = [
  { id: 1, name: 'H. SAHRIYANTO, S.Pd', position: 'Guru Matematika', is_active: true },
  { id: 2, name: 'MARZOAN, S.Ag', position: "Guru Al-Qur'an Hadis", is_active: true },
  { id: 3, name: 'HIDAYATI NINGSIH, S.Pd', position: 'Guru Ilmu Pengetahuan Alam (IPA)', is_active: true },
  { id: 4, name: 'ABD. MAJID, M.Ed', position: 'Guru Bimbingan dan Konseling (BK)', is_active: true },
  { id: 23, name: 'AKMALULAMRI', position: 'Guru Pendidikan Pancasila', is_active: true },
  { id: 24, name: 'AHMAD IRAWADI', position: 'Guru Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)', is_active: true },
  { id: 25, name: 'HARYANI', position: 'Guru Ilmu Pengetahuan Sosial (IPS)', is_active: true },
  { id: 26, name: 'HUSNIATUN', position: 'Guru Seni Budaya', is_active: true },
  { id: 27, name: 'KAMARUDDIN', position: 'Guru Bahasa Arab', is_active: true },
  { id: 28, name: 'KHAIRIL ANWAR', position: 'Guru Bahasa Inggris', is_active: true },
  { id: 29, name: 'LILI PITRIANA', position: 'Guru Ilmu Pengetahuan Sosial (IPS)', is_active: true },
  { id: 30, name: 'MULIANI', position: 'Guru Bahasa Indonesia', is_active: true },
  { id: 31, name: 'NURUL ASIAH', position: 'Guru Fikih', is_active: true },
  { id: 32, name: 'RAKMAH', position: 'Guru Akidah Akhlak', is_active: true },
  { id: 34, name: 'ROPITA EKAWATI', position: 'Guru Informatika', is_active: true },
  { id: 36, name: 'SAOPI AHYADI', position: 'Guru Sejarah Kebudayaan Islam (SKI)', is_active: true },
];

const CLASSES = [
  { id: 1, name: 'VII-A', level: '7' },
  { id: 2, name: 'VII-B', level: '7' },
  { id: 6, name: 'VIII', level: '8' },
  { id: 4, name: 'IX-A', level: '9' },
  { id: 5, name: 'IX-B', level: '9' },
];

describe('scheduleGenerator', () => {
  it('resolveTeacherSubject memetakan jabatan guru ke mata pelajaran', () => {
    expect(resolveTeacherSubject('Guru Matematika')).toBe('Matematika');
    expect(resolveTeacherSubject('Guru Ilmu Pengetahuan Alam (IPA)')).toBe('Ilmu Pengetahuan Alam (IPA)');
    expect(resolveTeacherSubject("Guru Al-Qur'an Hadis")).toBe("Al-Qur'an Hadis");
    expect(resolveTeacherSubject('Kepala Madrasah')).toBe('');
  });

  it('planAutoTeachingSchedules mengisi seluruh 225 slot 5 kelas tanpa bentrok guru maupun kelas', () => {
    const res = planAutoTeachingSchedules({
      teachers: TEACHERS,
      classes: CLASSES,
      setting: { operational_days: [1, 2, 3, 4, 5, 6] },
      rules: RULES,
      mode: 'replace',
    });

    expect(res.skippedSlots).toBe(0);
    expect(res.totalHours).toBe(5 * 45);

    const teacherSeen = new Set<string>();
    const classSeen = new Set<string>();
    const teachersUsed = new Set<number>();

    for (const item of res.items) {
      teachersUsed.add(item.teacher_id);
      const slots = parseJamSlots(item.jam_ke);
      expect(slots.length).toBeGreaterThan(0);
      if (item.day_of_week === 5) {
        expect(Math.max(...slots)).toBeLessThanOrEqual(5);
      } else {
        expect(Math.max(...slots)).toBeLessThanOrEqual(8);
      }
      for (const s of slots) {
        const tKey = `${item.teacher_id}:${item.day_of_week}:${s}`;
        const cKey = `${item.kelas}:${item.day_of_week}:${s}`;
        expect(teacherSeen.has(tKey)).toBe(false);
        expect(classSeen.has(cKey)).toBe(false);
        teacherSeen.add(tKey);
        classSeen.add(cKey);
      }
    }

    expect(teachersUsed.size).toBe(TEACHERS.length);
  });

  it('formatSlotNumbersLabel meringkas nomor jam berurutan dengan rapi', () => {
    expect(formatSlotNumbersLabel([1, 2])).toBe('Jam ke-1–2');
    expect(formatSlotNumbersLabel([5])).toBe('Jam ke-5');
    expect(formatSlotNumbersLabel([1, 2, 5, 6])).toBe('Jam ke-1–2, 5–6');
    expect(formatSlotNumbersLabel([3, 1, 2])).toBe('Jam ke-1–3');
  });

  it('mengintegrasikan daftar mata pelajaran dan JJM dari kurikulum saat tersedia', () => {
    const res = planAutoTeachingSchedules({
      teachers: [
        { id: 1, name: 'Guru A', position: 'Guru Matematika', is_active: true },
        { id: 2, name: 'Guru B', position: 'Guru Ilmu Pengetahuan Alam (IPA)', is_active: true },
        { id: 3, name: 'Guru C', position: 'Guru Fikih', is_active: true },
        { id: 4, name: 'Guru D', position: 'Guru Informatika', is_active: true },
      ],
      classes: [{ id: 1, name: 'VII-A', level: '7' }],
      setting: { operational_days: [1, 2, 3, 4, 5, 6] },
      rules: RULES,
      subjects: [
        { name: 'Matematika', jjm: 4 },
        { name: 'IPA', jjm: 4 },
        { name: 'Fiqih', jjm: 2 },
      ],
      mode: 'replace',
    });

    const hoursByMapel = new Map<string, number>();
    for (const item of res.items) {
      const slots = parseJamSlots(item.jam_ke);
      hoursByMapel.set(item.mapel, (hoursByMapel.get(item.mapel) ?? 0) + slots.length);
    }

    expect(hoursByMapel.get('Matematika')).toBe(4);
    expect(hoursByMapel.get('IPA')).toBe(4);
    expect(hoursByMapel.get('Fiqih')).toBe(2);
    expect(hoursByMapel.has('Informatika')).toBe(false);
    expect(res.totalHours).toBe(10);
  });
});
