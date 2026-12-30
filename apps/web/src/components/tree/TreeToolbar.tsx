import {
  CircleDot,
  CircleHelp,
  FilePenLine,
  List,
  LocateFixed,
  Network,
  Search,
  type LucideIcon,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import type {
  TreeBranchSummary,
  TreeFamilyUnit,
  TreeMember,
  ViewerPlacementStatus,
} from '../../lib/tree-api';
import type { TreeLayoutDirection } from '../../pages/genealogy/family-tree-layout';
import { Button } from '../ui';
import { TreeSearch } from './TreeSearch';
import { TreeViewMenu } from './TreeViewMenu';
import { NODE_BUDGET_LIMIT } from './use-family-tree';

/** `ring` chỉ có từ 640 px, `around` chỉ có dưới 640 px. */
export type TreePageViewMode = 'ring' | 'around' | 'chart' | 'list';

const RING_VIEW = { mode: 'ring', label: 'Vòng đời', icon: CircleDot } as const;
const AROUND_VIEW = { mode: 'around', label: 'Quanh tôi', icon: CircleDot } as const;
const LIST_VIEW = { mode: 'list', label: 'Danh sách', icon: List } as const;

function viewOptions(
  isMobile: boolean,
  hasAround: boolean,
): readonly { mode: TreePageViewMode; label: string; icon: LucideIcon }[] {
  if (isMobile) {
    const whole = { mode: 'chart', label: 'Toàn họ', icon: Network } as const;
    return hasAround ? [AROUND_VIEW, whole, LIST_VIEW] : [whole, LIST_VIEW];
  }
  return [RING_VIEW, { mode: 'chart', label: 'Sơ đồ', icon: Network }, LIST_VIEW];
}

export interface TreeToolbarProps {
  viewMode: TreePageViewMode;
  /** Có vị trí trên cây thì điện thoại mới có dạng "Quanh tôi". */
  hasAround: boolean;
  onChangeViewMode: (mode: TreePageViewMode) => void;
  branches: readonly TreeBranchSummary[];
  branchFilter: string;
  onChangeBranchFilter: (branchId: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  searchSuggestions: readonly TreeMember[];
  selectedProfileId: string | null;
  onPickSuggestion: (memberId: string) => void;
  direction: TreeLayoutDirection;
  onChangeDirection: (direction: TreeLayoutDirection) => void;
  compactMode: boolean;
  onToggleCompact: () => void;
  showPortraits: boolean;
  onTogglePortraits: () => void;
  canExpandNext: boolean;
  onExpandNextLevel: () => void;
  canCollapseOne: boolean;
  onCollapseOneLevel: () => void;
  hasLayout: boolean;
  onReset: () => void;
  onRefresh: () => void;
  canLocateViewer: boolean;
  locatingViewer: boolean;
  onLocateViewer: () => void;
  onOpenGuide: () => void;
  isMobile: boolean;
  shownCount: number;
  totalProfiles: number;
  focusedFamilyId: string | null;
  focusBreadcrumbs: readonly TreeFamilyUnit[];
  onSelectBreadcrumb: (familyId: string | null) => void;
  viewerPlacement: ViewerPlacementStatus | null;
  canManagePlacement: boolean;
  isHead: boolean;
  unplacedCount: number;
  unplacedError: boolean;
  outOfScopeUnplacedCount: number;
  unconnectedCount: number;
  onOpenUnplaced: () => void;
}

const TOOLBAR_GAP = 10;
const BRANCH_GAP = 8;

/** Hàng chi xuống hàng riêng khi không đủ chỗ đứng cạnh nhóm nút xem và nhóm thao tác. */
function useStackedBranches(watch: string) {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const branchesRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const [stacked, setStacked] = useState(false);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;

    const measure = () => {
      const pills = Array.from(branchesRef.current?.children ?? []) as HTMLElement[];
      if (pills.length === 0 || !viewRef.current || !actionsRef.current) {
        setStacked(false);
        return;
      }
      const pillsWidth =
        pills.reduce((sum, el) => sum + el.offsetWidth, 0) + (pills.length - 1) * BRANCH_GAP;
      const needed =
        viewRef.current.offsetWidth + pillsWidth + actionsRef.current.offsetWidth + 2 * TOOLBAR_GAP;
      setStacked(needed > toolbar.clientWidth);
    };
    measure();

    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    if (actionsRef.current) observer.observe(actionsRef.current);
    return () => observer.disconnect();
  }, [watch]);

  return { toolbarRef, viewRef, branchesRef, actionsRef, stacked };
}

export function TreeToolbar({
  viewMode,
  hasAround,
  onChangeViewMode,
  branches,
  branchFilter,
  onChangeBranchFilter,
  searchQuery,
  onChangeSearchQuery,
  searchOpen,
  onSearchOpenChange,
  searchSuggestions,
  selectedProfileId,
  onPickSuggestion,
  direction,
  onChangeDirection,
  compactMode,
  onToggleCompact,
  showPortraits,
  onTogglePortraits,
  canExpandNext,
  onExpandNextLevel,
  canCollapseOne,
  onCollapseOneLevel,
  hasLayout,
  onReset,
  onRefresh,
  canLocateViewer,
  locatingViewer,
  onLocateViewer,
  onOpenGuide,
  isMobile,
  shownCount,
  totalProfiles,
  focusedFamilyId,
  focusBreadcrumbs,
  onSelectBreadcrumb,
  viewerPlacement,
  canManagePlacement,
  isHead,
  unplacedCount,
  unplacedError,
  outOfScopeUnplacedCount,
  unconnectedCount,
  onOpenUnplaced,
}: TreeToolbarProps) {
  const t = useT();

  const { toolbarRef, viewRef, branchesRef, actionsRef, stacked } = useStackedBranches(
    branches.map((b) => b.name).join('|'),
  );

  const proposeHref = selectedProfileId
    ? `/update-requests/new?type=edit&subject=${encodeURIComponent(selectedProfileId)}`
    : '/update-requests/new';

  const breadcrumbTail = focusedFamilyId && focusBreadcrumbs.length > 1 ? focusBreadcrumbs.slice(1) : [];
  const collapseMiddle = breadcrumbTail.length > 3;
  const visibleCrumbs = collapseMiddle
    ? [breadcrumbTail[0], breadcrumbTail[breadcrumbTail.length - 1]]
    : breadcrumbTail;

  const showManagerUnplacedNotice = canManagePlacement && (unplacedCount > 0 || unplacedError);
  const showOutOfScopeNotice =
    canManagePlacement && !isHead && unplacedCount === 0 && !unplacedError && outOfScopeUnplacedCount > 0;
  const showMemberUnconnectedNotice = !canManagePlacement && unconnectedCount > 0;
  const showBudgetNotice =
    (viewMode === 'chart' || viewMode === 'list') && shownCount > NODE_BUDGET_LIMIT;

  const hasAnyNotice =
    viewerPlacement === 'WAITING' ||
    showManagerUnplacedNotice ||
    showOutOfScopeNotice ||
    showMemberUnconnectedNotice ||
    showBudgetNotice;

  return (
    <>
      <div className="tr-mobile-head">
        <h1 className="tr-page-title">{t('Cây gia phả')}</h1>
        <div className="tr-mobile-head-actions">
          <button
            type="button"
            className="tr-icon-btn"
            aria-label={t('Cách đọc cây')}
            title={t('Cách đọc cây')}
            onClick={onOpenGuide}
          >
            <CircleHelp size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="tr-icon-btn"
            aria-label={t('Tìm trên cây')}
            title={t('Tìm trên cây')}
            aria-expanded={searchOpen}
            onClick={() => onSearchOpenChange(!searchOpen)}
          >
            <Search size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <span className="visually-hidden" aria-live="polite">
        {t('Đang hiện {shown} trên {total} hồ sơ', { shown: shownCount, total: totalProfiles })}
      </span>

      <div
        ref={toolbarRef}
        className={[
          'tr-toolbar',
          stacked ? 'is-stacked' : '',
          !isMobile && (searchOpen || searchQuery) ? 'is-searching' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div ref={viewRef} className="tr-view-group" role="group" aria-label={t('Dạng xem cây gia phả')}>
          {viewOptions(isMobile, hasAround).map(({ mode, label, icon: Icon }) => (
            <button
              key={mode}
              type="button"
              className={`tr-view-btn${viewMode === mode ? ' is-active' : ''}`}
              aria-pressed={viewMode === mode}
              onClick={() => onChangeViewMode(mode)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{t(label)}</span>
            </button>
          ))}
        </div>

        {branches.length > 0 && viewMode !== 'around' && (
          <div
            ref={branchesRef}
            className="tr-branches"
            role="group"
            aria-label={t('Lọc theo chi')}
          >
            <button
              type="button"
              className={`tr-branch-pill${branchFilter === '' ? ' is-active' : ''}`}
              aria-pressed={branchFilter === ''}
              onClick={() => onChangeBranchFilter('')}
            >
              {isMobile ? t('Tất cả các chi') : t('Toàn họ')}
            </button>
            {branches.map((branch) => (
              <button
                key={branch.id}
                type="button"
                className={`tr-branch-pill${branchFilter === branch.id ? ' is-active' : ''}`}
                aria-pressed={branchFilter === branch.id}
                onClick={() => onChangeBranchFilter(branch.id)}
              >
                {branch.name}
              </button>
            ))}
          </div>
        )}

        <div ref={actionsRef} className="tr-toolbar-actions">
          {!isMobile && (
            <TreeSearch
              value={searchQuery}
              onChange={onChangeSearchQuery}
              suggestions={searchSuggestions}
              selectedId={selectedProfileId}
              open={searchOpen}
              onOpenChange={onSearchOpenChange}
              onPickSuggestion={onPickSuggestion}
              className="tr-desktop-only"
            />
          )}

          <TreeViewMenu
            viewMode={viewMode}
            direction={direction}
            onChangeDirection={onChangeDirection}
            compactMode={compactMode}
            onToggleCompact={onToggleCompact}
            showPortraits={showPortraits}
            onTogglePortraits={onTogglePortraits}
            canExpandNext={canExpandNext}
            onExpandNextLevel={onExpandNextLevel}
            canCollapseOne={canCollapseOne}
            onCollapseOneLevel={onCollapseOneLevel}
            hasLayout={hasLayout}
            onReset={onReset}
            onRefresh={onRefresh}
            showMobileActions={isMobile}
            proposeHref={proposeHref}
            canLocateViewer={canLocateViewer}
            locatingViewer={locatingViewer}
            onLocateViewer={onLocateViewer}
          />

          <Link to={proposeHref} className="tr-action-link tr-desktop-only">
            <FilePenLine size={16} aria-hidden="true" />
            <span>{t('Đề nghị cập nhật')}</span>
          </Link>

          {canLocateViewer && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="tr-locate-btn tr-desktop-only"
              isLoading={locatingViewer}
              onClick={onLocateViewer}
            >
              <LocateFixed size={16} aria-hidden="true" />
              <span>{t('Về chỗ tôi')}</span>
            </Button>
          )}
        </div>
      </div>

      {isMobile && searchOpen && (
        <div className="tr-mobile-search-bar">
          <TreeSearch
            value={searchQuery}
            onChange={onChangeSearchQuery}
            suggestions={searchSuggestions}
            selectedId={selectedProfileId}
            open={searchOpen}
            onOpenChange={onSearchOpenChange}
            onPickSuggestion={onPickSuggestion}
            alwaysInput
          />
        </div>
      )}

      {breadcrumbTail.length > 0 && (
        <nav className="tr-breadcrumb" aria-label={t('Đường dẫn nhánh đang xem')}>
          <button
            type="button"
            className="tr-breadcrumb-btn"
            onClick={() => onSelectBreadcrumb(null)}
          >
            {t('Toàn họ')}
          </button>

          {visibleCrumbs.map((unit, idx) => {
            const label = unit.members[0]?.isAnonymous
              ? t('Khuyết danh')
              : (unit.members[0]?.displayName ?? t('Nhánh'));
            const isLast = idx === visibleCrumbs.length - 1;
            const showEllipsisBefore = collapseMiddle && idx === 1;

            return (
              <span key={unit.id} className="tr-breadcrumb-segment">
                {showEllipsisBefore && (
                  <>
                    <span className="tr-breadcrumb-sep" aria-hidden="true">
                      ›
                    </span>
                    <span className="tr-breadcrumb-sep" aria-hidden="true">
                      …
                    </span>
                  </>
                )}
                <span className="tr-breadcrumb-sep" aria-hidden="true">
                  ›
                </span>
                {isLast ? (
                  <strong className="tr-breadcrumb-current">{label}</strong>
                ) : (
                  <button
                    type="button"
                    className="tr-breadcrumb-btn"
                    onClick={() => onSelectBreadcrumb(unit.id)}
                  >
                    {label}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {hasAnyNotice && (
        <div className="tr-notices">
          {viewerPlacement === 'WAITING' && (
            <div className="tr-notice tr-notice--info" role="status">
              <span className="tr-notice-text">
                {t('Bạn đã gia nhập, đang chờ xếp vị trí trên cây.')}
              </span>
            </div>
          )}

          {showManagerUnplacedNotice && (
            <div
              className={`tr-notice ${unplacedError ? 'tr-notice--danger' : 'tr-notice--warning'}`}
              role={unplacedError ? 'alert' : 'status'}
            >
              <span className="tr-notice-text">
                {unplacedError
                  ? t('Không tải được danh sách chờ xếp vị trí.')
                  : t('{count} hồ sơ chờ xếp vị trí', { count: unplacedCount })}
              </span>
              <Button type="button" size="sm" variant="secondary" onClick={onOpenUnplaced}>
                {t('Xem')}
              </Button>
            </div>
          )}

          {showOutOfScopeNotice && (
            <div className="tr-notice tr-notice--warning" role="status">
              <span className="tr-notice-text">
                {t('Còn {count} hồ sơ ngoài chi bạn quản lý, do Trưởng họ xử lý.', {
                  count: outOfScopeUnplacedCount,
                })}
              </span>
            </div>
          )}

          {showMemberUnconnectedNotice && (
            <div className="tr-notice tr-notice--info" role="status">
              <span className="tr-notice-text">
                {t('{count} hồ sơ chưa có vị trí trên cây', { count: unconnectedCount })}
              </span>
            </div>
          )}

          {showBudgetNotice && (
            <div className="tr-notice tr-notice--warning" role="status">
              <span className="tr-notice-text">
                {t('Đang mở {count} người, cây có thể chậm', { count: shownCount })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!canCollapseOne}
                onClick={onCollapseOneLevel}
              >
                {t('Thu gọn một đời')}
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
