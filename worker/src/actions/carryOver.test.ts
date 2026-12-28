import { describe, expect, it } from 'vitest';
import {
  compareAcademicYearRows,
  planClassCarryOver,
  planPicketScheduleCarryOver,
  planTeachingScheduleCarryOver,
} from './carryOver';

describe('carryOver planners', () => {
  it('planClassCarryOver melewati nama kelas duplikat dan menghapus wali yang tidak ada', () => {
    const res = planClassCarryOver({
      sourceClasses: [
        { id: 1, academic_year_id: 1, name: 'VII-A', level: '7', homeroom_teacher_id: 10 },
        { id: 2, academic_year_id: 1, name: 'VII-B', level: '7', homeroom_teacher_id: 99 },
      ],
      targetClasses: [{ id: 5, academic_year_id: 2, name: 'vii-a', level: '7', homeroom_teacher_id: 10 }],
      selectedIds: null,
      validTeacherIds: new Set([10]),
    });
    expect(res.skipped).toBe(1);
    expect(res.toCreate).toHaveLength(1);
    expect(res.toCreate[0].name).toBe('VII-B');
    expect(res.toCreate[0].homeroom_teacher_id).toBeNull();
  });

  it('planTeachingScheduleCarryOver melewati jadwal bentrok dan guru nonaktif', () => {
    const res = planTeachingScheduleCarryOver({
      sourceSchedules: [
        { id: 1, teacher_id: 10, day_of_week: 1, mapel: 'IPA', kelas: 'VII-A', jam_ke: 'Jam ke-1', keterangan: null },
        { id: 2, teacher_id: 11, day_of_week: 1, mapel: 'IPS', kelas: 'VII-B', jam_ke: 'Jam ke-2', keterangan: null },
        { id: 3, teacher_id: 12, day_of_week: 2, mapel: 'Matematika', kelas: 'VII-A', jam_ke: 'Jam ke-1', keterangan: null },
      ],
      targetSchedules: [
        { id: 9, teacher_id: 10, day_of_week: 1, mapel: 'IPA', kelas: 'VII-C', jam_ke: 'Jam ke-1', keterangan: null },
      ],
      selectedIds: null,
      activeTeacherIds: new Set([10, 12]),
    });
    expect(res.skipped).toBe(2);
    expect(res.toCreate.map((r) => r.id)).toEqual([3]);
  });

  it('planPicketScheduleCarryOver melewati pasangan hari+guru yang sudah ada', () => {
    const res = planPicketScheduleCarryOver({
      sourcePickets: [
        { id: 1, teacher_id: 10, day_of_week: 1, jam_masuk: '07:00', jam_pulang: '12:30', kegiatan: 'Piket kelas' },
        { id: 2, teacher_id: 12, day_of_week: 1, jam_masuk: '07:00', jam_pulang: '12:30', kegiatan: 'Piket kelas' },
      ],
      targetPickets: [
        { id: 9, teacher_id: 10, day_of_week: 1, jam_masuk: '07:00', jam_pulang: '12:30', kegiatan: 'Piket kantor' },
      ],
      selectedIds: null,
      activeTeacherIds: new Set([10, 12]),
    });
    expect(res.skipped).toBe(1);
    expect(res.toCreate.map((r) => r.id)).toEqual([2]);
  });

  it('compareAcademicYearRows membedakan periode sebelumnya vs periode berikutnya', () => {
    const activeGanjil = { id: 1, name: '2026/2027', semester: 'ganjil' as const, start_date: '2026-07-13' };
    const prevGenap = { id: 3, name: '2025/2026', semester: 'genap' as const, start_date: '2026-01-05' };
    const nextGenap = { id: 2, name: '2026/2027', semester: 'genap' as const, start_date: '2027-01-04' };
    expect(compareAcademicYearRows(prevGenap, activeGanjil)).toBeLessThan(0);
    expect(compareAcademicYearRows(nextGenap, activeGanjil)).toBeGreaterThan(0);
    expect(compareAcademicYearRows(activeGanjil, nextGenap)).toBeLessThan(0);
  });
});
