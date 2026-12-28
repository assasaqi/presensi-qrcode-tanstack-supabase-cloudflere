import type { SchoolSettingRow } from '../types';

export interface DocumentPage {
  teacherId?: number;
  title: string;
  periodLabel: string;
  targetLabel: string;
  headers: string[];
  rows: (string | number)[][];
  summaryRow: (string | number)[] | null;
  summaryNote: string | null;
  centerCols?: number[];
  rightCols?: number[];
  isMatrix?: boolean;
  legend?: string | null;
  offDayCols?: number[];
  homeroomSignatory?: { className: string; name: string; nip: string } | null;
}

export interface ExportLogo {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
}

export interface ExportPayload {
  setting: SchoolSettingRow;
  logo?: ExportLogo | null;
  format: 'pdf' | 'xlsx';
  baseFilename: string;
  title: string;
  periodLabel: string;
  targetLabel: string;
  headers: string[];
  rows: (string | number)[][];
  summaryRow?: (string | number)[] | null;
  summaryNote?: string | null;
  centerCols?: number[];
  rightCols?: number[];
  homeroomSignatory?: { className: string; name: string; nip: string } | null;
  matrix?: boolean;
  compact?: boolean;
  orientation?: 'portrait' | 'landscape';
  legend?: string | null;
  offDayCols?: number[];
  documentPages?: DocumentPage[] | null;
  printedAt: string;
  signedDate: string;
  principalTitle: string;
}
