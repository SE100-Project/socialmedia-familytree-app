import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ContentStatus, PostEmbedType, Prisma, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ANONYMOUS_MEMBER_NAME, loadMemberNames } from '../common/member-names';
import { getCampaignProgress, toMoneyNumber } from '../funds/fund-ledger';
import {
  CAMPAIGN_CLOSED,
  CAMPAIGN_CREATED,
  CAMPAIGN_UPDATED,
  CampaignDomainEvent,
  CONTRIBUTION_APPROVED,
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

export interface StoredHonorStateEntry {
  contributorAccountId: string;
  honorConsent: boolean;
  /** Chỉ lưu tên khi `honorConsent === true`; khi `false` bắt buộc là `null` (FR-36). */
  displayName: string | null;
  lastEventId: string;
  occurredAt: string;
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
  raisedAmount: number;
  contributionCount: number;
  lastCampaignOccurredAt: string | null;
  processedEventIds: string[];
  contributionHonors: Record<string, StoredHonorStateEntry>;
}

const SYSTEM_FUNDRAISING_CATEGORY: PostCategoryDto = 'KHUYEN_HOC_THANH_TICH';
const MAX_PROCESSED_EVENT_IDS = 200;
const MAX_HONORED_NAMES_IN_CONTENT = 5;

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
 * - Chống xử lý trùng theo `eventId` và chỉ áp dụng cập nhật mới hơn theo `occurredAt`.
 * - Phạm vi bài (`branchId`) bám chặt `branchId` của đợt/quỹ (`null` = `TOAN_HO`, khác `null` = `TRONG_CHI`).
 * - FR-36: chỉ vinh danh tên người đóng góp khi `honorConsent === true`, gỡ ngay tên khi `honorConsent === false`,
 *   tuyệt đối không lộ số tiền đóng góp cá nhân hay tên ngoài phạm vi/ẩn danh.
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
    const isClosed = event.eventType === CAMPAIGN_CLOSED || Boolean(event.closedAt);
    const closedAt = isClosed ? (event.closedAt ?? event.occurredAt) : null;

    if (prevPayload) {
      const incomingTs = parseIsoTimestamp(event.occurredAt);
      const prevTs = parseIsoTimestamp(prevPayload.lastCampaignOccurredAt);
      if (incomingTs !== null && prevTs !== null) {
        if (incomingTs < prevTs) {
          return { action: 'SKIPPED', postId: existing!.id, campaignId };
        }
        // Cùng mốc thời gian: chỉ cho phép CAMPAIGN_CLOSED ghi đè trạng thái đang mở
        if (incomingTs === prevTs && !(isClosed && !prevPayload.isClosed)) {
          return { action: 'SKIPPED', postId: existing!.id, campaignId };
        }
      }
    }

    const progress = await this.loadCampaignProgressSafe(tx, campaignId);
    const nextPayload: StoredSystemFundEmbedPayload = {
      systemGenerated: true,
      campaignId,
      fundId: event.fundId,
      fundName: event.fundName,
      name: event.name,
      purpose: event.purpose,
      targetAmount: event.targetAmount,
      startDate: event.startDate,
      endDate: event.endDate,
      isClosed,
      closedAt,
      raisedAmount: progress?.raisedAmount ?? prevPayload?.raisedAmount ?? 0,
      contributionCount: progress?.contributionCount ?? prevPayload?.contributionCount ?? 0,
      lastCampaignOccurredAt: event.occurredAt,
      processedEventIds: this.appendProcessedEventId(prevPayload?.processedEventIds, event.eventId),
      contributionHonors: prevPayload?.contributionHonors ?? {},
    };

    const nextContent = this.buildPostContent(nextPayload, event.branchId);

    if (!existing) {
      const authorId = await this.resolveAuthorId(tx, event.clanId, event.branchId, event.actorId);
      if (!authorId) {
        this.logger.warn(
          `Không tìm thấy tài khoản tác giả hợp lệ để tạo thẻ đợt huy động ${campaignId} (clanId=${event.clanId})`,
        );
        return { action: 'SKIPPED', postId: null, campaignId };
      }

      const created = await tx.post.create({
        data: {
          clanId: event.clanId,
          branchId: event.branchId,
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
        actorId: authorId,
        action: 'SYSTEM_FUNDRAISING_CARD_CREATED',
        entityType: 'POST',
        entityId: created.id,
        after: {
          clanId: event.clanId,
          branchId: created.branchId,
          campaignId,
          fundId: event.fundId,
          isClosed,
          sourceEventId: event.eventId,
        },
        tx,
      });

      return { action: 'CREATED', postId: created.id, campaignId };
    }

    await tx.post.update({
      where: { id: existing.id },
      data: {
        branchId: event.branchId,
        content: nextContent,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });

    await this.audit.log({
      actorId: event.actorId || existing.authorId,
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
        branchId: event.branchId,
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
    prevPayload: StoredSystemFundEmbedPayload | null,
  ): Promise<SyncFundCardResult> {
    const campaignId = event.campaignId;

    // 1) Kiểm tra thứ tự occurredAt cho cùng contributionRequestId (entityId)
    const prevHonors = { ...(prevPayload?.contributionHonors ?? {}) };
    const existingHonor = prevHonors[event.entityId];
    if (existingHonor) {
      if (existingHonor.lastEventId === event.eventId) {
        return { action: 'SKIPPED', postId: existing?.id ?? null, campaignId };
      }
      const incomingTs = parseIsoTimestamp(event.occurredAt);
      const prevTs = parseIsoTimestamp(existingHonor.occurredAt);
      if (incomingTs !== null && prevTs !== null) {
        if (incomingTs < prevTs) {
          return { action: 'SKIPPED', postId: existing?.id ?? null, campaignId };
        }
        // Cùng mốc ms: ưu tiên an toàn quyền riêng tư (honor-changed / honorConsent=false thắng)
        if (incomingTs === prevTs) {
          const incomingRevokes =
            event.eventType === CONTRIBUTION_HONOR_CHANGED && !event.honorConsent;
          const prevAlreadyRevoked = !existingHonor.honorConsent;
          if (!incomingRevokes || prevAlreadyRevoked) {
            return { action: 'SKIPPED', postId: existing?.id ?? null, campaignId };
          }
        }
      }
    }

    // 2) Nạp thông tin đợt nếu chưa có thẻ hệ thống (vd. đợt cũ hoặc event đến trước CAMPAIGN_CREATED)
    let snapshot: StoredCampaignSnapshot | null = prevPayload;
    let effectiveBranchId: string | null = existing ? existing.branchId : event.branchId;
    if (!snapshot) {
      const campaign = await tx.campaign.findUnique({
        where: { id: campaignId },
        include: { fund: true },
      });
      if (!campaign || !campaign.fund || campaign.fund.clanId !== event.clanId) {
        return { action: 'SKIPPED', postId: null, campaignId };
      }
      effectiveBranchId = campaign.fund.branchId;
      snapshot = {
        name: campaign.name,
        fundName: campaign.fund.name,
        purpose: campaign.purpose,
        targetAmount: campaign.targetAmount ? toMoneyNumber(campaign.targetAmount) : null,
        startDate: campaign.startAt ? getTodayVietnamDateKey(campaign.startAt) : null,
        endDate: campaign.endAt ? getTodayVietnamDateKey(campaign.endAt) : null,
        isClosed: Boolean(campaign.closedAt),
        closedAt: campaign.closedAt?.toISOString() ?? null,
      };
    }

    // 3) FR-36: CHỈ nạp & lưu tên khi honorConsent === true; khi false thì xóa sạch displayName (= null)
    let resolvedDisplayName: string | null = null;
    if (event.honorConsent) {
      const names = await loadMemberNames(tx, event.clanId, [event.contributorAccountId]);
      const candidate = names.get(event.contributorAccountId) ?? null;
      resolvedDisplayName = candidate && candidate !== ANONYMOUS_MEMBER_NAME ? candidate : null;
    }

    prevHonors[event.entityId] = {
      contributorAccountId: event.contributorAccountId,
      honorConsent: event.honorConsent,
      displayName: resolvedDisplayName,
      lastEventId: event.eventId,
      occurredAt: event.occurredAt,
    };

    const progress = await this.loadCampaignProgressSafe(tx, campaignId);
    const nextRaisedAmount = progress?.raisedAmount ?? prevPayload?.raisedAmount ?? 0;
    const nextContributionCount =
      progress?.contributionCount ??
      (event.eventType === CONTRIBUTION_APPROVED && !existingHonor
        ? (prevPayload?.contributionCount ?? 0) + 1
        : (prevPayload?.contributionCount ?? 0));

    const nextPayload: StoredSystemFundEmbedPayload = {
      systemGenerated: true,
      campaignId,
      fundId: event.fundId,
      ...snapshot,
      raisedAmount: nextRaisedAmount,
      contributionCount: nextContributionCount,
      lastCampaignOccurredAt: prevPayload?.lastCampaignOccurredAt ?? null,
      processedEventIds: this.appendProcessedEventId(prevPayload?.processedEventIds, event.eventId),
      contributionHonors: prevHonors,
    };

    const nextContent = this.buildPostContent(nextPayload, effectiveBranchId);

    if (!existing) {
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
        actorId: authorId,
        action: 'SYSTEM_FUNDRAISING_CARD_CREATED',
        entityType: 'POST',
        entityId: created.id,
        after: {
          clanId: event.clanId,
          branchId: created.branchId,
          campaignId,
          fundId: event.fundId,
          sourceEventId: event.eventId,
          contributionId: event.entityId,
          honorConsent: event.honorConsent,
        },
        tx,
      });

      return { action: 'CREATED', postId: created.id, campaignId };
    }

    await tx.post.update({
      where: { id: existing.id },
      data: {
        branchId: effectiveBranchId,
        content: nextContent,
        embedPayload: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });

    await this.audit.log({
      actorId: event.actorId || existing.authorId,
      action:
        event.eventType === CONTRIBUTION_HONOR_CHANGED
          ? 'SYSTEM_FUNDRAISING_CARD_HONOR_UPDATED'
          : 'SYSTEM_FUNDRAISING_CARD_CONTRIBUTION_SYNCED',
      entityType: 'POST',
      entityId: existing.id,
      after: {
        clanId: event.clanId,
        branchId: effectiveBranchId,
        campaignId,
        contributionId: event.entityId,
        honorConsent: event.honorConsent,
        sourceEventId: event.eventId,
      },
      tx,
    });

    return { action: 'UPDATED', postId: existing.id, campaignId };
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

  private async loadCampaignProgressSafe(
    tx: Prisma.TransactionClient,
    campaignId: string,
  ): Promise<{ raisedAmount: number; contributionCount: number } | null> {
    if (typeof tx.$queryRaw !== 'function') {
      return null;
    }
    try {
      const map = await getCampaignProgress(tx, [campaignId]);
      const entry = map.get(campaignId);
      if (!entry) return null;
      return {
        raisedAmount: toMoneyNumber(entry.raisedAmount),
        contributionCount: entry.contributionCount,
      };
    } catch {
      return null;
    }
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
    const clanHead = await tx.roleAssignment.findFirst({
      where: {
        clanId,
        type: RoleType.CLAN_HEAD,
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

  private buildPostContent(payload: StoredSystemFundEmbedPayload, branchId: string | null): string {
    const scopePrefix = branchId ? 'Đợt huy động quỹ chi' : 'Đợt huy động quỹ dòng họ';
    const statusPrefix = payload.isClosed ? '[Đã đóng] ' : '';
    const segments: string[] = [
      `${statusPrefix}${scopePrefix}: ${payload.name} (${payload.fundName})`,
    ];

    if (payload.purpose?.trim()) {
      segments.push(payload.purpose.trim());
    }

    if (payload.targetAmount && payload.targetAmount > 0) {
      segments.push(`Mục tiêu: ${payload.targetAmount.toLocaleString('vi-VN')} VND`);
    }

    if (payload.startDate && payload.endDate) {
      segments.push(`Thời gian: ${payload.startDate} đến ${payload.endDate}`);
    }

    if (payload.isClosed) {
      segments.push('Đợt huy động đã kết thúc tiếp nhận đóng góp.');
    }

    // FR-36: Chỉ liệt kê tên người đóng góp có `honorConsent === true`, KHÔNG ghi số tiền cá nhân
    const honoredNames = Array.from(
      new Set(
        Object.values(payload.contributionHonors)
          .filter(
            (entry) =>
              entry.honorConsent &&
              typeof entry.displayName === 'string' &&
              entry.displayName.trim().length > 0 &&
              entry.displayName !== ANONYMOUS_MEMBER_NAME,
          )
          .map((entry) => entry.displayName!.trim()),
      ),
    );
    if (honoredNames.length > 0) {
      const visible = honoredNames.slice(0, MAX_HONORED_NAMES_IN_CONTENT);
      const extra = honoredNames.length - visible.length;
      const suffix = extra > 0 ? ` và ${extra} thành viên khác` : '';
      segments.push(`Ghi nhận đóng góp: ${visible.join(', ')}${suffix}`);
    }

    return segments.join(' · ');
  }

  private parseStoredPayload(
    raw: Prisma.JsonValue | null | undefined,
  ): StoredSystemFundEmbedPayload | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (obj.systemGenerated !== true || typeof obj.campaignId !== 'string') return null;

    const rawHonors =
      obj.contributionHonors &&
      typeof obj.contributionHonors === 'object' &&
      !Array.isArray(obj.contributionHonors)
        ? (obj.contributionHonors as Record<string, unknown>)
        : {};
    const contributionHonors: Record<string, StoredHonorStateEntry> = {};
    for (const [key, val] of Object.entries(rawHonors)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const item = val as Record<string, unknown>;
      if (
        typeof item.contributorAccountId === 'string' &&
        typeof item.honorConsent === 'boolean' &&
        typeof item.lastEventId === 'string' &&
        typeof item.occurredAt === 'string'
      ) {
        contributionHonors[key] = {
          contributorAccountId: item.contributorAccountId,
          honorConsent: item.honorConsent,
          displayName:
            item.honorConsent && typeof item.displayName === 'string' ? item.displayName : null,
          lastEventId: item.lastEventId,
          occurredAt: item.occurredAt,
        };
      }
    }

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
      raisedAmount: typeof obj.raisedAmount === 'number' ? obj.raisedAmount : 0,
      contributionCount: typeof obj.contributionCount === 'number' ? obj.contributionCount : 0,
      lastCampaignOccurredAt:
        typeof obj.lastCampaignOccurredAt === 'string' ? obj.lastCampaignOccurredAt : null,
      processedEventIds,
      contributionHonors,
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
