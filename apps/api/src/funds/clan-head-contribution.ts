import { AccountStatus, Prisma, RequestStatus, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';

type Db = Pick<Prisma.TransactionClient, 'roleAssignment'>;

const inEffect = (): Prisma.RoleAssignmentWhereInput => ({
  OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
});

/**
 * Ngoại lệ của BR-10 (ADR-0008, phương án A): quỹ toàn họ chỉ do Trưởng họ quản lý, mà không ai
 * được tự duyệt (BR-12), nên yêu cầu của chính Trưởng họ do một Trưởng chi bất kỳ xử lý thay.
 */
export interface ContributionScopeRef {
  requesterId: string;
  status: RequestStatus;
  decision: { approverId: string } | null;
  campaign: { fund: { clanId: string; branchId: string | null } };
}

/** Quyền xử lý thay của một người dùng trong một dòng họ. */
export class ClanHeadContributionProxy {
  private constructor(
    private readonly userId: string,
    private readonly clanId: string,
    private readonly isBranchHead: boolean,
    private readonly requesterIds: string[],
  ) {}

  static async load(db: Db, user: AuthUser, clanId: string): Promise<ClanHeadContributionProxy> {
    const isBranchHead = user.roles.some(
      (role) => role.type === RoleType.BRANCH_HEAD && role.clanId === clanId,
    );
    if (!isBranchHead) return new ClanHeadContributionProxy(user.id, clanId, false, []);

    const heads = await db.roleAssignment.findMany({
      where: { clanId, type: RoleType.CLAN_HEAD, ...inEffect() },
      select: { accountId: true, account: { select: { status: true } } },
    });
    const requesterIds = heads
      .map((head) => head.accountId)
      .filter(
        (id) =>
          id !== user.id &&
          // Còn Trưởng họ khác đang hoạt động thì người đó duyệt, không cần ngoại lệ
          !heads.some(
            (other) => other.accountId !== id && other.account.status === AccountStatus.ACTIVE,
          ),
      );
    return new ClanHeadContributionProxy(user.id, clanId, true, requesterIds);
  }

  /**
   * Nạp lại trong transaction ghi quyết định. Khóa đọc các vai trò liên quan nên việc đổi Trưởng họ
   * hoặc miễn nhiệm Trưởng chi phải đợi quyết định này xong, hoặc đã xong thì được thấy ngay ở đây.
   */
  static async loadForDecision(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
  ): Promise<ClanHeadContributionProxy> {
    await tx.$queryRaw`
      SELECT "id" FROM "RoleAssignment"
      WHERE "clanId" = ${clanId}
        AND ("type" = 'CLAN_HEAD'::"RoleType" OR "accountId" = ${user.id})
      ORDER BY "id" FOR SHARE`;
    // Vai trò trong `user` được nạp từ đầu request, có thể đã cũ
    const roles = await tx.roleAssignment.findMany({
      where: { clanId, accountId: user.id, ...inEffect() },
    });
    return ClanHeadContributionProxy.load(tx, { ...user, roles }, clanId);
  }

  /** Yêu cầu thuộc diện xử lý thay, không xét đã xử lý hay chưa. */
  covers(request: ContributionScopeRef): boolean {
    return this.inClanFund(request) && this.requesterIds.includes(request.requesterId);
  }

  /** Xem được khi đang chờ xử lý, hoặc khi chính mình đã xử lý. */
  canView(request: ContributionScopeRef): boolean {
    if (request.status === RequestStatus.PENDING) return this.covers(request);
    return (
      this.isBranchHead &&
      this.inClanFund(request) &&
      request.decision?.approverId === this.userId
    );
  }

  /** Điều kiện truy vấn tương đương `canView`. */
  viewWhere(): Prisma.ContributionRequestWhereInput {
    return {
      campaign: { fund: { clanId: this.clanId, branchId: null } },
      OR: [
        { status: RequestStatus.PENDING, requesterId: { in: this.requesterIds } },
        { status: { not: RequestStatus.PENDING }, decision: { is: { approverId: this.userId } } },
      ],
    };
  }

  private inClanFund({ campaign: { fund } }: ContributionScopeRef): boolean {
    return fund.clanId === this.clanId && fund.branchId === null;
  }
}

/** Trưởng chi đang hoạt động của dòng họ, để báo khi Trưởng họ gửi đóng góp vào quỹ toàn họ. */
export async function findProxyReviewerIds(
  db: Db,
  clanId: string,
  requesterId: string,
): Promise<string[]> {
  const roles = await db.roleAssignment.findMany({
    where: {
      clanId,
      type: RoleType.BRANCH_HEAD,
      accountId: { not: requesterId },
      account: { status: AccountStatus.ACTIVE },
      ...inEffect(),
    },
    select: { accountId: true },
  });
  return Array.from(new Set(roles.map((role) => role.accountId)));
}
