import { drawQrCodeToCanvas, loadCanvasImage } from './qrCodeRender';

export interface QrCardRenderInput {
  schoolName: string;
  schoolLogoUrl?: string | null;
  title: string;
  name: string;
  subtitle: string;
  metaLabel: string;
  qrToken: string;
  photoUrl?: string | null;
  side?: 'front' | 'back';
  filename: string;
  format?: 'jpeg' | 'png';
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let line = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const test = `${line} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      lines.push(line);
      line = words[i];
    }
  }
  lines.push(line);
  return lines;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Sisipkan/perbarui resolusi DPI pada header JFIF APP0 file JPEG agar aplikasi
 * cetak & pengolah dokumen langsung membaca ukuran fisik KTP (53,98 x 85,60 mm @ 300 DPI).
 */
export function patchJpegDpi(bytes: Uint8Array, dpi = 300): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const hi = (dpi >> 8) & 0xff;
  const lo = dpi & 0xff;

  // Cek apakah segmen tepat setelah SOI (FF D8) sudah berupa APP0 JFIF
  if (
    bytes.length >= 20 &&
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    bytes[6] === 0x4a && // 'J'
    bytes[7] === 0x46 && // 'F'
    bytes[8] === 0x49 && // 'I'
    bytes[9] === 0x46 && // 'F'
    bytes[10] === 0x00
  ) {
    const out = new Uint8Array(bytes);
    out[13] = 0x01; // units = 1 (pixels per inch)
    out[14] = hi;
    out[15] = lo;
    out[16] = hi;
    out[17] = lo;
    return out;
  }

  const jfifSegment = new Uint8Array([
    0xff, 0xe0, // APP0 marker
    0x00, 0x10, // length = 16 bytes
    0x4a, 0x46, 0x49, 0x46, 0x00, // "JFIF\0"
    0x01, 0x01, // version 1.1
    0x01, // units = 1 (inch)
    hi, lo, // Xdensity = dpi
    hi, lo, // Ydensity = dpi
    0x00, 0x00, // no thumbnail
  ]);

  const out = new Uint8Array(bytes.length + jfifSegment.length);
  out.set(bytes.subarray(0, 2), 0);
  out.set(jfifSegment, 2);
  out.set(bytes.subarray(2), 2 + jfifSegment.length);
  return out;
}

async function canvasToBlobWithKtpDpi(
  canvas: HTMLCanvasElement,
  format: 'jpeg' | 'png',
): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Gagal membuat file gambar kartu QR.'))),
      mime,
      0.95,
    );
  });
  if (format !== 'jpeg') return rawBlob;

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const patchedBytes = patchJpegDpi(rawBytes, 300);
  const bufferCopy = patchedBytes.slice().buffer;
  return new Blob([bufferCopy], { type: 'image/jpeg' });
}

/**
 * Render satu sisi kartu QR ukuran standar KTP Indonesia vertikal (53,98 x 85,6 mm @ 300 DPI)
 * ke Canvas dan picu unduhan JPG/PNG langsung di browser.
 */
export async function downloadQrCardImage(input: QrCardRenderInput): Promise<void> {
  const format = input.format === 'png' ? 'png' : 'jpeg';
  const side = input.side ?? 'back';
  const width = 638;
  const height = 1011;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung browser.');

  // Background putih bersih
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Header hijau bergradasi di sisi depan & belakang (12.5mm -> 148px)
  const bannerH = 148;
  const bannerGrad = ctx.createLinearGradient(0, 0, width, bannerH);
  bannerGrad.addColorStop(0, '#144519');
  bannerGrad.addColorStop(0.52, '#1b5e20');
  bannerGrad.addColorStop(1, '#2e7d32');
  ctx.fillStyle = bannerGrad;
  ctx.fillRect(0, 0, width, bannerH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  if (side === 'front') {
    ctx.font = 'bold 48px system-ui, -apple-system, sans-serif';
    ctx.fillText(input.schoolName || 'PresensiQR', width / 2, bannerH / 2, width - 48);

    // Hitung ukuran konten sisi depan agar terpusat simetris secara vertikal (foto 3:4 lebih besar: 33 x 44 mm -> 390 x 520 px)
    const photoW = 390;
    const photoH = 520;
    const photoX = (width - photoW) / 2;
    const photoRadius = 30;
    const gapPhotoText = 30;
    const maxTextW = width - 56;

    let nameFontSize = 47;
    if (input.name.trim().length > 28) nameFontSize = 37;
    else if (input.name.trim().length > 21) nameFontSize = 41;
    ctx.font = `bold ${nameFontSize}px system-ui, -apple-system, sans-serif`;
    const nameLines = wrapText(ctx, input.name, maxTextW).slice(0, 2);
    const nameLineH = Math.round(nameFontSize * 1.18);

    const subText = input.subtitle.trim();
    let subFontSize = 40;
    if (subText !== '') {
      while (subFontSize > 24) {
        ctx.font = `600 ${subFontSize}px system-ui, -apple-system, sans-serif`;
        if (ctx.measureText(subText).width <= maxTextW) break;
        subFontSize -= 2;
      }
    }
    const subLines = subText !== '' ? wrapText(ctx, subText, maxTextW).slice(0, 2) : [];
    const subLineH = Math.round(subFontSize * 1.24);
    const biodataH =
      nameLines.length * nameLineH +
      (subLines.length > 0 ? 8 + subLines.length * subLineH : 0) +
      42;
    const contentH = photoH + gapPhotoText + biodataH;
    const photoY = bannerH + Math.round((height - bannerH - contentH) / 2);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(photoX + photoRadius, photoY);
    ctx.lineTo(photoX + photoW - photoRadius, photoY);
    ctx.quadraticCurveTo(photoX + photoW, photoY, photoX + photoW, photoY + photoRadius);
    ctx.lineTo(photoX + photoW, photoY + photoH - photoRadius);
    ctx.quadraticCurveTo(photoX + photoW, photoY + photoH, photoX + photoW - photoRadius, photoY + photoH);
    ctx.lineTo(photoX + photoRadius, photoY + photoH);
    ctx.quadraticCurveTo(photoX, photoY + photoH, photoX, photoY + photoH - photoRadius);
    ctx.lineTo(photoX, photoY + photoRadius);
    ctx.quadraticCurveTo(photoX, photoY, photoX + photoRadius, photoY);
    ctx.closePath();
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();
    ctx.clip();

    const img = input.photoUrl ? await loadCanvasImage(input.photoUrl) : null;
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const scale = Math.max(photoW / img.naturalWidth, photoH / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const dx = photoX + (photoW - drawW) / 2;
      const dy = photoY + (photoH - drawH) * 0.2;
      ctx.drawImage(img, dx, dy, drawW, drawH);
    } else {
      ctx.fillStyle = '#1b5e20';
      ctx.font = 'bold 108px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initialsOf(input.name), width / 2, photoY + photoH / 2);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(photoX + photoRadius, photoY);
    ctx.lineTo(photoX + photoW - photoRadius, photoY);
    ctx.quadraticCurveTo(photoX + photoW, photoY, photoX + photoW, photoY + photoRadius);
    ctx.lineTo(photoX + photoW, photoY + photoH - photoRadius);
    ctx.quadraticCurveTo(photoX + photoW, photoY + photoH, photoX + photoW - photoRadius, photoY + photoH);
    ctx.lineTo(photoX + photoRadius, photoY + photoH);
    ctx.quadraticCurveTo(photoX, photoY + photoH, photoX, photoY + photoH - photoRadius);
    ctx.lineTo(photoX, photoY + photoRadius);
    ctx.quadraticCurveTo(photoX, photoY, photoX + photoRadius, photoY);
    ctx.closePath();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#111827';
    ctx.font = `bold ${nameFontSize}px system-ui, -apple-system, sans-serif`;
    let y = photoY + photoH + gapPhotoText;
    for (const line of nameLines) {
      ctx.fillText(line, width / 2, y);
      y += nameLineH;
    }

    if (subLines.length > 0) {
      ctx.fillStyle = '#374151';
      ctx.font = `600 ${subFontSize}px system-ui, -apple-system, sans-serif`;
      y += 6;
      for (const line of subLines) {
        ctx.fillText(line, width / 2, y);
        y += subLineH;
      }
    }

    ctx.fillStyle = '#6b7280';
    ctx.font = '36px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(input.metaLabel, width / 2, y + 6);
  } else {
    ctx.font = 'bold 39px system-ui, -apple-system, sans-serif';
    ctx.fillText(input.schoolName || 'PresensiQR', width / 2, 54, width - 48);
    ctx.font = '600 30px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#dcfce7';
    ctx.fillText(input.title, width / 2, 106, width - 48);

    // Sisi Belakang: QR Code besar + identitas ringkas terpusat simetris secara vertikal
    const qrSize = 394;
    const framePad = 17;
    const qrBoxSize = qrSize + framePad * 2;
    const gapQrText = 30;
    const footerAreaH = 58;

    ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
    const nameLines = wrapText(ctx, input.name, width - 56).slice(0, 2);
    const biodataH = nameLines.length * 50 + 44;
    const contentH = qrBoxSize + gapQrText + biodataH;
    const qrBoxY = bannerH + Math.round((height - footerAreaH - bannerH - contentH) / 2);
    const qrX = (width - qrSize) / 2;
    const qrY = qrBoxY + framePad;

    ctx.strokeStyle = '#d1d5db';
    ctx.lineWidth = 3;
    ctx.strokeRect(qrX - framePad, qrBoxY, qrBoxSize, qrBoxSize);

    const qrCanvas = document.createElement('canvas');
    await drawQrCodeToCanvas(qrCanvas, input.qrToken, {
      size: qrSize,
      logoUrl: input.schoolLogoUrl,
      darkColor: '#111827',
      lightColor: '#ffffff',
    });
    ctx.drawImage(qrCanvas, qrX, qrY);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
    let y = qrBoxY + qrBoxSize + gapQrText;
    for (const line of nameLines) {
      ctx.fillText(line, width / 2, y);
      y += 50;
    }

    ctx.fillStyle = '#6b7280';
    ctx.font = '33px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(input.metaLabel, width / 2, y + 10);

    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#9ca3af';
    ctx.font = '26px system-ui, -apple-system, sans-serif';
    ctx.fillText('Pindai kartu ini di perangkat PresensiQR', width / 2, height - 28, width - 36);
  }

  const blob = await canvasToBlobWithKtpDpi(canvas, format);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${input.filename}-${side}.${format === 'png' ? 'png' : 'jpg'}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
