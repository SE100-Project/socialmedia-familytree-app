import { CloudOff, Copy, MoreHorizontal, Receipt, RefreshCw, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatIsoDateVi } from '../../lib/funds-api';
import { useLanguage, useT, type Language } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import type {
  ContributionReportItem,
  ContributionReportResponse,
} from '../../lib/reports-api';
import { formatFundError, formatMoney } from '../funds/fund-format';
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuItem,
  useDropdownMenu,
} from '../ui';
import '../funds/funds.css';
import './reports.css';

const CONTRIBUTORS_PAGE_SIZE = 10;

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

function ItemMenuAction({
  icon,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export interface SelectedContributor {
  id: string;
  name: string;
}

export interface ContributionReportProps {
  summary: ContributionReportResponse | undefined;
  isLoadingSummary: boolean;
  isErrorSummary: boolean;
  summaryError: unknown;
  onRetrySummary: () => void;
  items: ContributionReportItem[];
  isLoadingItems: boolean;
  isErrorItems: boolean;
  itemsError: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onFetchNextPage: () => void;
  onRetryItems: () => void;
  selectedContributor: SelectedContributor | null;
  onSelectContributor: (contributor: SelectedContributor | null) => void;
  onCopyId: (value: string, label: string) => void;
}

export function ContributionReport({
  summary,
  isLoadingSummary,
  isErrorSummary,
  summaryError,
  onRetrySummary,
  items,
  isLoadingItems,
  isErrorItems,
  itemsError,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  onRetryItems,
  selectedContributor,
  onSelectContributor,
  onCopyId,
}: ContributionReportProps) {
  const t = useT();
  const language = useLanguage();
  const navigate = useNavigate();

  const [page, setPage] = useState(1);

  const contributors = summary?.contributors ?? [];
  const totalPages = Math.max(1, Math.ceil(contributors.length / CONTRIBUTORS_PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [summary]);

  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * CONTRIBUTORS_PAGE_SIZE;
  const pagedContributors = contributors.slice(startIdx, startIdx + CONTRIBUTORS_PAGE_SIZE);

  if (isLoadingSummary) {
    return (
      <div className="rpt-stack" aria-busy="true">
        <span className="visually-hidden">{t('Đang tải báo cáo đóng góp')}</span>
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
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="fd-skel-row">
              <span className="fd-skel-bar fd-skel-bar--md" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (isErrorSummary) {
    return (
      <section className="rpt-card rpt-err" role="alert">
        <span className="rpt-err-icon" aria-hidden="true">
          <CloudOff size={28} />
        </span>
        <h2 className="rpt-err-title">{t('Chưa tải được')}</h2>
        <p className="rpt-err-desc">
          {translateServerMessage(t, formatFundError(summaryError))}
        </p>
        <Button type="button" variant="primary" size="sm" onClick={onRetrySummary}>
          <RefreshCw size={15} aria-hidden="true" />
          <span>{t('Thử lại')}</span>
        </Button>
      </section>
    );
  }

  if (!summary) return null;

  const contributorCount = contributors.length;
  const averageAmount =
    contributorCount > 0 ? Math.round(summary.totalAmount / contributorCount) : null;

  function renderItemMenu(item: ContributionReportItem) {
    return (
      <DropdownMenu
        align="end"
        floating
        label={t('Thao tác cho khoản góp của {name}', { name: item.contributorName })}
        panelClassName="rpt-menu-panel"
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="rpt-more-btn"
            aria-label={t('Thao tác cho khoản góp của {name}', { name: item.contributorName })}
          >
            <MoreHorizontal size={20} aria-hidden="true" />
          </button>
        )}
      >
        <ItemMenuAction
          icon={<Receipt size={16} />}
          onSelect={() =>
            navigate(`/funds?tab=expenses&transactionId=${encodeURIComponent(item.transactionId)}`)
          }
        >
          {t('Xem trong sổ quỹ')}
        </ItemMenuAction>
        <ItemMenuAction
          icon={<Copy size={16} />}
          onSelect={() => onCopyId(item.contributionId, t('mã đóng góp'))}
        >
          {t('Sao chép mã đóng góp')}
        </ItemMenuAction>
        <ItemMenuAction
          icon={<Copy size={16} />}
          onSelect={() => onCopyId(item.transactionId, t('mã giao dịch'))}
        >
          {t('Sao chép mã giao dịch')}
        </ItemMenuAction>
      </DropdownMenu>
    );
  }

  return (
    <div className="rpt-stack">
      <section className="rpt-kpi-grid" aria-label={t('Tổng hợp đóng góp')}>
        <div className="rpt-kpi-card">
          <div className="rpt-kpi-left">
            <span className="rpt-kpi-label">{t('Tổng góp')}</span>
            <span className="rpt-kpi-sub">
              {t('{count} lần góp', { count: summary.contributionCount })}
            </span>
          </div>
          <strong className="rpt-kpi-value">
            {formatMoney(summary.totalAmount, language)}
          </strong>
        </div>

        <div className="rpt-kpi-card">
          <div className="rpt-kpi-left">
            <span className="rpt-kpi-label">{t('Người đã góp')}</span>
          </div>
          <strong className="rpt-kpi-value">{contributorCount}</strong>
        </div>

        <div className="rpt-kpi-card">
          <div className="rpt-kpi-left">
            <span className="rpt-kpi-label">{t('Góp trung bình')}</span>
            {averageAmount !== null && (
              <span className="rpt-kpi-sub">{t('mỗi người đã góp')}</span>
            )}
          </div>
          <strong className="rpt-kpi-value">
            {averageAmount !== null ? formatMoney(averageAmount, language) : '—'}
          </strong>
        </div>
      </section>

      <section className="rpt-card" aria-labelledby="rpt-people-title">
        <div className="rpt-card-head">
          <h2 id="rpt-people-title" className="rpt-card-title">
            {t('Từng người')}
          </h2>
        </div>

        {contributors.length === 0 ? (
          <div className="rpt-empty">
            <p>{t('Chưa có khoản đóng góp nào khớp bộ lọc hiện tại.')}</p>
          </div>
        ) : (
          <>
            <div className="rpt-table-wrap">
              <table className="rpt-tbl">
                <thead>
                  <tr>
                    <th scope="col">{t('Người góp')}</th>
                    <th scope="col">{t('Chi')}</th>
                    <th scope="col" className="rpt-num">
                      {t('Số lần')}
                    </th>
                    <th scope="col" className="rpt-num">
                      {t('Tổng góp')}
                    </th>
                    <th scope="col" className="rpt-act" aria-label={t('Thao tác')} />
                  </tr>
                </thead>
                <tbody>
                  {pagedContributors.map((row) => {
                    const isSelected = selectedContributor?.id === row.contributorId;
                    const isAnonymous = row.contributorName === 'Khuyết danh';
                    return (
                      <tr
                        key={row.contributorId}
                        className={isSelected ? 'is-selected' : undefined}
                      >
                        <td>
                          <div className="rpt-person">
                            <Avatar name={row.contributorName} size="sm" decorative />
                            <div className="rpt-cell-stack">
                              <span className="rpt-person-name">{row.contributorName}</span>
                              {isAnonymous ? (
                                <span>
                                  <span className="badge badge-muted">{t('Hồ sơ đã gỡ')}</span>
                                </span>
                              ) : row.generation !== null ? (
                                <span className="rpt-cell-sub">
                                  {t('Đời {generation}', { generation: row.generation })}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td>{row.branchName ?? '—'}</td>
                        <td className="rpt-num">{row.contributionCount}</td>
                        <td className="rpt-num">
                          <strong className="rpt-money rpt-money--income">
                            {formatMoney(row.totalAmount, language)}
                          </strong>
                        </td>
                        <td className="rpt-act">
                          <Button
                            type="button"
                            variant={isSelected ? 'primary' : 'secondary'}
                            size="sm"
                            onClick={() =>
                              onSelectContributor(
                                isSelected
                                  ? null
                                  : { id: row.contributorId, name: row.contributorName },
                              )
                            }
                          >
                            {isSelected ? t('Đang lọc') : t('Xem từng khoản')}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="rpt-mobile-list">
              {pagedContributors.map((row) => {
                const isSelected = selectedContributor?.id === row.contributorId;
                const isAnonymous = row.contributorName === 'Khuyết danh';
                return (
                  <div
                    key={row.contributorId}
                    className={`rpt-mobile-item${isSelected ? ' is-selected' : ''}`}
                  >
                    <div className="rpt-mobile-top">
                      <div className="rpt-person">
                        <Avatar name={row.contributorName} size="sm" decorative />
                        <div className="rpt-cell-stack">
                          <span className="rpt-person-name">{row.contributorName}</span>
                          {isAnonymous ? (
                            <span>
                              <span className="badge badge-muted">{t('Hồ sơ đã gỡ')}</span>
                            </span>
                          ) : row.branchName && row.generation !== null ? (
                            <span className="rpt-cell-sub">
                              {t('{role}, đời {generation}', {
                                role: row.branchName,
                                generation: row.generation,
                              })}
                            </span>
                          ) : row.branchName ? (
                            <span className="rpt-cell-sub">{row.branchName}</span>
                          ) : row.generation !== null ? (
                            <span className="rpt-cell-sub">
                              {t('Đời {generation}', { generation: row.generation })}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <strong className="rpt-money rpt-money--income">
                        {formatMoney(row.totalAmount, language)}
                      </strong>
                    </div>
                    <div className="rpt-mobile-bottom">
                      <span className="rpt-cell-sub">
                        {t('{count} lần góp', { count: row.contributionCount })}
                      </span>
                      <Button
                        type="button"
                        variant={isSelected ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() =>
                          onSelectContributor(
                            isSelected
                              ? null
                              : { id: row.contributorId, name: row.contributorName },
                          )
                        }
                      >
                        {isSelected ? t('Đang lọc') : t('Xem từng khoản')}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {contributors.length > CONTRIBUTORS_PAGE_SIZE && (
              <div className="rpt-foot">
                <span className="rpt-foot-count">
                  {t('{shown} trên {total} người', {
                    shown: pagedContributors.length,
                    total: contributors.length,
                  })}
                </span>
                <div className="rpt-foot-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    {t('Trước')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    {t('Sau')}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section className="rpt-card" aria-labelledby="rpt-items-title">
        <div className="rpt-card-head">
          <h2 id="rpt-items-title" className="rpt-card-title">
            {t('Từng khoản')}
          </h2>

          {selectedContributor && (
            <span className="rpt-active-chip">
              <span>{t('Đang lọc: {name}', { name: selectedContributor.name })}</span>
              <button
                type="button"
                className="rpt-active-chip-clear"
                aria-label={t('Bỏ lọc {name}', { name: selectedContributor.name })}
                onClick={() => onSelectContributor(null)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </span>
          )}
        </div>

        {isLoadingItems ? (
          <div aria-busy="true">
            <span className="visually-hidden">{t('Đang tải danh sách khoản đóng góp')}</span>
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="fd-skel-row" aria-hidden="true">
                <span className="fd-skel-bar fd-skel-bar--sm" />
                <span className="fd-skel-bar fd-skel-bar--md" />
                <span className="fd-skel-bar fd-skel-bar--sm" />
              </div>
            ))}
          </div>
        ) : isErrorItems ? (
          <div className="rpt-err" role="alert">
            <p className="rpt-err-title">{t('Chưa tải được')}</p>
            <p className="rpt-err-desc">
              {translateServerMessage(t, formatFundError(itemsError))}
            </p>
            <Button type="button" variant="secondary" size="sm" onClick={onRetryItems}>
              <RefreshCw size={15} aria-hidden="true" />
              <span>{t('Thử lại')}</span>
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="rpt-empty">
            <p>{t('Không có khoản đóng góp chi tiết nào khớp bộ lọc hiện tại.')}</p>
          </div>
        ) : (
          <>
            <div className="rpt-table-wrap">
              <table className="rpt-tbl">
                <thead>
                  <tr>
                    <th scope="col">{t('Ngày chuyển')}</th>
                    <th scope="col">{t('Người góp')}</th>
                    <th scope="col">{t('Góp cho')}</th>
                    <th scope="col" className="rpt-num">
                      {t('Số tiền')}
                    </th>
                    <th scope="col" className="rpt-act" aria-label={t('Thao tác')} />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.contributionId}>
                      <td className="rpt-date">{formatIsoDateVi(item.transferredDate)}</td>
                      <td>
                        <span className="rpt-person-name">{item.contributorName}</span>
                      </td>
                      <td>
                        <div className="rpt-cell-stack">
                          <span>{item.campaignName}</span>
                          <span className="rpt-cell-sub">{item.fundName}</span>
                        </div>
                      </td>
                      <td className="rpt-num">
                        <strong className="rpt-money rpt-money--income">
                          {formatMoney(item.amount, language)}
                        </strong>
                      </td>
                      <td className="rpt-act">{renderItemMenu(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rpt-mobile-list">
              {items.map((item) => (
                <div key={item.contributionId} className="rpt-mobile-item">
                  <div className="rpt-mobile-top">
                    <div className="rpt-cell-stack">
                      <span className="rpt-person-name">{item.contributorName}</span>
                      <span className="rpt-cell-sub">
                        {item.campaignName} ({item.fundName})
                      </span>
                    </div>
                    <strong className="rpt-money rpt-money--income">
                      {formatMoney(item.amount, language)}
                    </strong>
                  </div>
                  <div className="rpt-mobile-bottom">
                    <span className="rpt-date">{formatIsoDateVi(item.transferredDate)}</span>
                    {renderItemMenu(item)}
                  </div>
                </div>
              ))}
            </div>

            {hasNextPage && (
              <div className="rpt-foot">
                <span />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isFetchingNextPage}
                  onClick={onFetchNextPage}
                >
                  {isFetchingNextPage ? t('Đang tải thêm…') : t('Xem thêm')}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <p className="rpt-updated">
        {t('Cập nhật lúc {time}', { time: formatGeneratedAt(summary.generatedAt, language) })}
      </p>
    </div>
  );
}
