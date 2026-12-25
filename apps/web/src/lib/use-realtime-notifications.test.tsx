// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import * as apiModule from './api';
import { getToken, setToken } from './api';
import { NOTIFICATION_QUERY_KEYS } from './notifications-api';
import { useRealtimeNotifications } from './use-realtime-notifications';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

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
  setVisibility('visible');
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
      queryKey: NOTIFICATION_QUERY_KEYS.lists('acc-1'),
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

  it('không mở SSE và giữ trạng thái idle khi chưa có token ở chế độ API thật', async () => {
    setToken(null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('idle');
      expect(screen.getByTestId('fallback').textContent).toBe('false');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('bật polling dự phòng ở chế độ mock và không mở SSE', async () => {
    vi.spyOn(apiModule, 'isMockMode').mockReturnValue(true);
    setToken('mock-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('polling');
      expect(screen.getByTestId('fallback').textContent).toBe('true');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('từ chối phản hồi 200 OK không phải text/event-stream (vd text/html fallback)', async () => {
    vi.useFakeTimers();
    setToken('jwt-html');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<html>SPA fallback</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    const queryClient = new QueryClient();

    renderHarness(queryClient, 'acc-1');

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('status').textContent).toBe('reconnecting');
    expect(screen.getByTestId('fallback').textContent).toBe('true');
  });

  it('sau 503 chuyển tab đi/về vẫn giữ lịch thử lại 5 phút, và sau khi hồi phục 200 OK chuyển tab vẫn mở lại SSE', async () => {
    vi.useFakeTimers();
    setToken('jwt-503-recover');
    const sseRecovered1 = createSseController();
    const sseRecovered2 = createSseController();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(sseRecovered1.response)
      .mockResolvedValueOnce(sseRecovered2.response);

    const queryClient = new QueryClient();
    renderHarness(queryClient, 'acc-1');

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status').textContent).toBe('polling');

    // Trong thời gian chờ 5 phút, chuyển tab sang hidden rồi quay lại visible
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      setVisibility('hidden');
      await vi.advanceTimersByTimeAsync(60_000);
      setVisibility('visible');
    });
    // Chưa hết 5 phút nên chưa gọi lại ngay
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status').textContent).toBe('polling');

    // Hết 3 phút còn lại -> tự thử nối lại SSE và hồi phục 200 OK
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('status').textContent).toBe('connected');

    // Sau khi đã hồi phục, chuyển tab đi/về vẫn mở lại SSE bình thường
    await act(async () => {
      setVisibility('hidden');
      setVisibility('visible');
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('status').textContent).toBe('connected');

    sseRecovered1.close();
    sseRecovered2.close();
  });

  it('bị server gửi tín hiệu đầu rồi đóng luồng nhanh 3 lần liên tiếp sẽ tăng backoff và chuyển sang polling', async () => {
    vi.useFakeTimers();
    setToken('jwt-evicted');

    const createQuickCloseStream = () => {
      const sse = createSseController();
      sse.send('event: notifications\ndata: {"unreadCount":1,"latestAt":"2026-12-25T10:00:00.000Z"}\n\n');
      sse.close();
      return sse.response;
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => createQuickCloseStream())
      .mockImplementationOnce(async () => createQuickCloseStream())
      .mockImplementationOnce(async () => createQuickCloseStream());

    const queryClient = new QueryClient();
    renderHarness(queryClient, 'acc-1');

    // Lần 1 đóng nhanh -> failure = 1 -> reconnecting (~2s-2.5s)
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status').textContent).toBe('reconnecting');

    // Lần 2 sau ~2.6s -> failure = 2 -> reconnecting (~4s-4.5s)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_600);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('status').textContent).toBe('reconnecting');

    // Sau 2.6s chưa gọi lần 3 vì backoff đã tăng lên ~4s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_600);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Đủ ~4.6s -> gọi lần 3 -> failure = 3 -> chuyển hẳn sang polling dự phòng
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('status').textContent).toBe('polling');
    expect(screen.getByTestId('fallback').textContent).toBe('true');
  });
});
