import { Compass } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { LanguageControl, ThemeControl } from '../components/layout/DisplayControls';
import '../components/layout/app-shell.css';
import { useT } from '../lib/i18n';
import { getDefaultRouteForUser, useMe } from '../lib/me';
import './not-found-page.css';

export function NotFoundPage() {
  const t = useT();
  const { user, loading } = useMe();
  const navigate = useNavigate();

  const homeTarget = !loading && user ? getDefaultRouteForUser(user) : '/login';
  const homeLabel = !loading && user ? t('Về trang chính') : t('Về trang đăng nhập');

  return (
    <div className="nf-page" data-surface="chrome">
      <main className="nf-content">
        <div className="nf-art" aria-hidden="true">
          <svg className="nf-rings" viewBox="0 0 320 320" fill="none">
            <circle cx="160" cy="160" r="144.5" stroke="var(--bg-chrome-raised)" strokeWidth="11" />
            <circle cx="160" cy="160" r="103" stroke="var(--brand-fill)" strokeWidth="11" />
            <circle cx="160" cy="160" r="61" stroke="var(--bg-chrome-raised)" strokeWidth="11" />
            <circle cx="160" cy="160" r="46" fill="var(--gold)" />
          </svg>
          <span className="nf-center-icon">
            <Compass size={40} />
          </span>
        </div>

        <h1 className="nf-title">{t('Không tìm thấy trang này')}</h1>
        <p className="nf-desc">{t('Đường dẫn có thể đã cũ hoặc bài viết đã được xóa.')}</p>

        <div className="nf-actions">
          <button
            type="button"
            className="nf-btn-primary"
            onClick={() => navigate(homeTarget, { replace: true })}
          >
            {homeLabel}
          </button>
          <button type="button" className="nf-btn-back" onClick={() => navigate(-1)}>
            {t('Quay lại')}
          </button>
        </div>
      </main>

      <footer className="nf-foot">
        <ThemeControl />
        <LanguageControl />
      </footer>
    </div>
  );
}
