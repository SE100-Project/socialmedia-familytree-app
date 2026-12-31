import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AccountStatus, MemberStatus, Prisma, RequestStatus, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { AuditService } from '../audit/audit.service';
import { ANONYMOUS_MEMBER_NAME, loadMemberNamesByClan } from '../common/member-names';
import { ConversationSyncService } from '../messaging/conversation-sync.service';
import { NotificationService } from '../notifications/notification.service';
import {
  buildNotificationContent,
  NOTIFICATION_REF_TYPES,
  NOTIFICATION_TYPES,
} from '../notifications/notification.types';
import { CreateInvitationDto, ListInvitationsQueryDto, ListMyInvitationsQueryDto } from './dto';

const PROFILE_SUMMARY_SELECT = {
  id: true,
  clanId: true,
  branchId: true,
  fullName: true,
  gender: true,
  generation: true,
  status: true,
  accountId: true,
  clan: { select: { id: true, name: true, clanCode: true } },
  branch: { select: { id: true, name: true } },
} as const;

type ProfileSummary = Prisma.MemberProfileGetPayload<{ select: typeof PROFILE_SUMMARY_SELECT }>;

/**
 * Thông tin định danh tối thiểu của tài khoản trong lời mời — không trả phone/email để tránh
 * dò thu thập PII trước khi người được mời đồng ý gia nhập và tuân thủ PrivacySetting.
 */
const ACCOUNT_SUMMARY_SELECT = {
  id: true,
  accountCode: true,
  status: true,
} as const;

function isPrismaConcurrencyOrUniqueError(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002' || err.code === 'P2034') {
      return true;
    }
    const dbCode = (err.meta as { code?: unknown } | undefined)?.code;
    if (dbCode === '40P01' || dbCode === '23505') {
      return true;
    }
  }
  if (err instanceof Error && /deadlock detected|40P01|23505/i.test(err.message)) {
    return true;
  }
  return false;
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    @Optional() private readonly conversationSync?: ConversationSyncService,
  ) {}

  /**
   * UC-06 (FR-07, FR-08, BR-05, NFR-01, NFR-07):
   * Trưởng họ hoặc Trưởng chi chủ động mời tài khoản vào một hồ sơ chưa có chủ trong phạm vi quản lý.
   * Toàn bộ kiểm tra + tạo lời mời + ghi AuditLog chạy trong một transaction với khóa hàng
   * theo thứ tự cố định (Account -> MemberProfile) và partial unique index ở DB để chống TOCTOU/race condition.
   */
  async createInvitation(sender: AuthUser, dto: CreateInvitationDto) {
    if (this.policy.isTechSupport(sender)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền gửi lời mời gia nhập');
    }

    const targetAccountCode = dto.targetAccountCode.trim().toUpperCase();
    const targetProfileId = dto.targetProfileId.trim();
    const proposedRole = dto.proposedRole?.trim() || null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 1. Kiểm tra sơ bộ hồ sơ đích & quyền quản lý trước khi tra cứu tài khoản mục tiêu (tránh dò accountCode ngoài phạm vi)
        const initialProfile = await tx.memberProfile.findUnique({
          where: { id: targetProfileId },
          select: { id: true, clanId: true, branchId: true },
        });
        if (!initialProfile) {
          throw new NotFoundException('Hồ sơ thành viên đích không tồn tại');
        }
        this.policy.assertCanManageMember(sender, initialProfile.clanId, initialProfile.branchId);

        // 2. Tra cứu ID tài khoản mục tiêu theo accountCode
        const targetAccountRef = await tx.account.findUnique({
          where: { accountCode: targetAccountCode },
          select: { id: true },
        });
        if (!targetAccountRef) {
          throw new NotFoundException(`Không tìm thấy tài khoản với mã "${targetAccountCode}"`);
        }

        // 3. Khóa hàng theo thứ tự cố định Account -> MemberProfile (đồng nhất với acceptInvitation & approveJoinRequest)
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Account" WHERE "id" = ${targetAccountRef.id} FOR UPDATE`,
        );
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "MemberProfile" WHERE "id" = ${targetProfileId} FOR UPDATE`,
        );

        // 4. Đọc lại trạng thái mới nhất sau khi đã khóa để loại bỏ TOCTOU
        const [profile, targetAccount] = await Promise.all([
          tx.memberProfile.findUnique({
            where: { id: targetProfileId },
            include: {
              clan: { select: { id: true, name: true, clanCode: true } },
              branch: { select: { id: true, name: true } },
              accountProfileLink: { select: { id: true, accountId: true } },
            },
          }),
          tx.account.findUnique({
            where: { id: targetAccountRef.id },
            include: {
              profile: { select: { id: true, clanId: true } },
              accountProfileLinks: { select: { id: true, clanId: true, profileId: true } },
              roles: {
                where: {
                  type: RoleType.TECH_SUPPORT,
                  OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
                },
                select: { id: true },
              },
            },
          }),
        ]);

        if (!profile) {
          throw new NotFoundException('Hồ sơ thành viên đích không tồn tại');
        }
        this.policy.assertCanManageMember(sender, profile.clanId, profile.branchId);

        if (profile.status !== MemberStatus.ALIVE) {
          throw new BadRequestException(
            'Chỉ có thể mời liên kết vào hồ sơ thành viên đang còn sống (ALIVE)',
          );
        }
        if (profile.accountId || profile.accountProfileLink) {
          throw new ConflictException(
            'Hồ sơ thành viên này đã được liên kết với một tài khoản khác (BR-05)',
          );
        }

        if (!targetAccount) {
          throw new NotFoundException(`Không tìm thấy tài khoản với mã "${targetAccountCode}"`);
        }
        if (targetAccount.id === sender.id) {
          throw new BadRequestException('Không thể tự gửi lời mời cho chính tài khoản của bạn');
        }
        if (targetAccount.status !== AccountStatus.ACTIVE) {
          throw new BadRequestException('Tài khoản được mời hiện đang bị khóa hoặc không hoạt động');
        }
        if (targetAccount.roles.length > 0) {
          throw new BadRequestException(
            'Không thể mời tài khoản Kỹ thuật viên liên kết vào hồ sơ phả hệ',
          );
        }
        if (targetAccount.profile || targetAccount.accountProfileLinks.length > 0) {
          throw new ConflictException(
            'Tài khoản này đã được liên kết với một hồ sơ thành viên trong dòng họ (BR-05)',
          );
        }

        // 5. Chặn lời mời PENDING trùng cho cùng hồ sơ đích (được bảo vệ kép bởi partial unique index)
        const existingPending = await tx.invitation.findFirst({
          where: {
            status: RequestStatus.PENDING,
            targetProfileId: profile.id,
          },
          select: { id: true },
        });
        if (existingPending) {
          throw new ConflictException(
            'Hồ sơ này đang có lời mời gia nhập chờ xác nhận. Vui lòng hủy lời mời cũ trước khi gửi mới.',
          );
        }

        // 6. Tạo lời mời và ghi AuditLog trong cùng transaction (NFR-07)
        const created = await tx.invitation.create({
          data: {
            senderId: sender.id,
            targetId: targetAccount.id,
            targetProfileId: profile.id,
            proposedRole,
            status: RequestStatus.PENDING,
          },
          include: {
            sender: { select: ACCOUNT_SUMMARY_SELECT },
            target: { select: ACCOUNT_SUMMARY_SELECT },
          },
        });

        await this.audit.log({
          actorId: sender.id,
          action: 'CREATE_INVITATION',
          entityType: 'INVITATION',
          entityId: created.id,
          after: {
            senderId: sender.id,
            targetId: targetAccount.id,
            targetAccountCode: targetAccount.accountCode,
            targetProfileId: profile.id,
            clanId: profile.clanId,
            branchId: profile.branchId,
            proposedRole,
            status: RequestStatus.PENDING,
          },
          tx,
        });

        await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.INVITATION_RECEIVED,
          recipientIds: [targetAccount.id],
          content: buildNotificationContent(NOTIFICATION_TYPES.INVITATION_RECEIVED),
          refType: NOTIFICATION_REF_TYPES.INVITATION,
          refId: created.id,
          dedupeScope: created.id,
          email: true,
        });

        return {
          message: 'Đã gửi lời mời gia nhập và liên kết hồ sơ thành công',
          data: {
            ...created,
            targetProfile: {
              id: profile.id,
              clanId: profile.clanId,
              branchId: profile.branchId,
              fullName: profile.fullName,
              gender: profile.gender,
              generation: profile.generation,
              status: profile.status,
              clan: profile.clan,
              branch: profile.branch,
            },
          },
        };
      });
    } catch (err) {
      if (isPrismaConcurrencyOrUniqueError(err)) {
        throw new ConflictException(
          'Hồ sơ này đang có lời mời gia nhập chờ xác nhận. Vui lòng hủy lời mời cũ trước khi gửi mới.',
        );
      }
      throw err;
    }
  }

  /**
   * UC-06: Người được mời xem danh sách lời mời gửi tới mình (hỗ trợ lọc status & phân trang cursor).
   */
  async listMyInvitations(user: AuthUser, query: ListMyInvitationsQueryDto = {}) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException(
        'Tài khoản Kỹ thuật viên không có quyền xem lời mời gia nhập dòng họ (NFR-01)',
      );
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const where: Prisma.InvitationWhereInput = {
      targetId: user.id,
      ...(query.status ? { status: query.status } : {}),
    };

    if (query.cursor) {
      const cursorExists = await this.prisma.invitation.findUnique({
        where: { id: query.cursor },
        select: { id: true },
      });
      if (!cursorExists) {
        return { items: [], nextCursor: null };
      }
    }

    const rows = await this.prisma.invitation.findMany({
      where,
      include: {
        sender: { select: ACCOUNT_SUMMARY_SELECT },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const items = await this.attachInvitationDetails(pageRows);

    return { items, nextCursor };
  }

  /**
   * UC-06: Trưởng họ / Trưởng chi xem danh sách lời mời trong phạm vi quản lý (phân trang cursor).
   * Đẩy điều kiện lọc phạm vi sang SQL JOIN "MemberProfile" để tránh tải toàn bộ MemberProfile.id vào RAM.
   */
  async listInvitations(user: AuthUser, query: ListInvitationsQueryDto) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền xem danh sách lời mời gia nhập');
    }

    const managedClanIds = Array.from(
      new Set(user.roles.filter((r) => r.type === RoleType.CLAN_HEAD).map((r) => r.clanId)),
    );
    const managedBranchIds = Array.from(
      new Set(
        user.roles
          .filter((r) => r.type === RoleType.BRANCH_HEAD && r.branchId)
          .map((r) => r.branchId as string),
      ),
    );

    const isHead = managedClanIds.length > 0;
    const isBranch = managedBranchIds.length > 0;

    if (!isHead && !isBranch) {
      throw new ForbiddenException('Bạn không có quyền xem danh sách lời mời gia nhập');
    }

    const requestedBranchId = query.branchId?.trim();
    if (requestedBranchId) {
      let authorized = managedBranchIds.includes(requestedBranchId);
      if (!authorized && isHead) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: requestedBranchId },
          select: { id: true, clanId: true },
        });
        if (branch && managedClanIds.includes(branch.clanId)) {
          authorized = true;
        }
      }
      if (!authorized) {
        throw new ForbiddenException(
          'Bạn không có quyền xem danh sách lời mời của chi nhánh ngoài phạm vi quản lý (NFR-01)',
        );
      }
    }

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const whereClauses: Prisma.Sql[] = [];

    if (requestedBranchId) {
      whereClauses.push(Prisma.sql`mp."branchId" = ${requestedBranchId}`);
    } else {
      const scopeParts: Prisma.Sql[] = [];
      if (isHead) {
        scopeParts.push(Prisma.sql`mp."clanId" = ANY(${managedClanIds}::text[])`);
      }
      if (isBranch) {
        scopeParts.push(Prisma.sql`mp."branchId" = ANY(${managedBranchIds}::text[])`);
      }
      whereClauses.push(Prisma.sql`(${Prisma.join(scopeParts, ' OR ')})`);
    }

    if (query.status) {
      whereClauses.push(Prisma.sql`i."status" = ${query.status}::"RequestStatus"`);
    }

    if (query.cursor) {
      const cursorId = query.cursor.trim();
      const cursorRow = await this.prisma.invitation.findUnique({
        where: { id: cursorId },
        select: { id: true },
      });
      if (!cursorRow) {
        return { items: [], nextCursor: null };
      }
      // So sánh trực tiếp TIMESTAMP(3) trong PostgreSQL để không bị lệch múi giờ phiên làm việc (UTC vs local TZ)
      whereClauses.push(
        Prisma.sql`(
          i."createdAt" < (SELECT c."createdAt" FROM "Invitation" c WHERE c."id" = ${cursorId})
          OR (
            i."createdAt" = (SELECT c."createdAt" FROM "Invitation" c WHERE c."id" = ${cursorId})
            AND i."id" < ${cursorId}
          )
        )`,
      );
    }

    const matchedIds = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT i."id"
      FROM "Invitation" i
      INNER JOIN "MemberProfile" mp ON mp."id" = i."targetProfileId"
      WHERE ${Prisma.join(whereClauses, ' AND ')}
      ORDER BY i."createdAt" DESC, i."id" DESC
      LIMIT ${limit + 1}
    `);

    if (matchedIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    const hasMore = matchedIds.length > limit;
    const pageIds = (hasMore ? matchedIds.slice(0, limit) : matchedIds).map((row) => row.id);
    const nextCursor = hasMore ? pageIds[pageIds.length - 1] : null;

    const rows = await this.prisma.invitation.findMany({
      where: { id: { in: pageIds } },
      include: {
        sender: { select: ACCOUNT_SUMMARY_SELECT },
        target: { select: ACCOUNT_SUMMARY_SELECT },
      },
    });
    const rowMap = new Map(rows.map((r) => [r.id, r]));
    const orderedRows = pageIds
      .map((id) => rowMap.get(id))
      .filter((r): r is (typeof rows)[number] => Boolean(r));

    const items = await this.attachInvitationDetails(orderedRows);

    return { items, nextCursor };
  }

  /**
   * UC-06 (FR-07, FR-08, BR-05, NFR-01, NFR-07):
   * Người được mời xác nhận lời mời -> liên kết tài khoản với hồ sơ đích trong một giao dịch nguyên vẹn.
   * Khóa hàng Account -> MemberProfile ở đầu transaction để tuần tự hóa thao tác accept/approve đồng thời,
   * tránh deadlock khi user xác nhận đồng thời 2 lời mời hoặc đua với approveJoinRequest (UC-05).
   */
  async acceptInvitation(user: AuthUser, invitationId: string) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException(
        'Tài khoản Kỹ thuật viên không được phép xác nhận lời mời và liên kết hồ sơ phả hệ (NFR-01)',
      );
    }

    const existing = await this.prisma.invitation.findUnique({
      where: { id: invitationId },
    });
    if (!existing) {
      throw new NotFoundException('Lời mời gia nhập không tồn tại');
    }
    if (existing.targetId !== user.id) {
      throw new ForbiddenException('Bạn không có quyền xác nhận lời mời của tài khoản khác');
    }
    if (existing.status !== RequestStatus.PENDING) {
      throw new ConflictException('Lời mời này không còn ở trạng thái chờ xác nhận');
    }
    if (!existing.targetProfileId) {
      throw new BadRequestException('Lời mời không gắn với hồ sơ thành viên hợp lệ');
    }

    const targetProfileId = existing.targetProfileId;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 1. Khóa hàng theo thứ tự cố định Account -> MemberProfile để chống deadlock (NFR-07)
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "Account" WHERE "id" = ${user.id} FOR UPDATE`,
        );
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "MemberProfile" WHERE "id" = ${targetProfileId} FOR UPDATE`,
        );

        // 2. Kiểm tra lại trong DB tài khoản không mang vai trò TECH_SUPPORT đang hiệu lực (NFR-01)
        const activeTechRole = await tx.roleAssignment.findFirst({
          where: {
            accountId: user.id,
            type: RoleType.TECH_SUPPORT,
            OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
          },
          select: { id: true },
        });
        if (activeTechRole) {
          throw new ForbiddenException(
            'Tài khoản Kỹ thuật viên không được phép xác nhận lời mời và liên kết hồ sơ phả hệ (NFR-01)',
          );
        }

        // 3. Chuyển trạng thái lời mời nguyên tử PENDING -> APPROVED (chống race với cancel/decline)
        const updatedInv = await tx.invitation.updateMany({
          where: { id: invitationId, status: RequestStatus.PENDING },
          data: { status: RequestStatus.APPROVED },
        });
        if (updatedInv.count === 0) {
          throw new ConflictException('Lời mời không còn ở trạng thái chờ xác nhận');
        }

        // 4. Kiểm tra lại tài khoản người được mời chưa liên kết hồ sơ nào (BR-05)
        const [ownedProfile, existingLink] = await Promise.all([
          tx.memberProfile.findUnique({
            where: { accountId: user.id },
            select: { id: true },
          }),
          tx.accountProfileLink.findFirst({
            where: { accountId: user.id },
            select: { id: true },
          }),
        ]);
        if (ownedProfile || existingLink) {
          throw new ConflictException(
            'Tài khoản của bạn đã liên kết với một hồ sơ thành viên khác (BR-05)',
          );
        }

        // 5. Kiểm tra & liên kết hồ sơ đích có điều kiện (chống race condition cùng liên kết 1 hồ sơ)
        const targetProfile = await tx.memberProfile.findUnique({
          where: { id: targetProfileId },
          select: { id: true, clanId: true, branchId: true, status: true, accountId: true },
        });
        if (!targetProfile) {
          throw new NotFoundException('Hồ sơ thành viên đích không còn tồn tại');
        }
        if (targetProfile.status !== MemberStatus.ALIVE) {
          throw new ConflictException('Hồ sơ thành viên đích không còn ở trạng thái còn sống');
        }

        const linkedProfile = await tx.memberProfile.updateMany({
          where: {
            id: targetProfileId,
            accountId: null,
            status: MemberStatus.ALIVE,
          },
          data: { accountId: user.id },
        });
        if (linkedProfile.count === 0) {
          throw new ConflictException(
            'Hồ sơ thành viên đích đã được liên kết với một tài khoản khác (BR-05)',
          );
        }

        // 6. Đồng bộ bảng AccountProfileLink theo ADR-0002
        await tx.accountProfileLink.create({
          data: {
            accountId: user.id,
            clanId: targetProfile.clanId,
            profileId: targetProfile.id,
          },
        });

        await this.conversationSync?.syncAccountAutoRooms(user.id, targetProfile.clanId, tx);

        // 7. Hủy các lời mời hoặc yêu cầu xin gia nhập PENDING khác của cùng tài khoản / hồ sơ
        await tx.invitation.updateMany({
          where: {
            id: { not: invitationId },
            status: RequestStatus.PENDING,
            OR: [{ targetId: user.id }, { targetProfileId: targetProfile.id }],
          },
          data: { status: RequestStatus.CANCELLED },
        });
        await tx.joinRequest.updateMany({
          where: {
            requesterId: user.id,
            status: RequestStatus.PENDING,
          },
          data: { status: RequestStatus.CANCELLED },
        });

        // 8. Ghi audit log nguyên tử (FR-46)
        await this.audit.log({
          actorId: user.id,
          action: 'ACCEPT_INVITATION',
          entityType: 'INVITATION',
          entityId: invitationId,
          before: { status: RequestStatus.PENDING },
          after: {
            status: RequestStatus.APPROVED,
            profileId: targetProfile.id,
            clanId: targetProfile.clanId,
            branchId: targetProfile.branchId,
          },
          tx,
        });

        await this.notifications.notifyInTx(tx, {
          type: NOTIFICATION_TYPES.INVITATION_ACCEPTED,
          recipientIds: [existing.senderId],
          content: buildNotificationContent(NOTIFICATION_TYPES.INVITATION_ACCEPTED),
          refType: NOTIFICATION_REF_TYPES.INVITATION,
          refId: invitationId,
          dedupeScope: invitationId,
          email: false,
        });

        return {
          success: true,
          message: 'Đã xác nhận lời mời và liên kết hồ sơ thành viên thành công',
          profileId: targetProfile.id,
          clanId: targetProfile.clanId,
        };
      });
    } catch (err) {
      if (isPrismaConcurrencyOrUniqueError(err)) {
        throw new ConflictException(
          'Xung đột liên kết hồ sơ: tài khoản hoặc hồ sơ thành viên đã được liên kết đồng thời (BR-05)',
        );
      }
      throw err;
    }
  }

  /**
   * UC-06: Người được mời từ chối lời mời (không tạo liên kết), bọc cập nhật + AuditLog trong 1 transaction.
   */
  async declineInvitation(user: AuthUser, invitationId: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.invitation.findUnique({
        where: { id: invitationId },
      });
      if (!existing) {
        throw new NotFoundException('Lời mời gia nhập không tồn tại');
      }
      if (existing.targetId !== user.id) {
        throw new ForbiddenException('Bạn không có quyền từ chối lời mời của tài khoản khác');
      }
      if (existing.status !== RequestStatus.PENDING) {
        throw new ConflictException('Lời mời này không còn ở trạng thái chờ xác nhận');
      }

      const targetProfile = existing.targetProfileId
        ? await tx.memberProfile.findUnique({
            where: { id: existing.targetProfileId },
            select: { clanId: true, branchId: true },
          })
        : null;

      const updated = await tx.invitation.updateMany({
        where: { id: invitationId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.REJECTED },
      });
      if (updated.count === 0) {
        throw new ConflictException('Lời mời không còn ở trạng thái chờ xác nhận');
      }

      await this.audit.log({
        actorId: user.id,
        action: 'DECLINE_INVITATION',
        entityType: 'INVITATION',
        entityId: invitationId,
        before: { status: RequestStatus.PENDING },
        after: {
          status: RequestStatus.REJECTED,
          targetProfileId: existing.targetProfileId,
          clanId: targetProfile?.clanId ?? null,
          branchId: targetProfile?.branchId ?? null,
        },
        tx,
      });

      await this.notifications.notifyInTx(tx, {
        type: NOTIFICATION_TYPES.INVITATION_DECLINED,
        recipientIds: [existing.senderId],
        content: buildNotificationContent(NOTIFICATION_TYPES.INVITATION_DECLINED),
        refType: NOTIFICATION_REF_TYPES.INVITATION,
        refId: invitationId,
        dedupeScope: invitationId,
        email: false,
      });

      return {
        success: true,
        message: 'Đã từ chối lời mời gia nhập',
      };
    });
  }

  /**
   * UC-06 (NFR-01, NFR-02): Hủy lời mời khi còn PENDING dựa trên phạm vi quản lý HIỆN TẠI của hồ sơ đích
   * (Trưởng họ của dòng họ hoặc Trưởng chi đương nhiệm của chi chứa hồ sơ đích).
   * Bọc kiểm tra + cập nhật trạng thái + AuditLog trong cùng một transaction.
   */
  async cancelInvitation(user: AuthUser, invitationId: string) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền hủy lời mời gia nhập');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.invitation.findUnique({
        where: { id: invitationId },
      });
      if (!existing) {
        throw new NotFoundException('Lời mời gia nhập không tồn tại');
      }

      const targetProfile = existing.targetProfileId
        ? await tx.memberProfile.findUnique({
            where: { id: existing.targetProfileId },
            select: { id: true, clanId: true, branchId: true },
          })
        : null;

      // NFR-01 & NFR-02: Luôn căn cứ quyền quản lý HIỆN TẠI trên hồ sơ đích (không dựa vào senderId cũ)
      const canCancel = targetProfile
        ? this.policy.canManageMember(user, targetProfile.clanId, targetProfile.branchId)
        : user.roles.some((r) => r.type === RoleType.CLAN_HEAD);

      if (!canCancel) {
        throw new ForbiddenException('Bạn không có quyền hủy lời mời gia nhập này');
      }

      if (existing.status !== RequestStatus.PENDING) {
        throw new ConflictException('Lời mời này không còn ở trạng thái chờ xác nhận');
      }

      const updated = await tx.invitation.updateMany({
        where: { id: invitationId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.CANCELLED },
      });
      if (updated.count === 0) {
        throw new ConflictException('Lời mời không còn ở trạng thái chờ xác nhận');
      }

      await this.audit.log({
        actorId: user.id,
        action: 'CANCEL_INVITATION',
        entityType: 'INVITATION',
        entityId: invitationId,
        before: { status: RequestStatus.PENDING },
        after: {
          status: RequestStatus.CANCELLED,
          targetProfileId: existing.targetProfileId,
          clanId: targetProfile?.clanId ?? null,
          branchId: targetProfile?.branchId ?? null,
        },
        tx,
      });

      return {
        success: true,
        message: 'Đã hủy lời mời gia nhập thành công',
      };
    });
  }

  // ───────── HELPER METHODS ─────────

  private async attachInvitationDetails<
    T extends { senderId: string; targetProfileId: string | null },
  >(rows: T[]): Promise<Array<T & { targetProfile: ProfileSummary | null; senderName: string }>> {
    const profileMap = await this.loadProfileSummaryMap(rows.map((row) => row.targetProfileId));
    const senderNames = await loadMemberNamesByClan(
      this.prisma,
      Array.from(profileMap.values(), (profile) => profile.clanId),
      rows.map((row) => row.senderId),
    );

    return rows.map((row) => {
      const targetProfile = (row.targetProfileId && profileMap.get(row.targetProfileId)) || null;
      const senderName =
        targetProfile && senderNames.get(`${targetProfile.clanId}:${row.senderId}`);
      return { ...row, targetProfile, senderName: senderName ?? ANONYMOUS_MEMBER_NAME };
    });
  }

  private async loadProfileSummaryMap(
    profileIds: Array<string | null>,
  ): Promise<Map<string, ProfileSummary>> {
    const uniqueIds = Array.from(
      new Set(profileIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueIds.length === 0) {
      return new Map<string, ProfileSummary>();
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { id: { in: uniqueIds } },
      select: PROFILE_SUMMARY_SELECT,
    });

    return new Map<string, ProfileSummary>(profiles.map((p) => [p.id, p]));
  }
}
