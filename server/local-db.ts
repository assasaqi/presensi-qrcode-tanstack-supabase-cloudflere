/**
 * Adapter lokal pengganti Supabase PostgREST + Storage.
 * Mengimplementasikan subset query builder Supabase yang dipakai `worker/src`
 * di atas PostgreSQL Laragon (paket `pg`) dan penyimpanan logo di filesystem.
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { Pool, types } from 'pg';

// Samakan bentuk data dengan PostgREST (yang dipakai frontend/worker).
types.setTypeParser(20, (v) => Number(v)); // int8 → number
types.setTypeParser(1700, (v) => Number(v)); // numeric → number
types.setTypeParser(1082, (v) => v); // date → 'YYYY-MM-DD'
types.setTypeParser(1114, (v) => new Date(`${v.replace(' ', 'T')}Z`).toISOString()); // timestamp
types.setTypeParser(1184, (v) => {
  // Postgres: '2026-12-18 02:30:00.123456+00' → normalisasi offset '+00' menjadi '+00:00'
  const iso = v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  return new Date(iso).toISOString();
}); // timestamptz

export interface LocalDbConfig {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  storageDir?: string;
}

export interface QueryError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

export interface QueryResult<T = unknown> {
  data: T | null;
  error: QueryError | null;
}

type FilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is' | 'not_is';
type Action = 'select' | 'insert' | 'update' | 'delete' | 'upsert';
type Mode = 'many' | 'single' | 'maybeSingle';

interface Filter {
  col: string;
  op: FilterOp;
  value: unknown;
}

interface OrderSpec {
  col: string;
  ascending: boolean;
  nullsFirst?: boolean;
}

interface EmbedSpec {
  relation: string;
  fk: string | null;
  columns: string[];
}

interface ParsedSelect {
  all: boolean;
  columns: string[];
  embeds: EmbedSpec[];
}

function ident(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Identifier SQL tidak valid: ${name}`);
  }
  return `"${name}"`;
}

function splitTopLevel(input: string, delimiter = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of input) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === delimiter && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '') parts.push(current.trim());
  return parts;
}

function parseSelect(columns: string): ParsedSelect {
  const parsed: ParsedSelect = { all: false, columns: [], embeds: [] };
  for (const item of splitTopLevel(columns)) {
    if (item === '*') {
      parsed.all = true;
      continue;
    }
    const embedWithFk = item.match(/^([a-zA-Z_][a-zA-Z0-9_]*)!([a-zA-Z_][a-zA-Z0-9_]*)\(([^)]*)\)$/);
    const embedPlain = embedWithFk ? null : item.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\(([^)]*)\)$/);
    if (embedWithFk || embedPlain) {
      const relation = (embedWithFk ? embedWithFk[1] : embedPlain![1]).trim();
      const fk = embedWithFk ? embedWithFk[2].trim() : null;
      const inner = (embedWithFk ? embedWithFk[3] : embedPlain![2]).trim();
      const innerCols = inner === '*' ? ['*'] : splitTopLevel(inner);
      parsed.embeds.push({ relation, fk, columns: innerCols });
      continue;
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(item)) parsed.columns.push(item);
  }
  return parsed;
}

function singularize(name: string): string {
  if (name.endsWith('sses')) return name.slice(0, -2); // classes → class
  if (name.endsWith('ies')) return `${name.slice(0, -3)}y`;
  if (name.endsWith('s')) return name.slice(0, -1); // users → user, teachers → teacher
  return name;
}

function mapPgError(err: unknown): QueryError {
  const e = err as { message?: string; code?: string; detail?: string | null; hint?: string | null };
  return {
    message: e?.message ?? String(err),
    code: e?.code,
    details: e?.detail ?? null,
    hint: e?.hint ?? null,
  };
}

function toBuffer(data: unknown): Promise<Buffer> | Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data.arrayBuffer().then((ab) => Buffer.from(ab));
  if (typeof data === 'string') return Buffer.from(data);
  if (data == null) return Buffer.alloc(0);
  throw new Error('Tipe data upload tidak didukung.');
}

function mimeFromPath(path: string): string {
  const ext = extname(path).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
  };
  return map[ext] ?? 'application/octet-stream';
}

class LocalStorageBucket {
  constructor(
    private readonly storageDir: string,
    private readonly bucket: string,
  ) {}

  private resolvePath(path: string): string {
    const base = resolve(this.storageDir, this.bucket);
    const cleaned = path.replace(/\\/g, '/').replace(/^\/+/, '');
    const full = resolve(base, cleaned);
    if (full !== base && !full.startsWith(base + sep)) {
      throw new Error('Path storage tidak valid.');
    }
    return full;
  }

  async upload(
    path: string,
    data: unknown,
    _opts?: { contentType?: string; upsert?: boolean },
  ): Promise<{ data: { path: string } | null; error: QueryError | null }> {
    try {
      const full = this.resolvePath(path);
      await mkdir(dirname(full), { recursive: true });
      const buf = await toBuffer(data);
      await writeFile(full, buf);
      return { data: { path }, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }

  async download(path: string): Promise<{ data: Blob | null; error: QueryError | null }> {
    try {
      const full = this.resolvePath(path);
      const bytes = await readFile(full);
      return { data: new Blob([new Uint8Array(bytes)], { type: mimeFromPath(full) }), error: null };
    } catch {
      return { data: null, error: { message: 'Object not found' } };
    }
  }

  async remove(paths: string[]): Promise<{ data: { name: string }[] | null; error: QueryError | null }> {
    const removed: { name: string }[] = [];
    for (const p of paths) {
      try {
        await unlink(this.resolvePath(p));
      } catch {
        // abaikan berkas yang memang sudah tidak ada
      }
      removed.push({ name: p });
    }
    return { data: removed, error: null };
  }
}

export class LocalQuery implements PromiseLike<QueryResult> {
  private action: Action | null = null;
  private payload: unknown;
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private selectColumns: string | null = null;
  private returningColumns: string | null = null;
  private mode: Mode = 'many';
  private filters: Filter[] = [];
  private orders: OrderSpec[] = [];
  private limitN: number | null = null;
  private rangeFrom: number | null = null;
  private rangeTo: number | null = null;

  constructor(
    private readonly db: LocalDb,
    private readonly table: string,
  ) {}

  // ---- terminal / action builders -------------------------------------

  select(columns = '*'): this {
    if (this.action === null) {
      this.action = 'select';
      this.selectColumns = columns;
    } else {
      this.returningColumns = columns;
    }
    return this;
  }

  insert(values: unknown): this {
    this.action = 'insert';
    this.payload = values;
    return this;
  }

  upsert(values: unknown, options: { onConflict?: string; ignoreDuplicates?: boolean } = {}): this {
    this.action = 'upsert';
    this.payload = values;
    this.upsertOptions = options;
    return this;
  }

  update(values: unknown): this {
    this.action = 'update';
    this.payload = values;
    return this;
  }

  delete(): this {
    this.action = 'delete';
    return this;
  }

  // ---- filters & modifiers --------------------------------------------

  eq(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'eq', value });
  }
  neq(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'neq', value });
  }
  gt(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'gt', value });
  }
  gte(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'gte', value });
  }
  lt(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'lt', value });
  }
  lte(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'lte', value });
  }
  is(col: string, value: unknown): this {
    return this.addFilter({ col, op: 'is', value });
  }
  in(col: string, values: unknown[]): this {
    return this.addFilter({ col, op: 'in', value: values });
  }
  not(col: string, op: string, value: unknown): this {
    if (op === 'is') return this.addFilter({ col, op: 'not_is', value });
    if (op === 'eq') return this.addFilter({ col, op: 'neq', value });
    throw new Error(`Operator .not('${op}') belum didukung local-db.`);
  }

  order(col: string, options: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    this.orders.push({
      col,
      ascending: options.ascending !== false,
      nullsFirst: options.nullsFirst,
    });
    return this;
  }

  limit(n: number): this {
    this.limitN = n;
    return this;
  }

  range(from: number, to: number): this {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  single(): this {
    this.mode = 'single';
    return this;
  }

  maybeSingle(): this {
    this.mode = 'maybeSingle';
    return this;
  }

  private addFilter(filter: Filter): this {
    this.filters.push(filter);
    return this;
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  // ---- SQL builders ----------------------------------------------------

  private buildWhere(params: unknown[], alias = 't'): string {
    if (this.filters.length === 0) return '';
    const parts = this.filters.map((filter) => {
      const col = `${alias}.${ident(filter.col)}`;
      switch (filter.op) {
        case 'eq':
          params.push(filter.value ?? null);
          return `${col} = $${params.length}`;
        case 'neq':
          params.push(filter.value ?? null);
          return `${col} <> $${params.length}`;
        case 'gt':
          params.push(filter.value);
          return `${col} > $${params.length}`;
        case 'gte':
          params.push(filter.value);
          return `${col} >= $${params.length}`;
        case 'lt':
          params.push(filter.value);
          return `${col} < $${params.length}`;
        case 'lte':
          params.push(filter.value);
          return `${col} <= $${params.length}`;
        case 'is': {
          if (filter.value === null || filter.value === undefined) return `${col} is null`;
          if (filter.value === true) return `${col} is true`;
          if (filter.value === false) return `${col} is false`;
          params.push(filter.value);
          return `${col} is not distinct from $${params.length}`;
        }
        case 'not_is': {
          if (filter.value === null || filter.value === undefined) return `${col} is not null`;
          if (filter.value === true) return `${col} is not true`;
          if (filter.value === false) return `${col} is not false`;
          params.push(filter.value);
          return `${col} is distinct from $${params.length}`;
        }
        case 'in': {
          const values = Array.isArray(filter.value) ? filter.value : [];
          if (values.length === 0) return 'false';
          const placeholders = values.map((value) => {
            params.push(value);
            return `$${params.length}`;
          });
          return `${col} in (${placeholders.join(', ')})`;
        }
      }
    });
    return ` where ${parts.join(' and ')}`;
  }

  private buildOrder(alias = 't'): string {
    if (this.orders.length === 0) return '';
    const parts = this.orders.map((spec) => {
      const dir = spec.ascending ? 'asc' : 'desc';
      let nulls = '';
      if (spec.nullsFirst !== undefined) nulls = spec.nullsFirst ? ' nulls first' : ' nulls last';
      return `${alias}.${ident(spec.col)} ${dir}${nulls}`;
    });
    return ` order by ${parts.join(', ')}`;
  }

  private async prepareParams(table: string, columns: string[], values: unknown[]): Promise<unknown[]> {
    const colTypes = await this.db.columnTypes(table);
    return values.map((value, index) => {
      if (value === undefined) return null;
      const dataType = colTypes.get(columns[index]);
      if ((dataType === 'json' || dataType === 'jsonb') && value !== null && typeof value !== 'string') {
        return JSON.stringify(value);
      }
      return value;
    });
  }

  private async prepareRowParams(table: string, columns: string[], rows: Record<string, unknown>[]): Promise<unknown[]> {
    const colTypes = await this.db.columnTypes(table);
    const out: unknown[] = [];
    for (const row of rows) {
      for (const col of columns) {
        const value = row[col];
        if (value === undefined || value === null) {
          out.push(null);
          continue;
        }
        const dataType = colTypes.get(col);
        if ((dataType === 'json' || dataType === 'jsonb') && typeof value !== 'string') {
          out.push(JSON.stringify(value));
        } else {
          out.push(value);
        }
      }
    }
    return out;
  }

  private shapeRows(rows: Record<string, unknown>[]): QueryResult {
    if (this.mode === 'maybeSingle') {
      if (rows.length > 1) {
        return {
          data: null,
          error: {
            message: 'JSON object requested, multiple (or no) rows returned',
            code: 'PGRST116',
            details: `Results contain ${rows.length} rows`,
          },
        };
      }
      return { data: (rows[0] as never) ?? null, error: null };
    }
    if (this.mode === 'single') {
      if (rows.length !== 1) {
        return {
          data: null,
          error: {
            message: 'JSON object requested, multiple (or no) rows returned',
            code: 'PGRST116',
            details: `Results contain ${rows.length} rows, application/vnd.pgrst.object+json requires 1 row`,
          },
        };
      }
      return { data: rows[0] as never, error: null };
    }
    return { data: rows as never, error: null };
  }

  private returningClause(): string {
    if (this.returningColumns === null) return '';
    const parsed = parseSelect(this.returningColumns);
    if (parsed.all || parsed.columns.length === 0) return ' returning *';
    return ` returning ${parsed.columns.map(ident).join(', ')}`;
  }

  private async execute(): Promise<QueryResult> {
    try {
      const action = this.action;
      if (action === null || action === 'select') return await this.executeSelect();
      if (action === 'insert') return await this.executeInsert();
      if (action === 'upsert') return await this.executeUpsert();
      if (action === 'update') return await this.executeUpdate();
      return await this.executeDelete();
    } catch (err) {
      return { data: null, error: mapPgError(err) };
    }
  }

  private async executeSelect(): Promise<QueryResult> {
    const parsed = parseSelect(this.selectColumns ?? '*');
    // Kolom FK dibutuhkan untuk menggabungkan relasi embed meski tidak diminta eksplisit.
    const embedFks = parsed.embeds.map((embed) => embed.fk ?? `${singularize(embed.relation)}_id`);
    const extraFks = parsed.all ? [] : embedFks.filter((fk) => !parsed.columns.includes(fk));
    const selectedCols = [...parsed.columns, ...extraFks];
    const baseList = parsed.all || selectedCols.length === 0 ? 't.*' : selectedCols.map((c) => `t.${ident(c)}`).join(', ');
    const params: unknown[] = [];
    const where = this.buildWhere(params);
    const order = this.buildOrder();
    let limitSql = '';
    const limit = this.rangeTo !== null ? this.rangeTo - (this.rangeFrom ?? 0) + 1 : this.limitN;
    const offset = this.rangeFrom ?? 0;
    if (limit !== null && limit !== undefined) limitSql += ` limit ${Math.max(0, Number(limit))}`;
    if (offset > 0) limitSql += ` offset ${Number(offset)}`;
    const sql = `select ${baseList} from public.${ident(this.table)} t${where}${order}${limitSql}`;
    const res = await this.db.query(sql, params);
    if (res.error) return { data: null, error: res.error };
    const rows = (res.rows ?? []) as Record<string, unknown>[];
    for (const embed of parsed.embeds) {
      await this.attachEmbed(rows, embed);
    }
    for (const extraFk of extraFks) {
      for (const row of rows) delete row[extraFk];
    }
    return this.shapeRows(rows);
  }

  private async attachEmbed(rows: Record<string, unknown>[], embed: EmbedSpec): Promise<void> {
    if (rows.length === 0) return;
    const fk = embed.fk ?? `${singularize(embed.relation)}_id`;
    const fkValues = Array.from(
      new Set(
        rows
          .map((row) => row[fk])
          .filter((v) => v !== null && v !== undefined)
          .map((v) => String(v)),
      ),
    );
    const related = new Map<string, Record<string, unknown>>();
    if (fkValues.length > 0) {
      const cols = embed.columns.includes('*') || embed.columns.length === 0 ? ['*'] : embed.columns;
      const needsId = cols.includes('*') || !cols.includes('id');
      const selectList = cols.includes('*') ? '*' : [...cols, ...(needsId ? ['id'] : [])].map(ident).join(', ');
      const params = fkValues.map((v) => (/^\d+$/.test(v) ? Number(v) : v));
      const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
      const sql = `select ${selectList} from public.${ident(embed.relation)} where ${ident('id')} in (${placeholders})`;
      const res = await this.db.query(sql, params);
      if (res.error) throw new Error(res.error.message);
      for (const relRow of (res.rows ?? []) as Record<string, unknown>[]) {
        related.set(String(relRow.id), relRow);
      }
    }
    for (const row of rows) {
      const fkValue = row[fk];
      row[embed.relation] = fkValue === null || fkValue === undefined ? null : (related.get(String(fkValue)) ?? null);
    }
  }

  private async executeInsert(): Promise<QueryResult> {
    const input = Array.isArray(this.payload) ? this.payload : [this.payload];
    const rowsPayload = input.filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object');
    if (rowsPayload.length === 0) return this.returningColumns !== null ? this.shapeRows([]) : { data: null, error: null };
    const columns = Array.from(new Set(rowsPayload.flatMap((row) => Object.keys(row))));
    const params = await this.prepareRowParams(this.table, columns, rowsPayload);
    const placeholders = rowsPayload
      .map((_, rowIndex) => {
        const start = rowIndex * columns.length;
        return `(${columns.map((__, i) => `$${start + i + 1}`).join(', ')})`;
      })
      .join(', ');
    const sql = `insert into public.${ident(this.table)} (${columns.map(ident).join(', ')}) values ${placeholders}${this.returningClause()}`;
    const res = await this.db.query(sql, params);
    if (res.error) return { data: null, error: res.error };
    if (this.returningColumns !== null) return this.shapeRows((res.rows ?? []) as Record<string, unknown>[]);
    return { data: null, error: null };
  }

  private async executeUpsert(): Promise<QueryResult> {
    const input = Array.isArray(this.payload) ? this.payload : [this.payload];
    const rowsPayload = input.filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object');
    if (rowsPayload.length === 0) return this.returningColumns !== null ? this.shapeRows([]) : { data: null, error: null };
    const columns = Array.from(new Set(rowsPayload.flatMap((row) => Object.keys(row))));
    const params = await this.prepareRowParams(this.table, columns, rowsPayload);
    const placeholders = rowsPayload
      .map((_, rowIndex) => {
        const start = rowIndex * columns.length;
        return `(${columns.map((__, i) => `$${start + i + 1}`).join(', ')})`;
      })
      .join(', ');
    const conflictCols = (this.upsertOptions.onConflict ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    let conflictSql = '';
    if (conflictCols.length > 0) {
      conflictSql = ` on conflict (${conflictCols.map(ident).join(', ')})`;
      if (this.upsertOptions.ignoreDuplicates) {
        conflictSql += ' do nothing';
      } else {
        const nonConflict = columns.filter((c) => !conflictCols.includes(c));
        conflictSql += nonConflict.length > 0
          ? ` do update set ${nonConflict.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ')}`
          : ' do nothing';
      }
    }
    const sql = `insert into public.${ident(this.table)} (${columns.map(ident).join(', ')}) values ${placeholders}${conflictSql}${this.returningClause()}`;
    const res = await this.db.query(sql, params);
    if (res.error) return { data: null, error: res.error };
    if (this.returningColumns !== null) return this.shapeRows((res.rows ?? []) as Record<string, unknown>[]);
    return { data: null, error: null };
  }

  private async executeUpdate(): Promise<QueryResult> {
    const payload = (this.payload ?? {}) as Record<string, unknown>;
    const columns = Object.keys(payload);
    if (columns.length === 0) return { data: null, error: { message: 'Update tanpa kolom.' } };
    const values = columns.map((col) => payload[col]);
    const params = await this.prepareParams(this.table, columns, values);
    const setSql = columns.map((col, i) => `${ident(col)} = $${i + 1}`).join(', ');
    const where = this.buildWhere(params, 't');
    const sql = `update public.${ident(this.table)} as t set ${setSql}${where}${this.returningClause()}`;
    const res = await this.db.query(sql, params);
    if (res.error) return { data: null, error: res.error };
    if (this.returningColumns !== null) return this.shapeRows((res.rows ?? []) as Record<string, unknown>[]);
    return { data: null, error: null };
  }

  private async executeDelete(): Promise<QueryResult> {
    const params: unknown[] = [];
    const where = this.buildWhere(params, 't');
    const sql = `delete from public.${ident(this.table)} as t${where}${this.returningClause()}`;
    const res = await this.db.query(sql, params);
    if (res.error) return { data: null, error: res.error };
    if (this.returningColumns !== null) return this.shapeRows((res.rows ?? []) as Record<string, unknown>[]);
    return { data: null, error: null };
  }
}

export class LocalDb {
  private readonly pool: Pool;
  private readonly storageDir: string;
  private readonly columnTypeCache = new Map<string, Map<string, string>>();
  readonly storage: { from(bucket: string): LocalStorageBucket };

  constructor(config: LocalDbConfig = {}) {
    this.pool = new Pool({
      host: config.host ?? '127.0.0.1',
      port: config.port ?? 5432,
      user: config.user ?? 'postgres',
      password:
        config.password ??
        (['127.0.0.1', 'localhost', '::1'].includes(config.host ?? '127.0.0.1') ? 'root' : ''),
      database: config.database ?? 'presensiqr',
      max: 8,
      application_name: 'presensiqr-local',
    });
    this.storageDir = resolve(config.storageDir ?? 'storage');
    this.storage = { from: (bucket: string) => new LocalStorageBucket(this.storageDir, bucket) };
  }

  from(table: string): LocalQuery {
    return new LocalQuery(this, table);
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] | null; error: QueryError | null }> {
    try {
      const res = await this.pool.query(sql, params as never[]);
      return { rows: res.rows, error: null };
    } catch (err) {
      return { rows: null, error: mapPgError(err) };
    }
  }

  async columnTypes(table: string): Promise<Map<string, string>> {
    const cached = this.columnTypeCache.get(table);
    if (cached) return cached;
    const res = await this.query(
      "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1",
      [table],
    );
    const map = new Map<string, string>();
    for (const row of (res.rows ?? []) as { column_name: string; data_type: string }[]) {
      map.set(row.column_name, row.data_type);
    }
    this.columnTypeCache.set(table, map);
    return map;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createLocalDb(config: LocalDbConfig = {}): LocalDb {
  return new LocalDb(config);
}
