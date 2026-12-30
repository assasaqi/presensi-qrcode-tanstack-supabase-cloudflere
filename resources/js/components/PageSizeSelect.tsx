export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

interface PageSizeSelectProps {
  id: string;
  value: number;
  onChange: (size: number) => void;
  ariaLabel?: string;
}

export function PageSizeSelect({
  id,
  value,
  onChange,
  ariaLabel = 'Jumlah baris per halaman',
}: PageSizeSelectProps) {
  return (
    <div className="field table-page-size-field">
      <label htmlFor={id} className="visually-hidden">
        {ariaLabel}
      </label>
      <select
        id={id}
        className="control-input table-page-size-select"
        value={String(value)}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {PAGE_SIZE_OPTIONS.map((size) => (
          <option key={size} value={String(size)}>
            {size}
          </option>
        ))}
      </select>
    </div>
  );
}
