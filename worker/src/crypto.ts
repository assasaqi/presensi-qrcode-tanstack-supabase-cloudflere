import bcrypt from 'bcryptjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Dibatasi agar tetap nyaman di CPU limit Workers Free (10 ms/invocation).
export const PBKDF2_ITERATIONS = 50_000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function randomToken(length = 32): string {
  return toBase64Url(randomBytes(length));
}

const QR_TOKEN_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Generate token QR ringkas & mudah dibaca, misal TCH-7K9M2P atau STD-4X8N3Q. */
export function generateShortQrToken(prefix: 'TCH' | 'STD', randomLength = 6): string {
  const bytes = randomBytes(randomLength);
  let code = '';
  for (let i = 0; i < randomLength; i += 1) {
    code += QR_TOKEN_ALPHABET[bytes[i] % QR_TOKEN_ALPHABET.length];
  }
  return `${prefix}-${code}`;
}

export function utf8(value: string): Uint8Array {
  return encoder.encode(value);
}

export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', utf8(value) as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function deriveBits(secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', utf8(secret) as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

/** Hash rahasia (password / PIN) format: pbkdf2$iterasi$saltB64$hashB64 */
export async function hashSecret(secret: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = randomBytes(16);
  const hash = await deriveBits(secret, salt, iterations);
  return `pbkdf2$${iterations}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifySecret(secret: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  if (/^\$2[aby]\$\d{2}\$/.test(stored)) {
    try {
      const normalized = stored.startsWith('$2y$') ? `$2a$${stored.slice(4)}` : stored;
      return await bcrypt.compare(secret, normalized);
    } catch {
      return false;
    }
  }
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 1_000_000) return false;
  try {
    const salt = fromBase64(parts[2]);
    const expected = fromBase64(parts[3]);
    const actual = await deriveBits(secret, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const keyHash = await crypto.subtle.digest('SHA-256', utf8(`presensiqr-cred-v1:${secret || 'local'}`) as BufferSource);
  return crypto.subtle.importKey('raw', keyHash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Enkripsi rahasia dengan AES-256-GCM agar hanya bisa dibaca server admin. */
export async function encryptCredential(plaintext: string, secret: string): Promise<string> {
  const iv = randomBytes(12);
  const key = await deriveAesKey(secret);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    utf8(plaintext) as BufferSource,
  );
  return `aesgcm$${toBase64(iv)}$${toBase64(new Uint8Array(encrypted))}`;
}

export async function decryptCredential(ciphertext: string | null | undefined, secret: string): Promise<string | null> {
  if (!ciphertext) return null;
  const parts = ciphertext.split('$');
  if (parts.length !== 3 || parts[0] !== 'aesgcm') return null;
  try {
    const iv = fromBase64(parts[1]);
    const payload = fromBase64(parts[2]);
    const key = await deriveAesKey(secret);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      payload as BufferSource,
    );
    return fromUtf8(new Uint8Array(decrypted));
  } catch {
    return null;
  }
}
