import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Gender, MemberStatus, RelationType, RoleType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from './tree.repository';
import { TreeService } from './tree.service';

describe('TreeService (B3-02 / UC-16)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchId = '22222222-2222-4222-8222-222222222222';
  const rootId = '33333333-3333-4333-8333-333333333333';
  const spouseId = '44444444-4444-4444-8444-444444444444';
  const childId = '55555555-5555-4555-8555-555555555555';

  const memberUser: AuthUser = {
    id: 'acc-1',
    profileId: rootId,
    clanId,
    profileLinks: [{ clanId, profileId: rootId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const unlinkedUser: AuthUser = {
    id: 'acc-unlinked',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  function createService(overrides?: {
    profiles?: unknown[];
    relationships?: unknown[];
    branches?: unknown[];
    findUniqueProfile?: unknown;
  }) {
    const prisma = {
      memberProfile: {
        findMany: jest.fn().mockResolvedValue(overrides?.profiles ?? []),
        findUnique: jest.fn().mockResolvedValue(overrides?.findUniqueProfile ?? null),
      },
      relationship: {
        findMany: jest.fn().mockResolvedValue(overrides?.relationships ?? []),
      },
      branch: {
        findMany: jest.fn().mockResolvedValue(overrides?.branches ?? []),
      },
    } as unknown as PrismaService;

    const treeRepo = {
      getDescendants: jest.fn().mockResolvedValue([]),
    } as unknown as TreeRepository;

    const service = new TreeService(prisma, new PolicyService(), treeRepo);
    return { service, prisma, treeRepo };
  }

  it('trả về 200 với root = null khi dòng họ chưa có hồ sơ', async () => {
    const { service } = createService({ profiles: [], relationships: [], branches: [] });
    const res = await service.getTreeRoot(memberUser, { depth: 2 });

    expect(res.clanId).toBe(clanId);
    expect(res.totalProfiles).toBe(0);
    expect(res.root).toBeNull();
    expect(res.childrenByFamilyId).toEqual({});
  });

  it('chặn tài khoản chưa liên kết hồ sơ (403)', async () => {
    const { service } = createService();
    await expect(service.getTreeRoot(unlinkedUser, { depth: 2 })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('gộp vợ/chồng cùng hàng và che hồ sơ REMOVED thành Khuyết danh (BR-13)', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const profiles = [
      {
        id: rootId,
        clanId,
        branchId: null,
        accountId: 'acc-1',
        fullName: 'Cụ Tổ Nguyễn',
        gender: Gender.MALE,
        birthDate: new Date('1910-01-01T00:00:00.000Z'),
        deathDate: new Date('1985-01-01T00:00:00.000Z'),
        deathCalendar: 'LUNAR',
        status: MemberStatus.DECEASED,
        generation: 1,
        createdAt: now,
      },
      {
        id: spouseId,
        clanId,
        branchId: null,
        accountId: null,
        fullName: 'Cụ Bà Trần',
        gender: Gender.FEMALE,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.DECEASED,
        generation: 1,
        createdAt: now,
      },
      {
        id: childId,
        clanId,
        branchId,
        accountId: 'acc-removed',
        fullName: 'Người Bị Xóa Mềm',
        gender: Gender.MALE,
        birthDate: new Date('1940-01-01T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.REMOVED,
        generation: 2,
        createdAt: now,
      },
    ];
    const relationships = [
      { type: RelationType.SPOUSE, fromId: rootId, toId: spouseId },
      { type: RelationType.PARENT_CHILD, fromId: rootId, toId: childId },
    ];
    const branches = [{ id: branchId, name: 'Chi Trưởng' }];

    const { service } = createService({ profiles, relationships, branches });
    const res = await service.getTreeRoot(memberUser, { depth: 2 });

    expect(res.root).not.toBeNull();
    expect(res.root!.members).toHaveLength(2);
    expect(res.root!.members[0].displayName).toBe('Cụ Tổ Nguyễn');
    expect(res.root!.members[1].isSpouse).toBe(true);
    expect(res.root!.childCount).toBe(1);

    const children = res.childrenByFamilyId[rootId];
    expect(children).toHaveLength(1);
    expect(children[0].members[0].displayName).toBe('Khuyết danh');
    expect(children[0].members[0].isAnonymous).toBe(true);
    expect(children[0].members[0].birthYear).toBeNull();
  });

  it('getTreeChildren báo 404 nếu hồ sơ không tồn tại hoặc khác dòng họ', async () => {
    const { service } = createService({ findUniqueProfile: null });
    await expect(service.getTreeChildren(memberUser, childId)).rejects.toThrow(NotFoundException);
  });
});
