import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { CalendarFallbackRule, CalendarType, LunarDate, OccurrenceDate } from './lunar';

export type EventScope = 'TOAN_HO' | 'TRONG_CHI';
export type EventKind = 'LICH_GIO' | 'SU_KIEN_THUONG';

export interface LunarDateInfo extends LunarDate {
  label: string;
  fullLabel: string;
}

/** Một kỳ diễn ra: sự kiện hằng năm có thể xuất hiện nhiều lần với `occurrenceDate` khác nhau. */
export interface EventView {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: EventScope;
  kind: EventKind;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  originalDateLabel: string;
  solarDate: string | null;
  occurrenceDate: string | null;
  lunarDate: LunarDateInfo | null;
  recurringYearly: boolean;
  sourceProfileId: string | null;
  sourceProfileName: string | null;
  cancelled: boolean;
  fallbackRule: CalendarFallbackRule | null;
  reminderEligible: boolean;
  canManage: boolean;
}

export interface EventDetail extends EventView {
  nextOccurrence: OccurrenceDate | null;
  upcomingOccurrences: OccurrenceDate[];
}

export interface EventListPage {
  items: EventView[];
  nextCursor: string | null;
  total?: number;
}

export interface EventFilters {
  kind?: EventKind;
  scope?: EventScope;
  branchId?: string;
  includeCancelled?: boolean;
}

export interface EventRange extends EventFilters {
  from: string;
  to: string;
}

export interface CreateEventPayload {
  title: string;
  description?: string | null;
  location?: string | null;
  scope: EventScope;
  branchId?: string | null;
  calendar: CalendarType;
  originalDate: string;
  recurringYearly: boolean;
}

export type UpdateEventPayload = Partial<CreateEventPayload>;

export interface SyncMemorialsResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
}

export interface BirthdayItem {
  profileId: string;
  fullName: string;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  birthDay: number;
  birthMonth: number;
  birthYear: number;
  occurrenceDate: string;
  ageTurning: number;
  leapDayAdjusted: boolean;
}

export interface UpcomingBirthdaysResult {
  month: number;
  year: number;
  items: BirthdayItem[];
}

export const EVENT_PAGE_SIZE = 100;

function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '' && value !== false) search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const eventPath = (id: string) => `/events/${encodeURIComponent(id)}`;

/** Lấy hết các kỳ trong khoảng ngày, đi theo `nextCursor`; dừng khi con trỏ lặp lại. */
export async function listEvents(range: EventRange, signal?: AbortSignal): Promise<EventView[]> {
  const items: EventView[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await api<EventListPage>(
      `/events${toQuery({ ...range, cursor, limit: EVENT_PAGE_SIZE })}`,
      { signal },
    );
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

export const eventsApi = {
  listEvents,
  getEvent: (id: string, signal?: AbortSignal) => api<EventDetail>(eventPath(id), { signal }),
  createEvent: (payload: CreateEventPayload) =>
    api<EventView>('/events', { method: 'POST', body: JSON.stringify(payload) }),
  updateEvent: (id: string, payload: UpdateEventPayload) =>
    api<EventView>(eventPath(id), { method: 'PATCH', body: JSON.stringify(payload) }),
  cancelEvent: (id: string, reason?: string) =>
    api<{ success: true; message: string; event: EventView }>(`${eventPath(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  syncMemorials: (branchId?: string) =>
    api<SyncMemorialsResult>('/events/memorials/sync', {
      method: 'POST',
      body: JSON.stringify(branchId ? { branchId } : {}),
    }),
  listBirthdays: (
    params: { month?: number; year?: number; branchId?: string } = {},
    signal?: AbortSignal,
  ) =>
    api<UpcomingBirthdaysResult>(`/events/birthdays${toQuery(params)}`, {
      signal,
    }),
};

export const EVENT_QUERY_KEYS = {
  all: ['events'] as const,
  range: ({ from, to, ...filters }: EventRange) => ['events', 'range', from, to, filters] as const,
  list: (from: string, filters: EventFilters) => ['events', 'list', from, filters] as const,
  detail: (id: string) => ['events', 'detail', id] as const,
  birthdays: (month: number, year: number) => ['events', 'birthdays', year, month] as const,
};

export function invalidateEvents(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: EVENT_QUERY_KEYS.all });
}
