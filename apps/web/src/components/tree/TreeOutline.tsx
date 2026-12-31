import { ChevronDown, ChevronRight, Focus } from 'lucide-react';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary, TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { Avatar, Spinner } from '../ui';
import {
  branchToneOf,
  buildMemberAriaLabel,
  formatMemberLifespan,
  isSingleEligible,
  maritalStatusOf,
  normalizeSearchText,
} from './tree-model';
import { TREE_SYMBOL_LABELS, TreeSymbol } from './TreeSymbols';
import type { BranchStatus } from './use-family-tree';

export function scrollToOutlineMember(memberId: string) {
  window.requestAnimationFrame(() => {
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(memberId)
        : memberId.replace(/["\\]/g, '\\$&');
    const target = document.querySelector(`[data-outline-member-id="${escaped}"]`);
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  });
}

export interface TreeOutlineProps {
  rootUnit: TreeFamilyUnit;
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>;
  expandedIds: ReadonlySet<string>;
  statusById: Readonly<Partial<Record<string, BranchStatus>>>;
  selectedId: string | null;
  viewerProfileId: string | null;
  branches: readonly TreeBranchSummary[];
  branchHeadProfileIds: ReadonlySet<string>;
  branchFilter: string;
  normalizedSearch: string;
  toggleBranch: (familyId: string) => void;
  retryBranch: (familyId: string) => void;
  selectProfile: (profileId: string) => void;
  focusSubtree: (familyId: string) => void;
}

export function TreeOutline({
  rootUnit,
  childrenById,
  expandedIds,
  statusById,
  selectedId,
  viewerProfileId,
  branches,
  branchHeadProfileIds,
  branchFilter,
  normalizedSearch,
  toggleBranch,
  retryBranch,
  selectProfile,
  focusSubtree,
}: TreeOutlineProps) {
  const t = useT();
  const treeRef = useRef<HTMLUListElement | null>(null);
  const [activeMemberId, setActiveMemberId] = useState<string | null>(null);

  const rootMemberId = rootUnit.members[0]?.id ?? null;

  const visibleMemberIds = useMemo(() => {
    const ids = new Set<string>();
    const visited = new Set<string>();
    const walk = (family: TreeFamilyUnit) => {
      if (visited.has(family.id)) return;
      visited.add(family.id);
      const primary = family.members[0];
      if (!primary) return;
      ids.add(primary.id);
      for (const spouse of family.members.slice(1)) {
        ids.add(spouse.id);
      }
      if (family.childCount > 0 && expandedIds.has(family.id)) {
        for (const child of childrenById[family.id] ?? []) {
          walk(child);
        }
      }
    };
    walk(rootUnit);
    return ids;
  }, [rootUnit, childrenById, expandedIds]);

  const tabStopMemberId =
    activeMemberId && visibleMemberIds.has(activeMemberId) ? activeMemberId : rootMemberId;

  const getAllRows = useCallback((): HTMLElement[] => {
    if (!treeRef.current) return [];
    return Array.from(treeRef.current.querySelectorAll<HTMLElement>('[data-outline-row="true"]'));
  }, []);

  const focusItem = useCallback((el: HTMLElement | undefined) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    const row = Array.from(el.children).find((child) => child.classList.contains('tr-outline-row'));
    row?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const handleItemFocus = useCallback((e: ReactFocusEvent<HTMLLIElement>, memberId: string) => {
    if ((e.target as HTMLElement).closest('[data-outline-row]') !== e.currentTarget) return;
    setActiveMemberId(memberId);
  }, []);

  const handleRowKeyDown = useCallback(
    (
      e: ReactKeyboardEvent<HTMLLIElement>,
      info: {
        memberId: string;
        familyId: string;
        isPrimary: boolean;
        canExpand: boolean;
        expanded: boolean;
        parentMemberId: string | null;
      },
    ) => {
      if ((e.target as HTMLElement).closest('[data-outline-row]') !== e.currentTarget) return;
      // Tiêu điểm ở nút bên trong hàng: chỉ mũi tên lên, xuống chuyển hàng, phím khác để nút xử lý.
      if (e.target !== e.currentTarget && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;

      const rows = getAllRows();
      const idx = rows.indexOf(e.currentTarget);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusItem(rows[Math.min(rows.length - 1, idx + 1)]);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusItem(rows[Math.max(0, idx - 1)]);
      } else if (e.key === 'Home') {
        e.preventDefault();
        focusItem(rows[0]);
      } else if (e.key === 'End') {
        e.preventDefault();
        focusItem(rows[rows.length - 1]);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (info.isPrimary && info.canExpand && !info.expanded) {
          toggleBranch(info.familyId);
        } else if (idx >= 0 && idx + 1 < rows.length) {
          focusItem(rows[idx + 1]);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (info.isPrimary && info.canExpand && info.expanded) {
          toggleBranch(info.familyId);
        } else if (info.parentMemberId && treeRef.current) {
          const parentRow = rows.find(
            (el) => el.getAttribute('data-member-id') === info.parentMemberId,
          );
          focusItem(parentRow);
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectProfile(info.memberId);
      }
    },
    [focusItem, getAllRows, selectProfile, toggleBranch],
  );

  const formatOutlineMeta = (member: TreeMember, isSelf: boolean): string => {
    if (member.isAnonymous) {
      return member.generation != null
        ? t('Đời {generation}', { generation: member.generation })
        : '';
    }
    const parts: string[] = [];
    if (member.generation != null) {
      parts.push(t('Đời {generation}', { generation: member.generation }));
    }
    if (member.branchName) {
      parts.push(member.branchName);
    }
    const lifespan = formatMemberLifespan(member, t, { isSelf });
    if (lifespan) {
      parts.push(lifespan.charAt(0).toLowerCase() + lifespan.slice(1));
    }
    return parts.join(', ');
  };

  const renderBranch = (
    family: TreeFamilyUnit,
    depth: number,
    parentMemberId: string | null,
    visited: Set<string>,
  ) => {
    const primary = family.members[0];
    if (!primary) return null;
    const spouses = family.members.slice(1);
    const expanded = expandedIds.has(family.id);
    const children = childrenById[family.id] ?? [];
    const branchStatus = statusById[family.id];
    const isCurrentRoot = family.id === rootUnit.id;
    const canExpand = family.childCount > 0;
    const tone = branchToneOf(primary.branchId, branches);
    const isPrimarySelf = Boolean(viewerProfileId && primary.id === viewerProfileId);
    const isPrimaryBranchHead = branchHeadProfileIds.has(primary.id);
    const primaryName = primary.isAnonymous ? t('Khuyết danh') : primary.displayName;
    const primaryDeceased = !primary.isAnonymous && primary.status === 'DECEASED';
    const primarySingle = isSingleEligible(primary, family);

    const matchesMember = (member: TreeMember) => {
      const okBranch = !branchFilter || member.branchId === branchFilter;
      const okSearch =
        !normalizedSearch || normalizeSearchText(member.displayName).includes(normalizedSearch);
      return okBranch && okSearch;
    };

    const hasFilter = Boolean(branchFilter || normalizedSearch);
    const primaryMatched = family.members.some(matchesMember);
    const nextVisited = new Set(visited);
    nextVisited.add(family.id);

    const primaryAriaLabel = buildMemberAriaLabel({
      member: primary,
      family,
      isSelf: isPrimarySelf,
      isBranchHead: isPrimaryBranchHead,
      t,
    });

    const primaryMeta = formatOutlineMeta(primary, isPrimarySelf);

    return (
      <li
        key={family.id}
        role="treeitem"
        tabIndex={tabStopMemberId === primary.id ? 0 : -1}
        aria-expanded={canExpand ? expanded : undefined}
        aria-selected={selectedId === primary.id}
        aria-label={primaryAriaLabel}
        data-outline-row="true"
        data-member-id={primary.id}
        className="tr-outline-item"
        onFocus={(e) => handleItemFocus(e, primary.id)}
        onKeyDown={(e) =>
          handleRowKeyDown(e, {
            memberId: primary.id,
            familyId: family.id,
            isPrimary: true,
            canExpand,
            expanded,
            parentMemberId,
          })
        }
      >
        <div
          data-outline-member-id={primary.id}
          data-depth={depth}
          className={[
            'tr-outline-row',
            `tr-tone-${tone}`,
            isPrimarySelf ? 'is-self' : '',
            selectedId === primary.id ? 'is-selected' : '',
            hasFilter && !primaryMatched ? 'is-dimmed' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => selectProfile(primary.id)}
        >
          <div className="tr-outline-main">
            {canExpand ? (
              <button
                type="button"
                className="tr-outline-toggle"
                aria-label={
                  expanded
                    ? t('Thu gọn nhánh {name}', { name: primaryName })
                    : t('Mở nhánh {name} ({count} con)', {
                        name: primaryName,
                        count: family.childCount,
                      })
                }
                aria-expanded={expanded}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleBranch(family.id);
                }}
              >
                {expanded && branchStatus === 'pending' ? (
                  <Spinner size="sm" tone="current" />
                ) : expanded ? (
                  <ChevronDown size={16} aria-hidden="true" />
                ) : (
                  <>
                    <ChevronRight size={16} aria-hidden="true" />
                    <span>{t('{count} con', { count: family.childCount })}</span>
                  </>
                )}
              </button>
            ) : (
              <span className="tr-outline-spacer" aria-hidden="true" />
            )}

            {!primary.isAnonymous && (
              <div className="tr-outline-avatar">
                <Avatar
                  src={primary.portraitUrl ?? null}
                  name={primaryName}
                  size={36}
                  className={`tr-avatar${primaryDeceased ? ' tr-avatar--deceased' : ''}${
                    isPrimarySelf ? ' tr-avatar--self' : ''
                  }`}
                  decorative
                />
                <TreeSymbol
                  kind={primaryDeceased ? 'deceased' : 'alive'}
                  size={20}
                  className="tr-outline-avatar-symbol"
                />
              </div>
            )}

            <div className="tr-outline-info">
              <div className="tr-outline-name-line">
                <strong className="tr-outline-name">{primaryName}</strong>
                {isPrimaryBranchHead && !primary.isAnonymous && (
                  <span className="tr-outline-head-pill">{t('Trưởng chi')}</span>
                )}
                {primarySingle && <TreeSymbol kind="single" size={20} />}
              </div>
              {primaryMeta && <span className="tr-outline-meta">{primaryMeta}</span>}
            </div>
          </div>

          <div className="tr-outline-actions">
            {expanded && branchStatus === 'error' && (
              <button
                type="button"
                className="tr-outline-focus-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  retryBranch(family.id);
                }}
              >
                {t('Thử lại')}
              </button>
            )}
            {canExpand && !isCurrentRoot && (
              <button
                type="button"
                className="tr-outline-focus-btn"
                aria-label={t('Xem nhánh từ {name}', { name: primaryName })}
                onClick={(e) => {
                  e.stopPropagation();
                  focusSubtree(family.id);
                }}
              >
                <Focus size={14} aria-hidden="true" />
                <span>{t('Xem từ đây')}</span>
              </button>
            )}
          </div>
        </div>

        {spouses.length > 0 && (
          <ul role="group" className="tr-outline-spouses" aria-label={t('Vợ hoặc chồng')}>
            {spouses.map((spouse) => {
              const status = maritalStatusOf(primary, spouse);
              const isSpouseSelf = Boolean(viewerProfileId && spouse.id === viewerProfileId);
              const spouseName = spouse.isAnonymous ? t('Khuyết danh') : spouse.displayName;
              const spouseMatched = matchesMember(spouse);
              const spouseAriaLabel = buildMemberAriaLabel({
                member: spouse,
                family,
                isSelf: isSpouseSelf,
                t,
              });

              return (
                <li
                  key={spouse.id}
                  role="treeitem"
                  tabIndex={tabStopMemberId === spouse.id ? 0 : -1}
                  aria-selected={selectedId === spouse.id}
                  aria-label={spouseAriaLabel}
                  data-outline-row="true"
                  data-member-id={spouse.id}
                  onFocus={(e) => handleItemFocus(e, spouse.id)}
                  onKeyDown={(e) =>
                    handleRowKeyDown(e, {
                      memberId: spouse.id,
                      familyId: family.id,
                      isPrimary: false,
                      canExpand: false,
                      expanded: false,
                      parentMemberId: primary.id,
                    })
                  }
                >
                  <div
                    data-outline-member-id={spouse.id}
                    className={[
                      'tr-outline-row',
                      'tr-outline-row--spouse',
                      isSpouseSelf ? 'is-self' : '',
                      selectedId === spouse.id ? 'is-selected' : '',
                      hasFilter && !spouseMatched ? 'is-dimmed' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => selectProfile(spouse.id)}
                  >
                    <div className="tr-outline-main">
                      <TreeSymbol kind={status} size={24} />
                      <div className="tr-outline-info">
                        <div className="tr-outline-name-line">
                          <strong className="tr-outline-name">{spouseName}</strong>
                          {status !== 'married' && (
                            <span className="tr-outline-spouse-status">
                              {t(TREE_SYMBOL_LABELS[status])}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {canExpand && expanded && children.length > 0 && (
          <ul
            role="group"
            className="tr-outline-children"
            data-depth-capped={depth >= 5 ? 'true' : undefined}
          >
            {children
              .filter((child) => !nextVisited.has(child.id))
              .map((child) => renderBranch(child, depth + 1, primary.id, nextVisited))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <ul ref={treeRef} role="tree" aria-label={t('Danh sách cây gia phả')} className="tr-outline">
      {renderBranch(rootUnit, 0, null, new Set())}
    </ul>
  );
}
