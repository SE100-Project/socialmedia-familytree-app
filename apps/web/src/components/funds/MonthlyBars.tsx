import { RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import { useLanguage, useT } from '../../lib/i18n';
import { Button } from '../ui';
import { formatMoney } from './fund-format';
import './funds.css';

export interface MonthlyBarItem {
  key: string;
  label: string;
  fullLabel?: string;
  income: number;
  expense: number;
}

export interface MonthlyBarsProps {
  months: MonthlyBarItem[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  title?: string;
  caption?: string;
}

function barHeightPercent(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(4, Math.round((value / max) * 100));
}

export function MonthlyBars({
  months,
  isLoading,
  isError,
  onRetry,
  title,
  caption,
}: MonthlyBarsProps) {
  const t = useT();
  const language = useLanguage();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const baseId = useId();
  const incomeLabel = t('Thu');
  const expenseLabel = t('Chi');

  const maxValue = months.reduce(
    (max, item) => Math.max(max, item.income, item.expense),
    0,
  );
  const allZero = months.length === 0 || maxValue === 0;

  return (
    <div className="fd-bars">
      {title && <h2 className="fd-card-title fd-card-title--aside">{title}</h2>}

      <div className="fd-bars-legend" aria-hidden="true">
        <span className="fd-bars-legend-item">
          <span className="fd-bars-dot fd-bars-dot--income" />
          <span>{incomeLabel}</span>
        </span>
        <span className="fd-bars-legend-item">
          <span className="fd-bars-dot fd-bars-dot--expense" />
          <span>{expenseLabel}</span>
        </span>
      </div>

      {isLoading ? (
        <div className="fd-bars-plot" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải số liệu thu chi')}</span>
          {[42, 68, 86, 54, 72, 60].map((pct, idx) => (
            <div key={idx} className="fd-bars-group" aria-hidden="true">
              <div className="fd-bars-columns">
                <span
                  className="fd-skel-bar fd-bars-bar"
                  style={{ height: `${pct}%` }}
                />
                <span
                  className="fd-skel-bar fd-bars-bar"
                  style={{ height: `${Math.max(20, pct - 24)}%` }}
                />
              </div>
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="fd-err-box" role="alert">
          <p className="fd-err-title">{t('Chưa tải được')}</p>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : allZero ? (
        <p className="fd-bars-empty">{t('Chưa có thu chi trong thời gian này')}</p>
      ) : (
        <>
          <div className="fd-bars-plot">
            {months.map((item, idx) => {
              const incomePct = barHeightPercent(item.income, maxValue);
              const expensePct = barHeightPercent(item.expense, maxValue);
              const isActive = activeKey === item.key;
              const tipPosClass =
                idx === 0
                  ? 'fd-bars-tip fd-bars-tip--start'
                  : idx === months.length - 1
                    ? 'fd-bars-tip fd-bars-tip--end'
                    : 'fd-bars-tip';
              const monthHeading = item.fullLabel ?? item.label;
              const tipId = `${baseId}-tip-${item.key}`;

              return (
                <div
                  key={item.key}
                  className="fd-bars-group-wrap"
                >
                  <button
                    type="button"
                    className="fd-bars-group"
                    aria-label={`${monthHeading}: ${incomeLabel} ${formatMoney(item.income, language)}, ${expenseLabel} ${formatMoney(item.expense, language)}`}
                    aria-describedby={isActive ? tipId : undefined}
                    onMouseEnter={() => setActiveKey(item.key)}
                    onMouseLeave={() => setActiveKey((curr) => (curr === item.key ? null : curr))}
                    onFocus={() => setActiveKey(item.key)}
                    onBlur={() => setActiveKey((curr) => (curr === item.key ? null : curr))}
                    onClick={() => setActiveKey((curr) => (curr === item.key ? null : item.key))}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && isActive) {
                        e.stopPropagation();
                        setActiveKey(null);
                      }
                    }}
                  >
                    <span className="fd-bars-columns" aria-hidden="true">
                      <span
                        className="fd-bars-bar fd-bars-bar--income"
                        style={{ height: `${incomePct}%` }}
                      />
                      <span
                        className="fd-bars-bar fd-bars-bar--expense"
                        style={{ height: `${expensePct}%` }}
                      />
                    </span>
                    <span className="fd-bars-label" aria-hidden="true">
                      {item.label}
                    </span>
                  </button>
                  {isActive && (
                    <span id={tipId} className={tipPosClass} role="tooltip">
                      <span className="fd-bars-tip-title">{monthHeading}</span>
                      <span className="fd-bars-tip-row">
                        <span>{incomeLabel}</span>
                        <strong className="fd-money">{formatMoney(item.income, language)}</strong>
                      </span>
                      <span className="fd-bars-tip-row">
                        <span>{expenseLabel}</span>
                        <strong className="fd-money">{formatMoney(item.expense, language)}</strong>
                      </span>
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <table className="visually-hidden">
            <caption>{caption ?? title ?? t('Thu và chi theo tháng')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Tháng')}</th>
                <th scope="col">{incomeLabel}</th>
                <th scope="col">{expenseLabel}</th>
              </tr>
            </thead>
            <tbody>
              {months.map((item) => (
                <tr key={item.key}>
                  <th scope="row">{item.fullLabel ?? item.label}</th>
                  <td>{formatMoney(item.income, language)}</td>
                  <td>{formatMoney(item.expense, language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
