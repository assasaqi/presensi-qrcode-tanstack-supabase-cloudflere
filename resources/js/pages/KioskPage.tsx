import {
  Camera,
  CameraRotate,
  CheckCircle,
  Clock,
  Info,
  LockKey,
  MapPin,
  QrCode,
  SpeakerHigh,
  SpeakerSlash,
  WarningCircle,
  WifiSlash,
} from '@phosphor-icons/react';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopbarLiveStatus, useKioskShell, useLiveOnlineStatus } from '../components/AuthenticatedLayout';
import { EntityAvatar } from '../components/EntityAvatar';
import { NativeDialog } from '../components/NativeDialog';
import { SortableTh, nextSort, sortRows, type SortState } from '../components/SortableTh';
import { StatusTag } from '../components/StatusTag';
import { Head, usePage } from '../lib/navigation';
import { queryClient } from '../lib/queryClient';
import { usePicketLocation } from '../services/geolocation';
import { getJson, HttpStatusError, postJson } from '../services/http';
import { createQrHoldState, evaluateQrCameraFrame } from '../services/qrHoldGuard';
import {
  browserNotificationPermission,
  requestBrowserNotificationPermission,
  showScanBrowserNotification,
} from '../services/scanNotifications';
import { playScanSound, unlockScanAudio } from '../services/sound';
import {
  buildScanNotification,
  primeScanSpeech,
  speakScanFeedback,
  stopScanSpeech,
  unlockScanSpeech,
} from '../services/speech';
import {
  AttendanceRecord,
  Classroom,
  ScanEvaluation,
  SharedPageProps,
  Student,
  Teacher,
} from '../types/attendance';

interface KioskProps extends SharedPageProps {
  today: string;
  teachers: Teacher[];
  classes: Classroom[];
  students: Student[];
  todayAttendances: AttendanceRecord[];
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export default function KioskPage() {
  const { props } = usePage<KioskProps>();
  const { auth, schoolSetting, teachers, classes, students, todayAttendances: initialAttendances } = props;
  const scanSoundEnabled = schoolSetting?.scanSoundEnabled !== false;
  const scanVoiceEnabled = schoolSetting?.scanVoiceEnabled !== false;
  const scanNotifySuccess = schoolSetting?.scanNotifySuccess !== false;
  const scanNotifyError = schoolSetting?.scanNotifyError !== false;
  const scanNotifyBrowser = Boolean(schoolSetting?.scanNotifyBrowser);
  const isPiketGeofenced =
    (auth.user?.role === 'piket' ||
      (auth.user?.role !== 'admin' && Boolean(auth.user?.isStudentPicketToday))) &&
    Boolean(schoolSetting?.picketLocationEnabled);
  const locationConfigured =
    schoolSetting?.locationLatitude != null && schoolSetting?.locationLongitude != null;
  const picketLocation = usePicketLocation({
    enabled: isPiketGeofenced,
    locationConfigured,
    radiusMeters: schoolSetting?.locationRadiusMeters,
  });

  const [todayAttendances, setTodayAttendances] = useState<AttendanceRecord[]>(initialAttendances);
  const [liveClasses, setLiveClasses] = useState<Classroom[]>(classes);
  const [liveStudents, setLiveStudents] = useState<Student[]>(students);
  const [logSort, setLogSort] = useState<SortState<'name' | 'role' | 'checkIn' | 'checkOut' | 'status'>>(null);
  const [scanResult, setScanResult] = useState<ScanEvaluation | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const isOnline = useLiveOnlineStatus();
  const { kioskLocked, setKioskLocked, registerUnlockHandler } = useKioskShell();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockCredential, setUnlockCredential] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [verifyingUnlock, setVerifyingUnlock] = useState(false);

  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);
  const scanningRef = useRef(false);
  const mutedRef = useRef(false);
  const notifyConfigRef = useRef({
    scanSoundEnabled,
    scanVoiceEnabled,
    scanNotifySuccess,
    scanNotifyError,
    scanNotifyBrowser,
  });
  useEffect(() => {
    notifyConfigRef.current = {
      scanSoundEnabled,
      scanVoiceEnabled,
      scanNotifySuccess,
      scanNotifyError,
      scanNotifyBrowser,
    };
  }, [scanSoundEnabled, scanVoiceEnabled, scanNotifySuccess, scanNotifyError, scanNotifyBrowser]);
  const lastDecodedRef = useRef(createQrHoldState());
  const feedbackTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const wedgeBufferRef = useRef<{ text: string; lastKeyAt: number }>({ text: '', lastKeyAt: 0 });

  useEffect(() => {
    setTodayAttendances(initialAttendances);
    setLiveClasses(classes);
    setLiveStudents(students);
  }, [initialAttendances, classes, students]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const unlockAudioFeedback = useCallback(() => {
    const cfg = notifyConfigRef.current;
    if (cfg.scanNotifyBrowser && browserNotificationPermission() === 'default') {
      void requestBrowserNotificationPermission();
    }
    if (mutedRef.current) return;
    if (cfg.scanSoundEnabled) unlockScanAudio();
    if (cfg.scanVoiceEnabled) unlockScanSpeech();
  }, []);

  useEffect(() => {
    primeScanSpeech();
    registerUnlockHandler(() => setUnlockOpen(true));
    const onFirstGesture = () => unlockAudioFeedback();
    window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture, { capture: true });
      window.removeEventListener('keydown', onFirstGesture, { capture: true });
      registerUnlockHandler(null);
      setKioskLocked(false);
      stopScanSpeech();
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };
  }, [registerUnlockHandler, setKioskLocked, unlockAudioFeedback]);

  // Keep screen awake via Screen Wake Lock API while Kiosk Mode is locked
  useEffect(() => {
    const requestWakeLock = async () => {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!kioskLocked || !nav.wakeLock) return;
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      } catch {
        // Ignore if browser/OS rejects Wake Lock (e.g. non-HTTPS or low battery)
      }
    };

    const releaseWakeLock = () => {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };

    if (kioskLocked) {
      void requestWakeLock();
    } else {
      releaseWakeLock();
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && kioskLocked) {
        void requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseWakeLock();
    };
  }, [kioskLocked]);

  const refreshToday = useCallback(async () => {
    try {
      const data = await getJson<{
        attendances: AttendanceRecord[];
        classes?: Classroom[];
        students?: Student[];
      }>('/api/attendance/today');
      setTodayAttendances(data.attendances);
      if (data.classes) setLiveClasses(data.classes);
      if (data.students) setLiveStudents(data.students);
    } catch {
      // silent polling fallback
    }
  }, []);

  useEffect(() => {
    const interval = window.setInterval(refreshToday, 15000);
    return () => window.clearInterval(interval);
  }, [refreshToday]);

  const scheduleFeedbackClear = useCallback(() => {
    if (feedbackTimerRef.current) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setScanResult(null);
    }, 4000);
  }, []);

  const notifyScanResult = useCallback((result: ScanEvaluation) => {
    const cfg = notifyConfigRef.current;
    if (result.ok ? !cfg.scanNotifySuccess : !cfg.scanNotifyError) return;
    const kind: 'ok' | 'warn' | 'err' =
      result.tone === 'err' ? 'err' : result.tone === 'warn' ? 'warn' : 'ok';
    const soundMuted = mutedRef.current || !cfg.scanSoundEnabled;
    const voiceMuted = mutedRef.current || !cfg.scanVoiceEnabled;
    playScanSound(kind, soundMuted);
    speakScanFeedback(result, voiceMuted);
    if (cfg.scanNotifyBrowser) {
      const note = buildScanNotification(result);
      showScanBrowserNotification(note.title, note.detail);
    }
  }, []);

  const submitQrToken = useCallback(
    async (rawToken: string) => {
      const cleaned = rawToken.trim();
      if (!cleaned || scanningRef.current) return;

      scanningRef.current = true;

      try {
        let coordsPayload: { latitude?: number; longitude?: number } = {};
        if (isPiketGeofenced) {
          const loc = picketLocation.coords
            ? { status: picketLocation.status, coords: picketLocation.coords, errorMessage: picketLocation.errorMessage }
            : await picketLocation.refreshLocation();
          if (!loc || loc.status !== 'ready' || !loc.coords) {
            const errEval: ScanEvaluation = {
              ok: false,
              httpStatus: 422,
              code: 'LOCATION_REQUIRED',
              tone: 'err',
              headline: 'Lokasi GPS Diperlukan',
              message: loc?.errorMessage ?? 'Pastikan Anda berada di area madrasah dengan GPS aktif.',
            };
            setScanResult(errEval);
            scheduleFeedbackClear();
            notifyScanResult(errEval);
            return;
          }
          coordsPayload = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
        }

        const result = await postJson<ScanEvaluation>('/api/attendance/scan', {
          qr_token: cleaned,
          ...coordsPayload,
        });
        setScanResult(result);
        scheduleFeedbackClear();
        notifyScanResult(result);
        await refreshToday();
        if (result.ok) {
          await queryClient.invalidateQueries({ queryKey: ['page'] });
        }
      } catch (err) {
        const isHttp = err instanceof HttpStatusError;
        const errEval: ScanEvaluation = {
          ok: false,
          httpStatus: isHttp ? err.status : 500,
          code: isHttp ? `HTTP_${err.status}` : 'NETWORK_ERROR',
          tone: 'err',
          headline:
            isHttp && err.status === 419
              ? 'Sesi Keamanan Kedaluwarsa'
              : isHttp && err.status === 401
                ? 'Sesi Login Berakhir'
                : 'Gagal Menghubungi Server',
          message: isHttp
            ? err.message
            : 'Periksa koneksi jaringan Anda lalu coba pindai ulang.',
        };
        setScanResult(errEval);
        scheduleFeedbackClear();
        notifyScanResult(errEval);
      } finally {
        scanningRef.current = false;
      }
    },
    [refreshToday, scheduleFeedbackClear, isPiketGeofenced, picketLocation, notifyScanResult],
  );

  const submitQrTokenRef = useRef(submitQrToken);
  useEffect(() => {
    submitQrTokenRef.current = submitQrToken;
  }, [submitQrToken]);

  // Camera lifecycle ONLY depends on [cameraActive, facingMode] — never restarts on scan or mute toggle
  useEffect(() => {
    if (!cameraActive) {
      return;
    }

    let cancelled = false;
    lastDecodedRef.current = createQrHoldState();
    setCameraError(null);
    setCameraReady(false);

    import('html5-qrcode').then(async ({ Html5Qrcode }) => {
      if (cancelled) return;
      try {
        const instance = new Html5Qrcode('kiosk-qr-reader');
        scannerRef.current = instance;
        await instance.start(
          { facingMode },
          { fps: 10 },
          (decodedText) => {
            const evaluation = evaluateQrCameraFrame(
              lastDecodedRef.current,
              decodedText,
              Date.now(),
              scanningRef.current,
            );
            lastDecodedRef.current = evaluation.nextState;
            if (!evaluation.accept) return;
            void submitQrTokenRef.current(evaluation.token);
          },
          () => {
            // ignore frame decode misses
          },
        );
        if (!cancelled) {
          setCameraReady(true);
        }
      } catch {
        if (!cancelled) {
          setCameraError('Kamera tidak tersedia atau izin kamera ditolak. Gunakan input USB Scanner / manual.');
          setCameraActive(false);
        }
      }
    });

    return () => {
      cancelled = true;
      const active = scannerRef.current;
      scannerRef.current = null;
      if (active) {
        active
          .stop()
          .then(() => active.clear())
          .catch(() => undefined);
      }
    };
  }, [cameraActive, facingMode]);

  // Global USB / Bluetooth Keyboard Wedge capture when unlock modal is closed
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (unlockOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = Date.now();
      if (now - wedgeBufferRef.current.lastKeyAt > 250) {
        wedgeBufferRef.current.text = '';
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        const buffered = wedgeBufferRef.current.text.trim();
        wedgeBufferRef.current.text = '';
        if (buffered.length >= 6) {
          e.preventDefault();
          void submitQrTokenRef.current(buffered);
        }
        return;
      }

      if (e.key.length === 1) {
        wedgeBufferRef.current.text += e.key;
        wedgeBufferRef.current.lastKeyAt = now;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [unlockOpen]);

  const handleLockKiosk = async () => {
    setKioskLocked(true);
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by user agent settings; UI lock still applies
    }
  };

  const handleVerifyUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setVerifyingUnlock(true);
    setUnlockError(null);

    try {
      const res = await postJson<{ ok: boolean; message?: string }>('/api/kiosk/verify-exit', {
        credential: unlockCredential,
      });
      if (res.ok) {
        setKioskLocked(false);
        setUnlockOpen(false);
        setUnlockCredential('');
        if (document.fullscreenElement && document.exitFullscreen) {
          void document.exitFullscreen().catch(() => undefined);
        }
      } else {
        setUnlockError(res.message || 'PIN atau kata sandi tidak sesuai.');
      }
    } catch (err) {
      setUnlockError(
        err instanceof HttpStatusError ? err.message : 'Gagal memverifikasi kredensial.',
      );
    } finally {
      setVerifyingUnlock(false);
    }
  };

  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const studentMap = useMemo(() => new Map(liveStudents.map((s) => [s.id, s])), [liveStudents]);
  const classMap = useMemo(() => new Map(liveClasses.map((c) => [c.id, c])), [liveClasses]);

  const sortedAttendances = useMemo(
    () =>
      sortRows(todayAttendances, logSort, (rec, key) => {
        const isTeacher = rec.attendableType === 'teacher';
        const person = isTeacher ? teacherMap.get(rec.attendableId) : studentMap.get(rec.attendableId);
        switch (key) {
          case 'name':
            return person?.name ?? '';
          case 'role':
            return isTeacher ? 'Guru' : 'Siswa';
          case 'checkIn':
            return rec.checkIn ?? '';
          case 'checkOut':
            return rec.checkOut ?? '';
          case 'status':
            return rec.status;
        }
      }),
    [todayAttendances, logSort, teacherMap, studentMap],
  );

  const renderFeedbackIcon = (tone: ScanEvaluation['tone']) => {
    if (tone === 'ok') return <CheckCircle size={28} weight="fill" aria-hidden="true" />;
    if (tone === 'warn') return <WarningCircle size={28} weight="fill" aria-hidden="true" />;
    if (tone === 'info') return <Info size={28} weight="fill" aria-hidden="true" />;
    return <WarningCircle size={28} weight="fill" aria-hidden="true" />;
  };

  const kioskExtraControls = (
    <>
      <button
        type="button"
        className="btn btn-icon-only btn-sm"
        onClick={() => {
          const nextMuted = !muted;
          if (nextMuted) {
            stopScanSpeech();
          } else {
            unlockScanAudio();
            unlockScanSpeech();
          }
          setMuted(nextMuted);
        }}
        aria-label={muted ? 'Aktifkan suara beep' : 'Bisukan suara beep'}
        title={muted ? 'Suara dibisukan' : 'Suara aktif'}
      >
        <md-ripple />
        {muted ? <SpeakerSlash size={16} className="icon-amber" aria-hidden="true" /> : <SpeakerHigh size={16} className="icon-violet" aria-hidden="true" />}
      </button>

      {!kioskLocked && (
        <button
          type="button"
          className="btn btn-tonal btn-icon-only btn-sm"
          onClick={() => {
            unlockAudioFeedback();
            void handleLockKiosk();
          }}
          aria-label="Kunci Pemindai QR"
          title="Kunci Pemindai QR"
        >
          <md-ripple />
          <LockKey size={16} className="icon-amber" aria-hidden="true" />
        </button>
      )}
    </>
  );

  return (
    <>
      <Head title="Pemindai QR" />

      <div className="kiosk-stage">
        <div className="page-header">
          <div>
            <h1 className="page-title">Pemindai QR</h1>
            <p className="page-subtitle">Pindai kartu QR untuk mencatat kehadiran masuk dan pulang.</p>
          </div>
          <TopbarLiveStatus isOnline={isOnline} fallbackInPlace>
            {kioskExtraControls}
          </TopbarLiveStatus>
        </div>

        {!isOnline && (
          <div className="feedback-card" data-tone="err" role="alert">
            <WifiSlash size={20} weight="fill" aria-hidden="true" />
            <span>Koneksi jaringan terputus. Pemindaian tidak dapat disimpan sampai jaringan kembali pulih.</span>
          </div>
        )}

        {isPiketGeofenced && (
          <div
            className="feedback-card kiosk-location-banner"
            data-tone={picketLocation.status === 'ready' ? 'ok' : picketLocation.status === 'checking' ? 'info' : 'warn'}
            role="status"
          >
            <div className="kiosk-location-info">
              <MapPin size={18} weight="fill" aria-hidden="true" />
              <span>
                {picketLocation.status === 'ready'
                  ? `Lokasi terverifikasi (${picketLocation.distanceMeters ?? 0} m dari madrasah).`
                  : picketLocation.status === 'checking'
                    ? 'Memeriksa koordinat GPS madrasah...'
                    : picketLocation.errorMessage || 'Menunggu verifikasi lokasi GPS.'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm kiosk-gps-btn"
              onClick={() => void picketLocation.refreshLocation()}
            >
              Perbarui GPS
            </button>
          </div>
        )}

        <div className="kiosk-grid">
          <section className="kiosk-camera-card" aria-label="Kamera dan Pemindai">
            {cameraError && (
              <div className="feedback-card" data-tone="warn" role="alert">
                <WarningCircle size={20} weight="fill" aria-hidden="true" />
                <span>{cameraError}</span>
              </div>
            )}

            <div className={cameraActive ? `scanner-box is-camera-active${cameraReady ? ' is-camera-ready' : ''}` : 'scanner-box'}>
              {cameraActive ? (
                <>
                  <div id="kiosk-qr-reader" className="scanner-reader" />
                  <div className="scanner-controls">
                    <button
                      type="button"
                      className="btn-icon scanner-control-icon"
                      onClick={() => {
                        unlockAudioFeedback();
                        setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
                      }}
                      aria-label="Ganti kamera depan atau belakang"
                      title={facingMode === 'environment' ? 'Kamera Belakang (klik untuk ganti Depan)' : 'Kamera Depan (klik untuk ganti Belakang)'}
                    >
                      <md-ripple />
                      <CameraRotate size={18} className="icon-blue" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setCameraActive(false)}
                    >
                      <md-ripple />
                      <Camera size={16} aria-hidden="true" />
                      <span>Matikan</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="scanner-idle">
                  <div className="scanner-reticle">
                    <QrCode size={64} weight="duotone" className="icon-violet" aria-hidden="true" />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      unlockAudioFeedback();
                      setCameraActive(true);
                    }}
                  >
                    <md-ripple />
                    <Camera size={16} aria-hidden="true" />
                    <span>Aktifkan</span>
                  </button>
                </div>
              )}
            </div>

            <div className="scan-feedback-overlay" aria-live="polite" aria-atomic="true">
              {scanResult && (
                <div className="feedback-card scan-feedback-card" data-tone={scanResult.tone} role="status">
                  {renderFeedbackIcon(scanResult.tone)}
                  <div className="scan-feedback-content">
                    <div className="scan-feedback-headline">{scanResult.headline}</div>
                    {scanResult.entityName && (
                      <div className="scan-feedback-person">
                        <span className="scan-feedback-name">{scanResult.entityName}</span>
                        {scanResult.entityType && (
                          <span className="scan-feedback-role">
                            {scanResult.entityType === 'teacher' ? 'Guru' : 'Siswa'}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="scan-feedback-message">{scanResult.message}</div>
                    {scanResult.scanTime && (
                      <div className="scan-feedback-time">
                        <Clock size={13} aria-hidden="true" />
                        <span>Pukul {scanResult.scanTime.slice(0, 5)}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="panel-table kiosk-log-card" aria-label="Riwayat Pemindaian Hari Ini">
            <div className="panel-table-head">
              <div>
                <h2 className="panel-table-title">Kehadiran Hari Ini</h2>
                <div className="panel-table-meta">Diperbarui otomatis setiap pemindaian &amp; 15 detik</div>
              </div>
            </div>

            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel kehadiran hari ini">
              <table>
                <thead>
                  <tr>
                    <th scope="col" style={{ inlineSize: '3.25rem' }}>No</th>
                    <th scope="col" className="col-num-center" style={{ inlineSize: '4.25rem' }}>Foto</th>
                    <SortableTh label="Nama" sortKey="name" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '10rem', maxInlineSize: '14rem' }} />
                    <SortableTh label="Peran" sortKey="role" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <SortableTh label="Masuk" sortKey="checkIn" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <SortableTh label="Pulang" sortKey="checkOut" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '6rem' }} />
                    <SortableTh label="Status" sortKey="status" sort={logSort} onToggle={(k) => setLogSort((s) => nextSort(s, k))} style={{ minInlineSize: '7.5rem' }} />
                  </tr>
                </thead>
                <tbody>
                  {sortedAttendances.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        Belum ada pemindaian hari ini.
                      </td>
                    </tr>
                  ) : (
                    sortedAttendances.map((rec, idx) => {
                      const isTeacher = rec.attendableType === 'teacher';
                      const teacher = isTeacher ? teacherMap.get(rec.attendableId) : undefined;
                      const student = !isTeacher ? studentMap.get(rec.attendableId) : undefined;
                      const className = student ? classMap.get(student.classId)?.name ?? '-' : null;
                      const entityName = teacher?.name ?? student?.name ?? `#${rec.attendableId}`;
                      const entityPhotoUrl = teacher?.photoUrl ?? student?.photoUrl;
                      return (
                        <tr key={rec.id}>
                          <td className="num">{idx + 1}</td>
                          <td className="col-num-center col-photo-cell">
                            <EntityAvatar photoUrl={entityPhotoUrl} name={entityName} />
                          </td>
                          <td className="cell-wrap">
                            <div className="cell-two-lines" style={{ fontWeight: 600 }}>
                              {entityName}
                            </div>
                            {className && <div className="cell-sub">{className}</div>}
                          </td>
                          <td>{isTeacher ? 'Guru' : 'Siswa'}</td>
                          <td className="num">{rec.checkIn ?? '-'}</td>
                          <td className="num">{rec.checkOut ?? '-'}</td>
                          <td>
                            <StatusTag status={rec.status} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      <NativeDialog
        open={unlockOpen}
        onClose={() => {
          setUnlockOpen(false);
          setUnlockError(null);
        }}
        title="Buka Kunci Pemindai QR"
        preventLightDismiss
      >
        <form onSubmit={handleVerifyUnlock}>
          <div className="form-stack">
            <p className="cell-sub" style={{ margin: 0 }}>
              Masukkan PIN pemindai atau kata sandi akun Anda untuk keluar dari Mode Pemindai QR.
            </p>
            <div className="field">
              <label htmlFor="kiosk-unlock-cred">PIN Pemindai QR / Kata Sandi</label>
              <input
                id="kiosk-unlock-cred"
                type="password"
                className="control-input"
                placeholder="Masukkan PIN pemindai atau kata sandi"
                value={unlockCredential}
                onChange={(e) => setUnlockCredential(e.target.value)}
                autoComplete="current-password"
                autoFocus
                required
              />
              {unlockError && <span className="error-msg">{unlockError}</span>}
            </div>
          </div>

          <div className="dialog-footer dialog-footer-inline">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setUnlockOpen(false);
                setUnlockError(null);
              }}
            >
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={verifyingUnlock}>
              <md-ripple />
              <span>{verifyingUnlock ? 'Memeriksa...' : 'Buka Kunci'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>
    </>
  );
}
