import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { MonthlyBars, type MonthlyBarItem } from './MonthlyBars';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

const MONTHS: MonthlyBarItem[] = [
  {
    key: '2026-11',
    label: '11',
    fullLabel: 'Tháng 11/2026',
    income: 1_500_000,
    expense: 500_000,
  },
  {
    key: '2026-12',
    label: '12',
    fullLabel: 'Tháng 12/2026',
    income: 2_000_000,
    expense: 700_000,
  },
];

describe('MonthlyBars', () => {
  it('bỏ nhãn Triệu đồng và giữ nhãn Chi cho khoản chi', () => {
    const { container } = render(
      <MonthlyBars months={MONTHS} isLoading={false} isError={false} onRetry={vi.fn()} />,
    );

    expect(screen.queryByText('Triệu đồng')).toBeNull();
    expect(container.querySelector('.fd-bars-unit')).toBeNull();
    expect(container.querySelector('.fd-bars-legend')?.textContent).toContain('Chi');
  });

  it('bảng nhỏ nằm ngoài nút, cùng cấp trong khung relative, dùng aria-hidden và không đặt aria-describedby hay role tooltip', () => {
    const { container } = render(
      <MonthlyBars months={MONTHS} isLoading={false} isError={false} onRetry={vi.fn()} />,
    );

    const bar1 = screen.getByRole('button', { name: /Tháng 11\/2026/ });
    fireEvent.mouseEnter(bar1);

    const tip = container.querySelector('.fd-bars-tip') as HTMLElement | null;
    expect(tip).not.toBeNull();
    expect(bar1.contains(tip)).toBe(false);
    expect(tip?.parentElement).toBe(bar1.parentElement);
    expect(tip?.hasAttribute('id')).toBe(false);
    expect(tip?.getAttribute('aria-hidden')).toBe('true');
    expect(tip?.getAttribute('role')).toBeNull();
    expect(bar1.getAttribute('aria-describedby')).toBeNull();
  });

  it('rê chuột từ cột vào bảng nhỏ giữ bảng mở, nhấn Escape hoặc rời khỏi khung thì ẩn', () => {
    const { container } = render(
      <MonthlyBars months={MONTHS} isLoading={false} isError={false} onRetry={vi.fn()} />,
    );

    const bar1 = screen.getByRole('button', { name: /Tháng 11\/2026/ });
    fireEvent.mouseEnter(bar1);

    const tip = container.querySelector('.fd-bars-tip') as HTMLElement;
    expect(tip).not.toBeNull();

    fireEvent.mouseLeave(bar1, { relatedTarget: tip });
    expect(container.querySelector('.fd-bars-tip')).not.toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector('.fd-bars-tip')).toBeNull();

    fireEvent.mouseEnter(bar1);
    expect(container.querySelector('.fd-bars-tip')).not.toBeNull();
    fireEvent.mouseLeave(bar1.parentElement!);
    expect(container.querySelector('.fd-bars-tip')).toBeNull();
  });

  it('chạm vào cột đang hiện thì ẩn, chạm cột khác thì chuyển', () => {
    const { container } = render(
      <MonthlyBars months={MONTHS} isLoading={false} isError={false} onRetry={vi.fn()} />,
    );

    const bar1 = screen.getByRole('button', { name: /Tháng 11\/2026/ });
    const bar2 = screen.getByRole('button', { name: /Tháng 12\/2026/ });

    fireEvent.click(bar1);
    expect(container.querySelector('.fd-bars-tip')?.textContent).toContain('Tháng 11/2026');

    fireEvent.click(bar2);
    expect(container.querySelector('.fd-bars-tip')?.textContent).toContain('Tháng 12/2026');

    fireEvent.click(bar2);
    expect(container.querySelector('.fd-bars-tip')).toBeNull();
  });
});
