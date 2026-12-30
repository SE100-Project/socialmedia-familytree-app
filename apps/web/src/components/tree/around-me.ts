import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { FULL_TURN, withSideGap, type Sector } from './ring-geometry';
import { maritalStatusOf } from './tree-model';
import type { MaritalSymbolKind } from './TreeSymbols';

export const AROUND_INNER_LIMIT = 8;
export const AROUND_OUTER_LIMIT = 10;
export const AROUND_RADIUS = 177;
export const AROUND_CENTER_RADIUS = 50;

type ChildrenMap = Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>;

export interface AroundPerson {
  member: TreeMember;
  family: TreeFamilyUnit;
  /** Khóa dịch của danh xưng, null khi tâm không phải là mình. */
  title: string | null;
  /** Viền hôn nhân, null khi không vẽ. */
  marital: MaritalSymbolKind | null;
}

export interface AroundResult {
  center: AroundPerson;
  inner: AroundPerson[];
  outer: AroundPerson[];
  /** Số người không đủ chỗ ở mỗi vòng. */
  innerRest: number;
  outerRest: number;
}

export interface TreeIndex {
  unitById: Map<string, TreeFamilyUnit>;
  unitByMemberId: Map<string, TreeFamilyUnit>;
  parentUnitById: Map<string, TreeFamilyUnit>;
  childrenById: ChildrenMap;
}

export function buildTreeIndex(root: TreeFamilyUnit, childrenById: ChildrenMap): TreeIndex {
  const unitById = new Map<string, TreeFamilyUnit>([[root.id, root]]);
  const unitByMemberId = new Map<string, TreeFamilyUnit>();
  const parentUnitById = new Map<string, TreeFamilyUnit>();
  const queue = [root];
  for (const unit of queue) {
    for (const member of unit.members) {
      if (!unitByMemberId.has(member.id)) unitByMemberId.set(member.id, unit);
    }
    for (const child of childrenById[unit.id] ?? []) {
      if (unitById.has(child.id)) continue;
      unitById.set(child.id, child);
      parentUnitById.set(child.id, unit);
      queue.push(child);
    }
  }
  return { unitById, unitByMemberId, parentUnitById, childrenById };
}

type AgeOrder = 'older' | 'younger' | 'unknown';

/** So năm sinh của `a` với `b`; thiếu năm hoặc bằng nhau thì coi như không rõ. */
function ageOrder(a: TreeMember, b: TreeMember): AgeOrder {
  if (a.birthYear == null || b.birthYear == null || a.birthYear === b.birthYear) return 'unknown';
  return a.birthYear < b.birthYear ? 'older' : 'younger';
}

function byGender(member: TreeMember, male: string, female: string, unknown: string): string {
  if (member.gender === 'MALE') return male;
  if (member.gender === 'FEMALE') return female;
  return unknown;
}

function siblingTitle(sibling: TreeMember, me: TreeMember): string {
  const order = ageOrder(sibling, me);
  if (order === 'younger') return 'Em';
  if (order === 'older') return byGender(sibling, 'Anh', 'Chị', 'Anh chị em');
  return byGender(sibling, 'Anh em', 'Chị em', 'Anh chị em');
}

function auntUncleTitle(person: TreeMember, parent: TreeMember): string {
  const order = ageOrder(person, parent);
  if (order === 'older') return 'Bác';
  const viaMother = parent.gender === 'FEMALE';
  if (order === 'younger') {
    return viaMother
      ? byGender(person, 'Cậu', 'Dì', 'Cậu hoặc dì')
      : byGender(person, 'Chú', 'Cô', 'Cô hoặc chú');
  }
  return viaMother
    ? byGender(person, 'Bác hoặc cậu', 'Bác hoặc dì', 'Cậu hoặc dì')
    : byGender(person, 'Bác hoặc chú', 'Bác hoặc cô', 'Cô hoặc chú');
}

function cousinTitle(cousin: TreeMember, auntUncle: TreeMember, parent: TreeMember): string {
  const order = ageOrder(auntUncle, parent);
  if (order === 'younger') return 'Em họ';
  if (order === 'older') return byGender(cousin, 'Anh họ', 'Chị họ', 'Anh em họ');
  return 'Anh em họ';
}

function parentsIn(unit: TreeFamilyUnit, parentUnit: TreeFamilyUnit | undefined): TreeMember[] {
  if (!parentUnit) return [];
  const ids = unit.parentMemberIds;
  if (ids && ids.length > 0) {
    const matched = parentUnit.members.filter((m) => ids.includes(m.id));
    if (matched.length > 0) return matched;
  }
  // Thiếu parentMemberIds: chủ hộ, thêm vợ hoặc chồng khi chỉ có một người.
  return parentUnit.members.length <= 2 ? [...parentUnit.members] : parentUnit.members.slice(0, 1);
}

/** Bỏ hộ không có thành viên nào, vì mọi chỗ dưới đây lấy `members[0]` làm người đại diện. */
function childUnitsOf(childrenById: ChildrenMap, unitId: string): TreeFamilyUnit[] {
  return (childrenById[unitId] ?? []).filter((c) => c.members.length > 0);
}

function isChildOf(child: TreeFamilyUnit, parentId: string): boolean {
  const ids = child.parentMemberIds;
  return !ids || ids.length === 0 || ids.includes(parentId);
}

interface CutList {
  shown: AroundPerson[];
  rest: number;
}

/**
 * Xếp vòng theo chiều kim đồng hồ: nhóm trên ở đỉnh, nhóm dưới ở đáy, hai bên là hai nhóm còn lại.
 * Quá chỗ thì chỉ bớt ở hai bên, không bớt bố mẹ hay vợ chồng.
 */
function arrange(
  top: AroundPerson[],
  rightGroup: AroundPerson[],
  bottom: AroundPerson[],
  leftGroup: AroundPerson[],
  limit: number,
): CutList {
  const sideCount = rightGroup.length + leftGroup.length;
  const free = Math.max(0, limit - top.length - bottom.length);
  let right = rightGroup;
  let left = leftGroup;
  if (sideCount > free) {
    const slots = Math.max(0, free - 1);
    const keepRight = Math.min(
      rightGroup.length,
      Math.max(Math.ceil(slots / 2), slots - leftGroup.length),
    );
    right = rightGroup.slice(0, keepRight);
    left = leftGroup.slice(0, slots - keepRight);
  }
  const sides = [...right, ...left];
  const half = Math.ceil(sides.length / 2);
  return {
    shown: [...top, ...sides.slice(0, half), ...bottom, ...sides.slice(half)],
    rest: sideCount - sides.length,
  };
}

export function buildAroundMe(
  index: TreeIndex,
  centerId: string,
  viewerId: string | null,
): AroundResult | null {
  const unit = index.unitByMemberId.get(centerId);
  const center = unit?.members.find((m) => m.id === centerId);
  const primary = unit?.members[0];
  if (!unit || !center || !primary) return null;

  const isMe = viewerId !== null && centerId === viewerId;
  const inLaw = center.id !== primary.id;
  const named = (title: string) => (isMe ? title : null);
  const shown = new Set<string>([center.id]);

  const person = (
    member: TreeMember,
    family: TreeFamilyUnit,
    title: string,
    withRim = true,
  ): AroundPerson | null => {
    if (shown.has(member.id)) return null;
    shown.add(member.id);
    const partner = family.members.slice(1).find((m) => !m.isDivorced);
    const marital =
      withRim && partner && member.id === family.members[0]?.id
        ? maritalStatusOf(member, partner)
        : null;
    return { member, family, title: member.isAnonymous ? null : named(title), marital };
  };
  const keep = (list: (AroundPerson | null)[]) => list.filter((p): p is AroundPerson => p !== null);

  const parentUnit = index.parentUnitById.get(unit.id);
  const parents = parentsIn(unit, parentUnit);
  const childUnits = childUnitsOf(index.childrenById, unit.id).filter((c) =>
    isChildOf(c, center.id),
  );
  const childTitle = (m: TreeMember) => byGender(m, 'Con trai', 'Con gái', 'Người con');

  // Vợ chồng: người đã ly hôn không vào vòng.
  const partners = (inLaw ? [primary] : unit.members.slice(1)).filter((m) =>
    inLaw ? !center.isDivorced : !m.isDivorced,
  );
  const spouseCells = keep(
    partners.map((m) => {
      const cell = person(m, unit, byGender(m, 'Chồng', 'Vợ', 'Vợ hoặc chồng'), false);
      return cell && { ...cell, marital: maritalStatusOf(primary, inLaw ? center : m) };
    }),
  );
  const childCells = keep(childUnits.map((c) => person(c.members[0], c, childTitle(c.members[0]))));
  const grandchildCells = () =>
    keep(
      childUnits.flatMap((c) =>
        childUnitsOf(index.childrenById, c.id).map((g) => person(g.members[0], g, 'Cháu')),
      ),
    );

  let inner: CutList;
  let outer: CutList;

  if (inLaw) {
    const husbandSide = primary.gender !== 'FEMALE';
    const parentInLaw = (m: TreeMember) =>
      husbandSide
        ? byGender(m, 'Bố chồng', 'Mẹ chồng', 'Bố hoặc mẹ')
        : byGender(m, 'Bố vợ', 'Mẹ vợ', 'Bố hoặc mẹ');
    inner = arrange([], childCells, spouseCells, [], AROUND_INNER_LIMIT);
    outer = arrange(
      parentUnit ? keep(parents.map((m) => person(m, parentUnit, parentInLaw(m), false))) : [],
      grandchildCells(),
      [],
      [],
      AROUND_OUTER_LIMIT,
    );
  } else {
    const parentCells = parentUnit
      ? keep(
          parents.map((m) => person(m, parentUnit, byGender(m, 'Bố', 'Mẹ', 'Bố hoặc mẹ'), false)),
        )
      : [];
    const siblingUnits = parentUnit
      ? childUnitsOf(index.childrenById, parentUnit.id).filter((s) => s.id !== unit.id)
      : [];
    const siblingCells = keep(
      siblingUnits.map((s) => person(s.members[0], s, siblingTitle(s.members[0], center))),
    );
    inner = arrange(parentCells, siblingCells, spouseCells, childCells, AROUND_INNER_LIMIT);

    const clanParent = parentUnit?.members[0];
    const grandUnit = parentUnit ? index.parentUnitById.get(parentUnit.id) : undefined;
    const viaMother = clanParent?.gender === 'FEMALE';
    const grandparents = grandUnit
      ? keep(
          parentsIn(parentUnit!, grandUnit).map((m) =>
            person(
              m,
              grandUnit,
              viaMother
                ? byGender(m, 'Ông ngoại', 'Bà ngoại', 'Ông hoặc bà')
                : byGender(m, 'Ông', 'Bà', 'Ông hoặc bà'),
              false,
            ),
          ),
        )
      : [];
    const auntUncleUnits =
      grandUnit && parentUnit
        ? childUnitsOf(index.childrenById, grandUnit.id).filter((a) => a.id !== parentUnit.id)
        : [];
    const auntsUncles = clanParent
      ? keep(
          auntUncleUnits.map((a) =>
            person(a.members[0], a, auntUncleTitle(a.members[0], clanParent)),
          ),
        )
      : [];
    const cousins = clanParent
      ? keep(
          auntUncleUnits.flatMap((a) =>
            childUnitsOf(index.childrenById, a.id).map((c) =>
              person(c.members[0], c, cousinTitle(c.members[0], a.members[0], clanParent)),
            ),
          ),
        )
      : [];
    const niblings = keep(
      siblingUnits.flatMap((s) =>
        childUnitsOf(index.childrenById, s.id).map((n) => person(n.members[0], n, 'Cháu ruột')),
      ),
    );
    outer = arrange(
      grandparents,
      [...auntsUncles, ...cousins],
      [],
      [...niblings, ...grandchildCells()],
      AROUND_OUTER_LIMIT,
    );
  }

  return {
    center: { member: center, family: unit, title: isMe ? 'Bạn' : null, marital: null },
    inner: inner.shown,
    outer: outer.shown,
    innerRest: inner.rest,
    outerRest: outer.rest,
  };
}

const INNER_BAND = { inner: 62, outer: 113 };
const OUTER_BAND = { inner: 118, outer: AROUND_RADIUS };
export const AROUND_RIM = 6;
const AROUND_RIM_GAP = 3;

/**
 * Chia đều một vòng, xoay để nhóm đứng đầu danh sách (bố mẹ, ông bà) nằm giữa đỉnh.
 * Vòng trong trống thì vòng ngoài giữ nguyên chỗ.
 */
export function aroundSectors(count: number, topCount: number, band: 'inner' | 'outer'): Sector[] {
  if (count === 0) return [];
  const { inner, outer } = band === 'inner' ? INNER_BAND : OUTER_BAND;
  const step = FULL_TURN / count;
  const offset = (-Math.max(1, topCount) * step) / 2;
  return Array.from({ length: count }, (_, i) =>
    withSideGap(
      { start: offset + i * step, end: offset + (i + 1) * step, inner, outer },
      count === 1 ? 0 : 5,
    ),
  );
}

export function rimmedSector(sector: Sector): Sector {
  return { ...sector, outer: sector.outer - AROUND_RIM - AROUND_RIM_GAP };
}

export function countTop(people: readonly AroundPerson[], centerFamily: TreeFamilyUnit): number {
  // Người đứng đầu danh sách cùng một hộ với nhau là nhóm trên (bố mẹ hoặc ông bà).
  const first = people[0];
  if (!first || first.family.id === centerFamily.id) return 1;
  return people.filter((p) => p.family.id === first.family.id).length;
}
