import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useOptionalToast } from '../components/ui/Toast';
import { getToken, isMockMode, onAuthChange, setToken } from './api';
import {
  NOTIFICATION_QUERY_KEYS,
  NotificationStreamError,
  readNotificationStream,
  type NotificationStreamSignal,
  type NotificationStreamStatus,
  type UnreadCountResponse,
} from './notifications-api';

export const NOTIFICATION_FALLBACK_POLL_MS = 30_000;
const BASE_RECONNECT_MS = 2_000;
const MAX_RECONNECT_MS = 30_000;
const STREAM_STABILITY_MS = 15_000;
const MAX_CONSECUTIVE_FAILURES_BEFORE_POLLING = 3;
const STREAM_RETRY_AFTER_POLLING_MS = 5 * 60_000;
const TOAST_COOLDOWN_MS = 3_000;

interface BaselineState {
  userId: string;
  initialized: boolean;
  unreadCount: number;
  latestAt: string | null;
}

export interface UseRealtimeNotificationsResult {
  status: NotificationStreamStatus;
  isPollingFallback: boolean;
}

function isNewerIso(next: string | null, prev: string | null): boolean {
  if (!next) return false;
  if (!prev) return true;
  const nextTime = Date.parse(next);
  const prevTime = Date.parse(prev);
  if (Number.isNaN(nextTime) || Number.isNaN(prevTime)) {
    return next !== prev;
  }
  return nextTime > prevTime;
}

function computeBackoffDelay(attempt: number, serverHintMs: number | null): number {
  const base = serverHintMs ? Math.max(BASE_RECONNECT_MS, serverHintMs) : BASE_RECONNECT_MS;
  const exp = Math.min(MAX_RECONNECT_MS, base * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 500);
  return Math.min(MAX_RECONNECT_MS, exp) + jitter;
}

/**
 * Kết nối kênh SSE `GET /api/notifications/stream` cho tài khoản hiện tại:
 * - Cập nhật tức thì badge số chưa đọc và làm mới danh sách khi có tín hiệu thay đổi.
 * - Hiện thông báo nhanh (toast) khi có thông báo mới (không báo ở lần đồng bộ đầu tiên).
 * - Tự nối lại với backoff khi rớt mạng hoặc bị đóng kết nối (tối đa 5 kết nối/tài khoản).
 * - Chuyển về polling dự phòng mỗi 30 giây khi nhận `503`, rớt mạng liên tiếp, ở chế độ mock,
 *   hoặc khi chưa có token.
 * - Dừng hẳn khi nhận `401`, khi đổi tài khoản, đăng xuất hoặc khi tab bị ẩn.
 */
export function useRealtimeNotifications(
  userId: string | undefined,
): UseRealtimeNotificationsResult {
  const queryClient = useQueryClient();
  const toast = useOptionalToast();
  const [status, setStatus] = useState<NotificationStreamStatus>('idle');
  const [authVersion, setAuthVersion] = useState(0);

  const baselineRef = useRef<BaselineState | null>(null);
  const lastToastAtRef = useRef(0);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    const unsubscribe = onAuthChange(() => {
      setAuthVersion((v) => v + 1);
    });
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      baselineRef.current = null;
      setStatus('idle');
      return;
    }

    if (baselineRef.current?.userId !== userId) {
      baselineRef.current = {
        userId,
        initialized: false,
        unreadCount: 0,
        latestAt: null,
      };
    }

    if (isMockMode()) {
      setStatus('polling');
      return;
    }

    const activeToken = getToken();
    if (!activeToken) {
      setStatus('idle');
      return;
    }

    let disposed = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let stabilityTimer: number | null = null;
    let consecutiveFailures = 0;
    let serverRetryHintMs: number | null = null;
    let unauthorizedStopped = false;
    let serverDisabledUntil = 0;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const clearStabilityTimer = () => {
      if (stabilityTimer !== null) {
        window.clearTimeout(stabilityTimer);
        stabilityTimer = null;
      }
    };

    const abortActiveStream = () => {
      clearStabilityTimer();
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    };

    const handleSignal = (signalData: NotificationStreamSignal) => {
      if (disposed || getToken() !== activeToken) return;

      setStatus('connected');

      queryClient.setQueryData<UnreadCountResponse>(
        NOTIFICATION_QUERY_KEYS.unreadCount(userId),
        { count: signalData.unreadCount },
      );

      const prev = baselineRef.current;
      if (!prev || prev.userId !== userId || !prev.initialized) {
        baselineRef.current = {
          userId,
          initialized: true,
          unreadCount: signalData.unreadCount,
          latestAt: signalData.latestAt,
        };
        return;
      }

      const hasChanged =
        signalData.unreadCount !== prev.unreadCount ||
        signalData.latestAt !== prev.latestAt;

      const delta = signalData.unreadCount - prev.unreadCount;
      const hasNewArrival =
        delta > 0 || (signalData.unreadCount > 0 && isNewerIso(signalData.latestAt, prev.latestAt));

      baselineRef.current = {
        userId,
        initialized: true,
        unreadCount: signalData.unreadCount,
        latestAt: signalData.latestAt,
      };

      if (hasChanged) {
        void queryClient.invalidateQueries({
          queryKey: NOTIFICATION_QUERY_KEYS.preview(userId),
        });
        void queryClient.invalidateQueries({
          queryKey: NOTIFICATION_QUERY_KEYS.lists(userId),
        });
      }

      if (hasNewArrival) {
        const nowMs = Date.now();
        if (nowMs - lastToastAtRef.current >= TOAST_COOLDOWN_MS) {
          lastToastAtRef.current = nowMs;
          const message =
            delta > 1 ? `Bạn có ${delta} thông báo mới.` : 'Bạn có thông báo mới.';
          toastRef.current?.show('info', message);
        }
      }
    };

    const scheduleReconnect = (delayMs: number, nextStatus: NotificationStreamStatus) => {
      if (disposed || unauthorizedStopped) return;
      clearReconnectTimer();
      setStatus(nextStatus);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!disposed && !unauthorizedStopped && document.visibilityState !== 'hidden') {
          void connect();
        }
      }, delayMs);
    };

    const connect = async () => {
      if (disposed || unauthorizedStopped) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setStatus('polling');
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }

      clearReconnectTimer();
      abortActiveStream();

      const controller = new AbortController();
      activeController = controller;
      setStatus(consecutiveFailures > 0 ? 'reconnecting' : 'connecting');

      const openedAt = Date.now();
      let receivedAnySignal = false;

      try {
        await readNotificationStream(activeToken, controller.signal, {
          onOpen: () => {
            if (!disposed && activeController === controller) {
              serverDisabledUntil = 0;
              setStatus('connected');
              clearStabilityTimer();
              stabilityTimer = window.setTimeout(() => {
                stabilityTimer = null;
                if (!disposed && activeController === controller) {
                  consecutiveFailures = 0;
                }
              }, STREAM_STABILITY_MS);
            }
          },
          onRetryHint: (retryMs) => {
            serverRetryHintMs = retryMs;
          },
          onSignal: (data) => {
            receivedAnySignal = true;
            handleSignal(data);
          },
        });

        if (disposed || controller.signal.aborted) return;

        // Máy chủ đóng luồng (vd: vượt quá 5 kết nối hoặc khởi động lại):
        // chỉ đặt lại bộ đếm khi luồng đã sống ổn định >= 15s; đóng nhanh thì lùi dần.
        const lifetimeMs = Date.now() - openedAt;
        if (receivedAnySignal && lifetimeMs >= STREAM_STABILITY_MS) {
          consecutiveFailures = 1;
        } else {
          consecutiveFailures += 1;
        }

        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES_BEFORE_POLLING) {
          serverDisabledUntil = Date.now() + STREAM_RETRY_AFTER_POLLING_MS;
          scheduleReconnect(STREAM_RETRY_AFTER_POLLING_MS, 'polling');
        } else {
          scheduleReconnect(
            computeBackoffDelay(consecutiveFailures, serverRetryHintMs),
            'reconnecting',
          );
        }
      } catch (err) {
        if (disposed || controller.signal.aborted) return;

        if (err instanceof NotificationStreamError) {
          if (err.status === 401) {
            unauthorizedStopped = true;
            setStatus('idle');
            if (getToken() === activeToken) {
              setToken(null);
            }
            return;
          }
          if (err.status === 503) {
            serverDisabledUntil = Date.now() + STREAM_RETRY_AFTER_POLLING_MS;
            scheduleReconnect(STREAM_RETRY_AFTER_POLLING_MS, 'polling');
            return;
          }
        }

        consecutiveFailures += 1;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES_BEFORE_POLLING) {
          serverDisabledUntil = Date.now() + STREAM_RETRY_AFTER_POLLING_MS;
          scheduleReconnect(STREAM_RETRY_AFTER_POLLING_MS, 'polling');
        } else {
          scheduleReconnect(
            computeBackoffDelay(consecutiveFailures, serverRetryHintMs),
            'reconnecting',
          );
        }
      } finally {
        clearStabilityTimer();
        if (activeController === controller) {
          activeController = null;
        }
      }
    };

    const resumeStreamOrCooldown = () => {
      if (disposed || unauthorizedStopped || activeController) return;
      if (serverDisabledUntil > 0) {
        const remainingMs = serverDisabledUntil - Date.now();
        if (remainingMs > 0) {
          scheduleReconnect(remainingMs, 'polling');
          return;
        }
        serverDisabledUntil = 0;
      }
      consecutiveFailures = 0;
      void connect();
    };

    const handleVisibilityChange = () => {
      if (disposed || unauthorizedStopped) return;
      if (document.visibilityState === 'hidden') {
        clearReconnectTimer();
        abortActiveStream();
        return;
      }
      resumeStreamOrCooldown();
    };

    const handleOnline = () => {
      if (disposed || unauthorizedStopped) return;
      resumeStreamOrCooldown();
    };

    const handleOffline = () => {
      if (disposed) return;
      clearReconnectTimer();
      abortActiveStream();
      setStatus('polling');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    void connect();

    return () => {
      disposed = true;
      clearReconnectTimer();
      abortActiveStream();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [userId, authVersion, queryClient]);

  return {
    status,
    isPollingFallback: Boolean(userId) && status !== 'connected' && status !== 'idle',
  };
}
