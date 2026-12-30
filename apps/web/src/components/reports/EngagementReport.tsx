import { useQuery } from '@tanstack/react-query';
import { BarChart3, Heart, MessageCircle, FileText, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  REPORT_QUERY_KEYS,
  reportsApi,
  type EngagementScope,
} from '../../lib/reports-api';
import { formatFundError } from '../funds/fund-format';
import { Button } from '../ui';
import './reports.css';

export interface EngagementReportProps {
  clanHead: boolean;
  managedBranchIds: string[];
}

export function EngagementReport({ clanHead, managedBranchIds }: EngagementReportProps) {
  const t = useT();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [scope, setScope] = useState<EngagementScope>('ALL');
  const [branchId, setBranchId] = useState('');

  const branchesQuery = useQuery({
    queryKey: ['genealogy', 'branches', 'engagement-filter'],
    queryFn: () => genealogyApi.listBranches(100),
  });

  const availableBranches = useMemo(() => {
    const items = branchesQuery.data?.items ?? [];
    if (clanHead) return items;
    return items.filter((b) => managedBranchIds.includes(b.id));
  }, [branchesQuery.data?.items, clanHead, managedBranchIds]);

  const effectiveQuery = useMemo(
    () => ({
      year,
      scope,
      ...(scope === 'TRONG_CHI' && branchId ? { branchId } : {}),
    }),
    [year, scope, branchId],
  );

  const reportQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.engagement(effectiveQuery),
    queryFn: ({ signal }) => reportsApi.getEngagementReport(effectiveQuery, signal),
  });

  const report = reportQuery.data;
  const maxBarValue = useMemo(() => {
    if (!report) return 1;
    const peak = report.months.reduce(
      (max, pt) => Math.max(max, pt.postCount + pt.totalInteractions),
      0,
    );
    return Math.max(1, peak);
  }, [report]);

  const yearOptions = [currentYear, currentYear - 1, currentYear - 2];

  return (
    <div className="rpt-section stack-md">
      <div className="rpt-card rpt-engagement-filters">
        <div className="rpt-filter-group">
          <label className="form-label" htmlFor="eng-year">
            {t('Năm thống kê')}
          </label>
          <select
            id="eng-year"
            className="select-input"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </div>

        <div className="rpt-filter-group">
          <label className="form-label" htmlFor="eng-scope">
            {t('Phạm vi')}
          </label>
          <select
            id="eng-scope"
            className="select-input"
            value={scope}
            onChange={(e) => {
              const next = e.target.value as EngagementScope;
              setScope(next);
              if (next !== 'TRONG_CHI') setBranchId('');
            }}
          >
            <option value="ALL">{t('Tất cả trong quyền')}</option>
            {clanHead && <option value="TOAN_HO">{t('Toàn họ')}</option>}
            <option value="TRONG_CHI">{t('Theo chi')}</option>
          </select>
        </div>

        {scope === 'TRONG_CHI' && (
          <div className="rpt-filter-group">
            <label className="form-label" htmlFor="eng-branch">
              {t('Chi phái')}
            </label>
            <select
              id="eng-branch"
              className="select-input"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">{t('Tất cả chi được quản lý')}</option>
              {availableBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {reportQuery.isLoading ? (
        <div className="rpt-card" role="status">
          {t('Đang tải thống kê tương tác…')}
        </div>
      ) : reportQuery.isError ? (
        <div className="rpt-card stack-sm" role="alert">
          <p>{translateServerMessage(t, formatFundError(reportQuery.error))}</p>
          <div>
            <Button type="button" variant="secondary" onClick={() => void reportQuery.refetch()}>
              {t('Thử lại')}
            </Button>
          </div>
        </div>
      ) : report ? (
        <>
          <div className="rpt-kpi-grid">
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <FileText size={16} aria-hidden="true" />
                  <span>{t('Bài viết')}</span>
                </div>
                <div className="rpt-kpi-value">{report.totals.postCount.toLocaleString('vi-VN')}</div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <MessageCircle size={16} aria-hidden="true" />
                  <span>{t('Bình luận')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.totals.commentCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Heart size={16} aria-hidden="true" />
                  <span>{t('Cảm xúc')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.totals.reactionCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Sparkles size={16} aria-hidden="true" />
                  <span>{t('Tổng tương tác')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.totals.totalInteractions.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
          </div>

          <section className="rpt-card stack-sm" aria-label={t('Biểu đồ tương tác theo tháng')}>
            <div className="rpt-card-head">
              <h2 className="rpt-card-title">
                <BarChart3 size={18} aria-hidden="true" />{' '}
                {t('Hoạt động theo tháng ({from} – {to})', {
                  from: report.fromMonth,
                  to: report.toMonth,
                })}
              </h2>
            </div>

            <div className="rpt-eng-bars-scroll">
              <div className="rpt-eng-bars" role="list">
                {report.months.map((pt) => {
                  const totalActivity = pt.postCount + pt.totalInteractions;
                  const heightPct =
                    totalActivity > 0 ? Math.max(6, Math.round((totalActivity / maxBarValue) * 100)) : 0;
                  const barLabel = t(
                    '{month}: {posts} bài viết, {comments} bình luận, {reactions} cảm xúc',
                    {
                      month: pt.label,
                      posts: pt.postCount,
                      comments: pt.commentCount,
                      reactions: pt.reactionCount,
                    },
                  );
                  return (
                    <div
                      key={pt.month}
                      className="rpt-eng-bar-col"
                      role="listitem"
                      aria-label={barLabel}
                      title={barLabel}
                    >
                      <span className="rpt-eng-bar-count" aria-hidden="true">
                        {totalActivity}
                      </span>
                      <div className="rpt-eng-bar-track" aria-hidden="true">
                        <div className="rpt-eng-bar-fill" style={{ height: `${heightPct}%` }} />
                      </div>
                      <span className="rpt-eng-bar-label" aria-hidden="true">
                        {pt.label.slice(0, 2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="rpt-card stack-sm" aria-label={t('Phân bổ theo chuyên mục')}>
            <h2 className="rpt-card-title">{t('Phân bổ theo chuyên mục')}</h2>
            {report.byCategory.length === 0 ? (
              <p className="text-muted">{t('Chưa có bài viết nào trong kỳ đã chọn.')}</p>
            ) : (
              <div className="rpt-table-wrap">
                <table className="rpt-tbl">
                  <thead>
                    <tr>
                      <th>{t('Chuyên mục')}</th>
                      <th className="rpt-num">{t('Bài viết')}</th>
                      <th className="rpt-num">{t('Bình luận')}</th>
                      <th className="rpt-num">{t('Cảm xúc')}</th>
                      <th className="rpt-num">{t('Tổng tương tác')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byCategory.map((row) => (
                      <tr key={row.category}>
                        <td>{row.categoryLabel}</td>
                        <td className="rpt-num">{row.postCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{row.commentCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{row.reactionCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{row.totalInteractions.toLocaleString('vi-VN')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="rpt-card rpt-eng-note" role="note">
            <p>
              {t(
                'Số liệu phản ánh bài viết, bình luận và cảm xúc đang hiển thị trong kỳ; mang tính tham khảo, không chấm điểm gắn kết.',
              )}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
