import { useQuery } from '@tanstack/react-query';
import { Baby, Download, Heart, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import {
  REPORT_QUERY_KEYS,
  reportsApi,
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

export function DemographicReport({ clanHead, managedBranchIds }: DemographicReportProps) {
  const t = useT();
  const toast = useToast();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [scope, setScope] = useState<DemographicScope>(clanHead ? 'CLAN' : 'BRANCH');
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState<DemographicStatusFilter>('ALL');
  const [exporting, setExporting] = useState(false);

  const branchesQuery = useQuery({
    queryKey: ['genealogy', 'branches', 'demographics-filter'],
    queryFn: () => genealogyApi.listBranches(100),
  });

  const availableBranches = useMemo(() => {
    const items = branchesQuery.data?.items ?? [];
    if (clanHead) return items;
    return items.filter((b) => managedBranchIds.includes(b.id));
  }, [branchesQuery.data?.items, clanHead, managedBranchIds]);

  const effectiveBranchId =
    scope === 'BRANCH' ? branchId || availableBranches[0]?.id || '' : '';

  const effectiveQuery: DemographicReportQuery = useMemo(
    () => ({
      year,
      scope,
      status,
      ...(scope === 'BRANCH' && effectiveBranchId ? { branchId: effectiveBranchId } : {}),
    }),
    [year, scope, status, effectiveBranchId],
  );

  const reportQuery = useQuery({
    queryKey: REPORT_QUERY_KEYS.demographics(effectiveQuery),
    queryFn: ({ signal }) => reportsApi.getDemographicReport(effectiveQuery, signal),
    enabled: scope === 'CLAN' || Boolean(effectiveBranchId) || !branchesQuery.isLoading,
  });

  const report = reportQuery.data;
  const yearOptions = [currentYear, currentYear - 1, currentYear - 2];

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const { fileName } = await reportsApi.exportDemographicCsv(effectiveQuery);
      toast.show('success', t('Đã tải tệp {name}', { name: fileName }));
    } catch (err) {
      toast.show('error', translateServerMessage(t, formatFundError(err)));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="rpt-section stack-md">
      <div className="rpt-card rpt-engagement-filters">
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
              if (next !== 'BRANCH') setBranchId('');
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
              value={effectiveBranchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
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
            {t('Trạng thái sống')}
          </label>
          <select
            id="demo-status"
            className="select-input"
            value={status}
            onChange={(e) => setStatus(e.target.value as DemographicStatusFilter)}
          >
            <option value="ALL">{t('Tất cả (sống và đã mất)')}</option>
            <option value="ALIVE">{t('Còn sống')}</option>
            <option value="DECEASED">{t('Đã mất')}</option>
          </select>
        </div>

        <div className="rpt-filter-group">
          <Button
            type="button"
            variant="primary"
            disabled={exporting || reportQuery.isLoading}
            isLoading={exporting}
            onClick={() => void handleExport()}
          >
            {!exporting && <Download size={16} aria-hidden="true" />}
            <span>{t('Xuất CSV')}</span>
          </Button>
        </div>
      </div>

      {reportQuery.isLoading ? (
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
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <span>{t('Còn sống')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.summary.aliveCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <span>{t('Đã mất')}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.summary.deceasedCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Baby size={16} aria-hidden="true" />
                  <span>{t('Mới sinh ({year})', { year: report.year })}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.changes.birthCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
            <div className="rpt-kpi-card">
              <div className="rpt-kpi-left">
                <div className="rpt-kpi-label">
                  <Heart size={16} aria-hidden="true" />
                  <span>{t('Mới kết hôn ({year})', { year: report.year })}</span>
                </div>
                <div className="rpt-kpi-value">
                  {report.changes.marriageCount.toLocaleString('vi-VN')}
                </div>
              </div>
            </div>
          </div>

          <section className="rpt-card stack-sm">
            <h2 className="section-title">{t('Phân bố theo giới tính')}</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('Giới tính')}</th>
                    <th>{t('Tổng')}</th>
                    <th>{t('Còn sống')}</th>
                    <th>{t('Đã mất')}</th>
                    <th>{t('Tỷ lệ')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byGender.map((row) => (
                    <tr key={row.gender}>
                      <td>{t(row.label)}</td>
                      <td>{row.count.toLocaleString('vi-VN')}</td>
                      <td>{row.aliveCount.toLocaleString('vi-VN')}</td>
                      <td>{row.deceasedCount.toLocaleString('vi-VN')}</td>
                      <td>{row.percentage}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rpt-card stack-sm">
            <h2 className="section-title">{t('Phân bố theo đời')}</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('Đời')}</th>
                    <th>{t('Tổng')}</th>
                    <th>{t('Nam')}</th>
                    <th>{t('Nữ')}</th>
                    <th>{t('Khác')}</th>
                    <th>{t('Còn sống')}</th>
                    <th>{t('Đã mất')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byGeneration.map((row) => (
                    <tr key={row.generation ?? 'unknown'}>
                      <td>{t(row.label)}</td>
                      <td>{row.count.toLocaleString('vi-VN')}</td>
                      <td>{row.maleCount.toLocaleString('vi-VN')}</td>
                      <td>{row.femaleCount.toLocaleString('vi-VN')}</td>
                      <td>{row.otherCount.toLocaleString('vi-VN')}</td>
                      <td>{row.aliveCount.toLocaleString('vi-VN')}</td>
                      <td>{row.deceasedCount.toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rpt-card stack-sm">
            <h2 className="section-title">{t('Phân bố theo chi phái')}</h2>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('Chi')}</th>
                    <th>{t('Tổng')}</th>
                    <th>{t('Còn sống')}</th>
                    <th>{t('Đã mất')}</th>
                    <th>{t('Có tài khoản')}</th>
                    <th>{t('Chưa có tài khoản')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byBranch.map((row) => (
                    <tr key={row.branchId ?? 'unassigned'}>
                      <td>{row.branchName}</td>
                      <td>{row.count.toLocaleString('vi-VN')}</td>
                      <td>{row.aliveCount.toLocaleString('vi-VN')}</td>
                      <td>{row.deceasedCount.toLocaleString('vi-VN')}</td>
                      <td>{row.linkedAccountCount.toLocaleString('vi-VN')}</td>
                      <td>{row.unlinkedProfileCount.toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rpt-card stack-sm">
            <h2 className="section-title">
              {t('Danh sách mới sinh năm {year}', { year: report.year })}
            </h2>
            {report.changes.births.length === 0 ? (
              <p className="muted-text">
                {t('Không có hồ sơ mới sinh nào ghi nhận trong năm {year}.', {
                  year: report.year,
                })}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('Họ tên')}</th>
                      <th>{t('Ngày sinh')}</th>
                      <th>{t('Đời')}</th>
                      <th>{t('Chi')}</th>
                      <th>{t('Tài khoản')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.changes.births.map((item) => (
                      <tr key={item.profileId}>
                        <td>{item.fullName}</td>
                        <td>{item.birthDate}</td>
                        <td>
                          {item.generation != null
                            ? t('Đời {gen}', { gen: item.generation })
                            : t('Chưa rõ')}
                        </td>
                        <td>{item.branchName ?? t('Chưa phân chi')}</td>
                        <td>{item.hasAccount ? t('Đã liên kết') : t('Chưa có')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {report.changes.birthsTruncated && (
              <p className="muted-text">
                {t('Danh sách đã được giới hạn hiển thị; hãy xuất CSV để xem đầy đủ.')}
              </p>
            )}
            {report.changes.hiddenBirthCount > 0 && (
              <p className="muted-text">
                {t('Có {count} hồ sơ bị ẩn ngày sinh theo cài đặt riêng tư.', {
                  count: report.changes.hiddenBirthCount,
                })}
              </p>
            )}
          </section>

          <section className="rpt-card stack-sm">
            <h2 className="section-title">
              {t('Danh sách mới kết hôn năm {year}', { year: report.year })}
            </h2>
            {report.changes.marriages.length === 0 ? (
              <p className="muted-text">
                {t('Không có quan hệ kết hôn mới nào ghi nhận trong năm {year}.', {
                  year: report.year,
                })}
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('Ngày kết hôn')}</th>
                      <th>{t('Vợ / Chồng A')}</th>
                      <th>{t('Vợ / Chồng B')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.changes.marriages.map((item) => (
                      <tr key={item.relationshipId}>
                        <td>{item.marriageDate}</td>
                        <td>{item.spouseA.fullName}</td>
                        <td>{item.spouseB.fullName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {report.changes.marriagesTruncated && (
              <p className="muted-text">
                {t('Danh sách đã được giới hạn hiển thị; hãy xuất CSV để xem đầy đủ.')}
              </p>
            )}
          </section>

          <div className="rpt-card stack-sm">
            <p className="muted-text">
              {t(
                'Số liệu chỉ tính hồ sơ thành viên chính thức (kể cả chưa có tài khoản) và tính biến động theo ngày sinh, ngày kết hôn thực tế.',
              )}
            </p>
            <p className="muted-text">
              {report.summary.removedCount > 0
                ? t(
                    'Đã tách riêng {removed} hồ sơ đã gỡ. Chưa đủ ngày: {mb} ngày sinh · {mm} ngày kết hôn · {md} ngày mất.',
                    {
                      removed: report.summary.removedCount,
                      mb: report.changes.missingBirthDateCount,
                      mm: report.changes.missingMarriageDateCount,
                      md: report.changes.missingDeathDateCount,
                    },
                  )
                : t(
                    'Chưa đủ ngày: {mb} ngày sinh · {mm} ngày kết hôn · {md} ngày mất.',
                    {
                      mb: report.changes.missingBirthDateCount,
                      mm: report.changes.missingMarriageDateCount,
                      md: report.changes.missingDeathDateCount,
                    },
                  )}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
