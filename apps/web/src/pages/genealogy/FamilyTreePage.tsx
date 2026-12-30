import { ReactFlowProvider, type Node } from '@xyflow/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatFeedError } from '../../components/feed/feed-labels';
import {
  PlaceProfileDialog,
  type PlaceProfileTarget,
} from '../../components/genealogy/PlaceProfileDialog';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { buildAroundMe, buildTreeIndex } from '../../components/tree/around-me';
import { buildLineage } from '../../components/tree/lineage';
import { RING_DEPTH } from '../../components/tree/ring-layout';
import { SpousePanel } from '../../components/tree/SpousePanel';
import { TreeAroundMe } from '../../components/tree/TreeAroundMe';
import { TreeChart, useTreeChartCamera } from '../../components/tree/TreeChart';
import {
  TreeGuideDialog,
  useIsMobileTreeViewport,
  useTreeGuideAutoOpen,
} from '../../components/tree/TreeGuideDialog';
import {
  buildTreeMemberNodes,
  findTreeSearchSuggestions,
  hasExpandableLayoutBranch,
} from '../../components/tree/TreeMemberNode';
import { scrollToOutlineMember, TreeOutline } from '../../components/tree/TreeOutline';
import { TreeRing } from '../../components/tree/TreeRing';
import { TreeRingPanel } from '../../components/tree/TreeRingPanel';
import { TreeToolbar, type TreePageViewMode } from '../../components/tree/TreeToolbar';
import { UnplacedDialog } from '../../components/tree/UnplacedDialog';
import {
  collectTreeMembers,
  findFamilyPathByMemberId,
  matchMembersByName,
  normalizeSearchText,
} from '../../components/tree/tree-model';
import {
  NODE_BUDGET_LIMIT,
  TREE_DEEP_DEPTH,
  useFamilyTree,
} from '../../components/tree/use-family-tree';
import { useMinWidth } from '../../components/tree/use-min-width';
import '../../components/tree/tree.css';
import { Button, Spinner, useToast } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import type { TreeFamilyUnit } from '../../lib/tree-api';
import { layoutFamilyTree, type TreeLayoutDirection } from './family-tree-layout';

const SEMANTIC_ZOOM_THRESHOLD = 0.55;

const CANVAS_CLASS: Record<TreePageViewMode, string> = {
  ring: ' is-ring',
  around: ' is-around',
  chart: '',
  list: ' is-outline',
};
const CANVAS_LABEL: Record<TreePageViewMode, string> = {
  ring: 'Vòng đời',
  around: 'Quanh tôi',
  chart: 'Sơ đồ cây gia phả',
  list: 'Danh sách cây gia phả',
};

export interface FamilyTreePageProps {
  onSelectProfile?: (profileId: string | null) => void;
  selectedProfileId?: string | null;
}

function FamilyTreeCanvas({ onSelectProfile, selectedProfileId }: FamilyTreePageProps) {
  const t = useT();
  const toast = useToast();
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobileTreeViewport();
  const canvasRef = useRef<HTMLElement | null>(null);

  // Dạng vòng theo bề rộng màn hình: máy tính là "Vòng đời", điện thoại là "Quanh tôi".
  const requestedView = searchParams.get('view');
  const wantsCircle = requestedView !== 'list' && requestedView !== 'chart';
  const isWide = useMinWidth(1280);
  const [direction, setDirection] = useState<TreeLayoutDirection>('TB');
  const [branchFilter, setBranchFilter] = useState('');
  const [treeSearch, setTreeSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showPortraits, setShowPortraits] = useState(true);
  const [compactMode, setCompactMode] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [placeTarget, setPlaceTarget] = useState<PlaceProfileTarget | null>(null);
  const [unplacedOpen, setUnplacedOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [markedFamilyId, setMarkedFamilyId] = useState<string | null>(null);
  const [spouseFamilyId, setSpouseFamilyId] = useState<string | null>(null);
  const [ringFocus, setRingFocus] = useState<{ familyId: string; nonce: number } | null>(null);
  const [aroundCenterId, setAroundCenterId] = useState<string | null>(null);

  const isControlled = selectedProfileId !== undefined;
  const activeSelectedId = isControlled ? selectedProfileId : internalSelectedId;

  const selectProfile = useCallback(
    (profileId: string) => {
      if (!isControlled) setInternalSelectedId(profileId);
      onSelectProfile?.(profileId);
    },
    [isControlled, onSelectProfile],
  );

  const handleCloseDrawer = useCallback(() => {
    if (!isControlled) setInternalSelectedId(null);
    onSelectProfile?.(null);
  }, [isControlled, onSelectProfile]);

  const handleLocateMissing = useCallback(() => {
    toast.show(
      'info',
      t('Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.'),
    );
  }, [t, toast]);

  const viewerProfileId = user?.profileId ?? null;
  const tree = useFamilyTree({
    user,
    ringActive: wantsCircle && !isMobile,
    aroundActive: wantsCircle && isMobile && viewerProfileId !== null,
    selectProfile,
    onLocateMissing: handleLocateMissing,
  });
  const hasAround = viewerProfileId !== null && tree.viewerPlacement !== 'WAITING';
  const viewMode: TreePageViewMode =
    requestedView === 'list'
      ? 'list'
      : requestedView === 'chart'
        ? 'chart'
        : !isMobile
          ? 'ring'
          : hasAround
            ? 'around'
            : 'chart';

  const handleChangeViewMode = useCallback(
    (nextMode: TreePageViewMode) => {
      const next = new URLSearchParams(searchParams);
      next.set('view', nextMode);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const isSemanticCompact = viewMode === 'chart' && zoomLevel < SEMANTIC_ZOOM_THRESHOLD;
  const normalizedSearch = normalizeSearchText(treeSearch);

  const layout = useMemo(
    () =>
      tree.effectiveRoot
        ? layoutFamilyTree(tree.effectiveRoot, tree.childrenById, tree.effectiveExpandedIds, {
            direction,
            compact: compactMode,
          })
        : null,
    [tree.effectiveRoot, tree.childrenById, tree.effectiveExpandedIds, direction, compactMode],
  );

  const circleMembers = useMemo(() => {
    if (viewMode === 'ring') {
      return collectTreeMembers(tree.effectiveRoot, tree.knownChildren, RING_DEPTH);
    }
    if (viewMode === 'around') {
      return collectTreeMembers(tree.rootUnit, tree.knownChildren, TREE_DEEP_DEPTH);
    }
    return null;
  }, [viewMode, tree.effectiveRoot, tree.rootUnit, tree.knownChildren]);

  const searchSuggestions = useMemo(
    () =>
      circleMembers
        ? matchMembersByName(circleMembers, normalizedSearch)
        : findTreeSearchSuggestions(layout, normalizedSearch, 8),
    [circleMembers, layout, normalizedSearch],
  );
  // Không ai khớp thì coi như chưa tìm, để cây không mờ hết.
  const activeSearch = searchSuggestions.length > 0 ? normalizedSearch : '';

  const nodes = useMemo(
    () =>
      buildTreeMemberNodes({
        layout,
        branchFilter,
        normalizedSearch: activeSearch,
        effectiveExpandedIds: tree.effectiveExpandedIds,
        effectiveRootId: tree.effectiveRoot?.id ?? null,
        branches: tree.branches,
        branchHeadProfileIds: tree.branchHeadProfileIds,
        viewerProfileId: user?.profileId ?? null,
        selectedId: activeSelectedId,
        showPortraits,
        direction,
        compactMode,
        semanticCompact: isSemanticCompact,
        statusById: tree.statusById,
        toggleBranch: tree.toggleBranch,
        retryBranch: tree.retryBranch,
        selectProfile,
        focusSubtree: tree.focusSubtree,
      }),
    [
      layout,
      branchFilter,
      activeSearch,
      tree.effectiveExpandedIds,
      tree.effectiveRoot?.id,
      tree.branches,
      tree.branchHeadProfileIds,
      tree.statusById,
      tree.toggleBranch,
      tree.retryBranch,
      tree.focusSubtree,
      user?.profileId,
      activeSelectedId,
      showPortraits,
      direction,
      compactMode,
      isSemanticCompact,
      selectProfile,
    ],
  );

  const lineage = useMemo(
    () =>
      viewMode === 'ring' && viewerProfileId && tree.rootUnit
        ? buildLineage(tree.rootUnit, viewerProfileId, tree.knownChildren)
        : [],
    [viewMode, viewerProfileId, tree.rootUnit, tree.knownChildren],
  );

  const around = useMemo(() => {
    const root = tree.deepQuery.data?.root;
    if (viewMode !== 'around' || !viewerProfileId || !root) return null;
    const index = buildTreeIndex(root, tree.deepQuery.data!.childrenByFamilyId);
    return (
      (aroundCenterId ? buildAroundMe(index, aroundCenterId, viewerProfileId) : null) ??
      buildAroundMe(index, viewerProfileId, viewerProfileId)
    );
  }, [viewMode, viewerProfileId, tree.deepQuery.data, aroundCenterId]);

  const spouseFamily = useMemo(() => {
    if (viewMode !== 'ring' || !spouseFamilyId || !tree.effectiveRoot) return null;
    const unit = findFamilyPathByMemberId(tree.effectiveRoot, spouseFamilyId, tree.knownChildren);
    return unit?.[unit.length - 1] ?? null;
  }, [viewMode, spouseFamilyId, tree.effectiveRoot, tree.knownChildren]);

  const viewerNodeId = useMemo(
    () => (user?.profileId && nodes.some((n) => n.id === user.profileId) ? user.profileId : null),
    [nodes, user?.profileId],
  );

  const camera = useTreeChartCamera({
    viewMode,
    layout,
    nodes,
    effectiveRoot: tree.effectiveRoot,
    viewerNodeId,
    viewerKey: tree.viewerKey,
    focusedFamilyId: tree.focusedFamilyId,
    direction,
    branchFilter,
    normalizedSearch: activeSearch,
    pendingFocusMemberId: tree.pendingFocusMemberId,
    setPendingFocusMemberId: tree.setPendingFocusMemberId,
    canvasRef,
    scrollToOutlineMember,
  });

  const openGuide = useCallback(() => setGuideOpen(true), []);
  useTreeGuideAutoOpen(user?.id, Boolean(tree.rootUnit), openGuide);

  // Đổi gốc hoặc đổi dạng xem thì bỏ ô đang đánh dấu.
  useEffect(() => {
    setMarkedFamilyId(null);
    setSpouseFamilyId(null);
  }, [viewMode, tree.focusedFamilyId]);

  const handlePickRingFamily = useCallback(
    (familyId: string, memberId: string) => {
      setMarkedFamilyId(familyId);
      setSpouseFamilyId((current) => (current === familyId ? current : null));
      selectProfile(memberId);
    },
    [selectProfile],
  );

  const spouseTriggerRef = useRef<Element | null>(null);
  const handleOpenSpouses = useCallback((familyId: string) => {
    spouseTriggerRef.current = document.activeElement;
    setMarkedFamilyId(familyId);
    setSpouseFamilyId(familyId);
  }, []);
  const handleCloseSpouses = useCallback(() => {
    setSpouseFamilyId(null);
    setMarkedFamilyId(null);
    const trigger = spouseTriggerRef.current;
    if (trigger?.isConnected) (trigger as SVGElement | HTMLElement).focus();
  }, []);

  const locateInRing = useCallback(() => {
    if (!viewerProfileId || !tree.rootUnit) return;
    const path = findFamilyPathByMemberId(tree.rootUnit, viewerProfileId, tree.knownChildren);
    if (!path) {
      handleLocateMissing();
      selectProfile(viewerProfileId);
      return;
    }
    const target = path[path.length - 1];
    const rootAt = path.findIndex((unit) => unit.id === tree.effectiveRoot?.id);
    const isShown = rootAt >= 0 && path.length - rootAt <= RING_DEPTH;
    if (!isShown) {
      if (path.length <= RING_DEPTH) tree.setFocusedFamilyId(null);
      else tree.focusSubtree(path[path.length - 3].id);
    }
    setRingFocus((current) => ({ familyId: target.id, nonce: (current?.nonce ?? 0) + 1 }));
  }, [viewerProfileId, tree, handleLocateMissing, selectProfile]);

  const handleLocateViewer = useCallback(() => {
    if (viewMode === 'ring') {
      locateInRing();
      return;
    }
    if (viewMode === 'around') {
      setAroundCenterId(null);
      return;
    }
    void tree.locateViewer({
      viewerNodeId,
      onVisibleMember: (memberId) => {
        if (viewMode === 'list') scrollToOutlineMember(memberId);
        else camera.focusNode(memberId, 0.8);
      },
      onWillFocusMember: camera.markAutoFocused,
    });
  }, [tree, viewerNodeId, viewMode, camera, locateInRing]);

  const handlePickSearchSuggestion = useCallback(
    (memberId: string) => {
      setSearchOpen(false);
      if (viewMode === 'around') {
        setTreeSearch('');
        setAroundCenterId(memberId);
        return;
      }
      if (viewMode === 'ring') {
        const path = tree.effectiveRoot
          ? findFamilyPathByMemberId(tree.effectiveRoot, memberId, tree.knownChildren)
          : null;
        setMarkedFamilyId(path?.[path.length - 1].id ?? null);
        selectProfile(memberId);
        return;
      }
      selectProfile(memberId);
      if (viewMode === 'list') scrollToOutlineMember(memberId);
      else camera.focusNode(memberId, 0.78);
    },
    [viewMode, selectProfile, camera, tree.effectiveRoot, tree.knownChildren],
  );

  const handleOpenListAt = useCallback(
    (memberId: string) => {
      tree.revealMember(memberId);
      handleChangeViewMode('list');
    },
    [tree, handleChangeViewMode],
  );

  const handleToggleCompactMode = useCallback(() => {
    camera.captureCompactAnchor();
    setCompactMode((prev) => !prev);
  }, [camera]);

  const handleResetToRoot = useCallback(() => {
    const wasFocused = tree.resetExpansion();
    setCompactMode(false);
    setZoomLevel(1);
    if (viewMode === 'chart' && !wasFocused) camera.fitAll();
  }, [tree, viewMode, camera]);

  const handleMoveEnd = useCallback(
    (_e: unknown, vp: { zoom: number }) => setZoomLevel(vp.zoom),
    [],
  );
  const handleNodeClick = useCallback(
    (_e: ReactMouseEvent, node: Node) => selectProfile(node.id),
    [selectProfile],
  );

  const canExpandNext = Boolean(
    layout &&
    nodes.length < NODE_BUDGET_LIMIT &&
    (tree.rootCollapsed || hasExpandableLayoutBranch(layout, tree.effectiveExpandedIds)),
  );
  const canLocateViewer = Boolean(
    user?.profileId && tree.viewerPlacement !== 'WAITING' && tree.rootUnit,
  );

  const renderSpousePanel = (family: TreeFamilyUnit) => (
    <SpousePanel
      family={family}
      children={tree.knownChildren[family.id] ?? []}
      asDialog={!isWide}
      escapeDisabled={activeSelectedId !== null}
      onClose={handleCloseSpouses}
      onSelectProfile={selectProfile}
    />
  );

  const shownCount = circleMembers
    ? viewMode === 'around' && around
      ? 1 + around.inner.length + around.outer.length
      : circleMembers.length
    : nodes.length;

  return (
    <div className="tr-page">
      <TreeToolbar
        viewMode={viewMode}
        hasAround={hasAround}
        onChangeViewMode={handleChangeViewMode}
        branches={tree.branches}
        branchFilter={branchFilter}
        onChangeBranchFilter={setBranchFilter}
        searchQuery={treeSearch}
        onChangeSearchQuery={setTreeSearch}
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        searchSuggestions={searchSuggestions}
        selectedProfileId={activeSelectedId}
        onPickSuggestion={handlePickSearchSuggestion}
        direction={direction}
        onChangeDirection={setDirection}
        compactMode={compactMode}
        onToggleCompact={handleToggleCompactMode}
        showPortraits={showPortraits}
        onTogglePortraits={() => setShowPortraits((prev) => !prev)}
        canExpandNext={canExpandNext}
        onExpandNextLevel={() => tree.expandNextLevel(layout, nodes.length)}
        canCollapseOne={Boolean(layout && tree.deepestExpandedIds.length > 0)}
        onCollapseOneLevel={tree.collapseOneLevel}
        hasLayout={Boolean(layout)}
        onReset={handleResetToRoot}
        onRefresh={() => void tree.refresh()}
        canLocateViewer={canLocateViewer}
        locatingViewer={tree.locatingViewer}
        onLocateViewer={handleLocateViewer}
        onOpenGuide={openGuide}
        isMobile={isMobile}
        shownCount={shownCount}
        totalProfiles={tree.totalProfiles}
        focusedFamilyId={tree.focusedFamilyId}
        focusBreadcrumbs={tree.focusBreadcrumbs}
        onSelectBreadcrumb={tree.setFocusedFamilyId}
        viewerPlacement={tree.viewerPlacement}
        canManagePlacement={tree.canManagePlacement}
        isHead={tree.isHead}
        unplacedCount={tree.unplacedItems.length}
        unplacedError={tree.unplacedQuery.isError}
        outOfScopeUnplacedCount={tree.outOfScopeUnplacedCount}
        unconnectedCount={tree.unconnectedCount}
        onOpenUnplaced={() => setUnplacedOpen(true)}
      />

      <div className={viewMode === 'ring' ? 'tr-ring-layout' : undefined}>
        <section
          ref={canvasRef}
          className={`tr-canvas${CANVAS_CLASS[viewMode]}`}
          aria-label={t(CANVAS_LABEL[viewMode])}
        >
          {tree.rootQuery.isLoading ? (
            <div className="tr-empty">
              <Spinner />
              <p role="status">{t('Đang dựng sơ đồ cây gia phả…')}</p>
            </div>
          ) : tree.rootQuery.isError ? (
            <div className="tr-empty">
              <p role="alert">{translateServerMessage(t, formatFeedError(tree.rootQuery.error))}</p>
              <Button type="button" onClick={() => void tree.rootQuery.refetch()}>
                {t('Thử lại')}
              </Button>
            </div>
          ) : !layout || !tree.effectiveRoot || nodes.length === 0 ? (
            <div className="tr-empty">
              <p>{t('Chưa có hồ sơ phả hệ nào để hiển thị trên cây.')}</p>
            </div>
          ) : viewMode === 'ring' ? (
            tree.ringQuery.isLoading ? (
              <div className="tr-empty">
                <Spinner />
                <p role="status">{t('Đang dựng sơ đồ cây gia phả…')}</p>
              </div>
            ) : tree.ringQuery.isError && !tree.ringQuery.data ? (
              <div className="tr-empty">
                <p role="alert">
                  {translateServerMessage(t, formatFeedError(tree.ringQuery.error))}
                </p>
                <Button type="button" onClick={() => void tree.ringQuery.refetch()}>
                  {t('Thử lại')}
                </Button>
              </div>
            ) : (
              <TreeRing
                root={tree.effectiveRoot}
                childrenById={tree.knownChildren}
                branches={tree.branches}
                viewerProfileId={viewerProfileId}
                isClanRoot={tree.effectiveRoot.id === tree.rootUnit?.id}
                isLoading={tree.ringQuery.isPlaceholderData}
                branchFilter={branchFilter}
                normalizedSearch={activeSearch}
                markedFamilyId={markedFamilyId}
                focusRequest={ringFocus}
                onPickFamily={handlePickRingFamily}
                onOpenSpouses={handleOpenSpouses}
                onRecenter={tree.focusSubtree}
              />
            )
          ) : viewMode === 'around' ? (
            tree.deepQuery.isError && !tree.deepQuery.data ? (
              <div className="tr-empty">
                <p role="alert">
                  {translateServerMessage(t, formatFeedError(tree.deepQuery.error))}
                </p>
                <Button type="button" onClick={() => void tree.deepQuery.refetch()}>
                  {t('Thử lại')}
                </Button>
              </div>
            ) : !tree.deepQuery.data ? (
              <div className="tr-empty">
                <Spinner />
                <p role="status">{t('Đang dựng sơ đồ cây gia phả…')}</p>
              </div>
            ) : around && viewerProfileId ? (
              <TreeAroundMe
                around={around}
                viewerId={viewerProfileId}
                branches={tree.branches}
                normalizedSearch={activeSearch}
                onChangeCenter={setAroundCenterId}
                onSelectProfile={selectProfile}
                onOpenList={handleOpenListAt}
              />
            ) : (
              <div className="tr-empty">
                <p>{t('Chưa tìm thấy vị trí của bạn trên cây.')}</p>
                <Button type="button" onClick={() => handleChangeViewMode('chart')}>
                  {t('Xem toàn họ')}
                </Button>
              </div>
            )
          ) : viewMode === 'list' ? (
            <TreeOutline
              rootUnit={tree.effectiveRoot}
              childrenById={tree.childrenById}
              expandedIds={tree.effectiveExpandedIds}
              statusById={tree.statusById}
              selectedId={activeSelectedId}
              viewerProfileId={user?.profileId ?? null}
              branches={tree.branches}
              branchHeadProfileIds={tree.branchHeadProfileIds}
              branchFilter={branchFilter}
              normalizedSearch={activeSearch}
              toggleBranch={tree.toggleBranch}
              retryBranch={tree.retryBranch}
              selectProfile={selectProfile}
              focusSubtree={tree.focusSubtree}
            />
          ) : (
            <TreeChart
              nodes={nodes}
              edges={layout.edges}
              layout={layout}
              direction={direction}
              branches={tree.branches}
              viewerProfileId={user?.profileId ?? null}
              onNodeClick={handleNodeClick}
              onMoveEnd={handleMoveEnd}
              onOpenGuide={openGuide}
              onFitAll={camera.fitAll}
              onLocateViewer={isMobile && canLocateViewer ? handleLocateViewer : undefined}
              locatingViewer={tree.locatingViewer}
            />
          )}
        </section>

        {viewMode === 'ring' && tree.rootUnit && (
          <TreeRingPanel
            lineage={lineage}
            branches={tree.branches}
            branchMemberCounts={tree.branchMemberCounts}
            branchHeadProfileIds={tree.branchHeadProfileIds}
            spousePanel={isWide && spouseFamily ? renderSpousePanel(spouseFamily) : null}
            onSelectProfile={selectProfile}
            onOpenGuide={openGuide}
          />
        )}
      </div>
      {!isWide && spouseFamily && renderSpousePanel(spouseFamily)}

      <ProfileDetailDrawer
        profileId={activeSelectedId}
        onClose={handleCloseDrawer}
        onNavigateProfile={selectProfile}
      />
      <UnplacedDialog
        isOpen={unplacedOpen}
        onClose={() => setUnplacedOpen(false)}
        items={tree.unplacedItems}
        isFetching={tree.unplacedQuery.isFetching}
        isError={tree.unplacedQuery.isError}
        error={tree.unplacedQuery.error}
        outOfScopeCount={tree.outOfScopeUnplacedCount}
        isHead={tree.isHead}
        onRefresh={() => void tree.unplacedQuery.refetch()}
        onPlace={(target) => {
          setUnplacedOpen(false);
          setPlaceTarget(target);
        }}
      />
      <PlaceProfileDialog
        isOpen={placeTarget !== null}
        target={placeTarget}
        onClose={() => setPlaceTarget(null)}
        onPlaced={tree.invalidateAfterPlaced}
      />
      <TreeGuideDialog
        isOpen={guideOpen}
        onClose={() => setGuideOpen(false)}
        branches={tree.branches}
        isMobile={isMobile}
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
