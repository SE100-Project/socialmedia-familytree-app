import { NotFoundException } from '@nestjs/common';
import { CalendarType, Gender, MemberStatus, RelationType, VisibilityScope } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProfileService } from './profile.service';

describe('ProfileService.getProfileDetail (B3-03 / UC-17, UC-18)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222222';
  const branchB = '33333333-3333-4333-8333-333333333333';
  const targetId = '44444444-4444-4444-8444-444444444444';
  const viewerProfileId = '55555555-5555-4555-8555-555555555555';

  function makeService(opts: {
    targetProfile: Record<string, unknown> | null;
    viewerBranchId: string | null;
    relationships?: unknown[];
  }) {
    const prisma = {
      memberProfile: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          if (where.id === targetId) return opts.targetProfile;
          if (where.id === viewerProfileId) {
            return { id: viewerProfileId, branchId: opts.viewerBranchId };
          }
          return null;
        }),
      },
      relationship: {
        findMany: jest.fn().mockResolvedValue(opts.relationships ?? []),
      },
    } as unknown as PrismaService;

    const audit = { log: jest.fn() } as unknown as AuditService;
    return new ProfileService(prisma, new PolicyService(), audit);
  }

  const baseTarget = {
    id: targetId,
    clanId,
    branchId: branchA,
    accountId: 'acc-owner',
    fullName: 'Nguyễn Văn An',
    gender: Gender.MALE,
    bio: 'Kỹ sư xây dựng',
    birthDate: new Date('1980-05-10T00:00:00.000Z'),
    deathDate: null,
    deathCalendar: null,
    status: MemberStatus.ALIVE,
    generation: 3,
    branch: { name: 'Chi Trưởng' },
    account: { id: 'acc-owner', phone: '0909123456' },
    privacy: {
      phoneScope: VisibilityScope.BRANCH,
      addressScope: VisibilityScope.PRIVATE,
    },
  };

  it('che SĐT với thành viên chi khác khi phoneScope = BRANCH (không trả giá trị trong JSON)', async () => {
    const service = makeService({ targetProfile: baseTarget, viewerBranchId: branchB });
    const otherBranchUser: AuthUser = {
      id: 'acc-other',
      profileId: viewerProfileId,
      clanId,
      profileLinks: [{ clanId, profileId: viewerProfileId }],
      roles: [],
    };

    const detail = await service.getProfileDetail(otherBranchUser, targetId);
    expect(detail.contact.phone.state).toBe('HIDDEN_BY_PRIVACY');
    expect(detail.contact.phone.value).toBeNull();
    expect(detail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
    expect(detail.contact.address.value).toBeNull();
  });

  it('hiển thị SĐT với thành viên cùng chi khi phoneScope = BRANCH nhưng vẫn che địa chỉ PRIVATE', async () => {
    const service = makeService({ targetProfile: baseTarget, viewerBranchId: branchA });
    const sameBranchUser: AuthUser = {
      id: 'acc-same-branch',
      profileId: viewerProfileId,
      clanId,
      profileLinks: [{ clanId, profileId: viewerProfileId }],
      roles: [],
    };

    const detail = await service.getProfileDetail(sameBranchUser, targetId);
    expect(detail.contact.phone.state).toBe('VISIBLE');
    expect(detail.contact.phone.value).toBe('0909123456');
    expect(detail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
  });

  it('che toàn bộ dữ liệu cá nhân của hồ sơ REMOVED nhưng giữ quan hệ cầu nối (BR-13)', async () => {
    const parentId = '66666666-6666-4666-8666-666666666666';
    const service = makeService({
      targetProfile: { ...baseTarget, status: MemberStatus.REMOVED },
      viewerBranchId: branchA,
      relationships: [
        {
          type: RelationType.PARENT_CHILD,
          fromId: parentId,
          toId: targetId,
          from: {
            id: parentId,
            fullName: 'Cụ Tổ',
            status: MemberStatus.DECEASED,
            generation: 2,
            branch: { name: 'Chi Trưởng' },
          },
          to: { ...baseTarget, status: MemberStatus.REMOVED },
        },
      ],
    });
    const viewer: AuthUser = {
      id: 'acc-viewer',
      profileId: viewerProfileId,
      clanId,
      profileLinks: [{ clanId, profileId: viewerProfileId }],
      roles: [],
    };

    const detail = await service.getProfileDetail(viewer, targetId);
    expect(detail.displayName).toBe('Khuyết danh');
    expect(detail.isAnonymous).toBe(true);
    expect(detail.bio).toBeNull();
    expect(detail.contact.phone.value).toBeNull();
    expect(detail.relations.parents).toHaveLength(1);
    expect(detail.relations.parents[0].displayName).toBe('Cụ Tổ');
  });

  it('sinh sự kiện ngày giỗ cho hồ sơ đã mất và trả 404 nếu khác dòng họ', async () => {
    const service = makeService({
      targetProfile: {
        ...baseTarget,
        status: MemberStatus.DECEASED,
        deathDate: new Date('2020-08-15T00:00:00.000Z'),
        deathCalendar: CalendarType.LUNAR,
      },
      viewerBranchId: branchA,
    });
    const viewer: AuthUser = {
      id: 'acc-viewer',
      profileId: viewerProfileId,
      clanId,
      profileLinks: [{ clanId, profileId: viewerProfileId }],
      roles: [],
    };

    const detail = await service.getProfileDetail(viewer, targetId);
    expect(detail.events).toHaveLength(1);
    expect(detail.events[0].dateLabel).toContain('15/08');
    expect(detail.events[0].dateLabel).toContain('Âm lịch');

    const emptyService = makeService({ targetProfile: null, viewerBranchId: branchA });
    await expect(emptyService.getProfileDetail(viewer, targetId)).rejects.toThrow(
      NotFoundException,
    );
  });
});
