import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MediaStatus,
  MemberStatus,
  RelationshipEndReason,
  RelationType,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_INITIAL_TREE_DEPTH, GetTreeQueryDto, MAX_INITIAL_TREE_DEPTH } from './dto';
import { TreeController } from './tree.controller';
import { TreeRepository } from './tree.repository';
import { TreeService } from './tree.service';
import type { TreeMemberNode } from './tree.types';

interface TestProfile {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  status: MemberStatus;
  generation: number | null;
  createdAt: Date;
  portraitMedia?: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
  account?: {
    avatarMedia?: { storageKey: string; thumbnailKey: string | null; status: MediaStatus } | null;
  } | null;
  privacy?: { avatarScope: VisibilityScope } | null;
}

interface TestRelationship {
  type: RelationType;
  fromId: string;
  toId: string;
  endReason?: RelationshipEndReason | null;
  active?: boolean;
}

describe('TreeService & TreeController (B3-02 / UC-16)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const branchId = '22222222-2222-4222-8222-222222222222';
  const rootId = '33333333-3333-4333-8333-333333333333';
  const rootSpouseId = '44444444-4444-4444-8444-444444444444';
  const childRemovedId = '55555555-5555-4555-8555-555555555555';
  const childSpouseId = '66666666-6666-4666-8666-666666666666';
  const grandChildId = '77777777-7777-4777-8777-777777777777';
  const greatGrandChildId = '88888888-8888-4888-8888-888888888888';

  const now = new Date('2026-01-01T00:00:00.000Z');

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

  const techSupportUser: AuthUser = {
    id: 'acc-tech',
    profileId: null,
    clanId,
    profileLinks: [],
    roles: [{ type: RoleType.TECH_SUPPORT, clanId, branchId: null }],
  };

  const sampleBranches = [{ id: branchId, name: 'Chi Trưởng' }];

  const sampleProfiles: TestProfile[] = [
    {
      id: rootId,
      clanId,
      branchId: null,
      accountId: 'acc-1',
      fullName: 'Nguyễn Phúc Khang',
      gender: Gender.MALE,
      birthDate: new Date('1910-01-01T00:00:00.000Z'),
      deathDate: new Date('1985-08-15T00:00:00.000Z'),
      deathCalendar: CalendarType.LUNAR,
      status: MemberStatus.DECEASED,
      generation: 1,
      createdAt: new Date(now.getTime() + 1),
    },
    {
      id: rootSpouseId,
      clanId,
      branchId: null,
      accountId: null,
      fullName: 'Trần Thị Mơ',
      gender: Gender.FEMALE,
      birthDate: new Date('1912-05-10T00:00:00.000Z'),
      deathDate: new Date('1990-11-20T00:00:00.000Z'),
      deathCalendar: CalendarType.LUNAR,
      status: MemberStatus.DECEASED,
      generation: 1,
      createdAt: new Date(now.getTime() + 2),
    },
    {
      id: childRemovedId,
      clanId,
      branchId,
      accountId: 'acc-removed',
      fullName: 'Nguyễn Văn Bị Xóa Mềm',
      gender: Gender.MALE,
      birthDate: new Date('1940-03-12T00:00:00.000Z'),
      deathDate: new Date('2010-04-05T00:00:00.000Z'),
      deathCalendar: CalendarType.SOLAR,
      status: MemberStatus.REMOVED,
      generation: 2,
      createdAt: new Date(now.getTime() + 3),
    },
    {
      id: childSpouseId,
      clanId,
      branchId,
      accountId: null,
      fullName: 'Lê Thị Hoa',
      gender: Gender.FEMALE,
      birthDate: new Date('1942-07-22T00:00:00.000Z'),
      deathDate: null,
      deathCalendar: null,
      status: MemberStatus.ALIVE,
      generation: 2,
      createdAt: new Date(now.getTime() + 4),
    },
    {
      id: grandChildId,
      clanId,
      branchId,
      accountId: 'acc-3',
      fullName: 'Nguyễn Văn An',
      gender: Gender.MALE,
      birthDate: new Date('1965-06-20T00:00:00.000Z'),
      deathDate: null,
      deathCalendar: null,
      status: MemberStatus.ALIVE,
      generation: 3,
      createdAt: new Date(now.getTime() + 5),
    },
    {
      id: greatGrandChildId,
      clanId,
      branchId,
      accountId: null,
      fullName: 'Nguyễn Văn Dũng',
      gender: Gender.MALE,
      birthDate: new Date('1995-11-05T00:00:00.000Z'),
      deathDate: null,
      deathCalendar: null,
      status: MemberStatus.ALIVE,
      generation: 4,
      createdAt: new Date(now.getTime() + 6),
    },
  ];

  const sampleRelationships: TestRelationship[] = [
    { type: RelationType.SPOUSE, fromId: rootId, toId: rootSpouseId, active: true },
    { type: RelationType.PARENT_CHILD, fromId: rootId, toId: childRemovedId, active: true },
    { type: RelationType.PARENT_CHILD, fromId: rootSpouseId, toId: childRemovedId, active: true },
    { type: RelationType.SPOUSE, fromId: childRemovedId, toId: childSpouseId, active: true },
    { type: RelationType.PARENT_CHILD, fromId: childRemovedId, toId: grandChildId, active: true },
    { type: RelationType.PARENT_CHILD, fromId: childSpouseId, toId: grandChildId, active: true },
    {
      type: RelationType.PARENT_CHILD,
      fromId: grandChildId,
      toId: greatGrandChildId,
      active: true,
    },
  ];

  /**
   * Tạo in-memory mock của `PrismaService` và `TreeRepository` bám sát hợp đồng thật
   * (lọc `clanId`, `active = true`, BFS mô phỏng `TreeRepository.getDescendants` có `maxDepth`).
   */
  function createHarness(opts?: {
    profiles?: TestProfile[];
    relationships?: TestRelationship[];
    branches?: { id: string; name: string }[];
    clanRootProfileId?: string | null;
    media?: Partial<Pick<MediaService, 'resolveSignedUrls' | 'resolvePreferredSignedUrl'>>;
  }) {
    const profiles = opts?.profiles ?? [];
    const relationships = (opts?.relationships ?? []).map((r) => ({
      ...r,
      active: r.active ?? true,
    }));
    const branches = opts?.branches ?? [];
    const profileById = new Map(profiles.map((p) => [p.id, p]));

    const matchesRelWhere = (r: TestRelationship, where?: Record<string, unknown>): boolean => {
      if (!where) return true;
      if (typeof where.active === 'boolean' && r.active !== where.active) return false;
      if (where.type && r.type !== where.type) return false;
      if (where.from && typeof where.from === 'object') {
        const fromProfile = profileById.get(r.fromId);
        if (
          !fromProfile ||
          !matchesProfileWhere(fromProfile, where.from as Record<string, unknown>)
        ) {
          return false;
        }
      }
      if (where.to && typeof where.to === 'object') {
        const toProfile = profileById.get(r.toId);
        if (!toProfile || !matchesProfileWhere(toProfile, where.to as Record<string, unknown>)) {
          return false;
        }
      }
      if (typeof where.fromId === 'string' && r.fromId !== where.fromId) return false;
      if (where.fromId && typeof where.fromId === 'object') {
        const inList = (where.fromId as { in?: string[] }).in;
        if (inList && !inList.includes(r.fromId)) return false;
      }
      if (typeof where.toId === 'string' && r.toId !== where.toId) return false;
      if (where.toId && typeof where.toId === 'object') {
        const inList = (where.toId as { in?: string[] }).in;
        if (inList && !inList.includes(r.toId)) return false;
      }
      if (Array.isArray(where.OR)) {
        const anyMatched = (where.OR as Record<string, unknown>[]).some((sub) =>
          matchesRelWhere(r, sub),
        );
        if (!anyMatched) return false;
      }
      return true;
    };

    const matchesProfileWhere = (p: TestProfile, where?: Record<string, unknown>): boolean => {
      if (!where) return true;
      if (typeof where.clanId === 'string' && p.clanId !== where.clanId) return false;
      if (typeof where.id === 'string' && p.id !== where.id) return false;
      if (where.id && typeof where.id === 'object') {
        const idFilter = where.id as { in?: string[]; not?: string; notIn?: string[] };
        if (idFilter.in && !idFilter.in.includes(p.id)) return false;
        if (idFilter.not && p.id === idFilter.not) return false;
        if (idFilter.notIn && idFilter.notIn.includes(p.id)) return false;
      }
      if (where.status && typeof where.status === 'object') {
        const statusFilter = where.status as { not?: MemberStatus };
        if (statusFilter.not && p.status === statusFilter.not) return false;
      }
      if (where.branchId && typeof where.branchId === 'object') {
        const branchFilter = where.branchId as { in?: string[] };
        if (branchFilter.in && (!p.branchId || !branchFilter.in.includes(p.branchId))) {
          return false;
        }
      }
      if (where.relationsTo && typeof where.relationsTo === 'object') {
        const relFilter = where.relationsTo as {
          none?: Record<string, unknown>;
          some?: Record<string, unknown>;
        };
        if (relFilter.none) {
          const hasMatching = relationships.some(
            (r) => r.toId === p.id && matchesRelWhere(r, relFilter.none),
          );
          if (hasMatching) return false;
        }
        if (relFilter.some) {
          const hasMatching = relationships.some(
            (r) => r.toId === p.id && matchesRelWhere(r, relFilter.some),
          );
          if (!hasMatching) return false;
        }
      }
      if (where.relationsFrom && typeof where.relationsFrom === 'object') {
        const relFilter = where.relationsFrom as {
          none?: Record<string, unknown>;
          some?: Record<string, unknown>;
        };
        if (relFilter.none) {
          const hasMatching = relationships.some(
            (r) => r.fromId === p.id && matchesRelWhere(r, relFilter.none),
          );
          if (hasMatching) return false;
        }
        if (relFilter.some) {
          const hasMatching = relationships.some(
            (r) => r.fromId === p.id && matchesRelWhere(r, relFilter.some),
          );
          if (!hasMatching) return false;
        }
      }
      if (Array.isArray(where.AND)) {
        const allMatched = (where.AND as Record<string, unknown>[]).every((sub) =>
          matchesProfileWhere(p, sub),
        );
        if (!allMatched) return false;
      }
      return true;
    };

    const sortProfiles = (list: TestProfile[]) =>
      [...list].sort((a, b) => {
        const ga = a.generation ?? Number.MAX_SAFE_INTEGER;
        const gb = b.generation ?? Number.MAX_SAFE_INTEGER;
        if (ga !== gb) return ga - gb;
        const td = a.createdAt.getTime() - b.createdAt.getTime();
        if (td !== 0) return td;
        return a.id.localeCompare(b.id);
      });

    const branchById = new Map(branches.map((b) => [b.id, b]));
    const clanRootProfileId = opts?.clanRootProfileId ?? null;

    const prisma = {
      clan: {
        findUnique: jest.fn(async (args?: { where?: { id?: string } }) =>
          args?.where?.id === clanId ? { id: clanId, rootProfileId: clanRootProfileId } : null,
        ),
      },
      memberProfile: {
        count: jest.fn(
          async (args?: { where?: Record<string, unknown> }) =>
            profiles.filter((p) => matchesProfileWhere(p, args?.where)).length,
        ),
        findFirst: jest.fn(async (args?: { where?: Record<string, unknown> }) => {
          const matched = sortProfiles(profiles.filter((p) => matchesProfileWhere(p, args?.where)));
          return matched[0] ?? null;
        }),
        findUnique: jest.fn(async (args: { where: { id: string } }) => {
          return profileById.get(args.where.id) ?? null;
        }),
        findMany: jest.fn(
          async (args?: {
            where?: Record<string, unknown>;
            take?: number;
            cursor?: { id: string };
            skip?: number;
            orderBy?: Array<Record<string, 'asc' | 'desc'>>;
          }) => {
            const { OR: keyset, ...where } = (args?.where ?? {}) as {
              OR?: Array<{ createdAt: Date | { lt: Date }; id?: { lt: string } }>;
            };
            let list = profiles.filter(
              (p) =>
                matchesProfileWhere(p, where) &&
                (!keyset ||
                  keyset.some(({ createdAt, id }) =>
                    createdAt instanceof Date
                      ? p.createdAt.getTime() === createdAt.getTime() && p.id < id!.lt
                      : p.createdAt < createdAt.lt,
                  )),
            );
            const firstOrder = args?.orderBy?.[0];
            if (firstOrder && 'createdAt' in firstOrder && firstOrder.createdAt === 'desc') {
              list = [...list].sort((a, b) => {
                const td = b.createdAt.getTime() - a.createdAt.getTime();
                if (td !== 0) return td;
                return b.id.localeCompare(a.id);
              });
            } else {
              list = sortProfiles(list);
            }
            if (args?.cursor?.id) {
              const idx = list.findIndex((p) => p.id === args.cursor!.id);
              if (idx >= 0) {
                list = list.slice(idx + (args.skip ?? 0));
              }
            }
            if (typeof args?.take === 'number') {
              list = list.slice(0, args.take);
            }
            return list.map((p) => ({
              ...p,
              branch: p.branchId ? (branchById.get(p.branchId) ?? null) : null,
              accountProfileLink: p.accountId ? { id: `link-${p.id}` } : null,
            }));
          },
        ),
      },
      relationship: {
        findMany: jest.fn(async (args?: { where?: Record<string, unknown> }) =>
          relationships.filter((r) => matchesRelWhere(r, args?.where)),
        ),
        count: jest.fn(
          async (args?: { where?: Record<string, unknown> }) =>
            relationships.filter((r) => matchesRelWhere(r, args?.where)).length,
        ),
      },
      branch: {
        findMany: jest.fn(async () => [...branches]),
      },
    } as unknown as PrismaService;

    const getDescendantsForRootsMock = jest.fn(
      async (
        startIds: readonly string[],
        maxDepth = 10,
        filterClanId?: string,
      ): Promise<TreeMemberNode[]> => {
        const validStarts = startIds
          .map((id) => profileById.get(id))
          .filter(
            (p): p is TestProfile => Boolean(p) && (!filterClanId || p!.clanId === filterClanId),
          );
        if (validStarts.length === 0) return [];

        const rootIdSet = new Set(validStarts.map((p) => p.id));
        const visited = new Set<string>(rootIdSet);
        const queue: Array<{ id: string; clanId: string; depth: number }> = validStarts.map(
          (p) => ({
            id: p.id,
            clanId: p.clanId,
            depth: 0,
          }),
        );
        const result: TreeMemberNode[] = [];

        while (queue.length > 0) {
          const curr = queue.shift()!;
          if (curr.depth >= maxDepth) continue;

          for (const rel of relationships) {
            if (!rel.active || rel.type !== RelationType.PARENT_CHILD || rel.fromId !== curr.id) {
              continue;
            }
            const child = profileById.get(rel.toId);
            if (!child || child.clanId !== curr.clanId || visited.has(child.id)) continue;
            visited.add(child.id);
            const nextDepth = curr.depth + 1;
            result.push({
              id: child.id,
              fullName: child.status === MemberStatus.REMOVED ? 'Khuyết danh' : child.fullName,
              gender: child.gender,
              status: child.status,
              generation: child.generation,
              clanId: child.clanId,
              branchId: child.branchId,
              depth: nextDepth,
            });
            queue.push({ id: child.id, clanId: child.clanId, depth: nextDepth });
          }
        }

        return result;
      },
    );

    const getConnectedProfileIdsMock = jest.fn(
      async (filterClanId: string, startRootId: string): Promise<Set<string>> => {
        const start = profileById.get(startRootId);
        if (!start || start.clanId !== filterClanId) return new Set<string>();
        const visited = new Set<string>([start.id]);
        const queue = [start.id];
        while (queue.length > 0) {
          const curr = queue.shift()!;
          for (const rel of relationships) {
            if (!rel.active) continue;
            if (rel.type !== RelationType.PARENT_CHILD && rel.type !== RelationType.SPOUSE) {
              continue;
            }
            const nextId =
              rel.fromId === curr ? rel.toId : rel.toId === curr ? rel.fromId : null;
            if (!nextId || visited.has(nextId)) continue;
            const nextProfile = profileById.get(nextId);
            if (!nextProfile || nextProfile.clanId !== filterClanId) continue;
            visited.add(nextId);
            queue.push(nextId);
          }
        }
        return visited;
      },
    );

    const listUnplacedProfilesMock = jest.fn(
      async (params: {
        clanId: string;
        rootId: string;
        managedBranchIds: string[] | null;
        cursor: { id: string; createdAt: Date } | null;
        limit: number;
      }) => {
        if (params.managedBranchIds !== null && params.managedBranchIds.length === 0) {
          return [];
        }
        const connected = await getConnectedProfileIdsMock(params.clanId, params.rootId);
        const branchById = new Map(branches.map((b) => [b.id, b.name]));
        return profiles
          .filter((p) => {
            if (p.clanId !== params.clanId) return false;
            if (p.status === MemberStatus.REMOVED) return false;
            if (connected.has(p.id)) return false;
            if (
              params.managedBranchIds !== null &&
              (!p.branchId || !params.managedBranchIds.includes(p.branchId))
            ) {
              return false;
            }
            if (params.cursor) {
              const t = p.createdAt.getTime();
              const ct = params.cursor.createdAt.getTime();
              if (t > ct || (t === ct && p.id >= params.cursor.id)) return false;
            }
            return true;
          })
          .sort((a, b) => {
            const diff = b.createdAt.getTime() - a.createdAt.getTime();
            return diff !== 0 ? diff : b.id.localeCompare(a.id);
          })
          .slice(0, params.limit + 1)
          .map((p) => ({
            id: p.id,
            fullName: p.fullName,
            gender: p.gender,
            generation: p.generation,
            branchId: p.branchId,
            branchName: p.branchId ? (branchById.get(p.branchId) ?? null) : null,
            hasAccount: p.accountId !== null,
          }));
      },
    );

    const getPlacementSummaryMock = jest.fn(
      async (
        filterClanId: string,
        startRootId: string,
        viewerProfileId: string | null,
      ) => {
        const connected = await getConnectedProfileIdsMock(filterClanId, startRootId);
        const unconnectedCount = profiles.filter(
          (p) =>
            p.clanId === filterClanId &&
            p.status !== MemberStatus.REMOVED &&
            !connected.has(p.id),
        ).length;
        return {
          connectedProfiles: connected.size,
          unconnectedCount,
          viewerConnected: viewerProfileId !== null && connected.has(viewerProfileId),
        };
      },
    );

    const realTreeRepo = new TreeRepository(prisma);
    const treeRepo = {
      getDescendants: jest.fn((startId: string, maxDepth?: number, filterClanId?: string) =>
        getDescendantsForRootsMock([startId], maxDepth, filterClanId),
      ),
      getDescendantsForRoots: getDescendantsForRootsMock,
      getConnectedProfileIds: getConnectedProfileIdsMock,
      getPlacementSummary: getPlacementSummaryMock,
      listUnplacedProfiles: listUnplacedProfilesMock,
      resolveClanRootProfileId: jest.fn((targetClanId: string) =>
        realTreeRepo.resolveClanRootProfileId(targetClanId),
      ),
    } as unknown as TreeRepository;

    const policy = new PolicyService();
    const service = new TreeService(
      prisma,
      policy,
      treeRepo,
      opts?.media as MediaService | undefined,
    );
    const controller = new TreeController(service);
    return {
      service,
      controller,
      prisma,
      policy,
      treeRepo,
      getDescendantsMock: getDescendantsForRootsMock,
    };
  }

  // ───────────────────────── Phân quyền (403) ─────────────────────────

  describe('Kiểm tra quyền bằng PolicyService.assertMember (403)', () => {
    it('chặn tài khoản chưa liên kết hồ sơ ở cả GET /api/tree và GET /api/tree/:id/children (403)', async () => {
      const { service } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      await expect(service.getTreeRoot(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
      await expect(service.getTreeChildren(unlinkedUser, rootId)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('chặn TECH_SUPPORT chưa liên kết hồ sơ dù có clanId trên vai trò (403)', async () => {
      const { service } = createHarness({ profiles: sampleProfiles });

      await expect(service.getTreeRoot(techSupportUser, {})).rejects.toThrow(ForbiddenException);
    });
  });

  // ───────────────────────── Cây rỗng (HTTP 200) ─────────────────────────

  describe('Cây rỗng trả HTTP 200', () => {
    it('trả về { root: null, nodes: [], edges: [] } khi dòng họ chưa có hồ sơ nào', async () => {
      const { service, getDescendantsMock } = createHarness({
        profiles: [],
        relationships: [],
        branches: [],
      });

      const res = await service.getTreeRoot(memberUser, {});

      expect(res).toEqual({
        clanId,
        rootId: null,
        depth: DEFAULT_INITIAL_TREE_DEPTH,
        totalProfiles: 0,
        connectedProfiles: 0,
        unconnectedCount: 0,
        viewerPlacement: null,
        root: null,
        childrenByFamilyId: {},
        branches: [],
        nodes: [],
        edges: [],
      });
      expect(getDescendantsMock).not.toHaveBeenCalled();
    });

    it('trả 404 nếu truyền rootId không tồn tại hoặc thuộc dòng họ khác', async () => {
      const foreignProfile: TestProfile = {
        ...sampleProfiles[0],
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        clanId: otherClanId,
      };
      const { service } = createHarness({
        profiles: [...sampleProfiles, foreignProfile],
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      await expect(service.getTreeRoot(memberUser, { rootId: foreignProfile.id })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ───────────────────────── GET /api/tree (nodes, edges, vợ/chồng, trạng thái) ─────────────────────────

  describe('GET /api/tree — chuẩn hóa nodes/edges, vợ/chồng cùng hàng, trạng thái REMOVED & DECEASED', () => {
    it('gọi TreeRepository.getDescendants theo depth mặc định (3), xếp vợ/chồng cùng hàng, đánh dấu DECEASED và che REMOVED thành Khuyết danh mà không đứt cây', async () => {
      const { service, getDescendantsMock } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const res = await service.getTreeRoot(memberUser, {});

      // Mặc định depth = 3 => gọi 1 truy vấn CTE duy nhất (getDescendantsForRoots) cho cả hộ gốc
      expect(res.depth).toBe(3);
      expect(res.rootId).toBe(rootId);
      expect(getDescendantsMock).toHaveBeenCalledTimes(1);
      expect(getDescendantsMock).toHaveBeenCalledWith([rootId, rootSpouseId], 2, clanId);

      // Hộ gốc: vợ/chồng xếp cùng hàng và gắn cờ DECEASED (DA_MAT)
      expect(res.root).not.toBeNull();
      expect(res.root!.members).toHaveLength(2);
      expect(res.root!.members[0]).toMatchObject({
        id: rootId,
        displayName: 'Nguyễn Phúc Khang',
        status: MemberStatus.DECEASED,
        isDeceased: true,
        isAnonymous: false,
        isSpouse: false,
        birthYear: 1910,
        deathYear: 1985,
        deathCalendar: CalendarType.LUNAR,
      });
      expect(res.root!.members[1]).toMatchObject({
        id: rootSpouseId,
        displayName: 'Trần Thị Mơ',
        status: MemberStatus.DECEASED,
        isDeceased: true,
        isSpouse: true,
      });

      // Nút Đời 2 bị xóa mềm (REMOVED / KHUYET_DANH): che toàn bộ thông tin cá nhân, giữ tên "Khuyết danh"
      const gen2Units = res.childrenByFamilyId[rootId];
      expect(gen2Units).toHaveLength(1);
      expect(gen2Units[0].members).toHaveLength(2);
      expect(gen2Units[0].members[0]).toMatchObject({
        id: childRemovedId,
        displayName: 'Khuyết danh',
        status: MemberStatus.REMOVED,
        isAnonymous: true,
        isDeceased: false,
        gender: null,
        birthYear: null,
        deathYear: null,
        deathCalendar: null,
        hasAccount: false,
      });
      expect(gen2Units[0].members[1]).toMatchObject({
        id: childSpouseId,
        displayName: 'Lê Thị Hoa',
        isSpouse: true,
        isDeceased: false,
      });

      // Đời 3 (Nguyễn Văn An) vẫn nối liền qua nút cầu nối Khuyết danh, và báo còn 1 con ở Đời 4 chưa tải
      const gen3Units = res.childrenByFamilyId[childRemovedId];
      expect(gen3Units).toHaveLength(1);
      expect(gen3Units[0].members[0].id).toBe(grandChildId);
      expect(gen3Units[0].childCount).toBe(1);

      // Kiểm tra cấu trúc { nodes, edges } chuẩn React Flow + dagre
      const nodeIds = res.nodes.map((n) => n.id);
      expect(nodeIds).toEqual([rootId, rootSpouseId, childRemovedId, childSpouseId, grandChildId]);
      // Đời 4 nằm ngoài depth = 3 nên chưa có trong nodes
      expect(nodeIds).not.toContain(greatGrandChildId);

      const rootNode = res.nodes.find((n) => n.id === rootId)!;
      const rootSpouseNode = res.nodes.find((n) => n.id === rootSpouseId)!;
      expect(rootNode.type).toBe('member');
      expect(rootNode.data.depth).toBe(0);
      expect(rootSpouseNode.data.depth).toBe(0);
      expect(rootNode.data.familyUnitId).toBe(rootSpouseNode.data.familyUnitId);
      expect(rootNode.data.spouseIds).toEqual([rootSpouseId]);
      expect(rootSpouseNode.data.spouseIds).toEqual([rootId]);

      const anonymousNode = res.nodes.find((n) => n.id === childRemovedId)!;
      expect(anonymousNode.data.displayName).toBe('Khuyết danh');
      expect(anonymousNode.data.isAnonymous).toBe(true);
      expect(anonymousNode.data.gender).toBeNull();
      expect(anonymousNode.data.birthYear).toBeNull();

      const grandChildNode = res.nodes.find((n) => n.id === grandChildId)!;
      expect(grandChildNode.data.hasChildren).toBe(true);
      expect(grandChildNode.data.childCount).toBe(1);

      // Kiểm tra edges: giữ đủ cả SPOUSE (cùng hàng) và PARENT_CHILD đi qua nút Khuyết danh
      expect(res.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: rootId,
            target: rootSpouseId,
            type: RelationType.SPOUSE,
          }),
          expect.objectContaining({
            source: childRemovedId,
            target: childSpouseId,
            type: RelationType.SPOUSE,
          }),
          expect.objectContaining({
            source: rootId,
            target: childRemovedId,
            type: RelationType.PARENT_CHILD,
          }),
          expect.objectContaining({
            source: childRemovedId,
            target: grandChildId,
            type: RelationType.PARENT_CHILD,
          }),
        ]),
      );
      // Không có cạnh dẫn tới Đời 4 (ngoài depth = 3)
      expect(res.edges.some((e) => e.target === greatGrandChildId)).toBe(false);
    });

    it('hỗ trợ depth = 1 (chỉ trả hộ gốc + vợ/chồng, không gọi CTE, vẫn báo hasChildren = true)', async () => {
      const { service, getDescendantsMock } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const res = await service.getTreeRoot(memberUser, { depth: 1 });

      expect(getDescendantsMock).not.toHaveBeenCalled();
      expect(res.nodes.map((n) => n.id)).toEqual([rootId, rootSpouseId]);
      expect(res.edges).toHaveLength(1);
      expect(res.edges[0].type).toBe(RelationType.SPOUSE);
      expect(res.root!.childCount).toBe(1);
      expect(res.nodes[0].data.hasChildren).toBe(true);
      expect(res.childrenByFamilyId).toEqual({});
    });

    it('không chọn nhầm hồ sơ rời rạc hoặc Dâu/Rể có generation=1 tạo sớm hơn làm Thủy tổ (Review 1.1)', async () => {
      const orphanEarlyId = '10101010-1010-4010-8010-101010101010';
      const inLawEarlyId = '20202020-2020-4020-8020-202020202020';

      const profilesWithTraps: TestProfile[] = [
        // Hồ sơ rời rạc (chưa có con) tạo sớm hơn Cụ Tổ
        {
          ...sampleProfiles[0],
          id: orphanEarlyId,
          fullName: 'Hồ Sơ Rời Rạc',
          generation: 1,
          createdAt: new Date(now.getTime() - 200),
        },
        // Dâu/Rể (cưới con của Cụ Tổ) không có cha mẹ trong họ, tạo sớm hơn Cụ Tổ và có generation=1
        {
          ...sampleProfiles[3],
          id: inLawEarlyId,
          fullName: 'Dâu Cưới Đời 2',
          generation: 1,
          createdAt: new Date(now.getTime() - 100),
        },
        ...sampleProfiles,
      ];
      const relsWithTraps: TestRelationship[] = [
        ...sampleRelationships,
        { type: RelationType.SPOUSE, fromId: childRemovedId, toId: inLawEarlyId, active: true },
        { type: RelationType.PARENT_CHILD, fromId: inLawEarlyId, toId: grandChildId, active: true },
      ];

      const { service } = createHarness({
        profiles: profilesWithTraps,
        relationships: relsWithTraps,
        branches: sampleBranches,
      });

      const res = await service.getTreeRoot(memberUser, {});
      expect(res.rootId).toBe(rootId);
      expect(res.nodes.length).toBeGreaterThanOrEqual(5);
    });

    it('fallback sang hồ sơ rời rạc khi dòng họ chưa có bất kỳ cạnh PARENT_CHILD nào (Review 1.1)', async () => {
      const soloId = '30303030-3030-4030-8030-303030303030';
      const { service } = createHarness({
        profiles: [{ ...sampleProfiles[0], id: soloId, fullName: 'Thành Viên Đầu Tiên' }],
        relationships: [],
        branches: [],
      });

      const res = await service.getTreeRoot(memberUser, {});
      expect(res.rootId).toBe(soloId);
      expect(res.nodes).toHaveLength(1);
    });

    it('nhất quán childCount, hasChildren, nodes và getTreeChildren khi Đời 2+ chỉ có con gắn qua vợ/chồng (Review 1.3)', async () => {
      const stepChildId = '40404040-4040-4040-8040-404040404040';
      // Đời 2 (childRemovedId) kết hôn với childSpouseId; chỉ có cạnh childSpouseId -> stepChildId (không có childRemovedId -> stepChildId)
      const profiles: TestProfile[] = [
        ...sampleProfiles.slice(0, 4), // root, rootSpouse, childRemoved, childSpouse
        {
          ...sampleProfiles[4],
          id: stepChildId,
          fullName: 'Con Riêng Của Dâu',
          generation: 3,
        },
      ];
      const relationships: TestRelationship[] = [
        { type: RelationType.SPOUSE, fromId: rootId, toId: rootSpouseId, active: true },
        { type: RelationType.PARENT_CHILD, fromId: rootId, toId: childRemovedId, active: true },
        {
          type: RelationType.PARENT_CHILD,
          fromId: rootSpouseId,
          toId: childRemovedId,
          active: true,
        },
        { type: RelationType.SPOUSE, fromId: childRemovedId, toId: childSpouseId, active: true },
        { type: RelationType.PARENT_CHILD, fromId: childSpouseId, toId: stepChildId, active: true },
      ];

      const { service } = createHarness({ profiles, relationships, branches: sampleBranches });

      const treeRes = await service.getTreeRoot(memberUser, { depth: 3 });
      const gen2Unit = treeRes.childrenByFamilyId[rootId][0];
      expect(gen2Unit.childCount).toBe(0);
      expect(treeRes.childrenByFamilyId[childRemovedId]).toEqual([]);
      expect(treeRes.nodes.find((n) => n.id === childRemovedId)?.data.hasChildren).toBe(false);
      expect(treeRes.nodes.map((n) => n.id)).not.toContain(stepChildId);

      // Mở rộng trực tiếp nút Đời 2 cũng nhất quán (không trả con riêng của vợ/chồng)
      const expandGen2 = await service.getTreeChildren(memberUser, childRemovedId);
      expect(expandGen2.children).toEqual([]);
      expect(expandGen2.nodes).toEqual([]);

      // Gọi trực tiếp bằng ID dâu/rể Đời 2+ (không có cha/mẹ trong họ) cũng cho kết quả nhất quán với hộ huyết thống
      const expandByInLaw = await service.getTreeChildren(memberUser, childSpouseId);
      expect(expandByInLaw.children).toEqual([]);
      expect(expandByInLaw.nodes).toEqual([]);

      // Mở rộng từ root cũng báo childCount = 0 cho hộ Đời 2
      const expandRoot = await service.getTreeChildren(memberUser, rootId);
      expect(expandRoot.children[0].childCount).toBe(0);
    });

    it('chỉ query PARENT_CHILD ở bước 4 (không tải trùng SPOUSE) và kẹp depth phòng thủ khi gọi service trực tiếp (Review 2.1 & 3)', async () => {
      const { service, prisma } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const clampedLow = await service.getTreeRoot(memberUser, { depth: 0 });
      expect(clampedLow.depth).toBe(1);

      const clampedHigh = await service.getTreeRoot(memberUser, { depth: 999 });
      expect(clampedHigh.depth).toBe(MAX_INITIAL_TREE_DEPTH);

      // Mọi lần gọi relationship.findMany trong getTreeRoot đều chỉ định tường minh type (không query không-type kéo trùng SPOUSE)
      const relCalls = (prisma.relationship.findMany as jest.Mock).mock.calls;
      expect(relCalls.length).toBeGreaterThan(0);
      for (const [arg] of relCalls) {
        expect(arg.where.type).toBeDefined();
      }
    });
  });

  // ───────────────────────── GET /api/tree/:profileId/children ─────────────────────────

  describe('GET /api/tree/:profileId/children — mở rộng nhánh con', () => {
    it('trả danh sách con kèm vợ/chồng cùng hàng, che hồ sơ REMOVED và trả nodes/edges tương ứng', async () => {
      const { service } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const res = await service.getTreeChildren(memberUser, rootId);

      expect(res.familyId).toBe(rootId);
      expect(res.parentId).toBe(rootId);
      expect(res.children).toHaveLength(1);
      expect(res.children[0].members).toHaveLength(2);
      expect(res.children[0].members[0]).toMatchObject({
        id: childRemovedId,
        displayName: 'Khuyết danh',
        isAnonymous: true,
        isDeceased: false,
        gender: null,
        birthYear: null,
      });
      expect(res.children[0].members[1]).toMatchObject({
        id: childSpouseId,
        displayName: 'Lê Thị Hoa',
        isSpouse: true,
      });
      expect(res.children[0].childCount).toBe(1);

      expect(res.nodes.map((n) => n.id)).toEqual([childRemovedId, childSpouseId]);
      expect(res.nodes[0].data.spouseIds).toEqual([childSpouseId]);
      expect(res.nodes[0].data.hasChildren).toBe(true);
      expect(res.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: rootId,
            target: childRemovedId,
            type: RelationType.PARENT_CHILD,
          }),
          expect.objectContaining({
            source: rootSpouseId,
            target: childRemovedId,
            type: RelationType.PARENT_CHILD,
          }),
          expect.objectContaining({
            source: childRemovedId,
            target: childSpouseId,
            type: RelationType.SPOUSE,
          }),
        ]),
      );
    });

    it('trả về danh sách rỗng khi nút lá chưa có con', async () => {
      const { service } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const res = await service.getTreeChildren(memberUser, greatGrandChildId);

      expect(res).toEqual({
        familyId: greatGrandChildId,
        parentId: greatGrandChildId,
        children: [],
        nodes: [],
        edges: [],
      });
    });

    it('báo 404 nếu hồ sơ không tồn tại hoặc thuộc dòng họ khác', async () => {
      const foreignProfile: TestProfile = {
        ...sampleProfiles[0],
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        clanId: otherClanId,
      };
      const { service } = createHarness({
        profiles: [...sampleProfiles, foreignProfile],
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      await expect(service.getTreeChildren(memberUser, foreignProfile.id)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.getTreeChildren(memberUser, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
      ).rejects.toThrow(NotFoundException);
    });

    it('gán đúng spouseIds trong getTreeChildren khi người con tái hôn có nhiều vợ/chồng (Review 1.2)', async () => {
      const secondSpouseId = '50505050-5050-4050-8050-505050505050';
      const profiles: TestProfile[] = [
        ...sampleProfiles,
        {
          ...sampleProfiles[3],
          id: secondSpouseId,
          fullName: 'Phạm Thị Kế Thất',
          generation: 2,
          createdAt: new Date(now.getTime() + 10),
        },
      ];
      const relationships: TestRelationship[] = [
        ...sampleRelationships,
        { type: RelationType.SPOUSE, fromId: childRemovedId, toId: secondSpouseId, active: true },
      ];

      const { service } = createHarness({ profiles, relationships, branches: sampleBranches });
      const res = await service.getTreeChildren(memberUser, rootId);

      const childNode = res.nodes.find((n) => n.id === childRemovedId)!;
      const firstSpouseNode = res.nodes.find((n) => n.id === childSpouseId)!;
      const secondSpouseNode = res.nodes.find((n) => n.id === secondSpouseId)!;

      // Người con kết nối cả 2 vợ; nhưng 2 người vợ KHÔNG bị gán là vợ/chồng của nhau
      expect(childNode.data.spouseIds.sort()).toEqual([childSpouseId, secondSpouseId].sort());
      expect(firstSpouseNode.data.spouseIds).toEqual([childRemovedId]);
      expect(secondSpouseNode.data.spouseIds).toEqual([childRemovedId]);
    });

    it('phòng thủ loại trừ unitMemberIdSet khỏi grandChildIds trong getTreeChildren (Review 3)', async () => {
      // Giả lập dữ liệu bất thường có cạnh PARENT_CHILD quay ngược từ con lên cha/mẹ (rootId)
      const relationshipsWithBackEdge: TestRelationship[] = [
        ...sampleRelationships,
        { type: RelationType.PARENT_CHILD, fromId: childRemovedId, toId: rootId, active: true },
      ];
      const { service } = createHarness({
        profiles: sampleProfiles,
        relationships: relationshipsWithBackEdge,
        branches: sampleBranches,
      });

      const res = await service.getTreeChildren(memberUser, rootId);
      // Chỉ đếm grandChildId (1), không đếm rootId quay ngược
      expect(res.children[0].childCount).toBe(1);
    });

    it('gọi trực tiếp GET /api/tree/:inLawId/children trả đủ con huyết thống và cạnh đồng cha/mẹ của hộ Đời 2+', async () => {
      const { service } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const res = await service.getTreeChildren(memberUser, childSpouseId);
      expect(res.children.map((c) => c.id)).toEqual([grandChildId]);
      expect(res.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: childRemovedId,
            target: grandChildId,
            type: RelationType.PARENT_CHILD,
          }),
          expect.objectContaining({
            source: childSpouseId,
            target: grandChildId,
            type: RelationType.PARENT_CHILD,
          }),
        ]),
      );
    });
  });

  // ───────────────────────── Controller & DTO validation ─────────────────────────

  describe('TreeController & GetTreeQueryDto', () => {
    it('ủy quyền đúng cho TreeService ở cả hai endpoint', async () => {
      const { controller } = createHarness({
        profiles: sampleProfiles,
        relationships: sampleRelationships,
        branches: sampleBranches,
      });

      const treeRes = await controller.getTree(memberUser, { depth: 2 });
      expect(treeRes.root?.id).toBe(rootId);
      expect(treeRes.nodes.length).toBeGreaterThan(0);

      const childrenRes = await controller.getChildren(memberUser, rootId);
      expect(childrenRes.parentId).toBe(rootId);
      expect(childrenRes.children).toHaveLength(1);
    });

    it('validate rootId là UUID và depth trong khoảng 1..10', async () => {
      const validDto = plainToInstance(GetTreeQueryDto, { rootId, depth: '4' });
      expect(await validate(validDto)).toHaveLength(0);
      expect(validDto.depth).toBe(4);

      const invalidDto = plainToInstance(GetTreeQueryDto, {
        rootId: 'not-a-uuid',
        depth: '99',
      });
      const errors = await validate(invalidDto);
      expect(errors.map((e) => e.property).sort()).toEqual(['depth', 'rootId']);
    });
  });

  // ───────────────────────── Ảnh chân dung phả hệ (Phase 3) ─────────────────────────

  describe('Ảnh chân dung trên cây gia phả (portraitUrl, chịu lỗi storage)', () => {
    const readyPortrait = {
      storageKey: 'clans/c1/portraits/root.jpg',
      thumbnailKey: 'clans/c1/portraits/root.thumb.webp',
      status: MediaStatus.READY,
    };

    const profilesWithPortraits = (): TestProfile[] =>
      sampleProfiles.map((p) =>
        p.id === rootId || p.id === childRemovedId
          ? { ...p, portraitMedia: readyPortrait }
          : p,
      );

    it('gắn portraitUrl (ưu tiên thumbnail) cho hồ sơ READY và ẩn về null với hồ sơ REMOVED', async () => {
      const resolveSignedUrls = jest
        .fn()
        .mockResolvedValue({
          url: 'https://signed.local/root.jpg',
          thumbnailUrl: 'https://signed.local/root.thumb.webp',
          expiresInSeconds: 1800,
        });

      const { service } = createHarness({
        profiles: profilesWithPortraits(),
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolveSignedUrls },
      });

      const res = await service.getTreeRoot(memberUser, { depth: 3 });
      const rootMember = res.root?.members.find((m) => m.id === rootId);
      expect(rootMember?.portraitUrl).toBe('https://signed.local/root.thumb.webp');
      const rootNode = res.nodes.find((n) => n.id === rootId);
      expect(rootNode?.data.portraitUrl).toBe('https://signed.local/root.thumb.webp');

      const removedMember = res.childrenByFamilyId[res.root!.id]?.[0]?.members.find(
        (m) => m.id === childRemovedId,
      );
      expect(removedMember?.isAnonymous).toBe(true);
      expect(removedMember?.portraitUrl).toBeNull();
      const removedNode = res.nodes.find((n) => n.id === childRemovedId);
      expect(removedNode?.data.isAnonymous).toBe(true);
      expect(removedNode?.data.portraitUrl).toBeNull();
      // Chỉ ký 1 lần cho root (hồ sơ REMOVED bị bỏ qua hoàn toàn)
      expect(resolveSignedUrls).toHaveBeenCalledTimes(1);
    });

    it('gắn portraitUrl đồng nhất vào cả children[].members và nodes[].data khi gọi getTreeChildren', async () => {
      const resolvePreferredSignedUrl = jest
        .fn()
        .mockResolvedValue('https://signed.local/child-spouse.thumb.webp');

      const profilesWithChildPortrait = sampleProfiles.map((p) =>
        p.id === childSpouseId || p.id === childRemovedId
          ? { ...p, portraitMedia: readyPortrait }
          : p,
      );

      const { service } = createHarness({
        profiles: profilesWithChildPortrait,
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolvePreferredSignedUrl },
      });

      const res = await service.getTreeChildren(memberUser, rootId);
      const childSpouseMember = res.children
        .flatMap((u) => u.members)
        .find((m) => m.id === childSpouseId);
      const childSpouseNode = res.nodes.find((n) => n.id === childSpouseId);
      const removedNode = res.nodes.find((n) => n.id === childRemovedId);

      expect(childSpouseMember?.portraitUrl).toBe('https://signed.local/child-spouse.thumb.webp');
      expect(childSpouseNode?.data.portraitUrl).toBe('https://signed.local/child-spouse.thumb.webp');
      expect(removedNode?.data.portraitUrl).toBeNull();
      expect(resolvePreferredSignedUrl).toHaveBeenCalledTimes(1);
    });

    it('không làm sập GET /tree khi Storage/MinIO lỗi ký URL, trả portraitUrl = null an toàn', async () => {
      const resolveSignedUrls = jest.fn().mockRejectedValue(new Error('MinIO down'));

      const { service } = createHarness({
        profiles: profilesWithPortraits(),
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolveSignedUrls },
      });

      const res = await service.getTreeRoot(memberUser, { depth: 2 });
      const rootMember = res.root?.members.find((m) => m.id === rootId);
      expect(rootMember?.id).toBe(rootId);
      expect(rootMember?.portraitUrl).toBeNull();
    });

    it('ưu tiên dùng resolvePreferredSignedUrl (1 lần ký thumbnail thay vì 2) khi MediaService hỗ trợ', async () => {
      const resolvePreferredSignedUrl = jest
        .fn()
        .mockResolvedValue('https://signed.local/root.thumb.webp');
      const resolveSignedUrls = jest.fn();

      const { service } = createHarness({
        profiles: profilesWithPortraits(),
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolvePreferredSignedUrl, resolveSignedUrls },
      });

      const res = await service.getTreeRoot(memberUser, { depth: 2 });
      const rootMember = res.root?.members.find((m) => m.id === rootId);
      expect(rootMember?.portraitUrl).toBe('https://signed.local/root.thumb.webp');
      expect(resolvePreferredSignedUrl).toHaveBeenCalledTimes(1);
      expect(resolvePreferredSignedUrl).toHaveBeenCalledWith(readyPortrait, 'thumb');
      expect(resolveSignedUrls).not.toHaveBeenCalled();
    });

    it('ẩn portraitUrl trên cây gia phả khi chủ hồ sơ đặt avatarScope = PRIVATE (chỉ chủ hồ sơ và Trưởng họ xem được)', async () => {
      const resolvePreferredSignedUrl = jest
        .fn()
        .mockResolvedValue('https://signed.local/private.thumb.webp');

      const profilesWithPrivatePortrait: TestProfile[] = sampleProfiles.map((p) =>
        p.id === rootId
          ? {
              ...p,
              accountId: 'acc-owner',
              portraitMedia: readyPortrait,
              privacy: { avatarScope: VisibilityScope.PRIVATE },
            }
          : p,
      );

      const { service } = createHarness({
        profiles: profilesWithPrivatePortrait,
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolvePreferredSignedUrl },
      });

      const regularMember: AuthUser = {
        id: 'acc-regular',
        profileId: grandChildId,
        clanId,
        profileLinks: [{ clanId, profileId: grandChildId }],
        roles: [],
      };

      const forOther = await service.getTreeRoot(regularMember, { depth: 2 });
      expect(forOther.root?.members.find((m) => m.id === rootId)?.portraitUrl).toBeNull();
      expect(forOther.nodes.find((n) => n.id === rootId)?.data.portraitUrl).toBeNull();
      expect(resolvePreferredSignedUrl).not.toHaveBeenCalled();

      // Trưởng họ vẫn xem được
      const forClanHead = await service.getTreeRoot(memberUser, { depth: 2 });
      expect(forClanHead.root?.members.find((m) => m.id === rootId)?.portraitUrl).toBe(
        'https://signed.local/private.thumb.webp',
      );
      expect(forClanHead.nodes.find((n) => n.id === rootId)?.data.portraitUrl).toBe(
        'https://signed.local/private.thumb.webp',
      );
      expect(resolvePreferredSignedUrl).toHaveBeenCalledTimes(1);
    });

    it('fallback sang account.avatarMedia (READY) khi portraitMedia rỗng, tôn trọng avatarScope và ẩn với hồ sơ REMOVED', async () => {
      const accountAvatar = {
        storageKey: 'avatars/account-avatar.webp',
        thumbnailKey: 'avatars/account-avatar.thumb.webp',
        status: MediaStatus.READY,
      };
      const resolvePreferredSignedUrl = jest
        .fn()
        .mockResolvedValue('https://signed.local/account-avatar.thumb.webp');

      const profilesWithAccountAvatar: TestProfile[] = sampleProfiles.map((p) => {
        if (p.id === rootId) {
          return {
            ...p,
            accountId: 'acc-root',
            portraitMedia: null,
            account: { avatarMedia: accountAvatar },
            privacy: { avatarScope: VisibilityScope.CLAN },
          };
        }
        if (p.id === childSpouseId) {
          return {
            ...p,
            accountId: 'acc-child',
            portraitMedia: null,
            account: { avatarMedia: accountAvatar },
            privacy: { avatarScope: VisibilityScope.PRIVATE },
          };
        }
        if (p.id === childRemovedId) {
          return {
            ...p,
            status: MemberStatus.REMOVED,
            accountId: 'acc-removed',
            portraitMedia: null,
            account: { avatarMedia: accountAvatar },
          };
        }
        return p;
      });

      const { service } = createHarness({
        profiles: profilesWithAccountAvatar,
        relationships: sampleRelationships,
        branches: sampleBranches,
        media: { resolvePreferredSignedUrl },
      });

      const regularMember: AuthUser = {
        id: 'acc-regular',
        profileId: grandChildId,
        clanId,
        profileLinks: [{ clanId, profileId: grandChildId }],
        roles: [],
      };

      const res = await service.getTreeRoot(regularMember, { depth: 2 });
      expect(res.root?.members.find((m) => m.id === rootId)?.portraitUrl).toBe(
        'https://signed.local/account-avatar.thumb.webp',
      );
      expect(res.nodes.find((n) => n.id === childSpouseId)?.data.portraitUrl).toBeNull();
      expect(res.nodes.find((n) => n.id === childRemovedId)?.data.portraitUrl).toBeNull();
    });
  });

  // ───────────────────────── Gốc cây cố định, viewerPlacement & GET /tree/unplaced (1.2) ─────────────────────────

  describe('Gốc cây cố định, unconnectedCount/connectedProfiles, viewerPlacement và GET /api/tree/unplaced', () => {
    const branch2Id = '22222222-2222-4222-8222-222222222229';
    const clusterParentId = 'aaaaaaaa-1111-4111-8111-111111111111';
    const clusterChildId = 'aaaaaaaa-2222-4222-8222-222222222222';
    const waitingBranch2Id = 'aaaaaaaa-3333-4333-8333-333333333333';
    const removedUnplacedId = 'aaaaaaaa-4444-4444-8444-444444444444';

    const extraProfiles: TestProfile[] = [
      ...sampleProfiles,
      {
        id: clusterParentId,
        clanId,
        branchId,
        accountId: 'acc-cluster-parent',
        fullName: 'Cụm Rời Cha',
        gender: Gender.MALE,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 3,
        createdAt: new Date(now.getTime() + 100),
      },
      {
        id: clusterChildId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Cụm Rời Con',
        gender: Gender.FEMALE,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 4,
        createdAt: new Date(now.getTime() + 101),
      },
      {
        id: waitingBranch2Id,
        clanId,
        branchId: branch2Id,
        accountId: 'acc-waiting-b2',
        fullName: 'Chờ Xếp Chi Hai',
        gender: Gender.MALE,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: null,
        createdAt: new Date(now.getTime() + 102),
      },
      {
        id: removedUnplacedId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Đã Xóa Rời',
        gender: Gender.MALE,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.REMOVED,
        generation: null,
        createdAt: new Date(now.getTime() + 103),
      },
    ];

    const extraRelationships: TestRelationship[] = [
      ...sampleRelationships,
      {
        type: RelationType.PARENT_CHILD,
        fromId: clusterParentId,
        toId: clusterChildId,
        active: true,
      },
    ];

    it('ưu tiên query.rootId > Clan.rootProfileId > heuristic và luôn tính connected/unconnected/viewerPlacement theo gốc của dòng họ', async () => {
      const { service } = createHarness({
        profiles: extraProfiles,
        relationships: extraRelationships,
        branches: [...sampleBranches, { id: branch2Id, name: 'Chi Thứ' }],
        clanRootProfileId: rootId,
      });

      // Khi xem từ gốc mặc định: 6 hồ sơ nối với rootId, 3 hồ sơ không REMOVED chờ xếp (gồm cả cụm rời 2 người + 1 người chi 2; loại removedUnplacedId)
      const defaultRes = await service.getTreeRoot(memberUser, { depth: 3 });
      expect(defaultRes.rootId).toBe(rootId);
      expect(defaultRes.connectedProfiles).toBe(6);
      expect(defaultRes.unconnectedCount).toBe(3);
      expect(defaultRes.viewerPlacement).toBe('PLACED');

      // Khi xem từ query.rootId là một nhánh con (grandChildId): rootId đổi theo query, nhưng connectedProfiles/unconnectedCount vẫn tính theo gốc dòng họ (rootId)
      const subRes = await service.getTreeRoot(memberUser, { rootId: grandChildId, depth: 2 });
      expect(subRes.rootId).toBe(grandChildId);
      expect(subRes.connectedProfiles).toBe(6);
      expect(subRes.unconnectedCount).toBe(3);
      expect(subRes.viewerPlacement).toBe('PLACED');

      // Người xem thuộc cụm rời nhận viewerPlacement = 'WAITING'
      const waitingViewer: AuthUser = {
        id: 'acc-cluster-parent',
        profileId: clusterParentId,
        clanId,
        profileLinks: [{ clanId, profileId: clusterParentId }],
        roles: [],
      };
      const waitingRes = await service.getTreeRoot(waitingViewer, { depth: 2 });
      expect(waitingRes.viewerPlacement).toBe('WAITING');
    });

    it('GET /api/tree/unplaced: Trưởng họ thấy toàn họ (có phân trang cursor), Trưởng chi chỉ thấy chi mình, người thường và KTV bị 403', async () => {
      const { controller } = createHarness({
        profiles: extraProfiles,
        relationships: extraRelationships,
        branches: [...sampleBranches, { id: branch2Id, name: 'Chi Thứ' }],
        clanRootProfileId: rootId,
      });

      // Trưởng họ thấy đủ 3 hồ sơ chờ xếp vị trí (loại REMOVED), hỗ trợ phân trang cursor
      const page1 = await controller.getUnplaced(memberUser, { limit: 2 });
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toBe(page1.items[1].id);
      expect(page1.items[0]).toEqual({
        id: waitingBranch2Id,
        fullName: 'Chờ Xếp Chi Hai',
        gender: Gender.MALE,
        generation: null,
        branchId: branch2Id,
        branchName: 'Chi Thứ',
        hasAccount: true,
      });

      const page2 = await controller.getUnplaced(memberUser, {
        limit: 2,
        cursor: page1.nextCursor!,
      });
      expect(page2.items).toHaveLength(1);
      expect(page2.nextCursor).toBeNull();
      expect([...page1.items, ...page2.items].map((i) => i.id).sort()).toEqual(
        [clusterParentId, clusterChildId, waitingBranch2Id].sort(),
      );

      // Trưởng chi Chi Trưởng chỉ thấy 2 hồ sơ thuộc Chi Trưởng
      const branchHeadUser: AuthUser = {
        id: 'acc-branch-head',
        profileId: grandChildId,
        clanId,
        profileLinks: [{ clanId, profileId: grandChildId }],
        roles: [{ type: RoleType.BRANCH_HEAD, clanId, branchId }],
      };
      const branchRes = await controller.getUnplaced(branchHeadUser, {});
      expect(branchRes.items.map((i) => i.id).sort()).toEqual(
        [clusterParentId, clusterChildId].sort(),
      );

      // Thành viên thường và KTV bị 403
      const regularMember: AuthUser = {
        id: 'acc-reg',
        profileId: grandChildId,
        clanId,
        profileLinks: [{ clanId, profileId: grandChildId }],
        roles: [],
      };
      await expect(controller.getUnplaced(regularMember, {})).rejects.toThrow(ForbiddenException);
      await expect(controller.getUnplaced(techSupportUser, {})).rejects.toThrow(ForbiddenException);
      await expect(controller.getUnplaced(unlinkedUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('không dùng id.notIn trong memberProfile.count/findMany và giữ nút REMOVED làm cầu nối khi đếm unplaced (PR 3B)', async () => {
      const isolatedId = 'p-isolated-pr3b';
      const removedIsolatedId = 'p-removed-isolated-pr3b';
      const { controller, prisma, treeRepo } = createHarness({
        profiles: [
          ...sampleProfiles,
          {
            id: isolatedId,
            clanId,
            branchId,
            accountId: null,
            fullName: 'Hồ Sơ Lẻ',
            gender: Gender.MALE,
            birthDate: null,
            deathDate: null,
            deathCalendar: null,
            status: MemberStatus.ALIVE,
            generation: null,
            createdAt: new Date(now.getTime() + 10),
          },
          {
            id: removedIsolatedId,
            clanId,
            branchId,
            accountId: null,
            fullName: 'Hồ Sơ Xóa Mềm Lẻ',
            gender: Gender.FEMALE,
            birthDate: null,
            deathDate: null,
            deathCalendar: null,
            status: MemberStatus.REMOVED,
            generation: null,
            createdAt: new Date(now.getTime() + 11),
          },
        ],
        relationships: sampleRelationships,
        branches: sampleBranches,
        clanRootProfileId: rootId,
      });

      const tree = await controller.getTree(memberUser, {});
      // Chỉ hồ sơ lẻ ALIVE là unplaced; grandChild & greatGrandChild nối qua childRemovedId (REMOVED) vẫn được tính là connected
      expect(tree.unconnectedCount).toBe(1);
      expect(tree.connectedProfiles).toBe(6);
      expect(tree.viewerPlacement).toBe('PLACED');
      expect(treeRepo.getPlacementSummary).toHaveBeenCalledWith(clanId, rootId, rootId);

      const unplaced = await controller.getUnplaced(memberUser, {});
      expect(unplaced.items.map((i) => i.id)).toEqual([isolatedId]);
      expect(treeRepo.listUnplacedProfiles).toHaveBeenCalledTimes(1);

      const countCalls = (prisma.memberProfile.count as jest.Mock).mock.calls;
      const findManyCalls = (prisma.memberProfile.findMany as jest.Mock).mock.calls;
      for (const call of [...countCalls, ...findManyCalls]) {
        const idFilter = call[0]?.where?.id;
        expect(idFilter?.notIn).toBeUndefined();
      }
    });

    it('GET /api/tree/unplaced: xử lý cursor không hợp lệ (400), dòng họ chưa có gốc (rỗng), và tách đúng hồ sơ branchId = null giữa Trưởng họ & Trưởng chi (PR 3B)', async () => {
      const noBranchUnplacedId = 'aaaaaaaa-5555-4555-8555-555555555555';
      const { controller, treeRepo } = createHarness({
        profiles: [
          ...extraProfiles,
          {
            id: noBranchUnplacedId,
            clanId,
            branchId: null,
            accountId: null,
            fullName: 'Chờ Xếp Chưa Phân Chi',
            gender: Gender.FEMALE,
            birthDate: null,
            deathDate: null,
            deathCalendar: null,
            status: MemberStatus.ALIVE,
            generation: null,
            createdAt: new Date(now.getTime() + 104),
          },
        ],
        relationships: extraRelationships,
        branches: [...sampleBranches, { id: branch2Id, name: 'Chi Thứ' }],
        clanRootProfileId: rootId,
      });

      // Cursor không tồn tại trong dòng họ -> 400 BadRequestException
      await expect(
        controller.getUnplaced(memberUser, {
          cursor: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        }),
      ).rejects.toThrow('Con trỏ phân trang không hợp lệ');

      // Trưởng họ thấy cả hồ sơ chưa phân chi (branchId = null)
      const headRes = await controller.getUnplaced(memberUser, {});
      expect(headRes.items.map((i) => i.id)).toContain(noBranchUnplacedId);

      // Trưởng chi (kể cả khi role lặp branchId) chỉ thấy chi mình quản lý, không thấy hồ sơ branchId = null
      const multiBranchHead: AuthUser = {
        id: 'acc-multi-branch',
        profileId: grandChildId,
        clanId,
        profileLinks: [{ clanId, profileId: grandChildId }],
        roles: [
          { type: RoleType.BRANCH_HEAD, clanId, branchId },
          { type: RoleType.BRANCH_HEAD, clanId, branchId },
          { type: RoleType.BRANCH_HEAD, clanId, branchId: branch2Id },
        ],
      };
      const multiRes = await controller.getUnplaced(multiBranchHead, {});
      expect(multiRes.items.map((i) => i.id)).not.toContain(noBranchUnplacedId);
      expect(multiRes.items.map((i) => i.id).sort()).toEqual(
        [clusterParentId, clusterChildId, waitingBranch2Id].sort(),
      );
      expect(treeRepo.listUnplacedProfiles).toHaveBeenLastCalledWith(
        expect.objectContaining({
          managedBranchIds: [branchId, branch2Id],
        }),
      );

      // Dòng họ chưa có hồ sơ gốc -> trả rỗng an toàn
      const emptyHarness = createHarness({ profiles: [], relationships: [], branches: [] });
      await expect(emptyHarness.controller.getUnplaced(memberUser, {})).resolves.toEqual({
        items: [],
        nextCursor: null,
      });
    });
  });

  // ───────────────────────── Trạng thái ly hôn trên cây (ADR-0014) ─────────────────────────

  describe('Trạng thái ly hôn trên cây gia phả (ADR-0014)', () => {
    const gen2PrimaryId = '61111111-1111-4111-8111-111111111111';
    const exSpouseId = '62222222-2222-4222-8222-222222222222';
    const currentSpouseId = '63333333-3333-4333-8333-333333333333';
    const sharedChildId = '64444444-4444-4444-8444-444444444444';

    const divorcedTreeProfiles: TestProfile[] = [
      sampleProfiles[0], // rootId
      sampleProfiles[1], // rootSpouseId
      {
        id: gen2PrimaryId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Nguyễn Văn Hùng',
        gender: Gender.MALE,
        birthDate: new Date('1970-01-01T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 2,
        createdAt: new Date(now.getTime() + 10),
      },
      {
        id: exSpouseId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Trần Thị Cũ',
        gender: Gender.FEMALE,
        birthDate: new Date('1972-02-02T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 2,
        // Tạo sớm hơn vợ hiện tại để kiểm chứng sắp xếp ưu tiên người đang hôn nhân
        createdAt: new Date(now.getTime() + 11),
      },
      {
        id: currentSpouseId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Lê Thị Hiện Tại',
        gender: Gender.FEMALE,
        birthDate: new Date('1975-03-03T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 2,
        createdAt: new Date(now.getTime() + 20),
      },
      {
        id: sharedChildId,
        clanId,
        branchId,
        accountId: null,
        fullName: 'Nguyễn Văn Con Chung',
        gender: Gender.MALE,
        birthDate: new Date('2000-04-04T00:00:00.000Z'),
        deathDate: null,
        deathCalendar: null,
        status: MemberStatus.ALIVE,
        generation: 3,
        createdAt: new Date(now.getTime() + 30),
      },
    ];

    const divorcedTreeRelationships: TestRelationship[] = [
      { type: RelationType.SPOUSE, fromId: rootId, toId: rootSpouseId, endReason: null, active: true },
      { type: RelationType.PARENT_CHILD, fromId: rootId, toId: gen2PrimaryId, active: true },
      { type: RelationType.PARENT_CHILD, fromId: rootSpouseId, toId: gen2PrimaryId, active: true },
      {
        type: RelationType.SPOUSE,
        fromId: gen2PrimaryId,
        toId: exSpouseId,
        endReason: RelationshipEndReason.DIVORCED,
        active: true,
      },
      {
        type: RelationType.SPOUSE,
        fromId: gen2PrimaryId,
        toId: currentSpouseId,
        endReason: null,
        active: true,
      },
      { type: RelationType.PARENT_CHILD, fromId: gen2PrimaryId, toId: sharedChildId, active: true },
      { type: RelationType.PARENT_CHILD, fromId: exSpouseId, toId: sharedChildId, active: true },
    ];

    it('getTreeRoot: giữ cả hai vợ/chồng trên cây, xếp đang hôn nhân trước đã ly hôn, gán đúng isDivorced và con chung giữ đủ parentMemberIds', async () => {
      const { service } = createHarness({
        profiles: divorcedTreeProfiles,
        relationships: divorcedTreeRelationships,
        branches: sampleBranches,
        clanRootProfileId: rootId,
      });

      const res = await service.getTreeRoot(memberUser, { depth: 3 });

      const gen2Unit = res.childrenByFamilyId[rootId][0];
      expect(gen2Unit.members.map((m) => m.id)).toEqual([
        gen2PrimaryId,
        currentSpouseId,
        exSpouseId,
      ]);
      expect(gen2Unit.members[0].isDivorced).toBe(false);
      expect(gen2Unit.members[1].isDivorced).toBe(false);
      expect(gen2Unit.members[2].isDivorced).toBe(true);

      // Kiểm tra tương ứng trên nodes
      expect(res.nodes.find((n) => n.id === gen2PrimaryId)?.data.isDivorced).toBe(false);
      expect(res.nodes.find((n) => n.id === currentSpouseId)?.data.isDivorced).toBe(false);
      expect(res.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(true);

      // Kiểm tra cạnh SPOUSE và PARENT_CHILD
      const marriedEdge = res.edges.find(
        (e) =>
          e.type === RelationType.SPOUSE &&
          [e.source, e.target].sort().join(':') === [gen2PrimaryId, currentSpouseId].sort().join(':'),
      );
      const divorcedEdge = res.edges.find(
        (e) =>
          e.type === RelationType.SPOUSE &&
          [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
      );
      expect(marriedEdge?.isDivorced).toBe(false);
      expect(divorcedEdge?.isDivorced).toBe(true);
      expect(
        res.edges.filter((e) => e.type === RelationType.PARENT_CHILD).every((e) => !e.isDivorced),
      ).toBe(true);

      // Con chung giữ đủ cả hai parentMemberIds (cha + mẹ đã ly hôn)
      const childUnit = res.childrenByFamilyId[gen2PrimaryId][0];
      expect(childUnit.id).toBe(sharedChildId);
      expect(childUnit.parentMemberIds?.sort()).toEqual([gen2PrimaryId, exSpouseId].sort());
    });

    it('getTreeChildren: giữ cả hai vợ/chồng, đúng thứ tự, đúng isDivorced trên thành viên/cạnh và con chung giữ đủ parentMemberIds', async () => {
      const { service } = createHarness({
        profiles: divorcedTreeProfiles,
        relationships: divorcedTreeRelationships,
        branches: sampleBranches,
        clanRootProfileId: rootId,
      });

      const gen2Res = await service.getTreeChildren(memberUser, rootId);
      expect(gen2Res.children).toHaveLength(1);
      expect(gen2Res.children[0].members.map((m) => m.id)).toEqual([
        gen2PrimaryId,
        currentSpouseId,
        exSpouseId,
      ]);
      expect(gen2Res.children[0].members[0].isDivorced).toBe(false);
      expect(gen2Res.children[0].members[1].isDivorced).toBe(false);
      expect(gen2Res.children[0].members[2].isDivorced).toBe(true);

      expect(gen2Res.nodes.find((n) => n.id === currentSpouseId)?.data.isDivorced).toBe(false);
      expect(gen2Res.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(true);

      const divorcedEdge = gen2Res.edges.find(
        (e) =>
          e.type === RelationType.SPOUSE &&
          [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
      );
      const marriedEdge = gen2Res.edges.find(
        (e) =>
          e.type === RelationType.SPOUSE &&
          [e.source, e.target].sort().join(':') === [gen2PrimaryId, currentSpouseId].sort().join(':'),
      );
      expect(divorcedEdge?.isDivorced).toBe(true);
      expect(marriedEdge?.isDivorced).toBe(false);
      expect(
        gen2Res.edges
          .filter((e) => e.type === RelationType.PARENT_CHILD)
          .every((e) => !e.isDivorced),
      ).toBe(true);

      // Mở rộng tiếp từ gen2PrimaryId: con chung giữ đủ cả hai parentMemberIds
      const gen3Res = await service.getTreeChildren(memberUser, gen2PrimaryId);
      expect(gen3Res.children).toHaveLength(1);
      expect(gen3Res.children[0].id).toBe(sharedChildId);
      expect(gen3Res.children[0].parentMemberIds?.sort()).toEqual(
        [gen2PrimaryId, exSpouseId].sort(),
      );
    });

    it('che isDivorced về false ở cả thành viên và cạnh khi một trong hai hồ sơ là REMOVED (cả getTreeRoot và getTreeChildren)', async () => {
      const removedSpouseProfiles = divorcedTreeProfiles.map((p) =>
        p.id === exSpouseId ? { ...p, status: MemberStatus.REMOVED } : p,
      );
      const { service: svcRemovedSpouse } = createHarness({
        profiles: removedSpouseProfiles,
        relationships: divorcedTreeRelationships,
        branches: sampleBranches,
        clanRootProfileId: rootId,
      });

      const rootRes1 = await svcRemovedSpouse.getTreeRoot(memberUser, { depth: 3 });
      expect(rootRes1.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(false);
      expect(
        rootRes1.edges.find(
          (e) =>
            e.type === RelationType.SPOUSE &&
            [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
        )?.isDivorced,
      ).toBe(false);

      const childrenRes1 = await svcRemovedSpouse.getTreeChildren(memberUser, rootId);
      expect(childrenRes1.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(false);
      expect(
        childrenRes1.edges.find(
          (e) =>
            e.type === RelationType.SPOUSE &&
            [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
        )?.isDivorced,
      ).toBe(false);

      // Trường hợp chủ hộ là REMOVED
      const removedPrimaryProfiles = divorcedTreeProfiles.map((p) =>
        p.id === gen2PrimaryId ? { ...p, status: MemberStatus.REMOVED } : p,
      );
      const { service: svcRemovedPrimary } = createHarness({
        profiles: removedPrimaryProfiles,
        relationships: divorcedTreeRelationships,
        branches: sampleBranches,
        clanRootProfileId: rootId,
      });

      const rootRes2 = await svcRemovedPrimary.getTreeRoot(memberUser, { depth: 3 });
      expect(rootRes2.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(false);
      expect(
        rootRes2.edges.find(
          (e) =>
            e.type === RelationType.SPOUSE &&
            [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
        )?.isDivorced,
      ).toBe(false);

      const childrenRes2 = await svcRemovedPrimary.getTreeChildren(memberUser, rootId);
      expect(childrenRes2.nodes.find((n) => n.id === exSpouseId)?.data.isDivorced).toBe(false);
      expect(
        childrenRes2.edges.find(
          (e) =>
            e.type === RelationType.SPOUSE &&
            [e.source, e.target].sort().join(':') === [gen2PrimaryId, exSpouseId].sort().join(':'),
        )?.isDivorced,
      ).toBe(false);
    });
  });
});
