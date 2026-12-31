import { ApiError } from '../lib/api';
import { getTodayVietnamDateKey } from '../lib/date';
import type {
  CreateEventPayload,
  EventDetail,
  EventScope,
  EventView,
  LunarDateInfo,
  UpdateEventPayload,
} from '../lib/events-api';
import type { MemberProfile } from '../lib/genealogy-api';
import {
  addDays,
  daysBetween,
  formatOriginalDate,
  getLunarMonthLength,
  lunarToSolar,
  parseDateKey,
  parseOriginalDate,
  solarToLunar,
  yearlyDatesInRange,
  type CalendarType,
  type LunarDate,
  type OccurrenceDate,
  type OriginalDate,
} from '../lib/lunar';
import type { MockAccount, MockBranchRecord } from './data';
import { DEMO_BRANCH_THU_ID, DEMO_BRANCH_TRUONG_ID, DEMO_CLAN_ID } from './data';

/** Dữ liệu mẫu cho lịch họ, theo đúng quy tắc và câu báo lỗi của `apps/api/src/events`. */

interface EventsDb {
  branches: MockBranchRecord[];
  profiles: MemberProfile[];
}

interface MockEventRow {
  id: string;
  clanId: string;
  branchId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  solarDate: string;
  recurringYearly: boolean;
  sourceProfileId: string | null;
  cancelled: boolean;
}

interface EventsRequest {
  method: string;
  url: URL;
  body: Record<string, unknown>;
  nextId: () => string;
}

interface Viewer {
  clanId: string;
  isClanHead: boolean;
  managed: Set<string>;
  allowed: Set<string>;
}

const MAX_RANGE_DAYS = 731;
const pad2 = (n: number) => String(n).padStart(2, '0');
const profileId = (n: number) => `33333333-3333-4333-8333-3333333333${pad2(n)}`;
const seedId = (n: number) => `c3d4e5f6-1111-4111-8111-1111111111${pad2(n)}`;

/** Gắn với từng bản dữ liệu mẫu nên đặt lại dữ liệu là lịch cũng về ban đầu. */
const stores = new WeakMap<EventsDb, MockEventRow[]>();

function yearlyRow(date: OriginalDate, today: string): string {
  return yearlyDatesInRange(date, today, addDays(today, 730))[0].solarDate;
}

function seedEvents(db: EventsDb): MockEventRow[] {
  const today = getTodayVietnamDateKey();
  const hasProfile = (id: string) => db.profiles.some((p) => p.id === id);

  const memorial = (n: number, person: number, daysAhead: number, yearsAgo: number) => {
    const profile = db.profiles.find((p) => p.id === profileId(person));
    const lunar = solarToLunar(addDays(today, daysAhead));
    const date: OriginalDate = {
      calendar: 'LUNAR',
      day: lunar.day,
      month: lunar.month,
      year: lunar.year - yearsAgo,
      isLeapMonth: false,
    };
    return {
      id: seedId(n),
      clanId: DEMO_CLAN_ID,
      branchId: profile?.branchId ?? null,
      title: `Ngày giỗ ${profile?.fullName ?? ''}`,
      description: null,
      location: null,
      calendar: 'LUNAR' as const,
      originalDate: formatOriginalDate(date),
      solarDate: yearlyRow(date, today),
      recurringYearly: true,
      sourceProfileId: profileId(person),
      cancelled: false,
    };
  };
  const once = (n: number, daysAhead: number, row: Partial<MockEventRow> & { title: string }) => ({
    id: seedId(n),
    clanId: DEMO_CLAN_ID,
    branchId: null,
    description: null,
    location: null,
    calendar: 'SOLAR' as const,
    originalDate: addDays(today, daysAhead),
    solarDate: addDays(today, daysAhead),
    recurringYearly: false,
    sourceProfileId: null,
    cancelled: false,
    ...row,
  });
  const ancestorLunar = solarToLunar(addDays(today, 7));
  const ancestorDate = formatOriginalDate({
    ...ancestorLunar,
    year: ancestorLunar.year - 60,
    isLeapMonth: false,
  });

  return [
    once(3, 7, {
      title: 'Giỗ tổ dòng họ',
      location: 'Nhà thờ họ Đặng Giang',
      description:
        'Dâng hương lúc 9 giờ, sau đó dùng cơm thân mật.\nCác chi mang theo hoa quả. Ai đi xe từ Hà Nội liên hệ anh Quân để ghép xe.',
      calendar: 'LUNAR',
      originalDate: ancestorDate,
      recurringYearly: true,
    }),
    memorial(1, 1, 96, 41),
    memorial(2, 2, 205, 34),
    memorial(4, 3, 21, 14),
    memorial(5, 9, 268, 10),
    memorial(6, 11, 150, 8),
    once(7, 3, {
      title: 'Họp chi cuối năm',
      branchId: DEMO_BRANCH_THU_ID,
      location: 'Nhà ông Phúc Khải',
      description: 'Bàn việc đóng góp tu bổ nhà thờ họ.',
    }),
    once(8, 12, {
      title: 'Mừng thọ ông Quốc Hưng',
      branchId: DEMO_BRANCH_TRUONG_ID,
      location: 'Nhà ông Quốc Hưng',
    }),
    once(9, 48, { title: 'Họp họ đầu xuân, bàn kế hoạch năm mới', location: 'Nhà ông Minh Quân' }),
    once(10, 48, { title: 'Quét dọn nhà thờ họ', location: 'Nhà thờ họ Đặng Giang' }),
    once(11, 182, {
      title:
        'Trại hè cho các cháu từ lớp 1 tới lớp 9 của toàn họ, kết hợp trao thưởng học sinh giỏi và thăm quê cụ Nguyễn Phúc Khang',
      location: 'Khu du lịch sinh thái Đồng Mô, Sơn Tây',
    }),
    once(12, 60, { title: 'Giải bóng đá các chi', cancelled: true }),
  ].filter((row) => !row.sourceProfileId || hasProfile(row.sourceProfileId));
}

function rowsOf(db: EventsDb): MockEventRow[] {
  let rows = stores.get(db);
  if (!rows) {
    rows = db.profiles.length > 0 ? seedEvents(db) : [];
    stores.set(db, rows);
  }
  return rows;
}

function toLunarInfo(lunar: LunarDate): LunarDateInfo {
  const leap = lunar.isLeapMonth ? ' nhuận' : '';
  const label = `${pad2(lunar.day)}/${pad2(lunar.month)}`;
  return {
    ...lunar,
    label: `${label}${leap} Âm lịch`,
    fullLabel: `${label}/${lunar.year}${leap} Âm lịch`,
  };
}

function resolveViewer(db: EventsDb, user: MockAccount): Viewer {
  if (!user.clanId || !user.profileId) {
    throw new ApiError('Bạn cần thuộc một dòng họ để thực hiện thao tác này', 403);
  }
  const managed = new Set(
    user.roles
      .filter((r) => r.type === 'BRANCH_HEAD' && r.clanId === user.clanId && r.branchId)
      .map((r) => r.branchId as string),
  );
  const own = db.profiles.find((p) => p.id === user.profileId)?.branchId;
  return {
    clanId: user.clanId,
    isClanHead: user.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === user.clanId),
    managed,
    allowed: new Set([...managed, ...(own ? [own] : [])]),
  };
}

const canManage = (viewer: Viewer, branchId: string | null) =>
  viewer.isClanHead || (branchId !== null && viewer.managed.has(branchId));
const canView = (viewer: Viewer, branchId: string | null) =>
  branchId === null || viewer.isClanHead || viewer.allowed.has(branchId);

function assertCanManage(viewer: Viewer, branchId: string | null) {
  if (!canManage(viewer, branchId)) {
    throw new ApiError('Bạn không có quyền quản lý chi nhánh này', 403);
  }
}

function toView(
  db: EventsDb,
  viewer: Viewer,
  row: MockEventRow,
  occurrence?: OccurrenceDate,
): EventView {
  const source = db.profiles.find((p) => p.id === row.sourceProfileId);
  const hidden = source?.status === 'REMOVED';
  const date = parseOriginalDate(row.calendar, row.originalDate)!;
  const suffix = row.calendar === 'LUNAR' ? 'Âm lịch' : 'Dương lịch';
  const dayMonth = `${pad2(date.day)}/${pad2(date.month)}`;
  const leap = date.isLeapMonth ? ' nhuận' : '';
  const occurrenceDate = occurrence?.solarDate ?? row.solarDate;
  return {
    id: row.id,
    clanId: row.clanId,
    branchId: row.branchId,
    branchName: db.branches.find((b) => b.id === row.branchId)?.name ?? null,
    scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
    kind: row.sourceProfileId ? 'LICH_GIO' : 'SU_KIEN_THUONG',
    title: hidden ? 'Ngày giỗ (Khuyết danh)' : row.title,
    description: hidden ? null : row.description,
    location: row.location,
    calendar: row.calendar,
    originalDate: row.originalDate,
    originalDateLabel: row.recurringYearly
      ? `${dayMonth}${leap} (${suffix} hằng năm)`
      : `${dayMonth}/${date.year}${leap} (${suffix})`,
    solarDate: row.solarDate,
    occurrenceDate,
    lunarDate: toLunarInfo(occurrence?.lunarDate ?? solarToLunar(occurrenceDate)),
    recurringYearly: row.recurringYearly,
    sourceProfileId: row.sourceProfileId,
    sourceProfileName: hidden ? 'Khuyết danh' : (source?.fullName ?? null),
    cancelled: row.cancelled,
    fallbackRule: occurrence?.fallbackRule ?? null,
    reminderEligible: !row.cancelled,
    canManage: canManage(viewer, row.branchId),
  };
}

function occurrencesOf(row: MockEventRow, from: string, to: string): OccurrenceDate[] {
  if (row.recurringYearly) {
    return yearlyDatesInRange(parseOriginalDate(row.calendar, row.originalDate)!, from, to);
  }
  if (row.solarDate < from || row.solarDate > to) return [];
  return [{ solarDate: row.solarDate, lunarDate: solarToLunar(row.solarDate), fallbackRule: null }];
}

/** Kiểm tra ngày gốc rồi trả về dạng chuẩn cùng kỳ gần nhất, như `resolveEventDateForStorage`. */
function resolveSchedule(calendar: CalendarType, value: string, recurringYearly: boolean) {
  const date = parseOriginalDate(calendar, value);
  if (!date) {
    throw new ApiError(
      calendar === 'SOLAR'
        ? 'Ngày sự kiện không hợp lệ'
        : 'originalDate phải đúng định dạng YYYY-MM-DD (hoặc YYYY-MM-DD-L cho tháng nhuận Âm lịch)',
      400,
    );
  }
  const originalDate = formatOriginalDate(date);
  if (recurringYearly) {
    return { originalDate, solarDate: yearlyRow(date, getTodayVietnamDateKey()) };
  }
  if (calendar === 'SOLAR') return { originalDate, solarDate: originalDate };
  const length = getLunarMonthLength(date.month, date.year, date.isLeapMonth);
  if (length === null) {
    throw new ApiError(`Năm âm lịch ${date.year} không có tháng ${pad2(date.month)} nhuận`, 400);
  }
  if (date.day > length) {
    throw new ApiError(
      `Tháng ${pad2(date.month)}${date.isLeapMonth ? ' nhuận' : ''} âm lịch năm ${date.year} chỉ có ${length} ngày`,
      400,
    );
  }
  return {
    originalDate,
    solarDate: lunarToSolar(date.day, date.month, date.year, date.isLeapMonth)!,
  };
}

function cleanText(value: unknown, max: number, message: string): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw new ApiError(message, 400);
  return text || null;
}

function cleanTitle(value: unknown): string {
  const title = cleanText(value, 300, 'Tên sự kiện không được vượt quá 300 ký tự');
  if (!title) throw new ApiError('Tên sự kiện không được để trống', 400);
  return title;
}

const cleanDescription = (value: unknown) =>
  cleanText(value, 2000, 'Mô tả sự kiện không được vượt quá 2000 ký tự');
const cleanLocation = (value: unknown) =>
  cleanText(value, 300, 'Địa điểm không được vượt quá 300 ký tự');

function resolveBranch(
  db: EventsDb,
  viewer: Viewer,
  scope: EventScope | undefined,
  branchId: string | null | undefined,
): string | null {
  if (scope === 'TOAN_HO' && branchId) {
    throw new ApiError('Sự kiện phạm vi Toàn họ không được gán chi nhánh cụ thể', 400);
  }
  let target = scope === 'TOAN_HO' ? null : (branchId ?? null);
  if (scope === 'TRONG_CHI' && !target) {
    target = viewer.managed.size === 1 ? [...viewer.managed][0] : null;
    if (!target) {
      throw new ApiError('Vui lòng chọn chi nhánh cho sự kiện phạm vi Trong chi', 400);
    }
  }
  if (target && !db.branches.some((b) => b.id === target && b.clanId === viewer.clanId)) {
    throw new ApiError('Chi được chọn không tồn tại trong dòng họ', 400);
  }
  assertCanManage(viewer, target);
  return target;
}

function listEvents(db: EventsDb, viewer: Viewer, url: URL) {
  const query = url.searchParams;
  const from = query.get('from') ?? getTodayVietnamDateKey();
  const to = query.get('to') ?? addDays(from, 364);
  if (!parseDateKey(from)) throw new ApiError('from phải đúng định dạng YYYY-MM-DD', 400);
  if (!parseDateKey(to)) throw new ApiError('to phải đúng định dạng YYYY-MM-DD', 400);
  if (from > to) {
    throw new ApiError('Ngày bắt đầu (from) không được lớn hơn ngày kết thúc (to)', 400);
  }
  if (daysBetween(from, to) > MAX_RANGE_DAYS) {
    throw new ApiError(`Khoảng thời gian truy vấn không được vượt quá ${MAX_RANGE_DAYS} ngày`, 400);
  }
  const limit = Number(query.get('limit') ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError('Thông tin phân trang không hợp lệ.', 400);
  }
  const branchId = query.get('branchId');
  if (branchId && !canView(viewer, branchId)) {
    throw new ApiError('Bạn không có quyền xem sự kiện thuộc chi khác', 403);
  }

  const items = rowsOf(db)
    .filter((row) => row.clanId === viewer.clanId && canView(viewer, row.branchId))
    .filter((row) => query.get('includeCancelled') === 'true' || !row.cancelled)
    .filter((row) => !branchId || row.branchId === branchId)
    .filter((row) => {
      const scope = query.get('scope');
      return !scope || (scope === 'TOAN_HO') === (row.branchId === null);
    })
    .filter((row) => {
      const kind = query.get('kind');
      return !kind || (kind === 'LICH_GIO') === (row.sourceProfileId !== null);
    })
    .flatMap((row) => occurrencesOf(row, from, to).map((occ) => toView(db, viewer, row, occ)))
    .sort((a, b) => a.occurrenceDate!.localeCompare(b.occurrenceDate!) || a.id.localeCompare(b.id));

  const keyOf = (item: EventView) => `${item.id}:${item.occurrenceDate}`;
  const cursor = query.get('cursor');
  const at = cursor ? items.findIndex((item) => keyOf(item) === cursor) : -1;
  const start = cursor ? (at < 0 ? items.length : at + 1) : 0;
  const page = items.slice(start, start + limit);
  const hasMore = start + limit < items.length;
  return {
    items: page,
    nextCursor: hasMore ? keyOf(page[page.length - 1]) : null,
    total: items.length,
  };
}

function getDetail(db: EventsDb, viewer: Viewer, row: MockEventRow): EventDetail {
  const today = getTodayVietnamDateKey();
  const upcoming = row.cancelled ? [] : occurrencesOf(row, today, addDays(today, 730)).slice(0, 2);
  return {
    ...toView(db, viewer, row),
    nextOccurrence: upcoming[0] ?? null,
    upcomingOccurrences: upcoming,
  };
}

function syncMemorials(db: EventsDb, viewer: Viewer, request: EventsRequest) {
  let branchId = (request.body.branchId as string | undefined) ?? null;
  if (!branchId && !viewer.isClanHead) {
    if (viewer.managed.size > 1) {
      throw new ApiError('Vui lòng chỉ định branchId cần đồng bộ lịch giỗ', 400);
    }
    branchId = [...viewer.managed][0] ?? null;
  }
  assertCanManage(viewer, branchId);

  const rows = rowsOf(db);
  let createdCount = 0;
  let skippedCount = 0;
  for (const profile of db.profiles) {
    if (profile.clanId !== viewer.clanId || profile.status !== 'DECEASED') continue;
    if (!profile.deathDate || (branchId && profile.branchId !== branchId)) continue;
    if (rows.some((row) => row.sourceProfileId === profile.id)) {
      skippedCount += 1;
      continue;
    }
    const calendar: CalendarType = profile.deathCalendar === 'LUNAR' ? 'LUNAR' : 'SOLAR';
    rows.push({
      id: request.nextId(),
      clanId: viewer.clanId,
      branchId: profile.branchId ?? null,
      title: `Ngày giỗ ${profile.fullName}`,
      description: null,
      location: null,
      calendar,
      ...resolveSchedule(calendar, profile.deathDate.slice(0, 10), true),
      recurringYearly: true,
      sourceProfileId: profile.id,
      cancelled: false,
    });
    createdCount += 1;
  }
  return { targetYear: null, createdCount, updatedCount: 0, skippedCount, events: [] };
}

function createEvent(db: EventsDb, viewer: Viewer, request: EventsRequest): EventView {
  const body = request.body as unknown as CreateEventPayload;
  const title = cleanTitle(body.title);
  const branchId = resolveBranch(db, viewer, body.scope, body.branchId);
  const recurringYearly = body.recurringYearly ?? false;
  const row: MockEventRow = {
    id: request.nextId(),
    clanId: viewer.clanId,
    branchId,
    title,
    description: cleanDescription(body.description),
    location: cleanLocation(body.location),
    calendar: body.calendar,
    ...resolveSchedule(body.calendar, body.originalDate, recurringYearly),
    recurringYearly,
    sourceProfileId: null,
    cancelled: false,
  };
  rowsOf(db).push(row);
  return toView(db, viewer, row);
}

function updateEvent(
  db: EventsDb,
  viewer: Viewer,
  row: MockEventRow,
  body: UpdateEventPayload,
): EventView {
  if (row.cancelled) throw new ApiError('Không thể chỉnh sửa sự kiện đã hủy', 400);
  const dateChanged =
    (body.originalDate !== undefined && body.originalDate !== row.originalDate) ||
    (body.calendar !== undefined && body.calendar !== row.calendar);
  if (row.sourceProfileId && (dateChanged || body.recurringYearly === false)) {
    throw new ApiError(
      'Ngày giỗ và loại lịch được đồng bộ tự động từ hồ sơ thành viên; vui lòng cập nhật ngày mất qua luồng phê duyệt phả hệ',
      400,
    );
  }
  const next = { ...row };
  if (body.scope !== undefined || body.branchId !== undefined) {
    const branchId = body.branchId ?? (body.scope === 'TOAN_HO' ? null : row.branchId);
    next.branchId = resolveBranch(db, viewer, body.scope, branchId);
  }
  if (body.title !== undefined) next.title = cleanTitle(body.title);
  if (body.description !== undefined) next.description = cleanDescription(body.description);
  if (body.location !== undefined) next.location = cleanLocation(body.location);
  if (!row.sourceProfileId && (dateChanged || body.recurringYearly !== undefined)) {
    next.calendar = body.calendar ?? row.calendar;
    next.recurringYearly = body.recurringYearly ?? row.recurringYearly;
    Object.assign(
      next,
      resolveSchedule(next.calendar, body.originalDate ?? row.originalDate, next.recurringYearly),
    );
  }
  Object.assign(row, next);
  return toView(db, viewer, row);
}

export function handleMockEvents(db: EventsDb, user: MockAccount, request: EventsRequest): unknown {
  const viewer = resolveViewer(db, user);
  const { method, url, body } = request;
  const path = url.pathname;

  if (path === '/events' && method === 'GET') return listEvents(db, viewer, url);
  if (path === '/events' && method === 'POST') return createEvent(db, viewer, request);
  if (path === '/events/memorials/sync' && method === 'POST') {
    return syncMemorials(db, viewer, request);
  }

  const match = /^\/events\/([^/]+)(\/cancel)?$/.exec(path);
  if (!match) throw new ApiError('Không tìm thấy đường dẫn', 404);
  const row = rowsOf(db).find((r) => r.id === match[1] && r.clanId === viewer.clanId);
  if (!row) throw new ApiError('Không tìm thấy sự kiện', 404);

  if (method === 'GET') {
    if (!canView(viewer, row.branchId)) {
      throw new ApiError('Bạn không có quyền xem sự kiện thuộc chi khác', 403);
    }
    return getDetail(db, viewer, row);
  }
  assertCanManage(viewer, row.branchId);
  if (method === 'PATCH') return updateEvent(db, viewer, row, body as UpdateEventPayload);
  if (method === 'POST' && match[2]) {
    cleanText(body.reason, 500, 'Lý do hủy sự kiện không được vượt quá 500 ký tự');
    if (row.cancelled) throw new ApiError('Sự kiện đã được hủy trước đó', 409);
    row.cancelled = true;
    return {
      success: true,
      message: 'Đã hủy sự kiện thành công',
      event: toView(db, viewer, row),
    };
  }
  throw new ApiError('Không tìm thấy đường dẫn', 404);
}
