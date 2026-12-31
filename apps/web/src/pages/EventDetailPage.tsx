import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, CalendarX2, Ellipsis, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import {
  eventTitle,
  fallbackText,
  formatFullDate,
  lunarDayText,
  lunarFullText,
} from '../components/calendar/calendar-model';
import { CancelEventDialog } from '../components/calendar/CancelEventDialog';
import { pickOccurrence } from '../components/calendar/event-form';
import { EventDateTile } from '../components/calendar/EventDateTile';
import { CalendarError } from '../components/calendar/EventList';
import { downloadEventIcs } from '../components/calendar/ics';
import { Avatar, DropdownMenu, DropdownMenuItem, HelpTip } from '../components/ui';
import { ApiError } from '../lib/api';
import { EVENT_QUERY_KEYS, eventsApi, type EventDetail } from '../lib/events-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import type { OccurrenceDate } from '../lib/lunar';
import { profileDetailApi } from '../lib/profile-detail-api';
import { getInitials } from '../lib/text';
import '../components/calendar/calendar.css';

const isDenied = (error: unknown, ...statuses: number[]) =>
  error instanceof ApiError && statuses.includes(error.status);

export function EventDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const t = useT();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const backTo = from?.startsWith('/calendar') ? from : '/calendar';

  const query = useQuery({
    queryKey: EVENT_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => eventsApi.getEvent(id, signal),
    retry: (count, error) => count < 1 && !isDenied(error, 400, 403, 404),
  });
  const event = query.data;

  if (!event && query.isError) {
    // 400 là mã sự kiện sai định dạng trên đường dẫn.
    if (isDenied(query.error, 400, 403, 404)) {
      return (
        <div className="page-container">
          <section className="cal-card cal-missing">
            <CalendarX2 size={40} aria-hidden="true" />
            <h1 className="cal-title">
              {isDenied(query.error, 403)
                ? t('Sự kiện này dành cho chi khác')
                : t('Không tìm thấy sự kiện')}
            </h1>
            <Link to="/calendar" className="ui-btn ui-btn--primary ui-btn--md">
              {t('Về Lịch họ')}
            </Link>
          </section>
        </div>
      );
    }
    return (
      <div className="page-container">
        <div className="cal-page">
          <BackLink to={backTo} />
          <CalendarError
            message={translateServerMessage(t, query.error.message)}
            onRetry={() => void query.refetch()}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="cal-page">
        {event ? (
          <EventDetailContent
            event={event}
            occurrence={pickOccurrence(event, searchParams.get('date'))}
            backTo={backTo}
          />
        ) : (
          <>
            <BackLink to={backTo} />
            <div aria-busy="true" className="cal-page">
              <span className="cal-skel cal-skel--heading" />
              <span className="cal-skel cal-skel--hero" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function BackLink({ to }: { to: string }) {
  const t = useT();
  return (
    <Link to={to} className="cal-back">
      <ArrowLeft size={18} aria-hidden="true" />
      <span className="cal-back-label">{t('Lịch họ')}</span>
    </Link>
  );
}

function EventDetailContent({
  event,
  occurrence,
  backTo,
}: {
  event: EventDetail;
  occurrence: OccurrenceDate | null;
  backTo: string;
}) {
  const t = useT();
  const [cancelling, setCancelling] = useState(false);
  const title = eventTitle(t, event);
  const active = !event.cancelled;
  const later = event.recurringYearly
    ? event.upcomingOccurrences.filter((item) => item.solarDate !== occurrence?.solarDate)
    : [];
  const hasAside = Boolean(event.sourceProfileId) || later.length > 0;

  return (
    <>
      <header className="cal-detail-head">
        <BackLink to={backTo} />
        <h1 className="cal-title">{title}</h1>
        {active && event.canManage && (
          <div className="cal-actions">
            <Link
              to={`/calendar/events/${encodeURIComponent(event.id)}/edit`}
              state={{ from: backTo }}
              className="ui-btn ui-btn--secondary ui-btn--md cal-compact-btn"
            >
              <Pencil size={16} aria-hidden="true" />
              <span className="cal-compact-label">{t('Sửa')}</span>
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
                >
                  <Ellipsis size={20} aria-hidden="true" />
                </button>
              )}
            >
              <DropdownMenuItem
                tone="danger"
                icon={<CalendarX2 size={20} aria-hidden="true" />}
                onSelect={() => setCancelling(true)}
              >
                {t('Hủy sự kiện')}
              </DropdownMenuItem>
            </DropdownMenu>
          </div>
        )}
      </header>

      {!active && (
        <div className="alert alert-error" role="status">
          {t('Sự kiện này đã hủy')}
        </div>
      )}

      <div className={`cal-detail${hasAside ? ' has-aside' : ''}`}>
        <div className="cal-detail-main">
          <section className="cal-hero" aria-label={t('Thời gian và địa điểm')}>
            {occurrence && <EventDateTile date={occurrence.solarDate} long />}
            <div className="cal-hero-copy">
              {occurrence ? (
                <>
                  <div className="cal-hero-date">
                    <p>{formatFullDate(t, occurrence.solarDate)}</p>
                    {occurrence.fallbackRule && (
                      <HelpTip label={t('Vì sao lấy ngày này')}>
                        {fallbackText(t, occurrence.fallbackRule)}
                      </HelpTip>
                    )}
                  </div>
                  <p className="cal-hero-lunar">{lunarFullText(t, occurrence.lunarDate)}</p>
                </>
              ) : (
                <p className="cal-hero-lunar">{t('Chưa có lần tới')}</p>
              )}
              {event.recurringYearly && (
                <p>
                  {event.calendar === 'LUNAR'
                    ? t('Hằng năm theo lịch âm')
                    : t('Hằng năm theo lịch dương')}
                </p>
              )}
              {event.location && <p>{event.location}</p>}
              <p>{event.branchName ?? t('Toàn họ')}</p>
              {active && occurrence && (
                <button
                  type="button"
                  className="cal-hero-btn"
                  onClick={() =>
                    downloadEventIcs({
                      id: event.id,
                      date: occurrence.solarDate,
                      title,
                      location: event.location,
                      description: event.description,
                    })
                  }
                >
                  <CalendarPlus size={18} aria-hidden="true" />
                  <span>{t('Thêm vào lịch máy')}</span>
                </button>
              )}
            </div>
          </section>

          {event.description && (
            <section className="cal-card">
              <h2 className="cal-card-title">{t('Nội dung')}</h2>
              <p className="cal-text cal-text--pre">{event.description}</p>
            </section>
          )}
        </div>

        {hasAside && (
          <aside className="cal-detail-aside">
            {event.sourceProfileId && (
              <RememberedPerson id={event.sourceProfileId} name={event.sourceProfileName ?? ''} />
            )}
            {later.length > 0 && (
              <section className="cal-card">
                <h2 className="cal-card-title">{t('Các lần tới')}</h2>
                <ul className="cal-rows">
                  {later.map((item) => (
                    <li key={item.solarDate} className="cal-row">
                      <div className="cal-row-body">
                        <span className="cal-row-copy">
                          <span className="cal-row-title">{formatFullDate(t, item.solarDate)}</span>
                          <span className="cal-row-sub">{lunarDayText(t, item.lunarDate)}</span>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </aside>
        )}
      </div>

      {cancelling && (
        <CancelEventDialog
          event={{ id: event.id, title, recurringYearly: event.recurringYearly }}
          onClose={() => setCancelling(false)}
        />
      )}
    </>
  );
}

function RememberedPerson({ id, name }: { id: string; name: string }) {
  const t = useT();
  // Máy chủ trả đúng tên này khi hồ sơ đã gỡ; lúc đó không còn gì để mở.
  const removed = name === 'Khuyết danh';
  const { data: profile } = useQuery({
    queryKey: ['profile-detail', 'event', id],
    queryFn: () => profileDetailApi.getProfileDetail(id),
    enabled: !removed,
    retry: false,
    staleTime: 60_000,
  });
  const years = [profile?.birthDate, profile?.deathDate].map((date) => date?.slice(0, 4));
  const subtitle = [
    years[0] && years[1]
      ? t('{birth} đến {death}', { birth: years[0], death: years[1] })
      : years[1]
        ? t('Mất năm {year}', { year: years[1] })
        : null,
    profile?.generation != null ? t('đời {generation}', { generation: profile.generation }) : null,
  ].filter(Boolean);

  return (
    <section className="cal-card">
      <h2 className="cal-card-title">{t('Người được tưởng nhớ')}</h2>
      <div className="cal-person">
        <Avatar
          src={profile?.portraitUrl ?? null}
          fallbackText={removed ? '?' : getInitials(name)}
          size={48}
          className="cal-person-avatar"
          decorative
        />
        <div className="cal-row-copy">
          <span className="cal-row-title">{removed ? t('Khuyết danh') : name}</span>
          {subtitle.length > 0 && <span className="cal-row-sub">{subtitle.join(', ')}</span>}
        </div>
      </div>
      {!removed && (
        <Link
          to={`/profile/${encodeURIComponent(id)}`}
          className="ui-btn ui-btn--secondary ui-btn--sm"
        >
          {t('Xem hồ sơ')}
        </Link>
      )}
    </section>
  );
}
