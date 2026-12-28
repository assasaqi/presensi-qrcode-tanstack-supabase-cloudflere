import { getCookie } from './context';
import type { AuthUser } from './types';

export const APP_RELEASE = {
  version: '2.6.0',
  releasedAt: '28 Desember 2026',
  title: 'Pembaruan Tersedia',
  summary: '',
  features: [
    'Pemisahan data kelas, siswa, jadwal mengajar, dan jadwal piket per tahun ajaran aktif serta fitur Tarik Data dari periode sebelumnya',
    'Desain baru Kartu QR 2 sisi (depan foto 3×4 & biodata, belakang QR Code) dengan ukuran proporsional web, JPG, cetak, dan PDF serta logo lembaga di tengah QR',
    'Dropdown pilihan tahun ajaran 2025/2026 s.d. 2027/2028 dan penyederhanaan informasi periode & kartu siswa',
    'Perbaikan notifikasi suara kelas siswa saat pemindaian QR Kiosk dan perbaikan klik pemilih tanggal di dalam dialog',
  ],
} as const;

export const ACK_COOKIE_NAME = 'presensiqr_seen_release';

function decodeCookieMap(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string' && val !== '') result[key] = val;
    }
    return result;
  } catch {
    return {};
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function maxVersion(a: string | null, b: string | null): string | null {
  if (!a) return b || null;
  if (!b) return a;
  return compareSemver(a, b) >= 0 ? a : b;
}

export function seenVersionFor(req: Request, user: AuthUser | null): string | null {
  if (!user) return null;
  const map = decodeCookieMap(getCookie(req, ACK_COOKIE_NAME));
  return map[String(user.id)] ?? null;
}

export function buildReleasePayload(req: Request, user: AuthUser | null) {
  return {
    version: APP_RELEASE.version,
    seenVersion: seenVersionFor(req, user),
    releasedAt: APP_RELEASE.releasedAt,
    title: APP_RELEASE.title,
    summary: APP_RELEASE.summary,
    features: [...APP_RELEASE.features],
  };
}

export function acknowledgeReleaseCookie(req: Request, user: AuthUser, version: string, secure: boolean): string {
  const cleanVersion = version.trim() || APP_RELEASE.version;
  const map = decodeCookieMap(getCookie(req, ACK_COOKIE_NAME));
  const key = String(user.id);
  const nextSeen = maxVersion(map[key] ?? null, cleanVersion) ?? cleanVersion;
  map[key] = nextSeen;

  const entries = Object.entries(map);
  const trimmed = entries.length > 10 ? Object.fromEntries(entries.slice(-10)) : map;
  const parts = [
    `${ACK_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(trimmed))}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${365 * 24 * 60 * 60}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
