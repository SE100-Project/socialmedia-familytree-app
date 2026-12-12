import dagre from '@dagrejs/dagre';
import type { Edge, XYPosition } from '@xyflow/react';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';

export const MEMBER_WIDTH = 188;
export const MEMBER_HEIGHT = 118;
export const SPOUSE_GAP = 28;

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
}

function getFamilyWidth(memberCount: number): number {
  const count = Math.max(1, memberCount);
  return count * MEMBER_WIDTH + (count - 1) * SPOUSE_GAP;
}

export function layoutFamilyTree(
  root: TreeFamilyUnit,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  expandedIds: ReadonlySet<string>,
): FamilyTreeLayoutResult {
  // Đặt cả hộ gia đình (người trực hệ + vợ/chồng) thành một khối trong dagre để luôn cùng hàng (ADR-0002).
  const graph = new dagre.graphlib.Graph().setGraph({
    rankdir: 'TB',
    nodesep: 36,
    ranksep: 96,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const families: TreeFamilyUnit[] = [root];
  const visited = new Set<string>([root.id]);
  const edges: Edge[] = [];

  for (const family of families) {
    const unitWidth = getFamilyWidth(family.members.length);
    graph.setNode(family.id, { width: unitWidth, height: MEMBER_HEIGHT });

    for (let i = 0; i < family.members.length - 1; i++) {
      const left = family.members[i];
      const right = family.members[i + 1];
      edges.push({
        id: `spouse-${family.id}-${i}`,
        source: left.id,
        sourceHandle: 'spouse-out',
        target: right.id,
        targetHandle: 'spouse-in',
        type: 'straight',
        className: 'family-tree-edge-spouse',
      });
    }

    if (!expandedIds.has(family.id)) continue;

    const children = childrenById[family.id] ?? [];
    const primarySource = family.members[0];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      families.push(child);
      graph.setEdge(family.id, child.id);

      const childPrimary = child.members[0];
      if (primarySource && childPrimary) {
        edges.push({
          id: `child-${family.id}-${child.id}`,
          source: primarySource.id,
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
    const unitWidth = getFamilyWidth(family.members.length);
    const startX = center.x - origin.x - unitWidth / 2;
    const y = center.y - origin.y;

    return family.members.map((member, index) => ({
      family,
      member,
      spouseIndex: index,
      hasNextSpouse: index < family.members.length - 1,
      position: {
        x: startX + index * (MEMBER_WIDTH + SPOUSE_GAP),
        y,
      },
    }));
  });

  return { members, edges };
}
