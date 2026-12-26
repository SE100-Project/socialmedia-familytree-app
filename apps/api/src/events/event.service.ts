import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CalendarType,
  Event,
  MemberStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PaginatedResult } from '../common/pagination.dto';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  parseStrictIsoDate,
  resolveMemberClanId,
  toUtcDateKey,
} from '../genealogy/genealogy.helpers';
import {
  canViewerSeeScope,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
} from '../genealogy/profile-privacy.mapper';
import { PrismaService } from '../prisma/prisma.service';
import {
  EventDisplayFields,
  EventSourceProfileSummary,
  resolveEffectiveEventOccurrence,
  resolveEventDisplayFields,
} from './event-display.helper';
import {
  CancelEventDto,
  ConvertCalendarQueryDto,
  CreateEventDto,
  ListEventsQueryDto,
  UpcomingEventKindType,
  UpcomingEventsQueryDto,
  UpdateEventDto,
} from './dto';
import {
  EventReminderWindow,
  EventScheduleProvider,
  QueryScheduledOccurrencesParams,
  ScheduledEventOccurrence,
} from './event-schedule.contract';
import {
  ClanEventDomainEvent,
  EVENT_AUDIT_ENTITY_TYPE,
  EVENT_CANCELLED,
  EVENT_CREATED,
  EVENT_DOMAIN_EVENT_BUS,
  EVENT_UPDATED,
  EventDomainEventPublisher,
  EventKindType,
  EventScopeType,
} from './event.events';
import {
  addDaysToDateKey,
  CalendarFallbackRule,
  diffDaysBetweenDateKeys,
  formatOriginalDateLabel,
  getSolarMonthBounds,
  LunarDateInfo,
  parseAndValidateOriginalDate,
  projectOccurrencesInRange,
  ResolvedOccurrence,
  resolveNextRecurringOccurrence,
  resolveOneTimeEventDate,
  resolveRecurringDateForCalendarYear,
  solarKeyToLunar,
} from './lunar-calendar';

type EventWithBranch = Event & { branch?: { name: string } | null };

export const MAX_EVENT_QUERY_RANGE_DAYS = 731;

type SourceProfileSummary = EventSourceProfileSummary;

export interface EventViewDto {
  id: string;
  clanId: string;
  branchId: string | null;
  branchName: string | null;
  scope: EventScopeType;
  kind: EventKindType;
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

export interface EventDetailDto extends EventViewDto {
  nextOccurrence: ResolvedOccurrence | null;
  upcomingOccurrences: ResolvedOccurrence[];
}

export interface CancelEventResultDto {
  success: true;
  message: string;
  event: EventViewDto;
}

export interface UpcomingEventItemDto extends Omit<ScheduledEventOccurrence, 'kind'> {
  kind: UpcomingEventKindType;
  /** Tuổi tròn vào ngày sinh nhật sắp tới (chỉ có khi `kind = SINH_NHAT`) */
  turningAge?: number | null;
}

export interface UpcomingEventsResultDto {
  from: string;
  to: string;
  items: UpcomingEventItemDto[];
}

export interface ConvertCalendarResultDto {
  inputCalendar: CalendarType;
  originalDate: string;
  solarDate: string;
  lunarDate: LunarDateInfo;
  targetYearOccurrence: ResolvedOccurrence | null;
}

interface ViewerContext {
  clanId: string;
  viewerBranchId: string | null;
  isClanHead: boolean;
  managedBranchIds: string[];
  allowedBranchIds: string[];
}

/**
 * B2-10 (UC-25, UC-26): Dịch vụ quản lý sự kiện toàn họ / chi nhánh, quy đổi âm/dương lịch Việt Nam,
 * cung cấp hợp đồng thời điểm cho Notification Scheduler (B1-12) & danh sách sắp tới (UC-37 / B2-15),
 * và phát sự kiện nghiệp vụ tạo/sửa/hủy cho B3-17 (bảng tin).
 */
@Injectable()
export class EventService implements EventScheduleProvider {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(EVENT_DOMAIN_EVENT_BUS)
    private readonly eventBus?: EventDomainEventPublisher,
  ) {}

  /**
   * UC-25: Tạo sự kiện mới theo phạm vi TOAN_HO (chỉ Trưởng họ) hoặc TRONG_CHI (Trưởng họ / Trưởng chi của chi đó).
   */
  async createEvent(user: AuthUser, dto: CreateEventDto): Promise<EventViewDto> {
    const viewer = await this.resolveViewerContext(user);
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('Tên sự kiện không được để trống');
    }

    const targetBranchId = await this.resolveManagedBranchForWrite(
      user,
      viewer,
      dto.scope,
      dto.branchId,
    );

    const recurringYearly = dto.recurringYearly ?? false;
    const { canonicalOriginalDate, occurrence } = this.resolveEventDateForStorage(
      dto.calendar,
      dto.originalDate,
      recurringYearly,
    );
    const solarDateObj = parseStrictIsoDate(occurrence.solarDate, 'Ngày dương lịch');
    const description = dto.description === undefined ? null : dto.description?.trim() || null;
    const location = dto.location === undefined ? null : dto.location?.trim() || null;

    let postCommitEvent: ClanEventDomainEvent | null = null;

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.event.create({
        data: {
          clanId: viewer.clanId,
          branchId: targetBranchId,
          title,
          description,
          location,
          calendar: dto.calendar,
          originalDate: canonicalOriginalDate,
          solarDate: solarDateObj,
          recurringYearly,
          sourceProfileId: null,
          cancelled: false,
        },
        include: {
          branch: { select: { name: true } },
        },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'CREATE_EVENT',
        entityType: EVENT_AUDIT_ENTITY_TYPE,
        entityId: row.id,
        before: null,
        after: {
          ...row,
          solarDate: occurrence.solarDate,
          fallbackRule: occurrence.fallbackRule,
        },
        tx,
      });

      postCommitEvent = {
        eventType: EVENT_CREATED,
        eventId: randomUUID(),
        entityId: row.id,
        clanId: row.clanId,
        branchId: row.branchId,
        scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
        kind: 'SU_KIEN_THUONG',
        title: row.title,
        description: row.description,
        location: row.location,
        calendar: row.calendar,
        originalDate: row.originalDate,
        solarDate: occurrence.solarDate,
        lunarDate: occurrence.lunarDate,
        recurringYearly: row.recurringYearly,
        sourceProfileId: null,
        cancelled: false,
        fallbackRule: occurrence.fallbackRule,
        actorId: user.id,
        reason: null,
        occurredAt: new Date().toISOString(),
      };

      return row;
    });

    if (postCommitEvent) {
      this.eventBus?.publishEvent(postCommitEvent);
    }

    return this.toEventView(created, user, new Map(), occurrence);
  }

  /**
   * UC-25: Cập nhật thông tin sự kiện (tên, mô tả, địa điểm, phạm vi, ngày âm/dương, chu kỳ lặp).
   * - Không cho sửa sự kiện đã hủy.
   * - Không cho sửa trực tiếp ngày gốc / loại lịch / cờ lặp của lịch giỗ tự động (`sourceProfileId != null`).
   */
  async updateEvent(user: AuthUser, eventId: string, dto: UpdateEventDto): Promise<EventViewDto> {
    const viewer = await this.resolveViewerContext(user);
    let postCommitEvent: ClanEventDomainEvent | null = null;

    const { updated, occurrence } = await this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'event', eventId);

      const existing = await tx.event.findUnique({
        where: { id: eventId },
        include: { branch: { select: { name: true } } },
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy sự kiện');
      }

      // Kiểm quyền trên phạm vi hiện tại trước khi tiết lộ trạng thái sự kiện
      this.policy.assertCanManageBranch(user, viewer.clanId, existing.branchId);

      if (existing.cancelled) {
        throw new BadRequestException('Không thể chỉnh sửa sự kiện đã hủy');
      }

      const isMemorial = existing.sourceProfileId !== null;
      if (isMemorial) {
        const normalizedInputOriginalDate =
          dto.originalDate !== undefined ? dto.originalDate.trim().toUpperCase() : undefined;
        if (
          (normalizedInputOriginalDate !== undefined &&
            normalizedInputOriginalDate !== existing.originalDate.trim().toUpperCase()) ||
          (dto.calendar !== undefined && dto.calendar !== existing.calendar) ||
          dto.recurringYearly === false
        ) {
          throw new BadRequestException(
            'Ngày giỗ và loại lịch được đồng bộ tự động từ hồ sơ thành viên; vui lòng cập nhật ngày mất qua luồng phê duyệt phả hệ',
          );
        }
      }

      let nextBranchId = existing.branchId;
      if (dto.scope !== undefined || dto.branchId !== undefined) {
        const effectiveBranchArg =
          dto.branchId !== undefined
            ? dto.branchId
            : dto.scope === 'TOAN_HO'
              ? null
              : existing.branchId;
        nextBranchId = await this.resolveManagedBranchForWrite(
          user,
          viewer,
          dto.scope,
          effectiveBranchArg,
          tx,
        );
      }

      const nextTitle = dto.title !== undefined ? dto.title.trim() : existing.title;
      if (!nextTitle) {
        throw new BadRequestException('Tên sự kiện không được để trống');
      }
      const nextDescription =
        dto.description !== undefined ? dto.description?.trim() || null : existing.description;
      const nextLocation =
        dto.location !== undefined ? dto.location?.trim() || null : existing.location;
      const nextCalendar = dto.calendar ?? existing.calendar;
      const nextRecurring = dto.recurringYearly ?? existing.recurringYearly;
      const rawNextOriginalDate = dto.originalDate ?? existing.originalDate;

      const scheduleChanged =
        !isMemorial &&
        (dto.calendar !== undefined ||
          dto.originalDate !== undefined ||
          dto.recurringYearly !== undefined);

      const resolved = scheduleChanged
        ? this.resolveEventDateForStorage(nextCalendar, rawNextOriginalDate, nextRecurring)
        : this.resolveExistingOccurrence(existing);

      const existingSolarKey = existing.solarDate ? toUtcDateKey(existing.solarDate) : null;
      const solarDateObj = parseStrictIsoDate(resolved.occurrence.solarDate, 'Ngày dương lịch');

      const row = await tx.event.update({
        where: { id: eventId },
        data: {
          branchId: nextBranchId,
          title: nextTitle,
          description: nextDescription,
          location: nextLocation,
          calendar: nextCalendar,
          originalDate: resolved.canonicalOriginalDate,
          solarDate: solarDateObj,
          recurringYearly: nextRecurring,
        },
        include: { branch: { select: { name: true } } },
      });

      await this.audit.log({
        actorId: user.id,
        action: 'UPDATE_EVENT',
        entityType: EVENT_AUDIT_ENTITY_TYPE,
        entityId: row.id,
        before: {
          ...existing,
          solarDate: existingSolarKey,
        },
        after: {
          ...row,
          solarDate: resolved.occurrence.solarDate,
          fallbackRule: resolved.occurrence.fallbackRule,
        },
        tx,
      });

      postCommitEvent = {
        eventType: EVENT_UPDATED,
        eventId: randomUUID(),
        entityId: row.id,
        clanId: row.clanId,
        branchId: row.branchId,
        scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
        kind: row.sourceProfileId ? 'LICH_GIO' : 'SU_KIEN_THUONG',
        title: row.title,
        description: row.description,
        location: row.location,
        calendar: row.calendar,
        originalDate: row.originalDate,
        solarDate: resolved.occurrence.solarDate,
        lunarDate: resolved.occurrence.lunarDate,
        recurringYearly: row.recurringYearly,
        sourceProfileId: row.sourceProfileId,
        cancelled: row.cancelled,
        fallbackRule: resolved.occurrence.fallbackRule,
        actorId: user.id,
        reason: null,
        occurredAt: new Date().toISOString(),
        previous: {
          branchId: existing.branchId,
          scope: existing.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          title: existing.title,
          description: existing.description,
          location: existing.location,
          calendar: existing.calendar,
          originalDate: existing.originalDate,
          solarDate: existingSolarKey,
          recurringYearly: existing.recurringYearly,
          cancelled: existing.cancelled,
        },
      };

      return { updated: row, occurrence: resolved.occurrence };
    });

    if (postCommitEvent) {
      this.eventBus?.publishEvent(postCommitEvent);
    }

    const profileMap = await this.loadSourceProfiles([updated.sourceProfileId]);
    return this.toEventView(updated, user, profileMap, occurrence);
  }

  /**
   * UC-25: Hủy sự kiện (chuyển `cancelled = true`, không xóa cứng).
   * - Dùng advisory lock + conditional `updateMany(cancelled: false -> true)` chống race condition.
   * - Sự kiện sau khi hủy sẽ ngừng xuất hiện trong danh sách sắp tới và hàng đợi nhắc lịch (B1-12).
   * - Phát `events.event.cancelled` cho B3-17 & B1-12 sau khi transaction commit.
   */
  async cancelEvent(
    user: AuthUser,
    eventId: string,
    dto: CancelEventDto = {},
  ): Promise<CancelEventResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const reason = dto.reason?.trim() || null;
    let postCommitEvent: ClanEventDomainEvent | null = null;

    const cancelledEvent = await this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'event', eventId);

      const existing = await tx.event.findUnique({
        where: { id: eventId },
        include: { branch: { select: { name: true } } },
      });
      if (!existing || existing.clanId !== viewer.clanId) {
        throw new NotFoundException('Không tìm thấy sự kiện');
      }

      this.policy.assertCanManageBranch(user, viewer.clanId, existing.branchId);

      const result = await tx.event.updateMany({
        where: {
          id: eventId,
          clanId: viewer.clanId,
          cancelled: false,
        },
        data: { cancelled: true },
      });

      if (result.count === 0) {
        throw new ConflictException('Sự kiện đã được hủy trước đó');
      }

      const row = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        include: { branch: { select: { name: true } } },
      });

      const solarKey = row.solarDate ? toUtcDateKey(row.solarDate) : null;

      await this.audit.log({
        actorId: user.id,
        action: 'CANCEL_EVENT',
        entityType: EVENT_AUDIT_ENTITY_TYPE,
        entityId: row.id,
        before: { ...existing, solarDate: solarKey },
        after: { ...row, solarDate: solarKey },
        reason,
        tx,
      });

      postCommitEvent = {
        eventType: EVENT_CANCELLED,
        eventId: randomUUID(),
        entityId: row.id,
        clanId: row.clanId,
        branchId: row.branchId,
        scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
        kind: row.sourceProfileId ? 'LICH_GIO' : 'SU_KIEN_THUONG',
        title: row.title,
        description: row.description,
        location: row.location,
        calendar: row.calendar,
        originalDate: row.originalDate,
        solarDate: solarKey,
        lunarDate: solarKey ? solarKeyToLunar(solarKey) : null,
        recurringYearly: row.recurringYearly,
        sourceProfileId: row.sourceProfileId,
        cancelled: true,
        fallbackRule: null,
        actorId: user.id,
        reason,
        occurredAt: new Date().toISOString(),
        previous: {
          branchId: existing.branchId,
          scope: existing.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          title: existing.title,
          description: existing.description,
          location: existing.location,
          calendar: existing.calendar,
          originalDate: existing.originalDate,
          solarDate: solarKey,
          recurringYearly: existing.recurringYearly,
          cancelled: false,
        },
      };

      return row;
    });

    if (postCommitEvent) {
      this.eventBus?.publishEvent(postCommitEvent);
    }

    const profileMap = await this.loadSourceProfiles([cancelledEvent.sourceProfileId]);
    return {
      success: true,
      message: 'Đã hủy sự kiện thành công',
      event: this.toEventView(cancelledEvent, user, profileMap),
    };
  }

  /**
   * UC-26: Xem danh sách sự kiện & lịch giỗ theo phạm vi quyền xem, lọc theo chi/loại/lịch/tháng/khoảng ngày.
   * Khi có bộ lọc thời gian (`year`/`month`/`from`/`to`), tự động chiếu các sự kiện lặp hằng năm sang kỳ tương ứng.
   */
  async listEvents(
    user: AuthUser,
    query: ListEventsQueryDto = {},
  ): Promise<PaginatedResult<EventViewDto>> {
    const viewer = await this.resolveViewerContext(user);
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const search = query.search?.trim();
    const removedProfileIds = search
      ? (
          await this.prisma.memberProfile.findMany({
            where: { clanId: viewer.clanId, status: MemberStatus.REMOVED },
            select: { id: true },
          })
        ).map((p) => p.id)
      : [];
    const where = this.buildScopedWhere(viewer, query, removedProfileIds);
    if (!where) {
      return { items: [], nextCursor: null, total: 0 };
    }

    const dateRange = this.resolveQueryDateRange(query);

    if (!dateRange) {
      const rows = await this.prisma.event.findMany({
        where,
        include: { branch: { select: { name: true } } },
        orderBy: [{ solarDate: 'asc' }, { id: 'asc' }],
      });

      const today = getTodayVietnamDateKey();
      const entries = rows.map((row) => ({
        row,
        occurrence: resolveEffectiveEventOccurrence(row, today),
      }));

      entries.sort((a, b) => {
        const dateA = a.occurrence?.solarDate ?? '9999-12-31';
        const dateB = b.occurrence?.solarDate ?? '9999-12-31';
        const dateCmp = dateA.localeCompare(dateB);
        if (dateCmp !== 0) return dateCmp;
        return a.row.id.localeCompare(b.row.id);
      });

      const total = entries.length;
      let startIndex = 0;
      if (query.cursor) {
        const cursorIdx = entries.findIndex((entry) => entry.row.id === query.cursor);
        startIndex = cursorIdx >= 0 ? cursorIdx + 1 : entries.length;
      }

      const pageEntries = entries.slice(startIndex, startIndex + limit);
      const hasMore = startIndex + limit < entries.length;
      const profileMap = await this.loadSourceProfiles(
        pageEntries.map((entry) => entry.row.sourceProfileId),
      );
      const items = pageEntries.map((entry) =>
        this.toEventView(entry.row, user, profileMap, entry.occurrence ?? undefined),
      );
      const nextCursor = hasMore ? (pageEntries[pageEntries.length - 1]?.row.id ?? null) : null;
      return { items, nextCursor, total };
    }

    // Truy vấn có lọc thời gian: tải các sự kiện thỏa mãn (sự kiện lặp hằng năm + sự kiện 1 lần trong khoảng)
    const fromDateObj = parseStrictIsoDate(dateRange.from, 'Ngày bắt đầu');
    const toDateObj = parseStrictIsoDate(dateRange.to, 'Ngày kết thúc');

    const candidateRows = await this.prisma.event.findMany({
      where: {
        AND: [
          where,
          {
            OR: [
              { recurringYearly: true },
              {
                solarDate: {
                  gte: fromDateObj,
                  lte: toDateObj,
                },
              },
            ],
          },
        ],
      },
      include: { branch: { select: { name: true } } },
      orderBy: [{ solarDate: 'asc' }, { id: 'asc' }],
    });

    const projected: Array<{ row: EventWithBranch; occurrence: ResolvedOccurrence }> = [];
    for (const row of candidateRows) {
      const occurrences = projectOccurrencesInRange({
        calendar: row.calendar,
        originalDate: row.originalDate,
        solarDate: row.solarDate,
        recurringYearly: row.recurringYearly,
        fromDate: dateRange.from,
        toDate: dateRange.to,
      });
      for (const occurrence of occurrences) {
        projected.push({ row, occurrence });
      }
    }

    projected.sort((a, b) => {
      const dateCmp = a.occurrence.solarDate.localeCompare(b.occurrence.solarDate);
      if (dateCmp !== 0) return dateCmp;
      return a.row.id.localeCompare(b.row.id);
    });

    const total = projected.length;
    let startIndex = 0;
    if (query.cursor) {
      const cursorIdx = projected.findIndex(
        (entry) =>
          entry.row.id === query.cursor ||
          `${entry.row.id}:${entry.occurrence.solarDate}` === query.cursor,
      );
      startIndex = cursorIdx >= 0 ? cursorIdx + 1 : projected.length;
    }

    const pageEntries = projected.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < projected.length;
    const profileMap = await this.loadSourceProfiles(pageEntries.map((e) => e.row.sourceProfileId));
    const items = pageEntries.map((entry) =>
      this.toEventView(entry.row, user, profileMap, entry.occurrence),
    );
    const lastEntry = pageEntries[pageEntries.length - 1];
    const nextCursor =
      hasMore && lastEntry ? `${lastEntry.row.id}:${lastEntry.occurrence.solarDate}` : null;

    return { items, nextCursor, total };
  }

  /**
   * UC-26: Xem chi tiết 1 sự kiện (kiểm tra phạm vi quyền xem; sự kiện chi khác trả 403).
   */
  async getEventById(user: AuthUser, eventId: string): Promise<EventDetailDto> {
    const viewer = await this.resolveViewerContext(user);
    const row = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { branch: { select: { name: true } } },
    });
    if (!row || row.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy sự kiện');
    }

    this.assertCanViewEventScope(row, viewer);

    const profileMap = await this.loadSourceProfiles([row.sourceProfileId]);
    const base = this.toEventView(row, user, profileMap);
    const today = getTodayVietnamDateKey();

    let nextOccurrence: ResolvedOccurrence | null = null;
    let upcomingOccurrences: ResolvedOccurrence[] = [];

    if (!row.cancelled) {
      if (row.recurringYearly) {
        nextOccurrence = resolveNextRecurringOccurrence(row.calendar, row.originalDate, today);
        upcomingOccurrences = projectOccurrencesInRange({
          calendar: row.calendar,
          originalDate: row.originalDate,
          solarDate: row.solarDate,
          recurringYearly: true,
          fromDate: today,
          toDate: addDaysToDateKey(today, 730),
        }).slice(0, 2);
      } else if (row.solarDate) {
        const solarKey = toUtcDateKey(row.solarDate);
        const occ: ResolvedOccurrence = {
          solarDate: solarKey,
          lunarDate: solarKeyToLunar(solarKey),
          fallbackRule: null,
        };
        if (solarKey >= today) {
          nextOccurrence = occ;
          upcomingOccurrences = [occ];
        }
      }
    }

    return {
      ...base,
      nextOccurrence,
      upcomingOccurrences,
    };
  }

  /**
   * UC-26 & UC-37 (B3-11): Xem danh sách sự kiện, lịch giỗ và sinh nhật sắp tới (mặc định 30 ngày tới theo giờ Việt Nam).
   * - Luôn loại trừ sự kiện đã hủy (`cancelled = false`).
   * - Sinh nhật chỉ lấy từ hồ sơ còn sống (`status = ALIVE`, có `birthDate`) và tôn trọng nghiêm ngặt
   *   `cau_hinh_rieng_tu.birthDateScope` (`PRIVATE` / `BRANCH` / `CLAN`) qua `canViewerSeeScope`.
   */
  async listUpcomingEvents(
    user: AuthUser,
    query: UpcomingEventsQueryDto = {},
  ): Promise<UpcomingEventsResultDto> {
    const viewer = await this.resolveViewerContext(user);
    const fromDate = query.from
      ? toUtcDateKey(parseStrictIsoDate(query.from, 'Ngày bắt đầu'))
      : getTodayVietnamDateKey();
    const days = Math.min(Math.max(query.days ?? 30, 1), 366);
    const toDate = addDaysToDateKey(fromDate, days);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);

    if (query.branchId) {
      this.assertCanViewBranchFilter(viewer, query.branchId);
    }

    const wantEvents = query.kind !== 'SINH_NHAT';
    const wantBirthdays =
      query.kind === 'SINH_NHAT' || (query.kind === undefined && query.includeBirthdays !== false);

    const [eventItems, birthdayItems] = await Promise.all([
      wantEvents
        ? this.getScheduledOccurrences({
            clanId: viewer.clanId,
            allowedBranchIds: viewer.isClanHead ? null : viewer.allowedBranchIds,
            branchId: query.branchId,
            kind:
              query.kind === 'LICH_GIO' || query.kind === 'SU_KIEN_THUONG' ? query.kind : undefined,
            fromDate,
            toDate,
            referenceDate: fromDate,
          })
        : Promise.resolve([]),
      wantBirthdays
        ? this.getUpcomingBirthdaysForViewer(user, viewer, {
            fromDate,
            toDate,
            referenceDate: fromDate,
            branchId: query.branchId,
          })
        : Promise.resolve([]),
    ]);

    const combined: UpcomingEventItemDto[] = [...eventItems, ...birthdayItems].sort((a, b) => {
      const dateCmp = a.solarDate.localeCompare(b.solarDate);
      if (dateCmp !== 0) return dateCmp;
      const kindCmp = a.kind.localeCompare(b.kind);
      if (kindCmp !== 0) return kindCmp;
      return a.eventId.localeCompare(b.eventId);
    });

    return {
      from: fromDate,
      to: toDate,
      items: combined.slice(0, limit),
    };
  }

  /**
   * B3-11 (UC-37): Chiếu sinh nhật sắp tới của các hồ sơ còn sống (`ALIVE`) trong dòng họ,
   * lọc nghiêm ngặt theo `cau_hinh_rieng_tu.birthDateScope` (`PRIVATE` / `BRANCH` / `CLAN`):
   * - Chủ hồ sơ và Trưởng họ: thấy cả `PRIVATE`, `BRANCH`, `CLAN`.
   * - Thành viên cùng chi / Trưởng chi đó: thấy `BRANCH` và `CLAN`, bị ẩn `PRIVATE`.
   * - Thành viên chi khác: chỉ thấy `CLAN`, bị ẩn `BRANCH` và `PRIVATE`.
   * - Hồ sơ `DECEASED` / `REMOVED` không bao giờ xuất hiện trong danh sách sinh nhật.
   */
  private async getUpcomingBirthdaysForViewer(
    user: AuthUser,
    viewer: ViewerContext,
    params: {
      fromDate: string;
      toDate: string;
      referenceDate: string;
      branchId?: string;
    },
  ): Promise<UpcomingEventItemDto[]> {
    const profiles = await this.prisma.memberProfile.findMany({
      where: {
        clanId: viewer.clanId,
        status: MemberStatus.ALIVE,
        birthDate: { not: null },
        ...(params.branchId ? { branchId: params.branchId } : {}),
      },
      select: {
        id: true,
        clanId: true,
        branchId: true,
        accountId: true,
        fullName: true,
        birthDate: true,
        status: true,
        branch: { select: { name: true } },
        privacy: { select: { birthDateScope: true } },
      },
    });

    const privacyViewer = {
      user,
      clanId: viewer.clanId,
      viewerBranchId: viewer.viewerBranchId,
      policy: this.policy,
    };

    const items: UpcomingEventItemDto[] = [];
    for (const profile of profiles) {
      if (profile.status !== MemberStatus.ALIVE || !profile.birthDate) {
        continue;
      }

      const birthDateIso = toUtcDateKey(profile.birthDate);
      const owner = isProfileOwner({ id: profile.id, accountId: profile.accountId ?? null }, user);
      const hasPrivacyOwner = profile.accountId !== null || profile.privacy != null;
      const birthDateScope =
        profile.privacy?.birthDateScope ?? DEFAULT_PRIVACY_SCOPES.birthDateScope;

      if (hasPrivacyOwner) {
        const { allowed } = canViewerSeeScope(
          birthDateScope,
          profile.branchId,
          owner,
          privacyViewer,
        );
        if (!allowed) {
          continue;
        }
      }

      const occurrences = projectOccurrencesInRange({
        calendar: CalendarType.SOLAR,
        originalDate: birthDateIso,
        solarDate: null,
        recurringYearly: true,
        fromDate: params.fromDate,
        toDate: params.toDate,
      });

      const birthYear = Number(birthDateIso.slice(0, 4));
      for (const occ of occurrences) {
        if (occ.solarDate < birthDateIso) {
          continue;
        }
        const occYear = Number(occ.solarDate.slice(0, 4));
        const turningAge = occYear - birthYear;
        const daysUntil = diffDaysBetweenDateKeys(occ.solarDate, params.referenceDate);
        items.push({
          eventId: `birthday:${profile.id}`,
          occurrenceKey: `birthday:${profile.id}:${occ.solarDate}`,
          clanId: profile.clanId,
          branchId: profile.branchId,
          branchName: profile.branch?.name ?? null,
          scope:
            profile.branchId && birthDateScope === VisibilityScope.BRANCH ? 'TRONG_CHI' : 'TOAN_HO',
          kind: 'SINH_NHAT',
          title: `Sinh nhật ${profile.fullName}`,
          description: turningAge > 0 ? `Mừng sinh nhật lần thứ ${turningAge}` : 'Mừng sinh nhật',
          location: null,
          calendar: CalendarType.SOLAR,
          originalDate: birthDateIso,
          originalDateLabel: formatOriginalDateLabel(CalendarType.SOLAR, birthDateIso, true),
          solarDate: occ.solarDate,
          lunarDate: occ.lunarDate,
          recurringYearly: true,
          sourceProfileId: profile.id,
          sourceProfileName: profile.fullName,
          cancelled: false,
          daysUntil,
          reminderWindow: this.classifyReminderWindow(daysUntil),
          fallbackRule: occ.fallbackRule,
          turningAge,
        });
      }
    }

    return items;
  }

  /**
   * Tiện ích quy đổi Âm <-> Dương lịch chuẩn Việt Nam (UTC+7) phục vụ form UI-15 / UI-16.
   */
  convertCalendar(query: ConvertCalendarQueryDto): ConvertCalendarResultDto {
    const { parsed, occurrence } = resolveOneTimeEventDate(query.calendar, query.date);
    let targetYearOccurrence: ResolvedOccurrence | null = null;
    if (query.targetYear !== undefined) {
      const inYear = projectOccurrencesInRange({
        calendar: parsed.calendar,
        originalDate: parsed.canonical,
        solarDate: null,
        recurringYearly: true,
        fromDate: `${query.targetYear}-01-01`,
        toDate: `${query.targetYear}-12-31`,
      });
      targetYearOccurrence =
        inYear[0] ?? resolveRecurringDateForCalendarYear(parsed, query.targetYear);
    }

    return {
      inputCalendar: query.calendar,
      originalDate: parsed.canonical,
      solarDate: occurrence.solarDate,
      lunarDate: occurrence.lunarDate,
      targetYearOccurrence,
    };
  }

  // ───────── EVENT SCHEDULE PROVIDER CONTRACT (B1-12 & B2-15) ─────────

  /**
   * Hợp đồng xuất thời điểm sự kiện cho Notification Scheduler (B1-12) và báo cáo lịch sắp tới (B2-15).
   * - Tuyệt đối loại trừ sự kiện đã hủy (`cancelled = false`).
   * - Mỗi kỳ sự kiện trả `occurrenceKey = "${eventId}:${solarDate}"` làm khóa chống gửi trùng.
   */
  async getScheduledOccurrences(
    params: QueryScheduledOccurrencesParams,
  ): Promise<ScheduledEventOccurrence[]> {
    const fromDate = toUtcDateKey(parseStrictIsoDate(params.fromDate, 'fromDate'));
    const toDate = toUtcDateKey(parseStrictIsoDate(params.toDate, 'toDate'));
    if (fromDate > toDate) {
      throw new BadRequestException(
        'Ngày bắt đầu (fromDate) không được lớn hơn ngày kết thúc (toDate)',
      );
    }
    if (diffDaysBetweenDateKeys(toDate, fromDate) > MAX_EVENT_QUERY_RANGE_DAYS) {
      throw new BadRequestException(
        `Khoảng thời gian truy vấn không được vượt quá ${MAX_EVENT_QUERY_RANGE_DAYS} ngày`,
      );
    }
    const referenceDate = params.referenceDate
      ? toUtcDateKey(parseStrictIsoDate(params.referenceDate, 'referenceDate'))
      : getTodayVietnamDateKey();

    const fromDateObj = parseStrictIsoDate(fromDate, 'fromDate');
    const toDateObj = parseStrictIsoDate(toDate, 'toDate');

    const andConditions: Prisma.EventWhereInput[] = [
      { cancelled: false },
      {
        OR: [
          { recurringYearly: true },
          {
            solarDate: {
              gte: fromDateObj,
              lte: toDateObj,
            },
          },
        ],
      },
    ];

    if (params.clanId) {
      andConditions.push({ clanId: params.clanId });
    }
    if (params.branchId) {
      andConditions.push({ branchId: params.branchId });
    } else if (Array.isArray(params.allowedBranchIds)) {
      andConditions.push({
        OR: [
          { branchId: null },
          ...(params.allowedBranchIds.length > 0
            ? [{ branchId: { in: params.allowedBranchIds } }]
            : []),
        ],
      });
    }
    if (params.kind === 'LICH_GIO') {
      andConditions.push({ sourceProfileId: { not: null } });
    } else if (params.kind === 'SU_KIEN_THUONG') {
      andConditions.push({ sourceProfileId: null });
    }

    const rows = await this.prisma.event.findMany({
      where: { AND: andConditions },
      include: { branch: { select: { name: true } } },
      orderBy: [{ solarDate: 'asc' }, { id: 'asc' }],
    });

    const profileMap = await this.loadSourceProfiles(rows.map((r) => r.sourceProfileId));
    const results: ScheduledEventOccurrence[] = [];

    for (const row of rows) {
      const display = this.resolveDisplayFields(row, profileMap);
      const occurrences = projectOccurrencesInRange({
        calendar: row.calendar,
        originalDate: row.originalDate,
        solarDate: row.solarDate,
        recurringYearly: row.recurringYearly,
        fromDate,
        toDate,
      });

      for (const occ of occurrences) {
        const daysUntil = diffDaysBetweenDateKeys(occ.solarDate, referenceDate);
        results.push({
          eventId: row.id,
          occurrenceKey: `${row.id}:${occ.solarDate}`,
          clanId: row.clanId,
          branchId: row.branchId,
          branchName: row.branch?.name ?? null,
          scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          kind: row.sourceProfileId ? 'LICH_GIO' : 'SU_KIEN_THUONG',
          title: display.title,
          description: display.description,
          location: row.location,
          calendar: row.calendar,
          originalDate: row.originalDate,
          originalDateLabel: formatOriginalDateLabel(
            row.calendar,
            row.originalDate,
            row.recurringYearly,
          ),
          solarDate: occ.solarDate,
          lunarDate: occ.lunarDate,
          recurringYearly: row.recurringYearly,
          sourceProfileId: row.sourceProfileId,
          sourceProfileName: display.sourceProfileName,
          cancelled: false,
          daysUntil,
          reminderWindow: this.classifyReminderWindow(daysUntil),
          fallbackRule: occ.fallbackRule,
        });
      }
    }

    results.sort((a, b) => {
      const dateCmp = a.solarDate.localeCompare(b.solarDate);
      if (dateCmp !== 0) return dateCmp;
      return a.eventId.localeCompare(b.eventId);
    });

    return results;
  }

  /**
   * B1-12 Reminder Scheduler contract: trả về các kỳ sự kiện đúng mốc nhắc (mặc định T-7 và T-1).
   * Luôn loại trừ sự kiện đã hủy (`cancelled = true`).
   */
  async getReminderCandidates(
    referenceDate: string = getTodayVietnamDateKey(),
    reminderOffsetsDays: number[] = [7, 1],
    clanId?: string,
  ): Promise<ScheduledEventOccurrence[]> {
    const normalizedRef = toUtcDateKey(parseStrictIsoDate(referenceDate, 'referenceDate'));
    const validOffsets = Array.from(
      new Set(reminderOffsetsDays.filter((d) => Number.isInteger(d) && d >= 0)),
    );
    if (validOffsets.length === 0) {
      return [];
    }

    const minOffset = Math.min(...validOffsets);
    const maxOffset = Math.max(...validOffsets);
    const fromDate = addDaysToDateKey(normalizedRef, minOffset);
    const toDate = addDaysToDateKey(normalizedRef, maxOffset);

    const allInWindow = await this.getScheduledOccurrences({
      clanId,
      fromDate,
      toDate,
      referenceDate: normalizedRef,
    });

    const offsetSet = new Set(validOffsets);
    return allInWindow.filter((occ) => offsetSet.has(occ.daysUntil));
  }

  // ───────── PRIVATE HELPERS ─────────

  private async resolveViewerContext(user: AuthUser): Promise<ViewerContext> {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId =
      user.profileId ?? user.profileLinks?.find((l) => l.clanId === clanId)?.profileId ?? null;
    const profile = profileId
      ? await this.prisma.memberProfile.findUnique({
          where: { id: profileId },
          select: { id: true, branchId: true },
        })
      : null;

    const isClanHead = this.policy.isClanHead(user, clanId);
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
          .map((r) => r.branchId!),
      ),
    );
    const allowedBranchIds = Array.from(
      new Set([...(profile?.branchId ? [profile.branchId] : []), ...managedBranchIds]),
    );

    return {
      clanId,
      viewerBranchId: profile?.branchId ?? null,
      isClanHead,
      managedBranchIds,
      allowedBranchIds,
    };
  }

  private async resolveManagedBranchForWrite(
    user: AuthUser,
    viewer: ViewerContext,
    scope?: EventScopeType,
    branchId?: string | null,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string | null> {
    if (scope === 'TOAN_HO' && branchId !== undefined && branchId !== null) {
      throw new BadRequestException('Sự kiện phạm vi Toàn họ không được gán chi nhánh cụ thể');
    }

    let targetBranchId: string | null;
    if (scope === 'TOAN_HO') {
      targetBranchId = null;
    } else if (scope === 'TRONG_CHI') {
      targetBranchId =
        branchId ?? (viewer.managedBranchIds.length === 1 ? viewer.managedBranchIds[0] : null);
      if (!targetBranchId) {
        throw new BadRequestException('Vui lòng chọn chi nhánh cho sự kiện phạm vi Trong chi');
      }
    } else {
      targetBranchId = branchId ?? null;
    }

    if (targetBranchId !== null) {
      const branch = await db.branch.findUnique({
        where: { id: targetBranchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== viewer.clanId) {
        throw new BadRequestException('Chi được chọn không tồn tại trong dòng họ');
      }
    }

    this.policy.assertCanManageBranch(user, viewer.clanId, targetBranchId);
    return targetBranchId;
  }

  private assertCanViewEventScope(
    event: { clanId: string; branchId: string | null },
    viewer: ViewerContext,
  ): void {
    if (event.clanId !== viewer.clanId) {
      throw new NotFoundException('Không tìm thấy sự kiện');
    }
    if (event.branchId && !viewer.isClanHead && !viewer.allowedBranchIds.includes(event.branchId)) {
      throw new ForbiddenException('Bạn không có quyền xem sự kiện thuộc chi khác');
    }
  }

  private assertCanViewBranchFilter(viewer: ViewerContext, branchId: string): void {
    if (!viewer.isClanHead && !viewer.allowedBranchIds.includes(branchId)) {
      throw new ForbiddenException('Bạn không có quyền xem sự kiện thuộc chi khác');
    }
  }

  private buildScopedWhere(
    viewer: ViewerContext,
    query: ListEventsQueryDto,
    removedProfileIds: string[] = [],
  ): Prisma.EventWhereInput | null {
    const where: Prisma.EventWhereInput = {
      clanId: viewer.clanId,
      ...(query.includeCancelled ? {} : { cancelled: false }),
      ...(query.calendar ? { calendar: query.calendar } : {}),
    };

    if (query.kind === 'LICH_GIO') {
      where.sourceProfileId = { not: null };
    } else if (query.kind === 'SU_KIEN_THUONG') {
      where.sourceProfileId = null;
    }

    if (query.branchId) {
      if (query.scope === 'TOAN_HO') {
        throw new BadRequestException('Không thể lọc đồng thời scope=TOAN_HO và branchId');
      }
      this.assertCanViewBranchFilter(viewer, query.branchId);
      where.branchId = query.branchId;
    } else if (query.scope === 'TOAN_HO') {
      where.branchId = null;
    } else if (query.scope === 'TRONG_CHI') {
      if (viewer.isClanHead) {
        where.branchId = { not: null };
      } else if (viewer.allowedBranchIds.length > 0) {
        where.branchId = { in: viewer.allowedBranchIds };
      } else {
        return null;
      }
    } else if (!viewer.isClanHead) {
      where.OR = [
        { branchId: null },
        ...(viewer.allowedBranchIds.length > 0
          ? [{ branchId: { in: viewer.allowedBranchIds } }]
          : []),
      ];
    }

    const search = query.search?.trim();
    if (search) {
      if (removedProfileIds.length === 0) {
        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
              { location: { contains: search, mode: 'insensitive' } },
            ],
          },
        ];
      } else {
        // BR-13: Không khớp `search` lên `title`/`description` gốc của lịch giỗ thuộc hồ sơ REMOVED
        // để tránh rò rỉ gián tiếp tên thật; chỉ khớp theo tiêu đề ẩn danh hoặc `location`.
        const matchesMaskedTitle = 'ngày giỗ (khuyết danh)'.includes(search.toLowerCase());
        const removedMatchCondition: Prisma.EventWhereInput = matchesMaskedTitle
          ? { sourceProfileId: { in: removedProfileIds } }
          : {
              AND: [
                { sourceProfileId: { in: removedProfileIds } },
                { location: { contains: search, mode: 'insensitive' } },
              ],
            };

        where.AND = [
          ...(Array.isArray(where.AND) ? where.AND : []),
          {
            OR: [
              {
                AND: [
                  {
                    OR: [
                      { sourceProfileId: null },
                      { sourceProfileId: { notIn: removedProfileIds } },
                    ],
                  },
                  {
                    OR: [
                      { title: { contains: search, mode: 'insensitive' } },
                      { description: { contains: search, mode: 'insensitive' } },
                      { location: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                ],
              },
              removedMatchCondition,
            ],
          },
        ];
      }
    }

    return where;
  }

  private resolveQueryDateRange(query: ListEventsQueryDto): { from: string; to: string } | null {
    if (query.from || query.to) {
      const today = getTodayVietnamDateKey();
      const from = query.from
        ? toUtcDateKey(parseStrictIsoDate(query.from, 'Ngày bắt đầu (from)'))
        : `${today.slice(0, 4)}-01-01`;
      const to = query.to
        ? toUtcDateKey(parseStrictIsoDate(query.to, 'Ngày kết thúc (to)'))
        : `${from.slice(0, 4)}-12-31`;
      if (from > to) {
        throw new BadRequestException('Ngày bắt đầu (from) không được lớn hơn ngày kết thúc (to)');
      }
      if (diffDaysBetweenDateKeys(to, from) > MAX_EVENT_QUERY_RANGE_DAYS) {
        throw new BadRequestException(
          `Khoảng thời gian truy vấn không được vượt quá ${MAX_EVENT_QUERY_RANGE_DAYS} ngày`,
        );
      }
      return { from, to };
    }

    if (query.year !== undefined || query.month !== undefined) {
      const targetYear = query.year ?? Number(getTodayVietnamDateKey().slice(0, 4));
      if (query.month !== undefined) {
        return getSolarMonthBounds(targetYear, query.month);
      }
      return {
        from: `${targetYear}-01-01`,
        to: `${targetYear}-12-31`,
      };
    }

    return null;
  }

  private resolveEventDateForStorage(
    calendar: CalendarType,
    rawOriginalDate: string,
    recurringYearly: boolean,
  ): { canonicalOriginalDate: string; occurrence: ResolvedOccurrence } {
    if (recurringYearly) {
      const parsed = parseAndValidateOriginalDate(calendar, rawOriginalDate, {
        strictMonthLength: false,
        fieldLabel: 'Ngày sự kiện',
      });
      const occurrence = resolveNextRecurringOccurrence(calendar, parsed.canonical);
      return { canonicalOriginalDate: parsed.canonical, occurrence };
    }

    const { parsed, occurrence } = resolveOneTimeEventDate(calendar, rawOriginalDate);
    return { canonicalOriginalDate: parsed.canonical, occurrence };
  }

  private resolveExistingOccurrence(existing: Event): {
    canonicalOriginalDate: string;
    occurrence: ResolvedOccurrence;
  } {
    if (existing.solarDate) {
      const solarKey = toUtcDateKey(existing.solarDate);
      return {
        canonicalOriginalDate: existing.originalDate,
        occurrence: {
          solarDate: solarKey,
          lunarDate: solarKeyToLunar(solarKey),
          fallbackRule: null,
        },
      };
    }
    return this.resolveEventDateForStorage(
      existing.calendar,
      existing.originalDate,
      existing.recurringYearly,
    );
  }

  private classifyReminderWindow(daysUntil: number): EventReminderWindow {
    if (daysUntil === 7) return 'T_MINUS_7';
    if (daysUntil === 1) return 'T_MINUS_1';
    if (daysUntil === 0) return 'TODAY';
    return 'OTHER';
  }

  private async loadSourceProfiles(
    sourceProfileIds: Array<string | null>,
  ): Promise<Map<string, SourceProfileSummary>> {
    const uniqueIds = Array.from(
      new Set(
        sourceProfileIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    if (uniqueIds.length === 0) {
      return new Map();
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, fullName: true, status: true },
    });

    return new Map(
      profiles.map((p) => {
        const isRemoved = p.status === MemberStatus.REMOVED;
        return [
          p.id,
          {
            displayName: isRemoved ? 'Khuyết danh' : p.fullName,
            isRemoved,
          },
        ];
      }),
    );
  }

  private resolveDisplayFields(
    row: Event,
    sourceProfiles: Map<string, SourceProfileSummary>,
  ): EventDisplayFields {
    const profile = row.sourceProfileId ? sourceProfiles.get(row.sourceProfileId) : undefined;
    return resolveEventDisplayFields(row, profile);
  }

  private toEventView(
    row: EventWithBranch,
    user: AuthUser,
    sourceProfiles: Map<string, SourceProfileSummary>,
    projectedOccurrence?: ResolvedOccurrence,
  ): EventViewDto {
    const storedSolarKey = row.solarDate ? toUtcDateKey(row.solarDate) : null;
    const effectiveSolarKey = projectedOccurrence?.solarDate ?? storedSolarKey;
    const lunarDate =
      projectedOccurrence?.lunarDate ??
      (effectiveSolarKey ? solarKeyToLunar(effectiveSolarKey) : null);
    const display = this.resolveDisplayFields(row, sourceProfiles);

    return {
      id: row.id,
      clanId: row.clanId,
      branchId: row.branchId,
      branchName: row.branch?.name ?? null,
      scope: row.branchId ? 'TRONG_CHI' : 'TOAN_HO',
      kind: row.sourceProfileId ? 'LICH_GIO' : 'SU_KIEN_THUONG',
      title: display.title,
      description: display.description,
      location: row.location,
      calendar: row.calendar,
      originalDate: row.originalDate,
      originalDateLabel: formatOriginalDateLabel(
        row.calendar,
        row.originalDate,
        row.recurringYearly,
      ),
      solarDate: storedSolarKey,
      occurrenceDate: effectiveSolarKey,
      lunarDate,
      recurringYearly: row.recurringYearly,
      sourceProfileId: row.sourceProfileId,
      sourceProfileName: display.sourceProfileName,
      cancelled: row.cancelled,
      fallbackRule: projectedOccurrence?.fallbackRule ?? null,
      reminderEligible: !row.cancelled && effectiveSolarKey !== null,
      canManage: this.policy.canManageBranch(user, row.clanId, row.branchId),
    };
  }
}
