import { ForbiddenException } from '@nestjs/common';
import { MemberStatus, RoleType } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ClanService } from './clan.service';
import { ClansController } from './genealogy.controller';
import type { ProfileService } from './profile.service';
import type { RelationshipService } from './relationship.service';
import type { SuccessionService } from './succession.service';

describe('ClanService.getCurrentClanStats & ClansController (PR 3B)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const clanHeadUser: AuthUser = {
    id: 'acc-1',
    profileId: 'prof-1',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-1' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };
  const regularMemberUser: AuthUser = {
    id: 'acc-2',
    profileId: 'prof-2',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-2' }],
    roles: [],
  };
  const techSupportUser: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  function makeService(overrides?: {
    statusGroups?: Array<{
      status: MemberStatus;
      _count: { _all: number };
      _max: { generation: number | null };
    }>;
    branchCount?: number;
    relationshipCount?: number;
  }) {
    const prisma = {
      memberProfile: {
        groupBy: jest.fn(async () => overrides?.statusGroups ?? []),
        findMany: jest.fn(),
      },
      branch: {
        count: jest.fn(async () => overrides?.branchCount ?? 0),
        findMany: jest.fn(),
      },
      relationship: {
        count: jest.fn(async () => overrides?.relationshipCount ?? 0),
        findMany: jest.fn(),
      },
    };
    const service = new ClanService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      {} as AuditService,
      {} as ProfileService,
      {} as RelationshipService,
    );
    const controller = new ClansController(service, {} as SuccessionService);
    return { service, controller, prisma };
  }

  it('tổng hợp đầy đủ số hồ sơ theo trạng thái, số chi, quan hệ và đời lớn nhất bằng 1 lần groupBy không tải bản ghi vào RAM', async () => {
    const { service, controller, prisma } = makeService({
      statusGroups: [
        { status: MemberStatus.ALIVE, _count: { _all: 12 }, _max: { generation: 6 } },
        { status: MemberStatus.DECEASED, _count: { _all: 5 }, _max: { generation: 4 } },
        { status: MemberStatus.REMOVED, _count: { _all: 2 }, _max: { generation: 3 } },
      ],
      branchCount: 3,
      relationshipCount: 24,
    });

    const stats = await controller.getCurrentClanStats(clanHeadUser);
    expect(stats).toEqual({
      clanId,
      totalProfiles: 19,
      aliveCount: 12,
      deceasedCount: 5,
      removedCount: 2,
      branchCount: 3,
      relationshipCount: 24,
      maxGeneration: 6,
    });
    expect(prisma.memberProfile.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.memberProfile.groupBy).toHaveBeenCalledWith({
      by: ['status'],
      where: { clanId },
      _count: { _all: true },
      _max: { generation: true },
    });
    expect(prisma.relationship.count).toHaveBeenCalledWith({
      where: { active: true, from: { clanId }, to: { clanId } },
    });
    expect(prisma.memberProfile.findMany).not.toHaveBeenCalled();
    expect(prisma.branch.findMany).not.toHaveBeenCalled();
    expect(prisma.relationship.findMany).not.toHaveBeenCalled();

    // Thành viên thường đã liên kết hồ sơ cùng họ cũng được phép xem thống kê dòng họ
    await expect(service.getCurrentClanStats(regularMemberUser)).resolves.toEqual(stats);
  });

  it('trả 0 an toàn khi chưa có dữ liệu hoặc thiếu một số nhóm trạng thái / generation null', async () => {
    const { service } = makeService({
      statusGroups: [
        { status: MemberStatus.ALIVE, _count: { _all: 4 }, _max: { generation: null } },
      ],
      branchCount: 1,
      relationshipCount: 0,
    });

    await expect(service.getCurrentClanStats(clanHeadUser)).resolves.toEqual({
      clanId,
      totalProfiles: 4,
      aliveCount: 4,
      deceasedCount: 0,
      removedCount: 0,
      branchCount: 1,
      relationshipCount: 0,
      maxGeneration: 0,
    });
  });

  it('từ chối tài khoản chưa gắn với dòng họ và Kỹ thuật viên chưa liên kết hồ sơ (403)', async () => {
    const { service, prisma } = makeService();
    const unlinked: AuthUser = {
      id: 'acc-unlinked',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    await expect(service.getCurrentClanStats(unlinked)).rejects.toThrow(ForbiddenException);
    await expect(service.getCurrentClanStats(techSupportUser)).rejects.toThrow(ForbiddenException);
    expect(prisma.memberProfile.groupBy).not.toHaveBeenCalled();
  });
});
