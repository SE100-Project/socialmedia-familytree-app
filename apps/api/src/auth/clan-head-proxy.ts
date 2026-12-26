import { AccountStatus, Prisma, RoleType } from '@prisma/client';
import { acquireTxAdvisoryLock } from '../genealogy/genealogy.helpers';
import { AuthUser } from './auth.guard';

type Db = Pick<Prisma.TransactionClient, 'roleAssignment'>;

const inEffect = (): Prisma.RoleAssignmentWhereInput => ({
  OR: [{ validTo: null }, { validTo: { gt: new Date() } }],
});

/** Người gửi và chi chịu trách nhiệm duyệt; `branchId = null` là cấp toàn họ. */
export interface ProxyRequestRef {
  requesterId: string;
  branchId: string | null;
}

/**
 * Trưởng chi duyệt thay yêu cầu của chính Trưởng họ (ADR-0008, ADR-0010).
 *
 * Không ai được tự duyệt (BR-12), nên yêu cầu của Trưởng họ không có người duyệt khi thuộc cấp
 * toàn họ, hoặc thuộc chi không có Trưởng chi nào khác đang hoạt động. Khi đó một Trưởng chi bất
 * kỳ của dòng họ duyệt thay. Chi có Trưởng chi thì Trưởng chi đó duyệt như thường.
 */
export class ClanHeadApprovalProxy {
  private constructor(
    readonly userId: string,
    readonly clanId: string,
    readonly isBranchHead: boolean,
    /** Mỗi Trưởng họ cần duyệt thay, kèm các chi đã có Trưởng chi khác duyệt được. */
    readonly requesters: ReadonlyArray<{ requesterId: string; staffedBranchIds: string[] }>,
  ) {}

  private static isBranchHeadOf(user: AuthUser, clanId: string): boolean {
    return user.roles.some((role) => role.type === RoleType.BRANCH_HEAD && role.clanId === clanId);
  }

  static async load(db: Db, user: AuthUser, clanId: string): Promise<ClanHeadApprovalProxy> {
    if (!this.isBranchHeadOf(user, clanId)) {
      return new ClanHeadApprovalProxy(user.id, clanId, false, []);
    }

    const roles = await db.roleAssignment.findMany({
      where: { clanId, type: { in: [RoleType.CLAN_HEAD, RoleType.BRANCH_HEAD] }, ...inEffect() },
      select: {
        type: true,
        branchId: true,
        accountId: true,
        account: { select: { status: true } },
      },
    });
    const heads = roles.filter((role) => role.type === RoleType.CLAN_HEAD);
    const activeBranchHeads = roles.filter(
      (role) =>
        role.type === RoleType.BRANCH_HEAD && role.account.status === AccountStatus.ACTIVE,
    );
    const requesters = heads
      .map((head) => head.accountId)
      .filter(
        (id) =>
          id !== user.id &&
          // Còn Trưởng họ khác đang hoạt động thì người đó duyệt, không cần duyệt thay
          !heads.some(
            (other) => other.accountId !== id && other.account.status === AccountStatus.ACTIVE,
          ),
      )
      .map((requesterId) => ({
        requesterId,
        staffedBranchIds: activeBranchHeads
          .filter((role) => role.accountId !== requesterId)
          .flatMap((role) => role.branchId ?? []),
      }));
    return new ClanHeadApprovalProxy(user.id, clanId, true, requesters);
  }

  /**
   * Nạp lại trong transaction ghi quyết định. Việc đổi Trưởng họ, bổ nhiệm hoặc miễn nhiệm Trưởng chi
   * phải đợi quyết định này xong, hoặc đã xong thì được thấy ngay ở đây. Khóa `branch_head` (dùng chung
   * với UC-08, UC-09) chặn cả vai trò chưa có dòng nào để khóa; khóa dòng chặn các luồng đóng vai trò
   * không dùng khóa đó, như ghi nhận qua đời.
   */
  static async loadForDecision(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    clanId: string,
  ): Promise<ClanHeadApprovalProxy> {
    if (!this.isBranchHeadOf(user, clanId)) return this.load(tx, user, clanId);
    await acquireTxAdvisoryLock(tx, 'branch_head', clanId);
    await tx.$queryRaw`
      SELECT "id" FROM "RoleAssignment"
      WHERE "clanId" = ${clanId}
        AND ("type" = 'CLAN_HEAD'::"RoleType" OR "accountId" = ${user.id})
      ORDER BY "id" FOR SHARE`;
    // Vai trò trong `user` được nạp từ đầu request, có thể đã cũ
    const roles = await tx.roleAssignment.findMany({
      where: { clanId, accountId: user.id, ...inEffect() },
    });
    return ClanHeadApprovalProxy.load(tx, { ...user, roles }, clanId);
  }

  covers({ requesterId, branchId }: ProxyRequestRef): boolean {
    return this.requesters.some(
      (entry) =>
        entry.requesterId === requesterId &&
        (branchId === null || !entry.staffedBranchIds.includes(branchId)),
    );
  }
}

/** Trưởng chi đang hoạt động của dòng họ, để báo khi Trưởng họ gửi yêu cầu cần duyệt thay. */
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
