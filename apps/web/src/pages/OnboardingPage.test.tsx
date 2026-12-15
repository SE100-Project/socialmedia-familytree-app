// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import { setToken } from '../lib/api';
import { MeProvider, type Me } from '../lib/me';
import type { MyJoinRequestItem } from '../lib/genealogy-api';
import { OnboardingPage } from './OnboardingPage';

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

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const unlinkedUser: Me = {
  id: 'acc-onboarding-1',
  accountCode: 'ACC99901',
  phone: '0999000111',
  email: 'newbie@example.com',
  status: 'ACTIVE',
  profileId: null,
  clanId: null,
  roles: [],
};

const linkedUser: Me = {
  ...unlinkedUser,
  profileId: 'prof-linked-1',
  clanId: 'clan-1',
};

describe('OnboardingPage — Sync GET /join-requests/me & declaredRelation maxLength(200)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    setToken('test-token-onboarding');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  async function renderOnboarding() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/onboarding']}>
                <Routes>
                  <Route path="/onboarding" element={<OnboardingPage />} />
                  <Route path="/" element={<div data-testid="home-screen">Trang chủ</div>} />
                </Routes>
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();
  }

  it('đồng bộ yêu cầu PENDING từ GET /api/join-requests/me khi sessionStorage trống (đổi thiết bị)', async () => {
    const serverPending: MyJoinRequestItem = {
      id: 'jr-pending-1',
      requesterId: unlinkedUser.id,
      kind: 'BY_CLAN_CODE',
      referenceCode: 'CLAN-NGUYEN-DG',
      declaredRelation: 'Cháu nội Chi Trưởng',
      targetProfileId: null,
      status: 'PENDING',
      createdAt: '2026-12-14T00:00:00.000Z',
      routing: {
        clanId: 'clan-1',
        branchId: 'branch-1',
        routedToRole: 'BRANCH_HEAD',
      },
      decision: null,
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([serverPending]);
      return jsonResponse({});
    });

    await renderOnboarding();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/join-requests/me'),
      expect.anything(),
    );
    expect(container.textContent).toContain('Yêu cầu gia nhập đang chờ duyệt');
    expect(container.textContent).toContain('CLAN-NGUYEN-DG');
    expect(container.textContent).toContain('Trưởng chi');
  });

  it('hiển thị lý do từ chối khi trạng thái chuyển sang REJECTED và cho phép gửi lại', async () => {
    let myRequestsResponse: MyJoinRequestItem[] = [
      {
        id: 'jr-1',
        requesterId: unlinkedUser.id,
        kind: 'BY_CLAN_CODE',
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu ngoại',
        targetProfileId: null,
        status: 'PENDING',
        createdAt: '2026-12-14T00:00:00.000Z',
        routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
        decision: null,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse(myRequestsResponse);
      return jsonResponse({});
    });

    await renderOnboarding();
    expect(container.textContent).toContain('Yêu cầu gia nhập đang chờ duyệt');

    // Trưởng họ từ chối ở backend
    myRequestsResponse = [
      {
        ...myRequestsResponse[0],
        status: 'REJECTED',
        decision: {
          approved: false,
          reason: 'Thông tin quan hệ chưa khớp gia phả',
          decidedAt: '2026-12-14T01:00:00.000Z',
        },
      },
    ];

    const checkBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Kiểm tra trạng thái duyệt',
    );
    expect(checkBtn).toBeDefined();

    await act(async () => {
      checkBtn!.click();
    });
    await flushUi();

    expect(container.textContent).toContain('Yêu cầu gia nhập trước đó đã bị từ chối');
    expect(container.textContent).toContain('Thông tin quan hệ chưa khớp gia phả');
    expect(container.querySelector('#join-ref-code')).not.toBeNull();
  });

  it('tự động refresh /auth/me và điều hướng về trang chủ khi yêu cầu đã APPROVED', async () => {
    let meResponse: Me = unlinkedUser;
    const approvedItem: MyJoinRequestItem = {
      id: 'jr-approved-1',
      requesterId: unlinkedUser.id,
      kind: 'BY_CLAN_CODE',
      referenceCode: 'CLAN-NGUYEN-DG',
      declaredRelation: 'Con trai',
      targetProfileId: 'prof-linked-1',
      status: 'APPROVED',
      createdAt: '2026-12-14T00:00:00.000Z',
      routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      decision: { approved: true, reason: 'Đã xác minh', decidedAt: '2026-12-14T01:00:00.000Z' },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) {
        const res = jsonResponse(meResponse);
        meResponse = linkedUser;
        return res;
      }
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([approvedItem]);
      return jsonResponse({});
    });

    await renderOnboarding();
    expect(container.querySelector('[data-testid="home-screen"]')).not.toBeNull();
  });

  it('xóa cache chờ duyệt khi yêu cầu đã CANCELLED và kiểm tra giới hạn 0 / 1 / 200 / 201 ký tự cho declaredRelation', async () => {
    sessionStorage.setItem(
      `onboarding:pendingJoin:${unlinkedUser.id}`,
      JSON.stringify({
        request: {
          id: 'stale-cancelled',
          requesterId: unlinkedUser.id,
          kind: 'BY_CLAN_CODE',
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Cũ',
          targetProfileId: null,
          status: 'PENDING',
          createdAt: '2026-12-13T00:00:00.000Z',
        },
        routedToRole: 'CLAN_HEAD',
      }),
    );

    const postBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) {
        return jsonResponse([
          {
            id: 'stale-cancelled',
            requesterId: unlinkedUser.id,
            kind: 'BY_CLAN_CODE',
            referenceCode: 'CLAN-NGUYEN-DG',
            declaredRelation: 'Cũ',
            targetProfileId: null,
            status: 'CANCELLED',
            createdAt: '2026-12-13T00:00:00.000Z',
            routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
            decision: null,
          },
        ]);
      }
      if (url.endsWith('/api/join-requests') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        postBodies.push(parsed);
        return jsonResponse(
          {
            message: 'Gửi yêu cầu xin gia nhập thành công.',
            data: {
              id: 'jr-new',
              requesterId: unlinkedUser.id,
              kind: parsed.kind,
              referenceCode: parsed.referenceCode,
              declaredRelation: parsed.declaredRelation,
              targetProfileId: null,
              status: 'PENDING',
              createdAt: '2026-12-14T02:00:00.000Z',
            },
            routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
          },
          201,
        );
      }
      return jsonResponse({});
    });

    await renderOnboarding();

    // Cache PENDING cũ đã bị xóa vì backend trả CANCELLED -> hiện lại form
    const codeInput = container.querySelector('#join-ref-code') as HTMLInputElement;
    const relInput = container.querySelector('#join-declared-relation') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    expect(codeInput).not.toBeNull();
    expect(relInput).not.toBeNull();
    expect(relInput.maxLength).toBe(200);

    // 1. 0 ký tự -> chặn submit & hiện lỗi
    await act(async () => {
      setNativeInputValue(codeInput, 'CLAN-NGUYEN-DG');
      setNativeInputValue(relInput, '');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi(2);
    expect(container.querySelector('#join-declared-relation-error')?.textContent).toContain(
      'Vui lòng khai báo',
    );
    expect(postBodies).toHaveLength(0);

    // 2. 201 ký tự -> chặn submit & hiện lỗi quá 200 ký tự
    await act(async () => {
      setNativeInputValue(relInput, 'a'.repeat(201));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi(2);
    expect(container.querySelector('#join-declared-relation-error')?.textContent).toContain(
      'không vượt quá 200 ký tự',
    );
    expect(postBodies).toHaveLength(0);

    // 3. 1 ký tự -> xóa lỗi validation
    await act(async () => {
      setNativeInputValue(relInput, 'C');
    });
    expect(container.querySelector('#join-declared-relation-error')).toBeNull();

    // 4. 200 ký tự -> hợp lệ và gửi POST /api/join-requests
    const valid200 = 'b'.repeat(200);
    await act(async () => {
      setNativeInputValue(relInput, valid200);
    });
    expect(container.textContent).toContain('200/200 ký tự');

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0].declaredRelation).toBe(valid200);
  });
});
