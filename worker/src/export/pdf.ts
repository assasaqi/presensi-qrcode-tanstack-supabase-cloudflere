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
    'Jadwal Mengajar',
  ]);
  const wrappable = headers.map((h) => flexNames.has(h));

  doc.setFontSize(fontSize);
  doc.setFont('helvetica', 'bold');
  const headerW = headers.map((h) => doc.getTextWidth(pdfSafe(h)) + 2 * padX + 1.0);
  doc.setFont('helvetica', 'normal');
  const desired = headerW.slice();
  for (const row of rows) {
    for (let i = 0; i < n && i < row.length; i++) {
      const cellLines = pdfSafe(clean(row[i])).split('\n');
      const w = Math.max(
        ...cellLines.map((line) => {
          if (!line.includes('\t')) return doc.getTextWidth(line);
          const [l = '', r = ''] = line.split('\t');
          return doc.getTextWidth(l) + (r ? doc.getTextWidth(r) + 4.0 : 0);
        }),
      );
      if (w > 0) desired[i] = Math.max(desired[i], w + 2 * padX + 0.8);
    }
  }
  const hasRecapCol = headers.some((h) => h === 'Jadwal Mengajar');
  for (let i = 0; i < n; i++) {
    const capFrac = hasRecapCol ? (headers[i] === 'Jadwal Mengajar' ? 0.62 : 0.23) : 0.44;
    desired[i] = Math.max(headerW[i], Math.min(desired[i], contentW * capFrac));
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
    const gridColGap = 1.4;
    const gridRowGap = 0.85;
    const boxPadX = 1.1;
    const boxPadY = 0.6;
    type Grid2Pair = { left: string[]; right: string[]; boxH: number };
    type CellVisual =
      | { kind: 'lines'; lines: string[] }
      | { kind: 'grid2'; rows: Grid2Pair[]; totalH: number; boxW: number };
    const allCells: CellVisual[] = [];
    let maxContentH = lineH;
    for (let i = 0; i < n; i++) {
      const raw = pdfSafe(clean(cells[i]));
      const avail = o.colWidths[i] - 2 * o.padX;
      if (kind === 'body' && o.wrappable[i] && raw.includes('\t')) {
        const boxW = Math.max((avail - gridColGap) / 2, 12);
        const boxAvail = Math.max(boxW - 2 * boxPadX, 8);
        const gridRows: Grid2Pair[] = [];
        let totalH = 0;
        for (const pairLine of raw.split('\n')) {
          const [lRaw = '', rRaw = ''] = pairLine.split('\t');
          const left = lRaw ? splitLines(doc, lRaw, boxAvail) : [];
          const right = rRaw ? splitLines(doc, rRaw, boxAvail) : [];
          const span = Math.max(left.length, right.length, 1);
          const boxH = span * lineH + 2 * boxPadY;
          totalH += boxH;
          gridRows.push({ left, right, boxH });
        }
        if (gridRows.length > 1) totalH += (gridRows.length - 1) * gridRowGap;
        allCells.push({ kind: 'grid2', rows: gridRows, totalH, boxW });
        if (totalH > maxContentH) maxContentH = totalH;
      } else {
        const lines = o.wrappable[i] ? splitLines(doc, raw, avail) : [fitText(doc, raw, avail)];
        allCells.push({ kind: 'lines', lines });
        const contentH = lines.length * lineH;
        if (contentH > maxContentH) maxContentH = contentH;
      }
    }
    const rowH = maxContentH + 2 * o.padY;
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
      const cell = allCells[i];
      if (cell.kind === 'grid2') {
        let boxY = y + (rowH - cell.totalH) / 2;
        const leftBoxX = x + o.padX;
        const rightBoxX = leftBoxX + cell.boxW + gridColGap;
        const drawClassBox = (bx: number, lines: string[], bh: number) => {
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(0.2);
          doc.roundedRect(bx, boxY, cell.boxW, bh, 0.9, 0.9, 'FD');
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(o.fontSize);
          doc.setTextColor(0, 0, 0);
          lines.forEach((line, li) => {
            doc.text(line, bx + boxPadX, boxY + boxPadY + (li + 0.5) * lineH, {
              align: 'left',
              baseline: 'middle',
            });
          });
        };
        for (const pair of cell.rows) {
          if (pair.left.length > 0) drawClassBox(leftBoxX, pair.left, pair.boxH);
          if (pair.right.length > 0) drawClassBox(rightBoxX, pair.right, pair.boxH);
          boxY += pair.boxH + gridRowGap;
        }
      } else {
        const lines = cell.lines;
        const blockH = lines.length * lineH;
        const startCenter = y + (rowH - blockH) / 2 + lineH / 2;
        const tx = align === 'left' ? x + o.padX : align === 'center' ? x + w / 2 : x + w - o.padX;
        lines.forEach((line, li) => {
          doc.text(line, tx, startCenter + li * lineH, { align, baseline: 'middle' });
        });
      }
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
  const compact = opts.compact;
  const dense = matrix || compact;
  const margin = dense ? { t: 11, b: 14, l: 12, r: 12 } : { t: 14, b: 16, l: 15, r: 15 };
  const contentW = pageW - margin.l - margin.r;
  const bottomY = pageH - margin.b;

  let y = margin.t;

  // ---------- Kop sekolah (standar Tata Naskah Dinas) ----------
  const logoSize = dense ? 13 : 15;
  const hasLogo = Boolean(payload.logo);
  if (payload.logo) {
    try {
      doc.addImage(payload.logo.dataUrl, payload.logo.format, margin.l, y, logoSize, logoSize);
    } catch {
      // abaikan gagal gambar logo
    }
  }
  const kopTitleSize = dense ? 11.5 : 13;
  const kopMetaSize = dense ? 7.8 : 8.4;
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
  const titleSize = dense ? 9.5 : 10.5;
  const metaSize = dense ? 7.5 : 8.2;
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
    const fontSize = compact ? 7.0 : 8.2;
    const padX = compact ? 1.5 : 2.0;
    const padY = compact ? 0.9 : 1.45;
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
      padX,
      padY,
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
  const compact = Boolean(payload.compact) || multi;
  const orientation: 'portrait' | 'landscape' = payload.orientation ?? (matrix ? 'landscape' : 'portrait');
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
    drawOneReportPage(doc, payload, pageDef, { compact, orientation });
  });

  const totalPages = doc.getNumberOfPages();
  const footMarginX = matrix || compact ? 12 : 15;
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
  photo?: ExportLogo | null;
}

function cardInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function drawQrVector(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  size: number,
  logo?: ExportLogo | null,
): void {
  let logoMetric: { dataUrl: string; format: 'PNG' | 'JPEG'; w: number; h: number } | null = null;
  if (logo) {
    try {
      const props = doc.getImageProperties(logo.dataUrl);
      if (props.width > 0 && props.height > 0) {
        logoMetric = { dataUrl: logo.dataUrl, format: logo.format, w: props.width, h: props.height };
      }
    } catch {
      logoMetric = null;
    }
  }

  const qr = QRCodeCore.create(text, { errorCorrectionLevel: logoMetric ? 'H' : 'M' });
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

  if (logoMetric) {
    const boxSize = size * 0.24;
    const boxX = x + (size - boxSize) / 2;
    const boxY = y + (size - boxSize) / 2;
    const boxRad = boxSize * 0.16;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(229, 231, 235);
    doc.setLineWidth(0.2);
    doc.roundedRect(boxX, boxY, boxSize, boxSize, boxRad, boxRad, 'FD');

    const avail = boxSize * 0.76;
    const scale = Math.min(avail / logoMetric.w, avail / logoMetric.h);
    const drawW = logoMetric.w * scale;
    const drawH = logoMetric.h * scale;
    doc.addImage(
      logoMetric.dataUrl,
      logoMetric.format,
      x + (size - drawW) / 2,
      y + (size - drawH) / 2,
      drawW,
      drawH,
    );
  }
}

function drawQrCardShell(
  doc: jsPDF,
  schoolName: string,
  subHeader: string,
  x: number,
  y: number,
  footerText: string,
): { W: number; H: number; bannerH: number } {
  const W = 53.98;
  const H = 85.6;
  const bannerH = 12.5;

  setColor(doc, 'setFillColor', COLOR.white);
  doc.rect(x, y, W, H, 'F');

  // Gradasi banner hijau (dari #144519 ke #2e7d32)
  const gradSteps = 24;
  const stepW = W / gradSteps;
  for (let i = 0; i < gradSteps; i++) {
    const t = i / (gradSteps - 1);
    const r = Math.round(20 + (46 - 20) * t);
    const g = Math.round(69 + (125 - 69) * t);
    const b = Math.round(25 + (50 - 25) * t);
    doc.setFillColor(r, g, b);
    doc.rect(x + i * stepW, y, stepW + 0.08, bannerH, 'F');
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  if (subHeader) {
    doc.setFontSize(9.4);
    doc.text(fitText(doc, pdfSafe(schoolName || 'PresensiQR'), W - 5), x + W / 2, y + 4.7, {
      align: 'center',
      baseline: 'middle',
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(220, 252, 231);
    doc.text(pdfSafe(subHeader), x + W / 2, y + 9.2, { align: 'center', baseline: 'middle' });
  } else {
    doc.setFontSize(11.5);
    doc.text(fitText(doc, pdfSafe(schoolName || 'PresensiQR'), W - 5), x + W / 2, y + bannerH / 2, {
      align: 'center',
      baseline: 'middle',
    });
  }

  if (footerText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.7);
    doc.setTextColor(156, 163, 175);
    doc.text(pdfSafe(footerText), x + W / 2, y + H - 2.4, {
      align: 'center',
      baseline: 'bottom',
    });
  }

  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.25);
  doc.rect(x, y, W, H, 'S');
  return { W, H, bannerH };
}

function drawQrCardFront(doc: jsPDF, card: QrCardItem, setting: SchoolSettingRow, x: number, y: number): void {
  const { W, H, bannerH } = drawQrCardShell(doc, setting.name || 'PresensiQR', '', x, y, '');

  // Foto potret rasio 3:4 lebih besar (33 x 44 mm) + biodata terpusat simetris di area putih
  const photoW = 33;
  const photoH = 44;
  const photoX = x + (W - photoW) / 2;
  const gapAfterPhoto = 2.6;

  const infoMaxW = W - 5;
  let nameSize = 11.4;
  if (card.name.trim().length > 28) nameSize = 9.1;
  else if (card.name.trim().length > 21) nameSize = 10.1;
  const nameLH = nameSize * PT * 1.18;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameSize);
  let nameLines = splitLines(doc, card.name, infoMaxW);
  if (nameLines.length > 2) nameLines = nameLines.slice(0, 2);

  const subText = card.sub.trim();
  let subSize = 9.6;
  if (subText !== '') {
    doc.setFont('helvetica', 'bold');
    while (subSize > 6.4) {
      doc.setFontSize(subSize);
      if (doc.getTextWidth(pdfSafe(subText)) <= infoMaxW) break;
      subSize -= 0.4;
    }
  }
  const subLines = subText !== '' ? splitLines(doc, subText, infoMaxW).slice(0, 2) : [];
  const subLH = subSize * PT * 1.22;
  const biodataH = nameLines.length * nameLH + (subLines.length > 0 ? 1 + subLines.length * subLH : 0) + 3.4;
  const contentH = photoH + gapAfterPhoto + biodataH;
  const photoY = y + bannerH + (H - bannerH - contentH) / 2;

  doc.setFillColor(241, 245, 249);
  doc.roundedRect(photoX, photoY, photoW, photoH, 2.5, 2.5, 'F');

  let photoRendered = false;
  if (card.photo) {
    try {
      const props = doc.getImageProperties(card.photo.dataUrl);
      const natW = Math.max(1, props.width || photoW);
      const natH = Math.max(1, props.height || photoH);
      const scale = Math.max(photoW / natW, photoH / natH);
      const drawW = natW * scale;
      const drawH = natH * scale;
      const dx = photoX + (photoW - drawW) / 2;
      const dy = photoY + (photoH - drawH) * 0.2;

      doc.saveGraphicsState();
      doc.roundedRect(photoX, photoY, photoW, photoH, 2.5, 2.5, null);
      doc.clip();
      doc.discardPath();
      doc.addImage(card.photo.dataUrl, card.photo.format, dx, dy, drawW, drawH);
      doc.restoreGraphicsState();
      photoRendered = true;
    } catch {
      photoRendered = false;
    }
  }
  if (!photoRendered) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(27, 94, 32);
    doc.text(pdfSafe(cardInitials(card.name)), x + W / 2, photoY + photoH / 2, {
      align: 'center',
      baseline: 'middle',
    });
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(photoX, photoY, photoW, photoH, 2.5, 2.5, 'S');

  let ty = photoY + photoH + gapAfterPhoto;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameSize);
  doc.setTextColor(17, 24, 39);
  for (const line of nameLines) {
    doc.text(pdfSafe(line), x + W / 2, ty, { align: 'center', baseline: 'top' });
    ty += nameLH;
  }

  if (subLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(subSize);
    doc.setTextColor(55, 65, 81);
    ty += 0.8;
    for (const line of subLines) {
      doc.text(fitText(doc, pdfSafe(line), infoMaxW), x + W / 2, ty, { align: 'center', baseline: 'top' });
      ty += subLH;
    }
  }

  doc.setFont('courier', 'normal');
  doc.setFontSize(8.6);
  doc.setTextColor(107, 114, 128);
  doc.text(fitText(doc, pdfSafe(card.identifier), infoMaxW), x + W / 2, ty + 0.8, {
    align: 'center',
    baseline: 'top',
  });
}

function drawQrCardBack(
  doc: jsPDF,
  card: QrCardItem,
  setting: SchoolSettingRow,
  logo: ExportLogo | null,
  x: number,
  y: number,
): void {
  const { W, H, bannerH } = drawQrCardShell(
    doc,
    setting.name || 'PresensiQR',
    card.badge,
    x,
    y,
    'Pindai kartu ini di perangkat PresensiQR',
  );

  // Frame QR sisi belakang + identitas ringkas terpusat simetris secara vertikal
  const qrSize = 33.3;
  const framePad = 1.4;
  const frameSize = qrSize + framePad * 2;
  const frameX = x + (W - frameSize) / 2;
  const gapAfterQr = 2.6;
  const footerReserve = 5.4;

  const infoMaxW = W - 5.5;
  const nameSize = 10.1;
  const nameLH = nameSize * PT * 1.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameSize);
  let nameLines = splitLines(doc, card.name, infoMaxW);
  if (nameLines.length > 2) nameLines = nameLines.slice(0, 2);

  const biodataH = nameLines.length * nameLH + 4;
  const contentH = frameSize + gapAfterQr + biodataH;
  const frameY = y + bannerH + (H - footerReserve - bannerH - contentH) / 2;

  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.25);
  doc.rect(frameX, frameY, frameSize, frameSize, 'S');

  drawQrVector(doc, card.token, frameX + framePad, frameY + framePad, qrSize, logo);

  let ty = frameY + frameSize + gapAfterQr;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(nameSize);
  doc.setTextColor(17, 24, 39);
  for (const line of nameLines) {
    doc.text(pdfSafe(line), x + W / 2, ty, { align: 'center', baseline: 'top' });
    ty += nameLH;
  }

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.9);
  doc.setTextColor(107, 114, 128);
  doc.text(fitText(doc, pdfSafe(card.identifier), infoMaxW), x + W / 2, ty + 1, {
    align: 'center',
    baseline: 'top',
  });
}

/** PDF kartu QR siswa/guru 2 sisi (Depan & Belakang berdampingan, KTP vertikal 53,98 x 85,6 mm, 3 pasang per halaman A4). */
export function drawQrCardsPdf(setting: SchoolSettingRow, logo: ExportLogo | null, cards: QrCardItem[]): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageW = 210;
  const cols = 2;
  const perPage = 3;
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
    slice.forEach((card, rowIdx) => {
      const y = top + rowIdx * (cardH + rowGap);
      drawQrCardFront(doc, card, setting, left, y);
      drawQrCardBack(doc, card, setting, logo, left + cardW + colGap, y);
    });
  }
  return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
}
