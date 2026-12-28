import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  MemberStatus,
  ProfileRequestType,
  RelationType,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from '../tree/tree.repository';
import { PlacementRelation } from './genealogy.helpers';
import { ProfileUpdateRequestService } from './profile-update-request.service';
import { ProfileService } from './profile.service';
import { RelationshipService } from './relationship.service';

describe('ProfileUpdateRequestService.placeProfile Unit Tests (1.6)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const branchA = '22222222-2222-4222-8222-222222222221';
  const branchB = '22222222-2222-4222-8222-222222222222';
  const rootId = '33333333-3333-4333-8333-333333333330';
  const relativeId = '33333333-3333-4333-8333-333333333331';
  const waitingId = '33333333-3333-4333-8333-333333333332';

  const clanHeadUser: AuthUser = {
    id: 'acc-clan-head',
    profileId: rootId,
    clanId,
    profileLinks: [{ clanId, profileId: rootId }],
    roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
  };

  const branchAHeadUser: AuthUser = {
    id: 'acc-branch-a-head',
    profileId: relativeId,
    clanId,
    profileLinks: [{ clanId, profileId: relativeId }],
    roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchA }],
  };

  const regularMemberUser: AuthUser = {
    id: 'acc-member',
    profileId: relativeId,
    clanId,
    profileLinks: [{ clanId, profileId: relativeId }],
    roles: [],
  };

  function setup(opts?: {
    targetBranchId?: string | null;
    relativeBranchId?: string | null;
    targetGeneration?: number | null;
    relativeGeneration?: number | null;
    activeRelationshipCount?: number;
    connectedIds?: string[];
    connectedIdsAfter?: string[];
    rootIdBefore?: string;
    rootIdAfter?: string | null;
    branchHeads?: Array<{ id: string; accountId: string; branchId: string; status?: AccountStatus }>;
  }) {
    const now = new Date();
    const targetProfile = {
      id: waitingId,
      clanId,
      branchId: opts?.targetBranchId !== undefined ? opts.targetBranchId : branchA,
      accountId: null,
      fullName: 'Người Chờ Xếp',
      gender: Gender.MALE,
      status: MemberStatus.ALIVE,
      generation: opts?.targetGeneration !== undefined ? opts.targetGeneration : null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const relativeProfile = {
      id: relativeId,
      clanId,
      branchId: opts?.relativeBranchId !== undefined ? opts.relativeBranchId : branchA,
      accountId: 'acc-rel',
      fullName: 'Người Thân Trên Cây',
      gender: Gender.MALE,
      status: MemberStatus.ALIVE,
      generation: opts?.relativeGeneration !== undefined ? opts.relativeGeneration : 3,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const profiles = [targetProfile, relativeProfile];
    const branchHeads = opts?.branchHeads ?? [];
    const callOrder: string[] = [];

    const prismaMock: any = {
      $executeRaw: jest.fn(async () => 0),
      memberProfile: {
        findMany: jest.fn(async ({ where }: any) =>
          profiles.filter((p) => where.id.in.includes(p.id)),
        ),
        findUnique: jest.fn(async ({ where }: any) =>
          profiles.find((p) => p.id === where.id) ?? null,
        ),
        update: jest.fn(async ({ where, data }: any) => {
          callOrder.push('memberProfile.update');
          const p = profiles.find((item) => item.id === where.id)!;
          if ('generation' in data) p.generation = data.generation;
          if (data.version?.increment) p.version += data.version.increment;
          return { ...p };
        }),
      },
      relationship: {
        count: jest.fn(async () => opts?.activeRelationshipCount ?? 0),
      },
      accountProfileLink: { findFirst: jest.fn(async () => null) },
      roleAssignment: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            branchHeads.find((bh) => {
              if (where.branchId && bh.branchId !== where.branchId) return false;
              if (where.accountId?.not && bh.accountId === where.accountId.not) return false;
              if (where.account?.status && (bh.status ?? AccountStatus.ACTIVE) !== where.account.status) {
                return false;
              }
              return true;
            }) ?? null
          );
        }),
        findMany: jest.fn(async ({ where }: any) =>
          branchHeads.filter((bh) => !where.branchId || bh.branchId === where.branchId),
        ),
      },
      profileUpdateRequest: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }: any) => ({
          id: 'req-place-1',
          ...data,
          createdAt: now,
          decision: null,
          messages: [],
        })),
      },
      privacySetting: {
        findUnique: jest.fn(async () => null),
      },
      $transaction: jest.fn(async (cb: any) => cb(prismaMock)),
    };

    const auditMock = { log: jest.fn(async () => undefined) };
    let hasAppliedRelationship = false;
    const relationshipServiceMock = {
      applyCreateRelationshipInTx: jest.fn(async (_tx: any, { dto }: any) => {
        callOrder.push('applyCreateRelationshipInTx');
        hasAppliedRelationship = true;
        return {
          id: 'rel-direct-1',
          ...dto,
          startDate: null,
          active: true,
        };
      }),
      validateCreateRelationshipCandidate: jest.fn(async () => undefined),
    };
    const initialConnected = opts?.connectedIds ?? [rootId, relativeId];
    const treeRepoMock = {
      resolveClanRootProfileId: jest.fn(async () =>
        hasAppliedRelationship && opts?.rootIdAfter !== undefined ? opts.rootIdAfter : (opts?.rootIdBefore ?? rootId),
      ),
      getConnectedProfileIds: jest.fn(async () => {
        if (!hasAppliedRelationship) {
          return new Set<string>(initialConnected);
        }
        if (opts?.connectedIdsAfter !== undefined) {
          return new Set<string>(opts.connectedIdsAfter);
        }
        return initialConnected.includes(relativeId)
          ? new Set<string>([...initialConnected, waitingId])
          : new Set<string>(initialConnected);
      }),
    };
    const notificationsMock = {
      resolveApproverIds: jest.fn(async () => []),
      notifyInTx: jest.fn(async () => ({ created: 0 })),
    };

    const service = new ProfileUpdateRequestService(
      prismaMock as PrismaService,
      new PolicyService(),
      auditMock as unknown as AuditService,
      {} as ProfileService,
      relationshipServiceMock as unknown as RelationshipService,
      undefined,
      notificationsMock as unknown as NotificationService,
      treeRepoMock as unknown as TreeRepository,
    );

    return {
      service,
      auditMock,
      relationshipServiceMock,
      prismaMock,
      treeRepoMock,
      targetProfile,
      callOrder,
    };
  }

  it('từ chối thiếu lý do (400), tự nối chính mình (400), thành viên thường / Trưởng chi khác chi (403), và hồ sơ đã có vị trí (409)', async () => {
    const { service } = setup({
      targetBranchId: branchA,
      relativeBranchId: branchB,
    });

    await expect(
      service.placeProfile(clanHeadUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeId,
        reason: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.placeProfile(clanHeadUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: waitingId,
        reason: 'Lý do',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.placeProfile(regularMemberUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeId,
        reason: 'Lý do',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Trưởng chi A không quản lý được relativeId (ở chi B) -> 403
    await expect(
      service.placeProfile(branchAHeadUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeId,
        reason: 'Lý do',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Hồ sơ đã có vị trí -> 409
    const placedHarness = setup({
      connectedIds: [rootId, relativeId, waitingId],
    });
    await expect(
      placedHarness.service.placeProfile(clanHeadUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeId,
        reason: 'Đã có vị trí rồi',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('Trưởng họ nối trực tiếp (DIRECT + PLACE_PROFILE_DIRECT + br12Exception) khi không có Trưởng chi khác đủ quyền duyệt', async () => {
    // Chi A chỉ có Trưởng chi bị khóa -> không có người khác đủ quyền duyệt
    const { service, auditMock, relationshipServiceMock } = setup({
      targetBranchId: branchA,
      relativeBranchId: branchA,
      branchHeads: [
        {
          id: 'role-locked',
          accountId: 'acc-locked-bh',
          branchId: branchA,
          status: AccountStatus.LOCKED,
        },
      ],
    });

    const res = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.CHILD_OF,
      relativeProfileId: relativeId,
      reason: 'Chi chưa có Trưởng chi hoạt động',
    });

    expect(res.mode).toBe('DIRECT');
    if (res.mode !== 'DIRECT') throw new Error('Expected DIRECT');
    expect(res.placed).toBe(true);
    expect(relationshipServiceMock.applyCreateRelationshipInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        clanId,
        actorId: clanHeadUser.id,
        dto: {
          type: RelationType.PARENT_CHILD,
          fromId: relativeId,
          toId: waitingId,
        },
      }),
    );
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PLACE_PROFILE_DIRECT',
        entityId: waitingId,
        reason: 'Chi chưa có Trưởng chi hoạt động',
        after: expect.objectContaining({
          br12Exception: true,
          placed: true,
          profileId: waitingId,
          relativeProfileId: relativeId,
          relation: PlacementRelation.CHILD_OF,
        }),
      }),
    );
  });

  it('Trưởng họ tạo REQUEST khi hai hồ sơ cùng chi và chi có Trưởng chi ACTIVE khác người gọi; Trưởng chi luôn tạo REQUEST', async () => {
    const { service, relationshipServiceMock, prismaMock } = setup({
      targetBranchId: branchA,
      relativeBranchId: branchA,
      branchHeads: [
        {
          id: 'role-active-bh',
          accountId: branchAHeadUser.id,
          branchId: branchA,
          status: AccountStatus.ACTIVE,
        },
      ],
    });

    const headRes = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.SPOUSE_OF,
      relativeProfileId: relativeId,
      reason: 'Có Trưởng chi A đủ quyền duyệt',
    });

    expect(headRes).toEqual({ mode: 'REQUEST', requestId: 'req-place-1' });
    expect(relationshipServiceMock.applyCreateRelationshipInTx).not.toHaveBeenCalled();
    expect(prismaMock.profileUpdateRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: ProfileRequestType.ADD_RELATIVE,
          branchId: branchA,
          status: RequestStatus.PENDING,
        }),
      }),
    );

    // Trưởng chi A gọi placeProfile -> luôn tạo REQUEST (lên Trưởng họ duyệt theo BR-12)
    const bhRes = await service.placeProfile(branchAHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.CHILD_OF,
      relativeProfileId: relativeId,
      reason: 'Trưởng chi đề nghị nối vào cây',
    });
    expect(bhRes).toEqual({ mode: 'REQUEST', requestId: 'req-place-1' });
  });

  it('DIRECT: hồ sơ chưa có quan hệ active đặt đời theo người thân trước khi nối và tăng version', async () => {
    const { service, prismaMock, targetProfile, callOrder } = setup({
      targetBranchId: branchB,
      relativeBranchId: branchB,
      targetGeneration: 9,
      relativeGeneration: 3,
      activeRelationshipCount: 0,
    });

    const res = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.PARENT_OF,
      relativeProfileId: relativeId,
      reason: 'Đặt đời cha trước khi nối',
    });

    expect(res.mode).toBe('DIRECT');
    expect(prismaMock.memberProfile.update).toHaveBeenCalledWith({
      where: { id: waitingId },
      data: { generation: 2, version: { increment: 1 } },
    });
    expect(targetProfile.generation).toBe(2);
    expect(targetProfile.version).toBe(2);
    expect(callOrder).toEqual(['memberProfile.update', 'applyCreateRelationshipInTx']);
  });

  it('DIRECT: hồ sơ đã có quan hệ active -> chỉ điền khi đang trống (tăng version), giữ nguyên nếu đã có đời', async () => {
    // Đã có quan hệ và đời trống -> điền và tăng version
    const emptyGen = setup({
      targetBranchId: branchB,
      relativeBranchId: branchB,
      targetGeneration: null,
      relativeGeneration: 3,
      activeRelationshipCount: 1,
    });
    await emptyGen.service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.CHILD_OF,
      relativeProfileId: relativeId,
      reason: 'Điền đời còn trống',
    });
    expect(emptyGen.prismaMock.memberProfile.update).toHaveBeenCalledWith({
      where: { id: waitingId },
      data: { generation: 4, version: { increment: 1 } },
    });
    expect(emptyGen.targetProfile.version).toBe(2);

    // Đã có quan hệ và đã có đời -> giữ nguyên đời và version
    const existingGen = setup({
      targetBranchId: branchB,
      relativeBranchId: branchB,
      targetGeneration: 7,
      relativeGeneration: 3,
      activeRelationshipCount: 2,
    });
    await existingGen.service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.CHILD_OF,
      relativeProfileId: relativeId,
      reason: 'Giữ nguyên đời khi đã có quan hệ',
    });
    expect(existingGen.prismaMock.memberProfile.update).not.toHaveBeenCalled();
    expect(existingGen.targetProfile.generation).toBe(7);
    expect(existingGen.targetProfile.version).toBe(1);
  });

  it('DIRECT: người thân chưa có đời -> giữ nguyên đời cũ và không tăng version', async () => {
    const { service, prismaMock, targetProfile } = setup({
      targetBranchId: branchB,
      relativeBranchId: branchB,
      targetGeneration: 5,
      relativeGeneration: null,
      activeRelationshipCount: 0,
    });

    const res = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.CHILD_OF,
      relativeProfileId: relativeId,
      reason: 'Người thân chưa có đời',
    });

    expect(res.mode).toBe('DIRECT');
    expect(prismaMock.memberProfile.update).not.toHaveBeenCalled();
    expect(targetProfile.generation).toBe(5);
    expect(targetProfile.version).toBe(1);
  });

  it('từ chối (400) khi người thân được chọn cũng đang chờ xếp vị trí', async () => {
    const { service, relationshipServiceMock } = setup({ connectedIds: [rootId] });

    await expect(
      service.placeProfile(clanHeadUser, {
        profileId: waitingId,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeId,
        reason: 'Nối tạm với người thân chưa có vị trí',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(relationshipServiceMock.applyCreateRelationshipInTx).not.toHaveBeenCalled();
  });

  it('nối cha cho gốc cây: Trưởng họ nối trực tiếp dù chi có Trưởng chi, vì Trưởng chi không được đổi gốc', async () => {
    const { service } = setup({
      rootIdBefore: relativeId,
      branchHeads: [{ id: 'role-bh', accountId: branchAHeadUser.id, branchId: branchA }],
    });

    const res = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.PARENT_OF,
      relativeProfileId: relativeId,
      reason: 'Bổ sung đời trên Cụ Tổ',
    });
    expect(res.mode).toBe('DIRECT');
  });

  it('DIRECT: xác định lại gốc cây sau khi nối (nối cha cho gốc đổi gốc) -> placed = true và ghi AuditLog placed = true', async () => {
    const { service, auditMock, treeRepoMock } = setup({
      targetBranchId: branchB,
      relativeBranchId: branchB,
      connectedIds: [rootId, relativeId],
      rootIdAfter: waitingId,
      connectedIdsAfter: [waitingId, rootId, relativeId],
    });

    const res = await service.placeProfile(clanHeadUser, {
      profileId: waitingId,
      relation: PlacementRelation.PARENT_OF,
      relativeProfileId: relativeId,
      reason: 'Nối cha cho gốc cây hiện tại',
    });

    expect(res.mode).toBe('DIRECT');
    if (res.mode !== 'DIRECT') throw new Error('Expected DIRECT');
    expect(res.placed).toBe(true);
    expect(treeRepoMock.resolveClanRootProfileId).toHaveBeenCalledTimes(2);
    expect(treeRepoMock.getConnectedProfileIds).toHaveBeenLastCalledWith(
      clanId,
      waitingId,
      expect.anything(),
    );
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PLACE_PROFILE_DIRECT',
        entityId: waitingId,
        after: expect.objectContaining({
          placed: true,
          br12Exception: true,
        }),
      }),
    );
  });
});
