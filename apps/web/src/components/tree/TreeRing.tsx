import { Maximize, Minus, Plus, Target } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary, TreeFamilyUnit } from '../../lib/tree-api';
import { Spinner } from '../ui';
import {
  arcPath,
  LABEL_ICON_SIZE,
  LABEL_LINE_HEIGHT,
  polar,
  sectorPath,
  type PlacedLabel,
} from './ring-geometry';
import {
  lastWord,
  layoutRing,
  ringCellLabel,
  RING_RADIUS,
  RING_VIEW_HALF,
  type RingCell,
} from './ring-layout';
import { buildMemberAriaLabel, normalizeSearchText, shortName } from './tree-model';
import { TREE_SYMBOL_LABELS, TreeSymbol } from './TreeSymbols';
import { useSvgScale } from './use-svg-scale';

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const TEXT_PX = 13;
const TEXT_MAX_PX = 15;
const SPOUSE_SYMBOL_SCALE = 1.35;

interface View {
  k: number;
  x: number;
  y: number;
}

const HOME_VIEW: View = { k: 1, x: 0, y: 0 };

/** Không cho kéo vòng ra khỏi khung. */
function clampView(view: View): View {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k));
  const limit = RING_VIEW_HALF * (k - 1);
  return {
    k,
    x: Math.min(limit, Math.max(-limit, view.x)),
    y: Math.min(limit, Math.max(-limit, view.y)),
  };
}

function zoomAt(view: View, factor: number, px = 0, py = 0): View {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
  const ratio = k / view.k;
  return clampView({ k, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio });
}

interface RingCellViewProps {
  cell: RingCell;
  label: PlacedLabel | null;
  fontSize: number;
  iconSize: number;
  isSelf: boolean;
  isFaded: boolean;
  isDimmed: boolean;
  isMarked: boolean;
  tabIndex: number;
  ariaLabel: string;
  tooltip: string;
  onActivate: (familyId: string) => void;
  onOpenSpouses: (familyId: string) => void;
  onHover: (familyId: string | null) => void;
  onFocusCell: (familyId: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<SVGGElement>, familyId: string) => void;
}

const RingCellView = memo(function RingCellView({
  cell,
  label,
  fontSize,
  iconSize,
  isSelf,
  isFaded,
  isDimmed,
  isMarked,
  tabIndex,
  ariaLabel,
  tooltip,
  onActivate,
  onOpenSpouses,
  onHover,
  onFocusCell,
  onKeyDown,
}: RingCellViewProps) {
  const t = useT();
  const { family, member, sector, level, tone } = cell;
  const deceased = !member.isAnonymous && member.status === 'DECEASED';
  const lineHeight = fontSize * LABEL_LINE_HEIGHT;
  const dot = cell.hasMore ? polar(RING_RADIUS + 5, (sector.start + sector.end) / 2) : null;

  return (
    <g
      className={['tr-ring-group', isFaded ? 'is-faded' : '', isDimmed ? 'is-dimmed' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <g
        role="button"
        tabIndex={tabIndex}
        aria-label={ariaLabel}
        data-ring-id={family.id}
        className={[
          'tr-ring-cell',
          `tr-tone-${tone}`,
          level >= 3 ? `is-level-${level + 1}` : '',
          deceased ? 'is-deceased' : '',
          member.isAnonymous ? 'is-anonymous' : '',
          isSelf ? 'is-self' : '',
          isMarked ? 'is-marked' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => onActivate(family.id)}
        onKeyDown={(event) => onKeyDown(event, family.id)}
        onFocus={() => onFocusCell(family.id)}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') onHover(family.id);
        }}
        onPointerLeave={() => onHover(null)}
      >
        <title>{tooltip}</title>
        <path d={sectorPath(sector)} className="tr-ring-shape" fillRule="evenodd" />
        {label && (
          <text className="tr-ring-text" fontSize={fontSize} textAnchor="middle" aria-hidden="true">
            {label.lines.map((line, index) => {
              const top =
                label.y -
                (label.lines.length * lineHeight + (label.withIcon ? iconSize : 0)) / 2 +
                (label.withIcon ? iconSize : 0);
              return (
                <tspan
                  key={index}
                  x={label.x}
                  y={top + lineHeight * (index + 0.5)}
                  dominantBaseline="central"
                  className={isSelf && index === label.lines.length - 1 ? 'tr-ring-you' : undefined}
                >
                  {line}
                </tspan>
              );
            })}
          </text>
        )}
        {label?.withIcon && (
          <CandleGlyph
            x={label.x - iconSize / 2}
            y={label.y - (label.lines.length * lineHeight + iconSize) / 2}
            size={iconSize}
          />
        )}
      </g>

      {cell.spouses.map((arc) => {
        const middle = polar(arc.radius, (arc.start + arc.end) / 2);
        const symbolSize = iconSize * SPOUSE_SYMBOL_SCALE;
        return (
          <g
            key={arc.member.id}
            role="button"
            data-spouse-arc={arc.member.id}
            tabIndex={tabIndex}
            aria-label={t('Vợ hoặc chồng của {name}: {spouse}, {status}', {
              name: member.isAnonymous ? t('Khuyết danh') : member.displayName,
              spouse: arc.member.isAnonymous ? t('Khuyết danh') : arc.member.displayName,
              status: t(TREE_SYMBOL_LABELS[arc.status]).toLowerCase(),
            })}
            className={`tr-ring-spouse tr-ring-spouse--${arc.status}`}
            onClick={() => onOpenSpouses(family.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenSpouses(family.id);
              }
            }}
          >
            <path d={arcPath(arc.radius, arc.start, arc.end)} className="tr-ring-spouse-hit" />
            <path d={arcPath(arc.radius, arc.start, arc.end)} className="tr-ring-spouse-line" />
            <TreeSymbol
              kind={arc.status}
              size={symbolSize}
              x={middle.x - symbolSize / 2}
              y={middle.y - symbolSize / 2}
            />
          </g>
        );
      })}

      {dot && <circle cx={dot.x} cy={dot.y} r={3} className="tr-ring-more" />}
    </g>
  );
});

/** Vẽ lại ký hiệu hôn nhân để viền chọn không đè lên. */
function SpouseSymbols({ cell, size }: { cell: RingCell; size: number }) {
  return (
    <g className="tr-ring-symbols" aria-hidden="true">
      {cell.spouses.map((arc) => {
        const middle = polar(arc.radius, (arc.start + arc.end) / 2);
        return (
          <TreeSymbol
            key={arc.member.id}
            kind={arc.status}
            size={size}
            x={middle.x - size / 2}
            y={middle.y - size / 2}
          />
        );
      })}
    </g>
  );
}

/** Ngọn nến trắng nhỏ phía trên tên người đã mất. */
function CandleGlyph({ x, y, size }: { x: number; y: number; size: number }) {
  return <TreeSymbol kind="deceased" size={size} x={x} y={y} className="tr-ring-candle" />;
}

export interface TreeRingProps {
  root: TreeFamilyUnit;
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>;
  branches: readonly TreeBranchSummary[];
  viewerProfileId: string | null;
  /** Gốc đang xem là gốc của cả họ (để ghi "Cụ ..."). */
  isClanRoot: boolean;
  isLoading: boolean;
  branchFilter: string;
  normalizedSearch: string;
  /** Ô đang được đánh dấu: người vừa chọn, hoặc chủ hộ đang mở phần vợ chồng. */
  markedFamilyId: string | null;
  /** Đổi giá trị này để đưa tiêu điểm tới một ô (nút "Về chỗ tôi"). */
  focusRequest: { familyId: string; nonce: number } | null;
  onPickFamily: (familyId: string, memberId: string) => void;
  onOpenSpouses: (familyId: string) => void;
  onRecenter: (familyId: string) => void;
}

export function TreeRing({
  root,
  childrenById,
  branches,
  viewerProfileId,
  isClanRoot,
  isLoading,
  branchFilter,
  normalizedSearch,
  markedFamilyId,
  focusRequest,
  onPickFamily,
  onOpenSpouses,
  onRecenter,
}: TreeRingProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [view, setView] = useState<View>(HOME_VIEW);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const draggedRef = useRef(false);
  const scale = useSvgScale(svgRef, RING_VIEW_HALF * 2);

  const ring = useMemo(
    () => layoutRing(root, childrenById, branches),
    [root, childrenById, branches],
  );
  const viewerCell = useMemo(
    () =>
      viewerProfileId
        ? (ring.cells.find((c) => c.family.members.some((m) => m.id === viewerProfileId)) ?? null)
        : null,
    [ring, viewerProfileId],
  );

  useEffect(() => {
    setView(HOME_VIEW);
    setHoverId(null);
  }, [root.id]);

  // Chữ giữ cỡ đọc được trên màn hình dù khung nhỏ lại hay đang phóng to.
  const screenPx = ring.ringCount >= 4 ? TEXT_PX : ring.ringCount === 3 ? 14 : TEXT_MAX_PX;
  const fontSize = Math.max(6, screenPx / (scale * view.k));
  const iconSize = fontSize * LABEL_ICON_SIZE;

  const labels = useMemo(() => {
    const you = t('Bạn');
    const anonymous = t('Khuyết danh');
    const map = new Map<string, PlacedLabel | null>();
    for (const cell of ring.cells) {
      if (cell.level === 0) continue;
      map.set(
        cell.family.id,
        ringCellLabel(cell, fontSize, {
          you,
          anonymous,
          isSelf: cell.member.id === viewerProfileId,
        }),
      );
    }
    return map;
  }, [ring, fontSize, viewerProfileId, t]);

  const pathToRoot = useMemo(() => {
    const id = hoverId ?? focusId;
    if (!id) return null;
    const keep = new Set<string>();
    for (let cur = ring.cellById.get(id); cur;) {
      keep.add(cur.family.id);
      cur = cur.parentFamilyId ? ring.cellById.get(cur.parentFamilyId) : undefined;
    }
    return keep;
  }, [hoverId, focusId, ring]);

  const isDimmed = (cell: RingCell) =>
    cell.family.members.every(
      (m) =>
        (Boolean(branchFilter) && m.branchId !== branchFilter) ||
        (Boolean(normalizedSearch) &&
          !normalizeSearchText(m.displayName).includes(normalizedSearch)),
    );

  const tabStopId =
    activeId && ring.cellById.has(activeId) ? activeId : (viewerCell?.family.id ?? root.id);

  const focusCell = useCallback((familyId: string) => {
    setActiveId(familyId);
    const target = Array.from(
      svgRef.current?.querySelectorAll<SVGGElement>('[data-ring-id]') ?? [],
    ).find((el) => el.getAttribute('data-ring-id') === familyId);
    target?.focus();
  }, []);

  const handledNonceRef = useRef(0);
  useEffect(() => {
    if (!focusRequest || handledNonceRef.current === focusRequest.nonce) return;
    if (!ring.cellById.has(focusRequest.familyId)) return;
    handledNonceRef.current = focusRequest.nonce;
    focusCell(focusRequest.familyId);
    setFocusId(focusRequest.familyId);
  }, [focusRequest, ring, focusCell]);

  const activate = useCallback(
    (familyId: string) => {
      if (draggedRef.current) return;
      const cell = ring.cellById.get(familyId);
      if (cell) onPickFamily(familyId, cell.member.id);
    },
    [ring, onPickFamily],
  );

  const openSpouses = useCallback(
    (familyId: string) => {
      if (!draggedRef.current) onOpenSpouses(familyId);
    },
    [onOpenSpouses],
  );

  const handleCellFocus = useCallback((familyId: string) => {
    setActiveId(familyId);
    const el = document.activeElement;
    let visible = true;
    try {
      visible = el?.matches(':focus-visible') ?? false;
    } catch {
      visible = true;
    }
    setFocusId(visible ? familyId : null);
  }, []);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<SVGGElement>, familyId: string) => {
      const cell = ring.cellById.get(familyId);
      if (!cell) return;
      let nextId: string | undefined;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onPickFamily(familyId, cell.member.id);
        return;
      }
      if (event.key === 'ArrowUp') nextId = cell.parentFamilyId ?? undefined;
      else if (event.key === 'ArrowDown') nextId = cell.childFamilyIds[0];
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const peers = ring.cells
          .filter((c) => c.level === cell.level)
          .sort((a, b) => a.sector.start - b.sector.start);
        const at = peers.findIndex((c) => c.family.id === familyId);
        const step = event.key === 'ArrowRight' ? 1 : -1;
        nextId = peers[(at + step + peers.length) % peers.length]?.family.id;
      } else if (event.key === 'Home') nextId = viewerCell?.family.id ?? root.id;
      else return;
      event.preventDefault();
      if (nextId) focusCell(nextId);
    },
    [ring, viewerCell, root.id, focusCell, onPickFamily],
  );

  // Ctrl + cuộn để thu phóng; cuộn thường vẫn cuộn trang nên phải tự gắn, không dùng onWheel.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const unit = (RING_VIEW_HALF * 2) / Math.max(1, Math.min(rect.width, rect.height));
      const px = (event.clientX - rect.left - rect.width / 2) * unit;
      const py = (event.clientY - rect.top - rect.height / 2) * unit;
      setView((v) => zoomAt(v, event.deltaY < 0 ? 1.15 : 1 / 1.15, px, py));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    draggedRef.current = false;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const pointers = pointersRef.current;
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const current = { x: event.clientX, y: event.clientY };
    const others = Array.from(pointers.entries()).filter(([id]) => id !== event.pointerId);
    const unit = 1 / Math.max(0.01, scale);

    if (others.length === 1) {
      const other = others[0][1];
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(current.x - other.x, current.y - other.y);
      if (before > 0) setView((v) => zoomAt(v, after / before));
      draggedRef.current = true;
    } else if (others.length === 0 && view.k > 1) {
      const dx = current.x - previous.x;
      const dy = current.y - previous.y;
      if (!draggedRef.current && Math.hypot(dx, dy) < 4) return;
      draggedRef.current = true;
      setView((v) => clampView({ ...v, x: v.x + dx * unit, y: v.y + dy * unit }));
    }
    pointers.set(event.pointerId, current);
  };

  const handlePointerEnd = (event: ReactPointerEvent<SVGSVGElement>) => {
    pointersRef.current.delete(event.pointerId);
  };

  const center = ring.cells[0];
  if (!center) return null;
  const centerPeople = root.members.slice(0, 2);
  const centerDeceased =
    centerPeople.length > 0 && centerPeople.every((m) => !m.isAnonymous && m.status === 'DECEASED');
  const centerIsSelf = center?.member.id === viewerProfileId;
  const centerNames = centerPeople.map((m) => {
    if (m.isAnonymous) return t('Khuyết danh');
    return isClanRoot && m.status === 'DECEASED'
      ? t('Cụ {name}', { name: lastWord(m.displayName) })
      : shortName(m.displayName);
  });
  const centerLines = [
    ...centerNames,
    centerIsSelf ? t('Bạn') : t('Đời {generation}', { generation: root.generation }),
  ];
  const centerFont = Math.min(
    fontSize,
    (center.sector.outer * 1.55) / Math.max(1, ...centerLines.map((l) => l.length * 0.57)),
  );

  const ariaFor = (cell: RingCell) => {
    const label = buildMemberAriaLabel({
      member: cell.member,
      family: cell.family,
      isSelf: cell.member.id === viewerProfileId,
      t,
    });
    return cell.hasMore ? `${label}, ${t('còn con cháu')}` : label;
  };

  const marked = markedFamilyId ? ring.cellById.get(markedFamilyId) : undefined;
  const canRecenter = Boolean(marked && marked.level > 0 && marked.family.childCount > 0);
  const focusCellData = focusId ? ring.cellById.get(focusId) : undefined;
  const lastBand = ring.bands[ring.bands.length - 1];

  return (
    <div className="tr-ring-stage">
      <svg
        ref={svgRef}
        role="group"
        aria-label={t('Vòng đời của dòng họ')}
        viewBox={`${-RING_VIEW_HALF} ${-RING_VIEW_HALF} ${RING_VIEW_HALF * 2} ${RING_VIEW_HALF * 2}`}
        className={`tr-ring-svg${view.k > 1 ? ' is-zoomed' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={handlePointerEnd}
        onBlur={() => setFocusId(null)}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          <circle r={RING_RADIUS} className="tr-ring-ground" />
          {lastBand && ring.ringCount >= 2 && (
            <circle r={lastBand.inner - 5} className="tr-ring-ground-inner" />
          )}

          <g
            role="button"
            tabIndex={tabStopId === root.id ? 0 : -1}
            aria-label={ariaFor(center)}
            data-ring-id={root.id}
            className={[
              'tr-ring-cell tr-ring-center',
              centerIsSelf ? 'is-self' : '',
              center.member.isAnonymous ? 'is-anonymous' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => activate(root.id)}
            onKeyDown={(event) => handleKeyDown(event, root.id)}
            onFocus={() => handleCellFocus(root.id)}
          >
            <circle r={center.sector.outer} className="tr-ring-shape" />
            {centerDeceased && (
              <CandleGlyph
                x={-iconSize / 2}
                y={-(centerLines.length * centerFont * LABEL_LINE_HEIGHT + iconSize) / 2}
                size={iconSize}
              />
            )}
            <text
              className="tr-ring-text"
              fontSize={centerFont}
              textAnchor="middle"
              aria-hidden="true"
            >
              {centerLines.map((line, index) => (
                <tspan
                  key={index}
                  x={0}
                  y={
                    (index + 0.5 - centerLines.length / 2) * centerFont * LABEL_LINE_HEIGHT +
                    (centerDeceased ? iconSize / 2 : 0)
                  }
                  dominantBaseline="central"
                  className={index === centerLines.length - 1 ? 'tr-ring-sub' : undefined}
                >
                  {line}
                </tspan>
              ))}
            </text>
          </g>

          {ring.cells.slice(1).map((cell) => (
            <RingCellView
              key={cell.family.id}
              cell={cell}
              label={labels.get(cell.family.id) ?? null}
              fontSize={fontSize}
              iconSize={iconSize}
              isSelf={cell.member.id === viewerProfileId}
              isFaded={pathToRoot !== null && !pathToRoot.has(cell.family.id)}
              isDimmed={isDimmed(cell)}
              isMarked={cell.family.id === markedFamilyId}
              tabIndex={tabStopId === cell.family.id ? 0 : -1}
              ariaLabel={ariaFor(cell)}
              tooltip={cell.member.isAnonymous ? t('Khuyết danh') : cell.member.displayName}
              onActivate={activate}
              onOpenSpouses={openSpouses}
              onHover={setHoverId}
              onFocusCell={handleCellFocus}
              onKeyDown={handleKeyDown}
            />
          ))}

          {marked && marked.level > 0 && (
            <path d={sectorPath(marked.sector)} className="tr-ring-mark" fillRule="evenodd" />
          )}
          {focusCellData && (
            <g className="tr-ring-focus" aria-hidden="true">
              <path d={sectorPath(focusCellData.sector)} className="tr-ring-focus-halo" />
              <path d={sectorPath(focusCellData.sector)} className="tr-ring-focus-line" />
            </g>
          )}
          {marked && <SpouseSymbols cell={marked} size={iconSize * SPOUSE_SYMBOL_SCALE} />}
          {focusCellData && focusCellData !== marked && (
            <SpouseSymbols cell={focusCellData} size={iconSize * SPOUSE_SYMBOL_SCALE} />
          )}
        </g>
      </svg>

      {isLoading && (
        <div className="tr-ring-loading" role="status">
          <Spinner size="sm" />
          <span className="visually-hidden">{t('Đang dựng sơ đồ cây gia phả…')}</span>
        </div>
      )}

      {canRecenter && marked && (
        <button
          type="button"
          className="tr-ring-recenter"
          onClick={() => onRecenter(marked.family.id)}
        >
          <Target size={16} aria-hidden="true" />
          <span>
            {t('Lấy {name} làm tâm', {
              name: marked.member.isAnonymous
                ? t('Khuyết danh')
                : shortName(marked.member.displayName),
            })}
          </span>
        </button>
      )}

      <div className="tr-zoom-controls" role="group" aria-label={t('Thu phóng vòng đời')}>
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Phóng to')}
          title={t('Phóng to')}
          disabled={view.k >= MAX_ZOOM}
          onClick={() => setView((v) => zoomAt(v, 1.4))}
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Thu nhỏ')}
          title={t('Thu nhỏ')}
          disabled={view.k <= MIN_ZOOM}
          onClick={() => setView((v) => zoomAt(v, 1 / 1.4))}
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="tr-zoom-btn"
          aria-label={t('Vừa khung')}
          title={t('Vừa khung')}
          onClick={() => setView(HOME_VIEW)}
        >
          <Maximize size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
