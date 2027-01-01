import { ReactNode } from 'react';

interface ToggleFieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** Baris label + saklar On/Off tanpa teks status di samping saklar. */
export function ToggleField({
  checked,
  onChange,
  label,
  disabled = false,
  className,
}: ToggleFieldProps) {
  return (
    <label className={`setting-toggle${className ? ` ${className}` : ''}`}>
      <span className="setting-toggle-text">{label}</span>
      <span className="setting-toggle-switch">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="setting-toggle-track" aria-hidden="true" />
      </span>
    </label>
  );
}

interface StatusSwitchProps {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Teks aksesibilitas; tidak ditampilkan di layar. */
  ariaLabel: string;
  title?: string;
  className?: string;
}

/** Saklar status Aktif/Nonaktif tanpa teks di layar untuk tabel dan toolbar. */
export function StatusSwitch({
  checked,
  onChange,
  disabled = false,
  ariaLabel,
  title,
  className,
}: StatusSwitchProps) {
  const isDisabled = disabled || !onChange;
  return (
    <label
      className={`status-switch${checked ? ' is-on' : ''}${isDisabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
      title={title}
    >
      <span className="setting-toggle-switch">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={isDisabled}
          aria-label={ariaLabel}
          aria-checked={checked}
          onChange={(e) => onChange?.(e.target.checked)}
        />
        <span className="setting-toggle-track" aria-hidden="true" />
      </span>
    </label>
  );
}
