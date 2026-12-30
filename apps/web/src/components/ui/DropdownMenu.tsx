import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router-dom';

type MenuContextValue = { close: (restoreFocus?: boolean) => void };
const MenuContext = createContext<MenuContextValue | null>(null);

export type DropdownTriggerProps = {
  id: string;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  onClick: () => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
  ref: (el: HTMLButtonElement | null) => void;
};

export type DropdownMenuProps = {
  /** Render nút kích hoạt; bắt buộc trải toàn bộ props vào một <button>. */
  trigger: (props: DropdownTriggerProps, open: boolean) => ReactNode;
  align?: 'start' | 'end';
  label: string;
  className?: string;
  panelClassName?: string;
  children: ReactNode;
};

function getItems(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])',
    ),
  );
}

export function DropdownMenu({
  trigger,
  align = 'end',
  label,
  className,
  panelClassName,
  children,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const panelId = `${baseId}-menu`;
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const focusFirstOnOpen = useRef<'first' | 'last' | null>(null);
  const location = useLocation();

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  // Đóng khi đổi trang
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  // Click ra ngoài
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // Focus mục đầu/cuối khi mở
  useEffect(() => {
    if (!open) return;
    const items = getItems(panelRef.current);
    if (focusFirstOnOpen.current === 'last') items[items.length - 1]?.focus();
    else items[0]?.focus();
    focusFirstOnOpen.current = null;
  }, [open]);

  function onPanelKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const items = getItems(panelRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown' && items.length > 0) {
      e.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp' && items.length > 0) {
      e.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' && items.length > 0) {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End' && items.length > 0) {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  }

  const triggerProps: DropdownTriggerProps = {
    id: triggerId,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? panelId : undefined,
    onClick: () => setOpen((v) => !v),
    onKeyDown: (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        focusFirstOnOpen.current = e.key === 'ArrowUp' ? 'last' : 'first';
        setOpen(true);
      }
    },
    ref: (el) => {
      triggerRef.current = el;
    },
  };

  return (
    <MenuContext.Provider value={{ close }}>
      <div ref={rootRef} className={['ui-menu', className ?? ''].filter(Boolean).join(' ')}>
        {trigger(triggerProps, open)}
        {open && (
          <div
            ref={panelRef}
            id={panelId}
            role="menu"
            aria-label={label}
            className={['ui-menu-panel', `ui-menu-panel--${align}`, panelClassName ?? '']
              .filter(Boolean)
              .join(' ')}
            onKeyDown={onPanelKeyDown}
          >
            {children}
          </div>
        )}
      </div>
    </MenuContext.Provider>
  );
}

export type DropdownMenuItemProps = {
  icon?: ReactNode;
  children: ReactNode;
  to?: string;
  onSelect?: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  trailing?: ReactNode;
};

export function DropdownMenuItem({
  icon,
  children,
  to,
  onSelect,
  tone = 'default',
  disabled,
  trailing,
}: DropdownMenuItemProps) {
  const ctx = useContext(MenuContext);
  const className = `ui-menu-item${tone === 'danger' ? ' ui-menu-item--danger' : ''}`;
  const content = (
    <>
      {icon && (
        <span className="ui-menu-item-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-menu-item-label">{children}</span>
      {trailing}
    </>
  );

  if (to) {
    return (
      <Link role="menuitem" tabIndex={-1} to={to} className={className} onClick={() => ctx?.close()}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={className}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onSelect?.();
      }}
    >
      {content}
    </button>
  );
}

export type DropdownMenuCheckboxItemProps = {
  icon?: ReactNode;
  children: ReactNode;
  checked: boolean;
  onSelect?: () => void;
  disabled?: boolean;
  trailing?: ReactNode;
};

export function DropdownMenuCheckboxItem({
  icon,
  children,
  checked,
  onSelect,
  disabled,
  trailing,
}: DropdownMenuCheckboxItemProps) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      tabIndex={-1}
      className="ui-menu-item"
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onSelect?.();
      }}
    >
      {icon && (
        <span className="ui-menu-item-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-menu-item-label">{children}</span>
      {trailing}
    </button>
  );
}

export type DropdownMenuRadioItemProps = {
  icon?: ReactNode;
  children: ReactNode;
  checked: boolean;
  onSelect?: () => void;
  disabled?: boolean;
  trailing?: ReactNode;
};

export function DropdownMenuRadioItem({
  icon,
  children,
  checked,
  onSelect,
  disabled,
  trailing,
}: DropdownMenuRadioItemProps) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      tabIndex={-1}
      className="ui-menu-item"
      aria-disabled={disabled || undefined}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        onSelect?.();
      }}
    >
      {icon && (
        <span className="ui-menu-item-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="ui-menu-item-label">{children}</span>
      {trailing}
    </button>
  );
}

export function DropdownMenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="ui-menu-label" role="presentation">
      {children}
    </div>
  );
}

export function DropdownMenuSeparator() {
  return <div className="ui-menu-separator" role="separator" />;
}

export function useDropdownMenu() {
  return useContext(MenuContext);
}
