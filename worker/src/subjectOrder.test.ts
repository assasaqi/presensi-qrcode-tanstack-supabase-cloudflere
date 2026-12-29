import { describe, expect, it } from 'vitest';
import { sortSubjectsByRegulation } from '../../shared/subjectOrder';

describe('sortSubjectsByRegulation', () => {
  it('mengurutkan mapel KBC / Kurikulum Merdeka sesuai KMA 1503 Tahun 2025 dan KMA 450 Tahun 2024', () => {
    const shuffled = [
      { id: 3, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Pendidikan Pancasila', groupName: 'Umum' },
      { id: 4, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Ilmu Pengetahuan Sosial (IPS)', groupName: 'Umum' },
      { id: 5, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)', groupName: 'Umum' },
      { id: 6, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Fiqih', groupName: 'Agama' },
      { id: 7, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Bahasa Inggris', groupName: 'Umum' },
      { id: 8, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Bahasa Indonesia', groupName: 'Umum' },
      { id: 9, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Bimbingan dan Konseling (BK)', groupName: 'Layanan' },
      { id: 10, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Muatan Lokal', groupName: 'Muatan Lokal' },
      { id: 11, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Koding dan Kecerdasan Artifisial', groupName: 'Pilihan' },
      { id: 12, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Prakarya', groupName: 'Umum' },
      { id: 13, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Seni Budaya', groupName: 'Umum' },
      { id: 14, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Informatika', groupName: 'Umum' },
      { id: 15, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Ilmu Pengetahuan Alam (IPA)', groupName: 'Umum' },
      { id: 16, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Matematika', groupName: 'Umum' },
      { id: 17, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Bahasa Arab', groupName: 'Agama' },
      { id: 18, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Sejarah Kebudayaan Islam (SKI)', groupName: 'Agama' },
      { id: 19, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: 'Akidah Akhlak', groupName: 'Agama' },
      { id: 20, curriculum: 'Kurikulum Berbasis Cinta (KBC)', name: "Al-Qur'an Hadis", groupName: 'Agama' },
    ];

    const sorted = sortSubjectsByRegulation(shuffled).map((s) => s.name);

    expect(sorted).toEqual([
      "Al-Qur'an Hadis",
      'Akidah Akhlak',
      'Fiqih',
      'Sejarah Kebudayaan Islam (SKI)',
      'Bahasa Arab',
      'Pendidikan Pancasila',
      'Bahasa Indonesia',
      'Matematika',
      'Ilmu Pengetahuan Alam (IPA)',
      'Ilmu Pengetahuan Sosial (IPS)',
      'Bahasa Inggris',
      'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
      'Informatika',
      'Seni Budaya',
      'Prakarya',
      'Koding dan Kecerdasan Artifisial',
      'Muatan Lokal',
      'Bimbingan dan Konseling (BK)',
    ]);
  });

  it('mengurutkan mapel K13 sesuai KMA 184 Tahun 2019 dan menempatkan mapel kustom di kelompoknya', () => {
    const rows = [
      { id: 1, curriculum: 'Kurikulum 2013 (K13)', name: 'Bahasa Sasak', groupName: 'Muatan Lokal' },
      { id: 2, curriculum: 'Kurikulum 2013 (K13)', name: 'PJOK', groupName: 'Umum' },
      { id: 3, curriculum: 'Kurikulum 2013 (K13)', name: 'Seni Budaya', groupName: 'Umum' },
      { id: 4, curriculum: 'Kurikulum 2013 (K13)', name: 'Bahasa Arab', groupName: 'Agama' },
      { id: 5, curriculum: 'Kurikulum 2013 (K13)', name: 'Bahasa Indonesia', groupName: 'Umum' },
      { id: 6, curriculum: 'Kurikulum 2013 (K13)', name: 'PPKn', groupName: 'Umum' },
    ];

    expect(sortSubjectsByRegulation(rows).map((r) => r.name)).toEqual([
      'PPKn',
      'Bahasa Indonesia',
      'Bahasa Arab',
      'Seni Budaya',
      'PJOK',
      'Bahasa Sasak',
    ]);
  });
});
