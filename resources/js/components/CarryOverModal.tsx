import { ClockCounterClockwise } from '@phosphor-icons/react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { NativeDialog } from './NativeDialog';
import { apiRequest } from '../lib/api';
import { useAppNavigation } from '../lib/navigation';
import { AcademicYear } from '../types/attendance';

export type CarryOverScope =
  | 'classes'
  | 'students'
  | 'teaching_schedules'
  | 'picket_schedules';

interface PreviewClassItem {
  id: number;
  name: string;
  level: string;
  homeroomTeacherName: string | null;
  studentCount: number;
  alreadyExists: boolean;
}

interface PreviewStudentItem {
  id: number;
  name: string;
  nisn: string | null;
  nis: string | null;
  gender: 'L' | 'P';
  classId: number;
  className: string;
  isActive: boolean;
  alreadyExists: boolean;
}

interface PreviewTeachingItem {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherActive: boolean;
  dayOfWeek: number;
  dayLabel: string;
  mapel: string;
  kelas: string;
  jamKe: string;
  alreadyExists: boolean;
}

interface PreviewPicketItem {
  id: number;
  teacherId: number;
  teacherName: string;
  teacherActive: boolean;
  dayOfWeek: number;
  dayLabel: string;
  jamMasuk: string;
  jamPulang: string;
  kegiatan: string;
  alreadyExists: boolean;
}

interface PreviewResponse {
  scope: CarryOverScope;
  sourceClasses?: Array<{ id: number; name: string; level: string; studentCount: number }>;
  targetClasses?: Array<{ id: number; name: string; level: string }>;
  items: Array<
    PreviewClassItem | PreviewStudentItem | PreviewTeachingItem | PreviewPicketItem
  >;
}

const SCOPE_META: Record<
  CarryOverScope,
  { title: string; endpoint: string; unit: string }
> = {
  classes: {
    title: 'Tarik Data Kelas',
    endpoint: '/classes/carry-over',
    unit: 'kelas',
  },
  students: {
    title: 'Tarik Data Siswa',
    endpoint: '/students/carry-over',
    unit: 'siswa',
  },
  teaching_schedules: {
    title: 'Tarik Jadwal Mengajar',
    endpoint: '/teaching-schedules/carry-over',
    unit: 'jadwal',
  },
  picket_schedules: {
    title: 'Tarik Jadwal Piket',
    endpoint: '/picket-schedules/carry-over',
    unit: 'jadwal piket',
  },
};

export interface CarryOverModalProps {
  open: boolean;
  onClose: () => void;
  scope: CarryOverScope;
  academicYears: AcademicYear[];
  activeAcademicYear: AcademicYear | null;
}

function compareAcademicYearPeriods(
  a: Pick<AcademicYear, 'id' | 'name' | 'semester' | 'startDate'>,
  b: Pick<AcademicYear, 'id' | 'name' | 'semester' | 'startDate'>,
): number {
  const yearA = /^(\d{4})/.exec(a.name.trim());
  const yearB = /^(\d{4})/.exec(b.name.trim());
  if (yearA && yearB) {
    const keyA = Number(yearA[1]) * 10 + (a.semester === 'genap' ? 2 : 1);
    const keyB = Number(yearB[1]) * 10 + (b.semester === 'genap' ? 2 : 1);
    if (keyA !== keyB) return keyA - keyB;
  }
  const byDate = a.startDate.localeCompare(b.startDate);
  if (byDate !== 0) return byDate;
  return a.id - b.id;
}

export function CarryOverModal({
  open,
  onClose,
  scope,
  academicYears,
  activeAcademicYear,
}: CarryOverModalProps) {
  const { mutate } = useAppNavigation();
  const meta = SCOPE_META[scope];

  const sourceYears = useMemo(() => {
    const list = activeAcademicYear
      ? academicYears.filter(
          (y) =>
            y.id !== activeAcademicYear.id &&
            compareAcademicYearPeriods(y, activeAcademicYear) < 0,
        )
      : academicYears;
    return [...list].sort((a, b) => compareAcademicYearPeriods(b, a));
  }, [academicYears, activeAcademicYear]);

  const [sourceYearId, setSourceYearId] = useState<string>('');
  const [sourceClassId, setSourceClassId] = useState<string>('all');
  const [targetClassId, setTargetClassId] = useState<string>('auto');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSearch('');
    setSourceClassId('all');
    setTargetClassId('auto');
    if (sourceYears.length > 0) {
      const stillValid = sourceYears.some((y) => String(y.id) === sourceYearId);
      if (!stillValid) setSourceYearId(String(sourceYears[0].id));
    } else {
      setSourceYearId('');
    }
  }, [open, sourceYears]);

  useEffect(() => {
    if (!open || !sourceYearId) {
      setPreview(null);
      setSelectedIds([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    apiRequest<PreviewResponse>(
      `/api/carry-over/preview?source_year_id=${encodeURIComponent(sourceYearId)}&scope=${encodeURIComponent(scope)}`,
    )
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        setSelectedIds(res.items.filter((i) => !i.alreadyExists).map((i) => i.id));
      })
      .catch((err) => {
        if (cancelled) return;
        setPreview(null);
        setSelectedIds([]);
        setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat data.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sourceYearId, scope]);

  const filteredItems = useMemo(() => {
    const items = preview?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (scope === 'students' && sourceClassId !== 'all') {
        const st = item as PreviewStudentItem;
        if (String(st.classId) !== sourceClassId) return false;
      }
      if (!q) return true;
      return JSON.stringify(item).toLowerCase().includes(q);
    });
  }, [preview, scope, sourceClassId, search]);

  useEffect(() => {
    if (scope !== 'students' || !preview) return;
    setSelectedIds(
      filteredItems.filter((i) => !i.alreadyExists).map((i) => i.id),
    );
  }, [scope, sourceClassId]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleSelectable = useMemo(
    () => filteredItems.filter((i) => !i.alreadyExists),
    [filteredItems],
  );
  const allVisibleSelected =
    visibleSelectable.length > 0 && visibleSelectable.every((i) => selectedSet.has(i.id));

  const toggleItem = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const remove = new Set(visibleSelectable.map((i) => i.id));
      setSelectedIds((prev) => prev.filter((id) => !remove.has(id)));
      return;
    }
    const next = new Set(selectedIds);
    for (const item of visibleSelectable) next.add(item.id);
    setSelectedIds(Array.from(next));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!sourceYearId || selectedIds.length === 0) return;

    const payload: Record<string, unknown> = {
      source_year_id: Number(sourceYearId),
    };
    if (scope === 'classes') payload.class_ids = selectedIds;
    else if (scope === 'students') {
      payload.student_ids = selectedIds;
      if (sourceClassId !== 'all') payload.source_class_id = Number(sourceClassId);
      payload.target_class_id = targetClassId;
    } else if (scope === 'teaching_schedules') {
      payload.schedule_ids = selectedIds;
    } else {
      payload.picket_ids = selectedIds;
    }

    setSubmitting(true);
    setErrorMsg(null);
    void mutate('POST', meta.endpoint, payload, {
      onSuccess: () => {
        setSubmitting(false);
        onClose();
      },
      onError: (errs) => {
        setSubmitting(false);
        const firstErr = Object.values(errs)[0];
        setErrorMsg(firstErr || 'Gagal menarik data.');
      },
    });
  };

  const hasSourceData = (preview?.items.length ?? 0) > 0;

  return (
    <NativeDialog open={open} onClose={onClose} title={meta.title}>
      <form onSubmit={handleSubmit}>
        <div className="form-stack carry-over-body">
          {sourceYears.length === 0 ? (
            <p className="cell-sub" style={{ margin: 0 }}>
              Belum ada periode tahun ajaran sebelumnya yang tersedia.
            </p>
          ) : (
            <>
              <div className="field">
                <label htmlFor="carry-source-year">Dari Periode</label>
                <select
                  id="carry-source-year"
                  className="control-input"
                  value={sourceYearId}
                  onChange={(e) => setSourceYearId(e.target.value)}
                >
                  {sourceYears.map((y) => (
                    <option key={y.id} value={String(y.id)}>
                      {y.name} ({y.semester === 'genap' ? 'Genap' : 'Ganjil'})
                    </option>
                  ))}
                </select>
              </div>

              {loading ? (
                <p className="cell-sub" style={{ margin: 0, paddingBlock: '0.5rem' }}>
                  Memuat data...
                </p>
              ) : !hasSourceData ? (
                <p className="cell-sub" style={{ margin: 0, paddingBlock: '0.5rem' }}>
                  Tidak ada data {meta.unit} pada periode ini.
                </p>
              ) : (
                <>
                  {scope === 'students' && (
                    <div className="grid-2">
                      <div className="field">
                        <label htmlFor="carry-source-class">Kelas Asal</label>
                        <select
                          id="carry-source-class"
                          className="control-input"
                          value={sourceClassId}
                          onChange={(e) => setSourceClassId(e.target.value)}
                        >
                          <option value="all">Semua Kelas</option>
                          {(preview?.sourceClasses ?? []).map((c) => (
                            <option key={c.id} value={String(c.id)}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="field">
                        <label htmlFor="carry-target-class">Kelas Tujuan</label>
                        <select
                          id="carry-target-class"
                          className="control-input"
                          value={targetClassId}
                          onChange={(e) => setTargetClassId(e.target.value)}
                        >
                          <option value="auto">Sesuai nama kelas</option>
                          {(preview?.targetClasses ?? []).map((c) => (
                            <option key={c.id} value={String(c.id)}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div className="carry-over-toolbar">
                    <input
                      type="search"
                      className="control-input"
                      placeholder="Cari..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={toggleSelectAllVisible}
                      disabled={visibleSelectable.length === 0}
                    >
                      {allVisibleSelected ? 'Kosongkan' : 'Pilih Semua'}
                    </button>
                  </div>

                  <div className="carry-over-list" role="region" aria-label={`Daftar ${meta.unit}`}>
                    {filteredItems.length === 0 ? (
                      <p className="cell-sub" style={{ padding: '0.75rem', margin: 0, textAlign: 'center' }}>
                        Tidak ada yang cocok.
                      </p>
                    ) : (
                      filteredItems.map((item) => {
                        const disabled = item.alreadyExists;
                        const checked = !disabled && selectedSet.has(item.id);
                        let title = '';
                        let sub = '';

                        if (scope === 'classes') {
                          const c = item as PreviewClassItem;
                          title = c.name;
                          sub = `Tingkat ${c.level}${c.studentCount > 0 ? ` · ${c.studentCount} siswa` : ''}`;
                        } else if (scope === 'students') {
                          const s = item as PreviewStudentItem;
                          title = s.name;
                          sub = `${s.className}${s.nisn ? ` · ${s.nisn}` : ''}`;
                        } else if (scope === 'teaching_schedules') {
                          const sch = item as PreviewTeachingItem;
                          title = `${sch.dayLabel} · ${sch.mapel} (${sch.kelas})`;
                          sub = `${sch.teacherName} · ${sch.jamKe}`;
                        } else {
                          const p = item as PreviewPicketItem;
                          title = `${p.dayLabel} · ${p.teacherName}`;
                          sub = p.jamMasuk && p.jamPulang ? `${p.jamMasuk}–${p.jamPulang}` : 'Sesuai aturan jam';
                        }

                        return (
                          <label
                            key={item.id}
                            className={`carry-over-item${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => toggleItem(item.id)}
                            />
                            <div className="carry-over-item-text">
                              <span className="carry-over-item-title">{title}</span>
                              <span className="carry-over-item-sub">{sub}</span>
                            </div>
                            {disabled && (
                              <span className="status-tag" data-tone="neutral">
                                Sudah ada
                              </span>
                            )}
                          </label>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {errorMsg && (
            <div className="error-msg" style={{ margin: 0 }}>
              {errorMsg}
            </div>
          )}
        </div>

        <div className="dialog-footer dialog-footer-inline">
          <button type="button" className="btn" onClick={onClose}>
            Batal
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || loading || sourceYears.length === 0 || selectedIds.length === 0}
          >
            <ClockCounterClockwise size={16} aria-hidden="true" />
            <span>{submitting ? 'Menarik...' : `Tarik (${selectedIds.length})`}</span>
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
