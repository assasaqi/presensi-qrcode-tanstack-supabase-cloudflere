import { SubjectsPanel } from '../components/SubjectsPanel';
import { Head, usePage } from '../lib/navigation';
import { SharedPageProps, Subject } from '../types/attendance';

interface SubjectsPageProps extends SharedPageProps {
  subjects?: Subject[];
}

export default function SubjectsPage() {
  const { props } = usePage<SubjectsPageProps>();
  const { schoolSetting, subjects = [] } = props;

  return (
    <>
      <Head title="Data Mata Pelajaran" />

      <div className="report-page">
        <div className="page-header no-print">
          <div>
            <h1 className="page-title">Data Mata Pelajaran</h1>
            <p className="page-subtitle">
              Kelola daftar mata pelajaran, kelompok, jurusan, dan JJM per kurikulum.
            </p>
          </div>
        </div>

        <SubjectsPanel subjects={subjects} schoolSetting={schoolSetting} showHeading={false} />
      </div>
    </>
  );
}
