import { ChevronRight, HousePlus, MailOpen, QrCode, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { MyJoinRequestItem } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { invitationsEnabled } from '../../lib/invitations';
import { AccountCodeStrip } from './AccountCodeStrip';
import { JoinHistory } from './JoinHistory';

export interface JoinOptionsProps {
  displayName: string | null;
  accountCode: string;
  copiedCode: boolean;
  pendingInviteCount: number;
  history: MyJoinRequestItem[];
  onCopyAccountCode: () => void;
  onSelectJoin: () => void;
  onSelectCreate: () => void;
}

export function JoinOptions({
  displayName,
  accountCode,
  copiedCode,
  pendingInviteCount,
  history,
  onCopyAccountCode,
  onSelectJoin,
  onSelectCreate,
}: JoinOptionsProps) {
  const t = useT();
  const featureInvite = invitationsEnabled && pendingInviteCount > 0;
  const featureCode = !featureInvite;

  return (
    <>
      <header className="ob-header">
        <h1 className="ob-title">{t('Tham gia dòng họ')}</h1>
        <p className="ob-greeting">
          {displayName
            ? t('Chào {name}, bạn muốn vào dòng họ bằng cách nào?', { name: displayName })
            : t('Bạn muốn vào dòng họ bằng cách nào?')}
        </p>
      </header>

      <div
        className={`ob-options-grid${invitationsEnabled ? '' : ' ob-options-grid--two'}`}
      >
        <article className={`ob-option-card${featureCode ? ' ob-option-card--featured' : ''}`}>
          <span className="ob-option-icon" aria-hidden="true">
            <QrCode size={24} />
          </span>
          <h2 className="ob-option-title">{t('Nhập mã')}</h2>
          <p className="ob-option-desc">
            {t('Mã gia phả của dòng họ, hoặc mã tài khoản của người thân.')}
          </p>
          <div className="ob-option-action">
            {featureCode ? (
              <button type="button" className="ob-btn-gold" onClick={onSelectJoin}>
                {t('Nhập mã')}
              </button>
            ) : (
              <button
                type="button"
                className="ui-btn ui-btn--secondary ui-btn--md"
                onClick={onSelectJoin}
              >
                {t('Nhập mã')}
              </button>
            )}
          </div>
        </article>

        {invitationsEnabled && (
          <article
            className={`ob-option-card${featureInvite ? ' ob-option-card--featured' : ''}`}
          >
            <span className="ob-option-icon" aria-hidden="true">
              <MailOpen size={24} />
            </span>
            <h2 className="ob-option-title">{t('Nhận lời mời')}</h2>
            <p className="ob-option-desc">
              {pendingInviteCount > 0
                ? t('{count} lời mời đang chờ bạn trả lời.', { count: pendingInviteCount })
                : t('Chưa có lời mời nào.')}
            </p>
            <div className="ob-option-action">
              {featureInvite ? (
                <Link to="/onboarding/invitations" className="ob-btn-gold">
                  {t('Xem lời mời')}
                </Link>
              ) : (
                <Link
                  to="/onboarding/invitations"
                  className="ui-btn ui-btn--secondary ui-btn--md"
                >
                  {t('Xem lời mời')}
                </Link>
              )}
            </div>
          </article>
        )}

        <article className="ob-option-card">
          <span className="ob-option-icon" aria-hidden="true">
            <HousePlus size={24} />
          </span>
          <h2 className="ob-option-title">{t('Khởi tạo dòng họ')}</h2>
          <p className="ob-option-desc">{t('Dành cho người lập gia phả lần đầu.')}</p>
          <div className="ob-option-action">
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--md"
              onClick={onSelectCreate}
            >
              {t('Tạo họ mới')}
            </button>
          </div>
        </article>
      </div>

      <AccountCodeStrip
        accountCode={accountCode}
        copied={copiedCode}
        onCopy={onCopyAccountCode}
      />

      <Link to="/account" className="ob-banner-link">
        <ShieldCheck size={20} className="ob-banner-link-icon" aria-hidden="true" />
        <span className="ob-banner-link-text">
          {t('Bật Google Authenticator để tự lấy lại mật khẩu khi cần')}
        </span>
        <ChevronRight size={20} className="ob-banner-link-icon" aria-hidden="true" />
      </Link>

      <JoinHistory items={history} />
    </>
  );
}
