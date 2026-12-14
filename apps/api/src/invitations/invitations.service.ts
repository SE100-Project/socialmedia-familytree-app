import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountStatus, MemberStatus, Prisma, RequestStatus, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { AuditService } from '../audit/audit.service';
import { CreateInvitationDto, ListInvitationsQueryDto } from './dto';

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

const ACCOUNT_SUMMARY_SELECT = {
  id: true,
  accountCode: true,
  phone: true,
  email: true,
  status: true,
} as const;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
  ) {}

  /**
   * UC-06 (FR-07, FR-08, BR-05, NFR-01):
   * Trưởng họ hoặc Trưởng chi chủ động mời tài khoản vào một hồ sơ chưa có chủ trong phạm vi quản lý.
   * Chỉ khi người được mời xác nhận (accept) hệ thống mới tạo liên kết tài khoản ↔ hồ sơ.
   */
  async createInvitation(sender: AuthUser, dto: CreateInvitationDto) {
    if (this.policy.isTechSupport(sender)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền gửi lời mời gia nhập');
    }

    const targetAccountCode = dto.targetAccountCode.trim().toUpperCase();
    const targetProfileId = dto.targetProfileId.trim();
    const proposedRole = dto.proposedRole?.trim() || null;

    // 1. Kiểm tra hồ sơ đích & phạm vi quyền quản lý (NFR-01)
    const profile = await this.prisma.memberProfile.findUnique({
      where: { id: targetProfileId },
      include: {
        clan: { select: { id: true, name: true, clanCode: true } },
        branch: { select: { id: true, name: true } },
        accountProfileLink: { select: { id: true, accountId: true } },
      },
    });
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

    // 2. Kiểm tra tài khoản được mời
    const targetAccount = await this.prisma.account.findUnique({
      where: { accountCode: targetAccountCode },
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
    });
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

    // 3. Chặn lời mời PENDING trùng cho cùng hồ sơ hoặc cùng tài khoản + hồ sơ
    const existingPending = await this.prisma.invitation.findFirst({
      where: {
        status: RequestStatus.PENDING,
        OR: [
          { targetId: targetAccount.id, targetProfileId: profile.id },
          { targetProfileId: profile.id },
        ],
      },
    });
    if (existingPending) {
      throw new ConflictException(
        'Hồ sơ này đang có lời mời gia nhập chờ xác nhận. Vui lòng hủy lời mời cũ trước khi gửi mới.',
      );
    }

    // 4. Tạo lời mời và ghi audit trong cùng transaction (NFR-07)
    const invitation = await this.prisma.$transaction(async (tx) => {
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

      return created;
    });

    return {
      message: 'Đã gửi lời mời gia nhập và liên kết hồ sơ thành công',
      data: {
        ...invitation,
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
  }

  /**
   * UC-06: Người được mời xem danh sách lời mời gửi tới mình.
   */
  async listMyInvitations(user: AuthUser) {
    const invitations = await this.prisma.invitation.findMany({
      where: { targetId: user.id },
      include: {
        sender: { select: ACCOUNT_SUMMARY_SELECT },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });

    const profileMap = await this.loadProfileSummaryMap(
      invitations.map((i) => i.targetProfileId),
    );

    return invitations.map((item) => ({
      ...item,
      targetProfile: item.targetProfileId ? (profileMap.get(item.targetProfileId) ?? null) : null,
    }));
  }

  /**
   * UC-06: Trưởng họ / Trưởng chi xem danh sách lời mời trong phạm vi quản lý (có phân trang cursor).
   */
  async listInvitations(user: AuthUser, query: ListInvitationsQueryDto) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền xem danh sách lời mời gia nhập');
    }

    const managedClanIds = user.roles
      .filter((r) => r.type === RoleType.CLAN_HEAD)
      .map((r) => r.clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId as string);

    const isHead = managedClanIds.length > 0;
    const isBranch = managedBranchIds.length > 0;

    if (!isHead && !isBranch) {
      throw new ForbiddenException('Bạn không có quyền xem danh sách lời mời gia nhập');
    }

    // Lấy danh sách ID hồ sơ thuộc phạm vi quản lý của người dùng (O(1) query)
    const scopeOr: Prisma.MemberProfileWhereInput[] = [];
    if (isHead) {
      scopeOr.push({ clanId: { in: managedClanIds } });
    }
    if (isBranch) {
      scopeOr.push({ branchId: { in: managedBranchIds } });
    }

    const profileWhere: Prisma.MemberProfileWhereInput = {
      AND: [
        scopeOr.length === 1 ? scopeOr[0] : { OR: scopeOr },
        ...(query.branchId ? [{ branchId: query.branchId }] : []),
      ],
    };

    const allowedProfiles = await this.prisma.memberProfile.findMany({
      where: profileWhere,
      select: { id: true },
    });
    const allowedProfileIds = allowedProfiles.map((p) => p.id);
    if (allowedProfileIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    const limit = query.limit ?? 20;
    const rows = await this.prisma.invitation.findMany({
      where: {
        targetProfileId: { in: allowedProfileIds },
        ...(query.status ? { status: query.status } : {}),
      },
      include: {
        sender: { select: ACCOUNT_SUMMARY_SELECT },
        target: { select: ACCOUNT_SUMMARY_SELECT },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const profileMap = await this.loadProfileSummaryMap(pageRows.map((i) => i.targetProfileId));

    const items = pageRows.map((item) => ({
      ...item,
      targetProfile: item.targetProfileId ? (profileMap.get(item.targetProfileId) ?? null) : null,
    }));

    return { items, nextCursor };
  }

  /**
   * UC-06 (FR-07, FR-08, BR-05, NFR-07):
   * Người được mời xác nhận lời mời -> liên kết tài khoản với hồ sơ đích trong một giao dịch nguyên vẹn.
   * Nếu có bất kỳ xung đột nào (lời mời đã hủy/từ chối, hồ sơ đã có chủ, tài khoản đã liên kết),
   * toàn bộ giao dịch hoàn tác và không tạo liên kết.
   */
  async acceptInvitation(user: AuthUser, invitationId: string) {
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
        // 1. Chuyển trạng thái lời mời nguyên tử PENDING -> APPROVED (chống race với cancel/decline)
        const updatedInv = await tx.invitation.updateMany({
          where: { id: invitationId, status: RequestStatus.PENDING },
          data: { status: RequestStatus.APPROVED },
        });
        if (updatedInv.count === 0) {
          throw new ConflictException('Lời mời không còn ở trạng thái chờ xác nhận');
        }

        // 2. Kiểm tra lại tài khoản người được mời chưa liên kết hồ sơ nào (BR-05)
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

        // 3. Kiểm tra & liên kết hồ sơ đích có điều kiện (chống race condition cùng liên kết 1 hồ sơ)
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

        // 4. Đồng bộ bảng AccountProfileLink theo ADR-0002
        await tx.accountProfileLink.create({
          data: {
            accountId: user.id,
            clanId: targetProfile.clanId,
            profileId: targetProfile.id,
          },
        });

        // 5. Hủy các lời mời hoặc yêu cầu xin gia nhập PENDING khác của cùng tài khoản / hồ sơ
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

        // 6. Ghi audit log nguyên tử (FR-46)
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

        return {
          success: true,
          message: 'Đã xác nhận lời mời và liên kết hồ sơ thành viên thành công',
          profileId: targetProfile.id,
          clanId: targetProfile.clanId,
        };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          'Xung đột liên kết hồ sơ: tài khoản hoặc hồ sơ thành viên đã được liên kết đồng thời (BR-05)',
        );
      }
      throw err;
    }
  }

  /**
   * UC-06: Người được mời từ chối lời mời (không tạo liên kết).
   */
  async declineInvitation(user: AuthUser, invitationId: string) {
    const existing = await this.prisma.invitation.findUnique({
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

    const updated = await this.prisma.invitation.updateMany({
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
      after: { status: RequestStatus.REJECTED },
    });

    return {
      success: true,
      message: 'Đã từ chối lời mời gia nhập',
    };
  }

  /**
   * UC-06: Người gửi hoặc Trưởng họ hủy lời mời khi còn ở trạng thái PENDING.
   */
  async cancelInvitation(user: AuthUser, invitationId: string) {
    if (this.policy.isTechSupport(user)) {
      throw new ForbiddenException('Kỹ thuật viên không có quyền hủy lời mời gia nhập');
    }

    const existing = await this.prisma.invitation.findUnique({
      where: { id: invitationId },
    });
    if (!existing) {
      throw new NotFoundException('Lời mời gia nhập không tồn tại');
    }

    let canCancel = existing.senderId === user.id;
    if (!canCancel && existing.targetProfileId) {
      const profile = await this.prisma.memberProfile.findUnique({
        where: { id: existing.targetProfileId },
        select: { clanId: true },
      });
      if (profile && this.policy.isClanHead(user, profile.clanId)) {
        canCancel = true;
      }
    }
    if (!canCancel) {
      throw new ForbiddenException('Bạn không có quyền hủy lời mời gia nhập này');
    }

    if (existing.status !== RequestStatus.PENDING) {
      throw new ConflictException('Lời mời này không còn ở trạng thái chờ xác nhận');
    }

    const updated = await this.prisma.invitation.updateMany({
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
      after: { status: RequestStatus.CANCELLED },
    });

    return {
      success: true,
      message: 'Đã hủy lời mời gia nhập thành công',
    };
  }

  // ───────── HELPER METHODS ─────────

  private async loadProfileSummaryMap(profileIds: Array<string | null>) {
    const uniqueIds = Array.from(
      new Set(profileIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueIds.length === 0) {
      return new Map<string, unknown>();
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { id: { in: uniqueIds } },
      select: PROFILE_SUMMARY_SELECT,
    });

    return new Map(profiles.map((p) => [p.id, p]));
  }
}
