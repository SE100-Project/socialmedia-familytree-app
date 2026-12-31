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
  ContentStatus,
  MemberStatus,
  PostEmbedType,
  Prisma,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { toMoneyNumber } from '../funds/fund-ledger';
import {
  CAMPAIGN_CLOSED,
  CAMPAIGN_CREATED,
  CAMPAIGN_UPDATED,
  CampaignDomainEvent,
  CONTRIBUTION_HONOR_CHANGED,
  ContributionDomainEvent,
  FUND_DOMAIN_EVENT_BUS,
  FundDomainEvent,
  FundDomainEventBus,
} from '../funds/fund.events';
import {
  acquireTxAdvisoryLock,
  getTodayVietnamDateKey,
  isPrismaUniqueError,
} from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { PostCategoryDto } from './dto';

export interface SyncFundCardResult {
  action: 'CREATED' | 'UPDATED' | 'SKIPPED';
  postId: string | null;
  campaignId: string;
}

interface StoredCampaignSnapshot {
  name: string;
  fundName: string;
  purpose: string | null;
  targetAmount: number | null;
  startDate: string | null;
  endDate: string | null;
  isClosed: boolean;
  closedAt: string | null;
}

interface StoredSystemFundEmbedPayload extends StoredCampaignSnapshot {
  systemGenerated: true;
  campaignId: string;
  fundId: string;
  lastCampaignOccurredAt: string | null;
  processedEventIds: string[];
}

const SYSTEM_FUNDRAISING_CATEGORY: PostCategoryDto = 'KHUYEN_HOC_THANH_TICH';
const MAX_PROCESSED_EVENT_IDS = 200;

function parseIsoTimestamp(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function isCampaignEvent(event: FundDomainEvent): event is CampaignDomainEvent {
  return (
    event.eventType === CAMPAIGN_CREATED ||
    event.eventType === CAMPAIGN_UPDATED ||
    event.eventType === CAMPAIGN_CLOSED
  );
}

/**
 * B3-17 (Phần 2): Lắng nghe sự kiện nghiệp vụ từ `FundDomainEventBus`
 * (`CAMPAIGN_CREATED`, `CAMPAIGN_UPDATED`, `CAMPAIGN_CLOSED`, `CONTRIBUTION_APPROVED`, `CONTRIBUTION_HONOR_CHANGED`)
 * để tự động tạo/cập nhật thẻ đợt huy động (`PostEmbedType.FUNDRAISING`) trên bảng tin.
 *
 * - Mỗi đợt huy động (`campaignId`) duy nhất 1 bài hệ thống: khóa `acquireTxAdvisoryLock` + partial unique index
 *   `Post_clanId_system_embed_campaignId_key` + retry `P2002` trong transaction mới.
 * - Chống xử lý trùng theo `eventId`, đọc lại trạng thái `Campaign` mới nhất từ DB và kiểm tra thứ tự `occurredAt`.
 * - Không lưu cứng số tiền đóng góp (`raisedAmount`, `contributionCount`) hay tên vinh danh (`contributionHonors`) vào
 *   `Post.content` / JSONB: toàn bộ số liệu và danh sách vinh danh `FR-36`/`BR-13` được `FeedEmbedService` hydrate live
 *   từ DB khi đọc để luôn đúng sau khi đảo bút toán (`reversesId`) hoặc xóa mềm hồ sơ (`REMOVED`).
 * - Phạm vi bài (`branchId`) bám chặt `branchId` của quỹ (`null` = `TOAN_HO`, khác `null` = `TRONG_CHI`).
 * - Không tạo bài mới cho đợt đã đóng (`closedAt != null`) hoặc từ sự kiện `CONTRIBUTION_HONOR_CHANGED` (chống lộ danh tính ẩn danh FR-36).
 */
@Injectable()
export class FeedFundCardService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeedFundCardService.name);
  private unsubscribeFundBus: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(FUND_DOMAIN_EVENT_BUS)
    private readonly fundBus?: FundDomainEventBus,
  ) {}

  onModuleInit(): void {
    if (this.fundBus) {
      this.unsubscribeFundBus = this.fundBus.onEvent(async (event) => {
        await this.handleFundEvent(event);
      });
    }
  }

  onModuleDestroy(): void {
    if (this.unsubscribeFundBus) {
      this.unsubscribeFundBus();
      this.unsubscribeFundBus = null;
    }
  }

  async handleFundEvent(event: FundDomainEvent): Promise<SyncFundCardResult> {
    try {
      return await this.syncInTx(event);
    } catch (err) {
      if (!isPrismaUniqueError(err)) {
        throw err;
      }
      // Race condition ở partial unique index: transaction đầu đã rollback,
      // chạy lại trong transaction mới để cập nhật bản ghi thắng cuộc (tránh lỗi 25P02 của Postgres).
      return this.syncInTx(event);
    }
  }

  private async syncInTx(event: FundDomainEvent): Promise<SyncFundCardResult> {
    const campaignId = isCampaignEvent(event) ? event.entityId : event.campaignId;

    return this.prisma.$transaction(async (tx) => {
      await acquireTxAdvisoryLock(tx, 'feed_fund_card', `${event.clanId}:${campaignId}`);

      const existing = await this.findExistingSystemCard(tx, event.clanId, campaignId);
      const prevPayload = existing ? this.parseStoredPayload(existing.embedPayload) : null;

      // 1) Chống xử lý trùng tuyệt đối theo eventId
      if (prevPayload?.processedEventIds.includes(event.eventId)) {
        return { action: 'SKIPPED', postId: existing!.id, campaignId };
      }

      if (isCampaignEvent(event)) {
        return this.applyCampaignEventInTx(tx, event, existing, prevPayload);
      }

      return this.applyContributionEventInTx(tx, event, existing, prevPayload);
    });
  }

  private async applyCampaignEventInTx(
    tx: Prisma.TransactionClient,
    event: CampaignDomainEvent,
    existing: ExistingFundPost | null,
    prevPayload: StoredSystemFundEmbedPayload | null,
  ): Promise<SyncFundCardResult> {
    const campaignId = event.entityId;
    const isIncomingClose = event.eventType === CAMPAIGN_CLOSED || Boolean(event.closedAt);

    if (prevPayload) {
      const incomingTs = parseIsoTimestamp(event.occurredAt);
      const prevTs = parseIsoTimestamp(prevPayload.lastCampaignOccurredAt);
      if (incomingTs !== null && prevTs !== null) {
        if (incomingTs < prevTs) {
          return { action: 'SKIPPED', postId: existing!.id, campaignId };
        }
        // Cùng mốc thời gian: chỉ cho phép CAMPAIGN_CLOSED ghi đè trạng thái đang mở
        if (incomingTs === prevTs && !(isIncomingClose && !prevPayload.isClosed)) {
          return { action: 'SKIPPED', postId: existing!.id, campaignId };
        }
      }
    }

    // State-based projection: luôn đọc lại bản ghi Campaign mới nhất trong DB sau khi lấy khóa
    const dbCampaign = await tx.campaign.findUnique({
      where: { id: campaignId },
      include: { fund: true },
    });
    if (!dbCampaign || !dbCampaign.fund || dbCampaign.fund.clanId !== event.clanId) {
      return { action: 'SKIPPED', postId: existing?.id ?? null, campaignId };
    }

    const effectiveBranchId = dbCampaign.fund.branchId;
    const isClosed = Boolean(dbCampaign.closedAt);
    const closedAt = dbCampaign.closedAt?.toISOString() ?? null;

    // Không tạo bài viết mới cho đợt đã đóng (tránh đăng "[Đã đóng]" của đợt cũ lên bảng tin hôm nay)
    if (!existing && isClosed) {
      return { action: 'SKIPPED', postId: null, campaignId };
    }

    const snapshot: StoredCampaignSnapshot = {
      name: dbCampaign.name,
      fundName: dbCampaign.fund.name,
      purpose: dbCampaign.purpose,
      targetAmount: dbCampaign.targetAmount ? toMoneyNumber(dbCampaign.targetAmount) : null,
      startDate: dbCampaign.startAt ? getTodayVietnamDateKey(dbCampaign.startAt) : null,
      endDate: dbCampaign.endAt ? getTodayVietnamDateKey(dbCampaign.endAt) : null,
      isClosed,
      closedAt,
    };

    const nextPayload: StoredSystemFundEmbedPayload = {
      systemGenerated: true,
      campaignId,
      fundId: dbCampaign.fundId,
      ...snapshot,
      lastCampaignOccurredAt: event.occurredAt,
      processedEventIds: this.appendProcessedEventId(prevPayload?.processedEventIds, event.eventId),
    };

    const nextContent = this.buildPostContent(snapshot, effectiveBranchId);

    if (!existing) {
      const authorId = await this.resolveAuthorId(
        tx,
        event.clanId,
        effectiveBranchId,
        event.actorId,
      );
      if (!authorId) {
        this.logger.warn(
          `Không tìm thấy tài khoản tác giả hợp lệ để tạo thẻ đợt huy động ${campaignId} (clanId=${event.clanId})`,
        );
        return { action: 'SKIPPED', postId: null, campaignId };
      }

      const created = await tx.post.create({
        data: {
          clanId: event.clanId,
          branchId: effectiveBranchId,
          authorId,
          category: SYSTEM_FUNDRAISING_CATEGORY,
          content: nextContent,
          embedType: PostEmbedType.FUNDRAISING,
          embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
          pinned: false,
          official: false,
          status: ContentStatus.PUBLISHED,
        },
        select: { id: true, branchId: true },
      });

      await this.audit.log({
        actorId: event.actorId?.trim() || null,
        action: 'SYSTEM_FUNDRAISING_CARD_CREATED',
        entityType: 'POST',
        entityId: created.id,
        after: {
          clanId: event.clanId,
          branchId: created.branchId,
          campaignId,
          fundId: dbCampaign.fundId,
          isClosed,
          sourceEventId: event.eventId,
        },
        tx,
      });

      return { action: 'CREATED', postId: created.id, campaignId };
    }

    const sameState =
      existing.branchId === effectiveBranchId &&
      existing.content === nextContent &&
      Boolean(prevPayload?.isClosed) === isClosed &&
      (prevPayload?.closedAt ?? null) === closedAt &&
      (prevPayload?.targetAmount ?? null) === snapshot.targetAmount &&
      (prevPayload?.startDate ?? null) === snapshot.startDate &&
      (prevPayload?.endDate ?? null) === snapshot.endDate &&
      (prevPayload?.name ?? '') === snapshot.name &&
      (prevPayload?.fundName ?? '') === snapshot.fundName &&
      (prevPayload?.purpose ?? null) === snapshot.purpose;

    if (sameState || existing.status === ContentStatus.DELETED) {
      return { action: 'SKIPPED', postId: existing.id, campaignId };
    }

    // Không tự động khôi phục status nếu quản lý đã chủ động ẩn bài (UC-23/24)
    await tx.post.update({
      where: { id: existing.id },
      data: {
        branchId: effectiveBranchId,
        content: nextContent,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });

    await this.audit.log({
      actorId: event.actorId?.trim() || null,
      action: isClosed ? 'SYSTEM_FUNDRAISING_CARD_CLOSED' : 'SYSTEM_FUNDRAISING_CARD_UPDATED',
      entityType: 'POST',
      entityId: existing.id,
      before: {
        clanId: event.clanId,
        branchId: existing.branchId,
        isClosed: prevPayload?.isClosed ?? false,
      },
      after: {
        clanId: event.clanId,
        branchId: effectiveBranchId,
        campaignId,
        isClosed,
        closedAt,
        sourceEventId: event.eventId,
      },
      tx,
    });

    return { action: 'UPDATED', postId: existing.id, campaignId };
  }

  private async applyContributionEventInTx(
    tx: Prisma.TransactionClient,
    event: ContributionDomainEvent,
    existing: ExistingFundPost | null,
    _prevPayload: StoredSystemFundEmbedPayload | null,
  ): Promise<SyncFundCardResult> {
    const campaignId = event.campaignId;

    // FR-36: Danh sách vinh danh được hydrate live từ DB khi đọc bài viết.
    // CONTRIBUTION_HONOR_CHANGED tuyệt đối KHÔNG tạo thẻ mới và không bao giờ dùng tài khoản người góp làm authorId.
    if (event.eventType === CONTRIBUTION_HONOR_CHANGED) {
      return { action: 'SKIPPED', postId: existing?.id ?? null, campaignId };
    }

    // Nếu thẻ hệ thống đã tồn tại (kể cả đã ẩn/xóa), bỏ qua cập nhật ồn ào vì tiến độ & vinh danh luôn đọc live.
    if (existing) {
      return { action: 'SKIPPED', postId: existing.id, campaignId };
    }

    // Đợt cũ chưa có thẻ hệ thống khi duyệt đóng góp: tạo thẻ nếu đợt còn mở (không tạo cho đợt đã đóng)
    const campaign = await tx.campaign.findUnique({
      where: { id: campaignId },
      include: { fund: true },
    });
    if (
      !campaign ||
      !campaign.fund ||
      campaign.fund.clanId !== event.clanId ||
      Boolean(campaign.closedAt)
    ) {
      return { action: 'SKIPPED', postId: null, campaignId };
    }

    const effectiveBranchId = campaign.fund.branchId;
    const snapshot: StoredCampaignSnapshot = {
      name: campaign.name,
      fundName: campaign.fund.name,
      purpose: campaign.purpose,
      targetAmount: campaign.targetAmount ? toMoneyNumber(campaign.targetAmount) : null,
      startDate: campaign.startAt ? getTodayVietnamDateKey(campaign.startAt) : null,
      endDate: campaign.endAt ? getTodayVietnamDateKey(campaign.endAt) : null,
      isClosed: false,
      closedAt: null,
    };

    const nextPayload: StoredSystemFundEmbedPayload = {
      systemGenerated: true,
      campaignId,
      fundId: campaign.fundId,
      ...snapshot,
      lastCampaignOccurredAt: null,
      processedEventIds: this.appendProcessedEventId(undefined, event.eventId),
    };

    const authorId = await this.resolveAuthorId(
      tx,
      event.clanId,
      effectiveBranchId,
      event.actorId,
    );
    if (!authorId) {
      return { action: 'SKIPPED', postId: null, campaignId };
    }

    const created = await tx.post.create({
      data: {
        clanId: event.clanId,
        branchId: effectiveBranchId,
        authorId,
        category: SYSTEM_FUNDRAISING_CATEGORY,
        content: this.buildPostContent(snapshot, effectiveBranchId),
        embedType: PostEmbedType.FUNDRAISING,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
        pinned: false,
        official: false,
        status: ContentStatus.PUBLISHED,
      },
      select: { id: true, branchId: true },
    });

    await this.audit.log({
      actorId: event.actorId?.trim() || null,
      action: 'SYSTEM_FUNDRAISING_CARD_CREATED',
      entityType: 'POST',
      entityId: created.id,
      after: {
        clanId: event.clanId,
        branchId: created.branchId,
        campaignId,
        fundId: campaign.fundId,
        sourceEventId: event.eventId,
        contributionId: event.entityId,
      },
      tx,
    });

    return { action: 'CREATED', postId: created.id, campaignId };
  }

  private async findExistingSystemCard(
    tx: Prisma.TransactionClient,
    clanId: string,
    campaignId: string,
  ): Promise<ExistingFundPost | null> {
    return tx.post.findFirst({
      where: {
        clanId,
        embedType: PostEmbedType.FUNDRAISING,
        AND: [
          { embedPayload: { path: ['systemGenerated'], equals: true } },
          { embedPayload: { path: ['campaignId'], equals: campaignId } },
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
    const now = new Date();
    if (actorId && actorId.trim().length > 0) {
      const actor = await tx.account.findUnique({
        where: { id: actorId.trim() },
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
            select: { type: true, branchId: true },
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
      const isTechSupport = Boolean(actor?.roles.some((r) => r.type === RoleType.TECH_SUPPORT));
      const isScopeManager = Boolean(
        actor?.roles.some(
          (r) =>
            r.type === RoleType.CLAN_HEAD ||
            (branchId !== null && r.type === RoleType.BRANCH_HEAD && r.branchId === branchId),
        ),
      );
      if (
        actor?.status === AccountStatus.ACTIVE &&
        hasValidClanProfile &&
        isScopeManager &&
        !isTechSupport
      ) {
        return actor.id;
      }
    }

    const eligibleManagerAccountWhere: Prisma.AccountWhereInput = {
      status: AccountStatus.ACTIVE,
      roles: {
        none: {
          clanId,
          type: RoleType.TECH_SUPPORT,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
      },
      OR: [
        { profile: { is: { clanId, status: { not: MemberStatus.REMOVED } } } },
        {
          accountProfileLinks: {
            some: {
              clanId,
              profile: { status: { not: MemberStatus.REMOVED } },
            },
          },
        },
      ],
    };

    const clanHead = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        type: RoleType.CLAN_HEAD,
        account: eligibleManagerAccountWhere,
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { accountId: true },
      orderBy: { validFrom: 'asc' },
    });
    if (clanHead?.accountId) return clanHead.accountId;

    if (branchId) {
      const branchHead = await tx.roleAssignment.findFirst({
        where: {
          clanId,
          branchId,
          type: RoleType.BRANCH_HEAD,
          account: eligibleManagerAccountWhere,
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: { accountId: true },
        orderBy: { validFrom: 'asc' },
      });
      if (branchHead?.accountId) return branchHead.accountId;
    }

    return null;
  }

  private appendProcessedEventId(existing: string[] | undefined, eventId: string): string[] {
    const list = Array.isArray(existing) ? [...existing] : [];
    if (!list.includes(eventId)) {
      list.push(eventId);
    }
    if (list.length > MAX_PROCESSED_EVENT_IDS) {
      return list.slice(list.length - MAX_PROCESSED_EVENT_IDS);
    }
    return list;
  }

  private buildPostContent(snapshot: StoredCampaignSnapshot, branchId: string | null): string {
    const scopePrefix = branchId ? 'Đợt huy động quỹ chi' : 'Đợt huy động quỹ dòng họ';
    const statusPrefix = snapshot.isClosed ? '[Đã đóng] ' : '';
    const segments: string[] = [
      `${statusPrefix}${scopePrefix}: ${snapshot.name} (${snapshot.fundName})`,
    ];

    if (snapshot.purpose?.trim()) {
      segments.push(snapshot.purpose.trim());
    }

    if (snapshot.isClosed) {
      segments.push('Đợt huy động đã kết thúc tiếp nhận đóng góp.');
    }

    return segments.join(' · ');
  }

  private parseStoredPayload(
    raw: Prisma.JsonValue | null | undefined,
  ): StoredSystemFundEmbedPayload | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (obj.systemGenerated !== true || typeof obj.campaignId !== 'string') return null;

    const processedEventIds = Array.isArray(obj.processedEventIds)
      ? obj.processedEventIds.filter((id): id is string => typeof id === 'string')
      : [];

    return {
      systemGenerated: true,
      campaignId: obj.campaignId,
      fundId: typeof obj.fundId === 'string' ? obj.fundId : '',
      fundName: typeof obj.fundName === 'string' ? obj.fundName : '',
      name: typeof obj.name === 'string' ? obj.name : '',
      purpose: typeof obj.purpose === 'string' ? obj.purpose : null,
      targetAmount: typeof obj.targetAmount === 'number' ? obj.targetAmount : null,
      startDate: typeof obj.startDate === 'string' ? obj.startDate : null,
      endDate: typeof obj.endDate === 'string' ? obj.endDate : null,
      isClosed: Boolean(obj.isClosed),
      closedAt: typeof obj.closedAt === 'string' ? obj.closedAt : null,
      lastCampaignOccurredAt:
        typeof obj.lastCampaignOccurredAt === 'string' ? obj.lastCampaignOccurredAt : null,
      processedEventIds,
    };
  }
}

interface ExistingFundPost {
  id: string;
  branchId: string | null;
  content: string;
  embedPayload: Prisma.JsonValue | null;
  status: ContentStatus;
  authorId: string;
}
