import { CaretLeft, CaretRight, CheckCircle, Clock, Info, WarningCircle, WifiHigh, WifiSlash } from '@phosphor-icons/react';
import { useRouter } from '@tanstack/react-router';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePage } from '../lib/navigation';
import { clearFlashMessage, useFlashState } from '../lib/queryClient';
import { SharedPageProps } from '../types/attendance';
import { AppMobileNav, AppSidebar, AppTopbar } from './AppHeader';
import { AppUpdateDialog } from './AppUpdateDialog';
import { UnsupportedViewportNotice } from './UnsupportedViewportNotice';

interface KioskShellContextValue {
  kioskLocked: boolean;
  setKioskLocked: (locked: boolean) => void;
  registerUnlockHandler: (handler: (() => void) | null) => void;
  topbarAccessorySlot: HTMLElement | null;
  setTopbarAccessorySlot: (element: HTMLDivElement | null) => void;
  topbarCenterSlot: HTMLElement | null;
  setTopbarCenterSlot: (element: HTMLDivElement | null) => void;
}

const KioskShellContext = createContext<KioskShellContextValue>({
  kioskLocked: false,
  setKioskLocked: () => undefined,
  registerUnlockHandler: () => undefined,
  topbarAccessorySlot: null,
  setTopbarAccessorySlot: () => undefined,
  topbarCenterSlot: null,
  setTopbarCenterSlot: () => undefined,
});

export function useKioskShell() {
  return useContext(KioskShellContext);
}

/** Tracks browser online/offline connectivity state across pages. */
export function useLiveOnlineStatus() {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

function formatLiveClockText() {
  return new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** Portals live network status and real-time clock (plus optional kiosk controls) into the centered topbar slot. */
export function TopbarLiveStatus({
  isOnline: externalOnline,
  children,
  fallbackInPlace = false,
}: {
  isOnline?: boolean;
  children?: ReactNode;
  fallbackInPlace?: boolean;
}) {
  const { topbarCenterSlot } = useKioskShell();
  const internalOnline = useLiveOnlineStatus();
  const isOnline = externalOnline ?? internalOnline;
  const [clockText, setClockText] = useState(formatLiveClockText);

  useEffect(() => {
    const timer = window.setInterval(() => setClockText(formatLiveClockText()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const content = (
    <div className="kiosk-topbar-actions">
      <div
        className="status-tag status-tag-icon"
        data-tone={isOnline ? 'ok' : 'err'}
        role="status"
        aria-label={isOnline ? 'Terhubung ke server' : 'Terputus dari server'}
        title={isOnline ? 'Terhubung ke server' : 'Tidak ada koneksi internet/LAN'}
      >
        {isOnline ? <WifiHigh size={16} aria-hidden="true" /> : <WifiSlash size={16} aria-hidden="true" />}
      </div>

      <div className="status-tag kiosk-clock" data-tone="info" title="Waktu saat ini">
        <Clock size={16} aria-hidden="true" />
        <span className="num">{clockText}</span>
      </div>

      {children}
    </div>
  );

  if (!topbarCenterSlot) {
    return fallbackInPlace ? content : null;
  }
  return createPortal(content, topbarCenterSlot);
}

/** Portals page-level action buttons or tab strips into the centered topbar navbar slot with horizontal scroll controls. */
export function TopbarPageActions({
  children,
  role,
  ariaLabel,
}: {
  children: ReactNode;
  role?: string;
  ariaLabel?: string;
}) {
  const { topbarCenterSlot } = useKioskShell();
  const stripRef = useRef<HTMLDivElement>(null);
  const [scrollState, setScrollState] = useState({ left: false, right: false });
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 56em)').matches : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 56em)');
    const sync = () => setIsCompactViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const useTopbarPortal = Boolean(topbarCenterSlot) && !isCompactViewport;

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;

    const ensureActiveVisible = () => {
      const activeItem = el.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
      if (!activeItem) return;
      const elRect = el.getBoundingClientRect();
      if (elRect.width <= 0) return;
      const itemRect = activeItem.getBoundingClientRect();
      if (itemRect.left < elRect.left + 4 || itemRect.right > elRect.right - 4) {
        const targetLeft =
          el.scrollLeft + (itemRect.left + itemRect.width / 2) - (elRect.left + elRect.width / 2);
        el.scrollTo({ left: Math.max(0, targetLeft), behavior: 'auto' });
      }
    };

    const update = () => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      const left = el.scrollLeft > 2;
      const right = maxScroll > 2 && el.scrollLeft < maxScroll - 2;
      setScrollState((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };

    const rafId = window.requestAnimationFrame(() => {
      ensureActiveVisible();
      update();
    });
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [useTopbarPortal, children]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * 180, behavior: 'smooth' });
  };

  const hasOverflow = scrollState.left || scrollState.right;

  const content = (
    <div className="topbar-actions-scroller no-print">
      {useTopbarPortal && hasOverflow && (
        <button
          type="button"
          className="btn-icon topbar-scroll-btn"
          onClick={() => scrollByStep(-1)}
          disabled={!scrollState.left}
          aria-label="Gulir tombol aksi ke kiri"
          title="Geser ke kiri"
        >
          <CaretLeft size={16} weight="bold" aria-hidden="true" />
        </button>
      )}
      <div
        ref={stripRef}
        role={role}
        aria-label={ariaLabel}
        data-more-start={scrollState.left ? 'true' : undefined}
        data-more-end={scrollState.right ? 'true' : undefined}
        className="page-actions panel-table-actions topbar-page-actions no-print"
      >
        {children}
      </div>
      {useTopbarPortal && hasOverflow && (
        <button
          type="button"
          className="btn-icon topbar-scroll-btn"
          onClick={() => scrollByStep(1)}
          disabled={!scrollState.right}
          aria-label="Gulir tombol aksi ke kanan"
          title="Geser ke kanan"
        >
          <CaretRight size={16} weight="bold" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  if (!useTopbarPortal || !topbarCenterSlot) {
    return content;
  }
  return createPortal(content, topbarCenterSlot);
}

export function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const { props, url } = usePage<SharedPageProps>();
  const router = useRouter();
  const flashState = useFlashState();
  const { flash } = props;

  const [kioskLocked, setKioskLocked] = useState(false);
  const [topbarAccessorySlot, setTopbarAccessorySlot] = useState<HTMLDivElement | null>(null);
  const [topbarCenterSlot, setTopbarCenterSlot] = useState<HTMLDivElement | null>(null);
  const [dismissedFlashKey, setDismissedFlashKey] = useState<string | null>(null);
  const [flashVisit, setFlashVisit] = useState(0);
  const unlockHandlerRef = useRef<(() => void) | null>(null);

  useEffect(() => router.subscribe('onResolved', () => setFlashVisit((count) => count + 1)), [router]);

  const flashKey = `${flashVisit}|${flashState.seq}|${flash.success ?? ''}|${flash.warning ?? ''}|${flash.error ?? ''}`;
  const hasFlash = Boolean(flash?.success || flash?.warning || flash?.error);
  const showFlash = hasFlash && dismissedFlashKey !== flashKey;

  useEffect(() => {
    if (!hasFlash) setDismissedFlashKey(null);
  }, [hasFlash, flashKey]);

  useEffect(() => {
    if (!showFlash) return;
    const timeout = window.setTimeout(() => {
      setDismissedFlashKey(flashKey);
      clearFlashMessage();
    }, 4000);
    return () => window.clearTimeout(timeout);
  }, [showFlash, flashKey]);

  const registerUnlockHandler = useCallback((handler: (() => void) | null) => {
    unlockHandlerRef.current = handler;
  }, []);

  const currentPath = url.split('?')[0];
  const isKioskPage = currentPath.startsWith('/kiosk');
  const effectiveLocked = isKioskPage && kioskLocked;
  const currentUser = props.auth.user;
  const showMobileNav = currentUser != null && !effectiveLocked;

  const handleRequestUnlock = useCallback(() => {
    unlockHandlerRef.current?.();
  }, []);

  return (
    <KioskShellContext.Provider
      value={{
        kioskLocked: effectiveLocked,
        setKioskLocked,
        registerUnlockHandler,
        topbarAccessorySlot,
        setTopbarAccessorySlot,
        topbarCenterSlot,
        setTopbarCenterSlot,
      }}
    >
      <UnsupportedViewportNotice />
      <AppUpdateDialog kioskLocked={effectiveLocked} />

      <div className="app-shell" data-kiosk-locked={effectiveLocked ? 'true' : undefined}>
        {!effectiveLocked && <AppSidebar />}

        <div className={showMobileNav ? 'workspace-column has-mobile-bottom-nav' : 'workspace-column'}>
          <AppTopbar
            kioskLocked={effectiveLocked}
            onRequestUnlock={handleRequestUnlock}
            topbarSlotRef={setTopbarAccessorySlot}
            topbarCenterSlotRef={setTopbarCenterSlot}
          />

          {showFlash && (
            <div className="flash-toast-stack no-print">
              {flash.success && (
                <div
                  className="flash-symbol-toast"
                  data-tone="ok"
                  role="status"
                  aria-label={flash.success}
                  title={flash.success}
                >
                  <CheckCircle size={28} weight="fill" aria-hidden="true" />
                </div>
              )}
              {flash.warning && (
                <div
                  className="flash-symbol-toast"
                  data-tone="warn"
                  role="status"
                  aria-label={flash.warning}
                  title={flash.warning}
                >
                  <Info size={28} weight="fill" aria-hidden="true" />
                </div>
              )}
              {flash.error && (
                <div
                  className="flash-symbol-toast"
                  data-tone="err"
                  role="alert"
                  aria-label={flash.error}
                  title={flash.error}
                >
                  <WarningCircle size={28} weight="fill" aria-hidden="true" />
                </div>
              )}
            </div>
          )}

          <main id="main-content" className={isKioskPage ? 'main-kiosk' : 'main-content'} tabIndex={-1}>
            {children}
          </main>

          {showMobileNav && <AppMobileNav />}
        </div>
      </div>
    </KioskShellContext.Provider>
  );
}
