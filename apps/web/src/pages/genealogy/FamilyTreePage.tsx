import { useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Crosshair,
  Focus,
  GitBranchPlus,
  Info,
  Link2,
  ListTree,
  LocateFixed,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  PlaceProfileDialog,
  type PlaceProfileTarget,
} from '../../components/genealogy/PlaceProfileDialog';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { Avatar, Button, Spinner, useToast } from '../../components/ui';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { profileDetailApi } from '../../lib/profile-detail-api';
import {
  clearTreeFallbackCache,
  treeApi,
  type TreeBranchChildrenResponse,
  type TreeFamilyUnit,
  type TreeMember,
} from '../../lib/tree-api';
import { layoutFamilyTree, type TreeLayoutDirection } from './family-tree-layout';
import './family-tree.css';

const NODE_BUDGET_LIMIT = 500;
const SEMANTIC_ZOOM_THRESHOLD = 0.55;
const SMART_FOCUS_THRESHOLD = 16;
const TREE_FIT_VIEW_OPTIONS = { padding: 0.18, maxZoom: 1 } as const;

function getMiniMapNodeColor(node: Node): string {
  const member = (node.data as FamilyMemberNodeData | undefined)?.member;
  if (!member) return '#94a3b8';
  if (member.isAnonymous) return '#a1a1aa';
  if (member.status === 'DECEASED') return '#78716c';
  if (member.isSpouse) return '#b4690e';
  return '#087f6b';
}

type BranchStatus = UseQueryResult<TreeBranchChildrenResponse>['status'];
type TreeViewMode = 'tree-tb' | 'tree-lr' | 'outline';

type FamilyMemberNodeData = {
  member: TreeMember;
  familyId: string;
  childCount: number;
  hasNextSpouse: boolean;
  hasMultipleSpouses: boolean;
  expanded: boolean;
  selected: boolean;
  dimmed: boolean;
  showPortrait: boolean;
  direction: TreeLayoutDirection;
  compactCard: boolean;
  semanticCompact: boolean;
  canFocusSubtree: boolean;
  branchStatus?: BranchStatus;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
  focusSubtree: (familyId: string) => void;
};

type FamilyMemberNodeType = Node<FamilyMemberNodeData, 'member'>;

function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function findFamilyPath(
  root: TreeFamilyUnit,
  targetId: string,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
): TreeFamilyUnit[] | null {
  if (root.id === targetId) return [root];
  const visited = new Set<string>([root.id]);
  const stack: Array<{ unit: TreeFamilyUnit; path: TreeFamilyUnit[] }> = [
    { unit: root, path: [root] },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const children = childrenById[current.unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const nextPath = [...current.path, child];
      if (child.id === targetId) return nextPath;
      stack.push({ unit: child, path: nextPath });
    }
  }
  return null;
}

function findFamilyPathByMemberId(
  root: TreeFamilyUnit,
  memberId: string,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
): TreeFamilyUnit[] | null {
  if (root.members.some((m) => m.id === memberId)) return [root];
  const visited = new Set<string>([root.id]);
  const stack: Array<{ unit: TreeFamilyUnit; path: TreeFamilyUnit[] }> = [
    { unit: root, path: [root] },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const children = childrenById[current.unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const nextPath = [...current.path, child];
      if (child.members.some((m) => m.id === memberId)) return nextPath;
      stack.push({ unit: child, path: nextPath });
    }
  }
  return null;
}

function findDeepestExpandedIds(
  root: TreeFamilyUnit,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  expandedIds: ReadonlySet<string>,
): string[] {
  if (!expandedIds.has(root.id)) return [];

  const visited = new Set<string>([root.id]);
  const queue: Array<{ unit: TreeFamilyUnit; depth: number }> = [{ unit: root, depth: 0 }];
  let maxDepth = 0;
  let deepestIds: string[] = [root.id];

  while (queue.length > 0) {
    const { unit, depth } = queue.shift()!;
    if (!expandedIds.has(unit.id)) continue;

    if (depth > maxDepth) {
      maxDepth = depth;
      deepestIds = [unit.id];
    } else if (depth === maxDepth && !deepestIds.includes(unit.id)) {
      deepestIds.push(unit.id);
    }

    const children = childrenById[unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      if (expandedIds.has(child.id)) {
        queue.push({ unit: child, depth: depth + 1 });
      }
    }
  }

  return deepestIds;
}

function formatMemberLifespan(member: TreeMember): string {
  if (member.isAnonymous) return 'Hồ sơ đã ẩn';
  const birth = member.birthYear ? String(member.birthYear) : '?';
  if (member.status === 'DECEASED') {
    const death = member.deathYear ? String(member.deathYear) : '?';
    const cal = member.deathCalendar === 'LUNAR' ? ' (ÂL)' : '';
    return `${birth} – ${death}${cal}`;
  }
  return member.birthYear ? `Sinh ${birth}` : (member.branchName ?? 'Thành viên');
}

const FamilyMemberNode = memo(function FamilyMemberNode({ data }: NodeProps<FamilyMemberNodeType>) {
  const {
    member,
    familyId,
    childCount,
    hasNextSpouse,
    hasMultipleSpouses,
    expanded,
    selected,
    dimmed,
    showPortrait,
    direction,
    compactCard,
    semanticCompact,
    canFocusSubtree,
    branchStatus,
    toggleBranch,
    retryBranch,
    selectProfile,
    focusSubtree,
  } = data;

  const isPrimary = !member.isSpouse;
  const isHorizontal = direction === 'LR';
  const classNames = [
    'family-tree-node',
    member.isSpouse ? 'is-spouse' : '',
    member.status === 'DECEASED' ? 'is-deceased' : '',
    member.isAnonymous ? 'is-removed' : '',
    selected ? 'is-selected' : '',
    dimmed ? 'is-dimmed' : '',
    compactCard ? 'is-compact-card' : '',
    semanticCompact ? 'is-semantic-compact' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const lifespanText = formatMemberLifespan(member);
  const subLabel =
    !member.isAnonymous && member.branchName && member.birthYear ? member.branchName : null;
  const expandLabel = compactCard ? `Mở (${childCount})` : `Mở nhánh (${childCount} con)`;

  return (
    <div
      className={classNames}
      role="button"
      tabIndex={0}
      aria-label={`${member.displayName}, đời ${member.generation ?? '?'} — bấm để xem hồ sơ`}
      title="Bấm để xem hồ sơ chi tiết"
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectProfile(member.id);
        }
      }}
    >
      {isPrimary ? (
        isHorizontal ? (
          <>
            <Handle id="parent" type="target" position={Position.Left} />
            <Handle id="descendants" type="source" position={Position.Right} />
            {hasNextSpouse && <Handle id="spouse-out" type="source" position={Position.Bottom} />}
            {hasMultipleSpouses && (
              <Handle
                id="spouse-multi-out"
                type="source"
                position={Position.Left}
                style={{ top: '75%' }}
              />
            )}
          </>
        ) : (
          <>
            <Handle id="parent" type="target" position={Position.Top} />
            <Handle id="descendants" type="source" position={Position.Bottom} />
            {hasNextSpouse && <Handle id="spouse-out" type="source" position={Position.Right} />}
            {hasMultipleSpouses && (
              <Handle
                id="spouse-multi-out"
                type="source"
                position={Position.Top}
                style={{ left: '75%' }}
              />
            )}
          </>
        )
      ) : isHorizontal ? (
        <>
          <Handle id="spouse-in" type="target" position={Position.Top} />
          {hasMultipleSpouses && (
            <Handle
              id="spouse-multi-in"
              type="target"
              position={Position.Left}
              style={{ top: '25%' }}
            />
          )}
          <Handle id="descendants" type="source" position={Position.Right} />
        </>
      ) : (
        <>
          <Handle id="spouse-in" type="target" position={Position.Left} />
          {hasMultipleSpouses && (
            <Handle
              id="spouse-multi-in"
              type="target"
              position={Position.Top}
              style={{ left: '25%' }}
            />
          )}
          <Handle id="descendants" type="source" position={Position.Bottom} />
        </>
      )}

      {!semanticCompact && (
        <div className="family-tree-node-top">
          <span className="family-tree-gen-pill">Đời {member.generation ?? '?'}</span>
          {member.isAnonymous ? (
            <span className="family-tree-status-tag">Khuyết danh</span>
          ) : member.status === 'DECEASED' ? (
            <span className="family-tree-status-tag is-deceased">Đã mất</span>
          ) : member.isSpouse ? (
            <span className="family-tree-status-tag is-spouse">Vợ/Chồng</span>
          ) : null}
        </div>
      )}

      <div className="family-tree-node-body">
        {showPortrait && !compactCard && !semanticCompact && (
          <Avatar
            src={member.isAnonymous ? null : (member.portraitUrl ?? null)}
            name={member.displayName}
            fallbackText={member.isAnonymous ? '?' : undefined}
            size="md"
            className={`family-tree-portrait${
              member.isAnonymous ? ' is-removed' : member.status === 'DECEASED' ? ' is-deceased' : ''
            }`}
            decorative
          />
        )}
        <div className="family-tree-node-text">
          <strong className="family-tree-node-name">{member.displayName}</strong>
          <div className="family-tree-node-meta">
            {lifespanText}
            {subLabel ? ` · ${subLabel}` : ''}
          </div>
        </div>
      </div>

      {isPrimary && childCount > 0 && (
        <div className="family-tree-node-actions">
          <button
            type="button"
            className="family-tree-toggle nodrag nopan"
            aria-label={`${expanded ? 'Thu gọn' : 'Mở nhánh'} ${member.displayName}`}
            aria-expanded={expanded}
            onClick={(e) => {
              e.stopPropagation();
              toggleBranch(familyId);
            }}
          >
            {expanded ? (
              <>
                <ChevronDown size={13} aria-hidden="true" />
                <span>Thu gọn</span>
              </>
            ) : (
              <>
                <ChevronRight size={13} aria-hidden="true" />
                <span>{expandLabel}</span>
              </>
            )}
          </button>

          {canFocusSubtree && (
            <button
              type="button"
              className="family-tree-focus-btn nodrag nopan"
              aria-label={`Xem nhánh từ ${member.displayName}`}
              title="Xem nhánh này làm gốc tạm thời"
              onClick={(e) => {
                e.stopPropagation();
                focusSubtree(familyId);
              }}
            >
              <Focus size={12} aria-hidden="true" />
              {!compactCard && <span>Xem từ đây</span>}
            </button>
          )}

          {expanded && branchStatus === 'pending' && (
            <span className="family-tree-branch-state" role="status">
              Đang tải…
            </span>
          )}
          {expanded && branchStatus === 'error' && (
            <button
              type="button"
              className="family-tree-toggle nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                retryBranch(familyId);
              }}
            >
              Thử lại
            </button>
          )}
        </div>
      )}
    </div>
  );
});

const nodeTypes = { member: FamilyMemberNode } satisfies NodeTypes;

interface FamilyTreeOutlineProps {
  rootUnit: TreeFamilyUnit;
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>;
  expandedIds: ReadonlySet<string>;
  statusById: Readonly<Partial<Record<string, BranchStatus>>>;
  selectedId: string | null;
  branchFilter: string;
  normalizedSearch: string;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
  focusSubtree: (familyId: string) => void;
}

function FamilyTreeOutline({
  rootUnit,
  childrenById,
  expandedIds,
  statusById,
  selectedId,
  branchFilter,
  normalizedSearch,
  toggleBranch,
  retryBranch,
  selectProfile,
  focusSubtree,
}: FamilyTreeOutlineProps) {
  const renderBranch = (family: TreeFamilyUnit, depth: number, visited: Set<string>) => {
    const primary = family.members[0];
    if (!primary) return null;
    const spouses = family.members.slice(1);
    const expanded = expandedIds.has(family.id);
    const children = childrenById[family.id] ?? [];
    const branchStatus = statusById[family.id];
    const isCurrentRoot = family.id === rootUnit.id;

    const matchesMember = (member: TreeMember) => {
      const okBranch = !branchFilter || member.branchId === branchFilter;
      const okSearch =
        !normalizedSearch || normalizeSearchText(member.displayName).includes(normalizedSearch);
      return okBranch && okSearch;
    };

    const rowMatched = family.members.some(matchesMember);
    const hasFilter = Boolean(branchFilter || normalizedSearch);
    const canExpand = family.childCount > 0;
    const expandText = `${family.childCount} con`;

    const nextVisited = new Set(visited);
    nextVisited.add(family.id);

    return (
      <li
        key={family.id}
        role="treeitem"
        aria-expanded={canExpand ? expanded : undefined}
        className="family-tree-outline-item"
      >
        <div
          className={[
            'family-tree-outline-row',
            selectedId === primary.id ? 'is-selected' : '',
            hasFilter && !rowMatched ? 'is-dimmed' : '',
            hasFilter && rowMatched ? 'is-matched' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          data-outline-member-id={primary.id}
          data-depth={depth}
        >
          <div className="family-tree-outline-main">
            {canExpand ? (
              <button
                type="button"
                className="family-tree-outline-toggle"
                aria-label={`${expanded ? 'Thu gọn' : 'Mở nhánh'} ${primary.displayName} (${family.childCount} con)`}
                aria-expanded={expanded}
                onClick={() => toggleBranch(family.id)}
              >
                {expanded ? (
                  <ChevronDown size={14} aria-hidden="true" />
                ) : (
                  <ChevronRight size={14} aria-hidden="true" />
                )}
                {!expanded && <span>{expandText}</span>}
              </button>
            ) : (
              <span className="family-tree-outline-spacer" aria-hidden="true" />
            )}

            <span className="family-tree-gen-pill">Đời {primary.generation ?? '?'}</span>

            <button
              type="button"
              className="family-tree-outline-name"
              onClick={() => selectProfile(primary.id)}
            >
              <strong>{primary.displayName}</strong>
              <span className="family-tree-outline-meta">
                {formatMemberLifespan(primary)}
                {primary.branchName ? ` · ${primary.branchName}` : ''}
                {primary.status === 'DECEASED' ? ' · Đã mất' : ''}
              </span>
            </button>

            {spouses.length > 0 && (
              <div className="family-tree-outline-spouses" aria-label="Vợ hoặc chồng">
                {spouses.map((spouse) => (
                  <button
                    key={spouse.id}
                    type="button"
                    data-outline-member-id={spouse.id}
                    className={`family-tree-outline-spouse-chip${
                      selectedId === spouse.id ? ' is-selected' : ''
                    }`}
                    onClick={() => selectProfile(spouse.id)}
                  >
                    {spouse.displayName}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="family-tree-outline-actions">
            {expanded && branchStatus === 'pending' && (
              <span className="family-tree-branch-state" role="status">
                Đang tải…
              </span>
            )}
            {expanded && branchStatus === 'error' && (
              <button
                type="button"
                className="family-tree-toggle"
                onClick={() => retryBranch(family.id)}
              >
                Thử lại
              </button>
            )}
            {canExpand && !isCurrentRoot && (
              <button
                type="button"
                className="family-tree-focus-btn"
                aria-label={`Xem nhánh từ ${primary.displayName}`}
                onClick={() => focusSubtree(family.id)}
              >
                <Focus size={12} aria-hidden="true" />
                <span>Xem từ đây</span>
              </button>
            )}
            <button
              type="button"
              className="family-tree-detail-btn"
              aria-label={`Xem chi tiết ${primary.displayName}`}
              onClick={() => selectProfile(primary.id)}
            >
              <Info size={13} aria-hidden="true" />
              <span>Chi tiết</span>
            </button>
          </div>
        </div>

        {canExpand && expanded && children.length > 0 && (
          <ul role="group" className="family-tree-outline-children">
            {children
              .filter((child) => !nextVisited.has(child.id))
              .map((child) => renderBranch(child, depth + 1, nextVisited))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul role="tree" aria-label="Mục lục phả hệ" className="family-tree-outline">
      {renderBranch(rootUnit, 0, new Set())}
    </ul>
  );
}

export interface FamilyTreePageProps {
  onSelectProfile?: (profileId: string | null) => void;
  selectedProfileId?: string | null;
}

function FamilyTreeCanvas({ onSelectProfile, selectedProfileId }: FamilyTreePageProps) {
  const queryClient = useQueryClient();
  const { fitView, screenToFlowPosition, setCenter, getZoom } = useReactFlow();
  const toast = useToast();
  const { user } = useMe();
  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;
  const canvasRef = useRef<HTMLElement | null>(null);
  const pendingAnchorRef = useRef<{ memberId: string; zoom: number } | null>(null);
  const matchedKeyRef = useRef('');

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [treeSearch, setTreeSearch] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [showPortraits, setShowPortraits] = useState(true);
  const [viewMode, setViewMode] = useState<TreeViewMode>('tree-tb');
  const [compactMode, setCompactMode] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [focusedFamilyId, setFocusedFamilyId] = useState<string | null>(null);
  const [pendingFocusMemberId, setPendingFocusMemberId] = useState<string | null>(null);
  const [locatingViewer, setLocatingViewer] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [placeTarget, setPlaceTarget] = useState<PlaceProfileTarget | null>(null);
  const hasAutoFocusedRef = useRef(false);

  const canManagePlacement = isClanHead(user) || getManagedBranchIds(user).length > 0;

  const isControlled = selectedProfileId !== undefined;
  const activeSelectedId = isControlled ? selectedProfileId : internalSelectedId;

  // Presigned URL ảnh chân dung có hạn 30 phút -> đặt staleTime 20 phút để tự làm mới trước khi hết hạn.
  const TREE_SIGNED_URL_STALE_TIME_MS = 20 * 60 * 1000;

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

  const rootUnit = rootQuery.data?.root ?? null;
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

        // Thu gọn toàn bộ nhánh con nhưng giữ dữ liệu trong React Query cache.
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

  const selectProfile = useCallback(
    (profileId: string) => {
      if (!isControlled) {
        setInternalSelectedId(profileId);
      }
      onSelectProfile?.(profileId);
    },
    [isControlled, onSelectProfile],
  );

  const focusSubtree = useCallback(
    (familyId: string) => {
      setFocusedFamilyId(familyId);
      if (rootUnit && familyId === rootUnit.id) {
        setRootCollapsed(false);
        return;
      }
      setExpandedIds((current) => {
        if (current.has(familyId)) return current;
        const next = new Set(current);
        next.add(familyId);
        return next;
      });
    },
    [rootUnit],
  );

  const focusBreadcrumbs = useMemo(() => {
    if (!rootUnit) return [];
    if (!focusedFamilyId) return [rootUnit];
    return findFamilyPath(rootUnit, focusedFamilyId, childrenById) ?? [rootUnit];
  }, [rootUnit, focusedFamilyId, childrenById]);

  const effectiveRoot = focusBreadcrumbs[focusBreadcrumbs.length - 1] ?? rootUnit;
  const direction: TreeLayoutDirection = viewMode === 'tree-lr' ? 'LR' : 'TB';
  const isSemanticCompact = viewMode !== 'outline' && zoomLevel < SEMANTIC_ZOOM_THRESHOLD;

  const layout = useMemo(
    () =>
      effectiveRoot
        ? layoutFamilyTree(effectiveRoot, childrenById, effectiveExpandedIds, {
            direction,
            compact: compactMode,
          })
        : null,
    [effectiveRoot, childrenById, effectiveExpandedIds, direction, compactMode],
  );

  const normalizedSearch = normalizeSearchText(treeSearch);

  const nodes = useMemo<FamilyMemberNodeType[]>(
    () =>
      layout?.members.map(({ member, family, position, hasNextSpouse }) => {
        const matchesBranch = !branchFilter || member.branchId === branchFilter;
        const matchesSearch =
          !normalizedSearch || normalizeSearchText(member.displayName).includes(normalizedSearch);
        const expanded = effectiveExpandedIds.has(family.id);
        const canFocusSubtree =
          !member.isSpouse && family.childCount > 0 && family.id !== effectiveRoot?.id;

        return {
          id: member.id,
          type: 'member',
          position,
          width: layout.nodeWidth,
          height: layout.nodeHeight,
          sourcePosition: direction === 'LR' ? Position.Right : Position.Bottom,
          targetPosition: direction === 'LR' ? Position.Left : Position.Top,
          data: {
            member,
            familyId: family.id,
            childCount: family.childCount,
            hasNextSpouse,
            hasMultipleSpouses: family.members.length > 2,
            expanded,
            selected: activeSelectedId === member.id,
            dimmed: !matchesBranch || !matchesSearch,
            showPortrait: showPortraits,
            direction,
            compactCard: compactMode,
            semanticCompact: isSemanticCompact,
            canFocusSubtree,
            branchStatus: statusById[family.id],
            toggleBranch,
            retryBranch,
            selectProfile,
            focusSubtree,
          },
        };
      }) ?? [],
    [
      layout,
      effectiveExpandedIds,
      activeSelectedId,
      branchFilter,
      normalizedSearch,
      showPortraits,
      direction,
      compactMode,
      isSemanticCompact,
      effectiveRoot?.id,
      statusById,
      toggleBranch,
      retryBranch,
      selectProfile,
      focusSubtree,
    ],
  );

  const viewerNodeId = useMemo(
    () =>
      user?.profileId && nodes.some((node) => node.id === user.profileId) ? user.profileId : null,
    [nodes, user?.profileId],
  );

  const searchSuggestions = useMemo(() => {
    if (!normalizedSearch || !layout) return [];
    const results: TreeMember[] = [];
    for (const item of layout.members) {
      if (normalizeSearchText(item.member.displayName).includes(normalizedSearch)) {
        results.push(item.member);
        if (results.length >= 8) break;
      }
    }
    return results;
  }, [layout, normalizedSearch]);

  const deepestExpandedIds = useMemo(
    () =>
      effectiveRoot
        ? findDeepestExpandedIds(effectiveRoot, childrenById, effectiveExpandedIds)
        : [],
    [effectiveRoot, childrenById, effectiveExpandedIds],
  );

  const scrollToOutlineMember = useCallback((memberId: string) => {
    window.requestAnimationFrame(() => {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(memberId)
          : memberId.replace(/["\\]/g, '\\$&');
      const target = document.querySelector(`[data-outline-member-id="${escaped}"]`);
      target?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    });
  }, []);

  // Reset cờ căn khung tự động khi đổi tài khoản, gốc nhánh hoặc hướng cây.
  useEffect(() => {
    hasAutoFocusedRef.current = false;
  }, [viewerKey, focusedFamilyId, viewMode]);

  // Căn khung thông minh lần đầu: cây lớn ưu tiên người xem hoặc cặp gốc để Thủy tổ nằm giữa.
  useEffect(() => {
    if (
      viewMode === 'outline' ||
      !layout ||
      nodes.length === 0 ||
      hasAutoFocusedRef.current ||
      pendingFocusMemberId
    ) {
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      hasAutoFocusedRef.current = true;
      if (nodes.length > SMART_FOCUS_THRESHOLD) {
        const rootFocusTargets = effectiveRoot
          ? effectiveRoot.members.map((m) => ({ id: m.id }))
          : nodes.slice(0, 1).map((n) => ({ id: n.id }));
        const focusTargets = viewerNodeId ? [{ id: viewerNodeId }] : rootFocusTargets;
        void fitView({
          nodes: focusTargets,
          duration: 250,
          padding: 0.25,
          maxZoom: 0.95,
          minZoom: 0.65,
        });
      } else {
        void fitView({ duration: 250, padding: 0.18, maxZoom: 1 });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [viewMode, layout, nodes, effectiveRoot, viewerNodeId, pendingFocusMemberId, fitView]);

  const matchedKey = useMemo(() => {
    if (!branchFilter && !normalizedSearch) return '';
    return nodes
      .filter((n) => !n.data.dimmed)
      .map((n) => n.id)
      .join('|');
  }, [branchFilter, normalizedSearch, nodes]);
  matchedKeyRef.current = matchedKey;

  // Chỉ căn lại camera khi đổi điều kiện lọc hoặc tìm (tránh bật zoom khi mở thêm nhánh hoặc qua ngưỡng 0.55).
  useEffect(() => {
    if (viewMode === 'outline' || !matchedKeyRef.current) return;
    const matched = matchedKeyRef.current.split('|').map((id) => ({ id }));
    const raf = window.requestAnimationFrame(() => {
      void fitView({ nodes: matched, duration: 280, padding: 0.28, maxZoom: 1.05 });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [viewMode, branchFilter, normalizedSearch, fitView]);

  // Giữ thẻ gần tâm khung nhìn tại chỗ sau khi bật/tắt "Thẻ gọn".
  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor || viewMode === 'outline' || !layout) return;
    const target = layout.members.find((item) => item.member.id === anchor.memberId);
    if (!target) {
      pendingAnchorRef.current = null;
      return;
    }
    const x = target.position.x + layout.nodeWidth / 2;
    const y = target.position.y + layout.nodeHeight / 2;
    const raf = window.requestAnimationFrame(() => {
      pendingAnchorRef.current = null;
      void setCenter(x, y, { zoom: anchor.zoom, duration: 200 });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [layout, viewMode, setCenter]);

  // Sau khi mở nhánh để tới "Vị trí của tôi", đợi nút xuất hiện trong DOM/layout rồi mới căn khung.
  useEffect(() => {
    if (!pendingFocusMemberId) return;
    if (viewMode === 'outline') {
      scrollToOutlineMember(pendingFocusMemberId);
      setPendingFocusMemberId(null);
      return;
    }
    if (!nodes.some((n) => n.id === pendingFocusMemberId)) return;
    hasAutoFocusedRef.current = true;
    const targetId = pendingFocusMemberId;
    const raf = window.requestAnimationFrame(() => {
      setPendingFocusMemberId((cur) => (cur === targetId ? null : cur));
      void fitView({
        nodes: [{ id: targetId }],
        duration: 300,
        padding: 0.35,
        maxZoom: 1.05,
        minZoom: 0.8,
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingFocusMemberId, viewMode, nodes, fitView, scrollToOutlineMember]);

  useEffect(() => {
    if (!searchOpen || searchSuggestions.length === 0) {
      setActiveSuggestionIndex(-1);
      return;
    }
    setActiveSuggestionIndex((idx) => (idx >= searchSuggestions.length ? 0 : idx));
  }, [searchOpen, searchSuggestions.length]);

  const handleFocusViewer = useCallback(async () => {
    const targetId = user?.profileId;
    if (!targetId) return;

    if (viewerNodeId) {
      selectProfile(viewerNodeId);
      if (viewMode === 'outline') {
        scrollToOutlineMember(viewerNodeId);
        return;
      }
      void fitView({
        nodes: [{ id: viewerNodeId }],
        duration: 300,
        padding: 0.35,
        maxZoom: 1.05,
        minZoom: 0.8,
      });
      return;
    }

    if (!rootUnit) {
      selectProfile(targetId);
      return;
    }

    const localPath = findFamilyPathByMemberId(rootUnit, targetId, childrenById);
    if (localPath) {
      hasAutoFocusedRef.current = true;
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
          isClanHead: isClanHead(user),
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
        toast.show('info', 'Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.');
        return;
      }

      // Tập các hồ sơ nằm trên đường từ tổ tiên đã tải xuống tới người xem.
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
        toast.show('info', 'Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.');
        return;
      }

      hasAutoFocusedRef.current = true;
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
      toast.show('info', 'Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.');
    } finally {
      setLocatingViewer(false);
    }
  }, [
    user,
    viewerNodeId,
    rootUnit,
    childrenById,
    queryClient,
    viewerKey,
    viewMode,
    fitView,
    selectProfile,
    scrollToOutlineMember,
    toast,
  ]);

  const handlePickSearchSuggestion = useCallback(
    (memberId: string) => {
      setSearchOpen(false);
      selectProfile(memberId);
      if (viewMode === 'outline') {
        scrollToOutlineMember(memberId);
        return;
      }
      void fitView({
        nodes: [{ id: memberId }],
        duration: 300,
        padding: 0.35,
        maxZoom: 1.05,
        minZoom: 0.78,
      });
    },
    [viewMode, fitView, selectProfile, scrollToOutlineMember],
  );

  function handleResetToRoot() {
    const wasFocused = focusedFamilyId !== null;
    setFocusedFamilyId(null);
    setRootCollapsed(false);
    setExpandedIds(new Set());
    setCompactMode(false);
    setZoomLevel(1);
    if (viewMode !== 'outline' && !wasFocused) {
      window.requestAnimationFrame(() => {
        void fitView({ duration: 250, padding: 0.18, maxZoom: 1 });
      });
    }
  }

  function handleCollapseOneLevel() {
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
  }

  const handleMoveEnd = useCallback((_event: unknown, viewport: { zoom: number }) => {
    setZoomLevel(viewport.zoom);
  }, []);

  const handleNodeClick = useCallback(
    (_event: ReactMouseEvent, node: Node) => {
      selectProfile(node.id);
    },
    [selectProfile],
  );

  const handleToggleCompactMode = useCallback(() => {
    if (viewMode !== 'outline' && layout && layout.members.length > 0 && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const center = screenToFlowPosition({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
      let closestId = layout.members[0].member.id;
      let closestDist = Infinity;
      for (const item of layout.members) {
        const cx = item.position.x + layout.nodeWidth / 2;
        const cy = item.position.y + layout.nodeHeight / 2;
        const dist = (cx - center.x) ** 2 + (cy - center.y) ** 2;
        if (dist < closestDist) {
          closestDist = dist;
          closestId = item.member.id;
        }
      }
      pendingAnchorRef.current = { memberId: closestId, zoom: getZoom() };
    }
    setCompactMode((prev) => !prev);
  }, [viewMode, layout, screenToFlowPosition, getZoom]);

  const handleCloseDrawer = useCallback(() => {
    if (!isControlled) {
      setInternalSelectedId(null);
    }
    onSelectProfile?.(null);
  }, [isControlled, onSelectProfile]);

  const hasExpandableBranch = useMemo(() => {
    if (!layout) return false;
    return layout.members.some(
      (item) =>
        !item.member.isSpouse &&
        item.family.childCount > 0 &&
        !effectiveExpandedIds.has(item.family.id),
    );
  }, [layout, effectiveExpandedIds]);

  function handleExpandNextLevel() {
    if (rootCollapsed) {
      setRootCollapsed(false);
      return;
    }
    if (!layout || nodes.length >= NODE_BUDGET_LIMIT) return;
    const expandable = new Set<string>();
    let projectedCount = nodes.length;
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
  }

  async function handleRefresh() {
    clearTreeFallbackCache();
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['family-tree', viewerKey] }),
      ...(canManagePlacement
        ? [queryClient.invalidateQueries({ queryKey: ['tree-unplaced', viewerKey] })]
        : []),
    ]);
  }

  const totalProfiles = rootQuery.data?.totalProfiles ?? 0;
  const unconnectedCount = rootQuery.data?.unconnectedCount ?? 0;
  const viewerPlacement = rootQuery.data?.viewerPlacement ?? null;
  const branches = rootQuery.data?.branches ?? [];
  const unplacedItems = unplacedQuery.data ?? [];
  // Trưởng chi chỉ thấy hồ sơ chờ thuộc chi mình; phần còn lại do Trưởng họ xếp
  const outOfScopeUnplacedCount = unplacedQuery.isSuccess
    ? Math.max(0, unconnectedCount - unplacedItems.length)
    : 0;

  return (
    <div className="family-tree-page">
      <div className="family-tree-header">
        <div>
          <h1 className="page-title">Cây gia phả dòng họ</h1>
          <p className="page-subtitle">
            Kéo nền để di chuyển, cuộn hoặc chụm hai ngón để thu phóng, bấm Mở nhánh để tải thêm thế hệ.
          </p>
        </div>

        <div className="family-tree-counter" aria-live="polite">
          <strong>
            {nodes.length.toLocaleString('vi-VN')} / {totalProfiles.toLocaleString('vi-VN')}
          </strong>
          <span>hồ sơ đang hiển thị</span>
        </div>
      </div>

      <div className="family-tree-toolbar">
        <div className="family-tree-toolbar-group">
          <div className="family-tree-view-switch" role="group" aria-label="Chế độ xem cây gia phả">
            <button
              type="button"
              className={`family-tree-view-btn${viewMode === 'tree-tb' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'tree-tb'}
              onClick={() => setViewMode('tree-tb')}
            >
              Cây dọc
            </button>
            <button
              type="button"
              className={`family-tree-view-btn${viewMode === 'tree-lr' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'tree-lr'}
              onClick={() => setViewMode('tree-lr')}
            >
              Cây ngang
            </button>
            <button
              type="button"
              className={`family-tree-view-btn${viewMode === 'outline' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'outline'}
              onClick={() => setViewMode('outline')}
            >
              <ListTree size={14} aria-hidden="true" />
              <span>Mục lục</span>
            </button>
          </div>

          <div
            className="family-tree-search"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
                setSearchOpen(false);
              }
            }}
          >
            <Search size={15} className="family-tree-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="ui-input family-tree-search-input"
              placeholder="Tìm nhanh trên cây..."
              aria-label="Tìm nhanh thành viên trên cây"
              aria-expanded={searchOpen && searchSuggestions.length > 0}
              aria-controls="family-tree-search-suggestions"
              aria-activedescendant={
                searchOpen && activeSuggestionIndex >= 0 && searchSuggestions[activeSuggestionIndex]
                  ? `family-tree-search-opt-${activeSuggestionIndex}`
                  : undefined
              }
              value={treeSearch}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                  setActiveSuggestionIndex(-1);
                  return;
                }
                if (searchSuggestions.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setActiveSuggestionIndex((idx) => (idx + 1) % searchSuggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setActiveSuggestionIndex((idx) =>
                    idx <= 0 ? searchSuggestions.length - 1 : idx - 1,
                  );
                } else if (e.key === 'Enter' && searchOpen && activeSuggestionIndex >= 0) {
                  e.preventDefault();
                  const chosen = searchSuggestions[activeSuggestionIndex];
                  if (chosen) handlePickSearchSuggestion(chosen.id);
                }
              }}
              onChange={(e) => {
                setTreeSearch(e.target.value);
                setActiveSuggestionIndex(-1);
                setSearchOpen(true);
              }}
            />
            {searchOpen && searchSuggestions.length > 0 && (
              <ul
                id="family-tree-search-suggestions"
                role="listbox"
                aria-label="Gợi ý thành viên"
                className="family-tree-search-dropdown"
              >
                {searchSuggestions.map((member, index) => (
                  <li
                    key={member.id}
                    id={`family-tree-search-opt-${index}`}
                    role="option"
                    aria-selected={
                      activeSuggestionIndex === index || activeSelectedId === member.id
                    }
                  >
                    <button
                      type="button"
                      className={`family-tree-search-option${
                        activeSuggestionIndex === index ? ' is-active' : ''
                      }`}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActiveSuggestionIndex(index)}
                      onClick={() => handlePickSearchSuggestion(member.id)}
                    >
                      <strong>{member.displayName}</strong>
                      <span>
                        Đời {member.generation ?? '?'}
                        {member.branchName ? ` · ${member.branchName}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <select
            aria-label="Lọc theo chi phái"
            className="select-input family-tree-branch-select"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
          >
            <option value="">Tất cả chi phái</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          {Boolean(user?.profileId) && viewerPlacement !== 'WAITING' && Boolean(rootUnit) && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={locatingViewer}
              onClick={() => void handleFocusViewer()}
            >
              <LocateFixed size={15} aria-hidden="true" />
              Vị trí của tôi
            </Button>
          )}

          <Button
            size="sm"
            variant="secondary"
            onClick={() => void fitView({ duration: 250, padding: 0.18, maxZoom: 1 })}
            disabled={!layout || viewMode === 'outline'}
          >
            <Crosshair size={15} aria-hidden="true" />
            Toàn cảnh
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={handleExpandNextLevel}
            disabled={
              !layout || nodes.length >= NODE_BUDGET_LIMIT || (!rootCollapsed && !hasExpandableBranch)
            }
          >
            <GitBranchPlus size={15} aria-hidden="true" />
            Mở thêm đời
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={handleCollapseOneLevel}
            disabled={!layout || deepestExpandedIds.length === 0}
          >
            <ChevronsDownUp size={15} aria-hidden="true" />
            Thu gọn bớt
          </Button>

          <Button
            size="sm"
            variant={compactMode ? 'primary' : 'secondary'}
            aria-pressed={compactMode}
            disabled={viewMode === 'outline'}
            onClick={handleToggleCompactMode}
          >
            {compactMode ? (
              <Maximize2 size={15} aria-hidden="true" />
            ) : (
              <Minimize2 size={15} aria-hidden="true" />
            )}
            Thẻ gọn
          </Button>

          <Button size="sm" variant="secondary" onClick={handleResetToRoot} disabled={!layout}>
            <RotateCcw size={15} aria-hidden="true" />
            Về mặc định
          </Button>

          <Button
            size="sm"
            variant={showPortraits ? 'secondary' : 'ghost'}
            aria-pressed={showPortraits}
            disabled={viewMode === 'outline' || compactMode}
            onClick={() => setShowPortraits((prev) => !prev)}
          >
            <UserRound size={15} aria-hidden="true" />
            {showPortraits ? 'Ẩn ảnh' : 'Hiện ảnh'}
          </Button>

          <Button size="sm" variant="ghost" onClick={() => void handleRefresh()}>
            <RefreshCw size={15} aria-hidden="true" />
            Tải lại
          </Button>

          <button
            type="button"
            className="family-tree-legend-toggle"
            aria-expanded={legendOpen}
            onClick={() => setLegendOpen((open) => !open)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>{legendOpen ? 'Ẩn chú giải' : 'Chú giải'}</span>
          </button>
        </div>

        <div className={`family-tree-legend${legendOpen ? ' is-open' : ''}`}>
          <span className="family-tree-legend-item">
            <span className="family-tree-legend-swatch is-alive" />
            Còn sống
          </span>
          <span className="family-tree-legend-item">
            <span className="family-tree-legend-swatch is-spouse" />
            Vợ/Chồng
          </span>
          <span className="family-tree-legend-item">
            <span className="family-tree-legend-swatch is-deceased" />
            Đã mất
          </span>
          <span className="family-tree-legend-item">
            <span className="family-tree-legend-swatch is-removed" />
            Khuyết danh
          </span>
        </div>
      </div>

      {focusedFamilyId && focusBreadcrumbs.length > 1 && (
        <nav className="family-tree-breadcrumb" aria-label="Đường dẫn nhánh đang xem">
          <button
            type="button"
            className="family-tree-breadcrumb-btn"
            onClick={() => setFocusedFamilyId(null)}
          >
            Toàn cây
          </button>
          {focusBreadcrumbs.map((unit, index) => {
            const label = unit.members[0]?.displayName ?? 'Nhánh';
            const isLast = index === focusBreadcrumbs.length - 1;
            return (
              <span key={unit.id} className="family-tree-breadcrumb-segment">
                <span className="family-tree-breadcrumb-sep" aria-hidden="true">
                  ›
                </span>
                {isLast ? (
                  <strong className="family-tree-breadcrumb-current">{label}</strong>
                ) : (
                  <button
                    type="button"
                    className="family-tree-breadcrumb-btn"
                    onClick={() =>
                      setFocusedFamilyId(index === 0 ? null : unit.id)
                    }
                  >
                    {label}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {viewerPlacement === 'WAITING' && (
        <div className="alert alert-info" role="status">
          Bạn đã gia nhập, đang chờ xếp vị trí trên cây.
        </div>
      )}

      {unconnectedCount > 0 && !canManagePlacement && (
        <div className="family-tree-budget-banner" role="status">
          Có {unconnectedCount.toLocaleString('vi-VN')} hồ sơ chưa nối quan hệ về gốc cây nên chưa
          hiển thị trên sơ đồ này.
        </div>
      )}

      {canManagePlacement && !isClanHead(user) && outOfScopeUnplacedCount > 0 && (
        <div className="family-tree-budget-banner" role="status">
          Còn {outOfScopeUnplacedCount.toLocaleString('vi-VN')} hồ sơ chờ xếp vị trí ngoài chi bạn
          quản lý, do Trưởng họ xử lý.
        </div>
      )}

      {canManagePlacement && (unplacedItems.length > 0 || unplacedQuery.isError) && (
        <section className="card stack-sm" aria-labelledby="unplaced-profiles-title">
          <div className="subsection-head">
            <h2 id="unplaced-profiles-title" className="card-title">
              Chờ xếp vị trí
              {unplacedItems.length > 0 ? ` (${unplacedItems.length})` : ''}
            </h2>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              isLoading={unplacedQuery.isFetching}
              onClick={() => void unplacedQuery.refetch()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Làm mới
            </Button>
          </div>
          {unplacedQuery.isError ? (
            <div role="alert" className="alert alert-error">
              Không tải được danh sách chờ xếp vị trí: {(unplacedQuery.error as Error).message}
            </div>
          ) : (
            <ul className="list-rows">
              {unplacedItems.map((item) => (
                <li key={item.id} className="list-row">
                  <div className="list-row-main">
                    <strong>{item.fullName}</strong>
                    <span className="list-row-meta">
                      {item.generation != null ? `Đời ${item.generation}` : 'Chưa rõ đời'}
                      {' · '}
                      {item.branchName ?? 'Toàn họ'}
                      {' · '}
                      {item.hasAccount ? 'Đã có tài khoản' : 'Chưa có tài khoản'}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setPlaceTarget({
                        id: item.id,
                        fullName: item.fullName,
                        branchId: item.branchId,
                        generation: item.generation,
                      })
                    }
                  >
                    <Link2 size={14} aria-hidden="true" />
                    Nối vào cây
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {nodes.length > NODE_BUDGET_LIMIT && (
        <div className="family-tree-budget-banner" role="status">
          Đang mở {nodes.length.toLocaleString('vi-VN')} hồ sơ (vượt mốc khuyến nghị{' '}
          {NODE_BUDGET_LIMIT} nút). Bạn nên thu gọn bớt các nhánh chưa xem để thao tác mượt hơn.
        </div>
      )}

      <section
        ref={canvasRef}
        className={`family-tree-canvas${viewMode === 'outline' ? ' is-outline' : ''}`}
        aria-label={viewMode === 'outline' ? 'Mục lục cây gia phả' : 'Sơ đồ cây gia phả'}
      >
        {rootQuery.isLoading ? (
          <div className="family-tree-empty">
            <Spinner />
            <p role="status">Đang dựng sơ đồ cây gia phả…</p>
          </div>
        ) : rootQuery.isError ? (
          <div className="family-tree-empty">
            <p role="alert">
              {(rootQuery.error as Error)?.message || 'Không tải được dữ liệu cây gia phả.'}
            </p>
            <Button onClick={() => void rootQuery.refetch()}>Thử lại</Button>
          </div>
        ) : !layout || !effectiveRoot || nodes.length === 0 ? (
          <div className="family-tree-empty">
            <p>Chưa có hồ sơ phả hệ nào để hiển thị trên cây.</p>
          </div>
        ) : viewMode === 'outline' ? (
          <FamilyTreeOutline
            rootUnit={effectiveRoot}
            childrenById={childrenById}
            expandedIds={effectiveExpandedIds}
            statusById={statusById}
            selectedId={activeSelectedId}
            branchFilter={branchFilter}
            normalizedSearch={normalizedSearch}
            toggleBranch={toggleBranch}
            retryBranch={retryBranch}
            selectProfile={selectProfile}
            focusSubtree={focusSubtree}
          />
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={layout.edges}
            nodeTypes={nodeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            elementsSelectable={false}
            onlyRenderVisibleElements
            onNodeClick={handleNodeClick}
            onMoveEnd={handleMoveEnd}
            fitView
            fitViewOptions={TREE_FIT_VIEW_OPTIONS}
            minZoom={0.1}
            maxZoom={1.8}
          >
            <Background gap={22} color="var(--border)" />
            <Controls showInteractive={false} />
            <MiniMap
              className="family-tree-minimap"
              pannable
              zoomable
              nodeColor={getMiniMapNodeColor}
            />
          </ReactFlow>
        )}
      </section>

      <ProfileDetailDrawer
        profileId={activeSelectedId}
        onClose={handleCloseDrawer}
        onNavigateProfile={selectProfile}
      />

      <PlaceProfileDialog
        isOpen={placeTarget !== null}
        target={placeTarget}
        onClose={() => setPlaceTarget(null)}
        onPlaced={async () => {
          clearTreeFallbackCache();
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['family-tree', viewerKey] }),
            queryClient.invalidateQueries({ queryKey: ['tree-unplaced', viewerKey] }),
            queryClient.invalidateQueries({ queryKey: ['profiles'] }),
            queryClient.invalidateQueries({ queryKey: ['profile-detail'] }),
            queryClient.invalidateQueries({ queryKey: ['relationships'] }),
            queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
          ]);
        }}
      />
    </div>
  );
}

export function FamilyTreePage(props: FamilyTreePageProps) {
  const { user } = useMe();
  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;

  return (
    <ReactFlowProvider>
      <FamilyTreeCanvas key={viewerKey} {...props} />
    </ReactFlowProvider>
  );
}
