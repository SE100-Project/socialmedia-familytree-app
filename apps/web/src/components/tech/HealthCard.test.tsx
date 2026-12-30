import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { HealthCard } from './HealthCard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

describe('HealthCard: định dạng thời gian theo ngôn ngữ', () => {
  it('định dạng giờ theo vi-VN và đổi sang en-GB ngay khi chuyển ngôn ngữ mà không gọi lại API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const timeSpy = vi
      .spyOn(Date.prototype, 'toLocaleTimeString')
      .mockImplementation((locales) => (locales === 'en-GB' ? '09:05:07' : '09:05:07 SA'));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <HealthCard />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Kiểm tra lúc 09:05:07 SA')).toBeTruthy();
    expect(timeSpy).toHaveBeenCalledWith('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    act(() => setLanguage('en'));

    const timeNode = document.querySelector('.tc-health-time');
    expect(timeNode?.textContent).toContain('09:05:07');
    expect(timeNode?.textContent).not.toContain('09:05:07 SA');
    expect(timeSpy).toHaveBeenCalledWith('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
