import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { CalendarType, Event, MemberStatus, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  GENEALOGY_DEATH_DATE_UPDATED_EVENT,
  GENEALOGY_DOMAIN_EVENT_BUS,
  GENEALOGY_MEMBER_DECEASED_EVENT,
  GenealogyDomainEventPublisher,
  MemberDeceasedEvent,
} from '../genealogy/death-record.events';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  parseStrictIsoDate,
  resolveMemberClanId,
  toUtcDateKey,
} from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { SyncMemorialEventsDto } from './dto';
import {
  ClanEventDomainEvent,
  EVENT_AUDIT_ENTITY_TYPE,
  EVENT_DOMAIN_EVENT_BUS,
  EVENT_MEMORIAL_GENERATED,
  EVENT_MEMORIAL_UPDATED,
  EventDomainEventPublisher,
} from './event.events';
import {
  CalendarFallbackRule,
  formatOriginalDateLabel,
  parseAndValidateOriginalDate,
  projectOccurrencesInRange,
  ResolvedOccurrence,
  resolveNextRecurringOccurrence,
  resolveRecurringDateForCalendarYear,
  solarKeyToLunar,
} from './lunar-calendar';

export interface UpsertMemorialInput {
  clanId: string;
  branchId: string | null;
  profileId: string;
  fullName: string;
  deathDate: string;
  deathCalendar: CalendarType;
  /**
   * - Chuỗi hoặc `null`: gán khi tạo mới lịch giỗ (UC-14).
   * - `undefined`: không chạm vào `Event.location` khi cập nhật ngày mất (bảo toàn địa điểm tổ chức giỗ hiện có).
   */
  burialPlace?: string | null;
  actorId: string | null;
  sourceEventId?: string;
  reason?: string | null;
  /** Năm dương lịch mục tiêu (dùng khi đồng bộ backfill); bỏ trống sẽ tự chọn kỳ giỗ kế tiếp từ hôm nay giờ VN */
  targetYear?: number;
  /** Nếu `true`, bỏ qua bản ghi lịch giỗ đã bị quản lý hủy trước đó */
  skipIfCancelled?: boolean;
  /** `true` khi gọi từ đồng bộ hàng loạt (`POST /events/memorials/sync`), để B3-17 không tạo hàng loạt thẻ lên bảng tin */
  isBulkSync?: boolean;
}

export interface UpsertMemorialResult {
  action: 'CREATED' | 'UPDATED' | 'SKIPPED';
  event: Event;
  occurrence: ResolvedOccurrence;
}

export interface SyncMemorialEventsResult {
  targetYear: number | null;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  events: Array<{
    id: string;
    sourceProfileId: string | null;
    title: string;
    calendar: CalendarType;
    originalDate: string;
    solarDate: string | null;
    action: 'CREATED' | 'UPDATED' | 'SKIPPED';
    fallbackRule: CalendarFallbackRule | null;
  }>;
}

/**
 * B2-09 (UC-15): Dịch vụ tự động sinh và đồng bộ lịch giỗ từ ngày mất đã duyệt (B2-08 / UC-14).
 *
 * - Tự động lắng nghe `GenealogyDomainEventBus` (`genealogy.member.deceased` và
 *   `genealogy.member.death_date_updated`) khi module khởi tạo.
 * - Đảm bảo mỗi hồ sơ quá cố chỉ có tối đa 1 bản ghi lịch giỗ gốc (`recurringYearly = true`,
 *   `sourceProfileId = profileId`) thông qua PostgreSQL advisory lock trong transaction.
 * - Áp dụng quy tắc đổi âm/dương lịch Việt Nam (UTC+7), năm nhuận dương lịch (29/02 -> 28/02),
 *   tháng nhuận âm lịch và tháng thiếu (30 -> 29 Âm lịch).
 * - Chỉ phát sự kiện `events.memorial.generated` / `events.memorial.updated` cho B3-17 SAU khi
 *   transaction commit thành công.
 */
@Injectable()
export class MemorialCalendarService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MemorialCalendarService.name);
  private unsubscribeGenealogyEvents: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(GENEALOGY_DOMAIN_EVENT_BUS)
    private readonly genealogyEvents?: GenealogyDomainEventPublisher,
    @Optional()
    @Inject(EVENT_DOMAIN_EVENT_BUS)
    private readonly eventBus?: EventDomainEventPublisher,
  ) {}

  onModuleInit(): void {
    if (this.genealogyEvents) {
      this.unsubscribeGenealogyEvents = this.genealogyEvents.onMemberDeceased(async (event) => {
        await this.handleMemberDeceasedEvent(event);
      });
    }
  }

  onModuleDestroy(): void {
    if (this.unsubscribeGenealogyEvents) {
      this.unsubscribeGenealogyEvents();
      this.unsubscribeGenealogyEvents = null;
    }
  }

  /**
   * Handler lắng nghe sự kiện từ B2-08 (`GenealogyDomainEventBus`).
   * - `genealogy.member.deceased`: sinh lịch giỗ mới (idempotent nếu chạy lặp).
   * - `genealogy.member.death_date_updated`: cập nhật ngày gốc / loại lịch / ngày dương lịch,
   *   giữ nguyên địa điểm (`location`) hiện có khi `burialPlace === undefined`.
   */
  async handleMemberDeceasedEvent(event: MemberDeceasedEvent): Promise<UpsertMemorialResult> {
    const isDateUpdate = event.eventType === GENEALOGY_DEATH_DATE_UPDATED_EVENT;
    const reason = isDateUpdate
      ? 'Tự động cập nhật lịch giỗ sau khi ngày mất thay đổi (UC-15)'
      : 'Tự động sinh lịch giỗ sau khi phê duyệt ghi nhận qua đời (UC-14 / UC-15)';

    const result = await this.upsertMemorialForProfile({
      clanId: event.clanId,
      branchId: event.branchId,
      profileId: event.profileId,
      fullName: event.fullName,
      deathDate: event.deathDate,
      deathCalendar: event.deathCalendar,
      // Chỉ truyền burialPlace khi sự kiện có khai báo tường minh (undefined ở death_date_updated sẽ giữ nguyên location cũ)
      ...(event.burialPlace !== undefined ? { burialPlace: event.burialPlace } : {}),
      actorId: event.approverId,
      sourceEventId: event.eventId,
      reason,
      skipIfCancelled: false,
    });

    this.logger.debug(
      `UC-15 [${result.action}] lịch giỗ ${result.event.id} cho hồ sơ ${event.profileId} (solarDate=${result.occurrence.solarDate})`,
    );
    return result;
  }

  /**
   * Tạo mới hoặc cập nhật lịch giỗ một cách nguyên tử & idempotent cho 1 hồ sơ đã mất.
   */
  async upsertMemorialForProfile(input: UpsertMemorialInput): Promise<UpsertMemorialResult> {
    const deathCalendar = input.deathCalendar ?? CalendarType.SOLAR;
    const parsed = parseAndValidateOriginalDate(deathCalendar, input.deathDate, {
      strictMonthLength: false,
      fieldLabel: 'Ngày mất',
    });

    const occurrence = this.resolveMemorialOccurrence(parsed.calendar, parsed.canonical, input.targetYear);
    const solarDateObj = parseStrictIsoDate(occurrence.solarDate, 'Ngày dương lịch kỳ giỗ');
    const generatedTitle = `Ngày giỗ ${input.fullName.trim()}`;
    const generatedDescription = this.buildMemorialDescription(
      input.fullName.trim(),
      deathCalendar,
      parsed.canonical,
      occurrence,
    );

    let postCommitEvent: ClanEventDomainEvent | null = null;

    const txResult = await this.prisma.$transaction(async (tx) => {
      // Khóa theo sourceProfileId để đồng thời 2 luồng sinh/sync lịch giỗ chỉ tạo duy nhất 1 bản ghi.
      await acquireTxAdvisoryLock(tx, 'memorial_event', input.profileId);

      const existing = await tx.event.findFirst({
        where: {
          clanId: input.clanId,
          sourceProfileId: input.profileId,
        },
        orderBy: { id: 'asc' },
      });

      if (!existing) {
        const created = await tx.event.create({
          data: {
            clanId: input.clanId,
            branchId: input.branchId,
            title: generatedTitle,
            description: generatedDescription,
            location: input.burialPlace?.trim() || null,
            calendar: deathCalendar,
            originalDate: parsed.canonical,
            solarDate: solarDateObj,
            recurringYearly: true,
            sourceProfileId: input.profileId,
            cancelled: false,
          },
        });

        await this.audit.log({
          actorId: input.actorId,
          action: 'GENERATE_MEMORIAL_EVENT',
          entityType: EVENT_AUDIT_ENTITY_TYPE,
          entityId: created.id,
          before: null,
          after: {
            ...created,
            solarDate: occurrence.solarDate,
            fallbackRule: occurrence.fallbackRule,
          },
          reason: input.reason ?? 'Tự động sinh lịch giỗ (UC-15)',
          tx,
        });

        postCommitEvent = {
          eventType: EVENT_MEMORIAL_GENERATED,
          eventId: input.sourceEventId
            ? `memorial:gen:${input.profileId}:${input.sourceEventId}`
            : `memorial:gen:${created.id}:${occurrence.solarDate}`,
          entityId: created.id,
          clanId: created.clanId,
          branchId: created.branchId,
          scope: created.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          kind: 'LICH_GIO',
          title: created.title,
          description: created.description,
          location: created.location,
          calendar: created.calendar,
          originalDate: created.originalDate,
          solarDate: occurrence.solarDate,
          lunarDate: occurrence.lunarDate,
          recurringYearly: true,
          sourceProfileId: created.sourceProfileId,
          cancelled: false,
          fallbackRule: occurrence.fallbackRule,
          actorId: input.actorId,
          reason: input.reason ?? null,
          occurredAt: new Date().toISOString(),
          ...(input.isBulkSync ? { isBulkSync: true } : {}),
        };

        return { action: 'CREATED' as const, event: created, occurrence };
      }

      if (existing.cancelled && input.skipIfCancelled) {
        return { action: 'SKIPPED' as const, event: existing, occurrence };
      }

      const existingSolarKey = existing.solarDate ? toUtcDateKey(existing.solarDate) : null;
      const nextLocation =
        input.burialPlace !== undefined ? input.burialPlace?.trim() || null : existing.location;
      const nextTitle = existing.title.startsWith('Ngày giỗ ') ? generatedTitle : existing.title;

      const hasChanged =
        existing.title !== nextTitle ||
        existing.originalDate !== parsed.canonical ||
        existing.calendar !== deathCalendar ||
        existingSolarKey !== occurrence.solarDate ||
        existing.location !== nextLocation ||
        !existing.recurringYearly;

      if (!hasChanged) {
        return { action: 'SKIPPED' as const, event: existing, occurrence };
      }

      const updated = await tx.event.update({
        where: { id: existing.id },
        data: {
          title: nextTitle,
          calendar: deathCalendar,
          originalDate: parsed.canonical,
          solarDate: solarDateObj,
          recurringYearly: true,
          location: nextLocation,
          // Chỉ cập nhật mô tả tự động nếu mô tả trước đó là mô tả tự động hoặc trống
          ...(existing.description === null || existing.description.startsWith('Lịch giỗ tự động')
            ? { description: generatedDescription }
            : {}),
        },
      });

      await this.audit.log({
        actorId: input.actorId,
        action: 'UPDATE_MEMORIAL_EVENT',
        entityType: EVENT_AUDIT_ENTITY_TYPE,
        entityId: updated.id,
        before: {
          ...existing,
          solarDate: existingSolarKey,
        },
        after: {
          ...updated,
          solarDate: occurrence.solarDate,
          fallbackRule: occurrence.fallbackRule,
        },
        reason: input.reason ?? 'Cập nhật lịch giỗ theo ngày mất mới (UC-15)',
        tx,
      });

      if (!updated.cancelled) {
        postCommitEvent = {
          eventType: EVENT_MEMORIAL_UPDATED,
          eventId: input.sourceEventId
            ? `memorial:upd:${input.profileId}:${input.sourceEventId}`
            : `memorial:upd:${updated.id}:${occurrence.solarDate}`,
          entityId: updated.id,
          clanId: updated.clanId,
          branchId: updated.branchId,
          scope: updated.branchId ? 'TRONG_CHI' : 'TOAN_HO',
          kind: 'LICH_GIO',
          title: updated.title,
          description: updated.description,
          location: updated.location,
          calendar: updated.calendar,
          originalDate: updated.originalDate,
          solarDate: occurrence.solarDate,
          lunarDate: occurrence.lunarDate,
          recurringYearly: true,
          sourceProfileId: updated.sourceProfileId,
          cancelled: updated.cancelled,
          fallbackRule: occurrence.fallbackRule,
          actorId: input.actorId,
          reason: input.reason ?? null,
          occurredAt: new Date().toISOString(),
          ...(input.isBulkSync ? { isBulkSync: true } : {}),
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
      }

      return { action: 'UPDATED' as const, event: updated, occurrence };
    });

    if (postCommitEvent) {
      this.eventBus?.publishEvent(postCommitEvent);
    }

    return txResult;
  }

  /**
   * Đồng bộ (backfill / rollover) lịch giỗ cho toàn bộ hồ sơ đã mất có `deathDate` trong phạm vi quản lý.
   * - Trưởng họ: đồng bộ toàn họ hoặc 1 chi cụ thể.
   * - Trưởng chi: chỉ đồng bộ trong phạm vi chi của mình.
   * - Idempotent: chạy lặp lại nhiều lần không tạo trùng bản ghi lịch giỗ.
   */
  async syncMemorialEvents(
    user: AuthUser,
    dto: SyncMemorialEventsDto = {},
  ): Promise<SyncMemorialEventsResult> {
    const clanId = resolveMemberClanId(this.policy, user);

    let targetBranchId: string | undefined = dto.branchId;
    if (targetBranchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: targetBranchId },
        select: { id: true, clanId: true },
      });
      if (!branch || branch.clanId !== clanId) {
        throw new BadRequestException('Chi được chọn không tồn tại trong dòng họ');
      }
      this.policy.assertCanManageBranch(user, clanId, targetBranchId);
    } else if (!this.policy.isClanHead(user, clanId)) {
      const managedBranchIds = user.roles
        .filter((r) => r.clanId === clanId && r.type === RoleType.BRANCH_HEAD && r.branchId)
        .map((r) => r.branchId!);
      if (managedBranchIds.length === 1) {
        targetBranchId = managedBranchIds[0];
      } else if (managedBranchIds.length > 1) {
        throw new BadRequestException('Vui lòng chỉ định branchId cần đồng bộ lịch giỗ');
      } else {
        this.policy.assertCanManageBranch(user, clanId, null);
      }
    }

    const MEMORIAL_SYNC_BATCH_SIZE = 200;
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const events: SyncMemorialEventsResult['events'] = [];
    let lastId: string | undefined;

    while (true) {
      const deceasedProfiles = await this.prisma.memberProfile.findMany({
        where: {
          clanId,
          status: MemberStatus.DECEASED,
          deathDate: { not: null },
          ...(targetBranchId ? { branchId: targetBranchId } : {}),
        },
        select: {
          id: true,
          fullName: true,
          branchId: true,
          deathDate: true,
          deathCalendar: true,
        },
        orderBy: { id: 'asc' },
        ...(lastId ? { cursor: { id: lastId }, skip: 1 } : {}),
        take: MEMORIAL_SYNC_BATCH_SIZE,
      });

      if (deceasedProfiles.length === 0) {
        break;
      }

      const profileIds = deceasedProfiles.map((p) => p.id);
      const existingEvents = await this.prisma.event.findMany({
        where: { clanId, sourceProfileId: { in: profileIds } },
        select: {
          id: true,
          sourceProfileId: true,
          title: true,
          calendar: true,
          originalDate: true,
          solarDate: true,
          recurringYearly: true,
          cancelled: true,
        },
        orderBy: { id: 'asc' },
      });
      const existingByProfileId = new Map<string, (typeof existingEvents)[number]>();
      for (const ev of existingEvents) {
        if (ev.sourceProfileId && !existingByProfileId.has(ev.sourceProfileId)) {
          existingByProfileId.set(ev.sourceProfileId, ev);
        }
      }

      for (const profile of deceasedProfiles) {
        if (!profile.deathDate) continue;
        const deathDateKey = toUtcDateKey(profile.deathDate);
        const deathCalendar = profile.deathCalendar ?? CalendarType.SOLAR;
        const existing = existingByProfileId.get(profile.id);
        if (existing) {
          const parsed = parseAndValidateOriginalDate(deathCalendar, deathDateKey, {
            strictMonthLength: false,
            fieldLabel: 'Ngày mất',
          });
          const occurrence = this.resolveMemorialOccurrence(
            parsed.calendar,
            parsed.canonical,
            dto.targetYear,
          );
          const generatedTitle = `Ngày giỗ ${profile.fullName.trim()}`;
          const nextTitle = existing.title.startsWith('Ngày giỗ ')
            ? generatedTitle
            : existing.title;
          const existingSolarKey = existing.solarDate ? toUtcDateKey(existing.solarDate) : null;

          if (
            existing.cancelled ||
            (existing.title === nextTitle &&
              existing.originalDate === parsed.canonical &&
              existing.calendar === deathCalendar &&
              existingSolarKey === occurrence.solarDate &&
              existing.recurringYearly)
          ) {
            skippedCount++;
            events.push({
              id: existing.id,
              sourceProfileId: existing.sourceProfileId,
              title: existing.title,
              calendar: existing.calendar,
              originalDate: existing.originalDate,
              solarDate: existingSolarKey,
              action: 'SKIPPED',
              fallbackRule: occurrence.fallbackRule,
            });
            continue;
          }
        }

        const res = await this.upsertMemorialForProfile({
          clanId,
          branchId: profile.branchId,
          profileId: profile.id,
          fullName: profile.fullName,
          deathDate: deathDateKey,
          deathCalendar,
          actorId: user.id,
          targetYear: dto.targetYear,
          reason: dto.targetYear
            ? `Đồng bộ lịch giỗ tự động cho năm ${dto.targetYear} (UC-15)`
            : 'Đồng bộ lịch giỗ tự động cho hồ sơ đã mất (UC-15)',
          skipIfCancelled: true,
          isBulkSync: true,
        });

        if (res.action === 'CREATED') createdCount++;
        else if (res.action === 'UPDATED') updatedCount++;
        else skippedCount++;

        events.push({
          id: res.event.id,
          sourceProfileId: res.event.sourceProfileId,
          title: res.event.title,
          calendar: res.event.calendar,
          originalDate: res.event.originalDate,
          solarDate: res.event.solarDate ? toUtcDateKey(res.event.solarDate) : null,
          action: res.action,
          fallbackRule: res.occurrence.fallbackRule,
        });
      }

      if (deceasedProfiles.length < MEMORIAL_SYNC_BATCH_SIZE) {
        break;
      }
      lastId = deceasedProfiles[deceasedProfiles.length - 1].id;
    }

    return {
      targetYear: dto.targetYear ?? null,
      createdCount,
      updatedCount,
      skippedCount,
      events,
    };
  }

  /**
   * Tính ngày Dương lịch kỳ giỗ:
   * - Nếu có `targetYear`: chiếu vào đúng năm Dương lịch `targetYear` (1 kỳ hợp lệ cho năm đó).
   * - Nếu không truyền `targetYear`: tìm kỳ giỗ kế tiếp tính từ hôm nay theo giờ Việt Nam (`Asia/Ho_Chi_Minh`).
   */
  resolveMemorialOccurrence(
    calendar: CalendarType,
    originalDate: string,
    targetYear?: number,
    referenceSolarDate: string = getTodayVietnamDateKey(),
  ): ResolvedOccurrence {
    if (targetYear !== undefined) {
      const inYear = projectOccurrencesInRange({
        calendar,
        originalDate,
        solarDate: null,
        recurringYearly: true,
        fromDate: `${targetYear}-01-01`,
        toDate: `${targetYear}-12-31`,
      });
      if (inYear.length > 0) {
        return inYear.find((occ) => occ.solarDate >= referenceSolarDate) ?? inYear[0];
      }
      const parsed = parseAndValidateOriginalDate(calendar, originalDate, {
        strictMonthLength: false,
        fieldLabel: 'Ngày mất',
      });
      return resolveRecurringDateForCalendarYear(parsed, targetYear);
    }

    return resolveNextRecurringOccurrence(calendar, originalDate, referenceSolarDate);
  }

  private buildMemorialDescription(
    fullName: string,
    calendar: CalendarType,
    canonicalOriginalDate: string,
    occurrence: ResolvedOccurrence,
  ): string {
    const label = formatOriginalDateLabel(calendar, canonicalOriginalDate, true);
    const solarParts = occurrence.solarDate.split('-');
    const solarDisplay = `${solarParts[2]}/${solarParts[1]}/${solarParts[0]}`;
    const lunarInfo = occurrence.lunarDate ?? solarKeyToLunar(occurrence.solarDate);
    let note = '';
    if (occurrence.fallbackRule === 'SOLAR_FEB29_TO_FEB28') {
      note = ' (quy đổi 29/02 sang 28/02 do năm không nhuận)';
    } else if (occurrence.fallbackRule === 'LUNAR_DAY30_TO_DAY29') {
      note = ' (quy đổi ngày 30 sang 29 Âm lịch do tháng thiếu)';
    } else if (occurrence.fallbackRule === 'LUNAR_LEAP_MONTH_TO_REGULAR') {
      note = ' (quy đổi tháng nhuận sang tháng thường cùng số)';
    }
    return `Lịch giỗ tự động của ${fullName} — ngày gốc ${label}; kỳ gần nhất: ${solarDisplay} (${lunarInfo.fullLabel})${note}.`;
  }
}
