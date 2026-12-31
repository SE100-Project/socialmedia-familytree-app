import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, CloudOff, RefreshCw, Search, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { FeedEmptyState } from '../../components/feed/FeedStates';
import { PersonCell } from '../../components/genealogy/PersonCell';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import {
  extractRequestError,
  extractYear,
  formatRequestErrorDisplay,
} from '../../components/genealogy/requests/request-model';
import '../../components/genealogy/members.css';
import { Button, FormField, Input } from '../../components/ui';
import {
  fetchAllBranches,
  genealogyApi,
  type MemberProfile,
  type MemberStatus,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';

function formatBirthSubtitle(
  profile: MemberProfile,
  t: (text: string, params?: Record<string, string | number>) => string,
): string {
  if (profile.status === 'REMOVED' || profile.personalFields?.birthDate?.isPrivate) {
    return '';
  }

  const birthYear = extractYear(profile.birthDate);
  const deathYear = extractYear(profile.deathDate);

  if (profile.status === 'DECEASED') {
    if (birthYear && deathYear) {
      return t('{from} đến {to}', { from: birthYear, to: deathYear });
    }
    if (deathYear) {
      return t('Mất {date}', { date: deathYear });
    }
    if (birthYear) {
      return t('Sinh {date}', { date: birthYear });
    }
    return t('Chưa rõ năm sinh');
  }

  if (birthYear) {
    return t('Sinh {date}', { date: birthYear });
  }
  return t('Chưa rõ năm sinh');
}

export function ProfilesPage() {
  const { user } = useMe();
  const t = useT();

  const [searchParams, setSearchParams] = useSearchParams();
  const isNewIntent = searchParams.get('new') === '1';
  const focusProfileId = searchParams.get('focus');

  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => (searchParams.get('q') ?? '').trim());
  const [branchFilter, setBranchFilter] = useState('');
  const [generationFilter, setGenerationFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<MemberStatus | ''>('');

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) {
      setSearch(q);
    }
  }, [searchParams]);

  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  function openFocusDrawer(id: string) {
    const next = new URLSearchParams(searchParams);
    next.set('focus', id);
    setSearchParams(next, { replace: true });
  }

  function closeFocusDrawer() {
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
    enabled: !isNewIntent,
  });

  const statsQuery = useQuery({
    queryKey: ['clan', 'stats'],
    queryFn: () => genealogyApi.getClanStats(),
    enabled: !isNewIntent,
  });

  const maxGeneration = useMemo(() => {
    const max = statsQuery.data?.maxGeneration;
    return typeof max === 'number' && max >= 1 ? max : 20;
  }, [statsQuery.data?.maxGeneration]);

  const generationOptions = useMemo(
    () => Array.from({ length: maxGeneration }, (_, i) => i + 1),
    [maxGeneration],
  );

  const parsedGenerationFilter = useMemo(() => {
    if (!generationFilter) return undefined;
    const num = Number(generationFilter);
    return Number.isInteger(num) && num >= 1 ? num : undefined;
  }, [generationFilter]);

  const profilesQuery = useInfiniteQuery({
    queryKey: [
      'profiles',
      {
        search: debouncedSearch,
        branchFilter,
        generationFilter: parsedGenerationFilter,
        statusFilter,
      },
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      genealogyApi.listProfiles(
        {
          limit: 50,
          cursor: pageParam,
          search: debouncedSearch || undefined,
          branchId: branchFilter || undefined,
          generation: parsedGenerationFilter,
          status: statusFilter || undefined,
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !isNewIntent,
  });

  const profiles = useMemo(() => {
    const seen = new Set<string>();
    const list: MemberProfile[] = [];
    for (const page of profilesQuery.data?.pages ?? []) {
      for (const item of page.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          list.push(item);
        }
      }
    }
    return list;
  }, [profilesQuery.data]);

  const allBranches = branchesQuery.data ?? [];
  const branchNameById = useMemo(
    () => new Map<string, string>(allBranches.map((b) => [b.id, b.name])),
    [allBranches],
  );

  const hasActiveFilter = Boolean(
    search.trim() || branchFilter || generationFilter || statusFilter,
  );

  function clearFilters() {
    setSearch('');
    setDebouncedSearch('');
    setBranchFilter('');
    setGenerationFilter('');
    setStatusFilter('');
    if (searchParams.has('q')) {
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      setSearchParams(next, { replace: true });
    }
  }

  if (isNewIntent) {
    return <Navigate to="/update-requests/new?type=relative" replace />;
  }

  return (
    <div className="mb-page">
      <header className="mb-page-head">
        <h1 className="mb-title">{t('Thành viên')}</h1>
        <div className="mb-head-actions">
          <Link
            to="/update-requests/new?type=relative"
            className="ui-btn ui-btn--primary ui-btn--lg"
          >
            <UserPlus size={18} aria-hidden="true" />
            <span>{t('Thêm người')}</span>
          </Link>
        </div>
      </header>

      <section className="mb-filters" aria-label={t('Bộ lọc thành viên')}>
        <FormField label={t('Tìm theo họ tên')} htmlFor="profile-search-filter">
          <div className="mb-search-box">
            <Input
              id="profile-search-filter"
              className="mb-search-input"
              placeholder={t('Nhập họ tên…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search ? (
              <button
                type="button"
                className="mb-search-clear"
                aria-label={t('Xóa tìm kiếm')}
                onClick={() => {
                  setSearch('');
                  setDebouncedSearch('');
                }}
              >
                <X size={18} aria-hidden="true" />
              </button>
            ) : (
              <Search size={18} aria-hidden="true" className="mb-search-icon" />
            )}
          </div>
        </FormField>

        <FormField label={t('Chi')} htmlFor="profile-branch-filter">
          <select
            id="profile-branch-filter"
            className="select-input"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
          >
            <option value="">{t('Tất cả các chi')}</option>
            {allBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label={t('Đời')} htmlFor="profile-generation-filter">
          <select
            id="profile-generation-filter"
            className="select-input"
            value={generationFilter}
            onChange={(e) => setGenerationFilter(e.target.value)}
          >
            <option value="">{t('Tất cả các đời')}</option>
            {generationOptions.map((gen) => (
              <option key={gen} value={String(gen)}>
                {t('Đời {generation}', { generation: gen })}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label={t('Tình trạng')} htmlFor="profile-status-filter">
          <select
            id="profile-status-filter"
            className="select-input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as MemberStatus | '')}
          >
            <option value="">{t('Tất cả')}</option>
            <option value="ALIVE">{t('Còn sống')}</option>
            <option value="DECEASED">{t('Đã mất')}</option>
            <option value="REMOVED">{t('Khuyết danh')}</option>
          </select>
        </FormField>
      </section>

      {profilesQuery.isLoading ? (
        <div className="mb-card" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải danh sách thành viên')}</span>
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="mb-skeleton-row" aria-hidden="true">
              <div className="mb-skeleton-person">
                <span className="mb-skeleton-circle" />
                <div className="mb-skeleton-lines">
                  <span className="mb-skeleton-bar mb-skeleton-bar--name" />
                  <span className="mb-skeleton-bar mb-skeleton-bar--sub" />
                </div>
              </div>
              <span className="mb-skeleton-bar mb-skeleton-bar--short" />
              <span className="mb-skeleton-bar mb-skeleton-bar--med" />
              <span className="mb-skeleton-bar mb-skeleton-bar--short" />
            </div>
          ))}
        </div>
      ) : profilesQuery.isError ? (
        <div role="alert" className="mb-error-card">
          <span className="mb-error-icon" aria-hidden="true">
            <CloudOff size={36} />
          </span>
          <h2 className="mb-error-title">{t('Chưa tải được danh sách thành viên')}</h2>
          <p className="mb-error-desc">
            {formatRequestErrorDisplay(extractRequestError(profilesQuery.error), t)}
          </p>
          <Button type="button" variant="primary" onClick={() => void profilesQuery.refetch()}>
            <RefreshCw size={18} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : profiles.length === 0 ? (
        <FeedEmptyState
          title={t('Không tìm thấy ai phù hợp')}
          actionLabel={hasActiveFilter ? t('Xóa bộ lọc') : undefined}
          onAction={hasActiveFilter ? clearFilters : undefined}
        />
      ) : (
        <section className="mb-card" aria-label={t('Danh sách thành viên')}>
          <table className="mb-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">{t('Họ và tên')}</th>
                <th scope="col" role="columnheader">{t('Đời')}</th>
                <th scope="col" role="columnheader">{t('Chi')}</th>
                <th scope="col" role="columnheader">{t('Tình trạng')}</th>
                <th scope="col" role="columnheader" className="mb-col-arrow">
                  <span className="visually-hidden">{t('Xem chi tiết')}</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {profiles.map((p) => {
                const isRemoved = p.status === 'REMOVED';
                const isDeceased = p.status === 'DECEASED';
                const isSelf = Boolean(user?.profileId && p.id === user.profileId);
                const subtitle = formatBirthSubtitle(p, t);
                const branchLabel = p.branchId
                  ? (branchNameById.get(p.branchId) ?? t('Chi khác'))
                  : t('Toàn họ');

                return (
                  <tr
                    key={p.id}
                    role="row"
                    className="mb-table-row"
                    onClick={() => openFocusDrawer(p.id)}
                  >
                    <td role="cell">
                      <PersonCell
                        name={p.fullName}
                        subtitle={subtitle || undefined}
                        isAnonymous={isRemoved}
                        isDeceased={isDeceased}
                        isSelf={isSelf}
                        onNameClick={() => openFocusDrawer(p.id)}
                      />
                    </td>
                    <td role="cell" className="mb-cell-inline">
                      {p.generation != null
                        ? t('Đời {generation}', { generation: p.generation })
                        : '—'}
                    </td>
                    <td role="cell" className="mb-cell-inline">{branchLabel}</td>
                    <td role="cell" className="mb-cell-status">
                      {p.status === 'ALIVE' ? (
                        <span className="badge badge-success">{t('Còn sống')}</span>
                      ) : p.status === 'DECEASED' ? (
                        <span className="badge badge-muted">{t('Đã mất')}</span>
                      ) : (
                        <span className="badge badge-muted">{t('Khuyết danh')}</span>
                      )}
                    </td>
                    <td role="cell" className="mb-col-arrow" aria-hidden="true">
                      <ChevronRight size={18} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="mb-table-footer">
            <span className="mb-table-summary">
              {profiles.length === 1
                ? t('Đang hiện 1 người')
                : t('Đang hiện {count} người', { count: profiles.length })}
            </span>
            {profilesQuery.hasNextPage && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={profilesQuery.isFetchingNextPage}
                onClick={() => void profilesQuery.fetchNextPage()}
              >
                {t('Xem thêm')}
              </Button>
            )}
          </div>
        </section>
      )}

      <ProfileDetailDrawer
        profileId={focusProfileId}
        onClose={closeFocusDrawer}
        onNavigateProfile={openFocusDrawer}
      />
    </div>
  );
}
