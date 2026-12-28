import { DownloadSimple } from '@phosphor-icons/react';
import { TopbarPageActions } from '../components/AuthenticatedLayout';
import { QrCodeImage } from '../components/QrCodeImage';
import { Head, usePage } from '../lib/navigation';
import { downloadQrCardImage } from '../services/qrCardCanvas';
import { SharedPageProps, Teacher } from '../types/attendance';

interface GuruCardPageProps extends SharedPageProps {
  teacher: Teacher;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function GuruCardPage() {
  const { props } = usePage<GuruCardPageProps>();
  const { teacher, schoolSetting } = props;
  const pegLabel = teacher.nip
    ? `PegID ${teacher.nip}`
    : teacher.nuptk
      ? `NUPTK ${teacher.nuptk}`
      : 'Guru Aktif';

  const handleDownloadJpg = (side: 'front' | 'back') => {
    void downloadQrCardImage({
      schoolName: schoolSetting?.name ?? 'PresensiQR',
      schoolLogoUrl: schoolSetting?.logoUrl,
      title: 'KARTU GURU',
      name: teacher.name,
      subtitle: teacher.position,
      metaLabel: pegLabel,
      qrToken: teacher.qrToken,
      photoUrl: teacher.photoUrl,
      side,
      filename: `kartu-qr-${teacher.id}`,
      format: 'jpeg',
    });
  };

  return (
    <>
      <Head title="Kartu QR Saya" />

      <div className="report-page guru-card-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">Kartu QR Saya</h1>
            <p className="page-subtitle">
              Unduh kartu QR pribadi Anda dalam format JPG untuk pemindaian presensi.
            </p>
          </div>

          <TopbarPageActions>
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              onClick={() => handleDownloadJpg('front')}
              aria-label="Unduh kartu sisi depan format JPG"
            >
              <DownloadSimple size={16} aria-hidden="true" />
              <span>Depan JPG</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => handleDownloadJpg('back')}
              aria-label="Unduh kartu sisi belakang QR format JPG"
            >
              <DownloadSimple size={16} aria-hidden="true" />
              <span>Belakang JPG</span>
            </button>
          </TopbarPageActions>
        </div>

        <section className="panel-table" aria-label="Kartu QR Saya">
          <div className="panel-table-card-body guru-card-preview">
            <div className="qr-card-pair">
              <div className="qr-id-card">
                <div className="qr-id-card-banner qr-id-card-banner-single">
                  <span>{schoolSetting?.name ?? 'PresensiQR'}</span>
                </div>
                <div className="qr-id-card-body qr-id-card-body-front">
                  <div className="qr-id-card-photo">
                    {teacher.photoUrl ? (
                      <img src={teacher.photoUrl} alt={`Foto ${teacher.name}`} />
                    ) : (
                      <span className="qr-id-card-avatar" aria-hidden="true">
                        {initialsOf(teacher.name)}
                      </span>
                    )}
                  </div>
                  <div className="qr-id-card-meta">
                    <div
                      className={`qr-id-card-name${
                        teacher.name.length > 28
                          ? ' is-compact-xl'
                          : teacher.name.length > 21
                            ? ' is-compact'
                            : ''
                      }`}
                    >
                      {teacher.name}
                    </div>
                    <div
                      className={`qr-id-card-sub${
                        teacher.position.length > 28
                          ? ' is-compact-xl'
                          : teacher.position.length > 19
                            ? ' is-compact'
                            : ''
                      }`}
                    >
                      {teacher.position}
                    </div>
                    <div className="qr-id-card-id mono">{pegLabel}</div>
                  </div>
                </div>
              </div>

              <div className="qr-id-card">
                <div className="qr-id-card-banner">
                  <span>{schoolSetting?.name ?? 'PresensiQR'}</span>
                  <span>KARTU GURU</span>
                </div>
                <div className="qr-id-card-body">
                  <div className="qr-id-card-qr">
                    <QrCodeImage
                      value={teacher.qrToken}
                      size={126}
                      label={`QR ${teacher.name}`}
                      logoUrl={schoolSetting?.logoUrl}
                    />
                  </div>
                  <div className="qr-id-card-meta">
                    <div className="qr-id-card-name">{teacher.name}</div>
                    <div className="qr-id-card-id mono">{pegLabel}</div>
                  </div>
                </div>
                <div className="qr-id-card-foot">Pindai kartu ini di perangkat PresensiQR</div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
