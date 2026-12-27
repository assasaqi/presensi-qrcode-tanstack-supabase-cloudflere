import { DownloadSimple } from '@phosphor-icons/react';
import { QrCodeImage } from '../components/QrCodeImage';
import { Head, usePage } from '../lib/navigation';
import { downloadQrCardImage } from '../services/qrCardCanvas';
import { SharedPageProps, Teacher } from '../types/attendance';

interface GuruCardPageProps extends SharedPageProps {
  teacher: Teacher;
}

export default function GuruCardPage() {
  const { props } = usePage<GuruCardPageProps>();
  const { teacher, schoolSetting } = props;
  const pegLabel = teacher.nip
    ? `PegID ${teacher.nip}`
    : teacher.nuptk
      ? `NUPTK ${teacher.nuptk}`
      : 'Guru Aktif';

  const handleDownloadJpg = () => {
    void downloadQrCardImage({
      schoolName: schoolSetting?.name ?? 'PresensiQR',
      title: 'KARTU GURU',
      name: teacher.name,
      subtitle: teacher.position,
      metaLabel: pegLabel,
      qrToken: teacher.qrToken,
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
          </div>

          <div className="page-actions panel-table-actions no-print">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleDownloadJpg}
              aria-label="Unduh kartu QR format JPG"
              title="Unduh kartu QR format JPG"
            >
              <DownloadSimple size={18} aria-hidden="true" />
              <span>Unduh JPG</span>
            </button>
          </div>
        </div>

        <section className="panel-table" aria-label="Kartu QR Saya">
          <div className="panel-table-card-body guru-card-preview">
            <div className="qr-id-card">
              <div className="qr-id-card-banner">
                <span>{schoolSetting?.name ?? 'PresensiQR'}</span>
                <span>KARTU GURU</span>
              </div>
              <div className="qr-id-card-body">
                <div className="qr-id-card-qr">
                  <QrCodeImage value={teacher.qrToken} size={118} label={`QR ${teacher.name}`} />
                </div>
                <div className="qr-id-card-meta">
                  <div className="qr-id-card-name">{teacher.name}</div>
                  <div className="qr-id-card-sub">{teacher.position}</div>
                  <div className="qr-id-card-id mono">{pegLabel}</div>
                </div>
              </div>
              <div className="qr-id-card-foot">Pindai kartu ini di perangkat PresensiQR</div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
