import { formatVnd } from '../../lib/funds-api';
import type { FundFinancialReportItem } from '../../lib/reports-api';

interface FinancialBarChartProps {
  funds: FundFinancialReportItem[];
}

const CHART_BAR_MAX_WIDTH = 100;

export function FinancialBarChart({ funds }: FinancialBarChartProps) {
  if (funds.length === 0) {
    return null;
  }

  const maxValue = funds.reduce((max, fund) => {
    const candidate = Math.max(
      Math.abs(fund.totalIncome),
      Math.abs(fund.totalExpense),
      Math.abs(fund.closingBalance),
    );
    return candidate > max ? candidate : max;
  }, 1);

  const summaryLabel = funds
    .map(
      (fund) =>
        `${fund.name}: tổng thu ${formatVnd(fund.totalIncome)}, tổng chi ${formatVnd(fund.totalExpense)}, số dư cuối kỳ ${formatVnd(fund.closingBalance)}`,
    )
    .join('. ');

  return (
    <section
      className="rp-card rp-chart-card"
      aria-labelledby="rp-financial-chart-title"
    >
      <div className="rp-chart-header">
        <div>
          <h2 id="rp-financial-chart-title" className="rp-card-title">
            So sánh thu, chi và số dư từng quỹ
          </h2>
          <p className="rp-card-subtitle">
            Mỗi quỹ hiển thị độc lập trong kỳ đã chọn, không cộng gộp giữa các quỹ.
          </p>
        </div>
        <div className="rp-legend" aria-hidden="true">
          <span className="rp-legend-item">
            <span className="rp-legend-swatch rp-swatch-income" />
            Tổng thu
          </span>
          <span className="rp-legend-item">
            <span className="rp-legend-swatch rp-swatch-expense" />
            Tổng chi
          </span>
          <span className="rp-legend-item">
            <span className="rp-legend-swatch rp-swatch-balance" />
            Số dư cuối kỳ
          </span>
        </div>
      </div>

      <div className="rp-chart-groups" role="img" aria-label={summaryLabel}>
        {funds.map((fund) => {
          const rows: Array<{
            key: string;
            label: string;
            value: number;
            fillClass: string;
          }> = [
            {
              key: 'income',
              label: 'Tổng thu',
              value: fund.totalIncome,
              fillClass: 'rp-bar-income',
            },
            {
              key: 'expense',
              label: 'Tổng chi',
              value: fund.totalExpense,
              fillClass: 'rp-bar-expense',
            },
            {
              key: 'balance',
              label: 'Cuối kỳ',
              value: fund.closingBalance,
              fillClass: fund.closingBalance < 0 ? 'rp-bar-negative' : 'rp-bar-balance',
            },
          ];

          return (
            <div key={fund.fundId} className="rp-chart-group">
              <div className="rp-chart-group-head">
                <span className="rp-chart-fund-name">{fund.name}</span>
                <span className="rp-scope-pill">
                  {fund.scope === 'CLAN' ? 'Toàn họ' : (fund.branchName ?? 'Chi phái')}
                </span>
              </div>
              <div className="rp-chart-bars">
                {rows.map((row) => {
                  const rawWidth = (Math.abs(row.value) / maxValue) * CHART_BAR_MAX_WIDTH;
                  const barWidth = row.value === 0 ? 0 : Math.max(rawWidth, 1.5);
                  return (
                    <div key={row.key} className="rp-chart-row">
                      <span className="rp-chart-row-label">{row.label}</span>
                      <div className="rp-chart-track">
                        <svg
                          className="rp-chart-svg"
                          viewBox="0 0 100 10"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <rect x="0" y="0" width="100" height="10" rx="5" className="rp-bar-bg" />
                          {barWidth > 0 ? (
                            <rect
                              x="0"
                              y="0"
                              width={Number(barWidth.toFixed(2))}
                              height="10"
                              rx="5"
                              className={row.fillClass}
                            />
                          ) : null}
                        </svg>
                      </div>
                      <span
                        className={`rp-chart-row-value rp-money${row.value < 0 ? ' rp-text-danger' : ''}`}
                      >
                        {formatVnd(row.value)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
