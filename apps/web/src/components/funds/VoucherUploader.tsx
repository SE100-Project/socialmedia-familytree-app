import { FileText, Image as ImageIcon, RefreshCw, Trash2, Upload } from 'lucide-react';
import { ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import { formatFileSize, type FundTransactionVoucher } from '../../lib/funds-api';
import { mediaApi, validateVoucherFile } from '../../lib/media-api';
import { Button } from '../ui';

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

interface VoucherUploaderProps {
  value: UploadedVoucherItem[];
  onChange: (next: UploadedVoucherItem[]) => void;
  maxFiles: number;
  label: string;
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

export function VoucherUploader({
  value,
  onChange,
  maxFiles,
  label,
  hint,
  error,
  required,
  disabled,
  inputId,
  reusableVouchers,
}: VoucherUploaderProps) {
  const autoId = useId();
  const id = inputId ?? `voucher-input-${autoId}`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const uploadingCount = value.filter((item) => item.status === 'uploading').length;
  const readyCount = value.filter((item) => item.status === 'ready').length;
  const [limitNotice, setLimitNotice] = useState('');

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
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể tải chứng từ lên. Vui lòng thử lại.';
      updateItem(item.localId, { status: 'error', progress: 0, error: msg });
    } finally {
      abortControllersRef.current.delete(item.localId);
    }
  }

  function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length === 0 || disabled) return;

    const remaining = Math.max(0, maxFiles - valueRef.current.length);
    const skipped = Math.max(0, selected.length - remaining);
    setLimitNotice(
      skipped > 0
        ? `Chỉ nhận tối đa ${maxFiles} tệp; đã bỏ qua ${skipped} tệp vượt giới hạn.`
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
        <div className="voucher-reuse-box">
          <p className="voucher-reuse-title">Giữ lại chứng từ từ khoản chi gốc (cùng quỹ):</p>
          <div className="voucher-reuse-list">
            {reusableList.map((voucher) => {
              const selected = value.some((item) => item.mediaId === voucher.mediaId);
              const disableAdd = !selected && atLimit;
              return (
                <label
                  key={voucher.mediaId}
                  className={`voucher-reuse-chip${selected ? ' is-selected' : ''}`}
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
                  <span className="voucher-file-name" title={voucher.fileName}>
                    {voucher.fileName}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="voucher-dropzone">
        <input
          ref={inputRef}
          id={id}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="voucher-file-input"
          disabled={disabled || atLimit}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={handleFileSelect}
        />
        <button
          type="button"
          className={`voucher-upload-trigger${error ? ' has-error' : ''}`}
          disabled={disabled || atLimit}
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={16} aria-hidden="true" />
          <span>
            {atLimit
              ? `Đã đạt giới hạn ${maxFiles} tệp`
              : `Chọn ảnh hoặc tệp PDF (${value.length}/${maxFiles})`}
          </span>
        </button>
        {hint && <p className="ui-field-hint">{hint}</p>}
        {limitNotice && (
          <p className="ui-field-hint" role="status">
            {limitNotice}
          </p>
        )}
        {value.length > 0 && (
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {uploadingCount > 0
              ? `Đang tải ${uploadingCount} chứng từ.`
              : `Đã tải xong ${readyCount} chứng từ.`}
          </p>
        )}
      </div>

      {value.length > 0 && (
        <ul className="voucher-list" aria-label="Danh sách chứng từ đã chọn">
          {value.map((item) => {
            const isPdf = item.mimeType === 'application/pdf';
            const sizeLabel = formatFileSize(item.sizeBytes);
            return (
              <li key={item.localId} className={`voucher-item voucher-item--${item.status}`}>
                <div className="voucher-item-main">
                  <span className="voucher-item-icon" aria-hidden="true">
                    {isPdf ? <FileText size={16} /> : <ImageIcon size={16} />}
                  </span>
                  <div className="voucher-item-info">
                    <span className="voucher-file-name" title={item.fileName}>
                      {item.fileName}
                    </span>
                    <span className="voucher-item-meta">
                      {isPdf ? 'PDF' : 'Ảnh'}
                      {sizeLabel ? ` · ${sizeLabel}` : ''}
                      {item.reused ? ' · Giữ lại từ bản gốc' : ''}
                      {item.status === 'uploading' ? ` · Đang tải ${item.progress}%` : ''}
                      {item.status === 'ready' ? ' · Đã tải xong' : ''}
                    </span>
                    {item.status === 'uploading' && (
                      <div className="voucher-progress-track" aria-hidden="true">
                        <div
                          className="voucher-progress-fill"
                          style={{ width: `${Math.max(5, item.progress)}%` }}
                        />
                      </div>
                    )}
                    {item.status === 'error' && item.error && (
                      <span className="voucher-item-error" role="alert">
                        {item.error}
                      </span>
                    )}
                  </div>
                </div>
                <div className="voucher-item-actions">
                  {item.status === 'error' && item.file && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => handleRetry(item)}
                      aria-label={`Thử tải lại ${item.fileName}`}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => handleRemove(item.localId)}
                    aria-label={`Xóa ${item.fileName}`}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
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
