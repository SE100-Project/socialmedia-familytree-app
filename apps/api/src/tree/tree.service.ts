import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CalendarType, Gender, MemberStatus, RelationType } from '@prisma/client';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  TreeBranchChildrenResponseDto,
  TreeBranchSummaryDto,
  TreeFamilyUnitDto,
  TreeMemberDto,
  TreeQueryDto,
  TreeRootResponseDto,
} from './tree.dto';

/** Độ sâu mặc định khớp hợp đồng frontend `treeApi.getTreeRoot({ depth: 2 })`. */
export const DEFAULT_TREE_VIEW_DEPTH = 2;
/** Trần độ sâu phòng thủ (DTO đã chặn ở 20, đây là lớp thứ hai). */
export const MAX_TREE_VIEW_DEPTH = 20;

/** Dữ liệu hồ sơ tối thiểu cần để dựng cây. */
type ClanProfile = {
  id: string;
  clanId: string;
  branchId: string | null;
  accountId: string | null;
  fullName: string;
  gender: Gender;
  status: MemberStatus;
  generation: number | null;
  birthDate: Date | null;
  deathDate: Date | null;
  deathCalendar: CalendarType | null;
  createdAt: Date;
};

type ClanRelationship = { type: RelationType; fromId: string; toId: string };

type ClanBranch = { id: string; name: string };

interface ClanTreeIndex {
  clanId: string;
  totalProfiles: number;
  connectedProfiles: number;
  unconnectedCount: number;
  rootId: string | null;
  unitsById: Record<string, TreeFamilyUnitDto>;
  childrenByFamilyId: Record<string, TreeFamilyUnitDto[]>;
  branches: TreeBranchSummaryDto[];
}

/**
 * Service cây gia phả trực quan (UC-16, UI-09).
 *
 * Dựng "family unit" (người trực hệ + vợ/chồng cùng hàng) để frontend React Flow + dagre
 * tự layout `{ nodes, edges }` — khớp hợp đồng `apps/web/src/lib/tree-api.ts`.
 *
 * - Gốc mặc định là Thủy tổ: hồ sơ không có cạnh cha/mẹ, loại trừ dâu/rể (chỉ kết hôn với
 *   người đã có cha/mẹ); ưu tiên đời thấp nhất rồi nhiều hậu duệ nhất.
 * - Hồ sơ `REMOVED` (xóa mềm) giữ nguyên node & cạnh nhưng hiển thị "Khuyết danh" (BR-13).
 * - Hồ sơ `DECEASED` giữ `status` để frontend render "Đã mất".
 */
@Injectable()
export class TreeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
  ) {}

  /** Lấy cây gốc (kèm các hộ gia đình con tới `depth` đời). */
  async getTree(user: AuthUser, query: TreeQueryDto): Promise<TreeRootResponseDto> {
    const clanId = this.resolveClanId(user);
    const depth = Math.min(
      Math.max(query.depth ?? DEFAULT_TREE_VIEW_DEPTH, 1),
      MAX_TREE_VIEW_DEPTH,
    );
    const index = await this.buildClanIndex(clanId);
    return this.sliceTreeRoot(index, query.rootId, depth);
  }

  /** Tải các hộ gia đình con của một node khi người dùng mở rộng nhánh. */
  async getChildren(user: AuthUser, familyId: string): Promise<TreeBranchChildrenResponseDto> {
    const clanId = this.resolveClanId(user);
    const index = await this.buildClanIndex(clanId);
    if (!index.unitsById[familyId]) {
      throw new NotFoundException('Không tìm thấy hộ gia đình');
    }
    return { familyId, children: index.childrenByFamilyId[familyId] ?? [] };
  }

  /** Xác thực thành viên đã liên kết hồ sơ và trả về `clanId` hiện tại (NFR-01). */
  private resolveClanId(user: AuthUser): string {
    const clanId = user.clanId ?? user.profileLinks[0]?.clanId ?? null;
    this.policy.assertMember(user, clanId ?? undefined);
    if (!clanId) {
      throw new ForbiddenException('Tài khoản chưa liên kết với dòng họ nào');
    }
    return clanId;
  }

  /** Nạp toàn bộ hồ sơ + quan hệ + chi của dòng họ rồi dựng index (khớp thuật toán frontend). */
  private async buildClanIndex(clanId: string): Promise<ClanTreeIndex> {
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
          status: true,
          generation: true,
          birthDate: true,
          deathDate: true,
          deathCalendar: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.relationship.findMany({
        where: { active: true, from: { clanId } },
        select: { type: true, fromId: true, toId: true },
      }),
      this.prisma.branch.findMany({
        where: { clanId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return this.buildIndex(clanId, profiles, relationships, branches);
  }

  private buildIndex(
    clanId: string,
    profiles: ClanProfile[],
    relationships: ClanRelationship[],
    branches: ClanBranch[],
  ): ClanTreeIndex {
    const branchSummaries: TreeBranchSummaryDto[] = branches.map((b) => ({
      id: b.id,
      name: b.name,
    }));
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const profileIdSet = new Set(profiles.map((p) => p.id));

    if (profiles.length === 0) {
      return {
        clanId,
        totalProfiles: 0,
        connectedProfiles: 0,
        unconnectedCount: 0,
        rootId: null,
        unitsById: {},
        childrenByFamilyId: {},
        branches: branchSummaries,
      };
    }

    const parentsMap = new Map<string, Set<string>>();
    const childrenMap = new Map<string, Set<string>>();
    const spousesMap = new Map<string, Set<string>>();

    for (const rel of relationships) {
      if (rel.fromId === rel.toId) continue;
      if (!profileIdSet.has(rel.fromId) || !profileIdSet.has(rel.toId)) continue;

      if (rel.type === RelationType.PARENT_CHILD) {
        if (!childrenMap.has(rel.fromId)) childrenMap.set(rel.fromId, new Set());
        childrenMap.get(rel.fromId)!.add(rel.toId);

        if (!parentsMap.has(rel.toId)) parentsMap.set(rel.toId, new Set());
        parentsMap.get(rel.toId)!.add(rel.fromId);
      } else if (rel.type === RelationType.SPOUSE) {
        if (!spousesMap.has(rel.fromId)) spousesMap.set(rel.fromId, new Set());
        spousesMap.get(rel.fromId)!.add(rel.toId);

        if (!spousesMap.has(rel.toId)) spousesMap.set(rel.toId, new Set());
        spousesMap.get(rel.toId)!.add(rel.fromId);
      }
    }

    // Ứng viên gốc: hồ sơ không có cha/mẹ, loại trừ dâu/rể chỉ kết hôn với người đã có cha/mẹ.
    const noParentProfiles = profiles.filter((p) => (parentsMap.get(p.id)?.size ?? 0) === 0);
    const nonInLawRoots = noParentProfiles.filter((p) => {
      const spouses = spousesMap.get(p.id);
      if (!spouses || spouses.size === 0) return true;
      return !Array.from(spouses).every((sid) => (parentsMap.get(sid)?.size ?? 0) > 0);
    });

    const rootCandidates =
      nonInLawRoots.length > 0
        ? nonInLawRoots
        : noParentProfiles.length > 0
          ? noParentProfiles
          : [...profiles];

    const descendantCountById = new Map<string, number>();
    for (const candidate of rootCandidates) {
      descendantCountById.set(
        candidate.id,
        this.countDescendants(candidate.id, childrenMap, spousesMap),
      );
    }

    const sortedCandidates = [...rootCandidates].sort((a, b) => {
      const genDiff = (a.generation ?? 999) - (b.generation ?? 999);
      if (genDiff !== 0) return genDiff;
      const descDiff = (descendantCountById.get(b.id) ?? 0) - (descendantCountById.get(a.id) ?? 0);
      if (descDiff !== 0) return descDiff;
      return a.createdAt.getTime() - b.createdAt.getTime();
    });

    const primaryRootId = sortedCandidates[0]?.id ?? null;
    const unitsById: Record<string, TreeFamilyUnitDto> = {};
    const childrenByFamilyId: Record<string, TreeFamilyUnitDto[]> = {};
    const placedProfileIds = new Set<string>();

    const buildUnit = (primaryId: string, fallbackGeneration: number): TreeFamilyUnitDto | null => {
      const primary = profileById.get(primaryId);
      if (!primary) return null;

      placedProfileIds.add(primaryId);
      const members: TreeMemberDto[] = [this.toTreeMember(primary, false, branchNameById)];

      for (const spouseId of spousesMap.get(primaryId) ?? []) {
        if (placedProfileIds.has(spouseId)) continue;
        const spouse = profileById.get(spouseId);
        if (!spouse) continue;
        placedProfileIds.add(spouseId);
        members.push(this.toTreeMember(spouse, true, branchNameById));
      }

      const unit: TreeFamilyUnitDto = {
        id: primary.id,
        generation: primary.generation ?? fallbackGeneration,
        branchId: primary.branchId,
        branchName: primary.branchId ? (branchNameById.get(primary.branchId) ?? null) : null,
        members,
        childCount: 0,
        parentMemberIds: Array.from(parentsMap.get(primary.id) ?? []),
      };
      unitsById[unit.id] = unit;
      return unit;
    };

    if (primaryRootId) {
      const bfsQueue: Array<{ primaryId: string; depth: number }> = [
        { primaryId: primaryRootId, depth: 1 },
      ];

      while (bfsQueue.length > 0) {
        const { primaryId, depth } = bfsQueue.shift()!;
        const unit = unitsById[primaryId] ?? buildUnit(primaryId, depth);
        if (!unit) continue;

        const directChildIds = new Set<string>();
        for (const member of unit.members) {
          for (const childId of childrenMap.get(member.id) ?? []) {
            if (!unitsById[childId] && !placedProfileIds.has(childId)) {
              directChildIds.add(childId);
            }
          }
        }

        const sortedDirectChildren = Array.from(directChildIds).sort((a, b) => {
          const pa = profileById.get(a);
          const pb = profileById.get(b);
          const genDiff = (pa?.generation ?? 999) - (pb?.generation ?? 999);
          if (genDiff !== 0) return genDiff;
          return (pa?.createdAt.getTime() ?? 0) - (pb?.createdAt.getTime() ?? 0);
        });

        const childUnits: TreeFamilyUnitDto[] = [];
        for (const childId of sortedDirectChildren) {
          if (placedProfileIds.has(childId)) continue;
          const childUnit = buildUnit(childId, unit.generation + 1);
          if (childUnit) {
            childUnits.push(childUnit);
            bfsQueue.push({ primaryId: childUnit.id, depth: unit.generation + 1 });
          }
        }

        unit.childCount = childUnits.length;
        childrenByFamilyId[unit.id] = childUnits;
      }
    }

    const connectedProfiles = placedProfileIds.size;
    return {
      clanId,
      totalProfiles: profiles.length,
      connectedProfiles,
      unconnectedCount: Math.max(0, profiles.length - connectedProfiles),
      rootId: primaryRootId,
      unitsById,
      childrenByFamilyId,
      branches: branchSummaries,
    };
  }

  private sliceTreeRoot(
    index: ClanTreeIndex,
    rootId?: string,
    depth = DEFAULT_TREE_VIEW_DEPTH,
  ): TreeRootResponseDto {
    const targetRootId = rootId && index.unitsById[rootId] ? rootId : index.rootId;
    const root = targetRootId ? (index.unitsById[targetRootId] ?? null) : null;
    const childrenByFamilyId: Record<string, TreeFamilyUnitDto[]> = {};

    if (root && depth > 1) {
      const queue: Array<{ familyId: string; level: number }> = [{ familyId: root.id, level: 1 }];
      const visited = new Set<string>([root.id]);

      while (queue.length > 0) {
        const { familyId, level } = queue.shift()!;
        if (level >= depth) continue;
        const children = index.childrenByFamilyId[familyId] ?? [];
        childrenByFamilyId[familyId] = children;
        for (const child of children) {
          if (!visited.has(child.id)) {
            visited.add(child.id);
            queue.push({ familyId: child.id, level: level + 1 });
          }
        }
      }
    }

    return {
      clanId: index.clanId,
      totalProfiles: index.totalProfiles,
      connectedProfiles: index.connectedProfiles,
      unconnectedCount: index.unconnectedCount,
      root,
      childrenByFamilyId,
      branches: index.branches,
    };
  }

  /** Đếm số hậu duệ (đi cả qua vợ/chồng) của một hồ sơ, không tính chính nó. */
  private countDescendants(
    startId: string,
    childrenMap: Map<string, Set<string>>,
    spousesMap: Map<string, Set<string>>,
  ): number {
    const visited = new Set<string>([startId]);
    const queue = [startId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const unitIds = [current, ...(spousesMap.get(current) ?? [])];
      for (const memberId of unitIds) {
        for (const childId of childrenMap.get(memberId) ?? []) {
          if (!visited.has(childId)) {
            visited.add(childId);
            queue.push(childId);
          }
        }
      }
    }
    return visited.size - 1;
  }

  /** Chuẩn hoá hồ sơ thành `TreeMemberDto`, che thông tin khi `REMOVED` (Khuyết danh). */
  private toTreeMember(
    profile: ClanProfile,
    isSpouse: boolean,
    branchNameById: Map<string, string>,
  ): TreeMemberDto {
    const branchName = profile.branchId ? (branchNameById.get(profile.branchId) ?? null) : null;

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
      birthYear: this.extractYear(profile.birthDate),
      deathYear: this.extractYear(profile.deathDate),
      deathCalendar: profile.deathCalendar,
      hasAccount: profile.accountId !== null,
    };
  }

  private extractYear(date: Date | null): number | null {
    if (!date) return null;
    const year = date.getUTCFullYear();
    return Number.isFinite(year) ? year : null;
  }
}
