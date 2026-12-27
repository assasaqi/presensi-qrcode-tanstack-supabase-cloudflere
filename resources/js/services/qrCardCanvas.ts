import QRCode from 'qrcode';

export interface QrCardRenderInput {
  schoolName: string;
  title: string;
  name: string;
  subtitle: string;
  metaLabel: string;
  qrToken: string;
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

/**
 * Render kartu QR ukuran standar KTP Indonesia vertikal (53,98 x 85,6 mm @ 300 DPI)
 * ke Canvas dan picu unduhan JPG/PNG langsung di browser.
 */
export async function downloadQrCardImage(input: QrCardRenderInput): Promise<void> {
  const format = input.format === 'png' ? 'png' : 'jpeg';
  const width = 638;
  const height = 1011;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung browser.');

  // Background kartu putih bersih
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Header hijau madrasah (12.5mm -> 148px)
  const bannerH = 148;
  ctx.fillStyle = '#1b5e20';
  ctx.fillRect(0, 0, width, bannerH);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(input.schoolName || 'PresensiQR', width / 2, 56);
  ctx.font = '600 20px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#dcfce7';
  ctx.fillText(input.title, width / 2, 102);

  // Frame QR terpusat
  const qrSize = 370;
  const framePad = 18;
  const qrX = (width - qrSize) / 2;
  const qrY = 204 + framePad;
  ctx.strokeStyle = '#d1d5db';
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - framePad, qrY - framePad, qrSize + framePad * 2, qrSize + framePad * 2);

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, input.qrToken, {
    width: qrSize,
    margin: 1,
    color: { dark: '#111827', light: '#ffffff' },
  });
  ctx.drawImage(qrCanvas, qrX, qrY);

  // Identitas terpusat di bawah QR
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  const nameLines = wrapText(ctx, input.name, width - 72).slice(0, 2);
  let y = qrY + qrSize + framePad + 42;
  for (const line of nameLines) {
    ctx.fillText(line, width / 2, y);
    y += 40;
  }

  ctx.fillStyle = '#374151';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(input.subtitle, width / 2, y + 10);

  ctx.fillStyle = '#6b7280';
  ctx.font = '20px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(input.metaLabel, width / 2, y + 48);

  // Footer
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = '#9ca3af';
  ctx.font = '16px system-ui, -apple-system, sans-serif';
  ctx.fillText('Pindai kartu ini di perangkat PresensiQR', width / 2, height - 30);

  const mime = format === 'png' ? 'image/png' : 'image/jpeg';
  const dataUrl = canvas.toDataURL(mime, 0.95);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${input.filename}.${format === 'png' ? 'png' : 'jpg'}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
