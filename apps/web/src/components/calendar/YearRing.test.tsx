import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventView } from '../../lib/events-api';
import { setLanguage } from '../../lib/i18n';
import { solarToLunar } from '../../lib/lunar';
import { tetInRange, toCalendarItems } from './calendar-model';
import { YearRing } from './YearRing';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = '2026-12-23';

function makeEvent(id: string, title: string, date: string, kind: EventView['kind']): EventView {
  return {
    id,
    title,
    kind,
    solarDate: date,
    occurrenceDate: date,
    lunarDate: { ...solarToLunar(date), label: '', fullLabel: '' },
    location: null,
  } as EventView;
}

describe('YearRing — phân biệt hình chấm và điều hướng phím qua mốc Tết', () => {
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

  it('vẽ hình thoi cho ngày giỗ, tròn đặc cho sự kiện họ, vòng rỗng cho Tết và đưa Tết vào chuỗi phím mũi tên', async () => {
    const items = toCalendarItems(
      [
        makeEvent('ev-gio', 'Giỗ cụ tổ', '2027-01-10', 'LICH_GIO'),
        makeEvent('ev-hop', 'Họp họ đầu xuân', '2027-03-01', 'SU_KIEN_THUONG'),
      ],
      tetInRange(TODAY, '2027-12-22'),
    );
    // Thứ tự theo ngày: ev-gio (10/1), tet:2027 (06/02), ev-hop (01/03)
    expect(items.map((item) => item.key)).toEqual([
      'ev-gio:2027-01-10',
      'tet:2027',
      'ev-hop:2027-03-01',
    ]);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <YearRing items={items} today={TODAY} />
        </MemoryRouter>,
      );
    });

    const gioDot = container.querySelector('[data-dot="ev-gio:2027-01-10"]')!;
    const tetDot = container.querySelector<SVGGElement>('[data-dot="tet:2027"]')!;
    const hopDot = container.querySelector('[data-dot="ev-hop:2027-03-01"]')!;

    // Phân biệt hình dạng theo loại
    expect(gioDot.querySelector('polygon.cal-dot-shape')).not.toBeNull();
    expect(hopDot.querySelector('circle.cal-dot-shape:not(.cal-dot-shape--ring)')).not.toBeNull();
    expect(tetDot.querySelector('circle.cal-dot-shape.cal-dot-shape--ring')).not.toBeNull();

    // Mốc Tết là <g role="img" tabIndex aria-label data-dot> và có vùng chạm .cal-dot-hit
    expect(tetDot.tagName.toLowerCase()).toBe('g');
    expect(tetDot.getAttribute('role')).toBe('img');
    expect(tetDot.getAttribute('tabindex')).toBe('-1');
    expect(tetDot.getAttribute('aria-label')).toContain('Tết');
    expect(tetDot.querySelector('circle.cal-dot-hit')).not.toBeNull();

    // Ban đầu tâm hiển thị sự kiện gần nhất (Giỗ cụ tổ) và tabIndex=0 nằm ở đó
    expect(gioDot.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('.cal-ring-title')?.textContent).toBe('Giỗ cụ tổ');

    const svg = container.querySelector('svg.cal-ring-svg')!;

    // Nhấn ArrowRight chuyển từ Giỗ cụ tổ sang mốc Tết, chữ ở giữa đổi sang Tết
    await act(async () => {
      (gioDot as HTMLElement).focus();
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement).toBe(tetDot);
    expect(tetDot.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('.cal-ring-title')?.textContent).toContain('Tết');

    // Nhấn ArrowRight tiếp sang Họp họ đầu xuân
    await act(async () => {
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement).toBe(hopDot);
    expect(container.querySelector('.cal-ring-title')?.textContent).toBe('Họp họ đầu xuân');

    // Blur khỏi chấm trả chữ ở giữa về sự kiện gần nhất
    await act(async () => {
      (hopDot as HTMLElement).blur();
    });
    expect(container.querySelector('.cal-ring-title')?.textContent).toBe('Giỗ cụ tổ');
  });
});
