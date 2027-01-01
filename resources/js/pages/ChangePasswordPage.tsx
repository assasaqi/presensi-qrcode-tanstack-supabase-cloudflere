import { LockKey, WarningCircle } from '@phosphor-icons/react';
import { FormEvent, useState } from 'react';
import { ToggleField } from '../components/ToggleSwitch';
import { Head, useAppForm, usePage } from '../lib/navigation';
import type { SharedPageProps } from '../types/attendance';

export default function ChangePasswordPage() {
  const { props } = usePage<SharedPageProps>();
  const user = props.auth.user;
  const [showPassword, setShowPassword] = useState(false);
  const { data, setData, post, processing, errors } = useAppForm({
    current_password: '',
    password: '',
    password_confirmation: '',
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    post('/api/account/change-password');
  };

  return (
    <>
      <Head title="Ganti Kata Sandi" />

      <div className="report-page">
        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Ganti Kata Sandi</h1>
            <p className="page-subtitle">
              {user?.mustChangePassword
                ? 'Akun Anda masih memakai kredensial awal. Ganti kata sandi terlebih dahulu sebelum melanjutkan.'
                : 'Perbarui kata sandi akun Anda secara berkala untuk menjaga keamanan.'}
            </p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="panel"
          style={{ maxWidth: '32rem' }}
          aria-label="Form Ganti Kata Sandi"
        >
          <div className="form-stack">
            {user?.mustChangePassword && (
              <div className="feedback-card" data-tone="warn" role="alert">
                <WarningCircle size={18} weight="fill" aria-hidden="true" />
                <span>Demi keamanan, Anda wajib mengganti kata sandi sebelum mengakses menu lain.</span>
              </div>
            )}

            <div className="field">
              <label htmlFor="cp-current">Kata Sandi Saat Ini</label>
              <input
                id="cp-current"
                type={showPassword ? 'text' : 'password'}
                className="control-input"
                value={data.current_password}
                onChange={(e) => setData('current_password', e.target.value)}
                autoComplete="current-password"
                required
              />
              {errors.current_password && <span className="error-msg">{errors.current_password}</span>}
            </div>

            <div className="field">
              <label htmlFor="cp-new">Kata Sandi Baru (min. 8 karakter)</label>
              <input
                id="cp-new"
                type={showPassword ? 'text' : 'password'}
                className="control-input"
                value={data.password}
                onChange={(e) => setData('password', e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
              {errors.password && <span className="error-msg">{errors.password}</span>}
            </div>

            <div className="field">
              <label htmlFor="cp-confirm">Konfirmasi Kata Sandi Baru</label>
              <input
                id="cp-confirm"
                type={showPassword ? 'text' : 'password'}
                className="control-input"
                value={data.password_confirmation}
                onChange={(e) => setData('password_confirmation', e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
              />
              {errors.password_confirmation && (
                <span className="error-msg">{errors.password_confirmation}</span>
              )}
            </div>

            <ToggleField
              label="Tampilkan kata sandi"
              checked={showPassword}
              onChange={setShowPassword}
            />

            {errors.error && <span className="error-msg">{errors.error}</span>}

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={processing}>
                <LockKey size={16} aria-hidden="true" />
                <span>{processing ? 'Menyimpan...' : 'Simpan Kata Sandi'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}
