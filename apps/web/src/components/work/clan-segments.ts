import type { BranchView } from '../../lib/genealogy-api';
import type { Translate } from '../../lib/i18n/server-messages';

const MAX_BRANCHES = 5;

export interface ClanSegment {
  key: string;
  name: string;
  count: number;
  color: 1 | 2 | 3 | 4 | 5 | 'rest' | 'none';
}

/** Năm chi đầu, phần còn lại gộp chung, người chưa vào chi nào tách riêng. */
export function clanSegments(
  t: Translate,
  branches: readonly BranchView[],
  total: number,
): ClanSegment[] {
  const filled = branches.filter((branch) => branch.memberCount > 0);
  const shown = filled.slice(0, MAX_BRANCHES);
  const sum = (list: readonly BranchView[]) =>
    list.reduce((value, branch) => value + branch.memberCount, 0);
  const rest = sum(filled.slice(MAX_BRANCHES));
  const none = Math.max(0, total - sum(filled));
  return [
    ...shown.map((branch, index) => ({
      key: branch.id,
      name: branch.name,
      count: branch.memberCount,
      color: (index + 1) as ClanSegment['color'],
    })),
    ...(rest > 0
      ? [{ key: 'rest', name: t('Chi khác'), count: rest, color: 'rest' as const }]
      : []),
    ...(none > 0
      ? [{ key: 'none', name: t('Chưa thuộc chi'), count: none, color: 'none' as const }]
      : []),
  ];
}
