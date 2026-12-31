import { useQueries } from '@tanstack/react-query';
import { CloudOff, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import {
  FUND_LEDGER_QUERY_KEYS,
  fundLedgerApi,
  type FundPeriodQuery,
} from '../../lib/fund-ledger-api';
import { useLanguage, useT, type Language } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import type { FinancialReportResponse } from '../../lib/reports-api';
import { formatFundError, formatMoney } from '../funds/fund-format';
import { MonthlyBars, type MonthlyBarItem } from '../funds/MonthlyBars';
import { Button } from '../ui';
import '../funds/funds.css';
import './reports.css';

const BAR_STALE_TIME_MS = 5 * 60_000;
const MAX_REPORT_MONTHS = 12;

export interface PeriodMonthSpec {
  key: string;
  monthNum: number;
  year: number;
  /** Tháng trọn trong kỳ thì `{ month }`; tháng lẻ thì `{ from, to }` đã kẹp vào kỳ. */
  query: FundPeriodQuery;
}

const PERIOD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Số tháng lịch mà kỳ chạm tới; kỳ sai định dạng hoặc ngược thì 0. */
export function countPeriodMonths(from: string, to: string): number {
  const fromMatch = PERIOD_DATE_RE.exec(from.trim());
  const toMatch = PERIOD_DATE_RE.exec(to.trim());
  if (!fromMatch || !toMatch) return 0;
  const startTotal = Number(fromMatch[1]) * 12 + (Number(fromMatch[2]) - 1);
  const endTotal = Number(toMatch[1]) * 12 + (Number(toMatch[2]) - 1);
  return endTotal < startTotal ? 0 : endTotal - startTotal + 1;
}

export function buildMonthsInPeriod(from: string, to: string): PeriodMonthSpec[] {
  const fromKey = from.trim();
  const toKey = to.trim();
  const fromMatch = PERIOD_DATE_RE.exec(fromKey);
  const toMatch = PERIOD_DATE_RE.exec(toKey);
  if (!fromMatch || !toMatch) return [];

  const startTotal = Number(fromMatch[1]) * 12 + (Number(fromMatch[2]) - 1);
  const endTotal = Number(toMatch[1]) * 12 + (Number(toMatch[2]) - 1);
  if (endTotal < startTotal) return [];

  const effectiveStart = Math.max(startTotal, endTotal - (MAX_REPORT_MONTHS - 1));
  const result: PeriodMonthSpec[] = [];
  for (let total = effectiveStart; total <= endTotal; total += 1) {
    const year = Math.floor(total / 12);
    const monthNum = (total % 12) + 1;
    const key = `${year}-${String(monthNum).padStart(2, '0')}`;
    const monthStart = `${key}-01`;
    const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
    const monthEnd = `${key}-${String(lastDay).padStart(2, '0')}`;
    result.push({
      key,
      monthNum,
      year,
      query:
        fromKey <= monthStart && toKey >= monthEnd
          ? { month: key }
          : {
              from: fromKey > monthStart ? fromKey : monthStart,
              to: toKey < monthEnd ? toKey : monthEnd,
            },
    });
  }
  return result;
}

function formatGeneratedAt(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export interface FinancialReportProps {
  report: FinancialReportResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  onSelectFund: (fundId: string) => void;
}

export function FinancialReport({
  report,
  isLoading,
  isError,
  error,
  onRetry,
  onSelectFund,
}: FinancialReportProps) {
  const t = useT();
  const language = useLanguage();

  const funds = report?.funds ?? [];
  const singleFund = funds.length === 1 ? funds[0] : null;

  const periodMonths = useMemo(
    () => (singleFund && report ? buildMonthsInPeriod(report.from, report.to) : []),
    [singleFund, report],
  );

  const monthlyQueries = useQueries({
    queries: periodMonths.map((m) => ({
      queryKey: FUND_LEDGER_QUERY_KEYS.periodSummary(singleFund?.fundId ?? '', m.query),
      enabled: Boolean(singleFund),
      staleTime: BAR_STALE_TIME_MS,
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        fundLedgerApi.getFundSummary(singleFund!.fundId, m.query, signal),
    })),
  });

  const monthlyLoading = Boolean(singleFund) && monthlyQueries.some((q) => q.isLoading);
  const monthlyError = Boolean(singleFund) && monthlyQueries.some((q) => q.isError);
  const monthlyItems = useMemo<MonthlyBarItem[]>(
    () =>
      periodMonths.map((m, idx) => {
        const data = monthlyQueries[idx]?.data;
        return {
          key: m.key,
          label: String(m.monthNum),
          fullLabel: t('Tháng {month}/{year}', { month: m.monthNum, year: m.year }),
          income: data?.totalIncome ?? 0,
          expense: data?.totalExpense ?? 0,
        };
      }),
    [periodMonths, monthlyQueries, t],
  );

  function handleRetryMonthly() {
    for (const q of monthlyQueries) {
      if (q.isError) void q.refetch();
    }
  }

  if (isLoading) {
    return (
      <div className="rpt-stack" aria-busy="true">
        <span className="visually-hidden">{t('Đang tải báo cáo tài chính')}</span>
        <div className="rpt-kpi-grid" aria-hidden="true">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="rpt-kpi-card">
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--kpi" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
        <div className="rpt-card" aria-hidden="true">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="fd-skel-row">
              <span className="fd-skel-bar fd-skel-bar--md" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <section className="rpt-card rpt-err" role="alert">
        <span className="rpt-err-icon" aria-hidden="true">
          <CloudOff size={28} />
        </span>
        <h2 className="rpt-err-title">{t('Chưa tải được')}</h2>
        <p className="rpt-err-desc">{translateServerMessage(t, formatFundError(error))}</p>
        <Button type="button" variant="primary" size="sm" onClick={onRetry}>
          <RefreshCw size={15} aria-hidden="true" />
          <span>{t('Thử lại')}</span>
        </Button>
      </section>
    );
  }

  if (!report) return null;

  if (funds.length === 0) {
    return (
      <section className="rpt-card rpt-empty">
        <FileSpreadsheet size={28} aria-hidden="true" />
        <p className="rpt-guard-title">{t('Chưa có quỹ phù hợp trong phạm vi quản lý')}</p>
      </section>
    );
  }

  const incomeColLabel = t('Thu');
  const expenseColLabel = language === 'en' ? t('Khoản chi') : 'Chi';

  return (
    <div className="rpt-stack">
      {singleFund && (
        <>
          <section className="rpt-kpi-grid" aria-label={t('Tổng hợp tài chính')}>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <span className="rpt-kpi-label">{t('Tổng thu')}</span>
                {singleFund.incomeFromReversals > 0 && (
                  <span className="rpt-kpi-sub">
                    {t('Có {amount} từ khoản đảo', {
                      amount: formatMoney(singleFund.incomeFromReversals, language),
                    })}
                  </span>
                )}
              </div>
              <strong className="rpt-kpi-value rpt-money--income">
                {formatMoney(singleFund.totalIncome, language)}
              </strong>
            </div>

            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <span className="rpt-kpi-label">{t('Tổng chi')}</span>
                {singleFund.expenseFromReversals > 0 && (
                  <span className="rpt-kpi-sub">
                    {t('Có {amount} từ khoản đảo', {
                      amount: formatMoney(singleFund.expenseFromReversals, language),
                    })}
                  </span>
                )}
              </div>
              <strong className="rpt-kpi-value">
                {formatMoney(singleFund.totalExpense, language)}
              </strong>
            </div>

            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <span className="rpt-kpi-label">{t('Còn lại')}</span>
                <span className="rpt-kpi-sub">
                  {t('Đầu kỳ {amount}', {
                    amount: formatMoney(singleFund.openingBalance, language),
                  })}
                </span>
              </div>
              <strong
                className={`rpt-kpi-value${singleFund.closingBalance < 0 ? ' rpt-money--danger' : ''}`}
              >
                {formatMoney(singleFund.closingBalance, language)}
              </strong>
            </div>
          </section>

          <section className="rpt-card">
            <MonthlyBars
              title={
                countPeriodMonths(report.from, report.to) > MAX_REPORT_MONTHS
                  ? t('Thu và chi 12 tháng cuối kỳ')
                  : t('Thu và chi theo tháng')
              }
              months={monthlyItems}
              isLoading={monthlyLoading}
              isError={monthlyError}
              onRetry={handleRetryMonthly}
            />
          </section>
        </>
      )}

      <section className="rpt-card" aria-labelledby="rpt-fin-funds-title">
        <div className="rpt-card-head">
          <h2 id="rpt-fin-funds-title" className="rpt-card-title">
            {t('Theo từng quỹ')}
          </h2>
        </div>

        <div className="rpt-table-wrap">
          <table className="rpt-tbl">
            <thead>
              <tr>
                <th scope="col">{t('Quỹ')}</th>
                <th scope="col">{t('Phạm vi')}</th>
                <th scope="col" className="rpt-num">
                  {t('Đầu kỳ')}
                </th>
                <th scope="col" className="rpt-num">
                  {incomeColLabel}
                </th>
                <th scope="col" className="rpt-num">
                  {expenseColLabel}
                </th>
                <th scope="col" className="rpt-num">
                  {t('Cuối kỳ')}
                </th>
                <th scope="col" className="rpt-num">
                  {t('Số khoản')}
                </th>
              </tr>
            </thead>
            <tbody>
              {funds.map((fund) => {
                const scopeLabel =
                  fund.scope === 'CLAN' ? t('Toàn họ') : (fund.branchName ?? t('Theo chi'));
                return (
                  <tr key={fund.fundId}>
                    <td>
                      <div className="rpt-cell-stack">
                        <button
                          type="button"
                          className="rpt-fund-link"
                          onClick={() => onSelectFund(fund.fundId)}
                        >
                          {fund.name}
                        </button>
                        <span className="rpt-cell-sub">{fund.code}</span>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${fund.scope === 'CLAN' ? 'badge-info' : 'badge-muted'}`}
                      >
                        {scopeLabel}
                      </span>
                    </td>
                    <td className="rpt-num">{formatMoney(fund.openingBalance, language)}</td>
                    <td className="rpt-num">
                      <div className="rpt-cell-stack">
                        <strong className="rpt-money rpt-money--income">
                          {formatMoney(fund.totalIncome, language)}
                        </strong>
                        {fund.incomeFromReversals > 0 && (
                          <span className="rpt-cell-sub">
                            {t('Có {amount} từ khoản đảo', {
                              amount: formatMoney(fund.incomeFromReversals, language),
                            })}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="rpt-num">
                      <div className="rpt-cell-stack">
                        <strong className="rpt-money">
                          {formatMoney(fund.totalExpense, language)}
                        </strong>
                        {fund.expenseFromReversals > 0 && (
                          <span className="rpt-cell-sub">
                            {t('Có {amount} từ khoản đảo', {
                              amount: formatMoney(fund.expenseFromReversals, language),
                            })}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="rpt-num">
                      <strong
                        className={`rpt-money${fund.closingBalance < 0 ? ' rpt-money--danger' : ''}`}
                      >
                        {formatMoney(fund.closingBalance, language)}
                      </strong>
                    </td>
                    <td className="rpt-num">{fund.transactionCount}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="rpt-mobile-list">
          {funds.map((fund) => {
            const scopeLabel =
              fund.scope === 'CLAN' ? t('Toàn họ') : (fund.branchName ?? t('Theo chi'));
            return (
              <div key={fund.fundId} className="rpt-mobile-item">
                <div className="rpt-mobile-top">
                  <div className="rpt-cell-stack">
                    <button
                      type="button"
                      className="rpt-fund-link"
                      onClick={() => onSelectFund(fund.fundId)}
                    >
                      {fund.name}
                    </button>
                    <span className="rpt-cell-sub">{fund.code}</span>
                  </div>
                  <span
                    className={`badge ${fund.scope === 'CLAN' ? 'badge-info' : 'badge-muted'}`}
                  >
                    {scopeLabel}
                  </span>
                </div>
                <dl className="rpt-mobile-kv">
                  <div>
                    <dt>{t('Đầu kỳ')}</dt>
                    <dd className="rpt-money">{formatMoney(fund.openingBalance, language)}</dd>
                  </div>
                  <div>
                    <dt>{t('Cuối kỳ')}</dt>
                    <dd
                      className={`rpt-money${fund.closingBalance < 0 ? ' rpt-money--danger' : ''}`}
                    >
                      {formatMoney(fund.closingBalance, language)}
                    </dd>
                  </div>
                  <div>
                    <dt>{incomeColLabel}</dt>
                    <dd className="rpt-money rpt-money--income">
                      {formatMoney(fund.totalIncome, language)}
                    </dd>
                    {fund.incomeFromReversals > 0 && (
                      <span className="rpt-cell-sub">
                        {t('Có {amount} từ khoản đảo', {
                          amount: formatMoney(fund.incomeFromReversals, language),
                        })}
                      </span>
                    )}
                  </div>
                  <div>
                    <dt>{expenseColLabel}</dt>
                    <dd className="rpt-money">{formatMoney(fund.totalExpense, language)}</dd>
                    {fund.expenseFromReversals > 0 && (
                      <span className="rpt-cell-sub">
                        {t('Có {amount} từ khoản đảo', {
                          amount: formatMoney(fund.expenseFromReversals, language),
                        })}
                      </span>
                    )}
                  </div>
                  <div>
                    <dt>{t('Số khoản')}</dt>
                    <dd>{fund.transactionCount}</dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      </section>

      <p className="rpt-updated">
        {t('Cập nhật lúc {time}', { time: formatGeneratedAt(report.generatedAt, language) })}
      </p>
    </div>
  );
}
