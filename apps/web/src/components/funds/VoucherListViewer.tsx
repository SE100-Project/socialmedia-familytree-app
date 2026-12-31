import { ExternalLink, Eye, FileText, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { formatFileSize, type FundTransactionVoucher } from '../../lib/funds-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { mediaApi } from '../../lib/media-api';
import { Button, Dialog } from '../ui';
import { formatFundError } from './fund-format';
import './funds.css';

interface VoucherListViewerProps {
  items: FundTransactionVoucher[];
  emptyText?: string;
}

interface PreviewState {
  voucher: FundTransactionVoucher;
  url: string;
  failed: boolean;
}

export function VoucherListViewer({ items, emptyText }: VoucherListViewerProps) {
  const t = useT();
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
      setError(formatFundError(err));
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
      setError(formatFundError(err));
    } finally {
      setLoadingId(null);
    }
  }

  if (items.length === 0) {
    return (
      <p className="fd-tbl-sub">
        {emptyText ?? t('Không có chứng từ đính kèm.')}
      </p>
    );
  }

  return (
    <div className="fd-dlg-form">
      <ul className="fd-voucher-list">
        {items.map((voucher, idx) => {
          const isPdf = voucher.mimeType === 'application/pdf';
          const sizeLabel = formatFileSize(voucher.sizeBytes);
          const isBusy = Boolean(voucher.mediaId && loadingId === voucher.mediaId);
          const metaParts = [isPdf ? t('Tệp PDF') : t('Hình ảnh'), sizeLabel].filter(Boolean);

          return (
            <li
              key={voucher.mediaId ?? `${voucher.fileName}-${idx}`}
              className="fd-voucher-row"
            >
              <div className="fd-voucher-main">
                <span className="fd-voucher-icon" aria-hidden="true">
                  {isPdf ? <FileText size={18} /> : <ImageIcon size={18} />}
                </span>
                <div className="fd-voucher-info">
                  <span className="fd-voucher-name" title={voucher.fileName}>
                    {voucher.fileName}
                  </span>
                  <span className="fd-voucher-meta">{metaParts.join(', ')}</span>
                </div>
              </div>

              {voucher.mediaId ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  isLoading={isBusy}
                  onClick={() => void openVoucher(voucher)}
                >
                  {isPdf ? (
                    <ExternalLink size={14} aria-hidden="true" />
                  ) : (
                    <Eye size={14} aria-hidden="true" />
                  )}
                  <span>{t('Xem')}</span>
                </Button>
              ) : (
                <span className="badge badge-muted">{t('Không còn tệp')}</span>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p className="ui-field-error" role="alert">
          {translateServerMessage(t, error)}
        </p>
      )}

      {pdfFallback && (
        <div className="fd-dlg-warn" role="note">
          <span>
            {t('Trình duyệt đã chặn cửa sổ bật lên cho {name}.', { name: pdfFallback.fileName })}{' '}
            <a href={pdfFallback.url} target="_blank" rel="noopener noreferrer">
              {t('Mở tệp PDF tại đây')}
            </a>
          </span>
        </div>
      )}

      <Dialog
        isOpen={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.voucher.fileName ?? t('Xem chứng từ')}
        size="lg"
        footer={
          <div className="fd-dlg-footer">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={Boolean(preview?.voucher.mediaId && loadingId === preview.voucher.mediaId)}
              onClick={() => void reloadPreviewUrl()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{t('Tải lại')}</span>
            </Button>
            {preview?.url && (
              <a
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer"
                className="ui-btn ui-btn--secondary ui-btn--sm"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>{t('Mở tab mới')}</span>
              </a>
            )}
            <Button type="button" variant="primary" size="sm" onClick={() => setPreview(null)}>
              {t('Đóng')}
            </Button>
          </div>
        }
      >
        {preview && (
          <div className="fd-preview-frame">
            {preview.failed ? (
              <div className="fd-err-box">
                <p className="fd-err-title">{t('Không thể hiển thị ảnh')}</p>
                <p className="fd-err-desc">
                  {t('Đường dẫn tạm thời có thể đã hết hạn. Bấm Tải lại để lấy đường dẫn mới.')}
                </p>
              </div>
            ) : (
              <img
                src={preview.url}
                alt={preview.voucher.fileName}
                className="fd-preview-img"
                onError={() =>
                  setPreview((prev) => (prev ? { ...prev, failed: true } : null))
                }
              />
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
