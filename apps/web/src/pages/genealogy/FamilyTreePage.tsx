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
  Crosshair,
  GitBranchPlus,
  Info,
  Link2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import {
  PlaceProfileDialog,
  type PlaceProfileTarget,
} from '../../components/genealogy/PlaceProfileDialog';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { Avatar, Button, Spinner } from '../../components/ui';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import {
  clearTreeFallbackCache,
  treeApi,
  type TreeBranchChildrenResponse,
  type TreeFamilyUnit,
  type TreeMember,
} from '../../lib/tree-api';
import { layoutFamilyTree, MEMBER_HEIGHT, MEMBER_WIDTH } from './family-tree-layout';
import './family-tree.css';

const NODE_BUDGET_LIMIT = 500;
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
  branchStatus?: BranchStatus;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
};

type FamilyMemberNodeType = Node<FamilyMemberNodeData, 'member'>;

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
    branchStatus,
    toggleBranch,
    retryBranch,
    selectProfile,
  } = data;

  const isPrimary = !member.isSpouse;
  const classNames = [
    'family-tree-node',
    member.isSpouse ? 'is-spouse' : '',
    member.status === 'DECEASED' ? 'is-deceased' : '',
    member.isAnonymous ? 'is-removed' : '',
    selected ? 'is-selected' : '',
    dimmed ? 'is-dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const lifespanText = formatMemberLifespan(member);
  const subLabel =
    !member.isAnonymous && member.branchName && member.birthYear ? member.branchName : null;

  return (
    <div
      className={classNames}
      aria-label={`${member.displayName}, đời ${member.generation ?? '?'}`}
    >
      {isPrimary ? (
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

      <div className="family-tree-node-body">
        {showPortrait && (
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

      <div className="family-tree-node-actions">
        {isPrimary && childCount > 0 && (
          <>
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
                  <span>Mở nhánh ({childCount})</span>
                </>
              )}
            </button>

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
          </>
        )}

        <button
          type="button"
          className="family-tree-detail-btn nodrag nopan"
          aria-label={`Xem chi tiết ${member.displayName}`}
          onClick={(e) => {
            e.stopPropagation();
            selectProfile(member.id);
          }}
        >
          <Info size={13} aria-hidden="true" />
          <span>Chi tiết</span>
        </button>
      </div>
    </div>
  );
});

const nodeTypes = { member: FamilyMemberNode } satisfies NodeTypes;

export interface FamilyTreePageProps {
  onSelectProfile?: (profileId: string | null) => void;
  selectedProfileId?: string | null;
}

function FamilyTreeCanvas({ onSelectProfile, selectedProfileId }: FamilyTreePageProps) {
  const queryClient = useQueryClient();
  const { fitView } = useReactFlow();
  const { user } = useMe();
  const viewerKey = `${user?.id ?? 'anon'}:${user?.clanId ?? 'none'}`;

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const [branchFilter, setBranchFilter] = useState<string>('');
  const [treeSearch, setTreeSearch] = useState<string>('');
  const [showPortraits, setShowPortraits] = useState(true);
  const [legendOpen, setLegendOpen] = useState(false);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [placeTarget, setPlaceTarget] = useState<PlaceProfileTarget | null>(null);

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

  const layout = useMemo(
    () => (rootUnit ? layoutFamilyTree(rootUnit, childrenById, effectiveExpandedIds) : null),
    [rootUnit, childrenById, effectiveExpandedIds],
  );

  const normalizedSearch = treeSearch.trim().toLowerCase();

  const nodes = useMemo<FamilyMemberNodeType[]>(
    () =>
      layout?.members.map(({ member, family, position, hasNextSpouse }) => {
        const matchesBranch = !branchFilter || member.branchId === branchFilter;
        const matchesSearch =
          !normalizedSearch || member.displayName.toLowerCase().includes(normalizedSearch);
        return {
          id: member.id,
          type: 'member',
          position,
          width: MEMBER_WIDTH,
          height: MEMBER_HEIGHT,
          data: {
            member,
            familyId: family.id,
            childCount: family.childCount,
            hasNextSpouse,
            hasMultipleSpouses: family.members.length > 2,
            expanded: effectiveExpandedIds.has(family.id),
            selected: activeSelectedId === member.id,
            dimmed: !matchesBranch || !matchesSearch,
            showPortrait: showPortraits,
            branchStatus: statusById[family.id],
            toggleBranch,
            retryBranch,
            selectProfile,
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
      statusById,
      toggleBranch,
      retryBranch,
      selectProfile,
    ],
  );

  // Tự động đưa camera tới các nút khớp bộ lọc chi phái hoặc tìm kiếm nhanh trên cây.
  useEffect(() => {
    if (!branchFilter && !normalizedSearch) return;
    const matched = nodes.filter((n) => !n.data.dimmed).map((n) => ({ id: n.id }));
    if (matched.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      void fitView({ nodes: matched, duration: 280, padding: 0.28, maxZoom: 1.05 });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [branchFilter, normalizedSearch, nodes, fitView]);

  function handleResetToRoot() {
    setRootCollapsed(false);
    setExpandedIds(new Set());
    window.requestAnimationFrame(() => {
      void fitView({ duration: 250, maxZoom: 1 });
    });
  }

  const handleCloseDrawer = useCallback(() => {
    if (!isControlled) {
      setInternalSelectedId(null);
    }
    onSelectProfile?.(null);
  }, [isControlled, onSelectProfile]);

  const handleNodeClick = useCallback(
    (_event: ReactMouseEvent, node: Node) => {
      selectProfile(node.id);
    },
    [selectProfile],
  );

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
          <div className="family-tree-search">
            <Search size={15} className="family-tree-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="ui-input family-tree-search-input"
              placeholder="Tìm nhanh trên cây..."
              aria-label="Tìm nhanh thành viên trên cây"
              value={treeSearch}
              onChange={(e) => setTreeSearch(e.target.value)}
            />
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

          <Button
            size="sm"
            variant="secondary"
            onClick={() => void fitView({ duration: 250, maxZoom: 1 })}
            disabled={!layout}
          >
            <Crosshair size={15} aria-hidden="true" />
            Căn giữa
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={handleExpandNextLevel}
            disabled={!layout || nodes.length >= NODE_BUDGET_LIMIT || (!rootCollapsed && !hasExpandableBranch)}
          >
            <GitBranchPlus size={15} aria-hidden="true" />
            Mở thêm đời
          </Button>

          <Button size="sm" variant="secondary" onClick={handleResetToRoot} disabled={!layout}>
            <RotateCcw size={15} aria-hidden="true" />
            Về mặc định
          </Button>

          <Button
            size="sm"
            variant={showPortraits ? 'secondary' : 'ghost'}
            aria-pressed={showPortraits}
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

      <section className="family-tree-canvas" aria-label="Sơ đồ cây gia phả">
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
        ) : !layout || nodes.length === 0 ? (
          <div className="family-tree-empty">
            <p>Chưa có hồ sơ phả hệ nào để hiển thị trên cây.</p>
          </div>
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={layout.edges}
            nodeTypes={nodeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            onlyRenderVisibleElements
            onNodeClick={handleNodeClick}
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
