import type { EdgeProps, EdgeTypes } from '@xyflow/react';
import { memo } from 'react';
import type {
  TreeChildEdgeData,
  TreeSpouseEdgeData,
} from '../../pages/genealogy/family-tree-layout';
import { TreeSymbol } from './TreeSymbols';

const CORNER_RADIUS = 4;

function buildRoundedOrthogonalPath(points: Array<{ x: number; y: number }>, radius = CORNER_RADIUS): string {
  if (points.length < 2) return '';
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  const parts: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);

    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);

    if (len1 < 0.5 || len2 < 0.5) {
      parts.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x - (dx1 / len1) * r;
    const p1y = curr.y - (dy1 / len1) * r;
    const p2x = curr.x + (dx2 / len2) * r;
    const p2y = curr.y + (dy2 / len2) * r;

    parts.push(`L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`);
  }

  const last = points[points.length - 1];
  parts.push(`L ${last.x} ${last.y}`);
  return parts.join(' ');
}

export const TreeSpouseEdge = memo(function TreeSpouseEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps) {
  const edgeData = data as TreeSpouseEdgeData | undefined;
  const status = edgeData?.status ?? 'married';
  const direction = edgeData?.direction ?? 'TB';
  const arched = edgeData?.arched ?? false;
  const startX = edgeData?.startX ?? sourceX;
  const startY = edgeData?.startY ?? sourceY;
  const endX = edgeData?.endX ?? targetX;
  const endY = edgeData?.endY ?? targetY;
  const symbolX = edgeData?.symbolX ?? (startX + endX) / 2;
  const symbolY = edgeData?.symbolY ?? (startY + endY) / 2;
  const archPos = edgeData?.archPos ?? (direction === 'LR' ? startX - 16 : startY - 16);

  let pathD: string;
  if (!arched) {
    pathD = `M ${startX} ${startY} L ${endX} ${endY}`;
  } else if (direction === 'LR') {
    pathD = buildRoundedOrthogonalPath([
      { x: startX, y: startY },
      { x: archPos, y: startY },
      { x: archPos, y: symbolY },
      { x: symbolX, y: symbolY },
      { x: endX, y: endY },
    ]);
  } else {
    pathD = buildRoundedOrthogonalPath([
      { x: startX, y: startY },
      { x: startX, y: archPos },
      { x: symbolX, y: archPos },
      { x: symbolX, y: symbolY },
      { x: endX, y: endY },
    ]);
  }

  return (
    <g className="tr-edge-spouse-group">
      <path d={pathD} className={`tr-edge-spouse-path tr-edge-spouse-path--${status}`} />
      <TreeSymbol kind={status} size={24} x={symbolX - 12} y={symbolY - 12} />
    </g>
  );
});

export const TreeChildEdge = memo(function TreeChildEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps) {
  const edgeData = data as TreeChildEdgeData | undefined;
  const direction = edgeData?.direction ?? 'TB';
  const ox = edgeData?.originX ?? sourceX;
  const oy = edgeData?.originY ?? sourceY;
  const tx = edgeData?.targetX ?? targetX;
  const ty = edgeData?.targetY ?? targetY;

  let pathD: string;
  if (direction === 'LR') {
    const busX = edgeData?.busPos ?? (ox + tx) / 2;
    if (Math.abs(ty - oy) < 1) {
      pathD = `M ${ox} ${oy} L ${tx} ${ty}`;
    } else {
      pathD = buildRoundedOrthogonalPath([
        { x: ox, y: oy },
        { x: busX, y: oy },
        { x: busX, y: ty },
        { x: tx, y: ty },
      ]);
    }
  } else {
    const busY = edgeData?.busPos ?? (oy + ty) / 2;
    if (Math.abs(tx - ox) < 1) {
      pathD = `M ${ox} ${oy} L ${tx} ${ty}`;
    } else {
      pathD = buildRoundedOrthogonalPath([
        { x: ox, y: oy },
        { x: ox, y: busY },
        { x: tx, y: busY },
        { x: tx, y: ty },
      ]);
    }
  }

  return <path d={pathD} className="tr-edge-child-path" />;
});

export const treeEdgeTypes = {
  treeSpouse: TreeSpouseEdge,
  treeChild: TreeChildEdge,
} satisfies EdgeTypes;
