import type { Translate } from '../../lib/i18n/server-messages';
import { normalizeSearchText as normalizeText } from '../../lib/text';
import type { TreeBranchSummary, TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import type { MaritalSymbolKind } from './TreeSymbols';

export type BranchTone = 0 | 1 | 2 | 3;

const defaultTranslate: Translate = (text, params) => {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
  );
};

export function normalizeSearchText(value: string): string {
  return normalizeText(value);
}

export function findFamilyPath(
  root: TreeFamilyUnit,
  targetId: string,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
): TreeFamilyUnit[] | null {
  if (root.id === targetId) return [root];
  const visited = new Set<string>([root.id]);
  const stack: Array<{ unit: TreeFamilyUnit; path: TreeFamilyUnit[] }> = [
    { unit: root, path: [root] },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const children = childrenById[current.unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const nextPath = [...current.path, child];
      if (child.id === targetId) return nextPath;
      stack.push({ unit: child, path: nextPath });
    }
  }
  return null;
}

export function findFamilyPathByMemberId(
  root: TreeFamilyUnit,
  memberId: string,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
): TreeFamilyUnit[] | null {
  if (root.members.some((m) => m.id === memberId)) return [root];
  const visited = new Set<string>([root.id]);
  const stack: Array<{ unit: TreeFamilyUnit; path: TreeFamilyUnit[] }> = [
    { unit: root, path: [root] },
  ];

  while (stack.length > 0) {
    const current = stack.pop()!;
    const children = childrenById[current.unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      const nextPath = [...current.path, child];
      if (child.members.some((m) => m.id === memberId)) return nextPath;
      stack.push({ unit: child, path: nextPath });
    }
  }
  return null;
}

/** Mọi người từ một gốc xuống tối đa `depth` đời, mỗi hộ chỉ tính một lần. */
export function collectTreeMembers(
  root: TreeFamilyUnit | null,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  depth: number,
): TreeMember[] {
  if (!root) return [];
  const visited = new Set<string>([root.id]);
  const queue: { unit: TreeFamilyUnit; level: number }[] = [{ unit: root, level: 1 }];
  const members: TreeMember[] = [];
  for (const { unit, level } of queue) {
    members.push(...unit.members);
    if (level >= depth) continue;
    for (const child of childrenById[unit.id] ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      queue.push({ unit: child, level: level + 1 });
    }
  }
  return members;
}

export function matchMembersByName(
  members: readonly TreeMember[],
  normalizedSearch: string,
  limit = 8,
): TreeMember[] {
  if (!normalizedSearch) return [];
  const results: TreeMember[] = [];
  for (const member of members) {
    if (!normalizeSearchText(member.displayName).includes(normalizedSearch)) continue;
    results.push(member);
    if (results.length >= limit) break;
  }
  return results;
}

export function findDeepestExpandedIds(
  root: TreeFamilyUnit,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
  expandedIds: ReadonlySet<string>,
): string[] {
  if (!expandedIds.has(root.id)) return [];

  const visited = new Set<string>([root.id]);
  const queue: Array<{ unit: TreeFamilyUnit; depth: number }> = [{ unit: root, depth: 0 }];
  let maxDepth = 0;
  let deepestIds: string[] = [root.id];

  while (queue.length > 0) {
    const { unit, depth } = queue.shift()!;
    if (!expandedIds.has(unit.id)) continue;

    if (depth > maxDepth) {
      maxDepth = depth;
      deepestIds = [unit.id];
    } else if (depth === maxDepth && !deepestIds.includes(unit.id)) {
      deepestIds.push(unit.id);
    }

    const children = childrenById[unit.id] ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      if (expandedIds.has(child.id)) {
        queue.push({ unit: child, depth: depth + 1 });
      }
    }
  }

  return deepestIds;
}

export function formatMemberLifespan(
  member: TreeMember,
  t: Translate = defaultTranslate,
  options?: { isSelf?: boolean },
): string | null {
  if (member.isAnonymous) return null;

  if (options?.isSelf && member.status !== 'DECEASED') {
    return member.birthYear != null
      ? t('Bạn, sinh {year}', { year: member.birthYear })
      : t('Bạn');
  }

  if (member.status === 'DECEASED') {
    const hasBirth = member.birthYear != null;
    const hasDeath = member.deathYear != null;
    if (!hasBirth && !hasDeath) return null;
    const lunar = member.deathCalendar === 'LUNAR' ? ` ${t('(ÂL)')}` : '';
    if (hasBirth && hasDeath) {
      return `${member.birthYear}–${member.deathYear}${lunar}`;
    }
    if (hasDeath) {
      return `? – ${member.deathYear}${lunar}`;
    }
    return `${member.birthYear} – ?${lunar}`;
  }

  return member.birthYear != null ? t('Sinh {year}', { year: member.birthYear }) : null;
}

export function maritalStatusOf(primary: TreeMember, spouse: TreeMember): MaritalSymbolKind {
  if (spouse.isDivorced) return 'divorced';
  if (primary.status === 'DECEASED' || spouse.status === 'DECEASED') return 'widowed';
  if (primary.isAnonymous || spouse.isAnonymous) return 'married';
  return 'married';
}

export function isSingleEligible(
  member: TreeMember,
  family: TreeFamilyUnit,
  currentYear: number = new Date().getFullYear(),
): boolean {
  if (member.status !== 'ALIVE') return false;
  if (member.isAnonymous) return false;
  if (member.isSpouse) return false;
  if (family.members.length !== 1) return false;
  // Đã có con mà chưa ghi vợ hoặc chồng: không đoán tình trạng hôn nhân.
  if (family.childCount > 0) return false;
  if (member.birthYear != null && currentYear - member.birthYear < 18) return false;
  return true;
}

export function branchToneOf(
  branchId: string | null | undefined,
  branches: readonly Pick<TreeBranchSummary, 'id'>[],
): BranchTone {
  if (!branchId) return 0;
  const index = branches.findIndex((b) => b.id === branchId);
  if (index < 0) return 0;
  return ((index % 3) + 1) as BranchTone;
}

export function shortName(fullName: string): string {
  const cleaned = fullName.trim();
  if (!cleaned) return '';
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return words.join(' ');
  return words.slice(-2).join(' ');
}

export function orderFamilySpousesForTwo(
  spouses: readonly TreeMember[],
): { left: TreeMember; right: TreeMember } {
  const first = spouses[0];
  const second = spouses[1];
  if (second.isDivorced && !first.isDivorced) {
    return { left: second, right: first };
  }
  return { left: first, right: second };
}

function formatPartnerRelationText(
  status: MaritalSymbolKind,
  partner: TreeMember,
  t: Translate,
): string {
  if (partner.isAnonymous) {
    if (status === 'divorced') return t('đã ly hôn');
    if (status === 'widowed') return t('vợ hoặc chồng đã mất');
    return t('đang kết hôn');
  }
  if (status === 'divorced') {
    return t('đã ly hôn với {name}', { name: partner.displayName });
  }
  if (status === 'widowed') {
    return t('vợ hoặc chồng đã mất ({name})', { name: partner.displayName });
  }
  return t('đang kết hôn với {name}', { name: partner.displayName });
}

export function buildMemberAriaLabel(params: {
  member: TreeMember;
  family: TreeFamilyUnit;
  isSelf?: boolean;
  isBranchHead?: boolean;
  currentYear?: number;
  t?: Translate;
}): string {
  const {
    member,
    family,
    isSelf = false,
    isBranchHead = false,
    currentYear = new Date().getFullYear(),
    t = defaultTranslate,
  } = params;

  const parts: string[] = [member.isAnonymous ? t('Khuyết danh') : member.displayName];

  if (isSelf) {
    parts.push(t('Bạn'));
  }
  if (member.generation != null) {
    parts.push(t('đời {generation}', { generation: member.generation }));
  }
  if (!member.isAnonymous && member.branchName) {
    parts.push(member.branchName);
  }
  if (isBranchHead) {
    parts.push(t('Trưởng chi'));
  }
  if (!member.isAnonymous) {
    parts.push(member.status === 'DECEASED' ? t('đã mất') : t('còn sống'));
  }

  const primary = family.members[0];
  const spouses = family.members.slice(1);

  if (!member.isSpouse) {
    if (spouses.length > 0) {
      const orderedSpouses =
        spouses.length === 2
          ? (() => {
              const pair = orderFamilySpousesForTwo(spouses);
              return [pair.left, pair.right];
            })()
          : spouses;
      for (const spouse of orderedSpouses) {
        const st = maritalStatusOf(member, spouse);
        parts.push(formatPartnerRelationText(st, spouse, t));
      }
    } else if (isSingleEligible(member, family, currentYear)) {
      parts.push(t('chưa kết hôn'));
    }
  } else if (primary) {
    const st = maritalStatusOf(primary, member);
    parts.push(formatPartnerRelationText(st, primary, t));
  }

  return parts.join(', ');
}
