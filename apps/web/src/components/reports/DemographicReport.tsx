import { useQuery } from '@tanstack/react-query';
import {
  Baby,
  BarChart3,
  Download,
  HeartHandshake,
  Link2,
  Network,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  REPORT_QUERY_KEYS,
  reportsApi,
  type DemographicGenderBucket,
  type DemographicReportQuery,
  type DemographicScope,
  type DemographicStatusFilter,
} from '../../lib/reports-api';
import { formatFundError } from '../funds/fund-format';
import { Button, useToast } from '../ui';
import './reports.css';

export interface DemographicReportProps {
  clanHead: boolean;
  managedBranchIds: string[];
}

const GENDER_CLASS: Record<DemographicGenderBucket, string> = {
  MALE: 'is-male',
  FEMALE: 'is-female',
  OTHER: 'is-other',
  UNKNOWN: 'is-unknown',
};

export function DemographicReport({ clanHead, managedBranchIds }: DemographicReportProps) {
  const t = useT();
  const toast = useToast();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [scope, setScope] = useState<DemographicScope>(clanHead ? 'CLAN' : 'BRANCH');
  const [branchId, setBranchId] = useState(
    !clanHead && managedBranchIds.length === 1 ? managedBranchIds[0]! : '',
  );
  const [status, setStatus] = useState<DemographicStatusFilter>('ALL');
  const [exporting, setExporting] = useState(false);

  const branchesQuery = useQuery({
    queryKey: ['genealogy', 'branches', 'demographic-filter'],
    queryFn: () => genealogyApi.listBranches(100),
  });

  const availableBranches = useMemo(() => {
    const items = branchesQuery.data?.items ?? [];
    if (clanHead) return items;
    return items.filter((b) => managedBranchIds.includes(b.id));
  }, [branchesQuery.data?.items, clanHead, managedBranchIds]);

  const needsBranchSelection = clanHead && scope === 'BRANCH' && !branchId;

  const effectiveQuery = useMemo<DemographicReportQuery>(
    () => ({
      year,
      scope,
      status,
      ...(scope === 'BRANCH' && branchId ? { branchId } : {}),
    }),
    [year, scope, status, branchId],
  );

  const reportQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.demographics(effectiveQuery),
    queryFn: ({ signal }) => reportsApi.getDemographicReport(effectiveQuery, signal),
    enabled: !needsBranchSelection,
  });

  const report = reportQuery.data;

  const maxGenerationCount = useMemo(() => {
    if (!report) return 1;
    return Math.max(1, ...report.byGeneration.map((g) => g.count));
  }, [report]);

  const maxMonthChange = useMemo(() => {
    if (!report) return 1;
    return Math.max(
      1,
      ...report.changes.byMonth.map((m) => m.birthCount + m.marriageCount),
    );
  }, [report]);

  const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - i);

  async function handleExportCsv() {
    setExporting(true);
    try {
      const { fileName } = await reportsApi.exportDemographicCsv(effectiveQuery);
      toast.show('success', t('Đã tải xuống {file}', { file: fileName }));
    } catch (err) {
      toast.show('error', translateServerMessage(t, formatFundError(err)));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="rpt-section stack-md">
      <div className="rpt-card rpt-engagement-filters rpt-demo-filters">
        <div className="rpt-filter-group">
          <label className="form-label" htmlFor="demo-year">
            {t('Năm biến động')}
          </label>
          <select
            id="demo-year"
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
          <label className="form-label" htmlFor="demo-scope">
            {t('Phạm vi')}
          </label>
          <select
            id="demo-scope"
            className="select-input"
            value={scope}
            onChange={(e) => {
              const next = e.target.value as DemographicScope;
              setScope(next);
              if (next === 'CLAN') {
                setBranchId('');
              } else if (clanHead && !branchId) {
                setBranchId(availableBranches[0]?.id ?? '');
              }
            }}
          >
            {clanHead && <option value="CLAN">{t('Toàn họ')}</option>}
            <option value="BRANCH">{t('Theo chi')}</option>
          </select>
        </div>

        {scope === 'BRANCH' && (
          <div className="rpt-filter-group">
            <label className="form-label" htmlFor="demo-branch">
              {t('Chi phái')}
            </label>
            <select
              id="demo-branch"
              className="select-input"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">
                {clanHead ? t('Chọn chi phái') : t('Chi đang quản lý')}
              </option>
              {availableBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="rpt-filter-group">
          <label className="form-label" htmlFor="demo-status">
            {t('Trạng thái')}
          </label>
          <select
            id="demo-status"
            className="select-input"
            value={status}
            onChange={(e) => setStatus(e.target.value as DemographicStatusFilter)}
          >
            <option value="ALL">{t('Tất cả hồ sơ chính thức')}</option>
            <option value="ALIVE">{t('Còn sống')}</option>
            <option value="DECEASED">{t('Đã mất')}</option>
          </select>
        </div>

        <div className="rpt-demo-export-wrap">
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={exporting || needsBranchSelection || reportQuery.isLoading || reportQuery.isError}
            isLoading={exporting}
            onClick={() => void handleExportCsv()}
          >
            {!exporting && <Download size={16} aria-hidden="true" />}
            <span>{t('Xuất CSV')}</span>
          </Button>
        </div>
      </div>

      {needsBranchSelection ? (
        <div className="rpt-card" role="status">
          {t('Vui lòng chọn chi phái để xem báo cáo nhân khẩu.')}
        </div>
      ) : reportQuery.isLoading ? (
        <div className="rpt-card" role="status">
          {t('Đang tải báo cáo nhân khẩu…')}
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
                  <Users size={16} aria-hidden="true" />
                  <span>{t('Hồ sơ chính thức')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.summary.totalProfiles.toLocaleString('vi-VN')}
                </div>
                <div className="rpt-demo-kpi-sub">
                  {t('Còn sống')}: {report.summary.aliveCount.toLocaleString('vi-VN')} ·{' '}
                  {t('Đã mất')}: {report.summary.deceasedCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>

            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Link2 size={16} aria-hidden="true" />
                  <span>{t('Liên kết tài khoản')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.summary.linkedAccountCount.toLocaleString('vi-VN')}
                </div>
                <div className="rpt-demo-kpi-sub">
                  {t('Chưa có TK')}: {report.summary.unlinkedProfileCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>

            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Network size={16} aria-hidden="true" />
                  <span>{t('Đời cao nhất')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.summary.maxGeneration > 0
                    ? t('Đời {generation}', { generation: report.summary.maxGeneration })
                    : '—'}
                </div>
                <div className="rpt-demo-kpi-sub">
                  {report.summary.branchCount.toLocaleString('vi-VN')} {t('chi phái')}
                </div>
              </div>
            </div>

            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Baby size={16} aria-hidden="true" />
                  <span>{t('Biến động năm {year}', { year: report.year })}</span>
                </div>
                <div className="rpt-kpi-value">
                  +{report.changes.birthCount.toLocaleString('vi-VN')} / +
                  {report.changes.marriageCount.toLocaleString('vi-VN')}
                </div>
                <div className="rpt-demo-kpi-sub">
                  {t('Sinh / Kết hôn · Qua đời: {count}', { count: report.changes.deathCount })}
                </div>
              </div>
            </div>
          </div>

          <section className="rpt-card stack-sm" aria-label={t('Phân bổ theo giới tính')}>
            <h2 className="rpt-card-title">{t('Phân bổ theo giới tính')}</h2>
            {report.summary.totalProfiles === 0 ? (
              <p className="text-muted">{t('Chưa có hồ sơ phù hợp với bộ lọc.')}</p>
            ) : (
              <>
                <div
                  className="rpt-demo-stacked"
                  role="img"
                  aria-label={report.byGender
                    .filter((g) => g.count > 0)
                    .map((g) => `${g.label}: ${g.count} (${g.percentage}%)`)
                    .join(', ')}
                >
                  {report.byGender
                    .filter((g) => g.count > 0)
                    .map((g) => (
                      <div
                        key={g.gender}
                        className={`rpt-demo-seg ${GENDER_CLASS[g.gender]}`}
                        style={{ width: `${Math.max(2, g.percentage)}%` }}
                        title={`${g.label}: ${g.count} (${g.percentage}%)`}
                      />
                    ))}
                </div>
                <div className="rpt-demo-legend">
                  {report.byGender.map((g) => (
                    <div key={g.gender} className="rpt-demo-legend-item">
                      <span
                        className={`rpt-demo-dot ${GENDER_CLASS[g.gender]}`}
                        aria-hidden="true"
                      />
                      <span className="rpt-demo-legend-label">{g.label}</span>
                      <span className="rpt-demo-legend-val">
                        {g.count.toLocaleString('vi-VN')} ({g.percentage}%)
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="rpt-card stack-sm" aria-label={t('Phân bổ theo thế hệ')}>
            <h2 className="rpt-card-title">{t('Phân bổ theo thế hệ')}</h2>
            {report.byGeneration.length === 0 ? (
              <p className="text-muted">{t('Chưa có dữ liệu thế hệ.')}</p>
            ) : (
              <>
                <div className="rpt-demo-hbar-list" role="list">
                  {report.byGeneration.map((gen) => {
                    const widthPct =
                      gen.count > 0
                        ? Math.max(4, Math.round((gen.count / maxGenerationCount) * 100))
                        : 0;
                    return (
                      <div
                        key={gen.generation ?? 'unknown'}
                        className="rpt-demo-hbar-row"
                        role="listitem"
                      >
                        <span className="rpt-demo-hbar-label">{gen.label}</span>
                        <div className="rpt-demo-hbar-track" aria-hidden="true">
                          <div
                            className="rpt-demo-hbar-fill"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                        <span className="rpt-demo-hbar-count">
                          {gen.count.toLocaleString('vi-VN')}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="rpt-table-wrap">
                  <table className="rpt-tbl">
                    <thead>
                      <tr>
                        <th>{t('Thế hệ')}</th>
                        <th className="rpt-num">{t('Tổng')}</th>
                        <th className="rpt-num">{t('Nam')}</th>
                        <th className="rpt-num">{t('Nữ')}</th>
                        <th className="rpt-num">{t('Còn sống')}</th>
                        <th className="rpt-num">{t('Đã mất')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byGeneration.map((gen) => (
                        <tr key={gen.generation ?? 'unknown'}>
                          <td>{gen.label}</td>
                          <td className="rpt-num">{gen.count.toLocaleString('vi-VN')}</td>
                          <td className="rpt-num">{gen.maleCount.toLocaleString('vi-VN')}</td>
                          <td className="rpt-num">{gen.femaleCount.toLocaleString('vi-VN')}</td>
                          <td className="rpt-num">{gen.aliveCount.toLocaleString('vi-VN')}</td>
                          <td className="rpt-num">{gen.deceasedCount.toLocaleString('vi-VN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {report.byBranch.length > 0 && (
            <section className="rpt-card stack-sm" aria-label={t('Phân bổ theo chi phái')}>
              <h2 className="rpt-card-title">{t('Phân bổ theo chi phái')}</h2>
              <div className="rpt-table-wrap">
                <table className="rpt-tbl">
                  <thead>
                    <tr>
                      <th>{t('Chi phái')}</th>
                      <th className="rpt-num">{t('Tổng')}</th>
                      <th className="rpt-num">{t('Còn sống')}</th>
                      <th className="rpt-num">{t('Đã mất')}</th>
                      <th className="rpt-num">{t('Có TK')}</th>
                      <th className="rpt-num">{t('Chưa TK')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byBranch.map((br) => (
                      <tr key={br.branchId ?? 'unassigned'}>
                        <td>{br.branchName}</td>
                        <td className="rpt-num">{br.count.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{br.aliveCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{br.deceasedCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">{br.linkedAccountCount.toLocaleString('vi-VN')}</td>
                        <td className="rpt-num">
                          {br.unlinkedProfileCount.toLocaleString('vi-VN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section
            className="rpt-card stack-sm"
            aria-label={t('Biến động theo tháng năm {year}', { year: report.year })}
          >
            <h2 className="rpt-card-title">
              <BarChart3 size={18} aria-hidden="true" />{' '}
              {t('Biến động theo tháng năm {year}', { year: report.year })}
            </h2>
            <div className="rpt-eng-bars-scroll">
              <div className="rpt-eng-bars" role="list">
                {report.changes.byMonth.map((m) => {
                  const total = m.birthCount + m.marriageCount;
                  const heightPct =
                    total > 0 ? Math.max(6, Math.round((total / maxMonthChange) * 100)) : 0;
                  const label = t('{month}: {births} mới sinh, {marriages} kết hôn', {
                    month: m.label,
                    births: m.birthCount,
                    marriages: m.marriageCount,
                  });
                  return (
                    <div
                      key={m.month}
                      className="rpt-eng-bar-col"
                      role="listitem"
                      aria-label={label}
                      title={label}
                    >
                      <span className="rpt-eng-bar-count" aria-hidden="true">
                        {total}
                      </span>
                      <div className="rpt-eng-bar-track" aria-hidden="true">
                        <div className="rpt-eng-bar-fill" style={{ height: `${heightPct}%` }} />
                      </div>
                      <span className="rpt-eng-bar-label" aria-hidden="true">
                        {m.label.slice(0, 2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="rpt-demo-changes-grid">
            <section className="rpt-card stack-sm" aria-label={t('Mới sinh trong năm')}>
              <h2 className="rpt-card-title">
                <Baby size={18} aria-hidden="true" /> {t('Mới sinh trong năm')} (
                {report.changes.birthCount})
              </h2>
              {report.changes.births.length === 0 ? (
                <p className="text-muted">{t('Chưa có dữ liệu mới sinh trong năm.')}</p>
              ) : (
                <ul className="rpt-demo-list">
                  {report.changes.births.map((item) => (
                    <li key={item.profileId} className="rpt-demo-list-item">
                      <div>
                        <Link
                          to={`/profile/${encodeURIComponent(item.profileId)}`}
                          className="rpt-demo-link"
                        >
                          {item.fullName}
                        </Link>
                        <div className="rpt-demo-kpi-sub">
                          {[
                            item.generation != null
                              ? t('Đời {generation}', { generation: item.generation })
                              : null,
                            item.branchName,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <span className="rpt-date">{formatDateDMY(item.birthDate)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {report.changes.hiddenBirthCount > 0 && (
                <p className="rpt-demo-kpi-sub">
                  {t('Có {count} ngày sinh bị ẩn theo quyền riêng tư.', {
                    count: report.changes.hiddenBirthCount,
                  })}
                </p>
              )}
              {report.changes.birthsTruncated && (
                <p className="rpt-demo-kpi-sub">
                  {t('Đang hiển thị {shown}/{total} bản ghi mới sinh gần nhất.', {
                    shown: report.changes.births.length,
                    total: report.changes.birthCount,
                  })}
                </p>
              )}
            </section>

            <section className="rpt-card stack-sm" aria-label={t('Mới kết hôn trong năm')}>
              <h2 className="rpt-card-title">
                <HeartHandshake size={18} aria-hidden="true" /> {t('Mới kết hôn trong năm')} (
                {report.changes.marriageCount})
              </h2>
              {report.changes.marriages.length === 0 ? (
                <p className="text-muted">{t('Chưa có dữ liệu kết hôn trong năm.')}</p>
              ) : (
                <ul className="rpt-demo-list">
                  {report.changes.marriages.map((item) => (
                    <li key={item.relationshipId} className="rpt-demo-list-item">
                      <div>
                        <div className="rpt-demo-pair">
                          {item.spouseA.profileId && !item.spouseA.isAnonymous ? (
                            <Link
                              to={`/profile/${encodeURIComponent(item.spouseA.profileId)}`}
                              className="rpt-demo-link"
                            >
                              {item.spouseA.fullName}
                            </Link>
                          ) : (
                            <span>{item.spouseA.fullName}</span>
                          )}
                          <span> &amp; </span>
                          {item.spouseB.profileId && !item.spouseB.isAnonymous ? (
                            <Link
                              to={`/profile/${encodeURIComponent(item.spouseB.profileId)}`}
                              className="rpt-demo-link"
                            >
                              {item.spouseB.fullName}
                            </Link>
                          ) : (
                            <span>{item.spouseB.fullName}</span>
                          )}
                        </div>
                        <div className="rpt-demo-kpi-sub">
                          {[item.spouseA.branchName, item.spouseB.branchName]
                            .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
                            .join(' · ')}
                        </div>
                      </div>
                      <span className="rpt-date">{formatDateDMY(item.marriageDate)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {report.changes.marriagesTruncated && (
                <p className="rpt-demo-kpi-sub">
                  {t('Đang hiển thị {shown}/{total} bản ghi kết hôn gần nhất.', {
                    shown: report.changes.marriages.length,
                    total: report.changes.marriageCount,
                  })}
                </p>
              )}
            </section>
          </div>

          <div className="rpt-card rpt-eng-note" role="note">
            <p>{report.countingRule}</p>
            <p>
              {t(
                'Hồ sơ khuyết danh (đã gỡ theo BR-13) tách riêng: {removed}. Thiếu ngày sinh: {missingBirth} · Thiếu ngày kết hôn: {missingMarriage}.',
                {
                  removed: report.summary.removedCount,
                  missingBirth: report.changes.missingBirthDateCount,
                  missingMarriage: report.changes.missingMarriageDateCount,
                },
              )}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
