import { Prisma, RequestStatus } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { ClanHeadApprovalProxy } from '../auth/clan-head-proxy';

export interface ContributionScopeRef {
  requesterId: string;
  status: RequestStatus;
  decision: { approverId: string } | null;
  campaign: { fund: { clanId: string; branchId: string | null } };
}

/** Áp quy tắc duyệt thay (`ClanHeadApprovalProxy`) cho yêu cầu đóng góp của Trưởng họ (ADR-0008). */
export class ClanHeadContributionProxy {
  private constructor(private readonly proxy: ClanHeadApprovalProxy) {}

  static async load(
    db: Pick<Prisma.TransactionClient, 'roleAssignment'>,
    user: AuthUser,
    clanId: string,
  ): Promise<ClanHeadContributionProxy> {
    return new ClanHeadContributionProxy(await ClanHeadApprovalProxy.load(db, user, clanId));
  }

  /** Nạp lại trong transaction ghi quyết định, có khóa vai trò. */
  static async loadForDecision(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
  ): Promise<ClanHeadContributionProxy> {
    return new ClanHeadContributionProxy(
      await ClanHeadApprovalProxy.loadForDecision(tx, user, clanId),
    );
  }

  /** Yêu cầu thuộc diện xử lý thay, không xét đã xử lý hay chưa. */
  covers({ requesterId, campaign: { fund } }: ContributionScopeRef): boolean {
    return (
      fund.clanId === this.proxy.clanId &&
      this.proxy.covers({ requesterId, branchId: fund.branchId })
    );
  }

  /** Xem được khi đang chờ xử lý, hoặc khi chính mình đã xử lý. */
  canView(request: ContributionScopeRef): boolean {
    if (request.status === RequestStatus.PENDING) return this.covers(request);
    return (
      this.proxy.isBranchHead &&
      request.campaign.fund.clanId === this.proxy.clanId &&
      request.decision?.approverId === this.proxy.userId
    );
  }

  /** Điều kiện truy vấn tương đương `canView`. */
  viewWhere(): Prisma.ContributionRequestWhereInput {
    const { clanId, userId, isBranchHead, requesters } = this.proxy;
    if (!isBranchHead) return { OR: [] }; // không khớp dòng nào
    return {
      OR: [
        ...requesters.map(({ requesterId, staffedBranchIds }) => ({
          status: RequestStatus.PENDING,
          requesterId,
          campaign: {
            fund: {
              clanId,
              OR: [{ branchId: null }, { branchId: { notIn: staffedBranchIds } }],
            },
          },
        })),
        {
          status: { not: RequestStatus.PENDING },
          decision: { is: { approverId: userId } },
          campaign: { fund: { clanId } },
        },
      ],
    };
  }
}
