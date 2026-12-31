import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { usePopover } from './use-popover';

function PopoverContent() {
  const { open, toggle, popoverId, wrapRef, triggerRef } = usePopover();
  return (
    <>
      <div ref={wrapRef}>
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          onClick={toggle}
        >
          Mở bảng
        </button>
        {open && (
          <div id={popoverId} role="dialog" aria-label="Bảng nổi">
            <button type="button">Mục 1</button>
            <button type="button">Mục 2</button>
          </div>
        )}
      </div>
      <button type="button">Nút ngoài</button>
    </>
  );
}

function PopoverHarness() {
  return (
    <MemoryRouter>
      <PopoverContent />
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
});

describe('usePopover: focusin', () => {
  it('đóng bảng khi Tab ra phần tử ngoài wrapRef và không giành lại tiêu điểm', () => {
    render(<PopoverHarness />);
    const trigger = screen.getByRole('button', { name: 'Mở bảng' });
    const outside = screen.getByRole('button', { name: 'Nút ngoài' });

    fireEvent.click(trigger);
    const item2 = screen.getByRole('button', { name: 'Mục 2' });
    act(() => {
      item2.focus();
      outside.focus();
    });

    expect(screen.queryByRole('dialog', { name: 'Bảng nổi' })).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('giữ bảng mở khi Tab sang phần tử khác bên trong bảng', () => {
    render(<PopoverHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Mở bảng' }));

    const item1 = screen.getByRole('button', { name: 'Mục 1' });
    const item2 = screen.getByRole('button', { name: 'Mục 2' });
    act(() => {
      item1.focus();
      item2.focus();
    });

    expect(screen.getByRole('dialog', { name: 'Bảng nổi' })).toBeTruthy();
    expect(document.activeElement).toBe(item2);
  });

  it('giữ bảng mở khi tiêu điểm về body rồi đóng khi focus vào nút ngoài', () => {
    render(<PopoverHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Mở bảng' }));

    const item1 = screen.getByRole('button', { name: 'Mục 1' });
    const outside = screen.getByRole('button', { name: 'Nút ngoài' });
    act(() => {
      item1.focus();
      item1.blur();
    });

    expect(document.activeElement).toBe(document.body);
    expect(screen.getByRole('dialog', { name: 'Bảng nổi' })).toBeTruthy();

    act(() => {
      outside.focus();
    });

    expect(screen.queryByRole('dialog', { name: 'Bảng nổi' })).toBeNull();
    expect(document.activeElement).toBe(outside);
  });
});
