import { describe, expect, it } from 'vitest';
import {
  computeScaledDimensions,
  formatFileSize,
  renameWithExtension,
  validateImageCandidate,
} from './imageCompression';

describe('imageCompression helpers', () => {
  it('formatFileSize memformat byte, KB, dan MB dengan rapi', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1024 * 45)).toBe('45,0 KB');
    expect(formatFileSize(1024 * 250)).toBe('250 KB');
    expect(formatFileSize(1024 * 1024 * 1.5)).toBe('1,50 MB');
  });

  it('computeScaledDimensions menjaga rasio aspek dan tidak memperbesar gambar kecil', () => {
    expect(computeScaledDimensions(600, 400, 800)).toEqual({ width: 600, height: 400, scaled: false });
    expect(computeScaledDimensions(1600, 1200, 800)).toEqual({ width: 800, height: 600, scaled: true });
    expect(computeScaledDimensions(900, 1800, 900)).toEqual({ width: 450, height: 900, scaled: true });
  });

  it('validateImageCandidate menolak SVG, file kosong, dan format tidak valid', () => {
    expect(() =>
      validateImageCandidate({ name: 'foto.jpg', type: 'image/jpeg', size: 1024 }),
    ).not.toThrow();

    expect(() =>
      validateImageCandidate({ name: 'icon.svg', type: 'image/svg+xml', size: 1024 }),
    ).toThrow(/SVG/i);

    expect(() =>
      validateImageCandidate({ name: 'dokumen.pdf', type: 'application/pdf', size: 1024 }),
    ).toThrow(/didukung/i);

    expect(() =>
      validateImageCandidate({ name: 'kosong.png', type: 'image/png', size: 0 }),
    ).toThrow(/kosong/i);
  });

  it('renameWithExtension mengganti ekstensi sesuai tipe MIME target', () => {
    expect(renameWithExtension('foto-guru.png', 'image/webp')).toBe('foto-guru.webp');
    expect(renameWithExtension('pasfoto.jpeg', 'image/jpeg')).toBe('pasfoto.jpg');
  });
});
