export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function browserNotificationSupport(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function browserNotificationPermission(): BrowserNotificationPermission {
  if (!browserNotificationSupport()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!browserNotificationSupport()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Tampilkan notifikasi desktop browser untuk hasil scan QR.
 * Secara default hanya muncul saat tab PresensiQR tidak aktif (kiosk tidak terganggu).
 */
export function showScanBrowserNotification(
  title: string,
  detail: string,
  opts: { force?: boolean } = {},
): boolean {
  if (!browserNotificationSupport() || Notification.permission !== 'granted') return false;
  if (!opts.force && typeof document !== 'undefined' && !document.hidden) return false;
  try {
    const notification = new Notification(title, {
      body: detail || undefined,
      tag: 'presensiqr-scan-result',
      // Jangan dibisukan: saat tab pemindai tidak aktif, bunyi notifikasi
      // bawaan browser/OS menjadi pengingat tambahan selain beep & TTS.
      silent: false,
    });
    notification.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      notification.close();
    };
    window.setTimeout(() => notification.close(), 6000);
    return true;
  } catch {
    return false;
  }
}
