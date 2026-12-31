import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  CalendarType,
  ContentStatus,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { resolveEventDisplayFields } from '../events/event-display.helper';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED,
  EVENT_DOMAIN_EVENT_BUS,
  EventDomainEventPublisher,
} from '../events/event.events';
import { formatOriginalDateLabel } from '../events/lunar-calendar';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  isPrismaUniqueError,
  toUtcDateKey,
} from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { PostCategoryDto } from './dto';

export interface SyncEventCardResult {
  action: 'CREATED' | 'UPDATED' | 'SKIPPED';
  postId: string | null;
  embedType: PostEmbedType;
}

interface StoredSystemEmbedPayload {
  systemGenerated: true;
  eventId: string;
  profileId?: string;
  cancelled: boolean;
  lastSourceEventId: string;
}

const SYSTEM_EVENT_CATEGORY: PostCategoryDto = 'KY_NIEM_GIA_DINH';
const SYSTEM_MEMORIAL_CATEGORY: PostCategoryDto = 'GOC_HOAI_NIEM';

/**
 * B3-17 (Phần 1): Lắng nghe sự kiện nghiệp vụ từ `EventDomainEventBus`
 * (`EVENT_MEMORIAL_GENERATED`, `EVENT_MEMORIAL_UPDATED`, `EVENT_CREATED`, `EVENT_UPDATED`, `EVENT_CANCELLED`)
 * để tự động tạo/cập nhật bài hệ thống dạng thẻ (`PostEmbedType.MEMORIAL` / `PostEmbedType.EVENT`) trên bảng tin.
 *
 * - Idempotent (mỗi nguồn sự kiện/lịch giỗ duy nhất 1 bài hệ thống): khóa `acquireTxAdvisoryLock` trong transaction
 *   kết hợp partial unique expression index `Post_clanId_system_embed_eventId_key` để an toàn trước race condition.
 * - Phạm vi xem (`branchId`) luôn đồng bộ theo sự kiện gốc, không bao giờ mở rộng vượt phạm vi chi.
 * - Tuân thủ BR-13: nếu hồ sơ tưởng niệm đã `REMOVED`, che tên thật thành `"Ngày giỗ (Khuyết danh)"`.
 */
@Injectable()
export class FeedEventCardService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeedEventCardService.name);
  private unsubscribeEventBus: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(EVENT_DOMAIN_EVENT_BUS)
    private readonly eventBus?: EventDomainEventPublisher,
  ) {}

  onModuleInit(): void {
    if (this.eventBus) {
      this.unsubscribeEventBus = this.eventBus.onEvent(async (event) => {
        await this.handleClanEvent(event);
      });
    }
  }

  onModuleDestroy(): void {
    if (this.unsubscribeEventBus) {
      this.unsubscribeEventBus();
      this.unsubscribeEventBus = null;
    }
  }

  async handleClanEvent(event: ClanEventDomainEvent): Promise<SyncEventCardResult> {
    const isMemorial = event.kind === 'LICH_GIO' && Boolean(event.sourceProfileId);
    const embedType = isMemorial ? PostEmbedType.MEMORIAL : PostEmbedType.EVENT;

    const targetBranchId = this.resolveTargetBranchId(event);
    if (targetBranchId === undefined) {
      this.logger.warn(
        `Bỏ qua đồng bộ thẻ bảng tin cho sự kiện ${event.entityId}: scope=TRONG_CHI nhưng thiếu branchId`,
      );
      return { action: 'SKIPPED', postId: null, embedType };
    }

    try {
      return await this.syncInTx(event, embedType);
    } catch (err) {
      if (!isPrismaUniqueError(err)) {
        throw err;
      }
      // Race condition ở DB (partial unique index): transaction đầu đã rollback,
      // chạy lại trong transaction mới để cập nhật bản ghi thắng cuộc (tránh lỗi 25P02 của Postgres).
      return this.syncInTx(event, embedType);
    }
  }

  private async syncInTx(
    event: ClanEventDomainEvent,
    fallbackEmbedType: PostEmbedType,
  ): Promise<SyncEventCardResult> {
    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'feed_event_card', `${event.clanId}:${event.entityId}`);

      // State-based projection: luôn đọc lại trạng thái Event mới nhất trong DB sau khi lấy khóa
      // để tránh race condition out-of-order từ EventDomainEventBus (fire-and-forget).
      const dbEvent = await tx.event.findUnique({
        where: { id: event.entityId },
        select: {
          id: true,
          clanId: true,
          branchId: true,
          title: true,
          description: true,
          location: true,
          calendar: true,
          originalDate: true,
          solarDate: true,
          recurringYearly: true,
          sourceProfileId: true,
          cancelled: true,
        },
      });
      if (!dbEvent || dbEvent.clanId !== event.clanId) {
        return { action: 'SKIPPED', postId: null, embedType: fallbackEmbedType };
      }

      const isMemorial = Boolean(dbEvent.sourceProfileId);
      const embedType = isMemorial ? PostEmbedType.MEMORIAL : PostEmbedType.EVENT;
      const category = isMemorial ? SYSTEM_MEMORIAL_CATEGORY : SYSTEM_EVENT_CATEGORY;
      const effectiveBranchId = dbEvent.branchId ?? null;
      const isCancelled = dbEvent.cancelled;
      const solarDateKey = dbEvent.solarDate ? toUtcDateKey(dbEvent.solarDate) : null;

      const sourceProfile = dbEvent.sourceProfileId
        ? await tx.memberProfile.findFirst({
            where: { id: dbEvent.sourceProfileId, clanId: dbEvent.clanId },
            select: { id: true, fullName: true, status: true, branchId: true },
          })
        : null;

      const existing = await this.findExistingSystemCard(tx, dbEvent.clanId, dbEvent.id, embedType);
      const prevPayload = existing ? this.readEmbedObject(existing.embedPayload) : null;

      const isProfileRemoved = sourceProfile?.status === MemberStatus.REMOVED;
      const preserveExistingCancelledContent = Boolean(
        existing && isCancelled && prevPayload?.cancelled && event.eventType !== EVENT_CANCELLED,
      );
      const nextContent = preserveExistingCancelledContent
        ? existing!.content
        : this.buildPostContent(
            {
              title: dbEvent.title,
              description: dbEvent.description,
              location: dbEvent.location,
              calendar: dbEvent.calendar,
              originalDate: dbEvent.originalDate,
              solarDate: solarDateKey,
              recurringYearly: dbEvent.recurringYearly,
              sourceProfileId: dbEvent.sourceProfileId,
              reason: event.eventType === EVENT_CANCELLED ? event.reason : null,
            },
            embedType,
            effectiveBranchId,
            isCancelled,
            sourceProfile
              ? { displayName: sourceProfile.fullName, isRemoved: isProfileRemoved }
              : null,
          );
      const nextPayload: StoredSystemEmbedPayload = {
        systemGenerated: true,
        eventId: dbEvent.id,
        ...(embedType === PostEmbedType.MEMORIAL && dbEvent.sourceProfileId
          ? { profileId: dbEvent.sourceProfileId }
          : {}),
        cancelled: isCancelled,
        lastSourceEventId: event.eventId,
      };

      if (!existing) {
        if (isCancelled) {
          return { action: 'SKIPPED', postId: null, embedType };
        }
        // Không tạo hàng loạt thẻ lịch giỗ lên trang đầu bảng tin khi đồng bộ backfill (POST /events/memorials/sync)
        if (event.isBulkSync) {
          return { action: 'SKIPPED', postId: null, embedType };
        }
        // Không tạo bài mới cho sự kiện một lần đã qua ngày (chưa từng có thẻ)
        if (!dbEvent.recurringYearly && solarDateKey && solarDateKey < getTodayVietnamDateKey()) {
          return { action: 'SKIPPED', postId: null, embedType };
        }

        const authorId = await this.resolveAuthorId(
          tx,
          dbEvent.clanId,
          effectiveBranchId,
          event.actorId,
        );
        if (!authorId) {
          this.logger.warn(
            `Không tìm thấy tài khoản tác giả hợp lệ để tạo thẻ bảng tin cho sự kiện ${dbEvent.id} (clanId=${dbEvent.clanId})`,
          );
          return { action: 'SKIPPED', postId: null, embedType };
        }

        const created = await tx.post.create({
          data: {
            clanId: dbEvent.clanId,
            branchId: effectiveBranchId,
            authorId,
            category,
            content: nextContent,
            embedType,
            embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
            pinned: false,
            official: false,
            status: ContentStatus.PUBLISHED,
          },
          select: { id: true, branchId: true, status: true },
        });

        await this.audit.log({
          actorId: event.actorId ?? null,
          action: 'SYSTEM_EVENT_CARD_CREATED',
          entityType: 'POST',
          entityId: created.id,
          after: {
            clanId: dbEvent.clanId,
            branchId: created.branchId,
            embedType,
            sourceEventId: event.eventId,
            eventId: dbEvent.id,
            profileId: dbEvent.sourceProfileId,
            cancelled: false,
          },
          reason: event.reason,
          tx,
        });

        return { action: 'CREATED', postId: created.id, embedType };
      }

      return this.updateExistingSystemCard(
        tx,
        existing,
        event,
        dbEvent.id,
        dbEvent.sourceProfileId,
        embedType,
        effectiveBranchId,
        nextContent,
        nextPayload,
        isCancelled,
      );
    });
  }

  private async updateExistingSystemCard(
    tx: Prisma.TransactionClient,
    existing: {
      id: string;
      branchId: string | null;
      content: string;
      embedPayload: Prisma.JsonValue | null;
      status: ContentStatus;
      authorId: string;
      pinned: boolean;
    },
    event: ClanEventDomainEvent,
    dbEventId: string,
    sourceProfileId: string | null,
    embedType: PostEmbedType,
    effectiveBranchId: string | null,
    nextContent: string,
    nextPayload: StoredSystemEmbedPayload,
    isCancelled: boolean,
  ): Promise<SyncEventCardResult> {
    const prevPayload = this.readEmbedObject(existing.embedPayload);

    const sameState =
      existing.branchId === effectiveBranchId &&
      existing.content === nextContent &&
      prevPayload?.eventId === nextPayload.eventId &&
      prevPayload?.profileId === nextPayload.profileId &&
      Boolean(prevPayload?.cancelled) === nextPayload.cancelled;

    // Bỏ qua nếu nội dung/trạng thái không đổi hoặc quản lý đã xóa mềm bài (UC-23/24)
    if (sameState || existing.status === ContentStatus.DELETED) {
      return { action: 'SKIPPED', postId: existing.id, embedType };
    }

    // Không tự động khôi phục status nếu quản lý đã chủ động ẩn bài (UC-23/24);
    // vẫn cập nhật branchId/content/embedPayload để phạm vi & trạng thái luôn nhất quán.
    // Khi đổi phạm vi chi (branchId khác trước), bỏ ghim để tránh bài ghim ở chi cũ
    // tự động trở thành bài ghim ở toàn họ hoặc chi mới.
    const previousBranchId = existing.branchId;
    const previousContent = existing.content;
    const branchChanged = previousBranchId !== effectiveBranchId;
    const shouldUnpin = branchChanged && Boolean(existing.pinned);

    await tx.post.update({
      where: { id: existing.id },
      data: {
        branchId: effectiveBranchId,
        content: nextContent,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
        ...(shouldUnpin ? { pinned: false } : {}),
      },
    });

    await this.audit.log({
      actorId: event.actorId ?? null,
      action: isCancelled ? 'SYSTEM_EVENT_CARD_CANCELLED' : 'SYSTEM_EVENT_CARD_UPDATED',
      entityType: 'POST',
      entityId: existing.id,
      before: {
        clanId: event.clanId,
        branchId: previousBranchId,
        cancelled: Boolean(prevPayload?.cancelled),
        content: previousContent,
        ...(shouldUnpin ? { pinned: true } : {}),
      },
      after: {
        clanId: event.clanId,
        branchId: effectiveBranchId,
        cancelled: isCancelled,
        content: nextContent,
        sourceEventId: event.eventId,
        eventId: dbEventId,
        profileId: sourceProfileId,
        ...(shouldUnpin ? { pinned: false } : {}),
      },
      reason: event.reason,
      tx,
    });

    return { action: 'UPDATED', postId: existing.id, embedType };
  }

  private resolveTargetBranchId(event: ClanEventDomainEvent): string | null | undefined {
    if (event.branchId) {
      return event.branchId;
    }
    if (event.scope === 'TRONG_CHI') {
      return undefined;
    }
    return null;
  }

  private async findExistingSystemCard(
    tx: Prisma.TransactionClient,
    clanId: string,
    eventId: string,
    embedType: PostEmbedType,
  ) {
    return tx.post.findFirst({
      where: {
        clanId,
        embedType,
        AND: [
          { embedPayload: { path: ['systemGenerated'], equals: true } },
          { embedPayload: { path: ['eventId'], equals: eventId } },
        ],
      },
      select: {
        id: true,
        branchId: true,
        content: true,
        embedPayload: true,
        status: true,
        authorId: true,
        pinned: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async resolveAuthorId(
    tx: Prisma.TransactionClient,
    clanId: string,
    branchId: string | null,
    actorId: string | null,
  ): Promise<string | null> {
    const now = new Date();
    if (actorId && actorId.trim().length > 0) {
      const candidateId = actorId.trim();
      const actor = await tx.account.findUnique({
        where: { id: candidateId },
        select: {
          id: true,
          status: true,
          profile: { select: { id: true, clanId: true, status: true } },
          accountProfileLinks: {
            where: { clanId },
            select: { profile: { select: { id: true, clanId: true, status: true } } },
            take: 1,
          },
          roles: {
            where: {
              clanId,
              OR: [{ validTo: null }, { validTo: { gt: now } }],
            },
            select: { type: true },
          },
        },
      });
      const directProfileInClan =
        actor?.profile && actor.profile.clanId === clanId ? actor.profile : null;
      const linkedProfile = directProfileInClan ?? actor?.accountProfileLinks?.[0]?.profile ?? null;
      const hasValidClanProfile = Boolean(
        linkedProfile &&
        linkedProfile.clanId === clanId &&
        linkedProfile.status !== MemberStatus.REMOVED,
      );
      const isTechSupportInClan = Boolean(
        actor?.roles?.some((r) => r.type === RoleType.TECH_SUPPORT),
      );
      if (actor?.status === AccountStatus.ACTIVE && hasValidClanProfile && !isTechSupportInClan) {
        return actor.id;
      }
    }

    const clanHeadRole = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        type: RoleType.CLAN_HEAD,
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { accountId: true },
      orderBy: { validFrom: 'asc' },
    });
    if (clanHeadRole?.accountId) {
      return clanHeadRole.accountId;
    }

    if (branchId) {
      const branchHeadRole = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          branchId,
          type: RoleType.BRANCH_HEAD,
          account: { status: AccountStatus.ACTIVE },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: { accountId: true },
        orderBy: { validFrom: 'asc' },
      });
      if (branchHeadRole?.accountId) {
        return branchHeadRole.accountId;
      }
    }

    return null;
  }

  private buildPostContent(
    event: {
      title: string;
      description: string | null;
      location: string | null;
      calendar: CalendarType;
      originalDate: string;
      solarDate: string | null;
      recurringYearly: boolean;
      sourceProfileId: string | null;
      reason: string | null;
    },
    embedType: PostEmbedType,
    branchId: string | null,
    isCancelled: boolean,
    sourceProfile: { displayName: string; isRemoved: boolean } | null,
  ): string {
    const display = resolveEventDisplayFields(
      {
        title: event.title,
        description: event.description,
        sourceProfileId: event.sourceProfileId,
      },
      sourceProfile,
    );

    if (isCancelled) {
      const reasonSuffix =
        !sourceProfile?.isRemoved && event.reason?.trim() ? ` Lý do: ${event.reason.trim()}.` : '';
      return `[Đã hủy] ${display.title} — Sự kiện đã bị hủy.${reasonSuffix}`;
    }

    const dateParts: string[] = [];
    if (event.originalDate) {
      try {
        dateParts.push(
          formatOriginalDateLabel(event.calendar, event.originalDate, event.recurringYearly),
        );
      } catch {
        dateParts.push(event.originalDate);
      }
    }
    // Với sự kiện lặp hằng năm, chỉ ghi ngày gốc (originalDate) trong Post.content để tránh lệch năm
    // so với embedPayload.solarDate được FeedEmbedService tính live theo kỳ kế tiếp.
    if (!event.recurringYearly && event.solarDate) {
      const [yyyy, mm, dd] = event.solarDate.split('-');
      if (yyyy && mm && dd) {
        const solarDisplay = `${dd}/${mm}/${yyyy}`;
        if (!dateParts.some((part) => part.includes(solarDisplay))) {
          dateParts.push(`Dương lịch: ${solarDisplay}`);
        }
      }
    }

    const scheduleText = dateParts.join(' · ');
    const locationText =
      !sourceProfile?.isRemoved && event.location?.trim()
        ? ` · Địa điểm: ${event.location.trim()}`
        : '';

    if (embedType === PostEmbedType.MEMORIAL) {
      return `Lịch giỗ: ${display.title}${scheduleText ? ` — ${scheduleText}` : ''}${locationText}`;
    }

    const scopePrefix = branchId ? 'Sự kiện chi' : 'Sự kiện dòng họ';
    return `${scopePrefix}: ${display.title}${scheduleText ? ` — ${scheduleText}` : ''}${locationText}`;
  }

  private readEmbedObject(
    raw: Prisma.JsonValue | null | undefined,
  ): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return raw as Record<string, unknown>;
  }
}
