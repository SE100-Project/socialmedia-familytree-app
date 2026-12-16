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
});
