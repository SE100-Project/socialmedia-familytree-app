import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccountStatus,
  Gender,
  JoinRelationKind,
  JoinRequestKind,
  MemberStatus,
  PrismaClient,
  ProfileRequestType,
  RelationType,
  RequestStatus,
  RoleType,
} from '@prisma/client';
import { AuditModule } from '../audit/audit.module';
import { AuthUser } from '../auth/auth.guard';
import { BranchService } from '../genealogy/branch.service';
import { ClanService } from '../genealogy/clan.service';
import { CreatorRelationToAncestor } from '../genealogy/dto';
import { PlacementRelation } from '../genealogy/genealogy.helpers';
import { GenealogyModule } from '../genealogy/genealogy.module';
import { ProfileUpdateRequestService } from '../genealogy/profile-update-request.service';
import { ProfileService } from '../genealogy/profile.service';
import { RelationshipService } from '../genealogy/relationship.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NOTIFICATION_TYPES } from '../notifications/notification.types';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { TreeModule } from '../tree/tree.module';
import { TreeService } from '../tree/tree.service';
import { CreateJoinRequestDto, PlacementMode } from './dto';
import { JoinModule } from './join.module';
import { JoinService } from './join.service';

const describePg = process.env.DATABASE_URL ? describe : describe.skip;

function buildIsolatedDatabaseUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set('schema', schemaName);
  return parsed.toString();
}

describePg('Join & Tree Placement PostgreSQL Integration (P1–P13)', () => {
  const apiRoot = path.resolve(__dirname, '../..');
  const prismaCliPath = require.resolve('prisma/build/index.js', { paths: [apiRoot] });
  const baseUrl = process.env.DATABASE_URL!;

  async function createIsolatedHarness(prefix: string) {
    const schemaName = `test_${prefix}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const isolatedUrl = buildIsolatedDatabaseUrl(baseUrl, schemaName);

    execFileSync(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: isolatedUrl },
      stdio: 'pipe',
    });

    const prisma = new PrismaClient({
      datasources: { db: { url: isolatedUrl } },
    });
    await prisma.$connect();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [() => ({ JWT_ACCESS_SECRET: 'pg-join-tree-placement-secret-123456' })],
        }),
        PrismaModule,
        AuditModule,
        NotificationsModule,
        TreeModule,
        GenealogyModule,
        JoinModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    return {
      schemaName,
      prisma,
      moduleRef,
      clanService: moduleRef.get(ClanService),
      branchService: moduleRef.get(BranchService),
      profileService: moduleRef.get(ProfileService),
      relationshipService: moduleRef.get(RelationshipService),
      updateRequestService: moduleRef.get(ProfileUpdateRequestService),
      joinService: moduleRef.get(JoinService),
      treeService: moduleRef.get(TreeService),
      async cleanup() {
        await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await prisma.$disconnect();
        await moduleRef.close();
      },
    };
  }

  let accCounter = 1;
  async function createAccount(prisma: PrismaClient, prefix: string): Promise<AuthUser> {
    const seq = accCounter++;
    const code = `${prefix}${String(seq).padStart(4, '0')}`.toUpperCase().slice(0, 10);
    const phone = `09${String(10000000 + seq * 137 + Math.floor(Math.random() * 50)).slice(0, 8)}`;
    const acc = await prisma.account.create({
      data: {
        accountCode: code,
        displayName: `Người dùng ${code}`,
        phone,
        email: `${code.toLowerCase()}_${randomUUID().slice(0, 6)}@giapha.local`,
        passwordHash: 'hash',
        status: AccountStatus.ACTIVE,
      },
    });
    return {
      id: acc.id,
      accountCode: acc.accountCode,
      phone: acc.phone,
      status: AccountStatus.ACTIVE,
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
  }

  it('P1: Khởi tạo dòng họ với CHILD -> cây hiện cả Cụ Tổ và người khởi tạo, unconnectedCount = 0', async () => {
    const h = await createIsolatedHarness('p1');
    try {
      const founder = await createAccount(h.prisma, 'P1F');
      const init = await h.clanService.createClan(founder, {
        name: 'Dòng họ P1',
        clanCode: 'CLAN-P1',
        ancestor: { fullName: 'Cụ Tổ P1', gender: Gender.MALE },
        creator: {
          fullName: 'Con Trực Tiếp P1',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.CHILD,
        },
      });

      expect(init.clan.rootProfileId).toBe(init.ancestorProfile.id);
      expect(init.creatorProfile.generation).toBe(2);

      const clanHead: AuthUser = {
        ...founder,
        profileId: init.creatorProfile.id,
        clanId: init.clan.id,
        profileLinks: [{ clanId: init.clan.id, profileId: init.creatorProfile.id }],
        roles: [{ type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null }],
      };

      const tree = await h.treeService.getTreeRoot(clanHead, { depth: 3 });
      expect(tree.rootId).toBe(init.ancestorProfile.id);
      expect(tree.nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([init.ancestorProfile.id, init.creatorProfile.id]),
      );
      expect(tree.unconnectedCount).toBe(0);
      expect(tree.connectedProfiles).toBe(2);
      expect(tree.viewerPlacement).toBe('PLACED');
    } finally {
      await h.cleanup();
    }
  }, 60_000);

  it('P2: Khởi tạo DESCENDANT qua 2 đời giữa -> đủ chuỗi 4 đời, đời 1–4 đúng', async () => {
    const h = await createIsolatedHarness('p2');
    try {
      const founder = await createAccount(h.prisma, 'P2F');
      const init = await h.clanService.createClan(founder, {
        name: 'Dòng họ P2',
        clanCode: 'CLAN-P2',
        ancestor: { fullName: 'Cụ Tổ Đời 1', gender: Gender.MALE },
        creator: {
          fullName: 'Trưởng Họ Đời 4',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.DESCENDANT,
          intermediates: [
            { fullName: 'Ông Đời 2', gender: Gender.MALE, status: MemberStatus.DECEASED },
            { fullName: 'Cha Đời 3', gender: Gender.MALE, status: MemberStatus.ALIVE },
          ],
        },
      });

      expect(init.clan.rootProfileId).toBe(init.ancestorProfile.id);
      expect(init.ancestorProfile.generation).toBe(1);
      expect(init.intermediateProfiles).toHaveLength(2);
      expect(init.intermediateProfiles![0].generation).toBe(2);
      expect(init.intermediateProfiles![1].generation).toBe(3);
      expect(init.creatorProfile.generation).toBe(4);

      const clanHead: AuthUser = {
        ...founder,
        profileId: init.creatorProfile.id,
        clanId: init.clan.id,
        profileLinks: [{ clanId: init.clan.id, profileId: init.creatorProfile.id }],
        roles: [{ type: RoleType.CLAN_HEAD, clanId: init.clan.id, branchId: null }],
      };

      const tree = await h.treeService.getTreeRoot(clanHead, { depth: 5 });
      expect(tree.nodes).toHaveLength(4);
      expect(tree.edges).toHaveLength(3);
      expect(tree.unconnectedCount).toBe(0);
      expect(tree.connectedProfiles).toBe(4);
      const genById = new Map(tree.nodes.map((n) => [n.id, n.data.generation]));
      expect(genById.get(init.ancestorProfile.id)).toBe(1);
      expect(genById.get(init.intermediateProfiles![0].id)).toBe(2);
      expect(genById.get(init.intermediateProfiles![1].id)).toBe(3);
      expect(genById.get(init.creatorProfile.id)).toBe(4);
    } finally {
      await h.cleanup();
    }
  }, 60_000);

  it('Vòng 2 (#3): Khởi tạo với UNKNOWN không gửi generation -> creatorProfile.generation là null', async () => {
    const h = await createIsolatedHarness('unk_null');
    try {
      const founder = await createAccount(h.prisma, 'UNK');
      const init = await h.clanService.createClan(founder, {
        name: 'Dòng họ UNKNOWN',
        clanCode: 'CLAN-UNK-PG',
        ancestor: { fullName: 'Cụ Tổ UNKNOWN', gender: Gender.MALE },
        creator: {
          fullName: 'Người Khởi Tạo Chưa Rõ Đời',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.UNKNOWN,
        },
      });

      expect(init.clan.rootProfileId).toBe(init.ancestorProfile.id);
      expect(init.creatorProfile.generation).toBeNull();
      const persisted = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: init.creatorProfile.id },
      });
      expect(persisted.generation).toBeNull();
    } finally {
      await h.cleanup();
    }
  }, 60_000);

  describe('Kịch bản P3–P12 trên một dòng họ PostgreSQL cô lập', () => {
    let h: Awaited<ReturnType<typeof createIsolatedHarness>>;
    let clanId: string;
    let clanCode: string;
    let ancestorId: string;
    let clanHead: AuthUser;
    let branchAId: string;
    let branchBId: string;
    let branchAHead: AuthUser;
    let branchBRelativeId: string;

    beforeAll(async () => {
      h = await createIsolatedHarness('p3_p12');
      const founder = await createAccount(h.prisma, 'HEAD');
      const init = await h.clanService.createClan(founder, {
        name: 'Dòng họ Kiểm Thử Tổng Hợp',
        clanCode: 'CLAN-MAIN-PG',
        ancestor: { fullName: 'Cụ Tổ Chính', gender: Gender.MALE },
        creator: {
          fullName: 'Trưởng Họ Chính',
          gender: Gender.MALE,
          relationToAncestor: CreatorRelationToAncestor.CHILD,
        },
      });
      clanId = init.clan.id;
      clanCode = init.clan.clanCode;
      ancestorId = init.ancestorProfile.id;
      clanHead = {
        ...founder,
        profileId: init.creatorProfile.id,
        clanId,
        profileLinks: [{ clanId, profileId: init.creatorProfile.id }],
        roles: [{ type: RoleType.CLAN_HEAD, clanId, branchId: null }],
      };

      const branchA = await h.branchService.createBranch(clanHead, { name: 'Chi A' });
      const branchB = await h.branchService.createBranch(clanHead, { name: 'Chi B' });
      branchAId = branchA.id;
      branchBId = branchB.id;

      // Tạo hồ sơ & bổ nhiệm Trưởng chi A (được nối làm con của Trưởng họ -> đời 3)
      const bhAcc = await createAccount(h.prisma, 'BHA');
      const bhProfile = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        accountId: bhAcc.id,
        fullName: 'Trưởng Chi A',
        gender: Gender.MALE,
        generation: 3,
        status: MemberStatus.ALIVE,
      });
      await h.prisma.accountProfileLink.create({
        data: { accountId: bhAcc.id, clanId, profileId: bhProfile.id },
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: clanHead.profileId!,
        toId: bhProfile.id,
      });
      await h.branchService.updateBranch(clanHead, branchAId, {
        branchHeadProfileId: bhProfile.id,
      });
      branchAHead = {
        ...bhAcc,
        profileId: bhProfile.id,
        clanId,
        profileLinks: [{ clanId, profileId: bhProfile.id }],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId: branchAId }],
      };

      // Hồ sơ người thân ở Chi B (nối làm con Cụ Tổ -> đời 2, trên cây)
      const bRel = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Người Thân Chi B',
        gender: Gender.MALE,
        generation: 2,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: ancestorId,
        toId: bRel.id,
      });
      branchBRelativeId = bRel.id;
    }, 60_000);

    afterAll(async () => {
      if (h) await h.cleanup();
    });

    it('P3: Duyệt hồ sơ mới, CONNECT CHILD_OF Trưởng họ -> có trên cây ngay, đúng cha, đúng đời; gốc vẫn là Cụ Tổ', async () => {
      const reqAcc = await createAccount(h.prisma, 'P3U');
      const created = await h.joinService.createJoinRequest(reqAcc, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: clanHead.accountCode!,
        relationKind: JoinRelationKind.CHILD_OF,
      });

      const approved = await h.joinService.approveJoinRequest(clanHead, created.data.id, {
        newProfileData: {
          fullName: 'Con Trưởng Họ P3',
          gender: Gender.MALE,
          generation: 99, // bị bỏ qua khi CONNECT -> tính từ Trưởng họ (đời 2) thành đời 3
          branchId: branchAId,
        },
        placement: {
          mode: PlacementMode.CONNECT,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: clanHead.profileId!,
        },
      });

      expect(approved.success).toBe(true);
      expect(approved.placed).toBe(true);
      expect(approved.placement).toMatchObject({
        mode: PlacementMode.CONNECT,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: clanHead.profileId!,
      });

      const newProfile = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: approved.profileId },
      });
      expect(newProfile.generation).toBe(3);

      const clanAfter = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      expect(clanAfter.rootProfileId).toBe(ancestorId);

      const tree = await h.treeService.getTreeRoot(clanHead, { depth: 4 });
      expect(tree.rootId).toBe(ancestorId);
      expect(tree.nodes.some((n) => n.id === approved.profileId)).toBe(true);
      expect(tree.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: RelationType.PARENT_CHILD,
            source: clanHead.profileId!,
            target: approved.profileId,
          }),
        ]),
      );
    });

    it('P4: CONNECT tạo vòng tổ tiên hoặc quan hệ trùng -> lỗi, yêu cầu vẫn PENDING, số hồ sơ không đổi, chưa liên kết tài khoản', async () => {
      // Tạo cụm rời A -> B (chưa nối gốc)
      const profA = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        fullName: 'Cụm P4 Cha A',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });
      const profB = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        fullName: 'Cụm P4 Con B',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: profA.id,
        toId: profB.id,
      });

      const reqAcc = await createAccount(h.prisma, 'P4U');
      const created = await h.joinService.createJoinRequest(reqAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Kiểm thử rollback P4',
      });

      const profileCountBefore = await h.prisma.memberProfile.count({ where: { clanId } });

      // 1. Tạo vòng tổ tiên: duyệt vào profA và nối CHILD_OF profB (tạo B -> A trong khi đã có A -> B)
      await expect(
        h.joinService.approveJoinRequest(clanHead, created.data.id, {
          profileId: profA.id,
          placement: {
            mode: PlacementMode.CONNECT,
            relation: PlacementRelation.CHILD_OF,
            relativeProfileId: profB.id,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      // 2. Tạo quan hệ trùng: duyệt vào profB và nối lại CHILD_OF profA (đã có A -> B)
      await expect(
        h.joinService.approveJoinRequest(clanHead, created.data.id, {
          profileId: profB.id,
          placement: {
            mode: PlacementMode.CONNECT,
            relation: PlacementRelation.CHILD_OF,
            relativeProfileId: profA.id,
          },
        }),
      ).rejects.toThrow(ConflictException);

      const reqAfter = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: created.data.id },
      });
      expect(reqAfter.status).toBe(RequestStatus.PENDING);
      expect(await h.prisma.memberProfile.count({ where: { clanId } })).toBe(profileCountBefore);
      expect(
        await h.prisma.accountProfileLink.findUnique({
          where: { accountId_clanId: { accountId: reqAcc.id, clanId } },
        }),
      ).toBeNull();
      expect((await h.prisma.memberProfile.findUniqueOrThrow({ where: { id: profA.id } })).accountId).toBeNull();
      expect((await h.prisma.memberProfile.findUniqueOrThrow({ where: { id: profB.id } })).accountId).toBeNull();
    });

    it('P5: UNDETERMINED -> gia nhập được, viewerPlacement = WAITING, có trong /tree/unplaced', async () => {
      const reqAcc = await createAccount(h.prisma, 'P5U');
      const created = await h.joinService.createJoinRequest(reqAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Chưa xác định nhánh cụ thể',
      });

      const approved = await h.joinService.approveJoinRequest(branchAHead, created.data.id, {
        newProfileData: {
          fullName: 'Thành Viên Chờ P5',
          gender: Gender.FEMALE,
          branchId: branchAId,
        },
        placement: { mode: PlacementMode.UNDETERMINED },
      });

      expect(approved.placed).toBe(false);
      expect(approved.placement).toEqual({ mode: PlacementMode.UNDETERMINED });
      expect(approved.message).toContain('chờ xếp vị trí');

      const joinedUser: AuthUser = {
        ...reqAcc,
        profileId: approved.profileId,
        clanId,
        profileLinks: [{ clanId, profileId: approved.profileId }],
        roles: [],
      };
      const treeForJoined = await h.treeService.getTreeRoot(joinedUser, { depth: 3 });
      expect(treeForJoined.viewerPlacement).toBe('WAITING');

      const unplacedForHead = await h.treeService.getUnplacedProfiles(clanHead, { limit: 50 });
      const found = unplacedForHead.items.find((i) => i.id === approved.profileId);
      expect(found).toEqual({
        id: approved.profileId,
        fullName: 'Thành Viên Chờ P5',
        gender: Gender.FEMALE,
        generation: null,
        branchId: branchAId,
        branchName: 'Chi A',
        hasAccount: true,
      });
    });

    it('P6: Thiếu placement -> 400; riêng hồ sơ có sẵn đã có vị trí thì duyệt được', async () => {
      const reqAcc1 = await createAccount(h.prisma, 'P6A');
      const req1 = await h.joinService.createJoinRequest(reqAcc1, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Xin duyệt thiếu placement',
      });

      // Tạo hồ sơ mới mà thiếu placement -> 400
      await expect(
        h.joinService.approveJoinRequest(clanHead, req1.data.id, {
          newProfileData: { fullName: 'Thiếu Placement', gender: Gender.MALE },
        }),
      ).rejects.toThrow(BadRequestException);

      // Hồ sơ có sẵn đã có vị trí trên cây (branchBRelativeId nối sẵn với Cụ Tổ) -> duyệt được không cần placement
      const approvedPlaced = await h.joinService.approveJoinRequest(clanHead, req1.data.id, {
        profileId: branchBRelativeId,
      });
      expect(approvedPlaced.success).toBe(true);
      expect(approvedPlaced.placed).toBe(true);
      expect(approvedPlaced.placement).toBeNull();
    });

    it('P7: Trưởng chi chọn người thân chi khác -> 403; chuyển cấp xong Trưởng họ duyệt được', async () => {
      const reqAcc = await createAccount(h.prisma, 'P7U');
      const created = await h.joinService.createJoinRequest(reqAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Người Thân Chi B',
      });

      // Trưởng chi A cố duyệt CONNECT tới người thân thuộc Chi B -> 403 hướng dẫn chuyển lên Trưởng họ
      await expect(
        h.joinService.approveJoinRequest(branchAHead, created.data.id, {
          newProfileData: {
            fullName: 'Con Người Thân Chi B',
            gender: Gender.MALE,
            branchId: branchAId,
          },
          placement: {
            mode: PlacementMode.CONNECT,
            relation: PlacementRelation.CHILD_OF,
            relativeProfileId: branchBRelativeId,
          },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Trưởng chi A chuyển cấp lên Trưởng họ
      const escalated = await h.joinService.escalateJoinRequest(branchAHead, created.data.id, {
        reason: 'Người thân thuộc Chi B, chuyển lên Trưởng họ xử lý',
      });
      expect(escalated.success).toBe(true);
      expect(escalated.data.targetBranchId).toBeNull();
      expect(escalated.routing.routedToRole).toBe(RoleType.CLAN_HEAD);

      const notif = await h.prisma.notification.findFirst({
        where: {
          accountId: clanHead.id,
          type: NOTIFICATION_TYPES.JOIN_REQUEST_ESCALATED,
          refId: created.data.id,
        },
      });
      expect(notif).not.toBeNull();

      // Trưởng họ duyệt thành công và nối vào người thân Chi B
      const approved = await h.joinService.approveJoinRequest(clanHead, created.data.id, {
        newProfileData: {
          fullName: 'Con Người Thân Chi B',
          gender: Gender.MALE,
          branchId: branchBId,
        },
        placement: {
          mode: PlacementMode.CONNECT,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: branchBRelativeId,
        },
      });
      expect(approved.success).toBe(true);
      expect(approved.placed).toBe(true);
    });

    it('P8: Cụm cha–con không nối tới gốc -> cả hai được tính là chờ xếp vị trí; gốc không đổi', async () => {
      const beforeTree = await h.treeService.getTreeRoot(clanHead, { depth: 4 });
      const clusterParent = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm Rời P8 Cha',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });
      const clusterChild = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm Rời P8 Con',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: clusterParent.id,
        toId: clusterChild.id,
      });

      const afterTree = await h.treeService.getTreeRoot(clanHead, { depth: 4 });
      expect(afterTree.rootId).toBe(ancestorId);
      expect(afterTree.connectedProfiles).toBe(beforeTree.connectedProfiles);
      expect(afterTree.unconnectedCount).toBe(beforeTree.unconnectedCount + 2);

      const unplaced = await h.treeService.getUnplacedProfiles(clanHead, { limit: 100 });
      const ids = unplaced.items.map((i) => i.id);
      expect(ids).toContain(clusterParent.id);
      expect(ids).toContain(clusterChild.id);
    });

    it('P10: Trưởng họ nối hồ sơ khi không ai khác đủ quyền -> DIRECT, có lý do và br12Exception', async () => {
      // Hồ sơ ở Chi B (Chi B không có Trưởng chi) -> Trưởng họ là người duy nhất đủ quyền duyệt
      const waitingB = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Hồ Sơ Chờ P10',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });

      const res = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waitingB.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId,
        reason: 'Chi B chưa có Trưởng chi, Trưởng họ nối trực tiếp',
      });

      expect(res.mode).toBe('DIRECT');
      if (res.mode !== 'DIRECT') throw new Error('Expected DIRECT');
      expect(res.placed).toBe(true);

      const audit = await h.prisma.auditLog.findFirst({
        where: {
          action: 'PLACE_PROFILE_DIRECT',
          entityId: waitingB.id,
          actorId: clanHead.id,
        },
      });
      expect(audit).not.toBeNull();
      expect(audit?.reason).toBe('Chi B chưa có Trưởng chi, Trưởng họ nối trực tiếp');
      expect((audit?.after as Record<string, unknown>)?.br12Exception).toBe(true);
      expect((audit?.after as Record<string, unknown>)?.placed).toBe(true);

      // Gọi lại trên hồ sơ đã có vị trí -> 409
      await expect(
        h.updateRequestService.placeProfile(clanHead, {
          profileId: waitingB.id,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: branchBRelativeId,
          reason: 'Thử nối lại',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('P11: Cùng chi, chi có Trưởng chi khác người gọi -> REQUEST, cây chưa đổi', async () => {
      // Hai hồ sơ cùng Chi A (Chi A có Trưởng chi A ACTIVE khác Trưởng họ)
      const waitingA = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        fullName: 'Hồ Sơ Chờ P11',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
      });
      const treeBefore = await h.treeService.getTreeRoot(clanHead, { depth: 4 });
      const relCountBefore = await h.prisma.relationship.count({ where: { active: true } });

      const res = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waitingA.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchAHead.profileId!,
        reason: 'Đề nghị nối vào Chi A',
      });

      expect(res.mode).toBe('REQUEST');
      if (res.mode !== 'REQUEST') throw new Error('Expected REQUEST');
      expect(res.requestId).toBeDefined();

      // Cây chưa đổi
      expect(await h.prisma.relationship.count({ where: { active: true } })).toBe(relCountBefore);
      const treeAfter = await h.treeService.getTreeRoot(clanHead, { depth: 4 });
      expect(treeAfter.connectedProfiles).toBe(treeBefore.connectedProfiles);

      const reqRow = await h.prisma.profileUpdateRequest.findUniqueOrThrow({
        where: { id: res.requestId },
      });
      expect(reqRow.type).toBe(ProfileRequestType.ADD_RELATIVE);
      expect(reqRow.branchId).toBe(branchAId);
      expect(reqRow.status).toBe(RequestStatus.PENDING);
    });

    it('P12: Hai người duyệt cùng một yêu cầu đồng thời -> một thành công, một 409; chỉ có 1 hồ sơ và 1 quan hệ', async () => {
      const reqAcc = await createAccount(h.prisma, 'P12U');
      const created = await h.joinService.createJoinRequest(reqAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Trưởng Chi A',
      });

      const profileCountBefore = await h.prisma.memberProfile.count({ where: { clanId } });
      const relCountBefore = await h.prisma.relationship.count({ where: { active: true } });

      const payload = {
        newProfileData: {
          fullName: 'Người Duyệt Đồng Thời P12',
          gender: Gender.MALE,
          branchId: branchAId,
        },
        placement: {
          mode: PlacementMode.CONNECT,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: branchAHead.profileId!,
        },
        reason: 'Duyệt đồng thời',
      };

      const outcomes = await Promise.allSettled([
        h.joinService.approveJoinRequest(clanHead, created.data.id, payload),
        h.joinService.approveJoinRequest(branchAHead, created.data.id, payload),
      ]);

      const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
      const rejected = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);

      expect(await h.prisma.memberProfile.count({ where: { clanId } })).toBe(
        profileCountBefore + 1,
      );
      expect(await h.prisma.relationship.count({ where: { active: true } })).toBe(
        relCountBefore + 1,
      );
    });

    it('P9: Thêm cha cho người đang là gốc -> gốc chuyển lên người cha, có CHANGE_TREE_ROOT', async () => {
      const superAncestor = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: null,
        fullName: 'Thủy Tổ Mới Cao Hơn P9',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
      });

      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: superAncestor.id,
        toId: ancestorId,
      });

      const clanAfter = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      expect(clanAfter.rootProfileId).toBe(superAncestor.id);

      const audit = await h.prisma.auditLog.findFirst({
        where: {
          action: 'CHANGE_TREE_ROOT',
          entityId: clanId,
        },
        orderBy: { at: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.before).toEqual({ rootProfileId: ancestorId });
      expect(audit?.after).toMatchObject({ rootProfileId: superAncestor.id });

      const tree = await h.treeService.getTreeRoot(clanHead, { depth: 3 });
      expect(tree.rootId).toBe(superAncestor.id);
      expect(tree.nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([superAncestor.id, ancestorId]),
      );

      // Gốc mới nhận đời 1, cả dòng họ lùi một đời; trả lại đời ban đầu cho các kịch bản sau
      const generationOf = async (id: string) =>
        (await h.prisma.memberProfile.findUniqueOrThrow({ where: { id } })).generation;
      expect(await generationOf(superAncestor.id)).toBe(1);
      expect(await generationOf(ancestorId)).toBe(2);
      expect(await generationOf(clanHead.profileId!)).toBe(3);
      expect(await generationOf(branchBRelativeId)).toBe(3);
      await h.prisma.memberProfile.updateMany({
        where: { clanId, generation: { not: null } },
        data: { generation: { decrement: 1 } },
      });
    });

    it('Vòng 2 (#2): chuyển cấp xong Trưởng chi duyệt/từ chối bằng phạm vi cũ đều lỗi (kể cả đua thật trên Postgres), yêu cầu vẫn PENDING', async () => {
      // A. Chuyển cấp xong thì Trưởng chi duyệt hay từ chối đều bị từ chối và yêu cầu vẫn PENDING
      const accSeq = await createAccount(h.prisma, 'R2S');
      const reqSeq = await h.joinService.createJoinRequest(accSeq, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Kiểm thử sau chuyển cấp',
      });

      await h.joinService.escalateJoinRequest(branchAHead, reqSeq.data.id, {
        reason: 'Chuyển lên Trưởng họ trước khi duyệt',
      });

      await expect(
        h.joinService.approveJoinRequest(branchAHead, reqSeq.data.id, {
          newProfileData: { fullName: 'Không Được Duyệt', gender: Gender.MALE, branchId: branchAId },
          placement: { mode: PlacementMode.UNDETERMINED },
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        h.joinService.rejectJoinRequest(branchAHead, reqSeq.data.id, {
          reason: 'Không được từ chối sau chuyển cấp',
        }),
      ).rejects.toThrow(ForbiddenException);

      const seqRow = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: reqSeq.data.id },
      });
      expect(seqRow.status).toBe(RequestStatus.PENDING);
      expect(seqRow.targetBranchId).toBeNull();

      // B. Chạy đua thật trên Postgres: approveJoinRequest đọc phạm vi cũ (branchAId) rồi bị khóa trên Account
      //    trong lúc escalateJoinRequest commit đổi targetBranchId -> null; khi nhả khóa, updateMany không khớp -> 409
      const accRaceApprove = await createAccount(h.prisma, 'R2A');
      const reqRaceApprove = await h.joinService.createJoinRequest(accRaceApprove, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Kiểm thử đua approve vs escalate',
      });
      const profileCountBefore = await h.prisma.memberProfile.count({ where: { clanId } });

      let markLockHeld!: (pid: number) => void;
      const lockHeld = new Promise<number>((resolve) => {
        markLockHeld = resolve;
      });
      let releaseLock!: () => void;
      const waitForRelease = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });

      const lockTxPromise = h.prisma.$transaction(
        async (tx) => {
          const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          await tx.$queryRaw`
            SELECT "id" FROM "Account" WHERE "id" = ${accRaceApprove.id} FOR UPDATE
          `;
          markLockHeld(pid);
          await waitForRelease;
        },
        { timeout: 15_000 },
      );

      const holderPid = await lockHeld;

      const approvePromise = h.joinService.approveJoinRequest(branchAHead, reqRaceApprove.data.id, {
        newProfileData: {
          fullName: 'Đua Duyệt Với Chuyển Cấp',
          gender: Gender.MALE,
          branchId: branchAId,
        },
        placement: { mode: PlacementMode.UNDETERMINED },
      });

      // Chờ cho đến khi transaction của approveJoinRequest thực sự bị chặn trên khóa Account của holderPid
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const waiters = await h.prisma.$queryRaw<Array<{ pid: number }>>`
          SELECT pid FROM pg_stat_activity WHERE ${holderPid} = ANY(pg_blocking_pids(pid))
        `;
        if (waiters.length > 0) break;
        await new Promise((r) => setTimeout(r, 15));
      }

      // Chuyển cấp commit thật trên Postgres trong khi approveJoinRequest đang chờ khóa Account
      try {
        await h.joinService.escalateJoinRequest(branchAHead, reqRaceApprove.data.id, {
          reason: 'Chuyển cấp song song khi đang duyệt',
        });
      } finally {
        releaseLock();
      }
      await lockTxPromise;

      await expect(approvePromise).rejects.toThrow(ConflictException);

      const afterApproveRace = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: reqRaceApprove.data.id },
      });
      expect(afterApproveRace.status).toBe(RequestStatus.PENDING);
      expect(afterApproveRace.targetBranchId).toBeNull();
      expect(await h.prisma.memberProfile.count({ where: { clanId } })).toBe(profileCountBefore);
      expect(
        await h.prisma.accountProfileLink.findUnique({
          where: { accountId_clanId: { accountId: accRaceApprove.id, clanId } },
        }),
      ).toBeNull();

      // C. rejectJoinRequest với phạm vi cũ sau khi escalate commit thật trên Postgres -> 409, yêu cầu vẫn PENDING
      const accRaceReject = await createAccount(h.prisma, 'R2R');
      const reqRaceReject = await h.joinService.createJoinRequest(accRaceReject, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Kiểm thử đua reject vs escalate',
      });

      const realTx = h.prisma.$transaction.bind(h.prisma);
      let escalatedDuringReject = false;
      const txSpy = jest
        .spyOn(h.prisma, '$transaction')
        .mockImplementationOnce(async (...args: any[]) => {
          escalatedDuringReject = true;
          txSpy.mockRestore();
          await h.joinService.escalateJoinRequest(branchAHead, reqRaceReject.data.id, {
            reason: 'Chuyển cấp ngay trước khi reject vào transaction',
          });
          return (realTx as any)(...args);
        });

      await expect(
        h.joinService.rejectJoinRequest(branchAHead, reqRaceReject.data.id, {
          reason: 'Từ chối theo phạm vi cũ',
        }),
      ).rejects.toThrow(ConflictException);
      expect(escalatedDuringReject).toBe(true);

      const afterRejectRace = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: reqRaceReject.data.id },
      });
      expect(afterRejectRace.status).toBe(RequestStatus.PENDING);
      expect(afterRejectRace.targetBranchId).toBeNull();
      expect(
        await h.prisma.approvalDecision.findUnique({
          where: { joinRequestId: reqRaceReject.data.id },
        }),
      ).toBeNull();
    });

    it('Vòng 2 (#4): placeProfile DIRECT và approveJoinRequest đồng bộ đời & tăng version; người thân chưa có đời thì giữ đời cũ', async () => {
      // 1. placeProfile DIRECT: hồ sơ chưa có quan hệ -> đặt đời từ người thân và tăng version
      const waitingSolo = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Hồ Sơ Độc Lập V2',
        gender: Gender.MALE,
        generation: 9,
        status: MemberStatus.ALIVE,
      });
      expect(waitingSolo.version).toBe(1);

      const directRes = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waitingSolo.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId, // đời 2
        reason: 'Nối trực tiếp và cập nhật đời',
      });
      expect(directRes.mode).toBe('DIRECT');

      const soloAfter = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: waitingSolo.id },
      });
      expect(soloAfter.generation).toBe(3);
      expect(soloAfter.version).toBe(2);

      // 2. placeProfile DIRECT: hồ sơ đã có quan hệ active & đời trống -> điền đời và tăng version;
      //    hồ sơ đã có quan hệ active & đã có đời -> giữ nguyên đời và version
      const clusterParent = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm V2 Cha Trống Đời',
        gender: Gender.MALE,
        generation: null,
        status: MemberStatus.ALIVE,
      });
      const clusterChild = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm V2 Con Có Đời',
        gender: Gender.FEMALE,
        generation: 8,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: clusterParent.id,
        toId: clusterChild.id,
      });

      await h.updateRequestService.placeProfile(clanHead, {
        profileId: clusterParent.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId, // đời 2 -> đời 3
        reason: 'Nối cụm rời có đời trống',
      });
      const clusterParentAfter = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: clusterParent.id },
      });
      expect(clusterParentAfter.generation).toBe(3);
      expect(clusterParentAfter.version).toBe(2);

      // Cụm khác đã có quan hệ & đã có đời -> giữ nguyên đời và version
      const clusterKeepParent = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm V2 Giữ Đời Cha',
        gender: Gender.MALE,
        generation: 7,
        status: MemberStatus.ALIVE,
      });
      const clusterKeepChild = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Cụm V2 Giữ Đời Con',
        gender: Gender.MALE,
        generation: 8,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: clusterKeepParent.id,
        toId: clusterKeepChild.id,
      });
      await h.updateRequestService.placeProfile(clanHead, {
        profileId: clusterKeepParent.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId,
        reason: 'Nối cụm rời đã có đời',
      });
      const clusterKeepAfter = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: clusterKeepParent.id },
      });
      expect(clusterKeepAfter.generation).toBe(7);
      expect(clusterKeepAfter.version).toBe(1);

      // 3. Người thân chưa có đời -> giữ nguyên đời cũ và version ở cả placeProfile DIRECT lẫn approveJoinRequest
      const relativeNoGen = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Người Thân Chưa Có Đời',
        gender: Gender.MALE,
        generation: null,
        status: MemberStatus.ALIVE,
      });
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: branchBRelativeId,
        toId: relativeNoGen.id,
      });
      await h.prisma.memberProfile.update({
        where: { id: relativeNoGen.id },
        data: { generation: null },
      });
      const targetKeepDirect = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Giữ Đời Cũ Khi DIRECT',
        gender: Gender.MALE,
        generation: 6,
        status: MemberStatus.ALIVE,
      });
      await h.updateRequestService.placeProfile(clanHead, {
        profileId: targetKeepDirect.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: relativeNoGen.id,
        reason: 'Người thân chưa có đời',
      });
      const keepDirectAfter = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: targetKeepDirect.id },
      });
      expect(keepDirectAfter.generation).toBe(6);
      expect(keepDirectAfter.version).toBe(1);

      // 4. approveJoinRequest với hồ sơ có sẵn -> cập nhật đời & tăng version
      const targetExistingJoin = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Hồ Sơ Có Sẵn Duyệt Gia Nhập',
        gender: Gender.FEMALE,
        generation: 9,
        status: MemberStatus.ALIVE,
      });
      const joinAcc = await createAccount(h.prisma, 'R2J');
      const joinReq = await h.joinService.createJoinRequest(joinAcc, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchBId,
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Người Thân Chi B',
      });
      await h.joinService.approveJoinRequest(clanHead, joinReq.data.id, {
        profileId: targetExistingJoin.id,
        placement: {
          mode: PlacementMode.CONNECT,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: branchBRelativeId, // đời 2 -> đời 3
        },
      });
      const existingJoinAfter = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: targetExistingJoin.id },
      });
      expect(existingJoinAfter.generation).toBe(3);
      expect(existingJoinAfter.version).toBe(2);
    });

    it('Vòng 3: placeProfile từ chối người thân chưa có vị trí; placed = true khi nối vào cây hoặc nối cha cho gốc đổi gốc', async () => {
      // 1. Nối hai hồ sơ đều chưa có vị trí -> 400; cụm rời chỉ tạo được qua quan hệ thường
      const waitingRel = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Người Thân Chờ V3',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });
      const waitingChild = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchBId,
        fullName: 'Con Chờ V3',
        gender: Gender.FEMALE,
        status: MemberStatus.ALIVE,
      });

      await expect(
        h.updateRequestService.placeProfile(clanHead, {
          profileId: waitingChild.id,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: waitingRel.id,
          reason: 'Nối quan hệ trước khi người thân lên cây',
        }),
      ).rejects.toThrow(BadRequestException);
      await h.relationshipService.createRelationship(clanHead, {
        type: RelationType.PARENT_CHILD,
        fromId: waitingRel.id,
        toId: waitingChild.id,
      });

      const unplacedBefore = await h.treeService.getUnplacedProfiles(clanHead, { limit: 100 });
      expect(unplacedBefore.items.map((i) => i.id)).toEqual(
        expect.arrayContaining([waitingRel.id, waitingChild.id]),
      );

      // 2. Nối waitingRel vào người thân đã trên cây -> DIRECT với placed = true, cả cụm đều lên cây
      const placedRes = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waitingRel.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId,
        reason: 'Nối người thân chờ vào cây',
      });
      expect(placedRes.mode).toBe('DIRECT');
      if (placedRes.mode !== 'DIRECT') throw new Error('Expected DIRECT');
      expect(placedRes.placed).toBe(true);

      const placedAudit = await h.prisma.auditLog.findFirst({
        where: {
          action: 'PLACE_PROFILE_DIRECT',
          entityId: waitingRel.id,
          actorId: clanHead.id,
        },
        orderBy: { at: 'desc' },
      });
      expect((placedAudit?.after as Record<string, unknown>)?.placed).toBe(true);

      const unplacedAfter = await h.treeService.getUnplacedProfiles(clanHead, { limit: 100 });
      const unplacedAfterIds = unplacedAfter.items.map((i) => i.id);
      expect(unplacedAfterIds).not.toContain(waitingRel.id);
      expect(unplacedAfterIds).not.toContain(waitingChild.id);

      // 3. Nối cha cho hồ sơ đang là gốc cây -> gốc đổi sang hồ sơ mới, vẫn tính lại gốc và trả placed = true
      const currentClan = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      const newTopRoot = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: null,
        fullName: 'Thủy Tổ Cao Hơn V3',
        gender: Gender.MALE,
        status: MemberStatus.DECEASED,
      });

      const rootRes = await h.updateRequestService.placeProfile(clanHead, {
        profileId: newTopRoot.id,
        relation: PlacementRelation.PARENT_OF,
        relativeProfileId: currentClan.rootProfileId!,
        reason: 'Bổ sung thủy tổ trên gốc cây hiện tại',
      });
      expect(rootRes.mode).toBe('DIRECT');
      if (rootRes.mode !== 'DIRECT') throw new Error('Expected DIRECT');
      expect(rootRes.placed).toBe(true);

      const clanAfterRootChange = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      expect(clanAfterRootChange.rootProfileId).toBe(newTopRoot.id);

      const rootAudit = await h.prisma.auditLog.findFirst({
        where: {
          action: 'PLACE_PROFILE_DIRECT',
          entityId: newTopRoot.id,
          actorId: clanHead.id,
        },
        orderBy: { at: 'desc' },
      });
      expect((rootAudit?.after as Record<string, unknown>)?.placed).toBe(true);
    });

    it('Review #58: Trưởng chi không đổi được gốc toàn họ dù qua duyệt gia nhập; Trưởng họ duyệt được sau khi chuyển cấp', async () => {
      const clan = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      const rootBefore = clan.rootProfileId!;
      await h.prisma.memberProfile.update({
        where: { id: rootBefore },
        data: { branchId: branchAId },
      });
      const requester = await createAccount(h.prisma, 'ROOT');
      const req = await h.joinService.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.PARENT_OF,
        relativeName: 'Cụ Tổ',
      });
      const approval = {
        newProfileData: { fullName: 'Người Muốn Làm Gốc', gender: Gender.MALE, branchId: branchAId },
        placement: {
          mode: PlacementMode.CONNECT as const,
          relation: PlacementRelation.PARENT_OF,
          relativeProfileId: rootBefore,
        },
      };

      await expect(
        h.joinService.approveJoinRequest(branchAHead, req.data.id, approval),
      ).rejects.toThrow(ForbiddenException);
      const rolledBack = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      expect(rolledBack.rootProfileId).toBe(rootBefore);
      expect(
        await h.prisma.memberProfile.count({ where: { fullName: 'Người Muốn Làm Gốc' } }),
      ).toBe(0);

      await h.joinService.escalateJoinRequest(branchAHead, req.data.id, { reason: 'Đổi gốc cây' });
      const approved = await h.joinService.approveJoinRequest(clanHead, req.data.id, approval);
      const clanAfter = await h.prisma.clan.findUniqueOrThrow({ where: { id: clanId } });
      expect(clanAfter.rootProfileId).toBe(approved.profileId);
    });

    it('Review #58: không chuyển cấp được yêu cầu khi người gửi là Trưởng họ duy nhất', async () => {
      const requester = await createAccount(h.prisma, 'SELF');
      const req = await h.joinService.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.OTHER,
        declaredRelation: 'Con cháu Chi A',
      });
      await h.prisma.roleAssignment.updateMany({
        where: { clanId, type: RoleType.CLAN_HEAD },
        data: { accountId: requester.id },
      });
      try {
        await expect(
          h.joinService.escalateJoinRequest(branchAHead, req.data.id, { reason: 'Chuyển cấp' }),
        ).rejects.toThrow(ConflictException);
        const after = await h.prisma.joinRequest.findUniqueOrThrow({ where: { id: req.data.id } });
        expect(after.targetBranchId).toBe(branchAId);
      } finally {
        await h.prisma.roleAssignment.updateMany({
          where: { clanId, type: RoleType.CLAN_HEAD },
          data: { accountId: clanHead.id },
        });
      }
    });

    it('Review #58: nối cụm rời thiếu đời thì cả cụm được điền đời, không ghi đè đời đã có', async () => {
      const make = (fullName: string, generation: number | null = null) =>
        h.profileService.createUnlinkedProfile({
          clanId,
          branchId: branchBId,
          fullName,
          gender: Gender.MALE,
          generation,
          status: MemberStatus.ALIVE,
        });
      const parent = await make('Cụm Cha');
      const placedChild = await make('Cụm Con Được Nối');
      const sibling = await make('Cụm Em');
      const grandchild = await make('Cụm Cháu');
      const known = await make('Cụm Đã Có Đời', 20);
      for (const [fromId, toId] of [
        [parent.id, placedChild.id],
        [parent.id, sibling.id],
        [sibling.id, grandchild.id],
        [sibling.id, known.id],
      ]) {
        await h.relationshipService.createRelationship(clanHead, {
          type: RelationType.PARENT_CHILD,
          fromId,
          toId,
        });
      }
      const relative = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: branchBRelativeId },
      });
      const base = relative.generation!;
      await h.updateRequestService.placeProfile(clanHead, {
        profileId: placedChild.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId,
        reason: 'Nối cụm rời',
      });

      const rows = await h.prisma.memberProfile.findMany({
        where: { id: { in: [parent.id, placedChild.id, sibling.id, grandchild.id, known.id] } },
      });
      const generationById = new Map(rows.map((row) => [row.id, row.generation]));
      expect(generationById.get(placedChild.id)).toBe(base + 1);
      expect(generationById.get(parent.id)).toBe(base);
      expect(generationById.get(sibling.id)).toBe(base + 1);
      expect(generationById.get(grandchild.id)).toBe(base + 2);
      expect(generationById.get(known.id)).toBe(20);
    });

    it('Review #58: /tree/unplaced trả 400 với con trỏ lạ và không sót khi hồ sơ con trỏ vừa lên cây', async () => {
      await expect(
        h.treeService.getUnplacedProfiles(clanHead, { cursor: randomUUID() }),
      ).rejects.toThrow(BadRequestException);

      for (const fullName of ['Chờ 1', 'Chờ 2', 'Chờ 3']) {
        await h.profileService.createUnlinkedProfile({
          clanId,
          branchId: branchBId,
          fullName,
          gender: Gender.MALE,
          status: MemberStatus.ALIVE,
        });
      }
      const all = await h.treeService.getUnplacedProfiles(clanHead, { limit: 100 });
      const first = await h.treeService.getUnplacedProfiles(clanHead, { limit: 1 });
      await h.updateRequestService.placeProfile(clanHead, {
        profileId: first.nextCursor!,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchBRelativeId,
        reason: 'Lên cây giữa hai lần tải',
      });
      const rest = await h.treeService.getUnplacedProfiles(clanHead, {
        limit: 100,
        cursor: first.nextCursor!,
      });
      expect(rest.items.map((item) => item.id)).toEqual(all.items.slice(1).map((item) => item.id));
    });

    it('Review #58: kiểm tra kiểu và độ dài khai báo quan hệ với mọi loại quan hệ', async () => {
      const pipe = new ValidationPipe({ whitelist: true, transform: true });
      const validate = (body: object) =>
        pipe.transform(
          { kind: JoinRequestKind.BY_CLAN_CODE, referenceCode: clanCode, ...body },
          { type: 'body', metatype: CreateJoinRequestDto },
        );
      for (const body of [
        { relationKind: 'CHILD_OF', relativeName: 'Ông A', declaredRelation: 12345 },
        { relationKind: 'CHILD_OF', relativeName: 'Ông A', declaredRelation: 'x'.repeat(201) },
        { relationKind: 'OTHER', declaredRelation: 'Cháu', relativeName: 12345 },
        { kind: 'BY_ACCOUNT_CODE', relationKind: 'CHILD_OF', relativeName: 'x'.repeat(121) },
      ]) {
        await expect(validate(body)).rejects.toThrow(BadRequestException);
      }
      await expect(
        validate({ relationKind: 'CHILD_OF', relativeName: 'Ông A' }),
      ).resolves.toBeInstanceOf(CreateJoinRequestDto);

      // Thiếu khai báo quan hệ hoặc tên người thân: JoinService từ chối
      const requester = await createAccount(h.prisma, 'EMPTY');
      for (const body of [
        {},
        { declaredRelation: '   ' },
        { relationKind: JoinRelationKind.CHILD_OF },
      ]) {
        await expect(
          h.joinService.createJoinRequest(requester, {
            kind: JoinRequestKind.BY_CLAN_CODE,
            referenceCode: clanCode,
            ...body,
          }),
        ).rejects.toThrow(BadRequestException);
      }
      await expect(
        h.joinService.createJoinRequest(requester, {
          kind: JoinRequestKind.BY_ACCOUNT_CODE,
          referenceCode: 'ACC00003',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('Review #58: người xin theo mã tài khoản không nhận được mã hồ sơ người thân', async () => {
      const requester = await createAccount(h.prisma, 'HIDE');
      const relative = await h.prisma.account.findUniqueOrThrow({ where: { id: branchAHead.id } });
      const req = await h.joinService.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: relative.accountCode,
        relationKind: JoinRelationKind.CHILD_OF,
      });
      const mine = await h.joinService.listMyJoinRequests(requester);
      for (const view of [req.data, mine[0]]) {
        expect(JSON.stringify(view)).not.toContain(branchAHead.profileId);
      }
      const stored = await h.prisma.joinRequest.findUniqueOrThrow({ where: { id: req.data.id } });
      expect(stored.relativeProfileId).toBe(branchAHead.profileId);
    });

    it('Review #58: chuyển cấp được yêu cầu cũ chưa lưu mã dòng họ', async () => {
      const requester = await createAccount(h.prisma, 'LEGACY');
      const relative = await h.prisma.account.findUniqueOrThrow({ where: { id: branchAHead.id } });
      const req = await h.joinService.createJoinRequest(requester, {
        kind: JoinRequestKind.BY_ACCOUNT_CODE,
        referenceCode: relative.accountCode,
        relationKind: JoinRelationKind.CHILD_OF,
      });
      await h.prisma.joinRequest.update({
        where: { id: req.data.id },
        data: { targetClanId: null },
      });
      await h.joinService.escalateJoinRequest(branchAHead, req.data.id, { reason: 'Chuyển cấp' });
      const after = await h.prisma.joinRequest.findUniqueOrThrow({ where: { id: req.data.id } });
      expect(after).toMatchObject({ targetClanId: clanId, targetBranchId: null });
    });

    it('Review #58: hồ sơ chờ của một Trưởng chi được nối trực tiếp thay vì tạo yêu cầu kẹt', async () => {
      const account = await createAccount(h.prisma, 'BH2');
      const waiting = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        fullName: 'Trưởng Chi Đang Chờ',
        gender: Gender.MALE,
        status: MemberStatus.ALIVE,
      });
      await h.prisma.memberProfile.update({
        where: { id: waiting.id },
        data: { accountId: account.id },
      });
      const otherBranch = await h.prisma.branch.create({ data: { clanId, name: 'Chi Kiêm Nhiệm' } });
      await h.prisma.roleAssignment.create({
        data: {
          accountId: account.id,
          clanId,
          branchId: otherBranch.id,
          type: RoleType.BRANCH_HEAD,
        },
      });
      const res = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waiting.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchAHead.profileId!,
        reason: 'Nối hồ sơ Trưởng chi',
      });
      expect(res).toMatchObject({ mode: 'DIRECT', placed: true });
    });

    it('Review #58: duyệt yêu cầu nối hồ sơ chờ tính đời giống nối trực tiếp', async () => {
      const waiting = await h.profileService.createUnlinkedProfile({
        clanId,
        branchId: branchAId,
        fullName: 'Chờ Nối Qua Duyệt',
        gender: Gender.MALE,
        generation: 9,
        status: MemberStatus.ALIVE,
      });
      const res = await h.updateRequestService.placeProfile(clanHead, {
        profileId: waiting.id,
        relation: PlacementRelation.CHILD_OF,
        relativeProfileId: branchAHead.profileId!,
        reason: 'Nối qua duyệt',
      });
      if (res.mode !== 'REQUEST') throw new Error('Expected REQUEST');
      await h.updateRequestService.approveRequest(branchAHead, res.requestId, {});
      const relative = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: branchAHead.profileId! },
      });
      const after = await h.prisma.memberProfile.findUniqueOrThrow({ where: { id: waiting.id } });
      expect(after.generation).toBe(relative.generation! + 1);
    });

    it('Vòng 4: chuyển cấp rồi Trưởng họ duyệt CONNECT kèm branchId thì hồ sơ thuộc đúng chi; branchId của họ khác bị từ chối và không để lại hồ sơ mới', async () => {
      // 1. Yêu cầu ở Chi A được chuyển cấp lên Trưởng họ (targetBranchId = null),
      //    Trưởng họ duyệt tạo hồ sơ mới + CONNECT kèm branchId = branchBId -> hồ sơ thuộc đúng Chi B
      const accOk = await createAccount(h.prisma, 'V4A');
      const reqOk = await h.joinService.createJoinRequest(accOk, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Người Thân Chi B',
      });

      const escalatedOk = await h.joinService.escalateJoinRequest(branchAHead, reqOk.data.id, {
        reason: 'Người thân thuộc Chi B, chuyển lên Trưởng họ chọn đúng chi',
      });
      expect(escalatedOk.data.targetBranchId).toBeNull();

      const approved = await h.joinService.approveJoinRequest(clanHead, reqOk.data.id, {
        newProfileData: {
          fullName: 'Hồ Sơ Đúng Chi Sau Chuyển Cấp V4',
          gender: Gender.MALE,
          branchId: branchBId,
        },
        placement: {
          mode: PlacementMode.CONNECT,
          relation: PlacementRelation.CHILD_OF,
          relativeProfileId: branchBRelativeId,
        },
      });
      expect(approved.success).toBe(true);
      expect(approved.placed).toBe(true);

      const createdProfile = await h.prisma.memberProfile.findUniqueOrThrow({
        where: { id: approved.profileId },
      });
      expect(createdProfile.clanId).toBe(clanId);
      expect(createdProfile.branchId).toBe(branchBId);
      expect(createdProfile.generation).toBe(3);

      const approvedReq = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: reqOk.data.id },
      });
      expect(approvedReq.status).toBe(RequestStatus.APPROVED);
      expect(approvedReq.targetBranchId).toBe(branchBId);
      expect(approvedReq.targetProfileId).toBe(approved.profileId);

      // 2. branchId thuộc dòng họ khác bị từ chối và rollback toàn bộ, không để lại hồ sơ mới
      const otherClan = await h.prisma.clan.create({
        data: {
          clanCode: `CLAN-OTHER-V4-${randomUUID().slice(0, 6).toUpperCase()}`,
          name: 'Dòng họ Khác V4',
        },
      });
      const otherBranch = await h.prisma.branch.create({
        data: {
          clanId: otherClan.id,
          name: 'Chi Dòng Họ Khác V4',
        },
      });

      const accBad = await createAccount(h.prisma, 'V4B');
      const reqBad = await h.joinService.createJoinRequest(accBad, {
        kind: JoinRequestKind.BY_CLAN_CODE,
        referenceCode: clanCode,
        branchId: branchAId,
        relationKind: JoinRelationKind.CHILD_OF,
        relativeName: 'Người Thân Chi B',
      });
      await h.joinService.escalateJoinRequest(branchAHead, reqBad.data.id, {
        reason: 'Chuyển cấp để kiểm thử branchId họ khác',
      });

      const clanProfilesBefore = await h.prisma.memberProfile.count({ where: { clanId } });
      const totalProfilesBefore = await h.prisma.memberProfile.count();

      await expect(
        h.joinService.approveJoinRequest(clanHead, reqBad.data.id, {
          newProfileData: {
            fullName: 'Hồ Sơ Chi Họ Khác V4',
            gender: Gender.FEMALE,
            branchId: otherBranch.id,
          },
          placement: {
            mode: PlacementMode.CONNECT,
            relation: PlacementRelation.CHILD_OF,
            relativeProfileId: branchBRelativeId,
          },
        }),
      ).rejects.toThrow(BadRequestException);

      const reqBadAfter = await h.prisma.joinRequest.findUniqueOrThrow({
        where: { id: reqBad.data.id },
      });
      expect(reqBadAfter.status).toBe(RequestStatus.PENDING);
      expect(reqBadAfter.targetBranchId).toBeNull();
      expect(reqBadAfter.targetProfileId).toBeNull();
      expect(await h.prisma.memberProfile.count({ where: { clanId } })).toBe(clanProfilesBefore);
      expect(await h.prisma.memberProfile.count()).toBe(totalProfilesBefore);
      expect(
        await h.prisma.accountProfileLink.findUnique({
          where: { accountId_clanId: { accountId: accBad.id, clanId } },
        }),
      ).toBeNull();
    });
  });

  it('P13: Migration trên DB có dữ liệu cũ -> gốc lấy từ INIT_CLAN; dòng họ thiếu nhật ký để NULL và vẫn mở được cây', async () => {
    const schemaName = `test_p13_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const isolatedUrl = buildIsolatedDatabaseUrl(baseUrl, schemaName);
    const migrationsDir = path.join(apiRoot, 'prisma', 'migrations');
    const targetMigration = '20261225090000_clan_root_and_join_relation';

    const migrationFolders = fs
      .readdirSync(migrationsDir)
      .filter((name) => fs.statSync(path.join(migrationsDir, name)).isDirectory())
      .sort();

    const preMigrations = migrationFolders.filter((m) => m < targetMigration);
    const postMigrations = migrationFolders.filter((m) => m > targetMigration);
    const targetSqlPath = path.join(migrationsDir, targetMigration, 'migration.sql');
    const targetSql = fs.readFileSync(targetSqlPath, 'utf8');

    const prisma = new PrismaClient({
      datasources: { db: { url: isolatedUrl } },
    });
    let moduleRef: TestingModule | null = null;

    const runMigrationSql = (sql: string) => {
      execFileSync(
        process.execPath,
        [prismaCliPath, 'db', 'execute', '--stdin', '--url', isolatedUrl],
        {
          cwd: apiRoot,
          env: { ...process.env, DATABASE_URL: isolatedUrl },
          input: `SET search_path TO "${schemaName}";\n${sql}\n`,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
    };

    try {
      await prisma.$connect();
      await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schemaName}"`);

      // Chạy toàn bộ migration trước 20261225090000_clan_root_and_join_relation trên schema cô lập
      for (const folder of preMigrations) {
        const sql = fs.readFileSync(path.join(migrationsDir, folder, 'migration.sql'), 'utf8');
        runMigrationSql(sql);
      }

      // Nạp dữ liệu cũ cho 3 dòng họ:
      // - Clan A: có AuditLog INIT_CLAN trỏ đúng ancestorProfileId cùng clanId
      // - Clan B: không có AuditLog INIT_CLAN (dữ liệu cũ/seed), có quan hệ B1 -> B2
      // - Clan C: có AuditLog INIT_CLAN nhưng trỏ sang hồ sơ của Clan A (khác clanId) -> phải giữ NULL
      const clanAId = randomUUID();
      const clanBId = randomUUID();
      const clanCId = randomUUID();
      const ancAId = randomUUID();
      const profB1Id = randomUUID();
      const profB2Id = randomUUID();
      const accBId = randomUUID();

      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schemaName}"`);
        await tx.$executeRawUnsafe(
          `INSERT INTO "Clan" ("id", "clanCode", "name") VALUES ($1, 'LEGACY-A', 'Họ Cũ A'), ($2, 'LEGACY-B', 'Họ Cũ B'), ($3, 'LEGACY-C', 'Họ Cũ C')`,
          clanAId,
          clanBId,
          clanCId,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO "Account" ("id", "accountCode", "phone", "passwordHash", "status") VALUES ($1, 'LEGB001', '0977000013', 'hash', 'ACTIVE')`,
          accBId,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO "MemberProfile" ("id", "clanId", "fullName", "gender", "status", "generation", "updatedAt")
           VALUES
             ($1, $2, 'Cụ Tổ Họ A', 'MALE', 'DECEASED', 1, NOW()),
             ($3, $4, 'Cụ Tổ Họ B', 'MALE', 'DECEASED', 1, NOW()),
             ($5, $4, 'Con Họ B', 'MALE', 'ALIVE', 2, NOW())`,
          ancAId,
          clanAId,
          profB1Id,
          clanBId,
          profB2Id,
        );
        await tx.$executeRawUnsafe(
          `UPDATE "MemberProfile" SET "accountId" = $1 WHERE "id" = $2`,
          accBId,
          profB2Id,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO "AccountProfileLink" ("id", "accountId", "clanId", "profileId") VALUES ($1, $2, $3, $4)`,
          randomUUID(),
          accBId,
          clanBId,
          profB2Id,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO "Relationship" ("id", "type", "fromId", "toId", "active") VALUES ($1, 'PARENT_CHILD', $2, $3, true)`,
          randomUUID(),
          profB1Id,
          profB2Id,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO "AuditLog" ("id", "entityType", "entityId", "action", "after")
           VALUES
             ($1, 'CLAN', $2, 'INIT_CLAN', jsonb_build_object('ancestorProfileId', $3::text)),
             ($4, 'CLAN', $5, 'INIT_CLAN', jsonb_build_object('ancestorProfileId', $3::text))`,
          randomUUID(),
          clanAId,
          ancAId,
          randomUUID(),
          clanCId,
        );
      });

      // Áp dụng migration 20261225090000_clan_root_and_join_relation lên dữ liệu cũ
      runMigrationSql(targetSql);

      const clanA = await prisma.clan.findUniqueOrThrow({ where: { id: clanAId } });
      const clanB = await prisma.clan.findUniqueOrThrow({ where: { id: clanBId } });
      const clanC = await prisma.clan.findUniqueOrThrow({ where: { id: clanCId } });

      expect(clanA.rootProfileId).toBe(ancAId);
      expect(clanB.rootProfileId).toBeNull();
      expect(clanC.rootProfileId).toBeNull();

      // Code hiện tại đọc schema mới nhất nên phải nâng nốt các migration sau trước khi mở cây
      for (const folder of postMigrations) {
        const sql = fs.readFileSync(path.join(migrationsDir, folder, 'migration.sql'), 'utf8');
        runMigrationSql(sql);
      }

      // Dòng họ B (rootProfileId = NULL) vẫn mở được cây qua fallback heuristic
      moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            load: [() => ({ JWT_ACCESS_SECRET: 'pg-p13-secret-123456' })],
          }),
          PrismaModule,
          TreeModule,
        ],
      })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .compile();

      const treeService = moduleRef.get(TreeService);
      const userB: AuthUser = {
        id: accBId,
        profileId: profB2Id,
        clanId: clanBId,
        profileLinks: [{ clanId: clanBId, profileId: profB2Id }],
        roles: [],
      };
      const treeB = await treeService.getTreeRoot(userB, { depth: 3 });
      expect(treeB.rootId).toBe(profB1Id);
      expect(treeB.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([profB1Id, profB2Id]));
      expect(treeB.viewerPlacement).toBe('PLACED');
      expect(treeB.unconnectedCount).toBe(0);
    } finally {
      if (moduleRef) await moduleRef.close();
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await prisma.$disconnect();
    }
  }, 120_000);
});
