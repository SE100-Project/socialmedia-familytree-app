import { ApiError, api, getToken } from './api';
import {
  genealogyApi,
  type BranchView,
  type CalendarType,
  type Gender,
  type MemberProfile,
  type MemberStatus,
  type PaginatedResult,
  type Relationship,
} from './genealogy-api';

export interface TreeMember {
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
  portraitUrl?: string | null;
  isDivorced?: boolean;
}

export interface TreeFamilyUnit {
  id: string;
  generation: number;
  branchId: string | null;
  branchName: string | null;
  members: TreeMember[];
  childCount: number;
  parentMemberIds?: string[];
}

export interface TreeBranchSummary {
  id: string;
  name: string;
}

export type ViewerPlacementStatus = 'PLACED' | 'WAITING';

export interface TreeRootResponse {
  clanId: string;
  rootId?: string | null;
  totalProfiles: number;
  connectedProfiles?: number;
  unconnectedCount?: number;
  viewerPlacement?: ViewerPlacementStatus | null;
  root: TreeFamilyUnit | null;
  childrenByFamilyId: Record<string, TreeFamilyUnit[]>;
  branches: TreeBranchSummary[];
}

export interface UnplacedProfileItem {
  id: string;
  fullName: string;
  gender: Gender;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  hasAccount: boolean;
}

export interface TreeBranchChildrenResponse {
  familyId: string;
  children: TreeFamilyUnit[];
}

export interface ClanTreeIndex {
  clanId: string;
  totalProfiles: number;
  connectedProfiles: number;
  unconnectedCount: number;
  rootId: string | null;
  unitsById: Record<string, TreeFamilyUnit>;
  childrenByFamilyId: Record<string, TreeFamilyUnit[]>;
  branches: TreeBranchSummary[];
}

function extractYear(isoDate: string | null): number | null {
  if (!isoDate) return null;
  const year = new Date(isoDate).getUTCFullYear();
  return Number.isFinite(year) ? year : null;
}

function sanitizeTreeMember(
  profile: MemberProfile,
  isSpouse: boolean,
  branchNameById: ReadonlyMap<string, string>,
  isDivorced = false,
): TreeMember {
  const branchName = profile.branchId ? (branchNameById.get(profile.branchId) ?? null) : null;

  // BR-13: Hồ sơ xóa mềm hiển thị Khuyết danh và che toàn bộ thông tin cá nhân.
  if (profile.status === 'REMOVED') {
    return {
      id: profile.id,
      displayName: 'Khuyết danh',
      status: 'REMOVED',
      isAnonymous: true,
      isSpouse,
      isDivorced: false,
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
    isDivorced,
    gender: profile.gender,
    generation: profile.generation,
    branchId: profile.branchId,
    branchName,
    birthYear: extractYear(profile.birthDate),
    deathYear: extractYear(profile.deathDate),
    deathCalendar: profile.deathCalendar,
    hasAccount: profile.hasAccount ?? Boolean(profile.accountId),
  };
}

function countDescendants(
  startId: string,
  childrenMap: ReadonlyMap<string, ReadonlySet<string>>,
  spousesMap: ReadonlyMap<string, ReadonlySet<string>>,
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

export function buildClanTreeIndex(
  profiles: readonly MemberProfile[],
  relationships: readonly Relationship[],
  branches: readonly Pick<BranchView, 'id' | 'name'>[],
  clanId = profiles[0]?.clanId ?? '',
  fixedRootId?: string | null,
): ClanTreeIndex {
  const branchSummaries: TreeBranchSummary[] = branches.map((b) => ({ id: b.id, name: b.name }));
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
  const profileById = new Map(profiles.map((p) => [p.id, p]));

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
  const divorcedPairs = new Set<string>();

  for (const rel of relationships) {
    if (!rel.active) continue;
    if (!profileById.has(rel.fromId) || !profileById.has(rel.toId)) continue;
    if (rel.fromId === rel.toId) continue;

    if (rel.type === 'PARENT_CHILD') {
      if (!childrenMap.has(rel.fromId)) childrenMap.set(rel.fromId, new Set());
      childrenMap.get(rel.fromId)!.add(rel.toId);

      if (!parentsMap.has(rel.toId)) parentsMap.set(rel.toId, new Set());
      parentsMap.get(rel.toId)!.add(rel.fromId);
    } else if (rel.type === 'SPOUSE') {
      if (!spousesMap.has(rel.fromId)) spousesMap.set(rel.fromId, new Set());
      spousesMap.get(rel.fromId)!.add(rel.toId);

      if (!spousesMap.has(rel.toId)) spousesMap.set(rel.toId, new Set());
      spousesMap.get(rel.toId)!.add(rel.fromId);

      if (rel.endReason === 'DIVORCED') {
        divorcedPairs.add(`${rel.fromId}:${rel.toId}`);
        divorcedPairs.add(`${rel.toId}:${rel.fromId}`);
      }
    }
  }

  const noParentProfiles = profiles.filter((p) => (parentsMap.get(p.id)?.size ?? 0) === 0);
  const nonInLawRoots = noParentProfiles.filter((p) => {
    const spouses = spousesMap.get(p.id);
    if (!spouses || spouses.size === 0) return true;
    // Loại bỏ dâu/rể kết hôn với người đã có cha/mẹ trong cây để không chọn nhầm làm gốc.
    const marriedOnlyToDescendant = Array.from(spouses).every(
      (sid) => (parentsMap.get(sid)?.size ?? 0) > 0,
    );
    return !marriedOnlyToDescendant;
  });

  const rootCandidates =
    nonInLawRoots.length > 0
      ? nonInLawRoots
      : noParentProfiles.length > 0
        ? noParentProfiles
        : [...profiles];

  const descendantCountById = new Map<string, number>();
  for (const candidate of rootCandidates) {
    descendantCountById.set(candidate.id, countDescendants(candidate.id, childrenMap, spousesMap));
  }

  const sortedCandidates = [...rootCandidates].sort((a, b) => {
    const genDiff = (a.generation ?? 999) - (b.generation ?? 999);
    if (genDiff !== 0) return genDiff;
    const descDiff = (descendantCountById.get(b.id) ?? 0) - (descendantCountById.get(a.id) ?? 0);
    if (descDiff !== 0) return descDiff;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const primaryRootId =
    fixedRootId && profileById.has(fixedRootId) ? fixedRootId : sortedCandidates[0].id;
  const unitsById: Record<string, TreeFamilyUnit> = {};
  const childrenByFamilyId: Record<string, TreeFamilyUnit[]> = {};
  const placedProfileIds = new Set<string>();
  const bfsQueue: Array<{ primaryId: string; depth: number }> = [
    { primaryId: primaryRootId, depth: 1 },
  ];

  const buildUnit = (primaryId: string, fallbackGeneration: number): TreeFamilyUnit | null => {
    const primary = profileById.get(primaryId);
    if (!primary) return null;

    placedProfileIds.add(primaryId);
    const members: TreeMember[] = [sanitizeTreeMember(primary, false, branchNameById)];

    const spouses: TreeMember[] = [];
    for (const spouseId of spousesMap.get(primaryId) ?? []) {
      if (placedProfileIds.has(spouseId)) continue;
      const spouse = profileById.get(spouseId);
      if (!spouse) continue;
      placedProfileIds.add(spouseId);
      // Như máy chủ: hồ sơ đã ẩn thì không lộ việc ly hôn.
      const isDivorced =
        primary.status !== 'REMOVED' && divorcedPairs.has(`${primaryId}:${spouseId}`);
      spouses.push(sanitizeTreeMember(spouse, true, branchNameById, isDivorced));
    }
    members.push(...spouses.sort((a, b) => Number(a.isDivorced) - Number(b.isDivorced)));

    const generation = primary.generation ?? fallbackGeneration;
    const branchId = primary.branchId;
    const branchName = branchId ? (branchNameById.get(branchId) ?? null) : null;

    const unit: TreeFamilyUnit = {
      id: primary.id,
      generation,
      branchId,
      branchName,
      members,
      childCount: 0,
      parentMemberIds: Array.from(parentsMap.get(primary.id) ?? []),
    };

    unitsById[unit.id] = unit;
    return unit;
  };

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

    const childUnits: TreeFamilyUnit[] = [];
    const sortedDirectChildren = Array.from(directChildIds).sort((a, b) => {
      const pa = profileById.get(a);
      const pb = profileById.get(b);
      const genDiff = (pa?.generation ?? 999) - (pb?.generation ?? 999);
      if (genDiff !== 0) return genDiff;
      return (pa?.createdAt ?? '').localeCompare(pb?.createdAt ?? '');
    });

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

  const connectedProfiles = placedProfileIds.size;
  const unconnectedCount = Math.max(0, profiles.length - connectedProfiles);

  return {
    clanId,
    totalProfiles: profiles.length,
    connectedProfiles,
    unconnectedCount,
    rootId: primaryRootId,
    unitsById,
    childrenByFamilyId,
    branches: branchSummaries,
  };
}

export function sliceTreeRootFromIndex(
  index: ClanTreeIndex,
  rootId?: string,
  depth = 2,
): TreeRootResponse {
  const targetRootId = rootId && index.unitsById[rootId] ? rootId : index.rootId;
  const root = targetRootId ? (index.unitsById[targetRootId] ?? null) : null;
  const childrenByFamilyId: Record<string, TreeFamilyUnit[]> = {};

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

let cachedFallback: { tokenKey: string | null; index: ClanTreeIndex } | null = null;
let pendingFallback: { tokenKey: string | null; promise: Promise<ClanTreeIndex> } | null = null;

export function clearTreeFallbackCache() {
  cachedFallback = null;
  pendingFallback = null;
}

async function fetchAllProfilesViaSeedApi(): Promise<MemberProfile[]> {
  const all: MemberProfile[] = [];
  let cursor: string | null = null;
  const seenCursors = new Set<string>();

  for (let page = 0; page < 50; page++) {
    const qs: string = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100';
    const res: PaginatedResult<MemberProfile> = await api<PaginatedResult<MemberProfile>>(
      `/profiles${qs}`,
    );
    all.push(...res.items);
    if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
    seenCursors.add(res.nextCursor);
    cursor = res.nextCursor;
  }

  return all;
}

async function getOrBuildFallbackIndex(forceRefresh = false): Promise<ClanTreeIndex> {
  const tokenKey = getToken();
  if (!forceRefresh && cachedFallback && cachedFallback.tokenKey === tokenKey) {
    return cachedFallback.index;
  }
  if (!forceRefresh && pendingFallback && pendingFallback.tokenKey === tokenKey) {
    return pendingFallback.promise;
  }

  const promise = (async () => {
    const [profiles, relationships, branchesResult, clan] = await Promise.all([
      fetchAllProfilesViaSeedApi(),
      genealogyApi.listRelationships(),
      genealogyApi.listBranches(50),
      genealogyApi.getCurrentClan().catch(() => null),
    ]);

    const index = buildClanTreeIndex(
      profiles,
      relationships,
      branchesResult.items,
      undefined,
      clan?.rootProfileId,
    );
    if (getToken() === tokenKey) {
      cachedFallback = { tokenKey, index };
    }
    return index;
  })();

  pendingFallback = { tokenKey, promise };
  try {
    return await promise;
  } finally {
    if (pendingFallback?.promise === promise) {
      pendingFallback = null;
    }
  }
}

function isMissingEndpoint404(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 404) return false;
  return (
    /Cannot (GET|POST|PUT|PATCH|DELETE)/i.test(error.message) ||
    /Mock chưa hỗ trợ/i.test(error.message)
  );
}

export const treeApi = {
  async getTreeRoot(
    params: { rootId?: string; depth?: number; refresh?: boolean } = {},
  ): Promise<TreeRootResponse> {
    const depth = params.depth ?? 2;
    const qs = new URLSearchParams();
    if (params.rootId) qs.set('rootId', params.rootId);
    qs.set('depth', String(depth));

    try {
      return await api<TreeRootResponse>(`/tree?${qs.toString()}`);
    } catch (error) {
      if (isMissingEndpoint404(error)) {
        const index = await getOrBuildFallbackIndex(params.refresh);
        return sliceTreeRootFromIndex(index, params.rootId, depth);
      }
      throw error;
    }
  },

  async getTreeChildren(familyId: string): Promise<TreeBranchChildrenResponse> {
    try {
      return await api<TreeBranchChildrenResponse>(
        `/tree/${encodeURIComponent(familyId)}/children`,
      );
    } catch (error) {
      if (isMissingEndpoint404(error)) {
        const index = await getOrBuildFallbackIndex();
        return {
          familyId,
          children: index.childrenByFamilyId[familyId] ?? [],
        };
      }
      throw error;
    }
  },

  async getUnplacedProfiles(
    params: { limit?: number; cursor?: string } = {},
  ): Promise<PaginatedResult<UnplacedProfileItem>> {
    const qs = new URLSearchParams();
    qs.set('limit', String(params.limit ?? 50));
    if (params.cursor) qs.set('cursor', params.cursor);
    return api<PaginatedResult<UnplacedProfileItem>>(`/tree/unplaced?${qs.toString()}`);
  },

  /** Đọc hết mọi trang của GET /tree/unplaced để đối chiếu chính xác trạng thái xếp vị trí. */
  async listAllUnplacedProfiles(): Promise<UnplacedProfileItem[]> {
    const all: UnplacedProfileItem[] = [];
    const seenIds = new Set<string>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    for (let page = 0; page < 200; page++) {
      const res = await treeApi.getUnplacedProfiles({ limit: 100, cursor });
      for (const item of res.items ?? []) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          all.push(item);
        }
      }
      if (!res.nextCursor || seenCursors.has(res.nextCursor)) break;
      seenCursors.add(res.nextCursor);
      cursor = res.nextCursor;
    }
    return all;
  },
};
