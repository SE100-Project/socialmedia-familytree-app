import { Plus } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { DropdownMenu, DropdownMenuItem } from '../ui';
import type { NavItem } from './navigation';

export function CreateMenu({ items }: { items: NavItem[] }) {
  const t = useT();

  if (items.length === 0) return null;

  return (
    <DropdownMenu
      label={t('Tạo')}
      align="end"
      panelClassName="create-menu-panel"
      trigger={(props) => (
        <button type="button" {...props} className="topbar-create-btn">
          <Plus size={22} aria-hidden="true" />
          <span>{t('Tạo')}</span>
        </button>
      )}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <DropdownMenuItem key={item.to} to={item.to} icon={<Icon size={22} aria-hidden="true" />}>
            {t(item.label)}
          </DropdownMenuItem>
        );
      })}
    </DropdownMenu>
  );
}
