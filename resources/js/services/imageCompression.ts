export interface CompressImageOptions {
  maxDimension?: number;
  maxBytes?: number;
  mimeType?: 'image/webp' | 'image/jpeg' | 'image/png';
  fallbackMimeType?: 'image/jpeg' | 'image/png';
  qualitySteps?: readonly number[];
  maxInputBytes?: number;
}

export interface CompressedImageResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  width: number;
  height: number;
  wasCompressed: boolean;
}

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DEFAULT_MAX_INPUT_BYTES = 15 * 1024 * 1024;
const DEFAULT_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.5] as const;

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2).replace('.', ',')} MB`;
}

export function validateImageCandidate(
  file: { name: string; type: string; size: number },
  maxInputBytes = DEFAULT_MAX_INPUT_BYTES,
): void {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();

  if (mime === 'image/svg+xml' || ext === 'svg') {
    throw new Error('Format SVG tidak didukung. Gunakan foto JPG, PNG, atau WebP.');
  }
  if (mime && mime !== 'application/octet-stream' && !ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error('Format berkas tidak didukung. Gunakan gambar JPG, PNG, atau WebP.');
  }
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Ekstensi berkas harus JPG, PNG, atau WebP.');
  }
  if (!mime && !ext) {
    throw new Error('Pilih berkas gambar JPG, PNG, atau WebP yang valid.');
  }
  if (file.size <= 0) {
    throw new Error('Berkas gambar kosong atau rusak.');
  }
  if (file.size > maxInputBytes) {
    throw new Error(`Ukuran berkas sumber maksimal ${formatFileSize(maxInputBytes)}.`);
  }
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension: number,
): { width: number; height: number; scaled: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (maxDimension <= 0 || longest <= maxDimension) {
    return { width: safeW, height: safeH, scaled: false };
  }
  const ratio = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
    scaled: true,
  };
}

function extensionForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

export function renameWithExtension(originalName: string, mime: string): string {
  const stem = originalName.replace(/\.[^.]+$/, '').trim() || 'foto';
  return `${stem}.${extensionForMime(mime)}`;
}

async function decodeImageSource(
  file: File,
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      release: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Kompres dan ubah dimensi gambar langsung di browser sebelum diunggah.
 * Jika browser tidak mendukung WebP canvas encoding, otomatis fallback ke JPEG.
 */
export async function compressImageFile(
  file: File,
  options: CompressImageOptions = {},
): Promise<CompressedImageResult> {
  const maxDimension = options.maxDimension ?? 800;
  const maxBytes = options.maxBytes ?? 240 * 1024;
  const targetMime = options.mimeType ?? 'image/webp';
  const fallbackMime = options.fallbackMimeType ?? 'image/jpeg';
  const qualitySteps = options.qualitySteps ?? DEFAULT_QUALITY_STEPS;

  validateImageCandidate(file, options.maxInputBytes);

  const source = await decodeImageSource(file);
  try {
    const dims = computeScaledDimensions(source.width, source.height, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung kanvas untuk kompresi gambar.');
    }

    const encodeWith = async (mime: string): Promise<Blob | null> => {
      ctx.clearRect(0, 0, dims.width, dims.height);
      if (mime === 'image/jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, dims.width, dims.height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      source.draw(ctx, dims.width, dims.height);

      if (mime === 'image/png') {
        return canvasToBlob(canvas, 'image/png');
      }

      let bestBlob: Blob | null = null;
      for (const quality of qualitySteps) {
        const blob = await canvasToBlob(canvas, mime, quality);
        if (!blob) continue;
        if (!bestBlob || blob.size < bestBlob.size) {
          bestBlob = blob;
        }
        if (blob.size <= maxBytes) {
          return blob;
        }
      }
      return bestBlob;
    };

    let candidateBlob = await encodeWith(targetMime);
    if (
      (!candidateBlob || (targetMime === 'image/webp' && candidateBlob.type !== 'image/webp')) &&
      fallbackMime !== targetMime
    ) {
      candidateBlob = await encodeWith(fallbackMime);
    }

    const shouldKeepOriginal =
      !candidateBlob ||
      (!dims.scaled && file.size <= maxBytes && candidateBlob.size >= file.size);

    const finalFile = shouldKeepOriginal
      ? file
      : new File([candidateBlob!], renameWithExtension(file.name, candidateBlob!.type || targetMime), {
          type: candidateBlob!.type || targetMime,
          lastModified: Date.now(),
        });

    if (finalFile.size > 2 * 1024 * 1024) {
      throw new Error('Hasil kompresi masih melebihi batas maksimal 2 MB. Pilih gambar dengan resolusi lebih kecil.');
    }

    const savedBytes = Math.max(0, file.size - finalFile.size);
    const savedPercent = file.size > 0 ? Math.round((savedBytes / file.size) * 100) : 0;

    return {
      file: finalFile,
      originalSize: file.size,
      compressedSize: finalFile.size,
      savedBytes,
      savedPercent,
      width: dims.width,
      height: dims.height,
      wasCompressed: !shouldKeepOriginal && savedBytes > 0,
    };
  } finally {
    source.release();
  }
}
