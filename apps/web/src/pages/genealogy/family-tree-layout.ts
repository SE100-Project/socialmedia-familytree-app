import dagre from '@dagrejs/dagre';
import type { Edge, XYPosition } from '@xyflow/react';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';

export const MEMBER_WIDTH = 228;
export const MEMBER_HEIGHT = 132;
export const SPOUSE_GAP = 28;

export const COMPACT_MEMBER_WIDTH = 176;
export const COMPACT_MEMBER_HEIGHT = 76;
export const COMPACT_SPOUSE_GAP = 10;

export type TreeLayoutDirection = 'TB' | 'LR';

export interface FamilyTreeLayoutOptions {
  direction?: TreeLayoutDirection;
  compact?: boolean;
}

export interface PositionedTreeMember {
  member: TreeMember;
  family: TreeFamilyUnit;
  position: XYPosition;
  spouseIndex: number;
  hasNextSpouse: boolean;
}

export interface FamilyTreeLayoutResult {
  members: PositionedTreeMember[];
  edges: Edge[];
  nodeWidth: number;
  nodeHeight: number;
}

function getFamilySpan(memberCount: number, itemSize: number, gap: number): number {
  const count = Math.max(1, memberCount);
  return count * itemSize + (count - 1) * gap;
}

export function layoutFamilyTree(
  root: TreeFamilyUnit,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  expandedIds: ReadonlySet<string>,
  options: FamilyTreeLayoutOptions = {},
): FamilyTreeLayoutResult {
  const direction: TreeLayoutDirection = options.direction ?? 'TB';
  const compact = options.compact ?? false;
  const nodeWidth = compact ? COMPACT_MEMBER_WIDTH : MEMBER_WIDTH;
  const nodeHeight = compact ? COMPACT_MEMBER_HEIGHT : MEMBER_HEIGHT;
  const spouseGap = compact ? COMPACT_SPOUSE_GAP : SPOUSE_GAP;
  const isHorizontal = direction === 'LR';

  // Đặt cả hộ gia đình (người trực hệ + vợ/chồng) thành một khối trong dagre để luôn cùng hàng (ADR-0002).
  const graph = new dagre.graphlib.Graph().setGraph({
    rankdir: direction,
    nodesep: isHorizontal ? (compact ? 20 : 32) : compact ? 24 : 40,
    ranksep: isHorizontal ? (compact ? 76 : 112) : compact ? 64 : 96,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const families: TreeFamilyUnit[] = [root];
  const visited = new Set<string>([root.id]);
  const edges: Edge[] = [];

  for (const family of families) {
    if (isHorizontal) {
      const unitHeight = getFamilySpan(family.members.length, nodeHeight, spouseGap);
      graph.setNode(family.id, { width: nodeWidth, height: unitHeight });
    } else {
      const unitWidth = getFamilySpan(family.members.length, nodeWidth, spouseGap);
      graph.setNode(family.id, { width: unitWidth, height: nodeHeight });
    }

    const primary = family.members[0];
    if (primary) {
      for (let i = 1; i < family.members.length; i++) {
        const spouse = family.members[i];
        const isAdjacentSpouse = i === 1;
        edges.push({
          id: `spouse-${family.id}-${i - 1}`,
          source: primary.id,
          sourceHandle: isAdjacentSpouse ? 'spouse-out' : 'spouse-multi-out',
          target: spouse.id,
          targetHandle: isAdjacentSpouse ? 'spouse-in' : 'spouse-multi-in',
          type: isAdjacentSpouse ? 'straight' : 'smoothstep',
          className: 'family-tree-edge-spouse',
        });
      }
    }

    if (!expandedIds.has(family.id)) continue;

    const children = childrenById[family.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      families.push(child);
      graph.setEdge(family.id, child.id);

      const childPrimary = child.members[0];
      const matchingSpouses =
        family.members.length > 2 && child.parentMemberIds?.length
          ? family.members
              .slice(1)
              .filter((spouse) => child.parentMemberIds!.includes(spouse.id))
          : [];
      const edgeSource = matchingSpouses.length === 1 ? matchingSpouses[0] : primary;

      if (edgeSource && childPrimary) {
        edges.push({
          id: `child-${family.id}-${child.id}`,
          source: edgeSource.id,
          sourceHandle: 'descendants',
          target: childPrimary.id,
          targetHandle: 'parent',
          type: 'smoothstep',
          className: 'family-tree-edge-child',
        });
      }
    }
  }

  dagre.layout(graph);

  const origin = graph.node(root.id);
  const members: PositionedTreeMember[] = families.flatMap((family) => {
    const center = graph.node(family.id);

    if (isHorizontal) {
      const unitHeight = getFamilySpan(family.members.length, nodeHeight, spouseGap);
      const x = center.x - origin.x;
      const startY = center.y - origin.y - unitHeight / 2;

      return family.members.map((member, index) => ({
        family,
        member,
        spouseIndex: index,
        hasNextSpouse: index < family.members.length - 1,
        position: {
          x,
          y: startY + index * (nodeHeight + spouseGap),
        },
      }));
    }

    const unitWidth = getFamilySpan(family.members.length, nodeWidth, spouseGap);
    const startX = center.x - origin.x - unitWidth / 2;
    const y = center.y - origin.y;

    return family.members.map((member, index) => ({
      family,
      member,
      spouseIndex: index,
      hasNextSpouse: index < family.members.length - 1,
      position: {
        x: startX + index * (nodeWidth + spouseGap),
        y,
      },
    }));
  });

  return { members, edges, nodeWidth, nodeHeight };
}
