import { Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useT } from '../../../../lib/i18n';
import { translateServerMessage } from '../../../../lib/i18n/server-messages';
import { mediaApi, validateImageFile } from '../../../../lib/media-api';
import { Avatar, Button, FormField } from '../../../ui';
import '../requests.css';

export interface PortraitFieldProps {
  mode: 'create' | 'edit';
  personName: string;
  existingPortraitMediaId?: string | null;
  value: string | null | undefined;
  isPrivate?: boolean;
  onChange: (nextMediaId: string | null | undefined) => void;
  onUploadingChange?: (uploading: boolean) => void;
}

export function PortraitField({
  mode,
  personName,
  existingPortraitMediaId,
  value,
  isPrivate = false,
  onChange,
  onUploadingChange,
}: PortraitFieldProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [existingUrl, setExistingUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      sessionRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (value === undefined || value === null) {
      setPreviewUrl(null);
    }
  }, [value]);

  useEffect(() => {
    if (mode !== 'edit' || !existingPortraitMediaId || isPrivate) {
      setExistingUrl(null);
      return;
    }
    let cancelled = false;
    void mediaApi
      .getDownloadUrl(existingPortraitMediaId, 'thumb')
      .then((res) => {
        if (!cancelled) setExistingUrl(res.url);
      })
      .catch(() => {
        if (!cancelled) setExistingUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, existingPortraitMediaId, isPrivate]);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    const err = validateImageFile(file);
    if (err) {
      setUploadError(err);
      return;
    }

    const sessionId = ++sessionRef.current;
    setUploading(true);
    onUploadingChange?.(true);
    try {
      const uploaded = await mediaApi.uploadImage(file, 'PORTRAIT');
      if (sessionRef.current !== sessionId) return;
      onChange(uploaded.id);
      setPreviewUrl(uploaded.thumbnailUrl ?? uploaded.url);
    } catch (uploadErr) {
      if (sessionRef.current !== sessionId) return;
      setUploadError(
        uploadErr instanceof Error && uploadErr.message
          ? uploadErr.message
          : 'Không thể tải ảnh chân dung. Vui lòng thử lại.',
      );
    } finally {
      if (sessionRef.current === sessionId) {
        setUploading(false);
        onUploadingChange?.(false);
      }
    }
  }

  const displayedSrc =
    isPrivate || value === null ? null : (previewUrl ?? existingUrl);

  const hasCurrentPortrait =
    !isPrivate &&
    ((mode === 'edit' && Boolean(existingPortraitMediaId) && value !== null) ||
      (mode === 'create' && Boolean(value)));

  return (
    <FormField
      label={t('Ảnh chân dung (không bắt buộc)')}
      hint={
        isPrivate
          ? t('Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị')
          : t('JPEG, PNG hoặc WebP, tối đa 5MB.')
      }
      error={uploadError ? translateServerMessage(t, uploadError) : undefined}
    >
      <div className="rq-portrait-row">
        <Avatar src={displayedSrc} name={personName || t('Thành viên')} size="lg" />
        <div className="rq-portrait-actions">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            aria-label={t('Chọn ảnh chân dung hồ sơ')}
            disabled={isPrivate}
            onChange={(e) => void handleFileSelect(e)}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={isPrivate}
            isLoading={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />
            <span>
              {previewUrl || (existingUrl && value !== null)
                ? t('Chọn ảnh khác')
                : t('Tải ảnh chân dung')}
            </span>
          </Button>

          {hasCurrentPortrait && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={uploading}
              onClick={() => {
                setUploadError(null);
                onChange(mode === 'edit' ? null : undefined);
                setPreviewUrl(null);
              }}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{mode === 'edit' ? t('Đề nghị gỡ ảnh') : t('Bỏ ảnh đã chọn')}</span>
            </Button>
          )}

          {!isPrivate && mode === 'edit' && value !== undefined && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={uploading}
              onClick={() => {
                setUploadError(null);
                onChange(undefined);
                setPreviewUrl(null);
              }}
            >
              {value === null
                ? t('Hoàn tác gỡ ảnh')
                : existingPortraitMediaId
                  ? t('Giữ ảnh hiện tại')
                  : t('Bỏ ảnh đã chọn')}
            </Button>
          )}
        </div>
      </div>
    </FormField>
  );
}
