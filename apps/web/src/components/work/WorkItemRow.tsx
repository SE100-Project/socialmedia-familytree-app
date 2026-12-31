import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { ageLabel, type WorkItem } from './work-queue';

export function WorkItemRow({ item, today }: { item: WorkItem; today: string }) {
  const t = useT();
  const Icon = item.icon;
  const age = ageLabel(t, item.createdAt, today);
  const badge = item.waitingForSender
    ? { label: t('Chờ người gửi'), tone: 'muted' }
    : item.justReplied
      ? { label: t('Vừa bổ sung'), tone: 'brand' }
      : age;
  return (
    <li className="wk-row">
      <span className={`wk-icon wk-icon--${item.tone}`} aria-hidden="true">
        <Icon size={22} />
      </span>
      <span className="wk-copy">
        <span className="wk-title">{item.title}</span>
        <span className="wk-sub">{item.subtitle}</span>
      </span>
      <span className={`badge badge-${badge.tone} wk-badge`}>{badge.label}</span>
      <Link
        to={item.to}
        className="ui-btn ui-btn--secondary ui-btn--sm wk-action"
        aria-label={`${t(item.actionLabel)}: ${item.title}`}
      >
        <span className="wk-action-label">{t(item.actionLabel)}</span>
      </Link>
    </li>
  );
}
