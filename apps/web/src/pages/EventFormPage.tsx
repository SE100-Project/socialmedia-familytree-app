import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { eventSubtitle, eventTitle, lunarDayText } from '../components/calendar/calendar-model';
import { CancelEventDialog } from '../components/calendar/CancelEventDialog';
import {
  CLAN_TARGET,
  eventToFormValues,
  makeEventDefaults,
  previewOccurrence,
  readDateAnyYear,
  toCreatePayload,
  toUpdatePayload,
  validateDate,
  validateEventForm,
  type EventFormErrors,
  type EventFormValues,
} from '../components/calendar/event-form';
import { EventDateField } from '../components/calendar/EventDateField';
import { EventDateTile } from '../components/calendar/EventDateTile';
import { CalendarError } from '../components/calendar/EventList';
import { Button, Dialog, FormField, HelpTip, Input, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import { getTodayVietnamDateKey } from '../lib/date';
import {
  EVENT_QUERY_KEYS,
  eventsApi,
  invalidateEvents,
  type EventDetail,
  type EventView,
} from '../lib/events-api';
import { fetchAllBranches } from '../lib/genealogy-api';
import { useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import '../components/calendar/calendar.css';

const eventPath = (id: string) => `/calendar/events/${encodeURIComponent(id)}`;

export function EventFormPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useMe();
  const t = useT();
  const isManager = isClanHead(user) || getManagedBranchIds(user).length > 0;

  const eventQuery = useQuery({
    queryKey: EVENT_QUERY_KEYS.detail(id ?? ''),
    queryFn: ({ signal }) => eventsApi.getEvent(id!, signal),
    enabled: isManager && Boolean(id),
  });
  const event = eventQuery.data;

  if (!isManager) return <Navigate to="/calendar" replace />;
  if (!id) return <EventForm event={null} />;
  if (event) {
    return event.canManage && !event.cancelled ? (
      <EventForm key={event.id} event={event} />
    ) : (
      <Navigate to={eventPath(id)} replace />
    );
  }
  if (eventQuery.isError) {
    const status = eventQuery.error instanceof ApiError ? eventQuery.error.status : 0;
    // Trang chi tiết đã có sẵn câu báo cho sự kiện không có hoặc của chi khác.
    if ([400, 403, 404].includes(status)) return <Navigate to={eventPath(id)} replace />;
    return (
      <div className="page-container">
        <CalendarError
          message={translateServerMessage(t, eventQuery.error.message)}
          onRetry={() => void eventQuery.refetch()}
        />
      </div>
    );
  }
  return (
    <div className="page-container">
      <div className="cal-page" aria-busy="true">
        <span className="cal-skel cal-skel--heading" />
        <span className="cal-skel cal-skel--hero" />
      </div>
    </div>
  );
}

function EventForm({ event }: { event: EventDetail | null }) {
  const t = useT();
  const { user } = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const today = getTodayVietnamDateKey();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const from = (location.state as { from?: string } | null)?.from;
  const backTo = event ? eventPath(event.id) : from?.startsWith('/calendar') ? from : '/calendar';

  const [baseline] = useState<EventFormValues>(() =>
    event
      ? eventToFormValues(event)
      : makeEventDefaults(
          clanHead ? CLAN_TARGET : managedBranchIds.length === 1 ? managedBranchIds[0] : '',
          searchParams.get('date'),
        ),
  );
  const [values, setValues] = useState(baseline);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [leaving, setLeaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const alertRef = useRef<HTMLDivElement | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches', 'event-form'],
    queryFn: () => fetchAllBranches(),
    staleTime: 60_000,
  });
  const branches = (branchesQuery.data ?? []).filter(
    (branch) => clanHead || managedBranchIds.includes(branch.id),
  );

  const isMemorial = Boolean(event?.sourceProfileId);
  const isDirty = JSON.stringify(values) !== JSON.stringify(baseline);

  const mutation = useMutation({
    mutationFn: (): Promise<EventView> => {
      if (!event) return eventsApi.createEvent(toCreatePayload(values));
      const payload = toUpdatePayload(baseline, values);
      return Object.keys(payload).length > 0
        ? eventsApi.updateEvent(event.id, payload)
        : Promise.resolve(event);
    },
    onSuccess: (saved) => {
      toast.show('success', event ? t('Đã lưu sự kiện') : t('Đã tạo sự kiện'));
      void invalidateEvents(queryClient);
      navigate(eventPath(saved.id), { replace: true });
    },
  });

  useEffect(() => {
    if (mutation.isError) alertRef.current?.focus();
  }, [mutation.isError]);

  const change = (patch: Partial<EventFormValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch) as (keyof EventFormErrors)[]) delete next[key];
      if (patch.recurringYearly !== undefined) delete next.date;
      return next;
    });
  };

  const handleBack = () => {
    if (mutation.isPending) return;
    if (isDirty) setLeaving(true);
    else navigate(backTo);
  };

  const handleSubmit = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    if (mutation.isPending) return;
    const found = validateEventForm(t, values);
    if (isMemorial) delete found.date;
    setErrors(found);
    const first = (['title', 'target', 'date'] as const).find((key) => found[key]);
    if (first) {
      document.getElementById(`event-${first}`)?.focus();
      return;
    }
    mutation.mutate();
  };

  const branchName =
    branches.find((branch) => branch.id === values.target)?.name ?? event?.branchName ?? '';
  const canPickTarget = clanHead || managedBranchIds.length > 1;
  const targetError =
    errors.target ?? (branchesQuery.isError ? t('Không tải được danh sách chi') : undefined);

  return (
    <div className="page-container">
      <div className="cal-page">
        <header className="cal-detail-head">
          <button
            type="button"
            className="cal-back"
            disabled={mutation.isPending}
            onClick={handleBack}
          >
            <ArrowLeft size={18} aria-hidden="true" />
            <span className="cal-back-label">{event ? t('Sự kiện') : t('Lịch họ')}</span>
          </button>
          <h1 className="cal-title">{event ? t('Sửa sự kiện') : t('Tạo sự kiện')}</h1>
        </header>

        <div className="cal-detail has-aside">
          <form className="cal-card cal-form" noValidate onSubmit={handleSubmit}>
            {mutation.isError && (
              <div ref={alertRef} tabIndex={-1} className="alert alert-error" role="alert">
                {translateServerMessage(t, mutation.error.message)}
              </div>
            )}

            <FormField
              label={t('Tên sự kiện')}
              htmlFor="event-title"
              errorId="event-title-error"
              required
              error={errors.title}
            >
              <Input
                id="event-title"
                maxLength={300}
                value={values.title}
                hasError={Boolean(errors.title)}
                aria-describedby={errors.title ? 'event-title-error' : undefined}
                onChange={(e) => change({ title: e.target.value })}
              />
            </FormField>

            {canPickTarget ? (
              <FormField
                label={t('Dành cho')}
                htmlFor="event-target"
                errorId="event-target-error"
                required
                error={targetError}
              >
                <select
                  id="event-target"
                  className={`select-input${targetError ? ' has-error' : ''}`}
                  value={values.target}
                  aria-invalid={Boolean(targetError)}
                  aria-describedby={targetError ? 'event-target-error' : undefined}
                  onChange={(e) => change({ target: e.target.value })}
                >
                  {clanHead ? (
                    <option value={CLAN_TARGET}>{t('Toàn họ')}</option>
                  ) : (
                    <option value="">{t('Chọn chi')}</option>
                  )}
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                  {event?.branchId && !branches.some((b) => b.id === event.branchId) && (
                    <option value={event.branchId}>{event.branchName}</option>
                  )}
                </select>
              </FormField>
            ) : (
              <StaticField label={t('Dành cho')}>{branchName}</StaticField>
            )}

            {isMemorial ? (
              <StaticField
                label={t('Ngày')}
                help={{
                  label: t('Vì sao không đổi được ngày'),
                  text: t('Ngày giỗ lấy từ ngày mất trong hồ sơ. Muốn đổi thì sửa hồ sơ.'),
                }}
              >
                <MemorialDate values={values} />
              </StaticField>
            ) : (
              <>
                <FormField
                  label={t('Ngày')}
                  htmlFor="event-date"
                  errorId="event-date-error"
                  required
                  error={errors.date}
                >
                  <EventDateField
                    id="event-date"
                    errorId="event-date-error"
                    value={values.date}
                    error={errors.date}
                    onChange={(date) => change({ date })}
                  />
                </FormField>
                <FormField label={t('Lặp lại')} htmlFor="event-repeat">
                  <select
                    id="event-repeat"
                    className="select-input"
                    value={values.recurringYearly ? 'yearly' : 'once'}
                    onChange={(e) => change({ recurringYearly: e.target.value === 'yearly' })}
                  >
                    <option value="once">{t('Không lặp')}</option>
                    <option value="yearly">{t('Hằng năm')}</option>
                  </select>
                </FormField>
              </>
            )}

            <FormField label={t('Địa điểm')} htmlFor="event-location">
              <Input
                id="event-location"
                maxLength={300}
                value={values.location}
                onChange={(e) => change({ location: e.target.value })}
              />
            </FormField>

            <FormField label={t('Nội dung')} htmlFor="event-description">
              <textarea
                id="event-description"
                className="ui-input"
                rows={5}
                maxLength={2000}
                value={values.description}
                onChange={(e) => change({ description: e.target.value })}
              />
            </FormField>

            <div className="cal-form-actions">
              {event && (
                <Button
                  variant="secondary"
                  className="cal-btn-danger"
                  disabled={mutation.isPending}
                  onClick={() => setCancelling(true)}
                >
                  {t('Hủy sự kiện')}
                </Button>
              )}
              <Button variant="secondary" disabled={mutation.isPending} onClick={handleBack}>
                {t('Hủy bỏ')}
              </Button>
              <Button type="submit" isLoading={mutation.isPending}>
                {event ? t('Lưu thay đổi') : t('Tạo sự kiện')}
              </Button>
            </div>
          </form>

          <aside className="cal-detail-aside">
            <section className="cal-card">
              <h2 className="cal-card-title">{t('Mọi người sẽ thấy')}</h2>
              <EventPreview values={values} today={today} isMemorial={isMemorial} />
            </section>
          </aside>
        </div>
      </div>

      <Dialog
        isOpen={leaving}
        onClose={() => setLeaving(false)}
        title={t('Bỏ những thay đổi chưa lưu?')}
        mobile="card"
        footer={
          <div className="cal-dialog-actions">
            <Button variant="secondary" onClick={() => setLeaving(false)}>
              {t('Ở lại')}
            </Button>
            <Button variant="danger" onClick={() => navigate(backTo)}>
              {t('Rời trang')}
            </Button>
          </div>
        }
      >
        <p className="cal-text">
          {t('Nội dung bạn đã nhập sẽ không được lưu nếu rời khỏi trang này.')}
        </p>
      </Dialog>

      {event && cancelling && (
        <CancelEventDialog
          event={{ ...event, title: eventTitle(t, event) }}
          onClose={() => setCancelling(false)}
          onCancelled={() => navigate(eventPath(event.id), { replace: true })}
        />
      )}
    </div>
  );
}

function StaticField({
  label,
  help,
  children,
}: {
  label: string;
  help?: { label: string; text: string };
  children: ReactNode;
}) {
  return (
    <div className="ui-field">
      <div className="htip-label-row">
        <span className="ui-field-label">{label}</span>
        {help && <HelpTip label={help.label}>{help.text}</HelpTip>}
      </div>
      <p className="cal-static">{children}</p>
    </div>
  );
}

function MemorialDate({ values }: { values: EventFormValues }) {
  const t = useT();
  const date = readDateAnyYear(values.date);
  if (!date) return null;
  return (
    <>
      {date.calendar === 'LUNAR'
        ? t('{day}, hằng năm', { day: lunarDayText(t, date) })
        : t('{day}/{month} dương lịch, hằng năm', { day: date.day, month: date.month })}
    </>
  );
}

function EventPreview({
  values,
  today,
  isMemorial,
}: {
  values: EventFormValues;
  today: string;
  isMemorial: boolean;
}) {
  const t = useT();
  const valid = isMemorial || !validateDate(t, values.date, values.recurringYearly);
  const occurrence = valid ? previewOccurrence(values.date, values.recurringYearly, today) : null;
  const location = values.location.trim() || null;
  return (
    <div className="cal-row-body">
      <EventDateTile date={occurrence?.solarDate ?? null} />
      <span className="cal-row-copy">
        <span className="cal-row-title">{values.title.trim() || t('Tên sự kiện')}</span>
        <span className="cal-row-sub">
          {occurrence ? eventSubtitle(t, occurrence.lunarDate, location) : location}
        </span>
      </span>
    </div>
  );
}
