export interface SubjectSortable {
  id?: number | string;
  curriculum?: string | null;
  name: string;
  groupName?: string | null;
  group_name?: string | null;
}

/**
 * Urutan mata pelajaran wajib, pilihan, muatan lokal, dan layanan sesuai
 * struktur kurikulum MTs pada KMA 1503 Tahun 2025 (KBC) & KMA 450 Tahun 2024 (Merdeka).
 */
const DEFAULT_SUBJECT_RANKS: ReadonlyArray<readonly string[]> = [
  [
    "al-qur'an hadis",
    'al-quran hadis',
    "al-qur'an hadits",
    'al-quran hadits',
    'alquran hadis',
    'al quran hadis',
    'quran hadis',
  ],
  ['akidah akhlak', 'aqidah akhlak'],
  ['fikih', 'fiqih'],
  ['sejarah kebudayaan islam (ski)', 'sejarah kebudayaan islam', 'ski'],
  ['bahasa arab'],
  [
    'pendidikan pancasila',
    'pendidikan pancasila dan kewarganegaraan',
    'pendidikan pancasila dan kewarganegaraan (ppkn)',
    'ppkn',
    'pkn',
  ],
  ['bahasa indonesia'],
  ['matematika'],
  ['ilmu pengetahuan alam (ipa)', 'ilmu pengetahuan alam', 'ipa'],
  ['ilmu pengetahuan sosial (ips)', 'ilmu pengetahuan sosial', 'ips'],
  ['bahasa inggris'],
  [
    'pendidikan jasmani, olahraga, dan kesehatan (pjok)',
    'pendidikan jasmani olahraga dan kesehatan',
    'pendidikan jasmani',
    'pjok',
    'penjasorkes',
  ],
  ['informatika', 'tik', 'teknologi informasi dan komunikasi'],
  ['seni budaya', 'seni budaya dan prakarya', 'seni, budaya, dan prakarya', 'seni dan budaya', 'sbdp', 'seni'],
  ['prakarya'],
  ['koding dan kecerdasan artifisial', 'koding & kecerdasan artifisial', 'koding dan kecerdasan buatan', 'koding'],
  ['muatan lokal', 'mulok'],
  ['bimbingan dan konseling (bk)', 'bimbingan dan konseling', 'bimbingan konseling', 'bk'],
];

/**
 * Urutan mata pelajaran K13 (Kelompok A lalu Kelompok B) sesuai KMA 184 Tahun 2019.
 */
const K13_SUBJECT_RANKS: ReadonlyArray<readonly string[]> = [
  [
    "al-qur'an hadis",
    'al-quran hadis',
    "al-qur'an hadits",
    'al-quran hadits',
    'alquran hadis',
    'al quran hadis',
    'quran hadis',
  ],
  ['akidah akhlak', 'aqidah akhlak'],
  ['fikih', 'fiqih'],
  ['sejarah kebudayaan islam (ski)', 'sejarah kebudayaan islam', 'ski'],
  [
    'pendidikan pancasila dan kewarganegaraan',
    'pendidikan pancasila dan kewarganegaraan (ppkn)',
    'ppkn',
    'pkn',
    'pendidikan pancasila',
  ],
  ['bahasa indonesia'],
  ['bahasa arab'],
  ['matematika'],
  ['ilmu pengetahuan alam (ipa)', 'ilmu pengetahuan alam', 'ipa'],
  ['ilmu pengetahuan sosial (ips)', 'ilmu pengetahuan sosial', 'ips'],
  ['bahasa inggris'],
  ['seni budaya', 'seni budaya dan prakarya', 'seni, budaya, dan prakarya', 'seni dan budaya', 'sbdp', 'seni'],
  [
    'pendidikan jasmani, olahraga, dan kesehatan (pjok)',
    'pendidikan jasmani olahraga dan kesehatan',
    'pendidikan jasmani',
    'pjok',
    'penjasorkes',
  ],
  ['prakarya'],
  ['informatika', 'tik', 'teknologi informasi dan komunikasi'],
  ['koding dan kecerdasan artifisial', 'koding & kecerdasan artifisial', 'koding dan kecerdasan buatan', 'koding'],
  ['muatan lokal', 'mulok'],
  ['bimbingan dan konseling (bk)', 'bimbingan dan konseling', 'bimbingan konseling', 'bk'],
];

const CURRICULUM_RANK_LIST = [
  'Kurikulum Merdeka',
  'Kurikulum 2013 (K13)',
  'Kurikulum Berbasis Cinta (KBC)',
] as const;

function buildRankLookup(groups: ReadonlyArray<readonly string[]>): Map<string, number> {
  const map = new Map<string, number>();
  groups.forEach((aliases, index) => {
    const rank = (index + 1) * 10;
    for (const alias of aliases) {
      map.set(alias, rank);
    }
  });
  return map;
}

const DEFAULT_RANK_LOOKUP = buildRankLookup(DEFAULT_SUBJECT_RANKS);
const K13_RANK_LOOKUP = buildRankLookup(K13_SUBJECT_RANKS);

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function isK13(curriculum: string | null | undefined): boolean {
  const norm = normalizeText(curriculum);
  return norm.includes('2013') || norm.includes('k13');
}

function fallbackGroupRank(groupRaw: string | null | undefined, k13: boolean): number {
  const group = normalizeText(groupRaw);
  if (group === 'agama' || group === 'pai') return k13 ? 45 : 55;
  if (group === 'wajib' || group === 'kelompok a') return k13 ? 115 : 154;
  if (group === 'umum' || group === 'kelompok b') return k13 ? 155 : 156;
  if (group === 'pilihan') return 165;
  if (group === 'muatan lokal' || group === 'mulok') return 175;
  if (group === 'layanan' || group === 'bk') return 185;
  return 190;
}

export function subjectRegulationRank(subject: SubjectSortable): number {
  const k13 = isK13(subject.curriculum);
  const lookup = k13 ? K13_RANK_LOOKUP : DEFAULT_RANK_LOOKUP;
  const direct = lookup.get(normalizeText(subject.name));
  if (direct !== undefined) return direct;
  return fallbackGroupRank(subject.groupName ?? subject.group_name, k13);
}

function curriculumRank(curriculum: string | null | undefined): number {
  const raw = (curriculum ?? '').trim();
  const idx = CURRICULUM_RANK_LIST.indexOf(raw as (typeof CURRICULUM_RANK_LIST)[number]);
  return idx >= 0 ? idx : CURRICULUM_RANK_LIST.length;
}

export function compareSubjectsByRegulation(a: SubjectSortable, b: SubjectSortable): number {
  const curA = (a.curriculum ?? '').trim();
  const curB = (b.curriculum ?? '').trim();
  if (curA !== curB) {
    const cr = curriculumRank(curA) - curriculumRank(curB);
    if (cr !== 0) return cr;
    const cmp = curA.localeCompare(curB, 'id', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
  }

  const rankDiff = subjectRegulationRank(a) - subjectRegulationRank(b);
  if (rankDiff !== 0) return rankDiff;

  const nameCmp = a.name.trim().localeCompare(b.name.trim(), 'id', { numeric: true, sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;

  const idA = Number(a.id ?? 0);
  const idB = Number(b.id ?? 0);
  return idA - idB;
}

export function sortSubjectsByRegulation<T extends SubjectSortable>(subjects: readonly T[]): T[] {
  return [...subjects].sort(compareSubjectsByRegulation);
}
