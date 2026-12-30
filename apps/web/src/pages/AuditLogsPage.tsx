import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AuditDetailDialog } from '../components/audit/AuditDetailDialog';
import { AuditFilters, type AuditFilterValues } from '../components/audit/AuditFilters';
import { AuditTable } from '../components/audit/AuditTable';
import {
  CLAN_CHIPS,
  dayBoundary,
  recentFromKey,
  TECH_CHIPS,
} from '../components/audit/audit-model';
import '../components/genealogy/requests/requests.css';
import { Button, HelpTip, Spinner } from '../components/ui';
import {
  auditApi,
  CLAN_ACTION_OPTIONS,
  CLAN_ENTITY_OPTIONS,
  TECH_ACTION_OPTIONS,
  TECH_ENTITY_OPTIONS,
  type AuditFilterOption,
  type AuditLogItem,
} from '../lib/audit-api';
import { fetchAllBranches } from '../lib/genealogy-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { canViewAuditLogs, isClanHead, isPureTechSupport, useMe } from '../lib/me';

const PAGE_SIZE = 20;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function AuditLogsPage() {
  const t = useT();
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selected, setSelected] = useState<AuditLogItem | null>(null);

  const allowed = canViewAuditLogs(user);
  const pureTech = isPureTechSupport(user);
  const byBranch = !pureTech && isClanHead(user);
  const entityOptions = pureTech ? TECH_ENTITY_OPTIONS : CLAN_ENTITY_OPTIONS;
  const actionOptions = pureTech ? TECH_ACTION_OPTIONS : CLAN_ACTION_OPTIONS;

  // Giá trị lạ trên đường dẫn coi như không lọc, để không gửi yêu cầu máy chủ sẽ từ chối.
  const read = (key: string) => (searchParams.get(key) ?? '').trim();
  const oneOf = (options: readonly AuditFilterOption[], value: string) =>
    options.some((option) => option.value === value) ? value : '';
  const dateOf = (value: string) => (DATE_KEY.test(value) ? value : '');
  const values: AuditFilterValues = {
    entityType: oneOf(entityOptions, read('entityType').toUpperCase()),
    action: oneOf(actionOptions, read('action').toUpperCase()),
    branchId: byBranch ? read('branchId') : '',
    from: dateOf(read('from')),
    to: dateOf(read('to')),
  };
  const rangeInvalid = Boolean(values.from && values.to && values.from > values.to);
  const hasFilters = Object.values(values).some(Boolean);

  function patchFilters(patch: Partial<AuditFilterValues>) {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(patch)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  }

  const clearFilters = () =>
    patchFilters({ entityType: '', action: '', branchId: '', from: '', to: '' });

  const branches = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
    enabled: allowed && byBranch,
  });

  const logs = useInfiniteQuery({
    queryKey: ['audit-logs', 'list', { ...values, pureTech }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      auditApi.list({
        entityType: values.entityType || undefined,
        action: values.action || undefined,
        branchId: values.branchId || undefined,
        from: values.from ? dayBoundary(values.from, 'start') : undefined,
        to: values.to ? dayBoundary(values.to, 'end') : undefined,
        cursor: pageParam,
        limit: PAGE_SIZE,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: allowed && !rangeInvalid,
  });

  const items = useMemo(() => logs.data?.pages.flatMap((page) => page.items) ?? [], [logs.data]);
  const title = pureTech ? t('Nhật ký hệ thống') : t('Nhật ký');

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <div className="au-title">
          <h1 className="rq-title">{title}</h1>
          <HelpTip label={t('Về nhật ký')}>
            {t('Nhật ký chỉ để xem, không ai sửa hay xóa được.')}
          </HelpTip>
        </div>
      </header>

      {!allowed ? (
        <p role="alert" className="alert alert-error">
          {t('Chỉ Trưởng họ, Trưởng chi hoặc Kỹ thuật viên mới xem được nhật ký.')}
        </p>
      ) : (
        <>
          <AuditFilters
            values={values}
            chips={pureTech ? TECH_CHIPS : CLAN_CHIPS}
            entityOptions={entityOptions}
            actionOptions={actionOptions}
            branches={byBranch ? (branches.data ?? []) : null}
            recentFrom={recentFromKey()}
            rangeInvalid={rangeInvalid}
            onChange={patchFilters}
            onClear={clearFilters}
          />

          {!rangeInvalid && (
            <section className="rq-card" aria-label={title}>
              {logs.isError && (
                <div role="alert" className="alert alert-error au-failed">
                  <span>
                    {translateServerMessage(t, logs.error.message || 'Không tải được nhật ký.')}
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => void logs.refetch()}>
                    {t('Thử lại')}
                  </Button>
                </div>
              )}
              {logs.isLoading ? (
                <Spinner />
              ) : items.length > 0 ? (
                <AuditTable items={items} label={title} onOpen={setSelected} />
              ) : (
                !logs.isError && (
                  <div className="au-empty">
                    <span>
                      {hasFilters
                        ? t('Không có việc nào khớp bộ lọc.')
                        : t('Chưa có việc nào được ghi lại.')}
                    </span>
                    {hasFilters && (
                      <Button size="sm" variant="secondary" onClick={clearFilters}>
                        {t('Xóa bộ lọc')}
                      </Button>
                    )}
                  </div>
                )
              )}
              {logs.hasNextPage && (
                <div className="au-more">
                  <Button
                    variant="secondary"
                    isLoading={logs.isFetchingNextPage}
                    onClick={() => void logs.fetchNextPage()}
                  >
                    {t('Xem thêm')}
                  </Button>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {selected && (
        <AuditDetailDialog key={selected.id} item={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
