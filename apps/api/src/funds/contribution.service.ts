import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Campaign,
  MediaAsset,
  MediaKind,
  MediaStatus,
  MemberStatus,
  Prisma,
  RequestStatus,
  TransactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { findProxyReviewerIds } from '../auth/clan-head-proxy';
import { PaginatedResult } from '../common/pagination.dto';
import {
  getTodayVietnamDateKey,
  isPrismaUniqueError,
  parseStrictIsoDate,
} from '../genealogy/genealogy.helpers';
import { ANONYMOUS_PROFILE_NAME } from '../genealogy/profile-privacy.mapper';
import { lockMediaForAttach, pendingProfileRequestMediaWhere } from '../media/media-lock';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { PrismaService } from '../prisma/prisma.service';
import { ClanHeadContributionProxy } from './clan-head-contribution';
import {
  ContributionHonorDto,
  ContributionViewDto,
  CreateContributionDto,
  ListContributionsQueryDto,
  ListHonorsQueryDto,
} from './dto';
import { FundAccessService } from './fund-access.service';
import { lockFundInTx, toMoneyNumber } from './fund-ledger';
import {
  CONTRIBUTION_APPROVED,
  CONTRIBUTION_HONOR_CHANGED,
  ContributionDomainEvent,
  FundDomainEventBus,
} from './fund.events';

const WITH_DETAILS = {
  campaign: { include: { fund: true } },
  decision: true,
  transaction: { select: { id: true } },
  financialVouchers: {
    select: { mediaAssetId: true, fileName: true, fileType: true, fileSize: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.ContributionRequestInclude;

type ContributionRow = Prisma.ContributionRequestGetPayload<{ include: typeof WITH_DETAILS }>;

const NOT_FOUND = 'Không tìm thấy yêu cầu đóng góp';
const ALREADY_DECIDED = 'Yêu cầu đóng góp đã được xử lý trước đó';
const RECEIPT_USED = 'Biên lai này đã được dùng cho một yêu cầu khác';

function toVoucherFile(asset: MediaAsset) {
  return {
    mediaAssetId: asset.id,
    fileName: asset.fileName,
    fileType: asset.mimeType,
    fileSize: asset.sizeBytes,
    storageUrl: asset.storageKey,
  };
}

/** Gửi và đối chiếu đóng góp (UC-30, UC-31). Chỉ yêu cầu được xác nhận mới sinh giao dịch thu (BR-08). */
@Injectable()
export class ContributionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FundAccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly eventBus: FundDomainEventBus,
  ) {}

  async createContribution(
    user: AuthUser,
    dto: CreateContributionDto,
  ): Promise<ContributionViewDto> {
    const viewer = await this.access.resolveViewer(user);
    const target = await this.prisma.campaign.findUnique({
      where: { id: dto.campaignId },
      include: { fund: true },
    });
    this.access.assertCanView(viewer, target?.fund, 'Không tìm thấy đợt huy động');
    const fund = target!.fund;
    parseStrictIsoDate(dto.transferredDate, 'Ngày chuyển tiền');

    try {
      const id = await this.prisma.$transaction(async (tx) => {
        // Khóa đọc đợt để thao tác đóng đợt không chen giữa bước kiểm tra và bước ghi
        const [campaign] = await tx.$queryRaw<Campaign[]>`
          SELECT * FROM "Campaign" WHERE "id" = ${dto.campaignId} FOR SHARE`;
        this.assertAccepting(campaign, dto.transferredDate);

        const created = await tx.contributionRequest.create({
          data: {
            campaignId: dto.campaignId,
            requesterId: user.id,
            amount: dto.amount,
            transferredAt: new Date(`${dto.transferredDate}T00:00:00.000+07:00`),
            transferContent: dto.transferContent,
            honorConsent: dto.honorConsent ?? false,
          },
        });
        await this.attachReceipts(tx, user, fund.clanId, created.id, dto.receiptMediaIds);

        await this.audit.log({
          actorId: user.id,
          action: 'CREATE_CONTRIBUTION',
          entityType: 'CONTRIBUTION_REQUEST',
          entityId: created.id,
          after: {
            clanId: fund.clanId,
            branchId: fund.branchId,
            fundId: fund.id,
            campaignId: dto.campaignId,
            amount: dto.amount,
            status: created.status,
          },
          tx,
        });
        const recipientIds = await this.notifications.resolveApproverIds(tx, {
          clanId: fund.clanId,
          branchId: fund.branchId,
          excludeAccountId: user.id,
          requestType: NOTIFICATION_TYPES.CONTRIBUTION_CREATED,
          requestId: created.id,
          // Trưởng họ góp mà không có ai khác duyệt: báo các Trưởng chi xử lý thay (ADR-0008)
          fallback: viewer.isClanHead
            ? () => findProxyReviewerIds(tx, fund.clanId, user.id)
            : undefined,
        });
        await this.notify(tx, 'CONTRIBUTION_CREATED', created.id, recipientIds);
        return created.id;
      });
      return this.getContribution(user, id);
    } catch (error) {
      if (isPrismaUniqueError(error)) throw new ConflictException(RECEIPT_USED);
      throw error;
    }
  }

  async approveContribution(user: AuthUser, id: string): Promise<ContributionViewDto> {
    const request = await this.loadForReview(user, id, 'APPROVE_CONTRIBUTION');
    const { campaign } = request;

    const event = await this.prisma.$transaction(async (tx) => {
      await lockFundInTx(tx, campaign.fundId);
      await this.decideInTx(tx, user, request, true, null);
      // Đọc lại sau khi đã khóa dòng: người gửi có thể vừa rút đồng ý hiện tên
      const { honorConsent } = await tx.contributionRequest.findUniqueOrThrow({
        where: { id },
        select: { honorConsent: true },
      });
      const transaction = await tx.fundTransaction.create({
        data: {
          fundId: campaign.fundId,
          type: TransactionType.INCOME,
          amount: request.amount,
          occurredAt: request.transferredAt,
          description: `Đóng góp cho đợt "${campaign.name}"`,
          contributionRequestId: id,
          createdById: user.id,
        },
      });
      await this.logDecision(tx, user, request, RequestStatus.APPROVED, null, transaction.id);
      await this.notify(tx, 'CONTRIBUTION_APPROVED', id, [request.requesterId]);
      return this.toEvent(CONTRIBUTION_APPROVED, request, honorConsent, user.id);
    });

    this.eventBus.publishEvent(event);
    return this.getContribution(user, id);
  }

  async rejectContribution(
    user: AuthUser,
    id: string,
    reason: string,
  ): Promise<ContributionViewDto> {
    const request = await this.loadForReview(user, id, 'REJECT_CONTRIBUTION');
    await this.prisma.$transaction(async (tx) => {
      await this.decideInTx(tx, user, request, false, reason);
      await this.logDecision(tx, user, request, RequestStatus.REJECTED, reason);
      await this.notify(tx, 'CONTRIBUTION_REJECTED', id, [request.requesterId]);
    });
    return this.getContribution(user, id);
  }

  /** Người đóng góp đổi ý về việc hiện tên bất cứ lúc nào. */
  async updateHonorConsent(
    user: AuthUser,
    id: string,
    honorConsent: boolean,
  ): Promise<ContributionViewDto> {
    const request = await this.findRow(id);
    if (!request || request.requesterId !== user.id) throw new NotFoundException(NOT_FOUND);
    const event = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.contributionRequest.updateMany({
        where: { id, honorConsent: !honorConsent, status: { not: RequestStatus.REJECTED } },
        data: { honorConsent },
      });
      if (changed.count === 0) {
        const { status } = await tx.contributionRequest.findUniqueOrThrow({
          where: { id },
          select: { status: true },
        });
        if (status === RequestStatus.REJECTED) {
          throw new ConflictException('Yêu cầu đã bị từ chối, không đổi được lựa chọn hiện tên');
        }
        return null;
      }
      await this.audit.log({
        actorId: user.id,
        action: 'UPDATE_CONTRIBUTION_HONOR_CONSENT',
        entityType: 'CONTRIBUTION_REQUEST',
        entityId: id,
        before: { ...this.scopeOf(request), honorConsent: !honorConsent },
        after: { ...this.scopeOf(request), honorConsent },
        tx,
      });
      // Trạng thái đọc sau khi khóa dòng, vì yêu cầu có thể vừa được xác nhận
      const { status } = await tx.contributionRequest.findUniqueOrThrow({
        where: { id },
        select: { status: true },
      });
      return status === RequestStatus.APPROVED
        ? this.toEvent(CONTRIBUTION_HONOR_CHANGED, request, honorConsent, user.id)
        : null;
    });
    if (event) this.eventBus.publishEvent(event);
    return this.getContribution(user, id);
  }

  async listContributions(
    user: AuthUser,
    query: ListContributionsQueryDto,
  ): Promise<PaginatedResult<ContributionViewDto>> {
    const viewer = await this.access.resolveViewer(user);
    let scope: Prisma.ContributionRequestWhereInput = {
      requesterId: user.id,
      campaign: { fund: { clanId: viewer.clanId } },
    };
    if (query.scope === 'managed') {
      const managed = this.access.managedWhere(user, viewer);
      if (!managed) throw new ForbiddenException('Bạn không quản lý quỹ nào');
      const proxy = await ClanHeadContributionProxy.load(this.prisma, user, viewer.clanId);
      scope = { OR: [{ campaign: { fund: managed } }, proxy.viewWhere()] };
    }
    const limit = query.limit ?? 20;
    const rows = await this.prisma.contributionRequest.findMany({
      where: {
        AND: [
          scope,
          {
            status: query.status,
            campaignId: query.campaignId,
            campaign: { fundId: query.fundId },
          },
          await this.afterCursor(scope, query.cursor),
        ],
      },
      include: WITH_DETAILS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.toViews(user, viewer.clanId, page),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  /** Chỉ người gửi, người quản lý quỹ và Trưởng chi xử lý thay (ADR-0008) xem được chi tiết. */
  async getContribution(user: AuthUser, id: string): Promise<ContributionViewDto> {
    const row = await this.findRow(id);
    if (!row) throw new NotFoundException(NOT_FOUND);
    if (row.requesterId !== user.id && !this.access.canManage(user, row.campaign.fund)) {
      const proxy = await ClanHeadContributionProxy.load(
        this.prisma,
        user,
        row.campaign.fund.clanId,
      );
      if (!proxy.canView(row)) throw new NotFoundException(NOT_FOUND);
    }
    return (await this.toViews(user, row.campaign.fund.clanId, [row]))[0];
  }

  /**
   * Danh sách ghi nhận (FR-36): chỉ khoản đã xác nhận, chưa bị đảo và người đóng góp đồng ý.
   * Sắp theo thời gian, không kèm số tiền và không xếp hạng.
   */
  async listHonors(
    user: AuthUser,
    query: ListHonorsQueryDto,
  ): Promise<PaginatedResult<ContributionHonorDto>> {
    const viewer = await this.access.resolveViewer(user);
    const limit = query.limit ?? 20;
    const scope: Prisma.ContributionRequestWhereInput = {
      status: RequestStatus.APPROVED,
      honorConsent: true,
      campaign: { fund: this.access.visibleWhere(viewer) },
      transaction: { is: { reversedBy: { is: null } } },
    };
    const rows = await this.prisma.contributionRequest.findMany({
      where: {
        AND: [
          scope,
          { campaignId: query.campaignId },
          await this.afterCursor(scope, query.cursor),
        ],
      },
      include: { campaign: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    const names = await this.loadNames(
      viewer.clanId,
      page.map((row) => row.requesterId),
    );
    return {
      items: page.map((row) => ({
        contributionId: row.id,
        contributorName: names.get(row.requesterId) ?? ANONYMOUS_PROFILE_NAME,
        campaignId: row.campaignId,
        campaignName: row.campaign.name,
        transferredDate: getTodayVietnamDateKey(row.transferredAt),
      })),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  /** Điều kiện lấy các dòng sau con trỏ, theo `createdAt desc, id desc`. */
  private async afterCursor(
    scope: Prisma.ContributionRequestWhereInput,
    cursor: string | undefined,
  ): Promise<Prisma.ContributionRequestWhereInput> {
    if (!cursor) return {};
    const row = await this.prisma.contributionRequest.findFirst({
      where: { AND: [scope, { id: cursor.trim() }] },
      select: { id: true, createdAt: true },
    });
    if (!row) {
      throw new BadRequestException('Con trỏ phân trang không hợp lệ hoặc ngoài phạm vi được xem');
    }
    return {
      OR: [
        { createdAt: { lt: row.createdAt } },
        { createdAt: row.createdAt, id: { lt: row.id } },
      ],
    };
  }

  /**
   * Đợt đã hết hạn nhưng chưa đóng vẫn nhận yêu cầu cho khoản chuyển trong thời gian đợt,
   * vì thành viên có thể khai báo sau ngày chuyển.
   */
  private assertAccepting(campaign: Campaign, transferredDate: string): void {
    if (campaign.closedAt) {
      throw new ConflictException('Đợt huy động đã đóng, không nhận thêm đóng góp');
    }
    const today = getTodayVietnamDateKey();
    if (transferredDate > today) {
      throw new BadRequestException('Ngày chuyển tiền không được ở tương lai');
    }
    const start = campaign.startAt && getTodayVietnamDateKey(campaign.startAt);
    const end = campaign.endAt && getTodayVietnamDateKey(campaign.endAt);
    if ((start && transferredDate < start) || (end && transferredDate > end)) {
      throw new BadRequestException('Ngày chuyển tiền phải nằm trong thời gian của đợt huy động');
    }
  }

  private async attachReceipts(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
    contributionRequestId: string,
    mediaIds: string[],
  ): Promise<void> {
    // Khóa theo thứ tự cố định để hai yêu cầu dùng chung tệp không khóa chéo nhau
    for (const mediaId of [...mediaIds].sort()) {
      const locked = await lockMediaForAttach(tx, mediaId);
      if (
        !locked ||
        locked.status !== MediaStatus.READY ||
        locked.uploaderId !== user.id ||
        locked.clanId !== clanId
      ) {
        throw new BadRequestException('Biên lai không tồn tại hoặc chưa tải lên xong');
      }
      if (locked.kind === MediaKind.VIDEO) {
        throw new BadRequestException('Biên lai phải là ảnh hoặc tệp PDF');
      }
    }
    const assets = await tx.mediaAsset.findMany({
      where: { id: { in: mediaIds } },
      include: {
        accountAvatar: { select: { id: true } },
        profilePortrait: { select: { id: true } },
        _count: { select: { attachments: true } },
      },
    });
    for (const asset of assets) {
      const inUse =
        asset.accountAvatar ||
        asset.profilePortrait ||
        asset._count.attachments > 0 ||
        (await tx.profileUpdateRequest.count({ where: pendingProfileRequestMediaWhere(asset.id) }));
      if (inUse) {
        throw new ConflictException(
          'Tệp đang dùng làm ảnh đại diện, chân dung hoặc ảnh bài viết. Vui lòng tải biên lai lên riêng',
        );
      }
    }
    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    const now = Date.now();
    await tx.financialVoucher.createMany({
      data: mediaIds.map((mediaId, index) => ({
        ...toVoucherFile(assetById.get(mediaId)!),
        contributionRequestId,
        // Biên lai hiển thị theo `createdAt`: cách nhau 1 ms để giữ thứ tự người gửi chọn
        createdAt: new Date(now + index),
      })),
    });
  }

  private async loadForReview(
    user: AuthUser,
    id: string,
    action: string,
  ): Promise<ContributionRow> {
    const viewer = await this.access.resolveViewer(user);
    const request = await this.findRow(id);
    const proxy = await ClanHeadContributionProxy.load(this.prisma, user, viewer.clanId);
    if (!request || !proxy.covers(request)) {
      await this.access.assertCanOperate(user, viewer, request?.campaign.fund, action, NOT_FOUND);
    }
    if (request!.requesterId === user.id) {
      throw new ForbiddenException('Bạn không được tự xử lý yêu cầu đóng góp của chính mình');
    }
    if (request!.status !== RequestStatus.PENDING) throw new ConflictException(ALREADY_DECIDED);
    return request!;
  }

  /** Cập nhật có điều kiện `PENDING`: bấm lặp hoặc hai người cùng xử lý chỉ một lần thành công. */
  private async decideInTx(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    request: ContributionRow,
    approved: boolean,
    reason: string | null,
  ): Promise<void> {
    const { fund } = request.campaign;
    if (!this.access.canManage(user, fund)) {
      // Đang xử lý thay (ADR-0008): Trưởng họ có thể vừa đổi sau bước kiểm quyền ở ngoài transaction
      const proxy = await ClanHeadContributionProxy.loadForDecision(tx, user, fund.clanId);
      if (!proxy.covers(request)) {
        await this.access.assertCanManage(
          user,
          fund,
          approved ? 'APPROVE_CONTRIBUTION' : 'REJECT_CONTRIBUTION',
        );
      }
    }
    const claimed = await tx.contributionRequest.updateMany({
      where: { id: request.id, status: RequestStatus.PENDING },
      data: { status: approved ? RequestStatus.APPROVED : RequestStatus.REJECTED },
    });
    if (claimed.count === 0) throw new ConflictException(ALREADY_DECIDED);
    await tx.approvalDecision.create({
      data: { approverId: user.id, approved, reason, contributionRequestId: request.id },
    });
  }

  private logDecision(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    request: ContributionRow,
    status: RequestStatus,
    reason: string | null,
    transactionId?: string,
  ): Promise<void> {
    const base = { ...this.scopeOf(request), amount: toMoneyNumber(request.amount) };
    return this.audit.log({
      actorId: user.id,
      action:
        status === RequestStatus.APPROVED ? 'APPROVE_CONTRIBUTION' : 'REJECT_CONTRIBUTION',
      entityType: 'CONTRIBUTION_REQUEST',
      entityId: request.id,
      before: { ...base, status: request.status },
      after: {
        ...base,
        status,
        transactionId,
        // Trưởng chi xử lý thay yêu cầu của Trưởng họ (ADR-0008)
        ...(this.access.canManage(user, request.campaign.fund) ? {} : { br10Exception: true }),
      },
      reason,
      tx,
    });
  }

  private notify(
    tx: Prisma.TransactionClient,
    type: 'CONTRIBUTION_CREATED' | 'CONTRIBUTION_APPROVED' | 'CONTRIBUTION_REJECTED',
    id: string,
    recipientIds: string[],
  ) {
    return this.notifications.notifyInTx(tx, {
      type: NOTIFICATION_TYPES[type],
      recipientIds,
      content: buildNotificationContent(NOTIFICATION_TYPES[type], id),
      refType: NOTIFICATION_REF_TYPES.CONTRIBUTION_REQUEST,
      refId: id,
      email: type !== 'CONTRIBUTION_CREATED',
    });
  }

  private toEvent(
    eventType: ContributionDomainEvent['eventType'],
    request: ContributionRow,
    honorConsent: boolean,
    actorId: string,
  ): ContributionDomainEvent {
    return {
      eventType,
      eventId: randomUUID(),
      entityId: request.id,
      ...this.scopeOf(request),
      contributorAccountId: request.requesterId,
      honorConsent,
      actorId,
      occurredAt: new Date().toISOString(),
    };
  }

  private scopeOf(request: ContributionRow) {
    const { fund } = request.campaign;
    return {
      clanId: fund.clanId,
      branchId: fund.branchId,
      fundId: fund.id,
      campaignId: request.campaignId,
    };
  }

  private findRow(id: string): Promise<ContributionRow | null> {
    return this.prisma.contributionRequest.findUnique({ where: { id }, include: WITH_DETAILS });
  }

  /** Tên theo hồ sơ trong dòng họ; hồ sơ đã gỡ hiện "Khuyết danh" (BR-13). */
  private async loadNames(clanId: string, accountIds: string[]): Promise<Map<string, string>> {
    const where = { clanId, accountId: { in: Array.from(new Set(accountIds)) } };
    const profileFields = { fullName: true, status: true } as const;
    // Dữ liệu cũ chỉ liên kết qua `MemberProfile.accountId` (ADR-0002)
    const [links, ownProfiles] = await Promise.all([
      this.prisma.accountProfileLink.findMany({
        where,
        select: { accountId: true, profile: { select: profileFields } },
      }),
      this.prisma.memberProfile.findMany({ where, select: { accountId: true, ...profileFields } }),
    ]);
    const nameOf = (profile: { fullName: string; status: MemberStatus }) =>
      profile.status === MemberStatus.REMOVED ? ANONYMOUS_PROFILE_NAME : profile.fullName;
    return new Map([
      ...ownProfiles.map((own) => [own.accountId!, nameOf(own)] as const),
      ...links.map((link) => [link.accountId, nameOf(link.profile)] as const),
    ]);
  }

  private async toViews(
    user: AuthUser,
    clanId: string,
    rows: ContributionRow[],
  ): Promise<ContributionViewDto[]> {
    const names = await this.loadNames(
      clanId,
      rows.flatMap((row) => [row.requesterId, ...(row.decision ? [row.decision.approverId] : [])]),
    );
    const nameOf = (accountId: string) => names.get(accountId) ?? ANONYMOUS_PROFILE_NAME;
    const proxy = await ClanHeadContributionProxy.load(this.prisma, user, clanId);
    return rows.map((row) => ({
      id: row.id,
      campaignId: row.campaignId,
      campaignName: row.campaign.name,
      fundId: row.campaign.fundId,
      fundName: row.campaign.fund.name,
      contributorName: nameOf(row.requesterId),
      currency: 'VND',
      amount: toMoneyNumber(row.amount),
      transferredDate: getTodayVietnamDateKey(row.transferredAt),
      transferContent: row.transferContent,
      honorConsent: row.honorConsent,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      receipts: row.financialVouchers.map((voucher) => ({
        mediaId: voucher.mediaAssetId,
        fileName: voucher.fileName,
        mimeType: voucher.fileType,
        sizeBytes: voucher.fileSize,
      })),
      decision: row.decision && {
        approved: row.decision.approved,
        reason: row.decision.reason,
        decidedAt: row.decision.decidedAt.toISOString(),
        decidedByName: nameOf(row.decision.approverId),
      },
      transactionId: row.transaction?.id ?? null,
      canReview:
        row.status === RequestStatus.PENDING &&
        row.requesterId !== user.id &&
        (this.access.canManage(user, row.campaign.fund) || proxy.covers(row)),
    }));
  }
}
