import { ExternalLink, Eye, FileText, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { formatFileSize, type FundTransactionVoucher } from '../../lib/funds-api';
import { mediaApi } from '../../lib/media-api';
import { Button, Modal } from '../ui';

interface VoucherListViewerProps {
  items: FundTransactionVoucher[];
  emptyText?: string;
}

interface PreviewState {
  voucher: FundTransactionVoucher;
  url: string;
  failed: boolean;
}

export function VoucherListViewer({
  items,
  emptyText = 'Không có chứng từ đính kèm.',
}: VoucherListViewerProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [pdfFallback, setPdfFallback] = useState<{ fileName: string; url: string } | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  async function openVoucher(voucher: FundTransactionVoucher) {
    if (!voucher.mediaId) return;
    setError('');
    setPdfFallback(null);
    setLoadingId(voucher.mediaId);
    try {
      const res = await mediaApi.getDownloadUrl(voucher.mediaId, 'original');
      if (voucher.mimeType === 'application/pdf') {
        const opened = window.open(res.url, '_blank', 'noopener,noreferrer');
        if (!opened) {
          setPdfFallback({ fileName: voucher.fileName, url: res.url });
        }
      } else {
        setPreview({ voucher, url: res.url, failed: false });
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể mở chứng từ. Vui lòng thử lại.',
      );
    } finally {
      setLoadingId(null);
    }
  }

  async function reloadPreviewUrl() {
    if (!preview?.voucher.mediaId) return;
    setLoadingId(preview.voucher.mediaId);
    try {
      const res = await mediaApi.getDownloadUrl(preview.voucher.mediaId, 'original');
      setPreview({ voucher: preview.voucher, url: res.url, failed: false });
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể làm mới đường dẫn ảnh. Vui lòng thử lại.',
      );
    } finally {
      setLoadingId(null);
    }
  }

  if (items.length === 0) {
    return <p className="muted-text">{emptyText}</p>;
  }

  return (
    <div className="stack-sm">
      <ul className="voucher-viewer-list">
        {items.map((voucher, idx) => {
          const isPdf = voucher.mimeType === 'application/pdf';
          const sizeLabel = formatFileSize(voucher.sizeBytes);
          const isBusy = Boolean(voucher.mediaId && loadingId === voucher.mediaId);
          return (
            <li key={voucher.mediaId ?? `${voucher.fileName}-${idx}`} className="voucher-viewer-item">
              <div className="voucher-item-main">
                <span className="voucher-item-icon" aria-hidden="true">
                  {isPdf ? <FileText size={16} /> : <ImageIcon size={16} />}
                </span>
                <div className="voucher-item-info">
                  <span className="voucher-file-name" title={voucher.fileName}>
                    {voucher.fileName}
                  </span>
                  <span className="voucher-item-meta">
                    {isPdf ? 'Tệp PDF' : 'Hình ảnh'}
                    {sizeLabel ? ` · ${sizeLabel}` : ''}
                  </span>
                </div>
              </div>
              {voucher.mediaId ? (
                <Button
                  variant="secondary"
                  size="sm"
                  isLoading={isBusy}
                  onClick={() => void openVoucher(voucher)}
                >
                  {isPdf ? <ExternalLink size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                  <span>Xem chứng từ</span>
                </Button>
              ) : (
                <span className="badge badge-muted">Không còn tệp</span>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p className="ui-field-error" role="alert">
          {error}
        </p>
      )}

      {pdfFallback && (
        <div className="funds-warning-box" role="note">
          <span>
            Trình duyệt đã chặn cửa sổ bật lên cho <strong>{pdfFallback.fileName}</strong>.{' '}
            <a
              href={pdfFallback.url}
              target="_blank"
              rel="noopener noreferrer"
              className="voucher-direct-link"
            >
              Mở tệp PDF tại đây
            </a>
          </span>
        </div>
      )}

      <Modal
        isOpen={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.voucher.fileName ?? 'Xem chứng từ'}
        footer={
          <div className="funds-modal-footer">
            <Button
              variant="secondary"
              size="sm"
              isLoading={Boolean(preview?.voucher.mediaId && loadingId === preview.voucher.mediaId)}
              onClick={() => void reloadPreviewUrl()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Tải lại link</span>
            </Button>
            {preview?.url && (
              <a
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ui-btn ui-btn--secondary ui-btn--sm"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>Mở tab mới</span>
              </a>
            )}
            <Button variant="primary" size="sm" onClick={() => setPreview(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {preview && (
          <div className="voucher-preview-frame">
            {preview.failed ? (
              <div className="funds-state-box">
                <p className="funds-state-title">Không thể hiển thị ảnh</p>
                <p className="muted-text">
                  Đường dẫn tạm thời có thể đã hết hạn. Vui lòng bấm &quot;Tải lại link&quot;.
                </p>
              </div>
            ) : (
              <img
                src={preview.url}
                alt={preview.voucher.fileName}
                className="voucher-preview-img"
                onError={() =>
                  setPreview((prev) => (prev ? { ...prev, failed: true } : null))
                }
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
