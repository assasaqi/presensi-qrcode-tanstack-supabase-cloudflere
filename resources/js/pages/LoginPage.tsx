import { ArrowRight, Eye, EyeSlash, SignIn } from '@phosphor-icons/react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import brandLogoVertical from '../../images/logo-presensiqr-vertical.webp';
import { Head, useAppForm, usePage } from '../lib/navigation';
import { SharedPageProps } from '../types/attendance';

declare global {
  interface TurnstileApi {
    ready?: (cb: () => void) => void;
    render: (
      container: HTMLElement,
      params: {
        sitekey: string;
        action?: string;
        theme?: 'light' | 'dark' | 'auto';
        language?: string;
        callback: (token: string) => void;
        'expired-callback'?: () => void;
        'error-callback'?: () => void;
      },
    ) => string | undefined;
    reset: (widgetId?: string) => void;
    remove: (widgetId?: string) => void;
  }

  interface Window {
    turnstile?: TurnstileApi;
    __presensiTurnstileOnLoad?: () => void;
  }
}

export default function LoginPage() {
  const { props } = usePage<SharedPageProps>();
  const appVersion = props.appRelease?.version;
  const schoolLogoUrl = props.schoolSetting?.logoUrl ?? null;
  const schoolName = props.schoolSetting?.name || 'Logo Lembaga';
  const turnstileEnabled = Boolean(props.schoolSetting?.recaptchaActive);
  const turnstileSiteKey = props.schoolSetting?.recaptchaSiteKey ?? '';

  const { data, setData, post, processing, errors } = useAppForm({
    username: '',
    password: '',
    recaptcha_token: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileLoadError, setTurnstileLoadError] = useState<string | null>(null);
  const turnstileBoxRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!turnstileEnabled || !turnstileSiteKey) {
      turnstileWidgetIdRef.current = null;
      setTurnstileLoadError(null);
      return;
    }

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled) return;
      const container = turnstileBoxRef.current;
      const turnstile = window.turnstile;
      if (!container || !turnstile?.render || turnstileWidgetIdRef.current !== null) return;

      container.innerHTML = '';
      try {
        setTurnstileLoadError(null);
        const widgetId = turnstile.render(container, {
          sitekey: turnstileSiteKey,
          action: 'login',
          theme: 'light',
          language: 'id',
          callback: (token: string) => setData('recaptcha_token', token),
          'expired-callback': () => setData('recaptcha_token', ''),
          'error-callback': () => setData('recaptcha_token', ''),
        });
        turnstileWidgetIdRef.current = widgetId ?? null;
      } catch {
        setTurnstileLoadError(
          'Widget Cloudflare Turnstile gagal dirender. Periksa Site Key dan domain terdaftar.',
        );
      }
    };

    window.__presensiTurnstileOnLoad = mountWidget;

    if (window.turnstile?.render) {
      mountWidget();
    } else if (window.turnstile?.ready) {
      window.turnstile.ready(mountWidget);
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]',
      );
      if (!existingScript) {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__presensiTurnstileOnLoad';
        script.async = true;
        script.defer = true;
        script.onerror = () => {
          if (!cancelled) {
            setTurnstileLoadError(
              'Skrip Cloudflare Turnstile tidak dapat dimuat. Periksa koneksi internet atau pemblokir iklan.',
            );
          }
        };
        document.head.appendChild(script);
      } else {
        existingScript.addEventListener('load', mountWidget, { once: true });
      }
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current !== null && window.turnstile?.remove) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // abaikan galat cleanup widget
        }
      }
      turnstileWidgetIdRef.current = null;
      if (window.__presensiTurnstileOnLoad === mountWidget) {
        delete window.__presensiTurnstileOnLoad;
      }
    };
  }, [turnstileEnabled, turnstileSiteKey, setData]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    post('/api/login', {
      onError: () => {
        if (turnstileWidgetIdRef.current !== null && window.turnstile?.reset) {
          window.turnstile.reset(turnstileWidgetIdRef.current);
          setData('recaptcha_token', '');
        }
      },
    });
  };

  return (
    <div className="login-frame">
      <Head title="Masuk" />

      <main className="login-shell" aria-label="Halaman Masuk">
        <div className="login-header">
          <div className={`login-brand${schoolLogoUrl ? ' login-brand-pair' : ''}`}>
            <img
              src={brandLogoVertical}
              alt="PresensiQR"
              className="login-brand-logo"
              width={512}
              height={512}
            />
            {schoolLogoUrl && (
              <img
                src={schoolLogoUrl}
                alt={`Logo ${schoolName}`}
                className="login-brand-school-logo"
              />
            )}
          </div>

          <h1 className="login-hero-title">Masuk</h1>
        </div>

        <form onSubmit={handleSubmit} className="login-form">
          <div className="field">
            <label htmlFor="login-username">PegID / Nama Pengguna</label>
            <input
              id="login-username"
              type="text"
              className="control-input"
              placeholder="Masukkan PegID atau nama pengguna"
              value={data.username}
              onChange={(e) => setData('username', e.target.value)}
              autoComplete="username"
              required
            />
            {errors.username && <span className="error-msg">{errors.username}</span>}
          </div>

          <div className="field">
            <label htmlFor="login-password">Kata Sandi</label>
            <div className="password-wrap">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                className="control-input"
                placeholder="Masukkan kata sandi"
                value={data.password}
                onChange={(e) => setData('password', e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
              >
                {showPassword ? <EyeSlash size={18} className="icon-indigo" /> : <Eye size={18} className="icon-indigo" />}
              </button>
            </div>
            {errors.password && <span className="error-msg">{errors.password}</span>}
          </div>

          {turnstileEnabled && turnstileSiteKey && (
            <div className="field login-recaptcha-field">
              <div ref={turnstileBoxRef} className="login-recaptcha-box" />
              {turnstileLoadError && <span className="error-msg">{turnstileLoadError}</span>}
              {errors.recaptcha_token && <span className="error-msg">{errors.recaptcha_token}</span>}
            </div>
          )}

          <button type="submit" className="btn btn-primary login-submit-btn" disabled={processing}>
            <SignIn size={18} aria-hidden="true" />
            <span>{processing ? 'Memverifikasi...' : 'Masuk'}</span>
          </button>
        </form>
      </main>

      <footer className="login-footer">
        <span>&copy; RASMANTECH 2026</span>
        {appVersion && (
          <>
            <ArrowRight size={12} weight="bold" aria-hidden="true" />
            <span className="num">v{appVersion}</span>
          </>
        )}
      </footer>
    </div>
  );
}
