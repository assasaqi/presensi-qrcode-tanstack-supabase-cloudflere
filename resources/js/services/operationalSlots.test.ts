import { describe, expect, it } from 'vitest';
import type { AttendanceRule, SchoolSettings } from '../types/attendance';
import { buildOperationalSlotRanges, buildOperationalSummary, getOperationalDays } from './operationalSlots';

const baseSetting: SchoolSettings = {
  name: 'MTs NW Pendem',
  npsn: '50202062',
  address: 'Pendem',
  principalName: 'Kepala',
  principalNip: '',
  timezone: 'Asia/Makassar',
  operationalDays: [1, 2, 3, 4, 5, 6],
  scanCooldownMinutes: 5,
};

const baseRules: AttendanceRule[] = [
  {
    id: 1,
    targetType: 'student',
    dayOfWeek: null,
    checkInTime: '07:00',
    lateToleranceMinutes: 15,
    checkInCutoffTime: '10:30',
    checkOutStartTime: '13:30',
  },
  {
    id: 2,
    targetType: 'student',
    dayOfWeek: 5,
    checkInTime: '07:00',
    lateToleranceMinutes: 15,
    checkInCutoffTime: '09:30',
    checkOutStartTime: '11:30',
  },
];

describe('operationalSlots', () => {
  it('derives default 45-minute slots from student check-in and check-out rule', () => {
    const slots = buildOperationalSlotRanges(baseRules);
    expect(slots).toHaveLength(8);
    expect(slots[0]).toEqual({ slot: 1, label: 'Jam ke-1', range: '07.00–07.45' });
    expect(slots[7]).toEqual({ slot: 8, label: 'Jam ke-8', range: '12.15–13.00' });
  });

  it('shifts and scales slot times when operational hours change', () => {
    const shifted = buildOperationalSlotRanges([
      { ...baseRules[0], checkInTime: '07:30', checkOutStartTime: '13:30' },
    ]);
    expect(shifted[0].range).toBe('07.30–08.15');
    expect(shifted[7].range).toBe('12.45–13.30');

    const friday = buildOperationalSlotRanges(baseRules, 5);
    expect(friday[0].range).toBe('07.00–07.30');
    expect(friday[7].range).toBe('10.30–11.00');
  });

  it('follows school operationalDays and builds summary label', () => {
    expect(getOperationalDays({ ...baseSetting, operationalDays: [1, 2, 3, 4, 5] })).toEqual([1, 2, 3, 4, 5]);
    expect(getOperationalDays({ ...baseSetting, operationalDays: [1, 2, 3, 4, 5] }, [6])).toEqual([1, 2, 3, 4, 5, 6]);
    expect(buildOperationalSummary(baseSetting, baseRules)).toBe(
      'Operasional: Senin–Sabtu · Masuk 07.00 · Pulang 13.30',
    );
  });
});
