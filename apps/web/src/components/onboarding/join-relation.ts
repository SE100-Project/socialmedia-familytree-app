import { JOIN_RELATION_LABELS, type JoinRequestRecord } from '../../lib/genealogy-api';
import type { Translate } from '../../lib/i18n/server-messages';

export type JoinRelationSource = Pick<
  JoinRequestRecord,
  'kind' | 'relationKind' | 'relativeName' | 'declaredRelation'
>;

export function joinRelationText(t: Translate, request: JoinRelationSource): string | null {
  const { relationKind, relativeName, declaredRelation } = request;
  if (relationKind === 'CHILD_OF' || relationKind === 'PARENT_OF' || relationKind === 'SPOUSE_OF') {
    const target = relativeName?.trim() || t('người thân này');
    return `${t(JOIN_RELATION_LABELS[relationKind])} ${target}`;
  }
  const trimmed = declaredRelation?.trim() ?? '';
  return trimmed ? trimmed : null;
}
