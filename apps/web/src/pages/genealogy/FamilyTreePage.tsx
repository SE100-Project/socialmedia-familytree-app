import { ReactFlowProvider, type Node } from '@xyflow/react';
import { useCallback, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatFeedError } from '../../components/feed/feed-labels';
import { PlaceProfileDialog, type PlaceProfileTarget } from '../../components/genealogy/PlaceProfileDialog';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import { TreeChart, useTreeChartCamera } from '../../components/tree/TreeChart';
import { TreeGuideDialog, useIsMobileTreeViewport, useTreeGuideAutoOpen } from '../../components/tree/TreeGuideDialog';
import { buildTreeMemberNodes, findTreeSearchSuggestions, hasExpandableLayoutBranch } from '../../components/tree/TreeMemberNode';
import { scrollToOutlineMember, TreeOutline } from '../../components/tree/TreeOutline';
import { TreeToolbar, type TreePageViewMode } from '../../components/tree/TreeToolbar';
import { UnplacedDialog } from '../../components/tree/UnplacedDialog';
import { normalizeSearchText } from '../../components/tree/tree-model';
import { NODE_BUDGET_LIMIT, useFamilyTree } from '../../components/tree/use-family-tree';
import '../../components/tree/tree.css';
import { Button, Spinner, useToast } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { useMe } from '../../lib/me';
import { layoutFamilyTree, type TreeLayoutDirection } from './family-tree-layout';

const SEMANTIC_ZOOM_THRESHOLD = 0.55;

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

  const viewMode: TreePageViewMode = searchParams.get('view') === 'list' ? 'list' : 'chart';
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

  const tree = useFamilyTree({ user, selectProfile, onLocateMissing: handleLocateMissing });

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
        ? layoutFamilyTree(tree.effectiveRoot, tree.childrenById, tree.effectiveExpandedIds, { direction, compact: compactMode })
        : null,
    [tree.effectiveRoot, tree.childrenById, tree.effectiveExpandedIds, direction, compactMode],
  );

  const searchSuggestions = useMemo(
    () => findTreeSearchSuggestions(layout, normalizedSearch, 8),
    [layout, normalizedSearch],
  );
  // Không ai khớp thì coi như chưa tìm, để cây không mờ hết.
  const activeSearch = searchSuggestions.length > 0 ? normalizedSearch : '';

  const nodes = useMemo(
    () =>
      buildTreeMemberNodes({
        layout, branchFilter, normalizedSearch: activeSearch, effectiveExpandedIds: tree.effectiveExpandedIds,
        effectiveRootId: tree.effectiveRoot?.id ?? null, branches: tree.branches,
        branchHeadProfileIds: tree.branchHeadProfileIds, viewerProfileId: user?.profileId ?? null,
        selectedId: activeSelectedId, showPortraits, direction, compactMode,
        semanticCompact: isSemanticCompact, statusById: tree.statusById,
        toggleBranch: tree.toggleBranch, retryBranch: tree.retryBranch,
        selectProfile, focusSubtree: tree.focusSubtree,
      }),
    [
      layout, branchFilter, activeSearch, tree.effectiveExpandedIds, tree.effectiveRoot?.id,
      tree.branches, tree.branchHeadProfileIds, tree.statusById, tree.toggleBranch, tree.retryBranch,
      tree.focusSubtree, user?.profileId, activeSelectedId, showPortraits, direction, compactMode,
      isSemanticCompact, selectProfile,
    ],
  );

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

  const handleLocateViewer = useCallback(() => {
    void tree.locateViewer({
      viewerNodeId,
      onVisibleMember: (memberId) => {
        if (viewMode === 'list') scrollToOutlineMember(memberId);
        else camera.focusNode(memberId, 0.8);
      },
      onWillFocusMember: camera.markAutoFocused,
    });
  }, [tree, viewerNodeId, viewMode, camera]);

  const handlePickSearchSuggestion = useCallback(
    (memberId: string) => {
      setSearchOpen(false);
      selectProfile(memberId);
      if (viewMode === 'list') scrollToOutlineMember(memberId);
      else camera.focusNode(memberId, 0.78);
    },
    [viewMode, selectProfile, camera],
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

  const handleMoveEnd = useCallback((_e: unknown, vp: { zoom: number }) => setZoomLevel(vp.zoom), []);
  const handleNodeClick = useCallback((_e: ReactMouseEvent, node: Node) => selectProfile(node.id), [selectProfile]);

  const canExpandNext = Boolean(
    layout &&
      nodes.length < NODE_BUDGET_LIMIT &&
      (tree.rootCollapsed || hasExpandableLayoutBranch(layout, tree.effectiveExpandedIds)),
  );
  const canLocateViewer = Boolean(
    user?.profileId && tree.viewerPlacement !== 'WAITING' && tree.rootUnit,
  );

  return (
    <div className="tr-page">
      <TreeToolbar
        viewMode={viewMode}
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
        shownCount={nodes.length}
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

      <section
        ref={canvasRef}
        className={`tr-canvas${viewMode === 'list' ? ' is-outline' : ''}`}
        aria-label={viewMode === 'list' ? t('Danh sách cây gia phả') : t('Sơ đồ cây gia phả')}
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
