// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, getToken, replaceToken, setToken } from './api';

describe('api() core stability', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setToken(null);
  });

  afterEach(() => {
    sessionStorage.clear();
    setToken(null);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('giữ nguyên phiên đăng nhập khi nhận 401 với skipAuthReset: true (vd sai mật khẩu cũ)', async () => {
    setToken('active-jwt');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Mật khẩu hiện tại không đúng' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ oldPassword: 'wrong', newPassword: 'NewPassword123' }),
        skipAuthReset: true,
      }),
    ).rejects.toMatchObject({ status: 401 });

    expect(getToken()).toBe('active-jwt');
    expect(sessionStorage.getItem('accessToken')).toBe('active-jwt');
  });

  it('xóa phiên đăng nhập khi request bình thường có token hiện tại nhận 401', async () => {
    setToken('expired-jwt');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Phiên đăng nhập đã hết hạn' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
  });

  it('request cũ trả 401 sau khi đã replaceToken không xóa token mới', async () => {
    setToken('old-jwt');
    let resolveFetch!: (res: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const pending = api('/posts');
    replaceToken('fresh-jwt');
    resolveFetch(
      new Response(JSON.stringify({ message: 'Token cũ đã bị thu hồi' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(pending).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBe('fresh-jwt');
  });

  it('xử lý an toàn phản hồi 204 No Content và body rỗng', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));

    await expect(api<void>('/items/1', { method: 'DELETE' })).resolves.toBeUndefined();
    await expect(api<void>('/items/2', { method: 'POST' })).resolves.toBeUndefined();
  });

  it('chỉ gắn Content-Type: application/json khi có body không phải FormData', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await api('/health');
    const getHeaders = fetchSpy.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(getHeaders['Content-Type']).toBeUndefined();

    await api('/items', { method: 'POST', body: JSON.stringify({ name: 'test' }) });
    const postHeaders = fetchSpy.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(postHeaders['Content-Type']).toBe('application/json');

    const fd = new FormData();
    fd.append('file', new Blob(['hello']), 'a.txt');
    await api('/upload', { method: 'POST', body: fd });
    const formHeaders = fetchSpy.mock.calls[2]?.[1]?.headers as Record<string, string>;
    expect(formHeaders['Content-Type']).toBeUndefined();
  });

  it('ném ApiError 408 REQUEST_TIMEOUT khi vượt quá timeoutMs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    await expect(api('/slow', { timeoutMs: 25 })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError && err.status === 408 && err.code === 'REQUEST_TIMEOUT',
    );
  });

  it('vẫn áp dụng timeout khi phần thân phản hồi bị treo sau khi nhận header và nhắc kiểm tra cho POST', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => new Promise<string>(() => {}),
      json: () => new Promise<unknown>(() => {}),
    } as unknown as Response);

    await expect(
      api('/posts', { method: 'POST', body: JSON.stringify({ content: 'x' }), timeoutMs: 30 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 408 &&
        err.code === 'REQUEST_TIMEOUT' &&
        err.message.includes('kiểm tra trước khi gửi lại'),
    );
  });

  it('401 tự xóa token cục bộ KHÔNG phát sự kiện LOGOUT sang tab khác', async () => {
    const channelSpy = vi.fn();
    const otherTab =
      typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('giapha-auth-sync') : null;
    if (otherTab) {
      otherTab.onmessage = (ev) => channelSpy(ev.data);
    }

    setToken('stale-tab-jwt');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(channelSpy).not.toHaveBeenCalled();

    otherTab?.close();
  });
});
