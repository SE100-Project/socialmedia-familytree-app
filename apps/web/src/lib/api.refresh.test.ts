import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetRefreshStateForTest,
  api,
  getToken,
  setToken,
} from './api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api() refresh token single-flight interceptor', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setToken(null);
    __resetRefreshStateForTest();
  });

  afterEach(() => {
    sessionStorage.clear();
    setToken(null);
    __resetRefreshStateForTest();
    vi.restoreAllMocks();
  });

  it('401 kích hoạt POST /api/auth/refresh một lần và gửi lại request với token mới', async () => {
    setToken('expired-token');
    let refreshCalls = 0;
    const seenAuthHeaders: Array<string | null> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);

      if (url === '/api/auth/refresh') {
        refreshCalls += 1;
        expect(init?.method).toBe('POST');
        expect(init?.credentials).toBe('include');
        return jsonResponse({ accessToken: 'fresh-token-1' });
      }

      if (url === '/api/protected') {
        const auth = headers.get('Authorization');
        seenAuthHeaders.push(auth);
        if (auth === 'Bearer expired-token') {
          return jsonResponse({ message: 'Hết hạn phiên' }, 401);
        }
        if (auth === 'Bearer fresh-token-1') {
          return jsonResponse({ ok: true, value: 42 });
        }
      }

      return jsonResponse({}, 404);
    });

    const data = await api<{ ok: boolean; value: number }>('/protected');
    expect(data).toEqual({ ok: true, value: 42 });
    expect(refreshCalls).toBe(1);
    expect(seenAuthHeaders).toEqual(['Bearer expired-token', 'Bearer fresh-token-1']);
    expect(getToken()).toBe('fresh-token-1');
  });

  it('3 request đồng thời bị 401 chỉ gọi POST /api/auth/refresh đúng 1 lần và cả 3 đều thành công', async () => {
    setToken('stale-token');
    let refreshCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const auth = new Headers(init?.headers).get('Authorization');

      if (url === '/api/auth/refresh') {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return jsonResponse({ accessToken: 'shared-fresh-token' });
      }

      if (url.startsWith('/api/item/')) {
        if (auth === 'Bearer stale-token') {
          return jsonResponse({ message: 'Unauthorized' }, 401);
        }
        if (auth === 'Bearer shared-fresh-token') {
          return jsonResponse({ path: url });
        }
      }

      return jsonResponse({}, 404);
    });

    const results = await Promise.all([
      api<{ path: string }>('/item/1'),
      api<{ path: string }>('/item/2'),
      api<{ path: string }>('/item/3'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(results).toEqual([
      { path: '/api/item/1' },
      { path: '/api/item/2' },
      { path: '/api/item/3' },
    ]);
    expect(getToken()).toBe('shared-fresh-token');
  });

  it('khi POST /api/auth/refresh thất bại thì xóa token hiện tại và ném ApiError 401', async () => {
    setToken('expired-token');
    let refreshCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/refresh') {
        refreshCalls += 1;
        return jsonResponse({ message: 'Phiên làm mới đã hết hạn' }, 401);
      }
      return jsonResponse({ message: 'Token hết hạn' }, 401);
    });

    await expect(api('/protected')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'Token hết hạn',
    });
    expect(refreshCalls).toBe(1);
    expect(getToken()).toBeNull();
  });
});
