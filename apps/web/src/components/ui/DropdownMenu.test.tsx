import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioItem,
} from './DropdownMenu';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function TestHarness({
  onAction,
}: {
  onAction: () => void;
}) {
  const [direction, setDirection] = useState<'TB' | 'LR'>('TB');
  const [compact, setCompact] = useState(false);

  return (
    <MemoryRouter>
      <DropdownMenu
        label="Tùy chọn xem"
        trigger={(props) => (
          <button type="button" {...props}>
            Mở menu
          </button>
        )}
      >
        <DropdownMenuRadioItem
          checked={direction === 'TB'}
          onSelect={() => setDirection('TB')}
        >
          Cây dọc
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem
          checked={direction === 'LR'}
          onSelect={() => setDirection('LR')}
        >
          Cây ngang
        </DropdownMenuRadioItem>
        <DropdownMenuCheckboxItem
          checked={compact}
          onSelect={() => setCompact((v) => !v)}
        >
          Thẻ gọn
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={false} disabled onSelect={onAction}>
          Mục bị khóa
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem onSelect={onAction}>Tải lại</DropdownMenuItem>
      </DropdownMenu>
    </MemoryRouter>
  );
}

describe('DropdownMenu — menuitemcheckbox và điều hướng bàn phím', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('bật tắt aria-checked trên menuitemcheckbox và bỏ qua mục bị khóa khi dùng phím mũi tên', async () => {
    const onAction = vi.fn();
    await act(async () => {
      root.render(<TestHarness onAction={onAction} />);
    });

    const trigger = container.querySelector('button')!;
    expect(trigger.getAttribute('aria-controls')).toBeNull();

    await act(async () => {
      trigger.click();
    });

    const menu = container.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);

    const checkbox = container.querySelector(
      '[role="menuitemcheckbox"]:not([aria-disabled="true"])',
    ) as HTMLButtonElement;
    expect(checkbox).not.toBeNull();
    expect(checkbox.getAttribute('aria-checked')).toBe('false');

    await act(async () => {
      checkbox.click();
    });
    expect(checkbox.getAttribute('aria-checked')).toBe('true');

    // Focus vào checkbox rồi nhấn ArrowDown -> nhảy qua mục bị khóa sang "Tải lại"
    await act(async () => {
      checkbox.focus();
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.textContent).toContain('Tải lại');

    // ArrowUp quay lại checkbox
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(document.activeElement).toBe(checkbox);

    // Chọn menuitemradio "Cây ngang"
    const horizontalRadio = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'),
    ).find((el) => el.textContent?.includes('Cây ngang'))!;
    expect(horizontalRadio.getAttribute('aria-checked')).toBe('false');
    await act(async () => {
      horizontalRadio.click();
    });
    expect(horizontalRadio.getAttribute('aria-checked')).toBe('true');

    // Escape đóng menu và trả tiêu điểm về nút mở
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Mở lại rồi pointerdown ngoài menu thì đóng
    await act(async () => {
      trigger.click();
    });
    expect(container.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBeNull();
  });
});

function FloatingHarness({ onAction }: { onAction: () => void }) {
  return (
    <MemoryRouter>
      <div data-testid="scroll-wrap" style={{ overflowX: 'auto' }}>
        <DropdownMenu
          floating
          label="Thao tác hàng"
          trigger={(props) => (
            <button type="button" {...props}>
              Thao tác
            </button>
          )}
        >
          <DropdownMenuItem onSelect={onAction}>Xem chi tiết</DropdownMenuItem>
          <DropdownMenuItem onSelect={onAction}>Đảo khoản này</DropdownMenuItem>
        </DropdownMenu>
      </div>
    </MemoryRouter>
  );
}

describe('DropdownMenu — floating', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('vẽ bảng ra ngoài khung cuộn, bấm trong bảng không đóng, Escape và Tab trả tiêu điểm về nút, cuộn thì đóng', async () => {
    const onAction = vi.fn();
    await act(async () => {
      root.render(<FloatingHarness onAction={onAction} />);
    });

    const scrollWrap = container.querySelector('[data-testid="scroll-wrap"]') as HTMLDivElement;
    const trigger = scrollWrap.querySelector('button') as HTMLButtonElement;

    // Mở menu -> bảng nằm trực tiếp trong document.body, ngoài khung cuộn
    await act(async () => {
      trigger.click();
    });

    expect(scrollWrap.querySelector('[role="menu"]')).toBeNull();
    const menu = document.body.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();
    expect(menu.parentElement).toBe(document.body);
    expect(menu.classList.contains('ui-menu-panel--floating')).toBe(true);
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.style.top).toMatch(/^\d+px$/);
    expect(menu.style.left).toMatch(/^\d+px$/);

    const firstItem = menu.querySelector('[role="menuitem"]') as HTMLButtonElement;
    expect(document.activeElement).toBe(firstItem);

    // pointerdown trong bảng nổi không đóng menu
    await act(async () => {
      firstItem.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(document.body.querySelector('[role="menu"]')).toBe(menu);

    // Cuộn bên trong chính bảng nổi không đóng menu
    await act(async () => {
      menu.dispatchEvent(new Event('scroll'));
    });
    expect(document.body.querySelector('[role="menu"]')).toBe(menu);

    // Escape đóng bảng và trả tiêu điểm về nút mở
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Mở lại rồi nhấn Tab -> đóng bảng và trả tiêu điểm về nút mở
    await act(async () => {
      trigger.click();
    });
    const menuAfterReopen = document.body.querySelector('[role="menu"]') as HTMLElement;
    expect(menuAfterReopen).not.toBeNull();
    await act(async () => {
      menuAfterReopen.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Mở lại rồi cuộn khung cuộn chứa nút -> đóng bảng
    await act(async () => {
      trigger.click();
    });
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      scrollWrap.dispatchEvent(new Event('scroll'));
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();

    // Mở lại rồi cuộn trang -> đóng bảng
    await act(async () => {
      trigger.click();
    });
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(new Event('scroll'));
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
  });
});
