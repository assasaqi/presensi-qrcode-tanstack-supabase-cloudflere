export interface QrHoldState {
  token: string;
  lastSeenAt: number;
  lastSubmittedAt: number;
}

export const DEFAULT_QR_RELEASE_GAP_MS = 2500;
export const DEFAULT_QR_RESCAN_DELAY_MS = 5000;

export function createQrHoldState(): QrHoldState {
  return { token: '', lastSeenAt: 0, lastSubmittedAt: 0 };
}

/**
 * Cegah pemindaian berulang selama QR code yang sama masih terus terbaca kamera.
 * Token yang sama baru diterima kembali setelah tidak terlihat di kamera >= releaseGapMs
 * dan melewati jeda minimum minRescanDelayMs sejak pemindaian sebelumnya.
 */
export function evaluateQrCameraFrame(
  state: QrHoldState,
  rawToken: string,
  now: number,
  isBusy: boolean,
  opts?: { releaseGapMs?: number; minRescanDelayMs?: number },
): { accept: boolean; token: string; nextState: QrHoldState } {
  const token = rawToken.trim();
  if (!token) {
    return { accept: false, token: '', nextState: state };
  }

  const releaseGapMs = opts?.releaseGapMs ?? DEFAULT_QR_RELEASE_GAP_MS;
  const minRescanDelayMs = opts?.minRescanDelayMs ?? DEFAULT_QR_RESCAN_DELAY_MS;

  if (token === state.token) {
    const stillHeldInFrame = now - state.lastSeenAt < releaseGapMs;
    const withinRescanDelay = now - state.lastSubmittedAt < minRescanDelayMs;
    const refreshedState: QrHoldState = {
      token,
      lastSeenAt: now,
      lastSubmittedAt: state.lastSubmittedAt,
    };
    if (isBusy || stillHeldInFrame || withinRescanDelay) {
      return { accept: false, token, nextState: refreshedState };
    }
    return {
      accept: true,
      token,
      nextState: { token, lastSeenAt: now, lastSubmittedAt: now },
    };
  }

  if (isBusy) {
    return { accept: false, token, nextState: state };
  }

  return {
    accept: true,
    token,
    nextState: { token, lastSeenAt: now, lastSubmittedAt: now },
  };
}
