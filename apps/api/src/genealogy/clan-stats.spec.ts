import { ForbiddenException } from '@nestjs/common';
import { MemberStatus, RoleType } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ClanService } from './clan.service';
import type { ProfileService } from './profile.service';
import type { RelationshipService } from './relationship.service';

describe('ClanService.getCurrentClanStats (PR 3B)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const memberUser: AuthUser = {
    id: 'acc-1',
    profileId: 'prof-1',
    clanId,
    profileLinks: [{ clanId, profileId: 'prof-1' }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  function makeService(overrides?: {
    statusGroups?: Array<{ status: MemberStatus; _count: { _all: number } }>;
    maxGeneration?: number | null;
    branchCount?: number;
    relationshipCount?: number;
  }) {
    const prisma = {
      memberProfile: {
        groupBy: jest.fn(async () => overrides?.statusGroups ?? []),
        aggregate: jest.fn(async () => ({ _max: { generation: overrides?.maxGeneration ?? null } })),
      },
      branch: {
        count: jest.fn(async () => overrides?.branchCount ?? 0),
      },
      relationship: {
        count: jest.fn(async () => overrides?.relationshipCount ?? 0),
      },
    };
    const service = new ClanService(
      prisma as unknown as PrismaService,
      new PolicyService(),
      {} as AuditService,
      {} as ProfileService,
      {} as RelationshipService,
    );
    return { service, prisma };
  }

  it('tổng hợp đầy đủ số hồ sơ theo trạng thái, số chi, quan hệ và đời lớn nhất', async () => {
    const { service, prisma } = makeService({
      statusGroups: [
        { status: MemberStatus.ALIVE, _count: { _all: 12 } },
        { status: MemberStatus.DECEASED, _count: { _all: 5 } },
        { status: MemberStatus.REMOVED, _count: { _all: 2 } },
      ],
      maxGeneration: 6,
      branchCount: 3,
      relationshipCount: 24,
    });

    const stats = await service.getCurrentClanStats(memberUser);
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
    expect(prisma.relationship.count).toHaveBeenCalledWith({
      where: { active: true, from: { clanId }, to: { clanId } },
    });
  });

  it('trả 0 an toàn khi chưa có dữ liệu hoặc thiếu một số nhóm trạng thái', async () => {
    const { service } = makeService({
      statusGroups: [{ status: MemberStatus.ALIVE, _count: { _all: 4 } }],
      maxGeneration: null,
      branchCount: 1,
      relationshipCount: 0,
    });

    await expect(service.getCurrentClanStats(memberUser)).resolves.toEqual({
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

  it('từ chối tài khoản chưa gắn với dòng họ', async () => {
    const { service } = makeService();
    const unlinked: AuthUser = {
      id: 'acc-unlinked',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    await expect(service.getCurrentClanStats(unlinked)).rejects.toThrow(ForbiddenException);
  });
});
