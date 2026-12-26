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

const authListeners = new Set<(change: AuthChange) => void>();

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
    .replace(/\bUUID\b/gi, 'mã định danh')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (isMockMode()) {
    try {
      const { mockApi } = await import('../mocks/handlers');
      return await mockApi<T>(path, init, token);
    } catch (error) {
      if ((error as { status?: number }).status === 401) setToken(null);
      if (error instanceof ApiError) {
        throw new ApiError(sanitizeUiMessage(error.message), error.status, error.code);
      }
      throw error;
    }
  }
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401) setToken(null);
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
  return res.json() as Promise<T>;
}
