import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CalendarType, Gender, MemberStatus, RelationType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_INITIAL_TREE_DEPTH,
  GetTreeQueryDto,
  TreeBranchChildrenResponseDto,
  TreeFamilyUnitDto,
  TreeGraphEdgeDto,
  TreeGraphNodeDto,
  TreeMemberDto,
  TreeRootResponseDto,
} from './dto';
import { ANONYMOUS_MEMBER_NAME, TreeRepository } from './tree.repository';

export {
  TreeBranchChildrenResponseDto,
  TreeFamilyUnitDto,
  TreeGraphEdgeDto,
  TreeGraphNodeDto,
  TreeMemberDto,
  TreeRootResponseDto,
} from './dto';

interface ProfileRow {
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
}

interface RelationshipRow {
  type: RelationType;
  fromId: string;
  toId: string;
}

const PROFILE_SELECT = {
  id: true,
  clanId: true,
  branchId: true,
  accountId: true,
  fullName: true,
  gender: true,
  birthDate: true,
  deathDate: true,
  deathCalendar: true,
  status: true,
  generation: true,
  createdAt: true,
} as const;

function extractYear(date: Date | null): number | null {
  if (!date) return null;
  const year = date.getUTCFullYear();
  return Number.isFinite(year) ? year : null;
}

function sanitizeMember(
  profile: ProfileRow,
  isSpouse: boolean,
  branchNameById: ReadonlyMap<string, string>,
): TreeMemberDto {
  const branchName = profile.branchId ? (branchNameById.get(profile.branchId) ?? null) : null;

  // BR-13: Hồ sơ xóa mềm (REMOVED / KHUYET_DANH) giữ nguyên node & cạnh cầu nối nhưng che toàn bộ thông tin cá nhân.
  if (profile.status === MemberStatus.REMOVED) {
    return {
      id: profile.id,
      displayName: ANONYMOUS_MEMBER_NAME,
      status: MemberStatus.REMOVED,
      isAnonymous: true,
      isDeceased: false,
      isSpouse,
      gender: null,
      generation: profile.generation,
      branchId: profile.branchId,
      branchName,
      birthYear: null,
      deathYear: null,
      deathCalendar: null,
      hasAccount: false,
    };
  }

  return {
    id: profile.id,
    displayName: profile.fullName,
    status: profile.status,
    isAnonymous: false,
    isDeceased: profile.status === MemberStatus.DECEASED,
    isSpouse,
    gender: profile.gender,
    generation: profile.generation,
    branchId: profile.branchId,
    branchName,
    birthYear: extractYear(profile.birthDate),
    deathYear: extractYear(profile.deathDate),
    deathCalendar: profile.deathCalendar,
    hasAccount: profile.accountId !== null,
  };
}

function compareProfiles(a: ProfileRow, b: ProfileRow): number {
  const genA = a.generation ?? Number.MAX_SAFE_INTEGER;
  const genB = b.generation ?? Number.MAX_SAFE_INTEGER;
  if (genA !== genB) return genA - genB;
  const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

function buildGraphEdges(
  relationships: readonly RelationshipRow[],
  allowedNodeIds: ReadonlySet<string>,
  extraAllowedSources?: ReadonlySet<string>,
): TreeGraphEdgeDto[] {
  const seen = new Set<string>();
  const edges: TreeGraphEdgeDto[] = [];

  for (const rel of relationships) {
    if (rel.fromId === rel.toId) continue;

    if (rel.type === RelationType.PARENT_CHILD) {
      const validSource =
        allowedNodeIds.has(rel.fromId) || Boolean(extraAllowedSources?.has(rel.fromId));
      if (!validSource || !allowedNodeIds.has(rel.toId)) continue;

      const edgeId = `parent-child:${rel.fromId}->${rel.toId}`;
      if (seen.has(edgeId)) continue;
      seen.add(edgeId);
      edges.push({
        id: edgeId,
        source: rel.fromId,
        target: rel.toId,
        type: RelationType.PARENT_CHILD,
      });
    } else if (rel.type === RelationType.SPOUSE) {
      if (!allowedNodeIds.has(rel.fromId) || !allowedNodeIds.has(rel.toId)) continue;

      const [a, b] = rel.fromId < rel.toId ? [rel.fromId, rel.toId] : [rel.toId, rel.fromId];
      const edgeId = `spouse:${a}<->${b}`;
      if (seen.has(edgeId)) continue;
      seen.add(edgeId);
      edges.push({
        id: edgeId,
        source: a,
        target: b,
        type: RelationType.SPOUSE,
      });
    }
  }

  return edges;
}

/**
 * Service nghiệp vụ dựng cây gia phả trực quan (B3-02 / UC-16, UI-09).
 *
 * - Ủy quyền truy vấn đệ quy sang `TreeRepository.getDescendants` (PostgreSQL Recursive CTE, B3-01)
 *   thay vì nạp toàn bộ dòng họ vào bộ nhớ ứng dụng.
 * - Kiểm tra quyền bằng `PolicyService.assertMember(user)` + xác nhận đúng `clanId`.
 * - Trả đồng thời `{ nodes, edges }` chuẩn hóa cho React Flow + dagre và cấu trúc hộ gia đình
 *   (`root`, `childrenByFamilyId`, `children`) để tương thích hoàn toàn với UI-09 hiện có.
 */
@Injectable()
export class TreeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly treeRepo: TreeRepository,
  ) {}

  /**
   * Kiểm tra tài khoản đã liên kết hồ sơ thành viên (`assertMember`) và xác định `clanId` hợp lệ.
   * Tài khoản chưa liên kết hồ sơ bị chặn với HTTP 403 (`ForbiddenException`).
   */
  private resolveMemberClanId(user: AuthUser): string {
    this.policy.assertMember(user);

    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }

    this.policy.assertMember(user, clanId);
    return clanId;
  }

  private async resolveRootProfile(
    clanId: string,
    requestedRootId?: string,
  ): Promise<ProfileRow | null> {
    if (requestedRootId) {
      const requested = await this.prisma.memberProfile.findFirst({
        where: { id: requestedRootId, clanId },
        select: PROFILE_SELECT,
      });
      if (!requested) {
        throw new NotFoundException('Không tìm thấy hồ sơ gốc trên cây gia phả');
      }
      return requested;
    }

    // Mặc định chọn Thủy tổ: hồ sơ chưa có cha/mẹ active trong dòng họ, đời nhỏ nhất, tạo sớm nhất.
    const primaryRoot = await this.prisma.memberProfile.findFirst({
      where: {
        clanId,
        relationsTo: {
          none: {
            type: RelationType.PARENT_CHILD,
            active: true,
            from: { clanId },
          },
        },
      },
      select: PROFILE_SELECT,
      orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    if (primaryRoot) return primaryRoot;

    // Fallback phòng thủ nếu dữ liệu toàn bộ có vòng khép kín.
    return this.prisma.memberProfile.findFirst({
      where: { clanId },
      select: PROFILE_SELECT,
      orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * UC-16: `GET /api/tree?rootId=&depth=`
   * - Nếu dòng họ chưa có hồ sơ: trả HTTP 200 với `{ root: null, nodes: [], edges: [] }`.
   * - Dùng `TreeRepository.getDescendants` (CTE) lấy hậu duệ trong phạm vi `depth - 1` đời,
   *   kèm vợ/chồng cùng hàng (`SPOUSE`) và số con trực tiếp (`childCount`) cho từng hộ.
   */
  async getTreeRoot(user: AuthUser, query: GetTreeQueryDto): Promise<TreeRootResponseDto> {
    const clanId = this.resolveMemberClanId(user);
    const depth = query.depth ?? DEFAULT_INITIAL_TREE_DEPTH;

    const [totalProfiles, branches] = await Promise.all([
      this.prisma.memberProfile.count({ where: { clanId } }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);

    if (totalProfiles === 0 && !query.rootId) {
      return {
        clanId,
        rootId: null,
        depth,
        totalProfiles: 0,
        connectedProfiles: 0,
        unconnectedCount: 0,
        root: null,
        childrenByFamilyId: {},
        branches,
        nodes: [],
        edges: [],
      };
    }

    const rootProfile = await this.resolveRootProfile(clanId, query.rootId);
    if (!rootProfile) {
      return {
        clanId,
        rootId: null,
        depth,
        totalProfiles,
        connectedProfiles: 0,
        unconnectedCount: totalProfiles,
        root: null,
        childrenByFamilyId: {},
        branches,
        nodes: [],
        edges: [],
      };
    }

    // 1. Lấy vợ/chồng của nút gốc để ghép cặp cùng hàng và duyệt hậu duệ của cả hộ gốc.
    const rootSpouseRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.SPOUSE,
        OR: [{ fromId: rootProfile.id }, { toId: rootProfile.id }],
        from: { clanId },
        to: { clanId },
      },
      select: { type: true, fromId: true, toId: true },
    });
    const rootSpouseIds = Array.from(
      new Set(
        rootSpouseRels
          .map((r) => (r.fromId === rootProfile.id ? r.toId : r.fromId))
          .filter((id) => id !== rootProfile.id),
      ),
    );
    const rootUnitMemberIds = [rootProfile.id, ...rootSpouseIds];

    // 2. Truy vấn hậu duệ theo độ sâu bằng PostgreSQL Recursive CTE (TreeRepository, B3-01).
    const descendantHops = depth - 1;
    const descendantIds = new Set<string>();
    if (descendantHops >= 1) {
      const descendantLists = await Promise.all(
        rootUnitMemberIds.map((memberId) =>
          this.treeRepo.getDescendants(memberId, descendantHops, clanId),
        ),
      );
      for (const list of descendantLists) {
        for (const node of list) {
          if (!rootUnitMemberIds.includes(node.id)) {
            descendantIds.add(node.id);
          }
        }
      }
    }

    // 3. Lấy vợ/chồng của các hậu duệ trong phạm vi để xếp vợ/chồng cùng hàng.
    const descendantIdArray = Array.from(descendantIds);
    const descendantSpouseRels =
      descendantIdArray.length > 0
        ? await this.prisma.relationship.findMany({
            where: {
              active: true,
              type: RelationType.SPOUSE,
              OR: [{ fromId: { in: descendantIdArray } }, { toId: { in: descendantIdArray } }],
              from: { clanId },
              to: { clanId },
            },
            select: { type: true, fromId: true, toId: true },
          })
        : [];

    const scopedIdSet = new Set<string>([...rootUnitMemberIds, ...descendantIdArray]);
    for (const rel of descendantSpouseRels) {
      scopedIdSet.add(rel.fromId);
      scopedIdSet.add(rel.toId);
    }
    const scopedIds = Array.from(scopedIdSet);

    // 4. Nạp thông tin chi tiết các hồ sơ trong phạm vi, các cạnh nội bộ, số con trực tiếp và hồ sơ rời rạc.
    const [scopedProfiles, scopedRelationships, outgoingChildRels, unconnectedCount] =
      await Promise.all([
        this.prisma.memberProfile.findMany({
          where: { clanId, id: { in: scopedIds } },
          select: PROFILE_SELECT,
          orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.relationship.findMany({
          where: {
            active: true,
            fromId: { in: scopedIds },
            toId: { in: scopedIds },
            from: { clanId },
            to: { clanId },
          },
          select: { type: true, fromId: true, toId: true },
        }),
        this.prisma.relationship.findMany({
          where: {
            active: true,
            type: RelationType.PARENT_CHILD,
            fromId: { in: scopedIds },
            to: { clanId },
          },
          select: { fromId: true, toId: true },
        }),
        this.prisma.memberProfile.count({
          where: {
            clanId,
            id: { not: rootProfile.id },
            relationsFrom: { none: { active: true } },
            relationsTo: { none: { active: true } },
          },
        }),
      ]);

    const profileById = new Map<string, ProfileRow>(scopedProfiles.map((p) => [p.id, p]));
    if (!profileById.has(rootProfile.id)) {
      profileById.set(rootProfile.id, rootProfile);
    }
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));

    const childrenMap = new Map<string, Set<string>>();
    const parentsMap = new Map<string, Set<string>>();
    const spousesMap = new Map<string, Set<string>>();

    for (const rel of [...rootSpouseRels, ...descendantSpouseRels, ...scopedRelationships]) {
      if (!profileById.has(rel.fromId) || !profileById.has(rel.toId)) continue;
      if (rel.fromId === rel.toId) continue;

      if (rel.type === RelationType.PARENT_CHILD) {
        if (!childrenMap.has(rel.fromId)) childrenMap.set(rel.fromId, new Set());
        childrenMap.get(rel.fromId)!.add(rel.toId);
        if (!parentsMap.has(rel.toId)) parentsMap.set(rel.toId, new Set());
        parentsMap.get(rel.toId)!.add(rel.fromId);
      } else if (rel.type === RelationType.SPOUSE) {
        if (!spousesMap.has(rel.fromId)) spousesMap.set(rel.fromId, new Set());
        if (!spousesMap.has(rel.toId)) spousesMap.set(rel.toId, new Set());
        spousesMap.get(rel.fromId)!.add(rel.toId);
        spousesMap.get(rel.toId)!.add(rel.fromId);
      }
    }

    const allOutgoingChildrenMap = new Map<string, Set<string>>();
    for (const rel of outgoingChildRels) {
      if (!allOutgoingChildrenMap.has(rel.fromId)) {
        allOutgoingChildrenMap.set(rel.fromId, new Set());
      }
      allOutgoingChildrenMap.get(rel.fromId)!.add(rel.toId);
    }

    const unitsById: Record<string, TreeFamilyUnitDto> = {};
    const childrenByFamilyId: Record<string, TreeFamilyUnitDto[]> = {};
    const unitLevelById = new Map<string, number>();
    const orderedUnitIds: string[] = [];
    const claimed = new Set<string>();
    const bfs: Array<{ primaryId: string; level: number; fallbackGen: number }> = [];

    const createUnit = (
      primaryId: string,
      level: number,
      fallbackGen: number,
    ): TreeFamilyUnitDto | null => {
      if (claimed.has(primaryId)) return null;
      const primary = profileById.get(primaryId);
      if (!primary) return null;

      claimed.add(primaryId);
      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];

      const spouseIds = Array.from(spousesMap.get(primaryId) ?? [])
        .filter((sid) => !claimed.has(sid) && profileById.has(sid))
        .sort((a, b) => compareProfiles(profileById.get(a)!, profileById.get(b)!));

      for (const sid of spouseIds) {
        claimed.add(sid);
        members.push(sanitizeMember(profileById.get(sid)!, true, branchNameById));
      }

      const memberIdSet = new Set(members.map((m) => m.id));
      const directChildIdSet = new Set<string>();
      for (const member of members) {
        for (const cid of allOutgoingChildrenMap.get(member.id) ?? []) {
          if (!memberIdSet.has(cid)) directChildIdSet.add(cid);
        }
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? fallbackGen,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: directChildIdSet.size,
        parentMemberIds: Array.from(parentsMap.get(primary.id) ?? []),
      };

      unitsById[unit.id] = unit;
      unitLevelById.set(unit.id, level);
      orderedUnitIds.push(unit.id);
      bfs.push({ primaryId: unit.id, level, fallbackGen: unit.generation });
      return unit;
    };

    const root = createUnit(rootProfile.id, 1, rootProfile.generation ?? 1);

    while (bfs.length > 0) {
      const current = bfs.shift()!;
      if (current.level >= depth) continue;

      const unit = unitsById[current.primaryId];
      const childIds = new Set<string>();
      for (const member of unit.members) {
        for (const cid of childrenMap.get(member.id) ?? []) {
          if (!claimed.has(cid)) childIds.add(cid);
        }
      }

      const sortedChildIds = Array.from(childIds).sort((a, b) =>
        compareProfiles(profileById.get(a)!, profileById.get(b)!),
      );

      const childUnits: TreeFamilyUnitDto[] = [];
      for (const cid of sortedChildIds) {
        const childUnit = createUnit(cid, current.level + 1, current.fallbackGen + 1);
        if (childUnit) childUnits.push(childUnit);
      }

      if (childUnits.length > unit.childCount) {
        unit.childCount = childUnits.length;
      }
      childrenByFamilyId[unit.id] = childUnits;
    }

    // 5. Dựng cấu trúc { nodes, edges } chuẩn hóa cho React Flow + dagre.
    const nodes: TreeGraphNodeDto[] = [];
    for (const unitId of orderedUnitIds) {
      const unit = unitsById[unitId];
      const relativeDepth = (unitLevelById.get(unitId) ?? 1) - 1;
      for (const member of unit.members) {
        const spouseIds = Array.from(spousesMap.get(member.id) ?? []).filter(
          (sid) => claimed.has(sid) && sid !== member.id,
        );
        nodes.push({
          id: member.id,
          type: 'member',
          data: {
            ...member,
            depth: relativeDepth,
            familyUnitId: unit.id,
            spouseIds,
            hasChildren: unit.childCount > 0,
            childCount: unit.childCount,
          },
        });
      }
    }

    const edges = buildGraphEdges(
      [...rootSpouseRels, ...descendantSpouseRels, ...scopedRelationships],
      claimed,
    );

    const connectedProfiles = Math.max(claimed.size, totalProfiles - unconnectedCount);

    return {
      clanId,
      rootId: root?.id ?? null,
      depth,
      totalProfiles,
      connectedProfiles,
      unconnectedCount,
      root,
      childrenByFamilyId,
      branches,
      nodes,
      edges,
    };
  }

  /**
   * UC-16: `GET /api/tree/:profileId/children`
   * Tải mở rộng nhánh con trực tiếp của một nút trên cây (kèm vợ/chồng của các con)
   * với truy vấn khoanh vùng O(degree) không tải lại toàn bộ dòng họ.
   */
  async getTreeChildren(user: AuthUser, profileId: string): Promise<TreeBranchChildrenResponseDto> {
    const clanId = this.resolveMemberClanId(user);
    const target = await this.prisma.memberProfile.findUnique({
      where: { id: profileId },
      select: { id: true, clanId: true, generation: true },
    });
    if (!target || target.clanId !== clanId) {
      throw new NotFoundException('Không tìm thấy hồ sơ trên cây gia phả');
    }

    // 1. Lấy vợ/chồng của nút đích + con trực tiếp của cả hộ (target + spouses).
    const unitSpouseRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.SPOUSE,
        OR: [{ fromId: profileId }, { toId: profileId }],
        from: { clanId },
        to: { clanId },
      },
      select: { fromId: true, toId: true },
    });
    const unitMemberIds = Array.from(
      new Set([
        profileId,
        ...unitSpouseRels.map((r) => (r.fromId === profileId ? r.toId : r.fromId)),
      ]),
    );
    const unitMemberIdSet = new Set(unitMemberIds);

    const directChildRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.PARENT_CHILD,
        fromId: { in: unitMemberIds },
        to: { clanId },
      },
      select: { type: true, fromId: true, toId: true },
    });

    const childIds = Array.from(
      new Set(directChildRels.map((r) => r.toId).filter((id) => !unitMemberIdSet.has(id))),
    );
    if (childIds.length === 0) {
      return {
        familyId: profileId,
        parentId: profileId,
        children: [],
        nodes: [],
        edges: [],
      };
    }

    // 2. Lấy vợ/chồng của các con trực tiếp + danh sách chi phái.
    const [childSpouseRels, branches] = await Promise.all([
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.SPOUSE,
          OR: [{ fromId: { in: childIds } }, { toId: { in: childIds } }],
          from: { clanId },
          to: { clanId },
        },
        select: { type: true, fromId: true, toId: true },
      }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
      }),
    ]);

    const childIdSet = new Set(childIds);
    const allNeededIds = new Set<string>(childIds);
    const spousesByChild = new Map<string, Set<string>>();
    for (const rel of childSpouseRels) {
      const childInSet = childIdSet.has(rel.fromId) ? rel.fromId : rel.toId;
      const spouseId = childInSet === rel.fromId ? rel.toId : rel.fromId;
      if (unitMemberIdSet.has(spouseId)) continue;
      if (!spousesByChild.has(childInSet)) spousesByChild.set(childInSet, new Set());
      spousesByChild.get(childInSet)!.add(spouseId);
      allNeededIds.add(spouseId);
    }

    const neededIdArray = Array.from(allNeededIds);

    // 3. Nạp chi tiết hồ sơ các con + vợ/chồng và đếm số cháu trực tiếp từ cả hộ con.
    const [profiles, grandChildRels] = await Promise.all([
      this.prisma.memberProfile.findMany({
        where: { clanId, id: { in: neededIdArray } },
        select: PROFILE_SELECT,
        orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.PARENT_CHILD,
          fromId: { in: neededIdArray },
          to: { clanId },
        },
        select: { fromId: true, toId: true },
      }),
    ]);

    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));

    const parentsByChild = new Map<string, Set<string>>();
    for (const rel of directChildRels) {
      if (!parentsByChild.has(rel.toId)) parentsByChild.set(rel.toId, new Set());
      parentsByChild.get(rel.toId)!.add(rel.fromId);
    }

    const grandChildrenByParent = new Map<string, Set<string>>();
    for (const rel of grandChildRels) {
      if (!grandChildrenByParent.has(rel.fromId)) {
        grandChildrenByParent.set(rel.fromId, new Set());
      }
      grandChildrenByParent.get(rel.fromId)!.add(rel.toId);
    }

    const claimed = new Set<string>();
    const sortedChildIds = childIds
      .filter((id) => profileById.has(id))
      .sort((a, b) => compareProfiles(profileById.get(a)!, profileById.get(b)!));

    const children: TreeFamilyUnitDto[] = [];
    const nodes: TreeGraphNodeDto[] = [];

    for (const cid of sortedChildIds) {
      if (claimed.has(cid)) continue;
      const primary = profileById.get(cid)!;
      claimed.add(cid);

      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];
      const spouseIds = Array.from(spousesByChild.get(cid) ?? [])
        .filter((sid) => !claimed.has(sid) && profileById.has(sid))
        .sort((a, b) => compareProfiles(profileById.get(a)!, profileById.get(b)!));

      for (const sid of spouseIds) {
        claimed.add(sid);
        members.push(sanitizeMember(profileById.get(sid)!, true, branchNameById));
      }

      const memberIdSet = new Set(members.map((m) => m.id));
      const grandChildIds = new Set<string>();
      for (const member of members) {
        for (const gcid of grandChildrenByParent.get(member.id) ?? []) {
          if (!memberIdSet.has(gcid)) grandChildIds.add(gcid);
        }
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? (target.generation ?? 1) + 1,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: grandChildIds.size,
        parentMemberIds: Array.from(parentsByChild.get(cid) ?? []),
      };
      children.push(unit);

      for (const member of unit.members) {
        const partnerIds = unit.members.filter((m) => m.id !== member.id).map((m) => m.id);
        nodes.push({
          id: member.id,
          type: 'member',
          data: {
            ...member,
            depth: 1,
            familyUnitId: unit.id,
            spouseIds: partnerIds,
            hasChildren: unit.childCount > 0,
            childCount: unit.childCount,
          },
        });
      }
    }

    const edges = buildGraphEdges(
      [...directChildRels, ...childSpouseRels],
      claimed,
      unitMemberIdSet,
    );

    return {
      familyId: profileId,
      parentId: profileId,
      children,
      nodes,
      edges,
    };
  }
}
