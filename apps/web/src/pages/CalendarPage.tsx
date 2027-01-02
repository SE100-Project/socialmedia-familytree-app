import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ChevronLeft, ChevronRight, Ellipsis, Flame, ListFilter } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  buildMonthGrid,
  MAX_MONTH,
  MIN_MONTH,
  monthTitle,
  parseMonthParam,
  shiftMonth,
  tetInRange,
  toCalendarItems,
  toneLabel,
  YEAR_DAYS,
} from '../components/calendar/calendar-model';
import { CalendarError, EventList } from '../components/calendar/EventList';
import { MonthGrid } from '../components/calendar/MonthGrid';
import { BirthdaysCard } from '../components/calendar/BirthdaysCard';
import { UpcomingCard } from '../components/calendar/UpcomingCard';
import { YearRing } from '../components/calendar/YearRing';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  useToast,
} from '../components/ui';
import { getTodayVietnamDateKey } from '../lib/date';
import {
  EVENT_QUERY_KEYS,
  eventsApi,
  invalidateEvents,
  type EventFilters,
  type EventKind,
  type EventScope,
} from '../lib/events-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { addDays } from '../lib/lunar';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { useMyProfile } from '../lib/use-my-profile';
import '../components/calendar/calendar.css';

const VIEWS = [
  { value: 'year', label: 'Vòng năm' },
  { value: 'month', label: 'Tháng' },
  { value: 'list', label: 'Danh sách' },
] as const;
type CalendarView = (typeof VIEWS)[number]['value'];

const KINDS: EventKind[] = ['LICH_GIO', 'SU_KIEN_THUONG'];
const SCOPES: { value: EventScope | undefined; label: string }[] = [
  { value: undefined, label: 'Toàn họ và chi' },
  { value: 'TOAN_HO', label: 'Chỉ toàn họ' },
  { value: 'TRONG_CHI', label: 'Chỉ trong chi' },
];

export function CalendarPage() {
  const t = useT();
  const { user } = useMe();
  const { data: profile } = useMyProfile();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = getTodayVietnamDateKey();

  const clanHead = isClanHead(user);
  const managedBranchIds = getManagedBranchIds(user);
  const isManager = clanHead || managedBranchIds.length > 0;

  const viewParam = searchParams.get('view');
  const view: CalendarView = VIEWS.find((v) => v.value === viewParam)?.value ?? 'year';
  const month = parseMonthParam(searchParams.get('month'), today);
  const filters: EventFilters = {
    kind: KINDS.find((kind) => kind === searchParams.get('kind')),
    scope: SCOPES.find((s) => s.value && s.value === searchParams.get('scope'))?.value,
    includeCancelled: (isManager && searchParams.get('cancelled') === '1') || undefined,
  };

  const setParam = (name: string, value: string | undefined, replace = true) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace },
    );

  return (
    <div className="page-container">
      <div className="cal-page">
        <header className="cal-head">
          <div className="cal-head-top">
            <h1 className="cal-title">{t('Lịch họ')}</h1>
            {isManager && <ManagerActions branchIds={clanHead ? [undefined] : managedBranchIds} />}
          </div>
          <div className="cal-head-bar">
            <div className="cal-views" role="group" aria-label={t('Dạng xem')}>
              {VIEWS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  className="cal-pill"
                  aria-pressed={view === value}
                  onClick={() => setParam('view', value === 'year' ? undefined : value, false)}
                >
                  {t(label)}
                </button>
              ))}
            </div>
            {view === 'year' && <Legend />}
            {view === 'month' && (
              <MonthNav
                month={month}
                today={today}
                onChange={(next) =>
                  setParam('month', next === today.slice(0, 7) ? undefined : next)
                }
              />
            )}
            {view === 'list' && (
              <ListFilterMenu
                filters={filters}
                hasBranch={isManager || Boolean(profile?.branchId)}
                isManager={isManager}
                onChange={setParam}
              />
            )}
          </div>
        </header>

        {view === 'year' && <YearView today={today} />}
        {view === 'month' && <MonthView month={month} today={today} />}
        {view === 'list' && <EventList today={today} filters={filters} />}
      </div>
    </div>
  );
}

function YearView({ today }: { today: string }) {
  const t = useT();
  const range = { from: today, to: addDays(today, YEAR_DAYS - 1) };
  const query = useQuery({
    queryKey: EVENT_QUERY_KEYS.range(range),
    queryFn: ({ signal }) => eventsApi.listEvents(range, signal),
    staleTime: 60_000,
  });
  const items = useMemo(
    () => toCalendarItems(query.data ?? [], tetInRange(range.from, range.to)),
    [query.data, range.from, range.to],
  );

  if (query.isError && !query.data) {
    return (
      <CalendarError
        message={translateServerMessage(t, query.error.message)}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <div className="cal-year">
      <section className="cal-ring-card" aria-busy={query.isLoading}>
        {query.isLoading ? (
          <div className="cal-ring">
            <span className="cal-ring-skel" aria-hidden="true" />
          </div>
        ) : (
          <YearRing items={items} today={today} />
        )}
      </section>
      <div className="stack-md">
        <UpcomingCard items={items} today={today} isLoading={query.isLoading} />
        <BirthdaysCard today={today} />
      </div>
    </div>
  );
}

function MonthView({ month, today }: { month: string; today: string }) {
  const t = useT();
  const target = useMemo(() => buildMonthGrid(month, today), [month, today]);
  const { from, to } = target;
  const query = useQuery({
    queryKey: EVENT_QUERY_KEYS.range({ from, to }),
    queryFn: async ({ signal }) => ({
      grid: target,
      events: await eventsApi.listEvents({ from, to }, signal),
    }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const items = useMemo(() => (query.data ? toCalendarItems(query.data.events) : []), [query.data]);

  if (query.isError && !query.data) {
    return (
      <CalendarError
        message={translateServerMessage(t, query.error.message)}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <MonthGrid
      grid={query.data?.grid ?? target}
      items={items}
      isUpdating={query.isLoading || query.isPlaceholderData}
    />
  );
}

function Legend() {
  const t = useT();
  return (
    <ul className="cal-legend">
      {(['LICH_GIO', 'SU_KIEN_THUONG', 'TET'] as const).map((tone) => (
        <li key={tone}>
          <span className={`cal-mini-dot cal-tone-${tone}`} aria-hidden="true" />
          {toneLabel(t, tone)}
        </li>
      ))}
    </ul>
  );
}

function MonthNav({
  month,
  today,
  onChange,
}: {
  month: string;
  today: string;
  onChange: (month: string) => void;
}) {
  const t = useT();
  return (
    <div className="cal-month-nav">
      <button
        type="button"
        className="cal-icon-btn"
        aria-label={t('Tháng trước')}
        disabled={month <= MIN_MONTH}
        onClick={() => onChange(shiftMonth(month, -1))}
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <span className="cal-month-label" aria-live="polite">
        {monthTitle(t, month)}
      </span>
      <button
        type="button"
        className="cal-icon-btn"
        aria-label={t('Tháng sau')}
        disabled={month >= MAX_MONTH}
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight size={20} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--md"
        onClick={() => onChange(today.slice(0, 7))}
      >
        {t('Hôm nay')}
      </button>
    </div>
  );
}

function ListFilterMenu({
  filters,
  hasBranch,
  isManager,
  onChange,
}: {
  filters: EventFilters;
  hasBranch: boolean;
  isManager: boolean;
  onChange: (name: string, value: string | undefined) => void;
}) {
  const t = useT();
  const kindLabel = (kind?: EventKind) => (kind ? toneLabel(t, kind) : t('Mọi loại sự kiện'));
  const scope = SCOPES.find((s) => s.value === filters.scope);
  const label = [
    kindLabel(filters.kind),
    filters.scope && scope ? t(scope.label).toLocaleLowerCase() : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <DropdownMenu
      label={t('Lọc sự kiện')}
      align="end"
      trigger={(props) => (
        <button type="button" {...props} className="ui-btn ui-btn--secondary ui-btn--md">
          <ListFilter size={18} aria-hidden="true" />
          <span>{label}</span>
        </button>
      )}
    >
      {[undefined, ...KINDS].map((kind) => (
        <DropdownMenuRadioItem
          key={kind ?? 'all'}
          checked={filters.kind === kind}
          onSelect={() => onChange('kind', kind)}
        >
          {kindLabel(kind)}
        </DropdownMenuRadioItem>
      ))}
      {hasBranch && <DropdownMenuSeparator />}
      {hasBranch &&
        SCOPES.map(({ value, label: scopeLabel }) => (
          <DropdownMenuRadioItem
            key={scopeLabel}
            checked={filters.scope === value}
            onSelect={() => onChange('scope', value)}
          >
            {t(scopeLabel)}
          </DropdownMenuRadioItem>
        ))}
      {isManager && <DropdownMenuSeparator />}
      {isManager && (
        <DropdownMenuCheckboxItem
          checked={Boolean(filters.includeCancelled)}
          onSelect={() => onChange('cancelled', filters.includeCancelled ? undefined : '1')}
        >
          {t('Hiện sự kiện đã hủy')}
        </DropdownMenuCheckboxItem>
      )}
    </DropdownMenu>
  );
}

function ManagerActions({ branchIds }: { branchIds: (string | undefined)[] }) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const sync = useMutation({
    // Trưởng nhiều chi: máy chủ chỉ nhận từng chi một.
    mutationFn: async () => {
      let created = 0;
      for (const branchId of branchIds) {
        created += (await eventsApi.syncMemorials(branchId)).createdCount;
      }
      return created;
    },
    onSuccess: (count) =>
      toast.show(
        count > 0 ? 'success' : 'info',
        count > 0 ? t('Đã thêm {count} ngày giỗ', { count }) : t('Không có ngày giỗ mới'),
      ),
    onError: (error) => toast.show('error', translateServerMessage(t, error.message)),
    onSettled: () => invalidateEvents(queryClient),
  });

  return (
    <div className="cal-actions">
      <Link to="/calendar/new" className="ui-btn ui-btn--primary ui-btn--md cal-compact-btn">
        <CalendarPlus size={18} aria-hidden="true" />
        <span className="cal-compact-label">{t('Tạo sự kiện')}</span>
      </Link>
      <DropdownMenu
        label={t('Thao tác khác')}
        align="end"
        trigger={(props) => (
          <button
            type="button"
            {...props}
            className="cal-icon-btn cal-icon-btn--boxed"
            aria-label={t('Thao tác khác')}
            disabled={sync.isPending}
          >
            <Ellipsis size={20} aria-hidden="true" />
          </button>
        )}
      >
        <DropdownMenuItem
          icon={<Flame size={20} aria-hidden="true" />}
          onSelect={() => sync.mutate()}
        >
          {t('Thêm ngày giỗ từ hồ sơ')}
        </DropdownMenuItem>
      </DropdownMenu>
    </div>
  );
}
