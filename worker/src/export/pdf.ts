import { jsPDF } from 'jspdf';
// Impor langsung inti pembuat QR (tanpa renderer Node/canvas) agar aman di Workers.
import QRCodeCore from 'qrcode/lib/core/qrcode.js';
import type { SchoolSettingRow } from '../types';
import type { DocumentPage, ExportLogo, ExportPayload } from './types';

const PT = 0.352778; // mm per point
type RGB = [number, number, number];

const COLOR = {
  kopGreen: [27, 94, 32] as RGB,
  text: [17, 24, 39] as RGB,
  gray: [75, 85, 99] as RGB,
  border: [148, 163, 184] as RGB,
  headFill: [241, 245, 249] as RGB,
  evenFill: [249, 250, 251] as RGB,
  white: [255, 255, 255] as RGB,
  offHeadFill: [252, 232, 230] as RGB,
  offHeadText: [197, 34, 31] as RGB,
};

const CODE_COLORS: Record<string, { text: RGB; bg: RGB }> = {
  H: { text: [19, 115, 51], bg: [230, 244, 234] },
  T: { text: [176, 96, 0], bg: [254, 247, 224] },
  S: { text: [11, 87, 208], bg: [232, 240, 254] },
  I: { text: [11, 87, 208], bg: [232, 240, 254] },
  D: { text: [11, 87, 208], bg: [232, 240, 254] },
  A: { text: [197, 34, 31], bg: [252, 232, 230] },
  L: { text: [116, 119, 117], bg: [241, 243, 244] },
};

function clean(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** Ganti karakter di luar Latin-1 yang tidak didukung font standar WinAnsi PDF. */
function pdfSafe(value: string): string {
  return value
    .replace(/\u2014/g, ' - ')
    .replace(/\u2013/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function setColor(doc: jsPDF, method: 'setTextColor' | 'setFillColor' | 'setDrawColor', rgb: RGB): void {
  if (method === 'setTextColor') doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  else if (method === 'setFillColor') doc.setFillColor(rgb[0], rgb[1], rgb[2]);
  else doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
}

/** Potong teks agar muat pada lebar tertentu (font aktif harus sudah diset). */
function fitText(doc: jsPDF, text: string, maxWidth: number): string {
  if (!text) return '';
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && doc.getTextWidth(`${cut}...`) > maxWidth) cut = cut.slice(0, -1);
  return `${cut}...`;
}

function splitLines(doc: jsPDF, text: string, maxWidth: number): string[] {
  if (!text) return [''];
  const lines = doc.splitTextToSize(pdfSafe(text), Math.max(maxWidth, 2)) as string[];
  return lines.length ? lines : [''];
}

function computeColWidths(
  doc: jsPDF,
  headers: string[],
  rows: (string | number)[][],
  contentW: number,
  fontSize: number,
): { widths: number[]; wrappable: boolean[] } {
  const padX = 2.0;
  const n = headers.length;
  const flexNames = new Set([
    'Nama',
    'Nama Guru',
    'Nama Siswa',
    'Catatan',
    'Jabatan',
    'Kelas',
    'Mapel',
    'Keterangan',
  ]);
  const wrappable = headers.map((h) => flexNames.has(h));

  doc.setFontSize(fontSize);
  doc.setFont('helvetica', 'bold');
  const headerW = headers.map((h) => doc.getTextWidth(pdfSafe(h)) + 2 * padX + 1.0);
  doc.setFont('helvetica', 'normal');
  const desired = headerW.slice();
  for (const row of rows) {
    for (let i = 0; i < n && i < row.length; i++) {
      const w = doc.getTextWidth(pdfSafe(clean(row[i])));
      if (w > 0) desired[i] = Math.max(desired[i], w + 2 * padX + 0.8);
    }
  }
  for (let i = 0; i < n; i++) {
    desired[i] = Math.max(headerW[i], Math.min(desired[i], contentW * 0.44));
  }

  const minW = headers.map((_, i) => Math.max(headerW[i], wrappable[i] ? headerW[i] : desired[i]));
  let total = desired.reduce((a, b) => a + b, 0);

  if (total < contentW) {
    const flexIdx = wrappable.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
    const targets = flexIdx.length ? flexIdx : desired.map((_, i) => i);
    const extra = contentW - total;
    const targetSum = targets.reduce((a, i) => a + desired[i], 0) || 1;
    for (const i of targets) desired[i] += (extra * desired[i]) / targetSum;
    total = contentW;
  } else if (total > contentW) {
    let excess = total - contentW;
    const cap = desired.map((w, i) => Math.max(0, w - minW[i]));
    const totalCap = cap.reduce((a, b) => a + b, 0);
    if (totalCap >= excess) {
      for (let i = 0; i < n; i++) desired[i] -= (excess * cap[i]) / totalCap;
    } else {
      for (let i = 0; i < n; i++) desired[i] = minW[i];
      excess -= totalCap;
      const cap2 = desired.map((w, i) => Math.max(0, w - headerW[i]));
      const sum2 = cap2.reduce((a, b) => a + b, 0);
      if (sum2 > 0) {
        for (let i = 0; i < n; i++) desired[i] -= Math.min(cap2[i], (excess * cap2[i]) / sum2);
      }
    }
  }

  // Normalisasi agar total persis sama dengan lebar konten.
  const sum = desired.reduce((a, b) => a + b, 0);
  const scale = sum > 0 ? contentW / sum : 1;
  const widths = desired.map((w) => Math.round(w * scale * 100) / 100);
  const diff = Math.round((contentW - widths.reduce((a, b) => a + b, 0)) * 100) / 100;
  widths[widths.length - 1] = Math.round((widths[widths.length - 1] + diff) * 100) / 100;
  return { widths, wrappable };
}

interface TableOptions {
  headers: string[];
  rows: (string | number)[][];
  summaryRow: (string | number)[] | null;
  colWidths: number[];
  wrappable: boolean[];
  centerSet: Set<number>;
  rightSet: Set<number>;
  matrix: boolean;
  leadCount: number;
  offDaySet: Set<number>;
  fontSize: number;
  padX: number;
  padY: number;
  left: number;
  contentW: number;
  topY: number;
  bottomY: number;
  orientation: 'portrait' | 'landscape';
  marginTop: number;
  marginLeft: number;
  contTitle: string;
  contSubtitle: string;
  logo: ExportLogo | null | undefined;
}

function renderTable(doc: jsPDF, o: TableOptions): number {
  const lineH = o.fontSize * PT * 1.3;
  let y = o.topY;
  const xs: number[] = [];
  {
    let acc = o.left;
    for (const w of o.colWidths) {
      xs.push(acc);
      acc += w;
    }
  }

  const drawRow = (cells: (string | number)[], kind: 'head' | 'body' | 'foot', rowIndex: number): void => {
    const bold = kind !== 'body';
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(o.fontSize);
    const n = o.headers.length;
    const allLines: string[][] = [];
    let maxLines = 1;
    for (let i = 0; i < n; i++) {
      const raw = pdfSafe(clean(cells[i]));
      const avail = o.colWidths[i] - 2 * o.padX;
      let lines: string[];
      if (o.wrappable[i]) lines = splitLines(doc, raw, avail);
      else lines = [fitText(doc, raw, avail)];
      allLines.push(lines);
      if (lines.length > maxLines) maxLines = lines.length;
    }
    const rowH = maxLines * lineH + 2 * o.padY;
    if (y + rowH > o.bottomY) {
      // Halaman lanjutan
      doc.addPage('a4', o.orientation);
      y = o.marginTop;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      setColor(doc, 'setTextColor', COLOR.kopGreen);
      doc.text(pdfSafe(o.contTitle), o.marginLeft, y, { baseline: 'top' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      setColor(doc, 'setTextColor', COLOR.gray);
      doc.text(pdfSafe(o.contSubtitle), o.marginLeft, y + 4.2, { baseline: 'top' });
      setColor(doc, 'setDrawColor', COLOR.border);
      doc.setLineWidth(0.2);
      doc.line(o.marginLeft, y + 7.2, o.marginLeft + o.contentW, y + 7.2);
      y += 8.6;
      drawRow(o.headers, 'head', 0);
    }

    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const w = o.colWidths[i];
      let fill: RGB | null = null;
      let textColor: RGB = COLOR.text;
      if (kind === 'head') {
        if (o.matrix && o.offDaySet.has(i)) {
          fill = COLOR.offHeadFill;
          textColor = COLOR.offHeadText;
        } else {
          fill = COLOR.headFill;
        }
      } else if (kind === 'foot') {
        fill = COLOR.headFill;
      } else if (o.matrix) {
        if (rowIndex % 2 === 1) fill = COLOR.evenFill;
        const code = clean(cells[i]);
        const codeColor = CODE_COLORS[code];
        if (codeColor && i >= o.leadCount) {
          fill = codeColor.bg;
          textColor = codeColor.text;
        }
      } else if (rowIndex % 2 === 1) {
        fill = COLOR.evenFill;
      }

      if (fill) {
        setColor(doc, 'setFillColor', fill);
        doc.rect(x, y, w, rowH, 'F');
      }
      setColor(doc, 'setDrawColor', COLOR.border);
      doc.setLineWidth(0.2);
      doc.rect(x, y, w, rowH, 'S');

      let align: 'left' | 'center' | 'right' = 'left';
      let cellBold = bold;
      if (o.matrix) {
        if (i < o.leadCount) align = i === 0 ? 'center' : 'left';
        else if (i === n - 1) align = 'right';
        else align = 'center';
        if (kind === 'body' && i >= o.leadCount) cellBold = true;
      } else if (o.centerSet.has(i)) {
        align = 'center';
      } else if (o.rightSet.has(i)) {
        align = 'right';
      }

      doc.setFont('helvetica', cellBold ? 'bold' : 'normal');
      doc.setFontSize(o.fontSize);
      setColor(doc, 'setTextColor', textColor);
      const lines = allLines[i];
      const blockH = lines.length * lineH;
      const startCenter = y + (rowH - blockH) / 2 + lineH / 2;
      const tx = align === 'left' ? x + o.padX : align === 'center' ? x + w / 2 : x + w - o.padX;
      lines.forEach((line, li) => {
        doc.text(line, tx, startCenter + li * lineH, { align, baseline: 'middle' });
      });
    }
    y += rowH;
  };

  drawRow(o.headers, 'head', 0);
  o.rows.forEach((row, idx) => drawRow(row, 'body', idx));
  if (o.rows.length === 0) {
    // Baris kosong "Tidak ada data pada periode yang dipilih."
    const emptyCells = o.headers.map((_, i) => (i === 0 ? 'Tidak ada data pada periode yang dipilih.' : ''));
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(o.fontSize);
    const rowH = lineH + 2 * o.padY;
    if (y + rowH > o.bottomY) {
      doc.addPage('a4', o.orientation);
      y = o.marginTop;
      drawRow(o.headers, 'head', 0);
    }
    setColor(doc, 'setDrawColor', COLOR.border);
    doc.setLineWidth(0.2);
    doc.rect(o.left, y, o.colWidths.reduce((a, b) => a + b, 0), rowH, 'S');
    setColor(doc, 'setTextColor', COLOR.text);
    doc.text(emptyCells[0], o.left + o.contentW / 2, y + rowH / 2, { align: 'center', baseline: 'middle' });
    y += rowH;
  }
  if (o.summaryRow) drawRow(o.summaryRow, 'foot', 0);
  return y;
}

interface PageDrawOpts {
  compact: boolean;
  orientation: 'portrait' | 'landscape';
}

function drawOneReportPage(doc: jsPDF, payload: ExportPayload, page: DocumentPage, opts: PageDrawOpts): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const matrix = Boolean(page.isMatrix);
  const margin = matrix ? { t: 12, b: 15, l: 12, r: 12 } : { t: 14, b: 16, l: 15, r: 15 };
  const contentW = pageW - margin.l - margin.r;
  const bottomY = pageH - margin.b;
  const compact = opts.compact;

  let y = margin.t;

  // ---------- Kop sekolah (standar Tata Naskah Dinas) ----------
  const logoSize = matrix ? 13 : 15;
  const hasLogo = Boolean(payload.logo);
  if (payload.logo) {
    try {
      doc.addImage(payload.logo.dataUrl, payload.logo.format, margin.l, y, logoSize, logoSize);
    } catch {
      // abaikan gagal gambar logo
    }
  }
  const kopTitleSize = matrix ? 11.5 : 13;
  const kopMetaSize = matrix ? 7.8 : 8.4;
  const sidePad = hasLogo ? logoSize + 4 : 0;
  const kopTextMaxW = contentW - sidePad * 2;
  const kopCenterX = pageW / 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(kopTitleSize);
  setColor(doc, 'setTextColor', COLOR.kopGreen);
  const nameLines = splitLines(doc, payload.setting.name.toUpperCase(), Math.max(kopTextMaxW, 80));
  let ty = y + 0.5;
  for (const line of nameLines) {
    doc.text(line, kopCenterX, ty, { align: 'center', baseline: 'top' });
    ty += kopTitleSize * PT * 1.25;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(kopMetaSize);
  setColor(doc, 'setTextColor', COLOR.gray);
  const addressLine = `${payload.setting.address || `NPSN: ${payload.setting.npsn}`}${
    payload.setting.address && payload.setting.npsn ? ` · NPSN: ${payload.setting.npsn}` : ''
  }`;
  const addrLines = splitLines(doc, addressLine, Math.max(kopTextMaxW, 80));
  ty += 0.8;
  for (const line of addrLines) {
    doc.text(line, kopCenterX, ty, { align: 'center', baseline: 'top' });
    ty += kopMetaSize * PT * 1.35;
  }
  const kopBottom = Math.max(ty, hasLogo ? y + logoSize : 0);
  y = kopBottom + 2.2;
  setColor(doc, 'setDrawColor', COLOR.kopGreen);
  doc.setLineWidth(0.75);
  doc.line(margin.l, y, pageW - margin.r, y);
  doc.setLineWidth(0.22);
  doc.line(margin.l, y + 1.0, pageW - margin.r, y + 1.0);
  y += 4.2;

  // ---------- Meta laporan ----------
  const titleSize = matrix ? 9.5 : 10.5;
  const metaSize = matrix ? 7.5 : 8.2;
  setColor(doc, 'setTextColor', COLOR.text);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleSize);
  const titleLines = splitLines(doc, page.title.toUpperCase(), contentW);
  for (const line of titleLines) {
    doc.text(line, kopCenterX, y, { align: 'center', baseline: 'top' });
    y += titleSize * PT * 1.3;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(metaSize);
  setColor(doc, 'setTextColor', COLOR.gray);
  const metaLine = `${page.periodLabel}  ·  Sasaran: ${page.targetLabel}`;
  const metaLines = splitLines(doc, metaLine, contentW);
  for (const line of metaLines) {
    doc.text(line, kopCenterX, y, { align: 'center', baseline: 'top' });
    y += metaSize * PT * 1.35;
  }
  y += 2.6;

  // ---------- Tabel ----------
  const headers = page.headers.map((h) => clean(h));
  const rows = page.rows;
  let tableBottom: number;
  if (matrix) {
    const dayIdx: number[] = [];
    headers.forEach((h, i) => {
      if (/^\d+$/.test(h)) dayIdx.push(i);
    });
    const leadCount = dayIdx.length ? dayIdx[0] : Math.min(3, headers.length);
    const summaryStart = dayIdx.length ? dayIdx[dayIdx.length - 1] + 1 : headers.length;
    const leadWidths = leadCount >= 3 ? [6.2, 32, 18.5] : [6.2, 34];
    const summaryCount = headers.length - summaryStart;
    const summaryWidths: number[] = [];
    for (let i = 0; i < summaryCount; i++) summaryWidths.push(i === summaryCount - 1 ? 9.5 : 5.8);
    const leadSum = leadWidths.reduce((a, b) => a + b, 0);
    const summarySum = summaryWidths.reduce((a, b) => a + b, 0);
    const dayCount = Math.max(1, summaryStart - leadCount);
    const dayW = (contentW - leadSum - summarySum) / dayCount;
    const colWidths = [...leadWidths.slice(0, leadCount), ...new Array(dayCount).fill(dayW), ...summaryWidths];
    const wrappable = colWidths.map((_, i) => i > 0 && i < leadCount);
    const centerSet = new Set<number>();
    const rightSet = new Set<number>();
    const offDaySet = new Set<number>(page.offDayCols ?? []);
    tableBottom = renderTable(doc, {
      headers,
      rows,
      summaryRow: page.summaryRow ?? null,
      colWidths,
      wrappable,
      centerSet,
      rightSet,
      matrix: true,
      leadCount,
      offDaySet,
      fontSize: 6.0,
      padX: 0.7,
      padY: 1.05,
      left: margin.l,
      contentW,
      topY: y,
      bottomY,
      orientation: opts.orientation,
      marginTop: margin.t,
      marginLeft: margin.l,
      contTitle: payload.setting.name,
      contSubtitle: `${page.title} - ${page.periodLabel} - ${page.targetLabel} (Lanjutan)`,
      logo: payload.logo,
    });
  } else {
    const fontSize = compact ? 7.8 : 8.2;
    const { widths, wrappable } = computeColWidths(doc, headers, rows, contentW, fontSize);
    tableBottom = renderTable(doc, {
      headers,
      rows,
      summaryRow: page.summaryRow ?? null,
      colWidths: widths,
      wrappable,
      centerSet: new Set(page.centerCols ?? []),
      rightSet: new Set(page.rightCols ?? []),
      matrix: false,
      leadCount: 0,
      offDaySet: new Set<number>(),
      fontSize,
      padX: 2.0,
      padY: 1.45,
      left: margin.l,
      contentW,
      topY: y,
      bottomY,
      orientation: opts.orientation,
      marginTop: margin.t,
      marginLeft: margin.l,
      contTitle: payload.setting.name,
      contSubtitle: `${page.title} - ${page.periodLabel} - ${page.targetLabel} (Lanjutan)`,
      logo: payload.logo,
    });
  }
  y = tableBottom;

  // ---------- Catatan ringkasan ----------
  if (page.summaryNote) {
    const noteSize = 7.6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(noteSize);
    const lines = splitLines(doc, page.summaryNote, contentW - 4);
    const lineH = noteSize * PT * 1.4;
    const boxH = lines.length * lineH + 3.2;
    if (y + 2.4 + boxH > bottomY) {
      doc.addPage('a4', opts.orientation);
      y = margin.t;
    } else {
      y += 2.4;
    }
    setColor(doc, 'setFillColor', COLOR.headFill);
    doc.rect(margin.l, y, contentW, boxH, 'F');
    setColor(doc, 'setDrawColor', COLOR.border);
    doc.setLineWidth(0.2);
    doc.rect(margin.l, y, contentW, boxH, 'S');
    setColor(doc, 'setTextColor', COLOR.text);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(noteSize);
    lines.forEach((line, i) => {
      doc.text(line, margin.l + 2.0, y + 1.6 + lineH * (i + 0.5), { baseline: 'middle' });
    });
    y += boxH;
  }

  // ---------- Legenda ----------
  if (page.legend) {
    const legendSize = 7.0;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(legendSize);
    const lines = splitLines(doc, page.legend, contentW);
    const lineH = legendSize * PT * 1.4;
    if (y + 2.0 + lines.length * lineH > bottomY) {
      doc.addPage('a4', opts.orientation);
      y = margin.t;
    } else {
      y += 2.0;
    }
    setColor(doc, 'setTextColor', COLOR.gray);
    lines.forEach((line, i) => {
      doc.text(line, margin.l, y + lineH * (i + 0.5), { baseline: 'middle' });
    });
    y += lines.length * lineH;
  }

  // ---------- Tanda tangan (rata kiri dalam kolom kanan 64 mm) ----------
  const sigSize = 8.2;
  const sigLineH = sigSize * PT * 1.45;
  const sigGap = 15;
  const sigBlockH = sigLineH * 2 + sigGap + sigLineH * 2;
  if (y + 8 + sigBlockH > bottomY) {
    doc.addPage('a4', opts.orientation);
    y = margin.t + 2;
  } else {
    y += 7;
  }

  const drawSignBlock = (x: number, lines: { text: string; bold?: boolean }[], withGapAfter: number): void => {
    let sy = y;
    lines.forEach((line, i) => {
      doc.setFont('helvetica', line.bold ? 'bold' : 'normal');
      doc.setFontSize(sigSize);
      setColor(doc, 'setTextColor', COLOR.text);
      doc.text(pdfSafe(line.text), x, sy, { baseline: 'top' });
      sy += i === withGapAfter ? sigGap : sigLineH;
    });
  };

  if (page.homeroomSignatory) {
    const hs = page.homeroomSignatory;
    const leftLines: { text: string; bold?: boolean }[] = [
      { text: ' ' },
      { text: `Wali Kelas ${hs.className},` },
      { text: ' ' },
      { text: hs.name, bold: true },
    ];
    if (hs.nip) leftLines.push({ text: `PegID. ${hs.nip}` });
    drawSignBlock(margin.l, leftLines, 2);
  }

  const boxW = 64;
  const boxLeft = pageW - margin.r - boxW;
  const rightLines: { text: string; bold?: boolean }[] = [
    { text: payload.signedDate },
    { text: `Mengetahui, ${payload.principalTitle}` },
    { text: ' ' },
    { text: payload.setting.principal_name ?? '', bold: true },
  ];
  if (payload.setting.principal_nip) rightLines.push({ text: `PegID. ${payload.setting.principal_nip}` });
  drawSignBlock(boxLeft, rightLines, 2);
}

/** PDF laporan kehadiran (A4 portrait/landscape, mendukung multi-halaman dan footer halaman). */
export function drawAttendanceReportPdf(payload: ExportPayload): Uint8Array {
  const multi = Boolean(payload.documentPages && payload.documentPages.length > 0);
  const matrix = Boolean(payload.matrix) && !multi;
  const orientation: 'portrait' | 'landscape' = matrix ? 'landscape' : 'portrait';
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation });
  const pages: DocumentPage[] = multi
    ? (payload.documentPages as DocumentPage[])
    : [
        {
          title: payload.title,
          periodLabel: payload.periodLabel,
          targetLabel: payload.targetLabel,
          headers: payload.headers,
          rows: payload.rows,
          summaryRow: payload.summaryRow ?? null,
          summaryNote: payload.summaryNote ?? null,
          centerCols: payload.centerCols,
          rightCols: payload.rightCols,
          isMatrix: payload.matrix,
          legend: payload.legend ?? null,
          offDayCols: payload.offDayCols,
          homeroomSignatory: payload.homeroomSignatory ?? null,
        },
      ];

  pages.forEach((pageDef, idx) => {
    if (idx > 0) doc.addPage('a4', orientation);
    drawOneReportPage(doc, payload, pageDef, { compact: multi, orientation });
  });

  const totalPages = doc.getNumberOfPages();
  const footMarginX = matrix ? 12 : 15;
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    setColor(doc, 'setDrawColor', COLOR.border);
    doc.setLineWidth(0.2);
    doc.line(footMarginX, ph - 11.5, pw - footMarginX, ph - 11.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    setColor(doc, 'setTextColor', COLOR.gray);
    doc.text(pdfSafe(`Dicetak oleh PresensiQR · ${payload.printedAt}`), footMarginX, ph - 7.5, { baseline: 'bottom' });
    doc.text(`Halaman ${p} dari ${totalPages}`, pw - footMarginX, ph - 7.5, {
      align: 'right',
      baseline: 'bottom',
    });
  }

  return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
}

// =====================================================================
// Kartu QR (CR80) — 2 kolom x 5 baris per halaman A4
// =====================================================================

export interface QrCardItem {
  name: string;
  identifier: string;
  sub: string;
  token: string;
  badge: string;
}

function drawQrVector(doc: jsPDF, text: string, x: number, y: number, size: number): void {
  const qr = QRCodeCore.create(text, { errorCorrectionLevel: 'M' });
  const modules = qr.modules;
  const n = modules.size;
  const quiet = 4;
  const cell = size / (n + quiet * 2);
  setColor(doc, 'setFillColor', COLOR.white);
  doc.rect(x, y, size, size, 'F');
  setColor(doc, 'setFillColor', [0, 0, 0]);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const dark = typeof modules.get === 'function' ? modules.get(r, c) : modules.data[r * n + c];
      if (dark) {
        doc.rect(x + (c + quiet) * cell, y + (r + quiet) * cell, cell * 1.03, cell * 1.03, 'F');
      }
    }
  }
}

function drawQrCard(doc: jsPDF, card: QrCardItem, setting: SchoolSettingRow, x: number, y: number): void {
  // Ukuran statis standar KTP Indonesia vertikal (53,98 x 85,6 mm portrait)
  const W = 53.98;
  const H = 85.6;
  const bannerH = 12.5;

  // Latar kartu putih bersih
  setColor(doc, 'setFillColor', COLOR.white);
  doc.rect(x, y, W, H, 'F');

  // Header hijau madrasah (#1b5e20)
  doc.setFillColor(27, 94, 32);
  doc.rect(x, y, W, bannerH, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  const schoolLine = fitText(doc, pdfSafe(setting.name || 'PresensiQR'), W - 5);
  doc.text(schoolLine, x + W / 2, y + 4.9, { align: 'center', baseline: 'middle' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5);
  doc.setTextColor(220, 252, 231);
  doc.text(pdfSafe(card.badge), x + W / 2, y + 8.8, { align: 'center', baseline: 'middle' });

  // Frame QR di tengah kartu
  const qrSize = 31.4;
  const framePad = 1.5;
  const frameSize = qrSize + framePad * 2;
  const frameX = x + (W - frameSize) / 2;
  const frameY = y + bannerH + 3.2;
  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.25);
  doc.rect(frameX, frameY, frameSize, frameSize, 'S');

  drawQrVector(doc, card.token, frameX + framePad, frameY + framePad, qrSize);

  // Identitas terpusat di bawah QR
  const infoMaxW = W - 6;
  const nameSize = 7.6;
  const nameLH = nameSize * PT * 1.24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameSize);
  let nameLines = splitLines(doc, card.name, infoMaxW);
  if (nameLines.length > 2) nameLines = nameLines.slice(0, 2);

  let ty = frameY + frameSize + 4.4;
  doc.setTextColor(17, 24, 39);
  for (const line of nameLines) {
    doc.text(pdfSafe(line), x + W / 2, ty, { align: 'center', baseline: 'top' });
    ty += nameLH;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.5);
  doc.setTextColor(55, 65, 81);
  doc.text(fitText(doc, pdfSafe(card.sub), infoMaxW), x + W / 2, ty + 1, { align: 'center', baseline: 'top' });

  doc.setFont('courier', 'normal');
  doc.setFontSize(5);
  doc.setTextColor(107, 114, 128);
  doc.text(fitText(doc, pdfSafe(card.identifier), infoMaxW), x + W / 2, ty + 4.4, {
    align: 'center',
    baseline: 'top',
  });

  // Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.2);
  doc.setTextColor(156, 163, 175);
  doc.text('Pindai kartu ini di perangkat PresensiQR', x + W / 2, y + H - 2.6, {
    align: 'center',
    baseline: 'bottom',
  });

  // Garis tepi kartu luar
  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.25);
  doc.rect(x, y, W, H, 'S');
}

/** PDF kartu QR siswa/guru ukuran KTP Indonesia vertikal (53,98 x 85,6 mm, 9 kartu per halaman A4). */
export function drawQrCardsPdf(setting: SchoolSettingRow, _logo: ExportLogo | null, cards: QrCardItem[]): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageW = 210;
  const cols = 3;
  const perPage = 9;
  const cardW = 53.98;
  const cardH = 85.6;
  const colGap = 9;
  const rowGap = 7.5;
  const totalGridW = cols * cardW + (cols - 1) * colGap;
  const left = (pageW - totalGridW) / 2;
  const top = 12.6;

  if (cards.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Tidak ada data kartu QR.', left, top + 5);
    return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
  }

  const pages = Math.ceil(cards.length / perPage);
  for (let p = 0; p < pages; p++) {
    if (p > 0) doc.addPage('a4', 'portrait');
    const slice = cards.slice(p * perPage, p * perPage + perPage);
    slice.forEach((card, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = left + col * (cardW + colGap);
      const y = top + row * (cardH + rowGap);
      drawQrCard(doc, card, setting, x, y);
    });
  }
  return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
}
