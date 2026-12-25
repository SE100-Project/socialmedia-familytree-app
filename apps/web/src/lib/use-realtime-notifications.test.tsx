// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { getToken, setToken } from './api';
import { NOTIFICATION_QUERY_KEYS } from './notifications-api';
import { useRealtimeNotifications } from './use-realtime-notifications';

function createSseController() {
  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      streamController = ctrl;
    },
  });

  return {
    response: new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    }),
    send(chunk: string) {
      streamController?.enqueue(encoder.encode(chunk));
    },
    close() {
      try {
        streamController?.close();
      } catch {
        /* đã đóng */
      }
    },
  };
}

function Harness({ userId }: { userId?: string }) {
  const { status, isPollingFallback } = useRealtimeNotifications(userId);
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="fallback">{String(isPollingFallback)}</span>
    </div>
  );
}

function renderHarness(queryClient: QueryClient, userId?: string, extra?: ReactNode) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Harness userId={userId} />
        {extra}
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setToken(null);
});

describe('useRealtimeNotifications', () => {
  it('nhận tín hiệu SSE cập nhật badge tức thì, không toast lần đầu, toast + invalidate khi có tin mới', async () => {
    setToken('jwt-token-1');
    const sse = createSseController();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sse.response);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/notifications/stream',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer jwt-token-1' }),
        }),
      );
      expect(screen.getByTestId('status').textContent).toBe('connected');
    });

    // Tín hiệu đầu tiên chỉ đặt baseline, không hiện toast và không invalidate danh sách
    await act(async () => {
      sse.send('event: notifications\ndata: {"unreadCount":2,"latestAt":"2026-12-25T10:00:00.000Z"}\n\n');
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(NOTIFICATION_QUERY_KEYS.unreadCount('acc-1'))).toEqual({
        count: 2,
      });
    });
    expect(screen.queryByText(/thông báo mới/)).toBeNull();
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Tín hiệu thứ hai tăng số chưa đọc -> cập nhật badge, invalidate preview/list và hiện toast
    await act(async () => {
      sse.send('event: notifications\ndata: {"unreadCount":4,"latestAt":"2026-12-25T10:01:00.000Z"}\n\n');
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(NOTIFICATION_QUERY_KEYS.unreadCount('acc-1'))).toEqual({
        count: 4,
      });
      expect(screen.getByText('Bạn có 2 thông báo mới.')).toBeTruthy();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: NOTIFICATION_QUERY_KEYS.preview('acc-1'),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['notifications', 'list', 'acc-1'],
    });

    sse.close();
  });

  it('khi server trả 503 thì chuyển sang polling dự phòng', async () => {
    setToken('jwt-token-503');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 503 }));
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('polling');
      expect(screen.getByTestId('fallback').textContent).toBe('true');
    });
  });

  it('khi server trả 401 thì dừng hẳn, không nối lại và xóa token', async () => {
    setToken('jwt-expired');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 401 }));
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(getToken()).toBeNull();
      expect(screen.getByTestId('status').textContent).toBe('idle');
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('tự nối lại khi luồng bị đóng và abort kết nối khi unmount', async () => {
    vi.useFakeTimers();
    setToken('jwt-reconnect');
    const sse1 = createSseController();
    const sse2 = createSseController();
    let capturedSignal2: AbortSignal | undefined;

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => sse1.response)
      .mockImplementationOnce(async (_url, init) => {
        capturedSignal2 = init?.signal as AbortSignal | undefined;
        return sse2.response;
      });

    const queryClient = new QueryClient();
    const { unmount } = renderHarness(queryClient, 'acc-1');

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Server đóng luồng đầu
    await act(async () => {
      sse1.close();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Đợi hết backoff + jitter lần 1 (~2s–2.5s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(capturedSignal2?.aborted).toBe(false);

    unmount();
    expect(capturedSignal2?.aborted).toBe(true);
    sse2.close();
  });

  it('không mở SSE khi chưa có token và bật polling dự phòng', async () => {
    setToken(null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('polling');
      expect(screen.getByTestId('fallback').textContent).toBe('true');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
