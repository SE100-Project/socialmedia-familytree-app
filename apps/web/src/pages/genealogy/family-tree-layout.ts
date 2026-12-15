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
