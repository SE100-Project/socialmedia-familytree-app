import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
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
  /** Vẽ bảng qua portal với `position: fixed` để không bị khung cuộn cắt. */
  floating?: boolean;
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
  floating = false,
  label,
  className,
  panelClassName,
  children,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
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
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // Định vị bảng nổi trước lần vẽ đầu để bảng luôn nhận được tiêu điểm
  useLayoutEffect(() => {
    if (!open || !floating) {
      setCoords((prev) => (prev === null ? prev : null));
      return;
    }

    function updatePosition() {
      const triggerEl = triggerRef.current;
      const panelEl = panelRef.current;
      if (!triggerEl || !panelEl) return;

      const rect = triggerEl.getBoundingClientRect();
      const margin = 12;
      const gap = 6;
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;

      // Đo bảng bằng offsetWidth/offsetHeight vì hiệu ứng mở (scale: 0.97) làm getBoundingClientRect nhỏ đi
      const panelWidth = panelEl.offsetWidth || 196;
      const panelHeight = panelEl.offsetHeight || 140;

      let left = align === 'start' ? rect.left : rect.right - panelWidth;
      if (vw > 0) {
        left = Math.min(left, vw - margin - panelWidth);
        left = Math.max(margin, left);
      }

      let top = rect.bottom + gap;
      if (vh > 0 && top + panelHeight > vh - margin && rect.top - gap - panelHeight >= margin) {
        top = rect.top - gap - panelHeight;
      }
      if (vh > 0) {
        top = Math.max(margin, Math.min(top, vh - margin - panelHeight));
      }

      const nextTop = Math.round(top);
      const nextLeft = Math.round(left);
      setCoords((prev) =>
        prev && prev.top === nextTop && prev.left === nextLeft
          ? prev
          : { top: nextTop, left: nextLeft },
      );
    }

    updatePosition();
    window.addEventListener('resize', updatePosition);
    const onScroll = (event: Event) => {
      const target = event.target;
      if (panelRef.current && target instanceof Node && panelRef.current.contains(target)) {
        return;
      }
      if (
        target === window ||
        target === document ||
        (target instanceof Node &&
          (target === document.documentElement ||
            target === document.body ||
            (triggerRef.current !== null && target.contains(triggerRef.current))))
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, floating, align]);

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
      if (floating) {
        e.preventDefault();
        close(true);
      } else {
        setOpen(false);
      }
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

  const panel = open ? (
    <div
      ref={panelRef}
      id={panelId}
      role="menu"
      aria-label={label}
      className={[
        'ui-menu-panel',
        `ui-menu-panel--${align}`,
        floating ? 'ui-menu-panel--floating' : '',
        panelClassName ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        floating && coords ? { top: `${coords.top}px`, left: `${coords.left}px` } : undefined
      }
      onKeyDown={onPanelKeyDown}
    >
      {children}
    </div>
  ) : null;

  return (
    <MenuContext.Provider value={{ close }}>
      <div ref={rootRef} className={['ui-menu', className ?? ''].filter(Boolean).join(' ')}>
        {trigger(triggerProps, open)}
        {floating && panel && typeof document !== 'undefined'
          ? createPortal(panel, document.body)
          : panel}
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
