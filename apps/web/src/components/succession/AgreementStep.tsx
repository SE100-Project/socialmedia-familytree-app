import { Check } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { HelpTip } from '../ui';
import type { Succession } from './use-succession';

export function AgreementStep({ succession }: { succession: Succession }) {
  const t = useT();
  const { context, branchHeads, agreedBranchIds, agreed, errors } = succession;
  if (!context) return null;
  const { requiredAgreements: needed, activeBranchHeadCount: total } = context;
  const progress = needed > 0 ? Math.min(100, (agreedBranchIds.length / needed) * 100) : 0;
  const counted = new Set(branchHeads.map((head) => head.branchId));
  const notCounted = [...succession.branchNameById].filter(([id]) => !counted.has(id));

  return (
    <section className="rq-card sc-stack" aria-labelledby="agreement-title">
      <div className="sc-card-head">
        <div className="sc-card-title">
          <h2 id="agreement-title" className="rq-card-title">
            {t('Ý kiến các chi')}
          </h2>
          <HelpTip label={t('Cách tính')}>
            {t('Chỉ tính chi đang có Trưởng chi. Cần hơn nửa số chi đồng ý.')}
          </HelpTip>
        </div>
        <span
          role="status"
          className={`badge sc-count ${agreed ? 'badge-success' : 'badge-accent'}`}
        >
          {agreed && <Check size={14} aria-hidden="true" />}
          {t('{count} trên {total} chi, cần {needed}', {
            count: agreedBranchIds.length,
            total,
            needed,
          })}
        </span>
      </div>
      <div
        role="progressbar"
        className={`sc-track${agreed ? ' is-met' : ''}`}
        aria-label={t('Số chi đồng ý')}
        aria-valuemin={0}
        aria-valuemax={needed}
        aria-valuenow={Math.min(agreedBranchIds.length, needed)}
      >
        <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress / 100))})` }} />
      </div>
      <ul className="sc-branches">
        {branchHeads.map((head) => {
          const checked = agreedBranchIds.includes(head.branchId);
          return (
            <li key={head.branchId}>
              <label className={`sc-branch${checked ? ' is-checked' : ''}`}>
                <span className="sc-branch-name">{head.branchName}</span>
                <span className="sc-branch-agree">{t('Đồng ý')}</span>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => succession.toggleBranch(head.branchId)}
                />
              </label>
            </li>
          );
        })}
        {notCounted.map(([id, name]) => (
          <li key={id} className="sc-branch">
            <span className="sc-branch-name">{name}</span>
            <span className="badge badge-muted">{t('Không tính')}</span>
          </li>
        ))}
      </ul>
      {errors.agreedBranchIds && (
        <p role="alert" className="alert alert-error sc-error">
          {t('Cần ít nhất {needed} chi đồng ý.', { needed })}
        </p>
      )}
    </section>
  );
}
