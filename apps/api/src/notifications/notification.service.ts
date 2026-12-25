import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccountStatus, MemberStatus, NotificationChannel, Prisma, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PaginatedResult } from '../common/pagination.dto';
import { acquireTxAdvisoryLock } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';
import { ListNotificationsQueryDto, NotificationItemDto } from './dto';
import { MailTransport } from './mail.transport';
import {
  MASKED_MEMORIAL_NOTIFICATION_CONTENT,
  MASKED_POST_NOTIFICATION_CONTENT,
  NOTIFICATION_REF_TYPES,
  NotificationRefType,
  NotificationType,
} from './notification.types';
import { resolveAccessiblePostIdsForUser } from './post-visibility.helper';

export const NOTIFICATION_GROUP_LOCK_NAMESPACE = 'notification_group';

/**
 * Tạo khóa gộp thông báo IN_APP chuẩn: "{type}:{groupKey}:{accountId}:IN_APP".
 */
export function buildGroupedNotificationDedupeKey(
  type: NotificationType,
  groupKey: string,
  recipientId: string,
): string {
  return `${type}:${groupKey}:${recipientId}:${NotificationChannel.IN_APP}`;
}

/**
 * Lấy khóa `pg_advisory_xact_lock` theo thứ tự từ điển tăng dần cho một hoặc nhiều khóa gộp thông báo.
 * Gọi TRƯỚC khi đếm số người thao tác trong cùng transaction để tránh đếm thiếu và tránh deadlock.
 */
export async function acquireNotificationGroupLocksInTx(
  tx: Prisma.TransactionClient,
  dedupeKeys: readonly string[],
): Promise<void> {
  const sortedUniqueKeys = Array.from(new Set(dedupeKeys)).sort();
  for (const dedupeKey of sortedUniqueKeys) {
    await acquireTxAdvisoryLock(tx, NOTIFICATION_GROUP_LOCK_NAMESPACE, dedupeKey);
  }
}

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

export interface NotifyGroupedInTxParams {
  type: NotificationType;
  recipientId: string;
  groupKey: string;
  refId: string;
  content: string;
  refType?: NotificationRefType;
  /** Thời gian chờ (ms) trước khi đưa lại dòng đã đọc lên đầu; bỏ trống hoặc <= 0 để luôn đưa lên đầu. */
  reRaiseCooldownMs?: number;
  /** Tùy chọn ấn định mốc thời gian hiện tại (hữu ích cho kiểm thử). */
  now?: Date;
}

export interface NotifyGroupedInTxResult {
  action: 'created' | 'reraised' | 'updated_quietly' | 'skipped';
  id: string | null;
}

export interface ResolveApproverIdsParams {
  clanId: string;
  branchId: string | null;
  excludeAccountId?: string | null;
  requestType?: string;
  requestId?: string;
  /** Người nhận thay khi không có người duyệt thông thường; chỉ cảnh báo khi cả hai đều rỗng. */
  fallback?: () => Promise<string[]>;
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
   * Ghi hoặc cập nhật một dòng thông báo IN_APP gộp theo khóa "{type}:{groupKey}:{recipientId}:IN_APP"
   * trong cùng transaction nghiệp vụ (dùng cho bảng tin: bình luận, trả lời, cảm xúc, nhắc tên, chia sẻ).
   * - Chỉ gửi cho tài khoản đang ACTIVE; không tạo dòng EMAIL; không đẩy SSE trong transaction.
   * - Khóa bằng `acquireTxAdvisoryLock` theo `dedupeKey` (tái nhập an toàn nếu caller đã khóa trước khi đếm).
   * - Chưa có: tạo mới với `read = false`, `createdAt = now`.
   * - Đã có:
   *   - Nếu `reRaiseCooldownMs > 0` và dòng đã đọc (`read = true`) với `now - createdAt < reRaiseCooldownMs`:
   *     chỉ cập nhật `content`, giữ nguyên `read = true` và `createdAt` (không đẩy lại lên đầu).
   *   - Ngược lại (dòng chưa đọc, không có cooldown, hoặc đã qua cooldown): cập nhật `content`,
   *     đặt `read = false` và `createdAt = max(now, createdAt cũ + 1ms)` để đưa dòng lên đầu.
   */
  async notifyGroupedInTx(
    tx: Prisma.TransactionClient,
    params: NotifyGroupedInTxParams,
  ): Promise<NotifyGroupedInTxResult> {
    if (typeof params.recipientId !== 'string' || params.recipientId.trim().length === 0) {
      return { action: 'skipped', id: null };
    }

    const activeAccount = await tx.account.findFirst({
      where: {
        id: params.recipientId,
        status: AccountStatus.ACTIVE,
      },
      select: { id: true },
    });
    if (!activeAccount) {
      return { action: 'skipped', id: null };
    }

    const dedupeKey = buildGroupedNotificationDedupeKey(
      params.type,
      params.groupKey,
      params.recipientId,
    );
    await acquireTxAdvisoryLock(tx, NOTIFICATION_GROUP_LOCK_NAMESPACE, dedupeKey);

    const existing = await tx.notification.findUnique({
      where: { dedupeKey },
      select: {
        id: true,
        read: true,
        createdAt: true,
      },
    });

    const now = params.now ?? new Date();
    const refType = params.refType ?? NOTIFICATION_REF_TYPES.POST;

    if (!existing) {
      const created = await tx.notification.create({
        data: {
          accountId: params.recipientId,
          channel: NotificationChannel.IN_APP,
          type: params.type,
          content: params.content,
          refType,
          refId: params.refId,
          read: false,
          dedupeKey,
          createdAt: now,
        },
        select: { id: true },
      });
      return { action: 'created', id: created.id };
    }

    const cooldownMs =
      typeof params.reRaiseCooldownMs === 'number' &&
      Number.isFinite(params.reRaiseCooldownMs) &&
      params.reRaiseCooldownMs > 0
        ? params.reRaiseCooldownMs
        : 0;

    if (cooldownMs > 0 && existing.read) {
      const elapsedMs = now.getTime() - existing.createdAt.getTime();
      if (elapsedMs < cooldownMs) {
        await tx.notification.update({
          where: { id: existing.id },
          data: {
            content: params.content,
            refType,
            refId: params.refId,
          },
        });
        return { action: 'updated_quietly', id: existing.id };
      }
    }

    const nextCreatedAt = new Date(Math.max(now.getTime(), existing.createdAt.getTime() + 1));
    await tx.notification.update({
      where: { id: existing.id },
      data: {
        content: params.content,
        refType,
        refId: params.refId,
        read: false,
        createdAt: nextCreatedAt,
      },
    });
    return { action: 'reraised', id: existing.id };
  }

  /**
   * Tìm danh sách tài khoản người duyệt đúng phạm vi (BR-02):
   * - Chỉ tính các tài khoản đang ACTIVE.
   * - Nếu có branchId: tìm Trưởng chi còn hiệu lực (validTo null hoặc > now) có tài khoản ACTIVE của đúng clanId + branchId.
   * - Nếu không có Trưởng chi hợp lệ (chi trống, branchId = null, Trưởng chi hết hạn hoặc tài khoản bị LOCKED):
   *   chuyển sang tìm Trưởng họ còn hiệu lực có tài khoản ACTIVE của clanId.
   * - Loại trừ excludeAccountId (BR-12).
   * - Nếu vẫn rỗng: dùng fallback của nơi gọi (nếu có).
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

    const recipientIds =
      filteredClanHeads.length > 0 ? filteredClanHeads : ((await params.fallback?.()) ?? []);

    if (recipientIds.length === 0) {
      this.logger.warn(
        `Không tìm thấy người duyệt còn hiệu lực cho thông báo (type=${params.requestType ?? 'UNKNOWN'}, refId=${params.requestId ?? 'UNKNOWN'})`,
      );
    }

    return recipientIds;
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
    const maskedItems = await this.maskNotificationItems(user, items);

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
      const [masked] = await this.maskNotificationItems(user, [existing]);
      return masked;
    }

    const updated = await this.prisma.notification.update({
      where: { id: existing.id },
      data: { read: true },
      select: NOTIFICATION_PUBLIC_SELECT,
    });
    const [masked] = await this.maskNotificationItems(user, [updated]);
    return masked;
  }

  private async maskNotificationItems(
    user: AuthUser,
    items: NotificationItemDto[],
  ): Promise<NotificationItemDto[]> {
    const afterMemorial = await this.maskRemovedMemorialContents(items);
    return this.maskInaccessiblePostContents(user, afterMemorial);
  }

  /**
   * Kiểm phạm vi khi đọc cho thông báo refType = POST:
   * bài không còn PUBLISHED hoặc người đọc không còn quyền xem -> thay nội dung bằng
   * "Nội dung này không còn hiển thị." và trả refId = null, không sửa DB.
   * Thực hiện trong đúng 1 truy vấn SQL cho cả trang (0 truy vấn nếu không có dòng POST).
   */
  private async maskInaccessiblePostContents(
    user: AuthUser,
    items: NotificationItemDto[],
  ): Promise<NotificationItemDto[]> {
    const postItems = items.filter((item) => item.refType === NOTIFICATION_REF_TYPES.POST);
    if (postItems.length === 0) {
      return items;
    }

    const postIds = Array.from(
      new Set(
        postItems
          .map((item) => item.refId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const accessiblePostIds = await resolveAccessiblePostIdsForUser(this.prisma, user.id, postIds);

    return items.map((item) => {
      if (item.refType !== NOTIFICATION_REF_TYPES.POST) {
        return item;
      }
      if (item.refId && accessiblePostIds.has(item.refId)) {
        return item;
      }
      return {
        ...item,
        content: MASKED_POST_NOTIFICATION_CONTENT,
        refId: null,
      };
    });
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
