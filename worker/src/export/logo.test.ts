import { describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../context';
import { HttpError } from '../context';
import { LOGO_BUCKET, removeStoredMedia, uploadStoredMedia, validateUploadedImage } from './logo';

function makeMockCtx(opts?: { uploadError?: string; removeError?: string }) {
  const uploaded: Array<{ bucket: string; path: string; bytes: Uint8Array; contentType: string }> = [];
  const removed: Array<{ bucket: string; paths: string[] }> = [];

  const db = {
    storage: {
      from: (bucket: string) => ({
        upload: vi.fn(async (path: string, bytes: Uint8Array, cfg: { contentType: string }) => {
          if (opts?.uploadError) return { error: { message: opts.uploadError } };
          uploaded.push({ bucket, path, bytes, contentType: cfg.contentType });
          return { error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          if (opts?.removeError) throw new Error(opts.removeError);
          removed.push({ bucket, paths });
          return { error: null };
        }),
      }),
    },
  };

  return {
    ctx: { db } as unknown as Ctx,
    uploaded,
    removed,
  };
}

describe('media upload & cleanup helpers', () => {
  it('validateUploadedImage menerima PNG/JPG/WebP hingga 2 MB dan menolak SVG atau >2 MB', () => {
    const valid = new File([new Uint8Array([1, 2, 3])], 'avatar.webp', { type: 'image/webp' });
    expect(validateUploadedImage(valid, 'photo', 'Foto')).toEqual({
      ext: 'webp',
      contentType: 'image/webp',
    });

    const svg = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect(() => validateUploadedImage(svg, 'photo', 'Foto')).toThrowError(HttpError);

    const oversized = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' });
    expect(() => validateUploadedImage(oversized, 'photo', 'Foto')).toThrowError(HttpError);
  });

  it('uploadStoredMedia menyimpan ke bucket pada folder target dan removeStoredMedia menghapus berkas lama', async () => {
    const { ctx, uploaded, removed } = makeMockCtx();
    const file = new File([new Uint8Array([10, 20, 30])], 'guru.jpg', { type: 'image/jpeg' });

    const newPath = await uploadStoredMedia(ctx, 'teachers', file, 'photo', 'Foto');
    expect(newPath).toMatch(/^teachers\/[0-9a-f-]+\.jpg$/);
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0]?.bucket).toBe(LOGO_BUCKET);
    expect(uploaded[0]?.contentType).toBe('image/jpeg');

    await removeStoredMedia(ctx, 'teachers/foto-lama.webp');
    expect(removed).toEqual([{ bucket: LOGO_BUCKET, paths: ['teachers/foto-lama.webp'] }]);

    await removeStoredMedia(ctx, null);
    await removeStoredMedia(ctx, 'https://example.com/foto.jpg');
    expect(removed).toHaveLength(1);
  });
});
