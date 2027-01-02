// Client mỏng gọi REST API. Token lưu tạm trong bộ nhớ + sessionStorage (cân nhắc cookie httpOnly ở bản sau).
let token: string | null = null;
try {
  token = sessionStorage.getItem('accessToken');
} catch {
  /* sessionStorage có thể bị chặn */
}

/** `sameAccount`: chỉ thay token của tài khoản đang đăng nhập, dữ liệu đã tải vẫn đúng. */
export interface AuthChange {
  sameAccount: boolean;
}

const AUTH_SYNC_CHANNEL = 'giapha-auth-sync';
export const DEFAULT_API_TIMEOUT_MS = 20_000;
let inFlightRefresh: Promise<string | null> | null = null;

/** Đặt lại trạng thái single-flight refresh giữa các ca kiểm thử. */
export function __resetRefreshStateForTest(): void {
  inFlightRefresh = null;
}

function isAuthEndpointNoRefresh(path: string): boolean {
  const cleanPath = path.split('?')[0];
  return (
    cleanPath === '/auth/refresh' ||
    cleanPath === '/auth/logout' ||
    cleanPath === '/auth/login' ||
    cleanPath === '/auth/google'
  );
}

/**
 * Thử xin accessToken mới từ cookie HttpOnly refresh token.
 * Gộp các lượt gọi đồng thời thành một request POST /api/auth/refresh duy nhất (single-flight).
 */
export async function tryRefreshAccessToken(): Promise<string | null> {
  if (inFlightRefresh) return inFlightRefresh;

  const task = (async (): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { accessToken?: unknown } | null;
      if (typeof data?.accessToken === 'string' && data.accessToken.trim()) {
        replaceToken(data.accessToken);
        return data.accessToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      if (inFlightRefresh === task) {
        inFlightRefresh = null;
      }
    }
  })();

  inFlightRefresh = task;
  return task;
}

export interface ApiRequestInit extends RequestInit {
  /**
   * Bỏ qua việc tự xóa phiên đăng nhập khi nhận HTTP 401.
   * Chỉ dùng cho các endpoint kiểm tra thông tin xác thực không mang phiên (đăng nhập, xác minh mã khôi phục).
   */
  skipAuthReset?: boolean;
  /** Thời gian chờ tối đa (ms) tính cả lúc đọc phần thân phản hồi. Đặt 0 hoặc Infinity để tắt timeout. */
  timeoutMs?: number;
}

const authListeners = new Set<(change: AuthChange) => void>();
const crossTabLogoutListeners = new Set<(accountId: string | null) => void>();
let authSyncChannel: BroadcastChannel | null = null;

function ensureAuthSyncChannel(): BroadcastChannel | null {
  if (authSyncChannel) return authSyncChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    authSyncChannel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    authSyncChannel.onmessage = (event: MessageEvent<{ type?: string; accountId?: string | null }>) => {
      if (event.data?.type === 'LOGOUT') {
        const accountId = typeof event.data.accountId === 'string' ? event.data.accountId : null;
        crossTabLogoutListeners.forEach((listener) => listener(accountId));
      }
    };
    return authSyncChannel;
  } catch {
    return null;
  }
}

ensureAuthSyncChannel();

/**
 * Phát tín hiệu đăng xuất sang các tab khác cùng tài khoản.
 * Chỉ gọi khi người dùng chủ động bấm Đăng xuất — KHÔNG gọi khi một tab nhận 401 tự hết phiên.
 */
export function broadcastLogout(accountId?: string | null) {
  try {
    ensureAuthSyncChannel()?.postMessage({
      type: 'LOGOUT',
      accountId: accountId ?? null,
    });
  } catch {
    /* bỏ qua nếu BroadcastChannel không khả dụng */
  }
}

export function onCrossTabLogout(listener: (accountId: string | null) => void) {
  crossTabLogoutListeners.add(listener);
  return () => crossTabLogoutListeners.delete(listener);
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getToken(): string | null {
  return token;
}

function storeToken(t: string | null, change: AuthChange) {
  token = t;
  try {
    if (t) sessionStorage.setItem('accessToken', t);
    else sessionStorage.removeItem('accessToken');
  } catch {
    /* bỏ qua */
  }
  authListeners.forEach((listener) => listener(change));
}

export function setToken(t: string | null) {
  storeToken(t, { sameAccount: false });
}

/** Thay token của cùng một tài khoản (vd sau khi đổi mật khẩu): giữ nguyên dữ liệu và trang đang mở. */
export function replaceToken(t: string) {
  storeToken(t, { sameAccount: true });
}

export function onAuthChange(listener: (change: AuthChange) => void) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function isMockMode(): boolean {
  return import.meta.env.VITE_USE_MOCK === 'true';
}

export function sanitizeUiMessage(message: string): string {
  return message
    // Bỏ cả cụm trong ngoặc có mã nội bộ, vd "(bắt buộc theo BR-12 / UC-05)", "(B1-05)"
    .replace(/\s*\([^)]*\b(?:UC|FR|BR|NFR|ADR|B\d|F\d)-\d+[^)]*\)/gi, '')
    .replace(/\s*\((?:UC|BR|FR|NFR|ADR)-\d+(?:\s*\/\s*(?:UC|BR|FR|NFR|ADR)-\d+)*\)/gi, '')
    .replace(/\s*\((?:TECH_SUPPORT|CLAN_HEAD|BRANCH_HEAD|TOTP|REMOVED|PENDING|APPROVED|REJECTED|CANCELLED)\)/gi, '')
    .replace(/\b(?:UC|BR|FR|NFR|ADR)-\d+\b/gi, '')
    .replace(/\bTECH_SUPPORT\b/g, 'Kỹ thuật viên')
    .replace(/\bCLAN_HEAD\b/g, 'Trưởng họ')
    .replace(/\bBRANCH_HEAD\b/g, 'Trưởng chi')
    .replace(/\bTOTP\b/g, 'mã xác thực')
    .replace(/\bcursor\b/gi, 'vị trí trang')
    .replace(/\bUUID\b/g, 'mã định danh')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

function normalizeHeaders(input?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!input) return result;
  if (typeof Headers !== 'undefined' && input instanceof Headers) {
    input.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(input)) {
    for (const [key, value] of input) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export async function api<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const {
    skipAuthReset = false,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    ...fetchInit
  } = init;
  const requestToken = token;

  const maybeResetAuthOn401 = () => {
    // Chỉ xóa phiên khi request có mang token hiện tại (tránh request cũ hoặc form đăng nhập tự đá user)
    if (!skipAuthReset && requestToken !== null && token === requestToken) {
      setToken(null);
    }
  };

  // Inline kiểm tra env ngay trước dynamic import để Vite/Rollup loại bỏ hoàn toàn `mocks/handlers.ts` khỏi bundle production.
  if (import.meta.env.VITE_USE_MOCK === 'true') {
    try {
      const { mockApi } = await import('../mocks/handlers');
      return await mockApi<T>(path, fetchInit, requestToken);
    } catch (error) {
      if ((error as { status?: number }).status === 401) maybeResetAuthOn401();
      if (error instanceof ApiError) {
        throw new ApiError(sanitizeUiMessage(error.message), error.status, error.code);
      }
      throw error;
    }
  }

  const headers = normalizeHeaders(fetchInit.headers);
  const hasBody = fetchInit.body !== undefined && fetchInit.body !== null;
  const isFormData = typeof FormData !== 'undefined' && fetchInit.body instanceof FormData;
  if (hasBody && !isFormData && !hasHeader(headers, 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  if (requestToken && !hasHeader(headers, 'authorization')) {
    headers['Authorization'] = `Bearer ${requestToken}`;
  }

  const method = (fetchInit.method ?? 'GET').toUpperCase();
  const isWriteMethod =
    method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
  const timeoutMessage = isWriteMethod
    ? 'Yêu cầu quá thời gian chờ. Thay đổi có thể đã được ghi nhận, vui lòng tải lại để kiểm tra trước khi gửi lại.'
    : 'Yêu cầu quá thời gian chờ. Vui lòng thử lại.';

  const useTimeout = timeoutMs > 0 && Number.isFinite(timeoutMs);
  const callerSignal = fetchInit.signal ?? undefined;
  const controller = useTimeout ? new AbortController() : null;
  const effectiveSignal = controller ? controller.signal : callerSignal;
  let timedOut = false;

  const onCallerAbort = () => controller?.abort(callerSignal?.reason);
  if (controller && callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer =
    controller !== null
      ? globalThis.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    let res = await fetch(`/api${path}`, {
      ...fetchInit,
      credentials: fetchInit.credentials ?? 'include',
      headers,
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    });

    if (res.status === 401) {
      if (!skipAuthReset && requestToken !== null && !isAuthEndpointNoRefresh(path)) {
        const nextToken = await tryRefreshAccessToken();
        if (nextToken) {
          const retryHeaders: Record<string, string> = { ...headers };
          for (const key of Object.keys(retryHeaders)) {
            if (key.toLowerCase() === 'authorization') delete retryHeaders[key];
          }
          retryHeaders['Authorization'] = `Bearer ${nextToken}`;
          res = await fetch(`/api${path}`, {
            ...fetchInit,
            credentials: fetchInit.credentials ?? 'include',
            headers: retryHeaders,
            ...(effectiveSignal ? { signal: effectiveSignal } : {}),
          });
          if (res.status === 401 && token === nextToken) {
            setToken(null);
          }
        } else {
          maybeResetAuthOn401();
        }
      } else {
        maybeResetAuthOn401();
      }
    }
    if (!res.ok) {
      const body = await raceWithSignal(res.json(), effectiveSignal).catch((parseErr) => {
        if (timedOut || effectiveSignal?.aborted) throw parseErr;
        return {} as { message?: unknown; code?: unknown };
      });
      const rawMsg = body.message;
      const joined = Array.isArray(rawMsg)
        ? rawMsg.join(', ')
        : typeof rawMsg === 'string'
          ? rawMsg
          : 'Không thể xử lý yêu cầu. Vui lòng thử lại.';
      throw new ApiError(
        sanitizeUiMessage(joined) || `Lỗi ${res.status}`,
        res.status,
        typeof body.code === 'string' ? body.code : undefined,
      );
    }

    if (res.status === 204 || res.status === 205) {
      return undefined as T;
    }
    const contentLength = res.headers?.get?.('content-length');
    if (contentLength === '0') {
      return undefined as T;
    }
    if (typeof res.text === 'function') {
      const text = await raceWithSignal(res.text(), effectiveSignal);
      if (!text.trim()) return undefined as T;
      return JSON.parse(text) as T;
    }
    return await raceWithSignal(res.json() as Promise<T>, effectiveSignal);
  } catch (err) {
    if (timedOut) {
      throw new ApiError(timeoutMessage, 408, 'REQUEST_TIMEOUT');
    }
    throw err;
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
    if (controller && callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}
