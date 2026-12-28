import type { Ctx } from '../context';
import { decryptCredential, encryptCredential, toBase64, utf8 } from '../crypto';
import type { SchoolSettingRow } from '../types';
import { failure } from '../validate';
import type { ExportLogo } from './types';

export const LOGO_BUCKET = 'school-logos';
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export type MediaFolder = 'school' | 'teachers' | 'students' | 'users';

const ALLOWED_IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'] as const;
const MIME_TO_EXT: Record<string, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export function validateUploadedImage(
  file: File,
  fieldName = 'logo',
  label = 'Gambar',
): { ext: 'png' | 'jpg' | 'webp'; contentType: string } {
  if (file.size > MAX_IMAGE_BYTES) {
    failure({ [fieldName]: `Ukuran ${label.toLowerCase()} maksimal 2 MB.` });
  }

  const mime = (file.type || '').toLowerCase();
  const extFromName = (file.name.split('.').pop() ?? '').toLowerCase();

  if (mime && mime !== 'application/octet-stream' && !mime.startsWith('image/')) {
    failure({ [fieldName]: `${label} harus berupa berkas gambar yang valid.` });
  }
  if (extFromName && !(ALLOWED_IMAGE_EXT as readonly string[]).includes(extFromName)) {
    failure({ [fieldName]: `Format ${label.toLowerCase()} hanya mendukung PNG, JPG, atau WebP (SVG ditolak).` });
  }

  const normalizedNameExt =
    extFromName === 'jpeg'
      ? 'jpg'
      : extFromName === 'png' || extFromName === 'jpg' || extFromName === 'webp'
        ? extFromName
        : undefined;
  const ext = normalizedNameExt ?? MIME_TO_EXT[mime];
  if (!ext) {
    failure({ [fieldName]: `Format ${label.toLowerCase()} hanya mendukung PNG, JPG, atau WebP (SVG ditolak).` });
  }

  const contentType = MIME_TO_EXT[mime]
    ? mime
    : ext === 'png'
      ? 'image/png'
      : ext === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  return { ext, contentType };
}

/** Validasi dan unggah media gambar baru ke bucket storage pada folder target. */
export async function uploadStoredMedia(
  ctx: Ctx,
  folder: MediaFolder,
  file: File,
  fieldName = 'photo',
  label = 'Foto',
): Promise<string> {
  const { ext, contentType } = validateUploadedImage(file, fieldName, label);
  const newPath = `${folder}/${crypto.randomUUID()}.${ext}`;
  const bytes = new Uint8Array(await file.arrayBuffer());

  const { error: uploadErr } = await ctx.db.storage.from(LOGO_BUCKET).upload(newPath, bytes, {
    contentType,
    upsert: false,
  });
  if (uploadErr) throw new Error(uploadErr.message);
  return newPath;
}

/** Hapus berkas gambar lama dari bucket (best effort; lewati URL eksternal). */
export async function removeStoredMedia(ctx: Ctx, path: string | null | undefined): Promise<void> {
  if (!path || /^https?:\/\//i.test(path)) return;
  try {
    await ctx.db.storage.from(LOGO_BUCKET).remove([path]);
  } catch {
    // abaikan kegagalan penghapusan berkas lama
  }
}

function credentialKeySecret(ctx: Ctx): string {
  return ctx.env.SUPABASE_SECRET_KEY || ctx.env.SUPABASE_SERVICE_ROLE_KEY || 'local';
}

function teacherCredentialPath(teacherId: number): string {
  return `credentials/teacher-${teacherId}.json`;
}

/** Simpan salinan terenkripsi password guru di bucket privat untuk fitur lihat/reset pass admin. */
export async function saveTeacherCredential(ctx: Ctx, teacherId: number, password: string): Promise<void> {
  const enc = await encryptCredential(password, credentialKeySecret(ctx));
  const payload = JSON.stringify({ enc });
  const { error } = await ctx.db.storage.from(LOGO_BUCKET).upload(teacherCredentialPath(teacherId), utf8(payload), {
    contentType: 'application/json',
    upsert: true,
  });
  if (error) throw new Error(error.message);
}

/** Baca salinan password guru terenkripsi (mengembalikan null bila akun lama belum punya salinan). */
export async function loadTeacherCredential(ctx: Ctx, teacherId: number): Promise<string | null> {
  const { data, error } = await ctx.db.storage.from(LOGO_BUCKET).download(teacherCredentialPath(teacherId));
  if (error || !data) return null;
  try {
    const parsed = JSON.parse(await data.text()) as { enc?: string };
    return await decryptCredential(parsed.enc, credentialKeySecret(ctx));
  } catch {
    return null;
  }
}

/** Hapus salinan password terenkripsi milik guru (best effort). */
export async function removeTeacherCredential(ctx: Ctx, teacherId: number): Promise<void> {
  await removeStoredMedia(ctx, teacherCredentialPath(teacherId));
}

function mimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function logoMimeType(path: string, blobType?: string | null): string {
  if (blobType && blobType !== 'application/octet-stream') return blobType;
  return mimeFromPath(path);
}

/** Unduh berkas logo dari Supabase Storage (bucket privat). */
export async function downloadLogo(ctx: Ctx, path: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const { data, error } = await ctx.db.storage.from(LOGO_BUCKET).download(path);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  return { bytes, mime: logoMimeType(path, data.type) };
}

/** Konversi gambar tersimpan menjadi data URI PNG/JPEG untuk PDF (jsPDF). */
export async function resolveStoredImageDataUri(
  ctx: Ctx,
  path: string | null | undefined,
): Promise<ExportLogo | null> {
  if (!path || /^https?:\/\//i.test(path)) return null;
  const file = await downloadLogo(ctx, path);
  if (!file) return null;
  const isPng = file.mime === 'image/png';
  const isJpeg = file.mime === 'image/jpeg' || file.mime === 'image/jpg';
  if (!isPng && !isJpeg) return null;
  return {
    dataUrl: `data:${isJpeg ? 'image/jpeg' : 'image/png'};base64,${toBase64(file.bytes)}`,
    format: isPng ? 'PNG' : 'JPEG',
  };
}

/** Data URI logo untuk kop PDF (hanya PNG/JPEG yang didukung jsPDF). */
export async function resolveLogoDataUri(
  ctx: Ctx,
  setting: SchoolSettingRow | null | undefined,
): Promise<ExportLogo | null> {
  return resolveStoredImageDataUri(ctx, setting?.logo_path);
}
