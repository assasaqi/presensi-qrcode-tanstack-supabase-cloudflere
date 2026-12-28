import bcrypt from 'bcryptjs';
import { describe, expect, it } from 'vitest';
import { decryptCredential, encryptCredential, generateShortQrToken, hashSecret, verifySecret } from './crypto';

describe('hashSecret / verifySecret', () => {
  it('hash memakai format pbkdf2$iterasi$salt$hash dan bisa diverifikasi', async () => {
    const hash = await hashSecret('Rahasia123!', 1000);
    expect(hash).toMatch(/^pbkdf2\$1000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifySecret('Rahasia123!', hash)).toBe(true);
    expect(await verifySecret('Salah123!', hash)).toBe(false);
  });

  it('memverifikasi hash bcrypt Laravel ($2y$)', async () => {
    const bHash = await bcrypt.hash('PasswordLama!123', 4);
    const laravelHash = `$2y$${bHash.slice(4)}`;
    expect(await verifySecret('PasswordLama!123', laravelHash)).toBe(true);
    expect(await verifySecret('Salah', laravelHash)).toBe(false);
  });

  it('menolak nilai tersimpan yang tidak valid', async () => {
    expect(await verifySecret('apa saja', null)).toBe(false);
    expect(await verifySecret('apa saja', 'plain-text')).toBe(false);
    expect(await verifySecret('apa saja', 'pbkdf2$abc$c2FsdA==$aGFzaA==')).toBe(false);
    expect(await verifySecret('apa saja', 'pbkdf2$99999999$c2FsdA==$aGFzaA==')).toBe(false);
  });
});

describe('generateShortQrToken', () => {
  it('menghasilkan token QR ringkas dengan prefix TCH/STD', () => {
    const teacherToken = generateShortQrToken('TCH');
    const studentToken = generateShortQrToken('STD');
    expect(teacherToken).toMatch(/^TCH-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(studentToken).toMatch(/^STD-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(teacherToken.length).toBe(10);
    expect(studentToken.length).toBe(10);
  });
});

describe('encryptCredential / decryptCredential', () => {
  it('mengenkripsi dan mendekripsi password guru dengan kunci yang sama', async () => {
    const enc = await encryptCredential('Guru#2026!', 'secret-key');
    expect(enc.startsWith('aesgcm$')).toBe(true);
    expect(await decryptCredential(enc, 'secret-key')).toBe('Guru#2026!');
    expect(await decryptCredential(enc, 'wrong-key')).toBeNull();
    expect(await decryptCredential('invalid-payload', 'secret-key')).toBeNull();
  });
});
