import { queryOptions } from '@tanstack/react-query';
import { buildCsrfHeaders, HttpStatusError } from '../services/http';
import type { SharedPageProps } from '../types/attendance';
import { setFlashMessage } from './queryClient';

export class ValidationError extends Error {
  readonly status = 422;
  readonly errors: Record<string, string>;

  constructor(message: string, errors: Record<string, string>) {
    super(message);
    this.errors = errors;
  }
}

export interface MutationResult {
  ok: boolean;
  tone?: 'ok' | 'warn' | 'err';
  message?: string | null;
  flash?: { success?: string | null; warning?: string | null; error?: string | null };
  redirectTo?: string | null;
}

function hasBinaryPayload(value: unknown): boolean {
  if (value instanceof FormData) return true;
  if (value instanceof File || value instanceof Blob) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasBinaryPayload);
  return Object.values(value).some(hasBinaryPayload);
}

function toFormData(value: Record<string, unknown>): FormData {
  const form = new FormData();
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null) continue;
    if (item instanceof File || item instanceof Blob) {
      form.append(key, item);
    } else if (Array.isArray(item)) {
      if (item.length === 0) {
        form.append(`${key}[]`, '');
      } else {
        item.forEach((sub, idx) => {
          if (sub !== undefined && sub !== null) {
            form.append(`${key}[${idx}]`, sub instanceof File || sub instanceof Blob ? sub : String(sub));
          }
        });
      }
    } else if (typeof item === 'boolean') {
      form.append(key, item ? '1' : '0');
    } else {
      form.append(key, String(item));
    }
  }
  return form;
}

export async function apiRequest<TResponse = unknown>(
  url: string,
  opts: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    data?: unknown;
    forceFormData?: boolean;
  } = {},
): Promise<TResponse> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'fetch',
  };

  let body: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    Object.assign(headers, buildCsrfHeaders());
    const useForm = opts.forceFormData || hasBinaryPayload(opts.data);
    if (opts.data instanceof FormData) {
      body = opts.data;
    } else if (useForm && opts.data && typeof opts.data === 'object') {
      body = toFormData(opts.data as Record<string, unknown>);
    } else if (opts.data !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.data);
    }
  }

  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers,
    body,
  });

  if (res.status === 419) {
    window.location.reload();
    throw new HttpStatusError(419, 'Sesi keamanan kedaluwarsa. Muat ulang halaman.');
  }

  if (res.status === 401) {
    throw new HttpStatusError(401, 'Sesi login telah berakhir. Silakan masuk kembali.');
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new HttpStatusError(res.status, `Respons server tidak valid (HTTP ${res.status}).`);
  }

  const json = (await res.json()) as Record<string, unknown>;
  if (res.status === 422) {
    const errors = (json.errors as Record<string, string> | undefined) ?? {
      error: String(json.message ?? 'Data yang dikirim tidak valid.'),
    };
    throw new ValidationError(String(json.message ?? 'Validasi gagal.'), errors);
  }

  if (!res.ok) {
    const msg = String(json.message ?? `Terjadi kesalahan (HTTP ${res.status}).`);
    setFlashMessage({ error: msg });
    throw new HttpStatusError(res.status, msg);
  }

  return json as TResponse;
}

export async function fetchSession(): Promise<SharedPageProps> {
  return apiRequest<SharedPageProps>('/api/session');
}

export function sessionQueryOptions() {
  return queryOptions({
    queryKey: ['session'],
    queryFn: fetchSession,
    staleTime: 10_000,
  });
}

export async function fetchPageProps<T extends SharedPageProps = SharedPageProps>(pathWithSearch: string): Promise<T> {
  const clean = pathWithSearch.startsWith('/') ? pathWithSearch : `/${pathWithSearch}`;
  return apiRequest<T>(`/api/pages${clean}`);
}

export function pageQueryOptions<T extends SharedPageProps = SharedPageProps>(pathWithSearch: string) {
  return queryOptions({
    queryKey: ['page', pathWithSearch],
    queryFn: () => fetchPageProps<T>(pathWithSearch),
    staleTime: 15_000,
  });
}
