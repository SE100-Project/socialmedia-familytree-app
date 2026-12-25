// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import * as apiModule from '../lib/api';
import type { JoinRequestInboxItem, RequestStatus } from '../lib/genealogy-api';
import { MeProvider, type Me } from '../lib/me';
import { JoinRequestsPage } from './JoinRequestsPage';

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

const clanHeadMe: Me = {
  id: 'acc-clan-head',
  accountCode: 'ACC00001',
  phone: '0901000001',
  email: 'head@example.com',
  status: 'ACTIVE',
  profileId: 'prof-head',
  clanId: 'clan-1',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

function makeRequest(index: number, status: RequestStatus): JoinRequestInboxItem {
  const padded = String(index).padStart(2, '0');
  return {
    id: `jr-${status.toLowerCase()}-${padded}`,
    requesterId: `acc-${padded}`,
    kind: 'BY_CLAN_CODE',
    referenceCode: 'CLAN-NGUYEN-DG',
    declaredRelation: `Cháu thứ ${index}`,
    targetClanId: 'clan-1',
    targetBranchId: null,
    targetProfileId: null,
    status,
    createdAt: new Date(Date.UTC(2026, 11, 14, 12, 0, 60 - index)).toISOString(),
    requester: {
      id: `acc-${padded}`,
      accountCode: `REQ${status.slice(0, 1)}${padded}`,
      phone: `09090000${padded}`,
      email: null,
      status: 'ACTIVE',
      createdAt: '2026-12-01T00:00:00.000Z',
    },
    targetScope: {
      clanId: 'clan-1',
      branchId: null,
      routedToRole: 'CLAN_HEAD',
    },
    decision: null,
  };
}

describe('JoinRequestsPage — Cursor pagination (Xem thêm) & reset cursor khi đổi bộ lọc', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-head');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('tải trang đầu 20/25 yêu cầu, bấm "Xem thêm" để nạp tiếp 5 yêu cầu còn lại và reset cursor khi đổi bộ lọc trạng thái', async () => {
    const pendingItems = Array.from({ length: 25 }, (_, i) => makeRequest(i + 1, 'PENDING'));
    const approvedItems = Array.from({ length: 2 }, (_, i) => makeRequest(i + 1, 'APPROVED'));
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) {
        return jsonResponse(clanHeadMe);
      }
      if (rawUrl.includes('/api/branches') || rawUrl.includes('/api/invitations') || rawUrl.includes('/api/profiles')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/join-requests')) {
        requestedUrls.push(rawUrl);
        const parsed = new URL(rawUrl, 'http://localhost');
        const status = parsed.searchParams.get('status') as RequestStatus | null;
        const limit = Number(parsed.searchParams.get('limit') ?? 20);
        const cursor = parsed.searchParams.get('cursor');

        const source =
          status === 'PENDING'
            ? pendingItems
            : status === 'APPROVED'
              ? approvedItems
              : [...pendingItems, ...approvedItems];

        const startIdx = cursor ? Math.max(0, source.findIndex((i) => i.id === cursor) + 1) : 0;
        const slice = source.slice(startIdx, startIdx + limit + 1);
        const hasMore = slice.length > limit;
        const items = hasMore ? slice.slice(0, limit) : slice;
        const nextCursor = hasMore ? items[items.length - 1].id : null;

        return jsonResponse({ items, nextCursor });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    // Trang 1: đúng 20 dòng đầu (REQP01..REQP20), chưa có REQP21, có nút "Xem thêm"
    expect(container.querySelectorAll('tbody tr')).toHaveLength(20);
    expect(container.textContent).toContain('REQP01');
    expect(container.textContent).toContain('REQP20');
    expect(container.textContent).not.toContain('REQP21');

    const loadMoreBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Xem thêm',
    );
    expect(loadMoreBtn).toBeDefined();

    // Bấm "Xem thêm" -> gọi trang 2 với cursor=jr-pending-20, hiển thị đủ 25 dòng và ẩn nút "Xem thêm"
    await act(async () => {
      loadMoreBtn!.click();
    });
    await flushUi();

    expect(requestedUrls[1]).toContain('cursor=jr-pending-20');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(25);
    expect(container.textContent).toContain('REQP25');
    const loadMoreAfter = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Xem thêm',
    );
    expect(loadMoreAfter).toBeUndefined();

    // Đổi bộ lọc sang APPROVED -> reset cursor (request mới KHÔNG mang cursor cũ) và chỉ hiển thị 2 bản ghi APPROVED
    const statusSelect = container.querySelector('#join-request-status-filter') as HTMLSelectElement;
    expect(statusSelect).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(statusSelect, 'APPROVED');
      statusSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi();

    const approvedCall = requestedUrls.find((u) => u.includes('status=APPROVED'));
    expect(approvedCall).toBeDefined();
    expect(approvedCall).not.toContain('cursor=');
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.textContent).toContain('REQA01');
    expect(container.textContent).toContain('REQA02');
    expect(container.textContent).not.toContain('REQP01');
  });

  it('form duyệt bắt buộc chọn vị trí (báo lỗi nếu thiếu), hiện đời dự kiến khi CONNECT và không gửi generation', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];
    const reqItem: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      relationKind: 'OTHER',
      declaredRelation: 'Cháu trong họ',
      requester: {
        id: 'acc-01',
        accountCode: 'REQ01',
        displayName: 'Nguyễn Văn Mới',
        phone: '0909000001',
        email: null,
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        gender: 'MALE',
        birthDate: '2000-01-01',
      },
    };
    const rootProfile = {
      id: 'prof-root',
      clanId: 'clan-1',
      branchId: null,
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Cụ Tổ',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'DECEASED',
      generation: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const headProfile = {
      ...rootProfile,
      id: 'prof-head',
      fullName: 'Nguyễn Minh Quân',
      status: 'ALIVE',
      generation: 3,
      hasAccount: true,
      accountId: 'acc-clan-head',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'Đã duyệt thành công', placed: true });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [reqItem], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        if (rawUrl.includes('unlinkedOnly=true')) {
          return jsonResponse({ items: [], nextCursor: null });
        }
        return jsonResponse({ items: [rootProfile, headProfile], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    // Trưởng họ KHÔNG thấy nút "Chuyển lên Trưởng họ"
    expect(
      Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Chuyển lên Trưởng họ'),
      ),
    ).toBeUndefined();

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    expect(approveBtn).toBeDefined();
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    // Không có hồ sơ trống -> tự chọn "Tạo hồ sơ mới", chưa chọn vị trí -> bấm duyệt phải báo lỗi
    const form = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi(2);
    expect(container.textContent).toContain('Nối vào cây');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Nối vào cây');
    expect(approveBodies).toHaveLength(0);

    // Chọn "Nối vào cây" -> ô nhập generation ẩn đi, hiện chọn người thân và đời dự kiến
    const connectBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    await act(async () => {
      connectBtn!.click();
    });
    await flushUi(2);
    expect(container.querySelector('#join-new-profile-generation')).toBeNull();

    // Chọn Nguyễn Cụ Tổ (Đời 1) + PARENT_OF -> đời 0 -> "chưa xác định"
    const pickerInput = container.querySelector('#join-placement-relative') as HTMLInputElement;
    await act(async () => {
      pickerInput.focus();
      pickerInput.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const rootOption = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Cụ Tổ'),
    );
    expect(rootOption).toBeDefined();
    await act(async () => {
      (rootOption as HTMLElement).click();
    });
    const relSelect = container.querySelector('#join-placement-relation') as HTMLSelectElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(relSelect, 'PARENT_OF');
      relSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('chưa xác định');

    // Đổi sang CHILD_OF với Nguyễn Minh Quân (Đời 3) -> Đời 4, submit không gửi generation
    await act(async () => {
      pickerInput.click();
    });
    await flushUi(2);
    const headOption = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Minh Quân'),
    );
    expect(headOption).toBeDefined();
    await act(async () => {
      (headOption as HTMLElement).click();
      setter?.call(relSelect, 'CHILD_OF');
      relSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Đời 4');

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(approveBodies).toHaveLength(1);
    expect(approveBodies[0]).toEqual({
      newProfileData: {
        fullName: 'Nguyễn Văn Mới',
        gender: 'MALE',
        birthDate: '2000-01-01',
      },
      placement: {
        mode: 'CONNECT',
        relation: 'CHILD_OF',
        relativeProfileId: 'prof-head',
      },
    });
  });

  it('ẩn bước chọn vị trí khi hồ sơ có sẵn đã có vị trí (đối chiếu /tree/unplaced), và giữ nguyên khi /tree/unplaced lỗi', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];
    let unplacedShouldFail = false;

    const placedProfile = {
      id: 'prof-placed',
      clanId: 'clan-1',
      branchId: null,
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Gia Bảo',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 4,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const waitingProfile = {
      ...placedProfile,
      id: 'prof-waiting',
      fullName: 'Nguyễn Chờ Xếp',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) return jsonResponse({ items: [], nextCursor: null });
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'OK', placed: true });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [makeRequest(1, 'PENDING')], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        if (unplacedShouldFail) {
          return jsonResponse({ message: 'Lỗi tạm thời' }, 500);
        }
        return jsonResponse({
          items: [
            {
              id: 'prof-waiting',
              fullName: 'Nguyễn Chờ Xếp',
              gender: 'MALE',
              generation: 4,
              branchId: null,
              branchName: null,
              hasAccount: false,
            },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/profiles')) {
        return jsonResponse({ items: [placedProfile, waitingProfile], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    // Chọn prof-placed (không nằm trong /tree/unplaced) -> ẩn bước chọn vị trí và gửi không có placement
    const existingPicker = container.querySelector('#join-request-profile') as HTMLInputElement;
    await act(async () => {
      existingPicker.focus();
      existingPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const placedOpt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Gia Bảo'),
    );
    await act(async () => {
      (placedOpt as HTMLElement).click();
    });
    await flushUi(2);
    expect(container.textContent).toContain('đã có vị trí trên cây');

    const form = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();
    expect(approveBodies).toHaveLength(1);
    expect(approveBodies[0]).toEqual({ profileId: 'prof-placed' });

    // Mở lại modal khi /tree/unplaced bị lỗi -> KHÔNG đoán, vẫn hiện bước chọn vị trí
    unplacedShouldFail = true;
    queryClient.clear();
    await act(async () => {
      const btn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Chấp thuận',
      );
      btn?.click();
    });
    await flushUi();

    const picker2 = container.querySelector('#join-request-profile') as HTMLInputElement;
    await act(async () => {
      picker2.focus();
      picker2.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const placedOpt2 = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Gia Bảo'),
    );
    await act(async () => {
      (placedOpt2 as HTMLElement).click();
    });
    await flushUi(2);
    expect(container.textContent).toContain('Xếp vị trí trên cây gia phả');
    expect(container.textContent).toContain('Chưa xác định vị trí');
  });

  it('Trưởng chi chỉ thấy người thân chi mình và có nút "Chuyển lên Trưởng họ" gọi POST /escalate', async () => {
    const branchHeadMe: Me = {
      id: 'acc-branch-head',
      accountCode: 'ACC00002',
      phone: '0901000002',
      email: 'bh@example.com',
      status: 'ACTIVE',
      profileId: 'prof-bh',
      clanId: 'clan-1',
      roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'branch-1' }],
    };
    const branchReq: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      relationKind: 'CHILD_OF',
      relativeName: 'Nguyễn Chi Khác',
      targetBranchId: 'branch-1',
      targetScope: { clanId: 'clan-1', branchId: 'branch-1', routedToRole: 'BRANCH_HEAD' },
    };
    const ownBranchProfile = {
      id: 'prof-b1',
      clanId: 'clan-1',
      branchId: 'branch-1',
      accountId: 'acc-branch-head',
      hasAccount: true,
      fullName: 'Nguyễn Trong Chi',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const otherBranchProfile = {
      ...ownBranchProfile,
      id: 'prof-b2',
      branchId: 'branch-2',
      fullName: 'Nguyễn Chi Khác',
    };

    const escalateBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(branchHeadMe);
      if (rawUrl.includes('/api/branches')) {
        return jsonResponse({
          items: [
            { id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 1, branchHead: null },
            { id: 'branch-2', clanId: 'clan-1', name: 'Chi Thứ', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/escalate')) {
        escalateBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'Đã chuyển lên Trưởng họ' });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [branchReq], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        if (rawUrl.includes('unlinkedOnly=true')) {
          return jsonResponse({ items: [], nextCursor: null });
        }
        return jsonResponse({ items: [ownBranchProfile, otherBranchProfile], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    // Hiển thị quan hệ có cấu trúc
    expect(container.textContent).toContain('Là con của Nguyễn Chi Khác');

    // Mở duyệt: ProfilePicker người thân chỉ có Nguyễn Trong Chi (chi mình), không có Nguyễn Chi Khác
    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();
    const relPicker = container.querySelector('#join-placement-relative') as HTMLInputElement;
    expect(relPicker).not.toBeNull();
    expect(container.textContent).toContain('chuyển yêu cầu lên Trưởng họ');
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const optionsText = Array.from(container.querySelectorAll('[role="option"]')).map(
      (o) => o.textContent,
    );
    expect(optionsText.some((t) => t?.includes('Nguyễn Trong Chi'))).toBe(true);
    expect(optionsText.some((t) => t?.includes('Nguyễn Chi Khác'))).toBe(false);

    // Đóng modal duyệt và bấm "Chuyển lên Trưởng họ"
    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Hủy',
    );
    await act(async () => {
      cancelBtn!.click();
    });
    await flushUi(2);

    const escalateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chuyển lên Trưởng họ'),
    );
    expect(escalateBtn).toBeDefined();
    await act(async () => {
      escalateBtn!.click();
    });
    await flushUi(2);

    const reasonArea = container.querySelector(
      '#join-request-escalate-reason',
    ) as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Người thân ở chi khác');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const escalateForm = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      escalateForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(escalateBodies).toEqual([{ reason: 'Người thân ở chi khác' }]);
  });

  it('Trưởng họ chọn chi khi tạo hồ sơ mới: tải đủ nhiều trang chi, mặc định theo chi người thân, đổi người thân đổi theo, tự chọn thì giữ, mở lại hộp thoại đặt lại', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];
    const escalatedReq: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      relationKind: 'CHILD_OF',
      relativeProfileId: 'prof-b2',
      relativeProfile: {
        id: 'prof-b2',
        fullName: 'Nguyễn Chi Thứ',
        gender: 'MALE',
        generation: 3,
        branchId: 'branch-2',
        status: 'ALIVE',
      },
      targetBranchId: null,
      targetScope: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      requester: {
        id: 'acc-01',
        accountCode: 'REQ01',
        displayName: 'Nguyễn Văn Chuyển Cấp',
        phone: '0909000001',
        email: null,
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        gender: 'MALE',
        birthDate: '2001-05-10',
      },
    };
    const profB1 = {
      id: 'prof-b1',
      clanId: 'clan-1',
      branchId: 'branch-1',
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Chi Trưởng',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const profB2 = {
      ...profB1,
      id: 'prof-b2',
      branchId: 'branch-2',
      fullName: 'Nguyễn Chi Thứ',
    };

    const branchUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) {
        branchUrls.push(rawUrl);
        const parsed = new URL(rawUrl, 'http://localhost');
        const cursor = parsed.searchParams.get('cursor');
        if (!cursor) {
          return jsonResponse({
            items: [
              { id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 1, branchHead: null },
            ],
            nextCursor: 'branch-1',
          });
        }
        return jsonResponse({
          items: [
            { id: 'branch-2', clanId: 'clan-1', name: 'Chi Thứ', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'OK', placed: true });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [escalatedReq], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        if (rawUrl.includes('unlinkedOnly=true')) {
          return jsonResponse({ items: [], nextCursor: null });
        }
        return jsonResponse({ items: [profB1, profB2], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    // Tải đủ 2 trang chi
    expect(branchUrls.length).toBeGreaterThanOrEqual(2);
    expect(branchUrls[1]).toContain('cursor=branch-1');

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    const branchSelect = container.querySelector('#join-new-profile-branch') as HTMLSelectElement;
    expect(branchSelect).not.toBeNull();
    const optionValues = Array.from(branchSelect.options).map((o) => o.value);
    expect(optionValues).toEqual(['', 'branch-1', 'branch-2']);
    // Mặc định điền theo chi người thân (branch-2) kèm gợi ý
    expect(branchSelect.value).toBe('branch-2');
    expect(container.textContent).toContain('Điền theo chi của người thân, bạn có thể đổi.');

    // Đổi người thân sang Nguyễn Chi Trưởng (branch-1) -> mặc định đổi theo sang branch-1
    const relPicker = container.querySelector('#join-placement-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const b1Opt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Chi Trưởng'),
    );
    expect(b1Opt).toBeDefined();
    await act(async () => {
      (b1Opt as HTMLElement).click();
    });
    await flushUi(2);
    expect(branchSelect.value).toBe('branch-1');
    expect(container.textContent).toContain('Điền theo chi của người thân, bạn có thể đổi.');

    // Người duyệt tự chọn branch-2 -> ẩn gợi ý và giữ nguyên khi đổi người thân khác
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    await act(async () => {
      selectSetter?.call(branchSelect, 'branch-2');
      branchSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);
    expect(branchSelect.value).toBe('branch-2');
    expect(container.textContent).not.toContain('Điền theo chi của người thân, bạn có thể đổi.');

    // Đổi người thân lần nữa -> vẫn giữ branch-2 đã tự chọn
    await act(async () => {
      relPicker.click();
    });
    await flushUi(2);
    const b1OptAgain = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Chi Trưởng'),
    );
    await act(async () => {
      (b1OptAgain as HTMLElement).click();
    });
    await flushUi(2);
    expect(branchSelect.value).toBe('branch-2');

    // Đóng hộp thoại và mở lại -> đặt lại từ đầu về mặc định theo người thân (branch-2) và hiện lại gợi ý
    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Hủy',
    );
    await act(async () => {
      cancelBtn!.click();
    });
    await flushUi(2);

    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    const reopenedSelect = container.querySelector('#join-new-profile-branch') as HTMLSelectElement;
    expect(reopenedSelect.value).toBe('branch-2');
    expect(container.textContent).toContain('Điền theo chi của người thân, bạn có thể đổi.');

    const form = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(approveBodies).toHaveLength(1);
    expect(approveBodies[0]).toEqual({
      newProfileData: {
        fullName: 'Nguyễn Văn Chuyển Cấp',
        gender: 'MALE',
        birthDate: '2001-05-10',
        branchId: 'branch-2',
      },
      placement: {
        mode: 'CONNECT',
        relation: 'CHILD_OF',
        relativeProfileId: 'prof-b2',
      },
    });
  });

  it('Trưởng họ chọn "Không thuộc chi nào (toàn họ)" thì không gửi branchId; yêu cầu đã có chi thì không hiện lựa chọn toàn họ', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];
    const reqNoBranch: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      id: 'jr-no-branch',
      relationKind: 'CHILD_OF',
      relativeProfileId: 'prof-b2',
      relativeProfile: {
        id: 'prof-b2',
        fullName: 'Nguyễn Chi Thứ',
        gender: 'MALE',
        generation: 3,
        branchId: 'branch-2',
        status: 'ALIVE',
      },
      targetBranchId: null,
      targetScope: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      requester: {
        id: 'acc-01',
        accountCode: 'REQ01',
        displayName: 'Nguyễn Toàn Họ',
        phone: '0909000001',
        email: null,
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        gender: 'FEMALE',
        birthDate: null,
      },
    };
    const reqWithBranch: JoinRequestInboxItem = {
      ...makeRequest(2, 'PENDING'),
      id: 'jr-with-branch',
      relationKind: 'CHILD_OF',
      relativeProfileId: 'prof-b2',
      relativeProfile: {
        id: 'prof-b2',
        fullName: 'Nguyễn Chi Thứ',
        gender: 'MALE',
        generation: 3,
        branchId: 'branch-2',
        status: 'ALIVE',
      },
      targetBranchId: 'branch-1',
      targetScope: { clanId: 'clan-1', branchId: 'branch-1', routedToRole: 'BRANCH_HEAD' },
      requester: {
        id: 'acc-02',
        accountCode: 'REQ02',
        displayName: 'Nguyễn Có Chi',
        phone: '0909000002',
        email: null,
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        gender: 'MALE',
        birthDate: null,
      },
    };
    const profB2 = {
      id: 'prof-b2',
      clanId: 'clan-1',
      branchId: 'branch-2',
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Chi Thứ',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) {
        return jsonResponse({
          items: [
            { id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 1, branchHead: null },
            { id: 'branch-2', clanId: 'clan-1', name: 'Chi Thứ', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'OK', placed: true });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [reqNoBranch, reqWithBranch], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        if (rawUrl.includes('unlinkedOnly=true')) {
          return jsonResponse({ items: [], nextCursor: null });
        }
        return jsonResponse({ items: [profB2], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    // 1. Yêu cầu targetScope.branchId = null -> chọn "" (toàn họ) thì không gửi branchId
    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    const branchSelect = container.querySelector('#join-new-profile-branch') as HTMLSelectElement;
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    await act(async () => {
      selectSetter?.call(branchSelect, '');
      branchSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);
    expect(branchSelect.value).toBe('');

    const form = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(approveBodies).toHaveLength(1);
    expect(approveBodies[0]).toEqual({
      newProfileData: {
        fullName: 'Nguyễn Toàn Họ',
        gender: 'FEMALE',
      },
      placement: {
        mode: 'CONNECT',
        relation: 'CHILD_OF',
        relativeProfileId: 'prof-b2',
      },
    });
    expect(
      Object.prototype.hasOwnProperty.call(
        approveBodies[0].newProfileData as Record<string, unknown>,
        'branchId',
      ),
    ).toBe(false);

    // 2. Chọn yêu cầu đã có targetScope.branchId = branch-1 -> không có lựa chọn toàn họ, mặc định theo chi yêu cầu
    const secondRowBtn = Array.from(container.querySelectorAll('button.row-select')).find((b) =>
      b.textContent?.includes('Nguyễn Có Chi'),
    );
    expect(secondRowBtn).toBeDefined();
    await act(async () => {
      (secondRowBtn as HTMLElement).click();
    });
    await flushUi(2);

    const approveBtn2 = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn2!.click();
    });
    await flushUi();

    const branchSelect2 = container.querySelector('#join-new-profile-branch') as HTMLSelectElement;
    const optionValues2 = Array.from(branchSelect2.options).map((o) => o.value);
    expect(optionValues2).toEqual(['branch-1', 'branch-2']);
    expect(branchSelect2.value).toBe('branch-1');
    expect(container.textContent).not.toContain('Không thuộc chi nào (toàn họ)');
    expect(container.textContent).not.toContain('Điền theo chi của người thân, bạn có thể đổi.');
  });

  it('Trưởng chi không thấy ô chọn chi khi duyệt tạo hồ sơ mới, và duyệt hồ sơ có sẵn cũng không thấy ô này', async () => {
    const branchHeadMe: Me = {
      id: 'acc-branch-head',
      accountCode: 'ACC00002',
      phone: '0901000002',
      email: 'bh@example.com',
      status: 'ACTIVE',
      profileId: 'prof-bh',
      clanId: 'clan-1',
      roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'branch-1' }],
    };
    const branchReq: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      targetBranchId: 'branch-1',
      targetScope: { clanId: 'clan-1', branchId: 'branch-1', routedToRole: 'BRANCH_HEAD' },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(branchHeadMe);
      if (rawUrl.includes('/api/branches')) {
        return jsonResponse({
          items: [
            { id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [branchReq], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    expect(container.querySelector('#join-new-profile-branch')).toBeNull();
    expect(container.textContent).toContain('Hồ sơ mới sẽ thuộc Chi Trưởng.');

    // Duyệt vào hồ sơ có sẵn (kể cả khi là Trưởng họ) cũng không có ô chọn chi
    const existingProfile = {
      id: 'prof-existing-1',
      clanId: 'clan-1',
      branchId: 'branch-1',
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Hồ Sơ Có Sẵn',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) {
        return jsonResponse({
          items: [
            { id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [makeRequest(1, 'PENDING')], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        return jsonResponse({ items: [existingProfile], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient2}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const approveBtnHead = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtnHead!.click();
    });
    await flushUi();

    expect(container.querySelector('#join-request-profile')).not.toBeNull();
    expect(container.querySelector('#join-new-profile-branch')).toBeNull();
  });

  it('Lỗi tải danh sách chi: hiện lỗi cạnh ô và chặn Trưởng họ gửi duyệt tạo hồ sơ mới', async () => {
    const approveBodies: Array<Record<string, unknown>> = [];
    const reqItem: JoinRequestInboxItem = {
      ...makeRequest(1, 'PENDING'),
      relationKind: 'CHILD_OF',
      relativeProfileId: 'prof-b2',
      relativeProfile: {
        id: 'prof-b2',
        fullName: 'Nguyễn Chi Thứ',
        gender: 'MALE',
        generation: 3,
        branchId: 'branch-2',
        status: 'ALIVE',
      },
      targetBranchId: null,
      targetScope: { clanId: 'clan-1', branchId: null, routedToRole: 'CLAN_HEAD' },
      requester: {
        id: 'acc-01',
        accountCode: 'REQ01',
        displayName: 'Nguyễn Lỗi Chi',
        phone: '0909000001',
        email: null,
        status: 'ACTIVE',
        createdAt: '2026-12-01T00:00:00.000Z',
        gender: 'MALE',
        birthDate: null,
      },
    };
    const profB2 = {
      id: 'prof-b2',
      clanId: 'clan-1',
      branchId: 'branch-2',
      accountId: null,
      hasAccount: false,
      fullName: 'Nguyễn Chi Thứ',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (rawUrl.includes('/api/branches')) {
        return jsonResponse({ message: 'Máy chủ chi tạm gián đoạn' }, 500);
      }
      if (rawUrl.includes('/api/join-requests/') && rawUrl.endsWith('/approve')) {
        approveBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ success: true, message: 'OK', placed: true });
      }
      if (rawUrl.includes('/api/join-requests')) {
        return jsonResponse({ items: [reqItem], nextCursor: null });
      }
      if (rawUrl.includes('/api/tree/unplaced')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/profiles')) {
        if (rawUrl.includes('unlinkedOnly=true')) {
          return jsonResponse({ items: [], nextCursor: null });
        }
        return jsonResponse({ items: [profB2], nextCursor: null });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/join-requests']}>
                <JoinRequestsPage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const approveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Chấp thuận',
    );
    await act(async () => {
      approveBtn!.click();
    });
    await flushUi();

    const branchSelect = container.querySelector('#join-new-profile-branch') as HTMLSelectElement;
    expect(branchSelect).not.toBeNull();
    expect(branchSelect.disabled).toBe(true);
    const branchErr = container.querySelector('#join-new-profile-branch-error');
    expect(branchErr?.textContent).toContain('Không tải được danh sách chi');
    expect(branchErr?.textContent).toContain('Máy chủ chi tạm gián đoạn');

    const submitBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xác nhận chấp thuận',
    ) as HTMLButtonElement | undefined;
    expect(submitBtn).toBeDefined();
    expect(submitBtn!.disabled).toBe(true);

    // Kể cả khi submit trực tiếp form cũng bị chặn và không âm thầm gửi thiếu chi
    const form = container.querySelector('#join-request-decision-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi(2);
    expect(approveBodies).toHaveLength(0);
  });
});
