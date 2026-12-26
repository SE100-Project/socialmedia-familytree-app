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

export interface ApiRequestInit extends RequestInit {
  /**
   * Bỏ qua việc tự xóa phiên đăng nhập khi nhận HTTP 401.
   * Dùng cho các endpoint kiểm tra thông tin xác thực (đăng nhập, đổi mật khẩu, xác minh bước 2).
   */
  skipAuthReset?: boolean;
  /** Thời gian chờ tối đa (ms). Đặt 0 hoặc Infinity để tắt timeout. Mặc định 20 giây. */
  timeoutMs?: number;
}

const authListeners = new Set<(change: AuthChange) => void>();
let authSyncChannel: BroadcastChannel | null = null;

function ensureAuthSyncChannel(): BroadcastChannel | null {
  if (authSyncChannel) return authSyncChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    authSyncChannel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    authSyncChannel.onmessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === 'LOGOUT' && token !== null) {
        storeToken(null, { sameAccount: false }, false);
      }
    };
    return authSyncChannel;
  } catch {
    return null;
  }
}

ensureAuthSyncChannel();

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

function storeToken(t: string | null, change: AuthChange, broadcast = true) {
  token = t;
  try {
    if (t) sessionStorage.setItem('accessToken', t);
    else sessionStorage.removeItem('accessToken');
  } catch {
    /* bỏ qua */
  }
  if (t === null && broadcast && !change.sameAccount) {
    try {
      ensureAuthSyncChannel()?.postMessage({ type: 'LOGOUT' });
    } catch {
      /* bỏ qua nếu BroadcastChannel không khả dụng */
    }
  }
  authListeners.forEach((listener) => listener(change));
}

export function setToken(t: string | null) {
  storeToken(t, { sameAccount: false }, true);
}

/** Thay token của cùng một tài khoản (vd sau khi đổi mật khẩu): giữ nguyên dữ liệu và trang đang mở. */
export function replaceToken(t: string) {
  storeToken(t, { sameAccount: true }, false);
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
    .replace(/\bUUID\b/gi, 'mã định danh')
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

export async function api<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const {
    skipAuthReset = false,
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
    ...fetchInit
  } = init;
  const requestToken = token;

  const maybeResetAuthOn401 = () => {
    // Chỉ xóa phiên khi request có mang token hiện tại (tránh request cũ hoặc form kiểm tra mật khẩu tự đá user)
    if (!skipAuthReset && requestToken !== null && token === requestToken) {
      setToken(null);
    }
  };

  if (isMockMode()) {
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

  const useTimeout = timeoutMs > 0 && Number.isFinite(timeoutMs);
  let res: Response;

  if (useTimeout) {
    const controller = new AbortController();
    const callerSignal = fetchInit.signal;
    let timedOut = false;

    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort(callerSignal.reason);
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      res = await fetch(`/api${path}`, {
        ...fetchInit,
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiError('Yêu cầu quá thời gian chờ. Vui lòng thử lại.', 408, 'REQUEST_TIMEOUT');
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  } else {
    res = await fetch(`/api${path}`, {
      ...fetchInit,
      headers,
    });
  }

  if (res.status === 401) maybeResetAuthOn401();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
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
    const text = await res.text();
    if (!text.trim()) return undefined as T;
    return JSON.parse(text) as T;
  }
  return res.json() as Promise<T>;
}
