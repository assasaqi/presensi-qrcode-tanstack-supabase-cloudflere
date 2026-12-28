import { activeAcademicYearRow, generateUniqueQrToken, requireUser, type Ctx } from '../context';
import { selectAll } from '../db';
import { readXlsxRows } from '../export/xlsx';
import { failure, readBody } from '../validate';
import { flashError, flashSuccess, flashWarning } from './respond';

interface RawRow {
  row: number;
  cells: unknown[];
}

/** Parser CSV sederhana (mendukung tanda kutip, kutip ganda, dan baris CRLF). */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** POST /import-excel/:type — impor data guru/siswa dari XLSX atau CSV. */
export async function importExcelAction(ctx: Ctx, type: 'teachers' | 'students'): Promise<Response> {
  await requireUser(ctx, ['admin']);
  const { files } = await readBody(ctx);
  const file = files['file'];
  if (!file) failure({ file: 'Pilih berkas Excel atau CSV yang akan diimpor.' });
  if (file.size > 5 * 1024 * 1024) failure({ file: 'Ukuran berkas impor maksimal 5 MB.' });

  const extension = (file.name.includes('.') ? file.name.split('.').pop() ?? '' : '').toLowerCase();
  if (!['xlsx', 'csv', 'txt'].includes(extension)) {
    failure({ file: 'Berkas impor harus berformat .xlsx atau .csv.' });
  }

  const buffer = await file.arrayBuffer();
  let rawRows: RawRow[] = [];

  if (extension === 'xlsx') {
    try {
      rawRows = readXlsxRows(buffer);
    } catch {
      return flashError(
        ctx,
        'Berkas Excel tidak dapat dibaca. Pastikan file berformat .xlsx yang valid dan gunakan template terbaru.',
      );
    }
  } else {
    let content = '';
    try {
      content = new TextDecoder('utf-8').decode(buffer);
    } catch {
      return flashError(ctx, 'Gagal membaca berkas CSV yang diunggah.');
    }
    const rows = parseCsv(content);
    rawRows = rows.map((cells, idx) => ({ row: idx + 1, cells })).filter((entry) => entry.row > 1);
    for (const entry of rawRows) {
      if (entry.cells.length > 0) {
        entry.cells[0] = String(entry.cells[0]).replace(/^\uFEFF/, '');
      }
    }
  }

  // Peta nama kelas (tahun ajaran aktif) → id untuk impor siswa.
  const activeYear = await activeAcademicYearRow(ctx.db);
  const classRows = await selectAll<{ id: number; name: string }>(() => {
    let q = ctx.db.from('classes').select('id, name').order('id');
    if (activeYear) q = q.eq('academic_year_id', activeYear.id);
    return q as never;
  });
  const classesByName = new Map<string, number>();
  for (const c of classRows) {
    const key = String(c.name).trim().toLowerCase();
    if (!classesByName.has(key)) classesByName.set(key, Number(c.id));
  }

  let importedCount = 0;
  let skipped = 0;
  const failureReasons: string[] = [];
  const generatedTokens = new Set<string>();
  const nowIso = new Date().toISOString();

  for (const entry of rawRows) {
    const rowIndex = entry.row;
    const cells = entry.cells;
    const col0 = String(cells[0] ?? '').trim();
    const col1 = String(cells[1] ?? '').trim();

    if (col0 === '' && col1 === '') continue; // baris kosong
    if (col1 === '') {
      skipped++;
      failureReasons.push(`Baris ${rowIndex}: Nama lengkap kosong`);
      continue;
    }

    if (type === 'teachers') {
      if (col0 !== '') {
        const { data: dup, error } = await ctx.db.from('teachers').select('id').eq('nip', col0).limit(1);
        if (error) throw new Error(error.message);
        if ((dup ?? []).length > 0) {
          skipped++;
          failureReasons.push(`Baris ${rowIndex}: PegID ${col0} sudah terdaftar`);
          continue;
        }
      }
      const position = String(cells[2] ?? '').trim() || 'Guru';
      const phone = String(cells[3] ?? '').trim() || null;
      const qrToken = await generateUniqueQrToken(ctx, 'teachers', 'TCH', generatedTokens);
      const { error } = await ctx.db.from('teachers').insert({
        nip: col0 === '' ? null : col0,
        name: col1,
        position,
        phone,
        qr_token: qrToken,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (error) {
        if ((error as { code?: string }).code === '23505') {
          skipped++;
          failureReasons.push(`Baris ${rowIndex}: PegID ${col0} sudah terdaftar`);
          continue;
        }
        throw new Error(error.message);
      }
      importedCount++;
    } else {
      const genderRaw = String(cells[2] ?? '').trim().toUpperCase();
      if (genderRaw !== 'L' && genderRaw !== 'P') {
        skipped++;
        failureReasons.push(`Baris ${rowIndex} (${col1}): Gender harus L atau P`);
        continue;
      }
      const rawClassName = String(cells[3] ?? '').trim();
      const classId = classesByName.get(rawClassName.toLowerCase());
      if (!classId) {
        skipped++;
        const label = rawClassName !== '' ? `'${rawClassName}'` : '(kosong)';
        failureReasons.push(`Baris ${rowIndex} (${col1}): Kelas ${label} tidak ditemukan`);
        continue;
      }
      if (col0 !== '') {
        let dupQ = ctx.db.from('students').select('id').eq('nisn', col0);
        if (activeYear) dupQ = dupQ.eq('academic_year_id', activeYear.id);
        const { data: dup, error } = await dupQ.limit(1);
        if (error) throw new Error(error.message);
        if ((dup ?? []).length > 0) {
          skipped++;
          failureReasons.push(`Baris ${rowIndex} (${col1}): NISN ${col0} sudah terdaftar pada tahun ajaran ini`);
          continue;
        }
      }
      const parentPhone = String(cells[4] ?? '').trim() || null;
      const qrToken = await generateUniqueQrToken(ctx, 'students', 'STD', generatedTokens);
      const { error } = await ctx.db.from('students').insert({
        academic_year_id: activeYear ? Number(activeYear.id) : null,
        nisn: col0 === '' ? null : col0,
        name: col1,
        gender: genderRaw,
        class_id: classId,
        parent_phone: parentPhone,
        qr_token: qrToken,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      });
      if (error) {
        if ((error as { code?: string }).code === '23505') {
          skipped++;
          failureReasons.push(`Baris ${rowIndex} (${col1}): NISN ${col0} sudah terdaftar`);
          continue;
        }
        throw new Error(error.message);
      }
      importedCount++;
    }
  }

  const summary = `Import selesai: ${importedCount} data berhasil ditambahkan, ${skipped} dilewati.`;
  if (failureReasons.length > 0) {
    const preview = failureReasons.slice(0, 5).join('; ');
    const more = failureReasons.length > 5 ? ` (+${failureReasons.length - 5} lainnya)` : '';
    const message = `${summary} Alasan: ${preview}${more}.`;
    return importedCount > 0 ? flashWarning(ctx, message) : flashError(ctx, message);
  }
  return flashSuccess(ctx, summary);
}
