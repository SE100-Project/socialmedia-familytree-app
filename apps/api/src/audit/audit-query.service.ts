import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { ListAuditLogsQueryDto } from './dto';

/**
 * Các loại thực thể kỹ thuật / phân quyền mà Kỹ thuật viên (TECH_SUPPORT) được phép tra cứu
 * theo UC-40 mà vẫn đảm bảo NFR-01 (không truy cập dữ liệu nghiệp vụ nội bộ riêng tư của dòng họ).
 */
export const TECH_SUPPORT_AUDIT_ENTITY_TYPES = [
  'ACCOUNT',
  'ROLE_ASSIGNMENT',
  'SUPPORT_TICKET',
  'CLAN',
  'SYSTEM',
] as const;

const ACTOR_SUMMARY_SELECT = {
  id: true,
  accountCode: true,
  phone: true,
  email: true,
} as const;

@Injectable()
export class AuditQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
  ) {}

  /**
   * UC-40 (FR-46, NFR-01, NFR-10): Tra cứu nhật ký thay đổi có bộ lọc & phân trang cursor.
   * - Trưởng họ (CLAN_HEAD): xem nhật ký thuộc các dòng họ mình quản lý (có thể lọc thêm theo chi).
   * - Trưởng chi (BRANCH_HEAD): chỉ xem nhật ký trong phạm vi chi mình phụ trách.
   * - Kỹ thuật viên (TECH_SUPPORT): chỉ xem nhật ký kỹ thuật / tài khoản / vai trò hệ thống.
   * - Thành viên thường / tài khoản chưa liên kết: bị từ chối 403.
   */
  async listAuditLogs(user: AuthUser, query: ListAuditLogsQueryDto) {
    const scopeWhere = await this.buildAccessScopeWhere(user, {
      branchId: query.branchId,
      entityType: query.entityType,
    });

    const fromDate = query.from ? new Date(query.from) : undefined;
    const toDate = query.to ? new Date(query.to) : undefined;
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException(
        'Thời điểm bắt đầu (from) không được lớn hơn thời điểm kết thúc (to)',
      );
    }

    const andConditions: Prisma.AuditLogWhereInput[] = [scopeWhere];

    if (query.entityType) {
      andConditions.push({ entityType: query.entityType.trim().toUpperCase() });
    }
    if (query.entityId) {
      andConditions.push({ entityId: query.entityId.trim() });
    }
    if (query.action) {
      andConditions.push({ action: query.action.trim().toUpperCase() });
    }
    if (query.actorId) {
      andConditions.push({ actorId: query.actorId.trim() });
    }
    if (fromDate || toDate) {
      andConditions.push({
        at: {
          ...(fromDate ? { gte: fromDate } : {}),
          ...(toDate ? { lte: toDate } : {}),
        },
      });
    }

    const limit = query.limit ?? 20;
    const rows = await this.prisma.auditLog.findMany({
      where: { AND: andConditions },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const actorMap = await this.loadActorSummaryMap(pageRows.map((row) => row.actorId));

    const items = pageRows.map((row) => ({
      ...row,
      actor: row.actorId ? (actorMap.get(row.actorId) ?? null) : null,
    }));

    return { items, nextCursor };
  }

  /**
   * UC-40: Xem chi tiết một bản ghi nhật ký thay đổi (kiểm tra phạm vi quyền truy cập).
   */
  async getAuditLogById(user: AuthUser, id: string) {
    const scopeWhere = await this.buildAccessScopeWhere(user, {});

    const exists = await this.prisma.auditLog.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Bản ghi nhật ký thay đổi không tồn tại');
    }

    const row = await this.prisma.auditLog.findFirst({
      where: { AND: [{ id }, scopeWhere] },
    });
    if (!row) {
      throw new ForbiddenException('Bạn không có quyền xem bản ghi nhật ký ngoài phạm vi quản lý');
    }

    const actorMap = await this.loadActorSummaryMap([row.actorId]);

    return {
      ...row,
      actor: row.actorId ? (actorMap.get(row.actorId) ?? null) : null,
    };
  }

  // ───────── HELPER METHODS ─────────

  private async buildAccessScopeWhere(
    user: AuthUser,
    filter: { branchId?: string; entityType?: string },
  ): Promise<Prisma.AuditLogWhereInput> {
    const isTech = this.policy.isTechSupport(user);
    const managedClanIds = user.roles
      .filter((r) => r.type === RoleType.CLAN_HEAD)
      .map((r) => r.clanId);
    const managedBranchIds = user.roles
      .filter((r) => r.type === RoleType.BRANCH_HEAD && r.branchId)
      .map((r) => r.branchId as string);

    const isHead = managedClanIds.length > 0;
    const isBranch = managedBranchIds.length > 0;

    if (!isHead && !isBranch && !isTech) {
      throw new ForbiddenException('Bạn không có quyền tra cứu nhật ký thay đổi (UC-40)');
    }

    // Kỹ thuật viên (không giữ vai trò Trưởng họ/Trưởng chi): chỉ tra cứu nhóm thực thể kỹ thuật/vai trò
    if (isTech && !isHead && !isBranch) {
      if (filter.branchId) {
        throw new ForbiddenException(
          'Kỹ thuật viên không có quyền lọc nhật ký theo chi nhánh nội bộ dòng họ (NFR-01)',
        );
      }
      if (filter.entityType) {
        const normalized = filter.entityType.trim().toUpperCase();
        if (!(TECH_SUPPORT_AUDIT_ENTITY_TYPES as readonly string[]).includes(normalized)) {
          throw new ForbiddenException(
            'Kỹ thuật viên chỉ được tra cứu nhật ký kỹ thuật, tài khoản và phân quyền hệ thống (NFR-01)',
          );
        }
      }
      return {
        entityType: { in: [...TECH_SUPPORT_AUDIT_ENTITY_TYPES] },
      };
    }

    // Nếu người dùng truyền bộ lọc branchId
    if (filter.branchId) {
      const requestedBranchId = filter.branchId.trim();
      if (isHead) {
        const branch = await this.prisma.branch.findUnique({
          where: { id: requestedBranchId },
          select: { id: true, clanId: true },
        });
        if (!branch || !managedClanIds.includes(branch.clanId)) {
          throw new ForbiddenException('Bạn không có quyền tra cứu nhật ký của chi nhánh này');
        }
      } else if (!managedBranchIds.includes(requestedBranchId)) {
        throw new ForbiddenException(
          'Bạn không có quyền tra cứu nhật ký của chi nhánh ngoài phạm vi quản lý (NFR-01)',
        );
      }

      return this.buildBranchScopeWhere([requestedBranchId]);
    }

    // Trưởng họ: toàn bộ phạm vi dòng họ (kèm các chi và hồ sơ thuộc dòng họ)
    if (isHead) {
      return this.buildClanScopeWhere(managedClanIds);
    }

    // Trưởng chi: chỉ phạm vi các chi mình phụ trách
    return this.buildBranchScopeWhere(managedBranchIds);
  }

  private async buildClanScopeWhere(clanIds: string[]): Promise<Prisma.AuditLogWhereInput> {
    const [branches, profiles] = await Promise.all([
      this.prisma.branch.findMany({
        where: { clanId: { in: clanIds } },
        select: { id: true },
      }),
      this.prisma.memberProfile.findMany({
        where: { clanId: { in: clanIds } },
        select: { id: true },
      }),
    ]);

    const branchIds = branches.map((b) => b.id);
    const profileIds = profiles.map((p) => p.id);

    const orConditions: Prisma.AuditLogWhereInput[] = [
      ...clanIds.flatMap<Prisma.AuditLogWhereInput>((clanId) => [
        { after: { path: ['clanId'], equals: clanId } },
        { before: { path: ['clanId'], equals: clanId } },
      ]),
      { entityType: 'CLAN', entityId: { in: clanIds } },
    ];

    if (branchIds.length > 0) {
      orConditions.push({ entityType: 'BRANCH', entityId: { in: branchIds } });
      for (const branchId of branchIds) {
        orConditions.push({ after: { path: ['branchId'], equals: branchId } });
        orConditions.push({ before: { path: ['branchId'], equals: branchId } });
      }
    }

    if (profileIds.length > 0) {
      orConditions.push({ entityType: 'MEMBER_PROFILE', entityId: { in: profileIds } });
    }

    return { OR: orConditions };
  }

  private async buildBranchScopeWhere(branchIds: string[]): Promise<Prisma.AuditLogWhereInput> {
    const profiles = await this.prisma.memberProfile.findMany({
      where: { branchId: { in: branchIds } },
      select: { id: true },
    });
    const profileIds = profiles.map((p) => p.id);

    const orConditions: Prisma.AuditLogWhereInput[] = [
      ...branchIds.flatMap<Prisma.AuditLogWhereInput>((branchId) => [
        { after: { path: ['branchId'], equals: branchId } },
        { before: { path: ['branchId'], equals: branchId } },
      ]),
      { entityType: 'BRANCH', entityId: { in: branchIds } },
    ];

    if (profileIds.length > 0) {
      orConditions.push({ entityType: 'MEMBER_PROFILE', entityId: { in: profileIds } });
    }

    return { OR: orConditions };
  }

  private async loadActorSummaryMap(actorIds: Array<string | null>) {
    const uniqueIds = Array.from(
      new Set(actorIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (uniqueIds.length === 0) {
      return new Map<string, { id: string; accountCode: string; phone: string; email: string | null }>();
    }

    const actors = await this.prisma.account.findMany({
      where: { id: { in: uniqueIds } },
      select: ACTOR_SUMMARY_SELECT,
    });

    return new Map(actors.map((a) => [a.id, a]));
  }
}
