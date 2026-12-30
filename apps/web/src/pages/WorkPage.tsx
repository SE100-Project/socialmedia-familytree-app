import { ArrowDownNarrowWide, ArrowDownWideNarrow, CloudOff } from 'lucide-react';
import { useMemo } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { FeedEmptyState } from '../components/feed/FeedStates';
import { useRequestLookups } from '../components/genealogy/requests/use-request-lookups';
import '../components/genealogy/requests/requests.css';
import { Button } from '../components/ui';
import { useWorkQueue } from '../components/work/use-work-queue';
import {
  buildWorkItems,
  countWork,
  formatWorkCount,
  sortWorkItems,
  WORK_GROUP_LABELS,
  WORK_GROUPS,
  type WorkGroup,
} from '../components/work/work-queue';
import { WorkItemRow } from '../components/work/WorkItemRow';
import { WorkSideCards } from '../components/work/WorkSideCards';
import '../components/work/work.css';
import { getTodayVietnamDateKey } from '../lib/date';
import { useLanguage, useT } from '../lib/i18n';
import { getDefaultRouteForUser, isClanHead, useMe } from '../lib/me';

export function WorkPage() {
  const { user } = useMe();
  const queue = useWorkQueue();
  if (!user) return null;
  if (!queue.isReviewer) return <Navigate to={getDefaultRouteForUser(user)} replace />;
  return <WorkBoard queue={queue} isClanHead={isClanHead(user)} />;
}

function WorkBoard({
  queue,
  isClanHead: clanHead,
}: {
  queue: ReturnType<typeof useWorkQueue>;
  isClanHead: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = getTodayVietnamDateKey();
  const { queries, sources } = queue;
  const { profileById, branchNameById } = useRequestLookups();

  const group = WORK_GROUPS.find((value) => value === searchParams.get('type'));
  const newestFirst = searchParams.get('sort') === 'newest';
  const setParam = (name: string, value: string | undefined) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );

  const allItems = useMemo(
    () => buildWorkItems(sources, { t, language, profileById, branchNameById }),
    [sources, t, language, profileById, branchNameById],
  );
  const items = sortWorkItems(
    group ? allItems.filter((item) => item.group === group) : allItems,
    newestFirst ? 'newest' : 'oldest',
  );
  const shownGroups = group ? [group] : WORK_GROUPS;
  const failed = shownGroups.filter((key) => queries[key].isError && !queries[key].data);
  const isLoading = shownGroups.some((key) => queries[key].isLoading);
  const total = countWork(sources);
  const chips = WORK_GROUPS.filter(
    (key) => key === group || allItems.some((item) => item.group === key),
  );

  const chip = (key: WorkGroup | undefined, label: string, count: string) => (
    <button
      key={key ?? 'all'}
      type="button"
      className="cal-pill wk-chip"
      aria-pressed={group === key}
      onClick={() => setParam('type', key)}
    >
      {label} <span className="wk-chip-count">{count}</span>
    </button>
  );

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <h1 className="rq-title">{t('Bàn việc')}</h1>
      </header>
      <div className="wk-bar">
        <div className="wk-chips" role="group" aria-label={t('Lọc theo loại việc')}>
          {chip(undefined, t('Tất cả'), formatWorkCount(total))}
          {chips.map((key) =>
            chip(key, t(WORK_GROUP_LABELS[key]), formatWorkCount(countWork(sources, key))),
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          className="wk-sort"
          onClick={() => setParam('sort', newestFirst ? undefined : 'newest')}
        >
          {newestFirst ? (
            <ArrowDownWideNarrow size={18} aria-hidden="true" />
          ) : (
            <ArrowDownNarrowWide size={18} aria-hidden="true" />
          )}
          {newestFirst ? t('Việc mới nhất trước') : t('Việc cũ nhất trước')}
        </Button>
      </div>

      <div className="wk-columns">
        <div className="rq-col-main">
          {failed.map((key) => (
            <div key={key} role="alert" className="wk-failed">
              <CloudOff size={20} aria-hidden="true" />
              <span>
                {t('Chưa tải được việc {group}', { group: t(WORK_GROUP_LABELS[key]).toLowerCase() })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={queries[key].isFetching}
                onClick={() => void queries[key].refetch()}
              >
                {t('Thử lại')}
              </Button>
            </div>
          ))}
          {items.length > 0 ? (
            <section className="rq-card wk-card" aria-labelledby="work-list-title">
              <h2 id="work-list-title" className="rq-card-title">
                {t('Cần bạn xử lý')}
              </h2>
              <ul className="wk-list">
                {items.map((item) => (
                  <WorkItemRow key={`${item.group}-${item.id}`} item={item} today={today} />
                ))}
              </ul>
            </section>
          ) : isLoading ? (
            <WorkSkeleton />
          ) : (
            failed.length === 0 && <FeedEmptyState title={t('Không còn việc nào chờ bạn')} />
          )}
        </div>
        <WorkSideCards today={today} isClanHead={clanHead} />
      </div>
    </div>
  );
}

function WorkSkeleton() {
  const t = useT();
  return (
    <div className="rq-card" aria-busy="true">
      <span className="visually-hidden">{t('Đang tải việc cần xử lý')}</span>
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className="rq-skeleton-row" aria-hidden="true">
          <div className="rq-skeleton-main">
            <span className="rq-skeleton-box" />
            <div className="rq-skeleton-lines">
              <span className="rq-skeleton-bar rq-skeleton-bar--title" />
              <span className="rq-skeleton-bar rq-skeleton-bar--sub" />
            </div>
          </div>
          <span className="rq-skeleton-bar rq-skeleton-bar--badge" />
        </div>
      ))}
    </div>
  );
}
