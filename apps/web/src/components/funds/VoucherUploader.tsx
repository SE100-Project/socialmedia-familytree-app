import {
  FileText,
  FileUp,
  Image as ImageIcon,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { formatFileSize, type FundTransactionVoucher } from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { mediaApi, validateVoucherFile } from '../../lib/media-api';
import { Button } from '../ui';
import { formatFundError } from './fund-format';
import './funds.css';

export interface UploadedVoucherItem {
  localId: string;
  mediaId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
  status: 'uploading' | 'ready' | 'error';
  progress: number;
  error?: string;
  reused?: boolean;
  file?: File;
}

export interface VoucherUploaderProps {
  value: UploadedVoucherItem[];
  onChange: (next: UploadedVoucherItem[]) => void;
  maxFiles: number;
  label: string;
  dropzoneTitle?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  inputId?: string;
  reusableVouchers?: FundTransactionVoucher[];
}

function makeLocalId() {
  return `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function truncateMiddle(name: string, maxLen = 32): string {
  if (name.length <= maxLen) return name;
  const dotIdx = name.lastIndexOf('.');
  const hasExt = dotIdx > 0 && name.length - dotIdx <= 6;
  const ext = hasExt ? name.slice(dotIdx) : '';
  const tailLen = Math.max(6, ext.length + 4);
  const headLen = Math.max(8, maxLen - tailLen - 1);
  return `${name.slice(0, headLen)}…${name.slice(name.length - tailLen)}`;
}

export function VoucherUploader({
  value,
  onChange,
  maxFiles,
  label,
  dropzoneTitle,
  hint,
  error,
  required,
  disabled,
  inputId,
  reusableVouchers,
}: VoucherUploaderProps) {
  const t = useT();
  const autoId = useId();
  const id = inputId ?? `voucher-input-${autoId}`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const uploadingCount = value.filter((item) => item.status === 'uploading').length;
  const readyCount = value.filter((item) => item.status === 'ready').length;
  const [limitNotice, setLimitNotice] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
    };
  }, []);

  function updateItem(localId: string, patch: Partial<UploadedVoucherItem>) {
    const next = valueRef.current.map((item) =>
      item.localId === localId ? { ...item, ...patch } : item,
    );
    valueRef.current = next;
    onChange(next);
  }

  async function startUpload(item: UploadedVoucherItem, file: File) {
    const controller = new AbortController();
    abortControllersRef.current.set(item.localId, controller);
    try {
      const asset = await mediaApi.uploadVoucher(
        file,
        (pct) => {
          updateItem(item.localId, { progress: pct, status: 'uploading', error: undefined });
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      updateItem(item.localId, {
        mediaId: asset.id,
        fileName: asset.fileName || file.name,
        mimeType: asset.mimeType || file.type,
        sizeBytes: asset.sizeBytes || file.size,
        status: 'ready',
        progress: 100,
        error: undefined,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      updateItem(item.localId, {
        status: 'error',
        progress: 0,
        error: formatFundError(err),
      });
    } finally {
      abortControllersRef.current.delete(item.localId);
    }
  }

  function processFiles(selected: File[]) {
    if (selected.length === 0 || disabled) return;

    const remaining = Math.max(0, maxFiles - valueRef.current.length);
    const skipped = Math.max(0, selected.length - remaining);
    setLimitNotice(
      skipped > 0
        ? t('Chỉ nhận tối đa {max} tệp, đã bỏ qua {skipped} tệp vượt giới hạn.', {
            max: maxFiles,
            skipped,
          })
        : '',
    );

    const additions: UploadedVoucherItem[] = [];
    const queue: Array<{ item: UploadedVoucherItem; file: File }> = [];

    selected.forEach((file, index) => {
      if (index >= remaining) return;
      const validationErr = validateVoucherFile(file);
      const localId = makeLocalId();
      if (validationErr) {
        additions.push({
          localId,
          mediaId: null,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          status: 'error',
          progress: 0,
          error: validationErr,
          file,
        });
      } else {
        const entry: UploadedVoucherItem = {
          localId,
          mediaId: null,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          status: 'uploading',
          progress: 0,
          file,
        };
        additions.push(entry);
        queue.push({ item: entry, file });
      }
    });

    if (additions.length === 0) return;
    const next = [...valueRef.current, ...additions];
    valueRef.current = next;
    onChange(next);

    for (const entry of queue) {
      void startUpload(entry.item, entry.file);
    }
  }

  function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    processFiles(selected);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!disabled && !atLimit) setIsDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (disabled || atLimit) return;
    const dropped = Array.from(event.dataTransfer.files ?? []);
    processFiles(dropped);
  }

  function handleRemove(localId: string) {
    const ctrl = abortControllersRef.current.get(localId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(localId);
    }
    const next = valueRef.current.filter((item) => item.localId !== localId);
    valueRef.current = next;
    setLimitNotice('');
    onChange(next);
  }

  function handleRetry(item: UploadedVoucherItem) {
    if (!item.file || disabled) return;
    const validationErr = validateVoucherFile(item.file);
    if (validationErr) {
      updateItem(item.localId, { status: 'error', error: validationErr });
      return;
    }
    updateItem(item.localId, { status: 'uploading', progress: 0, error: undefined });
    void startUpload(item, item.file);
  }

  function toggleReuseVoucher(voucher: FundTransactionVoucher) {
    if (!voucher.mediaId || disabled) return;
    const existing = valueRef.current.find((item) => item.mediaId === voucher.mediaId);
    if (existing) {
      handleRemove(existing.localId);
      return;
    }
    if (valueRef.current.length >= maxFiles) return;
    const next: UploadedVoucherItem[] = [
      ...valueRef.current,
      {
        localId: `reused-${voucher.mediaId}`,
        mediaId: voucher.mediaId,
        fileName: voucher.fileName,
        mimeType: voucher.mimeType,
        sizeBytes: voucher.sizeBytes,
        status: 'ready',
        progress: 100,
        reused: true,
      },
    ];
    valueRef.current = next;
    onChange(next);
  }

  const reusableList = (reusableVouchers ?? []).filter((v) => Boolean(v.mediaId));
  const atLimit = value.length >= maxFiles;
  const resolvedTitle = dropzoneTitle ?? t('Chụp hoặc chọn biên lai');
  const resolvedHint = hint ?? t('Ảnh tối đa 5 MB, PDF tối đa 10 MB');

  return (
    <div className="ui-field">
      <label htmlFor={id} className="ui-field-label">
        {label}
        {required && (
          <span className="ui-field-required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>

      {reusableList.length > 0 && (
        <div className="fd-reuse-box">
          <span className="fd-reuse-title">{t('Giữ lại chứng từ từ khoản chi gốc')}</span>
          <div className="fd-reuse-list">
            {reusableList.map((voucher) => {
              const selected = value.some((item) => item.mediaId === voucher.mediaId);
              const disableAdd = !selected && atLimit;
              return (
                <label
                  key={voucher.mediaId}
                  className={`fd-reuse-chip${selected ? ' is-selected' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selected}
                    disabled={disabled || disableAdd}
                    onChange={() => toggleReuseVoucher(voucher)}
                  />
                  {voucher.mimeType === 'application/pdf' ? (
                    <FileText size={14} aria-hidden="true" />
                  ) : (
                    <ImageIcon size={14} aria-hidden="true" />
                  )}
                  <span title={voucher.fileName}>{truncateMiddle(voucher.fileName, 26)}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div
        className={`fd-dropzone${isDragging ? ' is-dragging' : ''}${error ? ' has-error' : ''}${disabled || atLimit ? ' is-disabled' : ''}`}
        onDragOver={handleDragOver}
        onDragEnter={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          id={id}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="fd-dropzone-input"
          disabled={disabled || atLimit}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={handleFileSelect}
        />
        <button
          type="button"
          className="fd-dropzone-trigger"
          disabled={disabled || atLimit}
          onClick={() => inputRef.current?.click()}
        >
          <FileUp size={24} className="fd-dropzone-icon" aria-hidden="true" />
          <span className="fd-dropzone-title">
            {atLimit ? t('Đã đạt giới hạn {max} tệp', { max: maxFiles }) : resolvedTitle}
          </span>
          <span className="fd-dropzone-sub">{resolvedHint}</span>
        </button>

        {value.length > 0 && (
          <p className="visually-hidden" aria-live="polite" aria-atomic="true">
            {uploadingCount > 0
              ? t('Đang tải {count} chứng từ.', { count: uploadingCount })
              : t('Đã tải xong {count} chứng từ.', { count: readyCount })}
          </p>
        )}
      </div>

      {limitNotice && (
        <p className="ui-field-hint" role="status">
          {limitNotice}
        </p>
      )}

      {value.length > 0 && (
        <ul className="fd-voucher-list" aria-label={t('Danh sách chứng từ đã chọn')}>
          {value.map((item) => {
            const isPdf = item.mimeType === 'application/pdf';
            const sizeLabel = formatFileSize(item.sizeBytes);
            const metaParts = [
              sizeLabel,
              item.reused ? t('Giữ lại từ bản gốc') : '',
            ].filter(Boolean);

            return (
              <li
                key={item.localId}
                className={`fd-voucher-row${item.status === 'error' ? ' fd-voucher-row--error' : ''}`}
              >
                <div className="fd-voucher-main">
                  <span className="fd-voucher-icon" aria-hidden="true">
                    {isPdf ? <FileText size={18} /> : <ImageIcon size={18} />}
                  </span>
                  <div className="fd-voucher-info">
                    <span className="fd-voucher-name" title={item.fileName}>
                      {truncateMiddle(item.fileName)}
                    </span>
                    {metaParts.length > 0 && (
                      <span className="fd-voucher-meta">{metaParts.join(', ')}</span>
                    )}
                    {item.status === 'uploading' && (
                      <div className="fd-voucher-progress-row">
                        <div className="fd-voucher-track" aria-hidden="true">
                          <div
                            className="fd-voucher-fill"
                            style={{
                              transform: `scaleX(${Math.max(5, Math.min(100, item.progress)) / 100})`,
                            }}
                          />
                        </div>
                        <span className="fd-voucher-pct">{item.progress}%</span>
                      </div>
                    )}
                    {item.status === 'error' && item.error && (
                      <span className="fd-voucher-err" role="alert">
                        {translateServerMessage(t, item.error)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="fd-voucher-actions">
                  {item.status === 'error' && item.file && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={disabled}
                      onClick={() => handleRetry(item)}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      <span>{t('Tải lại')}</span>
                    </Button>
                  )}
                  <button
                    type="button"
                    className="fd-more-btn"
                    disabled={disabled}
                    aria-label={t('Gỡ {name}', { name: item.fileName })}
                    onClick={() => handleRemove(item.localId)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p id={errorId} className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
