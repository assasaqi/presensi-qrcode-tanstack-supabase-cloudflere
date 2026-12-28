import type { AttendanceRule, SchoolSettings } from '../types/attendance';

export const SCHEDULE_SLOT_COUNT = 8;

const DEFAULT_DAYS = [1, 2, 3, 4, 5, 6] as const;

export const WEEKDAY_LABELS: Record<number, string> = {
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
  7: 'Minggu',
};

export interface LessonSlotRange {
  slot: number;
  label: string;
  range: string;
}

function parseMinutes(raw: string | null | undefined, fallbackMinutes: number): number {
  const match = String(raw ?? '').match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return fallbackMinutes;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallbackMinutes;
  }
  return hh * 60 + mm;
}

function formatClock(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}.${mm}`;
}

/** Ambil daftar hari aktif jadwal dari Hari Operasional sekolah (+ hari yang sudah terlanjur berjadwal). */
export function getOperationalDays(
  schoolSetting?: SchoolSettings | null,
  extraDays: number[] = [],
): number[] {
  const configured = (schoolSetting?.operationalDays ?? [])
    .map(Number)
    .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7);
  const base = configured.length > 0 ? configured : [...DEFAULT_DAYS];
  const merged = new Set<number>(base);
  for (const d of extraDays) {
    if (Number.isInteger(d) && d >= 1 && d <= 7) merged.add(d);
  }
  return Array.from(merged).sort((a, b) => a - b);
}

/** Pilih aturan jam presensi (default siswa, atau guru bila diminta). */
export function pickOperationalRule(
  rules: AttendanceRule[] | undefined,
  dayOfWeek?: number | null,
  preferredTarget: 'student' | 'teacher' = 'student',
): AttendanceRule | null {
  if (!rules || rules.length === 0) return null;
  const targetRules = rules.filter((r) => r.targetType === preferredTarget);
  const pool = targetRules.length > 0 ? targetRules : rules;

  if (dayOfWeek !== undefined && dayOfWeek !== null) {
    const specific = pool.find((r) => r.dayOfWeek === dayOfWeek);
    if (specific) return specific;
  }
  return pool.find((r) => r.dayOfWeek === null) ?? pool[0] ?? null;
}

/** Hitung rentang waktu Jam ke-1 s.d. Jam ke-8 sesuai Jam Masuk & Mulai Pulang di Pengaturan. */
export function buildOperationalSlotRanges(
  rules: AttendanceRule[] | undefined,
  dayOfWeek?: number | null,
): LessonSlotRange[] {
  const rule = pickOperationalRule(rules, dayOfWeek);
  const startMin = parseMinutes(rule?.checkInTime, 7 * 60);
  const endMin = parseMinutes(rule?.checkOutStartTime, 13 * 60);
  const span = endMin - startMin;

  // Hitung durasi tiap jam pelajaran kelipatan 5 menit (maks. 45 menit, min. 25 menit) agar muat dalam jam operasional.
  const duration =
    span > SCHEDULE_SLOT_COUNT * 20
      ? Math.max(25, Math.min(45, Math.floor(span / SCHEDULE_SLOT_COUNT / 5) * 5))
      : 45;

  return Array.from({ length: SCHEDULE_SLOT_COUNT }, (_, idx) => {
    const slot = idx + 1;
    const slotStart = startMin + idx * duration;
    const slotEnd = slotStart + duration;
    return {
      slot,
      label: `Jam ke-${slot}`,
      range: `${formatClock(slotStart)}–${formatClock(slotEnd)}`,
    };
  });
}

/** Ringkasan singkat hari & jam operasional sekolah untuk header jadwal. */
export function buildOperationalSummary(
  schoolSetting?: SchoolSettings | null,
  rules?: AttendanceRule[],
): string {
  const days = getOperationalDays(schoolSetting);
  const dayNames = days.map((d) => WEEKDAY_LABELS[d]).filter(Boolean);
  const dayLabel =
    dayNames.length >= 2
      ? `${dayNames[0]}–${dayNames[dayNames.length - 1]}`
      : (dayNames[0] ?? 'Senin–Sabtu');
  const rule = pickOperationalRule(rules);
  if (!rule) return `Operasional: ${dayLabel}`;
  return `Operasional: ${dayLabel} · Masuk ${formatClock(parseMinutes(rule.checkInTime, 420))} · Pulang ${formatClock(parseMinutes(rule.checkOutStartTime, 780))}`;
}
