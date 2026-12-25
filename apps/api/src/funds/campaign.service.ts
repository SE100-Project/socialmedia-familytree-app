import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Campaign, Fund, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { getTodayVietnamDateKey, parseStrictIsoDate } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import {
  CampaignStatus,
  CampaignViewDto,
  CloseCampaignDto,
  CreateCampaignDto,
  ListCampaignsQueryDto,
  UpdateCampaignDto,
} from './dto';
import { FundAccessService } from './fund-access.service';
import { getCampaignProgress, toMoneyNumber } from './fund-ledger';
import {
  CAMPAIGN_CLOSED,
  CAMPAIGN_CREATED,
  CAMPAIGN_UPDATED,
  CampaignDomainEvent,
  FundDomainEventBus,
} from './fund.events';

export type CampaignRow = Campaign & { fund: Fund };

const NOT_FOUND = 'Không tìm thấy đợt huy động';
const STALE_CAMPAIGN =
  'Đợt huy động đã được cập nhật hoặc đóng bởi phiên làm việc khác, vui lòng tải lại trước khi lưu';

/** 00:00 giờ Việt Nam của một ngày (Việt Nam không dùng giờ mùa hè). */
function startOfVietnamDay(date: string): Date {
  parseStrictIsoDate(date, 'Ngày');
  return new Date(`${date}T00:00:00.000+07:00`);
}

function endOfVietnamDay(date: string): Date {
  parseStrictIsoDate(date, 'Ngày');
  return new Date(`${date}T23:59:59.999+07:00`);
}

const toDateKey = (value: Date | null) => (value ? getTodayVietnamDateKey(value) : null);

/** Trạng thái suy ra từ thời gian và `closedAt`, không lưu để không bị lệch khi qua ngày. */
export function resolveCampaignStatus(
  campaign: Pick<Campaign, 'startAt' | 'endAt' | 'closedAt'>,
  now = new Date(),
): CampaignStatus {
  if (campaign.closedAt) return 'CLOSED';
  if (campaign.startAt && campaign.startAt > now) return 'UPCOMING';
  if (campaign.endAt && campaign.endAt < now) return 'ENDED';
  return 'OPEN';
}

function statusWhere(status: CampaignStatus, now: Date): Prisma.CampaignWhereInput {
  const started: Prisma.CampaignWhereInput = {
    OR: [{ startAt: null }, { startAt: { lte: now } }],
  };
  switch (status) {
    case 'CLOSED':
      return { closedAt: { not: null } };
    case 'UPCOMING':
      return { closedAt: null, startAt: { gt: now } };
    case 'ENDED':
      return { closedAt: null, endAt: { lt: now }, AND: [started] };
    case 'OPEN':
      return { closedAt: null, AND: [started, { OR: [{ endAt: null }, { endAt: { gte: now } }] }] };
  }
}

/** Đợt huy động gắn với quỹ (UC-29). */
@Injectable()
export class CampaignService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
    private readonly audit: AuditService,
    private readonly eventBus: FundDomainEventBus,
  ) {}

  async createCampaign(user: AuthUser, dto: CreateCampaignDto): Promise<CampaignViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const fund = await this.prisma.fund.findUnique({ where: { id: dto.fundId } });
    await this.access.assertCanOperate(user, viewer, fund, 'CREATE_CAMPAIGN');

    const startAt = startOfVietnamDay(dto.startDate);
    const endAt = endOfVietnamDay(dto.endDate);
    this.assertDateRange(startAt, endAt);
    this.assertEndNotPast(endAt);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.campaign.create({
        data: {
          fundId: dto.fundId,
          name: dto.name,
          purpose: dto.purpose || null,
          audience: dto.audience || null,
          targetAmount: dto.targetAmount,
          startAt,
          endAt,
        },
        include: { fund: true },
      });
      await this.logCampaign(tx, user, 'CREATE_CAMPAIGN', null, row);
      return row;
    });
    this.publish(CAMPAIGN_CREATED, user, created);
    return this.toView(user, created);
  }

  async updateCampaign(
    user: AuthUser,
    campaignId: string,
    dto: UpdateCampaignDto,
  ): Promise<CampaignViewDto> {
    await this.loadManaged(user, campaignId, 'UPDATE_CAMPAIGN');

    const updated = await this.prisma.$transaction(async (tx) => {
      const before = await tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { fund: true },
      });
      if (before.closedAt) {
        throw new ConflictException('Đợt huy động đã đóng, không thể chỉnh sửa');
      }
      const startAt = dto.startDate ? startOfVietnamDay(dto.startDate) : before.startAt;
      const endAt = dto.endDate ? endOfVietnamDay(dto.endDate) : before.endAt;
      this.assertDateRange(startAt, endAt);
      if (dto.endDate && endAt!.getTime() !== before.endAt?.getTime()) {
        this.assertEndNotPast(endAt!);
      }

      const result = await tx.campaign.updateMany({
        where: { id: campaignId, version: dto.expectedVersion, closedAt: null },
        data: {
          name: dto.name ?? undefined,
          purpose: dto.purpose === undefined ? undefined : dto.purpose || null,
          audience: dto.audience === undefined ? undefined : dto.audience || null,
          targetAmount: dto.targetAmount ?? undefined,
          startAt,
          endAt,
          version: { increment: 1 },
        },
      });
      if (result.count === 0) throw new ConflictException(STALE_CAMPAIGN);
      const row = await tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { fund: true },
      });
      await this.logCampaign(tx, user, 'UPDATE_CAMPAIGN', before, row);
      return row;
    });
    this.publish(CAMPAIGN_UPDATED, user, updated);
    return this.toView(user, updated);
  }

  async closeCampaign(
    user: AuthUser,
    campaignId: string,
    dto: CloseCampaignDto,
  ): Promise<CampaignViewDto> {
    await this.loadManaged(user, campaignId, 'CLOSE_CAMPAIGN');
    const reason = dto.reason?.trim() || null;

    const closed = await this.prisma.$transaction(async (tx) => {
      // Khóa dòng Campaign để tuần tự hóa với updateCampaign / closeCampaign đồng thời,
      // tránh đóng sớm không lý do khi đợt vừa được gia hạn và giữ AuditLog.before chính xác.
      await tx.$queryRaw`SELECT "id" FROM "Campaign" WHERE "id" = ${campaignId} FOR UPDATE`;
      const before = await tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { fund: true },
      });
      if (before.closedAt) {
        throw new ConflictException('Đợt huy động đã được đóng trước đó');
      }
      if (!reason && resolveCampaignStatus(before) !== 'ENDED') {
        throw new BadRequestException('Vui lòng nhập lý do khi đóng đợt trước ngày kết thúc');
      }

      const result = await tx.campaign.updateMany({
        where: { id: campaignId, closedAt: null, version: before.version },
        data: { closedAt: new Date(), version: { increment: 1 } },
      });
      if (result.count === 0) {
        throw new ConflictException('Đợt huy động đã được đóng trước đó');
      }
      const row = await tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { fund: true },
      });
      await this.logCampaign(tx, user, 'CLOSE_CAMPAIGN', before, row, reason);
      return row;
    });
    this.publish(CAMPAIGN_CLOSED, user, closed);
    return this.toView(user, closed);
  }

  async listCampaigns(
    user: AuthUser,
    query: ListCampaignsQueryDto,
  ): Promise<PaginatedResult<CampaignViewDto>> {
    const viewer = await this.access.resolveViewer(user);
    const limit = query.limit ?? 20;
    const visibleFundFilter = this.access.visibleWhere(viewer);

    let cursorFilter: Prisma.CampaignWhereInput | undefined;
    if (query.cursor) {
      const trimmedCursor = query.cursor.trim();
      const cursorRow = await this.prisma.campaign.findFirst({
        where: { id: trimmedCursor, fund: visibleFundFilter },
        select: { id: true, createdAt: true },
      });
      if (!cursorRow) {
        throw new BadRequestException(
          'Con trỏ phân trang không hợp lệ hoặc ngoài phạm vi được xem',
        );
      }
      cursorFilter = {
        OR: [
          { createdAt: { lt: cursorRow.createdAt } },
          { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
        ],
      };
    }

    const rows = await this.prisma.campaign.findMany({
      where: {
        AND: [
          {
            fundId: query.fundId,
            fund: visibleFundFilter,
            ...(query.status ? statusWhere(query.status, new Date()) : {}),
          },
          ...(cursorFilter ? [cursorFilter] : []),
        ],
      },
      include: { fund: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.toViews(user, page),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async getCampaign(user: AuthUser, campaignId: string): Promise<CampaignViewDto> {
    return this.toView(user, await this.loadVisible(user, campaignId));
  }

  private async loadVisible(user: AuthUser, campaignId: string): Promise<CampaignRow> {
    const viewer = await this.access.resolveViewer(user);
    const campaign = await this.findCampaign(campaignId);
    this.access.assertCanView(viewer, campaign?.fund, NOT_FOUND);
    return campaign!;
  }

  private async loadManaged(user: AuthUser, campaignId: string, action: string) {
    const viewer = await this.access.resolveViewer(user);
    const campaign = await this.findCampaign(campaignId);
    await this.access.assertCanOperate(user, viewer, campaign?.fund, action, NOT_FOUND);
    return campaign!;
  }

  private findCampaign(campaignId: string): Promise<CampaignRow | null> {
    return this.prisma.campaign.findUnique({
      where: { id: campaignId },
      include: { fund: true },
    });
  }

  private assertDateRange(startAt: Date | null, endAt: Date | null): void {
    if (startAt && endAt && endAt <= startAt) {
      throw new BadRequestException('Ngày kết thúc không được trước ngày bắt đầu');
    }
  }

  private assertEndNotPast(endAt: Date): void {
    if (endAt < new Date()) {
      throw new BadRequestException('Ngày kết thúc không được ở trong quá khứ');
    }
  }

  private auditView(campaign: CampaignRow) {
    return {
      id: campaign.id,
      clanId: campaign.fund.clanId,
      branchId: campaign.fund.branchId,
      fundId: campaign.fundId,
      name: campaign.name,
      purpose: campaign.purpose,
      audience: campaign.audience,
      targetAmount: campaign.targetAmount && toMoneyNumber(campaign.targetAmount),
      startAt: campaign.startAt,
      endAt: campaign.endAt,
      closedAt: campaign.closedAt,
      version: campaign.version,
    };
  }

  private logCampaign(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    action: string,
    before: CampaignRow | null,
    after: CampaignRow,
    reason?: string | null,
  ): Promise<void> {
    return this.audit.log({
      actorId: user.id,
      action,
      entityType: 'CAMPAIGN',
      entityId: after.id,
      before: before && this.auditView(before),
      after: this.auditView(after),
      reason,
      tx,
    });
  }

  private publish(
    eventType: CampaignDomainEvent['eventType'],
    user: AuthUser,
    campaign: CampaignRow,
  ): void {
    this.eventBus.publishEvent({
      eventType,
      eventId: randomUUID(),
      entityId: campaign.id,
      clanId: campaign.fund.clanId,
      branchId: campaign.fund.branchId,
      fundId: campaign.fundId,
      fundName: campaign.fund.name,
      name: campaign.name,
      purpose: campaign.purpose,
      targetAmount: campaign.targetAmount && toMoneyNumber(campaign.targetAmount),
      startDate: toDateKey(campaign.startAt),
      endDate: toDateKey(campaign.endAt),
      closedAt: campaign.closedAt?.toISOString() ?? null,
      actorId: user.id,
      occurredAt: new Date().toISOString(),
    });
  }

  private async toView(user: AuthUser, campaign: CampaignRow): Promise<CampaignViewDto> {
    return (await this.toViews(user, [campaign]))[0];
  }

  private async toViews(user: AuthUser, campaigns: CampaignRow[]): Promise<CampaignViewDto[]> {
    const progress = await getCampaignProgress(
      this.prisma,
      campaigns.map((campaign) => campaign.id),
    );
    const now = new Date();
    return campaigns.map((campaign) => ({
      id: campaign.id,
      fundId: campaign.fundId,
      fundName: campaign.fund.name,
      branchId: campaign.fund.branchId,
      name: campaign.name,
      purpose: campaign.purpose,
      audience: campaign.audience,
      currency: 'VND',
      targetAmount: campaign.targetAmount && toMoneyNumber(campaign.targetAmount),
      raisedAmount: toMoneyNumber(progress.get(campaign.id)?.raisedAmount ?? null),
      contributionCount: progress.get(campaign.id)?.contributionCount ?? 0,
      startDate: toDateKey(campaign.startAt),
      endDate: toDateKey(campaign.endAt),
      status: resolveCampaignStatus(campaign, now),
      closedAt: campaign.closedAt?.toISOString() ?? null,
      version: campaign.version,
      canManage: this.access.canManage(user, campaign.fund),
    }));
  }
}
