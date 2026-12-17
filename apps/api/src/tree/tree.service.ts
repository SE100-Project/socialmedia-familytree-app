import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CalendarType,
  Gender,
  MemberStatus,
  RelationType,
} from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import { GetTreeQueryDto } from './dto';
import { TreeRepository } from './tree.repository';

export interface TreeMemberDto {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
  isSpouse: boolean;
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  birthYear: number | null;
  deathYear: number | null;
  deathCalendar: CalendarType | null;
  hasAccount: boolean;
}

export interface TreeFamilyUnitDto {
  id: string;
  generation: number;
  branchId: string | null;
  branchName: string | null;
  members: TreeMemberDto[];
  childCount: number;
  parentMemberIds?: string[];
}

export interface TreeRootResponseDto {
  clanId: string;
  totalProfiles: number;
  connectedProfiles: number;
  unconnectedCount: number;
  root: TreeFamilyUnitDto | null;
  childrenByFamilyId: Record<string, TreeFamilyUnitDto[]>;
  branches: { id: string; name: string }[];
}

export interface TreeBranchChildrenResponseDto {
  familyId: string;
  children: TreeFamilyUnitDto[];
}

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

  // BR-13: Hồ sơ xóa mềm giữ lại nút cầu nối nhưng che toàn bộ thông tin cá nhân.
  if (profile.status === MemberStatus.REMOVED) {
    return {
      id: profile.id,
      displayName: 'Khuyết danh',
      status: MemberStatus.REMOVED,
      isAnonymous: true,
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

@Injectable()
export class TreeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
    private readonly treeRepo: TreeRepository,
  ) {}

  private resolveMemberClanId(user: AuthUser): string {
    const clanId = user.clanId ?? user.profileLinks?.[0]?.clanId ?? null;
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ');
    }
    this.policy.assertMember(user, clanId);
    return clanId;
  }

  private async loadClanGraph(clanId: string) {
    const [profiles, relationships, branches] = await Promise.all([
      this.prisma.memberProfile.findMany({
        where: { clanId },
        select: {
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
        },
        orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.relationship.findMany({
        where: {
          active: true,
          from: { clanId },
          to: { clanId },
        },
        select: { type: true, fromId: true, toId: true },
      }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return { profiles, relationships, branches };
  }

  private buildIndex(
    profiles: readonly ProfileRow[],
    relationships: readonly RelationshipRow[],
    branches: readonly { id: string; name: string }[],
    clanId: string,
    requestedRootId?: string,
  ) {
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const childrenMap = new Map<string, Set<string>>();
    const parentsMap = new Map<string, Set<string>>();
    const spousesMap = new Map<string, Set<string>>();

    for (const rel of relationships) {
      if (!profileById.has(rel.fromId) || !profileById.has(rel.toId)) continue;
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

    if (profiles.length === 0) {
      return {
        clanId,
        totalProfiles: 0,
        connectedProfiles: 0,
        unconnectedCount: 0,
        rootId: null as string | null,
        unitsById: {} as Record<string, TreeFamilyUnitDto>,
        childrenByFamilyId: {} as Record<string, TreeFamilyUnitDto[]>,
        branches: [...branches],
      };
    }

    if (requestedRootId && !profileById.has(requestedRootId)) {
      throw new NotFoundException('Không tìm thấy hồ sơ gốc trên cây gia phả');
    }

    const rootProfile =
      (requestedRootId ? profileById.get(requestedRootId) : null) ??
      [...profiles].sort((a, b) => {
        const aHasParents = (parentsMap.get(a.id)?.size ?? 0) > 0 ? 1 : 0;
        const bHasParents = (parentsMap.get(b.id)?.size ?? 0) > 0 ? 1 : 0;
        if (aHasParents !== bHasParents) return aHasParents - bHasParents;
        const aGen = a.generation ?? Number.MAX_SAFE_INTEGER;
        const bGen = b.generation ?? Number.MAX_SAFE_INTEGER;
        if (aGen !== bGen) return aGen - bGen;
        return a.createdAt.getTime() - b.createdAt.getTime();
      })[0];

    const unitsById: Record<string, TreeFamilyUnitDto> = {};
    const childrenByFamilyId: Record<string, TreeFamilyUnitDto[]> = {};
    const claimed = new Set<string>();
    const queue: { primaryId: string; fallbackGen: number }[] = [];

    const createUnit = (primaryId: string, fallbackGen: number): TreeFamilyUnitDto | null => {
      if (claimed.has(primaryId)) return null;
      const primary = profileById.get(primaryId);
      if (!primary) return null;

      claimed.add(primaryId);
      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];
      const spouseIds = Array.from(spousesMap.get(primaryId) ?? []).filter(
        (sid) => !claimed.has(sid) && profileById.has(sid),
      );
      for (const sid of spouseIds) {
        claimed.add(sid);
        members.push(sanitizeMember(profileById.get(sid)!, true, branchNameById));
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? fallbackGen,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: 0,
        parentMemberIds: Array.from(parentsMap.get(primary.id) ?? []),
      };
      unitsById[unit.id] = unit;
      queue.push({ primaryId: unit.id, fallbackGen: unit.generation });
      return unit;
    };

    createUnit(rootProfile.id, rootProfile.generation ?? 1);

    while (queue.length > 0) {
      const current = queue.shift()!;
      const unit = unitsById[current.primaryId];
      const childIds = new Set<string>();
      for (const m of unit.members) {
        for (const cid of childrenMap.get(m.id) ?? []) {
          if (!claimed.has(cid)) childIds.add(cid);
        }
      }

      const sortedChildIds = Array.from(childIds).sort((a, b) => {
        const pa = profileById.get(a)!;
        const pb = profileById.get(b)!;
        const ga = pa.generation ?? Number.MAX_SAFE_INTEGER;
        const gb = pb.generation ?? Number.MAX_SAFE_INTEGER;
        if (ga !== gb) return ga - gb;
        return pa.createdAt.getTime() - pb.createdAt.getTime();
      });

      const childUnits: TreeFamilyUnitDto[] = [];
      for (const cid of sortedChildIds) {
        const childUnit = createUnit(cid, current.fallbackGen + 1);
        if (childUnit) childUnits.push(childUnit);
      }

      unit.childCount = childUnits.length;
      childrenByFamilyId[unit.id] = childUnits;
    }

    const connectedProfiles = claimed.size;
    return {
      clanId,
      totalProfiles: profiles.length,
      connectedProfiles,
      unconnectedCount: Math.max(0, profiles.length - connectedProfiles),
      rootId: rootProfile.id,
      unitsById,
      childrenByFamilyId,
      branches: [...branches],
    };
  }

  /**
   * UC-16: GET /tree?rootId&depth — trả cây khởi tạo theo độ sâu và danh sách chi phái.
   * Cây rỗng vẫn trả 200 với root = null.
   */
  async getTreeRoot(user: AuthUser, query: GetTreeQueryDto): Promise<TreeRootResponseDto> {
    const clanId = this.resolveMemberClanId(user);
    const depth = query.depth ?? 2;

    const { profiles, relationships, branches } = await this.loadClanGraph(clanId);
    const index = this.buildIndex(profiles, relationships, branches, clanId, query.rootId);

    if (!index.rootId || !index.unitsById[index.rootId]) {
      return {
        clanId,
        totalProfiles: index.totalProfiles,
        connectedProfiles: 0,
        unconnectedCount: index.totalProfiles,
        root: null,
        childrenByFamilyId: {},
        branches: index.branches,
      };
    }

    const root = index.unitsById[index.rootId];
    const slicedChildren: Record<string, TreeFamilyUnitDto[]> = {};
    const bfs: { id: string; level: number }[] = [{ id: root.id, level: 1 }];

    while (bfs.length > 0) {
      const current = bfs.shift()!;
      if (current.level >= depth) continue;
      const kids = index.childrenByFamilyId[current.id] ?? [];
      slicedChildren[current.id] = kids;
      for (const kid of kids) {
        bfs.push({ id: kid.id, level: current.level + 1 });
      }
    }

    return {
      clanId,
      totalProfiles: index.totalProfiles,
      connectedProfiles: index.connectedProfiles,
      unconnectedCount: index.unconnectedCount,
      root,
      childrenByFamilyId: slicedChildren,
      branches: index.branches,
    };
  }

  /**
   * UC-16: GET /tree/:profileId/children — tải danh sách hộ con trực tiếp của một nút trên cây
   * bằng truy vấn khoanh vùng O(degree) (không tải lại toàn bộ dòng họ).
   */
  async getTreeChildren(
    user: AuthUser,
    profileId: string,
  ): Promise<TreeBranchChildrenResponseDto> {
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

    const directChildRels = await this.prisma.relationship.findMany({
      where: {
        active: true,
        type: RelationType.PARENT_CHILD,
        fromId: { in: unitMemberIds },
        to: { clanId },
      },
      select: { fromId: true, toId: true },
    });

    const childIds = Array.from(
      new Set(directChildRels.map((r) => r.toId).filter((id) => !unitMemberIds.includes(id))),
    );
    if (childIds.length === 0) {
      return { familyId: profileId, children: [] };
    }

    // 2. Lấy vợ/chồng của các con trực tiếp + đếm số cháu trực tiếp cho từng con.
    const [childSpouseRels, grandChildRels, branches] = await Promise.all([
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.SPOUSE,
          OR: [{ fromId: { in: childIds } }, { toId: { in: childIds } }],
          from: { clanId },
          to: { clanId },
        },
        select: { fromId: true, toId: true },
      }),
      this.prisma.relationship.findMany({
        where: {
          active: true,
          type: RelationType.PARENT_CHILD,
          fromId: { in: childIds },
          to: { clanId },
        },
        select: { fromId: true, toId: true },
      }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
      }),
    ]);

    const allNeededIds = new Set<string>(childIds);
    const spousesByChild = new Map<string, Set<string>>();
    for (const rel of childSpouseRels) {
      const childInSet = childIds.includes(rel.fromId) ? rel.fromId : rel.toId;
      const spouseId = childInSet === rel.fromId ? rel.toId : rel.fromId;
      if (unitMemberIds.includes(spouseId)) continue;
      if (!spousesByChild.has(childInSet)) spousesByChild.set(childInSet, new Set());
      spousesByChild.get(childInSet)!.add(spouseId);
      allNeededIds.add(spouseId);
    }

    const profiles = await this.prisma.memberProfile.findMany({
      where: { clanId, id: { in: Array.from(allNeededIds) } },
      select: {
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
      },
      orderBy: [{ generation: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
    const parentsByChild = new Map<string, Set<string>>();
    for (const rel of directChildRels) {
      if (!parentsByChild.has(rel.toId)) parentsByChild.set(rel.toId, new Set());
      parentsByChild.get(rel.toId)!.add(rel.fromId);
    }
    const grandChildrenCount = new Map<string, Set<string>>();
    for (const rel of grandChildRels) {
      if (!grandChildrenCount.has(rel.fromId)) grandChildrenCount.set(rel.fromId, new Set());
      grandChildrenCount.get(rel.fromId)!.add(rel.toId);
    }

    const claimed = new Set<string>();
    const sortedChildIds = childIds
      .filter((id) => profileById.has(id))
      .sort((a, b) => {
        const pa = profileById.get(a)!;
        const pb = profileById.get(b)!;
        const ga = pa.generation ?? Number.MAX_SAFE_INTEGER;
        const gb = pb.generation ?? Number.MAX_SAFE_INTEGER;
        if (ga !== gb) return ga - gb;
        return pa.createdAt.getTime() - pb.createdAt.getTime();
      });

    const children: TreeFamilyUnitDto[] = [];
    for (const cid of sortedChildIds) {
      if (claimed.has(cid)) continue;
      const primary = profileById.get(cid)!;
      claimed.add(cid);

      const members: TreeMemberDto[] = [sanitizeMember(primary, false, branchNameById)];
      for (const sid of spousesByChild.get(cid) ?? []) {
        if (claimed.has(sid) || !profileById.has(sid)) continue;
        claimed.add(sid);
        members.push(sanitizeMember(profileById.get(sid)!, true, branchNameById));
      }

      children.push({
        id: primary.id,
        generation: primary.generation ?? (target.generation ?? 1) + 1,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: grandChildrenCount.get(cid)?.size ?? 0,
        parentMemberIds: Array.from(parentsByChild.get(cid) ?? []),
      });
    }

    return { familyId: profileId, children };
  }
}
