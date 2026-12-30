export interface MapelGroup {
  label: string;
  options: readonly string[];
}

export const MAPEL_GROUPS: readonly MapelGroup[] = [
  {
    label: 'Mapel PAI & Bahasa Arab',
    options: [
      "Al-Qur'an Hadis",
      'Akidah Akhlak',
      'Fikih',
      'Sejarah Kebudayaan Islam (SKI)',
      'Bahasa Arab',
    ],
  },
  {
    label: 'Mapel Umum & Pilihan',
    options: [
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
    ],
  },
];

export const MAPEL_OPTIONS: readonly string[] = MAPEL_GROUPS.flatMap((group) => group.options);

export const MAPEL_SET = new Set<string>(MAPEL_OPTIONS);

const MAPEL_ALIASES: Record<string, string> = {
  ipa: 'Ilmu Pengetahuan Alam (IPA)',
  ips: 'Ilmu Pengetahuan Sosial (IPS)',
  pjok: 'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
  bk: 'Bimbingan dan Konseling (BK)',
  ski: 'Sejarah Kebudayaan Islam (SKI)',
  'al-quran hadis': "Al-Qur'an Hadis",
};

export function resolveMapelFromTeacherPosition(position: string | null | undefined): string {
  const normalized = (position ?? '')
    .replace(/\s*\(\s*nonaktif\s*\)\s*$/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^guru\s+/i, '')
    .trim()
    .toLowerCase();

  if (!normalized) return '';
  const direct = MAPEL_OPTIONS.find((mapel) => mapel.toLowerCase() === normalized);
  if (direct) return direct;
  return MAPEL_ALIASES[normalized] ?? '';
}

const MAPEL_SHORT_LABELS: Record<string, string> = {
  "al-qur'an hadis": 'Q. Hadis',
  'al-quran hadis': 'Q. Hadis',
  "al-qur'an hadits": 'Q. Hadis',
  'al-quran hadits': 'Q. Hadis',
  'akidah akhlak': 'Akidah',
  'aqidah akhlak': 'Akidah',
  fiqih: 'Fikih',
  fikih: 'Fikih',
  'sejarah kebudayaan islam (ski)': 'SKI',
  'sejarah kebudayaan islam': 'SKI',
  'bahasa arab': 'B. Arab',
  'pendidikan pancasila': 'PPKn',
  'pendidikan pancasila dan kewarganegaraan': 'PPKn',
  'bahasa indonesia': 'B. Indo',
  matematika: 'MTK',
  'ilmu pengetahuan alam (ipa)': 'IPA',
  'ilmu pengetahuan alam': 'IPA',
  'ilmu pengetahuan sosial (ips)': 'IPS',
  'ilmu pengetahuan sosial': 'IPS',
  'bahasa inggris': 'B. Ing',
  'pendidikan jasmani, olahraga, dan kesehatan (pjok)': 'PJOK',
  'pendidikan jasmani olahraga dan kesehatan': 'PJOK',
  informatika: 'Inf.',
  'seni budaya': 'S. Budaya',
  'seni budaya dan prakarya': 'SBdP',
  prakarya: 'Prakarya',
  'koding dan kecerdasan artifisial': 'Koding/AI',
  'muatan lokal': 'Mulok',
  'bimbingan dan konseling (bk)': 'BK',
  'bimbingan dan konseling': 'BK',
};

export function abbreviateMapel(mapel: string): string {
  const key = mapel.trim().replace(/\s+/g, ' ').toLowerCase();
  if (MAPEL_SHORT_LABELS[key]) return MAPEL_SHORT_LABELS[key];
  const abbrMatch = mapel.match(/\(([A-Z0-9&/]{2,8})\)/);
  if (abbrMatch) return abbrMatch[1];
  return mapel.trim();
}

export function abbreviateTeacherPosition(position: string): string {
  const match = position.trim().match(/^Guru\s+(.+)$/i);
  if (!match) return position;
  return `Guru ${abbreviateMapel(match[1])}`;
}
