import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CalendarType, Gender, MemberStatus, RelationType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { TreeService } from './tree.service';

/**
 * Unit test cho TreeService bằng PrismaService giả (in-memory), không cần PostgreSQL.
 *
 * Cây fixture (4 thế hệ rút gọn):
 *   G1: p1 (Thủy tổ, Đã mất) ═ p2 (bà tổ, Đã mất)
 *   G2: p3 (con, còn sống) ═ p4 (dâu)
 *   G3: p5 (cháu gái, REMOVED → Khuyết danh)
 */

const clanId = 'clan-1';
const branchId = 'branch-1';

const p1 = {
  id: 'p1',
  clanId,
  branchId: null,
  accountId: null,
  fullName: 'Nguyễn Văn Tổ',
  gender: Gender.MALE,
  status: MemberStatus.DECEASED,
  generation: 1,
  birthDate: new Date('1900-01-01T00:00:00.000Z'),
  deathDate: new Date('1980-05-01T00:00:00.000Z'),
  deathCalendar: CalendarType.SOLAR,
  createdAt: new Date('2020-01-01T00:00:00.000Z'),
};

const p2 = {
  id: 'p2',
  clanId,
  branchId: null,
  accountId: null,
  fullName: 'Nguyễn Thị Tổ',
  gender: Gender.FEMALE,
  status: MemberStatus.DECEASED,
  generation: 1,
  birthDate: new Date('1902-03-01T00:00:00.000Z'),
  deathDate: new Date('1985-08-01T00:00:00.000Z'),
  deathCalendar: null,
  createdAt: new Date('2020-01-02T00:00:00.000Z'),
};

const p3 = {
  id: 'p3',
  clanId,
  branchId,
  accountId: 'acc-3',
  fullName: 'Nguyễn Văn Con',
  gender: Gender.MALE,
  status: MemberStatus.ALIVE,
  generation: 2,
  birthDate: new Date('1940-06-01T00:00:00.000Z'),
  deathDate: null,
  deathCalendar: null,
  createdAt: new Date('2020-02-01T00:00:00.000Z'),
};

const p4 = {
  id: 'p4',
  clanId,
  branchId,
  accountId: null,
  fullName: 'Trần Thị Dâu',
  gender: Gender.FEMALE,
  status: MemberStatus.ALIVE,
  generation: 2,
  birthDate: new Date('1945-01-01T00:00:00.000Z'),
  deathDate: null,
  deathCalendar: null,
  createdAt: new Date('2020-02-02T00:00:00.000Z'),
};

const p5 = {
  id: 'p5',
  clanId,
  branchId,
  accountId: null,
  fullName: 'Nguyễn Thị Cháu',
  gender: Gender.FEMALE,
  status: MemberStatus.REMOVED,
  generation: 3,
  birthDate: new Date('1970-09-01T00:00:00.000Z'),
  deathDate: null,
  deathCalendar: null,
  createdAt: new Date('2020-03-01T00:00:00.000Z'),
};

const baseProfiles = [p1, p2, p3, p4, p5];

const baseRelationships = [
  { type: RelationType.SPOUSE, fromId: 'p1', toId: 'p2' },
  { type: RelationType.PARENT_CHILD, fromId: 'p1', toId: 'p3' },
  { type: RelationType.PARENT_CHILD, fromId: 'p2', toId: 'p3' },
  { type: RelationType.SPOUSE, fromId: 'p3', toId: 'p4' },
  { type: RelationType.PARENT_CHILD, fromId: 'p3', toId: 'p5' },
  { type: RelationType.PARENT_CHILD, fromId: 'p4', toId: 'p5' },
];

const baseBranches = [{ id: branchId, name: 'Chi trưởng', clanId }];

const linkedUser: AuthUser = {
  id: 'acc-1',
  profileId: 'p3',
  clanId,
  profileLinks: [{ clanId, profileId: 'p3' }],
  roles: [],
};

const unlinkedUser: AuthUser = {
  id: 'acc-2',
  profileId: null,
  clanId: null,
  profileLinks: [],
  roles: [],
};

/** PrismaService giả đọc từ fixture và lọc theo clanId như truy vấn thật. */
function makePrisma(
  profiles = baseProfiles,
  relationships = baseRelationships,
  branches: Array<{ id: string; name: string; clanId: string }> = baseBranches,
): PrismaService {
  return {
    memberProfile: {
      findMany: jest.fn(async ({ where }: { where: { clanId: string } }) =>
        profiles.filter((p) => p.clanId === where.clanId),
      ),
    },
    relationship: {
      findMany: jest.fn(
        async ({ where }: { where: { active: boolean; from: { clanId: string } } }) => {
          const clanProfileIds = new Set(
            profiles.filter((p) => p.clanId === where.from.clanId).map((p) => p.id),
          );
          return relationships.filter(
            (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
          );
        },
      ),
    },
    branch: {
      findMany: jest.fn(async ({ where }: { where: { clanId: string } }) =>
        branches.filter((b) => b.clanId === where.clanId),
      ),
    },
  } as unknown as PrismaService;
}

describe('TreeService (UC-16, UI-09)', () => {
  let service: TreeService;

  beforeEach(() => {
    service = new TreeService(makePrisma(), new PolicyService());
  });

  describe('phân quyền', () => {
    it('trả 403 khi tài khoản chưa liên kết hồ sơ thành viên', async () => {
      await expect(service.getTree(unlinkedUser, {})).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.getChildren(unlinkedUser, 'p3')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('GET /tree', () => {
    it('trả HTTP 200 với cây rỗng khi dòng họ chưa có hồ sơ', async () => {
      const emptyService = new TreeService(makePrisma([], [], []), new PolicyService());
      const tree = await emptyService.getTree(linkedUser, {});

      expect(tree).toMatchObject({
        clanId,
        totalProfiles: 0,
        connectedProfiles: 0,
        unconnectedCount: 0,
        root: null,
        branches: [],
      });
      expect(tree.childrenByFamilyId).toEqual({});
    });

    it('chọn Thủy tổ làm gốc mặc định và xếp vợ/chồng cùng hàng (cùng family unit)', async () => {
      const tree = await service.getTree(linkedUser, { depth: 2 });

      expect(tree.root?.id).toBe('p1');
      expect(tree.root?.members).toHaveLength(2);
      expect(tree.root!.members[0]).toMatchObject({ id: 'p1', isSpouse: false });
      expect(tree.root!.members[1]).toMatchObject({ id: 'p2', isSpouse: true });
      // Vợ/chồng đã mất vẫn đánh dấu DECEASED để frontend render "Đã mất".
      expect(tree.root!.members[1].status).toBe(MemberStatus.DECEASED);

      // Con của gốc gộp vợ/chồng vào cùng một unit.
      const child = tree.childrenByFamilyId['p1']?.[0];
      expect(child?.id).toBe('p3');
      expect(child?.members.map((m) => m.id).sort()).toEqual(['p3', 'p4'].sort());
      expect(child?.parentMemberIds).toEqual(expect.arrayContaining(['p1', 'p2']));
    });

    it('depth=1 chỉ trả gốc, không kèm hộ gia đình con', async () => {
      const tree = await service.getTree(linkedUser, { depth: 1 });

      expect(tree.root?.id).toBe('p1');
      expect(tree.childrenByFamilyId).toEqual({});
    });

    it('giữ node REMOVED nhưng hiển thị Khuyết danh và che thông tin cá nhân', async () => {
      const tree = await service.getTree(linkedUser, { depth: 3 });

      const anonUnit = tree.childrenByFamilyId['p3']?.[0];
      expect(anonUnit?.id).toBe('p5');
      expect(anonUnit?.members).toHaveLength(1);
      expect(anonUnit!.members[0]).toMatchObject({
        id: 'p5',
        displayName: 'Khuyết danh',
        status: MemberStatus.REMOVED,
        isAnonymous: true,
        gender: null,
        birthYear: null,
        deathYear: null,
        hasAccount: false,
      });

      // Vẫn đếm đủ 5 hồ sơ, không có hồ sơ nào bị "rớt" ngoài cây.
      expect(tree.totalProfiles).toBe(5);
      expect(tree.unconnectedCount).toBe(0);
    });

    it('trả danh sách chi và đếm hồ sơ cho bộ lọc/counter frontend', async () => {
      const tree = await service.getTree(linkedUser, { depth: 2 });

      expect(tree.branches).toEqual([{ id: branchId, name: 'Chi trưởng' }]);
      expect(tree.totalProfiles).toBe(5);
      expect(tree.connectedProfiles).toBe(5);
    });
  });

  describe('GET /tree/:profileId/children', () => {
    it('trả các hộ gia đình con của node khi mở rộng nhánh', async () => {
      const res = await service.getChildren(linkedUser, 'p3');

      expect(res.familyId).toBe('p3');
      expect(res.children).toHaveLength(1);
      expect(res.children[0].id).toBe('p5');
      expect(res.children[0].members[0].displayName).toBe('Khuyết danh');
    });

    it('trả 404 khi node không tồn tại', async () => {
      await expect(service.getChildren(linkedUser, 'missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
