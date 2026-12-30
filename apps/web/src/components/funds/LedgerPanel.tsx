import { useInfiniteQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Calendar,
  Check,
  CloudOff,
  Eye,
  FileText,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  FUND_LEDGER_QUERY_KEYS,
  fundLedgerApi,
  type FundLedgerItemView,
  type FundLedgerQuery,
} from '../../lib/fund-ledger-api';
import {
  getTodayVietnamDateKey,
  UUID_REGEX,
  type FundView,
  type TransactionType,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, DropdownMenu, DropdownMenuItem, useDropdownMenu } from '../ui';
import {
  formatFundError,
  formatLedgerDate,
  formatSignedMoney,
  type StatusVisualMeta,
} from './fund-format';
import './funds.css';

export type LedgerTransactionMode = 'view' | 'reverse' | 'adjust';

export interface LedgerPanelProps {
  fund: FundView;
  canManage: boolean;
  compact?: boolean;
  onOpenTransaction: (transactionId: string, mode?: LedgerTransactionMode) => void;
}

type PeriodOption =
  | { id: 'all'; labelKey: 'Tất cả thời gian' }
  | { id: 'year'; labelKey: 'Năm nay' }
  | { id: `month:${string}`; monthKey: string; monthNum: number; year: number };

const PAGE_LIMIT = 20;

function MenuOption({
  icon,
  tone,
  selected,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  tone?: 'default' | 'danger';
  selected?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      tone={tone}
      trailing={selected ? <Check size={16} aria-hidden="true" /> : undefined}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

function buildRecentMonths(todayKey: string): Array<{
  id: `month:${string}`;
  monthKey: string;
  monthNum: number;
  year: number;
}> {
  const [yStr, mStr] = todayKey.split('-');
  const startYear = Number(yStr);
  const startMonth = Number(mStr);
  const result: Array<{
    id: `month:${string}`;
    monthKey: string;
    monthNum: number;
    year: number;
  }> = [];

  for (let offset = 0; offset < 12; offset += 1) {
    const totalMonths = startYear * 12 + (startMonth - 1) - offset;
    const year = Math.floor(totalMonths / 12);
    const monthNum = (totalMonths % 12) + 1;
    const monthKey = `${year}-${String(monthNum).padStart(2, '0')}`;
    result.push({
      id: `month:${monthKey}`,
      monthKey,
      monthNum,
      year,
    });
  }
  return result;
}

function getLedgerStatusMeta(item: FundLedgerItemView): StatusVisualMeta | null {
  if (item.isReversal) {
    return { labelKey: 'Khoản đảo', tone: 'muted', icon: ArrowLeftRight };
  }
  if (item.isReversed) {
    return { labelKey: 'Đã đảo', tone: 'muted', icon: ArrowLeftRight };
  }
  if (item.adjustmentOfId) {
    return { labelKey: 'Khoản thay thế', tone: 'brand', icon: ArrowLeftRight };
  }
  if (item.type === 'INCOME' && item.contributionRequestId) {
    return { labelKey: 'Đã đối chiếu', tone: 'success', icon: Check };
  }
  if (item.type === 'EXPENSE' && item.vouchers.length > 0) {
    return { labelKey: 'Đủ chứng từ', tone: 'success', icon: Check };
  }
  return null;
}

export function LedgerPanel({
  fund,
  canManage,
  compact = false,
  onOpenTransaction,
}: LedgerPanelProps) {
  const t = useT();
  const language = useLanguage();
  const isManageMode = canManage && !compact;
  const todayKey = getTodayVietnamDateKey();
  const currentYear = todayKey.slice(0, 4);

  const periodOptions = useMemo<PeriodOption[]>(
    () => [
      { id: 'all', labelKey: 'Tất cả thời gian' },
      { id: 'year', labelKey: 'Năm nay' },
      ...buildRecentMonths(todayKey),
    ],
    [todayKey],
  );

  const [periodId, setPeriodId] = useState<PeriodOption['id']>('all');
  const [typeFilter, setTypeFilter] = useState<TransactionType | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const lastOpenedUuidRef = useRef<string | null>(null);
  const onOpenTransactionRef = useRef(onOpenTransaction);
  onOpenTransactionRef.current = onOpenTransaction;

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      lastOpenedUuidRef.current = null;
      return;
    }
    if (UUID_REGEX.test(trimmed)) {
      if (lastOpenedUuidRef.current !== trimmed) {
        lastOpenedUuidRef.current = trimmed;
        onOpenTransactionRef.current(trimmed, 'view');
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryFilters = useMemo<Omit<FundLedgerQuery, 'cursor'>>(() => {
    const filters: Omit<FundLedgerQuery, 'cursor'> = { limit: PAGE_LIMIT };
    if (periodId === 'year') {
      filters.from = `${currentYear}-01-01`;
      filters.to = `${currentYear}-12-31`;
    } else if (periodId.startsWith('month:')) {
      filters.month = periodId.slice('month:'.length);
    }
    if (typeFilter) {
      filters.type = typeFilter;
    }
    if (isManageMode && debouncedSearch) {
      filters.search = debouncedSearch;
    }
    return filters;
  }, [periodId, currentYear, typeFilter, isManageMode, debouncedSearch]);

  const ledgerQuery = useInfiniteQuery({
    queryKey: FUND_LEDGER_QUERY_KEYS.ledger(fund.id, queryFilters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      fundLedgerApi.getLedger(
        fund.id,
        {
          ...queryFilters,
          cursor: pageParam,
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const items = useMemo(() => {
    const seen = new Set<string>();
    const list: FundLedgerItemView[] = [];
    for (const page of ledgerQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          list.push(item);
        }
      }
    }
    return list;
  }, [ledgerQuery.data]);

  const summary = ledgerQuery.data?.pages[0]?.summary;

  const selectedPeriodLabel = useMemo(() => {
    const found = periodOptions.find((opt) => opt.id === periodId);
    if (!found || found.id === 'all') return t('Tất cả thời gian');
    if (found.id === 'year') return t('Năm nay');
    return t('Tháng {month}/{year}', { month: found.monthNum, year: found.year });
  }, [periodOptions, periodId, t]);

  const selectedTypeLabel =
    typeFilter === 'INCOME'
      ? t('Khoản thu')
      : typeFilter === 'EXPENSE'
        ? t('Khoản chi')
        : t('Tất cả khoản');

  const hasFilters = periodId !== 'all' || Boolean(typeFilter) || Boolean(debouncedSearch);

  function clearFilters() {
    setPeriodId('all');
    setTypeFilter('');
    setSearchInput('');
    setDebouncedSearch('');
    lastOpenedUuidRef.current = null;
  }

  const totalCountForFilter = useMemo(() => {
    if (!summary) return items.length;
    if (typeFilter === 'INCOME') return summary.incomeCount;
    if (typeFilter === 'EXPENSE') return summary.expenseCount;
    return summary.transactionCount;
  }, [summary, typeFilter, items.length]);

  const countText = debouncedSearch
    ? t('Đang hiện {count} khoản', { count: items.length })
    : t('{shown} trên {total} khoản', { shown: items.length, total: totalCountForFilter });

  function renderRowActions(item: FundLedgerItemView) {
    const canReverse = canManage && !item.isReversed && !item.isReversal;
    const canAdjust = canReverse && item.type === 'EXPENSE';

    return (
      <DropdownMenu
        align="end"
        floating
        label={t('Thao tác cho khoản {description}', { description: item.description })}
        panelClassName="fd-menu-panel"
        trigger={(props) => (
          <button
            {...props}
            type="button"
            className="fd-more-btn"
            aria-label={t('Thao tác cho khoản {description}', { description: item.description })}
          >
            <MoreHorizontal size={20} aria-hidden="true" />
          </button>
        )}
      >
        <MenuOption
          icon={<Eye size={16} />}
          onSelect={() => onOpenTransaction(item.id, 'view')}
        >
          {t('Xem chi tiết')}
        </MenuOption>
        {canReverse && (
          <MenuOption
            icon={<RotateCcw size={16} />}
            tone="danger"
            onSelect={() => onOpenTransaction(item.id, 'reverse')}
          >
            {t('Đảo khoản này')}
          </MenuOption>
        )}
        {canAdjust && (
          <MenuOption
            icon={<SlidersHorizontal size={16} />}
            onSelect={() => onOpenTransaction(item.id, 'adjust')}
          >
            {t('Điều chỉnh khoản chi')}
          </MenuOption>
        )}
      </DropdownMenu>
    );
  }

  return (
    <section className="fd-card" aria-label={t('Sổ thu chi')}>
      <div className="fd-card-head">
        <h2 className="fd-card-title">{t('Sổ thu chi')}</h2>

        <div className="fd-ledger-controls">
          <DropdownMenu
            align="end"
            label={t('Chọn thời gian')}
            panelClassName="fd-menu-panel"
            trigger={(props) => (
              <button {...props} type="button" className="fd-filter-trigger">
                <Calendar size={16} aria-hidden="true" />
                <span>{selectedPeriodLabel}</span>
              </button>
            )}
          >
            {periodOptions.map((opt) => {
              const label =
                opt.id === 'all'
                  ? t('Tất cả thời gian')
                  : opt.id === 'year'
                    ? t('Năm nay')
                    : t('Tháng {month}/{year}', { month: opt.monthNum, year: opt.year });
              return (
                <MenuOption
                  key={opt.id}
                  selected={periodId === opt.id}
                  onSelect={() => setPeriodId(opt.id)}
                >
                  {label}
                </MenuOption>
              );
            })}
          </DropdownMenu>

          <DropdownMenu
            align="end"
            label={t('Lọc loại khoản')}
            panelClassName="fd-menu-panel"
            trigger={(props) => (
              <button {...props} type="button" className="fd-filter-trigger">
                <SlidersHorizontal size={16} aria-hidden="true" />
                <span>{selectedTypeLabel}</span>
              </button>
            )}
          >
            <MenuOption selected={typeFilter === ''} onSelect={() => setTypeFilter('')}>
              {t('Tất cả khoản')}
            </MenuOption>
            <MenuOption selected={typeFilter === 'INCOME'} onSelect={() => setTypeFilter('INCOME')}>
              {t('Khoản thu')}
            </MenuOption>
            <MenuOption
              selected={typeFilter === 'EXPENSE'}
              onSelect={() => setTypeFilter('EXPENSE')}
            >
              {t('Khoản chi')}
            </MenuOption>
          </DropdownMenu>
        </div>
      </div>

      {isManageMode && (
        <div className="fd-ledger-search-wrap">
          <Search size={18} className="fd-ledger-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="ui-input fd-ledger-search"
            value={searchInput}
            aria-label={t('Tìm theo nội dung hoặc người nhận')}
            placeholder={t('Tìm theo nội dung hoặc người nhận')}
            onChange={(e) => setSearchInput(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text').trim();
              if (UUID_REGEX.test(pasted)) {
                e.preventDefault();
                lastOpenedUuidRef.current = pasted;
                setSearchInput(pasted);
                onOpenTransaction(pasted, 'view');
              }
            }}
          />
          {searchInput && (
            <button
              type="button"
              className="fd-ledger-search-clear"
              aria-label={t('Xóa tìm kiếm')}
              onClick={() => {
                setSearchInput('');
                setDebouncedSearch('');
                lastOpenedUuidRef.current = null;
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {ledgerQuery.isLoading ? (
        <div aria-busy="true">
          <span className="visually-hidden">{t('Đang tải sổ thu chi')}</span>
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="fd-skel-row" aria-hidden="true">
              <span className="fd-skel-bar fd-skel-bar--sm" />
              <span className="fd-skel-bar fd-skel-bar--md" />
              <span className="fd-skel-bar fd-skel-bar--sm" />
            </div>
          ))}
        </div>
      ) : ledgerQuery.isError && items.length === 0 ? (
        <div className="fd-err-box" role="alert">
          <span className="fd-err-icon" aria-hidden="true">
            <CloudOff size={30} />
          </span>
          <h3 className="fd-err-title">{t('Chưa tải được')}</h3>
          <p className="fd-err-desc">
            {translateServerMessage(t, formatFundError(ledgerQuery.error))}
          </p>
          <Button type="button" variant="primary" size="sm" onClick={() => void ledgerQuery.refetch()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="fd-empty-inline">
          <p className="fd-empty-inline-title">
            {hasFilters ? t('Không có khoản nào phù hợp') : t('Chưa có khoản nào')}
          </p>
          {hasFilters && (
            <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
              {t('Xóa bộ lọc')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="fd-table-wrap">
            <table className="fd-tbl">
              <thead>
                <tr>
                  <th scope="col">{t('Ngày')}</th>
                  <th scope="col">{t('Nội dung')}</th>
                  {isManageMode ? (
                    <>
                      <th scope="col">{t('Người lập')}</th>
                      <th scope="col">{t('Trạng thái')}</th>
                    </>
                  ) : (
                    <th scope="col">{t('Chứng từ')}</th>
                  )}
                  <th scope="col" className="fd-tbl-num">
                    {t('Số tiền')}
                  </th>
                  {isManageMode && <th scope="col" className="fd-tbl-act" aria-label={t('Thao tác')} />}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const dateLabel = formatLedgerDate(item.occurredDate, todayKey);
                  const signedAmount = formatSignedMoney(item.type, item.amount, language);
                  const moneyClass =
                    item.type === 'INCOME'
                      ? 'fd-money fd-money--income'
                      : 'fd-money fd-money--expense';
                  const statusMeta = getLedgerStatusMeta(item);
                  const StatusIcon = statusMeta?.icon;
                  const viewReversalLabel = item.isReversal
                    ? t('Khoản đảo')
                    : item.isReversed
                      ? t('Đã đảo')
                      : null;

                  return (
                    <tr key={item.id}>
                      <td className="fd-tbl-date">{dateLabel}</td>
                      <td>
                        <div className="fd-tbl-main">
                          <button
                            type="button"
                            className="fd-tbl-row-btn"
                            onClick={() => onOpenTransaction(item.id, 'view')}
                          >
                            <span className="fd-tbl-title">{item.description}</span>
                          </button>
                          {isManageMode && item.beneficiaryName && (
                            <span className="fd-tbl-sub">{item.beneficiaryName}</span>
                          )}
                          {!isManageMode && viewReversalLabel && (
                            <span>
                              <span className="badge badge-muted fd-badge">
                                <ArrowLeftRight size={13} aria-hidden="true" />
                                <span>{viewReversalLabel}</span>
                              </span>
                            </span>
                          )}
                        </div>
                      </td>
                      {isManageMode ? (
                        <>
                          <td>{item.createdByName}</td>
                          <td>
                            {statusMeta && StatusIcon ? (
                              <span className={`badge badge-${statusMeta.tone} fd-badge`}>
                                <StatusIcon size={14} aria-hidden="true" />
                                <span>{t(statusMeta.labelKey)}</span>
                              </span>
                            ) : null}
                          </td>
                        </>
                      ) : (
                        <td>
                          {item.vouchers.length > 0 ? (
                            <button
                              type="button"
                              className="fd-tbl-link-btn"
                              onClick={() => onOpenTransaction(item.id, 'view')}
                            >
                              <FileText size={16} aria-hidden="true" />
                              <span>{t('Xem')}</span>
                            </button>
                          ) : null}
                        </td>
                      )}
                      <td className="fd-tbl-num">
                        <strong className={moneyClass}>{signedAmount}</strong>
                      </td>
                      {isManageMode && <td className="fd-tbl-act">{renderRowActions(item)}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="fd-mobile-list">
            {items.map((item) => {
              const dateLabel = formatLedgerDate(item.occurredDate, todayKey);
              const signedAmount = formatSignedMoney(item.type, item.amount, language);
              const moneyClass =
                item.type === 'INCOME'
                  ? 'fd-money fd-money--income'
                  : 'fd-money fd-money--expense';
              const statusMeta = getLedgerStatusMeta(item);
              const StatusIcon = statusMeta?.icon;
              const viewReversalLabel = item.isReversal
                ? t('Khoản đảo')
                : item.isReversed
                  ? t('Đã đảo')
                  : null;

              return (
                <div key={item.id} className="fd-mobile-item">
                  <div className="fd-mobile-top">
                    <button
                      type="button"
                      className="fd-tbl-row-btn"
                      onClick={() => onOpenTransaction(item.id, 'view')}
                    >
                      <span className="fd-tbl-title">{item.description}</span>
                      {isManageMode && item.beneficiaryName && (
                        <span className="fd-tbl-sub">{item.beneficiaryName}</span>
                      )}
                    </button>
                    <strong className={moneyClass}>{signedAmount}</strong>
                  </div>

                  <div className="fd-mobile-bottom">
                    <span className="fd-tbl-date">{dateLabel}</span>
                    {isManageMode ? (
                      <div className="fd-row-actions">
                        {statusMeta && StatusIcon && (
                          <span className={`badge badge-${statusMeta.tone} fd-badge`}>
                            <StatusIcon size={13} aria-hidden="true" />
                            <span>{t(statusMeta.labelKey)}</span>
                          </span>
                        )}
                        {renderRowActions(item)}
                      </div>
                    ) : (
                      <div className="fd-row-actions">
                        {viewReversalLabel && (
                          <span className="badge badge-muted fd-badge">
                            <ArrowLeftRight size={13} aria-hidden="true" />
                            <span>{viewReversalLabel}</span>
                          </span>
                        )}
                        {item.vouchers.length > 0 && (
                          <button
                            type="button"
                            className="fd-tbl-link-btn"
                            onClick={() => onOpenTransaction(item.id, 'view')}
                          >
                            <FileText size={15} aria-hidden="true" />
                            <span>{t('Xem')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="fd-tbl-foot">
            <span className="fd-tbl-count">{countText}</span>
            {ledgerQuery.hasNextPage && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={ledgerQuery.isFetchingNextPage}
                onClick={() => void ledgerQuery.fetchNextPage()}
              >
                {ledgerQuery.isFetchingNextPage ? t('Đang tải thêm…') : t('Xem thêm')}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
