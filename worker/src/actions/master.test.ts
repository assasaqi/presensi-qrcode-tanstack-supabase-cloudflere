import { describe, expect, it } from 'vitest';
import { HttpError, type Ctx } from '../context';
import type { AuthUser } from '../types';
import { destroyUserAction } from './master';

type Row = Record<string, unknown>;

function makeFakeUserDb(initial: { users: Row[]; sessions: Row[] }) {
  const tables: Record<string, Row[]> = {
    users: initial.users.map((r) => ({ ...r })),
    sessions: initial.sessions.map((r) => ({ ...r })),
  };

  class Query {
    private op: 'select' | 'delete' = 'select';
    private filters: Array<(r: Row) => boolean> = [];

    constructor(private readonly table: string) {}

    select(_cols = '*') {
      this.op = 'select';
      return this;
    }
    delete() {
      this.op = 'delete';
      return this;
    }
    eq(col: string, value: unknown) {
      this.filters.push((r) => r[col] === value);
      return this;
    }
    maybeSingle() {
      const hit = (tables[this.table] ?? []).find((r) => this.filters.every((f) => f(r))) ?? null;
      return Promise.resolve({ data: hit ? { ...hit } : null, error: null });
    }
    then<TResult>(
      onFulfilled?: (val: { data: unknown; error: null }) => TResult | PromiseLike<TResult>,
    ): PromiseLike<TResult> {
      const rows = tables[this.table] ?? [];
      if (this.op === 'delete') {
        tables[this.table] = rows.filter((r) => !this.filters.every((f) => f(r)));
        return Promise.resolve({ data: null, error: null }).then(onFulfilled);
      }
      const matched = rows.filter((r) => this.filters.every((f) => f(r)));
      return Promise.resolve({ data: matched, error: null }).then(onFulfilled);
    }
  }

  return {
    tables,
    from: (table: string) => new Query(table),
  };
}

function makeCtx(actor: AuthUser, db: ReturnType<typeof makeFakeUserDb>): Ctx {
  return {
    env: { ASSETS: { fetch: async () => new Response('Not Found', { status: 404 }) } as never },
    db: db as never,
    req: new Request('https://example.test/users/2', { method: 'DELETE' }),
    url: new URL('https://example.test/users/2'),
    user: actor,
    csrf: 'csrf-token',
    csrfIsNew: false,
    secure: false,
    wantsInertia: false,
    wantsJson: true,
    cookies: [],
  };
}

const ADMIN: AuthUser = {
  id: 1,
  name: 'Super Admin',
  username: 'admin1',
  role: 'admin',
  teacher_id: null,
  kiosk_pin_hash: null,
  is_active: true,
  homeroomClassIds: [],
  additionalTasks: [],
  isWakaKurikulum: false,
  isStudentPicketToday: false,
};

describe('destroyUserAction', () => {
  it('menolak penghapusan akun yang sedang dipakai masuk', async () => {
    const db = makeFakeUserDb({
      users: [{ id: 1, name: 'Super Admin', username: 'admin1', role: 'admin', teacher_id: null, photo_path: null }],
      sessions: [{ id: 's1', user_id: 1 }],
    });
    const res = await destroyUserAction(makeCtx(ADMIN, db), 1);
    const body = (await res.json()) as { ok: boolean; message?: string };

    expect(res.status).toBe(422);
    expect(body.ok).toBe(false);
    expect(body.message).toContain('sedang dipakai masuk');
    expect(db.tables.users).toHaveLength(1);
    expect(db.tables.sessions).toHaveLength(1);
  });

  it('menghapus akun pengguna lain beserta seluruh sesinya', async () => {
    const db = makeFakeUserDb({
      users: [
        { id: 1, name: 'Super Admin', username: 'admin1', role: 'admin', teacher_id: null, photo_path: null },
        { id: 2, name: 'Petugas Piket', username: 'piket1', role: 'piket', teacher_id: null, photo_path: null },
      ],
      sessions: [
        { id: 's1', user_id: 1 },
        { id: 's2', user_id: 2 },
      ],
    });
    const res = await destroyUserAction(makeCtx(ADMIN, db), 2);
    const body = (await res.json()) as { ok: boolean; message?: string };

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.message).toBe('Akun Petugas Piket berhasil dihapus.');
    expect(db.tables.users.map((u) => u.id)).toEqual([1]);
    expect(db.tables.sessions.map((s) => s.user_id)).toEqual([1]);
  });

  it('mengembalikan 404 jika akun tidak ditemukan', async () => {
    const db = makeFakeUserDb({
      users: [{ id: 1, name: 'Super Admin', username: 'admin1', role: 'admin', teacher_id: null, photo_path: null }],
      sessions: [],
    });

    await expect(destroyUserAction(makeCtx(ADMIN, db), 999)).rejects.toMatchObject({
      status: 404,
      message: 'Akun tidak ditemukan.',
    } satisfies Partial<HttpError>);
  });
});
