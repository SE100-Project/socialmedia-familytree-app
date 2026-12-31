import {
  Check,
  ChevronsDownUp,
  FilePenLine,
  GitBranchPlus,
  LocateFixed,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import type { TreeLayoutDirection } from '../../pages/genealogy/family-tree-layout';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  useDropdownMenu,
} from '../ui';
import type { TreePageViewMode } from './TreeToolbar';

export interface TreeViewMenuProps {
  viewMode: TreePageViewMode;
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
  showMobileActions: boolean;
  proposeHref: string;
  canLocateViewer: boolean;
  locatingViewer: boolean;
  onLocateViewer: () => void;
}

function ActionMenuItem({
  icon,
  disabled,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      disabled={disabled}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export function TreeViewMenu({
  viewMode,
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
  showMobileActions,
  proposeHref,
  canLocateViewer,
  locatingViewer,
  onLocateViewer,
}: TreeViewMenuProps) {
  const t = useT();
  const isChart = viewMode === 'chart';
  const hasLevels = isChart || viewMode === 'list';

  return (
    <DropdownMenu
      align="end"
      label={t('Tùy chọn xem')}
      panelClassName="tr-view-menu-panel"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          className="tr-icon-btn"
          aria-label={t('Tùy chọn xem')}
          title={t('Tùy chọn xem')}
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
        </button>
      )}
    >
      {isChart && (
        <>
          <DropdownMenuRadioItem
            checked={direction === 'TB'}
            onSelect={() => onChangeDirection('TB')}
            trailing={
              direction === 'TB' ? (
                <Check size={16} className="tr-menu-check" aria-hidden="true" />
              ) : null
            }
          >
            {t('Cây dọc')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            checked={direction === 'LR'}
            onSelect={() => onChangeDirection('LR')}
            trailing={
              direction === 'LR' ? (
                <Check size={16} className="tr-menu-check" aria-hidden="true" />
              ) : null
            }
          >
            {t('Cây ngang')}
          </DropdownMenuRadioItem>

          <DropdownMenuSeparator />

          <DropdownMenuCheckboxItem
            checked={compactMode}
            onSelect={onToggleCompact}
            trailing={
              compactMode ? <Check size={16} className="tr-menu-check" aria-hidden="true" /> : null
            }
          >
            {t('Thẻ gọn')}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={showPortraits}
            disabled={compactMode}
            onSelect={onTogglePortraits}
            trailing={
              showPortraits ? (
                <Check size={16} className="tr-menu-check" aria-hidden="true" />
              ) : null
            }
          >
            {t('Hiện ảnh')}
          </DropdownMenuCheckboxItem>

          <DropdownMenuSeparator />
        </>
      )}

      {hasLevels && (
        <>
          <DropdownMenuItem
            icon={<GitBranchPlus size={16} />}
            disabled={!canExpandNext}
            onSelect={onExpandNextLevel}
          >
            {t('Mở thêm một đời')}
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<ChevronsDownUp size={16} />}
            disabled={!canCollapseOne}
            onSelect={onCollapseOneLevel}
          >
            {t('Thu gọn một đời')}
          </DropdownMenuItem>
        </>
      )}
      {viewMode !== 'around' && (
        <ActionMenuItem icon={<RotateCcw size={16} />} disabled={!hasLayout} onSelect={onReset}>
          {t('Về mặc định')}
        </ActionMenuItem>
      )}
      <ActionMenuItem icon={<RefreshCw size={16} />} onSelect={onRefresh}>
        {t('Tải lại')}
      </ActionMenuItem>

      {showMobileActions && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon={<FilePenLine size={16} />} to={proposeHref}>
            {t('Đề nghị cập nhật')}
          </DropdownMenuItem>
          {canLocateViewer && (
            <ActionMenuItem
              icon={<LocateFixed size={16} />}
              disabled={locatingViewer}
              onSelect={onLocateViewer}
            >
              {t('Về chỗ tôi')}
            </ActionMenuItem>
          )}
        </>
      )}
    </DropdownMenu>
  );
}
