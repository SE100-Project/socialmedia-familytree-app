// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getToken, onAuthChange, setToken } from './api';
import { authApi } from './auth-api';

afterEach(() => {
  vi.restoreAllMocks();
  setToken(null);
});

describe('authApi.changePassword', () => {
  it('gọi POST /api/auth/change-password, tự thay token mới cho cùng tài khoản và chỉ trả { success, message }', async () => {
    setToken('token-cu');
    const changes: boolean[] = [];
    const unsubscribe = onAuthChange(({ sameAccount }) => changes.push(sameAccount));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          message: 'Đã đăng xuất thiết bị khác.',
          accessToken: 'token-moi',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await authApi.changePassword({
      oldPassword: 'OldPassword@1',
      newPassword: 'NewPassword@2',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/change-password',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(res).toEqual({
      success: true,
      message: 'Đã đăng xuất thiết bị khác.',
    });
    expect('accessToken' in res).toBe(false);
    expect(getToken()).toBe('token-moi');
    expect(changes).toEqual([true]);

    unsubscribe();
  });
});
