import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccountStatus, MemberStatus, NotificationChannel, Prisma, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { ListNotificationsQueryDto, NotificationItemDto } from './dto';
import { MailTransport } from './mail.transport';
import {
  MASKED_MEMORIAL_NOTIFICATION_CONTENT,
  NOTIFICATION_REF_TYPES,
  NotificationRefType,
  NotificationType,
} from './notification.types';

const NOTIFICATION_PUBLIC_SELECT = {
  id: true,
  type: true,
  content: true,
  refType: true,
  refId: true,
  read: true,
  createdAt: true,
} as const;

export interface NotifyInTxParams {
  type: NotificationType;
  recipientIds: string[];
  content: string;
  refType?: NotificationRefType | null;
  refId?: string | null;
  dedupeScope?: string;
  email?: boolean;
  /** Tùy chọn ấn định mốc createdAt cho mọi dòng IN_APP và EMAIL được tạo (vd: bảo đảm thứ tự khi đối chiếu). */
  createdAt?: Date;
}

export interface ResolveApproverIdsParams {
  clanId: string;
  branchId: string | null;
  excludeAccountId?: string | null;
  requestType?: string;
  requestId?: string;
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailTransport: MailTransport,
  ) {}

  /**
   * Ghi thông báo trong cùng transaction nghiệp vụ (NFR-07 / FR-48):
   * - Bỏ trùng recipientIds, chỉ giữ tài khoản ACTIVE.
   * - Tạo dòng IN_APP cho từng người; thêm dòng EMAIL khi email=true, SMTP được cấu hình và tài khoản có email.
   * - Chống trùng bằng dedupeKey = "{type}:{dedupeScope}:{accountId}:{channel}" với createMany(skipDuplicates: true)
   *   để trùng khóa không làm hỏng transaction.
   */
  async notifyInTx(
    tx: Prisma.TransactionClient,
    params: NotifyInTxParams,
  ): Promise<{ created: number }> {
    const uniqueRecipientIds = Array.from(
      new Set(params.recipientIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueRecipientIds.length === 0) {
      return { created: 0 };
    }

    const activeAccounts = await tx.account.findMany({
      where: {
        id: { in: uniqueRecipientIds },
        status: AccountStatus.ACTIVE,
      },
      select: {
        id: true,
        email: true,
      },
    });

    if (activeAccounts.length === 0) {
      return { created: 0 };
    }

    const scope = params.dedupeScope ?? params.refId ?? 'global';
    const shouldQueueEmail = Boolean(params.email) && this.mailTransport.isConfigured();
    const createdAtField = params.createdAt !== undefined ? { createdAt: params.createdAt } : {};

    const rows: Prisma.NotificationCreateManyInput[] = [];
    for (const account of activeAccounts) {
      rows.push({
        accountId: account.id,
        channel: NotificationChannel.IN_APP,
        type: params.type,
        content: params.content,
        refType: params.refType ?? null,
        refId: params.refId ?? null,
        dedupeKey: `${params.type}:${scope}:${account.id}:${NotificationChannel.IN_APP}`,
        ...createdAtField,
      });

      if (shouldQueueEmail && account.email && account.email.trim().length > 0) {
        rows.push({
          accountId: account.id,
          channel: NotificationChannel.EMAIL,
          type: params.type,
          content: params.content,
          refType: params.refType ?? null,
          refId: params.refId ?? null,
          dedupeKey: `${params.type}:${scope}:${account.id}:${NotificationChannel.EMAIL}`,
          ...createdAtField,
        });
      }
    }

    const result = await tx.notification.createMany({
      data: rows,
      skipDuplicates: true,
    });

    return { created: result.count };
  }

  /**
   * Tìm danh sách tài khoản người duyệt đúng phạm vi (BR-02):
   * - Chỉ tính các tài khoản đang ACTIVE.
   * - Nếu có branchId: tìm Trưởng chi còn hiệu lực (validTo null hoặc > now) có tài khoản ACTIVE của đúng clanId + branchId.
   * - Nếu không có Trưởng chi hợp lệ (chi trống, branchId = null, Trưởng chi hết hạn hoặc tài khoản bị LOCKED):
   *   chuyển sang tìm Trưởng họ còn hiệu lực có tài khoản ACTIVE của clanId.
   * - Loại trừ excludeAccountId (BR-12).
   * - Nếu kết quả rỗng: ghi logger.warn kèm loại và id yêu cầu, không ném lỗi.
   */
  async resolveApproverIds(
    tx: Prisma.TransactionClient,
    params: ResolveApproverIdsParams,
  ): Promise<string[]> {
    const now = new Date();
    const excludeId = params.excludeAccountId ?? null;

    if (params.branchId) {
      const activeBranchHeads = await tx.roleAssignment.findMany({
        where: {
          clanId: params.clanId,
          branchId: params.branchId,
          type: RoleType.BRANCH_HEAD,
          account: { status: AccountStatus.ACTIVE },
          OR: [{ validTo: null }, { validTo: { gt: now } }],
        },
        select: { accountId: true },
      });

      const filteredBranchHeads = Array.from(
        new Set(
          activeBranchHeads
            .map((role) => role.accountId)
            .filter((accountId) => accountId !== excludeId),
        ),
      );

      if (filteredBranchHeads.length > 0) {
        return filteredBranchHeads;
      }
    }

    const activeClanHeads = await tx.roleAssignment.findMany({
      where: {
        clanId: params.clanId,
        type: RoleType.CLAN_HEAD,
        account: { status: AccountStatus.ACTIVE },
        OR: [{ validTo: null }, { validTo: { gt: now } }],
      },
      select: { accountId: true },
    });

    const filteredClanHeads = Array.from(
      new Set(
        activeClanHeads
          .map((role) => role.accountId)
          .filter((accountId) => accountId !== excludeId),
      ),
    );

    if (filteredClanHeads.length === 0) {
      this.logger.warn(
        `Không tìm thấy người duyệt còn hiệu lực cho thông báo (type=${params.requestType ?? 'UNKNOWN'}, refId=${params.requestId ?? 'UNKNOWN'})`,
      );
    }

    return filteredClanHeads;
  }

  /**
   * UC-27 (FR-48): Lấy danh sách thông báo IN_APP của người dùng hiện tại,
   * sắp xếp createdAt desc, id desc, phân trang cursor-based.
   */
  async listNotifications(
    user: AuthUser,
    query: ListNotificationsQueryDto,
  ): Promise<PaginatedResult<NotificationItemDto>> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const unreadOnly = query.unread === true;

    let cursorRow: { id: string; createdAt: Date } | null = null;
    if (query.cursor) {
      const trimmedCursor = query.cursor.trim();
      cursorRow = await this.prisma.notification.findFirst({
        where: {
          id: trimmedCursor,
          accountId: user.id,
          channel: NotificationChannel.IN_APP,
        },
        select: { id: true, createdAt: true },
      });
      if (!cursorRow) {
        throw new BadRequestException('Con trỏ phân trang không hợp lệ hoặc không thuộc tài khoản của bạn');
      }
    }

    const where: Prisma.NotificationWhereInput = {
      accountId: user.id,
      channel: NotificationChannel.IN_APP,
      ...(unreadOnly ? { read: false } : {}),
      ...(cursorRow
        ? {
            OR: [
              { createdAt: { lt: cursorRow.createdAt } },
              {
                createdAt: cursorRow.createdAt,
                id: { lt: cursorRow.id },
              },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.notification.findMany({
      where,
      select: NOTIFICATION_PUBLIC_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;
    const maskedItems = await this.maskRemovedMemorialContents(items);

    return { items: maskedItems, nextCursor };
  }

  /**
   * UC-27: Đếm số thông báo IN_APP chưa đọc của người dùng hiện tại.
   */
  async getUnreadCount(user: AuthUser): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: {
        accountId: user.id,
        channel: NotificationChannel.IN_APP,
        read: false,
      },
    });
    return { count };
  }

  /**
   * UC-27: Đánh dấu một thông báo IN_APP là đã đọc (idempotent).
   * Trả 404 nếu thông báo không tồn tại, không thuộc tài khoản hiện tại hoặc là dòng EMAIL.
   */
  async markAsRead(user: AuthUser, notificationId: string): Promise<NotificationItemDto> {
    const existing = await this.prisma.notification.findFirst({
      where: {
        id: notificationId,
        accountId: user.id,
        channel: NotificationChannel.IN_APP,
      },
      select: NOTIFICATION_PUBLIC_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Không tìm thấy thông báo');
    }

    if (existing.read) {
      const [masked] = await this.maskRemovedMemorialContents([existing]);
      return masked;
    }

    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { read: true },
      select: NOTIFICATION_PUBLIC_SELECT,
    });
    const [masked] = await this.maskRemovedMemorialContents([updated]);
    return masked;
  }

  /**
   * BR-13: Che tên khi đọc thông báo lịch giỗ có hồ sơ nguồn đã REMOVED.
   * Không sửa dữ liệu trong DB và không phát sinh truy vấn thêm nếu không có dòng EVENT.
   */
  private async maskRemovedMemorialContents(
    items: NotificationItemDto[],
  ): Promise<NotificationItemDto[]> {
    const eventIds = Array.from(
      new Set(
        items
          .filter(
            (item): item is NotificationItemDto & { refId: string } =>
              item.refType === NOTIFICATION_REF_TYPES.EVENT &&
              typeof item.refId === 'string' &&
              item.refId.length > 0,
          )
          .map((item) => item.refId),
      ),
    );
    if (eventIds.length === 0) {
      return items;
    }

    const events = await this.prisma.event.findMany({
      where: {
        id: { in: eventIds },
        sourceProfileId: { not: null },
      },
      select: { id: true, sourceProfileId: true },
    });
    if (events.length === 0) {
      return items;
    }

    const sourceProfileIds = Array.from(
      new Set(
        events
          .map((event) => event.sourceProfileId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const removedProfiles = await this.prisma.memberProfile.findMany({
      where: {
        id: { in: sourceProfileIds },
        status: MemberStatus.REMOVED,
      },
      select: { id: true },
    });
    if (removedProfiles.length === 0) {
      return items;
    }

    const removedProfileIdSet = new Set(removedProfiles.map((profile) => profile.id));
    const maskedEventIdSet = new Set(
      events
        .filter((event) => event.sourceProfileId && removedProfileIdSet.has(event.sourceProfileId))
        .map((event) => event.id),
    );
    if (maskedEventIdSet.size === 0) {
      return items;
    }

    return items.map((item) =>
      item.refType === NOTIFICATION_REF_TYPES.EVENT &&
      item.refId &&
      maskedEventIdSet.has(item.refId)
        ? { ...item, content: MASKED_MEMORIAL_NOTIFICATION_CONTENT }
        : item,
    );
  }

  /**
   * UC-27: Đánh dấu tất cả thông báo IN_APP chưa đọc của người dùng là đã đọc.
   */
  async markAllAsRead(user: AuthUser): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: {
        accountId: user.id,
        channel: NotificationChannel.IN_APP,
        read: false,
      },
      data: { read: true },
    });

    return { updated: result.count };
  }
}
