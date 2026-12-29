import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  FontSizeControl,
  LanguageControl,
  ThemeControl,
} from '../components/layout/DisplayControls';
import { useT } from '../lib/i18n';

export function AppearancePage() {
  const t = useT();

  return (
    <div className="appearance-page">
      <div className="appearance-header">
        <Link to="/menu" className="appearance-back-btn" aria-label={t('Quay lại')}>
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
        <h1 className="appearance-title">{t('Giao diện và ngôn ngữ')}</h1>
      </div>

      <section className="card appearance-card">
        <h2 className="appearance-card-title">{t('Giao diện')}</h2>
        <ThemeControl />
      </section>

      <section className="card appearance-card">
        <h2 className="appearance-card-title">{t('Ngôn ngữ')}</h2>
        <LanguageControl />
      </section>

      <section className="card appearance-card">
        <h2 className="appearance-card-title">{t('Cỡ chữ')}</h2>
        <FontSizeControl />
      </section>
    </div>
  );
}
