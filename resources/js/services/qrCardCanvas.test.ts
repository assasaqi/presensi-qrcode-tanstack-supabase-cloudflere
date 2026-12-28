import { describe, expect, it } from 'vitest';
import { patchJpegDpi } from './qrCardCanvas';

describe('patchJpegDpi (KTP physical dimensions for JPG export)', () => {
  it('updates existing JFIF APP0 header to 300 DPI in inches', () => {
    // SOI + APP0 JFIF with units=0, X=96, Y=96
    const raw = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
      0x01, 0x01, 0x00, 0x00, 0x60, 0x00, 0x60, 0x00, 0x00,
      0xff, 0xd9,
    ]);
    const patched = patchJpegDpi(raw, 300);
    expect(patched.length).toBe(raw.length);
    expect(patched[13]).toBe(1); // units = inch
    expect((patched[14] << 8) | patched[15]).toBe(300);
    expect((patched[16] << 8) | patched[17]).toBe(300);
  });

  it('inserts JFIF APP0 300 DPI segment when JPEG lacks APP0 after SOI', () => {
    const raw = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x02, 0xff, 0xd9]);
    const patched = patchJpegDpi(raw, 300);
    expect(patched[0]).toBe(0xff);
    expect(patched[1]).toBe(0xd8);
    expect(patched[2]).toBe(0xff);
    expect(patched[3]).toBe(0xe0);
    expect(patched[13]).toBe(1);
    expect((patched[14] << 8) | patched[15]).toBe(300);
    expect((patched[16] << 8) | patched[17]).toBe(300);
    expect(patched.slice(20)).toEqual(raw.slice(2));
  });
});
