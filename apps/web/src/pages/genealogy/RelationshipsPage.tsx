import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CloudOff, Flower2, Pencil, RefreshCw, UserPlus } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FeedEmptyState } from '../../components/feed/FeedStates';
import { PersonCell } from '../../components/genealogy/PersonCell';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import {
  extractRequestError,
  formatIsoDateDMY,
  formatRequestErrorDisplay,
} from '../../components/genealogy/requests/request-model';
import '../../components/genealogy/members.css';
import { TREE_SYMBOL_LABELS, TreeSymbol } from '../../components/tree/TreeSymbols';
import { Button, Tabs, tabPanelProps } from '../../components/ui';
import {
  fetchAllBranches,
  genealogyApi,
  type MemberProfile,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { useMe } from '../../lib/me';

type ViewTab = 'generations' | 'relations';

export function RelationshipsPage() {
  const { user } = useMe();
  const t = useT();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeView: ViewTab = searchParams.get('view') === 'relations' ? 'relations' : 'generations';
  const focusProfileId = searchParams.get('focus');

  function setActiveView(next: ViewTab) {
    const params = new URLSearchParams(searchParams);
    if (next === 'relations') {
      params.set('view', 'relations');
    } else {
      params.delete('view');
    }
    setSearchParams(params, { replace: true });
  }

  function openFocusDrawer(id: string) {
    const params = new URLSearchParams(searchParams);
    params.set('focus', id);
    setSearchParams(params, { replace: true });
  }

  function closeFocusDrawer() {
    const params = new URLSearchParams(searchParams);
    params.delete('focus');
    setSearchParams(params, { replace: true });
  }

  const profilesQuery = useInfiniteQuery({
    queryKey: ['profiles', 'relationships-page'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => genealogyApi.listProfiles({ limit: 100, cursor: pageParam }),
    getNextPageParam: (lastPage, _pages, _lastParam, allParams) => {
      const next = lastPage.nextCursor;
      if (!next || allParams.includes(next)) {
        return undefined;
      }
      return next;
    },
  });

  const {
    hasNextPage: hasMoreProfiles,
    isFetchingNextPage: isFetchingMoreProfiles,
    isFetchNextPageError: isFetchMoreProfilesError,
    fetchNextPage: fetchNextProfilesPage,
  } = profilesQuery;

  useEffect(() => {
    if (
      activeView === 'relations' &&
      hasMoreProfiles &&
      !isFetchingMoreProfiles &&
      !isFetchMoreProfilesError
    ) {
      void fetchNextProfilesPage();
    }
  }, [
    activeView,
    hasMoreProfiles,
    isFetchingMoreProfiles,
    isFetchMoreProfilesError,
    fetchNextProfilesPage,
  ]);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const relationshipsQuery = useQuery({
    queryKey: ['relationships'],
    queryFn: () => genealogyApi.listRelationships(),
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

  const activeRelationships = useMemo(
    () => (relationshipsQuery.data ?? []).filter((r) => r.active !== false),
    [relationshipsQuery.data],
  );

  const profileById = useMemo(
    () => new Map<string, MemberProfile>(profiles.map((p) => [p.id, p])),
    [profiles],
  );

  const branchNameById = useMemo(
    () => new Map<string, string>((branchesQuery.data ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  const generations = useMemo(() => {
    const groups = new Map<number, MemberProfile[]>();
    for (const p of profiles) {
      const gen = p.generation ?? 0;
      const list = groups.get(gen) ?? [];
      list.push(p);
      groups.set(gen, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === 0) return 1;
      if (b === 0) return -1;
      return a - b;
    });
  }, [profiles]);

  const relationsByProfile = useMemo(() => {
    const map = new Map<string, { parents: string[]; spouses: string[]; divorced: string[] }>();
    for (const p of profiles) {
      map.set(p.id, { parents: [], spouses: [], divorced: [] });
    }
    for (const r of activeRelationships) {
      const fromProfile = profileById.get(r.fromId);
      const toProfile = profileById.get(r.toId);
      const fromName = fromProfile
        ? fromProfile.status === 'REMOVED'
          ? t('Khuyết danh')
          : fromProfile.fullName
        : null;
      const toName = toProfile
        ? toProfile.status === 'REMOVED'
          ? t('Khuyết danh')
          : toProfile.fullName
        : null;

      if (r.type === 'PARENT_CHILD') {
        if (fromName) map.get(r.toId)?.parents.push(fromName);
      } else {
        const isDivorced =
          r.endReason === 'DIVORCED' &&
          fromProfile?.status !== 'REMOVED' &&
          toProfile?.status !== 'REMOVED';
        const group = isDivorced ? 'divorced' : 'spouses';
        if (toName) map.get(r.fromId)?.[group].push(toName);
        if (fromName) map.get(r.toId)?.[group].push(fromName);
      }
    }
    return map;
  }, [profiles, activeRelationships, profileById, t]);

  const tabs = useMemo(
    () => [
      { id: 'generations' as const, label: t('Theo đời') },
      { id: 'relations' as const, label: t('Quan hệ') },
    ],
    [t],
  );

  const isError = profilesQuery.isError || relationshipsQuery.isError;
  const firstError = profilesQuery.error ?? relationshipsQuery.error;

  return (
    <div className="mb-page">
      <header className="mb-page-head">
        <h1 className="mb-title">{t('Hồ sơ và quan hệ')}</h1>
        <div className="mb-head-actions">
          <Link
            to="/update-requests/new?type=death"
            className="ui-btn ui-btn--secondary ui-btn--lg"
          >
            <Flower2 size={18} aria-hidden="true" />
            <span>{t('Ghi nhận đã mất')}</span>
          </Link>
          <Link
            to="/update-requests/new?type=relative"
            className="ui-btn ui-btn--primary ui-btn--lg"
          >
            <UserPlus size={18} aria-hidden="true" />
            <span>{t('Thêm hồ sơ')}</span>
          </Link>
        </div>
      </header>

      <div className="mb-tabs-wrap">
        <Tabs<ViewTab>
          idPrefix="rel-view"
          label={t('Chế độ xem hồ sơ và quan hệ')}
          tabs={tabs}
          value={activeView}
          onChange={setActiveView}
        />
      </div>

      <div {...tabPanelProps('rel-view', activeView)}>
        {isError ? (
          <div role="alert" className="mb-error-card">
            <span className="mb-error-icon" aria-hidden="true">
              <CloudOff size={36} />
            </span>
            <h2 className="mb-error-title">{t('Chưa tải được dữ liệu phả hệ')}</h2>
            <p className="mb-error-desc">
              {formatRequestErrorDisplay(extractRequestError(firstError), t)}
            </p>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                void profilesQuery.refetch();
                void relationshipsQuery.refetch();
              }}
            >
              <RefreshCw size={18} aria-hidden="true" />
              <span>{t('Thử lại')}</span>
            </Button>
          </div>
        ) : activeView === 'generations' ? (
          profilesQuery.isLoading ? (
            <div className="mb-card" aria-busy="true">
              <span className="visually-hidden">{t('Đang tải hồ sơ theo đời')}</span>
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
          ) : generations.length === 0 ? (
            <FeedEmptyState title={t('Chưa có hồ sơ nào trên cây')} />
          ) : (
            <div className="mb-gen-stack">
              {generations.map(([gen, list]) => (
                <section key={gen} className="mb-card">
                  <div className="mb-card-head">
                    <h2 className="mb-card-title">
                      {gen === 0
                        ? t('Chưa rõ đời')
                        : t('Đời {generation}', { generation: gen })}
                    </h2>
                    <span className="mb-card-count">
                      {list.length === 1
                        ? t('1 người')
                        : t('{count} người', { count: list.length })}
                    </span>
                  </div>

                  <div className="mb-gen-grid">
                    {list.map((p) => {
                      const branchLabel = p.branchId
                        ? (branchNameById.get(p.branchId) ?? t('Chi khác'))
                        : t('Toàn họ');
                      const rel = relationsByProfile.get(p.id);
                      const isSelf = Boolean(user?.profileId && p.id === user.profileId);

                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`mb-gen-item${p.status === 'DECEASED' ? ' mb-gen-item--deceased' : ''}`}
                          onClick={() => openFocusDrawer(p.id)}
                        >
                          <PersonCell
                            name={p.fullName}
                            subtitle={branchLabel}
                            isAnonymous={p.status === 'REMOVED'}
                            isDeceased={p.status === 'DECEASED'}
                            isSelf={isSelf}
                          />
                          {rel && rel.parents.length + rel.spouses.length + rel.divorced.length > 0 && (
                            <div className="mb-gen-rel-lines">
                              {rel.parents.length > 0 && (
                                <span>
                                  {t('Con của {names}', { names: rel.parents.join(', ') })}
                                </span>
                              )}
                              {rel.spouses.length > 0 && (
                                <span>
                                  {t('Vợ chồng với {names}', { names: rel.spouses.join(', ') })}
                                </span>
                              )}
                              {rel.divorced.length > 0 && (
                                <span>
                                  {t('Đã ly hôn với {names}', { names: rel.divorced.join(', ') })}
                                </span>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}

              {profilesQuery.hasNextPage && (
                <div className="mb-load-more-row">
                  <Button
                    type="button"
                    variant="secondary"
                    isLoading={profilesQuery.isFetchingNextPage}
                    onClick={() => void profilesQuery.fetchNextPage()}
                  >
                    {t('Xem thêm')}
                  </Button>
                </div>
              )}
            </div>
          )
        ) : relationshipsQuery.isLoading ? (
          <div className="mb-card" aria-busy="true">
            <span className="visually-hidden">{t('Đang tải danh sách quan hệ')}</span>
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="mb-skeleton-row" aria-hidden="true">
                <span className="mb-skeleton-bar mb-skeleton-bar--med" />
                <div className="mb-skeleton-person">
                  <span className="mb-skeleton-circle" />
                  <span className="mb-skeleton-bar mb-skeleton-bar--name" />
                </div>
                <div className="mb-skeleton-person">
                  <span className="mb-skeleton-circle" />
                  <span className="mb-skeleton-bar mb-skeleton-bar--name" />
                </div>
                <span className="mb-skeleton-bar mb-skeleton-bar--short" />
              </div>
            ))}
          </div>
        ) : activeRelationships.length === 0 ? (
          <FeedEmptyState title={t('Chưa có quan hệ phả hệ nào')} />
        ) : (
          <section className="mb-card" aria-label={t('Danh sách quan hệ')}>
            <table className="mb-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">{t('Loại')}</th>
                  <th scope="col" role="columnheader">{t('Người thứ nhất')}</th>
                  <th scope="col" role="columnheader">{t('Người thứ hai')}</th>
                  <th scope="col" role="columnheader">{t('Ngày cưới')}</th>
                  <th scope="col" role="columnheader">{t('Tình trạng')}</th>
                  <th scope="col" role="columnheader">
                    <span className="visually-hidden">{t('Thao tác')}</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {activeRelationships.map((r) => {
                  const fromProfile = profileById.get(r.fromId);
                  const toProfile = profileById.get(r.toId);
                  const isSpouse = r.type === 'SPOUSE';
                  const stillLoadingProfiles =
                    profilesQuery.isLoading || (hasMoreProfiles && !isFetchMoreProfilesError);
                  const weddingDateText =
                    isSpouse && r.startDate ? formatIsoDateDMY(r.startDate) : null;
                  const hasHiddenSide =
                    fromProfile?.status === 'REMOVED' || toProfile?.status === 'REMOVED';
                  const divorcedText =
                    isSpouse && r.endReason === 'DIVORCED' && !hasHiddenSide
                      ? r.endDate
                        ? t('Đã ly hôn {date}', { date: formatIsoDateDMY(r.endDate) })
                        : t(TREE_SYMBOL_LABELS.divorced)
                      : null;

                  return (
                    <tr key={r.id} role="row">
                      <td role="cell">
                        <span
                          className={`badge ${isSpouse ? 'badge-info' : 'badge-brand'}`}
                        >
                          {isSpouse ? t('Vợ chồng') : t('Cha mẹ và con')}
                        </span>
                      </td>
                      <td role="cell">
                        {fromProfile ? (
                          <PersonCell
                            name={fromProfile.fullName}
                            isAnonymous={fromProfile.status === 'REMOVED'}
                            isDeceased={fromProfile.status === 'DECEASED'}
                            isSelf={Boolean(user?.profileId && fromProfile.id === user.profileId)}
                            onNameClick={() => openFocusDrawer(fromProfile.id)}
                          />
                        ) : stillLoadingProfiles ? (
                          <span
                            className="mb-skeleton-bar mb-skeleton-bar--inline"
                            aria-label={t('Đang tải hồ sơ…')}
                          />
                        ) : (
                          <span className="mb-cell-muted">{t('Chưa tải hồ sơ')}</span>
                        )}
                      </td>
                      <td role="cell">
                        {toProfile ? (
                          <PersonCell
                            name={toProfile.fullName}
                            isAnonymous={toProfile.status === 'REMOVED'}
                            isDeceased={toProfile.status === 'DECEASED'}
                            isSelf={Boolean(user?.profileId && toProfile.id === user.profileId)}
                            onNameClick={() => openFocusDrawer(toProfile.id)}
                          />
                        ) : stillLoadingProfiles ? (
                          <span
                            className="mb-skeleton-bar mb-skeleton-bar--inline"
                            aria-label={t('Đang tải hồ sơ…')}
                          />
                        ) : (
                          <span className="mb-cell-muted">{t('Chưa tải hồ sơ')}</span>
                        )}
                      </td>
                      <td
                        role="cell"
                        className={
                          weddingDateText
                            ? 'mb-cell-muted mb-cell-wedding'
                            : 'mb-cell-muted mb-cell-wedding mb-cell-wedding--empty'
                        }
                        data-label={weddingDateText ? t('Ngày cưới') : undefined}
                      >
                        {weddingDateText ?? '—'}
                      </td>
                      <td
                        role="cell"
                        className={`mb-cell-muted${divorcedText ? '' : ' mb-cell-wedding--empty'}`}
                      >
                        {divorcedText ? (
                          <span className="mb-cell-marital">
                            <TreeSymbol kind="divorced" size={20} />
                            {divorcedText}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td role="cell" className="mb-cell-action">
                        {isSpouse && fromProfile && toProfile && !hasHiddenSide && (
                          <Link
                            to={`/update-requests/new?type=marriage&subject=${encodeURIComponent(r.fromId)}&relationship=${encodeURIComponent(r.id)}`}
                            className="mb-icon-link"
                            aria-label={t('Cập nhật hôn nhân của {first} và {second}', {
                              first: fromProfile.fullName,
                              second: toProfile.fullName,
                            })}
                            title={t('Cập nhật hôn nhân')}
                          >
                            <Pencil size={18} aria-hidden="true" />
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </div>

      <ProfileDetailDrawer
        profileId={focusProfileId}
        onClose={closeFocusDrawer}
        onNavigateProfile={openFocusDrawer}
      />
    </div>
  );
}
