import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  AccountStatus,
  Gender,
  JoinRelationKind,
  JoinRequestKind,
  MemberStatus,
  RelationType,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  computeGenerationFromRelative,
  mapPlacementRelationToEdge,
  PlacementRelation,
  syncProfileGenerationBeforePlacementInTx,
} from '../genealogy/genealogy.helpers';
import { ProfileService } from '../genealogy/profile.service';
import { RelationshipService } from '../genealogy/relationship.service';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { TreeRepository } from '../tree/tree.repository';
import { PlacementMode } from './dto';
import { JoinService } from './join.service';

describe('JoinService Unit Tests (1.3 & 1.4)', () => {
  describe('Helpers tính đời và ánh xạ cạnh PlacementRelation', () => {
    it('tính đời đúng cho CHILD_OF, SPOUSE_OF và PARENT_OF (nhỏ hơn 1 -> null)', () => {
      expect(computeGenerationFromRelative(PlacementRelation.CHILD_OF, 3)).toBe(4);
      expect(computeGenerationFromRelative(PlacementRelation.SPOUSE_OF, 3)).toBe(3);
      expect(computeGenerationFromRelative(PlacementRelation.PARENT_OF, 3)).toBe(2);
      expect(computeGenerationFromRelative(PlacementRelation.PARENT_OF, 1)).toBeNull();
      expect(computeGenerationFromRelative(PlacementRelation.CHILD_OF, null)).toBeNull();
    });

    it('ánh xạ đúng PlacementRelation sang cạnh Relationship', () => {
      expect(mapPlacementRelationToEdge('p-new', PlacementRelation.CHILD_OF, 'p-rel')).toEqual({
        type: RelationType.PARENT_CHILD,
        fromId: 'p-rel',
        toId: 'p-new',
      });
      expect(mapPlacementRelationToEdge('p-new', PlacementRelation.PARENT_OF, 'p-rel')).toEqual({
        type: RelationType.PARENT_CHILD,
        fromId: 'p-new',
        toId: 'p-rel',
      });
      expect(mapPlacementRelationToEdge('p-new', PlacementRelation.SPOUSE_OF, 'p-rel')).toEqual({
        type: RelationType.SPOUSE,
        fromId: 'p-rel',
        toId: 'p-new',
      });
    });
  });

  describe('1.3: Khai báo quan hệ có cấu trúc và ẩn thông tin người thân với người xin', () => {
    const clanId = '11111111-1111-4111-8111-111111111111';
    const branchId = '22222222-2222-4222-8222-222222222222';
    const relativeProfileId = '33333333-3333-4333-8333-333333333333';
    const requester: AuthUser = {
      id: 'acc-req',
      accountCode: 'REQ0001',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };

    function createService() {
      const createdPayloads: Array<Record<string, unknown>> = [];
      const prismaMock: any = {
        clan: {
          findUnique: jest.fn(async () => ({
            id: clanId,
            clanCode: 'CLAN-TEST',
            branches: [{ id: branchId, name: 'Chi 1' }],
          })),
        },
        account: {
          findUnique: jest.fn(async () => ({
            id: 'acc-rel',
            accountCode: 'REL0001',
            profile: {
              id: relativeProfileId,
              clanId,
              branchId,
              fullName: 'Tên Bí Mật Không Được Lộ',
            },
            accountProfileLinks: [
              {
                clanId,
                profileId: relativeProfileId,
                clan: { id: clanId },
                profile: {
                  id: relativeProfileId,
                  branchId,
                  fullName: 'Tên Bí Mật Không Được Lộ',
                },
              },
            ],
          })),
        },
        accountProfileLink: {
          findUnique: jest.fn(async () => null),
        },
        memberProfile: {
          findUnique: jest.fn(async () => null),
        },
        joinRequest: {
          findFirst: jest.fn(async () => null),
          findMany: jest.fn(async () => [
            {
              id: 'req-1',
              requesterId: requester.id,
              kind: JoinRequestKind.BY_ACCOUNT_CODE,
              referenceCode: 'REL0001',
              declaredRelation: 'Là con của người thân (REL0001)',
              relationKind: JoinRelationKind.CHILD_OF,
              relativeName: null,
              relativeProfileId,
              targetClanId: clanId,
              targetBranchId: branchId,
              targetProfileId: relativeProfileId,
              status: RequestStatus.PENDING,
              createdAt: new Date(),
              decision: null,
            },
          ]),
          create: jest.fn(async ({ data }: any) => {
            createdPayloads.push(data);
            return {
              id: 'req-1',
              ...data,
              createdAt: new Date(),
              requester: {
                id: requester.id,
                accountCode: requester.accountCode,
                displayName: 'Người Xin',
                phone: '0900000001',
                email: null,
              },
            };
          }),
        },
        roleAssignment: {
          findFirst: jest.fn(async () => null),
          findMany: jest.fn(async () => []),
        },
        $transaction: jest.fn(async (cb: any) => cb(prismaMock)),
      };

      const notifications = {
        resolveApproverIds: jest.fn(async () => []),
        notifyInTx: jest.fn(async () => ({ created: 0 })),
      } as unknown as NotificationService;

      const service = new JoinService(
        prismaMock as PrismaService,
        { log: jest.fn() } as unknown as AuditService,
        new PolicyService(),
        {} as ProfileService,
        {} as RelationshipService,
        {} as TreeRepository,
        notifications,
      );

      return { service, createdPayloads, prismaMock };
    }

    it('BY_CLAN_CODE + CHILD_OF bắt buộc relativeName và tự ghép declaredRelation khi trống', async () => {
      const { service, createdPayloads } = createService();

      await expect(
        service.createJoinRequest(requester, {
          kind: JoinRequestKind.BY_CLAN_CODE,
          referenceCode: 'CLAN-TEST',
          relationKind: JoinRelationKind.CHILD_OF,
        }),
      ).rejects.toThrow(BadRequestException);

      const res = await service.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-TEST',
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Ông Nguyễn Văn An',
      });

      expect(createdPayloads[0]).toMatchObject({
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Ông Nguyễn Văn An',
        relativeProfileId: null,
        declaredRelation: 'Là con của Ông Nguyễn Văn An',
      });
      expect('relativeProfileId' in res.data).toBe(false);
    });

    it('BY_ACCOUNT_CODE + SPOUSE_OF tự điền relativeProfileId trong DB nhưng KHÔNG lộ tên hay relativeProfileId cho người xin', async () => {
      const { service, createdPayloads } = createService();

      const res = await service.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: 'REL0001',
        relationKind: JoinRelationKind.SPOUSE_OF,
      });

      expect(createdPayloads[0]).toMatchObject({
        relationKind: JoinRelationKind.SPOUSE_OF,
        relativeName: null,
        relativeProfileId,
        declaredRelation: 'Là vợ/chồng của người thân (REL0001)',
      });
      expect(res.data.declaredRelation).not.toContain('Tên Bí Mật');
      expect(res.data.relativeName).toBeNull();
      expect('relativeProfileId' in res.data).toBe(false);

      const myList = await service.listMyJoinRequests(requester);
      expect(myList).toHaveLength(1);
      expect('relativeProfileId' in myList[0]).toBe(false);
      expect(myList[0].declaredRelation).not.toContain('Tên Bí Mật');
    });

    it('escalateJoinRequest kiểm tra KTV (403), thiếu lý do (400), yêu cầu đã ở cấp họ (400) và quyền chi (403)', async () => {
      const { service, prismaMock } = createService();
      const techUser: AuthUser = {
        id: 'acc-tech',
        profileId: null,
        clanId,
        profileLinks: [],
        roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
      };
      const wrongBranchHead: AuthUser = {
        id: 'acc-other-bh',
        profileId: 'p-bh',
        clanId,
        profileLinks: [{ clanId, profileId: 'p-bh' }],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: 'other-branch' }],
      };

      await expect(
        service.escalateJoinRequest(techUser, 'req-1', { reason: 'Lý do' }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.escalateJoinRequest(wrongBranchHead, 'req-1', { reason: '   ' }),
      ).rejects.toThrow(BadRequestException);

      prismaMock.joinRequest.findUnique = jest.fn(async () => ({
        id: 'req-1',
        requesterId: requester.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-TEST',
        targetClanId: clanId,
        targetBranchId: branchId,
        status: RequestStatus.PENDING,
      }));
      prismaMock.$executeRaw = jest.fn();

      await expect(
        service.escalateJoinRequest(wrongBranchHead, 'req-1', { reason: 'Chuyển cấp' }),
      ).rejects.toThrow(ForbiddenException);

      // Đã ở cấp Trưởng họ (targetBranchId = null) -> 400
      prismaMock.joinRequest.findUnique = jest.fn(async () => ({
        id: 'req-1',
        requesterId: requester.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-TEST',
        targetClanId: clanId,
        targetBranchId: null,
        status: RequestStatus.PENDING,
      }));
      const clanHead: AuthUser = {
        id: 'acc-ch',
        profileId: 'p-ch',
        clanId,
        profileLinks: [{ clanId, profileId: 'p-ch' }],
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      };
      await expect(
        service.escalateJoinRequest(clanHead, 'req-1', { reason: 'Đã cấp họ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('chuyển cấp xong thì Trưởng chi duyệt hay từ chối bằng phạm vi cũ đều lỗi 409 và yêu cầu vẫn PENDING', async () => {
      const branchHead: AuthUser = {
        id: 'acc-bh',
        profileId: 'p-bh',
        clanId,
        profileLinks: [{ clanId, profileId: 'p-bh' }],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId }],
      };

      const reqRow = {
        id: 'req-stale-scope',
        requesterId: requester.id,
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: 'CLAN-TEST',
        targetClanId: clanId,
        targetBranchId: branchId as string | null,
        targetProfileId: null,
        status: RequestStatus.PENDING,
        requester: { id: requester.id, status: AccountStatus.ACTIVE },
      };

      let escalateBeforeTx = false;
      const updateManyCalls: Array<Record<string, unknown>> = [];

      const prismaMock: any = {
        $executeRaw: jest.fn(async () => 0),
        $queryRaw: jest.fn(async () => [{ id: requester.id }]),
        joinRequest: {
          findUnique: jest.fn(async () => ({ ...reqRow })),
          updateMany: jest.fn(async ({ where, data }: any) => {
            updateManyCalls.push(where);
            const matches =
              reqRow.id === where.id &&
              reqRow.status === where.status &&
              reqRow.targetClanId === where.targetClanId &&
              reqRow.targetBranchId === where.targetBranchId;
            if (!matches) {
              return { count: 0 };
            }
            if (data.status) reqRow.status = data.status;
            return { count: 1 };
          }),
        },
        approvalDecision: { create: jest.fn() },
        $transaction: jest.fn(async (cb: any) => {
          if (escalateBeforeTx) {
            // Mô phỏng yêu cầu vừa được chuyển lên Trưởng họ ngay sau khi đọc phạm vi ngoài tx
            reqRow.targetBranchId = null;
          }
          return cb(prismaMock);
        }),
      };

      const service = new JoinService(
        prismaMock as PrismaService,
        { log: jest.fn() } as unknown as AuditService,
        new PolicyService(),
        {} as ProfileService,
        {} as RelationshipService,
        {} as TreeRepository,
        {
          resolveApproverIds: jest.fn(async () => []),
          notifyInTx: jest.fn(async () => ({ created: 0 })),
        } as unknown as NotificationService,
      );

      // 1. approveJoinRequest với phạm vi cũ sau khi đã chuyển cấp -> 409, yêu cầu vẫn PENDING
      escalateBeforeTx = true;
      await expect(
        service.approveJoinRequest(branchHead, reqRow.id, {
          newProfileData: {
            fullName: 'Người Xin Mới',
            gender: Gender.MALE,
            branchId,
          },
          placement: { mode: PlacementMode.UNDETERMINED },
        }),
      ).rejects.toThrow(ConflictException);
      expect(reqRow.status).toBe(RequestStatus.PENDING);
      expect(reqRow.targetBranchId).toBeNull();
      expect(updateManyCalls[0]).toEqual({
        id: reqRow.id,
        status: RequestStatus.PENDING,
        targetClanId: clanId,
        targetBranchId: branchId,
      });

      // 2. rejectJoinRequest với phạm vi cũ sau khi đã chuyển cấp -> 409, yêu cầu vẫn PENDING
      reqRow.targetBranchId = branchId;
      escalateBeforeTx = true;
      await expect(
        service.rejectJoinRequest(branchHead, reqRow.id, {
          reason: 'Từ chối theo phạm vi cũ',
        }),
      ).rejects.toThrow(ConflictException);
      expect(reqRow.status).toBe(RequestStatus.PENDING);
      expect(reqRow.targetBranchId).toBeNull();
      expect(updateManyCalls[1]).toEqual({
        id: reqRow.id,
        status: RequestStatus.PENDING,
        targetClanId: clanId,
        targetBranchId: branchId,
      });
      expect(prismaMock.approvalDecision.create).not.toHaveBeenCalled();
    });

    it('syncProfileGenerationBeforePlacementInTx: tăng version khi đổi đời và giữ nguyên đời cũ khi người thân chưa có đời', async () => {
      const updateMock = jest.fn(async () => ({}));
      const countMock = jest.fn(async () => 0);
      const txMock: any = {
        relationship: { count: countMock },
        memberProfile: { update: updateMock },
      };

      // Người thân chưa có đời -> giữ nguyên đời cũ, không gọi update
      const kept = await syncProfileGenerationBeforePlacementInTx(txMock, {
        profileId: 'p-1',
        currentGeneration: 5,
        relation: PlacementRelation.CHILD_OF,
        relativeGeneration: null,
      });
      expect(kept).toBe(5);
      expect(countMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();

      // Chưa có quan hệ active -> cập nhật theo người thân và tăng version
      const updated = await syncProfileGenerationBeforePlacementInTx(txMock, {
        profileId: 'p-1',
        currentGeneration: 5,
        relation: PlacementRelation.CHILD_OF,
        relativeGeneration: 2,
      });
      expect(updated).toBe(3);
      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'p-1' },
        data: { generation: 3, version: { increment: 1 } },
      });

      // Đã có quan hệ active và đã có đời -> giữ nguyên
      updateMock.mockClear();
      countMock.mockResolvedValueOnce(1);
      const preserved = await syncProfileGenerationBeforePlacementInTx(txMock, {
        profileId: 'p-1',
        currentGeneration: 5,
        relation: PlacementRelation.CHILD_OF,
        relativeGeneration: 2,
      });
      expect(preserved).toBe(5);
      expect(updateMock).not.toHaveBeenCalled();

      // Đã có quan hệ active nhưng đời đang trống -> điền đời và tăng version
      countMock.mockResolvedValueOnce(1);
      const filled = await syncProfileGenerationBeforePlacementInTx(txMock, {
        profileId: 'p-1',
        currentGeneration: null,
        relation: PlacementRelation.SPOUSE_OF,
        relativeGeneration: 4,
      });
      expect(filled).toBe(4);
      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'p-1' },
        data: { generation: 4, version: { increment: 1 } },
      });
    });
  });
});
