import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { BrandMark } from '../layout/BrandMark';
import { LanguageControl, ThemeControl } from '../layout/DisplayControls';
import '../layout/app-shell.css';
import { Stepper } from '../ui/Stepper';
import { RingsArt } from './RingsArt';
import './auth.css';

export interface AuthLayoutProps {
  heroTitle: string;
  heroText: string;
  level: 2 | 3 | 4 | 5;
  title: string;
  lead?: ReactNode;
  steps?: { labels: string[]; current: number; ariaLabel: string };
  children: ReactNode;
}

export function AuthLayout({
  heroTitle,
  heroText,
  level,
  title,
  lead,
  steps,
  children,
}: AuthLayoutProps) {
  const t = useT();

  return (
    <div className="gx-page">
      <aside className="gx-hero" aria-label={t('Giới thiệu Gia Phả Số')}>
        <div className="gx-brand">
          <BrandMark size={40} tone="on-chrome" />
          <span className="gx-brand-name">Gia Phả Số</span>
        </div>
        <div className="gx-hero-copy">
          <p className="gx-hero-title">{heroTitle}</p>
          <p className="gx-hero-text">{heroText}</p>
        </div>
        <RingsArt level={level} />
      </aside>

      <main className="gx-main">
        <div className="gx-form">
          <div className="gx-head">
            {steps && (
              <Stepper
                steps={steps.labels}
                current={steps.current}
                ariaLabel={steps.ariaLabel}
                className="gx-stepper"
              />
            )}
            <h1 className="gx-title">{title}</h1>
            {steps && (
              <p className="gx-step-text">
                {t('Bước {current} trên {total}', {
                  current: steps.current + 1,
                  total: steps.labels.length,
                })}
              </p>
            )}
            {lead && <p className="gx-lead">{lead}</p>}
          </div>

          <div className="gx-body">
            <div className="gx-body-inner">{children}</div>
          </div>
        </div>

        <div className="gx-foot">
          <div className="gx-foot-controls">
            <ThemeControl />
            <LanguageControl />
          </div>
          <Link to="/privacy" className="gx-privacy-link">
            {t('Chính sách quyền riêng tư')}
          </Link>
        </div>
      </main>
    </div>
  );
}
