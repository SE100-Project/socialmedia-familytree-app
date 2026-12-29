import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ContentStatus, MemberStatus, PostEmbedType, Prisma, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { resolveEventDisplayFields } from '../events/event-display.helper';
import {
  ClanEventDomainEvent,
  EVENT_CANCELLED,
  EVENT_DOMAIN_EVENT_BUS,
  EventDomainEventPublisher,
} from '../events/event.events';
import { formatOriginalDateLabel } from '../events/lunar-calendar';
import { acquireTxAdvisoryLock, isPrismaUniqueError } from '../genealogy/genealogy.helpers';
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
    const category = isMemorial ? SYSTEM_MEMORIAL_CATEGORY : SYSTEM_EVENT_CATEGORY;
    const isCancelled = event.eventType === EVENT_CANCELLED || event.cancelled;

    const targetBranchId = this.resolveTargetBranchId(event);
    if (targetBranchId === undefined) {
      this.logger.warn(
        `Bỏ qua đồng bộ thẻ bảng tin cho sự kiện ${event.entityId}: scope=TRONG_CHI nhưng thiếu branchId`,
      );
      return { action: 'SKIPPED', postId: null, embedType };
    }

    try {
      return await this.syncInTx(event, embedType, category, targetBranchId, isCancelled);
    } catch (err) {
      if (!isPrismaUniqueError(err)) {
        throw err;
      }
      // Race condition ở DB (partial unique index): transaction đầu đã rollback,
      // chạy lại trong transaction mới để cập nhật bản ghi thắng cuộc (tránh lỗi 25P02 của Postgres).
      return this.syncInTx(event, embedType, category, targetBranchId, isCancelled);
    }
  }

  private async syncInTx(
    event: ClanEventDomainEvent,
    embedType: PostEmbedType,
    category: PostCategoryDto,
    effectiveBranchId: string | null,
    isCancelled: boolean,
  ): Promise<SyncEventCardResult> {
    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'feed_event_card', `${event.clanId}:${event.entityId}`);

      const sourceProfile = event.sourceProfileId
        ? await tx.memberProfile.findFirst({
            where: { id: event.sourceProfileId, clanId: event.clanId },
            select: { id: true, fullName: true, status: true, branchId: true },
          })
        : null;

      const isProfileRemoved = sourceProfile?.status === MemberStatus.REMOVED;
      const nextContent = this.buildPostContent(
        event,
        embedType,
        effectiveBranchId,
        isCancelled,
        sourceProfile ? { displayName: sourceProfile.fullName, isRemoved: isProfileRemoved } : null,
      );
      const nextPayload: StoredSystemEmbedPayload = {
        systemGenerated: true,
        eventId: event.entityId,
        ...(embedType === PostEmbedType.MEMORIAL && event.sourceProfileId
          ? { profileId: event.sourceProfileId }
          : {}),
        cancelled: isCancelled,
        lastSourceEventId: event.eventId,
      };

      const existing = await this.findExistingSystemCard(tx, event, embedType);

      if (!existing) {
        if (isCancelled) {
          return { action: 'SKIPPED', postId: null, embedType };
        }

        const authorId = await this.resolveAuthorId(
          tx,
          event.clanId,
          effectiveBranchId,
          event.actorId,
        );
        if (!authorId) {
          this.logger.warn(
            `Không tìm thấy tài khoản tác giả hợp lệ để tạo thẻ bảng tin cho sự kiện ${event.entityId} (clanId=${event.clanId})`,
          );
          return { action: 'SKIPPED', postId: null, embedType };
        }

        const created = await tx.post.create({
          data: {
            clanId: event.clanId,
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
          actorId: authorId,
          action: 'SYSTEM_EVENT_CARD_CREATED',
          entityType: 'POST',
          entityId: created.id,
          after: {
            clanId: event.clanId,
            branchId: created.branchId,
            embedType,
            sourceEventId: event.eventId,
            eventId: event.entityId,
            profileId: event.sourceProfileId,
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
    },
    event: ClanEventDomainEvent,
    embedType: PostEmbedType,
    effectiveBranchId: string | null,
    nextContent: string,
    nextPayload: StoredSystemEmbedPayload,
    isCancelled: boolean,
  ): Promise<SyncEventCardResult> {
    const prevPayload = this.readEmbedObject(existing.embedPayload);
    if (prevPayload?.lastSourceEventId === event.eventId) {
      return { action: 'SKIPPED', postId: existing.id, embedType };
    }

    const sameState =
      existing.branchId === effectiveBranchId &&
      existing.content === nextContent &&
      prevPayload?.eventId === nextPayload.eventId &&
      prevPayload?.profileId === nextPayload.profileId &&
      Boolean(prevPayload?.cancelled) === nextPayload.cancelled;

    if (sameState) {
      return { action: 'SKIPPED', postId: existing.id, embedType };
    }

    // Không tự động khôi phục status nếu quản lý đã chủ động ẩn/xóa bài (UC-23/24);
    // vẫn cập nhật branchId/content/embedPayload để phạm vi & trạng thái luôn nhất quán.
    await tx.post.update({
      where: { id: existing.id },
      data: {
        branchId: effectiveBranchId,
        content: nextContent,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });

    const auditActorId = event.actorId ?? existing.authorId;
    await this.audit.log({
      actorId: auditActorId,
      action: isCancelled ? 'SYSTEM_EVENT_CARD_CANCELLED' : 'SYSTEM_EVENT_CARD_UPDATED',
      entityType: 'POST',
      entityId: existing.id,
      before: {
        clanId: event.clanId,
        branchId: existing.branchId,
        cancelled: Boolean(prevPayload?.cancelled),
        content: existing.content,
      },
      after: {
        clanId: event.clanId,
        branchId: effectiveBranchId,
        cancelled: isCancelled,
        content: nextContent,
        sourceEventId: event.eventId,
        eventId: event.entityId,
        profileId: event.sourceProfileId,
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
    event: ClanEventDomainEvent,
    embedType: PostEmbedType,
  ) {
    const matchers: Prisma.PostWhereInput[] = [
      { embedPayload: { path: ['eventId'], equals: event.entityId } },
    ];
    if (embedType === PostEmbedType.MEMORIAL && event.sourceProfileId) {
      matchers.push({ embedPayload: { path: ['profileId'], equals: event.sourceProfileId } });
    }

    return tx.post.findFirst({
      where: {
        clanId: event.clanId,
        embedType,
        AND: [
          { embedPayload: { path: ['systemGenerated'], equals: true } },
          matchers.length === 1 ? matchers[0] : { OR: matchers },
        ],
      },
      select: {
        id: true,
        branchId: true,
        content: true,
        embedPayload: true,
        status: true,
        authorId: true,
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
    if (actorId && actorId.trim().length > 0) {
      return actorId.trim();
    }

    const now = new Date();
    const clanHeadRole = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        type: RoleType.CLAN_HEAD,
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
    event: ClanEventDomainEvent,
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
    if (event.solarDate) {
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
