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

function setNativeSelectValue(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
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

describe('OnboardingPage — Sync GET /join-requests/me, JoinForm & CreateClanWizard', () => {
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

  async function renderOnboarding(initialPath = '/onboarding') {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={[initialPath]}>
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

  async function submitCurrentForm() {
    const form = container.querySelector('form') as HTMLFormElement;
    expect(form).not.toBeNull();
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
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
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding();

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/join-requests/me'),
      expect.anything(),
    );
    expect(container.textContent).toContain('Đang chờ Trưởng chi duyệt');
    expect(container.textContent).toContain('CLAN-NGUYEN-DG');
    expect(container.textContent).toContain('Trưởng chi');
  });

  it('đang chờ duyệt mà mở ?view=join vẫn thấy yêu cầu đang chờ', async () => {
    const serverPending: MyJoinRequestItem = {
      id: 'jr-pending-guard',
      requesterId: unlinkedUser.id,
      kind: 'BY_CLAN_CODE',
      referenceCode: 'CLAN-NGUYEN-DG',
      declaredRelation: 'Cháu nội',
      targetProfileId: null,
      status: 'PENDING',
      createdAt: '2026-12-14T00:00:00.000Z',
      routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      decision: null,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([serverPending]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=join');

    expect(container.textContent).toContain('Đang chờ Trưởng họ duyệt');
    expect(container.querySelector('#join-ref-code')).toBeNull();
  });

  it('đang chờ duyệt, bấm Kiểm tra lại khi API lỗi chỉ hiện một thông báo lỗi và xóa khi thử lại thành công', async () => {
    const serverPending: MyJoinRequestItem = {
      id: 'jr-pending-net',
      requesterId: unlinkedUser.id,
      kind: 'BY_CLAN_CODE',
      referenceCode: 'CLAN-NGUYEN-DG',
      relationKind: 'CHILD_OF',
      relativeName: 'Nguyễn Văn An',
      declaredRelation: 'Là con của Nguyễn Văn An',
      targetProfileId: null,
      status: 'PENDING',
      createdAt: '2026-12-14T00:00:00.000Z',
      routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      decision: null,
    };

    let shouldFail = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) {
        if (shouldFail) {
          throw new TypeError('Failed to fetch');
        }
        return jsonResponse([serverPending]);
      }
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding();
    expect(container.textContent).toContain('Đang chờ Trưởng họ duyệt');
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0);

    // Mất mạng khi bấm "Kiểm tra lại" -> đúng 1 phần tử role="alert"
    shouldFail = true;
    const checkBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Kiểm tra lại'),
    );
    expect(checkBtn).toBeDefined();
    await act(async () => {
      checkBtn!.click();
    });
    await flushUi();

    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);

    // Bấm lại khi API chạy được -> không còn phần tử role="alert" nào
    shouldFail = false;
    await act(async () => {
      checkBtn!.click();
    });
    await flushUi();

    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0);
  });

  it('hiển thị lý do từ chối khi trạng thái chuyển sang REJECTED, Sửa và gửi lại điền sẵn, Dùng mã khác xóa ô mã', async () => {
    let myRequestsResponse: MyJoinRequestItem[] = [
      {
        id: 'jr-1',
        requesterId: unlinkedUser.id,
        kind: 'BY_CLAN_CODE',
        referenceCode: 'CLAN-NGUYEN-DG',
        relationKind: 'OTHER',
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
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding();
    expect(container.textContent).toContain('Đang chờ Trưởng họ duyệt');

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

    const checkBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Kiểm tra lại'),
    );
    expect(checkBtn).toBeDefined();

    await act(async () => {
      checkBtn!.click();
    });
    await flushUi();

    expect(container.textContent).toContain('Yêu cầu chưa được duyệt');
    expect(container.textContent).toContain('Thông tin quan hệ chưa khớp gia phả');

    // Bấm "Sửa và gửi lại" -> sang biểu mẫu với dữ liệu đã điền sẵn
    const editBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Sửa và gửi lại',
    );
    expect(editBtn).toBeDefined();
    await act(async () => {
      editBtn!.click();
    });
    await flushUi();

    const prefilledCode = container.querySelector('#join-ref-code') as HTMLInputElement;
    expect(prefilledCode).not.toBeNull();
    expect(prefilledCode.value).toBe('CLAN-NGUYEN-DG');

    // Quay lại màn bị từ chối và bấm "Dùng mã khác" -> xóa ô mã
    const backBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Quay lại',
    );
    expect(backBtn).toBeDefined();
    await act(async () => {
      backBtn!.click();
    });
    await flushUi();

    const otherCodeBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Dùng mã khác',
    );
    expect(otherCodeBtn).toBeDefined();
    await act(async () => {
      otherCodeBtn!.click();
    });
    await flushUi();

    const clearedCode = container.querySelector('#join-ref-code') as HTMLInputElement;
    expect(clearedCode).not.toBeNull();
    expect(clearedCode.value).toBe('');
  });

  it('đồng bộ trạng thái gia nhập lỗi thì hiện thông báo lỗi và nút Thử lại', async () => {
    let attempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) {
        attempts += 1;
        if (attempts === 1) return jsonResponse({ message: 'Lỗi máy chủ' }, 500);
        return jsonResponse([]);
      }
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding();

    expect(container.textContent).toContain('Không tải được trạng thái yêu cầu gia nhập.');
    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Thử lại',
    );
    expect(retryBtn).toBeDefined();

    await act(async () => {
      retryBtn!.click();
    });
    await flushUi();

    expect(attempts).toBe(2);
    expect(container.textContent).not.toContain('Không tải được trạng thái yêu cầu gia nhập.');
    expect(container.textContent).toContain('Tham gia dòng họ');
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
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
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
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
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

    await renderOnboarding('/onboarding?view=join');

    // Cache PENDING cũ đã bị xóa vì backend trả CANCELLED -> hiện lại form
    const codeInput = container.querySelector('#join-ref-code') as HTMLInputElement;
    const relationKindSelect = container.querySelector('#join-relation-kind') as HTMLSelectElement;
    expect(codeInput).not.toBeNull();
    expect(relationKindSelect).not.toBeNull();

    // Chọn "Khác" để nhập quan hệ bằng chữ (declaredRelation)
    await act(async () => {
      setNativeSelectValue(relationKindSelect, 'OTHER');
    });
    const relInput = container.querySelector('#join-declared-relation') as HTMLInputElement;
    expect(relInput).not.toBeNull();
    expect(relInput.maxLength).toBe(200);

    // 1. 0 ký tự -> chặn submit & hiện lỗi
    await act(async () => {
      setNativeInputValue(codeInput, 'CLAN-NGUYEN-DG');
      setNativeInputValue(relInput, '');
    });
    await submitCurrentForm();
    expect(container.querySelector('#join-declared-relation-error')?.textContent).toContain(
      'Vui lòng khai báo',
    );
    expect(postBodies).toHaveLength(0);

    // 2. 201 ký tự -> chặn submit & hiện lỗi quá 200 ký tự
    await act(async () => {
      setNativeInputValue(relInput, 'a'.repeat(201));
    });
    await submitCurrentForm();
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

    await submitCurrentForm();

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0].declaredRelation).toBe(valid200);
    expect(postBodies[0].relationKind).toBe('OTHER');
  });

  it('form xin gia nhập có cấu trúc: BY_CLAN_CODE bắt buộc tên người thân, BY_ACCOUNT_CODE không hỏi tên người thân', async () => {
    const postBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/join-requests') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        postBodies.push(parsed);
        return jsonResponse(
          {
            message: 'Gửi yêu cầu thành công.',
            data: {
              id: 'jr-structured',
              requesterId: unlinkedUser.id,
              kind: parsed.kind,
              referenceCode: parsed.referenceCode,
              relationKind: parsed.relationKind,
              relativeName: parsed.relativeName ?? null,
              declaredRelation: 'Tự ghép',
              targetProfileId: null,
              status: 'PENDING',
              createdAt: '2026-12-24T00:00:00.000Z',
            },
            routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
          },
          201,
        );
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=join');

    const codeInput = container.querySelector('#join-ref-code') as HTMLInputElement;
    const relationKindSelect = container.querySelector('#join-relation-kind') as HTMLSelectElement;
    const relativeNameInput = container.querySelector('#join-relative-name') as HTMLInputElement;
    expect(relationKindSelect.value).toBe('CHILD_OF');
    expect(relativeNameInput).not.toBeNull();

    // BY_CLAN_CODE thiếu tên người thân -> báo lỗi, không gửi
    await act(async () => {
      setNativeInputValue(codeInput, 'CLAN-NGUYEN-DG');
      setNativeInputValue(relativeNameInput, '');
    });
    await submitCurrentForm();
    expect(container.querySelector('#join-relative-name-error')?.textContent).toContain(
      'tên người thân',
    );
    expect(postBodies).toHaveLength(0);

    // Chuyển sang BY_ACCOUNT_CODE + SPOUSE_OF -> ẩn ô tên người thân và gửi đúng payload
    const byAccountRadio = container.querySelector(
      '#join-kind-BY_ACCOUNT_CODE',
    ) as HTMLInputElement;
    expect(byAccountRadio).not.toBeNull();
    await act(async () => {
      byAccountRadio.click();
    });
    await act(async () => {
      setNativeSelectValue(relationKindSelect, 'SPOUSE_OF');
      setNativeInputValue(codeInput, 'acc00001');
    });
    expect(container.querySelector('#join-relative-name')).toBeNull();

    await submitCurrentForm();

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toEqual({
      kind: 'BY_ACCOUNT_CODE',
      referenceCode: 'ACC00001',
      relationKind: 'SPOUSE_OF',
    });
  });

  it('khởi tạo dòng họ: thiếu tên ở bước 1 không sang được bước 2, quay lại không mất dữ liệu', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        return jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: false,
          reason: null,
        });
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    // Để trống tên dòng họ ở bước 1 -> không sang bước 2
    await submitCurrentForm();
    expect(container.querySelector('#init-clan-name-error')?.textContent).toContain(
      'Vui lòng nhập tên dòng họ.',
    );
    expect(container.querySelector('#init-ancestor-name')).toBeNull();

    // Điền bước 1 và sang bước 2
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-clan-name') as HTMLInputElement,
        'Dòng họ Phạm',
      );
      setNativeInputValue(
        container.querySelector('#init-clan-code') as HTMLInputElement,
        'CLAN-PHAM-01',
      );
    });
    await submitCurrentForm();

    const ancestorInput = container.querySelector('#init-ancestor-name') as HTMLInputElement;
    expect(ancestorInput).not.toBeNull();
    await act(async () => {
      setNativeInputValue(ancestorInput, 'Phạm Cụ Tổ');
    });

    // Quay lại bước 1 -> dữ liệu bước 1 vẫn còn
    const backBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Quay lại',
    );
    expect(backBtn).toBeDefined();
    await act(async () => {
      backBtn!.click();
    });
    await flushUi();

    expect((container.querySelector('#init-clan-name') as HTMLInputElement).value).toBe(
      'Dòng họ Phạm',
    );
    expect((container.querySelector('#init-clan-code') as HTMLInputElement).value).toBe(
      'CLAN-PHAM-01',
    );

    // Tiếp tục lại bước 2 -> dữ liệu bước 2 vẫn còn
    await submitCurrentForm();
    expect((container.querySelector('#init-ancestor-name') as HTMLInputElement).value).toBe(
      'Phạm Cụ Tổ',
    );
  });

  it('form khởi tạo dòng họ: hỗ trợ CHILD, DESCENDANT (thêm/bớt đời trung gian) qua 3 bước', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        return jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: false,
          reason: null,
        });
      }
      if (url.endsWith('/api/clans') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        clanBodies.push(parsed);
        return jsonResponse({
          clan: { id: 'clan-new', clanCode: 'CLAN-NEW', name: parsed.name },
          ancestorProfile: { id: 'p-anc' },
          creatorProfile: { id: 'p-cre' },
          role: 'CLAN_HEAD',
        });
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    // Bước 1
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-clan-name') as HTMLInputElement,
        'Dòng họ Trần',
      );
    });
    await submitCurrentForm();

    // Bước 2
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-ancestor-name') as HTMLInputElement,
        'Trần Cụ Tổ',
      );
    });
    await submitCurrentForm();

    // Bước 3
    const creatorInput = container.querySelector('#init-creator-name') as HTMLInputElement;
    const relSelect = container.querySelector('#init-creator-relation') as HTMLSelectElement;
    await act(async () => {
      setNativeInputValue(creatorInput, 'Trần Minh Đức');
      setNativeSelectValue(relSelect, 'DESCENDANT');
    });

    const addMidBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thêm đời trung gian'),
    );
    expect(addMidBtn).toBeDefined();
    await act(async () => {
      addMidBtn!.click();
    });
    expect(container.querySelectorAll('input[id^="init-intermediate-name-"]')).toHaveLength(2);
    expect(container.textContent).toContain('Đời 4');

    // Xóa bớt 1 đời -> còn 1 đời trung gian, điền tên rồi submit
    const removeButtons = Array.from(
      container.querySelectorAll('button[aria-label^="Xóa đời trung gian"]'),
    );
    await act(async () => {
      (removeButtons[1] as HTMLButtonElement).click();
    });
    const midInputs = container.querySelectorAll<HTMLInputElement>(
      'input[id^="init-intermediate-name-"]',
    );
    expect(midInputs).toHaveLength(1);
    await act(async () => {
      setNativeInputValue(midInputs[0], 'Trần Văn Hai');
    });
    await submitCurrentForm();

    expect(clanBodies).toHaveLength(1);
    expect(clanBodies[0].creator).toEqual({
      fullName: 'Trần Minh Đức',
      gender: 'MALE',
      relationToAncestor: 'DESCENDANT',
      intermediates: [{ fullName: 'Trần Văn Hai', gender: 'MALE', status: 'DECEASED' }],
    });
  });

  it('máy chủ yêu cầu mã khởi tạo: bắt nhập mã và gửi kèm khi khởi tạo', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        return jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: true,
          reason: null,
        });
      }
      if (url.endsWith('/api/clans') && init?.method === 'POST') {
        clanBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    const setup = container.querySelector('#init-setup-code') as HTMLInputElement;
    expect(setup).not.toBeNull();
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-clan-name') as HTMLInputElement,
        'Dòng họ Lê',
      );
    });
    await submitCurrentForm();
    expect(clanBodies).toHaveLength(0);
    expect(container.textContent).toContain('Vui lòng nhập mã khởi tạo');

    await act(async () => {
      setNativeInputValue(setup, ' ma-khoi-tao-123 ');
    });
    await submitCurrentForm();

    // Bước 2
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-ancestor-name') as HTMLInputElement,
        'Lê Cụ Tổ',
      );
    });
    await submitCurrentForm();

    // Bước 3
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-creator-name') as HTMLInputElement,
        'Lê Minh',
      );
    });
    await submitCurrentForm();

    expect(clanBodies).toHaveLength(1);
    expect(clanBodies[0].setupCode).toBe('ma-khoi-tao-123');
  });

  it('vô hiệu hóa nút tiếp tục khi init-status đang tải và không gửi POST /api/clans', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    let resolveInitStatus!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        return new Promise<Response>((resolve) => {
          resolveInitStatus = resolve;
        });
      }
      if (url.endsWith('/api/clans') && init?.method === 'POST') {
        clanBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    await submitCurrentForm();
    expect(clanBodies).toHaveLength(0);

    await act(async () => {
      resolveInitStatus(
        jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: false,
          reason: null,
        }),
      );
    });
    await flushUi();
    expect(submitBtn.disabled).toBe(false);
  });

  it('hiện lỗi và nút Thử lại khi init-status trả 500; thử lại thành công mở khóa form', async () => {
    let initStatusAttempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        initStatusAttempts += 1;
        if (initStatusAttempts === 1) {
          return jsonResponse({ message: 'Lỗi máy chủ' }, 500);
        }
        return jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: true,
          reason: null,
        });
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    expect(container.textContent).toContain(
      'Không thể kiểm tra điều kiện khởi tạo dòng họ. Vui lòng thử lại.',
    );

    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Thử lại',
    );
    expect(retryBtn).toBeTruthy();
    await act(async () => {
      retryBtn!.click();
    });
    await flushUi();

    expect(container.querySelector('#init-setup-code')).not.toBeNull();
    expect(submitBtn.disabled).toBe(false);
  });

  it('form khởi tạo dòng họ với UNKNOWN cho phép bỏ trống generation và không gửi intermediates', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith('/api/clans/init-status')) {
        return jsonResponse({
          initialized: false,
          canInitialize: true,
          requiresSetupCode: false,
          reason: null,
        });
      }
      if (url.endsWith('/api/clans') && init?.method === 'POST') {
        clanBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({
          clan: { id: 'clan-new', clanCode: 'CLAN-NEW', name: 'Dòng họ Lê' },
          ancestorProfile: { id: 'p-anc' },
          creatorProfile: { id: 'p-cre' },
          role: 'CLAN_HEAD',
        });
      }
      return jsonResponse({});
    });

    await renderOnboarding('/onboarding?view=create');

    // Bước 1
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-clan-name') as HTMLInputElement,
        'Dòng họ Lê',
      );
    });
    await submitCurrentForm();

    // Bước 2
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-ancestor-name') as HTMLInputElement,
        'Lê Cụ Tổ',
      );
    });
    await submitCurrentForm();

    // Bước 3
    const relSelect = container.querySelector('#init-creator-relation') as HTMLSelectElement;
    await act(async () => {
      setNativeInputValue(
        container.querySelector('#init-creator-name') as HTMLInputElement,
        'Lê Minh',
      );
      setNativeSelectValue(relSelect, 'UNKNOWN');
    });
    const genInput = container.querySelector('#init-creator-generation') as HTMLInputElement;
    expect(genInput).not.toBeNull();
    expect(genInput.value).toBe('');

    await submitCurrentForm();

    expect(clanBodies).toHaveLength(1);
    expect(clanBodies[0].creator).toEqual({
      fullName: 'Lê Minh',
      gender: 'MALE',
      relationToAncestor: 'UNKNOWN',
    });
    expect((clanBodies[0].creator as Record<string, unknown>).intermediates).toBeUndefined();
    expect((clanBodies[0].creator as Record<string, unknown>).generation).toBeUndefined();
  });

  it('rời trang khi đang đồng bộ thì kết quả cũ không làm mới tài khoản hay chuyển trang', async () => {
    let resolveRequests!: (value: Response) => void;
    let meCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) {
        meCalls += 1;
        return jsonResponse(unlinkedUser);
      }
      if (url.endsWith('/api/join-requests/me')) {
        return new Promise<Response>((resolve) => {
          resolveRequests = resolve;
        });
      }
      if (url.includes('/api/invitations/me')) return jsonResponse({ items: [], nextCursor: null });
      return jsonResponse({});
    });

    await renderOnboarding();
    expect(meCalls).toBe(1);

    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      resolveRequests(
        jsonResponse([
          {
            id: 'jr-late',
            requesterId: unlinkedUser.id,
            kind: 'BY_CLAN_CODE',
            referenceCode: 'CLAN-NGUYEN-DG',
            declaredRelation: 'Con trai',
            targetProfileId: 'prof-linked-1',
            status: 'APPROVED',
            createdAt: '2026-12-14T00:00:00.000Z',
            routing: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
            decision: { approved: true, reason: null, decidedAt: '2026-12-14T01:00:00.000Z' },
          },
        ]),
      );
    });
    await flushUi();

    expect(meCalls).toBe(1);
  });
});
