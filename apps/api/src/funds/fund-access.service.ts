import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RoleType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { resolveMemberClanId } from '../genealogy/genealogy.helpers';
import { PrismaService } from '../prisma/prisma.service';

export interface FundViewer {
  clanId: string;
  isClanHead: boolean;
  allowedBranchIds: string[];
}

export interface FundScopeRef {
  id: string;
  clanId: string;
  branchId: string | null;
}

/** Quyền xem và quản lý quỹ, dùng chung cho quỹ, đợt huy động và đóng góp. */
@Injectable()
export class FundAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly audit: AuditService,
  ) {}

  async resolveViewer(user: AuthUser): Promise<FundViewer> {
    const clanId = resolveMemberClanId(this.policy, user);
    const profileId =
      user.profileLinks.find((link) => link.clanId === clanId)?.profileId ?? user.profileId;
    const profile = profileId
      ? await this.prisma.memberProfile.findFirst({
          where: { id: profileId, clanId },
          select: { branchId: true },
        })
      : null;
    const managedBranchIds = user.roles
      .filter((role) => role.type === RoleType.BRANCH_HEAD && role.clanId === clanId)
      .map((role) => role.branchId);
    return {
      clanId,
      isClanHead: this.policy.isClanHead(user, clanId),
      allowedBranchIds: Array.from(new Set([profile?.branchId, ...managedBranchIds])).filter(
        (id): id is string => Boolean(id),
      ),
    };
  }

  /** Quỹ toàn họ: cả họ xem; quỹ chi: người trong chi, Trưởng chi đó và Trưởng họ (EL-24). */
  visibleWhere(viewer: FundViewer): Prisma.FundWhereInput {
    return {
      clanId: viewer.clanId,
      ...(viewer.isClanHead
        ? {}
        : { OR: [{ branchId: null }, { branchId: { in: viewer.allowedBranchIds } }] }),
    };
  }

  /** Quỹ người dùng được quản lý; `null` khi không quản lý quỹ nào. */
  managedWhere(user: AuthUser, viewer: FundViewer): Prisma.FundWhereInput | null {
    if (viewer.isClanHead) return { clanId: viewer.clanId };
    const branchIds = this.managedBranchIds(user, viewer.clanId);
    return branchIds.length > 0
      ? { clanId: viewer.clanId, branchId: { in: branchIds } }
      : null;
  }

  /** Các chi mà người dùng đang làm Trưởng chi. */
  managedBranchIds(user: AuthUser, clanId: string): string[] {
    return user.roles
      .filter((role) => role.type === RoleType.BRANCH_HEAD && role.clanId === clanId)
      .map((role) => role.branchId)
      .filter((id): id is string => Boolean(id));
  }

  /** Quỹ ngoài phạm vi trả 404 như quỹ không tồn tại, để không lộ quỹ của chi khác. */
  assertCanView(
    viewer: FundViewer,
    fund: FundScopeRef | null | undefined,
    message = 'Không tìm thấy quỹ',
  ): asserts fund is FundScopeRef {
    const visible =
      fund &&
      fund.clanId === viewer.clanId &&
      (!fund.branchId || viewer.isClanHead || viewer.allowedBranchIds.includes(fund.branchId));
    if (!visible) throw new NotFoundException(message);
  }

  canManage(user: AuthUser, fund: { clanId: string; branchId: string | null }): boolean {
    return this.policy.canManageFund(user, fund.clanId, fund.branchId);
  }

  /** BR-10: thao tác ngoài phạm vi bị từ chối và ghi vết. Gọi ngoài transaction để vết không bị rollback. */
  async assertCanManage(
    user: AuthUser,
    fund: { id?: string; clanId: string; branchId: string | null },
    action: string,
  ): Promise<void> {
    if (this.canManage(user, fund)) return;
    await this.audit.log({
      actorId: user.id,
      action: 'FUND_ACCESS_DENIED',
      entityType: 'FUND',
      entityId: fund.id ?? fund.branchId ?? fund.clanId,
      after: { clanId: fund.clanId, branchId: fund.branchId, attemptedAction: action },
    });
    throw new ForbiddenException('Bạn không có quyền quản lý quỹ này');
  }

  /**
   * Kiểm quyền thao tác trên quỹ đã có: quỹ không xem được vẫn trả 404 để không lộ,
   * nhưng lần thử trong cùng dòng họ luôn được ghi vết (BR-10).
   */
  async assertCanOperate(
    user: AuthUser,
    viewer: FundViewer,
    fund: FundScopeRef | null | undefined,
    action: string,
    notFoundMessage = 'Không tìm thấy quỹ',
  ): Promise<void> {
    if (!fund || fund.clanId !== viewer.clanId) throw new NotFoundException(notFoundMessage);
    try {
      await this.assertCanManage(user, fund, action);
    } catch (error) {
      this.assertCanView(viewer, fund, notFoundMessage);
      throw error;
    }
  }
}
