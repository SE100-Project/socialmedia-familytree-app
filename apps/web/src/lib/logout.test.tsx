// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { getToken, setToken } from './api';
import type { Me } from './me';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function waitForCondition(fn: () => boolean, timeoutMs = 5000) {
  const start = Date.now();
  while (!fn() && Date.now() - start < timeoutMs) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (btn) => btn.textContent?.trim() === text,
  );
}

/** Nút Đăng xuất nằm trong menu tài khoản (avatar) — mở menu trước khi tìm. */
async function openAccountMenu(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
    await act(async () => {
      trigger.click();
    });
  }
}

describe('Web Logout Flow (UC-02 / FR-02 / NFR-02)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    sessionStorage.clear();
    setToken(null);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    sessionStorage.clear();
    setToken(null);
    vi.restoreAllMocks();
  });

  function renderApp(initialEntries: string[] = ['/']) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={initialEntries}>
            <App />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  const linkedMe: Me = {
    id: 'acc-1',
    accountCode: 'ACC00001',
    phone: '0901000001',
    email: 'truongho@giapha.vn',
    status: 'ACTIVE',
    profileId: 'prof-1',
    clanId: 'clan-1',
    profileLinks: [{ clanId: 'clan-1', profileId: 'prof-1' }],
    roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
  };

  const unlinkedMe: Me = {
    id: 'acc-new',
    accountCode: 'ACC00099',
    phone: '0901000099',
    email: null,
    status: 'ACTIVE',
    profileId: null,
    clanId: null,
    profileLinks: [],
    roles: [],
  };

  it('nhấn nút Đăng xuất trên AppShell gọi POST /api/auth/logout với access token hiện tại trước khi xóa state local', async () => {
    const token = 'jwt-session-active-1';
    let tokenDuringLogoutCall: string | null = null;
    let authHeaderDuringLogoutCall: string | null = null;
    let logoutCalls = 0;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/auth/me' && method === 'GET') {
        return jsonResponse(linkedMe);
      }
      if (url === '/api/auth/logout' && method === 'POST') {
        logoutCalls += 1;
        tokenDuringLogoutCall = getToken();
        const headers = new Headers(init?.headers);
        authHeaderDuringLogoutCall = headers.get('Authorization');
        return jsonResponse({ success: true, message: 'Đăng xuất thành công' });
      }
      if (url === '/api/health') return jsonResponse({ status: 'ok' });
      if (url === '/api/clans/current') {
        return jsonResponse({
          id: 'clan-1',
          clanCode: 'CLAN-01',
          name: 'Họ Nguyễn',
          createdAt: '',
        });
      }
      if (url.startsWith('/api/branches') || url.startsWith('/api/profiles')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (url.startsWith('/api/relationships')) {
        return jsonResponse([]);
      }
      return jsonResponse({}, 404);
    });

    setToken(token);
    await renderApp(['/']);
    await flushUi();

    await openAccountMenu(container);
    const logoutBtn = findButtonByText(container, 'Đăng xuất');
    expect(logoutBtn).toBeDefined();

    await act(async () => {
      logoutBtn!.click();
    });
    await flushUi();
    await waitForCondition(() => (container.textContent ?? '').includes('Đăng nhập'));

    expect(logoutCalls).toBe(1);
    expect(tokenDuringLogoutCall).toBe(token);
    expect(authHeaderDuringLogoutCall).toBe(`Bearer ${token}`);
    expect(getToken()).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
    // Đã điều hướng về màn hình đăng nhập và không hiển thị cảnh báo lỗi
    expect(container.textContent).toContain('Đăng nhập');
    expect(container.textContent).not.toContain('chưa thể thu hồi phiên trên máy chủ');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('khi POST /api/auth/logout thất bại vẫn xóa state local, thoát giao diện và thông báo phiên server chưa thu hồi được', async () => {
    const token = 'jwt-session-network-err';
    let logoutCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/auth/me' && method === 'GET') {
        return jsonResponse(linkedMe);
      }
      if (url === '/api/auth/logout' && method === 'POST') {
        logoutCalls += 1;
        return jsonResponse({ message: 'Máy chủ tạm thời quá tải' }, 500);
      }
      if (url === '/api/health') return jsonResponse({ status: 'ok' });
      if (url === '/api/clans/current') {
        return jsonResponse({
          id: 'clan-1',
          clanCode: 'CLAN-01',
          name: 'Họ Nguyễn',
          createdAt: '',
        });
      }
      if (url.startsWith('/api/branches') || url.startsWith('/api/profiles')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (url.startsWith('/api/relationships')) {
        return jsonResponse([]);
      }
      return jsonResponse({}, 404);
    });

    setToken(token);
    await renderApp(['/']);
    await flushUi();

    await openAccountMenu(container);
    const logoutBtn = findButtonByText(container, 'Đăng xuất');
    expect(logoutBtn).toBeDefined();

    await act(async () => {
      logoutBtn!.click();
    });
    await flushUi();
    await waitForCondition(() => (container.textContent ?? '').includes('Đăng nhập'));

    expect(logoutCalls).toBe(1);
    expect(getToken()).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
    // Vẫn thoát sang màn hình Đăng nhập và hiển thị toast cảnh báo
    expect(container.textContent).toContain('Đăng nhập');
    expect(container.textContent).toContain('chưa thể thu hồi phiên trên máy chủ');
  });

  it('nhấn nút Đăng xuất trên OnboardingPage cũng gọi POST /api/auth/logout và thoát về trang đăng nhập', async () => {
    const token = 'jwt-session-onboarding';
    let authHeader: string | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/auth/me' && method === 'GET') {
        return jsonResponse(unlinkedMe);
      }
      if (url === '/api/auth/logout' && method === 'POST') {
        authHeader = new Headers(init?.headers).get('Authorization');
        return jsonResponse({ success: true, message: 'Đăng xuất thành công' });
      }
      return jsonResponse({}, 404);
    });

    setToken(token);
    await renderApp(['/onboarding']);
    await flushUi();

    await openAccountMenu(container);
    const logoutBtn = findButtonByText(container, 'Đăng xuất');
    expect(logoutBtn).toBeDefined();

    await act(async () => {
      logoutBtn!.click();
    });
    await flushUi();
    await waitForCondition(() => (container.textContent ?? '').includes('Đăng nhập'));

    expect(authHeader).toBe(`Bearer ${token}`);
    expect(getToken()).toBeNull();
    expect(sessionStorage.getItem('accessToken')).toBeNull();
    expect(container.textContent).toContain('Đăng nhập');
  });
});
