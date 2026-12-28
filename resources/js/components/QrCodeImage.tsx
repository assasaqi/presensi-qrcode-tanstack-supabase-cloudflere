import { useEffect, useState } from 'react';
import { renderQrCodeDataUrl } from '../services/qrCodeRender';

export function QrCodeImage({
  value,
  size = 120,
  label,
  logoUrl,
}: {
  value: string;
  size?: number;
  label: string;
  logoUrl?: string | null;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const renderSize = Math.max(size * 2, 280);
    renderQrCodeDataUrl(value, { size: renderSize, logoUrl })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [value, size, logoUrl]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size, background: 'var(--bg-subtle)' }}
        aria-label={`Memuat QR ${label}`}
      />
    );
  }

  return <img src={dataUrl} alt={`QR Code ${label}`} width={size} height={size} />;
}
