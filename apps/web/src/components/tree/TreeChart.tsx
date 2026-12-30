import {
  MiniMap,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type FitViewOptions,
  type Node,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { LocateFixed, Maximize, Minus, Plus } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary, TreeFamilyUnit } from '../../lib/tree-api';
import type {
  FamilyTreeLayoutResult,
  TreeLayoutDirection,
} from '../../pages/genealogy/family-tree-layout';
import { branchToneOf } from './tree-model';
import { treeEdgeTypes } from './TreeEdges';
import { TreeLegend } from './TreeLegend';
import {
  treeNodeTypes,
  type TreeMemberNodeData,
  type TreeMemberNodeType,
} from './TreeMemberNode';
import type { TreePageViewMode } from './TreeToolbar';
import { Spinner } from '../ui';

export const TREE_FIT_VIEW_OPTIONS = { padding: 0.18, maxZoom: 1 } as const;
const SMART_FOCUS_THRESHOLD = 16;
const PHONE_CANVAS_WIDTH = 640;

/** Chừa chỗ cho nhãn đời, cột nút thu phóng, thanh chú giải và nút gập dưới thẻ. */
export function treeFitPadding(
  canvas: HTMLElement | null,
  direction: TreeLayoutDirection,
): NonNullable<FitViewOptions['padding']> {
  const width = canvas?.clientWidth || 1280;
  const legendHeight =
    canvas?.querySelector<HTMLElement>('.tr-legend, .tr-legend-fab')?.offsetHeight || 44;
  const horizontal = direction === 'LR';
  if (width < PHONE_CANVAS_WIDTH) {
    return {
      top: horizontal ? '64px' : '24px',
      left: horizontal ? '12px' : '70px',
      right: horizontal ? '76px' : '12px',
      bottom: horizontal ? '76px' : '92px',
    };
  }
  return {
    top: horizontal ? '64px' : '32px',
    left: horizontal ? '32px' : '88px',
    right: '84px',
    bottom: `${legendHeight + (horizontal ? 32 : 64)}px`,
  };
}

export function useTreeChartCamera(params: {
  viewMode: TreePageViewMode;
  layout: FamilyTreeLayoutResult | null;
  nodes: TreeMemberNodeType[];
  effectiveRoot: TreeFamilyUnit | null;
  viewerNodeId: string | null;
  viewerKey: string;
  focusedFamilyId: string | null;
  direction: TreeLayoutDirection;
  branchFilter: string;
  normalizedSearch: string;
  pendingFocusMemberId: string | null;
  setPendingFocusMemberId: Dispatch<SetStateAction<string | null>>;
  canvasRef: RefObject<HTMLElement | null>;
  scrollToOutlineMember: (memberId: string) => void;
}) {
  const { fitView, screenToFlowPosition, setCenter, getZoom } = useReactFlow();
  const pendingAnchorRef = useRef<{ memberId: string; zoom: number } | null>(null);
  const matchedKeyRef = useRef('');
  const hasAutoFocusedRef = useRef(false);
  const directionRef = useRef(params.direction);
  directionRef.current = params.direction;

  const {
    viewMode,
    layout,
    nodes,
    effectiveRoot,
    viewerNodeId,
    viewerKey,
    focusedFamilyId,
    direction,
    branchFilter,
    normalizedSearch,
    pendingFocusMemberId,
    setPendingFocusMemberId,
    canvasRef,
    scrollToOutlineMember,
  } = params;

  useEffect(() => {
    hasAutoFocusedRef.current = false;
  }, [viewerKey, focusedFamilyId, viewMode, direction]);

  useEffect(() => {
    if (
      viewMode !== 'chart' ||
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
        void fitView({
          duration: 250,
          padding: treeFitPadding(canvasRef.current, direction),
          maxZoom: 1,
        });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    viewMode,
    layout,
    nodes,
    effectiveRoot,
    viewerNodeId,
    pendingFocusMemberId,
    fitView,
    canvasRef,
    direction,
  ]);

  const matchedKey = useMemo(() => {
    if (!branchFilter && !normalizedSearch) return '';
    return nodes
      .filter((n) => !n.data.dimmed)
      .map((n) => n.id)
      .join('|');
  }, [branchFilter, normalizedSearch, nodes]);
  matchedKeyRef.current = matchedKey;

  useEffect(() => {
    if (viewMode !== 'chart' || !matchedKeyRef.current) return;
    const matched = matchedKeyRef.current.split('|').map((id) => ({ id }));
    const raf = window.requestAnimationFrame(() => {
      void fitView({
        nodes: matched,
        duration: 280,
        padding: treeFitPadding(canvasRef.current, directionRef.current),
        maxZoom: 1.05,
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [viewMode, branchFilter, normalizedSearch, fitView, canvasRef]);

  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor || viewMode !== 'chart' || !layout) return;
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

  useEffect(() => {
    if (!pendingFocusMemberId) return;
    if (viewMode === 'list') {
      scrollToOutlineMember(pendingFocusMemberId);
      setPendingFocusMemberId(null);
      return;
    }
    if (viewMode !== 'chart' || !nodes.some((n) => n.id === pendingFocusMemberId)) return;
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
  }, [
    pendingFocusMemberId,
    setPendingFocusMemberId,
    viewMode,
    nodes,
    fitView,
    scrollToOutlineMember,
  ]);

  const focusNode = useCallback(
    (memberId: string, minZoom = 0.8) => {
      void fitView({
        nodes: [{ id: memberId }],
        duration: 300,
        padding: 0.35,
        maxZoom: 1.05,
        minZoom,
      });
    },
    [fitView],
  );

  const fitAll = useCallback(() => {
    window.requestAnimationFrame(() => {
      void fitView({
        duration: 250,
        padding: treeFitPadding(canvasRef.current, direction),
        maxZoom: 1,
      });
    });
  }, [fitView, canvasRef, direction]);

  const captureCompactAnchor = useCallback(() => {
    if (viewMode !== 'chart' || !layout || layout.members.length === 0 || !canvasRef.current) {
      return;
    }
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
  }, [viewMode, layout, canvasRef, screenToFlowPosition, getZoom]);

  const markAutoFocused = useCallback(() => {
    hasAutoFocusedRef.current = true;
  }, []);

  return { focusNode, fitAll, captureCompactAnchor, markAutoFocused };
}

interface GenerationMarker {
  generation: number;
  start: number;
  crossStarts: number[];
}

/** Bề dày vùng mép khung mà nhãn "Đời n" chiếm (trái ở cây dọc, trên ở cây ngang). */
const RAIL_SIZE = { TB: 66, LR: 54 } as const;

export interface TreeChartProps {
  nodes: TreeMemberNodeType[];
  edges: Edge[];
  layout: FamilyTreeLayoutResult;
  direction: TreeLayoutDirection;
  branches: readonly TreeBranchSummary[];
  viewerProfileId: string | null;
  onNodeClick: (event: ReactMouseEvent, node: Node) => void;
  onMoveEnd: (event: unknown, viewport: { zoom: number }) => void;
  onOpenGuide: () => void;
  onFitAll: () => void;
  /** Có thì hiện nút "Về chỗ tôi" trong nhóm nút thu phóng (điện thoại). */
  onLocateViewer?: () => void;
  locatingViewer?: boolean;
}

const GenerationRail = memo(function GenerationRail({
  direction,
  markers,
  nodeWidth,
  nodeHeight,
}: {
  direction: TreeLayoutDirection;
  markers: readonly GenerationMarker[];
  nodeWidth: number;
  nodeHeight: number;
}) {
  const t = useT();
  const viewport = useViewport();
  const isLr = direction === 'LR';
  const mainOffset = isLr ? viewport.x : viewport.y;
  const crossOffset = isLr ? viewport.y : viewport.x;
  const mainSize = isLr ? nodeWidth : nodeHeight;
  const crossSize = (isLr ? nodeHeight : nodeWidth) * viewport.zoom;

  return (
    <div
      className={`tr-gen-rail ${isLr ? 'tr-gen-rail--lr' : 'tr-gen-rail--tb'}`}
      aria-hidden="true"
    >
      {markers.map((marker) => {
        const startOnScreen = marker.start * viewport.zoom + mainOffset;
        const covered = marker.crossStarts.some((cross) => {
          const begin = cross * viewport.zoom + crossOffset;
          return begin < RAIL_SIZE[direction] && begin + crossSize > 0;
        });
        const coord = covered ? startOnScreen - 14 : startOnScreen + (mainSize * viewport.zoom) / 2;
        return (
          <span
            key={`${marker.generation}-${marker.start}`}
            className={`tr-gen-label${covered ? ' is-collapsed' : ''}`}
            style={isLr ? { left: coord } : { top: coord }}
          >
            {covered
              ? marker.generation
              : t('Đời {generation}', { generation: marker.generation })}
          </span>
        );
      })}
    </div>
  );
});

export function TreeChart({
  nodes,
  edges,
  layout,
  direction,
  branches,
  viewerProfileId,
  onNodeClick,
  onMoveEnd,
  onOpenGuide,
  onFitAll,
  onLocateViewer,
  locatingViewer = false,
}: TreeChartProps) {
  const t = useT();
  const { zoomIn, zoomOut } = useReactFlow();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const measured = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
      setContainerWidth(measured);
    };
    updateWidth();

    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect.width;
        if (w && w > 0) setContainerWidth(w);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const generationMarkers = useMemo(() => {
    const isLr = direction === 'LR';
    const byKey = new Map<string, GenerationMarker>();
    for (const item of layout.members) {
      const gen = item.family.generation;
      const start = isLr ? item.position.x : item.position.y;
      const cross = isLr ? item.position.y : item.position.x;
      const key = `${gen}:${Math.round(start)}`;
      const marker = byKey.get(key);
      if (marker) marker.crossStarts.push(cross);
      else byKey.set(key, { generation: gen, start, crossStarts: [cross] });
    }
    return Array.from(byKey.values()).sort((a, b) => a.start - b.start);
  }, [layout, direction]);

  const getMiniMapNodeColor = useCallback(
    (node: Node): string => {
      const member = (node.data as TreeMemberNodeData | undefined)?.member;
      if (!member) return 'var(--bg-chrome)';
      if (viewerProfileId && member.id === viewerProfileId) return 'var(--gold)';
      if (member.status === 'DECEASED') return 'var(--tree-deceased)';
      const tone = branchToneOf(member.branchId, branches);
      if (tone === 1) return 'var(--brand-fill)';
      if (tone === 2) return 'var(--success-fill)';
      if (tone === 3) return 'var(--official-fill)';
      return 'var(--bg-chrome)';
    },
    [branches, viewerProfileId],
  );

  const handleMoveEnd = useCallback(
    (event: unknown, nextViewport: Viewport) => {
      onMoveEnd(event, nextViewport);
    },
    [onMoveEnd],
  );

  const showMiniMap = containerWidth >= 1100 && nodes.length > 60;
  const compactLegend = containerWidth < 1000;

  return (
    <div ref={containerRef} className="tr-chart-stage">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={treeNodeTypes}
        edgeTypes={treeEdgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        elementsSelectable={false}
        onlyRenderVisibleElements
        onNodeClick={onNodeClick}
        onMoveEnd={handleMoveEnd}
        fitView
        fitViewOptions={TREE_FIT_VIEW_OPTIONS}
        minZoom={0.1}
        maxZoom={1.8}
        attributionPosition="top-right"
      >
        {showMiniMap && (
          <MiniMap
            className="tr-minimap"
            position="top-right"
            pannable
            zoomable
            nodeColor={getMiniMapNodeColor}
          />
        )}
        <GenerationRail
          direction={direction}
          markers={generationMarkers}
          nodeWidth={layout.nodeWidth}
          nodeHeight={layout.nodeHeight}
        />
      </ReactFlow>

      <TreeLegend compact={compactLegend} onOpenGuide={onOpenGuide} />

      <div className="tr-zoom-controls" role="group" aria-label={t('Thu phóng sơ đồ')}>
        {onLocateViewer && (
          <button
            type="button"
            className="tr-zoom-btn"
            aria-label={t('Về chỗ tôi')}
            title={t('Về chỗ tôi')}
            disabled={locatingViewer}
            onClick={onLocateViewer}
          >
            {locatingViewer ? (
              <Spinner size="sm" tone="current" />
            ) : (
              <LocateFixed size={18} aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Phóng to')}
          title={t('Phóng to')}
          onClick={() => void zoomIn?.({ duration: 200 })}
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Thu nhỏ')}
          title={t('Thu nhỏ')}
          onClick={() => void zoomOut?.({ duration: 200 })}
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Vừa khung')}
          title={t('Vừa khung')}
          onClick={onFitAll}
        >
          <Maximize size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
