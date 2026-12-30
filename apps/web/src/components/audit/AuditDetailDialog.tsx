import { useQuery } from '@tanstack/react-query';
import { auditApi, type AuditLogItem } from '../../lib/audit-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import { Button, Dialog } from '../ui';
import { auditActionLabel, auditActorLabel, auditDetailRows, formatAuditTime } from './audit-model';
import './audit.css';

export function AuditDetailDialog({ item, onClose }: { item: AuditLogItem; onClose: () => void }) {
  const t = useT();
  const { user } = useMe();
  // Danh sách đã có đủ dữ liệu; hỏi lại máy chủ để chắc là bản ghi mới nhất được phép xem.
  const detail = useQuery({
    queryKey: ['audit-logs', 'detail', item.id],
    queryFn: () => auditApi.getById(item.id),
  });
  const log = detail.data ?? item;
  const rows = auditDetailRows(log);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(auditActionLabel(log.action))}
      size="lg"
      footer={
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('Đóng')}
        </Button>
      }
    >
      <dl className="au-facts">
        <dt>{t('Thời gian')}</dt>
        <dd>{formatAuditTime(t, log.at)}</dd>
        <dt>{t('Người thực hiện')}</dt>
        <dd>{auditActorLabel(t, log, user?.id)}</dd>
        {log.reason && (
          <>
            <dt>{t('Lý do')}</dt>
            <dd>{translateServerMessage(t, log.reason)}</dd>
          </>
        )}
      </dl>
      {rows.length > 0 ? (
        <table className="au-diff">
          <thead>
            <tr>
              <th scope="col">{t('Thông tin')}</th>
              <th scope="col">{t('Trước khi đổi')}</th>
              <th scope="col">{t('Sau khi đổi')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={row.changed ? 'is-changed' : undefined}>
                <th scope="row">{t(row.label)}</th>
                <td>
                  <span className="au-diff-tag">{t('Trước khi đổi')}: </span>
                  {row.beforeMapped ? t(row.beforeText) : row.beforeText}
                </td>
                <td>
                  <span className="au-diff-tag">{t('Sau khi đổi')}: </span>
                  {row.afterMapped ? t(row.afterText) : row.afterText}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="au-empty">{t('Không có thông tin thêm')}</p>
      )}
    </Dialog>
  );
}
