import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccountStatus,
  Event,
  MemberStatus,
  NotificationChannel,
  Prisma,
  RoleType,
} from '@prisma/client';
import {
  EVENT_SCHEDULE_PROVIDER,
  EventScheduleProvider,
  ScheduledEventOccurrence,
} from '../events/event-schedule.contract';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED as DOMAIN_EVENT_CANCELLED,
  EVENT_DOMAIN_EVENT_BUS,
  EVENT_MEMORIAL_UPDATED as DOMAIN_EVENT_MEMORIAL_UPDATED,
  EVENT_UPDATED as DOMAIN_EVENT_UPDATED,
  EventDomainEventPublisher,
} from '../events/event.events';
import {
  addDaysToDateKey,
  projectOccurrencesInRange,
  resolveNextRecurringOccurrence,
  resolveOneTimeEventDate,
} from '../events/lunar-calendar';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  toUtcDateKey,
  VIETNAM_TIME_ZONE,
} from '../genealogy/genealogy.helpers';
import {
  EmailOutboxService,
  EmailOutboxSkipReason,
  EmailPreSendCheckInput,
} from '../notifications/email-outbox.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildEventCancelledContent,
  buildEventCancelledDedupeScope,
  buildEventReminderContent,
  buildEventReminderDedupeScope,
  buildEventRescheduledContent,
  buildEventRescheduledDedupeScope,
  EVENT_NOTIFICATION_TYPES,
  EVENT_REMINDER_OFFSETS,
  EventReminderOffset,
  MASKED_MEMORIAL_TITLE,
  parseEventNotificationDedupeKey,
} from './event-reminder.types';

export const DEFAULT_EVENT_REMINDER_INTERVAL_MINUTES = 60;
export const EVENT_REMINDER_START_HOUR_VN = 7;
export const EVENT_REMINDER_MAX_RECIPIENTS_PER_TX = 500;
export const EVENT_RECONCILE_LOOKBACK_DAYS = 60;
export const EVENT_REMINDER_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000,
} as const;

const VIETNAM_DATE_HOUR_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: VIETNAM_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export type EventRecipientDbClient = PrismaService | Prisma.TransactionClient;

export interface EventRecipientScope {
  clanId: string;
  branchId: string | null;
}

export interface EventReminderRunOnceResult {
  vnDateKey: string;
  skippedBeforeStartHour: boolean;
  remindersCreated: number;
  clanErrors: number;
  eventErrors: number;
  reconciledCancelled: number;
  reconciledRescheduled: number;
  reconcileErrors: number;
  reminderStepError: string | null;
  reconcileStepError: string | null;
}

export interface EventReconcileResult {
  eventsInspected: number;
  cancelledNotificationsCreated: number;
  rescheduledNotificationsCreated: number;
  errors: number;
}

/**
 * Lấy ngày `YYYY-MM-DD` và giờ `0..23` theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`).
 */
export function getVietnamDateAndHour(now: Date = new Date()): { dateKey: string; hour: number } {
  const parts = VIETNAM_DATE_HOUR_FORMATTER.formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  const hourPart = parts.find((p) => p.type === 'hour')?.value;

  const dateKey = year && month && day ? `${year}-${month}-${day}` : getTodayVietnamDateKey(now);
  const parsedHour = hourPart !== undefined ? Number(hourPart) : 0;
  const hour = Number.isFinite(parsedHour) ? (parsedHour === 24 ? 0 : parsedHour) : 0;
  return { dateKey, hour };
}

/**
 * Tìm danh sách tài khoản đủ điều kiện nhận thông báo của một sự kiện (dùng chung cho nhắc,
 * đối chiếu hủy/đổi ngày và kiểm tra trước khi gửi email):
 * - Tài khoản `ACTIVE`, có hồ sơ liên kết thuộc đúng `scope.clanId`.
 * - Hỗ trợ cả `MemberProfile.accountId` và `AccountProfileLink` (gồm tài khoản liên kết nhiều dòng họ
 *   theo ADR-0002): chỉ ưu tiên `MemberProfile.accountId` khi hồ sơ đó thuộc đúng `scope.clanId`;
 *   nếu không thì dùng hồ sơ từ `AccountProfileLink` thuộc `scope.clanId`. Hồ sơ được chọn phải thuộc
 *   đúng `scope.clanId` và ở trạng thái `ALIVE`.
 * - `branchId = null`: tất cả người thỏa điều kiện trên.
 * - `branchId` có giá trị: người có hồ sơ thuộc chi, cộng Trưởng chi còn hiệu lực của chi đó và
 *   Trưởng họ còn hiệu lực của họ (`validTo` null hoặc > `now`), vẫn phải thỏa điều kiện hồ sơ trên.
 * - Bỏ trùng theo tài khoản; truy vấn theo lô (không N+1).
 */
export async function resolveEventRecipients(
  db: EventRecipientDbClient,
  scope: EventRecipientScope,
  accountIds?: string[],
  now: Date = new Date(),
): Promise<string[]> {
  let uniqueAccountIds: string[] | undefined;
  if (accountIds !== undefined) {
    uniqueAccountIds = Array.from(
      new Set(accountIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueAccountIds.length === 0) {
      return [];
    }
  }

  const accounts = await db.account.findMany({
    where: {
      status: AccountStatus.ACTIVE,
      ...(uniqueAccountIds ? { id: { in: uniqueAccountIds } } : {}),
      OR: [
        { profile: { is: { clanId: scope.clanId } } },
        { accountProfileLinks: { some: { clanId: scope.clanId } } },
      ],
    },
    select: {
      id: true,
      profile: {
        select: {
          id: true,
          clanId: true,
          branchId: true,
          status: true,
        },
      },
      accountProfileLinks: {
        where: { clanId: scope.clanId },
        select: {
          clanId: true,
          profile: {
            select: {
              id: true,
              clanId: true,
              branchId: true,
              status: true,
            },
          },
        },
        take: 1,
      },
    },
  });

  const eligible: Array<{ accountId: string; branchId: string | null }> = [];
  for (const account of accounts) {
    // Chỉ ưu tiên MemberProfile.accountId khi hồ sơ đó thuộc đúng scope.clanId;
    // với tài khoản liên kết nhiều dòng họ (ADR-0002), dùng hồ sơ của AccountProfileLink thuộc scope.clanId.
    const directProfileInClan =
      account.profile && account.profile.clanId === scope.clanId ? account.profile : null;
    const effectiveProfile = directProfileInClan ?? account.accountProfileLinks[0]?.profile ?? null;
    if (!effectiveProfile) {
      continue;
    }
    if (effectiveProfile.clanId !== scope.clanId) {
      continue;
    }
    if (effectiveProfile.status !== MemberStatus.ALIVE) {
      continue;
    }
    eligible.push({
      accountId: account.id,
      branchId: effectiveProfile.branchId,
    });
  }

  if (eligible.length === 0) {
    return [];
  }

  if (scope.branchId === null) {
    return eligible.map((item) => item.accountId);
  }

  const targetBranchId = scope.branchId;
  const eligibleIds = eligible.map((item) => item.accountId);

  const activeRoleRows = await db.roleAssignment.findMany({
    where: {
      clanId: scope.clanId,
      accountId: { in: eligibleIds },
      AND: [
        { OR: [{ validTo: null }, { validTo: { gt: now } }] },
        {
          OR: [
            { type: RoleType.CLAN_HEAD },
            { type: RoleType.BRANCH_HEAD, branchId: targetBranchId },
          ],
        },
      ],
    },
    select: { accountId: true },
  });

  const activeRoleAccountIds = new Set(activeRoleRows.map((row) => row.accountId));
  return eligible
    .filter(
      (item) => item.branchId === targetBranchId || activeRoleAccountIds.has(item.accountId),
    )
    .map((item) => item.accountId);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length <= size) {
    return items.length === 0 ? [] : [items];
  }
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Bộ lập lịch nhắc sự kiện / lịch giỗ (UC-25, UC-26, UC-27 / FR-48):
 * - Quét nhắc trước 7 ngày và 1 ngày (từ 07:00 giờ Việt Nam) kèm chống gửi trùng qua `dedupeKey`.
 * - Đối chiếu các sự kiện đã nhắc để báo hủy (`EVENT_CANCELLED`) hoặc đổi ngày (`EVENT_RESCHEDULED`),
 *   vừa lắng nghe `EVENT_DOMAIN_EVENT_BUS` vừa quét định kỳ.
 * - Đăng ký bước kiểm tra trước khi gửi email cho `EmailOutboxService`.
 */
const EVENT_REMINDER_SELECT = {
  id: true,
  clanId: true,
  branchId: true,
  title: true,
  cancelled: true,
  calendar: true,
  originalDate: true,
  solarDate: true,
  recurringYearly: true,
  location: true,
  sourceProfileId: true,
} satisfies Prisma.EventSelect;

type ReminderEventSnapshot = Prisma.EventGetPayload<{ select: typeof EVENT_REMINDER_SELECT }>;

@Injectable()
export class EventReminderService
  implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(EventReminderService.name);
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private schedulerEnabled = false;
  private unsubscribeEventBus: (() => void) | null = null;
  private unregisterPreSendCheck: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationService,
    private readonly emailOutbox: EmailOutboxService,
    @Inject(EVENT_SCHEDULE_PROVIDER)
    private readonly eventScheduleProvider: EventScheduleProvider,
    @Optional()
    @Inject(EVENT_DOMAIN_EVENT_BUS)
    private readonly eventBus?: EventDomainEventPublisher,
  ) {}

  onModuleInit(): void {
    this.unregisterPreSendCheck = this.emailOutbox.registerPreSendCheck(
      [...EVENT_NOTIFICATION_TYPES],
      (row) => this.checkEventEmailBeforeSend(row),
    );

    if (this.eventBus) {
      this.unsubscribeEventBus = this.eventBus.onEvent(async (event) => {
        await this.handleDomainEvent(event);
      });
    }

    const nodeEnv = this.config.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    if (nodeEnv === 'test') {
      return;
    }

    const rawInterval = this.config.get<string | number>('EVENT_REMINDER_INTERVAL_MINUTES');
    const intervalMinutes =
      rawInterval === undefined || rawInterval === null || String(rawInterval).trim() === ''
        ? DEFAULT_EVENT_REMINDER_INTERVAL_MINUTES
        : Number(rawInterval);

    if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
      return;
    }

    this.schedulerEnabled = true;
    const intervalMs = Math.floor(intervalMinutes * 60 * 1000);
    this.timer = setInterval(() => {
      void this.runScheduledTick();
    }, intervalMs);
    this.timer.unref();
  }

  onApplicationBootstrap(): void {
    if (!this.schedulerEnabled) {
      return;
    }
    // Chạy một lần sau khi khởi động, không chặn tiến trình khởi động và bắt mọi lỗi
    void this.runScheduledTick();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.unsubscribeEventBus) {
      this.unsubscribeEventBus();
      this.unsubscribeEventBus = null;
    }
    if (this.unregisterPreSendCheck) {
      this.unregisterPreSendCheck();
      this.unregisterPreSendCheck = null;
    }
  }

  /**
   * Chạy một lượt quét gồm 2 bước độc lập (bước này lỗi không chặn bước kia):
   * 1. Tạo nhắc mốc T-7 và T-1 (bỏ qua nếu giờ Việt Nam trước 07:00).
   * 2. Đối chiếu các sự kiện đã nhắc để báo hủy hoặc đổi ngày.
   *
   * `clanIds` dùng để giới hạn phạm vi dòng họ (hữu ích cho kiểm thử song song trên cùng DB).
   */
  async runOnce(now = new Date(), clanIds?: string[]): Promise<EventReminderRunOnceResult> {
    const { dateKey: vnDateKey, hour: vnHour } = getVietnamDateAndHour(now);
    const result: EventReminderRunOnceResult = {
      vnDateKey,
      skippedBeforeStartHour: vnHour < EVENT_REMINDER_START_HOUR_VN,
      remindersCreated: 0,
      clanErrors: 0,
      eventErrors: 0,
      reconciledCancelled: 0,
      reconciledRescheduled: 0,
      reconcileErrors: 0,
      reminderStepError: null,
      reconcileStepError: null,
    };

    // Bước 1: Tạo nhắc
    if (!result.skippedBeforeStartHour) {
      try {
        const reminderSummary = await this.createRemindersForDate(now, vnDateKey, clanIds);
        result.remindersCreated = reminderSummary.created;
        result.clanErrors = reminderSummary.clanErrors;
        result.eventErrors = reminderSummary.eventErrors;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        result.reminderStepError = msg;
        this.logger.warn(`Lỗi bước tạo nhắc sự kiện (${vnDateKey}): ${msg}`);
      }
    }

    // Bước 2: Đối chiếu hủy / đổi ngày
    try {
      const reconcileSummary = await this.reconcileEvents(now, undefined, clanIds);
      result.reconciledCancelled = reconcileSummary.cancelledNotificationsCreated;
      result.reconciledRescheduled = reconcileSummary.rescheduledNotificationsCreated;
      result.reconcileErrors = reconcileSummary.errors;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.reconcileStepError = msg;
      this.logger.warn(`Lỗi bước đối chiếu sự kiện (${vnDateKey}): ${msg}`);
    }

    return result;
  }

  /**
   * Đối chiếu các sự kiện đã nhắc (trong 60 ngày gần nhất) để phát thông báo `EVENT_CANCELLED`
   * hoặc `EVENT_RESCHEDULED` cho giao giữa người đã được báo và người nhận hợp lệ hiện tại.
   */
  async reconcileEvents(
    now = new Date(),
    eventIds?: string[],
    clanIds?: string[],
  ): Promise<EventReconcileResult> {
    const summary: EventReconcileResult = {
      eventsInspected: 0,
      cancelledNotificationsCreated: 0,
      rescheduledNotificationsCreated: 0,
      errors: 0,
    };

    if (eventIds !== undefined && eventIds.length === 0) {
      return summary;
    }
    if (clanIds !== undefined && clanIds.length === 0) {
      return summary;
    }

    const todayVn = getTodayVietnamDateKey(now);
    const createdSince = this.computeLookbackCutoff(now);

    let targetEventIds: string[];
    if (eventIds !== undefined) {
      targetEventIds = Array.from(
        new Set(eventIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
      );
    } else {
      const distinctRows = await this.prisma.notification.findMany({
        where: {
          channel: NotificationChannel.IN_APP,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          type: { in: [...EVENT_NOTIFICATION_TYPES] },
          refId: { not: null },
          createdAt: { gte: createdSince },
        },
        distinct: ['refId'],
        select: { refId: true },
      });
      targetEventIds = distinctRows
        .map((row) => row.refId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
    }

    if (targetEventIds.length === 0) {
      return summary;
    }

    if (clanIds !== undefined) {
      const scopedEvents = await this.prisma.event.findMany({
        where: {
          id: { in: targetEventIds },
          clanId: { in: clanIds },
        },
        select: { id: true },
      });
      targetEventIds = scopedEvents.map((e) => e.id);
    }

    for (const eventId of targetEventIds) {
      try {
        const outcome = await this.reconcileSingleEvent(eventId, now, todayVn, createdSince, clanIds);
        summary.eventsInspected += 1;
        summary.cancelledNotificationsCreated += outcome.cancelledCreated;
        summary.rescheduledNotificationsCreated += outcome.rescheduledCreated;
      } catch (err) {
        summary.errors += 1;
        this.logger.warn(
          `Lỗi khi đối chiếu sự kiện ${eventId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return summary;
  }

  // ───────── BƯỚC 1: TẠO NHẮC ─────────

  private async createRemindersForDate(
    now: Date,
    vnDateKey: string,
    clanIds?: string[],
  ): Promise<{ created: number; clanErrors: number; eventErrors: number }> {
    if (clanIds !== undefined && clanIds.length === 0) {
      return { created: 0, clanErrors: 0, eventErrors: 0 };
    }

    const clans = await this.prisma.clan.findMany({
      where: clanIds ? { id: { in: clanIds } } : undefined,
      select: { id: true },
    });

    let created = 0;
    let clanErrors = 0;
    let eventErrors = 0;

    for (const clan of clans) {
      let candidates: ScheduledEventOccurrence[];
      try {
        candidates = await this.eventScheduleProvider.getReminderCandidates(
          vnDateKey,
          [...EVENT_REMINDER_OFFSETS],
          clan.id,
        );
      } catch (err) {
        clanErrors += 1;
        this.logger.warn(
          `Lỗi khi lấy danh sách nhắc sự kiện cho dòng họ ${clan.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        continue;
      }

      for (const candidate of candidates) {
        if (candidate.daysUntil !== 7 && candidate.daysUntil !== 1) {
          continue;
        }
        try {
          created += await this.dispatchReminderForOccurrence(
            candidate,
            candidate.daysUntil,
            now,
          );
        } catch (err) {
          eventErrors += 1;
          this.logger.warn(
            `Lỗi khi tạo nhắc cho sự kiện ${candidate.eventId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        }
      }
    }

    return { created, clanErrors, eventErrors };
  }

  private async dispatchReminderForOccurrence(
    candidate: ScheduledEventOccurrence,
    offsetDays: EventReminderOffset,
    now: Date,
  ): Promise<number> {
    const initialRecipients = await resolveEventRecipients(
      this.prisma,
      { clanId: candidate.clanId, branchId: candidate.branchId },
      undefined,
      now,
    );

    // Trường hợp thông thường (<= 500 người nhận): thực hiện gọn trong 1 transaction có khóa
    if (initialRecipients.length <= EVENT_REMINDER_MAX_RECIPIENTS_PER_TX) {
      const txResult = await this.prisma.$transaction(async (tx) => {
        await acquireTxAdvisoryLock(tx, 'event_reminder', candidate.eventId);

        const event = await tx.event.findUnique({
          where: { id: candidate.eventId },
          select: EVENT_REMINDER_SELECT,
        });
        if (!event || event.cancelled) {
          return {
            created: 0,
            overflowRecipients: null as string[] | null,
            event: null as ReminderEventSnapshot | null,
          };
        }

        const matchedOccurrence = this.findOccurrenceOnDate(event, candidate.solarDate);
        if (!matchedOccurrence) {
          return {
            created: 0,
            overflowRecipients: null as string[] | null,
            event: null as ReminderEventSnapshot | null,
          };
        }

        const recipients = await resolveEventRecipients(
          tx,
          { clanId: event.clanId, branchId: event.branchId },
          undefined,
          now,
        );
        if (recipients.length === 0) {
          return {
            created: 0,
            overflowRecipients: null as string[] | null,
            event: null as ReminderEventSnapshot | null,
          };
        }
        if (recipients.length > EVENT_REMINDER_MAX_RECIPIENTS_PER_TX) {
          return {
            created: 0,
            overflowRecipients: recipients,
            event,
          };
        }

        const isSourceRemoved = await this.isSourceProfileRemoved(tx, event.sourceProfileId);
        const displayTitle = isSourceRemoved ? MASKED_MEMORIAL_TITLE : event.title;
        const content = buildEventReminderContent({
          title: displayTitle,
          occurrenceDate: candidate.solarDate,
          lunarLabel: matchedOccurrence.lunarDate.label,
          offsetDays,
          location: event.location,
        });
        const dedupeScope = buildEventReminderDedupeScope(
          event.id,
          candidate.solarDate,
          offsetDays,
        );

        const notified = await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          recipientIds: recipients,
          content,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: event.id,
          dedupeScope,
          email: !isSourceRemoved,
        });
        return {
          created: notified.created,
          overflowRecipients: null as string[] | null,
          event: null as ReminderEventSnapshot | null,
        };
      }, EVENT_REMINDER_TX_OPTIONS);

      if (!txResult.overflowRecipients) {
        return txResult.created;
      }
      return this.dispatchReminderChunks(
        candidate.eventId,
        candidate.solarDate,
        offsetDays,
        txResult.overflowRecipients,
        now,
        txResult.event ?? undefined,
      );
    }

    return this.dispatchReminderChunks(
      candidate.eventId,
      candidate.solarDate,
      offsetDays,
      initialRecipients,
      now,
    );
  }

  private async dispatchReminderChunks(
    eventId: string,
    occurrenceDate: string,
    offsetDays: EventReminderOffset,
    recipientIds: string[],
    now: Date,
    preloadedEvent?: ReminderEventSnapshot,
  ): Promise<number> {
    if (recipientIds.length === 0) {
      return 0;
    }

    // Dùng lại bản ghi đã đọc ở transaction trước (nếu có); chỉ truy vấn 1 lần trước vòng lặp chunk
    const event =
      preloadedEvent ??
      (await this.prisma.event.findUnique({
        where: { id: eventId },
        select: EVENT_REMINDER_SELECT,
      }));
    if (!event || event.cancelled) {
      return 0;
    }

    const matchedOccurrence = this.findOccurrenceOnDate(event, occurrenceDate);
    if (!matchedOccurrence) {
      return 0;
    }

    let totalCreated = 0;
    const chunks = chunkArray(recipientIds, EVENT_REMINDER_MAX_RECIPIENTS_PER_TX);

    for (const chunk of chunks) {
      const chunkCreated = await this.prisma.$transaction(async (tx) => {
        await acquireTxAdvisoryLock(tx, 'event_reminder', eventId);

        const scopedChunk = await resolveEventRecipients(
          tx,
          { clanId: event.clanId, branchId: event.branchId },
          chunk,
          now,
        );
        if (scopedChunk.length === 0) {
          return 0;
        }

        const isSourceRemoved = await this.isSourceProfileRemoved(tx, event.sourceProfileId);
        const displayTitle = isSourceRemoved ? MASKED_MEMORIAL_TITLE : event.title;
        const content = buildEventReminderContent({
          title: displayTitle,
          occurrenceDate,
          lunarLabel: matchedOccurrence.lunarDate.label,
          offsetDays,
          location: event.location,
        });
        const dedupeScope = buildEventReminderDedupeScope(event.id, occurrenceDate, offsetDays);

        const notified = await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.EVENT_REMINDER,
          recipientIds: scopedChunk,
          content,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: event.id,
          dedupeScope,
          email: !isSourceRemoved,
        });
        return notified.created;
      }, EVENT_REMINDER_TX_OPTIONS);
      totalCreated += chunkCreated;
    }

    return totalCreated;
  }

  // ───────── BƯỚC 2: ĐỐI CHIẾU HỦY / ĐỔI NGÀY ─────────

  private async reconcileSingleEvent(
    eventId: string,
    now: Date,
    todayVn: string,
    createdSince: Date,
    clanIds?: string[],
  ): Promise<{ cancelledCreated: number; rescheduledCreated: number }> {
    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'event_reminder', eventId);

      const event = await tx.event.findUnique({ where: { id: eventId } });
      if (!event) {
        return { cancelledCreated: 0, rescheduledCreated: 0 };
      }
      if (clanIds && !clanIds.includes(event.clanId)) {
        return { cancelledCreated: 0, rescheduledCreated: 0 };
      }

      // Đọc lại các dòng IN_APP sau khi đã giữ khóa advisory để tránh ghi trùng khi chạy đồng thời
      const rows = await tx.notification.findMany({
        where: {
          channel: NotificationChannel.IN_APP,
          refType: NOTIFICATION_REF_TYPES.EVENT,
          refId: eventId,
          type: { in: [...EVENT_NOTIFICATION_TYPES] },
          createdAt: { gte: createdSince },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          accountId: true,
          type: true,
          dedupeKey: true,
          createdAt: true,
        },
      });

      const latestByAccount = new Map<string, (typeof rows)[number]>();
      let maxExistingCreatedAtMs = 0;
      for (const row of rows) {
        const createdAtMs = row.createdAt.getTime();
        if (createdAtMs > maxExistingCreatedAtMs) {
          maxExistingCreatedAtMs = createdAtMs;
        }
        if (!latestByAccount.has(row.accountId)) {
          latestByAccount.set(row.accountId, row);
        }
      }

      const accountsByNotifiedDate = new Map<string, string[]>();
      for (const [accountId, latest] of latestByAccount.entries()) {
        if (latest.type === NOTIFICATION_TYPES.EVENT_CANCELLED) {
          continue;
        }
        const parsed = parseEventNotificationDedupeKey(latest.dedupeKey);
        if (
          !parsed ||
          parsed.type !== latest.type ||
          parsed.eventId !== eventId ||
          parsed.accountId !== accountId ||
          parsed.channel !== NotificationChannel.IN_APP
        ) {
          continue;
        }
        // Chỉ xét ngày đã báo >= hôm nay (giờ VN)
        if (parsed.notifiedDate < todayVn) {
          continue;
        }

        const bucket = accountsByNotifiedDate.get(parsed.notifiedDate) ?? [];
        bucket.push(accountId);
        accountsByNotifiedDate.set(parsed.notifiedDate, bucket);
      }

      if (accountsByNotifiedDate.size === 0) {
        return { cancelledCreated: 0, rescheduledCreated: 0 };
      }

      const allNotifiedAccountIds = Array.from(
        new Set(Array.from(accountsByNotifiedDate.values()).flat()),
      );
      const currentEligible = new Set(
        await resolveEventRecipients(
          tx,
          { clanId: event.clanId, branchId: event.branchId },
          allNotifiedAccountIds,
          now,
        ),
      );
      if (currentEligible.size === 0) {
        return { cancelledCreated: 0, rescheduledCreated: 0 };
      }

      const isSourceRemoved = await this.isSourceProfileRemoved(tx, event.sourceProfileId);
      const displayTitle = isSourceRemoved ? MASKED_MEMORIAL_TITLE : event.title;
      // Bảo đảm dòng đối chiếu mới luôn có createdAt lớn hơn mọi dòng đã đọc dưới khóa advisory,
      // tránh đảo thứ tự khi trùng mili-giây hoặc lệch đồng hồ giữa các máy chủ gây báo lặp.
      const notificationCreatedAt = new Date(Math.max(Date.now(), maxExistingCreatedAtMs + 1));
      let cancelledCreated = 0;
      let rescheduledCreated = 0;

      for (const [notifiedDate, accountIds] of accountsByNotifiedDate.entries()) {
        const recipients = accountIds.filter((id) => currentEligible.has(id));
        if (recipients.length === 0) {
          continue;
        }

        if (event.cancelled) {
          const content = buildEventCancelledContent(displayTitle, notifiedDate);
          const dedupeScope = buildEventCancelledDedupeScope(event.id, notifiedDate);
          for (const chunk of chunkArray(recipients, EVENT_REMINDER_MAX_RECIPIENTS_PER_TX)) {
            const notified = await this.notifications.notifyInTx(tx, {
              type: NOTIFICATION_TYPES.EVENT_CANCELLED,
              recipientIds: chunk,
              content,
              refType: NOTIFICATION_REF_TYPES.EVENT,
              refId: event.id,
              dedupeScope,
              email: !isSourceRemoved,
              createdAt: notificationCreatedAt,
            });
            cancelledCreated += notified.created;
          }
          continue;
        }

        // Kiểm tra sự kiện còn diễn ra đúng ngày đã báo hay không (không dùng Event.solarDate cho sự kiện lặp)
        const stillSameDate = this.findOccurrenceOnDate(event, notifiedDate);
        if (stillSameDate) {
          continue;
        }

        const newDate = this.resolveCurrentEventDate(event, todayVn);
        if (!newDate || newDate === notifiedDate) {
          continue;
        }

        const content = buildEventRescheduledContent(displayTitle, notifiedDate, newDate);
        const dedupeScope = buildEventRescheduledDedupeScope(
          event.id,
          notifiedDate,
          newDate,
          todayVn,
        );
        for (const chunk of chunkArray(recipients, EVENT_REMINDER_MAX_RECIPIENTS_PER_TX)) {
          const notified = await this.notifications.notifyInTx(tx, {
            type: NOTIFICATION_TYPES.EVENT_RESCHEDULED,
            recipientIds: chunk,
            content,
            refType: NOTIFICATION_REF_TYPES.EVENT,
            refId: event.id,
            dedupeScope,
            email: !isSourceRemoved,
            createdAt: notificationCreatedAt,
          });
          rescheduledCreated += notified.created;
        }
      }

      return { cancelledCreated, rescheduledCreated };
    }, EVENT_REMINDER_TX_OPTIONS);
  }

  // ───────── KIỂM TRA TRƯỚC KHI GỬI EMAIL (VIỆC 4) ─────────

  private async checkEventEmailBeforeSend(
    row: EmailPreSendCheckInput,
  ): Promise<EmailOutboxSkipReason | null> {
    const now = row.now ?? new Date();
    const todayVn = getTodayVietnamDateKey(now);

    const parsed = parseEventNotificationDedupeKey(row.dedupeKey);
    if (
      !parsed ||
      parsed.type !== row.type ||
      parsed.channel !== NotificationChannel.EMAIL ||
      parsed.accountId !== row.accountId ||
      !row.refId ||
      parsed.eventId !== row.refId
    ) {
      return 'SKIPPED_EVENT_CHANGED';
    }

    const event = await this.prisma.event.findUnique({ where: { id: parsed.eventId } });
    if (!event) {
      return 'SKIPPED_EVENT_CHANGED';
    }

    const isSourceRemoved = await this.isSourceProfileRemoved(this.prisma, event.sourceProfileId);
    if (isSourceRemoved) {
      return 'SKIPPED_EVENT_CHANGED';
    }

    if (parsed.type === NOTIFICATION_TYPES.EVENT_REMINDER) {
      if (event.cancelled) {
        return 'SKIPPED_EVENT_CHANGED';
      }

      const expectedReminderDateVn = addDaysToDateKey(parsed.occurrenceDate, -parsed.offsetDays);
      if (todayVn !== expectedReminderDateVn) {
        return 'SKIPPED_EVENT_CHANGED';
      }

      if (!this.findOccurrenceOnDate(event, parsed.occurrenceDate)) {
        return 'SKIPPED_EVENT_CHANGED';
      }

      const recipients = await resolveEventRecipients(
        this.prisma,
        { clanId: event.clanId, branchId: event.branchId },
        [row.accountId],
        now,
      );
      if (!recipients.includes(row.accountId)) {
        return 'SKIPPED_SCOPE';
      }
      return null;
    }

    if (parsed.type === NOTIFICATION_TYPES.EVENT_CANCELLED) {
      if (!event.cancelled) {
        return 'SKIPPED_EVENT_CHANGED';
      }

      const recipients = await resolveEventRecipients(
        this.prisma,
        { clanId: event.clanId, branchId: event.branchId },
        [row.accountId],
        now,
      );
      if (!recipients.includes(row.accountId)) {
        return 'SKIPPED_SCOPE';
      }
      return null;
    }

    // EVENT_RESCHEDULED
    if (event.cancelled) {
      return 'SKIPPED_EVENT_CHANGED';
    }
    if (!this.findOccurrenceOnDate(event, parsed.newDate)) {
      return 'SKIPPED_EVENT_CHANGED';
    }

    const recipients = await resolveEventRecipients(
      this.prisma,
      { clanId: event.clanId, branchId: event.branchId },
      [row.accountId],
      now,
    );
    if (!recipients.includes(row.accountId)) {
      return 'SKIPPED_SCOPE';
    }

    return null;
  }

  // ───────── NGHE SỰ KIỆN NGHIỆP VỤ & LỊCH ĐỊNH KỲ ─────────

  private async handleDomainEvent(event: ClanEventDomainEvent): Promise<void> {
    if (
      event.eventType !== DOMAIN_EVENT_CANCELLED &&
      event.eventType !== DOMAIN_EVENT_UPDATED &&
      event.eventType !== DOMAIN_EVENT_MEMORIAL_UPDATED
    ) {
      return;
    }

    try {
      await this.reconcileEvents(new Date(), [event.entityId]);
    } catch (err) {
      this.logger.warn(
        `Lỗi xử lý sự kiện miền ${event.eventType} cho sự kiện ${event.entityId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async runScheduledTick(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn('Bỏ qua lượt nhắc sự kiện vì lượt trước chưa hoàn tất');
      return;
    }

    this.isRunning = true;
    try {
      const summary = await this.runOnce(new Date());
      if (
        summary.remindersCreated > 0 ||
        summary.reconciledCancelled > 0 ||
        summary.reconciledRescheduled > 0
      ) {
        this.logger.log(
          `Quét nhắc sự kiện (${summary.vnDateKey}): nhắc=${summary.remindersCreated}, hủy=${summary.reconciledCancelled}, đổi ngày=${summary.reconciledRescheduled}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Lỗi không mong đợi khi chạy lượt nhắc sự kiện: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  // ───────── HÀM PHỤ TRỢ ─────────

  private computeLookbackCutoff(now: Date): Date {
    // Dùng mốc nhỏ hơn giữa `now` và đồng hồ hệ thống để trong test truyền `now` tương lai
    // (như năm nhuận 2028) vẫn quét được bản ghi Notification vừa tạo bởi DB NOW().
    const anchorMs = Math.min(now.getTime(), Date.now());
    return new Date(anchorMs - EVENT_RECONCILE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  }

  private findOccurrenceOnDate(
    event: Pick<Event, 'calendar' | 'originalDate' | 'solarDate' | 'recurringYearly'>,
    dateKey: string,
  ) {
    const occurrences = projectOccurrencesInRange({
      calendar: event.calendar,
      originalDate: event.originalDate,
      solarDate: event.solarDate,
      recurringYearly: event.recurringYearly,
      fromDate: dateKey,
      toDate: dateKey,
    });
    return occurrences.find((occ) => occ.solarDate === dateKey) ?? null;
  }

  private resolveCurrentEventDate(event: Event, todayVn: string): string | null {
    if (event.recurringYearly) {
      return resolveNextRecurringOccurrence(event.calendar, event.originalDate, todayVn).solarDate;
    }
    if (event.solarDate) {
      return toUtcDateKey(event.solarDate);
    }
    return resolveOneTimeEventDate(event.calendar, event.originalDate).occurrence.solarDate;
  }

  private async isSourceProfileRemoved(
    db: EventRecipientDbClient,
    sourceProfileId: string | null,
  ): Promise<boolean> {
    if (!sourceProfileId) {
      return false;
    }
    const profile = await db.memberProfile.findUnique({
      where: { id: sourceProfileId },
      select: { status: true },
    });
    return profile?.status === MemberStatus.REMOVED;
  }
}
