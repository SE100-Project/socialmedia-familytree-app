import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { buildMonthGrid } from './calendar-model';
import { MonthGrid } from './MonthGrid';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mockMinWidth(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('min-width') ? matches : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
}

describe('MonthGrid — bàn phím trên điện thoại và nhãn đọc màn hình ở bản rộng', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    setLanguage('vi');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('bản điện thoại: chỉ ngày đang chọn có tabIndex=0, mũi tên và Home/End di chuyển trong lưới', async () => {
    mockMinWidth(false);
    // Tháng 12/2026: ô 0 là 2026-11-30 (T2), hôm nay 2026-12-23 (T4, hàng 3 cột 2, index 23).
    const grid = buildMonthGrid('2026-12', '2026-12-23');
    const cells = grid.weeks.flat();

    await act(async () => {
      root.render(
        <MemoryRouter>
          <MonthGrid grid={grid} items={[]} isUpdating={false} />
        </MemoryRouter>,
      );
    });

    const buttons = () => Array.from(container.querySelectorAll<HTMLButtonElement>('.cal-day-btn'));
    const tabStops = () => buttons().filter((b) => b.tabIndex === 0);

    expect(tabStops().map((b) => b.dataset.dayDate)).toEqual(['2026-12-23']);
    expect(buttons().filter((b) => b.tabIndex === -1)).toHaveLength(cells.length - 1);

    const press = async (key: string) => {
      const current = tabStops()[0];
      await act(async () => {
        current.focus();
        current.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    };

    // Phải (+1): 24/12, Trái (-1): 23/12, Lên (-7): 16/12, Xuống (+7): 23/12
    await press('ArrowRight');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-24');
    expect(tabStops().map((b) => b.dataset.dayDate)).toEqual(['2026-12-24']);

    await press('ArrowLeft');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-23');

    await press('ArrowUp');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-16');

    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-23');

    // Home về đầu tuần (T2: 2026-12-21), End về cuối tuần (CN: 2026-12-27)
    await press('Home');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-21');
    expect(container.querySelector('.cal-day-list .cal-card-title')?.textContent).toContain(
      '21/12/2026',
    );

    await press('End');
    expect(document.activeElement?.getAttribute('data-day-date')).toBe('2026-12-27');

    // Không vượt khỏi biên trên và biên dưới của lưới
    const firstBtn = buttons()[0];
    await act(async () => {
      firstBtn.click();
    });
    await press('ArrowLeft');
    expect(tabStops()[0].dataset.dayDate).toBe(cells[0].date);
    await press('ArrowUp');
    expect(tabStops()[0].dataset.dayDate).toBe(cells[0].date);

    const lastBtn = buttons()[cells.length - 1];
    await act(async () => {
      lastBtn.click();
    });
    await press('ArrowRight');
    expect(tabStops()[0].dataset.dayDate).toBe(cells[cells.length - 1].date);
    await press('ArrowDown');
    expect(tabStops()[0].dataset.dayDate).toBe(cells[cells.length - 1].date);
  });

  it('bản rộng: ô ngày có nhãn đọc đủ ngày dương và âm, hai số hiển thị đặt aria-hidden', async () => {
    mockMinWidth(true);
    const grid = buildMonthGrid('2026-12', '2026-12-23');

    await act(async () => {
      root.render(
        <MemoryRouter>
          <MonthGrid grid={grid} items={[]} isUpdating={false} />
        </MemoryRouter>,
      );
    });

    const todayCell = container.querySelector('.cal-day.is-today')!;
    const hiddenLabel = todayCell.querySelector('.cal-day-numbers .visually-hidden');
    expect(hiddenLabel?.textContent).toContain('23/12/2026');
    expect(hiddenLabel?.textContent).toContain('15 tháng 11 âm');
    expect(todayCell.querySelector('.cal-day-solar')?.getAttribute('aria-hidden')).toBe('true');
    expect(todayCell.querySelector('.cal-day-lunar')?.getAttribute('aria-hidden')).toBe('true');
  });
});
