import QRCode from 'qrcode';

export interface QrRenderOptions {
  size?: number;
  logoUrl?: string | null;
  darkColor?: string;
  lightColor?: string;
}

/** Muat gambar untuk dirender ke Canvas 2D, mengembalikan null bila gagal dimuat. */
export function loadCanvasImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:\/\//i.test(url) && typeof window !== 'undefined' && !url.startsWith(window.location.origin)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Render QR Code ke Canvas; bila logo lembaga tersedia dan berhasil dimuat,
 * gunakan koreksi galat tinggi ('H') dan sematkan logo di tengah QR.
 */
export async function drawQrCodeToCanvas(
  canvas: HTMLCanvasElement,
  value: string,
  options: QrRenderOptions = {},
): Promise<void> {
  const size = options.size ?? 320;
  const rawLogoUrl = options.logoUrl?.trim() ?? '';
  const logoImg = rawLogoUrl ? await loadCanvasImage(rawLogoUrl) : null;
  const hasLogo = Boolean(logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0);

  await QRCode.toCanvas(canvas, value, {
    width: size,
    margin: 1,
    errorCorrectionLevel: hasLogo ? 'H' : 'M',
    color: {
      dark: options.darkColor ?? '#000000',
      light: options.lightColor ?? '#ffffff',
    },
  });

  if (!hasLogo || !logoImg) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const canvasW = canvas.width;
  const boxSize = Math.round(canvasW * 0.24);
  const boxX = (canvasW - boxSize) / 2;
  const boxY = (canvasW - boxSize) / 2;
  const radius = Math.max(4, Math.round(boxSize * 0.16));

  ctx.save();
  traceRoundedRect(ctx, boxX, boxY, boxSize, boxSize, radius);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = Math.max(1.5, Math.round(canvasW * 0.004));
  ctx.stroke();

  const pad = Math.max(3, Math.round(boxSize * 0.12));
  const avail = boxSize - pad * 2;
  const scale = Math.min(avail / logoImg.naturalWidth, avail / logoImg.naturalHeight);
  const drawW = logoImg.naturalWidth * scale;
  const drawH = logoImg.naturalHeight * scale;
  const dx = (canvasW - drawW) / 2;
  const dy = (canvasW - drawH) / 2;
  ctx.drawImage(logoImg, dx, dy, drawW, drawH);
  ctx.restore();
}

/** Hasilkan data URI PNG QR Code (dengan logo lembaga di tengah jika ada). */
export async function renderQrCodeDataUrl(value: string, options: QrRenderOptions = {}): Promise<string> {
  const canvas = document.createElement('canvas');
  await drawQrCodeToCanvas(canvas, value, options);
  return canvas.toDataURL('image/png');
}
