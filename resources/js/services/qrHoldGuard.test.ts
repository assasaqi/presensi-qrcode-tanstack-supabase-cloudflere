import { describe, expect, it } from 'vitest';
import { createQrHoldState, evaluateQrCameraFrame } from './qrHoldGuard';

describe('evaluateQrCameraFrame', () => {
  it('menerima scan pertama lalu menahan scan berulang selama QR yang sama tetap terlihat kamera', () => {
    let state = createQrHoldState();

    const first = evaluateQrCameraFrame(state, 'TCH-AAA111', 1000, false);
    expect(first.accept).toBe(true);
    state = first.nextState;

    // 1.5 detik kemudian QR masih di depan kamera -> ditahan & lastSeenAt diperbarui
    const at2500 = evaluateQrCameraFrame(state, 'TCH-AAA111', 2500, false);
    expect(at2500.accept).toBe(false);
    state = at2500.nextState;

    // 4 detik kemudian (5000ms total) masih di depan kamera -> tetap ditahan meski lewat 2 detik & 5 detik
    const at4500 = evaluateQrCameraFrame(state, 'TCH-AAA111', 4500, false);
    expect(at4500.accept).toBe(false);
    state = at4500.nextState;

    const at6500 = evaluateQrCameraFrame(state, 'TCH-AAA111', 6500, false);
    expect(at6500.accept).toBe(false);
    state = at6500.nextState;

    // Dilepas selama 3 detik (>= 2500ms gap & >= 5000ms sejak submit) -> boleh scan ulang
    const afterRemoved = evaluateQrCameraFrame(state, 'TCH-AAA111', 9600, false);
    expect(afterRemoved.accept).toBe(true);
  });

  it('langsung menerima jika kartu QR berbeda diarahkan ke kamera (tidak sedang sibuk)', () => {
    let state = createQrHoldState();
    const first = evaluateQrCameraFrame(state, 'STD-111111', 1000, false);
    expect(first.accept).toBe(true);
    state = first.nextState;

    const busyOther = evaluateQrCameraFrame(state, 'STD-222222', 1100, true);
    expect(busyOther.accept).toBe(false);
    expect(busyOther.nextState.token).toBe('STD-111111');

    const second = evaluateQrCameraFrame(state, 'STD-222222', 1500, false);
    expect(second.accept).toBe(true);
    expect(second.nextState.token).toBe('STD-222222');
  });
});
