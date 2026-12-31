import { Link2, RefreshCw } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import type { UnplacedProfileItem } from '../../lib/tree-api';
import { formatFeedError } from '../feed/feed-labels';
import type { PlaceProfileTarget } from '../genealogy/PlaceProfileDialog';
import { Button, Dialog } from '../ui';

export interface UnplacedDialogProps {
  isOpen: boolean;
  onClose: () => void;
  items: readonly UnplacedProfileItem[];
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  outOfScopeCount: number;
  isHead: boolean;
  onRefresh: () => void;
  onPlace: (target: PlaceProfileTarget) => void;
}

export function UnplacedDialog({
  isOpen,
  onClose,
  items,
  isFetching,
  isError,
  error,
  outOfScopeCount,
  isHead,
  onRefresh,
  onPlace,
}: UnplacedDialogProps) {
  const t = useT();

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('Hồ sơ chờ xếp vị trí')}
      size="md"
      footer={
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('Đóng')}
        </Button>
      }
    >
      <div className="tr-unplaced-head">
        <span className="tr-unplaced-meta">
          {items.length > 0
            ? t('{count} hồ sơ chờ xếp vị trí', { count: items.length })
            : t('Không còn hồ sơ chờ xếp vị trí.')}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          isLoading={isFetching}
          onClick={onRefresh}
        >
          <RefreshCw size={15} aria-hidden="true" />
          <span>{t('Làm mới')}</span>
        </Button>
      </div>

      {!isHead && outOfScopeCount > 0 && (
        <div className="tr-notice tr-notice--warning" role="status">
          <span className="tr-notice-text">
            {t('Còn {count} hồ sơ ngoài chi bạn quản lý, do Trưởng họ xử lý.', {
              count: outOfScopeCount,
            })}
          </span>
        </div>
      )}

      {isError ? (
        <div role="alert" className="alert alert-error">
          {t('Không tải được danh sách chờ xếp vị trí: {message}', {
            message: translateServerMessage(t, formatFeedError(error)),
          })}
        </div>
      ) : items.length > 0 ? (
        <ul className="tr-unplaced-list">
          {items.map((item) => {
            const metaParts = [
              item.generation != null
                ? t('Đời {generation}', { generation: item.generation })
                : t('Chưa rõ đời'),
              item.branchName ?? t('Toàn họ'),
              item.hasAccount ? t('Đã có tài khoản') : t('Chưa có tài khoản'),
            ];

            return (
              <li key={item.id} className="tr-unplaced-item">
                <div className="tr-unplaced-info">
                  <strong className="tr-unplaced-name">{item.fullName}</strong>
                  <span className="tr-unplaced-meta">{metaParts.join(', ')}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    onPlace({
                      id: item.id,
                      fullName: item.fullName,
                      branchId: item.branchId,
                      generation: item.generation,
                    })
                  }
                >
                  <Link2 size={15} aria-hidden="true" />
                  <span>{t('Nối vào cây')}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Dialog>
  );
}
