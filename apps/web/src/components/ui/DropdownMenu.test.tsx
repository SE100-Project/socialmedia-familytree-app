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
    await act(async () => {
      trigger.click();
    });

    const menu = container.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).not.toBeNull();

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
    expect(document.activeElement).toBe(trigger);
  });
});
