import { ArrowDown, Circle, CircleCheck, UserRound } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { Avatar } from '../ui';
import type { Succession } from './use-succession';

const PREVIOUS_STATUS: Record<string, string> = {
  ALIVE: 'Trưởng họ cũ, còn sống theo hồ sơ',
  DECEASED: 'Trưởng họ cũ, đã ghi nhận qua đời',
  REMOVED: 'Trưởng họ cũ, hồ sơ khuyết danh',
};

export function SituationCard({ succession }: { succession: Succession }) {
  const t = useT();
  const { context, previousHead, successor, live, values } = succession;
  const code = values.successorProfileId.trim();
  const hasCode = Boolean(code) && !live.successorProfileId;

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="situation-title">
      <h2 id="situation-title" className="rq-card-title rq-card-title--aside">
        {t('Tình huống')}
      </h2>
      <p className="sc-clan-name">{context?.clanName}</p>
      <div className="sc-person">
        <Avatar name={previousHead?.fullName} size={40} decorative />
        <span className="sc-person-copy">
          <span className="sc-person-name">{previousHead?.fullName ?? t('Chưa có thông tin')}</span>
          <span className="sc-person-sub">
            {succession.incumbentAlive
              ? t('Trưởng họ đương nhiệm, còn sống')
              : t(PREVIOUS_STATUS[previousHead?.status ?? ''] ?? 'Trưởng họ cũ')}
          </span>
        </span>
      </div>
      <ArrowDown size={20} aria-hidden="true" className="sc-arrow" />
      <div className="sc-person">
        {successor && hasCode ? (
          <Avatar name={successor.fullName} size={40} tone="hoe" decorative />
        ) : (
          <span className="sc-person-empty" aria-hidden="true">
            <UserRound size={20} />
          </span>
        )}
        <span className="sc-person-copy">
          <span className="sc-person-name">
            {hasCode ? (successor?.fullName ?? code) : t('Chưa chọn')}
          </span>
          <span className="sc-person-sub">{t('Người kế nhiệm')}</span>
        </span>
      </div>
    </section>
  );
}

export function ConditionsCard({ succession }: { succession: Succession }) {
  const t = useT();
  const { previousHead, isFallback, needsDeathRecord, live } = succession;
  const conditions = [
    needsDeathRecord
      ? {
          label: t('Có ngày mất của Trưởng họ cũ'),
          done: !live.deathDate && !live.deathCalendar && !live.burialPlace,
        }
      : {
          label: t('Trưởng họ cũ đã được ghi nhận qua đời'),
          done: previousHead?.status === 'DECEASED',
        },
    { label: t('Đã chọn người kế nhiệm'), done: !live.successorProfileId },
    isFallback
      ? { label: t('Có biên bản họp họ'), done: !live.evidenceNote }
      : { label: t('Hơn nửa số chi đồng ý'), done: succession.agreed },
  ];

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="conditions-title">
      <h2 id="conditions-title" className="rq-card-title rq-card-title--aside">
        {t('Kiểm tra điều kiện')}
      </h2>
      <ul className="sc-conditions">
        {conditions.map(({ label, done }) => (
          <li key={label} className={done ? 'is-done' : undefined}>
            {done ? (
              <CircleCheck size={20} aria-hidden="true" />
            ) : (
              <Circle size={20} aria-hidden="true" />
            )}
            <span>
              {label}
              <span className="visually-hidden">
                {done ? `, ${t('đã đủ')}` : `, ${t('còn thiếu')}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
