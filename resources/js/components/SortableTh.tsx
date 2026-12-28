import { ArrowsDownUp, CaretDown, CaretUp } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { ActivitySortDir, ActivitySortKey } from '../services/activitySort';

export type SortState<TKey extends string = ActivitySortKey> = {
  key: TKey;
  dir: ActivitySortDir;
} | null;

export type SortValue = string | number | boolean | null | undefined;

export function nextSort<TKey extends string>(
  current: SortState<TKey>,
  key: TKey,
): SortState<TKey> {
  if (!current || current.key !== key) return { key, dir: 'asc' };
  if (current.dir === 'asc') return { key, dir: 'desc' };
  return null;
}

export function sortRows<T, TKey extends string>(
  rows: readonly T[],
  sort: SortState<TKey>,
  getValue: (row: T, key: TKey) => SortValue,
): T[] {
  if (!sort) return rows as T[];
  const factor = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = getValue(a, sort.key);
    const bv = getValue(b, sort.key);
    const aEmpty = av === null || av === undefined || av === '';
    const bEmpty = bv === null || bv === undefined || bv === '';
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (typeof av === 'number' && typeof bv === 'number') {
      return factor * (av - bv);
    }
    if (typeof av === 'boolean' && typeof bv === 'boolean') {
      return factor * (Number(av) - Number(bv));
    }
    return factor * String(av).localeCompare(String(bv), 'id', { numeric: true, sensitivity: 'base' });
  });
}

interface SortableThProps<TKey extends string = ActivitySortKey> {
  label: string;
  sortKey: TKey;
  sort: SortState<TKey>;
  onToggle: (key: TKey) => void;
  className?: string;
  style?: CSSProperties;
}

export function SortableTh<TKey extends string = ActivitySortKey>({
  label,
  sortKey,
  sort,
  onToggle,
  className,
  style,
}: SortableThProps<TKey>) {
  const active = sort?.key === sortKey;
  const ariaSort = !active ? 'none' : sort?.dir === 'asc' ? 'ascending' : 'descending';

  return (
    <th scope="col" className={className} style={style} aria-sort={ariaSort}>
      <button
        type="button"
        className="sort-header-btn no-print"
        data-active={active ? 'true' : 'false'}
        onClick={() => onToggle(sortKey)}
        title={`Urutkan berdasarkan ${label}`}
      >
        <span>{label}</span>
        {active ? (
          sort?.dir === 'asc' ? (
            <CaretUp size={12} weight="bold" className="sort-header-icon" aria-hidden="true" />
          ) : (
            <CaretDown size={12} weight="bold" className="sort-header-icon" aria-hidden="true" />
          )
        ) : (
          <ArrowsDownUp size={12} className="sort-header-icon" aria-hidden="true" />
        )}
      </button>
      <span className="sort-header-print-label">{label}</span>
    </th>
  );
}
