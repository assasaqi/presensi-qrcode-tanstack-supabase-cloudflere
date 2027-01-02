import { PencilSimple, Plus, Printer, Trash } from '@phosphor-icons/react';
import { FormEvent, useMemo, useState } from 'react';
import { sortSubjectsByRegulation } from '../../../shared/subjectOrder';
import { useAppForm as useForm, useAppNavigation } from '../lib/navigation';
import { setFlashMessage } from '../lib/queryClient';
import { getTodayIso } from '../services/date';
import { SchoolSettings, Subject } from '../types/attendance';
import { NativeDialog } from './NativeDialog';
import { DEFAULT_PAGE_SIZE, PageSizeSelect } from './PageSizeSelect';
import { PrintReportFooter, PrintReportHeader } from './PrintReportHeader';
import { RowActionMenu } from './RowActionMenu';
import { SortableTh, nextSort, sortRows, type SortState } from './SortableTh';
import { StatusSwitch } from './ToggleSwitch';

const CURRICULUM_OPTIONS = [
  'Kurikulum Merdeka',
  'Kurikulum Berbasis Cinta (KBC)',
] as const;

const SUBJECT_GROUP_OPTIONS = ['Umum', 'Agama', 'Pilihan', 'Muatan Lokal', 'Layanan', 'Wajib'] as const;
const SUBJECT_MAJOR_OPTIONS = ['UMUM', 'IPA', 'IPS', 'Keagamaan'] as const;

const formatCurriculumLabel = (name: string): string =>
  name.replace(/\s*\([A-Za-z0-9]{2,8}\)\s*$/g, '').trim() || name;

interface SubjectsPanelProps {
  subjects: Subject[];
  schoolSetting?: SchoolSettings | null;
  showHeading?: boolean;
}

export function SubjectsPanel({ subjects, schoolSetting, showHeading = true }: SubjectsPanelProps) {
  const { mutate } = useAppNavigation();
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);
  const [activatingCurriculum, setActivatingCurriculum] = useState(false);

  const curriculumFilterOptions = useMemo(() => {
    const set = new Set<string>(CURRICULUM_OPTIONS);
    for (const s of subjects) {
      if (s.curriculum) set.add(s.curriculum);
    }
    return Array.from(set);
  }, [subjects]);

  const activeCurriculum = useMemo(() => {
    const saved = schoolSetting?.activeCurriculum?.trim();
    if (saved) return saved;
    if (curriculumFilterOptions.includes('Kurikulum Berbasis Cinta (KBC)')) {
      return 'Kurikulum Berbasis Cinta (KBC)';
    }
    return curriculumFilterOptions[0] ?? 'Kurikulum Merdeka';
  }, [schoolSetting?.activeCurriculum, curriculumFilterOptions]);

  const [subjectCurriculum, setSubjectCurriculum] = useState<string>(activeCurriculum);
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectPageSize, setSubjectPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [subjectSort, setSubjectSort] = useState<SortState<'name' | 'groupName' | 'major' | 'jjm'>>(null);

  const subjectForm = useForm({
    curriculum: activeCurriculum,
    name: '',
    group_name: 'Umum',
    major: 'UMUM',
    jjm: '2',
  });

  const groupOptions = useMemo(() => {
    const set = new Set<string>(SUBJECT_GROUP_OPTIONS);
    for (const s of subjects) {
      if (s.groupName) set.add(s.groupName);
    }
    if (subjectForm.data.group_name) set.add(subjectForm.data.group_name);
    return Array.from(set);
  }, [subjects, subjectForm.data.group_name]);

  const majorOptions = useMemo(() => {
    const set = new Set<string>(SUBJECT_MAJOR_OPTIONS);
    for (const s of subjects) {
      if (s.major) set.add(s.major);
    }
    if (subjectForm.data.major) set.add(subjectForm.data.major);
    return Array.from(set);
  }, [subjects, subjectForm.data.major]);

  const isSelectedActive = subjectCurriculum === activeCurriculum;

  const activateSelectedCurriculum = () => {
    if (isSelectedActive || activatingCurriculum) return;
    setActivatingCurriculum(true);
    void mutate(
      'PUT',
      '/settings/school',
      {
        section: 'curriculum',
        active_curriculum: subjectCurriculum,
      },
      {
        preserveScroll: true,
        onError: (errs) => {
          const msg =
            errs.active_curriculum ||
            errs.section ||
            errs.error ||
            Object.values(errs)[0] ||
            'Gagal mengaktifkan kurikulum. Pastikan kolom active_curriculum sudah ada di database dan server backend sudah diperbarui.';
          setFlashMessage({ error: msg });
        },
        onFinish: () => setActivatingCurriculum(false),
      },
    );
  };

  const filteredSubjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    const matched = subjects.filter((s) => {
      if (s.curriculum !== subjectCurriculum) return false;
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !s.groupName.toLowerCase().includes(q) &&
        !s.major.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return sortRows(sortSubjectsByRegulation(matched), subjectSort, (s, key) => {
      switch (key) {
        case 'name':
          return s.name;
        case 'groupName':
          return s.groupName;
        case 'major':
          return s.major;
        case 'jjm':
          return s.jjm;
      }
    });
  }, [subjects, subjectCurriculum, subjectSearch, subjectSort]);

  const openSubjectCreate = () => {
    setEditingSubject(null);
    subjectForm.setData({
      curriculum: subjectCurriculum,
      name: '',
      group_name: 'Umum',
      major: 'UMUM',
      jjm: '2',
    });
    subjectForm.clearErrors();
    setSubjectModalOpen(true);
  };

  const openSubjectEdit = (subject: Subject) => {
    setEditingSubject(subject);
    subjectForm.setData({
      curriculum: subject.curriculum,
      name: subject.name,
      group_name: subject.groupName,
      major: subject.major,
      jjm: String(subject.jjm),
    });
    subjectForm.clearErrors();
    setSubjectModalOpen(true);
  };

  const submitSubject = (e: FormEvent) => {
    e.preventDefault();
    if (editingSubject) {
      subjectForm.put(`/subjects/${editingSubject.id}`, {
        preserveScroll: true,
        onSuccess: () => setSubjectModalOpen(false),
      });
    } else {
      subjectForm.post('/subjects', {
        preserveScroll: true,
        onSuccess: () => setSubjectModalOpen(false),
      });
    }
  };

  return (
    <>
      <PrintReportHeader
        schoolSetting={schoolSetting}
        title="Daftar Mata Pelajaran"
        subtitle={`${formatCurriculumLabel(subjectCurriculum)} · ${filteredSubjects.length} mata pelajaran`}
      />

      <section className="panel-table" aria-label="Daftar Mata Pelajaran">
        <div className="panel-table-head subject-panel-head no-print">
          <div className="subject-head-top">
            {showHeading && (
              <div>
                <h2 className="panel-table-title">Mata Pelajaran</h2>
                <div className="panel-table-meta">
                  Kelola daftar mata pelajaran dan kelompoknya per kurikulum
                </div>
              </div>
            )}
            <div className="page-actions panel-table-actions no-print">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => window.print()}
                disabled={filteredSubjects.length === 0}
              >
                <Printer size={16} className="icon-indigo" aria-hidden="true" />
                <span>Cetak</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openSubjectCreate}
              >
                <Plus size={16} aria-hidden="true" />
                <span>Tambah</span>
              </button>
            </div>
          </div>

          <div className="subject-toolbar">
            <div className="subject-toolbar-left">
              <div className="field subject-curriculum-field">
                <label htmlFor="subject-curriculum" className="visually-hidden">
                  Kurikulum
                </label>
                <select
                  id="subject-curriculum"
                  className="control-input"
                  value={subjectCurriculum}
                  onChange={(e) => setSubjectCurriculum(e.target.value)}
                >
                  {curriculumFilterOptions.map((cur) => {
                    const label = formatCurriculumLabel(cur);
                    return (
                      <option key={cur} value={cur}>
                        {cur === activeCurriculum ? `${label} (Aktif)` : label}
                      </option>
                    );
                  })}
                </select>
              </div>
              <StatusSwitch
                checked={isSelectedActive}
                disabled={activatingCurriculum}
                ariaLabel={`Kurikulum ${subjectCurriculum} aktif`}
                title={
                  isSelectedActive
                    ? `${subjectCurriculum} sedang aktif`
                    : `Aktifkan ${subjectCurriculum}`
                }
                onChange={(next) => {
                  if (next) activateSelectedCurriculum();
                }}
              />
              <div className="subject-per-page">
                <PageSizeSelect
                  id="subject-page-size"
                  value={subjectPageSize}
                  onChange={setSubjectPageSize}
                />
              </div>
            </div>

            <search className="field filter-search subject-search">
              <label htmlFor="subject-search" className="visually-hidden">
                Cari mapel atau kelompok
              </label>
              <input
                id="subject-search"
                type="search"
                className="control-input"
                placeholder="Cari mapel atau kelompok..."
                value={subjectSearch}
                onChange={(e) => setSubjectSearch(e.target.value)}
              />
            </search>
          </div>
        </div>

        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Tabel Mata Pelajaran">
          <table className="report-table subject-data-table">
            <thead>
              <tr>
                <th scope="col" style={{ inlineSize: '4rem', textAlign: 'center' }}>
                  Nomor
                </th>
                <SortableTh
                  label="Mata Pelajaran"
                  sortKey="name"
                  sort={subjectSort}
                  onToggle={(k) => setSubjectSort((s) => nextSort(s, k))}
                  style={{ minInlineSize: '14rem' }}
                />
                <SortableTh
                  label="Kelompok"
                  sortKey="groupName"
                  sort={subjectSort}
                  onToggle={(k) => setSubjectSort((s) => nextSort(s, k))}
                  style={{ minInlineSize: '8.5rem' }}
                />
                <SortableTh
                  label="Jurusan"
                  sortKey="major"
                  sort={subjectSort}
                  onToggle={(k) => setSubjectSort((s) => nextSort(s, k))}
                  style={{ minInlineSize: '8rem' }}
                />
                <SortableTh
                  label="JJM"
                  sortKey="jjm"
                  sort={subjectSort}
                  onToggle={(k) => setSubjectSort((s) => nextSort(s, k))}
                  className="col-num-center"
                  style={{ inlineSize: '5.5rem' }}
                />
                <th scope="col" className="col-num-right no-print" style={{ inlineSize: '5rem' }}>
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredSubjects.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '1.5rem' }}>
                    Belum ada data mata pelajaran yang cocok.
                  </td>
                </tr>
              ) : (
                filteredSubjects.map((subject, idx) => {
                  const isOutsidePage = idx >= subjectPageSize;
                  return (
                    <tr key={subject.id} className={isOutsidePage ? 'print-only-row' : undefined}>
                      <td className="num" style={{ textAlign: 'center' }}>
                        {idx + 1}
                      </td>
                      <td className="cell-wrap" style={{ fontWeight: 500 }}>
                        <span className="cell-two-lines" title={subject.name}>
                          {subject.name}
                        </span>
                      </td>
                      <td className="cell-wrap">
                        <span className="cell-two-lines" title={subject.groupName}>
                          {subject.groupName}
                        </span>
                      </td>
                      <td className="cell-wrap">
                        <span className="cell-two-lines" title={subject.major}>
                          {subject.major}
                        </span>
                      </td>
                      <td className="num col-num-center">{subject.jjm}</td>
                      <td className="col-num-right no-print" style={{ whiteSpace: 'nowrap' }}>
                        <RowActionMenu
                          ariaLabel={`Aksi mata pelajaran ${subject.name}`}
                          actions={[
                            {
                              key: 'edit',
                              label: 'Edit',
                              icon: <PencilSimple size={14} aria-hidden="true" />,
                              onClick: () => openSubjectEdit(subject),
                            },
                            {
                              key: 'delete',
                              label: 'Hapus',
                              tone: 'danger',
                              icon: <Trash size={14} aria-hidden="true" />,
                              onClick: () => setDeleteTarget(subject),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="panel-table-foot num">
          <span>
            {filteredSubjects.length === 0
              ? '0 mata pelajaran'
              : `Menampilkan 1–${Math.min(
                  subjectPageSize,
                  filteredSubjects.length,
                )} dari ${filteredSubjects.length} mata pelajaran`}
          </span>
        </div>
      </section>

      <PrintReportFooter schoolSetting={schoolSetting} signedDateIso={getTodayIso()} />

      <NativeDialog
        open={subjectModalOpen}
        onClose={() => setSubjectModalOpen(false)}
        title={editingSubject ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'}
      >
        <form onSubmit={submitSubject}>
          <div className="form-stack">
            <div className="field">
              <label htmlFor="sub-curriculum">Kurikulum</label>
              <select
                id="sub-curriculum"
                className="control-input"
                value={subjectForm.data.curriculum}
                onChange={(e) => subjectForm.setData('curriculum', e.target.value)}
                required
              >
                {curriculumFilterOptions.map((cur) => (
                  <option key={cur} value={cur}>
                    {formatCurriculumLabel(cur)}
                  </option>
                ))}
              </select>
              {subjectForm.errors.curriculum && <span className="error-msg">{subjectForm.errors.curriculum}</span>}
            </div>
            <div className="field">
              <label htmlFor="sub-name">Mata Pelajaran</label>
              <input
                id="sub-name"
                type="text"
                className="control-input"
                placeholder="Contoh: Al-Qur'an Hadis"
                value={subjectForm.data.name}
                onChange={(e) => subjectForm.setData('name', e.target.value)}
                required
              />
              {subjectForm.errors.name && <span className="error-msg">{subjectForm.errors.name}</span>}
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="sub-group">Kelompok</label>
                <select
                  id="sub-group"
                  className="control-input"
                  value={subjectForm.data.group_name}
                  onChange={(e) => subjectForm.setData('group_name', e.target.value)}
                  required
                >
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                {subjectForm.errors.group_name && <span className="error-msg">{subjectForm.errors.group_name}</span>}
              </div>
              <div className="field">
                <label htmlFor="sub-major">Jurusan</label>
                <select
                  id="sub-major"
                  className="control-input"
                  value={subjectForm.data.major}
                  onChange={(e) => subjectForm.setData('major', e.target.value)}
                  required
                >
                  {majorOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                {subjectForm.errors.major && <span className="error-msg">{subjectForm.errors.major}</span>}
              </div>
            </div>
            <div className="field">
              <label htmlFor="sub-jjm">JJM (Jam Mengajar / Minggu)</label>
              <input
                id="sub-jjm"
                type="number"
                min={1}
                max={24}
                step={1}
                inputMode="numeric"
                className="control-input num"
                value={subjectForm.data.jjm}
                onChange={(e) => subjectForm.setData('jjm', e.target.value)}
                required
              />
              {subjectForm.errors.jjm && <span className="error-msg">{subjectForm.errors.jjm}</span>}
            </div>
          </div>
          <div className="dialog-footer dialog-footer-inline">
            <button type="button" className="btn" onClick={() => setSubjectModalOpen(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={subjectForm.processing}>
              <span>{subjectForm.processing ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
          </div>
        </form>
      </NativeDialog>

      <NativeDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Hapus Mata Pelajaran"
      >
        <p style={{ margin: 0 }}>
          {`Yakin ingin menghapus mata pelajaran "${deleteTarget?.name ?? ''}"?`}
        </p>
        <div className="dialog-footer dialog-footer-inline">
          <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
            Batal
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              const id = deleteTarget?.id;
              setDeleteTarget(null);
              if (id !== undefined) void mutate('DELETE', `/subjects/${id}`);
            }}
          >
            <span>Hapus</span>
          </button>
        </div>
      </NativeDialog>
    </>
  );
}
