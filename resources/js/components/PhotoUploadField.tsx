import { Trash, UploadSimple } from '@phosphor-icons/react';
import { useId, useRef, useState } from 'react';
import { compressImageFile } from '../services/imageCompression';

interface PhotoUploadFieldProps {
  label?: string;
  currentUrl: string | null;
  file: File | null;
  photoUrl: string;
  removed: boolean;
  disabled?: boolean;
  error?: string;
  onChange: (next: { file: File | null; photoUrl: string; removed: boolean }) => void;
}

export function PhotoUploadField({
  label = 'Foto',
  currentUrl,
  file,
  photoUrl,
  removed,
  disabled = false,
  error,
  onChange,
}: PhotoUploadFieldProps) {
  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [compressing, setCompressing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSelectFile = async (input: HTMLInputElement) => {
    const picked = input.files?.[0];
    input.value = '';
    if (!picked) return;

    setCompressing(true);
    setLocalError(null);
    try {
      const result = await compressImageFile(picked, {
        maxDimension: 800,
        maxBytes: 240 * 1024,
        mimeType: 'image/jpeg',
      });
      onChange({ file: result.file, photoUrl: '', removed: false });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    } finally {
      setCompressing(false);
    }
  };

  const handleUrlChange = (value: string) => {
    setLocalError(null);
    const trimmed = value.trim();
    const hadStoredPhoto = Boolean(currentUrl);
    onChange({
      file: null,
      photoUrl: value,
      removed: trimmed === '' && hadStoredPhoto,
    });
  };

  const handleRemove = () => {
    setLocalError(null);
    onChange({ file: null, photoUrl: '', removed: Boolean(currentUrl) });
  };

  const hasPhoto = Boolean(file || photoUrl.trim() !== '' || (currentUrl && !removed));
  const placeholder =
    currentUrl && !removed && !file && photoUrl.trim() === ''
      ? 'Foto tersimpan — tempel https://... atau unggah ulang'
      : 'https://... atau unggah foto';
  const combinedError = localError || error;

  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      <div className="photo-input-row">
        <input
          id={inputId}
          type="text"
          className="control-input"
          placeholder={placeholder}
          value={file ? file.name : photoUrl}
          disabled={disabled || compressing}
          onChange={(e) => handleUrlChange(e.target.value)}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="visually-hidden"
          disabled={disabled || compressing}
          onChange={(e) => void handleSelectFile(e.currentTarget)}
        />
        <button
          type="button"
          className="btn photo-upload-trigger"
          disabled={disabled || compressing}
          onClick={() => fileInputRef.current?.click()}
        >
          <md-ripple />
          <UploadSimple size={16} aria-hidden="true" />
          <span>{compressing ? 'Mengompres...' : 'Unggah Foto'}</span>
        </button>
        {hasPhoto && (
          <button
            type="button"
            className="btn photo-remove-trigger"
            disabled={disabled || compressing}
            aria-label={`Hapus ${label.toLowerCase()}`}
            title={`Hapus ${label.toLowerCase()}`}
            onClick={handleRemove}
          >
            <Trash size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {combinedError && <span className="error-msg">{combinedError}</span>}
    </div>
  );
}
