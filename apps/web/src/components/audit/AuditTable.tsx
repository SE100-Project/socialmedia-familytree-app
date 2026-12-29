import type { AuditLogItem } from '../../lib/audit-api';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';
import {
  auditActionLabel,
  auditActorLabel,
  auditEntityLabel,
  auditIcon,
  auditSubject,
  formatAuditTime,
} from './audit-model';
import './audit.css';

export function AuditTable({
  items,
  label,
  onOpen,
}: {
  items: readonly AuditLogItem[];
  label: string;
  onOpen: (item: AuditLogItem) => void;
}) {
  const t = useT();
  const { user } = useMe();

  return (
    <div>
      <div className="au-head" aria-hidden="true">
        <span>{t('Thời gian')}</span>
        <span>{t('Việc đã làm')}</span>
        <span>{t('Người thực hiện')}</span>
      </div>
      <ul className="au-list" aria-label={label}>
        {items.map((item) => {
          const Icon = auditIcon(item.entityType);
          const subject = auditSubject(item);
          const group = t(auditEntityLabel(item.entityType));
          return (
            <li key={item.id}>
              <button type="button" className="au-row" onClick={() => onOpen(item)}>
                <span className="au-time">{formatAuditTime(t, item.at)}</span>
                <span className="au-main">
                  <span className="au-icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <span className="au-copy">
                    <span className="au-action">{t(auditActionLabel(item.action))}</span>
                    <span className="au-sub">{subject ? `${group} · ${subject}` : group}</span>
                  </span>
                </span>
                <span className="au-actor">{auditActorLabel(t, item, user?.id)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
