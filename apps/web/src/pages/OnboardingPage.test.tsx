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
    const relationKindSelect = container.querySelector('#join-relation-kind') as HTMLSelectElement;
    const form = container.querySelector('form') as HTMLFormElement;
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
    expect(postBodies[0].relationKind).toBe('OTHER');
  });

  it('form xin gia nhập có cấu trúc: BY_CLAN_CODE bắt buộc tên người thân, BY_ACCOUNT_CODE không hỏi tên người thân', async () => {
    const postBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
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

    await renderOnboarding();

    const codeInput = container.querySelector('#join-ref-code') as HTMLInputElement;
    const relationKindSelect = container.querySelector('#join-relation-kind') as HTMLSelectElement;
    const relativeNameInput = container.querySelector('#join-relative-name') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    expect(relationKindSelect.value).toBe('CHILD_OF');
    expect(relativeNameInput).not.toBeNull();

    // BY_CLAN_CODE thiếu tên người thân -> báo lỗi, không gửi
    await act(async () => {
      setNativeInputValue(codeInput, 'CLAN-NGUYEN-DG');
      setNativeInputValue(relativeNameInput, '');
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi(2);
    expect(container.querySelector('#join-relative-name-error')?.textContent).toContain(
      'tên người thân',
    );
    expect(postBodies).toHaveLength(0);

    // Chuyển sang BY_ACCOUNT_CODE + SPOUSE_OF -> ẩn ô tên người thân và gửi đúng payload
    const byAccountBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mã tài khoản người thân'),
    );
    expect(byAccountBtn).toBeDefined();
    await act(async () => {
      byAccountBtn!.click();
    });
    await act(async () => {
      setNativeSelectValue(relationKindSelect, 'SPOUSE_OF');
      setNativeInputValue(codeInput, 'acc00001');
    });
    expect(container.querySelector('#join-relative-name')).toBeNull();

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(postBodies).toHaveLength(1);
    expect(postBodies[0]).toEqual({
      kind: 'BY_ACCOUNT_CODE',
      referenceCode: 'ACC00001',
      relationKind: 'SPOUSE_OF',
    });
  });

  it('form khởi tạo dòng họ: hỗ trợ CHILD, DESCENDANT (thêm/bớt đời trung gian) và UNKNOWN (generation tùy chọn)', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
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

    await renderOnboarding();

    // Chuyển sang chế độ khởi tạo dòng họ
    const initBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khởi tạo dòng họ mới'),
    );
    expect(initBtn).toBeDefined();
    await act(async () => {
      initBtn!.click();
    });
    await flushUi(2);

    const clanNameInput = container.querySelector('#init-clan-name') as HTMLInputElement;
    const ancestorInput = container.querySelector('#init-ancestor-name') as HTMLInputElement;
    const creatorInput = container.querySelector('#init-creator-name') as HTMLInputElement;
    const relSelect = container.querySelector('#init-creator-relation') as HTMLSelectElement;
    const form = container.querySelector('form') as HTMLFormElement;

    await act(async () => {
      setNativeInputValue(clanNameInput, 'Dòng họ Trần');
      setNativeInputValue(ancestorInput, 'Trần Cụ Tổ');
      setNativeInputValue(creatorInput, 'Trần Minh Đức');
    });

    // Chọn DESCENDANT -> tự tạo 1 đời trung gian, bấm thêm 1 đời nữa rồi xóa 1 đời
    await act(async () => {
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
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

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

    await renderOnboarding();
    const initBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khởi tạo dòng họ mới'),
    );
    await act(async () => {
      initBtn!.click();
    });
    await flushUi();

    const setup = container.querySelector('#init-setup-code') as HTMLInputElement;
    expect(setup).not.toBeNull();
    const form = container.querySelector('form') as HTMLFormElement;
    const submit = async () => {
      await act(async () => {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await flushUi();
    };
    await act(async () => {
      setNativeInputValue(container.querySelector('#init-clan-name') as HTMLInputElement, 'Dòng họ Lê');
      setNativeInputValue(container.querySelector('#init-ancestor-name') as HTMLInputElement, 'Lê Cụ Tổ');
      setNativeInputValue(container.querySelector('#init-creator-name') as HTMLInputElement, 'Lê Minh');
    });
    await submit();
    expect(clanBodies).toHaveLength(0);
    expect(container.textContent).toContain('Vui lòng nhập mã khởi tạo');

    await act(async () => {
      setNativeInputValue(setup, ' ma-khoi-tao-123 ');
    });
    await submit();
    expect(clanBodies).toHaveLength(1);
    expect(clanBodies[0].setupCode).toBe('ma-khoi-tao-123');
  });

  it('vô hiệu hóa nút khởi tạo khi init-status đang tải và không gửi POST /api/clans', async () => {
    const clanBodies: Array<Record<string, unknown>> = [];
    let resolveInitStatus!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(unlinkedUser);
      if (url.endsWith('/api/join-requests/me')) return jsonResponse([]);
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

    await renderOnboarding();
    const initBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khởi tạo dòng họ mới'),
    );
    await act(async () => {
      initBtn!.click();
    });
    await flushUi();

    const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();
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

    await renderOnboarding();
    const initBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khởi tạo dòng họ mới'),
    );
    await act(async () => {
      initBtn!.click();
    });
    await flushUi();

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

    await renderOnboarding();
    const initBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khởi tạo dòng họ mới'),
    );
    await act(async () => {
      initBtn!.click();
    });
    await flushUi(2);

    const relSelect = container.querySelector('#init-creator-relation') as HTMLSelectElement;
    await act(async () => {
      setNativeInputValue(container.querySelector('#init-clan-name') as HTMLInputElement, 'Dòng họ Lê');
      setNativeInputValue(container.querySelector('#init-ancestor-name') as HTMLInputElement, 'Lê Cụ Tổ');
      setNativeInputValue(container.querySelector('#init-creator-name') as HTMLInputElement, 'Lê Minh');
      setNativeSelectValue(relSelect, 'UNKNOWN');
    });
    const genInput = container.querySelector('#init-creator-generation') as HTMLInputElement;
    expect(genInput).not.toBeNull();
    expect(genInput.value).toBe('');

    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(clanBodies).toHaveLength(1);
    expect(clanBodies[0].creator).toEqual({
      fullName: 'Lê Minh',
      gender: 'MALE',
      relationToAncestor: 'UNKNOWN',
    });
    expect((clanBodies[0].creator as Record<string, unknown>).intermediates).toBeUndefined();
    expect((clanBodies[0].creator as Record<string, unknown>).generation).toBeUndefined();
  });
});
