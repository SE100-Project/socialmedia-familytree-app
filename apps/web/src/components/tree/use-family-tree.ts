import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAllBranches } from '../../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, type Me } from '../../lib/me';
import { profileDetailApi } from '../../lib/profile-detail-api';
import {
  clearTreeFallbackCache,
  treeApi,
  type TreeBranchChildrenResponse,
  type TreeFamilyUnit,
  type TreeRootResponse,
} from '../../lib/tree-api';
import type { FamilyTreeLayoutResult } from '../../pages/genealogy/family-tree-layout';
import { RING_DEPTH } from './ring-layout';
import {
  findDeepestExpandedIds,
  findFamilyPath,
  findFamilyPathByMemberId,
} from './tree-model';

export const NODE_BUDGET_LIMIT = 500;
export const TREE_SIGNED_URL_STALE_TIME_MS = 20 * 60 * 1000;
/** Trần của GET /tree; đủ để tìm đường từ một người lên gốc và dựng "Quanh tôi". */
export const TREE_DEEP_DEPTH = 10;

type ChildrenMap = Record<string, TreeFamilyUnit[]>;
const NO_CHILDREN: ChildrenMap = {};
const NO_BRANCHES: TreeRootResponse['branches'] = [];

export type BranchStatus = UseQueryResult<TreeBranchChildrenResponse>['status'];

export interface UseFamilyTreeParams {
  user: Me | null;
  /** Đang xem vòng đời: tải 5 đời từ gốc đang xem. */
  ringActive: boolean;
  /** Đang xem "Quanh tôi": tải 10 đời từ gốc họ. */
  aroundActive: boolean;
  selectProfile: (profileId: string) => void;
  onLocateMissing: () => void;
}

export function useFamilyTree({
  user,
  ringActive,
  aroundActive,
  selectProfile,
  onLocateMissing,
}: UseFamilyTreeParams) {
  const queryClient = useQueryClient();
  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;
  const isHead = isClanHead(user);
  const canManagePlacement = isHead || getManagedBranchIds(user).length > 0;

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const [focusedFamilyId, setFocusedFamilyId] = useState<string | null>(null);
  const [pendingFocusMemberId, setPendingFocusMemberId] = useState<string | null>(null);
  const [locatingViewer, setLocatingViewer] = useState(false);

  const rootQuery = useQuery({
    queryKey: ['family-tree', viewerKey, 'root'],
    queryFn: () => treeApi.getTreeRoot({ depth: 2 }),
    staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
    refetchInterval: TREE_SIGNED_URL_STALE_TIME_MS,
  });

  const unplacedQuery = useQuery({
    queryKey: ['tree-unplaced', viewerKey],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
    enabled: canManagePlacement,
  });

  // Tải danh sách chi để gắn nhãn "Trưởng chi"; lỗi chỉ mất nhãn, cây vẫn hiện bình thường.
  const branchesMetaQuery = useQuery({
    queryKey: ['branches', 'all', viewerKey],
    queryFn: () => fetchAllBranches(),
    staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
    retry: false,
  });

  const branchMemberCounts = useMemo(
    () => new Map((branchesMetaQuery.data ?? []).map((b) => [b.id, b.memberCount])),
    [branchesMetaQuery.data],
  );

  const branchHeadProfileIds = useMemo(() => {
    const ids = new Set<string>();
    for (const branch of branchesMetaQuery.data ?? []) {
      const headProfileId = branch.branchHead?.profileId;
      if (headProfileId) {
        ids.add(headProfileId);
      }
    }
    return ids;
  }, [branchesMetaQuery.data]);

  const rootUnit = rootQuery.data?.root ?? null;
  const viewerProfileId = user?.profileId ?? null;
  const viewerPlacement = rootQuery.data?.viewerPlacement ?? null;

  const ringRootId =
    focusedFamilyId && focusedFamilyId !== rootUnit?.id ? focusedFamilyId : null;
  const ringQuery = useQuery({
    queryKey: ['family-tree', viewerKey, 'ring', ringRootId ?? 'root'],
    queryFn: () => treeApi.getTreeRoot({ rootId: ringRootId ?? undefined, depth: RING_DEPTH }),
    enabled: ringActive && rootUnit !== null,
    staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
    refetchInterval: TREE_SIGNED_URL_STALE_TIME_MS,
    placeholderData: keepPreviousData,
  });
  const ringChildren = ringQuery.data?.childrenByFamilyId ?? NO_CHILDREN;

  // Ngoài 5 đời đầu thì vòng đời cũng cần dữ liệu sâu để vẽ "Đường về cội nguồn".
  const viewerBeyondRing = useMemo(() => {
    if (!ringActive || !rootUnit || !viewerProfileId || viewerPlacement === 'WAITING') return false;
    if (!ringQuery.isSuccess || ringQuery.isPlaceholderData || ringRootId) return false;
    return findFamilyPathByMemberId(rootUnit, viewerProfileId, ringChildren) === null;
  }, [
    ringActive,
    rootUnit,
    viewerProfileId,
    viewerPlacement,
    ringQuery.isSuccess,
    ringQuery.isPlaceholderData,
    ringRootId,
    ringChildren,
  ]);
  const deepQuery = useQuery({
    queryKey: ['family-tree', viewerKey, 'deep'],
    queryFn: () => treeApi.getTreeRoot({ depth: TREE_DEEP_DEPTH }),
    enabled: rootUnit !== null && (aroundActive || viewerBeyondRing),
    staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
    refetchInterval: TREE_SIGNED_URL_STALE_TIME_MS,
  });
  const deepChildren = deepQuery.data?.childrenByFamilyId ?? NO_CHILDREN;

  // Ghi lại các nhánh vừa tải để đổi sang sơ đồ hay danh sách không phải tải lại.
  useEffect(() => {
    const seed = (data: TreeRootResponse | undefined, updatedAt: number) => {
      for (const [familyId, children] of Object.entries(data?.childrenByFamilyId ?? {})) {
        const key = ['family-tree', viewerKey, 'branch', familyId];
        const known = queryClient.getQueryState(key);
        if (known?.data !== undefined && known.dataUpdatedAt >= updatedAt) continue;
        queryClient.setQueryData<TreeBranchChildrenResponse>(
          key,
          { familyId, children },
          { updatedAt },
        );
      }
    };
    if (!ringQuery.isPlaceholderData) seed(ringQuery.data, ringQuery.dataUpdatedAt);
    seed(deepQuery.data, deepQuery.dataUpdatedAt);
  }, [
    ringQuery.data,
    ringQuery.dataUpdatedAt,
    ringQuery.isPlaceholderData,
    deepQuery.data,
    deepQuery.dataUpdatedAt,
    queryClient,
    viewerKey,
  ]);

  const effectiveExpandedIds = useMemo(() => {
    const next = new Set(expandedIds);
    if (rootUnit && !rootCollapsed) next.add(rootUnit.id);
    return next;
  }, [expandedIds, rootCollapsed, rootUnit]);

  const observedBranchIds = useMemo(() => {
    if (!rootUnit) return [];
    const seeded = rootQuery.data?.childrenByFamilyId ?? {};
    return Array.from(effectiveExpandedIds).filter((id) => !seeded[id]);
  }, [effectiveExpandedIds, rootQuery.data?.childrenByFamilyId, rootUnit]);

  const combineBranches = useCallback(
    (queries: UseQueryResult<TreeBranchChildrenResponse>[]) => {
      const childrenById: Record<string, TreeFamilyUnit[]> = {
        ...(rootQuery.data?.childrenByFamilyId ?? {}),
      };
      const statusById: Record<string, BranchStatus> = {};

      for (let i = 0; i < queries.length; i++) {
        const id = observedBranchIds[i];
        const query = queries[i];
        statusById[id] = query.status;
        if (query.data) {
          childrenById[id] = query.data.children;
        }
      }
      return { childrenById, statusById };
    },
    [observedBranchIds, rootQuery.data?.childrenByFamilyId],
  );

  const { childrenById, statusById } = useQueries({
    queries: observedBranchIds.map((familyId) => ({
      queryKey: ['family-tree', viewerKey, 'branch', familyId] as const,
      queryFn: () => treeApi.getTreeChildren(familyId),
      staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
      refetchInterval: TREE_SIGNED_URL_STALE_TIME_MS,
    })),
    combine: combineBranches,
  });

  /** Mọi nhánh đã tải từ bất cứ dạng xem nào. */
  const knownChildren = useMemo<ChildrenMap>(
    () => ({ ...deepChildren, ...ringChildren, ...childrenById }),
    [deepChildren, ringChildren, childrenById],
  );

  const expandPathTo = useCallback(
    (match: (root: TreeFamilyUnit) => TreeFamilyUnit[] | null, includeLast: boolean) => {
      const path = rootUnit ? match(rootUnit) : null;
      if (!path) return false;
      const ids = (includeLast ? path : path.slice(0, -1)).map((unit) => unit.id);
      setRootCollapsed(false);
      setExpandedIds((current) =>
        ids.every((id) => current.has(id)) ? current : new Set([...current, ...ids]),
      );
      return true;
    },
    [rootUnit],
  );

  const toggleBranch = useCallback(
    (familyId: string) => {
      if (rootUnit && familyId === rootUnit.id) {
        setRootCollapsed((collapsed) => !collapsed);
        return;
      }

      setExpandedIds((current) => {
        const next = new Set(current);
        if (!next.has(familyId)) {
          next.add(familyId);
          return next;
        }

        const closing = [familyId];
        for (const id of closing) {
          next.delete(id);
          const children =
            childrenById[id] ??
            queryClient.getQueryData<TreeBranchChildrenResponse>([
              'family-tree',
              viewerKey,
              'branch',
              id,
            ])?.children ??
            [];
          for (const child of children) {
            if (next.has(child.id)) closing.push(child.id);
          }
        }
        return next;
      });
    },
    [childrenById, queryClient, rootUnit, viewerKey],
  );

  const retryBranch = useCallback(
    (familyId: string) => {
      void queryClient.refetchQueries({
        queryKey: ['family-tree', viewerKey, 'branch', familyId],
        exact: true,
      });
    },
    [queryClient, viewerKey],
  );

  const focusSubtree = useCallback(
    (familyId: string) => {
      setFocusedFamilyId(familyId);
      if (rootUnit && familyId === rootUnit.id) {
        setRootCollapsed(false);
        return;
      }
      // Mở cả các đời phía trên để đường dẫn vẫn tìm thấy khi rời vòng đời.
      if (expandPathTo((root) => findFamilyPath(root, familyId, knownChildren), true)) return;
      setExpandedIds((current) => {
        if (current.has(familyId)) return current;
        const next = new Set(current);
        next.add(familyId);
        return next;
      });
    },
    [rootUnit, expandPathTo, knownChildren],
  );

  /** Mở các đời phía trên một người để dạng sơ đồ hoặc danh sách cuộn được tới người đó. */
  const revealMember = useCallback(
    (memberId: string) => {
      setFocusedFamilyId(null);
      if (expandPathTo((root) => findFamilyPathByMemberId(root, memberId, knownChildren), true)) {
        setPendingFocusMemberId(memberId);
      }
    },
    [expandPathTo, knownChildren],
  );

  const focusBreadcrumbs = useMemo(() => {
    if (!rootUnit) return [];
    if (!focusedFamilyId) return [rootUnit];
    return findFamilyPath(rootUnit, focusedFamilyId, knownChildren) ?? [rootUnit];
  }, [rootUnit, focusedFamilyId, knownChildren]);

  const effectiveRoot = focusBreadcrumbs[focusBreadcrumbs.length - 1] ?? rootUnit;

  const deepestExpandedIds = useMemo(
    () =>
      effectiveRoot
        ? findDeepestExpandedIds(effectiveRoot, childrenById, effectiveExpandedIds)
        : [],
    [effectiveRoot, childrenById, effectiveExpandedIds],
  );

  const collapseOneLevel = useCallback(() => {
    if (deepestExpandedIds.length === 0) return;
    const rootOnly =
      rootUnit !== null &&
      deepestExpandedIds.length === 1 &&
      deepestExpandedIds[0] === rootUnit.id;
    if (rootOnly) {
      setRootCollapsed(true);
      return;
    }
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const id of deepestExpandedIds) next.delete(id);
      return next;
    });
  }, [deepestExpandedIds, rootUnit]);

  const expandNextLevel = useCallback(
    (layout: FamilyTreeLayoutResult | null, currentNodeCount: number) => {
      if (rootCollapsed) {
        setRootCollapsed(false);
        return;
      }
      if (!layout || currentNodeCount >= NODE_BUDGET_LIMIT) return;
      const expandable = new Set<string>();
      let projectedCount = currentNodeCount;
      for (const item of layout.members) {
        if (item.member.isSpouse || expandable.has(item.family.id)) continue;
        if (item.family.childCount > 0 && !effectiveExpandedIds.has(item.family.id)) {
          if (expandable.size > 0 && projectedCount + item.family.childCount > NODE_BUDGET_LIMIT) {
            break;
          }
          expandable.add(item.family.id);
          projectedCount += item.family.childCount;
        }
      }
      if (expandable.size === 0) return;
      setExpandedIds((current) => {
        const next = new Set(current);
        for (const id of expandable) next.add(id);
        return next;
      });
    },
    [effectiveExpandedIds, rootCollapsed],
  );

  const resetExpansion = useCallback(() => {
    const wasFocused = focusedFamilyId !== null;
    setFocusedFamilyId(null);
    setRootCollapsed(false);
    setExpandedIds(new Set());
    return wasFocused;
  }, [focusedFamilyId]);

  const locateViewer = useCallback(
    async (params: {
      viewerNodeId: string | null;
      onVisibleMember: (memberId: string) => void;
      onWillFocusMember: () => void;
    }) => {
      const targetId = user?.profileId;
      if (!targetId) return;

      if (params.viewerNodeId) {
        selectProfile(params.viewerNodeId);
        params.onVisibleMember(params.viewerNodeId);
        return;
      }

      if (!rootUnit) {
        selectProfile(targetId);
        return;
      }

      const localPath = findFamilyPathByMemberId(rootUnit, targetId, knownChildren);
      if (localPath) {
        params.onWillFocusMember();
        setFocusedFamilyId(null);
        setRootCollapsed(false);
        setExpandedIds((current) => {
          const next = new Set(current);
          for (const unit of localPath.slice(0, -1)) {
            next.add(unit.id);
          }
          return next;
        });
        setPendingFocusMemberId(targetId);
        selectProfile(targetId);
        return;
      }

      setLocatingViewer(true);
      try {
        const parentOf = new Map<string, string[]>();
        const visited = new Set<string>([targetId]);
        const queue: Array<{ id: string; depth: number }> = [{ id: targetId, depth: 0 }];
        let hitAncestorId: string | null = null;
        let hitPath: TreeFamilyUnit[] | null = null;
        let requests = 0;

        while (queue.length > 0 && requests < 25) {
          const current = queue.shift()!;
          if (current.depth >= 10) continue;
          requests += 1;
          const detail = await profileDetailApi.getProfileDetail(current.id, {
            profileId: user?.profileId,
            isClanHead: isHead,
          });
          const nextHop =
            current.id === targetId
              ? [...(detail.relations?.parents ?? []), ...(detail.relations?.spouses ?? [])]
              : (detail.relations?.parents ?? []);
          for (const parent of nextHop) {
            if (!visited.has(parent.id)) {
              visited.add(parent.id);
              parentOf.set(parent.id, [...(parentOf.get(parent.id) ?? []), current.id]);
              const found = findFamilyPathByMemberId(rootUnit, parent.id, childrenById);
              if (found) {
                hitAncestorId = parent.id;
                hitPath = found;
                break;
              }
              queue.push({ id: parent.id, depth: current.depth + 1 });
            }
          }
          if (hitPath) break;
        }

        if (!hitPath || !hitAncestorId) {
          selectProfile(targetId);
          onLocateMissing();
          return;
        }

        const chainSet = new Set<string>([hitAncestorId]);
        const downQueue = [hitAncestorId];
        while (downQueue.length > 0) {
          const id = downQueue.shift()!;
          for (const childId of parentOf.get(id) ?? []) {
            if (!chainSet.has(childId)) {
              chainSet.add(childId);
              downQueue.push(childId);
            }
          }
        }

        const toExpand = hitPath.slice(0, -1).map((u) => u.id);
        let cur: TreeFamilyUnit = hitPath[hitPath.length - 1];
        for (let step = 0; step < 10; step++) {
          if (cur.members.some((m) => m.id === targetId)) break;
          toExpand.push(cur.id);
          let children = childrenById[cur.id];
          if (!children) {
            const res = await queryClient.fetchQuery({
              queryKey: ['family-tree', viewerKey, 'branch', cur.id] as const,
              queryFn: () => treeApi.getTreeChildren(cur.id),
              staleTime: TREE_SIGNED_URL_STALE_TIME_MS,
            });
            children = res.children;
          }
          const nextUnit = children.find((child) => child.members.some((m) => chainSet.has(m.id)));
          if (!nextUnit) break;
          cur = nextUnit;
        }

        const reachedTarget = cur.members.some((m) => m.id === targetId);
        if (!reachedTarget) {
          selectProfile(targetId);
          onLocateMissing();
          return;
        }

        params.onWillFocusMember();
        setFocusedFamilyId(null);
        setRootCollapsed(false);
        setExpandedIds((current) => {
          const next = new Set(current);
          for (const id of toExpand) next.add(id);
          return next;
        });
        setPendingFocusMemberId(targetId);
        selectProfile(targetId);
      } catch {
        selectProfile(targetId);
        onLocateMissing();
      } finally {
        setLocatingViewer(false);
      }
    },
    [
      user?.profileId,
      isHead,
      rootUnit,
      childrenById,
      knownChildren,
      queryClient,
      viewerKey,
      selectProfile,
      onLocateMissing,
    ],
  );

  const refresh = useCallback(async () => {
    clearTreeFallbackCache();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['family-tree', viewerKey] }),
      queryClient.invalidateQueries({ queryKey: ['branches', 'all', viewerKey] }),
      ...(canManagePlacement
        ? [queryClient.invalidateQueries({ queryKey: ['tree-unplaced', viewerKey] })]
        : []),
    ]);
  }, [canManagePlacement, queryClient, viewerKey]);

  const invalidateAfterPlaced = useCallback(async () => {
    clearTreeFallbackCache();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['family-tree', viewerKey] }),
      queryClient.invalidateQueries({ queryKey: ['tree-unplaced', viewerKey] }),
      queryClient.invalidateQueries({ queryKey: ['profiles'] }),
      queryClient.invalidateQueries({ queryKey: ['profile-detail'] }),
      queryClient.invalidateQueries({ queryKey: ['relationships'] }),
      queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
    ]);
  }, [queryClient, viewerKey]);

  const totalProfiles = rootQuery.data?.totalProfiles ?? 0;
  const unconnectedCount = rootQuery.data?.unconnectedCount ?? 0;
  const branches = rootQuery.data?.branches ?? NO_BRANCHES;
  const unplacedItems = unplacedQuery.data ?? [];
  const outOfScopeUnplacedCount = unplacedQuery.isSuccess
    ? Math.max(0, unconnectedCount - unplacedItems.length)
    : 0;

  return {
    viewerKey,
    isHead,
    canManagePlacement,
    rootQuery,
    ringQuery,
    deepQuery,
    unplacedQuery,
    rootUnit,
    effectiveRoot,
    branches,
    branchHeadProfileIds,
    branchMemberCounts,
    totalProfiles,
    unconnectedCount,
    viewerPlacement,
    unplacedItems,
    outOfScopeUnplacedCount,
    expandedIds,
    rootCollapsed,
    effectiveExpandedIds,
    childrenById,
    knownChildren,
    statusById,
    focusedFamilyId,
    setFocusedFamilyId,
    focusBreadcrumbs,
    deepestExpandedIds,
    pendingFocusMemberId,
    setPendingFocusMemberId,
    locatingViewer,
    toggleBranch,
    retryBranch,
    focusSubtree,
    revealMember,
    collapseOneLevel,
    expandNextLevel,
    resetExpansion,
    locateViewer,
    refresh,
    invalidateAfterPlaced,
  };
}
