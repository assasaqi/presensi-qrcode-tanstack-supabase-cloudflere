import { getCookie } from './context';
import type { AuthUser } from './types';

export const APP_RELEASE = {
  version: '2.14.0',
  releasedAt: '2 Januari 2027',
  title: 'Pembaruan Tersedia',
  summary: '',
  features: [
    'Daftar Kehadiran Hari Ini (Pemindai QR) dan Aktivitas Hari Ini (Dashboard) diseragamkan menjadi list satu baris per data di desktop, tablet, dan mobile dengan nama 1 baris rapi',
    'Menu Kalender kini memiliki submenu Agenda terpisah (/calendar?agenda=1) serta tampilan tombol tahun lebih bersih',
    'Tab Pengaturan kini dilengkapi ikon di atas label, dan tombol aksi halaman diseragamkan menjadi ikon besar di atas dengan label kecil di bawah',
    'Filter toolbar lebih proporsional dan label kurikulum tampil lebih ringkas tanpa teks singkatan',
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
