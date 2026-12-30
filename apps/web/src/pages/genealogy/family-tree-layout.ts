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

  const siblingGap = isHorizontal ? (compact ? 20 : 32) : compact ? 24 : 40;
  const rankSep = isHorizontal ? (compact ? 76 : 112) : compact ? 64 : 96;
  const crossItemSize = isHorizontal ? nodeHeight : nodeWidth;
  const mainItemSize = isHorizontal ? nodeWidth : nodeHeight;

  // Xây cây con theo nhánh để mỗi đời con luôn nằm gọn ngay dưới cha mẹ (Tidy Tree),
  // tránh việc dagre kéo con của nhánh này sang lấp chỗ trống dưới nhánh khác.
  const families: TreeFamilyUnit[] = [root];
  const childIdsByFamily = new Map<string, string[]>();
  const visited = new Set<string>([root.id]);
  const edges: Edge[] = [];

  for (const family of families) {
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
    const acceptedChildIds: string[] = [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      families.push(child);
      acceptedChildIds.push(child.id);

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
    childIdsByFamily.set(family.id, acceptedChildIds);
  }

  const unitCrossSize = new Map<string, number>();
  const subtreeSpan = new Map<string, number>();
  const childrenTotalSpan = new Map<string, number>();

  for (const family of families) {
    unitCrossSize.set(family.id, getFamilySpan(family.members.length, crossItemSize, spouseGap));
  }

  // Pass 1: tính bề rộng/cao đệ quy cho từng nhánh con từ lá lên gốc.
  const measure = (familyId: string): number => {
    const unitSpan = unitCrossSize.get(familyId) ?? crossItemSize;
    const childIds = childIdsByFamily.get(familyId) ?? [];
    if (childIds.length === 0) {
      childrenTotalSpan.set(familyId, 0);
      subtreeSpan.set(familyId, unitSpan);
      return unitSpan;
    }

    let total = 0;
    for (let i = 0; i < childIds.length; i++) {
      if (i > 0) total += siblingGap;
      total += measure(childIds[i]);
    }
    childrenTotalSpan.set(familyId, total);
    const span = Math.max(unitSpan, total);
    subtreeSpan.set(familyId, span);
    return span;
  };

  measure(root.id);

  // Pass 2: xếp từng hộ gia đình và căn giữa toàn bộ con ngay dưới/bên cạnh cha mẹ.
  const placement = new Map<string, { crossStart: number; mainPos: number }>();

  const place = (familyId: string, crossStart: number, depth: number) => {
    const span = subtreeSpan.get(familyId) ?? crossItemSize;
    const unitSpan = unitCrossSize.get(familyId) ?? crossItemSize;
    const centerCross = crossStart + span / 2;

    placement.set(familyId, {
      crossStart: centerCross - unitSpan / 2,
      mainPos: depth * (mainItemSize + rankSep),
    });

    const childIds = childIdsByFamily.get(familyId) ?? [];
    if (childIds.length === 0) return;

    const totalChildren = childrenTotalSpan.get(familyId) ?? 0;
    let cursor = centerCross - totalChildren / 2;
    for (const childId of childIds) {
      place(childId, cursor, depth + 1);
      cursor += (subtreeSpan.get(childId) ?? crossItemSize) + siblingGap;
    }
  };

  place(root.id, 0, 0);

  const rootPlacement = placement.get(root.id) ?? { crossStart: 0, mainPos: 0 };
  const members: PositionedTreeMember[] = families.flatMap((family) => {
    const familyPos = placement.get(family.id) ?? { crossStart: 0, mainPos: 0 };
    const relativeCross = familyPos.crossStart - rootPlacement.crossStart;
    const relativeMain = familyPos.mainPos - rootPlacement.mainPos;

    return family.members.map((member, index) => ({
      family,
      member,
      spouseIndex: index,
      hasNextSpouse: index < family.members.length - 1,
      position: isHorizontal
        ? {
            x: relativeMain,
            y: relativeCross + index * (nodeHeight + spouseGap),
          }
        : {
            x: relativeCross + index * (nodeWidth + spouseGap),
            y: relativeMain,
          },
    }));
  });

  return { members, edges, nodeWidth, nodeHeight };
}
