import type { Edge, XYPosition } from '@xyflow/react';
import {
  maritalStatusOf,
  orderFamilySpousesForTwo,
} from '../../components/tree/tree-model';
import type { MaritalSymbolKind } from '../../components/tree/TreeSymbols';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';

export const MEMBER_WIDTH = 128;
export const MEMBER_HEIGHT = 144;
export const SPOUSE_GAP = 36;
export const SIBLING_GAP = 36;
export const RANK_GAP = 60;

export const COMPACT_MEMBER_WIDTH = 172;
export const COMPACT_MEMBER_HEIGHT = 48;
export const COMPACT_SPOUSE_GAP = 32;
export const COMPACT_SIBLING_GAP = 32;
export const COMPACT_RANK_GAP = 48;

export const AVATAR_CENTER_Y = 40;
export const SYMBOL_RADIUS = 12;

export type TreeLayoutDirection = 'TB' | 'LR';

export interface FamilyTreeLayoutOptions {
  direction?: TreeLayoutDirection;
  compact?: boolean;
}

export interface TreeSpouseEdgeData extends Record<string, unknown> {
  status: MaritalSymbolKind;
  direction: TreeLayoutDirection;
  arched: boolean;
  archIndex: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  symbolX: number;
  symbolY: number;
  archPos: number;
}

export interface TreeChildEdgeData extends Record<string, unknown> {
  direction: TreeLayoutDirection;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  busPos: number;
  originKey: string;
}

export interface PositionedTreeMember {
  member: TreeMember;
  family: TreeFamilyUnit;
  position: XYPosition;
  spouseIndex: number;
  slotIndex: number;
  hasNextSpouse: boolean;
  hasLeftSpouse: boolean;
  hasRightSpouse: boolean;
  hasMultipleSpouses: boolean;
}

export interface FamilyTreeLayoutResult {
  members: PositionedTreeMember[];
  edges: Edge[];
  nodeWidth: number;
  nodeHeight: number;
}

interface OrderedFamilyPlan {
  family: TreeFamilyUnit;
  primary: TreeMember;
  orderedMembers: TreeMember[];
  primarySlot: number;
  spouseSideById: Map<string, 'left' | 'right' | 'arched'>;
  spouseArchIndexById: Map<string, number>;
  leftSpouseId: string | null;
  rightSpouseId: string | null;
  isTwoSpouse: boolean;
}

function planFamilyMembers(family: TreeFamilyUnit): OrderedFamilyPlan | null {
  const primary = family.members[0];
  if (!primary) return null;
  const spouses = family.members.slice(1);
  const spouseSideById = new Map<string, 'left' | 'right' | 'arched'>();
  const spouseArchIndexById = new Map<string, number>();

  if (spouses.length === 0) {
    return {
      family,
      primary,
      orderedMembers: [primary],
      primarySlot: 0,
      spouseSideById,
      spouseArchIndexById,
      leftSpouseId: null,
      rightSpouseId: null,
      isTwoSpouse: false,
    };
  }

  if (spouses.length === 1) {
    spouseSideById.set(spouses[0].id, 'right');
    return {
      family,
      primary,
      orderedMembers: [primary, spouses[0]],
      primarySlot: 0,
      spouseSideById,
      spouseArchIndexById,
      leftSpouseId: null,
      rightSpouseId: spouses[0].id,
      isTwoSpouse: false,
    };
  }

  if (spouses.length === 2) {
    const { left, right } = orderFamilySpousesForTwo(spouses);
    spouseSideById.set(left.id, 'left');
    spouseSideById.set(right.id, 'right');
    return {
      family,
      primary,
      orderedMembers: [left, primary, right],
      primarySlot: 1,
      spouseSideById,
      spouseArchIndexById,
      leftSpouseId: left.id,
      rightSpouseId: right.id,
      isTwoSpouse: true,
    };
  }

  // Từ 3 vợ/chồng trở lên: xếp hết về bên phải (hoặc bên dưới ở cây ngang) theo thứ tự máy chủ trả
  spouseSideById.set(spouses[0].id, 'right');
  for (let i = 1; i < spouses.length; i++) {
    spouseSideById.set(spouses[i].id, 'arched');
    spouseArchIndexById.set(spouses[i].id, i - 1);
  }
  return {
    family,
    primary,
    orderedMembers: [primary, ...spouses],
    primarySlot: 0,
    spouseSideById,
    spouseArchIndexById,
    leftSpouseId: null,
    rightSpouseId: spouses[0].id,
    isTwoSpouse: false,
  };
}

function resolveChildSpouse(
  family: TreeFamilyUnit,
  child: TreeFamilyUnit,
): TreeMember | null {
  const spouses = family.members.slice(1);
  if (spouses.length === 0) return null;

  const parentIds = child.parentMemberIds;
  if (spouses.length === 1) {
    if (parentIds && parentIds.length > 0) {
      return parentIds.includes(spouses[0].id) ? spouses[0] : null;
    }
    return spouses[0];
  }

  if (!parentIds || parentIds.length === 0) return null;
  const matching = spouses.filter((s) => parentIds.includes(s.id));
  return matching.length === 1 ? matching[0] : null;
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
  const siblingGap = compact ? COMPACT_SIBLING_GAP : SIBLING_GAP;
  const rankSep = compact ? COMPACT_RANK_GAP : RANK_GAP;
  const isHorizontal = direction === 'LR';

  const crossItemSize = isHorizontal ? nodeHeight : nodeWidth;
  const mainItemSize = isHorizontal ? nodeWidth : nodeHeight;

  const families: TreeFamilyUnit[] = [];
  const planByFamilyId = new Map<string, OrderedFamilyPlan>();
  const childIdsByFamily = new Map<string, string[]>();
  const childMatchedSpouseId = new Map<string, string | null>();
  const twoSpouseBuckets = new Map<
    string,
    { left: string[]; mid: string[]; right: string[] }
  >();
  const visited = new Set<string>([root.id]);

  const rootPlan = planFamilyMembers(root);
  if (!rootPlan) {
    return { members: [], edges: [], nodeWidth, nodeHeight };
  }
  families.push(root);
  planByFamilyId.set(root.id, rootPlan);

  for (let fi = 0; fi < families.length; fi++) {
    const family = families[fi];
    const plan = planByFamilyId.get(family.id)!;

    if (!expandedIds.has(family.id)) continue;

    const rawChildren = childrenById[family.id] ?? [];
    const accepted: Array<{ child: TreeFamilyUnit; matchedSpouse: TreeMember | null; order: number }> = [];

    for (let ci = 0; ci < rawChildren.length; ci++) {
      const child = rawChildren[ci];
      if (visited.has(child.id)) continue;
      const childPlan = planFamilyMembers(child);
      if (!childPlan) continue;
      visited.add(child.id);
      planByFamilyId.set(child.id, childPlan);
      const matchedSpouse = resolveChildSpouse(family, child);
      accepted.push({ child, matchedSpouse, order: ci });
    }

    if (plan.isTwoSpouse && plan.leftSpouseId && plan.rightSpouseId) {
      const leftBucket: typeof accepted = [];
      const midBucket: typeof accepted = [];
      const rightBucket: typeof accepted = [];

      for (const item of accepted) {
        if (item.matchedSpouse?.id === plan.leftSpouseId) {
          leftBucket.push(item);
        } else if (item.matchedSpouse?.id === plan.rightSpouseId) {
          rightBucket.push(item);
        } else {
          midBucket.push(item);
        }
      }

      const ordered = [...leftBucket, ...midBucket, ...rightBucket];
      twoSpouseBuckets.set(family.id, {
        left: leftBucket.map((x) => x.child.id),
        mid: midBucket.map((x) => x.child.id),
        right: rightBucket.map((x) => x.child.id),
      });

      const acceptedIds: string[] = [];
      for (const item of ordered) {
        families.push(item.child);
        acceptedIds.push(item.child.id);
        childMatchedSpouseId.set(item.child.id, item.matchedSpouse?.id ?? null);
      }
      childIdsByFamily.set(family.id, acceptedIds);
    } else if (plan.orderedMembers.length > 3) {
      // Sắp con theo thứ tự phối ngẫu từ trái sang phải để hạn chế cắt đường
      const slotById = new Map(plan.orderedMembers.map((m, idx) => [m.id, idx]));
      accepted.sort((a, b) => {
        const sa = a.matchedSpouse ? (slotById.get(a.matchedSpouse.id) ?? 0) : 0;
        const sb = b.matchedSpouse ? (slotById.get(b.matchedSpouse.id) ?? 0) : 0;
        if (sa !== sb) return sa - sb;
        return a.order - b.order;
      });

      const acceptedIds: string[] = [];
      for (const item of accepted) {
        families.push(item.child);
        acceptedIds.push(item.child.id);
        childMatchedSpouseId.set(item.child.id, item.matchedSpouse?.id ?? null);
      }
      childIdsByFamily.set(family.id, acceptedIds);
    } else {
      const acceptedIds: string[] = [];
      for (const item of accepted) {
        families.push(item.child);
        acceptedIds.push(item.child.id);
        childMatchedSpouseId.set(item.child.id, item.matchedSpouse?.id ?? null);
      }
      childIdsByFamily.set(family.id, acceptedIds);
    }
  }

  const unitCrossSize = new Map<string, number>();
  const subtreeSpan = new Map<string, number>();
  const childrenTotalSpan = new Map<string, number>();
  const twoSpouseMeasure = new Map<
    string,
    { leftTotal: number; midTotal: number; rightTotal: number; leftHalf: number; rightHalf: number }
  >();

  for (const family of families) {
    const plan = planByFamilyId.get(family.id)!;
    unitCrossSize.set(
      family.id,
      getFamilySpan(plan.orderedMembers.length, crossItemSize, spouseGap),
    );
  }

  const sumBucket = (ids: string[]): number => {
    if (ids.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) total += siblingGap;
      total += subtreeSpan.get(ids[i]) ?? crossItemSize;
    }
    return total;
  };

  // Pass 1: đo kích thước nhánh con từ lá lên gốc.
  const measure = (familyId: string): number => {
    const unitSpan = unitCrossSize.get(familyId) ?? crossItemSize;
    const childIds = childIdsByFamily.get(familyId) ?? [];
    if (childIds.length === 0) {
      childrenTotalSpan.set(familyId, 0);
      subtreeSpan.set(familyId, unitSpan);
      return unitSpan;
    }

    for (const childId of childIds) {
      measure(childId);
    }

    const buckets = twoSpouseBuckets.get(familyId);
    const activeBuckets = buckets
      ? Number(buckets.left.length > 0) +
        Number(buckets.mid.length > 0) +
        Number(buckets.right.length > 0)
      : 0;

    if (buckets && activeBuckets >= 2) {
      const leftTotal = sumBucket(buckets.left);
      const midTotal = sumBucket(buckets.mid);
      const rightTotal = sumBucket(buckets.right);
      const halfUnit = unitSpan / 2;

      const leftHalf =
        midTotal > 0
          ? Math.max(halfUnit, midTotal / 2 + (leftTotal > 0 ? siblingGap + leftTotal : 0))
          : Math.max(halfUnit, leftTotal > 0 ? leftTotal + siblingGap / 2 : 0);
      const rightHalf =
        midTotal > 0
          ? Math.max(halfUnit, midTotal / 2 + (rightTotal > 0 ? siblingGap + rightTotal : 0))
          : Math.max(halfUnit, rightTotal > 0 ? rightTotal + siblingGap / 2 : 0);

      const span = leftHalf + rightHalf;
      twoSpouseMeasure.set(familyId, { leftTotal, midTotal, rightTotal, leftHalf, rightHalf });
      childrenTotalSpan.set(familyId, span);
      subtreeSpan.set(familyId, span);
      return span;
    }

    const total = sumBucket(childIds);
    childrenTotalSpan.set(familyId, total);
    const span = Math.max(unitSpan, total);
    subtreeSpan.set(familyId, span);
    return span;
  };

  measure(root.id);

  // Pass 2: đặt tọa độ từng hộ và nhóm con của từng cặp cha mẹ.
  const placement = new Map<string, { crossStart: number; mainPos: number }>();

  const placeList = (ids: string[], startCursor: number, depth: number) => {
    let cursor = startCursor;
    for (const childId of ids) {
      place(childId, cursor, depth);
      cursor += (subtreeSpan.get(childId) ?? crossItemSize) + siblingGap;
    }
  };

  const place = (familyId: string, crossStart: number, depth: number) => {
    const span = subtreeSpan.get(familyId) ?? crossItemSize;
    const unitSpan = unitCrossSize.get(familyId) ?? crossItemSize;
    const mainPos = depth * (mainItemSize + rankSep);
    const twoInfo = twoSpouseMeasure.get(familyId);
    const buckets = twoSpouseBuckets.get(familyId);

    if (twoInfo && buckets) {
      const primaryCenter = crossStart + twoInfo.leftHalf;
      placement.set(familyId, {
        crossStart: primaryCenter - unitSpan / 2,
        mainPos,
      });

      const leftSymbolCenter = primaryCenter - (crossItemSize / 2 + spouseGap / 2);
      const rightSymbolCenter = primaryCenter + (crossItemSize / 2 + spouseGap / 2);

      if (buckets.mid.length > 0) {
        const midStart = primaryCenter - twoInfo.midTotal / 2;
        placeList(buckets.mid, midStart, depth + 1);

        if (buckets.left.length > 0) {
          const maxLeftStart = midStart - siblingGap - twoInfo.leftTotal;
          const idealLeftStart = leftSymbolCenter - twoInfo.leftTotal / 2;
          const leftStart = Math.max(crossStart, Math.min(idealLeftStart, maxLeftStart));
          placeList(buckets.left, leftStart, depth + 1);
        }

        if (buckets.right.length > 0) {
          const minRightStart = midStart + twoInfo.midTotal + siblingGap;
          const maxRightStart = crossStart + span - twoInfo.rightTotal;
          const idealRightStart = rightSymbolCenter - twoInfo.rightTotal / 2;
          const rightStart = Math.min(maxRightStart, Math.max(idealRightStart, minRightStart));
          placeList(buckets.right, rightStart, depth + 1);
        }
      } else {
        if (buckets.left.length > 0) {
          const maxLeftStart = primaryCenter - siblingGap / 2 - twoInfo.leftTotal;
          const idealLeftStart = leftSymbolCenter - twoInfo.leftTotal / 2;
          const leftStart = Math.max(crossStart, Math.min(idealLeftStart, maxLeftStart));
          placeList(buckets.left, leftStart, depth + 1);
        }
        if (buckets.right.length > 0) {
          const minRightStart = primaryCenter + siblingGap / 2;
          const maxRightStart = crossStart + span - twoInfo.rightTotal;
          const idealRightStart = rightSymbolCenter - twoInfo.rightTotal / 2;
          const rightStart = Math.min(maxRightStart, Math.max(idealRightStart, minRightStart));
          placeList(buckets.right, rightStart, depth + 1);
        }
      }
      return;
    }

    const centerCross = crossStart + span / 2;
    placement.set(familyId, {
      crossStart: centerCross - unitSpan / 2,
      mainPos,
    });

    const childIds = childIdsByFamily.get(familyId) ?? [];
    if (childIds.length === 0) return;

    const totalChildren = childrenTotalSpan.get(familyId) ?? 0;
    placeList(childIds, centerCross - totalChildren / 2, depth + 1);
  };

  place(root.id, 0, 0);

  const rootPlacement = placement.get(root.id) ?? { crossStart: 0, mainPos: 0 };
  const memberPositionById = new Map<string, XYPosition>();

  const members: PositionedTreeMember[] = families.flatMap((family) => {
    const plan = planByFamilyId.get(family.id)!;
    const familyPos = placement.get(family.id) ?? { crossStart: 0, mainPos: 0 };
    const relativeCross = familyPos.crossStart - rootPlacement.crossStart;
    const relativeMain = familyPos.mainPos - rootPlacement.mainPos;
    const originalIndexById = new Map(family.members.map((m, idx) => [m.id, idx]));

    return plan.orderedMembers.map((member, slotIndex) => {
      const position: XYPosition = isHorizontal
        ? {
            x: relativeMain,
            y: relativeCross + slotIndex * (nodeHeight + spouseGap),
          }
        : {
            x: relativeCross + slotIndex * (nodeWidth + spouseGap),
            y: relativeMain,
          };
      memberPositionById.set(member.id, position);

      return {
        family,
        member,
        spouseIndex: originalIndexById.get(member.id) ?? slotIndex,
        slotIndex,
        hasNextSpouse: slotIndex < plan.orderedMembers.length - 1,
        hasLeftSpouse: !member.isSpouse && plan.leftSpouseId !== null,
        hasRightSpouse: !member.isSpouse && plan.rightSpouseId !== null,
        hasMultipleSpouses: family.members.length > 3,
        position,
      };
    });
  });

  // Pass 3: dựng cạnh vợ/chồng và cạnh con với tọa độ chính xác cho TreeEdges.
  const edges: Edge[] = [];
  const spouseSymbolPosByPair = new Map<string, { x: number; y: number }>();
  const avatarCenterY = compact ? nodeHeight / 2 : AVATAR_CENTER_Y;

  for (const family of families) {
    const plan = planByFamilyId.get(family.id)!;
    const primary = plan.primary;
    const primaryPos = memberPositionById.get(primary.id);
    if (!primaryPos) continue;

    const spouses = family.members.slice(1);
    for (let i = 0; i < spouses.length; i++) {
      const spouse = spouses[i];
      const spousePos = memberPositionById.get(spouse.id);
      if (!spousePos) continue;

      const side = plan.spouseSideById.get(spouse.id) ?? 'right';
      const status = maritalStatusOf(primary, spouse);
      const archIndex = plan.spouseArchIndexById.get(spouse.id) ?? 0;

      let startX = 0;
      let startY = 0;
      let endX = 0;
      let endY = 0;
      let symbolX = 0;
      let symbolY = 0;
      let archPos = 0;
      let sourceHandle = 'spouse-out';
      let targetHandle = 'spouse-in';

      if (isHorizontal) {
        const midX = primaryPos.x + nodeWidth / 2;
        if (side === 'left') {
          startX = midX;
          startY = primaryPos.y;
          endX = midX;
          endY = spousePos.y + nodeHeight;
          symbolX = midX;
          symbolY = spousePos.y + nodeHeight + spouseGap / 2;
          sourceHandle = 'spouse-left-out';
          targetHandle = 'spouse-right-in';
        } else if (side === 'right') {
          startX = midX;
          startY = primaryPos.y + nodeHeight;
          endX = midX;
          endY = spousePos.y;
          symbolX = midX;
          symbolY = primaryPos.y + nodeHeight + spouseGap / 2;
          sourceHandle = 'spouse-out';
          targetHandle = 'spouse-in';
        } else {
          startX = primaryPos.x;
          startY = primaryPos.y + nodeHeight * 0.75;
          archPos = primaryPos.x - (14 + Math.min(archIndex, 3) * 8);
          symbolX = midX;
          symbolY = spousePos.y - spouseGap / 2;
          endX = midX;
          endY = spousePos.y;
          sourceHandle = 'spouse-multi-out';
          targetHandle = 'spouse-multi-in';
        }
      } else {
        const midY = primaryPos.y + avatarCenterY;
        if (side === 'left') {
          startX = primaryPos.x;
          startY = midY;
          endX = spousePos.x + nodeWidth;
          endY = midY;
          symbolX = spousePos.x + nodeWidth + spouseGap / 2;
          symbolY = midY;
          sourceHandle = 'spouse-left-out';
          targetHandle = 'spouse-right-in';
        } else if (side === 'right') {
          startX = primaryPos.x + nodeWidth;
          startY = midY;
          endX = spousePos.x;
          endY = midY;
          symbolX = primaryPos.x + nodeWidth + spouseGap / 2;
          symbolY = midY;
          sourceHandle = 'spouse-out';
          targetHandle = 'spouse-in';
        } else {
          startX = primaryPos.x + nodeWidth * 0.75;
          startY = primaryPos.y;
          archPos = primaryPos.y - (14 + Math.min(archIndex, 3) * 8);
          symbolX = spousePos.x - spouseGap / 2;
          symbolY = midY;
          endX = spousePos.x;
          endY = midY;
          sourceHandle = 'spouse-multi-out';
          targetHandle = 'spouse-multi-in';
        }
      }

      spouseSymbolPosByPair.set(`${family.id}:${spouse.id}`, { x: symbolX, y: symbolY });

      const data: TreeSpouseEdgeData = {
        status,
        direction,
        arched: side === 'arched',
        archIndex,
        startX,
        startY,
        endX,
        endY,
        symbolX,
        symbolY,
        archPos,
      };

      edges.push({
        id: `spouse-${family.id}-${i}`,
        source: primary.id,
        sourceHandle,
        target: spouse.id,
        targetHandle,
        type: 'treeSpouse',
        className: `tr-edge-spouse tr-edge-spouse--${status}`,
        data,
      });
    }

    const acceptedChildren = childIdsByFamily.get(family.id) ?? [];
    const busPos = isHorizontal
      ? primaryPos.x + nodeWidth + Math.round(rankSep * 0.55)
      : primaryPos.y + nodeHeight + Math.round(rankSep * 0.55);

    for (const childId of acceptedChildren) {
      const childPlan = planByFamilyId.get(childId);
      if (!childPlan) continue;
      const childPrimary = childPlan.primary;
      const childPos = memberPositionById.get(childPrimary.id);
      if (!childPos) continue;

      const matchedSpouseId = childMatchedSpouseId.get(childId) ?? null;
      const symbolPos = matchedSpouseId
        ? spouseSymbolPosByPair.get(`${family.id}:${matchedSpouseId}`)
        : undefined;

      const originX = symbolPos
        ? isHorizontal
          ? symbolPos.x + SYMBOL_RADIUS
          : symbolPos.x
        : isHorizontal
          ? primaryPos.x + nodeWidth
          : primaryPos.x + nodeWidth / 2;
      const originY = symbolPos
        ? isHorizontal
          ? symbolPos.y
          : symbolPos.y + SYMBOL_RADIUS
        : isHorizontal
          ? primaryPos.y + nodeHeight / 2
          : primaryPos.y + nodeHeight;

      const targetX = isHorizontal ? childPos.x : childPos.x + nodeWidth / 2;
      const targetY = isHorizontal ? childPos.y + nodeHeight / 2 : childPos.y;
      const edgeSourceId = matchedSpouseId ?? primary.id;

      const data: TreeChildEdgeData = {
        direction,
        originX,
        originY,
        targetX,
        targetY,
        busPos,
        originKey: `${family.id}:${matchedSpouseId ?? 'primary'}`,
      };

      edges.push({
        id: `child-${family.id}-${childId}`,
        source: edgeSourceId,
        sourceHandle: 'descendants',
        target: childPrimary.id,
        targetHandle: 'parent',
        type: 'treeChild',
        className: 'tr-edge-child',
        data,
      });
    }
  }

  return { members, edges, nodeWidth, nodeHeight };
}
