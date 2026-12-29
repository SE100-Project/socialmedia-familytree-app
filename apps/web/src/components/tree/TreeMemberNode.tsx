import { Handle, Position, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import { ChevronDown, ChevronUp, Focus } from 'lucide-react';
import { memo } from 'react';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary, TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import type {
  FamilyTreeLayoutResult,
  TreeLayoutDirection,
} from '../../pages/genealogy/family-tree-layout';
import { Avatar, Spinner } from '../ui';
import {
  branchToneOf,
  buildMemberAriaLabel,
  formatMemberLifespan,
  isSingleEligible,
  normalizeSearchText,
  type BranchTone,
} from './tree-model';
import { TreeSymbol } from './TreeSymbols';
import type { BranchStatus } from './use-family-tree';

export interface TreeMemberCardProps {
  member: TreeMember;
  branchTone: BranchTone;
  isSelf?: boolean;
  isBranchHead?: boolean;
  isSingle?: boolean;
  selected?: boolean;
  dimmed?: boolean;
  showPortrait?: boolean;
  compactCard?: boolean;
  semanticCompact?: boolean;
  staticCard?: boolean;
  ariaLabel?: string;
  onSelect?: () => void;
}

export function TreeMemberCard({
  member,
  branchTone,
  isSelf = false,
  isBranchHead = false,
  isSingle = false,
  selected = false,
  dimmed = false,
  showPortrait = true,
  compactCard = false,
  semanticCompact = false,
  staticCard = false,
  ariaLabel,
  onSelect,
}: TreeMemberCardProps) {
  const t = useT();
  const displayName = member.isAnonymous ? t('Khuyết danh') : member.displayName;
  const lifespan = formatMemberLifespan(member, t, { isSelf });
  const isDeceased = !member.isAnonymous && member.status === 'DECEASED';

  const cardClasses = [
    'tr-node',
    `tr-tone-${branchTone}`,
    staticCard ? 'tr-node--static' : '',
    isDeceased ? 'tr-node--deceased' : '',
    member.isAnonymous ? 'tr-node--anonymous' : '',
    isSelf ? 'tr-node--self' : '',
    selected ? 'tr-node--selected' : '',
    dimmed ? 'tr-node--dimmed' : '',
    compactCard ? 'tr-node--compact' : '',
    semanticCompact ? 'tr-node--semantic' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={cardClasses}
      role={staticCard ? undefined : 'button'}
      tabIndex={staticCard ? undefined : 0}
      aria-label={staticCard ? undefined : ariaLabel}
      onKeyDown={
        staticCard
          ? undefined
          : (e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect?.();
              }
            }
      }
    >
      {isBranchHead && !member.isAnonymous && !compactCard && !semanticCompact && (
        <span className="tr-branch-head-badge">{t('Trưởng chi')}</span>
      )}

      {compactCard ? (
        <>
          <div className="tr-node-compact-row">
            {!member.isAnonymous && (
              <TreeSymbol kind={isDeceased ? 'deceased' : 'alive'} size={16} />
            )}
            <strong className="tr-node-name" title={displayName}>
              {displayName}
            </strong>
          </div>
          {lifespan && <span className="tr-node-years">{lifespan}</span>}
        </>
      ) : (
        <>
          {!member.isAnonymous && (
            <div className="tr-avatar-wrap">
              <Avatar
                src={showPortrait ? (member.portraitUrl ?? null) : null}
                name={displayName}
                size={36}
                className="tr-avatar"
                decorative
              />
              {!semanticCompact && (
                <TreeSymbol
                  kind={isDeceased ? 'deceased' : 'alive'}
                  size={24}
                  className="tr-avatar-life-symbol"
                />
              )}
              {isSingle && !semanticCompact && (
                <TreeSymbol kind="single" size={24} className="tr-avatar-single-symbol" />
              )}
            </div>
          )}

          <strong className="tr-node-name" title={displayName}>
            {displayName}
          </strong>

          {!semanticCompact && lifespan && <span className="tr-node-years">{lifespan}</span>}
        </>
      )}
    </div>
  );
}

export type TreeMemberNodeData = {
  member: TreeMember;
  family: TreeFamilyUnit;
  branchTone: BranchTone;
  isSelf: boolean;
  isBranchHead: boolean;
  hasLeftSpouse: boolean;
  hasRightSpouse: boolean;
  hasMultipleSpouses: boolean;
  expanded: boolean;
  selected: boolean;
  dimmed: boolean;
  showPortrait: boolean;
  direction: TreeLayoutDirection;
  compactCard: boolean;
  semanticCompact: boolean;
  canFocusSubtree: boolean;
  branchStatus?: BranchStatus;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
  focusSubtree: (familyId: string) => void;
};

export type TreeMemberNodeType = Node<TreeMemberNodeData, 'member'>;

export const TreeMemberNode = memo(function TreeMemberNode({
  data,
}: NodeProps<TreeMemberNodeType>) {
  const t = useT();
  const {
    member,
    family,
    branchTone,
    isSelf,
    isBranchHead,
    hasLeftSpouse,
    hasRightSpouse,
    hasMultipleSpouses,
    expanded,
    selected,
    dimmed,
    showPortrait,
    direction,
    compactCard,
    semanticCompact,
    canFocusSubtree,
    branchStatus,
    toggleBranch,
    retryBranch,
    selectProfile,
    focusSubtree,
  } = data;

  const isPrimary = !member.isSpouse;
  const isHorizontal = direction === 'LR';
  const displayName = member.isAnonymous ? t('Khuyết danh') : member.displayName;
  const isSingle = isSingleEligible(member, family);
  const ariaLabel = buildMemberAriaLabel({
    member,
    family,
    isSelf,
    isBranchHead,
    t,
  });

  const expandAriaLabel = expanded
    ? t('Thu gọn nhánh {name}', { name: displayName })
    : t('Mở nhánh {name} ({count} con)', { name: displayName, count: family.childCount });

  return (
    <div className={`tr-node-wrap${selected ? ' is-selected' : ''}`}>
      {isPrimary ? (
        isHorizontal ? (
          <>
            <Handle id="parent" type="target" position={Position.Left} />
            <Handle id="descendants" type="source" position={Position.Right} />
            {hasLeftSpouse && <Handle id="spouse-left-out" type="source" position={Position.Top} />}
            {hasRightSpouse && <Handle id="spouse-out" type="source" position={Position.Bottom} />}
            {hasMultipleSpouses && (
              <Handle id="spouse-multi-out" type="source" position={Position.Left} />
            )}
          </>
        ) : (
          <>
            <Handle id="parent" type="target" position={Position.Top} />
            <Handle id="descendants" type="source" position={Position.Bottom} />
            {hasLeftSpouse && <Handle id="spouse-left-out" type="source" position={Position.Left} />}
            {hasRightSpouse && <Handle id="spouse-out" type="source" position={Position.Right} />}
            {hasMultipleSpouses && (
              <Handle id="spouse-multi-out" type="source" position={Position.Top} />
            )}
          </>
        )
      ) : isHorizontal ? (
        <>
          <Handle id="spouse-in" type="target" position={Position.Top} />
          <Handle id="spouse-right-in" type="target" position={Position.Bottom} />
          {hasMultipleSpouses && (
            <Handle id="spouse-multi-in" type="target" position={Position.Left} />
          )}
          <Handle id="descendants" type="source" position={Position.Right} />
        </>
      ) : (
        <>
          <Handle id="spouse-in" type="target" position={Position.Left} />
          <Handle id="spouse-right-in" type="target" position={Position.Right} />
          {hasMultipleSpouses && (
            <Handle id="spouse-multi-in" type="target" position={Position.Top} />
          )}
          <Handle id="descendants" type="source" position={Position.Bottom} />
        </>
      )}

      <TreeMemberCard
        member={member}
        branchTone={branchTone}
        isSelf={isSelf}
        isBranchHead={isBranchHead}
        isSingle={isSingle}
        selected={selected}
        dimmed={dimmed}
        showPortrait={showPortrait}
        compactCard={compactCard}
        semanticCompact={semanticCompact}
        ariaLabel={ariaLabel}
        onSelect={() => selectProfile(member.id)}
      />

      {isPrimary && family.childCount > 0 && !semanticCompact && (
        <div className={`tr-node-controls${isHorizontal ? ' tr-node-controls--lr' : ''}`}>
          <button
            type="button"
            className="tr-branch-toggle nodrag nopan"
            aria-label={expandAriaLabel}
            aria-expanded={expanded}
            onClick={(e) => {
              e.stopPropagation();
              toggleBranch(family.id);
            }}
          >
            {expanded && branchStatus === 'pending' ? (
              <Spinner size="sm" tone="current" />
            ) : expanded ? (
              <ChevronUp size={15} aria-hidden="true" />
            ) : (
              <>
                <ChevronDown size={15} aria-hidden="true" />
                <span>{t('{count} con', { count: family.childCount })}</span>
              </>
            )}
          </button>

          {expanded && branchStatus === 'error' && (
            <button
              type="button"
              className="tr-branch-toggle nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                retryBranch(family.id);
              }}
            >
              {t('Thử lại')}
            </button>
          )}

          {canFocusSubtree && (
            <button
              type="button"
              className="tr-focus-btn nodrag nopan"
              aria-label={t('Xem nhánh từ {name}', { name: displayName })}
              title={t('Xem nhánh từ {name}', { name: displayName })}
              onClick={(e) => {
                e.stopPropagation();
                focusSubtree(family.id);
              }}
            >
              <Focus size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export const treeNodeTypes = { member: TreeMemberNode } satisfies NodeTypes;

export function buildTreeMemberNodes(params: {
  layout: FamilyTreeLayoutResult | null;
  branchFilter: string;
  normalizedSearch: string;
  effectiveExpandedIds: ReadonlySet<string>;
  effectiveRootId: string | null;
  branches: readonly TreeBranchSummary[];
  branchHeadProfileIds: ReadonlySet<string>;
  viewerProfileId: string | null;
  selectedId: string | null;
  showPortraits: boolean;
  direction: TreeLayoutDirection;
  compactMode: boolean;
  semanticCompact: boolean;
  statusById: Readonly<Partial<Record<string, BranchStatus>>>;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
  focusSubtree: (familyId: string) => void;
}): TreeMemberNodeType[] {
  const { layout } = params;
  if (!layout) return [];

  return layout.members.map(
    ({ member, family, position, hasLeftSpouse, hasRightSpouse, hasMultipleSpouses }) => {
      const matchesBranch = !params.branchFilter || member.branchId === params.branchFilter;
      const matchesSearch =
        !params.normalizedSearch ||
        normalizeSearchText(member.displayName).includes(params.normalizedSearch);
      const expanded = params.effectiveExpandedIds.has(family.id);
      const canFocusSubtree =
        !member.isSpouse && family.childCount > 0 && family.id !== params.effectiveRootId;

      return {
        id: member.id,
        type: 'member',
        position,
        width: layout.nodeWidth,
        height: layout.nodeHeight,
        sourcePosition: params.direction === 'LR' ? Position.Right : Position.Bottom,
        targetPosition: params.direction === 'LR' ? Position.Left : Position.Top,
        data: {
          member,
          family,
          branchTone: branchToneOf(member.branchId, params.branches),
          isSelf: Boolean(params.viewerProfileId && member.id === params.viewerProfileId),
          isBranchHead: params.branchHeadProfileIds.has(member.id),
          hasLeftSpouse,
          hasRightSpouse,
          hasMultipleSpouses,
          expanded,
          selected: params.selectedId === member.id,
          dimmed: !matchesBranch || !matchesSearch,
          showPortrait: params.showPortraits,
          direction: params.direction,
          compactCard: params.compactMode,
          semanticCompact: params.semanticCompact,
          canFocusSubtree,
          branchStatus: params.statusById[family.id],
          toggleBranch: params.toggleBranch,
          retryBranch: params.retryBranch,
          selectProfile: params.selectProfile,
          focusSubtree: params.focusSubtree,
        },
      };
    },
  );
}

export function findTreeSearchSuggestions(
  layout: FamilyTreeLayoutResult | null,
  normalizedSearch: string,
  limit = 8,
): TreeMember[] {
  if (!normalizedSearch || !layout) return [];
  const results: TreeMember[] = [];
  for (const item of layout.members) {
    if (normalizeSearchText(item.member.displayName).includes(normalizedSearch)) {
      results.push(item.member);
      if (results.length >= limit) break;
    }
  }
  return results;
}

export function hasExpandableLayoutBranch(
  layout: FamilyTreeLayoutResult | null,
  expandedIds: ReadonlySet<string>,
): boolean {
  if (!layout) return false;
  return layout.members.some(
    (item) =>
      !item.member.isSpouse &&
      item.family.childCount > 0 &&
      !expandedIds.has(item.family.id),
  );
}
