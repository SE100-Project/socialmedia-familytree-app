import type { TreeBranchSummary, TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { FULL_TURN, placeLabel, withSideGap, type PlacedLabel, type Sector } from './ring-geometry';
import { branchToneOf, maritalStatusOf, shortName, type BranchTone } from './tree-model';
import type { MaritalSymbolKind } from './TreeSymbols';

export const RING_DEPTH = 5;
export const RING_RADIUS = 394;
export const RING_VIEW_HALF = 402;

const RING_GAP = 9;
const SPOUSE_RIM = 7;
const SPOUSE_RIM_GAP = 3;
const CELL_GAP = 2;
/** Bán kính ô gốc theo số vòng bên ngoài: cây ít đời thì ô gốc to lên để hình vẫn đầy khung. */
const CENTER_RADIUS = [RING_RADIUS * 0.45, 150, 104, 80, 66] as const;

export interface RingSpouseArc {
  member: TreeMember;
  status: MaritalSymbolKind;
  start: number;
  end: number;
  radius: number;
}

export interface RingCell {
  family: TreeFamilyUnit;
  member: TreeMember;
  /** 0 là tâm, 1 đến 4 là các vòng. */
  level: number;
  parentFamilyId: string | null;
  childFamilyIds: string[];
  sector: Sector;
  tone: BranchTone;
  spouses: RingSpouseArc[];
  /** Có con mà vòng không vẽ tới. */
  hasMore: boolean;
}

export interface RingLayout {
  cells: RingCell[];
  cellById: Map<string, RingCell>;
  /** Số vòng quanh tâm (0 đến 4). */
  ringCount: number;
  bands: { inner: number; outer: number }[];
}

export function ringBands(ringCount: number): { inner: number; outer: number }[] {
  if (ringCount <= 0) return [];
  const first = CENTER_RADIUS[Math.min(ringCount, CENTER_RADIUS.length - 1)] + 12;
  const thickness = (RING_RADIUS - first - RING_GAP * (ringCount - 1)) / ringCount;
  return Array.from({ length: ringCount }, (_, i) => {
    const inner = first + i * (thickness + RING_GAP);
    return { inner, outer: inner + thickness };
  });
}

export function layoutRing(
  root: TreeFamilyUnit,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  branches: readonly TreeBranchSummary[],
  depth = RING_DEPTH,
): RingLayout {
  // Lượt 1: gom hộ theo vòng, mỗi hộ chỉ vào một lần kể cả khi dữ liệu có chu trình.
  const visited = new Set<string>([root.id]);
  const order: { family: TreeFamilyUnit; level: number; parentId: string | null }[] = [
    { family: root, level: 0, parentId: null },
  ];
  const childIds = new Map<string, string[]>();
  for (let i = 0; i < order.length; i++) {
    const { family, level } = order[i];
    const ids: string[] = [];
    if (level < depth - 1) {
      for (const child of childrenById[family.id] ?? []) {
        if (visited.has(child.id) || !child.members[0]) continue;
        visited.add(child.id);
        ids.push(child.id);
        order.push({ family: child, level: level + 1, parentId: family.id });
      }
    }
    childIds.set(family.id, ids);
  }

  // Lượt 2: đếm lá từ ngoài vào.
  const leaves = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const { family } = order[i];
    const total = (childIds.get(family.id) ?? []).reduce(
      (sum, id) => sum + (leaves.get(id) ?? 1),
      0,
    );
    leaves.set(family.id, Math.max(1, total));
  }

  const ringCount = order.reduce((max, item) => Math.max(max, item.level), 0);
  const bands = ringBands(ringCount);
  const angleById = new Map<string, { start: number; end: number }>([
    [root.id, { start: 0, end: FULL_TURN }],
  ]);
  const cells: RingCell[] = [];

  for (const { family, level, parentId } of order) {
    const angle = angleById.get(family.id)!;
    const ids = childIds.get(family.id) ?? [];
    const total = leaves.get(family.id) ?? 1;
    let cursor = angle.start;
    ids.forEach((id, index) => {
      const share = ((angle.end - angle.start) * (leaves.get(id) ?? 1)) / total;
      const end = index === ids.length - 1 ? angle.end : cursor + share;
      angleById.set(id, { start: cursor, end });
      cursor = end;
    });

    const member = family.members[0];
    if (!member) continue;
    const spouseMembers = sortByFirstChild(family.members.slice(1), childrenById[family.id] ?? []);
    let sector: Sector;
    let spouses: RingSpouseArc[] = [];

    if (level === 0) {
      sector = { start: 0, end: FULL_TURN, inner: 0, outer: CENTER_RADIUS[Math.min(ringCount, 4)] };
    } else {
      const band = bands[level - 1];
      const rim = spouseMembers.length > 0 ? SPOUSE_RIM + SPOUSE_RIM_GAP : 0;
      sector = withSideGap({ ...angle, inner: band.inner, outer: band.outer - rim }, CELL_GAP);
      const span = (sector.end - sector.start) / Math.max(1, spouseMembers.length);
      const radius = band.outer - SPOUSE_RIM / 2;
      const arcGap = spouseMembers.length > 1 ? Math.min(CELL_GAP / 2 / radius, span * 0.15) : 0;
      spouses = spouseMembers.map((spouse, index) => ({
        member: spouse,
        status: maritalStatusOf(member, spouse),
        start: sector.start + index * span + (index > 0 ? arcGap : 0),
        end: sector.start + (index + 1) * span - (index < spouseMembers.length - 1 ? arcGap : 0),
        radius,
      }));
    }

    cells.push({
      family,
      member,
      level,
      parentFamilyId: parentId,
      childFamilyIds: ids,
      sector,
      tone: branchToneOf(member.branchId, branches),
      spouses,
      hasMore: level === depth - 1 && family.childCount > 0,
    });
  }

  return { cells, cellById: new Map(cells.map((c) => [c.family.id, c])), ringCount, bands };
}

/** Cung của mỗi người vợ hoặc chồng nằm dưới con của người đó; chưa có con thì xếp cuối. */
function sortByFirstChild(
  spouses: readonly TreeMember[],
  children: readonly TreeFamilyUnit[],
): TreeMember[] {
  const rank = (spouse: TreeMember) => {
    const index = children.findIndex((child) => child.parentMemberIds?.includes(spouse.id));
    return index < 0 ? children.length : index;
  };
  return [...spouses].sort((a, b) => rank(a) - rank(b));
}

export function lastWord(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words[words.length - 1] ?? '';
}

/** Chữ trong ô: hai từ cuối của tên, tách dòng hoặc rút còn một từ khi ô hẹp, quá hẹp thì bỏ. */
export function ringCellLabel(
  cell: RingCell,
  fontSize: number,
  text: { you: string; anonymous: string; isSelf: boolean },
): PlacedLabel | null {
  const sector: Sector =
    cell.spouses.length > 0 ? { ...cell.sector, outer: cell.sector.outer - 3 } : cell.sector;
  const name = cell.member.isAnonymous ? text.anonymous : shortName(cell.member.displayName);
  const full = [[name], name.split(/\s+/)];
  const short = cell.member.isAnonymous ? [] : [[lastWord(name)]];
  if (text.isSelf) {
    const withYou = (lines: string[]) => ({ lines: [...lines, text.you] });
    return placeLabel(
      sector,
      [full.map(withYou), short.map(withYou), [{ lines: [text.you] }]],
      fontSize,
    );
  }
  const deceased = !cell.member.isAnonymous && cell.member.status === 'DECEASED';
  const plain = (list: string[][]) => list.map((lines) => ({ lines }));
  const candle = (list: string[][]) =>
    deceased ? list.map((lines) => ({ lines, withIcon: true })) : [];
  return placeLabel(sector, [candle(full), plain(full), candle(short), plain(short)], fontSize);
}
