import { sortClasses } from '../pages/shared';
import type {
  AttendanceRuleRow,
  ClassRow,
  SchoolSettingRow,
  SubjectRow,
  TeacherRow,
  TeachingScheduleRow,
} from '../types';
import { normalizeClass, parseJamSlots } from './schedules';

const CANONICAL_MAPEL = [
  "Al-Qur'an Hadis",
  'Akidah Akhlak',
  'Fikih',
  'Sejarah Kebudayaan Islam (SKI)',
  'Bahasa Arab',
  'Pendidikan Pancasila',
  'Bahasa Indonesia',
  'Matematika',
  'Ilmu Pengetahuan Alam (IPA)',
  'Ilmu Pengetahuan Sosial (IPS)',
  'Bahasa Inggris',
  'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
  'Informatika',
  'Seni Budaya',
  'Prakarya',
  'Koding dan Kecerdasan Artifisial',
  'Muatan Lokal',
  'Bimbingan dan Konseling (BK)',
] as const;

const EQUIVALENT_SUBJECT_GROUPS: ReadonlyArray<ReadonlyArray<string>> = [
  ['ilmu pengetahuan alam (ipa)', 'ipa'],
  ['ilmu pengetahuan sosial (ips)', 'ips'],
  ['pendidikan jasmani, olahraga, dan kesehatan (pjok)', 'pjok', 'penjasorkes', 'pendidikan jasmani'],
  ['bimbingan dan konseling (bk)', 'bk', 'bimbingan konseling'],
  ['sejarah kebudayaan islam (ski)', 'ski'],
  ["al-qur'an hadis", 'al-quran hadis', "al-qur'an hadits", 'al-quran hadits', 'alquran hadis'],
  ['akidah akhlak', 'aqidah akhlak'],
  ['fikih', 'fiqih'],
  ['pendidikan pancasila', 'ppkn', 'pkn', 'pendidikan pancasila dan kewarganegaraan'],
  ['seni budaya', 'seni dan budaya'],
];

const SYNONYM_LOOKUP = (() => {
  const map = new Map<string, string[]>();
  for (const group of EQUIVALENT_SUBJECT_GROUPS) {
    const list = [...group];
    for (const key of group) {
      map.set(key, list);
    }
  }
  return map;
})();

const DEFAULT_WEEKLY_JP: Record<string, number> = {
  'Bahasa Indonesia': 5,
  Matematika: 4,
  'Ilmu Pengetahuan Alam (IPA)': 4,
  'Bahasa Inggris': 3,
  'Ilmu Pengetahuan Sosial (IPS)': 3,
  'Pendidikan Pancasila': 2,
  'Bahasa Arab': 3,
  'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)': 2,
  "Al-Qur'an Hadis": 2,
  'Akidah Akhlak': 2,
  Fikih: 2,
  Fiqih: 2,
  'Sejarah Kebudayaan Islam (SKI)': 2,
  Informatika: 2,
  'Seni Budaya': 2,
  'Bimbingan dan Konseling (BK)': 2,
  Prakarya: 2,
  'Koding dan Kecerdasan Artifisial': 2,
  'Muatan Lokal': 2,
};

export interface GeneratedScheduleItem {
  teacher_id: number;
  day_of_week: number;
  mapel: string;
  kelas: string;
  jam_ke: string;
}

export interface AutoSchedulePlanResult {
  items: GeneratedScheduleItem[];
  totalBlocks: number;
  totalHours: number;
  skippedSlots: number;
}

function normalizeSubjectKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ');
}

export function resolveTeacherSubject(position: string | null | undefined): string {
  const cleaned = (position ?? '')
    .replace(/\s*\(\s*nonaktif\s*\)\s*$/i, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';

  const withoutPrefix = cleaned.replace(/^guru\s+/i, '').trim();
  const normalized = normalizeSubjectKey(withoutPrefix);
  if (!normalized) return '';

  const exact = CANONICAL_MAPEL.find((m) => normalizeSubjectKey(m) === normalized);
  if (exact) return exact;

  const aliases = SYNONYM_LOOKUP.get(normalized);
  if (aliases) {
    const canonical = CANONICAL_MAPEL.find((m) => aliases.includes(normalizeSubjectKey(m)));
    if (canonical) return canonical;
  }

  // Terima jabatan berbentuk "Guru <Mapel>" selain posisi non-mengajar.
  if (/^guru\s+/i.test(cleaned) && !/^(wali\s+kelas|piket|aktif|kelas)$/i.test(normalized)) {
    return withoutPrefix;
  }
  return '';
}

function findCurriculumSubjectMatch(
  teacherSubject: string,
  subjectLookup: Map<string, { name: string; jjm: number }>,
): { name: string; jjm: number } | null {
  if (!teacherSubject) return null;
  const norm = normalizeSubjectKey(teacherSubject);
  const direct = subjectLookup.get(norm);
  if (direct) return direct;

  for (const alias of SYNONYM_LOOKUP.get(norm) ?? []) {
    const found = subjectLookup.get(alias);
    if (found) return found;
  }
  return null;
}

function parseClockMinutes(raw: string | null | undefined, fallback: number): number {
  const match = /(\d{1,2})[:.](\d{2})/.exec(String(raw ?? ''));
  if (!match) return fallback;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh > 23 || mm > 59) return fallback;
  return hh * 60 + mm;
}

export function buildOperationalDaySlots(
  setting: Pick<SchoolSettingRow, 'operational_days'> | null | undefined,
  rules: AttendanceRuleRow[],
): Map<number, number[]> {
  let rawDays: unknown = setting?.operational_days;
  if (typeof rawDays === 'string') {
    try {
      rawDays = JSON.parse(rawDays);
    } catch {
      rawDays = [1, 2, 3, 4, 5, 6];
    }
  }
  const days = Array.isArray(rawDays)
    ? rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
    : [1, 2, 3, 4, 5, 6];
  const uniqueDays = Array.from(new Set(days.length > 0 ? days : [1, 2, 3, 4, 5, 6])).sort((a, b) => a - b);

  const studentRules = rules.filter((r) => r.target_type === 'student');
  const pool = studentRules.length > 0 ? studentRules : rules;
  const defaultRule = pool.find((r) => r.day_of_week === null) ?? pool[0] ?? null;
  const defaultInMin = parseClockMinutes(defaultRule?.check_in_time, 7 * 60);
  const defaultOutMin = parseClockMinutes(defaultRule?.check_out_start_time, 12 * 60 + 30);
  const defaultSpan = defaultOutMin - defaultInMin;
  const slotDuration =
    defaultSpan > 160
      ? Math.max(25, Math.min(45, Math.floor(defaultSpan / 8 / 5) * 5))
      : 45;

  const map = new Map<number, number[]>();
  for (const day of uniqueDays) {
    const rule = pool.find((r) => Number(r.day_of_week) === day) ?? defaultRule;
    const inMin = parseClockMinutes(rule?.check_in_time, defaultInMin);
    const outMin = parseClockMinutes(
      rule?.check_out_start_time,
      day === 5 ? 10 * 60 + 30 : defaultOutMin,
    );
    const span = outMin - inMin;
    const byDuration = span > 0 ? Math.floor(span / slotDuration) : 8;
    const maxSlots = Math.max(1, Math.min(8, day === 5 ? Math.min(5, byDuration) : byDuration));
    map.set(
      day,
      Array.from({ length: maxSlots }, (_, idx) => idx + 1),
    );
  }
  return map;
}

function splitHoursToBlocks(hours: number): number[] {
  const blocks: number[] = [];
  let rem = hours;
  while (rem >= 2) {
    blocks.push(2);
    rem -= 2;
  }
  if (rem === 1) blocks.push(1);
  return blocks;
}

interface PlacedEntry {
  teacherId: number;
  mapel: string;
  kelas: string;
  classNorm: string;
  day: number;
  slots: number[];
}

export function planAutoTeachingSchedules(params: {
  teachers: Array<Pick<TeacherRow, 'id' | 'name' | 'position' | 'is_active'>>;
  classes: Array<Pick<ClassRow, 'id' | 'name' | 'level'>>;
  setting: Pick<SchoolSettingRow, 'operational_days'> | null | undefined;
  rules: AttendanceRuleRow[];
  subjects?: Array<Pick<SubjectRow, 'name' | 'jjm'>>;
  existingSchedules?: TeachingScheduleRow[];
  mode: 'replace' | 'fill';
}): AutoSchedulePlanResult {
  const hasCurriculumSubjects = Array.isArray(params.subjects) && params.subjects.length > 0;
  const subjectLookup = new Map<string, { name: string; jjm: number }>();
  if (hasCurriculumSubjects) {
    for (const s of params.subjects!) {
      const name = String(s.name ?? '').trim();
      if (!name) continue;
      const norm = normalizeSubjectKey(name);
      const jjmNum = Number(s.jjm);
      const entry = {
        name,
        jjm: Number.isFinite(jjmNum) && jjmNum > 0 ? jjmNum : (DEFAULT_WEEKLY_JP[name] ?? 2),
      };
      subjectLookup.set(norm, entry);
      for (const alias of SYNONYM_LOOKUP.get(norm) ?? []) {
        if (!subjectLookup.has(alias)) {
          subjectLookup.set(alias, entry);
        }
      }
    }
  }

  const subjectWeightByName = new Map<string, number>();
  const activeTeachers = params.teachers
    .filter((t) => Boolean(t.is_active))
    .map((t) => {
      const resolved = resolveTeacherSubject(t.position);
      if (!resolved) return { id: Number(t.id), name: t.name, mapel: '' };
      if (!hasCurriculumSubjects) {
        subjectWeightByName.set(resolved.toLowerCase(), DEFAULT_WEEKLY_JP[resolved] ?? 2);
        return { id: Number(t.id), name: t.name, mapel: resolved };
      }
      const matched = findCurriculumSubjectMatch(resolved, subjectLookup);
      if (!matched) return { id: Number(t.id), name: t.name, mapel: '' };
      subjectWeightByName.set(matched.name.toLowerCase(), matched.jjm);
      return { id: Number(t.id), name: t.name, mapel: matched.name };
    })
    .filter((t) => t.mapel !== '');

  const orderedClasses = sortClasses(params.classes);
  const daySlots = buildOperationalDaySlots(params.setting, params.rules);
  const days = Array.from(daySlots.keys());

  if (activeTeachers.length === 0 || orderedClasses.length === 0 || days.length === 0) {
    return { items: [], totalBlocks: 0, totalHours: 0, skippedSlots: 0 };
  }

  // Kelompokkan guru berdasarkan mapel agar mapel dengan >1 guru dibagi merata antar kelas.
  const bySubject = new Map<string, typeof activeTeachers>();
  for (const t of activeTeachers) {
    const key = t.mapel.toLowerCase();
    const list = bySubject.get(key) ?? [];
    list.push(t);
    bySubject.set(key, list);
  }
  const subjectEntries = Array.from(bySubject.values());

  const teacherBusy = new Map<number, Set<string>>();
  const classBusy = new Map<string, Set<string>>();
  const slotKey = (day: number, slot: number) => `${day}:${slot}`;

  const markTeacher = (tid: number, day: number, slot: number, busy: boolean) => {
    let set = teacherBusy.get(tid);
    if (!set) {
      set = new Set<string>();
      teacherBusy.set(tid, set);
    }
    if (busy) set.add(slotKey(day, slot));
    else set.delete(slotKey(day, slot));
  };

  const isTeacherFree = (tid: number, day: number, slot: number) =>
    !(teacherBusy.get(tid)?.has(slotKey(day, slot)) ?? false);

  const markClass = (clsNorm: string, day: number, slot: number, busy: boolean) => {
    let set = classBusy.get(clsNorm);
    if (!set) {
      set = new Set<string>();
      classBusy.set(clsNorm, set);
    }
    if (busy) set.add(slotKey(day, slot));
    else set.delete(slotKey(day, slot));
  };

  const isClassFree = (clsNorm: string, day: number, slot: number) =>
    !(classBusy.get(clsNorm)?.has(slotKey(day, slot)) ?? false);

  const preservedClassSubjectHours = new Map<string, number>();

  if (params.mode === 'fill' && params.existingSchedules) {
    for (const row of params.existingSchedules) {
      const day = Number(row.day_of_week);
      const tid = Number(row.teacher_id);
      const clsNorm = normalizeClass(row.kelas ?? '');
      const slots = parseJamSlots(row.jam_ke);
      for (const s of slots) {
        markTeacher(tid, day, s, true);
        if (clsNorm) markClass(clsNorm, day, s, true);
      }
      if (clsNorm && row.mapel) {
        const key = `${clsNorm}::${row.mapel.trim().toLowerCase()}`;
        preservedClassSubjectHours.set(key, (preservedClassSubjectHours.get(key) ?? 0) + slots.length);
      }
    }
  }

  // Hitung daftar tugas mengajar (per kelas, per mapel, terpecah menjadi blok 2 JP atau 1 JP).
  const teacherAssignedLoad = new Map<number, number>();
  interface PendingTask {
    classIdx: number;
    kelas: string;
    classNorm: string;
    teacherId: number;
    mapel: string;
    length: number;
    subjectTeacherCount: number;
  }

  const tasks: PendingTask[] = [];
  for (let classIdx = 0; classIdx < orderedClasses.length; classIdx++) {
    const cls = orderedClasses[classIdx];
    const clsNorm = normalizeClass(cls.name);
    let freeSlotCount = 0;
    for (const [day, slots] of daySlots.entries()) {
      for (const s of slots) {
        if (isClassFree(clsNorm, day, s)) freeSlotCount++;
      }
    }
    if (freeSlotCount === 0) continue;

    // Tentukan guru pengampu per mapel untuk kelas ini secara merata.
    const assignments = subjectEntries.map((group) => {
      const teacher = group[Math.floor((classIdx * group.length) / orderedClasses.length) % group.length];
      const baseWeight =
        subjectWeightByName.get(teacher.mapel.toLowerCase()) ??
        DEFAULT_WEEKLY_JP[teacher.mapel] ??
        2;
      const alreadyHours = preservedClassSubjectHours.get(`${clsNorm}::${teacher.mapel.toLowerCase()}`) ?? 0;
      const remainingTarget = Math.max(0, baseWeight - alreadyHours);
      return {
        teacherId: teacher.id,
        mapel: teacher.mapel,
        subjectTeacherCount: group.length,
        hours: remainingTarget,
        baseWeight,
      };
    });

    let sum = assignments.reduce((acc, a) => acc + a.hours, 0);

    // Saat tidak memakai acuan kurikulum/JJM, isi seluruh slot kosong secara proporsional.
    if (!hasCurriculumSubjects) {
      if (sum === 0) {
        for (const a of assignments) a.hours = 1;
        sum = assignments.length;
      }
      let guard = 0;
      while (sum < freeSlotCount && guard < 200) {
        const candidates = [...assignments].sort((a, b) => a.hours - b.hours || b.baseWeight - a.baseWeight);
        candidates[0].hours += 1;
        sum += 1;
        guard++;
      }
    }

    let guard = 0;
    while (sum > freeSlotCount && guard < 200) {
      const candidates = [...assignments]
        .filter((a) => a.hours > 0)
        .sort((a, b) => b.hours - a.hours || a.baseWeight - b.baseWeight);
      if (candidates.length === 0) break;
      candidates[0].hours -= 1;
      sum -= 1;
      guard++;
    }

    for (const a of assignments) {
      if (a.hours <= 0) continue;
      teacherAssignedLoad.set(a.teacherId, (teacherAssignedLoad.get(a.teacherId) ?? 0) + a.hours);
      for (const len of splitHoursToBlocks(a.hours)) {
        tasks.push({
          classIdx,
          kelas: cls.name,
          classNorm: clsNorm,
          teacherId: a.teacherId,
          mapel: a.mapel,
          length: len,
          subjectTeacherCount: a.subjectTeacherCount,
        });
      }
    }
  }

  // Urutkan blok tersulit lebih dulu: blok 2 JP -> guru tunggal/beban tertinggi.
  tasks.sort((a, b) => {
    if (b.length !== a.length) return b.length - a.length;
    if (a.subjectTeacherCount !== b.subjectTeacherCount) return a.subjectTeacherCount - b.subjectTeacherCount;
    const loadDiff = (teacherAssignedLoad.get(b.teacherId) ?? 0) - (teacherAssignedLoad.get(a.teacherId) ?? 0);
    if (loadDiff !== 0) return loadDiff;
    return a.classIdx - b.classIdx;
  });

  const placed: PlacedEntry[] = [];
  const countSameSubjectOnDay = (clsNorm: string, mapel: string, day: number): number =>
    placed.filter((p) => p.classNorm === clsNorm && p.mapel === mapel && p.day === day).length;

  const tryPlaceBlock = (task: PendingTask): boolean => {
    const dayOrder = days.map((_, i) => days[(i + task.classIdx) % days.length]);
    dayOrder.sort(
      (da, db) =>
        countSameSubjectOnDay(task.classNorm, task.mapel, da) -
        countSameSubjectOnDay(task.classNorm, task.mapel, db),
    );

    for (const day of dayOrder) {
      const slots = daySlots.get(day) ?? [];
      if (task.length === 2) {
        // Prioritaskan pasangan blok ganjil (1-2, 3-4, 5-6, 7-8), lalu pasangan berurutan lain.
        const candidateStarts: number[] = [];
        for (let i = 0; i < slots.length - 1; i += 2) candidateStarts.push(i);
        for (let i = 1; i < slots.length - 1; i += 2) candidateStarts.push(i);
        for (const i of candidateStarts) {
          const s1 = slots[i];
          const s2 = slots[i + 1];
          if (s2 !== s1 + 1) continue;
          if (
            isClassFree(task.classNorm, day, s1) &&
            isClassFree(task.classNorm, day, s2) &&
            isTeacherFree(task.teacherId, day, s1) &&
            isTeacherFree(task.teacherId, day, s2)
          ) {
            markClass(task.classNorm, day, s1, true);
            markClass(task.classNorm, day, s2, true);
            markTeacher(task.teacherId, day, s1, true);
            markTeacher(task.teacherId, day, s2, true);
            placed.push({
              teacherId: task.teacherId,
              mapel: task.mapel,
              kelas: task.kelas,
              classNorm: task.classNorm,
              day,
              slots: [s1, s2],
            });
            return true;
          }
        }
      } else {
        for (const s of slots) {
          if (isClassFree(task.classNorm, day, s) && isTeacherFree(task.teacherId, day, s)) {
            markClass(task.classNorm, day, s, true);
            markTeacher(task.teacherId, day, s, true);
            placed.push({
              teacherId: task.teacherId,
              mapel: task.mapel,
              kelas: task.kelas,
              classNorm: task.classNorm,
              day,
              slots: [s],
            });
            return true;
          }
        }
      }
    }
    return false;
  };

  // Fase 1: Tempatkan seluruh blok sesuai urutan prioritas. Jika blok 2 JP tak muat berpasangan, pecah jadi 1+1.
  const leftoverSingles: PendingTask[] = [];
  for (const task of tasks) {
    if (tryPlaceBlock(task)) continue;
    if (task.length === 2) {
      leftoverSingles.push({ ...task, length: 1 }, { ...task, length: 1 });
    } else {
      leftoverSingles.push(task);
    }
  }

  // Fase 2: Tempatkan sisa blok 1 JP dengan swap 1-langkah di dalam kelas jika perlu.
  let skippedSlots = 0;
  for (const single of leftoverSingles) {
    if (tryPlaceBlock(single)) continue;

    let swapped = false;
    for (const dayFree of days) {
      const freeList = (daySlots.get(dayFree) ?? []).filter((s) => isClassFree(single.classNorm, dayFree, s));
      for (const sFree of freeList) {
        const candidateIdx = placed.findIndex(
          (p) =>
            p.classNorm === single.classNorm &&
            p.slots.length === 1 &&
            isTeacherFree(single.teacherId, p.day, p.slots[0]) &&
            isTeacherFree(p.teacherId, dayFree, sFree),
        );
        if (candidateIdx >= 0) {
          const moved = placed[candidateIdx];
          const oldDay = moved.day;
          const oldSlot = moved.slots[0];

          markTeacher(moved.teacherId, oldDay, oldSlot, false);
          markTeacher(moved.teacherId, dayFree, sFree, true);
          markClass(single.classNorm, dayFree, sFree, true);
          moved.day = dayFree;
          moved.slots = [sFree];

          markTeacher(single.teacherId, oldDay, oldSlot, true);
          placed.push({
            teacherId: single.teacherId,
            mapel: single.mapel,
            kelas: single.kelas,
            classNorm: single.classNorm,
            day: oldDay,
            slots: [oldSlot],
          });
          swapped = true;
          break;
        }
      }
      if (swapped) break;
    }
    if (!swapped) skippedSlots++;
  }

  placed.sort((a, b) => a.day - b.day || a.kelas.localeCompare(b.kelas, 'id') || a.slots[0] - b.slots[0]);

  const items: GeneratedScheduleItem[] = placed.map((p) => ({
    teacher_id: p.teacherId,
    day_of_week: p.day,
    mapel: p.mapel,
    kelas: p.kelas,
    jam_ke: p.slots.map((s) => `Jam ke-${s}`).join(', '),
  }));
  const totalHours = placed.reduce((sum, p) => sum + p.slots.length, 0);

  return {
    items,
    totalBlocks: items.length,
    totalHours,
    skippedSlots,
  };
}
